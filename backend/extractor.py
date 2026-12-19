"""Layer 1 — Multimodal PDF Extraction using the official google-genai Interactions API.

Feature overview & use cases:
- Classifies and extracts structured fields verbatim from 1 to 6 uploaded export trade PDFs
  (MT700 Letter of Credit, Commercial Invoice, Packing List, Ocean Bill of Lading) into
  strict Pydantic v2 schemas with page-level verbatim citations.
- Enforces upload safety bounds (max 6 PDFs, max 10 MB per file, 30 MB per request, `%PDF-`
  magic-byte validation, cross-OS filename sanitization) and zero-retention (`store=False`).
- Protects public demos with a Non-Trade PDF Guard (`NonTradeDocumentError` -> HTTP 422)
  so uploading a resume, blank PDF, or non-trade document yields a friendly error instead of
  a fabricated audit or 500 traceback.
- Delegates Gemini execution to `backend.config.call_gemini_interaction_with_retry` for
  automatic exponential backoff and fallback on transient HTTP 429/503 responses.
"""

from __future__ import annotations

import base64
import logging
import re
from datetime import date
from decimal import Decimal
from pathlib import PurePosixPath, PureWindowsPath
from typing import Optional

from pydantic import BaseModel, Field

from backend.config import (
    DEFAULT_GEMINI_MODEL,
    GEMINI_TIMEOUT_SECONDS,
    MAX_FILE_BYTES,
    MAX_FILES_PER_AUDIT,
    MAX_PDF_SIZE_MB,
    MAX_TOTAL_BYTES,
    PDF_MAGIC_HEADER,
    GeminiCallError,
    GeminiTransientError,
    call_gemini_interaction_with_retry,
    get_configured_model,
    is_gemini_configured,
    is_mock_fallback_enabled,
    log_function_call,
)
from backend.schemas import (
    BillOfLading,
    CommercialInvoice,
    DocumentBundle,
    ExtractionMode,
    FieldCitation,
    LetterOfCredit,
    PackingList,
)

logger = logging.getLogger(__name__)

# Backward-compatible constant alias used across main.py and tests.
MAX_UPLOAD_FILES = MAX_FILES_PER_AUDIT

NON_TRADE_PDF_MESSAGE = (
    "No valid trade document detected. Please upload a Letter of Credit, "
    "Commercial Invoice, Packing List, or Bill of Lading."
)


class ExtractionError(RuntimeError):
    """Raised when PDF extraction fails or Gemini credentials are unavailable."""


class NonTradeDocumentError(ValueError):
    """Raised when uploaded PDF(s) do not contain any valid export trade document (HTTP 422)."""


class ValidationUploadError(ValueError):
    """Raised when uploaded PDF payloads violate size, count, or file-signature bounds."""


# ---------------------------------------------------------------------------
# Clean JSON-Schema DTOs for Gemini 4 structured output (ISO dates + floats)
# ---------------------------------------------------------------------------


class _ExtractLC(BaseModel):
    lc_number: str
    issuing_bank: str
    beneficiary: str
    applicant: str
    currency: str = Field(description="3-letter ISO currency code such as USD or EUR")
    max_amount: float
    tolerance_pct: float = Field(default=0.0, description="Percentage tolerance, e.g. 5.0 for +/-5%")
    incoterm: str = Field(description="Full Incoterm with named place, e.g. CIF Rotterdam")
    port_of_loading: str
    port_of_discharge: str
    latest_shipment_date: str = Field(description="YYYY-MM-DD")
    expiry_date: str = Field(description="YYYY-MM-DD")
    presentation_days: int = Field(default=21)
    goods_description: str = Field(description="Exact verbatim goods description from Field 45A")
    hs_code: str = Field(description="8-digit ITC-HS code as written")
    clauses_46a: list[str] = Field(default_factory=list)
    clauses_47a: list[str] = Field(default_factory=list)
    issue_date: Optional[str] = Field(default=None, description="YYYY-MM-DD if stated")


