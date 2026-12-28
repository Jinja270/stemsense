"""Persistent LMS REST routes: edition, local profile, classes, enrollment, and roster."""

from __future__ import annotations

import csv
import io
import os
import secrets
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator

from api.app.config import get_settings
from api.app.rooms import (
    _sanitize_room_text,
    detect_local_lan_ip,
    is_lan_hosting_enabled,
)
from api.app.storage.classroom_db import (
    _UNSET,
    create_assignment,
    create_class,
    create_custom_quiz,
    create_doubt,
    delete_assignment,
    delete_class,
    delete_custom_quiz,
    get_class_by_code,
    get_class_gradebook,
    get_class_roster,
    get_custom_quiz,
    get_local_profile,
    grade_submission,
    init_classroom_db,
    join_class_by_code,
    list_class_assignments,
    list_class_attendance,
    list_class_doubts,
    list_class_quizzes,
    list_class_submissions,
    list_classes,
    list_student_work,
    resolve_live_doubt,
    submit_quiz_or_assignment,
    update_attendance_status,
    update_custom_quiz,
    upsert_local_profile,
)

router = APIRouter(prefix="/api/v1", tags=["lms"])

VALID_EDITIONS = {"both", "teacher", "student"}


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

    @field_validator("student_id", "student_name")
    @classmethod
    def _validate_required_text(cls, value: str) -> str:
        cleaned = _sanitize_room_text(value)
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned


@router.get("/edition")
def get_edition_endpoint() -> dict[str, Any]:
    """Return active STEMSense edition, LAN hosting state, and database readiness."""
    init_classroom_db()
    lan_enabled = is_lan_hosting_enabled()
    lan_ip = detect_local_lan_ip() if lan_enabled else None
    return {
        "edition": _resolve_edition(),
        "lan_enabled": lan_enabled,
        "lan_ip": lan_ip,
        "db_ready": True,
    }


@router.get("/profile")
def get_profile_endpoint() -> dict[str, Any]:
    """Return the persisted local profile singleton."""
    return get_local_profile()


@router.put("/profile")
def update_profile_endpoint(payload: ProfileUpdateRequest) -> dict[str, Any]:
    """Create or update the persisted local profile singleton."""
    return upsert_local_profile(
        role=payload.role,
        display_name=payload.display_name,
        client_uuid=payload.client_uuid,
        teacher_server_url=payload.teacher_server_url,
    )


@router.post("/classes", status_code=status.HTTP_201_CREATED)
def create_class_endpoint(payload: CreateClassRequest) -> dict[str, Any]:
    """Create a persistent classroom with an auto-generated 6-character join code."""
    return create_class(
        name=payload.name,
        subject=payload.subject,
        teacher_name=payload.teacher_name,
    )


@router.get("/classes")
def list_classes_endpoint() -> dict[str, Any]:
    """List all classes with enrolled, assignment, quiz, and open doubt counts."""
    return {"classes": list_classes()}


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
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found for that join code.",
        )
    return result


@router.get("/classes/{class_id}/roster")
def get_class_roster_endpoint(class_id: str) -> dict[str, Any]:
    """Return the enrolled student roster with attendance and submission counts."""
    roster = get_class_roster(class_id)
    if roster is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Class not found.",
        )
    return roster


@router.delete("/classes/{class_id}")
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


@router.post("/classes/{class_id}/quizzes", status_code=status.HTTP_201_CREATED)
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


@router.get("/classes/{class_id}/quizzes")
def list_class_quizzes_endpoint(class_id: str) -> dict[str, Any]:
    """List all custom quizzes belonging to a class."""
    quizzes = list_class_quizzes(class_id)
    if quizzes is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"quizzes": quizzes}


@router.get("/quizzes/{quiz_id}")
def get_quiz_endpoint(quiz_id: str) -> dict[str, Any]:
    """Retrieve a single custom quiz by ID."""
    quiz = get_custom_quiz(quiz_id)
    if quiz is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")
    return quiz


@router.put("/quizzes/{quiz_id}")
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


@router.delete("/quizzes/{quiz_id}")
def delete_quiz_endpoint(quiz_id: str) -> dict[str, Any]:
    """Delete a custom quiz by ID."""
    if not delete_custom_quiz(quiz_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Quiz not found.")
    return {"deleted": True, "id": quiz_id}


@router.post("/classes/{class_id}/assignments", status_code=status.HTTP_201_CREATED)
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


@router.get("/classes/{class_id}/assignments")
def list_class_assignments_endpoint(class_id: str) -> dict[str, Any]:
    """List all assignments for a class."""
    assignments = list_class_assignments(class_id)
    if assignments is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return {"assignments": assignments}


@router.delete("/assignments/{assignment_id}")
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


@router.get("/classes/{class_id}/submissions")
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


@router.patch("/submissions/{submission_id}/grade")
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


@router.get("/classes/{class_id}/gradebook")
def get_class_gradebook_endpoint(class_id: str) -> dict[str, Any]:
    """Return the full class gradebook matrix, student averages, and summary KPIs."""
    gb = get_class_gradebook(class_id)
    if gb is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return gb


@router.get("/classes/{class_id}/gradebook.csv")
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
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid student_id.")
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


@router.get("/classes/{class_id}/attendance")
def get_class_attendance_endpoint(
    class_id: str,
    session_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """Return attendance sessions, logs, and summary KPIs for a class."""
    data = list_class_attendance(class_id, session_id=session_id)
    if data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Class not found.")
    return data


@router.patch("/attendance/{attendance_id}")
def update_attendance_endpoint(attendance_id: str, payload: UpdateAttendanceRequest) -> dict[str, Any]:
    """Manually update an attendance log's status."""
    updated = update_attendance_status(attendance_id, payload.status)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance log not found.")
    return updated


@router.get("/classes/{class_id}/attendance.csv")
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


@router.get("/classes/{class_id}/doubts")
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


@router.patch("/doubts/{doubt_id}/resolve")
def resolve_doubt_endpoint(doubt_id: str, payload: ResolveDoubtRequest) -> dict[str, Any]:
    """Mark a doubt as answered with an optional teacher reply note."""
    updated = resolve_live_doubt(doubt_id, reply_text=payload.reply_text)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    return updated
