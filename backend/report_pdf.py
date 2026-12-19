"""Executive Compliance Pre-Audit PDF Report Generator (`POST /api/audit/report-pdf`).

Feature overview & use cases:
- Renders a formal, bank-ready A4 PDF compliance dossier directly from any verified
  `AuditReport` JSON payload in memory (zero disk writes) using ReportLab.
- Styled in ClearPort AI's Deep Maritime Navy (`#0F294A`), Warm Port Amber (`#C46D1B`),
  and Archival Paper (`#F5F3EC`) visual system.
- Includes shipment metadata, verdict badge, risk score, deterministic rule pass ratio,
  direct financial exposure breakdown, cross-document UCP 600 / ISBP 821 / Indian Customs
  discrepancy cards (Expected vs. Found, Source Docs, Action Owner, Fix), ready-to-send
  Bank/CHA amendment email draft, UTC/IST timestamps, and pre-flight verification disclaimer.
"""

from __future__ import annotations

import io
import logging
import re
from datetime import datetime, timedelta, timezone
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from backend.config import log_function_call
from backend.schemas import AuditReport

logger = logging.getLogger(__name__)

NAVY = colors.HexColor("#0F294A")
HARBOR = colors.HexColor("#06111F")
AMBER = colors.HexColor("#C46D1B")
AMBER_DARK = colors.HexColor("#9A4D08")
PAPER = colors.HexColor("#F5F3EC")
LEDGER = colors.HexColor("#D5DDE7")
INK = colors.HexColor("#0F172A")
MUTED = colors.HexColor("#475569")
RED = colors.HexColor("#B91C1C")
RED_BG = colors.HexColor("#FEF2F2")
WARN_BG = colors.HexColor("#FFFBEB")
GREEN = colors.HexColor("#15803D")
GREEN_BG = colors.HexColor("#F0FDF4")

DISCLAIMER_TEXT = (
    "Pre-flight verification — final bank review required. This ClearPort AI report is generated "
    "from extracted document fields and deterministic UCP 600 / ISBP 821 / Indian Customs rules "
    "and does not replace formal issuing/negotiating bank scrutiny or licensed CHA legal sign-off."
)


def _xml_safe(value: object) -> str:
    """Escape XML entities cleanly so arbitrary PDF text never breaks ReportLab Paragraphs."""
    return escape(str(value if value is not None else "—"))


def _fmt_money(amount: object, currency: str = "USD") -> str:
    """Format Decimal or numeric values as currency strings with two decimal places."""
    try:
        num = float(amount)  # type: ignore[arg-type]
        return f"{currency} {num:,.2f}"
    except (TypeError, ValueError):
        return f"{currency} 0.00"


def safe_pdf_download_name(report: AuditReport) -> str:
    """Build a safe, header-compliant PDF download filename derived from the LC number."""
    lc_no = (
        report.extracted_bundle.letter_of_credit.lc_number
        if report.extracted_bundle.letter_of_credit
        else "EXPORT-PACKET"
    )
    cleaned = re.sub(r"[^A-Za-z0-9._\-]", "_", lc_no).strip("._") or "EXPORT-PACKET"
    return f"ClearPort-PreAudit-{cleaned[:60]}.pdf"


