"""ClearPort AI — FastAPI Application Entrypoint (Stateless Cloud Run Ready)."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import time
from datetime import date
from pathlib import Path
from typing import Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse

from backend.extractor import (
    MAX_FILE_BYTES,
    MAX_TOTAL_BYTES,
    MAX_UPLOAD_FILES,
    ExtractionError,
    ValidationUploadError,
    extract_trade_documents,
    get_configured_model,
    get_sample_clean_bundle,
    get_sample_trapped_bundle,
    is_gemini_configured,
    is_mock_fallback_enabled,
    sanitize_filename,
)
from backend.schemas import (
    AuditReport,
    DocumentBundle,
    DocumentDigest,
    RuleDefinition,
    SamplePacketMetadata,
    SamplePacketResponse,
)
from backend.verifier import RULE_CATALOG, verify_bundle

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("clearport-ai")

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
FRONTEND_INDEX = FRONTEND_DIR / "index.html"
FRONTEND_ASSETS_DIR = FRONTEND_DIR / "assets"
SAMPLE_DATA_DIR = BASE_DIR / "sample_data"
READ_CHUNK_BYTES = 1024 * 1024  # 1 MB bounded streaming chunk
SAMPLE_REFERENCE_AUDIT_DATE = date(2026, 12, 18)

ALLOWED_STATIC_ASSETS = {
    "port-terminal.jpg": "image/jpeg",
    "cargo-vessel.jpg": "image/jpeg",
    "port-control.jpg": "image/jpeg",
}
ALLOWED_ROOT_STATIC = {
    "styles.css": "text/css; charset=utf-8",
    "app.js": "application/javascript; charset=utf-8",
}

SAMPLE_PDF_FILES = [
    "01_Letter_of_Credit.pdf",
    "02_Commercial_Invoice.pdf",
    "03_Packing_List.pdf",
    "04_Bill_of_Lading.pdf",
]

app = FastAPI(
    title="ClearPort AI",
    description=(
        "Zero-integration Export Letter of Credit (UCP 600 / ISBP 821) & "
        "Indian Customs (ICEGATE / RoDTEP) Pre-Audit Agent."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


async def _read_bounded_uploads(files: list[UploadFile]) -> list[tuple[str, bytes]]:
    """Stream uploads in bounded chunks so oversized payloads abort before exhausting RAM."""
    if not files:
        raise HTTPException(
            status_code=400,
            detail="Upload at least 1 PDF document (up to 6 PDFs per audit).",
        )
    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Too many files ({len(files)}). Maximum {MAX_UPLOAD_FILES} PDF files per audit.",
        )

    payloads: list[tuple[str, bytes]] = []
    total_bytes = 0

    for upload in files:
        safe_name = sanitize_filename(upload.filename)
        buf = bytearray()
        try:
            while True:
                chunk = await upload.read(READ_CHUNK_BYTES)
                if not chunk:
                    break
                buf.extend(chunk)
                if len(buf) > MAX_FILE_BYTES:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Uploaded file '{safe_name}' exceeds the 10 MB per-file limit.",
                    )
                if total_bytes + len(buf) > MAX_TOTAL_BYTES:
                    raise HTTPException(
                        status_code=400,
                        detail="Combined upload size exceeds the 30 MB per-request limit.",
                    )
        finally:
            await upload.close()

        total_bytes += len(buf)
        payloads.append((safe_name, bytes(buf)))

    return payloads


def _compute_sample_digests() -> list[DocumentDigest]:
    """Compute real SHA-256 checksums and byte sizes from generated sample PDFs on disk."""
    digests: list[DocumentDigest] = []
    for name in SAMPLE_PDF_FILES:
        pdf_path = SAMPLE_DATA_DIR / name
        if pdf_path.exists():
            raw = pdf_path.read_bytes()
            digests.append(
                DocumentDigest(
                    filename=name,
                    size_bytes=len(raw),
                    sha256=hashlib.sha256(raw).hexdigest(),
                )
            )
    return digests


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
@app.get("/workbench", response_class=HTMLResponse, include_in_schema=False)
@app.get("/documents", response_class=HTMLResponse, include_in_schema=False)
@app.get("/rules", response_class=HTMLResponse, include_in_schema=False)
@app.get("/api-console", response_class=HTMLResponse, include_in_schema=False)
async def serve_frontend() -> FileResponse:
    """Serve the multi-view ClearPort AI application shell for all client routes."""
    if not FRONTEND_INDEX.exists():
        raise HTTPException(status_code=500, detail="Frontend index.html is missing.")
    return FileResponse(FRONTEND_INDEX, media_type="text/html")


@app.get("/styles.css", include_in_schema=False)
async def serve_styles() -> FileResponse:
    """Serve modular ClearPort AI CSS design tokens and layout styles."""
    css_path = FRONTEND_DIR / "styles.css"
    if not css_path.exists():
        raise HTTPException(status_code=404, detail="styles.css missing on disk.")
    return FileResponse(css_path, media_type=ALLOWED_ROOT_STATIC["styles.css"])


@app.get("/app.js", include_in_schema=False)
async def serve_app_js() -> FileResponse:
    """Serve modular ClearPort AI multi-view ES application script."""
    js_path = FRONTEND_DIR / "app.js"
    if not js_path.exists():
        raise HTTPException(status_code=404, detail="app.js missing on disk.")
    return FileResponse(js_path, media_type=ALLOWED_ROOT_STATIC["app.js"])


@app.get("/assets/{asset_name}", include_in_schema=False)
async def serve_frontend_asset(asset_name: str) -> FileResponse:
    """Serve allowlisted static visual assets for the Maritime Port UI."""
    media_type = ALLOWED_STATIC_ASSETS.get(asset_name)
    if not media_type:
        raise HTTPException(status_code=404, detail="Asset not found.")
    asset_path = FRONTEND_ASSETS_DIR / asset_name
    if not asset_path.exists():
        raise HTTPException(status_code=404, detail="Asset file missing on disk.")
    return FileResponse(asset_path, media_type=media_type)


@app.get("/health")
async def health_check() -> dict[str, object]:
    """Liveness and configuration readiness endpoint for Cloud Run."""
    return {
        "status": "ok",
        "service": "clearport-ai",
        "model": get_configured_model(),
        "gemini_configured": is_gemini_configured(),
        "mock_fallback_enabled": is_mock_fallback_enabled(),
    }


@app.get("/sample-pdfs/{filename}", include_in_schema=False)
async def download_sample_pdf(filename: str) -> FileResponse:
    """Allow judges and users to download/inspect the bundled 4 Pune export PDFs."""
    if filename not in SAMPLE_PDF_FILES:
        raise HTTPException(status_code=404, detail="Sample PDF not found.")
    pdf_path = SAMPLE_DATA_DIR / filename
    if not pdf_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Sample PDFs have not been generated yet. Run sample_data/generate_samples.py.",
        )
    return FileResponse(pdf_path, media_type="application/pdf", filename=filename)


@app.get("/api/sample-packet", response_model=SamplePacketResponse)
async def run_sample_packet(
    scenario: Literal["trapped", "clean"] = Query(
        default="trapped",
        description="Use 'trapped' for the 4-trap Pune export packet or 'clean' for a 0-discrepancy reference.",
    ),
    live_gemini: bool = Query(
        default=False,
        description="If true and GEMINI_API_KEY is configured, extracts the 4 PDFs live through Gemini 4.",
    ),
) -> SamplePacketResponse:
    """Run an instant pre-audit on the bundled 4-PDF Pune automotive export packet."""
    started = time.perf_counter()
    download_urls = {name: f"/sample-pdfs/{name}" for name in SAMPLE_PDF_FILES}

    if scenario == "clean":
        bundle = get_sample_clean_bundle()
        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        report = verify_bundle(
            bundle,
            extraction_mode="mock_fixture",
            model_used=f"{get_configured_model()} (clean-reference)",
            processing_ms=elapsed_ms,
            audit_date=SAMPLE_REFERENCE_AUDIT_DATE,
        )
        metadata = SamplePacketMetadata(
            scenario="clean",
            exporter="Sahyadri Precision Components Pvt. Ltd. (Chakan MIDC, Pune)",
            importer="RheinMetallics GmbH (Rotterdam, NL)",
            issuing_bank="Deutsche Bank AG, Frankfurt",
            corridor="Nhava Sheva (INNSA) -> Rotterdam (NLRTM)",
            files=SAMPLE_PDF_FILES,
            download_urls=download_urls,
            description=(
                "Compliant reference bundle after fixing all 4 UCP 600 & Indian Customs traps "
                "(0 discrepancies, ready for clean bank presentation)."
            ),
            document_digests=[],
        )
        return SamplePacketResponse(packet_metadata=metadata, audit_report=report)

    missing_files = [name for name in SAMPLE_PDF_FILES if not (SAMPLE_DATA_DIR / name).exists()]
    if missing_files:
        raise HTTPException(
            status_code=500,
            detail=f"Sample PDFs missing on disk ({', '.join(missing_files)}). Run python sample_data/generate_samples.py.",
        )

    if live_gemini:
        if not is_gemini_configured():
            raise HTTPException(
                status_code=503,
                detail="live_gemini=true requested, but GEMINI_API_KEY is not configured.",
            )
        loaded_pdfs = [(name, (SAMPLE_DATA_DIR / name).read_bytes()) for name in SAMPLE_PDF_FILES]
        try:
            bundle, extraction_mode, model_used = await asyncio.to_thread(
                extract_trade_documents, loaded_pdfs
            )
        except ExtractionError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
    else:
        bundle = get_sample_trapped_bundle()
        extraction_mode = "mock_fixture"
        model_used = f"{get_configured_model()} (sample-fixture)"

    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    report = verify_bundle(
        bundle,
        extraction_mode=extraction_mode,
        model_used=model_used,
        processing_ms=elapsed_ms,
        audit_date=SAMPLE_REFERENCE_AUDIT_DATE,
    )
    metadata = SamplePacketMetadata(
        scenario="trapped",
        exporter="Sahyadri Precision Components Pvt. Ltd. (Chakan MIDC, Pune)",
        importer="RheinMetallics GmbH (Rotterdam, NL)",
        issuing_bank="Deutsche Bank AG, Frankfurt",
        corridor="Nhava Sheva (INNSA) -> Rotterdam (NLRTM)",
        files=SAMPLE_PDF_FILES,
        download_urls=download_urls,
        description=(
            "Pune CNC automotive export packet containing 4 realistic traps: late B/L shipment "
            "(+2 days), 140 kg weight mismatch, omitted Grade EN24/Heat Treated specs on Invoice, "
            "and 8-digit ITC-HS mismatch + missing DGFT RoDTEP declaration."
        ),
        document_digests=_compute_sample_digests(),
    )
    return SamplePacketResponse(packet_metadata=metadata, audit_report=report)


@app.get("/api/rules")
async def list_rules() -> dict[str, object]:
    """Return the single-source-of-truth catalog of deterministic Layer 2 compliance rules."""
    rules: list[RuleDefinition] = RULE_CATALOG
    return {"count": len(rules), "rules": [r.model_dump(mode="json") for r in rules]}


@app.post("/api/verify-bundle", response_model=AuditReport)
async def verify_bundle_endpoint(
    bundle: DocumentBundle,
    audit_date: Optional[date] = Query(
        default=None,
        description="Optional ISO YYYY-MM-DD audit date for UCP 600 Art. 14(c) deadline checks.",
    ),
) -> AuditReport:
    """Run deterministic Layer 2 verification directly over a structured DocumentBundle JSON (0 LLM calls)."""
    started = time.perf_counter()
    effective_date = audit_date or date.today()
    report = verify_bundle(
        bundle,
        extraction_mode="mock_fixture",
        model_used="deterministic-python-verifier",
        processing_ms=0,
        audit_date=effective_date,
    )
    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    return report.model_copy(update={"processing_ms": elapsed_ms})


@app.post("/api/audit", response_model=AuditReport)
async def audit_uploaded_pdfs(files: list[UploadFile] = File(...)) -> AuditReport:
    """Accept 1-6 export PDFs, run Gemini 4 multimodal extraction + deterministic UCP 600 audit."""
    started = time.perf_counter()
    pdf_payloads = await _read_bounded_uploads(files)

    try:
        bundle, extraction_mode, model_used = await asyncio.to_thread(
            extract_trade_documents, pdf_payloads
        )
    except ValidationUploadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExtractionError as exc:
        status_code = 503 if "GEMINI_API_KEY is not configured" in str(exc) else 502
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc

    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    logger.info(
        "Audit completed | mode=%s | files=%d | elapsed_ms=%d",
        extraction_mode,
        len(pdf_payloads),
        elapsed_ms,
    )
    return verify_bundle(
        bundle,
        extraction_mode=extraction_mode,
        model_used=model_used,
        processing_ms=elapsed_ms,
        audit_date=date.today(),
    )
