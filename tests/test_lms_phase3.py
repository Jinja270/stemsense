"""Tests for Phase 3 LMS: doubts REST CRUD and cleanup."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app


def _make_class(client: TestClient, name: str = "Phase 3 Physics") -> dict[str, Any]:
    resp = client.post(
        "/api/v1/classes",
        json={"name": name, "subject": "Physics", "teacher_name": "Ms. Rao"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_doubts_rest_crud_and_temp_dir_cleanup_zero_winerror32(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with tempfile.TemporaryDirectory() as td:
        db_file = Path(td) / "phase3_cleanup.db"
        monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
        client = TestClient(app)

        cls = _make_class(client)
        cid = cls["id"]

        # 422 on empty question_text / bad mode
        assert (
            client.post(
                f"/api/v1/classes/{cid}/doubts",
                json={"student_id": "s1", "student_name": "S1", "question_text": "   "},
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/v1/classes/{cid}/doubts",
                json={"student_id": "s1", "student_name": "S1", "question_text": "Why?", "mode": "bad"},
            ).status_code
            == 422
        )

        # Valid create -> list -> resolve
        created = client.post(
            f"/api/v1/classes/{cid}/doubts",
            json={
                "student_id": "s1",
                "student_name": "Asha",
                "question_text": "What is diffraction?",
                "mode": "async",
                "ai_attempt": "Bending of waves around corners.",
            },
        )
        assert created.status_code == 201, created.text
        did = created.json()["id"]
        assert any(d["id"] == did for d in client.get(f"/api/v1/classes/{cid}/doubts").json()["doubts"])

        res = client.patch(
            f"/api/v1/doubts/{did}/resolve",
            json={"reply_text": "Good summary — check Fig 10.4."},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "answered"
        assert client.patch("/api/v1/doubts/missing/resolve", json={}).status_code == 404
        assert client.delete(f"/api/v1/classes/{cid}").status_code == 200
