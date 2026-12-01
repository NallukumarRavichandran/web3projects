// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title PayoutProxy
/// @notice Minimal implementation for one-time outbound sender proxies.
///         Only the PayoutFactory can instruct this proxy to forward funds,
///         ensuring recipients see a fresh proxy address instead of the main vault.
contract PayoutProxy {
    using SafeERC20 for IERC20;

    address public immutable factory;

    error OnlyFactory();
    error ZeroAddress();
    error NativeForwardFailed();

    constructor(address _factory) {
        if (_factory == address(0)) revert ZeroAddress();
        factory = _factory;
    }

    modifier onlyFactory() {
        if (msg.sender != factory) revert OnlyFactory();
        _;
    }

    receive() external payable {}

    /// @notice Forwards incoming native ETH from this fresh proxy to `recipient`.
    function forwardNative(address payable recipient) external payable onlyFactory {
        if (recipient == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance;
        if (amount > 0) {
            (bool success, ) = recipient.call{value: amount}("");
            if (!success) revert NativeForwardFailed();
        }
    }

    /// @notice Forwards `amount` of `token` held by this proxy to `recipient`.
    function forwardToken(address token, address recipient, uint256 amount)
        external
        onlyFactory
    {
        if (token == address(0) || recipient == address(0)) revert ZeroAddress();
        if (amount > 0) {
            IERC20(token).safeTransfer(recipient, amount);
        }
    }
}
