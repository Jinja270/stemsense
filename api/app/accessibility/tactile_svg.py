"""Embosser-ready BANA-compliant tactile SVG generator with Braille labels, collision-free callouts, and multi-texture lines."""

from __future__ import annotations

import base64
import hashlib
import html
import math
import re
from typing import Any

from api.app.accessibility.braille_display import text_to_bharati_braille
from api.app.accessibility.math_braille import (
    convert_latex_accessible,
    text_to_grade1_braille,
    unicode_braille_to_brf,
)

_MATH_HINT_RE = re.compile(r"(\\[a-zA-Z]+|[\^_{}=<>±×÷√∫∑])")
_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _to_tactile_braille(text: str) -> tuple[str, str]:
    """Translate text into Unicode Braille (Bharati, Nemeth, or UEB Grade 1) and return (braille, code_name)."""
    cleaned = text.strip()
    if not cleaned:
        return "", "UEB Grade 1"
    if any("\u0900" <= ch <= "\u097f" for ch in cleaned):
        return text_to_bharati_braille(cleaned), "Bharati Braille"
    if _MATH_HINT_RE.search(cleaned):
        try:
            converted = convert_latex_accessible(cleaned)
            nemeth = str(converted.get("nemeth_unicode", "")).strip()
            if nemeth and any("\u2800" <= ch <= "\u28ff" for ch in nemeth):
                return nemeth, "Nemeth Math"
        except Exception:
            pass
    return text_to_grade1_braille(cleaned), "UEB Grade 1"


# (viewBox width, viewBox height, physical width, physical height, display label)
PAGE_SIZES: dict[str, tuple[int, int, str, str, str]] = {
    "11x11.5": (1100, 1150, "11in", "11.5in", "11 × 11.5 in"),
    "8.5x11": (850, 1100, "8.5in", "11in", "8.5 × 11 in"),
    "letter": (850, 1100, "8.5in", "11in", "US Letter 8.5 × 11 in"),
    "letter-landscape": (1100, 850, "11in", "8.5in", "US Letter 11 × 8.5 in"),
    "11x8.5": (1100, 850, "11in", "8.5in", "11 × 8.5 in"),
    "a4": (840, 1188, "210mm", "297mm", "A4 210 × 297 mm"),
    "210x297": (840, 1188, "210mm", "297mm", "A4 210 × 297 mm"),
    "a4-landscape": (1188, 840, "297mm", "210mm", "A4 297 × 210 mm"),
    "297x210": (1188, 840, "297mm", "210mm", "A4 297 × 210 mm"),
}

_SIZE_ALIASES = {
    "us-letter": "letter",
    "us_letter": "letter",
    "letter-portrait": "letter",
    "letter_portrait": "letter",
    "letter_landscape": "letter-landscape",
    "a4-portrait": "a4",
    "a4_portrait": "a4",
    "a4_landscape": "a4-landscape",
    "embosser": "11x11.5",
}

TEXTURE_SPECS = [
    {"id": "primary", "label": "Primary outline / shape", "dash": "", "stroke_width": 3.5},
    {"id": "ray", "label": "Ray / flow / connection", "dash": "14,13", "stroke_width": 2.6},
    {"id": "axis", "label": "Axis / hidden reference", "dash": "4,13", "stroke_width": 2.0},
    {"id": "region", "label": "Filled region (cross-hatch)", "dash": "", "stroke_width": 2.0},
]


def _resolve_page_size(page_size: str | None, paper_size: str | None) -> tuple[str, tuple[int, int, str, str, str]]:
    raw = (paper_size or page_size or "11x11.5").strip().lower()
    canonical = _SIZE_ALIASES.get(raw, raw)
    if canonical not in PAGE_SIZES:
        canonical = "11x11.5"
    return canonical, PAGE_SIZES[canonical]


