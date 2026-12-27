import { spawn } from "node:child_process";
import assert from "node:assert/strict";

const PORT = 4029;
const proc = spawn(process.execPath, ["server/index.mjs"], {
  env: { ...process.env, PORT: String(PORT) },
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

try {
  // 1. Live Vault Snapshot from Stellar Testnet RPC
  const vRes = await fetch(`http://127.0.0.1:${PORT}/api/vault`);
  assert.equal(vRes.status, 200);
  const vault = await vRes.json();
  assert.equal(vault.network.status, "healthy");
  assert.ok(vault.contractId.startsWith("C"));
  assert.ok(Number(vault.status.balance) > 0);
  console.log("✅ [1/5] Live Stellar Testnet Vault Snapshot OK — Ledger:", vault.network.latestLedger, "Balance:", Number(vault.status.balance) / 1e7, "XLM");

  // 2. Unpaid x402 request returns real HTTP 402 Payment Required
  const r402 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`);
  assert.equal(r402.status, 402);
  const c402 = await r402.json();
  assert.equal(c402.protocol, "x402-stellar-soroban");
  console.log("✅ [2/5] Unpaid /api/x402/stellar-alpha returns HTTP 402 Challenge OK");

  // 3. Simulate Rogue Merchant Attack -> blocked on-chain Error #4
  const simRogue = await fetch(`http://127.0.0.1:${PORT}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant: vault.rogueMerchant, amountStroops: "10000000" }),
  }).then((r) => r.json());
  assert.equal(simRogue.allowed, false);
  assert.equal(simRogue.error.code, 4);
  console.log("✅ [3/5] Live Testnet Simulation blocked Rogue Merchant with Error #4:", simRogue.error.name);

  // 4. Simulate Over-Limit 10 XLM Attack -> blocked on-chain Error #5
  const simLimit = await fetch(`http://127.0.0.1:${PORT}/api/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant: vault.merchants[0].merchant, amountStroops: "100000000" }),
  }).then((r) => r.json());
  assert.equal(simLimit.allowed, false);
  assert.equal(simLimit.error.code, 5);
  console.log("✅ [4/5] Live Testnet Simulation blocked 10 XLM Drain with Error #5:", simLimit.error.name);

  // 5. Full End-to-End x402 Autonomous Payment Flow (HTTP 402 -> Live Testnet Soroban TX -> HTTP 200 Unlocked!)
  const run = await fetch(`http://127.0.0.1:${PORT}/api/demo/x402-run`, { method: "POST" }).then((r) => r.json());
  assert.equal(run.ok, true);
  assert.equal(run.steps[0].httpStatus, 402);
  assert.equal(run.steps[2].httpStatus, 200);
  console.log("✅ [5/5] Full End-to-End x402 Agent Payment Flow OK — Mode:", run.mode, "TX:", run.txHash);
  console.log("   🔗 https://stellar.expert/explorer/testnet/tx/" + run.txHash);

  // Verify dashboard HTML serves cleanly
  const htmlRes = await fetch(`http://127.0.0.1:${PORT}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes("OrbitGuard"));
  console.log("✅ Dashboard HTML served cleanly (HTTP 200)");
} finally {
  proc.kill("SIGTERM");
}