class _ExtractInvoice(BaseModel):
    invoice_number: str
    invoice_date: str = Field(description="YYYY-MM-DD")
    currency: str
    total_amount: float
    incoterm: str
    goods_description: str = Field(description="Exact verbatim goods description on invoice")
    hs_code: str
    quantity: str
    gross_weight_kg: float
    net_weight_kg: float
    rodtep_declaration_present: bool = Field(
        description="True ONLY if an explicit RoDTEP claim declaration statement is printed on the invoice"
    )
    rodtep_declaration_text: Optional[str] = None
    lc_number_ref: Optional[str] = None


class _ExtractPackingList(BaseModel):
    packing_list_number: str
    total_packages: int
    gross_weight_kg: float
    net_weight_kg: float
    goods_description: str
    hs_code: str
    package_type: Optional[str] = None


class _ExtractBillOfLading(BaseModel):
    bl_number: str
    shipped_on_board_date: str = Field(description="YYYY-MM-DD")
    port_of_loading: str
    port_of_discharge: str
    total_packages: int
    gross_weight_kg: float
    goods_description: str
    freight_terms: str = Field(description="e.g. FREIGHT PREPAID or FREIGHT COLLECT")
    vessel_voyage: Optional[str] = None
    clean_on_board: bool = True


class _ExtractCitation(BaseModel):
    document_name: str
    document_type: str
    page_number: int = 1
    field_name: str
    quote_snippet: str


class _GeminiExtractionPayload(BaseModel):
    is_trade_document_bundle: bool = Field(
        default=True,
        description=(
            "False if the uploaded PDF(s) are NOT export trade documents (e.g., resume, blank page, "
            "random brochure, academic paper, or personal document). True if at least one LC, "
            "Commercial Invoice, Packing List, or Bill of Lading is present."
        ),
    )
    non_trade_reason: Optional[str] = Field(
        default=None,
        description="Short reason if is_trade_document_bundle is false.",
    )
    letter_of_credit: Optional[_ExtractLC] = None
    commercial_invoice: Optional[_ExtractInvoice] = None
    packing_list: Optional[_ExtractPackingList] = None
    bill_of_lading: Optional[_ExtractBillOfLading] = None
    field_citations: list[_ExtractCitation] = Field(default_factory=list)


EXTRACTION_SYSTEM_INSTRUCTION = """You are ClearPort AI's Layer 1 Multimodal Trade-Document Extraction Engine.
Your ONLY job is high-fidelity structured extraction from uploaded export trade PDFs (Letter of Credit, Commercial Invoice, Packing List, Ocean Bill of Lading).

STRICT RULES:
1. Extract values VERBATIM from the PDFs. NEVER silently "fix", harmonize, or normalize discrepancies between documents.
   - If the LC says "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated" and the Invoice omits "Grade EN24, Heat Treated", preserve BOTH exact strings verbatim.
   - If Packing List gross weight is 4820.00 kg and Bill of Lading gross weight is 4680.00 kg, record BOTH exact numbers.
   - If HS codes differ between documents (e.g. 8483.10.99 vs 8483.10.91), record each document's exact HS code verbatim.
2. Convert all dates strictly to ISO format YYYY-MM-DD.
3. Convert all weights to numeric kilograms (kg) and amounts to plain decimal numbers without currency symbols or commas.
4. Set `rodtep_declaration_present` to true ONLY if the Commercial Invoice explicitly prints a RoDTEP intent/claim statement (e.g., "We intend to claim benefit under RoDTEP scheme"). If absent, set it to false.
5. Include concise verbatim `field_citations` (filename, document_type, page_number, field_name, quote_snippet) for critical fields: latest_shipment_date, expiry_date, shipped_on_board_date, goods_description, gross_weight_kg, hs_code, total_amount, and rodtep_declaration_present.
6. Leave a document slot null if no matching PDF was uploaded. Never invent missing documents.
7. NON-TRADE PDF GUARD: If the uploaded PDF(s) are NOT trade shipping/banking documents (for example: a resume/CV, blank page, menu, lecture notes, screenshot, or unrelated receipt) and contain NONE of Letter of Credit, Commercial Invoice, Packing List, or Bill of Lading, set `is_trade_document_bundle` to false, leave ALL 4 document slots null, and briefly state why in `non_trade_reason`. NEVER invent or guess trade fields."""


