# ClearPort AI

Zero-integration **Export Letter of Credit (UCP 600 / ISBP 821), Indian Customs (ICEGATE / RoDTEP / SOLAS VGM), Multi-Shipment Fleet Tracking & Live Port Intelligence OS** built for **Gemini 4 Sprints — Pune Edition (Dec 2026)**.

- **Live Production App (Google Cloud Run · Mumbai):** https://clearport-dbsiezvekq-el.a.run.app
- **Demo Video (1:56 HD):** https://drive.google.com/file/d/1tux01yn3_db7rvY0WMB5lWgpl-Pz5Rnp/view?usp=sharing
- **License:** [Apache License 2.0](LICENSE)

---

## Why a 2-Layer Hybrid Architecture?

Pure LLM wrappers hallucinate banking arithmetic, tolerance boundaries, and calendar-day shipment cutoffs — or fabricate fake Letter of Credit fields when handed a non-trade PDF. ClearPort AI strictly separates **multimodal perception & live web grounding** from **deterministic banking and customs verification**:

1. **Layer 1 — Multimodal Extraction, Live Search Grounding & AI Copilot (`backend/config.py`, `backend/extractor.py`, `backend/trade_intel.py`, `backend/copilot.py`):**
   - Official `google-genai` Python SDK (**Interactions API**, `store=False` for zero banking-document retention).
   - Configured via `GEMINI_MODEL` (running **`gemini-4-helium`** in production for fast, cost-efficient multimodal extraction and live search grounding, with automatic exponential backoff + fallback chain: **`gemini-4-hydrogen` → `gemini-3.5-flash-lite`**).
   - **Non-Trade PDF Guard (`HTTP 422`):** Uploading a resume, blank document, or unrelated PDF returns a clear friendly rejection instead of invented fields or a 500 traceback.
   - **Live Google Search Grounding** (`tools=[{"type": "google_search"}]`) retrieves real-time port congestion, Red Sea / Suez Canal advisories, backup port options, and 8-digit ITC-HS market/tariff/RoDTEP rules with HTTP(S)-validated citations.
2. **Layer 2 — Deterministic Verification & Cost Engine (`backend/verifier.py`, `backend/report_pdf.py`):**
   - Pure Python, **zero LLM calls**, exact `Decimal` math across **22 atomic UCP 600, ISBP 821, IMO SOLAS VGM, Incoterms 2020, and Indian Customs rules** with `PASS` / `FAIL` / `SKIPPED` proof traces.
   - Closed-loop inline **Fix & Re-Verify** (`POST /api/reaudit`) and executive **ReportLab A4 PDF Export** (`POST /api/audit/report-pdf`).

---

## 2-Minute Judge Walkthrough (Every View Is Live — No Login Wall)

1. **Overview (`/`):** Maritime hero with live **Shipment Overview** card (`Nhava Sheva → Rotterdam`, `5 Active Fleet Shipments · $952,900`, `2 Needs Action`), clickable **7-Stage Factory-to-Bank Progress** bar, and an app-wide **Exporter / Importer / CHA / Forwarder / Banker** role selector.
2. **Fleet & Track (`/tracker`):**
   - Switch across 5 active multi-corridor shipments (`INNSA→NLRTM`, `INMUN→DEHAM`, `INNSA→AEDXB`, `INMUN→USNYC`, `INMAA→SGSIN`) on an interactive **3D Orbital Fleet Globe** (`three-scenes.js`, GPU idle-sleep via `IntersectionObserver`).
   - Click any port pin (e.g., **`INNSA`**) to zoom smoothly into **real Esri Satellite imagery** (`tactical-map.js` — watermark-free Esri `World_Imagery` + dark Radar toggle, numbered terminal markers, AIS vessel tracks, and Direct Port Entry savings).
   - Click any of the **7 stages** (e.g., **`2. Factory → Port`**) to expand operational checklists (ISPM-15, GST E-Way Bill, LUT RFD-11) and the live **SOLAS VGM 140 kg Weight Mismatch** alert card.
3. **Document Audit & Closed-Loop Fix (`/workbench`):**
   - Guests can immediately drag-and-drop **1–6 PDFs** (`POST /api/audit`, zero sign-in required) or click **`Re-Scan 4 Sample PDFs Live`**.
   - Catches **5 atomic discrepancies** across the bundled 4-PDF Pune export packet (`$1,800` immediate exposure): `UCP-001` late B/L (+2 days), `UCP-005` missing `Grade EN24, Heat Treated`, `UCP-006A` 140 kg gross weight variance, `IND-001` HS `8483.10.91` vs `8483.10.99`, and `IND-002` missing RoDTEP clause.
   - Open **`Fix & Re-Verify`** → **`Auto-Fill Compliant Values`** → **`Re-Verify Shipment`** (`POST /api/reaudit`) to flip status live from **`Bank Rejection Risk`** to **`Bank-Ready` (`22/22 checks passed`)**, copy the SWIFT MT707 / CHA amendment notice, or click **`Download PDF Report`**.
