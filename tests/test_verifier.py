"""Deterministic UCP 600 / ISBP 821 / Indian Customs verification and API tests for ClearPort AI."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from types import SimpleNamespace

from backend.config import (
    GeminiTransientError,
    call_gemini_interaction_with_retry,
    sanitize_for_log,
)
from backend.extractor import (
    NON_TRADE_PDF_MESSAGE,
    NonTradeDocumentError,
    ValidationUploadError,
    get_sample_clean_bundle,
    get_sample_trapped_bundle,
    sanitize_filename,
    validate_pdf_uploads,
)
from backend.main import SAMPLE_PDF_FILES, app
from backend.report_pdf import generate_audit_report_pdf
from backend.schemas import GroundingSource, RouteIntelRequest, TradeAdvisoryRequest
from backend.trade_intel import (
    _extract_grounding_metadata,
    build_deterministic_incoterm_matrix,
    build_deterministic_insurance_baseline,
    compute_demurrage_breakdown,
)
from backend.verifier import verify_bundle

SAMPLE_DIR = Path(__file__).resolve().parent.parent / "sample_data"


# ---------------------------------------------------------------------------
# 1. Core Clean & Trapped Pune Sample Bundle Tests
# ---------------------------------------------------------------------------


def test_clean_compliant_bundle_passes_with_zero_discrepancies() -> None:
    bundle = get_sample_clean_bundle()
    report = verify_bundle(bundle, audit_date=date(2026, 12, 18))

    assert report.status == "CLEAR"
    assert report.discrepancy_count == 0
    assert report.risk_score == 0
    assert report.discrepancies == []
    assert report.financial_exposure.total_direct_exposure_usd == Decimal("0.00")
    assert report.presentation_deadline == date(2026, 12, 30)
    assert "READY FOR BANK PRESENTATION" in report.amendment_email_draft


def test_trapped_pune_bundle_catches_all_four_planted_traps() -> None:
    bundle = get_sample_trapped_bundle()
    report = verify_bundle(bundle, audit_date=date(2026, 12, 18))

    assert report.status == "REJECT_RISK"
    assert report.risk_score >= 85

    ids = {d.id for d in report.discrepancies}
    # Trap 1: Late shipment (2026-12-12 > 2026-12-10)
    assert "UCP-001" in ids
    # Trap 2: Gross weight mismatch (4820.00 kg vs 4680.00 kg = 140 kg delta)
    assert "UCP-006A" in ids
    # Trap 3: Goods description omits "Grade EN24, Heat Treated"
    assert "UCP-005" in ids
    # Trap 4a & 4b: ITC-HS mismatch (8483.10.91 vs 8483.10.99) + Missing RoDTEP declaration
    assert "IND-001" in ids
    assert "IND-002" in ids

    by_id = {d.id: d for d in report.discrepancies}
    assert by_id["UCP-001"].severity == "CRITICAL"
    assert "2" in by_id["UCP-001"].title
    assert by_id["UCP-005"].severity == "CRITICAL"
    assert "Grade EN24" in by_id["UCP-005"].explanation
    assert "Heat Treated" in by_id["UCP-005"].explanation
    assert by_id["UCP-006A"].severity == "HIGH"
    assert "140.00 kg" in by_id["UCP-006A"].title
    assert by_id["IND-001"].severity == "HIGH"
    assert by_id["IND-002"].severity == "HIGH"

    # Indicative RoDTEP exposure = 1.0% of USD 142,500.00 = USD 1,425.00
    assert report.financial_exposure.estimated_rodtep_at_risk_usd == Decimal("1425.00")
    assert report.financial_exposure.total_direct_exposure_usd > Decimal("1425.00")
    assert "URGENT PRE-PRESENTATION HOLD" in report.amendment_email_draft
    assert "DB-DE-LC-2026-88412" in report.amendment_email_draft


# ---------------------------------------------------------------------------
# 2. Boundary & Invariant Tests (Decimal Math, Dates, Physics, Freight)
# ---------------------------------------------------------------------------


def test_overdrawing_tolerance_exact_decimal_boundary() -> None:
    clean = get_sample_clean_bundle()
    assert clean.letter_of_credit is not None
    assert clean.commercial_invoice is not None

    # Max allowed = 142,500 * 1.05 = 149,625.00 -> exact boundary MUST pass
    at_limit = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"total_amount": Decimal("149625.00")}
            )
        }
    )
    assert verify_bundle(at_limit).status == "CLEAR"

    # Over by 1 cent ($149,625.01) MUST trigger CRITICAL UCP-004B
    over_by_cent = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"total_amount": Decimal("149625.01")}
            )
        }
    )
    report = verify_bundle(over_by_cent)
    assert report.status == "REJECT_RISK"
    assert any(d.id == "UCP-004B" and d.severity == "CRITICAL" for d in report.discrepancies)


def test_currency_mismatch_triggers_critical() -> None:
    clean = get_sample_clean_bundle()
    assert clean.commercial_invoice is not None
    euro_inv = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(update={"currency": "EUR"})
        }
    )
    report = verify_bundle(euro_inv)
    assert report.status == "REJECT_RISK"
    assert any(d.id == "UCP-004A" and d.severity == "CRITICAL" for d in report.discrepancies)


def test_lc_expiry_and_stale_presentation_detection() -> None:
    clean = get_sample_clean_bundle()
    assert clean.commercial_invoice is not None
    expired = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"invoice_date": date(2027, 1, 2)}
            )
        }
    )
    report = verify_bundle(expired)
    assert any(d.id == "UCP-002" and d.severity == "CRITICAL" for d in report.discrepancies)

    # Stale presentation: shipped 2026-12-09 + 21 days = 2026-12-30; audit on 2026-12-31 is overdue
    stale_report = verify_bundle(clean, audit_date=date(2026, 12, 31))
    assert any(d.id == "UCP-003" and d.severity == "CRITICAL" for d in stale_report.discrepancies)


def test_cif_with_freight_collect_and_port_mismatch_flagged() -> None:
    clean = get_sample_clean_bundle()
    assert clean.bill_of_lading is not None
    bad_bl = clean.model_copy(
        update={
            "bill_of_lading": clean.bill_of_lading.model_copy(
                update={
                    "freight_terms": "FREIGHT COLLECT",
                    "port_of_discharge": "Hamburg (DEHAM), Germany",
                    "total_packages": 28,
                }
            )
        }
    )
    report = verify_bundle(bad_bl)
    ids = {d.id for d in report.discrepancies}
    assert "UCP-007D" in ids
    assert "UCP-007B" in ids
    assert "UCP-006B" in ids


def test_net_weight_greater_than_gross_weight_flagged() -> None:
    clean = get_sample_clean_bundle()
    assert clean.commercial_invoice is not None
    assert clean.packing_list is not None
    bad_wt = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"net_weight_kg": Decimal("4900.00"), "gross_weight_kg": Decimal("4820.00")}
            ),
            "packing_list": clean.packing_list.model_copy(
                update={"net_weight_kg": Decimal("4900.00"), "gross_weight_kg": Decimal("4820.00")}
            ),
        }
    )
    report = verify_bundle(bad_wt)
    assert any(d.id == "UCP-006D" for d in report.discrepancies)


def test_missing_documents_never_silently_clear() -> None:
    clean = get_sample_clean_bundle()
    incomplete = clean.model_copy(update={"bill_of_lading": None})
    report = verify_bundle(incomplete)
    assert report.status != "CLEAR"
    assert any(d.id == "DOC-001" for d in report.discrepancies)


def test_port_alias_normalization_treats_jnpt_and_nhava_sheva_as_equivalent() -> None:
    clean = get_sample_clean_bundle()
    assert clean.bill_of_lading is not None
    alias_bl = clean.model_copy(
        update={
            "bill_of_lading": clean.bill_of_lading.model_copy(
                update={"port_of_loading": "JNPT Mumbai (INNSA)"}
            )
        }
    )
    assert verify_bundle(alias_bl).status == "CLEAR"


# ---------------------------------------------------------------------------
# 3. Upload Validation & FastAPI Endpoint Integration Tests
# ---------------------------------------------------------------------------


def test_upload_validation_rejects_non_pdf_and_too_many_files() -> None:
    with pytest.raises(ValidationUploadError, match="not a valid PDF"):
        validate_pdf_uploads([("fake.pdf", b"not a pdf payload")])

    valid_pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF"
    with pytest.raises(ValidationUploadError, match="Maximum 6"):
        validate_pdf_uploads([(f"doc{i}.pdf", valid_pdf) for i in range(7)])


def test_generated_sample_pdfs_exist_and_have_valid_pdf_headers() -> None:
    for filename in SAMPLE_PDF_FILES:
        path = SAMPLE_DIR / filename
        assert path.exists(), f"Missing generated PDF: {path}"
        content = path.read_bytes()
        assert content.startswith(b"%PDF-"), f"Invalid PDF header in {filename}"
        assert len(content) > 1500, f"Unexpectedly tiny PDF: {filename}"


def test_fastapi_health_and_sample_packet_endpoints(monkeypatch: pytest.MonkeyPatch) -> None:
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    health_data = health.json()
    assert health_data["status"] == "ok"
    assert health_data["service"] == "clearport-ai"
    assert health_data["max_pdf_size_mb"] == 10
    assert health_data["max_files_per_audit"] == 6
    assert isinstance(health_data["fallback_models"], list)

    trapped = client.get("/api/sample-packet")
    assert trapped.status_code == 200
    body = trapped.json()
    assert body["packet_metadata"]["scenario"] == "trapped"
    report = body["audit_report"]
    assert report["status"] == "REJECT_RISK"
    assert report["discrepancy_count"] == 5
    caught_ids = {d["id"] for d in report["discrepancies"]}
    assert {"UCP-001", "UCP-005", "UCP-006A", "IND-001", "IND-002"}.issubset(caught_ids)

    clean = client.get("/api/sample-packet?scenario=clean")
    assert clean.status_code == 200
    assert clean.json()["audit_report"]["status"] == "CLEAR"
    assert clean.json()["audit_report"]["discrepancy_count"] == 0

    # Reject non-PDF upload cleanly with HTTP 400
    bad_upload = client.post(
        "/api/audit",
        files=[("files", ("bad.txt", b"hello world", "text/plain"))],
    )
    assert bad_upload.status_code == 400

    # live_gemini=true without GEMINI_API_KEY must return HTTP 503 cleanly (not 500)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    live_unconfigured = client.get("/api/sample-packet?live_gemini=true")
    assert live_unconfigured.status_code == 503

    # Maritime hero & editorial asset endpoints must serve 200 OK with caching and reject unused/unknown names
    for asset_name in ("port-terminal.jpg", "cargo-vessel.jpg"):
        hero_asset = client.get(f"/assets/{asset_name}")
        assert hero_asset.status_code == 200
        assert hero_asset.headers["content-type"].startswith("image/jpeg")
        assert "max-age=86400" in hero_asset.headers.get("cache-control", "")
        assert len(hero_asset.content) < 300_000, f"Expected optimized image <300KB for {asset_name}"
    assert client.get("/assets/port-control.jpg").status_code == 404
    assert client.get("/assets/unknown.png").status_code == 404

    # Modular frontend CSS/JS and multi-view SPA routes must return 200 OK
    assert client.get("/styles.css").status_code == 200
    assert client.get("/app.js").status_code == 200
    for route in (
        "/",
        "/tracker",
        "/workbench",
        "/ports",
        "/savings",
        "/workspace",
        "/trade-intel",
        "/developers",
        "/documents",
        "/rules",
        "/api-console",
    ):
        resp = client.get(route)
        assert resp.status_code == 200
        assert "ClearPort" in resp.text

    # Single-source-of-truth rule catalog and sample packet SHA-256 digests
    rules_resp = client.get("/api/rules")
    assert rules_resp.status_code == 200
    assert rules_resp.headers.get("x-content-type-options") == "nosniff"
    assert rules_resp.headers.get("x-frame-options") == "SAMEORIGIN"
    rules_data = rules_resp.json()
    assert rules_data["count"] == 22
    rule_ids = {r["id"] for r in rules_data["rules"]}
    assert {
        "UCP-001",
        "UCP-004B",
        "UCP-005",
        "UCP-006A",
        "UCP-007E",
        "UCP-008",
        "IND-001",
        "IND-002",
        "IND-003",
    }.issubset(rule_ids)
    assert all(1 <= int(r["lifecycle_stage"]) <= 7 for r in rules_data["rules"])

    digests = body["packet_metadata"]["document_digests"]
    assert len(digests) == 4
    assert all(len(d["sha256"]) == 64 and d["size_bytes"] > 1000 for d in digests)
    assert report["rules_checked"] >= 20
    assert report["rules_passed"] == report["rules_checked"] - report["discrepancy_count"]
    assert len(report["rule_evaluations"]) == 22

    # Live deterministic verify-bundle endpoint (cent-level boundary test, 0 LLM calls)
    clean_bundle = get_sample_clean_bundle()
    assert clean_bundle.commercial_invoice is not None
    edge_bundle = clean_bundle.model_copy(
        update={
            "commercial_invoice": clean_bundle.commercial_invoice.model_copy(
                update={"total_amount": Decimal("149625.01")}
            )
        }
    )
    edge_resp = client.post(
        "/api/verify-bundle?audit_date=2026-12-18",
        json=edge_bundle.model_dump(mode="json"),
    )
    assert edge_resp.status_code == 200
    edge_data = edge_resp.json()
    assert edge_data["status"] == "REJECT_RISK"
    assert any(d["id"] == "UCP-004B" for d in edge_data["discrepancies"])

    # Overflow amount (1e30) must fail validation cleanly with HTTP 422, not HTTP 500
    overflow_bundle = clean_bundle.model_copy(
        update={
            "commercial_invoice": clean_bundle.commercial_invoice.model_copy(
                update={"total_amount": Decimal("1000000000000")}
            )
        }
    )
    overflow_payload = overflow_bundle.model_dump(mode="json")
    overflow_payload["commercial_invoice"]["total_amount"] = "1e30"
    assert client.post("/api/verify-bundle", json=overflow_payload).status_code == 422


def test_rule_evaluation_skips_mutually_exclusive_and_single_doc_rules() -> None:
    clean = get_sample_clean_bundle()
    assert clean.commercial_invoice is not None

    # Currency mismatch triggers UCP-004A and must SKIP UCP-004B (never false-PASS)
    eur_inv = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"currency": "EUR", "total_amount": Decimal("999999.00")}
            )
        }
    )
    eur_evals = {e.id: e.status for e in verify_bundle(eur_inv, audit_date=date(2026, 12, 18)).rule_evaluations}
    assert eur_evals["UCP-004A"] == "FAIL"
    assert eur_evals["UCP-004B"] == "SKIPPED"

    # Overdue presentation triggers UCP-003 and must SKIP UCP-003W
    overdue_evals = {e.id: e.status for e in verify_bundle(clean, audit_date=date(2027, 1, 5)).rule_evaluations}
    assert overdue_evals["UCP-003"] == "FAIL"
    assert overdue_evals["UCP-003W"] == "SKIPPED"

    # Single-doc bundle must SKIP IND-001 cross-doc HS parity (only 1 HS code)
    lc_only = clean.model_copy(update={"commercial_invoice": None, "packing_list": None, "bill_of_lading": None})
    single_evals = {e.id: e.status for e in verify_bundle(lc_only).rule_evaluations}
    assert single_evals["IND-001A"] == "PASS"
    assert single_evals["IND-001"] == "SKIPPED"

    # Hyphenated alloy code "EN-24" must match "EN24" without silent drop
    assert clean.letter_of_credit is not None
    hyphen_lc = clean.model_copy(
        update={
            "letter_of_credit": clean.letter_of_credit.model_copy(
                update={"goods_description": "Drive Shafts — Grade EN-24"}
            ),
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"goods_description": "Drive Shafts Grade EN24"}
            ),
        }
    )
    assert verify_bundle(hyphen_lc, audit_date=date(2026, 12, 18)).status == "CLEAR"


def test_claused_bill_of_lading_and_tight_presentation_window_and_named_place() -> None:
    clean = get_sample_clean_bundle()
    assert clean.bill_of_lading is not None
    assert clean.commercial_invoice is not None

    # UCP 600 Art. 27: unclean/claused B/L must trigger CRITICAL UCP-007E
    claused = clean.model_copy(
        update={"bill_of_lading": clean.bill_of_lading.model_copy(update={"clean_on_board": False})}
    )
    claused_report = verify_bundle(claused, audit_date=date(2026, 12, 18))
    assert claused_report.status == "REJECT_RISK"
    assert any(d.id == "UCP-007E" and d.severity == "CRITICAL" for d in claused_report.discrepancies)

    # Tight presentation window (2 days remaining before 2026-12-30 cutoff) triggers MEDIUM UCP-003W
    tight_report = verify_bundle(clean, audit_date=date(2026, 12, 28))
    assert any(d.id == "UCP-003W" and d.severity == "MEDIUM" for d in tight_report.discrepancies)

    # Incoterm named-place mismatch ("CIF Rotterdam" vs "CIF Hamburg") triggers HIGH UCP-007C
    wrong_place = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"incoterm": "CIF Hamburg"}
            )
        }
    )
    place_report = verify_bundle(wrong_place, audit_date=date(2026, 12, 18))
    assert any(d.id == "UCP-007C" and d.severity == "HIGH" for d in place_report.discrepancies)

    # Punctuation-tolerant goods description ("Grade EN24 Heat Treated" without comma) should NOT false-positive
    no_comma = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"goods_description": "CNC Machined Alloy Steel Drive Shafts Grade EN24 Heat Treated"}
            )
        }
    )
    assert verify_bundle(no_comma, audit_date=date(2026, 12, 18)).status == "CLEAR"


def test_windows_path_filename_sanitization() -> None:
    assert sanitize_filename(r"C:\Users\Exporter\Docs\01 LC (final).pdf") == "01_LC__final_.pdf"
    assert sanitize_filename("../../etc/passwd") == "passwd"


# ---------------------------------------------------------------------------
# 4. New Production Features: Closed-Loop Re-Audit, PDF Export, 422 Guard, Trade Intel
# ---------------------------------------------------------------------------


def test_reaudit_endpoint_flips_trapped_packet_to_clear_after_inline_fixes() -> None:
    client = TestClient(app)

    # First confirm trapped bundle stays REJECT_RISK via /api/reaudit
    trapped = get_sample_trapped_bundle()
    before_resp = client.post(
        "/api/reaudit",
        json={"extracted_bundle": trapped.model_dump(mode="json"), "audit_date": "2026-12-18"},
    )
    assert before_resp.status_code == 200
    before = before_resp.json()
    assert before["status"] == "REJECT_RISK"
    assert before["discrepancy_count"] == 5
    assert before["extraction_mode"] == "reaudit_inline"

    # Now fix all 4 planted traps inline and re-verify -> must flip to CLEAR (0 discrepancies, $0 exposure)
    assert trapped.letter_of_credit is not None
    assert trapped.commercial_invoice is not None
    assert trapped.packing_list is not None
    assert trapped.bill_of_lading is not None
    fixed = trapped.model_copy(
        update={
            "bill_of_lading": trapped.bill_of_lading.model_copy(
                update={
                    "shipped_on_board_date": date(2026, 12, 9),
                    "gross_weight_kg": Decimal("4820.00"),
                }
            ),
            "commercial_invoice": trapped.commercial_invoice.model_copy(
                update={
                    "goods_description": trapped.letter_of_credit.goods_description,
                    "hs_code": trapped.letter_of_credit.hs_code,
                    "rodtep_declaration_present": True,
                }
            ),
        }
    )
    after_resp = client.post(
        "/api/reaudit",
        json={"extracted_bundle": fixed.model_dump(mode="json"), "audit_date": "2026-12-18"},
    )
    assert after_resp.status_code == 200
    after = after_resp.json()
    assert after["status"] == "CLEAR"
    assert after["discrepancy_count"] == 0
    assert after["risk_score"] == 0
    assert after["financial_exposure"]["total_direct_exposure_usd"] == 0.0


def test_audit_report_pdf_endpoint_returns_valid_pdf_bytes() -> None:
    client = TestClient(app)
    sample = client.get("/api/sample-packet").json()["audit_report"]

    pdf_resp = client.post("/api/audit/report-pdf", json=sample)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert "ClearPort-PreAudit-DB-DE-LC-2026-88412.pdf" in pdf_resp.headers["content-disposition"]
    assert pdf_resp.content.startswith(b"%PDF-")
    assert len(pdf_resp.content) > 2500

    # Clean CLEAR report also renders valid PDF cleanly
    clean_sample = client.get("/api/sample-packet?scenario=clean").json()["audit_report"]
    clean_pdf = client.post("/api/audit/report-pdf", json=clean_sample)
    assert clean_pdf.status_code == 200
    assert clean_pdf.content.startswith(b"%PDF-")


def test_non_trade_pdf_upload_returns_friendly_422(monkeypatch: pytest.MonkeyPatch) -> None:
    """Uploading a random resume/blank PDF must exercise extractor.py's real guard -> HTTP 422."""
    import backend.extractor as ext_mod

    monkeypatch.setenv("GEMINI_API_KEY", "test-key-for-unit-test")

    def _fake_non_trade_interaction(**_kwargs: object) -> tuple[object, str, bool]:
        payload = '{"is_trade_document_bundle": false, "non_trade_reason": "Resume / CV document"}'
        return SimpleNamespace(status="completed", output_text=payload), "gemini-4-helium", False

    monkeypatch.setattr(ext_mod, "call_gemini_interaction_with_retry", _fake_non_trade_interaction)
    client = TestClient(app)
    minimal_pdf = b"%PDF-1.4\n1 0 obj<< /Type /Catalog >>endobj\n%%EOF"
    resp = client.post(
        "/api/audit",
        files=[("files", ("random_resume.pdf", minimal_pdf, "application/pdf"))],
    )
    assert resp.status_code == 422
    assert resp.json()["detail"] == NON_TRADE_PDF_MESSAGE