def sanitize_filename(raw_name: Optional[str]) -> str:
    """Strip both Windows and POSIX path segments and enforce safe prompt/log characters."""
    name = PureWindowsPath(raw_name or "document.pdf").name
    name = PurePosixPath(name).name
    cleaned = re.sub(r"[^A-Za-z0-9._\-]", "_", name).strip("._")
    if not cleaned:
        return "document.pdf"
    return cleaned[:120]


def validate_pdf_uploads(pdf_files: list[tuple[str, bytes]]) -> list[tuple[str, bytes]]:
    """Enforce count, size, filename sanitization, and PDF magic-byte invariants."""
    if not pdf_files:
        raise ValidationUploadError("Upload at least 1 PDF document (up to 6 PDFs per audit).")
    if len(pdf_files) > MAX_UPLOAD_FILES:
        raise ValidationUploadError(
            f"Too many files ({len(pdf_files)}). Maximum {MAX_UPLOAD_FILES} PDF files per audit."
        )

    sanitized: list[tuple[str, bytes]] = []
    total_size = 0
    for raw_name, content in pdf_files:
        safe_name = sanitize_filename(raw_name)
        if not content:
            raise ValidationUploadError(f"Uploaded file '{safe_name}' is empty.")
        if len(content) > MAX_FILE_BYTES:
            raise ValidationUploadError(
                f"Uploaded file '{safe_name}' exceeds the {MAX_PDF_SIZE_MB} MB per-file limit."
            )
        total_size += len(content)
        if total_size > MAX_TOTAL_BYTES:
            raise ValidationUploadError("Combined upload size exceeds the 30 MB per-request limit.")
        if not content[:1024].lstrip()[:5].startswith(PDF_MAGIC_HEADER):
            raise ValidationUploadError(
                f"File '{safe_name}' is not a valid PDF document (missing %PDF- header)."
            )
        sanitized.append((safe_name, content))

    return sanitized


def _parse_iso_date(raw: str) -> date:
    """Parse strict ISO YYYY-MM-DD (tolerating trailing timestamps like YYYY-MM-DDTHH:MM:SS)."""
    cleaned = raw.strip()
    return date.fromisoformat(cleaned[:10])


