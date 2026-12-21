"""ClearPort AI — FastAPI Application Entrypoint (Stateless Cloud Run Ready).

Feature overview & use cases:
- Serves the enterprise multi-view ClearPort SPA (`/`, `/tracker`, `/workbench`, `/ports`,
  `/savings`, `/workspace`, `/trade-intel`, `/developers`, `/documents`, `/rules`, `/api-console`)
  alongside versioned static assets and sample PDFs.
- Zero-cost SQLite authentication & personalized workspaces (`/api/auth/*`, `/api/workspace/audits/*`).
- Conversational AI Trade Copilot (`POST /api/copilot/chat`) with live Gemini 4 + optional Google Search.
- Layer 1 + Layer 2 PDF audit endpoints (`GET /api/sample-packet`, `POST /api/audit`)
  with bounded chunked streaming, HTTP 422 Non-Trade PDF Guard, and 429/503 retry/fallback.
- Closed-loop inline Fix & Re-Audit (`POST /api/reaudit`) and direct rule verification
  (`GET /api/rules`, `POST /api/verify-bundle`).
- Executive ReportLab PDF dossier download (`POST /api/audit/report-pdf`).
- Live Google Search-grounded Route Disruption + Demurrage (`POST /api/trade-intel/route`)
  and Cargo Insurance / Incoterms 2020 / ITC-HS Advisory (`POST /api/trade-intel/advisory`).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import ValidationError

from backend.auth import (
    SESSION_COOKIE_NAME,
    SESSION_TTL_DAYS,
    AuthError,
    DuplicateEmailError,
    InvalidCredentialsError,
    NotFoundError,
    authenticate_user,
    count_user_audits,
    delete_user_account,
    delete_user_audit,
    export_user_workspace,
    get_user_audit,
    get_user_by_session_token,
    init_auth_db,
    list_user_audits,
    login_demo_account,
    register_user,
    revoke_session_token,
    save_user_audit,
    update_user_profile,
)
from backend.config import (
    BASE_DIR,
    MAX_FILE_BYTES,
    MAX_FILES_PER_AUDIT,
    MAX_PDF_SIZE_MB,
    MAX_TOTAL_BYTES,
    READ_CHUNK_BYTES,
    SERVICE_NAME,
    GeminiTransientError,
    configure_logging,
    get_configured_model,
    get_cors_origins,
    get_model_fallback_chain,
    is_gemini_configured,
    is_mock_fallback_enabled,
    log_function_call,
)
from backend.copilot import (
    MAX_COPILOT_FILES,
    MAX_COPILOT_TOTAL_BYTES,
    CopilotError,
    CopilotUploadValidationError,
    run_copilot_chat,
)
from backend.extractor import (
    MAX_UPLOAD_FILES,
    ExtractionError,
    NonTradeDocumentError,
    ValidationUploadError,
    extract_trade_documents,
    get_sample_clean_bundle,
    get_sample_trapped_bundle,
    sanitize_filename,
)
from backend.fleet import (
    create_fleet_shipment,
    delete_fleet_shipment,
    init_fleet_db,
    list_fleet_shipments,
    update_fleet_shipment,
)
from backend.rate_limit import (
    enforce_ai_rate_limit,
    get_ai_rate_limit_config,
    get_cached_intel,
    set_cached_intel,
)
from backend.report_pdf import generate_audit_report_pdf, safe_pdf_download_name
from backend.schemas import (
    AuditReport,
    AuthSessionResponse,
    CopilotChatRequest,
    CopilotChatResponse,
    DocumentBundle,
    DocumentDigest,
    FleetShipment,
    FleetShipmentCreateRequest,
    FleetShipmentUpdateRequest,
    FleetSummaryResponse,
    LoginRequest,
    ProfileUpdateRequest,
    ReauditRequest,
    RegisterRequest,
    RouteIntelRequest,
    RouteIntelResponse,
    RuleDefinition,
    SamplePacketMetadata,
    SamplePacketResponse,
    SaveAuditRequest,
    SavedAuditDetail,
    SavedAuditSummary,
    TradeAdvisoryRequest,
    TradeAdvisoryResponse,
    UserProfile,
    WorkspaceExportResponse,
)
from backend.trade_intel import (
    TradeIntelError,
    generate_route_intelligence,
    generate_trade_advisory,
)
from backend.verifier import RULE_CATALOG, verify_bundle

logger = configure_logging()

FRONTEND_DIR = BASE_DIR / "frontend"
FRONTEND_INDEX = FRONTEND_DIR / "index.html"
FRONTEND_ASSETS_DIR = FRONTEND_DIR / "assets"
FRONTEND_VENDOR_DIR = FRONTEND_DIR / "vendor"
SAMPLE_DATA_DIR = BASE_DIR / "sample_data"
SAMPLE_REFERENCE_AUDIT_DATE = date(2026, 12, 18)

ALLOWED_STATIC_ASSETS = {
    "port-terminal.jpg": "image/jpeg",
    "cargo-vessel.jpg": "image/jpeg",
    "og-cover.jpg": "image/jpeg",
}
ALLOWED_ROOT_STATIC = {
    "styles.css": "text/css; charset=utf-8",
    "app.js": "application/javascript; charset=utf-8",
    "corridors.js": "application/javascript; charset=utf-8",
    "three-scenes.js": "application/javascript; charset=utf-8",
    "tactical-map.js": "application/javascript; charset=utf-8",
}
ALLOWED_VENDOR_STATIC = {
    "three.module.min.js": "application/javascript; charset=utf-8",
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

if not os.getenv("VERCEL"):
    app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_compliance_headers(request: Request, call_next):
    """Attach defensive browser security & privacy headers on every HTTP response."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)")
    if _is_https_request(request):
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


