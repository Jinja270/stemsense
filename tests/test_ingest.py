"""Comprehensive tests for the lossless 300-DPI PDF/image ingestion and cropping engine."""

from __future__ import annotations

import io
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
import pymupdf
import pytest
from PIL import Image

from api.app.ingest import (
    DetectedRegion,
    DocLayoutONNXDetector,
    LayoutClass,
    detect_page_layout,
    ingest_document,
    ingest_document_sync,
    normalize_image,
    normalize_pdf,
)
from api.app.ingest.cropper import export_page_crops
from api.app.ingest.normalize import estimate_skew_angle
from api.app.schemas import BlockType


def _build_synthetic_ncert_pdf() -> tuple[bytes, dict[str, tuple[float, float, float, float]]]:
    """Create a realistic NCERT-style PDF page with vector circuit, labels, equation, table, and text."""
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)  # A4 in PDF points

    # Top prose paragraph
    page.insert_text(
        (50, 60),
        "Ohm's Law states that the current flowing through a metallic conductor is",
        fontsize=11,
    )
    page.insert_text(
        (50, 76),
        "directly proportional to the potential difference across its ends.",
        fontsize=11,
    )

    # Display equation
    eq_rect = (180, 108, 390, 130)
    page.insert_text((200, 124), "V = I * R    (1.1)", fontsize=13)

    # Vector circuit diagram: loop from (140, 200) to (340, 310)
    shape = page.new_shape()
    # Top wire left -> resistor -> top wire right
    shape.draw_line((140, 200), (200, 200))
    # Zigzag resistor between x=200..260
    zigzag = [
        (200, 200),
        (208, 190),
        (216, 210),
        (224, 190),
        (232, 210),
        (240, 190),
        (248, 210),
        (256, 200),
    ]
    for idx in range(len(zigzag) - 1):
        shape.draw_line(zigzag[idx], zigzag[idx + 1])
    shape.draw_line((256, 200), (340, 200))
    # Right wire down
    shape.draw_line((340, 200), (340, 310))
    # Bottom wire back
    shape.draw_line((340, 310), (140, 310))
    # Left wire with battery symbol
    shape.draw_line((140, 200), (140, 245))
    shape.draw_line((124, 245), (156, 245))  # long plate (+)
    shape.draw_line((132, 257), (148, 257))  # short plate (-)
    shape.draw_line((140, 257), (140, 310))
    # Junction dot & arrow head
    shape.draw_circle((140, 200), 3)
    shape.draw_circle((340, 200), 3)
    shape.finish(width=1.5, color=(0, 0, 0))
    shape.commit()

    # Edge labels placed slightly outside the vector wire bounding box
    page.insert_text((198, 180), "R1 = 10 ohm", fontsize=10)
    page.insert_text((94, 255), "5 V", fontsize=10)
    page.insert_text((126, 238), "+", fontsize=10)
    page.insert_text((185, 336), "Fig. 1.1 Simple resistive circuit", fontsize=10)

    # Bordered 3x3 Table
    tbl_x0, tbl_y0 = 80, 400
    col_w = 135
    row_h = 34
    t_shape = page.new_shape()
    for r in range(4):
        y = tbl_y0 + r * row_h
        t_shape.draw_line((tbl_x0, y), (tbl_x0 + 3 * col_w, y))
    for c in range(4):
        x = tbl_x0 + c * col_w
        t_shape.draw_line((x, tbl_y0), (x, tbl_y0 + 3 * row_h))
    t_shape.finish(width=1.2, color=(0, 0, 0))
    t_shape.commit()

    headers = ["Material", "Resistivity", "Unit"]
    rows = [
        ["Copper", "1.62e-8", "ohm-m"],
        ["Glass", "1.0e10", "ohm-m"],
    ]
    for c_idx, h_text in enumerate(headers):
        page.insert_text((tbl_x0 + c_idx * col_w + 10, tbl_y0 + 22), h_text, fontsize=10)
    for r_idx, r_vals in enumerate(rows):
        for c_idx, val in enumerate(r_vals):
            page.insert_text(
                (tbl_x0 + c_idx * col_w + 10, tbl_y0 + (r_idx + 1) * row_h + 22),
                val,
                fontsize=10,
            )
    page.insert_text((80, 390), "Table 1.1 Resistivity of common materials", fontsize=10)

    # Bottom prose paragraph
    page.insert_text(
        (50, 565),
        "Notice that metals have very low resistivity while insulators have high values.",
        fontsize=11,
    )

    pdf_bytes = doc.tobytes()
    doc.close()

    # Exact PDF-point bounds of key elements for clipping assertions
    pt_bounds = {
        "circuit_with_labels": (94.0, 170.0, 343.0, 313.0),
        "equation": eq_rect,
        "table": (float(tbl_x0), float(tbl_y0), float(tbl_x0 + 3 * col_w), float(tbl_y0 + 3 * row_h)),
    }
    return pdf_bytes, pt_bounds


