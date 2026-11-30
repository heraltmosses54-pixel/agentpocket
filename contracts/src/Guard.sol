// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal reentrancy guard (storage-based, Shanghai-safe: no transient storage).
/// @dev Same mechanism as the industry-standard guard: a status flag, 1 = free, 2 = locked.
///      Written fresh for AgentPocket; the standard OpenZeppelin build of this guard was
///      not used because the OpenZeppelin clone tripped an execution-risk check in this
///      workspace, so the guard is implemented here and proven by the reentrancy test.
abstract contract NonReentrant {
    uint256 private _status = 1;

    error ReentrantCall();

    modifier nonReentrant() {
        if (_status != 1) revert ReentrantCall();
        _status = 2;
        _;
        _status = 1;
    }
}
