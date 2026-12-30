"""Persistent LMS REST routes: edition, local profile, classes, enrollment, and roster."""

from __future__ import annotations

import base64
import csv
import io
import ipaddress
import json
import os
from pathlib import Path
import secrets
from typing import Any, Literal
from urllib.parse import urlparse
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from api.app.config import get_settings
from api.app.groq_pool import (
    available_keys,
    create_async_groq_client,
    filter_real_groq_keys,
    get_configured_keys,
    is_pool_rotation_error,
    mark_key_error,
)
from api.app.rooms import (
    _sanitize_room_text,
    detect_local_lan_ip,
    is_lan_hosting_enabled,
)
from api.app.storage.classroom_db import (
    _UNSET,
    add_roster_student,
    bulk_add_roster_students,
    create_assignment,
    create_class,
    create_custom_quiz,
    create_doubt,
    create_study_note,
    delete_assignment,
    delete_class,
    delete_custom_quiz,
    delete_study_note,
    get_class_by_code,
    get_class_gradebook,
    get_class_roster,
    get_custom_quiz,
    get_doubt,
    get_doubt_audio_filename,
    get_local_profile,
    get_study_note,
    grade_assignment_submission,
    grade_submission,
    init_classroom_db,
    join_class_by_code,
    list_all_doubts,
    list_assignment_submissions,
    list_class_assignments,
    list_class_attendance,
    list_class_doubts,
    list_class_quizzes,
    list_class_submissions,
    list_classes,
    list_student_doubts,
    list_student_enrolled_classes,
    list_student_work,
    list_study_notes,
    remove_roster_student,
    reply_to_doubt,
    resolve_live_doubt,
    submit_assignment_text,
    submit_quiz_or_assignment,
    update_attendance_status,
    update_custom_quiz,
    upsert_local_profile,
)
from api.app.tutor.companion import generate_study_notes_async

router = APIRouter(prefix="/api/v1", tags=["lms"])

VALID_EDITIONS = {"both", "teacher", "student"}
_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}
_DEFAULT_TEACHER_API_TOKEN = secrets.token_urlsafe(32)


def _get_teacher_api_token() -> str:
    """Return active teacher API token (dynamic env override or per-process ephemeral secret)."""
    env_tok = os.getenv("STEMSENSE_TEACHER_API_TOKEN", "").strip()
    return env_tok if env_tok else _DEFAULT_TEACHER_API_TOKEN


def _is_loopback_host(host: str | None) -> bool:
    if not host:
        return False
    cleaned = host.strip().lower().strip("[]")
    if cleaned in _LOOPBACK_HOSTS:
        return True
    try:
        addr = ipaddress.ip_address(cleaned)
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
            return addr.ipv4_mapped.is_loopback
        return addr.is_loopback
    except ValueError:
        return False


def _parse_host_header(value: str) -> tuple[str | None, int | None] | None:
    cleaned = value.strip()
    if not cleaned:
        return None
    try:
        parsed = urlparse(cleaned if "://" in cleaned else f"//{cleaned}")
        return parsed.hostname, parsed.port
    except ValueError:
        return None


def _is_trusted_local_host_entry(
    value: str,
    *,
    allow_testserver: bool = False,
    disallow_student_port: bool = True,
) -> bool:
    parsed = _parse_host_header(value)
    if parsed is None:
        return False
    hostname, port = parsed
    host_ok = _is_loopback_host(hostname) or (
        allow_testserver and (hostname or "").strip().lower() == "testserver"
    )
    if not host_ok:
        return False
    if disallow_student_port and port == 3001:
        return False
    return True


def _is_trusted_local_teacher_request(request: Request) -> bool:
    """True only for direct loopback requests not proxied from LAN and not from Student port :3001."""
    client_host = request.client.host if request.client else None
    if not _is_loopback_host(client_host):
        return False

    is_testclient = (client_host or "").strip().lower() == "testclient"

    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        for part in xff.split(","):
            if not _is_loopback_host(part):
                return False

    forwarded_host = (request.headers.get("x-stemsense-forwarded-host") or "").strip()
    if forwarded_host:
        for part in forwarded_host.split(","):
            if not _is_trusted_local_host_entry(part, disallow_student_port=True):
                return False

    standard_forwarded_host = (request.headers.get("x-forwarded-host") or "").strip()
    if standard_forwarded_host:
        for part in standard_forwarded_host.split(","):
            if not _is_trusted_local_host_entry(part, disallow_student_port=True):
                return False

    origin = (request.headers.get("origin") or "").strip()
    if origin:
        if not _is_trusted_local_host_entry(origin, disallow_student_port=True):
            return False

    referer = (request.headers.get("referer") or "").strip()
    if referer:
        if not _is_trusted_local_host_entry(
            referer,
            allow_testserver=is_testclient,
            disallow_student_port=True,
        ):
            return False

    host = (request.headers.get("host") or "").strip()
    if host:
        if not _is_trusted_local_host_entry(
            host,
            allow_testserver=is_testclient,
            disallow_student_port=True,
        ):
            return False

    return True


def _has_teacher_access(request: Request) -> bool:
    expected = _get_teacher_api_token()
    header_tok = (request.headers.get("x-stemsense-teacher-token") or "").strip()
    if header_tok and secrets.compare_digest(header_tok, expected):
        return True
    query_tok = (request.query_params.get("teacher_token") or "").strip()
    if query_tok and secrets.compare_digest(query_tok, expected):
        return True
    return _is_trusted_local_teacher_request(request)


def require_teacher_access(request: Request) -> None:
    """FastAPI dependency enforcing teacher token or trusted local teacher origin."""
    if not _has_teacher_access(request):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Teacher authorization required.",
        )


def require_profile_access(request: Request) -> None:
    """Allow teacher access on any edition, plus loopback self-profile access on Student edition."""
    if _has_teacher_access(request):
        return
    if _resolve_edition() == "student":
        client_host = request.client.host if request.client else None
        if _is_loopback_host(client_host):
            xff = (request.headers.get("x-forwarded-for") or "").strip()
            xff_ok = not xff or all(_is_loopback_host(part) for part in xff.split(","))
            forwarded_host = (request.headers.get("x-stemsense-forwarded-host") or "").strip()
            fwd_host_ok = not forwarded_host or all(
                _is_trusted_local_host_entry(part, disallow_student_port=False)
                for part in forwarded_host.split(",")
            )
            standard_forwarded_host = (request.headers.get("x-forwarded-host") or "").strip()
            std_fwd_host_ok = not standard_forwarded_host or all(
                _is_trusted_local_host_entry(part, disallow_student_port=False)
                for part in standard_forwarded_host.split(",")
            )
            origin = (request.headers.get("origin") or "").strip()
            origin_ok = True
            if origin:
                try:
                    parsed = urlparse(origin)
                    origin_ok = _is_loopback_host(parsed.hostname)
                except ValueError:
                    origin_ok = False
            if xff_ok and fwd_host_ok and std_fwd_host_ok and origin_ok:
                return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Teacher authorization required.",
    )