def _build_two_column_pdf() -> bytes:
    """Create a two-column PDF page with a full-width title and blocks in both columns."""
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # Full-width top heading/banner
    page.insert_text(
        (60, 55),
        "Chapter 2: Electrostatics and Capacitance Across Parallel Plates",
        fontsize=13,
    )

    # Left column blocks
    page.insert_text((45, 130), "Left column first paragraph explaining Gauss law.", fontsize=10)
    page.insert_text((45, 280), "Left column second paragraph on electric flux density.", fontsize=10)

    # Right column blocks (placed at same / higher y than second left block)
    page.insert_text((325, 130), "Right column first paragraph introducing capacitance.", fontsize=10)
    page.insert_text((325, 280), "Right column second paragraph on dielectric constant.", fontsize=10)

    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


def _build_skewed_shadowed_scan(angle_deg: float = 4.5) -> bytes:
    """Create a synthetic camera-scan PNG with text, diagram, skew, and uneven shadow."""
    w, h = 1400, 1800
    canvas = np.full((h, w, 3), 245, dtype=np.uint8)

    # Draw horizontal text-like lines near top
    for y_base in (140, 190, 240):
        for x_word in range(120, 1180, 150):
            cv2.rectangle(canvas, (x_word, y_base), (x_word + 110, y_base + 22), (25, 25, 25), -1)

    # Draw a crisp diagram (circle + axes + triangle) in the middle
    cv2.line(canvas, (250, 820), (1050, 820), (20, 20, 20), 5)
    cv2.line(canvas, (250, 420), (250, 820), (20, 20, 20), 5)
    cv2.circle(canvas, (620, 620), 130, (20, 20, 20), 5)
    cv2.line(canvas, (250, 820), (920, 460), (20, 20, 20), 4)

    # Draw lower text lines
    for y_base in (1100, 1150):
        for x_word in range(120, 1100, 160):
            cv2.rectangle(canvas, (x_word, y_base), (x_word + 115, y_base + 22), (25, 25, 25), -1)

    # Rotate to introduce skew
    center = (w / 2.0, h / 2.0)
    rot_mat = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    skewed = cv2.warpAffine(
        canvas,
        rot_mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(240, 240, 240),
    )

    # Apply directional shadow illumination gradient (left-top bright, bottom-right shadowed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    shadow = 1.0 - 0.45 * (xx / w) - 0.25 * (yy / h)
    shadowed = np.clip(skewed.astype(np.float32) * shadow[..., None], 0, 255).astype(np.uint8)

    ok, encoded = cv2.imencode(".png", cv2.cvtColor(shadowed, cv2.COLOR_RGB2BGR))
    assert ok
    return encoded.tobytes()


