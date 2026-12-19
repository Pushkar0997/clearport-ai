// ClearPort AI — Modular Multi-View Maritime Compliance OS (Zero Build Step)

const HISTORY_STORAGE_KEY = "clearport_audit_history_v1";

const ROUTE_TITLES = {
  "/": "Port Overview",
  "/workbench": "Pre-Audit Workbench",
  "/documents": "Document Vault",
  "/rules": "Rule Engine & Sandbox",
  "/api-console": "API & Architecture",
};

const SAMPLE_FILES = [
  { key: "01_Letter_of_Credit.pdf", short: "01", label: "Letter of Credit (MT700)", role: "Deutsche Bank AG" },
  { key: "02_Commercial_Invoice.pdf", short: "02", label: "Commercial Invoice", role: "SPC/EXP/2026-27/0419" },
  { key: "03_Packing_List.pdf", short: "03", label: "Export Packing List", role: "30 Wooden Crates" },
  { key: "04_Bill_of_Lading.pdf", short: "04", label: "Ocean Bill of Lading", role: "Maersk Line 3/3" },
];

const state = {
  route: normalizeRoute(window.location.pathname),
  health: { status: "loading", model: "gemini-4-hydrogen", gemini_configured: false },
  packetMeta: null,
  report: null,
  rulesCatalog: [],
  simulatedResolvedIds: new Set(),
  selectedFiles: [],
  workbenchTab: "redlines", // redlines | pdf | matrix | proofs | email | json
  activePdfFile: "04_Bill_of_Lading.pdf",
  vaultPdfFile: "01_Letter_of_Credit.pdf",
  ruleFilterStatus: "ALL", // ALL | FAIL | PASS | SKIPPED
  ruleFilterCategory: "ALL",
  sandboxReport: null,
  sandboxDraft: null,
  apiConsoleResult: null,
  apiSnippetLang: "curl", // curl | powershell | python
  history: loadHistory(),
  isBusy: false,
  errorMsg: null,
  abortController: null,
};

function normalizeRoute(path) {
  const clean = (path || "/").replace(/\/+$/, "") || "/";
  return Object.hasOwn(ROUTE_TITLES, clean) ? clean : "/";
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtMoney(amount, currency = "USD") {
  const num = Number(amount || 0);
  return `${currency}\u00A0${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function announce(msg) {
  const el = document.getElementById("global-status");
  if (el) el.textContent = msg;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function pushHistory(label, report) {
  const entry = {
    id: `${Date.now()}`,
    label,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    status: report.status,
    discrepancy_count: report.discrepancy_count,
    risk_score: report.risk_score,
    exposure_usd: Number(report.financial_exposure?.total_direct_exposure_usd || 0),
    extraction_mode: report.extraction_mode,
  };
  state.history = [entry, ...state.history.filter((h) => h.label !== label)].slice(0, 6);
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(state.history));
  } catch {
    // Ignore storage quota restrictions cleanly.
  }
}

// ---------------------------------------------------------------------------
// Derived Compliance & Simulation State
// ---------------------------------------------------------------------------
function getEffectiveMetrics() {
  const r = state.report;
  if (!r) return null;
  const resolved = state.simulatedResolvedIds;
  const active = r.discrepancies.filter((d) => !resolved.has(d.id));
  const isSimulating = resolved.size > 0;
  const breakdown = { CRITICAL: 0, HIGH: 0, MEDIUM: 0 };
  const weights = { CRITICAL: 35, HIGH: 18, MEDIUM: 8 };
  let rawRisk = 0;

  for (const d of active) {
    breakdown[d.severity] = (breakdown[d.severity] || 0) + 1;
    rawRisk += weights[d.severity] || 0;
  }
  const riskScore = Math.min(100, rawRisk);
  let status = "CLEAR";
  let delayRisk = "LOW RISK — Ready for clean UCP 600 bank presentation & ICEGATE filing";
  if (breakdown.CRITICAL > 0 || breakdown.HIGH >= 3) {
    status = "REJECT_RISK";
    delayRisk = "HIGH REJECTION RISK (7–14 business days delay + demurrage & SWIFT MT707 charges)";
  } else if (breakdown.HIGH > 0 || breakdown.MEDIUM > 0) {
    status = "WARNING";
    delayRisk = "MODERATE SCRUTINY RISK (2–5 business days bank query / ICEGATE hold)";
  }

  const rodtepItem = active.find((d) => d.id === "IND-002");
  const rodtepRisk = rodtepItem ? Number(rodtepItem.estimated_cost_impact_usd || 0) : 0;
  const bankFeeCount = active.filter((d) => d.id !== "IND-002" && Number(d.estimated_cost_impact_usd || 0) > 0).length;
  const bankFee = bankFeeCount > 0 ? 150 + 75 * Math.max(0, bankFeeCount - 1) : 0;
  const totalExposure = bankFee + rodtepRisk;

  let emailDraft = r.amendment_email_draft;
  if (isSimulating) {
    const lcNo = r.extracted_bundle?.letter_of_credit?.lc_number || "N/A";
    const invNo = r.extracted_bundle?.commercial_invoice?.invoice_number || "N/A";
    if (active.length === 0) {
      emailDraft =
        `[SIMULATION PREVIEW — ALL ${r.discrepancy_count} ISSUES RESOLVED]\n\n` +
        `Subject: READY FOR BANK PRESENTATION — LC ${lcNo} / Invoice ${invNo}\n\n` +
        `All previously flagged UCP 600 / ISBP 821 / ICEGATE discrepancies are resolved in this preview.\n` +
        `Upload the corrected PDFs to execute a fresh verified pre-audit before bank courier dispatch.`;
    } else {
      const lines = active.map(
        (d, i) =>
          `${i + 1}. [${d.severity}] ${d.title} (${d.rule_ref})\n` +
          `   • Owner   : ${d.action_owner}\n` +
          `   • Expected: ${d.expected_value}\n` +
          `   • Found   : ${d.found_value}\n` +
          `   • Action  : ${d.recommended_fix}`
      );
      emailDraft =
        `[SIMULATION PREVIEW — ${resolved.size} OF ${r.discrepancy_count} ISSUE(S) RESOLVED]\n\n` +
        `Subject: REMAINING CORRECTIONS — LC ${lcNo} / Invoice ${invNo}\n\n` +
        lines.join("\n\n");
    }
  }

  return {
    active,
    isSimulating,
    breakdown,
    riskScore,
    status,
    delayRisk,
    bankFee,
    rodtepRisk,
    totalExposure,
    emailDraft,
  };
}

// ---------------------------------------------------------------------------
// Backend API Actions
// ---------------------------------------------------------------------------
async function fetchHealth() {
  try {
    const res = await fetch("/health");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.health = await res.json();
  } catch {
    state.health = { status: "error", model: "unreachable", gemini_configured: false };
  }
  syncChrome();
}

async function fetchRulesCatalog() {
  try {
    const res = await fetch("/api/rules");
    if (!res.ok) return;
    const data = await res.json();
    state.rulesCatalog = data.rules || [];
    syncChrome();
    if (state.route === "/rules") render();
  } catch {
    // Non-fatal fallback: rules remain visible from report evaluations.
  }
}

async function loadSamplePacket(scenario = "trapped", { liveGemini = false, navigateTo = null } = {}) {
  if (state.abortController) state.abortController.abort();
  state.abortController = new AbortController();
  state.isBusy = true;
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  if (navigateTo) setRoute(navigateTo, { skipRender: true });
  render();
  announce(`Loading ${scenario} export packet`);

  try {
    const url = `/api/sample-packet?scenario=${encodeURIComponent(scenario)}${liveGemini ? "&live_gemini=true" : ""}`;
    const res = await fetch(url, { signal: state.abortController.signal });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Server returned HTTP ${res.status}`);
    }
    const payload = await res.json();
    state.packetMeta = payload.packet_metadata;
    state.report = payload.audit_report;
    state.sandboxDraft = initSandboxDraft(payload.audit_report.extracted_bundle);
    state.sandboxReport = payload.audit_report;
    pushHistory(
      scenario === "clean" ? "Pune Clean Reference" : liveGemini ? "Pune Live Gemini 4" : "Pune 4-Trap Sample",
      payload.audit_report
    );
    announce(`Audit complete: ${payload.audit_report.discrepancy_count} discrepancies found`);
  } catch (err) {
    if (err.name !== "AbortError") {
      state.errorMsg = err.message || "Failed to load export packet.";
    }
  } finally {
    state.isBusy = false;
    syncChrome();
    render();
  }
}

