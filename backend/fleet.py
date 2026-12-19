"""Zero-cost SQLite multi-shipment fleet store for Exporters (Sellers) & Importers (Buyers).

Feature overview & use cases:
- Enables exporters shipping multiple containers per month and importers managing concurrent
  inbound purchase orders to monitor, filter, create, advance, and inspect an entire fleet
  without external database costs.
- Persists user-owned shipments in SQLite (`fleet_shipments` with `ON DELETE CASCADE` on
  `users.id` so DPDP/GDPR account erasure cleans every row automatically).
- Serves a read-only 5-shipment starter fleet to unauthenticated guests while auto-seeding
  an editable personal fleet on first sign-in for every authenticated ClearPort account.
"""

from __future__ import annotations

import secrets
import sqlite3
import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Optional

from backend.auth import NotFoundError, _DB_LOCK, _connect, get_db_path, init_auth_db
from backend.config import configure_logging
from backend.schemas import (
    FleetShipment,
    FleetShipmentCreateRequest,
    FleetShipmentUpdateRequest,
    FleetSummaryResponse,
)

logger = configure_logging()

MAX_FLEET_SHIPMENTS_PER_USER = 40
_FLEET_INITIALIZED_PATHS: set[str] = set()

PORT_LABEL_MAP: dict[str, str] = {
    "INNSA": "Nhava Sheva (INNSA), India",
    "INMUN": "Mundra (INMUN), India",
    "INMAA": "Chennai (INMAA), India",
    "NLRTM": "Rotterdam (NLRTM), Netherlands",
    "DEHAM": "Hamburg (DEHAM), Germany",
    "USNYC": "New York (USNYC), USA",
    "AEDXB": "Jebel Ali (AEDXB), UAE",
    "SGSIN": "Singapore (SGSIN), Singapore",
}

