# High-Level Architecture: Blockchain Wallet Address Hiding

This document summarizes the high-level architecture implemented in `web3-proxy` for hiding a main wallet's address and balance across **Receive**, **Send**, **Automation**, and **Multi-Chain** flows.

---

## 1. High-Level Idea

On public blockchains (Ethereum, BSC, Polygon, Tron, Solana), anyone who knows your single wallet address can inspect your total balance and every counterparty on a block explorer.

To solve this, we split wallet operations into **three isolated layers** connected by deterministic **counterfactual proxy contracts** and an **automated watcher/relayer**:

1. **Receive Layer (`CREATE2` Minimal Proxies):** Every incoming payment gets a brand-new `0x...` address computed off-chain at **0 gas**. Senders never see `MainVault`. An automated watcher detects incoming funds and deploys + sweeps them atomically.
2. **Storage Layer (`MainVault` Cold Wallet):** Only receives swept deposits. Never broadcasts outbound payments, so recipients never learn its address or total balance.
3. **Send Layer (`HotPayout` + One-Time `PayoutProxy`):** Outbound payments are funded separately (e.g., via exchange withdrawal/bridge in production) and routed through fresh one-time `CREATE2` outbound proxies so recipients see a clean sender address.

---

## 2. Receive Flow (Hide Main Vault from Sender)

```mermaid
flowchart LR
    U["Sender / Sepolia Faucet"] -->|"1. Sends ETH or tUSDC (0-gas address)"| P["Counterfactual Proxy Address 0xFresh..."]
    B["Backend / UI"] -.->|"computeAddress(keccak256(orderId))"| P
    W["Auto-Sweeper Watcher"] -->|"2. Detects balance > 0"| F["DepositFactory.deployAndSweep()"]
    F -->|"3. Deploys ERC-1167 clone + sweeps"| P
    P -->|"4. Atomic transfer"| V["Main Vault (Hidden Target)"]
```

- **Zero upfront gas:** No contract exists at `0xFresh...` until funds actually arrive.
- **Immutable target:** `DepositForwarder` hardcodes `mainWallet` as `immutable`, so nobody can redirect swept funds.

---

## 3. Send Flow (Hide Main Vault Balance from Receiver)

```mermaid
flowchart LR
    V["Main Vault (Cold Reserve)"] -.->|"Never touches outbound txs"| X["Isolated"]
    H["Hot Payout Wallet (Separate Reserve)"] -->|"1. Triggers payout"| PF["PayoutFactory.sendViaFreshProxy()"]
    PF -->|"2. Deploys one-time ERC-1167 proxy"| OP["Fresh Outbound Proxy 0xOnce..."]
    OP -->|"3. Forwards ETH or ERC-20"| R["Recipient"]
```

- **Recipient view:** On Etherscan, the internal ETH transfer or ERC-20 `Transfer` event originates from `0xOnce...` (with `0` remaining balance), never `MainVault`.

---

## 4. Cryptographic Unlinkability (`ERC-5564` Stealth Addresses)

```mermaid
sequenceDiagram
    participant R as Recipient (Spend + View Keys)
    participant S as Sender
    participant A as One-Time Stealth Address

    R->>S: Publishes Stealth Meta-Address (P_spend, P_view)
    S->>S: Generates ephemeral key r, R = r*G
    S->>S: Shared secret = ECDH(r, P_view) -> P_stealth = P_spend + H(S)*G
    S->>A: Sends funds to P_stealth + emits (R, viewTag)
    R->>R: Scans viewTag, recovers k_stealth = (k_spend + H(S)) mod N
```

- Breaks the post-sweep explorer link completely: each stealth address has its own derived private key controlled only by the recipient.

---

## 5. End-to-End Automation Pipeline

1. **`npm run setup:sepolia`:** Bootstraps `.env` with separate `Relayer`, `MainVault`, `HotPayout`, and `DemoSender` wallets and checks live Sepolia ETH balances.
2. **Faucet Claim (Human Step):** Public testnet faucets enforce anti-bot CAPTCHAs/logins/PoW, so a human claims free Sepolia ETH once into the `Relayer` address.
3. **`npm run auto:sepolia`:** Polls Sepolia until the `Relayer` is funded, then **automatically**:
   - Deploys `DepositForwarder`, `DepositFactory`, `PayoutFactory`, and `MockERC20` (`tUSDC`).
   - Funds `DemoSender` & `HotPayout`, executes the full Receive + Sweep + Send + Stealth verification, and prints Etherscan links.
   - Starts the **Web Dashboard + Background Auto-Sweeper (`src/sweeper.ts`)**, which polls watched deposit addresses every 6 seconds and automatically sweeps any new ETH/tUSDC deposits into `MainVault`.