async function runUploadedAudit() {
  if (!state.selectedFiles.length) return;
  if (state.abortController) state.abortController.abort();
  state.abortController = new AbortController();
  state.isBusy = true;
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  render();

  const formData = new FormData();
  for (const file of state.selectedFiles) {
    formData.append("files", file, file.name);
  }

  try {
    const res = await fetch("/api/audit", {
      method: "POST",
      body: formData,
      signal: state.abortController.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Upload audit failed (HTTP ${res.status})`);
    }
    const report = await res.json();
    state.report = report;
    state.packetMeta = {
      scenario: "uploaded",
      exporter: report.extracted_bundle?.letter_of_credit?.beneficiary || "Uploaded Bundle",
      importer: report.extracted_bundle?.letter_of_credit?.applicant || "Consignee",
      issuing_bank: report.extracted_bundle?.letter_of_credit?.issuing_bank || "Issuing Bank",
      corridor: `${report.extracted_bundle?.letter_of_credit?.port_of_loading || "POL"} → ${report.extracted_bundle?.letter_of_credit?.port_of_discharge || "POD"}`,
      files: state.selectedFiles.map((f) => f.name),
      download_urls: {},
      description: "Custom multi-PDF upload audited via Layer 1 Gemini 4 + Layer 2 deterministic engine.",
      document_digests: [],
    };
    state.sandboxDraft = initSandboxDraft(report.extracted_bundle);
    state.sandboxReport = report;
    pushHistory(`Upload (${state.selectedFiles.length} PDFs)`, report);
    announce(`Custom upload audited: ${report.discrepancy_count} issues`);
  } catch (err) {
    if (err.name !== "AbortError") {
      state.errorMsg = err.message || "Failed to audit uploaded PDFs.";
    }
  } finally {
    state.isBusy = false;
    syncChrome();
    render();
  }
}

function initSandboxDraft(bundle) {
  const lc = bundle?.letter_of_credit;
  const inv = bundle?.commercial_invoice;
  const pl = bundle?.packing_list;
  const bl = bundle?.bill_of_lading;
  return {
    baseBundle: JSON.parse(JSON.stringify(bundle || {})),
    lc_latest_shipment: lc?.latest_shipment_date || "2026-12-10",
    bl_shipped_date: bl?.shipped_on_board_date || "2026-12-12",
    invoice_amount: Number(inv?.total_amount ?? 142500),
    lc_tolerance_pct: Number(lc?.tolerance_pct ?? 5),
    bl_gross_weight: Number(bl?.gross_weight_kg ?? 4680),
    pl_gross_weight: Number(pl?.gross_weight_kg ?? 4820),
    inv_goods: inv?.goods_description || "",
    inv_hs: inv?.hs_code || "8483.10.91",
    inv_incoterm: inv?.incoterm || "CIF Rotterdam",
    bl_freight: bl?.freight_terms || "FREIGHT PREPAID",
    bl_clean: bl ? Boolean(bl.clean_on_board) : true,
    rodtep_present: inv ? Boolean(inv.rodtep_declaration_present) : false,
    audit_date: "2026-12-18",
  };
}

async function runSandboxVerify() {
  const d = state.sandboxDraft;
  if (!d) return;
  const mutated = JSON.parse(JSON.stringify(d.baseBundle));
  if (mutated.letter_of_credit) {
    mutated.letter_of_credit.latest_shipment_date = d.lc_latest_shipment;
    mutated.letter_of_credit.tolerance_pct = Number(d.lc_tolerance_pct);
  }
  if (mutated.commercial_invoice) {
    mutated.commercial_invoice.total_amount = Number(d.invoice_amount);
    mutated.commercial_invoice.goods_description = d.inv_goods;
    mutated.commercial_invoice.hs_code = d.inv_hs;
    mutated.commercial_invoice.incoterm = d.inv_incoterm;
    mutated.commercial_invoice.rodtep_declaration_present = Boolean(d.rodtep_present);
  }
  if (mutated.packing_list) {
    mutated.packing_list.gross_weight_kg = Number(d.pl_gross_weight);
  }
  if (mutated.bill_of_lading) {
    mutated.bill_of_lading.shipped_on_board_date = d.bl_shipped_date;
    mutated.bill_of_lading.gross_weight_kg = Number(d.bl_gross_weight);
    mutated.bill_of_lading.freight_terms = d.bl_freight;
    mutated.bill_of_lading.clean_on_board = Boolean(d.bl_clean);
  }

  try {
    const res = await fetch(`/api/verify-bundle?audit_date=${encodeURIComponent(d.audit_date)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mutated),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    state.sandboxReport = await res.json();
    state.errorMsg = null;
    render();
    announce(`Sandbox verified: ${state.sandboxReport.status}`);
  } catch (err) {
    state.errorMsg = `Sandbox verification error: ${err.message}`;
    render();
  }
}

async function runApiConsoleCall(endpointKey) {
  const t0 = performance.now();
  try {
    let res;
    if (endpointKey === "health") {
      res = await fetch("/health");
    } else if (endpointKey === "rules") {
      res = await fetch("/api/rules");
    } else if (endpointKey === "sample_trapped") {
      res = await fetch("/api/sample-packet?scenario=trapped");
    } else if (endpointKey === "sample_clean") {
      res = await fetch("/api/sample-packet?scenario=clean");
    } else if (endpointKey === "verify_bundle") {
      const body = state.report?.extracted_bundle || {};
      res = await fetch("/api/verify-bundle?audit_date=2026-12-18", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }
    const ms = Math.max(1, Math.round(performance.now() - t0));
    const json = await res.json();
    state.apiConsoleResult = { endpointKey, status: res.status, ms, json };
  } catch (err) {
    state.apiConsoleResult = { endpointKey, status: 0, ms: 0, json: { error: err.message } };
  }
  render();
}

// ---------------------------------------------------------------------------
// Persistent Chrome Sync (Rail, Topbar, Health Pill)
// ---------------------------------------------------------------------------
function syncChrome() {
  document.querySelectorAll("[data-nav]").forEach((el) => {
    const target = el.getAttribute("data-nav");
    if (target === state.route) {
      el.setAttribute("aria-current", "page");
    } else {
      el.removeAttribute("aria-current");
    }
  });

  const titleEl = document.getElementById("topbar-view-title");
  if (titleEl) titleEl.textContent = ROUTE_TITLES[state.route] || "ClearPort AI";

  const dot = document.getElementById("rail-health-dot");
  const txt = document.getElementById("rail-health-text");
  if (dot && txt) {
    if (state.health.status === "ok" && state.health.gemini_configured) {
      dot.className = "w-2 h-2 rounded-full bg-emerald-400 shrink-0";
      txt.textContent = `Live: ${state.health.model}`;
    } else if (state.health.status === "ok") {
      dot.className = "w-2 h-2 rounded-full bg-amber-400 shrink-0";
      txt.textContent = `Fixture · ${state.health.model}`;
    } else {
      dot.className = "w-2 h-2 rounded-full bg-red-400 shrink-0";
      txt.textContent = "Backend unreachable";
    }
  }

  const eff = getEffectiveMetrics();
  const issueBadge = document.getElementById("rail-badge-issues");
  const ruleBadge = document.getElementById("rail-badge-rules");
  const railStatus = document.getElementById("rail-status-pill");
  const railName = document.getElementById("rail-packet-name");
  const railMeta = document.getElementById("rail-packet-meta");
  const modePill = document.getElementById("topbar-mode-pill");

  if (ruleBadge && state.rulesCatalog.length) {
    ruleBadge.textContent = String(state.rulesCatalog.length);
  }
  if (eff && state.report) {
    if (issueBadge) {
      issueBadge.textContent = String(eff.active.length);
      issueBadge.className =
        eff.active.length === 0
          ? "font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-600 text-white tabular-nums"
          : eff.status === "WARNING"
          ? "font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-600 text-white tabular-nums"
          : "font-mono text-[10px] px-1.5 py-0.5 rounded bg-red-600 text-white tabular-nums";
    }
    if (railStatus) {
      railStatus.textContent = eff.status === "CLEAR" ? "CLEAR" : eff.status === "WARNING" ? "WARN" : "HOLD";
      railStatus.className =
        eff.status === "CLEAR"
          ? "px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-semibold"
          : eff.status === "WARNING"
          ? "px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 font-semibold"
          : "px-1.5 py-0.5 rounded bg-red-500/20 text-red-200 font-semibold";
    }
    if (railName) {
      const scen = state.packetMeta?.scenario;
      railName.textContent =
        scen === "clean" ? "Pune Clean Reference" : scen === "uploaded" ? "Custom PDF Upload" : "Pune 4-Trap Sample";
    }
    if (railMeta) {
      const lc = state.report.extracted_bundle?.letter_of_credit;
      railMeta.textContent = lc ? `INNSA → NLRTM · ${fmtMoney(lc.max_amount, lc.currency)}` : "Incomplete packet";
    }
    if (modePill) {
      if (state.report.extraction_mode === "gemini_live") {
        modePill.textContent = `LIVE · ${state.report.model_used}`;
        modePill.className = "hidden md:inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-900";
      } else {
        modePill.textContent = eff.isSimulating ? "SIMULATION PREVIEW" : "SAMPLE FIXTURE";
        modePill.className = "hidden md:inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded border border-amber-300 bg-brass-soft text-brass-text";
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Router (History API + fast View Transitions)
// ---------------------------------------------------------------------------
function setRoute(path, { replace = false, skipRender = false } = {}) {
  const next = normalizeRoute(path);
  state.route = next;
  if (window.location.pathname !== next) {
    window.history[replace ? "replaceState" : "pushState"]({}, "", next);
  }
  const mobileDialog = document.getElementById("mobile-nav-dialog");
  if (mobileDialog && mobileDialog.open) mobileDialog.close();
  syncChrome();
  if (!skipRender) {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (document.startViewTransition && !prefersReduced) {
      document.startViewTransition(() => {
        render();
        window.scrollTo({ top: 0 });
      });
    } else {
      render();
      window.scrollTo({ top: 0 });
    }
  }
}

// ---------------------------------------------------------------------------
// Shared Visual Components (Sea Corridor SVG & Risk Arc)
// ---------------------------------------------------------------------------
function renderCorridorSvgHtml(eff) {
  const st = eff?.status || "REJECT_RISK";
  const color = st === "CLEAR" ? "#10B981" : st === "WARNING" ? "#F59E0B" : "#EF4444";
  const dash = st === "CLEAR" ? "0" : st === "WARNING" ? "125" : "245";
  const tx = st === "CLEAR" ? "translate(382px, 48px)" : st === "WARNING" ? "translate(282px, 68px)" : "translate(152px, 38px)";
  return `
    <svg viewBox="0 0 420 110" class="w-full h-auto block" role="img" aria-label="Maritime shipping corridor from Chakan MIDC Pune through Nhava Sheva INNSA to Rotterdam NLRTM">
      <line x1="0" y1="56" x2="420" y2="56" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4" />
      <line x1="152" y1="12" x2="152" y2="96" stroke="rgba(255,255,255,0.06)" />
      <line x1="282" y1="12" x2="282" y2="96" stroke="rgba(255,255,255,0.06)" />
      <path d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2.5" stroke-dasharray="5 5" />
      <path class="corridor-route-fill" d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="372" stroke-dashoffset="${dash}" />
      <circle cx="38" cy="56" r="5" fill="#0F294A" stroke="#F59E0B" stroke-width="2" />
      <text x="38" y="80" text-anchor="middle" fill="#E2E8F0" font-family="JetBrains Mono, monospace" font-size="9" font-weight="600">CHAKAN</text>
      <text x="38" y="92" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono, monospace" font-size="8">Factory</text>
      <circle cx="152" cy="38" r="6" fill="#0F294A" stroke="${color}" stroke-width="2.2" />
      <text x="152" y="20" text-anchor="middle" fill="#FDE68A" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">INNSA</text>
      <text x="152" y="57" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="8">Nhava Sheva</text>
      <circle cx="282" cy="68" r="4.5" fill="#0F294A" stroke="#94A3B8" stroke-width="1.8" />
      <text x="282" y="88" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="8.5">SUEZ</text>
      <circle cx="382" cy="48" r="6" fill="#0F294A" stroke="${st === "CLEAR" ? "#10B981" : "#94A3B8"}" stroke-width="2" />
      <text x="382" y="29" text-anchor="middle" fill="#E2E8F0" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">NLRTM</text>
      <text x="382" y="69" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono, monospace" font-size="8">Rotterdam</text>
      <g class="vessel-marker" style="transform: ${tx}">
        <polygon points="-9,-3 9,-3 6,4 -7,4" fill="${color}" />
        <rect x="-5" y="-8" width="7" height="5" rx="1" fill="#FFFFFF" />
        <rect x="-1" y="-11" width="2" height="3" fill="#CBD5E1" />
      </g>
    </svg>`;
}

function renderRiskGaugeHtml(riskScore, status) {
  const c = 201.06;
  const offset = c - (riskScore / 100) * c;
  const stroke = status === "CLEAR" ? "#15803D" : status === "WARNING" ? "#B45309" : "#B91C1C";
  return `
    <div class="relative w-20 h-20 flex items-center justify-center shrink-0">
      <svg class="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
        <circle cx="40" cy="40" r="32" fill="none" stroke="#E2E8F0" stroke-width="7"></circle>
        <circle class="gauge-arc" cx="40" cy="40" r="32" fill="none" stroke="${stroke}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
      </svg>
      <div class="absolute inset-0 flex flex-col items-center justify-center">
        <span class="font-mono font-bold text-lg text-navy tabular-nums leading-none">${riskScore}</span>
        <span class="text-[11px] font-mono font-semibold text-slate-700 mt-0.5">RISK</span>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 1: / (Port Overview — Full-Bleed Maritime Editorial + Product Entry)
// ---------------------------------------------------------------------------
function viewOverview() {
  const eff = getEffectiveMetrics();
  const stampText = eff
    ? eff.status === "CLEAR"
      ? eff.isSimulating ? "CLEARED (PREVIEW)" : "CLEARED FOR SAILING"
      : eff.status === "WARNING"
      ? `REVIEW · ${eff.active.length} ISSUE(S)`
      : `PORT HOLD · ${eff.active.length} TRAPS`
    : "LOADING PACKET";
  const stampCls =
    eff?.status === "CLEAR"
      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
      : eff?.status === "WARNING"
      ? "border-amber-300/50 bg-amber-500/20 text-amber-200"
      : "border-red-400/50 bg-red-500/20 text-red-200";
  const passedCount = state.report?.rules_passed ?? "—";
  const checkedCount = state.report?.rules_checked ?? "—";

  return `
    <!-- Section 1: Real Blue-Hour Container Terminal Hero -->
    <section class="photo-hero-port text-white border-b-2 border-brass relative overflow-hidden">
      <div class="blueprint-grid-overlay absolute inset-0" aria-hidden="true"></div>
      <div class="relative max-w-7xl mx-auto px-4 sm:px-8 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div class="lg:col-span-7 space-y-5">
          <div class="inline-flex flex-wrap items-center gap-2 text-[11px] font-mono text-amber-200 bg-harbor/80 border border-amber-400/35 rounded px-2.5 py-1">
            <span>INNSA 18°56'N</span>
            <span aria-hidden="true">→</span>
            <span>NLRTM 51°55'N</span>
            <span class="text-slate-400">|</span>
            <span class="text-slate-200">UCP 600 · ISBP 821 · ICEGATE</span>
          </div>

          <h1 class="display-h1 font-display font-extrabold text-4xl sm:text-5xl leading-[1.05] text-white max-w-2xl">
            Stop LC rejections
            <span class="font-serifaccent italic font-semibold text-amber-300 block sm:inline">before cargo leaves port.</span>
          </h1>

          <p class="text-base text-slate-200 leading-relaxed max-w-[56ch]">
            A two-layer compliance operating system for Indian exporters, CHAs, and trade-finance engineers. Gemini 4 extracts scanned shipping PDFs into strict typed JSON; pure Python verifies every banking date, Decimal tolerance, weight, ITC-HS code, and RoDTEP claim.
          </p>

          <div class="flex flex-col sm:flex-row gap-3 pt-1">
            <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[48px] px-5 py-3 rounded-md bg-brass-text hover:bg-brass-hover text-white font-semibold text-sm border border-amber-400/40 inline-flex items-center justify-center gap-2">
              Open Pre-Audit Workbench
            </a>
            <a href="/rules" data-nav="/rules" class="btn-tactile min-h-[48px] px-5 py-3 rounded-md bg-white/10 hover:bg-white/20 text-white border border-white/25 font-medium text-sm inline-flex items-center justify-center">
              Inspect 20-Rule Engine &amp; Sandbox
            </a>
          </div>
        </div>

        <div class="lg:col-span-5">
          <div class="rounded-lg bg-harbor/90 border border-white/20 p-5 space-y-4">
            <div class="flex items-center justify-between gap-2 border-b border-white/15 pb-3">
              <div>
                <p class="font-mono text-[10px] uppercase tracking-wider text-slate-300">Active Pune → Rotterdam Manifest</p>
                <p class="font-display font-bold text-sm text-white mt-0.5">Sahyadri Precision → RheinMetallics</p>
              </div>
              <span class="font-mono text-[11px] font-semibold px-2.5 py-1 rounded border ${stampCls} whitespace-nowrap">${stampText}</span>
            </div>
            <div class="rounded bg-slate-950/75 border border-white/10 p-3">
              ${renderCorridorSvgHtml(eff)}
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono">
              <div class="p-2.5 rounded bg-white/5 border border-white/10">
                <span class="text-slate-300 block">RULES PASSED</span>
                <span class="text-white font-semibold tabular-nums">${passedCount}&nbsp;/&nbsp;${checkedCount}</span>
              </div>
              <div class="p-2.5 rounded bg-white/5 border border-white/10">
                <span class="text-slate-300 block">EXPOSURE</span>
                <span class="text-amber-200 font-semibold tabular-nums">${eff ? fmtMoney(eff.totalExposure, "USD") : "—"}</span>
              </div>
              <div class="p-2.5 rounded bg-white/5 border border-white/10">
                <span class="text-slate-300 block">CUTOFF</span>
                <span class="text-white font-semibold tabular-nums">${state.report?.presentation_deadline || "2026-12-31"}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Section 2: Three-Audience Entry Architecture -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 py-12 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Built For Three Real Audiences</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">
            Clear for exporters. Verifiable for engineers.
          </h2>
        </div>
        <a href="/documents" data-nav="/documents" class="text-sm font-semibold text-navy underline hover:text-brass-text">
          Browse Sample PDFs &amp; SHA-256 Digests →
        </a>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
        <a href="/workbench" data-nav="/workbench" class="group bg-white border border-ledger hover:border-navy rounded-lg p-6 space-y-3 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">01 · Exporters &amp; CHAs</p>
          <h3 class="font-display font-bold text-lg text-navy">Pre-Audit Workbench</h3>
          <p class="text-sm text-slate-600 leading-relaxed">
            Inspect the actual Bill of Lading PDF side-by-side next to every discrepancy, simulate fixes interactively, and export a ready-to-send Bank/CHA amendment <code class="font-mono text-xs text-navy">.eml</code> draft.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Open 3-pane workbench →</span>
        </a>

        <a href="/rules" data-nav="/rules" class="group bg-white border border-ledger hover:border-navy rounded-lg p-6 space-y-3 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">02 · Auditors &amp; Systems Nerds</p>
          <h3 class="font-display font-bold text-lg text-navy">Deterministic Rule Engine</h3>
          <p class="text-sm text-slate-600 leading-relaxed">
            Audit all 20 atomic UCP 600, ISBP 821, Incoterms 2020, and ICEGATE predicates with PASS/FAIL/SKIPPED proof traces, then mutate values live in the <code class="font-mono text-xs text-navy">POST /api/verify-bundle</code> sandbox.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Launch rule sandbox →</span>
        </a>

        <a href="/api-console" data-nav="/api-console" class="group bg-white border border-ledger hover:border-navy rounded-lg p-6 space-y-3 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">03 · Evaluators &amp; Integrators</p>
          <h3 class="font-display font-bold text-lg text-navy">API Console &amp; Proof Posture</h3>
          <p class="text-sm text-slate-600 leading-relaxed">
            Execute live REST endpoints right from the browser, inspect real latency &amp; JSON responses, copy <code class="font-mono text-xs text-navy">curl</code>/Python SDK snippets, and review zero-retention security invariants.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Open API console →</span>
        </a>
      </div>
    </section>

    <!-- Section 3: Aerial Cargo Vessel Editorial Feature (Corridor Economics) -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 pb-12">
      <div class="photo-corridor-vessel rounded-xl overflow-hidden border border-slate-800 text-white grid grid-cols-1 lg:grid-cols-12">
        <div class="lg:col-span-7 p-8 sm:p-10 space-y-4">
          <p class="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">Chakan MIDC Pune → Nhava Sheva (INNSA) → Rotterdam (NLRTM)</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl leading-tight">
            One missed line in a PDF triggers
            <span class="font-serifaccent italic font-semibold text-amber-300">real berth demurrage.</span>
          </h2>
          <p class="text-sm sm:text-base text-slate-200 leading-relaxed max-w-[56ch]">
            In the bundled USD&nbsp;142,500 CNC drive-shaft shipment, four quiet defects slip past hurried email checks: a B/L dated 2&nbsp;days late, a 140&nbsp;kg gross weight mismatch, two omitted steel-grade words, and an 8-digit ITC-HS conflict alongside a missing DGFT RoDTEP declaration.
          </p>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2 border-t border-white/15 font-mono">
            <div>
              <span class="text-[11px] text-slate-300 block">INDICATIVE BANK FEES</span>
              <span class="text-lg font-bold text-white tabular-nums">USD&nbsp;375.00</span>
            </div>
            <div>
              <span class="text-[11px] text-slate-300 block">RoDTEP AT RISK (~1%)</span>
              <span class="text-lg font-bold text-amber-300 tabular-nums">USD&nbsp;1,425.00</span>
            </div>
            <div class="col-span-2 sm:col-span-1">
              <span class="text-[11px] text-slate-300 block">DELAY EXPOSURE</span>
              <span class="text-lg font-bold text-white tabular-nums">7–14&nbsp;Days</span>
            </div>
          </div>
        </div>
        <div class="hidden lg:block lg:col-span-5" aria-hidden="true"></div>
      </div>
    </section>

    <!-- Section 4: Port Operations Bridge Photo + Pure LLM vs Hybrid Comparison -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 pb-16 space-y-6">
      <div class="photo-control-bridge rounded-xl overflow-hidden border border-slate-800 text-white p-8 sm:p-10 space-y-6">
        <div class="max-w-2xl space-y-2">
          <p class="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">Architectural Guarantee · Zero LLM Arithmetic</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl leading-tight">
            Why pure LLM wrappers fail banking audits
          </h2>
          <p class="text-sm text-slate-200 leading-relaxed">
            Multimodal foundation models excel at reading stamped scans and unstructured tables — not executing exact cent-level Decimal tolerance math or strict ICC rule invariants.
          </p>
        </div>

        <div class="overflow-x-auto rounded-lg border border-white/15 bg-harbor/85">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-white/15 font-mono text-[11px] uppercase tracking-wider text-slate-300">
                <th class="p-3.5">Failure Mode</th>
                <th class="p-3.5">Pure LLM Prompt Wrapper</th>
                <th class="p-3.5 text-amber-300">ClearPort AI 2-Layer Hybrid</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-white/10">
              <tr>
                <td class="p-3.5 font-semibold text-white">Tolerance boundary ($149,625.00 vs .01)</td>
                <td class="p-3.5 text-slate-300">Probabilistic float guessing; inconsistent at cent edges</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">Exact Python Decimal quantize(0.01)</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">21-day presentation cutoff math</td>
                <td class="p-3.5 text-slate-300">Frequent off-by-one calendar &amp; month-end errors</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">min(bl_date + timedelta(days), lc_expiry)</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">Audit completeness proof</td>
                <td class="p-3.5 text-slate-300">Only lists guesses; silent omissions on clean rules</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">20 atomic rules → PASS / FAIL / SKIPPED trace</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">Document retention &amp; privacy</td>
                <td class="p-3.5 text-slate-300">Often stored by default on chat/API endpoints</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">Interactions API store=False · zero disk writes</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// VIEW 2: /workbench (3-Pane Flexport/Linear Operational Console)
// ---------------------------------------------------------------------------
function renderWorkbenchDocPanel(eff) {
  const report = state.report;
  const tab = state.workbenchTab;

  if (tab === "pdf") {
    const fileKey = state.activePdfFile;
    const isSample = state.packetMeta?.download_urls?.[fileKey];
    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-1.5">
            ${SAMPLE_FILES.map(
              (f) => {
                const shortName =
                  f.short === "01" ? "01 LC MT700" : f.short === "02" ? "02 Invoice" : f.short === "03" ? "03 Packing List" : "04 B/L";
                return `
              <button type="button" data-wb-pdf="${f.key}" class="btn-tactile min-h-[38px] px-2.5 py-1 rounded font-mono text-xs border ${
                fileKey === f.key ? "bg-navy text-white border-navy" : "bg-paper text-navy border-ledger hover:border-navy"
              }">${shortName}</button>`;
              }
            ).join("")}
          </div>
          ${
            isSample
              ? `<a href="/sample-pdfs/${fileKey}" target="_blank" rel="noopener" class="text-xs font-mono font-semibold text-navy underline hover:text-brass-text">Open full tab ↗</a>`
              : ""
          }
        </div>
        ${
          isSample
            ? `<iframe src="/sample-pdfs/${fileKey}" title="PDF Preview: ${escapeHtml(fileKey)}" class="w-full h-[560px] rounded-md border border-ledger bg-slate-100"></iframe>`
            : `<div class="p-8 rounded-md border border-ledger bg-paper text-center text-sm text-slate-600">Inline PDF viewer is available for the bundled 4-PDF Pune sample packet. For uploaded PDFs, inspect extracted JSON &amp; citations.</div>`
        }
      </div>`;
  }

  if (tab === "matrix") {
    const b = report.extracted_bundle || {};
    const lc = b.letter_of_credit, inv = b.commercial_invoice, pl = b.packing_list, bl = b.bill_of_lading;
    const ids = new Set(eff.active.map((d) => d.id));
    const rows = [
      ["Document No.", lc?.lc_number, inv?.invoice_number, pl?.packing_list_number, bl?.bl_number, false],
      ["Shipment / Expiry", lc ? `Ship <= ${lc.latest_shipment_date}\nExp: ${lc.expiry_date}` : "—", inv?.invoice_date, "—", bl ? `On Board: ${bl.shipped_on_board_date}` : "—", ids.has("UCP-001") || ids.has("UCP-002")],
      ["Amount & Terms", lc ? `${fmtMoney(lc.max_amount, lc.currency)} (±${lc.tolerance_pct}%)` : "—", inv ? fmtMoney(inv.total_amount, inv.currency) : "—", "—", bl?.freight_terms, ids.has("UCP-004A") || ids.has("UCP-004B") || ids.has("UCP-007D")],
      ["Goods Spec (45A)", lc?.goods_description, inv?.goods_description, pl?.goods_description, bl?.goods_description, ids.has("UCP-005")],
      ["Gross / Net Wt.", "Per PL & B/L", inv ? `G: ${inv.gross_weight_kg} kg\nN: ${inv.net_weight_kg} kg` : "—", pl ? `G: ${pl.gross_weight_kg} kg\nN: ${pl.net_weight_kg} kg` : "—", bl ? `G: ${bl.gross_weight_kg} kg` : "—", ids.has("UCP-006A") || ids.has("UCP-006C") || ids.has("UCP-006D")],
      ["Package Tally", "Per PL", inv?.quantity, pl ? `${pl.total_packages} pkgs` : "—", bl ? `${bl.total_packages} pkgs` : "—", ids.has("UCP-006B")],
      ["Ports & Incoterm", lc ? `${lc.incoterm}\n${lc.port_of_loading} → ${lc.port_of_discharge}` : "—", inv?.incoterm, "—", bl ? `${bl.port_of_loading} → ${bl.port_of_discharge}` : "—", ids.has("UCP-007A") || ids.has("UCP-007B") || ids.has("UCP-007C")],
      ["8-Digit ITC-HS", lc?.hs_code, inv?.hs_code, pl?.hs_code, "—", ids.has("IND-001") || ids.has("IND-001A")],
      ["RoDTEP Claim", "Clause 47A", inv ? (inv.rodtep_declaration_present ? "PRESENT" : "MISSING") : "—", "N/A", "N/A", ids.has("IND-002")],
    ];
    return `
      <div class="overflow-x-auto border border-ledger rounded-md">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-navy text-white font-mono">
              <th class="p-2.5">Field</th><th class="p-2.5">LC (MT700)</th><th class="p-2.5">Invoice</th><th class="p-2.5">Packing List</th><th class="p-2.5">B/L</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-ledger">
            ${rows
              .map(
                ([lbl, c1, c2, c3, c4, bad]) => `
                <tr class="${bad ? "bg-red-50/60" : "bg-white"} align-top">
                  <td class="p-2.5 font-semibold text-navy whitespace-nowrap">
                    <span class="inline-block w-2 h-2 rounded-full ${bad ? "bg-red-600" : "bg-emerald-600"} mr-1.5"></span>${escapeHtml(lbl)}
                  </td>
                  <td class="p-2.5 font-mono whitespace-pre-line">${escapeHtml(c1 || "—")}</td>
                  <td class="p-2.5 font-mono whitespace-pre-line">${escapeHtml(c2 || "—")}</td>
                  <td class="p-2.5 font-mono whitespace-pre-line">${escapeHtml(c3 || "—")}</td>
                  <td class="p-2.5 font-mono whitespace-pre-line">${escapeHtml(c4 || "—")}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`;
  }

  if (tab === "proofs") {
    const evals = report.rule_evaluations || [];
    return `
      <div class="space-y-2">
        <p class="text-xs text-slate-600">Complete proof trace returned by pure-Python <code class="font-mono text-navy">backend/verifier.py</code> (${report.rules_passed} passed of ${report.rules_checked} checked; ${evals.filter((e) => e.status === "SKIPPED").length} skipped).</p>
        <div class="divide-y divide-ledger border border-ledger rounded-md overflow-hidden">
          ${evals
            .map((e) => {
              const badge =
                e.status === "FAIL"
                  ? "bg-red-700 text-white"
                  : e.status === "PASS"
                  ? "bg-emerald-700 text-white"
                  : "bg-slate-200 text-slate-700";
              return `
                <div class="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${badge}">${escapeHtml(e.status)}</span>
                      <span class="font-mono font-semibold text-navy">${escapeHtml(e.id)}</span>
                      <span class="font-semibold text-slate-900">${escapeHtml(e.title)}</span>
                    </div>
                    <p class="font-mono text-[11px] text-slate-600 mt-1 break-words">${escapeHtml(e.detail)}</p>
                  </div>
                  <span class="font-mono text-[10px] text-slate-600 shrink-0">${escapeHtml(e.standard_ref)}</span>
                </div>`;
            })
            .join("")}
        </div>
      </div>`;
  }

  if (tab === "email") {
    const lcNo = report.extracted_bundle?.letter_of_credit?.lc_number || "Export-LC";
    const subject = encodeURIComponent(`ClearPort AI Pre-Audit Action — LC ${lcNo}`);
    const body = encodeURIComponent(eff.emailDraft);
    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-slate-600">Action-grouped for Exporter, Forwarder, Issuing Bank, and CHA.</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-copy-text="email" class="btn-tactile min-h-[40px] px-3.5 py-1.5 rounded bg-navy hover:bg-navy-hover text-white text-xs font-semibold">Copy Email</button>
            <button type="button" id="wb-download-eml" class="btn-tactile min-h-[40px] px-3.5 py-1.5 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold">Download .eml</button>
            <a href="mailto:?subject=${subject}&body=${body}" class="btn-tactile min-h-[40px] px-3.5 py-1.5 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold inline-flex items-center">Mail Client</a>
          </div>
        </div>
        <pre class="p-4 rounded-md bg-paper border border-ledger font-mono text-xs leading-relaxed whitespace-pre-wrap overflow-x-auto">${escapeHtml(eff.emailDraft)}</pre>
      </div>`;
  }

  if (tab === "json") {
    const cites = report.extracted_bundle?.field_citations || [];
    return `
      <div class="space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-mono uppercase text-slate-600 font-semibold">Verbatim PDF Citations (${cites.length})</span>
          <button type="button" data-copy-text="json" class="btn-tactile min-h-[38px] px-3 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold">Copy Bundle JSON</button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          ${cites
            .map(
              (c) => `
              <div class="min-w-0 p-2.5 rounded border border-ledger bg-paper text-xs space-y-1">
                <div class="flex justify-between font-mono text-[10px] text-navy"><span class="truncate font-semibold">${escapeHtml(c.document_name)}</span><span class="shrink-0">p.${c.page_number}</span></div>
                <p class="font-mono text-[10px] text-brass-text break-all">${escapeHtml(c.field_name)}</p>
                <p class="font-mono text-[11px] text-slate-700 break-words">"${escapeHtml(c.quote_snippet)}"</p>
              </div>`
            )
            .join("")}
        </div>
        <pre class="code-scroll p-4 rounded-md bg-harbor text-slate-100 font-mono text-xs overflow-auto max-h-[400px]">${escapeHtml(JSON.stringify(report.extracted_bundle, null, 2))}</pre>
      </div>`;
  }

  // Default: Redline Discrepancies + Interactive What-If Fix Simulator
  if (!report.discrepancies.length) {
    return `
      <div class="p-8 rounded-md border border-emerald-300 bg-emerald-50/70 text-center space-y-2">
        <p class="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-800">UCP 600 · ISBP 821 · ICEGATE VERIFIED</p>
        <h3 class="font-display font-bold text-lg text-emerald-950">All ${report.rules_passed} Applicable Deterministic Rules Passed</h3>
        <p class="text-sm text-emerald-900 max-w-lg mx-auto">Shipment date, expiry, Decimal tolerance, Field 45A specs, weights, ports, Incoterms, ITC-HS code, and RoDTEP declaration are compliant.</p>
      </div>`;
  }

  return `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-md bg-navy-soft border border-ledger text-xs text-navy">
        <span><strong>What-If Fix Simulator:</strong> Toggle fixes to preview clearance on the sea corridor &amp; live savings.</span>
        <div class="flex items-center gap-2">
          <button type="button" id="wb-sim-all" class="font-semibold underline hover:text-brass-text min-h-[36px] px-1">Preview all fixed</button>
          ${eff.isSimulating ? `<button type="button" id="wb-sim-reset" class="btn-tactile min-h-[36px] px-2.5 rounded border border-amber-400 bg-brass-soft text-brass-text font-semibold">Reset</button>` : ""}
        </div>
      </div>
      ${report.discrepancies
        .map((d) => {
          const isFixed = state.simulatedResolvedIds.has(d.id);
          const badgeCls = isFixed
            ? "bg-emerald-700 text-white"
            : d.severity === "CRITICAL"
            ? "bg-red-700 text-white"
            : d.severity === "HIGH"
            ? "bg-amber-700 text-white"
            : "bg-slate-700 text-white";
          return `
            <article class="print-break-inside rounded-md border ${isFixed ? "border-emerald-300 bg-emerald-50/30" : d.severity === "CRITICAL" ? "border-red-300 bg-white" : "border-amber-300 bg-white"} overflow-hidden">
              <div class="px-3.5 py-2.5 border-b border-ledger/80 bg-paper/60 flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <span class="px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${badgeCls}">${isFixed ? "FIXED (PREVIEW)" : escapeHtml(d.severity)}</span>
                  <span class="font-mono text-xs font-semibold text-navy">${escapeHtml(d.id)}</span>
                  <span class="font-mono text-[11px] text-slate-600">${escapeHtml(d.rule_ref)}</span>
                </div>
                <div class="flex items-center gap-2">
                  <button type="button" data-open-doc-pdf="${escapeHtml(d.source_docs?.[0] || "")}" class="text-[11px] font-mono text-navy underline hover:text-brass-text min-h-[36px] px-1 no-print">View PDF</button>
                  <button type="button" data-toggle-fix="${escapeHtml(d.id)}" class="no-print btn-tactile min-h-[40px] px-3 py-1 rounded text-xs font-semibold border ${isFixed ? "border-emerald-600 bg-emerald-700 text-white" : "border-navy bg-white text-navy hover:bg-navy-soft"}">
                    ${isFixed ? "Undo Fix" : "Simulate Fix"}
                  </button>
                </div>
              </div>
              <div class="p-3.5 space-y-2.5 ${isFixed ? "opacity-70" : ""}">
                <h3 class="font-display font-bold text-sm sm:text-base text-navy ${isFixed ? "line-through" : ""}">${escapeHtml(d.title)}</h3>
                <p class="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-[65ch]">${escapeHtml(d.explanation)}</p>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  <div class="min-w-0 p-2.5 rounded border border-emerald-200 bg-emerald-50/55">
                    <span class="font-mono text-[10px] font-semibold uppercase text-emerald-900">Expected</span>
                    <p class="font-mono text-slate-900 mt-0.5 break-words">${escapeHtml(d.expected_value)}</p>
                  </div>
                  <div class="min-w-0 p-2.5 rounded border border-red-200 bg-red-50/55">
                    <span class="font-mono text-[10px] font-semibold uppercase text-red-900">Found</span>
                    <p class="font-mono text-slate-900 mt-0.5 break-words">${escapeHtml(d.found_value)}</p>
                  </div>
                </div>
                <div class="text-xs bg-navy-soft/60 border border-ledger rounded p-2.5">
                  <span class="font-mono text-[10px] font-semibold uppercase text-brass-text">Owner: ${escapeHtml(d.action_owner)} · Fix:</span>
                  <span class="text-slate-900 ml-1">${escapeHtml(d.recommended_fix)}</span>
                </div>
              </div>
            </article>`;
        })
        .join("")}
    </div>`;
}

function viewWorkbench() {
  const report = state.report;
  const eff = getEffectiveMetrics();

  if (!report || !eff) {
    return `<div class="p-8 max-w-4xl mx-auto"><div class="bg-white border border-ledger rounded-lg p-8 text-center space-y-3"><p class="font-mono text-xs text-slate-600">Loading export packet…</p><progress class="pipeline-progress" aria-label="Loading packet"></progress></div></div>`;
  }

  const tabs = [
    ["redlines", `Redlines (${eff.active.length})`],
    ["pdf", "PDF Viewer"],
    ["matrix", "Matrix"],
    ["proofs", `Proofs (${report.rules_passed}/${report.rules_checked})`],
    ["email", "Email Draft"],
    ["json", "JSON & Citations"],
  ];

  const bannerCls =
    eff.status === "CLEAR"
      ? "bg-emerald-50/80 border-emerald-200"
      : eff.status === "WARNING"
      ? "bg-amber-50/80 border-amber-200"
      : "bg-red-50/80 border-red-200";
  const badgeCls =
    eff.status === "CLEAR" ? "bg-emerald-700 text-white" : eff.status === "WARNING" ? "bg-amber-700 text-white" : "bg-red-700 text-white";
  const badgeText = eff.status === "CLEAR" ? "CLEAR — BANKABLE" : eff.status === "WARNING" ? "SCRUTINY WARNING" : "BANK REJECT RISK";

  return `
    <div class="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-5">
      ${
        state.errorMsg
          ? `<div role="alert" class="p-4 rounded-lg border border-red-300 bg-red-50 text-red-900 text-sm flex items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[38px] px-3 rounded bg-red-800 text-white text-xs font-semibold">Reload Sample</button></div>`
          : ""
      }

      <!-- Compact Executive Verdict + Sea-Corridor Strip -->
      <div class="bg-white border border-ledger rounded-lg overflow-hidden grid grid-cols-1 xl:grid-cols-12">
        <div class="xl:col-span-7 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b xl:border-b-0 xl:border-r border-ledger ${bannerCls}">
          <div class="space-y-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono text-xs font-semibold px-2.5 py-0.5 rounded ${badgeCls}">${badgeText}</span>
              ${eff.isSimulating ? `<span class="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-brass-soft text-brass-text border border-amber-300">SIMULATION</span>` : ""}
              <span class="font-mono text-[11px] text-slate-600 tabular-nums">${report.processing_ms}&nbsp;ms · ${escapeHtml(report.model_used)}</span>
            </div>
            <h1 class="font-display font-extrabold text-xl text-navy">${eff.active.length} Active Discrepancy Item(s) · Exposure ${fmtMoney(eff.totalExposure, "USD")}</h1>
            <p class="text-xs sm:text-sm text-slate-700">${escapeHtml(eff.delayRisk)}</p>
          </div>
          ${renderRiskGaugeHtml(eff.riskScore, eff.status)}
        </div>
        <div class="xl:col-span-5 p-3 sm:p-4 bg-harbor text-white flex flex-col justify-center">
          <div class="flex items-center justify-between text-[10px] font-mono text-slate-300 mb-1">
            <span>CORRIDOR CLEARANCE STATUS</span>
            <span>CUTOFF: ${report.presentation_deadline || "—"}</span>
          </div>
          ${renderCorridorSvgHtml(eff)}
        </div>
      </div>

      <!-- 3-Pane Operational Grid -->
      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- Left Rail: Packet Upload + PDF Links + Audit History -->
        <aside class="no-print xl:col-span-3 space-y-4">
          <div class="bg-white border border-ledger rounded-lg p-4 space-y-3">
            <h2 class="font-mono text-[11px] uppercase tracking-wider font-semibold text-navy">Upload Custom PDFs</h2>
            <input id="wb-file-input" type="file" accept="application/pdf,.pdf" multiple class="sr-only peer" />
            <label for="wb-file-input" id="wb-dropzone" class="dropzone block border-2 border-dashed border-ledger rounded-md p-4 text-center cursor-pointer bg-paper/75 hover:border-navy peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brass">
              <span class="block text-xs font-semibold text-navy">Drop 1–6 Export PDFs</span>
              <span class="block text-[11px] text-slate-600 mt-0.5">Max 10&nbsp;MB each · zero retention</span>
            </label>
            ${
              state.selectedFiles.length
                ? `
                <ul class="space-y-1 text-xs">
                  ${state.selectedFiles
                    .map(
                      (f, i) => `
                    <li class="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded bg-paper border border-ledger">
                      <span class="font-mono text-[11px] truncate text-navy">${escapeHtml(f.name)}</span>
                      <button type="button" data-rm-file="${i}" aria-label="Remove ${escapeHtml(f.name)}" class="btn-tactile text-slate-600 hover:text-red-700 font-bold min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded">&times;</button>
                    </li>`
                    )
                    .join("")}
                </ul>
                <button type="button" id="wb-run-upload" ${state.isBusy ? "disabled" : ""} class="btn-tactile w-full min-h-[44px] rounded bg-navy hover:bg-navy-hover text-white text-xs font-semibold">
                  ${state.isBusy ? "Auditing via Gemini 4…" : "Run Gemini 4 Pre-Audit"}
                </button>`
                : ""
            }
            <div class="grid grid-cols-2 gap-1.5 pt-2 border-t border-ledger">
              <button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[40px] px-2 rounded bg-brass-text hover:bg-brass-hover text-white text-[11px] font-semibold">4-Trap Sample</button>
              <button type="button" data-quick-scenario="clean" class="btn-tactile min-h-[40px] px-2 rounded border border-ledger bg-paper hover:border-navy text-navy text-[11px] font-semibold">Clean Sample</button>
            </div>
            ${
              state.health.gemini_configured
                ? `<button type="button" id="wb-run-live-sample" class="btn-tactile w-full min-h-[40px] rounded border border-emerald-600 bg-emerald-50 text-emerald-900 text-xs font-semibold">Re-Extract Sample Live (Gemini 4)</button>`
                : ""
            }
          </div>

          <div class="bg-white border border-ledger rounded-lg p-4 space-y-2">
            <h2 class="font-mono text-[11px] uppercase tracking-wider font-semibold text-navy">Recent Runs (Local)</h2>
            <ul class="space-y-1.5 text-xs">
              ${state.history
                .map(
                  (h) => `
                <li class="p-2 rounded bg-paper border border-ledger flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <p class="font-semibold text-navy truncate">${escapeHtml(h.label)}</p>
                    <p class="font-mono text-[10px] text-slate-600 tabular-nums">${escapeHtml(h.timestamp)} · ${h.discrepancy_count} issues</p>
                  </div>
                  <span class="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                    h.status === "CLEAR" ? "bg-emerald-100 text-emerald-900" : h.status === "WARNING" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-900"
                  }">${h.status === "CLEAR" ? "CLEAR" : h.status === "WARNING" ? "WARN" : "HOLD"}</span>
                </li>`
                )
                .join("") || `<li class="text-slate-600 text-[11px]">No audits recorded yet.</li>`}
            </ul>
          </div>
        </aside>

        <!-- Center + Right Workspace Pane -->
        <div class="xl:col-span-9 bg-white border border-ledger rounded-lg overflow-hidden">
          <div class="no-print border-b border-ledger bg-paper/75 px-3 sm:px-4 pt-2 flex flex-wrap items-center gap-1" role="tablist" aria-label="Workbench evidence views">
            ${tabs
              .map(
                ([key, label]) => `
              <button type="button" role="tab" aria-selected="${state.workbenchTab === key}" data-wb-tab="${key}" class="btn-tactile min-h-[44px] px-2.5 py-2 text-xs font-medium border-b-2 whitespace-nowrap ${
                state.workbenchTab === key ? "border-navy text-navy" : "border-transparent text-slate-600 hover:text-navy"
              }">${escapeHtml(label)}</button>`
              )
              .join("")}
          </div>
          <div class="p-4 sm:p-5">
            ${renderWorkbenchDocPanel(eff)}
          </div>
        </div>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 3: /documents (Document Vault + SHA-256 Digests + Side-by-Side PDF)
// ---------------------------------------------------------------------------
function viewDocuments() {
  const digests = state.packetMeta?.document_digests || [];
  const digestByName = Object.fromEntries(digests.map((d) => [d.filename, d]));
  const activeFile = state.vaultPdfFile;

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Verified Trade Instrument Vault</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">Bundled Pune Export PDFs &amp; Integrity Hashes</h1>
          <p class="text-sm text-slate-600 mt-1">Inspect the actual generated ReportLab documents alongside server-computed SHA-256 checksums.</p>
        </div>
        <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[44px] px-4 py-2 rounded-md bg-navy hover:bg-navy-hover text-white text-xs font-semibold inline-flex items-center">
          Open in Workbench →
        </a>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        ${SAMPLE_FILES.map((f) => {
          const d = digestByName[f.key];
          const active = activeFile === f.key;
          return `
            <button type="button" data-vault-pdf="${f.key}" class="btn-tactile text-left p-4 rounded-lg border ${
              active ? "border-navy bg-navy text-white" : "border-ledger bg-white text-slate-900 hover:border-navy"
            } space-y-2">
              <div class="flex items-center justify-between font-mono text-[11px]">
                <span class="px-1.5 py-0.5 rounded ${active ? "bg-brass-text text-white" : "bg-navy-soft text-navy"} font-semibold">${f.short}</span>
                <span class="${active ? "text-slate-300" : "text-slate-600"} tabular-nums">${d ? `${(d.size_bytes / 1024).toFixed(1)} KB` : "PDF"}</span>
              </div>
              <p class="font-display font-bold text-sm leading-snug">${escapeHtml(f.label)}</p>
              <p class="font-mono text-[10px] ${active ? "text-amber-200" : "text-slate-600"} truncate">${escapeHtml(f.role)}</p>
              ${d ? `<p class="font-mono text-[10px] ${active ? "text-slate-300" : "text-slate-600"} truncate" title="${d.sha256}">SHA-256: ${d.sha256.slice(0, 16)}…</p>` : ""}
            </button>`;
        }).join("")}
      </div>

      <div class="bg-white border border-ledger rounded-lg overflow-hidden">
        <div class="px-4 py-3 bg-paper border-b border-ledger flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-mono font-semibold text-navy">${escapeHtml(activeFile)}</span>
          <a href="/sample-pdfs/${escapeHtml(activeFile)}" target="_blank" rel="noopener" class="font-mono font-semibold text-navy underline hover:text-brass-text">Download / Open Fullscreen PDF ↗</a>
        </div>
        <iframe src="/sample-pdfs/${escapeHtml(activeFile)}" title="Document Vault PDF Viewer" class="w-full h-[420px] sm:h-[640px] bg-slate-100 border-0"></iframe>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 4: /rules (Deterministic Rule Engine Catalog + Live Backend Sandbox)
// ---------------------------------------------------------------------------
function viewRules() {
  const report = state.sandboxReport || state.report;
  const evalMap = Object.fromEntries((report?.rule_evaluations || []).map((e) => [e.id, e]));
  const catalog = state.rulesCatalog.length ? state.rulesCatalog : (report?.rule_evaluations || []);

  const filtered = catalog.filter((r) => {
    const status = evalMap[r.id]?.status || "SKIPPED";
    if (state.ruleFilterStatus !== "ALL" && status !== state.ruleFilterStatus) return false;
    if (state.ruleFilterCategory !== "ALL" && r.category !== state.ruleFilterCategory) return false;
    return true;
  });

  const d = state.sandboxDraft;
  const cats = ["ALL", "UCP 600", "ISBP 821", "Incoterms 2020", "ICEGATE / DGFT", "Completeness"];

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Zero-LLM Pure Python Engine</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">Deterministic Rule Catalog &amp; Live Boundary Sandbox</h1>
          <p class="text-sm text-slate-600 mt-1">Every rule executes via <code class="font-mono text-navy">POST /api/verify-bundle</code> with exact <code class="font-mono text-navy">Decimal</code> math. Test cent-level boundaries right here.</p>
        </div>
        <div class="font-mono text-xs bg-white border border-ledger rounded-md px-3 py-2 text-navy tabular-nums">
          ${report?.rules_passed ?? 0} PASS · ${report?.discrepancy_count ?? 0} FAIL · ${(report?.rule_evaluations || []).filter((e) => e.status === "SKIPPED").length} SKIPPED
        </div>
      </div>

      ${
        d
          ? `
        <!-- Live Boundary Sandbox Form -->
        <section class="bg-harbor text-white rounded-xl border border-slate-800 p-5 sm:p-6 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-wider text-amber-300 font-semibold">Interactive Server Sandbox (POST /api/verify-bundle)</p>
              <h2 class="font-display font-bold text-lg">Mutate document fields and test real Decimal &amp; UCP 600 boundaries</h2>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="sb-preset-edge" class="btn-tactile min-h-[38px] px-3 rounded bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Try $149,625.01 Overdraw</button>
              <button type="button" id="sb-preset-clean" class="btn-tactile min-h-[38px] px-3 rounded bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Make Compliant</button>
              <button type="button" id="sb-run" class="btn-tactile min-h-[40px] px-4 rounded bg-brass-text hover:bg-brass-hover text-white text-xs font-semibold border border-amber-400/40">Verify Live (${report?.processing_ms ?? 1} ms)</button>
            </div>
          </div>

          <div class="dark-inputs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <label class="space-y-1">
              <span class="text-slate-300 block">B/L On-Board Date (LC ≤ ${escapeHtml(d.lc_latest_shipment)})</span>
              <input id="sb-bl-date" type="date" value="${escapeHtml(d.bl_shipped_date)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Invoice USD (Tol. +${escapeHtml(d.lc_tolerance_pct)}%)</span>
              <input id="sb-inv-amt" type="number" step="0.01" value="${escapeHtml(d.invoice_amount)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">B/L Gross Wt kg (PL: ${escapeHtml(d.pl_gross_weight)})</span>
              <input id="sb-bl-wt" type="number" step="0.01" value="${escapeHtml(d.bl_gross_weight)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Invoice ITC-HS Code</span>
              <input id="sb-inv-hs" type="text" value="${escapeHtml(d.inv_hs)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1 sm:col-span-2">
              <span class="text-slate-300 block">Invoice Goods Description</span>
              <input id="sb-inv-goods" type="text" value="${escapeHtml(d.inv_goods)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="flex items-center gap-2.5 pt-5 cursor-pointer">
              <input id="sb-rodtep" type="checkbox" ${d.rodtep_present ? "checked" : ""} class="w-4 h-4 accent-amber-500" />
              <span class="text-slate-200">RoDTEP Declaration Present</span>
            </label>
            <label class="flex items-center gap-2.5 pt-5 cursor-pointer">
              <input id="sb-clean" type="checkbox" ${d.bl_clean ? "checked" : ""} class="w-4 h-4 accent-amber-500" />
              <span class="text-slate-200">Clean On Board B/L (Art. 27)</span>
            </label>
          </div>
        </section>`
          : ""
      }

      <!-- Filter Chips -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap gap-1.5">
          ${["ALL", "FAIL", "PASS", "SKIPPED"]
            .map(
              (s) => `
            <button type="button" data-rf-status="${s}" class="btn-tactile min-h-[38px] px-3 rounded font-mono text-xs border ${
              state.ruleFilterStatus === s ? "bg-navy text-white border-navy" : "bg-white text-navy border-ledger hover:border-navy"
            }">${s}</button>`
            )
            .join("")}
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${cats
            .map(
              (c) => `
            <button type="button" data-rf-cat="${escapeHtml(c)}" class="btn-tactile min-h-[38px] px-2.5 rounded font-mono text-[11px] border ${
              state.ruleFilterCategory === c ? "bg-brass-text text-white border-brass-text" : "bg-white text-slate-700 border-ledger hover:border-navy"
            }">${escapeHtml(c)}</button>`
            )
            .join("")}
        </div>
      </div>

      <!-- Declarative Rule Cards -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        ${filtered
          .map((rule) => {
            const ev = evalMap[rule.id];
            const st = ev?.status || "SKIPPED";
            const badge =
              st === "FAIL" ? "bg-red-700 text-white" : st === "PASS" ? "bg-emerald-700 text-white" : "bg-slate-200 text-slate-700";
            return `
              <article class="min-w-0 bg-white border ${st === "FAIL" ? "border-red-300" : "border-ledger"} rounded-lg p-4 space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="font-mono text-[10px] font-semibold px-2 py-0.5 rounded ${badge}">${st}</span>
                    <span class="font-mono text-xs font-bold text-navy">${escapeHtml(rule.id)}</span>
                    <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-navy-soft text-navy">${escapeHtml(rule.category)}</span>
                  </div>
                  <span class="font-mono text-[10px] font-semibold text-slate-600">${escapeHtml(rule.severity)}</span>
                </div>
                <h3 class="font-display font-bold text-sm text-navy">${escapeHtml(rule.title)}</h3>
                <p class="font-mono text-[11px] bg-paper border border-ledger rounded px-2.5 py-1.5 text-slate-900 overflow-x-auto">${escapeHtml(rule.formula)}</p>
                <p class="text-xs text-slate-600">${escapeHtml(ev?.detail || rule.description || "")}</p>
                <p class="font-mono text-[10px] text-slate-600">${escapeHtml(rule.standard_ref)}</p>
              </article>`;
          })
          .join("") || `<p class="text-sm text-slate-600 col-span-2 p-6 bg-white border border-ledger rounded-lg">No rules match the current filter.</p>`}
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 5: /api-console (Live Endpoint Runner, SDK Snippets & Security Ledger)
// ---------------------------------------------------------------------------
function getSdkSnippet(lang) {
  const origin = window.location.origin;
  if (lang === "powershell") {
    return `# Live Pune 4-trap audit (instant JSON)\nInvoke-RestMethod "${origin}/api/sample-packet?scenario=trapped" | ConvertTo-Json -Depth 6\n\n# Upload your own PDFs for Gemini 4 extraction\ncurl.exe -X POST "${origin}/api/audit" -F "files=@01_Letter_of_Credit.pdf" -F "files=@02_Commercial_Invoice.pdf"`;
  }
  if (lang === "python") {
    return `import httpx\n\nwith open("01_Letter_of_Credit.pdf", "rb") as f1, open("02_Commercial_Invoice.pdf", "rb") as f2:\n    resp = httpx.post(\n        "${origin}/api/audit",\n        files=[("files", f1), ("files", f2)],\n        timeout=120.0,\n    )\nreport = resp.json()\nprint(report["status"], report["discrepancy_count"], report["presentation_deadline"])`;
  }
  return `# Health & readiness\ncurl -s "${origin}/health" | jq .\n\n# Deterministic rule catalog (20 atomic checks)\ncurl -s "${origin}/api/rules" | jq '.count'\n\n# Run audit on 4 uploaded PDFs via Gemini 4 Interactions API\ncurl -X POST "${origin}/api/audit" \\\n  -F "files=@sample_data/01_Letter_of_Credit.pdf" \\\n  -F "files=@sample_data/02_Commercial_Invoice.pdf"`;
}

function viewApiConsole() {
  const endpoints = [
    ["health", "GET", "/health", "Liveness, configured Gemini 4 model & fallback flags"],
    ["rules", "GET", "/api/rules", "Single-source-of-truth declarative catalog (20 rules)"],
    ["sample_trapped", "GET", "/api/sample-packet?scenario=trapped", "4-trap Pune packet + SHA-256 digests + proof trace"],
    ["sample_clean", "GET", "/api/sample-packet?scenario=clean", "Compliant 0-discrepancy reference packet"],
    ["verify_bundle", "POST", "/api/verify-bundle", "Pure-Python deterministic engine over any DocumentBundle"],
  ];
  const res = state.apiConsoleResult;

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Developer &amp; Evaluator Console</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">REST API, Live Runner &amp; Security Posture</h1>
          <p class="text-sm text-slate-600 mt-1">Stateless FastAPI container running on <code class="font-mono text-navy">0.0.0.0:$PORT</code> — Cloud Run ready.</p>
        </div>
        <div class="flex gap-2">
          <a href="/docs" target="_blank" rel="noopener" class="btn-tactile min-h-[42px] px-4 py-2 rounded bg-navy text-white text-xs font-semibold inline-flex items-center">Swagger UI ↗</a>
          <a href="/openapi.json" target="_blank" rel="noopener" class="btn-tactile min-h-[42px] px-4 py-2 rounded border border-ledger bg-white text-navy text-xs font-semibold inline-flex items-center">openapi.json ↗</a>
        </div>
      </div>

      <!-- Live Endpoint Runner -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div class="lg:col-span-5 space-y-2.5">
          ${endpoints
            .map(
              ([key, method, path, desc]) => `
            <button type="button" data-run-api="${key}" class="btn-tactile w-full text-left p-3.5 rounded-lg border ${
              res?.endpointKey === key ? "border-navy bg-navy-soft/70" : "border-ledger bg-white hover:border-navy"
            } space-y-1">
              <div class="flex items-center gap-2 font-mono text-xs">
                <span class="px-1.5 py-0.5 rounded font-semibold ${method === "POST" ? "bg-brass-text text-white" : "bg-navy text-white"}">${method}</span>
                <span class="font-semibold text-navy truncate">${escapeHtml(path)}</span>
              </div>
              <p class="text-xs text-slate-600">${escapeHtml(desc)}</p>
            </button>`
            )
            .join("")}
        </div>

        <div class="lg:col-span-7 bg-harbor text-white rounded-lg border border-slate-800 overflow-hidden">
          <div class="px-4 py-2.5 border-b border-white/15 flex items-center justify-between text-xs font-mono">
            <span>${res ? `RESPONSE · HTTP ${res.status} · ${res.ms} ms` : "Click any endpoint on the left to execute live"}</span>
            ${res ? `<button type="button" id="api-copy-resp" class="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px]">Copy JSON</button>` : ""}
          </div>
          <pre class="code-scroll p-4 text-xs font-mono text-slate-100 overflow-auto max-h-[420px]">${escapeHtml(res ? JSON.stringify(res.json, null, 2) : "// Ready — live HTTP response JSON will appear here.")}</pre>
        </div>
      </div>

      <!-- SDK / CLI Snippets -->
      <div class="bg-white border border-ledger rounded-lg overflow-hidden">
        <div class="px-4 py-2.5 bg-paper border-b border-ledger flex flex-wrap items-center justify-between gap-2">
          <div class="flex gap-1.5">
            ${["curl", "powershell", "python"]
              .map(
                (lang) => `
              <button type="button" data-sdk-lang="${lang}" class="btn-tactile min-h-[36px] px-3 rounded font-mono text-xs border ${
                state.apiSnippetLang === lang ? "bg-navy text-white border-navy" : "bg-white text-slate-700 border-ledger hover:border-navy"
              }">${lang}</button>`
              )
              .join("")}
          </div>
          <button type="button" id="api-copy-snippet" class="btn-tactile min-h-[36px] px-3 rounded bg-navy text-white text-xs font-semibold">Copy Snippet</button>
        </div>
        <pre class="code-scroll p-4 bg-harbor text-slate-100 font-mono text-xs overflow-auto">${escapeHtml(getSdkSnippet(state.apiSnippetLang))}</pre>
      </div>

      <!-- Security & Privacy Posture -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">ZERO-RETENTION EXTRACTION</p>
          <p class="text-slate-600 leading-relaxed">Gemini 4 Interactions calls send <code class="font-mono text-navy">store=False</code> and never persist commercial invoices or LC instruments to server disk.</p>
        </div>
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">BOUNDED STREAMING UPLOADS</p>
          <p class="text-slate-600 leading-relaxed">Streams uploads in 1&nbsp;MB chunks enforcing max 6&nbsp;PDFs, 10&nbsp;MB/file, 30&nbsp;MB/request, <code class="font-mono text-navy">%PDF-</code> magic header, and cross-OS filename sanitization.</p>
        </div>
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">NON-BLOCKING CLOUD RUN</p>
          <p class="text-slate-600 leading-relaxed">Sync SDK calls run inside <code class="font-mono text-navy">asyncio.to_thread</code> with 90s timeout, non-root <code class="font-mono text-navy">appuser</code> container, and 100% deterministic Layer 2 math.</p>
        </div>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Root Render & Event Wiring
// ---------------------------------------------------------------------------
function render() {
  const root = document.getElementById("view-root");
  if (!root) return;
  const globalErr = state.errorMsg && state.route !== "/workbench"
    ? `<div class="max-w-7xl mx-auto px-4 sm:px-8 pt-4"><div role="alert" class="p-3.5 rounded-lg border border-red-300 bg-red-50 text-red-900 text-xs sm:text-sm flex items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><button type="button" id="global-err-dismiss" class="btn-tactile min-h-[36px] px-3 rounded border border-red-300 bg-white text-red-900 text-xs font-semibold">Dismiss</button></div></div>`
    : "";
  if (state.route === "/workbench") root.innerHTML = viewWorkbench();
  else if (state.route === "/documents") root.innerHTML = globalErr + viewDocuments();
  else if (state.route === "/rules") root.innerHTML = globalErr + viewRules();
  else if (state.route === "/api-console") root.innerHTML = globalErr + viewApiConsole();
  else root.innerHTML = globalErr + viewOverview();
  bindDynamicHandlers(root);
}

function downloadEml(text) {
  const lcNo = state.report?.extracted_bundle?.letter_of_credit?.lc_number || "export-lc";
  const eml = `Subject: ClearPort AI Pre-Audit Action - LC ${lcNo}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}`;
  const blob = new Blob([eml], { type: "message/rfc822" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `clearport-amendment-${lcNo}.eml`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyBtnFeedback(btn, text) {
  if (!btn.dataset.w && btn.offsetWidth > 0) {
    btn.style.minWidth = `${btn.offsetWidth}px`;
    btn.dataset.w = "1";
  }
  const orig = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = "Copied ✓";
  } catch {
    btn.textContent = "Copy manually";
  }
  setTimeout(() => { btn.textContent = orig; }, 1600);
}

function bindDynamicHandlers(root) {
  root.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      setRoute(el.getAttribute("data-nav"));
    });
  });

  root.querySelectorAll("[data-quick-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadSamplePacket(btn.dataset.quickScenario));
  });

  const errDismiss = root.querySelector("#global-err-dismiss");
  if (errDismiss) errDismiss.addEventListener("click", () => { state.errorMsg = null; render(); });

  root.querySelectorAll("[data-wb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.wbTab;
      state.workbenchTab = key;
      render();
      root.querySelector(`[data-wb-tab="${CSS.escape(key)}"]`)?.focus();
    });
  });

  root.querySelectorAll("[data-wb-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activePdfFile = btn.dataset.wbPdf;
      render();
    });
  });

  root.querySelectorAll("[data-open-doc-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const src = (btn.dataset.openDocPdf || "").toLowerCase();
      if (src.includes("invoice")) state.activePdfFile = "02_Commercial_Invoice.pdf";
      else if (src.includes("packing")) state.activePdfFile = "03_Packing_List.pdf";
      else if (src.includes("lading")) state.activePdfFile = "04_Bill_of_Lading.pdf";
      else state.activePdfFile = "01_Letter_of_Credit.pdf";
      state.workbenchTab = "pdf";
      render();
    });
  });

  root.querySelectorAll("[data-toggle-fix]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleFix;
      if (state.simulatedResolvedIds.has(id)) state.simulatedResolvedIds.delete(id);
      else state.simulatedResolvedIds.add(id);
      syncChrome();
      render();
      const restored = root.querySelector(`[data-toggle-fix="${CSS.escape(id)}"]`);
      if (restored) restored.focus();
    });
  });

  const simAll = root.querySelector("#wb-sim-all");
  if (simAll) {
    simAll.addEventListener("click", () => {
      for (const d of state.report?.discrepancies || []) state.simulatedResolvedIds.add(d.id);
      syncChrome();
      render();
    });
  }
  const simReset = root.querySelector("#wb-sim-reset");
  if (simReset) {
    simReset.addEventListener("click", () => {
      state.simulatedResolvedIds.clear();
      syncChrome();
      render();
    });
  }

  const emlBtn = root.querySelector("#wb-download-eml");
  if (emlBtn) {
    emlBtn.addEventListener("click", () => {
      const eff = getEffectiveMetrics();
      if (eff) downloadEml(eff.emailDraft);
    });
  }

  root.querySelectorAll("[data-copy-text]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const eff = getEffectiveMetrics();
      if (!eff) return;
      const payload =
        btn.dataset.copyText === "email"
          ? eff.emailDraft
          : JSON.stringify(state.report.extracted_bundle, null, 2);
      copyBtnFeedback(btn, payload);
    });
  });

  // Upload handlers inside Workbench
  const fileInput = root.querySelector("#wb-file-input");
  const dropzone = root.querySelector("#wb-dropzone");
  const addIncoming = (files) => {
    const pdfs = Array.from(files || []).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!pdfs.length) {
      state.errorMsg = "Only PDF documents (.pdf) are supported.";
      render();
      return;
    }
    state.selectedFiles = [...state.selectedFiles, ...pdfs].slice(0, 6);
    state.errorMsg = null;
    render();
  };
  if (fileInput) fileInput.addEventListener("change", (e) => addIncoming(e.target.files));
  if (dropzone) {
    ["dragenter", "dragover"].forEach((ev) =>
      dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("is-dragover"); })
    );
    ["dragleave", "drop"].forEach((ev) =>
      dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("is-dragover"); })
    );
    dropzone.addEventListener("drop", (e) => addIncoming(e.dataTransfer?.files));
  }
  root.querySelectorAll("[data-rm-file]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedFiles.splice(Number(btn.dataset.rmFile), 1);
      render();
    });
  });
  const runUpload = root.querySelector("#wb-run-upload");
  if (runUpload) runUpload.addEventListener("click", runUploadedAudit);
  const runLiveSample = root.querySelector("#wb-run-live-sample");
  if (runLiveSample) runLiveSample.addEventListener("click", () => loadSamplePacket("trapped", { liveGemini: true }));

  // Document vault PDF selector
  root.querySelectorAll("[data-vault-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.vaultPdfFile = btn.dataset.vaultPdf;
      render();
    });
  });

  // Rule Engine filters & Sandbox
  root.querySelectorAll("[data-rf-status]").forEach((btn) => {
    btn.addEventListener("click", () => { state.ruleFilterStatus = btn.dataset.rfStatus; render(); });
  });
  root.querySelectorAll("[data-rf-cat]").forEach((btn) => {
    btn.addEventListener("click", () => { state.ruleFilterCategory = btn.dataset.rfCat; render(); });
  });
  const readSandboxInputs = () => {
    const d = state.sandboxDraft;
    if (!d) return;
    d.bl_shipped_date = root.querySelector("#sb-bl-date")?.value ?? d.bl_shipped_date;
    const rawAmt = Number(root.querySelector("#sb-inv-amt")?.value);
    if (Number.isFinite(rawAmt)) d.invoice_amount = rawAmt;
    const rawWt = Number(root.querySelector("#sb-bl-wt")?.value);
    if (Number.isFinite(rawWt)) d.bl_gross_weight = rawWt;
    d.inv_hs = root.querySelector("#sb-inv-hs")?.value ?? d.inv_hs;
    d.inv_goods = root.querySelector("#sb-inv-goods")?.value ?? d.inv_goods;
    d.rodtep_present = Boolean(root.querySelector("#sb-rodtep")?.checked);
    d.bl_clean = Boolean(root.querySelector("#sb-clean")?.checked);
  };
  const sbRun = root.querySelector("#sb-run");
  if (sbRun) sbRun.addEventListener("click", () => { readSandboxInputs(); runSandboxVerify(); });
  const sbEdge = root.querySelector("#sb-preset-edge");
  if (sbEdge) {
    sbEdge.addEventListener("click", () => {
      readSandboxInputs();
      state.sandboxDraft.invoice_amount = 149625.01;
      state.sandboxDraft.bl_shipped_date = "2026-12-09";
      state.sandboxDraft.bl_gross_weight = 4820;
      state.sandboxDraft.inv_hs = "8483.10.99";
      state.sandboxDraft.inv_goods = "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated";
      state.sandboxDraft.rodtep_present = true;
      state.sandboxDraft.bl_clean = true;
      runSandboxVerify();
    });
  }
  const sbClean = root.querySelector("#sb-preset-clean");
  if (sbClean) {
    sbClean.addEventListener("click", () => {
      readSandboxInputs();
      state.sandboxDraft.invoice_amount = 142500.0;
      state.sandboxDraft.bl_shipped_date = "2026-12-09";
      state.sandboxDraft.bl_gross_weight = 4820;
      state.sandboxDraft.inv_hs = "8483.10.99";
      state.sandboxDraft.inv_goods = "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated";
      state.sandboxDraft.rodtep_present = true;
      state.sandboxDraft.bl_clean = true;
      runSandboxVerify();
    });
  }

  // API console handlers
  root.querySelectorAll("[data-run-api]").forEach((btn) => {
    btn.addEventListener("click", () => runApiConsoleCall(btn.dataset.runApi));
  });
  root.querySelectorAll("[data-sdk-lang]").forEach((btn) => {
    btn.addEventListener("click", () => { state.apiSnippetLang = btn.dataset.sdkLang; render(); });
  });
  const copyResp = root.querySelector("#api-copy-resp");
  if (copyResp) copyResp.addEventListener("click", () => copyBtnFeedback(copyResp, JSON.stringify(state.apiConsoleResult?.json || {}, null, 2)));
  const copySnip = root.querySelector("#api-copy-snippet");
  if (copySnip) copySnip.addEventListener("click", () => copyBtnFeedback(copySnip, getSdkSnippet(state.apiSnippetLang)));
}

