import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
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
  if (/Error\(Auth,\s*InvalidAction\)/i.test(String(errText || ""))) {
    return {
      code: "AUTH",
      name: "UnauthorizedCaller",
      message: "Blocked by Soroban require_auth(): only the vault owner key can invoke this admin method.",
      raw: String(errText),
    };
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

export async function simulateUnauthorizedPause(callerPubKey = CONFIG.agentPublicKey) {
  try {
    await simulateRead("set_paused", [nativeToScVal(true, { type: "bool" })], callerPubKey);
    return {
      allowed: true,
      caller: callerPubKey,
      note: "Simulation returned auth entry requiring owner signature (cannot be signed by agent).",
    };
  } catch (err) {
    return {
      allowed: false,
      caller: callerPubKey,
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

function extractInvokeContractCalls(envelopeXdr) {
  const calls = [];
  if (!envelopeXdr) return calls;
  const sw = envelopeXdr.switch().name;
  let innerTx = null;
  if (sw === "envelopeTypeTx") innerTx = envelopeXdr.v1().tx();
  else if (sw === "envelopeTypeTxV0") innerTx = envelopeXdr.v0().tx();
  else if (sw === "envelopeTypeTxFeeBump") {
    const inner = envelopeXdr.feeBump().tx().innerTx();
    if (inner.switch().name === "envelopeTypeTx") innerTx = inner.v1().tx();
  }
  if (!innerTx) return calls;

  for (const op of innerTx.operations()) {
    if (op.body().switch().name !== "invokeHostFunction") continue;
    const hf = op.body().invokeHostFunctionOp().hostFunction();
    if (hf.switch().name !== "hostFunctionTypeInvokeContract") continue;
    const ic = hf.invokeContract();
    const contractAddr = scValToNative(xdr.ScVal.scvAddress(ic.contractAddress()));
    const fnName = ic.functionName().toString("utf8");
    const args = ic.args().map((a) => serializeBigInts(scValToNative(a)));
    calls.push({ contractId: contractAddr, functionName: fnName, args });
  }
  return calls;
}

function extractContractEvents(txRes) {
  const decoded = [];
  const batches = txRes?.events?.contractEventsXdr || [];
  for (const batch of batches) {
    const list = Array.isArray(batch) ? batch : [batch];
    for (const ev of list) {
      if (!ev || typeof ev.contractId !== "function") continue;
      const rawCid = ev.contractId();
      if (!rawCid) continue;
      const contractId = StrKey.encodeContract(rawCid);
      const body = ev.body().v0();
      const topics = body.topics().map((t) => serializeBigInts(scValToNative(t)));
      const data = serializeBigInts(scValToNative(body.data()));
      decoded.push({ contractId, topics, data });
    }
  }
  return decoded;
}

/**
 * Cryptographically verifies a Stellar Testnet Soroban transaction for x402 settlement:
 *  1. TX succeeded on Stellar Testnet.
 *  2. Envelope invoked OrbitGuard.agent_pay() on the exact expected contract ID.
 *  3. Contract emitted an `agent_paid` event from the exact OrbitGuard contract ID.
 *  4. Emitted event matches expected merchant, >= minAmountStroops, and exact resource binding.
 *  5. SAC token contract emitted a matching `transfer` event from vault -> merchant.
 */
export async function verifyTestnetPaymentTx(txHash, expected = {}) {
  const cleanHash = String(txHash || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanHash)) {
    return {
      valid: false,
      httpStatus: 402,
      code: "INVALID_HASH_FORMAT",
      reason: "Invalid Stellar transaction hash format (expected 64 hex chars).",
    };
  }

  const targetContract = expected.contractId || CONFIG.contractId;
  const targetToken = expected.tokenId || CONFIG.tokenId;
  const targetMerchant = expected.merchant || CONFIG.merchantPublicKey;
  const minAmount = BigInt(expected.minAmountStroops || "10000000");
  const targetResource = expected.resource || "x402:/api/v1/stellar-alpha";

  const txRes = await rpcServer.getTransaction(cleanHash);
  if (txRes.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    return {
      valid: false,
      httpStatus: 402,
      code: "TX_NOT_SUCCESS",
      reason: `Transaction status on Stellar Testnet is ${txRes.status} (expected SUCCESS).`,
    };
  }

  // Check 2: Envelope must invoke targetContract.agent_pay()
  const calls = extractInvokeContractCalls(txRes.envelopeXdr);
  const matchingCall = calls.find(
    (c) => c.contractId === targetContract && c.functionName === "agent_pay"
  );
  if (!matchingCall) {
    const seen = calls.map((c) => `${c.contractId.slice(0, 8)}...${c.functionName}()`).join(", ") || "none";
    return {
      valid: false,
      httpStatus: 403,
      code: "WRONG_CONTRACT_OR_FUNCTION",
      reason: `Transaction did not invoke OrbitGuard.agent_pay() on ${targetContract.slice(0, 10)}... (observed: ${seen}). Non-payment / deposit transactions are rejected.`,
      observedCalls: calls,
    };
  }

  // Check 3: Decoded contract events must include `agent_paid` from exact OrbitGuard contract
  const events = extractContractEvents(txRes);
  const paidEvent = events.find(
    (ev) => ev.contractId === targetContract && ev.topics[0] === "agent_paid"
  );
  if (!paidEvent || !paidEvent.data || typeof paidEvent.data !== "object") {
    return {
      valid: false,
      httpStatus: 403,
      code: "MISSING_AGENT_PAID_EVENT",
      reason: `Transaction did not emit a valid 'agent_paid' event from OrbitGuard contract ${targetContract.slice(0, 10)}...`,
    };
  }

  const evData = paidEvent.data;
  const evMerchant = String(evData.merchant || "");
  const evAmount = BigInt(evData.amount || "0");
  const evResource = String(evData.resource || "");

  if (evMerchant !== targetMerchant) {
    return {
      valid: false,
      httpStatus: 403,
      code: "MERCHANT_MISMATCH",
      reason: `Payment merchant ${evMerchant} does not match expected merchant ${targetMerchant}.`,
    };
  }

  if (evAmount < minAmount) {
    return {
      valid: false,
      httpStatus: 402,
      code: "INSUFFICIENT_AMOUNT",
      reason: `Payment amount ${(Number(evAmount) / 1e7).toFixed(4)} XLM is below required ${(Number(minAmount) / 1e7).toFixed(4)} XLM.`,
    };
  }

  if (targetResource && evResource !== targetResource) {
    return {
      valid: false,
      httpStatus: 403,
      code: "RESOURCE_MISMATCH",
      reason: `Payment resource '${evResource}' does not match required resource '${targetResource}'.`,
    };
  }

  // Check 4: Verify matching SAC token transfer event from vault -> merchant
  const transferEvent = events.find(
    (ev) =>
      ev.contractId === targetToken &&
      ev.topics[0] === "transfer" &&
      ev.topics[1] === targetContract &&
      ev.topics[2] === targetMerchant &&
      BigInt(ev.data || "0") >= minAmount
  );
  if (!transferEvent) {
    return {
      valid: false,
      httpStatus: 403,
      code: "MISSING_TOKEN_TRANSFER",
      reason: `Missing verified SEP-41 token transfer event from vault to merchant on token ${targetToken.slice(0, 10)}...`,
    };
  }

  const receipt = txRes.returnValue ? serializeBigInts(scValToNative(txRes.returnValue)) : null;

  return {
    valid: true,
    httpStatus: 200,
    code: "VERIFIED",
    txHash: cleanHash,
    ledger: txRes.ledger,
    contractId: targetContract,
    functionName: "agent_pay",
    eventVerified: true,
    transferVerified: true,
    receiptId: String(evData.receipt_id ?? receipt?.id ?? ""),
    agent: String(evData.agent || ""),
    merchant: evMerchant,
    amountStroops: evAmount.toString(),
    amountXlm: (Number(evAmount) / 1e7).toFixed(4),
    resource: evResource,
    dailySpentAfter: String(evData.daily_spent_after || ""),
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${cleanHash}`,
    receipt,
  };
}
