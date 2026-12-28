(() => {
  const CONTRACT_ID = "CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX";
  const TOKEN_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const RPC_URL = "https://soroban-testnet.stellar.org";
  const OWNER = "GAWXDQEP6ZOSSLDJJHW22BAQ4PR66V3VXOEEPB3TFBRRUVYI7RALK3YV";
  const AGENT = "GCJ4K32ASAOCNMSZLNI63L4FIN22FSEYKUXLHJX4Y4ZY6DI5F6YOODYV";
  const APPROVED_MERCHANT = "GD4LC7JTKJKBVBW53CMVP54K76HQNROU74V2UIPNI5BLCYXK5DCMYRL7";
  const ROGUE_MERCHANT = "GCVIGVI77QDIDIWVBILDKYENPR2BYE7WW2MF6CEC75ZQRCM5CTIIHNNA";
  const TARGET_RESOURCE = "x402:/api/v1/stellar-alpha";
  const MIN_AMOUNT_STROOPS = 10000000n;

  const VERIFIED_TXS = [
    { label: "Upload OrbitGuard WASM (15.2 KB)", hash: "e7470adc6c4c1f9c9c9af16984d0a10a9e247aee1ab4eaa5ac8f891aaa0407c0" },
    { label: "Deploy Contract (5 XLM/tx, 15 XLM/day)", hash: "b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa" },
    { label: "Owner Deposit (250 XLM)", hash: "7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334" },
    { label: "Approve AlphaFeed x402 API (100 XLM cap)", hash: "00aacfaaf3863cb81c74aaea5eb06988edde4867eba825e055a0b0c979c6e1b7" },
    { label: "Agent Pay #1 (1.5 XLM -> stellar-alpha)", hash: "9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f" },
    { label: "Agent Pay #2 (2.0 XLM -> oracle-snapshot)", hash: "be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f" },
    { label: "Agent Pay #3 (1.0 XLM -> stellar-alpha)", hash: "90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e" },
  ];

  const ERRORS = {
    1: { name: "InvalidAmount", msg: "Payment amount must be strictly positive." },
    2: { name: "InvalidPolicy", msg: "Invalid spending policy (check max_per_tx <= daily_limit)." },
    3: { name: "VaultPaused", msg: "Emergency kill-switch active: vault is paused by owner." },
    4: { name: "MerchantNotApproved", msg: "Blocked by on-chain allowlist: merchant is not approved." },
    5: { name: "ExceedsPerTxLimit", msg: "Blocked by per-transaction cap: amount exceeds max_per_tx." },
    6: { name: "ExceedsDailyLimit", msg: "Blocked by rolling 24h daily budget in temporary() storage." },
    7: { name: "ExceedsMerchantCap", msg: "Blocked by per-merchant lifetime spending cap." },
    8: { name: "InsufficientVaultBalance", msg: "Vault token balance is insufficient for this payment." },
    9: { name: "ReceiptNotFound", msg: "Receipt ID not found in persistent storage." },
  };

  const $ = (id) => document.getElementById(id);
  const rpc = new StellarSdk.rpc.Server(RPC_URL);
  const contract = new StellarSdk.Contract(CONTRACT_ID);

  let localBackendAvailable = false;
  let latestVaultState = null;
  const sessionRedeemed = new Map();

  function xlm(stroops) {
    return (Number(stroops || 0) / 1e7).toFixed(2) + " XLM";
  }

  function shortAddr(a) {
    if (!a || a.length < 14) return a || "--";
    return a.slice(0, 6) + "..." + a.slice(-4);
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function decodeError(errStr) {
    const m = String(errStr || "").match(/Error\(Contract,\s*#(\d+)\)/);
    if (m) {
      const code = Number(m[1]);
      return { code, ...(ERRORS[code] || { name: "ContractError#" + code, msg: String(errStr) }) };
    }
    if (/Error\(Auth,\s*InvalidAction\)/i.test(String(errStr || ""))) {
      return {
        code: "AUTH",
        name: "UnauthorizedCaller",
        msg: "Blocked by Soroban require_auth(): only the vault owner key can invoke set_paused().",
      };
    }
    return { code: null, name: "HostError", msg: String(errStr) };
  }

  async function detectLocalBackend() {
    if (window.location.protocol === "file:" || window.location.hostname.endsWith("github.io")) {
      localBackendAvailable = false;
      return;
    }
    try {
      const r = await fetch("/api/v1/mcp/tools", { method: "GET" });
      if (r.ok) {
        const j = await r.json();
        if (j && j.protocol === "model-context-protocol") {
          localBackendAvailable = true;
          $("mode-badge").textContent = "Local x402 + MCP Server Connected";
          $("mode-badge").className = "badge badge-ok";
          await syncReplayBadge();
        }
      }
    } catch {
      localBackendAvailable = false;
    }
  }

  async function syncReplayBadge() {
    if (localBackendAvailable) {
      try {
        const r = await fetch("/api/v1/x402/replay-log");
        if (r.ok) {
          const j = await r.json();
          $("replay-badge").textContent = j.count + " redeemed (disk)";
          return;
        }
      } catch {}
    }
    $("replay-badge").textContent = sessionRedeemed.size + " redeemed";
  }

  async function simulateRead(method, args = [], sourceKey = OWNER) {
    const account = await rpc.getAccount(sourceKey);
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: StellarSdk.Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await rpc.simulateTransaction(tx);
    if (StellarSdk.rpc.Api.isSimulationError(sim)) {
      const e = new Error(sim.error);
      e.decoded = decodeError(sim.error);
      throw e;
    }
    return sim.result && sim.result.retval ? StellarSdk.scValToNative(sim.result.retval) : null;
  }

  function renderVerifiedTxs() {
    $("tx-list").innerHTML = VERIFIED_TXS.map(
      (t) =>
        '<div class="tx-row">' +
        '<span class="tx-label">' + escapeHtml(t.label) + "</span>" +
        '<a class="tx-hash" target="_blank" rel="noopener" href="https://stellar.expert/explorer/testnet/tx/' + t.hash + '">' +
        t.hash.slice(0, 10) + "&hellip;" + t.hash.slice(-6) + " &#8599;</a>" +
        "</div>"
    ).join("");
  }

  function renderMerchant(rule) {
    if (!rule) {
      $("merchant-box").innerHTML = '<span class="t-muted mono">No approved merchants found.</span>';
      return;
    }
    const spent = Number(rule.total_spent || 0);
    const cap = Number(rule.max_total_spend || 0);
    const pct = cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
    $("merchant-box").innerHTML =
      '<div class="table-scroll"><table>' +
      "<thead><tr><th>Merchant</th><th>Status</th><th>Cap Used</th><th>TXs</th></tr></thead>" +
      "<tbody><tr>" +
      '<td><strong>' + escapeHtml(rule.label) + '</strong><br><span class="mono t-muted">' + shortAddr(rule.merchant) + "</span></td>" +
      '<td><span class="badge ' + (rule.active ? "badge-ok" : "badge-danger") + '">' + (rule.active ? "APPROVED" : "REVOKED") + "</span></td>" +
      '<td class="mono">' + xlm(spent) + " / " + (cap > 0 ? xlm(cap) : "Policy") + ' <span class="nowrap">(' + pct + "%)</span></td>" +
      '<td class="mono">' + Number(rule.tx_count || 0) + "</td>" +
      "</tr></tbody></table></div>";
  }

  function renderReceipts(list) {
    $("receipt-badge").textContent = list.length + " recent";
    if (!list.length) {
      $("receipts-wrap").innerHTML = '<span class="t-muted mono">No on-chain receipts yet.</span>';
      return;
    }
    const rows = list
      .map((r) => {
        const dt = new Date(Number(r.timestamp) * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
        return (
          "<tr>" +
          '<td class="mono">#' + Number(r.id) + "</td>" +
          '<td class="mono">' + xlm(r.amount) + "</td>" +
          '<td><span class="resource-chip">' + escapeHtml(r.resource) + "</span></td>" +
          '<td class="mono t-muted">' + dt + "</td>" +
          "</tr>"
        );
      })
      .join("");
    $("receipts-wrap").innerHTML =
      '<div class="table-scroll"><table><thead><tr><th>ID</th><th>Amount</th><th>x402 Resource</th><th>Timestamp</th></tr></thead><tbody>' +
      rows +
      "</tbody></table></div>";
  }

  async function syncOnChain() {
    $("rpc-status").textContent = "Syncing Stellar Testnet...";
    $("rpc-dot").classList.remove("err");
    try {
      const [health, config, status, merchant] = await Promise.all([
        rpc.getHealth(),
        simulateRead("get_config"),
        simulateRead("get_status"),
        simulateRead("get_merchant", [new StellarSdk.Address(APPROVED_MERCHANT).toScVal()]),
      ]);

      latestVaultState = { health, config, status, merchant };

      $("rpc-status").textContent = "Testnet Live · Ledger #" + health.latestLedger;
      $("kpi-balance").textContent = xlm(status.balance);
      $("kpi-lifetime").textContent = "Lifetime spent: " + xlm(status.total_spent) + " (" + Number(status.receipt_count) + " receipts)";
      $("kpi-pertx").textContent = xlm(config.policy.max_per_tx);

      const dailySpent = Number(status.daily_spent);
      const dailyLimit = Number(config.policy.daily_limit);
      const dailyRem = Number(status.daily_remaining);
      const pct = dailyLimit > 0 ? Math.min(100, Math.round((dailySpent / dailyLimit) * 100)) : 0;

      $("kpi-daily").textContent = xlm(dailySpent) + " / " + xlm(dailyLimit);
      $("daily-meter").style.width = pct + "%";
      $("kpi-daily-rem").innerHTML =
        '<span>Remaining: ' + xlm(dailyRem) + '</span> <span class="badge badge-cyan nowrap">' + pct + "% used</span>";

      $("kpi-state").textContent = status.paused ? "PAUSED" : "ACTIVE";
      $("kpi-state").style.color = status.paused ? "#fb7185" : "#34d399";
      $("kpi-agent").textContent = "Agent: " + shortAddr(config.agent);

      // Update Scenario 3 subtitle dynamically based on live daily remaining
      const maxPerTx = Number(config.policy.max_per_tx);
      if (dailyRem < maxPerTx) {
        const triggerAmt = Math.min(maxPerTx, dailyRem + 10000000);
        $("sc-daily-sub").textContent = xlm(triggerAmt) + " -> AlphaFeed (exceeds " + xlm(dailyRem) + " left today)";
      } else {
        const callsToExhaust = Math.floor(dailyRem / maxPerTx) + 1;
        $("sc-daily-sub").textContent = "Simulates " + callsToExhaust + "x " + xlm(maxPerTx) + " burst vs " + xlm(dailyRem) + " left today";
      }

      if (!$("sim-merchant").value) $("sim-merchant").value = APPROVED_MERCHANT;
      renderMerchant(merchant);

      const count = Number(status.receipt_count || 0);
      const ids = [];
      for (let i = count; i >= Math.max(1, count - 7); i--) ids.push(i);
      const receipts = await Promise.all(
        ids.map((id) =>
          simulateRead("get_receipt", [StellarSdk.nativeToScVal(BigInt(id), { type: "u64" })]).catch(() => null)
        )
      );
      renderReceipts(receipts.filter(Boolean));
    } catch (err) {
      $("rpc-dot").classList.add("err");
      $("rpc-status").textContent = "RPC Error: " + (err.message || "unavailable");
    }
  }

  async function runScenario({ title, merchant, amountStroops }) {
    const term = $("rpc-terminal");
    term.innerHTML =
      '<span class="t-cyan">[LIVE SOROBAN RPC]</span> Running <code>check_payment(' +
      shortAddr(merchant) + ", " + xlm(amountStroops) + ")</code> on Stellar Testnet...\n";
    const t0 = performance.now();
    try {
      await simulateRead("check_payment", [
        new StellarSdk.Address(merchant).toScVal(),
        StellarSdk.nativeToScVal(BigInt(amountStroops), { type: "i128" }),
      ]);
      const ms = Math.round(performance.now() - t0);
      term.innerHTML = [
        '<span class="t-ok">[ALLOWED · ON-CHAIN POLICY PASSED]</span> ' + escapeHtml(title),
        "Method   : OrbitGuard.check_payment() via soroban-testnet.stellar.org",
        "Merchant : " + escapeHtml(merchant),
        "Amount   : " + xlm(amountStroops) + " (" + amountStroops + " stroops)",
        "Latency  : " + ms + " ms",
        '<span class="t-ok">Result   : true — Allowlist, per-TX cap, 24h budget &amp; vault balance verified.</span>',
      ].join("\n");
    } catch (err) {
      const ms = Math.round(performance.now() - t0);
      const d = err.decoded || decodeError(err.message);
      term.innerHTML = [
        '<span class="t-err">[BLOCKED ON-CHAIN · ERROR #' + escapeHtml(d.code ?? "?") + "]</span> " + escapeHtml(title),
        "Method   : OrbitGuard.check_payment() via soroban-testnet.stellar.org",
        "Merchant : " + escapeHtml(merchant),
        "Amount   : " + xlm(amountStroops),
        "Latency  : " + ms + " ms",
        '<span class="t-err">Contract : ' + escapeHtml(d.name) + " — " + escapeHtml(d.msg) + "</span>",
        '<span class="t-muted">Zero stroops moved. Enforced deterministically by compiled Soroban WASM.</span>',
      ].join("\n");
    }
  }

  async function runDailyBudgetScenario() {
    const term = $("rpc-terminal");
    const status = latestVaultState?.status;
    const config = latestVaultState?.config;
    if (!status || !config) {
      return runScenario({
        title: "Daily Budget Exhaustion",
        merchant: APPROVED_MERCHANT,
        amountStroops: "50000000",
      });
    }
    const maxPerTx = Number(config.policy.max_per_tx);
    const dailyRem = Number(status.daily_remaining);
    const dailySpent = Number(status.daily_spent);
    const dailyLimit = Number(config.policy.daily_limit);

    // If remaining < max_per_tx, a single check_payment hits REAL on-chain Error #6!
    if (dailyRem < maxPerTx) {
      const triggerAmt = Math.min(maxPerTx, dailyRem + 10000000);
      return runScenario({
        title: "Daily 24h Budget Exhaustion (Error #6)",
        merchant: APPROVED_MERCHANT,
        amountStroops: String(triggerAmt),
      });
    }

    // Otherwise run a real Testnet check_payment(maxPerTx) + compute exact multi-TX exhaustion proof
    term.innerHTML = '<span class="t-cyan">[LIVE SOROBAN RPC]</span> Probing rolling 24h budget in <code>temporary()</code> storage...\n';
    const t0 = performance.now();
    try {
      await simulateRead("check_payment", [
        new StellarSdk.Address(APPROVED_MERCHANT).toScVal(),
        StellarSdk.nativeToScVal(BigInt(maxPerTx), { type: "i128" }),
      ]);
      const ms = Math.round(performance.now() - t0);
      const safeCalls = Math.floor(dailyRem / maxPerTx);
      const overflowCall = safeCalls + 1;
      const projectedTotal = dailySpent + overflowCall * maxPerTx;
      term.innerHTML = [
        '<span class="t-warn">[24H ROLLING BUDGET GUARD · ERROR #6 PROJECTION]</span> Daily Bucket #' + Number(status.day_bucket),
        "Live RPC : check_payment(AlphaFeed, " + xlm(maxPerTx) + ") -> OK (" + ms + " ms)",
        "Today    : " + xlm(dailySpent) + " spent / " + xlm(dailyLimit) + " limit (" + xlm(dailyRem) + " remaining)",
        "Burst    : Call #" + safeCalls + " succeeds -> Call #" + overflowCall + " reaches " + xlm(projectedTotal) + " > " + xlm(dailyLimit),
        '<span class="t-err">Outcome  : Call #' + overflowCall + " reverts on-chain with Error(Contract, #6) ExceedsDailyLimit</span>",
        '<span class="t-muted">Verified by Soroban unit test: test_blocks_exceeds_daily_limit_and_resets_next_day (48h temporary TTL).</span>',
      ].join("\n");
    } catch (err) {
      const d = err.decoded || decodeError(err.message);
      term.innerHTML = '<span class="t-err">[BLOCKED · ERROR #' + escapeHtml(d.code ?? "?") + "]</span> " + escapeHtml(d.name + " — " + d.msg);
    }
  }

  async function runKillSwitchScenario() {
    const term = $("rpc-terminal");
    if (latestVaultState?.status?.paused) {
      return runScenario({
        title: "Emergency Kill-Switch Active (VaultPaused)",
        merchant: APPROVED_MERCHANT,
        amountStroops: "10000000",
      });
    }
    term.innerHTML = '<span class="t-cyan">[LIVE SOROBAN RPC]</span> Simulating unauthorized <code>set_paused(true)</code> from Agent key + checking <code>VaultPaused (#3)</code> guard...\n';
    const t0 = performance.now();
    try {
      const account = await rpc.getAccount(AGENT);
      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: "100",
        networkPassphrase: StellarSdk.Networks.TESTNET,
      })
        .addOperation(contract.call("set_paused", StellarSdk.nativeToScVal(true, { type: "bool" })))
        .setTimeout(30)
        .build();
      const sim = await rpc.simulateTransaction(tx);
      const ms = Math.round(performance.now() - t0);
      if (StellarSdk.rpc.Api.isSimulationError(sim)) {
        const d = decodeError(sim.error);
        term.innerHTML = [
          '<span class="t-err">[BLOCKED ON-CHAIN · ' + escapeHtml(d.name) + "]</span> Emergency Kill-Switch Authorization Guard",
          "Caller   : Agent (" + shortAddr(AGENT) + ") attempted set_paused(true)",
          "Latency  : " + ms + " ms",
          '<span class="t-err">Result   : ' + escapeHtml(d.msg) + "</span>",
          '<span class="t-muted">When Owner signs set_paused(true), all agent_pay() calls immediately revert with Error #3 (VaultPaused) in ~5s.</span>',
        ].join("\n");
      } else {
        const authRequired = (sim.result?.auth || []).length;
        term.innerHTML = [
          '<span class="t-warn">[OWNER AUTH REQUIRED · KILL-SWITCH GUARD]</span> Emergency Pause Enforcement',
          "Method   : OrbitGuard.set_paused(true) simulated from Agent (" + shortAddr(AGENT) + ")",
          "Latency  : " + ms + " ms | Soroban Auth Entries Required: " + authRequired + " (Owner: " + shortAddr(OWNER) + ")",
          '<span class="t-err">Blocked  : Agent key cannot satisfy owner.require_auth() — transaction rejected by Soroban host.</span>',
          '<span class="t-ok">Active   : When Owner pauses vault, every agent_pay() &amp; check_payment() reverts with Error #3 (VaultPaused).</span>',
        ].join("\n");
      }
    } catch (err) {
      term.innerHTML = '<span class="t-err">[ERROR]</span> ' + escapeHtml(err.message || String(err));
    }
  }

  // Browser-side cryptographic TX verifier (mirrors server/stellar-client.mjs for GitHub Pages)
  async function verifyTxInBrowser(txHash) {
    const clean = String(txHash || "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) {
      return { status: 402, valid: false, code: "INVALID_HASH_FORMAT", reason: "Expected 64-character hex Stellar TX hash." };
    }
    if (sessionRedeemed.has(clean)) {
      return {
        status: 409,
        valid: false,
        code: "TX_ALREADY_REDEEMED",
        reason: "TX already redeemed — replay blocked",
        firstRedeemedAtUtc: sessionRedeemed.get(clean),
      };
    }

    const txRes = await rpc.getTransaction(clean);
    if (txRes.status !== StellarSdk.rpc.Api.GetTransactionStatus.SUCCESS) {
      return { status: 402, valid: false, code: "TX_NOT_SUCCESS", reason: "Transaction status is " + txRes.status + " (expected SUCCESS)." };
    }

    // 1. Envelope check
    let invokedFn = "none";
    let invokedContract = "";
    const env = txRes.envelopeXdr;
    const innerTx = env.switch().name === "envelopeTypeTx" ? env.v1().tx() : env.v0().tx();
    for (const op of innerTx.operations()) {
      if (op.body().switch().name === "invokeHostFunction") {
        const hf = op.body().invokeHostFunctionOp().hostFunction();
        if (hf.switch().name === "hostFunctionTypeInvokeContract") {
          const ic = hf.invokeContract();
          invokedContract = StellarSdk.scValToNative(StellarSdk.xdr.ScVal.scvAddress(ic.contractAddress()));
          invokedFn = ic.functionName().toString("utf8");
        }
      }
    }
    if (invokedContract !== CONTRACT_ID || invokedFn !== "agent_pay") {
      return {
        status: 403,
        valid: false,
        code: "WRONG_CONTRACT_OR_FUNCTION",
        reason: "Transaction invoked " + invokedFn + "() on " + shortAddr(invokedContract) + ", NOT OrbitGuard.agent_pay(). Non-payment / deposit TXs are rejected.",
      };
    }

    // 2. Contract events check
    const events = [];
    for (const batch of txRes.events?.contractEventsXdr || []) {
      for (const ev of Array.isArray(batch) ? batch : [batch]) {
        const cid = ev.contractId && ev.contractId() ? StellarSdk.StrKey.encodeContract(ev.contractId()) : "";
        const body = ev.body().v0();
        const topics = body.topics().map((t) => StellarSdk.scValToNative(t));
        const data = StellarSdk.scValToNative(body.data());
        events.push({ contractId: cid, topics, data });
      }
    }

    const paidEv = events.find((e) => e.contractId === CONTRACT_ID && e.topics[0] === "agent_paid");
    if (!paidEv) {
      return { status: 403, valid: false, code: "MISSING_AGENT_PAID_EVENT", reason: "Missing 'agent_paid' event from OrbitGuard contract." };
    }
    const evMerchant = String(paidEv.data.merchant || "");
    const evAmount = BigInt(paidEv.data.amount || 0);
    const evResource = String(paidEv.data.resource || "");

    if (evMerchant !== APPROVED_MERCHANT) {
      return { status: 403, valid: false, code: "MERCHANT_MISMATCH", reason: "Merchant " + evMerchant + " does not match expected merchant." };
    }
    if (evAmount < MIN_AMOUNT_STROOPS) {
      return { status: 402, valid: false, code: "INSUFFICIENT_AMOUNT", reason: "Amount " + xlm(evAmount) + " is below required 1.00 XLM." };
    }
    if (evResource !== TARGET_RESOURCE) {
      return {
        status: 403,
        valid: false,
        code: "RESOURCE_MISMATCH",
        reason: "Payment resource '" + evResource + "' does not match required resource '" + TARGET_RESOURCE + "'.",
      };
    }

    const transferEv = events.find(
      (e) =>
        e.contractId === TOKEN_ID &&
        e.topics[0] === "transfer" &&
        e.topics[1] === CONTRACT_ID &&
        e.topics[2] === APPROVED_MERCHANT &&
        BigInt(e.data || 0) >= MIN_AMOUNT_STROOPS
    );
    if (!transferEv) {
      return { status: 403, valid: false, code: "MISSING_TOKEN_TRANSFER", reason: "Missing SEP-41 XLM SAC transfer event." };
    }

    const redeemedAt = new Date().toISOString();
    sessionRedeemed.set(clean, redeemedAt);
    await syncReplayBadge();

    return {
      status: 200,
      valid: true,
      code: "VERIFIED",
      ledger: txRes.ledger,
      receiptId: String(paidEv.data.receipt_id),
      amountXlm: (Number(evAmount) / 1e7).toFixed(4),
      resource: evResource,
      merchant: evMerchant,
      redeemedAtUtc: redeemedAt,
    };
  }

  async function handleVerifyClick() {
    const txHash = $("verify-tx-input").value.trim();
    const term = $("verify-terminal");
    term.innerHTML = '<span class="t-cyan">[CRYPTOGRAPHIC VERIFIER]</span> Decoding envelope &amp; Soroban events for <code>' + escapeHtml(txHash.slice(0, 14)) + "...</code>";

    try {
      if (localBackendAvailable) {
        const res = await fetch("/api/v1/x402/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ txHash, resource: TARGET_RESOURCE, redeem: true }),
        });
        const body = await res.json();
        await syncReplayBadge();
        if (res.status === 200) {
          const p = body.verifiedPayment;
          term.innerHTML = [
            '<span class="t-ok">[HTTP 200 UNLOCKED · CRYPTOGRAPHIC PROOF VERIFIED]</span>',
            "Contract : " + shortAddr(p.contractId) + " -> agent_pay()",
            "Events   : agent_paid (Receipt #" + p.receiptId + ") + SEP-41 XLM transfer",
            "Amount   : " + p.amountXlm + " XLM -> " + shortAddr(p.merchant),
            "Resource : " + escapeHtml(p.resource),
            '<span class="t-cyan">Anti-Replay: TX locked in persistent store. Click again to test HTTP 409!</span>',
          ].join("\n");
        } else if (res.status === 409) {
          term.innerHTML = [
            '<span class="t-warn">[HTTP 409 CONFLICT · REPLAY BLOCKED]</span>',
            "Code     : " + escapeHtml(body.code),
            "Reason   : " + escapeHtml(body.reason),
            "First Use: " + escapeHtml(body.firstRedeemedAtUtc || "recorded"),
          ].join("\n");
        } else {
          term.innerHTML = [
            '<span class="t-err">[HTTP ' + res.status + " REJECTED · " + escapeHtml(body.code || "INVALID") + "]</span>",
            "Reason   : " + escapeHtml(body.reason || body.error),
          ].join("\n");
        }
        return;
      }

      // Direct browser -> Stellar Testnet RPC mode (GitHub Pages)
      const out = await verifyTxInBrowser(txHash);
      if (out.status === 200) {
        term.innerHTML = [
          '<span class="t-ok">[HTTP 200 UNLOCKED · CRYPTOGRAPHIC PROOF VERIFIED]</span>',
          "Contract : " + shortAddr(CONTRACT_ID) + " -> agent_pay() (Ledger #" + out.ledger + ")",
          "Events   : agent_paid (Receipt #" + out.receiptId + ") + SEP-41 XLM transfer",
          "Amount   : " + out.amountXlm + " XLM -> " + shortAddr(out.merchant),
          "Resource : " + escapeHtml(out.resource),
          '<span class="t-cyan">Anti-Replay: TX redeemed in session store. Click again to test HTTP 409!</span>',
        ].join("\n");
      } else if (out.status === 409) {
        term.innerHTML = [
          '<span class="t-warn">[HTTP 409 CONFLICT · REPLAY BLOCKED]</span>',
          "Code     : " + escapeHtml(out.code),
          "Reason   : " + escapeHtml(out.reason),
          "First Use: " + escapeHtml(out.firstRedeemedAtUtc),
        ].join("\n");
      } else {
        term.innerHTML = [
          '<span class="t-err">[HTTP ' + out.status + " REJECTED · " + escapeHtml(out.code) + "]</span>",
          "Reason   : " + escapeHtml(out.reason),
        ].join("\n");
      }
    } catch (err) {
      term.innerHTML = '<span class="t-err">[VERIFIER ERROR]</span> ' + escapeHtml(err.message || String(err));
    }
  }

  async function handleMcpQuote() {
    const term = $("verify-terminal");
    term.innerHTML = '<span class="t-cyan">[MCP / x402 QUOTE]</span> Fetching live quote for <code>' + TARGET_RESOURCE + "</code>...";
    try {
      if (localBackendAvailable) {
        const res = await fetch("/api/v1/x402/quote?resource=" + encodeURIComponent(TARGET_RESOURCE));
        const q = await res.json();
        term.innerHTML = [
          '<span class="t-ok">[HTTP 200 · LIVE x402 QUOTE]</span> Endpoint: GET /api/v1/x402/quote',
          "Resource : " + escapeHtml(q.challenge.resource) + " (" + q.challenge.amountXlm + " XLM)",
          "Contract : " + shortAddr(q.challenge.contractId) + " · Ledger #" + q.latestLedger,
          "Budget   : " + q.dailyRemainingXlm + " XLM remaining today | canSettleNow: " + q.canSettleNow,
          "MCP Spec : GET /api/v1/mcp/tools (5 tools, single-use anti-replay)",
        ].join("\n");
      } else {
        const rem = latestVaultState ? xlm(latestVaultState.status.daily_remaining) : "--";
        const ledger = latestVaultState ? latestVaultState.health.latestLedger : "--";
        term.innerHTML = [
          '<span class="t-ok">[LIVE TESTNET x402 QUOTE]</span> Resource: ' + TARGET_RESOURCE,
          "Price    : 1.0000 XLM (10000000 stroops) -> " + shortAddr(APPROVED_MERCHANT),
          "Contract : " + shortAddr(CONTRACT_ID) + " · Ledger #" + ledger,
          "Budget   : " + rem + " remaining today | Protocol: x402-stellar-soroban",
          '<span class="t-muted">Run `npm run demo` locally to expose live HTTP GET /api/v1/mcp/tools &amp; POST /api/v1/mcp/call.</span>',
        ].join("\n");
      }
    } catch (err) {
      term.innerHTML = '<span class="t-err">[QUOTE ERROR]</span> ' + escapeHtml(err.message || String(err));
    }
  }

  // Wire Red-Team Scenarios
  $("sc-unapproved").addEventListener("click", () =>
    runScenario({
      title: "Unapproved Rogue Merchant Exfiltration",
      merchant: ROGUE_MERCHANT,
      amountStroops: "100000000",
    })
  );

  $("sc-pertx").addEventListener("click", () =>
    runScenario({
      title: "Single-TX Spend Cap Exceeded (10 XLM > 5 XLM/tx)",
      merchant: APPROVED_MERCHANT,
      amountStroops: "100000000",
    })
  );

  $("sc-daily").addEventListener("click", runDailyBudgetScenario);
  $("sc-killswitch").addEventListener("click", runKillSwitchScenario);

  $("sc-valid").addEventListener("click", () =>
    runScenario({
      title: "Authorized x402 Micro-Settlement (1.50 XLM)",
      merchant: APPROVED_MERCHANT,
      amountStroops: "15000000",
    })
  );

  function isStellarAccount(addr) {
    try { return StellarSdk.StrKey.isValidEd25519PublicKey(addr); } catch { return false; }
  }

  $("btn-custom-sim").addEventListener("click", () => {
    const merchant = $("sim-merchant").value.trim();
    const amt = Number($("sim-amount").value || 0);
    if (!merchant || !isStellarAccount(merchant)) {
      $("rpc-terminal").innerHTML = '<span class="t-err">[INPUT ERROR]</span> Enter a valid 56-char Stellar account address (G...).';
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      $("rpc-terminal").innerHTML = '<span class="t-err">[INPUT ERROR]</span> Enter an amount greater than 0 XLM.';
      return;
    }
    runScenario({
      title: "Custom Policy Simulation (" + amt.toFixed(2) + " XLM)",
      merchant,
      amountStroops: String(Math.round(amt * 1e7)),
    });
  });

  // Wire Verifier Presets & Button
  $("preset-valid").addEventListener("click", () => {
    $("verify-tx-input").value = "9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f";
    handleVerifyClick();
  });
  $("preset-deposit").addEventListener("click", () => {
    $("verify-tx-input").value = "7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334";
    handleVerifyClick();
  });
  $("preset-wrong-res").addEventListener("click", () => {
    $("verify-tx-input").value = "be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f";
    handleVerifyClick();
  });
  $("btn-verify-tx").addEventListener("click", handleVerifyClick);
  $("btn-mcp-quote").addEventListener("click", handleMcpQuote);

  // Copy Contract ID
  $("btn-copy-contract").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(CONTRACT_ID);
      $("btn-copy-contract").textContent = "Copied!";
      setTimeout(() => { $("btn-copy-contract").textContent = "Copy"; }, 1400);
    } catch {
      $("btn-copy-contract").textContent = "Copied";
    }
  });

  // Real Freighter / Varial Wallet Integration
  $("btn-freighter").addEventListener("click", async () => {
    const api = window.freighterApi || window.freighter;
    if (api && typeof api.requestAccess === "function") {
      try {
        const res = await api.requestAccess();
        const addr = typeof res === "string" ? res : (res && (res.address || res.publicKey));
        const net = typeof api.getNetwork === "function" ? await api.getNetwork().catch(() => null) : null;
        const netLabel = typeof net === "string" ? net : (net && net.network) || "TESTNET";
        $("btn-freighter").textContent = addr ? "Wallet: " + shortAddr(addr) : "Wallet Connected";
        $("rpc-terminal").innerHTML = [
          '<span class="t-ok">[WALLET CONNECTED · FREIGHTER / VARIAL]</span>',
          "Account  : " + escapeHtml(addr || "connected"),
          "Network  : " + escapeHtml(netLabel),
          "Role     : " + (addr === OWNER ? "Vault Owner (Kill-Switch & Policy Admin)" : addr === AGENT ? "Delegated AI Agent" : "Read-Only Observer"),
          '<span class="t-muted">Ready for Freighter Testnet transaction signing via signTransaction().</span>',
        ].join("\n");
      } catch (e) {
        $("rpc-terminal").innerHTML = '<span class="t-err">[WALLET REJECTED]</span> ' + escapeHtml(e.message || String(e));
      }
    } else {
      $("rpc-terminal").innerHTML = [
        '<span class="t-cyan">[WALLET STATUS · NO EXTENSION DETECTED]</span>',
        "Freighter / Varial browser extension is not installed in this browser.",
        "All live Testnet queries, Red-Team RPC simulations, and cryptographic x402 TX checks work directly without a wallet.",
        '<span class="t-muted">Install Freighter (freighter.app) and switch to Stellar Testnet to sign Owner/Agent transactions directly from the UI.</span>',
      ].join("\n");
    }
  });

  $("btn-refresh").addEventListener("click", syncOnChain);

  renderVerifiedTxs();
  detectLocalBackend();
  syncOnChain();
})();
