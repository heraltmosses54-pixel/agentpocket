// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentPocket} from "../src/AgentPocket.sol";
import {IERC20} from "../src/IERC20.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";

/// @notice A token whose transfer() calls back into the pocket — the reentrancy attack.
///         The attacker contract IS the session-key agent, so the inner pay() passes the
///         agent check and only the reentrancy guard can stop it.
contract ReentrantToken {
    mapping(address => uint256) public balanceOf;
    address public attacker;
    AgentPocket public pocket;
    uint256 public keyId;
    address public payee;
    uint256 public amount;
    bool public innerCallSucceeded;

    function setHook(address attacker_, AgentPocket pocket_, uint256 keyId_, address payee_, uint256 amount_)
        external
    {
        attacker = attacker_;
        pocket = pocket_;
        keyId = keyId_;
        payee = payee_;
        amount = amount_;
    }

    function mint(address to, uint256 amount_) external {
        balanceOf[to] += amount_;
    }

    function totalSupply() external pure returns (uint256) {
        return 0;
    }

    function allowance(address, address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address to, uint256 amount_) external returns (bool) {
        if (attacker != address(0)) {
            // Re-enter pay() as the agent while the outer pay() is still running.
            try Attacker(attacker).onTokenTransfer() {
                innerCallSucceeded = true;
            } catch {
                innerCallSucceeded = false;
            }
        }
        require(balanceOf[msg.sender] >= amount_, "insufficient");
        balanceOf[msg.sender] -= amount_;
        balanceOf[to] += amount_;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount_) external returns (bool) {
        require(balanceOf[from] >= amount_, "insufficient");
        balanceOf[from] -= amount_;
        balanceOf[to] += amount_;
        return true;
    }
}

contract Attacker {
    AgentPocket public pocket;
    uint256 public keyId;
    address public payee;
    uint256 public amount;

    constructor(AgentPocket pocket_, uint256 keyId_, address payee_, uint256 amount_) {
        pocket = pocket_;
        keyId = keyId_;
        payee = payee_;
        amount = amount_;
    }

    function onTokenTransfer() external {
        pocket.pay(keyId, payee, amount, "reenter");
    }
}

