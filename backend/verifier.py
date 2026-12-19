"""Layer 2 — Deterministic UCP 600 / ISBP 821 / Indian Customs Verification Engine.

ZERO LLM calls. ZERO network calls. Exact Decimal arithmetic.
Every discrepancy is backed by a concrete rule reference, expected vs. found values,
action owner, and corrective steps.
"""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

from backend.schemas import (
    AuditReport,
    AuditStatus,
    Discrepancy,
    DocumentBundle,
    ExtractionMode,
    FinancialExposure,
    RuleDefinition,
    RuleEvaluation,
)

# Declarative single-source-of-truth catalog for all 22 atomic deterministic checks.
RULE_CATALOG: list[RuleDefinition] = [
    RuleDefinition(
        id="DOC-001",
        category="Completeness",
        standard_ref="UCP 600 Art. 14(a)",
        title="Mandatory 4-Document Set Completeness",
        severity="HIGH",
        formula="all(doc is not None for doc in [lc, invoice, packing_list, bill_of_lading])",
        description="Ensures LC, Commercial Invoice, Packing List, and Ocean B/L are all present before issuing CLEAR.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=1,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-001",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(c) & Art. 6(d)",
        title="Late Shipment Guard",
        severity="CRITICAL",
        formula="bl.shipped_on_board_date <= lc.latest_shipment_date",
        description="Detects Bill of Lading on-board dates later than LC Field 44C Latest Date of Shipment.",
        action_owner="Applicant / Issuing Bank",
        lifecycle_stage=4,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-002",
        category="UCP 600",
        standard_ref="UCP 600 Art. 6(d)",
        title="LC Expiry Cutoff",
        severity="CRITICAL",
        formula="invoice.invoice_date <= lc.expiry_date and bl.shipped_on_board_date <= lc.expiry_date",
        description="Flags any core document dated past LC Field 31D expiry date.",
        action_owner="Applicant / Issuing Bank",
        lifecycle_stage=7,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-003",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(c)",
        title="Stale Presentation Window",
        severity="CRITICAL",
        formula="audit_date <= min(bl.shipped_on_board_date + lc.presentation_days, lc.expiry_date)",
        description="Computes exact banking presentation cutoff (default 21 calendar days post-shipment capped by expiry).",
        action_owner="Applicant / Issuing Bank",
        lifecycle_stage=7,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-003W",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(c)",
        title="Urgent Presentation Warning (<= 3 Days)",
        severity="MEDIUM",
        formula="(presentation_deadline - audit_date).days > 3",
        description="Warns export desks when fewer than 4 calendar days remain before the credit turns stale.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=7,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-004A",
        category="UCP 600",
        standard_ref="UCP 600 Art. 18(a)(iii)",
        title="Invoice Currency Matches LC Currency",
        severity="CRITICAL",
        formula="invoice.currency.upper() == lc.currency.upper()",
        description="Requires exact ISO 4217 currency parity between Commercial Invoice and Letter of Credit.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=1,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-004B",
        category="UCP 600",
        standard_ref="UCP 600 Art. 18(b) & Art. 30",
        title="Credit Overdrawing & Tolerance Limit",
        severity="CRITICAL",
        formula="Decimal(invoice.total_amount) <= quantize(Decimal(lc.max_amount) * (1 + lc.tolerance_pct / 100), 0.01)",
        description="Prevents overdrawing beyond Field 32B amount plus Field 39A tolerance using exact Decimal math.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=7,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-005",
        category="UCP 600",
        standard_ref="UCP 600 Art. 18(c)",
        title="Field 45A Goods Description Correspondence",
        severity="CRITICAL",
        formula="missing_spec_clauses(lc.goods_description, invoice.goods_description) == []",
        description="Verifies all grades, standards, and process tokens (e.g. EN24, Heat Treated) appear on the Invoice.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=2,
        regulation_body="ICC UCP 600 / ISBP 821",
    ),
    RuleDefinition(
        id="UCP-006A",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(d) & IMO SOLAS VGM",
        title="Gross Weight Parity (Packing List vs. B/L)",
        severity="HIGH",
        formula="Decimal(packing_list.gross_weight_kg) == Decimal(bl.gross_weight_kg)",
        description="Catches SOLAS VGM / weighbridge gross weight mismatches between Packing List and Ocean Bill of Lading.",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=4,
        regulation_body="ICC UCP 600 / IMO SOLAS",
    ),
    RuleDefinition(
        id="UCP-006B",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(d)",
        title="Package Count Parity (Packing List vs. B/L)",
        severity="HIGH",
        formula="packing_list.total_packages == bl.total_packages",
        description="Verifies identical crate/carton tally between Packing List and carrier Bill of Lading.",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=4,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-006C",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(d)",
        title="Invoice vs. Packing List Weight Parity",
        severity="HIGH",
        formula="inv.gross == pl.gross and inv.net == pl.net",
        description="Ensures Commercial Invoice and Packing List declare identical Gross and Net kilogram weights.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=2,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-006D",
        category="ISBP 821",
        standard_ref="ISBP 821 Para. M5 / ICEGATE",
        title="Physical Tare Weight Invariant (Net <= Gross)",
        severity="HIGH",
        formula="doc.net_weight_kg <= doc.gross_weight_kg",
        description="Prevents transposed Net/Gross weight submissions that trigger automatic customs holds.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=2,
        regulation_body="ICC ISBP 821 / CBIC",
    ),
    RuleDefinition(
        id="UCP-007A",
        category="UCP 600",
        standard_ref="UCP 600 Art. 20(a)(iii)",
        title="Port of Loading Consistency",
        severity="HIGH",
        formula="normalize_port(lc.port_of_loading) == normalize_port(bl.port_of_loading)",
        description="Matches UN/LOCODE and Indian port aliases (e.g. JNPT == INNSA == Nhava Sheva).",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=4,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-007B",
        category="UCP 600",
        standard_ref="UCP 600 Art. 20(a)(iii)",
        title="Port of Discharge Consistency",
        severity="HIGH",
        formula="normalize_port(lc.port_of_discharge) == normalize_port(bl.port_of_discharge)",
        description="Matches destination port UN/LOCODE aliases between LC Field 44F and Bill of Lading.",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=6,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-007C",
        category="Incoterms 2020",
        standard_ref="UCP 600 Art. 14(d) & Incoterms 2020",
        title="Incoterm Code & Named Place Match",
        severity="HIGH",
        formula="code(lc.incoterm) == code(inv.incoterm) and place(lc.incoterm) == place(inv.incoterm)",
        description="Detects both trade-term conflicts (CIF vs FOB) and named-place conflicts (Rotterdam vs Hamburg).",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=5,
        regulation_body="ICC Incoterms 2020",
    ),
    RuleDefinition(
        id="UCP-007D",
        category="Incoterms 2020",
        standard_ref="UCP 600 Art. 14(d) & Incoterms 2020",
        title="Freight Terms vs. Prepaid Incoterm",
        severity="HIGH",
        formula="not (code(lc.incoterm) in PREPAID_TERMS and 'COLLECT' in bl.freight_terms)",
        description="Flags CIF/CFR/CIP/CPT/DAP/DDP shipments illegally paired with FREIGHT COLLECT Bills of Lading.",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=5,
        regulation_body="ICC Incoterms 2020",
    ),
    RuleDefinition(
        id="UCP-007E",
        category="UCP 600",
        standard_ref="UCP 600 Art. 27",
        title="Clean On Board Bill of Lading",
        severity="CRITICAL",
        formula="bl.clean_on_board is True",
        description="Rejects claused/unclean transport documents bearing defective-cargo or packaging notations.",
        action_owner="Freight Forwarder / Shipping Line",
        lifecycle_stage=4,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="UCP-008",
        category="UCP 600",
        standard_ref="UCP 600 Art. 14(d) & Field 47A",
        title="Invoice LC Reference Number Parity",
        severity="HIGH",
        formula="norm(invoice.lc_number_ref) == norm(lc.lc_number)",
        description="Verifies that the Letter of Credit reference quoted on the Commercial Invoice matches LC Field 20.",
        action_owner="Exporter Documentation Team",
        lifecycle_stage=1,
        regulation_body="ICC UCP 600",
    ),
    RuleDefinition(
        id="IND-001A",
        category="ICEGATE / DGFT",
        standard_ref="ICEGATE Tariff Schema",
        title="8-Digit ITC-HS Code Format",
        severity="MEDIUM",
        formula="all(len(digits_only(code)) == 8 for code in [lc.hs, inv.hs, pl.hs])",
        description="Enforces mandatory 8-digit Indian Customs Tariff HS length prior to Shipping Bill generation.",
        action_owner="Customs House Agent (CHA)",
        lifecycle_stage=3,
        regulation_body="CBIC ICEGATE",
    ),
    RuleDefinition(
        id="IND-001",
        category="ICEGATE / DGFT",
        standard_ref="ICEGATE / DGFT & UCP 600 Art. 14(d)",
        title="Cross-Document ITC-HS Tariff Parity",
        severity="HIGH",
        formula="len({digits_only(lc.hs), digits_only(inv.hs), digits_only(pl.hs)}) <= 1",
        description="Stops tariff classification mismatches across LC, Invoice, and Packing List that freeze RoDTEP scrolls.",
        action_owner="Customs House Agent (CHA)",
        lifecycle_stage=3,
        regulation_body="CBIC ICEGATE / DGFT",
    ),
    RuleDefinition(
        id="IND-002",
        category="ICEGATE / DGFT",
        standard_ref="DGFT Foreign Trade Policy 2023",
        title="Mandatory RoDTEP Intent Declaration",
        severity="HIGH",
        formula="invoice.rodtep_declaration_present is True",
        description="Guards against forfeiting ~1.0% Ch. 84 RoDTEP duty remission due to omitted Invoice footer declaration.",
        action_owner="Customs House Agent (CHA)",
        lifecycle_stage=3,
        regulation_body="DGFT FTP 2023",
    ),
    RuleDefinition(
        id="IND-003",
        category="ICEGATE / DGFT",
        standard_ref="DGFT SCOMET Export Control List",
        title="SCOMET Dual-Use & Restricted Goods Screen",
        severity="CRITICAL",
        formula="not matches_scomet_control_triggers(goods_descriptions, hs_codes)",
        description="Screens cargo descriptions and HS chapter prefixes for dual-use/munitions items requiring a DGFT SCOMET license prior to Shipping Bill filing.",
        action_owner="Customs House Agent (CHA)",
        lifecycle_stage=3,
        regulation_body="DGFT SCOMET / FTDR Act",
    ),
]


