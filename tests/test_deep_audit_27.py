"""Verification suite for the 27-bug deep audit (fix/deep-audit-27-bugs)."""

from __future__ import annotations

import io
import json
from pathlib import Path
import sqlite3
import struct
import subprocess
import sys
from typing import Any
import zipfile
import zlib

from fastapi.testclient import TestClient
import pytest

from api.app import routes_parity
from api.app.ingest import multi_format
from api.app.main import app
from api.app.storage import classroom_db
from api.app.storage import db as app_db

ROOT_DIR = Path(__file__).resolve().parents[1]


def _isolate_dbs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_path = tmp_path / "deep_audit_27.db"
    media_dir = tmp_path / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_path))
    monkeypatch.setenv("STEMSENSE_MEDIA_DIR", str(media_dir))
    app_db._INITIALIZED_DB_PATHS.clear()
    classroom_db.init_classroom_db(db_path)
    app_db.init_db(db_path)
    return db_path


def _craft_zip_with_spoofed_small_header(member_name: str, payload: bytes, spoofed_size: int = 10) -> bytes:
    """Build a valid deflated ZIP whose header file_size lies below actual decompressed size."""
    raw_crc = zlib.crc32(payload) & 0xFFFFFFFF
    compressor = zlib.compressobj(level=9, method=zlib.DEFLATED, wbits=-zlib.MAX_WBITS)
    compressed = compressor.compress(payload) + compressor.flush()
    name_bytes = member_name.encode("utf-8")

    local_header = struct.pack(
        "<4sHHHHHIIIHH",
        b"PK\x03\x04",
        20,  # version needed
        0,  # flags
        zipfile.ZIP_DEFLATED,
        0,  # mod time
        0,  # mod date
        raw_crc,
        len(compressed),
        spoofed_size,  # spoofed uncompressed size
        len(name_bytes),
        0,  # extra len
    )
    local_part = local_header + name_bytes + compressed

    cd_header = struct.pack(
        "<4sHHHHHHIIIHHHHHII",
        b"PK\x01\x02",
        20,  # version made by
        20,  # version needed
        0,  # flags
        zipfile.ZIP_DEFLATED,
        0,  # mod time
        0,  # mod date
        raw_crc,
        len(compressed),
        spoofed_size,  # spoofed uncompressed size
        len(name_bytes),
        0,  # extra len
        0,  # comment len
        0,  # disk number
        0,  # internal attrs
        0,  # external attrs
        0,  # local header offset
    )
    cd_part = cd_header + name_bytes

    eocd = struct.pack(
        "<4sHHHHIIH",
        b"PK\x05\x06",
        0,  # disk num
        0,  # start disk
        1,  # entries on disk
        1,  # total entries
        len(cd_part),
        len(local_part),
        0,  # comment len
    )
    return local_part + cd_part + eocd


# ---------------------------------------------------------------------------
# Bugs #1, #2, #16: X-STEMSense-Forwarded-Host proxy guard & study-notes RBAC
# ---------------------------------------------------------------------------