DEFAULT_SEED_SHIPMENTS: list[dict[str, object]] = [
    {
        "seed_key": "shp-8841",
        "shipment_code": "SHP-26-8841",
        "cargo_title": "CNC Machined Alloy Steel Drive Shafts (Grade EN24)",
        "counterparty": "RheinMetallics GmbH",
        "factory_location": "Chakan MIDC, Pune",
        "origin_code": "INNSA",
        "dest_code": "NLRTM",
        "corridor_id": "INNSA-NLRTM",
        "container_number": "MSKU 904821 4",
        "vessel_name": "MV Maersk Sentosa",
        "lc_number": "DB-DE-LC-2026-88412",
        "incoterm": "CIF",
        "hs_code": "8483.10.99",
        "value_usd": Decimal("142500.00"),
        "packages": 30,
        "pl_gross_kg": Decimal("4820.00"),
        "bl_gross_kg": Decimal("4680.00"),
        "current_stage_idx": 1,
        "status": "ACTION_REQUIRED",
        "readiness_pct": 64,
        "savings_usd": Decimal("3325.00"),
        "discrepancy_count": 4,
        "etd_date": "2026-12-12",
        "eta_date": "2027-01-03",
        "risk_headline": "Late B/L date, 140 kg SOLAS VGM gap, HS mismatch & missing RoDTEP clause",
        "is_linked_sample": True,
    },
    {
        "seed_key": "shp-8854",
        "shipment_code": "SHP-26-8854",
        "cargo_title": "Precision Planetary Gearboxes (Industrial Series)",
        "counterparty": "NordWerk Antriebstechnik AG",
        "factory_location": "Sanand GIDC, Gujarat",
        "origin_code": "INMUN",
        "dest_code": "DEHAM",
        "corridor_id": "INMUN-DEHAM",
        "container_number": "HLXU 448210 9",
        "vessel_name": "MV Berlin Express",
        "lc_number": "CBK-DE-LC-2026-90418",
        "incoterm": "CIF",
        "hs_code": "8483.40.00",
        "value_usd": Decimal("218000.00"),
        "packages": 24,
        "pl_gross_kg": Decimal("6140.00"),
        "bl_gross_kg": Decimal("6140.00"),
        "current_stage_idx": 4,
        "status": "IN_TRANSIT",
        "readiness_pct": 94,
        "savings_usd": Decimal("4180.00"),
        "discrepancy_count": 0,
        "etd_date": "2026-12-08",
        "eta_date": "2027-01-02",
        "risk_headline": "Suez transit watch active — Cape reroute contingency modeled (+12d)",
        "is_linked_sample": False,
    },
    {
        "seed_key": "shp-8862",
        "shipment_code": "SHP-26-8862",
        "cargo_title": "High-Pressure Hydraulic Control Valves",
        "counterparty": "Al-Futtaim Industrial Trading LLC",
        "factory_location": "Pimpri Industrial Belt, Pune",
        "origin_code": "INNSA",
        "dest_code": "AEDXB",
        "corridor_id": "INNSA-AEDXB",
        "container_number": "CMAU 731904 2",
        "vessel_name": "MV CMA CGM Gulf Star",
        "lc_number": "ENBD-AE-LC-2026-55109",
        "incoterm": "FOB",
        "hs_code": "8481.20.00",
        "value_usd": Decimal("86400.00"),
        "packages": 18,
        "pl_gross_kg": Decimal("3290.00"),
        "bl_gross_kg": Decimal("3290.00"),
        "current_stage_idx": 1,
        "status": "ACTION_REQUIRED",
        "readiness_pct": 72,
        "savings_usd": Decimal("1490.00"),
        "discrepancy_count": 1,
        "etd_date": "2026-12-23",
        "eta_date": "2026-12-27",
        "risk_headline": "At factory loading bay — RFID e-seal & RoDTEP invoice clause pending before JNPT gate-in",
        "is_linked_sample": False,
    },
    {
        "seed_key": "shp-8870",
        "shipment_code": "SHP-26-8870",
        "cargo_title": "Forged Heavy-Duty Crankshaft Assemblies",
        "counterparty": "Midwest Drivetrain Systems Inc.",
        "factory_location": "Rajkot Engineering Zone, Gujarat",
        "origin_code": "INMUN",
        "dest_code": "USNYC",
        "corridor_id": "INMUN-USNYC",
        "container_number": "MSCU 558219 0",
        "vessel_name": "MV MSC Isabella",
        "lc_number": "JPMC-US-LC-2026-77301",
        "incoterm": "CFR",
        "hs_code": "8483.10.10",
        "value_usd": Decimal("312000.00"),
        "packages": 36,
        "pl_gross_kg": Decimal("8950.00"),
        "bl_gross_kg": Decimal("8950.00"),
        "current_stage_idx": 2,
        "status": "IN_TRANSIT",
        "readiness_pct": 88,
        "savings_usd": Decimal("3840.00"),
        "discrepancy_count": 0,
        "etd_date": "2026-12-21",
        "eta_date": "2027-01-16",
        "risk_headline": "ICEGATE Shipping Bill filed — Let Export Order & 14-day US free time confirmed",
        "is_linked_sample": False,
    },
    {
        "seed_key": "shp-8819",
        "shipment_code": "SHP-26-8819",
        "cargo_title": "EV Motor Stator Core Laminations",
        "counterparty": "Pacific Mobility Assemblies Pte. Ltd.",
        "factory_location": "Oragadam Auto Corridor, Chennai",
        "origin_code": "INMAA",
        "dest_code": "SGSIN",
        "corridor_id": "INMAA-SGSIN",
        "container_number": "ONEU 612480 5",
        "vessel_name": "MV ONE Apus",
        "lc_number": "DBS-SG-LC-2026-41902",
        "incoterm": "CIF",
        "hs_code": "8503.00.90",
        "value_usd": Decimal("194000.00"),
        "packages": 28,
        "pl_gross_kg": Decimal("5410.00"),
        "bl_gross_kg": Decimal("5410.00"),
        "current_stage_idx": 6,
        "status": "CLEARED",
        "readiness_pct": 100,
        "savings_usd": Decimal("2415.00"),
        "discrepancy_count": 0,
        "etd_date": "2026-11-29",
        "eta_date": "2026-12-09",
        "risk_headline": "Discharged cleanly at Singapore — 22/22 LC checks cleared, RBI EDPMS e-BRC ready",
        "is_linked_sample": False,
    },
]


