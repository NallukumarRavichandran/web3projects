// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title DepositForwarder
/// @notice Minimal implementation contract for ERC-1167 CREATE2 deposit proxies.
///         Sweeps native ETH or ERC-20 tokens to an immutable main vault wallet.
contract DepositForwarder {
    using SafeERC20 for IERC20;

    address public immutable mainWallet;

    error ZeroAddress();
    error NativeSweepFailed();

    constructor(address _mainWallet) {
        if (_mainWallet == address(0)) revert ZeroAddress();
        mainWallet = _mainWallet;
    }

    receive() external payable {}

    /// @notice Sweeps the entire native ETH balance held by this proxy to mainWallet.
    function sweepNative() external returns (uint256 balance) {
        balance = address(this).balance;
        if (balance > 0) {
            (bool success, ) = payable(mainWallet).call{value: balance}("");
            if (!success) revert NativeSweepFailed();
        }
    }

    /// @notice Sweeps the entire balance of `token` held by this proxy to mainWallet.
    function sweepToken(address token) external returns (uint256 balance) {
        if (token == address(0)) revert ZeroAddress();
        balance = IERC20(token).balanceOf(address(this));
        if (balance > 0) {
            IERC20(token).safeTransfer(mainWallet, balance);
        }
    }
}
