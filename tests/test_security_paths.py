"""Security regression tests for session path traversal and fresh-clone demo availability."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.app.config import Settings, get_settings
from api.app.main import app
from api.app.pipeline import resolve_session_dir


def test_resolve_session_dir_blocks_traversal(tmp_path: Path) -> None:
    temp_root = tmp_path / "sessions"
    temp_root.mkdir()
    cfg = Settings(TEMP_DIR=temp_root)

    valid = resolve_session_dir("abc_123-XYZ", settings_obj=cfg)
    assert valid.parent == temp_root.resolve()

    for bad in ("", ".", "..", "../etc", "..\\etc", "a/b", "a\\b", "a.b", "foo..bar", "x" * 129):
        with pytest.raises(ValueError, match="Invalid session_id"):
            resolve_session_dir(bad, settings_obj=cfg)


def test_delete_session_rejects_encoded_traversal_and_preserves_siblings(tmp_path: Path) -> None:
    temp_root = tmp_path / "sessions"
    temp_root.mkdir()
    sibling_file = tmp_path / "do_not_delete.txt"
    sibling_file.write_text("safe", encoding="utf-8")

    cfg = Settings(TEMP_DIR=temp_root)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)
        for payload in ("%2E%2E", "%2e%2e", "foo..bar", "bad.id", "%2e%2e%2fsecret"):
            resp = client.delete(f"/api/v1/sessions/{payload}")
            assert resp.status_code in (400, 404, 422), f"Unexpected {resp.status_code} for {payload}"
            assert sibling_file.is_file(), f"Sibling deleted for payload {payload}!"

        encoded_parent = client.delete("/api/v1/sessions/%2E%2E")
        assert encoded_parent.status_code in (400, 422)
        assert sibling_file.is_file()
    finally:
        app.dependency_overrides.clear()


def test_bundled_demo_wave_optics_returns_200(tmp_path: Path) -> None:
    temp_root = tmp_path / "sessions"
    temp_root.mkdir()
    cfg = Settings(TEMP_DIR=temp_root)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)
        resp = client.post("/api/v1/sessions/demo/leph202")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_pages"] >= 1
        assert "openstax-wave-optics" in data["filename"].lower()
    finally:
        app.dependency_overrides.clear()
