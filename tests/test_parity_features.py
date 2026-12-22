"""Automated tests for STEMSense parity features (Items 2, 4, 5, 6, 7)."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from api.app.accessibility.braille_display import format_braille_cells, format_brf_document
from api.app.accessibility.math_braille import convert_latex_accessible, unicode_braille_to_brf
from api.app.accessibility.tactile_svg import generate_bana_tactile_svg
from api.app.ingest.multi_format import parse_multi_format_bytes
from api.app.main import app
from api.app.storage.db import (
    build_study_guide_markdown,
    create_annotation,
    delete_annotation,
    get_preferences,
    get_user_by_token,
    index_document_pages,
    list_annotations,
    login_user,
    register_user,
    save_preferences,
    search_multi_chapter,
)


def _make_sample_docx() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                "<w:body>"
                '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Wave Optics Notes</w:t></w:r></w:p>'
                "<w:p><w:r><w:t>Huygens principle explains wavefront propagation.</w:t></w:r></w:p>"
                "</w:body></w:document>"
            ),
        )
    return buf.getvalue()


def _make_sample_pptx() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "ppt/slides/slide1.xml",
            (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
                'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
                "<p:cSld><p:spTree><p:sp><p:txBody>"
                "<a:p><a:r><a:t>Snell Law Slide</a:t></a:r></a:p>"
                "<a:p><a:r><a:t>n1 sin i = n2 sin r</a:t></a:r></a:p>"
                "</p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
            ),
        )
    return buf.getvalue()


def _make_sample_epub() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        zf.writestr(
            "OEBPS/content.opf",
            '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf">'
            '<metadata><dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">Physics Reader</dc:title></metadata>'
            '<manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>'
            '<spine><itemref idref="c1"/></spine></package>',
        )
        zf.writestr(
            "OEBPS/ch1.xhtml",
            "<html><body><h1>Chapter 1</h1><p>Electric current is flow of charge.</p></body></html>",
        )
    return buf.getvalue()


def test_math_braille_nemeth_ueb_mathml_and_tree() -> None:
    res = convert_latex_accessible(r"\frac{\sin i}{\sin r} = \frac{v_1}{v_2}")
    assert res["mathml"].startswith("<math ")
    assert "<mfrac>" in res["mathml"]
    assert "<msub>" in res["mathml"]
    assert len(res["nemeth_unicode"]) > 4
    assert len(res["nemeth_brf"]) == len(res["nemeth_unicode"])
    assert len(res["ueb_unicode"]) > 4
    assert res["tree"]["children"]
    assert unicode_braille_to_brf(res["nemeth_unicode"]) == res["nemeth_brf"]


def test_multi_format_docx_pptx_epub_html() -> None:
    docx = parse_multi_format_bytes(_make_sample_docx(), "notes.docx")
    assert docx["title"] == "Wave Optics Notes"
    assert docx["total_pages"] == 1
    assert "Huygens" in docx["pages"][0]["blocks"][1]["text"]

    pptx = parse_multi_format_bytes(_make_sample_pptx(), "deck.pptx")
    assert pptx["title"] == "Snell Law Slide"
    assert "n1 sin i" in pptx["pages"][0]["blocks"][1]["text"]

    epub = parse_multi_format_bytes(_make_sample_epub(), "book.epub")
    assert epub["title"] == "Physics Reader"
    assert "Electric current" in epub["pages"][0]["blocks"][1]["text"]


def test_braille_display_and_brf_pagination() -> None:
    win = format_braille_cells("Every point on a wavefront acts as a source of wavelets.", cell_width=20, offset=0)
    assert win["cell_width"] == 20
    assert len(win["window_unicode"]) == 20
    assert len(win["dot_masks"]) == 20
    assert win["can_pan_right"] is True
    brf = format_brf_document("Wave Optics", ["Paragraph one." * 10], line_width=40, lines_per_page=25)
    assert "\r\n" in brf
    assert len(brf) > 50


def test_bana_tactile_svg_generator() -> None:
    res = generate_bana_tactile_svg(
        title="Figure 10.1 Spherical Wavefront",
        labels=["Point Source", "First Wavefront", "Second Wavefront", "Ray Direction"],
        edges=[["Point Source", "First Wavefront"]],
        page_size="11x11.5",
        include_dot_grid=True,
    )
    svg = res["svg"]
    assert "<svg" in svg and "</svg>" in svg
    assert 'id="bana-hatch"' in svg
    assert "TACTILE KEY / LEGEND" in svg
    assert res["labels_placed"] == 4
    assert "ray" in res["textures_used"]


def test_sqlite_auth_sync_annotations_and_fts5_search(tmp_path: Path) -> None:
    db = tmp_path / "test_stemsense.db"
    reg = register_user("student@example.com", "secret123", "Asha", db_path=db)
    token = reg["token"]
    user_id = reg["user"]["id"]
    assert get_user_by_token(token, db_path=db)["email"] == "student@example.com"  # type: ignore[index]

    login = login_user("student@example.com", "secret123", db_path=db)
    assert login["user"]["id"] == user_id

    save_preferences(user_id, {"fontId": "atkinson", "rate": 1.15}, db_path=db)
    assert get_preferences(user_id, db_path=db)["preferences"]["fontId"] == "atkinson"

    ann = create_annotation(
        user_id=user_id,
        doc_id="leph202.pdf",
        doc_title="Wave Optics",
        page_number=3,
        block_id="p3_b1",
        kind="highlight",
        color="amber",
        quote="Every point on a wavefront is a source.",
        note_text="Remember for exam",
        db_path=db,
    )
    assert len(list_annotations(user_id, doc_id="leph202.pdf", db_path=db)) == 1
    md = build_study_guide_markdown(user_id, "leph202.pdf", db_path=db)
    assert "## Highlights" in md and "Every point on a wavefront" in md
    assert delete_annotation(user_id, ann["id"], db_path=db) is True

    count = index_document_pages(
        "leph202.pdf",
        "Wave Optics",
        [{"page_number": 3, "block_id": "p3_b1", "block_type": "text", "content": "Huygens principle describes spherical wavefronts."}],
        db_path=db,
    )
    assert count == 1
    hits = search_multi_chapter("Huygens wavefronts", db_path=db)
    assert len(hits) == 1
    assert hits[0]["page_number"] == 3


def test_parity_http_endpoints() -> None:
    client = TestClient(app)
    r_math = client.post("/api/v1/accessibility/math/convert", json={"latex": r"E = m c^2"})
    assert r_math.status_code == 200
    assert "<msup>" in r_math.json()["mathml"]

    r_status = client.get("/api/v1/accessibility/braille-display/status")
    assert r_status.status_code == 200
    assert "driver_mode" in r_status.json()

    r_brf = client.post("/api/v1/accessibility/export-brf", json={"title": "Test", "paragraphs": ["Hello world."]})
    assert r_brf.status_code == 200
    assert r_brf.headers["content-disposition"].endswith('.brf"')

    r_svg = client.post("/api/v1/accessibility/tactile-svg", json={"title": "Circuit", "labels": ["Battery", "Resistor"]})
    assert r_svg.status_code == 200
    assert "<svg" in r_svg.json()["svg"]

    r_html = client.post(
        "/api/v1/sessions/import-html",
        json={"title": "Optics Page", "html": "<h1>Optics</h1><p>Refraction bends light.</p>"},
    )
    assert r_html.status_code == 200
    assert r_html.json()["total_pages"] == 1

    r_search = client.get("/api/v1/search", params={"q": "Refraction"})
    assert r_search.status_code == 200
    assert len(r_search.json()["results"]) >= 1


def test_depth_upgrades_hindi_math_grade2_trace_reset_backup(tmp_path: Path) -> None:
    import base64

    import cv2
    import numpy as np

    from api.app.accessibility.braille_display import map_cursor_routing_key, translate_text_braille
    from api.app.storage.db import backup_database, confirm_password_reset, request_password_reset

    # 1. Hindi math speech + verbosity + cases + chemistry
    hi_res = convert_latex_accessible(r"\frac{x^2}{y} + \vec{F}", lang="hi", verbosity="verbose")
    assert "अंश" in hi_res["speech"] and "का वर्ग" in hi_res["speech"]
    ov_res = convert_latex_accessible(r"\frac{a}{b}", lang="en", verbosity="overview")
    assert ov_res["speech"] == "a fraction"
    cases_res = convert_latex_accessible(r"\begin{cases} x & x > 0 \\ -x & x < 0 \end{cases}")
    assert "piecewise" in cases_res["speech"]
    chem_res = convert_latex_accessible(r"\ce{H2O}")
    assert "chemical equation" in chem_res["speech"]

    # 2. Grade-2 UEB contractions shorter than Grade-1 + cursor routing
    g1 = translate_text_braille("the people with knowledge and the power", use_liblouis=False, grade=1)
    g2 = translate_text_braille("the people with knowledge and the power", use_liblouis=False, grade=2)
    assert len(g2["unicode"]) < len(g1["unicode"])
    routed = map_cursor_routing_key("Every point on a wavefront", cell_index=7, offset=0)
    assert routed["word"] == "point"

    # 3. OpenCV real stroke tracing inside BANA tactile SVG
    canvas = np.full((240, 320), 255, dtype=np.uint8)
    cv2.rectangle(canvas, (40, 40), (280, 200), 0, 3)
    cv2.line(canvas, (40, 120), (280, 120), 0, 2)
    _, buf = cv2.imencode(".png", canvas)
    data_url = "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")
    svg_res = generate_bana_tactile_svg(
        title="Traced Box",
        labels=["Top", "Axis"],
        image_data_url=data_url,
    )
    assert svg_res["traced_strokes"] > 0
    assert "<path " in svg_res["svg"]

    # 4. Password reset + online SQLite backup
    db = tmp_path / "depth.db"
    register_user("reset@example.com", "oldpass1", "ResetUser", db_path=db)
    req = request_password_reset("reset@example.com", db_path=db)
    assert req["reset_token"]
    assert confirm_password_reset(req["reset_token"], "newpass2", db_path=db) is True
    logged = login_user("reset@example.com", "newpass2", db_path=db)
    assert logged["user"]["email"] == "reset@example.com"
    bak = backup_database(db_path=db, backup_dir=tmp_path / "backups")
    assert (tmp_path / "backups" / bak["backup_file"]).exists() and bak["size_bytes"] > 0
