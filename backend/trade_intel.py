"""Live Google Search-Grounded Trade Intelligence & Deterministic Maritime Cost Engine.

Feature overview & use cases:
- Feature C (`POST /api/trade-intel/route`): Combines live Gemini 4 Grounding with Google
  Search (`tools=[{"type": "google_search"}]`) for real-time maritime corridor disruption
  alerts (Red Sea/Suez Canal, port congestion, labor strikes, severe weather) with exact
  deterministic Python `Decimal` demurrage/detention/LC-penalty cost calculation and a
  ready-to-send buyer & issuing-bank Delay Notice Email.
- Feature D (`POST /api/trade-intel/advisory`): Combines deterministic ICC Incoterms 2020
  risk-transfer rules and UCP 600 Art. 28(f)(ii) 110% marine insurance cover calculations
  with live Google Search-grounded 8-digit ITC-HS market demand, destination tariffs/certs
  (e.g., EU CE marking), and Indian DGFT export incentives (RoDTEP).
- Works with zero existing users on Day 1 using real public web sources and deduplicated
  grounding URL citations extracted directly from `interaction.steps`.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field

from backend.config import (
    DEFAULT_FX_INR_PER_USD,
    GEMINI_TIMEOUT_SECONDS,
    GeminiCallError,
    GeminiTransientError,
    call_gemini_interaction_with_retry,
    is_gemini_configured,
    log_function_call,
)
from backend.schemas import (
    DemurrageCostBreakdown,
    DisruptionAlert,
    GroundingSource,
    HsMarketInsight,
    IncotermCode,
    IncotermRiskMatrix,
    InsuranceRecommendation,
    RouteIntelRequest,
    RouteIntelResponse,
    TradeAdvisoryRequest,
    TradeAdvisoryResponse,
)

logger = logging.getLogger(__name__)

_TWO_DP = Decimal("0.01")


class TradeIntelError(RuntimeError):
    """Raised when live trade intelligence generation fails or Gemini is unconfigured."""


# ---------------------------------------------------------------------------
# Deterministic Maritime Math & ICC Incoterms 2020 Knowledge Base (Zero LLM)
# ---------------------------------------------------------------------------

_INCOTERM_RULES: dict[IncotermCode, dict[str, str]] = {
    "EXW": {
        "full_name": "Ex Works (Named Place of Delivery)",
        "seller_risk_ends_at": "Seller's factory/warehouse premises once goods are packed and placed at buyer's disposal.",
        "buyer_risk_starts_at": "Loading onto collecting truck at seller's factory gate.",
        "insurance_obligation": "Neither party is contractually obliged, though buyer bears nearly all transit risk and should buy ICC-A cover.",
        "freight_obligation": "Buyer pays inland haulage, ocean freight, and destination delivery.",
        "export_customs_owner": "Buyer (often impractical for Indian ICEGATE / RoDTEP filings; consider FCA instead).",
        "import_customs_owner": "Buyer.",
        "ucp600_watchout": "Avoid EXW under Indian Export LCs — seller cannot easily control the Ocean B/L required for LC presentation.",
    },
    "FCA": {
        "full_name": "Free Carrier (Named Place / CFS / Port Terminal)",
        "seller_risk_ends_at": "Delivery of export-cleared cargo to the buyer's nominated carrier at the named place (e.g., JNPT CFS).",
        "buyer_risk_starts_at": "Handover to nominated carrier at the agreed origin point.",
        "insurance_obligation": "Buyer bears main carriage risk and arranges marine cargo insurance.",
        "freight_obligation": "Buyer pays main ocean freight (B/L typically marked FREIGHT COLLECT).",
        "export_customs_owner": "Seller (Indian exporter files ICEGATE Shipping Bill & claims RoDTEP).",
        "import_customs_owner": "Buyer.",
        "ucp600_watchout": "Preferred for containerized cargo over FOB; specify 'On-Board B/L' instruction in LC Clause 46A if needed.",
    },
    "FOB": {
        "full_name": "Free On Board (Named Port of Shipment)",
        "seller_risk_ends_at": "Goods physically loaded on board the nominated vessel at port of loading (e.g., INNSA).",
        "buyer_risk_starts_at": "Once cargo is on board the vessel at the port of loading.",
        "insurance_obligation": "Buyer arranges marine transit insurance from port of loading onward.",
        "freight_obligation": "Buyer arranges and pays ocean freight (B/L marked FREIGHT COLLECT).",
        "export_customs_owner": "Seller (files ICEGATE Shipping Bill and retains RoDTEP eligibility).",
        "import_customs_owner": "Buyer.",
        "ucp600_watchout": "Verify B/L bears an explicit 'Shipped on Board' date <= LC Field 44C Latest Shipment Date.",
    },
    "CFR": {
        "full_name": "Cost and Freight (Named Port of Destination)",
        "seller_risk_ends_at": "Once cargo is loaded on board the vessel at port of loading (risk transfers BEFORE freight ends).",
        "buyer_risk_starts_at": "On board vessel at port of loading — buyer MUST insure main ocean voyage.",
        "insurance_obligation": "Buyer arranges marine cargo insurance (seller has no insurance duty under CFR).",
        "freight_obligation": "Seller pays ocean freight to destination port (B/L MUST state FREIGHT PREPAID).",
        "export_customs_owner": "Seller.",
        "import_customs_owner": "Buyer.",
        "ucp600_watchout": "Under UCP 600 Art. 14(d), CFR paired with a FREIGHT COLLECT B/L is a bankable discrepancy.",
    },
    "CIF": {
        "full_name": "Cost, Insurance and Freight (Named Port of Destination)",
        "seller_risk_ends_at": "Once cargo is loaded on board the vessel at port of loading (despite seller paying freight & insurance).",
        "buyer_risk_starts_at": "On board vessel at port of loading, backed by seller's transferable marine insurance certificate.",
        "insurance_obligation": "Seller MUST procure minimum ICC-C cover for >= 110% of CIF value (UCP 600 Art. 28(f)(ii)); ICC-A strongly advised for machined metal/precision cargo.",
        "freight_obligation": "Seller pays ocean freight to destination port (B/L MUST state FREIGHT PREPAID).",
        "export_customs_owner": "Seller.",
        "import_customs_owner": "Buyer.",
        "ucp600_watchout": "Insurance document date must be <= B/L on-board date (UCP 600 Art. 28(e)) and issued in the same currency as the LC.",
    },
    "DDP": {
        "full_name": "Delivered Duty Paid (Named Place of Destination)",
        "seller_risk_ends_at": "Arrival of import-cleared cargo ready for unloading at buyer's named destination premises.",
        "buyer_risk_starts_at": "Unloading at destination warehouse.",
        "insurance_obligation": "Seller bears full end-to-end transit risk and should carry full ICC-A + War/SRCC cover.",
        "freight_obligation": "Seller pays origin haulage, ocean freight, destination terminal handling, import duty, and VAT.",
        "export_customs_owner": "Seller.",
        "import_customs_owner": "Seller (requires EU/destination EORI/importer registration or fiscal representative).",
        "ucp600_watchout": "High customs/tax exposure for Indian SMEs; banks rarely finance pure DDP without destination proof of delivery.",
    },
}


def compute_demurrage_breakdown(req: RouteIntelRequest) -> DemurrageCostBreakdown:
    """Calculate exact Decimal port demurrage, container detention, and LC delay penalty."""
    days = Decimal(req.delay_days)
    demurrage_total = (req.daily_demurrage_inr * days).quantize(_TWO_DP, rounding=ROUND_HALF_UP)
    detention_total = (req.daily_detention_inr * days).quantize(_TWO_DP, rounding=ROUND_HALF_UP)
    # Weekly LC delay penalty prorated linearly across calendar delay days
    lc_penalty = (
        req.container_value_inr
        * (req.lc_penalty_pct_per_week / Decimal("100"))
        * (days / Decimal("7"))
    ).quantize(_TWO_DP, rounding=ROUND_HALF_UP)
    total_inr = (demurrage_total + detention_total + lc_penalty).quantize(
        _TWO_DP, rounding=ROUND_HALF_UP
    )
    total_usd = (total_inr / DEFAULT_FX_INR_PER_USD).quantize(_TWO_DP, rounding=ROUND_HALF_UP)

    return DemurrageCostBreakdown(
        delay_days=req.delay_days,
        daily_demurrage_inr=req.daily_demurrage_inr.quantize(_TWO_DP, rounding=ROUND_HALF_UP),
        daily_detention_inr=req.daily_detention_inr.quantize(_TWO_DP, rounding=ROUND_HALF_UP),
        demurrage_total_inr=demurrage_total,
        detention_total_inr=detention_total,
        lc_delay_penalty_inr=lc_penalty,
        total_delay_cost_inr=total_inr,
        total_delay_cost_usd_est=total_usd,
        fx_rate_inr_per_usd=DEFAULT_FX_INR_PER_USD,
    )


def build_deterministic_incoterm_matrix(code: IncotermCode) -> IncotermRiskMatrix:
    """Return authoritative ICC Incoterms 2020 risk, freight, insurance, and customs allocation."""
    entry = _INCOTERM_RULES[code]
    return IncotermRiskMatrix(incoterm=code, **entry)


def build_deterministic_insurance_baseline(
    req: TradeAdvisoryRequest,
) -> tuple[Literal["ICC-A (All Risks)", "ICC-B (Named Perils)", "ICC-C (Minimum Cover)"], Decimal, bool]:
    """Deterministically select ICC clause tier, 110% insured value (UCP 600 Art. 28), and War/SRCC flag."""
    min_insured = (req.shipment_value_usd * Decimal("1.10")).quantize(
        _TWO_DP, rounding=ROUND_HALF_UP
    )
    cargo_lower = req.cargo_type.lower()
    route_lower = f"{req.origin_port} {req.destination_port}".lower()

    high_sensitivity_terms = (
        "cnc",
        "machined",
        "precision",
        "automotive",
        "electronic",
        "pharma",
        "steel",
        "shaft",
        "gear",
        "textile",
        "chemical",
        "machinery",
        "glass",
        "medical",
    )
    bulk_low_risk_terms = ("scrap", "ore", "sand", "gravel", "coal", "raw aggregate")

    if any(t in cargo_lower for t in bulk_low_risk_terms) and req.shipment_value_usd < Decimal("25000"):
        clause: Literal["ICC-A (All Risks)", "ICC-B (Named Perils)", "ICC-C (Minimum Cover)"] = (
            "ICC-C (Minimum Cover)"
        )
    elif any(t in cargo_lower for t in high_sensitivity_terms) or req.shipment_value_usd >= Decimal("30000"):
        clause = "ICC-A (All Risks)"
    else:
        clause = "ICC-B (Named Perils)"

    red_sea_corridor = bool(
        re.search(
            r"\b(rotterdam|nlrtm|hamburg|deham|antwerp|beanr|felixstowe|europe|uk|mediterranean|suez|red\s+sea|aden|usa|usnyc)\b",
            route_lower,
        )
    )
    return clause, min_insured, red_sea_corridor


def _normalize_hs_8digit(raw_hs: str) -> str:
    """Normalize an ITC-HS string into dotted 8-digit format (XXXX.XX.XX) when possible."""
    digits = re.sub(r"\D", "", raw_hs or "")
    if len(digits) == 8:
        return f"{digits[:4]}.{digits[4:6]}.{digits[6:8]}"
    return raw_hs.strip()


def _is_safe_http_url(raw_url: str) -> bool:
    """Allow strictly http:// or https:// URLs with a valid network host."""
    parsed = urlparse((raw_url or "").strip())
    return parsed.scheme.lower() in {"http", "https"} and bool(parsed.netloc)


