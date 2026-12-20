/**
 * ClearPort — Enterprise Global Maritime Trade, Shipment Tracking & Compliance App
 *
 * Feature overview & use cases:
 * - History API router serving a unified Buyer & Seller maritime platform grounded in the
 *   Google Stitch ClearPort design system (crisp white #FFFFFF + cool mist #F6F9FC + deep
 *   ocean navy #0A2540 + ocean blue #0066E5 + semantic emerald #047857):
 *   1. `/`           — Overview (full-bleed blue-hour port hero + elevated live shipment card,
 *                      interactive Seller/Buyer Bento, 3-step walkthrough, live computed savings)
 *   2. `/tracker`    — End-to-End Expandable 7-Stage Factory-to-Bank Shipment Lifecycle Tracker for All 5 ICPs
 *                      (Contract & LC -> Factory Dispatch -> Indian Customs -> Origin Port & B/L ->
 *                      Ocean Transit -> Destination Customs -> Bank Settlement & RBI EDPMS)
 *   3. `/workbench`  — Document Audit (PDF upload, live Gemini extraction, inline Fix & Re-Verify
 *                      via POST /api/reaudit, inline PDF viewer, Bank-Ready PDF Report download,
 *                      and owner-grouped Amendment Email)
 *   4. `/ports`      — Live Ports, Route Disruptions & Demurrage Cost Calculator (POST /api/trade-intel/route)
 *   5. `/savings`    — Visual Incoterms 2020 Risk Bar, Marine Insurance & 8-Digit HS Duty Savings
 *                      (POST /api/trade-intel/advisory)
 *   6. `/developers` — Discreet engineering hub (plus direct /rules, /documents, /api-console routes)
 */

import {
  FACTORY_ROAD_ROUTES,
  MARITIME_PORTS,
  PORT_LOCAL_INTEL,
  TRADE_CORRIDORS,
  resolveActiveCorridor,
} from "/corridors.js?v=20261220";

// Lazy-loaded Three.js module cache (0 KB WebGL downloaded on non-3D routes).
let threeScenesModule = null;
let threeScenesPromise = null;
let threeMountSeq = 0;

function loadThreeScenes() {
  if (threeScenesModule) return Promise.resolve(threeScenesModule);
  if (!threeScenesPromise) {
    threeScenesPromise = import("/three-scenes.js?v=20261220")
      .then((mod) => {
        threeScenesModule = mod;
        return mod;
      })
      .catch((err) => {
        threeScenesPromise = null;
        throw err;
      });
  }
  return threeScenesPromise;
}

function teardownThreeScenesIfLoaded() {
  threeMountSeq++;
  if (threeScenesModule) {
    threeScenesModule.unmountAllThreeScenes();
  }
}

const HISTORY_STORAGE_KEY = "clearport_audit_history_v3";
const STAGE_CHECKS_STORAGE_KEY = "clearport_stage_checks_v1";
const GUEST_FLEET_STORAGE_KEY = "clearport_guest_fleet_v1";
const FX_INR_PER_USD = 86.5;

const ROUTE_TITLES = {
  "/": "Overview",
  "/tracker": "Fleet & Track",
  "/workbench": "Document Audit",
  "/ports": "Ports & Routes",
  "/trade-intel": "Ports & Routes",
  "/savings": "Cost Savings & Insurance",
  "/workspace": "My Workspace",
  "/developers": "Developers & API",
  "/rules": "Rule Engine & Sandbox",
  "/documents": "Document Vault",
  "/api-console": "API Console",
};

const ROLE_LABELS = {
  seller: "Exporter (Seller)",
  buyer: "Importer (Buyer)",
  cha: "Customs Broker (CHA)",
  forwarder: "Freight Forwarder",
  banker: "Trade Finance (Banker)",
};
const VALID_ROLES = new Set(Object.keys(ROLE_LABELS));

const FOCUS_OPTIONS = [
  "Prevent LC Bank Rejections",
  "Recover RoDTEP & Duty Savings",
  "Track Shipments End-to-End",
  "Monitor Port & Route Delays",
  "Optimize Incoterms & Insurance",
];

const CORRIDOR_OPTIONS = [
  "Nhava Sheva (INNSA) to Rotterdam (NLRTM)",
  "Mundra (INMUN) to New York (USNYC)",
  "Chennai (INMAA) to Hamburg (DEHAM)",
  "Nhava Sheva (INNSA) to Jebel Ali (AEDXB)",
  "Nhava Sheva (INNSA) to Singapore (SGSIN)",
];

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
  role: "seller", // seller | buyer | cha | forwarder | banker
  trackerStage: 1, // 0..6 focused stage in /tracker (default 1 = Factory -> Origin Port)
  trackerInspectorTab: "steps", // steps | risks | savings | regulations
  trackerTheaterMode: "globe", // globe | container
  stageManualChecks: loadStageManualChecks(),
  fleet: {
    loaded: false,
    isPersisted: false,
    shipments: [],
    guestShipments: loadGuestFleetShipments(),
    filter: "ALL", // ALL | ACTION_REQUIRED | FACTORY | IN_TRANSIT | CLEARED
    search: "",
    activeId: null,
    busy: false,
  },
  globeShowFleet: true,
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
  auth: {
    loaded: false,
    authenticated: false,
    user: null,
    savedCount: 0,
    busy: false,
    mode: "login",
    pendingIntent: null,
  },
  workspaceAudits: [],
  workspaceLoading: false,
  profileSaving: false,
  savingWorkspaceAudit: false,
  savingsFilter: "ALL",
  globeRouteMode: "primary", // primary | reroute
  globeDetail: { open: false, placeCode: null, selectedStopId: null },
  containerViewMode: "xray", // xray | solid | vgm
  copilot: {
    messages: [],
    attachments: [],
    busy: false,
    liveSearch: false,
    ttsEnabled: false,
    listening: false,
    recognition: null,
  },
};

