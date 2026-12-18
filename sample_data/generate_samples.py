"""Generate 4 realistic Pune -> Rotterdam automotive export PDFs with 4 deliberate UCP 600 / ICEGATE traps.

Scenario:
- Exporter / Beneficiary: Sahyadri Precision Components Pvt. Ltd. (Chakan MIDC Phase II, Pune, India)
- Importer / Applicant:   RheinMetallics GmbH (Rotterdam, Netherlands)
- Issuing Bank:           Deutsche Bank AG, Frankfurt am Main
- Corridor:               Nhava Sheva (INNSA) -> Rotterdam (NLRTM), CIF Rotterdam

Planted Traps:
1. Late Shipment (CRITICAL): LC 44C Latest Shipment = 2026-12-10 vs B/L On-Board = 2026-12-12.
2. Gross Weight Mismatch (HIGH): Packing List = 4,820.00 kg vs B/L = 4,680.00 kg (140 kg delta).
3. Goods Description Omission (CRITICAL): LC requires "Grade EN24, Heat Treated"; Invoice omits it.
4. ITC-HS & RoDTEP Trap (HIGH): Invoice HS = 8483.10.91 vs LC/Packing List = 8483.10.99, and
   mandatory DGFT RoDTEP claim declaration is omitted on Commercial Invoice.
"""

from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT_DIR = Path(__file__).resolve().parent

NAVY = colors.HexColor("#0F294A")
AMBER = colors.HexColor("#C46D1B")
SLATE = colors.HexColor("#334155")
MUTED = colors.HexColor("#64748B")
BORDER = colors.HexColor("#CBD5E1")
PAPER_TINT = colors.HexColor("#F8FAFC")
STRIPE = colors.HexColor("#F1F5F9")


def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "DocTitle",
            parent=base["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=15,
            leading=19,
            textColor=colors.white,
            spaceAfter=2,
        ),
        "subtitle": ParagraphStyle(
            "DocSub",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=11,
            textColor=colors.HexColor("#E2E8F0"),
        ),
        "section": ParagraphStyle(
            "SectionHead",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=9.5,
            leading=13,
            textColor=NAVY,
            spaceBefore=8,
            spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=12,
            textColor=colors.HexColor("#0F172A"),
        ),
        "mono": ParagraphStyle(
            "Mono",
            parent=base["Normal"],
            fontName="Courier",
            fontSize=8.2,
            leading=11.5,
            textColor=colors.HexColor("#0F172A"),
        ),
        "small": ParagraphStyle(
            "Small",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=7.5,
            leading=10,
            textColor=MUTED,
        ),
    }


def _header_banner(title: str, subtitle: str, right_badge: str, st: dict[str, ParagraphStyle]) -> Table:
    badge_style = ParagraphStyle(
        "Badge",
        parent=st["subtitle"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        alignment=2,
        textColor=colors.HexColor("#FDE68A"),
    )
    tbl = Table(
        [[Paragraph(f"{title}<br/><font size=8>{subtitle}</font>", st["title"]), Paragraph(right_badge, badge_style)]],
        colWidths=[125 * mm, 55 * mm],
    )
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), NAVY),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LINEBELOW", (0, 0), (-1, -1), 2.5, AMBER),
            ]
        )
    )
    return tbl


def _build_pdf(filename: str, elements: list[object]) -> Path:
    path = OUT_DIR / filename
    doc = SimpleDocTemplate(
        str(path),
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
    )
    doc.build(elements)
    return path