init_auth_db()
init_fleet_db()


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or proto == "https"


def _set_session_cookie(response: Response, request: Request, raw_token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=SESSION_TTL_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        path="/",
    )


def _clear_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )


def _require_authenticated_user(request: Request) -> UserProfile:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    user = get_user_by_session_token(token)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Please sign in or create a free ClearPort account to access your workspace.",
        )
    return user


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
                        detail=f"Uploaded file '{safe_name}' exceeds the {MAX_PDF_SIZE_MB} MB per-file limit.",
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


async def _read_bounded_copilot_uploads(files: list[UploadFile]) -> list[tuple[str, bytes]]:
    """Stream Copilot chat attachments in bounded chunks (max 3 files, 10 MB each, 20 MB total)."""
    if not files:
        raise HTTPException(status_code=400, detail="Attach at least 1 PDF or document image.")
    if len(files) > MAX_COPILOT_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Too many files attached ({len(files)}). Maximum {MAX_COPILOT_FILES} files per chat message.",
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
                        detail=f"Attached file '{safe_name}' exceeds the {MAX_PDF_SIZE_MB} MB per-file limit.",
                    )
                if total_bytes + len(buf) > MAX_COPILOT_TOTAL_BYTES:
                    raise HTTPException(
                        status_code=400,
                        detail="Combined Copilot attachments exceed the 20 MB per-message limit.",
                    )
        finally:
            await upload.close()

        total_bytes += len(buf)
        payloads.append((safe_name, bytes(buf)))
    return payloads


_CACHED_SAMPLE_DIGESTS: Optional[list[DocumentDigest]] = None


def _compute_sample_digests() -> list[DocumentDigest]:
    """Compute and cache SHA-256 checksums and byte sizes from generated sample PDFs on disk."""
    global _CACHED_SAMPLE_DIGESTS
    if _CACHED_SAMPLE_DIGESTS is not None:
        return list(_CACHED_SAMPLE_DIGESTS)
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
    if len(digests) == len(SAMPLE_PDF_FILES):
        _CACHED_SAMPLE_DIGESTS = digests
    return list(digests)


