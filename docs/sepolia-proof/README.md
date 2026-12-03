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

---

## 6. Stealth-Routed Multi-Payment Flow (`StealthDepositFactory`)

**Raw Stealth Proof JSON:** [`stealth-proof.json`](stealth-proof.json)

- **StealthDepositForwarder:** [`0x3607eA5C2d23EFa00F3bF37d40f871DdD70E45fC`](https://sepolia.etherscan.io/address/0x3607eA5C2d23EFa00F3bF37d40f871DdD70E45fC)
- **StealthDepositFactory:** [`0x742d9b716036D78A8CE240f5641D9792A56653e3`](https://sepolia.etherscan.io/address/0x742d9b716036D78A8CE240f5641D9792A56653e3)

| Step | Proxy / Stealth Address | Amount | Block | Transaction Hash |
|---|---|---|---|---|
| **Payment 1 Deposit** | `P₁ = 0x54c9Fb76cdfaDdDdA8ac88353C2ab86ce987A78A` | `0.0005 ETH` | `12258332` | [`0x955a0b6335d506746bd5ec9af6a380937aa1c67540864bc9c690985a3b5d181d`](https://sepolia.etherscan.io/tx/0x955a0b6335d506746bd5ec9af6a380937aa1c67540864bc9c690985a3b5d181d) |
| **Payment 1 Sweep → `S₁`** | `S₁ = 0xe64BE8c75eC630aBbF97ab951f75477162CB59ea` | `0.0005 ETH` | `12258333` | [`0xe4170380bcf896532964c5478832f43228fbf9903e69d82807a8631394f69818`](https://sepolia.etherscan.io/tx/0xe4170380bcf896532964c5478832f43228fbf9903e69d82807a8631394f69818) |
| **Payment 2 Deposit** | `P₂ = 0x9D7d6B22b57F95A474e7266Be2343a1293f5800C` | `0.0005 ETH` | `12258334` | [`0xd6fed08ad8c7359e4b111740070f0d4bab530be24fac9ea3bada409c9fcfb5bb`](https://sepolia.etherscan.io/tx/0xd6fed08ad8c7359e4b111740070f0d4bab530be24fac9ea3bada409c9fcfb5bb) |
| **Payment 2 Sweep → `S₂`** | `S₂ = 0xD19083BAff40DA8bcE686B9378a6Ce42436e22B3` | `0.0005 ETH` | `12258335` | [`0xa5f89670779c6a3513d72768e797c262097fb216410fe919e73d057bd7e0ae8e`](https://sepolia.etherscan.io/tx/0xa5f89670779c6a3513d72768e797c262097fb216410fe919e73d057bd7e0ae8e) |
| **Direct Spend from Recovered `S₁`** | `S₁ → 0xd08F04b7bD22976bCd5C291A69eD059735BA7aaA` | `0.0002 ETH` | `12258336` | [`0x45ad1d1d3c92e373a092518ad12073eb7e791e66f34b06f38c5764dadf40ef18`](https://sepolia.etherscan.io/tx/0x45ad1d1d3c92e373a092518ad12073eb7e791e66f34b06f38c5764dadf40ef18) |

### What Etherscan Shows vs. What Is Improved
- **Still publicly visible on Etherscan:** Each individual deposit (`DemoSender → Pᵢ`), each sweep (`Pᵢ → Sᵢ`), exact amounts, timestamps, the relayer executing `deployAndSweepNative`, and the subsequent spending transaction out of `S₁`.
- **Privacy improvement:** Unlike `DepositFactory` (which sweeps every payment to a single static `MainVault`), `P₁` and `P₂` sweep to distinct, unlinked ERC-5564 stealth addresses (`S₁` and `S₂`). The transactions do **not** expose a common master-wallet destination or consolidated balance through the demonstrated flow.

---

## 7. Coinbase Wallet Live End-to-End Demo (`0x82BA0544cd9Eb56D08b6cae2f9961808cD5409A4`)

| Step | Details | Transaction / Address |
|---|---|---|
| **1. Fund Coinbase Wallet** | `0.005 Sepolia ETH` sent to `0x82BA0544cd9Eb56D08b6cae2f9961808cD5409A4` (Block `12258264`) | [`0xf009000a41c26cd9e6763d83c00258ee4c475e57c773fde0580c54a33b6c0d6c`](https://sepolia.etherscan.io/tx/0xf009000a41c26cd9e6763d83c00258ee4c475e57c773fde0580c54a33b6c0d6c) |
| **2. Coinbase Wallet → Fresh Proxy (`coinbase-live-1`)** | Sent `0.00000600947092618 ETH` to counterfactual proxy [`0xE6979E9125e7Be9358668A9FB4C78cDf9CB388d0`](https://sepolia.etherscan.io/address/0xE6979E9125e7Be9358668A9FB4C78cDf9CB388d0) (Block `12258373`) | [`0x3431a0d057d1c5fa5da273b73059545eba71d9cdaacba519ebda61ff3ef3aba9`](https://sepolia.etherscan.io/tx/0x3431a0d057d1c5fa5da273b73059545eba71d9cdaacba519ebda61ff3ef3aba9) |
| **3. Atomic Sweep `P → Stealth S`** | Swept `0.00000600947092618 ETH` to [`0x37c29bb5D096FaB8a74a32A806DBA1eBBE0E8970`](https://sepolia.etherscan.io/address/0x37c29bb5D096FaB8a74a32A806DBA1eBBE0E8970) (Block `12258376`, Gas `414726`) | [`0x4eec2f2871e6e6f137ce411d1b3c596e9a36d3e58629d68ad6dd7b6aa83c4f8c`](https://sepolia.etherscan.io/tx/0x4eec2f2871e6e6f137ce411d1b3c596e9a36d3e58629d68ad6dd7b6aa83c4f8c) |
| **4. Direct Outbound Spend from Recovered `S` (No `PayoutFactory`)** | Recovered `S`'s key locally via ERC-5564 and sent `0.000002 ETH` directly to [`0xa8c547bC69Ffe1c2Bd21ffB1681021eaA4E0aa0a`](https://sepolia.etherscan.io/address/0xa8c547bC69Ffe1c2Bd21ffB1681021eaA4E0aa0a) (Block `12258398`, Gas `204600`); remaining `0.00000400946888018 ETH` stays at `S` | [`0x34305b360df0c7d7ca1a5254e0d8d6aed70b68d46549969a1fa2a0a81b0f975c`](https://sepolia.etherscan.io/tx/0x34305b360df0c7d7ca1a5254e0d8d6aed70b68d46549969a1fa2a0a81b0f975c) |
| **5. Outbound Payout via Fresh `PayoutProxy` (`coinbase-payout-1`)** | Sent `0.0005 ETH` via fresh proxy [`0xb88671e7130fD252e7a2fd3d13Ceea2D5b614Ae9`](https://sepolia.etherscan.io/address/0xb88671e7130fD252e7a2fd3d13Ceea2D5b614Ae9) → Coinbase Wallet (Gas `322515`) | [`0x0decc213c7b1f60142b98a7d579e0f0b3e8a09260e5b69b712833d49b04123c1`](https://sepolia.etherscan.io/tx/0x0decc213c7b1f60142b98a7d579e0f0b3e8a09260e5b69b712833d49b04123c1) |

![Coinbase Wallet Send to Counterfactual Deposit Proxy](12-coinbase-wallet-send.png)

![StealthDepositFactory Atomic Sweep to Stealth S](13-stealth-sweep-from-coinbase-proxy.jpg)

![Direct Outbound Spend from Recovered Stealth S](14-direct-stealth-spend.jpg)

![Stealth Address S Remaining Balance on Etherscan](15-stealth-address-remaining-balance.jpg)
