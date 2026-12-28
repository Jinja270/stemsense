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

from api.app.storage.classroom_db import (
    create_doubt as db_create_doubt,
    record_attendance_join,
    record_attendance_leave,
    resolve_live_doubt as db_resolve_live_doubt,
    set_class_active_room,
)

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
MAX_WS_MESSAGE_BYTES = 128 * 1024  # 128 KB cap per frame (supports text-only page snapshots)
MAX_PAGE_SNAPSHOT_BYTES = 96 * 1024  # 96 KB cap per sanitized page snapshot
MAX_PAGE_SNAPSHOTS_PER_ROOM = 20
MAX_SNAPSHOT_BLOCKS = 80
MAX_SNAPSHOT_TEXT_LEN = 8000
MAX_FIELD_STR_LEN = 256
MAX_QUIZ_TEXT_LEN = 2000
MAX_QUIZ_OPTIONS = 6
MAX_NODE_PATH_LEN = 64

_FORBIDDEN_SNAPSHOT_KEYS = {"image_base64", "base64", "data_url", "png_base64", "raw_bytes"}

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
    "active_block_id",
    "active_section_title",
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
    r"):(?:3000|3001)$"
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


def _sanitize_snapshot_value(value: Any, *, depth: int = 0) -> Any:
    """Recursively sanitize a JSON value for room page snapshots, stripping binary/base64 blobs."""
    if depth > 6 or value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        stripped = _sanitize_room_text(value)
        if stripped.lower().startswith("data:image/"):
            return ""
        return stripped[:MAX_SNAPSHOT_TEXT_LEN]
    if isinstance(value, list):
        return [_sanitize_snapshot_value(item, depth=depth + 1) for item in value[:120]]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            if not isinstance(k, str):
                continue
            kl = k.lower()
            if kl in _FORBIDDEN_SNAPSHOT_KEYS or kl.endswith("_base64"):
                continue
            cleaned[k[:64]] = _sanitize_snapshot_value(v, depth=depth + 1)
        return cleaned
    return None


def _normalize_page_snapshot(raw: Any) -> dict[str, Any]:
    """Validate, sanitize, and size-cap a Teacher's extracted page/explanation snapshot."""
    if not isinstance(raw, dict):
        raise ValueError("Page snapshot payload must be a JSON object.")

    doc_id = _normalize_optional_str(raw.get("doc_id"), max_len=256)
    if not doc_id:
        raise ValueError("Page snapshot 'doc_id' must be a non-empty string.")

    raw_page = raw.get("page_number") if "page_number" in raw else raw.get("page")
    if isinstance(raw_page, bool) or not isinstance(raw_page, int) or raw_page < 1 or raw_page > 10_000:
        raise ValueError("Page snapshot 'page_number' must be a positive integer.")

    title = _normalize_optional_str(raw.get("title"), max_len=300)

    raw_blocks = raw.get("blocks")
    if raw_blocks is None:
        raw_blocks = []
    if not isinstance(raw_blocks, list):
        raise ValueError("Page snapshot 'blocks' must be a list.")

    sanitized_blocks: list[dict[str, Any]] = []
    for item in raw_blocks[:MAX_SNAPSHOT_BLOCKS]:
        if not isinstance(item, dict):
            continue
        blk: dict[str, Any] = {}
        for key in (
            "block_id",
            "page_number",
            "order_index",
            "block_type",
            "text_en",
            "text_hi",
            "explanation",
            "diagram_summary",
            "diagram",
            "equation",
            "table",
            "verification",
            "source_crop",
        ):
            if key in item and item[key] is not None:
                blk[key] = _sanitize_snapshot_value(item[key])
        if blk.get("block_id"):
            sanitized_blocks.append(blk)

    raw_narrations = raw.get("narrations")
    sanitized_narrations: dict[str, dict[str, Any]] = {}
    if isinstance(raw_narrations, dict):
        for bid, n_val in list(raw_narrations.items())[:MAX_SNAPSHOT_BLOCKS]:
            if not isinstance(bid, str) or not isinstance(n_val, dict):
                continue
            clean_bid = _sanitize_room_text(bid)[:128]
            if not clean_bid:
                continue
            clean_n: dict[str, Any] = {}
            for key in (
                "narration",
                "key_concept",
                "glossary",
                "tour_steps",
                "lang",
                "style",
                "model",
                "fallback",
                "skipped",
            ):
                if key in n_val and n_val[key] is not None:
                    clean_n[key] = _sanitize_snapshot_value(n_val[key])
            if clean_n:
                sanitized_narrations[clean_bid] = clean_n

    snapshot: dict[str, Any] = {
        "doc_id": doc_id,
        "page_number": raw_page,
        "blocks": sanitized_blocks,
        "narrations": sanitized_narrations,
        "updated_at": _utc_now_iso(),
    }
    if title is not None:
        snapshot["title"] = title

    encoded_len = len(json.dumps(snapshot, ensure_ascii=False).encode("utf-8"))
    if encoded_len > MAX_PAGE_SNAPSHOT_BYTES:
        # Trim optional tour/crop metadata first before rejecting oversized payloads.
        for blk in snapshot["blocks"]:
            blk.pop("source_crop", None)
        for n_val in snapshot["narrations"].values():
            n_val.pop("glossary", None)
        encoded_len = len(json.dumps(snapshot, ensure_ascii=False).encode("utf-8"))
        if encoded_len > MAX_PAGE_SNAPSHOT_BYTES:
            raise ValueError(
                f"Page snapshot exceeds maximum size ({MAX_PAGE_SNAPSHOT_BYTES // 1024} KB)."
            )
    return snapshot


