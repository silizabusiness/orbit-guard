# 🛰️ OrbitGuard — Policy-Enforced AI Agent Treasury & x402 Payment Vault

> **Built for Stellar Hacks: Full Orbit (DoraHacks)** · **Protocol 30 ("Bell")** · **Soroban Rust SDK 30** · **Live on Stellar Testnet**

**OrbitGuard** is a non-custodial Stellar Soroban smart contract vault and live `x402` payment verification dashboard that lets autonomous AI agents pay for APIs, data feeds, and compute **without ever holding unrestricted custody of treasury funds**.

---

## 🎯 The Problem

AI agents are beginning to pay autonomously over HTTP 402 (`x402`) and MPP rails on Stellar. Handing an agent a raw Stellar secret key is an unacceptable security risk: a single prompt injection, infinite retry loop, or compromised dependency can drain the entire wallet in one ledger (~5 seconds).

## 💡 The Solution

A human **Owner** funds an **OrbitGuard** Soroban vault with any SEP-41 / Stellar Asset Contract token (native XLM SAC, USDC, EURC, PYUSD, USDT0) and delegates payment rights to an **Agent** key bounded by **hard on-chain cryptographic guardrails**:

1. **Per-Transaction Spending Cap (`max_per_tx`)** — blocks oversized drains atomically on-chain (`Error #5`).
2. **Rolling 24h Daily Budget (`daily_limit`)** — tracked per UTC day bucket (`ledger_timestamp / 86_400`) in **Soroban `temporary()` storage** (lower rent, auto-expires after 48h).
3. **Merchant Allowlist + Per-Merchant Lifetime Caps** — stored in **`persistent()` storage** so unbounded merchants never bloat the contract instance (`Error #4` / `Error #7`).
4. **Instant Emergency Kill-Switch (`set_paused`) & Key Rotation (`rotate_agent`)** — freeze a misbehaving agent in 1 ledger (~5s) and withdraw 100% of remaining funds anytime.
5. **Immutable x402 On-Chain Receipts & Typed Events** — every `agent_pay` binds the paid `resource` URI (e.g. `x402:/api/v1/stellar-alpha`) into a persistent `PaymentReceipt` and emits `#[contractevent]` logs verifiable by any HTTP 402 API server.

---

## 🏗️ Architecture

```
┌──────────────────┐         deposit / set_merchant / set_paused / withdraw
│   Human Owner    │ ──────────────────────────────────────────────────────────┐
└──────────────────┘                                                           ▼
                                                               ┌───────────────────────────────┐
┌──────────────────┐  1. GET /api/x402/stellar-alpha           │    OrbitGuard Soroban Vault   │
│  Autonomous AI   │ ─────────────────────────────────►        │  (Protocol 30 · 15.2 KB WASM) │
│      Agent       │ ◄─── 2. HTTP 402 Payment Challenge ───┐   │                               │
│                  │                                       │   │ • instance()  : Policy/Owner  │
│  3. agent_pay()  │ ──────────────────────────────────────┼──►│ • persistent(): Allowlist &   │
│  (signed by key) │                                       │   │                 x402 Receipts │
└────────┬─────────┘                                       │   │ • temporary() : 24h Bucket    │
         │                                                 │   └───────────────┬───────────────┘
         │ 5. Retry GET with X-Payment-Tx: <tx_hash>       │                   │ 4. SEP-41 SAC
         ▼                                                 │                   ▼    transfer()
┌──────────────────────────────────────────────────────────┴───┐   ┌───────────────────────────┐
│        x402 Paid API Server + Live Web Dashboard             │   │   Approved Merchant       │
│  Verifies TX on Stellar Testnet RPC → Returns HTTP 200 Data  │   │  (AlphaFeed x402 API)     │
└──────────────────────────────────────────────────────────────┘   └───────────────────────────┘
```

---

## 🔗 Live Stellar Testnet Deployment (Verifiable Now)

