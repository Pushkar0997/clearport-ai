# ClearPort AI

**Catch export paperwork errors before banks freeze payment or ports fine your cargo.**

ClearPort AI is a zero-integration **Export Document Audit, Indian Customs, Fleet Tracking & Live Port Intelligence platform** built for **Gemini 4 Sprints — Pune Edition (Dec 2026)**.

- **Live Production App (Permanent · Vercel):** https://clearport-trade.vercel.app
- **Hackathon Cloud Run Mirror (Mumbai):** https://clearport-dbsiezvekq-el.a.run.app
- **Demo Video (1:57 HD, YouTube):** https://youtu.be/rs3K2dbnUtA
- **License:** [Apache License 2.0](LICENSE)

---

## What Problem Does It Solve? (In Plain English)

When an exporter ships goods internationally under a **Letter of Credit (LC)** — a bank's guarantee to pay *only if every shipping PDF matches word-for-word* — four documents must agree strictly: the **Letter of Credit**, **Commercial Invoice**, **Packing List**, and **Bill of Lading (B/L)** (the ocean carrier's cargo receipt).

Under global banking law (**ICC UCP 600** / **ISBP 821**), a single mismatch — a 2-day late ship loading date, a missing material spec, a 140 kg container weight gap, or one missing sentence for India's **RoDTEP** export tax-rebate scheme — causes banks to refuse payment for **7–14 days**, charges **USD 375+** in amendment fees, forfeits **USD 1,425+** in government refunds, and triggers daily port storage fines (*demurrage & detention*).

---

## Why a 2-Layer Hybrid Architecture?

Asking a plain AI chatbot *"does this invoice pass bank rules?"* fails in production — LLMs get cent-level math wrong, misread calendar cutoffs, and invent fake trade fields on blank or unrelated PDFs. ClearPort AI separates **perception** from **verification**:

| Layer | Engine | What It Does | Key Safeguards |
| :--- | :--- | :--- | :--- |
| **Layer 1: Perception & Live Web Intel** | **Gemini 4 Helium** (`google-genai` Interactions API) | Extracts strict Pydantic v2 JSON from 1–6 raw shipping PDFs (`4.3s`); runs live Google Search for port disruptions & customs duties (`2.3s`); powers the upload-enabled AI Copilot. | `store=False` zero-retention privacy; `HTTP 422` Non-Trade PDF Guard; exponential backoff + fallback (`gemini-4-hydrogen` → `gemini-3.5-flash-lite`) on `429`/`503`. |
| **Layer 2: Verification & Math** | **Pure Python** (22 atomic rules, `Decimal` math, zero LLM calls) | Cross-checks dates, cent-level amount tolerances (`+$0.01`), goods specs, container weights (`IMO SOLAS VGM`), ports, Incoterms, 8-digit `ITC-HS` product codes, and `RoDTEP` wording. | 100% reproducible `PASS` / `FAIL` / `SKIPPED` proof traces; inline **Fix & Re-Verify** (`POST /api/reaudit`); downloadable ReportLab A4 PDF (`POST /api/audit/report-pdf`). |

---

## 60-Second Judge Walkthrough (Live — No Login Wall)

Open **https://clearport-dbsiezvekq-el.a.run.app** — every view runs live without signing in:

1. **Overview (`/`):** Live fleet status (**5 Active Shipments · USD 952,900**, **2 Needs Action**), clickable **7-Stage Factory-to-Bank** timeline, and a role switcher (**Exporter / Importer / Customs Agent / Freight Forwarder / Banker**).
2. **Fleet & Satellite Tracker (`/tracker`):**
   - Switch across 5 global shipments (**Mumbai → Rotterdam**, **Mundra → Hamburg**, **Mumbai → Dubai**, **Mundra → New York**, **Chennai → Singapore**) on an interactive **3D Orbital Globe** (`three-scenes.js`, GPU idle-sleep via `IntersectionObserver`).
   - Click any port pin (e.g., **`INNSA`** — Mumbai's Nhava Sheva port) to zoom into **real Esri Satellite imagery** (`tactical-map.js` — Satellite + Dark Radar toggle, vessel tracks, customs gates, and Direct Port Entry savings).
   - Click any of the **7 stages** (e.g., **`2. Factory → Port`**) to expand operational checklists and view the live **140 kg SOLAS container-weight mismatch** alert.
3. **Document Audit & Instant Fix Loop (`/workbench`):**
   - Drag-and-drop **1–6 PDFs** (`POST /api/audit`) or click **`Re-Scan 4 Sample PDFs Live`** on the bundled Pune → Rotterdam export packet.
   - Immediately catches all **5 planted errors (USD 1,800 immediate risk)**: `UCP-001` ship loaded 2 days late, `UCP-005` missing `"Grade EN24, Heat Treated"` spec, `UCP-006A` 140 kg weight conflict, `IND-001` mismatched 8-digit customs product code (`8483.10.91` vs `8483.10.99`), and `IND-002` missing Indian RoDTEP tax-rebate clause.
   - Click **`Fix & Re-Verify`** → **`Auto-Fill Compliant Values`** → **`Re-Verify Shipment`** (`POST /api/reaudit`) to flip status live from **`Bank Rejection Risk`** to **`Bank-Ready` (`22/22 checks passed`)**, copy the bank amendment draft, or click **`Download PDF Report`**.
4. **Ports & Delay Fines Calculator (`/ports`):** Slide **Estimated Delay** to calculate exact daily port storage and container fines (**INR 1,74,511** at 5 days), then click **`Check Live Route Conditions`** (`POST /api/trade-intel/route`) for real Google Search disruption alerts and backup port routing.
5. **Cost Savings & Shipping Contracts (`/savings`):** Filter savings playbooks, inspect the interactive **Incoterms 2020** (`EXW`–`DDP`) risk-transfer bar + 110% marine insurance calculator, and run **`Run Insurance & HS Check`** (`POST /api/trade-intel/advisory`).
6. **Personal Workspace & Multimodal AI Copilot (`/workspace` + `Ask ClearPort AI`):** Optional 1-click **`Instant Demo Sign In`** (zero-cost SQLite auth with `scrypt` + SHA-256 `HttpOnly`/`Secure` cookies, saved audit history, and Indian DPDP export/delete controls) plus a floating **AI Trade Copilot** with direct PDF/image upload, voice input, and optional live web search.
7. **Developers & Architecture (`/developers`, `/rules`, `/documents`, `/api-console`):** Test cent-level `Decimal` precision (`+$0.01` over LC tolerance), inspect SHA-256 PDF digests, or run every REST endpoint directly.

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
