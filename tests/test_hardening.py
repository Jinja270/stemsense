"""Adversarial red-team hardening tests for STEMSense.

Probes:
- Classroom Sync WebSocket security, non-ASCII tokens, malformed/oversized/binary frames,
  privilege escalation, mid-broadcast dead-socket pruning, TTL expiry, and room cap.
- Document ingest resilience: 0-byte files, fake PDFs, encrypted PDFs, path-traversal
  filenames, encrypted/corrupt ZIP archives, and HTML import title traversal.
- XSS & XML sanitization across tactile SVG export, MathML conversion, HTML import,
  and Classroom Sync payloads.
- Fresh-clone 100% offline parity: zero ONNX weights, STEMSENSE_DISABLE_YOLO=1,
  unavailable Supertonic 3 & Kokoro weights, and no API keys.
"""

from __future__ import annotations

import asyncio
import io
from pathlib import Path
from typing import Any
import xml.etree.ElementTree as ET
import zipfile
import zlib

from fastapi.testclient import TestClient
import pymupdf
import pytest
from starlette.websockets import WebSocketDisconnect

from api.app.config import Settings, get_settings
from api.app.ingest.layout import clear_onnx_detector_cache, detect_page_layout
from api.app.ingest.normalize import normalize_pdf
from api.app.main import app, get_tts_dependencies
from api.app.rooms import (
    MAX_WS_MESSAGE_BYTES,
    WS_CLOSE_UNAUTHORIZED,
    ClassroomRoomManager,
)
from api.app.tts import engine as tts_engine


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_text_pdf(text: str = "F = ma\nE = mc^2") -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=420, height=560)
    page.insert_text((48, 80), text)
    data = doc.tobytes()
    doc.close()
    return data


def _make_encrypted_pdf() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=400, height=500)
    page.insert_text((40, 80), "Secret STEM exam")
    data = doc.tobytes(
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        user_pw="user123",
        owner_pw="owner456",
    )
    doc.close()
    return data


def _receive_until_type(ws: Any, target_type: str, max_messages: int = 12) -> dict[str, Any]:
    seen: list[str] = []
    for _ in range(max_messages):
        msg = ws.receive_json()
        mtype = str(msg.get("type"))
        seen.append(mtype)
        if mtype == target_type:
            return msg
    raise AssertionError(f"Expected {target_type!r}, saw {seen!r}")


def _create_room(client: TestClient, **kwargs: Any) -> dict[str, Any]:
    resp = client.post("/api/rooms", **kwargs)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _end_room(client: TestClient, code: str, token: str) -> None:
    try:
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as ws:
            _receive_until_type(ws, "state_sync")
            ws.send_json({"type": "end_room"})
            _receive_until_type(ws, "room_ended")
    except Exception:
        pass


class _FakeWebSocket:
    def __init__(self, *, fail_send: bool = False) -> None:
        self.fail_send = fail_send
        self.sent: list[dict[str, Any]] = []
        self.closed_codes: list[int] = []

    async def send_json(self, message: dict[str, Any]) -> None:
        if self.fail_send:
            raise RuntimeError("Simulated broken socket mid-broadcast")
        self.sent.append(message)

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed_codes.append(code)


def _make_corrupt_deflate_docx() -> bytes:
    """Create a ZIP container whose word/document.xml has corrupted deflate bytes."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", "<w:document/>")
    raw = bytearray(buf.getvalue())
    # Corrupt compressed payload bytes inside the first local file entry.
    marker = b"word/document.xml"
    idx = raw.find(marker)
    assert idx != -1
    payload_start = idx + len(marker)
    if payload_start + 3 < len(raw):
        raw[payload_start] ^= 0xFF
        raw[payload_start + 1] ^= 0xAA
        raw[payload_start + 2] ^= 0x55
    return bytes(raw)


def _make_fake_encrypted_zip_docx() -> bytes:
    """Create a ZIP claiming general-purpose bit 0 (encrypted) on word/document.xml."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        zf.writestr("word/document.xml", "<w:document/>")
    raw = bytearray(buf.getvalue())
    # Set bit 0 (encrypted flag) in local file header (offset 6) and central directory header.
    raw[6] |= 0x01
    cd_idx = raw.find(b"PK\x01\x02")
    assert cd_idx != -1
    raw[cd_idx + 8] |= 0x01
    return bytes(raw)


