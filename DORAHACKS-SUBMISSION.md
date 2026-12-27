# DoraHacks Submission Copy — Stellar Hacks: Full Orbit

## Project Title
OrbitGuard — Policy-Enforced AI Agent Treasury & x402 Payment Vault

## Tagline (Short Description)
Non-custodial Soroban smart contract vault that lets AI agents pay x402 APIs on Stellar within strict on-chain per-tx caps, rolling 24h daily budgets, merchant allowlists, and an instant owner kill-switch.

## Detailed Description (Copy & Paste into DoraHacks)
**OrbitGuard** solves the #1 security blocker for autonomous AI agents paying over HTTP 402 (`x402`) and MPP rails on Stellar: giving an agent a raw private key means a single prompt injection or loop bug can drain the entire wallet.

With **OrbitGuard** (built for Stellar Protocol 30 / Soroban Rust SDK 30), a human owner deposits any SEP-41 / Stellar Asset Contract token (XLM SAC, USDC, EURC, PYUSD, USDT0) into a non-custodial vault and delegates spending authority to an agent key enforced atomically on-chain:
- **Per-Transaction Cap (`max_per_tx`)** — blocks oversized drains (`Error #5`).
- **Rolling 24h Daily Budget (`daily_limit`)** — stored in Soroban `temporary()` storage keyed by UTC day bucket (`timestamp / 86_400`) so rent stays low and stale buckets auto-expire.
- **Merchant Allowlist & Lifetime Caps** — stored in `persistent()` storage so unbounded merchants never bloat contract instance state (`Error #4`, `Error #7`).
- **Emergency Kill-Switch (`set_paused`) & Agent Key Rotation (`rotate_agent`)** — owner freezes the agent in ~5s and can withdraw 100% of funds anytime.
- **Real HTTP 402 (`x402`) Paid API Server + Live Web Dashboard** — run `npm install && npm run demo` to inspect live Stellar Testnet state, simulate rogue merchant / prompt-injection attacks directly against Testnet RPC, and run a full HTTP 402 → Soroban `agent_pay` → HTTP 200 verification flow.

**Live Stellar Testnet Contract ID**: `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`
**Explorer**: https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX
**Live x402 Settlement TX**: https://stellar.expert/explorer/testnet/tx/90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e

## Tech Stack Tags
Stellar, Soroban, Rust, Protocol 30, SEP-41 / SAC, x402, AI Agents, Node.js, @stellar/stellar-sdk, Freighter/Varial

## Optional 60-Second Demo Video Script
- **0:00–0:15**: Open `http://localhost:4020` showing live Stellar Testnet ledger sync, 245.5 XLM vault balance, 5 XLM/tx cap, 15 XLM/day budget, and Stellar Expert contract link.
- **0:15–0:30**: Click **"Simulate Rogue Merchant Drain"** → live Soroban RPC rejects with `Error #4 (MerchantNotApproved)`. Click **"Simulate Prompt-Injection 10 XLM Drain"** → rejected with `Error #5 (ExceedsPerTxLimit)`.
- **0:30–0:50**: Click **"Run Live x402 Agent Flow (1.0 XLM)"** → shows Step 1 (`HTTP 402 Payment Required`), Step 2 (real Soroban `agent_pay` TX settled on Stellar Testnet), Step 3 (`HTTP 200 OK` unlocked API response) and updated immutable receipt table.
- **0:50–1:00**: Show `cargo test` passing 14/14 security tests and Stellar Expert Testnet TX proof.
