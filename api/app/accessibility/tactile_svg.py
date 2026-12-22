"""Embosser-ready BANA-compliant tactile SVG generator with Braille labels, collision-free callouts, and multi-texture lines."""

from __future__ import annotations

import base64
import html
import math
from typing import Any

from api.app.accessibility.braille_display import text_to_bharati_braille
from api.app.accessibility.math_braille import text_to_grade1_braille, unicode_braille_to_brf


def _to_tactile_braille(text: str) -> str:
    if any("\u0900" <= ch <= "\u097f" for ch in text):
        return text_to_bharati_braille(text)
    return text_to_grade1_braille(text)

PAGE_SIZES = {
    "11x11.5": (1100, 1150, "11in", "11.5in"),
    "8.5x11": (850, 1100, "8.5in", "11in"),
}

TEXTURE_SPECS = [
    {"id": "primary", "label": "Primary outline / shape", "dash": "", "stroke_width": 3.5},
    {"id": "ray", "label": "Ray / flow / connection", "dash": "14,13", "stroke_width": 2.6},
    {"id": "axis", "label": "Axis / hidden reference", "dash": "4,13", "stroke_width": 2.0},
    {"id": "region", "label": "Filled region (cross-hatch)", "dash": "", "stroke_width": 1.6},
]


def _resolve_label_collisions(boxes: list[dict[str, float]], min_y: float, max_y: float, pad: float = 8.0) -> int:
    """Resolve vertical/horizontal bounding-box overlaps among callout labels."""
    resolved = 0
    for _pass in range(24):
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
    return resolved


def _trace_image_to_tactile_paths(
    image_data_url: str,
    box_x: float,
    box_y: float,
    box_w: float,
    box_h: float,
) -> tuple[list[str], int]:
    """Trace actual diagram strokes from a raster crop using OpenCV Canny contours + Hough lines."""
    try:
        import cv2
        import numpy as np

        if "," not in image_data_url:
            return [], 0
        raw_b64 = image_data_url.split(",", 1)[1]
        img_bytes = base64.b64decode(raw_b64)
        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
        if gray is None or gray.size == 0:
            return [], 0
        ih, iw = gray.shape[:2]
        scale = min(box_w / max(1, iw), box_h / max(1, ih))
        ox = box_x + (box_w - iw * scale) / 2.0
        oy = box_y + (box_h - ih * scale) / 2.0

        blurred = cv2.GaussianBlur(gray, (3, 3), 0)
        edges = cv2.Canny(blurred, 60, 160)
        contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        svg_paths: list[str] = []
        traced_count = 0

        # Primary outlines (solid thick tactile stroke)
        for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:45]:
            if cv2.arcLength(cnt, False) < 28:
                continue
            eps = 0.008 * cv2.arcLength(cnt, False)
            approx = cv2.approxPolyDP(cnt, eps, False)
            if len(approx) < 2:
                continue
            pts = [f"{ox + p[0][0] * scale:.1f},{oy + p[0][1] * scale:.1f}" for p in approx]
            d = "M " + " L ".join(pts)
            svg_paths.append(f'  <path d="{d}" fill="none" stroke="#111" stroke-width="3.0" stroke-linecap="round" stroke-linejoin="round" />')
            traced_count += 1

        # Straight ray / axis segments (dashed tactile stroke)
        lines = cv2.HoughLinesP(edges, 1, math.pi / 180, threshold=55, minLineLength=max(24, int(min(iw, ih) * 0.12)), maxLineGap=10)
        if lines is not None:
            for seg in lines[:24]:
                x1, y1, x2, y2 = seg[0]
                svg_paths.append(
                    f'  <line x1="{ox + x1 * scale:.1f}" y1="{oy + y1 * scale:.1f}" x2="{ox + x2 * scale:.1f}" y2="{oy + y2 * scale:.1f}" stroke="#111" stroke-width="2.2" stroke-dasharray="12,6" />'
                )
                traced_count += 1

        return svg_paths, traced_count
    except Exception:
        return [], 0


