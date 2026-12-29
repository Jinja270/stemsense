"""Persistent LMS SQLite schema and helpers reusing api.app.storage.db."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import secrets
import sqlite3
import string
import threading
from typing import Any, Iterator
import uuid

from api.app.storage.db import _connect, resolve_db_path

CLASS_CODE_ALPHABET = string.ascii_uppercase + string.digits
CLASS_CODE_LENGTH = 6
_UNSET: Any = object()
_INIT_LOCK = threading.Lock()
_INITIALIZED_DB_PATHS: dict[str, tuple[int, int, int]] = {}


def _db_file_signature(target: Path) -> tuple[int, int, int] | None:
    try:
        st = os.stat(target)
    except OSError:
        return None
    return (st.st_dev, st.st_ino, st.st_ctime_ns)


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
    target = resolve_db_path(db_path).resolve()
    key = str(target)
    sig = _db_file_signature(target)
    if sig is not None:
        with _INIT_LOCK:
            if _INITIALIZED_DB_PATHS.get(key) == sig:
                return

    with _INIT_LOCK:
        sig = _db_file_signature(target)
        if sig is not None and _INITIALIZED_DB_PATHS.get(key) == sig:
            return
        with _classroom_conn(target) as conn:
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
                email TEXT DEFAULT '',
                status TEXT DEFAULT 'joined',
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

            CREATE TABLE IF NOT EXISTS assignment_submissions (
                id TEXT PRIMARY KEY,
                assignment_id TEXT NOT NULL,
                class_id TEXT NOT NULL,
                student_id TEXT NOT NULL,
                student_name TEXT NOT NULL,
                text_content TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'submitted',
                score REAL,
                feedback TEXT DEFAULT '',
                submitted_at TEXT NOT NULL,
                graded_at TEXT,
                UNIQUE(assignment_id, student_id),
                FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_assignment_submissions_assignment
                ON assignment_submissions(assignment_id);
            """
        )
            # Safe additive migrations for pre-existing enrollments tables.
            enrollment_cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(enrollments)").fetchall()
            }
            if "email" not in enrollment_cols:
                conn.execute("ALTER TABLE enrollments ADD COLUMN email TEXT DEFAULT ''")
            if "status" not in enrollment_cols:
                conn.execute("ALTER TABLE enrollments ADD COLUMN status TEXT DEFAULT 'joined'")
        after_sig = _db_file_signature(target)
        if after_sig is not None:
            _INITIALIZED_DB_PATHS[key] = after_sig
        else:
            _INITIALIZED_DB_PATHS.pop(key, None)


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


_GENERIC_PLACEHOLDER_NAMES = {"", "student", "user", "guest"}


def list_student_enrolled_classes(
    student_id: str,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Return ONLY classes in which student_id is enrolled."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        rows = conn.execute(
            """
            SELECT c.*
            FROM classes c
            INNER JOIN enrollments e ON e.class_id = c.id
            WHERE e.student_id = ?
            ORDER BY c.name ASC
            """,
            (student_id,),
        ).fetchall()
        return [_class_with_counts_row(conn, row) for row in rows]


def clear_all_active_rooms(db_path: Path | None = None) -> int:
    """Clear stale active_room_code pointers left over from prior server processes."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute(
            "UPDATE classes SET active_room_code = NULL, updated_at = ? WHERE active_room_code IS NOT NULL",
            (now,),
        )
        return int(cursor.rowcount)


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
    email: str = "",
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Idempotently enroll a student into a class by join code, claiming invited rows."""
    init_classroom_db(db_path)
    normalized = code.strip().upper()
    if not normalized:
        return None
    clean_name = student_name.strip()
    clean_email = (email or "").strip().lower()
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
        if existing is not None:
            enrollment_id = existing["id"]
            next_email = clean_email or (existing["email"] or "")
            existing_name = existing["student_name"] or ""
            next_name = (
                clean_name
                if (clean_name and (_is_placeholder_roster_name(existing_name, next_email) or clean_name != existing_name))
                else existing_name or clean_name
            )
            conn.execute(
                "UPDATE enrollments SET student_name = ?, email = ?, status = 'joined' WHERE id = ?",
                (next_name, next_email, enrollment_id),
            )
        else:
            invited = None
            if clean_email:
                invited = conn.execute(
                    """
                    SELECT * FROM enrollments
                    WHERE class_id = ? AND status = 'invited' AND LOWER(TRIM(COALESCE(email, ''))) = ?
                    LIMIT 1
                    """,
                    (class_id, clean_email),
                ).fetchone()
            if invited is None and clean_name and clean_name.lower() not in _GENERIC_PLACEHOLDER_NAMES:
                matches = conn.execute(
                    """
                    SELECT * FROM enrollments
                    WHERE class_id = ? AND status = 'invited' AND LOWER(TRIM(student_name)) = ?
                    LIMIT 2
                    """,
                    (class_id, clean_name.lower()),
                ).fetchall()
                if len(matches) == 1:
                    invited = matches[0]
            if invited is not None:
                enrollment_id = invited["id"]
                next_email = clean_email or (invited["email"] or "")
                invited_name = invited["student_name"] or ""
                next_name = (
                    clean_name
                    if (clean_name and (_is_placeholder_roster_name(invited_name, next_email) or not invited_name))
                    else (clean_name or invited_name)
                )
                conn.execute(
                    """
                    UPDATE enrollments
                    SET student_id = ?, student_name = ?, email = ?, status = 'joined', joined_at = ?
                    WHERE id = ?
                    """,
                    (student_id, next_name, next_email, now, enrollment_id),
                )
            else:
                enrollment_id = uuid.uuid4().hex
                conn.execute(
                    """
                    INSERT INTO enrollments (id, class_id, student_id, student_name, email, status, joined_at)
                    VALUES (?, ?, ?, ?, ?, 'joined', ?)
                    """,
                    (enrollment_id, class_id, student_id, clean_name or _derive_name_from_email(clean_email), clean_email, now),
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
            "email": enrollment_row["email"] or "",
            "status": enrollment_row["status"] or "joined",
            "joined_at": enrollment_row["joined_at"],
        },
        "active_room_code": cls_data["active_room_code"],
    }


def _serialize_roster_row(row: sqlite3.Row) -> dict[str, Any]:
    keys = row.keys()
    return {
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "email": (row["email"] or "") if "email" in keys else "",
        "status": (row["status"] or "joined") if "status" in keys else "joined",
        "joined_at": row["joined_at"],
        "attendance_count": int(row["attendance_count"]) if "attendance_count" in keys else 0,
        "submission_count": int(row["submission_count"]) if "submission_count" in keys else 0,
    }


def get_class_roster(
    class_id: str,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Return enrolled & invited students with attendance and submission counts. None if class missing."""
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
                e.email,
                e.status,
                e.joined_at,
                (SELECT COUNT(*) FROM attendance_logs a
                 WHERE a.class_id = e.class_id AND a.student_id = e.student_id) AS attendance_count,
                (
                    (SELECT COUNT(*) FROM submissions s
                     WHERE s.class_id = e.class_id AND s.student_id = e.student_id)
                    + (SELECT COUNT(*) FROM assignment_submissions asub
                       WHERE asub.class_id = e.class_id AND asub.student_id = e.student_id)
                ) AS submission_count
            FROM enrollments e
            WHERE e.class_id = ?
            ORDER BY e.joined_at ASC
            """,
            (class_id,),
        ).fetchall()
    return {
        "class_id": class_id,
        "students": [_serialize_roster_row(row) for row in rows],
    }


