// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PayoutProxy} from "./PayoutProxy.sol";

interface IPayoutProxy {
    function forwardNative(address payable recipient) external payable;
    function forwardToken(address token, address recipient, uint256 amount) external;
}

/// @title PayoutFactory
/// @notice Sends outbound ETH or ERC-20 payments from a Hot Payout / Relayer wallet
///         through a fresh one-time CREATE2 proxy address so recipients never see
///         the main treasury/vault address or its balance.
contract PayoutFactory is Ownable {
    using SafeERC20 for IERC20;

    address public immutable implementation;
    mapping(address => bool) public relayers;

    event RelayerUpdated(address indexed relayer, bool allowed);
    event OutboundPayout(
        bytes32 indexed salt,
        address indexed proxy,
        address indexed recipient,
        address token,
        uint256 amount
    );

    error NotAuthorizedRelayer();
    error ZeroAddress();
    error ZeroAmount();

    modifier onlyRelayer() {
        if (msg.sender != owner() && !relayers[msg.sender]) {
            revert NotAuthorizedRelayer();
        }
        _;
    }

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        implementation = address(new PayoutProxy(address(this)));
    }

    function setRelayer(address relayer, bool allowed) external onlyOwner {
        if (relayer == address(0)) revert ZeroAddress();
        relayers[relayer] = allowed;
        emit RelayerUpdated(relayer, allowed);
    }

    /// @notice Predicts the fresh outbound sender proxy address for `salt`.
    function computeAddress(bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, salt, address(this));
    }

    /// @notice Deploys a fresh proxy for `salt` and forwards `msg.value` to `recipient`.
    function sendNativeViaFreshProxy(bytes32 salt, address payable recipient)
        external
        payable
        onlyRelayer
        returns (address proxy)
    {
        if (recipient == address(0)) revert ZeroAddress();
        if (msg.value == 0) revert ZeroAmount();

        proxy = _ensureProxy(salt);
        IPayoutProxy(proxy).forwardNative{value: msg.value}(recipient);
        emit OutboundPayout(salt, proxy, recipient, address(0), msg.value);
    }

    /// @notice Pulls `amount` of `token` from the relayer into a fresh proxy, then forwards to `recipient`.
    function sendTokenViaFreshProxy(
        bytes32 salt,
        address token,
        address recipient,
        uint256 amount
    ) external onlyRelayer returns (address proxy) {
        if (token == address(0) || recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        proxy = _ensureProxy(salt);
        uint256 balBefore = IERC20(token).balanceOf(proxy);
        IERC20(token).safeTransferFrom(msg.sender, proxy, amount);
        uint256 received = IERC20(token).balanceOf(proxy) - balBefore;
        if (received == 0) revert ZeroAmount();
        IPayoutProxy(proxy).forwardToken(token, recipient, received);
        emit OutboundPayout(salt, proxy, recipient, token, received);
    }

    function _ensureProxy(bytes32 salt) internal returns (address proxy) {
        proxy = Clones.predictDeterministicAddress(implementation, salt, address(this));
        if (proxy.code.length == 0) {
            Clones.cloneDeterministic(implementation, salt);
        }
    }
}
