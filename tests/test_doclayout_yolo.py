"""Unit and integration tests for DocLayout-YOLO ONNX layout and formula detection."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import threading
import time
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import numpy as np
import pymupdf
import pytest

from api.app.config import Settings, get_settings
from api.app.ingest.layout import (
    DocLayoutONNXDetector,
    LayoutClass,
    clear_onnx_detector_cache,
    detect_page_layout,
    ensure_onnx_model_path,
    get_onnx_detector,
    is_layout_model_ready,
    is_yolo_disabled,
    resolve_onnx_model_path,
)
from api.app.ingest.normalize import normalize_pdf
from api.app.main import app
from scripts import fetch_layout_model

_REPO_ROOT = Path(__file__).resolve().parents[1]
_MODEL_PATH = _REPO_ROOT / ".cache" / "models" / fetch_layout_model.MODEL_FILENAME
_OPENSTAX_CALC_PDF = _REPO_ROOT / "data" / "openstax_chapters" / "openstax-calculus-integrals.pdf"
_EXPECTED_SHA256 = "fece9af02f618b603ff7921ccec6861d13e7e1f9830e091dfb7e8ad9311e5b21"


def _make_simple_pdf_bytes() -> bytes:
    """Create a minimal single-page PDF with text and a simple vector diagram."""
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((72, 96), "Sample physics problem for deterministic layout fallback.", fontsize=12)
    page.insert_text((72, 130), "E = mc^2", fontsize=14)
    shape = page.new_shape()
    shape.draw_rect(pymupdf.Rect(72, 180, 260, 320))
    shape.draw_line((72, 180), (260, 320))
    shape.finish(color=(0, 0, 0), width=1.5)
    shape.commit()
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


@pytest.fixture(autouse=True)
def _reset_onnx_cache():
    clear_onnx_detector_cache()
    yield
    clear_onnx_detector_cache()


def test_disable_yolo_env_falls_back_without_inference_or_download(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """STEMSENSE_DISABLE_YOLO=1 forces deterministic PyMuPDF fallback with zero downloads/ONNX."""
    monkeypatch.setenv("STEMSENSE_DISABLE_YOLO", "1")
    monkeypatch.delenv("STEMSENSE_DOWNLOAD_MODELS", raising=False)

    assert is_yolo_disabled() is True
    assert ensure_onnx_model_path() is None
    assert is_layout_model_ready() is False

    page = normalize_pdf(_make_simple_pdf_bytes(), dpi=150)[0]
    with (
        patch("api.app.ingest.layout.ort.InferenceSession", side_effect=AssertionError("ONNX must not load")),
        patch("scripts.fetch_layout_model.download_layout_model", side_effect=AssertionError("must not download")),
    ):
        regions = detect_page_layout(page, allow_download=True)

    assert regions
    assert all(r.source != "onnx" for r in regions)


def test_missing_model_path_falls_back_cleanly_without_downloading(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Nonexistent model path/dir falls back cleanly to PyMuPDF layout without downloading."""
    monkeypatch.delenv("STEMSENSE_DISABLE_YOLO", raising=False)
    monkeypatch.delenv("STEMSENSE_DOWNLOAD_MODELS", raising=False)

    missing_dir = tmp_path / "no_models_here"
    missing_file = tmp_path / "missing.onnx"

    assert resolve_onnx_model_path(model_dir=missing_dir, model_path=missing_file, allow_download=False) is None
    assert is_layout_model_ready(model_dir=missing_dir, model_path=missing_file) is False

    page = normalize_pdf(_make_simple_pdf_bytes(), dpi=150)[0]
    with (
        patch("api.app.ingest.layout.ort.InferenceSession", side_effect=AssertionError("ONNX must not load")),
        patch("scripts.fetch_layout_model.download_layout_model", side_effect=AssertionError("must not download")),
    ):
        regions = detect_page_layout(
            page,
            model_dir=missing_dir,
            model_path=missing_file,
            allow_download=False,
        )

    assert regions
    assert all(r.source != "onnx" for r in regions)