function loadStageManualChecks() {
  try {
    const raw = localStorage.getItem(STAGE_CHECKS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function loadGuestFleetShipments() {
  try {
    const raw = localStorage.getItem(GUEST_FLEET_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveGuestFleetShipments() {
  try {
    localStorage.setItem(GUEST_FLEET_STORAGE_KEY, JSON.stringify(state.fleet.guestShipments.slice(0, 15)));
  } catch { /* ignore */ }
}

function saveStageManualChecks() {
  try {
    localStorage.setItem(STAGE_CHECKS_STORAGE_KEY, JSON.stringify(state.stageManualChecks));
  } catch { /* ignore */ }
}

function stageCheckKey(lcNumber, stepId) {
  return `${String(lcNumber || "default").trim()}::${stepId}`;
}

function isManualStepDone(lcNumber, stepId, defaultChecked = false) {
  const key = stageCheckKey(lcNumber, stepId);
  if (Object.hasOwn(state.stageManualChecks, key)) return Boolean(state.stageManualChecks[key]);
  return Boolean(defaultChecked);
}

function toggleManualStep(lcNumber, stepId, defaultChecked = false) {
  const key = stageCheckKey(lcNumber, stepId);
  const current = isManualStepDone(lcNumber, stepId, defaultChecked);
  state.stageManualChecks[key] = !current;
  saveStageManualChecks();
}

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
  const evalMap = Object.fromEntries((report?.rule_evaluations || []).map((e) => [e.id, e]));
  const activeById = Object.fromEntries((eff?.active || []).map((d) => [d.id, d]));
  const lcKey = c.lcNumber || "default";

  const makeRuleStep = (ruleId, label, regulation, fallbackDetail) => {
    const disc = activeById[ruleId];
    const ev = evalMap[ruleId];
    if (disc) {
      return {
        kind: "rule",
        id: ruleId,
        label,
        regulation,
        status: "BLOCKER",
        detail: `${disc.title} — Found: ${disc.found_value}. Expected: ${disc.expected_value}.`,
        fixId: ruleId,
      };
    }
    if (ev && ev.status === "FAIL" && state.simulatedResolvedIds.has(ruleId)) {
      return {
        kind: "rule",
        id: ruleId,
        label,
        regulation,
        status: "PASS",
        detail: "Marked fixed in Preview Mode (commit in Fix & Re-Verify for certified clear report).",
        fixId: null,
      };
    }
    if (ev && ev.status === "SKIPPED") {
      return {
        kind: "rule",
        id: ruleId,
        label,
        regulation,
        status: "SKIPPED",
        detail: ev.detail || fallbackDetail,
        fixId: null,
      };
    }
    if (ev && ev.status === "PASS") {
      return {
        kind: "rule",
        id: ruleId,
        label,
        regulation,
        status: "PASS",
        detail: ev.detail || fallbackDetail,
        fixId: null,
      };
    }
    return {
      kind: "rule",
      id: ruleId,
      label,
      regulation,
      status: "CHECK",
      detail: fallbackDetail,
      fixId: null,
    };
  };

  const makeOpStep = (stepId, label, regulation, detail, { defaultChecked = false, autoDone = null } = {}) => {
    const done = autoDone !== null ? Boolean(autoDone) : isManualStepDone(lcKey, stepId, defaultChecked);
    return {
      kind: autoDone !== null ? "live_op" : "manual",
      id: stepId,
      label,
      regulation,
      status: done ? "DONE" : "ACTION",
      done,
      defaultChecked,
      detail,
    };
  };

  const summarizeStage = (ruleIds, subSteps, baseActiveState = "upcoming") => {
    const blockers = ruleIds.filter((id) => Boolean(activeById[id]));
    const passedRules = ruleIds.filter(
      (id) => !activeById[id] && (evalMap[id]?.status === "PASS" || (evalMap[id]?.status === "FAIL" && state.simulatedResolvedIds.has(id)))
    );
    const checkedRules = ruleIds.filter((id) => evalMap[id] && evalMap[id].status !== "SKIPPED");
    const applicableSteps = subSteps.filter((s) => s.status !== "SKIPPED");
    const opsDone = applicableSteps.filter((s) => s.status === "PASS" || s.status === "DONE").length;
    const hasCritical = blockers.some((id) => activeById[id]?.severity === "CRITICAL");
    let st = baseActiveState;
    let badge = "Scheduled";
    if (blockers.length > 0) {
      st = hasCritical ? "hold" : "warn";
      badge = `${blockers.length} Compliance Blocker${blockers.length > 1 ? "s" : ""}`;
    } else if (opsDone === applicableSteps.length && applicableSteps.length > 0) {
      st = "done";
      badge = "Verified Clear";
    } else if (baseActiveState === "active") {
      st = "active";
      badge = "In Progress";
    } else if (passedRules.length > 0 && blockers.length === 0) {
      st = "active";
      badge = `${passedRules.length}/${Math.max(1, checkedRules.length)} Rules Passed`;
    } else {
      st = "upcoming";
      badge = "Upcoming";
    }
    return { blockers, passedRules, checkedRules, opsDone, totalSteps: applicableSteps.length, state: st, badge };
  };

  const docsClean = eff && eff.status === "CLEAR";
  const stageDefs = [
    {
      stageNum: 1,
      key: "contract",
      short: "Contract & LC",
      title: "Sales Contract & Letter of Credit (MT700)",
      subtitle: `Irrevocable LC ${c.lcNumber} issued by ${c.issuingBank} for ${fmtMoney(c.lcMaxAmount, c.currency)} (±${c.tolerancePct}%)`,
      ruleIds: ["DOC-001", "UCP-004A", "UCP-008"],
      baseActive: "active",
      regulations: [
        { code: "UCP 600 Art. 14(a)", label: "Document set completeness" },
        { code: "UCP 600 Art. 18(a)(iii)", label: "ISO 4217 currency parity" },
        { code: "SWIFT MT700", label: "Field 46A / 47A & LC reference" },
      ],
      documents: [{ label: "Letter of Credit (MT700)", pdfKey: "01_Letter_of_Credit.pdf" }],
      subSteps: [
        makeOpStep("s1_proforma", "Confirm Proforma Invoice & Sales Contract Incoterms", "ICC Incoterms 2020", `Align price (${fmtMoney(c.amount, c.currency)}), ${c.incotermRaw}, latest shipment (${c.latestShipDate}), and expiry (${c.expiryDate}) before production.`, { defaultChecked: true }),
        makeRuleStep("DOC-001", "Verify all 4 core trade documents are present in packet", "UCP 600 Art. 14(a)", "Letter of Credit, Commercial Invoice, Packing List, and Ocean B/L must form a complete set."),
        makeRuleStep("UCP-004A", "Verify Commercial Invoice currency matches LC Field 32B", "UCP 600 Art. 18(a)(iii)", `Invoice must be billed strictly in ${c.currency}.`),
        makeRuleStep("UCP-008", "Confirm Invoice quotes exact LC Number (Field 20 / 47A)", "UCP 600 Art. 14(d)", `All export documents must cite LC ${c.lcNumber} cleanly.`),
      ],
      roleGuidance: {
        seller: {
          ownerTask: `Audit LC ${c.lcNumber} Field 44C (${c.latestShipDate}), Field 45A exact goods wording, and Field 47A special conditions BEFORE cutting steel or dispatching from factory.`,
          handoffTo: "Production & Export Documentation Desk",
          complianceTrap: "Accepting an impossible Field 44C shipment date or unworkable Clause 47A forces a costly SWIFT MT707 amendment later.",
        },
        buyer: {
          ownerTask: `Ensure ${c.issuingBank} opens MT700 with exact technical specs, tolerances (±${c.tolerancePct}%), and destination port (${c.destShort}) matching your PO.`,
          handoffTo: `Issuing Bank (${c.issuingBank}) & Seller`,
          complianceTrap: "Vague Field 45A descriptions weaken your protection if the supplier ships lower-grade parts.",
        },
        cha: {
          ownerTask: "Pre-check LC Field 45A goods description and ITC-HS tariff heading before the exporter freezes Commercial Invoice text.",
          handoffTo: "Exporter Documentation Team",
          complianceTrap: "An LC quoting an outdated or wrong 8-digit HS code causes ICEGATE Shipping Bill conflict at Stage 3.",
        },
        forwarder: {
          ownerTask: `Verify permitted Port of Loading (${c.originShort}), Port of Discharge (${c.destShort}), partial shipment/transshipment clauses, and latest on-board date (${c.latestShipDate}).`,
          handoffTo: "Carrier Booking Desk",
          complianceTrap: "Booking a vessel whose sailing date slips past Field 44C triggers an automatic UCP 600 Late Shipment rejection.",
        },
        banker: {
          ownerTask: "Verify MT700 credit validity, advising authenticity, currency parity, and clarity of documentary clauses (46A/47A) under UCP 600.",
          handoffTo: "Beneficiary / Exporter",
          complianceTrap: "Non-documentary conditions under UCP 600 Art. 14(h) are disregarded by banks and create avoidable disputes.",
        },
      },
      ctaLabel: "Review Side-by-Side Matrix",
      ctaAction: () => { state.workbenchTab = "matrix"; setRoute("/workbench"); },
    },
    {
      stageNum: 2,
      key: "factory",
      short: "Factory Dispatch",
      title: "Factory Dispatch, Packing & Pre-Shipment",
      subtitle: `Cargo packed (${c.packages} packages, ${c.grossWeightKg} kg) and dispatched from ${c.beneficiaryShort} factory floor`,
      ruleIds: ["UCP-005", "UCP-006C", "UCP-006D"],
      baseActive: "active",
      regulations: [
        { code: "UCP 600 Art. 18(c)", label: "Exact invoice goods match" },
        { code: "ISBP 821 Para. M5", label: "Net <= Gross tare invariant" },
        { code: "CGST Rule 138", label: "E-Way Bill for dispatch > ₹50k" },
        { code: "GST LUT (RFD-11)", label: "Zero-rated export without IGST" },
        { code: "ISPM-15", label: "Heat-treated export wood crates" },
      ],
      documents: [
        { label: "Commercial Invoice", pdfKey: "02_Commercial_Invoice.pdf" },
        { label: "Export Packing List", pdfKey: "03_Packing_List.pdf" },
      ],
      subSteps: [
        makeRuleStep("UCP-005", "Goods Spec QC: Commercial Invoice matches LC Field 45A verbatim", "UCP 600 Art. 18(c)", "Every grade, alloy, and process token (e.g., Grade EN24, Heat Treated) must appear on the Invoice."),
        makeRuleStep("UCP-006C", "Weighment Parity: Commercial Invoice & Packing List Gross/Net weights match", "UCP 600 Art. 14(d)", "Factory weighbridge slip must match both Commercial Invoice and Packing List identically."),
        makeRuleStep("UCP-006D", "Physical Tare Check: Net Weight <= Gross Weight across all documents", "ISBP 821 Para. M5", "Eliminates transposed Net/Gross entries before truck dispatch."),
        makeOpStep("s2_ispm15", "Export Packaging, ISPM-15 Fumigation Stamp & Carton/Crate Markings", "ISPM-15 / Buyer Spec", `Verify ${c.packages} fumigated export crates carry LC number, shipping marks, gross/net weight, and Made in India stencil.`, { defaultChecked: true }),
        makeOpStep("s2_eway_lut", "Generate GST E-Way Bill (CGST Rule 138) & Attach Active GST LUT (RFD-11)", "CGST Rule 138 / IGST Act", "Required legally before the loaded truck leaves the Pune factory gate to port/ICD without paying IGST upfront.", { defaultChecked: true }),
        makeOpStep("s2_eseal", "Container Stuffing, RFID Bottle E-Seal & Factory Gate-Out Dispatch", "CBIC Self-Sealing Circular", "Record container number, RFID E-Seal photo, calibrated weighbridge slip, and driver dispatch time en route to origin port.", { defaultChecked: false }),
      ],
      roleGuidance: {
        seller: {
          ownerTask: "Once cargo leaves your factory gate, freeze the calibrated weighbridge Gross/Net weights, verify Invoice Field 45A wording, and send E-Way Bill + GST LUT + Packing List to your CHA immediately.",
          handoffTo: "Transporter & Licensed CHA (Origin Customs)",
          complianceTrap: "Dispatching with a shortened Invoice description (omitting required LC Field 45A alloy, grade, or process specifications) guarantees a CRITICAL UCP 600 Art. 18(c) bank refusal even if the physical cargo is compliant.",
        },
        buyer: {
          ownerTask: "Request factory pre-shipment photos (crate markings, RFID e-seal, weighbridge slip) and verify draft Commercial Invoice matches your LC Field 45A before the container gates in.",
          handoffTo: "Seller Export Desk",
          complianceTrap: "Weight discrepancies caught only after vessel sailing require costly B/L manifest amendments at destination.",
        },
        cha: {
          ownerTask: "Receive factory Invoice, Packing List, GST LUT, and RFID E-Seal details as the truck departs so Shipping Bill checklist can be prepared before the container reaches JNPT.",
          handoffTo: "ICEGATE Filing Desk (Stage 3)",
          complianceTrap: "Missing GST LUT (RFD-11) or mismatched Net/Gross weights blocks electronic Shipping Bill upload.",
        },
        forwarder: {
          ownerTask: "Confirm empty container pickup, drayage ETA from factory to origin port/CFS, and lock in exact factory gross weight for SOLAS VGM submission.",
          handoffTo: "Port Gate-In Operations (Stage 4)",
          complianceTrap: "Late factory dispatch risks missing port Form 13 cut-off and rolling the container to next week's vessel.",
        },
        banker: {
          ownerTask: "At bank examination, Commercial Invoice goods wording (Art. 18(c)) and Invoice/Packing List weight parity (Art. 14(d)) must match with zero ambiguity.",
          handoffTo: "Beneficiary / Negotiating Bank",
          complianceTrap: "Even minor omissions of material grade or heat-treatment specs on the Commercial Invoice constitute a valid Art. 18(c) discrepancy.",
        },
      },
      ctaLabel: activeById["UCP-005"] || activeById["UCP-006C"] || activeById["UCP-006D"] ? "Fix Factory Doc Blocker" : "Inspect Packing List PDF",
      ctaAction: () => {
        if (activeById["UCP-005"] || activeById["UCP-006C"] || activeById["UCP-006D"]) {
          state.workbenchTab = "reaudit";
          setRoute("/workbench");
        } else {
          state.workbenchTab = "pdf";
          state.activePdfFile = "03_Packing_List.pdf";
          setRoute("/workbench");
        }
      },
    },
    {
      stageNum: 3,
      key: "customs",
      short: "Customs & RoDTEP",
      title: "Origin Indian Customs Clearance (ICEGATE & RoDTEP)",
      subtitle: `8-Digit ITC-HS ${c.hsCode} Shipping Bill, RoDTEP duty credit, SCOMET screen & Let Export Order (LEO)`,
      ruleIds: ["IND-001A", "IND-001", "IND-002", "IND-003"],
      baseActive: "active",
      regulations: [
        { code: "Customs Act Sec. 50", label: "Electronic Shipping Bill & LEO" },
        { code: "CBIC ICEGATE", label: "8-digit ITC-HS parity" },
        { code: "DGFT FTP 2023", label: "Mandatory RoDTEP claim (Y)" },
        { code: "DGFT SCOMET", label: "Dual-use export control screen" },
        { code: "MCCIA / e-CoO", label: "Certificate of Origin" },
      ],
      documents: [
        { label: "Commercial Invoice", pdfKey: "02_Commercial_Invoice.pdf" },
        { label: "Export Packing List", pdfKey: "03_Packing_List.pdf" },
      ],
      subSteps: [
        makeRuleStep("IND-001A", "Validate mandatory 8-digit ITC-HS tariff code length", "ICEGATE Tariff Schema", "All export documents must carry an exact 8-digit Indian Customs HS code."),
        makeRuleStep("IND-001", "Confirm 8-digit ITC-HS matches identically across LC, Invoice & Packing List", "ICEGATE / UCP 600 Art. 14(d)", `Eliminates HS classification conflicts around ${c.hsCode} that suspend RoDTEP scrolls.`),
        makeRuleStep("IND-002", "Verify Mandatory RoDTEP Intent Statement on Invoice & Shipping Bill (RODTEP = Y)", "DGFT FTP 2023 Appendix 4R", "Without explicit intent before LEO, ~1.0% RoDTEP export remission is permanently forfeited."),
        makeRuleStep("IND-003", "Run DGFT SCOMET Dual-Use & Restricted Goods Export Control Screen", "FTDR Act 1992 / SCOMET", "Confirms cargo is non-SCOMET or holds an active DGFT export authorization before filing."),
        makeOpStep("s3_sb_leo", "File ICEGATE Shipping Bill, Obtain Certificate of Origin (e-CoO) & Let Export Order (LEO)", "Customs Act Sec. 50–51", "Verify CHA checklist draft (FOB value, RoDTEP = Y, Drawback, AD Code) prior to Customs RMS clearance and LEO print.", { defaultChecked: false }),
      ],
      roleGuidance: {
        seller: {
          ownerTask: "Approve the CHA's Shipping Bill checklist line-by-line (especially RODTEP = Y, 8-digit HS code, bank AD code, and Invoice value) BEFORE Customs grants Let Export Order.",
          handoffTo: "Licensed CHA & Chamber of Commerce (e-CoO)",
          complianceTrap: "Once LEO is generated without RODTEP = Y, amending the Shipping Bill under Sec. 149 takes months or fails — forfeiting direct cash credit.",
        },
        buyer: {
          ownerTask: "Confirm the Exporter's Certificate of Origin (MCCIA / DGFT e-CoO) and 8-digit HS heading match your European/destination import tariff schedule.",
          handoffTo: "Destination Import Customs Broker",
          complianceTrap: "Mismatched HS codes on Origin Invoice vs Certificate of Origin trigger destination customs reclassification and extra duty.",
        },
        cha: {
          ownerTask: "Reconcile LC, Invoice, and Packing List 8-digit HS codes, select RODTEP = Y, confirm SCOMET non-applicability, upload e-Sanchit docs, and secure RMS Let Export Order (LEO).",
          handoffTo: "Port Gate-In / Freight Forwarder (Stage 4)",
          complianceTrap: "Filing Shipping Bill with conflicting HS codes across Invoice & Packing List triggers ICEGATE query holds and delays container gate-in.",
        },
        forwarder: {
          ownerTask: "Collect stamped Let Export Order (LEO) copy from CHA immediately to clear container for vessel loading list and Export General Manifest (EGM).",
          handoffTo: "Shipping Line Terminal Operations",
          complianceTrap: "Containers without LEO before vessel customs cut-off are shut out and incur terminal storage charges.",
        },
        banker: {
          ownerTask: "Verify Certificate of Origin (Clause 46A) and ensure HS codes cited across Invoice, Packing List, and CoO do not conflict under UCP 600 Art. 14(d).",
          handoffTo: "Document Examination Desk",
          complianceTrap: "Conflicting HS tariff headings across presented documents create an Art. 14(d) data-conflict discrepancy.",
        },
      },
      ctaLabel: activeById["IND-001"] || activeById["IND-001A"] || activeById["IND-002"] || activeById["IND-003"] ? "Fix Customs / RoDTEP Blocker" : "Check HS Duties & RoDTEP",
      ctaAction: () => {
        if (activeById["IND-001"] || activeById["IND-001A"] || activeById["IND-002"] || activeById["IND-003"]) {
          state.workbenchTab = "reaudit";
          setRoute("/workbench");
        } else {
          setRoute("/savings");
        }
      },
    },
    {
      stageNum: 4,
      key: "origin_port",
      short: "Origin Port & B/L",
      title: `Origin Port Gate-In, SOLAS VGM & Vessel Loading (${c.originShort})`,
      subtitle: `Carrier ${c.carrier} · B/L ${c.blNumber} · Shipped On Board ${c.blShipDate}`,
      ruleIds: ["UCP-001", "UCP-006A", "UCP-006B", "UCP-007A", "UCP-007E"],
      baseActive: docsClean ? "done" : "active",
      regulations: [
        { code: "IMO SOLAS Ch. VI Reg. 2", label: "Verified Gross Mass (VGM)" },
        { code: "UCP 600 Art. 14(c) / 6(d)", label: "Latest Shipment Date guard" },
        { code: "UCP 600 Art. 20 & 27", label: "Clean On Board Ocean B/L" },
        { code: "JNPT Form 13", label: "Electronic Port Gate-In pass" },
      ],
      documents: [
        { label: "Ocean Bill of Lading (3/3)", pdfKey: "04_Bill_of_Lading.pdf" },
        { label: "Export Packing List", pdfKey: "03_Packing_List.pdf" },
      ],
      subSteps: [
        makeOpStep("s4_form13", `Submit Electronic Port Gate-In (Form 13) & SOLAS VGM at ${c.originShort}`, "IMO SOLAS Ch. VI Reg. 2", "No container can legally load onto a vessel without a signed Verified Gross Mass (VGM) declaration matching physical weight.", { defaultChecked: true }),
        makeRuleStep("UCP-001", `Confirm B/L Shipped On Board Date <= LC Latest Shipment (${c.latestShipDate})`, "UCP 600 Art. 14(c) & 6(d)", "Late on-board sailing is incurable without a SWIFT MT707 LC amendment."),
        makeRuleStep("UCP-006A", "Verify B/L Gross Weight matches Packing List & SOLAS VGM identically", "UCP 600 Art. 14(d) / SOLAS", "Eliminates EGM weight mismatches and bank Art. 14(d) refusal."),
        makeRuleStep("UCP-006B", "Confirm B/L Package Count matches Packing List crate tally", "UCP 600 Art. 14(d)", `Verify ${c.packages} packages across both Packing List and B/L.`),
        makeRuleStep("UCP-007A", `Confirm Port of Loading matches LC Field 44E (${c.originShort})`, "UCP 600 Art. 20(a)(iii)", "UN/LOCODE & port aliases verified against LC terms."),
        makeRuleStep("UCP-007E", "Verify Ocean Bill of Lading is stamped Clean On Board (unclaused)", "UCP 600 Art. 27", "Any defective-packaging or damaged-cargo clause causes mandatory bank rejection."),
      ],
      roleGuidance: {
        seller: {
          ownerTask: "Review the shipping line's DRAFT Bill of Lading carefully BEFORE final B/L release — check On-Board Date, Gross Weight, Package Count, Consignee 'To Order of Issuing Bank', and Clean On Board stamp.",
          handoffTo: "Freight Forwarder / Shipping Line",
          complianceTrap: "Approving a draft B/L with a 140 kg weighbridge typo or a 2-day late sailing date without flagging it causes immediate LC dishonor.",
        },
        buyer: {
          ownerTask: `Verify the full 3/3 set of Clean On Board B/Ls shows loading at ${c.originShort} on or before ${c.latestShipDate} with exact crate count (${c.packages}).`,
          handoffTo: "Issuing Bank & Freight Coordinator",
          complianceTrap: "An unclaused/clean B/L protects you against pre-existing cargo damage before ocean transit begins.",
        },
        cha: {
          ownerTask: "Ensure Export General Manifest (EGM) filed by the carrier matches your ICEGATE Shipping Bill container number, weight, and package count so RoDTEP scroll generates automatically.",
          handoffTo: "ICEGATE EGM Reconciliation",
          complianceTrap: "An EGM weight or packet mismatch freezes both IGST refund and RoDTEP e-scrip issuance.",
        },
        forwarder: {
          ownerTask: `File Form 13 gate-in and IMO SOLAS VGM before terminal cut-off, monitor vessel loading on ${c.carrier}, and issue an error-free 3/3 Original Clean On Board B/L.`,
          handoffTo: "Exporter & Ocean Carrier",
          complianceTrap: "SOLAS VGM weight diverging from B/L Gross Weight causes terminal holds and UCP 600 Art. 14(d) bank rejection.",
        },
        banker: {
          ownerTask: "Examine B/L under UCP 600 Art. 20 & Art. 27: carrier identity, dated on-board notation <= Field 44C, clean status, and exact weight/package consistency.",
          handoffTo: "Applicant / Issuing Bank",
          complianceTrap: "Late shipment (Art. 14(c)) and claused B/Ls (Art. 27) are non-waivable without formal applicant approval.",
        },
      },
      ctaLabel: activeById["UCP-001"] || activeById["UCP-006A"] || activeById["UCP-006B"] || activeById["UCP-007A"] || activeById["UCP-007E"] ? "Fix B/L Discrepancy Inline" : "Inspect Bill of Lading PDF",
      ctaAction: () => {
        if (activeById["UCP-001"] || activeById["UCP-006A"] || activeById["UCP-006B"] || activeById["UCP-007A"] || activeById["UCP-007E"]) {
          state.workbenchTab = "reaudit";
          setRoute("/workbench");
        } else {
          state.workbenchTab = "pdf";
          state.activePdfFile = "04_Bill_of_Lading.pdf";
          setRoute("/workbench");
        }
      },
    },
    {
      stageNum: 5,
      key: "transit",
      short: "Ocean Transit",
      title: `Ocean Transit, Route Risk & Marine Insurance (${c.midpointLabel})`,
      subtitle: `${c.originCode} to ${c.destCode} · ${c.incotermRaw} (${c.freightTerms}) · Min 110% Cover ${fmtMoneyWhole(c.amount * 1.1, c.currency)}`,
      ruleIds: ["UCP-007C", "UCP-007D"],
      baseActive: docsClean ? "active" : "upcoming",
      regulations: [
        { code: "Incoterms 2020", label: "Seller vs. Buyer risk transfer" },
        { code: "UCP 600 Art. 28(f)(ii)", label: "110% minimum marine insurance" },
        { code: "EU ICS2", label: "Pre-arrival maritime safety filing" },
        { code: "ICC-A / War & SRCC", label: "All Risks & Red Sea war rider" },
      ],
      documents: [{ label: "Ocean Bill of Lading", pdfKey: "04_Bill_of_Lading.pdf" }],
      subSteps: [
        makeRuleStep("UCP-007C", `Verify Incoterm & Named Place match LC (${c.incotermRaw})`, "Incoterms 2020 / UCP 600", "Prevents risk-transfer and named-port disputes between Seller and Buyer."),
        makeRuleStep("UCP-007D", `Confirm B/L Freight Terms (${c.freightTerms}) align with ${c.incotermCode}`, "Incoterms 2020 / UCP 600", "CIF/CFR/CIP/DDP shipments require FREIGHT PREPAID B/Ls."),
        makeOpStep("s5_route_live", `Run Live Maritime Disruption Check (${c.midpointLabel}, Red Sea/Cape & Port Wait Times)`, "Live Maritime Bulletins", state.routeIntelResult ? `Checked live: ${state.routeIntelResult.overall_risk_level} risk (${state.routeIntelResult.disruption_alerts.length} alerts, ${state.routeIntelResult.sources.length} sources).` : "Click 'Check Live Ports & Routes' to fetch real-time canal & berth advisories.", { autoDone: Boolean(state.routeIntelResult) }),
        makeOpStep("s5_insurance", `Confirm Transferable 110% Marine Cargo Cover (${fmtMoneyWhole(c.amount * 1.1, c.currency)}) + War/SRCC`, "UCP 600 Art. 28 / ICC-A", "Policy must be dated on or before B/L shipment date and endorsed to Buyer/Issuing Bank under CIF/CIP.", { defaultChecked: false }),
        makeOpStep("s5_ics2", "Verify Carrier EU ICS2 / Advance Manifest Safety Filing Completed", "EU ICS2 / WCO SAFE", "Mandatory Entry Summary Declaration (ENS) 24 hours before loading for EU-bound ocean cargo.", { defaultChecked: false }),
      ],
      roleGuidance: {
        seller: {
          ownerTask: `Under ${c.incotermCode}, verify your marine insurance certificate covers at least 110% (${fmtMoneyWhole(c.amount * 1.1, c.currency)}), is dated <= shipment date, and proactively email the Buyer if Red Sea/Suez transit extends ETA.`,
          handoffTo: "Buyer & Marine Insurer",
          complianceTrap: "An insurance policy dated even 1 day AFTER the B/L on-board date violates UCP 600 Art. 28(e) and gets rejected by banks.",
        },
        buyer: {
          ownerTask: `Monitor ${c.midpointLabel} routing advisories (Suez vs. Cape rerouting) to adjust factory MRP schedules and confirm 110% ICC-A + War/SRCC cover is in force.`,
          handoffTo: "Plant Supply Chain & Import Broker",
          complianceTrap: "Relying on ICC-C minimum cover leaves machined metal cargo exposed to water damage, theft, and partial-loss claims.",
        },
        cha: {
          ownerTask: "Track vessel departure confirmation (EGM filing on ICEGATE) so Indian export benefits and GST LUT compliance close cleanly while the vessel sails.",
          handoffTo: "Exporter Accounts & GST Team",
          complianceTrap: "Unfiled or error-flagged EGMs leave the Shipping Bill open indefinitely on ICEGATE.",
        },
        forwarder: {
          ownerTask: "Confirm carrier ENS / EU ICS2 filing, track transshipment hubs (Jebel Ali / Salalah / Algeciras), and alert both parties early if vessel ETA shifts.",
          handoffTo: "Destination Agent & Consignee",
          complianceTrap: "Missing ICS2 safety filings can block container discharge at Rotterdam/Hamburg.",
        },
        banker: {
          ownerTask: "Verify insurance currency matches LC currency, insured value >= 110% CIF (Art. 28(f)(ii)), issue date <= shipment date, and Incoterm/Freight Prepaid parity.",
          handoffTo: "Negotiating / Issuing Bank",
          complianceTrap: "CIF invoice paired with FREIGHT COLLECT B/L or <110% insurance cover triggers immediate refusal.",
        },
      },
      ctaLabel: "Check Live Ports & Routes",
      ctaAction: () => setRoute("/ports"),
    },
    {
      stageNum: 6,
      key: "dest_port",
      short: c.destShort,
      title: `Destination Port Arrival & Import Customs (${c.destShort})`,
      subtitle: `Discharge at ${c.destRaw} · Pre-arrival customs, B/L surrender & demurrage free-time guard`,
      ruleIds: ["UCP-007B"],
      baseActive: "upcoming",
      regulations: [
        { code: "UCP 600 Art. 20(a)(iii)", label: "Port of Discharge match" },
        { code: "EU UCC / EORI", label: "Destination import declaration" },
        { code: "CE / Product Safety", label: "Destination technical conformity" },
        { code: "Demurrage Clock", label: "Port storage & container free-time" },
      ],
      documents: [
        { label: "Ocean Bill of Lading (3/3)", pdfKey: "04_Bill_of_Lading.pdf" },
        { label: "Commercial Invoice", pdfKey: "02_Commercial_Invoice.pdf" },
      ],
      subSteps: [
        makeRuleStep("UCP-007B", `Confirm B/L Port of Discharge matches LC Field 44F (${c.destShort})`, "UCP 600 Art. 20(a)(iii)", `Cargo must discharge cleanly at ${c.destRaw}.`),
        makeOpStep("s6_prearrival", `File Pre-Arrival Import Customs Declaration (EORI / EU UCC) 5 Days Before ETA`, "Union Customs Code (UCC)", "Use scanned verified PDFs to pre-clear destination duties & VAT before vessel berthing.", { defaultChecked: false }),
        makeOpStep("s6_bl_surrender", "Surrender Endorsed Original 3/3 B/L to Carrier & Obtain Delivery Order (DO)", "Carrier Title Release", "Fast bank settlement ensures Original B/Ls arrive BEFORE free-time expires at destination terminal.", { defaultChecked: false }),
        makeOpStep("s6_demurrage", `Clear Container Within Free-Time Window (Avoid ${fmtInr(computeClientDemurrage(state.routeIntelForm).totalInr)} Hold Cost)`, "Terminal Tariff / Detention", "Coordinate drayage pickup and empty container return to stop port storage and detention accruals.", { defaultChecked: false }),
      ],
      roleGuidance: {
        seller: {
          ownerTask: "Share verified PDF copies (Invoice, Packing List, CoO, B/L) with the Buyer immediately after sailing so they can pre-file destination customs while bank originals are in transit.",
          handoffTo: `Buyer (${c.applicantShort})`,
          complianceTrap: "Delayed courier or bank discrepancy holds keep Original B/Ls locked at the bank while port demurrage piles up daily at Rotterdam.",
        },
        buyer: {
          ownerTask: `Instruct your destination customs broker in ${c.destShort} to pre-file import entry using EORI, check CE/conformity docs, and pick up the container within carrier free days.`,
          handoffTo: "Destination Customs Broker & Trucking",
          complianceTrap: "Every day past terminal free-time adds compounding port demurrage + shipping-line container detention charges.",
        },
        cha: {
          ownerTask: "Support destination broker queries rapidly if Customs requests Indian origin verification, HS explanatory notes, or weighment certificates.",
          handoffTo: "Destination Import Broker",
          complianceTrap: "Unanswered destination valuation/HS queries keep containers stuck in customs examination yards.",
        },
        forwarder: {
          ownerTask: "Issue Arrival Notice 5 days pre-ETA, collect endorsed Original B/L, release Delivery Order (DO), and track empty container return.",
          handoffTo: "Consignee Drayage Carrier",
          complianceTrap: "Never release cargo without collecting the properly endorsed Original B/L (or bank Letter of Indemnity).",
        },
        banker: {
          ownerTask: "Endorse Original B/Ls (made out 'To Order of Issuing Bank') promptly upon buyer reimbursement/acceptance so cargo clears without demurrage.",
          handoffTo: "Importer / Applicant",
          complianceTrap: "Slow document release after compliant presentation exposes the importer to avoidable terminal storage charges.",
        },
      },
      ctaLabel: "Check Insurance & Destination Duties",
      ctaAction: () => setRoute("/savings"),
    },
    {
      stageNum: 7,
      key: "settlement",
      short: "Bank & RBI",
      title: "Bank LC Presentation, Payment Settlement & RBI EDPMS",
      subtitle: `Present by ${report?.presentation_deadline || c.expiryDate} to ${c.issuingBank} · Collect ${fmtMoney(c.amount, c.currency)} & close e-BRC`,
      ruleIds: ["UCP-002", "UCP-003", "UCP-003W", "UCP-004B"],
      baseActive: docsClean ? "done" : "upcoming",
      regulations: [
        { code: "UCP 600 Art. 14(b)", label: "5 banking days bank exam limit" },
        { code: "UCP 600 Art. 14(c)", label: "21-day presentation window" },
        { code: "UCP 600 Art. 6(d)", label: "LC expiry date cutoff" },
        { code: "UCP 600 Art. 18(b)", label: "Credit amount & tolerance cap" },
        { code: "RBI FEMA / EDPMS", label: "e-BRC realization within 9 months" },
      ],
      documents: [
        { label: "Letter of Credit (MT700)", pdfKey: "01_Letter_of_Credit.pdf" },
        { label: "Commercial Invoice", pdfKey: "02_Commercial_Invoice.pdf" },
      ],
      subSteps: [
        makeRuleStep("UCP-002", `Confirm Invoice & B/L dates fall on or before LC Expiry (${c.expiryDate})`, "UCP 600 Art. 6(d)", "Documents dated after expiry cannot be honoured without a bank amendment."),
        makeRuleStep("UCP-003", `Confirm Presentation Cutoff (${report?.presentation_deadline || c.expiryDate}) is not missed`, "UCP 600 Art. 14(c)", "Present documents within LC presentation days (default 21 calendar days post-shipment) and before expiry."),
        makeRuleStep("UCP-003W", "Verify > 3 Calendar Days Buffer Before Presentation Cutoff", "UCP 600 Art. 14(c)", "Leaves safe courier & bank review margin."),
        makeRuleStep("UCP-004B", `Verify Invoice Value <= LC Cap (${fmtMoney(c.lcMaxAmount * (1 + c.tolerancePct / 100), c.currency)})`, "UCP 600 Art. 18(b) & Art. 30", "Exact Decimal verification prevents cent-level overdrawing rejections."),
        makeOpStep("s7_ebrc", "Receive Clean Settlement, Claim RoDTEP e-Scrip & Close RBI EDPMS / e-BRC", "RBI FEMA / DGFT e-BRC", "Match inward remittance (FIRC/IRM) against Shipping Bill on RBI EDPMS within 9 months and realize RoDTEP duty credit scrip.", { defaultChecked: false }),
      ],
      roleGuidance: {
        seller: {
          ownerTask: `Download your ClearPort Compliance PDF, submit clean originals to your AD bank before ${report?.presentation_deadline || c.expiryDate}, collect ${fmtMoney(c.amount, c.currency)} with $0 discrepancy deductions, and close e-BRC on DGFT/RBI EDPMS.`,
          handoffTo: "AD Bank / Negotiating Bank",
          complianceTrap: "Failing to knock off Shipping Bills in RBI EDPMS within 9 months can place your IEC on the RBI Caution List.",
        },
        buyer: {
          ownerTask: `Review bank compliance advice within 5 banking days (UCP 600 Art. 14(b)); if clean, settle smoothly and collect endorsed B/Ls for cargo pickup.`,
          handoffTo: `Issuing Bank (${c.issuingBank})`,
          complianceTrap: "Unjustified refusal of a complying presentation violates UCP 600 Art. 7.",
        },
        cha: {
          ownerTask: "Confirm ICEGATE RoDTEP e-scrip ledger credit once EGM + LEO complete, and provide final Shipping Bill EP copy to exporter accounts for e-BRC.",
          handoffTo: "Exporter Finance & DGFT Portal",
          complianceTrap: "Missing EP copy or EGM scroll errors delay RoDTEP scrip monetization.",
        },
        forwarder: {
          ownerTask: "Confirm carrier freight receipt & final B/L delivery so exporter has all required original transport documents well before the 21-day UCP 600 Art. 14(c) deadline.",
          handoffTo: "Exporter Documentation Desk",
          complianceTrap: "Releasing Original B/Ls late shrinks the seller's banking presentation window toward staleness.",
        },
        banker: {
          ownerTask: "Complete strict document examination within maximum 5 banking days (UCP 600 Art. 14(b)), issue either clean honour or single compliant Art. 16 refusal notice, and update RBI EDPMS on realization.",
          handoffTo: "Exporter / Applicant / RBI EDPMS",
          complianceTrap: "Missing the 5-banking-day Art. 14(b) examination deadline precludes the bank from claiming documents are discrepant under Art. 16(f).",
        },
      },
      ctaLabel: "Download Compliance PDF",
      ctaAction: () => downloadAuditPdfReport(),
    },
  ];

  return stageDefs.map((def) => {
    const summary = summarizeStage(def.ruleIds, def.subSteps, def.baseActive);
    return { ...def, ...summary };
  });
}

// ---------------------------------------------------------------------------
// Multi-Shipment Fleet Management & Per-Leg Readiness / Risk / Savings Engine
// ---------------------------------------------------------------------------

const FLEET_STAGE_SHORT = [
  "Contract & LC",
  "Factory → Port",
  "Indian Customs",
  "Port Gate & B/L",
  "Ocean Transit",
  "Dest Port",
  "Bank & RBI",
];

function getCombinedFleetShipments() {
  const base = Array.isArray(state.fleet.shipments) ? state.fleet.shipments : [];
  const extras = !state.auth.authenticated && Array.isArray(state.fleet.guestShipments)
    ? state.fleet.guestShipments
    : [];
  const combined = [...extras, ...base];
  const eff = getEffectiveMetrics();
  const c = state.report ? deriveCorridor(state.report) : null;
  const plGross = Number(state.report?.extracted_bundle?.packing_list?.gross_weight_kg ?? c?.grossWeightKg ?? 4820);
  const blGross = Number(state.report?.extracted_bundle?.bill_of_lading?.gross_weight_kg ?? plGross);
  const hasWeightBlocker = Boolean(eff && eff.active.some((d) => d.id === "UCP-006A" || d.id === "UCP-006C"));

  return combined.map((s) => {
    if (!s.is_linked_sample || !state.report || !eff) return s;
    const isClear = eff.status === "CLEAR";
    const activeCount = eff.active.length;
    const readiness = isClear ? 100 : Math.max(48, Math.round((state.report.rules_passed / Math.max(1, state.report.rules_checked)) * 100));
    return {
      ...s,
      value_usd: Number(c?.amount || s.value_usd),
      packages: Number(c?.packages || s.packages),
      pl_gross_kg: plGross,
      bl_gross_kg: hasWeightBlocker ? blGross : plGross,
      discrepancy_count: activeCount,
      status: isClear ? "CLEARED" : "ACTION_REQUIRED",
      current_stage_idx: isClear ? 4 : s.current_stage_idx,
      readiness_pct: readiness,
      savings_usd: Number(eff.totalExposure > 0 ? eff.totalExposure : s.savings_usd),
      risk_headline: isClear
        ? "All 22 deterministic UCP 600, SOLAS VGM & ICEGATE checks cleared — ready for bank presentation"
        : `${activeCount} active compliance blockers (${fmtMoneyWhole(eff.totalExposure, "USD")} exposure) before sailing`,
    };
  });
}

function getActiveFleetShipment() {
  const all = getCombinedFleetShipments();
  if (!all.length) return null;
  if (state.fleet.activeId) {
    const found = all.find((s) => s.id === state.fleet.activeId);
    if (found) return found;
  }
  const linked = all.find((s) => s.is_linked_sample) || all[0];
  state.fleet.activeId = linked.id;
  return linked;
}

function computeFleetKpis(shipments) {
  const list = Array.isArray(shipments) ? shipments : [];
  const total = list.length;
  const actionCount = list.filter((s) => s.status === "ACTION_REQUIRED").length;
  const transitCount = list.filter((s) => s.status === "IN_TRANSIT").length;
  const clearedCount = list.filter((s) => s.status === "CLEARED").length;
  const totalValue = list.reduce((sum, s) => sum + Number(s.value_usd || 0), 0);
  const totalSavings = list.reduce((sum, s) => sum + Number(s.savings_usd || 0), 0);
  const avgReady = total > 0 ? Math.round(list.reduce((sum, s) => sum + Number(s.readiness_pct || 0), 0) / total) : 0;
  return { total, actionCount, transitCount, clearedCount, totalValue, totalSavings, avgReady };
}

function buildStageDeepInsights(stage, activeShp, eff, c, liveDem) {
  const stageIdx = (stage?.stageNum || 1) - 1;
  const isLinked = !activeShp || activeShp.is_linked_sample;
  const valUsd = Number(activeShp?.value_usd || c.amount || 142500);
  const plWt = Number(activeShp?.pl_gross_kg ?? c.grossWeightKg ?? 4820);
  const blWt = Number(activeShp?.bl_gross_kg ?? plWt);
  const wtDiff = Math.abs(plWt - blWt);
  const factoryLoc = activeShp?.factory_location || "Chakan MIDC, Pune";
  const originPort = activeShp?.origin_port || c.originRaw;
  const destPort = activeShp?.dest_port || c.destRaw;
  const rodtepEst = Math.round(valUsd * 0.01);
  const demUsd = Math.round(liveDem?.totalUsd || 1750);

  const stageStepDone = stage ? stage.opsDone : 0;
  const stageStepTotal = stage ? Math.max(1, stage.totalSteps) : 1;
  const readinessPct = isLinked
    ? Math.round((stageStepDone / stageStepTotal) * 100)
    : stageIdx < (activeShp?.current_stage_idx ?? 1)
    ? 100
    : stageIdx === (activeShp?.current_stage_idx ?? 1)
    ? Number(activeShp?.readiness_pct || 72)
    : 35;

  const risksByStage = [
    [
      {
        sev: "HIGH",
        title: "Unworkable LC Field 44C shipment deadline or Field 47A clauses",
        detail: `Accepting a tight shipment cutoff before factory production finishes forces a $150–$300 SWIFT MT707 LC amendment later.`,
        actionLabel: "Compare LC Matrix",
        actionType: "wb-tab",
        actionVal: "matrix",
      },
      {
        sev: "MEDIUM",
        title: "Incoterm mismatch shifts unexpected marine risk onto you",
        detail: `Confirm ${activeShp?.incoterm || c.incotermCode} freight & 110% marine insurance split before freezing sales contract.`,
        actionLabel: "Check Incoterms",
        actionType: "route",
        actionVal: "/savings",
      },
    ],
    [
      {
        sev: wtDiff > 0.5 ? "CRITICAL" : "HIGH",
        title: wtDiff > 0.5
          ? `Factory Weighbridge vs. B/L SOLAS VGM Mismatch (${wtDiff.toFixed(0)} kg)`
          : `Factory-to-${activeShp?.origin_code || c.originCode} Gate-In Cut-Off & Weighbridge Drift`,
        detail: wtDiff > 0.5
          ? `Packing List (${plWt.toLocaleString("en-US")} kg) diverges from B/L (${blWt.toLocaleString("en-US")} kg) — causes terminal VGM hold & UCP 600 Art. 14(d) bank refusal.`
          : `Calibrate weighbridge before truck leaves ${factoryLoc}; late drayage misses port Form 13 cut-off and rolls container by 7 days.`,
        actionLabel: wtDiff > 0.5 && isLinked ? "Fix Weight Inline" : "Inspect 3D Container",
        actionType: wtDiff > 0.5 && isLinked ? "fix" : "theater-container",
        actionVal: wtDiff > 0.5 && isLinked ? "UCP-006A" : "vgm",
      },
      {
        sev: isLinked && eff?.active?.some((d) => d.id === "UCP-005") ? "CRITICAL" : "MEDIUM",
        title: "Invoice goods wording omits LC Field 45A alloy/grade specs",
        detail: `Shortening the Commercial Invoice description at factory dispatch triggers an automatic UCP 600 Art. 18(c) refusal even if physical crates are compliant.`,
        actionLabel: isLinked && eff?.active?.some((d) => d.id === "UCP-005") ? "Fix Description Inline" : "Ask AI About Spec",
        actionType: isLinked && eff?.active?.some((d) => d.id === "UCP-005") ? "fix" : "ai",
        actionVal: isLinked && eff?.active?.some((d) => d.id === "UCP-005") ? "UCP-005" : `Check factory dispatch checklist from ${factoryLoc} to ${originPort}.`,
      },
    ],
    [
      {
        sev: isLinked && eff?.active?.some((d) => d.id === "IND-001" || d.id === "IND-002") ? "HIGH" : "MEDIUM",
        title: "RoDTEP claim forfeiture or 8-digit ITC-HS conflict at ICEGATE",
        detail: `Filing Shipping Bill without RODTEP=Y or with conflicting 8-digit HS (${activeShp?.hs_code || c.hsCode}) forfeits ~${fmtMoneyWhole(rodtepEst, "USD")} duty credit permanently after LEO.`,
        actionLabel: isLinked && eff?.active?.some((d) => d.id === "IND-002") ? "Fix HS & RoDTEP Inline" : "Check HS Duties",
        actionType: isLinked && eff?.active?.some((d) => d.id === "IND-002") ? "fix" : "route",
        actionVal: isLinked && eff?.active?.some((d) => d.id === "IND-002") ? "IND-002" : "/savings",
      },
      {
        sev: "MEDIUM",
        title: "SCOMET dual-use export control hold on precision metal parts",
        detail: "Verify non-SCOMET technical declaration & e-Sanchit upload before RMS examination to prevent multi-day customs detention.",
        actionLabel: "Ask AI About ICEGATE",
        actionType: "ai",
        actionVal: `Check ICEGATE, RoDTEP and SCOMET compliance for HS ${activeShp?.hs_code || c.hsCode}.`,
      },
    ],
    [
      {
        sev: isLinked && eff?.active?.some((d) => d.id === "UCP-001") ? "CRITICAL" : "HIGH",
        title: "Vessel sailing past LC Field 44C Latest Shipment Date",
        detail: "A B/L Shipped On Board date even 1 day past Field 44C is an incurable UCP 600 Art. 14(c) discrepancy requiring applicant waiver.",
        actionLabel: isLinked && eff?.active?.some((d) => d.id === "UCP-001") ? "Fix B/L Date Inline" : "Open Document Audit",
        actionType: isLinked && eff?.active?.some((d) => d.id === "UCP-001") ? "fix" : "route",
        actionVal: isLinked && eff?.active?.some((d) => d.id === "UCP-001") ? "UCP-001" : "/workbench",
      },
      {
        sev: "MEDIUM",
        title: "Claused Bill of Lading or EGM weight divergence",
        detail: "Review carrier draft B/L before release to ensure Clean On Board notation and identical weight/package tally.",
        actionLabel: "Inspect 3D Container",
        actionType: "theater-container",
        actionVal: "vgm",
      },
    ],
    [
      {
        sev: "HIGH",
        title: "Red Sea / Suez Canal disruption adding +12 days via Cape of Good Hope",
        detail: `Vessel rerouting shifts ETA, triggers War/SRCC insurance clauses, and can push Original B/L presentation past the 21-day UCP 600 window.`,
        actionLabel: "Check Live Port Alerts",
        actionType: "route",
        actionVal: "/ports",
      },
      {
        sev: "MEDIUM",
        title: "Marine insurance certificate dated after B/L or under 110% CIF value",
        detail: `UCP 600 Art. 28 requires transferable ICC-A cover of at least ${fmtMoneyWhole(valUsd * 1.1, "USD")} dated on or before shipment.`,
        actionLabel: "Verify 110% Cover",
        actionType: "route",
        actionVal: "/savings",
      },
    ],
    [
      {
        sev: "HIGH",
        title: `Destination terminal demurrage & detention clock at ${activeShp?.dest_code || c.destCode}`,
        detail: `Late B/L courier arrival or unfiled EORI/EU ICS2 pre-clearance accrues ~${fmtMoneyWhole(demUsd, "USD")} (${fmtInr(liveDem?.totalInr || 152500)}) across ${state.routeIntelForm.delay_days} delayed days.`,
        actionLabel: "Model Delay Cost",
        actionType: "route",
        actionVal: "/ports",
      },
      {
        sev: "MEDIUM",
        title: "Destination customs HS valuation query",
        detail: `Share verified PDF copies with ${activeShp?.counterparty || c.applicantShort}'s broker 5 days before ETA to pre-clear duties.`,
        actionLabel: "Download PDF Dossier",
        actionType: "pdf",
        actionVal: "",
      },
    ],
    [
      {
        sev: "HIGH",
        title: "Missing the 21-day UCP 600 Art. 14(c) bank presentation cutoff",
        detail: "Stale documents or cent-level invoice overdrawing let the issuing bank reject payment cleanly under UCP 600 Art. 16.",
        actionLabel: "Open Document Audit",
        actionType: "route",
        actionVal: "/workbench",
      },
      {
        sev: "MEDIUM",
        title: "Unclosed Shipping Bill in RBI EDPMS beyond 9 months",
        detail: "Match inward bank remittance (IRM) to generate e-BRC on DGFT so your IEC never hits the RBI Caution List.",
        actionLabel: "Ask AI About e-BRC",
        actionType: "ai",
        actionVal: "Walk me through closing RBI EDPMS and e-BRC cleanly after LC payment arrives.",
      },
    ],
  ];

  const savingsByStage = [
    [
      { title: "Avoid SWIFT MT707 LC Amendment Fees", amountUsd: 250, note: "Catch impossible Field 44C dates & 47A clauses before advising bank acceptance." },
      { title: "Optimize FOB vs. CIF Freight Margin", amountUsd: Math.round(valUsd * 0.008), note: "Benchmark forwarder ocean quotes before locking Incoterms 2020 on contract." },
    ],
    [
      { title: "Zero-IGST Working Capital via GST LUT (RFD-11)", amountUsd: Math.round(valUsd * 0.018), note: "Eliminate 18% upfront IGST cash lockup at factory gate dispatch." },
      { title: "Prevent Weighbridge Re-Weigh & Container Roll-Over", amountUsd: 420, note: `Self-seal with RFID bottle e-seal at ${factoryLoc} and match SOLAS VGM before gate-in.` },
    ],
    [
      { title: "Recover Full Indian RoDTEP Duty Credit", amountUsd: rodtepEst, note: `Print mandatory RoDTEP intent & align 8-digit HS (${activeShp?.hs_code || c.hsCode}) before LEO.` },
      { title: "Eliminate ICEGATE Query & Sec. 149 Amendment Delays", amountUsd: 350, note: "Pre-validate Invoice, Packing List & Shipping Bill checklist before filing." },
    ],
    [
      { title: "Eliminate LC Bank Discrepancy & Cable Fees", amountUsd: Math.max(300, Math.round(eff?.bankFee || 450)), note: "Fix B/L weight, date & Clean On Board clauses on the draft B/L before carrier release." },
      { title: "Avoid Terminal Shut-Out & Storage Charges", amountUsd: 380, note: `Submit Form 13 + SOLAS VGM 24h prior to ${activeShp?.origin_code || c.originCode} port cutoff.` },
    ],
    [
      { title: "Cut Suez/Port Delay Exposure with Proactive Rerouting", amountUsd: demUsd, note: "Compare Suez vs. Cape lead times early and issue buyer delay notices before storage accrues." },
      { title: "Right-Size 110% ICC-A Marine Cover", amountUsd: Math.round(valUsd * 0.0025), note: "Insure exact UCP 600 Art. 28 110% requirement without duplicate forwarder surcharges." },
    ],
    [
      { title: "Avoid Destination Demurrage & Detention", amountUsd: demUsd, note: `Negotiate 14+ free days at ${destPort} and pre-file EORI / ICS2 5 days pre-ETA.` },
      { title: "Faster Title Release via Clean Bank Courier", amountUsd: 450, note: "Zero bank holds mean endorsed 3/3 Original B/Ls arrive well inside terminal free-time." },
    ],
    [
      { title: "Zero Discrepancy Deductions at Bank Settlement", amountUsd: Math.max(300, Math.round(eff?.bankFee || 450)), note: "Present 22/22 verified documents inside the 21-day Art. 14(c) window for clean honour." },
      { title: "Monetize RoDTEP e-Scrip & Close RBI EDPMS Fast", amountUsd: rodtepEst, note: "Reconcile EGM + FIRC immediately to unlock tradable DGFT duty credit scrips." },
    ],
  ];

  const risks = risksByStage[stageIdx] || risksByStage[1];
  const savings = savingsByStage[stageIdx] || savingsByStage[1];
  const legSavingsTotal = savings.reduce((acc, item) => acc + Number(item.amountUsd || 0), 0);

  return {
    readinessPct,
    risks,
    savings,
    legSavingsTotal,
    factoryLoc,
    originPort,
    destPort,
  };
}

async function fetchFleetShipments() {
  try {
    const res = await fetch(`/api/fleet/shipments?role=${encodeURIComponent(state.role)}`, {
      credentials: "same-origin",
    });
    if (!res.ok) return;
    const data = await res.json();
    state.fleet.loaded = true;
    state.fleet.isPersisted = Boolean(data.is_persisted);
    state.fleet.shipments = Array.isArray(data.shipments) ? data.shipments : [];
    const combined = getCombinedFleetShipments();
    if (!state.fleet.activeId || !combined.some((s) => s.id === state.fleet.activeId)) {
      const linked = combined.find((s) => s.is_linked_sample) || combined[0];
      state.fleet.activeId = linked ? linked.id : null;
    }
    if (state.route === "/tracker" || state.route === "/ports" || state.route === "/") {
      render();
    }
  } catch {
    state.fleet.loaded = true;
  }
}

function selectFleetShipment(shipmentId, { switchStage = true } = {}) {
  const all = getCombinedFleetShipments();
  const target = all.find((s) => s.id === shipmentId);
  if (!target) return;
  state.fleet.activeId = target.id;
  if (state.globeDetail.open) {
    syncLocalPlaceDetailOverlay(false);
  }
  if (switchStage) {
    state.trackerStage = Math.max(0, Math.min(6, Number(target.current_stage_idx ?? 1)));
  }
  state.routeIntelForm.origin_port = target.origin_port;
  state.routeIntelForm.destination_port = target.dest_port;
  state.routeIntelForm.cargo_type = target.cargo_title;
  state.routeIntelForm.container_value_inr = Math.round(Number(target.value_usd || 125000) * FX_INR_PER_USD);
  state.routeIntelForm.buyer_name = target.counterparty;
  state.routeIntelForm.lc_number = target.lc_number;
  showToast(`Focused ${target.shipment_code} (${target.origin_code} → ${target.dest_code}).`, "info");
  const root = document.getElementById("view-root");
  if (state.route === "/tracker" && root && root.querySelector("#tracker-command-theater")) {
    syncTrackerUiInPlace(root, { update3d: true, flyTo: true });
    return;
  }
  if ((state.route === "/ports" || state.route === "/trade-intel") && root && root.querySelector("#ports-globe-canvas")) {
    syncPortsGlobeUiInPlace(root, { flyTo: true });
    return;
  }
  render();
}

async function deleteFleetShipment(shipmentId) {
  const target = getCombinedFleetShipments().find((s) => s.id === shipmentId);
  if (!target || target.is_linked_sample) return;
  if (state.auth.authenticated && !String(shipmentId).startsWith("guest-")) {
    try {
      const res = await fetch(`/api/fleet/shipments/${encodeURIComponent(shipmentId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok && res.status !== 204) {
        const data = await res.json().catch(() => ({}));
        throw new Error(formatApiError(res.status, data.detail, "Could not remove shipment."));
      }
      state.fleet.shipments = state.fleet.shipments.filter((s) => s.id !== shipmentId);
    } catch (err) {
      showToast(err.message || "Could not remove shipment.", "error");
      return;
    }
  } else {
    state.fleet.guestShipments = state.fleet.guestShipments.filter((s) => s.id !== shipmentId);
    state.fleet.shipments = state.fleet.shipments.filter((s) => s.id !== shipmentId);
    saveGuestFleetShipments();
  }
  if (state.fleet.activeId === shipmentId) {
    const remaining = getCombinedFleetShipments();
    state.fleet.activeId = remaining[0]?.id || null;
  }
  if (state.globeDetail.open) {
    syncLocalPlaceDetailOverlay(false);
  }
  showToast(`Removed ${target.shipment_code} from your fleet.`, "info");
  const root = document.getElementById("view-root");
  if (state.route === "/tracker" && root && root.querySelector("#tracker-command-theater")) {
    syncTrackerUiInPlace(root, { update3d: true, flyTo: true });
    return;
  }
  render();
}

function openAddShipmentDialog() {
  const dlg = document.getElementById("add-shipment-dialog");
  if (!dlg) return;
  const errEl = document.getElementById("add-shp-error");
  if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }
  const dirEl = document.getElementById("shp-direction");
  if (dirEl) dirEl.value = state.role === "buyer" ? "inbound" : "outbound";
  if (!dlg.open) dlg.showModal();
  document.getElementById("shp-cargo")?.focus();
}

async function submitAddShipmentForm(e) {
  e.preventDefault();
  const errEl = document.getElementById("add-shp-error");
  const setErr = (msg) => {
    if (!errEl) return;
    errEl.textContent = msg || "";
    errEl.classList.toggle("hidden", !msg);
  };
  setErr("");

  const cargo_title = document.getElementById("shp-cargo")?.value?.trim() || "";
  const counterparty = document.getElementById("shp-counterparty")?.value?.trim() || "";
  const factory_location = document.getElementById("shp-factory")?.value?.trim() || "Chakan MIDC, Pune";
  const direction = document.getElementById("shp-direction")?.value || "outbound";
  const origin_code = document.getElementById("shp-origin")?.value || "INNSA";
  const dest_code = document.getElementById("shp-dest")?.value || "NLRTM";
  const value_usd = Number(document.getElementById("shp-value")?.value || 125000);
  const packages = Math.max(1, Math.round(Number(document.getElementById("shp-packages")?.value || 24)));
  const pl_gross_kg = Number(document.getElementById("shp-weight")?.value || 4200);
  const container_number = document.getElementById("shp-container")?.value?.trim() || "MSKU 918442 7";
  const incoterm = document.getElementById("shp-incoterm")?.value || "CIF";
  const hs_code = document.getElementById("shp-hs")?.value?.trim() || "8483.10.99";
  const current_stage_idx = Math.max(0, Math.min(6, Number(document.getElementById("shp-stage")?.value || 1)));

  if (cargo_title.length < 2 || counterparty.length < 2) {
    setErr("Please enter both cargo description and buyer/supplier name.");
    return;
  }
  if (!Number.isFinite(value_usd) || value_usd < 1 || !Number.isFinite(pl_gross_kg) || pl_gross_kg < 1 || container_number.length < 4 || hs_code.length < 4) {
    setErr("Enter valid positive USD value, gross weight (kg), container number (4+ chars), and HS code (4+ chars).");
    return;
  }

  const submitBtn = document.getElementById("add-shp-submit");
  if (submitBtn) submitBtn.disabled = true;

  try {
    let created;
    if (state.auth.authenticated) {
      const res = await fetch("/api/fleet/shipments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          cargo_title,
          counterparty,
          factory_location,
          origin_code,
          dest_code,
          container_number,
          incoterm,
          hs_code,
          value_usd,
          packages,
          pl_gross_kg,
          current_stage_idx,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not save shipment."));
      created = data;
      state.fleet.shipments = [created, ...state.fleet.shipments];
    } else {
      const codeNum = Math.floor(1000 + Math.random() * 8999);
      const oPort = MARITIME_PORTS[origin_code] || MARITIME_PORTS.INNSA;
      const dPort = MARITIME_PORTS[dest_code] || MARITIME_PORTS.NLRTM;
      created = {
        id: `guest-${Date.now()}`,
        shipment_code: `SHP-26-${codeNum}`,
        direction,
        cargo_title,
        counterparty,
        factory_location,
        origin_port: oPort.label,
        origin_code,
        dest_port: dPort.label,
        dest_code,
        corridor_id: `${origin_code}-${dest_code}`,
        container_number,
        vessel_name: "MV Maersk Horizon",
        lc_number: `LC-2026-${codeNum}`,
        incoterm,
        hs_code,
        value_usd,
        packages,
        pl_gross_kg,
        bl_gross_kg: pl_gross_kg,
        current_stage_idx,
        status: current_stage_idx === 6 ? "CLEARED" : "IN_TRANSIT",
        readiness_pct: current_stage_idx === 6 ? 100 : Math.min(94, 58 + current_stage_idx * 7),
        savings_usd: Math.round(value_usd * 0.0115 + 350),
        discrepancy_count: 0,
        etd_date: "2026-12-26",
        eta_date: "2027-01-17",
        risk_headline: `Live tracking active from ${factory_location} via ${origin_code} → ${dest_code}`,
        is_linked_sample: false,
        created_at_utc: new Date().toISOString(),
      };
      state.fleet.guestShipments = [created, ...state.fleet.guestShipments];
      saveGuestFleetShipments();
    }

    document.getElementById("add-shipment-form")?.reset();
    document.getElementById("add-shipment-dialog")?.close();
    selectFleetShipment(created.id, { switchStage: true });
    showToast(
      state.auth.authenticated
        ? `Added ${created.shipment_code} to your persisted SQLite fleet.`
        : `Added ${created.shipment_code} to your browser fleet (sign in anytime to sync across devices).`,
      "success"
    );
  } catch (err) {
    setErr(err.message || "Could not add shipment.");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function advanceActiveFleetStage() {
  const shp = getActiveFleetShipment();
  if (!shp || shp.is_linked_sample) return;
  const nextStage = Math.min(6, Number(shp.current_stage_idx ?? 0) + 1);
  const nextStatus = nextStage === 6 ? "CLEARED" : "IN_TRANSIT";
  const nextReady = nextStage === 6 ? 100 : Math.min(96, 62 + nextStage * 6);

  if (state.auth.authenticated && !String(shp.id).startsWith("guest-")) {
    try {
      const res = await fetch(`/api/fleet/shipments/${encodeURIComponent(shp.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_stage_idx: nextStage,
          status: nextStatus,
          readiness_pct: nextReady,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(formatApiError(res.status, data.detail, `Could not advance shipment (HTTP ${res.status}).`));
      }
      const updated = await res.json();
      state.fleet.shipments = state.fleet.shipments.map((s) => (s.id === updated.id ? updated : s));
    } catch (err) {
      showToast(err.message || "Could not advance shipment stage. Please retry.", "error");
      return;
    }
  } else {
    state.fleet.guestShipments = state.fleet.guestShipments.map((s) =>
      s.id === shp.id ? { ...s, current_stage_idx: nextStage, status: nextStatus, readiness_pct: nextReady } : s
    );
    state.fleet.shipments = state.fleet.shipments.map((s) =>
      s.id === shp.id ? { ...s, current_stage_idx: nextStage, status: nextStatus, readiness_pct: nextReady } : s
    );
    saveGuestFleetShipments();
  }
  state.trackerStage = nextStage;
  showToast(`${shp.shipment_code} advanced to Stage ${nextStage + 1}: ${FLEET_STAGE_SHORT[nextStage]}.`, "success");
  const root = document.getElementById("view-root");
  if (state.route === "/tracker" && root && root.querySelector("#tracker-command-theater")) {
    syncTrackerUiInPlace(root, { update3d: true, flyTo: true });
    return;
  }
  render();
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
    const res = await fetch("/api/audit", {
      method: "POST",
      credentials: "same-origin",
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
    if (state.auth.authenticated) loadWorkspaceAudits();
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
  state.role = VALID_ROLES.has(role) ? role : "seller";
  syncChrome();
  if (!state.auth.authenticated) {
    fetchFleetShipments();
  }
  render();
  announce(`Switched view to ${ROLE_LABELS[state.role] || "Exporter (Seller)"}`);
}

function syncChrome() {
  document.title = `${ROUTE_TITLES[state.route] || "ClearPort"} — ClearPort`;
  syncAuthChrome();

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
  const navRoleSel = document.getElementById("nav-role-select");
  if (navRoleSel && navRoleSel.value !== state.role) navRoleSel.value = state.role;
  const mobileRoleSel = document.getElementById("mobile-role-select");
  if (mobileRoleSel && mobileRoleSel.value !== state.role) mobileRoleSel.value = state.role;

  const badge = document.getElementById("nav-audit-badge");
  const mobileBadge = document.getElementById("mobile-audit-badge");
  const eff = getEffectiveMetrics();
  if (eff) {
    if (badge) {
      if (eff.active.length > 0) {
        badge.textContent = String(eff.active.length);
        badge.className = "ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-red-100 text-red-700";
      } else {
        badge.textContent = "0";
        badge.className = "ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums bg-emerald-100 text-emerald-800";
      }
    }
    if (mobileBadge) {
      mobileBadge.textContent = String(eff.active.length);
      mobileBadge.className = eff.active.length > 0
        ? "absolute top-1 right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono font-bold flex items-center justify-center bg-red-600 text-white"
        : "absolute top-1 right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono font-bold flex items-center justify-center bg-emerald-700 text-white";
    }
  }
}

let _lastAuthChromeSig = "";

function getUserInitials(name) {
  const parts = String(name || "U").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return (parts[0] || "U").slice(0, 2).toUpperCase();
}

function syncAuthChrome() {
  const navSlot = document.getElementById("nav-auth-slot");
  const mobileSlot = document.getElementById("mobile-auth-slot");
  const u = state.auth.user;
  const sig = state.auth.authenticated && u ? `in:${u.id}:${u.full_name}:${u.company_name}` : "out";
  if (sig === _lastAuthChromeSig) return;
  _lastAuthChromeSig = sig;

  if (navSlot) {
    if (state.auth.authenticated && u) {
      const firstName = u.full_name.split(/\s+/)[0] || u.full_name;
      navSlot.innerHTML = `
        <a href="/workspace" data-nav="/workspace" class="btn-tactile inline-flex items-center gap-2 min-h-[44px] sm:min-h-[40px] pl-1.5 pr-3 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs sm:text-sm font-semibold whitespace-nowrap">
          <span class="w-7 h-7 rounded-md bg-brand text-white text-xs font-bold inline-flex items-center justify-center shrink-0">${escapeHtml(getUserInitials(u.full_name))}</span>
          <span class="max-w-[100px] truncate">${escapeHtml(firstName)}</span>
        </a>
        <a href="/workbench" data-nav="/workbench" class="hidden sm:inline-flex btn-tactile items-center justify-center min-h-[40px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold whitespace-nowrap">
          Audit PDFs
        </a>`;
    } else {
      navSlot.innerHTML = `
        <button type="button" data-open-auth="login" class="hidden sm:inline-flex btn-tactile items-center justify-center min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs sm:text-sm font-semibold whitespace-nowrap">
          Sign in
        </button>
        <button type="button" data-open-auth="register" class="btn-tactile inline-flex items-center justify-center min-h-[44px] sm:min-h-[40px] px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold whitespace-nowrap">
          <span class="sm:hidden">Account</span>
          <span class="hidden sm:inline">Create Account</span>
        </button>`;
    }
    bindGlobalSlotTriggers(navSlot);
  }

  if (mobileSlot) {
    if (state.auth.authenticated && u) {
      mobileSlot.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-9 h-9 rounded-lg bg-brand text-white text-xs font-bold inline-flex items-center justify-center shrink-0">${escapeHtml(getUserInitials(u.full_name))}</span>
            <div class="min-w-0">
              <p class="text-xs font-bold text-ocean-navy truncate">${escapeHtml(u.full_name)}</p>
              <p class="text-[11px] text-slate-600 truncate">${escapeHtml(u.company_name)}</p>
            </div>
          </div>
          <button type="button" data-logout-btn class="btn-tactile min-h-[44px] px-3 rounded-lg border border-hairline bg-white text-xs font-semibold text-slate-700 shrink-0">Sign out</button>
        </div>`;
    } else {
      mobileSlot.innerHTML = `
        <p class="text-xs font-medium text-slate-700 mb-2">Free personal trade workspace</p>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" data-open-auth="login" class="btn-tactile min-h-[44px] rounded-lg border border-hairline bg-white text-ocean-navy text-xs font-semibold">Sign in</button>
          <button type="button" data-open-auth="register" class="btn-tactile min-h-[44px] rounded-lg bg-brand text-white text-xs font-semibold">Create Account</button>
        </div>`;
    }
    bindGlobalSlotTriggers(mobileSlot);
  }
}

function bindGlobalSlotTriggers(container) {
  container.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      setRoute(el.getAttribute("data-nav"));
    });
  });
  container.querySelectorAll("[data-open-auth]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("mobile-nav-dialog")?.close();
      openAuthDialog(btn.dataset.openAuth || "login");
    });
  });
  container.querySelectorAll("[data-logout-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("mobile-nav-dialog")?.close();
      runLogout();
    });
  });
}

function setRoute(path, { replace = false, skipRender = false, scrollTop = true, onAfterRender = null } = {}) {
  const next = normalizeRoute(path);
  if (state.route !== next) {
    state.errorMsg = null;
    state.globeDetail = { open: false, placeCode: null, selectedStopId: null };
  }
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
    const commitView = () => {
      render();
      if (scrollTop) window.scrollTo({ top: 0 });
      if (typeof onAfterRender === "function") onAfterRender();
    };
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (document.startViewTransition && !prefersReduced) {
      const vt = document.startViewTransition(commitView);
      vt.finished.catch(() => {});
    } else {
      commitView();
    }
  }
}

// ---------------------------------------------------------------------------
// Shared Visual Components (Risk Gauge, Grounding Citations)
// ---------------------------------------------------------------------------

function renderWorkbenchCorridorSummaryHtml(eff, report) {
  const c = deriveCorridor(report || state.report);
  const st = eff?.status || "REJECT_RISK";
  const plGross = Number(report?.extracted_bundle?.packing_list?.gross_weight_kg ?? c.grossWeightKg ?? 0);
  const blGross = Number(report?.extracted_bundle?.bill_of_lading?.gross_weight_kg ?? plGross);
  const wtDiff = Math.abs(plGross - blGross);
  const statusPill =
    st === "CLEAR"
      ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200"
      : "bg-red-500/20 border-red-400/50 text-red-200";
  return `
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-xs font-semibold text-sky-300">${escapeHtml(c.originCode)} &rarr; ${escapeHtml(c.destCode)}</span>
        <span class="px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold ${statusPill}">
          ${st === "CLEAR" ? "VOYAGE CLEARED" : `${eff?.active?.length || 0} HOLD${eff?.active?.length === 1 ? "" : "S"}`}
        </span>
      </div>
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="p-2.5 rounded-lg bg-white/5 border border-white/10">
          <span class="text-[10px] text-slate-400 block">Cutoff (Art. 14c)</span>
          <span class="font-mono font-semibold text-white tabular-nums">${escapeHtml(report?.presentation_deadline || c.expiryDate)}</span>
        </div>
        <div class="p-2.5 rounded-lg bg-white/5 border border-white/10">
          <span class="text-[10px] text-slate-400 block">SOLAS VGM Delta</span>
          <span class="font-mono font-semibold tabular-nums ${wtDiff > 0.5 ? "text-red-300" : "text-emerald-300"}">${wtDiff > 0.5 ? `${wtDiff.toFixed(0)} kg` : "0.0 kg Clear"}</span>
        </div>
      </div>
      <a href="/tracker" data-nav="/tracker" class="btn-tactile w-full min-h-[40px] px-3 rounded-lg bg-white/10 hover:bg-brand border border-white/15 text-white text-xs font-semibold inline-flex items-center justify-center">
        Inspect in 3D Fleet &amp; Container Theater
      </a>
    </div>`;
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
  const activeStageIdx = docsClean ? 4 : 1; // Ocean Transit if cleared, Factory Dispatch if holding
  const insuredCover = c.amount * 1.1;
  const activeRole = VALID_ROLES.has(state.role) ? state.role : "seller";

  const icpProfiles = {
    seller: {
      badge: "Exporter (Seller)",
      headline: "Get paid on time without LC bank rejections",
      lead: "Verify every step from factory dispatch (E-Way Bill, GST LUT, weighbridge) through ICEGATE customs and bank presentation so you protect full RoDTEP credits and collect payment cleanly.",
      standards: "ICC UCP 600 · ISBP 821 · CGST Rule 138 · DGFT RoDTEP · RBI EDPMS",
      footerLabel: "Active shipment status",
      footerMetric: !state.report ? "Checking 22 rules…" : docsClean ? "0 discrepancies — Ready for bank" : `${eff.active.length} issues caught before sailing`,
      footerCta: "Inspect Factory Dispatch Stage",
      footerHref: "/tracker",
      cards: [
        { title: "Click any stage from factory gate to bank", body: "Expand Factory Dispatch, Indian Customs, Port Gate-In, or Settlement to see every sub-step, E-Way Bill/LUT check, and governing law.", href: "/tracker", action: "Open 7-stage lifecycle" },
        { title: "Eliminate LC bank discrepancy fees", body: "Cross-check Commercial Invoice, Packing List, and Ocean B/L against LC Field 45A/44C before negotiating bank submission.", href: "/workbench", action: "Audit shipping documents" },
        { title: "Recover full Indian RoDTEP duty credit", body: "Align 8-digit ITC-HS codes, verify SCOMET compliance, and print mandatory RoDTEP intent so export incentives are never forfeited.", href: "/savings", action: "Explore cost savings" },
      ],
    },
    buyer: {
      badge: "Importer (Buyer)",
      headline: "Receive exact contracted cargo with zero port holds",
      lead: "Confirm your supplier shipped on time with the exact material grade, Clean On Board B/L, 110% ICC-A marine cover, and pre-arrival customs readiness before funds settle.",
      standards: "ICC UCP 600 · Incoterms 2020 · EU ICS2 · Union Customs Code (UCC)",
      footerLabel: "Protected consignment value",
      footerMetric: `${fmtMoneyWhole(c.amount, c.currency)} covered under ${c.incotermCode}`,
      footerCta: "Track Port-to-Door Arrival",
      footerHref: "/tracker",
      cards: [
        { title: "Verify supplier compliance before payment", body: "Confirm Field 45A technical grades, exact gross weight, and unclaused Clean On Board B/Ls before releasing bank settlement.", href: "/workbench", action: "Inspect supplier audit" },
        { title: "Prevent destination demurrage & detention", body: "Monitor Red Sea/Suez transit alerts, model daily terminal storage costs, and pre-file EORI/import clearance 5 days before ETA.", href: "/ports", action: "Model route & demurrage" },
        { title: "Verify 110% insurance & landed duties", body: "Inspect Seller vs. Buyer risk handoff under Incoterms 2020 and verify transferable ICC-A + War/SRCC marine cargo insurance.", href: "/savings", action: "Check Incoterms & cover" },
      ],
    },
    cha: {
      badge: "Customs Broker (CHA)",
      headline: "Zero ICEGATE Shipping Bill holds or EGM mismatches",
      lead: "Reconcile 8-digit ITC-HS codes, Net/Gross physical tare weights, DGFT RoDTEP intent, and SCOMET dual-use export control before filing Shipping Bills or generating Let Export Order.",
      standards: "Customs Act Sec. 50 · CBIC ICEGATE · DGFT FTP 2023 · SCOMET · ISBP 821",
      footerLabel: "Customs & tariff rules active",
      footerMetric: `${state.report ? `${state.report.rules_passed}/${state.report.rules_checked}` : "22"} deterministic checks active`,
      footerCta: "Open Customs Stage Checklist",
      footerHref: "/tracker",
      cards: [
        { title: "Catch 8-digit ITC-HS conflicts pre-filing", body: "Spot mismatched tariff headings across LC, Invoice, and Packing List before Shipping Bill submission freezes RoDTEP scrolls.", href: "/workbench", action: "Verify HS & weights" },
        { title: "Automated SCOMET & RoDTEP guardrails", body: "Screen cargo descriptions for dual-use/munitions export controls and verify verbatim DGFT RoDTEP intent statements automatically.", href: "/tracker", action: "Inspect Stage 3 Customs" },
        { title: "Upload draft PDFs or photos to AI Copilot", body: "Attach a scanned invoice or weighment slip in chat to get immediate ICEGATE, e-Sanchit, and CoO compliance guidance.", href: "/savings", action: "Verify HS duties & markets" },
      ],
    },
    forwarder: {
      badge: "Freight Forwarder / NVOCC",
      headline: "Error-free SOLAS VGM, Form 13 gate-in & Clean B/Ls",
      lead: "Keep carrier draft Bills of Lading aligned with Packing List weights, package tallies, LC latest shipment cut-offs, and prepaid/collect freight terms while tracking live canal disruptions.",
      standards: "IMO SOLAS Ch. VI Reg. 2 (VGM) · UCP 600 Art. 20 & 27 · JNPT Form 13 · EU ICS2",
      footerLabel: "Active ocean lane",
      footerMetric: `${c.originCode} -> ${c.destCode} · ${c.grossWeightKg} kg (${c.packages} pkgs)`,
      footerCta: "Check Live Port Congestion",
      footerHref: "/ports",
      cards: [
        { title: "Prevent SOLAS VGM & B/L weight conflicts", body: "Detect Packing List vs. Bill of Lading gross weight discrepancies (e.g., 140 kg delta) before EGM filing or bank refusal.", href: "/workbench", action: "Audit B/L fields" },
        { title: "Live Red Sea, Suez & terminal advisories", body: "Pull verified public maritime alerts, compare Cape vs. Suez delays, and generate proactive delay notices for buyers & banks.", href: "/ports", action: "Run live corridor check" },
        { title: "Track every port milestone & free-time clock", body: "Expand Origin Port Gate-In and Destination Release stages to manage Form 13 cut-offs, ICS2 ENS, and container detention.", href: "/tracker", action: "Inspect port stages" },
      ],
    },
    banker: {
      badge: "Trade Finance / Bank Examiner",
      headline: "Deterministic UCP 600 & ISBP 821 pre-examination",
      lead: "Review exact Decimal tolerance math, 21-day presentation cut-offs, Field 45A correspondence, Clean On Board compliance, and RBI EDPMS closure readiness with zero LLM arithmetic.",
      standards: "ICC UCP 600 (Arts. 6, 14, 18, 20, 27, 28) · ISBP 821 · RBI FEMA / EDPMS",
      footerLabel: "Presentation deadline (Art. 14c)",
      footerMetric: `${state.report?.presentation_deadline || c.expiryDate} · ${state.report ? `${state.report.rules_passed}/${state.report.rules_checked} PASS` : "22 rules"}`,
      footerCta: "Inspect 22-Rule Proof Trace",
      footerHref: "/developers",
      cards: [
        { title: "Zero-hallucination Decimal rule audit", body: "Every amount tolerance, expiry date, and weight check runs in deterministic Python with verbatim PDF page citations.", href: "/workbench", action: "Open proof matrix" },
        { title: "Export bank-ready compliance dossiers", body: "Download executive A4 pre-audit PDF reports and owner-grouped SWIFT MT707 amendment notices in one click.", href: "/workbench", action: "Generate PDF dossier" },
        { title: "Stage-by-stage UCP 600 & RBI EDPMS map", body: "Trace every regulatory gate from MT700 issuance through the 5-banking-day Art. 14(b) examination window and e-BRC closure.", href: "/tracker", action: "Open Stage 7 Settlement" },
      ],
    },
  };
  const rolePanel = icpProfiles[activeRole] || icpProfiles.seller;
  const fleetList = getCombinedFleetShipments();
  const fleetKpis = computeFleetKpis(fleetList);

  return `
    <!-- 1. Full-Bleed Blue-Hour Container Terminal Hero -->
    <section class="photo-hero-port text-white">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-22">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <!-- Left Copy & 2 Clean CTAs -->
          <div class="lg:col-span-6 space-y-6">
            <h1 class="display-h1 font-display font-bold text-4xl sm:text-5xl lg:text-[52px] leading-[1.08] text-white">
              Ship across borders without delays or surprise fees.
            </h1>
            <p class="text-base sm:text-lg text-slate-200 leading-relaxed max-w-[50ch]">
              Track your entire monthly shipment fleet from factory gate to settlement in 3D, backed by 22 deterministic UCP 600 &amp; Indian Customs compliance checks.
            </p>
            <div class="flex flex-wrap items-center gap-3.5 pt-2">
              <a href="/tracker" data-nav="/tracker" class="btn-tactile inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-lg bg-brand hover:bg-brand-hover text-white font-semibold text-sm">
                <span>Open 3D Fleet &amp; Tracker</span>
              </a>
              <a href="/workbench" data-nav="/workbench" class="btn-tactile inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-lg border border-white/30 bg-white/10 hover:bg-white/20 text-white font-semibold text-sm">
                <span>Audit shipping PDFs</span>
              </a>
            </div>
          </div>

          <!-- Right Elevated Pure-White Floating Live Fleet & Shipment Card -->
          <div class="lg:col-span-6">
            ${
              !state.report
                ? `<div class="card-float p-6 sm:p-7 text-slate-900 space-y-4">
                    <div class="flex items-center justify-between">
                      <span class="text-xs font-medium text-slate-500">Live Fleet &amp; Shipment Overview</span>
                      <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-soft text-brand">Loading fleet…</span>
                    </div>
                    <h2 class="font-display font-bold text-lg text-ocean-navy">Preparing global trade workspace</h2>
                    <progress class="pipeline-progress" aria-label="Loading shipment overview"></progress>
                  </div>`
                : `<div class="card-float p-6 sm:p-7 text-slate-900 space-y-5">
              <!-- Card Header -->
              <div class="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-hairline">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-medium text-slate-500">${fleetKpis.total || 5} Active Fleet Shipments</span>
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      docsClean ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                    }">
                      <span class="w-1.5 h-1.5 rounded-full ${docsClean ? "bg-emerald-600" : "bg-red-600"}"></span>
                      ${docsClean ? "Cleared to Sail" : `${fleetKpis.actionCount || 1} Needs Action`}
                    </span>
                  </div>
                  <h2 class="font-display font-bold text-lg sm:text-xl text-ocean-navy mt-1">
                    ${escapeHtml(c.originShort)} to ${escapeHtml(c.destShort)}
                  </h2>
                  <p class="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                    LC ${escapeHtml(c.lcNumber)} &middot; ${fmtMoneyWhole(c.amount, c.currency)} &middot; Fleet: ${fmtMoneyWhole(fleetKpis.totalValue || c.amount, "USD")}
                  </p>
                </div>
                <div class="text-left sm:text-right shrink-0">
                  <span class="text-xs text-slate-500 block">Carrier</span>
                  <span class="text-sm font-semibold text-ocean-navy">${escapeHtml(c.carrier)}</span>
                </div>
              </div>

              <!-- 7-Stage Clickable Factory-to-Bank Progress Strip -->
              <div>
                <div class="flex items-center justify-between text-xs mb-2">
                  <span class="font-semibold text-ocean-navy">Factory-to-Bank Progress (Click any stage to expand)</span>
                  <span class="font-medium text-brand tabular-nums">Stage ${activeStageIdx + 1}/7</span>
                </div>
                <div class="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  ${stages
                    .map((st, idx) => {
                      const microLabels = ["LC", "Factory", "Customs", "Port/BL", "Transit", "Arrival", "Bank"];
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
                        <button type="button" data-open-stage="${idx}" title="${escapeHtml(st.title)}" class="text-left group min-h-[44px] py-1 flex flex-col justify-center focus-visible:outline-brand rounded">
                          <div class="h-2 rounded-full ${barCls} transition-opacity group-hover:opacity-80"></div>
                          <span class="block text-[11px] ${lblCls} mt-1.5 truncate">${escapeHtml(microLabels[idx] || st.short)}</span>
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
                      ${docsClean ? `${state.report.rules_passed}/${state.report.rules_checked} Rules Cleared` : `${eff?.active.length || 0} Compliance Issues Found`}
                    </span>
                    <span class="text-xs ${docsClean ? "text-emerald-800" : "text-red-800"}">
                      ${docsClean ? "UCP 600, SOLAS VGM & ICEGATE verified" : "Fix dates, weight, specs & HS inline"}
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
                      ${state.routeIntelResult ? `${state.routeIntelResult.disruption_alerts.length} live alerts found` : `Open 3D Globe & live ${escapeHtml(c.originShort)} delays`}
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
                <button type="button" data-open-stage="1" class="min-h-[44px] sm:min-h-[36px] px-1 text-xs font-semibold text-brand hover:underline whitespace-nowrap">
                  Expand Factory Dispatch
                </button>
              </div>
            </div>`
            }
          </div>
        </div>
      </div>
    </section>

    <!-- 1B. Personalized Workspace & Regulatory Compliance Banner -->
    <section class="bg-mist border-b border-hairline">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        ${
          state.auth.authenticated && state.auth.user
            ? `<div class="flex flex-wrap items-center gap-2.5 text-sm">
                <span class="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">Signed In</span>
                <span class="font-semibold text-ocean-navy">Welcome back, ${escapeHtml(state.auth.user.full_name)}</span>
                <span class="text-slate-600 text-xs sm:text-sm">&middot; ${escapeHtml(state.auth.user.company_name)} (${escapeHtml(ROLE_LABELS[state.auth.user.trade_role] || "Exporter")})</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <a href="/workspace" data-nav="/workspace" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold inline-flex items-center">
                  My Workspace (${Number(state.auth.savedCount || 0)} saved)
                </a>
                <button type="button" data-open-compliance class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-slate-700 text-xs font-semibold">
                  Standards &amp; Privacy
                </button>
                <button type="button" data-open-copilot class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold">
                  Ask AI / Upload Doc
                </button>
              </div>`
            : `<div class="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-slate-700">
                <span class="px-2.5 py-0.5 rounded-full bg-brand-soft text-brand text-xs font-semibold">Interactive Preview</span>
                <span>Exploring the live Pune to Rotterdam shipment. Sign in free for your own role workspace, or upload any PDF/photo directly in ClearPort AI.</span>
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" data-open-auth="register" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
                  Create Free Account
                </button>
                <button type="button" data-open-compliance class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-slate-700 text-xs font-semibold">
                  Regulations &amp; Privacy
                </button>
                <button type="button" data-open-copilot class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold">
                  Ask AI / Upload Doc
                </button>
              </div>`
        }
      </div>
    </section>

    <!-- 2. Built for Every Stakeholder in Global Trade (Interactive 5-ICP Hub) -->
    <section class="bg-white border-b border-hairline">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-22 space-y-8">
        <div class="space-y-4">
          <div class="space-y-2.5 max-w-2xl">
            <h2 class="display-h2 font-display font-bold text-3xl sm:text-4xl text-ocean-navy leading-tight">
              Built for every stakeholder on the shipment
            </h2>
            <p class="text-base text-slate-600 leading-relaxed">
              Select your role below. ClearPort tailors stage-by-stage checklists, compliance rules, and AI answers to your exact operational responsibilities.
            </p>
          </div>

          <div role="group" aria-label="Select your Ideal Customer Profile trade role" class="flex flex-wrap items-center gap-1.5 bg-mist p-1.5 rounded-xl border border-hairline">
            ${Object.entries(ROLE_LABELS)
              .map(
                ([roleKey, label]) => `
              <button type="button" data-set-role="${roleKey}" aria-pressed="${activeRole === roleKey}" class="role-pill btn-tactile min-h-[44px] sm:min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold">
                ${escapeHtml(label)}
              </button>`
              )
              .join("")}
          </div>
        </div>

        <!-- Asymmetric Enterprise Bento Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <!-- Primary ICP Outcome Card -->
          <div class="lg:col-span-5 bg-mist border border-hairline rounded-xl p-7 flex flex-col justify-between gap-6">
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
              <div class="p-3 rounded-lg bg-white border border-hairline text-xs">
                <span class="font-semibold text-ocean-navy block">Governing Standards Monitored</span>
                <span class="text-slate-600 font-mono text-[11px] block mt-0.5">${escapeHtml(rolePanel.standards)}</span>
              </div>
            </div>
            <div class="pt-4 border-t border-hairline flex flex-wrap items-center justify-between gap-3">
              <div>
                <span class="text-xs text-slate-500 block">${escapeHtml(rolePanel.footerLabel)}</span>
                <span class="font-display font-bold text-base text-emerald-700 tabular-nums">${escapeHtml(rolePanel.footerMetric)}</span>
              </div>
              <a href="${rolePanel.footerHref}" data-nav="${rolePanel.footerHref}" class="text-sm font-semibold text-brand hover:underline">
                ${escapeHtml(rolePanel.footerCta)}
              </a>
            </div>
          </div>

          <!-- Right 3 Capability Cards -->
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
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-22 space-y-10">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div class="space-y-3 max-w-xl">
            <h2 class="display-h2 font-display font-bold text-3xl sm:text-4xl text-ocean-navy leading-tight">
              How ClearPort works in 3 clear steps
            </h2>
            <p class="text-base text-slate-600 leading-relaxed">
              No ERP integration or complex onboarding. Drop your shipping PDFs or ask ClearPort AI directly for instant compliance clarity across every stage.
            </p>
          </div>
          <button type="button" data-open-compliance class="btn-tactile self-start md:self-auto min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold">
            22 Deterministic Rules &middot; Zero Retention (store=False)
          </button>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
          <a href="/workbench" data-nav="/workbench" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-brand-soft text-brand flex items-center justify-center font-display font-bold text-base">1</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Upload PDFs or attach in AI chat</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Audit full LC, Commercial Invoice, Packing List, and Ocean B/L packets — or attach a single PDF/photo inside ClearPort AI for immediate compliance answers.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Zero document retention &middot; Magic-byte &amp; 422 guards</span>
          </a>

          <a href="/tracker" data-nav="/tracker" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-brand-soft text-brand flex items-center justify-center font-display font-bold text-base">2</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Expand every Factory-to-Bank stage</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Click any milestone — from Factory Dispatch (E-Way Bill, GST LUT, weighment) to ICEGATE Customs, SOLAS VGM, Ocean Transit, and RBI EDPMS — to inspect every required step.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Tailored to all 5 trade personas &middot; Statutory citations</span>
          </a>

          <a href="/savings" data-nav="/savings" class="card-surface hover:border-brand p-7 flex flex-col justify-between gap-6 transition-colors">
            <div class="space-y-3">
              <div class="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center font-display font-bold text-base">3</div>
              <h3 class="font-display font-bold text-lg text-ocean-navy">Fix inline &amp; protect every margin</h3>
              <p class="text-sm text-slate-600 leading-relaxed">
                Correct mismatches inline, download a bank-ready compliance PDF report, monitor live Suez/port alerts, and protect RoDTEP duty credits &amp; 110% marine cover.
              </p>
            </div>
            <span class="text-xs font-medium text-emerald-700">✓ Bank-ready PDF report &middot; DPDP/GDPR data control</span>
          </a>
        </div>
      </div>
    </section>

    <!-- 4. Aerial Container Ship — Where You Save Money on Every Container (100% Live Computed Figures) -->
    <section class="photo-corridor-vessel text-white">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-22 space-y-10">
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
            <p class="font-display font-bold text-3xl text-white tabular-nums">${eff ? fmtMoneyWhole(eff.bankFee, "USD") : "Calculating…"}</p>
            <p class="text-xs text-slate-300 leading-relaxed">Avoided per Letter of Credit presentation by catching mismatched clauses before bank submission.</p>
          </div>

          <div class="rounded-xl bg-ocean-deep/75 border border-white/15 p-6 space-y-2">
            <span class="text-xs font-medium text-emerald-300 block">RoDTEP Duty Remission</span>
            <p class="font-display font-bold text-3xl text-white tabular-nums">${eff ? fmtMoneyWhole(eff.rodtepRisk, "USD") : "Calculating…"}</p>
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
            <p class="text-xs text-slate-300 leading-relaxed">Exact minimum insured value under UCP 600 Art. 28 rules so cargo claims are never under-insured.</p>
          </div>
        </div>

        <!-- Crisp White Closing CTA Banner -->
        <div class="bg-white rounded-xl p-7 sm:p-8 text-slate-900 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 shadow-xl">
          <div class="space-y-1">
            <h3 class="font-display font-bold text-xl sm:text-2xl text-ocean-navy">Ready to ship with complete regulatory clarity?</h3>
            <p class="text-sm text-slate-600">Inspect every Factory-to-Bank stage, fix document discrepancies inline, or upload a PDF into ClearPort AI now.</p>
          </div>
          <div class="flex flex-wrap gap-3 shrink-0">
            <a href="/tracker" data-nav="/tracker" class="btn-tactile inline-flex items-center justify-center min-h-[46px] px-5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold">
              Open 7-Stage Tracker
            </a>
            <button type="button" data-open-copilot class="btn-tactile inline-flex items-center justify-center min-h-[46px] px-5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-sm font-semibold">
              Ask AI / Upload File
            </button>
          </div>
        </div>
      </div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// VIEW 2: /tracker (Multi-Shipment Fleet OS + Sci-Fi 3D Theater + Tabbed Leg Inspector)
// ---------------------------------------------------------------------------

function renderFleetCardsHtml(filteredFleet, activeShp) {
  if (!filteredFleet.length) {
    return `<div class="w-full p-4 rounded-lg bg-mist border border-hairline text-center text-xs text-slate-600">No shipments match that filter. Click <strong>All</strong> or <strong>+ Add Shipment</strong>.</div>`;
  }
  return filteredFleet
    .map((s) => {
      const isSel = activeShp && s.id === activeShp.id;
      const dotCls =
        s.status === "CLEARED" ? "bg-emerald-600" : s.status === "ACTION_REQUIRED" ? "bg-red-600" : "bg-brand";
      const pillCls =
        s.status === "CLEARED"
          ? "bg-emerald-50 text-emerald-800"
          : s.status === "ACTION_REQUIRED"
          ? "bg-red-50 text-red-800"
          : "bg-brand-soft text-brand";
      const pillTxt =
        s.status === "CLEARED" ? "Cleared" : s.status === "ACTION_REQUIRED" ? "Action" : "In Transit";
      const readiness = Math.max(0, Math.min(100, Number(s.readiness_pct || 0)));
      const stageLbl = FLEET_STAGE_SHORT[Math.max(0, Math.min(6, Number(s.current_stage_idx ?? 1)))] || "Factory";
      return `
        <div class="relative flex-none w-[238px] sm:w-[248px] snap-start">
          <button
            type="button"
            data-select-shipment="${escapeHtml(s.id)}"
            aria-pressed="${isSel}"
            class="btn-tactile w-full text-left p-3 rounded-xl border transition-colors ${
              isSel
                ? "border-brand bg-brand-soft/60 ring-1 ring-brand/40"
                : "border-hairline bg-white hover:border-slate-300"
            }"
          >
            <div class="flex items-center justify-between gap-1.5 ${!s.is_linked_sample ? "pr-6" : ""}">
              <span class="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-ocean-navy">
                <span class="w-2 h-2 rounded-full ${dotCls}"></span>${escapeHtml(s.shipment_code)}
              </span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${pillCls}">${pillTxt}</span>
            </div>
            <p class="font-display font-semibold text-xs text-ocean-navy truncate mt-1.5">${escapeHtml(s.cargo_title)}</p>
            <p class="text-[11px] text-slate-500 truncate mt-0.5">
              <span class="font-mono font-semibold text-slate-700">${escapeHtml(s.origin_code)}&rarr;${escapeHtml(s.dest_code)}</span> &middot; ${escapeHtml(s.counterparty)}
            </p>
            <div class="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-hairline/80 text-[11px] font-mono tabular-nums">
              <span class="text-slate-600">${escapeHtml(stageLbl)}</span>
              <span class="font-semibold text-ocean-navy">${readiness}% ready</span>
            </div>
          </button>
          ${
            !s.is_linked_sample
              ? `<button type="button" data-delete-shipment="${escapeHtml(s.id)}" aria-label="Remove ${escapeHtml(s.shipment_code)} from fleet" title="Remove from fleet" class="absolute top-1.5 right-1.5 min-w-[28px] min-h-[28px] rounded-md text-slate-400 hover:text-red-700 hover:bg-red-50 text-sm font-bold inline-flex items-center justify-center">&times;</button>`
              : ""
          }
        </div>`;
    })
    .join("");
}

function getFilteredFleetList() {
  const allFleet = getCombinedFleetShipments();
  const q = (state.fleet.search || "").trim().toLowerCase();
  return allFleet.filter((s) => {
    const f = state.fleet.filter;
    if (f === "ACTION_REQUIRED" && s.status !== "ACTION_REQUIRED") return false;
    if (f === "FACTORY" && Number(s.current_stage_idx ?? 0) > 2) return false;
    if (f === "IN_TRANSIT" && s.status !== "IN_TRANSIT") return false;
    if (f === "CLEARED" && s.status !== "CLEARED") return false;
    if (q) {
      const hay = `${s.shipment_code} ${s.cargo_title} ${s.counterparty} ${s.container_number} ${s.origin_code} ${s.dest_code} ${s.lc_number}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function buildNonSampleStageSteps(stageIdx, activeShp, liveDem) {
  const lcKey = activeShp.lc_number || activeShp.shipment_code;
  const curIdx = Number(activeShp.current_stage_idx ?? 1);
  const passed = stageIdx < curIdx || activeShp.status === "CLEARED";
  const plWt = Number(activeShp.pl_gross_kg || 0);
  const blWt = Number(activeShp.bl_gross_kg ?? plWt);
  const wtDiff = Math.abs(plWt - blWt);
  const mkManual = (id, label, reg, detail, def = false) => {
    const done = isManualStepDone(lcKey, id, passed || def);
    return { kind: "manual", id, label, regulation: reg, status: done ? "DONE" : "ACTION", done, defaultChecked: passed || def, detail };
  };
  const mkStatus = (id, label, reg, ok, detail) => ({
    kind: "rule",
    id,
    label,
    regulation: reg,
    status: ok ? "PASS" : "BLOCKER",
    detail,
    fixId: null,
  });

  const maps = [
    [
      mkStatus("FLEET-LC", `LC ${activeShp.lc_number} & ${activeShp.incoterm} Terms Verified`, "UCP 600 Art. 14", true, `Contract value ${fmtMoneyWhole(activeShp.value_usd, "USD")} aligned with ${activeShp.counterparty}.`),
      mkManual("f0_proforma", "Confirm Latest Shipment & Expiry Window with Factory & Forwarder", "ICC Incoterms 2020", `Lock ETD ${activeShp.etd_date} and ETA ${activeShp.eta_date} before production.`, true),
    ],
    [
      mkStatus("FLEET-VGM", "Factory Weighment & SOLAS VGM Parity", "IMO SOLAS / ISBP 821", wtDiff <= 0.5, wtDiff > 0.5 ? `Packing List (${plWt.toLocaleString("en-US")} kg) vs B/L (${blWt.toLocaleString("en-US")} kg): Δ ${wtDiff.toFixed(1)} kg.` : `Gross weight verified identically at ${plWt.toLocaleString("en-US")} kg across ${Number(activeShp.packages || 1)} packages.`),
      mkManual("f1_eway", `Generate GST E-Way Bill & Active GST LUT (RFD-11) at ${activeShp.factory_location}`, "CGST Rule 138 / IGST", "Zero-rated export dispatch without 18% upfront IGST lockup.", curIdx >= 2),
      mkManual("s2_eseal", `Apply RFID Bottle E-Seal on ${activeShp.container_number} & Dispatch to ${activeShp.origin_code}`, "CBIC Self-Sealing", "Record bottle seal photo & calibrated weighbridge slip before gate-out.", curIdx >= 2),
    ],
    [
      mkStatus("FLEET-HS", `8-Digit ITC-HS (${activeShp.hs_code}) & RoDTEP Alignment`, "CBIC ICEGATE / DGFT", activeShp.status !== "ACTION_REQUIRED" || curIdx > 2, `Verify RODTEP = Y and non-SCOMET status on Shipping Bill prior to Let Export Order.`),
      mkManual("f2_leo", `File ICEGATE Shipping Bill & Secure Let Export Order (LEO) at ${activeShp.origin_code}`, "Customs Act Sec. 50", "Confirm CHA checklist FOB value, AD Code, and e-CoO before vessel cut-off.", curIdx >= 3),
    ],
    [
      mkStatus("FLEET-BL", `Clean On Board B/L & SOLAS VGM Verification (${activeShp.vessel_name})`, "UCP 600 Art. 20 & 27", wtDiff <= 0.5, `Carrier loading on ${activeShp.vessel_name} (${activeShp.origin_code} → ${activeShp.dest_code}) with ${Number(activeShp.packages || 1)} packages.`),
      mkManual("f3_form13", `Submit Electronic Port Gate-In (Form 13) at ${activeShp.origin_code}`, "Terminal Gate-In", "Verify carrier EGM matches Shipping Bill container number and gross weight.", curIdx >= 4),
    ],
    [
      { kind: "live_op", id: "f4_route", label: `Monitor Live Sea Corridor Alerts (${activeShp.origin_code} → ${activeShp.dest_code})`, regulation: "Live Maritime Bulletins", status: state.routeIntelResult ? "DONE" : "ACTION", done: Boolean(state.routeIntelResult), detail: activeShp.risk_headline || "Check live Red Sea/Suez/Cape port advisories and demurrage buffer." },
      mkManual("f4_ins", `Verify 110% Marine Cargo Insurance (${fmtMoneyWhole(Number(activeShp.value_usd || 0) * 1.1, "USD")}) + War/SRCC`, "UCP 600 Art. 28", "Policy dated on or before B/L shipment date and transferable to buyer/bank.", curIdx >= 5),
    ],
    [
      mkManual("f5_ics2", `Pre-File Import Customs / EORI & Share Verified PDFs 5 Days Pre-ETA (${activeShp.eta_date})`, "EU UCC / Destination Customs", `Prevents ~${fmtInr(liveDem?.totalInr || 152500)} demurrage & detention at ${activeShp.dest_code}.`, curIdx >= 6),
      mkManual("f5_do", `Surrender Endorsed Original B/L & Collect Delivery Order at ${activeShp.dest_code}`, "Carrier Title Release", "Clear container within terminal free days and return empty container on time.", curIdx >= 6),
    ],
    [
      mkStatus("FLEET-BANK", `Bank LC Presentation & Settlement (${activeShp.lc_number})`, "UCP 600 Art. 14(b)/(c)", activeShp.status === "CLEARED", `Collect ${fmtMoneyWhole(activeShp.value_usd, "USD")} within the 21-day presentation window with zero discrepancy deductions.`),
      mkManual("f6_ebrc", "Claim RoDTEP e-Scrip & Close Shipping Bill in RBI EDPMS / e-BRC", "RBI FEMA / DGFT", "Knock off inward remittance (IRM) within 9 months to keep IEC clean.", activeShp.status === "CLEARED"),
    ],
  ];
  return maps[stageIdx] || maps[1];
}

function renderLocalPlaceDetailHtml(placeCode) {
  const activeShp = getActiveFleetShipment();
  const c = state.report ? deriveCorridor(state.report) : null;
  const isFactory = String(placeCode || "").startsWith("FACTORY:");
  const baseCode = isFactory ? String(placeCode).split(":")[1] || activeShp?.origin_code || "INNSA" : String(placeCode || "INNSA");
  const port = MARITIME_PORTS[baseCode] || MARITIME_PORTS.INNSA;
  const isPortsView = state.route === "/ports" || state.route === "/trade-intel";

  if (isFactory) {
    const road = FACTORY_ROAD_ROUTES[baseCode] || FACTORY_ROAD_ROUTES.INNSA;
    const waypoints = road.waypoints || [];
    const activeStop = waypoints.find((w) => w.id === state.globeDetail.selectedStopId) || waypoints[0];
    const activeIdx = Math.max(0, waypoints.findIndex((w) => w.id === activeStop.id));
    const facLabel = activeShp?.origin_code === baseCode && activeShp?.factory_location ? activeShp.factory_location : port.factoryName || road.corridorTitle;
    const nodeCoords = waypoints.map((wp, i) => {
      const t = waypoints.length > 1 ? i / (waypoints.length - 1) : 0;
      const x = 68 + t * 504;
      const y = 178 - Math.sin(t * Math.PI) * 56 + (i % 2 === 0 ? 10 : -14);
      return { wp, x, y, i };
    });
    const pathD = nodeCoords
      .map((pt, i) => {
        if (i === 0) return `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
        const prev = nodeCoords[i - 1];
        const cx = ((prev.x + pt.x) * 0.5).toFixed(1);
        return `Q ${cx} ${(prev.y - 18).toFixed(1)} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      })
      .join(" ");

    return `
      <div class="flex flex-col h-full p-3.5 sm:p-5 gap-3 text-white">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10 shrink-0">
          <div class="flex flex-wrap items-center gap-2 min-w-0">
            <button type="button" data-zoom-out-earth class="btn-tactile min-h-[44px] sm:min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-brand border border-white/20 text-white text-xs font-semibold shrink-0">
              &larr; Earth View
            </button>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 font-mono text-[10px] font-bold">ROAD CORRIDOR</span>
                <span class="font-mono text-[11px] text-slate-300 tabular-nums">${road.totalKm} km &middot; ${escapeHtml(road.driveHours)}</span>
              </div>
              <h3 class="font-display font-bold text-sm sm:text-base text-white truncate mt-0.5">
                ${escapeHtml(facLabel)} &rarr; ${escapeHtml(port.name)} (${escapeHtml(port.code)})
              </h3>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-open-local-place="${escapeHtml(port.code)}" class="btn-tactile min-h-[44px] sm:min-h-[34px] px-3 rounded-lg bg-sky-500/20 hover:bg-brand border border-sky-400/45 text-sky-100 text-xs font-semibold">
              Inspect ${escapeHtml(port.code)} Port
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-3.5 flex-1 min-h-0">
          <div class="lg:col-span-7 flex flex-col gap-2.5 min-w-0">
            <div class="local-blueprint-grid relative rounded-xl border border-white/10 bg-slate-950/70 p-2.5 flex-1 min-h-[190px] flex flex-col justify-between overflow-hidden">
              <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                <span class="truncate">${escapeHtml(road.highwaySummary)}</span>
                <span class="text-emerald-300 shrink-0">Click stop below to inspect</span>
              </div>
              <svg viewBox="0 0 640 270" class="w-full h-[185px] sm:h-[225px]" role="img" aria-label="Detailed factory to port highway blueprint from ${escapeHtml(facLabel)} to ${escapeHtml(port.name)}">
                <!-- Coastal sea shelf on port edge -->
                <path d="M 525 0 C 500 80 515 170 495 270 L 640 270 L 640 0 Z" fill="rgba(14, 165, 233, 0.14)" stroke="rgba(56, 189, 248, 0.35)" stroke-width="1.2" />
                <text x="585" y="252" fill="rgba(125, 211, 252, 0.65)" font-size="10" font-family="monospace" text-anchor="middle">${baseCode === "INMAA" ? "BAY OF BENGAL" : "ARABIAN SEA"}</text>
                <!-- Subtle terrain contours -->
                <path d="M 0 225 Q 190 190 360 218 T 510 210" fill="none" stroke="rgba(52, 211, 153, 0.12)" stroke-width="1" />
                <path d="M 0 92 Q 160 66 320 98 T 505 84" fill="none" stroke="rgba(52, 211, 153, 0.1)" stroke-width="1" />
                <!-- Highway Road Casing + Animated Flow Line -->
                <path d="${pathD}" fill="none" stroke="rgba(15, 23, 42, 0.95)" stroke-width="12" stroke-linecap="round" />
                <path d="${pathD}" fill="none" stroke="rgba(52, 211, 153, 0.35)" stroke-width="7" stroke-linecap="round" />
                <path d="${pathD}" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" class="local-route-flow" />

                <!-- Illustrated Factory Silhouette at Start -->
                <g transform="translate(${(nodeCoords[0].x - 24).toFixed(1)}, ${(nodeCoords[0].y - 54).toFixed(1)})">
                  <rect x="0" y="16" width="44" height="20" rx="2" fill="#065f46" stroke="#34d399" stroke-width="1.2" />
                  <polygon points="0,16 11,6 11,16 22,6 22,16 33,6 33,16" fill="#10b981" opacity="0.85" />
                  <rect x="35" y="2" width="6" height="14" fill="#6ee7b7" />
                  <text x="22" y="-4" fill="#a7f3d0" font-size="9.5" font-family="monospace" font-weight="700" text-anchor="middle">FACTORY</text>
                </g>

                <!-- Illustrated Port Gantry Crane & Berth at End -->
                <g transform="translate(${(nodeCoords[nodeCoords.length - 1].x - 22).toFixed(1)}, ${(nodeCoords[nodeCoords.length - 1].y - 56).toFixed(1)})">
                  <rect x="4" y="26" width="40" height="10" rx="2" fill="#0369a1" stroke="#38bdf8" stroke-width="1.2" />
                  <path d="M 14 26 L 14 6 L 44 6 M 14 14 L 30 6 M 24 26 L 24 6" fill="none" stroke="#7dd3fc" stroke-width="1.5" />
                  <text x="24" y="-3" fill="#bae6fd" font-size="9.5" font-family="monospace" font-weight="700" text-anchor="middle">${escapeHtml(port.code)} PORT</text>
                </g>

                <!-- Waypoint Nodes along Expressway -->
                ${nodeCoords
                  .map(({ wp, x, y, i }) => {
                    const isSel = wp.id === activeStop.id;
                    const fill = wp.kind === "port" ? "#38bdf8" : wp.kind === "customs" ? "#f59e0b" : "#34d399";
                    return `
                      <g>
                        ${isSel ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14" fill="${fill}" opacity="0.22" />` : ""}
                        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isSel ? 8 : 5.5}" fill="${fill}" stroke="#ffffff" stroke-width="${isSel ? 2.2 : 1.3}" />
                        <text x="${x.toFixed(1)}" y="${(y + 23).toFixed(1)}" fill="${isSel ? "#ffffff" : "#94a3b8"}" font-size="10" font-family="monospace" font-weight="${isSel ? "700" : "500"}" text-anchor="middle">${wp.km} km</text>
                        <text x="${x.toFixed(1)}" y="${(y + 36).toFixed(1)}" fill="${isSel ? "#a7f3d0" : "#cbd5e1"}" font-size="9.5" font-family="sans-serif" text-anchor="middle">${escapeHtml(wp.name.split(" ")[0])}</text>
                        <text x="${x.toFixed(1)}" y="${(y - 13).toFixed(1)}" fill="#94a3b8" font-size="9" font-family="monospace" text-anchor="middle">${i + 1}</text>
                      </g>`;
                  })
                  .join("")}
              </svg>
            </div>

            <!-- Interactive Road Stop Selector Buttons (Keyboard & Touch Accessible) -->
            <div class="flex flex-wrap gap-1.5" role="group" aria-label="Select road corridor stop">
              ${waypoints
                .map(
                  (wp, idx) => `
                <button type="button" data-local-stop="${escapeHtml(wp.id)}" aria-pressed="${wp.id === activeStop.id}" class="local-stop-chip btn-tactile min-h-[44px] sm:min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium">
                  <span class="font-mono text-emerald-300 mr-1">${idx + 1}.</span>${escapeHtml(wp.name.replace(/\s*[-/].*$/, "").split(" ").slice(0, 2).join(" "))}
                </button>`
                )
                .join("")}
            </div>
          </div>

          <!-- Focused Stop Intelligence Card -->
          <div class="lg:col-span-5 rounded-xl border border-white/12 bg-slate-950/85 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
            <div class="space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-mono text-[10px] font-bold">STOP ${activeIdx + 1} OF ${waypoints.length}</span>
                <span class="font-mono text-[11px] text-sky-300 tabular-nums">${activeStop.km} km &middot; ${escapeHtml(activeStop.eta)}</span>
              </div>
              <div>
                <h4 class="font-display font-bold text-sm text-white">${escapeHtml(activeStop.name)}</h4>
                <p class="text-[11px] text-slate-400">${escapeHtml(activeStop.subtitle)}</p>
              </div>
              <div class="space-y-2 text-xs">
                <div class="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30">
                  <span class="font-mono text-[10px] font-bold text-amber-300 block">POTENTIAL BOTTLENECK</span>
                  <p class="text-slate-200 mt-0.5 leading-snug">${escapeHtml(activeStop.risk)}</p>
                </div>
                <div class="p-2.5 rounded-lg bg-white/5 border border-white/10">
                  <span class="font-mono text-[10px] font-bold text-sky-300 block">REQUIRED DOCUMENTS</span>
                  <p class="text-slate-200 mt-0.5 leading-snug">${escapeHtml(activeStop.doc)}</p>
                </div>
                <div class="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30">
                  <span class="font-mono text-[10px] font-bold text-emerald-300 block">WHERE TO SAVE COST</span>
                  <p class="text-emerald-100 mt-0.5 leading-snug">${escapeHtml(activeStop.saving)}</p>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" data-ask-ai="${escapeHtml(`Give me practical tips for ${activeStop.name} along the ${road.corridorTitle} road corridor (${road.highwaySummary}) for ${activeShp?.cargo_title || c?.cargoType || "export cargo"}.`)}" class="btn-tactile flex-1 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
                Ask AI About Stop
              </button>
              ${
                !isPortsView
                  ? `<button type="button" data-theater-mode="container" data-container-preset="vgm" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold">3D Container</button>`
                  : ""
              }
            </div>
          </div>
        </div>
      </div>`;
  }

  // Port Terminal or Chokepoint Local Tactical Blueprint
  const intel = PORT_LOCAL_INTEL[baseCode] || PORT_LOCAL_INTEL.INNSA;
  const zones = intel.zones || [];
  const activeZone = zones.find((z) => z.id === state.globeDetail.selectedStopId) || zones[0];
  const hasFactoryRoad = Boolean(FACTORY_ROAD_ROUTES[baseCode]);
  const isChoke = intel.type === "chokepoint";
  const riskBadgeCls =
    intel.riskLevel === "HIGH"
      ? "bg-red-500/20 border-red-400/50 text-red-200"
      : intel.riskLevel === "LOW"
      ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-200"
      : "bg-amber-500/20 border-amber-400/45 text-amber-200";

  const blueprintSvg = isChoke
    ? `<svg viewBox="0 0 640 270" class="w-full h-[180px] sm:h-[220px]" role="img" aria-label="Tactical maritime corridor blueprint for ${escapeHtml(port.name)}">
        <rect x="0" y="0" width="640" height="270" fill="rgba(7, 27, 52, 0.55)" />
        <!-- Strait coastlines -->
        <path d="M 0 0 L 265 0 C 285 70 250 135 280 200 L 230 270 L 0 270 Z" fill="#0d2340" stroke="#38bdf8" stroke-width="1.2" opacity="0.88" />
        <path d="M 410 0 L 640 0 L 640 270 L 430 270 C 395 190 430 115 395 55 Z" fill="#0d2340" stroke="#38bdf8" stroke-width="1.2" opacity="0.88" />
        <!-- Primary Convoy Channel -->
        <path d="M 335 268 C 345 195 322 130 342 0" fill="none" stroke="#38bdf8" stroke-width="3.5" class="local-route-flow" />
        <path d="M 360 268 C 370 195 348 130 366 0" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4 6" opacity="0.8" />
        <!-- Chokepoint Advisory Zone -->
        <ellipse cx="342" cy="145" rx="68" ry="44" fill="rgba(245, 158, 11, 0.14)" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="5 4" />
        <text x="342" y="142" fill="#fde68a" font-size="11" font-family="monospace" font-weight="700" text-anchor="middle">${escapeHtml(port.code)} ZONE</text>
        <text x="342" y="158" fill="#cbd5e1" font-size="9.5" font-family="monospace" text-anchor="middle">${escapeHtml(intel.berthWait)}</text>
        <text x="115" y="135" fill="#7dd3fc" font-size="10" font-family="monospace" text-anchor="middle">${baseCode === "SUEZ" ? "AFRICA / EGYPT" : "CAPE PENINSULA"}</text>
        <text x="530" y="135" fill="#7dd3fc" font-size="10" font-family="monospace" text-anchor="middle">${baseCode === "SUEZ" ? "ARABIAN PENINSULA" : "SOUTHERN OCEAN"}</text>
      </svg>`
    : `<svg viewBox="0 0 640 270" class="w-full h-[180px] sm:h-[220px]" role="img" aria-label="Detailed terminal blueprint for ${escapeHtml(port.name)}">
        <!-- Deep-Water Approach Sea Basin -->
        <rect x="0" y="0" width="275" height="270" fill="rgba(2, 132, 199, 0.16)" />
        <path d="M 35 260 C 100 205 140 165 215 115" fill="none" stroke="#38bdf8" stroke-width="2.5" class="local-route-flow" />
        <text x="72" y="246" fill="#7dd3fc" font-size="9.5" font-family="monospace">SEA APPROACH</text>
        <!-- Concrete Breakwater -->
        <path d="M 165 20 L 210 20 L 210 62" fill="none" stroke="#64748b" stroke-width="5" stroke-linecap="round" />
        <!-- Berth & Quay Wall Zone -->
        <rect x="235" y="24" width="110" height="222" rx="6" fill="${activeZone.id === "berth" ? "rgba(0, 102, 229, 0.34)" : "rgba(15, 23, 42, 0.85)"}" stroke="${activeZone.id === "berth" ? "#38bdf8" : "rgba(56, 189, 248, 0.45)"}" stroke-width="1.6" />
        <text x="290" y="45" fill="#bae6fd" font-size="10" font-family="monospace" font-weight="700" text-anchor="middle">QUAY BERTHS</text>
        ${(intel.terminals || []).slice(0, 3).map((t, i) => `
          <rect x="247" y="${62 + i * 56}" width="86" height="40" rx="4" fill="rgba(56, 189, 248, 0.14)" stroke="rgba(125, 211, 252, 0.45)" stroke-width="1" />
          <text x="290" y="${86 + i * 56}" fill="#e0f2fe" font-size="9.5" font-family="monospace" text-anchor="middle">${escapeHtml(t.length <= 12 ? t : t.replace(/\s*\([^)]*\)$/, "").slice(0, 12))}</text>`).join("")}
        <!-- Docked Container Vessel -->
        <rect x="210" y="88" width="19" height="72" rx="5" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.4" />
        <!-- Container Stacking Yard & VGM Weighbridge -->
        <rect x="362" y="24" width="138" height="122" rx="6" fill="${activeZone.id === "yard" ? "rgba(0, 102, 229, 0.32)" : "rgba(15, 23, 42, 0.82)"}" stroke="${activeZone.id === "yard" ? "#38bdf8" : "rgba(148, 163, 184, 0.3)"}" stroke-width="1.5" />
        <text x="431" y="45" fill="#e2e8f0" font-size="10" font-family="monospace" font-weight="700" text-anchor="middle">CONTAINER / VGM YARD</text>
        ${[0, 1, 2, 3].map((r) => `<rect x="376" y="${58 + r * 20}" width="110" height="11" rx="2" fill="rgba(56, 189, 248, 0.22)" />`).join("")}
        <!-- Customs Examination Gate -->
        <rect x="362" y="160" width="138" height="86" rx="6" fill="${activeZone.id === "customs" ? "rgba(245, 158, 11, 0.28)" : "rgba(15, 23, 42, 0.82)"}" stroke="${activeZone.id === "customs" ? "#fbbf24" : "rgba(245, 158, 11, 0.4)"}" stroke-width="1.5" />
        <text x="431" y="185" fill="#fde68a" font-size="10" font-family="monospace" font-weight="700" text-anchor="middle">CUSTOMS GATE</text>
        <text x="431" y="206" fill="#cbd5e1" font-size="9" font-family="monospace" text-anchor="middle">${escapeHtml(intel.authority.slice(0, 20))}</text>
        <!-- Inland Highway / Rail Connector -->
        <rect x="516" y="24" width="108" height="222" rx="6" fill="${activeZone.id === "road" ? "rgba(16, 185, 129, 0.28)" : "rgba(15, 23, 42, 0.82)"}" stroke="${activeZone.id === "road" ? "#34d399" : "rgba(52, 211, 153, 0.4)"}" stroke-width="1.5" />
        <text x="570" y="54" fill="#a7f3d0" font-size="9.5" font-family="monospace" font-weight="700" text-anchor="middle">ROAD &amp; RAIL</text>
        <path d="M 500 202 L 570 202 L 570 76" fill="none" stroke="#34d399" stroke-width="2.5" class="local-route-flow" />
        <text x="570" y="232" fill="#cbd5e1" font-size="9" font-family="monospace" text-anchor="middle">${hasFactoryRoad ? "FACTORY LINK" : "INLAND RAIL"}</text>
      </svg>`;

  return `
    <div class="flex flex-col h-full p-3.5 sm:p-5 gap-3 text-white">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10 shrink-0">
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <button type="button" data-zoom-out-earth class="btn-tactile min-h-[44px] sm:min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-brand border border-white/20 text-white text-xs font-semibold shrink-0">
            &larr; Earth View
          </button>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/45 text-sky-200 font-mono text-[10px] font-bold">${escapeHtml(port.code)}</span>
              <span class="px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${riskBadgeCls}">${escapeHtml(intel.riskLevel)} RISK</span>
              <span class="text-[11px] text-slate-300 hidden sm:inline">${escapeHtml(intel.country)}</span>
            </div>
            <h3 class="font-display font-bold text-sm sm:text-base text-white truncate mt-0.5">${escapeHtml(port.name)} &mdash; Local Terminal View</h3>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          ${
            hasFactoryRoad
              ? `<button type="button" data-open-local-place="FACTORY:${escapeHtml(port.code)}" class="btn-tactile min-h-[44px] sm:min-h-[34px] px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-600 border border-emerald-400/45 text-emerald-100 text-xs font-semibold">View Factory Road Route</button>`
              : ""
          }
          ${
            isChoke
              ? `<button type="button" data-local-toggle-reroute="${baseCode === "SUEZ" ? "reroute" : "primary"}" class="btn-tactile min-h-[44px] sm:min-h-[34px] px-3 rounded-lg bg-amber-500/20 hover:bg-amber-600 border border-amber-400/50 text-amber-100 text-xs font-semibold">${baseCode === "SUEZ" ? "Switch to Cape Reroute (+12d)" : "Switch to Primary Suez Lane"}</button>`
              : ""
          }
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-3.5 flex-1 min-h-0">
        <div class="lg:col-span-7 flex flex-col gap-2.5 min-w-0">
          <div class="local-blueprint-grid relative rounded-xl border border-white/10 bg-slate-950/70 p-2.5 flex-1 min-h-[185px] flex flex-col justify-between overflow-hidden">
            <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
              <span class="truncate">${escapeHtml(intel.connector)}</span>
              <span class="text-sky-300 shrink-0">${escapeHtml(intel.authority)}</span>
            </div>
            ${blueprintSvg}
          </div>

          <div class="flex flex-wrap gap-1.5" role="group" aria-label="Select port zone">
            ${zones
              .map(
                (z) => `
              <button type="button" data-local-stop="${escapeHtml(z.id)}" aria-pressed="${z.id === activeZone.id}" class="local-stop-chip is-port-zone btn-tactile min-h-[44px] sm:min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium">
                ${escapeHtml(z.name.split(" (")[0])}
              </button>`
              )
              .join("")}
          </div>
        </div>

        <div class="lg:col-span-5 rounded-xl border border-white/12 bg-slate-950/85 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div class="space-y-2.5">
            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="p-2 rounded-lg bg-white/5 border border-white/10">
                <span class="text-[10px] text-slate-400 block">${isChoke ? "Convoy / Wait" : "Berth Wait"}</span>
                <span class="font-mono text-xs font-bold text-white tabular-nums">${escapeHtml(intel.berthWait)}</span>
              </div>
              <div class="p-2 rounded-lg bg-white/5 border border-white/10">
                <span class="text-[10px] text-slate-400 block">${isChoke ? "ETA Delta" : "Avg Dwell"}</span>
                <span class="font-mono text-xs font-bold text-sky-300 tabular-nums">${escapeHtml(intel.dwellDays)}</span>
              </div>
              <div class="p-2 rounded-lg bg-white/5 border border-white/10">
                <span class="text-[10px] text-slate-400 block">${isChoke ? "Coverage" : "Free Days"}</span>
                <span class="font-mono text-xs font-bold text-emerald-300 tabular-nums">${escapeHtml(intel.freeDays)}</span>
              </div>
            </div>

            <div class="p-2.5 rounded-lg bg-sky-500/10 border border-sky-400/30 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-display font-bold text-white">${escapeHtml(activeZone.name)}</span>
              </div>
              <span class="font-mono text-[10px] text-sky-300 block mt-0.5">${escapeHtml(activeZone.metric)}</span>
              <p class="text-slate-200 mt-1 leading-snug">${escapeHtml(activeZone.detail)}</p>
            </div>

            <div class="p-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30 text-xs">
              <span class="font-mono text-[10px] font-bold text-amber-300 block">LOCAL RISK &amp; COST SAVING</span>
              <p class="text-slate-200 mt-0.5 leading-snug">${escapeHtml(intel.bottleneck)} <span class="text-emerald-300">${escapeHtml(intel.savingTip)}</span></p>
            </div>
          </div>

          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" data-ask-ai="${escapeHtml(`What are the latest terminal congestion, customs, and demurrage-saving tips at ${port.name} (${port.code}) for our shipment?`)}" class="btn-tactile flex-1 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
              Ask AI About ${escapeHtml(port.code)}
            </button>
            ${
              !isPortsView
                ? `<button type="button" data-theater-mode="container" data-container-preset="vgm" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold">3D Container</button>`
                : ""
            }
          </div>
        </div>
      </div>
    </div>`;
}

function syncLocalPlaceDetailOverlay(open, placeCode = null, { selectedStopId = null } = {}) {
  const root = document.getElementById("view-root");
  if (!root) return;
  const overlay = root.querySelector("#tracker-local-detail, #ports-local-detail");
  if (!overlay) return;

  if (!open || !placeCode) {
    state.globeDetail = { open: false, placeCode: null, selectedStopId: null };
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    if (threeScenesModule) threeScenesModule.controlActiveMaritimeGlobe("set-detail-open", false);
    return;
  }

  const samePlace = state.globeDetail.placeCode === placeCode;
  if (samePlace && state.globeDetail.open && !selectedStopId && overlay.classList.contains("is-open")) {
    return;
  }
  state.globeDetail = {
    open: true,
    placeCode,
    selectedStopId: selectedStopId || (samePlace ? state.globeDetail.selectedStopId : null),
  };
  overlay.innerHTML = renderLocalPlaceDetailHtml(placeCode);
  overlay.classList.add("is-open");
  overlay.setAttribute("aria-hidden", "false");
  bindSharedActionHandlers(overlay);
  if (threeScenesModule) threeScenesModule.controlActiveMaritimeGlobe("set-detail-open", true);
}

function renderTrackerTheaterViewportHtml(activeShp, activeStage, stageIdx, insights, c, plGrossKg, blGrossKg, weightDeltaKg) {
  const theaterMode = state.trackerTheaterMode === "container" ? "container" : "globe";
  if (theaterMode === "globe") {
    const activeOriginCode = activeShp?.origin_code || c.originCode || "INNSA";
    const defaultLocalCode = stageIdx <= 1 ? `FACTORY:${activeOriginCode}` : stageIdx <= 3 ? activeOriginCode : stageIdx === 4 ? (state.globeRouteMode === "reroute" ? "CAPE" : "SUEZ") : (activeShp?.dest_code || c.destCode || "NLRTM");
    return `
      <div id="tracker-globe-canvas" tabindex="0" role="region" aria-label="Interactive 3D orbital maritime fleet and corridor globe. Drag, scroll to zoom into local map, or use arrow keys to rotate." class="w-full h-full"></div>
      <div class="pointer-events-none absolute top-3 left-2.5 sm:left-3 flex flex-wrap items-center gap-1.5 max-w-[96px] sm:max-w-[58%]">
        <span id="tracker-hud-stage" class="px-1.5 sm:px-2.5 py-1 rounded-full bg-slate-950/90 border border-sky-400/40 text-[10px] sm:text-[11px] font-mono font-semibold text-white truncate max-w-full">
          ${activeStage.stageNum}. ${escapeHtml(FLEET_STAGE_SHORT[stageIdx])}
        </span>
        <span id="tracker-hud-ready" class="hidden sm:inline-flex px-2.5 py-1 rounded-full bg-slate-950/90 border ${
          insights.readinessPct >= 85 ? "border-emerald-400/50 text-emerald-300" : "border-amber-400/50 text-amber-200"
        } text-[11px] font-mono font-semibold">
          ${insights.readinessPct}% Ready
        </span>
      </div>
      <div class="absolute top-2.5 right-2.5 flex items-center gap-1">
        <button type="button" data-open-local-place="${escapeHtml(defaultLocalCode)}" id="tracker-local-map-btn" aria-label="Zoom into detailed local road and terminal map" class="hidden sm:inline-flex btn-tactile min-h-[36px] px-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-600 border border-emerald-400/45 text-emerald-100 font-mono text-[11px] font-semibold items-center">Local Map</button>
        <button type="button" data-globe-ctrl="toggle-pause" aria-pressed="false" aria-label="Pause or resume rotation" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Pause</button>
        <button type="button" data-globe-ctrl="zoom-in" aria-label="Zoom in" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">+</button>
        <button type="button" data-globe-ctrl="zoom-out" aria-label="Zoom out" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">&minus;</button>
        <button type="button" data-globe-ctrl="reset" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2.5 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Reset</button>
      </div>
      <div class="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div class="flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-950/85 border border-white/10">
          <span class="inline-flex items-center gap-1.5 text-emerald-300"><span class="w-2.5 h-0.5 rounded bg-emerald-400"></span>Factory Road</span>
          <span class="inline-flex items-center gap-1.5 text-sky-200"><span class="w-2.5 h-0.5 rounded bg-sky-400"></span>Sea Lane</span>
          <span class="inline-flex items-center gap-1.5 text-amber-200"><span class="w-2.5 h-0.5 rounded bg-amber-400"></span>Cape Reroute</span>
        </div>
        <span class="hidden sm:inline-block px-3 py-1.5 rounded-lg bg-slate-950/85 border border-white/10 text-slate-300 font-mono text-[10px]">
          Scroll in or click Factory / Port pin for Local Tactical Map
        </span>
      </div>
      <div id="tracker-local-detail" class="local-map-overlay" aria-hidden="true"></div>`;
  }
  return `
    <div id="tracker-container-canvas" tabindex="0" role="region" aria-label="Interactive 3D holographic CAD 40-foot ISO container twin with laser SOLAS VGM scanner. Drag or use arrow keys to orbit." class="w-full h-full"></div>
    <div class="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-1.5 max-w-[126px] sm:max-w-[58%]">
      <span id="tracker-hud-container" class="px-2.5 py-1 rounded-full bg-slate-950/90 border border-sky-400/40 text-[11px] font-mono font-semibold text-white truncate max-w-full">
        ${escapeHtml(activeShp?.container_number || "MSKU 904821 4")}
      </span>
      <span id="tracker-hud-vgm" class="hidden sm:inline-flex px-2.5 py-1 rounded-full bg-slate-950/90 border ${
        weightDeltaKg > 0.5 ? "border-red-400/60 text-red-200" : "border-emerald-400/60 text-emerald-200"
      } text-[11px] font-mono font-semibold">
        ${weightDeltaKg > 0.5 ? `SOLAS VGM Δ ${weightDeltaKg.toFixed(0)} kg` : "SOLAS VGM Verified"}
      </span>
    </div>
    <div class="absolute top-2.5 right-2.5 flex items-center gap-1">
      <button type="button" data-container-ctrl="toggle-pause" aria-pressed="false" aria-label="Pause or resume rotation" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Pause</button>
      <button type="button" data-container-ctrl="zoom-in" aria-label="Zoom in" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">+</button>
      <button type="button" data-container-ctrl="zoom-out" aria-label="Zoom out" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">&minus;</button>
      <button type="button" data-container-ctrl="reset" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2.5 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Reset</button>
    </div>
    <div class="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="3D Container CAD inspection mode" class="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-950/90 border border-white/15">
        ${[
          ["xray", "Laser X-Ray"],
          ["vgm", "VGM Thermal"],
          ["solid", "RFID Seal"],
        ]
          .map(
            ([modeKey, modeLbl]) => `
          <button type="button" data-container-mode="${modeKey}" aria-pressed="${state.containerViewMode === modeKey}" class="three-mode-tab btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-md text-xs font-semibold">${modeLbl}</button>`
          )
          .join("")}
      </div>
      <div class="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950/85 border border-white/10 font-mono text-[11px]">
        <span class="text-slate-300">PL: <strong id="tracker-hud-pl" class="text-white">${plGrossKg.toLocaleString("en-US")} kg</strong></span>
        <span class="text-slate-500">|</span>
        <span class="text-slate-300">B/L: <strong id="tracker-hud-bl" class="text-white">${blGrossKg.toLocaleString("en-US")} kg</strong></span>
      </div>
    </div>`;
}

function renderTrackerInspectorInnerHtml(activeStage, stageIdx, insights, activeShp, isLinkedSample, activeRole, activeCor, liveDem) {
  const guidance = activeStage.roleGuidance[activeRole] || activeStage.roleGuidance.seller;
  const activeTab = state.trackerInspectorTab || "steps";
  const stepItems = isLinkedSample ? activeStage.subSteps : buildNonSampleStageSteps(stageIdx, activeShp, liveDem);
  const stepsDone = stepItems.filter((s) => s.status === "PASS" || s.status === "DONE").length;
  const stageAiPrompt = `I am the ${ROLE_LABELS[activeRole] || "Exporter"} on ${activeShp?.shipment_code || activeCor.origin} (${activeCor.origin} to ${activeCor.dest}) at Stage ${activeStage.stageNum}: ${activeStage.title}. What problems could hit next, how ready are we (${insights.readinessPct}%), and where can we save cost?`;

  return `
    <div class="p-5 sm:p-6 border-b border-hairline space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-brand-soft text-brand">
              Stage ${activeStage.stageNum} of 7
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
              insights.readinessPct >= 90 ? "bg-emerald-100 text-emerald-800" : insights.readinessPct >= 65 ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"
            }">
              ${insights.readinessPct}% Ready
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-800">
              Save up to ${fmtMoneyWhole(insights.legSavingsTotal, "USD")}
            </span>
          </div>
          <h2 class="font-display font-bold text-lg sm:text-xl text-ocean-navy">
            ${escapeHtml(activeStage.title)}
          </h2>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-theater-stage="${Math.max(0, stageIdx - 1)}" ${stageIdx === 0 ? "disabled" : ""} aria-label="Previous stage" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] px-2.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">&larr;</button>
          <button type="button" data-theater-stage="${Math.min(6, stageIdx + 1)}" ${stageIdx === 6 ? "disabled" : ""} aria-label="Next stage" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] px-2.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">&rarr;</button>
        </div>
      </div>

      <div class="space-y-1">
        <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full ${insights.readinessPct >= 90 ? "bg-emerald-600" : insights.readinessPct >= 65 ? "bg-brand" : "bg-amber-500"}" style="width: ${insights.readinessPct}%"></div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>From ${escapeHtml(insights.factoryLoc)} &rarr; ${escapeHtml(activeCor.origin)} &rarr; ${escapeHtml(activeCor.dest)}</span>
          <span>Next handoff: <strong class="text-ocean-navy">${escapeHtml(guidance.handoffTo)}</strong></span>
        </div>
      </div>
    </div>

    <div role="tablist" aria-label="Stage detail sections" class="border-b border-hairline bg-white px-4 tab-scroller">
      ${[
        ["steps", `Steps & Readiness (${stepsDone}/${stepItems.length})`],
        ["risks", `Problems Ahead (${insights.risks.length})`],
        ["savings", `Where to Save Cost`],
        ["regulations", `Regulations & ${ROLE_LABELS[activeRole]?.split(" ")[0] || "Role"}`],
      ]
        .map(
          ([key, lbl]) => `
        <button type="button" role="tab" id="tab-leg-${key}" aria-controls="tabpanel-leg" aria-selected="${activeTab === key}" tabindex="${activeTab === key ? "0" : "-1"}" data-inspector-tab="${key}" class="tab-item">${escapeHtml(lbl)}</button>`
        )
        .join("")}
    </div>

    <div id="tabpanel-leg" role="tabpanel" aria-labelledby="tab-leg-${escapeHtml(activeTab)}" class="p-5 sm:p-6">
      ${
        activeTab === "risks"
          ? `<div class="space-y-3">
              ${insights.risks
                .map((r) => {
                  const sevCls =
                    r.sev === "CRITICAL" ? "bg-red-100 text-red-800" : r.sev === "HIGH" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700";
                  let btnHtml = "";
                  if (r.actionType === "fix") {
                    btnHtml = `<button type="button" data-fix-inline="${escapeHtml(r.actionVal)}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">${escapeHtml(r.actionLabel)}</button>`;
                  } else if (r.actionType === "theater-container") {
                    btnHtml = `<button type="button" data-theater-mode="container" data-container-preset="${escapeHtml(r.actionVal || "vgm")}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold">${escapeHtml(r.actionLabel)}</button>`;
                  } else if (r.actionType === "route") {
                    btnHtml = `<a href="${escapeHtml(r.actionVal)}" data-nav="${escapeHtml(r.actionVal)}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold inline-flex items-center">${escapeHtml(r.actionLabel)}</a>`;
                  } else if (r.actionType === "wb-tab") {
                    btnHtml = `<button type="button" data-jump-wb-tab="${escapeHtml(r.actionVal)}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold">${escapeHtml(r.actionLabel)}</button>`;
                  } else if (r.actionType === "pdf") {
                    btnHtml = `<button type="button" data-download-pdf class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">${escapeHtml(r.actionLabel)}</button>`;
                  } else {
                    btnHtml = `<button type="button" data-ask-ai="${escapeHtml(r.actionVal)}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-ocean-navy hover:text-white text-ocean-navy text-xs font-semibold">${escapeHtml(r.actionLabel)}</button>`;
                  }
                  return `
                    <article class="p-4 rounded-xl border ${r.sev === "CRITICAL" ? "border-red-200 bg-red-50/40" : "border-hairline bg-mist/60"} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="space-y-1 min-w-0">
                        <div class="flex items-center gap-2">
                          <span class="px-2 py-0.5 rounded font-mono text-[10px] font-bold ${sevCls}">${escapeHtml(r.sev)}</span>
                          <h3 class="font-display font-bold text-sm text-ocean-navy">${escapeHtml(r.title)}</h3>
                        </div>
                        <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(r.detail)}</p>
                      </div>
                      ${btnHtml}
                    </article>`;
                })
                .join("")}
              <div class="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                <strong>${escapeHtml(ROLE_LABELS[activeRole] || "Exporter")} Watchout:</strong> ${escapeHtml(guidance.complianceTrap)}
              </div>
            </div>`
          : activeTab === "savings"
          ? `<div class="space-y-3">
              ${insights.savings
                .map(
                  (sv) => `
                <div class="p-4 rounded-xl border border-emerald-200/80 bg-emerald-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="space-y-1 min-w-0">
                    <h3 class="font-display font-bold text-sm text-ocean-navy">${escapeHtml(sv.title)}</h3>
                    <p class="text-xs text-slate-600">${escapeHtml(sv.note)}</p>
                  </div>
                  <div class="text-left sm:text-right shrink-0">
                    <span class="font-mono font-bold text-base text-emerald-800 tabular-nums block">${fmtMoneyWhole(sv.amountUsd, "USD")}</span>
                    <span class="font-mono text-[11px] text-emerald-700 tabular-nums">~${fmtInr(sv.amountUsd * FX_INR_PER_USD)}</span>
                  </div>
                </div>`
                )
                .join("")}
              <div class="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="text-slate-600">Want to compare FOB vs. CIF freight or 8-digit HS tariffs?</span>
                <a href="/savings" data-nav="/savings" class="font-semibold text-brand hover:underline">Open Full Cost &amp; Insurance Explorer &rarr;</a>
              </div>
            </div>`
          : activeTab === "regulations"
          ? `<div class="space-y-4 text-xs">
              <div class="p-4 rounded-xl bg-brand-soft/60 border border-brand-border space-y-1.5">
                <span class="font-display font-bold text-sm text-ocean-navy block">${escapeHtml(ROLE_LABELS[activeRole] || "Exporter")} — Required Action Here</span>
                <p class="text-slate-700 leading-relaxed">${escapeHtml(guidance.ownerTask)}</p>
              </div>
              <div class="space-y-2">
                <span class="font-semibold text-ocean-navy block">Governing Statutes &amp; Rules Enforced</span>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${activeStage.regulations
                    .map(
                      (reg) => `
                    <div class="p-3 rounded-lg bg-mist border border-hairline">
                      <span class="font-mono font-bold text-ocean-navy block">${escapeHtml(reg.code)}</span>
                      <span class="text-slate-600">${escapeHtml(reg.label)}</span>
                    </div>`
                    )
                    .join("")}
                </div>
              </div>
            </div>`
          : `<ul class="space-y-2">
              ${stepItems
                .map((sub) => {
                  if (sub.kind === "rule") {
                    const pillCls =
                      sub.status === "PASS"
                        ? "bg-emerald-100 text-emerald-800"
                        : sub.status === "BLOCKER"
                        ? "bg-red-100 text-red-800"
                        : "bg-slate-100 text-slate-600";
                    return `
                      <li class="p-3 rounded-xl bg-white border ${sub.status === "BLOCKER" ? "border-red-200 bg-red-50/30" : "border-hairline"} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                        <div class="min-w-0 space-y-0.5">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="px-2 py-0.5 rounded font-mono text-[10px] font-bold ${pillCls}">${escapeHtml(sub.status)}</span>
                            <span class="font-semibold text-ocean-navy">${escapeHtml(sub.label)}</span>
                          </div>
                          <p class="text-slate-600">${escapeHtml(sub.detail)}</p>
                        </div>
                        ${
                          sub.fixId && isLinkedSample
                            ? `<button type="button" data-fix-inline="${escapeHtml(sub.fixId)}" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Fix Inline</button>`
                            : `<span class="font-mono text-[11px] text-slate-500 shrink-0">${escapeHtml(sub.regulation)}</span>`
                        }
                      </li>`;
                  }
                  if (sub.kind === "live_op") {
                    return `
                      <li class="p-3 rounded-xl bg-white border border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                        <div class="min-w-0 space-y-0.5">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="px-2 py-0.5 rounded font-mono text-[10px] font-bold ${sub.done ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}">${sub.done ? "CHECKED" : "ACTION"}</span>
                            <span class="font-semibold text-ocean-navy">${escapeHtml(sub.label)}</span>
                          </div>
                          <p class="text-slate-600">${escapeHtml(sub.detail)}</p>
                        </div>
                        <a href="/ports" data-nav="/ports" class="btn-tactile shrink-0 min-h-[44px] sm:min-h-[38px] px-3 rounded-lg border border-hairline bg-mist hover:border-brand text-ocean-navy text-xs font-semibold inline-flex items-center">Run Live Check</a>
                      </li>`;
                  }
                  return `
                    <li class="p-3 rounded-xl bg-white border border-hairline text-xs">
                      <label class="flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          data-manual-step="${escapeHtml(sub.id)}"
                          data-manual-default="${sub.defaultChecked ? "1" : "0"}"
                          ${sub.done ? "checked" : ""}
                          class="mt-0.5 w-4 h-4 accent-blue-600 shrink-0"
                        />
                        <div class="min-w-0 flex-1 space-y-0.5">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <span class="font-semibold ${sub.done ? "text-slate-400 line-through" : "text-ocean-navy"}">${escapeHtml(sub.label)}</span>
                            <span class="font-mono text-[10px] text-slate-500">${escapeHtml(sub.regulation)}</span>
                          </div>
                          <p class="text-slate-600">${escapeHtml(sub.detail)}</p>
                        </div>
                      </label>
                    </li>`;
                })
                .join("")}
            </ul>`
      }

      <div class="mt-5 pt-4 border-t border-hairline flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" data-stage-primary-cta="${stageIdx}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
            ${escapeHtml(activeStage.ctaLabel)}
          </button>
          <button type="button" data-ask-ai="${escapeHtml(stageAiPrompt)}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-ocean-navy hover:text-white text-ocean-navy text-xs font-semibold">
            Ask AI About This Leg
          </button>
        </div>
        ${
          activeStage.documents?.[0] && isLinkedSample
            ? `<button type="button" data-open-stage-pdf="${escapeHtml(activeStage.documents[0].pdfKey)}" class="min-h-[44px] sm:min-h-[38px] px-2 text-xs font-semibold text-brand hover:underline">View ${escapeHtml(activeStage.documents[0].label)}</button>`
            : ""
        }
      </div>
    </div>`;
}

function renderTrackerSummaryInnerHtml(activeShp, isLinkedSample, report, eff, c, plGrossKg, weightDeltaKg, rfidSealed, docsClean) {
  const etd = String(activeShp?.etd_date || c.blShipDate || "");
  const eta = String(activeShp?.eta_date || "2027-01-03");
  const curStage = Number(activeShp?.current_stage_idx ?? 0);
  return `
    <div class="flex items-start justify-between gap-2 pb-3 border-b border-hairline">
      <div class="min-w-0">
        <span class="text-[11px] font-medium text-slate-500 block">Selected Fleet Cargo</span>
        <h2 class="font-display font-bold text-base text-ocean-navy truncate">${escapeHtml(activeShp?.cargo_title || c.cargoType)}</h2>
        <p class="text-xs text-slate-600 truncate mt-0.5">${escapeHtml(activeShp?.counterparty || c.applicantShort)}</p>
      </div>
      <span class="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold shrink-0 ${
        docsClean ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
      }">
        ${isLinkedSample ? `${report.rules_passed}/${report.rules_checked}` : `${Math.max(0, Math.min(100, Number(activeShp?.readiness_pct || 80)))}%`}
      </span>
    </div>

    <dl class="grid grid-cols-2 gap-2.5 text-xs">
      <div class="p-2.5 rounded-lg bg-mist border border-hairline">
        <dt class="text-[10px] text-slate-500">Container / Vessel</dt>
        <dd class="font-mono font-semibold text-ocean-navy truncate mt-0.5">${escapeHtml(activeShp?.container_number || "MSKU 904821 4")}</dd>
      </div>
      <div class="p-2.5 rounded-lg bg-mist border border-hairline">
        <dt class="text-[10px] text-slate-500">ETD &rarr; ETA</dt>
        <dd class="font-mono font-semibold text-ocean-navy tabular-nums mt-0.5">${escapeHtml(etd.length >= 10 ? etd.slice(5) : etd)} &rarr; ${escapeHtml(eta.length >= 10 ? eta.slice(5) : eta)}</dd>
      </div>
      <div class="p-2.5 rounded-lg bg-mist border border-hairline">
        <dt class="text-[10px] text-slate-500">SOLAS VGM Weight</dt>
        <dd class="font-mono font-semibold tabular-nums mt-0.5 ${weightDeltaKg > 0.5 ? "text-red-700" : "text-emerald-700"}">
          ${weightDeltaKg > 0.5 ? `Δ ${weightDeltaKg.toFixed(0)} kg Hold` : `${plGrossKg.toLocaleString("en-US")} kg OK`}
        </dd>
      </div>
      <div class="p-2.5 rounded-lg bg-mist border border-hairline">
        <dt class="text-[10px] text-slate-500">RFID Bottle Seal</dt>
        <dd class="font-mono font-semibold mt-0.5 ${rfidSealed ? "text-emerald-700" : "text-amber-700"}">
          ${rfidSealed ? "LOCKED" : "PENDING"}
        </dd>
      </div>
    </dl>

    <div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
      <span class="font-medium text-emerald-950">Savings Identified</span>
      <span class="font-mono font-bold text-sm text-emerald-800 tabular-nums">${fmtMoneyWhole(activeShp?.savings_usd || eff.totalExposure, "USD")}</span>
    </div>

    <div class="space-y-2 pt-1">
      ${
        isLinkedSample
          ? `<button type="button" data-quick-scenario="${docsClean ? "trapped" : "clean"}" class="btn-tactile w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold">
              ${docsClean ? "Switch Back to 4-Issue Sample" : "Simulate Cleared Compliance (0 Issues)"}
            </button>`
          : curStage < 6
          ? `<button type="button" id="tracker-advance-stage" class="btn-tactile w-full min-h-[44px] sm:min-h-[40px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold">
              Advance Shipment to Stage ${curStage + 2} &rarr;
            </button>`
          : ""
      }
      <div class="grid grid-cols-2 gap-2">
        <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold inline-flex items-center justify-center">
          Audit Docs
        </a>
        <button type="button" data-open-copilot class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3 rounded-lg border border-hairline bg-mist hover:border-brand text-ocean-navy text-xs font-semibold">
          Ask AI / Upload
        </button>
      </div>
    </div>`;
}

function viewTracker() {
  const report = state.report;
  const eff = getEffectiveMetrics();
  if (!report || !eff) {
    return `<div class="max-w-5xl mx-auto px-4 py-12"><div class="card-surface p-8 text-center space-y-3"><p class="text-sm text-slate-600">Loading Fleet Command &amp; 3D Telemetry…</p><progress class="pipeline-progress" aria-label="Loading fleet"></progress></div></div>`;
  }

  const c = deriveCorridor(report);
  const stages = buildLifecycleStages(report, eff, c);
  const liveDem = computeClientDemurrage(state.routeIntelForm);
  const activeRole = VALID_ROLES.has(state.role) ? state.role : "seller";
  const allFleet = getCombinedFleetShipments();
  const kpis = computeFleetKpis(allFleet);
  const activeShp = getActiveFleetShipment();
  const isLinkedSample = !activeShp || activeShp.is_linked_sample;
  const filteredFleet = getFilteredFleetList();

  const stageIdx = Math.max(0, Math.min(6, Number(state.trackerStage ?? 1)));
  const activeStage = stages[stageIdx] || stages[1];
  const insights = buildStageDeepInsights(activeStage, activeShp, eff, c, liveDem);
  const theaterMode = state.trackerTheaterMode === "container" ? "container" : "globe";

  const plGrossKg = Number(activeShp?.pl_gross_kg ?? report.extracted_bundle?.packing_list?.gross_weight_kg ?? c.grossWeightKg ?? 4820);
  const blGrossKg = Number(activeShp?.bl_gross_kg ?? report.extracted_bundle?.bill_of_lading?.gross_weight_kg ?? plGrossKg);
  const weightDeltaKg = Math.abs(plGrossKg - blGrossKg);
  const docsClean = isLinkedSample ? eff.status === "CLEAR" : activeShp?.status === "CLEARED" || weightDeltaKg <= 0.5;
  const sealKey = isLinkedSample ? c.lcNumber : activeShp.lc_number || activeShp.shipment_code;
  const rfidSealed = isManualStepDone(sealKey, "s2_eseal", !isLinkedSample && Number(activeShp?.current_stage_idx ?? 0) >= 2);

  const roleFleetHeading = {
    seller: "Outbound Export Fleet & Journey Command",
    buyer: "Inbound Purchase Orders & Supplier Fleet",
    cha: "Indian Customs (ICEGATE) Filing Queue",
    forwarder: "Active Vessel & Container Operations",
    banker: "Documentary LC & Presentation Queue",
  }[activeRole] || "Global Maritime Fleet Command";

  const activeCor = resolveActiveCorridor(
    activeShp?.origin_port || c.originRaw,
    activeShp?.dest_port || c.destRaw
  );

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <!-- 1. Slim Fleet Header + 4-Metric Monthly Strip (Zero Clutter) -->
      <section class="space-y-4">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div>
            <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
              ${escapeHtml(roleFleetHeading)}
            </h1>
            <p class="text-xs sm:text-sm text-slate-600 mt-0.5">
              Click any shipment in your monthly fleet to focus its 3D corridor, CAD container twin, and stage-by-stage readiness.
            </p>
          </div>
          <div class="no-print flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" data-open-add-shipment class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold whitespace-nowrap">
              + Add Shipment
            </button>
            <button type="button" data-download-pdf ${state.pdfExportBusy ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[40px] px-3.5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold whitespace-nowrap">
              ${state.pdfExportBusy ? "Generating PDF…" : "PDF Dossier"}
            </button>
          </div>
        </div>

        <!-- 4 Crisp Monthly Fleet KPIs -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card-surface px-4 py-3.5">
            <span class="text-[11px] font-medium text-slate-500 block">Active Monthly Fleet</span>
            <div class="flex items-baseline gap-2 mt-0.5">
              <span id="kpi-fleet-total" class="font-display font-bold text-2xl text-ocean-navy tabular-nums">${kpis.total}</span>
              <span class="text-xs text-slate-500">containers</span>
            </div>
          </div>
          <div class="card-surface px-4 py-3.5">
            <span class="text-[11px] font-medium text-slate-500 block">Total Cargo Value</span>
            <div class="flex items-baseline gap-2 mt-0.5">
              <span id="kpi-fleet-value" class="font-display font-bold text-2xl text-ocean-navy tabular-nums">${fmtMoneyWhole(kpis.totalValue, "USD")}</span>
            </div>
          </div>
          <div id="kpi-fleet-action-card" class="card-surface px-4 py-3.5 ${kpis.actionCount > 0 ? "border-red-200 bg-red-50/30" : "border-emerald-200 bg-emerald-50/30"}">
            <span id="kpi-fleet-action-lbl" class="text-[11px] font-medium ${kpis.actionCount > 0 ? "text-red-700" : "text-emerald-700"} block">Action Needed</span>
            <div class="flex items-baseline gap-2 mt-0.5">
              <span id="kpi-fleet-action" class="font-display font-bold text-2xl tabular-nums ${kpis.actionCount > 0 ? "text-red-700" : "text-emerald-700"}">${kpis.actionCount}</span>
              <span id="kpi-fleet-ready" class="text-xs text-slate-600">avg ${kpis.avgReady}% ready</span>
            </div>
          </div>
          <div class="card-surface px-4 py-3.5 border-emerald-200 bg-emerald-50/30">
            <span class="text-[11px] font-medium text-emerald-800 block">Monthly Savings Found</span>
            <div class="flex items-baseline gap-2 mt-0.5">
              <span id="kpi-fleet-savings" class="font-display font-bold text-2xl text-emerald-800 tabular-nums">${fmtMoneyWhole(kpis.totalSavings, "USD")}</span>
              <span class="text-xs text-emerald-700 hidden sm:inline">RoDTEP + fees</span>
            </div>
          </div>
        </div>

        <!-- Compact Multi-Shipment Fleet Selector Bar (Horizontal Snap Rail for 5..25+ Monthly Cargoes) -->
        <div class="card-surface p-3.5 sm:p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div role="group" aria-label="Filter fleet shipments" class="flex flex-wrap items-center gap-1.5">
              ${[
                ["ALL", `All (${allFleet.length})`],
                ["ACTION_REQUIRED", `Action Needed (${kpis.actionCount})`],
                ["FACTORY", "Factory & Origin"],
                ["IN_TRANSIT", `At Sea (${kpis.transitCount})`],
                ["CLEARED", `Cleared (${kpis.clearedCount})`],
              ]
                .map(
                  ([key, lbl]) => `
                <button type="button" data-fleet-filter="${key}" aria-pressed="${state.fleet.filter === key}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                  state.fleet.filter === key
                    ? "bg-ocean-navy border-ocean-navy text-white"
                    : "bg-mist border-hairline text-slate-700 hover:border-brand"
                }">${escapeHtml(lbl)}</button>`
                )
                .join("")}
            </div>
            <div class="flex items-center gap-2">
              <label for="fleet-search-input" class="sr-only">Search fleet shipments</label>
              <input
                id="fleet-search-input"
                type="search"
                value="${escapeHtml(state.fleet.search || "")}"
                placeholder="Filter by cargo, buyer, port, or container…"
                class="w-full sm:w-64 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-mist border border-hairline text-base sm:text-xs text-slate-900 placeholder:text-slate-500"
              />
            </div>
          </div>

          <div id="fleet-cards-grid" class="flex overflow-x-auto gap-2.5 pb-1 snap-x snap-mandatory">
            ${renderFleetCardsHtml(filteredFleet, activeShp)}
          </div>
        </div>
      </section>

      <!-- 2. FULL-WIDTH CINEMA-GRADE SCI-FI 3D COMMAND THEATER -->
      <section id="tracker-command-theater" class="command-theater-shell text-white p-3.5 sm:p-5 space-y-3.5">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5 min-w-0">
            <span id="tracker-header-code" class="px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-400/35 font-mono text-xs font-bold text-sky-300 shrink-0">
              ${escapeHtml(activeShp?.shipment_code || c.lcNumber)}
            </span>
            <div class="min-w-0">
              <h2 id="tracker-header-route" class="font-display font-bold text-sm sm:text-base text-white truncate">
                ${escapeHtml(activeShp?.factory_location || "Chakan MIDC, Pune")} &rarr; ${escapeHtml(activeCor.origin)} &rarr; ${escapeHtml(activeCor.dest)}
              </h2>
              <p id="tracker-header-meta" class="text-[11px] text-slate-300 font-mono truncate">
                ${escapeHtml(activeShp?.container_number || "MSKU 904821 4")} &middot; ${escapeHtml(activeShp?.vessel_name || c.carrier)} &middot; ${fmtMoneyWhole(activeShp?.value_usd || c.amount, "USD")} (${escapeHtml(activeShp?.incoterm || c.incotermCode)})
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <div role="group" aria-label="Switch 3D Command Theater mode" class="inline-flex items-center p-1 rounded-lg bg-slate-950/90 border border-white/15">
              <button type="button" data-theater-mode="globe" aria-pressed="${theaterMode === "globe"}" class="three-mode-tab btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-md text-xs font-semibold">
                3D Orbital Fleet &amp; Route
              </button>
              <button type="button" data-theater-mode="container" aria-pressed="${theaterMode === "container"}" class="three-mode-tab btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-md text-xs font-semibold">
                3D Container CAD Twin
              </button>
            </div>

            <button type="button" id="tracker-fleet-overlay-btn" data-toggle-fleet-overlay aria-pressed="${state.globeShowFleet}" class="${theaterMode !== "globe" ? "hidden " : ""}btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg border text-xs font-semibold ${
              state.globeShowFleet
                ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
                : "bg-white/5 border-white/15 text-slate-300 hover:border-white/35"
            }">All Fleet (${allFleet.length})</button>
            <button type="button" data-toggle-fullscreen="#tracker-command-theater" aria-pressed="false" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-brand border border-white/20 text-white text-xs font-semibold">
              Fullscreen
            </button>
          </div>
        </div>

        <!-- Grand Widescreen 3D Stage (Swapped In-Place without ejecting Fullscreen) -->
        <div id="tracker-theater-viewport" class="three-stage-viewport h-[360px] sm:h-[450px] lg:h-[490px] w-full">
          ${renderTrackerTheaterViewportHtml(activeShp, activeStage, stageIdx, insights, c, plGrossKg, blGrossKg, weightDeltaKg)}
        </div>

        <!-- Docked Clickable 7-Stage Factory-to-Bank Corridor Rail -->
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2" role="group" aria-label="Select shipment journey leg to inspect">
          ${stages
            .map((st, idx) => {
              const isSelected = idx === stageIdx;
              const dotCls =
                st.state === "done" || (!isLinkedSample && idx < Number(activeShp?.current_stage_idx ?? 1))
                  ? "bg-emerald-400"
                  : st.state === "hold" && isLinkedSample
                  ? "bg-red-500"
                  : idx === Number(activeShp?.current_stage_idx ?? 1)
                  ? "bg-sky-400"
                  : "bg-slate-500";
              return `
                <button
                  type="button"
                  data-theater-stage="${idx}"
                  aria-pressed="${isSelected}"
                  class="theater-stage-btn btn-tactile text-left px-3 py-2.5 rounded-xl min-h-[56px]"
                >
                  <div class="flex items-center justify-between gap-1">
                    <span class="font-mono text-[10px] text-sky-300/90">${idx + 1}</span>
                    <span class="w-2 h-2 rounded-full ${dotCls}"></span>
                  </div>
                  <span class="block font-display font-semibold text-xs truncate mt-1">${escapeHtml(FLEET_STAGE_SHORT[idx])}</span>
                </button>`;
            })
            .join("")}
        </div>
      </section>

      <!-- 3. CLEAN MASTER–DETAIL FOCUSED LEG INSPECTOR (Updated In-Place with Zero WebGL Teardown!) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section id="tracker-inspector-panel" class="lg:col-span-8 card-surface overflow-hidden">
          ${renderTrackerInspectorInnerHtml(activeStage, stageIdx, insights, activeShp, isLinkedSample, activeRole, activeCor, liveDem)}
        </section>

        <aside class="lg:col-span-4 space-y-4">
          <div id="tracker-summary-panel" class="card-surface p-5 space-y-4">
            ${renderTrackerSummaryInnerHtml(activeShp, isLinkedSample, report, eff, c, plGrossKg, weightDeltaKg, rfidSealed, docsClean)}
          </div>

          <div class="lg:hidden card-surface p-4 space-y-2">
            <label for="tracker-role-lens" class="text-xs font-semibold text-ocean-navy block">Switch Perspective (5 Trade ICPs)</label>
            <select id="tracker-role-lens" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-ocean-navy text-base sm:text-xs font-semibold">
              ${Object.entries(ROLE_LABELS)
                .map(([k, lbl]) => `<option value="${k}" ${activeRole === k ? "selected" : ""}>${escapeHtml(lbl)}</option>`)
                .join("")}
            </select>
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
    if (state.packetMeta?.scenario === "saved" && !Object.keys(state.uploadedPdfUrls).length) {
      return `
        <div class="p-6 rounded-xl bg-mist border border-hairline space-y-3 text-sm">
          <h3 class="font-display font-bold text-base text-ocean-navy">Original PDFs are not retained on our server (Zero-Retention Compliance)</h3>
          <p class="text-xs text-slate-600 leading-relaxed max-w-[65ch]">
            For banking privacy under DPDP Act 2023 &amp; GDPR, ClearPort persists only your structured audit report and citations in your workspace — never raw uploaded PDF files. Re-upload the original PDFs in the left panel to view pages inline, or download your structured PDF Compliance Dossier.
          </p>
          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" data-download-pdf class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Download Compliance PDF Dossier</button>
            <button type="button" data-wb-tab="matrix" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold">View Extracted Side-by-Side Matrix</button>
          </div>
        </div>`;
    }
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
      ["Document Number", lc?.lc_number, inv?.invoice_number ? `${inv.invoice_number}${inv.lc_number_ref ? `\nLC Ref: ${inv.lc_number_ref}` : ""}` : "—", pl?.packing_list_number, bl?.bl_number, ids.has("UCP-008")],
      ["Shipment / Expiry", lc ? `Ship ≤ ${lc.latest_shipment_date}\nExpiry: ${lc.expiry_date}` : "—", inv?.invoice_date, "—", bl ? `On Board: ${bl.shipped_on_board_date}` : "—", ids.has("UCP-001") || ids.has("UCP-002")],
      ["Amount & Terms", lc ? `${fmtMoney(lc.max_amount, lc.currency)} (±${lc.tolerance_pct}%)` : "—", inv ? fmtMoney(inv.total_amount, inv.currency) : "—", "—", bl?.freight_terms, ids.has("UCP-004A") || ids.has("UCP-004B") || ids.has("UCP-007D")],
      ["Goods Description", lc?.goods_description, inv?.goods_description, pl?.goods_description, bl?.goods_description, ids.has("UCP-005") || ids.has("IND-003")],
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
                  <button type="button" data-ask-ai="${escapeHtml(`How do I fix discrepancy ${d.id} (${d.title} under ${d.rule_ref}) with the least cost and delay?`)}" class="text-xs font-semibold text-ocean-navy hover:text-brand min-h-[44px] sm:min-h-[36px] px-2 rounded-lg border border-hairline bg-white">Ask AI</button>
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
              <button type="button" id="wb-save-workspace" ${state.savingWorkspaceAudit ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
                ${state.savingWorkspaceAudit ? "Saving…" : state.auth.authenticated ? "Save to Workspace" : "Sign in to Save"}
              </button>
              <button type="button" id="wb-jump-intel" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
                Check Port &amp; Delay Costs
              </button>
            </div>
          </div>
          ${renderRiskGaugeHtml(eff.riskScore, eff.status)}
        </div>
        <div class="lg:col-span-5 p-5 bg-ocean-navy text-white flex flex-col justify-center">
          ${renderWorkbenchCorridorSummaryHtml(eff, report)}
        </div>
      </section>

      <!-- Workspace Grid: Upload & History Rail + Tabbed Evidence View -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside class="no-print lg:col-span-3 space-y-5">
          <div class="card-surface p-5 space-y-3.5">
            <div class="flex items-center justify-between gap-2">
              <h2 class="font-display font-bold text-sm text-ocean-navy">Upload Your Shipping PDFs</h2>
              ${state.auth.authenticated ? `<span class="text-[11px] font-semibold text-emerald-700">Auto-saves</span>` : ""}
            </div>
            ${
              state.auth.authenticated
                ? `<input id="wb-file-input" type="file" accept="application/pdf,.pdf" multiple class="sr-only peer" />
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
                  }`
                : `<div class="rounded-lg border border-brand-border bg-brand-soft/70 p-4 space-y-3 text-xs">
                    <p class="font-semibold text-ocean-navy">Sign in free to upload your own shipping PDFs</p>
                    <p class="text-slate-600 leading-relaxed">Keep exploring the live Pune to Rotterdam sample below, or create a free account tailored to your role to audit confidential LC packets and save history.</p>
                    <div class="grid grid-cols-1 gap-2">
                      <button type="button" data-open-auth="register" class="btn-tactile w-full min-h-[44px] rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Create Free Account</button>
                      <button type="button" data-open-auth="login" class="btn-tactile w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">Sign In / Instant Demo</button>
                    </div>
                  </div>`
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
  const cor = resolveActiveCorridor(rf.origin_port, rf.destination_port);
  const activeLaneId = `${cor.origin}-${cor.dest}`;
  const isReroute = state.globeRouteMode === "reroute";
  const allFleet = getCombinedFleetShipments();

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <div class="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
            Global Ports, 3D Sea Lanes &amp; Delay Exposure
          </h1>
          <p class="text-xs sm:text-sm text-slate-600 mt-0.5">
            Simulate Suez vs. Cape reroutes on the 3D orbital globe, ${allFleet.length ? `inspect all ${allFleet.length} fleet vessels` : "inspect your global fleet"}, and model exact port demurrage live.
          </p>
        </div>
        <button type="button" id="ti-sync-active" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy text-xs font-semibold shrink-0">
          Sync From Active Shipment
        </button>
      </div>

      <!-- Cinema-Grade Three.js 3D Orbital Maritime Command Deck -->
      <section id="ports-command-theater" class="command-theater-shell text-white p-4 sm:p-5">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <!-- 3D WebGL Globe Stage -->
          <div class="lg:col-span-8 flex flex-col">
            <div class="three-stage-viewport h-[360px] sm:h-[460px] w-full flex-1">
              <div id="ports-globe-canvas" tabindex="0" role="region" aria-label="Interactive 3D orbital maritime trade corridor globe. Use pointer drag or arrow keys to rotate." class="w-full h-full"></div>

              <!-- Top-Left Active Corridor HUD (Strict Mobile Anti-Overlap Width) -->
              <div class="pointer-events-none absolute top-3 left-2.5 sm:left-3 flex flex-wrap items-center gap-1.5 max-w-[96px] sm:max-w-[58%]">
                <span id="globe-corridor-pill" class="px-1.5 sm:px-2.5 py-1 rounded-full bg-slate-950/90 border border-sky-400/40 text-[10px] sm:text-[11px] font-mono font-semibold text-white truncate max-w-full">
                  ${escapeHtml(cor.origin)}&rarr;${escapeHtml(cor.dest)}
                </span>
                <span id="globe-lane-pill" class="hidden sm:inline-flex px-2.5 py-1 rounded-full bg-slate-950/90 border ${
                  isReroute ? "border-amber-400/50 text-amber-200" : "border-sky-400/40 text-sky-200"
                } text-[11px] font-medium">
                  ${escapeHtml(isReroute ? cor.rerouteLabel : cor.primaryLabel)}
                </span>
              </div>

              <!-- Top-Right Tactile Camera Controls (>=44px mobile touch targets) -->
              <div class="absolute top-2.5 right-2.5 flex items-center gap-1">
                <button type="button" data-toggle-fleet-overlay aria-pressed="${state.globeShowFleet}" class="hidden sm:inline-flex btn-tactile min-h-[36px] px-2.5 rounded-lg border text-[11px] font-mono font-semibold items-center ${
                  state.globeShowFleet ? "bg-sky-500/20 border-sky-400/50 text-sky-200" : "bg-slate-950/90 border-white/20 text-slate-300"
                }">Fleet (${allFleet.length})</button>
                <button type="button" data-globe-ctrl="toggle-pause" aria-pressed="false" aria-label="Pause or resume globe rotation" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Pause</button>
                <button type="button" data-globe-ctrl="zoom-in" aria-label="Zoom in 3D globe" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">+</button>
                <button type="button" data-globe-ctrl="zoom-out" aria-label="Zoom out 3D globe" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-sm font-bold">&minus;</button>
                <button type="button" data-globe-ctrl="reset" class="btn-tactile min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] px-2.5 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold">Reset</button>
                <button type="button" data-toggle-fullscreen="#ports-command-theater" aria-pressed="false" aria-label="Toggle fullscreen 3D globe" class="hidden sm:inline-flex btn-tactile min-h-[36px] px-2.5 rounded-lg bg-slate-950/90 hover:bg-brand border border-white/20 text-white font-mono text-[11px] font-semibold items-center">Full</button>
              </div>

              <!-- Bottom Legend Bar -->
              <div class="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div class="flex flex-wrap items-center gap-3 px-2.5 py-1.5 rounded-lg bg-slate-950/85 border border-white/10">
                  <span class="inline-flex items-center gap-1.5 text-emerald-300"><span class="w-2.5 h-0.5 rounded bg-emerald-400"></span>Factory Road</span>
                  <span class="inline-flex items-center gap-1.5 text-sky-200"><span class="w-2.5 h-0.5 rounded bg-sky-400"></span>Primary Lane</span>
                  <span class="inline-flex items-center gap-1.5 text-amber-200"><span class="w-2.5 h-0.5 rounded bg-amber-400"></span>Cape Reroute</span>
                </div>
                <span class="hidden sm:inline-block px-2.5 py-1 rounded-lg bg-slate-950/85 border border-white/10 text-slate-300 font-mono text-[10px]">
                  Scroll in or click any Factory / Port pin for Detailed View
                </span>
              </div>
              <div id="ports-local-detail" class="local-map-overlay" aria-hidden="true"></div>
            </div>
          </div>

          <!-- Right 3D Corridor Controls & Two-Way Route Switcher -->
          <div class="lg:col-span-4 flex flex-col justify-between gap-4 bg-ocean-deep/70 rounded-xl p-4 sm:p-5 border border-white/10">
            <div class="space-y-4">
              <div>
                <h2 class="font-display font-bold text-base text-white">Interactive 3D Corridor Control</h2>
                <p class="text-xs text-slate-300 mt-0.5">Switch lanes or simulate a reroute to update the 3D vessel path and demurrage model live.</p>
              </div>

              <!-- Primary vs Reroute Switcher -->
              <div class="space-y-2">
                <span class="text-[11px] font-semibold text-slate-300 block">Active Sea Routing</span>
                <div class="grid grid-cols-1 gap-2">
                  <button type="button" data-globe-route-mode="primary" aria-pressed="${!isReroute}" class="btn-tactile text-left p-3 rounded-lg border transition-colors ${
                    !isReroute ? "bg-brand/25 border-sky-400 text-white" : "bg-white/5 border-white/10 text-slate-300 hover:border-white/30"
                  }">
                    <div class="flex items-center justify-between gap-2 text-xs font-semibold">
                      <span id="globe-primary-lbl">${escapeHtml(cor.primaryLabel)}</span>
                      <span id="globe-primary-days" class="font-mono text-sky-300 tabular-nums">${cor.primaryDays}d</span>
                    </div>
                    <span id="globe-primary-nm" class="text-[11px] text-slate-300 font-mono block mt-0.5">${escapeHtml(cor.primaryNm)} &middot; Standard routing</span>
                  </button>

                  <button type="button" data-globe-route-mode="reroute" aria-pressed="${isReroute}" class="btn-tactile text-left p-3 rounded-lg border transition-colors ${
                    isReroute ? "bg-amber-600/25 border-amber-400 text-white" : "bg-white/5 border-white/10 text-slate-300 hover:border-white/30"
                  }">
                    <div class="flex items-center justify-between gap-2 text-xs font-semibold">
                      <span id="globe-reroute-lbl">${escapeHtml(cor.rerouteLabel)}</span>
                      <span id="globe-reroute-days" class="font-mono text-amber-300 tabular-nums">${cor.rerouteDays}d (+${cor.rerouteDeltaDays}d)</span>
                    </div>
                    <span id="globe-reroute-nm" class="text-[11px] text-slate-300 font-mono block mt-0.5">${escapeHtml(cor.rerouteNm)} &middot; Avoids chokepoint disruption</span>
                  </button>
                </div>
              </div>

              <!-- Global Trade Lane Presets -->
              <div class="space-y-2">
                <span class="text-[11px] font-semibold text-slate-300 block">Jump to Global Trade Corridor</span>
                <div class="flex flex-wrap gap-1.5">
                  ${Object.values(TRADE_CORRIDORS)
                    .map(
                      (lane) => `
                    <button type="button" data-globe-corridor="${escapeHtml(lane.id)}" class="btn-tactile min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg text-[11px] font-mono border transition-colors ${
                      lane.id === activeLaneId ? "bg-brand border-sky-300 text-white font-semibold" : "bg-white/5 border-white/15 text-slate-200 hover:border-sky-400/60"
                    }">
                      ${escapeHtml(lane.origin)}&rarr;${escapeHtml(lane.dest)}
                    </button>`
                    )
                    .join("")}
                </div>
              </div>
            </div>

            <div class="pt-3 border-t border-white/10 space-y-2.5">
              <div class="flex items-center justify-between text-xs">
                <span class="text-slate-300">Modeled Delay Impact (<span id="globe-delay-days-lbl">${rf.delay_days}d</span>)</span>
                <span id="globe-live-exposure" class="font-mono font-bold text-amber-300 tabular-nums">${fmtInr(liveDem.totalInr)}</span>
              </div>
              <button type="button" id="globe-run-intel" ${state.routeIntelBusy ? "disabled" : ""} class="btn-tactile w-full min-h-[44px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">
                ${state.routeIntelBusy ? "Fetching Live Maritime Alerts…" : "Check Live Alerts on Active Lane"}
              </button>
            </div>
          </div>
        </div>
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
  const eff = getEffectiveMetrics();
  const liveDem = computeClientDemurrage(state.routeIntelForm);

  const playbooks = [
    {
      cat: "BANK",
      tag: "Bank & LC",
      title: "Eliminate LC bank discrepancy & amendment fees",
      metric: eff && eff.bankFee > 0 ? `${fmtMoney(eff.bankFee, "USD")} recoverable now` : "$75–$150 saved per discrepancy",
      summary: "Banks deduct $75–$150 per discrepancy plus SWIFT cable charges and delay settlement by 10–15 days when B/L dates, descriptions, or weights diverge.",
      steps: "Pre-audit all 4 PDFs before vessel gate-in and issue a clean Commercial Invoice before courier submission.",
      ctaLabel: "Open Document Audit",
      href: "/workbench",
      aiPrompt: "Walk me step by step through eliminating LC bank discrepancy fees on my active shipment.",
    },
    {
      cat: "CUSTOMS",
      tag: "Customs & RoDTEP",
      title: "Protect full Indian RoDTEP duty remission credit",
      metric: eff && eff.rodtepRisk > 0 ? `${fmtMoney(eff.rodtepRisk, "USD")} at risk right now` : `~1% FOB value protected`,
      summary: "Missing the mandatory RoDTEP declaration on the Commercial Invoice or mismatching your 8-digit ITC-HS code forfeits export duty credits at ICEGATE.",
      steps: "Align your 8-digit HS code across LC, Invoice, Packing List, and Shipping Bill, and print the RoDTEP claim clause verbatim.",
      ctaLabel: "Check 8-Digit HS Below",
      href: "#adv-hs-card",
      aiPrompt: `How do I verify my 8-digit ITC-HS code (${af.hs_code}) and ensure I never lose Indian RoDTEP export incentives?`,
    },
    {
      cat: "PORTS",
      tag: "Ports & Freight",
      title: "Cut daily port demurrage & container detention",
      metric: `${fmtInr(liveDem.totalInr)} (${state.routeIntelForm.delay_days}d delay impact)`,
      summary: "Customs holds and late original B/L courier arrivals trigger escalating port storage and shipping-line container detention charges every single day.",
      steps: "Negotiate 14+ free days at destination, share verified pre-arrival PDFs 5 days before ETA, and monitor Red Sea/port congestion early.",
      ctaLabel: "Open Delay Calculator",
      href: "/ports",
      aiPrompt: "What are the most practical ways for an exporter and importer to cut port demurrage and container detention costs?",
    },
    {
      cat: "INSURANCE",
      tag: "Insurance & Terms",
      title: "Optimize Incoterms 2020 & 110% marine cargo cover",
      metric: `${fmtMoney(minCover110, "USD")} required cover (${af.incoterm})`,
      summary: "Choosing between FOB and CIF shifts who controls ocean freight rates, insurance margin, and transit risk. Under CIF/CIP, UCP 600 requires at least 110% insured value.",
      steps: "Compare your freight forwarder's FOB vs CIF quotes and bind transferable ICC-A All Risks cover only for the exact 110% LC requirement.",
      ctaLabel: "Compare Terms Below",
      href: "#incoterm-visual-card",
      aiPrompt: `Compare FOB vs CIF for my ${af.cargo_type} shipment valued at $${af.shipment_value_usd} and tell me how to save on freight and marine insurance.`,
    },
  ];
  const visiblePlaybooks = state.savingsFilter === "ALL" ? playbooks : playbooks.filter((p) => p.cat === state.savingsFilter);

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="space-y-1.5 max-w-2xl">
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
            Cost Savings Explorer, Marine Insurance &amp; Incoterms
          </h1>
          <p class="text-sm text-slate-600">
            Browse proven ways to cut shipping fees, protect Indian RoDTEP duty credits, compare Seller vs. Buyer risk, and ask ClearPort AI how to apply each saving to your cargo.
          </p>
        </div>
        <div class="flex flex-wrap gap-2 shrink-0">
          <button type="button" id="ti-sync-active" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
            Sync From Active Shipment
          </button>
          <button type="button" data-ask-ai="Give me a prioritized cost-saving checklist for my current shipment from origin to destination." class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold">
            Ask AI Where I Can Save
          </button>
        </div>
      </div>

      <!-- Browsable Cost-Saving Playbooks -->
      <section class="card-surface p-6 space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="font-display font-bold text-base text-ocean-navy">Browse Ways to Save Money on Every Shipment</h2>
            <p class="text-xs text-slate-500">Filter by cost lever to inspect real shipment numbers and get step-by-step help from ClearPort AI.</p>
          </div>
          <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter cost-saving playbooks">
            ${[
              ["ALL", "All Savings"],
              ["BANK", "Bank & LC"],
              ["CUSTOMS", "Customs & RoDTEP"],
              ["PORTS", "Ports & Freight"],
              ["INSURANCE", "Insurance & Terms"],
            ]
              .map(
                ([key, lbl]) => `
              <button type="button" data-savings-filter="${key}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                state.savingsFilter === key ? "bg-brand text-white border-brand" : "bg-white text-ocean-navy border-hairline hover:border-brand"
              }">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${visiblePlaybooks
            .map(
              (p) => `
            <article class="rounded-xl border border-hairline bg-mist/60 p-5 flex flex-col justify-between gap-4">
              <div class="space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="px-2.5 py-0.5 rounded-md bg-brand-soft text-brand text-[11px] font-semibold">${escapeHtml(p.tag)}</span>
                  <span class="font-mono text-xs font-bold text-emerald-800 tabular-nums">${escapeHtml(p.metric)}</span>
                </div>
                <h3 class="font-display font-bold text-base text-ocean-navy">${escapeHtml(p.title)}</h3>
                <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${escapeHtml(p.summary)}</p>
                <p class="text-xs text-slate-700 bg-white border border-hairline rounded-lg p-3"><strong class="text-ocean-navy">How to apply:</strong> ${escapeHtml(p.steps)}</p>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-hairline">
                ${
                  p.href.startsWith("#")
                    ? `<a href="${p.href}" class="text-xs font-semibold text-brand hover:underline min-h-[44px] sm:min-h-[36px] inline-flex items-center">${escapeHtml(p.ctaLabel)}</a>`
                    : `<a href="${p.href}" data-nav="${p.href}" class="text-xs font-semibold text-brand hover:underline min-h-[44px] sm:min-h-[36px] inline-flex items-center">${escapeHtml(p.ctaLabel)}</a>`
                }
                <button type="button" data-ask-ai="${escapeHtml(p.aiPrompt)}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-white hover:bg-ocean-navy text-ocean-navy hover:text-white border border-hairline text-xs font-semibold">
                  Ask AI to solve this
                </button>
              </div>
            </article>`
            )
            .join("")}
        </div>
      </section>

      <!-- Interactive Visual Incoterms 2020 Seller vs. Buyer Handoff Bar -->
      <section id="incoterm-visual-card" class="card-surface p-6 space-y-5">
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
      <section id="adv-hs-card" class="card-surface p-6 space-y-5">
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
    ["rules", "GET", "/api/rules", "22-rule deterministic verification catalog"],
    ["sample_trapped", "GET", "/api/sample-packet?scenario=trapped", "4-trap Pune shipment + SHA-256 digests"],
    ["sample_clean", "GET", "/api/sample-packet?scenario=clean", "0-discrepancy compliant shipment"],
    ["verify_bundle", "POST", "/api/verify-bundle", "Run 22-rule verifier on raw JSON bundle"],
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
          <p class="text-sm text-slate-600">Inspect the 22-rule deterministic Python verifier, test cent-level Decimal boundaries, verify SHA-256 PDF integrity, and invoke REST endpoints live.</p>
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
        <button type="button" role="tab" aria-selected="${activeTab === "rules"}" data-dev-tab="rules" class="tab-item">22-Rule Engine &amp; Sandbox</button>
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
// VIEW 7: /workspace (Personal Saved Audits, Role & Requirements Profile)
// ---------------------------------------------------------------------------

function viewWorkspace() {
  if (!state.auth.authenticated || !state.auth.user) {
    return `
      <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <section class="card-surface p-8 sm:p-10 space-y-6">
          <div class="space-y-2 max-w-2xl">
            <span class="inline-flex items-center px-3 py-1 rounded-md bg-brand-soft text-brand text-xs font-semibold">Free Personal Workspace</span>
            <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
              Tailor ClearPort to your company, role &amp; shipments
            </h1>
            <p class="text-sm sm:text-base text-slate-600 leading-relaxed">
              Guests can explore the live Pune to Rotterdam demo anytime. Sign in or create a free account to upload your own confidential shipping PDFs, save audit history across sessions, and customize checklists and AI guidance for how you operate.
            </p>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div class="p-4 rounded-xl bg-mist border border-hairline space-y-1">
              <p class="font-display font-bold text-sm text-ocean-navy">1. Built Around Who You Are</p>
              <p class="text-slate-600">Select Exporter, Importer, Customs Broker (CHA), Freight Forwarder, or Trade Finance Banker to adapt checklists and AI advice.</p>
            </div>
            <div class="p-4 rounded-xl bg-mist border border-hairline space-y-1">
              <p class="font-display font-bold text-sm text-ocean-navy">2. Upload &amp; Save Own PDFs</p>
              <p class="text-slate-600">Audit real Letters of Credit, Invoices, Packing Lists, and B/Ls and reload past audits anytime.</p>
            </div>
            <div class="p-4 rounded-xl bg-mist border border-hairline space-y-1">
              <p class="font-display font-bold text-sm text-ocean-navy">3. Always Free Core Access</p>
              <p class="text-slate-600">Zero subscription fees, zero banking-document retention in Gemini, and instant PDF dossier exports.</p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-3 pt-2">
            <button type="button" data-open-auth="register" class="btn-tactile min-h-[46px] px-6 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold">Create Free Account</button>
            <button type="button" data-open-auth="login" class="btn-tactile min-h-[46px] px-5 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-sm font-semibold">Sign In</button>
            <button type="button" id="ws-demo-login" class="btn-tactile min-h-[46px] px-5 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-sm font-semibold">Instant Demo Account</button>
          </div>
        </section>
      </div>`;
  }

  const u = state.auth.user;
  const focusSet = new Set(u.focus_areas || []);
  const audits = state.workspaceAudits || [];

  return `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-hairline pb-5">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full bg-brand-soft text-brand text-xs font-semibold">${escapeHtml(ROLE_LABELS[u.trade_role] || u.trade_role)}</span>
            ${u.is_demo ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">Demo Workspace</span>` : ""}
          </div>
          <h1 class="display-h2 font-display font-bold text-2xl sm:text-3xl text-ocean-navy">
            ${escapeHtml(u.full_name)} &middot; ${escapeHtml(u.company_name)}
          </h1>
          <p class="text-sm text-slate-600">${escapeHtml(u.email)} &middot; Primary corridor: ${escapeHtml(u.default_corridor)}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <a href="/workbench" data-nav="/workbench" class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center">
            Upload New PDFs
          </a>
          <button type="button" data-logout-btn class="btn-tactile min-h-[44px] sm:min-h-[40px] px-4 rounded-lg border border-hairline bg-white hover:bg-mist text-ocean-navy text-xs font-semibold">
            Sign Out
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Saved Shipment Audits (SQLite Persisted) -->
        <section class="lg:col-span-7 card-surface p-6 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-hairline">
            <div>
              <h2 class="font-display font-bold text-base text-ocean-navy">Saved Shipment Audits (${audits.length})</h2>
              <p class="text-xs text-slate-500">Your uploaded and saved shipment reports persist safely in your personal workspace.</p>
            </div>
            <button type="button" id="ws-save-current" ${state.savingWorkspaceAudit ? "disabled" : ""} class="btn-tactile min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-ocean-navy hover:bg-ocean-slate text-white text-xs font-semibold">
              ${state.savingWorkspaceAudit ? "Saving…" : "Save Active Shipment"}
            </button>
          </div>

          ${
            state.workspaceLoading
              ? `<progress class="pipeline-progress" aria-label="Loading saved audits"></progress>`
              : audits.length
              ? `<ul class="space-y-2.5">
                  ${audits
                    .map((a) => {
                      const pill =
                        a.status === "CLEAR" ? "bg-emerald-100 text-emerald-800" : a.status === "WARNING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
                      const lbl = a.status === "CLEAR" ? "Bank-Ready" : a.status === "WARNING" ? "Review" : "Hold";
                      return `
                        <li class="p-4 rounded-xl bg-mist border border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div class="min-w-0 space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                              <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${pill}">${lbl}</span>
                              <span class="font-semibold text-sm text-ocean-navy truncate">${escapeHtml(a.label)}</span>
                            </div>
                            <p class="text-xs text-slate-600 font-mono tabular-nums">
                              LC ${escapeHtml(a.lc_number)} &middot; ${Number(a.discrepancy_count || 0)} issue(s) &middot; ${fmtMoney(a.exposure_usd, "USD")} exposure &middot; ${escapeHtml(a.created_at_utc.slice(0, 10))}
                            </p>
                          </div>
                          <div class="flex items-center gap-2 shrink-0">
                            <button type="button" data-ws-open="${escapeHtml(a.id)}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold">Open</button>
                            <button type="button" data-ws-delete="${escapeHtml(a.id)}" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-hairline bg-white hover:border-red-300 hover:text-red-700 text-slate-600 text-xs font-semibold">Delete</button>
                          </div>
                        </li>`;
                    })
                    .join("")}
                </ul>`
              : `<div class="p-6 rounded-xl bg-mist border border-hairline text-center space-y-2">
                  <p class="font-semibold text-sm text-ocean-navy">No saved shipment audits yet</p>
                  <p class="text-xs text-slate-600">Click <strong>Save Active Shipment</strong> above or upload your own shipping PDFs in Document Audit to build your history.</p>
                </div>`
          }
        </section>

        <!-- Personalized Role & Requirements Preferences Form -->
        <section class="lg:col-span-5 card-surface p-6 space-y-4">
          <div class="pb-3 border-b border-hairline">
            <h2 class="font-display font-bold text-base text-ocean-navy">Your Role &amp; Workflow Preferences</h2>
            <p class="text-xs text-slate-500">ClearPort adapts checklists, trade savings, and AI Copilot answers to these settings.</p>
          </div>
          <form id="ws-profile-form" class="space-y-3.5 text-xs">
            <div class="space-y-1">
              <label for="ws-name" class="font-medium text-slate-700 block">Full Name</label>
              <input id="ws-name" type="text" autocomplete="name" required value="${escapeHtml(u.full_name)}" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
            </div>
            <div class="space-y-1">
              <label for="ws-company" class="font-medium text-slate-700 block">Company Name</label>
              <input id="ws-company" type="text" autocomplete="organization" required value="${escapeHtml(u.company_name)}" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label for="ws-role" class="font-medium text-slate-700 block">Who are you?</label>
                <select id="ws-role" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs">
                  ${Object.entries(ROLE_LABELS)
                    .map(([k, v]) => `<option value="${k}" ${u.trade_role === k ? "selected" : ""}>${escapeHtml(v)}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="space-y-1">
                <label for="ws-currency" class="font-medium text-slate-700 block">Preferred Currency</label>
                <select id="ws-currency" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs">
                  ${["USD", "EUR", "INR"].map((ccy) => `<option value="${ccy}" ${u.preferred_currency === ccy ? "selected" : ""}>${ccy}</option>`).join("")}
                </select>
              </div>
            </div>
            <div class="space-y-1">
              <label for="ws-corridor" class="font-medium text-slate-700 block">Primary Trade Corridor</label>
              <select id="ws-corridor" class="w-full min-h-[44px] px-3 rounded-lg bg-mist border border-hairline text-slate-900 text-base sm:text-xs">
                ${(CORRIDOR_OPTIONS.includes(u.default_corridor) ? CORRIDOR_OPTIONS : [u.default_corridor, ...CORRIDOR_OPTIONS])
                  .map((cor) => `<option value="${escapeHtml(cor)}" ${u.default_corridor === cor ? "selected" : ""}>${escapeHtml(cor)}</option>`)
                  .join("")}
              </select>
            </div>
            <fieldset class="space-y-2">
              <legend class="font-medium text-slate-700">Your Priorities</legend>
              <div class="flex flex-wrap gap-2">
                ${FOCUS_OPTIONS.map(
                  (opt) => `
                  <label class="inline-flex items-center gap-2 min-h-[44px] sm:min-h-[40px] px-3 rounded-lg border border-hairline bg-mist text-xs text-ocean-navy cursor-pointer">
                    <input type="checkbox" name="ws-focus" value="${escapeHtml(opt)}" ${focusSet.has(opt) ? "checked" : ""} class="w-4 h-4 accent-blue-600" />
                    <span>${escapeHtml(opt)}</span>
                  </label>`
                ).join("")}
              </div>
            </fieldset>
            <button type="submit" ${state.profileSaving ? "disabled" : ""} class="btn-tactile w-full min-h-[44px] rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold">
              ${state.profileSaving ? "Saving Preferences…" : "Save Workspace Preferences"}
            </button>
          </form>

          <!-- DPDP Act 2023 / GDPR Data Portability & Erasure Controls -->
          <div class="pt-4 border-t border-hairline space-y-3 text-xs">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display font-bold text-sm text-ocean-navy">Privacy &amp; Data Rights (DPDP / GDPR)</h3>
              <button type="button" data-open-compliance class="min-h-[44px] sm:min-h-[34px] px-1 text-brand font-semibold hover:underline">View Policy</button>
            </div>
            <p class="text-slate-600 leading-relaxed">
              Export all your saved profile &amp; audit records as JSON anytime, or permanently erase your account from ClearPort.
            </p>
            <div class="flex flex-wrap gap-2">
              <button type="button" id="ws-export-data" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-hairline bg-white hover:border-brand text-ocean-navy font-semibold">
                Export My Data (JSON)
              </button>
              ${
                u.is_demo
                  ? `<span class="inline-flex items-center min-h-[38px] px-3 rounded-lg bg-mist border border-hairline text-slate-500">Shared Demo Account (erasure disabled)</span>`
                  : `<button type="button" id="ws-delete-account-open" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-800 font-semibold">Delete Account &amp; Data</button>`
              }
            </div>
          </div>
        </section>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Root Render & Event Wiring
// ---------------------------------------------------------------------------

function syncPortsGlobeUiInPlace(root, { flyTo = false } = {}) {
  const rf = state.routeIntelForm;
  const cor = resolveActiveCorridor(rf.origin_port, rf.destination_port);
  const activeLaneId = `${cor.origin}-${cor.dest}`;
  const isReroute = state.globeRouteMode === "reroute";
  const calc = computeClientDemurrage(rf);
  const dStr = `${rf.delay_days}d`;

  const origEl = root.querySelector("#ti-origin");
  if (origEl && origEl.value !== rf.origin_port) origEl.value = rf.origin_port;
  const destEl = root.querySelector("#ti-dest");
  if (destEl && destEl.value !== rf.destination_port) destEl.value = rf.destination_port;
  const delayInput = root.querySelector("#ti-delay-days");
  if (delayInput) delayInput.value = String(rf.delay_days);

  const setText = (sel, txt) => {
    const el = root.querySelector(sel);
    if (el) el.textContent = txt;
  };
  setText("#ti-delay-val", dStr);
  setText("#ti-dem-days-lbl", dStr);
  setText("#ti-det-days-lbl", dStr);
  setText("#ti-calc-dem", fmtInrExact(calc.demurrageInr));
  setText("#ti-calc-det", fmtInrExact(calc.detentionInr));
  setText("#ti-calc-pen", fmtInrExact(calc.penaltyInr));
  setText("#ti-calc-total", `${fmtInrExact(calc.totalInr)} (~${fmtMoneyWhole(calc.totalUsd, "USD")})`);
  setText("#globe-delay-days-lbl", dStr);
  setText("#globe-live-exposure", fmtInr(calc.totalInr));
  setText("#globe-corridor-pill", `${cor.origin} → ${cor.dest}`);

  const lanePill = root.querySelector("#globe-lane-pill");
  if (lanePill) {
    lanePill.textContent = isReroute ? cor.rerouteLabel : cor.primaryLabel;
    lanePill.classList.toggle("border-amber-400/50", isReroute);
    lanePill.classList.toggle("text-amber-200", isReroute);
    lanePill.classList.toggle("border-sky-400/35", !isReroute);
    lanePill.classList.toggle("text-sky-200", !isReroute);
  }

  setText("#globe-primary-lbl", cor.primaryLabel);
  setText("#globe-primary-days", `${cor.primaryDays}d`);
  setText("#globe-primary-nm", `${cor.primaryNm} · Standard routing`);
  setText("#globe-reroute-lbl", cor.rerouteLabel);
  setText("#globe-reroute-days", `${cor.rerouteDays}d (+${cor.rerouteDeltaDays}d)`);
  setText("#globe-reroute-nm", `${cor.rerouteNm} · Avoids chokepoint disruption`);

  const primBtn = root.querySelector('[data-globe-route-mode="primary"]');
  if (primBtn) {
    primBtn.setAttribute("aria-pressed", String(!isReroute));
    primBtn.className = `btn-tactile text-left p-3 rounded-lg border transition-colors ${
      !isReroute ? "bg-brand/25 border-sky-400 text-white" : "bg-white/5 border-white/10 text-slate-300 hover:border-white/30"
    }`;
  }
  const rerBtn = root.querySelector('[data-globe-route-mode="reroute"]');
  if (rerBtn) {
    rerBtn.setAttribute("aria-pressed", String(isReroute));
    rerBtn.className = `btn-tactile text-left p-3 rounded-lg border transition-colors ${
      isReroute ? "bg-amber-600/25 border-amber-400 text-white" : "bg-white/5 border-white/10 text-slate-300 hover:border-white/30"
    }`;
  }

  root.querySelectorAll("[data-globe-corridor]").forEach((btn) => {
    const active = btn.dataset.globeCorridor === activeLaneId;
    btn.className = `btn-tactile min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg text-[11px] font-mono border transition-colors ${
      active ? "bg-brand border-sky-300 text-white font-semibold" : "bg-white/5 border-white/15 text-slate-200 hover:border-sky-400/60"
    }`;
  });

  if (flyTo && state.globeDetail.open) {
    syncLocalPlaceDetailOverlay(false);
  }

  if (threeScenesModule) {
    threeScenesModule.updateActiveMaritimeGlobe({
      originPort: rf.origin_port,
      destPort: rf.destination_port,
      routeMode: state.globeRouteMode,
      riskLevel: state.routeIntelResult?.overall_risk_level || "MODERATE",
      fleetShipments: getCombinedFleetShipments(),
      activeShipmentId: state.fleet.activeId || null,
      showAllFleet: state.globeShowFleet,
      flyTo,
    });
  }
}

function getTrackerRenderContext() {
  const report = state.report;
  const eff = getEffectiveMetrics();
  if (!report || !eff) return null;
  const c = deriveCorridor(report);
  const stages = buildLifecycleStages(report, eff, c);
  const liveDem = computeClientDemurrage(state.routeIntelForm);
  const activeRole = VALID_ROLES.has(state.role) ? state.role : "seller";
  const allFleet = getCombinedFleetShipments();
  const kpis = computeFleetKpis(allFleet);
  const activeShp = getActiveFleetShipment();
  const isLinkedSample = !activeShp || activeShp.is_linked_sample;
  const filteredFleet = getFilteredFleetList();
  const stageIdx = Math.max(0, Math.min(6, Number(state.trackerStage ?? 1)));
  const activeStage = stages[stageIdx] || stages[1];
  const insights = buildStageDeepInsights(activeStage, activeShp, eff, c, liveDem);
  const activeCor = resolveActiveCorridor(
    activeShp?.origin_port || c.originRaw,
    activeShp?.dest_port || c.destRaw
  );
  const plGrossKg = Number(activeShp?.pl_gross_kg ?? report.extracted_bundle?.packing_list?.gross_weight_kg ?? c.grossWeightKg ?? 4820);
  const blGrossKg = Number(activeShp?.bl_gross_kg ?? report.extracted_bundle?.bill_of_lading?.gross_weight_kg ?? plGrossKg);
  const weightDeltaKg = Math.abs(plGrossKg - blGrossKg);
  const docsClean = isLinkedSample ? eff.status === "CLEAR" : activeShp?.status === "CLEARED" || weightDeltaKg <= 0.5;
  const sealKey = isLinkedSample ? c.lcNumber : activeShp.lc_number || activeShp.shipment_code;
  const rfidSealed = isManualStepDone(sealKey, "s2_eseal", !isLinkedSample && Number(activeShp?.current_stage_idx ?? 0) >= 2);
  return {
    report,
    eff,
    c,
    stages,
    liveDem,
    activeRole,
    allFleet,
    kpis,
    activeShp,
    isLinkedSample,
    filteredFleet,
    stageIdx,
    activeStage,
    insights,
    activeCor,
    plGrossKg,
    blGrossKg,
    weightDeltaKg,
    docsClean,
    rfidSealed,
  };
}

function syncTrackerUiInPlace(
  root,
  { update3d = true, flyTo = false, stageOnly = false, refreshFleet = true, refreshKpis = true, refreshSummary = true } = {}
) {
  if (!root || !root.querySelector("#tracker-command-theater")) return;
  const ctx = getTrackerRenderContext();
  if (!ctx) return;

  const {
    report,
    eff,
    c,
    stages,
    liveDem,
    activeRole,
    allFleet,
    kpis,
    activeShp,
    isLinkedSample,
    filteredFleet,
    stageIdx,
    activeStage,
    insights,
    activeCor,
    plGrossKg,
    blGrossKg,
    weightDeltaKg,
    docsClean,
    rfidSealed,
  } = ctx;

  const setText = (sel, val) => {
    const el = root.querySelector(sel);
    if (el) el.textContent = val;
  };

  if (refreshKpis) {
    setText("#kpi-fleet-total", String(kpis.total));
    setText("#kpi-fleet-value", fmtMoneyWhole(kpis.totalValue, "USD"));
    setText("#kpi-fleet-action", String(kpis.actionCount));
    setText("#kpi-fleet-ready", `avg ${kpis.avgReady}% ready`);
    setText("#kpi-fleet-savings", fmtMoneyWhole(kpis.totalSavings, "USD"));
    const actCard = root.querySelector("#kpi-fleet-action-card");
    if (actCard) {
      actCard.className = `card-surface px-4 py-3.5 ${kpis.actionCount > 0 ? "border-red-200 bg-red-50/30" : "border-emerald-200 bg-emerald-50/30"}`;
    }
    const actLbl = root.querySelector("#kpi-fleet-action-lbl");
    if (actLbl) {
      actLbl.className = `text-[11px] font-medium ${kpis.actionCount > 0 ? "text-red-700" : "text-emerald-700"} block`;
    }
    const actVal = root.querySelector("#kpi-fleet-action");
    if (actVal) {
      actVal.className = `font-display font-bold text-2xl tabular-nums ${kpis.actionCount > 0 ? "text-red-700" : "text-emerald-700"}`;
    }
    const filterLabels = {
      ALL: `All (${allFleet.length})`,
      ACTION_REQUIRED: `Action Needed (${kpis.actionCount})`,
      FACTORY: "Factory & Origin",
      IN_TRANSIT: `At Sea (${kpis.transitCount})`,
      CLEARED: `Cleared (${kpis.clearedCount})`,
    };
    root.querySelectorAll("[data-fleet-filter]").forEach((b) => {
      const key = b.dataset.fleetFilter || "ALL";
      if (filterLabels[key]) b.textContent = filterLabels[key];
    });
    setText("#tracker-fleet-overlay-btn", `All Fleet (${allFleet.length})`);
  }

  if (refreshFleet) {
    const grid = root.querySelector("#fleet-cards-grid");
    if (grid) {
      grid.innerHTML = renderFleetCardsHtml(filteredFleet, activeShp);
      bindSharedActionHandlers(grid);
    }
  }

  // Theater Header & HUD badges
  setText("#tracker-header-code", activeShp?.shipment_code || c.lcNumber);
  setText("#tracker-header-route", `${activeShp?.factory_location || "Chakan MIDC, Pune"} → ${activeCor.origin} → ${activeCor.dest}`);
  setText(
    "#tracker-header-meta",
    `${activeShp?.container_number || "MSKU 904821 4"} · ${activeShp?.vessel_name || c.carrier} · ${fmtMoneyWhole(activeShp?.value_usd || c.amount, "USD")} (${activeShp?.incoterm || c.incotermCode})`
  );
  setText("#tracker-hud-stage", `${activeStage.stageNum}. ${FLEET_STAGE_SHORT[stageIdx]}`);
  const localBtn = root.querySelector("#tracker-local-map-btn");
  if (localBtn) {
    const activeOriginCode = activeShp?.origin_code || c.originCode || "INNSA";
    localBtn.dataset.openLocalPlace =
      stageIdx <= 1
        ? `FACTORY:${activeOriginCode}`
        : stageIdx <= 3
        ? activeOriginCode
        : stageIdx === 4
        ? state.globeRouteMode === "reroute"
          ? "CAPE"
          : "SUEZ"
        : activeShp?.dest_code || c.destCode || "NLRTM";
  }
  if (state.globeDetail.open && state.trackerTheaterMode === "globe") {
    const activeOriginCode = activeShp?.origin_code || c.originCode || "INNSA";
    const stagePlace =
      stageIdx <= 1
        ? `FACTORY:${activeOriginCode}`
        : stageIdx <= 3
        ? activeOriginCode
        : stageIdx === 4
        ? state.globeRouteMode === "reroute"
          ? "CAPE"
          : "SUEZ"
        : activeShp?.dest_code || c.destCode || "NLRTM";
    if (stageOnly) {
      syncLocalPlaceDetailOverlay(true, stagePlace);
    }
  }
  const hudReady = root.querySelector("#tracker-hud-ready");
  if (hudReady) {
    hudReady.textContent = `${insights.readinessPct}% Ready`;
    hudReady.className = `hidden sm:inline-flex px-2.5 py-1 rounded-full bg-slate-950/90 border ${
      insights.readinessPct >= 85 ? "border-emerald-400/50 text-emerald-300" : "border-amber-400/50 text-amber-200"
    } text-[11px] font-mono font-semibold`;
  }
  setText("#tracker-hud-container", activeShp?.container_number || "MSKU 904821 4");
  const hudVgm = root.querySelector("#tracker-hud-vgm");
  if (hudVgm) {
    hudVgm.textContent = weightDeltaKg > 0.5 ? `SOLAS VGM Δ ${weightDeltaKg.toFixed(0)} kg` : "SOLAS VGM Verified";
    hudVgm.className = `hidden sm:inline-flex px-2.5 py-1 rounded-full bg-slate-950/90 border ${
      weightDeltaKg > 0.5 ? "border-red-400/60 text-red-200" : "border-emerald-400/60 text-emerald-200"
    } text-[11px] font-mono font-semibold`;
  }
  setText("#tracker-hud-pl", `${plGrossKg.toLocaleString("en-US")} kg`);
  setText("#tracker-hud-bl", `${blGrossKg.toLocaleString("en-US")} kg`);

  // Docked 7-stage rail buttons inside Command Theater
  const theaterEl = root.querySelector("#tracker-command-theater");
  theaterEl?.querySelectorAll("[data-theater-stage]").forEach((btn) => {
    const idx = Number(btn.dataset.theaterStage || 0);
    btn.setAttribute("aria-pressed", String(idx === stageIdx));
    const dot = btn.querySelector("span.rounded-full");
    if (dot && stages[idx]) {
      const st = stages[idx];
      const dotCls =
        st.state === "done" || (!isLinkedSample && idx < Number(activeShp?.current_stage_idx ?? 1))
          ? "bg-emerald-400"
          : st.state === "hold" && isLinkedSample
          ? "bg-red-500"
          : idx === Number(activeShp?.current_stage_idx ?? 1)
          ? "bg-sky-400"
          : "bg-slate-500";
      dot.className = `w-2 h-2 rounded-full ${dotCls}`;
    }
  });

  // Update Focused 4-Tab Inspector in place
  const inspectorPanel = root.querySelector("#tracker-inspector-panel");
  if (inspectorPanel) {
    inspectorPanel.innerHTML = renderTrackerInspectorInnerHtml(
      activeStage,
      stageIdx,
      insights,
      activeShp,
      isLinkedSample,
      activeRole,
      activeCor,
      liveDem
    );
    bindSharedActionHandlers(inspectorPanel);
  }

  // Update Unified Summary Card in place
  if (refreshSummary) {
    const summaryPanel = root.querySelector("#tracker-summary-panel");
    if (summaryPanel) {
      summaryPanel.innerHTML = renderTrackerSummaryInnerHtml(
        activeShp,
        isLinkedSample,
        report,
        eff,
        c,
        plGrossKg,
        weightDeltaKg,
        rfidSealed,
        docsClean
      );
      bindSharedActionHandlers(summaryPanel);
    }
  }

  // Update live WebGL scene in place with ZERO context teardown
  if (update3d && threeScenesModule) {
    if (state.trackerTheaterMode === "globe") {
      if (stageOnly) {
        threeScenesModule.controlActiveMaritimeGlobe("focus-stage", stageIdx);
      } else {
        threeScenesModule.updateActiveMaritimeGlobe({
          originPort: activeShp?.origin_port || c.originRaw,
          destPort: activeShp?.dest_port || c.destRaw,
          routeMode: state.globeRouteMode,
          riskLevel: state.routeIntelResult?.overall_risk_level || "MODERATE",
          fleetShipments: allFleet,
          activeShipmentId: activeShp?.id || null,
          showAllFleet: state.globeShowFleet,
          flyTo,
          focusStageIdx: stageIdx,
        });
      }
    } else {
      const hasWeightBlocker = isLinkedSample
        ? Boolean(eff && eff.active.some((d) => d.id === "UCP-006A" || d.id === "UCP-006C"))
        : weightDeltaKg > 0.5;
      const hasPkgBlocker = isLinkedSample ? Boolean(eff && eff.active.some((d) => d.id === "UCP-006B")) : false;
      threeScenesModule.updateActiveContainerTwin({
        viewMode: state.containerViewMode,
        containerNumber: activeShp?.container_number || "MSKU 904821 4",
        packages: Number(activeShp?.packages || c.packages || 30),
        plGrossKg,
        blGrossKg: hasWeightBlocker ? blGrossKg : plGrossKg,
        weightMismatch: hasWeightBlocker,
        packageMismatch: hasPkgBlocker,
        rfidSealed,
        docsClean,
      });
    }
  }
}

function switchTrackerTheaterModeInPlace(root, nextModeRaw, presetRaw = null, { scrollIntoView = false } = {}) {
  if (!root) return;
  const theaterEl = root.querySelector("#tracker-command-theater");
  const viewport = root.querySelector("#tracker-theater-viewport");
  if (!theaterEl || !viewport) return;

  const nextMode = nextModeRaw === "container" ? "container" : "globe";
  const validPresets = new Set(["xray", "vgm", "solid"]);
  const preset = presetRaw && validPresets.has(presetRaw) ? presetRaw : null;
  if (preset) state.containerViewMode = preset;

  if (scrollIntoView && !document.fullscreenElement) {
    theaterEl.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  }

  if (state.trackerTheaterMode === nextMode) {
    if (nextMode === "container" && preset) {
      if (threeScenesModule) threeScenesModule.controlActiveContainerTwin("mode", state.containerViewMode);
      viewport.querySelectorAll("[data-container-mode]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.containerMode === state.containerViewMode));
      });
    }
    return;
  }

  const ctx = getTrackerRenderContext();
  if (!ctx) return;

  state.trackerTheaterMode = nextMode;
  state.globeDetail = { open: false, placeCode: null, selectedStopId: null };
  teardownThreeScenesIfLoaded();

  theaterEl.querySelectorAll("[data-theater-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.theaterMode === nextMode));
  });
  const overlayBtn = theaterEl.querySelector("#tracker-fleet-overlay-btn");
  if (overlayBtn) overlayBtn.classList.toggle("hidden", nextMode !== "globe");

  viewport.innerHTML = renderTrackerTheaterViewportHtml(
    ctx.activeShp,
    ctx.activeStage,
    ctx.stageIdx,
    ctx.insights,
    ctx.c,
    ctx.plGrossKg,
    ctx.blGrossKg,
    ctx.weightDeltaKg
  );
  bindSharedActionHandlers(viewport);
  mountActiveThreeScenes(root);
}

async function mountActiveThreeScenes(root) {
  const portsGlobeHost = root.querySelector("#ports-globe-canvas");
  const trackerGlobeHost = root.querySelector("#tracker-globe-canvas");
  const globeHost = portsGlobeHost || trackerGlobeHost;
  const containerHost = root.querySelector("#tracker-container-canvas");
  if (!globeHost && !(containerHost && state.report)) return;

  const seq = ++threeMountSeq;
  let mod;
  try {
    mod = await loadThreeScenes();
  } catch (err) {
    console.warn("ClearPort 3D module failed to load:", err);
    if (globeHost) {
      globeHost.innerHTML = `<div class="w-full h-full flex items-center justify-center p-6 text-center text-xs text-slate-300">3D Globe unavailable offline — all corridor and demurrage controls remain active.</div>`;
    }
    if (containerHost) {
      containerHost.innerHTML = `<div class="w-full h-full flex items-center justify-center p-5 text-center text-xs text-slate-300">3D Container preview unavailable — live SOLAS VGM figures remain active.</div>`;
    }
    return;
  }

  if (seq !== threeMountSeq) return;

  const allFleet = getCombinedFleetShipments();
  const activeShp = getActiveFleetShipment();

  if (globeHost && globeHost.isConnected) {
    const isPortsView = Boolean(portsGlobeHost);
    const rf = state.routeIntelForm;
    const originPort = isPortsView ? rf.origin_port : activeShp?.origin_port || rf.origin_port;
    const destPort = isPortsView ? rf.destination_port : activeShp?.dest_port || rf.destination_port;

    const handle = mod.mountMaritimeGlobe(globeHost, {
      originPort,
      destPort,
      routeMode: state.globeRouteMode,
      riskLevel: state.routeIntelResult?.overall_risk_level || "MODERATE",
      fleetShipments: allFleet,
      activeShipmentId: activeShp?.id || null,
      showAllFleet: state.globeShowFleet,
      focusStageIdx: isPortsView ? null : state.trackerStage,
      onSelectShipment: (shipmentId) => {
        syncLocalPlaceDetailOverlay(false);
        selectFleetShipment(shipmentId, { switchStage: !isPortsView });
      },
      onZoomDetailChange: ({ open, placeCode }) => {
        syncLocalPlaceDetailOverlay(open, placeCode);
      },
      onSelectPort: (port) => {
        const viewRoot = document.getElementById("view-root");
        if (!viewRoot) return;
        if (!isPortsView) {
          if (port.role === "factory") state.trackerStage = 1;
          else if (port.role === "origin") state.trackerStage = 3;
          else if (port.role === "dest") state.trackerStage = 5;
          else state.trackerStage = 4;
          syncTrackerUiInPlace(viewRoot, {
            update3d: false,
            refreshFleet: false,
            refreshKpis: false,
          });
          syncLocalPlaceDetailOverlay(true, port.code);
          return;
        }
        if (port.code === "CAPE") {
          const cor = resolveActiveCorridor(state.routeIntelForm.origin_port, state.routeIntelForm.destination_port);
          state.globeRouteMode = "reroute";
          state.routeIntelForm.delay_days = cor.rerouteDeltaDays;
          syncPortsGlobeUiInPlace(viewRoot, { flyTo: false });
          syncLocalPlaceDetailOverlay(true, "CAPE");
          return;
        }
        if (port.code === "SUEZ") {
          state.globeRouteMode = "primary";
          state.routeIntelForm.delay_days = 5;
          syncPortsGlobeUiInPlace(viewRoot, { flyTo: false });
          syncLocalPlaceDetailOverlay(true, "SUEZ");
          return;
        }
        if (port.role === "factory") {
          syncLocalPlaceDetailOverlay(true, port.code);
          return;
        }
        if (port.role === "origin") {
          state.routeIntelForm.origin_port = port.label;
          syncPortsGlobeUiInPlace(viewRoot, { flyTo: false });
          syncLocalPlaceDetailOverlay(true, port.code);
        } else if (port.role === "dest") {
          state.routeIntelForm.destination_port = port.label;
          syncPortsGlobeUiInPlace(viewRoot, { flyTo: false });
          syncLocalPlaceDetailOverlay(true, port.code);
        }
      },
    });
    if (handle && handle.isPaused()) {
      root.querySelectorAll('[data-globe-ctrl="toggle-pause"]').forEach((b) => {
        b.setAttribute("aria-pressed", "true");
        b.textContent = "Play";
      });
    }
  }

  if (containerHost && containerHost.isConnected && state.report) {
    const eff = getEffectiveMetrics();
    const c = deriveCorridor(state.report);
    const isLinked = !activeShp || activeShp.is_linked_sample;
    const plGrossKg = Number(activeShp?.pl_gross_kg ?? state.report.extracted_bundle?.packing_list?.gross_weight_kg ?? c.grossWeightKg ?? 0);
    const blGrossKg = Number(activeShp?.bl_gross_kg ?? state.report.extracted_bundle?.bill_of_lading?.gross_weight_kg ?? plGrossKg);
    const hasWeightBlocker = isLinked
      ? Boolean(eff && eff.active.some((d) => d.id === "UCP-006A" || d.id === "UCP-006C"))
      : Math.abs(plGrossKg - blGrossKg) > 0.5;
    const hasPkgBlocker = isLinked ? Boolean(eff && eff.active.some((d) => d.id === "UCP-006B")) : false;
    const sealKey = isLinked ? c.lcNumber : activeShp.lc_number || activeShp.shipment_code;
    const handle = mod.mountContainerTwin(containerHost, {
      viewMode: state.containerViewMode,
      containerNumber: activeShp?.container_number || "MSKU 904821 4",
      packages: Number(activeShp?.packages || c.packages || 30),
      plGrossKg,
      blGrossKg: hasWeightBlocker ? blGrossKg : plGrossKg,
      weightMismatch: hasWeightBlocker,
      packageMismatch: hasPkgBlocker,
      rfidSealed: isManualStepDone(sealKey, "s2_eseal", !isLinked && Number(activeShp?.current_stage_idx ?? 0) >= 2),
      docsClean: isLinked ? Boolean(eff && eff.status === "CLEAR") : !hasWeightBlocker && activeShp?.status === "CLEARED",
    });
    if (handle && handle.isPaused()) {
      root.querySelectorAll('[data-container-ctrl="toggle-pause"]').forEach((b) => {
        b.setAttribute("aria-pressed", "true");
        b.textContent = "Play";
      });
    }
  }
}

function render() {
  const root = document.getElementById("view-root");
  if (!root) return;
  teardownThreeScenesIfLoaded();
  const globalErr =
    state.errorMsg && state.route !== "/workbench"
      ? `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4"><div role="alert" class="p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-900 text-xs sm:text-sm flex items-center justify-between gap-3"><span>${escapeHtml(state.errorMsg)}</span><button type="button" id="global-err-dismiss" class="btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-red-200 bg-white text-red-900 text-xs font-semibold">Dismiss</button></div></div>`
      : "";

  if (state.route === "/tracker") root.innerHTML = globalErr + viewTracker();
  else if (state.route === "/workbench") root.innerHTML = viewWorkbench();
  else if (state.route === "/ports" || state.route === "/trade-intel") root.innerHTML = globalErr + viewPorts();
  else if (state.route === "/savings") root.innerHTML = globalErr + viewSavings();
  else if (state.route === "/workspace") root.innerHTML = globalErr + viewWorkspace();
  else if (isDeveloperRoute(state.route)) root.innerHTML = globalErr + viewDevelopers();
  else root.innerHTML = globalErr + viewOverview();

  bindDynamicHandlers(root);
  mountActiveThreeScenes(root);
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

function onOnce(el, event, fn, key = event) {
  if (!el) return;
  const flag = `cpBound_${key}`;
  if (el.dataset[flag]) return;
  el.dataset[flag] = "1";
  el.addEventListener(event, fn);
}

function bindSharedActionHandlers(scope) {
  if (!scope) return;
  const getViewRoot = () => document.getElementById("view-root");

  scope.querySelectorAll("[data-nav]").forEach((el) => {
    onOnce(el, "click", (e) => {
      e.preventDefault();
      setRoute(el.getAttribute("data-nav"));
    });
  });

  scope.querySelectorAll("[data-quick-scenario]").forEach((btn) => {
    onOnce(btn, "click", () => loadSamplePacket(btn.dataset.quickScenario));
  });

  scope.querySelectorAll("[data-download-pdf]").forEach((btn) => {
    onOnce(btn, "click", downloadAuditPdfReport);
  });

  scope.querySelectorAll("[data-manual-step]").forEach((chk) => {
    onOnce(chk, "change", () => {
      const stepId = chk.dataset.manualStep;
      const c = deriveCorridor(state.report);
      const activeShp = getActiveFleetShipment();
      const stepKey = !activeShp || activeShp.is_linked_sample ? c.lcNumber : activeShp.lc_number || activeShp.shipment_code;
      const def = chk.dataset.manualDefault === "1";
      toggleManualStep(stepKey, stepId, def);
      const viewRoot = getViewRoot();
      if (state.route === "/tracker" && viewRoot && viewRoot.querySelector("#tracker-command-theater")) {
        syncTrackerUiInPlace(viewRoot, {
          update3d: true,
          flyTo: false,
          stageOnly: false,
          refreshFleet: false,
          refreshKpis: false,
        });
      } else {
        render();
      }
      document.getElementById("view-root")?.querySelector(`[data-manual-step="${CSS.escape(stepId)}"]`)?.focus();
    });
  });

  scope.querySelectorAll("[data-stage-primary-cta]").forEach((btn) => {
    onOnce(btn, "click", () => {
      if (!state.report) return;
      const idx = Number(btn.dataset.stagePrimaryCta || 0);
      const eff = getEffectiveMetrics();
      const c = deriveCorridor(state.report);
      const stages = buildLifecycleStages(state.report, eff, c);
      stages[idx]?.ctaAction();
    });
  });

  scope.querySelectorAll("[data-open-stage-pdf]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const targetKey = btn.dataset.openStagePdf || "01_Letter_of_Credit.pdf";
      const docs = getActiveDocumentList();
      const matched = docs.find((d) => d.key === targetKey);
      state.activePdfFile = matched ? matched.key : docs[0]?.key || targetKey;
      state.workbenchTab = "pdf";
      setRoute("/workbench");
    });
  });

  scope.querySelectorAll("[data-jump-wb-tab]").forEach((btn) => {
    onOnce(btn, "click", () => {
      state.workbenchTab = btn.dataset.jumpWbTab;
      setRoute("/workbench");
    });
  });

  scope.querySelectorAll("[data-fix-inline]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const id = btn.dataset.fixInline;
      state.workbenchTab = "reaudit";
      const focusMap = {
        "UCP-001": "#ra-bl-date",
        "UCP-004B": "#ra-inv-amt",
        "UCP-005": "#ra-inv-goods",
        "UCP-006A": "#ra-bl-wt",
        "UCP-006B": "#ra-bl-pkgs",
        "UCP-006C": "#ra-inv-wt",
        "UCP-007D": "#ra-bl-freight",
        "UCP-007E": "#ra-clean",
        "IND-001": "#ra-inv-hs",
        "IND-001A": "#ra-inv-hs",
        "IND-002": "#ra-rodtep",
      };
      const focusTarget = () => {
        document.getElementById("view-root")?.querySelector(focusMap[id] || "#ra-bl-date")?.focus();
      };
      if (state.route !== "/workbench") {
        setRoute("/workbench", { onAfterRender: focusTarget });
      } else {
        render();
        focusTarget();
      }
    });
  });

  scope.querySelectorAll("[data-open-copilot]").forEach((btn) => {
    onOnce(btn, "click", () => openCopilotDialog());
  });

  scope.querySelectorAll("[data-ask-ai]").forEach((btn) => {
    onOnce(btn, "click", () => openCopilotDialog(btn.dataset.askAi, { autoSend: true }));
  });

  scope.querySelectorAll("[data-select-shipment]").forEach((btn) => {
    onOnce(btn, "click", () => selectFleetShipment(btn.dataset.selectShipment));
  });

  scope.querySelectorAll("[data-delete-shipment]").forEach((btn) => {
    onOnce(btn, "click", (e) => {
      e.stopPropagation();
      deleteFleetShipment(btn.dataset.deleteShipment);
    });
  });

  scope.querySelectorAll("[data-theater-mode]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const viewRoot = getViewRoot();
      const nextMode = btn.dataset.theaterMode === "container" ? "container" : "globe";
      const preset = btn.dataset.containerPreset || null;
      switchTrackerTheaterModeInPlace(viewRoot, nextMode, preset, {
        scrollIntoView: Boolean(preset),
      });
    });
  });

  scope.querySelectorAll("[data-theater-stage]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const idx = Math.max(0, Math.min(6, Number(btn.dataset.theaterStage || 0)));
      state.trackerStage = idx;
      const viewRoot = getViewRoot();
      if (viewRoot && viewRoot.querySelector("#tracker-command-theater")) {
        syncTrackerUiInPlace(viewRoot, {
          update3d: true,
          flyTo: true,
          stageOnly: true,
          refreshFleet: false,
          refreshKpis: false,
        });
      } else {
        render();
      }
    });
  });

  const tabButtons = Array.from(scope.querySelectorAll("[data-inspector-tab]"));
  tabButtons.forEach((btn, idx) => {
    onOnce(btn, "click", () => {
      const tab = btn.dataset.inspectorTab || "steps";
      state.trackerInspectorTab = tab;
      const viewRoot = getViewRoot();
      if (viewRoot && viewRoot.querySelector("#tracker-command-theater")) {
        syncTrackerUiInPlace(viewRoot, {
          update3d: false,
          refreshFleet: false,
          refreshKpis: false,
          refreshSummary: false,
        });
      } else {
        render();
      }
      document.getElementById("view-root")?.querySelector(`[data-inspector-tab="${CSS.escape(tab)}"]`)?.focus();
    });
    onOnce(btn, "keydown", (e) => {
      const keys = ["steps", "risks", "savings", "regulations"];
      let nextIdx = -1;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % keys.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + keys.length) % keys.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = keys.length - 1;
      if (nextIdx < 0) return;
      e.preventDefault();
      const nextKey = keys[nextIdx];
      state.trackerInspectorTab = nextKey;
      const viewRoot = getViewRoot();
      if (viewRoot && viewRoot.querySelector("#tracker-command-theater")) {
        syncTrackerUiInPlace(viewRoot, {
          update3d: false,
          refreshFleet: false,
          refreshKpis: false,
          refreshSummary: false,
        });
      }
      document.getElementById("view-root")?.querySelector(`[data-inspector-tab="${CSS.escape(nextKey)}"]`)?.focus();
    }, "keydown");
  });

  scope.querySelectorAll("[data-globe-ctrl]").forEach((btn) => {
    onOnce(btn, "click", () => {
      if (!threeScenesModule) return;
      const action = btn.dataset.globeCtrl;
      const res = threeScenesModule.controlActiveMaritimeGlobe(action);
      if (action === "toggle-pause" && typeof res === "boolean") {
        btn.setAttribute("aria-pressed", String(res));
        btn.textContent = res ? "Play" : "Pause";
      }
    });
  });

  scope.querySelectorAll("[data-open-local-place]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const code = btn.dataset.openLocalPlace;
      if (!code) return;
      if (threeScenesModule) {
        threeScenesModule.controlActiveMaritimeGlobe("focus-place", { code, opts: { openDetail: true } });
      } else {
        syncLocalPlaceDetailOverlay(true, code);
      }
    });
  });

  scope.querySelectorAll("[data-local-stop]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const stopId = btn.dataset.localStop;
      if (!stopId || !state.globeDetail.placeCode) return;
      syncLocalPlaceDetailOverlay(true, state.globeDetail.placeCode, { selectedStopId: stopId });
    });
  });

  scope.querySelectorAll("[data-zoom-out-earth]").forEach((btn) => {
    onOnce(btn, "click", () => {
      if (threeScenesModule) {
        threeScenesModule.controlActiveMaritimeGlobe("zoom-out-earth");
      } else {
        syncLocalPlaceDetailOverlay(false);
      }
    });
  });

  scope.querySelectorAll("[data-local-toggle-reroute]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const nextMode = btn.dataset.localToggleReroute === "reroute" ? "reroute" : "primary";
      state.globeRouteMode = nextMode;
      const viewRoot = getViewRoot();
      if (state.route === "/ports" || state.route === "/trade-intel") {
        const cor = resolveActiveCorridor(state.routeIntelForm.origin_port, state.routeIntelForm.destination_port);
        state.routeIntelForm.delay_days = nextMode === "reroute" ? cor.rerouteDeltaDays : 5;
        syncPortsGlobeUiInPlace(viewRoot, { flyTo: false });
      } else if (viewRoot) {
        syncTrackerUiInPlace(viewRoot, { update3d: true, flyTo: false, refreshFleet: false, refreshKpis: false });
      }
      if (threeScenesModule) {
        threeScenesModule.controlActiveMaritimeGlobe("zoom-out-earth");
      } else {
        syncLocalPlaceDetailOverlay(false);
      }
      showToast(nextMode === "reroute" ? "Switched corridor to Cape of Good Hope (+12d)." : "Switched corridor to Primary Suez lane.", "info");
    });
  });

  scope.querySelectorAll(".local-map-overlay").forEach((ov) => {
    onOnce(ov, "wheel", (e) => {
      const fitsWithoutScroll = ov.scrollHeight <= ov.clientHeight + 4;
      if (e.deltaY > 24 && (fitsWithoutScroll || e.ctrlKey)) {
        e.preventDefault();
        if (threeScenesModule) {
          threeScenesModule.controlActiveMaritimeGlobe("zoom-out-earth");
        } else {
          syncLocalPlaceDetailOverlay(false);
        }
      }
    }, "wheel");
  });

  scope.querySelectorAll("[data-container-mode]").forEach((btn) => {
    onOnce(btn, "click", () => {
      const mode = btn.dataset.containerMode || "xray";
      state.containerViewMode = mode;
      if (threeScenesModule) threeScenesModule.controlActiveContainerTwin("mode", mode);
      const containerScope = btn.closest("#tracker-theater-viewport") || scope;
      containerScope.querySelectorAll("[data-container-mode]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.containerMode === mode));
      });
    });
  });

  scope.querySelectorAll("[data-container-ctrl]").forEach((btn) => {
    onOnce(btn, "click", () => {
      if (!threeScenesModule) return;
      const action = btn.dataset.containerCtrl;
      const res = threeScenesModule.controlActiveContainerTwin(action);
      if (action === "toggle-pause" && typeof res === "boolean") {
        btn.setAttribute("aria-pressed", String(res));
        btn.textContent = res ? "Play" : "Pause";
      }
    });
  });

  onOnce(scope.querySelector("#tracker-advance-stage"), "click", advanceActiveFleetStage);
}

