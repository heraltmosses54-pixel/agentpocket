// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {AgentPocket} from "../src/AgentPocket.sol";
import {IERC20} from "../src/IERC20.sol";

/// @notice Deploy AgentPocket. Token defaults to the real tUSD8 on Aevum testnet;
///         override with TOKEN=<address> for a local mock.
///         Fork:  forge script script/Deploy.s.sol --rpc-url fork --broadcast --unlocked --sender <throwaway>
///         Aevum: forge script script/Deploy.s.sol --rpc-url aevum --broadcast --legacy --account <keystore>
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external {
        address token = vm.envOr("TOKEN", TUSD8);
        vm.startBroadcast();
        AgentPocket pocket = new AgentPocket(IERC20(token));
        vm.stopBroadcast();
        console.log("AgentPocket deployed at:", address(pocket));
        console.log("token:", token);
        console.log("owner:", pocket.owner());
    }
}