def _payload_to_bundle(
    payload: _GeminiExtractionPayload,
    uploaded_files: list[str],
) -> DocumentBundle:
    """Convert raw Gemini extraction DTO into strict Decimal/date DocumentBundle."""
    lc = None
    if payload.letter_of_credit:
        src = payload.letter_of_credit
        issue_raw = src.issue_date.strip() if src.issue_date else ""
        lc = LetterOfCredit(
            lc_number=src.lc_number.strip(),
            issuing_bank=src.issuing_bank.strip(),
            beneficiary=src.beneficiary.strip(),
            applicant=src.applicant.strip(),
            currency=src.currency.strip().upper()[:3],
            max_amount=Decimal(str(src.max_amount)),
            tolerance_pct=Decimal(str(src.tolerance_pct)),
            incoterm=src.incoterm.strip(),
            port_of_loading=src.port_of_loading.strip(),
            port_of_discharge=src.port_of_discharge.strip(),
            latest_shipment_date=_parse_iso_date(src.latest_shipment_date),
            expiry_date=_parse_iso_date(src.expiry_date),
            presentation_days=max(1, min(90, int(src.presentation_days))),
            goods_description=src.goods_description.strip(),
            hs_code=src.hs_code.strip(),
            clauses_46a=src.clauses_46a,
            clauses_47a=src.clauses_47a,
            issue_date=_parse_iso_date(issue_raw) if issue_raw else None,
        )

    inv = None
    if payload.commercial_invoice:
        src = payload.commercial_invoice
        inv = CommercialInvoice(
            invoice_number=src.invoice_number.strip(),
            invoice_date=_parse_iso_date(src.invoice_date),
            currency=src.currency.strip().upper()[:3],
            total_amount=Decimal(str(src.total_amount)),
            incoterm=src.incoterm.strip(),
            goods_description=src.goods_description.strip(),
            hs_code=src.hs_code.strip(),
            quantity=src.quantity.strip(),
            gross_weight_kg=Decimal(str(src.gross_weight_kg)),
            net_weight_kg=Decimal(str(src.net_weight_kg)),
            rodtep_declaration_present=src.rodtep_declaration_present,
            rodtep_declaration_text=src.rodtep_declaration_text,
            lc_number_ref=src.lc_number_ref,
        )

    pl = None
    if payload.packing_list:
        src = payload.packing_list
        pl = PackingList(
            packing_list_number=src.packing_list_number.strip(),
            total_packages=max(0, int(src.total_packages)),
            gross_weight_kg=Decimal(str(src.gross_weight_kg)),
            net_weight_kg=Decimal(str(src.net_weight_kg)),
            goods_description=src.goods_description.strip(),
            hs_code=src.hs_code.strip(),
            package_type=src.package_type,
        )

    bl = None
    if payload.bill_of_lading:
        src = payload.bill_of_lading
        bl = BillOfLading(
            bl_number=src.bl_number.strip(),
            shipped_on_board_date=_parse_iso_date(src.shipped_on_board_date),
            port_of_loading=src.port_of_loading.strip(),
            port_of_discharge=src.port_of_discharge.strip(),
            total_packages=max(0, int(src.total_packages)),
            gross_weight_kg=Decimal(str(src.gross_weight_kg)),
            goods_description=src.goods_description.strip(),
            freight_terms=src.freight_terms.strip(),
            vessel_voyage=src.vessel_voyage,
            clean_on_board=src.clean_on_board,
        )

    citations = [
        FieldCitation(
            document_name=c.document_name,
            document_type=c.document_type,
            page_number=max(1, c.page_number),
            field_name=c.field_name,
            quote_snippet=c.quote_snippet,
        )
        for c in payload.field_citations
    ]

    return DocumentBundle(
        letter_of_credit=lc,
        commercial_invoice=inv,
        packing_list=pl,
        bill_of_lading=bl,
        uploaded_files=uploaded_files,
        field_citations=citations,
    )