def test_ingest_synthetic_ncert_pdf_300dpi_and_no_clipping(tmp_path: Path) -> None:
    pdf_bytes, pt_bounds = _build_synthetic_ncert_pdf()
    session_dir = tmp_path / "session_pdf"

    pages = ingest_document_sync(
        file_bytes=pdf_bytes,
        filename="ncert_sample.pdf",
        session_dir=session_dir,
        dpi=300,
        pad_px=30,
    )

    assert len(pages) == 1
    page = pages[0]

    scale = 300.0 / 72.0
    expected_w = int(round(595 * scale))
    expected_h = int(round(842 * scale))
    assert abs(page.width_px - expected_w) <= 2
    assert abs(page.height_px - expected_h) <= 2

    clean_path = Path(page.clean_page_image_path)
    assert clean_path.is_file()
    assert clean_path.name == "page_001_clean.png"
    with Image.open(clean_path) as im:
        assert im.format == "PNG"
        assert im.size == (page.width_px, page.height_px)

    assert len(page.crops) >= 4
    block_types = {c.block_type for c in page.crops}
    assert BlockType.diagram in block_types
    assert BlockType.table in block_types
    assert BlockType.equation in block_types
    assert BlockType.text in block_types

    # Verify every crop file exists, matches metadata dimensions, and reading order is valid
    for idx, crop in enumerate(page.crops):
        assert crop.order_index == idx
        crop_path = Path(crop.image_path)
        assert crop_path.is_file()
        assert crop_path.name.startswith(f"page_001_r{idx + 1:02d}_")
        with Image.open(crop_path) as cim:
            assert cim.format == "PNG"
            assert cim.size == (crop.image_width, crop.image_height)
        assert crop.image_width == crop.bbox.width
        assert crop.image_height == crop.bbox.height

    # Verify vector circuit + edge labels ('R1 = 10 ohm', '5 V', '+') are NOT clipped
    diagrams = [c for c in page.crops if c.block_type == BlockType.diagram]
    assert len(diagrams) == 1
    diag = diagrams[0]
    assert diag.caption_text is not None
    assert "Fig. 1.1" in diag.caption_text

    cx0, cy0, cx1, cy1 = [v * scale for v in pt_bounds["circuit_with_labels"]]
    assert diag.bbox.x1 <= int(cx0)
    assert diag.bbox.y1 <= int(cy0)
    assert diag.bbox.x2 >= int(cx1)
    assert diag.bbox.y2 >= int(cy1)

    # Verify table caption associated cleanly
    tables = [c for c in page.crops if c.block_type == BlockType.table]
    assert len(tables) == 1
    assert tables[0].caption_text is not None
    assert "Table 1.1" in tables[0].caption_text

    # Verify top-to-bottom reading order on single-column page
    y1_values = [c.bbox.y1 for c in page.crops]
    assert y1_values == sorted(y1_values)


def test_two_column_reading_order(tmp_path: Path) -> None:
    pdf_bytes = _build_two_column_pdf()
    pages = ingest_document_sync(
        file_bytes=pdf_bytes,
        filename="two_col.pdf",
        session_dir=tmp_path / "two_col",
        dpi=300,
        pad_px=20,
    )
    assert len(pages) == 1
    crops = pages[0].crops
    assert len(crops) >= 5

    # Full-width banner should be first
    assert crops[0].bbox.width > pages[0].width_px * 0.55

    # Left column crops (center_x < midpoint) must precede right column crops
    mid_x = pages[0].width_px * 0.5
    body_crops = crops[1:]
    col_sides = ["L" if 0.5 * (c.bbox.x1 + c.bbox.x2) <= mid_x else "R" for c in body_crops]
    assert "L" in col_sides and "R" in col_sides
    first_right = col_sides.index("R")
    assert all(side == "L" for side in col_sides[:first_right])
    assert all(side == "R" for side in col_sides[first_right:])