def _extract_grounding_metadata(interaction: Any) -> tuple[list[GroundingSource], list[str]]:
    """Extract deduplicated, HTTP(S)-validated URL citations and search queries from Interactions steps."""
    sources: list[GroundingSource] = []
    seen_urls: set[str] = set()
    queries: list[str] = []

    for step in getattr(interaction, "steps", None) or []:
        stype = getattr(step, "type", None)
        if stype == "google_search_call":
            args = getattr(step, "arguments", None)
            step_queries = getattr(args, "queries", None) if args is not None else None
            if isinstance(step_queries, list):
                for q in step_queries:
                    if isinstance(q, str) and q.strip() and q.strip() not in queries:
                        queries.append(q.strip())
        elif stype == "model_output" and len(sources) < 12:
            for blk in getattr(step, "content", None) or []:
                if len(sources) >= 12:
                    break
                text = getattr(blk, "text", "") or ""
                for ann in getattr(blk, "annotations", None) or []:
                    if len(sources) >= 12:
                        break
                    if getattr(ann, "type", None) != "url_citation":
                        continue
                    url = (getattr(ann, "url", "") or "").strip()
                    title = (getattr(ann, "title", "") or "").strip() or "Public Web Source"
                    if not url or url in seen_urls or not _is_safe_http_url(url):
                        continue
                    seen_urls.add(url)
                    start = getattr(ann, "start_index", None)
                    end = getattr(ann, "end_index", None)
                    snippet = ""
                    if (
                        isinstance(start, int)
                        and isinstance(end, int)
                        and 0 <= start < end <= len(text)
                    ):
                        snippet = text[start:end].strip()[:180]
                    sources.append(GroundingSource(title=title, url=url, snippet=snippet))
    return sources, queries


