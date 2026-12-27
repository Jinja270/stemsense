"""Ephemeral in-memory Classroom Sync room manager and HTTP/WebSocket routes.

No database, no cloud broker, and no stored student identities or PII.
Rooms hold only anonymous aggregate counts and the teacher's current lesson state,
with automatic idle TTL expiry and a bounded maximum room cap.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import ipaddress
import json
import logging
import os
import re
import secrets
import socket
import time
from typing import Any
import uuid

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field

from api.app.storage.classroom_db import set_class_active_room

logger = logging.getLogger(__name__)

ROOM_CODE_MIN = 1000
ROOM_CODE_MAX = 9999
ROOM_CODE_RE = re.compile(r"^[1-9][0-9]{3}$")
SAFE_ORIGIN_HOST_RE = re.compile(
    r"^(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?$"
)

DEFAULT_ROOM_TTL_SECONDS = 2 * 60 * 60  # 2 hours idle TTL
DEFAULT_MAX_ROOMS = 200
DEFAULT_FRONTEND_PORT = 3000
MAX_WS_MESSAGE_BYTES = 64 * 1024  # 64 KB cap per frame
MAX_FIELD_STR_LEN = 256
MAX_QUIZ_TEXT_LEN = 2000
MAX_QUIZ_OPTIONS = 6
MAX_NODE_PATH_LEN = 64

_SCRIPT_STYLE_BLOCK_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_RE = re.compile(r"</?[A-Za-z][A-Za-z0-9:-]*(?:\s[^<>]*)?>")
_CTRL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _sanitize_room_text(value: str) -> str:
    """Strip HTML/script tags and control characters while keeping plain math text intact."""
    cleaned = _CTRL_CHAR_RE.sub("", value)
    cleaned = _SCRIPT_STYLE_BLOCK_RE.sub("", cleaned)
    cleaned = _HTML_TAG_RE.sub("", cleaned)
    return cleaned.strip()

WS_CLOSE_INVALID = 4400
WS_CLOSE_UNAUTHORIZED = 4403
WS_CLOSE_NOT_FOUND = 4404

STATE_FIELDS = (
    "doc_id",
    "page",
    "active_figure_id",
    "tour_step",
    "math_equation_id",
    "math_node_path",
    "pushed_quiz",
)

LAN_CORS_ORIGIN_REGEX = (
    r"^http://("
    r"localhost|"
    r"127\.0\.0\.1|"
    r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
    r"192\.168\.\d{1,3}\.\d{1,3}|"
    r"172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}"
    r"):3000$"
)

router = APIRouter()


class RoomCapacityError(RuntimeError):
    """Raised when the maximum number of concurrent ephemeral rooms is reached."""


class CreateRoomRequest(BaseModel):
    """Optional request body for POST /api/rooms."""

    origin_host: str | None = Field(default=None, max_length=260)
    class_id: str | None = Field(default=None, max_length=128)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def is_lan_hosting_enabled() -> bool:
    """Return True when optional LAN hosting is enabled via STEMSENSE_LAN_HOST."""
    return os.getenv("STEMSENSE_LAN_HOST", "").strip().lower() in {"1", "true", "yes", "on"}


def _is_usable_lan_ipv4(raw_ip: str) -> bool:
    try:
        addr = ipaddress.IPv4Address(raw_ip)
    except ValueError:
        return False
    return not (addr.is_loopback or addr.is_unspecified or addr.is_multicast)


def detect_local_lan_ip() -> str:
    """Safely detect the host's local LAN IPv4 address without crashing offline.

    Never sends network packets and always falls back to ``"127.0.0.1"``.
    """
    candidates: list[str] = []

    # 1. OS routing table lookup via UDP connect (does not transmit packets).
    for target in ("10.255.255.255", "192.0.2.1"):
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.settimeout(0.2)
            sock.connect((target, 1))
            ip = sock.getsockname()[0]
            if _is_usable_lan_ipv4(ip):
                candidates.append(ip)
        except OSError:
            pass
        finally:
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass

    # 2. Hostname resolution fallback.
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if isinstance(ip, str) and _is_usable_lan_ipv4(ip) and ip not in candidates:
                candidates.append(ip)
    except OSError:
        pass

    # Prefer RFC1918 private LAN addresses over link-local (169.254.x.x).
    for ip in candidates:
        addr = ipaddress.IPv4Address(ip)
        if addr.is_private and not addr.is_link_local:
            return ip
    if candidates:
        return candidates[0]
    return "127.0.0.1"


def _sanitize_origin_host(origin_host: str | None) -> str | None:
    if not origin_host:
        return None
    cleaned = origin_host.strip()
    if not cleaned:
        return None
    match = SAFE_ORIGIN_HOST_RE.fullmatch(cleaned)
    if not match:
        return None
    port_str = match.group(1)
    if port_str is not None:
        port = int(port_str)
        if not (1 <= port <= 65535):
            return None
        return cleaned
    return f"{cleaned}:{DEFAULT_FRONTEND_PORT}"


def _build_join_url(
    code: str,
    lan_ip: str,
    lan_enabled: bool,
    origin_host: str | None = None,
) -> str:
    sanitized_host = _sanitize_origin_host(origin_host)
    if sanitized_host is not None:
        host_with_port = sanitized_host
    elif lan_enabled and lan_ip != "127.0.0.1":
        host_with_port = f"{lan_ip}:{DEFAULT_FRONTEND_PORT}"
    else:
        host_with_port = f"127.0.0.1:{DEFAULT_FRONTEND_PORT}"
    return f"http://{host_with_port}/?room={code}"


def _normalize_optional_str(value: Any, max_len: int = MAX_FIELD_STR_LEN) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Expected string or null.")
    trimmed = _sanitize_room_text(value)
    if not trimmed:
        return None
    if len(trimmed) > max_len:
        return trimmed[:max_len]
    return trimmed


def _normalize_optional_int(value: Any, minimum: int, maximum: int = 1_000_000) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("Expected integer or null.")
    if value < minimum or value > maximum:
        raise ValueError(f"Integer must be between {minimum} and {maximum}.")
    return value


def _normalize_node_path(value: Any) -> str | list[str | int] | None:
    if value is None:
        return None
    if isinstance(value, str):
        trimmed = _sanitize_room_text(value)
        return trimmed[:MAX_FIELD_STR_LEN] if trimmed else None
    if isinstance(value, list) and len(value) <= MAX_NODE_PATH_LEN:
        normalized: list[str | int] = []
        for item in value:
            if isinstance(item, bool):
                raise ValueError("Invalid math_node_path element.")
            if isinstance(item, int):
                normalized.append(item)
            elif isinstance(item, str):
                normalized.append(_sanitize_room_text(item)[:64])
            else:
                raise ValueError("Invalid math_node_path element.")
        return normalized
    raise ValueError("Invalid math_node_path.")


def _normalize_single_question(raw_q: Any, fallback_id: str | None = None) -> dict[str, Any]:
    if not isinstance(raw_q, dict):
        raise ValueError("Quiz payload must be a JSON object.")
    question = raw_q.get("question")
    if not isinstance(question, str):
        raise ValueError("Quiz 'question' must be a non-empty string.")
    clean_question = _sanitize_room_text(question)
    if not clean_question:
        raise ValueError("Quiz 'question' must be a non-empty string.")

    raw_options = raw_q.get("options")
    if not isinstance(raw_options, list) or len(raw_options) < 2 or len(raw_options) > MAX_QUIZ_OPTIONS:
        raise ValueError(f"Quiz 'options' must be a list of 2 to {MAX_QUIZ_OPTIONS} strings.")
    options: list[str] = []
    for opt in raw_options:
        if not isinstance(opt, str):
            raise ValueError("Each quiz option must be a non-empty string.")
        clean_opt = _sanitize_room_text(opt)
        if not clean_opt:
            raise ValueError("Each quiz option must be a non-empty string.")
        options.append(clean_opt[:MAX_QUIZ_TEXT_LEN])

    correct_index = raw_q.get("correct_index")
    if correct_index is not None:
        if isinstance(correct_index, bool) or not isinstance(correct_index, int):
            raise ValueError("Quiz 'correct_index' must be an integer.")
        if not (0 <= correct_index < len(options)):
            raise ValueError("Quiz 'correct_index' is out of range for options.")

    explanation = raw_q.get("explanation")
    if explanation is not None:
        if not isinstance(explanation, str):
            raise ValueError("Quiz 'explanation' must be a string.")
        explanation = _sanitize_room_text(explanation)[:MAX_QUIZ_TEXT_LEN]

    q_id = raw_q.get("id")
    if not isinstance(q_id, str) or not _sanitize_room_text(q_id):
        q_id = fallback_id or secrets.token_hex(6)
    else:
        q_id = _sanitize_room_text(q_id)[:64]

    raw_points = raw_q.get("points", 1)
    if isinstance(raw_points, bool) or not isinstance(raw_points, (int, float)) or raw_points < 0:
        points: float = 1.0
    else:
        points = float(raw_points)

    return {
        "id": q_id,
        "question": clean_question[:MAX_QUIZ_TEXT_LEN],
        "options": options,
        "correct_index": correct_index,
        "explanation": explanation or "",
        "points": points,
    }


def _normalize_quiz(raw_quiz: Any) -> dict[str, Any]:
    if not isinstance(raw_quiz, dict):
        raise ValueError("Quiz payload must be a JSON object.")

    quiz_id = raw_quiz.get("id")
    if not isinstance(quiz_id, str) or not _sanitize_room_text(quiz_id):
        quiz_id = secrets.token_hex(6)
    else:
        quiz_id = _sanitize_room_text(quiz_id)[:64]

    # Optional multi-question custom quiz metadata.
    title = raw_quiz.get("title")
    if title is not None:
        if not isinstance(title, str):
            raise ValueError("Quiz 'title' must be a string.")
        title = _sanitize_room_text(title)[:200] or None

    raw_time_limit = raw_quiz.get("time_limit_sec")
    time_limit_sec: int | None = None
    if raw_time_limit is not None:
        if isinstance(raw_time_limit, bool) or not isinstance(raw_time_limit, int):
            raise ValueError("Quiz 'time_limit_sec' must be an integer or null.")
        if raw_time_limit < 0 or raw_time_limit > 7200:
            raise ValueError("Quiz 'time_limit_sec' must be between 0 and 7200.")
        time_limit_sec = raw_time_limit if raw_time_limit > 0 else None

    class_id = _normalize_optional_str(raw_quiz.get("class_id"), max_len=128)
    custom_quiz_id = _normalize_optional_str(raw_quiz.get("custom_quiz_id"), max_len=128)

    raw_questions = raw_quiz.get("questions")
    if raw_questions is not None:
        if not isinstance(raw_questions, list) or len(raw_questions) < 1 or len(raw_questions) > 30:
            raise ValueError("Quiz 'questions' must be a list of 1 to 30 question objects.")
        questions = [
            _normalize_single_question(q, fallback_id=f"q{idx + 1}")
            for idx, q in enumerate(raw_questions)
        ]
        first = questions[0]
        normalized: dict[str, Any] = {
            "id": quiz_id,
            "question": first["question"],
            "options": list(first["options"]),
            "correct_index": first["correct_index"],
            "explanation": first["explanation"],
            "questions": questions,
            "pushed_at": _utc_now_iso(),
        }
    else:
        first = _normalize_single_question(raw_quiz, fallback_id=quiz_id)
        normalized = {
            "id": quiz_id,
            "question": first["question"],
            "options": first["options"],
            "correct_index": first["correct_index"],
            "explanation": first["explanation"],
            "pushed_at": _utc_now_iso(),
        }

    if title is not None:
        normalized["title"] = title
    if "time_limit_sec" in raw_quiz:
        normalized["time_limit_sec"] = time_limit_sec
    if class_id is not None:
        normalized["class_id"] = class_id
    if custom_quiz_id is not None:
        normalized["custom_quiz_id"] = custom_quiz_id
    return normalized


def _default_state(now_iso: str) -> dict[str, Any]:
    return {
        "doc_id": None,
        "page": None,
        "active_figure_id": None,
        "tour_step": None,
        "math_equation_id": None,
        "math_node_path": None,
        "pushed_quiz": None,
        "updated_at": now_iso,
    }


def _apply_state_patch(state: dict[str, Any], patch: dict[str, Any]) -> bool:
    changed = False
    if "doc_id" in patch:
        state["doc_id"] = _normalize_optional_str(patch["doc_id"])
        changed = True
    if "page" in patch:
        state["page"] = _normalize_optional_int(patch["page"], minimum=1)
        changed = True
    if "active_figure_id" in patch:
        state["active_figure_id"] = _normalize_optional_str(patch["active_figure_id"])
        changed = True
    if "tour_step" in patch:
        state["tour_step"] = _normalize_optional_int(patch["tour_step"], minimum=0)
        changed = True
    if "math_equation_id" in patch:
        state["math_equation_id"] = _normalize_optional_str(patch["math_equation_id"])
        changed = True
    if "math_node_path" in patch:
        state["math_node_path"] = _normalize_node_path(patch["math_node_path"])
        changed = True
    if "pushed_quiz" in patch:
        raw_quiz = patch["pushed_quiz"]
        state["pushed_quiz"] = None if raw_quiz is None else _normalize_quiz(raw_quiz)
        changed = True
    return changed


def _extract_state_patch(msg: dict[str, Any]) -> dict[str, Any]:
    for key in ("payload", "state"):
        nested = msg.get(key)
        if isinstance(nested, dict):
            return {k: v for k, v in nested.items() if k in STATE_FIELDS}
    return {k: v for k, v in msg.items() if k in STATE_FIELDS}


def _clone_state(state: dict[str, Any]) -> dict[str, Any]:
    cloned = dict(state)
    if isinstance(cloned.get("pushed_quiz"), dict):
        quiz = dict(cloned["pushed_quiz"])
        if isinstance(quiz.get("options"), list):
            quiz["options"] = list(quiz["options"])
        if isinstance(quiz.get("questions"), list):
            quiz["questions"] = [
                {**q, "options": list(q["options"])}
                if isinstance(q, dict) and isinstance(q.get("options"), list)
                else (dict(q) if isinstance(q, dict) else q)
                for q in quiz["questions"]
            ]
        cloned["pushed_quiz"] = quiz
    if isinstance(cloned.get("math_node_path"), list):
        cloned["math_node_path"] = list(cloned["math_node_path"])
    return cloned


def _is_valid_code(code: str) -> bool:
    return bool(ROOM_CODE_RE.fullmatch(code))


@dataclass
class _Room:
    code: str
    teacher_token: str
    lan_ip: str
    lan_enabled: bool
    join_url: str
    created_at: str
    updated_at: str
    last_activity_monotonic: float
    state: dict[str, Any]
    class_id: str | None = None
    repeat_requests: int = 0
    quiz_answered_count: int = 0
    quiz_correct_count: int = 0
    # Ephemeral per-socket opaque IDs in RAM only (zero PII / no IPs / no names).
    quiz_answered_conn_ids: set[str] = field(default_factory=set)
    teacher_sockets: dict[str, WebSocket] = field(default_factory=dict)
    student_sockets: dict[str, WebSocket] = field(default_factory=dict)

    def public_snapshot(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "class_id": self.class_id,
            "student_count": len(self.student_sockets),
            "repeat_requests": self.repeat_requests,
            "quiz_answered_count": self.quiz_answered_count,
            "quiz_correct_count": self.quiz_correct_count,
            "state": _clone_state(self.state),
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    def creator_snapshot(self) -> dict[str, Any]:
        data = self.public_snapshot()
        data.update(
            {
                "teacher_token": self.teacher_token,
                "lan_ip": self.lan_ip,
                "lan_enabled": self.lan_enabled,
                "join_url": self.join_url,
            }
        )
        return data

    def state_sync_message(self) -> dict[str, Any]:
        return {
            "type": "state_sync",
            "code": self.code,
            "state": _clone_state(self.state),
            "student_count": len(self.student_sockets),
            "updated_at": self.updated_at,
        }

    def tally_update_message(self) -> dict[str, Any]:
        return {
            "type": "tally_update",
            "code": self.code,
            "class_id": self.class_id,
            "student_count": len(self.student_sockets),
            "repeat_requests": self.repeat_requests,
            "quiz_answered_count": self.quiz_answered_count,
            "quiz_correct_count": self.quiz_correct_count,
            "updated_at": self.updated_at,
        }


class ClassroomRoomManager:
    """Async in-memory classroom room coordinator protected by an asyncio.Lock."""

    def __init__(
        self,
        *,
        ttl_seconds: float = DEFAULT_ROOM_TTL_SECONDS,
        max_rooms: int = DEFAULT_MAX_ROOMS,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_rooms = max_rooms
        self._rooms: dict[str, _Room] = {}
        self._lock = asyncio.Lock()

    def _pop_expired_locked(self, now_mono: float) -> list[_Room]:
        expired_codes = [
            code
            for code, room in self._rooms.items()
            if (now_mono - room.last_activity_monotonic) >= self._ttl_seconds
        ]
        return [self._rooms.pop(code) for code in expired_codes]

    async def _close_expired_rooms(self, expired: list[_Room]) -> None:
        for room in expired:
            if room.class_id:
                try:
                    set_class_active_room(room.class_id, None)
                except Exception:  # noqa: BLE001
                    logger.debug("Failed to clear active_room_code for class %s", room.class_id)
            payload = {
                "type": "room_ended",
                "code": room.code,
                "message": "Room expired due to inactivity.",
            }
            sockets = list(room.teacher_sockets.values()) + list(room.student_sockets.values())
            for ws in sockets:
                await _safe_send_and_close(ws, payload, code=1000, reason="Room expired")

    async def cleanup_expired(self) -> int:
        async with self._lock:
            expired = self._pop_expired_locked(time.monotonic())
        if expired:
            await self._close_expired_rooms(expired)
        return len(expired)

    def _generate_unique_code_locked(self) -> str:
        span = ROOM_CODE_MAX - ROOM_CODE_MIN + 1
        for _ in range(100):
            candidate = str(secrets.randbelow(span) + ROOM_CODE_MIN)
            if candidate not in self._rooms:
                return candidate
        # Deterministic fallback scan if room space is densely populated.
        for candidate_int in range(ROOM_CODE_MIN, ROOM_CODE_MAX + 1):
            candidate = str(candidate_int)
            if candidate not in self._rooms:
                return candidate
        raise RoomCapacityError("No available 4-digit room codes.")

    async def create_room(
        self,
        origin_host: str | None = None,
        class_id: str | None = None,
    ) -> dict[str, Any]:
        now_mono = time.monotonic()
        now_iso = _utc_now_iso()
        lan_enabled = is_lan_hosting_enabled()
        lan_ip = detect_local_lan_ip()
        normalized_class_id = _normalize_optional_str(class_id, max_len=128)

        expired: list[_Room]
        async with self._lock:
            expired = self._pop_expired_locked(now_mono)
            if len(self._rooms) >= self._max_rooms:
                raise RoomCapacityError(
                    f"Maximum active room limit ({self._max_rooms}) reached."
                )
            code = self._generate_unique_code_locked()
            teacher_token = secrets.token_urlsafe(24)
            join_url = _build_join_url(
                code=code,
                lan_ip=lan_ip,
                lan_enabled=lan_enabled,
                origin_host=origin_host,
            )
            room = _Room(
                code=code,
                teacher_token=teacher_token,
                lan_ip=lan_ip,
                lan_enabled=lan_enabled,
                join_url=join_url,
                created_at=now_iso,
                updated_at=now_iso,
                last_activity_monotonic=now_mono,
                state=_default_state(now_iso),
                class_id=normalized_class_id,
            )
            self._rooms[code] = room
            payload = room.creator_snapshot()

        if normalized_class_id:
            try:
                set_class_active_room(normalized_class_id, code)
            except Exception:  # noqa: BLE001
                logger.debug("Failed to set active_room_code for class %s", normalized_class_id)

        if expired:
            await self._close_expired_rooms(expired)
        return payload

    async def get_room_public(self, code: str) -> dict[str, Any] | None:
        if not _is_valid_code(code):
            return None
        now_mono = time.monotonic()
        async with self._lock:
            expired = self._pop_expired_locked(now_mono)
            room = self._rooms.get(code)
            payload = room.public_snapshot() if room is not None else None
        if expired:
            await self._close_expired_rooms(expired)
        return payload

    async def _broadcast_and_prune(
        self,
        code: str,
        *,
        teachers: bool = False,
        students: bool = False,
        exclude_conn_id: str | None = None,
        message: dict[str, Any],
    ) -> None:
        teacher_targets: list[tuple[str, WebSocket]] = []
        student_targets: list[tuple[str, WebSocket]] = []
        async with self._lock:
            room = self._rooms.get(code)
            if room is None:
                return
            if teachers:
                teacher_targets = [
                    (cid, ws)
                    for cid, ws in room.teacher_sockets.items()
                    if cid != exclude_conn_id
                ]
            if students:
                student_targets = [
                    (cid, ws)
                    for cid, ws in room.student_sockets.items()
                    if cid != exclude_conn_id
                ]

        dead_teachers: list[str] = []
        dead_students: list[str] = []
        for cid, ws in teacher_targets:
            if not await _safe_send_json(ws, message):
                dead_teachers.append(cid)
        for cid, ws in student_targets:
            if not await _safe_send_json(ws, message):
                dead_students.append(cid)

        if not dead_teachers and not dead_students:
            return

        tally_msg: dict[str, Any] | None = None
        remaining_teachers: list[tuple[str, WebSocket]] = []
        async with self._lock:
            room = self._rooms.get(code)
            if room is None:
                return
            for cid in dead_teachers:
                room.teacher_sockets.pop(cid, None)
            student_removed = False
            for cid in dead_students:
                if room.student_sockets.pop(cid, None) is not None:
                    room.quiz_answered_conn_ids.discard(cid)
                    student_removed = True
            if student_removed and room.teacher_sockets:
                tally_msg = room.tally_update_message()
                remaining_teachers = list(room.teacher_sockets.items())

        if tally_msg is not None:
            for _, ws in remaining_teachers:
                await _safe_send_json(ws, tally_msg)

    async def handle_websocket(
        self,
        websocket: WebSocket,
        code: str,
        role: str,
        token: str | None,
    ) -> None:
        normalized_role = (role or "").strip().lower()
        if normalized_role not in {"teacher", "student"}:
            await websocket.accept()
            await websocket.close(code=WS_CLOSE_INVALID, reason="Invalid role")
            return

        if not _is_valid_code(code):
            await websocket.accept()
            await websocket.close(code=WS_CLOSE_NOT_FOUND, reason="Room not found")
            return

        conn_id = uuid.uuid4().hex
        now_mono = time.monotonic()
        expired: list[_Room]
        initial_sync: dict[str, Any]
        initial_tally: dict[str, Any]
        reject_code: int | None = None
        reject_reason = ""

        async with self._lock:
            expired = self._pop_expired_locked(now_mono)
            room = self._rooms.get(code)
            if room is None:
                reject_code = WS_CLOSE_NOT_FOUND
                reject_reason = "Room not found"
                initial_sync = {}
                initial_tally = {}
            elif normalized_role == "teacher" and (
                not token
                or not secrets.compare_digest(
                    token.encode("utf-8"),
                    room.teacher_token.encode("utf-8"),
                )
            ):
                reject_code = WS_CLOSE_UNAUTHORIZED
                reject_reason = "Unauthorized"
                initial_sync = {}
                initial_tally = {}
            else:
                room.last_activity_monotonic = now_mono
                if normalized_role == "teacher":
                    room.teacher_sockets[conn_id] = websocket
                else:
                    room.student_sockets[conn_id] = websocket
                initial_sync = room.state_sync_message()
                initial_tally = room.tally_update_message()

        if expired:
            await self._close_expired_rooms(expired)

        if reject_code is not None:
            await websocket.accept()
            await websocket.close(code=reject_code, reason=reject_reason)
            return

        await websocket.accept()
        room_ended_by_this_socket = False

        try:
            # Hydrate late joiners / reconnecting teachers immediately.
            if not await _safe_send_json(websocket, initial_sync):
                return
            if normalized_role == "teacher":
                if not await _safe_send_json(websocket, initial_tally):
                    return
            else:
                await self._broadcast_and_prune(
                    code,
                    teachers=True,
                    message=initial_tally,
                )

            while True:
                raw_text = await websocket.receive_text()
                if len(raw_text.encode("utf-8")) > MAX_WS_MESSAGE_BYTES:
                    await _safe_send_json(
                        websocket,
                        {"type": "error", "message": "Message too large."},
                    )
                    continue

                try:
                    msg = json.loads(raw_text)
                except json.JSONDecodeError:
                    await _safe_send_json(
                        websocket,
                        {"type": "error", "message": "Invalid JSON."},
                    )
                    continue

                if not isinstance(msg, dict):
                    await _safe_send_json(
                        websocket,
                        {"type": "error", "message": "Message must be a JSON object."},
                    )
                    continue

                msg_type = msg.get("type")
                if not isinstance(msg_type, str):
                    await _safe_send_json(
                        websocket,
                        {"type": "error", "message": "Missing message type."},
                    )
                    continue

                if msg_type == "ping":
                    await _safe_send_json(websocket, {"type": "pong"})
                    continue

                # Teacher-only commands.
                if msg_type in {"sync_state", "push_quiz", "clear_repeat_pings", "end_room"}:
                    if normalized_role != "teacher":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Unauthorized"},
                        )
                        continue

                    if msg_type == "sync_state":
                        patch = _extract_state_patch(msg)
                        sync_msg: dict[str, Any] | None = None
                        error_msg: str | None = None
                        async with self._lock:
                            room = self._rooms.get(code)
                            if room is None:
                                break
                            try:
                                if _apply_state_patch(room.state, patch):
                                    now_iso = _utc_now_iso()
                                    room.updated_at = now_iso
                                    room.state["updated_at"] = now_iso
                                    if "pushed_quiz" in patch:
                                        room.quiz_answered_count = 0
                                        room.quiz_correct_count = 0
                                        room.quiz_answered_conn_ids.clear()
                                room.last_activity_monotonic = time.monotonic()
                                sync_msg = room.state_sync_message()
                            except ValueError as exc:
                                error_msg = str(exc)

                        if error_msg is not None:
                            await _safe_send_json(
                                websocket,
                                {"type": "error", "message": error_msg},
                            )
                            continue
                        if sync_msg is not None:
                            await self._broadcast_and_prune(
                                code,
                                students=True,
                                teachers=True,
                                exclude_conn_id=conn_id,
                                message=sync_msg,
                            )
                            await _safe_send_json(
                                websocket,
                                {
                                    "type": "state_ack",
                                    "code": code,
                                    "state": sync_msg["state"],
                                    "student_count": sync_msg["student_count"],
                                    "updated_at": sync_msg["updated_at"],
                                },
                            )
                        continue

                    if msg_type == "push_quiz":
                        raw_quiz = msg.get("quiz") if "quiz" in msg else msg.get("payload")
                        try:
                            normalized_quiz = _normalize_quiz(raw_quiz)
                        except ValueError as exc:
                            await _safe_send_json(
                                websocket,
                                {"type": "error", "message": str(exc)},
                            )
                            continue

                        async with self._lock:
                            room = self._rooms.get(code)
                            if room is None:
                                break
                            now_iso = _utc_now_iso()
                            room.state["pushed_quiz"] = normalized_quiz
                            room.state["updated_at"] = now_iso
                            room.updated_at = now_iso
                            room.last_activity_monotonic = time.monotonic()
                            room.quiz_answered_count = 0
                            room.quiz_correct_count = 0
                            room.quiz_answered_conn_ids.clear()
                            sync_msg = room.state_sync_message()
                            tally_msg = room.tally_update_message()
                            quiz_msg = {
                                "type": "quiz_pushed",
                                "code": code,
                                "quiz": _clone_state({"pushed_quiz": normalized_quiz})["pushed_quiz"],
                                "updated_at": now_iso,
                            }

                        await self._broadcast_and_prune(
                            code,
                            students=True,
                            message=sync_msg,
                        )
                        await self._broadcast_and_prune(
                            code,
                            students=True,
                            teachers=True,
                            message=quiz_msg,
                        )
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            message=tally_msg,
                        )
                        continue

                    if msg_type == "clear_repeat_pings":
                        async with self._lock:
                            room = self._rooms.get(code)
                            if room is None:
                                break
                            room.repeat_requests = 0
                            room.updated_at = _utc_now_iso()
                            room.last_activity_monotonic = time.monotonic()
                            tally_msg = room.tally_update_message()
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            message=tally_msg,
                        )
                        continue

                    if msg_type == "end_room":
                        async with self._lock:
                            ended_room = self._rooms.pop(code, None)
                        room_ended_by_this_socket = True
                        if ended_room is not None:
                            if ended_room.class_id:
                                try:
                                    set_class_active_room(ended_room.class_id, None)
                                except Exception:  # noqa: BLE001
                                    logger.debug(
                                        "Failed to clear active_room_code for class %s",
                                        ended_room.class_id,
                                    )
                            end_payload = {
                                "type": "room_ended",
                                "code": code,
                                "message": "Teacher ended the classroom session.",
                            }
                            all_targets = (
                                list(ended_room.teacher_sockets.values())
                                + list(ended_room.student_sockets.values())
                            )
                            for ws in all_targets:
                                await _safe_send_and_close(
                                    ws,
                                    end_payload,
                                    code=1000,
                                    reason="Room ended",
                                )
                        break

                # Student events (strictly anonymous counts).
                if msg_type == "ping_repeat":
                    if normalized_role != "student":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Only students can send ping_repeat."},
                        )
                        continue
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        room.repeat_requests += 1
                        room.last_activity_monotonic = time.monotonic()
                        tally_msg = room.tally_update_message()
                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        message=tally_msg,
                    )
                    await _safe_send_json(
                        websocket,
                        {"type": "ack", "event": "ping_repeat", "code": code},
                    )
                    continue

                if msg_type == "quiz_answer":
                    if normalized_role != "student":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Only students can send quiz_answer."},
                        )
                        continue
                    correct = msg.get("correct") is True
                    quiz_id = msg.get("quiz_id")
                    tally_to_send: dict[str, Any] | None = None
                    error_msg = None
                    duplicate = False

                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        active_quiz = room.state.get("pushed_quiz")
                        if not isinstance(active_quiz, dict):
                            error_msg = "No active quiz."
                        elif isinstance(quiz_id, str) and quiz_id.strip() and quiz_id.strip() != active_quiz.get("id"):
                            error_msg = "Quiz ID does not match active quiz."
                        else:
                            room.last_activity_monotonic = time.monotonic()
                            if conn_id in room.quiz_answered_conn_ids:
                                duplicate = True
                            else:
                                room.quiz_answered_conn_ids.add(conn_id)
                                room.quiz_answered_count += 1
                                if correct:
                                    room.quiz_correct_count += 1
                                tally_to_send = room.tally_update_message()

                    if error_msg is not None:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": error_msg},
                        )
                        continue
                    if tally_to_send is not None:
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            message=tally_to_send,
                        )
                    await _safe_send_json(
                        websocket,
                        {
                            "type": "ack",
                            "event": "quiz_answer",
                            "code": code,
                            "duplicate": duplicate,
                        },
                    )
                    continue

                await _safe_send_json(
                    websocket,
                    {"type": "error", "message": f"Unknown message type: {msg_type}"},
                )

        except WebSocketDisconnect:
            pass
        except Exception as exc:  # noqa: BLE001
            logger.debug("Classroom WS error in room %s (%s): %s", code, normalized_role, exc)
        finally:
            if not room_ended_by_this_socket:
                notify_tally: dict[str, Any] | None = None
                async with self._lock:
                    room = self._rooms.get(code)
                    if room is not None:
                        if normalized_role == "teacher":
                            room.teacher_sockets.pop(conn_id, None)
                        else:
                            removed = room.student_sockets.pop(conn_id, None) is not None
                            room.quiz_answered_conn_ids.discard(conn_id)
                            if removed and room.teacher_sockets:
                                notify_tally = room.tally_update_message()
                if notify_tally is not None:
                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        message=notify_tally,
                    )


async def _safe_send_json(ws: WebSocket, message: dict[str, Any]) -> bool:
    try:
        await ws.send_json(message)
        return True
    except Exception:  # noqa: BLE001
        return False


async def _safe_send_and_close(
    ws: WebSocket,
    message: dict[str, Any],
    *,
    code: int = 1000,
    reason: str = "",
) -> None:
    await _safe_send_json(ws, message)
    try:
        await ws.close(code=code, reason=reason)
    except Exception:  # noqa: BLE001
        pass


_room_manager = ClassroomRoomManager()


def get_room_manager() -> ClassroomRoomManager:
    """Return the process-wide ephemeral ClassroomRoomManager singleton."""
    return _room_manager


@router.post("/api/rooms", status_code=status.HTTP_201_CREATED)
async def create_room_endpoint(
    body: CreateRoomRequest | None = None,
    origin_host: str | None = Query(default=None, max_length=260),
) -> dict[str, Any]:
    """Create a new ephemeral classroom sync room with a 4-digit code and teacher token."""
    effective_origin = origin_host or (body.origin_host if body is not None else None)
    effective_class_id = body.class_id if body is not None else None
    try:
        return await get_room_manager().create_room(
            origin_host=effective_origin,
            class_id=effective_class_id,
        )
    except RoomCapacityError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.get("/api/rooms/{code}")
async def get_room_status_endpoint(code: str) -> dict[str, Any]:
    """Return public status and current lesson state for a room (never leaks teacher_token)."""
    room = await get_room_manager().get_room_public(code)
    if room is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom room not found or expired.",
        )
    return room


@router.websocket("/ws/rooms/{code}")
async def classroom_websocket_endpoint(
    websocket: WebSocket,
    code: str,
    role: str = Query(default="student"),
    token: str | None = Query(default=None),
) -> None:
    """Bidirectional WebSocket sync endpoint for teacher and anonymous student clients."""
    await get_room_manager().handle_websocket(
        websocket=websocket,
        code=code,
        role=role,
        token=token,
    )