def _resolve_label_collisions(boxes: list[dict[str, float]], min_y: float, max_y: float, pad: float = 8.0) -> int:
    """Resolve vertical/horizontal bounding-box overlaps among callout labels within [min_y, max_y]."""
    resolved = 0
    if not boxes:
        return 0
    for _pass in range(32):
        moved = False
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                a, b = boxes[i], boxes[j]
                overlap_x = min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"])
                overlap_y = min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"])
                if overlap_x > -pad and overlap_y > -pad:
                    shift = (overlap_y + pad) / 2.0 + 1.0
                    a["y"] = max(min_y, a["y"] - shift)
                    b["y"] = min(max_y - b["h"], b["y"] + shift)
                    moved = True
                    resolved += 1
        if not moved:
            break

    # Guarantee zero overlap with a deterministic top-down sweep (handles compact landscape heights).
    ordered = sorted(boxes, key=lambda item: (item["y"], item["x"]))
    cursor_y = min_y
    for box in ordered:
        if box["y"] < cursor_y:
            box["y"] = cursor_y
            resolved += 1
        cursor_y = box["y"] + box["h"] + pad

    # If the bottom box overflows max_y, pack cleanly upwards from max_y.
    if ordered and ordered[-1]["y"] + ordered[-1]["h"] > max_y:
        bottom_cursor = max_y
        for box in reversed(ordered):
            if box["y"] + box["h"] > bottom_cursor:
                box["y"] = bottom_cursor - box["h"]
            bottom_cursor = box["y"] - pad
        # Final clamp safeguard so top box stays within bounds.
        if ordered[0]["y"] < min_y:
            total_avail = max(1.0, max_y - min_y)
            count = len(ordered)
            eff_pad = max(2.0, min(pad, (total_avail - count * 22.0) / max(1, count - 1)))
            eff_h = max(20.0, (total_avail - eff_pad * max(0, count - 1)) / count)
            for idx, box in enumerate(ordered):
                box["h"] = eff_h
                box["y"] = min_y + idx * (eff_h + eff_pad)
    return resolved


def _trace_image_to_tactile_paths(
    image_data_url: str,
    box_x: float,
    box_y: float,
    box_w: float,
    box_h: float,
) -> tuple[list[str], int]:
    """Trace actual diagram strokes from a raster crop using OpenCV Canny contours + Hough lines."""
    import io
    import logging

    logger = logging.getLogger(__name__)
    try:
        import cv2
        import numpy as np

        if "," not in image_data_url:
            return [], 0
        raw_b64 = image_data_url.split(",", 1)[1]
        img_bytes = base64.b64decode(raw_b64)
        arr = np.frombuffer(img_bytes, dtype=np.uint8).copy()
        gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
        if gray is None or gray.size == 0:
            # Fallback via Pillow for environments where OpenCV PNG codec fails
            from PIL import Image

            with Image.open(io.BytesIO(img_bytes)) as pil_img:
                gray = np.array(pil_img.convert("L"), dtype=np.uint8, copy=True)
        if gray is None or gray.size == 0:
            return [], 0

        gray = np.ascontiguousarray(gray, dtype=np.uint8)
        ih, iw = int(gray.shape[0]), int(gray.shape[1])
        scale = min(box_w / max(1, iw), box_h / max(1, ih))
        ox = box_x + (box_w - iw * scale) / 2.0
        oy = box_y + (box_h - ih * scale) / 2.0

        blurred = cv2.GaussianBlur(gray, (3, 3), 0)
        edges = cv2.Canny(blurred, 60, 160)
        contours_res = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contours = contours_res[0] if len(contours_res) == 2 else contours_res[1]
        svg_paths: list[str] = []
        traced_count = 0

        # Primary outlines (solid thick tactile stroke for swell paper)
        for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:45]:
            arc_len = float(cv2.arcLength(cnt, False))
            if arc_len < 28.0:
                continue
            eps = 0.008 * arc_len
            approx = cv2.approxPolyDP(cnt, eps, False)
            coords = np.asarray(approx, dtype=np.float64).reshape(-1, 2)
            if coords.shape[0] < 2:
                continue
            pts = [f"{ox + float(px) * scale:.1f},{oy + float(py) * scale:.1f}" for px, py in coords]
            d = "M " + " L ".join(pts)
            svg_paths.append(
                f'  <path d="{d}" fill="none" stroke="#000000" stroke-width="3.0" stroke-linecap="round" stroke-linejoin="round" />'
            )
            traced_count += 1

        # Straight ray / axis segments (dashed tactile stroke)
        lines = cv2.HoughLinesP(
            edges,
            1,
            math.pi / 180,
            threshold=55,
            minLineLength=max(24, int(min(iw, ih) * 0.12)),
            maxLineGap=10,
        )
        if lines is not None:
            for seg in np.asarray(lines, dtype=np.float64).reshape(-1, 4)[:24]:
                x1, y1, x2, y2 = float(seg[0]), float(seg[1]), float(seg[2]), float(seg[3])
                svg_paths.append(
                    f'  <line x1="{ox + x1 * scale:.1f}" y1="{oy + y1 * scale:.1f}" x2="{ox + x2 * scale:.1f}" y2="{oy + y2 * scale:.1f}" stroke="#000000" stroke-width="2.2" stroke-dasharray="12,6" />'
                )
                traced_count += 1

        return svg_paths, traced_count
    except Exception as exc:  # noqa: BLE001
        logger.warning("Tactile SVG stroke tracing failed: %s", exc)
        return [], 0


