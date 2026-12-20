# ClearPort AI — Architecture & API Specification (`SPEC.md`)

**Event:** Gemini 4 Sprints Pune (Dec 19, 2026)  
**Product:** Zero-Integration Export Letter of Credit (LC) & Indian Customs Pre-Audit Agent  
**Target User:** Indian SME engineering/automotive exporters (e.g., Pune Chakan / Pimpri-Chinchwad MIDC), Customs House Agents (CHAs), and export documentation teams preparing shipping documents prior to bank presentation under UCP 600 / ISBP 821 and ICEGATE / DGFT filing.

---

## 1. Core Architectural Thesis: 2-Layer Hybrid Verification

Pure LLM document wrappers hallucinate banking arithmetic, miss calendar-day UCP 600 presentation cutoffs, and silently drift on weight/tolerance comparisons. ClearPort AI separates **multimodal perception** from **deterministic banking/customs compliance**:

```text
  [1-6 Export PDFs: LC, Invoice, Packing List, B/L]
                         │
                         ▼
  ┌────────────────────────────────────────────────────────┐
  │ LAYER 1 — Multimodal Extraction & Search (google-genai)│
  │ Model: gemini-4-helium (fallback: hydrogen, 3.5-flash) │
  │ • Classifies 1-6 PDFs into strict Pydantic JSON        │
  │ • HTTP 422 Non-Trade PDF Guard · store=False privacy   │
  │ • Google Search grounding for live route & HS intel    │
  └────────────────────────────────────────────────────────┘
                         │  Strict DocumentBundle JSON
                         ▼
  ┌────────────────────────────────────────────────────────┐
  │ LAYER 2 — Deterministic Verification Engine (Python)   │
  │ ZERO LLM calls · Decimal arithmetic · UCP 600 / ISBP 821│
  │ • Late shipment & LC expiry / 21-day presentation math │
  │ • Overdrawing, currency & Art. 30 tolerance bounds     │
  │ • Art. 18(c) Invoice goods correspondence vs Art. 14(e)│
  │ • Cross-doc weight, package, and net>gross invariants  │
  │ • Port normalization, Incoterms 2020 & freight terms   │
  │ • Indian Customs 8-digit ITC-HS & RoDTEP claim check   │
  │ • Financial exposure & action-grouped amendment draft  │
  └────────────────────────────────────────────────────────┘
                         │  AuditReport JSON
                         ▼
  [Redline Workbench + Interactive Fix Simulator + Bank/CHA Draft]
```

### Model Note (Gemini 4 Upgrade & Resilience)
Legacy `gemini-2.5-*` models are deprecated. ClearPort AI defaults to **`gemini-4-helium`** via the official `google-genai >= 3.8.0` **Interactions API** (`client.interactions.create`) with native inline PDF document blocks, JSON Schema `response_format`, live Google Search grounding (`tools=[{"type": "google_search"}]`), and centralized exponential backoff retry + fallback (`gemini-4-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite`) in `backend/config.py`.

---

## 2. Non-Negotiable System Invariants

1. **Zero LLM Arithmetic:** Layer 2 (`backend/verifier.py`) makes **zero** network or model calls. All currency, tolerance, and weight comparisons use `decimal.Decimal` — never floating-point equality.
2. **Honest Mode Labeling:** Every `AuditReport` explicitly reports `extraction_mode` (`"gemini_live"` or `"mock_fixture"`) and `model_used`. Offline fixture mode activates **only** when `USE_MOCK_EXTRACTION=true` and `GEMINI_API_KEY` is unset, or on `/api/sample-packet` when running offline without an API key.
3. **Bounded Uploads & Security:** `/api/audit` accepts 1–6 files, enforces `%PDF-` magic header validation, rejects files > 10 MB each (max 30 MB total per request), sanitizes filenames, and never writes uploaded bytes to disk.
4. **Zero-Retention Privacy:** Gemini Interactions calls pass `store=False` so commercial invoices, pricing, and LC instruments are not retained on API servers.
5. **Completeness Before Clearance:** Missing any core document (LC, Commercial Invoice, Packing List, Bill of Lading) emits a structured `HIGH` completeness warning — an incomplete bundle never silently returns `CLEAR`.

---

## 3. Deterministic Rule Catalog (Layer 2)

