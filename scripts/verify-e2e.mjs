import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 4029;
const TMP_STORE = path.join(os.tmpdir(), `orbitguard-e2e-replay-${process.pid}-${Date.now()}.json`);

const proc = spawn(process.execPath, ["server/index.mjs"], {
  env: { ...process.env, PORT: String(PORT), ORBITGUARD_REPLAY_STORE: TMP_STORE },
  stdio: ["ignore", "pipe", "pipe"],
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Server startup timeout")), 10000);
  proc.stdout.on("data", (d) => {
    if (d.toString().includes("running at")) {
      clearTimeout(timer);
      resolve();
    }
  });
  proc.stderr.on("data", (d) => process.stderr.write(d));
});

const DEPOSIT_TX = "7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334";
const VALID_ALPHA_TX = "9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f";
const ORACLE_TX = "be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f";

try {
  // 1. Live Vault Snapshot from Stellar Testnet RPC
  const vRes = await fetch(`http://127.0.0.1:${PORT}/api/vault`);
  assert.equal(vRes.status, 200);
  const vault = await vRes.json();
  assert.equal(vault.network.status, "healthy");
  assert.equal(vault.contractId, "CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX");
  assert.ok(Number(vault.status.balance) > 0);
  console.log("✅ [1/10] Live Stellar Testnet Vault Snapshot OK — Ledger:", vault.network.latestLedger, "Balance:", (Number(vault.status.balance) / 1e7).toFixed(2), "XLM");

  // 2. MCP Tool Manifest & Live x402 Quote
  const mcpRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/mcp/tools`);
  assert.equal(mcpRes.status, 200);
  const mcp = await mcpRes.json();
  assert.equal(mcp.protocol, "model-context-protocol");
  assert.ok(mcp.tools.length >= 5);
  const quoteRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/x402/quote`);
  assert.equal(quoteRes.status, 200);
  const quote = await quoteRes.json();
  assert.equal(quote.protocol, "x402-stellar-soroban");
  assert.equal(quote.challenge.contractId, vault.contractId);
  console.log("✅ [2/10] MCP Tool Manifest (" + mcp.tools.length + " tools) & Live x402 Quote OK");

  // 3. Unpaid x402 request returns HTTP 402 Payment Required
  const r402 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`);
  assert.equal(r402.status, 402);
  const c402 = await r402.json();
  assert.equal(c402.protocol, "x402-stellar-soroban");
  console.log("✅ [3/10] Unpaid /api/x402/stellar-alpha returns HTTP 402 Challenge OK");

  // 4. Non-payment Owner Deposit TX (7cadf063...) MUST BE REJECTED (HTTP 403)
  const rDeposit = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
    headers: { "X-Payment-Tx": DEPOSIT_TX },
  });
  assert.equal(rDeposit.status, 403);
  const dBody = await rDeposit.json();
  assert.equal(dBody.code, "WRONG_CONTRACT_OR_FUNCTION");
  console.log("✅ [4/10] Owner Deposit TX (7cadf063...) REJECTED with HTTP 403:", dBody.code);

  // 5. Wrong-resource Payment TX (be854742... for oracle-snapshot) MUST BE REJECTED on stellar-alpha (HTTP 403)
  const rWrongRes = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
    headers: { "X-Payment-Tx": ORACLE_TX },
  });
  assert.equal(rWrongRes.status, 403);
  const wrBody = await rWrongRes.json();
  assert.equal(wrBody.code, "RESOURCE_MISMATCH");
  console.log("✅ [5/10] Wrong-Resource TX (be854742...) REJECTED with HTTP 403:", wrBody.code);

  // 6. Valid Payment TX (9c7f31cc...) UNLOCKS HTTP 200 with cryptographic event + transfer proof
  const rValid = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
    headers: { "X-Payment-Tx": VALID_ALPHA_TX },
  });
  assert.equal(rValid.status, 200);
  const vBody = await rValid.json();
  assert.equal(vBody.status, "UNLOCKED");
  assert.equal(vBody.verifiedPayment.eventVerified, true);
  assert.equal(vBody.verifiedPayment.transferVerified, true);
  assert.equal(vBody.verifiedPayment.receiptId, "1");
  console.log("✅ [6/10] Valid Payment TX (9c7f31cc...) UNLOCKED HTTP 200 — agent_paid + SEP-41 transfer verified!");

  // 7. Anti-Replay: Submitting the SAME TX (9c7f31cc...) a second time returns HTTP 409 Conflict!
  const rReplay = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
    headers: { "X-Payment-Tx": VALID_ALPHA_TX },
  });
  assert.equal(rReplay.status, 409);
  const repBody = await rReplay.json();
  assert.equal(repBody.code, "TX_ALREADY_REDEEMED");
  assert.match(repBody.reason, /already redeemed/i);
  console.log("✅ [7/10] Anti-Replay Protection BLOCKED duplicate TX (9c7f31cc...) with HTTP 409:", repBody.reason);

  // 8. Simulate Rogue Merchant Attack -> blocked on-chain Error #4
  const simRogue = await fetch(`http://127.0.0.1:${PORT}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant: vault.rogueMerchant, amountStroops: "10000000" }),
  }).then((r) => r.json());
  assert.equal(simRogue.allowed, false);
  assert.equal(simRogue.error.code, 4);
  console.log("✅ [8/10] Live Testnet Simulation blocked Rogue Merchant with Error #4:", simRogue.error.name);

  // 9. Simulate Over-Limit 10 XLM Attack -> blocked on-chain Error #5
  const simLimit = await fetch(`http://127.0.0.1:${PORT}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant: vault.merchants[0].merchant, amountStroops: "100000000" }),
  }).then((r) => r.json());
  assert.equal(simLimit.allowed, false);
  assert.equal(simLimit.error.code, 5);
  console.log("✅ [9/10] Live Testnet Simulation blocked 10 XLM Drain with Error #5:", simLimit.error.name);

  // 10. Simulate Valid 1.5 XLM Approved Spend -> ALLOWED & Dashboard HTML + logo.png serve cleanly
  const simOk = await fetch(`http://127.0.0.1:${PORT}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant: vault.merchants[0].merchant, amountStroops: "15000000" }),
  }).then((r) => r.json());
  assert.equal(simOk.allowed, true);

  const [htmlRes, logoRes] = await Promise.all([
    fetch(`http://127.0.0.1:${PORT}/`),
    fetch(`http://127.0.0.1:${PORT}/logo.png`),
  ]);
  assert.equal(htmlRes.status, 200);
  assert.equal(logoRes.status, 200);
  assert.equal(logoRes.headers.get("content-type"), "image/png");
  console.log("✅ [10/10] Valid Spend ALLOWED + Unified Console HTML & PNG Logo served cleanly (HTTP 200)");
} finally {
  proc.kill("SIGTERM");
  try { fs.unlinkSync(TMP_STORE); } catch {}
}
