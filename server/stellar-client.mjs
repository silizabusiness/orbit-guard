import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Load .env if present (without external dotenv dependency)
function loadDotEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadDotEnv();

const deployment = JSON.parse(
  fs.readFileSync(path.join(ROOT, "testnet-deployment.json"), "utf8")
);

export const CONFIG = {
  rpcUrl: process.env.STELLAR_RPC_URL || deployment.rpcUrl,
  horizonUrl: process.env.STELLAR_HORIZON_URL || deployment.horizonUrl,
  networkPassphrase: process.env.STELLAR_NETWORK_PASSPHRASE || Networks.TESTNET,
  contractId: process.env.ORBIT_GUARD_CONTRACT_ID || deployment.contractId,
  tokenId: process.env.ORBIT_GUARD_TOKEN_ID || deployment.tokenId,
  ownerPublicKey: process.env.OWNER_PUBLIC_KEY || deployment.accounts.owner,
  agentPublicKey: process.env.AGENT_PUBLIC_KEY || deployment.accounts.agent,
  merchantPublicKey: process.env.MERCHANT_PUBLIC_KEY || deployment.accounts.approvedMerchant,
  roguePublicKey: process.env.ROGUE_PUBLIC_KEY || deployment.accounts.rogueMerchant,
  hasAgentSigner: Boolean(process.env.AGENT_SECRET_KEY),
  hasOwnerSigner: Boolean(process.env.OWNER_SECRET_KEY),
  deployment,
};

export const CONTRACT_ERRORS = {
  1: { name: "InvalidAmount", message: "Payment amount must be strictly positive." },
  2: { name: "InvalidPolicy", message: "Invalid spending policy (check max_per_tx <= daily_limit)." },
  3: { name: "VaultPaused", message: "Emergency kill-switch active: vault is paused by owner." },
  4: { name: "MerchantNotApproved", message: "Blocked by on-chain allowlist: merchant is not approved." },
  5: { name: "ExceedsPerTxLimit", message: "Blocked by per-transaction cap: amount exceeds max_per_tx." },
  6: { name: "ExceedsDailyLimit", message: "Blocked by rolling 24h budget: exceeds daily_limit." },
  7: { name: "ExceedsMerchantCap", message: "Blocked by per-merchant lifetime spending cap." },
  8: { name: "InsufficientVaultBalance", message: "Vault token balance is insufficient for this payment." },
  9: { name: "ReceiptNotFound", message: "Receipt ID not found in persistent storage." },
};

const rpcServer = new SorobanRpc.Server(CONFIG.rpcUrl);
const contract = new Contract(CONFIG.contractId);

export function decodeContractError(errText) {
  const m = String(errText || "").match(/Error\(Contract,\s*#(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    const info = CONTRACT_ERRORS[code] || { name: `ContractError#${code}`, message: "Rejected by smart contract." };
    return { code, ...info, raw: String(errText) };
  }
  return { code: null, name: "SimulationError", message: String(errText), raw: String(errText) };
}

function serializeBigInts(val) {
  if (typeof val === "bigint") return val.toString();
  if (Array.isArray(val)) return val.map(serializeBigInts);
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = serializeBigInts(v);
    return out;
  }
  return val;
}

export async function simulateRead(method, args = [], sourcePubKey = CONFIG.ownerPublicKey) {
  const account = await rpcServer.getAccount(sourcePubKey);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: CONFIG.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    const err = new Error(sim.error);
    err.decoded = decodeContractError(sim.error);
    throw err;
  }
  const retval = sim.result?.retval;
  return retval ? serializeBigInts(scValToNative(retval)) : null;
}

