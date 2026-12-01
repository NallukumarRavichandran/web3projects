# High-Level Design: Blockchain Wallet Address & Balance Hiding

## 1. Executive Summary

Public blockchains expose every wallet's full balance and transaction history to anyone who knows its address. If a business or user shares one main wallet for payments and payouts, senders and recipients can immediately inspect total holdings and trace counterparties on block explorers like Etherscan.

This project implements a **testnet-ready, automated architecture** on **Ethereum Sepolia** (with local Hardhat support) that hides the main wallet across both **Receive** and **Send** workflows:

| Flow | Problem Solved | Mechanism Used | Smart Contracts / Module |
| :--- | :--- | :--- | :--- |
| **Receive** | Hide Main Vault address & balance from senders | Counterfactual `CREATE2` + ERC-1167 Minimal Proxy Sweep | `DepositFactory.sol`, `DepositForwarder.sol`, `src/sweeper.ts` |
| **Send** | Hide Main Vault address & balance from recipients | Hot Payout Wallet isolation + One-Time Outbound Proxies | `PayoutFactory.sol`, `PayoutProxy.sol` |
| **Unlinkable** | Break post-sweep on-chain tracing | ERC-5564 Stealth Addresses (`secp256k1` ECDH + View Tags) | `src/stealth.ts` |
| **Automation** | Zero-CLI onboarding & background sweeping | Web UI Sepolia Wizard + 6s Auto-Sweeper + `auto:sepolia` | `src/server.ts`, `src/deployer.ts`, `public/index.html` |

---

## 2. System Architecture Overview

```mermaid
flowchart TB
    subgraph Inbound["1. Receive Flow (Hide Main Vault from Sender)"]
        S["Sender / Sepolia Faucet"] -->|"ETH / tUSDC to 0xFresh..."| DP["Counterfactual CREATE2 Address"]
        UI["Web UI / Backend"] -.->|"computeAddress(keccak256(orderId))"| DP
        AS["Auto-Sweeper (6s poll)"] -->|"Detects balance > 0"| DF["DepositFactory"]
        DF -->|"Deploys ERC-1167 Clone + Sweeps"| DP
    end

    subgraph Storage["2. Isolated Storage"]
        DP -->|"Atomic sweep to immutable target"| MV["Main Vault (Cold Wallet)"]
    end

    subgraph Outbound["3. Send Flow (Hide Main Vault from Receiver)"]
        HP["Hot Payout Wallet (Funded Separately)"] -->|"sendViaFreshProxy(salt)"| PF["PayoutFactory"]
        PF -->|"Deploys 1-Time Clone"| PP["Fresh Outbound Proxy 0xOnce..."]
        PP -->|"ETH / ERC-20 Transfer"| R["Recipient"]
    end

    MV -.->|"Never signs outbound txs"| Outbound
```

---

## 3. Core Mechanisms Explained

### A. Receive Hiding (`CREATE2` Zero-Gas Deposit Addresses)
1. **Zero-Gas Address Generation:** Using EVM `CREATE2` (`Clones.predictDeterministicAddress`), the backend/UI deterministically calculates a unique deposit address for every invoice or order (`salt = keccak256(orderId)`).
2. **Pre-Deployment Receiving:** No smart contract code exists at that address yet (`0 bytes`), saving deployment gas upfront. The sender pays into `0xFresh...` and never learns `MAIN_VAULT_ADDRESS`.
3. **Automated On-Demand Sweep:** Once funds arrive, the relayer or background `AutoSweeper` calls `deployAndSweepNative` (or `deployAndSweepToken` using OpenZeppelin `SafeERC20`), deploying a minimal ERC-1167 clone (`DepositForwarder`) and forwarding all funds atomically to the immutable `mainWallet`.

### B. Send Hiding (Hot Payout Separation + One-Time Outbound Proxies)
1. **Treasury Isolation:** `MainVault` only accepts sweeps and never initiates outbound transfers.
2. **Fresh Sender Proxy:** Authorized relayers/hot wallets dispatch payouts via `PayoutFactory.sendNativeViaFreshProxy` or `sendTokenViaFreshProxy`. Each transfer deploys a one-time `PayoutProxy` clone (`0xOnce...`) that forwards the funds to the recipient and finishes with `0` balance.

### C. Cryptographic Privacy (`ERC-5564` Stealth Addresses)
- Standard EVM sweeps are visible on block explorers *after* `deployAndSweep` executes.
- For strict on-chain unlinkability, `src/stealth.ts` implements ECDH `secp256k1` stealth meta-addresses (`P_spend, P_view`), ephemeral key derivation (`P_stealth = P_spend + H(r * P_view) * G`), fast 1-byte `viewTag` scanning, and recipient private-key recovery (`k_stealth = k_spend + H(k_view * R) mod N`).

---

## 4. Multi-Chain Extension Blueprint

| Network | VM | Fresh Address Mechanism | Key Implementation Considerations |
| :--- | :--- | :--- | :--- |
| **Ethereum, BSC, Polygon** | EVM | `CREATE2` + ERC-1167 Clone | Same Solidity code; identical factory deployer + nonce gives identical deposit addresses across all 3 chains. |
| **Tron (`TRX` / `TRC-20`)** | TVM | `CREATE2` (`0x41` prefix + `Base58Check`) | Must use `SafeERC20` for TRC-20 USDT (no `bool` return); optimize Energy via staking/rental or HD child addresses. |
| **Solana (`SOL` / `SPL`)** | SVM | Program Derived Addresses (`PDA`) | Anchor program derives PDA from `["deposit", invoice_id]`, transfers SPL tokens, and runs `close_account` to reclaim ~0.002 SOL rent. |

---

## 5. Sepolia Testnet & UI Automation Flow

1. Run `npm run ui` and open `http://localhost:3000`.
2. In the **Sepolia Wallet Configuration & Deployment** card:
   - Click **Auto-Generate / Load Wallets** (or enter custom MetaMask/RPC settings) to configure `.env` without touching the CLI.
   - Copy the **Relayer** address and claim free Sepolia ETH from a public faucet (Google Cloud Web3, Alchemy, QuickNode, or pk910 PoW faucet).
   - Click **1-Click Deploy to Sepolia** to deploy all 4 contracts and save `deployments/sepolia.json`.
   - Click **Auto-Fund Roles from Relayer** to top up `Hot Payout` and `Demo Sender`.
3. Use **Receive Flow** (+ **Auto-Watch & Sweep**), **Send Flow**, and the **ERC-5564 Stealth Address Lab** directly from the dashboard with live Sepolia Etherscan proof links.
