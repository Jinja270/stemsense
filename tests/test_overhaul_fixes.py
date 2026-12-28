"""Regression tests for product overhaul fixes (roster, quiz submit, text assignments, DELETE room)."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app
from api.app.storage.classroom_db import init_classroom_db


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 10) -> dict[str, Any]:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


def _use_isolated_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_path = tmp_path / "overhaul_fixes.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_path))
    init_classroom_db(db_path)
    return db_path


def test_roster_pre_enroll_bulk_delete_and_claim_on_join(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _use_isolated_db(tmp_path, monkeypatch)
    client = TestClient(app)

    cls_res = client.post(
        "/api/v1/classes",
        json={"name": "Optics 201", "subject": "Physics", "teacher_name": "Dr. Rao"},
    )
    assert cls_res.status_code == 201, cls_res.text
    cls = cls_res.json()
    class_id = cls["id"]
    join_code = cls["code"]

    # Single pre-enroll as invited
    add_res = client.post(
        f"/api/v1/classes/{class_id}/roster",
        json={"full_name": "Aarav Sharma", "email": "Aarav@School.Edu"},
    )
    assert add_res.status_code == 201, add_res.text
    aarav = add_res.json()
    assert aarav["status"] == "invited"
    assert aarav["email"] == "aarav@school.edu"

    # Bulk add with one duplicate (by email) and two new entries
    bulk_res = client.post(
        f"/api/v1/classes/{class_id}/roster/bulk",
        json={
            "entries": [
                {"full_name": "Aarav Sharma", "email": "aarav@school.edu"},
                {"full_name": "Meera Iyer", "email": "meera@school.edu"},
                {"full_name": "Kabir Verma", "email": ""},
            ]
        },
    )
    assert bulk_res.status_code == 201, bulk_res.text
    bulk = bulk_res.json()
    assert bulk["added_count"] == 2
    assert bulk["skipped_count"] == 1
    assert len(bulk["students"]) == 3
    assert all(s["status"] == "invited" for s in bulk["students"])

    # Claim-on-join by email (no duplicate row)
    join_email_res = client.post(
        f"/api/v1/classes/by-code/{join_code}/join",
        json={
            "student_id": "stu-aarav-real",
            "student_name": "Aarav S.",
            "email": "AARAV@school.edu",
        },
    )
    assert join_email_res.status_code == 200, join_email_res.text

    # Claim-on-join by case-insensitive name (no email provided)
    join_name_res = client.post(
        f"/api/v1/classes/by-code/{join_code}/join",
        json={
            "student_id": "stu-kabir-real",
            "student_name": "kabir verma",
        },
    )
    assert join_name_res.status_code == 200, join_name_res.text

    roster_res = client.get(f"/api/v1/classes/{class_id}/roster")
    assert roster_res.status_code == 200, roster_res.text
    students = roster_res.json()["students"]
    assert len(students) == 3

    by_sid = {s["student_id"]: s for s in students}
    assert by_sid["stu-aarav-real"]["status"] == "joined"
    assert by_sid["stu-aarav-real"]["email"] == "aarav@school.edu"
    assert by_sid["stu-kabir-real"]["status"] == "joined"

    meera = next(s for s in students if s["email"] == "meera@school.edu")
    assert meera["status"] == "invited"

    # Delete invited student
    del_res = client.delete(f"/api/v1/classes/{class_id}/roster/{meera['student_id']}")
    assert del_res.status_code == 200, del_res.text
    del_missing = client.delete(f"/api/v1/classes/{class_id}/roster/{meera['student_id']}")
    assert del_missing.status_code == 404

    roster_after = client.get(f"/api/v1/classes/{class_id}/roster").json()["students"]
    assert len(roster_after) == 2


def test_legacy_enrollments_table_migration(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE classes (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                subject TEXT DEFAULT '',
                teacher_name TEXT DEFAULT '',
                active_room_code TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE enrollments (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                joined_at TEXT NOT NULL,
                UNIQUE(class_id, student_id)
            );
            INSERT INTO classes (id, code, name, subject, teacher_name, created_at)
            VALUES ('c1', 'ABC123', 'Legacy Class', 'Math', 'Teacher', '2026-01-01T00:00:00Z');
            INSERT INTO enrollments (id, class_id, student_id, student_name, joined_at)
            VALUES ('e1', 'c1', 's1', 'Legacy Student', '2026-01-01T00:00:00Z');
            """
        )
        conn.commit()
    finally:
        conn.close()

    # Running init_classroom_db must add email and status columns without losing data
    init_classroom_db(db_path)

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(enrollments)").fetchall()}
        assert {"email", "status"}.issubset(cols)
        row = conn.execute("SELECT student_id, email, status FROM enrollments WHERE id = 'e1'").fetchone()
        assert row is not None
        assert row["student_id"] == "s1"
        assert row["email"] == ""
        assert row["status"] == "joined"
    finally:
        conn.close()