def generate_letter_of_credit() -> Path:
    st = _styles()
    story: list[object] = [
        _header_banner(
            "DEUTSCHE BANK AG — SWIFT MT700",
            "IRREVOCABLE DOCUMENTARY LETTER OF CREDIT (SUBJECT TO UCP 600)",
            "LC NO: DB-DE-LC-2026-88412<br/>ISSUE DATE: 2026-11-14",
            st,
        ),
        Spacer(1, 7),
    ]

    mt_rows = [
        ["SWIFT TAG", "FIELD DESCRIPTION", "DETAILS"],
        ["27 / 40A", "Form of Documentary Credit", "IRREVOCABLE — SUBJECT TO UCP 600 (2007 REVISION, ICC PUB. 600)"],
        ["20", "Documentary Credit Number", "DB-DE-LC-2026-88412"],
        ["31C", "Date of Issue", "2026-11-14"],
        ["31D", "Date and Place of Expiry", "2026-12-31 — INDIA (NEGOTIATING BANK COUNTERS)"],
        ["50", "Applicant (Buyer)", "RheinMetallics GmbH, Waalhaven Oostzijde 148, 3087 BM Rotterdam, Netherlands"],
        ["59", "Beneficiary (Exporter)", "Sahyadri Precision Components Pvt. Ltd., Plot C-42, Chakan MIDC Phase II, Pune 410501, India"],
        ["32B", "Currency Code & Amount", "USD 142,500.00 (US DOLLARS ONE HUNDRED FORTY-TWO THOUSAND FIVE HUNDRED ONLY)"],
        ["39A", "Percentage Credit Amount Tolerance", "+/- 5.0% (MAX ALLOWED DRAWING: USD 149,625.00)"],
        ["41D", "Available With / By", "ANY BANK IN INDIA BY NEGOTIATION — AT SIGHT"],
        ["43P / 43T", "Partial Shipments / Transshipment", "PROHIBITED / ALLOWED"],
        ["44E", "Port of Loading / Airport of Departure", "Nhava Sheva (INNSA), India"],
        ["44F", "Port of Discharge / Airport of Destination", "Rotterdam (NLRTM), Netherlands"],
        ["44C", "Latest Date of Shipment", "2026-12-10"],
        ["45A", "Description of Goods & Services", "CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated | Qty: 1,500 PCS | ITC-HS Code: 8483.10.99 | Trade Term: CIF Rotterdam (Incoterms 2020)"],
        ["48", "Period for Presentation", "21 DAYS AFTER DATE OF SHIPMENT BUT WITHIN THE VALIDITY OF THE CREDIT"],
    ]

    formatted_rows = [mt_rows[0]]
    for tag, label, val in mt_rows[1:]:
        formatted_rows.append([Paragraph(f"<b>{tag}</b>", st["mono"]), Paragraph(f"<b>{label}</b>", st["body"]), Paragraph(val, st["body"])])

    tbl = Table(formatted_rows, colWidths=[22 * mm, 46 * mm, 112 * mm], repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 8),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, PAPER_TINT]),
                ("GRID", (0, 0), (-1, -1), 0.4, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(tbl)
    story.append(Spacer(1, 6))

    story.append(Paragraph("46A — DOCUMENTS REQUIRED", st["section"]))
    clauses_46a = [
        "1. Signed Commercial Invoice in 1 original and 3 copies quoting LC No. DB-DE-LC-2026-88412 and exact goods description.",
        "2. Full set (3/3) clean on board Ocean Bill of Lading consigned to order of Deutsche Bank AG, marked FREIGHT PREPAID, notify Applicant.",
        "3. Detailed Packing List showing package count, gross weight, and net weight matching Bill of Lading.",
        "4. Certificate of Origin issued by MCCIA Pune confirming Indian origin and ITC-HS 8483.10.99.",
    ]
    for c in clauses_46a:
        story.append(Paragraph(c, st["body"]))

    story.append(Paragraph("47A — ADDITIONAL CONDITIONS", st["section"]))
    clauses_47a = [
        "1. All presented documents must reference LC No. DB-DE-LC-2026-88412.",
        "2. Commercial Invoice description must correspond strictly with Field 45A per UCP 600 Art. 18(c).",
        "3. Discrepancy fee of USD 150.00 plus SWIFT cable charges will be deducted from proceeds for non-compliant presentations.",
        "4. Indian exporter must include mandatory DGFT RoDTEP scheme declaration on export invoice for ICEGATE compliance.",
    ]
    for c in clauses_47a:
        story.append(Paragraph(c, st["body"]))

    story.append(Spacer(1, 8))
    story.append(Paragraph("ISSUING BANK: Deutsche Bank AG, Taunusanlage 12, 60325 Frankfurt am Main, Germany | SWIFT: DEUTDEFFXXX", st["small"]))
    return _build_pdf("01_Letter_of_Credit.pdf", story)


def generate_commercial_invoice() -> Path:
    st = _styles()
    story: list[object] = [
        _header_banner(
            "COMMERCIAL INVOICE (EXPORT)",
            "SAHYADRI PRECISION COMPONENTS PVT. LTD. — CHAKAN MIDC PHASE II, PUNE 410501, INDIA",
            "INV NO: SPC/EXP/2026-27/0419<br/>DATE: 2026-12-11",
            st,
        ),
        Spacer(1, 7),
    ]

    meta = [
        [
            Paragraph(
                "<b>EXPORTER / SELLER:</b><br/>Sahyadri Precision Components Pvt. Ltd.<br/>"
                "Plot C-42, Chakan MIDC Phase II, Pune 410501, Maharashtra, India<br/>"
                "IEC: 3114008921 | GSTIN: 27AABCS8912K1Z4 | LUT ARN: AD270426009812K",
                st["body"],
            ),
            Paragraph(
                "<b>CONSIGNEE / BUYER:</b><br/>RheinMetallics GmbH<br/>"
                "Waalhaven Oostzijde 148, 3087 BM Rotterdam, Netherlands<br/>"
                "EORI: NL854920114",
                st["body"],
            ),
        ],
        [
            Paragraph(
                "<b>LC REFERENCE:</b> DB-DE-LC-2026-88412 (Dated 2026-11-14)<br/>"
                "<b>ISSUING BANK:</b> Deutsche Bank AG, Frankfurt am Main<br/>"
                "<b>TERMS OF DELIVERY:</b> CIF Rotterdam (Incoterms 2020)",
                st["body"],
            ),
            Paragraph(
                "<b>PORT OF LOADING:</b> Nhava Sheva (INNSA), India<br/>"
                "<b>PORT OF DISCHARGE:</b> Rotterdam (NLRTM), Netherlands<br/>"
                "<b>COUNTRY OF ORIGIN:</b> India | <b>CURRENCY:</b> USD",
                st["body"],
            ),
        ],
    ]
    meta_tbl = Table(meta, colWidths=[90 * mm, 90 * mm])
    meta_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 0), (-1, -1), PAPER_TINT),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(meta_tbl)
    story.append(Spacer(1, 9))

    # Deliberate Traps #3 and #4a baked cleanly into the invoice table:
    # - Omits "Grade EN24, Heat Treated"
    # - Lists ITC-HS 8483.10.91 instead of 8483.10.99
    items = [
        ["SR", "MARKS & NOS", "DESCRIPTION OF GOODS", "ITC-HS CODE", "QTY", "UNIT PRICE (USD)", "AMOUNT (USD)"],
        [
            "1",
            Paragraph("RM-RTM / 01-30<br/>CHAKAN-PUNE", st["mono"]),
            Paragraph(
                "<b>CNC Machined Alloy Steel Drive Shafts</b><br/>"
                "Part No. RM-DS-4402 | Packed in 30 Export Wooden Crates",
                st["body"],
            ),
            Paragraph("<b>8483.10.91</b>", st["mono"]),
            "1,500 PCS",
            "95.00",
            "142,500.00",
        ],
        ["", "", Paragraph("<b>TOTAL CIF ROTTERDAM VALUE (USD)</b>", st["body"]), "", "1,500 PCS", "", Paragraph("<b>USD 142,500.00</b>", st["body"])],
    ]
    item_tbl = Table(items, colWidths=[9 * mm, 26 * mm, 64 * mm, 22 * mm, 18 * mm, 20 * mm, 21 * mm])
    item_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 7.5),
                ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 1), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 2), (-1, 2), STRIPE),
                ("ALIGN", (4, 1), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(item_tbl)
    story.append(Spacer(1, 8))

    weights = [
        ["TOTAL PACKAGES", "NET WEIGHT", "GROSS WEIGHT", "PAYMENT TERMS"],
        ["30 Wooden Crates", "4,460.00 kg", "4,820.00 kg", "Irrevocable LC at Sight (DB-DE-LC-2026-88412)"],
    ]
    wt_tbl = Table(weights, colWidths=[38 * mm, 34 * mm, 34 * mm, 74 * mm])
    wt_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), STRIPE),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(wt_tbl)
    story.append(Spacer(1, 10))

    # Deliberate Trap #4b: Export declaration omits DGFT RoDTEP claim statement
    story.append(Paragraph("EXPORT DECLARATION", st["section"]))
    story.append(
        Paragraph(
            "We hereby declare that this invoice shows the actual price of the goods described and "
            "that all particulars are true and correct. Supply meant for export under LUT without "
            "payment of Integrated Tax (IGST).",
            st["body"],
        )
    )
    story.append(Spacer(1, 18))
    story.append(
        Paragraph(
            "For SAHYADRI PRECISION COMPONENTS PVT. LTD.<br/><br/>"
            "________________________________________<br/>"
            "Authorized Signatory — Export Documentation, Chakan MIDC, Pune",
            st["body"],
        )
    )
    return _build_pdf("02_Commercial_Invoice.pdf", story)