def test_skewed_shadowed_image_normalization_and_crops(tmp_path: Path) -> None:
    scan_bytes = _build_skewed_shadowed_scan(angle_deg=4.5)
    session_dir = tmp_path / "scan_session"

    pages = ingest_document_sync(
        file_bytes=scan_bytes,
        filename="camera_scan.png",
        session_dir=session_dir,
        dpi=300,
        pad_px=30,
    )

    assert len(pages) == 1
    page = pages[0]
    clean_img = cv2.imread(page.clean_page_image_path, cv2.IMREAD_GRAYSCALE)
    assert clean_img is not None

    # Deskew should bring residual skew well below 1.5 degrees
    residual_angle = estimate_skew_angle(clean_img)
    assert abs(residual_angle) < 1.5

    # Illumination cleanup should brighten shadowed bottom-right paper background
    bottom_right_p90 = float(np.percentile(clean_img[-300:, -300:], 90))
    assert bottom_right_p90 > 205.0

    # Diagram and text blocks should be detected and exported
    assert len(page.crops) >= 2
    assert any(c.block_type == BlockType.diagram for c in page.crops)
    assert any(c.block_type == BlockType.text for c in page.crops)


def test_rgba_transparency_and_exif_orientation_and_small_skew_guard(tmp_path: Path) -> None:
    # 1. RGBA PNG with transparent background and dark line art -> white background
    rgba = Image.new("RGBA", (400, 300), (0, 0, 0, 0))
    arr = np.asarray(rgba).copy()
    arr[100:200, 120:280] = (10, 10, 10, 255)
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGBA").save(buf, format="PNG")

    norm_rgba = normalize_image(buf.getvalue(), session_dir=tmp_path / "rgba")
    rgb = norm_rgba[0].image_rgb
    assert tuple(rgb[10, 10]) == (255, 255, 255)

    # 2. EXIF orientation tag = 6 (90° CW stored, rotated to upright 200x400 -> 400x200)
    base_img = Image.new("RGB", (200, 400), (255, 255, 255))
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation = Rotate 270 CW / 90 CCW to restore
    exif_buf = io.BytesIO()
    base_img.save(exif_buf, format="JPEG", exif=exif.tobytes())

    norm_exif = normalize_image(exif_buf.getvalue(), session_dir=tmp_path / "exif")
    assert norm_exif[0].width_px == 400
    assert norm_exif[0].height_px == 200

    # 3. Clean unskewed WEBP (< 0.5 deg) must preserve exact dimensions and crisp white background
    clean_img = Image.new("RGB", (600, 400), (255, 255, 255))
    arr_clean = np.asarray(clean_img).copy()
    arr_clean[80:95, 80:520] = (15, 15, 15)
    arr_clean[150:280, 200:400] = (20, 20, 20)
    webp_buf = io.BytesIO()
    Image.fromarray(arr_clean, mode="RGB").save(webp_buf, format="WEBP", lossless=True)

    norm_webp = normalize_image(webp_buf.getvalue(), session_dir=tmp_path / "webp")
    assert (norm_webp[0].width_px, norm_webp[0].height_px) == (600, 400)
    assert tuple(norm_webp[0].image_rgb[10, 10]) == (255, 255, 255)


@pytest.mark.asyncio
async def test_async_ingest_document_and_max_pages(tmp_path: Path) -> None:
    doc = pymupdf.open()
    for idx in range(3):
        p = doc.new_page(width=400, height=500)
        p.insert_text((40, 80), f"Page {idx + 1} physics equation F = m * a", fontsize=12)
    pdf_bytes = doc.tobytes()
    doc.close()

    pages = await ingest_document(
        file_bytes=pdf_bytes,
        filename="multi.pdf",
        session_dir=tmp_path / "multi",
        dpi=300,
        pad_px=30,
        max_pages=2,
    )
    assert len(pages) == 2
    assert pages[0].page_number == 1
    assert pages[1].page_number == 2


