// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test helper that rejects incoming native ETH transfers.
contract RejectEth {
    receive() external payable {
        revert("ETH rejected");
    }
}

/// @dev Test helper ERC-20 that returns false on transfer/transferFrom to verify SafeERC20.
contract FalseReturnERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure returns (bool) {
        return false;
    }
}