def _build_delay_notice_email(
    req: RouteIntelRequest,
    alerts: list[DisruptionAlert],
    demurrage: DemurrageCostBreakdown,
    backup_routes: list[str],
) -> str:
    """Draft a formal, ready-to-send Delay Notice Email to buyer and issuing bank."""
    top_alert = alerts[0].title if alerts else "Active corridor transit congestion / schedule variance"
    backup_line = backup_routes[0] if backup_routes else "Evaluate alternate vessel string / transshipment hub."
    return (
        f"Subject: Proactive Transit Delay Notice & LC Timeline Coordination — LC {req.lc_number} "
        f"({req.origin_port} -> {req.destination_port})\n\n"
        f"Dear {req.buyer_name} & Trade Finance Desk,\n\n"
        f"We are writing proactively regarding our export consignment of {req.cargo_type} "
        f"under Letter of Credit {req.lc_number} routed from {req.origin_port} to {req.destination_port}.\n\n"
        f"1. CURRENT MARITIME CORRIDOR ALERT:\n"
        f"   - Primary factor: {top_alert}\n"
        f"   - Estimated schedule variance: {req.delay_days} calendar day(s)\n\n"
        f"2. MITIGATION & ROUTING CONTINGENCY:\n"
        f"   - {backup_line}\n\n"
        f"3. ESTIMATED EXPOSURE IF UNRESOLVED ({req.delay_days} DAYS):\n"
        f"   - Port Demurrage + Container Detention: INR {demurrage.demurrage_total_inr + demurrage.detention_total_inr:,.2f}\n"
        f"   - Indicative LC Delay Exposure: INR {demurrage.lc_delay_penalty_inr:,.2f}\n"
        f"   - Combined Estimated Exposure: INR {demurrage.total_delay_cost_inr:,.2f} "
        f"(approx. USD {demurrage.total_delay_cost_usd_est:,.2f})\n\n"
        f"4. REQUESTED ACTION:\n"
        f"   - Please confirm whether a precautionary SWIFT MT707 amendment extending Field 44C "
        f"(Latest Date of Shipment) / Field 31D (Expiry Date) by {max(7, req.delay_days + 5)} days "
        f"is acceptable if the carrier updates the cut-off.\n\n"
        f"Best regards,\n"
        f"Export Operations & Compliance Desk\n"
        f"(Prepared via ClearPort AI Trade Intelligence)"
    )