function bindDynamicHandlers(root) {
  bindSharedActionHandlers(root);

  root.querySelectorAll("[data-set-role]").forEach((btn) => {
    btn.addEventListener("click", () => setRole(btn.dataset.setRole));
  });

  const scrollSmoothOpts = () => ({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "start",
  });

  root.querySelectorAll("[data-open-stage]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.openStage || 0);
      state.trackerStage = idx;
      setRoute("/tracker", {
        scrollTop: false,
        onAfterRender: () => {
          document.getElementById("tracker-command-theater")?.scrollIntoView(scrollSmoothOpts());
        },
      });
    });
  });

  root.querySelectorAll("[data-open-compliance]").forEach((btn) => {
    btn.addEventListener("click", openComplianceDialog);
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
  if (fileInput) {
    fileInput.addEventListener("change", (e) => {
      addIncoming(e.target.files);
      e.target.value = "";
    });
  }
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

  // Multi-Shipment Fleet OS + Full-Width 3D Command Theater handlers (in-place filter/search/overlay/fullscreen)
  const refreshFleetCardsInPlace = () => {
    const grid = root.querySelector("#fleet-cards-grid");
    if (!grid) return;
    const filtered = getFilteredFleetList();
    const activeShp = getActiveFleetShipment();
    grid.innerHTML = renderFleetCardsHtml(filtered, activeShp);
    bindSharedActionHandlers(grid);
    root.querySelectorAll("[data-fleet-filter]").forEach((b) => {
      const active = (b.dataset.fleetFilter || "ALL") === state.fleet.filter;
      b.setAttribute("aria-pressed", String(active));
      b.className = `btn-tactile min-h-[44px] sm:min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
        active ? "bg-ocean-navy border-ocean-navy text-white" : "bg-mist border-hairline text-slate-700 hover:border-brand"
      }`;
    });
  };
  root.querySelectorAll("[data-fleet-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.fleet.filter = btn.dataset.fleetFilter || "ALL";
      refreshFleetCardsInPlace();
    });
  });
  const fleetSearch = root.querySelector("#fleet-search-input");
  if (fleetSearch) {
    fleetSearch.addEventListener("input", (e) => {
      state.fleet.search = e.target.value;
      refreshFleetCardsInPlace();
    });
  }
  root.querySelectorAll("[data-open-add-shipment]").forEach((btn) => {
    btn.addEventListener("click", openAddShipmentDialog);
  });
  root.querySelectorAll("[data-toggle-fleet-overlay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.globeShowFleet = !state.globeShowFleet;
      btn.setAttribute("aria-pressed", String(state.globeShowFleet));
      const isTrackerBtn = btn.id === "tracker-fleet-overlay-btn";
      btn.className = isTrackerBtn
        ? `${state.trackerTheaterMode !== "globe" ? "hidden " : ""}btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg border text-xs font-semibold ${
            state.globeShowFleet
              ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
              : "bg-white/5 border-white/15 text-slate-300 hover:border-white/35"
          }`
        : `hidden sm:inline-flex btn-tactile min-h-[36px] px-2.5 rounded-lg border text-[11px] font-mono font-semibold items-center ${
            state.globeShowFleet
              ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
              : "bg-slate-950/90 border-white/20 text-slate-300"
          }`;
      if (threeScenesModule) {
        threeScenesModule.controlActiveMaritimeGlobe("toggle-fleet", state.globeShowFleet);
      }
    });
  });
  root.querySelectorAll("[data-toggle-fullscreen]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sel = btn.dataset.toggleFullscreen;
      const target = sel ? document.querySelector(sel) : null;
      if (!target) return;
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else if (target.requestFullscreen) {
          await target.requestFullscreen();
        } else {
          showToast("Fullscreen mode is not supported in this browser window.", "info");
        }
      } catch {
        showToast("Fullscreen request blocked by browser policy.", "info");
      }
    });
  });
  root.querySelector("#tracker-role-lens")?.addEventListener("change", (e) => setRole(e.target.value));

  // Ports & Routes + 3D Maritime Globe + Cost & Insurance handlers
  root.querySelectorAll("[data-globe-route-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      readRouteIntelInputs(root);
      const nextMode = btn.dataset.globeRouteMode === "reroute" ? "reroute" : "primary";
      state.globeRouteMode = nextMode;
      const cor = resolveActiveCorridor(state.routeIntelForm.origin_port, state.routeIntelForm.destination_port);
      state.routeIntelForm.delay_days = nextMode === "reroute" ? cor.rerouteDeltaDays : 5;
      syncPortsGlobeUiInPlace(root, { flyTo: true });
    });
  });
  root.querySelectorAll("[data-globe-corridor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cor = TRADE_CORRIDORS[btn.dataset.globeCorridor];
      if (!cor) return;
      readRouteIntelInputs(root);
      state.routeIntelForm.origin_port = MARITIME_PORTS[cor.origin]?.label || state.routeIntelForm.origin_port;
      state.routeIntelForm.destination_port = MARITIME_PORTS[cor.dest]?.label || state.routeIntelForm.destination_port;
      if (state.globeRouteMode === "reroute") state.routeIntelForm.delay_days = cor.rerouteDeltaDays;
      syncPortsGlobeUiInPlace(root, { flyTo: true });
    });
  });
  root.querySelector("#globe-run-intel")?.addEventListener("click", () => {
    readRouteIntelInputs(root);
    runRouteIntelligence();
  });
  ["#ti-origin", "#ti-dest"].forEach((sel) => {
    root.querySelector(sel)?.addEventListener("change", () => {
      readRouteIntelInputs(root);
      syncPortsGlobeUiInPlace(root, { flyTo: true });
    });
  });

  root.querySelector("#ti-sync-active")?.addEventListener("click", () => syncTradeIntelFromActiveReport({ silent: false }));
  ["#ti-delay-days", "#ti-val-inr", "#ti-dem-rate", "#ti-det-rate"].forEach((sel) => {
    root.querySelector(sel)?.addEventListener("input", () => {
      readRouteIntelInputs(root);
      const calc = computeClientDemurrage(state.routeIntelForm);
      const dStr = `${state.routeIntelForm.delay_days}d`;
      const d1 = root.querySelector("#ti-delay-val"); if (d1) d1.textContent = dStr;
      const d2 = root.querySelector("#ti-dem-days-lbl"); if (d2) d2.textContent = dStr;
      const d3 = root.querySelector("#ti-det-days-lbl"); if (d3) d3.textContent = dStr;
      const d4 = root.querySelector("#globe-delay-days-lbl"); if (d4) d4.textContent = dStr;
      const e1 = root.querySelector("#ti-calc-dem"); if (e1) e1.textContent = fmtInrExact(calc.demurrageInr);
      const e2 = root.querySelector("#ti-calc-det"); if (e2) e2.textContent = fmtInrExact(calc.detentionInr);
      const e3 = root.querySelector("#ti-calc-pen"); if (e3) e3.textContent = fmtInrExact(calc.penaltyInr);
      const e4 = root.querySelector("#ti-calc-total"); if (e4) e4.textContent = `${fmtInrExact(calc.totalInr)} (~${fmtMoneyWhole(calc.totalUsd, "USD")})`;
      const e5 = root.querySelector("#globe-live-exposure"); if (e5) e5.textContent = fmtInr(calc.totalInr);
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
  root.querySelectorAll("[data-open-auth]").forEach((btn) => {
    btn.addEventListener("click", () => openAuthDialog(btn.dataset.openAuth || "login"));
  });
  root.querySelectorAll("[data-logout-btn]").forEach((btn) => {
    btn.addEventListener("click", () => runLogout());
  });
  root.querySelectorAll("[data-savings-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.savingsFilter = btn.dataset.savingsFilter || "ALL";
      render();
    });
  });

  root.querySelector("#wb-save-workspace")?.addEventListener("click", () => {
    if (!state.auth.authenticated) {
      openAuthDialog("register", "Create a free workspace to save this shipment audit and access it anytime.");
      return;
    }
    saveActiveAuditToWorkspace();
  });
  root.querySelector("#ws-save-current")?.addEventListener("click", saveActiveAuditToWorkspace);
  root.querySelector("#ws-demo-login")?.addEventListener("click", runDemoLogin);
  root.querySelectorAll("[data-ws-open]").forEach((btn) => {
    btn.addEventListener("click", () => openSavedWorkspaceAudit(btn.dataset.wsOpen));
  });
  root.querySelectorAll("[data-ws-delete]").forEach((btn) => {
    btn.addEventListener("click", () => deleteSavedWorkspaceAudit(btn.dataset.wsDelete));
  });
  root.querySelector("#ws-profile-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    saveProfilePreferences(root);
  });
  root.querySelector("#ws-export-data")?.addEventListener("click", exportWorkspaceData);
  root.querySelector("#ws-delete-account-open")?.addEventListener("click", () => {
    document.getElementById("delete-account-dialog")?.showModal();
  });

  const copyResp = root.querySelector("#api-copy-resp");
  if (copyResp) copyResp.addEventListener("click", () => copyBtnFeedback(copyResp, JSON.stringify(state.apiConsoleResult?.json || {}, null, 2)));
  const copySnip = root.querySelector("#api-copy-snippet");
  if (copySnip) copySnip.addEventListener("click", () => copyBtnFeedback(copySnip, getSdkSnippet(state.apiSnippetLang)));
}

