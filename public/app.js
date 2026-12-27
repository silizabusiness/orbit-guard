const $ = (id) => document.getElementById(id);
const fmtXlm = (stroops) => (Number(stroops || 0) / 1e7).toFixed(2) + " XLM";
const shortAddr = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-6) : "—");

let vaultData = null;

function logHtml(html) {
  $("lab-output").innerHTML = html;
}

async function loadVault() {
  $("net-pill").textContent = "Syncing Stellar Testnet…";
  try {
    const res = await fetch("/api/vault");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load vault");
    vaultData = data;

    $("net-pill").textContent = `● Stellar Testnet · Ledger #${data.network.latestLedger}`;
    $("contract-id").textContent = data.contractId;
    $("link-expert").href = data.explorerUrl;
    $("link-lab").href = data.labUrl;
    $("signer-mode").textContent = data.hasAgentSigner
      ? "🟢 Live Testnet Signer Active"
      : "👁 Read-Only Live Inspector";

    $("kpi-balance").textContent = fmtXlm(data.status.balance);
    $("kpi-total-spent").textContent = `Lifetime spent: ${fmtXlm(data.status.total_spent)} (${data.status.receipt_count} txs)`;
    $("kpi-per-tx").textContent = fmtXlm(data.config.policy.max_per_tx);

    const spent = Number(data.status.daily_spent);
    const limit = Number(data.config.policy.daily_limit);
    const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
    $("kpi-daily").textContent = `${fmtXlm(spent)} / ${fmtXlm(limit)}`;
    $("daily-bar").style.width = pct + "%";
    $("kpi-daily-sub").textContent = `Remaining today: ${fmtXlm(data.status.daily_remaining)} (${pct}% used)`;

    $("kpi-state").innerHTML = data.status.paused
      ? '<span class="res-err">⛔ PAUSED</span>'
      : '<span class="res-ok">✅ ACTIVE</span>';

    if (data.hasOwnerSigner) {
      $("btn-pause").style.display = "inline-block";
      $("btn-pause").textContent = data.status.paused ? "▶ Unpause Vault" : "⛔ Trigger Kill-Switch";
    }

    if (!$("sim-merchant").value && data.merchants[0]) {
      $("sim-merchant").value = data.merchants[0].merchant;
    }

    // Merchants
    $("merchants-list").innerHTML = data.merchants
      .map(
        (m) => `
      <div class="mini-item">
        <div>
          <strong>${m.label}</strong>
          <div style="font-size:0.78rem;color:#94a3b8;"><code>${shortAddr(m.merchant)}</code> · Cap: ${m.max_total_spend === "0" ? "Unlimited" : fmtXlm(m.max_total_spend)}</div>
        </div>
        <span class="${m.active ? "res-ok" : "res-err"}">${m.active ? "APPROVED" : "REVOKED"} · ${fmtXlm(m.total_spent)} (${m.tx_count} txs)</span>
      </div>`
      )
      .join("");

    // Receipts
    $("receipt-count-tag").textContent = `${data.status.receipt_count} receipts`;
    $("receipts-table").innerHTML = data.receipts.length
      ? `<table>
          <thead><tr><th>#</th><th>Resource (x402)</th><th>Amount</th><th>Merchant</th><th>UTC Time</th></tr></thead>
          <tbody>
            ${data.receipts
              .map(
                (r) => `<tr>
                  <td>#${r.id}</td>
                  <td><code>${r.resource}</code></td>
                  <td><strong>${fmtXlm(r.amount)}</strong></td>
                  <td><code>${shortAddr(r.merchant)}</code></td>
                  <td>${new Date(Number(r.timestamp) * 1000).toISOString().replace("T", " ").slice(0, 19)}Z</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>`
      : '<p class="muted">No receipts yet.</p>';

    // Verified TXs
    $("tx-list").innerHTML = data.verifiedTransactions
      .map(
        (t) => `
      <div class="tx-item">
        <span>${t.label}</span>
        <a href="${t.explorerUrl}" target="_blank" rel="noopener">${t.hash.slice(0, 14)}… ↗</a>
      </div>`
      )
      .join("");
  } catch (err) {
    $("net-pill").textContent = "⚠ RPC Error";
    logHtml(`<div class="res-err">Failed to sync Stellar Testnet: ${err.message}</div>`);
  }
}

async function runSimulate(merchant, amountStroops, title) {
  logHtml(`<div class="res-info">⏳ Simulating ${title} against Stellar Testnet RPC…</div>`);
  const res = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ merchant, amountStroops: String(amountStroops) }),
  });
  const data = await res.json();
  if (data.allowed) {
    logHtml(
      `<div class="res-ok">✅ POLICY PASSED ON-CHAIN (${title})</div>\nMerchant: ${data.merchant}\nAmount  : ${data.amountXlm} XLM\nDetails : ${data.reason}`
    );
  } else {
    logHtml(
      `<div class="res-err">🛡 BLOCKED BY SOROBAN CONTRACT (${title})</div>\nError Code: #${data.error?.code ?? "?"} (${data.error?.name})\nReason    : ${data.error?.message}\nMerchant  : ${data.merchant}\nAmount    : ${data.amountXlm} XLM`
    );
  }
}