def generate_audit_report_pdf(report: AuditReport) -> bytes:
    """Render an executive ClearPort AI Pre-Audit Report PDF in memory and return `%PDF-` bytes."""
    lc = report.extracted_bundle.letter_of_credit
    inv = report.extracted_bundle.commercial_invoice
    pl = report.extracted_bundle.packing_list
    bl = report.extracted_bundle.bill_of_lading

    log_function_call(
        logger,
        "generate_audit_report_pdf",
        status=report.status,
        discrepancy_count=report.discrepancy_count,
        lc_number=lc.lc_number if lc else None,
        extraction_mode=report.extraction_mode,
    )

    now_utc = datetime.now(timezone.utc)
    now_ist = now_utc.astimezone(timezone(timedelta(hours=5, minutes=30)))
    timestamp_line = (
        f"Generated: {now_ist.strftime('%Y-%m-%d %H:%M IST')} "
        f"({now_utc.strftime('%Y-%m-%d %H:%M UTC')})"
    )

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=18 * mm,
        title="ClearPort AI — Export LC & Indian Customs Pre-Audit Report",
        author="ClearPort AI",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "CPTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=15,
        leading=19,
        textColor=colors.white,
    )
    sub_style = ParagraphStyle(
        "CPSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=12,
        textColor=colors.HexColor("#FDE68A"),
    )
    h2_style = ParagraphStyle(
        "CPH2",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=11,
        leading=14,
        textColor=NAVY,
        spaceBefore=10,
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        "CPBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=12,
        textColor=INK,
    )
    muted_style = ParagraphStyle(
        "CPMuted",
        parent=body_style,
        fontSize=7.8,
        leading=11,
        textColor=MUTED,
    )
    mono_style = ParagraphStyle(
        "CPMono",
        parent=styles["Code"],
        fontName="Courier",
        fontSize=7.6,
        leading=10.5,
        textColor=INK,
    )

    verdict_color = GREEN if report.status == "CLEAR" else AMBER_DARK if report.status == "WARNING" else RED
    verdict_bg = GREEN_BG if report.status == "CLEAR" else WARN_BG if report.status == "WARNING" else RED_BG
    verdict_label = (
        "CLEAR — BANKABLE"
        if report.status == "CLEAR"
        else "SCRUTINY WARNING"
        if report.status == "WARNING"
        else "BANK REJECT RISK"
    )

    story: list[object] = []
    # Respect SimpleDocTemplate's inner frame width so zero tables overflow page margins.
    usable_w = doc.width - 12

    # 1. Executive Navy Masthead Banner
    banner_table = Table(
        [
            [
                Paragraph(
                    "CLEARPORT AI — EXPORT LC &amp; INDIAN CUSTOMS PRE-AUDIT REPORT",
                    title_style,
                )
            ],
            [
                Paragraph(
                    f"{_xml_safe(timestamp_line)} &nbsp;|&nbsp; "
                    f"Mode: {_xml_safe(report.extraction_mode)} &nbsp;|&nbsp; "
                    f"Engine: {_xml_safe(report.model_used)}",
                    sub_style,
                )
            ],
        ],
        colWidths=[usable_w],
    )
    banner_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), NAVY),
                ("LINEBELOW", (0, 1), (-1, 1), 2.5, AMBER),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (0, 0), 10),
                ("BOTTOMPADDING", (0, 1), (0, 1), 9),
            ]
        )
    )
    story.append(banner_table)
    story.append(Spacer(1, 5 * mm))

    # 2. Verdict & Financial Exposure KPI Strip
    exp = report.financial_exposure
    kpi_rows = [
        [
            Paragraph("<b>VERDICT</b>", muted_style),
            Paragraph("<b>RISK SCORE</b>", muted_style),
            Paragraph("<b>DISCREPANCIES</b>", muted_style),
            Paragraph("<b>RULES PASSED</b>", muted_style),
            Paragraph("<b>DIRECT EXPOSURE</b>", muted_style),
        ],
        [
            Paragraph(f"<font color='{verdict_color.hexval()}'><b>{verdict_label}</b></font>", body_style),
            Paragraph(f"<b>{report.risk_score} / 100</b>", body_style),
            Paragraph(f"<b>{report.discrepancy_count}</b>", body_style),
            Paragraph(f"<b>{report.rules_passed} / {report.rules_checked}</b>", body_style),
            Paragraph(f"<b>{_xml_safe(_fmt_money(exp.total_direct_exposure_usd, 'USD'))}</b>", body_style),
        ],
    ]
    kpi_table = Table(
        kpi_rows,
        colWidths=[usable_w * 0.25, usable_w * 0.15, usable_w * 0.18, usable_w * 0.18, usable_w * 0.24],
    )
    kpi_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), PAPER),
                ("BACKGROUND", (0, 1), (-1, 1), verdict_bg),
                ("BOX", (0, 0), (-1, -1), 0.75, LEDGER),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, LEDGER),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story.append(kpi_table)
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            f"<b>Delay Forecast:</b> {_xml_safe(report.estimated_delay_risk)} &nbsp;|&nbsp; "
            f"<b>Presentation Cutoff:</b> {_xml_safe(report.presentation_deadline or 'N/A')} &nbsp;|&nbsp; "
            f"<b>Bank Fees:</b> {_xml_safe(_fmt_money(exp.estimated_bank_discrepancy_fee_usd, 'USD'))} &nbsp;|&nbsp; "
            f"<b>RoDTEP At Risk:</b> {_xml_safe(_fmt_money(exp.estimated_rodtep_at_risk_usd, 'USD'))}",
            muted_style,
        )
    )

    # 3. Shipment Summary Table
    story.append(Paragraph("1. Shipment &amp; Document Summary", h2_style))
    summary_rows = [
        [
            Paragraph("<b>LC Number / Bank</b>", muted_style),
            Paragraph(
                f"{_xml_safe(lc.lc_number if lc else 'Missing')} — {_xml_safe(lc.issuing_bank if lc else '—')}",
                body_style,
            ),
            Paragraph("<b>Credit Amount</b>", muted_style),
            Paragraph(
                _xml_safe(
                    f"{_fmt_money(lc.max_amount, lc.currency)} (+/-{lc.tolerance_pct}%)"
                    if lc
                    else "—"
                ),
                body_style,
            ),
        ],
        [
            Paragraph("<b>Beneficiary (Exporter)</b>", muted_style),
            Paragraph(_xml_safe(lc.beneficiary if lc else "—"), body_style),
            Paragraph("<b>Applicant (Buyer)</b>", muted_style),
            Paragraph(_xml_safe(lc.applicant if lc else "—"), body_style),
        ],
        [
            Paragraph("<b>Corridor &amp; Incoterm</b>", muted_style),
            Paragraph(
                f"{_xml_safe(lc.port_of_loading if lc else (bl.port_of_loading if bl else '—'))} -> "
                f"{_xml_safe(lc.port_of_discharge if lc else (bl.port_of_discharge if bl else '—'))} "
                f"({_xml_safe(lc.incoterm if lc else (inv.incoterm if inv else '—'))})",
                body_style,
            ),
            Paragraph("<b>Dates (LC / B/L)</b>", muted_style),
            Paragraph(
                f"Latest Ship: {_xml_safe(lc.latest_shipment_date if lc else '—')} | "
                f"B/L On-Board: {_xml_safe(bl.shipped_on_board_date if bl else '—')}",
                body_style,
            ),
        ],
        [
            Paragraph("<b>Invoice / Packing / B/L</b>", muted_style),
            Paragraph(
                f"Inv: {_xml_safe(inv.invoice_number if inv else 'Missing')} | "
                f"PL: {_xml_safe(pl.packing_list_number if pl else 'Missing')} | "
                f"B/L: {_xml_safe(bl.bl_number if bl else 'Missing')}",
                body_style,
            ),
            Paragraph("<b>ITC-HS &amp; RoDTEP</b>", muted_style),
            Paragraph(
                f"LC HS: {_xml_safe(lc.hs_code if lc else '—')} | "
                f"Inv HS: {_xml_safe(inv.hs_code if inv else '—')} | "
                f"RoDTEP: {'N/A' if inv is None else ('PRESENT' if inv.rodtep_declaration_present else 'MISSING')}",
                body_style,
            ),
        ],
    ]
    summary_table = Table(
        summary_rows,
        colWidths=[usable_w * 0.19, usable_w * 0.31, usable_w * 0.18, usable_w * 0.32],
    )
    summary_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), PAPER),
                ("BACKGROUND", (2, 0), (2, -1), PAPER),
                ("BOX", (0, 0), (-1, -1), 0.6, LEDGER),
                ("INNERGRID", (0, 0), (-1, -1), 0.4, LEDGER),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story.append(summary_table)

    # 4. Discrepancies Register
    story.append(Paragraph("2. UCP 600 / ISBP 821 / Indian Customs Findings", h2_style))
    if not report.discrepancies:
        clear_tbl = Table(
            [
                [
                    Paragraph(
                        f"<b>NO DISCREPANCIES DETECTED.</b> All {report.rules_passed} applicable "
                        "deterministic checks passed. Document bundle is ready for clean UCP 600 "
                        "bank presentation and ICEGATE Shipping Bill filing.",
                        body_style,
                    )
                ]
            ],
            colWidths=[usable_w],
        )
        clear_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), GREEN_BG),
                    ("BOX", (0, 0), (-1, -1), 0.8, GREEN),
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ("TOPPADDING", (0, 0), (-1, -1), 7),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                ]
            )
        )
        story.append(clear_tbl)
    else:
        for idx, d in enumerate(report.discrepancies, 1):
            sev_hex = RED.hexval() if d.severity == "CRITICAL" else AMBER_DARK.hexval()
            card_rows = [
                [
                    Paragraph(
                        f"<font color='{sev_hex}'><b>[{_xml_safe(d.severity)}]</b></font> "
                        f"<b>{idx}. {_xml_safe(d.id)} — {_xml_safe(d.title)}</b> "
                        f"<font color='#475569'>({_xml_safe(d.rule_ref)})</font>",
                        body_style,
                    )
                ],
                [Paragraph(_xml_safe(d.explanation), body_style)],
                [
                    Paragraph(
                        f"<b>Expected:</b> {_xml_safe(d.expected_value)}<br/>"
                        f"<b>Found:</b> {_xml_safe(d.found_value)}<br/>"
                        f"<b>Source Docs:</b> {_xml_safe(', '.join(d.source_docs))} &nbsp;|&nbsp; "
                        f"<b>Owner:</b> {_xml_safe(d.action_owner)}<br/>"
                        f"<b>Recommended Fix:</b> {_xml_safe(d.recommended_fix)}",
                        muted_style,
                    )
                ],
            ]
            card = Table(card_rows, colWidths=[usable_w])
            card.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (0, 0), PAPER),
                        ("BACKGROUND", (0, 1), (0, 2), colors.white),
                        ("BOX", (0, 0), (-1, -1), 0.7, RED if d.severity == "CRITICAL" else AMBER),
                        ("LINEBELOW", (0, 0), (0, 0), 0.5, LEDGER),
                        ("LEFTPADDING", (0, 0), (-1, -1), 7),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(card)
            story.append(Spacer(1, 2.5 * mm))

    # 5. Bank / CHA Amendment Notice (one row per line so ReportLab paginates cleanly across pages)
    story.append(Paragraph("3. Ready-to-Send Bank / CHA Amendment Notice", h2_style))
    draft_lines = report.amendment_email_draft.splitlines() or ["No amendment notice generated."]
    draft_rows = [
        [Paragraph(_xml_safe(line) if line.strip() else "&nbsp;", mono_style)]
        for line in draft_lines
    ]
    draft_table = Table(draft_rows, colWidths=[usable_w])
    draft_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PAPER),
                ("BOX", (0, 0), (-1, -1), 0.6, LEDGER),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 1.2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1.2),
                ("TOPPADDING", (0, 0), (0, 0), 6),
                ("BOTTOMPADDING", (0, -1), (0, -1), 6),
            ]
        )
    )
    story.append(draft_table)
    story.append(Spacer(1, 4 * mm))

    # 6. Disclaimer Block
    story.append(HRFlowable(width="100%", thickness=0.6, color=AMBER))
    story.append(Spacer(1, 2 * mm))
    story.append(Paragraph(f"<b>Disclaimer:</b> {_xml_safe(DISCLAIMER_TEXT)}", muted_style))

    def _draw_footer(canvas_obj: object, doc_obj: object) -> None:
        """Draw crisp page footer with page numbering on every page."""
        canvas_obj.saveState()  # type: ignore[attr-defined]
        canvas_obj.setFont("Helvetica", 7.5)  # type: ignore[attr-defined]
        canvas_obj.setFillColor(MUTED)  # type: ignore[attr-defined]
        canvas_obj.drawString(
            16 * mm,
            10 * mm,
            "ClearPort AI · Pre-flight verification — final bank review required",
        )
        canvas_obj.drawRightString(
            A4[0] - 16 * mm,
            10 * mm,
            f"Page {doc_obj.page}",  # type: ignore[attr-defined]
        )
        canvas_obj.restoreState()  # type: ignore[attr-defined]

    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    pdf_bytes = buf.getvalue()
    logger.info("Generated ClearPort AI Pre-Audit PDF | bytes=%d", len(pdf_bytes))
    return pdf_bytes
