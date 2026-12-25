"""Adversarial fuzz and resilience tests for STEMSense FastAPI endpoints.

All tests are fast, deterministic, and require no live network or bundled NCERT PDFs.
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pymupdf
import pytest
from fastapi.testclient import TestClient

from api.app.config import Settings, get_settings
from api.app.main import (
    app,
    get_pipeline_dependencies,
    get_tts_dependencies,
    get_tutor_dependencies,
)
from api.app.schemas import (
    BBox,
    BlockType,
    ConfidenceLevel,
    PageBlock,
    PageResult,
    VerificationResult,
)

# Patterns that must never appear in HTTP error responses.
_TRACEBACK_PATTERNS = (
    "Traceback (most recent call last)",
    'File "',
    "line ",
)
_WIN_PATH_RE = re.compile(r"[A-Za-z]:\\(?:Users|Windows|Program|tmp|pytest|Temp)\\", re.IGNORECASE)
_POSIX_ABS_PATH_RE = re.compile(r"/(?:home|root|etc|var|usr|app|opt|tmp/pytest)/")


def _assert_no_leaks(body_text: str, *, extra_forbidden: tuple[str, ...] = ()) -> None:
    """Assert response body does not leak Python tracebacks or absolute server paths."""
    assert "Traceback (most recent call last)" not in body_text
    assert 'File "' not in body_text or "\\n" not in body_text
    assert not _WIN_PATH_RE.search(body_text), f"Leaked Windows path in response: {body_text[:300]}"
    assert not _POSIX_ABS_PATH_RE.search(body_text), f"Leaked POSIX path in response: {body_text[:300]}"
    for secret in extra_forbidden:
        if secret and len(secret) >= 4:
            assert secret not in body_text, f"Leaked internal path '{secret}' in response: {body_text[:300]}"


def _assert_clean_json_error(
    resp: httpx.Response,
    allowed_statuses: tuple[int, ...],
    *,
    extra_forbidden: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Assert status is in allowed_statuses, never 500, valid JSON with detail/error, no leaks."""
    assert resp.status_code != 500, f"Unhandled 500 error: {resp.text[:500]}"
    assert resp.status_code in allowed_statuses, (
        f"Expected status in {allowed_statuses}, got {resp.status_code}: {resp.text[:300]}"
    )
    _assert_no_leaks(resp.text, extra_forbidden=extra_forbidden)
    data = resp.json()
    assert isinstance(data, dict)
    assert "detail" in data or "error" in data, f"Missing structured error field: {data}"
    return data


def _make_blank_pdf() -> bytes:
    doc = pymupdf.open()
    doc.new_page(width=400, height=500)
    data = doc.tobytes()
    doc.close()
    return data


def _make_text_pdf(num_pages: int = 2) -> bytes:
    doc = pymupdf.open()
    for i in range(num_pages):
        pg = doc.new_page(width=400, height=500)
        pg.insert_text((40, 80), f"Sample STEM page {i + 1}: E = mc^2")
    data = doc.tobytes()
    doc.close()
    return data


def _make_encrypted_pdf(user_pw: str = "secret123", owner_pw: str = "owner456") -> bytes:
    doc = pymupdf.open()
    pg = doc.new_page(width=400, height=500)
    pg.insert_text((40, 80), "Protected content")
    data = doc.tobytes(
        encryption=pymupdf.PDF_ENCRYPT_AES_256,
        user_pw=user_pw,
        owner_pw=owner_pw,
    )
    doc.close()
    return data


def _make_fake_groq_rate_limit_error() -> Exception:
    class FakeRateLimitError(Exception):
        status_code = 429
        response = SimpleNamespace(headers={"retry-after": "1"})

    return FakeRateLimitError("Rate limit reached (429): Please try again in 5s.")


