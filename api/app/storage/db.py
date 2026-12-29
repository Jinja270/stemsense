"""SQLite storage: user auth (scrypt), preference sync, annotations, study guides, and FTS5 multi-chapter search."""

from __future__ import annotations

from contextlib import contextmanager
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent.parent.parent / "data" / "stemsense.db"
TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days
_WAL_LOCK = threading.Lock()
_WAL_INITIALIZED: set[Path] = set()
_DB_INIT_LOCK = threading.Lock()
_INITIALIZED_DB_PATHS: dict[str, tuple[int, int, int]] = {}


def _db_file_signature(target: Path) -> tuple[int, int, int] | None:
    try:
        st = os.stat(target)
    except OSError:
        return None
    return (st.st_dev, st.st_ino, st.st_ctime_ns)


def resolve_db_path(db_path: Path | None = None) -> Path:
    """Resolve explicit db_path, STEMSENSE_DB_PATH env override, or DEFAULT_DB_PATH."""
    if db_path is not None:
        return Path(db_path)
    env_override = os.getenv("STEMSENSE_DB_PATH", "").strip()
    if env_override:
        return Path(env_override)
    return DEFAULT_DB_PATH


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    target = resolve_db_path(db_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=30000;")
    if target not in _WAL_INITIALIZED:
        with _WAL_LOCK:
            if target not in _WAL_INITIALIZED:
                for attempt in range(5):
                    try:
                        conn.execute("PRAGMA journal_mode=WAL;")
                        _WAL_INITIALIZED.add(target)
                        break
                    except sqlite3.OperationalError:
                        if attempt == 4:
                            raise
                        time.sleep(0.1 * (attempt + 1))
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def _db_conn(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Open a WAL/FK-enabled SQLite connection, commit/rollback, and always close it."""
    conn = _connect(db_path)
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init_db(db_path: Path | None = None) -> None:
    """Create all tables and FTS5 search index idempotently."""
    target = resolve_db_path(db_path).resolve()
    key = str(target)
    sig = _db_file_signature(target)
    if sig is not None:
        with _DB_INIT_LOCK:
            if _INITIALIZED_DB_PATHS.get(key) == sig:
                return

    with _DB_INIT_LOCK:
        sig = _db_file_signature(target)
        if sig is not None and _INITIALIZED_DB_PATHS.get(key) == sig:
            return
        with _db_conn(target) as conn:
            conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                created_at REAL NOT NULL,
                expires_at REAL NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS password_resets (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at REAL NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS user_preferences (
                user_id TEXT PRIMARY KEY,
                prefs_json TEXT NOT NULL,
                updated_at REAL NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS annotations (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                doc_title TEXT NOT NULL DEFAULT '',
                page_number INTEGER NOT NULL,
                block_id TEXT NOT NULL,
                kind TEXT NOT NULL CHECK(kind IN ('highlight', 'note', 'bookmark')),
                color TEXT NOT NULL DEFAULT 'amber',
                quote TEXT NOT NULL DEFAULT '',
                note_text TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_annotations_user_doc
                ON annotations(user_id, doc_id, page_number);

            CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
                doc_id UNINDEXED,
                doc_title,
                page_number UNINDEXED,
                block_id UNINDEXED,
                block_type UNINDEXED,
                content
            );
            """
            )
        from api.app.storage.classroom_db import init_classroom_db

        init_classroom_db(db_path=target)
        new_sig = _db_file_signature(target)
        if new_sig is not None:
            _INITIALIZED_DB_PATHS[key] = new_sig


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("ascii"), n=2**14, r=8, p=1)
    return f"scrypt${salt}${dk.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt, hex_dk = stored.split("$", 2)
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("ascii"), n=2**14, r=8, p=1)
        return hmac.compare_digest(dk.hex(), hex_dk)
    except Exception:
        return False


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def register_user(email: str, password: str, display_name: str, db_path: Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    clean_email = email.strip().lower()
    if "@" not in clean_email or len(clean_email) < 5:
        raise ValueError("Please enter a valid email address.")
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters.")
    clean_name = display_name.strip() or clean_email.split("@", 1)[0]
    uid = f"u_{secrets.token_hex(8)}"
    now = time.time()
    raw_token = secrets.token_urlsafe(32)
    with _db_conn(db_path) as conn:
        try:
            conn.execute(
                "INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (uid, clean_email, clean_name, _hash_password(password), now),
            )
        except sqlite3.IntegrityError as exc:
            raise ValueError("An account with this email already exists.") from exc
        conn.execute(
            "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (_hash_token(raw_token), uid, now, now + TOKEN_TTL_SECONDS),
        )
    return {"user": {"id": uid, "email": clean_email, "display_name": clean_name}, "token": raw_token}


def login_user(email: str, password: str, db_path: Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    clean_email = email.strip().lower()
    with _db_conn(db_path) as conn:
        row = conn.execute(
            "SELECT id, email, display_name, password_hash FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()
        if row is None or not _verify_password(password, row["password_hash"]):
            raise ValueError("Invalid email or password.")
        now = time.time()
        raw_token = secrets.token_urlsafe(32)
        conn.execute(
            "INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (_hash_token(raw_token), row["id"], now, now + TOKEN_TTL_SECONDS),
        )
    return {
        "user": {"id": row["id"], "email": row["email"], "display_name": row["display_name"]},
        "token": raw_token,
    }


def logout_token(raw_token: str, db_path: Path | None = None) -> None:
    if not raw_token:
        return
    init_db(db_path)
    with _db_conn(db_path) as conn:
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (_hash_token(raw_token),))


def get_user_by_token(raw_token: str, db_path: Path | None = None) -> dict[str, Any] | None:
    if not raw_token:
        return None
    init_db(db_path)
    now = time.time()
    with _db_conn(db_path) as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.display_name, s.expires_at
            FROM auth_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            """,
            (_hash_token(raw_token),),
        ).fetchone()
        if row is None or row["expires_at"] < now:
            return None
        return {"id": row["id"], "email": row["email"], "display_name": row["display_name"]}


def get_preferences(user_id: str, db_path: Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    with _db_conn(db_path) as conn:
        row = conn.execute(
            "SELECT prefs_json, updated_at FROM user_preferences WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        if row is None:
            return {"preferences": {}, "updated_at": None}
        return {"preferences": json.loads(row["prefs_json"]), "updated_at": row["updated_at"]}


def save_preferences(user_id: str, prefs: dict[str, Any], db_path: Path | None = None) -> dict[str, Any]:
    init_db(db_path)
    now = time.time()
    payload = json.dumps(prefs, ensure_ascii=False)
    with _db_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO user_preferences (user_id, prefs_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET prefs_json=excluded.prefs_json, updated_at=excluded.updated_at
            """,
            (user_id, payload, now),
        )
    return {"preferences": prefs, "updated_at": now}


def list_annotations(user_id: str, doc_id: str | None = None, db_path: Path | None = None) -> list[dict[str, Any]]:
    init_db(db_path)
    with _db_conn(db_path) as conn:
        if doc_id:
            rows = conn.execute(
                "SELECT * FROM annotations WHERE user_id = ? AND doc_id = ? ORDER BY page_number ASC, created_at ASC",
                (user_id, doc_id),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM annotations WHERE user_id = ? ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
    return [dict(r) for r in rows]


def create_annotation(
    user_id: str,
    doc_id: str,
    doc_title: str,
    page_number: int,
    block_id: str,
    kind: str,
    color: str,
    quote: str,
    note_text: str,
    db_path: Path | None = None,
) -> dict[str, Any]:
    init_db(db_path)
    aid = f"ann_{secrets.token_hex(6)}"
    now = time.time()
    safe_kind = kind if kind in {"highlight", "note", "bookmark"} else "note"
    with _db_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO annotations
            (id, user_id, doc_id, doc_title, page_number, block_id, kind, color, quote, note_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (aid, user_id, doc_id, doc_title, int(page_number), block_id, safe_kind, color or "amber", quote, note_text, now, now),
        )
        row = conn.execute("SELECT * FROM annotations WHERE id = ?", (aid,)).fetchone()
    return dict(row)


def update_annotation(
    user_id: str,
    annotation_id: str,
    note_text: str | None = None,
    color: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    init_db(db_path)
    with _db_conn(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM annotations WHERE id = ? AND user_id = ?",
            (annotation_id, user_id),
        ).fetchone()
        if row is None:
            return None
        new_note = note_text if note_text is not None else row["note_text"]
        new_color = color if color is not None else row["color"]
        now = time.time()
        conn.execute(
            "UPDATE annotations SET note_text = ?, color = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            (new_note, new_color, now, annotation_id, user_id),
        )
        updated = conn.execute("SELECT * FROM annotations WHERE id = ?", (annotation_id,)).fetchone()
    return dict(updated)


def delete_annotation(user_id: str, annotation_id: str, db_path: Path | None = None) -> bool:
    init_db(db_path)
    with _db_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM annotations WHERE id = ? AND user_id = ?", (annotation_id, user_id))
        return cur.rowcount > 0


def index_document_pages(
    doc_id: str,
    doc_title: str,
    entries: list[dict[str, Any]],
    db_path: Path | None = None,
) -> int:
    """Replace FTS5 search entries for a document across all its chapters/pages."""
    init_db(db_path)
    with _db_conn(db_path) as conn:
        conn.execute("DELETE FROM search_index WHERE doc_id = ?", (doc_id,))
        rows = []
        for e in entries:
            content = " ".join(str(e.get("content", "")).split())
            if not content:
                continue
            rows.append(
                (
                    doc_id,
                    doc_title,
                    int(e.get("page_number", 1)),
                    str(e.get("block_id", "")),
                    str(e.get("block_type", "text")),
                    content,
                )
            )
        conn.executemany(
            "INSERT INTO search_index (doc_id, doc_title, page_number, block_id, block_type, content) VALUES (?, ?, ?, ?, ?, ?)",
            rows,
        )
    return len(rows)


def search_multi_chapter(
    query: str,
    doc_id: str | None = None,
    limit: int = 25,
    group_by_chapter: bool = True,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Run ranked FTS5 search across all indexed chapters/documents (grouped to unique chapters by default)."""
    init_db(db_path)
    cleaned = " ".join(query.strip().split())
    if not cleaned:
        return []
    import re as _re

    tokens = [_re.sub(r"[^\w\u0900-\u097F]", "", t) for t in cleaned.split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return []
    fts_expr = " AND ".join(f'"{t}"*' for t in tokens)
    fetch_limit = int(limit) * 15 if group_by_chapter else int(limit)
    with _db_conn(db_path) as conn:
        if doc_id:
            rows = conn.execute(
                """
                SELECT doc_id, doc_title, page_number, block_id, block_type,
                       snippet(search_index, 5, '[', ']', '...', 18) AS snippet,
                       bm25(search_index) AS score
                FROM search_index
                WHERE search_index MATCH ? AND doc_id = ?
                ORDER BY score
                LIMIT ?
                """,
                (fts_expr, doc_id, fetch_limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT doc_id, doc_title, page_number, block_id, block_type,
                       snippet(search_index, 5, '[', ']', '...', 18) AS snippet,
                       bm25(search_index) AS score
                FROM search_index
                WHERE search_index MATCH ?
                ORDER BY score
                LIMIT ?
                """,
                (fts_expr, fetch_limit),
            ).fetchall()
    if not group_by_chapter:
        return [dict(r) for r in rows]

    # Group to one unique chapter entry per doc_id, keeping best-ranked page & match count
    grouped: dict[str, dict[str, Any]] = {}
    for r in rows:
        d = dict(r)
        key = d["doc_id"]
        if key not in grouped:
            d["match_count"] = 1
            grouped[key] = d
        else:
            grouped[key]["match_count"] += 1
    results = sorted(grouped.values(), key=lambda x: (-x["match_count"], x["score"]))
    return results[: int(limit)]


def build_study_guide_markdown(user_id: str, doc_id: str, db_path: Path | None = None) -> str:
    """Compile indexed headings/content + user highlights & sticky notes into a Markdown study guide."""
    anns = list_annotations(user_id, doc_id=doc_id, db_path=db_path)
    title = anns[0]["doc_title"] if anns and anns[0].get("doc_title") else doc_id
    lines = [
        f"# STEMSense Study Guide — {title}",
        "",
        f"Generated: {time.strftime('%Y-%m-%d %H:%M')}",
        "",
    ]
    highlights = [a for a in anns if a["kind"] == "highlight"]
    notes = [a for a in anns if a["kind"] == "note"]
    bookmarks = [a for a in anns if a["kind"] == "bookmark"]

    if highlights:
        lines.append("## Highlights")
        for h in highlights:
            lines.append(f"- **Page {h['page_number']}** ({h['color']}): {h['quote']}")
        lines.append("")
    if notes:
        lines.append("## Sticky Notes")
        for n in notes:
            quote_part = f" — *\"{n['quote'][:120]}\"*" if n.get("quote") else ""
            lines.append(f"- **Page {n['page_number']}**: {n['note_text']}{quote_part}")
        lines.append("")
    if bookmarks:
        lines.append("## Bookmarks")
        for b in bookmarks:
            lines.append(f"- **Page {b['page_number']}** (`{b['block_id']}`): {b['note_text'] or b['quote'][:100]}")
        lines.append("")
    if not anns:
        lines.append("_No highlights, notes, or bookmarks saved for this document yet._")
    return "\n".join(lines) + "\n"


def request_password_reset(email: str, db_path: Path | None = None) -> dict[str, Any]:
    """Issue a single-use 15-minute password reset token (hashed in SQLite)."""
    init_db(db_path)
    clean_email = email.strip().lower()
    now = time.time()
    with _db_conn(db_path) as conn:
        # Opportunistically prune expired sessions and used/expired reset tokens.
        conn.execute("DELETE FROM auth_sessions WHERE expires_at < ?", (now,))
        conn.execute("DELETE FROM password_resets WHERE used = 1 OR expires_at < ?", (now,))
        row = conn.execute("SELECT id FROM users WHERE email = ?", (clean_email,)).fetchone()
        if row is None:
            return {"ok": True, "reset_token": None}
        raw_token = secrets.token_urlsafe(24)
        expires = now + 900.0
        conn.execute(
            "INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)",
            (_hash_token(raw_token), row["id"], expires),
        )
    return {"ok": True, "reset_token": raw_token, "expires_in_s": 900}


def confirm_password_reset(reset_token: str, new_password: str, db_path: Path | None = None) -> bool:
    """Validate single-use reset token, update scrypt password hash, and revoke old sessions."""
    if len(new_password) < 6:
        raise ValueError("New password must be at least 6 characters.")
    init_db(db_path)
    now = time.time()
    th = _hash_token(reset_token.strip())
    with _db_conn(db_path) as conn:
        row = conn.execute(
            "SELECT user_id, expires_at, used FROM password_resets WHERE token_hash = ?",
            (th,),
        ).fetchone()
        if row is None or row["used"] or row["expires_at"] < now:
            raise ValueError("Invalid or expired password reset token.")
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (_hash_password(new_password), row["user_id"]))
        conn.execute("UPDATE password_resets SET used = 1 WHERE token_hash = ?", (th,))
        conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (row["user_id"],))
    return True


def backup_database(db_path: Path | None = None, backup_dir: Path | None = None) -> dict[str, Any]:
    """Create a consistent online SQLite backup copy via Connection.backup()."""
    src_path = resolve_db_path(db_path)
    init_db(src_path)
    bdir = backup_dir or (src_path.parent / "backups")
    bdir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    dst_path = bdir / f"stemsense_{stamp}.db"
    src_conn = _connect(src_path)
    dst_conn = sqlite3.connect(str(dst_path))
    try:
        with src_conn, dst_conn:
            src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    return {"backup_file": dst_path.name, "size_bytes": dst_path.stat().st_size}
