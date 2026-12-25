"""Tests for Classroom Sync ephemeral HTTP/WebSocket rooms (api/app/rooms.py)."""

from __future__ import annotations

import asyncio
import re
import socket
import time
from typing import Any

from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from api.app.main import app
from api.app.rooms import (
    WS_CLOSE_INVALID,
    WS_CLOSE_NOT_FOUND,
    WS_CLOSE_UNAUTHORIZED,
    ClassroomRoomManager,
    detect_local_lan_ip,
    get_room_manager,
)


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 10) -> dict[str, Any]:
    """Read JSON frames from a WebSocket until a message matching target_type arrives."""
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


def _create_room(client: TestClient, **kwargs: Any) -> dict[str, Any]:
    resp = client.post("/api/rooms", **kwargs)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_create_and_get_room_contract_and_no_token_leak() -> None:
    client = TestClient(app)
    created = _create_room(client)

    code = created["code"]
    assert re.fullmatch(r"[1-9][0-9]{3}", code)
    assert isinstance(created["teacher_token"], str) and len(created["teacher_token"]) >= 20
    assert created["join_url"].endswith(f"/?room={code}")
    assert isinstance(created["lan_ip"], str) and len(created["lan_ip"]) > 0
    assert created["student_count"] == 0
    assert created["repeat_requests"] == 0
    assert created["quiz_answered_count"] == 0
    assert created["quiz_correct_count"] == 0
    assert created["state"]["doc_id"] is None
    assert created["state"]["page"] is None
    assert created["state"]["tour_step"] is None
    assert created["state"]["pushed_quiz"] is None

    status_resp = client.get(f"/api/rooms/{code}")
    assert status_resp.status_code == 200
    public_data = status_resp.json()
    assert public_data["code"] == code
    assert "teacher_token" not in public_data
    assert public_data["state"]["doc_id"] is None

    # Invalid / unknown room codes return 404.
    assert client.get("/api/rooms/0000").status_code == 404
    assert client.get("/api/rooms/abcd").status_code == 404
    assert client.get("/api/rooms/9999").status_code in {200, 404}
    assert client.get("/api/rooms/12345").status_code == 404

    # Cleanup
    with client.websocket_connect(
        f"/ws/rooms/{code}?role=teacher&token={created['teacher_token']}"
    ) as teacher_ws:
        _receive_until_type(teacher_ws, "state_sync")
        _receive_until_type(teacher_ws, "tally_update")
        teacher_ws.send_json({"type": "end_room"})
        _receive_until_type(teacher_ws, "room_ended")


def test_websocket_rejects_invalid_code_token_and_role() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code = created["code"]
    token = created["teacher_token"]

    try:
        # Invalid/unknown room code -> 4404
        with client.websocket_connect("/ws/rooms/0001?role=student") as ws:
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_json()
            assert exc_info.value.code == WS_CLOSE_NOT_FOUND

        # Missing teacher token -> 4403
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher") as ws:
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_json()
            assert exc_info.value.code == WS_CLOSE_UNAUTHORIZED

        # Wrong teacher token -> 4403
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token=wrong-token") as ws:
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_json()
            assert exc_info.value.code == WS_CLOSE_UNAUTHORIZED

        # Invalid role -> 4400
        with client.websocket_connect(f"/ws/rooms/{code}?role=admin") as ws:
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_json()
            assert exc_info.value.code == WS_CLOSE_INVALID
    finally:
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
            _receive_until_type(tws, "state_sync")
            tws.send_json({"type": "end_room"})
            _receive_until_type(tws, "room_ended")


def test_unauthorized_student_writes_are_rejected_without_mutation() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code = created["code"]
    token = created["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")
        _receive_until_type(tws, "tally_update")

        with client.websocket_connect(f"/ws/rooms/{code}?role=student") as sws:
            _receive_until_type(sws, "state_sync")
            _receive_until_type(tws, "tally_update")

            for bad_msg in (
                {"type": "sync_state", "payload": {"doc_id": "hacked", "page": 99}},
                {
                    "type": "push_quiz",
                    "quiz": {
                        "question": "Should fail?",
                        "options": ["Yes", "No"],
                        "correct_index": 0,
                    },
                },
                {"type": "clear_repeat_pings"},
                {"type": "end_room"},
            ):
                sws.send_json(bad_msg)
                err = _receive_until_type(sws, "error")
                assert err["message"] == "Unauthorized"

            public_data = client.get(f"/api/rooms/{code}").json()
            assert public_data["state"]["doc_id"] is None
            assert public_data["state"]["page"] is None
            assert public_data["state"]["pushed_quiz"] is None

        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")


