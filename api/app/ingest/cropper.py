"""Region merging, caption association, label expansion, column-aware ordering, and PNG export."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from api.app.ingest.layout import DetectedRegion, LayoutClass, _dedup_consecutive_lines
from api.app.ingest.normalize import NormalizedPage, save_lossless_png
from api.app.schemas import BBox, BlockType, PageResult, RegionCrop

_CAPTION_PREFIX_RE = re.compile(
    r"^\s*(?:fig(?:ure)?|diagram|chart|graph|table|tab\.?|चित्र|आकृति|तालिका|सारणी)\b",
    re.IGNORECASE,
)


@dataclass(slots=True)
class _WorkingRegion:
    layout_class: LayoutClass
    x1: int
    y1: int
    x2: int
    y2: int
    caption_text: str | None = None
    text_hint: str | None = None
    source: str = "deterministic"


def _box_area(x1: int, y1: int, x2: int, y2: int) -> int:
    return max(0, x2 - x1) * max(0, y2 - y1)


def _intersection_area(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> int:
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    return max(0, ix2 - ix1) * max(0, iy2 - iy1)


def _should_merge_same_class(
    a: _WorkingRegion,
    b: _WorkingRegion,
    gap: int,
) -> bool:
    """Determine if two regions of the same class overlap or are tight sub-parts."""
    if a.layout_class != b.layout_class:
        return False
    box_a = (a.x1, a.y1, a.x2, a.y2)
    box_b = (b.x1, b.y1, b.x2, b.y2)
    inter = _intersection_area(box_a, box_b)
    if inter > 0:
        min_area = max(1, min(_box_area(*box_a), _box_area(*box_b)))
        union_area = max(1, _box_area(*box_a) + _box_area(*box_b) - inter)
        if a.layout_class == LayoutClass.figure:
            if inter / min_area >= 0.15:
                return True
        elif inter / union_area >= 0.08 or inter / min_area >= 0.25:
            return True

    # Never merge separate ONNX-detected figures by proximity gap
    effective_gap = 0 if (a.source == "onnx" or b.source == "onnx") else gap
    if effective_gap > 0:
        close = not (
            a.x2 + effective_gap < b.x1
            or b.x2 + effective_gap < a.x1
            or a.y2 + effective_gap < b.y1
            or b.y2 + effective_gap < a.y1
        )
        if close:
            return True
    return False


def _merge_overlapping_same_class(
    regions: list[_WorkingRegion],
    *,
    allow_figure_gap: bool = False,
) -> list[_WorkingRegion]:
    """Merge overlapping regions of the same layout class."""
    by_class: dict[LayoutClass, list[_WorkingRegion]] = {}
    for reg in regions:
        by_class.setdefault(reg.layout_class, []).append(reg)

    merged_all: list[_WorkingRegion] = []
    for cls, items in by_class.items():
        gap = 12 if (allow_figure_gap and cls == LayoutClass.figure) else 0
        pool = list(items)
        changed = True
        while changed:
            changed = False
            next_pool: list[_WorkingRegion] = []
            used = [False] * len(pool)
            for i in range(len(pool)):
                if used[i]:
                    continue
                cur = pool[i]
                used[i] = True
                for j in range(i + 1, len(pool)):
                    if used[j]:
                        continue
                    if _should_merge_same_class(cur, pool[j], gap=gap):
                        hints = [h for h in (cur.text_hint, pool[j].text_hint) if h]
                        caps = [c for c in (cur.caption_text, pool[j].caption_text) if c]
                        cur = _WorkingRegion(
                            layout_class=cur.layout_class,
                            x1=min(cur.x1, pool[j].x1),
                            y1=min(cur.y1, pool[j].y1),
                            x2=max(cur.x2, pool[j].x2),
                            y2=max(cur.y2, pool[j].y2),
                            caption_text=" ".join(caps) if caps else None,
                            text_hint=" ".join(hints) if hints else None,
                            source="onnx" if (cur.source == "onnx" or pool[j].source == "onnx") else cur.source,
                        )
                        used[j] = True
                        changed = True
                next_pool.append(cur)
            pool = next_pool
        merged_all.extend(pool)
    return merged_all


def _associate_captions(
    parents: list[_WorkingRegion],
    captions: list[_WorkingRegion],
    max_dist_px: int,
) -> list[_WorkingRegion]:
    """Attach nearby figure/table captions to their closest parent region."""
    orphans: list[_WorkingRegion] = []
    for cap in captions:
        if not parents:
            orphans.append(
                _WorkingRegion(
                    layout_class=LayoutClass.text,
                    x1=cap.x1,
                    y1=cap.y1,
                    x2=cap.x2,
                    y2=cap.y2,
                    text_hint=cap.text_hint,
                )
            )
            continue

        cap_cx = 0.5 * (cap.x1 + cap.x2)
        best_idx: int | None = None
        best_score = float("inf")

        for idx, parent in enumerate(parents):
            # Vertical distance (prefer below parent, then above parent)
            if cap.y1 >= parent.y2 - 20:
                v_dist = max(0, cap.y1 - parent.y2)
                direction_penalty = 0.0
            elif parent.y1 >= cap.y2 - 20:
                v_dist = max(0, parent.y1 - cap.y2)
                direction_penalty = 20.0
            else:
                v_dist = 0
                direction_penalty = 10.0

            if v_dist > max_dist_px:
                continue

            # Horizontal alignment / overlap check
            h_overlap = min(parent.x2, cap.x2) - max(parent.x1, cap.x1)
            parent_cx = 0.5 * (parent.x1 + parent.x2)
            h_dist = 0.0 if h_overlap > 0 else abs(parent_cx - cap_cx)
            if h_dist > max(220, (parent.x2 - parent.x1) * 0.8):
                continue

            score = v_dist + 0.5 * h_dist + direction_penalty
            if score < best_score:
                best_score = score
                best_idx = idx

        if best_idx is not None:
            parent = parents[best_idx]
            cap_str = _dedup_consecutive_lines(cap.text_hint or "")
            if cap_str:
                if parent.caption_text:
                    parent.caption_text = _dedup_consecutive_lines(f"{parent.caption_text}\n{cap_str}")
                else:
                    parent.caption_text = cap_str
            # Expand parent minimally to encompass caption if caption sits very close
            # so caption text stays visually tied in crop context if within 80 px
            if cap.y1 >= parent.y2 - 20 and (cap.y1 - parent.y2) <= 80:
                parent.x1 = min(parent.x1, cap.x1)
                parent.x2 = max(parent.x2, cap.x2)
                parent.y2 = max(parent.y2, cap.y2)
            elif parent.y1 >= cap.y2 - 20 and (parent.y1 - cap.y2) <= 80:
                parent.x1 = min(parent.x1, cap.x1)
                parent.x2 = max(parent.x2, cap.x2)
                parent.y1 = min(parent.y1, cap.y1)
        else:
            orphans.append(
                _WorkingRegion(
                    layout_class=LayoutClass.text,
                    x1=cap.x1,
                    y1=cap.y1,
                    x2=cap.x2,
                    y2=cap.y2,
                    text_hint=cap.text_hint,
                )
            )
    return orphans


def _expand_figure_for_labels(
    figures: list[_WorkingRegion],
    other_regions: list[_WorkingRegion],
    page: NormalizedPage,
) -> None:
    """Expand figure boxes to absorb adjacent small vector clusters and text labels."""
    if not figures:
        return

    scale = page.dpi / 300.0
    base_protected_boxes = [
        (r.x1, r.y1, r.x2, r.y2)
        for r in other_regions
        if r.layout_class in (LayoutClass.table, LayoutClass.equation)
        or (
            r.layout_class == LayoutClass.text
            and not (
                len((r.text_hint or "").strip()) <= 12
                and (r.x2 - r.x1) < page.width_px * 0.15
                and (r.y2 - r.y1) < int(round(90 * scale))
            )
        )
    ]

    candidate_labels = [
        (b.x1, b.y1, b.x2, b.y2, b.text.strip())
        for b in (page.word_boxes + page.text_blocks)
        if b.text.strip()
        and len(b.text.strip()) <= 32
        and (b.x2 - b.x1) < page.width_px * 0.35
        and (b.y2 - b.y1) < int(round(90 * scale))
        and not _CAPTION_PREFIX_RE.match(b.text.strip())
    ]

    def _overlaps_any(
        box: tuple[int, int, int, int],
        targets: list[tuple[int, int, int, int]],
        thresh: float,
    ) -> bool:
        b_area = max(1, _box_area(*box))
        return any(_intersection_area(box, pb) / b_area > thresh for pb in targets)

    def _expansion_crosses_protected(
        old_box: tuple[int, int, int, int],
        new_box: tuple[int, int, int, int],
        targets: list[tuple[int, int, int, int]],
    ) -> bool:
        for pb in targets:
            if _intersection_area(new_box, pb) > _intersection_area(old_box, pb):
                return True
        return False

    def _near(a: tuple[int, int, int, int], b: tuple[int, int, int, int], rad: int) -> bool:
        return not (
            a[2] + rad < b[0]
            or b[2] + rad < a[0]
            or a[3] + rad < b[1]
            or b[3] + rad < a[1]
        )

    for fig_idx, fig in enumerate(figures):
        is_onnx = fig.source == "onnx"
        vec_radius = max(12, int(round((28 if is_onnx else 65) * scale)))
        label_radius = max(12, int(round((28 if is_onnx else 70) * scale)))
        other_fig_boxes = [
            (other.x1, other.y1, other.x2, other.y2)
            for j, other in enumerate(figures)
            if j != fig_idx
        ]
        protected_boxes = base_protected_boxes + other_fig_boxes

        for _pass in range(2):
            fbox = (fig.x1, fig.y1, fig.x2, fig.y2)
            expanded = False

            for vc in page.vector_clusters:
                vw, vh = vc.x2 - vc.x1, vc.y2 - vc.y1
                if vw > page.width_px * 0.50 or vh > page.height_px * 0.45:
                    continue
                if vw > page.width_px * 0.65 and vh < 14:
                    continue
                vbox = (vc.x1, vc.y1, vc.x2, vc.y2)
                if _overlaps_any(vbox, protected_boxes, 0.20):
                    continue
                if _near(fbox, vbox, vec_radius):
                    nx1 = min(fig.x1, vc.x1)
                    ny1 = min(fig.y1, vc.y1)
                    nx2 = max(fig.x2, vc.x2)
                    ny2 = max(fig.y2, vc.y2)
                    new_box = (nx1, ny1, nx2, ny2)
                    if new_box != fbox and not _expansion_crosses_protected(fbox, new_box, protected_boxes):
                        fig.x1, fig.y1, fig.x2, fig.y2 = new_box
                        fbox = new_box
                        expanded = True

            for lx1, ly1, lx2, ly2, _txt in candidate_labels:
                lbox = (lx1, ly1, lx2, ly2)
                if _overlaps_any(lbox, protected_boxes, 0.20):
                    continue
                if _near(fbox, lbox, label_radius):
                    nx1 = min(fig.x1, lx1)
                    ny1 = min(fig.y1, ly1)
                    nx2 = max(fig.x2, lx2)
                    ny2 = max(fig.y2, ly2)
                    new_box = (nx1, ny1, nx2, ny2)
                    if new_box != fbox and not _expansion_crosses_protected(fbox, new_box, protected_boxes):
                        fig.x1, fig.y1, fig.x2, fig.y2 = new_box
                        fbox = new_box
                        expanded = True

            if not expanded:
                break


def _suppress_absorbed_texts(
    regions: list[_WorkingRegion],
) -> list[_WorkingRegion]:
    """Remove standalone text blocks absorbed into tables or short labels absorbed into figures."""
    table_boxes = [
        (r.x1, r.y1, r.x2, r.y2)
        for r in regions
        if r.layout_class == LayoutClass.table
    ]
    figure_boxes = [
        (r.x1, r.y1, r.x2, r.y2)
        for r in regions
        if r.layout_class == LayoutClass.figure
    ]
    if not table_boxes and not figure_boxes:
        return regions

    kept: list[_WorkingRegion] = []
    for reg in regions:
        if reg.layout_class != LayoutClass.text:
            kept.append(reg)
            continue
        rbox = (reg.x1, reg.y1, reg.x2, reg.y2)
        rarea = max(1, _box_area(*rbox))
        in_table = any(_intersection_area(rbox, tbox) / rarea >= 0.70 for tbox in table_boxes)
        if in_table:
            continue
        is_short_label = reg.text_hint is not None and len(reg.text_hint.strip()) <= 32
        in_figure = any(_intersection_area(rbox, fbox) / rarea >= 0.70 for fbox in figure_boxes)
        if in_figure and is_short_label:
            continue
        kept.append(reg)
    return kept


def _sort_reading_order(
    regions: list[_WorkingRegion],
    page_width: int,
) -> list[_WorkingRegion]:
    """Sort regions in column-aware top-to-bottom reading order."""
    if len(regions) <= 1:
        return list(regions)

    mid_x = page_width * 0.5
    left_items = [r for r in regions if r.x2 <= page_width * 0.54]
    right_items = [r for r in regions if r.x1 >= page_width * 0.46]
    has_two_columns = len(left_items) >= 1 and len(right_items) >= 1

    if not has_two_columns:
        return sorted(regions, key=lambda r: (r.y1, r.x1))

    def _is_spanning(r: _WorkingRegion) -> bool:
        return (r.x2 - r.x1) > page_width * 0.62 and r.x1 < mid_x * 0.75 and r.x2 > mid_x * 1.25

    spanning = sorted([r for r in regions if _is_spanning(r)], key=lambda r: (r.y1, r.x1))
    column_items = [r for r in regions if not _is_spanning(r)]

    ordered: list[_WorkingRegion] = []
    consumed: set[int] = set()

    def _emit_band(max_y: int | None) -> None:
        band_left: list[_WorkingRegion] = []
        band_right: list[_WorkingRegion] = []
        for idx, item in enumerate(column_items):
            if idx in consumed:
                continue
            if max_y is not None and item.y1 >= max_y:
                continue
            consumed.add(idx)
            center_x = 0.5 * (item.x1 + item.x2)
            if center_x <= mid_x:
                band_left.append(item)
            else:
                band_right.append(item)
        ordered.extend(sorted(band_left, key=lambda r: (r.y1, r.x1)))
        ordered.extend(sorted(band_right, key=lambda r: (r.y1, r.x1)))

    for span in spanning:
        _emit_band(span.y1)
        ordered.append(span)
    _emit_band(None)
    return ordered


def _to_block_type(layout_class: LayoutClass) -> BlockType:
    if layout_class == LayoutClass.figure:
        return BlockType.diagram
    if layout_class == LayoutClass.table:
        return BlockType.table
    if layout_class == LayoutClass.equation:
        return BlockType.equation
    return BlockType.text


def extract_figure_text_anchors(
    pdf_page: object,
    clip_rect_pt: tuple[float, float, float, float] | None = None,
    max_spans: int = 40,
) -> list[dict[str, object]]:
    """Extract deduplicated real PDF text spans with normalized [0, 1] (x, y) coordinates."""
    import pymupdf

    page_rect = pdf_page.rect  # type: ignore[attr-defined]
    if clip_rect_pt is not None:
        clip = pymupdf.Rect(*clip_rect_pt)
    else:
        clip = page_rect

    cw = max(1.0, float(clip.x1 - clip.x0))
    ch = max(1.0, float(clip.y1 - clip.y0))
    raw = pdf_page.get_text("dict", clip=clip)  # type: ignore[attr-defined]

    seen: set[str] = set()
    items: list[dict[str, object]] = []
    for block in raw.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                txt = " ".join(str(span.get("text") or "").split()).strip()
                if not txt:
                    continue
                key = txt.lower()
                if key in seen:
                    continue
                seen.add(key)
                bbox = span.get("bbox") or (clip.x0, clip.y0, clip.x0, clip.y0)
                cx = max(0.0, min(1.0, ((float(bbox[0]) + float(bbox[2])) / 2.0 - float(clip.x0)) / cw))
                cy = max(0.0, min(1.0, ((float(bbox[1]) + float(bbox[3])) / 2.0 - float(clip.y0)) / ch))
                items.append({"label": txt, "x": round(cx, 3), "y": round(cy, 3)})

    items.sort(key=lambda it: (float(it["y"]), float(it["x"])))  # type: ignore[arg-type]
    return items[: max(1, max_spans)]


def _build_diagram_word_anchor_hint(
    word_boxes: list[object],
    px1: int,
    py1: int,
    px2: int,
    py2: int,
    max_spans: int = 40,
) -> str | None:
    bw = max(1.0, float(px2 - px1))
    bh = max(1.0, float(py2 - py1))
    seen: set[str] = set()
    anchors: list[tuple[float, float, str]] = []
    for wb in word_boxes:
        x1 = int(getattr(wb, "x1", -1))
        y1 = int(getattr(wb, "y1", -1))
        x2 = int(getattr(wb, "x2", -1))
        y2 = int(getattr(wb, "y2", -1))
        if x2 < px1 or x1 > px2 or y2 < py1 or y1 > py2:
            continue
        txt = " ".join(str(getattr(wb, "text", "") or "").split()).strip()
        if not txt or len(txt) > 48:
            continue
        key = txt.lower()
        if key in seen:
            continue
        seen.add(key)
        nx = max(0.0, min(1.0, ((x1 + x2) / 2.0 - px1) / bw))
        ny = max(0.0, min(1.0, ((y1 + y2) / 2.0 - py1) / bh))
        anchors.append((ny, nx, txt))
    if not anchors:
        return None
    anchors.sort(key=lambda a: (a[0], a[1]))
    lines = [f"{txt} @({nx:.2f},{ny:.2f})" for ny, nx, txt in anchors[:max_spans]]
    return "; ".join(lines)


def _is_tiny_diagram_fragment(x1: int, y1: int, x2: int, y2: int, dpi: int) -> bool:
    """Reject tiny inline equation/text fragments or thin strips from diagram detection."""
    scale = max(0.25, dpi / 300.0)
    w = max(0, x2 - x1)
    h = max(0, y2 - y1)
    min_w = int(round(280 * scale))
    min_h = int(round(180 * scale))
    min_strip = int(round(110 * scale))
    return (w < min_w and h < min_h) or h < min_strip or w < min_strip


def export_page_crops(
    page: NormalizedPage,
    regions: list[DetectedRegion],
    session_dir: Path,
    pad_px: int = 30,
) -> PageResult:
    """Associate captions, expand diagram bounds, pad, sort, and export lossless PNG crops."""
    session_dir.mkdir(parents=True, exist_ok=True)
    clean_path = page.clean_image_path or (session_dir / f"page_{page.page_number:03d}_clean.png")
    if not clean_path.is_file():
        save_lossless_png(page.image_rgb, clean_path)

    working = [
        _WorkingRegion(
            layout_class=r.layout_class,
            x1=r.x1,
            y1=r.y1,
            x2=r.x2,
            y2=r.y2,
            text_hint=r.text_hint,
            source=r.source,
        )
        for r in regions
    ]
    working = _merge_overlapping_same_class(working, allow_figure_gap=True)

    figures = [
        r
        for r in working
        if r.layout_class == LayoutClass.figure
        and not _is_tiny_diagram_fragment(r.x1, r.y1, r.x2, r.y2, page.dpi)
    ]
    tables = [r for r in working if r.layout_class == LayoutClass.table]
    fig_caps = [r for r in working if r.layout_class == LayoutClass.figure_caption]
    tbl_caps = [r for r in working if r.layout_class == LayoutClass.table_caption]
    others = [
        r
        for r in working
        if r.layout_class
        not in (
            LayoutClass.figure,
            LayoutClass.table,
            LayoutClass.figure_caption,
            LayoutClass.table_caption,
        )
    ]

    max_cap_dist = max(120, int(round(200 * (page.dpi / 300.0))))
    orphan_caps = _associate_captions(figures, fig_caps, max_dist_px=max_cap_dist)
    orphan_caps.extend(_associate_captions(tables, tbl_caps, max_dist_px=max_cap_dist))
    others.extend(orphan_caps)

    _expand_figure_for_labels(figures, tables + others, page)

    # Keep distinct figures separate after expansion; only merge overlapping non-figure regions
    combined = figures + _merge_overlapping_same_class(tables + others, allow_figure_gap=False)
    combined = _suppress_absorbed_texts(combined)
    ordered = _sort_reading_order(combined, page.width_px)

    crops: list[RegionCrop] = []
    for order_idx, reg in enumerate(ordered):
        px1 = max(0, reg.x1 - pad_px)
        py1 = max(0, reg.y1 - pad_px)
        px2 = min(page.width_px, reg.x2 + pad_px)
        py2 = min(page.height_px, reg.y2 + pad_px)
        if px2 <= px1 or py2 <= py1:
            continue

        block_type = _to_block_type(reg.layout_class)
        crop_filename = f"page_{page.page_number:03d}_r{order_idx + 1:02d}_{block_type.value}.png"
        crop_path = session_dir / crop_filename

        crop_rgb = page.image_rgb[py1:py2, px1:px2]
        save_lossless_png(crop_rgb, crop_path)

        matched_table_rows: list[list[str]] | None = None
        if block_type == BlockType.table and page.table_hints:
            reg_box = (px1, py1, px2, py2)
            best_overlap = 0.0
            for th in page.table_hints:
                if not th.rows:
                    continue
                th_box = (th.x1, th.y1, th.x2, th.y2)
                inter = _intersection_area(reg_box, th_box)
                if inter <= 0:
                    continue
                ratio = inter / max(1, _box_area(*th_box))
                if ratio > best_overlap and ratio >= 0.4:
                    best_overlap = ratio
                    matched_table_rows = th.rows

        text_hint_val = _dedup_consecutive_lines(reg.text_hint) if reg.text_hint else None
        if block_type == BlockType.diagram and not text_hint_val and page.word_boxes:
            text_hint_val = _build_diagram_word_anchor_hint(page.word_boxes, px1, py1, px2, py2)

        crops.append(
            RegionCrop(
                region_id=f"p{page.page_number:03d}_r{order_idx + 1:02d}",
                page_number=page.page_number,
                block_type=block_type,
                bbox=BBox(x1=px1, y1=py1, x2=px2, y2=py2),
                image_path=str(crop_path),
                image_width=px2 - px1,
                image_height=py2 - py1,
                caption_text=_dedup_consecutive_lines(reg.caption_text) if reg.caption_text else None,
                text_hint=text_hint_val,
                table_hint_rows=matched_table_rows,
                order_index=order_idx,
            )
        )

    return PageResult(
        page_number=page.page_number,
        width_px=page.width_px,
        height_px=page.height_px,
        clean_page_image_path=str(clean_path),
        crops=crops,
        blocks=[],
    )
