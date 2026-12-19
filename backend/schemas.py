"""Strict Pydantic v2 schemas for ClearPort AI trade-document extraction and UCP 600 verification."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer

# Keep Decimal precision in Python arithmetic while emitting clean JSON numbers for API consumers.
JsonDecimal = Annotated[
    Decimal,
    PlainSerializer(lambda v: float(v), return_type=float, when_used="json"),
]

SeverityLevel = Literal["CRITICAL", "HIGH", "MEDIUM"]
AuditStatus = Literal["REJECT_RISK", "WARNING", "CLEAR"]
ExtractionMode = Literal["gemini_live", "mock_fixture"]
ActionOwner = Literal[
    "Exporter Documentation Team",
    "Freight Forwarder / Shipping Line",
    "Applicant / Issuing Bank",
    "Customs House Agent (CHA)",
]


class FieldCitation(BaseModel):
    """Source citation pinning an extracted value to a PDF file, page, and verbatim snippet."""

    model_config = ConfigDict(extra="ignore")

    document_name: str = Field(description="Filename of the source PDF")
    document_type: str = Field(description="Classified trade document type")
    page_number: int = Field(default=1, ge=1)
    field_name: str = Field(description="Dot-path of the extracted field")
    quote_snippet: str = Field(description="Short verbatim text snippet from the PDF")


MAX_TRADE_DECIMAL = Decimal("1000000000000")  # 1 trillion cap prevents Decimal quantize overflow (HTTP 422 instead of 500)


class LetterOfCredit(BaseModel):
    """MT700 Irrevocable Documentary Letter of Credit key compliance fields."""

    model_config = ConfigDict(extra="ignore")

    lc_number: str
    issuing_bank: str
    beneficiary: str
    applicant: str
    currency: str = Field(min_length=3, max_length=3, description="ISO 4217 3-letter currency code")
    max_amount: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    tolerance_pct: JsonDecimal = Field(default=Decimal("0"), ge=Decimal("0"), le=Decimal("100"))
    incoterm: str
    port_of_loading: str
    port_of_discharge: str
    latest_shipment_date: date
    expiry_date: date
    presentation_days: int = Field(default=21, ge=1, le=90)
    goods_description: str
    hs_code: str
    clauses_46a: list[str] = Field(default_factory=list)
    clauses_47a: list[str] = Field(default_factory=list)
    issue_date: Optional[date] = None


class CommercialInvoice(BaseModel):
    """Export Commercial Invoice fields verified against LC and Indian Customs rules."""

    model_config = ConfigDict(extra="ignore")

    invoice_number: str
    invoice_date: date
    currency: str = Field(min_length=3, max_length=3)
    total_amount: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    incoterm: str
    goods_description: str
    hs_code: str
    quantity: str
    gross_weight_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    net_weight_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    rodtep_declaration_present: bool
    rodtep_declaration_text: Optional[str] = None
    lc_number_ref: Optional[str] = None


class PackingList(BaseModel):
    """Export Packing List weight, carton/crate count, and ITC-HS metadata."""

    model_config = ConfigDict(extra="ignore")

    packing_list_number: str
    total_packages: int = Field(ge=0)
    gross_weight_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    net_weight_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    goods_description: str
    hs_code: str
    package_type: Optional[str] = None


class BillOfLading(BaseModel):
    """Ocean Bill of Lading shipment date, port routing, weight, and freight terms."""

    model_config = ConfigDict(extra="ignore")

    bl_number: str
    shipped_on_board_date: date
    port_of_loading: str
    port_of_discharge: str
    total_packages: int = Field(ge=0)
    gross_weight_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    goods_description: str
    freight_terms: str
    vessel_voyage: Optional[str] = None
    clean_on_board: bool = True


class DocumentBundle(BaseModel):
    """Structured multi-document bundle extracted from 1-6 export PDFs."""

    model_config = ConfigDict(extra="ignore")

    letter_of_credit: Optional[LetterOfCredit] = None
    commercial_invoice: Optional[CommercialInvoice] = None
    packing_list: Optional[PackingList] = None
    bill_of_lading: Optional[BillOfLading] = None
    uploaded_files: list[str] = Field(default_factory=list)
    field_citations: list[FieldCitation] = Field(default_factory=list)


class Discrepancy(BaseModel):
    """Single deterministic UCP 600, ISBP 821, or Indian Customs discrepancy."""

    id: str
    severity: SeverityLevel
    rule_ref: str
    title: str
    explanation: str
    source_docs: list[str]
    expected_value: str
    found_value: str
    recommended_fix: str
    action_owner: ActionOwner = "Exporter Documentation Team"
    estimated_cost_impact_usd: JsonDecimal = Field(default=Decimal("0"))


class FinancialExposure(BaseModel):
    """Indicative direct banking fee and Indian RoDTEP remission exposure."""

    currency: str = "USD"
    invoice_value: JsonDecimal = Field(default=Decimal("0"))
    estimated_bank_discrepancy_fee_usd: JsonDecimal = Field(default=Decimal("0"))
    estimated_rodtep_at_risk_usd: JsonDecimal = Field(default=Decimal("0"))
    total_direct_exposure_usd: JsonDecimal = Field(default=Decimal("0"))
    notes: str = ""


class AuditReport(BaseModel):
    """Complete deterministic pre-audit verdict returned by ClearPort AI."""

    status: AuditStatus
    risk_score: int = Field(ge=0, le=100)
    discrepancy_count: int = Field(ge=0)
    severity_breakdown: dict[str, int]
    estimated_delay_risk: str
    presentation_deadline: Optional[date] = None
    financial_exposure: FinancialExposure
    extraction_mode: ExtractionMode
    model_used: str
    extracted_bundle: DocumentBundle
    discrepancies: list[Discrepancy]
    amendment_email_draft: str
    processing_ms: int = Field(ge=0)
    rules_checked: int = Field(default=0, ge=0)
    rules_passed: int = Field(default=0, ge=0)
    rule_evaluations: list[RuleEvaluation] = Field(default_factory=list)


class RuleDefinition(BaseModel):
    """Declarative metadata for a single deterministic compliance rule in Layer 2."""

    id: str
    category: Literal["Completeness", "UCP 600", "ISBP 821", "Incoterms 2020", "ICEGATE / DGFT"]
    standard_ref: str
    title: str
    severity: SeverityLevel
    formula: str
    description: str
    action_owner: ActionOwner


class RuleEvaluation(BaseModel):
    """Execution proof record showing whether a rule PASSED, FAILED, or was SKIPPED."""

    id: str
    category: Literal["Completeness", "UCP 600", "ISBP 821", "Incoterms 2020", "ICEGATE / DGFT"]
    standard_ref: str
    title: str
    severity: SeverityLevel
    formula: str
    status: Literal["PASS", "FAIL", "SKIPPED"]
    detail: str


class DocumentDigest(BaseModel):
    """File-integrity metadata computed from actual PDF bytes on disk."""

    filename: str
    size_bytes: int = Field(ge=0)
    sha256: str


class SamplePacketMetadata(BaseModel):
    """Metadata describing the bundled Pune automotive export sample packet."""

    scenario: Literal["trapped", "clean"]
    exporter: str
    importer: str
    issuing_bank: str
    corridor: str
    files: list[str]
    download_urls: dict[str, str]
    description: str
    document_digests: list[DocumentDigest] = Field(default_factory=list)


class SamplePacketResponse(BaseModel):
    """Combined payload for GET /api/sample-packet."""

    packet_metadata: SamplePacketMetadata
    audit_report: AuditReport
