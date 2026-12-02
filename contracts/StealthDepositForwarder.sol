// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title StealthDepositForwarder
/// @notice Minimal implementation for ERC-1167 CREATE2 deposit proxies that sweep
///         to a per-payment immutable stealth address rather than a single static vault.
contract StealthDepositForwarder {
    using SafeERC20 for IERC20;

    address public recipient;
    bool private _initialized;

    error ZeroAddress();
    error AlreadyInitialized();
    error NotInitialized();
    error NativeSweepFailed();

    constructor() {
        // Lock the implementation contract itself against initialization.
        _initialized = true;
    }

    receive() external payable {}

    /// @notice Initializes the one-time stealth recipient once upon clone deployment.
    function initialize(address _recipient) external {
        if (_initialized) revert AlreadyInitialized();
        if (_recipient == address(0)) revert ZeroAddress();
        _initialized = true;
        recipient = _recipient;
    }

    /// @notice Sweeps the entire native ETH balance held by this proxy to `recipient`.
    function sweepNative() external returns (uint256 balance) {
        if (recipient == address(0)) revert NotInitialized();
        balance = address(this).balance;
        if (balance > 0) {
            (bool success, ) = payable(recipient).call{value: balance}("");
            if (!success) revert NativeSweepFailed();
        }
    }

    /// @notice Sweeps the entire balance of `token` held by this proxy to `recipient`.
    function sweepToken(address token) external returns (uint256 balance) {
        if (recipient == address(0)) revert NotInitialized();
        if (token == address(0)) revert ZeroAddress();
        balance = IERC20(token).balanceOf(address(this));
        if (balance > 0) {
            IERC20(token).safeTransfer(recipient, balance);
        }
    }
}
