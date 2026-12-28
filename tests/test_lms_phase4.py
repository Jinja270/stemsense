"""Tests for Phase 4 LMS: offline study notes generator/export, validated audio doubt uploads, teacher replies, and media containment."""

from __future__ import annotations

import tempfile
import uuid
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from api.app.main import app


def _make_class(client: TestClient, name: str = "Phase 4 Physics") -> dict:
    resp = client.post(
        "/api/v1/classes",
        json={"name": name, "subject": "Physics", "teacher_name": "Ms. Rao"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _fake_wav_bytes(extra: bytes = b"") -> bytes:
    return b"RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00" + extra


def test_study_notes_offline_json_multipart_export_and_delete(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase4_notes.db"
    media_dir = tmp_path / "doubt_audio"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    monkeypatch.setenv("STEMSENSE_MEDIA_DIR", str(media_dir))
    monkeypatch.setenv("GROQ_API_KEY", "")
    client = TestClient(app)

    cls = _make_class(client)

    # 1. JSON text-only study note generation (offline deterministic fallback)
    r_json = client.post(
        "/api/v1/study-notes/generate",
        json={
            "class_id": cls["id"],
            "doc_id": "demo",
            "doc_title": "NCERT Wave Optics",
            "page_number": 3,
            "block_id": "p3_b01",
            "section_title": "Huygens Principle",
            "textbook_context": "Every point on a wavefront acts as a source of secondary wavelets.",
            "transcript_text": "Secondary wavelets spread out in all directions at the speed of the wave.",
            "lang": "en",
        },
    )
    assert r_json.status_code == 201, r_json.text
    note1 = r_json.json()
    n1_id = note1["id"]
    assert note1["section_title"] == "Huygens Principle"
    assert isinstance(note1["summary_md"], str) and len(note1["summary_md"]) > 0
    assert isinstance(note1["key_points"], list)

    # 2. Multipart audio upload study note generation (offline fallback)
    r_mp = client.post(
        "/api/v1/study-notes/generate",
        data={
            "class_id": cls["id"],
            "doc_id": "demo",
            "section_title": "Interference",
            "textbook_context": "Constructive interference occurs when path difference is n*lambda.",
            "lang": "en",
        },
        files={"audio": ("lesson.wav", _fake_wav_bytes(), "audio/wav")},
    )
    assert r_mp.status_code == 201, r_mp.text
    note2 = r_mp.json()
    assert note2["section_title"] == "Interference"
    assert isinstance(note2["summary_md"], str) and len(note2["summary_md"]) > 0

    # List notes filtered by class_id
    listed = client.get(f"/api/v1/study-notes?class_id={cls['id']}")
    assert listed.status_code == 200
    note_ids = [n["id"] for n in listed.json()["notes"]]
    assert n1_id in note_ids and note2["id"] in note_ids

    # Export markdown
    exp = client.get(f"/api/v1/study-notes/{n1_id}/export.md")
    assert exp.status_code == 200
    assert "text/markdown" in exp.headers["content-type"]
    assert "Huygens Principle" in exp.text
    assert client.get("/api/v1/study-notes/missing-note/export.md").status_code == 404

    # Delete note
    del_resp = client.delete(f"/api/v1/study-notes/{n1_id}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True, "id": n1_id}
    assert client.delete(f"/api/v1/study-notes/{n1_id}").status_code == 404


def test_audio_doubts_upload_security_containment_and_replies(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "phase4_doubts.db"
    media_dir = tmp_path / "doubt_audio"
    monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
    monkeypatch.setenv("STEMSENSE_MEDIA_DIR", str(media_dir))
    monkeypatch.setenv("GROQ_API_KEY", "")
    client = TestClient(app)

    cls = _make_class(client)
    cid = cls["id"]

    # 422 when both question_text and audio are empty
    assert (
        client.post(
            "/api/v1/doubts/audio",
            data={"class_id": cid, "student_id": "stu-1", "student_name": "Asha", "question_text": "   "},
        ).status_code
        == 422
    )

    # 400/422 on non-audio extension
    bad_ext = client.post(
        "/api/v1/doubts/audio",
        data={"class_id": cid, "student_id": "stu-1", "student_name": "Asha"},
        files={"audio": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad_ext.status_code in {400, 422}, bad_ext.text

    # 413 on oversized upload (>10 MB)
    oversized = client.post(
        "/api/v1/doubts/audio",
        data={"class_id": cid, "student_id": "stu-1", "student_name": "Asha"},
        files={"audio": ("huge.wav", b"0" * (10 * 1024 * 1024 + 1024), "audio/wav")},
    )
    assert oversized.status_code == 413, oversized.text

    # Valid voice doubt with sneaky path-traversal filename -> neutralized to UUID filename
    d_voice = client.post(
        "/api/v1/doubts/audio",
        data={
            "class_id": cid,
            "student_id": "stu-1",
            "student_name": "Asha",
            "mode": "async",
            "doc_id": "demo",
            "page_number": "3",
            "ai_attempt": "Waves add algebraically.",
        },
        files={"audio": ("../../etc/passwd.wav", _fake_wav_bytes(), "audio/wav")},
    )
    assert d_voice.status_code == 201, d_voice.text
    dv = d_voice.json()
    d_id = dv["id"]
    assert dv["question_audio_url"] == f"/api/v1/doubts/{d_id}/audio/question"

    # Saved file strictly inside media_dir with UUID stem
    saved_files = list(media_dir.iterdir())
    assert len(saved_files) == 1
    assert saved_files[0].resolve().is_relative_to(media_dir.resolve())
    uuid.UUID(saved_files[0].stem)  # raises if not valid UUID

    # Serve question audio back safely; reject invalid kind / missing doubt
    audio_resp = client.get(f"/api/v1/doubts/{d_id}/audio/question")
    assert audio_resp.status_code == 200
    assert audio_resp.content.startswith(b"RIFF")
    assert client.get(f"/api/v1/doubts/{d_id}/audio/badkind").status_code == 404
    assert client.get("/api/v1/doubts/nonexistent/audio/question").status_code == 404

    # Reply 1: audio-only (offline transcript fallback)
    r_audio = client.post(
        f"/api/v1/doubts/{d_id}/reply",
        data={"lang": "en"},
        files={"audio": ("reply.wav", _fake_wav_bytes(b"reply"), "audio/wav")},
    )
    assert r_audio.status_code == 200, r_audio.text
    ra = r_audio.json()
    assert ra["status"] == "answered"
    assert ra["reply_audio_url"] == f"/api/v1/doubts/{d_id}/audio/reply"
    assert client.get(f"/api/v1/doubts/{d_id}/audio/reply").status_code == 200

    # Reply 2: text-only on a second doubt
    d_text = client.post(
        "/api/v1/doubts/audio",
        data={"class_id": cid, "student_id": "stu-1", "student_name": "Asha", "question_text": "What is phase?"},
    ).json()
    r_text = client.post(
        f"/api/v1/doubts/{d_text['id']}/reply",
        data={"reply_text": "Phase is the position in a wave cycle."},
    )
    assert r_text.status_code == 200
    assert r_text.json()["status"] == "answered"
    assert r_text.json()["reply_text"] == "Phase is the position in a wave cycle."

    # Reply 3: combined text + audio on a third doubt
    d_both = client.post(
        "/api/v1/doubts/audio",
        data={"class_id": cid, "student_id": "stu-1", "student_name": "Asha", "question_text": "Explain diffraction."},
    ).json()
    r_both = client.post(
        f"/api/v1/doubts/{d_both['id']}/reply",
        data={"reply_text": "Bending around apertures."},
        files={"audio": ("both.wav", _fake_wav_bytes(b"both"), "audio/wav")},
    )
    assert r_both.status_code == 200
    assert r_both.json()["reply_text"] == "Bending around apertures."
    assert r_both.json()["reply_audio_url"] is not None

    # Empty reply -> 422; unknown doubt -> 404
    assert client.post(f"/api/v1/doubts/{d_both['id']}/reply", data={"reply_text": "  "}).status_code == 422
    assert client.post("/api/v1/doubts/missing/reply", data={"reply_text": "hi"}).status_code == 404

    # Student doubts & teacher global inbox queries
    stu_doubts = client.get("/api/v1/students/stu-1/doubts").json()["doubts"]
    assert len(stu_doubts) == 3
    inbox = client.get(f"/api/v1/doubts?class_id={cid}&status=answered").json()["doubts"]
    assert len(inbox) == 3


def test_phase4_temp_dir_cleanup_zero_winerror32(monkeypatch: pytest.MonkeyPatch) -> None:
    with tempfile.TemporaryDirectory() as td:
        db_file = Path(td) / "phase4_cleanup.db"
        media_dir = Path(td) / "media"
        monkeypatch.setenv("STEMSENSE_DB_PATH", str(db_file))
        monkeypatch.setenv("STEMSENSE_MEDIA_DIR", str(media_dir))
        monkeypatch.setenv("GROQ_API_KEY", "")
        client = TestClient(app)

        cls = _make_class(client)
        n = client.post(
            "/api/v1/study-notes/generate",
            json={"class_id": cls["id"], "section_title": "Cleanup Note", "transcript_text": "Short note."},
        ).json()
        assert client.get(f"/api/v1/study-notes/{n['id']}/export.md").status_code == 200
        assert client.delete(f"/api/v1/study-notes/{n['id']}").status_code == 200
        d = client.post(
            "/api/v1/doubts/audio",
            data={"class_id": cls["id"], "student_id": "s1", "student_name": "S1", "question_text": "Q?"},
        ).json()
        assert client.post(f"/api/v1/doubts/{d['id']}/reply", data={"reply_text": "A."}).status_code == 200
        assert client.delete(f"/api/v1/classes/{cls['id']}").status_code == 200