$("btn-x402").addEventListener("click", async () => {
  $("btn-x402").disabled = true;
  logHtml('<div class="res-info">⏳ Running live 3-step x402 autonomous agent payment on Stellar Testnet…</div>');
  try {
    const res = await fetch("/api/demo/x402-run", { method: "POST" });
    const data = await res.json();
    const lines = (data.steps || []).map((s) => {
      const link = s.explorerUrl ? `\n   🔗 <a href="${s.explorerUrl}" target="_blank" style="color:#38bdf8">${s.explorerUrl}</a>` : "";
      return `<strong>Step ${s.step} [HTTP ${s.httpStatus || "TX"}]:</strong> ${s.action}\n   → ${s.summary}${link}`;
    });
    const last = data.steps?.[data.steps.length - 1]?.unlockedData;
    const payloadStr = last ? `\n\n<span class="res-ok">🔓 UNLOCKED x402 PAYLOAD:</span>\n${JSON.stringify(last, null, 2)}` : "";
    logHtml(lines.join("\n\n") + payloadStr);
    await loadVault();
  } catch (err) {
    logHtml(`<div class="res-err">Error: ${err.message}</div>`);
  } finally {
    $("btn-x402").disabled = false;
  }
});

$("btn-attack-rogue").addEventListener("click", () => {
  if (!vaultData) return;
  runSimulate(vaultData.rogueMerchant, 10_000_000, "Rogue Unapproved Merchant Attack");
});

$("btn-attack-limit").addEventListener("click", () => {
  if (!vaultData) return;
  runSimulate(vaultData.merchants[0].merchant, 100_000_000, "Prompt-Injection 10 XLM Over-Limit Drain");
});

$("btn-sim-custom").addEventListener("click", () => {
  const m = $("sim-merchant").value.trim();
  const xlm = Number($("sim-amount").value || 0);
  if (!m || xlm <= 0) return;
  runSimulate(m, Math.round(xlm * 1e7), `Custom Policy Check (${xlm} XLM)`);
});

$("btn-pause").addEventListener("click", async () => {
  if (!vaultData) return;
  const next = !vaultData.status.paused;
  logHtml(`<div class="res-info">⏳ Submitting owner set_paused(${next}) transaction to Stellar Testnet…</div>`);
  const res = await fetch("/api/owner/pause", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paused: next }),
  });
  const data = await res.json();
  if (res.ok) {
    logHtml(`<div class="res-ok">✅ Vault ${next ? "PAUSED" : "RESUMED"} on-chain!</div>\nTX: <a href="${data.tx.explorerUrl}" target="_blank" style="color:#38bdf8">${data.tx.hash}</a>`);
    await loadVault();
  } else {
    logHtml(`<div class="res-err">${data.error}</div>`);
  }
});

$("btn-freighter").addEventListener("click", async () => {
  if (window.freighterApi && typeof window.freighterApi.requestAccess === "function") {
    try {
      const res = await window.freighterApi.requestAccess();
      const addr = typeof res === "string" ? res : res?.address;
      $("btn-freighter").textContent = addr ? `Wallet: ${shortAddr(addr)}` : "Connected";
    } catch (e) {
      logHtml(`<div class="res-err">Freighter/Varial rejected: ${e.message}</div>`);
    }
  } else {
    logHtml('<div class="res-info">ℹ️ Freighter / Varial browser extension not detected. You can still run all live Stellar Testnet RPC simulations and x402 flows directly from this dashboard!</div>');
  }
});

$("btn-refresh").addEventListener("click", loadVault);
loadVault();