def get_sample_trapped_bundle() -> DocumentBundle:
    """Exact structured representation of the bundled 4-PDF Pune export packet (with 4 planted traps)."""
    return DocumentBundle(
        letter_of_credit=LetterOfCredit(
            lc_number="DB-DE-LC-2026-88412",
            issuing_bank="Deutsche Bank AG, Frankfurt am Main",
            beneficiary="Sahyadri Precision Components Pvt. Ltd., Plot C-42, Chakan MIDC Phase II, Pune 410501, India",
            applicant="RheinMetallics GmbH, Waalhaven Oostzijde 148, 3087 BM Rotterdam, Netherlands",
            currency="USD",
            max_amount=Decimal("142500.00"),
            tolerance_pct=Decimal("5.0"),
            incoterm="CIF Rotterdam",
            port_of_loading="Nhava Sheva (INNSA), India",
            port_of_discharge="Rotterdam (NLRTM), Netherlands",
            latest_shipment_date=date(2026, 12, 10),
            expiry_date=date(2026, 12, 31),
            presentation_days=21,
            goods_description="CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated",
            hs_code="8483.10.99",
            clauses_46a=[
                "Signed Commercial Invoice in 1 original and 3 copies stating LC number and exact goods description.",
                "Full set (3/3) clean on board Ocean Bill of Lading made out to order of Deutsche Bank AG, marked FREIGHT PREPAID.",
                "Detailed Packing List showing gross weight, net weight, and package count matching B/L.",
                "Certificate of Origin issued by MCCIA Pune showing Indian origin and ITC-HS 8483.10.99.",
            ],
            clauses_47a=[
                "All documents must quote LC No. DB-DE-LC-2026-88412.",
                "Invoice goods description must strictly correspond to Field 45A per UCP 600 Art. 18(c).",
                "Indian exporter must include mandatory DGFT RoDTEP scheme declaration on export invoice.",
            ],
            issue_date=date(2026, 11, 14),
        ),
        commercial_invoice=CommercialInvoice(
            invoice_number="SPC/EXP/2026-27/0419",
            invoice_date=date(2026, 12, 11),
            currency="USD",
            total_amount=Decimal("142500.00"),
            incoterm="CIF Rotterdam",
            # Planted Trap #3: Omits "Grade EN24, Heat Treated"
            goods_description="CNC Machined Alloy Steel Drive Shafts",
            # Planted Trap #4a: HS Code mismatch (8483.10.91 vs 8483.10.99)
            hs_code="8483.10.91",
            quantity="1,500 PCS",
            gross_weight_kg=Decimal("4820.00"),
            net_weight_kg=Decimal("4460.00"),
            # Planted Trap #4b: RoDTEP declaration omitted
            rodtep_declaration_present=False,
            rodtep_declaration_text=None,
            lc_number_ref="DB-DE-LC-2026-88412",
        ),
        packing_list=PackingList(
            packing_list_number="SPC/PL/2026-27/0419",
            total_packages=30,
            gross_weight_kg=Decimal("4820.00"),
            net_weight_kg=Decimal("4460.00"),
            goods_description="CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated",
            hs_code="8483.10.99",
            package_type="30 ISPM-15 Fumigated Export Wooden Crates",
        ),
        bill_of_lading=BillOfLading(
            bl_number="MAEU-INNSA-26120944",
            # Planted Trap #1: Shipped on board 2 days after LC latest shipment date (2026-12-10)
            shipped_on_board_date=date(2026, 12, 12),
            port_of_loading="Nhava Sheva (INNSA), India",
            port_of_discharge="Rotterdam (NLRTM), Netherlands",
            total_packages=30,
            # Planted Trap #2: 140 kg gross weight discrepancy vs Packing List (4,820.00 kg)
            gross_weight_kg=Decimal("4680.00"),
            goods_description="CNC Machined Alloy Steel Drive Shafts (Grade EN24, Heat Treated)",
            freight_terms="FREIGHT PREPAID",
            vessel_voyage="M/V MAERSK HORSBURGH / VOY 648W",
            clean_on_board=True,
        ),
        uploaded_files=[
            "01_Letter_of_Credit.pdf",
            "02_Commercial_Invoice.pdf",
            "03_Packing_List.pdf",
            "04_Bill_of_Lading.pdf",
        ],
        field_citations=[
            FieldCitation(
                document_name="01_Letter_of_Credit.pdf",
                document_type="Letter of Credit (MT700)",
                page_number=1,
                field_name="letter_of_credit.latest_shipment_date",
                quote_snippet="44C LATEST DATE OF SHIPMENT: 2026-12-10",
            ),
            FieldCitation(
                document_name="01_Letter_of_Credit.pdf",
                document_type="Letter of Credit (MT700)",
                page_number=1,
                field_name="letter_of_credit.goods_description",
                quote_snippet="45A: CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated | ITC-HS: 8483.10.99",
            ),
            FieldCitation(
                document_name="02_Commercial_Invoice.pdf",
                document_type="Commercial Invoice",
                page_number=1,
                field_name="commercial_invoice.goods_description",
                quote_snippet="Description: CNC Machined Alloy Steel Drive Shafts | HS Code: 8483.10.91",
            ),
            FieldCitation(
                document_name="02_Commercial_Invoice.pdf",
                document_type="Commercial Invoice",
                page_number=1,
                field_name="commercial_invoice.rodtep_declaration_present",
                quote_snippet="No DGFT RoDTEP scheme claim declaration present in export declaration footer.",
            ),
            FieldCitation(
                document_name="03_Packing_List.pdf",
                document_type="Packing List",
                page_number=1,
                field_name="packing_list.gross_weight_kg",
                quote_snippet="TOTAL: 30 Wooden Crates | Net Wt: 4,460.00 kg | Gross Wt: 4,820.00 kg | HS: 8483.10.99",
            ),
            FieldCitation(
                document_name="04_Bill_of_Lading.pdf",
                document_type="Ocean Bill of Lading",
                page_number=1,
                field_name="bill_of_lading.shipped_on_board_date",
                quote_snippet="SHIPPED ON BOARD DATE: 2026-12-12 | GROSS WEIGHT: 4,680.00 KGS | FREIGHT PREPAID",
            ),
        ],
    )


