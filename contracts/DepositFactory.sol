// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

interface IDepositForwarder {
    function mainWallet() external view returns (address);
    function sweepNative() external returns (uint256);
    function sweepToken(address token) external returns (uint256);
}

/// @title DepositFactory
/// @notice Generates counterfactual CREATE2 deposit addresses at zero gas and deploys
///         ERC-1167 minimal proxies on-demand to sweep funds into the main wallet.
contract DepositFactory {
    address public immutable implementation;

    event Swept(
        bytes32 indexed salt,
        address indexed proxy,
        address indexed token,
        uint256 amount
    );

    error ZeroAddress();

    constructor(address _implementation) {
        if (_implementation == address(0)) revert ZeroAddress();
        implementation = _implementation;
    }

    /// @notice Returns the main vault address configured on the forwarder implementation.
    function mainWallet() external view returns (address) {
        return IDepositForwarder(implementation).mainWallet();
    }

    /// @notice Off-chain / view helper to compute a fresh deposit address for any unique salt.
    function computeAddress(bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, salt, address(this));
    }

    /// @notice Deploys the minimal proxy (if not yet deployed) and sweeps all native ETH.
    function deployAndSweepNative(bytes32 salt)
        public
        returns (address proxy, uint256 amount)
    {
        proxy = _ensureProxy(salt);
        amount = IDepositForwarder(proxy).sweepNative();
        emit Swept(salt, proxy, address(0), amount);
    }

    /// @notice Deploys the minimal proxy (if not yet deployed) and sweeps all `token` balance.
    function deployAndSweepToken(bytes32 salt, address token)
        public
        returns (address proxy, uint256 amount)
    {
        if (token == address(0)) revert ZeroAddress();
        proxy = _ensureProxy(salt);
        amount = IDepositForwarder(proxy).sweepToken(token);
        emit Swept(salt, proxy, token, amount);
    }

    /// @notice Sweeps native ETH from multiple deposit salts in a single transaction.
    function deployAndSweepBatchNative(bytes32[] calldata salts) external {
        uint256 len = salts.length;
        for (uint256 i = 0; i < len; i++) {
            deployAndSweepNative(salts[i]);
        }
    }

    /// @notice Sweeps `token` from multiple deposit salts in a single transaction.
    function deployAndSweepBatchToken(bytes32[] calldata salts, address token)
        external
    {
        if (token == address(0)) revert ZeroAddress();
        uint256 len = salts.length;
        for (uint256 i = 0; i < len; i++) {
            deployAndSweepToken(salts[i], token);
        }
    }

    function _ensureProxy(bytes32 salt) internal returns (address proxy) {
        proxy = Clones.predictDeterministicAddress(implementation, salt, address(this));
        if (proxy.code.length == 0) {
            Clones.cloneDeterministic(implementation, salt);
        }
    }
}
