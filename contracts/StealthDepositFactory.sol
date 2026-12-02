// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

interface IStealthDepositForwarder {
    function initialize(address _recipient) external;
    function sweepNative() external returns (uint256);
    function sweepToken(address token) external returns (uint256);
}

/// @title StealthDepositFactory
/// @notice Generates counterfactual CREATE2 deposit addresses bound to a per-payment
///         ERC-5564 stealth address. The stealth destination is committed in the
///         CREATE2 salt so no relayer or attacker can redirect swept funds.
contract StealthDepositFactory {
    address public immutable implementation;

    event StealthSwept(
        bytes32 indexed orderSalt,
        address indexed proxy,
        address indexed stealthRecipient,
        address token,
        uint256 amount
    );

    error ZeroAddress();

    constructor(address _implementation) {
        if (_implementation == address(0)) revert ZeroAddress();
        implementation = _implementation;
    }

    /// @notice Computes the deterministic CREATE2 salt binding `orderSalt` to `stealthRecipient`.
    function computeSalt(bytes32 orderSalt, address stealthRecipient)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(orderSalt, stealthRecipient));
    }

    /// @notice Predicts the zero-gas counterfactual deposit address for `(orderSalt, stealthRecipient)`.
    function computeAddress(bytes32 orderSalt, address stealthRecipient)
        public
        view
        returns (address)
    {
        if (stealthRecipient == address(0)) revert ZeroAddress();
        bytes32 salt = computeSalt(orderSalt, stealthRecipient);
        return Clones.predictDeterministicAddress(implementation, salt, address(this));
    }

    /// @notice Atomically deploys (and initializes) the proxy and sweeps native ETH to `stealthRecipient`.
    function deployAndSweepNative(bytes32 orderSalt, address stealthRecipient)
        external
        returns (address proxy, uint256 amount)
    {
        proxy = _ensureProxy(orderSalt, stealthRecipient);
        amount = IStealthDepositForwarder(proxy).sweepNative();
        emit StealthSwept(orderSalt, proxy, stealthRecipient, address(0), amount);
    }

    /// @notice Atomically deploys (and initializes) the proxy and sweeps `token` to `stealthRecipient`.
    function deployAndSweepToken(
        bytes32 orderSalt,
        address stealthRecipient,
        address token
    ) external returns (address proxy, uint256 amount) {
        if (token == address(0)) revert ZeroAddress();
        proxy = _ensureProxy(orderSalt, stealthRecipient);
        amount = IStealthDepositForwarder(proxy).sweepToken(token);
        emit StealthSwept(orderSalt, proxy, stealthRecipient, token, amount);
    }

    function _ensureProxy(bytes32 orderSalt, address stealthRecipient)
        internal
        returns (address proxy)
    {
        if (stealthRecipient == address(0)) revert ZeroAddress();
        bytes32 salt = computeSalt(orderSalt, stealthRecipient);
        proxy = Clones.predictDeterministicAddress(implementation, salt, address(this));
        if (proxy.code.length == 0) {
            Clones.cloneDeterministic(implementation, salt);
            IStealthDepositForwarder(proxy).initialize(stealthRecipient);
        }
    }
}