def test_onnx_detector_pipeline_with_mocked_session(tmp_path: Path) -> None:
    dummy_onnx = tmp_path / "doclayout_yolo_docstructbench_imgsz1024.onnx"
    dummy_onnx.write_bytes(b"fake-onnx")

    fake_input = MagicMock()
    fake_input.name = "images"
    fake_session = MagicMock()
    fake_session.get_inputs.return_value = [fake_input]
    # End-to-end (1, N, 6) output: [x1, y1, x2, y2, conf, cls_id]
    # cls 3 = figure, cls 4 = figure_caption, cls 8 = equation
    fake_session.run.return_value = [
        np.array(
            [
                [
                    [100.0, 120.0, 500.0, 420.0, 0.92, 3.0],
                    [120.0, 430.0, 480.0, 470.0, 0.88, 4.0],
                    [200.0, 550.0, 450.0, 620.0, 0.85, 8.0],
                ]
            ],
            dtype=np.float32,
        )
    ]

    img = np.full((1024, 1024, 3), 255, dtype=np.uint8)
    with patch("api.app.ingest.layout.ort.InferenceSession", return_value=fake_session):
        detector = DocLayoutONNXDetector(dummy_onnx, imgsz=1024)
        regions = detector.detect(img)

    classes = {r.layout_class for r in regions}
    assert classes == {LayoutClass.figure, LayoutClass.figure_caption, LayoutClass.equation}

    # Verify export_page_crops pads and clamps cleanly on boundary regions
    pdf_bytes, _ = _build_synthetic_ncert_pdf()
    norm_pages = normalize_pdf(pdf_bytes, dpi=150)
    page = norm_pages[0]
    edge_regions = [
        DetectedRegion(LayoutClass.figure, 5, 5, 200, 200, text_hint=None),
        DetectedRegion(LayoutClass.figure_caption, 10, 210, 190, 235, text_hint="Fig. 1 Edge"),
    ]
    res = export_page_crops(page, edge_regions, session_dir=tmp_path / "edge", pad_px=30)
    assert len(res.crops) == 1
    assert res.crops[0].bbox.x1 == 0
    assert res.crops[0].bbox.y1 == 0
    assert res.crops[0].caption_text == "Fig. 1 Edge"


def test_shaded_callout_box_does_not_swallow_prose_and_table(tmp_path: Path) -> None:
    """Shaded Activity-style callout box wrapping prose + circuit + table must not swallow them."""
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # Tiny page-number badge in top 8% margin (must be ignored)
    page_badge = page.new_shape()
    page_badge.draw_rect(pymupdf.Rect(520, 18, 560, 38))
    page_badge.finish(color=(0, 0, 0), fill=(0.9, 0.9, 0.9))
    page_badge.commit()
    page.insert_text((532, 32), "112", fontsize=9)

    # Giant shaded Activity 11.1 callout rectangle wrapping prose + circuit + table
    callout = page.new_shape()
    callout.draw_rect(pymupdf.Rect(40, 100, 555, 720))
    callout.finish(color=(0.3, 0.3, 0.3), fill=(0.95, 0.95, 0.98), width=1.2)
    callout.commit()

    page.insert_text((55, 130), "Activity 11.1", fontsize=11)
    page.insert_text(
        (55, 152),
        "Take a nichrome wire XY of length say 0.5 m, an ammeter, a voltmeter and\n"
        "four cells of 1.5 V each. Connect them as shown in the circuit diagram below.",
        fontsize=10,
    )

    # Compact circuit diagram inside the callout box
    circuit = page.new_shape()
    circuit.draw_rect(pymupdf.Rect(180, 220, 380, 330))
    circuit.draw_circle((280, 220), 10)
    circuit.finish(width=1.4, color=(0, 0, 0))
    circuit.commit()
    page.insert_text((210, 355), "Figure 11.2 Circuit setup", fontsize=10)

    # Prose paragraph between circuit and table
    page.insert_text(
        (55, 410),
        "Record the readings of the ammeter and voltmeter in the observation table\n"
        "given below for one cell, two cells, three cells and four cells.",
        fontsize=10,
    )

    # 3x3 table inside the callout box
    t_shape = page.new_shape()
    tx0, ty0, cw, rh = 100, 480, 120, 30
    for r in range(4):
        t_shape.draw_line((tx0, ty0 + r * rh), (tx0 + 3 * cw, ty0 + r * rh))
    for c in range(4):
        t_shape.draw_line((tx0 + c * cw, ty0), (tx0 + c * cw, ty0 + 3 * rh))
    t_shape.finish(width=1.1, color=(0, 0, 0))
    t_shape.commit()
    for c_i, hdr in enumerate(["Cells", "V (volt)", "I (amp)"]):
        page.insert_text((tx0 + c_i * cw + 8, ty0 + 20), hdr, fontsize=9)
    for r_i, row in enumerate([["1", "1.5", "0.3"], ["2", "3.0", "0.6"]]):
        for c_i, val in enumerate(row):
            page.insert_text((tx0 + c_i * cw + 8, ty0 + (r_i + 1) * rh + 20), val, fontsize=9)

    pdf_bytes = doc.tobytes()
    doc.close()

    pages = ingest_document_sync(
        file_bytes=pdf_bytes,
        filename="activity_callout.pdf",
        session_dir=tmp_path / "callout",
        dpi=300,
        pad_px=30,
        model_dir=tmp_path / "no_models",  # verify deterministic path as well
    )
    assert len(pages) == 1
    page_res = pages[0]
    diagrams = [c for c in page_res.crops if c.block_type == BlockType.diagram]
    tables = [c for c in page_res.crops if c.block_type == BlockType.table]
    texts = [c for c in page_res.crops if c.block_type == BlockType.text]

    assert len(diagrams) == 1
    assert len(tables) == 1
    assert len(texts) >= 2
    # Diagram must stay tightly around the circuit, NOT expand to the giant 515x620 pt callout box
    assert diagrams[0].bbox.width < page_res.width_px * 0.55
    assert diagrams[0].bbox.height < page_res.height_px * 0.35