def _resolve_edition() -> str:
    env_val = os.getenv("STEMSENSE_EDITION", "").strip().lower()
    if env_val in VALID_EDITIONS:
        return env_val
    cfg_val = get_settings().STEMSENSE_EDITION
    return cfg_val if cfg_val in VALID_EDITIONS else "both"


class ProfileUpdateRequest(BaseModel):
    """Payload for PUT /api/v1/profile."""

    role: Literal["teacher", "student"] | None = None
    display_name: str | None = Field(default=None, max_length=120)
    client_uuid: str | None = Field(default=None, max_length=128)
    teacher_server_url: str | None = Field(default=None, max_length=512)

    @field_validator("display_name", "client_uuid")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None

    @field_validator("teacher_server_url")
    @classmethod
    def _validate_server_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            return ""
        parsed = urlparse(cleaned)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("teacher_server_url must be empty or a valid http/https URL.")
        return cleaned.rstrip("/")


class CreateClassRequest(BaseModel):
    """Payload for POST /api/v1/classes."""

    name: str = Field(..., min_length=1, max_length=160)
    subject: str | None = Field(default=None, max_length=120)
    teacher_name: str | None = Field(default=None, max_length=120)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Class name must not be empty.")
        return cleaned

    @field_validator("subject", "teacher_name")
    @classmethod
    def _clean_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None


class JoinClassRequest(BaseModel):
    """Payload for POST /api/v1/classes/by-code/{code}/join."""

    student_id: str = Field(..., min_length=1, max_length=128)
    student_name: str = Field(..., min_length=1, max_length=120)
    email: str | None = Field(default="", max_length=200)

    @field_validator("student_id", "student_name")
    @classmethod
    def _validate_required_text(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value).lower()


class RosterStudentEntry(BaseModel):
    """Single student entry for pre-enrollment (email, name, or both)."""

    full_name: str | None = Field(default="", max_length=120)
    email: str | None = Field(default="", max_length=200)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value)

    @field_validator("email")
    @classmethod
    def _clean_entry_email(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value).lower()

    @model_validator(mode="after")
    def _require_name_or_email(self) -> "RosterStudentEntry":
        if not (self.full_name or "").strip() and not (self.email or "").strip():
            raise ValueError("Provide at least a student email or full_name.")
        return self


class BulkRosterRequest(BaseModel):
    """Payload for POST /api/v1/classes/{class_id}/roster/bulk."""

    entries: list[RosterStudentEntry] = Field(..., min_length=1, max_length=500)


def _is_safe_public_supabase_key(key: str | None) -> bool:
    if not key:
        return False
    cleaned = key.strip()
    if not cleaned or "service_role" in cleaned.lower():
        return False
    if cleaned.count(".") == 2:
        try:
            payload_b64 = cleaned.split(".")[1]
            payload_b64 += "=" * (-len(payload_b64) % 4)
            payload = json.loads(base64.urlsafe_b64decode(payload_b64).decode("utf-8"))
            if not isinstance(payload, dict):
                return False
            if str(payload.get("role", "")).lower() == "service_role":
                return False
            return True
        except Exception:
            return False
    return cleaned.startswith("sb_publishable_")


def _is_valid_supabase_url(url: str | None) -> bool:
    if not url:
        return False
    parsed = urlparse(url.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def _read_env_file_values(env_path: Path, keys: set[str]) -> dict[str, str]:
    found: dict[str, str] = {}
    if not env_path.is_file():
        return found
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            if k in keys:
                found[k] = v.strip().strip('"').strip("'")
    except OSError:
        return {}
    return found


def _resolve_public_supabase_config() -> tuple[str | None, str | None]:
    repo_root = Path(__file__).resolve().parent.parent.parent
    wanted = {"NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"}

    url = os.getenv("NEXT_PUBLIC_SUPABASE_URL", "").strip()
    key = os.getenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "").strip()

    if not url or not key:
        for env_path in (repo_root / ".env", repo_root / "web" / ".env.local"):
            vals = _read_env_file_values(env_path, wanted)
            if not url and vals.get("NEXT_PUBLIC_SUPABASE_URL"):
                url = vals["NEXT_PUBLIC_SUPABASE_URL"]
            if not key and vals.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"):
                key = vals["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]
            if url and key:
                break

    if not url or not key:
        cfg_path = repo_root / "data" / "cloud_public_config.json"
        if cfg_path.is_file():
            try:
                data = json.loads(cfg_path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    if not url and isinstance(data.get("supabase_url"), str):
                        url = data["supabase_url"].strip()
                    if not key and isinstance(data.get("supabase_publishable_key"), str):
                        key = data["supabase_publishable_key"].strip()
            except (OSError, json.JSONDecodeError):
                pass

    safe_url = url.rstrip("/") if _is_valid_supabase_url(url) else None
    safe_key = key if _is_safe_public_supabase_key(key) else None
    return safe_url, safe_key


@router.get("/edition")
def get_edition_endpoint(request: Request) -> dict[str, Any]:
    """Return active STEMSense edition, LAN hosting state, public cloud config, and database readiness."""
    init_classroom_db()
    edition = _resolve_edition()
    lan_enabled = is_lan_hosting_enabled()
    lan_ip = detect_local_lan_ip() if lan_enabled else None
    supabase_url, supabase_publishable_key = _resolve_public_supabase_config()
    payload: dict[str, Any] = {
        "edition": edition,
        "lan_enabled": lan_enabled,
        "lan_ip": lan_ip,
        "db_ready": True,
        "supabase_url": supabase_url,
        "supabase_publishable_key": supabase_publishable_key,
    }
    if edition in {"teacher", "both"} and _is_trusted_local_teacher_request(request):
        payload["teacher_api_token"] = _get_teacher_api_token()
    return payload


@router.get("/profile", dependencies=[Depends(require_profile_access)])
def get_profile_endpoint() -> dict[str, Any]:
    """Return the persisted local profile singleton."""
    return get_local_profile()


@router.put("/profile", dependencies=[Depends(require_profile_access)])
def update_profile_endpoint(payload: ProfileUpdateRequest) -> dict[str, Any]:
    """Create or update the persisted local profile singleton."""
    return upsert_local_profile(
        role=payload.role,
        display_name=payload.display_name,
        client_uuid=payload.client_uuid,
        teacher_server_url=payload.teacher_server_url,
    )


@router.post("/classes", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_teacher_access)])
def create_class_endpoint(payload: CreateClassRequest) -> dict[str, Any]:
    """Create a persistent classroom with an auto-generated 6-character join code."""
    return create_class(
        name=payload.name,
        subject=payload.subject,
        teacher_name=payload.teacher_name,
    )


