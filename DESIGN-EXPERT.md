# OrbitGuard — Expert Architecture & Hackathon Winning Analysis
## Stellar Hacks: Full Orbit (DoraHacks #2507)

### 1. Verified Hackathon Rules & Scoring Matrix
- **Event**: Stellar Hacks: Full Orbit — The 2026 Year in Review Hackathon (Stellar Development Foundation)
- **URL**: https://dorahacks.io/hackathon/2507 (also `/hackathon/stellar-hacks-full-orbit`)
- **Prize Pool**: $10,000 USD paid in XLM across Top 10 ($3,000 / $2,000 / $1,250 / $1,000 / $750 / $400 × 5)
- **Exact Deadline**: Tuesday, December 29, 2026 at **20:00 UTC** (**21:00 CET, Europe/Madrid**)
- **Target Protocol & SDKs**: Protocol 30 ("Bell"), Stellar CLI 30.x, `soroban-sdk` 22–30 (latest crates.io compatible with Protocol 30 Testnet), `@stellar/stellar-sdk` 14+/17.x, Node 22+.
- **Scoring (100 pts)**:
  1. **Working Product (30 pts — Tie-breaker)**: Builds, runs, deployed on Stellar Testnet with verifiable Contract ID + live TX hashes, one-command local demo.
  2. **Innovation (25 pts)**: Originality vs overdone hackathon tropes (avoid generic x402 paywalls, simple mixers, ZK KYC gates, or game clones).
  3. **Market Fit (25 pts)**: Clear user, acute real-world pain point, immediate usability.
  4. **Code Quality (20 pts)**: Clean, modular Rust + TypeScript, idiomatic Soroban patterns, comprehensive unit + edge-case security tests, zero secrets in repo.

### 2. Why Past Stellar Hackathon Winners Win (and Common Pitfalls)
From SDF's *Build Better on Stellar* and DoraHacks Stellar recaps (e.g., PayZoll_Stellar, Soroban-to-MCP + Policy Signers Playground):
- **Winners combine real financial utility with Stellar-native primitives** (SAC/SEP-41 multi-asset support, low-fee fast finality, Soroban auth & typed events) and give judges a **30-second verifiable experience**.
- **Top pitfalls that cost points**:
  1. Storing unbounded maps (merchants, receipts) in `instance()` storage instead of `persistent()` (hits ledger entry size limit).
  2. Forgetting `extend_ttl()` on `instance()` / `persistent()` / `temporary()` entries.
  3. Weak authorization: accepting a caller `Address` without calling `.require_auth()`, or mixing owner and agent privileges.
  4. Using legacy `init()` vulnerable to front-running instead of atomic `__constructor`.
  5. Mocked blockchain calls or missing Contract ID / Testnet TX hashes.
  6. Complicated setup instead of a single `npm run demo` command + `AGENTS.md`.

### 3. Selected Concept: **OrbitGuard** — Policy-Enforced AI Agent Treasury & x402 Payment Vault
Directly aligned with SDF's **2026 Mixtape** (*"Agents got wallets — x402 & MPP"*) and the official Medium Idea (*"Agent wallet with real limits"*), while going far beyond a basic x402 paywall:

**The Problem**: Autonomous AI agents are starting to pay for APIs, data feeds, and compute via HTTP 402 (`x402`), but handing an agent a raw Stellar secret key is catastrophic—a single prompt injection or loop bug drains the entire treasury.

