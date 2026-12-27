"""Persistent LMS REST routes: edition, local profile, classes, enrollment, and roster."""

from __future__ import annotations

import os
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from api.app.config import get_settings
from api.app.rooms import (
    _sanitize_room_text,
    detect_local_lan_ip,
    is_lan_hosting_enabled,
)
from api.app.storage.classroom_db import (
    create_class,
    delete_class,
    get_class_by_code,
    get_class_roster,
    get_local_profile,
    init_classroom_db,
    join_class_by_code,
    list_classes,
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