def test_sync_state_broadcast_late_join_and_repeat_pings() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code = created["code"]
    token = created["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")
        _receive_until_type(tws, "tally_update")

        with (
            client.websocket_connect(f"/ws/rooms/{code}?role=student") as s1,
            client.websocket_connect(f"/ws/rooms/{code}?role=student") as s2,
        ):
            _receive_until_type(s1, "state_sync")
            _receive_until_type(s2, "state_sync")
            tally = _receive_until_type(tws, "tally_update")
            while tally["student_count"] < 2:
                tally = _receive_until_type(tws, "tally_update")
            assert tally["student_count"] == 2

            # Teacher broadcasts state update to both students.
            tws.send_json(
                {
                    "type": "sync_state",
                    "payload": {
                        "doc_id": "demo",
                        "page": 3,
                        "active_figure_id": "p1_b04_fig11_2",
                        "tour_step": 1,
                        "math_equation_id": "eq_1",
                        "math_node_path": [0, "num"],
                    },
                }
            )
            ack = _receive_until_type(tws, "state_ack")
            assert ack["state"]["tour_step"] == 1

            s1_sync = _receive_until_type(s1, "state_sync")
            s2_sync = _receive_until_type(s2, "state_sync")
            for sync in (s1_sync, s2_sync):
                assert sync["state"]["doc_id"] == "demo"
                assert sync["state"]["page"] == 3
                assert sync["state"]["active_figure_id"] == "p1_b04_fig11_2"
                assert sync["state"]["tour_step"] == 1
                assert sync["state"]["math_equation_id"] == "eq_1"
                assert sync["state"]["math_node_path"] == [0, "num"]

            # Late-joining student immediately receives latest snapshot.
            with client.websocket_connect(f"/ws/rooms/{code}?role=student") as s3:
                s3_sync = _receive_until_type(s3, "state_sync")
                assert s3_sync["state"]["doc_id"] == "demo"
                assert s3_sync["state"]["page"] == 3
                assert s3_sync["state"]["tour_step"] == 1
                assert s3_sync["student_count"] == 3

            # Anonymous repeat pings increment and teacher clear resets them.
            s1.send_json({"type": "ping_repeat"})
            assert _receive_until_type(s1, "ack")["event"] == "ping_repeat"
            s2.send_json({"type": "ping_repeat"})
            assert _receive_until_type(s2, "ack")["event"] == "ping_repeat"

            repeat_tally = _receive_until_type(tws, "tally_update")
            while repeat_tally["repeat_requests"] < 2:
                repeat_tally = _receive_until_type(tws, "tally_update")
            assert repeat_tally["repeat_requests"] == 2

            tws.send_json({"type": "clear_repeat_pings"})
            cleared = _receive_until_type(tws, "tally_update")
            assert cleared["repeat_requests"] == 0

        tws.send_json({"type": "end_room"})
        _receive_until_type(tws, "room_ended")


