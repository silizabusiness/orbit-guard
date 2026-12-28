# OrbitGuard

![OrbitGuard](docs/profile/orbitguard-banner.png)

[![Stellar Testnet](https://img.shields.io/badge/Stellar_Testnet-Soroban_Protocol_30-7dd3fc?style=flat-square)](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX)
[![Tests](https://img.shields.io/badge/Soroban_tests-14%2F14_passing-7dd3fc?style=flat-square)](#run-test-suites)
[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-38bdf8?style=flat-square)](https://silizabusiness.github.io/orbit-guard/)

Policy-enforced treasury vault and HTTP 402 (`x402`) payment guardrail for autonomous AI agents on **Stellar Soroban (Protocol 30)**.

- **Live Testnet Console (GitHub Pages):** https://silizabusiness.github.io/orbit-guard/
- **Deployed Contract (Stellar Testnet):** [`CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX)
- **Stellar Lab Inspector:** [Inspect ABI & State](https://lab.stellar.org/r/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX)
- **Demo Video (90 s, narrated, 720p):** [orbitguard-demo.mp4 (GitHub Release v1.0.0)](https://github.com/silizabusiness/orbit-guard/releases/download/v1.0.0/orbitguard-demo.mp4)
- **Pitch Deck (PDF):** [`docs/profile/orbitguard-pitch-deck.pdf`](docs/profile/orbitguard-pitch-deck.pdf)

---

## Overview

Autonomous agents paying for APIs, data feeds, and compute over HTTP 402 (`x402`) or MPP cannot safely hold raw private keys to a funded treasury. A single prompt injection, malformed tool call, or retry loop can drain the entire account in one ledger (~5 seconds).

OrbitGuard separates **custody** from **execution** at the Soroban contract layer. An owner funds a vault with any SEP-41 / Stellar Asset Contract token (native XLM SAC, USDC, EURC, PYUSD, USDT0) and delegates spending authority to an agent key bounded by hard on-chain invariants:

- **Per-transaction ceiling (`max_per_tx`)** — atomic revert (`Error #5`) if any single payment exceeds the configured cap.
- **Rolling 24-hour daily budget (`daily_limit`)** — tracked per UTC day bucket (`ledger_timestamp / 86_400`) in Soroban `temporary()` storage so rent stays low and expired buckets clean up automatically.
- **Merchant allowlist & per-merchant caps** — stored in `persistent()` storage so unbounded merchant entries never bloat the contract instance (`Error #4`, `Error #7`).
- **Owner kill-switch & key rotation** — `set_paused(true)` halts agent payments in one ledger; `rotate_agent()` swaps keys without moving funds; `withdraw()` recovers remaining balance at any time.
- **Immutable x402 receipts** — every `agent_pay()` persists a `PaymentReceipt` binding `merchant`, `amount`, `resource`, and `timestamp` and emits typed `#[contractevent]` logs verifiable by any HTTP 402 server.

---

## What Makes OrbitGuard Different

Most agent-wallet demos stop at a spending key held by the agent, or at an off-chain policy the agent is trusted to obey. OrbitGuard puts the policy in the Soroban contract, so a compromised or confused agent cannot talk its way past it.

| | Raw agent key | Off-chain policy | OrbitGuard |
|---|---|---|---|
| Where the limit is enforced | Nowhere | The agent's own runtime | The deployed Soroban contract |
| Prompt injection changes the recipient | Payment leaves | Depends on the runtime | Reverts unless the merchant is allowlisted (`Error #4`) |
| One oversized payment | Full balance can leave | Depends on the runtime | Reverts above `max_per_tx` (`Error #5`) |
| Retry loop over a day | Unbounded | Depends on the runtime | Rolling 24h `daily_limit` (`Error #6`) |
| Compromised agent key | Treasury lost | Depends on custody | Owner pauses or rotates the agent; loss is bounded by the remaining daily budget |
| Proof of payment for an HTTP 402 server | Client claim | Client claim | On-chain `PaymentReceipt` binding merchant, amount, and resource |

The public console exercises those rules with read-only `simulateTransaction` calls against the live Testnet contract, and the repository links the deployment and payment transactions on Stellar Expert.

---

## Live Console & Red-Team Simulator

The public demo at [silizabusiness.github.io/orbit-guard](https://silizabusiness.github.io/orbit-guard/) connects directly from the browser to `https://soroban-testnet.stellar.org` (no backend required) to read live vault state and run real `simulateTransaction` calls against the deployed contract.

![OrbitGuard red-team block](docs/profile/orbitguard-screen-1.png)

![OrbitGuard on-chain x402 receipts](docs/profile/orbitguard-screen-2.png)

---

## 60-Second Judge Path

1. Open the [live Testnet console](https://silizabusiness.github.io/orbit-guard/). The header shows the current Testnet ledger; the KPI cards are read live from the contract (balance, 5 XLM per-tx cap, rolling 24h budget, kill-switch state).
2. Click **1. Prompt-Injection Exfiltration** and **2. Rogue Unapproved API**: the deployed WASM rejects both with `Error #4 (MerchantNotApproved)`.
3. Click **3. Budget Drain Attempt** (10 XLM to the approved merchant): rejected with `Error #5 (ExceedsPerTxLimit)`.
4. Click **4. Authorized x402 Micro-Settlement** (1.50 XLM): allowed, `check_payment` returns `true`.
5. Scroll to **On-Chain x402 Payment Receipts** to see every settled payment, then open any hash under **Verified Testnet Transactions** on Stellar Expert.
6. For the full HTTP 402 challenge -> settlement -> HTTP 200 loop, run `npm install && npm run demo` and press **Run Live x402 Agent Flow**.

All simulations in the browser are read-only `simulateTransaction` calls: nothing is signed and no funds move.

---

## Architecture

```
Human Owner          deposit / set_merchant / update_policy / set_paused / withdraw
    |
    v
+-----------------------------------------------------------------------+
|  OrbitGuard Soroban Contract (Protocol 30, 15.2 KB optimized WASM)    |
|                                                                       |
|  instance()   : owner, agent, token SAC, policy, paused, counters     |
|  persistent() : MerchantRule allowlist & caps, PaymentReceipt log     |
|  temporary()  : DailySpent(day_bucket) rolling 24h counter (48h TTL)  |
+-----------------------------------+-----------------------------------+
                                    |
         agent_pay() (agent auth)   |   SEP-41 TokenClient::transfer()
                                    v
+-----------------------------------+-----------------------------------+
|  Autonomous Agent  <--- HTTP 402 challenge --->  x402 Paid API Server |
|  Retries request with X-Payment-Tx: <hash>       Verifies TX via RPC  |
+-----------------------------------------------------------------------+
```

---

## Stellar Testnet Deployment

| Field | Value |
|---|---|
| Network | Stellar Testnet (Protocol 30 "Bell") |
| Contract ID | `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX` |
| WASM Hash | `c40a6976259c00664bbd7e5b875b57d56fba52f5e72c0c5f6e1f0c1061cd13ea` (15,213 bytes) |
| Token (Native XLM SAC) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Policy | `max_per_tx = 5.00 XLM`, `daily_limit = 15.00 XLM` |

### Verified Transactions

1. Upload WASM: [`e7470adc6c4c...`](https://stellar.expert/explorer/testnet/tx/e7470adc6c4c1f9c9c9af16984d0a10a9e247aee1ab4eaa5ac8f891aaa0407c0)
2. Deploy (`__constructor`): [`b9b1b252c8bf...`](https://stellar.expert/explorer/testnet/tx/b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa)
3. Owner deposit (250 XLM): [`7cadf0633870...`](https://stellar.expert/explorer/testnet/tx/7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334)
4. Approve merchant (AlphaFeed x402 API, 100 XLM cap): [`00aacfaaf386...`](https://stellar.expert/explorer/testnet/tx/00aacfaaf3863cb81c74aaea5eb06988edde4867eba825e055a0b0c979c6e1b7)
5. Agent pay #1 (1.50 XLM, `x402:/api/v1/stellar-alpha`): [`9c7f31cc83f7...`](https://stellar.expert/explorer/testnet/tx/9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f)
6. Agent pay #2 (2.00 XLM, `x402:/api/v1/oracle-snapshot`): [`be854742794f...`](https://stellar.expert/explorer/testnet/tx/be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f)
7. Agent pay #3 (1.00 XLM, E2E x402 verification): [`90bb2742083f...`](https://stellar.expert/explorer/testnet/tx/90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e)

---

## How to Run Locally

### Requirements
- Node.js 22+
- Optional (for rebuilding or running Rust contract tests): Rust + `wasm32v1-none` target + Stellar CLI 30.x

### Start the Local Dashboard & HTTP 402 Server

```bash
npm install
npm run demo
```

Open `http://localhost:4020`. No `.env` file or secrets are required to inspect live Testnet state, run Soroban RPC policy simulations, or verify `x402` receipts. To sign fresh Testnet transactions from the local server, copy `.env.example` to `.env` and provide Testnet keys (or run `./scripts/deploy-testnet.sh` to deploy a fresh Friendbot-funded instance).

### Run Test Suites

```bash
# 14 Soroban unit & security tests (auth, caps, 24h rollover, pause, withdraw)
npm run test:contract

# Live end-to-end verification against Stellar Testnet RPC
npm run test:e2e
```

---

## Threat Model

| Threat | Without OrbitGuard | With OrbitGuard |
|---|---|---|
| Prompt injection redirects a payment to an attacker wallet | Agent key signs the transfer; funds lost | Recipient must be on the persistent allowlist (`Error #4`) |
| Malicious or buggy tool call requests an oversized payment | Full balance can leave in one ledger | Hard `max_per_tx` ceiling (`Error #5`) |
| Retry loop / runaway agent drains the treasury over time | Unbounded | Rolling 24h `daily_limit` per UTC day bucket (`Error #6`) plus per-merchant lifetime caps (`Error #7`) |
| Agent key compromised | Attacker controls the treasury | Owner calls `set_paused(true)` or `rotate_agent()`; worst case is bounded by the remaining daily budget |
| Owner wants funds back | Depends on agent cooperation | `withdraw()` returns the vault balance to the owner at any time |
| Paid API cannot tell whether it was paid | Trusts the client's claim | Server verifies the on-chain `PaymentReceipt` (merchant, amount, resource) for the submitted tx hash |

**Out of scope / trust assumptions:** the owner key is trusted and can change policy, pause, rotate the agent and withdraw. The x402 server must check that the receipt's merchant, amount and resource match its own challenge, and must reject replayed transaction hashes. Policy is enforced per vault token (the deployed instance holds native XLM SAC).

---

## Contract Error Codes

| Code | Variant | Condition |
|---:|---|---|
| 1 | `InvalidAmount` | `amount <= 0` |
| 2 | `InvalidPolicy` | `max_per_tx <= 0`, `daily_limit <= 0`, or `max_per_tx > daily_limit` |
| 3 | `VaultPaused` | Owner pause switch is active |
| 4 | `MerchantNotApproved` | Merchant missing from allowlist or inactive |
| 5 | `ExceedsPerTxLimit` | `amount > policy.max_per_tx` |
| 6 | `ExceedsDailyLimit` | `daily_spent + amount > policy.daily_limit` |
| 7 | `ExceedsMerchantCap` | `merchant.total_spent + amount > merchant.max_total_spend` |
| 8 | `InsufficientVaultBalance` | Vault token balance below `amount` |
| 9 | `ReceiptNotFound` | Receipt ID not present in persistent storage |

---

## Scope Notes

- All on-chain state, policy enforcement, SAC transfers, TTL extensions, and HTTP 402 receipt verifications run live against Stellar Testnet.
- Cloned repositories start in read-only RPC mode by default because private keys are never committed; write actions require local Testnet keys in `.env` or a fresh `deploy-testnet.sh` run.

## License

MIT — Pau Pérez
