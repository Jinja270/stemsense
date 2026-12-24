"""Tests for shared Pydantic schemas, configuration, pipeline orchestration, and FastAPI routes."""

from __future__ import annotations

import base64
import io
import os
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from api.app.config import Settings
from api.app.main import app, get_pipeline_dependencies, get_tts_dependencies
from api.app.pipeline import cleanup_expired_sessions, resolve_crop_path
from api.app.schemas import (
    BBox,
    BlockType,
    CircuitComponent,
    CircuitConnection,
    ConfidenceLevel,
    DiagramData,
    DiagramEdge,
    DiagramNode,
    DiagramType,
    DocumentAnalysisResponse,
    EquationData,
    EquationDomain,
    EquationStep,
    PageBlock,
    PageResult,
    PlotAxis,
    PlotCurve,
    RegionCrop,
    TableData,
    VerificationResult,
)


def _make_png_bytes(width: int = 120, height: int = 80, color: tuple[int, int, int] = (255, 255, 255)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), color=color).save(buf, format="PNG")
    return buf.getvalue()


def test_enums_and_bbox_validation() -> None:
    assert BlockType.diagram.value == "diagram"
    assert DiagramType.circuit.value == "circuit"
    assert EquationDomain.chemical_equation.value == "chemical_equation"
    assert ConfidenceLevel.high.value == "high"

    bbox = BBox(x1=10, y1=20, x2=110, y2=70)
    assert bbox.width == 100
    assert bbox.height == 50

    with pytest.raises(ValidationError):
        BBox(x1=50, y1=10, x2=40, y2=20)

    with pytest.raises(ValidationError):
        BBox(x1=-1, y1=0, x2=10, y2=10)


def test_diagram_edge_and_circuit_aliases() -> None:
    edge = DiagramEdge.model_validate({"from": "n1", "to": "n2", "label": "next"})
    assert edge.source == "n1"
    assert edge.target == "n2"

    conn = CircuitConnection.model_validate({"from": "R1", "to": "V1"})
    assert conn.source == "R1"
    assert conn.target == "V1"


def test_full_schema_roundtrip() -> None:
    crop = RegionCrop(
        region_id="p1_r1",
        page_number=1,
        block_type=BlockType.diagram,
        bbox=BBox(x1=0, y1=0, x2=200, y2=150),
        image_path="/tmp/p1_r1.png",
        image_width=200,
        image_height=150,
        caption_text="Figure 1.1 Series Circuit",
    )
    diagram = DiagramData(
        diagram_type=DiagramType.circuit,
        title="Series Circuit",
        nodes=[DiagramNode(id="n1", label="Battery")],
        edges=[DiagramEdge(source="n1", target="n1", label="loop")],
        components=[CircuitComponent(id="R1", type="resistor", label="R1", value="10 ohm")],
        connections=[CircuitConnection(source="R1", target="V1")],
        axes=[PlotAxis(name="x", label="Time", unit="s")],
        curves=[PlotCurve(label="I(t)", trend="constant")],
        summary_en="A resistor connected to a battery.",
        summary_hi="बैटरी से जुड़ा एक प्रतिरोधक।",
    )
    eq = EquationData(
        latex=r"V = I R",
        domain=EquationDomain.physics_units,
        spoken_en="V equals I times R",
        spoken_hi="वी बराबर आई गुणा आर",
        steps=[EquationStep(latex=r"I = \frac{V}{R}", explanation_en="Solve for I", explanation_hi="I के लिए हल करें")],
        is_multi_step=True,
    )
    tbl = TableData(headers=["R", "I"], rows=[["10", "0.5"]], notes=["SI units"])
    ver = VerificationResult(
        tier_passed=3,
        valid_syntax=True,
        valid_symbolic=True,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )
    block = PageBlock(
        block_id="b1",
        page_number=1,
        order_index=0,
        block_type=BlockType.diagram,
        source_crop=crop,
        diagram=diagram,
        table=tbl,
        equation=eq,
        verification=ver,
    )
    page = PageResult(
        page_number=1,
        width_px=2480,
        height_px=3508,
        clean_page_image_path="/tmp/page_001_clean.png",
        crops=[crop],
        blocks=[block],
    )
    resp = DocumentAnalysisResponse(
        session_id="abc123",
        filename="ncert_ch12.pdf",
        page_count=1,
        pages=[page],
        processing_ms=123.4,
    )
    dumped = resp.model_dump_json()
    reloaded = DocumentAnalysisResponse.model_validate_json(dumped)
    assert reloaded.pages[0].blocks[0].diagram is not None
    assert reloaded.pages[0].blocks[0].diagram.components[0].value == "10 ohm"