/// @notice A token whose transfer() returns false — SafeTransfer must revert.
contract FalseToken {
    function balanceOf(address) external pure returns (uint256) {
        return 100e6;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, uint256, uint256) external pure returns (bool) {
        return false;
    }

    function allowance(address, address) external pure returns (uint256) {
        return 0;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function totalSupply() external pure returns (uint256) {
        return 0;
    }
}

/// @notice A token whose transfer() returns NO data (USDT-style) — SafeTransfer must accept it.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(balanceOf[from] >= amount, "insufficient");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }

    function allowance(address, address) external pure returns (uint256) {
        return type(uint256).max;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function totalSupply() external pure returns (uint256) {
        return 0;
    }
}

contract AgentPocketTest is Test {
    MockUSD8 token;
    AgentPocket pocket;
    address owner;
    address agent = makeAddr("agent");
    address payee = makeAddr("payee");
    address stranger = makeAddr("stranger");

    uint256 constant ONE = 1e6; // 1 tUSD8 (6 decimals)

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

    function setUp() public {
        owner = address(this);
        token = new MockUSD8();
        pocket = new AgentPocket(IERC20(address(token)));
        token.mint(owner, 100 * ONE);
        token.approve(address(pocket), type(uint256).max);
    }

    function _payees() internal view returns (address[] memory) {
        address[] memory p = new address[](1);
        p[0] = payee;
        return p;
    }

    function _fundedPocket(uint256 amount) internal {
        pocket.deposit(amount);
    }

    function _key(uint256 totalCap, uint256 perPaymentCap) internal returns (uint256) {
        return pocket.createKey(agent, totalCap, perPaymentCap, block.timestamp + 1 days, _payees());
    }

    // ---- Funding ----

    function test_depositAndWithdraw() public {
        vm.expectEmit(true, false, false, true, address(pocket));
        emit PocketFunded(owner, 10 * ONE);
        pocket.deposit(10 * ONE);
        assertEq(pocket.pocketBalance(), 10 * ONE);
        assertEq(token.balanceOf(address(pocket)), 10 * ONE);

        vm.expectEmit(true, false, false, true, address(pocket));
        emit Withdrawn(owner, 4 * ONE);
        pocket.withdraw(4 * ONE);
        assertEq(pocket.pocketBalance(), 6 * ONE);
        assertEq(token.balanceOf(owner), 94 * ONE);
    }

    function test_depositZeroReverts() public {
        vm.expectRevert(AgentPocket.ZeroAmount.selector);
        pocket.deposit(0);
    }

    function test_withdrawTooMuchReverts() public {
        _fundedPocket(ONE);
        vm.expectRevert(AgentPocket.InsufficientPocketBalance.selector);
        pocket.withdraw(2 * ONE);
    }

    function test_withdrawNotOwnerReverts() public {
        _fundedPocket(ONE);
        vm.prank(stranger);
        vm.expectRevert(AgentPocket.NotOwner.selector);
        pocket.withdraw(ONE);
    }

    function test_depositWithPermit() public {
        (address funder, uint256 key) = makeAddrAndKey("funder");
        token.mint(funder, 5 * ONE);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = Signing.signPermit(
            vm,
            key,
            token.DOMAIN_SEPARATOR(),
            Signing.Permit({
                owner: funder,
                spender: address(pocket),
                value: 5 * ONE,
                nonce: 0,
                deadline: deadline
            })
        );
        vm.prank(funder);
        pocket.depositWithPermit(5 * ONE, deadline, v, r, s);
        assertEq(pocket.pocketBalance(), 5 * ONE);
        assertEq(token.balanceOf(funder), 0);
        assertEq(token.nonces(funder), 1);
    }

    function test_depositWithPermitBadSigReverts() public {
        (address funder, uint256 key) = makeAddrAndKey("funder");
        token.mint(funder, 5 * ONE);
        uint256 deadline = block.timestamp + 1 hours;
        // Sign for the WRONG spender: the permit must fail.
        (uint8 v, bytes32 r, bytes32 s) = Signing.signPermit(
            vm,
            key,
            token.DOMAIN_SEPARATOR(),
            Signing.Permit({
                owner: funder,
                spender: stranger,
                value: 5 * ONE,
                nonce: 0,
                deadline: deadline
            })
        );
        vm.prank(funder);
        vm.expectRevert("bad permit signature");
        pocket.depositWithPermit(5 * ONE, deadline, v, r, s);
    }

    // ---- Keys ----

    function test_createKey() public {
        address[] memory payees = _payees();
        vm.expectEmit(true, true, false, true, address(pocket));
        emit KeyCreated(1, agent, 10 * ONE, ONE / 10, block.timestamp + 1 days, payees);
        uint256 keyId = pocket.createKey(agent, 10 * ONE, ONE / 10, block.timestamp + 1 days, payees);
        assertEq(keyId, 1);
        AgentPocket.SessionKey memory k = pocket.keyOf(1);
        assertEq(k.agent, agent);
        assertEq(k.totalCap, 10 * ONE);
        assertEq(k.perPaymentCap, ONE / 10);
        assertEq(k.spent, 0);
        assertFalse(k.revoked);
        assertTrue(pocket.isPayeeAllowed(1, payee));
        assertFalse(pocket.isPayeeAllowed(1, stranger));
        (bool usable, string memory reason) = pocket.keyStatus(1);
        assertTrue(usable);
        assertEq(reason, "ok");
    }

    function test_createKeyZeroAgentReverts() public {
        vm.expectRevert(AgentPocket.ZeroAddress.selector);
        pocket.createKey(address(0), ONE, ONE / 10, block.timestamp + 1 days, _payees());
    }

    function test_createKeyZeroCapReverts() public {
        vm.expectRevert(AgentPocket.InvalidCap.selector);
        pocket.createKey(agent, 0, ONE / 10, block.timestamp + 1 days, _payees());
    }

    function test_createKeyPerPaymentAboveTotalReverts() public {
        vm.expectRevert(AgentPocket.InvalidCap.selector);
        pocket.createKey(agent, ONE, 2 * ONE, block.timestamp + 1 days, _payees());
    }

    function test_createKeyExpiredReverts() public {
        vm.expectRevert(AgentPocket.InvalidExpiry.selector);
        pocket.createKey(agent, ONE, ONE / 10, block.timestamp, _payees());
    }

    function test_createKeyEmptyAllowlistReverts() public {
        vm.expectRevert(AgentPocket.EmptyAllowlist.selector);
        pocket.createKey(agent, ONE, ONE / 10, block.timestamp + 1 days, new address[](0));
    }

    function test_createKeyNotOwnerReverts() public {
        vm.prank(stranger);
        vm.expectRevert(AgentPocket.NotOwner.selector);
        pocket.createKey(agent, ONE, ONE / 10, block.timestamp + 1 days, _payees());
    }

    // ---- Payments ----

    function test_paySuccess() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.expectEmit(true, true, true, true, address(pocket));
        emit AgentPaid(keyId, agent, payee, ONE / 10, "weather-data-feed");
        vm.prank(agent);
        pocket.pay(keyId, payee, ONE / 10, "weather-data-feed");
        assertEq(token.balanceOf(payee), ONE / 10);
        assertEq(pocket.keyOf(keyId).spent, ONE / 10);
        assertEq(pocket.remainingCap(keyId), ONE - ONE / 10);
    }

    function test_payPerPaymentCapReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.PerPaymentCapExceeded.selector);
        pocket.pay(keyId, payee, 2 * ONE, "too big");
    }

    function test_payTotalCapEnforced() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 2);
        vm.startPrank(agent);
        pocket.pay(keyId, payee, ONE / 2, "first");
        pocket.pay(keyId, payee, ONE / 2, "second"); // spent == total cap exactly: allowed
        vm.expectRevert(AgentPocket.TotalCapExceeded.selector);
        pocket.pay(keyId, payee, ONE / 10, "third");
        vm.stopPrank();
        assertEq(pocket.keyOf(keyId).spent, ONE);
        (bool usable, string memory reason) = pocket.keyStatus(keyId);
        assertFalse(usable);
        assertEq(reason, "cap exhausted");
    }

    function test_payExpiredReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.KeyExpired.selector);
        pocket.pay(keyId, payee, ONE / 10, "late");
        (bool usable, string memory reason) = pocket.keyStatus(keyId);
        assertFalse(usable);
        assertEq(reason, "expired");
    }

    function test_payRevokedReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        pocket.revokeKey(keyId);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.AlreadyRevoked.selector);
        pocket.pay(keyId, payee, ONE / 10, "after revoke");
        (bool usable, string memory reason) = pocket.keyStatus(keyId);
        assertFalse(usable);
        assertEq(reason, "revoked");
    }

    function test_payWrongCallerReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(stranger);
        vm.expectRevert(AgentPocket.NotKeyAgent.selector);
        pocket.pay(keyId, payee, ONE / 10, "not the agent");
    }

    function test_payNonAllowlistedReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.PayeeNotAllowed.selector);
        pocket.pay(keyId, stranger, ONE / 10, "stranger");
    }

    function test_payInsufficientPocketBalanceReverts() public {
        _fundedPocket(ONE / 20); // pocket holds less than one payment
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.InsufficientPocketBalance.selector);
        pocket.pay(keyId, payee, ONE / 10, "empty pocket");
    }

    function test_payZeroReverts() public {
        _fundedPocket(10 * ONE);
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.ZeroAmount.selector);
        pocket.pay(keyId, payee, 0, "zero");
    }

    function test_payUnknownKeyReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentPocket.KeyNotFound.selector);
        pocket.pay(999, payee, ONE / 10, "ghost");
    }

    // ---- Revocation ----

    function test_revoke() public {
        uint256 keyId = _key(ONE, ONE / 10);
        vm.expectEmit(true, false, false, false, address(pocket));
        emit KeyRevoked(keyId);
        pocket.revokeKey(keyId);
        assertTrue(pocket.keyOf(keyId).revoked);
        vm.expectRevert(AgentPocket.AlreadyRevoked.selector);
        pocket.revokeKey(keyId);
    }

    function test_revokeNotOwnerReverts() public {
        uint256 keyId = _key(ONE, ONE / 10);
        vm.prank(stranger);
        vm.expectRevert(AgentPocket.NotOwner.selector);
        pocket.revokeKey(keyId);
    }

    function test_revokeUnknownKeyReverts() public {
        vm.expectRevert(AgentPocket.KeyNotFound.selector);
        pocket.revokeKey(999);
    }

    // ---- Payee registry ----

    function test_registerPayee() public {
        vm.expectEmit(false, true, false, true, address(pocket));
        emit PayeeRegistered("weather-data-feed", payee);
        pocket.registerPayee("weather-data-feed", payee);
        assertEq(pocket.payeeName(payee), "weather-data-feed");
        assertEq(pocket.payeeByName("weather-data-feed"), payee);
        address[] memory list = pocket.registeredPayees();
        assertEq(list.length, 1);
        assertEq(list[0], payee);
    }

    function test_registerPayeeDuplicatesRevert() public {
        pocket.registerPayee("weather-data-feed", payee);
        vm.expectRevert(AgentPocket.PayeeAlreadyRegistered.selector);
        pocket.registerPayee("other-name", payee);
        vm.expectRevert(AgentPocket.NameTaken.selector);
        pocket.registerPayee("weather-data-feed", stranger);
    }

    function test_registerPayeeEmptyNameReverts() public {
        vm.expectRevert(AgentPocket.EmptyName.selector);
        pocket.registerPayee("", payee);
    }

    // ---- Reentrancy + safe transfers ----

    function test_reentrancyBlocked() public {
        ReentrantToken evil = new ReentrantToken();
        AgentPocket evilPocket = new AgentPocket(IERC20(address(evil)));
        evil.mint(address(evilPocket), 10 * ONE);
        Attacker attacker = new Attacker(evilPocket, 1, payee, ONE / 10);
        evil.setHook(address(attacker), evilPocket, 1, payee, ONE / 10);
        uint256 keyId = evilPocket.createKey(
            address(attacker), ONE, ONE / 10, block.timestamp + 1 days, _payees()
        );
        assertEq(keyId, 1);
        // The attacker (the agent) pays; the token tries to re-enter pay() mid-transfer.
        vm.prank(address(attacker));
        evilPocket.pay(1, payee, ONE / 10, "first");
        // Outer payment went through exactly once; the inner call was blocked by the guard.
        assertFalse(evil.innerCallSucceeded());
        assertEq(evilPocket.keyOf(1).spent, ONE / 10);
        assertEq(evil.balanceOf(payee), ONE / 10);
    }

    function test_safeTransferFalseReverts() public {
        FalseToken falseToken = new FalseToken();
        AgentPocket falsePocket = new AgentPocket(IERC20(address(falseToken)));
        vm.expectRevert();
        falsePocket.deposit(ONE);
    }

    function test_safeTransferNoReturnOk() public {
        NoReturnToken noReturn = new NoReturnToken();
        AgentPocket okPocket = new AgentPocket(IERC20(address(noReturn)));
        noReturn.mint(owner, 10 * ONE);
        noReturn.approve(address(okPocket), type(uint256).max);
        okPocket.deposit(ONE);
        assertEq(okPocket.pocketBalance(), ONE);
    }
}
