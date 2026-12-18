# ClearPort AI

Zero-integration **Export Letter of Credit (UCP 600 / ISBP 821) & Indian Customs (ICEGATE / RoDTEP) Pre-Audit Agent** built for **Gemini 4 Sprints Pune (Dec 19, 2026)**.

## Why a 2-Layer Hybrid Architecture?

Pure LLM wrappers hallucinate banking arithmetic, tolerance bounds, and calendar-day shipment cutoffs. ClearPort AI splits perception from verification:

1. **Layer 1 — Multimodal Extraction (`backend/extractor.py`):** Uses the official `google-genai` Python SDK (`Interactions API`, defaulting to `gemini-4-hydrogen` with `store=False`) to parse 1–6 scanned trade PDFs into strict Pydantic JSON with verbatim page citations.
2. **Layer 2 — Deterministic Verification Engine (`backend/verifier.py`):** Pure Python, **zero LLM calls**, exact `Decimal` math across 10 UCP 600, ISBP 821, Incoterms 2020, and Indian Customs rules:
   - Late Shipment (`UCP 600 Art. 14(c) / 6(d)`)
   - LC Expiry & 21-Day Presentation Cutoff (`UCP 600 Art. 6(d) / 14(c)`)
   - Currency Match & Overdrawing Tolerance (`UCP 600 Art. 18(b) / 30`)
   - Verbatim Invoice Goods Description Correspondence (`UCP 600 Art. 18(c)`)
   - Cross-Document Gross/Net Weight, Package Count & Tare Physics (`UCP 600 Art. 14(d)`)
   - Port Routing, Incoterms 2020 & B/L Freight-Terms Consistency (`UCP 600 Art. 20(a)(iii)`)
   - Indian Customs 8-Digit ITC-HS Alignment & Mandatory DGFT RoDTEP Claim Declaration

## Bundled Pune Automotive Export Sample Packet

`sample_data/generate_samples.py` generates 4 realistic PDFs for **Sahyadri Precision Components Pvt. Ltd. (Chakan MIDC, Pune)** exporting to **RheinMetallics GmbH (Rotterdam, NL)** under a **Deutsche Bank AG** Letter of Credit with 4 planted real-world discrepancies:

1. **Late Shipment (`CRITICAL`):** LC Latest Shipment `2026-12-10` vs B/L On-Board `2026-12-12`.
2. **Gross Weight Mismatch (`HIGH`):** Packing List `4,820.00 kg` vs B/L `4,680.00 kg` (`140 kg` delta).
3. **Goods Description Omission (`CRITICAL`):** LC requires `Grade EN24, Heat Treated`; Invoice omits both specs.
4. **ITC-HS & RoDTEP Trap (`HIGH`):** Invoice HS `8483.10.91` vs LC/Packing List `8483.10.99`, plus missing DGFT RoDTEP declaration.

## Local Quickstart (Windows PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env

# Generate the 4 sample Pune export PDFs
python sample_data/generate_samples.py

# Run deterministic & API test suite
pytest -v

# Start local workbench at http://127.0.0.1:8080
uvicorn backend.main:app --host 127.0.0.1 --port 8080
```

## Cloud Run Deployment (At Venue)

Once GDG Cloud credits are active:

```powershell
.\deploy.ps1 -ProjectId "<your-gcp-project-id>" -GeminiApiKey "<your-gemini-api-key>"
```