def _make_zip_bomb_docx() -> bytes:
    """Create a DOCX containing a highly compressible fake media image (> 10MB uncompressed)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>",
        )
        zf.writestr("word/media/bomb.png", b"\x00" * 12_000_000)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Classroom WebSocket Stress & Security
# ---------------------------------------------------------------------------

def test_ws_malformed_and_oversized_frames_stay_alive() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code, token = created["code"], created["teacher_token"]
    try:
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as ws:
            _receive_until_type(ws, "state_sync")
            _receive_until_type(ws, "tally_update")

            for bad_frame in ("not-json{{{", "[]", "123", '"str"', "{}", '{"type": 42}'):
                ws.send_text(bad_frame)
                err = ws.receive_json()
                assert err["type"] == "error"

            # ASCII oversized frame
            ws.send_text("x" * (MAX_WS_MESSAGE_BYTES + 10))
            assert ws.receive_json()["type"] == "error"

            # Multi-byte UTF-8 frame: len(str) < cap, len(utf8) > cap
            utf8_payload = "क" * ((MAX_WS_MESSAGE_BYTES // 3) + 100)
            assert len(utf8_payload) < MAX_WS_MESSAGE_BYTES
            assert len(utf8_payload.encode("utf-8")) > MAX_WS_MESSAGE_BYTES
            ws.send_text(utf8_payload)
            assert ws.receive_json()["type"] == "error"

            # Connection must still respond cleanly to ping
            ws.send_json({"type": "ping"})
            assert ws.receive_json() == {"type": "pong"}
    finally:
        _end_room(client, code, token)


def test_ws_non_ascii_teacher_token_returns_4403_not_crash() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code, token = created["code"], created["teacher_token"]
    try:
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token=h%C3%A9llo%E2%9C%93") as ws:
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_json()
            assert exc_info.value.code == WS_CLOSE_UNAUTHORIZED
    finally:
        _end_room(client, code, token)


def test_ws_student_cannot_broadcast_or_end_room() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code, token = created["code"], created["teacher_token"]
    try:
        with client.websocket_connect(f"/ws/rooms/{code}?role=student") as sws:
            _receive_until_type(sws, "state_sync")
            for forbidden in (
                {"type": "sync_state", "page": 99},
                {
                    "type": "push_quiz",
                    "quiz": {"question": "Hack?", "options": ["Yes", "No"], "correct_index": 0},
                },
                {"type": "clear_repeat_pings"},
                {"type": "end_room"},
            ):
                sws.send_json(forbidden)
                resp = sws.receive_json()
                assert resp["type"] == "error"
                assert "unauthorized" in resp["message"].lower()

        pub = client.get(f"/api/rooms/{code}").json()
        assert pub["state"]["page"] is None
        assert pub["state"]["pushed_quiz"] is None
    finally:
        _end_room(client, code, token)


def test_ws_dead_sockets_prune_mid_broadcast_and_room_caps() -> None:
    async def _run() -> None:
        mgr = ClassroomRoomManager(ttl_seconds=0.05, max_rooms=2)
        r1 = await mgr.create_room()
        await mgr.create_room()

        # Max-room cap enforced
        with pytest.raises(RuntimeError):
            await mgr.create_room()

        code = r1["code"]
        room = mgr._rooms[code]
        dead_student = _FakeWebSocket(fail_send=True)
        alive_student = _FakeWebSocket(fail_send=False)
        dead_teacher = _FakeWebSocket(fail_send=True)
        alive_teacher = _FakeWebSocket(fail_send=False)

        room.student_sockets["s_dead"] = dead_student  # type: ignore[assignment]
        room.student_sockets["s_alive"] = alive_student  # type: ignore[assignment]
        room.quiz_answered_conn_ids.add("s_dead")
        room.teacher_sockets["t_dead"] = dead_teacher  # type: ignore[assignment]
        room.teacher_sockets["t_alive"] = alive_teacher  # type: ignore[assignment]

        await mgr._broadcast_and_prune(
            code,
            teachers=True,
            students=True,
            message={"type": "state_sync", "code": code, "state": {}},
        )

        # Dead sockets and their quiz tracking must be pruned cleanly; alive receive message
        assert "s_dead" not in room.student_sockets
        assert "s_dead" not in room.quiz_answered_conn_ids
        assert "t_dead" not in room.teacher_sockets
        assert "s_alive" in room.student_sockets
        assert "t_alive" in room.teacher_sockets
        assert len(alive_student.sent) == 1
        assert alive_teacher.sent[0]["type"] == "state_sync"
        assert alive_teacher.sent[1]["type"] == "tally_update"
        assert alive_teacher.sent[1]["student_count"] == 1

        # TTL expiry cleanup closes remaining sockets and frees capacity
        await asyncio.sleep(0.08)
        expired_count = await mgr.cleanup_expired()
        assert expired_count == 2
        assert len(mgr._rooms) == 0
        assert alive_student.closed_codes == [1000]
        assert alive_teacher.closed_codes == [1000]

        r3 = await mgr.create_room()
        assert r3["code"]

    asyncio.run(_run())


def test_ws_origin_host_rejects_injection_payloads() -> None:
    client = TestClient(app)
    for bad_host in (
        "evil.com/<script>alert(1)</script>",
        "javascript:alert(1)",
        "127.0.0.1:99999",
        "127.0.0.1:0",
        "127.0.0.1\r\nX-Injected: 1",
    ):
        created = _create_room(client, json={"origin_host": bad_host})
        try:
            assert created["join_url"].startswith("http://127.0.0.1:3000/?room=") or (
                created["join_url"].startswith(f"http://{created['lan_ip']}:3000/?room=")
            )
            assert "<script" not in created["join_url"].lower()
            assert "\r" not in created["join_url"]
        finally:
            _end_room(client, created["code"], created["teacher_token"])


# ---------------------------------------------------------------------------
# 2. Document Ingest Resilience
# ---------------------------------------------------------------------------

def test_ingest_zero_byte_corrupt_and_encrypted_pdfs_return_clean_4xx(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path / "sessions")
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)
        cases = [
            ("empty.pdf", b"", "application/pdf"),
            ("corrupt.pdf", b"not a pdf at all", "application/pdf"),
            ("truncated.pdf", b"%PDF-1.7\ngarbage", "application/pdf"),
            ("encrypted.pdf", _make_encrypted_pdf(), "application/pdf"),
            ("../../etc/passwd", b"root:x:0:0", "application/octet-stream"),
        ]
        for fname, content, mime in cases:
            for endpoint in ("/api/v1/sessions/upload", "/api/v1/analyze"):
                resp = client.post(endpoint, files={"file": (fname, content, mime)})
                assert 400 <= resp.status_code < 500, f"{endpoint} {fname} -> {resp.status_code}: {resp.text}"
                assert "detail" in resp.json()

        # Multi-format endpoint: 0-byte, corrupt deflate, encrypted ZIP, bad extension
        for fname, content in (
            ("empty.txt", b""),
            ("corrupt.docx", b"not a zip file"),
            ("corrupt_deflate.docx", _make_corrupt_deflate_docx()),
            ("encrypted.docx", _make_fake_encrypted_zip_docx()),
            ("../../etc/passwd", b"nope"),
        ):
            resp = client.post(
                "/api/v1/sessions/import-file",
                files={"file": (fname, content, "application/octet-stream")},
            )
            assert 400 <= resp.status_code < 500, f"import-file {fname} -> {resp.status_code}: {resp.text}"
            assert "detail" in resp.json()
    finally:
        app.dependency_overrides.clear()


def test_ingest_path_traversal_filenames_are_sanitized(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path / "sessions")
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)
        pdf_bytes = _make_text_pdf()

        for raw_name in ("../../etc/passwd.pdf", "..\\..\\windows\\system32\\evil.pdf"):
            resp = client.post(
                "/api/v1/sessions/upload",
                files={"file": (raw_name, pdf_bytes, "application/pdf")},
            )
            assert resp.status_code == 200, resp.text
            fname = resp.json()["filename"]
            assert ".." not in fname and "/" not in fname and "\\" not in fname

        # Multi-format import-file must sanitize path-traversal filenames too
        for raw_name in ("../../etc/passwd.txt", "..\\..\\windows\\system32\\evil.txt"):
            resp = client.post(
                "/api/v1/sessions/import-file",
                files={"file": (raw_name, b"Sample STEM notes.", "text/plain")},
            )
            assert resp.status_code == 200, resp.text
            data = resp.json()
            for field in ("document_name", "filename"):
                val = data[field]
                assert ".." not in val and "/" not in val and "\\" not in val, (
                    f"{field} leaked traversal path: {val!r}"
                )

        # HTML import title traversal must not leak into document_name/filename
        resp = client.post(
            "/api/v1/sessions/import-html",
            json={"title": "../../etc/passwd", "html": "<p>Safe paragraph text</p>"},
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        for field in ("document_name", "filename"):
            val = data[field]
            assert ".." not in val and "/" not in val and "\\" not in val, (
                f"{field} leaked traversal path from title: {val!r}"
            )
    finally:
        app.dependency_overrides.clear()


def test_ingest_docx_zip_bomb_image_is_skipped_safely() -> None:
    from api.app.ingest.multi_format import parse_multi_format_bytes

    data = _make_zip_bomb_docx()
    doc = parse_multi_format_bytes(data, filename="bomb.docx")
    assert doc["embedded_images_count"] == 0


# ---------------------------------------------------------------------------
# 3. XSS & XML Sanitization
# ---------------------------------------------------------------------------

def test_xss_tactile_svg_escapes_scripts_and_strips_xml_control_chars() -> None:
    client = TestClient(app)
    resp = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={
            "title": "<svg onload=alert(1)>\x00\x07Ray Optics",
            "labels": [
                "<script>alert(1)</script>",
                '<img src=x onerror="alert(2)">',
                "Lens\x08Focus",
            ],
            "edges": [["<script>alert(1)</script>", '<img src=x onerror="alert(2)">']],
        },
    )
    assert resp.status_code == 200, resp.text
    svg = resp.json()["svg"]
    # Must be well-formed XML (fails if control chars or unescaped tags slip through)
    root = ET.fromstring(svg)
    assert root.tag.endswith("svg")
    for elem in root.iter():
        tag_local = elem.tag.split("}")[-1].lower()
        assert tag_local != "script", f"Injected <script> element found in SVG: {svg[:300]}"
        for attr in elem.attrib:
            assert not attr.lower().startswith("on"), f"Injected event handler {attr!r} found in SVG"
    assert "<script" not in svg.lower()
    assert "<img " not in svg.lower()
    assert "<svg onload=" not in svg.lower()


def test_xss_mathml_escapes_script_and_event_handlers() -> None:
    client = TestClient(app)
    payloads = [
        "<script>alert(1)</script>",
        r"\text{<img src=x onerror=alert(1)>}",
        r"\frac{<script>alert(1)</script>}{x}",
    ]
    for latex in payloads:
        resp = client.post("/api/v1/accessibility/math/convert", json={"latex": latex})
        assert resp.status_code == 200, resp.text
        mathml = resp.json()["mathml"]
        root = ET.fromstring(mathml)
        for elem in root.iter():
            tag_local = elem.tag.split("}")[-1].lower()
            assert tag_local != "script", f"Injected <script> element found in MathML: {mathml}"
            for attr in elem.attrib:
                assert not attr.lower().startswith("on"), f"Injected event handler {attr!r} found in MathML"
        assert "<script" not in mathml.lower()
        assert "<img " not in mathml.lower()


def test_xss_html_import_strips_script_and_inline_handlers() -> None:
    client = TestClient(app)
    resp = client.post(
        "/api/v1/sessions/import-html",
        json={
            "title": "Optics Notes",
            "html": (
                "<html><body>"
                "<SCRIPT>alert('xss')</SCRIPT>"
                "<p>Snell's law connects angle of incidence and refraction.</p>"
                '<img src=x onerror="alert(1)">'
                "<svg onload=alert(2)><text>evil</text></svg>"
                "</body></html>"
            ),
        },
    )
    assert resp.status_code == 200, resp.text
    all_text = " ".join(
        blk["text"] for page in resp.json()["pages"] for blk in page["blocks"]
    )
    assert "Snell's law" in all_text
    assert "alert(" not in all_text.lower()
    assert "<script" not in all_text.lower()
    assert "onerror=" not in all_text.lower()
    assert "evil" not in all_text.lower()


def test_xss_classroom_sync_state_and_quiz_sanitized() -> None:
    client = TestClient(app)
    created = _create_room(client)
    code, token = created["code"], created["teacher_token"]
    try:
        with client.websocket_connect(f"/ws/rooms/{code}?role=teacher&token={token}") as tws:
            _receive_until_type(tws, "state_sync")
            _receive_until_type(tws, "tally_update")

            tws.send_json(
                {
                    "type": "sync_state",
                    "doc_id": "<script>alert(1)</script>chapter1",
                    "active_figure_id": '<img src=x onerror="alert(2)">fig1',
                    "pushed_quiz": {
                        "question": "What is <script>alert(3)</script> Ohm's law?",
                        "options": ["V = IR", '<img src=x onerror="alert(4)"> P = VI'],
                        "correct_index": 0,
                        "explanation": "Check <svg onload=alert(5)> V = IR.",
                    },
                }
            )
            ack = _receive_until_type(tws, "state_ack")
            state_blob = str(ack["state"]).lower()
            assert "<script" not in state_blob, f"Raw <script leaked in room state: {ack['state']!r}"
            assert "onerror=" not in state_blob, f"Raw onerror= leaked in room state: {ack['state']!r}"
            assert "onload=" not in state_blob, f"Raw onload= leaked in room state: {ack['state']!r}"
    finally:
        _end_room(client, code, token)


# ---------------------------------------------------------------------------
# 4. Fresh-Clone 100% Offline Parity
# ---------------------------------------------------------------------------

def test_fresh_clone_offline_parity_boots_and_degrades_cleanly(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("STEMSENSE_DISABLE_YOLO", "1")
    monkeypatch.setenv("TTS_PREFERRED_PROVIDER", "auto")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEYS", raising=False)
    clear_onnx_detector_cache()

    empty_models = tmp_path / "empty_models"
    empty_models.mkdir()
    cfg = Settings(
        TEMP_DIR=tmp_path / "sessions",
        GROQ_API_KEY="",
        GROQ_API_KEYS="",
        TTS_PREFERRED_PROVIDER="auto",
    )

    monkeypatch.setattr(tts_engine, "is_supertonic_runtime_ready", lambda *a, **kw: False)
    monkeypatch.setattr(tts_engine, "is_kokoro_runtime_ready", lambda *a, **kw: False)

    async def _offline_tts_fail(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("Offline: no local weights and no network")

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_tts_dependencies] = lambda: {
        "synthesize_fn": _offline_tts_fail,
        "cache_dir": tmp_path / "tts_cache",
    }
    try:
        client = TestClient(app)
        # 1. Health endpoint reports degraded offline capabilities cleanly
        health = client.get("/health")
        assert health.status_code == 200, health.text
        h = health.json()
        assert h["status"] == "ok"
        assert h["layout_model_ready"] is False
        assert h["supertonic_available"] is False
        assert h["kokoro_available"] is False
        assert h["groq_configured"] is False

        # 2. PDF layout falls back deterministically to PyMuPDF with zero ONNX weights
        pages = normalize_pdf(_make_text_pdf("Newton's second law: F = m a\n(1)"), dpi=120)
        regions = detect_page_layout(pages[0], model_dir=empty_models, allow_download=False)
        assert regions
        assert all(r.source in {"pymupdf", "hybrid", "deterministic"} for r in regions)

        # 3. Voices list works cleanly without weights or API keys
        voices_resp = client.get("/api/v1/tts/voices")
        assert voices_resp.status_code == 200, voices_resp.text
        assert isinstance(voices_resp.json().get("voices"), list)

        # 4. Dictate-math falls back deterministically without API keys
        dictate = client.post("/api/v1/tutor/dictate-math", json={"spoken_text": "x squared"})
        assert dictate.status_code == 200, dictate.text
        assert dictate.json()["source"] == "deterministic"

        # 5. TTS offline failure returns clean 502 JSON, never unhandled 500
        tts_resp = client.post("/api/v1/tts", json={"text": "Hello offline world"})
        assert tts_resp.status_code == 502, tts_resp.text
        assert "detail" in tts_resp.json()
    finally:
        app.dependency_overrides.clear()


def test_cors_allows_student_port_3001_preflight_and_lan_regex() -> None:
    import re
    from api.app.rooms import LAN_CORS_ORIGIN_REGEX

    client = TestClient(app)
    resp = client.options(
        "/api/v1/classes",
        headers={
            "Origin": "http://127.0.0.1:3001",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.headers.get("access-control-allow-origin") == "http://127.0.0.1:3001"

    pattern = re.compile(LAN_CORS_ORIGIN_REGEX)
    assert pattern.match("http://192.168.1.42:3001")
    assert pattern.match("http://192.168.1.42:3000")
    assert pattern.match("http://127.0.0.1:3001")
    assert not pattern.match("http://192.168.1.42:9999")
    assert not pattern.match("http://evil.example.com:3001")