class _FailingChatCompletions:
    def __init__(self, mode: str) -> None:
        self.mode = mode

    async def create(self, **kwargs: Any) -> Any:
        if self.mode == "429":
            raise _make_fake_groq_rate_limit_error()
        if self.mode == "timeout":
            raise asyncio.TimeoutError("Request timed out connecting to Groq")
        if self.mode == "malformed_json":
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="{broken json [[[ not valid"))]
            )
        if self.mode == "empty":
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=""))]
            )
        raise RuntimeError(f"Unknown mode: {self.mode}")


class _FailingAudioTranscriptions:
    def __init__(self, mode: str) -> None:
        self.mode = mode

    async def create(self, **kwargs: Any) -> Any:
        if self.mode == "429":
            raise _make_fake_groq_rate_limit_error()
        if self.mode == "timeout":
            raise asyncio.TimeoutError("STT request timed out")
        if self.mode == "malformed":
            return "not-a-json-object"
        raise RuntimeError(f"Unknown mode: {self.mode}")


class _FailingGroqClient:
    def __init__(self, mode: str) -> None:
        self.chat = SimpleNamespace(completions=_FailingChatCompletions(mode))
        self.audio = SimpleNamespace(transcriptions=_FailingAudioTranscriptions(mode))

    async def close(self) -> None:
        return None


def _make_cfg(tmp_path: Path) -> Settings:
    temp_root = tmp_path / "sessions"
    temp_root.mkdir(parents=True, exist_ok=True)
    return Settings(TEMP_DIR=temp_root, GROQ_API_KEY="test-key-not-real")


def _dummy_extract(page_clean_path: str, crops: list[Any], client: Any) -> list[PageBlock]:
    return []


def _dummy_verify(blocks: list[PageBlock]) -> list[PageBlock]:
    return blocks


def _parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for raw_frame in body.strip().split("\n\n"):
        if not raw_frame.strip():
            continue
        event_name = ""
        data_lines: list[str] = []
        for line in raw_frame.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if event_name and data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


# ---------------------------------------------------------------------------
# 1. Adversarial Upload Inputs
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("endpoint", "filename", "payload", "content_type"),
    [
        ("/api/v1/sessions/upload", "empty.pdf", b"", "application/pdf"),
        ("/api/v1/sessions/upload", "empty.png", b"", "image/png"),
        ("/api/v1/sessions/upload", "spoofed.pdf", b"\x00\xff\xfe\x13NOT_A_PDF_GARBAGE" * 16, "application/pdf"),
        ("/api/v1/sessions/upload", "truncated.pdf", b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog", "application/pdf"),
        ("/api/v1/sessions/upload", "encrypted.pdf", _make_encrypted_pdf(), "application/pdf"),
        ("/api/v1/analyze", "empty.pdf", b"", "application/pdf"),
        ("/api/v1/analyze", "spoofed.pdf", b"<html><body>totally not a pdf</body></html>", "application/pdf"),
        ("/api/v1/analyze", "truncated.pdf", b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj", "application/pdf"),
        ("/api/v1/analyze", "encrypted.pdf", _make_encrypted_pdf(), "application/pdf"),
        ("/api/v1/analyze", "spoofed.png", b"this is not a valid png image", "image/png"),
        ("/api/v1/analyze", "bad.exe", b"MZ\x90\x00binary", "application/octet-stream"),
    ],
    ids=[
        "upload-empty-pdf",
        "upload-empty-png",
        "upload-spoofed-pdf",
        "upload-truncated-pdf",
        "upload-encrypted-pdf",
        "analyze-empty-pdf",
        "analyze-spoofed-pdf",
        "analyze-truncated-pdf",
        "analyze-encrypted-pdf",
        "analyze-spoofed-png",
        "analyze-unsupported-ext",
    ],
)
def test_adversarial_pdf_and_image_uploads_no_500(
    tmp_path: Path,
    endpoint: str,
    filename: str,
    payload: bytes,
    content_type: str,
) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "extract_fn": _dummy_extract,
        "verify_fn": _dummy_verify,
        "groq_client": object(),
    }
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(endpoint, files={"file": (filename, payload, content_type)})
        _assert_clean_json_error(
            resp,
            allowed_statuses=(400, 413, 415, 422),
            extra_forbidden=(str(tmp_path), str(cfg.TEMP_DIR)),
        )
    finally:
        app.dependency_overrides.clear()