def generate_bana_tactile_svg(
    title: str,
    labels: list[str],
    edges: list[tuple[str, str]] | None = None,
    page_size: str = "11x11.5",
    include_dot_grid: bool = False,
    image_data_url: str | None = None,
    paper_size: str | None = None,
    include_braille_legend: bool = True,
) -> dict[str, Any]:
    """Build an embosser-ready BANA tactile SVG with high-contrast swell-paper geometry and collision-free Braille callouts."""
    canonical_size, (w, h, w_phys, h_phys, size_label) = _resolve_page_size(page_size, paper_size)
    margin = 48
    header_h = 92
    legend_h = 228 if include_braille_legend else 172
    diagram_top = margin + header_h
    diagram_h = max(240, h - diagram_top - legend_h - margin)
    diagram_w = w - 2 * margin

    # Strict horizontal partition: artwork zone never intersects the right-hand callout column.
    art_w = diagram_w * 0.56
    callout_x = margin + art_w + 32.0
    callout_w = max(180.0, diagram_w - art_w - 36.0)
    cx = margin + art_w * 0.50
    cy = diagram_top + diagram_h * 0.50

    clean_title = _XML_CTRL_RE.sub("", title or "").strip() or "STEM Diagram"
    title_braille, title_code = _to_tactile_braille(clean_title)
    safe_labels = labels if isinstance(labels, list) else []
    clean_labels = [
        cleaned
        for lbl in safe_labels
        if lbl is not None and (cleaned := _XML_CTRL_RE.sub("", str(lbl)).strip())
    ][:10]
    effective_labels = clean_labels if clean_labels else ["Main structure"]

    uid_seed = f"{canonical_size}|{clean_title}|{'|'.join(effective_labels)}|{include_braille_legend}"
    uid = hashlib.sha256(uid_seed.encode("utf-8")).hexdigest()[:8]
    title_id = f"bana-title-{uid}"
    desc_id = f"bana-desc-{uid}"
    hatch_id = "bana-hatch"
    dots_id = "bana-dots"

    # Compute responsive callout height so all labels fit cleanly inside the diagram band.
    avail_callout_h = max(80.0, diagram_h - 24.0)
    pad = 8.0
    callout_h = min(46.0, max(28.0, (avail_callout_h - pad * max(0, len(effective_labels) - 1)) / max(1, len(effective_labels))))

    node_positions: list[dict[str, Any]] = []
    callout_boxes: list[dict[str, float]] = []
    braille_legend: list[dict[str, str]] = []
    radius = min(art_w, diagram_h) * 0.34

    for idx, lbl in enumerate(effective_labels):
        angle = (2 * math.pi * idx / max(1, len(effective_labels))) - math.pi / 2
        nx = cx + radius * math.cos(angle)
        ny = cy + radius * math.sin(angle)
        short_key = chr(ord("A") + idx)
        br_full, br_code = _to_tactile_braille(lbl[:32])
        br_key = text_to_grade1_braille(short_key)
        brf_full = unicode_braille_to_brf(br_full)
        node_positions.append(
            {
                "key": short_key,
                "label": lbl,
                "braille_key": br_key,
                "braille_full": br_full,
                "braille_code": br_code,
                "brf_full": brf_full,
                "nx": nx,
                "ny": ny,
            }
        )
        braille_legend.append(
            {
                "key": short_key,
                "label": lbl,
                "braille": br_full,
                "brf": brf_full,
                "code": br_code,
            }
        )
        callout_boxes.append(
            {
                "x": callout_x,
                "y": max(diagram_top + 10.0, min(diagram_top + diagram_h - callout_h - 10.0, ny - callout_h / 2.0)),
                "w": callout_w,
                "h": callout_h,
            }
        )

    collisions_resolved = _resolve_label_collisions(
        callout_boxes,
        min_y=diagram_top + 10.0,
        max_y=diagram_top + diagram_h - 10.0,
        pad=pad,
    )

    desc_text = (
        f"BANA tactile swell-paper graphic for {clean_title} ({size_label}, {w_phys} by {h_phys}). "
        f"High-contrast black-on-white geometry with {len(node_positions)} labeled callouts: "
        + ", ".join(f"{n['key']} {n['label']}" for n in node_positions)
        + "."
    )

    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_phys}" height="{h_phys}" viewBox="0 0 {w} {h}" role="img" aria-labelledby="{title_id} {desc_id}">',
        f"  <title id=\"{title_id}\">{html.escape(clean_title)} — BANA Tactile Graphic</title>",
        f"  <desc id=\"{desc_id}\">{html.escape(desc_text)}</desc>",
        "  <defs>",
        f'    <pattern id="{hatch_id}" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">',
        '      <line x1="0" y1="0" x2="0" y2="12" stroke="#000000" stroke-width="2" />',
        "    </pattern>",
        f'    <pattern id="{dots_id}" width="20" height="20" patternUnits="userSpaceOnUse">',
        '      <circle cx="2" cy="2" r="1.0" fill="#94a3b8" />',
        "    </pattern>",
        "  </defs>",
        f'  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" />',
    ]

    if include_dot_grid:
        parts.append(
            f'  <rect x="{margin}" y="{margin}" width="{w - 2 * margin}" height="{h - 2 * margin}" fill="url(#{dots_id})" />'
        )

    # Outer BANA frame (high-contrast swell-paper border >= 2px)
    parts.append(
        f'  <rect x="{margin - 10}" y="{margin - 10}" width="{w - 2 * margin + 20}" height="{h - 2 * margin + 20}" fill="none" stroke="#000000" stroke-width="3" />'
    )

    # Header block (Print + Braille title)
    parts.append('  <g id="bana-header">')
    parts.append(
        f'    <text x="{margin}" y="{margin + 26}" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#000000">{html.escape(clean_title[:48])}</text>'
    )
    if include_braille_legend:
        parts.append(
            f'    <text x="{margin}" y="{margin + 58}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="22" fill="#000000">{html.escape(title_braille[:38])}</text>'
        )
    parts.append(
        f'    <text x="{w - margin}" y="{margin + 26}" text-anchor="end" font-family="monospace" font-size="12" font-weight="700" fill="#000000">BANA TACTILE · {html.escape(size_label)}</text>'
    )
    parts.append(
        f'    <text x="{w - margin}" y="{margin + 46}" text-anchor="end" font-family="monospace" font-size="11" fill="#000000">{html.escape(w_phys)} × {html.escape(h_phys)} · {html.escape(title_code)}</text>'
    )
    parts.append(
        f'    <line x1="{margin}" y1="{margin + 74}" x2="{w - margin}" y2="{margin + 74}" stroke="#000000" stroke-width="2.5" />'
    )
    parts.append("  </g>")

    # Artwork layer (strictly bounded within [margin, margin + art_w])
    parts.append('  <g id="bana-artwork">')
    traced_paths: list[str] = []
    traced_count = 0
    if image_data_url and isinstance(image_data_url, str) and image_data_url.startswith("data:image/"):
        traced_paths, traced_count = _trace_image_to_tactile_paths(
            image_data_url,
            box_x=margin + 8,
            box_y=diagram_top + 10,
            box_w=art_w - 16,
            box_h=diagram_h - 20,
        )
    if traced_paths:
        parts.extend(traced_paths)
    else:
        # High-contrast schematic axes + reference cross-hatched region
        parts.append(
            f'    <line x1="{margin + 12}" y1="{cy:.1f}" x2="{margin + art_w - 12:.1f}" y2="{cy:.1f}" stroke="#000000" stroke-width="2" stroke-dasharray="4,10" />'
        )
        parts.append(
            f'    <line x1="{cx:.1f}" y1="{diagram_top + 16:.1f}" x2="{cx:.1f}" y2="{diagram_top + diagram_h - 16:.1f}" stroke="#000000" stroke-width="2" stroke-dasharray="4,10" />'
        )
        parts.append(
            f'    <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{radius * 0.54:.1f}" fill="url(#{hatch_id})" stroke="#000000" stroke-width="3.5" />'
        )

    # Dashed ray connections between consecutive nodes or provided edges
    by_label = {n["label"].lower(): n for n in node_positions}
    drawn_edges = 0
    if edges:
        for edge in edges:
            if not edge or len(edge) < 2:
                continue
            src, dst = str(edge[0]), str(edge[1])
            a = by_label.get(src.strip().lower())
            b = by_label.get(dst.strip().lower())
            if a and b:
                parts.append(
                    f'    <line x1="{a["nx"]:.1f}" y1="{a["ny"]:.1f}" x2="{b["nx"]:.1f}" y2="{b["ny"]:.1f}" stroke="#000000" stroke-width="2.6" stroke-dasharray="14,13" />'
                )
                drawn_edges += 1
    if drawn_edges == 0 and len(node_positions) > 1:
        for i in range(len(node_positions)):
            a = node_positions[i]
            b = node_positions[(i + 1) % len(node_positions)]
            parts.append(
                f'    <line x1="{a["nx"]:.1f}" y1="{a["ny"]:.1f}" x2="{b["nx"]:.1f}" y2="{b["ny"]:.1f}" stroke="#000000" stroke-width="2.6" stroke-dasharray="14,13" />'
            )
    parts.append("  </g>")

    # Nodes + leader lines + collision-free Braille callouts layer
    parts.append('  <g id="bana-labels">')
    for node, box in zip(node_positions, callout_boxes, strict=False):
        nx, ny = node["nx"], node["ny"]
        bx, by, bw, bh = box["x"], box["y"], box["w"], box["h"]
        # Leader line with BANA 2022 clearance from node rim (r=15) and label box
        tx, ty = bx, by + bh / 2.0
        dx, dy = tx - nx, ty - ny
        dist = math.hypot(dx, dy)
        node_clearance = 15.0 + 10.0
        label_clearance = 8.0
        if dist > node_clearance + label_clearance + 4.0:
            ux, uy = dx / dist, dy / dist
            lx1, ly1 = nx + ux * node_clearance, ny + uy * node_clearance
            lx2, ly2 = tx - ux * label_clearance, ty - uy * label_clearance
            parts.append(
                f'    <line x1="{lx1:.1f}" y1="{ly1:.1f}" x2="{lx2:.1f}" y2="{ly2:.1f}" stroke="#000000" stroke-width="2" />'
            )
        # Tactile node dot + key
        parts.append(
            f'    <circle cx="{nx:.1f}" cy="{ny:.1f}" r="15" fill="#ffffff" stroke="#000000" stroke-width="3" />'
        )
        parts.append(
            f'    <text x="{nx:.1f}" y="{ny + 5:.1f}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#000000">{node["key"]}</text>'
        )
        # Callout box (zero overlap guaranteed by _resolve_label_collisions)
        parts.append(
            f'    <rect x="{bx:.1f}" y="{by:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="4" fill="#ffffff" stroke="#000000" stroke-width="2" />'
        )
        if include_braille_legend and bh >= 34.0:
            parts.append(
                f'    <text x="{bx + 8:.1f}" y="{by + 15:.1f}" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#000000">{node["key"]}: {html.escape(node["label"][:26])}</text>'
            )
            parts.append(
                f'    <text x="{bx + 8:.1f}" y="{by + bh - 8:.1f}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="14" fill="#000000">{html.escape(node["braille_full"][:18])}</text>'
            )
        else:
            parts.append(
                f'    <text x="{bx + 8:.1f}" y="{by + bh / 2.0 + 4:.1f}" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#000000">{node["key"]}: {html.escape(node["label"][:26])}</text>'
            )
    parts.append("  </g>")

    # Bottom Legend & Braille Key band (BANA requirement)
    ly = h - margin - legend_h + 10
    parts.append('  <g id="bana-braille-legend">')
    parts.append(
        f'    <rect x="{margin}" y="{ly}" width="{diagram_w}" height="{legend_h - 14}" fill="#ffffff" stroke="#000000" stroke-width="2.5" />'
    )
    key_br = text_to_grade1_braille("KEY")
    legend_heading = (
        f"TACTILE KEY / LEGEND ({key_br})" if include_braille_legend else "TACTILE KEY / LEGEND"
    )
    parts.append(
        f'    <text x="{margin + 14}" y="{ly + 24}" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#000000">{html.escape(legend_heading)}</text>'
    )
    for i, tex in enumerate(TEXTURE_SPECS):
        row_y = ly + 52 + i * 26
        dash_attr = f' stroke-dasharray="{tex["dash"]}"' if tex["dash"] else ""
        if tex["id"] == "region":
            parts.append(
                f'    <rect x="{margin + 16}" y="{row_y - 12}" width="52" height="16" fill="url(#{hatch_id})" stroke="#000000" stroke-width="2" />'
            )
        else:
            parts.append(
                f'    <line x1="{margin + 16}" y1="{row_y - 4}" x2="{margin + 68}" y2="{row_y - 4}" stroke="#000000" stroke-width="{tex["stroke_width"]}"{dash_attr} />'
            )
        parts.append(
            f'    <text x="{margin + 80}" y="{row_y}" font-family="Arial, sans-serif" font-size="12" fill="#000000">{html.escape(tex["label"])}</text>'
        )

    right_col_x = margin + diagram_w * 0.48
    parts.append(
        f'    <text x="{right_col_x:.1f}" y="{ly + 24}" font-family="monospace" font-size="11" font-weight="700" fill="#000000">PRINT SPEC: {html.escape(w_phys)} × {html.escape(h_phys)} · Tiger / ViewPlus Ready</text>'
    )
    if include_braille_legend:
        parts.append(
            f'    <text x="{right_col_x:.1f}" y="{ly + 46}" font-family="Arial, sans-serif" font-size="11" font-weight="700" fill="#000000">BRAILLE LEGEND (UEB Grade-1 / Nemeth / Bharati)</text>'
        )
        max_rows = 5
        col_gap = max(170.0, (diagram_w * 0.50) / 2.0)
        for idx, item in enumerate(braille_legend[:10]):
            col_idx = idx // max_rows
            row_idx = idx % max_rows
            ix = right_col_x + col_idx * col_gap
            iy = ly + 68 + row_idx * 24
            entry_text = f"{item['key']}: {item['braille'][:14]}"
            parts.append(
                f'    <text x="{ix:.1f}" y="{iy:.1f}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="13" fill="#000000">{html.escape(entry_text)}</text>'
            )
        parts.append(
            f'    <text x="{margin + 14}" y="{ly + legend_h - 28}" font-family="monospace" font-size="11" fill="#000000">Labels: {len(node_positions)} | Collisions resolved: {collisions_resolved} | Swell-paper stroke-width ≥ 2px | Deterministic SVG</text>'
        )
    else:
        parts.append(
            f'    <text x="{right_col_x:.1f}" y="{ly + 52}" font-family="monospace" font-size="12" fill="#000000">Labels placed: {len(node_positions)} | Collisions resolved: {collisions_resolved}</text>'
        )
        parts.append(
            f'    <text x="{right_col_x:.1f}" y="{ly + 76}" font-family="monospace" font-size="12" fill="#000000">Embosser ready: Tiger / ViewPlus / Index (SVG)</text>'
        )
        parts.append(
            f'    <text x="{right_col_x:.1f}" y="{ly + 100}" font-family="monospace" font-size="12" fill="#000000">Braille legend layer: hidden</text>'
        )
    parts.append("  </g>")

    parts.append("</svg>")
    svg_str = "\n".join(parts)
    return {
        "svg": svg_str,
        "page_size": canonical_size,
        "paper_size": canonical_size,
        "physical_width": w_phys,
        "physical_height": h_phys,
        "view_box": f"0 0 {w} {h}",
        "title_braille": title_braille,
        "include_braille_legend": include_braille_legend,
        "braille_legend": braille_legend,
        "labels_placed": len(node_positions),
        "collisions_resolved": collisions_resolved,
        "traced_strokes": traced_count,
        "textures_used": [t["id"] for t in TEXTURE_SPECS],
    }