# ---------------------------------------------------------------------------
# Internal Gemini Structured Output DTOs
# ---------------------------------------------------------------------------


class _RouteSearchPayload(BaseModel):
    overall_risk_level: Literal["CRITICAL", "HIGH", "MODERATE", "LOW"]
    risk_score: int = Field(ge=0, le=100)
    executive_summary: str
    disruption_alerts: list[DisruptionAlert] = Field(min_length=1, max_length=6)
    backup_routing_strategy: list[str] = Field(min_length=2, max_length=5)


class _AdvisorySearchPayload(BaseModel):
    insurance_rationale: str
    quote_comparison_checkpoints: list[str] = Field(min_length=3, max_length=6)
    product_chapter_summary: str
    top_importing_markets: list[str] = Field(min_length=3, max_length=6)
    typical_tariffs_and_certs: list[str] = Field(min_length=2, max_length=6)
    indian_export_incentives: list[str] = Field(min_length=2, max_length=5)
    compliance_watchouts: list[str] = Field(min_length=2, max_length=5)


# ---------------------------------------------------------------------------
# Public Service Entrypoints
# ---------------------------------------------------------------------------


def generate_route_intelligence(req: RouteIntelRequest) -> RouteIntelResponse:
    """Run live Google Search-grounded route disruption analysis + deterministic demurrage math."""
    started = time.perf_counter()
    log_function_call(
        logger,
        "generate_route_intelligence",
        origin_port=req.origin_port,
        destination_port=req.destination_port,
        cargo_type=req.cargo_type,
        delay_days=req.delay_days,
    )

    demurrage = compute_demurrage_breakdown(req)
    if not is_gemini_configured():
        raise TradeIntelError(
            "GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY in .env to run live "
            "Google Search-grounded route disruption intelligence."
        )

    prompt = (
        f"Search current live maritime shipping conditions, port congestion, Red Sea / Suez Canal "
        f"or Cape of Good Hope transit status, carrier schedule reliability, labor strikes, and "
        f"severe weather impacting the sea corridor from {req.origin_port} to {req.destination_port} "
        f"for containerized cargo ({req.cargo_type}).\n"
        f"Return 2 to 4 concrete, up-to-date disruption_alerts with realistic corridor_segment and "
        f"impact_days, an honest overall_risk_level and risk_score (0-100), an executive_summary "
        f"grounded strictly in current search results, and 3 actionable backup_routing_strategy steps "
        f"(e.g., Mundra/Pipavav alternate Indian gateway, Cape vs Suez string, Antwerp/Hamburg alternate hub)."
    )

    try:
        interaction, actual_model, used_fallback = call_gemini_interaction_with_retry(
            operation="trade_intel_route_grounding",
            input_payload=prompt,
            system_instruction=(
                "You are a senior maritime trade-lane risk analyst. Use Google Search to gather "
                "live, verifiable maritime disruption facts and never invent fake news or unverified strikes."
            ),
            tools=[{"type": "google_search"}],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": _RouteSearchPayload.model_json_schema(),
            },
            generation_config={"thinking_level": "low"},
            prompt_summary=f"Route intel: {req.origin_port} -> {req.destination_port}",
            target_logger=logger,
            timeout=GEMINI_TIMEOUT_SECONDS,
        )
    except GeminiTransientError:
        raise
    except GeminiCallError as exc:
        raise TradeIntelError(str(exc)) from exc

    raw_json = getattr(interaction, "output_text", None)
    if not raw_json:
        raise TradeIntelError("Gemini returned an empty route intelligence response.")

    try:
        parsed = _RouteSearchPayload.model_validate_json(raw_json)
    except Exception as exc:
        raise TradeIntelError(f"Route intelligence JSON validation failed: {exc}") from exc

    sources, queries = _extract_grounding_metadata(interaction)
    delay_email = _build_delay_notice_email(
        req, parsed.disruption_alerts, demurrage, parsed.backup_routing_strategy
    )
    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    display_model = f"{actual_model} (fallback)" if used_fallback else actual_model

    return RouteIntelResponse(
        origin_port=req.origin_port,
        destination_port=req.destination_port,
        cargo_type=req.cargo_type,
        overall_risk_level=parsed.overall_risk_level,
        risk_score=parsed.risk_score,
        executive_summary=parsed.executive_summary.strip(),
        disruption_alerts=parsed.disruption_alerts,
        backup_routing_strategy=parsed.backup_routing_strategy,
        demurrage_breakdown=demurrage,
        delay_notice_email=delay_email,
        sources=sources,
        search_queries=queries,
        model_used=display_model,
        grounded_live=True,
        processing_ms=elapsed_ms,
        generated_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        disclaimer=(
            "Live maritime advisories are grounded via Google Search and should be cross-checked "
            "with your carrier's official booking notice; demurrage/detention totals are deterministic "
            "estimates based on the entered daily tariffs."
        ),
    )


