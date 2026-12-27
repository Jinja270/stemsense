"""Tests for Phase 2 LMS: custom quizzes, assignments, auto-grading, overrides, gradebook CSV, and multi-question push_quiz."""

from __future__ import annotations

import csv
import io
import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 10) -> dict[str, Any]:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


def _make_class(client: TestClient, name: str = "Phase 2 Physics") -> dict[str, Any]:
    resp = client.post(
        "/api/v1/classes",
        json={"name": name, "subject": "Physics", "teacher_name": "Ms. Rao"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_custom_quiz_crud_and_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase2_quiz.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    cls = _make_class(client)
    cid = cls["id"]

    # Validation 422 checks: <2 options, out-of-range correct_index, bad timer.
    bad_payloads = [
        {
            "title": "Too few options",
            "questions": [{"question": "Q1?", "options": ["Only one"], "correct_index": 0}],
        },
        {
            "title": "Bad correct_index",
            "questions": [{"question": "Q1?", "options": ["A", "B"], "correct_index": 5}],
        },
        {
            "title": "Timer too short",
            "time_limit_sec": 3,
            "questions": [{"question": "Q1?", "options": ["A", "B"], "correct_index": 0}],
        },
        {
            "title": "Empty questions",
            "questions": [],
        },
    ]
    for bad in bad_payloads:
        r = client.post(f"/api/v1/classes/{cid}/quizzes", json=bad)
        assert r.status_code == 422, f"Expected 422 for {bad}, got {r.status_code}: {r.text}"

    # 404 on unknown class.
    assert (
        client.post(
            "/api/v1/classes/missing-class/quizzes",
            json={
                "title": "Nope",
                "questions": [{"question": "Q?", "options": ["A", "B"], "correct_index": 0}],
            },
        ).status_code
        == 404
    )

    # Create valid 2-question timed quiz.
    create_resp = client.post(
        f"/api/v1/classes/{cid}/quizzes",
        json={
            "title": "Wave Optics Check",
            "time_limit_sec": 60,
            "is_published": True,
            "questions": [
                {
                    "question": "SI unit of wavelength?",
                    "options": ["Meter", "Hertz", "Watt"],
                    "correct_index": 0,
                    "explanation": "Wavelength is a distance.",
                    "points": 2,
                },
                {
                    "question": "Speed of light in vacuum (approx)?",
                    "options": ["3e6 m/s", "3e8 m/s", "3e10 m/s", "3e5 m/s"],
                    "correct_index": 1,
                    "explanation": "c is approximately 3x10^8 m/s.",
                    "points": 1,
                },
            ],
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    quiz = create_resp.json()
    qid = quiz["id"]
    assert quiz["title"] == "Wave Optics Check"
    assert quiz["time_limit_sec"] == 60
    assert quiz["is_published"] is True
    assert len(quiz["questions"]) == 2
    assert len(quiz["questions"][1]["options"]) == 4

    # List & Get.
    assert qid in [q["id"] for q in client.get(f"/api/v1/classes/{cid}/quizzes").json()["quizzes"]]
    assert client.get(f"/api/v1/quizzes/{qid}").status_code == 200
    assert client.get("/api/v1/quizzes/no-such-quiz").status_code == 404

    # Update title & clear timer to None.
    upd = client.put(
        f"/api/v1/quizzes/{qid}",
        json={"title": "Wave Optics Updated", "time_limit_sec": None, "is_published": False},
    )
    assert upd.status_code == 200, upd.text
    assert upd.json()["title"] == "Wave Optics Updated"
    assert upd.json()["time_limit_sec"] is None
    assert upd.json()["is_published"] is False

    # Delete.
    assert client.delete(f"/api/v1/quizzes/{qid}").status_code == 200
    assert client.delete(f"/api/v1/quizzes/{qid}").status_code == 404


def test_assignments_submissions_autograde_override_gradebook_and_csv_safety(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase2_gradebook.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    cls = _make_class(client, name="Optics 12A")
    cid = cls["id"]
    code = cls["code"]

    # Enroll two students — one with a CSV formula-injection payload name.
    assert (
        client.post(
            f"/api/v1/classes/by-code/{code}/join",
            json={"student_id": "stu-1", "student_name": "Asha"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/classes/by-code/{code}/join",
            json={"student_id": "stu-2", "student_name": "=CMD|'/C calc'!A0"},
        ).status_code
        == 200
    )

    # Create quiz with risky formula-like title too.
    quiz_resp = client.post(
        f"/api/v1/classes/{cid}/quizzes",
        json={
            "title": "+SUM(1,2) Quiz",
            "time_limit_sec": 120,
            "is_published": True,
            "questions": [
                {"question": "Q1", "options": ["A", "B"], "correct_index": 0, "points": 2},
                {"question": "Q2", "options": ["A", "B"], "correct_index": 1, "points": 1},
            ],
        },
    )
    assert quiz_resp.status_code == 201
    qid = quiz_resp.json()["id"]

    # Create assignment linked to quiz + doc.
    asg_resp = client.post(
        f"/api/v1/classes/{cid}/assignments",
        json={
            "title": "Read Ch 11 & Quiz",
            "description": "Focus on interference patterns.",
            "doc_id": "demo",
            "quiz_id": qid,
            "due_at": "2027-01-15",
        },
    )
    assert asg_resp.status_code == 201, asg_resp.text
    aid = asg_resp.json()["id"]
    assert aid in [a["id"] for a in client.get(f"/api/v1/classes/{cid}/assignments").json()["assignments"]]

    # Student work endpoint returns published quiz & linked assignment.
    work = client.get("/api/v1/students/stu-1/work")
    assert work.status_code == 200
    assert len(work.json()["items"]) >= 1

    # Submit stu-1: Q1 correct (2 pts), Q2 wrong (0 pts) => 2/3.
    sub_resp = client.post(
        f"/api/v1/classes/{cid}/submissions",
        json={
            "student_id": "stu-1",
            "student_name": "Asha",
            "quiz_id": qid,
            "assignment_id": aid,
            "answers": [0, 0],
        },
    )
    assert sub_resp.status_code == 201, sub_resp.text
    sub = sub_resp.json()
    sid = sub["id"]
    assert sub["score"] == 2.0
    assert sub["max_score"] == 3.0
    assert len(sub["question_breakdown"]) == 2
    assert sub["question_breakdown"][0]["is_correct"] is True
    assert sub["question_breakdown"][1]["is_correct"] is False

    # Teacher manual override: 2.5 / 3 with feedback.
    override_resp = client.patch(
        f"/api/v1/submissions/{sid}/grade",
        json={"score": 2.5, "max_score": 3.0, "teacher_feedback": "Good reasoning on Q2."},
    )
    assert override_resp.status_code == 200, override_resp.text
    assert override_resp.json()["score"] == 2.5
    assert override_resp.json()["teacher_feedback"] == "Good reasoning on Q2."
    assert override_resp.json()["graded_at"] is not None
    assert client.patch(
        "/api/v1/submissions/no-such-sub/grade",
        json={"score": 1, "max_score": 1, "teacher_feedback": ""},
    ).status_code == 404

    # Gradebook aggregation.
    gb_resp = client.get(f"/api/v1/classes/{cid}/gradebook")
    assert gb_resp.status_code == 200, gb_resp.text
    gb = gb_resp.json()
    assert gb["summary"]["enrolled_count"] == 2
    assert gb["summary"]["submission_count"] == 1
    assert gb["summary"]["graded_count"] == 1
    assert pytest.approx(gb["student_averages"]["stu-1"], abs=0.2) == 83.3

    # CSV export neutralizes leading formula chars (=, +, -, @).
    csv_resp = client.get(f"/api/v1/classes/{cid}/gradebook.csv")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    rows = list(csv.reader(io.StringIO(csv_resp.text)))
    assert len(rows) == 3  # header + 2 students
    assert any(cell.startswith("'+SUM(1,2)") for cell in rows[0]), f"Header not escaped: {rows[0]}"
    assert any(row[0] == "'=CMD|'/C calc'!A0" for row in rows[1:]), f"Student name not escaped: {rows[1:]}"

    # Delete assignment cleanly.
    assert client.delete(f"/api/v1/assignments/{aid}").status_code == 200
    assert client.delete(f"/api/v1/assignments/{aid}").status_code == 404


def test_ws_push_quiz_legacy_and_multiquestion_timed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase2_ws.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    cls = _make_class(client)
    room = client.post("/api/rooms", json={"class_id": cls["id"]}).json()
    code = room["code"]
    token = room["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")
        with client.websocket_connect(f"/ws/rooms/{code}?role=student") as sws:
            _receive_until_type(sws, "state_sync")

            # Legacy single-question push_quiz still works.
            tws.send_json(
                {
                    "type": "push_quiz",
                    "quiz": {
                        "id": "legacy-1",
                        "question": "Unit of force?",
                        "options": ["Newton", "Joule"],
                        "correct_index": 0,
                        "explanation": "Force is measured in Newtons.",
                    },
                }
            )
            legacy = _receive_until_type(sws, "quiz_pushed")["quiz"]
            assert legacy["id"] == "legacy-1"
            assert legacy["question"] == "Unit of force?"

            # New multi-question timed push_quiz.
            tws.send_json(
                {
                    "type": "push_quiz",
                    "quiz": {
                        "id": "multi-1",
                        "title": "Timed Dual Check",
                        "time_limit_sec": 60,
                        "class_id": cls["id"],
                        "custom_quiz_id": "cq-1",
                        "questions": [
                            {
                                "id": "q1",
                                "question": "Unit of energy?",
                                "options": ["Joule", "Volt"],
                                "correct_index": 0,
                                "points": 1,
                            },
                            {
                                "id": "q2",
                                "question": "Unit of power?",
                                "options": ["Ohm", "Watt"],
                                "correct_index": 1,
                                "points": 1,
                            },
                        ],
                    },
                }
            )
            multi = _receive_until_type(sws, "quiz_pushed")["quiz"]
            assert multi["title"] == "Timed Dual Check"
            assert multi["time_limit_sec"] == 60
            assert multi["class_id"] == cls["id"]
            assert len(multi["questions"]) == 2

        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")


def test_phase2_temp_dir_cleanup_zero_winerror32(monkeypatch: pytest.MonkeyPatch) -> None:
    with tempfile.TemporaryDirectory() as td:
        db_file = Path(td) / "phase2_cleanup.db"
        monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
        client = TestClient(app)

        cls = _make_class(client)
        cid = cls["id"]
        q = client.post(
            f"/api/v1/classes/{cid}/quizzes",
            json={
                "title": "Cleanup Quiz",
                "is_published": True,
                "questions": [{"question": "Q1", "options": ["A", "B"], "correct_index": 0}],
            },
        ).json()
        client.post(
            f"/api/v1/classes/{cid}/submissions",
            json={"student_id": "s1", "student_name": "S1", "quiz_id": q["id"], "answers": [0]},
        )
        assert client.get(f"/api/v1/classes/{cid}/gradebook").status_code == 200
        assert client.get(f"/api/v1/classes/{cid}/gradebook.csv").status_code == 200
        assert client.delete(f"/api/v1/classes/{cid}").status_code == 200