// ---------------------------------------------------------------------------
// Global Command Palette (Native <dialog>, Ctrl+K / Cmd+K)
// ---------------------------------------------------------------------------
const COMMANDS = [
  { group: "Navigate", label: "Port Overview", hint: "/", run: () => setRoute("/") },
  { group: "Navigate", label: "Pre-Audit Workbench", hint: "/workbench", run: () => setRoute("/workbench") },
  { group: "Navigate", label: "Document Vault & SHA-256", hint: "/documents", run: () => setRoute("/documents") },
  { group: "Navigate", label: "Rule Engine & Boundary Sandbox", hint: "/rules", run: () => setRoute("/rules") },
  { group: "Navigate", label: "API Console & Security Posture", hint: "/api-console", run: () => setRoute("/api-console") },
  { group: "Actions", label: "Load Pune 4-Trap Sample Packet", hint: "4 PDFs", run: () => loadSamplePacket("trapped", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Load Clean Compliant Packet (0 Traps)", hint: "CLEAR", run: () => loadSamplePacket("clean", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Preview PDF: Bill of Lading", hint: "04_Bill_of_Lading.pdf", run: () => { state.vaultPdfFile = "04_Bill_of_Lading.pdf"; setRoute("/documents"); } },
  { group: "Actions", label: "Download Bank/CHA Amendment (.eml)", hint: "Draft", run: () => { const eff = getEffectiveMetrics(); if (eff) downloadEml(eff.emailDraft); } },
  { group: "Actions", label: "Print Compliance Dossier (A4)", hint: "Print", run: () => window.print() },
  { group: "API", label: "Run Live GET /api/rules", hint: "Console", run: () => { setRoute("/api-console"); runApiConsoleCall("rules"); } },
];

function openCommandPalette() {
  const dlg = document.getElementById("cmd-dialog");
  const inp = document.getElementById("cmd-input");
  if (!dlg || !inp) return;
  inp.value = "";
  renderCmdList("");
  if (!dlg.open) dlg.showModal();
  inp.focus();
}

function renderCmdList(query) {
  const list = document.getElementById("cmd-list");
  if (!list) return;
  const q = query.trim().toLowerCase();
  const matches = COMMANDS.filter((c) => !q || `${c.group} ${c.label} ${c.hint}`.toLowerCase().includes(q));
  list.innerHTML = matches
    .map(
      (c, idx) => `
      <li>
        <button type="button" data-cmd-idx="${idx}" class="w-full min-h-[42px] px-3 py-2 rounded-md text-left hover:bg-navy-soft flex items-center justify-between gap-2 text-sm text-navy">
          <span><span class="font-mono text-[10px] uppercase text-slate-600 mr-2">${escapeHtml(c.group)}</span>${escapeHtml(c.label)}</span>
          <span class="font-mono text-[11px] text-slate-600">${escapeHtml(c.hint)}</span>
        </button>
      </li>`
    )
    .join("") || `<li class="p-4 text-xs text-slate-600 text-center">No matching commands.</li>`;

  list.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cmd = matches[Number(btn.dataset.cmdIdx)];
      document.getElementById("cmd-dialog")?.close();
      if (cmd) cmd.run();
    });
  });
}