def test_blank_white_single_page_pdf_handled_gracefully(tmp_path: Path) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "extract_fn": _dummy_extract,
        "verify_fn": _dummy_verify,
        "groq_client": object(),
    }
    try:
        client = TestClient(app, raise_server_exceptions=False)
        blank = _make_blank_pdf()

        # Upload session
        up = client.post(
            "/api/v1/sessions/upload",
            files={"file": ("blank.pdf", blank, "application/pdf")},
        )
        assert up.status_code == 200, up.text
        up_data = up.json()
        assert up_data["total_pages"] == 1

        # Fetch page 1
        pg = client.get(f"/api/v1/sessions/{up_data['session_id']}/pages/1")
        assert pg.status_code in (200, 422), pg.text
        _assert_no_leaks(pg.text, extra_forbidden=(str(tmp_path),))
        if pg.status_code == 200:
            body = pg.json()
            assert body["page_count"] == 1
            assert isinstance(body["pages"], list)

        # Direct analyze
        an = client.post(
            "/api/v1/analyze",
            files={"file": ("blank.pdf", blank, "application/pdf")},
        )
        assert an.status_code in (200, 422), an.text
        _assert_no_leaks(an.text, extra_forbidden=(str(tmp_path),))
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "filename",
    [
        "../../evil.pdf",
        "..\\..\\evil.pdf",
        "evil\x00.pdf",
        "\u202efdp.txt.pdf",
        "भौतिकी_अध्याय_१.pdf",
        "مرحبا_رياضيات.pdf",
        "📄🔬math_notes🚀.pdf",
        ("a" * 300) + ".pdf",
    ],
    ids=[
        "posix-traversal",
        "windows-traversal",
        "null-byte",
        "rtl-override",
        "devanagari-unicode",
        "arabic-rtl",
        "emoji-filename",
        "very-long-filename",
    ],
)
def test_adversarial_filenames_on_upload(tmp_path: Path, filename: str) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        pdf = _make_text_pdf(1)
        resp = client.post(
            "/api/v1/sessions/upload",
            files={"file": (filename, pdf, "application/pdf")},
        )
        assert resp.status_code != 500, f"Unhandled 500 for filename={filename!r}: {resp.text[:300]}"
        assert resp.status_code in (200, 400, 413, 422), (
            f"Unexpected status {resp.status_code} for {filename!r}: {resp.text[:300]}"
        )
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path),))
        # Ensure nothing escaped the temp directory.
        for child in tmp_path.iterdir():
            assert child.name == "sessions", f"Traversal wrote outside sessions dir: {child}"
        if resp.status_code == 200:
            data = resp.json()
            assert data["total_pages"] == 1
            returned_name = data["filename"]
            assert "\x00" not in returned_name
            assert ".." not in returned_name
            assert "/" not in returned_name and "\\" not in returned_name
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    ("filename", "payload"),
    [
        ("empty.txt", b""),
        ("corrupt.docx", b"not a zip archive"),
        ("corrupt.epub", b"PK\x03\x04truncated-garbage"),
        ("corrupt.pptx", b"\x00\x01\x02\x03"),
        ("evil.exe", b"MZbinary"),
        ("binary.html", b"\xff\xfe\x00\x01<html><unclosed"),
        ("traversal/../../evil.md", b"# Heading\n\nBody text"),
    ],
)
def test_multi_format_import_adversarial_files(tmp_path: Path, filename: str, payload: bytes) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            "/api/v1/sessions/import-file",
            files={"file": (filename, payload, "application/octet-stream")},
        )
        assert resp.status_code != 500, f"Unhandled 500 on import-file {filename}: {resp.text[:400]}"
        assert resp.status_code in (200, 400, 413, 415, 422), resp.text[:300]
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path),))
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 2. Out-of-bounds page numbers & path traversal identifiers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("bad_page", ["0", "-1", "9999", "abc"])
def test_out_of_bounds_page_numbers(tmp_path: Path, bad_page: str) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "extract_fn": _dummy_extract,
        "verify_fn": _dummy_verify,
        "groq_client": object(),
    }
    try:
        client = TestClient(app, raise_server_exceptions=False)
        pdf = _make_text_pdf(2)
        up = client.post(
            "/api/v1/sessions/upload",
            files={"file": ("two_pages.pdf", pdf, "application/pdf")},
        )
        assert up.status_code == 200
        sid = up.json()["session_id"]

        for method, url in [
            ("GET", f"/api/v1/sessions/{sid}/pages/{bad_page}"),
            ("POST", f"/api/v1/sessions/{sid}/pages/{bad_page}/analyze-stream"),
            ("POST", f"/api/v1/sessions/{sid}/prefetch/{bad_page}"),
        ]:
            resp = client.request(method, url)
            _assert_clean_json_error(
                resp,
                allowed_statuses=(400, 422),
                extra_forbidden=(str(tmp_path),),
            )

        an_resp = client.post(
            f"/api/v1/analyze?page_number={bad_page}",
            files={"file": ("two_pages.pdf", pdf, "application/pdf")},
        )
        _assert_clean_json_error(
            an_resp,
            allowed_statuses=(400, 422),
            extra_forbidden=(str(tmp_path),),
        )
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "bad_id",
    ["..%2F..%2Fetc", "bad..id", "null%00id", "a" * 160],
)
def test_invalid_session_crop_tts_and_sample_ids(tmp_path: Path, bad_id: str) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        for method, url in [
            ("GET", f"/api/v1/sessions/{bad_id}/pages/1"),
            ("POST", f"/api/v1/sessions/{bad_id}/pages/1/analyze-stream"),
            ("POST", f"/api/v1/sessions/{bad_id}/prefetch/1"),
            ("GET", f"/api/v1/crops/{bad_id}/page_001_clean.png"),
            ("DELETE", f"/api/v1/sessions/{bad_id}"),
            ("GET", f"/api/v1/tts/audio/{bad_id}.mp3"),
            ("POST", f"/api/v1/samples/{bad_id}/analyze"),
        ]:
            resp = client.request(method, url)
            assert resp.status_code != 500, f"500 for {method} {url}: {resp.text[:300]}"
            assert resp.status_code in (400, 404, 422), f"{resp.status_code} for {method} {url}"
            _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path),))
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 3. Malformed JSON payloads & edge-case structured inputs
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "endpoint",
    [
        "/api/v1/tutor/narrate",
        "/api/v1/tutor/narrate-page",
        "/api/v1/tutor/ask",
        "/api/v1/tutor/quiz",
        "/api/v1/tutor/dictate-math",
        "/api/v1/tts",
        "/api/v1/tts/export-page",
        "/api/v1/accessibility/math/convert",
        "/api/v1/accessibility/braille-display/route",
        "/api/v1/accessibility/braille-display/send",
        "/api/v1/accessibility/export-brf",
        "/api/v1/accessibility/tactile-svg",
        "/api/v1/sessions/import-url",
        "/api/v1/sessions/import-html",
        "/api/v1/search/index",
        "/api/v1/sessions/open-library-pdf",
        "/api/v1/auth/register",
        "/api/v1/auth/login",
    ],
)
@pytest.mark.parametrize("raw_body", [b"{not valid json", b"", b"null", b"[]"])
def test_malformed_json_bodies_return_422(tmp_path: Path, endpoint: str, raw_body: bytes) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            endpoint,
            content=raw_body,
            headers={"Content-Type": "application/json"},
        )
        _assert_clean_json_error(
            resp,
            allowed_statuses=(400, 422),
            extra_forbidden=(str(tmp_path),),
        )
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "query",
    [
        '"""',
        "OR AND NOT",
        "()*^~:",
        "' OR 1=1 --",
        "wave\x00optics",
        "a" * 200,
    ],
)
def test_search_adversarial_queries(tmp_path: Path, query: str) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.get("/api/v1/search", params={"q": query})
        assert resp.status_code != 500, f"500 for search query {query!r}: {resp.text[:300]}"
        assert resp.status_code in (200, 400, 422), resp.text[:300]
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path),))
    finally:
        app.dependency_overrides.clear()


