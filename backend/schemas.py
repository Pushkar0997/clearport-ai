"""Strict Pydantic v2 schemas for ClearPort AI trade-document extraction, UCP 600 verification,
closed-loop re-audits, PDF reporting, and Google Search-grounded trade intelligence.

Feature overview & use cases:
- Enforces exact Decimal monetary/weight bounds (preventing float drift and Decimal overflow).
- Defines contracts for Layer 1 multimodal extraction, Layer 2 deterministic verification,
  inline re-audit (`POST /api/reaudit`), live maritime route disruption intelligence
  (`POST /api/trade-intel/route`), and cargo insurance / Incoterms / HS market advisory
  (`POST /api/trade-intel/advisory`).
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal, Optional
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

# Keep Decimal precision in Python arithmetic while emitting clean JSON numbers for API consumers.
JsonDecimal = Annotated[
    Decimal,
    PlainSerializer(lambda v: float(v), return_type=float, when_used="json"),
]

SeverityLevel = Literal["CRITICAL", "HIGH", "MEDIUM"]
AuditStatus = Literal["REJECT_RISK", "WARNING", "CLEAR"]
ExtractionMode = Literal["gemini_live", "mock_fixture", "reaudit_inline"]
IncotermCode = Literal["FOB", "CIF", "CFR", "EXW", "DDP", "FCA"]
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
MAX_DAILY_RATE_INR = Decimal("1000000000")  # 1 billion INR/day cap ensures multiplied totals stay bounded
MAX_DERIVED_DECIMAL = Decimal("1000000000000000")  # 1 quadrillion cap for computed aggregates (demurrage, 110% cover)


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
    lifecycle_stage: int = Field(default=2, ge=1, le=7)
    regulation_body: str = "ICC UCP 600"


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
    lifecycle_stage: int = Field(default=2, ge=1, le=7)
    regulation_body: str = "ICC UCP 600"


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


# ---------------------------------------------------------------------------
# Closed-Loop Fix & Re-Audit (POST /api/reaudit)
# ---------------------------------------------------------------------------


class ReauditRequest(BaseModel):
    """Payload for closed-loop inline field fixes and instant deterministic re-verification.

    Accepts either `{ "extracted_bundle": {...}, "audit_date": "YYYY-MM-DD" }`,
    `{ "bundle": {...}, "audit_date": "YYYY-MM-DD" }`, or a flat `DocumentBundle` JSON object.
    """

    model_config = ConfigDict(extra="ignore")

    extracted_bundle: DocumentBundle
    audit_date: Optional[date] = None
    notes: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="before")
    @classmethod
    def _coerce_bundle_aliases(cls, data: Any) -> Any:
        """Allow callers to pass `bundle`, `extracted_bundle`, or a flat DocumentBundle directly."""
        if isinstance(data, dict):
            if "extracted_bundle" not in data:
                if "bundle" in data and isinstance(data["bundle"], dict):
                    return {**data, "extracted_bundle": data["bundle"]}
                bundle_keys = {
                    "letter_of_credit",
                    "commercial_invoice",
                    "packing_list",
                    "bill_of_lading",
                }
                if any(k in data for k in bundle_keys):
                    return {
                        "extracted_bundle": data,
                        "audit_date": data.get("audit_date"),
                        "notes": data.get("notes"),
                    }
        return data


# ---------------------------------------------------------------------------
# Live Route, Disruption & Demurrage Intelligence (POST /api/trade-intel/route)
# ---------------------------------------------------------------------------


class GroundingSource(BaseModel):
    """Verified public HTTP(S) web citation extracted from Gemini Google Search grounding."""

    title: str
    url: str
    snippet: str = ""

    @field_validator("url")
    @classmethod
    def _validate_http_url(cls, value: str) -> str:
        """Reject non-HTTP(S) schemes such as javascript: or data: to prevent DOM XSS."""
        cleaned = (value or "").strip()
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            raise ValueError("Grounding source URL must be a valid http:// or https:// URL.")
        return cleaned


class DisruptionAlert(BaseModel):
    """Single live maritime route, port congestion, weather, or geopolitical alert."""

    title: str
    severity: Literal["HIGH", "MEDIUM", "LOW"]
    corridor_segment: str
    summary: str
    impact_days: str


class DemurrageCostBreakdown(BaseModel):
    """Deterministic Python Decimal calculation of port demurrage, detention, and LC delay penalty."""

    delay_days: int = Field(ge=0, le=365)
    daily_demurrage_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    daily_detention_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    demurrage_total_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    detention_total_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    lc_delay_penalty_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    total_delay_cost_inr: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    total_delay_cost_usd_est: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    fx_rate_inr_per_usd: JsonDecimal = Field(gt=Decimal("0"))


class RouteIntelRequest(BaseModel):
    """Input parameters for live maritime disruption lookup and demurrage cost modeling."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    origin_port: str = Field(default="INNSA — JNPT Mumbai", min_length=2, max_length=140)
    destination_port: str = Field(default="NLRTM — Rotterdam", min_length=2, max_length=140)
    cargo_type: str = Field(
        default="CNC Machined Alloy Steel Drive Shafts", min_length=2, max_length=200
    )
    container_value_inr: JsonDecimal = Field(
        default=Decimal("12326250"), ge=Decimal("0"), le=MAX_TRADE_DECIMAL
    )
    delay_days: int = Field(default=5, ge=0, le=180)
    daily_demurrage_inr: JsonDecimal = Field(
        default=Decimal("18500"), ge=Decimal("0"), le=MAX_DAILY_RATE_INR
    )
    daily_detention_inr: JsonDecimal = Field(
        default=Decimal("12000"), ge=Decimal("0"), le=MAX_DAILY_RATE_INR
    )
    lc_penalty_pct_per_week: JsonDecimal = Field(
        default=Decimal("0.25"), ge=Decimal("0"), le=Decimal("25")
    )
    buyer_name: str = Field(default="RheinMetallics GmbH", max_length=160)
    lc_number: str = Field(default="DB-DE-LC-2026-88412", max_length=80)


