"""Tests for SSE streaming page-analysis endpoint."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import pymupdf
from fastapi.testclient import TestClient

from api.app.config import Settings, get_settings
from api.app.main import app, get_pipeline_dependencies
from api.app.schemas import (
    BBox,
    BlockType,
    ConfidenceLevel,
    DocumentAnalysisResponse,
    PageBlock,
    PageResult,
    RegionCrop,
    VerificationResult,
)


def _make_pdf_bytes(num_pages: int = 2) -> bytes:
    pdf = pymupdf.open()
    for i in range(num_pages):
        pg = pdf.new_page(width=400, height=500)
        pg.insert_text((40, 80), f"Page {i + 1} content")
    data = pdf.tobytes()
    pdf.close()
    return data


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


def _upload_session(client: TestClient, num_pages: int = 2) -> str:
    resp = client.post(
        "/api/v1/sessions/upload",
        files={"file": ("book.pdf", _make_pdf_bytes(num_pages), "application/pdf")},
    )
    assert resp.status_code == 200
    return str(resp.json()["session_id"])


def test_sse_stream_sequence_schema_and_headers(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path)

    def fake_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        clean_path = session_dir / f"page_{page_number:03d}_clean.png"
        clean_path.write_bytes(b"png")
        crop_path = session_dir / f"page_{page_number:03d}_r0.png"
        crop_path.write_bytes(b"png")
        return [
            PageResult(
                page_number=page_number,
                width_px=400,
                height_px=500,
                clean_page_image_path=str(clean_path),
                crops=[
                    RegionCrop(
                        region_id="r0",
                        page_number=page_number,
                        order_index=0,
                        block_type=BlockType.text,
                        bbox=BBox(x1=10, y1=10, x2=200, y2=100),
                        image_path=str(crop_path),
                        image_width=190,
                        image_height=90,
                    )
                ],
                blocks=[],
            )
        ]

    async def fake_extract(
        page_clean_path: str,
        crops: list[RegionCrop],
        client: Any,
    ) -> list[PageBlock]:
        return [
            PageBlock(
                block_id="blk_1",
                page_number=1,
                order_index=0,
                block_type=BlockType.text,
                text_en="First block",
                source_crop=crops[0] if crops else None,
            ),
            PageBlock(
                block_id="blk_2",
                page_number=1,
                order_index=1,
                block_type=BlockType.text,
                text_en="Second block",
            ),
        ]

    def fake_verify(blocks: list[PageBlock]) -> list[PageBlock]:
        for b in blocks:
            b.verification = VerificationResult(
                tier_passed=3,
                valid_syntax=True,
                valid_symbolic=None,
                structural_valid=True,
                confidence=ConfidenceLevel.high,
            )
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
        sid = _upload_session(client, num_pages=2)

        resp = client.post(f"/api/v1/sessions/{sid}/pages/1/analyze-stream")
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        assert resp.headers.get("cache-control") == "no-cache"
        assert resp.headers.get("x-accel-buffering") == "no"

        events = _parse_sse_events(resp.text)
        names = [e[0] for e in events]
        assert "stage" in names
        assert "block_ready" in names
        assert names[-1] == "done"

        stage_events = [d for n, d in events if n == "stage"]
        assert stage_events[0]["stage"] == "layout"
        assert any(s["stage"] == "cropping" for s in stage_events)
        assert any(s["stage"] == "extracting" for s in stage_events)
        assert any(s["stage"] == "verifying" for s in stage_events)
        assert any(s["stage"] == "narrating" for s in stage_events)

        block_events = [d for n, d in events if n == "block_ready"]
        assert len(block_events) == 2
        assert block_events[0]["index"] == 1
        assert block_events[0]["total_blocks"] == 2
        assert block_events[0]["verified_count"] == 1
        assert block_events[1]["index"] == 2
        assert block_events[1]["verified_count"] == 2

        done_payload = events[-1][1]
        assert done_payload["cached"] is False
        assert isinstance(done_payload["elapsed_ms"], int)
        streamed_page = DocumentAnalysisResponse.model_validate(done_payload["page"])

        # Compare schema against the synchronous endpoint (served from cache written by stream)
        sync_resp = client.get(f"/api/v1/sessions/{sid}/pages/1")
        assert sync_resp.status_code == 200
        sync_page = DocumentAnalysisResponse.model_validate(sync_resp.json())
        assert streamed_page.session_id == sync_page.session_id
        assert streamed_page.page_count == sync_page.page_count
        assert len(streamed_page.pages[0].blocks) == len(sync_page.pages[0].blocks)
        assert [b.block_id for b in streamed_page.pages[0].blocks] == [
            b.block_id for b in sync_page.pages[0].blocks
        ]
    finally:
        app.dependency_overrides.clear()


def test_sse_invalid_session_id_traversal_returns_400(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path)
    app.dependency_overrides[get_settings] = lambda: cfg
    try:
        client = TestClient(app)
        resp = client.post("/api/v1/sessions/..invalid!/pages/1/analyze-stream")
        assert resp.status_code == 400

        missing_resp = client.post("/api/v1/sessions/valid_missing_session_id/pages/1/analyze-stream")
        assert missing_resp.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_sse_cached_page_streams_under_100ms(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path)
    ingest_calls = 0

    def fake_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        nonlocal ingest_calls
        ingest_calls += 1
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
        client: Any,
    ) -> list[PageBlock]:
        return [
            PageBlock(
                block_id="blk_cached",
                page_number=1,
                order_index=0,
                block_type=BlockType.text,
                text_en="Cached text block",
            )
        ]

    def fake_verify(blocks: list[PageBlock]) -> list[PageBlock]:
        for b in blocks:
            b.verification = VerificationResult(
                tier_passed=3,
                valid_syntax=True,
                valid_symbolic=None,
                structural_valid=True,
                confidence=ConfidenceLevel.high,
            )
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
        sid = _upload_session(client, num_pages=1)

        # Populate cache via sync endpoint
        warm = client.get(f"/api/v1/sessions/{sid}/pages/1")
        assert warm.status_code == 200
        assert ingest_calls == 1

        started = time.perf_counter()
        resp = client.post(f"/api/v1/sessions/{sid}/pages/1/analyze-stream")
        elapsed_ms = (time.perf_counter() - started) * 1000.0

        assert resp.status_code == 200
        assert ingest_calls == 1  # Served strictly from cache
        assert elapsed_ms < 100.0

        events = _parse_sse_events(resp.text)
        assert events[0][0] == "stage"
        assert events[1][0] == "block_ready"
        assert events[-1][0] == "done"
        assert events[-1][1]["cached"] is True
        assert events[-1][1]["elapsed_ms"] < 100
    finally:
        app.dependency_overrides.clear()


def test_sse_emits_error_event_on_pipeline_failure(tmp_path: Path) -> None:
    cfg = Settings(TEMP_DIR=tmp_path)

    def failing_ingest(
        file_bytes: bytes,
        filename: str,
        session_dir: Path,
        dpi: int,
        pad_px: int,
        page_number: int = 1,
    ) -> list[PageResult]:
        raise RuntimeError("synthetic layout crash")

    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_pipeline_dependencies] = lambda: {
        "ingest_fn": failing_ingest,
        "groq_client": object(),
    }
    try:
        client = TestClient(app)
        sid = _upload_session(client, num_pages=1)

        resp = client.post(f"/api/v1/sessions/{sid}/pages/1/analyze-stream")
        assert resp.status_code == 200
        events = _parse_sse_events(resp.text)
        assert events[-1][0] == "error"
        err = events[-1][1]
        assert err["code"] == "RuntimeError"
        assert "synthetic layout crash" in err["message"]
        assert err["stage"] == "layout"
    finally:
        app.dependency_overrides.clear()