def _derive_name_from_email(email: str) -> str:
    """Convert 'anandu.k@school.edu' -> 'Anandu K' for email-only roster invites."""
    local = (email or "").strip().split("@", 1)[0]
    if not local:
        return "Student"
    parts = [p for p in local.replace(".", " ").replace("_", " ").replace("-", " ").split() if p]
    if not parts:
        return local[:120]
    return " ".join(p.capitalize() for p in parts)[:120]


def _is_placeholder_roster_name(stored_name: str, email: str) -> bool:
    """Return True when stored_name is blank or still the auto-derived email prefix."""
    clean_stored = (stored_name or "").strip().lower()
    if not clean_stored:
        return True
    clean_email = (email or "").strip().lower()
    if not clean_email:
        return False
    local = clean_email.split("@", 1)[0]
    derived = _derive_name_from_email(clean_email).lower()
    return clean_stored in {clean_email, local, derived}


def _upsert_invited_roster_row(
    conn: sqlite3.Connection,
    *,
    class_id: str,
    full_name: str = "",
    email: str = "",
) -> tuple[dict[str, Any], bool]:
    """Insert or return an idempotent roster row inside an open transaction. Returns (row_dict, created)."""
    raw_name = (full_name or "").strip()
    clean_email = (email or "").strip().lower()
    if not raw_name and not clean_email:
        raise ValueError("Either full_name or email is required.")
    clean_name = raw_name or _derive_name_from_email(clean_email)

    existing = None
    if clean_email:
        existing = conn.execute(
            """
            SELECT * FROM enrollments
            WHERE class_id = ? AND LOWER(TRIM(COALESCE(email, ''))) = ?
            LIMIT 1
            """,
            (class_id, clean_email),
        ).fetchone()
    if existing is None and raw_name:
        existing = conn.execute(
            """
            SELECT * FROM enrollments
            WHERE class_id = ? AND LOWER(TRIM(student_name)) = ?
              AND (TRIM(COALESCE(email, '')) = '' OR LOWER(TRIM(COALESCE(email, ''))) = ?)
            LIMIT 1
            """,
            (class_id, raw_name.lower(), clean_email),
        ).fetchone()

    created = False
    if existing is not None:
        enrollment_id = existing["id"]
        existing_email = existing["email"] or ""
        existing_name = existing["student_name"] or ""
        next_email = existing_email or clean_email
        if raw_name and _is_placeholder_roster_name(existing_name, next_email):
            next_name = raw_name
        else:
            next_name = existing_name or clean_name
        if next_email != existing_email or next_name != existing_name:
            conn.execute(
                "UPDATE enrollments SET student_name = ?, email = ? WHERE id = ?",
                (next_name, next_email, enrollment_id),
            )
    else:
        created = True
        enrollment_id = uuid.uuid4().hex
        student_id = f"inv_{uuid.uuid4().hex[:12]}"
        now = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO enrollments (id, class_id, student_id, student_name, email, status, joined_at)
            VALUES (?, ?, ?, ?, ?, 'invited', ?)
            """,
            (enrollment_id, class_id, student_id, clean_name, clean_email, now),
        )

    row = conn.execute(
        """
        SELECT
            e.student_id,
            e.student_name,
            e.email,
            e.status,
            e.joined_at,
            (SELECT COUNT(*) FROM attendance_logs a
             WHERE a.class_id = e.class_id AND a.student_id = e.student_id) AS attendance_count,
            (
                (SELECT COUNT(*) FROM submissions s
                 WHERE s.class_id = e.class_id AND s.student_id = e.student_id)
                + (SELECT COUNT(*) FROM assignment_submissions asub
                   WHERE asub.class_id = e.class_id AND asub.student_id = e.student_id)
            ) AS submission_count
        FROM enrollments e
        WHERE e.id = ?
        """,
        (enrollment_id,),
    ).fetchone()
    return _serialize_roster_row(row), created


def add_roster_student(
    class_id: str,
    full_name: str = "",
    email: str = "",
    *,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Pre-enroll a student as 'invited' (name, email, or both; idempotent)."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        student, _ = _upsert_invited_roster_row(
            conn,
            class_id=class_id,
            full_name=full_name,
            email=email,
        )
        return student


def bulk_add_roster_students(
    class_id: str,
    entries: list[dict[str, Any]],
    *,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Bulk pre-enroll roster students idempotently. Returns None if class missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        added: list[dict[str, Any]] = []
        added_count = 0
        skipped_count = 0
        for entry in entries:
            raw_name = str(entry.get("full_name") or "").strip()
            raw_email = str(entry.get("email") or "").strip()
            if not raw_name and not raw_email:
                skipped_count += 1
                continue
            student, created = _upsert_invited_roster_row(
                conn,
                class_id=class_id,
                full_name=raw_name,
                email=raw_email,
            )
            if created:
                added_count += 1
                added.append(student)
            else:
                skipped_count += 1
        rows = conn.execute(
            """
            SELECT
                e.student_id,
                e.student_name,
                e.email,
                e.status,
                e.joined_at,
                (SELECT COUNT(*) FROM attendance_logs a
                 WHERE a.class_id = e.class_id AND a.student_id = e.student_id) AS attendance_count,
                (
                    (SELECT COUNT(*) FROM submissions s
                     WHERE s.class_id = e.class_id AND s.student_id = e.student_id)
                    + (SELECT COUNT(*) FROM assignment_submissions asub
                       WHERE asub.class_id = e.class_id AND asub.student_id = e.student_id)
                ) AS submission_count
            FROM enrollments e
            WHERE e.class_id = ?
            ORDER BY e.joined_at ASC
            """,
            (class_id,),
        ).fetchall()
    return {
        "class_id": class_id,
        "added": added,
        "added_count": added_count,
        "skipped_count": skipped_count,
        "students": [_serialize_roster_row(row) for row in rows],
    }


def remove_roster_student(
    class_id: str,
    student_id: str,
    *,
    db_path: Path | None = None,
) -> bool:
    """Remove a student enrollment row from a class. Returns True if deleted."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute(
            "DELETE FROM enrollments WHERE class_id = ? AND student_id = ?",
            (class_id, student_id),
        )
        return cursor.rowcount > 0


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


# ---------------------------------------------------------------------------
# Phase 2: Custom Quizzes, Assignments, Submissions, Gradebook & Student Work
# ---------------------------------------------------------------------------