def _build_rule_evaluations(
    bundle: DocumentBundle,
    discrepancies: list[Discrepancy],
    presentation_deadline: Optional[date],
    audit_date: Optional[date],
) -> tuple[list[RuleEvaluation], int, int]:
    """Build complete PASS / FAIL / SKIPPED proof trace for every rule in RULE_CATALOG."""
    failed_by_id = {d.id: d for d in discrepancies}
    lc = bundle.letter_of_credit
    inv = bundle.commercial_invoice
    pl = bundle.packing_list
    bl = bundle.bill_of_lading

    def _prereq_missing(rule_id: str) -> Optional[str]:
        if rule_id in {"UCP-001", "UCP-007A", "UCP-007B", "UCP-007D"} and not (lc and bl):
            return "Requires both Letter of Credit and Bill of Lading."
        if rule_id == "UCP-002" and not (lc and (inv or bl)):
            return "Requires Letter of Credit plus Invoice or Bill of Lading."
        if rule_id in {"UCP-003", "UCP-003W"}:
            if not (lc and bl and presentation_deadline):
                return "Requires Letter of Credit and Bill of Lading."
            if audit_date is None:
                return "No audit_date provided for deadline check."
            if rule_id == "UCP-003W" and "UCP-003" in failed_by_id:
                return "Skipped: Presentation deadline already missed (UCP-003)."
        if rule_id in {"UCP-004A", "UCP-004B", "UCP-005", "UCP-007C"} and not (lc and inv):
            return "Requires both Letter of Credit and Commercial Invoice."
        if rule_id == "UCP-004B" and "UCP-004A" in failed_by_id:
            return "Skipped: Invoice currency does not match LC currency (UCP-004A)."
        if rule_id in {"UCP-006A", "UCP-006B"} and not (pl and bl):
            return "Requires both Packing List and Bill of Lading."
        if rule_id == "UCP-006C" and not (inv and pl):
            return "Requires both Commercial Invoice and Packing List."
        if rule_id == "UCP-006D" and not (inv or pl):
            return "Requires Commercial Invoice or Packing List."
        if rule_id == "UCP-007E" and not bl:
            return "Requires Bill of Lading."
        if rule_id == "UCP-008" and not (lc and inv and (inv.lc_number_ref or "").strip()):
            return "Skipped: Invoice does not include an explicit lc_number_ref field."
        hs_count = sum(bool(x) for x in [lc and lc.hs_code, inv and inv.hs_code, pl and pl.hs_code])
        if rule_id == "IND-001A" and hs_count < 1:
            return "No ITC-HS codes present in bundle."
        if rule_id == "IND-001" and hs_count < 2:
            return "Requires at least 2 documents with ITC-HS codes for cross-document parity."
        if rule_id == "IND-002" and not inv:
            return "Requires Commercial Invoice."
        if rule_id == "IND-003" and not any((lc, inv, pl, bl)):
            return "Requires at least one trade document to screen goods."
        return None

    evaluations: list[RuleEvaluation] = []
    checked = 0
    passed = 0
    for rule in RULE_CATALOG:
        if rule.id in failed_by_id:
            d = failed_by_id[rule.id]
            checked += 1
            evaluations.append(
                RuleEvaluation(
                    id=rule.id,
                    category=rule.category,
                    standard_ref=rule.standard_ref,
                    title=rule.title,
                    severity=rule.severity,
                    formula=rule.formula,
                    status="FAIL",
                    detail=f"Found: {d.found_value} (Expected: {d.expected_value})",
                    lifecycle_stage=rule.lifecycle_stage,
                    regulation_body=rule.regulation_body,
                )
            )
            continue

        skip_reason = _prereq_missing(rule.id)
        if skip_reason:
            evaluations.append(
                RuleEvaluation(
                    id=rule.id,
                    category=rule.category,
                    standard_ref=rule.standard_ref,
                    title=rule.title,
                    severity=rule.severity,
                    formula=rule.formula,
                    status="SKIPPED",
                    detail=skip_reason,
                    lifecycle_stage=rule.lifecycle_stage,
                    regulation_body=rule.regulation_body,
                )
            )
            continue

        checked += 1
        passed += 1
        pass_detail = "Invariant satisfied with exact deterministic comparison."
        if rule.id == "UCP-001" and lc and bl:
            pass_detail = f"B/L on-board {bl.shipped_on_board_date.isoformat()} <= LC latest {lc.latest_shipment_date.isoformat()}."
        elif rule.id == "UCP-003" and presentation_deadline and audit_date:
            pass_detail = f"Audit date {audit_date.isoformat()} <= cutoff {presentation_deadline.isoformat()}."
        elif rule.id == "UCP-004B" and lc and inv:
            cap = (lc.max_amount * (Decimal("1") + lc.tolerance_pct / Decimal("100"))).quantize(Decimal("0.01"))
            pass_detail = f"Invoice {_fmt_money(inv.total_amount, inv.currency)} <= cap {_fmt_money(cap, lc.currency)}."
        elif rule.id == "UCP-006B" and pl and bl:
            pass_detail = f"Package tally matched: {pl.total_packages} == {bl.total_packages}."
        elif rule.id == "UCP-007D" and lc and bl:
            pass_detail = f"Incoterm {lc.incoterm} consistent with B/L '{bl.freight_terms}'."
        elif rule.id == "UCP-007E" and bl:
            pass_detail = f"B/L {bl.bl_number} verified Clean On Board."
        elif rule.id == "UCP-008" and lc and inv:
            pass_detail = f"Invoice LC reference '{inv.lc_number_ref}' matches LC '{lc.lc_number}'."
        elif rule.id == "IND-002" and inv:
            pass_detail = "Mandatory DGFT RoDTEP claim statement present on Invoice."
        elif rule.id == "IND-003":
            pass_detail = "No SCOMET dual-use or munitions export-control triggers detected."

        evaluations.append(
            RuleEvaluation(
                id=rule.id,
                category=rule.category,
                standard_ref=rule.standard_ref,
                title=rule.title,
                severity=rule.severity,
                formula=rule.formula,
                status="PASS",
                detail=pass_detail,
                lifecycle_stage=rule.lifecycle_stage,
                regulation_body=rule.regulation_body,
            )
        )

    return evaluations, checked, passed