def test_edge_case_accessibility_and_import_payloads(tmp_path: Path) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)

        # Malformed/deeply nested LaTeX
        for bad_tex in ("\\frac{" * 40, "\\sqrt" * 25, "\\", "$", "x\x00+y"):
            r = client.post("/api/v1/accessibility/math/convert", json={"latex": bad_tex})
            assert r.status_code in (200, 400, 422), f"{r.status_code} for {bad_tex!r}: {r.text[:200]}"
            _assert_no_leaks(r.text)

        # Tactile SVG with invalid image_data_url and malformed edges
        r_svg = client.post(
            "/api/v1/accessibility/tactile-svg",
            json={
                "title": "Test",
                "labels": ["A", "B"],
                "edges": [["only_one"], []],
                "image_data_url": "data:image/png;base64,NOT_VALID_BASE64!!!",
            },
        )
        assert r_svg.status_code in (200, 400, 422), r_svg.text[:300]
        _assert_no_leaks(r_svg.text)

        # Braille route beyond text length
        r_route = client.post(
            "/api/v1/accessibility/braille-display/route",
            json={"text": "hi", "cell_index": 9999, "offset": 500},
        )
        assert r_route.status_code in (200, 400, 422), r_route.text[:300]
        _assert_no_leaks(r_route.text)

        # BRF export header injection / traversal filename
        r_brf = client.post(
            "/api/v1/accessibility/export-brf",
            json={"title": "Test", "paragraphs": ["Hello"], "filename": "../../evil\r\nX-Inject: 1.brf"},
        )
        assert r_brf.status_code == 200, r_brf.text[:300]
        cd = r_brf.headers.get("content-disposition", "")
        assert "\r" not in cd and "\n" not in cd and ".." not in cd

        # SSRF / unsafe URL schemes on import-url
        for bad_url in (
            "file:///etc/passwd",
            "http://127.0.0.1:8000/health",
            "http://169.254.169.254/latest/meta-data/",
            "not-a-valid-url",
        ):
            r_url = client.post("/api/v1/sessions/import-url", json={"url": bad_url})
            _assert_clean_json_error(r_url, allowed_statuses=(400, 422))

        # Whitespace-only TTS text & header-injection filename
        r_tts = client.post("/api/v1/tts", json={"text": "   "})
        _assert_clean_json_error(r_tts, allowed_statuses=(400, 422))

        r_exp = client.post(
            "/api/v1/tts/export-page",
            json={"text": "   ", "filename": "../../evil\r\nInject: 1.mp3"},
        )
        _assert_clean_json_error(r_exp, allowed_statuses=(400, 422))

        # TTS export with mocked synthesizer and header-injection filename
        audio_dir = tmp_path / "tts_cache"
        audio_dir.mkdir(exist_ok=True)
        fake_key = "a" * 32
        (audio_dir / f"{fake_key}.mp3").write_bytes(b"ID3fake")

        async def fake_synth(**kwargs: Any) -> dict[str, Any]:
            return {"cache_key": fake_key, "audio_url": f"/api/v1/tts/audio/{fake_key}.mp3"}

        app.dependency_overrides[get_tts_dependencies] = lambda: {
            "synthesize_fn": fake_synth,
            "cache_dir": audio_dir,
        }
        r_exp2 = client.post(
            "/api/v1/tts/export-page",
            json={"text": "hello world", "filename": "../../evil\r\nInject: 1.mp3"},
        )
        assert r_exp2.status_code == 200
        cd2 = r_exp2.headers.get("content-disposition", "")
        assert "\r" not in cd2 and "\n" not in cd2 and ".." not in cd2
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 4. Concurrent SSE stream disconnects / aborts
# ---------------------------------------------------------------------------


