"""Centralized configuration, structured logging, and resilient Gemini 4 execution layer.

Feature overview & use cases:
- Single source of truth for ClearPort AI runtime limits, model configuration, fallback
  chains, CORS settings, and environment loading from the repository root `.env`.
- Secret-safe and binary-safe INFO logging helpers (`log_function_call`, `log_genai_call`)
  that strip inline PDF/base64 payloads and redact API keys/tokens before emission.
- Resilient `call_gemini_interaction_with_retry` wrapper around the official `google-genai`
  Interactions API with bounded exponential backoff on HTTP 429/503 transient errors and
  automatic model fallback (`gemini-4-helium` -> `gemini-4-hydrogen` -> `gemini-3.5-flash-lite`)
  so live demos and production audits stay reliable under model load spikes.
"""

from __future__ import annotations

import logging
import os
import re
import time
from decimal import Decimal
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from google import genai

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=False)

# ---------------------------------------------------------------------------
# Centralized Runtime Constants & Limits
# ---------------------------------------------------------------------------

SERVICE_NAME = "clearport-ai"
DEFAULT_GEMINI_MODEL = "gemini-4-helium"
DEFAULT_FALLBACK_MODELS: tuple[str, ...] = ("gemini-4-hydrogen", "gemini-3.5-flash-lite")

MAX_PDF_SIZE_MB = 10
MAX_FILE_BYTES = MAX_PDF_SIZE_MB * 1024 * 1024
MAX_FILES_PER_AUDIT = 6
MAX_TOTAL_UPLOAD_MB = 30
MAX_TOTAL_BYTES = MAX_TOTAL_UPLOAD_MB * 1024 * 1024
PDF_MAGIC_HEADER = b"%PDF-"
READ_CHUNK_BYTES = 1024 * 1024  # 1 MB bounded streaming chunk

GEMINI_TIMEOUT_SECONDS = float(os.getenv("GEMINI_TIMEOUT_SECONDS", "90"))
GEMINI_MAX_RETRIES = max(0, int(os.getenv("GEMINI_MAX_RETRIES", "2")))
GEMINI_RETRY_BACKOFF_SECONDS = max(0.2, float(os.getenv("GEMINI_RETRY_BACKOFF_SECONDS", "1.5")))
DEFAULT_FX_INR_PER_USD = Decimal(os.getenv("CLEARPORT_FX_INR_PER_USD", "86.50"))

_SENSITIVE_KEY_PATTERN = re.compile(r"(api[_-]?key|secret|token|password|authorization)", re.I)
_INLINE_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"AIza[0-9A-Za-z_\-]{10,}"), "<REDACTED_SECRET>"),
    (re.compile(r"AQ\.[0-9A-Za-z_\-\.]{10,}"), "<REDACTED_SECRET>"),
    (re.compile(r"(?i)(Bearer\s+)[0-9A-Za-z_\-\.]{8,}"), r"\1<REDACTED_SECRET>"),
    (re.compile(r"(?i)((?:api[_-]?key|key|token)=)([^&\s'\"]+)"), r"\1<REDACTED_SECRET>"),
    (re.compile(r"JVBERi[0-9A-Za-z+/=]{20,}"), "<REDACTED_PDF_BASE64>"),
)


class GeminiCallError(RuntimeError):
    """Raised when a Gemini Interactions API call fails with a non-transient error."""