# Standard indicative fees/rates for Indian automotive/engineering exports (Ch. 84)
BANK_DISCREPANCY_FEE_PER_ISSUE_USD = Decimal("125.00")
INDICATIVE_RODTEP_RATE_PCT = Decimal("1.0")  # ~1.0% indicative remission for Ch. 84 auto parts

SEVERITY_ORDER = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2}
SEVERITY_RISK_WEIGHT = {"CRITICAL": 35, "HIGH": 18, "MEDIUM": 8}

# Canonical port alias table for Indian & European maritime corridors
PORT_ALIASES: dict[str, str] = {
    "innsa": "nhava sheva",
    "nhava sheva": "nhava sheva",
    "jnpt": "nhava sheva",
    "jawaharlal nehru port": "nhava sheva",
    "mumbai port": "mumbai",
    "inbom": "mumbai",
    "inmun": "mundra",
    "mundra": "mundra",
    "inmaa": "chennai",
    "chennai": "chennai",
    "nlrtm": "rotterdam",
    "rotterdam": "rotterdam",
    "deham": "hamburg",
    "hamburg": "hamburg",
    "beanr": "antwerp",
    "antwerp": "antwerp",
    "aejea": "jebel ali",
    "jebel ali": "jebel ali",
    "sgsin": "singapore",
    "singapore": "singapore",
}

PREPAID_INCOTERMS = {"CIF", "CFR", "CIP", "CPT", "DAP", "DPU", "DDP"}

SCOMET_NEGATION_PATTERN = re.compile(
    r"\b(?:non[\-\s]?|not\s+(?:covered\s+under\s+|under\s+|subject\s+to\s+|a\s+)?|no\s+)"
    r"(?:scomet(?:\s+(?:item|list|category|controlled|goods|restricted))?|explosive|munitions|ammunition|dual[\-\s]?use\s+military)\b",
    re.IGNORECASE,
)
SCOMET_CONTROL_PATTERN = re.compile(
    r"\b(munitions|ammunition|missile|uranium|plutonium|explosive|warhead|rocket\s+propellant|"
    r"nerve\s+agent|sarin|mustard\s+gas|scomet\s+(?:item|list|category|controlled|goods|restricted)|"
    r"dual[\-\s]?use\s+military|night\s+vision\s+rifle)\b",
    re.IGNORECASE,
)
LC_REF_PREFIX_PATTERN = re.compile(
    r"^\s*(?:irrevocable\s+)?(?:documentary\s+)?(?:l/?c|letter\s+of\s+credit|credit|dc)\s*(?:no\.?|number|num\.?|ref\.?|#)?\s*[:\-]?\s*",
    re.IGNORECASE,
)


def _normalize_ref_token(raw: str) -> str:
    """Normalize LC/document reference tokens ignoring prefixes like 'LC No.', case, and punctuation."""
    stripped = LC_REF_PREFIX_PATTERN.sub("", raw or "")
    return re.sub(r"[^A-Za-z0-9]", "", stripped).upper()

COMMON_STOPWORDS = {
    "and",
    "for",
    "the",
    "with",
    "from",
    "into",
    "per",
    "as",
    "of",
    "in",
    "to",
    "by",
    "on",
    "at",
    "all",
    "or",
    "pcs",
    "units",
    "nos",
    "sets",
}


def _normalize_hs(raw: str) -> str:
    """Strip dots, hyphens, and spaces to canonical 8-digit ITC-HS string."""
    return re.sub(r"[^0-9]", "", raw or "")


def _normalize_port(raw: str) -> str:
    """Normalize port names and UN/LOCODE aliases for reliable cross-doc matching."""
    cleaned = re.sub(r"[,/()\-]+", " ", (raw or "").lower())
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    for alias, canonical in PORT_ALIASES.items():
        if re.search(rf"\b{re.escape(alias)}\b", cleaned):
            return canonical
    # Fallback: drop country suffix if comma-separated originally
    primary = (raw or "").split(",")[0].strip().lower()
    return re.sub(r"\s+", " ", primary)


def _extract_incoterm_code(raw: str) -> str:
    """Extract the 3-letter Incoterms 2020 code (e.g., 'CIF Rotterdam' -> 'CIF')."""
    match = re.search(r"\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b", (raw or "").upper())
    return match.group(1) if match else (raw or "").strip().upper()


def _extract_incoterm_place(raw: str) -> str:
    """Extract normalized named place after the 3-letter Incoterm code, if provided."""
    cleaned = re.sub(r"\(incoterms\s*\d{4}\)", "", raw or "", flags=re.IGNORECASE)
    match = re.search(r"\b(?:EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b\s*(.*)", cleaned, flags=re.IGNORECASE)
    if not match:
        return ""
    place = match.group(1).strip(" -,:;")
    return _normalize_port(place) if place else ""


SHORT_TECH_TOKENS = {"ss", "gi", "ms", "ci", "hd", "ld", "ev", "ac", "dc"}


def _find_missing_spec_clauses(lc_desc: str, inv_desc: str) -> list[str]:
    """Identify LC specification clauses/tokens missing from Commercial Invoice description.

    Tolerates harmless punctuation differences inside modifier clauses (e.g., missing comma)
    while strictly requiring every substantive material, grade, and process token from LC Field 45A.
    """
    # Normalize hyphenated alloy/standard codes (e.g., "EN-24" -> "EN24", "SS-316L" -> "SS316L")
    lc_norm_desc = re.sub(r"\b([A-Za-z]{1,4})-(\d{2,5}[A-Za-z]?)\b", r"\1\2", lc_desc or "")
    inv_norm_desc = re.sub(r"\b([A-Za-z]{1,4})-(\d{2,5}[A-Za-z]?)\b", r"\1\2", inv_desc or "")
    inv_words = set(re.findall(r"[a-z0-9]+", inv_norm_desc.lower()))
    missing: list[str] = []

    clause_parts = [p.strip() for p in re.split(r"[—–;:,|]+", lc_norm_desc) if p.strip()]
    for idx, part in enumerate(clause_parts):
        part_words = [
            w
            for w in re.findall(r"[A-Za-z0-9]+", part)
            if (len(w) >= 3 or w.lower() in SHORT_TECH_TOKENS) and w.lower() not in COMMON_STOPWORDS
        ]
        if idx == 0:
            for word in part_words:
                if word.lower() not in inv_words:
                    missing.append(word)
        else:
            missing_in_clause = [w for w in part_words if w.lower() not in inv_words]
            if missing_in_clause:
                # Report the whole modifier phrase if all/most tokens are omitted, else missing tokens
                if len(missing_in_clause) == len(part_words):
                    missing.append(part)
                else:
                    missing.extend(missing_in_clause)

    seen: set[str] = set()
    unique_missing: list[str] = []
    for item in missing:
        key = item.lower()
        if key not in seen:
            seen.add(key)
            unique_missing.append(item)
    return unique_missing


