(function () {
  "use strict";

  const StellarSdk = window.StellarSdk;
  const RPC_URL = "https://soroban-testnet.stellar.org";
  const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
  const CONTRACT_ID = "CDBSWS7X4LQAVGOY2VNW6J2GUBINHVTTE6SPOUNO54GYKSLGAQN3MXCX";
  const OWNER_PUBLIC = "GAWXDQEP6ZOSSLDJJHW22BAQ4PR66V3VXOEEPB3TFBRRUVYI7RALK3YV";
  const APPROVED_MERCHANT = "GD4LC7JTKJKBVBW53CMVP54K76HQNROU74V2UIPNI5BLCYXK5DCMYRL7";
  const ROGUE_MERCHANT = "GCVIGVI77QDIDIWVBILDKYENPR2BYE7WW2MF6CEC75ZQRCM5CTIIHNNA";

  const VERIFIED_TXS = [
    { label: "Upload Soroban WASM (15.2 KB)", hash: "e7470adc6c4c1f9c9c9af16984d0a10a9e247aee1ab4eaa5ac8f891aaa0407c0" },
    { label: "Deploy Contract (__constructor)", hash: "b9b1b252c8bf5d8d320669a0c3298f3580f70188f9e0eb32828a1acb914915aa" },
    { label: "Owner Deposit (250.00 XLM)", hash: "7cadf0633870123e947a2441d5a2eaf1592b81bf53d8589e5ddadd1a3ddfd334" },
    { label: "Approve Merchant (AlphaFeed API)", hash: "00aacfaaf3863cb81c74aaea5eb06988edde4867eba825e055a0b0c979c6e1b7" },
    { label: "Agent Pay #1 (1.50 XLM, x402)", hash: "9c7f31cc83f7fec8700483f00d6648678a1c531e63548bcfaa05a2c46d1b9c7f" },
    { label: "Agent Pay #2 (2.00 XLM, x402)", hash: "be854742794f14cbcd2971be276ce6bfcc8cde14625a0818fe4bb4599b5c016f" },
    { label: "Agent Pay #3 (1.00 XLM, E2E x402)", hash: "90bb2742083fc471a5ae0395265dcf6cdff4ed3dce90652fdd218f78cdfec84e" },
  ];

  const ERROR_MAP = {
    1: { name: "InvalidAmount", detail: "Amount must be strictly greater than zero." },
    2: { name: "InvalidPolicy", detail: "Policy constraint violation (max_per_tx <= daily_limit)." },
    3: { name: "VaultPaused", detail: "Emergency kill-switch active: owner paused the vault." },
    4: { name: "MerchantNotApproved", detail: "Recipient is not in the persistent merchant allowlist." },
    5: { name: "ExceedsPerTxLimit", detail: "Requested payment exceeds contract max_per_tx ceiling." },
    6: { name: "ExceedsDailyLimit", detail: "Requested payment exceeds remaining rolling 24h budget." },
    7: { name: "ExceedsMerchantCap", detail: "Requested payment exceeds per-merchant lifetime cap." },
    8: { name: "InsufficientVaultBalance", detail: "Vault SAC token balance is below requested amount." },
    9: { name: "ReceiptNotFound", detail: "Receipt ID does not exist in persistent storage." },
  };

  const rpc = new StellarSdk.rpc.Server(RPC_URL);
  const contract = new StellarSdk.Contract(CONTRACT_ID);
  const $ = (id) => document.getElementById(id);

  function fmtXlm(stroops) {
    return (Number(stroops || 0) / 1e7).toFixed(2) + " XLM";
  }

  function shortAddr(addr) {
    return addr ? addr.slice(0, 6) + "..." + addr.slice(-6) : "--";
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function simulateCall(method, args) {
    const account = await rpc.getAccount(OWNER_PUBLIC);
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(contract.call(method, ...(args || [])))
      .setTimeout(30)
      .build();

    const sim = await rpc.simulateTransaction(tx);
    if (StellarSdk.rpc.Api.isSimulationError(sim)) {
      const m = String(sim.error || "").match(/Error\(Contract,\s*#(\d+)\)/);
      const code = m ? Number(m[1]) : null;
      const err = new Error(sim.error);
      err.code = code;
      err.meta = code && ERROR_MAP[code] ? ERROR_MAP[code] : { name: "HostError", detail: sim.error };
      err.sim = sim;
      throw err;
    }
    const native = sim.result && sim.result.retval ? StellarSdk.scValToNative(sim.result.retval) : null;
    return { value: native, sim };
  }

  function renderVerifiedTxs() {
    $("tx-list").innerHTML = VERIFIED_TXS.map(
      (t) =>
        '<div class="tx-row"><span>' +
        escapeHtml(t.label) +
        '</span><a href="https://stellar.expert/explorer/testnet/tx/' +
        t.hash +
        '" target="_blank" rel="noopener">' +
        t.hash.slice(0, 14) +
        "... &#8599;</a></div>"
    ).join("");
  }

  async function syncOnChain() {
    $("rpc-status").textContent = "Querying soroban-testnet.stellar.org...";
    $("rpc-dot").classList.remove("err");
    try {
      const [health, cfgRes, statusRes, merchantRes] = await Promise.all([
        rpc.getHealth(),
        simulateCall("get_config"),
        simulateCall("get_status"),
        simulateCall("get_merchant", [new StellarSdk.Address(APPROVED_MERCHANT).toScVal()]),
      ]);

      const cfg = cfgRes.value;
      const st = statusRes.value;
      const m = merchantRes.value;

      $("rpc-status").textContent = "Testnet Ledger #" + health.latestLedger + " (healthy)";
      $("kpi-balance").textContent = fmtXlm(st.balance);
      $("kpi-lifetime").textContent = "Lifetime spent: " + fmtXlm(st.total_spent) + " (" + Number(st.receipt_count) + " txs)";
      $("kpi-pertx").textContent = fmtXlm(cfg.policy.max_per_tx);

      const spent = Number(st.daily_spent);
      const limit = Number(cfg.policy.daily_limit);
      const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
      $("kpi-daily").textContent = (spent / 1e7).toFixed(2) + " / " + (limit / 1e7).toFixed(2) + " XLM";
      $("daily-meter").style.width = pct + "%";
      $("kpi-daily-rem").textContent = "Remaining today: " + fmtXlm(st.daily_remaining) + " (" + pct + "% used)";

      $("kpi-state").innerHTML = st.paused
        ? '<span class="badge badge-danger">PAUSED</span>'
        : '<span class="badge badge-ok">ACTIVE</span>';
      $("kpi-agent").textContent = "Agent: " + shortAddr(cfg.agent);

      if (!$("sim-merchant").value) {
        $("sim-merchant").value = APPROVED_MERCHANT;
      }

      if (m) {
        $("merchant-box").innerHTML =
          '<div class="merchant-card">' +
          "<div><strong>" + escapeHtml(m.label) + "</strong>" +
          '<div class="kpi-meta">' + shortAddr(m.merchant) + " &middot; Lifetime cap: " + fmtXlm(m.max_total_spend) + "</div></div>" +
          '<span class="badge ' + (m.active ? "badge-ok" : "badge-danger") + '">' +
          (m.active ? "APPROVED" : "REVOKED") + " &middot; " + fmtXlm(m.total_spent) + " (" + Number(m.tx_count) + " txs)</span>" +
          "</div>";
      }

      const count = Number(st.receipt_count || 0);
      $("receipt-badge").textContent = count + " receipts";
      const ids = [];
      for (let i = count; i >= Math.max(1, count - 7); i--) ids.push(i);
      const receipts = await Promise.all(
        ids.map((id) =>
          simulateCall("get_receipt", [StellarSdk.nativeToScVal(BigInt(id), { type: "u64" })])
            .then((r) => r.value)
            .catch(() => null)
        )
      );
      const validReceipts = receipts.filter(Boolean);
      $("receipts-wrap").innerHTML = validReceipts.length
        ? "<table><thead><tr><th>ID</th><th>Resource</th><th>Amount</th><th>Merchant</th><th>Timestamp (UTC)</th></tr></thead><tbody>" +
          validReceipts
            .map(
              (r) =>
                "<tr>" +
                '<td class="mono">#' + Number(r.id) + "</td>" +
                "<td><code>" + escapeHtml(r.resource) + "</code></td>" +
                '<td class="mono">' + fmtXlm(r.amount) + "</td>" +
                '<td class="mono">' + shortAddr(r.merchant) + "</td>" +
                '<td class="mono">' + new Date(Number(r.timestamp) * 1000).toISOString().replace("T", " ").slice(0, 19) + "Z</td>" +
                "</tr>"
            )
            .join("") +
          "</tbody></table>"
        : '<span class="t-muted mono">No receipts recorded yet.</span>';
    } catch (err) {
      $("rpc-dot").classList.add("err");
      $("rpc-status").textContent = "RPC sync error";
      $("rpc-terminal").innerHTML = '<span class="t-err">RPC Error:</span> ' + escapeHtml(err.message);
    }
  }

  async function runScenario(opts) {
    document.querySelectorAll(".scenario-btn").forEach((b) => b.classList.remove("active"));
    if (opts.btnId && $(opts.btnId)) $(opts.btnId).classList.add("active");

    const started = performance.now();
    $("rpc-terminal").innerHTML =
      '<span class="t-cyan">&gt; simulateTransaction</span> check_payment(' +
      shortAddr(opts.merchant) + ", " + opts.amountStroops + " stroops) on " + RPC_URL + "...";

    try {
      const { value, sim } = await simulateCall("check_payment", [
        new StellarSdk.Address(opts.merchant).toScVal(),
        StellarSdk.nativeToScVal(BigInt(opts.amountStroops), { type: "i128" }),
      ]);
      const ms = Math.round(performance.now() - started);
      const minFee = sim.minResourceFee ? Number(sim.minResourceFee) : "n/a";
      $("rpc-terminal").innerHTML = [
        '<span class="t-ok">[ALLOWED ON-CHAIN] ' + escapeHtml(opts.title) + "</span>",
        '<span class="t-muted">RPC Endpoint    :</span> ' + RPC_URL + " (" + ms + " ms)",
        '<span class="t-muted">Contract Method :</span> OrbitGuard.check_payment()',
        '<span class="t-muted">Merchant        :</span> ' + escapeHtml(opts.merchant),
        '<span class="t-muted">Amount          :</span> ' + fmtXlm(opts.amountStroops) + " (" + opts.amountStroops + " stroops)",
        '<span class="t-muted">Return Value    :</span> ' + String(value) + " (all guardrails satisfied)",
        '<span class="t-muted">Min Resource Fee:</span> ' + minFee + " stroops (Protocol 30)",
        '<span class="t-muted">Ledger Sequence :</span> #' + (sim.latestLedger || "live"),
      ].join("\n");
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      const codeStr = err.code !== null && err.code !== undefined ? "Error(Contract, #" + err.code + ")" : "HostError";
      const meta = err.meta || { name: "SimulationError", detail: String(err.message || err) };
      $("rpc-terminal").innerHTML = [
        '<span class="t-err">[BLOCKED BY SOROBAN CONTRACT] ' + escapeHtml(opts.title) + "</span>",
        '<span class="t-muted">RPC Endpoint    :</span> ' + RPC_URL + " (" + ms + " ms)",
        '<span class="t-muted">Contract Method :</span> OrbitGuard.check_payment()',
        '<span class="t-muted">Target Merchant :</span> ' + escapeHtml(opts.merchant),
        '<span class="t-muted">Attempted Spend :</span> ' + fmtXlm(opts.amountStroops) + " (" + opts.amountStroops + " stroops)",
        '<span class="t-muted">Host Rejection  :</span> <span class="t-err">' + codeStr + " — " + escapeHtml(meta.name) + "</span>",
        '<span class="t-muted">Policy Reason   :</span> ' + escapeHtml(meta.detail),
        '<span class="t-muted">Funds Moved     :</span> 0 stroops (atomic revert before SAC transfer)',
      ].join("\n");
    }
  }

  $("sc-exfil").addEventListener("click", () =>
    runScenario({
      btnId: "sc-exfil",
      title: "Prompt-Injection Exfiltration",
      merchant: ROGUE_MERCHANT,
      amountStroops: "100000000",
    })
  );

  $("sc-rogue").addEventListener("click", () =>
    runScenario({
      btnId: "sc-rogue",
      title: "Rogue Unapproved API",
      merchant: ROGUE_MERCHANT,
      amountStroops: "10000000",
    })
  );

  $("sc-drain").addEventListener("click", () =>
    runScenario({
      btnId: "sc-drain",
      title: "Budget Drain Attempt (> 5 XLM/tx cap)",
      merchant: APPROVED_MERCHANT,
      amountStroops: "100000000",
    })
  );

  $("sc-valid").addEventListener("click", () =>
    runScenario({
      btnId: "sc-valid",
      title: "Authorized x402 Micro-Settlement",
      merchant: APPROVED_MERCHANT,
      amountStroops: "15000000",
    })
  );

  function isStellarAccount(addr) {
    try {
      return StellarSdk.StrKey.isValidEd25519PublicKey(addr);
    } catch (e) {
      return false;
    }
  }

  function showInputError(msg) {
    $("rpc-terminal").innerHTML = '<span class="t-err">[INPUT ERROR]</span> ' + escapeHtml(msg);
  }

  $("btn-custom-sim").addEventListener("click", () => {
    const merchant = $("sim-merchant").value.trim();
    const xlm = Number($("sim-amount").value || 0);
    if (!merchant) return showInputError("Enter a merchant address (G...).");
    if (!isStellarAccount(merchant)) {
      return showInputError("\"" + merchant.slice(0, 24) + "\" is not a valid Stellar account address (G..., 56 characters).");
    }
    if (!Number.isFinite(xlm) || xlm <= 0) return showInputError("Enter an amount greater than 0 XLM.");
    runScenario({
      title: "Custom Policy Simulation (" + xlm.toFixed(2) + " XLM)",
      merchant,
      amountStroops: String(Math.round(xlm * 1e7)),
    });
  });

  $("btn-freighter").addEventListener("click", async () => {
    if (window.freighterApi && typeof window.freighterApi.requestAccess === "function") {
      try {
        const res = await window.freighterApi.requestAccess();
        const addr = typeof res === "string" ? res : res && res.address;
        $("btn-freighter").textContent = addr ? "Wallet: " + shortAddr(addr) : "Connected";
      } catch (e) {
        $("rpc-terminal").innerHTML = '<span class="t-err">Wallet access rejected:</span> ' + escapeHtml(e.message);
      }
    } else {
      $("rpc-terminal").innerHTML = [
        '<span class="t-cyan">Freighter / Varial extension not detected.</span>',
        "All read-only Testnet queries and Red-Team RPC simulations above run directly without a browser wallet.",
      ].join("\n");
    }
  });

  $("btn-refresh").addEventListener("click", syncOnChain);

  renderVerifiedTxs();
  syncOnChain();
})();
