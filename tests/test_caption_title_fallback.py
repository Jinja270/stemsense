"""Regression tests for concise single-line titles on Tier-1 fallback diagrams."""

from __future__ import annotations

from api.app.extract.parser import _build_fallback_block, _compact_caption_title
from api.app.schemas import BBox, BlockType, RegionCrop


def test_compact_caption_title_handles_none_and_short() -> None:
    assert _compact_caption_title(None) == "Untitled figure"
    assert _compact_caption_title("   \n  ") == "Untitled figure"
    assert _compact_caption_title("FIGURE 3.1") == "FIGURE 3.1"


def test_compact_caption_title_collapses_multiline_and_truncates() -> None:
    long_caption = (
        "Figure 5.3 In the left-endpoint approximation of area under a curve, "
        "the height of each rectangle is determined by the\n"
        "function value at the left of each subinterval. Additional details follow."
    )
    title = _compact_caption_title(long_caption)
    assert "\n" not in title
    assert len(title) <= 81
    assert title.startswith("Figure 5.3")


def test_fallback_diagram_keeps_full_summary_with_compact_title() -> None:
    caption = (
        "Figure 10.2 A multi-line description explaining how wave fronts diffract\n"
        "around an obstacle and interfere constructively downstream."
    )
    crop = RegionCrop(
        region_id="p001_r01",
        page_number=1,
        block_type=BlockType.diagram,
        bbox=BBox(x1=0, y1=0, x2=400, y2=300),
        image_path="",
        image_width=400,
        image_height=300,
        caption_text=caption,
        order_index=0,
    )
    block = _build_fallback_block(crop, RuntimeError("429 rate limited"))
    assert block.diagram is not None
    assert "\n" not in (block.diagram.title or "")
    assert len(block.diagram.title or "") <= 81
    assert block.diagram.summary_en == caption
