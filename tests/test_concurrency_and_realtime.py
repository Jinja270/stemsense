"""Concurrency, runtime cloud config safety, async offload, and migration verification tests."""

from __future__ import annotations

import ast
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import sqlite3
import tempfile
from typing import Any

from fastapi.testclient import TestClient
import pytest

from api.app.main import app
from api.app.storage import classroom_db
from api.app.storage.classroom_db import (
    create_class,
    init_classroom_db,
    join_class_by_code,
    list_classes,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def _make_fake_jwt(role: str) -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode()).rstrip(b"=").decode()
    payload = base64.urlsafe_b64encode(json.dumps({"role": role, "sub": "test"}).encode()).rstrip(b"=").decode()
    sig = base64.urlsafe_b64encode(b"signature").rstrip(b"=").decode()
    return f"{header}.{payload}.{sig}"


def test_init_classroom_db_caches_ddl_and_reinitializes_after_delete(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "ddl_cache_test.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))

    calls = 0
    real_conn_ctx = classroom_db._classroom_conn

    def counting_conn(db_path: Path | None = None) -> Any:
        nonlocal calls
        calls += 1
        return real_conn_ctx(db_path)

    monkeypatch.setattr(classroom_db, "_classroom_conn", counting_conn)

    # First call initializes schema.
    init_classroom_db(db_file)
    assert calls == 1
    assert db_file.is_file()

    # Subsequent calls against the exact same file hit the DDL cache.
    init_classroom_db(db_file)
    init_classroom_db(db_file)
    assert calls == 1

    # Deleting and recreating the DB file (even at the same path) must re-run DDL.
    db_file.unlink()
    for sidecar in (tmp_path / "ddl_cache_test.db-wal", tmp_path / "ddl_cache_test.db-shm"):
        if sidecar.exists():
            sidecar.unlink()

    init_classroom_db(db_file)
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
    assert {"classes", "enrollments", "doubts", "submissions", "attendance_logs"}.issubset(tables)


def test_16_concurrent_threads_zero_database_is_locked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with tempfile.TemporaryDirectory() as td:
        db_file = Path(td) / "concurrent_wal.db"
        monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
        init_classroom_db(db_file)

        cls = create_class(name="Concurrency Physics", subject="Physics", teacher_name="Dr. Lock")
        class_code = cls["code"]
        class_id = cls["id"]

        def worker(idx: int) -> dict[str, Any]:
            # Mix writes (enrollments + doubts + classes) and reads concurrently.
            join_res = join_class_by_code(
                code=class_code,
                student_id=f"stu-thread-{idx}",
                student_name=f"Student {idx}",
                email=f"stu{idx}@example.edu",
            )
            assert join_res is not None
            doubt = classroom_db.create_doubt(
                class_id=class_id,
                student_id=f"stu-thread-{idx}",
                student_name=f"Student {idx}",
                question_text=f"Concurrent doubt #{idx}?",
                mode="async",
            )
            all_classes = list_classes()
            assert any(c["id"] == class_id for c in all_classes)
            return {"idx": idx, "doubt_id": doubt["id"]}

        errors: list[BaseException] = []
        results: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=16) as pool:
            futures = [pool.submit(worker, i) for i in range(16)]
            for fut in futures:
                try:
                    results.append(fut.result())
                except BaseException as exc:  # pragma: no cover - assertion fails below
                    errors.append(exc)

        assert not errors, f"Concurrent SQLite errors encountered: {errors!r}"
        assert len(results) == 16
        roster = classroom_db.get_class_roster(class_id)
        assert roster is not None
        assert len(roster["students"]) == 16
        doubts = classroom_db.list_class_doubts(class_id)
        assert len(doubts) == 16


