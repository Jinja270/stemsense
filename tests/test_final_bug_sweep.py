"""Comprehensive verification tests for final bug sweep (#17-#46)."""

from __future__ import annotations

import asyncio
import gc
import io
import json
from pathlib import Path
import re
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
import warnings

from fastapi.testclient import TestClient
import pytest

from api.app import pipeline as pipeline_mod
from api.app.main import app, MAX_DOCUMENT_UPLOAD_BYTES, MAX_STT_UPLOAD_BYTES
from api.app.routes_lms import _get_teacher_api_token, _transcribe_audio_safe
from api.app.storage import db as app_db
from api.app.storage.classroom_db import (
    clear_all_active_rooms,
    create_class,
    get_class_gradebook,
    init_classroom_db,
    list_student_work,
    set_class_active_room,
    submit_assignment_text,
)
from api.app.tts import engine as tts_engine

ROOT_DIR = Path(__file__).resolve().parents[1]


def _isolate_dbs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_path = tmp_path / "sweep.db"
    media_dir = tmp_path / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_path))
    monkeypatch.setenv("STEMSENSE_MEDIA_DIR", str(media_dir))
    init_classroom_db(db_path)
    app_db.init_db(db_path)
    return db_path


def _receive_until_type(ws: object, target_type: str, max_messages: int = 12) -> dict:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()  # type: ignore[attr-defined]
        msg_type = str(msg.get("type"))
        seen.append(msg_type)
        if msg_type == target_type:
            return msg
    raise AssertionError(f"Expected message type {target_type!r}, saw {seen!r}")


# ---------------------------------------------------------------------------
# #17 & #18: Fresh-laptop Python installer + portable ffmpeg / pure-Python WAV
# ---------------------------------------------------------------------------


def test_bug17_installer_script_uses_full_python_installer() -> None:
    ps_path = ROOT_DIR / "scripts" / "install_windows.ps1"
    text = ps_path.read_text(encoding="utf-8")
    assert re.search(r"python-.*-embed-.*\.zip", text, re.IGNORECASE) is None
    assert "python-3.12.8-amd64.exe" in text
    assert "/quiet" in text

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
        assert proc.returncode == 0, f"stdout={proc.stdout}\nstderr={proc.stderr}"
        payload = json.loads(proc.stdout)
        assert isinstance(payload.get("kokoro_supported"), bool)
        assert payload.get("kokoro_tier") in {"optimal", "compatible", "fallback_recommended"}


def test_bug18_tts_engine_ffmpeg_resolution_timeout_and_wav_fallback() -> None:
    assert callable(tts_engine._resolve_ffmpeg_exe)
    engine_src = (ROOT_DIR / "api" / "app" / "tts" / "engine.py").read_text(encoding="utf-8")
    assert "timeout=" in engine_src
    assert "imageio_ffmpeg" in engine_src

    # Verify _resolve_ffmpeg_exe returns None cleanly when both shutil.which & imageio_ffmpeg are absent
    with (
        patch.object(tts_engine.shutil, "which", return_value=None),
        patch.dict(sys.modules, {"imageio_ffmpeg": None}),
    ):
        assert tts_engine._resolve_ffmpeg_exe() is None

    # Verify pure-Python WAV bytes helper emits a valid RIFF/WAVE header
    wav_bytes = tts_engine._pcm_to_wav_bytes(b"\x00\x00" * 1600, 16000, channels=1)
    assert wav_bytes[:4] == b"RIFF"
    assert wav_bytes[8:12] == b"WAVE"
    assert len(wav_bytes) > 44

    # Verify _synthesize_supertonic_block_sync falls back to WAV when ffmpeg is absent
    import numpy as np

    chunks = [
        tts_engine.SentenceChunk(
            index=0,
            display_text="Hello wave optics.",
            text="Hello wave optics.",
            pause_after_ms=100,
        )
    ]
    fake_wav_arr = np.zeros(2400, dtype=np.float32)

    with (
        patch.object(tts_engine, "_resolve_ffmpeg_exe", return_value=None),
        patch.object(
            tts_engine,
            "_synthesize_supertonic_waveform_sync",
            return_value=(fake_wav_arr, 24000, 100.0, "M1"),
        ),
    ):
        audio_bytes, dur_ms, sents, _wt, _spoken = tts_engine._synthesize_supertonic_block_sync(
            chunks=chunks,
            voice_id="supertonic:M1",
            norm_lang="en",
            rate=1.0,
        )
    assert audio_bytes[:4] == b"RIFF"
    assert audio_bytes[8:12] == b"WAVE"
    assert dur_ms > 0
    assert len(sents) >= 1