def _safe_load_json(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return fallback


def _serialize_quiz_row(row: sqlite3.Row) -> dict[str, Any]:
    questions = _safe_load_json(row["questions_json"], [])
    if not isinstance(questions, list):
        questions = []
    return {
        "id": row["id"],
        "class_id": row["class_id"],
        "title": row["title"],
        "time_limit_sec": row["time_limit_sec"],
        "is_published": bool(row["is_published"]),
        "questions": questions,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _serialize_assignment_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "class_id": row["class_id"],
        "title": row["title"],
        "description": row["description"] or "",
        "doc_id": row["doc_id"],
        "quiz_id": row["quiz_id"],
        "due_at": row["due_at"],
        "created_at": row["created_at"],
    }


def _compute_quiz_breakdown(
    questions: list[dict[str, Any]],
    answers: list[int | None] | None,
) -> tuple[float, float, list[dict[str, Any]]]:
    score = 0.0
    max_score = 0.0
    breakdown: list[dict[str, Any]] = []
    ans_list = answers if isinstance(answers, list) else []

    for idx, q in enumerate(questions):
        raw_points = q.get("points", 1)
        try:
            points = float(raw_points)
        except (TypeError, ValueError):
            points = 1.0
        if points < 0:
            points = 0.0
        max_score += points

        chosen = ans_list[idx] if idx < len(ans_list) else None
        correct_index = q.get("correct_index")
        is_correct = (
            chosen is not None
            and correct_index is not None
            and isinstance(chosen, int)
            and not isinstance(chosen, bool)
            and chosen == correct_index
        )
        earned = points if is_correct else 0.0
        score += earned
        breakdown.append(
            {
                "question_id": q.get("id") or f"q{idx + 1}",
                "question": q.get("question", ""),
                "options": q.get("options", []),
                "chosen_index": chosen,
                "correct_index": correct_index,
                "is_correct": is_correct,
                "points": points,
                "earned": earned,
                "explanation": q.get("explanation", ""),
            }
        )
    return round(score, 4), round(max_score, 4), breakdown


def _serialize_submission_row(
    row: sqlite3.Row,
    quiz_questions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    answers = _safe_load_json(row["answers_json"], None)
    data: dict[str, Any] = {
        "id": row["id"],
        "class_id": row["class_id"],
        "quiz_id": row["quiz_id"],
        "assignment_id": row["assignment_id"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "answers": answers,
        "score": row["score"],
        "max_score": row["max_score"],
        "teacher_feedback": row["teacher_feedback"] or "",
        "graded_at": row["graded_at"],
        "submitted_at": row["submitted_at"],
    }
    if quiz_questions is not None:
        _, _, breakdown = _compute_quiz_breakdown(quiz_questions, answers)
        data["question_breakdown"] = breakdown
    return data


def create_custom_quiz(
    *,
    class_id: str,
    title: str,
    questions: list[dict[str, Any]],
    time_limit_sec: int | None = None,
    is_published: bool = False,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Create a persistent custom quiz for a class. Returns None if class is missing."""
    init_classroom_db(db_path)
    quiz_id = uuid.uuid4().hex
    now = _utc_now_iso()
    normalized_limit = None if (time_limit_sec is None or time_limit_sec == 0) else int(time_limit_sec)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        conn.execute(
            """
            INSERT INTO custom_quizzes
                (id, class_id, title, time_limit_sec, questions_json, is_published, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                quiz_id,
                class_id,
                title,
                normalized_limit,
                json.dumps(questions),
                1 if is_published else 0,
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM custom_quizzes WHERE id = ?", (quiz_id,)).fetchone()
        return _serialize_quiz_row(row)


def list_class_quizzes(
    class_id: str,
    db_path: Path | None = None,
) -> list[dict[str, Any]] | None:
    """List custom quizzes for a class newest first. Returns None if class is missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        rows = conn.execute(
            "SELECT * FROM custom_quizzes WHERE class_id = ? ORDER BY updated_at DESC, created_at DESC",
            (class_id,),
        ).fetchall()
        return [_serialize_quiz_row(r) for r in rows]


def get_custom_quiz(quiz_id: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Return a single custom quiz by ID, or None if not found."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM custom_quizzes WHERE id = ?", (quiz_id,)).fetchone()
        if row is None:
            return None
        return _serialize_quiz_row(row)


def update_custom_quiz(
    quiz_id: str,
    *,
    title: Any = _UNSET,
    questions: Any = _UNSET,
    time_limit_sec: Any = _UNSET,
    is_published: Any = _UNSET,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Update fields on an existing custom quiz. Returns None if quiz not found."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute("SELECT * FROM custom_quizzes WHERE id = ?", (quiz_id,)).fetchone()
        if existing is None:
            return None
        next_title = existing["title"] if title is _UNSET else title
        next_questions_json = (
            existing["questions_json"] if questions is _UNSET else json.dumps(questions)
        )
        if time_limit_sec is _UNSET:
            next_limit = existing["time_limit_sec"]
        else:
            next_limit = (
                None if (time_limit_sec is None or time_limit_sec == 0) else int(time_limit_sec)
            )
        next_published = (
            existing["is_published"] if is_published is _UNSET else (1 if is_published else 0)
        )
        conn.execute(
            """
            UPDATE custom_quizzes
            SET title = ?, time_limit_sec = ?, questions_json = ?, is_published = ?, updated_at = ?
            WHERE id = ?
            """,
            (next_title, next_limit, next_questions_json, next_published, now, quiz_id),
        )
        row = conn.execute("SELECT * FROM custom_quizzes WHERE id = ?", (quiz_id,)).fetchone()
        return _serialize_quiz_row(row)


def delete_custom_quiz(quiz_id: str, db_path: Path | None = None) -> bool:
    """Delete a custom quiz by ID."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute("DELETE FROM custom_quizzes WHERE id = ?", (quiz_id,))
        return cursor.rowcount > 0


def create_assignment(
    *,
    class_id: str,
    title: str,
    description: str | None = None,
    doc_id: str | None = None,
    quiz_id: str | None = None,
    due_at: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Create a persistent assignment for a class. Returns None if class is missing."""
    init_classroom_db(db_path)
    assignment_id = uuid.uuid4().hex
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        if quiz_id:
            q_row = conn.execute(
                "SELECT id FROM custom_quizzes WHERE id = ? AND class_id = ?",
                (quiz_id, class_id),
            ).fetchone()
            if q_row is None:
                raise LookupError("Referenced quiz not found in this class.")
        conn.execute(
            """
            INSERT INTO assignments (id, class_id, title, description, doc_id, quiz_id, due_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (assignment_id, class_id, title, description, doc_id, quiz_id, due_at, now),
        )
        row = conn.execute("SELECT * FROM assignments WHERE id = ?", (assignment_id,)).fetchone()
        return _serialize_assignment_row(row)


def list_class_assignments(
    class_id: str,
    db_path: Path | None = None,
) -> list[dict[str, Any]] | None:
    """List assignments for a class newest first. Returns None if class is missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        rows = conn.execute(
            "SELECT * FROM assignments WHERE class_id = ? ORDER BY created_at DESC",
            (class_id,),
        ).fetchall()
        return [_serialize_assignment_row(r) for r in rows]


def get_assignment(assignment_id: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Return a single assignment by ID, or None if not found."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM assignments WHERE id = ?", (assignment_id,)).fetchone()
        if row is None:
            return None
        return _serialize_assignment_row(row)


def delete_assignment(assignment_id: str, db_path: Path | None = None) -> bool:
    """Delete an assignment by ID."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute("DELETE FROM assignments WHERE id = ?", (assignment_id,))
        return cursor.rowcount > 0


def submit_quiz_or_assignment(
    *,
    class_id: str,
    student_id: str,
    student_name: str,
    quiz_id: str | None = None,
    assignment_id: str | None = None,
    answers: list[int | None] | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Record a student submission and auto-grade if linked to a custom quiz.

    Returns None if the class does not exist.
    Raises LookupError if quiz_id or assignment_id does not belong to the class.
    """
    init_classroom_db(db_path)
    submission_id = uuid.uuid4().hex
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None

        resolved_quiz_id = quiz_id
        if assignment_id:
            a_row = conn.execute(
                "SELECT id, quiz_id FROM assignments WHERE id = ? AND class_id = ?",
                (assignment_id, class_id),
            ).fetchone()
            if a_row is None:
                raise LookupError("Assignment not found in this class.")
            if not resolved_quiz_id and a_row["quiz_id"]:
                resolved_quiz_id = a_row["quiz_id"]

        quiz_questions: list[dict[str, Any]] | None = None
        score: float | None = None
        max_score: float | None = None
        graded_at: str | None = None

        if resolved_quiz_id:
            q_row = conn.execute(
                "SELECT questions_json FROM custom_quizzes WHERE id = ? AND class_id = ?",
                (resolved_quiz_id, class_id),
            ).fetchone()
            if q_row is None:
                raise LookupError("Quiz not found in this class.")
            loaded = _safe_load_json(q_row["questions_json"], [])
            quiz_questions = loaded if isinstance(loaded, list) else []
            score, max_score, _ = _compute_quiz_breakdown(quiz_questions, answers)
            graded_at = now

        answers_serialized = json.dumps(answers) if answers is not None else None
        # Prevent rapid identical double-submit duplicates within 5 seconds.
        recent_dup = conn.execute(
            """
            SELECT * FROM submissions
            WHERE class_id = ?
              AND student_id = ?
              AND quiz_id IS ?
              AND assignment_id IS ?
              AND answers_json IS ?
            ORDER BY submitted_at DESC
            LIMIT 1
            """,
            (class_id, student_id, resolved_quiz_id, assignment_id, answers_serialized),
        ).fetchone()
        if recent_dup is not None and recent_dup["submitted_at"]:
            try:
                prev_dt = datetime.fromisoformat(str(recent_dup["submitted_at"]).replace("Z", "+00:00"))
                if prev_dt.tzinfo is None:
                    prev_dt = prev_dt.replace(tzinfo=timezone.utc)
                now_dt = datetime.fromisoformat(now.replace("Z", "+00:00"))
                if (now_dt - prev_dt).total_seconds() < 5.0:
                    return _serialize_submission_row(recent_dup, quiz_questions=quiz_questions)
            except ValueError:
                pass

        conn.execute(
            """
            INSERT INTO submissions (
                id, class_id, quiz_id, assignment_id, student_id, student_name,
                answers_json, score, max_score, teacher_feedback, graded_at, submitted_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
            """,
            (
                submission_id,
                class_id,
                resolved_quiz_id,
                assignment_id,
                student_id,
                student_name,
                answers_serialized,
                score,
                max_score,
                graded_at,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM submissions WHERE id = ?", (submission_id,)).fetchone()
        return _serialize_submission_row(row, quiz_questions=quiz_questions)


def list_class_submissions(
    class_id: str,
    *,
    quiz_id: str | None = None,
    assignment_id: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, Any]] | None:
    """List submissions for a class, optionally filtered by quiz_id or assignment_id."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None

        clauses = ["class_id = ?"]
        params: list[Any] = [class_id]
        if quiz_id:
            clauses.append("quiz_id = ?")
            params.append(quiz_id)
        if assignment_id:
            clauses.append("assignment_id = ?")
            params.append(assignment_id)

        rows = conn.execute(
            f"SELECT * FROM submissions WHERE {' AND '.join(clauses)} ORDER BY submitted_at DESC",
            tuple(params),
        ).fetchall()

        quiz_map: dict[str, list[dict[str, Any]]] = {}
        for qr in conn.execute(
            "SELECT id, questions_json FROM custom_quizzes WHERE class_id = ?",
            (class_id,),
        ).fetchall():
            loaded = _safe_load_json(qr["questions_json"], [])
            if isinstance(loaded, list):
                quiz_map[qr["id"]] = loaded

        return [
            _serialize_submission_row(
                row,
                quiz_questions=quiz_map.get(row["quiz_id"]) if row["quiz_id"] else None,
            )
            for row in rows
        ]


def grade_submission(
    submission_id: str,
    *,
    score: float,
    max_score: float,
    teacher_feedback: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Manually grade or override a submission's score and feedback."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM submissions WHERE id = ?",
            (submission_id,),
        ).fetchone()
        if existing is None:
            return None
        next_feedback = (
            existing["teacher_feedback"] or ""
            if teacher_feedback is None
            else teacher_feedback
        )
        conn.execute(
            """
            UPDATE submissions
            SET score = ?, max_score = ?, teacher_feedback = ?, graded_at = ?
            WHERE id = ?
            """,
            (float(score), float(max_score), next_feedback, now, submission_id),
        )
        row = conn.execute("SELECT * FROM submissions WHERE id = ?", (submission_id,)).fetchone()
        quiz_questions: list[dict[str, Any]] | None = None
        if row["quiz_id"]:
            q_row = conn.execute(
                "SELECT questions_json FROM custom_quizzes WHERE id = ?",
                (row["quiz_id"],),
            ).fetchone()
            if q_row is not None:
                loaded = _safe_load_json(q_row["questions_json"], [])
                quiz_questions = loaded if isinstance(loaded, list) else None
        return _serialize_submission_row(row, quiz_questions=quiz_questions)


def get_class_gradebook(
    class_id: str,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Build the class gradebook matrix, student averages, and summary KPIs."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT * FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None

        enrollment_rows = conn.execute(
            """
            SELECT
                e.student_id,
                e.student_name,
                e.email,
                e.status,
                e.joined_at,
                (SELECT COUNT(*) FROM attendance_logs a
                 WHERE a.class_id = e.class_id AND a.student_id = e.student_id) AS attendance_count
            FROM enrollments e
            WHERE e.class_id = ?
            ORDER BY e.student_name ASC
            """,
            (class_id,),
        ).fetchall()
        students_by_id: dict[str, dict[str, Any]] = {
            r["student_id"]: {
                "student_id": r["student_id"],
                "student_name": r["student_name"],
                "email": r["email"] or "",
                "status": r["status"] or "joined",
                "joined_at": r["joined_at"],
                "attendance_count": int(r["attendance_count"]),
            }
            for r in enrollment_rows
        }

        quiz_rows = conn.execute(
            "SELECT * FROM custom_quizzes WHERE class_id = ? ORDER BY created_at ASC",
            (class_id,),
        ).fetchall()
        assignment_rows = conn.execute(
            "SELECT * FROM assignments WHERE class_id = ? ORDER BY created_at ASC",
            (class_id,),
        ).fetchall()
        sub_rows = conn.execute(
            "SELECT * FROM submissions WHERE class_id = ? ORDER BY submitted_at DESC",
            (class_id,),
        ).fetchall()
        text_sub_rows = conn.execute(
            "SELECT * FROM assignment_submissions WHERE class_id = ? ORDER BY submitted_at DESC",
            (class_id,),
        ).fetchall()

        quiz_questions_map: dict[str, list[dict[str, Any]]] = {}
        items: list[dict[str, Any]] = []
        for qr in quiz_rows:
            loaded = _safe_load_json(qr["questions_json"], [])
            q_list = loaded if isinstance(loaded, list) else []
            quiz_questions_map[qr["id"]] = q_list
            total_pts = sum(float(q.get("points", 1) or 1) for q in q_list)
            items.append(
                {
                    "key": f"quiz:{qr['id']}",
                    "kind": "quiz",
                    "id": qr["id"],
                    "title": qr["title"],
                    "max_score": round(total_pts, 4),
                    "is_published": bool(qr["is_published"]),
                }
            )
        for ar in assignment_rows:
            items.append(
                {
                    "key": f"assignment:{ar['id']}",
                    "kind": "assignment",
                    "id": ar["id"],
                    "title": ar["title"],
                    "quiz_id": ar["quiz_id"],
                    "due_at": ar["due_at"],
                }
            )

        submissions: list[dict[str, Any]] = []
        matrix: dict[str, dict[str, dict[str, Any]]] = {}
        for sr in sub_rows:
            sid = sr["student_id"]
            if sid not in students_by_id:
                students_by_id[sid] = {
                    "student_id": sid,
                    "student_name": sr["student_name"],
                    "email": "",
                    "status": "joined",
                    "joined_at": None,
                    "attendance_count": 0,
                }
            serialized = _serialize_submission_row(
                sr,
                quiz_questions=quiz_questions_map.get(sr["quiz_id"]) if sr["quiz_id"] else None,
            )
            serialized["submission_kind"] = "quiz"
            submissions.append(serialized)
            student_bucket = matrix.setdefault(sid, {})
            if sr["assignment_id"]:
                student_bucket.setdefault(f"assignment:{sr['assignment_id']}", serialized)
            if sr["quiz_id"]:
                student_bucket.setdefault(f"quiz:{sr['quiz_id']}", serialized)

        for tsr in text_sub_rows:
            sid = tsr["student_id"]
            if sid not in students_by_id:
                students_by_id[sid] = {
                    "student_id": sid,
                    "student_name": tsr["student_name"],
                    "email": "",
                    "status": "joined",
                    "joined_at": None,
                    "attendance_count": 0,
                }
            is_graded = tsr["status"] == "graded" and tsr["score"] is not None
            serialized_text: dict[str, Any] = {
                "id": tsr["id"],
                "class_id": tsr["class_id"],
                "quiz_id": None,
                "assignment_id": tsr["assignment_id"],
                "student_id": sid,
                "student_name": tsr["student_name"],
                "answers": None,
                "text_content": tsr["text_content"],
                "status": tsr["status"],
                "score": tsr["score"] if is_graded else None,
                "max_score": 100.0 if is_graded else None,
                "teacher_feedback": tsr["feedback"] or "",
                "feedback": tsr["feedback"] or "",
                "graded_at": tsr["graded_at"],
                "submitted_at": tsr["submitted_at"],
                "submission_kind": "assignment_text",
            }
            submissions.append(serialized_text)
            student_bucket = matrix.setdefault(sid, {})
            student_bucket.setdefault(f"assignment:{tsr['assignment_id']}", serialized_text)

        student_averages: dict[str, float | None] = {}
        pcts_all: list[float] = []
        for sid in students_by_id:
            bucket = matrix.get(sid, {})
            # Deduplicate by submission id in case an assignment references a quiz.
            seen_ids: set[str] = set()
            earned_total = 0.0
            max_total = 0.0
            for sub in bucket.values():
                if sub["id"] in seen_ids:
                    continue
                seen_ids.add(sub["id"])
                if sub["score"] is not None and sub["max_score"] is not None and sub["max_score"] > 0:
                    earned_total += float(sub["score"])
                    max_total += float(sub["max_score"])
            if max_total > 0:
                avg = round((earned_total / max_total) * 100.0, 1)
                student_averages[sid] = avg
                pcts_all.append(avg)
            else:
                student_averages[sid] = None

        graded_count = sum(1 for s in submissions if s["score"] is not None and s["max_score"] is not None)
        class_avg = round(sum(pcts_all) / len(pcts_all), 1) if pcts_all else None

        return {
            "class_id": cls_row["id"],
            "class_name": cls_row["name"],
            "class_code": cls_row["code"],
            "students": list(students_by_id.values()),
            "items": items,
            "submissions": submissions,
            "matrix": matrix,
            "student_averages": student_averages,
            "summary": {
                "enrolled_count": len(enrollment_rows),
                "submission_count": len(submissions),
                "graded_count": graded_count,
                "class_average_pct": class_avg,
            },
        }


def list_student_work(
    student_id: str,
    *,
    class_id: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Return published quizzes & assignments for a student's enrolled classes with latest submission."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        if class_id:
            cls_rows = conn.execute(
                """
                SELECT c.id, c.name, c.code
                FROM classes c
                LEFT JOIN enrollments e ON e.class_id = c.id AND e.student_id = ?
                WHERE c.id = ?
                """,
                (student_id, class_id),
            ).fetchall()
        else:
            cls_rows = conn.execute(
                """
                SELECT c.id, c.name, c.code
                FROM classes c
                INNER JOIN enrollments e ON e.class_id = c.id
                WHERE e.student_id = ?
                ORDER BY c.name ASC
                """,
                (student_id,),
            ).fetchall()

        work_items: list[dict[str, Any]] = []
        for cls in cls_rows:
            cid = cls["id"]
            sub_rows = conn.execute(
                "SELECT * FROM submissions WHERE class_id = ? AND student_id = ? ORDER BY submitted_at DESC",
                (cid, student_id),
            ).fetchall()
            latest_by_quiz: dict[str, sqlite3.Row] = {}
            latest_by_assignment: dict[str, sqlite3.Row] = {}
            for sr in sub_rows:
                if sr["quiz_id"] and sr["quiz_id"] not in latest_by_quiz:
                    latest_by_quiz[sr["quiz_id"]] = sr
                if sr["assignment_id"] and sr["assignment_id"] not in latest_by_assignment:
                    latest_by_assignment[sr["assignment_id"]] = sr

            quiz_map: dict[str, dict[str, Any]] = {}
            emitted_quiz_items: dict[str, dict[str, Any]] = {}
            for qr in conn.execute(
                "SELECT * FROM custom_quizzes WHERE class_id = ? ORDER BY updated_at DESC",
                (cid,),
            ).fetchall():
                q_obj = _serialize_quiz_row(qr)
                quiz_map[qr["id"]] = q_obj
                if not q_obj["is_published"]:
                    continue
                latest = latest_by_quiz.get(qr["id"])
                quiz_item = {
                    "kind": "quiz",
                    "id": qr["id"],
                    "class_id": cid,
                    "class_name": cls["name"],
                    "class_code": cls["code"],
                    "title": q_obj["title"],
                    "description": "",
                    "time_limit_sec": q_obj["time_limit_sec"],
                    "questions": q_obj["questions"],
                    "due_at": None,
                    "doc_id": None,
                    "quiz_id": qr["id"],
                    "latest_submission": (
                        _serialize_submission_row(latest, quiz_questions=q_obj["questions"])
                        if latest is not None
                        else None
                    ),
                }
                work_items.append(quiz_item)
                emitted_quiz_items[qr["id"]] = quiz_item

            text_sub_rows = conn.execute(
                "SELECT * FROM assignment_submissions WHERE class_id = ? AND student_id = ?",
                (cid, student_id),
            ).fetchall()
            text_sub_by_assignment: dict[str, dict[str, Any]] = {
                ts["assignment_id"]: {
                    "id": ts["id"],
                    "text_content": ts["text_content"],
                    "status": ts["status"],
                    "score": ts["score"],
                    "feedback": ts["feedback"] or "",
                    "submitted_at": ts["submitted_at"],
                    "graded_at": ts["graded_at"],
                }
                for ts in text_sub_rows
            }

            for ar in conn.execute(
                "SELECT * FROM assignments WHERE class_id = ? ORDER BY created_at DESC",
                (cid,),
            ).fetchall():
                a_obj = _serialize_assignment_row(ar)
                linked_quiz_id = a_obj["quiz_id"]
                linked_quiz = quiz_map.get(linked_quiz_id) if linked_quiz_id else None
                if linked_quiz_id and linked_quiz_id in emitted_quiz_items:
                    quiz_item = emitted_quiz_items[linked_quiz_id]
                    if a_obj["due_at"] and not quiz_item.get("due_at"):
                        quiz_item["due_at"] = a_obj["due_at"]
                    if a_obj["description"] and not quiz_item.get("description"):
                        quiz_item["description"] = a_obj["description"]
                    if a_obj["doc_id"] and not quiz_item.get("doc_id"):
                        quiz_item["doc_id"] = a_obj["doc_id"]
                    if quiz_item.get("latest_submission") is None:
                        asg_sub = latest_by_assignment.get(ar["id"])
                        if asg_sub is not None:
                            quiz_item["latest_submission"] = _serialize_submission_row(
                                asg_sub,
                                quiz_questions=linked_quiz["questions"] if linked_quiz else None,
                            )
                    continue
                latest = latest_by_assignment.get(ar["id"]) or (
                    latest_by_quiz.get(linked_quiz_id) if linked_quiz_id else None
                )
                work_items.append(
                    {
                        "kind": "assignment",
                        "id": ar["id"],
                        "class_id": cid,
                        "class_name": cls["name"],
                        "class_code": cls["code"],
                        "title": a_obj["title"],
                        "description": a_obj["description"],
                        "time_limit_sec": linked_quiz["time_limit_sec"] if linked_quiz else None,
                        "questions": linked_quiz["questions"] if linked_quiz else None,
                        "due_at": a_obj["due_at"],
                        "doc_id": a_obj["doc_id"],
                        "quiz_id": linked_quiz_id,
                        "submission": text_sub_by_assignment.get(ar["id"]),
                        "latest_submission": (
                            _serialize_submission_row(
                                latest,
                                quiz_questions=linked_quiz["questions"] if linked_quiz else None,
                            )
                            if latest is not None
                            else None
                        ),
                    }
                )

        return {"student_id": student_id, "items": work_items}


# ---------------------------------------------------------------------------
# Text-Based Assignment Submissions
# ---------------------------------------------------------------------------


def _serialize_assignment_submission_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "assignment_id": row["assignment_id"],
        "class_id": row["class_id"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "text_content": row["text_content"],
        "status": row["status"],
        "score": row["score"],
        "feedback": row["feedback"] or "",
        "submitted_at": row["submitted_at"],
        "graded_at": row["graded_at"],
    }


def submit_assignment_text(
    *,
    assignment_id: str,
    student_id: str,
    text_content: str,
    student_name: str = "",
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Create or update a student's text submission for an assignment. None if assignment missing."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        a_row = conn.execute(
            "SELECT id, class_id FROM assignments WHERE id = ?",
            (assignment_id,),
        ).fetchone()
        if a_row is None:
            return None
        existing_sub = conn.execute(
            "SELECT id, status FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?",
            (assignment_id, student_id),
        ).fetchone()
        if existing_sub is not None and existing_sub["status"] == "graded":
            raise PermissionError("This assignment has already been graded and cannot be overwritten.")

        class_id = a_row["class_id"]
        resolved_name = (student_name or "").strip()
        if not resolved_name:
            enr = conn.execute(
                "SELECT student_name FROM enrollments WHERE class_id = ? AND student_id = ?",
                (class_id, student_id),
            ).fetchone()
            resolved_name = (enr["student_name"] if enr is not None else "") or "Student"
        sub_id = uuid.uuid4().hex
        conn.execute(
            """
            INSERT INTO assignment_submissions (
                id, assignment_id, class_id, student_id, student_name,
                text_content, status, score, feedback, submitted_at, graded_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 'submitted', NULL, '', ?, NULL)
            ON CONFLICT(assignment_id, student_id) DO UPDATE SET
                student_name = excluded.student_name,
                text_content = excluded.text_content,
                status = 'submitted',
                score = NULL,
                feedback = '',
                submitted_at = excluded.submitted_at,
                graded_at = NULL
            """,
            (sub_id, assignment_id, class_id, student_id, resolved_name, text_content, now),
        )
        row = conn.execute(
            "SELECT * FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?",
            (assignment_id, student_id),
        ).fetchone()
        return _serialize_assignment_submission_row(row)


def list_assignment_submissions(
    assignment_id: str,
    db_path: Path | None = None,
) -> list[dict[str, Any]] | None:
    """List text submissions for an assignment newest first. None if assignment missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        a_row = conn.execute(
            "SELECT id FROM assignments WHERE id = ?",
            (assignment_id,),
        ).fetchone()
        if a_row is None:
            return None
        rows = conn.execute(
            "SELECT * FROM assignment_submissions WHERE assignment_id = ? ORDER BY submitted_at DESC",
            (assignment_id,),
        ).fetchall()
        return [_serialize_assignment_submission_row(r) for r in rows]


def grade_assignment_submission(
    assignment_id: str,
    submission_id: str,
    *,
    score: float,
    feedback: str = "",
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Grade a text assignment submission and mark its status as 'graded'."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT id FROM assignment_submissions WHERE id = ? AND assignment_id = ?",
            (submission_id, assignment_id),
        ).fetchone()
        if existing is None:
            return None
        conn.execute(
            """
            UPDATE assignment_submissions
            SET score = ?, feedback = ?, status = 'graded', graded_at = ?
            WHERE id = ? AND assignment_id = ?
            """,
            (float(score), feedback or "", now, submission_id, assignment_id),
        )
        row = conn.execute(
            "SELECT * FROM assignment_submissions WHERE id = ?",
            (submission_id,),
        ).fetchone()
        return _serialize_assignment_submission_row(row)


# ---------------------------------------------------------------------------
# Phase 3: Attendance Logs & Live/Async Doubts
# ---------------------------------------------------------------------------

VALID_ATTENDANCE_STATUSES = {"present", "late", "excused", "absent"}
VALID_DOUBT_MODES = {"live", "async"}
VALID_DOUBT_STATUSES = {"open", "answered"}


def _serialize_attendance_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "class_id": row["class_id"],
        "session_id": row["session_id"],
        "room_code": row["room_code"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "joined_at": row["joined_at"],
        "left_at": row["left_at"],
        "duration_sec": int(row["duration_sec"] or 0),
        "status": row["status"] or "present",
    }


def _serialize_doubt_row(row: sqlite3.Row) -> dict[str, Any]:
    doubt_id = row["id"]
    keys = row.keys()
    q_audio = row["question_audio_path"] if "question_audio_path" in keys else None
    r_audio = row["reply_audio_path"] if "reply_audio_path" in keys else None
    synced_val = row["synced"] if "synced" in keys else 1
    data: dict[str, Any] = {
        "id": doubt_id,
        "class_id": row["class_id"],
        "student_id": row["student_id"],
        "student_name": row["student_name"],
        "mode": row["mode"],
        "doc_id": row["doc_id"],
        "page_number": row["page_number"],
        "block_id": row["block_id"],
        "region_label": row["region_label"],
        "ai_attempt": row["ai_attempt"],
        "question_text": row["question_text"],
        "question_audio_url": f"/api/v1/doubts/{doubt_id}/audio/question" if q_audio else None,
        "status": row["status"],
        "reply_text": row["reply_text"],
        "reply_audio_url": f"/api/v1/doubts/{doubt_id}/audio/reply" if r_audio else None,
        "synced": bool(synced_val),
        "created_at": row["created_at"],
        "replied_at": row["replied_at"],
    }
    if "class_name" in keys and row["class_name"] is not None:
        data["class_name"] = row["class_name"]
    return data


def record_attendance_join(
    *,
    class_id: str,
    session_id: str,
    room_code: str,
    student_id: str,
    student_name: str,
    db_path: Path | None = None,
) -> str | None:
    """Insert a live attendance join row and return attendance_id (None if class missing)."""
    init_classroom_db(db_path)
    attendance_id = uuid.uuid4().hex
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        conn.execute(
            """
            INSERT INTO attendance_logs (
                id, class_id, session_id, room_code, student_id, student_name,
                joined_at, left_at, duration_sec, status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 'present')
            """,
            (attendance_id, class_id, session_id, room_code, student_id, student_name, now),
        )
    return attendance_id


def record_attendance_leave(
    attendance_id: str | None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Set left_at and compute non-negative duration_sec from joined_at."""
    if not attendance_id:
        return None
    init_classroom_db(db_path)
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM attendance_logs WHERE id = ?",
            (attendance_id,),
        ).fetchone()
        if existing is None:
            return None
        duration_sec = 0
        joined_raw = existing["joined_at"]
        if isinstance(joined_raw, str) and joined_raw:
            try:
                joined_dt = datetime.fromisoformat(joined_raw.replace("Z", "+00:00"))
                if joined_dt.tzinfo is None:
                    joined_dt = joined_dt.replace(tzinfo=timezone.utc)
                duration_sec = max(0, int((now_dt - joined_dt).total_seconds()))
            except ValueError:
                duration_sec = 0
        conn.execute(
            "UPDATE attendance_logs SET left_at = ?, duration_sec = ? WHERE id = ?",
            (now_iso, duration_sec, attendance_id),
        )
        row = conn.execute(
            "SELECT * FROM attendance_logs WHERE id = ?",
            (attendance_id,),
        ).fetchone()
        return _serialize_attendance_row(row)


def update_attendance_status(
    attendance_id: str,
    status_value: str,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Update an attendance row's status (present/late/excused/absent)."""
    if status_value not in VALID_ATTENDANCE_STATUSES:
        raise ValueError(f"Invalid attendance status: {status_value}")
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        existing = conn.execute(
            "SELECT id FROM attendance_logs WHERE id = ?",
            (attendance_id,),
        ).fetchone()
        if existing is None:
            return None
        conn.execute(
            "UPDATE attendance_logs SET status = ? WHERE id = ?",
            (status_value, attendance_id),
        )
        row = conn.execute(
            "SELECT * FROM attendance_logs WHERE id = ?",
            (attendance_id,),
        ).fetchone()
        return _serialize_attendance_row(row)


def list_class_attendance(
    class_id: str,
    *,
    session_id: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Return sessions, attendance logs, and summary KPIs for a class."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None

        all_rows = conn.execute(
            "SELECT * FROM attendance_logs WHERE class_id = ? ORDER BY joined_at DESC",
            (class_id,),
        ).fetchall()

        sessions_map: dict[str, dict[str, Any]] = {}
        for r in all_rows:
            sess = r["session_id"] or r["room_code"] or "unknown"
            bucket = sessions_map.get(sess)
            if bucket is None:
                bucket = {
                    "session_id": sess,
                    "room_code": r["room_code"],
                    "started_at": r["joined_at"],
                    "student_ids": set(),
                }
                sessions_map[sess] = bucket
            else:
                if r["joined_at"] and (not bucket["started_at"] or r["joined_at"] < bucket["started_at"]):
                    bucket["started_at"] = r["joined_at"]
            bucket["student_ids"].add(r["student_id"])

        sessions = [
            {
                "session_id": s["session_id"],
                "room_code": s["room_code"],
                "started_at": s["started_at"],
                "student_count": len(s["student_ids"]),
            }
            for s in sorted(
                sessions_map.values(),
                key=lambda item: item["started_at"] or "",
                reverse=True,
            )
        ]

        filtered_rows = (
            [r for r in all_rows if r["session_id"] == session_id]
            if session_id
            else all_rows
        )
        logs = [_serialize_attendance_row(r) for r in filtered_rows]
        unique_students = len({log["student_id"] for log in logs})
        avg_duration_sec = (
            round(sum(log["duration_sec"] for log in logs) / len(logs))
            if logs
            else 0
        )

        return {
            "class_id": class_id,
            "sessions": sessions,
            "logs": logs,
            "summary": {
                "total_sessions": len(sessions),
                "unique_students": unique_students,
                "avg_duration_sec": int(avg_duration_sec),
            },
        }


def create_doubt(
    *,
    class_id: str | None,
    student_id: str | None,
    student_name: str | None,
    question_text: str,
    mode: str = "live",
    doc_id: str | None = None,
    page_number: int | None = None,
    block_id: str | None = None,
    region_label: str | None = None,
    ai_attempt: str | None = None,
    question_audio_path: str | None = None,
    synced: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Create a persistent doubt row. If class_id is provided and missing, returns None."""
    if mode not in VALID_DOUBT_MODES:
        raise ValueError(f"Invalid doubt mode: {mode}")
    init_classroom_db(db_path)
    doubt_id = uuid.uuid4().hex
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        if class_id is not None:
            cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
            if cls_row is None:
                return None
        conn.execute(
            """
            INSERT INTO doubts (
                id, class_id, student_id, student_name, mode, doc_id, page_number,
                block_id, region_label, ai_attempt, question_text, question_audio_path,
                status, reply_text, reply_audio_path, synced, created_at, replied_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?, NULL)
            """,
            (
                doubt_id,
                class_id,
                student_id,
                student_name,
                mode,
                doc_id,
                page_number,
                block_id,
                region_label,
                ai_attempt,
                question_text,
                question_audio_path,
                1 if synced else 0,
                now,
            ),
        )
        row = conn.execute(
            """
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            WHERE d.id = ?
            """,
            (doubt_id,),
        ).fetchone()
        return _serialize_doubt_row(row)


def list_class_doubts(
    class_id: str,
    *,
    status_filter: str | None = None,
    mode_filter: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, Any]] | None:
    """List doubts for a class newest first. Returns None if class missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cls_row = conn.execute("SELECT id FROM classes WHERE id = ?", (class_id,)).fetchone()
        if cls_row is None:
            return None
        clauses = ["class_id = ?"]
        params: list[Any] = [class_id]
        if status_filter in VALID_DOUBT_STATUSES:
            clauses.append("status = ?")
            params.append(status_filter)
        if mode_filter in VALID_DOUBT_MODES:
            clauses.append("mode = ?")
            params.append(mode_filter)
        rows = conn.execute(
            f"SELECT * FROM doubts WHERE {' AND '.join(clauses)} ORDER BY created_at DESC",
            tuple(params),
        ).fetchall()
        return [_serialize_doubt_row(r) for r in rows]


def resolve_live_doubt(
    doubt_id: str,
    *,
    reply_text: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Mark a doubt as answered with optional reply_text and replied_at timestamp."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute("SELECT * FROM doubts WHERE id = ?", (doubt_id,)).fetchone()
        if existing is None:
            return None
        next_reply = existing["reply_text"] if reply_text is None else reply_text
        conn.execute(
            "UPDATE doubts SET status = 'answered', reply_text = ?, replied_at = ? WHERE id = ?",
            (next_reply, now, doubt_id),
        )
        row = conn.execute(
            """
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            WHERE d.id = ?
            """,
            (doubt_id,),
        ).fetchone()
        return _serialize_doubt_row(row)


# ---------------------------------------------------------------------------
# Phase 4: Study Notes CRUD & Bidirectional Audio/Text Doubts Helpers
# ---------------------------------------------------------------------------


def get_doubt(doubt_id: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Return a single doubt joined with class_name, or None if not found."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute(
            """
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            WHERE d.id = ?
            """,
            (doubt_id,),
        ).fetchone()
        if row is None:
            return None
        return _serialize_doubt_row(row)


def get_doubt_audio_filename(
    doubt_id: str,
    kind: str,
    db_path: Path | None = None,
) -> str | None:
    """Return the stored audio filename for a doubt's question or reply."""
    if kind not in {"question", "reply"}:
        return None
    col = "question_audio_path" if kind == "question" else "reply_audio_path"
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute(f"SELECT {col} FROM doubts WHERE id = ?", (doubt_id,)).fetchone()
        if row is None:
            return None
        return row[col]


def reply_to_doubt(
    doubt_id: str,
    *,
    reply_text: str | None = None,
    reply_audio_path: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    """Answer a doubt with text and/or audio reply, flipping status to answered."""
    init_classroom_db(db_path)
    now = _utc_now_iso()
    with _classroom_conn(db_path) as conn:
        existing = conn.execute("SELECT * FROM doubts WHERE id = ?", (doubt_id,)).fetchone()
        if existing is None:
            return None
        next_text = existing["reply_text"] if reply_text is None else reply_text
        next_audio = existing["reply_audio_path"] if reply_audio_path is None else reply_audio_path
        conn.execute(
            """
            UPDATE doubts
            SET status = 'answered', reply_text = ?, reply_audio_path = ?, replied_at = ?
            WHERE id = ?
            """,
            (next_text, next_audio, now, doubt_id),
        )
        row = conn.execute(
            """
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            WHERE d.id = ?
            """,
            (doubt_id,),
        ).fetchone()
        return _serialize_doubt_row(row)


def list_student_doubts(
    student_id: str,
    *,
    class_id: str | None = None,
    status_filter: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Return all doubts (live + async) submitted by a student, newest first."""
    init_classroom_db(db_path)
    clauses = ["d.student_id = ?"]
    params: list[Any] = [student_id]
    if class_id:
        clauses.append("d.class_id = ?")
        params.append(class_id)
    if status_filter in VALID_DOUBT_STATUSES:
        clauses.append("d.status = ?")
        params.append(status_filter)
    with _classroom_conn(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            WHERE {' AND '.join(clauses)}
            ORDER BY d.created_at DESC
            """,
            tuple(params),
        ).fetchall()
        return [_serialize_doubt_row(r) for r in rows]


def list_all_doubts(
    *,
    class_id: str | None = None,
    status_filter: str | None = None,
    mode_filter: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Teacher global doubt inbox across all classes, newest first."""
    init_classroom_db(db_path)
    clauses: list[str] = []
    params: list[Any] = []
    if class_id:
        clauses.append("d.class_id = ?")
        params.append(class_id)
    if status_filter in VALID_DOUBT_STATUSES:
        clauses.append("d.status = ?")
        params.append(status_filter)
    if mode_filter in VALID_DOUBT_MODES:
        clauses.append("d.mode = ?")
        params.append(mode_filter)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with _classroom_conn(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT d.*, c.name AS class_name
            FROM doubts d
            LEFT JOIN classes c ON c.id = d.class_id
            {where_sql}
            ORDER BY d.created_at DESC
            """,
            tuple(params),
        ).fetchall()
        return [_serialize_doubt_row(r) for r in rows]


def mark_doubt_synced(doubt_id: str, db_path: Path | None = None) -> bool:
    """Mark a doubt row as synced=1."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute("UPDATE doubts SET synced = 1 WHERE id = ?", (doubt_id,))
        return cursor.rowcount > 0


def _serialize_study_note_row(row: sqlite3.Row) -> dict[str, Any]:
    key_points = _safe_load_json(row["key_points_json"], [])
    if not isinstance(key_points, list):
        key_points = []
    return {
        "id": row["id"],
        "class_id": row["class_id"],
        "session_id": row["session_id"],
        "doc_id": row["doc_id"],
        "doc_title": row["doc_title"],
        "page_number": row["page_number"],
        "block_id": row["block_id"],
        "section_title": row["section_title"],
        "transcript_text": row["transcript_text"] or "",
        "summary_md": row["summary_md"] or "",
        "key_points": [str(kp) for kp in key_points if str(kp).strip()],
        "created_at": row["created_at"],
    }


def create_study_note(
    *,
    class_id: str | None = None,
    session_id: str | None = None,
    doc_id: str | None = None,
    doc_title: str | None = None,
    page_number: int | None = None,
    block_id: str | None = None,
    section_title: str | None = None,
    transcript_text: str = "",
    summary_md: str = "",
    key_points: list[str] | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Persist a generated study note row and return the serialized record."""
    init_classroom_db(db_path)
    note_id = uuid.uuid4().hex
    now = _utc_now_iso()
    kp_list = [str(k).strip() for k in (key_points or []) if str(k).strip()]
    with _classroom_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO study_notes (
                id, class_id, session_id, doc_id, doc_title, page_number,
                block_id, section_title, transcript_text, summary_md, key_points_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                note_id,
                class_id,
                session_id,
                doc_id,
                doc_title,
                page_number,
                block_id,
                section_title,
                transcript_text,
                summary_md,
                json.dumps(kp_list),
                now,
            ),
        )
        row = conn.execute("SELECT * FROM study_notes WHERE id = ?", (note_id,)).fetchone()
        return _serialize_study_note_row(row)


def list_study_notes(
    *,
    doc_id: str | None = None,
    class_id: str | None = None,
    session_id: str | None = None,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """List study notes newest first with optional doc/class/session filters."""
    init_classroom_db(db_path)
    clauses: list[str] = []
    params: list[Any] = []
    if doc_id:
        clauses.append("doc_id = ?")
        params.append(doc_id)
    if class_id:
        clauses.append("class_id = ?")
        params.append(class_id)
    if session_id:
        clauses.append("session_id = ?")
        params.append(session_id)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with _classroom_conn(db_path) as conn:
        rows = conn.execute(
            f"SELECT * FROM study_notes {where_sql} ORDER BY created_at DESC",
            tuple(params),
        ).fetchall()
        return [_serialize_study_note_row(r) for r in rows]


def get_study_note(note_id: str, db_path: Path | None = None) -> dict[str, Any] | None:
    """Return a single study note by ID, or None if missing."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM study_notes WHERE id = ?", (note_id,)).fetchone()
        if row is None:
            return None
        return _serialize_study_note_row(row)


def delete_study_note(note_id: str, db_path: Path | None = None) -> bool:
    """Delete a study note by ID."""
    init_classroom_db(db_path)
    with _classroom_conn(db_path) as conn:
        cursor = conn.execute("DELETE FROM study_notes WHERE id = ?", (note_id,))
        return cursor.rowcount > 0
