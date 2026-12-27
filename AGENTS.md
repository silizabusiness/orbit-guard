# AGENTS.md

## Start Local Demo
```bash
npm install && npm run demo
```
Serves the OrbitGuard dashboard and HTTP 402 (`x402`) verification API on `http://localhost:4020`.

## Static Public Demo
https://silizabusiness.github.io/orbit-guard/ (served from `docs/`, connects directly to `https://soroban-testnet.stellar.org`).

## Tests
```bash
cd contracts/orbit-guard && cargo test
npm run test:e2e
```

## Contract
- Network: Stellar Testnet (Protocol 30)
- Contract ID: `CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX`