def _fmt_money(amount: Decimal, currency: str) -> str:
    return f"{currency} {amount:,.2f}"


def _fmt_weight(weight: Decimal) -> str:
    return f"{weight:,.2f} kg"


def _build_amendment_email(
    bundle: DocumentBundle,
    discrepancies: list[Discrepancy],
    presentation_deadline: Optional[date],
    exposure: FinancialExposure,
) -> str:
    """Generate a clean, action-grouped Bank / CHA / Forwarder amendment email draft."""
    lc = bundle.letter_of_credit
    inv = bundle.commercial_invoice
    bl = bundle.bill_of_lading

    lc_ref = lc.lc_number if lc else "N/A"
    inv_ref = inv.invoice_number if inv else "N/A"
    bl_ref = bl.bl_number if bl else "N/A"
    beneficiary = lc.beneficiary.split(",")[0] if lc else "Export Documentation Team"
    applicant = lc.applicant.split(",")[0] if lc else "Buyer / Applicant"
    issuing_bank = lc.issuing_bank if lc else "Issuing Bank"

    if not discrepancies:
        deadline_line = (
            f"Latest Banking Presentation Deadline (UCP 600 Art. 14(c)): {presentation_deadline.isoformat()}\n"
            if presentation_deadline
            else ""
        )
        return (
            f"Subject: READY FOR BANK PRESENTATION — LC {lc_ref} / Invoice {inv_ref}\n\n"
            f"Dear Trade Finance & CHA Team,\n\n"
            f"Pre-audit verification for LC {lc_ref} ({beneficiary} -> {applicant}) passed with "
            f"0 UCP 600 / ISBP 821 / ICEGATE discrepancies.\n"
            f"{deadline_line}"
            f"All commercial invoice terms, weights, shipping dates, 8-digit ITC-HS codes, and "
            f"RoDTEP declarations are verified compliant. Please proceed with original document "
            f"presentation to {issuing_bank}.\n\n"
            f"Regards,\nExport Documentation Desk\n{beneficiary}"
        )

    grouped: dict[str, list[Discrepancy]] = defaultdict(list)
    for item in discrepancies:
        grouped[item.action_owner].append(item)

    lines: list[str] = [
        f"Subject: URGENT PRE-PRESENTATION HOLD & AMENDMENT REQUEST — LC {lc_ref} / Inv {inv_ref} / BL {bl_ref}",
        "",
        "Dear Export Operations, CHA, and Trade Finance Team,",
        "",
        f"Pre-audit under UCP 600 / ISBP 821 and Indian Customs (ICEGATE/DGFT) flagged "
        f"{len(discrepancies)} discrepancy item(s) prior to bank presentation for LC {lc_ref} "
        f"({beneficiary} -> {applicant}; Issuing Bank: {issuing_bank}).",
    ]
    if presentation_deadline:
        lines.append(
            f"Latest Banking Presentation Cutoff (UCP 600 Art. 14(c)): {presentation_deadline.isoformat()}."
        )
    lines.append(
        f"Estimated direct exposure if presented unamended: "
        f"USD {exposure.total_direct_exposure_usd:,.2f} "
        f"(Bank fees ~USD {exposure.estimated_bank_discrepancy_fee_usd:,.2f}; "
        f"RoDTEP remission at risk ~USD {exposure.estimated_rodtep_at_risk_usd:,.2f})."
    )
    lines.append("")
    lines.append("REQUIRED CORRECTIVE ACTIONS BY OWNER:")
    lines.append("-" * 64)

    counter = 1
    for owner, items in grouped.items():
        lines.append(f"\n[{owner.upper()}]")
        for d in items:
            lines.append(f"{counter}. [{d.severity}] {d.title} ({d.rule_ref})")
            lines.append(f"   • Expected : {d.expected_value}")
            lines.append(f"   • Found    : {d.found_value}")
            lines.append(f"   • Action   : {d.recommended_fix}")
            counter += 1

    lines.extend(
        [
            "",
            "Please hold original courier dispatch to the negotiating bank until revised PDFs "
            "(and SWIFT MT707 amendment advice, if required) are re-verified.",
            "",
            "Regards,",
            "Export Documentation & Compliance Desk",
            beneficiary,
        ]
    )
    return "\n".join(lines)