def test_deterministic_demurrage_incoterm_insurance_and_log_sanitization() -> None:
    # Deterministic demurrage math (Decimal precision + large upper-bound safety)
    req = RouteIntelRequest(
        container_value_inr=Decimal("10000000"),
        delay_days=7,
        daily_demurrage_inr=Decimal("20000"),
        daily_detention_inr=Decimal("10000"),
        lc_penalty_pct_per_week=Decimal("0.50"),
    )
    dem = compute_demurrage_breakdown(req)
    assert dem.demurrage_total_inr == Decimal("140000.00")
    assert dem.detention_total_inr == Decimal("70000.00")
    assert dem.lc_delay_penalty_inr == Decimal("50000.00")
    assert dem.total_delay_cost_inr == Decimal("260000.00")
    assert dem.total_delay_cost_usd_est > Decimal("0")

    max_req = RouteIntelRequest(
        container_value_inr=Decimal("950000000000"),
        delay_days=180,
        daily_demurrage_inr=Decimal("1000000000"),
        daily_detention_inr=Decimal("1000000000"),
        lc_penalty_pct_per_week=Decimal("25"),
    )
    assert compute_demurrage_breakdown(max_req).total_delay_cost_inr > Decimal("0")

    # Deterministic Incoterms 2020 + UCP 600 Art. 28 110% marine cover (incl. huge values & word boundaries)
    cif_matrix = build_deterministic_incoterm_matrix("CIF")
    assert "FREIGHT PREPAID" in cif_matrix.freight_obligation
    adv_req = TradeAdvisoryRequest(
        cargo_type="CNC Machined Alloy Steel Drive Shafts",
        origin_port="INNSA — JNPT Mumbai",
        destination_port="NLRTM — Rotterdam",
        shipment_value_usd=Decimal("142500.00"),
        incoterm="CIF",
        hs_code="8483.10.99",
    )
    clause, min_cover, war_srcc = build_deterministic_insurance_baseline(adv_req)
    assert clause == "ICC-A (All Risks)"
    assert min_cover == Decimal("156750.00")
    assert war_srcc is True

    # East Asian corridor must NOT false-positive on "usa" in Busan, "med" in Ahmedabad, or "uk" in Fukuoka
    asia_req = TradeAdvisoryRequest(
        cargo_type="CNC Machined Alloy Steel Drive Shafts",
        origin_port="Ahmedabad ICD, India",
        destination_port="Busan / Fukuoka, East Asia",
        shipment_value_usd=Decimal("950000000000"),
        incoterm="FOB",
        hs_code="8483.10.99",
    )
    _, asia_cover, asia_war = build_deterministic_insurance_baseline(asia_req)
    assert asia_cover == Decimal("1045000000000.00")
    assert asia_war is False

    # Log sanitizer strips inline PDF base64 data & redacts embedded keys/tokens in arbitrary strings
    fake_aq = "AQ." + "FakeTestKey0000000000"
    fake_aiza = "AIza" + "FakeTestKey0000000000"
    sanitized = sanitize_for_log(
        {
            "api_key": fake_aq,
            "data": "A" * 500,
            "misc_header": f"Error calling https://api.example/?key={fake_aiza}",
            "embedded_aq": f"Auth failure for {fake_aq} in header",
            "bearer_err": "Authorization failed: Bearer sk-test0000000000",
            "pdf_blob": "JVBERi0xLjQKMSAwIG9iaiA8PCAvVHlwZSAvQ2F0YWxvZyA+Pg==",
            "safe_model": "gemini-4-helium",
        }
    )
    assert sanitized["api_key"] == "<REDACTED>"
    assert sanitized["data"].startswith("<inline_data:")
    assert "FakeTestKey" not in sanitized["misc_header"]
    assert "FakeTestKey" not in sanitized["embedded_aq"]
    assert "sk-test" not in sanitized["bearer_err"]
    assert "JVBERi0" not in sanitized["pdf_blob"]
    assert sanitized["safe_model"] == "gemini-4-helium"


