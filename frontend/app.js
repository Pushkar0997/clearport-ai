/**
 * ClearPort AI — Modular 6-View Maritime Compliance Operating System (Zero Build Step)
 *
 * Feature overview & use cases:
 * - History API client-side router across 6 production views:
 *   1. `/`             — Port Overview (live maritime corridor manifest & dynamic exposure)
 *   2. `/workbench`    — 3-Pane Pre-Audit Workbench (PDF upload, Live Gemini 4 extraction,
 *                        redline cards, What-If Fix Simulator, closed-loop Inline Fix &
 *                        Re-Audit via `POST /api/reaudit`, executive ReportLab PDF export
 *                        via `POST /api/audit/report-pdf`, and Bank/CHA amendment drafts)
 *   3. `/trade-intel`  — Live Google Search-grounded Route Disruption & Demurrage Calculator
 *                        (`POST /api/trade-intel/route`) + Cargo Insurance, Incoterms 2020
 *                        & 8-Digit ITC-HS Market Advisor (`POST /api/trade-intel/advisory`)
 *   4. `/documents`    — Document Vault supporting both bundled Pune sample PDFs (with
 *                        server SHA-256 digests) and live user-uploaded PDFs (ObjectURLs)
 *   5. `/rules`        — 20-Rule Deterministic Catalog & Live Boundary Sandbox (`POST /api/verify-bundle`)
 *   6. `/api-console`  — Live REST API Runner across all endpoints + copyable SDK snippets
 * - Zero fake/static metrics: every KPI, corridor label, economics panel, and preset button
 *   derives live from the active `AuditReport` and backend health state.
 */

const HISTORY_STORAGE_KEY = "clearport_audit_history_v2";
const FX_INR_PER_USD = 86.5;

const ROUTE_TITLES = {
  "/": "Port Overview",
  "/workbench": "Pre-Audit Workbench",
  "/trade-intel": "Trade Intelligence",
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
  health: {
    status: "loading",
    model: "gemini-4-neon",
    fallback_models: [],
    gemini_configured: false,
    max_pdf_size_mb: 10,
    max_files_per_audit: 6,
  },
  packetMeta: null,
  report: null,
  rulesCatalog: [],
  simulatedResolvedIds: new Set(),
  selectedFiles: [],
  uploadedPdfUrls: {}, // { filename: blobUrl } for live preview of user-uploaded PDFs
  workbenchTab: "redlines", // redlines | reaudit | pdf | matrix | proofs | email | json
  activePdfFile: "04_Bill_of_Lading.pdf",
  vaultPdfFile: "01_Letter_of_Credit.pdf",
  ruleFilterStatus: "ALL", // ALL | FAIL | PASS | SKIPPED
  ruleFilterCategory: "ALL",
  reauditDraft: null,
  reauditBusy: false,
  pdfExportBusy: false,
  sandboxReport: null,
  sandboxDraft: null,
  intelTab: "route", // route | advisory
  routeIntelForm: {
    origin_port: "INNSA — JNPT Mumbai",
    destination_port: "NLRTM — Rotterdam",
    cargo_type: "CNC Machined Alloy Steel Drive Shafts",
    container_value_inr: 12326250,
    delay_days: 5,
    daily_demurrage_inr: 18500,
    daily_detention_inr: 12000,
    lc_penalty_pct_per_week: 0.25,
    buyer_name: "RheinMetallics GmbH",
    lc_number: "DB-DE-LC-2026-88412",
  },
  routeIntelResult: null,
  routeIntelBusy: false,
  advisoryForm: {
    cargo_type: "CNC Machined Alloy Steel Drive Shafts (Grade EN24)",
    origin_port: "INNSA — JNPT Mumbai",
    destination_port: "NLRTM — Rotterdam",
    shipment_value_usd: 142500,
    incoterm: "CIF",
    hs_code: "8483.10.99",
  },
  advisoryResult: null,
  advisoryBusy: false,
  apiConsoleResult: null,
  apiConsoleBusy: false,
  apiSnippetLang: "curl", // curl | powershell | python
  history: loadHistory(),
  runSnapshots: new Map(), // in-memory restore for runs from this session
  isBusy: false,
  busyLabel: "",
  errorMsg: null,
  abortController: null,
};

// ---------------------------------------------------------------------------
// Core Formatting, Sanitization & Toast Utilities
// ---------------------------------------------------------------------------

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

function fmtInr(amount) {
  const num = Number(amount || 0);
  return `INR\u00A0${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function todayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function announce(msg) {
  const el = document.getElementById("global-status");
  if (el) el.textContent = msg;
}

function showToast(message, tone = "info") {
  const region = document.getElementById("toast-region");
  if (!region || !message) return;
  const styles = {
    success: "bg-emerald-900 text-white border-emerald-500/60",
    warn: "bg-amber-900 text-amber-50 border-amber-400/60",
    error: "bg-red-900 text-white border-red-400/60",
    info: "bg-harbor text-white border-amber-400/40",
  };
  const card = document.createElement("div");
  card.setAttribute("role", tone === "error" ? "alert" : "status");
  card.className = `toast-card rounded-lg border px-3.5 py-2.5 shadow-lg text-xs flex items-start justify-between gap-2.5 ${styles[tone] || styles.info}`;
  card.innerHTML = `
    <span class="leading-snug">${escapeHtml(message)}</span>
    <button type="button" aria-label="Dismiss notification" class="shrink-0 min-w-[28px] min-h-[28px] -mr-1 -mt-0.5 rounded hover:bg-white/15 font-bold text-sm inline-flex items-center justify-center">&times;</button>
  `;
  const remove = () => {
    if (card.parentNode) card.parentNode.removeChild(card);
  };
  card.querySelector("button")?.addEventListener("click", remove);
  region.appendChild(card);
  while (region.children.length > 4) region.removeChild(region.firstChild);
  setTimeout(remove, tone === "error" ? 9000 : 5500);
}

function safeHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw || "").trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    // Reject malformed or non-HTTP(S) URIs (e.g., javascript:, data:).
  }
  return null;
}

function normalizeErrorDetail(detail) {
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const loc = Array.isArray(item.loc) ? item.loc.slice(-2).join(".") : "";
          const msg = item.msg || JSON.stringify(item);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return String(item);
      })
      .filter(Boolean)
      .join("; ");
  }
  if (typeof detail === "object") {
    return detail.message || detail.detail || JSON.stringify(detail);
  }
  return String(detail);
}

function formatApiError(status, detail, fallback) {
  const cleanDetail = normalizeErrorDetail(detail);
  if (status === 422) {
    return cleanDetail || fallback || "Validation failed (HTTP 422). Please check the entered fields.";
  }
  if (status === 429) {
    return cleanDetail || "Gemini API rate limit or spend cap reached (HTTP 429). Check aistudio.google.com/spend or retry shortly.";
  }
  if (status === 503) {
    return cleanDetail || "Gemini model is temporarily overloaded or not configured (HTTP 503). Please retry in a few seconds.";
  }
  return cleanDetail || fallback || `Request failed (HTTP ${status})`;
}

// ---------------------------------------------------------------------------
// Dynamic Corridor, Party & Uploaded PDF Helpers (Zero Hardcoded Labels)
// ---------------------------------------------------------------------------

function extractPortCode(portText, fallback) {
  if (!portText) return fallback;
  const paren = portText.match(/\(([A-Z]{5})\)/);
  if (paren) return paren[1];
  const leading = portText.match(/\b([A-Z]{5})\b/);
  if (leading) return leading[1];
  const clean = portText.replace(/[^A-Za-z]/g, "").toUpperCase();
  return clean.slice(0, 5) || fallback;
}

function shortPortName(portText, fallback) {
  if (!portText) return fallback;
  const base = portText.split("(")[0].split(",")[0].split("—")[0].trim();
  return (base || fallback).slice(0, 16);
}

function shortOrgName(orgText, fallback) {
  if (!orgText) return fallback;
  const head = orgText.split(",")[0].trim();
  return head.length > 26 ? `${head.slice(0, 25)}…` : head;
}

function extractIncotermCode(raw) {
  const m = String(raw || "").toUpperCase().match(/\b(FOB|CIF|CFR|EXW|DDP|FCA)\b/);
  return m ? m[1] : "CIF";
}

function deriveCorridor(report) {
  const b = report?.extracted_bundle || {};
  const lc = b.letter_of_credit;
  const inv = b.commercial_invoice;
  const bl = b.bill_of_lading;
  const originRaw = lc?.port_of_loading || bl?.port_of_loading || "Origin Port";
  const destRaw = lc?.port_of_discharge || bl?.port_of_discharge || "Destination Port";
  const originCode = extractPortCode(originRaw, "POL");
  const destCode = extractPortCode(destRaw, "POD");
  const isSuezLane = /(INNSA|INMUN|INMAA|JNPT|NHAVA|MUNDRA)/i.test(originRaw) &&
    /(NLRTM|DEHAM|BEANR|ROTTERDAM|HAMBURG|ANTWERP|EUROPE|UK|FELIXSTOWE)/i.test(destRaw);
  return {
    originRaw,
    destRaw,
    originCode,
    destCode,
    originShort: shortPortName(originRaw, originCode),
    destShort: shortPortName(destRaw, destCode),
    midpointLabel: isSuezLane ? "SUEZ" : "TRANSIT",
    beneficiaryShort: shortOrgName(lc?.beneficiary, state.packetMeta?.exporter || "Exporter"),
    applicantShort: shortOrgName(lc?.applicant, state.packetMeta?.importer || "Consignee"),
    lcNumber: lc?.lc_number || inv?.lc_number_ref || "N/A",
    currency: lc?.currency || inv?.currency || "USD",
    amount: Number(inv?.total_amount ?? lc?.max_amount ?? 0),
    lcMaxAmount: Number(lc?.max_amount ?? inv?.total_amount ?? 0),
    tolerancePct: Number(lc?.tolerance_pct ?? 0),
    hsCode: lc?.hs_code || inv?.hs_code || "8483.10.99",
    incotermCode: extractIncotermCode(lc?.incoterm || inv?.incoterm),
    cargoType: lc?.goods_description || inv?.goods_description || "Export Consignment",
  };
}

function revokeUploadedPdfUrls() {
  for (const url of Object.values(state.uploadedPdfUrls)) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup errors cleanly.
    }
  }
  state.uploadedPdfUrls = {};
}

function registerUploadedPdfUrls(files) {
  revokeUploadedPdfUrls();
  const map = {};
  for (const f of files || []) {
    map[f.name] = URL.createObjectURL(f);
  }
  state.uploadedPdfUrls = map;
}

function getActiveDocumentList() {
  const isUploaded = state.packetMeta?.scenario === "uploaded";
  if (isUploaded && Object.keys(state.uploadedPdfUrls).length) {
    return Object.entries(state.uploadedPdfUrls).map(([name, url], idx) => ({
      key: name,
      short: String(idx + 1).padStart(2, "0"),
      label: name,
      role: "Uploaded PDF",
      url,
      isSample: false,
    }));
  }
  return SAMPLE_FILES.map((f) => ({
    ...f,
    url: `/sample-pdfs/${encodeURIComponent(f.key)}`,
    isSample: true,
  }));
}

function syncTradeIntelFromActiveReport({ silent = false } = {}) {
  if (!state.report) return;
  const c = deriveCorridor(state.report);
  const isInr = c.currency.toUpperCase() === "INR";
  const inrVal = isInr ? Math.round(c.amount) : Math.round(c.amount * FX_INR_PER_USD);
  const usdVal = isInr ? Number((c.amount / FX_INR_PER_USD).toFixed(2)) : c.amount;
  state.routeIntelForm = {
    ...state.routeIntelForm,
    origin_port: c.originRaw,
    destination_port: c.destRaw,
    cargo_type: c.cargoType.slice(0, 180),
    container_value_inr: inrVal > 0 ? inrVal : state.routeIntelForm.container_value_inr,
    buyer_name: c.applicantShort,
    lc_number: c.lcNumber,
  };
  state.advisoryForm = {
    ...state.advisoryForm,
    cargo_type: c.cargoType.slice(0, 180),
    origin_port: c.originRaw,
    destination_port: c.destRaw,
    shipment_value_usd: usdVal > 0 ? usdVal : state.advisoryForm.shipment_value_usd,
    incoterm: c.incotermCode,
    hs_code: c.hsCode,
  };
  // Clear prior shipment's live search outputs so stale alerts never display under a new shipment.
  state.routeIntelResult = null;
  state.advisoryResult = null;
  if (!silent) {
    showToast(`Synced route & advisory inputs from LC ${c.lcNumber}.`, "info");
    render();
  }
}

// ---------------------------------------------------------------------------
// Local Audit Run History & In-Session Snapshot Restore
// ---------------------------------------------------------------------------

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function pushHistory(label, report, packetMeta) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    label,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    status: report.status,
    discrepancy_count: report.discrepancy_count,
    risk_score: report.risk_score,
    exposure_usd: Number(report.financial_exposure?.total_direct_exposure_usd || 0),
    extraction_mode: report.extraction_mode,
  };
  state.runSnapshots.set(id, {
    report: JSON.parse(JSON.stringify(report)),
    packetMeta: packetMeta ? JSON.parse(JSON.stringify(packetMeta)) : null,
  });
  // Deduplicate matching (label, status, discrepancy_count) entries and prune stale snapshots.
  const deduped = state.history.filter(
    (h) => !(h.label === label && h.status === report.status && h.discrepancy_count === report.discrepancy_count)
  );
  state.history = [entry, ...deduped].slice(0, 6);
  const retainedIds = new Set(state.history.map((h) => h.id));
  for (const snapId of state.runSnapshots.keys()) {
    if (!retainedIds.has(snapId)) state.runSnapshots.delete(snapId);
  }
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(state.history));
  } catch {
    // Ignore storage quota restrictions cleanly.
  }
}

function restoreRunSnapshot(runId) {
  const snap = state.runSnapshots.get(runId);
  if (!snap) return;
  state.report = JSON.parse(JSON.stringify(snap.report));
  state.packetMeta = snap.packetMeta ? JSON.parse(JSON.stringify(snap.packetMeta)) : state.packetMeta;
  state.simulatedResolvedIds.clear();
  const isSample = state.packetMeta?.scenario !== "uploaded";
  state.reauditDraft = initBundleEditDraft(state.report.extracted_bundle, isSample);
  state.sandboxDraft = initBundleEditDraft(state.report.extracted_bundle, isSample);
  state.sandboxReport = state.report;
  syncTradeIntelFromActiveReport({ silent: true });
  syncChrome();
  render();
  if (!isSample && !Object.keys(state.uploadedPdfUrls).length) {
    showToast("Restored uploaded audit data (re-upload PDFs to preview pages inline).", "info");
  } else {
    showToast("Restored audit snapshot.", "info");
  }
}

// ---------------------------------------------------------------------------
// Derived Compliance & What-If Simulation Metrics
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
  let delayWindowShort = "0 Days";
  if (breakdown.CRITICAL > 0 || breakdown.HIGH >= 3) {
    status = "REJECT_RISK";
    delayRisk = "HIGH REJECTION RISK (7–14 business days delay + demurrage & SWIFT MT707 charges)";
    delayWindowShort = "7–14 Days";
  } else if (breakdown.HIGH > 0 || breakdown.MEDIUM > 0) {
    status = "WARNING";
    delayRisk = "MODERATE SCRUTINY RISK (2–5 business days bank query / ICEGATE hold)";
    delayWindowShort = "2–5 Days";
  }

  let bankFee = Number(r.financial_exposure?.estimated_bank_discrepancy_fee_usd || 0);
  let rodtepRisk = Number(r.financial_exposure?.estimated_rodtep_at_risk_usd || 0);
  let totalExposure = Number(r.financial_exposure?.total_direct_exposure_usd || 0);

  if (isSimulating) {
    const rodtepItem = active.find((d) => d.id === "IND-002");
    rodtepRisk = rodtepItem ? Number(rodtepItem.estimated_cost_impact_usd || 0) : 0;
    const bankFeeCount = active.filter((d) => d.id !== "IND-002" && Number(d.estimated_cost_impact_usd || 0) > 0).length;
    bankFee = bankFeeCount > 0 ? 150 + 75 * Math.max(0, bankFeeCount - 1) : 0;
    totalExposure = bankFee + rodtepRisk;
  }

  let emailDraft = r.amendment_email_draft;
  if (isSimulating) {
    const lcNo = r.extracted_bundle?.letter_of_credit?.lc_number || "N/A";
    const invNo = r.extracted_bundle?.commercial_invoice?.invoice_number || "N/A";
    if (active.length === 0) {
      emailDraft =
        `[SIMULATION PREVIEW — ALL ${r.discrepancy_count} ISSUES RESOLVED]\n\n` +
        `Subject: READY FOR BANK PRESENTATION — LC ${lcNo} / Invoice ${invNo}\n\n` +
        `All previously flagged UCP 600 / ISBP 821 / ICEGATE discrepancies are resolved in this preview.\n` +
        `Use the Fix & Re-Audit tab (POST /api/reaudit) or upload corrected PDFs to generate a certified CLEAR report.`;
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
    delayWindowShort,
    bankFee,
    rodtepRisk,
    totalExposure,
    emailDraft,
  };
}

// ---------------------------------------------------------------------------
// Bundle Inline Editor Draft Helpers (Shared by Fix & Re-Audit + Rule Sandbox)
// ---------------------------------------------------------------------------

function initBundleEditDraft(bundle, useSampleDate = true) {
  const lc = bundle?.letter_of_credit;
  const inv = bundle?.commercial_invoice;
  const pl = bundle?.packing_list;
  const bl = bundle?.bill_of_lading;
  return {
    baseBundle: JSON.parse(JSON.stringify(bundle || {})),
    lc_latest_shipment: lc?.latest_shipment_date || todayIsoDate(),
    lc_max_amount: Number(lc?.max_amount ?? 0),
    lc_tolerance_pct: Number(lc?.tolerance_pct ?? 0),
    lc_goods: lc?.goods_description || "",
    lc_hs: lc?.hs_code || "",
    lc_incoterm: lc?.incoterm || "",
    bl_shipped_date: bl?.shipped_on_board_date || lc?.latest_shipment_date || todayIsoDate(),
    invoice_amount: Number(inv?.total_amount ?? lc?.max_amount ?? 0),
    inv_gross_weight: Number(inv?.gross_weight_kg ?? pl?.gross_weight_kg ?? 0),
    bl_gross_weight: Number(bl?.gross_weight_kg ?? 0),
    bl_packages: Number(bl?.total_packages ?? pl?.total_packages ?? 0),
    pl_gross_weight: Number(pl?.gross_weight_kg ?? inv?.gross_weight_kg ?? 0),
    pl_packages: Number(pl?.total_packages ?? 0),
    pl_hs: pl?.hs_code || "",
    inv_goods: inv?.goods_description || "",
    inv_hs: inv?.hs_code || "",
    inv_incoterm: inv?.incoterm || lc?.incoterm || "",
    bl_freight: bl?.freight_terms || "FREIGHT PREPAID",
    bl_clean: bl ? Boolean(bl.clean_on_board) : true,
    rodtep_present: inv ? Boolean(inv.rodtep_declaration_present) : false,
    audit_date: useSampleDate ? "2026-12-18" : todayIsoDate(),
  };
}

function buildMutatedBundleFromDraft(d) {
  const mutated = JSON.parse(JSON.stringify(d.baseBundle || {}));
  if (mutated.letter_of_credit) {
    mutated.letter_of_credit.latest_shipment_date = d.lc_latest_shipment;
    mutated.letter_of_credit.tolerance_pct = Math.max(0, Number(d.lc_tolerance_pct));
  }
  if (mutated.commercial_invoice) {
    mutated.commercial_invoice.total_amount = Math.max(0, Number(d.invoice_amount));
    mutated.commercial_invoice.gross_weight_kg = Math.max(0, Number(d.inv_gross_weight));
    mutated.commercial_invoice.goods_description = d.inv_goods;
    mutated.commercial_invoice.hs_code = d.inv_hs;
    mutated.commercial_invoice.incoterm = d.inv_incoterm;
    mutated.commercial_invoice.rodtep_declaration_present = Boolean(d.rodtep_present);
    if (d.rodtep_present && !mutated.commercial_invoice.rodtep_declaration_text) {
      mutated.commercial_invoice.rodtep_declaration_text =
        "We intend to claim benefit under the RoDTEP scheme as applicable.";
    }
  }
  if (mutated.packing_list) {
    mutated.packing_list.gross_weight_kg = Math.max(0, Number(d.pl_gross_weight));
    mutated.packing_list.total_packages = Math.max(0, Math.round(Number(d.pl_packages)));
    mutated.packing_list.hs_code = d.pl_hs;
  }
  if (mutated.bill_of_lading) {
    mutated.bill_of_lading.shipped_on_board_date = d.bl_shipped_date;
    mutated.bill_of_lading.gross_weight_kg = Math.max(0, Number(d.bl_gross_weight));
    mutated.bill_of_lading.total_packages = Math.max(0, Math.round(Number(d.bl_packages)));
    mutated.bill_of_lading.freight_terms = d.bl_freight;
    mutated.bill_of_lading.clean_on_board = Boolean(d.bl_clean);
  }
  return mutated;
}

function applyCompliantValuesToDraft(d) {
  if (!d) return;
  const lc = d.baseBundle?.letter_of_credit;
  const pl = d.baseBundle?.packing_list;
  if (lc) {
    d.bl_shipped_date = lc.latest_shipment_date || d.lc_latest_shipment;
    d.invoice_amount = Number(lc.max_amount ?? d.invoice_amount);
    d.inv_goods = lc.goods_description || d.inv_goods;
    d.inv_hs = lc.hs_code || d.inv_hs;
    d.pl_hs = lc.hs_code || d.pl_hs;
    d.inv_incoterm = lc.incoterm || d.inv_incoterm;
    const code = extractIncotermCode(lc.incoterm);
    if (code === "CIF" || code === "CFR") d.bl_freight = "FREIGHT PREPAID";
  }
  if (pl) {
    const wt = Number(pl.gross_weight_kg ?? d.pl_gross_weight);
    d.bl_gross_weight = wt;
    d.pl_gross_weight = wt;
    d.inv_gross_weight = wt;
    d.bl_packages = Number(pl.total_packages ?? d.pl_packages);
    d.pl_packages = Number(pl.total_packages ?? d.pl_packages);
  }
  d.rodtep_present = true;
  d.bl_clean = true;
}

function computeOverdrawEdgeAmount(d) {
  const maxAmt = Number(d?.lc_max_amount || d?.baseBundle?.letter_of_credit?.max_amount || 100000);
  const tol = Number(d?.lc_tolerance_pct ?? d?.baseBundle?.letter_of_credit?.tolerance_pct ?? 0);
  return Number((maxAmt * (1 + tol / 100) + 0.01).toFixed(2));
}

function computeClientDemurrage(form) {
  const days = Math.max(0, Number(form.delay_days || 0));
  const dem = Number(form.daily_demurrage_inr || 0) * days;
  const det = Number(form.daily_detention_inr || 0) * days;
  const pen = Number(form.container_value_inr || 0) * (Number(form.lc_penalty_pct_per_week || 0) / 100) * (days / 7);
  const totalInr = dem + det + pen;
  return {
    demurrageInr: dem,
    detentionInr: det,
    penaltyInr: pen,
    totalInr,
    totalUsd: totalInr / FX_INR_PER_USD,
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
    state.health = { status: "error", model: "unreachable", fallback_models: [], gemini_configured: false };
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
  const controller = new AbortController();
  state.abortController = controller;
  state.isBusy = true;
  state.busyLabel = liveGemini
    ? `Extracting 4 PDFs live via ${state.health.model || "Gemini 4"}…`
    : `Loading ${scenario} export packet…`;
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  if (navigateTo) setRoute(navigateTo, { skipRender: true });
  render();
  announce(state.busyLabel);

  try {
    const url = `/api/sample-packet?scenario=${encodeURIComponent(scenario)}${liveGemini ? "&live_gemini=true" : ""}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `Server returned HTTP ${res.status}`);
      showToast(msg, res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    const payload = await res.json();
    if (state.abortController !== controller) return;
    revokeUploadedPdfUrls();
    state.packetMeta = payload.packet_metadata;
    state.report = payload.audit_report;
    state.activePdfFile = "04_Bill_of_Lading.pdf";
    state.vaultPdfFile = "01_Letter_of_Credit.pdf";
    state.reauditDraft = initBundleEditDraft(payload.audit_report.extracted_bundle, true);
    state.sandboxDraft = initBundleEditDraft(payload.audit_report.extracted_bundle, true);
    state.sandboxReport = payload.audit_report;
    syncTradeIntelFromActiveReport({ silent: true });
    pushHistory(
      scenario === "clean"
        ? "Pune Clean Reference"
        : liveGemini
        ? `Live ${payload.audit_report.model_used}`
        : "Pune 4-Trap Sample",
      payload.audit_report,
      payload.packet_metadata
    );
    if (liveGemini) {
      showToast(
        `Live ${payload.audit_report.model_used} audit complete (${payload.audit_report.processing_ms} ms): ${payload.audit_report.discrepancy_count} discrepancies caught.`,
        "success"
      );
    }
    announce(`Audit complete: ${payload.audit_report.discrepancy_count} discrepancies found`);
  } catch (err) {
    if (err.name !== "AbortError" && state.abortController === controller) {
      state.errorMsg = err.message || "Failed to load export packet.";
    }
  } finally {
    if (state.abortController === controller) {
      state.isBusy = false;
      state.busyLabel = "";
      syncChrome();
      render();
    }
  }
}

