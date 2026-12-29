<p align="center">
  <img src="./docs/profile/orbitguard-banner.png" alt="OrbitGuard by silizabusiness — policy-enforced treasury guardrails for autonomous agents paying over HTTP 402" width="100%" />
</p>

# OrbitGuard by silizabusiness

**An AI agent holding a funded key is one prompt injection away from an empty treasury. OrbitGuard enforces spending caps, a merchant allowlist and a kill-switch inside a Soroban contract, so the drain reverts on-chain before a single stroop moves — live on Stellar Testnet, with every transaction publicly verifiable.**

<p align="center">
  <a href="https://silizabusiness.github.io/orbit-guard/"><img src="https://img.shields.io/badge/%E2%96%B6%20Live%20demo-Open%20the%20console-0ea5e9?style=for-the-badge" alt="Live demo" height="34" /></a>
  &nbsp;
  <a href="https://github.com/silizabusiness/orbit-guard/releases/download/v2.0.0/orbitguard-demo-v2.mp4"><img src="https://img.shields.io/badge/%E2%96%B6%20Video-Watch%20the%20demo-ef4444?style=for-the-badge&logo=youtube&logoColor=white" alt="Demo video" height="34" /></a>
  &nbsp;
  <a href="https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX"><img src="https://img.shields.io/badge/%E2%9B%93%20Contract-Stellar%20Expert-10b981?style=for-the-badge" alt="Contract on Stellar Expert" height="34" /></a>
</p>

