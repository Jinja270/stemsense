"""Round-robin Groq API key pool with per-(key, model) cooldown tracking."""

from __future__ import annotations

import logging
import re
import threading
import time
from typing import Any

from api.app.config import get_settings

logger = logging.getLogger(__name__)

_LOCK = threading.Lock()
_CURSOR: dict[str, int] = {}
# Maps (key_fingerprint, model_name) -> monotonic timestamp when key may be retried.
_COOLDOWNS: dict[tuple[str, str], float] = {}

_RETRY_IN_RE = re.compile(
    r"try again in\s+(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m(?!s))?\s*(?:(\d+(?:\.\d+)?)ms|(\d+(?:\.\d+)?)s)?",
    re.IGNORECASE,
)


def mask_key(api_key: str) -> str:
    """Return a non-secret display fingerprint for logs (last 4 characters only)."""
    cleaned = api_key.strip()
    if len(cleaned) <= 4:
        return "****"
    return f"...{cleaned[-4:]}"


def parse_cooldown_seconds(exc: Exception) -> float:
    """Extract cooldown duration in seconds from Groq 429/terms errors."""
    msg = str(exc)
    low = msg.lower()
    status = getattr(exc, "status_code", None)
    if (
        "model_terms_required" in low
        or "invalid api key" in low
        or "invalid_api_key" in low
        or "error code: 401" in low
        or status == 401
    ):
        return 3600.0

    resp = getattr(exc, "response", None)
    headers = getattr(resp, "headers", None)
    if headers:
        ra = headers.get("retry-after") or headers.get("Retry-After")
        if ra:
            try:
                return max(5.0, min(3600.0, float(ra)))
            except (TypeError, ValueError):
                pass

    match = _RETRY_IN_RE.search(msg)
    if match:
        hours = float(match.group(1) or 0.0)
        mins = float(match.group(2) or 0.0)
        ms = float(match.group(3) or 0.0)
        secs = float(match.group(4) or 0.0)
        total = hours * 3600.0 + mins * 60.0 + secs + ms / 1000.0
        if total > 0:
            return max(5.0, min(7200.0, total))

    if "tokens per day" in low or "requests per day" in low or "tpd" in low or "rpd" in low:
        return 300.0
    if "rate limit" in low or "429" in low or "tpm" in low or "otpm" in low or "rpm" in low:
        return 60.0
    return 0.0


def is_pool_rotation_error(exc: Exception) -> bool:
    """Return True when rotating to another API key can resolve the error."""
    low = str(exc).lower()
    if (
        "429" in low
        or "rate limit" in low
        or "rate_limit_exceeded" in low
        or "model_terms_required" in low
        or "invalid_api_key" in low
        or "invalid api key" in low
    ):
        return True
    status = getattr(exc, "status_code", None)
    if isinstance(status, int) and status in {401, 429}:
        return True
    return False


def get_configured_keys(explicit_key: str | None = None) -> list[str]:
    """Return deduplicated Groq API keys from GROQ_API_KEYS + GROQ_API_KEY."""
    cfg = get_settings()
    raw_items: list[str] = []
    if explicit_key is not None and explicit_key.strip():
        raw_items.append(explicit_key.strip())
    if cfg.GROQ_API_KEYS:
        raw_items.extend(part.strip() for part in cfg.GROQ_API_KEYS.split(",") if part.strip())
    if cfg.GROQ_API_KEY and cfg.GROQ_API_KEY.strip():
        raw_items.append(cfg.GROQ_API_KEY.strip())

    # If a caller explicitly passed empty string "" to disable Groq (e.g. unit test), honor it.
    if explicit_key is not None and explicit_key == "":
        return []

    seen: set[str] = set()
    ordered: list[str] = []
    for k in raw_items:
        if k not in seen:
            seen.add(k)
            ordered.append(k)
    return ordered


def available_keys(model: str, explicit_key: str | None = None) -> list[str]:
    """Return non-cooling-down keys for `model` in round-robin order."""
    keys = get_configured_keys(explicit_key=explicit_key)
    if not keys:
        return []

    now = time.monotonic()
    with _LOCK:
        start = _CURSOR.get(model, 0) % len(keys)
        _CURSOR[model] = (start + 1) % len(keys)
        rotated = keys[start:] + keys[:start]
        healthy = [k for k in rotated if _COOLDOWNS.get((mask_key(k), model), 0.0) <= now]
    return healthy


def mark_key_error(api_key: str, model: str, exc: Exception) -> float:
    """Record a cooldown for (key, model) when rate-limited/unauthorized. Returns cooldown seconds."""
    cooldown = parse_cooldown_seconds(exc)
    if cooldown <= 0.0:
        return 0.0
    fp = mask_key(api_key)
    now = time.monotonic()
    with _LOCK:
        prev = _COOLDOWNS.get((fp, model), 0.0)
        _COOLDOWNS[(fp, model)] = now + cooldown
    if prev <= now:
        logger.warning(
            "Groq %s cooling down for %s (%.0fs): %s",
            fp,
            model,
            cooldown,
            type(exc).__name__,
        )
    return cooldown


def reset_pool_cooldowns() -> None:
    """Clear all cooldowns and round-robin cursors (for tests)."""
    with _LOCK:
        _COOLDOWNS.clear()
        _CURSOR.clear()