def test_quiz_submit_auto_grading_list_and_dict_answers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _use_isolated_db(tmp_path, monkeypatch)
    client = TestClient(app)

    cls = client.post(
        "/api/v1/classes",
        json={"name": "Wave Optics", "subject": "Physics", "teacher_name": "Prof"},
    ).json()
    class_id = cls["id"]

    quiz_res = client.post(
        f"/api/v1/classes/{class_id}/quizzes",
        json={
            "title": "Diffraction Quick Quiz",
            "published": True,
            "questions": [
                {
                    "id": "q1",
                    "question": "SI unit of wavelength?",
                    "options": ["Meter", "Hertz"],
                    "correct_index": 0,
                    "points": 2,
                    "explanation": "Wavelength is a length.",
                },
                {
                    "id": "q2",
                    "question": "Fringe width when wavelength doubles?",
                    "options": ["Halves", "Doubles"],
                    "correct_index": 1,
                    "points": 3,
                    "explanation": "Directly proportional.",
                },
            ],
        },
    )
    assert quiz_res.status_code == 201, quiz_res.text
    quiz_id = quiz_res.json()["id"]

    # Missing quiz returns 404
    missing = client.post(
        "/api/v1/quizzes/nonexistent-id/submit",
        json={"student_id": "s1", "answers": [0, 1]},
    )
    assert missing.status_code == 404

    # List answers: 1 right (2 pts) + 1 wrong (0 pts) = 2 / 5
    sub_list = client.post(
        f"/api/v1/quizzes/{quiz_id}/submit",
        json={"student_id": "stu-list", "student_name": "List Student", "answers": [0, 0]},
    )
    assert sub_list.status_code == 201, sub_list.text
    body_list = sub_list.json()
    assert body_list["score"] == 2
    assert body_list["total_points"] == 5
    assert len(body_list["results"]) == 2
    assert body_list["results"][0]["is_correct"] is True
    assert body_list["results"][1]["is_correct"] is False

    # Dict answers keyed by question id: both correct = 5 / 5
    sub_dict = client.post(
        f"/api/v1/quizzes/{quiz_id}/submit",
        json={
            "student_id": "stu-dict",
            "student_name": "Dict Student",
            "answers": {"q1": 0, "q2": 1},
        },
    )
    assert sub_dict.status_code == 201, sub_dict.text
    body_dict = sub_dict.json()
    assert body_dict["score"] == 5
    assert body_dict["total_points"] == 5
    assert all(r["is_correct"] for r in body_dict["results"])


def test_text_assignment_submit_list_grade_and_student_work(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _use_isolated_db(tmp_path, monkeypatch)
    client = TestClient(app)

    cls = client.post(
        "/api/v1/classes",
        json={"name": "Mechanics", "subject": "Physics", "teacher_name": "Dr. Sen"},
    ).json()
    class_id = cls["id"]
    join_code = cls["code"]

    join_res = client.post(
        f"/api/v1/classes/by-code/{join_code}/join",
        json={"student_id": "stu-text-1", "student_name": "Riya Das"},
    )
    assert join_res.status_code == 200, join_res.text

    asn_res = client.post(
        f"/api/v1/classes/{class_id}/assignments",
        json={
            "title": "Explain Snell's Law",
            "description": "Write 2 sentences explaining refraction.",
            "max_points": 10,
            "published": True,
        },
    )
    assert asn_res.status_code == 201, asn_res.text
    assignment_id = asn_res.json()["id"]

    # Submit text
    sub_res = client.post(
        f"/api/v1/assignments/{assignment_id}/submit",
        json={
            "student_id": "stu-text-1",
            "student_name": "Riya Das",
            "text_content": "Light bends when entering a medium with a different refractive index.",
        },
    )
    assert sub_res.status_code == 201, sub_res.text
    sub = sub_res.json()
    assert sub["status"] == "submitted"
    submission_id = sub["id"]

    # Resubmit updates existing record (idempotent per student/assignment)
    resub_res = client.post(
        f"/api/v1/assignments/{assignment_id}/submit",
        json={
            "student_id": "stu-text-1",
            "student_name": "Riya Das",
            "text_content": "n1 * sin(theta1) = n2 * sin(theta2) describes light bending at an interface.",
        },
    )
    assert resub_res.status_code == 201, resub_res.text
    assert resub_res.json()["id"] == submission_id

    # List submissions for teacher
    list_res = client.get(f"/api/v1/assignments/{assignment_id}/submissions")
    assert list_res.status_code == 200, list_res.text
    subs = list_res.json()["submissions"]
    assert len(subs) == 1
    assert "n1 * sin(theta1)" in subs[0]["text_content"]

    # Grade submission
    grade_res = client.post(
        f"/api/v1/assignments/{assignment_id}/submissions/{submission_id}/grade",
        json={"score": 9.5, "feedback": "Clear explanation and accurate formula."},
    )
    assert grade_res.status_code == 200, grade_res.text
    graded = grade_res.json()
    assert graded["status"] == "graded"
    assert graded["score"] == 9.5
    assert "accurate formula" in graded["feedback"]

    # Verify student work endpoint exposes nested submission object
    work_res = client.get("/api/v1/students/stu-text-1/work")
    assert work_res.status_code == 200, work_res.text
    work_items = work_res.json().get("items") or work_res.json().get("work") or []
    asn_item = next(
        (item for item in work_items if item.get("assignment_id") == assignment_id or item.get("id") == assignment_id),
        None,
    )
    assert asn_item is not None, f"Missing assignment item in {work_items}"
    assert asn_item["submission"] is not None
    assert asn_item["submission"]["status"] == "graded"
    assert asn_item["submission"]["score"] == 9.5
    assert asn_item["submission"]["feedback"] == "Clear explanation and accurate formula."


def test_delete_room_auth_errors_and_room_closed_broadcast() -> None:
    client = TestClient(app)

    # Unknown room -> 404
    not_found = client.delete("/api/rooms/9999?token=doesnotmatter")
    assert not_found.status_code == 404

    created = client.post("/api/rooms")
    assert created.status_code == 201, created.text
    code = created.json()["code"]
    teacher_token = created.json()["teacher_token"]

    # Missing or invalid token -> 403
    assert client.delete(f"/api/rooms/{code}").status_code == 403
    assert client.delete(f"/api/rooms/{code}?token=wrong-token").status_code == 403

    with client.websocket_connect(f"/ws/rooms/{code}?role=student&name=Alice") as student_ws:
        _receive_until_type(student_ws, "state_sync")

        del_res = client.delete(f"/api/rooms/{code}?token={teacher_token}")
        assert del_res.status_code == 200, del_res.text
        assert del_res.json()["closed"] is True
        assert del_res.json()["room_code"] == code

        closed_msg = _receive_until_type(student_ws, "room_closed")
        assert closed_msg["room_code"] == code
        assert closed_msg["reason"] == "teacher_ended"

        ended_msg = _receive_until_type(student_ws, "room_ended")
        assert ended_msg["reason"] == "teacher_ended"

    # Room is gone afterward
    assert client.get(f"/api/rooms/{code}").status_code == 404
    assert client.delete(f"/api/rooms/{code}?token={teacher_token}").status_code == 404