<sub>**OrbitGuard by silizabusiness** — repository [`silizabusiness/orbit-guard`](https://github.com/silizabusiness/orbit-guard), built by Pau Pérez for *Stellar Hacks: Full Orbit*. Not affiliated with other projects that share the name “OrbitGuard”.</sub>

### Verify in 30 seconds

| # | Check | Proof |
|---|---|---|
| 1 | Open the live console and run **1. Unapproved Merchant** or **2. Single-TX Spend Cap** in the red-team panel: the deployed contract rejects the payment | [Live demo](https://silizabusiness.github.io/orbit-guard/) |
| 2 | The Soroban policy vault is deployed on Stellar Testnet (Protocol 30) | [Contract `CDBSWS…MXCX`](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX) |
| 3 | Contract deployed with `__constructor` (5 XLM per-tx cap, 15 XLM daily budget) | [Deploy tx `b9b1b252…`](https://stellar.expert/explorer/testnet/tx/b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa) |
| 4 | Agent pays 1.5 XLM to the approved x402 merchant through `agent_pay` | [Agent pay tx `9c7f31cc…`](https://stellar.expert/explorer/testnet/tx/9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f) |
| 5 | Live end-to-end x402 settlement: HTTP 402 → Soroban `agent_pay` → HTTP 200 | [Settlement tx `90bb2742…`](https://stellar.expert/explorer/testnet/tx/90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e) |
| 6 | Watch the full walkthrough (under 2 minutes) | [Demo video](https://github.com/silizabusiness/orbit-guard/releases/download/v2.0.0/orbitguard-demo-v2.mp4) |

<p align="center">
[![Live Console](https://img.shields.io/badge/Live%20Console-GitHub%20Pages-0ea5e9?style=flat-square)](https://silizabusiness.github.io/orbit-guard/)
[![Stellar Testnet](https://img.shields.io/badge/Stellar%20Testnet-Protocol%2030-10b981?style=flat-square)](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX)
[![Contract Tests](https://img.shields.io/badge/Soroban%20Tests-14%2F14%20Passing-10b981?style=flat-square)](#run-test-suites)
[![E2E Tests](https://img.shields.io/badge/Live%20E2E%20%2B%20Anti--Replay-10%2F10%20Passing-10b981?style=flat-square)](#run-test-suites)
[![License: MIT](https://img.shields.io/badge/License-MIT-94a3b8?style=flat-square)](./LICENSE)

**Policy-Enforced AI Agent Treasury, MCP Metered Agent Tools & Cryptographic Anti-Replay x402 Payment Vault on Stellar Soroban (Protocol 30).**

- **Live Interactive Console:** [https://silizabusiness.github.io/orbit-guard/](https://silizabusiness.github.io/orbit-guard/)
- **Deployed Soroban Contract (Testnet):** [`CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`](https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX)
- **Pitch Deck (PDF):** [`docs/profile/orbitguard-pitch-deck.pdf`](./docs/profile/orbitguard-pitch-deck.pdf)
</p>

---

## Overview

Autonomous AI agents increasingly pay for APIs, data feeds, and compute via **HTTP 402 (`x402`)** and **Model Context Protocol (MCP)** tools. Handing an agent a raw Stellar private key creates catastrophic blast radius: a single prompt injection or runaway loop can drain the entire treasury in one ledger.

**OrbitGuard** solves this at the **Soroban smart-contract layer** on Stellar Protocol 30:
- The vault holds any **SEP-41 / Stellar Asset Contract** (XLM SAC, USDC, EURC) and delegates payment execution to an AI agent key under **deterministic on-chain guardrails** enforced inside `agent_pay()` before a single stroop moves.
- The **x402 Cryptographic Verifier** decodes live Stellar Testnet transaction envelopes and Soroban contract events (`agent_paid` + SEP-41 `transfer`), binding every payment to the exact contract ID, merchant, minimum amount, and x402 resource URI — **rejecting non-payment/deposit TXs with HTTP 403** and **blocking duplicate TX replays with HTTP 409** via a persistent anti-replay store.
- Native **MCP Agent Tool endpoints** (`/api/v1/mcp/tools`, `/api/v1/mcp/call`, `/api/v1/x402/quote`) let any AI agent discover metered Stellar tools, run pre-flight policy checks, settle on Soroban, and unlock paid payloads.

![OrbitGuard v2.0 Live Console — Red-Team Simulator & Cryptographic x402 Verifier](./docs/screenshots/dashboard-live.png)

---

## How to Run (One-Command Judge Quickstart)

### Requirements
- **Node.js >= 20** (zero external runtime dependencies beyond `@stellar/stellar-sdk`)
- **Rust >= 1.87** (e.g. `rustup update stable`) *only* if you want to run `cargo test` for the Soroban smart contract

### Start the Unified Dashboard, MCP & x402 Server
```bash
git clone https://github.com/silizabusiness/orbit-guard.git
cd orbit-guard
npm ci
npm run demo
```
Open **[http://localhost:4020](http://localhost:4020)** — it serves the **exact same unified 3D studio console** as GitHub Pages, automatically connected to your local HTTP 402 anti-replay server and MCP tool endpoints.

### Run Test Suites
```bash
# 10 live Stellar Testnet E2E & cryptographic anti-replay tests (no .env secrets required)
npm test

# 14 Soroban smart-contract unit & security tests (requires Rust >= 1.87)
npm run test:contract
```

---

## Cryptographic x402 Verification & Anti-Replay Architecture

When a client or AI agent calls `GET /api/x402/stellar-alpha` with header `X-Payment-Tx: <tx_hash>`, OrbitGuard performs **5 strict checks** against Stellar Testnet Soroban RPC before returning `HTTP 200`:

1. **Testnet Finality:** `rpc.getTransaction(txHash)` must report `status === "SUCCESS"`.
2. **Contract & Function Binding:** Decodes `envelopeXdr` to confirm `invokeContract` targeted exact contract `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX` and invoked `agent_pay`. *(Owner deposit TXs like `7cadf063...` are immediately rejected with **HTTP 403 `WRONG_CONTRACT_OR_FUNCTION`**.)*
3. **Contract Event Proof:** Decodes `events.contractEventsXdr` to verify an `agent_paid` event emitted by the exact OrbitGuard contract ID matching the expected **merchant**, **amount >= required price**, and **exact x402 resource URI**. *(Wrong-resource payments like `be854742...` are rejected with **HTTP 403 `RESOURCE_MISMATCH`**.)*
4. **SEP-41 Token Transfer Proof:** Verifies the matching XLM SAC `transfer` event from the OrbitGuard vault contract to the merchant.
5. **Single-Use Anti-Replay Lock:** Commits the redeemed TX hash to a persistent local store (`.orbitguard-replay-store.json`). Submitting the same TX hash (`9c7f31cc...`) a second time is rejected with **HTTP 409 Conflict (`TX_ALREADY_REDEEMED`)**.

![OrbitGuard v2.0 — Per-TX Cap Blocked (Error #5) & HTTP 409 Anti-Replay Lock](./docs/screenshots/redteam-blocked.png)

---

## MCP Agent Tool Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/v1/mcp/tools` | `GET` | Model Context Protocol (MCP) tool manifest listing all 5 OrbitGuard tools with x402 pricing metadata |
| `/api/v1/mcp/call` | `POST` | Execute an MCP tool (`orbitguard_get_vault_status`, `orbitguard_preflight_check`, `orbitguard_x402_quote`, `orbitguard_fetch_stellar_alpha`, `orbitguard_verify_payment_tx`) |
| `/api/v1/x402/quote` | `GET` | Live x402 payment quote with current ledger, remaining 24h daily budget, and on-chain `canSettleNow` pre-flight |
| `/api/x402/stellar-alpha` | `GET` | Metered HTTP 402 resource (1.0 XLM) protected by cryptographic event verification & single-use anti-replay |
| `/api/v1/x402/verify` | `POST` | Interactive cryptographic TX inspector & optional single-use redemption |
| `/api/v1/x402/replay-log` | `GET` | Inspect redeemed TX hashes persisted in the anti-replay store |

---

## What Is Live vs Simulated

| Capability | Live on Stellar Testnet? | Notes |
|---|---|---|
| **Soroban Policy Vault (`agent_pay`, `check_payment`, `set_paused`, storage tiers)** | **Live** | Deployed at `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX` (Protocol 30) with 236.50 XLM funded and real confirmed payment receipts |
| **Red-Team Policy Guardrails (Errors #3, #4, #5, #6 & Allow)** | **Live RPC Simulation** | Executes real read-only `simulateTransaction` against the compiled WASM host on `soroban-testnet.stellar.org` (no wallet or gas needed) |
| **Cryptographic x402 TX Event Verifier & Anti-Replay** | **Live** | Fetches real Testnet transactions & decodes XDR envelopes/events; anti-replay persists to disk locally (and per-session on static GitHub Pages) |
| **Freighter / Varial Wallet Hook** | **Live when extension installed** | Connects via `window.freighterApi` for Testnet signing; displays honest read-only status when no browser extension is present |
| **Autonomous Fresh TX Signing (`POST /api/demo/x402-run`)** | **Live with `.env` keys** | Signs fresh Testnet TXs when `AGENT_SECRET_KEY` is set locally; otherwise safely inspects verified Testnet receipts in read-only mode |

---

## Stellar Testnet Deployment

- **Network:** Stellar Testnet (Protocol 30)
- **Contract ID:** `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`
- **WASM Hash:** `c40a6976259c00664bbd7e5b875b57d56fba52f5e72c0c5f6e1f0c1061cd13ea` (15,213 bytes)
- **Token (SEP-41 XLM SAC):** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Policy:** `5.00 XLM` max per TX · `15.00 XLM` rolling 24h daily budget · `100.00 XLM` per-merchant lifetime cap

### Verified On-Chain Transactions
| Step | Transaction Hash |
|---|---|
| Upload OrbitGuard WASM | [`e7470adc...aa0407c0`](https://stellar.expert/explorer/testnet/tx/e7470adc6c4c1f9c9c9af16984d0a10a9e247aee1ab4eaa5ac8f891aaa0407c0) |
| Deploy Contract (`__constructor`) | [`b9b1b252...914915aa`](https://stellar.expert/explorer/testnet/tx/b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa) |
| Owner Deposit (250 XLM) — *rejected as x402 proof (HTTP 403)* | [`7cadf063...3ddfd334`](https://stellar.expert/explorer/testnet/tx/7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334) |
| Approve AlphaFeed x402 API (100 XLM cap) | [`00aacfaa...979c6e1b7`](https://stellar.expert/explorer/testnet/tx/00aacfaaf3863cb81c74aaea5eb06988edde4867eba825e055a0b0c979c6e1b7) |
| Agent Pay #1 (1.5 XLM -> `x402:/api/v1/stellar-alpha`) | [`9c7f31cc...46d1b9c7f`](https://stellar.expert/explorer/testnet/tx/9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f) |
| Agent Pay #2 (2.0 XLM -> `x402:/api/v1/oracle-snapshot`) | [`be854742...9b5c016f`](https://stellar.expert/explorer/testnet/tx/be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f) |
| Agent Pay #3 (1.0 XLM -> `x402:/api/v1/stellar-alpha`) | [`90bb2742...cdfec84e`](https://stellar.expert/explorer/testnet/tx/90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e) |

---

## Contract Error Codes

| Code | Name | Meaning |
|---:|---|---|
| `#1` | `InvalidAmount` | Amount must be strictly positive |
| `#2` | `InvalidPolicy` | Invalid spending policy (`max_per_tx <= daily_limit`) |
| `#3` | `VaultPaused` | Emergency kill-switch active — all agent payments halted |
| `#4` | `MerchantNotApproved` | Target merchant is not in the on-chain persistent allowlist |
| `#5` | `ExceedsPerTxLimit` | Amount exceeds `max_per_tx` hard cap |
| `#6` | `ExceedsDailyLimit` | Rolling 24h budget in `temporary()` storage exhausted |
| `#7` | `ExceedsMerchantCap` | Per-merchant lifetime spending cap exceeded |
| `#8` | `InsufficientVaultBalance` | Vault SEP-41 token balance is insufficient |
| `#9` | `ReceiptNotFound` | Receipt ID not found in persistent storage |

## License

MIT — © 2026 Pau Pérez