class GeminiTransientError(GeminiCallError):
    """Raised when Gemini returns HTTP 429 (quota/spend cap) or 503 (overloaded) after retries."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


def configure_logging() -> logging.Logger:
    """Configure root structured logging for ClearPort AI backend modules."""
    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=level,
            format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
        )
    else:
        logging.getLogger().setLevel(level)
    return logging.getLogger(SERVICE_NAME)


def get_gemini_api_key() -> str:
    """Return GEMINI_API_KEY from environment without ever logging its value."""
    return os.getenv("GEMINI_API_KEY", "").strip()


def is_gemini_configured() -> bool:
    """Return True when GEMINI_API_KEY is set to a non-placeholder credential."""
    key = get_gemini_api_key()
    return bool(key and key != "your_key_here")


def is_mock_fallback_enabled() -> bool:
    """Return True only when offline mock extraction is explicitly opted in via env."""
    return os.getenv("USE_MOCK_EXTRACTION", "false").strip().lower() in {"1", "true", "yes"}


def get_configured_model() -> str:
    """Return the active primary Gemini model ID from env, defaulting to gemini-4-helium."""
    raw = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
    if not raw:
        return DEFAULT_GEMINI_MODEL
    if raw.startswith(("gemini-1.5", "gemini-2.0", "gemini-2.5")):
        logging.getLogger(__name__).warning(
            "Configured GEMINI_MODEL=%s is deprecated; consider migrating to %s.",
            raw,
            DEFAULT_GEMINI_MODEL,
        )
    return raw


def get_model_fallback_chain() -> list[str]:
    """Build an ordered, deduplicated model chain starting with the configured primary model."""
    primary = get_configured_model()
    raw_fallbacks = os.getenv("GEMINI_FALLBACK_MODELS", "").strip()
    extras = (
        [item.strip() for item in raw_fallbacks.split(",") if item.strip()]
        if raw_fallbacks
        else list(DEFAULT_FALLBACK_MODELS)
    )
    chain: list[str] = []
    for model_id in [primary, *extras]:
        if model_id and model_id not in chain:
            chain.append(model_id)
    return chain


def get_cors_origins() -> list[str]:
    """Return allowed CORS origins from CORS_ALLOWED_ORIGINS env var (default '*')."""
    raw = os.getenv("CORS_ALLOWED_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _redact_string(raw: str) -> str:
    """Redact embedded API keys, bearer tokens, query keys, and PDF base64 blobs inside any string."""
    cleaned = raw
    for pattern, replacement in _INLINE_SECRET_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned


def sanitize_for_log(value: Any, *, max_str_len: int = 240) -> Any:
    """Strip inline binary/base64 blobs and redact credentials prior to structured logging."""
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        return f"<bytes:{len(value)}>"
    if isinstance(value, str):
        redacted = _redact_string(value)
        if len(redacted) > max_str_len:
            return f"{redacted[:max_str_len]}...<truncated:{len(redacted)} chars>"
        return redacted
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            key_str = str(key)
            if _SENSITIVE_KEY_PATTERN.search(key_str):
                cleaned[key_str] = "<REDACTED>"
            elif key_str == "data" and isinstance(item, str) and len(item) > 64:
                cleaned[key_str] = f"<inline_data:{len(item)} chars>"
            else:
                cleaned[key_str] = sanitize_for_log(item, max_str_len=max_str_len)
        return cleaned
    if isinstance(value, (list, tuple)):
        if len(value) > 12:
            sample = [sanitize_for_log(v, max_str_len=max_str_len) for v in value[:12]]
            sample.append(f"...<{len(value) - 12} more items>")
            return sample
        return [sanitize_for_log(v, max_str_len=max_str_len) for v in value]
    return sanitize_for_log(str(value), max_str_len=max_str_len)


def log_function_call(target_logger: logging.Logger, func_name: str, **params: Any) -> None:
    """Emit a standardized INFO log entry for a backend function call with safe parameters."""
    safe_params = sanitize_for_log(params)
    target_logger.info("fn_call=%s | params=%s", func_name, safe_params)


def log_genai_call(
    target_logger: logging.Logger,
    *,
    operation: str,
    model: str,
    config: dict[str, Any],
    prompt_summary: str,
    status: str,
    latency_ms: int,
    output_summary: str,
) -> None:
    """Emit a standardized INFO log for a google-genai API call with binary data stripped."""
    target_logger.info(
        "genai_call=%s | model=%s | status=%s | latency_ms=%d | config=%s | prompt=%s | output=%s",
        operation,
        model,
        status,
        latency_ms,
        sanitize_for_log(config),
        sanitize_for_log(prompt_summary, max_str_len=280),
        sanitize_for_log(output_summary, max_str_len=360),
    )


def _classify_transient_status(exc: Exception) -> Optional[int]:
    """Identify HTTP 429 or 503 transient failure codes from google-genai SDK exceptions."""
    code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if code in (429, 503):
        return int(code)
    text = str(exc).lower()
    if "429" in text or "resource_exhausted" in text or "rate limit" in text or "spend" in text:
        return 429
    if "503" in text or "overloaded" in text or "unavailable" in text or "deadline" in text:
        return 503
    return None


def call_gemini_interaction_with_retry(
    *,
    operation: str,
    input_payload: Any,
    system_instruction: Optional[str] = None,
    tools: Optional[list[dict[str, Any]]] = None,
    response_format: Optional[dict[str, Any]] = None,
    generation_config: Optional[dict[str, Any]] = None,
    prompt_summary: str = "",
    target_logger: Optional[logging.Logger] = None,
    timeout: Optional[float] = None,
) -> tuple[Any, str, bool]:
    """Invoke `client.interactions.create` with exponential backoff and model fallback on 429/503.

    Returns:
        (interaction_response, actual_model_used, used_fallback)
    """
    log = target_logger or logging.getLogger(SERVICE_NAME)
    api_key = get_gemini_api_key()
    if not api_key or api_key == "your_key_here":
        raise GeminiCallError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env or environment variables."
        )

    models = get_model_fallback_chain()
    primary_model = models[0]
    effective_timeout = timeout or GEMINI_TIMEOUT_SECONDS
    effective_gen_config = generation_config or {"thinking_level": "low"}

    safe_config_meta = {
        "thinking_level": effective_gen_config.get("thinking_level"),
        "tools": [t.get("type", "tool") for t in (tools or [])],
        "response_mime_type": (response_format or {}).get("mime_type"),
        "store": False,
        "timeout_s": effective_timeout,
    }

    last_transient_code: Optional[int] = None
    last_error: Optional[Exception] = None

    with genai.Client(api_key=api_key) as client:
        for model_index, model_name in enumerate(models):
            for attempt in range(GEMINI_MAX_RETRIES + 1):
                t0 = time.perf_counter()
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "input": input_payload,
                    "generation_config": effective_gen_config,
                    "store": False,
                    "timeout": effective_timeout,
                }
                if system_instruction:
                    kwargs["system_instruction"] = system_instruction
                if tools:
                    kwargs["tools"] = tools
                if response_format:
                    kwargs["response_format"] = response_format

                try:
                    interaction = client.interactions.create(**kwargs)
                except Exception as exc:
                    latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                    transient_code = _classify_transient_status(exc)
                    safe_err_text = _redact_string(str(exc))
                    last_error = exc
                    log_genai_call(
                        log,
                        operation=operation,
                        model=model_name,
                        config={**safe_config_meta, "attempt": attempt + 1},
                        prompt_summary=prompt_summary,
                        status=f"error:{transient_code or type(exc).__name__}",
                        latency_ms=latency_ms,
                        output_summary=safe_err_text,
                    )
                    if transient_code is not None:
                        last_transient_code = transient_code
                        if attempt < GEMINI_MAX_RETRIES:
                            sleep_s = GEMINI_RETRY_BACKOFF_SECONDS * (2**attempt)
                            log.warning(
                                "Transient HTTP %d from %s on %s (attempt %d/%d); retrying in %.1fs.",
                                transient_code,
                                model_name,
                                operation,
                                attempt + 1,
                                GEMINI_MAX_RETRIES + 1,
                                sleep_s,
                            )
                            time.sleep(sleep_s)
                            continue
                        if model_index + 1 < len(models):
                            log.warning(
                                "Exhausted retries on %s (HTTP %d); falling back to %s.",
                                model_name,
                                transient_code,
                                models[model_index + 1],
                            )
                        break
                    raise GeminiCallError(
                        f"Gemini {operation} failed on {model_name} ({type(exc).__name__}): {safe_err_text}"
                    ) from exc

                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                status = getattr(interaction, "status", "completed") or "completed"
                output_text = getattr(interaction, "output_text", "") or ""
                log_genai_call(
                    log,
                    operation=operation,
                    model=model_name,
                    config={**safe_config_meta, "attempt": attempt + 1},
                    prompt_summary=prompt_summary,
                    status=str(status),
                    latency_ms=latency_ms,
                    output_summary=output_text[:300] if output_text else "<empty>",
                )
                if status != "completed":
                    errors = getattr(interaction, "errors", None) or getattr(interaction, "error", None)
                    raise GeminiCallError(
                        f"Gemini interaction did not complete (status={status}, errors={_redact_string(str(errors))})."
                    )
                return interaction, model_name, (model_index > 0)

    if last_transient_code == 429:
        raise GeminiTransientError(
            429,
            (
                f"Gemini API rate limit or project spend cap reached across {models}. "
                "Raise the spend cap in Google AI Studio (aistudio.google.com/spend) or retry shortly."
            ),
        ) from last_error
    if last_transient_code == 503:
        raise GeminiTransientError(
            503,
            (
                f"Gemini model '{primary_model}' and fallbacks ({', '.join(models[1:]) or 'none'}) "
                "are temporarily overloaded (HTTP 503). Please retry in a few seconds."
            ),
        ) from last_error
    raise GeminiCallError(
        f"Gemini {operation} failed: {_redact_string(str(last_error))}"
    ) from last_error
