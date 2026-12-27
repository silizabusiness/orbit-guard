# AGENTS.md — Quick Verification & Run Guide for Judges & Automated Evaluators

## One-Command Start
```bash
npm install && npm run demo
```
Starts the OrbitGuard Live Dashboard + HTTP 402 (`x402`) Paid API server at `http://localhost:4020`.

## Environment Variables (No Secrets Required)
- Defaults to the live Stellar Testnet deployment in `testnet-deployment.json`.
- Optional `.env` (see `.env.example`): `ORBIT_GUARD_CONTRACT_ID`, `STELLAR_RPC_URL`, `PORT`, and optionally `AGENT_SECRET_KEY` / `OWNER_SECRET_KEY` for signing fresh Testnet transactions.

## Verification Commands
1. **Rust Smart Contract Tests (14 tests)**:
   ```bash
   cd contracts/orbit-guard && cargo test
   ```
2. **Build Optimized Soroban WASM (Protocol 30)**:
   ```bash
   cd contracts/orbit-guard && stellar contract build
   ```
3. **End-to-End Live Testnet Verification**:
   ```bash
   npm run test:e2e
   ```
4. **Live Contract on Stellar Testnet**:
   - Contract ID: `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`
   - Explorer: https://stellar.expert/explorer/testnet/contract/CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX
