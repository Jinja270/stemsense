"""Tests for persistent LMS SQLite schema, edition config, profile, classes, and room linking."""

from __future__ import annotations

import re
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app
from api.app.storage.classroom_db import init_classroom_db
from api.app.storage.db import _connect, init_db, resolve_db_path

LMS_TABLES = {
    "classes",
    "enrollments",
    "attendance_logs",
    "custom_quizzes",
    "assignments",
    "submissions",
    "doubts",
    "study_notes",
    "local_profile",
}
EXISTING_TABLES = {"users", "annotations"}


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 10) -> dict[str, Any]:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


def _list_tables(db_path: Path) -> set[str]:
    conn = sqlite3.connect(str(db_path))
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        return {row[0] for row in rows}
    finally:
        conn.close()


def test_schema_idempotent_creation_and_isolation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "isolated_stemsense.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    assert resolve_db_path() == db_file

    # Running init twice must succeed idempotently alongside existing tables.
    init_db()
    init_db()
    init_classroom_db()

    tables = _list_tables(db_file)
    assert EXISTING_TABLES.issubset(tables), f"Missing existing tables: {EXISTING_TABLES - tables}"
    assert LMS_TABLES.issubset(tables), f"Missing LMS tables: {LMS_TABLES - tables}"

    # Verify foreign_keys pragma is enabled on shared _connect helper.
    conn = _connect()
    try:
        fk_on = conn.execute("PRAGMA foreign_keys").fetchone()[0]
        assert fk_on == 1
    finally:
        conn.close()


def test_edition_endpoint_default_and_env_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "edition_test.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    monkeypatch.delenv("STEMSENSE_EDITION", raising=False)

    client = TestClient(app)
    resp = client.get("/api/v1/edition")
    assert resp.status_code == 200
    data = resp.json()
    assert data["edition"] == "both"
    assert isinstance(data["lan_enabled"], bool)
    assert data["db_ready"] is True

    for edition in ("teacher", "student", "both"):
        monkeypatch.setenv("STEMSENSE_EDITION", edition)
        override_resp = client.get("/api/v1/edition")
        assert override_resp.status_code == 200
        assert override_resp.json()["edition"] == edition


def test_profile_persistence_and_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "profile_test.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    # Defaults before first write.
    initial = client.get("/api/v1/profile")
    assert initial.status_code == 200
    assert initial.json()["teacher_server_url"] == ""

    # Invalid URLs and roles return 422.
    for bad_payload in (
        {"teacher_server_url": "javascript:alert(1)"},
        {"teacher_server_url": "ftp://192.168.1.10:8000"},
        {"teacher_server_url": "not-a-url"},
        {"role": "admin"},
    ):
        bad_resp = client.put("/api/v1/profile", json=bad_payload)
        assert bad_resp.status_code == 422, f"Expected 422 for {bad_payload}, got {bad_resp.status_code}"

    # Valid update with control chars / XSS-like text is sanitized & persisted.
    saved = client.put(
        "/api/v1/profile",
        json={
            "role": "student",
            "display_name": "  Asha\x00 Sharma  ",
            "client_uuid": "stu-uuid-001",
            "teacher_server_url": "http://192.168.1.42:8000/",
        },
    )
    assert saved.status_code == 200, saved.text
    saved_data = saved.json()
    assert saved_data["role"] == "student"
    assert saved_data["display_name"] == "Asha Sharma"
    assert saved_data["client_uuid"] == "stu-uuid-001"
    assert saved_data["teacher_server_url"] == "http://192.168.1.42:8000"
    assert saved_data["updated_at"] is not None

    # Empty string clears teacher_server_url cleanly.
    cleared = client.put("/api/v1/profile", json={"teacher_server_url": ""})
    assert cleared.status_code == 200
    assert cleared.json()["teacher_server_url"] == ""
    assert cleared.json()["display_name"] == "Asha Sharma"

    # Re-read using a fresh TestClient (DB reconnect check).
    fresh_client = TestClient(app)
    reread = fresh_client.get("/api/v1/profile")
    assert reread.status_code == 200
    assert reread.json()["display_name"] == "Asha Sharma"
    assert reread.json()["client_uuid"] == "stu-uuid-001"


