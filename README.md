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

## 1-Minute Judge Walkthrough (Every View & Button Is Live)

1. **Overview (`/` — 0:00–0:10):** Enterprise maritime landing with real port terminal photography, a live floating **Shipment Overview** card (`Nhava Sheva → Rotterdam`, 6-stage Port-to-Port progress bar, `$1,800` immediate savings identified), an interactive **Exporter (Seller) ↔ Importer (Buyer)** toggle across the entire app, 3-step onboarding, and live container cost-savings breakdown.
2. **End-to-End Shipment Tracker (`/tracker` — 0:10–0:20):** Interactive **6-Stage Port-to-Port Lifecycle** (`Contract & LC` → `Docs Check` → `Origin Port` → `Ocean Transit` → `Rotterdam` → `Bank Release`), clickable stage detail panel, animated ocean corridor map, role-specific **Seller / Buyer Action Checklist**, and itemized **Cost-Savings Ledger**.
3. **Document Audit & Closed-Loop Fix (`/workbench` — 0:20–0:38):**
   - Upload 1–6 shipping PDFs or click **`Re-Scan 4 Sample PDFs Live`** (powered by `gemini-4-neon`; uploading a non-trade resume PDF triggers the friendly HTTP `422` guard).
   - Inspect the **5 atomic discrepancies** across the **4 planted Pune traps** (`UCP-001` late shipment +2d, `UCP-005` omitted `Grade EN24, Heat Treated`, `UCP-006A` 140 kg gross weight mismatch, `IND-001` HS `8483.10.91` vs `8483.10.99`, `IND-002` missing RoDTEP declaration) alongside inline PDFs in **`Original PDFs`**.
   - Open **`Fix & Re-Verify`** → click **`Auto-Fill Compliant Values`** → **`Re-Verify Shipment`** (`POST /api/reaudit`) to watch status flip live from **`Bank Rejection Risk`** to **`Bank-Ready`** (`0` issues, `$0.00` exposure).
   - Click **`Download PDF Report`** (`POST /api/audit/report-pdf`) to download a formatted multi-page ReportLab A4 executive compliance report.
4. **Live Ports, Routes & Demurrage (`/ports` — 0:38–0:48):** Slide **Delay Days** to calculate exact INR/USD port demurrage, container detention, and LC delay penalty live, then click **`Check Live Route Conditions`** (`POST /api/trade-intel/route`) for real Google Search Red Sea/Suez/port congestion alerts, backup routing, Delay Notice Email, and clickable citations.
5. **Cost Savings Explorer, Marine Insurance & Incoterms (`/savings` — 0:42–0:50):** Filter **Browse Ways to Save Money on Every Shipment** playbooks (Bank & LC, Customs & RoDTEP, Ports & Freight, Insurance & Terms), click **`Ask AI to solve this`** to talk or chat with **ClearPort AI Trade Copilot** (`POST /api/copilot/chat` with voice input/readout + clickable in-app actions), adjust the **Incoterms 2020** 7-stage visual bar (`EXW`–`DDP`) and 110% marine cover live, and run **`Run Insurance & HS Check`** (`POST /api/trade-intel/advisory`).
6. **Personal Workspace & Role Tailoring (`/workspace` + Sign In / Create Account — 0:50–0:56):** Guests explore the full demo freely, then sign in (or click **`Instant Demo Sign In`**) to unlock personal PDF uploads, persistent SQLite saved audits (`/api/workspace/audits`), and custom role/corridor/priority settings (`Exporter`, `Importer`, `CHA`, `Freight Forwarder`) at `$0` cost.
7. **Developers & Architecture (`/developers`, `/rules`, `/documents`, `/api-console` — 0:56–1:00):** Discreet footer link for engineers & judges: click **`Try $149,625.01 (+0.01)`** in the 20-Rule Boundary Sandbox (`POST /api/verify-bundle`) to prove exact cent-level Python `Decimal` math (`UCP-004B` flips to `FAIL` at +$0.01), verify SHA-256 PDF digests, or invoke every REST endpoint live.

---

## Project Structure

```text
clearport-ai/
├── backend/
│   ├── auth.py          # $0 SQLite auth (scrypt + SHA-256 sessions), profiles & saved workspace audits
│   ├── copilot.py       # Live Gemini 4 AI Trade Copilot + optional Google Search & action allowlist
│   ├── config.py        # Centralized .env config, fallback chain, secret-safe INFO logging, 429/503 retry
│   ├── schemas.py       # Strict Pydantic v2 DTOs & HTTP(S) citation validators
│   ├── extractor.py     # Layer 1 Gemini 4 multimodal extraction + HTTP 422 Non-Trade PDF Guard
│   ├── verifier.py      # Layer 2 20-rule deterministic UCP 600 / ISBP 821 / ICEGATE engine
│   ├── report_pdf.py    # In-memory ReportLab A4 executive compliance report generator
│   ├── trade_intel.py   # Live Google Search route/HS intel + deterministic demurrage & Incoterms math
│   └── main.py          # Stateless FastAPI application & SPA shell routes
├── frontend/
│   ├── index.html       # Enterprise top-navbar shell, Seller/Buyer toggle, native <dialog> palette & drawer
│   ├── styles.css       # Ocean Navy / Maritime Blue / Cool Mist design tokens & 60fps CSS motion
│   ├── app.js           # Modular History API router across Overview, Tracker, Audit, Ports, Savings & Dev Hub
│   └── assets/          # Real maritime photography (port-terminal, cargo-vessel, port-control)
├── sample_data/
│   └── generate_samples.py  # Generates 4 realistic Pune -> Rotterdam export PDFs with 4 planted traps
├── tests/
│   └── test_verifier.py # 23 deterministic, auth/IDOR, copilot, security, PDF, fallback & API integration tests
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