def _iso_utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _resolve_corridor_id(origin_code: str, dest_code: str) -> str:
    exact = f"{origin_code}-{dest_code}"
    if exact in {
        "INNSA-NLRTM",
        "INMUN-DEHAM",
        "INMAA-DEHAM",
        "INMUN-USNYC",
        "INNSA-AEDXB",
        "INNSA-SGSIN",
        "INMAA-SGSIN",
    }:
        return exact
    if dest_code == "USNYC":
        return "INMUN-USNYC"
    if dest_code == "DEHAM":
        return "INMAA-DEHAM" if origin_code == "INMAA" else "INMUN-DEHAM"
    if dest_code == "AEDXB":
        return "INNSA-AEDXB"
    if dest_code == "SGSIN":
        return "INMAA-SGSIN" if origin_code == "INMAA" else "INNSA-SGSIN"
    return "INNSA-NLRTM"


def init_fleet_db() -> None:
    """Create SQLite fleet tables idempotently alongside the ClearPort auth schema."""
    init_auth_db()
    db_key = str(get_db_path().resolve())
    with _DB_LOCK:
        if db_key in _FLEET_INITIALIZED_PATHS and Path(db_key).exists():
            return
        with _connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS fleet_shipments (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    shipment_code TEXT NOT NULL,
                    direction TEXT NOT NULL DEFAULT 'outbound',
                    cargo_title TEXT NOT NULL,
                    counterparty TEXT NOT NULL,
                    factory_location TEXT NOT NULL,
                    origin_port TEXT NOT NULL,
                    origin_code TEXT NOT NULL,
                    dest_port TEXT NOT NULL,
                    dest_code TEXT NOT NULL,
                    corridor_id TEXT NOT NULL,
                    container_number TEXT NOT NULL,
                    vessel_name TEXT NOT NULL,
                    lc_number TEXT NOT NULL,
                    incoterm TEXT NOT NULL DEFAULT 'CIF',
                    hs_code TEXT NOT NULL DEFAULT '8483.10.99',
                    value_usd TEXT NOT NULL,
                    packages INTEGER NOT NULL DEFAULT 30,
                    pl_gross_kg TEXT NOT NULL,
                    bl_gross_kg TEXT NOT NULL,
                    current_stage_idx INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'IN_TRANSIT',
                    readiness_pct INTEGER NOT NULL DEFAULT 80,
                    savings_usd TEXT NOT NULL DEFAULT '0',
                    discrepancy_count INTEGER NOT NULL DEFAULT 0,
                    etd_date TEXT NOT NULL,
                    eta_date TEXT NOT NULL,
                    risk_headline TEXT NOT NULL DEFAULT '',
                    is_linked_sample INTEGER NOT NULL DEFAULT 0,
                    created_at_utc TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_fleet_user_created
                    ON fleet_shipments(user_id, created_at_utc DESC);

                CREATE TABLE IF NOT EXISTS fleet_seed_markers (
                    user_id TEXT PRIMARY KEY,
                    seeded_at_utc TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                """
            )
            conn.commit()
        _FLEET_INITIALIZED_PATHS.add(db_key)
        logger.info("SQLite multi-shipment fleet tables initialized at %s", db_key)


def _row_to_shipment(row: sqlite3.Row) -> FleetShipment:
    return FleetShipment(
        id=row["id"],
        shipment_code=row["shipment_code"],
        direction=row["direction"],
        cargo_title=row["cargo_title"],
        counterparty=row["counterparty"],
        factory_location=row["factory_location"],
        origin_port=row["origin_port"],
        origin_code=row["origin_code"],
        dest_port=row["dest_port"],
        dest_code=row["dest_code"],
        corridor_id=row["corridor_id"],
        container_number=row["container_number"],
        vessel_name=row["vessel_name"],
        lc_number=row["lc_number"],
        incoterm=row["incoterm"],
        hs_code=row["hs_code"],
        value_usd=Decimal(str(row["value_usd"])),
        packages=int(row["packages"]),
        pl_gross_kg=Decimal(str(row["pl_gross_kg"])),
        bl_gross_kg=Decimal(str(row["bl_gross_kg"])),
        current_stage_idx=int(row["current_stage_idx"]),
        status=row["status"],
        readiness_pct=int(row["readiness_pct"]),
        savings_usd=Decimal(str(row["savings_usd"])),
        discrepancy_count=int(row["discrepancy_count"]),
        etd_date=row["etd_date"],
        eta_date=row["eta_date"],
        risk_headline=row["risk_headline"],
        is_linked_sample=bool(row["is_linked_sample"]),
        created_at_utc=row["created_at_utc"],
    )


def _build_seed_models(direction: str = "outbound") -> list[FleetShipment]:
    now_iso = _iso_utc()
    out: list[FleetShipment] = []
    for item in DEFAULT_SEED_SHIPMENTS:
        o_code = str(item["origin_code"])
        d_code = str(item["dest_code"])
        out.append(
            FleetShipment(
                id=str(item["seed_key"]),
                shipment_code=str(item["shipment_code"]),
                direction="inbound" if direction == "inbound" else "outbound",
                cargo_title=str(item["cargo_title"]),
                counterparty=str(item["counterparty"]),
                factory_location=str(item["factory_location"]),
                origin_port=PORT_LABEL_MAP.get(o_code, o_code),
                origin_code=o_code,
                dest_port=PORT_LABEL_MAP.get(d_code, d_code),
                dest_code=d_code,
                corridor_id=str(item["corridor_id"]),
                container_number=str(item["container_number"]),
                vessel_name=str(item["vessel_name"]),
                lc_number=str(item["lc_number"]),
                incoterm=str(item["incoterm"]),  # type: ignore[arg-type]
                hs_code=str(item["hs_code"]),
                value_usd=Decimal(str(item["value_usd"])),
                packages=int(item["packages"]),
                pl_gross_kg=Decimal(str(item["pl_gross_kg"])),
                bl_gross_kg=Decimal(str(item["bl_gross_kg"])),
                current_stage_idx=int(item["current_stage_idx"]),
                status=str(item["status"]),  # type: ignore[arg-type]
                readiness_pct=int(item["readiness_pct"]),
                savings_usd=Decimal(str(item["savings_usd"])),
                discrepancy_count=int(item["discrepancy_count"]),
                etd_date=str(item["etd_date"]),
                eta_date=str(item["eta_date"]),
                risk_headline=str(item["risk_headline"]),
                is_linked_sample=bool(item["is_linked_sample"]),
                created_at_utc=now_iso,
            )
        )
    return out


def _seed_user_fleet_locked(conn: sqlite3.Connection, user_id: str, trade_role: str) -> None:
    """Atomically claim the seed marker before inserting starter shipments (safe under multi-worker concurrency)."""
    now_iso = _iso_utc()
    cur = conn.execute(
        "INSERT OR IGNORE INTO fleet_seed_markers (user_id, seeded_at_utc) VALUES (?, ?)",
        (user_id, now_iso),
    )
    if cur.rowcount == 0:
        return
    direction = "inbound" if trade_role == "buyer" else "outbound"
    for item in DEFAULT_SEED_SHIPMENTS:
        o_code = str(item["origin_code"])
        d_code = str(item["dest_code"])
        conn.execute(
            """
            INSERT INTO fleet_shipments (
                id, user_id, shipment_code, direction, cargo_title, counterparty,
                factory_location, origin_port, origin_code, dest_port, dest_code,
                corridor_id, container_number, vessel_name, lc_number, incoterm,
                hs_code, value_usd, packages, pl_gross_kg, bl_gross_kg,
                current_stage_idx, status, readiness_pct, savings_usd,
                discrepancy_count, etd_date, eta_date, risk_headline,
                is_linked_sample, created_at_utc
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                user_id,
                str(item["shipment_code"]),
                direction,
                str(item["cargo_title"]),
                str(item["counterparty"]),
                str(item["factory_location"]),
                PORT_LABEL_MAP.get(o_code, o_code),
                o_code,
                PORT_LABEL_MAP.get(d_code, d_code),
                d_code,
                str(item["corridor_id"]),
                str(item["container_number"]),
                str(item["vessel_name"]),
                str(item["lc_number"]),
                str(item["incoterm"]),
                str(item["hs_code"]),
                str(item["value_usd"]),
                int(item["packages"]),
                str(item["pl_gross_kg"]),
                str(item["bl_gross_kg"]),
                int(item["current_stage_idx"]),
                str(item["status"]),
                int(item["readiness_pct"]),
                str(item["savings_usd"]),
                int(item["discrepancy_count"]),
                str(item["etd_date"]),
                str(item["eta_date"]),
                str(item["risk_headline"]),
                1 if item["is_linked_sample"] else 0,
                now_iso,
            ),
        )


def _summarize_fleet(shipments: list[FleetShipment], is_persisted: bool) -> FleetSummaryResponse:
    total = len(shipments)
    action_cnt = sum(1 for s in shipments if s.status == "ACTION_REQUIRED")
    transit_cnt = sum(1 for s in shipments if s.status == "IN_TRANSIT")
    cleared_cnt = sum(1 for s in shipments if s.status == "CLEARED")
    total_val = sum((Decimal(str(s.value_usd)) for s in shipments), Decimal("0")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    total_sav = sum((Decimal(str(s.savings_usd)) for s in shipments), Decimal("0")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    avg_ready = round(sum(s.readiness_pct for s in shipments) / total) if total > 0 else 0
    return FleetSummaryResponse(
        total_shipments=total,
        action_required_count=action_cnt,
        in_transit_count=transit_cnt,
        cleared_count=cleared_cnt,
        total_value_usd=total_val,
        total_savings_usd=total_sav,
        avg_readiness_pct=avg_ready,
        is_persisted=is_persisted,
        shipments=shipments,
    )


def list_fleet_shipments(
    user_id: Optional[str] = None,
    trade_role: str = "seller",
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
) -> FleetSummaryResponse:
    """List multi-shipment fleet rows and monthly KPI aggregates for guest preview or signed-in user."""
    init_fleet_db()
    if user_id is None:
        direction = "inbound" if trade_role == "buyer" else "outbound"
        all_rows = _build_seed_models(direction=direction)
        is_persisted = False
    else:
        with _DB_LOCK:
            with _connect() as conn:
                _seed_user_fleet_locked(conn, user_id, trade_role)
                conn.commit()
                rows = conn.execute(
                    """
                    SELECT * FROM fleet_shipments
                    WHERE user_id = ?
                    ORDER BY is_linked_sample DESC, created_at_utc DESC, rowid ASC
                    LIMIT ?
                    """,
                    (user_id, MAX_FLEET_SHIPMENTS_PER_USER),
                ).fetchall()
                all_rows = [_row_to_shipment(r) for r in rows]
        is_persisted = True

    filtered = all_rows
    if status_filter and status_filter.upper() in {"ACTION_REQUIRED", "IN_TRANSIT", "CLEARED"}:
        sf = status_filter.upper()
        filtered = [s for s in filtered if s.status == sf]
    if search and search.strip():
        q = search.strip().lower()
        filtered = [
            s
            for s in filtered
            if q in s.shipment_code.lower()
            or q in s.cargo_title.lower()
            or q in s.counterparty.lower()
            or q in s.container_number.lower()
            or q in s.lc_number.lower()
            or q in s.origin_code.lower()
            or q in s.dest_code.lower()
        ]

    return _summarize_fleet(filtered, is_persisted=is_persisted)


def create_fleet_shipment(user_id: str, payload: FleetShipmentCreateRequest) -> FleetShipment:
    """Persist a new outbound or inbound shipment in the authenticated user's SQLite fleet."""
    init_fleet_db()
    shipment_id = str(uuid.uuid4())
    code_num = secrets.randbelow(9000) + 1000
    shipment_code = f"SHP-26-{code_num}"
    origin_port = PORT_LABEL_MAP.get(payload.origin_code, payload.origin_code)
    dest_port = PORT_LABEL_MAP.get(payload.dest_code, payload.dest_code)
    corridor_id = _resolve_corridor_id(payload.origin_code, payload.dest_code)
    bl_wt = payload.bl_gross_kg if payload.bl_gross_kg is not None else payload.pl_gross_kg
    wt_mismatch = abs(Decimal(str(payload.pl_gross_kg)) - Decimal(str(bl_wt))) > Decimal("0.5")
    stage = int(payload.current_stage_idx)
    status = "CLEARED" if stage == 6 and not wt_mismatch else ("ACTION_REQUIRED" if wt_mismatch else "IN_TRANSIT")
    readiness = 100 if status == "CLEARED" else (68 if wt_mismatch else min(95, 58 + stage * 7))
    # Deterministic conservative RoDTEP (~1%) + bank fee savings estimate
    est_savings = (Decimal(str(payload.value_usd)) * Decimal("0.0115") + Decimal("350")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    risk_headline = (
        f"SOLAS VGM delta of {abs(Decimal(str(payload.pl_gross_kg)) - Decimal(str(bl_wt))).quantize(Decimal('0.1'))} kg between Packing List and B/L"
        if wt_mismatch
        else f"Pre-flight tracking active from {payload.factory_location} via {payload.origin_code} -> {payload.dest_code}"
    )
    now_iso = _iso_utc()

    with _DB_LOCK:
        with _connect() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO fleet_seed_markers (user_id, seeded_at_utc) VALUES (?, ?)",
                (user_id, now_iso),
            )
            conn.execute(
                """
                INSERT INTO fleet_shipments (
                    id, user_id, shipment_code, direction, cargo_title, counterparty,
                    factory_location, origin_port, origin_code, dest_port, dest_code,
                    corridor_id, container_number, vessel_name, lc_number, incoterm,
                    hs_code, value_usd, packages, pl_gross_kg, bl_gross_kg,
                    current_stage_idx, status, readiness_pct, savings_usd,
                    discrepancy_count, etd_date, eta_date, risk_headline,
                    is_linked_sample, created_at_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    shipment_id,
                    user_id,
                    shipment_code,
                    payload.direction,
                    payload.cargo_title,
                    payload.counterparty,
                    payload.factory_location,
                    origin_port,
                    payload.origin_code,
                    dest_port,
                    payload.dest_code,
                    corridor_id,
                    payload.container_number,
                    payload.vessel_name,
                    payload.lc_number,
                    payload.incoterm,
                    payload.hs_code,
                    str(payload.value_usd),
                    int(payload.packages),
                    str(payload.pl_gross_kg),
                    str(bl_wt),
                    stage,
                    status,
                    readiness,
                    str(est_savings),
                    1 if wt_mismatch else 0,
                    payload.etd_date,
                    payload.eta_date,
                    risk_headline,
                    now_iso,
                ),
            )
            conn.execute(
                """
                DELETE FROM fleet_shipments
                WHERE user_id = ? AND id NOT IN (
                    SELECT id FROM fleet_shipments
                    WHERE user_id = ?
                    ORDER BY created_at_utc DESC, rowid DESC
                    LIMIT ?
                )
                """,
                (user_id, user_id, MAX_FLEET_SHIPMENTS_PER_USER),
            )
            row = conn.execute(
                "SELECT * FROM fleet_shipments WHERE id = ? AND user_id = ?",
                (shipment_id, user_id),
            ).fetchone()
            conn.commit()
            return _row_to_shipment(row)


def update_fleet_shipment(
    user_id: str, shipment_id: str, patch: FleetShipmentUpdateRequest
) -> FleetShipment:
    """Update a user-owned fleet shipment stage, status, readiness, or verified weight."""
    init_fleet_db()
    updates: list[str] = []
    params: list[object] = []

    if patch.current_stage_idx is not None:
        updates.append("current_stage_idx = ?")
        params.append(int(patch.current_stage_idx))
    if patch.status is not None:
        updates.append("status = ?")
        params.append(patch.status)
    if patch.readiness_pct is not None:
        updates.append("readiness_pct = ?")
        params.append(int(patch.readiness_pct))
    if patch.bl_gross_kg is not None:
        updates.append("bl_gross_kg = ?")
        params.append(str(patch.bl_gross_kg))
    if patch.discrepancy_count is not None:
        updates.append("discrepancy_count = ?")
        params.append(int(patch.discrepancy_count))
    if patch.risk_headline is not None:
        updates.append("risk_headline = ?")
        params.append(patch.risk_headline)

    with _DB_LOCK:
        with _connect() as conn:
            existing = conn.execute(
                "SELECT * FROM fleet_shipments WHERE id = ? AND user_id = ?",
                (shipment_id, user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError("Fleet shipment not found.")
            if updates:
                params.extend([shipment_id, user_id])
                conn.execute(
                    f"UPDATE fleet_shipments SET {', '.join(updates)} WHERE id = ? AND user_id = ?",
                    tuple(params),
                )
                conn.commit()
            row = conn.execute(
                "SELECT * FROM fleet_shipments WHERE id = ? AND user_id = ?",
                (shipment_id, user_id),
            ).fetchone()
            return _row_to_shipment(row)


def delete_fleet_shipment(user_id: str, shipment_id: str) -> None:
    """Delete a user-owned fleet shipment, or raise NotFoundError."""
    init_fleet_db()
    with _DB_LOCK:
        with _connect() as conn:
            cur = conn.execute(
                "DELETE FROM fleet_shipments WHERE id = ? AND user_id = ?",
                (shipment_id, user_id),
            )
            conn.commit()
            if cur.rowcount == 0:
                raise NotFoundError("Fleet shipment not found.")
