"""Persistent LMS SQLite schema and helpers reusing api.app.storage.db."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import secrets
import sqlite3
import string
from typing import Any, Iterator
import uuid

from api.app.storage.db import _connect

CLASS_CODE_ALPHABET = string.ascii_uppercase + string.digits
CLASS_CODE_LENGTH = 6


@contextmanager
def _classroom_conn(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Open a WAL/FK-enabled SQLite connection, commit/rollback, and always close it."""
    conn = _connect(db_path)
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_classroom_db(db_path: Path | None = None) -> None:
    """Create all persistent LMS classroom tables and indexes idempotently."""
    with _classroom_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS classes (
                id TEXT PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                subject TEXT,
                teacher_name TEXT,
                active_room_code TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_classes_code ON classes(code);

            CREATE TABLE IF NOT EXISTS enrollments (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                joined_at TEXT NOT NULL,
                UNIQUE(class_id, student_id),
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_enrollments_class ON enrollments(class_id);

            CREATE TABLE IF NOT EXISTS attendance_logs (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                session_id TEXT,
                room_code TEXT,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                joined_at TEXT,
                left_at TEXT,
                duration_sec INTEGER DEFAULT 0,
                status TEXT,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_attendance_class_student
                ON attendance_logs(class_id, student_id);

            CREATE TABLE IF NOT EXISTS custom_quizzes (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                title TEXT NOT NULL,
                time_limit_sec INTEGER,
                questions_json TEXT NOT NULL,
                is_published INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_custom_quizzes_class ON custom_quizzes(class_id);

            CREATE TABLE IF NOT EXISTS assignments (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT,
                doc_id TEXT,
                quiz_id TEXT,
                due_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_assignments_class ON assignments(class_id);

            CREATE TABLE IF NOT EXISTS submissions (
                id TEXT PRIMARY KEY,
                class_id TEXT NOT NULL,
                quiz_id TEXT,
                assignment_id TEXT,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                answers_json TEXT,
                score REAL,
                max_score REAL,
                teacher_feedback TEXT,
                graded_at TEXT,
                submitted_at TEXT,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_submissions_class_student
                ON submissions(class_id, student_id);

            CREATE TABLE IF NOT EXISTS doubts (
                id TEXT PRIMARY KEY,
                class_id TEXT,
                student_id TEXT,
                student_name TEXT,
                mode TEXT CHECK (mode IN ('live', 'async')),
                doc_id TEXT,
                page_number INTEGER,
                block_id TEXT,
                region_label TEXT,
                ai_attempt TEXT,
                question_text TEXT,
                question_audio_path TEXT,
                status TEXT DEFAULT 'open' CHECK (status IN ('open', 'answered')),
                reply_text TEXT,
                reply_audio_path TEXT,
                synced INTEGER DEFAULT 1,
                created_at TEXT,
                replied_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_doubts_class_status ON doubts(class_id, status);

            CREATE TABLE IF NOT EXISTS study_notes (
                id TEXT PRIMARY KEY,
                class_id TEXT,
                session_id TEXT,
                doc_id TEXT,
                doc_title TEXT,
                page_number INTEGER,
                block_id TEXT,
                section_title TEXT,
                transcript_text TEXT,
                summary_md TEXT,
                key_points_json TEXT,
                created_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_study_notes_class_doc
                ON study_notes(class_id, doc_id);

            CREATE TABLE IF NOT EXISTS local_profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                role TEXT,
                display_name TEXT,
                client_uuid TEXT,
                teacher_server_url TEXT,
                updated_at TEXT
            );
            """
        )


def _generate_unique_class_code(conn: Any) -> str:
    for _ in range(100):
        code = "".join(secrets.choice(CLASS_CODE_ALPHABET) for _ in range(CLASS_CODE_LENGTH))
        row = conn.execute("SELECT 1 FROM classes WHERE code = ?", (code,)).fetchone()
        if row is None:
            return code
    raise RuntimeError("Unable to generate a unique 6-character class code.")


def _class_with_counts_row(conn: Any, row: Any) -> dict[str, Any]:
    class_id = row["id"]
    enrolled_count = conn.execute(
        "SELECT COUNT(*) FROM enrollments WHERE class_id = ?",
        (class_id,),
    ).fetchone()[0]
    assignments_count = conn.execute(
        "SELECT COUNT(*) FROM assignments WHERE class_id = ?",
        (class_id,),
    ).fetchone()[0]
    quizzes_count = conn.execute(
        "SELECT COUNT(*) FROM custom_quizzes WHERE class_id = ?",
        (class_id,),
    ).fetchone()[0]
    open_doubts_count = conn.execute(
        "SELECT COUNT(*) FROM doubts WHERE class_id = ? AND status = 'open'",
        (class_id,),
    ).fetchone()[0]
    return {
        "id": row["id"],
        "code": row["code"],
        "name": row["name"],
        "subject": row["subject"],
        "teacher_name": row["teacher_name"],
        "active_room_code": row["active_room_code"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "enrolled_count": int(enrolled_count),
        "assignments_count": int(assignments_count),
        "quizzes_count": int(quizzes_count),
        "open_doubts_count": int(open_doubts_count),
    }


def get_local_profile(db_path: Path | None = None) -> dict[str, Any]:
    """Return the persisted local profile singleton row (or defaults if unset)."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute(
            "SELECT role, display_name, client_uuid, teacher_server_url, updated_at "
            "FROM local_profile WHERE id = 1"
        ).fetchone()
    if row is None:
        return {
            "role": None,
            "display_name": None,
            "client_uuid": None,
            "teacher_server_url": "",
            "updated_at": None,
        }
    return {
        "role": row["role"],
        "display_name": row["display_name"],
        "client_uuid": row["client_uuid"],
        "teacher_server_url": row["teacher_server_url"] or "",
        "updated_at": row["updated_at"],
    }


def upsert_local_profile(
    *,
    role: str | None = None,
    display_name: str | None = None,
    client_uuid: str | None = None,
    teacher_server_url: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Save the local profile singleton row and return the updated record."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT role, display_name, client_uuid, teacher_server_url "
            "FROM local_profile WHERE id = 1"
        ).fetchone()
        next_role = role if role is not None else (existing["role"] if existing else None)
        next_name = (
            display_name
            if display_name is not None
            else (existing["display_name"] if existing else None)
        )
        next_uuid = (
            client_uuid
            if client_uuid is not None
            else (existing["client_uuid"] if existing else uuid.uuid4().hex)
        )
        next_url = (
            teacher_server_url
            if teacher_server_url is not None
            else (existing["teacher_server_url"] if existing else "")
        )
        conn.execute(
            """
            INSERT INTO local_profile (id, role, display_name, client_uuid, teacher_server_url, updated_at)
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                role = excluded.role,
                display_name = excluded.display_name,
                client_uuid = excluded.client_uuid,
                teacher_server_url = excluded.teacher_server_url,
                updated_at = excluded.updated_at
            """,
            (next_role, next_name, next_uuid, next_url, now),
        )
    return {
        "role": next_role,
        "display_name": next_name,
        "client_uuid": next_uuid,
        "teacher_server_url": next_url or "",
        "updated_at": now,
    }


def create_class(
    *,
    name: str,
    subject: str | None = None,
    teacher_name: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Create a persistent class with a unique 6-character uppercase alphanumeric code."""
    init_classroom_db(db_path)
    class_id = uuid.uuid4().hex
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        code = _generate_unique_class_code(conn)
        conn.execute(
            """
            INSERT INTO classes (id, code, name, subject, teacher_name, active_room_code, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (class_id, code, name, subject, teacher_name, now, now),
        )
        row = conn.execute("SELECT * FROM classes WHERE id = ?", (class_id,)).fetchone()
        return _class_with_counts_row(conn, row)


def list_classes(db_path: Path | None = None) -> list[dict[str, Any]]:
    """Return all classes ordered by creation time descending, with aggregate counts."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        rows = conn.execute("SELECT * FROM classes ORDER BY created_at DESC").fetchall()
        return [_class_with_counts_row(conn, row) for row in rows]


def get_class_by_id(class_id: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Lookup a class by primary key ID, returning None if not found."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM classes WHERE id = ?", (class_id,)).fetchone()
        if row is None:
            return None
        return _class_with_counts_row(conn, row)


def get_class_by_code(code: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Case-insensitive lookup of a class by its 6-character join code."""
    init_classroom_db(db_path)
    normalized = code.strip().upper()
    if not normalized:
        return None
    with _classroom_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM classes WHERE UPPER(code) = ?", (normalized,)).fetchone()
        if row is None:
            return None
        return _class_with_counts_row(conn, row)


def join_class_by_code(
    *,
    code: str,
    student_id: str,
    student_name: str,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Idempotently enroll a student into a class by join code. Returns None if class missing."""
    init_classroom_db(db_path)
    normalized = code.strip().upper()
    if not normalized:
        return None
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute(
            "SELECT * FROM classes WHERE UPPER(code) = ?", (normalized,)
        ).fetchone()
        if cls_row is None:
            return None
        class_id = cls_row["id"]
        existing = conn.execute(
            "SELECT * FROM enrollments WHERE class_id = ? AND student_id = ?",
            (class_id, student_id),
        ).fetchone()
        if existing is None:
            enrollment_id = uuid.uuid4().hex
            conn.execute(
                """
                INSERT INTO enrollments (id, class_id, student_id, student_name, joined_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (enrollment_id, class_id, student_id, student_name, now),
            )
        else:
            enrollment_id = existing["id"]
            conn.execute(
                "UPDATE enrollments SET student_name = ? WHERE id = ?",
                (student_name, enrollment_id),
            )
        enrollment_row = conn.execute(
            "SELECT * FROM enrollments WHERE id = ?", (enrollment_id,)
        ).fetchone()
        cls_data = _class_with_counts_row(conn, cls_row)
    return {
        "class": cls_data,
        "enrollment": {
            "id": enrollment_row["id"],
            "class_id": enrollment_row["class_id"],
            "student_id": enrollment_row["student_id"],
            "student_name": enrollment_row["student_name"],
            "joined_at": enrollment_row["joined_at"],
        },
        "active_room_code": cls_data["active_room_code"],
    }


def get_class_roster(
    class_id: str,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Return enrolled students with attendance and submission counts. None if class missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        rows = conn.execute(
            """
            SELECT
                e.student_id,
                e.student_name,
                e.joined_at,
                (SELECT COUNT(*) FROM attendance_logs a
                 WHERE a.class_id = e.class_id AND a.student_id = e.student_id) AS attendance_count,
                (SELECT COUNT(*) FROM submissions s
                 WHERE s.class_id = e.class_id AND s.student_id = e.student_id) AS submission_count
            FROM enrollments e
            WHERE e.class_id = ?
            ORDER BY e.joined_at ASC
            """,
            (class_id,),
        ).fetchall()
    return {
        "class_id": class_id,
        "students": [
            {
                "student_id": row["student_id"],
                "student_name": row["student_name"],
                "joined_at": row["joined_at"],
                "attendance_count": int(row["attendance_count"]),
                "submission_count": int(row["submission_count"]),
            }
            for row in rows
        ],
    }


def delete_class(class_id: str, db_path: Path | None = None) -> bool:
    """Delete a class and cascade dependent rows. Returns True if a row was deleted."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute("DELETE FROM classes WHERE id = ?", (class_id,))
        return cursor.rowcount > 0


def set_class_active_room(
    class_id: str | None,
    room_code: str | None,
    db_path: Path | None = None,
) -> bool:
    """Link or clear the active ephemeral live room code on a class row."""
    if not class_id:
        return False
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute(
            "UPDATE classes SET active_room_code = ?, updated_at = ? WHERE id = ?",
            (room_code, now, class_id),
        )
        return cursor.rowcount > 0