NO_CACHE_HEADERS = {"Cache-Control": "no-cache, must-revalidate"}


@app.get("/", response_class=HTMLResponse, include_in_schema=False)
@app.get("/tracker", response_class=HTMLResponse, include_in_schema=False)
@app.get("/workbench", response_class=HTMLResponse, include_in_schema=False)
@app.get("/ports", response_class=HTMLResponse, include_in_schema=False)
@app.get("/savings", response_class=HTMLResponse, include_in_schema=False)
@app.get("/workspace", response_class=HTMLResponse, include_in_schema=False)
@app.get("/trade-intel", response_class=HTMLResponse, include_in_schema=False)
@app.get("/developers", response_class=HTMLResponse, include_in_schema=False)
@app.get("/documents", response_class=HTMLResponse, include_in_schema=False)
@app.get("/rules", response_class=HTMLResponse, include_in_schema=False)
@app.get("/api-console", response_class=HTMLResponse, include_in_schema=False)
async def serve_frontend() -> FileResponse:
    """Serve the multi-view ClearPort AI application shell for all client routes."""
    if not FRONTEND_INDEX.exists():
        raise HTTPException(status_code=500, detail="Frontend index.html is missing.")
    return FileResponse(FRONTEND_INDEX, media_type="text/html", headers=NO_CACHE_HEADERS)


@app.get("/styles.css", include_in_schema=False)
async def serve_styles() -> FileResponse:
    """Serve modular ClearPort AI CSS design tokens and layout styles."""
    css_path = FRONTEND_DIR / "styles.css"
    if not css_path.exists():
        raise HTTPException(status_code=404, detail="styles.css missing on disk.")
    return FileResponse(css_path, media_type=ALLOWED_ROOT_STATIC["styles.css"], headers=NO_CACHE_HEADERS)


@app.get("/app.js", include_in_schema=False)
async def serve_app_js() -> FileResponse:
    """Serve modular ClearPort AI multi-view ES application script."""
    js_path = FRONTEND_DIR / "app.js"
    if not js_path.exists():
        raise HTTPException(status_code=404, detail="app.js missing on disk.")
    return FileResponse(js_path, media_type=ALLOWED_ROOT_STATIC["app.js"], headers=NO_CACHE_HEADERS)


@app.get("/corridors.js", include_in_schema=False)
async def serve_corridors_js() -> FileResponse:
    """Serve lightweight maritime corridor coordinate registry (no WebGL dependency)."""
    js_path = FRONTEND_DIR / "corridors.js"
    if not js_path.is_file():
        raise HTTPException(status_code=404, detail="corridors.js missing on disk.")
    return FileResponse(js_path, media_type=ALLOWED_ROOT_STATIC["corridors.js"], headers=NO_CACHE_HEADERS)


@app.get("/three-scenes.js", include_in_schema=False)
async def serve_three_scenes_js() -> FileResponse:
    """Serve interactive Three.js 3D Maritime Globe and Container Twin ES module."""
    js_path = FRONTEND_DIR / "three-scenes.js"
    if not js_path.is_file():
        raise HTTPException(status_code=404, detail="three-scenes.js missing on disk.")
    return FileResponse(js_path, media_type=ALLOWED_ROOT_STATIC["three-scenes.js"], headers=NO_CACHE_HEADERS)


@app.get("/tactical-map.js", include_in_schema=False)
async def serve_tactical_map_js() -> FileResponse:
    """Serve real-satellite & dark-radar Canvas2D geospatial operations map module."""
    js_path = FRONTEND_DIR / "tactical-map.js"
    if not js_path.is_file():
        raise HTTPException(status_code=404, detail="tactical-map.js missing on disk.")
    return FileResponse(js_path, media_type=ALLOWED_ROOT_STATIC["tactical-map.js"], headers=NO_CACHE_HEADERS)


