/**
 * ClearPort — Enterprise Global Maritime Trade, Shipment Tracking & Compliance App
 *
 * Feature overview & use cases:
 * - History API router serving a unified Buyer & Seller maritime platform grounded in the
 *   Google Stitch ClearPort design system (crisp white #FFFFFF + cool mist #F6F9FC + deep
 *   ocean navy #0A2540 + ocean blue #0066E5 + semantic emerald #047857):
 *   1. `/`           — Overview (full-bleed blue-hour port hero + elevated live shipment card,
 *                      interactive Seller/Buyer Bento, 3-step walkthrough, live computed savings)
 *   2. `/tracker`    — End-to-End 6-Stage Shipment Lifecycle Tracker for Sellers & Buyers
 *                      (Contract & LC -> Document Check -> Origin Port -> Ocean Transit ->
 *                      Destination Port -> Bank Payment & Savings) with shared action checklist
 *   3. `/workbench`  — Document Audit (PDF upload, live Gemini extraction, inline Fix & Re-Verify
 *                      via POST /api/reaudit, inline PDF viewer, Bank-Ready PDF Report download,
 *                      and owner-grouped Amendment Email)
 *   4. `/ports`      — Live Ports, Route Disruptions & Demurrage Cost Calculator (POST /api/trade-intel/route)
 *   5. `/savings`    — Visual Incoterms 2020 Risk Bar, Marine Insurance & 8-Digit HS Duty Savings
 *                      (POST /api/trade-intel/advisory)
 *   6. `/developers` — Discreet engineering hub (plus direct /rules, /documents, /api-console routes)
 */

const HISTORY_STORAGE_KEY = "clearport_audit_history_v3";
const FX_INR_PER_USD = 86.5;

const ROUTE_TITLES = {
  "/": "Overview",
  "/tracker": "Track Shipment",
  "/workbench": "Document Audit",
  "/ports": "Ports & Routes",
  "/trade-intel": "Ports & Routes",
  "/savings": "Cost & Insurance",
  "/developers": "Developers & API",
  "/rules": "Rule Engine & Sandbox",
  "/documents": "Document Vault",
  "/api-console": "API Console",
};

const SAMPLE_FILES = [
  { key: "01_Letter_of_Credit.pdf", short: "01", label: "Letter of Credit (MT700)", role: "Deutsche Bank AG" },
  { key: "02_Commercial_Invoice.pdf", short: "02", label: "Commercial Invoice", role: "SPC/EXP/2026-27/0419" },
  { key: "03_Packing_List.pdf", short: "03", label: "Export Packing List", role: "30 Wooden Crates" },
  { key: "04_Bill_of_Lading.pdf", short: "04", label: "Ocean Bill of Lading", role: "Maersk Line 3/3" },
];

const INCOTERM_VISUAL = {
  EXW: { sellerStages: 1, handoff: "Seller's factory gate", freight: "Buyer", insurance: "Buyer", summary: "Buyer handles export customs, loading, ocean freight, insurance, and import clearance." },
  FCA: { sellerStages: 2, handoff: "Origin CFS / nominated carrier", freight: "Buyer", insurance: "Buyer", summary: "Seller clears Indian export customs and hands cargo to buyer's carrier; buyer pays ocean freight." },
  FOB: { sellerStages: 3, handoff: "On board vessel at origin port", freight: "Buyer", insurance: "Buyer", summary: "Seller loads export-cleared cargo onto the vessel; risk and freight pass to buyer on board." },
  CFR: { sellerStages: 4, handoff: "Risk on board; freight paid to destination", freight: "Seller", insurance: "Buyer", summary: "Seller pays ocean freight to destination port (B/L Freight Prepaid), while buyer insures transit." },
  CIF: { sellerStages: 5, handoff: "Risk on board; freight & 110% marine cover by seller", freight: "Seller", insurance: "Seller (min 110%)", summary: "Seller pays ocean freight and transferable marine insurance (minimum 110% of CIF value under UCP 600)." },
  DDP: { sellerStages: 7, handoff: "Cleared & delivered at buyer's warehouse", freight: "Seller", insurance: "Seller", summary: "Seller carries end-to-end freight, insurance, destination customs clearance, and import duties." },
};

const INITIAL_ROUTE = normalizeRoute(window.location.pathname);

const state = {
  route: INITIAL_ROUTE,
  role: "seller", // seller | buyer
  trackerStage: 1, // 0..5 interactive stage in /tracker
  devTab: INITIAL_ROUTE === "/documents" ? "documents" : INITIAL_ROUTE === "/api-console" ? "api" : "rules", // rules | documents | api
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
  uploadedPdfUrls: {},
  workbenchTab: "redlines", // redlines | reaudit | pdf | matrix | proofs | email | json
  activePdfFile: "04_Bill_of_Lading.pdf",
  vaultPdfFile: "01_Letter_of_Credit.pdf",
  ruleFilterStatus: "ALL",
  reauditDraft: null,
  reauditBusy: false,
  pdfExportBusy: false,
  sandboxReport: null,
  sandboxDraft: null,
  routeIntelForm: {
    origin_port: "Nhava Sheva (INNSA), India",
    destination_port: "Rotterdam (NLRTM), Netherlands",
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
    origin_port: "Nhava Sheva (INNSA), India",
    destination_port: "Rotterdam (NLRTM), Netherlands",
    shipment_value_usd: 142500,
    incoterm: "CIF",
    hs_code: "8483.10.99",
  },
  advisoryResult: null,
  advisoryBusy: false,
  apiConsoleResult: null,
  apiConsoleBusy: false,
  apiSnippetLang: "curl",
  history: loadHistory(),
  runSnapshots: new Map(),
  isBusy: false,
  busyLabel: "",
  errorMsg: null,
  abortController: null,
};

// ---------------------------------------------------------------------------
// Core Formatting, Sanitization & Security Helpers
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

function safeHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw || "").trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    // Reject malformed or non-HTTP(S) URIs (javascript:, data:).
  }
  return null;
}

