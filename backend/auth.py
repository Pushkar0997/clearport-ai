"""Zero-cost SQLite authentication, personalized trade profiles, and saved audit workspaces.

Feature overview & use cases:
- 100% Python stdlib (`sqlite3`, `hashlib.scrypt`, `hmac`, `secrets`) — zero paid auth
  providers, zero external database costs, works locally and in Cloud Run containers.
- Supports account creation (`register_user`), sign-in (`authenticate_user`), 1-click
  pre-seeded Demo Account sign-in (`login_demo_account`), session lookup/revocation,
  profile preference updates, and ownership-checked saved shipment audits.
- Stores only salted `scrypt` password hashes and SHA-256 hashes of session tokens so
  neither raw passwords nor raw bearer/cookie tokens are ever persisted or logged.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import tempfile
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Iterator, Optional

from backend.config import BASE_DIR, configure_logging
from backend.schemas import (
    AuditReport,
    ProfileUpdateRequest,
    RegisterRequest,
    SavedAuditDetail,
    SavedAuditSummary,
    UserProfile,
)

logger = configure_logging()

SESSION_COOKIE_NAME = "clearport_session"
SESSION_TTL_DAYS = 7
MAX_SAVED_AUDITS_PER_USER = 25

DEMO_USER_EMAIL = "demo@sahyadriexports.in"
DEMO_USER_NAME = "Aarav Kulkarni"
DEMO_USER_COMPANY = "Sahyadri Precision Components Pvt. Ltd."
DEMO_USER_CORRIDOR = "Nhava Sheva (INNSA) to Rotterdam (NLRTM)"
DEMO_USER_FOCUS = [
    "Prevent LC Bank Rejections",
    "Recover RoDTEP & Duty Savings",
    "Monitor Port & Route Delays",
]

_DB_LOCK = threading.RLock()
_INITIALIZED_PATHS: set[str] = set()


class AuthError(RuntimeError):
    """Base error raised for authentication or workspace persistence failures."""


class DuplicateEmailError(AuthError):
    """Raised when registering an email address that already exists."""


class InvalidCredentialsError(AuthError):
    """Raised when email or password verification fails."""


class NotFoundError(AuthError):
    """Raised when a requested workspace audit does not exist or belongs to another user."""


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_utc(dt: Optional[datetime] = None) -> str:
    return (dt or _utc_now()).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_db_path() -> Path:
    """Resolve the SQLite file path from CLEARPORT_DB_PATH, using /tmp on read-only serverless hosts."""
    configured = os.getenv("CLEARPORT_DB_PATH", "").strip()
    if configured:
        target = Path(configured)
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    if os.getenv("VERCEL"):
        fallback = Path(tempfile.gettempdir()) / "clearport.db"
        fallback.parent.mkdir(parents=True, exist_ok=True)
        return fallback

    preferred = BASE_DIR / "data" / "clearport.db"
    try:
        preferred.parent.mkdir(parents=True, exist_ok=True)
        return preferred
    except OSError:
        fallback = Path(tempfile.gettempdir()) / "clearport.db"
        fallback.parent.mkdir(parents=True, exist_ok=True)
        return fallback


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    """Open an isolated SQLite connection, committing on success and always closing on exit."""
    db_path = get_db_path()
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


_DUMMY_SCRYPT_HASH = "scrypt$" + ("00" * 16) + "$" + ("00" * 32)


def _hash_password(password: str, salt: Optional[bytes] = None) -> str:
    """Derive a memory-hard scrypt password hash (`scrypt$salt_hex$digest_hex`)."""
    raw_salt = salt if salt is not None else secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=raw_salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${raw_salt.hex()}${digest.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against its stored scrypt hash in constant time."""
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
    except ValueError:
        return False
    candidate = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return hmac.compare_digest(candidate, expected)


