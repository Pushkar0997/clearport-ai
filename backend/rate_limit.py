"""Application-level AI quota protection, per-IP rate limiting, and TTL response caching.

Feature overview & use cases:
- Protects live Gemini API keys (especially free-tier personal keys on public deployments)
  against traffic bursts, bots, and repetitive demo clicks on both Cloud Run and Vercel.
- Enforces two independent sliding-window caps per client IP (10-minute burst cap and
  24-hour per-IP cap) plus a global 24-hour circuit breaker across all IPs.
- Provides a bounded in-memory TTL cache for idempotent Trade Intelligence endpoints
  (`/api/trade-intel/route`, `/api/trade-intel/advisory`) so repeated clicks on the default
  corridor or HS code serve instant cached responses without consuming Gemini quota.
- Deterministic endpoints (1-click Sample Packet, 22-rule engine, Fix & Re-Verify, PDF
  report export, Fleet Tracker, Auth) are never throttled by this AI limiter.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from collections import OrderedDict, deque
from typing import Any, Optional

from fastapi import HTTPException, Request

from backend.config import configure_logging, is_gemini_configured

logger = configure_logging()

WINDOW_10M_SECONDS = 600
WINDOW_24H_SECONDS = 86400
DEFAULT_PER_IP_10M = 8
DEFAULT_PER_IP_DAY = 20
DEFAULT_GLOBAL_DAY = 120
DEFAULT_CACHE_TTL_SECONDS = 900
DEFAULT_CACHE_MAX_ENTRIES = 64


def _env_int(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def is_ai_rate_limit_enabled() -> bool:
    """Return True unless AI rate limiting is explicitly disabled via env."""
    raw = os.getenv("AI_RATE_LIMIT_ENABLED", "true").strip().lower()
    return raw not in {"0", "false", "no", "off"}


def get_ai_rate_limit_config() -> dict[str, Any]:
    """Return active AI rate-limit and cache settings for health/observability."""
    return {
        "enabled": is_ai_rate_limit_enabled(),
        "per_ip_10m": _env_int("AI_RATE_LIMIT_PER_IP_10M", DEFAULT_PER_IP_10M),
        "per_ip_day": _env_int("AI_RATE_LIMIT_PER_IP_DAY", DEFAULT_PER_IP_DAY),
        "global_day": _env_int("AI_RATE_LIMIT_GLOBAL_DAY", DEFAULT_GLOBAL_DAY),
        "intel_cache_ttl_s": _env_int("AI_CACHE_TTL_SECONDS", DEFAULT_CACHE_TTL_SECONDS, minimum=0),
    }


def extract_client_ip(request: Request) -> str:
    """Extract the originating client IP safely behind Vercel Edge or Cloud Run proxies."""
    for header in ("x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"):
        raw = request.headers.get(header, "").strip()
        if raw:
            first = raw.split(",")[0].strip()
            if first:
                return first[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return "unknown"


class _SlidingWindowRateLimiter:
    """Thread-safe in-memory per-IP and global sliding-window limiter for live AI calls."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._ip_events: dict[str, deque[float]] = {}
        self._global_events: deque[float] = deque()

    def reset(self) -> None:
        """Clear all recorded rate-limit timestamps (used in automated tests)."""
        with self._lock:
            self._ip_events.clear()
            self._global_events.clear()

    def _prune(self, bucket: deque[float], cutoff: float) -> None:
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

    def check_and_record(self, client_ip: str, endpoint: str) -> None:
        """Verify IP and global budgets and record a new AI call, or raise HTTP 429."""
        if not is_ai_rate_limit_enabled():
            return
        if not is_gemini_configured():
            return

        now = time.monotonic()
        per_ip_10m = _env_int("AI_RATE_LIMIT_PER_IP_10M", DEFAULT_PER_IP_10M)
        per_ip_day = _env_int("AI_RATE_LIMIT_PER_IP_DAY", DEFAULT_PER_IP_DAY)
        global_day = _env_int("AI_RATE_LIMIT_GLOBAL_DAY", DEFAULT_GLOBAL_DAY)

        cutoff_10m = now - WINDOW_10M_SECONDS
        cutoff_24h = now - WINDOW_24H_SECONDS

        with self._lock:
            self._prune(self._global_events, cutoff_24h)
            if len(self._global_events) >= global_day:
                retry_after = max(60, int(self._global_events[0] + WINDOW_24H_SECONDS - now))
                logger.warning(
                    "ai_rate_limit_blocked | scope=global_day | endpoint=%s | count=%d/%d",
                    endpoint,
                    len(self._global_events),
                    global_day,
                )
                raise HTTPException(
                    status_code=429,
                    detail=(
                        "Daily live-AI demo budget reached across all visitors. "
                        "The 1-click Sample Packet audit, 22-rule UCP 600 verifier, Fix & Re-Verify, "
                        "PDF Report export, Fleet Tracker, and Satellite Port Map remain 100% unlimited."
                    ),
                    headers={"Retry-After": str(retry_after)},
                )

            bucket = self._ip_events.get(client_ip)
            if bucket is None:
                # Bound total tracked IPs to prevent unbounded memory growth under IP-spray scans
                if len(self._ip_events) >= 2048:
                    stale_keys = [
                        ip for ip, evs in self._ip_events.items()
                        if not evs or evs[-1] <= cutoff_24h
                    ]
                    for ip in stale_keys:
                        del self._ip_events[ip]
                    if len(self._ip_events) >= 2048:
                        oldest_ip = next(iter(self._ip_events))
                        del self._ip_events[oldest_ip]
                bucket = deque()
                self._ip_events[client_ip] = bucket

            self._prune(bucket, cutoff_24h)
            if len(bucket) >= per_ip_day:
                retry_after = max(60, int(bucket[0] + WINDOW_24H_SECONDS - now))
                logger.warning(
                    "ai_rate_limit_blocked | scope=ip_day | endpoint=%s | count=%d/%d",
                    endpoint,
                    len(bucket),
                    per_ip_day,
                )
                raise HTTPException(
                    status_code=429,
                    detail=(
                        f"Daily live-AI limit reached for your connection ({per_ip_day}/day). "
                        "You can still use the 1-click Sample Packet, 22-rule verifier, Fix & Re-Verify, "
                        "PDF Report export, and Satellite Port Map without limits."
                    ),
                    headers={"Retry-After": str(retry_after)},
                )

            recent_10m = [ts for ts in bucket if ts > cutoff_10m]
            if len(recent_10m) >= per_ip_10m:
                retry_after = max(15, int(recent_10m[0] + WINDOW_10M_SECONDS - now))
                logger.warning(
                    "ai_rate_limit_blocked | scope=ip_10m | endpoint=%s | count=%d/%d",
                    endpoint,
                    len(recent_10m),
                    per_ip_10m,
                )
                raise HTTPException(
                    status_code=429,
                    detail=(
                        f"Live-AI burst limit reached ({per_ip_10m} requests per 10 minutes). "
                        f"Please retry in ~{max(1, retry_after // 60)} min, or use the unlimited "
                        "Sample Packet, Fix & Re-Verify, and PDF export tools right now."
                    ),
                    headers={"Retry-After": str(retry_after)},
                )

            bucket.append(now)
            self._global_events.append(now)