@router.get("/classes", dependencies=[Depends(require_teacher_access)])
def list_classes_endpoint() -> dict[str, Any]:
    """List all classes with enrolled, assignment, quiz, and open doubt counts."""
    return {"classes": list_classes()}


@router.get("/students/{student_id}/classes")
def list_student_classes_endpoint(student_id: str) -> dict[str, Any]:
    """List only classes in which the given student_id is enrolled."""
    cleaned_id = _sanitize_room_text(student_id)
    if not cleaned_id:
        raise HTTPException(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            detail="Invalid student_id.",
        )
    return {"classes": list_student_enrolled_classes(cleaned_id)}


@router.get("/classes/by-code/{code}")
def get_class_by_code_endpoint(code: str) -> dict[str, Any]:
    """Lookup a class by its 6-character code (case-insensitive)."""
    cleaned = _sanitize_room_text(code)
    cls_data = get_class_by_code(cleaned)
    if cls_data is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found for that join code.",
        )
    return cls_data


@router.post("/classes/by-code/{code}/join")
def join_class_by_code_endpoint(code: str, payload: JoinClassRequest) -> dict[str, Any]:
    """Idempotently enroll a student into a class using its 6-character code."""
    cleaned = _sanitize_room_text(code)
    result = join_class_by_code(
        code=cleaned,
        student_id=payload.student_id,
        student_name=payload.student_name,
        email=payload.email or "",
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found for that join code.",
        )
    return result


@router.get("/classes/{class_id}/roster", dependencies=[Depends(require_teacher_access)])
def get_class_roster_endpoint(class_id: str) -> dict[str, Any]:
    """Return the enrolled and invited student roster with attendance and submission counts."""
    roster = get_class_roster(class_id)
    if roster is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found.",
        )
    return roster


@router.post("/classes/{class_id}/roster", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_teacher_access)])
def add_roster_student_endpoint(class_id: str, payload: RosterStudentEntry) -> dict[str, Any]:
    """Pre-enroll a student as 'invited' (idempotent by email or case-insensitive name)."""
    student = add_roster_student(
        class_id,
        payload.full_name or "",
        payload.email or "",
    )
    if student is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found.",
        )
    return student


@router.post("/classes/{class_id}/roster/bulk", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_teacher_access)])
def bulk_add_roster_students_endpoint(class_id: str, payload: BulkRosterRequest) -> dict[str, Any]:
    """Bulk pre-enroll roster students idempotently as 'invited'."""
    result = bulk_add_roster_students(
        class_id,
        [entry.model_dump() for entry in payload.entries],
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found.",
        )
    return result


@router.delete("/classes/{class_id}/roster/{student_id}", dependencies=[Depends(require_teacher_access)])
def remove_roster_student_endpoint(class_id: str, student_id: str) -> dict[str, Any]:
    """Remove a student from a class roster."""
    deleted = remove_roster_student(class_id, student_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Roster student not found.",
        )
    return {"deleted": True, "class_id": class_id, "student_id": student_id}


@router.delete("/classes/{class_id}", dependencies=[Depends(require_teacher_access)])
def delete_class_endpoint(class_id: str) -> dict[str, Any]:
    """Delete a class and cascade its dependent records."""
    deleted = delete_class(class_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found.",
        )
    return {"deleted": True, "id": class_id}


# ---------------------------------------------------------------------------
# Phase 2: Custom Quizzes, Assignments, Submissions, Gradebook & Student Work
# ---------------------------------------------------------------------------


def _csv_safe_cell(value: Any) -> str:
    """Neutralize spreadsheet formula injection by prefixing risky leading chars."""
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