def verify_bundle(
    bundle: DocumentBundle,
    *,
    extraction_mode: ExtractionMode = "mock_fixture",
    model_used: str = "gemini-4-hydrogen",
    processing_ms: int = 0,
    audit_date: Optional[date] = None,
) -> AuditReport:
    """Run deterministic UCP 600, ISBP 821, and Indian Customs verification over a DocumentBundle."""
    discrepancies: list[Discrepancy] = []
    lc = bundle.letter_of_credit
    inv = bundle.commercial_invoice
    pl = bundle.packing_list
    bl = bundle.bill_of_lading

    # ------------------------------------------------------------------
    # Rule DOC-001: Mandatory Document Set Completeness
    # ------------------------------------------------------------------
    missing_docs: list[str] = []
    if lc is None:
        missing_docs.append("Letter of Credit (MT700)")
    if inv is None:
        missing_docs.append("Commercial Invoice")
    if pl is None:
        missing_docs.append("Packing List")
    if bl is None:
        missing_docs.append("Bill of Lading")

    if missing_docs:
        discrepancies.append(
            Discrepancy(
                id="DOC-001",
                severity="HIGH",
                rule_ref="UCP 600 Art. 14(a) — Document Set Completeness",
                title="Incomplete Export Document Set",
                explanation=(
                    f"Only {4 - len(missing_docs)} of 4 core export documents were found. "
                    f"Cross-document verification is incomplete without: {', '.join(missing_docs)}."
                ),
                source_docs=bundle.uploaded_files or ["Uploaded Packet"],
                expected_value="Letter of Credit, Commercial Invoice, Packing List, Bill of Lading",
                found_value=f"Missing: {', '.join(missing_docs)}",
                recommended_fix=(
                    f"Upload the missing PDF document(s) ({', '.join(missing_docs)}) and re-run "
                    f"pre-audit before submitting to the negotiating bank."
                ),
                action_owner="Exporter Documentation Team",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # Compute UCP 600 Art. 14(c) presentation deadline whenever LC and B/L exist
    presentation_deadline: Optional[date] = None
    if lc and bl:
        window_end = bl.shipped_on_board_date + timedelta(days=lc.presentation_days)
        presentation_deadline = min(window_end, lc.expiry_date)

    # ------------------------------------------------------------------
    # Rule UCP-001: Late Shipment (UCP 600 Art. 14(c) / 6(d))
    # ------------------------------------------------------------------
    if lc and bl and bl.shipped_on_board_date > lc.latest_shipment_date:
        days_late = (bl.shipped_on_board_date - lc.latest_shipment_date).days
        discrepancies.append(
            Discrepancy(
                id="UCP-001",
                severity="CRITICAL",
                rule_ref="UCP 600 Art. 14(c) & Art. 6(d) — Late Shipment",
                title=f"Late Shipment by {days_late} Calendar Day(s)",
                explanation=(
                    f"Bill of Lading {bl.bl_number} shows a Shipped on Board date of "
                    f"{bl.shipped_on_board_date.isoformat()}, which is {days_late} day(s) past "
                    f"the LC Field 44C Latest Shipment Date of {lc.latest_shipment_date.isoformat()}. "
                    f"Issuing banks treat late shipment as an incurable presentation discrepancy "
                    f"without an LC amendment."
                ),
                source_docs=["Letter of Credit", "Bill of Lading"],
                expected_value=f"On or before {lc.latest_shipment_date.isoformat()}",
                found_value=f"{bl.shipped_on_board_date.isoformat()} (+{days_late} days late)",
                recommended_fix=(
                    f"Request a formal SWIFT MT707 LC Amendment from {lc.applicant.split(',')[0]} "
                    f"via {lc.issuing_bank} extending Field 44C Latest Shipment Date to at least "
                    f"{bl.shipped_on_board_date.isoformat()} before bank presentation."
                ),
                action_owner="Applicant / Issuing Bank",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # ------------------------------------------------------------------
    # Rule UCP-002: LC Expiry Breach (UCP 600 Art. 6(d))
    # ------------------------------------------------------------------
    if lc:
        expiry_breaches: list[str] = []
        if inv and inv.invoice_date > lc.expiry_date:
            expiry_breaches.append(f"Invoice Date {inv.invoice_date.isoformat()}")
        if bl and bl.shipped_on_board_date > lc.expiry_date:
            expiry_breaches.append(f"B/L On-Board Date {bl.shipped_on_board_date.isoformat()}")
        if expiry_breaches:
            discrepancies.append(
                Discrepancy(
                    id="UCP-002",
                    severity="CRITICAL",
                    rule_ref="UCP 600 Art. 6(d) — LC Expiry",
                    title="Document Dated Past LC Expiry Date",
                    explanation=(
                        f"{' and '.join(expiry_breaches)} exceed the Letter of Credit expiry date "
                        f"({lc.expiry_date.isoformat()}). An expired LC cannot be honoured without "
                        f"an issuing-bank expiry extension."
                    ),
                    source_docs=["Letter of Credit", "Commercial Invoice", "Bill of Lading"],
                    expected_value=f"On or before LC Expiry {lc.expiry_date.isoformat()}",
                    found_value="; ".join(expiry_breaches),
                    recommended_fix=(
                        f"Obtain a SWIFT MT707 amendment extending Field 31D LC Expiry Date "
                        f"(and latest shipment date if applicable) prior to presentation."
                    ),
                    action_owner="Applicant / Issuing Bank",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    # ------------------------------------------------------------------
    # Rule UCP-003: Stale / Tight Presentation Window (UCP 600 Art. 14(c))
    # ------------------------------------------------------------------
    if lc and bl and presentation_deadline and audit_date:
        if audit_date > presentation_deadline:
            days_past = (audit_date - presentation_deadline).days
            discrepancies.append(
                Discrepancy(
                    id="UCP-003",
                    severity="CRITICAL",
                    rule_ref="UCP 600 Art. 14(c) — Late Presentation (Stale B/L)",
                    title=f"Presentation Deadline Missed by {days_past} Day(s)",
                    explanation=(
                        f"Documents must be presented within {lc.presentation_days} days after shipment "
                        f"({bl.shipped_on_board_date.isoformat()}) and no later than LC expiry "
                        f"({lc.expiry_date.isoformat()}). Cutoff was {presentation_deadline.isoformat()}."
                    ),
                    source_docs=["Letter of Credit", "Bill of Lading"],
                    expected_value=f"Presented on or before {presentation_deadline.isoformat()}",
                    found_value=f"Audit date {audit_date.isoformat()} (+{days_past} days overdue)",
                    recommended_fix=(
                        "Request applicant waiver for stale documents / late presentation via "
                        "issuing bank before negotiating."
                    ),
                    action_owner="Applicant / Issuing Bank",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )
        elif (presentation_deadline - audit_date).days <= 3:
            days_left = (presentation_deadline - audit_date).days
            discrepancies.append(
                Discrepancy(
                    id="UCP-003W",
                    severity="MEDIUM",
                    rule_ref="UCP 600 Art. 14(c) — Urgent Presentation Cutoff",
                    title=f"Tight Banking Presentation Window ({days_left} Day(s) Remaining)",
                    explanation=(
                        f"Only {days_left} calendar day(s) remain until the UCP 600 Art. 14(c) "
                        f"banking presentation cutoff ({presentation_deadline.isoformat()}). "
                        f"Courier delays or bank re-submission queries risk turning this set stale."
                    ),
                    source_docs=["Letter of Credit", "Bill of Lading"],
                    expected_value=f"Present at negotiating bank on or before {presentation_deadline.isoformat()}",
                    found_value=f"{days_left} calendar day(s) left as of {audit_date.isoformat()}",
                    recommended_fix=(
                        "Expedite final document sign-off and hand-deliver original sets to the "
                        "negotiating bank branch immediately."
                    ),
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=Decimal("0.00"),
                )
            )

    # ------------------------------------------------------------------
    # Rule UCP-004: Currency Mismatch & Overdrawing / Tolerance (Art. 18(b) / 30)
    # ------------------------------------------------------------------
    if lc and inv:
        if inv.currency.upper() != lc.currency.upper():
            discrepancies.append(
                Discrepancy(
                    id="UCP-004A",
                    severity="CRITICAL",
                    rule_ref="UCP 600 Art. 18(a)(iii) — Invoice Currency Mismatch",
                    title="Commercial Invoice Currency Does Not Match LC Currency",
                    explanation=(
                        f"UCP 600 Art. 18(a)(iii) mandates that the Commercial Invoice be made "
                        f"out in the exact currency of the credit ({lc.currency.upper()}), "
                        f"but Invoice {inv.invoice_number} is billed in {inv.currency.upper()}."
                    ),
                    source_docs=["Letter of Credit", "Commercial Invoice"],
                    expected_value=lc.currency.upper(),
                    found_value=inv.currency.upper(),
                    recommended_fix=(
                        f"Reissue Commercial Invoice {inv.invoice_number} denominated strictly in "
                        f"{lc.currency.upper()}."
                    ),
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )
        else:
            tolerance_multiplier = Decimal("1") + (lc.tolerance_pct / Decimal("100"))
            max_allowed = (lc.max_amount * tolerance_multiplier).quantize(Decimal("0.01"))
            if inv.total_amount > max_allowed:
                excess = (inv.total_amount - max_allowed).quantize(Decimal("0.01"))
                discrepancies.append(
                    Discrepancy(
                        id="UCP-004B",
                        severity="CRITICAL",
                        rule_ref="UCP 600 Art. 18(b) & Art. 30 — Credit Overdrawn",
                        title=f"Invoice Overdraws LC Limit by {_fmt_money(excess, lc.currency)}",
                        explanation=(
                            f"Commercial Invoice amount {_fmt_money(inv.total_amount, inv.currency)} "
                            f"exceeds maximum permitted LC drawing of {_fmt_money(max_allowed, lc.currency)} "
                            f"(base {_fmt_money(lc.max_amount, lc.currency)} + {lc.tolerance_pct}% tolerance)."
                        ),
                        source_docs=["Letter of Credit", "Commercial Invoice"],
                        expected_value=f"<= {_fmt_money(max_allowed, lc.currency)} (+{lc.tolerance_pct}% tolerance)",
                        found_value=_fmt_money(inv.total_amount, inv.currency),
                        recommended_fix=(
                            f"Either reduce invoice value to <= {_fmt_money(max_allowed, lc.currency)} "
                            f"or obtain a SWIFT MT707 LC amount increase amendment from {lc.issuing_bank}."
                        ),
                        action_owner="Exporter Documentation Team",
                        estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                    )
                )

    # ------------------------------------------------------------------
    # Rule UCP-005: Goods Description Correspondence (UCP 600 Art. 18(c))
    # ------------------------------------------------------------------
    if lc and inv:
        missing_specs = _find_missing_spec_clauses(lc.goods_description, inv.goods_description)
        if missing_specs:
            missing_joined = ", ".join(f'"{s}"' for s in missing_specs)
            discrepancies.append(
                Discrepancy(
                    id="UCP-005",
                    severity="CRITICAL",
                    rule_ref="UCP 600 Art. 18(c) — Goods Description Correspondence",
                    title="Commercial Invoice Omits Mandatory LC Technical Specifications",
                    explanation=(
                        f"Under UCP 600 Art. 18(c), the Commercial Invoice description must "
                        f"correspond strictly with Field 45A of the Letter of Credit. Invoice "
                        f"{inv.invoice_number} omits required specification token(s): {missing_joined}."
                    ),
                    source_docs=["Letter of Credit", "Commercial Invoice"],
                    expected_value=lc.goods_description,
                    found_value=inv.goods_description,
                    recommended_fix=(
                        f'Reissue Commercial Invoice {inv.invoice_number} copying the exact LC '
                        f'Field 45A goods description verbatim: "{lc.goods_description}".'
                    ),
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    # ------------------------------------------------------------------
    # Rule UCP-006: Cross-Document Weight, Package & Tare Physics (Art. 14(d))
    # ------------------------------------------------------------------
    if pl and bl:
        if pl.gross_weight_kg != bl.gross_weight_kg:
            delta_kg = abs(pl.gross_weight_kg - bl.gross_weight_kg)
            discrepancies.append(
                Discrepancy(
                    id="UCP-006A",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) — Data Conflict Across Documents",
                    title=f"Gross Weight Mismatch of {_fmt_weight(delta_kg)} (Packing List vs. B/L)",
                    explanation=(
                        f"Packing List {pl.packing_list_number} declares Gross Weight "
                        f"{_fmt_weight(pl.gross_weight_kg)}, whereas Bill of Lading {bl.bl_number} "
                        f"declares {_fmt_weight(bl.gross_weight_kg)} — a {_fmt_weight(delta_kg)} "
                        f"conflict that triggers both UCP 600 Art. 14(d) bank refusal and ICEGATE "
                        f"EGM/Shipping Bill weight-mismatch holds."
                    ),
                    source_docs=["Packing List", "Bill of Lading"],
                    expected_value=f"{_fmt_weight(pl.gross_weight_kg)} (Packing List & Invoice)",
                    found_value=f"{_fmt_weight(bl.gross_weight_kg)} on B/L (delta {_fmt_weight(delta_kg)})",
                    recommended_fix=(
                        f"Verify actual VGM (Verified Gross Mass) weighbridge slip. Instruct the "
                        f"shipping line / freight forwarder to issue a corrected B/L matching "
                        f"{_fmt_weight(pl.gross_weight_kg)} (or align Invoice & Packing List if VGM is {_fmt_weight(bl.gross_weight_kg)})."
                    ),
                    action_owner="Freight Forwarder / Shipping Line",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

        if pl.total_packages != bl.total_packages:
            discrepancies.append(
                Discrepancy(
                    id="UCP-006B",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) — Package Count Conflict",
                    title="Total Package Count Mismatch (Packing List vs. B/L)",
                    explanation=(
                        f"Packing List {pl.packing_list_number} lists {pl.total_packages} packages, "
                        f"but Bill of Lading {bl.bl_number} lists {bl.total_packages} packages."
                    ),
                    source_docs=["Packing List", "Bill of Lading"],
                    expected_value=f"{pl.total_packages} packages",
                    found_value=f"{bl.total_packages} packages on B/L",
                    recommended_fix=(
                        "Reconcile physical crate/carton tally with the CHA and reissue either "
                        "the Packing List or Bill of Lading so package counts match exactly."
                    ),
                    action_owner="Freight Forwarder / Shipping Line",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    if inv and pl:
        if inv.gross_weight_kg != pl.gross_weight_kg or inv.net_weight_kg != pl.net_weight_kg:
            discrepancies.append(
                Discrepancy(
                    id="UCP-006C",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) — Invoice vs. Packing List Weight Conflict",
                    title="Weight Mismatch Between Commercial Invoice and Packing List",
                    explanation=(
                        f"Commercial Invoice weights (Gross {_fmt_weight(inv.gross_weight_kg)} / "
                        f"Net {_fmt_weight(inv.net_weight_kg)}) conflict with Packing List weights "
                        f"(Gross {_fmt_weight(pl.gross_weight_kg)} / Net {_fmt_weight(pl.net_weight_kg)})."
                    ),
                    source_docs=["Commercial Invoice", "Packing List"],
                    expected_value=f"Gross {_fmt_weight(pl.gross_weight_kg)} / Net {_fmt_weight(pl.net_weight_kg)}",
                    found_value=f"Gross {_fmt_weight(inv.gross_weight_kg)} / Net {_fmt_weight(inv.net_weight_kg)}",
                    recommended_fix="Harmonize Gross and Net weights identically across Invoice and Packing List.",
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    # Physical tare sanity check (Net Weight cannot exceed Gross Weight)
    tare_conflicts: list[str] = []
    if inv and inv.net_weight_kg > inv.gross_weight_kg:
        tare_conflicts.append(
            f"Invoice (Net {_fmt_weight(inv.net_weight_kg)} > Gross {_fmt_weight(inv.gross_weight_kg)})"
        )
    if pl and pl.net_weight_kg > pl.gross_weight_kg:
        tare_conflicts.append(
            f"Packing List (Net {_fmt_weight(pl.net_weight_kg)} > Gross {_fmt_weight(pl.gross_weight_kg)})"
        )
    if tare_conflicts:
        discrepancies.append(
            Discrepancy(
                id="UCP-006D",
                severity="HIGH",
                rule_ref="ISBP 821 Para. M5 / ICEGATE Weight Invariant",
                title="Impossible Weight: Net Weight Exceeds Gross Weight",
                explanation=(
                    f"Net weight cannot physically exceed gross weight: {'; '.join(tare_conflicts)}. "
                    f"This causes immediate customs Shipping Bill rejection."
                ),
                source_docs=["Commercial Invoice", "Packing List"],
                expected_value="Net Weight <= Gross Weight",
                found_value="; ".join(tare_conflicts),
                recommended_fix="Correct transposed Gross Weight and Net Weight fields before filing.",
                action_owner="Exporter Documentation Team",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # ------------------------------------------------------------------
    # Rule UCP-007: Port Routing, Incoterms 2020 & B/L Freight Terms
    # ------------------------------------------------------------------
    if lc and bl:
        if _normalize_port(lc.port_of_loading) != _normalize_port(bl.port_of_loading):
            discrepancies.append(
                Discrepancy(
                    id="UCP-007A",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 20(a)(iii) — Port of Loading Mismatch",
                    title="Port of Loading Does Not Match Letter of Credit",
                    explanation=(
                        f"LC Field 44E requires loading at '{lc.port_of_loading}', but "
                        f"Bill of Lading {bl.bl_number} states '{bl.port_of_loading}'."
                    ),
                    source_docs=["Letter of Credit", "Bill of Lading"],
                    expected_value=lc.port_of_loading,
                    found_value=bl.port_of_loading,
                    recommended_fix=(
                        "Verify port of loading and either amend B/L routing or request an LC "
                        "Field 44E amendment."
                    ),
                    action_owner="Freight Forwarder / Shipping Line",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

        if _normalize_port(lc.port_of_discharge) != _normalize_port(bl.port_of_discharge):
            discrepancies.append(
                Discrepancy(
                    id="UCP-007B",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 20(a)(iii) — Port of Discharge Mismatch",
                    title="Port of Discharge Does Not Match Letter of Credit",
                    explanation=(
                        f"LC Field 44F specifies discharge at '{lc.port_of_discharge}', but "
                        f"Bill of Lading {bl.bl_number} states '{bl.port_of_discharge}'."
                    ),
                    source_docs=["Letter of Credit", "Bill of Lading"],
                    expected_value=lc.port_of_discharge,
                    found_value=bl.port_of_discharge,
                    recommended_fix=(
                        "Correct the Port of Discharge on the B/L or obtain a SWIFT MT707 "
                        "amendment to Field 44F."
                    ),
                    action_owner="Freight Forwarder / Shipping Line",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    if lc and inv:
        lc_inco = _extract_incoterm_code(lc.incoterm)
        inv_inco = _extract_incoterm_code(inv.incoterm)
        lc_place = _extract_incoterm_place(lc.incoterm)
        inv_place = _extract_incoterm_place(inv.incoterm)
        if lc_inco != inv_inco or (lc_place and inv_place and lc_place != inv_place):
            discrepancies.append(
                Discrepancy(
                    id="UCP-007C",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) & Incoterms 2020 — Trade Term Mismatch",
                    title=f"Incoterm / Named Place Mismatch ({lc.incoterm} vs. {inv.incoterm})",
                    explanation=(
                        f"Letter of Credit specifies trade term '{lc.incoterm}', "
                        f"but Commercial Invoice {inv.invoice_number} states '{inv.incoterm}'."
                    ),
                    source_docs=["Letter of Credit", "Commercial Invoice"],
                    expected_value=lc.incoterm,
                    found_value=inv.incoterm,
                    recommended_fix=(
                        f"Reissue Commercial Invoice stating exact LC Incoterm '{lc.incoterm}'."
                    ),
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    if lc and bl:
        lc_inco = _extract_incoterm_code(lc.incoterm)
        freight_upper = bl.freight_terms.upper()
        if lc_inco in PREPAID_INCOTERMS and "COLLECT" in freight_upper:
            discrepancies.append(
                Discrepancy(
                    id="UCP-007D",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) & Incoterms 2020 — Freight Terms Conflict",
                    title=f"{lc_inco} Shipment Paired with 'FREIGHT COLLECT' Bill of Lading",
                    explanation=(
                        f"Under {lc_inco} ({lc.incoterm}), the seller pays main carriage to the "
                        f"destination port. A Bill of Lading marked '{bl.freight_terms}' contradicts "
                        f"the LC trade term and triggers immediate bank refusal."
                    ),
                    source_docs=["Letter of Credit", "Bill of Lading"],
                    expected_value="FREIGHT PREPAID",
                    found_value=bl.freight_terms,
                    recommended_fix=(
                        "Settle ocean freight with carrier and obtain a reissued B/L stamped "
                        "'FREIGHT PREPAID'."
                    ),
                    action_owner="Freight Forwarder / Shipping Line",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    if bl and not bl.clean_on_board:
        discrepancies.append(
            Discrepancy(
                id="UCP-007E",
                severity="CRITICAL",
                rule_ref="UCP 600 Art. 27 — Clean Transport Document",
                title="Claused / Unclean Bill of Lading (Not Clean On Board)",
                explanation=(
                    f"Bill of Lading {bl.bl_number} is not marked Clean On Board or carries a "
                    f"defective-condition clause. Under UCP 600 Art. 27, banks only accept clean "
                    f"transport documents unless the LC explicitly authorizes a clause."
                ),
                source_docs=["Bill of Lading", "Letter of Credit"],
                expected_value="Clean On Board Ocean Bill of Lading (no defective-packaging clauses)",
                found_value="clean_on_board = False (claused / unclean B/L)",
                recommended_fix=(
                    "Resolve cargo/packaging exception with carrier to obtain a Clean On Board B/L "
                    "or secure an explicit applicant waiver via the issuing bank."
                ),
                action_owner="Freight Forwarder / Shipping Line",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # ------------------------------------------------------------------
    # Rule IND-001: Indian Customs (ICEGATE / DGFT) 8-Digit ITC-HS Check
    # ------------------------------------------------------------------
    hs_map: dict[str, str] = {}
    if lc and lc.hs_code:
        hs_map["Letter of Credit"] = lc.hs_code
    if inv and inv.hs_code:
        hs_map["Commercial Invoice"] = inv.hs_code
    if pl and pl.hs_code:
        hs_map["Packing List"] = pl.hs_code

    normalized_hs = {doc: _normalize_hs(code) for doc, code in hs_map.items()}
    invalid_hs_docs = [
        f"{doc} ({hs_map[doc]})" for doc, digits in normalized_hs.items() if len(digits) != 8
    ]
    if invalid_hs_docs:
        discrepancies.append(
            Discrepancy(
                id="IND-001A",
                severity="MEDIUM",
                rule_ref="Indian Customs (ICEGATE) — Mandatory 8-Digit ITC-HS Format",
                title="Non-Standard ITC-HS Code Length (Must Be 8 Digits)",
                explanation=(
                    f"ICEGATE Shipping Bill filing requires an exact 8-digit ITC-HS code. "
                    f"Invalid code length found in: {', '.join(invalid_hs_docs)}."
                ),
                source_docs=list(hs_map.keys()),
                expected_value="8-digit ITC-HS code (e.g. 8483.10.99)",
                found_value=", ".join(invalid_hs_docs),
                recommended_fix=(
                    "Confirm the exact 8-digit ITC-HS tariff heading with your CHA and update all "
                    "export documents before Shipping Bill generation."
                ),
                action_owner="Customs House Agent (CHA)",
                estimated_cost_impact_usd=Decimal("0.00"),
            )
        )

    unique_hs_digits = set(normalized_hs.values())
    if len(unique_hs_digits) > 1:
        expected_hs = lc.hs_code if lc else next(iter(hs_map.values()))
        expected_digits = _normalize_hs(expected_hs)
        mismatched_docs = [
            doc for doc, digits in normalized_hs.items() if digits != expected_digits
        ]
        target_label = ", ".join(mismatched_docs) if mismatched_docs else "mismatched export documents"
        found_summary = "; ".join(f"{doc}: {code}" for doc, code in hs_map.items())
        discrepancies.append(
            Discrepancy(
                id="IND-001",
                severity="HIGH",
                rule_ref="Indian Customs (ICEGATE / DGFT) & UCP 600 Art. 14(d) — ITC-HS Conflict",
                title="8-Digit ITC-HS Tariff Code Mismatch Across Export Documents",
                explanation=(
                    f"Conflicting 8-digit ITC-HS classifications detected ({found_summary}). "
                    f"An HS mismatch across LC, Commercial Invoice, and Packing List causes "
                    f"ICEGATE Shipping Bill scrutiny holds, RoDTEP scroll suspension, and "
                    f"UCP 600 Art. 14(d) documentary inconsistency."
                ),
                source_docs=list(hs_map.keys()),
                expected_value=f"Consistent ITC-HS {expected_hs} across LC, Invoice & Packing List",
                found_value=found_summary,
                recommended_fix=(
                    f"Correct ITC-HS code on {target_label} to {expected_hs} (after confirming "
                    f"correct tariff heading with CHA) so LC, Invoice, Packing List, and Shipping "
                    f"Bill align identically."
                ),
                action_owner="Customs House Agent (CHA)",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # ------------------------------------------------------------------
    # Rule IND-002: Indian Customs DGFT RoDTEP Declaration Check
    # ------------------------------------------------------------------
    rodtep_at_risk_usd = Decimal("0.00")
    rodtep_non_usd_note = ""
    if inv and not inv.rodtep_declaration_present:
        rodtep_in_inv_ccy = (
            inv.total_amount * INDICATIVE_RODTEP_RATE_PCT / Decimal("100")
        ).quantize(Decimal("0.01"))
        if inv.currency.upper() == "USD":
            rodtep_at_risk_usd = rodtep_in_inv_ccy
        else:
            rodtep_non_usd_note = (
                f" Plus ~{_fmt_money(rodtep_in_inv_ccy, inv.currency)} indicative RoDTEP remission "
                f"in invoice currency (excluded from USD fee sum)."
            )
        discrepancies.append(
            Discrepancy(
                id="IND-002",
                severity="HIGH",
                rule_ref="DGFT Foreign Trade Policy 2023 / ICEGATE — Mandatory RoDTEP Claim",
                title="Missing Mandatory RoDTEP Declaration on Commercial Invoice",
                explanation=(
                    f"Commercial Invoice {inv.invoice_number} omits the mandatory DGFT RoDTEP "
                    f"intent declaration. Without an explicit 'YES' claim declaration at Shipping "
                    f"Bill filing on ICEGATE, the exporter permanently forfeits RoDTEP duty "
                    f"remission (indicative ~{INDICATIVE_RODTEP_RATE_PCT}% = "
                    f"~{_fmt_money(rodtep_in_inv_ccy, inv.currency)} on this shipment)."
                ),
                source_docs=["Commercial Invoice", "Letter of Credit"],
                expected_value='Declaration present: "We intend to claim benefit under the RoDTEP scheme as applicable."',
                found_value="RoDTEP declaration absent on Commercial Invoice",
                recommended_fix=(
                    'Add the verbatim DGFT declaration ("We intend to claim benefit under the '
                    'RoDTEP scheme as applicable") to the Commercial Invoice footer and instruct '
                    "the CHA to select 'RODTEP = Y' in the ICEGATE Shipping Bill."
                ),
                action_owner="Customs House Agent (CHA)",
                estimated_cost_impact_usd=rodtep_at_risk_usd,
            )
        )

    # ------------------------------------------------------------------
    # Rule UCP-008: Invoice LC Reference Consistency (Field 47A / Art. 14(d))
    # ------------------------------------------------------------------
    if lc and inv and (inv.lc_number_ref or "").strip():
        if _normalize_ref_token(inv.lc_number_ref) != _normalize_ref_token(lc.lc_number):
            discrepancies.append(
                Discrepancy(
                    id="UCP-008",
                    severity="HIGH",
                    rule_ref="UCP 600 Art. 14(d) & Field 47A — Invoice LC Reference Mismatch",
                    title="Commercial Invoice Quotes Wrong Letter of Credit Number",
                    explanation=(
                        f"Commercial Invoice {inv.invoice_number} references LC '{inv.lc_number_ref}', "
                        f"which conflicts with LC Field 20 number '{lc.lc_number}'. Banks reject "
                        f"documents quoting an incorrect credit reference."
                    ),
                    source_docs=["Letter of Credit", "Commercial Invoice"],
                    expected_value=lc.lc_number,
                    found_value=inv.lc_number_ref,
                    recommended_fix=(
                        f"Update Commercial Invoice {inv.invoice_number} to quote exact LC No. "
                        f"'{lc.lc_number}' before bank submission."
                    ),
                    action_owner="Exporter Documentation Team",
                    estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
                )
            )

    # ------------------------------------------------------------------
    # Rule IND-003: DGFT SCOMET Dual-Use & Restricted Goods Compliance Screen
    # ------------------------------------------------------------------
    scomet_hits: list[str] = []
    scomet_docs: list[str] = []
    for doc_lbl, desc_txt, hs_txt in [
        ("Letter of Credit", lc.goods_description if lc else "", lc.hs_code if lc else ""),
        ("Commercial Invoice", inv.goods_description if inv else "", inv.hs_code if inv else ""),
        ("Packing List", pl.goods_description if pl else "", pl.hs_code if pl else ""),
        ("Bill of Lading", bl.goods_description if bl else "", ""),
    ]:
        doc_matched = False
        digits = _normalize_hs(hs_txt)
        if digits.startswith("93"):
            scomet_hits.append(f"{doc_lbl} HS Chapter 93 ({hs_txt})")
            doc_matched = True
        sanitized_desc = SCOMET_NEGATION_PATTERN.sub(" ", desc_txt or "")
        match = SCOMET_CONTROL_PATTERN.search(sanitized_desc)
        if match:
            scomet_hits.append(f"{doc_lbl} keyword '{match.group(0)}'")
            doc_matched = True
        if doc_matched and doc_lbl not in scomet_docs:
            scomet_docs.append(doc_lbl)

    if scomet_hits:
        discrepancies.append(
            Discrepancy(
                id="IND-003",
                severity="CRITICAL",
                rule_ref="DGFT SCOMET Export Control List (FTDR Act 1992)",
                title="Potential SCOMET / Dual-Use Export Control Authorization Required",
                explanation=(
                    f"Deterministic export-control screening detected restricted/dual-use indicators "
                    f"({'; '.join(scomet_hits)}). Exporting SCOMET-listed items without a prior DGFT "
                    f"authorization causes immediate customs seizure and FTDR Act penalties."
                ),
                source_docs=scomet_docs,
                expected_value="Verified non-SCOMET classification or active DGFT SCOMET Export License",
                found_value="; ".join(scomet_hits),
                recommended_fix=(
                    "Halt Shipping Bill filing and verify exact SCOMET category & EUC (End-User Certificate) "
                    "requirements with your licensed CHA and DGFT before port gate-in."
                ),
                action_owner="Customs House Agent (CHA)",
                estimated_cost_impact_usd=BANK_DISCREPANCY_FEE_PER_ISSUE_USD,
            )
        )

    # ------------------------------------------------------------------
    # Sort discrepancies, compute verdict, risk score & exposure
    # ------------------------------------------------------------------
    discrepancies.sort(key=lambda d: (SEVERITY_ORDER[d.severity], d.id))

    breakdown = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0}
    raw_risk = 0
    for d in discrepancies:
        breakdown[d.severity] += 1
        raw_risk += SEVERITY_RISK_WEIGHT[d.severity]

    risk_score = min(100, raw_risk)

    if breakdown["CRITICAL"] > 0 or breakdown["HIGH"] >= 3:
        status: AuditStatus = "REJECT_RISK"
        estimated_delay_risk = (
            "HIGH REJECTION RISK (7–14 business days payment delay + port demurrage & "
            "SWIFT MT707 amendment charges)"
        )
    elif breakdown["HIGH"] > 0 or breakdown["MEDIUM"] > 0:
        status = "WARNING"
        estimated_delay_risk = (
            "MODERATE SCRUTINY RISK (2–5 business days bank query / ICEGATE customs hold "
            "unless corrected prior to dispatch)"
        )
    else:
        status = "CLEAR"
        estimated_delay_risk = "LOW RISK — Ready for clean UCP 600 bank presentation & ICEGATE filing"

    bank_fee_issues = sum(
        1 for d in discrepancies if d.id != "IND-002" and d.estimated_cost_impact_usd > 0
    )
    # Issuing/negotiating banks typically charge a flat discrepancy fee (~$125-$150 per presentation),
    # scaling if separate B/L switch + MT707 amendment fees apply.
    bank_fee_usd = (
        Decimal("150.00") + Decimal("75.00") * max(0, bank_fee_issues - 1)
        if bank_fee_issues > 0
        else Decimal("0.00")
    )
    invoice_value = inv.total_amount if inv else (lc.max_amount if lc else Decimal("0.00"))
    currency = inv.currency if inv else (lc.currency if lc else "USD")

    exposure = FinancialExposure(
        currency=currency,
        invoice_value=invoice_value,
        estimated_bank_discrepancy_fee_usd=bank_fee_usd,
        estimated_rodtep_at_risk_usd=rodtep_at_risk_usd,
        total_direct_exposure_usd=(bank_fee_usd + rodtep_at_risk_usd).quantize(Decimal("0.01")),
        notes=(
            "Indicative direct cost estimate: USD 150 base bank discrepancy/amendment fee + "
            "USD 75 per additional B/L or document switch, plus ~1.0% indicative Ch. 84 RoDTEP remission."
            + rodtep_non_usd_note
            if discrepancies
            else "Zero direct discrepancy fees or RoDTEP forfeiture detected."
        ),
    )

    email_draft = _build_amendment_email(bundle, discrepancies, presentation_deadline, exposure)
    rule_evaluations, rules_checked, rules_passed = _build_rule_evaluations(
        bundle, discrepancies, presentation_deadline, audit_date
    )

    return AuditReport(
        status=status,
        risk_score=risk_score,
        discrepancy_count=len(discrepancies),
        severity_breakdown=breakdown,
        estimated_delay_risk=estimated_delay_risk,
        presentation_deadline=presentation_deadline,
        financial_exposure=exposure,
        extraction_mode=extraction_mode,
        model_used=model_used,
        extracted_bundle=bundle,
        discrepancies=discrepancies,
        amendment_email_draft=email_draft,
        processing_ms=processing_ms,
        rules_checked=rules_checked,
        rules_passed=rules_passed,
        rule_evaluations=rule_evaluations,
    )
