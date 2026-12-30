"""Round-robin Groq API key pool with per-(key, model) cooldown tracking."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import re
import threading
import time
from typing import Any

from groq import AsyncGroq

from api.app.config import get_settings

logger = logging.getLogger(__name__)

_CLOUD_PUBLIC_CONFIG_PATH = Path(__file__).resolve().parents[2] / "data" / "cloud_public_config.json"

_LOCK = threading.Lock()
_CURSOR: dict[str, int] = {}
# Maps (key_fingerprint, model_name) -> monotonic timestamp when key may be retried.
# model_name == "*" represents a global key cooldown (e.g. invalid API key / HTTP 401).
_COOLDOWNS: dict[tuple[str, str], float] = {}
_GLOBAL_KEY_MODEL = "*"
_AUTH_ERROR_COOLDOWN_S = 3600.0
_TIMEOUT_ERROR_COOLDOWN_S = 20.0

_RETRY_IN_RE = re.compile(
    r"try again in\s+(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m(?!s))?\s*(?:(\d+(?:\.\d+)?)ms|(\d+(?:\.\d+)?)s)?",
    re.IGNORECASE,
)


def _is_auth_error(exc: Exception) -> bool:
    """Return True when an API key is invalid or unauthorized for all models."""
    low = str(exc).lower()
    status = getattr(exc, "status_code", None)
    return (
        status == 401
        or "invalid api key" in low
        or "invalid_api_key" in low
        or "error code: 401" in low
        or "authenticationerror" in type(exc).__name__.lower()
    )


def _is_timeout_or_connection_error(exc: Exception) -> bool:
    """Return True when a request timed out or failed to connect."""
    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    cls_name = type(exc).__name__.lower()
    if "timeout" in cls_name or "connection" in cls_name:
        return True
    low = str(exc).lower()
    return (
        "timed out" in low
        or "request timeout" in low
        or "connection error" in low
        or "connection refused" in low
    )


def mask_key(api_key: str) -> str:
    """Return a non-secret display fingerprint for logs (last 4 characters only)."""
    cleaned = api_key.strip()
    if len(cleaned) <= 4:
        return "****"
    return f"...{cleaned[-4:]}"


def parse_cooldown_seconds(exc: Exception) -> float:
    """Extract cooldown duration in seconds from Groq 429/terms/auth/timeout errors."""
    msg = str(exc)
    low = msg.lower()
    if _is_auth_error(exc) or "model_terms_required" in low:
        return _AUTH_ERROR_COOLDOWN_S

    if _is_timeout_or_connection_error(exc):
        return _TIMEOUT_ERROR_COOLDOWN_S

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
            return max(5.0, min(3600.0, total))

    if "tokens per day" in low or "requests per day" in low or "tpd" in low or "rpd" in low:
        return 300.0
    if "rate limit" in low or "429" in low or "tpm" in low or "otpm" in low or "rpm" in low:
        return 60.0
    return 0.0


def is_pool_rotation_error(exc: Exception) -> bool:
    """Return True when rotating to another API key can resolve the error."""
    if _is_auth_error(exc) or _is_timeout_or_connection_error(exc):
        return True
    low = str(exc).lower()
    if (
        "429" in low
        or "rate limit" in low
        or "rate_limit_exceeded" in low
        or "model_terms_required" in low
    ):
        return True
    status = getattr(exc, "status_code", None)
    if isinstance(status, int) and status in {401, 408, 429, 502, 503, 504}:
        return True
    return False


_PLACEHOLDER_KEY_TOKENS = (
    "your_groq_api_key",
    "your_api_key",
    "replace_me",
    "replace-me",
    "changeme",
    "placeholder",
    "<groq",
    "<your",
)


def is_placeholder_groq_key(api_key: str) -> bool:
    """Return True when a configured Groq key value is empty or an example placeholder."""
    cleaned = api_key.strip()
    if not cleaned:
        return True
    low = cleaned.lower()
    return any(tok in low for tok in _PLACEHOLDER_KEY_TOKENS)


def filter_real_groq_keys(raw_key: str = "", raw_keys: str = "") -> list[str]:
    """Return deduplicated non-placeholder Groq API keys from single + comma-separated inputs."""
    raw_items: list[str] = []
    if raw_keys:
        raw_items.extend(part.strip() for part in raw_keys.split(",") if part.strip())
    if raw_key and raw_key.strip():
        raw_items.append(raw_key.strip())
    seen: set[str] = set()
    ordered: list[str] = []
    for k in raw_items:
        if is_placeholder_groq_key(k):
            continue
        if k not in seen:
            seen.add(k)
            ordered.append(k)
    return ordered


def get_configured_keys(explicit_key: str | None = None) -> list[str]:
    """Return deduplicated Groq API keys from GROQ_API_KEYS + GROQ_API_KEY."""
    # If a caller explicitly passed empty string "" to disable Groq (e.g. unit test), honor it.
    if explicit_key is not None and explicit_key == "":
        return []

    cfg = get_settings()
    raw_items: list[str] = []
    if explicit_key is not None and not is_placeholder_groq_key(explicit_key):
        raw_items.append(explicit_key.strip())
    raw_items.extend(filter_real_groq_keys(cfg.GROQ_API_KEY, cfg.GROQ_API_KEYS))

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
        healthy = [
            k
            for k in rotated
            if _COOLDOWNS.get((mask_key(k), model), 0.0) <= now
            and _COOLDOWNS.get((mask_key(k), _GLOBAL_KEY_MODEL), 0.0) <= now
        ]
    return healthy


def mark_key_error(api_key: str, model: str, exc: Exception) -> float:
    """Record a cooldown for (key, model) when rate-limited/unauthorized/stalled. Returns cooldown seconds."""
    cooldown = parse_cooldown_seconds(exc)
    if cooldown <= 0.0:
        return 0.0
    fp = mask_key(api_key)
    now = time.monotonic()
    is_auth = _is_auth_error(exc)
    with _LOCK:
        prev = _COOLDOWNS.get((fp, model), 0.0)
        _COOLDOWNS[(fp, model)] = now + cooldown
        if is_auth:
            _COOLDOWNS[(fp, _GLOBAL_KEY_MODEL)] = now + cooldown
    if prev <= now:
        logger.warning(
            "Groq %s cooling down for %s (%.0fs): %s",
            fp,
            "all models" if is_auth else model,
            cooldown,
            type(exc).__name__,
        )
    return cooldown


def get_groq_proxy_config() -> tuple[str, str] | None:
    """Return (proxy_base_url, publishable_key) when cloud proxy fallback is enabled, else None."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return None
    if os.getenv("STEMSENSE_DISABLE_GROQ_PROXY") == "1":
        return None
    try:
        if not _CLOUD_PUBLIC_CONFIG_PATH.is_file():
            return None
        data = json.loads(_CLOUD_PUBLIC_CONFIG_PATH.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        supabase_url = str(data.get("supabase_url") or "").strip().rstrip("/")
        pub_key = str(data.get("supabase_publishable_key") or "").strip()
        if not supabase_url or not pub_key:
            return None
        if not supabase_url.startswith("https://"):
            return None
        if pub_key.startswith(("sb_secret_", "gsk_")):
            return None
        return (f"{supabase_url}/functions/v1/groq-proxy", pub_key)
    except Exception:  # noqa: BLE001
        return None


def create_async_groq_client(
    api_key: str | None = None,
    *,
    timeout: float = 30.0,
    allow_env_keys: bool = True,
) -> AsyncGroq | None:
    """Create a direct AsyncGroq client when local keys exist, else a cloud proxy client.

    Returns None if api_key == "" (explicitly disabled) or if neither local keys
    nor an eligible cloud proxy configuration are available.
    Set allow_env_keys=False when the caller has already inspected an injected Settings
    instance and determined that no local keys are configured.
    """
    if api_key == "":
        return None

    from groq import AsyncGroq as _AsyncGroq

    if api_key is not None and not is_placeholder_groq_key(api_key):
        return _AsyncGroq(
            api_key=api_key.strip(),
            max_retries=0,
            timeout=timeout,
        )

    if allow_env_keys:
        local_keys = get_configured_keys()
        if local_keys:
            return _AsyncGroq(
                api_key=local_keys[0],
                max_retries=0,
                timeout=timeout,
            )

    proxy_cfg = get_groq_proxy_config()
    if proxy_cfg is None:
        return None
    proxy_base_url, pub_key = proxy_cfg
    return _AsyncGroq(
        api_key=pub_key,
        base_url=proxy_base_url,
        default_headers={"apikey": pub_key},
        max_retries=0,
        timeout=timeout,
    )


def reset_pool_cooldowns() -> None:
    """Clear all cooldowns and round-robin cursors (for tests)."""
    with _LOCK:
        _COOLDOWNS.clear()
        _CURSOR.clear()