class _TTLResponseCache:
    """Bounded thread-safe LRU/TTL cache for idempotent live Trade Intelligence queries."""

    def __init__(self, max_entries: int = DEFAULT_CACHE_MAX_ENTRIES) -> None:
        self._lock = threading.Lock()
        self._max_entries = max_entries
        self._store: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    def reset(self) -> None:
        with self._lock:
            self._store.clear()

    def make_key(self, namespace: str, payload: dict[str, Any]) -> str:
        canonical = json.dumps(payload, sort_keys=True, default=str)
        digest = hashlib.sha256(f"{namespace}:{canonical}".encode("utf-8")).hexdigest()
        return f"{namespace}:{digest[:24]}"

    def get(self, key: str) -> Optional[Any]:
        ttl = _env_int("AI_CACHE_TTL_SECONDS", DEFAULT_CACHE_TTL_SECONDS, minimum=0)
        if ttl <= 0:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                del self._store[key]
                return None
            self._store.move_to_end(key)
            return value

    def set(self, key: str, value: Any) -> None:
        ttl = _env_int("AI_CACHE_TTL_SECONDS", DEFAULT_CACHE_TTL_SECONDS, minimum=0)
        if ttl <= 0:
            return
        expires_at = time.monotonic() + ttl
        with self._lock:
            self._store[key] = (expires_at, value)
            self._store.move_to_end(key)
            while len(self._store) > self._max_entries:
                self._store.popitem(last=False)


_AI_LIMITER = _SlidingWindowRateLimiter()
_INTEL_CACHE = _TTLResponseCache()


def enforce_ai_rate_limit(request: Request, endpoint: str) -> None:
    """Enforce per-IP and global AI quota limits on a live Gemini-backed FastAPI route."""
    client_ip = extract_client_ip(request)
    _AI_LIMITER.check_and_record(client_ip, endpoint)


def get_cached_intel(namespace: str, payload: dict[str, Any]) -> Optional[Any]:
    """Return a cached Trade Intelligence response if fresh, otherwise None."""
    key = _INTEL_CACHE.make_key(namespace, payload)
    return _INTEL_CACHE.get(key)


def set_cached_intel(namespace: str, payload: dict[str, Any], value: Any) -> None:
    """Store a fresh Trade Intelligence response in the bounded TTL cache."""
    key = _INTEL_CACHE.make_key(namespace, payload)
    _INTEL_CACHE.set(key, value)


def reset_ai_protection_state() -> None:
    """Reset both the in-memory AI rate limiter and Trade Intelligence TTL cache."""
    _AI_LIMITER.reset()
    _INTEL_CACHE.reset()