def test_dense_vector_drawings_page_completes_quickly(tmp_path: Path) -> None:
    """Pages with 2500+ raw vector drawings must bypass O(N^2) cluster_drawings and finish <2s."""
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    shape = page.new_shape()
    # Draw 2600 small vector strokes forming a dense stippled biology diagram
    for i in range(2600):
        x = 120.0 + (i % 65) * 4.0
        y = 180.0 + (i // 65) * 5.0
        shape.draw_line((x, y), (x + 2.5, y + 2.0))
    shape.finish(width=0.8, color=(0, 0, 0))
    shape.commit()
    page.insert_text((120, 430), "Figure 5.4 Cross-section of leaf tissue", fontsize=10)
    pdf_bytes = doc.tobytes()
    doc.close()

    t0 = time.perf_counter()
    pages = ingest_document_sync(
        file_bytes=pdf_bytes,
        filename="dense_bio.pdf",
        session_dir=tmp_path / "dense",
        dpi=300,
        pad_px=30,
        model_dir=tmp_path / "no_models",
    )
    elapsed = time.perf_counter() - t0
    assert elapsed < 2.0, f"Dense vector page took too long: {elapsed:.2f}s"
    assert len(pages) == 1
    diagrams = [c for c in pages[0].crops if c.block_type == BlockType.diagram]
    assert len(diagrams) >= 1


def test_onnx_pdf_text_hint_population_and_duplicate_caption_dedup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """ONNX regions on PDFs must populate deduplicated text_hint and avoid overlapping fallback figs."""
    monkeypatch.delenv("STEMSENSE_DISABLE_YOLO", raising=False)
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # Faux-bold double-rendered text & caption (same text drawn twice at ~1pt offset)
    for dx in (0.0, 0.4):
        page.insert_text(
            (60 + dx, 120),
            "Introductory physics text describing resistors in series.",
            fontsize=11,
        )
        page.insert_text((150 + dx, 450), "Figure 11.2", fontsize=10)
    page.insert_text((150, 466), "Figure 11.2 Circuit diagram with series resistors", fontsize=10)

    # Vector drawing inside a text-covered box (should be skipped by ONNX fusion)
    # and a genuine uncovered vector circuit diagram
    shape = page.new_shape()
    shape.draw_rect(pymupdf.Rect(150, 220, 380, 400))
    shape.draw_circle((265, 310), 25)
    shape.finish(width=1.4, color=(0, 0, 0))
    shape.commit()
    pdf_bytes = doc.tobytes()
    doc.close()

    norm_pages = normalize_pdf(pdf_bytes, session_dir=tmp_path / "onnx_pdf", dpi=300)
    norm_page = norm_pages[0]
    scale = 300.0 / 72.0

    # Mock ONNX detector returning text + figure + figure_caption (with no text_hint yet)
    dummy_onnx = tmp_path / "doclayout_yolo_docstructbench_imgsz1024.onnx"
    dummy_onnx.write_bytes(b"fake-onnx")
    mocked_regions = [
        DetectedRegion(
            LayoutClass.text,
            int(50 * scale),
            int(100 * scale),
            int(500 * scale),
            int(145 * scale),
            confidence=0.95,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure,
            int(145 * scale),
            int(215 * scale),
            int(385 * scale),
            int(405 * scale),
            confidence=0.93,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure_caption,
            int(140 * scale),
            int(435 * scale),
            int(460 * scale),
            int(480 * scale),
            confidence=0.91,
            source="onnx",
        ),
    ]

    with patch("api.app.ingest.layout.DocLayoutONNXDetector.detect", return_value=mocked_regions), patch(
        "api.app.ingest.layout.ort.InferenceSession", return_value=MagicMock()
    ):
        regions = detect_page_layout(norm_page, model_dir=tmp_path)

    cap_regions = [r for r in regions if r.layout_class == LayoutClass.figure_caption]
    text_regions = [r for r in regions if r.layout_class == LayoutClass.text]
    assert len(cap_regions) == 1
    assert cap_regions[0].text_hint is not None
    # Faux-bold duplicate 'Figure 11.2' line must be deduplicated
    cap_lines = cap_regions[0].text_hint.splitlines()
    assert cap_lines.count("Figure 11.2") == 1

    assert len(text_regions) == 1
    assert text_regions[0].text_hint == "Introductory physics text describing resistors in series."

    page_res = export_page_crops(norm_page, regions, session_dir=tmp_path / "onnx_pdf", pad_px=30)
    diagrams = [c for c in page_res.crops if c.block_type == BlockType.diagram]
    assert len(diagrams) == 1
    assert diagrams[0].caption_text is not None
    assert diagrams[0].caption_text.splitlines().count("Figure 11.2") == 1


def test_stacked_figures_not_merged_and_footer_badge_filtered(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Two stacked ONNX figures separated by ~30px/caption stay distinct; footer pill badge is dropped."""
    monkeypatch.delenv("STEMSENSE_DISABLE_YOLO", raising=False)
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # Top figure vector box + nearby small vector cluster between the two figures
    s1 = page.new_shape()
    s1.draw_rect(pymupdf.Rect(150, 120, 420, 260))
    s1.draw_circle((285, 190), 22)
    s1.finish(width=1.3, color=(0, 0, 0))
    s1.commit()
    page.insert_text((200, 272), "Figure 5.2 Replication fork", fontsize=10)

    # Second figure separated vertically by ~30px at 300 DPI (~7.5pt below caption)
    s2 = page.new_shape()
    s2.draw_rect(pymupdf.Rect(150, 286, 420, 430))
    s2.draw_circle((285, 358), 22)
    s2.finish(width=1.3, color=(0, 0, 0))
    s2.commit()
    page.insert_text((200, 448), "Figure 5.3 Transcription unit", fontsize=10)

    # Small footer page-number pill badge in bottom 11% margin (y1 > 0.89 * H)
    badge = page.new_shape()
    badge.draw_rect(pymupdf.Rect(500, 770, 545, 792))
    badge.finish(width=1.0, color=(0, 0, 0), fill=(0.9, 0.9, 0.9))
    badge.commit()
    page.insert_text((512, 785), "175", fontsize=9)

    pdf_bytes = doc.tobytes()
    doc.close()

    norm_page = normalize_pdf(pdf_bytes, session_dir=tmp_path / "stacked", dpi=300)[0]
    scale = 300.0 / 72.0

    # Mock ONNX returning two stacked figures ~30px apart plus an erroneous footer pill figure
    dummy_onnx = tmp_path / "doclayout_yolo_docstructbench_imgsz1024.onnx"
    dummy_onnx.write_bytes(b"fake-onnx")
    mocked_regions = [
        DetectedRegion(
            LayoutClass.figure,
            int(148 * scale),
            int(118 * scale),
            int(422 * scale),
            int(262 * scale),
            confidence=0.94,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure_caption,
            int(195 * scale),
            int(264 * scale),
            int(380 * scale),
            int(278 * scale),
            confidence=0.90,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure,
            int(148 * scale),
            int(285 * scale),
            int(422 * scale),
            int(432 * scale),
            confidence=0.94,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure_caption,
            int(195 * scale),
            int(438 * scale),
            int(385 * scale),
            int(454 * scale),
            confidence=0.90,
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure,
            int(500 * scale),
            int(770 * scale),
            int(545 * scale),
            int(792 * scale),
            confidence=0.80,
            source="onnx",
        ),
    ]

    with patch("api.app.ingest.layout.DocLayoutONNXDetector.detect", return_value=mocked_regions), patch(
        "api.app.ingest.layout.ort.InferenceSession", return_value=MagicMock()
    ):
        regions = detect_page_layout(norm_page, model_dir=tmp_path)

    page_res = export_page_crops(norm_page, regions, session_dir=tmp_path / "stacked", pad_px=30)
    diagrams = [c for c in page_res.crops if c.block_type == BlockType.diagram]
    assert len(diagrams) == 2
    assert diagrams[0].caption_text is not None and "Figure 5.2" in diagrams[0].caption_text
    assert diagrams[1].caption_text is not None and "Figure 5.3" in diagrams[1].caption_text


def test_prose_beside_figure_not_swallowed_during_label_expansion(tmp_path: Path) -> None:
    """Prose text adjacent to a figure must stay protected and never be swallowed into figure crop."""
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)

    # Left prose text block sitting ~16px (4pt) away from figure on the right
    page.insert_text(
        (50, 200),
        "Activity 11.1\nConnect the nichrome wire\nacross points X and Y.",
        fontsize=10,
    )
    # Right circuit diagram with an internal short label 'R1'
    shape = page.new_shape()
    shape.draw_rect(pymupdf.Rect(240, 175, 420, 285))
    shape.finish(width=1.2, color=(0, 0, 0))
    shape.commit()
    page.insert_text((320, 168), "R1", fontsize=9)

    pdf_bytes = doc.tobytes()
    doc.close()

    norm_page = normalize_pdf(pdf_bytes, session_dir=tmp_path / "prose_guard", dpi=300)[0]
    scale = 300.0 / 72.0

    regions = [
        DetectedRegion(
            LayoutClass.text,
            int(48 * scale),
            int(185 * scale),
            int(232 * scale),
            int(240 * scale),
            confidence=0.95,
            text_hint="Activity 11.1\nConnect the nichrome wire\nacross points X and Y.",
            source="onnx",
        ),
        DetectedRegion(
            LayoutClass.figure,
            int(238 * scale),
            int(173 * scale),
            int(422 * scale),
            int(287 * scale),
            confidence=0.94,
            source="onnx",
        ),
    ]

    page_res = export_page_crops(norm_page, regions, session_dir=tmp_path / "prose_guard", pad_px=20)
    diagrams = [c for c in page_res.crops if c.block_type == BlockType.diagram]
    texts = [c for c in page_res.crops if c.block_type == BlockType.text]
    assert len(diagrams) == 1
    assert len(texts) == 1
    # Figure bbox (before pad_px=20) must NOT expand leftwards into the prose text block
    assert diagrams[0].bbox.x1 >= int(238 * scale) - 20
    assert diagrams[0].bbox.x1 > int(180 * scale)