def get_sample_clean_bundle() -> DocumentBundle:
    """Clean, bank-compliant version of the Pune export bundle (0 discrepancies) for live comparison."""
    trapped = get_sample_trapped_bundle()
    assert trapped.commercial_invoice is not None
    assert trapped.bill_of_lading is not None

    clean_invoice = trapped.commercial_invoice.model_copy(
        update={
            "invoice_date": date(2026, 12, 8),
            "goods_description": "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated",
            "hs_code": "8483.10.99",
            "rodtep_declaration_present": True,
            "rodtep_declaration_text": "We intend to claim benefit under the RoDTEP scheme as applicable.",
        }
    )
    clean_bl = trapped.bill_of_lading.model_copy(
        update={
            "shipped_on_board_date": date(2026, 12, 9),
            "gross_weight_kg": Decimal("4820.00"),
        }
    )
    return trapped.model_copy(
        update={
            "commercial_invoice": clean_invoice,
            "bill_of_lading": clean_bl,
            "field_citations": [
                FieldCitation(
                    document_name="01_Letter_of_Credit.pdf",
                    document_type="Letter of Credit (MT700)",
                    page_number=1,
                    field_name="letter_of_credit.latest_shipment_date",
                    quote_snippet="44C LATEST DATE OF SHIPMENT: 2026-12-10",
                ),
                FieldCitation(
                    document_name="02_Commercial_Invoice.pdf",
                    document_type="Commercial Invoice",
                    page_number=1,
                    field_name="commercial_invoice.rodtep_declaration_present",
                    quote_snippet="We intend to claim benefit under the RoDTEP scheme as applicable. HS: 8483.10.99.",
                ),
                FieldCitation(
                    document_name="04_Bill_of_Lading.pdf",
                    document_type="Ocean Bill of Lading",
                    page_number=1,
                    field_name="bill_of_lading.shipped_on_board_date",
                    quote_snippet="SHIPPED ON BOARD DATE: 2026-12-09 | GROSS WEIGHT: 4,820.00 KGS | FREIGHT PREPAID",
                ),
            ],
        }
    )