class RouteIntelResponse(BaseModel):
    """Live Google Search-grounded route disruption report + deterministic demurrage calculation."""

    origin_port: str
    destination_port: str
    cargo_type: str
    overall_risk_level: Literal["CRITICAL", "HIGH", "MODERATE", "LOW"]
    risk_score: int = Field(ge=0, le=100)
    executive_summary: str
    disruption_alerts: list[DisruptionAlert] = Field(default_factory=list)
    backup_routing_strategy: list[str] = Field(default_factory=list)
    demurrage_breakdown: DemurrageCostBreakdown
    delay_notice_email: str
    sources: list[GroundingSource] = Field(default_factory=list)
    search_queries: list[str] = Field(default_factory=list)
    model_used: str
    grounded_live: bool = True
    processing_ms: int = Field(ge=0)
    generated_at_utc: str
    disclaimer: str


# ---------------------------------------------------------------------------
# Cargo Insurance, Incoterms & HS Market Advisor (POST /api/trade-intel/advisory)
# ---------------------------------------------------------------------------


class IncotermRiskMatrix(BaseModel):
    """Deterministic ICC Incoterms 2020 risk, freight, insurance, and customs split."""

    incoterm: IncotermCode
    full_name: str
    seller_risk_ends_at: str
    buyer_risk_starts_at: str
    insurance_obligation: str
    freight_obligation: str
    export_customs_owner: str
    import_customs_owner: str
    ucp600_watchout: str


class InsuranceRecommendation(BaseModel):
    """Cargo insurance clause guidance and UCP 600 Art. 28(f)(ii) 110% minimum cover calculation."""

    recommended_clause: Literal[
        "ICC-A (All Risks)", "ICC-B (Named Perils)", "ICC-C (Minimum Cover)"
    ]
    rationale: str
    minimum_insured_value_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    war_and_srcc_addon_recommended: bool = True
    quote_comparison_checkpoints: list[str] = Field(default_factory=list)


class HsMarketInsight(BaseModel):
    """Live Google Search-grounded 8-digit ITC-HS market, tariff, certification, and RoDTEP check."""

    hs_code: str
    normalized_8digit: str
    product_chapter_summary: str
    top_importing_markets: list[str] = Field(default_factory=list)
    typical_tariffs_and_certs: list[str] = Field(default_factory=list)
    indian_export_incentives: list[str] = Field(default_factory=list)
    compliance_watchouts: list[str] = Field(default_factory=list)


