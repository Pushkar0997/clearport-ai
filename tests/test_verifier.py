"""Deterministic UCP 600 / ISBP 821 / Indian Customs verification and API tests for ClearPort AI."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.extractor import (
    ValidationUploadError,
    get_sample_clean_bundle,
    get_sample_trapped_bundle,
    sanitize_filename,
    validate_pdf_uploads,
)
from backend.main import SAMPLE_PDF_FILES, app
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


def test_fastapi_health_and_sample_packet_endpoints() -> None:
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    health_data = health.json()
    assert health_data["status"] == "ok"
    assert health_data["service"] == "clearport-ai"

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
    live_unconfigured = client.get("/api/sample-packet?live_gemini=true")
    assert live_unconfigured.status_code == 503

    # Maritime hero & editorial asset endpoints must serve 200 OK and reject unknown names
    for asset_name in ("port-terminal.jpg", "cargo-vessel.jpg", "port-control.jpg"):
        hero_asset = client.get(f"/assets/{asset_name}")
        assert hero_asset.status_code == 200
        assert hero_asset.headers["content-type"].startswith("image/jpeg")
    assert client.get("/assets/unknown.png").status_code == 404

    # Modular frontend CSS/JS and multi-view SPA routes must return 200 OK
    assert client.get("/styles.css").status_code == 200
    assert client.get("/app.js").status_code == 200
    for route in ("/", "/workbench", "/documents", "/rules", "/api-console"):
        resp = client.get(route)
        assert resp.status_code == 200
        assert "ClearPort AI" in resp.text

    # Single-source-of-truth rule catalog and sample packet SHA-256 digests
    rules_resp = client.get("/api/rules")
    assert rules_resp.status_code == 200
    rules_data = rules_resp.json()
    assert rules_data["count"] == 20
    rule_ids = {r["id"] for r in rules_data["rules"]}
    assert {"UCP-001", "UCP-004B", "UCP-005", "UCP-006A", "UCP-007E", "IND-001", "IND-002"}.issubset(rule_ids)

    digests = body["packet_metadata"]["document_digests"]
    assert len(digests) == 4
    assert all(len(d["sha256"]) == 64 and d["size_bytes"] > 1000 for d in digests)
    assert report["rules_checked"] >= 18
    assert report["rules_passed"] == report["rules_checked"] - report["discrepancy_count"]
    assert len(report["rule_evaluations"]) == 20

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