| Item | Value / Link |
|---|---|
| **Network** | Stellar Testnet (Protocol 30 "Bell") |
| **Contract ID** | `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX` |
| **Stellar Expert** | [View Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX) |
| **Stellar Lab** | [Inspect Contract on Stellar Lab](https://lab.stellar.org/r/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX) |
| **WASM Hash** | `c40a6976259c00664bbd7e5b875b57d56fba52f5e72c0c5f6e1f0c1061cd13ea` (15,213 bytes) |
| **Token (Native XLM SAC)** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

### Verified On-Chain Testnet Transactions
1. **Upload WASM**: [`e7470adc6c4c...`](https://stellar.expert/explorer/testnet/tx/e7470adc6c4c1f9c9c9af16984d0a10a9e247aee1ab4eaa5ac8f891aaa0407c0)
2. **Deploy Contract (`__constructor`: 5 XLM/tx, 15 XLM/day)**: [`b9b1b252c8bf...`](https://stellar.expert/explorer/testnet/tx/b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa)
3. **Owner Deposit (250 XLM)**: [`7cadf0633870...`](https://stellar.expert/explorer/testnet/tx/7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334)
4. **Approve Merchant (AlphaFeed x402 API, 100 XLM cap)**: [`00aacfaaf386...`](https://stellar.expert/explorer/testnet/tx/00aacfaaf3863cb81c74aaea5eb06988edde4867eba825e055a0b0c979c6e1b7)
5. **Agent Pay #1 (1.5 XLM → `x402:/api/v1/stellar-alpha`)**: [`9c7f31cc83f7...`](https://stellar.expert/explorer/testnet/tx/9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f)
6. **Agent Pay #2 (2.0 XLM → `x402:/api/v1/oracle-snapshot`)**: [`be854742794f...`](https://stellar.expert/explorer/testnet/tx/be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f)
7. **Agent Pay #3 — Live E2E x402 Settlement (1.0 XLM → `x402:/api/v1/stellar-alpha`)**: [`90bb2742083f...`](https://stellar.expert/explorer/testnet/tx/90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e)

---

## 🚀 How to Run (30-Second Judge Quickstart)

### Prerequisites
- **Node.js 22+** (tested on Node 24)
- *(Optional, for rebuilding/testing the Rust contract)* Rust + `wasm32v1-none` + Stellar CLI 30.x

### 1. Start the Live Dashboard & x402 API Server (No Secrets Needed!)

```bash
npm install
npm run demo
```

Open **`http://localhost:4020`** in your browser.
- Out of the box (without any `.env` secrets), the app connects **live to Stellar Testnet RPC**, loads real vault balances, daily budget progress, merchant allowlist, immutable on-chain receipts, and lets you execute live on-chain `check_payment` attack simulations (`Error #4`, `Error #5`) and real `x402` TX verification.
- To sign brand-new live Testnet transactions locally, copy `.env.example` to `.env` and add Testnet `AGENT_SECRET_KEY` / `OWNER_SECRET_KEY` (or run `./scripts/deploy-testnet.sh` to deploy your own Friendbot-funded instance at $0 cost).

### 2. Run Automated Tests

```bash
# 14 Soroban Rust unit & security tests (auth, caps, 24h rollover, pause, withdraw)
npm run test:contract

# Live End-to-End integration test against Stellar Testnet RPC
npm run test:e2e
```

---

## 🛡️ Contract Error Codes

| Code | Error | Trigger |
|---|---|---|
| `#1` | `InvalidAmount` | Amount `<= 0` |
| `#2` | `InvalidPolicy` | Invalid limits (`max_per_tx > daily_limit` or `<= 0`) |
| `#3` | `VaultPaused` | Owner activated emergency kill-switch |
| `#4` | `MerchantNotApproved` | Recipient not in allowlist or revoked |
| `#5` | `ExceedsPerTxLimit` | Single payment exceeds `max_per_tx` |
| `#6` | `ExceedsDailyLimit` | Rolling 24h spend exceeds `daily_limit` |
| `#7` | `ExceedsMerchantCap` | Merchant lifetime spend exceeds `max_total_spend` |
| `#8` | `InsufficientVaultBalance` | Vault token balance too low |
| `#9` | `ReceiptNotFound` | Receipt ID does not exist |

---

## 🧭 Transparency Note (What's Live vs. Future Work)
- **100% Live on Stellar Testnet**: Soroban contract, SAC token transfers, 3-tier TTL storage, typed events, on-chain receipts, RPC simulations, and HTTP 402 (`x402`) transaction verification.
- **Read-Only Default on Clone**: Because private keys are never committed to Git, cloning without `.env` runs in Live Inspector Mode (all RPC reads, attack simulations, and `x402` verification against live Testnet TXs work immediately; submitting fresh `agent_pay` / `set_paused` writes requires either setting Testnet keys in `.env` or running `./scripts/deploy-testnet.sh`).
- **Next Steps**: Freighter/Varial browser signing for owner policy updates directly in the UI, multi-agent role tiers, and Circle CCTP / USDC mainnet vault support.

---

## 📄 License
MIT © 2026 Pau Pérez (`Silizabusiness@gmail.com`)