def _hash_session_token(raw_token: str) -> str:
    """Store only the SHA-256 digest of session tokens in SQLite."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def init_auth_db() -> None:
    """Create SQLite tables idempotently and ensure the built-in Demo Account exists."""
    db_key = str(get_db_path().resolve())
    with _DB_LOCK:
        if db_key in _INITIALIZED_PATHS and Path(db_key).exists():
            return
        with _connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    full_name TEXT NOT NULL,
                    company_name TEXT NOT NULL,
                    trade_role TEXT NOT NULL DEFAULT 'seller',
                    focus_areas_json TEXT NOT NULL DEFAULT '[]',
                    default_corridor TEXT NOT NULL DEFAULT 'Nhava Sheva (INNSA) to Rotterdam (NLRTM)',
                    preferred_currency TEXT NOT NULL DEFAULT 'USD',
                    is_demo INTEGER NOT NULL DEFAULT 0,
                    created_at_utc TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    expires_at_utc TEXT NOT NULL,
                    created_at_utc TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

                CREATE TABLE IF NOT EXISTS saved_audits (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    lc_number TEXT NOT NULL,
                    status TEXT NOT NULL,
                    discrepancy_count INTEGER NOT NULL,
                    exposure_usd TEXT NOT NULL,
                    report_json TEXT NOT NULL,
                    created_at_utc TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_saved_audits_user_created
                    ON saved_audits(user_id, created_at_utc DESC);
                """
            )
            existing_demo = conn.execute(
                "SELECT id FROM users WHERE email = ?", (DEMO_USER_EMAIL,)
            ).fetchone()
            if existing_demo is None:
                demo_secret = secrets.token_urlsafe(24)
                conn.execute(
                    """
                    INSERT INTO users (
                        id, email, password_hash, full_name, company_name,
                        trade_role, focus_areas_json, default_corridor,
                        preferred_currency, is_demo, created_at_utc
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        DEMO_USER_EMAIL,
                        _hash_password(demo_secret),
                        DEMO_USER_NAME,
                        DEMO_USER_COMPANY,
                        "seller",
                        json.dumps(DEMO_USER_FOCUS),
                        DEMO_USER_CORRIDOR,
                        "USD",
                        _iso_utc(),
                    ),
                )
            conn.commit()
        _INITIALIZED_PATHS.add(db_key)
        logger.info("SQLite auth & workspace database initialized at %s", db_key)


def _row_to_profile(row: sqlite3.Row) -> UserProfile:
    try:
        focus = json.loads(row["focus_areas_json"])
        if not isinstance(focus, list):
            focus = []
    except (TypeError, ValueError):
        focus = []
    return UserProfile(
        id=row["id"],
        email=row["email"],
        full_name=row["full_name"],
        company_name=row["company_name"],
        trade_role=row["trade_role"],
        focus_areas=[str(item).strip()[:80] for item in focus if str(item).strip()][:8],
        default_corridor=row["default_corridor"],
        preferred_currency=row["preferred_currency"],
        is_demo=bool(row["is_demo"]),
        created_at_utc=row["created_at_utc"],
    )


def _create_session_locked(conn: sqlite3.Connection, user_id: str) -> str:
    raw_token = secrets.token_urlsafe(32)
    now = _utc_now()
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    conn.execute("DELETE FROM sessions WHERE expires_at_utc < ?", (_iso_utc(now),))
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at_utc, created_at_utc) VALUES (?, ?, ?, ?)",
        (_hash_session_token(raw_token), user_id, _iso_utc(expires), _iso_utc(now)),
    )
    return raw_token


def _sanitize_focus_areas(items: list[str]) -> list[str]:
    clean: list[str] = []
    seen: set[str] = set()
    for raw in items:
        item = str(raw or "").strip()[:80]
        if item and item.lower() not in seen:
            seen.add(item.lower())
            clean.append(item)
        if len(clean) >= 8:
            break
    return clean


def register_user(payload: RegisterRequest) -> tuple[UserProfile, str]:
    """Create a new ClearPort account in SQLite and return `(UserProfile, raw_session_token)`."""
    init_auth_db()
    user_id = str(uuid.uuid4())
    focus_clean = _sanitize_focus_areas(payload.focus_areas)
    pw_hash = _hash_password(payload.password)
    now_iso = _iso_utc()

    with _DB_LOCK:
        with _connect() as conn:
            try:
                conn.execute(
                    """
                    INSERT INTO users (
                        id, email, password_hash, full_name, company_name,
                        trade_role, focus_areas_json, default_corridor,
                        preferred_currency, is_demo, created_at_utc
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                    """,
                    (
                        user_id,
                        payload.email,
                        pw_hash,
                        payload.full_name,
                        payload.company_name,
                        payload.trade_role,
                        json.dumps(focus_clean),
                        payload.default_corridor,
                        payload.preferred_currency,
                        now_iso,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise DuplicateEmailError(
                    "An account with this email already exists. Please sign in instead."
                ) from exc

            token = _create_session_locked(conn, user_id)
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            conn.commit()
            return _row_to_profile(row), token


def authenticate_user(email: str, password: str) -> tuple[UserProfile, str]:
    """Authenticate an existing account and return `(UserProfile, raw_session_token)`."""
    init_auth_db()
    clean_email = email.strip().lower()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (clean_email,)).fetchone()
            stored = row["password_hash"] if row is not None else _DUMMY_SCRYPT_HASH
            valid = _verify_password(password, stored)
            if row is None or not valid:
                raise InvalidCredentialsError("Invalid email or password.")
            token = _create_session_locked(conn, row["id"])
            conn.commit()
            return _row_to_profile(row), token


def login_demo_account() -> tuple[UserProfile, str]:
    """Create a live session for the pre-seeded Sahyadri Precision Components demo workspace."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE email = ?", (DEMO_USER_EMAIL,)
            ).fetchone()
            if row is None:
                raise AuthError("Demo account unavailable.")
            token = _create_session_locked(conn, row["id"])
            conn.commit()
            return _row_to_profile(row), token


def get_user_by_session_token(raw_token: Optional[str]) -> Optional[UserProfile]:
    """Resolve an active, non-expired session cookie into its `UserProfile` (or `None`)."""
    if not raw_token or len(raw_token) < 16:
        return None
    init_auth_db()
    token_digest = _hash_session_token(raw_token)
    now_iso = _iso_utc()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute(
                """
                SELECT u.* FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ? AND s.expires_at_utc > ?
                """,
                (token_digest, now_iso),
            ).fetchone()
            if row is None:
                return None
            return _row_to_profile(row)


def revoke_session_token(raw_token: Optional[str]) -> None:
    """Invalidate a session token in SQLite on sign-out."""
    if not raw_token:
        return
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            conn.execute(
                "DELETE FROM sessions WHERE token_hash = ?",
                (_hash_session_token(raw_token),),
            )
            conn.commit()


def update_user_profile(user_id: str, patch: ProfileUpdateRequest) -> UserProfile:
    """Update a signed-in user's role, company, corridor, currency, or focus requirements."""
    init_auth_db()
    updates: list[str] = []
    params: list[object] = []

    if patch.full_name is not None:
        updates.append("full_name = ?")
        params.append(patch.full_name)
    if patch.company_name is not None:
        updates.append("company_name = ?")
        params.append(patch.company_name)
    if patch.trade_role is not None:
        updates.append("trade_role = ?")
        params.append(patch.trade_role)
    if patch.focus_areas is not None:
        updates.append("focus_areas_json = ?")
        params.append(json.dumps(_sanitize_focus_areas(patch.focus_areas)))
    if patch.default_corridor is not None:
        updates.append("default_corridor = ?")
        params.append(patch.default_corridor)
    if patch.preferred_currency is not None:
        updates.append("preferred_currency = ?")
        params.append(patch.preferred_currency)

    with _DB_LOCK:
        with _connect() as conn:
            if updates:
                params.append(user_id)
                conn.execute(
                    f"UPDATE users SET {', '.join(updates)} WHERE id = ?",
                    tuple(params),
                )
                conn.commit()
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise NotFoundError("Account not found.")
            return _row_to_profile(row)


def count_user_audits(user_id: str) -> int:
    """Return total persisted audits belonging to `user_id`."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM saved_audits WHERE user_id = ?", (user_id,)
            ).fetchone()
            return int(row["cnt"]) if row else 0


def save_user_audit(user_id: str, label: str, report: AuditReport) -> SavedAuditSummary:
    """Persist a completed AuditReport under `user_id`'s workspace (capped at 25 newest)."""
    init_auth_db()
    audit_id = str(uuid.uuid4())
    lc = report.extracted_bundle.letter_of_credit
    lc_number = (lc.lc_number if lc and lc.lc_number else "UNSPECIFIED")[:80]
    exposure = report.financial_exposure.total_direct_exposure_usd
    created_iso = _iso_utc()
    clean_label = (label or f"Audit {lc_number}").strip()[:140]
    report_json = report.model_dump_json()

    with _DB_LOCK:
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO saved_audits (
                    id, user_id, label, lc_number, status,
                    discrepancy_count, exposure_usd, report_json, created_at_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    audit_id,
                    user_id,
                    clean_label,
                    lc_number,
                    report.status,
                    int(report.discrepancy_count),
                    str(exposure),
                    report_json,
                    created_iso,
                ),
            )
            conn.execute(
                """
                DELETE FROM saved_audits
                WHERE user_id = ? AND id NOT IN (
                    SELECT id FROM saved_audits
                    WHERE user_id = ?
                    ORDER BY created_at_utc DESC, rowid DESC
                    LIMIT ?
                )
                """,
                (user_id, user_id, MAX_SAVED_AUDITS_PER_USER),
            )
            conn.commit()

    return SavedAuditSummary(
        id=audit_id,
        label=clean_label,
        lc_number=lc_number,
        status=report.status,
        discrepancy_count=report.discrepancy_count,
        exposure_usd=Decimal(str(exposure)),
        created_at_utc=created_iso,
    )