@app.get("/vendor/{asset_name}", include_in_schema=False)
async def serve_vendor_asset(asset_name: str) -> FileResponse:
    """Serve allowlisted locally vendored ES runtime libraries (zero external CDN dependency)."""
    media_type = ALLOWED_VENDOR_STATIC.get(asset_name)
    if not media_type:
        raise HTTPException(status_code=404, detail="Vendor asset not found.")
    asset_path = FRONTEND_VENDOR_DIR / asset_name
    if not asset_path.is_file():
        raise HTTPException(status_code=404, detail="Vendor file missing on disk.")
    return FileResponse(
        asset_path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/assets/{asset_name}", include_in_schema=False)
async def serve_frontend_asset(asset_name: str) -> FileResponse:
    """Serve allowlisted static visual assets for the Maritime Port UI."""
    media_type = ALLOWED_STATIC_ASSETS.get(asset_name)
    if not media_type:
        raise HTTPException(status_code=404, detail="Asset not found.")
    asset_path = FRONTEND_ASSETS_DIR / asset_name
    if not asset_path.exists():
        raise HTTPException(status_code=404, detail="Asset file missing on disk.")
    return FileResponse(
        asset_path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/health")
async def health_check() -> dict[str, object]:
    """Liveness and configuration readiness endpoint for Cloud Run."""
    chain = get_model_fallback_chain()
    return {
        "status": "ok",
        "service": SERVICE_NAME,
        "model": get_configured_model(),
        "fallback_models": chain[1:],
        "gemini_configured": is_gemini_configured(),
        "mock_fallback_enabled": is_mock_fallback_enabled(),
        "max_pdf_size_mb": MAX_PDF_SIZE_MB,
        "max_files_per_audit": MAX_FILES_PER_AUDIT,
        "ai_rate_limit": get_ai_rate_limit_config(),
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
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        content_disposition_type="inline",
        filename=filename,
    )


@app.get("/api/sample-packet", response_model=SamplePacketResponse)
async def run_sample_packet(
    request: Request,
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
        enforce_ai_rate_limit(request, "sample_packet_live")
        loaded_pdfs = [(name, (SAMPLE_DATA_DIR / name).read_bytes()) for name in SAMPLE_PDF_FILES]
        try:
            bundle, extraction_mode, model_used = await asyncio.to_thread(
                extract_trade_documents, loaded_pdfs
            )
        except NonTradeDocumentError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except GeminiTransientError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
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


@app.post("/api/reaudit", response_model=AuditReport)
async def reaudit_edited_bundle(
    payload: ReauditRequest,
    audit_date: Optional[date] = Query(
        default=None,
        description="Optional ISO YYYY-MM-DD audit date override for UCP 600 Art. 14(c) deadline checks.",
    ),
) -> AuditReport:
    """Closed-loop Fix & Re-Audit: re-verify an inline-edited DocumentBundle deterministically."""
    started = time.perf_counter()
    effective_date = audit_date or payload.audit_date or date.today()
    log_function_call(
        logger,
        "reaudit_edited_bundle",
        audit_date=str(effective_date),
        has_lc=payload.extracted_bundle.letter_of_credit is not None,
        has_inv=payload.extracted_bundle.commercial_invoice is not None,
        has_pl=payload.extracted_bundle.packing_list is not None,
        has_bl=payload.extracted_bundle.bill_of_lading is not None,
    )
    report = verify_bundle(
        payload.extracted_bundle,
        extraction_mode="reaudit_inline",
        model_used="deterministic-python-reaudit",
        processing_ms=0,
        audit_date=effective_date,
    )
    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    logger.info(
        "Re-audit completed | status=%s | discrepancies=%d | elapsed_ms=%d",
        report.status,
        report.discrepancy_count,
        elapsed_ms,
    )
    return report.model_copy(update={"processing_ms": elapsed_ms})


@app.post("/api/audit/report-pdf")
async def export_audit_report_pdf(report: AuditReport) -> Response:
    """Generate and stream an executive ClearPort AI Pre-Audit Report PDF (`application/pdf`)."""
    log_function_call(
        logger,
        "export_audit_report_pdf",
        status=report.status,
        discrepancy_count=report.discrepancy_count,
    )
    try:
        pdf_bytes = await asyncio.to_thread(generate_audit_report_pdf, report)
    except Exception as exc:
        logger.exception("Failed to generate compliance PDF report")
        raise HTTPException(
            status_code=500,
            detail="Failed to render compliance PDF report. Please verify report fields and retry.",
        ) from exc
    filename = safe_pdf_download_name(report)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/trade-intel/route", response_model=RouteIntelResponse)
async def trade_intel_route(payload: RouteIntelRequest, request: Request) -> RouteIntelResponse:
    """Live Google Search-grounded route disruption intelligence + deterministic demurrage calculator."""
    log_function_call(
        logger,
        "trade_intel_route",
        origin_port=payload.origin_port,
        destination_port=payload.destination_port,
        delay_days=payload.delay_days,
    )
    cache_payload = payload.model_dump(mode="json")
    cached = get_cached_intel("route", cache_payload)
    if cached is not None:
        return cached
    enforce_ai_rate_limit(request, "trade_intel_route")
    try:
        result = await asyncio.to_thread(generate_route_intelligence, payload)
    except GeminiTransientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except TradeIntelError as exc:
        status_code = 503 if "GEMINI_API_KEY is not configured" in str(exc) else 502
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    set_cached_intel("route", cache_payload, result)
    return result


@app.post("/api/trade-intel/advisory", response_model=TradeAdvisoryResponse)
async def trade_intel_advisory(payload: TradeAdvisoryRequest, request: Request) -> TradeAdvisoryResponse:
    """Deterministic Incoterms 2020 & marine insurance + live Google Search HS market advisor."""
    log_function_call(
        logger,
        "trade_intel_advisory",
        incoterm=payload.incoterm,
        hs_code=payload.hs_code,
        origin_port=payload.origin_port,
        destination_port=payload.destination_port,
    )
    cache_payload = payload.model_dump(mode="json")
    cached = get_cached_intel("advisory", cache_payload)
    if cached is not None:
        return cached
    enforce_ai_rate_limit(request, "trade_intel_advisory")
    try:
        result = await asyncio.to_thread(generate_trade_advisory, payload)
    except GeminiTransientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except TradeIntelError as exc:
        status_code = 503 if "GEMINI_API_KEY is not configured" in str(exc) else 502
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    set_cached_intel("advisory", cache_payload, result)
    return result


@app.post("/api/audit", response_model=AuditReport)
async def audit_uploaded_pdfs(
    request: Request,
    files: list[UploadFile] = File(...),
) -> AuditReport:
    """Accept 1-6 export PDFs, run Gemini 4 multimodal extraction + deterministic UCP 600 audit."""
    started = time.perf_counter()
    pdf_payloads = await _read_bounded_uploads(files)
    log_function_call(
        logger,
        "audit_uploaded_pdfs",
        file_count=len(pdf_payloads),
        filenames=[name for name, _ in pdf_payloads],
    )
    enforce_ai_rate_limit(request, "audit_pdf")

    try:
        bundle, extraction_mode, model_used = await asyncio.to_thread(
            extract_trade_documents, pdf_payloads
        )
    except ValidationUploadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except NonTradeDocumentError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except GeminiTransientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ExtractionError as exc:
        status_code = 503 if "GEMINI_API_KEY is not configured" in str(exc) else 502
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc

    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    logger.info(
        "Audit completed | mode=%s | model=%s | files=%d | elapsed_ms=%d",
        extraction_mode,
        model_used,
        len(pdf_payloads),
        elapsed_ms,
    )
    report = verify_bundle(
        bundle,
        extraction_mode=extraction_mode,
        model_used=model_used,
        processing_ms=elapsed_ms,
        audit_date=date.today(),
    )
    user = await asyncio.to_thread(
        get_user_by_session_token, request.cookies.get(SESSION_COOKIE_NAME)
    )
    if user is not None:
        label = f"Uploaded Audit ({len(pdf_payloads)} PDF{'s' if len(pdf_payloads) != 1 else ''})"
        await asyncio.to_thread(save_user_audit, user.id, label, report)
    return report


# ---------------------------------------------------------------------------
# Zero-Cost Auth, Personalized Profile & Saved Workspace Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/auth/me", response_model=AuthSessionResponse)
async def auth_me(request: Request, response: Response) -> AuthSessionResponse:
    """Return the active signed-in user session, or authenticated=False for guest preview."""
    response.headers["Cache-Control"] = "no-store"
    user = await asyncio.to_thread(
        get_user_by_session_token, request.cookies.get(SESSION_COOKIE_NAME)
    )
    if user is None:
        return AuthSessionResponse(authenticated=False, user=None, saved_audits_count=0)
    saved_cnt = await asyncio.to_thread(count_user_audits, user.id)
    return AuthSessionResponse(authenticated=True, user=user, saved_audits_count=saved_cnt)


@app.post("/api/auth/register", response_model=AuthSessionResponse, status_code=201)
async def auth_register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
) -> AuthSessionResponse:
    """Create a free personalized ClearPort account and start an HttpOnly session."""
    log_function_call(
        logger,
        "auth_register",
        trade_role=payload.trade_role,
        company_name=payload.company_name,
        focus_count=len(payload.focus_areas),
    )
    try:
        user, token = await asyncio.to_thread(register_user, payload)
    except DuplicateEmailError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    _set_session_cookie(response, request, token)
    return AuthSessionResponse(authenticated=True, user=user, saved_audits_count=0)


@app.post("/api/auth/login", response_model=AuthSessionResponse)
async def auth_login(
    payload: LoginRequest,
    request: Request,
    response: Response,
) -> AuthSessionResponse:
    """Authenticate with email + password and issue an HttpOnly session cookie."""
    log_function_call(logger, "auth_login", email_domain=payload.email.partition("@")[2])
    try:
        user, token = await asyncio.to_thread(authenticate_user, payload.email, payload.password)
    except InvalidCredentialsError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    _set_session_cookie(response, request, token)
    saved_cnt = await asyncio.to_thread(count_user_audits, user.id)
    return AuthSessionResponse(authenticated=True, user=user, saved_audits_count=saved_cnt)


@app.post("/api/auth/demo-login", response_model=AuthSessionResponse)
async def auth_demo_login(request: Request, response: Response) -> AuthSessionResponse:
    """One-click sign-in to the pre-seeded Sahyadri Precision Components demo workspace."""
    log_function_call(logger, "auth_demo_login")
    try:
        user, token = await asyncio.to_thread(login_demo_account)
    except AuthError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    _set_session_cookie(response, request, token)
    saved_cnt = await asyncio.to_thread(count_user_audits, user.id)
    return AuthSessionResponse(authenticated=True, user=user, saved_audits_count=saved_cnt)


@app.post("/api/auth/logout", response_model=AuthSessionResponse)
async def auth_logout(request: Request, response: Response) -> AuthSessionResponse:
    """Revoke the active SQLite session and clear the HttpOnly session cookie."""
    log_function_call(logger, "auth_logout")
    await asyncio.to_thread(revoke_session_token, request.cookies.get(SESSION_COOKIE_NAME))
    _clear_session_cookie(response, request)
    return AuthSessionResponse(authenticated=False, user=None, saved_audits_count=0)


@app.patch("/api/auth/profile", response_model=AuthSessionResponse)
async def auth_update_profile(
    payload: ProfileUpdateRequest,
    request: Request,
) -> AuthSessionResponse:
    """Update the signed-in user's role, company, corridor, currency, and focus priorities."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    log_function_call(logger, "auth_update_profile", trade_role=payload.trade_role)
    try:
        updated = await asyncio.to_thread(update_user_profile, user.id, payload)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    saved_cnt = await asyncio.to_thread(count_user_audits, updated.id)
    return AuthSessionResponse(authenticated=True, user=updated, saved_audits_count=saved_cnt)


@app.get("/api/workspace/audits", response_model=list[SavedAuditSummary])
async def workspace_list_audits(request: Request) -> list[SavedAuditSummary]:
    """List saved shipment audits belonging to the authenticated user."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    return await asyncio.to_thread(list_user_audits, user.id)


@app.post("/api/workspace/audits", response_model=SavedAuditSummary, status_code=201)
async def workspace_save_audit(
    payload: SaveAuditRequest,
    request: Request,
) -> SavedAuditSummary:
    """Save the active or re-verified shipment audit into the signed-in user's workspace."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    log_function_call(logger, "workspace_save_audit", label=payload.label)
    return await asyncio.to_thread(save_user_audit, user.id, payload.label, payload.report)


@app.get("/api/workspace/audits/{audit_id}", response_model=SavedAuditDetail)
async def workspace_get_audit(audit_id: str, request: Request) -> SavedAuditDetail:
    """Load a full saved shipment audit owned by the authenticated user."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    try:
        return await asyncio.to_thread(get_user_audit, user.id, audit_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/workspace/audits/{audit_id}", status_code=204)
async def workspace_delete_audit(audit_id: str, request: Request) -> Response:
    """Remove a saved shipment audit owned by the authenticated user."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    try:
        await asyncio.to_thread(delete_user_audit, user.id, audit_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(status_code=204)


@app.get("/api/workspace/export", response_model=WorkspaceExportResponse)
async def workspace_export_data(request: Request, response: Response) -> WorkspaceExportResponse:
    """Export the authenticated user's profile and saved audits (DPDP Act 2023 / GDPR portability)."""
    response.headers["Cache-Control"] = "no-store"
    user = await asyncio.to_thread(_require_authenticated_user, request)
    log_function_call(logger, "workspace_export_data", user_id=user.id[:8])
    try:
        profile, audits = await asyncio.to_thread(export_user_workspace, user.id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    fleet_summary = await asyncio.to_thread(list_fleet_shipments, user.id, user.trade_role)
    return WorkspaceExportResponse(
        exported_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        privacy_notice=(
            "Contains only your ClearPort account profile, explicitly saved shipment audits, and tracked fleet records. "
            "No password hashes, session tokens, or retained Gemini model copies are stored."
        ),
        profile=profile,
        saved_audits=audits,
        fleet_shipments=fleet_summary.shipments,
    )


@app.delete("/api/auth/account", status_code=204)
async def auth_delete_account(request: Request) -> Response:
    """Permanently delete the authenticated non-demo user account and all saved audits (right to erasure)."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    log_function_call(logger, "auth_delete_account", user_id=user.id[:8])
    try:
        await asyncio.to_thread(delete_user_account, user.id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except AuthError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    resp = Response(status_code=204)
    _clear_session_cookie(resp, request)
    return resp


# ---------------------------------------------------------------------------
# Multi-Shipment Fleet Management Endpoints (Sellers & Buyers Monthly Ops)
# ---------------------------------------------------------------------------


@app.get("/api/fleet/shipments", response_model=FleetSummaryResponse)
async def fleet_list_shipments(
    request: Request,
    response: Response,
    status: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None, max_length=120),
    role: str = Query(default="seller", max_length=24),
) -> FleetSummaryResponse:
    """List the user's persisted monthly shipment fleet (or read-only starter fleet for guests)."""
    response.headers["Cache-Control"] = "no-store"
    user = await asyncio.to_thread(
        get_user_by_session_token, request.cookies.get(SESSION_COOKIE_NAME)
    )
    effective_role = user.trade_role if user is not None else role
    return await asyncio.to_thread(
        list_fleet_shipments,
        user.id if user is not None else None,
        effective_role,
        status,
        search,
    )


@app.post("/api/fleet/shipments", response_model=FleetShipment, status_code=201)
async def fleet_create_shipment(
    payload: FleetShipmentCreateRequest,
    request: Request,
) -> FleetShipment:
    """Add a new outbound export or inbound purchase order shipment to the signed-in user's fleet."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    log_function_call(
        logger,
        "fleet_create_shipment",
        origin=payload.origin_code,
        dest=payload.dest_code,
        direction=payload.direction,
    )
    return await asyncio.to_thread(create_fleet_shipment, user.id, payload)


@app.patch("/api/fleet/shipments/{shipment_id}", response_model=FleetShipment)
async def fleet_update_shipment(
    shipment_id: str,
    payload: FleetShipmentUpdateRequest,
    request: Request,
) -> FleetShipment:
    """Advance stage or update compliance metrics on a user-owned fleet shipment."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    try:
        return await asyncio.to_thread(update_fleet_shipment, user.id, shipment_id, payload)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/fleet/shipments/{shipment_id}", status_code=204)
async def fleet_delete_shipment(shipment_id: str, request: Request) -> Response:
    """Remove a shipment from the authenticated user's fleet."""
    user = await asyncio.to_thread(_require_authenticated_user, request)
    try:
        await asyncio.to_thread(delete_fleet_shipment, user.id, shipment_id)
    except NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Conversational AI Trade Copilot Endpoints (JSON + Multimodal File Upload)
# ---------------------------------------------------------------------------


@app.post("/api/copilot/chat", response_model=CopilotChatResponse)
async def copilot_chat(payload: CopilotChatRequest, request: Request) -> CopilotChatResponse:
    """Conversational Gemini 4 Trade Copilot grounded in active shipment context + optional search."""
    enforce_ai_rate_limit(request, "copilot_chat")
    try:
        return await asyncio.to_thread(run_copilot_chat, payload)
    except GeminiTransientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except CopilotError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/copilot/chat-upload", response_model=CopilotChatResponse)
async def copilot_chat_with_upload(
    request: Request,
    files: list[UploadFile] = File(...),
    message: str = Form(default=""),
    payload_json: str = Form(default="{}"),
) -> CopilotChatResponse:
    """Multimodal Gemini 4 Trade Copilot turn accepting 1-3 attached PDF/PNG/JPEG/WebP trade files."""
    attachments = await _read_bounded_copilot_uploads(files)
    if len(payload_json) > 65536:
        raise HTTPException(status_code=400, detail="Copilot metadata payload exceeds 64 KB limit.")
    try:
        raw_meta = json.loads(payload_json) if payload_json.strip() else {}
        if not isinstance(raw_meta, dict):
            raise ValueError("payload_json must be a JSON object.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid Copilot metadata JSON: {exc}") from exc

    effective_message = (message or str(raw_meta.get("message") or "")).strip()
    if not effective_message:
        effective_message = (
            "Inspect the attached trade document(s) for UCP 600, ISBP 821, SOLAS VGM, and "
            "Indian Customs (ICEGATE / RoDTEP / SCOMET) compliance risks and cost-saving fixes."
        )
    raw_meta["message"] = effective_message
    try:
        payload = CopilotChatRequest.model_validate(raw_meta)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors(include_context=False)) from exc

    enforce_ai_rate_limit(request, "copilot_chat_upload")
    try:
        return await asyncio.to_thread(run_copilot_chat, payload, attachments)
    except CopilotUploadValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except GeminiTransientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except CopilotError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