def test_bugs_1_2_16_forwarded_host_and_study_notes_rbac(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    monkeypatch.setenv("STEMSENSE_EDITION", "teacher")
    monkeypatch.setenv("STEMSENSE_TEACHER_API_TOKEN", "audit27-secret-token")
    client = TestClient(app)

    note = classroom_db.create_study_note(
        doc_id="audit-doc",
        doc_title="Wave Optics",
        page_number=2,
        section_title="Huygens Principle",
        summary_md="Every point on a wavefront acts as a secondary source.",
        key_points=["Wavefront", "Secondary wavelets"],
    )
    note_id = note["id"]

    # Non-loopback X-STEMSense-Forwarded-Host (simulating LAN client proxied via Next.js :3000)
    lan_proxy_headers = {"X-STEMSense-Forwarded-Host": "192.168.1.50:3000"}

    ed_lan = client.get("/api/v1/edition", headers=lan_proxy_headers)
    assert ed_lan.status_code == 200
    assert "teacher_api_token" not in ed_lan.json()

    assert client.get("/api/v1/classes", headers=lan_proxy_headers).status_code == 403
    assert client.get("/api/v1/study-notes", headers=lan_proxy_headers).status_code == 403
    assert client.get(f"/api/v1/study-notes/{note_id}/export.md", headers=lan_proxy_headers).status_code == 403
    assert client.get("/api/v1/doubts", headers=lan_proxy_headers).status_code == 403
    assert client.delete(f"/api/v1/study-notes/{note_id}", headers=lan_proxy_headers).status_code == 403

    # Loopback Teacher (:3000) still receives teacher_api_token
    ed_local = client.get("/api/v1/edition", headers={"X-STEMSense-Forwarded-Host": "127.0.0.1:3000"})
    assert ed_local.status_code == 200
    assert ed_local.json().get("teacher_api_token") == "audit27-secret-token"

    # Student Edition :3001 loopback (against Student backend STEMSENSE_EDITION=student)
    # CAN GET list, export.md, and DELETE /api/v1/study-notes/{id}, while remote LAN gets 403.
    monkeypatch.setenv("STEMSENSE_EDITION", "student")
    student_loopback = {
        "Origin": "http://127.0.0.1:3001",
        "X-STEMSense-Forwarded-Host": "127.0.0.1:3001",
    }
    ed_stu = client.get("/api/v1/edition", headers=student_loopback)
    assert ed_stu.status_code == 200
    assert "teacher_api_token" not in ed_stu.json()

    assert client.get("/api/v1/study-notes", headers=lan_proxy_headers).status_code == 403
    assert client.delete(f"/api/v1/study-notes/{note_id}", headers=lan_proxy_headers).status_code == 403

    get_notes = client.get("/api/v1/study-notes", headers=student_loopback)
    assert get_notes.status_code == 200
    assert any(n["id"] == note_id for n in get_notes.json()["notes"])

    exp_note = client.get(f"/api/v1/study-notes/{note_id}/export.md", headers=student_loopback)
    assert exp_note.status_code == 200
    assert "Huygens Principle" in exp_note.text

    del_note = client.delete(f"/api/v1/study-notes/{note_id}", headers=student_loopback)
    assert del_note.status_code == 200
    assert del_note.json().get("deleted") is True


# ---------------------------------------------------------------------------
# Bug #3: Tighten student update RLS policy on public.submissions
# ---------------------------------------------------------------------------


def test_bug_3_tighten_submissions_rls_migration() -> None:
    mig_path = ROOT_DIR / "supabase" / "migrations" / "20261229000200_tighten_submissions_rls.sql"
    assert mig_path.is_file(), f"Missing migration: {mig_path}"
    sql_lower = " ".join(mig_path.read_text(encoding="utf-8").lower().split())

    assert 'drop policy if exists "submissions_student_update_own" on public.submissions' in sql_lower
    assert 'create policy "submissions_student_update_own"' in sql_lower
    assert "on public.submissions for update" in sql_lower
    assert "using (" in sql_lower
    assert "with check (" in sql_lower
    for clause in (
        "graded_at is null",
        "score is null",
        "max_score is null",
        "coalesce(teacher_feedback, '') = ''",
    ):
        assert sql_lower.count(clause) >= 2, f"Expected '{clause}' in both USING and WITH CHECK"


# ---------------------------------------------------------------------------
# Bugs #13-BE & #14-BE: Gradebook submission_kind tagging
# ---------------------------------------------------------------------------


def test_bugs_13_14_gradebook_tags_submission_kind(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = _isolate_dbs(tmp_path, monkeypatch)
    cls = classroom_db.create_class(
        name="Audit Gradebook Class",
        subject="Physics",
        teacher_name="Dr. Audit",
        db_path=db_path,
    )
    cid = cls["id"]
    enr = classroom_db.join_class_by_code(
        code=cls["code"],
        student_id="stu-gb-1",
        student_name="Aarav",
        db_path=db_path,
    )
    assert enr is not None

    quiz = classroom_db.create_custom_quiz(
        class_id=cid,
        title="Optics Quiz",
        questions=[{"question": "Unit of power?", "options": ["Dioptre", "Watt"], "correct_index": 0, "points": 2}],
        is_published=True,
        db_path=db_path,
    )
    assert quiz is not None
    q_sub = classroom_db.submit_quiz_or_assignment(
        class_id=cid,
        quiz_id=quiz["id"],
        student_id="stu-gb-1",
        student_name="Aarav",
        answers=[0],
        db_path=db_path,
    )
    assert q_sub is not None

    assignment = classroom_db.create_assignment(
        class_id=cid,
        title="Refraction Essay",
        description="Explain Snell's law.",
        db_path=db_path,
    )
    assert assignment is not None
    t_sub = classroom_db.submit_assignment_text(
        assignment_id=assignment["id"],
        student_id="stu-gb-1",
        student_name="Aarav",
        text_content="n1 sin(theta1) = n2 sin(theta2)",
        db_path=db_path,
    )
    assert t_sub is not None

    gb = classroom_db.get_class_gradebook(cid, db_path=db_path)
    assert gb is not None
    by_id = {s["id"]: s for s in gb["submissions"]}
    assert by_id[q_sub["id"]]["submission_kind"] == "quiz"
    assert by_id[t_sub["id"]]["submission_kind"] == "assignment_text"


# ---------------------------------------------------------------------------
# Bug #15: Zero duplicate routes for /api/v1/sessions/imported/{import_id}
# ---------------------------------------------------------------------------


def _iter_route_methods_and_paths(routes: list[Any]) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    for r in routes:
        path = getattr(r, "path", None)
        methods = getattr(r, "methods", None)
        if path and methods:
            for m in methods:
                if m in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
                    found.append((m, path))
        orig = getattr(r, "original_router", None)
        if orig is not None:
            found.extend(_iter_route_methods_and_paths(list(orig.routes)))
    return found


def test_bug_15_no_duplicate_imported_session_route() -> None:
    target = ("GET", "/api/v1/sessions/imported/{import_id}")

    router_pairs = _iter_route_methods_and_paths(list(routes_parity.router.routes))
    assert router_pairs.count(target) == 1, f"Duplicate route in routes_parity: {router_pairs.count(target)}"

    app_pairs = _iter_route_methods_and_paths(list(app.routes))
    assert app_pairs.count(target) == 1, f"Duplicate route in app.routes: {app_pairs.count(target)}"

    openapi = app.openapi()
    assert list(openapi["paths"]["/api/v1/sessions/imported/{import_id}"].keys()) == ["get"]


# ---------------------------------------------------------------------------
# Bug #17: db.py init_db() caches initialized paths and re-inits after unlink
# ---------------------------------------------------------------------------


def test_bug_17_db_init_caches_and_reinits_after_unlink(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "app_init_cache.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    app_db._INITIALIZED_DB_PATHS.clear()

    calls = 0
    real_conn = app_db._db_conn

    def counting_conn(db_path: Path | None = None) -> Any:
        nonlocal calls
        calls += 1
        return real_conn(db_path)

    monkeypatch.setattr(app_db, "_db_conn", counting_conn)

    app_db.init_db(db_file)
    assert calls == 1
    assert db_file.is_file()

    # Subsequent calls hit signature cache.
    app_db.init_db(db_file)
    app_db.init_db(db_file)
    assert calls == 1

    # Unlink and recreate DB at the exact same path -> must re-initialize.
    db_file.unlink()
    for suffix in ("-wal", "-shm"):
        sidecar = Path(f"{db_file}{suffix}")
        if sidecar.exists():
            sidecar.unlink()

    app_db.init_db(db_file)
    assert calls == 2

    conn = sqlite3.connect(str(db_file))
    try:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
    finally:
        conn.close()
    assert {"users", "annotations", "search_index"}.issubset(tables)


# ---------------------------------------------------------------------------
# Bug #18: _read_zip_member_safe rejects spoofed headers / oversized streams
# ---------------------------------------------------------------------------


def test_bug_18_read_zip_member_safe_rejects_spoofed_oversized_member() -> None:
    oversized_payload = b"A" * (multi_format._MAX_ZIP_MEMBER_BYTES + 2048)
    crafted_zip = _craft_zip_with_spoofed_small_header("bomb.xhtml", oversized_payload, spoofed_size=12)

    # Raw crafted header lying about size is rejected (either by zipfile CRC/bounds or our stream guard).
    with zipfile.ZipFile(io.BytesIO(crafted_zip)) as zf:
        info = zf.getinfo("bomb.xhtml")
        assert info.file_size == 12
        with pytest.raises((ValueError, zipfile.BadZipFile)):
            multi_format._read_zip_member_safe(zf, "bomb.xhtml", [0])

    # Stream guard specifically ignores spoofed info.file_size and enforces actual decompressed bytes.
    class _FakeZip:
        def getinfo(self, _name: str) -> Any:
            return type("Info", (), {"file_size": 12})()

        def open(self, _name: str) -> io.BytesIO:
            return io.BytesIO(oversized_payload)

    with pytest.raises(ValueError, match="exceeds maximum uncompressed size limit"):
        multi_format._read_zip_member_safe(_FakeZip(), "bomb.xhtml", [0])  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# Bug #19: Oversized parity payloads return 422
# ---------------------------------------------------------------------------


def test_bug_19_oversized_parity_request_payloads_return_422(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    client = TestClient(app)

    r_brf = client.post(
        "/api/v1/accessibility/export-brf",
        json={"title": "Too Big", "paragraphs": ["p"] * 501},
    )
    assert r_brf.status_code == 422, r_brf.text

    r_svg_labels = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={"title": "Too Many Labels", "labels": ["L"] * 121},
    )
    assert r_svg_labels.status_code == 422, r_svg_labels.text

    r_svg_edges = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={"title": "Too Many Edges", "edges": [["a", "b"]] * 251},
    )
    assert r_svg_edges.status_code == 422, r_svg_edges.text

    r_prefs = client.put(
        "/api/v1/sync/preferences",
        json={"preferences": {"blob": "x" * (65 * 1024)}},
    )
    assert r_prefs.status_code == 422, r_prefs.text

    r_search = client.post(
        "/api/v1/search/index",
        json={
            "doc_id": "big-doc",
            "doc_title": "Big Doc",
            "entries": [{"page_number": 1, "block_id": f"b{i}", "text": "t"} for i in range(2001)],
        },
    )
    assert r_search.status_code == 422, r_search.text


# ---------------------------------------------------------------------------
# Bugs #21 & #22: install_windows.ps1 shared Python path & no dead SUPERTONIC_ENABLED
# ---------------------------------------------------------------------------


def test_bugs_21_22_installer_ps1_shared_python_and_no_dead_supertonic_enabled() -> None:
    ps_path = ROOT_DIR / "scripts" / "install_windows.ps1"
    text = ps_path.read_text(encoding="utf-8")

    assert r"STEMSense-Shared\python312" in text
    assert "SUPERTONIC_ENABLED" not in text
    assert "TTS_PREFERRED_PROVIDER=supertonic" in text

    if sys.platform == "win32":
        proc = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(ps_path),
                "-CheckOnly",
                "-DryRun",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        assert proc.returncode == 0, f"stderr={proc.stderr}\nstdout={proc.stdout}"
        payload = json.loads(proc.stdout)
        assert isinstance(payload.get("kokoro_supported"), bool)
        assert payload.get("kokoro_tier") in {"optimal", "compatible", "fallback_recommended"}
