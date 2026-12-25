"""Unit tests for universal diagram ingestion and verification invariants."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from api.app.extract.prompts import build_pass1_messages
from api.app.ingest.cropper import export_page_crops
from api.app.ingest.layout import DetectedRegion, LayoutClass
from api.app.ingest.normalize import NormalizedPage
from api.app.schemas import (
    BBox,
    BlockType,
    ConfidenceLevel,
    DiagramData,
    DiagramType,
    PageBlock,
    RegionCrop,
)
from api.app.verify.gate import verify_diagram_block


def test_tiny_inline_fragment_cannot_become_diagram_or_steal_caption(tmp_path: Path) -> None:
    img = np.full((1200, 1200, 3), 255, dtype=np.uint8)
    page = NormalizedPage(
        page_number=1,
        width_px=1200,
        height_px=1200,
        dpi=300,
        source_type="pdf",
        image_rgb=img,
    )
    regions = [
        DetectedRegion(
            layout_class=LayoutClass.figure,
            x1=400,
            y1=300,
            x2=547,
            y2=338,
            confidence=0.95,
            source="pymupdf",
        ),
        DetectedRegion(
            layout_class=LayoutClass.figure,
            x1=300,
            y1=450,
            x2=720,
            y2=760,
            confidence=0.95,
            source="pymupdf",
        ),
        DetectedRegion(
            layout_class=LayoutClass.figure_caption,
            x1=280,
            y1=348,
            x2=900,
            y2=390,
            confidence=0.95,
            text_hint="FIGURE 10.21 A simple loop with no junctions.",
            source="pymupdf",
        ),
    ]

    result = export_page_crops(page=page, regions=regions, session_dir=tmp_path, pad_px=20)
    diagrams = [c for c in result.crops if c.block_type == BlockType.diagram]
    assert len(diagrams) == 1
    assert diagrams[0].image_width >= 280
    assert diagrams[0].image_height >= 180
    assert diagrams[0].caption_text is not None
    assert "FIGURE 10.21" in diagrams[0].caption_text


def test_empty_diagram_and_tiny_crop_never_tier3_verified() -> None:
    msgs = build_pass1_messages(BlockType.diagram, caption_text="FIGURE 10.21 A simple loop")
    user_content = msgs[1]["content"]
    assert "NON-DIAGRAM / FRAGMENT BAILOUT" in user_content

    tiny_crop = RegionCrop(
        region_id="p003_r06",
        page_number=3,
        block_type=BlockType.diagram,
        bbox=BBox(x1=0, y1=0, x2=207, y2=98),
        image_path="tiny.png",
        image_width=207,
        image_height=98,
    )
    tiny_block = PageBlock(
        block_id="b_tiny",
        page_number=3,
        order_index=0,
        block_type=BlockType.diagram,
        source_crop=tiny_crop,
        diagram=DiagramData(
            diagram_type=DiagramType.circuit,
            labels=["U = qV"],
            summary_en="An inline equation fragment.",
            summary_hi="एक समीकरण अंश।",
        ),
    )
    res_tiny = verify_diagram_block(tiny_block)
    assert res_tiny.tier_passed < 3
    assert res_tiny.structural_valid is False
    assert res_tiny.confidence == ConfidenceLevel.low

    empty_block = PageBlock(
        block_id="b_empty",
        page_number=3,
        order_index=1,
        block_type=BlockType.diagram,
        source_crop=RegionCrop(
            region_id="p003_r02",
            page_number=3,
            block_type=BlockType.diagram,
            bbox=BBox(x1=0, y1=0, x2=420, y2=300),
            image_path="empty.png",
            image_width=420,
            image_height=300,
        ),
        diagram=DiagramData(
            diagram_type=DiagramType.other,
            summary_en="",
            summary_hi="",
        ),
    )
    res_empty = verify_diagram_block(empty_block)
    assert res_empty.tier_passed < 3
    assert res_empty.structural_valid is False