def extract_trade_documents(
    pdf_files: list[tuple[str, bytes]],
    *,
    allow_sample_mock: bool = False,
) -> tuple[DocumentBundle, ExtractionMode, str]:
    """Extract structured DocumentBundle from 1-6 PDFs via Gemini 4 Interactions API.

    Includes upload validation, automatic retry/fallback on HTTP 429/503, structured
    secret-safe INFO logging (stripping inline PDF bytes), and a non-trade PDF guard
    that raises `NonTradeDocumentError` (mapped to HTTP 422).

    Returns:
        (bundle, extraction_mode, model_used)
    """
    validated = validate_pdf_uploads(pdf_files)
    filenames = [name for name, _ in validated]
    sizes = [len(raw) for _, raw in validated]
    model_name = get_configured_model()

    log_function_call(
        logger,
        "extract_trade_documents",
        files=filenames,
        file_sizes_bytes=sizes,
        allow_sample_mock=allow_sample_mock,
        configured_model=model_name,
    )

    if not is_gemini_configured():
        if is_mock_fallback_enabled() or allow_sample_mock:
            logger.info("GEMINI_API_KEY unset; returning offline sample fixture bundle.")
            bundle = get_sample_trapped_bundle().model_copy(update={"uploaded_files": filenames})
            return bundle, "mock_fixture", f"{model_name} (offline-fixture)"
        raise ExtractionError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env for live Gemini 4 extraction, "
            "or set USE_MOCK_EXTRACTION=true for offline fixture testing."
        )

    prompt_text = (
        "Classify and extract structured fields verbatim from the following "
        f"{len(validated)} export trade PDF(s): {', '.join(filenames)}. "
        "If none of these PDFs is a Letter of Credit, Commercial Invoice, Packing List, "
        "or Bill of Lading, set is_trade_document_bundle=false and leave all 4 document slots null."
    )
    input_blocks: list[dict[str, object]] = [{"type": "text", "text": prompt_text}]
    for filename, pdf_bytes in validated:
        input_blocks.append({"type": "text", "text": f"--- BEGIN PDF FILE: {filename} ---"})
        input_blocks.append(
            {
                "type": "document",
                "data": base64.b64encode(pdf_bytes).decode("utf-8"),
                "mime_type": "application/pdf",
            }
        )

    try:
        interaction, actual_model, used_fallback = call_gemini_interaction_with_retry(
            operation="pdf_multimodal_extraction",
            input_payload=input_blocks,
            system_instruction=EXTRACTION_SYSTEM_INSTRUCTION,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": _GeminiExtractionPayload.model_json_schema(),
            },
            generation_config={"thinking_level": "low"},
            prompt_summary=prompt_text,
            target_logger=logger,
            timeout=GEMINI_TIMEOUT_SECONDS,
        )
    except GeminiTransientError:
        raise
    except GeminiCallError as exc:
        raise ExtractionError(str(exc)) from exc

    raw_json = getattr(interaction, "output_text", None)
    if not raw_json:
        raise ExtractionError("Gemini returned an empty extraction payload.")

    try:
        parsed = _GeminiExtractionPayload.model_validate_json(raw_json)
    except Exception as exc:
        logger.warning("Structured extraction JSON validation failed: %s", exc)
        raise NonTradeDocumentError(NON_TRADE_PDF_MESSAGE) from exc

    has_any_trade_doc = any(
        (
            parsed.letter_of_credit,
            parsed.commercial_invoice,
            parsed.packing_list,
            parsed.bill_of_lading,
        )
    )
    if not parsed.is_trade_document_bundle or not has_any_trade_doc:
        logger.info(
            "Non-trade PDF bundle rejected cleanly | files=%s | reason=%s",
            filenames,
            parsed.non_trade_reason or "no_trade_documents_detected",
        )
        raise NonTradeDocumentError(NON_TRADE_PDF_MESSAGE)

    try:
        bundle = _payload_to_bundle(parsed, uploaded_files=filenames)
    except Exception as exc:
        logger.warning("Extracted trade payload failed date/Decimal conversion: %s", exc)
        raise ExtractionError(
            "Trade document was detected, but one or more dates or numeric amounts could not be parsed cleanly. "
            "Please verify the PDF scan legibility and retry."
        ) from exc

    display_model = f"{actual_model} (fallback)" if used_fallback else actual_model
    return bundle, "gemini_live", display_model
