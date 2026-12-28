import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIG,
  getVaultSnapshot,
  simulatePolicyCheck,
  simulateUnauthorizedPause,
  executeAgentPay,
  setVaultPaused,
  verifyTestnetPaymentTx,
} from "./stellar-client.mjs";
import { createReplayStore } from "./replay-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 4020);

const replayStore = createReplayStore();

const X402_RESOURCES = {
  "x402:/api/v1/stellar-alpha": {
    id: "stellar-alpha",
    resource: "x402:/api/v1/stellar-alpha",
    endpoint: "/api/x402/stellar-alpha",
    title: "Stellar Protocol 30 Institutional RWA & Agent Telemetry",
    priceStroops: "10000000",
    priceXlm: "1.0000",
    merchant: CONFIG.merchantPublicKey,
  },
  "x402:/api/v1/oracle-snapshot": {
    id: "oracle-snapshot",
    resource: "x402:/api/v1/oracle-snapshot",
    endpoint: "/api/x402/oracle-snapshot",
    title: "Soroban Liquidity & RWA Oracle Snapshot",
    priceStroops: "20000000",
    priceXlm: "2.0000",
    merchant: CONFIG.merchantPublicKey,
  },
};

const DEFAULT_X402 = X402_RESOURCES["x402:/api/v1/stellar-alpha"];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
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

function buildX402Challenge(spec) {
  return {
    error: "Payment Required",
    protocol: "x402-stellar-soroban",
    network: "Stellar Testnet (Protocol 30)",
    challenge: {
      contractId: CONFIG.contractId,
      tokenId: CONFIG.tokenId,
      merchant: spec.merchant,
      amountStroops: spec.priceStroops,
      amountXlm: spec.priceXlm,
      resource: spec.resource,
      antiReplay: "single-use-tx-hash",
      instruction: `Invoke OrbitGuard.agent_pay("${spec.merchant}", ${spec.priceStroops}, "${spec.resource}") on Stellar Testnet and retry with header X-Payment-Tx: <tx_hash>`,
    },
  };
}

function buildMcpManifest() {
  return {
    protocol: "model-context-protocol",
    version: "2025-11-05",
    server: {
      name: "orbitguard-stellar-treasury",
      version: "2.0.0",
      network: "Stellar Testnet (Protocol 30)",
      contractId: CONFIG.contractId,
      x402Settlement: true,
    },
    tools: [
      {
        name: "orbitguard_get_vault_status",
        description: "Fetch live Soroban treasury balance, 24h rolling budget, active policy limits, and kill-switch state from Stellar Testnet.",
        inputSchema: { type: "object", properties: {}, required: [] },
        x402: { metered: false },
      },
      {
        name: "orbitguard_preflight_check",
        description: "Simulate OrbitGuard.check_payment(merchant, amount) on Stellar Testnet RPC before signing an autonomous payment.",
        inputSchema: {
          type: "object",
          properties: {
            merchant: { type: "string", description: "Stellar G... merchant public key" },
            amountStroops: { type: "string", description: "Payment amount in stroops (1 XLM = 10000000)" },
          },
          required: ["merchant", "amountStroops"],
        },
        x402: { metered: false },
      },
      {
        name: "orbitguard_x402_quote",
        description: "Request an HTTP 402 payment quote and live vault settleability check for a metered Stellar x402 resource.",
        inputSchema: {
          type: "object",
          properties: {
            resource: {
              type: "string",
              enum: Object.keys(X402_RESOURCES),
              default: DEFAULT_X402.resource,
            },
          },
          required: [],
        },
        x402: { metered: false },
      },
      {
        name: "orbitguard_fetch_stellar_alpha",
        description: "Metered x402 tool: returns Stellar Protocol 30 Institutional RWA & Agent Telemetry after verifying a single-use Soroban agent_paid TX proof.",
        inputSchema: {
          type: "object",
          properties: {
            payment_tx: { type: "string", description: "64-hex Stellar Testnet TX hash from OrbitGuard.agent_pay()" },
          },
          required: [],
        },
        x402: {
          metered: true,
          protocol: "x402-stellar-soroban",
          contractId: CONFIG.contractId,
          merchant: DEFAULT_X402.merchant,
          priceStroops: DEFAULT_X402.priceStroops,
          priceXlm: DEFAULT_X402.priceXlm,
          resource: DEFAULT_X402.resource,
          antiReplay: true,
        },
      },
      {
        name: "orbitguard_verify_payment_tx",
        description: "Cryptographically inspect any Stellar Testnet TX hash against OrbitGuard contract events (agent_paid + SEP-41 transfer) and anti-replay registry.",
        inputSchema: {
          type: "object",
          properties: {
            txHash: { type: "string", description: "64-hex Stellar Testnet transaction hash" },
            resource: { type: "string", description: "Expected x402 resource URI" },
          },
          required: ["txHash"],
        },
        x402: { metered: false },
      },
    ],
  };
}

