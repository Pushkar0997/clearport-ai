# ClearPort AI

Zero-integration **Export Letter of Credit (UCP 600 / ISBP 821), Indian Customs (ICEGATE / RoDTEP) & Live Trade Intelligence Operating System** built for **Gemini 4 Sprints Pune (Dec 19, 2026)**.

## Why a 2-Layer Hybrid Architecture?

Pure LLM wrappers hallucinate banking arithmetic, tolerance bounds, and calendar-day shipment cutoffs — or silently invent fake LC fields when given a non-trade PDF. ClearPort AI cleanly separates **multimodal perception & live web grounding** from **deterministic banking/customs math**:

1. **Layer 1 — Multimodal Extraction & Live Search Grounding (`backend/config.py`, `backend/extractor.py`, `backend/trade_intel.py`):**
   - Official `google-genai` Python SDK (**Interactions API**, `store=False` for zero banking-document retention), defaulting to **`gemini-4-neon`** with automatic exponential backoff + fallback (`gemini-4-hydrogen` → `gemini-3.5-flash-lite`) on transient HTTP `429`/`503` spikes.
   - Strict **Non-Trade PDF Guard** (`HTTP 422`): uploading a resume, blank page, or unrelated PDF returns a clear friendly error instead of fabricated fields or a 500 traceback.
   - Live **Google Search Grounding** (`tools=[{"type": "google_search"}]`) powers real-time maritime disruption intelligence and 8-digit ITC-HS market/tariff/RoDTEP lookups with HTTP(S)-validated source citations.
2. **Layer 2 — Deterministic Verification & Cost Engine (`backend/verifier.py`, `backend/report_pdf.py`):**
   - Pure Python, **zero LLM calls**, exact `Decimal` math across **20 atomic UCP 600, ISBP 821, Incoterms 2020, and Indian Customs rules** with `PASS` / `FAIL` / `SKIPPED` proof traces.
   - Closed-loop inline **Fix & Re-Audit** (`POST /api/reaudit`) and executive **ReportLab A4 PDF Export** (`POST /api/audit/report-pdf`).

---

## 1-Minute Judge Walkthrough (Every Button & View Is Live)

1. **Port Overview (`/` — 0:00–0:10):** See the live active corridor manifest (`INNSA → NLRTM`), animated vessel clearance map, real port terminal photography, and dynamic financial exposure (`USD 1,800.00` = `$375` bank discrepancy fees + `$1,425` RoDTEP remission at risk).
2. **Live Multimodal Audit & Closed-Loop Re-Audit (`/workbench` — 0:10–0:30):**
   - Click **`Run Live gemini-4-neon on 4 PDFs`** (or drag-and-drop your own 1–6 PDFs; try uploading a non-trade resume PDF to trigger the friendly HTTP `422` guard).
   - Inspect the **5 atomic discrepancies** across the **4 planted Pune traps** (`UCP-001` late shipment +2d, `UCP-005` omitted `Grade EN24, Heat Treated`, `UCP-006A` 140 kg gross weight mismatch, `IND-001` HS `8483.10.91` vs `8483.10.99`, `IND-002` missing RoDTEP declaration) alongside inline PDF previews in the **`PDFs`** tab.
   - Click **`Fix & Re-Audit`** → **`Auto-Fill Compliant Values`** → **`Re-Verify Bundle Now`** (`POST /api/reaudit`) — watch status flip live from **`BANK REJECT RISK`** to **`CLEAR — BANKABLE`** (`0` discrepancies, `USD 0.00` exposure, emerald corridor map).
   - Click **`Download PDF Report`** (`POST /api/audit/report-pdf`) to download a formatted multi-page ReportLab A4 compliance dossier.
3. **Live Google Search Trade Intelligence (`/trade-intel` — 0:30–0:50):**
   - Drag the **Delay Days** slider to see exact INR/USD port demurrage + container detention + LC delay penalty recalculate live, then click **`Run Live Route Intelligence`** (`POST /api/trade-intel/route`) for real public Red Sea/Suez/port disruption alerts, backup routing, Delay Notice Email, and clickable Google Search citations.
   - Switch to **Cargo Insurance, Incoterms 2020 & HS Market Advisor** (`POST /api/trade-intel/advisory`) to inspect deterministic ICC Incoterms 2020 risk transfer, exact 110% UCP 600 Art. 28 marine insurance cover, and grounded 8-digit ITC-HS importing markets & DGFT RoDTEP incentives.
4. **Deterministic Boundary Proof & API Console (`/rules` & `/api-console` — 0:50–1:00):**
   - Click **`Try USD 149,625.01 (+0.01 Overdraw)`** in `/rules` (`POST /api/verify-bundle`) to prove exact cent-level Python `Decimal` precision (`UCP-004B` flips to `FAIL` at +$0.01).
   - Open `/api-console` or `/docs` to execute any endpoint live and copy `curl` / `powershell` / `python` snippets.

---

## Project Structure

```text
clearport-ai/
├── backend/
│   ├── config.py        # Centralized .env config, fallback chain, secret-safe INFO logging, 429/503 retry
│   ├── schemas.py       # Strict Pydantic v2 DTOs & HTTP(S) citation validators
│   ├── extractor.py     # Layer 1 Gemini 4 multimodal extraction + HTTP 422 Non-Trade PDF Guard
│   ├── verifier.py      # Layer 2 20-rule deterministic UCP 600 / ISBP 821 / ICEGATE engine
│   ├── report_pdf.py    # In-memory ReportLab A4 executive compliance report generator
│   ├── trade_intel.py   # Live Google Search route/HS intel + deterministic demurrage & Incoterms math
│   └── main.py          # Stateless FastAPI application & SPA shell routes
├── frontend/
│   ├── index.html       # 6-view shell, command rail, native <dialog> palette & mobile drawer, toast region
│   ├── styles.css       # Maritime Navy / Port Amber / Archival Paper tokens & 60fps CSS motion
│   ├── app.js           # Modular History API router & live interactive client
│   └── assets/          # Real maritime editorial photography (port-terminal, cargo-vessel, port-control)
├── sample_data/
│   └── generate_samples.py  # Generates 4 realistic Pune -> Rotterdam export PDFs with 4 planted traps
├── tests/
│   └── test_verifier.py # 20 deterministic, security, pagination, fallback, and FastAPI integration tests
├── DESIGN.md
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
# Edit .env and set GEMINI_API_KEY=<your_key> (GEMINI_MODEL defaults to gemini-4-neon)

# Generate the 4 sample Pune export PDFs
python sample_data/generate_samples.py

# Run unit, security, PDF, fallback, and API test suite
pytest -v

# Start local Maritime Compliance OS at http://127.0.0.1:8080
uvicorn backend.main:app --host 127.0.0.1 --port 8080
```

## One-Command Cloud Run Deployment (Once GCP Credits Activate)

No local Docker build required — `deploy.ps1` offloads container builds to Cloud Build and injects `GEMINI_API_KEY` at deploy time via Cloud Run env vars (never baked into the image):

```powershell
$env:GEMINI_API_KEY = (Get-Content .env | Where-Object { $_ -like 'GEMINI_API_KEY=*' }) -replace '^GEMINI_API_KEY=', ''
.\deploy.ps1 -ProjectId "<your-gcp-project-id>"
```
