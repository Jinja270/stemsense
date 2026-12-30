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


def test_proxy_fallback_guards_and_client_factory(monkeypatch, tmp_path) -> None:
    import json
    from api.app.groq_pool import create_async_groq_client, get_groq_proxy_config

    cfg_file = tmp_path / "cloud_public_config.json"
    cfg_file.write_text(
        json.dumps(
            {
                "supabase_url": "https://demo-proj.supabase.co",
                "supabase_publishable_key": "sb_publishable_TESTKEY12345",
            }
        ),
        encoding="utf-8",
    )
    fake_empty_cfg = Settings(GROQ_API_KEY="", GROQ_API_KEYS="")

    monkeypatch.setattr("api.app.groq_pool._CLOUD_PUBLIC_CONFIG_PATH", cfg_file)
    # 1. Under PYTEST_CURRENT_TEST, proxy fallback must stay disabled.
    monkeypatch.setenv("PYTEST_CURRENT_TEST", "tests/test_groq_pool.py::test_proxy")
    assert get_groq_proxy_config() is None
    with patch("api.app.groq_pool.get_settings", return_value=fake_empty_cfg):
        assert create_async_groq_client(api_key=None) is None

    # 2. Outside pytest and with no local keys, proxy fallback activates.
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("STEMSENSE_DISABLE_GROQ_PROXY", raising=False)
    assert get_groq_proxy_config() == (
        "https://demo-proj.supabase.co/functions/v1/groq-proxy",
        "sb_publishable_TESTKEY12345",
    )
    with patch("api.app.groq_pool.get_settings", return_value=fake_empty_cfg):
        proxy_client = create_async_groq_client(api_key=None, timeout=15.0)
        assert proxy_client is not None
        assert str(proxy_client.base_url).rstrip("/") == "https://demo-proj.supabase.co/functions/v1/groq-proxy"
        assert proxy_client.api_key == "sb_publishable_TESTKEY12345"
        assert proxy_client.default_headers.get("apikey") == "sb_publishable_TESTKEY12345"
        # Explicit empty string disables proxy even outside pytest.
        assert create_async_groq_client(api_key="") is None

    # 3. STEMSENSE_DISABLE_GROQ_PROXY=1 disables proxy fallback.
    monkeypatch.setenv("STEMSENSE_DISABLE_GROQ_PROXY", "1")
    assert get_groq_proxy_config() is None
    with patch("api.app.groq_pool.get_settings", return_value=fake_empty_cfg):
        assert create_async_groq_client(api_key=None) is None

    # 4. Local key always prefers direct api.groq.com (zero hop overhead).
    monkeypatch.delenv("STEMSENSE_DISABLE_GROQ_PROXY", raising=False)
    fake_direct_cfg = Settings(GROQ_API_KEY="gsk_local_direct_key_0001", GROQ_API_KEYS="")
    with patch("api.app.groq_pool.get_settings", return_value=fake_direct_cfg):
        direct_client = create_async_groq_client(api_key=None, timeout=15.0)
        assert direct_client is not None
        assert "api.groq.com" in str(direct_client.base_url)
        assert direct_client.api_key == "gsk_local_direct_key_0001"


def test_placeholder_groq_key_triggers_proxy_fallback(monkeypatch, tmp_path) -> None:
    import json
    from api.app.groq_pool import create_async_groq_client, filter_real_groq_keys, is_placeholder_groq_key

    assert is_placeholder_groq_key("your_groq_api_key_here") is True
    assert is_placeholder_groq_key("   ") is True
    assert is_placeholder_groq_key("gsk_real_looking_key_012345") is False
    assert filter_real_groq_keys("your_groq_api_key_here", "replace_me, gsk_valid_0001") == ["gsk_valid_0001"]

    cfg_file = tmp_path / "cloud_public_config.json"
    cfg_file.write_text(
        json.dumps(
            {
                "supabase_url": "https://demo-proj.supabase.co",
                "supabase_publishable_key": "sb_publishable_TESTKEY12345",
            }
        ),
        encoding="utf-8",
    )
    fake_placeholder_cfg = Settings(GROQ_API_KEY="your_groq_api_key_here", GROQ_API_KEYS="")
    monkeypatch.setattr("api.app.groq_pool._CLOUD_PUBLIC_CONFIG_PATH", cfg_file)
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("STEMSENSE_DISABLE_GROQ_PROXY", raising=False)

    with patch("api.app.groq_pool.get_settings", return_value=fake_placeholder_cfg):
        assert get_configured_keys() == []
        client = create_async_groq_client(api_key="your_groq_api_key_here", timeout=15.0)
        assert client is not None
        assert str(client.base_url).rstrip("/") == "https://demo-proj.supabase.co/functions/v1/groq-proxy"
        assert client.api_key == "sb_publishable_TESTKEY12345"