class TradeAdvisoryRequest(BaseModel):
    """Input payload for cargo insurance, Incoterms 2020, and 8-digit ITC-HS market advisory."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    cargo_type: str = Field(
        default="CNC Machined Alloy Steel Drive Shafts (Grade EN24)", min_length=2, max_length=200
    )
    origin_port: str = Field(default="INNSA — JNPT Mumbai", min_length=2, max_length=140)
    destination_port: str = Field(default="NLRTM — Rotterdam", min_length=2, max_length=140)
    shipment_value_usd: JsonDecimal = Field(
        default=Decimal("142500.00"), ge=Decimal("0"), le=MAX_TRADE_DECIMAL
    )
    incoterm: IncotermCode = "CIF"
    hs_code: str = Field(default="8483.10.99", min_length=4, max_length=24)


class TradeAdvisoryResponse(BaseModel):
    """Combined deterministic Incoterms/insurance advice and live grounded HS market intelligence."""

    incoterm_matrix: IncotermRiskMatrix
    insurance: InsuranceRecommendation
    hs_market: HsMarketInsight
    sources: list[GroundingSource] = Field(default_factory=list)
    search_queries: list[str] = Field(default_factory=list)
    model_used: str
    grounded_live: bool = True
    processing_ms: int = Field(ge=0)
    generated_at_utc: str
    disclaimer: str


# ---------------------------------------------------------------------------
# Zero-Cost Auth, Personalized Trade Profile & Saved Workspace Schemas
# ---------------------------------------------------------------------------

TradeUserRole = Literal["seller", "buyer", "cha", "forwarder", "banker"]
PreferredCurrency = Literal["USD", "EUR", "INR"]


class UserProfile(BaseModel):
    """Authenticated ClearPort account profile tailored to user trade role & requirements."""

    id: str
    email: str
    full_name: str
    company_name: str
    trade_role: TradeUserRole
    focus_areas: list[str] = Field(default_factory=list)
    default_corridor: str = "Nhava Sheva (INNSA) to Rotterdam (NLRTM)"
    preferred_currency: PreferredCurrency = "USD"
    is_demo: bool = False
    created_at_utc: str


class RegisterRequest(BaseModel):
    """Create-account payload capturing who the user is and what they need from ClearPort."""

    model_config = ConfigDict(extra="ignore")

    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=180)
    password: str = Field(min_length=8, max_length=128)
    company_name: str = Field(min_length=2, max_length=140)
    trade_role: TradeUserRole = "seller"
    focus_areas: list[str] = Field(default_factory=list, max_length=8)
    default_corridor: str = Field(
        default="Nhava Sheva (INNSA) to Rotterdam (NLRTM)", min_length=3, max_length=140
    )
    preferred_currency: PreferredCurrency = "USD"

    @field_validator("full_name", "company_name", "default_corridor")
    @classmethod
    def _strip_profile_text(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("This field cannot be blank.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        clean = v.strip().lower()
        if " " in clean or "@" not in clean:
            raise ValueError("Please enter a valid work email address.")
        local, _, domain = clean.partition("@")
        if not local or "." not in domain or domain.startswith(".") or domain.endswith("."):
            raise ValueError("Please enter a valid work email address.")
        return clean


class LoginRequest(BaseModel):
    """Email + password sign-in request."""

    model_config = ConfigDict(extra="ignore")

    email: str = Field(min_length=5, max_length=180)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _strip_email(cls, v: str) -> str:
        return v.strip().lower()


class ProfileUpdateRequest(BaseModel):
    """Partial or full update to a signed-in user's workspace preferences."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    company_name: Optional[str] = Field(default=None, min_length=2, max_length=140)
    trade_role: Optional[TradeUserRole] = None
    focus_areas: Optional[list[str]] = Field(default=None, max_length=8)
    default_corridor: Optional[str] = Field(default=None, min_length=3, max_length=140)
    preferred_currency: Optional[PreferredCurrency] = None


class AuthSessionResponse(BaseModel):
    """Current browser session status and authenticated user profile."""

    authenticated: bool
    user: Optional[UserProfile] = None
    saved_audits_count: int = 0


class SavedAuditSummary(BaseModel):
    """Compact summary row for a user's persisted shipment audit in SQLite."""

    id: str
    label: str
    lc_number: str
    status: Literal["REJECT_RISK", "WARNING", "CLEAR"]
    discrepancy_count: int = Field(ge=0)
    exposure_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    created_at_utc: str


