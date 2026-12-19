# ClearPort AI — Visual, Interaction & Feature Architecture (`DESIGN.md`)

- **Surface:** `product app` (6-View Maritime Compliance Operating System)
- **Audience:** Indian SME export documentation managers (e.g., Pune Chakan / Pimpri-Chinchwad MIDC), Customs House Agents (CHAs), trade finance bankers, and Gemini 4 Sprints Pune technical judges.
- **Primary Job:** Upload 1–6 export PDFs (or trigger live `gemini-4-neon` extraction on the bundled 4-PDF Pune shipment), verify 20 deterministic UCP 600 / ISBP 821 / Incoterms 2020 / Indian Customs rules with zero LLM arithmetic, fix discrepancies inline via closed-loop re-audit (`POST /api/reaudit`), download an executive ReportLab PDF compliance dossier (`POST /api/audit/report-pdf`), and check live Google Search-grounded route disruptions, demurrage costs, cargo insurance, and 8-digit ITC-HS market intelligence.

---

## 1. Aesthetic Direction: Maritime Port Command + Archival Customs Ledger
Grounded in the **Architectural Light Grid + Harbor Night Command Strip** aesthetic:
- **Persistent Harbor Night Left Command Rail (`#06111F`):** 6 navigable views, dynamic active-packet telemetry (`status`, live port codes, credit value), live Gemini engine health indicator (`Live: gemini-4-neon`), `Ctrl+K` Command Palette trigger, and direct Swagger link.
- **Real Maritime Photography Surfaces (WCAG AA+ directional dark scrims):**
  - `frontend/assets/port-terminal.jpg` — Blue-hour container terminal hero on `/`
  - `frontend/assets/cargo-vessel.jpg` — Aerial container vessel corridor economics panel on `/` and `/trade-intel` header
  - `frontend/assets/port-control.jpg` — Port operations bridge architectural comparison panel on `/`
- **Workbench Ledger Below (`#F5F3EC`):** Archival customs paper ground with subtle `32px` nautical blueprint hairlines (`#D5DDE7`), razor-sharp tabular numerals (`JetBrains Mono`), and editorial typography (`Plus Jakarta Sans` + italic `Fraunces` + `IBM Plex Sans`).

### Named Color Tokens (Zero purple/indigo/violet anywhere)
- `--harbor`: `#06111F` / `--harbor-elevated`: `#0C2038`
- `--navy`: `#0F294A` / `--navy-hover`: `#183A66`
- `--brass`: `#C46D1B` (Port Signal Amber) / `--brass-text`: `#9A4D08` (WCAG AA >= 5.8:1)
- `--ground`: `#F5F3EC` / `--surface`: `#FFFFFF` / `--surface-subtle`: `#EDF1F6`
- `--ink`: `#0F172A` / `--ink-muted`: `#475569` / `--border`: `#D5DDE7`
- `--danger`: `#B91C1C` / `--warn`: `#B45309` / `--ok`: `#15803D`

---

## 2. Six-View Application Architecture (Zero Dead/Static Elements)

Every KPI, corridor code, exposure metric, SVG route marker, and sandbox preset derives dynamically from the active `AuditReport` state:

1. **`/` — Port Overview:** Full-bleed terminal hero, live animated SVG Sea-Corridor Manifest (`ORIGIN -> POL -> SUEZ/TRANSIT -> POD`), 4 production workflow entry cards, dynamic Corridor Economics panel (bank fees, RoDTEP risk, delay window bound to active audit), and Pure LLM vs. 2-Layer Hybrid architecture matrix.
2. **`/workbench` — Pre-Audit Workbench:**
   - Drag-and-drop multi-PDF uploader (`1–6 PDFs`, `<= 10 MB/file`, HTTP `422` Non-Trade PDF Guard) + 1-click Live `gemini-4-neon` sample extraction.
   - Single-row 7-tab workspace: **`Redlines`**, **`Fix & Re-Audit`**, **`PDFs`** (inline iframe preview for both sample and user-uploaded PDFs), **`Matrix`** (4-doc comparison), **`Proofs`** (20-rule `PASS`/`FAIL`/`SKIPPED` trace), **`Email`** (owner-grouped amendment draft + `.eml` export + `mailto:`), and **`JSON`** (extracted schema + verbatim page citations).
   - **Closed-Loop Fix & Re-Audit (`POST /api/reaudit`):** Edit any extracted field inline (B/L date, weights, packages, freight terms, Invoice amount/goods/HS/RoDTEP, Packing List HS) and re-verify deterministically in milliseconds to flip `REJECT_RISK -> CLEAR`.
   - **Downloadable Executive PDF Report (`POST /api/audit/report-pdf`):** Streams a formatted ReportLab A4 compliance dossier with verdict, discrepancies, amendment notice, timestamps, and disclaimer.
   - **What-If Fix Simulator & Restorable Recent Runs:** Toggle individual fixes to animate the corridor SVG & risk gauge, and click any current-session run in `Recent Runs` to restore its snapshot.