async function handleGatedX402(req, res, spec, txOverride = null) {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  const paymentTx = txOverride || req.headers["x-payment-tx"] || url.searchParams.get("tx");
  if (!paymentTx) {
    return sendJson(res, 402, buildX402Challenge(spec), {
      "X-Payment-Protocol": "x402-stellar-soroban",
      "X-Payment-Resource": spec.resource,
    });
  }

  const cleanHash = String(paymentTx).trim().toLowerCase();

  // Anti-replay check BEFORE or alongside cryptographic check: if already redeemed, return 409 Conflict
  const existing = replayStore.get(cleanHash);
  if (existing) {
    return sendJson(res, 409, {
      error: "Replay Blocked",
      code: "TX_ALREADY_REDEEMED",
      reason: "TX already redeemed — replay blocked",
      txHash: cleanHash,
      firstRedeemedAtUtc: existing.redeemedAtUtc,
      resource: existing.resource,
    });
  }

  const proof = await verifyTestnetPaymentTx(cleanHash, {
    contractId: CONFIG.contractId,
    tokenId: CONFIG.tokenId,
    merchant: spec.merchant,
    minAmountStroops: spec.priceStroops,
    resource: spec.resource,
  });

  if (!proof.valid) {
    return sendJson(res, proof.httpStatus || 402, {
      error: "Payment Verification Failed",
      code: proof.code,
      reason: proof.reason,
      txHash: cleanHash,
    });
  }

  // Record TX hash in persistent anti-replay store
  const redeemed = replayStore.redeem(cleanHash, {
    resource: proof.resource,
    merchant: proof.merchant,
    amountStroops: proof.amountStroops,
    receiptId: proof.receiptId,
    ledger: proof.ledger,
  });

  if (!redeemed.ok) {
    return sendJson(res, 409, {
      error: "Replay Blocked",
      code: "TX_ALREADY_REDEEMED",
      reason: "TX already redeemed — replay blocked",
      txHash: cleanHash,
      firstRedeemedAtUtc: redeemed.existing.redeemedAtUtc,
    });
  }

  return sendJson(res, 200, {
    status: "UNLOCKED",
    protocol: "x402-stellar-soroban",
    resource: spec.resource,
    antiReplay: {
      status: "REDEEMED_SINGLE_USE",
      redeemedAtUtc: redeemed.entry.redeemedAtUtc,
      replayProtection: "Future reuse of this TX hash will be rejected with HTTP 409.",
    },
    verifiedPayment: proof,
    data: {
      title: spec.title,
      generatedAtUtc: new Date().toISOString(),
      highlights: [
        "Protocol 30 (Bell) active on Stellar Mainnet & Testnet with post-quantum & smart-account primitives",
        "Cryptographic verification confirmed OrbitGuard.agent_pay() + 'agent_paid' event + SEP-41 XLM SAC transfer",
        "Single-use anti-replay lock committed for TX " + cleanHash.slice(0, 12) + "... on ledger #" + proof.ledger,
      ],
      signalScore: 96.4,
    },
  });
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
      return sendJson(res, 200, {
        ...snapshot,
        replayStoreCount: replayStore.list().length,
      });
    }

    // 2. Live On-Chain Policy Pre-Flight Simulation (check_payment)
    if (req.method === "POST" && url.pathname === "/api/simulate") {
      const body = await readJsonBody(req);
      if (body.scenario === "unauthorized_pause") {
        const resAuth = await simulateUnauthorizedPause(body.caller || CONFIG.agentPublicKey);
        return sendJson(res, 200, resAuth);
      }
      const merchant = body.merchant || CONFIG.merchantPublicKey;
      const amountStroops = body.amountStroops || DEFAULT_X402.priceStroops;
      const result = await simulatePolicyCheck(merchant, amountStroops);
      return sendJson(res, 200, result);
    }

    // 3. MCP Agent Tool Manifest & Dispatcher
    if (req.method === "GET" && url.pathname === "/api/v1/mcp/tools") {
      return sendJson(res, 200, buildMcpManifest());
    }

    if (req.method === "POST" && url.pathname === "/api/v1/mcp/call") {
      const body = await readJsonBody(req);
      const name = String(body.name || "");
      const args = body.arguments || {};

      if (name === "orbitguard_get_vault_status") {
        const snap = await getVaultSnapshot();
        return sendJson(res, 200, { tool: name, ok: true, result: snap });
      }
      if (name === "orbitguard_preflight_check") {
        const sim = await simulatePolicyCheck(
          args.merchant || CONFIG.merchantPublicKey,
          args.amountStroops || DEFAULT_X402.priceStroops
        );
        return sendJson(res, 200, { tool: name, ok: true, result: sim });
      }
      if (name === "orbitguard_x402_quote") {
        const spec = X402_RESOURCES[args.resource] || DEFAULT_X402;
        const preflight = await simulatePolicyCheck(spec.merchant, spec.priceStroops);
        return sendJson(res, 200, {
          tool: name,
          ok: true,
          quote: {
            ...buildX402Challenge(spec).challenge,
            quotedAtUtc: new Date().toISOString(),
            canSettleNow: preflight.allowed,
            preflight,
          },
        });
      }
      if (name === "orbitguard_fetch_stellar_alpha") {
        return handleGatedX402(req, res, DEFAULT_X402, args.payment_tx || null);
      }
      if (name === "orbitguard_verify_payment_tx") {
        const spec = X402_RESOURCES[args.resource] || DEFAULT_X402;
        const txHash = String(args.txHash || "").trim().toLowerCase();
        const alreadyRedeemed = replayStore.get(txHash);
        const proof = await verifyTestnetPaymentTx(txHash, {
          merchant: spec.merchant,
          minAmountStroops: spec.priceStroops,
          resource: spec.resource,
        });
        return sendJson(res, 200, {
          tool: name,
          ok: proof.valid && !alreadyRedeemed,
          alreadyRedeemed: Boolean(alreadyRedeemed),
          firstRedeemedAtUtc: alreadyRedeemed?.redeemedAtUtc || null,
          proof,
        });
      }
      return sendJson(res, 400, { error: `Unknown MCP tool: ${name}` });
    }

    // 4. x402 Live Quote Endpoint
    if (req.method === "GET" && url.pathname === "/api/v1/x402/quote") {
      const resourceKey = url.searchParams.get("resource") || DEFAULT_X402.resource;
      const spec = X402_RESOURCES[resourceKey] || DEFAULT_X402;
      const [snapshot, preflight] = await Promise.all([
        getVaultSnapshot(),
        simulatePolicyCheck(spec.merchant, spec.priceStroops),
      ]);
      return sendJson(res, 200, {
        protocol: "x402-stellar-soroban",
        quotedAtUtc: new Date().toISOString(),
        latestLedger: snapshot.network.latestLedger,
        dailyRemainingStroops: snapshot.status.daily_remaining,
        dailyRemainingXlm: (Number(snapshot.status.daily_remaining) / 1e7).toFixed(4),
        canSettleNow: preflight.allowed,
        preflight,
        challenge: buildX402Challenge(spec).challenge,
      });
    }

    // 5. Interactive Cryptographic Verifier & Anti-Replay Registry
    if (req.method === "POST" && url.pathname === "/api/v1/x402/verify") {
      const body = await readJsonBody(req);
      const spec = X402_RESOURCES[body.resource] || DEFAULT_X402;
      const txHash = String(body.txHash || "").trim().toLowerCase();

      if (body.redeem) {
        return handleGatedX402(req, res, spec, txHash);
      }

      const existing = replayStore.get(txHash);
      const proof = await verifyTestnetPaymentTx(txHash, {
        merchant: spec.merchant,
        minAmountStroops: spec.priceStroops,
        resource: spec.resource,
      });
      return sendJson(res, proof.valid ? (existing ? 409 : 200) : (proof.httpStatus || 402), {
        ...proof,
        alreadyRedeemed: Boolean(existing),
        firstRedeemedAtUtc: existing?.redeemedAtUtc || null,
        replayStatus: existing ? "TX_ALREADY_REDEEMED" : (proof.valid ? "ELIGIBLE_SINGLE_USE" : "INVALID"),
      });
    }

    if (req.method === "GET" && url.pathname === "/api/v1/x402/replay-log") {
      return sendJson(res, 200, {
        count: replayStore.list().length,
        redeemed: replayStore.list(),
      });
    }

    // 6. REAL HTTP 402 (x402) Paid API Endpoints verified on Stellar Testnet with Anti-Replay
    if (
      req.method === "GET" &&
      (url.pathname === "/api/x402/stellar-alpha" || url.pathname === "/api/v1/x402/stellar-alpha")
    ) {
      return handleGatedX402(req, res, DEFAULT_X402);
    }

    if (
      req.method === "GET" &&
      (url.pathname === "/api/x402/oracle-snapshot" || url.pathname === "/api/v1/x402/oracle-snapshot")
    ) {
      return handleGatedX402(req, res, X402_RESOURCES["x402:/api/v1/oracle-snapshot"]);
    }

    // 7. End-to-End Autonomous Agent x402 Flow (Real Testnet TX if agent key configured)
    if (req.method === "POST" && url.pathname === "/api/demo/x402-run") {
      const steps = [];

      const r1 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`);
      const c402 = await r1.json();
      steps.push({
        step: 1,
        action: "GET /api/x402/stellar-alpha (no payment header)",
        httpStatus: r1.status,
        summary: `Received HTTP 402 challenge: pay ${c402.challenge.amountXlm} XLM to ${c402.challenge.merchant.slice(0, 8)}...`,
      });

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
        // Pick an unredeemed verified payment TX for stellar-alpha if available
        const candidates = [
          CONFIG.deployment.verifiedTransactions[4]?.hash,
          CONFIG.deployment.verifiedTransactions[6]?.hash,
        ].filter(Boolean);
        txHash = candidates.find((h) => !replayStore.has(h)) || candidates[0];
        steps.push({
          step: 2,
          action: "Read-Only Mode (no local AGENT_SECRET_KEY) -> using verified Testnet Payment TX",
          txHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
          summary: "Submitting real on-chain Testnet agent_pay TX for cryptographic x402 verification.",
        });
      }

      const r2 = await fetch(`http://127.0.0.1:${PORT}/api/x402/stellar-alpha`, {
        headers: { "X-Payment-Tx": txHash },
      });
      const unlocked = await r2.json();
      steps.push({
        step: 3,
        action: `GET /api/x402/stellar-alpha with X-Payment-Tx: ${txHash.slice(0, 12)}...`,
        httpStatus: r2.status,
        summary:
          r2.status === 200
            ? "Cryptographic 'agent_paid' event + SEP-41 transfer verified! Single-use x402 payload unlocked."
            : unlocked.reason || "Verification rejected.",
        unlockedData: unlocked.data,
      });

      return sendJson(res, 200, { ok: r2.status === 200, mode, txHash, steps });
    }

    // 8. Emergency Kill-Switch toggle (Owner only)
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
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      return fs.createReadStream(fullPath).pipe(res);
    }

    return sendJson(res, 404, { error: "Not Found" });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || String(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n🛰️  OrbitGuard v2.0 Live Console, MCP & x402 Server running at http://localhost:${PORT}`);
  console.log(`   Contract ID : ${CONFIG.contractId}`);
  console.log(`   Network     : Stellar Testnet (${CONFIG.rpcUrl})`);
  console.log(`   Replay Store: ${replayStore.path}`);
  console.log(`   Signing Mode: ${CONFIG.hasAgentSigner ? "LIVE Testnet Agent + Owner Signers Ready" : "Read-Only Live Inspector (no .env secrets)"}\n`);
});
