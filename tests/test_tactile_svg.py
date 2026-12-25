"""Unit and endpoint tests for BANA Tactile SVG swell-paper export and Braille legend."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET

import pytest
from fastapi.testclient import TestClient

from api.app.accessibility.tactile_svg import generate_bana_tactile_svg
from api.app.main import app

SVG_NS = {"svg": "http://www.w3.org/2000/svg"}
BRAILLE_RE = re.compile(r"[\u2800-\u28ff]")
PHYS_DIM_RE = re.compile(r"^\d+(\.\d+)?(mm|in)$")


def _parse_svg(svg_str: str) -> ET.Element:
    root = ET.fromstring(svg_str)
    assert root.tag.endswith("svg")
    return root


def _collect_stroke_widths(root: ET.Element) -> list[float]:
    widths: list[float] = []
    for elem in root.iter():
        sw = elem.attrib.get("stroke-width")
        if sw is not None:
            widths.append(float(sw))
    return widths


def test_tactile_svg_xml_metadata_and_high_contrast_geometry() -> None:
    res = generate_bana_tactile_svg(
        title="DC Circuit Figure 10.20",
        labels=["Battery 12V", "Resistor R1", "Ammeter", "Switch S"],
        edges=[("Battery 12V", "Resistor R1"), ("Resistor R1", "Ammeter")],
        paper_size="letter",
        include_braille_legend=True,
    )
    root = _parse_svg(res["svg"])

    # Accessible <title> and <desc> metadata linked via aria-labelledby
    title_el = root.find("svg:title", SVG_NS)
    desc_el = root.find("svg:desc", SVG_NS)
    assert title_el is not None and (title_el.text or "").strip()
    assert desc_el is not None and (desc_el.text or "").strip()
    labelled = root.attrib.get("aria-labelledby", "").split()
    assert title_el.attrib["id"] in labelled
    assert desc_el.attrib["id"] in labelled

    # High-contrast swell-paper geometry: every stroke-width >= 2px and pure #000000 on #ffffff
    widths = _collect_stroke_widths(root)
    assert widths and min(widths) >= 2.0
    for elem in root.iter():
        stroke = elem.attrib.get("stroke")
        if stroke:
            assert stroke.lower() in {"#000", "#000000", "black"}

    # Background canvas rect is pure white
    rects = root.findall("svg:rect", SVG_NS)
    assert any(r.attrib.get("fill", "").lower() == "#ffffff" for r in rects)


def test_tactile_svg_braille_unicode_and_nemeth_legend() -> None:
    res = generate_bana_tactile_svg(
        title="Snell's Law",
        labels=["Incident Ray", r"\frac{a}{b}", "Refracted Ray"],
        paper_size="a4",
        include_braille_legend=True,
    )
    svg = res["svg"]
    _parse_svg(svg)

    assert BRAILLE_RE.search(svg), "Expected Unicode Braille cells in SVG output"
    assert BRAILLE_RE.search(res["title_braille"])
    legend = res["braille_legend"]
    assert len(legend) == 3
    for entry in legend:
        assert entry["key"] in {"A", "B", "C"}
        assert entry["label"]
        assert BRAILLE_RE.search(entry["braille"]), f"Missing Braille for {entry['label']}"
        assert entry["brf"]
    assert any(entry["code"] == "Nemeth Math" for entry in legend)
    assert 'id="bana-braille-legend"' in svg


def test_tactile_svg_braille_legend_toggle_off() -> None:
    res = generate_bana_tactile_svg(
        title="Simple Cell",
        labels=["Nucleus", "Membrane"],
        include_braille_legend=False,
    )
    svg = res["svg"]
    _parse_svg(svg)
    assert res["include_braille_legend"] is False
    assert "BRAILLE LEGEND (UEB Grade-1 / Nemeth / Bharati)" not in svg
    assert "TACTILE KEY / LEGEND" in svg


@pytest.mark.parametrize(
    ("paper_size", "expected_w", "expected_h", "expected_vb"),
    [
        ("letter", "8.5in", "11in", "0 0 850 1100"),
        ("letter-landscape", "11in", "8.5in", "0 0 1100 850"),
        ("a4", "210mm", "297mm", "0 0 840 1188"),
        ("a4-landscape", "297mm", "210mm", "0 0 1188 840"),
        ("11x11.5", "11in", "11.5in", "0 0 1100 1150"),
        ("8.5x11", "8.5in", "11in", "0 0 850 1100"),
    ],
)
def test_tactile_svg_physical_page_sizes(
    paper_size: str,
    expected_w: str,
    expected_h: str,
    expected_vb: str,
) -> None:
    res = generate_bana_tactile_svg(
        title="Wavefront",
        labels=["Source", "Wavefront", "Ray"],
        paper_size=paper_size,
    )
    root = _parse_svg(res["svg"])
    w = root.attrib["width"]
    h = root.attrib["height"]
    assert PHYS_DIM_RE.match(w) and PHYS_DIM_RE.match(h)
    assert w == expected_w
    assert h == expected_h
    assert root.attrib["viewBox"] == expected_vb
    assert res["physical_width"] == expected_w
    assert res["physical_height"] == expected_h


def test_tactile_svg_callout_boxes_never_overlap_on_landscape() -> None:
    many_labels = [f"Node {i}" for i in range(1, 11)]
    res = generate_bana_tactile_svg(
        title="Dense Diagram",
        labels=many_labels,
        paper_size="a4-landscape",
    )
    root = _parse_svg(res["svg"])
    labels_group = root.find("svg:g[@id='bana-labels']", SVG_NS)
    assert labels_group is not None
    rects = [
        (
            float(r.attrib["x"]),
            float(r.attrib["y"]),
            float(r.attrib["width"]),
            float(r.attrib["height"]),
        )
        for r in labels_group.findall("svg:rect", SVG_NS)
    ]
    assert len(rects) == 10
    for i in range(len(rects)):
        ax, ay, aw, ah = rects[i]
        for j in range(i + 1, len(rects)):
            bx, by, bw, bh = rects[j]
            overlap_x = min(ax + aw, bx + bw) - max(ax, bx)
            overlap_y = min(ay + ah, by + bh) - max(ay, by)
            assert not (overlap_x > 0 and overlap_y > 0), f"Callouts {i} and {j} overlap"


def test_tactile_svg_empty_inputs_and_determinism() -> None:
    res1 = generate_bana_tactile_svg(title="", labels=[], edges=[])
    res2 = generate_bana_tactile_svg(title="", labels=[], edges=[])
    assert res1["svg"] == res2["svg"], "Tactile SVG must be 100% deterministic"
    root = _parse_svg(res1["svg"])
    assert root.find("svg:title", SVG_NS) is not None
    assert root.find("svg:desc", SVG_NS) is not None
    assert BRAILLE_RE.search(res1["svg"])
    assert min(_collect_stroke_widths(root)) >= 2.0


def test_tactile_svg_endpoint_letter_a4_and_invalid_size() -> None:
    client = TestClient(app)

    r_letter = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={
            "title": "Series Circuit",
            "labels": ["Battery", "Resistor", "Switch"],
            "paper_size": "letter",
            "include_braille_legend": True,
        },
    )
    assert r_letter.status_code == 200
    data_letter = r_letter.json()
    root_l = _parse_svg(data_letter["svg"])
    assert root_l.attrib["width"] == "8.5in" and root_l.attrib["height"] == "11in"
    assert len(data_letter["braille_legend"]) == 3

    r_a4 = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={
            "title": "Ray Optics",
            "labels": ["Mirror", "Focus"],
            "paper_size": "a4",
            "include_braille_legend": True,
        },
    )
    assert r_a4.status_code == 200
    data_a4 = r_a4.json()
    root_a = _parse_svg(data_a4["svg"])
    assert root_a.attrib["width"] == "210mm" and root_a.attrib["height"] == "297mm"

    r_unknown = client.post(
        "/api/v1/accessibility/tactile-svg",
        json={"title": "Fallback", "labels": [], "paper_size": "tabloid-invalid"},
    )
    assert r_unknown.status_code == 200
    root_u = _parse_svg(r_unknown.json()["svg"])
    assert PHYS_DIM_RE.match(root_u.attrib["width"])