def test_class_crud_idempotent_join_roster_cascade_and_room_linking(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "classes_test.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    # Create class.
    create_resp = client.post(
        "/api/v1/classes",
        json={
            "name": "Class 12 Physics A",
            "subject": "Physics",
            "teacher_name": "Ms. Rao",
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    cls_data = create_resp.json()
    class_id = cls_data["id"]
    code = cls_data["code"]
    assert re.fullmatch(r"[A-Z0-9]{6}", code)
    assert cls_data["active_room_code"] is None
    assert cls_data["enrolled_count"] == 0
    assert cls_data["assignments_count"] == 0
    assert cls_data["quizzes_count"] == 0
    assert cls_data["open_doubts_count"] == 0

    # List classes includes created class.
    list_resp = client.get("/api/v1/classes")
    assert list_resp.status_code == 200
    ids = [c["id"] for c in list_resp.json()["classes"]]
    assert class_id in ids

    # Case-insensitive lookup by code + 404 on unknown code.
    lookup = client.get(f"/api/v1/classes/by-code/{code.lower()}")
    assert lookup.status_code == 200
    assert lookup.json()["id"] == class_id
    assert client.get("/api/v1/classes/by-code/ZZZZZZ").status_code == 404

    # Idempotent join: joining twice with same student_id keeps enrolled_count == 1 and updates name.
    j1 = client.post(
        f"/api/v1/classes/by-code/{code.lower()}/join",
        json={"student_id": "stu-1", "student_name": "Rohan"},
    )
    assert j1.status_code == 200, j1.text
    assert j1.json()["enrollment"]["student_id"] == "stu-1"

    j2 = client.post(
        f"/api/v1/classes/by-code/{code}/join",
        json={"student_id": "stu-1", "student_name": "Rohan Verma"},
    )
    assert j2.status_code == 200, j2.text
    assert j2.json()["enrollment"]["student_name"] == "Rohan Verma"
    assert j2.json()["class"]["enrolled_count"] == 1

    # Add attendance + submission rows to verify roster counts and ON DELETE CASCADE.
    conn = _connect()
    try:
        with conn:
            conn.execute(
                "INSERT INTO attendance_logs (id, class_id, student_id, student_name, duration_sec, status) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                ("att-1", class_id, "stu-1", "Rohan Verma", 1800, "present"),
            )
            conn.execute(
                "INSERT INTO submissions (id, class_id, student_id, student_name, score, max_score) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                ("sub-1", class_id, "stu-1", "Rohan Verma", 9.0, 10.0),
            )
    finally:
        conn.close()

    roster_resp = client.get(f"/api/v1/classes/{class_id}/roster")
    assert roster_resp.status_code == 200
    roster = roster_resp.json()
    assert roster["class_id"] == class_id
    assert len(roster["students"]) == 1
    assert roster["students"][0]["student_name"] == "Rohan Verma"
    assert roster["students"][0]["attendance_count"] == 1
    assert roster["students"][0]["submission_count"] == 1
    assert client.get("/api/v1/classes/missing-id/roster").status_code == 404

    # Link ephemeral live room to class_id -> updates active_room_code -> clears on end_room.
    room_resp = client.post("/api/rooms", json={"class_id": class_id})
    assert room_resp.status_code == 201, room_resp.text
    room = room_resp.json()
    room_code = room["code"]
    teacher_token = room["teacher_token"]

    linked = client.get(f"/api/v1/classes/by-code/{code}")
    assert linked.status_code == 200
    assert linked.json()["active_room_code"] == room_code

    with client.websocket_connect(
        f"/ws/rooms/{room_code}?role=teacher&token={teacher_token}"
    ) as tws:
        _receive_until_type(tws, "state_sync")
        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")

    cleared = client.get(f"/api/v1/classes/by-code/{code}")
    assert cleared.status_code == 200
    assert cleared.json()["active_room_code"] is None

    # Persistence across fresh client reconnect.
    fresh = TestClient(app)
    persisted = fresh.get(f"/api/v1/classes/by-code/{code}")
    assert persisted.status_code == 200
    assert persisted.json()["name"] == "Class 12 Physics A"

    # Delete class cascades enrollments, attendance_logs, submissions.
    del_resp = fresh.delete(f"/api/v1/classes/{class_id}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True, "id": class_id}
    assert fresh.delete(f"/api/v1/classes/{class_id}").status_code == 404
    assert fresh.get(f"/api/v1/classes/by-code/{code}").status_code == 404

    check_conn = sqlite3.connect(str(db_file))
    try:
        for table in ("classes", "enrollments", "attendance_logs", "submissions"):
            count = check_conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            assert count == 0, f"Expected 0 rows in {table} after cascade delete, found {count}"
    finally:
        check_conn.close()


def test_temp_dir_cleanup_zero_winerror32(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify SQLite handles are always closed so Windows TemporaryDirectory cleanup succeeds."""
    with tempfile.TemporaryDirectory() as td:
        db_file = Path(td) / "winerror32_check.db"
        monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
        client = TestClient(app)

        cls = client.post("/api/v1/classes", json={"name": "Cleanup Check"})
        assert cls.status_code == 201
        cid = cls.json()["id"]
        code = cls.json()["code"]
        assert client.get(f"/api/v1/classes/by-code/{code}").status_code == 200
        assert client.put("/api/v1/profile", json={"display_name": "Tester"}).status_code == 200
        assert client.get("/api/v1/profile").status_code == 200
        assert client.post(
            f"/api/v1/classes/by-code/{code}/join",
            json={"student_id": "s-clean", "student_name": "Clean Student"},
        ).status_code == 200
        assert client.get(f"/api/v1/classes/{cid}/roster").status_code == 200
        assert client.delete(f"/api/v1/classes/{cid}").status_code == 200