def list_user_audits(user_id: str) -> list[SavedAuditSummary]:
    """Return newest-first list of saved shipment audits owned by `user_id`."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            rows = conn.execute(
                """
                SELECT id, label, lc_number, status, discrepancy_count, exposure_usd, created_at_utc
                FROM saved_audits
                WHERE user_id = ?
                ORDER BY created_at_utc DESC, rowid DESC
                LIMIT ?
                """,
                (user_id, MAX_SAVED_AUDITS_PER_USER),
            ).fetchall()
            return [
                SavedAuditSummary(
                    id=r["id"],
                    label=r["label"],
                    lc_number=r["lc_number"],
                    status=r["status"],
                    discrepancy_count=int(r["discrepancy_count"]),
                    exposure_usd=Decimal(str(r["exposure_usd"])),
                    created_at_utc=r["created_at_utc"],
                )
                for r in rows
            ]


def get_user_audit(user_id: str, audit_id: str) -> SavedAuditDetail:
    """Return full saved AuditReport owned by `user_id`, or raise NotFoundError."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute(
                "SELECT * FROM saved_audits WHERE id = ? AND user_id = ?",
                (audit_id, user_id),
            ).fetchone()
            if row is None:
                raise NotFoundError("Saved audit not found.")
            return SavedAuditDetail(
                id=row["id"],
                label=row["label"],
                lc_number=row["lc_number"],
                status=row["status"],
                discrepancy_count=int(row["discrepancy_count"]),
                exposure_usd=Decimal(str(row["exposure_usd"])),
                created_at_utc=row["created_at_utc"],
                report=AuditReport.model_validate_json(row["report_json"]),
            )