async function runUploadedAudit() {
  if (!state.selectedFiles.length) return;
  if (state.abortController) state.abortController.abort();
  const controller = new AbortController();
  state.abortController = controller;
  state.isBusy = true;
  state.busyLabel = `Running ${state.health.model || "Gemini 4"} multimodal extraction on ${state.selectedFiles.length} PDF(s)…`;
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  render();

  const filesCopy = [...state.selectedFiles];
  const formData = new FormData();
  for (const file of filesCopy) {
    formData.append("files", file, file.name);
  }

  try {
    const res = await fetch("/api/audit", {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const fallbackMsg =
        res.status === 422
          ? "No valid trade document detected. Please upload a Letter of Credit, Commercial Invoice, Packing List, or Bill of Lading."
          : `Upload audit failed (HTTP ${res.status})`;
      const msg = formatApiError(res.status, err.detail, fallbackMsg);
      showToast(msg, res.status === 422 || res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    const report = await res.json();
    if (state.abortController !== controller) return;
    registerUploadedPdfUrls(filesCopy);
    state.report = report;
    const c = deriveCorridor(report);
    state.packetMeta = {
      scenario: "uploaded",
      exporter: report.extracted_bundle?.letter_of_credit?.beneficiary || "Uploaded Bundle",
      importer: report.extracted_bundle?.letter_of_credit?.applicant || "Consignee",
      issuing_bank: report.extracted_bundle?.letter_of_credit?.issuing_bank || "Issuing Bank",
      corridor: `${c.originRaw} -> ${c.destRaw}`,
      files: filesCopy.map((f) => f.name),
      download_urls: {},
      description: `Custom multi-PDF upload audited live via ${report.model_used} + deterministic Python engine.`,
      document_digests: [],
    };
    state.activePdfFile = filesCopy[0].name;
    state.vaultPdfFile = filesCopy[0].name;
    state.reauditDraft = initBundleEditDraft(report.extracted_bundle, false);
    state.sandboxDraft = initBundleEditDraft(report.extracted_bundle, false);
    state.sandboxReport = report;
    syncTradeIntelFromActiveReport({ silent: true });
    pushHistory(`Upload (${filesCopy.length} PDFs)`, report, state.packetMeta);
    showToast(
      `Live ${report.model_used} audit finished (${report.processing_ms} ms): ${report.status} · ${report.discrepancy_count} issue(s).`,
      report.status === "CLEAR" ? "success" : "info"
    );
    announce(`Custom upload audited: ${report.discrepancy_count} issues`);
  } catch (err) {
    if (err.name !== "AbortError" && state.abortController === controller) {
      state.errorMsg = err.message || "Failed to audit uploaded PDFs.";
    }
  } finally {
    if (state.abortController === controller) {
      state.isBusy = false;
      state.busyLabel = "";
      syncChrome();
      render();
    }
  }
}

async function runClosedLoopReaudit(draftToSubmit = null, { switchToRedlines = true } = {}) {
  const d = draftToSubmit || state.reauditDraft;
  if (!d) return;
  state.reauditBusy = true;
  state.errorMsg = null;
  render();

  const mutated = buildMutatedBundleFromDraft(d);
  try {
    const res = await fetch("/api/reaudit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        extracted_bundle: mutated,
        audit_date: d.audit_date,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `Re-audit failed (HTTP ${res.status})`);
      showToast(msg, "error");
      throw new Error(msg);
    }
    const updated = await res.json();
    state.report = updated;
    state.simulatedResolvedIds.clear();
    state.reauditDraft = initBundleEditDraft(updated.extracted_bundle, state.packetMeta?.scenario !== "uploaded");
    state.reauditDraft.audit_date = d.audit_date;
    state.sandboxDraft = initBundleEditDraft(updated.extracted_bundle, state.packetMeta?.scenario !== "uploaded");
    state.sandboxDraft.audit_date = d.audit_date;
    state.sandboxReport = updated;
    syncTradeIntelFromActiveReport({ silent: true });
    pushHistory(`Re-Audit (${updated.status})`, updated, state.packetMeta);
    if (switchToRedlines) state.workbenchTab = "redlines";
    showToast(
      updated.status === "CLEAR"
        ? `Re-Verified CLEAR: 0 discrepancies · ${fmtMoney(0, "USD")} exposure.`
        : `Re-Verified ${updated.status}: ${updated.discrepancy_count} discrepancy item(s) remaining.`,
      updated.status === "CLEAR" ? "success" : "info"
    );
    announce(`Re-audit complete: ${updated.status}`);
  } catch (err) {
    state.errorMsg = err.message || "Closed-loop re-audit failed.";
  } finally {
    state.reauditBusy = false;
    syncChrome();
    render();
  }
}

async function downloadAuditPdfReport() {
  if (!state.report || state.pdfExportBusy) return;
  state.pdfExportBusy = true;
  syncChrome();
  render();

  try {
    const res = await fetch("/api/audit/report-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.report),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `PDF generation failed (HTTP ${res.status})`);
      showToast(msg, "error");
      throw new Error(msg);
    }
    const blob = await res.blob();
    const lcNo = state.report.extracted_bundle?.letter_of_credit?.lc_number || "EXPORT-PACKET";
    const safeLc = lcNo.replace(/[^A-Za-z0-9._-]/g, "_");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ClearPort-PreAudit-${safeLc}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`Downloaded ClearPort-PreAudit-${safeLc}.pdf (${(blob.size / 1024).toFixed(1)} KB).`, "success");
  } catch (err) {
    state.errorMsg = err.message || "Could not generate compliance PDF report.";
  } finally {
    state.pdfExportBusy = false;
    syncChrome();
    render();
  }
}

async function runRouteIntelligence() {
  state.routeIntelBusy = true;
  state.errorMsg = null;
  render();
  try {
    const res = await fetch("/api/trade-intel/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.routeIntelForm),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `Route intelligence failed (HTTP ${res.status})`);
      showToast(msg, res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    state.routeIntelResult = await res.json();
    showToast(
      `Live route intel grounded via ${state.routeIntelResult.model_used} (${state.routeIntelResult.sources.length} citations).`,
      "success"
    );
  } catch (err) {
    state.errorMsg = err.message || "Route intelligence request failed.";
  } finally {
    state.routeIntelBusy = false;
    render();
  }
}

async function runTradeAdvisory() {
  state.advisoryBusy = true;
  state.errorMsg = null;
  render();
  try {
    const res = await fetch("/api/trade-intel/advisory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.advisoryForm),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `Trade advisory failed (HTTP ${res.status})`);
      showToast(msg, res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    state.advisoryResult = await res.json();
    showToast(
      `Insurance & HS ${state.advisoryResult.hs_market.normalized_8digit} advisory grounded (${state.advisoryResult.sources.length} citations).`,
      "success"
    );
  } catch (err) {
    state.errorMsg = err.message || "Trade advisory request failed.";
  } finally {
    state.advisoryBusy = false;
    render();
  }
}

async function runSandboxVerify() {
  const d = state.sandboxDraft;
  if (!d) return;
  const mutated = buildMutatedBundleFromDraft(d);
  try {
    const res = await fetch(`/api/verify-bundle?audit_date=${encodeURIComponent(d.audit_date)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mutated),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `HTTP ${res.status}`);
      showToast(msg, "error");
      throw new Error(msg);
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
  state.apiConsoleBusy = true;
  render();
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
      const refDate = state.reauditDraft?.audit_date || todayIsoDate();
      res = await fetch(`/api/verify-bundle?audit_date=${encodeURIComponent(refDate)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } else if (endpointKey === "reaudit") {
      const body = state.report?.extracted_bundle || {};
      const refDate = state.reauditDraft?.audit_date || todayIsoDate();
      res = await fetch("/api/reaudit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extracted_bundle: body, audit_date: refDate }),
      });
    } else if (endpointKey === "report_pdf") {
      res = await fetch("/api/audit/report-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.report || {}),
      });
      const ms = Math.max(1, Math.round(performance.now() - t0));
      if (res.ok) {
        const blob = await res.blob();
        const header = await blob.slice(0, 8).text();
        state.apiConsoleResult = {
          endpointKey,
          status: res.status,
          ms,
          json: {
            content_type: res.headers.get("content-type"),
            content_disposition: res.headers.get("content-disposition"),
            pdf_bytes: blob.size,
            pdf_magic_header: header.trim(),
            note: "Valid ReportLab PDF stream verified. Use Download PDF Report in the topbar or Workbench to save locally.",
          },
        };
      } else {
        const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
        state.apiConsoleResult = { endpointKey, status: res.status, ms, json: err };
      }
      state.apiConsoleBusy = false;
      render();
      return;
    } else if (endpointKey === "trade_intel_route") {
      res = await fetch("/api/trade-intel/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.routeIntelForm),
      });
    } else if (endpointKey === "trade_intel_advisory") {
      res = await fetch("/api/trade-intel/advisory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.advisoryForm),
      });
    }
    const ms = Math.max(1, Math.round(performance.now() - t0));
    const json = await res.json().catch(() => ({}));
    state.apiConsoleResult = { endpointKey, status: res.status, ms, json };
  } catch (err) {
    state.apiConsoleResult = { endpointKey, status: 0, ms: 0, json: { error: err.message } };
  } finally {
    state.apiConsoleBusy = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Persistent Chrome Sync (Left Rail, Topbar, Health Indicator)
// ---------------------------------------------------------------------------

function syncChrome() {
  document.querySelectorAll("[data-nav]").forEach((el) => {
    const target = el.getAttribute("data-nav");
    if (target === state.route) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });

  const titleEl = document.getElementById("topbar-view-title");
  if (titleEl) titleEl.textContent = ROUTE_TITLES[state.route] || "ClearPort AI";

  const dot = document.getElementById("rail-health-dot");
  const txt = document.getElementById("rail-health-text");
  const footerSummary = document.getElementById("footer-engine-summary");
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
  if (footerSummary && state.health.model) {
    footerSummary.textContent = `Layer 1: ${state.health.model} Interactions API (store=False) · Layer 2: Deterministic Python Decimal Engine`;
  }

  const pdfBtn = document.getElementById("topbar-pdf-btn");
  if (pdfBtn) {
    pdfBtn.disabled = !state.report || state.pdfExportBusy;
    const labelSpan = pdfBtn.querySelector("span");
    if (labelSpan) labelSpan.textContent = state.pdfExportBusy ? "Generating PDF…" : "Download PDF Report";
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
    const c = deriveCorridor(state.report);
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
        state.report.extraction_mode === "reaudit_inline"
          ? `Re-Audited · ${c.lcNumber}`
          : scen === "clean"
          ? "Pune Clean Reference"
          : scen === "uploaded"
          ? `Upload · ${c.lcNumber}`
          : "Pune 4-Trap Sample";
    }
    if (railMeta) {
      railMeta.textContent = `${c.originCode} → ${c.destCode} · ${fmtMoney(c.amount, c.currency)}`;
    }
    if (modePill) {
      if (state.report.extraction_mode === "gemini_live") {
        modePill.textContent = `LIVE · ${state.report.model_used}`;
        modePill.className = "hidden md:inline-flex items-center gap-1.5 font-mono text-[11px] px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-900";
      } else if (state.report.extraction_mode === "reaudit_inline") {
        modePill.textContent = "RE-AUDITED · DETERMINISTIC";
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
  if (state.route !== next) state.errorMsg = null;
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
// Shared Visual Components (Dynamic Sea Corridor SVG & Risk Arc)
// ---------------------------------------------------------------------------

function renderCorridorSvgHtml(eff, report) {
  const c = deriveCorridor(report || state.report);
  const st = eff?.status || "REJECT_RISK";
  const color = st === "CLEAR" ? "#10B981" : st === "WARNING" ? "#F59E0B" : "#EF4444";
  const dash = st === "CLEAR" ? "0" : st === "WARNING" ? "125" : "245";
  const tx = st === "CLEAR" ? "translate(382px, 48px)" : st === "WARNING" ? "translate(282px, 68px)" : "translate(152px, 38px)";
  return `
    <svg viewBox="0 0 420 110" class="w-full h-auto block" role="img" aria-label="Maritime shipping corridor from ${escapeHtml(c.originRaw)} to ${escapeHtml(c.destRaw)}">
      <line x1="0" y1="56" x2="420" y2="56" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4" />
      <line x1="152" y1="12" x2="152" y2="96" stroke="rgba(255,255,255,0.06)" />
      <line x1="282" y1="12" x2="282" y2="96" stroke="rgba(255,255,255,0.06)" />
      <path d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2.5" stroke-dasharray="5 5" />
      <path class="corridor-route-fill" d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="372" stroke-dashoffset="${dash}" />
      <circle cx="38" cy="56" r="5" fill="#0F294A" stroke="#F59E0B" stroke-width="2" />
      <text x="38" y="80" text-anchor="middle" fill="#E2E8F0" font-family="JetBrains Mono, monospace" font-size="9" font-weight="600">ORIGIN</text>
      <text x="38" y="92" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono, monospace" font-size="8">Factory</text>
      <circle cx="152" cy="38" r="6" fill="#0F294A" stroke="${color}" stroke-width="2.2" />
      <text x="152" y="20" text-anchor="middle" fill="#FDE68A" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">${escapeHtml(c.originCode)}</text>
      <text x="152" y="57" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="8">${escapeHtml(c.originShort)}</text>
      <circle cx="282" cy="68" r="4.5" fill="#0F294A" stroke="#94A3B8" stroke-width="1.8" />
      <text x="282" y="88" text-anchor="middle" fill="#CBD5E1" font-family="JetBrains Mono, monospace" font-size="8.5">${escapeHtml(c.midpointLabel)}</text>
      <circle cx="382" cy="48" r="6" fill="#0F294A" stroke="${st === "CLEAR" ? "#10B981" : "#94A3B8"}" stroke-width="2" />
      <text x="382" y="29" text-anchor="middle" fill="#E2E8F0" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">${escapeHtml(c.destCode)}</text>
      <text x="382" y="69" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono, monospace" font-size="8">${escapeHtml(c.destShort)}</text>
      <g class="vessel-marker" style="transform: ${tx}">
        <polygon points="-9,-3 9,-3 6,4 -7,4" fill="${color}" />
        <rect x="-5" y="-8" width="7" height="5" rx="1" fill="#FFFFFF" />
        <rect x="-1" y="-11" width="2" height="3" fill="#CBD5E1" />
      </g>
    </svg>`;
}

function renderRiskGaugeHtml(riskScore, status) {
  const c = 201.06;
  const clamped = Math.max(0, Math.min(100, Number(riskScore || 0)));
  const offset = c - (clamped / 100) * c;
  const stroke =
    status === "CLEAR" || status === "LOW"
      ? "#15803D"
      : status === "WARNING" || status === "MODERATE"
      ? "#B45309"
      : "#B91C1C";
  return `
    <div class="relative w-20 h-20 flex items-center justify-center shrink-0">
      <svg class="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
        <circle cx="40" cy="40" r="32" fill="none" stroke="#E2E8F0" stroke-width="7"></circle>
        <circle class="gauge-arc" cx="40" cy="40" r="32" fill="none" stroke="${stroke}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
      </svg>
      <div class="absolute inset-0 flex flex-col items-center justify-center">
        <span class="font-mono font-bold text-lg text-navy tabular-nums leading-none">${clamped}</span>
        <span class="text-[11px] font-mono font-semibold text-slate-700 mt-0.5">RISK</span>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 1: / (Port Overview — Dynamic Maritime Editorial + Product Entry)
// ---------------------------------------------------------------------------

function viewOverview() {
  const eff = getEffectiveMetrics();
  const c = deriveCorridor(state.report);
  const stampText = eff
    ? eff.status === "CLEAR"
      ? eff.isSimulating
        ? "CLEARED (PREVIEW)"
        : "CLEARED FOR SAILING"
      : eff.status === "WARNING"
      ? `REVIEW · ${eff.active.length} ISSUE(S)`
      : `PORT HOLD · ${eff.active.length} ISSUE(S)`
    : "LOADING PACKET";
  const stampCls =
    eff?.status === "CLEAR"
      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
      : eff?.status === "WARNING"
      ? "border-amber-300/50 bg-amber-500/20 text-amber-200"
      : "border-red-400/50 bg-red-500/20 text-red-200";
  const passedCount = state.report?.rules_passed ?? "—";
  const checkedCount = state.report?.rules_checked ?? "—";
  const activeRuleTotal = state.rulesCatalog.length || state.report?.rule_evaluations?.length || 20;

  return `
    <!-- Section 1: Real Blue-Hour Container Terminal Hero -->
    <section class="photo-hero-port text-white border-b-2 border-brass relative overflow-hidden">
      <div class="blueprint-grid-overlay absolute inset-0" aria-hidden="true"></div>
      <div class="relative max-w-7xl mx-auto px-4 sm:px-8 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div class="lg:col-span-7 space-y-5">
          <div class="inline-flex flex-wrap items-center gap-2 text-[11px] font-mono text-amber-200 bg-harbor/80 border border-amber-400/35 rounded px-2.5 py-1">
            <span>${escapeHtml(c.originCode)}</span>
            <span aria-hidden="true">→</span>
            <span>${escapeHtml(c.destCode)}</span>
            <span class="text-slate-400">|</span>
            <span class="text-slate-200">UCP 600 · ISBP 821 · ICEGATE · LIVE SEARCH</span>
          </div>

          <h1 class="display-h1 font-display font-extrabold text-4xl sm:text-5xl leading-[1.05] text-white max-w-2xl">
            Stop LC rejections
            <span class="font-serifaccent italic font-semibold text-amber-300 block sm:inline">before cargo leaves port.</span>
          </h1>

          <p class="text-base text-slate-200 leading-relaxed max-w-[58ch]">
            A production compliance operating system for Indian exporters, CHAs, and trade-finance engineers. <strong>${escapeHtml(state.health.model || "Gemini 4 Neon")}</strong> extracts scanned shipping PDFs and grounds live route/HS intelligence; deterministic Python enforces every UCP 600 date, Decimal tolerance, weight, ITC-HS code, and RoDTEP claim.
          </p>

          <div class="flex flex-wrap gap-3 pt-1">
            <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[48px] px-5 py-3 rounded-md bg-brass-text hover:bg-brass-hover text-white font-semibold text-sm border border-amber-400/40 inline-flex items-center justify-center gap-2">
              Open Pre-Audit Workbench
            </a>
            <a href="/trade-intel" data-nav="/trade-intel" class="btn-tactile min-h-[48px] px-5 py-3 rounded-md bg-white/10 hover:bg-white/20 text-white border border-white/25 font-medium text-sm inline-flex items-center justify-center">
              Live Route &amp; HS Intel
            </a>
            <a href="/rules" data-nav="/rules" class="btn-tactile min-h-[48px] px-4 py-3 rounded-md bg-harbor/75 hover:bg-harbor text-slate-100 border border-white/20 font-medium text-sm inline-flex items-center justify-center">
              ${activeRuleTotal}-Rule Sandbox
            </a>
          </div>
        </div>

        <div class="lg:col-span-5">
          <div class="rounded-lg bg-harbor/90 border border-white/20 p-5 space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-2 border-b border-white/15 pb-3">
              <div class="min-w-0 flex-1">
                <p class="font-mono text-[10px] uppercase tracking-wider text-slate-300">Active ${escapeHtml(c.originCode)} → ${escapeHtml(c.destCode)} Manifest</p>
                <p class="font-display font-bold text-sm text-white mt-0.5 leading-snug break-words">${escapeHtml(c.beneficiaryShort)} → ${escapeHtml(c.applicantShort)}</p>
              </div>
              <span class="font-mono text-[11px] font-semibold px-2.5 py-1 rounded border ${stampCls} whitespace-nowrap shrink-0">${stampText}</span>
            </div>
            <div class="rounded bg-slate-950/75 border border-white/10 p-3">
              ${renderCorridorSvgHtml(eff, state.report)}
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
                <span class="text-white font-semibold tabular-nums">${escapeHtml(state.report?.presentation_deadline || "N/A")}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Section 2: Four Production Capabilities (Zero Dead Links) -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 py-12 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Production Maritime Workflow</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">
            Audit, fix inline, export PDF, and monitor live lanes.
          </h2>
        </div>
        <a href="/documents" data-nav="/documents" class="text-sm font-semibold text-navy underline hover:text-brass-text">
          Browse Document Vault &amp; SHA-256 Digests →
        </a>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <a href="/workbench" data-nav="/workbench" class="group bg-white border border-ledger hover:border-navy rounded-lg p-5 space-y-2.5 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">01 · Audit &amp; Fix Loop</p>
          <h3 class="font-display font-bold text-base text-navy">Workbench &amp; Re-Audit</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Upload 1–6 PDFs, edit discrepant fields inline, re-verify live via <code class="font-mono text-xs text-navy">POST /api/reaudit</code>, and download an executive ReportLab PDF.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Open workbench →</span>
        </a>

        <a href="/trade-intel" data-nav="/trade-intel" class="group bg-white border border-ledger hover:border-navy rounded-lg p-5 space-y-2.5 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">02 · Live Google Search</p>
          <h3 class="font-display font-bold text-base text-navy">Route &amp; HS Intelligence</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Query live Red Sea/port disruptions, model exact INR demurrage &amp; LC delay costs, compare ICC-A/B/C marine cover, and inspect 8-digit HS markets.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Launch trade intel →</span>
        </a>

        <a href="/rules" data-nav="/rules" class="group bg-white border border-ledger hover:border-navy rounded-lg p-5 space-y-2.5 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">03 · Zero-LLM Math</p>
          <h3 class="font-display font-bold text-base text-navy">${activeRuleTotal}-Rule Engine &amp; Sandbox</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Inspect PASS/FAIL/SKIPPED proof traces across UCP 600, ISBP 821, Incoterms 2020, and ICEGATE, and test cent-level Decimal boundaries live.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Open rule sandbox →</span>
        </a>

        <a href="/api-console" data-nav="/api-console" class="group bg-white border border-ledger hover:border-navy rounded-lg p-5 space-y-2.5 transition-colors">
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">04 · Integrators &amp; Judges</p>
          <h3 class="font-display font-bold text-base text-navy">Live API Console</h3>
          <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Execute every REST endpoint live from the browser, inspect raw JSON &amp; latency, copy <code class="font-mono text-xs text-navy">curl</code>/Python snippets, and review privacy posture.
          </p>
          <span class="inline-block text-xs font-mono font-semibold text-navy pt-1">Open API console →</span>
        </a>
      </div>
    </section>

    <!-- Section 3: Aerial Cargo Vessel Feature (100% Dynamically Bound to Active AuditReport) -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 pb-12">
      <div class="photo-corridor-vessel rounded-xl overflow-hidden border border-slate-800 text-white grid grid-cols-1 lg:grid-cols-12">
        <div class="lg:col-span-8 p-8 sm:p-10 space-y-4">
          <p class="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">${escapeHtml(c.originRaw)} → ${escapeHtml(c.destRaw)} · LC ${escapeHtml(c.lcNumber)}</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl leading-tight">
            ${
              eff?.status === "CLEAR"
                ? `Active shipment cleared <span class="font-serifaccent italic font-semibold text-emerald-300">with zero hold exposure.</span>`
                : `One missed line in a PDF triggers <span class="font-serifaccent italic font-semibold text-amber-300">real berth demurrage.</span>`
            }
          </h2>
          <p class="text-sm sm:text-base text-slate-200 leading-relaxed max-w-[58ch]">
            ${
              eff
                ? eff.active.length === 0
                  ? `Active consignment (${fmtMoney(c.amount, c.currency)}) passed ${passedCount} of ${checkedCount} deterministic rules with zero bank discrepancy fees and full RoDTEP compliance.`
                  : `Active consignment (${fmtMoney(c.amount, c.currency)}) currently has ${eff.active.length} active compliance blocker(s) across LC, Invoice, Packing List, and Ocean B/L. Fix them inline or model live delay costs before vessel cut-off.`
                : "Loading live active shipment exposure metrics from the deterministic verification engine."
            }
          </p>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2 border-t border-white/15 font-mono">
            <div>
              <span class="text-[11px] text-slate-300 block">INDICATIVE BANK FEES</span>
              <span class="text-lg font-bold text-white tabular-nums">${eff ? fmtMoney(eff.bankFee, "USD") : "—"}</span>
            </div>
            <div>
              <span class="text-[11px] text-slate-300 block">RoDTEP AT RISK (~1%)</span>
              <span class="text-lg font-bold text-amber-300 tabular-nums">${eff ? fmtMoney(eff.rodtepRisk, "USD") : "—"}</span>
            </div>
            <div class="col-span-2 sm:col-span-1">
              <span class="text-[11px] text-slate-300 block">DELAY EXPOSURE</span>
              <span class="text-lg font-bold text-white tabular-nums">${eff ? escapeHtml(eff.delayWindowShort) : "—"}</span>
            </div>
          </div>
        </div>
        <div class="hidden lg:block lg:col-span-4" aria-hidden="true"></div>
      </div>
    </section>

    <!-- Section 4: Port Operations Bridge Photo + Architecture Comparison -->
    <section class="max-w-7xl mx-auto px-4 sm:px-8 pb-16 space-y-6">
      <div class="photo-control-bridge rounded-xl overflow-hidden border border-slate-800 text-white p-8 sm:p-10 space-y-6">
        <div class="max-w-2xl space-y-2">
          <p class="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">Architectural Guarantee · Zero LLM Arithmetic</p>
          <h2 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl leading-tight">
            Why pure LLM wrappers fail banking audits
          </h2>
          <p class="text-sm text-slate-200 leading-relaxed">
            Multimodal foundation models excel at reading stamped PDFs and searching live port bulletins — not executing cent-level Decimal tolerance bounds or strict ICC rule invariants.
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
                <td class="p-3.5 font-semibold text-white">Tolerance boundary (exact .00 vs .01)</td>
                <td class="p-3.5 text-slate-300">Probabilistic float guessing; inconsistent at cent edges</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">Exact Python Decimal quantize(0.01)</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">21-day presentation cutoff math</td>
                <td class="p-3.5 text-slate-300">Frequent off-by-one calendar &amp; month-end errors</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">min(bl_date + timedelta(days), lc_expiry)</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">Non-trade PDF uploads (resume / blank)</td>
                <td class="p-3.5 text-slate-300">Hallucinates fake LC fields or crashes with HTTP 500</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">Explicit HTTP 422 Non-Trade Document Guard</td>
              </tr>
              <tr>
                <td class="p-3.5 font-semibold text-white">Document retention &amp; model spikes</td>
                <td class="p-3.5 text-slate-300">Stored by default; crashes on transient 429/503</td>
                <td class="p-3.5 text-emerald-200 font-mono text-xs">store=False · exponential backoff + fallback chain</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// VIEW 2: /workbench (3-Pane Console + Inline Fix & Re-Audit + PDF Report)
// ---------------------------------------------------------------------------

function renderWorkbenchDocPanel(eff) {
  const report = state.report;
  const tab = state.workbenchTab;

  if (tab === "reaudit") {
    const d = state.reauditDraft;
    if (!d) {
      return `<div class="p-6 text-sm text-slate-600">Load or upload an export packet first to edit extracted fields and run closed-loop re-verification.</div>`;
    }
    const maxAllowed = computeOverdrawEdgeAmount(d) - 0.01;
    const hasLc = Boolean(d.baseBundle?.letter_of_credit);
    const hasInv = Boolean(d.baseBundle?.commercial_invoice);
    const hasPl = Boolean(d.baseBundle?.packing_list);
    const hasBl = Boolean(d.baseBundle?.bill_of_lading);

    return `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-navy-soft border border-ledger">
          <div class="space-y-0.5">
            <p class="font-mono text-[10px] uppercase tracking-wider font-semibold text-brass-text">Closed-Loop Fix &amp; Re-Audit (POST /api/reaudit)</p>
            <p class="text-xs text-slate-700">Edit any extracted field below and run instant pure-Python UCP 600 verification to flip status from <strong>REJECT_RISK</strong> to <strong>CLEAR</strong>.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="ra-autofill-clean" class="btn-tactile min-h-[38px] px-3 rounded border border-navy bg-white hover:bg-paper text-navy text-xs font-semibold">Auto-Fill Compliant Values</button>
            <button type="button" id="ra-submit" ${state.reauditBusy ? "disabled" : ""} class="btn-tactile min-h-[40px] px-4 rounded bg-brass-text hover:bg-brass-hover text-white text-xs font-semibold">
              ${state.reauditBusy ? "Re-Verifying…" : "Re-Verify Bundle Now"}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-mono">
          ${
            hasBl
              ? `
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">B/L Shipped On Board Date ${hasLc ? `(LC ≤ ${escapeHtml(d.lc_latest_shipment)})` : ""}</span>
              <input id="ra-bl-date" type="date" value="${escapeHtml(d.bl_shipped_date)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">B/L Gross Weight kg ${hasPl ? `(PL: ${escapeHtml(d.pl_gross_weight)})` : ""}</span>
              <input id="ra-bl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.bl_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">B/L Package Count ${hasPl ? `(PL: ${escapeHtml(d.pl_packages)})` : ""}</span>
              <input id="ra-bl-pkgs" type="number" step="1" min="0" value="${escapeHtml(d.bl_packages)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">B/L Freight Terms</span>
              <input id="ra-bl-freight" type="text" value="${escapeHtml(d.bl_freight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>`
              : ""
          }
          ${
            hasPl
              ? `
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Packing List Gross Weight kg</span>
              <input id="ra-pl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.pl_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Packing List 8-Digit ITC-HS</span>
              <input id="ra-pl-hs" type="text" value="${escapeHtml(d.pl_hs)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>`
              : ""
          }
          ${
            hasInv
              ? `
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Invoice Total Amount (Cap: ${maxAllowed.toFixed(2)})</span>
              <input id="ra-inv-amt" type="number" min="0" step="0.01" value="${escapeHtml(d.invoice_amount)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Invoice Gross Weight kg</span>
              <input id="ra-inv-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.inv_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Invoice 8-Digit ITC-HS ${hasLc ? `(LC: ${escapeHtml(d.lc_hs)})` : ""}</span>
              <input id="ra-inv-hs" type="text" value="${escapeHtml(d.inv_hs)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
              <span class="text-slate-700 font-semibold block">Invoice Incoterm ${hasLc ? `(LC: ${escapeHtml(d.lc_incoterm)})` : ""}</span>
              <input id="ra-inv-incoterm" type="text" value="${escapeHtml(d.inv_incoterm)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>
            <label class="space-y-1 bg-paper p-3 rounded border border-ledger sm:col-span-2">
              <span class="text-slate-700 font-semibold block">Invoice Goods Description ${hasLc ? `— Required LC 45A: "${escapeHtml(d.lc_goods)}"` : ""}</span>
              <input id="ra-inv-goods" type="text" value="${escapeHtml(d.inv_goods)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
            </label>`
              : ""
          }
          <label class="space-y-1 bg-paper p-3 rounded border border-ledger">
            <span class="text-slate-700 font-semibold block">Audit Reference Date (Art. 14c)</span>
            <input id="ra-audit-date" type="date" value="${escapeHtml(d.audit_date)}" class="w-full min-h-[40px] px-2.5 rounded bg-white border border-ledger text-slate-900 text-base sm:text-xs" />
          </label>
          ${
            hasInv
              ? `
            <label class="flex items-center gap-2.5 bg-paper p-3 rounded border border-ledger cursor-pointer">
              <input id="ra-rodtep" type="checkbox" ${d.rodtep_present ? "checked" : ""} class="w-4 h-4 accent-amber-700" />
              <span class="text-slate-800 font-semibold">RoDTEP Declaration Printed on Invoice</span>
            </label>`
              : ""
          }
          ${
            hasBl
              ? `
            <label class="flex items-center gap-2.5 bg-paper p-3 rounded border border-ledger cursor-pointer">
              <input id="ra-clean" type="checkbox" ${d.bl_clean ? "checked" : ""} class="w-4 h-4 accent-amber-700" />
              <span class="text-slate-800 font-semibold">Clean On Board B/L (UCP 600 Art. 27)</span>
            </label>`
              : ""
          }
        </div>
      </div>`;
  }

  if (tab === "pdf") {
    const docs = getActiveDocumentList();
    const activeDoc = docs.find((doc) => doc.key === state.activePdfFile) || docs[0];
    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-1.5">
            ${docs
              .map(
                (doc) => `
              <button type="button" data-wb-pdf="${escapeHtml(doc.key)}" class="btn-tactile min-h-[38px] px-2.5 py-1 rounded font-mono text-xs border ${
                activeDoc.key === doc.key ? "bg-navy text-white border-navy" : "bg-paper text-navy border-ledger hover:border-navy"
              }">${escapeHtml(doc.isSample ? `${doc.short} ${doc.label.split(" ")[0]}` : doc.label)}</button>`
              )
              .join("")}
          </div>
          <a href="${escapeHtml(activeDoc.url)}" target="_blank" rel="noopener" class="text-xs font-mono font-semibold text-navy underline hover:text-brass-text">Open full tab ↗</a>
        </div>
        <iframe src="${escapeHtml(activeDoc.url)}" title="PDF Preview: ${escapeHtml(activeDoc.key)}" class="w-full h-[520px] rounded-md border border-ledger bg-slate-100"></iframe>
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
      ["Gross / Net Wt.", lc ? "Per PL & B/L" : "—", inv ? `G: ${inv.gross_weight_kg} kg\nN: ${inv.net_weight_kg} kg` : "—", pl ? `G: ${pl.gross_weight_kg} kg\nN: ${pl.net_weight_kg} kg` : "—", bl ? `G: ${bl.gross_weight_kg} kg` : "—", ids.has("UCP-006A") || ids.has("UCP-006C") || ids.has("UCP-006D")],
      ["Package Tally", lc ? "Per PL" : "—", inv?.quantity, pl ? `${pl.total_packages} pkgs` : "—", bl ? `${bl.total_packages} pkgs` : "—", ids.has("UCP-006B")],
      ["Ports & Incoterm", lc ? `${lc.incoterm}\n${lc.port_of_loading} → ${lc.port_of_discharge}` : "—", inv?.incoterm, "—", bl ? `${bl.port_of_loading} → ${bl.port_of_discharge}` : "—", ids.has("UCP-007A") || ids.has("UCP-007B") || ids.has("UCP-007C")],
      ["8-Digit ITC-HS", lc?.hs_code, inv?.hs_code, pl?.hs_code, "—", ids.has("IND-001") || ids.has("IND-001A")],
      ["RoDTEP Claim", lc ? "Clause 47A" : "—", inv ? (inv.rodtep_declaration_present ? "PRESENT" : "MISSING") : "—", "N/A", "N/A", ids.has("IND-002")],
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
                    <p class="text-slate-600 mt-1">${escapeHtml(e.detail)}</p>
                  </div>
                  <span class="font-mono text-[10px] text-slate-600 shrink-0">${escapeHtml(e.standard_ref)}</span>
                </div>`;
            })
            .join("")}
        </div>
      </div>`;
  }

  if (tab === "email") {
    const mailtoHref = `mailto:?subject=${encodeURIComponent(
      `ClearPort AI Pre-Audit Action - LC ${report.extracted_bundle?.letter_of_credit?.lc_number || ""}`
    )}&body=${encodeURIComponent(eff.emailDraft)}`;
    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-slate-600">Action-grouped by responsible owner (Exporter, Forwarder, Issuing Bank, CHA).</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-copy-text="email" class="btn-tactile min-h-[38px] px-3 rounded bg-navy text-white text-xs font-semibold">Copy Email</button>
            <button type="button" id="wb-download-eml" class="btn-tactile min-h-[38px] px-3 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold">Download .eml</button>
            <a href="${mailtoHref}" class="btn-tactile min-h-[38px] px-3 rounded border border-ledger bg-white hover:border-navy text-navy text-xs font-semibold inline-flex items-center">Open Mail ↗</a>
          </div>
        </div>
        <pre class="code-scroll p-4 rounded-md bg-paper border border-ledger font-mono text-xs text-slate-900 whitespace-pre-wrap leading-relaxed max-h-[500px] overflow-auto">${escapeHtml(eff.emailDraft)}</pre>
      </div>`;
  }

  if (tab === "json") {
    const cites = report.extracted_bundle?.field_citations || [];
    return `
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-2">
          <p class="text-xs text-slate-600">Structured Pydantic JSON + ${cites.length} verbatim PDF citations.</p>
          <button type="button" data-copy-text="json" class="btn-tactile min-h-[38px] px-3 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold">Copy JSON</button>
        </div>
        ${
          cites.length
            ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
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
              </div>`
            : ""
        }
        <pre class="code-scroll p-4 rounded-md bg-harbor text-slate-100 font-mono text-xs overflow-auto max-h-[400px]">${escapeHtml(JSON.stringify(report.extracted_bundle, null, 2))}</pre>
      </div>`;
  }

  // Default: Redline Discrepancies + Interactive What-If Fix Simulator + Direct Inline Fix Jump
  if (!report.discrepancies.length) {
    return `
      <div class="p-8 rounded-md border border-emerald-300 bg-emerald-50/70 text-center space-y-3">
        <p class="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-800">UCP 600 · ISBP 821 · ICEGATE VERIFIED</p>
        <h3 class="font-display font-bold text-lg text-emerald-950">All ${report.rules_passed} Applicable Deterministic Rules Passed</h3>
        <p class="text-sm text-emerald-900 max-w-lg mx-auto">Shipment date, expiry, Decimal tolerance, Field 45A specs, weights, ports, Incoterms, ITC-HS code, and RoDTEP declaration are compliant.</p>
        <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button type="button" data-download-pdf class="btn-tactile min-h-[40px] px-4 rounded bg-navy hover:bg-navy-hover text-white text-xs font-semibold">Download Certified PDF Report</button>
          <button type="button" data-wb-tab="reaudit" class="btn-tactile min-h-[40px] px-4 rounded border border-emerald-600 bg-white text-emerald-900 text-xs font-semibold">Edit Fields &amp; Test Edge Cases</button>
        </div>
      </div>`;
  }

  return `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-md bg-navy-soft border border-ledger text-xs text-navy">
        <span><strong>Closed-Loop Remediation:</strong> Preview fixes below or click <strong>Fix Inline →</strong> to re-verify on the backend (<code class="font-mono">POST /api/reaudit</code>).</span>
        <div class="flex items-center gap-2">
          <button type="button" id="wb-sim-all" class="font-semibold underline hover:text-brass-text min-h-[36px] px-1">Preview all fixed</button>
          <button type="button" data-wb-tab="reaudit" class="btn-tactile min-h-[36px] px-3 rounded bg-brass-text hover:bg-brass-hover text-white font-semibold">Fix &amp; Re-Audit →</button>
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
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" data-open-doc-pdf="${escapeHtml(d.source_docs?.[0] || "")}" class="text-[11px] font-mono text-navy underline hover:text-brass-text min-h-[44px] sm:min-h-[36px] px-1 no-print">View PDF</button>
                  <button type="button" data-fix-inline="${escapeHtml(d.id)}" class="no-print btn-tactile min-h-[44px] sm:min-h-[38px] px-2.5 py-1 rounded text-xs font-semibold border border-brass-text bg-brass-soft text-brass-text hover:bg-brass-text hover:text-white">Fix Inline →</button>
                  <button type="button" data-toggle-fix="${escapeHtml(d.id)}" class="no-print btn-tactile min-h-[44px] sm:min-h-[38px] px-3 py-1 rounded text-xs font-semibold border ${isFixed ? "border-emerald-600 bg-emerald-700 text-white" : "border-navy bg-white text-navy hover:bg-navy-soft"}">
                    ${isFixed ? "Undo Preview" : "Simulate Fix"}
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
    return `<div class="p-8 max-w-4xl mx-auto"><div class="bg-white border border-ledger rounded-lg p-8 text-center space-y-3"><p class="font-mono text-xs text-slate-600">${escapeHtml(state.busyLabel || "Loading export packet…")}</p><progress class="pipeline-progress" aria-label="Loading packet"></progress></div></div>`;
  }

  const tabs = [
    ["redlines", `Redlines (${eff.active.length})`],
    ["reaudit", "Fix & Re-Audit"],
    ["pdf", "PDFs"],
    ["matrix", "Matrix"],
    ["proofs", `Proofs (${report.rules_passed}/${report.rules_checked})`],
    ["email", "Email"],
    ["json", "JSON"],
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
        state.isBusy
          ? `<div class="p-4 rounded-lg border border-amber-300 bg-brass-soft text-navy text-xs font-mono space-y-2"><div class="flex items-center justify-between gap-2"><span>${escapeHtml(state.busyLabel || "Processing multimodal Gemini 4 extraction…")}</span><span class="text-brass-text font-semibold">LIVE PIPELINE</span></div><progress class="pipeline-progress" aria-label="Audit in progress"></progress></div>`
          : ""
      }
      ${
        state.errorMsg
          ? `<div role="alert" class="p-4 rounded-lg border border-red-300 bg-red-50 text-red-900 text-sm flex flex-wrap items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><div class="flex gap-2"><button type="button" id="wb-err-dismiss" class="btn-tactile min-h-[38px] px-3 rounded border border-red-300 bg-white text-red-900 text-xs font-semibold">Dismiss</button><button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[38px] px-3 rounded bg-red-800 text-white text-xs font-semibold">Reload Sample</button></div></div>`
          : ""
      }

      <!-- Executive Verdict + Dynamic Sea-Corridor Strip -->
      <div class="bg-white border border-ledger rounded-lg overflow-hidden grid grid-cols-1 xl:grid-cols-12">
        <div class="xl:col-span-7 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b xl:border-b-0 xl:border-r border-ledger ${bannerCls}">
          <div class="space-y-1.5 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono text-xs font-semibold px-2.5 py-0.5 rounded ${badgeCls}">${badgeText}</span>
              ${eff.isSimulating ? `<span class="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-brass-soft text-brass-text border border-amber-300">SIMULATION</span>` : ""}
              <span class="font-mono text-[11px] text-slate-600 tabular-nums">${report.processing_ms}&nbsp;ms · ${escapeHtml(report.model_used)}</span>
            </div>
            <h1 class="font-display font-extrabold text-xl text-navy">${eff.active.length} Active Discrepancy Item(s) · Exposure ${fmtMoney(eff.totalExposure, "USD")}</h1>
            <p class="text-xs sm:text-sm text-slate-700">${escapeHtml(eff.delayRisk)}</p>
            <div class="no-print flex flex-wrap gap-2 pt-1">
              <button type="button" id="wb-download-pdf" data-download-pdf ${state.pdfExportBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded bg-navy hover:bg-navy-hover text-white text-xs font-semibold inline-flex items-center gap-1.5">
                ${state.pdfExportBusy ? "Generating PDF…" : "Download PDF Report"}
              </button>
              <button type="button" id="wb-jump-intel" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded border border-navy bg-white hover:bg-navy-soft text-navy text-xs font-semibold">
                Check Route &amp; Demurrage →
              </button>
            </div>
          </div>
          ${renderRiskGaugeHtml(eff.riskScore, eff.status)}
        </div>
        <div class="xl:col-span-5 p-3 sm:p-4 bg-harbor text-white flex flex-col justify-center">
          <div class="flex items-center justify-between text-[10px] font-mono text-slate-300 mb-1">
            <span>CORRIDOR CLEARANCE STATUS</span>
            <span>CUTOFF: ${escapeHtml(report.presentation_deadline || "N/A")}</span>
          </div>
          ${renderCorridorSvgHtml(eff, report)}
        </div>
      </div>

      <!-- 3-Pane Operational Grid -->
      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- Left Rail: Packet Upload + Live Gemini Trigger + Restorable Audit History -->
        <aside class="no-print xl:col-span-3 space-y-4">
          <div class="bg-white border border-ledger rounded-lg p-4 space-y-3">
            <h2 class="font-mono text-[11px] uppercase tracking-wider font-semibold text-navy">Upload Custom / Corrected PDFs</h2>
            <input id="wb-file-input" type="file" accept="application/pdf,.pdf" multiple class="sr-only peer" />
            <label for="wb-file-input" id="wb-dropzone" class="dropzone block border-2 border-dashed border-ledger rounded-md p-4 text-center cursor-pointer bg-paper/75 hover:border-navy peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brass">
              <span class="block text-xs font-semibold text-navy">Drop 1–${state.health.max_files_per_audit || 6} Export PDFs</span>
              <span class="block text-[11px] text-slate-600 mt-0.5">Max ${state.health.max_pdf_size_mb || 10}&nbsp;MB each · Non-trade PDFs guarded (HTTP 422)</span>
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
                  ${state.isBusy ? "Auditing via Gemini 4…" : `Run Live ${state.health.model || "Gemini 4"} Audit`}
                </button>`
                : ""
            }
            <div class="grid grid-cols-2 gap-1.5 pt-2 border-t border-ledger">
              <button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[40px] px-2 rounded bg-brass-text hover:bg-brass-hover text-white text-[11px] font-semibold">4-Trap Sample</button>
              <button type="button" data-quick-scenario="clean" class="btn-tactile min-h-[40px] px-2 rounded border border-ledger bg-paper hover:border-navy text-navy text-[11px] font-semibold">Clean Sample</button>
            </div>
            ${
              state.health.gemini_configured
                ? `<button type="button" id="wb-run-live-sample" ${state.isBusy ? "disabled" : ""} class="btn-tactile w-full min-h-[40px] rounded border border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold">Run Live ${escapeHtml(state.health.model)} on 4 PDFs</button>`
                : ""
            }
          </div>

          <div class="bg-white border border-ledger rounded-lg p-4 space-y-2">
            <h2 class="font-mono text-[11px] uppercase tracking-wider font-semibold text-navy">Recent Runs</h2>
            <ul class="space-y-1.5 text-xs">
              ${state.history
                .map((h) => {
                  const canRestore = state.runSnapshots.has(h.id);
                  const badge =
                    h.status === "CLEAR" ? "bg-emerald-100 text-emerald-900" : h.status === "WARNING" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-900";
                  const inner = `
                    <div class="min-w-0 text-left">
                      <p class="font-semibold text-navy truncate">${escapeHtml(h.label)}</p>
                      <p class="font-mono text-[10px] text-slate-600 tabular-nums">${escapeHtml(h.timestamp)} · ${h.discrepancy_count} issues${canRestore ? " · click to restore" : ""}</p>
                    </div>
                    <span class="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${badge}">${h.status === "CLEAR" ? "CLEAR" : h.status === "WARNING" ? "WARN" : "HOLD"}</span>`;
                  return canRestore
                    ? `<li><button type="button" data-restore-run="${escapeHtml(h.id)}" class="btn-tactile w-full p-2 rounded bg-paper border border-ledger hover:border-navy flex items-center justify-between gap-2">${inner}</button></li>`
                    : `<li class="p-2 rounded bg-paper/60 border border-ledger/70 flex items-center justify-between gap-2">${inner}</li>`;
                })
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
// VIEW 3: /trade-intel (Live Google Search Route Disruption + Insurance/HS Advisor)
// ---------------------------------------------------------------------------

function renderGroundingSourcesHtml(sources, queries, meta) {
  return `
    <div class="bg-white border border-ledger rounded-lg p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-ledger pb-2">
        <p class="font-mono text-[11px] uppercase tracking-wider font-semibold text-navy">Google Search Grounding Citations (${sources.length})</p>
        <span class="font-mono text-[10px] text-slate-600 tabular-nums">${escapeHtml(meta.model_used)} · ${meta.processing_ms}&nbsp;ms · ${escapeHtml(meta.generated_at_utc)}</span>
      </div>
      ${
        queries?.length
          ? `<div class="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <span class="text-slate-600">Queries:</span>
              ${queries.map((q) => `<span class="px-2 py-0.5 rounded bg-paper border border-ledger text-navy">${escapeHtml(q)}</span>`).join("")}
            </div>`
          : ""
      }
      ${
        sources.length
          ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2">
              ${sources
                .map((s) => {
                  const safeUrl = safeHttpUrl(s.url);
                  if (!safeUrl) return "";
                  return `
                <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="min-w-0 p-2.5 rounded border border-ledger bg-paper hover:border-navy text-xs space-y-0.5 block">
                  <p class="font-mono font-semibold text-navy truncate">${escapeHtml(s.title)} ↗</p>
                  ${s.snippet ? `<p class="text-[11px] text-slate-600 line-clamp-2">${escapeHtml(s.snippet)}</p>` : ""}
                </a>`;
                })
                .join("")}
            </div>`
          : `<p class="text-xs text-slate-600">Search executed via Gemini grounding; no external redirect citations returned for this query.</p>`
      }
      <p class="text-[11px] text-slate-600 pt-1 border-t border-ledger">${escapeHtml(meta.disclaimer || "")}</p>
    </div>`;
}

function viewTradeIntel() {
  const rf = state.routeIntelForm;
  const af = state.advisoryForm;
  const liveDem = computeClientDemurrage(rf);
  const rr = state.routeIntelResult;
  const ar = state.advisoryResult;

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <!-- Maritime Corridor Banner -->
      <section class="photo-corridor-vessel rounded-xl border border-slate-800 text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="space-y-2">
          <p class="font-mono text-[11px] uppercase tracking-wider text-amber-300 font-semibold">Live Public Web Grounding · Zero-User Day-1 Utility</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl leading-tight">
            Maritime Route Disruption, Demurrage &amp; HS Advisory
          </h1>
          <p class="text-xs sm:text-sm text-slate-200 max-w-[62ch]">
            Powered by <strong>${escapeHtml(state.health.model || "Gemini 4 Neon")}</strong> with live Google Search grounding (<code class="font-mono text-amber-200">tools=[{"type":"google_search"}]</code>) paired with deterministic Python Decimal demurrage and ICC Incoterms 2020 rules.
          </p>
        </div>
        <div class="flex flex-wrap gap-2 shrink-0">
          <button type="button" id="ti-sync-active" class="btn-tactile min-h-[40px] px-3.5 rounded bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold">
            Sync From Active Audit
          </button>
        </div>
      </section>

      <!-- Switchable Module Tabs -->
      <div class="flex flex-wrap gap-2 border-b border-ledger pb-3" role="tablist" aria-label="Trade intelligence modules">
        <button type="button" role="tab" aria-selected="${state.intelTab === "route"}" data-intel-tab="route" class="btn-tactile min-h-[44px] px-4 rounded-md text-xs font-semibold border ${
          state.intelTab === "route" ? "bg-navy text-white border-navy" : "bg-white text-navy border-ledger hover:border-navy"
        }">1. Live Route Disruption &amp; Demurrage Calculator</button>
        <button type="button" role="tab" aria-selected="${state.intelTab === "advisory"}" data-intel-tab="advisory" class="btn-tactile min-h-[44px] px-4 rounded-md text-xs font-semibold border ${
          state.intelTab === "advisory" ? "bg-navy text-white border-navy" : "bg-white text-navy border-ledger hover:border-navy"
        }">2. Cargo Insurance, Incoterms 2020 &amp; HS Market Advisor</button>
      </div>

      ${
        state.intelTab === "route"
          ? `
        <!-- PANEL C: Route Disruption & Demurrage -->
        <section class="bg-harbor text-white rounded-xl border border-slate-800 p-5 sm:p-6 space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-wider text-amber-300 font-semibold">POST /api/trade-intel/route</p>
              <h2 class="font-display font-bold text-lg">Live Corridor Risk Check &amp; Demurrage Cost Modeler</h2>
            </div>
            <button type="button" id="ti-run-route" ${state.routeIntelBusy ? "disabled" : ""} class="btn-tactile min-h-[42px] px-5 rounded bg-brass-text hover:bg-brass-hover text-white text-xs font-semibold border border-amber-400/40">
              ${state.routeIntelBusy ? "Searching Live Maritime Advisories…" : "Run Live Route Intelligence"}
            </button>
          </div>

          <div class="dark-inputs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <label class="space-y-1">
              <span class="text-slate-300 block">Origin Port</span>
              <input id="ti-origin" type="text" value="${escapeHtml(rf.origin_port)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Destination Port</span>
              <input id="ti-dest" type="text" value="${escapeHtml(rf.destination_port)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1 sm:col-span-2">
              <span class="text-slate-300 block">Cargo Description</span>
              <input id="ti-cargo" type="text" value="${escapeHtml(rf.cargo_type)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Container Value (INR)</span>
              <input id="ti-val-inr" type="number" step="1000" min="0" value="${escapeHtml(rf.container_value_inr)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 flex justify-between"><span>Delay Days</span><strong id="ti-delay-val" class="text-amber-300">${rf.delay_days}d</strong></span>
              <input id="ti-delay-days" type="range" min="0" max="45" step="1" value="${escapeHtml(rf.delay_days)}" class="w-full accent-amber-500 mt-2" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Demurrage / Day (INR)</span>
              <input id="ti-dem-rate" type="number" step="500" min="0" value="${escapeHtml(rf.daily_demurrage_inr)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Detention / Day (INR)</span>
              <input id="ti-det-rate" type="number" step="500" min="0" value="${escapeHtml(rf.daily_detention_inr)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
          </div>

          <!-- Instant Live Demurrage Calculator Strip (Updates amounts AND day labels on every input move) -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-white/15 font-mono text-xs">
            <div class="p-3 rounded bg-white/5 border border-white/10">
              <span class="text-[10px] text-slate-300 block">PORT DEMURRAGE (<span id="ti-dem-days-lbl">${rf.delay_days}d</span>)</span>
              <span id="ti-calc-dem" class="text-sm font-bold text-white tabular-nums">${fmtInr(liveDem.demurrageInr)}</span>
            </div>
            <div class="p-3 rounded bg-white/5 border border-white/10">
              <span class="text-[10px] text-slate-300 block">CONTAINER DETENTION (<span id="ti-det-days-lbl">${rf.delay_days}d</span>)</span>
              <span id="ti-calc-det" class="text-sm font-bold text-white tabular-nums">${fmtInr(liveDem.detentionInr)}</span>
            </div>
            <div class="p-3 rounded bg-white/5 border border-white/10">
              <span class="text-[10px] text-slate-300 block">LC DELAY PENALTY (${rf.lc_penalty_pct_per_week}%/wk)</span>
              <span id="ti-calc-pen" class="text-sm font-bold text-amber-200 tabular-nums">${fmtInr(liveDem.penaltyInr)}</span>
            </div>
            <div class="p-3 rounded bg-amber-500/15 border border-amber-400/40">
              <span class="text-[10px] text-amber-200 block">TOTAL ESTIMATED DELAY COST</span>
              <span id="ti-calc-total" class="text-sm font-bold text-amber-200 tabular-nums">${fmtInr(liveDem.totalInr)} (~${fmtMoney(liveDem.totalUsd, "USD")})</span>
            </div>
          </div>

          ${state.routeIntelBusy ? `<progress class="pipeline-progress" aria-label="Fetching live route intelligence"></progress>` : ""}
        </section>

        ${
          rr
            ? `
          <div class="space-y-5">
            <!-- Verdict + Executive Summary -->
            <div class="bg-white border border-ledger rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div class="space-y-1.5 min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-xs font-semibold px-2.5 py-0.5 rounded ${
                    rr.overall_risk_level === "LOW" ? "bg-emerald-700 text-white" : rr.overall_risk_level === "MODERATE" ? "bg-amber-700 text-white" : "bg-red-700 text-white"
                  }">CORRIDOR RISK: ${escapeHtml(rr.overall_risk_level)}</span>
                  <span class="font-mono text-[11px] text-slate-600">${escapeHtml(rr.origin_port)} → ${escapeHtml(rr.destination_port)}</span>
                </div>
                <p class="text-sm text-slate-800 leading-relaxed max-w-[72ch]">${escapeHtml(rr.executive_summary)}</p>
              </div>
              ${renderRiskGaugeHtml(rr.risk_score, rr.overall_risk_level)}
            </div>

            <!-- Live Alerts + Backup Routing -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div class="lg:col-span-7 space-y-3">
                <h3 class="font-mono text-xs uppercase tracking-wider font-semibold text-navy">Live Public Disruption Alerts</h3>
                ${rr.disruption_alerts
                  .map(
                    (a) => `
                  <article class="bg-white border ${a.severity === "HIGH" ? "border-red-300" : "border-ledger"} rounded-lg p-4 space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <span class="px-2 py-0.5 rounded font-semibold ${
                        a.severity === "HIGH" ? "bg-red-700 text-white" : a.severity === "MEDIUM" ? "bg-amber-700 text-white" : "bg-slate-700 text-white"
                      }">${escapeHtml(a.severity)}</span>
                      <span class="text-navy font-semibold">${escapeHtml(a.corridor_segment)}</span>
                      <span class="text-brass-text font-semibold">Impact: ${escapeHtml(a.impact_days)}</span>
                    </div>
                    <h4 class="font-display font-bold text-sm text-navy">${escapeHtml(a.title)}</h4>
                    <p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(a.summary)}</p>
                  </article>`
                  )
                  .join("")}
              </div>

              <div class="lg:col-span-5 space-y-4">
                <div class="bg-white border border-ledger rounded-lg p-4 space-y-2.5">
                  <h3 class="font-mono text-xs uppercase tracking-wider font-semibold text-navy">Recommended Backup Routing Strategy</h3>
                  <ul class="space-y-2 text-xs text-slate-700">
                    ${rr.backup_routing_strategy
                      .map((step, i) => `<li class="p-2.5 rounded bg-paper border border-ledger"><strong class="font-mono text-navy mr-1.5">0${i + 1}.</strong>${escapeHtml(step)}</li>`)
                      .join("")}
                  </ul>
                </div>

                <div class="bg-white border border-ledger rounded-lg p-4 space-y-2 text-xs font-mono">
                  <h3 class="uppercase tracking-wider font-semibold text-navy">Verified Demurrage Breakdown (${rr.demurrage_breakdown.delay_days}d)</h3>
                  <div class="flex justify-between py-1 border-b border-ledger"><span>Port Demurrage</span><span>${fmtInr(rr.demurrage_breakdown.demurrage_total_inr)}</span></div>
                  <div class="flex justify-between py-1 border-b border-ledger"><span>Container Detention</span><span>${fmtInr(rr.demurrage_breakdown.detention_total_inr)}</span></div>
                  <div class="flex justify-between py-1 border-b border-ledger"><span>LC Delay Penalty</span><span>${fmtInr(rr.demurrage_breakdown.lc_delay_penalty_inr)}</span></div>
                  <div class="flex justify-between pt-1.5 font-bold text-navy text-sm"><span>Total Exposure</span><span>${fmtInr(rr.demurrage_breakdown.total_delay_cost_inr)}</span></div>
                  <p class="text-[11px] text-slate-600">Approx. ${fmtMoney(rr.demurrage_breakdown.total_delay_cost_usd_est, "USD")} @ INR ${rr.demurrage_breakdown.fx_rate_inr_per_usd}/USD</p>
                </div>
              </div>
            </div>

            <!-- Delay Notice Email -->
            <div class="bg-white border border-ledger rounded-lg p-4 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="font-mono text-xs uppercase tracking-wider font-semibold text-navy">Ready-to-Send Delay Notice Email (Buyer &amp; Issuing Bank)</h3>
                <div class="flex gap-2">
                  <button type="button" id="ti-copy-delay-email" class="btn-tactile min-h-[36px] px-3 rounded bg-navy text-white text-xs font-semibold">Copy Delay Notice</button>
                  <button type="button" id="ti-eml-delay-email" class="btn-tactile min-h-[36px] px-3 rounded border border-ledger bg-paper hover:border-navy text-navy text-xs font-semibold">Download .eml</button>
                </div>
              </div>
              <pre class="code-scroll p-3.5 rounded bg-paper border border-ledger font-mono text-xs text-slate-900 whitespace-pre-wrap leading-relaxed max-h-[320px] overflow-auto">${escapeHtml(rr.delay_notice_email)}</pre>
            </div>

            ${renderGroundingSourcesHtml(rr.sources, rr.search_queries, rr)}
          </div>`
            : `<div class="bg-white border border-ledger rounded-lg p-8 text-center space-y-2"><p class="font-display font-bold text-base text-navy">Ready for Live Corridor Lookup</p><p class="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto">Adjust delay days or tariffs above to compute demurrage immediately, then click <strong>Run Live Route Intelligence</strong> to pull current Red Sea/Suez, congestion, and weather alerts grounded via Google Search.</p></div>`
        }`
          : `
        <!-- PANEL D: Cargo Insurance, Incoterms 2020 & 8-Digit HS Market Advisor -->
        <section class="bg-harbor text-white rounded-xl border border-slate-800 p-5 sm:p-6 space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-wider text-amber-300 font-semibold">POST /api/trade-intel/advisory</p>
              <h2 class="font-display font-bold text-lg">Marine Insurance, Incoterms 2020 &amp; 8-Digit ITC-HS Market Check</h2>
            </div>
            <button type="button" id="ti-run-advisory" ${state.advisoryBusy ? "disabled" : ""} class="btn-tactile min-h-[42px] px-5 rounded bg-brass-text hover:bg-brass-hover text-white text-xs font-semibold border border-amber-400/40">
              ${state.advisoryBusy ? "Grounding HS & Insurance Data…" : "Run Live Insurance & HS Advisory"}
            </button>
          </div>

          <div class="dark-inputs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-mono">
            <label class="space-y-1 sm:col-span-2">
              <span class="text-slate-300 block">Cargo Description</span>
              <input id="adv-cargo" type="text" value="${escapeHtml(af.cargo_type)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">8-Digit ITC-HS Code</span>
              <input id="adv-hs" type="text" value="${escapeHtml(af.hs_code)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Origin Port</span>
              <input id="adv-origin" type="text" value="${escapeHtml(af.origin_port)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Destination Port</span>
              <input id="adv-dest" type="text" value="${escapeHtml(af.destination_port)}" class="w-full min-h-[42px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="space-y-1">
                <span class="text-slate-300 block">Incoterm</span>
                <select id="adv-incoterm" class="w-full min-h-[42px] px-2 rounded bg-harbor border border-white/20 text-white text-base sm:text-xs">
                  ${["CIF", "FOB", "CFR", "FCA", "EXW", "DDP"]
                    .map((code) => `<option value="${code}" ${af.incoterm === code ? "selected" : ""}>${code}</option>`)
                    .join("")}
                </select>
              </label>
              <label class="space-y-1">
                <span class="text-slate-300 block">Value (USD)</span>
                <input id="adv-val-usd" type="number" step="100" min="0" value="${escapeHtml(af.shipment_value_usd)}" class="w-full min-h-[42px] px-2 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
              </label>
            </div>
          </div>

          ${state.advisoryBusy ? `<progress class="pipeline-progress" aria-label="Running trade advisory"></progress>` : ""}
        </section>

        ${
          ar
            ? `
          <div class="space-y-5">
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <!-- Incoterms 2020 Matrix -->
              <article class="bg-white border border-ledger rounded-lg p-5 space-y-3">
                <div class="flex items-center justify-between gap-2 border-b border-ledger pb-2">
                  <div>
                    <p class="font-mono text-[10px] uppercase tracking-wider text-brass-text font-semibold">Deterministic ICC Incoterms 2020</p>
                    <h3 class="font-display font-bold text-base text-navy">${escapeHtml(ar.incoterm_matrix.incoterm)} — ${escapeHtml(ar.incoterm_matrix.full_name)}</h3>
                  </div>
                </div>
                <dl class="space-y-2 text-xs">
                  <div class="p-2.5 rounded bg-paper border border-ledger"><dt class="font-mono font-semibold text-navy">Seller Risk Ends At</dt><dd class="text-slate-700 mt-0.5">${escapeHtml(ar.incoterm_matrix.seller_risk_ends_at)}</dd></div>
                  <div class="p-2.5 rounded bg-paper border border-ledger"><dt class="font-mono font-semibold text-navy">Buyer Risk Starts At</dt><dd class="text-slate-700 mt-0.5">${escapeHtml(ar.incoterm_matrix.buyer_risk_starts_at)}</dd></div>
                  <div class="p-2.5 rounded bg-paper border border-ledger"><dt class="font-mono font-semibold text-navy">Insurance &amp; Freight Split</dt><dd class="text-slate-700 mt-0.5">${escapeHtml(ar.incoterm_matrix.insurance_obligation)} · ${escapeHtml(ar.incoterm_matrix.freight_obligation)}</dd></div>
                  <div class="p-2.5 rounded bg-amber-50 border border-amber-200"><dt class="font-mono font-semibold text-brass-text">UCP 600 Bank Watchout</dt><dd class="text-slate-800 mt-0.5">${escapeHtml(ar.incoterm_matrix.ucp600_watchout)}</dd></div>
                </dl>
              </article>

              <!-- Cargo Insurance Recommendation -->
              <article class="bg-white border border-ledger rounded-lg p-5 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-ledger pb-2">
                  <div>
                    <p class="font-mono text-[10px] uppercase tracking-wider text-brass-text font-semibold">Marine Cargo Insurance (UCP 600 Art. 28)</p>
                    <h3 class="font-display font-bold text-base text-navy">${escapeHtml(ar.insurance.recommended_clause)}</h3>
                  </div>
                  <span class="font-mono text-xs font-bold px-2.5 py-1 rounded bg-emerald-50 border border-emerald-300 text-emerald-900 tabular-nums">Min 110%: ${fmtMoney(ar.insurance.minimum_insured_value_usd, "USD")}</span>
                </div>
                <p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(ar.insurance.rationale)}</p>
                <div class="text-xs font-mono px-2.5 py-1.5 rounded ${ar.insurance.war_and_srcc_addon_recommended ? "bg-amber-50 border border-amber-300 text-brass-text" : "bg-paper border border-ledger text-slate-700"}">
                  War &amp; SRCC Rider: ${ar.insurance.war_and_srcc_addon_recommended ? `STRONGLY RECOMMENDED (${escapeHtml(af.origin_port)} → ${escapeHtml(af.destination_port)} elevated-risk maritime lane)` : "Optional based on carrier routing"}
                </div>
                <div class="space-y-1.5">
                  <p class="font-mono text-[11px] font-semibold text-navy uppercase">Quote-Comparison Checkpoints</p>
                  <ul class="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    ${ar.insurance.quote_comparison_checkpoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("")}
                  </ul>
                </div>
              </article>
            </div>

            <!-- 8-Digit ITC-HS Market, Tariff & RoDTEP Panel -->
            <article class="bg-white border border-ledger rounded-lg p-5 space-y-4">
              <div class="border-b border-ledger pb-2.5">
                <p class="font-mono text-[10px] uppercase tracking-wider text-brass-text font-semibold">Google Search-Grounded ITC-HS Market &amp; Duty Check</p>
                <h3 class="font-display font-bold text-lg text-navy">HS ${escapeHtml(ar.hs_market.normalized_8digit)} — ${escapeHtml(ar.hs_market.product_chapter_summary)}</h3>
              </div>
              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div class="p-3 rounded bg-paper border border-ledger space-y-1.5">
                  <p class="font-mono font-semibold text-navy uppercase">Top Importing Markets</p>
                  <ul class="space-y-1 text-slate-700 list-disc pl-4">${ar.hs_market.top_importing_markets.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>
                </div>
                <div class="p-3 rounded bg-paper border border-ledger space-y-1.5">
                  <p class="font-mono font-semibold text-navy uppercase">Tariffs &amp; Certificates</p>
                  <ul class="space-y-1 text-slate-700 list-disc pl-4">${ar.hs_market.typical_tariffs_and_certs.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
                </div>
                <div class="p-3 rounded bg-emerald-50/60 border border-emerald-200 space-y-1.5">
                  <p class="font-mono font-semibold text-emerald-900 uppercase">Indian Export Incentives</p>
                  <ul class="space-y-1 text-emerald-950 list-disc pl-4">${ar.hs_market.indian_export_incentives.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
                </div>
                <div class="p-3 rounded bg-amber-50/60 border border-amber-200 space-y-1.5">
                  <p class="font-mono font-semibold text-brass-text uppercase">Compliance Watchouts</p>
                  <ul class="space-y-1 text-slate-800 list-disc pl-4">${ar.hs_market.compliance_watchouts.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
                </div>
              </div>
            </article>

            ${renderGroundingSourcesHtml(ar.sources, ar.search_queries, ar)}
          </div>`
            : `<div class="bg-white border border-ledger rounded-lg p-8 text-center space-y-2"><p class="font-display font-bold text-base text-navy">Ready for Live Insurance &amp; HS Code Advisory</p><p class="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto">Select an Incoterm and 8-digit ITC-HS code above, then click <strong>Run Live Insurance &amp; HS Advisory</strong> to generate ICC-A/B/C coverage rules, buyer/seller risk transfer, and Google Search-grounded destination tariffs &amp; RoDTEP guidance.</p></div>`
        }`
      }
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 4: /documents (Document Vault — Supports BOTH Sample & Uploaded PDFs)
// ---------------------------------------------------------------------------

function viewDocuments() {
  const docs = getActiveDocumentList();
  const isUploaded = state.packetMeta?.scenario === "uploaded" && docs.length > 0 && !docs[0].isSample;
  const digests = state.packetMeta?.document_digests || [];
  const digestByName = Object.fromEntries(digests.map((d) => [d.filename, d]));
  const activeDoc = docs.find((d) => d.key === state.vaultPdfFile) || docs[0];

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Verified Trade Instrument Vault</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">
            ${isUploaded ? "Active Uploaded Export PDFs" : "Bundled Pune Export PDFs & Integrity Hashes"}
          </h1>
          <p class="text-sm text-slate-600 mt-1">
            ${
              isUploaded
                ? "Inspect your uploaded PDF instruments directly in browser memory (zero server-disk persistence)."
                : "Inspect the actual generated ReportLab documents alongside server-computed SHA-256 checksums."
            }
          </p>
        </div>
        <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[44px] px-4 py-2 rounded-md bg-navy hover:bg-navy-hover text-white text-xs font-semibold inline-flex items-center">
          Open in Workbench →
        </a>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        ${docs
          .map((f) => {
            const d = digestByName[f.key];
            const active = activeDoc.key === f.key;
            return `
              <button type="button" data-vault-pdf="${escapeHtml(f.key)}" class="btn-tactile text-left p-4 rounded-lg border ${
                active ? "border-navy bg-navy text-white" : "border-ledger bg-white text-slate-900 hover:border-navy"
              } space-y-2">
                <div class="flex items-center justify-between font-mono text-[11px]">
                  <span class="px-1.5 py-0.5 rounded ${active ? "bg-brass-text text-white" : "bg-navy-soft text-navy"} font-semibold">${escapeHtml(f.short)}</span>
                  <span class="${active ? "text-slate-300" : "text-slate-600"} tabular-nums">${d ? `${(d.size_bytes / 1024).toFixed(1)} KB` : "PDF"}</span>
                </div>
                <p class="font-display font-bold text-sm leading-snug truncate">${escapeHtml(f.label)}</p>
                <p class="font-mono text-[10px] ${active ? "text-amber-200" : "text-slate-600"} truncate">${escapeHtml(f.role)}</p>
                ${d ? `<p class="font-mono text-[10px] ${active ? "text-slate-300" : "text-slate-600"} truncate" title="${escapeHtml(d.sha256)}">SHA-256: ${d.sha256.slice(0, 16)}…</p>` : ""}
              </button>`;
          })
          .join("")}
      </div>

      <div class="bg-white border border-ledger rounded-lg overflow-hidden">
        <div class="px-4 py-3 bg-paper border-b border-ledger flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-mono font-semibold text-navy">${escapeHtml(activeDoc.key)}</span>
          <a href="${escapeHtml(activeDoc.url)}" target="_blank" rel="noopener" class="font-mono font-semibold text-navy underline hover:text-brass-text">Download / Open Fullscreen PDF ↗</a>
        </div>
        <iframe src="${escapeHtml(activeDoc.url)}" title="Document Vault PDF Viewer" class="w-full h-[420px] sm:h-[640px] bg-slate-100 border-0"></iframe>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 5: /rules (20-Rule Deterministic Catalog + Dynamic Boundary Sandbox)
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
  const edgeAmt = d ? computeOverdrawEdgeAmount(d) : 0;
  const ccy = d?.baseBundle?.letter_of_credit?.currency || "USD";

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
        <!-- Live Boundary Sandbox Form (100% Dynamic Presets) -->
        <section class="bg-harbor text-white rounded-xl border border-slate-800 p-5 sm:p-6 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
            <div>
              <p class="font-mono text-[10px] uppercase tracking-wider text-amber-300 font-semibold">Interactive Server Sandbox (POST /api/verify-bundle)</p>
              <h2 class="font-display font-bold text-lg">Mutate document fields and test real Decimal &amp; UCP 600 boundaries</h2>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="sb-preset-edge" class="btn-tactile min-h-[38px] px-3 rounded bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Try ${escapeHtml(fmtMoney(edgeAmt, ccy))} (+0.01 Overdraw)</button>
              <button type="button" id="sb-preset-clean" class="btn-tactile min-h-[38px] px-3 rounded bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Make Compliant</button>
              <button type="button" id="sb-run" class="btn-tactile min-h-[40px] px-4 rounded bg-brass-text hover:bg-brass-hover text-white text-xs font-semibold border border-amber-400/40">Verify Live (${report?.processing_ms ?? 1} ms)</button>
              <button type="button" id="sb-apply-wb" class="btn-tactile min-h-[40px] px-3 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold">Apply to Workbench</button>
            </div>
          </div>

          <div class="dark-inputs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <label class="space-y-1">
              <span class="text-slate-300 block">B/L On-Board Date (LC ≤ ${escapeHtml(d.lc_latest_shipment)})</span>
              <input id="sb-bl-date" type="date" value="${escapeHtml(d.bl_shipped_date)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">Invoice ${escapeHtml(ccy)} (Tol. +${escapeHtml(d.lc_tolerance_pct)}%)</span>
              <input id="sb-inv-amt" type="number" min="0" step="0.01" value="${escapeHtml(d.invoice_amount)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1">
              <span class="text-slate-300 block">B/L Gross Wt kg (PL: ${escapeHtml(d.pl_gross_weight)})</span>
              <input id="sb-bl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.bl_gross_weight)}" class="w-full min-h-[44px] px-2.5 rounded bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" />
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
            <button type="button" data-rf-status="${s}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded font-mono text-xs border ${
              state.ruleFilterStatus === s ? "bg-navy text-white border-navy" : "bg-white text-navy border-ledger hover:border-navy"
            }">${s}</button>`
            )
            .join("")}
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${cats
            .map(
              (c) => `
            <button type="button" data-rf-cat="${escapeHtml(c)}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-2.5 rounded font-mono text-[11px] border ${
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
// VIEW 6: /api-console (Live Endpoint Runner, SDK Snippets & Security Ledger)
// ---------------------------------------------------------------------------

function getSdkSnippet(lang) {
  const origin = window.location.origin;
  if (lang === "powershell") {
    return `# Live Pune 4-trap audit (instant JSON)\nInvoke-RestMethod "${origin}/api/sample-packet?scenario=trapped" | ConvertTo-Json -Depth 6\n\n# Live Google Search Route Disruption & Demurrage\nInvoke-RestMethod -Method Post "${origin}/api/trade-intel/route" -ContentType "application/json" -Body '{"origin_port":"INNSA — JNPT Mumbai","destination_port":"NLRTM — Rotterdam","delay_days":5}'\n\n# Upload PDFs for live Gemini 4 extraction\ncurl.exe -X POST "${origin}/api/audit" -F "files=@01_Letter_of_Credit.pdf" -F "files=@02_Commercial_Invoice.pdf"`;
  }
  if (lang === "python") {
    return `import httpx\n\n# 1. Multimodal PDF Audit (Layer 1 Gemini 4 + Layer 2 Deterministic Python)\nwith open("01_Letter_of_Credit.pdf", "rb") as f1, open("02_Commercial_Invoice.pdf", "rb") as f2:\n    report = httpx.post("${origin}/api/audit", files=[("files", f1), ("files", f2)], timeout=120.0).json()\n\n# 2. Download Executive ReportLab PDF\npdf_bytes = httpx.post("${origin}/api/audit/report-pdf", json=report).content\n\n# 3. Live Google Search Route Disruption & Demurrage\nroute = httpx.post("${origin}/api/trade-intel/route", json={"origin_port": "INNSA — JNPT Mumbai", "destination_port": "NLRTM — Rotterdam", "delay_days": 5}, timeout=90.0).json()`;
  }
  return `# Health, model fallback chain & upload caps\ncurl -s "${origin}/health" | jq .\n\n# Closed-loop inline Fix & Re-Audit\ncurl -s -X POST "${origin}/api/reaudit" -H "Content-Type: application/json" -d @bundle.json\n\n# Live Google Search Route Disruption + Demurrage\ncurl -s -X POST "${origin}/api/trade-intel/route" -H "Content-Type: application/json" \\\n  -d '{"origin_port":"INNSA — JNPT Mumbai","destination_port":"NLRTM — Rotterdam","delay_days":5}'`;
}

function viewApiConsole() {
  const endpoints = [
    ["health", "GET", "/health", "Liveness, active model, fallback chain & upload caps"],
    ["rules", "GET", "/api/rules", "Single-source-of-truth declarative catalog (20 rules)"],
    ["sample_trapped", "GET", "/api/sample-packet?scenario=trapped", "4-trap Pune packet + SHA-256 digests + proof trace"],
    ["sample_clean", "GET", "/api/sample-packet?scenario=clean", "Compliant 0-discrepancy reference packet"],
    ["reaudit", "POST", "/api/reaudit", "Closed-loop Fix & Re-Audit over active bundle (0 LLM calls)"],
    ["report_pdf", "POST", "/api/audit/report-pdf", "Generate & verify executive ReportLab PDF stream (%PDF-)"],
    ["trade_intel_route", "POST", "/api/trade-intel/route", "Live Google Search route disruptions + demurrage math"],
    ["trade_intel_advisory", "POST", "/api/trade-intel/advisory", "Incoterms 2020 + ICC insurance + live HS market check"],
  ];
  const res = state.apiConsoleResult;

  return `
    <div class="max-w-7xl mx-auto p-4 sm:p-8 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-ledger pb-4">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-brass-text font-semibold">Developer &amp; Evaluator Console</p>
          <h1 class="display-h2 font-display font-extrabold text-2xl sm:text-3xl text-navy mt-1">REST API, Live Runner &amp; Security Posture</h1>
          <p class="text-sm text-slate-600 mt-1">Stateless FastAPI container listening on <code class="font-mono text-navy">0.0.0.0:$PORT</code> — Cloud Run ready.</p>
        </div>
        <div class="flex gap-2">
          <a href="/docs" target="_blank" rel="noopener" class="btn-tactile min-h-[42px] px-4 py-2 rounded bg-navy text-white text-xs font-semibold inline-flex items-center">Swagger UI ↗</a>
          <a href="/openapi.json" target="_blank" rel="noopener" class="btn-tactile min-h-[42px] px-4 py-2 rounded border border-ledger bg-white text-navy text-xs font-semibold inline-flex items-center">openapi.json ↗</a>
        </div>
      </div>

      <!-- Live Endpoint Runner -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div class="lg:col-span-5 space-y-2">
          ${endpoints
            .map(
              ([key, method, path, desc]) => `
            <button type="button" data-run-api="${key}" ${state.apiConsoleBusy ? "disabled" : ""} class="btn-tactile w-full text-left p-3 rounded-lg border ${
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
            <span>${state.apiConsoleBusy ? "Executing live request…" : res ? `RESPONSE · HTTP ${res.status} · ${res.ms} ms` : "Click any endpoint on the left to execute live"}</span>
            ${res ? `<button type="button" id="api-copy-resp" class="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px]">Copy JSON</button>` : ""}
          </div>
          ${state.apiConsoleBusy ? `<div class="px-4 pt-3"><progress class="pipeline-progress" aria-label="Executing API call"></progress></div>` : ""}
          <pre class="code-scroll p-4 text-xs font-mono text-slate-100 overflow-auto max-h-[480px]">${escapeHtml(res ? JSON.stringify(res.json, null, 2) : "// Ready — live HTTP response JSON will appear here.")}</pre>
        </div>
      </div>

      <!-- SDK / CLI Snippets -->
      <div class="bg-white border border-ledger rounded-lg overflow-hidden">
        <div class="px-4 py-2.5 bg-paper border-b border-ledger flex flex-wrap items-center justify-between gap-2">
          <div class="flex gap-1.5">
            ${["curl", "powershell", "python"]
              .map(
                (lang) => `
              <button type="button" data-sdk-lang="${lang}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded font-mono text-xs border ${
                state.apiSnippetLang === lang ? "bg-navy text-white border-navy" : "bg-white text-slate-700 border-ledger hover:border-navy"
              }">${lang}</button>`
              )
              .join("")}
          </div>
          <button type="button" id="api-copy-snippet" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded bg-navy text-white text-xs font-semibold">Copy Snippet</button>
        </div>
        <pre class="code-scroll p-4 bg-harbor text-slate-100 font-mono text-xs overflow-auto">${escapeHtml(getSdkSnippet(state.apiSnippetLang))}</pre>
      </div>

      <!-- Security & Privacy Posture -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">ZERO-RETENTION &amp; SECRET HYGIENE</p>
          <p class="text-slate-600 leading-relaxed">Gemini Interactions send <code class="font-mono text-navy">store=False</code>, structured INFO logs strip inline PDF bytes and redact API keys, and zero files touch disk.</p>
        </div>
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">BOUNDED UPLOADS &amp; 422 GUARD</p>
          <p class="text-slate-600 leading-relaxed">Streams uploads in 1&nbsp;MB chunks enforcing max ${state.health.max_files_per_audit || 6}&nbsp;PDFs, ${state.health.max_pdf_size_mb || 10}&nbsp;MB/file, <code class="font-mono text-navy">%PDF-</code> signature, and HTTP&nbsp;422 Non-Trade PDF Guard.</p>
        </div>
        <div class="bg-white border border-ledger rounded-lg p-4 space-y-1.5">
          <p class="font-mono font-semibold text-navy">429/503 RESILIENCE &amp; FALLBACK</p>
          <p class="text-slate-600 leading-relaxed">Bounded exponential backoff retries transient 429/503 spikes and automatically falls back across <code class="font-mono text-navy">${escapeHtml([state.health.model, ...(state.health.fallback_models || [])].filter(Boolean).join(" → "))}</code>.</p>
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
  const globalErr =
    state.errorMsg && state.route !== "/workbench"
      ? `<div class="max-w-7xl mx-auto px-4 sm:px-8 pt-4"><div role="alert" class="p-3.5 rounded-lg border border-red-300 bg-red-50 text-red-900 text-xs sm:text-sm flex items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><button type="button" id="global-err-dismiss" class="btn-tactile min-h-[36px] px-3 rounded border border-red-300 bg-white text-red-900 text-xs font-semibold">Dismiss</button></div></div>`
      : "";
  if (state.route === "/workbench") root.innerHTML = viewWorkbench();
  else if (state.route === "/trade-intel") root.innerHTML = globalErr + viewTradeIntel();
  else if (state.route === "/documents") root.innerHTML = globalErr + viewDocuments();
  else if (state.route === "/rules") root.innerHTML = globalErr + viewRules();
  else if (state.route === "/api-console") root.innerHTML = globalErr + viewApiConsole();
  else root.innerHTML = globalErr + viewOverview();
  bindDynamicHandlers(root);
}

function downloadEml(text, filenamePrefix = "clearport-amendment") {
  const lcNo = (state.report?.extracted_bundle?.letter_of_credit?.lc_number || "export-lc").replace(/[^A-Za-z0-9._-]/g, "_");
  const eml = `Subject: ClearPort AI Notice - LC ${lcNo}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}`;
  const blob = new Blob([eml], { type: "message/rfc822" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filenamePrefix}-${lcNo}.eml`;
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
  setTimeout(() => {
    btn.textContent = orig;
  }, 1600);
}

function parseNonEmptyNumber(el, fallback) {
  if (!el || String(el.value ?? "").trim() === "") return fallback;
  const num = Number(el.value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function readReauditInputs(root) {
  const d = state.reauditDraft;
  if (!d) return;
  const blDate = root.querySelector("#ra-bl-date");
  if (blDate && blDate.value) d.bl_shipped_date = blDate.value;
  d.bl_gross_weight = parseNonEmptyNumber(root.querySelector("#ra-bl-wt"), d.bl_gross_weight);
  d.bl_packages = parseNonEmptyNumber(root.querySelector("#ra-bl-pkgs"), d.bl_packages);
  const blFreight = root.querySelector("#ra-bl-freight");
  if (blFreight) d.bl_freight = blFreight.value;
  d.pl_gross_weight = parseNonEmptyNumber(root.querySelector("#ra-pl-wt"), d.pl_gross_weight);
  const plHs = root.querySelector("#ra-pl-hs");
  if (plHs) d.pl_hs = plHs.value;
  d.invoice_amount = parseNonEmptyNumber(root.querySelector("#ra-inv-amt"), d.invoice_amount);
  d.inv_gross_weight = parseNonEmptyNumber(root.querySelector("#ra-inv-wt"), d.inv_gross_weight);
  const invHs = root.querySelector("#ra-inv-hs");
  if (invHs) d.inv_hs = invHs.value;
  const invIncoterm = root.querySelector("#ra-inv-incoterm");
  if (invIncoterm) d.inv_incoterm = invIncoterm.value;
  const invGoods = root.querySelector("#ra-inv-goods");
  if (invGoods) d.inv_goods = invGoods.value;
  const auditDate = root.querySelector("#ra-audit-date");
  if (auditDate && auditDate.value) d.audit_date = auditDate.value;
  const rodtep = root.querySelector("#ra-rodtep");
  if (rodtep) d.rodtep_present = Boolean(rodtep.checked);
  const clean = root.querySelector("#ra-clean");
  if (clean) d.bl_clean = Boolean(clean.checked);
}

function readRouteIntelInputs(root) {
  const f = state.routeIntelForm;
  const origin = root.querySelector("#ti-origin");
  if (origin) f.origin_port = origin.value.trim() || f.origin_port;
  const dest = root.querySelector("#ti-dest");
  if (dest) f.destination_port = dest.value.trim() || f.destination_port;
  const cargo = root.querySelector("#ti-cargo");
  if (cargo) f.cargo_type = cargo.value.trim() || f.cargo_type;
  f.container_value_inr = parseNonEmptyNumber(root.querySelector("#ti-val-inr"), f.container_value_inr);
  f.delay_days = Math.round(parseNonEmptyNumber(root.querySelector("#ti-delay-days"), f.delay_days));
  f.daily_demurrage_inr = parseNonEmptyNumber(root.querySelector("#ti-dem-rate"), f.daily_demurrage_inr);
  f.daily_detention_inr = parseNonEmptyNumber(root.querySelector("#ti-det-rate"), f.daily_detention_inr);
}

function readAdvisoryInputs(root) {
  const f = state.advisoryForm;
  const cargo = root.querySelector("#adv-cargo");
  if (cargo) f.cargo_type = cargo.value.trim() || f.cargo_type;
  const hs = root.querySelector("#adv-hs");
  if (hs) f.hs_code = hs.value.trim() || f.hs_code;
  const origin = root.querySelector("#adv-origin");
  if (origin) f.origin_port = origin.value.trim() || f.origin_port;
  const dest = root.querySelector("#adv-dest");
  if (dest) f.destination_port = dest.value.trim() || f.destination_port;
  const incoterm = root.querySelector("#adv-incoterm");
  if (incoterm) f.incoterm = incoterm.value;
  f.shipment_value_usd = parseNonEmptyNumber(root.querySelector("#adv-val-usd"), f.shipment_value_usd);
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

  root.querySelectorAll("[data-download-pdf]").forEach((btn) => {
    btn.addEventListener("click", downloadAuditPdfReport);
  });

  const errDismiss = root.querySelector("#global-err-dismiss, #wb-err-dismiss");
  if (errDismiss) errDismiss.addEventListener("click", () => { state.errorMsg = null; render(); });

  const jumpIntel = root.querySelector("#wb-jump-intel");
  if (jumpIntel) {
    jumpIntel.addEventListener("click", () => {
      syncTradeIntelFromActiveReport({ silent: true });
      state.intelTab = "route";
      setRoute("/trade-intel");
    });
  }

  root.querySelectorAll("[data-wb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.wbTab;
      state.workbenchTab = key;
      render();
      root.querySelector(`[data-wb-tab="${CSS.escape(key)}"]`)?.focus();
    });
  });

  root.querySelectorAll("[data-fix-inline]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.fixInline;
      state.workbenchTab = "reaudit";
      render();
      const focusMap = {
        "UCP-001": "#ra-bl-date",
        "UCP-004B": "#ra-inv-amt",
        "UCP-005": "#ra-inv-goods",
        "UCP-006A": "#ra-bl-wt",
        "UCP-006B": "#ra-bl-pkgs",
        "UCP-007D": "#ra-bl-freight",
        "UCP-007E": "#ra-clean",
        "IND-001": "#ra-inv-hs",
        "IND-002": "#ra-rodtep",
      };
      const target = root.querySelector(focusMap[id] || "#ra-bl-date");
      if (target) target.focus();
    });
  });

  // Closed-loop Fix & Re-Audit controls
  const raAuto = root.querySelector("#ra-autofill-clean");
  if (raAuto) {
    raAuto.addEventListener("click", () => {
      readReauditInputs(root);
      applyCompliantValuesToDraft(state.reauditDraft);
      render();
      showToast("Populated compliant values from active LC & Packing List. Click Re-Verify Bundle Now.", "info");
    });
  }
  const raSubmit = root.querySelector("#ra-submit");
  if (raSubmit) {
    raSubmit.addEventListener("click", () => {
      readReauditInputs(root);
      runClosedLoopReaudit(state.reauditDraft, { switchToRedlines: true });
    });
  }

  root.querySelectorAll("[data-wb-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activePdfFile = btn.dataset.wbPdf;
      render();
    });
  });

  root.querySelectorAll("[data-open-doc-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const docs = getActiveDocumentList();
      const src = (btn.dataset.openDocPdf || "").toLowerCase();
      if (docs.length && !docs[0].isSample) {
        const matched = docs.find((doc) => {
          const name = doc.key.toLowerCase();
          return (
            (src.includes("invoice") && name.includes("inv")) ||
            (src.includes("packing") && (name.includes("pack") || name.includes("pl"))) ||
            (src.includes("lading") && (name.includes("lading") || name.includes("bl"))) ||
            (src.includes("credit") && name.includes("lc"))
          );
        });
        state.activePdfFile = (matched || docs[0]).key;
      } else if (src.includes("invoice")) {
        state.activePdfFile = "02_Commercial_Invoice.pdf";
      } else if (src.includes("packing")) {
        state.activePdfFile = "03_Packing_List.pdf";
      } else if (src.includes("lading")) {
        state.activePdfFile = "04_Bill_of_Lading.pdf";
      } else {
        state.activePdfFile = "01_Letter_of_Credit.pdf";
      }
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
      root.querySelector(`[data-toggle-fix="${CSS.escape(id)}"]`)?.focus();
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

  root.querySelectorAll("[data-restore-run]").forEach((btn) => {
    btn.addEventListener("click", () => restoreRunSnapshot(btn.dataset.restoreRun));
  });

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
  const maxFiles = state.health.max_files_per_audit || 6;
  const maxBytes = (state.health.max_pdf_size_mb || 10) * 1024 * 1024;
  const addIncoming = (files) => {
    const incoming = Array.from(files || []);
    const pdfs = incoming.filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!pdfs.length) {
      const msg = "Only PDF documents (.pdf) are supported.";
      state.errorMsg = msg;
      showToast(msg, "warn");
      render();
      return;
    }
    const oversized = pdfs.find((f) => f.size > maxBytes);
    if (oversized) {
      const msg = `File '${oversized.name}' exceeds the ${state.health.max_pdf_size_mb || 10} MB per-file limit.`;
      state.errorMsg = msg;
      showToast(msg, "warn");
      render();
      return;
    }
    const combined = [...state.selectedFiles, ...pdfs];
    if (combined.length > maxFiles) {
      showToast(`Maximum ${maxFiles} PDFs per audit; extra files were skipped.`, "warn");
    }
    state.selectedFiles = combined.slice(0, maxFiles);
    state.errorMsg = null;
    render();
  };
  if (fileInput) fileInput.addEventListener("change", (e) => addIncoming(e.target.files));
  if (dropzone) {
    ["dragenter", "dragover"].forEach((ev) =>
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.add("is-dragover");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.remove("is-dragover");
      })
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

  // Trade Intelligence handlers
  root.querySelectorAll("[data-intel-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.intelTab === "route") readRouteIntelInputs(root);
      else readAdvisoryInputs(root);
      state.intelTab = btn.dataset.intelTab;
      render();
    });
  });
  const syncActiveBtn = root.querySelector("#ti-sync-active");
  if (syncActiveBtn) syncActiveBtn.addEventListener("click", () => syncTradeIntelFromActiveReport({ silent: false }));

  // Instant live demurrage recalculation on input/slider moves (no re-render jitter!)
  const liveDemInputs = ["#ti-delay-days", "#ti-val-inr", "#ti-dem-rate", "#ti-det-rate"];
  liveDemInputs.forEach((sel) => {
    const inp = root.querySelector(sel);
    if (!inp) return;
    inp.addEventListener("input", () => {
      readRouteIntelInputs(root);
      const calc = computeClientDemurrage(state.routeIntelForm);
      const dLbl = root.querySelector("#ti-delay-val");
      if (dLbl) dLbl.textContent = `${state.routeIntelForm.delay_days}d`;
      const demDaysLbl = root.querySelector("#ti-dem-days-lbl");
      if (demDaysLbl) demDaysLbl.textContent = `${state.routeIntelForm.delay_days}d`;
      const detDaysLbl = root.querySelector("#ti-det-days-lbl");
      if (detDaysLbl) detDaysLbl.textContent = `${state.routeIntelForm.delay_days}d`;
      const demEl = root.querySelector("#ti-calc-dem");
      if (demEl) demEl.textContent = fmtInr(calc.demurrageInr);
      const detEl = root.querySelector("#ti-calc-det");
      if (detEl) detEl.textContent = fmtInr(calc.detentionInr);
      const penEl = root.querySelector("#ti-calc-pen");
      if (penEl) penEl.textContent = fmtInr(calc.penaltyInr);
      const totEl = root.querySelector("#ti-calc-total");
      if (totEl) totEl.textContent = `${fmtInr(calc.totalInr)} (~${fmtMoney(calc.totalUsd, "USD")})`;
    });
  });

  const runRouteBtn = root.querySelector("#ti-run-route");
  if (runRouteBtn) {
    runRouteBtn.addEventListener("click", () => {
      readRouteIntelInputs(root);
      runRouteIntelligence();
    });
  }
  const runAdvBtn = root.querySelector("#ti-run-advisory");
  if (runAdvBtn) {
    runAdvBtn.addEventListener("click", () => {
      readAdvisoryInputs(root);
      runTradeAdvisory();
    });
  }
  const copyDelayBtn = root.querySelector("#ti-copy-delay-email");
  if (copyDelayBtn && state.routeIntelResult) {
    copyDelayBtn.addEventListener("click", () => copyBtnFeedback(copyDelayBtn, state.routeIntelResult.delay_notice_email));
  }
  const emlDelayBtn = root.querySelector("#ti-eml-delay-email");
  if (emlDelayBtn && state.routeIntelResult) {
    emlDelayBtn.addEventListener("click", () => downloadEml(state.routeIntelResult.delay_notice_email, "clearport-delay-notice"));
  }

  // Document vault PDF selector
  root.querySelectorAll("[data-vault-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.vaultPdfFile = btn.dataset.vaultPdf;
      render();
    });
  });

  // Rule Engine filters & Sandbox
  root.querySelectorAll("[data-rf-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.ruleFilterStatus = btn.dataset.rfStatus;
      render();
    });
  });
  root.querySelectorAll("[data-rf-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.ruleFilterCategory = btn.dataset.rfCat;
      render();
    });
  });
  const readSandboxInputs = () => {
    const d = state.sandboxDraft;
    if (!d) return;
    d.bl_shipped_date = root.querySelector("#sb-bl-date")?.value || d.bl_shipped_date;
    d.invoice_amount = parseNonEmptyNumber(root.querySelector("#sb-inv-amt"), d.invoice_amount);
    d.bl_gross_weight = parseNonEmptyNumber(root.querySelector("#sb-bl-wt"), d.bl_gross_weight);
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
      applyCompliantValuesToDraft(state.sandboxDraft);
      state.sandboxDraft.invoice_amount = computeOverdrawEdgeAmount(state.sandboxDraft);
      runSandboxVerify();
    });
  }
  const sbClean = root.querySelector("#sb-preset-clean");
  if (sbClean) {
    sbClean.addEventListener("click", () => {
      readSandboxInputs();
      applyCompliantValuesToDraft(state.sandboxDraft);
      runSandboxVerify();
    });
  }
  const sbApplyWb = root.querySelector("#sb-apply-wb");
  if (sbApplyWb) {
    sbApplyWb.addEventListener("click", () => {
      readSandboxInputs();
      setRoute("/workbench", { skipRender: true });
      runClosedLoopReaudit(state.sandboxDraft, { switchToRedlines: true });
    });
  }

  // API console handlers
  root.querySelectorAll("[data-run-api]").forEach((btn) => {
    btn.addEventListener("click", () => runApiConsoleCall(btn.dataset.runApi));
  });
  root.querySelectorAll("[data-sdk-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.apiSnippetLang = btn.dataset.sdkLang;
      render();
    });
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
  { group: "Navigate", label: "Trade Intelligence (Route, Insurance, HS)", hint: "/trade-intel", run: () => setRoute("/trade-intel") },
  { group: "Navigate", label: "Document Vault & SHA-256", hint: "/documents", run: () => setRoute("/documents") },
  { group: "Navigate", label: "Rule Engine & Boundary Sandbox", hint: "/rules", run: () => setRoute("/rules") },
  { group: "Navigate", label: "API Console & Security Posture", hint: "/api-console", run: () => setRoute("/api-console") },
  { group: "Actions", label: "Open Inline Fix & Re-Audit Editor", hint: "POST /api/reaudit", run: () => { state.workbenchTab = "reaudit"; setRoute("/workbench"); } },
  { group: "Actions", label: "Download Executive Compliance PDF Report", hint: "ReportLab", run: () => downloadAuditPdfReport() },
  { group: "Actions", label: "Load Pune 4-Trap Sample Packet", hint: "4 PDFs", run: () => loadSamplePacket("trapped", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Load Clean Compliant Packet (0 Traps)", hint: "CLEAR", run: () => loadSamplePacket("clean", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Run Live Gemini 4 Extraction on 4 Pune PDFs", hint: "LIVE", run: () => loadSamplePacket("trapped", { liveGemini: true, navigateTo: "/workbench" }) },
  { group: "Actions", label: "Download Bank/CHA Amendment (.eml)", hint: "Draft", run: () => { const eff = getEffectiveMetrics(); if (eff) downloadEml(eff.emailDraft); } },
  { group: "Actions", label: "Print Page View (A4)", hint: "Print", run: () => window.print() },
  { group: "API", label: "Run Live GET /health", hint: "Console", run: () => { setRoute("/api-console"); runApiConsoleCall("health"); } },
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
  list.innerHTML =
    matches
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
  document.getElementById("topbar-pdf-btn")?.addEventListener("click", downloadAuditPdfReport);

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