# ---------------------------------------------------------------------------
# #20: Legacy duplicate installer removed
# ---------------------------------------------------------------------------


def test_bug20_legacy_installer_removed() -> None:
    assert not (ROOT_DIR / "installer" / "stemsense.iss").exists()


# ---------------------------------------------------------------------------
# #46: LAN RBAC & ephemeral teacher API token
# ---------------------------------------------------------------------------


def test_bug46_lan_rbac_and_student_audio_scoping(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    monkeypatch.setenv("STEMSENSE_EDITION", "teacher")
    monkeypatch.setenv("STEMSENSE_TEACHER_API_TOKEN", "test-secret-teacher-token-xyz")
    client = TestClient(app)

    # Trusted loopback teacher gets token in /api/v1/edition (including IPv4-mapped IPv6 XFF from Next.js proxy)
    ed_teacher = client.get("/api/v1/edition")
    assert ed_teacher.status_code == 200
    assert ed_teacher.json().get("teacher_api_token") == "test-secret-teacher-token-xyz"
    assert _get_teacher_api_token() == "test-secret-teacher-token-xyz"
    ed_mapped = client.get("/api/v1/edition", headers={"X-Forwarded-For": "::ffff:127.0.0.1"})
    assert ed_mapped.status_code == 200
    assert ed_mapped.json().get("teacher_api_token") == "test-secret-teacher-token-xyz"

    # Student origin :3001 does NOT get teacher_api_token
    ed_student_origin = client.get("/api/v1/edition", headers={"Origin": "http://127.0.0.1:3001"})
    assert ed_student_origin.status_code == 200
    assert "teacher_api_token" not in ed_student_origin.json()

    # Non-loopback X-Forwarded-For does NOT get teacher_api_token
    ed_lan = client.get("/api/v1/edition", headers={"X-Forwarded-For": "192.168.1.44"})
    assert ed_lan.status_code == 200
    assert "teacher_api_token" not in ed_lan.json()

    # Seed class, student enrollment, quiz, submission, and audio doubt as trusted teacher
    cls = client.post("/api/v1/classes", json={"name": "RBAC Class", "subject": "Physics"}).json()
    cid = cls["id"]
    join_code = cls["code"]

    join_res = client.post(
        f"/api/v1/classes/by-code/{join_code}/join",
        headers={"Origin": "http://127.0.0.1:3001"},
        json={"student_id": "stu-owner", "student_name": "Riya"},
    )
    assert join_res.status_code == 200

    quiz = client.post(
        f"/api/v1/classes/{cid}/quizzes",
        json={
            "title": "RBAC Quiz",
            "is_published": True,
            "questions": [{"question": "Q1?", "options": ["A", "B"], "correct_index": 0}],
        },
    ).json()
    sub = client.post(
        f"/api/v1/quizzes/{quiz['id']}/submit",
        headers={"Origin": "http://127.0.0.1:3001"},
        json={"student_id": "stu-owner", "student_name": "Riya", "answers": [0]},
    ).json()
    sub_id = sub["id"]

    fake_wav = tts_engine._pcm_to_wav_bytes(b"\x00\x00" * 800, 16000)
    doubt_res = client.post(
        "/api/v1/doubts/audio",
        headers={"Origin": "http://127.0.0.1:3001"},
        data={
            "class_id": cid,
            "student_id": "stu-owner",
            "student_name": "Riya",
            "question_text": "What is refraction?",
            "lang": "en",
        },
        files={"audio": ("doubt.wav", fake_wav, "audio/wav")},
    )
    assert doubt_res.status_code == 201, doubt_res.text
    doubt_id = doubt_res.json()["id"]

    # Student origin :3001 AND non-loopback X-Forwarded-For blocked (403) on ALL teacher-only endpoints
    forbidden_headers_list = [
        {"Origin": "http://127.0.0.1:3001"},
        {"X-Forwarded-For": "10.0.0.25"},
    ]
    for bad_headers in forbidden_headers_list:
        assert client.get("/api/v1/classes", headers=bad_headers).status_code == 403
        assert client.get(f"/api/v1/classes/{cid}/gradebook.csv", headers=bad_headers).status_code == 403
        assert client.delete(f"/api/v1/classes/{cid}", headers=bad_headers).status_code == 403
        assert (
            client.patch(
                f"/api/v1/submissions/{sub_id}/grade",
                headers=bad_headers,
                json={"score": 100},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/doubts/{doubt_id}/reply",
                headers=bad_headers,
                data={"reply_text": "unauthorized"},
            ).status_code
            == 403
        )
        assert client.get("/api/v1/doubts", headers=bad_headers).status_code == 403
        assert (
            client.put(
                "/api/v1/profile",
                headers=bad_headers,
                json={"display_name": "Hacker", "role": "teacher"},
            ).status_code
            == 403
        )

    # Valid X-STEMSense-Teacher-Token bypasses Origin/XFF restriction and returns 200
    tok_headers = {
        "Origin": "http://127.0.0.1:3001",
        "X-STEMSense-Teacher-Token": "test-secret-teacher-token-xyz",
    }
    assert client.get("/api/v1/classes", headers=tok_headers).status_code == 200
    assert client.get(f"/api/v1/classes/{cid}/gradebook.csv", headers=tok_headers).status_code == 200
    assert client.get("/api/v1/doubts", headers=tok_headers).status_code == 200
    assert client.get(f"/api/v1/doubts/{doubt_id}/audio/question", headers=tok_headers).status_code == 200

    # Student endpoints succeed on :3001 origin
    s_headers = {"Origin": "http://127.0.0.1:3001"}
    stu_classes = client.get("/api/v1/students/stu-owner/classes", headers=s_headers)
    assert stu_classes.status_code == 200
    assert [c["id"] for c in stu_classes.json()["classes"]] == [cid]

    assert client.get("/api/v1/students/stu-owner/work", headers=s_headers).status_code == 200
    assert (
        client.get(
            f"/api/v1/doubts/{doubt_id}/audio/question",
            params={"student_id": "stu-owner"},
            headers=s_headers,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/doubts/{doubt_id}/audio/question",
            params={"student_id": "stu-other"},
            headers=s_headers,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/doubts/{doubt_id}/audio/question",
            headers=s_headers,
        ).status_code
        == 403
    )

    # On Student edition, loopback :3001 self-profile is allowed, while non-loopback XFF remains 403
    monkeypatch.setenv("STEMSENSE_EDITION", "student")
    assert client.get("/api/v1/profile", headers=s_headers).status_code == 200
    assert (
        client.put(
            "/api/v1/profile",
            headers=s_headers,
            json={"display_name": "Riya", "role": "student"},
        ).status_code
        == 200
    )
    assert client.get("/api/v1/profile", headers={"X-Forwarded-For": "10.0.0.25"}).status_code == 403
    monkeypatch.setenv("STEMSENSE_EDITION", "teacher")


# ---------------------------------------------------------------------------
# #28: Startup clears stale active_room_code pointers
# ---------------------------------------------------------------------------


def test_bug28_clear_all_active_rooms_on_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = _isolate_dbs(tmp_path, monkeypatch)
    cls = create_class(name="Stale Room Class", db_path=db_path)
    set_class_active_room(cls["id"], "9876", db_path=db_path)

    with TestClient(app) as client:
        res = client.get(f"/api/v1/classes/by-code/{cls['code']}")
        assert res.status_code == 200
        assert res.json()["active_room_code"] is None

    # Direct helper check
    set_class_active_room(cls["id"], "5432", db_path=db_path)
    assert clear_all_active_rooms(db_path=db_path) == 1


# ---------------------------------------------------------------------------
# #24 & #32: Gradebook includes graded assignment_submissions; work deduplicates
# ---------------------------------------------------------------------------


def test_bug24_gradebook_includes_graded_text_assignments_and_bug32_dedup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = _isolate_dbs(tmp_path, monkeypatch)
    client = TestClient(app)

    cls = client.post("/api/v1/classes", json={"name": "Gradebook Sweep", "subject": "Math"}).json()
    cid = cls["id"]
    client.post(
        f"/api/v1/classes/by-code/{cls['code']}/join",
        json={"student_id": "stu-gb", "student_name": "Kiran"},
    )

    # Create a text assignment, submit, and grade it
    asg_text = client.post(
        f"/api/v1/classes/{cid}/assignments",
        json={"title": "Lab Report", "description": "Write observations"},
    ).json()
    sub_res = client.post(
        f"/api/v1/assignments/{asg_text['id']}/submit",
        json={"student_id": "stu-gb", "student_name": "Kiran", "text_content": "Observed fringes."},
    )
    assert sub_res.status_code == 201, sub_res.text
    tsub_id = sub_res.json()["id"]

    grade_res = client.post(
        f"/api/v1/assignments/{asg_text['id']}/submissions/{tsub_id}/grade",
        json={"score": 88, "feedback": "Well explained"},
    )
    assert grade_res.status_code == 200, grade_res.text

    gb = get_class_gradebook(cid, db_path=db_path)
    cell = gb["matrix"]["stu-gb"].get(f"assignment:{asg_text['id']}")
    assert cell is not None
    assert cell["score"] == 88
    assert cell["max_score"] == 100.0
    assert gb["student_averages"]["stu-gb"] == pytest.approx(88.0)

    # #43: Resubmitting an already-graded text assignment returns HTTP 409
    resub_res = client.post(
        f"/api/v1/assignments/{asg_text['id']}/submit",
        json={"student_id": "stu-gb", "student_name": "Kiran", "text_content": "Tampered answer"},
    )
    assert resub_res.status_code == 409
    with pytest.raises(PermissionError):
        submit_assignment_text(
            assignment_id=asg_text["id"],
            student_id="stu-gb",
            student_name="Kiran",
            text_content="Tampered",
            db_path=db_path,
        )

    # #32: Published quiz linked to an assignment emits only ONE card in list_student_work()
    quiz = client.post(
        f"/api/v1/classes/{cid}/quizzes",
        json={
            "title": "Linked Quiz",
            "is_published": True,
            "questions": [{"question": "2+2?", "options": ["3", "4"], "correct_index": 1}],
        },
    ).json()
    client.post(
        f"/api/v1/classes/{cid}/assignments",
        json={
            "title": "Linked Quiz Assignment",
            "description": "Complete before Friday",
            "quiz_id": quiz["id"],
            "due_at": "2027-02-01",
        },
    )
    items = list_student_work("stu-gb", db_path=db_path)["items"]
    linked = [it for it in items if it.get("quiz_id") == quiz["id"]]
    assert len(linked) == 1
    assert linked[0]["kind"] == "quiz"
    assert linked[0]["due_at"] == "2027-02-01"
    assert linked[0]["description"] == "Complete before Friday"


# ---------------------------------------------------------------------------
# #35: import-html TTL cache & GET /api/v1/sessions/imported/{import_id}
# ---------------------------------------------------------------------------


def test_bug35_import_html_roundtrip_and_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    client = TestClient(app)

    html = "<html><head><title>Optics Note</title></head><body><h1>Wave Optics</h1><p>Interference occurs.</p></body></html>"
    imp_res = client.post(
        "/api/v1/sessions/import-html",
        json={"title": "Optics Note", "html": html, "url": "https://example.com/optics", "lang": "en"},
    )
    assert imp_res.status_code == 200, imp_res.text
    imp_id = imp_res.json().get("import_id")
    assert imp_id

    get_res = client.get(f"/api/v1/sessions/imported/{imp_id}")
    assert get_res.status_code == 200, get_res.text
    assert get_res.json()["import_id"] == imp_id
    assert "Optics Note" in get_res.json()["title"] or "optics" in get_res.json()["document_name"].lower()

    assert client.get("/api/v1/sessions/imported/deadbeefdeadbeefdeadbeef").status_code == 404


# ---------------------------------------------------------------------------
# #37: _transcribe_audio_safe rotates Groq keys
# ---------------------------------------------------------------------------


def test_bug37_transcribe_audio_safe_rotates_groq_keys(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    audio_file = tmp_path / "sample.wav"
    audio_file.write_bytes(tts_engine._pcm_to_wav_bytes(b"\x00\x00" * 400, 16000))

    attempted_keys: list[str] = []

    class _FakeRateLimitError(Exception):
        status_code = 429

    class _FakeClient:
        def __init__(self, api_key: str, **_kwargs: object) -> None:
            self.api_key = api_key
            attempted_keys.append(api_key)
            self.audio = SimpleNamespace(transcriptions=SimpleNamespace(create=self._create))

        async def _create(self, **_kwargs: object) -> object:
            if self.api_key == "key-one":
                raise _FakeRateLimitError("Rate limit 429")
            return SimpleNamespace(text="Rotated transcript ok")

        async def close(self) -> None:
            return None

    fake_cfg = SimpleNamespace(GROQ_API_KEY="key-one", GROQ_API_KEYS="key-one,key-two")
    marked: list[str] = []
    with (
        patch("api.app.routes_lms.get_settings", return_value=fake_cfg),
        patch("api.app.routes_lms.available_keys", return_value=["key-one", "key-two"]),
        patch("api.app.routes_lms.is_pool_rotation_error", return_value=True),
        patch("api.app.routes_lms.mark_key_error", side_effect=lambda k, _m, _e: marked.append(k)),
        patch.dict(sys.modules, {"groq": SimpleNamespace(AsyncGroq=_FakeClient)}),
    ):
        transcript = asyncio.run(_transcribe_audio_safe(audio_file, lang="en"))

    assert attempted_keys == ["key-one", "key-two"]
    assert marked == ["key-one"]
    assert transcript == "Rotated transcript ok"


# ---------------------------------------------------------------------------
# #38: reply_to_doubt_endpoint unlinks orphan audio on 404
# ---------------------------------------------------------------------------


def test_bug38_reply_to_missing_doubt_unlinks_orphan_audio(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    media_dir = tmp_path / "media"
    client = TestClient(app)

    fake_wav = tts_engine._pcm_to_wav_bytes(b"\x00\x00" * 400, 16000)
    res = client.post(
        "/api/v1/doubts/does-not-exist-id/reply",
        data={"reply_text": "orphan reply"},
        files={"audio": ("reply.wav", fake_wav, "audio/wav")},
    )
    assert res.status_code == 404
    assert list(media_dir.iterdir()) == []


# ---------------------------------------------------------------------------
# #40: db.py closes connections cleanly & backup_database respects STEMSENSE_DB_PATH
# ---------------------------------------------------------------------------


def test_bug40_db_closes_connections_and_backup_respects_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "custom_env.db"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_path))

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", ResourceWarning)
        app_db.init_db()
        user = app_db.register_user("u1@example.com", "StrongPass!123", "User One")
        uid = user["user"]["id"]
        app_db.save_preferences(uid, {"font_scale": 1.2})
        prefs = app_db.get_preferences(uid)
        assert prefs["preferences"]["font_scale"] == 1.2
        info = app_db.backup_database()
        gc.collect()

    assert Path(db_path.parent / "backups" / info["backup_file"]).exists()
    assert info["size_bytes"] > 0
    db_res_warnings = [w for w in caught if issubclass(w.category, ResourceWarning) and "database" in str(w.message).lower()]
    assert db_res_warnings == []


# ---------------------------------------------------------------------------
# #41: pipeline.py prunes _PAGE_LOCKS on delete_session
# ---------------------------------------------------------------------------


def test_bug41_pipeline_prunes_page_locks(tmp_path: Path) -> None:
    sid = "sess_prune_test_123"
    session_dir = tmp_path / sid
    session_dir.mkdir(parents=True, exist_ok=True)
    fake_settings = SimpleNamespace(TEMP_DIR=tmp_path)

    pipeline_mod._get_page_lock(sid, 1)
    pipeline_mod._get_page_lock(sid, 2)
    assert (sid, 1) in pipeline_mod._PAGE_LOCKS
    assert (sid, 2) in pipeline_mod._PAGE_LOCKS

    assert pipeline_mod.delete_session(sid, settings_obj=fake_settings) is True  # type: ignore[arg-type]
    assert (sid, 1) not in pipeline_mod._PAGE_LOCKS
    assert (sid, 2) not in pipeline_mod._PAGE_LOCKS


# ---------------------------------------------------------------------------
# #44: Bounded uploads return HTTP 413
# ---------------------------------------------------------------------------


def test_bug44_bounded_uploads_return_413(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    client = TestClient(app)

    # Lower cap temporarily via monkeypatch to avoid allocating 51 MB in test RAM
    monkeypatch.setattr("api.app.main.MAX_DOCUMENT_UPLOAD_BYTES", 1024)
    monkeypatch.setattr("api.app.main.MAX_STT_UPLOAD_BYTES", 512)
    monkeypatch.setattr("api.app.routes_parity.MAX_IMPORT_FILE_BYTES", 1024)
    assert MAX_DOCUMENT_UPLOAD_BYTES == 50 * 1024 * 1024
    assert MAX_STT_UPLOAD_BYTES == 25 * 1024 * 1024

    r1 = client.post(
        "/api/v1/sessions/upload",
        files={"file": ("big.pdf", b"%PDF-" + b"x" * 2048, "application/pdf")},
    )
    assert r1.status_code == 413

    r2 = client.post(
        "/api/v1/stt/transcribe",
        files={"file": ("big.wav", b"RIFF" + b"x" * 1024, "audio/wav")},
    )
    assert r2.status_code == 413

    r3 = client.post(
        "/api/v1/sessions/import-file",
        files={"file": ("big.html", b"<p>" + b"a" * 2048 + b"</p>", "text/html")},
    )
    assert r3.status_code == 413


# ---------------------------------------------------------------------------
# #45: rooms.py prevents student_id double-voting on reconnect & rejects bad SDP/ICE
# ---------------------------------------------------------------------------


def test_bug45_rooms_prevents_student_id_double_vote_and_rejects_bad_webrtc(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _isolate_dbs(tmp_path, monkeypatch)
    client = TestClient(app)

    room_res = client.post("/api/rooms", json={"title": "Vote & ICE Room"})
    assert room_res.status_code in {200, 201}, room_res.text
    room = room_res.json()
    code = room["code"]
    token = room["teacher_token"]

    with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
        _receive_until_type(tws, "state_sync")

        with client.websocket_connect(f"/ws/rooms/{code}?role=student&name=Asha&student_id=stu-vote-1") as sws1:
            s1_state = _receive_until_type(sws1, "state_sync")
            peer1_id = s1_state.get("peer_id")

            # Push a quiz
            tws.send_json(
                {
                    "type": "push_quiz",
                    "quiz": {
                        "id": "qz-vote-1",
                        "question": "Unit of force?",
                        "options": ["Newton", "Joule"],
                        "correct_index": 0,
                    },
                }
            )
            _receive_until_type(sws1, "quiz_pushed")
            _receive_until_type(tws, "quiz_pushed")

            # Malformed SDP offer & malformed ICE candidate rejected with error
            sws1.send_json({"type": "rtc_offer", "target_peer_id": peer1_id, "sdp": "not-a-dict"})
            err1 = _receive_until_type(sws1, "error")
            assert "sdp" in err1["message"].lower() or "invalid" in err1["message"].lower()

            sws1.send_json({"type": "rtc_ice", "target_peer_id": peer1_id, "candidate": {"bad": 123}})
            err2 = _receive_until_type(sws1, "error")
            assert "ice" in err2["message"].lower() or "candidate" in err2["message"].lower() or "invalid" in err2["message"].lower()

            # First vote counted
            sws1.send_json(
                {
                    "type": "quiz_answer",
                    "quiz_id": "qz-vote-1",
                    "selected_index": 0,
                    "correct": True,
                    "student_id": "stu-vote-1",
                }
            )
            ack1 = _receive_until_type(sws1, "ack")
            assert ack1.get("duplicate") is False
            tally1 = _receive_until_type(tws, "tally_update")
            while tally1["quiz_answered_count"] == 0:
                tally1 = _receive_until_type(tws, "tally_update")
            assert tally1["quiz_answered_count"] == 1
            assert tally1["quiz_correct_count"] == 1

        # Reconnect with SAME student_id on a brand new socket and try voting again
        with client.websocket_connect(f"/ws/rooms/{code}?role=student&name=Asha&student_id=stu-vote-1") as sws2:
            _receive_until_type(sws2, "state_sync")
            sws2.send_json(
                {
                    "type": "quiz_answer",
                    "quiz_id": "qz-vote-1",
                    "selected_index": 0,
                    "correct": True,
                    "student_id": "stu-vote-1",
                }
            )
            ack2 = _receive_until_type(sws2, "ack")
            assert ack2.get("duplicate") is True

        # Confirm tally stayed at 1 via room status
        st = client.get(f"/api/rooms/{code}").json()
        assert st.get("quiz_answered_count", 1) == 1