class SaveAuditRequest(BaseModel):
    """Save a completed AuditReport to the logged-in user's personal workspace."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    label: str = Field(min_length=2, max_length=140)
    report: AuditReport


class SavedAuditDetail(SavedAuditSummary):
    """Full persisted shipment audit including the complete AuditReport payload."""

    report: AuditReport


class WorkspaceExportResponse(BaseModel):
    """DPDP Act 2023 / GDPR-aligned portable export of a signed-in user's profile, audits & fleet."""

    exported_at_utc: str
    privacy_notice: str
    profile: UserProfile
    saved_audits: list[SavedAuditDetail] = Field(default_factory=list)
    fleet_shipments: list[FleetShipment] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# AI Trade Copilot Schemas (POST /api/copilot/chat)
# ---------------------------------------------------------------------------


class CopilotHistoryMessage(BaseModel):
    """Single prior conversation turn sent for multi-turn AI Copilot continuity."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=3000)


class CopilotDiscrepancyBrief(BaseModel):
    """Compact discrepancy summary passed to the AI Copilot for grounded answers."""

    id: str = Field(max_length=32)
    severity: str = Field(max_length=24)
    title: str = Field(max_length=180)
    rule_ref: str = Field(max_length=120)
    recommended_fix: str = Field(max_length=360)


class CopilotShipmentContext(BaseModel):
    """Compact structured snapshot of the user's currently open shipment."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    lc_number: Optional[str] = Field(default=None, max_length=80)
    origin_port: Optional[str] = Field(default=None, max_length=140)
    destination_port: Optional[str] = Field(default=None, max_length=140)
    incoterm: Optional[str] = Field(default=None, max_length=24)
    currency: Optional[str] = Field(default="USD", max_length=12)
    shipment_value: Optional[JsonDecimal] = Field(default=None, ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    hs_code: Optional[str] = Field(default=None, max_length=32)
    audit_status: Optional[str] = Field(default=None, max_length=32)
    discrepancy_count: int = Field(default=0, ge=0, le=50)
    total_exposure_usd: Optional[JsonDecimal] = Field(default=None, ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    delay_days: Optional[int] = Field(default=None, ge=0, le=365)
    estimated_delay_cost_inr: Optional[JsonDecimal] = Field(default=None, ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    discrepancies: list[CopilotDiscrepancyBrief] = Field(default_factory=list, max_length=10)


class CopilotChatRequest(BaseModel):
    """Input payload for conversational AI Trade Copilot (text or voice-transcribed)."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    message: str = Field(min_length=1, max_length=2000)
    history: list[CopilotHistoryMessage] = Field(default_factory=list, max_length=8)
    user_role: TradeUserRole = "seller"
    company_name: Optional[str] = Field(default=None, max_length=140)
    focus_areas: list[str] = Field(default_factory=list, max_length=8)
    active_route: str = Field(default="/", max_length=60)
    use_live_search: bool = False
    shipment_context: Optional[CopilotShipmentContext] = None


class CopilotSuggestedAction(BaseModel):
    """Safe, allowlisted in-app action button recommended by the AI Trade Copilot."""

    label: str = Field(min_length=2, max_length=64)
    route: Literal["/", "/tracker", "/workbench", "/ports", "/savings", "/workspace", "/developers"]
    tab: Optional[Literal["redlines", "reaudit", "pdf", "matrix", "proofs", "email", "json"]] = None


class CopilotChatResponse(BaseModel):
    """Structured conversational response with clickable in-app actions and optional citations."""

    reply: str
    suggested_actions: list[CopilotSuggestedAction] = Field(default_factory=list)
    follow_up_questions: list[str] = Field(default_factory=list)
    sources: list[GroundingSource] = Field(default_factory=list)
    attached_files: list[str] = Field(default_factory=list)
    model_used: str
    grounded_live: bool = False
    processing_ms: int = Field(ge=0)


# ---------------------------------------------------------------------------
# Multi-Shipment Fleet Management Schemas (GET/POST/PATCH/DELETE /api/fleet/*)
# ---------------------------------------------------------------------------

FleetStatus = Literal["ACTION_REQUIRED", "IN_TRANSIT", "CLEARED"]
FleetDirection = Literal["outbound", "inbound"]


class FleetShipment(BaseModel):
    """Single tracked ocean shipment in a Seller's outbound export or Buyer's inbound order fleet."""

    model_config = ConfigDict(extra="ignore")

    id: str
    shipment_code: str = Field(min_length=2, max_length=40)
    direction: FleetDirection = "outbound"
    cargo_title: str = Field(min_length=2, max_length=160)
    counterparty: str = Field(min_length=2, max_length=140)
    factory_location: str = Field(min_length=2, max_length=140)
    origin_port: str = Field(min_length=2, max_length=120)
    origin_code: str = Field(min_length=3, max_length=10)
    dest_port: str = Field(min_length=2, max_length=120)
    dest_code: str = Field(min_length=3, max_length=10)
    corridor_id: str = Field(min_length=3, max_length=32)
    container_number: str = Field(min_length=4, max_length=32)
    vessel_name: str = Field(min_length=2, max_length=100)
    lc_number: str = Field(min_length=2, max_length=80)
    incoterm: IncotermCode = "CIF"
    hs_code: str = Field(min_length=4, max_length=24)
    value_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    packages: int = Field(ge=1, le=100000)
    pl_gross_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    bl_gross_kg: JsonDecimal = Field(ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    current_stage_idx: int = Field(ge=0, le=6)
    status: FleetStatus = "IN_TRANSIT"
    readiness_pct: int = Field(ge=0, le=100)
    savings_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    discrepancy_count: int = Field(ge=0, le=50)
    etd_date: str = Field(min_length=4, max_length=24)
    eta_date: str = Field(min_length=4, max_length=24)
    risk_headline: str = Field(default="", max_length=220)
    is_linked_sample: bool = False
    created_at_utc: str


class FleetShipmentCreateRequest(BaseModel):
    """Create a new tracked shipment in the signed-in user's multi-container fleet."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    direction: FleetDirection = "outbound"
    cargo_title: str = Field(min_length=2, max_length=160)
    counterparty: str = Field(min_length=2, max_length=140)
    factory_location: str = Field(default="Chakan MIDC, Pune", min_length=2, max_length=140)
    origin_code: Literal["INNSA", "INMUN", "INMAA"] = "INNSA"
    dest_code: Literal["NLRTM", "DEHAM", "USNYC", "AEDXB", "SGSIN"] = "NLRTM"
    container_number: str = Field(default="MSKU 918442 7", min_length=4, max_length=32)
    vessel_name: str = Field(default="MV Maersk Horizon", min_length=2, max_length=100)
    lc_number: str = Field(default="LC-2026-NEW", min_length=2, max_length=80)
    incoterm: IncotermCode = "CIF"
    hs_code: str = Field(default="8483.10.99", min_length=4, max_length=24)
    value_usd: JsonDecimal = Field(default=Decimal("125000.00"), ge=Decimal("1"), le=MAX_TRADE_DECIMAL)
    packages: int = Field(default=24, ge=1, le=50000)
    pl_gross_kg: JsonDecimal = Field(default=Decimal("4200.00"), ge=Decimal("1"), le=MAX_TRADE_DECIMAL)
    bl_gross_kg: Optional[JsonDecimal] = Field(default=None, ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    current_stage_idx: int = Field(default=1, ge=0, le=6)
    etd_date: str = Field(default="2026-12-26", min_length=4, max_length=24)
    eta_date: str = Field(default="2027-01-17", min_length=4, max_length=24)


class FleetShipmentUpdateRequest(BaseModel):
    """Update a tracked shipment's lifecycle stage, status, readiness, or verified B/L weight."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    current_stage_idx: Optional[int] = Field(default=None, ge=0, le=6)
    status: Optional[FleetStatus] = None
    readiness_pct: Optional[int] = Field(default=None, ge=0, le=100)
    bl_gross_kg: Optional[JsonDecimal] = Field(default=None, ge=Decimal("0"), le=MAX_TRADE_DECIMAL)
    discrepancy_count: Optional[int] = Field(default=None, ge=0, le=50)
    risk_headline: Optional[str] = Field(default=None, max_length=220)


class FleetSummaryResponse(BaseModel):
    """Monthly multi-shipment fleet aggregates + ordered shipment list."""

    total_shipments: int = Field(ge=0)
    action_required_count: int = Field(ge=0)
    in_transit_count: int = Field(ge=0)
    cleared_count: int = Field(ge=0)
    total_value_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    total_savings_usd: JsonDecimal = Field(ge=Decimal("0"), le=MAX_DERIVED_DECIMAL)
    avg_readiness_pct: int = Field(ge=0, le=100)
    is_persisted: bool = False
    shipments: list[FleetShipment] = Field(default_factory=list)
