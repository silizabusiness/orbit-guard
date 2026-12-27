import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIG,
  getVaultSnapshot,
  simulatePolicyCheck,
  executeAgentPay,
  setVaultPaused,
  verifyTestnetPaymentTx,
} from "./stellar-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 4020);

const X402_PRICE_STROOPS = "10000000"; // 1.0 XLM
const X402_RESOURCE = "x402:/api/v1/stellar-alpha";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Payment-Tx",
    });
    return res.end();
  }

  try {
    // 1. Live Vault Snapshot from Stellar Testnet RPC
    if (req.method === "GET" && url.pathname === "/api/vault") {
      const snapshot = await getVaultSnapshot();
      return sendJson(res, 200, snapshot);
    }

    // 2. Live On-Chain Policy Pre-Flight Simulation (check_payment)
    if (req.method === "POST" && url.pathname === "/api/simulate") {
      const body = await readJsonBody(req);
      const merchant = body.merchant || CONFIG.merchantPublicKey;
      const amountStroops = body.amountStroops || X402_PRICE_STROOPS;
      const result = await simulatePolicyCheck(merchant, amountStroops);
      return sendJson(res, 200, result);
    }

    // 3. REAL HTTP 402 (x402) Paid API Endpoint verified on Stellar Testnet
    if (req.method === "GET" && url.pathname === "/api/x402/stellar-alpha") {
      const paymentTx = req.headers["x-payment-tx"] || url.searchParams.get("tx");
      if (!paymentTx) {
        return sendJson(
          res,
          402,
          {
            error: "Payment Required",
            protocol: "x402-stellar-soroban",
            network: "Stellar Testnet (Protocol 30)",
            challenge: {
              contractId: CONFIG.contractId,
              tokenId: CONFIG.tokenId,
              merchant: CONFIG.merchantPublicKey,
              amountStroops: X402_PRICE_STROOPS,
              amountXlm: "1.0000",
              resource: X402_RESOURCE,
              instruction: "Invoke OrbitGuard.agent_pay(merchant, amount, resource) on Stellar Testnet and retry with header X-Payment-Tx: <tx_hash>",
            },
          },
          { "X-Payment-Protocol": "x402-stellar-soroban" }
        );
      }

      const proof = await verifyTestnetPaymentTx(String(paymentTx).trim());
      if (!proof.valid) {
        return sendJson(res, 402, {
          error: "Payment Verification Failed",
          reason: proof.reason,
        });
      }

      return sendJson(res, 200, {
        status: "UNLOCKED",
        protocol: "x402-stellar-soroban",
        resource: X402_RESOURCE,
        verifiedPayment: proof,
        data: {
          title: "Stellar Protocol 30 Institutional RWA & Agent Telemetry",
          generatedAtUtc: new Date().toISOString(),
          highlights: [
            "Protocol 30 (Bell) active on Stellar Mainnet & Testnet with post-quantum & smart-account primitives",
            "Tokenized RWA & treasury volume on Stellar surpassed $5B+ in 2026",
            "OrbitGuard verified on-chain agent payment settlement with ~5s deterministic finality",
          ],
          signalScore: 94.6,
        },
      });
    }

    // 4. End-to-End Autonomous Agent x402 Flow (Real Testnet TX if agent key configured)
    if (req.method === "POST" && url.pathname === "/api/demo/x402-run") {
      const steps = [];

      // Step 1: Call gated endpoint without payment -> receives HTTP 402
      const r1 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`);
      const c402 = await r1.json();
      steps.push({
        step: 1,
        action: "GET /api/x402/stellar-alpha (no payment header)",
        httpStatus: r1.status,
        summary: `Received HTTP 402 challenge: pay ${c402.challenge.amountXlm} XLM to ${c402.challenge.merchant.slice(0, 8)}...`,
      });

      // Step 2: Execute real Soroban agent_pay on Stellar Testnet (or verify existing live TX in read-only mode)
      let txHash;
      let mode = "live-testnet-tx";
      if (CONFIG.hasAgentSigner) {
        const tx = await executeAgentPay(
          c402.challenge.merchant,
          c402.challenge.amountStroops,
          c402.challenge.resource
        );
        txHash = tx.hash;
        steps.push({
          step: 2,
          action: "Invoke OrbitGuard.agent_pay() on Stellar Testnet",
          httpStatus: 200,
          txHash: tx.hash,
          ledger: tx.ledger,
          explorerUrl: tx.explorerUrl,
          receipt: tx.result,
          summary: `Settled 1.0 XLM on-chain in ledger #${tx.ledger} (Receipt #${tx.result?.id})`,
        });
      } else {
        mode = "read-only-verified-receipt";
        txHash = CONFIG.deployment.verifiedTransactions[4].hash;
        steps.push({
          step: 2,
          action: "Read-Only Mode (no local AGENT_SECRET_KEY) -> using live verified Testnet Receipt #1",
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
          summary: "Replaying real on-chain Testnet payment TX for x402 server verification (add AGENT_SECRET_KEY in .env to sign fresh TXs).",
        });
      }

      // Step 3: Retry gated endpoint with X-Payment-Tx header -> server verifies on-chain & unlocks 200 OK
      const r2 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
        headers: { "X-Payment-Tx": txHash },
      });
      const unlocked = await r2.json();
      steps.push({
        step: 3,
        action: `GET /api/x402/stellar-alpha with X-Payment-Tx: ${txHash.slice(0, 12)}...`,
        httpStatus: r2.status,
        summary: r2.status === 200 ? "On-chain Soroban receipt verified! Premium x402 API payload unlocked." : "Verification failed.",
        unlockedData: unlocked.data,
      });

      return sendJson(res, 200, { ok: r2.status === 200, mode, txHash, steps });
    }

    // 5. Emergency Kill-Switch toggle (Owner only)
    if (req.method === "POST" && url.pathname === "/api/owner/pause") {
      if (!CONFIG.hasOwnerSigner) {
        return sendJson(res, 400, {
          error: "OWNER_SECRET_KEY not configured in local .env (read-only inspector mode). Sign with Freighter/Varial or configure .env.",
        });
      }
      const body = await readJsonBody(req);
      const tx = await setVaultPaused(Boolean(body.paused));
      return sendJson(res, 200, { ok: true, paused: Boolean(body.paused), tx });
    }

    // Static frontend files
    const reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
    const fullPath = path.join(PUBLIC_DIR, safePath);
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      return fs.createReadStream(fullPath).pipe(res);
    }

    return sendJson(res, 404, { error: "Not Found" });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || String(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n🛰️  OrbitGuard Live Dashboard & x402 API Server running at http://localhost:${PORT}`);
  console.log(`   Contract ID : ${CONFIG.contractId}`);
  console.log(`   Network     : Stellar Testnet (${CONFIG.rpcUrl})`);
  console.log(`   Signing Mode: ${CONFIG.hasAgentSigner ? "LIVE Testnet Agent + Owner Signers Ready" : "Read-Only Live Inspector (no .env secrets)"}\n`);
});