def _clone_page_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    return json.loads(json.dumps(snapshot, ensure_ascii=False))


def _default_state(now_iso: str) -> dict[str, Any]:
    return {
        "doc_id": None,
        "page": None,
        "active_figure_id": None,
        "active_block_id": None,
        "active_section_title": None,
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
    if "active_block_id" in patch:
        state["active_block_id"] = _normalize_optional_str(patch["active_block_id"])
        changed = True
    if "active_section_title" in patch:
        state["active_section_title"] = _normalize_optional_str(patch["active_section_title"], max_len=200)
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
class _PeerRecord:
    peer_id: str
    conn_id: str
    role: str
    websocket: WebSocket
    joined_at: str
    student_id: str | None = None
    display_name: str | None = None
    hand_raised: bool = False
    mic_allowed: bool = False
    mic_on: bool = False
    speaking: bool = False
    attendance_id: str | None = None

    def public_info(self) -> dict[str, Any]:
        return {
            "peer_id": self.peer_id,
            "role": self.role,
            "student_id": self.student_id,
            "display_name": self.display_name,
            "hand_raised": self.hand_raised,
            "mic_allowed": self.mic_allowed,
            "mic_on": self.mic_on,
            "speaking": self.speaking,
            "joined_at": self.joined_at,
        }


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
    session_id: str = field(default_factory=lambda: uuid.uuid4().hex)
    repeat_requests: int = 0
    quiz_answered_count: int = 0
    quiz_correct_count: int = 0
    # Ephemeral per-socket opaque IDs in RAM only (zero PII / no IPs / no names).
    quiz_answered_conn_ids: set[str] = field(default_factory=set)
    # Persisted student_id keys for current active quiz so reconnecting cannot double-vote.
    quiz_answered_student_ids: set[str] = field(default_factory=set)
    teacher_sockets: dict[str, WebSocket] = field(default_factory=dict)
    student_sockets: dict[str, WebSocket] = field(default_factory=dict)
    peers: dict[str, _PeerRecord] = field(default_factory=dict)
    live_doubts: list[dict[str, Any]] = field(default_factory=list)
    page_snapshots: dict[tuple[str, int], dict[str, Any]] = field(default_factory=dict)

    def current_page_snapshot(self) -> dict[str, Any] | None:
        doc_id = self.state.get("doc_id")
        page = self.state.get("page")
        if isinstance(doc_id, str) and isinstance(page, int):
            snap = self.page_snapshots.get((doc_id, page))
            if snap is not None:
                return _clone_page_snapshot(snap)
        return None

    def store_page_snapshot(self, snapshot: dict[str, Any]) -> None:
        key = (str(snapshot["doc_id"]), int(snapshot["page_number"]))
        if key in self.page_snapshots:
            self.page_snapshots.pop(key, None)
        elif len(self.page_snapshots) >= MAX_PAGE_SNAPSHOTS_PER_ROOM:
            oldest_key = next(iter(self.page_snapshots))
            self.page_snapshots.pop(oldest_key, None)
        self.page_snapshots[key] = snapshot

    def participants_list(self) -> list[dict[str, Any]]:
        return [p.public_info() for p in self.peers.values()]

    def participants_update_message(self) -> dict[str, Any]:
        return {
            "type": "participants_update",
            "code": self.code,
            "participants": self.participants_list(),
        }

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
            for peer in list(room.peers.values()):
                if peer.attendance_id:
                    try:
                        await asyncio.to_thread(record_attendance_leave, peer.attendance_id)
                    except Exception:  # noqa: BLE001
                        logger.debug("Failed to record attendance leave on expiry: %s", peer.attendance_id)
            if room.class_id:
                try:
                    await asyncio.to_thread(set_class_active_room, room.class_id, None)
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

    async def close_room_by_teacher(
        self,
        code: str,
        token: str | None,
    ) -> str:
        """Close an active room via REST DELETE, broadcasting room_closed + room_ended."""
        if not _is_valid_code(code):
            return "not_found"
        async with self._lock:
            room = self._rooms.get(code)
            if room is None:
                return "not_found"
            if not token or not secrets.compare_digest(
                token.encode("utf-8"),
                room.teacher_token.encode("utf-8"),
            ):
                return "unauthorized"
            ended_room = self._rooms.pop(code)
        await self._finalize_ended_room(ended_room, reason="teacher_ended")
        return "closed"

    async def _finalize_ended_room(self, ended_room: _Room, reason: str = "teacher_ended") -> None:
        code = ended_room.code
        for p in list(ended_room.peers.values()):
            if p.attendance_id:
                try:
                    await asyncio.to_thread(record_attendance_leave, p.attendance_id)
                except Exception:  # noqa: BLE001
                    logger.debug(
                        "Failed to record attendance leave on end_room: %s",
                        p.attendance_id,
                    )
        if ended_room.class_id:
            try:
                await asyncio.to_thread(set_class_active_room, ended_room.class_id, None)
            except Exception:  # noqa: BLE001
                logger.debug(
                    "Failed to clear active_room_code for class %s",
                    ended_room.class_id,
                )
        closed_payload = {
            "type": "room_closed",
            "room_code": code,
            "code": code,
            "reason": reason,
        }
        end_payload = {
            "type": "room_ended",
            "code": code,
            "room_code": code,
            "reason": reason,
            "message": "Teacher ended the classroom session.",
        }
        student_targets = list(ended_room.student_sockets.values())
        teacher_targets = list(ended_room.teacher_sockets.values())
        for ws in student_targets:
            await _safe_send_json(ws, closed_payload)
        for ws in teacher_targets + student_targets:
            await _safe_send_and_close(
                ws,
                end_payload,
                code=1000,
                reason=reason,
            )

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
                await asyncio.to_thread(set_class_active_room, normalized_class_id, code)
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

    async def get_room_page_snapshot(
        self,
        code: str,
        doc_id: str,
        page_number: int,
    ) -> dict[str, Any] | None:
        if not _is_valid_code(code):
            return None
        clean_doc = _normalize_optional_str(doc_id, max_len=256)
        if not clean_doc or page_number < 1:
            return None
        now_mono = time.monotonic()
        async with self._lock:
            expired = self._pop_expired_locked(now_mono)
            room = self._rooms.get(code)
            snap = room.page_snapshots.get((clean_doc, page_number)) if room is not None else None
            payload = _clone_page_snapshot(snap) if snap is not None else None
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
        participants_msg: dict[str, Any] | None = None
        remaining_teachers: list[tuple[str, WebSocket]] = []
        dead_attendance_ids: list[str] = []
        async with self._lock:
            room = self._rooms.get(code)
            if room is None:
                return
            dead_conn_ids = set(dead_teachers) | set(dead_students)
            peers_removed = False
            for pid in [k for k, p in room.peers.items() if p.conn_id in dead_conn_ids]:
                peer = room.peers.pop(pid, None)
                peers_removed = True
                if peer and peer.attendance_id:
                    dead_attendance_ids.append(peer.attendance_id)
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
            if peers_removed:
                participants_msg = room.participants_update_message()

        for att_id in dead_attendance_ids:
            try:
                await asyncio.to_thread(record_attendance_leave, att_id)
            except Exception:  # noqa: BLE001
                pass

        if tally_msg is not None:
            for _, ws in remaining_teachers:
                await _safe_send_json(ws, tally_msg)
        if participants_msg is not None:
            await self._broadcast_and_prune(
                code,
                teachers=True,
                students=True,
                message=participants_msg,
            )

    async def handle_websocket(
        self,
        websocket: WebSocket,
        code: str,
        role: str,
        token: str | None,
        student_id: str | None = None,
        display_name: str | None = None,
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
        peer_prefix = "t" if normalized_role == "teacher" else "s"
        peer_id = f"{peer_prefix}_{secrets.token_hex(4)}"
        clean_student_id = _normalize_optional_str(student_id, max_len=128)
        clean_display_name = _normalize_optional_str(display_name, max_len=120)
        joined_at = _utc_now_iso()
        now_mono = time.monotonic()
        expired: list[_Room]
        initial_sync: dict[str, Any]
        initial_tally: dict[str, Any]
        welcome_msg: dict[str, Any] = {}
        participants_msg: dict[str, Any] = {}
        room_class_id_for_attendance: str | None = None
        room_session_id_for_attendance: str = ""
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
                peer = _PeerRecord(
                    peer_id=peer_id,
                    conn_id=conn_id,
                    role=normalized_role,
                    websocket=websocket,
                    joined_at=joined_at,
                    student_id=clean_student_id,
                    display_name=clean_display_name,
                    mic_allowed=(normalized_role == "teacher"),
                )
                room.peers[peer_id] = peer
                room_class_id_for_attendance = room.class_id
                room_session_id_for_attendance = room.session_id
                initial_sync = room.state_sync_message()
                current_snapshot = room.current_page_snapshot()
                initial_sync.update(
                    {
                        "peer_id": peer_id,
                        "role": normalized_role,
                        "session_id": room.session_id,
                        "participants": room.participants_list(),
                        "live_doubts": list(room.live_doubts),
                    }
                )
                if current_snapshot is not None:
                    initial_sync["page_snapshot"] = current_snapshot
                initial_tally = room.tally_update_message()
                participants_msg = room.participants_update_message()

        if expired:
            await self._close_expired_rooms(expired)

        if reject_code is not None:
            await websocket.accept()
            await websocket.close(code=reject_code, reason=reject_reason)
            return

        # Record persistent attendance if a student joins a class-linked room with student_id.
        attendance_id: str | None = None
        if (
            normalized_role == "student"
            and room_class_id_for_attendance
            and clean_student_id
        ):
            try:
                attendance_id = await asyncio.to_thread(
                    record_attendance_join,
                    class_id=room_class_id_for_attendance,
                    session_id=room_session_id_for_attendance,
                    room_code=code,
                    student_id=clean_student_id,
                    student_name=clean_display_name or "Student",
                )
                if attendance_id:
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is not None and peer_id in room.peers:
                            room.peers[peer_id].attendance_id = attendance_id
            except Exception:  # noqa: BLE001
                logger.debug("Failed to record attendance join for student %s", clean_student_id)

        await websocket.accept()
        room_ended_by_this_socket = False

        try:
            # Hydrate late joiners / reconnecting teachers immediately via single state_sync frame.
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
            await self._broadcast_and_prune(
                code,
                teachers=True,
                students=True,
                exclude_conn_id=conn_id,
                message=participants_msg,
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
                if msg_type in {"sync_state", "sync_page_content", "push_quiz", "clear_repeat_pings", "end_room"}:
                    if normalized_role != "teacher":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Unauthorized"},
                        )
                        continue

                    if msg_type == "sync_page_content":
                        raw_snapshot = (
                            msg.get("snapshot")
                            if isinstance(msg.get("snapshot"), dict)
                            else msg.get("payload")
                            if isinstance(msg.get("payload"), dict)
                            else msg
                        )
                        try:
                            normalized_snapshot = _normalize_page_snapshot(raw_snapshot)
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
                            room.store_page_snapshot(normalized_snapshot)
                            now_iso = normalized_snapshot["updated_at"]
                            room.updated_at = now_iso
                            room.last_activity_monotonic = time.monotonic()
                            snapshot_msg = {
                                "type": "page_snapshot",
                                "code": code,
                                "snapshot": _clone_page_snapshot(normalized_snapshot),
                                "updated_at": now_iso,
                            }

                        await self._broadcast_and_prune(
                            code,
                            students=True,
                            teachers=True,
                            exclude_conn_id=conn_id,
                            message=snapshot_msg,
                        )
                        await _safe_send_json(
                            websocket,
                            {
                                "type": "page_snapshot_ack",
                                "code": code,
                                "doc_id": normalized_snapshot["doc_id"],
                                "page_number": normalized_snapshot["page_number"],
                                "updated_at": snapshot_msg["updated_at"],
                            },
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
                                        room.quiz_answered_student_ids.clear()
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
                            room.quiz_answered_student_ids.clear()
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
                            await self._finalize_ended_room(ended_room, reason="teacher_ended")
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
                            if clean_student_id:
                                if clean_student_id in room.quiz_answered_student_ids:
                                    duplicate = True
                                else:
                                    room.quiz_answered_student_ids.add(clean_student_id)
                                    room.quiz_answered_conn_ids.add(conn_id)
                                    room.quiz_answered_count += 1
                                    if correct:
                                        room.quiz_correct_count += 1
                                    tally_to_send = room.tally_update_message()
                            elif conn_id in room.quiz_answered_conn_ids:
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

                # WebRTC signaling relay (same room only; server stamps from_peer_id).
                if msg_type in {"rtc_offer", "rtc_answer", "rtc_ice"}:
                    raw_target = msg.get("target_peer_id") or msg.get("to_peer_id")
                    if not isinstance(raw_target, str) or not raw_target.strip():
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Missing target_peer_id."},
                        )
                        continue
                    if msg_type in {"rtc_offer", "rtc_answer"}:
                        sdp_obj = msg.get("sdp")
                        if (
                            not isinstance(sdp_obj, dict)
                            or sdp_obj.get("type") not in {"offer", "answer"}
                            or not isinstance(sdp_obj.get("sdp"), str)
                        ):
                            await _safe_send_json(
                                websocket,
                                {"type": "error", "message": "Invalid SDP payload."},
                            )
                            continue
                    else:
                        cand_obj = msg.get("candidate")
                        if not isinstance(cand_obj, dict) or not isinstance(cand_obj.get("candidate"), str):
                            await _safe_send_json(
                                websocket,
                                {"type": "error", "message": "Invalid ICE candidate payload."},
                            )
                            continue
                    target_id = raw_target.strip()
                    target_ws: WebSocket | None = None
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        target_peer = room.peers.get(target_id)
                        if target_peer is not None:
                            target_ws = target_peer.websocket
                            room.last_activity_monotonic = time.monotonic()
                    if target_ws is None:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Target peer not found in room."},
                        )
                        continue
                    relay_payload: dict[str, Any] = {
                        "type": msg_type,
                        "code": code,
                        "from_peer_id": peer_id,
                        "target_peer_id": target_id,
                        "to_peer_id": target_id,
                    }
                    if msg_type in {"rtc_offer", "rtc_answer"}:
                        relay_payload["sdp"] = msg["sdp"]
                    else:
                        relay_payload["candidate"] = msg["candidate"]
                    if not await _safe_send_json(target_ws, relay_payload):
                        logger.warning(
                            "WebRTC signaling relay failed in room %s: %s -> %s (%s)",
                            code,
                            peer_id,
                            target_id,
                            msg_type,
                        )
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Failed to deliver signaling message to target peer."},
                        )
                    continue

                # Audio speaking/mute state updates.
                if msg_type == "audio_state":
                    mic_on = msg.get("mic_on") is True
                    speaking = msg.get("speaking") is True
                    denied = False
                    participants_update: dict[str, Any] | None = None
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        peer_rec = room.peers.get(peer_id)
                        if peer_rec is not None:
                            if normalized_role == "student" and not peer_rec.mic_allowed and (mic_on or speaking):
                                denied = True
                            else:
                                peer_rec.mic_on = mic_on
                                peer_rec.speaking = speaking if mic_on else False
                                room.last_activity_monotonic = time.monotonic()
                                participants_update = room.participants_update_message()
                    if denied:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Mic permission not granted."},
                        )
                        continue
                    if participants_update is not None:
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            students=True,
                            message=participants_update,
                        )
                    continue

                # Student hand raise / lower.
                if msg_type in {"raise_hand", "lower_hand"}:
                    if normalized_role != "student":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Only students can raise or lower hands."},
                        )
                        continue
                    participants_update = None
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        peer_rec = room.peers.get(peer_id)
                        if peer_rec is not None:
                            peer_rec.hand_raised = (msg_type == "raise_hand")
                            room.last_activity_monotonic = time.monotonic()
                            participants_update = room.participants_update_message()
                    if participants_update is not None:
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            students=True,
                            message=participants_update,
                        )
                    continue

                # Teacher mic moderation.
                if msg_type in {"grant_mic", "revoke_mic"}:
                    if normalized_role != "teacher":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Unauthorized"},
                        )
                        continue
                    target_peer_id = msg.get("target_peer_id")
                    if not isinstance(target_peer_id, str) or not target_peer_id.strip():
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Missing target_peer_id."},
                        )
                        continue
                    participants_update = None
                    found = False
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        target_peer = room.peers.get(target_peer_id.strip())
                        if target_peer is not None:
                            found = True
                            if msg_type == "grant_mic":
                                target_peer.mic_allowed = True
                                target_peer.hand_raised = False
                            else:
                                target_peer.mic_allowed = False
                                target_peer.mic_on = False
                                target_peer.speaking = False
                            room.last_activity_monotonic = time.monotonic()
                            participants_update = room.participants_update_message()
                    if not found:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Target peer not found in room."},
                        )
                        continue
                    if participants_update is not None:
                        await self._broadcast_and_prune(
                            code,
                            teachers=True,
                            students=True,
                            message=participants_update,
                        )
                    continue

                # Student live doubt escalation.
                if msg_type == "raise_live_doubt":
                    if normalized_role != "student":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Only students can raise live doubts."},
                        )
                        continue
                    raw_q = msg.get("question_text")
                    clean_q = _normalize_optional_str(raw_q, max_len=2000)
                    if not clean_q:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "question_text must not be empty."},
                        )
                        continue
                    ai_attempt = _normalize_optional_str(msg.get("ai_attempt"), max_len=4000)
                    doc_id_val = _normalize_optional_str(msg.get("doc_id"), max_len=128)
                    block_id_val = _normalize_optional_str(msg.get("block_id"), max_len=128)
                    region_label_val = _normalize_optional_str(msg.get("region_label"), max_len=200)
                    raw_page = msg.get("page_number")
                    page_num = raw_page if isinstance(raw_page, int) and not isinstance(raw_page, bool) and raw_page >= 1 else None

                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        room_class_id = room.class_id
                        room.last_activity_monotonic = time.monotonic()

                    doubt_item: dict[str, Any] | None = None
                    if room_class_id:
                        try:
                            doubt_item = await asyncio.to_thread(
                                db_create_doubt,
                                class_id=room_class_id,
                                student_id=clean_student_id,
                                student_name=clean_display_name or "Student",
                                question_text=clean_q,
                                mode="live",
                                doc_id=doc_id_val,
                                page_number=page_num,
                                block_id=block_id_val,
                                region_label=region_label_val,
                                ai_attempt=ai_attempt,
                            )
                        except Exception:  # noqa: BLE001
                            logger.debug("Failed to persist live doubt for class %s", room_class_id)
                    if doubt_item is None:
                        doubt_item = {
                            "id": uuid.uuid4().hex,
                            "class_id": room_class_id,
                            "student_id": clean_student_id,
                            "student_name": clean_display_name or "Student",
                            "mode": "live",
                            "doc_id": doc_id_val,
                            "page_number": page_num,
                            "block_id": block_id_val,
                            "region_label": region_label_val,
                            "ai_attempt": ai_attempt,
                            "question_text": clean_q,
                            "status": "open",
                            "reply_text": None,
                            "created_at": _utc_now_iso(),
                            "replied_at": None,
                        }

                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is not None:
                            room.live_doubts.insert(0, doubt_item)

                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        message={"type": "live_doubt_raised", "code": code, "doubt": doubt_item},
                    )
                    await _safe_send_json(
                        websocket,
                        {"type": "live_doubt_ack", "code": code, "doubt": doubt_item},
                    )
                    continue

                # Teacher resolve live doubt.
                if msg_type == "resolve_live_doubt":
                    if normalized_role != "teacher":
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Unauthorized"},
                        )
                        continue
                    doubt_id_val = _normalize_optional_str(msg.get("doubt_id"), max_len=128)
                    if not doubt_id_val:
                        await _safe_send_json(
                            websocket,
                            {"type": "error", "message": "Missing doubt_id."},
                        )
                        continue
                    reply_text_val = _normalize_optional_str(msg.get("reply_text"), max_len=2000)

                    resolved_doubt: dict[str, Any] | None = None
                    try:
                        resolved_doubt = await asyncio.to_thread(
                            db_resolve_live_doubt,
                            doubt_id_val,
                            reply_text=reply_text_val,
                        )
                    except Exception:  # noqa: BLE001
                        logger.debug("Failed to persist doubt resolve for %s", doubt_id_val)

                    now_iso = _utc_now_iso()
                    async with self._lock:
                        room = self._rooms.get(code)
                        if room is None:
                            break
                        room.last_activity_monotonic = time.monotonic()
                        for idx, existing in enumerate(room.live_doubts):
                            if existing.get("id") == doubt_id_val:
                                updated_entry = resolved_doubt or {
                                    **existing,
                                    "status": "answered",
                                    "reply_text": reply_text_val if reply_text_val is not None else existing.get("reply_text"),
                                    "replied_at": now_iso,
                                }
                                room.live_doubts[idx] = updated_entry
                                resolved_doubt = updated_entry
                                break

                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        students=True,
                        message={
                            "type": "live_doubt_resolved",
                            "code": code,
                            "doubt_id": doubt_id_val,
                            "doubt": resolved_doubt,
                            "reply_text": reply_text_val,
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
                participants_leave_msg: dict[str, Any] | None = None
                leave_attendance_id: str | None = None
                async with self._lock:
                    room = self._rooms.get(code)
                    if room is not None:
                        removed_peer = room.peers.pop(peer_id, None)
                        if removed_peer is not None:
                            leave_attendance_id = removed_peer.attendance_id
                            participants_leave_msg = room.participants_update_message()
                        if normalized_role == "teacher":
                            room.teacher_sockets.pop(conn_id, None)
                        else:
                            removed = room.student_sockets.pop(conn_id, None) is not None
                            room.quiz_answered_conn_ids.discard(conn_id)
                            if removed and room.teacher_sockets:
                                notify_tally = room.tally_update_message()
                if leave_attendance_id:
                    try:
                        await asyncio.to_thread(record_attendance_leave, leave_attendance_id)
                    except Exception:  # noqa: BLE001
                        logger.debug("Failed to record attendance leave: %s", leave_attendance_id)
                if notify_tally is not None:
                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        message=notify_tally,
                    )
                if participants_leave_msg is not None:
                    await self._broadcast_and_prune(
                        code,
                        teachers=True,
                        students=True,
                        message=participants_leave_msg,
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


@router.get("/api/rooms/{code}/page-content")
async def get_room_page_content_endpoint(
    code: str,
    doc_id: str = Query(..., min_length=1, max_length=256),
    page_number: int = Query(..., ge=1, le=10000),
) -> dict[str, Any]:
    """Return the Teacher's cached text/explanation snapshot for a room page."""
    snapshot = await get_room_manager().get_room_page_snapshot(code, doc_id, page_number)
    if snapshot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Synced page content not found for this room and page.",
        )
    return {"code": code, "snapshot": snapshot}


@router.delete("/api/rooms/{code}")
async def delete_room_endpoint(
    code: str,
    token: str | None = Query(default=None),
) -> dict[str, Any]:
    """End an active classroom room, broadcasting room_closed + room_ended before closing sockets."""
    result = await get_room_manager().close_room_by_teacher(code, token)
    if result == "not_found":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom room not found or expired.",
        )
    if result == "unauthorized":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing teacher token.",
        )
    return {"closed": True, "room_code": code, "reason": "teacher_ended"}


@router.websocket("/ws/rooms/{code}")
async def classroom_websocket_endpoint(
    websocket: WebSocket,
    code: str,
    role: str = Query(default="student"),
    token: str | None = Query(default=None),
    student_id: str | None = Query(default=None),
    display_name: str | None = Query(default=None),
) -> None:
    """Bidirectional WebSocket sync endpoint for teacher and student clients."""
    await get_room_manager().handle_websocket(
        websocket=websocket,
        code=code,
        role=role,
        token=token,
        student_id=student_id,
        display_name=display_name,
    )