def test_edition_returns_safe_supabase_config_and_rejects_service_role(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "edition_cloud.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    client = TestClient(app)

    # Valid publishable key is exposed alongside preserved edition fields.
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_URL", "https://exampleproj.supabase.co/")
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_safe_test_key_123456")
    resp = client.get("/api/v1/edition")
    assert resp.status_code == 200
    data = resp.json()
    for key in ("edition", "lan_enabled", "lan_ip", "db_ready"):
        assert key in data
    assert data["supabase_url"] == "https://exampleproj.supabase.co"
    assert data["supabase_publishable_key"] == "sb_publishable_safe_test_key_123456"

    # Plaintext service_role key must be rejected/nulled out.
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_service_role_secret_never_leak")
    resp_plain = client.get("/api/v1/edition")
    assert resp_plain.status_code == 200
    assert resp_plain.json()["supabase_publishable_key"] is None

    # JWT whose payload has {"role": "service_role"} must also be rejected/nulled out.
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", _make_fake_jwt("service_role"))
    resp_jwt = client.get("/api/v1/edition")
    assert resp_jwt.status_code == 200
    assert resp_jwt.json()["supabase_publishable_key"] is None

    # Safe JWT with {"role": "anon"} is allowed.
    anon_jwt = _make_fake_jwt("anon")
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", anon_jwt)
    resp_anon = client.get("/api/v1/edition")
    assert resp_anon.status_code == 200
    assert resp_anon.json()["supabase_publishable_key"] == anon_jwt

    # Verify bundled data/cloud_public_config.json itself contains zero secrets.
    cfg_path = REPO_ROOT / "data" / "cloud_public_config.json"
    assert cfg_path.is_file()
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    assert set(cfg.keys()) == {"supabase_url", "supabase_publishable_key"}
    assert "service_role" not in json.dumps(cfg).lower()
    assert cfg["supabase_publishable_key"].startswith("sb_publishable_")


def test_rooms_py_offloads_db_calls_via_asyncio_to_thread() -> None:
    rooms_path = REPO_ROOT / "api" / "app" / "rooms.py"
    source = rooms_path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(rooms_path))

    db_fn_names = {
        "set_class_active_room",
        "record_attendance_join",
        "record_attendance_leave",
        "db_create_doubt",
        "db_resolve_live_doubt",
    }

    offloaded: set[str] = set()
    unwrapped: list[str] = []

    def _is_to_thread_call(node: ast.AST) -> bool:
        return (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "asyncio"
            and node.func.attr == "to_thread"
        )

    for node in ast.walk(tree):
        if not isinstance(node, ast.AsyncFunctionDef):
            continue
        for sub in ast.walk(node):
            if _is_to_thread_call(sub) and sub.args:
                first_arg = sub.args[0]
                if isinstance(first_arg, ast.Name) and first_arg.id in db_fn_names:
                    offloaded.add(first_arg.id)
            elif (
                isinstance(sub, ast.Call)
                and isinstance(sub.func, ast.Name)
                and sub.func.id in db_fn_names
            ):
                unwrapped.append(f"{node.name}:{sub.lineno} -> {sub.func.id}()")

    assert not unwrapped, f"Unwrapped synchronous DB calls inside async def: {unwrapped}"
    assert db_fn_names.issubset(offloaded), f"Missing to_thread offload for: {db_fn_names - offloaded}"


def test_supabase_migration_contains_required_rls_rpc_and_realtime() -> None:
    mig_path = (
        REPO_ROOT
        / "supabase"
        / "migrations"
        / "20261229000100_fix_rls_realtime_and_dual_system.sql"
    )
    assert mig_path.is_file()
    sql = mig_path.read_text(encoding="utf-8")
    sql_lower = sql.lower()

    for table in (
        "public.study_notes",
        "public.doubts",
        "public.submissions",
        "public.assignment_submissions",
        "public.attendance_logs",
        "storage.objects",
    ):
        assert f"on {table}" in sql_lower, f"Missing policy targeting {table}"

    assert "live_server_url" in sql_lower
    assert "public.join_class_by_code_cloud" in sql_lower
    assert re.search(
        r"revoke\s+execute\s+on\s+function\s+public\.join_class_by_code_cloud\([^)]*\)\s+from\s+anon",
        sql_lower,
    ), "Missing explicit REVOKE EXECUTE ... FROM anon on join_class_by_code_cloud"
    assert "supabase_realtime" in sql_lower
