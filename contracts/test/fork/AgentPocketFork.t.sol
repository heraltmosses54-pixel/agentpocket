// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentPocket} from "../../src/AgentPocket.sol";
import {IERC20, IERC20Permit} from "../../src/IERC20.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
}

/// @notice Runs AgentPocket against the REAL tUSD8 on a local fork of Aevum testnet.
///         No funds needed: `deal` writes a balance into the fork only.
///         Run with: forge test --match-path 'test/fork/*' --fork-url aevum --evm-version shanghai
contract AgentPocketForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);

    uint256 constant ONE = 1e6; // 1 tUSD8 (6 decimals)

    function test_realTusd8_domain() public view {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        bytes32 expected = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256("tUSD8"),
                keccak256("2"),
                uint256(44005),
                address(TUSD8)
            )
        );
        assertEq(TUSD8.DOMAIN_SEPARATOR(), expected);
    }

    function test_realTusd8_permitDeposit() public {
        (address funder, uint256 key) = makeAddrAndKey("funder");
        deal(address(TUSD8), funder, 10 * ONE);
        AgentPocket pocket = new AgentPocket(TUSD8);

        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = Signing.signPermit(
            vm,
            key,
            TUSD8.DOMAIN_SEPARATOR(),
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
        assertEq(TUSD8.balanceOf(funder), 5 * ONE);
    }

    function test_realTusd8_fullFlow() public {
        address owner = address(this);
        address agent = makeAddr("agent");
        address feed = makeAddr("weather-feed");
        deal(address(TUSD8), owner, 100 * ONE);

        AgentPocket pocket = new AgentPocket(TUSD8);
        TUSD8.approve(address(pocket), 10 * ONE);
        pocket.deposit(10 * ONE);
        assertEq(pocket.pocketBalance(), 10 * ONE);

        pocket.registerPayee("weather-data-feed", feed);
        address[] memory payees = new address[](1);
        payees[0] = feed;
        uint256 keyId = pocket.createKey(agent, ONE, ONE / 10, block.timestamp + 1 days, payees);

        vm.prank(agent);
        pocket.pay(keyId, feed, ONE / 10, "weather-data-feed");
        assertEq(TUSD8.balanceOf(feed), ONE / 10);
        assertEq(pocket.keyOf(keyId).spent, ONE / 10);

        // Over-cap payment reverts on the real token too.
        vm.prank(agent);
        vm.expectRevert(AgentPocket.PerPaymentCapExceeded.selector);
        pocket.pay(keyId, feed, 2 * ONE, "too big");

        // Owner revokes; the next payment reverts.
        pocket.revokeKey(keyId);
        vm.prank(agent);
        vm.expectRevert(AgentPocket.AlreadyRevoked.selector);
        pocket.pay(keyId, feed, ONE / 10, "after revoke");

        // Unspent funds come back to the owner.
        pocket.withdraw(9 * ONE + 9 * (ONE / 10)); // 10 - 0.1 paid = 9.9 left
        assertEq(pocket.pocketBalance(), 0);
    }
}
