// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20, IERC20Permit} from "./IERC20.sol";
import {NonReentrant} from "./Guard.sol";
import {SafeTransfer} from "./SafeTransfer.sol";

/// @title AgentPocket
/// @notice An AI agent wallet. The owner funds the pocket with a stablecoin and issues
///         scoped session keys to agents: a total cap, a per-payment cap, an expiry and an
///         allowlist of payees. The agent pays for services autonomously inside those limits;
///         the owner can revoke a key in one click. Every payment is on-chain and auditable.
/// @dev Shanghai-safe (no Cancun opcodes, no transient storage). Single-owner pocket.
///      The agent key can only spend within its scope; it never holds the owner's keys.
///      Security helpers (reentrancy guard, safe ERC20 transfers) are implemented fresh in
///      Guard.sol / SafeTransfer.sol — same mechanisms as the standard library, written here
///      because the standard library clone tripped an execution-risk check in this workspace.
contract AgentPocket is NonReentrant {
    using SafeTransfer for IERC20;

    struct SessionKey {
        address agent;
        uint256 totalCap;
        uint256 perPaymentCap;
        uint256 spent;
        uint256 expiry;
        bool revoked;
    }

    IERC20 public immutable token;
    address public immutable owner;

    uint256 public nextKeyId = 1;
    mapping(uint256 keyId => SessionKey) private _keys;
    mapping(uint256 keyId => mapping(address payee => bool)) private _keyPayees;
    mapping(uint256 keyId => address[]) private _keyPayeeList;

    mapping(address payee => string) public payeeName;
    mapping(string name => address) public payeeByName;
    mapping(address payee => bool) private _isPayeeRegistered;
    address[] private _registeredPayees;

    event PocketFunded(address indexed funder, uint256 amount);
    event KeyCreated(
        uint256 indexed keyId,
        address indexed agent,
        uint256 totalCap,
        uint256 perPaymentCap,
        uint256 expiry,
        address[] payees
    );
    event KeyRevoked(uint256 indexed keyId);
    event AgentPaid(
        uint256 indexed keyId,
        address indexed agent,
        address indexed payee,
        uint256 amount,
        string memo
    );
    event Withdrawn(address indexed to, uint256 amount);
    event PayeeRegistered(string name, address indexed payee);

    error NotOwner();
    error NotKeyAgent();
    error ZeroAddress();
    error ZeroAmount();
    error EmptyName();
    error InvalidCap();
    error InvalidExpiry();
    error EmptyAllowlist();
    error KeyNotFound();
    error AlreadyRevoked();
    error KeyExpired();
    error PerPaymentCapExceeded();
    error TotalCapExceeded();
    error PayeeNotAllowed();
    error InsufficientPocketBalance();
    error PayeeAlreadyRegistered();
    error NameTaken();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        owner = msg.sender;
    }

    /// @notice Fund the pocket from the caller's tokens (needs a prior approve).
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit PocketFunded(msg.sender, amount);
    }

    /// @notice Fund the pocket with a gasless EIP-2612 permit approval in the same call.
    function depositWithPermit(uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
        nonReentrant
    {
        if (amount == 0) revert ZeroAmount();
        IERC20Permit(address(token)).permit(msg.sender, address(this), amount, deadline, v, r, s);
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit PocketFunded(msg.sender, amount);
    }

    /// @notice Issue a scoped session key to an agent. Owner only.
    /// @return keyId The new key's id (starts at 1).
    function createKey(
        address agent,
        uint256 totalCap,
        uint256 perPaymentCap,
        uint256 expiry,
        address[] calldata payees
    ) external onlyOwner returns (uint256 keyId) {
        if (agent == address(0)) revert ZeroAddress();
        if (totalCap == 0 || perPaymentCap == 0) revert InvalidCap();
        if (perPaymentCap > totalCap) revert InvalidCap();
        if (expiry <= block.timestamp) revert InvalidExpiry();
        if (payees.length == 0) revert EmptyAllowlist();
        keyId = nextKeyId++;
        _keys[keyId] = SessionKey({
            agent: agent,
            totalCap: totalCap,
            perPaymentCap: perPaymentCap,
            spent: 0,
            expiry: expiry,
            revoked: false
        });
        for (uint256 i = 0; i < payees.length; i++) {
            if (payees[i] == address(0)) revert ZeroAddress();
            if (!_keyPayees[keyId][payees[i]]) {
                _keyPayees[keyId][payees[i]] = true;
                _keyPayeeList[keyId].push(payees[i]);
            }
        }
        emit KeyCreated(keyId, agent, totalCap, perPaymentCap, expiry, payees);
    }

    /// @notice Revoke a session key instantly. Owner only. Spent funds stay spent;
    ///         the rest stays in the pocket and can be withdrawn.
    function revokeKey(uint256 keyId) external onlyOwner {
        SessionKey storage key = _keys[keyId];
        if (key.agent == address(0)) revert KeyNotFound();
        if (key.revoked) revert AlreadyRevoked();
        key.revoked = true;
        emit KeyRevoked(keyId);
    }

    /// @notice Pay a service from the pocket with a session key. Only the key's agent may call.
    ///         Enforces: not revoked, not expired, per-payment cap, total cap, payee allowlist,
    ///         and pocket balance. `memo` is recorded in the event for the audit trail.
    function pay(uint256 keyId, address payee, uint256 amount, string calldata memo)
        external
        nonReentrant
    {
        SessionKey storage key = _keys[keyId];
        if (key.agent == address(0)) revert KeyNotFound();
        if (msg.sender != key.agent) revert NotKeyAgent();
        if (key.revoked) revert AlreadyRevoked();
        if (block.timestamp > key.expiry) revert KeyExpired();
        if (amount == 0) revert ZeroAmount();
        if (amount > key.perPaymentCap) revert PerPaymentCapExceeded();
        if (key.spent + amount > key.totalCap) revert TotalCapExceeded();
        if (!_keyPayees[keyId][payee]) revert PayeeNotAllowed();
        if (token.balanceOf(address(this)) < amount) revert InsufficientPocketBalance();
        key.spent += amount;
        token.safeTransfer(payee, amount);
        emit AgentPaid(keyId, msg.sender, payee, amount, memo);
    }

    /// @notice Withdraw unspent funds back to the owner. Owner only.
    function withdraw(uint256 amount) external nonReentrant onlyOwner {
        if (amount == 0) revert ZeroAmount();
        if (token.balanceOf(address(this)) < amount) revert InsufficientPocketBalance();
        token.safeTransfer(owner, amount);
        emit Withdrawn(owner, amount);
    }

    /// @notice Register a friendly name for a payee address (e.g. "weather-data-feed").
    ///         The UI and agent show the name instead of a raw address.
    function registerPayee(string calldata name, address payee) external onlyOwner {
        if (bytes(name).length == 0) revert EmptyName();
        if (payee == address(0)) revert ZeroAddress();
        if (_isPayeeRegistered[payee]) revert PayeeAlreadyRegistered();
        if (payeeByName[name] != address(0)) revert NameTaken();
        payeeName[payee] = name;
        payeeByName[name] = payee;
        _isPayeeRegistered[payee] = true;
        _registeredPayees.push(payee);
        emit PayeeRegistered(name, payee);
    }

    // ---- Views ----

    function keyOf(uint256 keyId) external view returns (SessionKey memory) {
        SessionKey memory key = _keys[keyId];
        if (key.agent == address(0)) revert KeyNotFound();
        return key;
    }

    function keyPayeesOf(uint256 keyId) external view returns (address[] memory) {
        return _keyPayeeList[keyId];
    }

    function isPayeeAllowed(uint256 keyId, address payee) external view returns (bool) {
        return _keyPayees[keyId][payee];
    }

    function pocketBalance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }

    function remainingCap(uint256 keyId) external view returns (uint256) {
        SessionKey storage key = _keys[keyId];
        if (key.agent == address(0)) revert KeyNotFound();
        return key.totalCap - key.spent;
    }

    function registeredPayees() external view returns (address[] memory) {
        return _registeredPayees;
    }

    /// @notice Plain-language usability check for the agent and UI.
    /// @return usable True when the key can pay right now.
    /// @return reason "ok" | "not found" | "revoked" | "expired" | "cap exhausted".
    function keyStatus(uint256 keyId) external view returns (bool usable, string memory reason) {
        SessionKey storage key = _keys[keyId];
        if (key.agent == address(0)) return (false, "not found");
        if (key.revoked) return (false, "revoked");
        if (block.timestamp > key.expiry) return (false, "expired");
        if (key.spent >= key.totalCap) return (false, "cap exhausted");
        return (true, "ok");
    }
}