4. **Ports & Delay Exposure (`/ports`):** Slide **Estimated Delay** to model exact INR/USD demurrage, detention, and LC delay exposure (`₹1,74,511` at 5 days), then click **`Check Live Route Conditions`** (`POST /api/trade-intel/route`) for real Google Search port disruption alerts and backup port routing.
5. **Cost Savings & Insurance (`/savings`):** Filter actionable savings cards (`Bank & LC`, `Customs & RoDTEP`, `Ports & Freight`, `Insurance & Terms`), inspect the interactive **Incoterms 2020** 7-stage risk bar (`EXW`–`DDP`) + 110% CIF cover calculator, and run **`Run Insurance & HS Check`** (`POST /api/trade-intel/advisory`).
6. **Personal Workspace & Multimodal AI Copilot (`/workspace` + `Ask ClearPort AI`):** Sign in (or click **`Instant Demo Sign In`**) for persistent SQLite saved audits, role tailoring, DPDP JSON export / account deletion, and a floating **ClearPort AI Copilot** with direct PDF/image upload, voice input, and optional live web search.
7. **Developers & Architecture (`/developers`, `/rules`, `/documents`, `/api-console`):** Test cent-level `Decimal` precision (`+$0.01` over LC tolerance), inspect SHA-256 PDF digests, or test every REST endpoint directly.

---

## Project Structure

```text
clearport-ai/
├── backend/
│   ├── auth.py          # Zero-cost SQLite auth (scrypt + SHA-256 sessions), profiles & saved audits
│   ├── config.py        # Centralized .env config, model fallback chain, secret-safe INFO logging, 429/503 retry
│   ├── copilot.py       # Multimodal Gemini 4 AI Trade Copilot + PDF upload + optional Google Search
│   ├── extractor.py     # Layer 1 Gemini 4 multimodal PDF extraction + HTTP 422 Non-Trade PDF Guard
│   ├── fleet.py         # Multi-shipment Fleet OS persistence & stage readiness computation
│   ├── main.py          # Stateless FastAPI application & SPA History API routes
│   ├── report_pdf.py    # In-memory ReportLab A4 executive compliance report generator
│   ├── schemas.py       # Strict Pydantic v2 DTOs & HTTP(S) citation validators
│   ├── trade_intel.py   # Live Google Search route/HS intel + deterministic demurrage & Incoterms math
│   └── verifier.py      # Layer 2 22-rule deterministic UCP 600 / ISBP 821 / ICEGATE / SOLAS engine
├── frontend/
│   ├── index.html       # Top-navbar SPA shell, role selector, auth & Copilot dialogs
│   ├── styles.css       # Ocean Navy / Maritime Blue / Cool Mist tokens & 60fps CSS motion
│   ├── app.js           # History API router across Overview, Tracker, Audit, Ports, Savings, Workspace & Dev Hub
│   ├── corridors.js     # Real GPS highway polylines, 8 global port zones & 2 chokepoints
│   ├── three-scenes.js  # Interactive 3D Orbital Fleet Globe with GPU idle-sleep
│   ├── tactical-map.js  # Lazy Canvas2D Esri Satellite & Dark Radar operations map (zero API key, zero watermark)
│   └── assets/          # Optimized maritime hero photography (port-terminal, cargo-vessel)
├── sample_data/
│   └── generate_samples.py  # Generates 4 Pune -> Rotterdam export PDFs with 4 realistic planted traps
├── tests/
│   └── test_verifier.py # 29 deterministic, auth/IDOR, fleet, copilot, PDF, fallback & regression tests
├── DESIGN.md
├── LICENSE              # Apache License 2.0
├── SPEC.md
├── Dockerfile
├── deploy.ps1
└── requirements.txt
```

---

## Local Quickstart (Windows PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY=<your_key>
# Optional model override (default: gemini-4-helium)

# Generate the 4 sample Pune export PDFs
python sample_data/generate_samples.py

# Run full test suite (29 tests)
pytest -v

# Start local server at http://127.0.0.1:8080
uvicorn backend.main:app --host 127.0.0.1 --port 8080
```

## One-Command Google Cloud Run Deployment

No local Docker build required — `deploy.ps1` offloads image builds to GCP Cloud Build, injects `GEMINI_API_KEY` via an ephemeral `--env-vars-file` deleted immediately after deploy, and enforces `--min-instances 0 --max-instances 1` (`$0.00/hr` idle):

```powershell
.\deploy.ps1 -ProjectId "<your-gcp-project-id>" -ServiceName "clearport"
```

## License

Copyright 2026 Pushkar Kumar. Licensed under the [Apache License, Version 2.0](LICENSE).