def generate_trade_advisory(req: TradeAdvisoryRequest) -> TradeAdvisoryResponse:
    """Run deterministic Incoterms/insurance logic + live grounded 8-digit HS market intelligence."""
    started = time.perf_counter()
    normalized_hs = _normalize_hs_8digit(req.hs_code)
    log_function_call(
        logger,
        "generate_trade_advisory",
        cargo_type=req.cargo_type,
        incoterm=req.incoterm,
        hs_code=normalized_hs,
        shipment_value_usd=str(req.shipment_value_usd),
    )

    incoterm_matrix = build_deterministic_incoterm_matrix(req.incoterm)
    clause, min_insured_usd, war_srcc = build_deterministic_insurance_baseline(req)

    if not is_gemini_configured():
        raise TradeIntelError(
            "GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY in .env to run live "
            "Google Search-grounded cargo insurance and HS code market advisory."
        )

    prompt = (
        f"Perform a live export trade advisory lookup using Google Search for an Indian exporter "
        f"shipping '{req.cargo_type}' (ITC-HS code {normalized_hs}) from {req.origin_port} to "
        f"{req.destination_port} under Incoterm {req.incoterm} valued at USD {req.shipment_value_usd:,.2f}.\n"
        f"1. Explain why {clause} marine insurance (minimum insured value USD {min_insured_usd:,.2f} "
        f"at 110% under UCP 600 Art. 28) is recommended for this cargo & route, and provide 4-5 sharp "
        f"quote_comparison_checkpoints exporters should compare across marine insurers (deductible, "
        f"War/SRCC rider, warehouse-to-warehouse cover, rust/oxidation clause, claim settlement agent at destination).\n"
        f"2. Look up public market data for HS {normalized_hs} / 6-digit heading {normalized_hs[:7]}: "
        f"product_chapter_summary, top_importing_markets (3-5 countries), typical_tariffs_and_certs "
        f"(e.g. EU MFN duty, CE/ISO/RoHS/CBAM if applicable), indian_export_incentives "
        f"(DGFT RoDTEP scheme, EPCG, Duty Drawback, India-EU/EFTA trade developments), and "
        f"compliance_watchouts."
    )

    try:
        interaction, actual_model, used_fallback = call_gemini_interaction_with_retry(
            operation="trade_intel_advisory_grounding",
            input_payload=prompt,
            system_instruction=(
                "You are an Indian export compliance, marine insurance, and ITC-HS customs advisor. "
                "Use Google Search to ground tariff, certification, importing-market, and DGFT RoDTEP facts. "
                "Never guarantee exact binding customs duty rates — frame them as indicative public figures."
            ),
            tools=[{"type": "google_search"}],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": _AdvisorySearchPayload.model_json_schema(),
            },
            generation_config={"thinking_level": "low"},
            prompt_summary=f"Trade advisory: HS {normalized_hs}, {req.incoterm}, {req.origin_port} -> {req.destination_port}",
            target_logger=logger,
            timeout=GEMINI_TIMEOUT_SECONDS,
        )
    except GeminiTransientError:
        raise
    except GeminiCallError as exc:
        raise TradeIntelError(str(exc)) from exc

    raw_json = getattr(interaction, "output_text", None)
    if not raw_json:
        raise TradeIntelError("Gemini returned an empty trade advisory response.")

    try:
        parsed = _AdvisorySearchPayload.model_validate_json(raw_json)
    except Exception as exc:
        raise TradeIntelError(f"Trade advisory JSON validation failed: {exc}") from exc

    sources, queries = _extract_grounding_metadata(interaction)
    elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
    display_model = f"{actual_model} (fallback)" if used_fallback else actual_model

    return TradeAdvisoryResponse(
        incoterm_matrix=incoterm_matrix,
        insurance=InsuranceRecommendation(
            recommended_clause=clause,
            rationale=parsed.insurance_rationale.strip(),
            minimum_insured_value_usd=min_insured_usd,
            war_and_srcc_addon_recommended=war_srcc,
            quote_comparison_checkpoints=parsed.quote_comparison_checkpoints,
        ),
        hs_market=HsMarketInsight(
            hs_code=req.hs_code.strip(),
            normalized_8digit=normalized_hs,
            product_chapter_summary=parsed.product_chapter_summary.strip(),
            top_importing_markets=parsed.top_importing_markets,
            typical_tariffs_and_certs=parsed.typical_tariffs_and_certs,
            indian_export_incentives=parsed.indian_export_incentives,
            compliance_watchouts=parsed.compliance_watchouts,
        ),
        sources=sources,
        search_queries=queries,
        model_used=display_model,
        grounded_live=True,
        processing_ms=elapsed_ms,
        generated_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        disclaimer=(
            "Pre-flight advisory only — confirm binding destination tariffs via the importing "
            "country's customs portal (e.g., EU TARIC), current DGFT RoDTEP Appendix 4R schedules, "
            "and formal marine insurer policy wordings."
        ),
    )