def delete_user_audit(user_id: str, audit_id: str) -> None:
    """Delete a saved audit owned by `user_id`, or raise NotFoundError."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            cur = conn.execute(
                "DELETE FROM saved_audits WHERE id = ? AND user_id = ?",
                (audit_id, user_id),
            )
            conn.commit()
            if cur.rowcount == 0:
                raise NotFoundError("Saved audit not found.")


def export_user_workspace(user_id: str) -> tuple[UserProfile, list[SavedAuditDetail]]:
    """Export all personal profile data and saved audits for `user_id` (DPDP / GDPR portability)."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if user_row is None:
                raise NotFoundError("Account not found.")
            audit_rows = conn.execute(
                """
                SELECT * FROM saved_audits
                WHERE user_id = ?
                ORDER BY created_at_utc DESC, rowid DESC
                LIMIT ?
                """,
                (user_id, MAX_SAVED_AUDITS_PER_USER),
            ).fetchall()
            audits = [
                SavedAuditDetail(
                    id=r["id"],
                    label=r["label"],
                    lc_number=r["lc_number"],
                    status=r["status"],
                    discrepancy_count=int(r["discrepancy_count"]),
                    exposure_usd=Decimal(str(r["exposure_usd"])),
                    created_at_utc=r["created_at_utc"],
                    report=AuditReport.model_validate_json(r["report_json"]),
                )
                for r in audit_rows
            ]
            return _row_to_profile(user_row), audits


def delete_user_account(user_id: str) -> None:
    """Permanently delete a non-demo user account, active sessions, and saved audits (right to erasure)."""
    init_auth_db()
    with _DB_LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT is_demo FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise NotFoundError("Account not found.")
            if bool(row["is_demo"]):
                raise AuthError(
                    "The shared Sahyadri Exports demo workspace cannot be deleted. Sign out or create a personal account to test erasure."
                )
            conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
            conn.commit()
