"""Tests for the Groq API key rotation pool (api.app.groq_pool)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

from api.app.config import Settings
from api.app.groq_pool import (
    available_keys,
    get_configured_keys,
    is_pool_rotation_error,
    mark_key_error,
    mask_key,
    parse_cooldown_seconds,
    reset_pool_cooldowns,
)


def test_mask_key_never_exposes_secret() -> None:
    masked = mask_key("gsk_supersecretkeyvalue1234567890ABCD")
    assert masked == "...ABCD"
    assert "supersecret" not in masked


def test_dedup_round_robin_and_per_model_cooldown() -> None:
    reset_pool_cooldowns()
    fake_cfg = Settings(
        GROQ_API_KEY="gsk_key_one_0001",
        GROQ_API_KEYS="gsk_key_one_0001, gsk_key_two_0002, gsk_key_three_0003",
    )
    with patch("api.app.groq_pool.get_settings", return_value=fake_cfg):
        keys = get_configured_keys()
        assert keys == ["gsk_key_one_0001", "gsk_key_two_0002", "gsk_key_three_0003"]

        # Round-robin advances across calls.
        r1 = available_keys("openai/gpt-oss-120b")
        r2 = available_keys("openai/gpt-oss-120b")
        assert r1[0] == "gsk_key_one_0001"
        assert r2[0] == "gsk_key_two_0002"

        # Cooling down key_two on Orpheus must NOT disable it on gpt-oss-120b.
        terms_err = RuntimeError("Error code: 400 - model_terms_required")
        assert is_pool_rotation_error(terms_err) is True
        assert parse_cooldown_seconds(terms_err) == 3600.0
        mark_key_error("gsk_key_two_0002", "canopylabs/orpheus-v1-english", terms_err)

        orpheus_healthy = available_keys("canopylabs/orpheus-v1-english")
        assert "gsk_key_two_0002" not in orpheus_healthy
        assert set(orpheus_healthy) == {"gsk_key_one_0001", "gsk_key_three_0003"}

        gpt_healthy = available_keys("openai/gpt-oss-120b")
        assert "gsk_key_two_0002" in gpt_healthy
    reset_pool_cooldowns()


def test_parse_retry_after_and_tpd_duration() -> None:
    err_tpd = RuntimeError("Rate limit reached ... tokens per day (TPD) ... Please try again in 8m24s.")
    assert parse_cooldown_seconds(err_tpd) == 504.0

    err_header = RuntimeError("429")
    err_header.response = SimpleNamespace(headers={"retry-after": "17"})  # type: ignore[attr-defined]
    assert parse_cooldown_seconds(err_header) == 17.0