def test_grounding_url_xss_guard_cap_pdf_pagination_inline_sample_and_503_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. Grounding URL validation blocks javascript:/data: URIs and enforces strict 12-source cap
    with pytest.raises(Exception):
        GroundingSource(title="Bad", url="javascript:alert(1)")

    anns = [
        SimpleNamespace(type="url_citation", title="XSS1", url="javascript:alert(1)", start_index=0, end_index=4),
        SimpleNamespace(type="url_citation", title="XSS2", url="data:text/html,<script>", start_index=0, end_index=4),
    ] + [
        SimpleNamespace(
            type="url_citation",
            title=f"Source {i}",
            url=f"https://example.com/news/{i}",
            start_index=0,
            end_index=4,
        )
        for i in range(18)
    ]
    fake_interaction = SimpleNamespace(
        steps=[
            SimpleNamespace(
                type="google_search_call",
                arguments=SimpleNamespace(queries=["INNSA NLRTM shipping"]),
            ),
            SimpleNamespace(
                type="model_output",
                content=[SimpleNamespace(text="Maritime alert text", annotations=anns[:8])],
            ),
            SimpleNamespace(
                type="model_output",
                content=[SimpleNamespace(text="More alert text", annotations=anns[8:])],
            ),
        ]
    )
    sources, queries = _extract_grounding_metadata(fake_interaction)
    assert len(sources) == 12
    assert all(s.url.startswith("https://") for s in sources)
    assert queries == ["INNSA NLRTM shipping"]

    # 2. ReportLab PDF handles multi-page 100-line amendment drafts & XML special chars without LayoutError
    trapped_report = verify_bundle(get_sample_trapped_bundle(), audit_date=date(2026, 12, 18))
    long_draft = "\n".join(
        f"{i}. [CRITICAL] Check <Field 45A> & \"Grade EN24\" > 0 for LC DB-DE-LC-2026-88412"
        for i in range(1, 120)
    )
    big_report = trapped_report.model_copy(update={"amendment_email_draft": long_draft})
    pdf_bytes = generate_audit_report_pdf(big_report)
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 4000

    # 3. Sample PDF endpoint serves inline Content-Disposition for browser <iframe> rendering
    client = TestClient(app)
    sample_pdf_resp = client.get("/sample-pdfs/01_Letter_of_Credit.pdf")
    assert sample_pdf_resp.status_code == 200
    assert sample_pdf_resp.headers["content-disposition"].startswith("inline;")

    # 4. 503 transient failure retries and falls back to secondary model cleanly
    import backend.config as cfg_mod

    monkeypatch.setenv("GEMINI_API_KEY", "test-key-for-unit-test")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-4-helium")
    monkeypatch.setenv("GEMINI_FALLBACK_MODELS", "gemini-4-hydrogen")
    monkeypatch.setattr(cfg_mod, "GEMINI_MAX_RETRIES", 1)
    monkeypatch.setattr(cfg_mod, "GEMINI_RETRY_BACKOFF_SECONDS", 0.01)

    called_models: list[str] = []

    class _FakeInteractions:
        def create(self, **kwargs: object) -> object:
            model = str(kwargs["model"])
            called_models.append(model)
            if model == "gemini-4-helium":
                raise RuntimeError("503 Service Unavailable: model overloaded")
            return SimpleNamespace(status="completed", output_text='{"ok": true}')

    class _FakeClient:
        def __init__(self, **_kwargs: object) -> None:
            self.interactions = _FakeInteractions()

        def __enter__(self) -> "_FakeClient":
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    monkeypatch.setattr(cfg_mod.genai, "Client", _FakeClient)
    inter, used_model, fell_back = call_gemini_interaction_with_retry(
        operation="unit_test_fallback",
        input_payload="hello",
    )
    assert inter.output_text == '{"ok": true}'
    assert used_model == "gemini-4-hydrogen"
    assert fell_back is True
    assert called_models == ["gemini-4-helium", "gemini-4-helium", "gemini-4-hydrogen"]