// ---------------------------------------------------------------------------
// Zero-Cost Auth, Personalized Workspace & Voice/Text AI Trade Copilot
// ---------------------------------------------------------------------------

function applyUserPreferencesToUi(user) {
  if (!user) return;
  state.role = VALID_ROLES.has(user.trade_role) ? user.trade_role : "seller";
}

function openComplianceDialog() {
  document.getElementById("mobile-nav-dialog")?.close();
  const dlg = document.getElementById("compliance-dialog");
  if (dlg && !dlg.open) dlg.showModal();
}

function setAuthError(msg) {
  const box = document.getElementById("auth-error-box");
  if (!box) return;
  if (!msg) {
    box.textContent = "";
    box.classList.add("hidden");
  } else {
    box.textContent = msg;
    box.classList.remove("hidden");
  }
}

function setAuthDialogMode(mode) {
  state.auth.mode = mode === "register" ? "register" : "login";
  const loginTab = document.getElementById("auth-tab-login");
  const regTab = document.getElementById("auth-tab-register");
  const loginForm = document.getElementById("auth-login-form");
  const regForm = document.getElementById("auth-register-form");
  const isReg = state.auth.mode === "register";
  loginTab?.setAttribute("aria-selected", String(!isReg));
  regTab?.setAttribute("aria-selected", String(isReg));
  loginForm?.classList.toggle("hidden", isReg);
  regForm?.classList.toggle("hidden", !isReg);
  setAuthError("");
}