3. **`/trade-intel` — Live Trade Intelligence (Day-1 Zero-User Utility):**
   - **Route Disruption & Demurrage Modeler (`POST /api/trade-intel/route`):** Live Google Search grounding (`tools=[{"type": "google_search"}]`) returning current corridor alerts, backup routing strategy, deterministic Python `Decimal` demurrage/detention/LC-penalty breakdown with instant interactive slider feedback, ready-to-copy Delay Notice Email, and validated HTTP(S) source citations.
   - **Cargo Insurance, Incoterms 2020 & 8-Digit HS Advisor (`POST /api/trade-intel/advisory`):** Deterministic ICC Incoterms 2020 buyer/seller risk matrix + UCP 600 Art. 28(f)(ii) 110% marine insurance cover calculator (`ICC-A/B/C` + War/SRCC check) paired with live Google Search-grounded 8-digit ITC-HS importing markets, tariffs/certifications, and Indian DGFT RoDTEP incentives.
4. **`/documents` — Document Vault:** Inline PDF viewer (`Content-Disposition: inline`) for either bundled Pune PDFs (with server-computed SHA-256 digests) or custom user-uploaded PDFs (browser ObjectURLs).
5. **`/rules` — Deterministic Rule Engine & Sandbox:** All 20 atomic rules filterable by status/category + live boundary sandbox (`POST /api/verify-bundle`) with dynamically computed `+0.01` overdraw and compliant presets plus 1-click **"Apply to Workbench"**.
6. **`/api-console` — Live REST API Console:** Execute all GET/POST endpoints live from the browser, inspect HTTP status/latency/JSON, copy `curl`/`powershell`/`python` snippets, and review zero-retention security posture.

---

## 3. Backend Module & Endpoint Inventory

| Module | Responsibility |
|---|---|
| `backend/config.py` | Single source of truth for `.env`, model fallback chain (`gemini-4-neon -> gemini-4-hydrogen -> gemini-3.5-flash-lite`), upload limits, secret/base64-safe INFO logging, and 429/503 exponential backoff retry wrapper. |
| `backend/schemas.py` | Strict Pydantic v2 models with bounded `Decimal` precision and HTTP(S) URL validators on grounding citations. |
| `backend/extractor.py` | Layer 1 multimodal PDF extraction (`google-genai` Interactions API, `store=False`) with `%PDF-` magic-byte check and HTTP `422` Non-Trade Document Guard. |
| `backend/verifier.py` | Layer 2 pure-Python deterministic engine (20 atomic UCP 600 / ISBP 821 / Incoterms 2020 / ICEGATE / RoDTEP rules, 0 LLM calls). |
| `backend/report_pdf.py` | In-memory multi-page ReportLab A4 executive compliance report generator (`POST /api/audit/report-pdf`). |
| `backend/trade_intel.py` | Google Search-grounded maritime route & HS advisory + deterministic demurrage and Incoterms/insurance math. |
| `backend/main.py` | Stateless FastAPI server hosting all REST APIs, inline sample PDFs, static assets, and 6 SPA routes. |

### REST Endpoints
- `GET /health` — Service readiness, active model, fallback chain, upload limits
- `GET /api/rules` — 20-rule declarative catalog
- `GET /api/sample-packet?scenario=trapped|clean&live_gemini=bool` — Bundled 4-PDF Pune export packet + SHA-256 digests
- `POST /api/audit` — 1–6 PDF multimodal extraction + deterministic UCP 600 pre-audit (HTTP `422` on non-trade PDFs)
- `POST /api/reaudit` — Closed-loop inline field fix & deterministic re-verification
- `POST /api/verify-bundle` — Direct deterministic Layer 2 verification over any `DocumentBundle` JSON
- `POST /api/audit/report-pdf` — Downloadable executive compliance report PDF (`application/pdf`)
- `POST /api/trade-intel/route` — Live Google Search route disruptions + deterministic demurrage & Delay Notice Email
- `POST /api/trade-intel/advisory` — Deterministic Incoterms 2020 / ICC insurance + live grounded 8-digit ITC-HS market advisor

---

## 4. Motion, Accessibility & Anti-Slop Guarantees
- Compositor-only (`transform`, `opacity`, `stroke-dashoffset`) `140ms–280ms` transitions; zero `transition: all`.
- Native `<dialog closedby="any">`, `<progress>`, `@starting-style` toast notifications, `120ms` View Transitions, and `@media (prefers-reduced-motion: reduce)`.
- Strictly one `<h1>` per page, WCAG AA contrast (`>= 4.5:1`), `min-h-[44px]` mobile tap targets, `0` horizontal overflow at `1440x900` and `390x844`.
- Zero purple/violet/indigo AI gradients, zero `blur-3xl` glow orbs, zero cliché hype copy, zero fake metrics.