**The Solution (OrbitGuard)**:
A non-custodial Soroban smart contract vault where a human **Owner** deposits any SEP-41 / Stellar Asset Contract token (native XLM SAC, USDC, EURC, PYUSD, USDT0) and delegates payment authority to an **AI Agent** under **hard on-chain cryptographic guardrails**:
1. **Per-Transaction Cap (`max_per_tx`)**: Agent cannot execute any single payment above the configured ceiling.
2. **Rolling 24h Daily Budget (`daily_limit`)**: Tracked per UTC day bucket (`ledger_timestamp / 86_400`) in **`temporary()` storage** (cheap rent, auto-expires after 48h).
3. **Merchant Allowlist + Per-Merchant Caps**: Stored in **`persistent()` storage**. Only owner-approved merchants can receive funds, with optional per-merchant spending caps and human-readable labels.
4. **Emergency Kill-Switch (`set_paused`) & Key Rotation (`rotate_agent`)**: Owner can freeze the agent in 1 ledger (~5s) and withdraw 100% of remaining funds at any time.
5. **On-Chain Audit Trail & x402 Resource Binding**: Every `agent_pay` records an immutable receipt (`DataKey::Receipt(id)` in `persistent()`) binding `merchant`, `amount`, `resource_id` (e.g. `x402:/api/v1/market-alpha`), and `timestamp`, and emits typed Soroban events (`#[contractevent]`).

### 4. Storage Tier & TTL Architecture (Idiomatic Soroban)
| Data | Storage Tier | Why | TTL Policy |
|---|---|---|---|
| `Owner`, `Agent`, `Token`, `Policy`, `Paused`, `TotalSpent`, `ReceiptCount` | `instance()` | Fixed small footprint, read on every call | Extended on every write (`518_400` ledgers ≈ 30d) |
| `Merchant(Address)` allowlist & stats, `Receipt(u64)` | `persistent()` | Unbounded growth; must never bloat instance entry | Extended per key on read/write |
| `DailySpent(u64)` (day bucket) | `temporary()` | Ephemeral 24h window; lower rent, auto-expires | TTL set to ~48h (`34_560` ledgers) |

### 5. End-to-End 30-Second Judge Experience
Judges run **one command** (`npm run demo`):
1. Launches the **OrbitGuard Live Dashboard + Real x402 Paid API Server** on `http://localhost:4020`.
2. Connects **LIVE to Stellar Testnet RPC** (`https://soroban-testnet.stellar.org`) to display the real deployed Contract ID, live vault balance, active spending policy, approved merchants, daily budget gauge, and clickable Stellar Expert Testnet TX links.
3. Lets judges trigger **real on-chain Testnet scenarios** in 1 click (either via the pre-funded Testnet demo agent/owner flow or by connecting **Freighter / Varial Wallet**):
   - **Scenario A (Success — Real x402 Paid API)**: Agent calls `GET /api/x402/stellar-alpha`, receives `HTTP 402 Payment Required` with Stellar settlement challenge, pays on-chain via `OrbitGuard.agent_pay()` on Stellar Testnet, presents the real TX hash as `X-Payment-Tx`, server verifies the on-chain Soroban receipt on Stellar Testnet RPC and unlocks the premium response!
   - **Scenario B (Blocked — Over Per-Tx Limit / Daily Budget)**: Demonstrates Soroban contract rejecting with `Error(Contract, #5)` / `Error(Contract, #6)` before any funds move.
   - **Scenario C (Blocked — Unapproved Merchant)**: Demonstrates Soroban contract rejecting with `Error(Contract, #4)`.
   - **Scenario D (Emergency Kill-Switch)**: Owner pauses vault on-chain, blocking all agent payments immediately.

### 6. Verification & Quality Checklist
- [ ] Soroban contract compiles cleanly to `wasm32v1-none` with zero warnings.
- [ ] 12+ comprehensive Rust unit & security tests (auth enforcement, per-tx limit, daily limit + 24h rollover, unapproved merchant, per-merchant cap, pause/unpause, owner withdraw, agent rotation, zero/negative amount rejection, SAC token transfer accounting).
- [ ] Real deployment on **Stellar Testnet** with Friendbot-funded accounts (0 € cost).
- [ ] Real on-chain Testnet transactions executed and verified (deploy, deposit, approve merchant, allowed agent_pay, blocked attack simulation, pause/unpause) with hashes linked to `https://stellar.expert/explorer/testnet/`.
- [ ] One-command local demo (`npm run demo`) + automated end-to-end verification script.
- [ ] Clean `README.md` + `AGENTS.md` + DoraHacks submission copy ready to paste.
- [ ] Zero private keys or secrets committed (`.env` in `.gitignore`, only `.env.example` tracked).