def test_push_quiz_resets_tallies_dedupes_answers_and_end_room_deletes() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code = created["code"]
    token = created["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")
        _receive_until_type(tws, "tally_update")

        with (
            client.websocket_connect(f"/ws/rooms/{code}?role=student") as s1,
            client.websocket_connect(f"/ws/rooms/{code}?role=student") as s2,
        ):
            _receive_until_type(s1, "state_sync")
            _receive_until_type(s2, "state_sync")

            tws.send_json(
                {
                    "type": "push_quiz",
                    "quiz": {
                        "id": "quiz-1",
                        "question": "Ohm's law relates V, I, and R as?",
                        "options": ["V = IR", "V = I + R", "V = R / I"],
                        "correct_index": 0,
                        "explanation": "Potential difference equals current times resistance.",
                    },
                }
            )
            t_quiz = _receive_until_type(tws, "quiz_pushed")
            assert t_quiz["quiz"]["id"] == "quiz-1"
            s1_sync = _receive_until_type(s1, "state_sync")
            s1_quiz = _receive_until_type(s1, "quiz_pushed")
            s2_quiz = _receive_until_type(s2, "quiz_pushed")
            assert s1_sync["state"]["pushed_quiz"]["id"] == "quiz-1"
            assert s1_quiz["quiz"]["id"] == "quiz-1"
            assert s2_quiz["quiz"]["id"] == "quiz-1"

            # s1 answers correctly twice -> deduped to 1.
            s1.send_json({"type": "quiz_answer", "quiz_id": "quiz-1", "correct": True})
            ack1 = _receive_until_type(s1, "ack")
            assert ack1["event"] == "quiz_answer" and ack1["duplicate"] is False

            s1.send_json({"type": "quiz_answer", "quiz_id": "quiz-1", "correct": True})
            ack_dup = _receive_until_type(s1, "ack")
            assert ack_dup["event"] == "quiz_answer" and ack_dup["duplicate"] is True

            # s2 answers incorrectly once -> total 2 answered, 1 correct.
            s2.send_json({"type": "quiz_answer", "quiz_id": "quiz-1", "correct": False})
            ack2 = _receive_until_type(s2, "ack")
            assert ack2["event"] == "quiz_answer" and ack2["duplicate"] is False

            tally = _receive_until_type(tws, "tally_update")
            while tally["quiz_answered_count"] < 2:
                tally = _receive_until_type(tws, "tally_update")
            assert tally["quiz_answered_count"] == 2
            assert tally["quiz_correct_count"] == 1

            # Pushing a second quiz resets tallies and per-socket dedupe.
            tws.send_json(
                {
                    "type": "push_quiz",
                    "quiz": {
                        "id": "quiz-2",
                        "question": "SI unit of resistance?",
                        "options": ["Ohm", "Watt", "Volt"],
                        "correct_index": 0,
                    },
                }
            )
            reset_tally = _receive_until_type(tws, "tally_update")
            assert reset_tally["quiz_answered_count"] == 0
            assert reset_tally["quiz_correct_count"] == 0
            _receive_until_type(s1, "quiz_pushed")

            s1.send_json({"type": "quiz_answer", "quiz_id": "quiz-2", "correct": True})
            ack_q2 = _receive_until_type(s1, "ack")
            assert ack_q2["event"] == "quiz_answer" and ack_q2["duplicate"] is False

            # end_room notifies everyone and deletes room.
            tws.send_json({"type": "end_room"})
            assert _receive_until_type(tws, "room_ended")["code"] == code
            assert _receive_until_type(s1, "room_ended")["code"] == code
            assert _receive_until_type(s2, "room_ended")["code"] == code

    assert client.get(f"/api/rooms/{code}").status_code == 404


def test_idle_ttl_expiry_cleans_up_room(monkeypatch: pytest.MonkeyPatch) -> None:
    manager = ClassroomRoomManager(ttl_seconds=10.0, max_rooms=10)
    base_time = time.monotonic()

    monkeypatch.setattr(time, "monotonic", lambda: base_time)
    room = asyncio.run(manager.create_room())
    code = room["code"]
    assert asyncio.run(manager.get_room_public(code)) is not None

    # Advance monotonic clock past idle TTL.
    monkeypatch.setattr(time, "monotonic", lambda: base_time + 11.0)
    removed = asyncio.run(manager.cleanup_expired())
    assert removed == 1
    assert asyncio.run(manager.get_room_public(code)) is None


def test_detect_local_lan_ip_offline_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    def _raise_oserror(*args: Any, **kwargs: Any) -> Any:
        raise OSError("network unreachable")

    class _OfflineSocket:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        def settimeout(self, timeout: float) -> None:
            pass

        def connect(self, address: Any) -> None:
            raise OSError("network unreachable")

        def close(self) -> None:
            pass

    monkeypatch.setattr(socket, "socket", _OfflineSocket)
    monkeypatch.setattr(socket, "getaddrinfo", _raise_oserror)

    assert detect_local_lan_ip() == "127.0.0.1"


def test_origin_host_sanitization_and_room_manager_singleton() -> None:
    client = TestClient(app)
    created = _create_room(client, json={"origin_host": "192.168.1.42:3000"})
    assert created["join_url"] == f"http://192.168.1.42:3000/?room={created['code']}"

    bad_origin = _create_room(client, json={"origin_host": "javascript:alert(1)"})
    assert "javascript:" not in bad_origin["join_url"]
    assert bad_origin["join_url"].endswith(f"/?room={bad_origin['code']}")

    manager = get_room_manager()
    for item in (created, bad_origin):
        with client.websocket_connect(
            f"/ws/rooms/{item['code']}?role=teacher&token={item['teacher_token']}"
        ) as tws:
            _receive_until_type(tws, "state_sync")
            tws.send_json({"type": "end_room"})
            _receive_until_type(tws, "room_ended")
    assert manager is get_room_manager()