def test_settings_defaults() -> None:
    cfg = Settings(_env_file=None)
    assert cfg.GROQ_VISION_MODEL == "qwen/qwen3.8-27b"
    assert cfg.GROQ_REPAIR_MODEL == "openai/gpt-oss-120b"
    assert cfg.RENDER_DPI == 300
    assert cfg.CROP_PAD_PX == 30
    assert cfg.MAX_PAGES == 20

    empty_temp_cfg = Settings(_env_file=None, TEMP_DIR="")
    assert empty_temp_cfg.TEMP_DIR.resolve() != Path.cwd().resolve()
    assert empty_temp_cfg.TEMP_DIR.name == "stemsense_sessions"


def test_cleanup_and_crop_path_security(tmp_path: Path) -> None:
    old_dir = tmp_path / "old_session"
    fresh_dir = tmp_path / "fresh_session"
    old_dir.mkdir()
    fresh_dir.mkdir()
    stale_time = time.time() - 3600
    os.utime(old_dir, (stale_time, stale_time))

    removed = cleanup_expired_sessions(tmp_path, ttl_seconds=600)
    assert removed == 1
    assert not old_dir.exists()
    assert fresh_dir.exists()

    png_path = fresh_dir / "page_001_r01_diagram.png"
    png_path.write_bytes(_make_png_bytes())

    cfg = Settings(_env_file=None, TEMP_DIR=tmp_path)
    assert resolve_crop_path("fresh_session", "page_001_r01_diagram.png", cfg) == png_path.resolve()

    with pytest.raises(FileNotFoundError):
        resolve_crop_path("../other", "page_001_r01_diagram.png", cfg)

    with pytest.raises(FileNotFoundError):
        resolve_crop_path("fresh_session", "secret.txt", cfg)


