# Ethereum Sepolia Live Proof of Work

**Network:** Ethereum Sepolia (`chainId: 11155111`)  
**Timestamp:** `2026-12-02T06:18:03.461Z`  
**Raw Proof JSON:** [`proof.json`](proof.json)

---

## 1. Deployed Contracts

| Contract | Address | Sepolia Etherscan |
|---|---|---|
| **DepositForwarder** | `0x5d32d992d194C2Ad29AC5Adf7511BdA4D353021c` | [View on Etherscan](https://sepolia.etherscan.io/address/0x5d32d992d194C2Ad29AC5Adf7511BdA4D353021c) |
| **DepositFactory** | `0x3DD643C09b98D4FBa8e2E0e9C894F3c57C826eDa` | [View on Etherscan](https://sepolia.etherscan.io/address/0x3DD643C09b98D4FBa8e2E0e9C894F3c57C826eDa) |
| **PayoutFactory** | `0xA690dbB27b3E502Ca2747a2afB15Bf103eb9162D` | [View on Etherscan](https://sepolia.etherscan.io/address/0xA690dbB27b3E502Ca2747a2afB15Bf103eb9162D) |
| **MockERC20 (`tUSDC`)** | `0xbe5Aa7d7D98bC8A7a8EC7555024beE897F40755D` | [View on Etherscan](https://sepolia.etherscan.io/address/0xbe5Aa7d7D98bC8A7a8EC7555024beE897F40755D) |

### Role Wallets (Public Addresses Only)

| Role | Address | Sepolia Etherscan |
|---|---|---|
| **Relayer / Deployer** | `0x0D77f24313BB830533E7916752e218C322963D2c` | [View on Etherscan](https://sepolia.etherscan.io/address/0x0D77f24313BB830533E7916752e218C322963D2c) |
| **Main Vault (Cold)** | `0x91fDb9bE8c26E39390D5d3c3a33362675D1D9d56` | [View on Etherscan](https://sepolia.etherscan.io/address/0x91fDb9bE8c26E39390D5d3c3a33362675D1D9d56) |
| **Hot Payout Wallet** | `0x41dFdbd24908A75e084188f0b698c17C58095dae` | [View on Etherscan](https://sepolia.etherscan.io/address/0x41dFdbd24908A75e084188f0b698c17C58095dae) |
| **Demo Sender** | `0x652a2DE1B333b57299557CCe0Bd78f0c8e5945c2` | [View on Etherscan](https://sepolia.etherscan.io/address/0x652a2DE1B333b57299557CCe0Bd78f0c8e5945c2) |

---

## 2. Faucet Funding & Relayer Setup

The Relayer wallet (`0x0D77f24313BB830533E7916752e218C322963D2c`) was funded with **0.05 Sepolia ETH** via the Google Cloud Web3 Sepolia Faucet, then funded `DemoSender` and `HotPayout` on-chain:

- **Fund DemoSender (`0.006 ETH`):** [`0xb77ad47c3d6ee831e3bafeb88761c4576c30ca8755af28f4cc8d98784c2ca5b1`](https://sepolia.etherscan.io/tx/0xb77ad47c3d6ee831e3bafeb88761c4576c30ca8755af28f4cc8d98784c2ca5b1)
- **Fund HotPayout (`0.006 ETH`):** [`0x9d8b31816f811433d26d80fd1dd95edcde6a683ece00cad23f0cb3cbd4558ba9`](https://sepolia.etherscan.io/tx/0x9d8b31816f811433d26d80fd1dd95edcde6a683ece00cad23f0cb3cbd4558ba9)
- **Authorize HotPayout on `PayoutFactory` (`setRelayer`):** [`0xed095bedda7d31a72f132e32567d584f183d22639a455cff67349ee893663b5c`](https://sepolia.etherscan.io/tx/0xed095bedda7d31a72f132e32567d584f183d22639a455cff67349ee893663b5c)

### Screenshots

![Google Cloud Web3 Sepolia Faucet Funding](01-faucet-funding.jpg)

![Sepolia Etherscan Relayer Funded Balance](02-etherscan-relayer-funded.jpg)

---

## 3. Live ETH Deposit, Sweep (Withdrawal to Vault) & Outbound Payout

- **Order Reference:** `sepolia-eth-1796192165914`
- **Counterfactual Deposit Proxy:** [`0x3c8f0e9766d51969aCeA41A0C98613Ba9D8EbD01`](https://sepolia.etherscan.io/address/0x3c8f0e9766d51969aCeA41A0C98613Ba9D8EbD01)
- **MainVault ETH Balance:** `0.0 ETH` → **`0.001 ETH`**
- **One-Time Outbound Proxy:** [`0x2A7E52B0B8F5eD36076d746e99434e96F875CA60`](https://sepolia.etherscan.io/address/0x2A7E52B0B8F5eD36076d746e99434e96F875CA60)
- **Outbound Recipient:** [`0xf6f6ed9223C7cc62e56a26d90bF435f1Ca6403a5`](https://sepolia.etherscan.io/address/0xf6f6ed9223C7cc62e56a26d90bF435f1Ca6403a5)

| Step | Amount | Block | Gas Used | Transaction Hash |
|---|---|---|---|---|
| **1. ETH Deposit to Counterfactual Proxy** | `0.001 ETH` | `12255062` | — | [`0x12a9e9e4c4ffc4b6e5e3f431e0161938831da44096139f9a49d25c625003e99a`](https://sepolia.etherscan.io/tx/0x12a9e9e4c4ffc4b6e5e3f431e0161938831da44096139f9a49d25c625003e99a) |
| **2. Deploy & Sweep ETH to MainVault** | `0.001 ETH` | `12255063` | `302167` | [`0x74d7e3de31fa7766f04189892afbb902fcdd68e156ab33d6009deb4a4581036d`](https://sepolia.etherscan.io/tx/0x74d7e3de31fa7766f04189892afbb902fcdd68e156ab33d6009deb4a4581036d) |
| **3. Outbound ETH Payout via Fresh Proxy** | `0.0005 ETH` | `12255064` | `506115` | [`0xb3d20a486cf8e55efc8e3847d01109f3e6a53411bbb98345aab30a5b36168126`](https://sepolia.etherscan.io/tx/0xb3d20a486cf8e55efc8e3847d01109f3e6a53411bbb98345aab30a5b36168126) |

### ETH Flow Screenshots

![ETH Deposit to Counterfactual Proxy](03-eth-deposit.jpg)

![Deploy and Sweep ETH to MainVault](04-eth-deploy-and-sweep.jpg)

![Outbound ETH Payout via Fresh Proxy](05-eth-outbound-payout.jpg)

---

## 4. Live ERC-20 (`tUSDC`) Deposit, Sweep & Outbound Transfer

- **Token Contract (`MockERC20` / `tUSDC`):** [`0xbe5Aa7d7D98bC8A7a8EC7555024beE897F40755D`](https://sepolia.etherscan.io/address/0xbe5Aa7d7D98bC8A7a8EC7555024beE897F40755D)
- **Order Reference:** `sepolia-usdc-1796192200221`
- **Counterfactual Deposit Proxy:** [`0xC0bfcFCAaE1e5468d6Ab9aeD52d70Dd85C9DB3A9`](https://sepolia.etherscan.io/address/0xC0bfcFCAaE1e5468d6Ab9aeD52d70Dd85C9DB3A9)
- **MainVault `tUSDC` Balance:** `0.0 tUSDC` → **`25.0 tUSDC`**
- **One-Time Outbound Proxy:** [`0x8F6789d7E5439c3C44bF0F5603d6B637Db3C87F5`](https://sepolia.etherscan.io/address/0x8F6789d7E5439c3C44bF0F5603d6B637Db3C87F5)
- **Outbound Recipient:** [`0x61D9a9CDB4eFd96E503D649d25E2CA606720EA8e`](https://sepolia.etherscan.io/address/0x61D9a9CDB4eFd96E503D649d25E2CA606720EA8e)

| Step | Amount | Block | Gas Used | Transaction Hash |
|---|---|---|---|---|
| **1. Mint `tUSDC` to DemoSender (`faucet`)** | `25.0 tUSDC` | — | — | [`0x94728a76e4dd3cb117322345817fe087845218bbdfcc80c1b3230ea3f08a7bcd`](https://sepolia.etherscan.io/tx/0x94728a76e4dd3cb117322345817fe087845218bbdfcc80c1b3230ea3f08a7bcd) |
| **2. Transfer `tUSDC` to Counterfactual Proxy** | `25.0 tUSDC` | `12255066` | — | [`0xc25411bb99920bef31bf71f8728a65dcb4c43ca8ed8212952566f0d731596d3b`](https://sepolia.etherscan.io/tx/0xc25411bb99920bef31bf71f8728a65dcb4c43ca8ed8212952566f0d731596d3b) |
| **3. Deploy & Sweep `tUSDC` to MainVault** | `25.0 tUSDC` | `12255067` | `408547` | [`0x065af882438701709291d0032bb7162842ae4e3e0ce4fba40a68f6327a92eea4`](https://sepolia.etherscan.io/tx/0x065af882438701709291d0032bb7162842ae4e3e0ce4fba40a68f6327a92eea4) |
| **4. Mint `tUSDC` to HotPayout (`faucet`)** | `10.0 tUSDC` | — | — | [`0x0eb4ccae21cb53e808ed3561429995adda8ba5851c97708b42f5d39eff6b0b5e`](https://sepolia.etherscan.io/tx/0x0eb4ccae21cb53e808ed3561429995adda8ba5851c97708b42f5d39eff6b0b5e) |
| **5. Approve `PayoutFactory`** | `10.0 tUSDC` | — | — | [`0xcfb31fc6b18a271eb0853ea5879e13f28012a5e32d94f42b3179f38cba78a079`](https://sepolia.etherscan.io/tx/0xcfb31fc6b18a271eb0853ea5879e13f28012a5e32d94f42b3179f38cba78a079) |
| **6. Outbound `tUSDC` Payout via Fresh Proxy** | `10.0 tUSDC` | `12255070` | `420140` | [`0xa568a8c5255e8c22241c2fa41db335ac1d6abeaf754c164cfc085b3b01677376`](https://sepolia.etherscan.io/tx/0xa568a8c5255e8c22241c2fa41db335ac1d6abeaf754c164cfc085b3b01677376) |

### ERC-20 (`tUSDC`) Flow Screenshots

![Transfer 25 tUSDC to Counterfactual Proxy](06-tusdc-transfer.jpg)

![Deploy and Sweep 25 tUSDC to MainVault](07-tusdc-deploy-and-sweep.jpg)

![Outbound 10 tUSDC Payout via Fresh Proxy](08-tusdc-outbound-payout.jpg)

---

## 5. On-Chain Vault & Factory Contract Screenshots

![MainVault Address Balance and Internal/Token Transfers](09-main-vault-address.jpg)

![DepositFactory Contract on Sepolia Etherscan](10-deposit-factory-contract.jpg)

![PayoutFactory Contract on Sepolia Etherscan](11-payout-factory-contract.jpg)
