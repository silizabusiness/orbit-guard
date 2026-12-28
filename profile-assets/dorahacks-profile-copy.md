# OrbitGuard — DoraHacks profile copy

**Tagline**

Policy-enforced treasury guardrails for autonomous agents paying over HTTP 402.

## Short description

OrbitGuard is a Soroban vault that lets an owner fund an agent without handing it the keys to the treasury. Every agent payment is checked on-chain against a per-transaction cap, a rolling 24-hour budget, a merchant allowlist, and an owner kill-switch. Blocked attempts revert before any funds move.

## Description

### The problem

Autonomous agents that pay for APIs, data, and compute over HTTP 402 cannot safely hold a funded private key. One prompt injection, one bad tool call, or one retry loop can drain the account in a single ledger.

### What OrbitGuard does

OrbitGuard separates custody from execution inside a Soroban contract on Stellar Testnet.

- **Per-transaction cap** — a payment above `max_per_tx` reverts.
- **Rolling 24-hour budget** — spend is tracked per UTC day in temporary storage.
- **Merchant allowlist and per-merchant caps** — unknown merchants are rejected; approved merchants have their own limits.
- **Kill-switch and key rotation** — the owner can pause agent payments or rotate the agent key without moving funds.
- **x402 receipts** — each successful `agent_pay()` stores merchant, amount, resource, and timestamp.

### Architecture

The owner funds a vault of SEP-41 / Stellar Asset Contract tokens and delegates a bounded agent key. The live console talks to Stellar Testnet RPC from the browser and runs real `simulateTransaction` calls against the deployed WASM. The red-team panel covers prompt-injection exfiltration, an unlisted merchant, a budget drain, and an authorized micro-settlement.

### Verify on-chain in 30 seconds

1. Open the live console: https://silizabusiness.github.io/orbit-guard/
2. Confirm contract `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX` and the healthy Testnet ledger.
3. Run **1. Prompt-Injection Exfiltration**. The console reports **BLOCKED BY SOROBAN CONTRACT**, policy reason: recipient is not on the persistent merchant allowlist, funds moved: 0 stroops.
4. Scroll to **On-Chain x402 Payment Receipts** and **Verified Testnet Transactions**.

### Verified facts

- Network: Stellar Soroban Testnet, Protocol 30
- Contract: `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`
- Contract tests: 14 / 14
- Live end-to-end checks: 5 / 5

### Links

- Live console: https://silizabusiness.github.io/orbit-guard/
- Repository: https://github.com/silizabusiness/orbit-guard
- Demo video: https://github.com/silizabusiness/orbit-guard/releases/download/v1.0.0/orbitguard-demo.mp4
- Contract: https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX
- DoraHacks: https://dorahacks.io/build/56966