class QuizQuestionInput(BaseModel):
    """Single validated question within a custom quiz."""

    id: str | None = Field(default=None, max_length=64)
    question: str = Field(..., min_length=1, max_length=2000)
    options: list[str] = Field(..., min_length=2, max_length=6)
    correct_index: int | None = Field(default=None, ge=0)
    explanation: str | None = Field(default="", max_length=2000)
    points: float = Field(default=1.0, ge=0, le=1000)

    @field_validator("question")
    @classmethod
    def _clean_question(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Question text must not be empty.")
        return cleaned

    @field_validator("options")
    @classmethod
    def _clean_options(cls, value: list[str]) -> list[str]:
        cleaned_list: list[str] = []
        for opt in value:
            cleaned = _sanitize_room_text(opt)
            if not cleaned:
                raise ValueError("Each option must be a non-empty string.")
            cleaned_list.append(cleaned[:2000])
        return cleaned_list

    @field_validator("explanation")
    @classmethod
    def _clean_explanation(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value)

    @model_validator(mode="after")
    def _check_correct_index_and_id(self) -> "QuizQuestionInput":
        if self.correct_index is not None and self.correct_index >= len(self.options):
            raise ValueError("correct_index is out of range for options.")
        if self.id is None or not _sanitize_room_text(self.id):
            self.id = secrets.token_hex(6)
        else:
            self.id = _sanitize_room_text(self.id)[:64]
        return self


def _validate_time_limit(value: int | None) -> int | None:
    if value is None or value == 0:
        return None
    if value < 10 or value > 7200:
        raise ValueError("time_limit_sec must be 0/null or between 10 and 7200 seconds.")
    return value


class CreateQuizRequest(BaseModel):
    """Payload for POST /api/v1/classes/{class_id}/quizzes."""

    title: str = Field(..., min_length=1, max_length=200)
    time_limit_sec: int | None = None
    is_published: bool = False
    questions: list[QuizQuestionInput] = Field(..., min_length=1, max_length=30)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Quiz title must not be empty.")
        return cleaned

    @field_validator("time_limit_sec")
    @classmethod
    def _check_time_limit(cls, value: int | None) -> int | None:
        return _validate_time_limit(value)


class UpdateQuizRequest(BaseModel):
    """Payload for PUT /api/v1/quizzes/{quiz_id}."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    time_limit_sec: int | None = None
    is_published: bool | None = None
    questions: list[QuizQuestionInput] | None = Field(default=None, min_length=1, max_length=30)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Quiz title must not be empty.")
        return cleaned

    @field_validator("time_limit_sec")
    @classmethod
    def _check_time_limit(cls, value: int | None) -> int | None:
        return _validate_time_limit(value)


class CreateAssignmentRequest(BaseModel):
    """Payload for POST /api/v1/classes/{class_id}/assignments."""

    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    doc_id: str | None = Field(default=None, max_length=128)
    quiz_id: str | None = Field(default=None, max_length=128)
    due_at: str | None = Field(default=None, max_length=64)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Assignment title must not be empty.")
        return cleaned

    @field_validator("description", "doc_id", "quiz_id", "due_at")
    @classmethod
    def _clean_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None


class CreateSubmissionRequest(BaseModel):
    """Payload for POST /api/v1/classes/{class_id}/submissions."""

    student_id: str = Field(..., min_length=1, max_length=128)
    student_name: str = Field(..., min_length=1, max_length=120)
    quiz_id: str | None = Field(default=None, max_length=128)
    assignment_id: str | None = Field(default=None, max_length=128)
    answers: list[int | None] | None = Field(default=None, max_length=60)

    @field_validator("student_id", "student_name")
    @classmethod
    def _clean_required(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("quiz_id", "assignment_id")
    @classmethod
    def _clean_optional_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None


class GradeSubmissionRequest(BaseModel):
    """Payload for PATCH /api/v1/submissions/{submission_id}/grade."""

    score: float = Field(..., ge=0, le=10000)
    max_score: float = Field(..., gt=0, le=10000)
    teacher_feedback: str | None = Field(default="", max_length=2000)

    @field_validator("teacher_feedback")
    @classmethod
    def _clean_feedback(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value)


@router.post("/classes/{class_id}/quizzes", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_teacher_access)])
def create_quiz_endpoint(class_id: str, payload: CreateQuizRequest) -> dict[str, Any]:
    """Create a custom multi-question quiz for a class."""
    quiz = create_custom_quiz(
        class_id=class_id,
        title=payload.title,
        time_limit_sec=payload.time_limit_sec,
        is_published=payload.is_published,
        questions=[q.model_dump() for q in payload.questions],
    )
    if quiz is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return quiz


@router.get("/classes/{class_id}/quizzes", dependencies=[Depends(require_teacher_access)])
def list_class_quizzes_endpoint(class_id: str) -> dict[str, Any]:
    """List all custom quizzes belonging to a class."""
    quizzes = list_class_quizzes(class_id)
    if quizzes is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"quizzes": quizzes}


@router.get("/quizzes/{quiz_id}")
def get_quiz_endpoint(quiz_id: str, request: Request) -> dict[str, Any]:
    """Retrieve a single custom quiz by ID (unpublished drafts require teacher access)."""
    quiz = get_custom_quiz(quiz_id)
    if quiz is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")
    if not quiz.get("is_published"):
        require_teacher_access(request)
    return quiz


@router.put("/quizzes/{quiz_id}", dependencies=[Depends(require_teacher_access)])
def update_quiz_endpoint(quiz_id: str, payload: UpdateQuizRequest) -> dict[str, Any]:
    """Update a custom quiz's title, timer, publish state, or questions."""
    fields_set = payload.model_fields_set
    quiz = update_custom_quiz(
        quiz_id,
        title=payload.title if "title" in fields_set and payload.title is not None else _UNSET,
        time_limit_sec=payload.time_limit_sec if "time_limit_sec" in fields_set else _UNSET,
        is_published=payload.is_published if "is_published" in fields_set and payload.is_published is not None else _UNSET,
        questions=(
            [q.model_dump() for q in payload.questions]
            if "questions" in fields_set and payload.questions is not None
            else _UNSET
        ),
    )
    if quiz is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")
    return quiz


class SubmitQuizRequest(BaseModel):
    """Payload for POST /api/v1/quizzes/{quiz_id}/submit."""

    student_id: str = Field(..., min_length=1, max_length=128)
    student_name: str | None = Field(default="Student", max_length=120)
    answers: list[int | None] | dict[str, int | None] = Field(default_factory=list)
    assignment_id: str | None = Field(default=None, max_length=128)

    @field_validator("student_id")
    @classmethod
    def _clean_sid(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("student_id must not be empty.")
        return cleaned

    @field_validator("student_name")
    @classmethod
    def _clean_sname(cls, value: str | None) -> str:
        if not value:
            return "Student"
        return _sanitize_room_text(value) or "Student"


class SubmitAssignmentTextRequest(BaseModel):
    """Payload for POST /api/v1/assignments/{assignment_id}/submit."""

    student_id: str = Field(..., min_length=1, max_length=128)
    student_name: str | None = Field(default="", max_length=120)
    text_content: str = Field(..., min_length=1, max_length=20000)

    @field_validator("student_id")
    @classmethod
    def _clean_assign_sid(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("student_id must not be empty.")
        return cleaned

    @field_validator("student_name")
    @classmethod
    def _clean_assign_sname(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value)

    @field_validator("text_content")
    @classmethod
    def _clean_text_content(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("text_content must not be empty.")
        return cleaned


class GradeAssignmentSubmissionRequest(BaseModel):
    """Payload for POST /api/v1/assignments/{assignment_id}/submissions/{submission_id}/grade."""

    score: float = Field(..., ge=0, le=10000)
    feedback: str | None = Field(default="", max_length=4000)

    @field_validator("feedback")
    @classmethod
    def _clean_assign_feedback(cls, value: str | None) -> str:
        if not value:
            return ""
        return _sanitize_room_text(value)


@router.post("/quizzes/{quiz_id}/submit", status_code=status.HTTP_201_CREATED)
def submit_quiz_endpoint(quiz_id: str, payload: SubmitQuizRequest) -> dict[str, Any]:
    """Submit answers for a custom quiz, compute score/total_points from correct_index, and persist."""
    quiz = get_custom_quiz(quiz_id)
    if quiz is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")

    questions = quiz.get("questions") or []
    normalized_answers: list[int | None]
    if isinstance(payload.answers, dict):
        normalized_answers = []
        for idx, q in enumerate(questions):
            q_id = str(q.get("id") or f"q{idx + 1}")
            val = payload.answers.get(q_id)
            if val is None and str(idx) in payload.answers:
                val = payload.answers.get(str(idx))
            normalized_answers.append(val)
    else:
        normalized_answers = list(payload.answers)

    try:
        submission = submit_quiz_or_assignment(
            class_id=quiz["class_id"],
            student_id=payload.student_id,
            student_name=payload.student_name or "Student",
            quiz_id=quiz_id,
            assignment_id=payload.assignment_id,
            answers=normalized_answers,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    if submission is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")

    breakdown = submission.get("question_breakdown") or []
    return {
        **submission,
        "total_points": submission.get("max_score", 0.0),
        "results": breakdown,
    }


@router.delete("/quizzes/{quiz_id}", dependencies=[Depends(require_teacher_access)])
def delete_quiz_endpoint(quiz_id: str) -> dict[str, Any]:
    """Delete a custom quiz by ID."""
    if not delete_custom_quiz(quiz_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")
    return {"deleted": True, "id": quiz_id}


@router.post("/classes/{class_id}/assignments", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_teacher_access)])
def create_assignment_endpoint(class_id: str, payload: CreateAssignmentRequest) -> dict[str, Any]:
    """Create a class assignment optionally linked to a document or custom quiz."""
    try:
        assignment = create_assignment(
            class_id=class_id,
            title=payload.title,
            description=payload.description,
            doc_id=payload.doc_id,
            quiz_id=payload.quiz_id,
            due_at=payload.due_at,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    if assignment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return assignment


@router.get("/classes/{class_id}/assignments", dependencies=[Depends(require_teacher_access)])
def list_class_assignments_endpoint(class_id: str) -> dict[str, Any]:
    """List all assignments for a class."""
    assignments = list_class_assignments(class_id)
    if assignments is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"assignments": assignments}


@router.post("/assignments/{assignment_id}/submit", status_code=status.HTTP_201_CREATED)
def submit_assignment_text_endpoint(
    assignment_id: str,
    payload: SubmitAssignmentTextRequest,
) -> dict[str, Any]:
    """Submit or resubmit text content for an assignment."""
    try:
        submission = submit_assignment_text(
            assignment_id=assignment_id,
            student_id=payload.student_id,
            student_name=payload.student_name or "",
            text_content=payload.text_content,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if submission is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assignment not found.")
    return submission


@router.get("/assignments/{assignment_id}/submissions", dependencies=[Depends(require_teacher_access)])
def list_assignment_submissions_endpoint(assignment_id: str) -> dict[str, Any]:
    """List all text submissions for an assignment."""
    submissions = list_assignment_submissions(assignment_id)
    if submissions is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assignment not found.")
    return {"assignment_id": assignment_id, "submissions": submissions}


@router.post("/assignments/{assignment_id}/submissions/{submission_id}/grade", dependencies=[Depends(require_teacher_access)])
def grade_assignment_submission_endpoint(
    assignment_id: str,
    submission_id: str,
    payload: GradeAssignmentSubmissionRequest,
) -> dict[str, Any]:
    """Grade a student's text assignment submission."""
    updated = grade_assignment_submission(
        assignment_id,
        submission_id,
        score=payload.score,
        feedback=payload.feedback or "",
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    return updated


@router.delete("/assignments/{assignment_id}", dependencies=[Depends(require_teacher_access)])
def delete_assignment_endpoint(assignment_id: str) -> dict[str, Any]:
    """Delete an assignment by ID."""
    if not delete_assignment(assignment_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assignment not found.")
    return {"deleted": True, "id": assignment_id}


@router.post("/classes/{class_id}/submissions", status_code=status.HTTP_201_CREATED)
def create_submission_endpoint(class_id: str, payload: CreateSubmissionRequest) -> dict[str, Any]:
    """Record a student quiz or assignment submission (auto-graded for quizzes)."""
    try:
        submission = submit_quiz_or_assignment(
            class_id=class_id,
            student_id=payload.student_id,
            student_name=payload.student_name,
            quiz_id=payload.quiz_id,
            assignment_id=payload.assignment_id,
            answers=payload.answers,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    if submission is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return submission


@router.get("/classes/{class_id}/submissions", dependencies=[Depends(require_teacher_access)])
def list_class_submissions_endpoint(
    class_id: str,
    quiz_id: str | None = Query(default=None),
    assignment_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """List submissions for a class, optionally filtered by quiz or assignment."""
    submissions = list_class_submissions(
        class_id,
        quiz_id=quiz_id,
        assignment_id=assignment_id,
    )
    if submissions is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"submissions": submissions}


@router.patch("/submissions/{submission_id}/grade", dependencies=[Depends(require_teacher_access)])
def grade_submission_endpoint(submission_id: str, payload: GradeSubmissionRequest) -> dict[str, Any]:
    """Manually override a submission's score, max_score, and teacher feedback."""
    updated = grade_submission(
        submission_id,
        score=payload.score,
        max_score=payload.max_score,
        teacher_feedback=payload.teacher_feedback,
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found.")
    return updated


@router.get("/classes/{class_id}/gradebook", dependencies=[Depends(require_teacher_access)])
def get_class_gradebook_endpoint(class_id: str) -> dict[str, Any]:
    """Return the full class gradebook matrix, student averages, and summary KPIs."""
    gb = get_class_gradebook(class_id)
    if gb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return gb


@router.get("/classes/{class_id}/gradebook.csv", dependencies=[Depends(require_teacher_access)])
def export_class_gradebook_csv_endpoint(class_id: str) -> Response:
    """Export the class gradebook as a formula-safe CSV attachment."""
    gb = get_class_gradebook(class_id)
    if gb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")

    output = io.StringIO()
    writer = csv.writer(output)

    items = gb["items"]
    header = ["Student Name", "Student ID"]
    for item in items:
        label = item["title"]
        if item.get("max_score") is not None:
            label = f"{label} (/{item['max_score']})"
        header.append(_csv_safe_cell(label))
    header.append("Average (%)")
    writer.writerow(header)

    for student in gb["students"]:
        sid = student["student_id"]
        row = [_csv_safe_cell(student["student_name"]), _csv_safe_cell(sid)]
        bucket = gb["matrix"].get(sid, {})
        for item in items:
            sub = bucket.get(item["key"])
            if sub is None:
                row.append("")
            elif sub["score"] is not None and sub["max_score"] is not None:
                row.append(_csv_safe_cell(f"{sub['score']}/{sub['max_score']}"))
            else:
                row.append("Submitted")
        avg = gb["student_averages"].get(sid)
        row.append("" if avg is None else _csv_safe_cell(f"{avg}%"))
        writer.writerow(row)

    safe_code = "".join(ch for ch in gb["class_code"] if ch.isalnum()) or "class"
    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="stemsense-gradebook-{safe_code}.csv"'
        },
    )


@router.get("/students/{student_id}/work")
def get_student_work_endpoint(
    student_id: str,
    class_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """List published quizzes and assignments across a student's enrolled classes."""
    cleaned_id = _sanitize_room_text(student_id)
    if not cleaned_id:
        raise HTTPException(status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422), detail="Invalid student_id.")
    return list_student_work(cleaned_id, class_id=class_id)


# ---------------------------------------------------------------------------
# Phase 3: Attendance & Live/Async Doubts REST Endpoints
# ---------------------------------------------------------------------------


class UpdateAttendanceRequest(BaseModel):
    """Payload for PATCH /api/v1/attendance/{attendance_id}."""

    status: Literal["present", "late", "excused", "absent"]


class CreateDoubtRequest(BaseModel):
    """Payload for POST /api/v1/classes/{class_id}/doubts."""

    student_id: str | None = Field(default=None, max_length=128)
    student_name: str | None = Field(default=None, max_length=120)
    mode: Literal["live", "async"] = "live"
    doc_id: str | None = Field(default=None, max_length=128)
    page_number: int | None = Field(default=None, ge=1, le=10000)
    block_id: str | None = Field(default=None, max_length=128)
    region_label: str | None = Field(default=None, max_length=200)
    ai_attempt: str | None = Field(default=None, max_length=4000)
    question_text: str = Field(..., min_length=1, max_length=2000)

    @field_validator("question_text")
    @classmethod
    def _clean_question_text(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("question_text must not be empty.")
        return cleaned

    @field_validator("student_id", "student_name", "doc_id", "block_id", "region_label", "ai_attempt")
    @classmethod
    def _clean_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None


class ResolveDoubtRequest(BaseModel):
    """Payload for PATCH /api/v1/doubts/{doubt_id}/resolve."""

    reply_text: str | None = Field(default=None, max_length=2000)

    @field_validator("reply_text")
    @classmethod
    def _clean_reply(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _sanitize_room_text(value)
        return cleaned or None


@router.get("/classes/{class_id}/attendance", dependencies=[Depends(require_teacher_access)])
def get_class_attendance_endpoint(
    class_id: str,
    session_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """Return attendance sessions, logs, and summary KPIs for a class."""
    data = list_class_attendance(class_id, session_id=session_id)
    if data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return data


@router.patch("/attendance/{attendance_id}", dependencies=[Depends(require_teacher_access)])
def update_attendance_endpoint(attendance_id: str, payload: UpdateAttendanceRequest) -> dict[str, Any]:
    """Manually update an attendance log's status."""
    updated = update_attendance_status(attendance_id, payload.status)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance log not found.")
    return updated


@router.get("/classes/{class_id}/attendance.csv", dependencies=[Depends(require_teacher_access)])
def export_class_attendance_csv_endpoint(
    class_id: str,
    session_id: str | None = Query(default=None),
) -> Response:
    """Export class attendance logs as a formula-safe CSV attachment."""
    data = list_class_attendance(class_id, session_id=session_id)
    if data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Student Name",
            "Student ID",
            "Session ID",
            "Room Code",
            "Joined At",
            "Left At",
            "Duration (sec)",
            "Status",
        ]
    )
    for log in data["logs"]:
        writer.writerow(
            [
                _csv_safe_cell(log["student_name"]),
                _csv_safe_cell(log["student_id"]),
                _csv_safe_cell(log["session_id"]),
                _csv_safe_cell(log["room_code"]),
                _csv_safe_cell(log["joined_at"]),
                _csv_safe_cell(log["left_at"]),
                _csv_safe_cell(log["duration_sec"]),
                _csv_safe_cell(log["status"]),
            ]
        )

    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="stemsense-attendance-{class_id[:8]}.csv"'
        },
    )


@router.post("/classes/{class_id}/doubts", status_code=status.HTTP_201_CREATED)
def create_doubt_endpoint(class_id: str, payload: CreateDoubtRequest) -> dict[str, Any]:
    """Create a live or async doubt linked to a class."""
    doubt = create_doubt(
        class_id=class_id,
        student_id=payload.student_id,
        student_name=payload.student_name,
        question_text=payload.question_text,
        mode=payload.mode,
        doc_id=payload.doc_id,
        page_number=payload.page_number,
        block_id=payload.block_id,
        region_label=payload.region_label,
        ai_attempt=payload.ai_attempt,
    )
    if doubt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return doubt


@router.get("/classes/{class_id}/doubts", dependencies=[Depends(require_teacher_access)])
def list_class_doubts_endpoint(
    class_id: str,
    status_filter: str | None = Query(default=None, alias="status"),
    mode_filter: str | None = Query(default=None, alias="mode"),
) -> dict[str, Any]:
    """List doubts for a class, optionally filtered by status and mode."""
    doubts = list_class_doubts(
        class_id,
        status_filter=status_filter,
        mode_filter=mode_filter,
    )
    if doubts is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"doubts": doubts}


@router.patch("/doubts/{doubt_id}/resolve", dependencies=[Depends(require_teacher_access)])
def resolve_doubt_endpoint(doubt_id: str, payload: ResolveDoubtRequest) -> dict[str, Any]:
    """Mark a doubt as answered with an optional teacher reply note."""
    updated = resolve_live_doubt(doubt_id, reply_text=payload.reply_text)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    return updated


# ---------------------------------------------------------------------------
# Phase 4: Study Notes Generator & Bidirectional Audio/Text Doubts
# ---------------------------------------------------------------------------

MAX_DOUBT_AUDIO_BYTES = 10 * 1024 * 1024  # 10 MB hard cap
ALLOWED_AUDIO_EXTENSIONS = {".webm", ".ogg", ".wav", ".mp3", ".mp4", ".m4a"}
DEFAULT_MEDIA_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "doubt_audio"


def _resolve_media_dir() -> Path:
    env_dir = os.getenv("STEMSENSE_MEDIA_DIR", "").strip()
    target = Path(env_dir) if env_dir else DEFAULT_MEDIA_DIR
    target.mkdir(parents=True, exist_ok=True)
    return target.resolve()


async def _save_validated_audio(upload: UploadFile) -> tuple[str, Path]:
    """Validate audio extension & 10 MB cap and save under a server-generated UUID name."""
    raw_name = (upload.filename or "").strip()
    ext = Path(raw_name).suffix.lower() if raw_name else ""
    if not ext:
        ct = (upload.content_type or "").lower()
        if "ogg" in ct:
            ext = ".ogg"
        elif "wav" in ct:
            ext = ".wav"
        elif "mpeg" in ct or "mp3" in ct:
            ext = ".mp3"
        elif "mp4" in ct or "m4a" in ct:
            ext = ".m4a"
        elif "webm" in ct:
            ext = ".webm"
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported audio format '{ext or 'unknown'}'. Allowed: {', '.join(sorted(ALLOWED_AUDIO_EXTENSIONS))}.",
        )

    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(64 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_DOUBT_AUDIO_BYTES:
            raise HTTPException(
                status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
                detail="Audio file exceeds the 10 MB limit.",
            )
        chunks.append(chunk)

    if total == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Audio recording is empty.",
        )

    media_dir = _resolve_media_dir()
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    dest = (media_dir / safe_filename).resolve()
    if not dest.is_relative_to(media_dir):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid file path.")
    dest.write_bytes(b"".join(chunks))
    return safe_filename, dest


async def _transcribe_audio_safe(audio_path: Path, lang: str = "en", fallback_text: str = "") -> str:
    """Transcribe saved audio via Groq Whisper with key-pool rotation or cloud proxy; fall back cleanly offline."""
    cfg = get_settings()
    real_cfg_keys = filter_real_groq_keys(cfg.GROQ_API_KEY, cfg.GROQ_API_KEYS)
    explicit_key = filter_real_groq_keys(cfg.GROQ_API_KEY)[0] if filter_real_groq_keys(cfg.GROQ_API_KEY) else ""
    stt_model = "whisper-large-v3-turbo"
    clients_to_try: list[tuple[str | None, Any]] = []
    if real_cfg_keys:
        pool_keys = available_keys(stt_model, explicit_key=explicit_key or None) or get_configured_keys(
            explicit_key=explicit_key or None
        )
        clients_to_try = [
            (k, c)
            for k in pool_keys
            if (c := create_async_groq_client(api_key=k, timeout=20.0)) is not None
        ]
    else:
        proxy_client = create_async_groq_client(api_key=None, timeout=20.0, allow_env_keys=False)
        if proxy_client is not None:
            clients_to_try = [(None, proxy_client)]

    if not clients_to_try:
        return fallback_text or "Audio recorded (offline — transcript unavailable)"
    try:
        norm_lang = "hi" if lang.strip().lower().startswith("hi") else "en"
        audio_bytes = audio_path.read_bytes()
        for cur_key, client in clients_to_try:
            try:
                resp = await client.audio.transcriptions.create(
                    file=(audio_path.name, audio_bytes),
                    model=stt_model,
                    language=norm_lang,
                )
                text = (getattr(resp, "text", None) or "").strip()
                return _sanitize_room_text(text) if text else (fallback_text or "Audio recorded (offline — transcript unavailable)")
            except Exception as exc:  # noqa: BLE001
                if cur_key and is_pool_rotation_error(exc):
                    mark_key_error(cur_key, stt_model, exc)
                    continue
                break
            finally:
                try:
                    await client.close()
                except Exception:  # noqa: BLE001
                    pass
    except Exception:  # noqa: BLE001
        pass
    return fallback_text or "Audio recorded (offline — transcript unavailable)"


def _safe_opt_str(value: Any, max_len: int = 2000) -> str | None:
    if value is None:
        return None
    cleaned = _sanitize_room_text(str(value))
    return cleaned[:max_len] if cleaned else None


def _safe_opt_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        parsed = int(value)
        return parsed if parsed >= 1 else None
    except (TypeError, ValueError):
        return None


@router.post("/study-notes/generate", status_code=status.HTTP_201_CREATED)
async def generate_study_note_endpoint(request: Request) -> dict[str, Any]:
    """Generate and persist Markdown study notes from JSON or multipart (with optional audio)."""
    content_type = (request.headers.get("content-type") or "").lower()
    uploaded_audio: UploadFile | None = None

    if "multipart/form-data" in content_type:
        form = await request.form()
        class_id = _safe_opt_str(form.get("class_id"), 128)
        session_id = _safe_opt_str(form.get("session_id"), 128)
        doc_id = _safe_opt_str(form.get("doc_id"), 128)
        doc_title = _safe_opt_str(form.get("doc_title"), 200)
        page_number = _safe_opt_int(form.get("page_number"))
        block_id = _safe_opt_str(form.get("block_id"), 128)
        section_title = _safe_opt_str(form.get("section_title"), 200)
        textbook_context = _safe_opt_str(form.get("textbook_context"), 6000) or ""
        transcript_text = _safe_opt_str(form.get("transcript_text"), 6000) or ""
        lang = _safe_opt_str(form.get("lang"), 16) or "en"
        raw_audio = form.get("audio")
        if hasattr(raw_audio, "read") and (
            bool((getattr(raw_audio, "filename", "") or "").strip())
            or "audio" in (getattr(raw_audio, "content_type", "") or "").lower()
        ):
            uploaded_audio = raw_audio  # type: ignore[assignment]
    else:
        try:
            body = await request.json()
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422), detail="Invalid JSON body.") from exc
        if not isinstance(body, dict):
            raise HTTPException(status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422), detail="Body must be a JSON object.")
        class_id = _safe_opt_str(body.get("class_id"), 128)
        session_id = _safe_opt_str(body.get("session_id"), 128)
        doc_id = _safe_opt_str(body.get("doc_id"), 128)
        doc_title = _safe_opt_str(body.get("doc_title"), 200)
        page_number = _safe_opt_int(body.get("page_number"))
        block_id = _safe_opt_str(body.get("block_id"), 128)
        section_title = _safe_opt_str(body.get("section_title"), 200)
        textbook_context = _safe_opt_str(body.get("textbook_context"), 6000) or ""
        transcript_text = _safe_opt_str(body.get("transcript_text"), 6000) or ""
        lang = _safe_opt_str(body.get("lang"), 16) or "en"

    if uploaded_audio is not None:
        _, saved_path = await _save_validated_audio(uploaded_audio)
        try:
            transcribed = await _transcribe_audio_safe(saved_path, lang=lang)
            if not transcript_text:
                transcript_text = transcribed
            elif transcribed and "offline" not in transcribed.lower():
                transcript_text = f"{transcript_text}\n{transcribed}"
        finally:
            # Study-note audio is transient once transcribed.
            try:
                saved_path.unlink(missing_ok=True)
            except OSError:
                pass

    generated = await generate_study_notes_async(
        section_title=section_title or "",
        textbook_context=textbook_context,
        transcript_text=transcript_text,
        lang=lang,
    )
    return create_study_note(
        class_id=class_id,
        session_id=session_id,
        doc_id=doc_id,
        doc_title=doc_title,
        page_number=page_number,
        block_id=block_id,
        section_title=section_title,
        transcript_text=transcript_text,
        summary_md=generated["summary_md"],
        key_points=generated["key_points"],
    )


@router.get("/study-notes", dependencies=[Depends(require_profile_access)])
def list_study_notes_endpoint(
    doc_id: str | None = Query(default=None),
    class_id: str | None = Query(default=None),
    session_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """List saved study notes filtered optionally by doc_id, class_id, or session_id."""
    return {
        "notes": list_study_notes(
            doc_id=doc_id,
            class_id=class_id,
            session_id=session_id,
        )
    }


@router.get("/study-notes/{note_id}/export.md", dependencies=[Depends(require_profile_access)])
def export_study_note_md_endpoint(note_id: str) -> Response:
    """Export a saved study note as a downloadable Markdown file."""
    note = get_study_note(note_id)
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study note not found.")

    lines: list[str] = []
    if note.get("doc_title"):
        lines.append(f"# {note['doc_title']}")
    if note.get("section_title"):
        lines.append(f"**Section:** {note['section_title']}")
    if note.get("page_number"):
        lines.append(f"**Page:** {note['page_number']}")
    lines.append("")
    lines.append(note.get("summary_md") or "")
    if note.get("transcript_text"):
        lines.append("")
        lines.append("### Transcript")
        lines.append(note["transcript_text"])

    return Response(
        content="\n".join(lines).strip() + "\n",
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="stemsense-note-{note_id[:8]}.md"'
        },
    )


@router.delete("/study-notes/{note_id}", dependencies=[Depends(require_profile_access)])
def delete_study_note_endpoint(note_id: str) -> dict[str, Any]:
    """Delete a saved study note by ID."""
    if not delete_study_note(note_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Study note not found.")
    return {"deleted": True, "id": note_id}


@router.post("/doubts/audio", status_code=status.HTTP_201_CREATED)
async def create_audio_doubt_endpoint(
    class_id: str | None = Form(default=None),
    student_id: str | None = Form(default=None),
    student_name: str | None = Form(default=None),
    mode: str = Form(default="async"),
    doc_id: str | None = Form(default=None),
    page_number: str | None = Form(default=None),
    block_id: str | None = Form(default=None),
    region_label: str | None = Form(default=None),
    ai_attempt: str | None = Form(default=None),
    question_text: str | None = Form(default=None),
    lang: str = Form(default="en"),
    audio: UploadFile | None = File(default=None),
) -> dict[str, Any]:
    """Create a text and/or voice doubt with validated local audio storage."""
    norm_mode = (mode or "async").strip().lower()
    if norm_mode not in {"live", "async"}:
        raise HTTPException(status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422), detail="mode must be 'live' or 'async'.")

    clean_text = _safe_opt_str(question_text, 2000) or ""
    has_audio = audio is not None and bool((audio.filename or "").strip() or (audio.content_type or "").strip())
    if not clean_text and not has_audio:
        raise HTTPException(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            detail="Provide question_text or an audio recording.",
        )

    saved_filename: str | None = None
    if audio is not None and has_audio:
        saved_filename, saved_path = await _save_validated_audio(audio)
        if not clean_text:
            clean_text = await _transcribe_audio_safe(
                saved_path,
                lang=lang,
                fallback_text="[Voice doubt recorded]",
            )

    clean_class_id = _safe_opt_str(class_id, 128)
    doubt = create_doubt(
        class_id=clean_class_id,
        student_id=_safe_opt_str(student_id, 128),
        student_name=_safe_opt_str(student_name, 120) or "Student",
        question_text=clean_text,
        mode=norm_mode,
        doc_id=_safe_opt_str(doc_id, 128),
        page_number=_safe_opt_int(page_number),
        block_id=_safe_opt_str(block_id, 128),
        region_label=_safe_opt_str(region_label, 200),
        ai_attempt=_safe_opt_str(ai_attempt, 4000),
        question_audio_path=saved_filename,
        synced=1,
    )
    if doubt is None:
        if saved_filename:
            try:
                (_resolve_media_dir() / saved_filename).unlink(missing_ok=True)
            except OSError:
                pass
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return doubt


@router.post("/doubts/{doubt_id}/reply", dependencies=[Depends(require_teacher_access)])
async def reply_to_doubt_endpoint(
    doubt_id: str,
    reply_text: str | None = Form(default=None),
    lang: str = Form(default="en"),
    audio: UploadFile | None = File(default=None),
) -> dict[str, Any]:
    """Answer a doubt with text and/or a recorded teacher voice reply."""
    existing = get_doubt(doubt_id)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")

    clean_reply = _safe_opt_str(reply_text, 2000) or ""
    has_audio = audio is not None and bool((audio.filename or "").strip() or (audio.content_type or "").strip())
    if not clean_reply and not has_audio:
        raise HTTPException(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            detail="Provide reply_text or an audio reply recording.",
        )

    saved_filename: str | None = None
    if audio is not None and has_audio:
        saved_filename, saved_path = await _save_validated_audio(audio)
        if not clean_reply:
            clean_reply = await _transcribe_audio_safe(
                saved_path,
                lang=lang,
                fallback_text="[Teacher voice reply]",
            )

    updated = reply_to_doubt(
        doubt_id,
        reply_text=clean_reply or None,
        reply_audio_path=saved_filename,
    )
    if updated is None:
        if saved_filename:
            try:
                (_resolve_media_dir() / saved_filename).unlink(missing_ok=True)
            except OSError:
                pass
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    return updated


@router.get("/doubts/{doubt_id}/audio/{kind}")
def get_doubt_audio_endpoint(
    doubt_id: str,
    kind: str,
    request: Request,
    student_id: str | None = Query(default=None),
) -> FileResponse:
    """Serve stored question/reply audio to authorized teacher or matching student."""
    if kind not in {"question", "reply"}:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio not found.")
    doubt = get_doubt(doubt_id)
    if doubt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio not found.")
    if not _has_teacher_access(request):
        req_sid = (student_id or "").strip()
        owner_sid = str(doubt.get("student_id") or "").strip()
        if not req_sid or not owner_sid or not secrets.compare_digest(req_sid, owner_sid):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to access this doubt audio.",
            )
    filename = get_doubt_audio_filename(doubt_id, kind)
    if not filename:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio not found.")
    # Reject any path separators or traversal attempts outright.
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio not found.")
    media_root = _resolve_media_dir()
    candidate = (media_root / filename).resolve()
    if not candidate.is_relative_to(media_root) or not candidate.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio not found.")
    return FileResponse(path=candidate, filename=candidate.name)


@router.get("/students/{student_id}/doubts")
def list_student_doubts_endpoint(
    student_id: str,
    class_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
) -> dict[str, Any]:
    """List all live and async doubts submitted by a student."""
    cleaned_id = _sanitize_room_text(student_id)
    if not cleaned_id:
        raise HTTPException(status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422), detail="Invalid student_id.")
    return {
        "doubts": list_student_doubts(
            cleaned_id,
            class_id=class_id,
            status_filter=status_filter,
        )
    }


@router.get("/doubts", dependencies=[Depends(require_teacher_access)])
def list_all_doubts_endpoint(
    class_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    mode_filter: str | None = Query(default=None, alias="mode"),
) -> dict[str, Any]:
    """Teacher global doubt inbox across all classes."""
    return {
        "doubts": list_all_doubts(
            class_id=class_id,
            status_filter=status_filter,
            mode_filter=mode_filter,
        )
    }
