#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
cd "/workspace/tareas-pago/stellar-hacks-full-orbit"

# Generate & fund fresh Testnet accounts via Friendbot (0 EUR cost)
for role in orbit-owner orbit-agent orbit-merchant orbit-rogue; do
  if ! stellar keys address "$role" >/dev/null 2>&1; then
    stellar keys generate "$role" --network testnet --fund
  fi
done

OWNER_ADDR=$(stellar keys address orbit-owner)
AGENT_ADDR=$(stellar keys address orbit-agent)
MERCHANT_ADDR=$(stellar keys address orbit-merchant)
ROGUE_ADDR=$(stellar keys address orbit-rogue)

OWNER_SECRET=$(stellar keys show orbit-owner)
AGENT_SECRET=$(stellar keys show orbit-agent)
MERCHANT_SECRET=$(stellar keys show orbit-merchant)

# Native XLM Stellar Asset Contract (SAC) on Testnet
XLM_SAC=$(stellar contract id asset --asset native --network testnet)

echo "OWNER_ADDR=$OWNER_ADDR"
echo "AGENT_ADDR=$AGENT_ADDR"
echo "MERCHANT_ADDR=$MERCHANT_ADDR"
echo "ROGUE_ADDR=$ROGUE_ADDR"
echo "XLM_SAC=$XLM_SAC"

# Deploy OrbitGuard contract with atomic __constructor:
# max_per_tx = 5 XLM (50_000_000 stroops), daily_limit = 15 XLM (150_000_000 stroops)
CONTRACT_ID=$(stellar contract deploy \
  --wasm contracts/orbit-guard/target/wasm32v1-none/release/orbit_guard.wasm \
  --source orbit-owner \
  --network testnet \
  -- \
  --owner "$OWNER_ADDR" \
  --agent "$AGENT_ADDR" \
  --token "$XLM_SAC" \
  --max_per_tx 50000000 \
  --daily_limit 150000000)

echo "CONTRACT_ID=$CONTRACT_ID"

# Save secrets ONLY in gitignored .env
cat > "/workspace/tareas-pago/stellar-hacks-full-orbit/.env" <<EOF
# LOCAL TESTNET DEMO SECRETS — NEVER COMMIT THIS FILE
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org
STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
ORBIT_GUARD_CONTRACT_ID=$CONTRACT_ID
ORBIT_GUARD_TOKEN_ID=$XLM_SAC
OWNER_PUBLIC_KEY=$OWNER_ADDR
OWNER_SECRET_KEY=$OWNER_SECRET
AGENT_PUBLIC_KEY=$AGENT_ADDR
AGENT_SECRET_KEY=$AGENT_SECRET
MERCHANT_PUBLIC_KEY=$MERCHANT_ADDR
MERCHANT_SECRET_KEY=$MERCHANT_SECRET
ROGUE_PUBLIC_KEY=$ROGUE_ADDR
PORT=4020
EOF

# 1. Deposit 250 XLM (2,500,000,000 stroops) into the Vault
echo "=== TX 1: DEPOSIT 250 XLM ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-owner \
  --network testnet \
  -- deposit \
  --from "$OWNER_ADDR" \
  --amount 2500000000 2>&1

# 2. Approve Merchant (AlphaFeed x402 API, lifetime cap 100 XLM)
echo "=== TX 2: SET MERCHANT ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-owner \
  --network testnet \
  -- set_merchant \
  --merchant "$MERCHANT_ADDR" \
  --label "AlphaFeed x402 Market API" \
  --active true \
  --max_total_spend 1000000000 2>&1

# 3. Execute real Agent Payment #1 (1.5 XLM = 15,000,000 stroops)
echo "=== TX 3: AGENT PAY #1 (1.5 XLM) ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-agent \
  --network testnet \
  -- agent_pay \
  --merchant "$MERCHANT_ADDR" \
  --amount 15000000 \
  --resource "x402:/api/v1/stellar-alpha" 2>&1

# 4. Execute real Agent Payment #2 (2.0 XLM = 20,000,000 stroops)
echo "=== TX 4: AGENT PAY #2 (2.0 XLM) ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-agent \
  --network testnet \
  -- agent_pay \
  --merchant "$MERCHANT_ADDR" \
  --amount 20000000 \
  --resource "x402:/api/v1/oracle-snapshot" 2>&1

# 5. Read live vault status from Testnet
echo "=== LIVE VAULT STATUS ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-owner \
  --network testnet \
  --send=no \
  -- get_status 2>&1

# 6. Verify Rogue Merchant is blocked on-chain (Error #4)
echo "=== VERIFY BLOCKED ROGUE MERCHANT ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-agent \
  --network testnet \
  --send=no \
  -- agent_pay \
  --merchant "$ROGUE_ADDR" \
  --amount 10000000 \
  --resource "x402:/evil-drain" 2>&1 || true

# 7. Verify Over-Limit Payment is blocked on-chain (Error #5)
echo "=== VERIFY BLOCKED OVER-LIMIT TX ==="
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source orbit-agent \
  --network testnet \
  --send=no \
  -- agent_pay \
  --merchant "$MERCHANT_ADDR" \
  --amount 100000000 \
  --resource "x402:/prompt-injection-drain" 2>&1 || true