def generate_packing_list() -> Path:
    st = _styles()
    story: list[object] = [
        _header_banner(
            "EXPORT PACKING LIST",
            "SAHYADRI PRECISION COMPONENTS PVT. LTD. — CHAKAN MIDC PHASE II, PUNE 410501, INDIA",
            "PL NO: SPC/PL/2026-27/0419<br/>DATE: 2026-12-11",
            st,
        ),
        Spacer(1, 7),
    ]

    info = [
        [
            Paragraph(
                "<b>EXPORTER:</b> Sahyadri Precision Components Pvt. Ltd., Pune, India<br/>"
                "<b>CONSIGNEE:</b> RheinMetallics GmbH, Rotterdam, Netherlands<br/>"
                "<b>INVOICE REF:</b> SPC/EXP/2026-27/0419 | <b>LC REF:</b> DB-DE-LC-2026-88412",
                st["body"],
            ),
            Paragraph(
                "<b>PORT OF LOADING:</b> Nhava Sheva (INNSA), India<br/>"
                "<b>PORT OF DISCHARGE:</b> Rotterdam (NLRTM), Netherlands<br/>"
                "<b>ITC-HS CODE:</b> 8483.10.99",
                st["body"],
            ),
        ]
    ]
    info_tbl = Table(info, colWidths=[102 * mm, 78 * mm])
    info_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 0), (-1, -1), PAPER_TINT),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(info_tbl)
    story.append(Spacer(1, 8))

    rows = [
        ["CRATE NOS", "PACKAGE TYPE", "DESCRIPTION OF GOODS", "ITC-HS", "QTY", "NET WT (KG)", "GROSS WT (KG)"],
        [
            "01 to 15",
            "15 ISPM-15 Wooden Crates",
            Paragraph("CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated (Batch A)", st["body"]),
            "8483.10.99",
            "750 PCS",
            "2,230.00",
            "2,410.00",
        ],
        [
            "16 to 30",
            "15 ISPM-15 Wooden Crates",
            Paragraph("CNC Machined Alloy Steel Drive Shafts — Grade EN24, Heat Treated (Batch B)", st["body"]),
            "8483.10.99",
            "750 PCS",
            "2,230.00",
            "2,410.00",
        ],
        [
            Paragraph("<b>TOTAL</b>", st["body"]),
            Paragraph("<b>30 Wooden Crates</b>", st["body"]),
            Paragraph("<b>Total Fumigated Export Consignment (1x20' GP Container)</b>", st["body"]),
            Paragraph("<b>8483.10.99</b>", st["mono"]),
            Paragraph("<b>1,500 PCS</b>", st["body"]),
            Paragraph("<b>4,460.00 kg</b>", st["body"]),
            Paragraph("<b>4,820.00 kg</b>", st["body"]),
        ],
    ]
    tbl = Table(rows, colWidths=[18 * mm, 32 * mm, 56 * mm, 19 * mm, 17 * mm, 19 * mm, 19 * mm])
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 7.3),
                ("FONTSIZE", (0, 1), (-1, -1), 7.8),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 3), (-1, 3), STRIPE),
                ("ALIGN", (4, 1), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(tbl)
    story.append(Spacer(1, 10))
    story.append(
        Paragraph(
            "PACKING CERTIFICATION: All 30 wooden crates are heat-treated and stamped per ISPM-15 "
            "export phytosanitary standards. Dimensions per crate: 120 x 80 x 75 cm.",
            st["body"],
        )
    )
    return _build_pdf("03_Packing_List.pdf", story)


def generate_bill_of_lading() -> Path:
    st = _styles()
    story: list[object] = [
        _header_banner(
            "OCEAN BILL OF LADING — NEGOTIABLE (3/3 ORIGINALS)",
            "MAERSK LINE A/S — PORT TO PORT COMBINED TRANSPORT BILL OF LADING",
            "B/L NO: MAEU-INNSA-26120944<br/>FREIGHT PREPAID",
            st,
        ),
        Spacer(1, 7),
    ]

    parties = [
        [
            Paragraph(
                "<b>SHIPPER:</b><br/>Sahyadri Precision Components Pvt. Ltd.<br/>"
                "Plot C-42, Chakan MIDC Phase II, Pune 410501, India",
                st["body"],
            ),
            Paragraph(
                "<b>CONSIGNEE:</b><br/>TO THE ORDER OF DEUTSCHE BANK AG, FRANKFURT AM MAIN<br/>"
                "<b>NOTIFY PARTY:</b> RheinMetallics GmbH, Waalhaven Oostzijde 148, 3087 BM Rotterdam, NL",
                st["body"],
            ),
        ],
        [
            Paragraph(
                "<b>VESSEL & VOYAGE:</b> M/V MAERSK HORSBURGH / VOY 648W<br/>"
                "<b>PORT OF LOADING:</b> Nhava Sheva (INNSA), India",
                st["body"],
            ),
            Paragraph(
                "<b>PORT OF DISCHARGE:</b> Rotterdam (NLRTM), Netherlands<br/>"
                "<b>LC REFERENCE:</b> DB-DE-LC-2026-88412",
                st["body"],
            ),
        ],
    ]
    p_tbl = Table(parties, colWidths=[85 * mm, 95 * mm])
    p_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 0), (-1, -1), PAPER_TINT),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(p_tbl)
    story.append(Spacer(1, 8))

    # Deliberate Trap #2: Gross weight 4,680.00 kg vs Packing List 4,820.00 kg (140 kg delta)
    cargo = [
        ["CONTAINER / SEAL NO", "NO. OF PACKAGES", "DESCRIPTION OF PACKAGES AND GOODS", "GROSS WEIGHT", "MEASUREMENT"],
        [
            Paragraph("MSKU 481920-4<br/>20' GP FCL/FCL<br/>SEAL: IN882104", st["mono"]),
            Paragraph("<b>30 Wooden Crates</b><br/>(STC 1,500 PCS)", st["body"]),
            Paragraph(
                "CNC Machined Alloy Steel Drive Shafts (Grade EN24, Heat Treated)<br/>"
                "ITC-HS: 8483.10.99 | Inv: SPC/EXP/2026-27/0419<br/>"
                "<b>CLEAN ON BOARD · FREIGHT PREPAID</b>",
                st["body"],
            ),
            Paragraph("<b>4,680.00 KGS</b>", st["mono"]),
            "21.60 CBM",
        ],
    ]
    c_tbl = Table(cargo, colWidths=[34 * mm, 29 * mm, 71 * mm, 26 * mm, 20 * mm])
    c_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, 0), 7.5),
                ("FONTSIZE", (0, 1), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(c_tbl)
    story.append(Spacer(1, 10))

    # Deliberate Trap #1: Shipped on Board Date 2026-12-12 vs LC Latest Shipment Date 2026-12-10
    stamp = [
        [
            Paragraph(
                "<b>SHIPPED ON BOARD DATE:</b> 2026-12-12<br/>"
                "<b>PLACE & DATE OF ISSUE:</b> MUMBAI, INDIA — 2026-12-12",
                st["mono"],
            ),
            Paragraph(
                "<b>FREIGHT & CHARGES:</b> FREIGHT PREPAID<br/>"
                "<b>NUMBER OF ORIGINAL B/Ls:</b> THREE (3)",
                st["mono"],
            ),
        ]
    ]
    s_tbl = Table(stamp, colWidths=[90 * mm, 90 * mm])
    s_tbl.setStyle(
        TableStyle(
            [
                ("BOX", (0, 0), (-1, -1), 1.2, NAVY),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, BORDER),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FFFBEB")),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    story.append(s_tbl)
    story.append(Spacer(1, 12))
    story.append(Paragraph("SIGNED AS AGENT FOR THE CARRIER — MAERSK LINE INDIA PVT. LTD., NHAVA SHEVA (INNSA)", st["small"]))
    return _build_pdf("04_Bill_of_Lading.pdf", story)


def generate_all_samples() -> list[Path]:
    """Generate all 4 Pune export trade PDFs and return their paths."""
    return [
        generate_letter_of_credit(),
        generate_commercial_invoice(),
        generate_packing_list(),
        generate_bill_of_lading(),
    ]


if __name__ == "__main__":
    paths = generate_all_samples()
    for p in paths:
        print(f"Generated: {p} ({p.stat().st_size:,} bytes)")