def test_preprocess_parse_outputs_rescaling_and_isolate_formula_routing(tmp_path: Path) -> None:
    """Verify 1024x1024 letterbox -> 300-DPI pixel rescaling and class 8 -> equation routing."""
    dummy_onnx = tmp_path / "dummy.onnx"
    dummy_onnx.write_bytes(b"fake-onnx")

    orig_w, orig_h = 2550, 3300  # 8.5x11" US Letter at 300 DPI
    page_img = np.full((orig_h, orig_w, 3), 255, dtype=np.uint8)

    # End-to-end DocStructBench output tensor (1, 300, 6): [x1, y1, x2, y2, score, class_id]
    raw = np.zeros((1, 300, 6), dtype=np.float32)
    raw[0, 0] = [240.0, 200.0, 780.0, 310.0, 0.91, 8.0]   # isolate_formula -> equation
    raw[0, 1] = [200.0, 400.0, 820.0, 700.0, 0.87, 3.0]   # figure -> figure
    raw[0, 2] = [200.0, 730.0, 800.0, 830.0, 0.84, 1.0]   # plain text -> text
    raw[0, 3] = [150.0, 20.0, 850.0, 60.0, 0.95, 2.0]     # abandon -> dropped
    raw[0, 4] = [790.0, 220.0, 840.0, 280.0, 0.89, 9.0]   # formula_caption -> dropped
    raw[0, 5] = [250.0, 880.0, 600.0, 950.0, 0.15, 8.0]   # low conf -> dropped
    raw[0, 6] = [260.0, 860.0, 760.0, 960.0, 0.77, 7.99]  # rounds to 8 -> equation

    fake_input = MagicMock()
    fake_input.name = "images"
    fake_session = MagicMock()
    fake_session.get_inputs.return_value = [fake_input]
    fake_session.run.return_value = [raw]

    with patch("api.app.ingest.layout.ort.InferenceSession", return_value=fake_session):
        detector = DocLayoutONNXDetector(dummy_onnx, imgsz=1024, conf_threshold=0.28, iou_threshold=0.45)
        blob, scale, pad_x, pad_y = detector._preprocess(page_img)
        assert blob.shape == (1, 3, 1024, 1024)
        assert blob.dtype == np.float32
        assert blob.flags["C_CONTIGUOUS"]
        assert 0.0 <= float(blob.min()) and float(blob.max()) <= 1.0

        expected_scale = 1024.0 / 3300.0
        assert scale == pytest.approx(expected_scale, rel=1e-6)
        assert pad_x > 0.0
        assert pad_y == 0.0

        regions = detector.detect(page_img)

    # Abandon, formula_caption, and low-confidence formula must be filtered out
    assert len(regions) == 4
    assert all(r.source == "onnx" for r in regions)

    eq_regions = [r for r in regions if r.layout_class == LayoutClass.equation]
    assert len(eq_regions) == 2

    top_eq = max(eq_regions, key=lambda r: r.confidence)
    assert top_eq.confidence == pytest.approx(0.91, abs=1e-5)
    assert top_eq.x1 == max(0, min(orig_w, int(np.floor((240.0 - pad_x) / scale))))
    assert top_eq.y1 == max(0, min(orig_h, int(np.floor((200.0 - pad_y) / scale))))
    assert top_eq.x2 == max(0, min(orig_w, int(np.ceil((780.0 - pad_x) / scale))))
    assert top_eq.y2 == max(0, min(orig_h, int(np.ceil((310.0 - pad_y) / scale))))

    fig_regions = [r for r in regions if r.layout_class == LayoutClass.figure]
    text_regions = [r for r in regions if r.layout_class == LayoutClass.text]
    assert len(fig_regions) == 1
    assert len(text_regions) == 1