def test_health_and_analyze_api_with_mocked_pipeline(tmp_path: Path) -> None:
    from api.app.config import get_settings

    test_cfg = Settings(
        _env_file=None,
        GROQ_API_KEY="",
        TEMP_DIR=tmp_path,
        MAX_PAGES=5,
    )

    async def fake_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int = 300,
        pad_px: int = 30,
    ) -> list[PageResult]:
        assert len(file_bytes) > 0
        assert dpi == 300
        assert pad_px == 30
        clean_path = session_dir / "page_001_clean.png"
        crop_path = session_dir / "page_001_r01_equation.png"
        clean_path.write_bytes(_make_png_bytes(400, 600))
        crop_path.write_bytes(_make_png_bytes(200, 80, color=(240, 240, 240)))
        crop = RegionCrop(
            region_id="p1_r01",
            page_number=1,
            block_type=BlockType.equation,
            bbox=BBox(x1=20, y1=40, x2=220, y2=120),
            image_path=str(crop_path),
            image_width=200,
            image_height=80,
            order_index=0,
        )
        return [
            PageResult(
                page_number=1,
                width_px=400,
                height_px=600,
                clean_page_image_path=str(clean_path),
                crops=[crop],
                blocks=[],
            )
        ]

    async def fake_extract(
        page_clean_path: str,
        crops: list[RegionCrop],
        client: object,
    ) -> list[PageBlock]:
        assert Path(page_clean_path).exists()
        assert len(crops) == 1
        return [
            PageBlock(
                block_id="b_001",
                page_number=1,
                order_index=0,
                block_type=BlockType.equation,
                source_crop=crops[0],
                equation=EquationData(
                    latex=r"E = m c^2",
                    domain=EquationDomain.physics_units,
                    spoken_en="E equals m c squared",
                    spoken_hi="ई बराबर एम सी वर्ग",
                ),
            )
        ]

    def fake_verify(blocks: list[PageBlock]) -> list[PageBlock]:
        for blk in blocks:
            blk.verification = VerificationResult(
                tier_passed=2,
                valid_syntax=True,
                valid_symbolic=None,
                structural_valid=True,
                confidence=ConfidenceLevel.high,
            )
        return blocks

    app.dependency_overrides[get_settings] = lambda: test_cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "ingest_fn": fake_ingest,
        "extract_fn": fake_extract,
        "verify_fn": fake_verify,
        "groq_client": object(),
    }

    try:
        client = TestClient(app)

        health = client.get("/health")
        assert health.status_code == 200
        health_json = health.json()
        assert health_json["status"] == "ok"
        assert health_json["vision_model"] == "qwen/qwen3.8-27b"
        assert health_json["groq_configured"] is False

        bad_ext = client.post(
            "/api/v1/analyze",
            files={"file": ("notes.txt", b"hello", "text/plain")},
        )
        assert bad_ext.status_code == 400

        empty_file = client.post(
            "/api/v1/analyze",
            files={"file": ("empty.png", b"", "image/png")},
        )
        assert empty_file.status_code == 400

        resp = client.post(
            "/api/v1/analyze?include_base64=true",
            files={"file": ("sample.png", _make_png_bytes(300, 300), "image/png")},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["filename"] == "sample.png"
        assert body["page_count"] == 1
        session_id = body["session_id"]

        assert body["pages"][0]["clean_page_url"] == f"/api/v1/crops/{session_id}/page_001_clean.png"
        crop_obj = body["pages"][0]["crops"][0]
        assert crop_obj["crop_url"] == f"/api/v1/crops/{session_id}/page_001_r01_equation.png"
        assert crop_obj["image_base64"] is not None
        decoded = base64.b64decode(crop_obj["image_base64"])
        assert decoded.startswith(b"\x89PNG")

        block_obj = body["pages"][0]["blocks"][0]
        assert block_obj["equation"]["latex"] == r"E = m c^2"
        assert block_obj["verification"]["confidence"] == "high"

        crop_resp = client.get(crop_obj["crop_url"])
        assert crop_resp.status_code == 200
        assert crop_resp.headers["content-type"] == "image/png"
        assert crop_resp.content.startswith(b"\x89PNG")

        missing_crop = client.get(f"/api/v1/crops/{session_id}/missing.png")
        assert missing_crop.status_code == 404

        del_resp = client.delete(f"/api/v1/sessions/{session_id}")
        assert del_resp.status_code == 200
        assert client.get(crop_obj["crop_url"]).status_code == 404
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_text_hint_fast_path_skips_vlm_for_pdf_text(tmp_path: Path) -> None:
    from api.app.extract.parser import extract_page_blocks

    clean_path = tmp_path / "page_001_clean.png"
    crop_path = tmp_path / "page_001_r01_text.png"
    clean_path.write_bytes(_make_png_bytes(400, 600))
    crop_path.write_bytes(_make_png_bytes(200, 80))

    en_crop = RegionCrop(
        region_id="p001_r01",
        page_number=1,
        block_type=BlockType.text,
        bbox=BBox(x1=10, y1=10, x2=210, y2=90),
        image_path=str(crop_path),
        image_width=200,
        image_height=80,
        text_hint="11.4 OHM'S LAW\n11.4 OHM'S LAW\nIs there a relationship between V and I?",
        order_index=0,
    )
    hi_crop = RegionCrop(
        region_id="p001_r02",
        page_number=1,
        block_type=BlockType.text,
        bbox=BBox(x1=10, y1=100, x2=210, y2=180),
        image_path=str(crop_path),
        image_width=200,
        image_height=80,
        text_hint="ओम के नियम के अनुसार नियत ताप पर विभवांतर धारा के समानुपाती होता है।",
        order_index=1,
    )
    short_crop = RegionCrop(
        region_id="p001_r03",
        page_number=1,
        block_type=BlockType.text,
        bbox=BBox(x1=10, y1=190, x2=210, y2=270),
        image_path=str(crop_path),
        image_width=200,
        image_height=80,
        text_hint="Hi",
        order_index=2,
    )

    vlm_calls: list[list[str]] = []

    class _CountingClient:
        async def chat_vision_json(self, messages, image_paths=None, **_kwargs):
            vlm_calls.append(list(image_paths or []))
            return '{"text_en": "Short scanned text", "text_hi": ""}'

    blocks = await extract_page_blocks(
        clean_path,
        [en_crop, hi_crop, short_crop],
        client=_CountingClient(),
    )
    assert len(blocks) == 3
    # Only short_crop (< 8 non-space chars) should hit VLM.
    assert len(vlm_calls) == 1
    assert blocks[0].text_en == "11.4 OHM'S LAW\nIs there a relationship between V and I?"
    assert blocks[0].text_hi == ""
    assert blocks[1].text_en == ""
    assert "ओम के नियम" in (blocks[1].text_hi or "")
    assert blocks[2].text_en == "Short scanned text"


def test_tts_and_samples_endpoints(tmp_path: Path) -> None:
    from api.app.tts import SentenceTiming, TtsResult, WordTiming

    cache_key = "a" * 32
    mp3_file = tmp_path / f"{cache_key}.mp3"
    mp3_bytes = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" * 16
    mp3_file.write_bytes(mp3_bytes)

    async def fake_synth(
        text: str,
        lang: str = "en",
        voice: str | None = None,
        rate: float = 1.0,
        cache_dir: Path | None = None,
    ) -> TtsResult:
        assert text == "Ohm's law states V = I R."
        assert lang == "en"
        assert cache_dir == tmp_path
        return TtsResult(
            cache_key=cache_key,
            audio_path=mp3_file,
            audio_url=f"/api/v1/tts/audio/{cache_key}.mp3",
            duration_ms=1450.0,
            voice=voice or "orpheus:autumn",
            lang=lang,
            rate=rate,
            spoken_text="Ohm's law states V equals I times R.",
            sentences=[
                SentenceTiming(
                    index=0,
                    text="Ohm's law states V equals I times R.",
                    display_text=text,
                    start_ms=0.0,
                    end_ms=1450.0,
                    pause_after_ms=520,
                )
            ],
            word_timings=[
                WordTiming(
                    word="Ohm's",
                    start_ms=0.0,
                    end_ms=260.0,
                    sentence_index=0,
                    display_token_index=0,
                    display_word="Ohm's",
                )
            ],
            cached=False,
        )

    app.dependency_overrides[get_tts_dependencies] = lambda: {
        "synthesize_fn": fake_synth,
        "cache_dir": tmp_path,
    }
    try:
        client = TestClient(app)

        voices_resp = client.get("/api/v1/tts/voices")
        assert voices_resp.status_code == 200
        voice_ids = {v["id"] for v in voices_resp.json()["voices"]}
        assert "orpheus:autumn" in voice_ids
        assert "hi-IN-SwaraNeural" in voice_ids

        empty_resp = client.post("/api/v1/tts", json={"text": "   ", "lang": "en"})
        assert empty_resp.status_code == 400

        tts_resp = client.post(
            "/api/v1/tts",
            json={"text": "Ohm's law states V = I R.", "lang": "en", "rate": 1.0},
        )
        assert tts_resp.status_code == 200
        data = tts_resp.json()
        assert data["cache_key"] == cache_key
        assert data["audio_url"] == f"/api/v1/tts/audio/{cache_key}.mp3"
        assert data["duration_ms"] == 1450.0
        assert len(data["word_timings"]) == 1
        assert len(data["sentences"]) == 1

        audio_resp = client.get(data["audio_url"])
        assert audio_resp.status_code == 200
        assert audio_resp.headers["content-type"].startswith("audio/mpeg")
        assert audio_resp.content == mp3_bytes

        bad_key = client.get("/api/v1/tts/audio/not-a-valid-hex.mp3")
        assert bad_key.status_code == 400

        missing_key = client.get(f"/api/v1/tts/audio/{'b' * 32}.mp3")
        assert missing_key.status_code == 404

        samples_resp = client.get("/api/v1/samples")
        assert samples_resp.status_code == 200
        samples = samples_resp.json()["samples"]
        assert any(s["language"] == "en" for s in samples)
        assert any(s["sample_id"] == "openstax-wave-optics" for s in samples)
        if Path("data/ncert/hi").is_dir():
            assert any(s["language"] == "hi" for s in samples)
        assert len(samples) >= 6
    finally:
        app.dependency_overrides.clear()


def test_book_session_upload_lazy_page_and_cache(tmp_path: Path) -> None:
    import pymupdf
    from api.app.config import get_settings

    pdf = pymupdf.open()
    for i in range(3):
        pg = pdf.new_page(width=400, height=500)
        pg.insert_text((40, 80), f"Page {i + 1} content")
    pdf_bytes = pdf.tobytes()
    pdf.close()

    cfg = Settings(TEMP_DIR=tmp_path)
    calls: list[int] = []

    def fake_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        calls.append(page_number)
        clean_path = session_dir / f"page_{page_number:03d}_clean.png"
        clean_path.write_bytes(b"png")
        return [
            PageResult(
                page_number=page_number,
                width_px=400,
                height_px=500,
                clean_page_image_path=str(clean_path),
                crops=[],
                blocks=[],
            )
        ]

    async def fake_extract(page_clean_path: str, crops: list[RegionCrop], client: Any) -> list[PageBlock]:
        return [
            PageBlock(
                block_id=f"blk_{Path(page_clean_path).stem}",
                page_number=calls[-1],
                order_index=0,
                block_type=BlockType.text,
                text_en=f"Loaded page {calls[-1]}",
            )
        ]

    def fake_verify(blocks: list[PageBlock]) -> list[PageBlock]:
        return blocks

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "ingest_fn": fake_ingest,
        "extract_fn": fake_extract,
        "verify_fn": fake_verify,
        "groq_client": object(),
    }
    try:
        client = TestClient(app)
        up = client.post(
            "/api/v1/sessions/upload",
            files={"file": ("book.pdf", pdf_bytes, "application/pdf")},
        )
        assert up.status_code == 200
        meta = up.json()
        assert meta["filename"] == "book.pdf"
        assert meta["total_pages"] == 3
        sid = meta["session_id"]

        # First fetch of page 2 runs ingest once.
        p2_a = client.get(f"/api/v1/sessions/{sid}/pages/2")
        assert p2_a.status_code == 200
        body_a = p2_a.json()
        assert body_a["page_count"] == 3
        assert body_a["pages"][0]["page_number"] == 2
        assert body_a["pages"][0]["blocks"][0]["text_en"] == "Loaded page 2"
        assert calls == [2]

        # Second fetch of page 2 hits disk cache without re-running ingest.
        p2_b = client.get(f"/api/v1/sessions/{sid}/pages/2")
        assert p2_b.status_code == 200
        assert calls == [2]

        # Out-of-range page rejected cleanly.
        bad = client.get(f"/api/v1/sessions/{sid}/pages/99")
        assert bad.status_code == 422

        # Missing session returns 404.
        missing = client.get("/api/v1/sessions/nonexistent123/pages/1")
        assert missing.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_session_page_prefetch_endpoint_and_pass2_disabled(tmp_path: Path) -> None:
    import asyncio
    import inspect
    import pymupdf
    from api.app.config import get_settings
    from api.app.extract.groq_client import GroqClient
    from api.app.main import get_tutor_dependencies
    from api.app.pipeline import _PREFETCH_TASKS

    # Confirm Groq vision defaults fit under Groq OTPM=1000.
    sig = inspect.signature(GroqClient.chat_vision_json)
    assert sig.parameters["max_tokens"].default == 900

    pdf = pymupdf.open()
    for i in range(3):
        pg = pdf.new_page(width=400, height=500)
        pg.insert_text((40, 80), f"Page {i + 1} content")
    pdf_bytes = pdf.tobytes()
    pdf.close()

    cfg = Settings(_env_file=None, TEMP_DIR=tmp_path)
    ingest_calls: list[int] = []
    pass2_flags: list[bool] = []
    narrate_calls: list[tuple[str, int]] = []

    def fake_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        ingest_calls.append(page_number)
        clean_path = session_dir / f"page_{page_number:03d}_clean.png"
        clean_path.write_bytes(b"png")
        return [
            PageResult(
                page_number=page_number,
                width_px=400,
                height_px=500,
                clean_page_image_path=str(clean_path),
                crops=[],
                blocks=[],
            )
        ]

    async def fake_extract(
        page_clean_path: str,
        crops: list[RegionCrop],
        client: object,
        enable_pass2_audit: bool = True,
    ) -> list[PageBlock]:
        pass2_flags.append(enable_pass2_audit)
        await asyncio.sleep(0.05)
        return [
            PageBlock(
                block_id=f"blk_{Path(page_clean_path).stem}",
                page_number=ingest_calls[-1],
                order_index=0,
                block_type=BlockType.text,
                text_en=f"Prefetched page {ingest_calls[-1]}",
            )
        ]

    def fake_verify(blocks: list[PageBlock]) -> list[PageBlock]:
        return blocks

    async def fake_narrate_page(**kwargs: object) -> dict[str, object]:
        blocks = kwargs.get("blocks")
        lang = str(kwargs.get("lang", "en"))
        count = len(blocks) if isinstance(blocks, list) else 0
        narrate_calls.append((lang, count))
        return {}

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "ingest_fn": fake_ingest,
        "extract_fn": fake_extract,
        "verify_fn": fake_verify,
        "groq_client": object(),
    }
    app.dependency_overrides[get_tutor_dependencies] = lambda: {
        "narrate_page_fn": fake_narrate_page,
        "cache_dir": tmp_path / "tutor_cache",
    }
    try:
        client = TestClient(app)
        up = client.post(
            "/api/v1/sessions/upload",
            files={"file": ("book.pdf", pdf_bytes, "application/pdf")},
        )
        assert up.status_code == 200
        sid = up.json()["session_id"]

        # Validation errors: 404 missing session, 422 invalid/out-of-range page.
        assert client.post("/api/v1/sessions/nonexistent123/prefetch/1").status_code == 404
        assert client.post(f"/api/v1/sessions/{sid}/prefetch/0").status_code == 422
        assert client.post(f"/api/v1/sessions/{sid}/prefetch/99").status_code == 422

        # Note: TestClient runs each request cleanly; test queued -> cached via API.
        pf_resp = client.post(f"/api/v1/sessions/{sid}/prefetch/2?lang=hi")
        assert pf_resp.status_code == 202
        assert pf_resp.json() == {
            "status": "queued",
            "session_id": sid,
            "page_number": 2,
        }

        # Wait briefly inside a direct GET / cache poll or run prefetch dedup via asyncio.
        async def _verify_dedup_and_completion() -> None:
            from api.app.pipeline import schedule_session_page_prefetch

            status1 = schedule_session_page_prefetch(
                sid,
                3,
                lang="en",
                settings_obj=cfg,
                ingest_fn=fake_ingest,
                extract_fn=fake_extract,
                verify_fn=fake_verify,
                groq_client=object(),
                narrate_page_fn=fake_narrate_page,
                tutor_cache_dir=tmp_path / "tutor_cache",
            )
            assert status1 == "queued"
            status2 = schedule_session_page_prefetch(
                sid,
                3,
                lang="en",
                settings_obj=cfg,
                ingest_fn=fake_ingest,
                extract_fn=fake_extract,
                verify_fn=fake_verify,
                groq_client=object(),
                narrate_page_fn=fake_narrate_page,
                tutor_cache_dir=tmp_path / "tutor_cache",
            )
            assert status2 == "running"
            task = _PREFETCH_TASKS[(sid, 3)]
            await task
            assert (sid, 3) not in _PREFETCH_TASKS
            status3 = schedule_session_page_prefetch(
                sid,
                3,
                lang="en",
                settings_obj=cfg,
            )
            assert status3 == "cached"

        asyncio.run(_verify_dedup_and_completion())

        # Endpoint should now report cached immediately for page 3.
        pf_cached = client.post(f"/api/v1/sessions/{sid}/prefetch/3?lang=en")
        assert pf_cached.status_code == 202
        assert pf_cached.json() == {
            "status": "cached",
            "session_id": sid,
            "page_number": 3,
        }

        assert 3 in ingest_calls
        assert False in pass2_flags
        assert ("en", 1) in narrate_calls
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_groq_rate_limit_retry_capped_at_one_and_6s(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import httpx
    from groq import RateLimitError
    from api.app.extract.groq_client import GroqClient

    sleep_delays: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleep_delays.append(delay)

    monkeypatch.setattr("api.app.extract.groq_client.asyncio.sleep", fake_sleep)

    req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    resp = httpx.Response(429, headers={"retry-after": "30"}, request=req)
    attempts = 0

    async def always_429() -> None:
        nonlocal attempts
        attempts += 1
        raise RateLimitError("OTPM limit reached", response=resp, body=None)

    client = GroqClient(api_key="test-key", max_retries=3, base_delay=0.5, async_client=object())
    with pytest.raises(RateLimitError):
        await client._call_with_retry(always_429)

    assert attempts == 2  # initial call + 1 retry
    assert sleep_delays == [6.0]