def test_concurrent_sse_stream_disconnects_and_recovery(tmp_path: Path) -> None:
    cfg = _make_cfg(tmp_path)

    def slow_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        clean = session_dir / f"page_{page_number:03d}_clean.png"
        clean.write_bytes(b"\x89PNG\r\n\x1a\n")
        return [
            PageResult(
                page_number=page_number,
                width_px=400,
                height_px=500,
                dpi=dpi,
                clean_page_image_path=str(clean),
                crops=[],
                blocks=[],
            )
        ]

    async def slow_extract(page_clean_path: str, crops: list[Any], client: Any) -> list[PageBlock]:
        await asyncio.sleep(0.05)
        return [
            PageBlock(
                block_id="b1",
                page_number=1,
                block_type=BlockType.text,
                order_index=0,
                text_en="Concurrent stream block",
                text_hi="समवर्ती ब्लॉक",
                verification=VerificationResult(
                    tier_passed=1,
                    valid_syntax=True,
                    structural_valid=True,
                    confidence=ConfidenceLevel.high,
                ),
            )
        ]

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "ingest_fn": slow_ingest,
        "extract_fn": slow_extract,
        "verify_fn": _dummy_verify,
        "groq_client": object(),
    }

    async def _run() -> None:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            up = await ac.post(
                "/api/v1/sessions/upload",
                files={"file": ("sse.pdf", _make_text_pdf(1), "application/pdf")},
            )
            assert up.status_code == 200
            sid = up.json()["session_id"]

            async def _abort_early() -> None:
                async with ac.stream("POST", f"/api/v1/sessions/{sid}/pages/1/analyze-stream") as resp:
                    assert resp.status_code == 200
                    async for _chunk in resp.aiter_text():
                        break

            # Fire 5 concurrent aborting SSE streams.
            await asyncio.gather(*[_abort_early() for _ in range(5)], return_exceptions=True)

            # Follow-up full stream must still succeed cleanly without 500 or deadlock.
            resp = await ac.post(f"/api/v1/sessions/{sid}/pages/1/analyze-stream")
            assert resp.status_code == 200, resp.text[:300]
            _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path),))
            events = _parse_sse_events(resp.text)
            assert any(name == "done" for name, _ in events), f"Missing done event: {events}"

    try:
        asyncio.run(_run())
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 5. Mocked Groq 429 / Timeout / Malformed-JSON failures
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("failure_mode", ["429", "timeout", "malformed_json"])
def test_tutor_endpoints_resilient_to_groq_failures(tmp_path: Path, failure_mode: str) -> None:
    cfg = _make_cfg(tmp_path)
    tutor_cache = tmp_path / "tutor_cache"
    tutor_cache.mkdir(parents=True, exist_ok=True)
    fake_client = _FailingGroqClient(failure_mode)

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_tutor_dependencies] = lambda: {
        "groq_client": fake_client,
        "cache_dir": tutor_cache,
    }
    try:
        client = TestClient(app, raise_server_exceptions=False)
        sample_block = {
            "region_id": "b1",
            "page_number": 1,
            "block_type": "text",
            "text_en": "Interference happens when two coherent waves overlap.",
            "text_hi": "व्यतिकरण तब होता है जब दो सुसंगत तरंगें मिलती हैं।",
        }
        requests_to_check = [
            ("/api/v1/tutor/narrate", {"block": sample_block, "page_context": "Wave optics", "lang": "en"}),
            ("/api/v1/tutor/narrate-page", {"blocks": [sample_block], "lang": "en"}),
            ("/api/v1/tutor/ask", {"question": "What is coherence?", "page_context": "Wave optics", "lang": "en"}),
            ("/api/v1/tutor/quiz", {"page_context": "Wave optics interference", "lang": "en", "count": 2}),
        ]
        for url, payload in requests_to_check:
            resp = client.post(url, json=payload)
            assert resp.status_code != 500, f"500 on {url} ({failure_mode}): {resp.text[:300]}"
            assert resp.status_code in (200, 502, 503), f"{resp.status_code} on {url}: {resp.text[:300]}"
            _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path), "test-key-not-real"))
            data = resp.json()
            assert isinstance(data, dict)
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("failure_mode", ["429", "timeout", "malformed"])
def test_stt_endpoint_resilient_to_groq_failures(tmp_path: Path, failure_mode: str) -> None:
    cfg = _make_cfg(tmp_path)
    fake_client = _FailingGroqClient(failure_mode)
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_tutor_dependencies] = lambda: {"groq_client": fake_client}
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            "/api/v1/stt/transcribe",
            files={"file": ("voice.webm", b"RIFFfakeaudio", "audio/webm")},
            data={"lang": "en"},
        )
        assert resp.status_code != 500, f"500 on STT ({failure_mode}): {resp.text[:300]}"
        assert resp.status_code in (200, 422, 502, 503), f"{resp.status_code}: {resp.text[:300]}"
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path), "test-key-not-real"))
    finally:
        app.dependency_overrides.clear()