function openAuthDialog(mode = "login", customSubtitle = null) {
  const dlg = document.getElementById("auth-dialog");
  if (!dlg) return;
  const sub = document.getElementById("auth-dialog-subtitle");
  if (sub) {
    sub.textContent =
      customSubtitle ||
      "Free workspace tailored to your role — upload your own PDFs and save shipments.";
  }
  setAuthDialogMode(mode);
  if (!dlg.open) dlg.showModal();
  const focusTarget = document.getElementById(mode === "register" ? "reg-name" : "login-email");
  focusTarget?.focus();
}

async function fetchAuthSession() {
  try {
    const res = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (res.ok) {
      const data = await res.json();
      state.auth.authenticated = Boolean(data.authenticated && data.user);
      state.auth.user = data.user || null;
      state.auth.savedCount = Number(data.saved_audits_count || 0);
      if (state.auth.authenticated) {
        applyUserPreferencesToUi(state.auth.user);
        loadWorkspaceAudits();
      }
    }
  } catch { /* non-fatal */ } finally {
    state.auth.loaded = true;
    await fetchFleetShipments();
    syncChrome();
    render();
  }
}

async function loadWorkspaceAudits() {
  if (!state.auth.authenticated) {
    state.workspaceAudits = [];
    return;
  }
  state.workspaceLoading = true;
  if (state.route === "/workspace") render();
  try {
    const res = await fetch("/api/workspace/audits", { credentials: "same-origin" });
    if (!res.ok) return;
    const rows = await res.json();
    state.workspaceAudits = Array.isArray(rows) ? rows : [];
    state.auth.savedCount = state.workspaceAudits.length;
  } finally {
    state.workspaceLoading = false;
    syncChrome();
    if (state.route === "/workspace" || state.route === "/") render();
  }
}