// Closedby fallback for browsers lacking <dialog closedby="any">
function installClosedByFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e, d) => {
    const r = d.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((d) => {
    let downOutside = false;
    d.addEventListener("pointerdown", (e) => { downOutside = outside(e, d); });
    d.addEventListener("pointerup", (e) => { if (downOutside && outside(e, d)) d.close(); });
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
document.addEventListener("DOMContentLoaded", () => {
  installClosedByFallback();

  // Persistent rail/drawer nav links
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      setRoute(el.getAttribute("data-nav"));
    });
  });
  document.querySelectorAll("[data-quick-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mobileDialog = document.getElementById("mobile-nav-dialog");
      if (mobileDialog && mobileDialog.open) mobileDialog.close();
      loadSamplePacket(btn.dataset.quickScenario);
    });
  });
  document.querySelectorAll("[data-open-cmd]").forEach((btn) => btn.addEventListener("click", openCommandPalette));
  document.getElementById("topbar-print-btn")?.addEventListener("click", () => window.print());
  const cmdInput = document.getElementById("cmd-input");
  cmdInput?.addEventListener("input", (e) => renderCmdList(e.target.value));
  cmdInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const first = document.querySelector("#cmd-list [data-cmd-idx]");
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });
  // Mobile menu fallback if Invoker Commands unsupported
  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    document.getElementById("mobile-menu-btn")?.addEventListener("click", () => {
      document.getElementById("mobile-nav-dialog")?.showModal();
    });
  }

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandPalette();
    }
  });
  window.addEventListener("popstate", () => {
    state.route = normalizeRoute(window.location.pathname);
    syncChrome();
    render();
  });

  syncChrome();
  render();
  fetchHealth();
  fetchRulesCatalog();
  loadSamplePacket("trapped");
});