def test_get_onnx_detector_thread_safe_singleton_and_cache_clear(tmp_path: Path) -> None:
    """Concurrent get_onnx_detector() calls share one instance until cache is cleared."""
    dummy_onnx = tmp_path / "singleton.onnx"
    dummy_onnx.write_bytes(b"fake-onnx-weights")

    call_count = 0
    count_lock = threading.Lock()
    barrier = threading.Barrier(8)

    def fake_session_factory(*args, **kwargs):
        nonlocal call_count
        time.sleep(0.03)
        with count_lock:
            call_count += 1
        session = MagicMock()
        inp = MagicMock()
        inp.name = "images"
        session.get_inputs.return_value = [inp]
        return session

    def worker(_: int) -> DocLayoutONNXDetector:
        barrier.wait(timeout=5.0)
        return get_onnx_detector(dummy_onnx)

    with patch("api.app.ingest.layout.ort.InferenceSession", side_effect=fake_session_factory):
        with ThreadPoolExecutor(max_workers=8) as pool:
            instances = list(pool.map(worker, range(8)))

        assert len({id(inst) for inst in instances}) == 1
        assert call_count == 1

        clear_onnx_detector_cache()
        reloaded = get_onnx_detector(dummy_onnx)
        assert id(reloaded) != id(instances[0])
        assert call_count == 2


def test_fetch_layout_model_sha256_constant_and_check_flag(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify pinned SHA256 constant and --check failure modes for missing/corrupt files."""
    assert fetch_layout_model.MODEL_SHA256 == _EXPECTED_SHA256

    missing = tmp_path / "absent.onnx"
    assert fetch_layout_model.main(["--check", "--dest", str(missing)]) == 1
    assert "not found" in capsys.readouterr().out.lower()

    corrupt = tmp_path / "corrupt.onnx"
    corrupt.write_bytes(b"not-the-real-onnx-weights")
    assert fetch_layout_model.main(["--check", "--dest", str(corrupt)]) == 1
    assert "sha256 mismatch" in capsys.readouterr().out.lower()

    sample_payload = b"deterministic-sha256-test-bytes"
    sample_file = tmp_path / "sample.bin"
    sample_file.write_bytes(sample_payload)
    expected = hashlib.sha256(sample_payload).hexdigest()
    assert fetch_layout_model.verify_file(sample_file, expected) is True
    assert fetch_layout_model.verify_file(sample_file, "0" * 64) is False


def test_health_reports_layout_model_ready_flag(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /health exposes layout_model_ready bool accurately across disabled and ready states."""
    test_cfg = Settings(_env_file=None, GROQ_API_KEY="", TEMP_DIR=tmp_path, MAX_PAGES=5)
    app.dependency_overrides[get_settings] = lambda: test_cfg
    try:
        client = TestClient(app)

        monkeypatch.setenv("STEMSENSE_DISABLE_YOLO", "1")
        resp_off = client.get("/health")
        assert resp_off.status_code == 200
        body_off = resp_off.json()
        assert body_off["layout_model_ready"] is False
        assert body_off["layout_model_path"] is None

        fake_model = tmp_path / fetch_layout_model.MODEL_FILENAME
        fake_model.write_bytes(b"placeholder")
        monkeypatch.delenv("STEMSENSE_DISABLE_YOLO", raising=False)
        with patch("api.app.ingest.layout.resolve_onnx_model_path", return_value=fake_model):
            resp_on = client.get("/health")
        assert resp_on.status_code == 200
        body_on = resp_on.json()
        assert body_on["layout_model_ready"] is True
        assert body_on["layout_model_path"] == str(fake_model)
    finally:
        app.dependency_overrides.clear()


@pytest.mark.skipif(
    is_yolo_disabled() or not _MODEL_PATH.is_file() or not _OPENSTAX_CALC_PDF.is_file(),
    reason="Requires DocLayout-YOLO ONNX weights, YOLO enabled, and OpenStax Calculus PDF.",
)
def test_openstax_calculus_page2_real_onnx_detects_equations() -> None:
    """Integration check: real ONNX inference on OpenStax Calculus p2 finds isolate_formula equations."""
    pdf_bytes = _OPENSTAX_CALC_PDF.read_bytes()
    pages = normalize_pdf(pdf_bytes, dpi=300, page_number=2)
    assert len(pages) == 1

    regions = detect_page_layout(pages[0], model_path=_MODEL_PATH, allow_download=False)
    eq_regions = [r for r in regions if r.layout_class == LayoutClass.equation]
    assert len(eq_regions) > 0
    assert any(r.source == "onnx" for r in eq_regions)