async function completeAuthSuccess(data, welcomeToast) {
  state.auth.authenticated = Boolean(data.authenticated && data.user);
  state.auth.user = data.user || null;
  state.auth.savedCount = Number(data.saved_audits_count || 0);
  applyUserPreferencesToUi(state.auth.user);
  document.getElementById("auth-dialog")?.close();
  showToast(welcomeToast, "success");
  await loadWorkspaceAudits();
  await fetchFleetShipments();
  syncChrome();
  render();
}

async function submitLoginForm(e) {
  e.preventDefault();
  setAuthError("");
  const email = document.getElementById("login-email")?.value?.trim() || "";
  const password = document.getElementById("login-password")?.value || "";
  if (!email || !password) {
    setAuthError("Please enter both your work email and password.");
    return;
  }
  const btn = document.getElementById("auth-login-submit");
  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Sign-in failed."));
    document.getElementById("auth-login-form")?.reset();
    await completeAuthSuccess(data, `Welcome back, ${data.user.full_name}.`);
  } catch (err) {
    setAuthError(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function submitRegisterForm(e) {
  e.preventDefault();
  setAuthError("");
  const full_name = document.getElementById("reg-name")?.value?.trim() || "";
  const company_name = document.getElementById("reg-company")?.value?.trim() || "";
  const email = document.getElementById("reg-email")?.value?.trim() || "";
  const password = document.getElementById("reg-password")?.value || "";
  const trade_role = document.getElementById("reg-role")?.value || "seller";
  const default_corridor = document.getElementById("reg-corridor")?.value || CORRIDOR_OPTIONS[0];
  const focus_areas = Array.from(document.querySelectorAll('input[name="reg-focus"]:checked')).map((el) => el.value);

  if (full_name.length < 2 || company_name.length < 2 || !email || password.length < 8) {
    setAuthError("Please enter your name, company, valid email, and a password of at least 8 characters.");
    return;
  }
  const btn = document.getElementById("auth-register-submit");
  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name,
        company_name,
        email,
        password,
        trade_role,
        default_corridor,
        focus_areas,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not create account."));
    document.getElementById("auth-register-form")?.reset();
    await completeAuthSuccess(
      data,
      `Workspace created for ${data.user.company_name} (${ROLE_LABELS[data.user.trade_role] || data.user.trade_role}).`
    );
  } catch (err) {
    setAuthError(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function runDemoLogin() {
  setAuthError("");
  try {
    const res = await fetch("/api/auth/demo-login", { method: "POST", credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Demo sign-in failed."));
    await completeAuthSuccess(data, `Signed in to ${data.user.company_name} demo workspace.`);
  } catch (err) {
    setAuthError(err.message);
    showToast(err.message, "error");
  }
}

async function runLogout() {
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } finally {
    state.auth.authenticated = false;
    state.auth.user = null;
    state.auth.savedCount = 0;
    state.workspaceAudits = [];
    state.fleet.shipments = [];
    state.fleet.isPersisted = false;
    state.fleet.activeId = null;
    await fetchFleetShipments();
    showToast("Signed out cleanly. You are back in guest preview mode.", "info");
    syncChrome();
    render();
  }
}

async function saveProfilePreferences(root) {
  if (!state.auth.authenticated) return;
  const payload = {
    full_name: root.querySelector("#ws-name")?.value?.trim(),
    company_name: root.querySelector("#ws-company")?.value?.trim(),
    trade_role: root.querySelector("#ws-role")?.value,
    preferred_currency: root.querySelector("#ws-currency")?.value,
    default_corridor: root.querySelector("#ws-corridor")?.value,
    focus_areas: Array.from(root.querySelectorAll('input[name="ws-focus"]:checked')).map((el) => el.value),
  };
  if (!payload.full_name || payload.full_name.length < 2 || !payload.company_name || payload.company_name.length < 2) {
    showToast("Please enter both your full name and company name.", "warn");
    return;
  }
  state.profileSaving = true;
  render();
  try {
    const res = await fetch("/api/auth/profile", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not update preferences."));
    state.auth.user = data.user;
    applyUserPreferencesToUi(state.auth.user);
    showToast("Workspace preferences saved and applied across ClearPort.", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    state.profileSaving = false;
    syncChrome();
    render();
  }
}

async function saveActiveAuditToWorkspace() {
  if (!state.auth.authenticated || !state.report) return;
  state.savingWorkspaceAudit = true;
  render();
  try {
    const c = deriveCorridor(state.report);
    const label = `${c.originShort} to ${c.destShort} (${c.lcNumber})`;
    const res = await fetch("/api/workspace/audits", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label, report: state.report }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not save audit."));
    await loadWorkspaceAudits();
    showToast("Shipment audit saved to your personal workspace.", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    state.savingWorkspaceAudit = false;
    render();
  }
}

async function openSavedWorkspaceAudit(auditId) {
  try {
    const res = await fetch(`/api/workspace/audits/${encodeURIComponent(auditId)}`, { credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not load saved audit."));
    revokeUploadedPdfUrls();
    state.report = data.report;
    const c = deriveCorridor(data.report);
    state.packetMeta = {
      scenario: "saved",
      exporter: data.report.extracted_bundle?.letter_of_credit?.beneficiary || "Saved Shipment",
      importer: data.report.extracted_bundle?.letter_of_credit?.applicant || "Consignee",
      issuing_bank: data.report.extracted_bundle?.letter_of_credit?.issuing_bank || "Issuing Bank",
      corridor: `${c.originRaw} -> ${c.destRaw}`,
      files: data.report.extracted_bundle?.uploaded_files || [],
      download_urls: {},
      description: `Loaded saved audit: ${data.label}`,
      document_digests: [],
    };
    state.simulatedResolvedIds.clear();
    state.reauditDraft = initBundleEditDraft(data.report.extracted_bundle, false);
    state.sandboxDraft = initBundleEditDraft(data.report.extracted_bundle, false);
    state.sandboxReport = data.report;
    syncTradeIntelFromActiveReport({ silent: true });
    state.workbenchTab = "redlines";
    showToast(`Loaded saved audit: ${data.label}`, "success");
    setRoute("/workbench");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function exportWorkspaceData() {
  if (!state.auth.authenticated) return;
  try {
    const res = await fetch("/api/workspace/export", { credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "Could not export workspace data."));
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ClearPort-Workspace-Export.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("Exported your profile and saved audits as JSON.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function confirmDeleteUserAccount() {
  const btn = document.getElementById("confirm-delete-account-btn");
  if (btn) btn.disabled = true;
  try {
    const res = await fetch("/api/auth/account", { method: "DELETE", credentials: "same-origin" });
    if (!res.ok && res.status !== 204) {
      const data = await res.json().catch(() => ({}));
      throw new Error(formatApiError(res.status, data.detail, "Could not delete account."));
    }
    document.getElementById("delete-account-dialog")?.close();
    state.auth.authenticated = false;
    state.auth.user = null;
    state.auth.savedCount = 0;
    state.workspaceAudits = [];
    state.fleet.shipments = [];
    state.fleet.isPersisted = false;
    state.fleet.activeId = null;
    await fetchFleetShipments();
    showToast("Your account, saved audits, and fleet data have been permanently deleted.", "info");
    syncChrome();
    setRoute("/");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteSavedWorkspaceAudit(auditId) {
  try {
    const res = await fetch(`/api/workspace/audits/${encodeURIComponent(auditId)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (!res.ok && res.status !== 204) {
      const data = await res.json().catch(() => ({}));
      throw new Error(formatApiError(res.status, data.detail, "Could not delete saved audit."));
    }
    await loadWorkspaceAudits();
    showToast("Saved audit removed from workspace.", "info");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// --- ClearPort AI Trade Copilot (Text + Browser Voice Input & Readout) ---

function buildShipmentContextForCopilot() {
  const report = state.report;
  const eff = getEffectiveMetrics();
  if (!report || !eff) return null;
  const c = deriveCorridor(report);
  const liveDem = computeClientDemurrage(state.routeIntelForm);
  const activeShp = getActiveFleetShipment();
  if (activeShp && !activeShp.is_linked_sample) {
    const wtDiff = Math.abs(Number(activeShp.pl_gross_kg || 0) - Number(activeShp.bl_gross_kg || 0));
    return {
      lc_number: String(activeShp.lc_number || activeShp.shipment_code || "").slice(0, 80),
      origin_port: String(activeShp.origin_port || "").slice(0, 140),
      destination_port: String(activeShp.dest_port || "").slice(0, 140),
      incoterm: String(activeShp.incoterm || "CIF").slice(0, 24),
      currency: "USD",
      shipment_value: Number(activeShp.value_usd || 0),
      hs_code: String(activeShp.hs_code || "").slice(0, 32),
      audit_status: String(activeShp.status === "CLEARED" ? "CLEAR" : activeShp.status === "ACTION_REQUIRED" ? "REJECT_RISK" : "WARNING").slice(0, 32),
      discrepancy_count: Math.min(50, Math.max(0, Number(activeShp.discrepancy_count || 0))),
      total_exposure_usd: Number(activeShp.savings_usd || 0),
      delay_days: Math.min(365, Math.max(0, Number(state.routeIntelForm.delay_days || 0))),
      estimated_delay_cost_inr: Math.round(liveDem.totalInr),
      discrepancies:
        wtDiff > 0.5 || activeShp.risk_headline
          ? [
              {
                id: "FLEET-WATCH",
                severity: activeShp.status === "ACTION_REQUIRED" ? "HIGH" : "MEDIUM",
                title: String(activeShp.risk_headline || "Active fleet shipment watch").slice(0, 180),
                rule_ref: `Stage ${Number(activeShp.current_stage_idx || 0) + 1} · ${activeShp.shipment_code}`,
                recommended_fix: "Review steps, risks, and cost savings in Fleet & Track before vessel gate-in.",
              },
            ]
          : [],
    };
  }
  return {
    lc_number: String(c.lcNumber || "").slice(0, 80),
    origin_port: String(c.originRaw || "").slice(0, 140),
    destination_port: String(c.destRaw || "").slice(0, 140),
    incoterm: String(c.incotermCode || "").slice(0, 24),
    currency: String(c.currency || "USD").slice(0, 12),
    shipment_value: Number(c.amount || 0),
    hs_code: String(c.hsCode || "").slice(0, 32),
    audit_status: String(eff.status || "").slice(0, 32),
    discrepancy_count: Math.min(50, eff.active.length),
    total_exposure_usd: Number(eff.totalExposure || 0),
    delay_days: Math.min(365, Math.max(0, Number(state.routeIntelForm.delay_days || 0))),
    estimated_delay_cost_inr: Math.round(liveDem.totalInr),
    discrepancies: eff.active.slice(0, 8).map((d) => ({
      id: String(d.id || "").slice(0, 32),
      severity: String(d.severity || "").slice(0, 24),
      title: String(d.title || "").slice(0, 180),
      rule_ref: String(d.rule_ref || "").slice(0, 120),
      recommended_fix: String(d.recommended_fix || "").slice(0, 360),
    })),
  };
}

function getCopilotStarterPrompts() {
  const role = state.role || state.auth.user?.trade_role || "seller";
  const eff = getEffectiveMetrics();
  if (role === "buyer") {
    return [
      "What document risks should I verify before authorizing bank payment?",
      "How can I prevent destination port demurrage on this shipment?",
      "Should I buy under FOB or CIF to save money and reduce risk?",
    ];
  }
  if (role === "cha") {
    return [
      "Check my 8-digit HS code, RoDTEP & SCOMET compliance before ICEGATE filing",
      "What happens if Packing List and B/L gross weights differ on EGM?",
      "List every Indian Customs document needed before Let Export Order (LEO)",
    ];
  }
  if (role === "forwarder") {
    return [
      "Explain SOLAS VGM, Form 13 cut-offs, and Clean On Board B/L traps here",
      "How does Red Sea/Suez rerouting affect this corridor's demurrage clock?",
      "Check whether Freight Prepaid matches our Incoterm on this shipment",
    ];
  }
  if (role === "banker") {
    return [
      "Summarize all UCP 600 & ISBP 821 discrepancies for bank examination",
      "Verify our 21-day Art. 14(c) presentation cutoff and expiry compliance",
      "Draft an owner-grouped SWIFT MT707 amendment request",
    ];
  }
  if (eff && eff.active.length > 0) {
    return [
      "Cargo just left my factory — what exact compliance steps come next?",
      "Explain in plain English why the bank will reject my documents right now",
      "How do I save maximum money on this container?",
    ];
  }
  return [
    "Cargo just left my factory — walk me through E-Way Bill, GST LUT, and customs",
    "How can I cut shipping, duty, and insurance costs on my next container?",
    "Compare FOB vs CIF for my trade corridor",
  ];
}

function renderCopilotAttachmentBar() {
  const bar = document.getElementById("copilot-attachments-bar");
  const chips = document.getElementById("copilot-attachment-chips");
  const wbBtn = document.getElementById("copilot-send-to-wb");
  if (!bar || !chips) return;
  const files = state.copilot.attachments || [];
  if (!files.length) {
    bar.classList.add("hidden");
    chips.innerHTML = "";
    wbBtn?.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  const hasPdf = files.some((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
  if (wbBtn) wbBtn.classList.toggle("hidden", !hasPdf);

  chips.innerHTML = files
    .map(
      (f, idx) => `
    <span class="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg bg-brand-soft border border-brand-border text-ocean-navy text-[11px] font-medium">
      <span class="truncate max-w-[170px]">${escapeHtml(f.name)}</span>
      <span class="font-mono text-[10px] text-slate-500 shrink-0">${Math.max(1, Math.round(f.size / 1024))} KB</span>
      <button type="button" data-copilot-rm-file="${idx}" aria-label="Remove ${escapeHtml(f.name)}" class="min-w-[24px] min-h-[24px] -mr-1 rounded hover:bg-white text-slate-600 hover:text-red-700 font-bold inline-flex items-center justify-center">&times;</button>
    </span>`
    )
    .join("");

  chips.querySelectorAll("[data-copilot-rm-file]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.copilot.attachments.splice(Number(btn.dataset.copilotRmFile), 1);
      renderCopilotAttachmentBar();
    });
  });
}

function addCopilotFiles(fileList) {
  const maxBytes = (state.health.max_pdf_size_mb || 10) * 1024 * 1024;
  const allowedExt = /\.(pdf|png|jpe?g|webp)$/i;
  const allowedMime = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
  const incoming = Array.from(fileList || []);
  const valid = incoming.filter((f) => allowedMime.has(f.type) || allowedExt.test(f.name || ""));
  if (!valid.length) {
    showToast("Upload PDF, PNG, JPEG, or WebP trade files in Copilot.", "warn");
    return;
  }
  const oversized = valid.find((f) => f.size > maxBytes);
  if (oversized) {
    showToast(`File '${oversized.name}' exceeds the ${state.health.max_pdf_size_mb || 10} MB limit.`, "warn");
    return;
  }
  const combined = [...state.copilot.attachments, ...valid];
  if (combined.length > 3) showToast("Maximum 3 files per Copilot chat message; extra files were skipped.", "warn");
  state.copilot.attachments = combined.slice(0, 3);
  renderCopilotAttachmentBar();
}

function sendCopilotFilesToWorkbench() {
  const pdfs = (state.copilot.attachments || []).filter(
    (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
  );
  if (!pdfs.length) return;
  document.getElementById("copilot-dialog")?.close();
  if (!state.auth.authenticated) {
    openAuthDialog("register", "Sign in free (or tap Instant Demo) to run a full 22-rule saved Workbench audit on your PDFs.");
    return;
  }
  state.selectedFiles = pdfs.slice(0, state.health.max_files_per_audit || 6);
  state.copilot.attachments = [];
  renderCopilotAttachmentBar();
  setRoute("/workbench");
  runUploadedAudit();
}

function speakCopilotReply(text) {
  if (!state.copilot.ttsEnabled || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(String(text || "").slice(0, 900));
    utt.rate = 1.02;
    window.speechSynthesis.speak(utt);
  } catch {
    // Graceful no-op if speech synthesis is unavailable.
  }
}

function renderCopilotMessages() {
  const host = document.getElementById("copilot-messages");
  const ctxLine = document.getElementById("copilot-context-line");
  if (!host) return;
  const eff = getEffectiveMetrics();
  const c = deriveCorridor(state.report);
  const activeRole = state.role || state.auth.user?.trade_role || "seller";
  if (ctxLine) {
    ctxLine.textContent = `${c.originShort} -> ${c.destShort} · ${eff ? `${eff.active.length} issue(s)` : "Sample"} · ${ROLE_LABELS[activeRole] || "Exporter"}`;
  }

  const starters = getCopilotStarterPrompts();
  const parts = [];

  if (state.copilot.messages.length === 0) {
    const greetingName = state.auth.user ? `, ${state.auth.user.full_name.split(/\s+/)[0]}` : "";
    parts.push(`
      <div class="rounded-xl bg-white border border-hairline p-4 space-y-3">
        <p class="text-sm font-semibold text-ocean-navy">Hi${escapeHtml(greetingName)} — ask me anything about your shipment, regulations, or cost savings.</p>
        <p class="text-xs text-slate-600 leading-relaxed">Type, tap the mic to talk, or <strong>attach a PDF / photo</strong> (invoice, LC, packing list, weighment slip) with the paperclip icon below. Zero AI file retention (<code class="font-mono">store=False</code>).</p>
        <div class="flex flex-col gap-2 pt-1">
          ${starters
            .map(
              (q) => `<button type="button" data-copilot-chip="${escapeHtml(q)}" class="btn-tactile text-left min-h-[44px] px-3 py-2 rounded-lg bg-mist hover:bg-brand-soft border border-hairline hover:border-brand text-xs font-medium text-ocean-navy">${escapeHtml(q)}</button>`
            )
            .join("")}
        </div>
      </div>`);
  } else {
    for (const m of state.copilot.messages) {
      if (m.role === "user") {
        const filesBadgeHtml = (m.files || []).length
          ? `<div class="flex flex-wrap gap-1 mb-1.5">${m.files
              .map((fn) => `<span class="inline-flex items-center px-2 py-0.5 rounded bg-white/15 text-[11px] font-mono truncate max-w-[200px]">${escapeHtml(fn)}</span>`)
              .join("")}</div>`
          : "";
        parts.push(`
          <div class="flex justify-end">
            <div class="max-w-[85%] rounded-2xl rounded-br-sm bg-brand text-white px-4 py-2.5 text-sm leading-relaxed">
              ${filesBadgeHtml}
              <div>${escapeHtml(m.content)}</div>
            </div>
          </div>`);
      } else {
        const inspectedFilesHtml = (m.attachedFiles || []).length
          ? `<p class="text-[11px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">Inspected directly: ${escapeHtml(m.attachedFiles.join(", "))}</p>`
          : "";
        const actionsHtml = (m.actions || []).length
          ? `<div class="flex flex-wrap gap-1.5 pt-2">
              ${m.actions
                .map(
                  (a) => `<button type="button" data-copilot-go-route="${escapeHtml(a.route)}" data-copilot-go-tab="${escapeHtml(a.tab || "")}" class="btn-tactile min-h-[44px] sm:min-h-[38px] px-3 rounded-lg bg-brand-soft hover:bg-brand text-brand hover:text-white text-xs font-semibold">${escapeHtml(a.label)}</button>`
                )
                .join("")}
            </div>`
          : "";
        const followHtml = (m.followUps || []).length
          ? `<div class="flex flex-wrap gap-1.5 pt-2 border-t border-hairline">
              ${m.followUps
                .map(
                  (q) => `<button type="button" data-copilot-chip="${escapeHtml(q)}" class="btn-tactile text-left min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-md bg-mist hover:bg-brand-soft border border-hairline text-[11px] font-medium text-ocean-navy">${escapeHtml(q)}</button>`
                )
                .join("")}
            </div>`
          : "";
        const validSources = (m.sources || []).map((s) => ({ ...s, safeUrl: safeHttpUrl(s.url) })).filter((s) => s.safeUrl);
        const sourcesHtml = validSources.length
          ? `<div class="pt-2 border-t border-hairline space-y-1">
              <p class="text-[11px] font-semibold text-slate-500">Live web sources (${validSources.length})</p>
              <div class="flex flex-wrap gap-1.5">
                ${validSources
                  .slice(0, 4)
                  .map(
                    (s) => `<a href="${escapeHtml(s.safeUrl)}" target="_blank" rel="noopener noreferrer" class="text-[11px] text-brand hover:underline truncate max-w-[200px]">${escapeHtml(s.title)}</a>`
                  )
                  .join(" &middot; ")}
              </div>
            </div>`
          : "";

        parts.push(`
          <div class="rounded-xl bg-white border border-hairline p-4 space-y-2 text-sm text-slate-800 leading-relaxed">
            ${inspectedFilesHtml}
            <div class="whitespace-pre-wrap break-words">${escapeHtml(m.content)}</div>
            ${actionsHtml}
            ${sourcesHtml}
            ${followHtml}
          </div>`);
      }
    }
  }

  if (state.copilot.busy) {
    parts.push(`
      <div class="rounded-xl bg-white border border-brand-border p-4 space-y-2">
        <p class="text-xs font-medium text-ocean-navy">${state.copilot.liveSearch ? "Searching live trade sources & drafting answer…" : "ClearPort AI is inspecting your request…"}</p>
        <progress class="pipeline-progress" aria-label="ClearPort AI responding"></progress>
      </div>`);
  }

  host.innerHTML = parts.join("");
  host.scrollTop = host.scrollHeight;

  host.querySelectorAll("[data-copilot-chip]").forEach((btn) => {
    btn.addEventListener("click", () => sendCopilotMessage(btn.dataset.copilotChip));
  });
  const ALLOWED_WB_TABS = new Set(["redlines", "reaudit", "pdf", "matrix", "proofs", "email", "json"]);
  host.querySelectorAll("[data-copilot-go-route]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const route = btn.dataset.copilotGoRoute || "/";
      const tab = btn.dataset.copilotGoTab || "";
      if (route === "/workbench" && ALLOWED_WB_TABS.has(tab)) state.workbenchTab = tab;
      document.getElementById("copilot-dialog")?.close();
      setRoute(route);
    });
  });
}

function openCopilotDialog(prefillPrompt = null, { autoSend = false } = {}) {
  const dlg = document.getElementById("copilot-dialog");
  if (!dlg) return;
  document.getElementById("mobile-nav-dialog")?.close();
  renderCopilotAttachmentBar();
  renderCopilotMessages();
  if (!dlg.open) dlg.showModal();
  const inp = document.getElementById("copilot-input");
  if (prefillPrompt && inp) {
    if (autoSend) {
      inp.value = "";
      sendCopilotMessage(prefillPrompt);
    } else {
      inp.value = prefillPrompt;
      inp.focus();
    }
  } else {
    inp?.focus();
  }
}

async function sendCopilotMessage(rawText) {
  const attachedFiles = [...(state.copilot.attachments || [])];
  let text = String(rawText || "").trim();
  if ((!text && !attachedFiles.length) || state.copilot.busy) return;
  if (!text && attachedFiles.length) {
    text = "Inspect the attached trade document(s) for UCP 600, ISBP 821, SOLAS VGM, and Indian Customs compliance risks and cost-saving fixes.";
  }

  const history = state.copilot.messages
    .slice(-6)
    .map((m) => ({ role: m.role, content: String(m.content || "").trim().slice(0, 3000) }))
    .filter((m) => m.content.length > 0);
  const fileNames = attachedFiles.map((f) => f.name);
  state.copilot.messages.push({ role: "user", content: text, files: fileNames });
  state.copilot.attachments = [];
  renderCopilotAttachmentBar();
  state.copilot.busy = true;
  renderCopilotMessages();

  const sendBtn = document.getElementById("copilot-send-btn");
  if (sendBtn) sendBtn.disabled = true;

  const metaPayload = {
    message: text.slice(0, 2000),
    history,
    user_role: state.role || state.auth.user?.trade_role || "seller",
    company_name: state.auth.user?.company_name ? String(state.auth.user.company_name).slice(0, 140) : null,
    focus_areas: (state.auth.user?.focus_areas || []).slice(0, 8),
    active_route: String(state.route || "/").slice(0, 60),
    use_live_search: Boolean(state.copilot.liveSearch),
    shipment_context: buildShipmentContextForCopilot(),
  };

  try {
    let res;
    if (attachedFiles.length > 0) {
      const fd = new FormData();
      for (const f of attachedFiles) fd.append("files", f, f.name);
      fd.append("message", text.slice(0, 2000));
      fd.append("payload_json", JSON.stringify(metaPayload));
      res = await fetch("/api/copilot/chat-upload", {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
    } else {
      res = await fetch("/api/copilot/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metaPayload),
      });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(formatApiError(res.status, data.detail, "ClearPort AI could not answer right now."));
    state.copilot.messages.push({
      role: "assistant",
      content: data.reply,
      actions: data.suggested_actions || [],
      followUps: data.follow_up_questions || [],
      sources: data.sources || [],
      attachedFiles: data.attached_files || [],
    });
    speakCopilotReply(data.reply);
  } catch (err) {
    if (attachedFiles.length && state.copilot.attachments.length === 0) {
      state.copilot.attachments = attachedFiles;
      renderCopilotAttachmentBar();
    }
    state.copilot.messages.push({
      role: "assistant",
      content: `Sorry, I ran into a temporary issue: ${err.message}`,
      actions: [],
      followUps: [text],
      sources: [],
      attachedFiles: [],
    });
  } finally {
    state.copilot.busy = false;
    if (sendBtn) sendBtn.disabled = false;
    renderCopilotMessages();
  }
}

function setupCopilotVoice() {
  const micBtn = document.getElementById("copilot-mic-btn");
  const statusEl = document.getElementById("copilot-voice-status");
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!micBtn) return;
  if (!SpeechRec) {
    micBtn.classList.add("hidden");
    return;
  }

  const stopListening = () => {
    state.copilot.listening = false;
    micBtn.classList.remove("copilot-mic-active");
    statusEl?.classList.add("hidden");
  };

  micBtn.addEventListener("click", () => {
    if (state.copilot.listening && state.copilot.recognition) {
      state.copilot.recognition.stop();
      stopListening();
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    state.copilot.recognition = rec;
    state.copilot.listening = true;
    micBtn.classList.add("copilot-mic-active");
    statusEl?.classList.remove("hidden");

    rec.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript?.trim();
      stopListening();
      if (spoken) {
        const inp = document.getElementById("copilot-input");
        if (inp) inp.value = spoken;
        sendCopilotMessage(spoken);
      }
    };
    rec.onerror = () => {
      stopListening();
      showToast("Microphone unavailable or permission denied — you can type your question below.", "warn");
    };
    rec.onend = () => stopListening();
    try {
      rec.start();
    } catch {
      stopListening();
    }
  });
}

// ---------------------------------------------------------------------------
// Global Command Palette (Ctrl+K / Cmd+K)
// ---------------------------------------------------------------------------

const COMMANDS = [
  { group: "Navigate", label: "Overview", hint: "/", run: () => setRoute("/") },
  { group: "Navigate", label: "Track Shipment (7 Expandable Stages)", hint: "/tracker", run: () => setRoute("/tracker") },
  { group: "Navigate", label: "Document Audit & Inline Fixes", hint: "/workbench", run: () => setRoute("/workbench") },
  { group: "Navigate", label: "Ports, Routes & Demurrage", hint: "/ports", run: () => setRoute("/ports") },
  { group: "Navigate", label: "Cost Savings Explorer & Insurance", hint: "/savings", run: () => setRoute("/savings") },
  { group: "Account", label: "My Workspace, Export & Data Rights", hint: "/workspace", run: () => setRoute("/workspace") },
  { group: "Account", label: "Sign In / Create Free Account", hint: "Auth", run: () => openAuthDialog("register") },
  { group: "Compliance", label: "Regulations & Data Privacy Policy", hint: "UCP 600 / DPDP", run: () => openComplianceDialog() },
  { group: "AI", label: "Ask ClearPort AI (Text, Voice & Upload)", hint: "Copilot", run: () => openCopilotDialog() },
  { group: "Role", label: "Switch to Exporter (Seller) View", hint: "Seller", run: () => setRole("seller") },
  { group: "Role", label: "Switch to Importer (Buyer) View", hint: "Buyer", run: () => setRole("buyer") },
  { group: "Role", label: "Switch to Customs Broker (CHA) View", hint: "CHA", run: () => setRole("cha") },
  { group: "Role", label: "Switch to Freight Forwarder View", hint: "Forwarder", run: () => setRole("forwarder") },
  { group: "Role", label: "Switch to Trade Finance (Banker) View", hint: "Banker", run: () => setRole("banker") },
  { group: "Actions", label: "Download Bank-Ready PDF Report", hint: "PDF", run: () => downloadAuditPdfReport() },
  { group: "Actions", label: "Fix Discrepancies Inline", hint: "Re-Verify", run: () => { state.workbenchTab = "reaudit"; setRoute("/workbench"); } },
  { group: "Actions", label: "Load Sample Shipment (4 Issues)", hint: "Sample", run: () => loadSamplePacket("trapped", { navigateTo: "/workbench" }) },
  { group: "Actions", label: "Load Compliant Shipment (Clear)", hint: "Clear", run: () => loadSamplePacket("clean", { navigateTo: "/workbench" }) },
  { group: "Developers", label: "22-Rule Deterministic Sandbox", hint: "/rules", run: () => setRoute("/rules") },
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
  document.querySelectorAll("[data-open-copilot]").forEach((btn) => btn.addEventListener("click", () => openCopilotDialog()));
  document.querySelectorAll("[data-auth-mode]").forEach((btn) => btn.addEventListener("click", () => setAuthDialogMode(btn.dataset.authMode)));
  document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = document.getElementById(btn.dataset.togglePw);
      if (!inp) return;
      const showing = inp.type === "text";
      inp.type = showing ? "password" : "text";
      btn.textContent = showing ? "Show" : "Hide";
      btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  });

  document.getElementById("nav-role-select")?.addEventListener("change", (e) => setRole(e.target.value));
  document.getElementById("mobile-role-select")?.addEventListener("change", (e) => {
    document.getElementById("mobile-nav-dialog")?.close();
    setRole(e.target.value);
  });
  document.querySelectorAll("[data-open-compliance]").forEach((btn) => btn.addEventListener("click", openComplianceDialog));
  document.getElementById("confirm-delete-account-btn")?.addEventListener("click", confirmDeleteUserAccount);

  document.getElementById("auth-login-form")?.addEventListener("submit", submitLoginForm);
  document.getElementById("auth-register-form")?.addEventListener("submit", submitRegisterForm);
  document.getElementById("auth-demo-btn")?.addEventListener("click", runDemoLogin);
  document.getElementById("add-shipment-form")?.addEventListener("submit", submitAddShipmentForm);
  document.getElementById("add-shp-cancel")?.addEventListener("click", () => {
    document.getElementById("add-shipment-dialog")?.close();
  });

  document.getElementById("copilot-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.copilot.busy) return;
    const inp = document.getElementById("copilot-input");
    const text = inp ? inp.value : "";
    if (!text.trim() && !state.copilot.attachments.length) return;
    if (inp) inp.value = "";
    sendCopilotMessage(text);
  });
  document.getElementById("copilot-attach-btn")?.addEventListener("click", () => {
    document.getElementById("copilot-file-input")?.click();
  });
  document.getElementById("copilot-file-input")?.addEventListener("change", (e) => {
    addCopilotFiles(e.target.files);
    e.target.value = "";
  });
  document.getElementById("copilot-send-to-wb")?.addEventListener("click", sendCopilotFilesToWorkbench);
  const copilotDlg = document.getElementById("copilot-dialog");
  if (copilotDlg) {
    ["dragenter", "dragover"].forEach((ev) =>
      copilotDlg.addEventListener(ev, (e) => {
        e.preventDefault();
        copilotDlg.classList.add("is-dragover");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      copilotDlg.addEventListener(ev, (e) => {
        e.preventDefault();
        copilotDlg.classList.remove("is-dragover");
      })
    );
    copilotDlg.addEventListener("drop", (e) => {
      if (e.dataTransfer?.files?.length) addCopilotFiles(e.dataTransfer.files);
    });
  }
  document.getElementById("copilot-live-search")?.addEventListener("change", (e) => {
    state.copilot.liveSearch = Boolean(e.target.checked);
  });
  document.getElementById("copilot-tts-toggle")?.addEventListener("click", (e) => {
    state.copilot.ttsEnabled = !state.copilot.ttsEnabled;
    const btn = e.currentTarget;
    btn.setAttribute("aria-pressed", String(state.copilot.ttsEnabled));
    btn.classList.toggle("bg-brand", state.copilot.ttsEnabled);
    if (!state.copilot.ttsEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
    showToast(state.copilot.ttsEnabled ? "Voice readout enabled for AI replies." : "Voice readout turned off.", "info");
  });
  document.getElementById("copilot-clear-btn")?.addEventListener("click", () => {
    state.copilot.messages = [];
    state.copilot.attachments = [];
    renderCopilotAttachmentBar();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    renderCopilotMessages();
  });
  setupCopilotVoice();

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
      return;
    }
    if (e.key === "Escape" && state.globeDetail.open && !document.querySelector("dialog[open]")) {
      if (threeScenesModule) threeScenesModule.controlActiveMaritimeGlobe("zoom-out-earth");
      else syncLocalPlaceDetailOverlay(false);
    }
  });
  document.addEventListener("fullscreenchange", () => {
    document.querySelectorAll("[data-toggle-fullscreen]").forEach((btn) => {
      const sel = btn.dataset.toggleFullscreen;
      const target = sel ? document.querySelector(sel) : null;
      const active = Boolean(target && document.fullscreenElement === target);
      btn.setAttribute("aria-pressed", String(active));
      btn.textContent = active ? "Exit Fullscreen" : "Fullscreen";
    });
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
  fetchAuthSession();
  fetchRulesCatalog();
  loadSamplePacket("trapped");
});