export async function invokeWrite(method, args, secretKey) {
  const keypair = Keypair.fromSecret(secretKey);
  const account = await rpcServer.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: CONFIG.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const prepared = await rpcServer.prepareTransaction(tx);
  prepared.sign(keypair);

  const sendRes = await rpcServer.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sendRes.errorResult)}`);
  }

  // Poll until confirmed on Stellar Testnet (~5s)
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const txRes = await rpcServer.getTransaction(sendRes.hash);
    if (txRes.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      const value = txRes.returnValue ? serializeBigInts(scValToNative(txRes.returnValue)) : null;
      return {
        hash: sendRes.hash,
        ledger: txRes.ledger,
        explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendRes.hash}`,
        result: value,
      };
    }
    if (txRes.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed on-chain: ${sendRes.hash}`);
    }
  }
  throw new Error(`Timed out waiting for tx ${sendRes.hash}`);
}

export async function getVaultSnapshot() {
  const [health, config, status, merchantRule] = await Promise.all([
    rpcServer.getHealth(),
    simulateRead("get_config"),
    simulateRead("get_status"),
    simulateRead("get_merchant", [new Address(CONFIG.merchantPublicKey).toScVal()]),
  ]);

  const receiptCount = Number(status?.receipt_count || 0);
  const startId = Math.max(1, receiptCount - 9);
  const receiptIds = [];
  for (let id = receiptCount; id >= startId; id--) receiptIds.push(id);

  const receipts = await Promise.all(
    receiptIds.map((id) =>
      simulateRead("get_receipt", [nativeToScVal(BigInt(id), { type: "u64" })]).catch(() => null)
    )
  );

  return {
    network: {
      name: "Stellar Testnet (Protocol 30)",
      rpcUrl: CONFIG.rpcUrl,
      status: health.status,
      latestLedger: health.latestLedger,
    },
    contractId: CONFIG.contractId,
    tokenId: CONFIG.tokenId,
    explorerUrl: `https://stellar.expert/explorer/testnet/contract/${CONFIG.contractId}`,
    labUrl: `https://lab.stellar.org/r/testnet/contract/${CONFIG.contractId}`,
    hasAgentSigner: CONFIG.hasAgentSigner,
    hasOwnerSigner: CONFIG.hasOwnerSigner,
    config,
    status,
    merchants: merchantRule ? [merchantRule] : [],
    rogueMerchant: CONFIG.roguePublicKey,
    receipts: receipts.filter(Boolean),
    verifiedTransactions: CONFIG.deployment.verifiedTransactions,
  };
}

export async function simulatePolicyCheck(merchantAddress, amountStroops) {
  try {
    const allowed = await simulateRead("check_payment", [
      new Address(merchantAddress).toScVal(),
      nativeToScVal(BigInt(amountStroops), { type: "i128" }),
    ]);
    return {
      allowed: Boolean(allowed),
      merchant: merchantAddress,
      amountStroops: String(amountStroops),
      amountXlm: (Number(amountStroops) / 1e7).toFixed(4),
      reason: "Approved by on-chain OrbitGuard policy (allowlist, per-tx cap, 24h daily budget & balance verified).",
    };
  } catch (err) {
    return {
      allowed: false,
      merchant: merchantAddress,
      amountStroops: String(amountStroops),
      amountXlm: (Number(amountStroops) / 1e7).toFixed(4),
      error: err.decoded || decodeContractError(err.message),
    };
  }
}

export async function executeAgentPay(merchantAddress, amountStroops, resource) {
  if (!process.env.AGENT_SECRET_KEY) {
    throw new Error("AGENT_SECRET_KEY not configured in local .env");
  }
  return invokeWrite(
    "agent_pay",
    [
      new Address(merchantAddress).toScVal(),
      nativeToScVal(BigInt(amountStroops), { type: "i128" }),
      nativeToScVal(resource, { type: "string" }),
    ],
    process.env.AGENT_SECRET_KEY
  );
}

export async function setVaultPaused(paused) {
  if (!process.env.OWNER_SECRET_KEY) {
    throw new Error("OWNER_SECRET_KEY not configured in local .env");
  }
  return invokeWrite(
    "set_paused",
    [nativeToScVal(Boolean(paused), { type: "bool" })],
    process.env.OWNER_SECRET_KEY
  );
}

export async function verifyTestnetPaymentTx(txHash) {
  if (!/^[a-fA-F0-9]{64}$/.test(txHash)) {
    return { valid: false, reason: "Invalid Stellar transaction hash format (expected 64 hex chars)." };
  }
  const txRes = await rpcServer.getTransaction(txHash);
  if (txRes.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    return { valid: false, reason: `Transaction status on Stellar Testnet is ${txRes.status} (expected SUCCESS).` };
  }
  const receipt = txRes.returnValue ? serializeBigInts(scValToNative(txRes.returnValue)) : null;
  return {
    valid: true,
    txHash,
    ledger: txRes.ledger,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    receipt,
  };
}