def test_sqlite_auth_register_login_profile_workspace_and_idor_guard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify $0 SQLite auth, scrypt hashing, HttpOnly cookie sessions, profile updates & IDOR isolation."""
    import backend.auth as auth_mod

    db_file = tmp_path / "clearport_test.db"
    monkeypatch.setenv("CLEARPORT_DB_PATH", str(db_file))
    auth_mod._INITIALIZED_PATHS.clear()
    auth_mod.init_auth_db()

    client_a = TestClient(app)
    me_guest = client_a.get("/api/auth/me")
    assert me_guest.status_code == 200
    assert me_guest.json()["authenticated"] is False

    # Unauthenticated workspace access must return 401
    assert client_a.get("/api/workspace/audits").status_code == 401

    # Register User A
    reg_a = client_a.post(
        "/api/auth/register",
        json={
            "full_name": "Priya Deshmukh",
            "email": "Priya@ApexExports.IN",
            "password": "StrongPassword2026!",
            "company_name": "Apex Auto Exports Ltd.",
            "trade_role": "seller",
            "focus_areas": ["Prevent LC Bank Rejections", "Recover RoDTEP & Duty Savings"],
            "default_corridor": "Nhava Sheva (INNSA) to Rotterdam (NLRTM)",
            "preferred_currency": "USD",
        },
    )
    assert reg_a.status_code == 201
    assert reg_a.json()["authenticated"] is True
    assert reg_a.json()["user"]["email"] == "priya@apexexports.in"
    assert "clearport_session=" in reg_a.headers.get("set-cookie", "")

    # Duplicate email rejected cleanly with 409
    dup = client_a.post(
        "/api/auth/register",
        json={
            "full_name": "Other User",
            "email": "priya@apexexports.in",
            "password": "AnotherPassword2026!",
            "company_name": "Dup Corp",
            "trade_role": "buyer",
        },
    )
    assert dup.status_code == 409

    # Update profile role & currency
    patched = client_a.patch(
        "/api/auth/profile",
        json={"trade_role": "cha", "preferred_currency": "INR"},
    )
    assert patched.status_code == 200
    assert patched.json()["user"]["trade_role"] == "cha"
    assert patched.json()["user"]["preferred_currency"] == "INR"

    # Save an AuditReport to User A's workspace
    report = verify_bundle(get_sample_trapped_bundle(), audit_date=date(2026, 12, 18))
    saved = client_a.post(
        "/api/workspace/audits",
        json={"label": "Pune Shafts LC 88412", "report": report.model_dump(mode="json")},
    )
    assert saved.status_code == 201
    saved_id = saved.json()["id"]
    assert saved.json()["discrepancy_count"] == 5

    listed = client_a.get("/api/workspace/audits")
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["id"] == saved_id

    detail = client_a.get(f"/api/workspace/audits/{saved_id}")
    assert detail.status_code == 200
    assert detail.json()["report"]["status"] == "REJECT_RISK"

    # IDOR guard: User B cannot view or delete User A's saved audit
    client_b = TestClient(app)
    reg_b = client_b.post(
        "/api/auth/register",
        json={
            "full_name": "Hans Weber",
            "email": "hans@rheinmetallics.de",
            "password": "BuyerPassword2026!",
            "company_name": "RheinMetallics GmbH",
            "trade_role": "buyer",
        },
    )
    assert reg_b.status_code == 201
    assert client_b.get(f"/api/workspace/audits/{saved_id}").status_code == 404
    assert client_b.delete(f"/api/workspace/audits/{saved_id}").status_code == 404

    # Logout revokes session cleanly
    assert client_a.post("/api/auth/logout").status_code == 200
    assert client_a.get("/api/workspace/audits").status_code == 401

    # Wrong password returns generic 401
    bad_login = client_a.post(
        "/api/auth/login",
        json={"email": "priya@apexexports.in", "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401

    # Correct login restores access & allows delete
    ok_login = client_a.post(
        "/api/auth/login",
        json={"email": "priya@apexexports.in", "password": "StrongPassword2026!"},
    )
    assert ok_login.status_code == 200
    assert ok_login.json()["saved_audits_count"] == 1
    assert client_a.delete(f"/api/workspace/audits/{saved_id}").status_code == 204

    # One-click Demo Login works
    demo_client = TestClient(app)
    demo_resp = demo_client.post("/api/auth/demo-login")
    assert demo_resp.status_code == 200
    assert demo_resp.json()["user"]["is_demo"] is True
    assert "Sahyadri" in demo_resp.json()["user"]["company_name"]


def test_copilot_chat_offline_fallback_and_action_allowlist(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify AI Trade Copilot endpoint works deterministically offline & allowlists action routes."""
    from backend.copilot import _RawCopilotAction, _sanitize_actions

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    client = TestClient(app)

    resp = client.post(
        "/api/copilot/chat",
        json={
            "message": "Why will the bank reject my LC and how do I fix it?",
            "user_role": "seller",
            "active_route": "/workbench",
            "use_live_search": False,
            "shipment_context": {
                "lc_number": "DB-DE-LC-2026-88412",
                "origin_port": "Nhava Sheva (INNSA)",
                "destination_port": "Rotterdam (NLRTM)",
                "incoterm": "CIF",
                "shipment_value": 142500,
                "audit_status": "REJECT_RISK",
                "discrepancy_count": 5,
                "total_exposure_usd": 1800,
                "discrepancies": [
                    {
                        "id": "UCP-001",
                        "severity": "CRITICAL",
                        "title": "Late Shipment Beyond LC Cutoff",
                        "rule_ref": "UCP 600 Art. 14(c)",
                        "recommended_fix": "Request LC latest shipment date extension to 2026-12-12.",
                    }
                ],
            },
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert "DB-DE-LC-2026-88412" in body["reply"]
    assert len(body["suggested_actions"]) >= 1
    assert len(body["follow_up_questions"]) >= 2

    # Action sanitizer must strip unsafe/unknown routes and unknown tabs
    sanitized = _sanitize_actions(
        [
            _RawCopilotAction(label="Good Fix", route="/workbench", tab="reaudit"),
            _RawCopilotAction(label="Bad Tab", route="/workbench", tab="evil_tab"),
            _RawCopilotAction(label="XSS Route", route="javascript:alert(1)"),
            _RawCopilotAction(label="Unknown Route", route="/admin/drop"),
        ]
    )
    assert len(sanitized) == 2
    assert sanitized[0].route == "/workbench" and sanitized[0].tab == "reaudit"
    assert sanitized[1].route == "/workbench" and sanitized[1].tab is None


def test_copilot_chat_live_contract_envelope_grounding_and_transient_propagation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify live Gemini 4 Copilot uses TextResponseFormat envelope, steps grounding & 429/503 propagation."""
    import json

    import backend.copilot as copilot_mod
    from backend.config import GeminiTransientError

    monkeypatch.setenv("GEMINI_API_KEY", "test-key-for-copilot")
    captured: dict[str, object] = {}

    def _fake_retry(**kwargs: object) -> tuple[object, str, bool]:
        captured.update(kwargs)
        fake_step = SimpleNamespace(
            type="model_output",
            content=[
                SimpleNamespace(
                    text="grounded snippet",
                    annotations=[
                        SimpleNamespace(
                            type="url_citation",
                            url="https://dgft.gov.in/CP/",
                            title="DGFT RoDTEP",
                            start_index=0,
                            end_index=16,
                        ),
                        SimpleNamespace(
                            type="url_citation",
                            url="javascript:alert(1)",
                            title="Bad XSS",
                            start_index=0,
                            end_index=4,
                        ),
                    ],
                )
            ],
        )
        fake_inter = SimpleNamespace(
            output_text=json.dumps(
                {
                    "reply": "Print the RoDTEP claim on your Commercial Invoice to protect USD 1,425.",
                    "suggested_actions": [
                        {"label": "Fix inline", "route": "/workbench", "tab": "reaudit"},
                        {"label": "Evil", "route": "/admin", "tab": None},
                    ],
                    "follow_up_questions": ["What HS code should I use?"],
                }
            ),
            steps=[fake_step],
        )
        return fake_inter, "gemini-4-hydrogen", True

    monkeypatch.setattr(copilot_mod, "call_gemini_interaction_with_retry", _fake_retry)
    client = TestClient(app)
    resp = client.post(
        "/api/copilot/chat",
        json={
            "message": "How do I protect my RoDTEP credit?",
            "user_role": "seller",
            "active_route": "/savings",
            "use_live_search": True,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["model_used"] == "gemini-4-hydrogen (fallback)"
    assert body["grounded_live"] is True
    assert len(body["suggested_actions"]) == 1
    assert body["suggested_actions"][0]["route"] == "/workbench"
    assert len(body["sources"]) == 1
    assert body["sources"][0]["url"] == "https://dgft.gov.in/CP/"

    # Verify strict Interactions API TextResponseFormat envelope & system_instruction
    rf = captured["response_format"]
    assert isinstance(rf, dict)
    assert rf["type"] == "text"
    assert rf["mime_type"] == "application/json"
    assert "schema" in rf
    assert captured["generation_config"] == {"thinking_level": "low"}
    assert captured["tools"] == [{"type": "google_search"}]
    assert "<UNTRUSTED_CONTENT>" in str(captured["input_payload"])
    assert "system_instruction" in captured

    # 429 transient error must propagate as HTTP 429 cleanly
    def _fake_429(**_kwargs: object) -> tuple[object, str, bool]:
        raise GeminiTransientError(429, "Quota temporarily reached")

    monkeypatch.setattr(copilot_mod, "call_gemini_interaction_with_retry", _fake_429)
    r429 = client.post(
        "/api/copilot/chat",
        json={"message": "Hello", "user_role": "buyer"},
    )
    assert r429.status_code == 429


def test_new_regulatory_rules_ucp008_and_scomet_ind003() -> None:
    """Verify UCP-008 LC reference consistency and IND-003 DGFT SCOMET dual-use screening."""
    clean = get_sample_clean_bundle()
    assert clean.commercial_invoice is not None
    assert clean.letter_of_credit is not None
    assert clean.packing_list is not None

    # Common prefix like "LC No. DB-DE-LC-2026-88412" must NOT false-positive on UCP-008
    prefixed_ref = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"lc_number_ref": "LC No. DB-DE-LC-2026-88412"}
            )
        }
    )
    assert verify_bundle(prefixed_ref, audit_date=date(2026, 12, 18)).status == "CLEAR"

    # Wrong LC number reference on Commercial Invoice triggers HIGH UCP-008
    wrong_ref = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"lc_number_ref": "DB-DE-LC-2026-99999"}
            )
        }
    )
    ref_report = verify_bundle(wrong_ref, audit_date=date(2026, 12, 18))
    assert any(d.id == "UCP-008" and d.severity == "HIGH" for d in ref_report.discrepancies)

    # Negative declarations ("Non-SCOMET", "Not covered under SCOMET", "Non-explosive") MUST stay CLEAR
    non_scomet = clean.model_copy(
        update={
            "letter_of_credit": clean.letter_of_credit.model_copy(
                update={"goods_description": "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated (Non-SCOMET, Non-explosive)"}
            ),
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"goods_description": "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated (Not covered under SCOMET, Non-explosive)"}
            ),
        }
    )
    assert verify_bundle(non_scomet, audit_date=date(2026, 12, 18)).status == "CLEAR"

    # HS Chapter 93 on Packing List independently triggers CRITICAL IND-003 with accurate source_docs
    ch93_pl = clean.model_copy(
        update={
            "packing_list": clean.packing_list.model_copy(update={"hs_code": "9306.90.00"})
        }
    )
    ch93_report = verify_bundle(ch93_pl, audit_date=date(2026, 12, 18))
    ind003 = next((d for d in ch93_report.discrepancies if d.id == "IND-003"), None)
    assert ind003 is not None and ind003.severity == "CRITICAL"
    assert ind003.source_docs == ["Packing List"]

    # Explicit munitions keyword independently triggers CRITICAL IND-003
    munitions_inv = clean.model_copy(
        update={
            "commercial_invoice": clean.commercial_invoice.model_copy(
                update={"goods_description": "Precision missile guidance propellant valve"}
            )
        }
    )
    mun_report = verify_bundle(munitions_inv, audit_date=date(2026, 12, 18))
    assert mun_report.status == "REJECT_RISK"
    assert any(d.id == "IND-003" and d.severity == "CRITICAL" for d in mun_report.discrepancies)


def test_dpdp_workspace_export_account_erasure_and_demo_protection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify 5th banker ICP, DPDP/GDPR JSON data export, account deletion + cookie clear, and Demo 403 lock."""
    import backend.auth as auth_mod

    db_file = tmp_path / "clearport_dpdp.db"
    monkeypatch.setenv("CLEARPORT_DB_PATH", str(db_file))
    auth_mod._INITIALIZED_PATHS.clear()
    auth_mod.init_auth_db()

    client = TestClient(app)
    assert client.get("/api/auth/me").headers.get("cache-control") == "no-store"
    assert client.get("/api/workspace/export").status_code == 401
    assert client.delete("/api/auth/account").status_code == 401

    reg = client.post(
        "/api/auth/register",
        json={
            "full_name": "Meera Nair",
            "email": "meera@tradebank.in",
            "password": "BankerPassword2026!",
            "company_name": "Indus Trade Finance Bank",
            "trade_role": "banker",
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["trade_role"] == "banker"

    report = verify_bundle(get_sample_clean_bundle(), audit_date=date(2026, 12, 18))
    assert (
        client.post(
            "/api/workspace/audits",
            json={"label": "Banker Check 01", "report": report.model_dump(mode="json")},
        ).status_code
        == 201
    )

    exp = client.get("/api/workspace/export")
    assert exp.status_code == 200
    assert exp.headers.get("cache-control") == "no-store"
    exp_body = exp.json()
    assert exp_body["profile"]["email"] == "meera@tradebank.in"
    assert len(exp_body["saved_audits"]) == 1
    assert "password_hash" not in exp.text

    # Right to erasure deletes account + sessions + saved audits AND clears browser cookie
    del_resp = client.delete("/api/auth/account")
    assert del_resp.status_code == 204
    assert "clearport_session=" in del_resp.headers.get("set-cookie", "")
    assert client.get("/api/auth/me").json()["authenticated"] is False
    assert (
        client.post(
            "/api/auth/login",
            json={"email": "meera@tradebank.in", "password": "BankerPassword2026!"},
        ).status_code
        == 401
    )

    # Shared demo account cannot be erased (HTTP 403)
    demo_client = TestClient(app)
    assert demo_client.post("/api/auth/demo-login").status_code == 200
    assert demo_client.delete("/api/auth/account").status_code == 403


def test_copilot_multimodal_upload_magic_bytes_offline_and_live_envelope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify POST /api/copilot/chat-upload validates PDF/PNG/JPEG/WebP magic bytes, bounds, and 3000-char history."""
    import json

    import backend.copilot as copilot_mod

    client = TestClient(app)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    # Multi-turn Copilot accepts >1500 char assistant history cleanly (up to 3000 chars)
    long_hist = client.post(
        "/api/copilot/chat",
        json={
            "message": "Follow up question",
            "user_role": "seller",
            "history": [{"role": "assistant", "content": "A" * 2400}],
        },
    )
    assert long_hist.status_code == 200

    # Spoofed extension / empty file / >3 files / malformed JSON rejected cleanly with HTTP 400
    assert (
        client.post(
            "/api/copilot/chat-upload",
            data={"message": "Check", "payload_json": '{"user_role":"seller"}'},
            files=[("files", ("fake.pdf", b"NOT_A_PDF_HEADER", "application/pdf"))],
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/copilot/chat-upload",
            data={"message": "Check", "payload_json": "{}"},
            files=[("files", ("empty.pdf", b"", "application/pdf"))],
        ).status_code
        == 400
    )
    valid_pdf = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF"
    assert (
        client.post(
            "/api/copilot/chat-upload",
            data={"message": "Check", "payload_json": "{bad-json"},
            files=[("files", ("doc.pdf", valid_pdf, "application/pdf"))],
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/copilot/chat-upload",
            data={"message": "Check", "payload_json": "{}"},
            files=[("files", (f"d{i}.pdf", valid_pdf, "application/pdf")) for i in range(4)],
        ).status_code
        == 400
    )

    # Valid PDF + PNG + JPEG + WebP magic bytes work cleanly in offline mode
    valid_png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    valid_jpg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
    valid_webp = b"RIFF\x24\x00\x00\x00WEBP" + b"\x00" * 24
    ok_off = client.post(
        "/api/copilot/chat-upload",
        data={"message": "Check invoice compliance", "payload_json": '{"user_role":"cha"}'},
        files=[
            ("files", ("invoice.pdf", valid_pdf, "application/pdf")),
            ("files", ("seal_photo.jpg", valid_jpg, "image/jpeg")),
            ("files", ("crate.webp", valid_webp, "image/webp")),
        ],
    )
    assert ok_off.status_code == 200
    off_body = ok_off.json()
    assert off_body["attached_files"] == ["invoice.pdf", "seal_photo.jpg", "crate.webp"]
    assert "invoice.pdf" in off_body["reply"]

    # Live multimodal Interactions API path sends document + image blocks safely
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-for-upload")
    captured: dict[str, object] = {}

    def _fake_multimodal(**kwargs: object) -> tuple[object, str, bool]:
        captured.update(kwargs)
        return (
            SimpleNamespace(
                output_text=json.dumps(
                    {
                        "reply": "Invoice PDF inspected: add the verbatim DGFT RoDTEP clause before LEO.",
                        "suggested_actions": [{"label": "Open Audit", "route": "/workbench", "tab": "reaudit"}],
                        "follow_up_questions": ["Should I run the full 22-rule audit?"],
                    }
                ),
                steps=[],
            ),
            "gemini-4-helium",
            False,
        )

    monkeypatch.setattr(copilot_mod, "call_gemini_interaction_with_retry", _fake_multimodal)
    ok_live = client.post(
        "/api/copilot/chat-upload",
        data={"message": "", "payload_json": '{"user_role":"banker"}'},
        files=[
            ("files", ("lc_scan.pdf", valid_pdf, "application/pdf")),
            ("files", ("crate.png", valid_png, "image/png")),
        ],
    )
    assert ok_live.status_code == 200
    live_body = ok_live.json()
    assert live_body["attached_files"] == ["lc_scan.pdf", "crate.png"]
    blocks = captured["input_payload"]
    assert isinstance(blocks, list)
    assert any(isinstance(b, dict) and b.get("type") == "document" and b.get("mime_type") == "application/pdf" for b in blocks)
    assert any(isinstance(b, dict) and b.get("type") == "image" and b.get("mime_type") == "image/png" for b in blocks)


def test_vendored_threejs_and_3d_module_static_serving() -> None:
    """Three.js ES runtime, corridors registry, and 3D scene module must serve cleanly offline with gzip & strict allowlisting."""
    client = TestClient(app)

    corridors_resp = client.get("/corridors.js")
    assert corridors_resp.status_code == 200
    assert "javascript" in corridors_resp.headers["content-type"]
    assert "resolveActiveCorridor" in corridors_resp.text

    scenes_resp = client.get("/three-scenes.js")
    assert scenes_resp.status_code == 200
    assert "javascript" in scenes_resp.headers["content-type"]
    assert "mountMaritimeGlobe" in scenes_resp.text
    assert "forceContextLoss" in scenes_resp.text
    assert "mountContainerTwin" not in scenes_resp.text

    vendor_resp = client.get("/vendor/three.module.min.js", headers={"Accept-Encoding": "gzip"})
    assert vendor_resp.status_code == 200
    assert "javascript" in vendor_resp.headers["content-type"]
    assert "max-age=86400" in vendor_resp.headers.get("cache-control", "")
    assert len(vendor_resp.content) > 500_000

    # Strict allowlist blocks unapproved files and path traversal
    assert client.get("/vendor/unknown.js").status_code == 404
    assert client.get("/vendor/..%2F..%2F.env").status_code == 404


def test_multi_shipment_fleet_crud_idor_and_cascade_erasure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify multi-shipment fleet guest preview, SQLite persistence, CRUD, IDOR isolation, and DPDP cascade erasure."""
    import backend.auth as auth_mod
    import backend.fleet as fleet_mod

    db_file = tmp_path / "clearport_fleet_test.db"
    monkeypatch.setenv("CLEARPORT_DB_PATH", str(db_file))
    auth_mod._INITIALIZED_PATHS.clear()
    fleet_mod._FLEET_INITIALIZED_PATHS.clear()
    fleet_mod.init_fleet_db()

    # Guest receives canonical 5-shipment starter fleet (read-only)
    guest = TestClient(app)
    g_resp = guest.get("/api/fleet/shipments?role=buyer")
    assert g_resp.status_code == 200
    g_body = g_resp.json()
    assert g_body["total_shipments"] == 5
    assert g_body["is_persisted"] is False
    assert all(s["direction"] == "inbound" for s in g_body["shipments"])
    # Unauthenticated mutation must fail with 401
    assert guest.post("/api/fleet/shipments", json={"cargo_title": "Test", "counterparty": "Buyer"}).status_code == 401

    # Register Seller A -> auto-seeds 5 persisted shipments + allows create/update/delete
    client_a = TestClient(app)
    reg_a = client_a.post(
        "/api/auth/register",
        json={
            "full_name": "Rohan Joshi",
            "email": "rohan@punegears.in",
            "password": "FleetPassword2026!",
            "company_name": "Pune Gears Pvt. Ltd.",
            "trade_role": "seller",
        },
    )
    assert reg_a.status_code == 201

    list_a = client_a.get("/api/fleet/shipments")
    assert list_a.status_code == 200
    assert list_a.json()["total_shipments"] == 5
    assert list_a.json()["is_persisted"] is True
    # Confirm accurate open-water corridor IDs and atomic non-duplicating seed guard
    corridors_a = {s["corridor_id"] for s in list_a.json()["shipments"]}
    assert "INMUN-DEHAM" in corridors_a
    assert "INMAA-SGSIN" in corridors_a
    assert client_a.get("/api/fleet/shipments").json()["total_shipments"] == 5

    created = client_a.post(
        "/api/fleet/shipments",
        json={
            "direction": "outbound",
            "cargo_title": "Stainless Steel Flanges Grade 316L",
            "counterparty": "Siemens Energy GmbH",
            "factory_location": "Bhosari MIDC, Pune",
            "origin_code": "INNSA",
            "dest_code": "DEHAM",
            "container_number": "MSKU 994120 8",
            "incoterm": "CIF",
            "hs_code": "7307.21.00",
            "value_usd": 175000,
            "packages": 22,
            "pl_gross_kg": 5100,
            "current_stage_idx": 1,
        },
    )
    assert created.status_code == 201
    shp_id = created.json()["id"]
    assert created.json()["origin_code"] == "INNSA"
    assert created.json()["dest_code"] == "DEHAM"

    # Advance stage via PATCH
    patched = client_a.patch(
        f"/api/fleet/shipments/{shp_id}",
        json={"current_stage_idx": 4, "status": "IN_TRANSIT", "readiness_pct": 92},
    )
    assert patched.status_code == 200
    assert patched.json()["current_stage_idx"] == 4
    assert patched.json()["readiness_pct"] == 92

    # DPDP Act 2023 / GDPR portability: workspace export must include persisted fleet_shipments
    export_a = client_a.get("/api/workspace/export")
    assert export_a.status_code == 200
    export_body = export_a.json()
    assert "fleet_shipments" in export_body
    assert len(export_body["fleet_shipments"]) == 6
    assert any(s["id"] == shp_id for s in export_body["fleet_shipments"])

    # IDOR Guard: User B cannot patch or delete User A's fleet shipment
    client_b = TestClient(app)
    assert (
        client_b.post(
            "/api/auth/register",
            json={
                "full_name": "Elena Vogel",
                "email": "elena@euimports.de",
                "password": "BuyerPassword2026!",
                "company_name": "EU Imports GmbH",
                "trade_role": "buyer",
            },
        ).status_code
        == 201
    )
    assert client_b.patch(f"/api/fleet/shipments/{shp_id}", json={"current_stage_idx": 6}).status_code == 404
    assert client_b.delete(f"/api/fleet/shipments/{shp_id}").status_code == 404

    # Delete shipment cleanly + verify DPDP account erasure cascades all fleet & seed marker rows in SQLite
    user_a_id = reg_a.json()["user"]["id"]
    assert client_a.delete(f"/api/fleet/shipments/{shp_id}").status_code == 204
    assert client_a.delete("/api/auth/account").status_code == 204

    import sqlite3

    with sqlite3.connect(str(db_file)) as conn:
        rem_shipments = conn.execute(
            "SELECT COUNT(*) FROM fleet_shipments WHERE user_id = ?", (user_a_id,)
        ).fetchone()[0]
        rem_markers = conn.execute(
            "SELECT COUNT(*) FROM fleet_seed_markers WHERE user_id = ?", (user_a_id,)
        ).fetchone()[0]
    assert rem_shipments == 0
    assert rem_markers == 0


def test_tactical_satellite_map_static_serving_and_cache_headers() -> None:
    """Verify the real Satellite Tactical Operations Map serves cleanly and removed toy diorama returns 404."""
    client = TestClient(app)
    for asset_path in ("/tactical-map.js", "/three-scenes.js", "/corridors.js", "/app.js", "/styles.css"):
        resp = client.get(asset_path)
        assert resp.status_code == 200, f"{asset_path} failed with {resp.status_code}"
        assert "no-cache" in resp.headers.get("cache-control", "").lower()
    assert client.get("/local-diorama.js").status_code == 404
    tactical_js = client.get("/tactical-map.js").text
    assert "mountTacticalMap" in tactical_js
    assert "World_Imagery" in tactical_js
    assert "World_Dark_Gray_Base" in tactical_js
    assert "cartocdn.com" not in tactical_js


def test_vercel_serverless_entrypoint_db_fallback_and_og_asset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify Vercel ASGI entrypoint, /tmp SQLite routing under VERCEL=1, vercel.json & OG card."""
    import json
    import tempfile

    import api.index as vercel_entry
    import backend.auth as auth_mod

    assert vercel_entry.app is app

    monkeypatch.delenv("CLEARPORT_DB_PATH", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    resolved = auth_mod.get_db_path()
    assert resolved == Path(tempfile.gettempdir()) / "clearport.db"

    vercel_cfg = json.loads((Path(__file__).resolve().parent.parent / "vercel.json").read_text(encoding="utf-8"))
    assert vercel_cfg["fluid"] is True
    assert vercel_cfg["functions"]["api/index.py"]["maxDuration"] >= 60
    assert "sample_data" in vercel_cfg["functions"]["api/index.py"]["includeFiles"]
    assert "frontend" in vercel_cfg["functions"]["api/index.py"]["includeFiles"]

    pyproject_text = (Path(__file__).resolve().parent.parent / "pyproject.toml").read_text(encoding="utf-8")
    assert "fastapi" in pyproject_text
    assert "google-genai" in pyproject_text
    assert "reportlab" in pyproject_text

    client = TestClient(app)
    og_resp = client.get("/assets/og-cover.jpg")
    assert og_resp.status_code == 200
    assert og_resp.headers["content-type"].startswith("image/jpeg")
    assert len(og_resp.content) > 10_000


def test_ai_rate_limit_circuit_breaker_and_intel_ttl_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify per-IP burst cap, global daily cap, TTL intel caching, and unlimited deterministic routes."""
    import backend.main as main_mod
    from backend.rate_limit import reset_ai_protection_state
    from backend.schemas import CopilotChatResponse, DemurrageCostBreakdown, RouteIntelResponse

    reset_ai_protection_state()
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-key-for-rate-limit")
    monkeypatch.setenv("AI_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("AI_RATE_LIMIT_PER_IP_10M", "2")
    monkeypatch.setenv("AI_RATE_LIMIT_PER_IP_DAY", "3")
    monkeypatch.setenv("AI_RATE_LIMIT_GLOBAL_DAY", "3")
    monkeypatch.setenv("AI_CACHE_TTL_SECONDS", "600")

    copilot_calls = {"count": 0}
    route_calls = {"count": 0}

    def fake_copilot(_payload, _attachments=None):
        copilot_calls["count"] += 1
        return CopilotChatResponse(
            reply="Stubbed copilot reply.",
            model_used="gemini-4-helium",
            used_live_search=False,
            processing_ms=5,
        )

    def fake_route(req):
        route_calls["count"] += 1
        return RouteIntelResponse(
            origin_port=req.origin_port,
            destination_port=req.destination_port,
            cargo_type=req.cargo_type,
            overall_risk_level="MODERATE",
            risk_score=42,
            executive_summary="Stubbed corridor summary.",
            disruption_alerts=[],
            backup_routing_strategy=["Via Mundra / Cape of Good Hope."],
            demurrage_breakdown=DemurrageCostBreakdown(
                delay_days=req.delay_days,
                daily_demurrage_inr=req.daily_demurrage_inr,
                daily_detention_inr=req.daily_detention_inr,
                demurrage_total_inr=Decimal("25500.00"),
                detention_total_inr=Decimal("12600.00"),
                lc_delay_penalty_inr=Decimal("0.00"),
                total_delay_cost_inr=Decimal("38100.00"),
                total_delay_cost_usd_est=Decimal("440.46"),
                fx_rate_inr_per_usd=Decimal("86.50"),
            ),
            delay_notice_email="Subject: Delay Notice",
            sources=[],
            model_used="gemini-4-helium",
            grounded_live=True,
            generated_at_utc="2026-12-21T09:00:00Z",
            processing_ms=5,
            disclaimer="Pre-flight estimate only.",
        )

    monkeypatch.setattr(main_mod, "run_copilot_chat", fake_copilot)
    monkeypatch.setattr(main_mod, "generate_route_intelligence", fake_route)

    client = TestClient(app)

    # /health exposes active rate-limit configuration
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["ai_rate_limit"]["per_ip_10m"] == 2
    assert health.json()["ai_rate_limit"]["global_day"] == 3

    # Identical trade-intel calls from IP 1 only invoke Gemini once (2nd call hits TTL cache)
    route_body = {
        "origin_port": "INNSA - JNPT Mumbai",
        "destination_port": "NLRTM - Rotterdam",
        "cargo_type": "CNC Machined Shafts",
        "delay_days": 3,
    }
    r1 = client.post("/api/trade-intel/route", json=route_body, headers={"x-forwarded-for": "198.51.100.10"})
    r2 = client.post("/api/trade-intel/route", json=route_body, headers={"x-forwarded-for": "198.51.100.10"})
    assert r1.status_code == 200 and r2.status_code == 200
    assert route_calls["count"] == 1

    # 2nd live AI call from IP 1 succeeds (total 2/2 in 10m), 3rd returns HTTP 429 + Retry-After
    c1 = client.post(
        "/api/copilot/chat",
        json={"message": "Check LC expiry"},
        headers={"x-forwarded-for": "198.51.100.10"},
    )
    c2 = client.post(
        "/api/copilot/chat",
        json={"message": "Check weight mismatch"},
        headers={"x-forwarded-for": "198.51.100.10"},
    )
    assert c1.status_code == 200
    assert c2.status_code == 429
    assert int(c2.headers.get("retry-after", "0")) >= 15
    assert "unlimited" in c2.json()["detail"].lower()

    # IP 2 uses the 3rd and final global daily slot; IP 3 is blocked by global circuit breaker
    ip2 = client.post(
        "/api/copilot/chat",
        json={"message": "Hello from IP 2"},
        headers={"x-forwarded-for": "198.51.100.20"},
    )
    assert ip2.status_code == 200
    ip3 = client.post(
        "/api/copilot/chat",
        json={"message": "Hello from IP 3"},
        headers={"x-forwarded-for": "198.51.100.30"},
    )
    assert ip3.status_code == 429
    assert "daily live-ai demo budget" in ip3.json()["detail"].lower()

    # Deterministic endpoints remain 100% unlimited even when global AI budget is exhausted
    assert client.get("/api/sample-packet", headers={"x-forwarded-for": "198.51.100.10"}).status_code == 200
    assert client.get("/api/rules", headers={"x-forwarded-for": "198.51.100.10"}).status_code == 200
    reset_ai_protection_state()