function fmtMoney(amount, currency = "USD") {
  const num = Number(amount || 0);
  const safeCcy = String(currency || "USD").replace(/[^A-Za-z0-9]/g, "") || "USD";
  const symbol = safeCcy === "USD" ? "$" : `${safeCcy}\u00A0`;
  return `${symbol}${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtMoneyWhole(amount, currency = "USD") {
  const num = Math.round(Number(amount || 0));
  const safeCcy = String(currency || "USD").replace(/[^A-Za-z0-9]/g, "") || "USD";
  const symbol = safeCcy === "USD" ? "$" : `${safeCcy}\u00A0`;
  return `${symbol}${num.toLocaleString("en-US")}`;
}

function fmtInr(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function fmtInrExact(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function todayIsoDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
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
    info: "bg-ocean-navy text-white border-sky-400/40",
  };
  const card = document.createElement("div");
  card.setAttribute("role", tone === "error" ? "alert" : "status");
  card.className = `toast-card rounded-lg border px-3.5 py-2.5 shadow-lg text-xs flex items-start justify-between gap-2.5 ${styles[tone] || styles.info}`;
  card.innerHTML = `
    <span class="leading-snug">${escapeHtml(message)}</span>
    <button type="button" aria-label="Dismiss notification" class="shrink-0 min-w-[28px] min-h-[28px] -mr-1 -mt-0.5 rounded hover:bg-white/15 font-bold text-sm inline-flex items-center justify-center">&times;</button>
  `;
  const remove = () => { if (card.parentNode) card.parentNode.removeChild(card); };
  card.querySelector("button")?.addEventListener("click", remove);
  region.appendChild(card);
  while (region.children.length > 2) region.removeChild(region.firstChild);
  setTimeout(remove, tone === "error" ? 9000 : 5000);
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
  if (typeof detail === "object") return detail.message || detail.detail || JSON.stringify(detail);
  return String(detail);
}

function formatApiError(status, detail, fallback) {
  const cleanDetail = normalizeErrorDetail(detail);
  if (status === 422) return cleanDetail || fallback || "Please check the entered fields and try again.";
  if (status === 429) return cleanDetail || "Rate limit or spend cap reached. Please retry shortly.";
  if (status === 503) return cleanDetail || "Live AI service is briefly busy. Please retry in a few seconds.";
  return cleanDetail || fallback || `Request failed (HTTP ${status})`;
}

// ---------------------------------------------------------------------------
// Dynamic Corridor, Party & PDF Helpers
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
  return (base || fallback).slice(0, 18);
}

function shortOrgName(orgText, fallback) {
  if (!orgText) return fallback;
  const head = orgText.split(",")[0].trim();
  return head.length > 30 ? `${head.slice(0, 29)}…` : head;
}

function extractIncotermCode(raw) {
  const m = String(raw || "").toUpperCase().match(/\b(FOB|CIF|CFR|EXW|DDP|FCA)\b/);
  return m ? m[1] : "CIF";
}

function deriveCorridor(report) {
  const b = report?.extracted_bundle || {};
  const lc = b.letter_of_credit;
  const inv = b.commercial_invoice;
  const pl = b.packing_list;
  const bl = b.bill_of_lading;
  const originRaw = lc?.port_of_loading || bl?.port_of_loading || "Nhava Sheva (INNSA), India";
  const destRaw = lc?.port_of_discharge || bl?.port_of_discharge || "Rotterdam (NLRTM), Netherlands";
  const originCode = extractPortCode(originRaw, "POL");
  const destCode = extractPortCode(destRaw, "POD");
  const isSuezLane =
    /(INNSA|INMUN|INMAA|JNPT|NHAVA|MUNDRA)/i.test(originRaw) &&
    /(NLRTM|DEHAM|BEANR|ROTTERDAM|HAMBURG|ANTWERP|EUROPE|UK|FELIXSTOWE)/i.test(destRaw);
  const blNo = bl?.bl_number || "Pending B/L";
  const carrier = /MAEU/i.test(blNo) ? "Maersk Line" : bl?.vessel_voyage || "Ocean Carrier";
  return {
    originRaw,
    destRaw,
    originCode,
    destCode,
    originShort: shortPortName(originRaw, originCode),
    destShort: shortPortName(destRaw, destCode),
    midpointLabel: isSuezLane ? "Suez Canal" : "Ocean Transit",
    beneficiaryShort: shortOrgName(lc?.beneficiary, state.packetMeta?.exporter || "Exporter"),
    applicantShort: shortOrgName(lc?.applicant, state.packetMeta?.importer || "Importer"),
    issuingBank: shortOrgName(lc?.issuing_bank, "Issuing Bank"),
    lcNumber: lc?.lc_number || inv?.lc_number_ref || "N/A",
    invoiceNumber: inv?.invoice_number || "N/A",
    blNumber: blNo,
    carrier,
    vesselVoyage: bl?.vessel_voyage || "Scheduled Container Vessel",
    packages: pl?.total_packages ?? bl?.total_packages ?? 0,
    grossWeightKg: Number(pl?.gross_weight_kg ?? bl?.gross_weight_kg ?? 0),
    currency: lc?.currency || inv?.currency || "USD",
    amount: Number(inv?.total_amount ?? lc?.max_amount ?? 0),
    lcMaxAmount: Number(lc?.max_amount ?? inv?.total_amount ?? 0),
    tolerancePct: Number(lc?.tolerance_pct ?? 0),
    hsCode: lc?.hs_code || inv?.hs_code || "8483.10.99",
    incotermRaw: lc?.incoterm || inv?.incoterm || "CIF Rotterdam",
    incotermCode: extractIncotermCode(lc?.incoterm || inv?.incoterm),
    cargoType: lc?.goods_description || inv?.goods_description || "Export Container Cargo",
    latestShipDate: lc?.latest_shipment_date || "—",
    blShipDate: bl?.shipped_on_board_date || "—",
    expiryDate: lc?.expiry_date || "—",
    freightTerms: bl?.freight_terms || "—",
    rodtepPresent: Boolean(inv?.rodtep_declaration_present),
  };
}

function revokeUploadedPdfUrls() {
  for (const url of Object.values(state.uploadedPdfUrls)) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  state.uploadedPdfUrls = {};
}

function registerUploadedPdfUrls(files) {
  revokeUploadedPdfUrls();
  const map = {};
  for (const f of files || []) map[f.name] = URL.createObjectURL(f);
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
  state.routeIntelResult = null;
  state.advisoryResult = null;
  if (!silent) {
    showToast(`Synced route & cost inputs from shipment ${c.lcNumber}.`, "info");
    render();
  }
}

// ---------------------------------------------------------------------------
// Audit Run History & Restorable In-Session Snapshots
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
  const deduped = state.history.filter(
    (h) => !(h.label === label && h.status === report.status && h.discrepancy_count === report.discrepancy_count)
  );
  state.history = [entry, ...deduped].slice(0, 6);
  const retained = new Set(state.history.map((h) => h.id));
  for (const snapId of state.runSnapshots.keys()) {
    if (!retained.has(snapId)) state.runSnapshots.delete(snapId);
  }
  try { localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(state.history)); } catch { /* ignore */ }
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
  showToast(
    !isSample && !Object.keys(state.uploadedPdfUrls).length
      ? "Restored audit summary (re-upload PDFs to view pages inline)."
      : "Restored previous audit snapshot.",
    "info"
  );
}

// ---------------------------------------------------------------------------
// Derived Compliance, Demurrage & Savings Metrics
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
  let delayRisk = "Ready for clean bank presentation and customs clearance.";
  let delayWindowShort = "0 days";
  if (breakdown.CRITICAL > 0 || breakdown.HIGH >= 3) {
    status = "REJECT_RISK";
    delayRisk = "Likely bank hold (7–14 business days delay plus port demurrage and amendment charges).";
    delayWindowShort = "7–14 days";
  } else if (breakdown.HIGH > 0 || breakdown.MEDIUM > 0) {
    status = "WARNING";
    delayRisk = "Moderate scrutiny risk (2–5 business days bank query or customs clarification).";
    delayWindowShort = "2–5 days";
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
        `Subject: READY FOR BANK PRESENTATION — LC ${lcNo} / Invoice ${invNo}\n\n` +
        `All previously flagged document discrepancies are resolved in this preview.\n` +
        `Save your changes in Fix & Re-Verify or upload the updated PDFs to generate a certified clear report.`;
    } else {
      const lines = active.map(
        (d, i) =>
          `${i + 1}. [${d.severity}] ${d.title} (${d.rule_ref})\n` +
          `   Owner   : ${d.action_owner}\n` +
          `   Expected: ${d.expected_value}\n` +
          `   Found   : ${d.found_value}\n` +
          `   Action  : ${d.recommended_fix}`
      );
      emailDraft =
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

function computeClientDemurrage(form) {
  const days = Math.max(0, Number(form.delay_days || 0));
  const dem = Number(form.daily_demurrage_inr || 0) * days;
  const det = Number(form.daily_detention_inr || 0) * days;
  const pen = Number(form.container_value_inr || 0) * (Number(form.lc_penalty_pct_per_week || 0) / 100) * (days / 7);
  const totalInr = dem + det + pen;
  return { demurrageInr: dem, detentionInr: det, penaltyInr: pen, totalInr, totalUsd: totalInr / FX_INR_PER_USD };
}

function buildLifecycleStages(report, eff, c) {
  const docsClean = eff && eff.status === "CLEAR";
  const hasOriginHold = eff?.active.some((d) => ["UCP-006A", "UCP-006B", "UCP-006C", "UCP-006D", "IND-001", "IND-002"].includes(d.id));
  const hasDestHold = eff?.active.some((d) => ["UCP-007B", "UCP-007D", "UCP-007E"].includes(d.id));
  const routeRisk = state.routeIntelResult?.overall_risk_level;
  return [
    {
      key: "contract",
      short: "Contract & LC",
      title: "1. Contract & Letter of Credit Terms",
      state: report?.extracted_bundle?.letter_of_credit ? "done" : "hold",
      badge: report?.extracted_bundle?.letter_of_credit ? "Verified" : "Missing LC",
      summary: `Irrevocable LC ${c.lcNumber} issued by ${c.issuingBank} for ${fmtMoney(c.lcMaxAmount, c.currency)} (±${c.tolerancePct}%) under ${c.incotermRaw}.`,
      metrics: [
        ["Latest Shipment", c.latestShipDate],
        ["LC Expiry", c.expiryDate],
        ["Trade Term", c.incotermRaw],
      ],
      ctaLabel: "Review LC Terms",
      ctaAction: () => { state.workbenchTab = "matrix"; setRoute("/workbench"); },
    },
    {
      key: "docs",
      short: "Docs Check",
      title: "2. Pre-Shipment Document Verification",
      state: docsClean ? "done" : "hold",
      badge: docsClean ? "Cleared" : `${eff?.active.length || 0} Issue(s)`,
      summary: docsClean
        ? `All ${report?.rules_passed || 20} banking and Indian Customs rules passed with zero bank discrepancy exposure.`
        : `${eff?.active.length || 0} document mismatch(es) detected before bank submission, putting ${fmtMoney(eff?.totalExposure || 0, "USD")} directly at risk.`,
      metrics: [
        ["Checks Passed", `${report?.rules_passed ?? 0} of ${report?.rules_checked ?? 20}`],
        ["Bank Fees at Risk", fmtMoney(eff?.bankFee || 0, "USD")],
        ["RoDTEP at Risk", fmtMoney(eff?.rodtepRisk || 0, "USD")],
      ],
      ctaLabel: docsClean ? "Download PDF Report" : "Fix Issues Inline",
      ctaAction: () => {
        if (docsClean) downloadAuditPdfReport();
        else { state.workbenchTab = "reaudit"; setRoute("/workbench"); }
      },
    },
    {
      key: "origin",
      short: "Origin Port",
      title: `3. Origin Port & Customs (${c.originShort})`,
      state: docsClean ? "done" : hasOriginHold ? "warn" : "active",
      badge: docsClean ? "Ready for Gate-In" : hasOriginHold ? "Customs Hold Risk" : "Scheduled",
      summary: hasOriginHold
        ? `Resolve weight parity (${c.grossWeightKg} kg), HS code alignment (${c.hsCode}), and RoDTEP claim before ICEGATE Shipping Bill gate-in at ${c.originRaw}.`
        : `Cargo (${c.packages} packages, ${c.grossWeightKg} kg) and Indian Customs HS ${c.hsCode} are aligned for smooth gate-in at ${c.originRaw}.`,
      metrics: [
        ["Origin Gateway", `${c.originShort} (${c.originCode})`],
        ["Package Tally", `${c.packages} packages`],
        ["RoDTEP Declaration", c.rodtepPresent ? "Included" : "Missing"],
      ],
      ctaLabel: "Inspect Origin Docs",
      ctaAction: () => { state.workbenchTab = "pdf"; state.activePdfFile = "03_Packing_List.pdf"; setRoute("/workbench"); },
    },
    {
      key: "transit",
      short: "Ocean Transit",
      title: `4. Ocean Transit & Live Route (${c.midpointLabel})`,
      state: docsClean ? "active" : "upcoming",
      badge: routeRisk ? `${routeRisk} Route Risk` : docsClean ? "In Transit" : "Awaiting Docs",
      summary: state.routeIntelResult
        ? state.routeIntelResult.executive_summary
        : `Carrier ${c.carrier} on lane ${c.originCode} to ${c.destCode} via ${c.midpointLabel}. Run a live web check to see current Red Sea/Suez transit advisories and port wait times.`,
      metrics: [
        ["Carrier", c.carrier],
        ["B/L On-Board Date", c.blShipDate],
        ["Live Route Alerts", state.routeIntelResult ? `${state.routeIntelResult.disruption_alerts.length} active` : "Not checked yet"],
      ],
      ctaLabel: "Check Live Ports & Routes",
      ctaAction: () => setRoute("/ports"),
    },
    {
      key: "dest",
      short: c.destShort,
      title: `5. Destination Port & Customs (${c.destShort})`,
      state: hasDestHold ? "warn" : "upcoming",
      badge: hasDestHold ? "B/L Terms Mismatch" : "Pre-Arrival Ready",
      summary: `Destination discharge at ${c.destRaw} under ${c.incotermRaw} (${c.freightTerms}). Verify clean on-board B/L status, destination certifications, and 110% marine cover prior to arrival.`,
      metrics: [
        ["Destination Port", `${c.destShort} (${c.destCode})`],
        ["Freight Terms", c.freightTerms],
        ["HS Code", c.hsCode],
      ],
      ctaLabel: "Check Insurance & Duties",
      ctaAction: () => setRoute("/savings"),
    },
    {
      key: "payment",
      short: "Bank Release",
      title: "6. Clean Bank Payment & Cost Savings",
      state: docsClean ? "done" : "upcoming",
      badge: docsClean ? "Bankable" : "Pending Fixes",
      summary: docsClean
        ? `Present clean documents to ${c.issuingBank} on or before ${report?.presentation_deadline || c.expiryDate} to collect ${fmtMoney(c.amount, c.currency)} with zero discrepancy deductions.`
        : `Fixing all active discrepancies before presentation protects ${fmtMoney(eff?.totalExposure || 0, "USD")} in bank fees & duty remission and prevents costly buyer demurrage.`,
      metrics: [
        ["Presentation Cutoff", report?.presentation_deadline || "—"],
        ["Invoice Value", fmtMoney(c.amount, c.currency)],
        ["Direct Savings Found", fmtMoney(eff?.totalExposure || 0, "USD")],
      ],
      ctaLabel: "Download Compliance PDF",
      ctaAction: () => downloadAuditPdfReport(),
    },
  ];
}

// ---------------------------------------------------------------------------
// Inline Bundle Edit Draft Helpers (Shared by Fix & Re-Verify + Rule Sandbox)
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
    if (isDeveloperRoute(state.route)) render();
  } catch { /* non-fatal */ }
}

async function loadSamplePacket(scenario = "trapped", { liveGemini = false, navigateTo = null } = {}) {
  if (state.abortController) state.abortController.abort();
  const controller = new AbortController();
  state.abortController = controller;
  state.isBusy = true;
  state.busyLabel = liveGemini ? "Reading all 4 shipping PDFs with live AI…" : "Loading shipment documents…";
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  if (navigateTo) setRoute(navigateTo, { skipRender: true });
  render();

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
        ? "Compliant Sample Shipment"
        : liveGemini
        ? "Live AI PDF Extraction"
        : "Pune → Rotterdam Sample",
      payload.audit_report,
      payload.packet_metadata
    );
    if (liveGemini) {
      showToast(
        `Live document scan complete (${(payload.audit_report.processing_ms / 1000).toFixed(1)}s): ${payload.audit_report.discrepancy_count} issues caught.`,
        "success"
      );
    }
    announce(`Audit loaded: ${payload.audit_report.discrepancy_count} issues found`);
  } catch (err) {
    if (err.name !== "AbortError" && state.abortController === controller) {
      state.errorMsg = err.message || "Could not load shipment packet.";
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
  state.busyLabel = `Scanning ${state.selectedFiles.length} uploaded PDF(s) and verifying compliance rules…`;
  state.errorMsg = null;
  state.simulatedResolvedIds.clear();
  render();

  const filesCopy = [...state.selectedFiles];
  const formData = new FormData();
  for (const file of filesCopy) formData.append("files", file, file.name);

  try {
    const res = await fetch("/api/audit", { method: "POST", body: formData, signal: controller.signal });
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
      exporter: report.extracted_bundle?.letter_of_credit?.beneficiary || "Uploaded Shipment",
      importer: report.extracted_bundle?.letter_of_credit?.applicant || "Consignee",
      issuing_bank: report.extracted_bundle?.letter_of_credit?.issuing_bank || "Issuing Bank",
      corridor: `${c.originRaw} -> ${c.destRaw}`,
      files: filesCopy.map((f) => f.name),
      download_urls: {},
      description: "Custom shipment documents audited live.",
      document_digests: [],
    };
    state.activePdfFile = filesCopy[0].name;
    state.vaultPdfFile = filesCopy[0].name;
    state.reauditDraft = initBundleEditDraft(report.extracted_bundle, false);
    state.sandboxDraft = initBundleEditDraft(report.extracted_bundle, false);
    state.sandboxReport = report;
    syncTradeIntelFromActiveReport({ silent: true });
    pushHistory(`Uploaded (${filesCopy.length} PDFs)`, report, state.packetMeta);
    showToast(
      report.status === "CLEAR"
        ? `Documents cleared with zero discrepancies (${(report.processing_ms / 1000).toFixed(1)}s).`
        : `Audit complete: ${report.discrepancy_count} issue(s) to resolve before shipping.`,
      report.status === "CLEAR" ? "success" : "info"
    );
  } catch (err) {
    if (err.name !== "AbortError" && state.abortController === controller) {
      state.errorMsg = err.message || "Could not audit uploaded PDFs.";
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
      body: JSON.stringify({ extracted_bundle: mutated, audit_date: d.audit_date }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = formatApiError(res.status, err.detail, `Re-verification failed (HTTP ${res.status})`);
      showToast(msg, "error");
      throw new Error(msg);
    }
    const updated = await res.json();
    state.report = updated;
    state.simulatedResolvedIds.clear();
    const isSample = state.packetMeta?.scenario !== "uploaded";
    state.reauditDraft = initBundleEditDraft(updated.extracted_bundle, isSample);
    state.reauditDraft.audit_date = d.audit_date;
    state.sandboxDraft = initBundleEditDraft(updated.extracted_bundle, isSample);
    state.sandboxDraft.audit_date = d.audit_date;
    state.sandboxReport = updated;
    syncTradeIntelFromActiveReport({ silent: true });
    pushHistory(updated.status === "CLEAR" ? "Updated & Cleared" : `Updated (${updated.discrepancy_count} left)`, updated, state.packetMeta);
    if (switchToRedlines) state.workbenchTab = "redlines";
    showToast(
      updated.status === "CLEAR"
        ? "All discrepancies resolved — shipment documents are bank-ready."
        : `Re-verified: ${updated.discrepancy_count} issue(s) still need attention.`,
      updated.status === "CLEAR" ? "success" : "info"
    );
  } catch (err) {
    state.errorMsg = err.message || "Could not re-verify updated fields.";
  } finally {
    state.reauditBusy = false;
    syncChrome();
    render();
  }
}

async function downloadAuditPdfReport() {
  if (!state.report || state.pdfExportBusy) return;
  state.pdfExportBusy = true;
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
    const lcNo = (state.report.extracted_bundle?.letter_of_credit?.lc_number || "EXPORT-PACKET").replace(/[^A-Za-z0-9._-]/g, "_");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ClearPort-PreAudit-${lcNo}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`Downloaded ClearPort-PreAudit-${lcNo}.pdf (${(blob.size / 1024).toFixed(1)} KB).`, "success");
  } catch (err) {
    state.errorMsg = err.message || "Could not generate compliance PDF.";
  } finally {
    state.pdfExportBusy = false;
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
      const msg = formatApiError(res.status, err.detail, `Route check failed (HTTP ${res.status})`);
      showToast(msg, res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    state.routeIntelResult = await res.json();
    showToast(`Live port & route intelligence updated (${state.routeIntelResult.sources.length} verified sources).`, "success");
  } catch (err) {
    state.errorMsg = err.message || "Live route intelligence failed.";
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
      const msg = formatApiError(res.status, err.detail, `Advisory check failed (HTTP ${res.status})`);
      showToast(msg, res.status === 429 || res.status === 503 ? "warn" : "error");
      throw new Error(msg);
    }
    state.advisoryResult = await res.json();
    showToast(`Insurance & HS ${state.advisoryResult.hs_market.normalized_8digit} savings report ready.`, "success");
  } catch (err) {
    state.errorMsg = err.message || "Insurance & HS advisory failed.";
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
    const refDate = state.reauditDraft?.audit_date || todayIsoDate();
    if (endpointKey === "health") res = await fetch("/health");
    else if (endpointKey === "rules") res = await fetch("/api/rules");
    else if (endpointKey === "sample_trapped") res = await fetch("/api/sample-packet?scenario=trapped");
    else if (endpointKey === "sample_clean") res = await fetch("/api/sample-packet?scenario=clean");
    else if (endpointKey === "verify_bundle") {
      res = await fetch(`/api/verify-bundle?audit_date=${encodeURIComponent(refDate)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state.report?.extracted_bundle || {}),
      });
    } else if (endpointKey === "reaudit") {
      res = await fetch("/api/reaudit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extracted_bundle: state.report?.extracted_bundle || {}, audit_date: refDate }),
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
        const hdr = await blob.slice(0, 8).text();
        state.apiConsoleResult = {
          endpointKey,
          status: res.status,
          ms,
          json: {
            content_type: res.headers.get("content-type"),
            content_disposition: res.headers.get("content-disposition"),
            pdf_bytes: blob.size,
            pdf_magic_header: hdr.trim(),
          },
        };
      } else {
        state.apiConsoleResult = { endpointKey, status: res.status, ms, json: await res.json().catch(() => ({})) };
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
// Navigation, Role State & Top Chrome Sync
// ---------------------------------------------------------------------------

function isDeveloperRoute(route) {
  return route === "/developers" || route === "/rules" || route === "/documents" || route === "/api-console";
}

function setRole(role) {
  state.role = role === "buyer" ? "buyer" : "seller";
  syncChrome();
  render();
  announce(`Switched view to ${state.role === "buyer" ? "Importer (Buyer)" : "Exporter (Seller)"}`);
}

function syncChrome() {
  document.title = `${ROUTE_TITLES[state.route] || "ClearPort"} — ClearPort`;
  const effectiveNav =
    state.route === "/trade-intel"
      ? "/ports"
      : isDeveloperRoute(state.route)
      ? "/developers"
      : state.route;

  document.querySelectorAll("[data-nav]").forEach((el) => {
    const target = el.getAttribute("data-nav");
    if (target === effectiveNav) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });

  document.querySelectorAll("[data-set-role]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.setRole === state.role));
  });

  const badge = document.getElementById("nav-audit-badge");
  const eff = getEffectiveMetrics();
  if (badge && eff) {
    if (eff.active.length > 0) {
      badge.textContent = String(eff.active.length);
      badge.className = "ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-red-100 text-red-700";
    } else {
      badge.textContent = "0";
      badge.className = "ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-emerald-100 text-emerald-800";
    }
  }
}

function setRoute(path, { replace = false, skipRender = false } = {}) {
  const next = normalizeRoute(path);
  if (state.route !== next) state.errorMsg = null;
  if (next === "/rules") state.devTab = "rules";
  else if (next === "/documents") state.devTab = "documents";
  else if (next === "/api-console") state.devTab = "api";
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
// Shared Visual Components (Sea Corridor SVG, Risk Gauge, Citations)
// ---------------------------------------------------------------------------

function renderCorridorSvgHtml(eff, report) {
  const c = deriveCorridor(report || state.report);
  const st = eff?.status || "REJECT_RISK";
  const color = st === "CLEAR" ? "#10B981" : st === "WARNING" ? "#F59E0B" : "#EF4444";
  const dash = st === "CLEAR" ? "0" : st === "WARNING" ? "125" : "245";
  const tx = st === "CLEAR" ? "translate(382px, 48px)" : st === "WARNING" ? "translate(282px, 68px)" : "translate(152px, 38px)";
  return `
    <svg viewBox="0 0 420 110" class="w-full h-auto block" role="img" aria-label="Ocean shipping route from ${escapeHtml(c.originShort)} to ${escapeHtml(c.destShort)}">
      <line x1="0" y1="56" x2="420" y2="56" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 4" />
      <path d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2.5" stroke-dasharray="5 5" />
      <path class="corridor-route-fill" d="M 38 56 C 95 56, 105 38, 152 38 C 215 38, 225 68, 282 68 C 325 68, 345 48, 382 48" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="372" stroke-dashoffset="${dash}" />
      <circle cx="38" cy="56" r="5" fill="#0A2540" stroke="#38BDF8" stroke-width="2" />
      <text x="38" y="80" text-anchor="middle" fill="#E2E8F0" font-family="IBM Plex Sans, sans-serif" font-size="9" font-weight="600">Factory</text>
      <circle cx="152" cy="38" r="6" fill="#0A2540" stroke="${color}" stroke-width="2.2" />
      <text x="152" y="20" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">${escapeHtml(c.originCode)}</text>
      <text x="152" y="57" text-anchor="middle" fill="#CBD5E1" font-family="IBM Plex Sans, sans-serif" font-size="8.5">${escapeHtml(c.originShort)}</text>
      <circle cx="282" cy="68" r="4.5" fill="#0A2540" stroke="#94A3B8" stroke-width="1.8" />
      <text x="282" y="88" text-anchor="middle" fill="#CBD5E1" font-family="IBM Plex Sans, sans-serif" font-size="8.5">${escapeHtml(c.midpointLabel)}</text>
      <circle cx="382" cy="48" r="6" fill="#0A2540" stroke="${st === "CLEAR" ? "#10B981" : "#94A3B8"}" stroke-width="2" />
      <text x="382" y="29" text-anchor="middle" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700">${escapeHtml(c.destCode)}</text>
      <text x="382" y="69" text-anchor="middle" fill="#CBD5E1" font-family="IBM Plex Sans, sans-serif" font-size="8.5">${escapeHtml(c.destShort)}</text>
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
      ? "#047857"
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
        <span class="font-mono font-bold text-lg text-ocean-navy tabular-nums leading-none">${clamped}</span>
        <span class="text-[10px] font-medium text-slate-600 mt-0.5">Risk</span>
      </div>
    </div>`;
}

function renderGroundingSourcesHtml(sources, queries, meta) {
  const validSources = (sources || [])
    .map((s) => ({ ...s, safeUrl: safeHttpUrl(s.url) }))
    .filter((s) => Boolean(s.safeUrl));
  return `
    <div class="card-surface p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2.5">
        <h3 class="font-display font-semibold text-sm text-ocean-navy">Verified public web sources (${validSources.length})</h3>
        <span class="font-mono text-xs text-slate-500 tabular-nums">${escapeHtml(meta.generated_at_utc)}</span>
      </div>
      ${
        queries?.length
          ? `<div class="flex flex-wrap items-center gap-1.5 text-xs">
              <span class="text-slate-500">Searched:</span>
              ${queries.map((q) => `<span class="px-2.5 py-0.5 rounded-full bg-mist border border-hairline text-slate-700">${escapeHtml(q)}</span>`).join("")}
            </div>`
          : ""
      }
      ${
        validSources.length
          ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              ${validSources
                .map(
                  (s) => `
                <a href="${escapeHtml(s.safeUrl)}" target="_blank" rel="noopener noreferrer" class="min-w-0 p-3 rounded-lg border border-hairline bg-mist hover:border-brand text-xs space-y-1 block transition-colors">
                  <p class="font-medium text-ocean-navy truncate">${escapeHtml(s.title)}</p>
                  ${s.snippet ? `<p class="text-slate-600 line-clamp-2">${escapeHtml(s.snippet)}</p>` : ""}
                </a>`
                )
                .join("")}
            </div>`
          : `<p class="text-xs text-slate-600">Live web check completed with no external links attached.</p>`
      }
      <p class="text-xs text-slate-500 pt-2 border-t border-hairline">${escapeHtml(meta.disclaimer || "")}</p>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 1: / (Overview — Google Stitch ClearPort Enterprise Landing)
// ---------------------------------------------------------------------------

function viewOverview() {
  const eff = getEffectiveMetrics();
  const c = deriveCorridor(state.report);
  const liveDem = computeClientDemurrage(state.routeIntelForm);
  const docsClean = eff?.status === "CLEAR";
  const stages = buildLifecycleStages(state.report, eff, c);
  const activeStageIdx = docsClean ? 3 : 1; // Ocean Transit if cleared, Document Check if holding
  const insuredCover = c.amount * 1.1;
  const isSeller = state.role === "seller";

  const rolePanel = isSeller
    ? {
        badge: "Exporter Workflow",
        headline: "Get paid on time without bank rejections",
        lead: "Catch Letter of Credit mismatches before your documents reach the negotiating bank, and claim every rupee of Indian export duty remission.",
        footerLabel: "Active shipment status",
        footerMetric: docsClean ? "0 discrepancies — Ready for bank" : `${eff?.active.length || 0} issues caught before sailing`,
        footerCta: "Open Document Audit",
        footerHref: "/workbench",
        cards: [
          {
            title: "Prevent LC bank rejections",
            body: "Cross-check your Commercial Invoice, Packing List, and Bill of Lading against LC clauses to eliminate costly discrepancy fees and payment holds.",
            href: "/workbench",
            action: "Audit shipping documents",
          },
          {
            title: "Claim full RoDTEP remission",
            body: "Verify 8-digit ITC-HS codes and mandatory RoDTEP declarations on your invoice so export incentives are never forfeited at customs.",
            href: "/savings",
            action: "Check HS & duty incentives",
          },
          {
            title: "Meet vessel cut-offs with confidence",
            body: "Monitor origin gate-in readiness, weighbridge weight parity, and live port congestion so your container never misses its sailing.",
            href: "/ports",
            action: "Check port conditions",
          },
        ],
      }
    : {
        badge: "Importer Workflow",
        headline: "Receive cargo on time without port holds or demurrage",
        lead: "Verify that your supplier's documents match your Letter of Credit before funds release, and track destination berth conditions in real time.",
        footerLabel: "Protected arrival value",
        footerMetric: `${fmtMoneyWhole(c.amount, c.currency)} covered under ${c.incotermCode}`,
        footerCta: "Track Shipment Lifecycle",
        footerHref: "/tracker",
        cards: [
          {
            title: "Verify clean documents before payment",
            body: "Confirm your supplier shipped on time with the exact material grade, weight, and Clean On-Board Bill of Lading before your bank settles.",
            href: "/workbench",
            action: "Review supplier documents",
          },
          {
            title: "Avoid surprise port demurrage",
            body: "Track Red Sea/Suez transit delays and destination port congestion early, model daily storage costs, and notify stakeholders ahead of arrival.",
            href: "/ports",
            action: "Model route & demurrage",
          },
          {
            title: "Confirm insurance & landed duties",
            body: "See exact Seller vs. Buyer risk transfer under Incoterms 2020, verify 110% ICC-A marine cover, and preview destination tariffs & certificates.",
            href: "/savings",
            action: "Inspect Incoterms & cover",
          },
        ],
      };

  return `
    <!-- 1. Full-Bleed Blue-Hour Container Terminal Hero -->
    <section class="photo-hero-port text-white">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <!-- Left Copy & 2 Clean CTAs -->
          <div class="lg:col-span-6 space-y-6">
            <h1 class="display-h1 font-display font-bold text-4xl sm:text-5xl lg:text-[54px] leading-[1.08] text-white">
              Ship across borders without delays or surprise fees.
            </h1>
            <p class="text-base sm:text-lg text-slate-200 leading-relaxed max-w-[52ch]">
              ClearPort helps both exporters and importers verify shipping documents, track cargo port-to-port, check live route disruptions, and uncover hidden cost savings.
            </p>
            <div class="flex flex-wrap items-center gap-3.5 pt-2">
              <a href="/workbench" data-nav="/workbench" class="btn-tactile inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-lg bg-brand hover:bg-brand-hover text-white font-semibold text-sm">
                <span>Audit your documents</span>
              </a>
              <a href="/tracker" data-nav="/tracker" class="btn-tactile inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-lg border border-white/30 bg-white/10 hover:bg-white/20 text-white font-semibold text-sm">
                <span>Track live shipment</span>
              </a>
            </div>
          </div>

          <!-- Right Elevated Pure-White Floating Live Shipment Overview Card -->
          <div class="lg:col-span-6">
            ${
              !state.report
                ? `<div class="card-float p-6 sm:p-7 text-slate-900 space-y-4">
                    <div class="flex items-center justify-between">
                      <span class="text-xs font-medium text-slate-500">Live Shipment Overview</span>
                      <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-soft text-brand">Loading shipment…</span>
                    </div>
                    <h2 class="font-display font-bold text-lg text-ocean-navy">Preparing Pune to Rotterdam trade dossier</h2>
                    <progress class="pipeline-progress" aria-label="Loading shipment overview"></progress>
                    <p class="text-xs text-slate-500">Running 20-rule document compliance and corridor calculations.</p>
                  </div>`
                : `<div class="card-float p-6 sm:p-7 text-slate-900 space-y-5">
              <!-- Card Header -->
              <div class="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-hairline">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-medium text-slate-500">Live Shipment Overview</span>
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      docsClean ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                    }">
                      <span class="w-1.5 h-1.5 rounded-full ${docsClean ? "bg-emerald-600" : "bg-red-600"}"></span>
                      ${docsClean ? "Cleared to Sail" : "Action Needed Before Sailing"}
                    </span>
                  </div>
                  <h2 class="font-display font-bold text-lg sm:text-xl text-ocean-navy mt-1">
                    ${escapeHtml(c.originShort)} to ${escapeHtml(c.destShort)}
                  </h2>
                  <p class="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                    LC ${escapeHtml(c.lcNumber)} &middot; ${fmtMoneyWhole(c.amount, c.currency)} &middot; ${escapeHtml(c.incotermCode)}
                  </p>
                </div>
                <div class="text-left sm:text-right shrink-0">
                  <span class="text-xs text-slate-500 block">Carrier</span>
                  <span class="text-sm font-semibold text-ocean-navy">${escapeHtml(c.carrier)}</span>
                </div>
              </div>

              <!-- 6-Stage Horizontal Port-to-Port Progress Bar -->
              <div>
                <div class="flex items-center justify-between text-xs mb-2">
                  <span class="font-semibold text-ocean-navy">Port-to-Port Progress</span>
                  <span class="font-medium text-brand tabular-nums">Stage ${activeStageIdx + 1} of 6 &middot; ${escapeHtml(stages[activeStageIdx].short)}</span>
                </div>
                <div class="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  ${stages
                    .map((st, idx) => {
                      const barCls =
                        st.state === "done"
                          ? "bg-emerald-600"
                          : st.state === "hold"
                          ? "bg-red-600"
                          : st.state === "active"
                          ? "bg-brand"
                          : st.state === "warn"
                          ? "bg-amber-500"
                          : "bg-slate-200";
                      const lblCls =
                        idx === activeStageIdx
                          ? st.state === "hold"
                            ? "text-red-700 font-semibold"
                            : "text-brand font-semibold"
                          : "text-slate-600";
                      return `
                        <button type="button" data-open-stage="${idx}" class="text-left group min-h-[44px] py-1.5 flex flex-col justify-center focus-visible:outline-brand rounded">
                          <div class="h-2 rounded-full ${barCls} transition-opacity group-hover:opacity-80"></div>
                          <span class="block text-[11px] ${lblCls} mt-1.5 truncate">${escapeHtml(st.short)}</span>
                        </button>`;
                    })
                    .join("")}
                </div>
              </div>

              <!-- Live Status Tiles -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <a href="/workbench" data-nav="/workbench" class="flex items-start gap-3 p-3.5 rounded-lg border transition-colors ${
                  docsClean
                    ? "bg-emerald-50/70 border-emerald-200 hover:border-emerald-400"
                    : "bg-red-50/70 border-red-200 hover:border-red-400"
                }">
                  <span class="w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-white text-xs font-bold ${
                    docsClean ? "bg-emerald-600" : "bg-red-600"
                  }" aria-hidden="true">${docsClean ? "✓" : "!"}</span>
                  <div class="min-w-0">
                    <span class="text-xs font-semibold block ${docsClean ? "text-emerald-950" : "text-red-950"}">
                      ${docsClean ? "Documents Cleared" : `${eff?.active.length || 0} Document Issues Found`}
                    </span>
                    <span class="text-xs ${docsClean ? "text-emerald-800" : "text-red-800"}">
                      ${docsClean ? "LC, Invoice, Packing List & B/L verified" : "Fix dates, weight, specs & HS inline"}
                    </span>
                  </div>
                </a>

                <a href="/ports" data-nav="/ports" class="flex items-start gap-3 p-3.5 rounded-lg border bg-amber-50/70 border-amber-200 hover:border-amber-400 transition-colors">
                  <span class="w-5 h-5 rounded-full bg-amber-600 text-white flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold" aria-hidden="true">i</span>
                  <div class="min-w-0">
                    <span class="text-xs font-semibold text-amber-950 block">
                      ${state.routeIntelResult ? `${escapeHtml(state.routeIntelResult.overall_risk_level)} Corridor Risk` : `${escapeHtml(c.midpointLabel)} & Port Status`}
                    </span>
                    <span class="text-xs text-amber-900">
                      ${state.routeIntelResult ? `${state.routeIntelResult.disruption_alerts.length} live alerts found` : `Check live ${escapeHtml(c.originShort)} & ${escapeHtml(c.destShort)} delays`}
                    </span>
                  </div>
                </a>
              </div>

              <!-- Live Savings Callout Strip -->
              <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200">
                <div>
                  <span class="text-sm font-bold text-emerald-950 tabular-nums block">
                    ${
                      eff && eff.totalExposure > 0
                        ? `${fmtMoneyWhole(eff.totalExposure, "USD")} immediate savings identified`
                        : "Zero bank discrepancy exposure"
                    }
                  </span>
                  <span class="text-xs text-emerald-800">
                    ${
                      eff && eff.totalExposure > 0
                        ? "RoDTEP duty remission & bank discrepancy fees protected"
                        : `Full ${fmtMoneyWhole(c.amount, c.currency)} shipment cleared for clean settlement`
                    }
                  </span>
                </div>
                <a href="/tracker" data-nav="/tracker" class="text-xs font-semibold text-brand hover:underline whitespace-nowrap">
                  View full tracker
                </a>
              </div>
            </div>`
            }
          </div>
        </div>
      </div>
    </section>

    <!-- 2. Built for Both Sides of Every Shipment (Interactive Seller / Buyer Bento) -->
    <section class="bg-white border-b border-hairline">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div class="space-y-3 max-w-xl">
            <h2 class="display-h2 font-display font-bold text-3xl sm:text-4xl text-ocean-navy leading-tight">
              Built for both sides of every shipment
            </h2>
            <p class="text-base text-slate-600 leading-relaxed">
              Whether you are exporting goods and collecting payment under a Letter of Credit, or importing cargo and clearing destination customs, ClearPort adapts every check to your side of the trade.
            </p>
          </div>

          <div role="group" aria-label="Switch Exporter or Importer view" class="inline-flex items-center bg-mist p-1 rounded-lg border border-hairline self-start md:self-auto">
            <button type="button" data-set-role="seller" aria-pressed="${isSeller}" class="role-pill btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-md text-sm font-semibold">
              Exporter (Seller)
            </button>
            <button type="button" data-set-role="buyer" aria-pressed="${!isSeller}" class="role-pill btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-md text-sm font-semibold">
              Importer (Buyer)
            </button>
          </div>
        </div>

        <!-- Asymmetric Enterprise Bento Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <!-- Primary Outcome Card -->
          <div class="lg:col-span-5 bg-mist border border-hairline rounded-xl p-7 flex flex-col justify-between gap-8">
            <div class="space-y-4">
              <span class="inline-flex items-center px-3 py-1 rounded-md bg-brand-soft text-brand text-xs font-semibold">
                ${escapeHtml(rolePanel.badge)}
              </span>
              <h3 class="font-display font-bold text-2xl text-ocean-navy leading-snug">
                ${escapeHtml(rolePanel.headline)}
              </h3>
              <p class="text-sm sm:text-base text-slate-600 leading-relaxed">
                ${escapeHtml(rolePanel.lead)}
              </p>
            </div>
            <div class="pt-5 border-t border-hairline flex flex-wrap items-center justify-between gap-3">
              <div>
                <span class="text-xs text-slate-500 block">${escapeHtml(rolePanel.footerLabel)}</span>
                <span class="font-display font-bold text-base text-emerald-700 tabular-nums">${escapeHtml(rolePanel.footerMetric)}</span>
              </div>
              <a href="${rolePanel.footerHref}" data-nav="${rolePanel.footerHref}" class="text-sm font-semibold text-brand hover:underline">
                ${escapeHtml(rolePanel.footerCta)}
              </a>
            </div>
          </div>

          <!-- Right 3 Capability Cards (2 Top + 1 Full-Width Bottom) -->
          <div class="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
            ${rolePanel.cards
              .map(
                (card, idx) => `
              <a href="${card.href}" data-nav="${card.href}" class="${idx === 2 ? "sm:col-span-2" : ""} card-surface hover:border-brand p-6 flex flex-col justify-between gap-4 transition-colors">
                <div class="space-y-2">
                  <h3 class="font-display font-bold text-lg text-ocean-navy">${escapeHtml(card.title)}</h3>
                  <p class="text-sm text-slate-600 leading-relaxed">${escapeHtml(card.body)}</p>
                </div>
                <span class="text-sm font-semibold text-brand">${escapeHtml(card.action)}</span>
              </a>`
              )
              .join("")}
          </div>
        </div>
      </div>
    </section>

    <!-- 3. How ClearPort Works in 3 Clear Steps -->
    <section class="bg-mist border-b border-hairline">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
        <div class="space-y-3 max-w-xl">
          <h2 class="display-h2 font-display font-bold text-3xl sm:text-4xl text-ocean-navy leading-tight">
            How ClearPort works in 3 clear steps
          </h2>
          <p class="text-base text-slate-600 leading-relaxed">
            No ERP integration or complex onboarding. Drop your shipping PDFs and get instant clarity across documents, routes, and costs.
          </p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
          <a href="/workbench" data-nav="/workbench" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-brand-soft text-brand flex items-center justify-center font-display font-bold text-base">1</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Drop your shipping PDFs</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Upload your Letter of Credit, Commercial Invoice, Packing List, and Ocean Bill of Lading in seconds — or explore our pre-loaded Pune to Rotterdam shipment.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Zero document retention &middot; Instant PDF check</span>
          </a>

          <a href="/ports" data-nav="/ports" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-brand-soft text-brand flex items-center justify-center font-display font-bold text-base">2</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Fix issues &amp; check live routes</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Correct late dates, weight mismatches, omitted grades, or HS conflicts inline, and check live Red Sea, Suez, and port congestion advisories.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Exact banking rules &middot; Live web route updates</span>
          </a>

          <a href="/tracker" data-nav="/tracker" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center font-display font-bold text-base">3</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Ship on time &amp; protect every margin</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Download a bank-ready compliance PDF report, send ready-made amendment notices, track all 6 stages to arrival, and recover every rupee of duty remission.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Bank-ready PDF report &middot; Shared buyer/seller checklist</span>
          </a>
        </div>
      </div>
    </section>

    <!-- 4. Aerial Container Ship — Where You Save Money on Every Container (100% Live Computed Figures) -->
    <section class="photo-corridor-vessel text-white">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24 space-y-10">
        <div class="space-y-3 max-w-2xl">
          <h2 class="display-h2 font-display font-bold text-3xl sm:text-4xl leading-tight">
            Where you save money on every container
          </h2>
          <p class="text-base text-slate-200 leading-relaxed">
            Hidden trade fees quietly erode margins across every ocean shipment. Here is the live cost impact calculated for your active ${escapeHtml(c.originShort)} to ${escapeHtml(c.destShort)} consignment (${fmtMoneyWhole(c.amount, c.currency)}).
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="rounded-xl bg-ocean-deep/75 border border-white/15 p-6 space-y-2">
            <span class="text-xs font-medium text-emerald-300 block">Bank Discrepancy Fees</span>
            <p class="font-display font-bold text-3xl text-white tabular-nums">${eff ? fmtMoneyWhole(eff.bankFee, "USD") : "$0"}</p>
            <p class="text-xs text-slate-300 leading-relaxed">Avoided per Letter of Credit presentation by catching mismatched clauses before bank submission.</p>
          </div>

          <div class="rounded-xl bg-ocean-deep/75 border border-white/15 p-6 space-y-2">
            <span class="text-xs font-medium text-emerald-300 block">RoDTEP Duty Remission</span>
            <p class="font-display font-bold text-3xl text-white tabular-nums">${eff ? fmtMoneyWhole(eff.rodtepRisk, "USD") : "$0"}</p>
            <p class="text-xs text-slate-300 leading-relaxed">Export duty credit protected on your Indian Shipping Bill by verifying 8-digit HS &amp; RoDTEP intent.</p>
          </div>

          <div class="rounded-xl bg-ocean-deep/75 border border-white/15 p-6 space-y-2">
            <span class="text-xs font-medium text-sky-300 block">Demurrage Avoided (${state.routeIntelForm.delay_days}d hold)</span>
            <p class="font-display font-bold text-3xl text-white tabular-nums">${fmtInr(liveDem.totalInr)}</p>
            <p class="text-xs text-slate-300 leading-relaxed">Estimated port storage, container detention, and LC delay penalty prevented (~${fmtMoneyWhole(liveDem.totalUsd, "USD")}).</p>
          </div>

          <div class="rounded-xl bg-ocean-deep/75 border border-white/15 p-6 space-y-2">
            <span class="text-xs font-medium text-sky-300 block">Verified Marine Cover (110%)</span>
            <p class="font-display font-bold text-3xl text-white tabular-nums">${fmtMoneyWhole(insuredCover, c.currency)}</p>
            <p class="text-xs text-slate-300 leading-relaxed">Exact minimum insured value under UCP 600 rules so cargo claims are never under-insured.</p>
          </div>
        </div>

        <!-- Crisp White Closing CTA Banner -->
        <div class="bg-white rounded-xl p-7 sm:p-8 text-slate-900 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 shadow-xl">
          <div class="space-y-1">
            <h3 class="font-display font-bold text-xl sm:text-2xl text-ocean-navy">Ready to ship with complete clarity?</h3>
            <p class="text-sm text-slate-600">Audit your next shipment in seconds, fix mismatches inline, and track every port milestone.</p>
          </div>
          <div class="flex flex-wrap gap-3 shrink-0">
            <a href="/workbench" data-nav="/workbench" class="btn-tactile inline-flex items-center justify-center min-h-[46px] px-5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold">
              Audit your documents
            </a>
            <a href="/tracker" data-nav="/tracker" class="btn-tactile inline-flex items-center justify-center min-h-[46px] px-5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-sm font-semibold">
              Track live shipment
            </a>
          </div>
        </div>
      </div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// VIEW 2: /tracker (Complete End-to-End 6-Stage Buyer & Seller Shipment Tracker)
// ---------------------------------------------------------------------------

function viewTracker() {
  const report = state.report;
  const eff = getEffectiveMetrics();
  if (!report || !eff) {
    return `<div class="max-w-5xl mx-auto px-4 py-12"><div class="card-surface p-8 text-center space-y-3"><p class="text-sm text-slate-600">Loading active shipment tracker…</p><progress class="pipeline-progress" aria-label="Loading shipment"></progress></div></div>`;
  }

  const c = deriveCorridor(report);
  const stages = buildLifecycleStages(report, eff, c);
  const selIdx = Math.max(0, Math.min(stages.length - 1, state.trackerStage));
  const activeStage = stages[selIdx];
  const liveDem = computeClientDemurrage(state.routeIntelForm);
  const docsClean = eff.status === "CLEAR";
  const isSeller = state.role === "seller";

  const checklist = isSeller
    ? [
        { done: !eff.active.some((d) => d.id === "UCP-001"), label: `Ship cargo on or before LC deadline (${c.latestShipDate})`, fixTab: "reaudit" },
        { done: !eff.active.some((d) => d.id === "UCP-005"), label: "Match Commercial Invoice goods description to LC specifications", fixTab: "reaudit" },
        { done: !eff.active.some((d) => d.id === "UCP-006A"), label: "Verify Packing List and Bill of Lading gross weight match exactly", fixTab: "reaudit" },
        { done: !eff.active.some((d) => d.id === "IND-001" || d.id === "IND-002"), label: `Confirm 8-digit HS code (${c.hsCode}) and print RoDTEP claim on invoice`, fixTab: "reaudit" },
        { done: Boolean(state.routeIntelResult), label: `Check live port congestion at ${c.originShort} & ${c.destShort}`, href: "/ports" },
      ]
    : [
        { done: docsClean, label: "Verify supplier documents pass all 20 UCP 600 banking checks before payment", href: "/workbench" },
        { done: !eff.active.some((d) => d.id === "UCP-007E"), label: "Confirm Ocean Bill of Lading is stamped Clean On Board", href: "/workbench" },
        { done: !eff.active.some((d) => d.id === "UCP-007D"), label: `Confirm freight terms (${c.freightTerms}) align with ${c.incotermCode}`, href: "/savings" },
        { done: Boolean(state.routeIntelResult), label: `Review live ${c.midpointLabel} / ${c.destShort} congestion & demurrage exposure`, href: "/ports" },
        { done: Boolean(state.advisoryResult), label: `Verify 110% marine cargo insurance (${fmtMoneyWhole(c.amount * 1.1, c.currency)}) & destination duties`, href: "/savings" },
      ];

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <!-- Shipment Command Header -->
      <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${docsClean ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}">
              ${docsClean ? "Cleared for Transit & Settlement" : `Hold at Stage 2 · ${eff.active.length} Document Issue(s)`}
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-brand-soft text-brand">
              Viewing as ${isSeller ? "Exporter (Seller)" : "Importer (Buyer)"}
            </span>
          </div>
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
            ${escapeHtml(c.originShort)} to ${escapeHtml(c.destShort)} — Complete Shipment Tracker
          </h1>
          <p class="text-sm text-slate-600">
            ${escapeHtml(c.beneficiaryShort)} to ${escapeHtml(c.applicantShort)} &middot; LC <span class="font-mono text-ocean-navy">${escapeHtml(c.lcNumber)}</span> &middot; <span class="font-mono tabular-nums text-ocean-navy">${fmtMoney(c.amount, c.currency)}</span>
          </p>
        </div>

        <div class="no-print flex flex-wrap gap-2">
          <button type="button" data-quick-scenario="${docsClean ? "trapped" : "clean"}" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
            ${docsClean ? "Load 4-Issue Sample" : "Preview Cleared Shipment"}
          </button>
          <button type="button" data-download-pdf ${state.pdfExportBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
            ${state.pdfExportBusy ? "Generating PDF…" : "Download PDF Report"}
          </button>
        </div>
      </div>

      <!-- Interactive 6-Stage End-to-End Port-to-Door Stepper -->
      <section class="card-surface p-5 sm:p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-display font-bold text-base text-ocean-navy">End-to-End Shipment Lifecycle (Click any stage to inspect)</h2>
          <span class="text-xs font-mono text-slate-500 tabular-nums">Presentation Cutoff: ${escapeHtml(report.presentation_deadline || "—")}</span>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          ${stages
            .map((st, idx) => {
              const selected = idx === selIdx;
              const dotCls =
                st.state === "done"
                  ? "bg-emerald-600"
                  : st.state === "hold"
                  ? "bg-red-600"
                  : st.state === "active"
                  ? "bg-brand"
                  : st.state === "warn"
                  ? "bg-amber-500"
                  : "bg-slate-300";
              return `
                <button type="button" data-tracker-stage="${idx}" class="btn-tactile text-left p-3.5 rounded-lg border transition-colors ${
                  selected ? "border-brand bg-brand-soft/60" : "border-hairline bg-white hover:border-slate-300"
                }">
                  <div class="flex items-center justify-between gap-1.5 mb-2">
                    <span class="w-2.5 h-2.5 rounded-full ${dotCls}"></span>
                    <span class="text-[11px] font-medium text-slate-500">Step ${idx + 1}</span>
                  </div>
                  <p class="font-display font-semibold text-xs sm:text-sm text-ocean-navy truncate">${escapeHtml(st.short)}</p>
                  <p class="text-[11px] mt-0.5 truncate ${
                    st.state === "done" ? "text-emerald-700" : st.state === "hold" ? "text-red-700" : st.state === "warn" ? "text-amber-700" : "text-slate-500"
                  }">${escapeHtml(st.badge)}</p>
                </button>`;
            })
            .join("")}
        </div>

        <!-- Active Stage Detail Drawer -->
        <div class="rounded-xl bg-mist border border-hairline p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div class="lg:col-span-8 space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-display font-bold text-lg text-ocean-navy">${escapeHtml(activeStage.title)}</h3>
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                activeStage.state === "done"
                  ? "bg-emerald-100 text-emerald-800"
                  : activeStage.state === "hold"
                  ? "bg-red-100 text-red-800"
                  : activeStage.state === "warn"
                  ? "bg-amber-100 text-amber-800"
                  : "bg-brand-soft text-brand"
              }">${escapeHtml(activeStage.badge)}</span>
            </div>
            <p class="text-sm text-slate-700 leading-relaxed max-w-[65ch]">${escapeHtml(activeStage.summary)}</p>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              ${activeStage.metrics
                .map(
                  ([k, v]) => `
                <div class="bg-white border border-hairline rounded-lg p-3">
                  <span class="text-[11px] text-slate-500 block">${escapeHtml(k)}</span>
                  <span class="font-mono font-semibold text-xs text-ocean-navy tabular-nums">${escapeHtml(v)}</span>
                </div>`
                )
                .join("")}
            </div>
          </div>
          <div class="lg:col-span-4 flex lg:justify-end">
            <button type="button" id="tracker-stage-cta" class="btn-tactile w-full lg:w-auto min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold">
              ${escapeHtml(activeStage.ctaLabel)}
            </button>
          </div>
        </div>
      </section>

      <!-- Bottom Split: Live Ocean Route Map + Role Action Checklist & Cost Savings -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div class="lg:col-span-7 space-y-6">
          <!-- Interactive Maritime Route Card -->
          <div class="rounded-xl bg-ocean-navy text-white p-6 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="font-display font-bold text-base">Live Ocean Corridor Map</h2>
                <p class="text-xs text-slate-300">${escapeHtml(c.originRaw)} to ${escapeHtml(c.destRaw)} via ${escapeHtml(c.midpointLabel)}</p>
              </div>
              <a href="/ports" data-nav="/ports" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center">
                Live Port &amp; Route Intel
              </a>
            </div>
            <div class="rounded-lg bg-ocean-deep/80 border border-white/10 p-3">
              ${renderCorridorSvgHtml(eff, report)}
            </div>
          </div>

          <!-- Shared Buyer / Seller Action Checklist -->
          <div class="card-surface p-6 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="font-display font-bold text-base text-ocean-navy">
                ${isSeller ? "Exporter (Seller) Action Checklist" : "Importer (Buyer) Action Checklist"}
              </h2>
              <button type="button" data-set-role="${isSeller ? "buyer" : "seller"}" class="text-xs font-semibold text-brand hover:underline">
                Switch to ${isSeller ? "Buyer" : "Seller"} view
              </button>
            </div>
            <ul class="divide-y divide-hairline">
              ${checklist
                .map(
                  (item) => `
                <li class="py-3 flex items-center justify-between gap-3 text-sm">
                  <div class="flex items-start gap-3 min-w-0">
                    <span class="w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold ${
                      item.done ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
                    }">${item.done ? "✓" : "•"}</span>
                    <span class="${item.done ? "text-slate-500 line-through" : "text-slate-800"}">${escapeHtml(item.label)}</span>
                  </div>
                  ${
                    item.done
                      ? `<span class="text-xs font-medium text-emerald-700 shrink-0">Done</span>`
                      : item.fixTab
                      ? `<button type="button" data-jump-wb-tab="${item.fixTab}" class="text-xs font-semibold text-brand hover:underline shrink-0">Fix now</button>`
                      : `<a href="${item.href}" data-nav="${item.href}" class="text-xs font-semibold text-brand hover:underline shrink-0">Open</a>`
                  }
                </li>`
                )
                .join("")}
            </ul>
          </div>
        </div>

        <!-- Right Cost-Savings Ledger -->
        <aside class="lg:col-span-5 card-surface p-6 space-y-5">
          <div>
            <h2 class="font-display font-bold text-base text-ocean-navy">Where This Shipment Saves Cost</h2>
            <p class="text-xs text-slate-600 mt-1">Direct fees, duty credits, and port penalties calculated from your active documents and route assumptions.</p>
          </div>
          <div class="space-y-3 text-sm">
            <div class="p-3.5 rounded-lg bg-mist border border-hairline flex items-center justify-between gap-3">
              <div>
                <p class="font-semibold text-ocean-navy">Bank Discrepancy Fees</p>
                <p class="text-xs text-slate-500">Eliminated by fixing LC mismatches pre-submission</p>
              </div>
              <span class="font-mono font-bold text-ocean-navy tabular-nums">${fmtMoney(eff.bankFee, "USD")}</span>
            </div>
            <div class="p-3.5 rounded-lg bg-mist border border-hairline flex items-center justify-between gap-3">
              <div>
                <p class="font-semibold text-ocean-navy">Indian RoDTEP Duty Credit</p>
                <p class="text-xs text-slate-500">~1% remission protected via HS &amp; invoice clause</p>
              </div>
              <span class="font-mono font-bold text-emerald-700 tabular-nums">${fmtMoney(eff.rodtepRisk, "USD")}</span>
            </div>
            <div class="p-3.5 rounded-lg bg-mist border border-hairline flex items-center justify-between gap-3">
              <div>
                <p class="font-semibold text-ocean-navy">Port Demurrage &amp; Detention (${state.routeIntelForm.delay_days}d)</p>
                <p class="text-xs text-slate-500">Estimated savings by avoiding customs/berth hold</p>
              </div>
              <span class="font-mono font-bold text-ocean-navy tabular-nums">${fmtInr(liveDem.totalInr)}</span>
            </div>
            <div class="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
              <div>
                <p class="font-semibold text-emerald-950">Total Potential Savings</p>
                <p class="text-xs text-emerald-800">Direct banking + customs + ${state.routeIntelForm.delay_days}d delay risk</p>
              </div>
              <span class="font-mono font-bold text-base text-emerald-800 tabular-nums">${fmtMoneyWhole(eff.totalExposure + liveDem.totalUsd, "USD")}</span>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2.5 pt-2">
            <a href="/ports" data-nav="/ports" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold inline-flex items-center justify-center">
              Adjust Delay Days
            </a>
            <a href="/savings" data-nav="/savings" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold inline-flex items-center justify-center">
              Optimize Insurance
            </a>
          </div>
        </aside>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 3: /workbench (Clean Enterprise Document Audit, Inline Fix & PDF Export)
// ---------------------------------------------------------------------------

function renderWorkbenchDocPanel(eff) {
  const report = state.report;
  const tab = state.workbenchTab;

  if (tab === "reaudit") {
    const d = state.reauditDraft;
    if (!d) return `<div class="p-6 text-sm text-slate-600">Load or upload shipment PDFs first to edit fields inline.</div>`;
    const maxAllowed = computeOverdrawEdgeAmount(d) - 0.01;
    const hasLc = Boolean(d.baseBundle?.letter_of_credit);
    const hasInv = Boolean(d.baseBundle?.commercial_invoice);
    const hasPl = Boolean(d.baseBundle?.packing_list);
    const hasBl = Boolean(d.baseBundle?.bill_of_lading);

    return `
      <div class="space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-brand-soft border border-brand-border">
          <div class="space-y-0.5">
            <h3 class="font-display font-semibold text-sm text-ocean-navy">Fix Document Discrepancies Inline</h3>
            <p class="text-xs text-slate-700">Correct any mismatched date, weight, description, HS code, or RoDTEP flag and re-verify instantly.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="ra-autofill-clean" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
              Auto-Fill Compliant Values
            </button>
            <button type="button" id="ra-submit" ${state.reauditBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
              ${state.reauditBusy ? "Re-Verifying…" : "Re-Verify Shipment"}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
          ${
            hasBl
              ? `
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">B/L Shipped On Board Date ${hasLc ? `(LC ≤ ${escapeHtml(d.lc_latest_shipment)})` : ""}</span>
              <input id="ra-bl-date" type="date" value="${escapeHtml(d.bl_shipped_date)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">B/L Gross Weight (kg) ${hasPl ? `· PL: ${escapeHtml(d.pl_gross_weight)}` : ""}</span>
              <input id="ra-bl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.bl_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">B/L Package Count ${hasPl ? `· PL: ${escapeHtml(d.pl_packages)}` : ""}</span>
              <input id="ra-bl-pkgs" type="number" step="1" min="0" value="${escapeHtml(d.bl_packages)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">B/L Freight Terms</span>
              <input id="ra-bl-freight" type="text" value="${escapeHtml(d.bl_freight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>`
              : ""
          }
          ${
            hasPl
              ? `
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Packing List Gross Weight (kg)</span>
              <input id="ra-pl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.pl_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Packing List 8-Digit HS Code</span>
              <input id="ra-pl-hs" type="text" value="${escapeHtml(d.pl_hs)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>`
              : ""
          }
          ${
            hasInv
              ? `
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Invoice Amount (Max: ${maxAllowed.toFixed(2)})</span>
              <input id="ra-inv-amt" type="number" min="0" step="0.01" value="${escapeHtml(d.invoice_amount)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Invoice Gross Weight (kg)</span>
              <input id="ra-inv-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.inv_gross_weight)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Invoice 8-Digit HS Code ${hasLc ? `· LC: ${escapeHtml(d.lc_hs)}` : ""}</span>
              <input id="ra-inv-hs" type="text" value="${escapeHtml(d.inv_hs)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
              <span class="text-slate-700 font-medium block">Invoice Incoterm ${hasLc ? `· LC: ${escapeHtml(d.lc_incoterm)}` : ""}</span>
              <input id="ra-inv-incoterm" type="text" value="${escapeHtml(d.inv_incoterm)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>
            <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline sm:col-span-2">
              <span class="text-slate-700 font-medium block">Invoice Goods Description ${hasLc ? `(Required by LC: "${escapeHtml(d.lc_goods)}")` : ""}</span>
              <input id="ra-inv-goods" type="text" value="${escapeHtml(d.inv_goods)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
            </label>`
              : ""
          }
          <label class="space-y-1.5 bg-mist p-3.5 rounded-lg border border-hairline">
            <span class="text-slate-700 font-medium block">Bank Presentation Check Date</span>
            <input id="ra-audit-date" type="date" value="${escapeHtml(d.audit_date)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-white border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
          </label>
          ${
            hasInv
              ? `<label class="flex items-center gap-2.5 bg-mist p-3.5 rounded-lg border border-hairline cursor-pointer"><input id="ra-rodtep" type="checkbox" ${d.rodtep_present ? "checked" : ""} class="w-4 h-4 accent-blue-600" /><span class="text-slate-800 font-medium">RoDTEP Declaration Printed on Invoice</span></label>`
              : ""
          }
          ${
            hasBl
              ? `<label class="flex items-center gap-2.5 bg-mist p-3.5 rounded-lg border border-hairline cursor-pointer"><input id="ra-clean" type="checkbox" ${d.bl_clean ? "checked" : ""} class="w-4 h-4 accent-blue-600" /><span class="text-slate-800 font-medium">Clean On Board Bill of Lading</span></label>`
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
              <button type="button" data-wb-pdf="${escapeHtml(doc.key)}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 py-1 rounded-lg text-xs font-medium border ${
                activeDoc.key === doc.key ? "bg-ocean-navy text-white border-ocean-navy" : "bg-white text-ocean-navy border-hairline hover:border-brand"
              }">${escapeHtml(doc.label)}</button>`
              )
              .join("")}
          </div>
          <a href="${escapeHtml(activeDoc.url)}" target="_blank" rel="noopener" class="text-xs font-semibold text-brand hover:underline">Open in new tab</a>
        </div>
        <iframe src="${escapeHtml(activeDoc.url)}" title="PDF Preview: ${escapeHtml(activeDoc.key)}" class="w-full h-[540px] rounded-lg border border-hairline bg-slate-100"></iframe>
      </div>`;
  }

  if (tab === "matrix") {
    const b = report.extracted_bundle || {};
    const lc = b.letter_of_credit, inv = b.commercial_invoice, pl = b.packing_list, bl = b.bill_of_lading;
    const ids = new Set(eff.active.map((d) => d.id));
    const rows = [
      ["Document Number", lc?.lc_number, inv?.invoice_number, pl?.packing_list_number, bl?.bl_number, false],
      ["Shipment / Expiry", lc ? `Ship ≤ ${lc.latest_shipment_date}\nExpiry: ${lc.expiry_date}` : "—", inv?.invoice_date, "—", bl ? `On Board: ${bl.shipped_on_board_date}` : "—", ids.has("UCP-001") || ids.has("UCP-002")],
      ["Amount & Terms", lc ? `${fmtMoney(lc.max_amount, lc.currency)} (±${lc.tolerance_pct}%)` : "—", inv ? fmtMoney(inv.total_amount, inv.currency) : "—", "—", bl?.freight_terms, ids.has("UCP-004A") || ids.has("UCP-004B") || ids.has("UCP-007D")],
      ["Goods Description", lc?.goods_description, inv?.goods_description, pl?.goods_description, bl?.goods_description, ids.has("UCP-005")],
      ["Gross / Net Weight", lc ? "Must match PL & B/L" : "—", inv ? `Gross: ${inv.gross_weight_kg} kg\nNet: ${inv.net_weight_kg} kg` : "—", pl ? `Gross: ${pl.gross_weight_kg} kg\nNet: ${pl.net_weight_kg} kg` : "—", bl ? `Gross: ${bl.gross_weight_kg} kg` : "—", ids.has("UCP-006A") || ids.has("UCP-006C") || ids.has("UCP-006D")],
      ["Package Count", lc ? "Must match PL" : "—", inv?.quantity, pl ? `${pl.total_packages} pkgs` : "—", bl ? `${bl.total_packages} pkgs` : "—", ids.has("UCP-006B")],
      ["Ports & Incoterm", lc ? `${lc.incoterm}\n${lc.port_of_loading} to ${lc.port_of_discharge}` : "—", inv?.incoterm, "—", bl ? `${bl.port_of_loading} to ${bl.port_of_discharge}` : "—", ids.has("UCP-007A") || ids.has("UCP-007B") || ids.has("UCP-007C")],
      ["8-Digit HS Code", lc?.hs_code, inv?.hs_code, pl?.hs_code, "—", ids.has("IND-001") || ids.has("IND-001A")],
      ["RoDTEP Claim", lc ? "Required on Invoice" : "—", inv ? (inv.rodtep_declaration_present ? "Present" : "Missing") : "—", "N/A", "N/A", ids.has("IND-002")],
    ];
    return `
      <div class="overflow-x-auto border border-hairline rounded-lg">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-mist border-b border-hairline text-ocean-navy font-semibold">
              <th class="p-3">Field</th><th class="p-3">Letter of Credit</th><th class="p-3">Invoice</th><th class="p-3">Packing List</th><th class="p-3">Bill of Lading</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-hairline">
            ${rows
              .map(
                ([lbl, c1, c2, c3, c4, bad]) => `
                <tr class="${bad ? "bg-red-50/60" : "bg-white"} align-top">
                  <td class="p-3 font-semibold text-ocean-navy whitespace-nowrap">
                    <span class="inline-block w-2 h-2 rounded-full ${bad ? "bg-red-600" : "bg-emerald-600"} mr-2"></span>${escapeHtml(lbl)}
                  </td>
                  <td class="p-3 font-mono whitespace-pre-line text-slate-700">${escapeHtml(c1 || "—")}</td>
                  <td class="p-3 font-mono whitespace-pre-line text-slate-700">${escapeHtml(c2 || "—")}</td>
                  <td class="p-3 font-mono whitespace-pre-line text-slate-700">${escapeHtml(c3 || "—")}</td>
                  <td class="p-3 font-mono whitespace-pre-line text-slate-700">${escapeHtml(c4 || "—")}</td>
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
      <div class="space-y-3">
        <p class="text-xs text-slate-600">Complete banking and customs verification log: <strong>${report.rules_passed} passed</strong> of ${report.rules_checked} applicable checks.</p>
        <div class="divide-y divide-hairline border border-hairline rounded-lg overflow-hidden">
          ${evals
            .map((e) => {
              const badge =
                e.status === "FAIL" ? "bg-red-100 text-red-800" : e.status === "PASS" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600";
              return `
                <div class="p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono text-[11px] font-semibold px-2 py-0.5 rounded ${badge}">${escapeHtml(e.status)}</span>
                      <span class="font-semibold text-ocean-navy">${escapeHtml(e.title)}</span>
                    </div>
                    <p class="text-slate-600 mt-1">${escapeHtml(e.detail)}</p>
                  </div>
                  <span class="font-mono text-[11px] text-slate-500 shrink-0">${escapeHtml(e.standard_ref)}</span>
                </div>`;
            })
            .join("")}
        </div>
      </div>`;
  }

  if (tab === "email") {
    const mailtoHref = `mailto:?subject=${encodeURIComponent(
      `ClearPort Pre-Audit Action - LC ${report.extracted_bundle?.letter_of_credit?.lc_number || ""}`
    )}&body=${encodeURIComponent(eff.emailDraft)}`;
    return `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-slate-600">Ready-to-send correction instructions grouped by Exporter, Freight Forwarder, Issuing Bank, and CHA.</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-copy-text="email" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-brand text-white text-xs font-semibold">Copy Email</button>
            <button type="button" id="wb-download-eml" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">Download .eml</button>
            <a href="${mailtoHref}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold inline-flex items-center">Open in Mail</a>
          </div>
        </div>
        <pre class="code-scroll p-4 rounded-lg bg-mist border border-hairline font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[500px] overflow-auto">${escapeHtml(eff.emailDraft)}</pre>
      </div>`;
  }

  if (tab === "json") {
    const cites = report.extracted_bundle?.field_citations || [];
    return `
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-2">
          <p class="text-xs text-slate-600">Structured fields extracted verbatim from your PDFs (${cites.length} page citations).</p>
          <button type="button" data-copy-text="json" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">Copy JSON</button>
        </div>
        ${
          cites.length
            ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                ${cites
                  .map(
                    (c) => `
                  <div class="min-w-0 p-3 rounded-lg border border-hairline bg-mist text-xs space-y-1">
                    <div class="flex justify-between font-mono text-[11px] text-ocean-navy"><span class="truncate font-semibold">${escapeHtml(c.document_name)}</span><span class="shrink-0">Page ${c.page_number}</span></div>
                    <p class="font-mono text-[11px] text-brand break-all">${escapeHtml(c.field_name)}</p>
                    <p class="text-slate-700 break-words">"${escapeHtml(c.quote_snippet)}"</p>
                  </div>`
                  )
                  .join("")}
              </div>`
            : ""
        }
        <pre class="code-scroll p-4 rounded-lg bg-ocean-deep text-slate-100 font-mono text-xs overflow-auto max-h-[400px]">${escapeHtml(JSON.stringify(report.extracted_bundle, null, 2))}</pre>
      </div>`;
  }

  // Default: Discrepancies Found
  if (!report.discrepancies.length) {
    return `
      <div class="p-8 rounded-xl border border-emerald-200 bg-emerald-50/70 text-center space-y-3">
        <div class="w-10 h-10 rounded-full bg-emerald-600 text-white mx-auto flex items-center justify-center font-bold">✓</div>
        <h3 class="font-display font-bold text-lg text-emerald-950">All ${report.rules_passed} banking &amp; customs checks passed</h3>
        <p class="text-sm text-emerald-900 max-w-lg mx-auto">Shipment dates, invoice tolerance, goods specifications, weights, port routing, HS code, and RoDTEP declaration are fully aligned for clean bank settlement.</p>
        <div class="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button type="button" data-download-pdf class="btn-tactile min-h-[44px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Download Bank-Ready PDF Report</button>
          <a href="/tracker" data-nav="/tracker" class="btn-tactile min-h-[44px] px-4 rounded-lg border border-emerald-300 bg-white text-emerald-900 text-xs font-semibold inline-flex items-center">Open Shipment Tracker</a>
        </div>
      </div>`;
  }

  return `
    <div class="space-y-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-lg bg-brand-soft border border-brand-border text-xs text-ocean-navy">
        <span>Resolve issues inline to verify a clean presentation, or preview fixing them below.</span>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="wb-sim-all" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-2 font-semibold text-brand hover:underline">Preview all fixed</button>
          <button type="button" data-wb-tab="reaudit" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white font-semibold">Fix Issues Inline</button>
          ${eff.isSimulating ? `<button type="button" id="wb-sim-reset" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-hairline bg-white text-ocean-navy font-semibold">Reset Preview</button>` : ""}
        </div>
      </div>
      ${report.discrepancies
        .map((d) => {
          const isFixed = state.simulatedResolvedIds.has(d.id);
          const badgeCls = isFixed
            ? "bg-emerald-100 text-emerald-800"
            : d.severity === "CRITICAL"
            ? "bg-red-100 text-red-800"
            : d.severity === "HIGH"
            ? "bg-amber-100 text-amber-800"
            : "bg-slate-100 text-slate-700";
          return `
            <article class="print-break-inside rounded-xl border ${isFixed ? "border-emerald-200 bg-emerald-50/25" : d.severity === "CRITICAL" ? "border-red-200 bg-white" : "border-hairline bg-white"} overflow-hidden">
              <div class="px-4 py-3 border-b border-hairline bg-mist/70 flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                  <span class="px-2 py-0.5 rounded-md text-[11px] font-semibold ${badgeCls}">${isFixed ? "Fixed (Preview)" : escapeHtml(d.severity)}</span>
                  <span class="font-mono text-xs text-slate-600">${escapeHtml(d.rule_ref)}</span>
                </div>
                <div class="flex flex-wrap items-center gap-2 no-print">
                  <button type="button" data-open-doc-pdf="${escapeHtml(d.source_docs?.[0] || "")}" class="text-xs font-medium text-brand hover:underline min-h-[44px] sm:min-h-[36px] px-1">View PDF</button>
                  <button type="button" data-fix-inline="${escapeHtml(d.id)}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-brand-soft hover:bg-brand text-brand hover:text-white text-xs font-semibold">Fix Inline</button>
                  <button type="button" data-toggle-fix="${escapeHtml(d.id)}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${isFixed ? "border-emerald-700 bg-emerald-700 hover:bg-emerald-800 text-white" : "border-hairline bg-white text-ocean-navy hover:bg-mist"}">
                    ${isFixed ? "Undo Preview" : "Preview Fix"}
                  </button>
                </div>
              </div>
              <div class="p-4 space-y-3 ${isFixed ? "opacity-70" : ""}">
                <h3 class="font-display font-bold text-base text-ocean-navy ${isFixed ? "line-through" : ""}">${escapeHtml(d.title)}</h3>
                <p class="text-sm text-slate-600 leading-relaxed max-w-[65ch]">${escapeHtml(d.explanation)}</p>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div class="min-w-0 p-3 rounded-lg border border-emerald-200 bg-emerald-50/50">
                    <span class="text-[11px] font-semibold text-emerald-800 block">Required by Contract / LC</span>
                    <p class="font-mono text-slate-900 mt-1 break-words">${escapeHtml(d.expected_value)}</p>
                  </div>
                  <div class="min-w-0 p-3 rounded-lg border border-red-200 bg-red-50/50">
                    <span class="text-[11px] font-semibold text-red-800 block">Found in Document</span>
                    <p class="font-mono text-slate-900 mt-1 break-words">${escapeHtml(d.found_value)}</p>
                  </div>
                </div>
                <div class="text-xs bg-mist border border-hairline rounded-lg p-3">
                  <span class="font-semibold text-ocean-navy">Recommended Action (${escapeHtml(d.action_owner)}):</span>
                  <span class="text-slate-700 ml-1">${escapeHtml(d.recommended_fix)}</span>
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
    return `<div class="max-w-5xl mx-auto px-4 py-12"><div class="card-surface p-8 text-center space-y-3"><p class="text-sm text-slate-600">${escapeHtml(state.busyLabel || "Loading document audit…")}</p><progress class="pipeline-progress" aria-label="Loading audit"></progress></div></div>`;
  }

  const tabs = [
    ["redlines", `Issues (${eff.active.length})`],
    ["reaudit", "Fix & Re-Verify"],
    ["pdf", "Original PDFs"],
    ["matrix", "Side-by-Side"],
    ["proofs", `All Checks (${report.rules_passed}/${report.rules_checked})`],
    ["email", "Amendment Email"],
    ["json", "Extracted Data"],
  ];

  const badgeCls =
    eff.status === "CLEAR" ? "bg-emerald-100 text-emerald-800" : eff.status === "WARNING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
  const badgeText = eff.status === "CLEAR" ? "Bank-Ready" : eff.status === "WARNING" ? "Needs Review" : "Bank Rejection Risk";

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      ${
        state.isBusy
          ? `<div class="p-4 rounded-xl border border-brand-border bg-brand-soft text-ocean-navy text-xs space-y-2"><div class="flex items-center justify-between gap-2 font-medium"><span>${escapeHtml(state.busyLabel)}</span><span class="text-brand">Processing…</span></div><progress class="pipeline-progress" aria-label="Auditing documents"></progress></div>`
          : ""
      }
      ${
        state.errorMsg
          ? `<div role="alert" class="p-4 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm flex flex-wrap items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><div class="flex gap-2"><button type="button" id="wb-err-dismiss" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg border border-red-200 bg-white text-red-900 text-xs font-semibold">Dismiss</button><button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-red-700 text-white text-xs font-semibold">Reload Sample</button></div></div>`
          : ""
      }

      <!-- Executive Audit Verdict Banner -->
      <section class="card-surface overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <div class="lg:col-span-7 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b lg:border-b-0 lg:border-r border-hairline">
          <div class="space-y-2 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${badgeCls}">${badgeText}</span>
              ${eff.isSimulating ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-soft text-brand">Preview Mode</span>` : ""}
              <span class="text-xs text-slate-500 font-mono tabular-nums">${report.rules_passed}/${report.rules_checked} checks passed</span>
            </div>
            <h1 class="display-h2 font-display font-bold text-xl sm:text-2xl text-ocean-navy">
              ${eff.active.length === 0 ? "Documents Cleared — Zero Discrepancies" : `${eff.active.length} Document Issue(s) · ${fmtMoney(eff.totalExposure, "USD")} at Risk`}
            </h1>
            <p class="text-xs sm:text-sm text-slate-600">${escapeHtml(eff.delayRisk)}</p>
            <div class="no-print flex flex-wrap gap-2 pt-1">
              <button type="button" id="wb-download-pdf" data-download-pdf ${state.pdfExportBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
                ${state.pdfExportBusy ? "Generating PDF…" : "Download PDF Report"}
              </button>
              <button type="button" id="wb-jump-intel" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
                Check Port &amp; Delay Costs
              </button>
            </div>
          </div>
          ${renderRiskGaugeHtml(eff.riskScore, eff.status)}
        </div>
        <div class="lg:col-span-5 p-4 sm:p-5 bg-ocean-navy text-white flex flex-col justify-center">
          <div class="flex items-center justify-between text-xs text-slate-300 mb-1.5">
            <span>Shipment Corridor Status</span>
            <span class="font-mono tabular-nums">Cutoff: ${escapeHtml(report.presentation_deadline || "—")}</span>
          </div>
          ${renderCorridorSvgHtml(eff, report)}
        </div>
      </section>

      <!-- Workspace Grid: Upload & History Rail + Tabbed Evidence View -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside class="no-print lg:col-span-3 space-y-5">
          <div class="card-surface p-5 space-y-3.5">
            <h2 class="font-display font-bold text-sm text-ocean-navy">Upload Shipping PDFs</h2>
            <input id="wb-file-input" type="file" accept="application/pdf,.pdf" multiple class="sr-only peer" />
            <label for="wb-file-input" id="wb-dropzone" class="dropzone block border-2 border-dashed border-hairline rounded-lg p-5 text-center cursor-pointer bg-mist hover:border-brand peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-brand">
              <span class="block text-xs font-semibold text-ocean-navy">Drop 1–${state.health.max_files_per_audit || 6} PDF documents</span>
              <span class="block text-[11px] text-slate-500 mt-1">LC, Invoice, Packing List, or B/L (max ${state.health.max_pdf_size_mb || 10}&nbsp;MB each)</span>
            </label>
            ${
              state.selectedFiles.length
                ? `<ul class="space-y-1.5 text-xs">
                    ${state.selectedFiles
                      .map(
                        (f, i) => `
                      <li class="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-mist border border-hairline">
                        <span class="font-mono text-[11px] truncate text-ocean-navy">${escapeHtml(f.name)}</span>
                        <button type="button" data-rm-file="${i}" aria-label="Remove ${escapeHtml(f.name)}" class="btn-tactile text-slate-500 hover:text-red-700 font-bold min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded">&times;</button>
                      </li>`
                      )
                      .join("")}
                  </ul>
                  <button type="button" id="wb-run-upload" ${state.isBusy ? "disabled" : ""} class="btn-tactile w-full min-h-[44px] rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
                    ${state.isBusy ? "Scanning PDFs…" : "Run Live Document Audit"}
                  </button>`
                : ""
            }
            <div class="pt-3 border-t border-hairline space-y-2">
              <p class="text-[11px] font-medium text-slate-500">Explore sample shipments</p>
              <div class="grid grid-cols-2 gap-2">
                <button type="button" data-quick-scenario="trapped" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-2 rounded-lg border border-hairline bg-mist hover:border-brand text-ocean-navy text-xs font-semibold">With Issues</button>
                <button type="button" data-quick-scenario="clean" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-2 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold">Compliant</button>
              </div>
              ${
                state.health.gemini_configured
                  ? `<button type="button" id="wb-run-live-sample" ${state.isBusy ? "disabled" : ""} class="btn-tactile w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold">Re-Scan 4 Sample PDFs Live</button>`
                  : ""
              }
            </div>
          </div>

          <div class="card-surface p-5 space-y-3">
            <h2 class="font-display font-bold text-sm text-ocean-navy">Recent Audits</h2>
            <ul class="space-y-1.5 text-xs">
              ${state.history
                .map((h) => {
                  const canRestore = state.runSnapshots.has(h.id);
                  const pill =
                    h.status === "CLEAR" ? "bg-emerald-100 text-emerald-800" : h.status === "WARNING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
                  const inner = `
                    <div class="min-w-0 text-left">
                      <p class="font-semibold text-ocean-navy truncate">${escapeHtml(h.label)}</p>
                      <p class="text-[11px] text-slate-500 tabular-nums">${escapeHtml(h.timestamp)} &middot; ${Number(h.discrepancy_count || 0)} issues</p>
                    </div>
                    <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${pill}">${h.status === "CLEAR" ? "Clear" : h.status === "WARNING" ? "Review" : "Hold"}</span>`;
                  return canRestore
                    ? `<li><button type="button" data-restore-run="${escapeHtml(h.id)}" class="btn-tactile w-full p-2.5 rounded-lg bg-mist border border-hairline hover:border-brand flex items-center justify-between gap-2">${inner}</button></li>`
                    : `<li class="p-2.5 rounded-lg bg-mist/60 border border-hairline/70 flex items-center justify-between gap-2">${inner}</li>`;
                })
                .join("") || `<li class="text-slate-500">No audits yet.</li>`}
            </ul>
          </div>
        </aside>

        <div class="lg:col-span-9 card-surface overflow-hidden">
          <div class="no-print border-b border-hairline bg-white px-4 tab-scroller" role="tablist" aria-label="Document audit sections">
            ${tabs
              .map(
                ([key, label]) => `
              <button type="button" role="tab" aria-selected="${state.workbenchTab === key}" data-wb-tab="${key}" class="tab-item">${escapeHtml(label)}</button>`
              )
              .join("")}
          </div>
          <div class="p-5 sm:p-6">
            ${renderWorkbenchDocPanel(eff)}
          </div>
        </div>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 4: /ports (Live Port Conditions, Route Disruptions & Demurrage Modeler)
// ---------------------------------------------------------------------------

function viewPorts() {
  const rf = state.routeIntelForm;
  const liveDem = computeClientDemurrage(rf);
  const rr = state.routeIntelResult;

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <section class="photo-corridor-vessel rounded-xl text-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="space-y-2 max-w-2xl">
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl leading-tight">
            Live Ports, Ocean Routes &amp; Demurrage Calculator
          </h1>
          <p class="text-sm text-slate-200 leading-relaxed">
            Check real-time Red Sea, Suez Canal, and port congestion conditions, calculate exact port storage and delay costs, and generate a proactive buyer &amp; bank notice.
          </p>
        </div>
        <button type="button" id="ti-sync-active" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold shrink-0">
          Sync From Active Shipment
        </button>
      </section>

      <!-- Route & Demurrage Modeler -->
      <section class="card-surface p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-hairline">
          <div>
            <h2 class="font-display font-bold text-lg text-ocean-navy">Corridor Risk &amp; Delay Cost Modeler</h2>
            <p class="text-xs text-slate-500">Slide Delay Days to estimate demurrage instantly, then run a live web check for real port &amp; canal alerts.</p>
          </div>
          <button type="button" id="ti-run-route" ${state.routeIntelBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
            ${state.routeIntelBusy ? "Checking Live Port Advisories…" : "Check Live Route Conditions"}
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Origin Port</span>
            <input id="ti-origin" type="text" value="${escapeHtml(rf.origin_port)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Destination Port</span>
            <input id="ti-dest" type="text" value="${escapeHtml(rf.destination_port)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5 sm:col-span-2">
            <span class="text-slate-600 font-medium block">Cargo Description</span>
            <input id="ti-cargo" type="text" value="${escapeHtml(rf.cargo_type)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Container Value (INR)</span>
            <input id="ti-val-inr" type="number" step="1000" min="0" value="${escapeHtml(rf.container_value_inr)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium flex justify-between"><span>Estimated Delay</span><strong id="ti-delay-val" class="text-brand font-mono">${rf.delay_days}d</strong></span>
            <input id="ti-delay-days" type="range" min="0" max="45" step="1" value="${escapeHtml(rf.delay_days)}" class="w-full accent-blue-600 mt-2.5" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Port Demurrage / Day (INR)</span>
            <input id="ti-dem-rate" type="number" step="500" min="0" value="${escapeHtml(rf.daily_demurrage_inr)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Container Detention / Day (INR)</span>
            <input id="ti-det-rate" type="number" step="500" min="0" value="${escapeHtml(rf.daily_detention_inr)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
          </label>
        </div>

        <!-- Instant Live Demurrage Output Strip -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <div class="p-3.5 rounded-lg bg-mist border border-hairline">
            <span class="text-xs text-slate-500 block">Port Demurrage (<span id="ti-dem-days-lbl">${rf.delay_days}d</span>)</span>
            <span id="ti-calc-dem" class="font-mono font-bold text-base text-ocean-navy tabular-nums">${fmtInrExact(liveDem.demurrageInr)}</span>
          </div>
          <div class="p-3.5 rounded-lg bg-mist border border-hairline">
            <span class="text-xs text-slate-500 block">Container Detention (<span id="ti-det-days-lbl">${rf.delay_days}d</span>)</span>
            <span id="ti-calc-det" class="font-mono font-bold text-base text-ocean-navy tabular-nums">${fmtInrExact(liveDem.detentionInr)}</span>
          </div>
          <div class="p-3.5 rounded-lg bg-mist border border-hairline">
            <span class="text-xs text-slate-500 block">LC Delay Cost (${rf.lc_penalty_pct_per_week}%/wk)</span>
            <span id="ti-calc-pen" class="font-mono font-bold text-base text-amber-700 tabular-nums">${fmtInrExact(liveDem.penaltyInr)}</span>
          </div>
          <div class="p-3.5 rounded-lg bg-brand-soft border border-brand-border">
            <span class="text-xs text-brand font-medium block">Total Delay Exposure</span>
            <span id="ti-calc-total" class="font-mono font-bold text-base text-ocean-navy tabular-nums">${fmtInrExact(liveDem.totalInr)} (~${fmtMoneyWhole(liveDem.totalUsd, "USD")})</span>
          </div>
        </div>

        ${state.routeIntelBusy ? `<progress class="pipeline-progress" aria-label="Checking live maritime conditions"></progress>` : ""}
      </section>

      ${
        rr
          ? `<div class="space-y-6">
              <div class="card-surface p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1.5 min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      rr.overall_risk_level === "LOW" ? "bg-emerald-100 text-emerald-800" : rr.overall_risk_level === "MODERATE" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"
                    }">Corridor Risk: ${escapeHtml(rr.overall_risk_level)}</span>
                    <span class="text-xs text-slate-500">${escapeHtml(rr.origin_port)} to ${escapeHtml(rr.destination_port)}</span>
                  </div>
                  <p class="text-sm text-slate-700 leading-relaxed max-w-[72ch]">${escapeHtml(rr.executive_summary)}</p>
                </div>
                ${renderRiskGaugeHtml(rr.risk_score, rr.overall_risk_level)}
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div class="lg:col-span-7 space-y-3">
                  <h3 class="font-display font-bold text-base text-ocean-navy">Live Port &amp; Maritime Alerts</h3>
                  ${rr.disruption_alerts
                    .map(
                      (a) => `
                    <article class="card-surface p-5 space-y-1.5">
                      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span class="px-2 py-0.5 rounded font-semibold ${
                          a.severity === "HIGH" ? "bg-red-100 text-red-800" : a.severity === "MEDIUM" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"
                        }">${escapeHtml(a.severity)}</span>
                        <span class="font-medium text-ocean-navy">${escapeHtml(a.corridor_segment)}</span>
                        <span class="font-mono text-amber-700">Impact: ${escapeHtml(a.impact_days)}</span>
                      </div>
                      <h4 class="font-display font-bold text-sm text-ocean-navy">${escapeHtml(a.title)}</h4>
                      <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(a.summary)}</p>
                    </article>`
                    )
                    .join("")}
                </div>

                <div class="lg:col-span-5 space-y-4">
                  <div class="card-surface p-5 space-y-3">
                    <h3 class="font-display font-bold text-base text-ocean-navy">Backup Port &amp; Routing Strategy</h3>
                    <ul class="space-y-2 text-xs text-slate-700">
                      ${rr.backup_routing_strategy
                        .map((step, i) => `<li class="p-3 rounded-lg bg-mist border border-hairline"><strong class="text-brand mr-1.5">${i + 1}.</strong>${escapeHtml(step)}</li>`)
                        .join("")}
                    </ul>
                  </div>

                  <div class="card-surface p-5 space-y-2.5 text-xs">
                    <h3 class="font-display font-bold text-base text-ocean-navy">Delay Notice Email</h3>
                    <div class="flex flex-wrap gap-2">
                      <button type="button" id="ti-copy-delay-email" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3.5 rounded-lg bg-brand text-white text-xs font-semibold">Copy Delay Notice</button>
                      <button type="button" id="ti-eml-delay-email" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">Download .eml</button>
                    </div>
                    <pre class="code-scroll p-3.5 rounded-lg bg-mist border border-hairline font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[240px] overflow-auto">${escapeHtml(rr.delay_notice_email)}</pre>
                  </div>
                </div>
              </div>

              ${renderGroundingSourcesHtml(rr.sources, rr.search_queries, rr)}
            </div>`
          : `<div class="card-surface p-8 text-center space-y-2"><p class="font-display font-bold text-base text-ocean-navy">Check real-time port congestion and Red Sea / Suez alerts</p><p class="text-sm text-slate-600 max-w-lg mx-auto">Click <strong>Check Live Route Conditions</strong> above to pull current public shipping bulletins, alternate port options, and a ready-to-send delay notice.</p></div>`
      }
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 5: /savings (Cost, Marine Insurance, Visual Incoterms & HS Duty Savings)
// ---------------------------------------------------------------------------

function viewSavings() {
  const af = state.advisoryForm;
  const ar = state.advisoryResult;
  const vis = INCOTERM_VISUAL[af.incoterm] || INCOTERM_VISUAL.CIF;
  const minCover110 = Number(af.shipment_value_usd || 0) * 1.1;

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="space-y-1.5 max-w-2xl">
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
            Cost Savings, Marine Insurance &amp; Incoterms Optimizer
          </h1>
          <p class="text-sm text-slate-600">
            See exact Seller vs. Buyer risk handoff, compute required 110% marine cargo insurance, and uncover destination duties and Indian RoDTEP export incentives.
          </p>
        </div>
        <button type="button" id="ti-sync-active" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold shrink-0">
          Sync From Active Shipment
        </button>
      </div>

      <!-- Interactive Visual Incoterms 2020 Seller vs. Buyer Handoff Bar -->
      <section class="card-surface p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-display font-bold text-base text-ocean-navy">Who Pays &amp; Bears Risk? (Incoterms 2020 Visual Guide)</h2>
            <p class="text-xs text-slate-500">Click any trade term to inspect Seller vs. Buyer responsibilities across 7 standard delivery stages from factory to destination warehouse.</p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${["EXW", "FCA", "FOB", "CFR", "CIF", "DDP"]
              .map(
                (code) => `
              <button type="button" data-pick-incoterm="${code}" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3.5 rounded-lg font-mono text-xs font-semibold border ${
                af.incoterm === code ? "bg-brand text-white border-brand" : "bg-white text-ocean-navy border-hairline hover:border-brand"
              }">${code}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="space-y-2.5">
          <div class="flex flex-wrap justify-between gap-2 text-xs font-medium">
            <span class="text-brand">Seller covers ${vis.sellerStages} of 7 delivery stages</span>
            <span class="text-emerald-700">Buyer covers ${7 - vis.sellerStages} of 7 stages</span>
          </div>
          <div class="h-3 rounded-full bg-emerald-100 overflow-hidden flex border border-hairline">
            <div class="bg-brand h-full w-full transition-transform duration-200 ease-out" style="transform: scaleX(${(vis.sellerStages / 7).toFixed(4)}); transform-origin: left;"></div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
            <div class="p-3 rounded-lg bg-mist border border-hairline"><span class="text-slate-500 block">Risk Transfers At</span><span class="font-semibold text-ocean-navy">${escapeHtml(vis.handoff)}</span></div>
            <div class="p-3 rounded-lg bg-mist border border-hairline"><span class="text-slate-500 block">Ocean Freight Paid By</span><span class="font-semibold text-ocean-navy">${escapeHtml(vis.freight)}</span></div>
            <div class="p-3 rounded-lg bg-mist border border-hairline"><span class="text-slate-500 block">Marine Insurance</span><span class="font-semibold text-ocean-navy">${escapeHtml(vis.insurance)} (<span id="adv-min-cover" class="tabular-nums">${fmtMoney(minCover110, "USD")}</span>)</span></div>
          </div>
          <p class="text-xs text-slate-600">${escapeHtml(vis.summary)}</p>
        </div>
      </section>

      <!-- Live Insurance & 8-Digit HS Duty Advisory Form -->
      <section class="card-surface p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-hairline">
          <div>
            <h2 class="font-display font-bold text-lg text-ocean-navy">Live Cargo Insurance &amp; HS Market Duty Check</h2>
            <p class="text-xs text-slate-500">Pulls live public importing markets, destination certifications, and Indian RoDTEP duty incentives for your 8-digit HS code.</p>
          </div>
          <button type="button" id="ti-run-advisory" ${state.advisoryBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] px-5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
            ${state.advisoryBusy ? "Checking HS Markets & Insurance…" : "Run Insurance & HS Check"}
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
          <label class="space-y-1.5 sm:col-span-2">
            <span class="text-slate-600 font-medium block">Cargo Description</span>
            <input id="adv-cargo" type="text" value="${escapeHtml(af.cargo_type)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">8-Digit HS Code</span>
            <input id="adv-hs" type="text" value="${escapeHtml(af.hs_code)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 font-mono text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Origin Port</span>
            <input id="adv-origin" type="text" value="${escapeHtml(af.origin_port)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <label class="space-y-1.5">
            <span class="text-slate-600 font-medium block">Destination Port</span>
            <input id="adv-dest" type="text" value="${escapeHtml(af.destination_port)}" class="w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
          </label>
          <div class="grid grid-cols-2 gap-2.5">
            <label class="space-y-1.5">
              <span class="text-slate-600 font-medium block">Incoterm</span>
              <select id="adv-incoterm" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs">
                ${["CIF", "FOB", "CFR", "FCA", "EXW", "DDP"].map((code) => `<option value="${code}" ${af.incoterm === code ? "selected" : ""}>${code}</option>`).join("")}
              </select>
            </label>
            <label class="space-y-1.5">
              <span class="text-slate-600 font-medium block">Value (USD)</span>
              <input id="adv-val-usd" type="number" step="100" min="0" value="${escapeHtml(af.shipment_value_usd)}" class="w-full min-h-[44px] sm:min-h-[40px] px-2.5 rounded-lg bg-mist border border-hairline text-slate-900 font-mono text-base sm:text-xs tabular-nums" />
            </label>
          </div>
        </div>

        ${state.advisoryBusy ? `<progress class="pipeline-progress" aria-label="Running insurance and HS advisory"></progress>` : ""}
      </section>

      ${
        ar
          ? `<div class="space-y-6">
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <article class="card-surface p-6 space-y-3">
                  <h3 class="font-display font-bold text-base text-ocean-navy">${escapeHtml(ar.incoterm_matrix.incoterm)} — ${escapeHtml(ar.incoterm_matrix.full_name)}</h3>
                  <dl class="space-y-2 text-xs">
                    <div class="p-3 rounded-lg bg-mist border border-hairline"><dt class="font-semibold text-ocean-navy">Seller Risk Ends</dt><dd class="text-slate-600 mt-0.5">${escapeHtml(ar.incoterm_matrix.seller_risk_ends_at)}</dd></div>
                    <div class="p-3 rounded-lg bg-mist border border-hairline"><dt class="font-semibold text-ocean-navy">Buyer Risk Starts</dt><dd class="text-slate-600 mt-0.5">${escapeHtml(ar.incoterm_matrix.buyer_risk_starts_at)}</dd></div>
                    <div class="p-3 rounded-lg bg-amber-50 border border-amber-200"><dt class="font-semibold text-amber-900">Banking Watchout</dt><dd class="text-amber-950 mt-0.5">${escapeHtml(ar.incoterm_matrix.ucp600_watchout)}</dd></div>
                  </dl>
                </article>

                <article class="card-surface p-6 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 class="font-display font-bold text-base text-ocean-navy">Recommended Cover: ${escapeHtml(ar.insurance.recommended_clause)}</h3>
                    <span class="font-mono text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 tabular-nums">Min 110%: ${fmtMoney(ar.insurance.minimum_insured_value_usd, "USD")}</span>
                  </div>
                  <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(ar.insurance.rationale)}</p>
                  <div class="text-xs font-medium px-3 py-2 rounded-lg ${ar.insurance.war_and_srcc_addon_recommended ? "bg-amber-50 border border-amber-200 text-amber-900" : "bg-mist border border-hairline text-slate-700"}">
                    War &amp; SRCC Rider: ${ar.insurance.war_and_srcc_addon_recommended ? `Recommended on ${escapeHtml(af.origin_port)} to ${escapeHtml(af.destination_port)} corridor` : "Optional for this lane"}
                  </div>
                  <ul class="space-y-1 text-xs text-slate-700 list-disc pl-4">
                    ${ar.insurance.quote_comparison_checkpoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("")}
                  </ul>
                </article>
              </div>

              <article class="card-surface p-6 space-y-4">
                <h3 class="font-display font-bold text-lg text-ocean-navy">HS ${escapeHtml(ar.hs_market.normalized_8digit)} — ${escapeHtml(ar.hs_market.product_chapter_summary)}</h3>
                <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
                  <div class="p-3.5 rounded-lg bg-mist border border-hairline space-y-1.5">
                    <p class="font-semibold text-ocean-navy">Top Importing Markets</p>
                    <ul class="space-y-1 text-slate-600 list-disc pl-4">${ar.hs_market.top_importing_markets.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>
                  </div>
                  <div class="p-3.5 rounded-lg bg-mist border border-hairline space-y-1.5">
                    <p class="font-semibold text-ocean-navy">Tariffs &amp; Certificates</p>
                    <ul class="space-y-1 text-slate-600 list-disc pl-4">${ar.hs_market.typical_tariffs_and_certs.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
                  </div>
                  <div class="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1.5">
                    <p class="font-semibold text-emerald-900">Indian Export Incentives</p>
                    <ul class="space-y-1 text-emerald-950 list-disc pl-4">${ar.hs_market.indian_export_incentives.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
                  </div>
                  <div class="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1.5">
                    <p class="font-semibold text-amber-900">Compliance Watchouts</p>
                    <ul class="space-y-1 text-amber-950 list-disc pl-4">${ar.hs_market.compliance_watchouts.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
                  </div>
                </div>
              </article>

              ${renderGroundingSourcesHtml(ar.sources, ar.search_queries, ar)}
            </div>`
          : ""
      }
    </div>`;
}

// ---------------------------------------------------------------------------
// VIEW 6: /developers (Discreet Engineering Hub: /rules, /documents, /api-console)
// ---------------------------------------------------------------------------

function getSdkSnippet(lang) {
  const origin = window.location.origin;
  if (lang === "powershell") {
    return `Invoke-RestMethod "${origin}/api/sample-packet?scenario=trapped" | ConvertTo-Json -Depth 6\ncurl.exe -X POST "${origin}/api/audit" -F "files=@01_Letter_of_Credit.pdf" -F "files=@02_Commercial_Invoice.pdf"`;
  }
  if (lang === "python") {
    return `import httpx\n\nwith open("01_Letter_of_Credit.pdf", "rb") as f1, open("02_Commercial_Invoice.pdf", "rb") as f2:\n    report = httpx.post("${origin}/api/audit", files=[("files", f1), ("files", f2)], timeout=120.0).json()\npdf_bytes = httpx.post("${origin}/api/audit/report-pdf", json=report).content`;
  }
  return `curl -s "${origin}/health" | jq .\ncurl -s -X POST "${origin}/api/trade-intel/route" -H "Content-Type: application/json" -d '{"origin_port":"INNSA","destination_port":"NLRTM","delay_days":5}'`;
}

function viewDevelopers() {
  const activeTab = state.devTab;
  const report = state.sandboxReport || state.report;
  const evalMap = Object.fromEntries((report?.rule_evaluations || []).map((e) => [e.id, e]));
  const catalog = state.rulesCatalog.length ? state.rulesCatalog : (report?.rule_evaluations || []);
  const filtered = catalog.filter((r) => {
    const status = evalMap[r.id]?.status || "SKIPPED";
    if (state.ruleFilterStatus !== "ALL" && status !== state.ruleFilterStatus) return false;
    return true;
  });
  const d = state.sandboxDraft;
  const edgeAmt = d ? computeOverdrawEdgeAmount(d) : 0;
  const ccy = d?.baseBundle?.letter_of_credit?.currency || "USD";
  const docs = getActiveDocumentList();
  const activeDoc = docs.find((doc) => doc.key === state.vaultPdfFile) || docs[0];
  const digests = state.packetMeta?.document_digests || [];
  const digestByName = Object.fromEntries(digests.map((dg) => [dg.filename, dg]));
  const endpoints = [
    ["health", "GET", "/health", "Service readiness, active model & fallback chain"],
    ["rules", "GET", "/api/rules", "20-rule deterministic verification catalog"],
    ["sample_trapped", "GET", "/api/sample-packet?scenario=trapped", "4-trap Pune shipment + SHA-256 digests"],
    ["sample_clean", "GET", "/api/sample-packet?scenario=clean", "0-discrepancy compliant shipment"],
    ["verify_bundle", "POST", "/api/verify-bundle", "Run 20-rule verifier on raw JSON bundle"],
    ["reaudit", "POST", "/api/reaudit", "Deterministic inline fix & re-verification"],
    ["report_pdf", "POST", "/api/audit/report-pdf", "Executive ReportLab PDF stream (%PDF-)"],
    ["trade_intel_route", "POST", "/api/trade-intel/route", "Google Search route alerts + demurrage"],
    ["trade_intel_advisory", "POST", "/api/trade-intel/advisory", "Incoterms 2020 + insurance + HS market check"],
  ];
  const apiRes = state.apiConsoleResult;

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-5">
        <div class="space-y-1">
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">Developers &amp; Verification Architecture</h1>
          <p class="text-sm text-slate-600">Inspect the 20-rule deterministic Python verifier, test cent-level Decimal boundaries, verify SHA-256 PDF integrity, and invoke REST endpoints live.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono text-xs px-3 py-1.5 rounded-lg bg-white border border-hairline text-ocean-navy">
            ${state.health.gemini_configured ? `Live: ${escapeHtml(state.health.model)}` : `Offline: ${escapeHtml(state.health.model)}`}
          </span>
          <a href="/docs" target="_blank" rel="noopener" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-ocean-navy text-white text-xs font-semibold inline-flex items-center">OpenAPI Swagger</a>
        </div>
      </div>

      <!-- Developer Sub-Tabs -->
      <div class="bg-white border border-hairline rounded-xl px-4 tab-scroller" role="tablist" aria-label="Developer tools">
        <button type="button" role="tab" aria-selected="${activeTab === "rules"}" data-dev-tab="rules" class="tab-item">20-Rule Engine &amp; Sandbox</button>
        <button type="button" role="tab" aria-selected="${activeTab === "documents"}" data-dev-tab="documents" class="tab-item">Document Vault &amp; SHA-256</button>
        <button type="button" role="tab" aria-selected="${activeTab === "api"}" data-dev-tab="api" class="tab-item">Live REST API Console</button>
      </div>

      ${
        activeTab === "rules"
          ? `
        <div class="space-y-6">
          ${
            d
              ? `<section class="rounded-xl bg-ocean-navy text-white p-6 space-y-4">
                  <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/15">
                    <div>
                      <h2 class="font-display font-bold text-lg">Live Decimal Boundary Sandbox</h2>
                      <p class="text-xs text-slate-300">Executes zero-LLM Python Decimal verification (${report?.rules_passed ?? 0} PASS · ${report?.discrepancy_count ?? 0} FAIL · ${report?.processing_ms ?? 1} ms).</p>
                    </div>
                    <div class="flex flex-wrap gap-2">
                      <button type="button" id="sb-preset-edge" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Try ${escapeHtml(fmtMoney(edgeAmt, ccy))} (+0.01)</button>
                      <button type="button" id="sb-preset-clean" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-mono border border-white/20">Make Compliant</button>
                      <button type="button" id="sb-run" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Verify Live</button>
                      <button type="button" id="sb-apply-wb" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold">Apply to Audit</button>
                    </div>
                  </div>
                  <div class="dark-inputs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
                    <label class="space-y-1"><span class="text-slate-300 block">B/L Date (LC ≤ ${escapeHtml(d.lc_latest_shipment)})</span><input id="sb-bl-date" type="date" value="${escapeHtml(d.bl_shipped_date)}" class="w-full min-h-[44px] px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-base sm:text-xs" /></label>
                    <label class="space-y-1"><span class="text-slate-300 block">Invoice ${escapeHtml(ccy)} (+${escapeHtml(d.lc_tolerance_pct)}%)</span><input id="sb-inv-amt" type="number" min="0" step="0.01" value="${escapeHtml(d.invoice_amount)}" class="w-full min-h-[44px] px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" /></label>
                    <label class="space-y-1"><span class="text-slate-300 block">B/L Gross Wt kg (PL: ${escapeHtml(d.pl_gross_weight)})</span><input id="sb-bl-wt" type="number" min="0" step="0.01" value="${escapeHtml(d.bl_gross_weight)}" class="w-full min-h-[44px] px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-base sm:text-xs tabular-nums" /></label>
                    <label class="space-y-1"><span class="text-slate-300 block">Invoice HS Code</span><input id="sb-inv-hs" type="text" value="${escapeHtml(d.inv_hs)}" class="w-full min-h-[44px] px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-base sm:text-xs" /></label>
                    <label class="space-y-1 sm:col-span-2"><span class="text-slate-300 block">Invoice Goods Description</span><input id="sb-inv-goods" type="text" value="${escapeHtml(d.inv_goods)}" class="w-full min-h-[44px] px-2.5 rounded-lg bg-white/10 border border-white/20 text-white text-base sm:text-xs" /></label>
                    <label class="flex items-center gap-2 pt-5 cursor-pointer"><input id="sb-rodtep" type="checkbox" ${d.rodtep_present ? "checked" : ""} class="w-4 h-4 accent-blue-500" /><span class="text-slate-200">RoDTEP Present</span></label>
                    <label class="flex items-center gap-2 pt-5 cursor-pointer"><input id="sb-clean" type="checkbox" ${d.bl_clean ? "checked" : ""} class="w-4 h-4 accent-blue-500" /><span class="text-slate-200">Clean On Board B/L</span></label>
                  </div>
                </section>`
              : ""
          }
          <div class="flex flex-wrap gap-2">
            ${["ALL", "FAIL", "PASS", "SKIPPED"].map((s) => `<button type="button" data-rf-status="${s}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg font-mono text-xs border ${state.ruleFilterStatus === s ? "bg-brand text-white border-brand" : "bg-white text-ocean-navy border-hairline"}">${s}</button>`).join("")}
          </div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            ${filtered
              .map((rule) => {
                const ev = evalMap[rule.id];
                const st = ev?.status || "SKIPPED";
                const badge = st === "FAIL" ? "bg-red-100 text-red-800" : st === "PASS" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600";
                return `
                  <article class="card-surface p-4 space-y-2">
                    <div class="flex items-center justify-between gap-2 text-xs">
                      <div class="flex items-center gap-2"><span class="font-mono font-semibold px-2 py-0.5 rounded ${badge}">${escapeHtml(st)}</span><span class="font-mono font-bold text-ocean-navy">${escapeHtml(rule.id)}</span></div>
                      <span class="font-mono text-slate-500">${escapeHtml(rule.standard_ref)}</span>
                    </div>
                    <h3 class="font-display font-bold text-sm text-ocean-navy">${escapeHtml(rule.title)}</h3>
                    <p class="font-mono text-[11px] bg-mist border border-hairline rounded px-2.5 py-1.5 text-slate-800 overflow-x-auto">${escapeHtml(rule.formula)}</p>
                    <p class="text-xs text-slate-600">${escapeHtml(ev?.detail || rule.description || "")}</p>
                  </article>`;
              })
              .join("")}
          </div>
        </div>`
          : activeTab === "documents"
          ? `
        <div class="space-y-5">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            ${docs
              .map((f) => {
                const dg = digestByName[f.key];
                const active = activeDoc.key === f.key;
                return `
                  <button type="button" data-vault-pdf="${escapeHtml(f.key)}" class="btn-tactile text-left p-4 rounded-xl border ${active ? "border-brand bg-brand text-white" : "border-hairline bg-white text-slate-900 hover:border-brand"} space-y-1.5">
                    <div class="flex justify-between font-mono text-xs"><span>${escapeHtml(f.short)}</span><span class="tabular-nums">${dg ? `${(dg.size_bytes / 1024).toFixed(1)} KB` : "PDF"}</span></div>
                    <p class="font-display font-bold text-sm truncate">${escapeHtml(f.label)}</p>
                    ${dg ? `<p class="font-mono text-[10px] opacity-80 truncate" title="${escapeHtml(dg.sha256)}">SHA-256: ${dg.sha256.slice(0, 16)}…</p>` : ""}
                  </button>`;
              })
              .join("")}
          </div>
          <div class="card-surface overflow-hidden">
            <div class="px-4 py-3 bg-mist border-b border-hairline flex justify-between items-center text-xs">
              <span class="font-mono font-semibold text-ocean-navy">${escapeHtml(activeDoc.key)}</span>
              <a href="${escapeHtml(activeDoc.url)}" target="_blank" rel="noopener" class="font-semibold text-brand hover:underline">Open fullscreen PDF</a>
            </div>
            <iframe src="${escapeHtml(activeDoc.url)}" title="Document Vault PDF Viewer" class="w-full h-[460px] sm:h-[620px] bg-slate-100 border-0"></iframe>
          </div>
        </div>`
          : `
        <div class="space-y-6">
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div class="lg:col-span-5 space-y-2">
              ${endpoints
                .map(
                  ([key, method, path, desc]) => `
                <button type="button" data-run-api="${key}" ${state.apiConsoleBusy ? "disabled" : ""} class="btn-tactile w-full text-left p-3.5 rounded-xl border ${apiRes?.endpointKey === key ? "border-brand bg-brand-soft/60" : "border-hairline bg-white hover:border-brand"} space-y-1">
                  <div class="flex items-center gap-2 font-mono text-xs">
                    <span class="px-2 py-0.5 rounded font-semibold ${method === "POST" ? "bg-brand text-white" : "bg-ocean-navy text-white"}">${method}</span>
                    <span class="font-semibold text-ocean-navy truncate">${escapeHtml(path)}</span>
                  </div>
                  <p class="text-xs text-slate-600">${escapeHtml(desc)}</p>
                </button>`
                )
                .join("")}
            </div>
            <div class="lg:col-span-7 rounded-xl bg-ocean-deep text-white border border-slate-800 overflow-hidden">
              <div class="px-4 py-3 border-b border-white/15 flex items-center justify-between text-xs font-mono">
                <span>${state.apiConsoleBusy ? "Running request…" : apiRes ? `HTTP ${apiRes.status} · ${apiRes.ms} ms` : "Select an endpoint to execute live"}</span>
                ${apiRes ? `<button type="button" id="api-copy-resp" class="min-h-[44px] sm:min-h-[34px] px-3 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px]">Copy JSON</button>` : ""}
              </div>
              ${state.apiConsoleBusy ? `<div class="px-4 pt-3"><progress class="pipeline-progress" aria-label="Executing request"></progress></div>` : ""}
              <pre class="code-scroll p-4 text-xs font-mono text-slate-100 overflow-auto max-h-[460px]">${escapeHtml(apiRes ? JSON.stringify(apiRes.json, null, 2) : "// Live HTTP response JSON appears here.")}</pre>
            </div>
          </div>

          <div class="card-surface overflow-hidden">
            <div class="px-4 py-3 bg-mist border-b border-hairline flex flex-wrap items-center justify-between gap-2">
              <div class="flex gap-1.5">
                ${["curl", "powershell", "python"].map((lang) => `<button type="button" data-sdk-lang="${lang}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg font-mono text-xs border ${state.apiSnippetLang === lang ? "bg-brand text-white border-brand" : "bg-white text-ocean-navy border-hairline"}">${lang}</button>`).join("")}
              </div>
              <button type="button" id="api-copy-snippet" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-ocean-navy text-white text-xs font-semibold">Copy Snippet</button>
            </div>
            <pre class="code-scroll p-4 bg-ocean-deep text-slate-100 font-mono text-xs overflow-auto">${escapeHtml(getSdkSnippet(state.apiSnippetLang))}</pre>
          </div>
        </div>`
      }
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
      ? `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4"><div role="alert" class="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-900 text-xs sm:text-sm flex items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><button type="button" id="global-err-dismiss" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-red-200 bg-white text-red-900 text-xs font-semibold">Dismiss</button></div></div>`
      : "";

  if (state.route === "/tracker") root.innerHTML = globalErr + viewTracker();
  else if (state.route === "/workbench") root.innerHTML = viewWorkbench();
  else if (state.route === "/ports" || state.route === "/trade-intel") root.innerHTML = globalErr + viewPorts();
  else if (state.route === "/savings") root.innerHTML = globalErr + viewSavings();
  else if (isDeveloperRoute(state.route)) root.innerHTML = globalErr + viewDevelopers();
  else root.innerHTML = globalErr + viewOverview();

  bindDynamicHandlers(root);
  syncChrome();
}

function downloadEml(text, prefix = "clearport-amendment") {
  const lcNo = (state.report?.extracted_bundle?.letter_of_credit?.lc_number || "export-lc").replace(/[^A-Za-z0-9._-]/g, "_");
  const eml = `Subject: ClearPort Notice - LC ${lcNo}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}`;
  const blob = new Blob([eml], { type: "message/rfc822" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${prefix}-${lcNo}.eml`;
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

  root.querySelectorAll("[data-set-role]").forEach((btn) => {
    btn.addEventListener("click", () => setRole(btn.dataset.setRole));
  });

  root.querySelectorAll("[data-quick-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadSamplePacket(btn.dataset.quickScenario));
  });

  root.querySelectorAll("[data-download-pdf]").forEach((btn) => {
    btn.addEventListener("click", downloadAuditPdfReport);
  });

  root.querySelectorAll("[data-open-stage]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.trackerStage = Number(btn.dataset.openStage || 0);
      setRoute("/tracker");
    });
  });

  root.querySelectorAll("[data-tracker-stage]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.trackerStage = Number(btn.dataset.trackerStage || 0);
      render();
    });
  });

  const stageCta = root.querySelector("#tracker-stage-cta");
  if (stageCta && state.report) {
    stageCta.addEventListener("click", () => {
      const eff = getEffectiveMetrics();
      const c = deriveCorridor(state.report);
      const stages = buildLifecycleStages(state.report, eff, c);
      stages[Math.max(0, Math.min(stages.length - 1, state.trackerStage))]?.ctaAction();
    });
  }

  root.querySelectorAll("[data-jump-wb-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.workbenchTab = btn.dataset.jumpWbTab;
      setRoute("/workbench");
    });
  });

  const errDismiss = root.querySelector("#global-err-dismiss, #wb-err-dismiss");
  if (errDismiss) errDismiss.addEventListener("click", () => { state.errorMsg = null; render(); });

  const jumpIntel = root.querySelector("#wb-jump-intel");
  if (jumpIntel) {
    jumpIntel.addEventListener("click", () => {
      setRoute("/ports");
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
      root.querySelector(focusMap[id] || "#ra-bl-date")?.focus();
    });
  });

  const raAuto = root.querySelector("#ra-autofill-clean");
  if (raAuto) {
    raAuto.addEventListener("click", () => {
      readReauditInputs(root);
      applyCompliantValuesToDraft(state.reauditDraft);
      render();
      showToast("Populated compliant values. Click Re-Verify Shipment to confirm.", "info");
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
    btn.addEventListener("click", () => { state.activePdfFile = btn.dataset.wbPdf; render(); });
  });

  root.querySelectorAll("[data-open-doc-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const docs = getActiveDocumentList();
      const src = (btn.dataset.openDocPdf || "").toLowerCase();
      if (docs.length && !docs[0].isSample) {
        const matched = docs.find((doc) => {
          const n = doc.key.toLowerCase();
          return (src.includes("invoice") && n.includes("inv")) || (src.includes("packing") && (n.includes("pack") || n.includes("pl"))) || (src.includes("lading") && (n.includes("lading") || n.includes("bl"))) || (src.includes("credit") && n.includes("lc"));
        });
        state.activePdfFile = (matched || docs[0]).key;
      } else if (src.includes("invoice")) state.activePdfFile = "02_Commercial_Invoice.pdf";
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
      root.querySelector(`[data-toggle-fix="${CSS.escape(id)}"]`)?.focus();
    });
  });

  const simAll = root.querySelector("#wb-sim-all");
  if (simAll) simAll.addEventListener("click", () => { for (const d of state.report?.discrepancies || []) state.simulatedResolvedIds.add(d.id); syncChrome(); render(); });
  const simReset = root.querySelector("#wb-sim-reset");
  if (simReset) simReset.addEventListener("click", () => { state.simulatedResolvedIds.clear(); syncChrome(); render(); });

  root.querySelectorAll("[data-restore-run]").forEach((btn) => {
    btn.addEventListener("click", () => restoreRunSnapshot(btn.dataset.restoreRun));
  });

  const emlBtn = root.querySelector("#wb-download-eml");
  if (emlBtn) emlBtn.addEventListener("click", () => { const eff = getEffectiveMetrics(); if (eff) downloadEml(eff.emailDraft); });

  root.querySelectorAll("[data-copy-text]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const eff = getEffectiveMetrics();
      if (!eff) return;
      copyBtnFeedback(btn, btn.dataset.copyText === "email" ? eff.emailDraft : JSON.stringify(state.report.extracted_bundle, null, 2));
    });
  });

  // PDF Upload
  const fileInput = root.querySelector("#wb-file-input");
  const dropzone = root.querySelector("#wb-dropzone");
  const maxFiles = state.health.max_files_per_audit || 6;
  const maxBytes = (state.health.max_pdf_size_mb || 10) * 1024 * 1024;
  const addIncoming = (files) => {
    const pdfs = Array.from(files || []).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (!pdfs.length) {
      const msg = "Only PDF documents (.pdf) are supported.";
      state.errorMsg = msg;
      showToast(msg, "warn");
      render();
      return;
    }
    const oversized = pdfs.find((f) => f.size > maxBytes);
    if (oversized) {
      const msg = `File '${oversized.name}' exceeds the ${state.health.max_pdf_size_mb || 10} MB limit.`;
      state.errorMsg = msg;
      showToast(msg, "warn");
      render();
      return;
    }
    const combined = [...state.selectedFiles, ...pdfs];
    if (combined.length > maxFiles) showToast(`Maximum ${maxFiles} PDFs per audit; extra files were skipped.`, "warn");
    state.selectedFiles = combined.slice(0, maxFiles);
    state.errorMsg = null;
    render();
  };
  if (fileInput) fileInput.addEventListener("change", (e) => addIncoming(e.target.files));
  if (dropzone) {
    ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("is-dragover"); }));
    ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("is-dragover"); }));
    dropzone.addEventListener("drop", (e) => addIncoming(e.dataTransfer?.files));
  }
  root.querySelectorAll("[data-rm-file]").forEach((btn) => {
    btn.addEventListener("click", () => { state.selectedFiles.splice(Number(btn.dataset.rmFile), 1); render(); });
  });
  root.querySelector("#wb-run-upload")?.addEventListener("click", runUploadedAudit);
  root.querySelector("#wb-run-live-sample")?.addEventListener("click", () => loadSamplePacket("trapped", { liveGemini: true }));

  // Ports & Routes + Cost & Insurance handlers
  root.querySelector("#ti-sync-active")?.addEventListener("click", () => syncTradeIntelFromActiveReport({ silent: false }));
  ["#ti-delay-days", "#ti-val-inr", "#ti-dem-rate", "#ti-det-rate"].forEach((sel) => {
    root.querySelector(sel)?.addEventListener("input", () => {
      readRouteIntelInputs(root);
      const calc = computeClientDemurrage(state.routeIntelForm);
      const dStr = `${state.routeIntelForm.delay_days}d`;
      const d1 = root.querySelector("#ti-delay-val"); if (d1) d1.textContent = dStr;
      const d2 = root.querySelector("#ti-dem-days-lbl"); if (d2) d2.textContent = dStr;
      const d3 = root.querySelector("#ti-det-days-lbl"); if (d3) d3.textContent = dStr;
      const e1 = root.querySelector("#ti-calc-dem"); if (e1) e1.textContent = fmtInrExact(calc.demurrageInr);
      const e2 = root.querySelector("#ti-calc-det"); if (e2) e2.textContent = fmtInrExact(calc.detentionInr);
      const e3 = root.querySelector("#ti-calc-pen"); if (e3) e3.textContent = fmtInrExact(calc.penaltyInr);
      const e4 = root.querySelector("#ti-calc-total"); if (e4) e4.textContent = `${fmtInrExact(calc.totalInr)} (~${fmtMoneyWhole(calc.totalUsd, "USD")})`;
    });
  });
  root.querySelector("#ti-run-route")?.addEventListener("click", () => { readRouteIntelInputs(root); runRouteIntelligence(); });
  root.querySelector("#ti-run-advisory")?.addEventListener("click", () => { readAdvisoryInputs(root); runTradeAdvisory(); });
  const copyDelayBtn = root.querySelector("#ti-copy-delay-email");
  if (copyDelayBtn && state.routeIntelResult) copyDelayBtn.addEventListener("click", () => copyBtnFeedback(copyDelayBtn, state.routeIntelResult.delay_notice_email));
  const emlDelayBtn = root.querySelector("#ti-eml-delay-email");
  if (emlDelayBtn && state.routeIntelResult) emlDelayBtn.addEventListener("click", () => downloadEml(state.routeIntelResult.delay_notice_email, "clearport-delay-notice"));

  root.querySelectorAll("[data-pick-incoterm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      readAdvisoryInputs(root);
      state.advisoryForm.incoterm = btn.dataset.pickIncoterm;
      render();
    });
  });
  root.querySelector("#adv-incoterm")?.addEventListener("change", () => {
    readAdvisoryInputs(root);
    render();
  });
  root.querySelector("#adv-val-usd")?.addEventListener("input", (e) => {
    const val = parseNonEmptyNumber(e.target, state.advisoryForm.shipment_value_usd);
    state.advisoryForm.shipment_value_usd = val;
    const coverEl = root.querySelector("#adv-min-cover");
    if (coverEl) coverEl.textContent = fmtMoney(val * 1.1, "USD");
  });

  // Developers Hub handlers
  root.querySelectorAll("[data-dev-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.devTab;
      state.devTab = tab;
      setRoute(tab === "documents" ? "/documents" : tab === "api" ? "/api-console" : "/rules");
    });
  });
  root.querySelectorAll("[data-vault-pdf]").forEach((btn) => {
    btn.addEventListener("click", () => { state.vaultPdfFile = btn.dataset.vaultPdf; render(); });
  });
  root.querySelectorAll("[data-rf-status]").forEach((btn) => {
    btn.addEventListener("click", () => { state.ruleFilterStatus = btn.dataset.rfStatus; render(); });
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
  root.querySelector("#sb-run")?.addEventListener("click", () => { readSandboxInputs(); runSandboxVerify(); });
  root.querySelector("#sb-preset-edge")?.addEventListener("click", () => {
    readSandboxInputs();
    applyCompliantValuesToDraft(state.sandboxDraft);
    state.sandboxDraft.invoice_amount = computeOverdrawEdgeAmount(state.sandboxDraft);
    runSandboxVerify();
  });
  root.querySelector("#sb-preset-clean")?.addEventListener("click", () => {
    readSandboxInputs();
    applyCompliantValuesToDraft(state.sandboxDraft);
    runSandboxVerify();
  });
  root.querySelector("#sb-apply-wb")?.addEventListener("click", () => {
    readSandboxInputs();
    setRoute("/workbench", { skipRender: true });
    runClosedLoopReaudit(state.sandboxDraft, { switchToRedlines: true });
  });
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
// Global Command Palette (Ctrl+K / Cmd+K)
// ---------------------------------------------------------------------------

const COMMANDS = [
  { group: "Navigate", label: "Overview", hint: "/", run: () => setRoute("/") },
  { group: "Navigate", label: "Track Shipment (6-Stage Lifecycle)", hint: "/tracker", run: () => setRoute("/tracker") },
  { group: "Navigate", label: "Document Audit & Inline Fixes", hint: "/workbench", run: () => setRoute("/workbench") },
  { group: "Navigate", label: "Ports, Routes & Demurrage", hint: "/ports", run: () => setRoute("/ports") },
  { group: "Navigate", label: "Cost, Marine Insurance & Incoterms", hint: "/savings", run: () => setRoute("/savings") },
  { group: "Role", label: "Switch to Exporter (Seller) View", hint: "Seller", run: () => setRole("seller") },
  { group: "Role", label: "Switch to Importer (Buyer) View", hint: "Buyer", run: () => setRole("buyer") },
  { group: "Actions", label: "Download Bank-Ready PDF Report", hint: "PDF", run: () => downloadAuditPdfReport() },
  { group: "Actions", label: "Fix Discrepancies Inline", hint: "Re-Verify", run: () => { state.workbenchTab = "reaudit"; setRoute("/workbench"); } },
  { group: "Actions", label: "Load Sample Shipment (4 Issues)", hint: "Sample", run: () => loadSamplePacket("trapped", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Load Compliant Shipment (Clear)", hint: "Clear", run: () => loadSamplePacket("clean", { navigateTo: "/workbench" }) },
  { group: "Developers", label: "20-Rule Deterministic Sandbox", hint: "/rules", run: () => setRoute("/rules") },
  { group: "Developers", label: "Document Vault & SHA-256", hint: "/documents", run: () => setRoute("/documents") },
  { group: "Developers", label: "Live REST API Console", hint: "/api-console", run: () => setRoute("/api-console") },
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
        <button type="button" data-cmd-idx="${idx}" class="w-full min-h-[44px] px-3 py-2 rounded-lg text-left hover:bg-brand-soft flex items-center justify-between gap-2 text-sm text-ocean-navy">
          <span><span class="text-xs text-slate-500 mr-2">${escapeHtml(c.group)}</span>${escapeHtml(c.label)}</span>
          <span class="font-mono text-xs text-slate-500">${escapeHtml(c.hint)}</span>
        </button>
      </li>`
      )
      .join("") || `<li class="p-4 text-xs text-slate-500 text-center">No matching commands.</li>`;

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
  document.querySelectorAll("[data-set-role]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mobileDialog = document.getElementById("mobile-nav-dialog");
      if (mobileDialog && mobileDialog.open) mobileDialog.close();
      setRole(btn.dataset.setRole);
    });
  });
  document.querySelectorAll("[data-download-pdf]").forEach((btn) => btn.addEventListener("click", downloadAuditPdfReport));
  document.querySelectorAll("[data-open-cmd]").forEach((btn) => btn.addEventListener("click", openCommandPalette));

  const cmdInput = document.getElementById("cmd-input");
  cmdInput?.addEventListener("input", (e) => renderCmdList(e.target.value));
  cmdInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const first = document.querySelector("#cmd-list [data-cmd-idx]");
      if (first) { e.preventDefault(); first.click(); }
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
    if (state.route === "/rules") state.devTab = "rules";
    else if (state.route === "/documents") state.devTab = "documents";
    else if (state.route === "/api-console") state.devTab = "api";
    syncChrome();
    render();
  });

  syncChrome();
  render();
  fetchHealth();
  fetchRulesCatalog();
  loadSamplePacket("trapped");
});