| Rule ID | Standard Reference | Condition | Severity |
|---|---|---|---|
| `UCP-001` | UCP 600 Art. 14(c) / 6(d) | `bl.shipped_on_board_date > lc.latest_shipment_date` | `CRITICAL` |
| `UCP-002` | UCP 600 Art. 6(d) | `invoice.invoice_date > lc.expiry_date` or `bl.shipped_on_board_date > lc.expiry_date` | `CRITICAL` |
| `UCP-003` | UCP 600 Art. 14(c) | Presentation deadline `min(bl_date + presentation_days, lc.expiry_date)` breached or critically tight | `CRITICAL` / `MEDIUM` |
| `UCP-004` | UCP 600 Art. 18(b) & Art. 30 | Currency mismatch OR `invoice.total_amount > lc.max_amount * (1 + tolerance_pct/100)` | `CRITICAL` |
| `UCP-005` | UCP 600 Art. 18(c) | Commercial Invoice goods description omits mandatory technical specification clauses from LC | `CRITICAL` |
| `UCP-006` | UCP 600 Art. 14(d) | Cross-document Gross Weight, Net Weight, or Package Count conflict (Packing List vs B/L vs Invoice), or `net_weight > gross_weight` | `HIGH` |
| `UCP-007` | UCP 600 Art. 14(d) & Incoterms 2020 | Port of Loading/Discharge mismatch, LC vs Invoice Incoterm mismatch, or CIF/CFR paired with `FREIGHT COLLECT` on B/L | `HIGH` |
| `IND-001` | ICEGATE / DGFT ITC-HS (8-Digit) | Invalid ITC-HS format or 8-digit HS code conflict across LC, Commercial Invoice, and Packing List | `HIGH` |
| `IND-002` | DGFT FTP 2023 — RoDTEP | Missing mandatory RoDTEP intent declaration on Commercial Invoice (forfeits ~1% duty remission on Shipping Bill) | `HIGH` |
| `DOC-001` | UCP 600 Art. 14(a) | One or more mandatory trade documents missing from submitted bundle | `HIGH` |

---

## 4. API Contract

### `GET /health`
Returns service readiness and active extraction mode.
```json
{
  "status": "ok",
  "service": "clearport-ai",
  "model": "gemini-4-hydrogen",
  "gemini_configured": false,
  "mock_fallback_enabled": true
}
```

### `GET /api/sample-packet`
Runs the audit pipeline on the bundled 4-PDF Pune exporter packet (`sample_data/01_Letter_of_Credit.pdf` through `04_Bill_of_Lading.pdf`) and returns `{ "packet_metadata": {...}, "audit_report": AuditReport }`. Supports optional query param `?scenario=clean` to inspect a compliant 0-discrepancy reference packet or default `?scenario=trapped` (the 4-trap Pune automotive export packet).

### `POST /api/audit`
- **Content-Type:** `multipart/form-data`
- **Field:** `files` (1 to 6 PDF uploads)
- **Returns:** `AuditReport` JSON:
  - `status`: `"REJECT_RISK" | "WARNING" | "CLEAR"`
  - `risk_score`: integer `0–100`
  - `discrepancy_count`: integer
  - `severity_breakdown`: `{"CRITICAL": int, "HIGH": int, "MEDIUM": int}`
  - `estimated_delay_risk`: human-readable banking delay/rejection forecast
  - `financial_exposure`: estimated bank discrepancy fees + RoDTEP remission at risk + total invoice exposure
  - `presentation_deadline`: computed UCP 600 Art. 14(c) latest banking presentation date
  - `extraction_mode`: `"gemini_live" | "mock_fixture"`
  - `model_used`: string
  - `extracted_bundle`: structured `DocumentBundle` (LC, Commercial Invoice, Packing List, Bill of Lading, plus `field_citations`)
  - `discrepancies`: ordered list of `Discrepancy` objects (sorted `CRITICAL` -> `HIGH` -> `MEDIUM`)
  - `amendment_email_draft`: action-grouped Bank / CHA / Forwarder amendment email ready to copy
  - `processing_ms`: integer latency
  - `rules_checked` / `rules_passed` / `rule_evaluations`: complete 20-rule `PASS` / `FAIL` / `SKIPPED` proof trace

### `GET /api/rules`
Returns `{ "count": 20, "rules": [...] }` — single-source-of-truth declarative metadata for all 20 deterministic Layer 2 compliance predicates.

### `POST /api/reaudit` & `POST /api/verify-bundle`
Zero-LLM deterministic re-verification over an inline-edited `DocumentBundle` JSON payload (`extraction_mode="reaudit_inline"` on `/api/reaudit`), enabling closed-loop remediation (`REJECT_RISK -> CLEAR`) without re-running multimodal extraction.

### `POST /api/audit/report-pdf`
Accepts an `AuditReport` JSON body and streams an in-memory, multi-page ReportLab A4 executive compliance dossier (`application/pdf`).

### `POST /api/trade-intel/route`
Combines live Google Search grounding (`tools=[{"type": "google_search"}]`) for maritime corridor disruption alerts and backup routing with deterministic Python `Decimal` demurrage/detention/LC-penalty math and a ready-to-send buyer/bank Delay Notice Email.

### `POST /api/trade-intel/advisory`
Combines deterministic ICC Incoterms 2020 risk-transfer rules and UCP 600 Art. 28(f)(ii) 110% marine insurance calculations (`ICC-A/B/C`) with live Google Search-grounded 8-digit ITC-HS importing markets, tariffs/certifications, and Indian DGFT RoDTEP incentives.

---

## 5. Cloud Run Deployment Contract

- **Container:** Stateless `python:3.11-slim` image listening on `0.0.0.0:${PORT:-8080}`.
- **Serving:** Single FastAPI service serves `/health`, `/api/*`, `/sample-pdfs/*` (downloadable sample PDFs for live judge inspection), and static `frontend/index.html` at `/`.
- **Build Strategy:** Remote Cloud Build via `gcloud run deploy clearport-ai --source . --region asia-south1 --allow-unauthenticated` (`deploy.ps1`). Zero local Docker builds required.