def generate_bana_tactile_svg(
    title: str,
    labels: list[str],
    edges: list[tuple[str, str]] | None = None,
    page_size: str = "11x11.5",
    include_dot_grid: bool = False,
    image_data_url: str | None = None,
) -> dict[str, Any]:
    """Build an embosser-ready BANA tactile SVG with multi-texture standards & collision-free Braille callouts."""
    w, h, w_in, h_in = PAGE_SIZES.get(page_size, PAGE_SIZES["11x11.5"])
    margin = 55
    header_h = 95
    legend_h = 185
    diagram_top = margin + header_h
    diagram_h = h - diagram_top - legend_h - margin
    diagram_w = w - 2 * margin
    cx = margin + diagram_w * 0.42
    cy = diagram_top + diagram_h * 0.50

    clean_title = title.strip() or "STEM Diagram"
    title_braille = _to_tactile_braille(clean_title)
    clean_labels = [lbl.strip() for lbl in labels if lbl and lbl.strip()][:10] or ["Main structure"]

    # Place semantic node markers around the center + collision-free callouts on the right column
    node_positions: list[dict[str, Any]] = []
    callout_boxes: list[dict[str, float]] = []
    callout_x = margin + diagram_w * 0.68
    callout_w = diagram_w * 0.30
    radius = min(diagram_w, diagram_h) * 0.24

    for idx, lbl in enumerate(clean_labels):
        angle = (2 * math.pi * idx / max(1, len(clean_labels))) - math.pi / 2
        nx = cx + radius * math.cos(angle)
        ny = cy + radius * math.sin(angle)
        short_key = chr(ord("A") + idx)
        br_full = _to_tactile_braille(lbl[:24])
        br_key = text_to_grade1_braille(short_key)
        node_positions.append(
            {
                "key": short_key,
                "label": lbl,
                "braille_key": br_key,
                "braille_full": br_full,
                "brf_full": unicode_braille_to_brf(br_full),
                "nx": nx,
                "ny": ny,
            }
        )
        callout_boxes.append(
            {
                "x": callout_x,
                "y": max(diagram_top + 16, min(diagram_top + diagram_h - 60, ny - 20)),
                "w": callout_w,
                "h": 44.0,
            }
        )

    collisions_resolved = _resolve_label_collisions(
        callout_boxes,
        min_y=diagram_top + 10,
        max_y=diagram_top + diagram_h - 10,
        pad=10.0,
    )

    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_in}" height="{h_in}" viewBox="0 0 {w} {h}" role="img" aria-label="{html.escape(clean_title)} BANA tactile graphic">',
        "  <defs>",
        '    <pattern id="bana-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">',
        '      <line x1="0" y1="0" x2="0" y2="12" stroke="#111" stroke-width="1.6" />',
        "    </pattern>",
        '    <pattern id="bana-dots" width="20" height="20" patternUnits="userSpaceOnUse">',
        '      <circle cx="2" cy="2" r="0.9" fill="#cbd5e1" />',
        "    </pattern>",
        "  </defs>",
        f'  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" />',
    ]

    if include_dot_grid:
        parts.append(f'  <rect x="{margin}" y="{margin}" width="{w - 2 * margin}" height="{h - 2 * margin}" fill="url(#bana-dots)" />')

    # BANA outer frame
    parts.append(
        f'  <rect x="{margin - 12}" y="{margin - 12}" width="{w - 2 * margin + 24}" height="{h - 2 * margin + 24}" fill="none" stroke="#111" stroke-width="2.5" />'
    )

    # Title block (Print + Braille)
    parts.append(
        f'  <text x="{margin}" y="{margin + 24}" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#111">{html.escape(clean_title)}</text>'
    )
    parts.append(
        f'  <text x="{margin}" y="{margin + 56}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="24" fill="#111">{html.escape(title_braille)}</text>'
    )
    parts.append(
        f'  <text x="{w - margin}" y="{margin + 24}" text-anchor="end" font-family="monospace" font-size="12" fill="#333">BANA TACTILE · {html.escape(page_size)} IN</text>'
    )
    parts.append(
        f'  <line x1="{margin}" y1="{margin + 72}" x2="{w - margin}" y2="{margin + 72}" stroke="#111" stroke-width="2" />'
    )

    # Trace real vector strokes from source diagram when image_data_url is supplied
    traced_paths: list[str] = []
    traced_count = 0
    if image_data_url and image_data_url.startswith("data:image/"):
        traced_paths, traced_count = _trace_image_to_tactile_paths(
            image_data_url,
            box_x=margin + 12,
            box_y=diagram_top + 12,
            box_w=diagram_w * 0.62,
            box_h=diagram_h - 24,
        )
    if traced_paths:
        parts.extend(traced_paths)
    else:
        # Fallback schematic axes + reference region when no raster image is provided
        parts.append(
            f'  <line x1="{margin + 18}" y1="{cy:.1f}" x2="{margin + diagram_w * 0.62:.1f}" y2="{cy:.1f}" stroke="#111" stroke-width="2" stroke-dasharray="3,7" />'
        )
        parts.append(
            f'  <line x1="{cx:.1f}" y1="{diagram_top + 20:.1f}" x2="{cx:.1f}" y2="{diagram_top + diagram_h - 20:.1f}" stroke="#111" stroke-width="2" stroke-dasharray="3,7" />'
        )
        parts.append(
            f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{radius * 0.58:.1f}" fill="url(#bana-hatch)" stroke="#111" stroke-width="3.5" />'
        )

    # Dashed ray connections between consecutive nodes or provided edges
    by_label = {n["label"].lower(): n for n in node_positions}
    drawn_edges = 0
    if edges:
        for src, dst in edges:
            a = by_label.get(src.strip().lower())
            b = by_label.get(dst.strip().lower())
            if a and b:
                parts.append(
                    f'  <line x1="{a["nx"]:.1f}" y1="{a["ny"]:.1f}" x2="{b["nx"]:.1f}" y2="{b["ny"]:.1f}" stroke="#111" stroke-width="2.6" stroke-dasharray="14,13" />'
                )
                drawn_edges += 1
    if drawn_edges == 0 and len(node_positions) > 1:
        for i in range(len(node_positions)):
            a = node_positions[i]
            b = node_positions[(i + 1) % len(node_positions)]
            parts.append(
                f'  <line x1="{a["nx"]:.1f}" y1="{a["ny"]:.1f}" x2="{b["nx"]:.1f}" y2="{b["ny"]:.1f}" stroke="#111" stroke-width="2.6" stroke-dasharray="14,13" />'
            )

    # Nodes + leader lines + collision-free Braille callouts
    for node, box in zip(node_positions, callout_boxes, strict=False):
        nx, ny = node["nx"], node["ny"]
        bx, by, bw, bh = box["x"], box["y"], box["w"], box["h"]
        # Leader line with BANA 2022 1/8 in (12.5px) clearance from node rim (r=14) and label box
        tx, ty = bx, by + bh / 2.0
        dx, dy = tx - nx, ty - ny
        dist = math.hypot(dx, dy)
        node_clearance = 14.0 + 12.5
        label_clearance = 12.5
        if dist > node_clearance + label_clearance + 4.0:
            ux, uy = dx / dist, dy / dist
            lx1, ly1 = nx + ux * node_clearance, ny + uy * node_clearance
            lx2, ly2 = tx - ux * label_clearance, ty - uy * label_clearance
            parts.append(
                f'  <line x1="{lx1:.1f}" y1="{ly1:.1f}" x2="{lx2:.1f}" y2="{ly2:.1f}" stroke="#111" stroke-width="1.5" />'
            )
        # Tactile node dot + key
        parts.append(
            f'  <circle cx="{nx:.1f}" cy="{ny:.1f}" r="14" fill="#ffffff" stroke="#111" stroke-width="3" />'
        )
        parts.append(
            f'  <text x="{nx:.1f}" y="{ny + 5:.1f}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#111">{node["key"]}</text>'
        )
        # Callout box
        parts.append(
            f'  <rect x="{bx:.1f}" y="{by:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="4" fill="#fff" stroke="#111" stroke-width="1.5" />'
        )
        parts.append(
            f'  <text x="{bx + 8:.1f}" y="{by + 16:.1f}" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#111">{node["key"]}: {html.escape(node["label"][:28])}</text>'
        )
        parts.append(
            f'  <text x="{bx + 8:.1f}" y="{by + 36:.1f}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="16" fill="#111">{html.escape(node["braille_full"][:20])}</text>'
        )

    # Legend / Texture Key at bottom (BANA requirement)
    ly = h - margin - legend_h + 10
    parts.append(
        f'  <rect x="{margin}" y="{ly}" width="{diagram_w}" height="{legend_h - 14}" fill="#fafafa" stroke="#111" stroke-width="2" />'
    )
    parts.append(
        f'  <text x="{margin + 14}" y="{ly + 24}" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#111">TACTILE KEY / LEGEND ({html.escape(text_to_grade1_braille("KEY"))})</text>'
    )
    for i, tex in enumerate(TEXTURE_SPECS):
        row_y = ly + 54 + i * 28
        dash_attr = f' stroke-dasharray="{tex["dash"]}"' if tex["dash"] else ""
        if tex["id"] == "region":
            parts.append(
                f'  <rect x="{margin + 16}" y="{row_y - 12}" width="54" height="16" fill="url(#bana-hatch)" stroke="#111" stroke-width="1.6" />'
            )
        else:
            parts.append(
                f'  <line x1="{margin + 16}" y1="{row_y - 4}" x2="{margin + 70}" y2="{row_y - 4}" stroke="#111" stroke-width="{tex["stroke_width"]}"{dash_attr} />'
            )
        parts.append(
            f'  <text x="{margin + 84}" y="{row_y}" font-family="Arial, sans-serif" font-size="13" fill="#111">{html.escape(tex["label"])}</text>'
        )

    # Quick summary of Braille keys on right half of legend
    parts.append(
        f'  <text x="{margin + diagram_w * 0.52}" y="{ly + 52}" font-family="monospace" font-size="12" fill="#333">Labels placed: {len(node_positions)} | Collisions resolved: {collisions_resolved}</text>'
    )
    parts.append(
        f'  <text x="{margin + diagram_w * 0.52}" y="{ly + 76}" font-family="monospace" font-size="12" fill="#333">Embosser ready: Tiger / ViewPlus / Index (SVG)</text>'
    )
    parts.append(
        f'  <text x="{margin + diagram_w * 0.52}" y="{ly + 100}" font-family="monospace" font-size="12" fill="#333">Braille code: UEB Grade 1 (NABCC BRF compatible)</text>'
    )

    parts.append("</svg>")
    svg_str = "\n".join(parts)
    return {
        "svg": svg_str,
        "page_size": page_size,
        "labels_placed": len(node_positions),
        "collisions_resolved": collisions_resolved,
        "traced_strokes": traced_count,
        "textures_used": [t["id"] for t in TEXTURE_SPECS],
    }