def test_stt_empty_audio_returns_400(tmp_path: Path) -> None:
    cfg = _make_cfg(tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            "/api/v1/stt/transcribe",
            files={"file": ("empty.webm", b"", "audio/webm")},
        )
        _assert_clean_json_error(resp, allowed_statuses=(400, 422))
    finally:
        app.dependency_overrides.clear()


def test_dictate_math_falls_back_cleanly_without_groq(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = Settings(TEMP_DIR=tmp_path / "sessions", GROQ_API_KEY="", GROQ_API_KEYS="")
    monkeypatch.setattr("api.app.main.available_keys", lambda *args, **kwargs: [])
    monkeypatch.setattr("api.app.main.get_configured_keys", lambda *args, **kwargs: [])
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            "/api/v1/tutor/dictate-math",
            json={"spoken_text": "alpha plus x squared equals pi"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["source"] == "deterministic"
        assert "^2" in data["latex"]
    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("failure_mode", ["429", "timeout", "malformed_json"])
def test_dictate_math_resilient_to_groq_failures(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    failure_mode: str,
) -> None:
    import groq as groq_pkg

    cfg = _make_cfg(tmp_path)
    monkeypatch.setattr("api.app.main.available_keys", lambda *args, **kwargs: ["test-key-not-real"])
    monkeypatch.setattr("api.app.main.get_configured_keys", lambda *args, **kwargs: ["test-key-not-real"])
    monkeypatch.setattr("api.app.main.mark_key_error", lambda *args, **kwargs: 60.0)
    monkeypatch.setattr(groq_pkg, "AsyncGroq", lambda **kwargs: _FailingGroqClient(failure_mode))
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.post(
            "/api/v1/tutor/dictate-math",
            json={"spoken_text": "x squared plus y squared"},
        )
        assert resp.status_code == 200, resp.text[:300]
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path), "test-key-not-real"))
        data = resp.json()
        assert isinstance(data.get("latex"), str) and data["latex"]
    finally:
        app.dependency_overrides.clear()


def test_global_exception_handler_hides_traceback_and_paths(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = _make_cfg(tmp_path)
    secret_path = str(tmp_path / "secret_internal.py")

    def boom(**kwargs: Any) -> Any:
        raise RuntimeError(f"Fatal failure reading {secret_path}")

    monkeypatch.setattr("api.app.main.list_available_samples", boom)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app, raise_server_exceptions=False)
        resp = client.get("/api/v1/samples")
        assert resp.status_code == 500
        assert resp.json() == {"detail": "Internal server error."}
        _assert_no_leaks(resp.text, extra_forbidden=(str(tmp_path), secret_path, "RuntimeError"))
    finally:
        app.dependency_overrides.clear()
