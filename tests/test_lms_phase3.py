"""Tests for Phase 3 LMS: section sync, WebRTC signaling relay, moderation, attendance logs/CSV, and live doubts."""

from __future__ import annotations

import csv
import io
import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 20) -> dict[str, Any]:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


def _make_class(client: TestClient, name: str = "Phase 3 Physics") -> dict[str, Any]:
    resp = client.post(
        "/api/v1/classes",
        json={"name": name, "subject": "Physics", "teacher_name": "Ms. Rao"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_ws_section_sync_welcome_order_webrtc_relay_and_moderation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase3_ws.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    cls = _make_class(client)
    room = client.post("/api/rooms", json={"class_id": cls["id"]}).json()
    code = room["code"]
    token = room["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        # Backwards-compat: peer metadata embedded directly in initial state_sync frame.
        first_t = tws.receive_json()
        assert first_t["type"] == "state_sync"
        t_peer_id = first_t["peer_id"]
        assert t_peer_id.startswith("t_")
        assert first_t["role"] == "teacher"
        assert first_t["session_id"]

        with client.websocket_connect(
            f"/ws/rooms/{code}?role=student&student_id=stu-1&display_name=Asha"
        ) as s1:
            first_s1 = s1.receive_json()
            assert first_s1["type"] == "state_sync"
            s1_peer_id = first_s1["peer_id"]
            assert s1_peer_id.startswith("s_")

            # 1. Section/block pointer sync
            tws.send_json(
                {
                    "type": "sync_state",
                    "payload": {
                        "doc_id": "demo",
                        "page": 1,
                        "active_block_id": "p1_b02",
                        "active_section_title": "Wavefront Principle",
                    },
                }
            )
            synced = _receive_until_type(s1, "state_sync")
            assert synced["state"]["active_block_id"] == "p1_b02"
            assert synced["state"]["active_section_title"] == "Wavefront Principle"

            # 2. WebRTC signaling relay with server-stamped from_peer_id (spoof ignored)
            tws.send_json(
                {
                    "type": "rtc_offer",
                    "target_peer_id": s1_peer_id,
                    "from_peer_id": "spoofed_peer",
                    "sdp": {"type": "offer", "sdp": "v=0"},
                }
            )
            offer = _receive_until_type(s1, "rtc_offer")
            assert offer["from_peer_id"] == t_peer_id
            assert offer["from_peer_id"] != "spoofed_peer"
            assert offer["sdp"]["type"] == "offer"

            s1.send_json(
                {
                    "type": "rtc_answer",
                    "target_peer_id": t_peer_id,
                    "from_peer_id": "fake_id",
                    "sdp": {"type": "answer", "sdp": "v=0"},
                }
            )
            ans = _receive_until_type(tws, "rtc_answer")
            assert ans["from_peer_id"] == s1_peer_id

            s1.send_json(
                {
                    "type": "rtc_ice",
                    "target_peer_id": t_peer_id,
                    "candidate": {"candidate": "cand-1"},
                }
            )
            ice = _receive_until_type(tws, "rtc_ice")
            assert ice["from_peer_id"] == s1_peer_id

            # Unknown target peer is handled safely without crashing room
            s1.send_json(
                {
                    "type": "rtc_ice",
                    "target_peer_id": "s_doesnotexist",
                    "candidate": {"candidate": "cand-drop"},
                }
            )

            # 3. Raise hand / lower hand + student audio_state gated on mic_allowed
            s1.send_json({"type": "audio_state", "mic_on": True, "speaking": True})
            s1.send_json({"type": "raise_hand"})
            p_update = _receive_until_type(tws, "participants_update")
            while not any(p["peer_id"] == s1_peer_id and p["hand_raised"] for p in p_update["participants"]):
                p_update = _receive_until_type(tws, "participants_update")
            s1_state = next(p for p in p_update["participants"] if p["peer_id"] == s1_peer_id)
            assert s1_state["mic_allowed"] is False
            assert s1_state["mic_on"] is False

            # Teacher grants mic -> clears hand_raised, sets mic_allowed=True
            tws.send_json({"type": "grant_mic", "target_peer_id": s1_peer_id})
            p_grant = _receive_until_type(s1, "participants_update")
            while not any(p["peer_id"] == s1_peer_id and p["mic_allowed"] for p in p_grant["participants"]):
                p_grant = _receive_until_type(s1, "participants_update")
            granted = next(p for p in p_grant["participants"] if p["peer_id"] == s1_peer_id)
            assert granted["hand_raised"] is False

            # Student can now turn mic on
            s1.send_json({"type": "audio_state", "mic_on": True, "speaking": True})
            p_live = _receive_until_type(tws, "participants_update")
            while not any(p["peer_id"] == s1_peer_id and p["mic_on"] for p in p_live["participants"]):
                p_live = _receive_until_type(tws, "participants_update")

            # Teacher revokes mic -> clears mic_allowed and mic_on
            tws.send_json({"type": "revoke_mic", "target_peer_id": s1_peer_id})
            p_rev = _receive_until_type(s1, "participants_update")
            while any(p["peer_id"] == s1_peer_id and p["mic_allowed"] for p in p_rev["participants"]):
                p_rev = _receive_until_type(s1, "participants_update")
            revoked = next(p for p in p_rev["participants"] if p["peer_id"] == s1_peer_id)
            assert revoked["mic_on"] is False

            # Lower hand explicitly works too
            s1.send_json({"type": "raise_hand"})
            s1.send_json({"type": "lower_hand"})
            p_low = _receive_until_type(tws, "participants_update")
            while any(p["peer_id"] == s1_peer_id and p["hand_raised"] for p in p_low["participants"]):
                p_low = _receive_until_type(tws, "participants_update")

            # 4. Mid-class live doubt escalation & resolution
            s1.send_json(
                {
                    "type": "raise_live_doubt",
                    "question_text": "Why do coherent sources stay in phase?",
                    "ai_attempt": "Because their phase difference is constant.",
                    "doc_id": "demo",
                    "page_number": 1,
                    "block_id": "p1_b02",
                    "region_label": "Wavefront Principle",
                }
            )
            ack = _receive_until_type(s1, "live_doubt_ack")
            raised = _receive_until_type(tws, "live_doubt_raised")
            doubt_id = ack["doubt"]["id"]
            assert raised["doubt"]["id"] == doubt_id
            assert raised["doubt"]["ai_attempt"] == "Because their phase difference is constant."
            assert raised["doubt"]["status"] == "open"

            tws.send_json(
                {
                    "type": "resolve_live_doubt",
                    "doubt_id": doubt_id,
                    "reply_text": "Think of two synchronized ripples.",
                }
            )
            _receive_until_type(tws, "live_doubt_resolved")
            resolved = _receive_until_type(s1, "live_doubt_resolved")
            assert resolved["doubt_id"] == doubt_id
            assert resolved["doubt"]["status"] == "answered"
            assert resolved["reply_text"] == "Think of two synchronized ripples."

        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")

    # Verify live doubt persisted to SQLite
    doubts = client.get(f"/api/v1/classes/{cls['id']}/doubts?status=answered&mode=live").json()["doubts"]
    assert any(d["id"] == doubt_id and d["reply_text"] == "Think of two synchronized ripples." for d in doubts)


def test_auto_attendance_logging_status_patch_and_csv_escape(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase3_att.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    cls = _make_class(client, name="Attendance Class")
    cid = cls["id"]
    room = client.post("/api/rooms", json={"class_id": cid}).json()
    code = room["code"]
    token = room["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")
        with client.websocket_connect(
            f"/ws/rooms/{code}?role=student&student_id=stu-csv&display_name=%3DCMD_EVIL"
        ) as sws:
            _receive_until_type(sws, "state_sync")
        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")

    att_resp = client.get(f"/api/v1/classes/{cid}/attendance")
    assert att_resp.status_code == 200, att_resp.text
    att = att_resp.json()
    assert att["summary"]["total_sessions"] == 1
    assert att["summary"]["unique_students"] == 1
    assert len(att["logs"]) == 1
    log = att["logs"][0]
    assert log["joined_at"] is not None
    assert log["left_at"] is not None
    assert log["duration_sec"] >= 0
    assert log["status"] == "present"

    # PATCH valid + 422 invalid + 404 unknown
    assert (
        client.patch(f"/api/v1/attendance/{log['id']}", json={"status": "late"}).status_code == 200
    )
    assert (
        client.patch(f"/api/v1/attendance/{log['id']}", json={"status": "invalid"}).status_code
        == 422
    )
    assert (
        client.patch("/api/v1/attendance/missing-id", json={"status": "present"}).status_code
        == 404
    )

    # CSV export neutralizes leading formula chars
    csv_resp = client.get(f"/api/v1/classes/{cid}/attendance.csv")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    rows = list(csv.reader(io.StringIO(csv_resp.text)))
    assert len(rows) == 2
    assert rows[1][0].startswith("'=CMD_EVIL"), f"Expected formula escape, got {rows[1]}"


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
