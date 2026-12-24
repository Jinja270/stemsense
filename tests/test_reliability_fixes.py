"""Focused unit tests for the OpenStax stress-test reliability fixes."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from api.app.extract.parser import _pass1_image_paths, sanitize_diagram_data
from api.app.schemas import (
    BBox,
    BlockType,
    DiagramData,
    DiagramEdge,
    DiagramNode,
    EquationData,
    PageBlock,
    RegionCrop,
)
from api.app.tutor.narrator import narrate_block_async
from api.app.verify.gate import verify_diagram_block, verify_equation_block


def test_sanitize_diagram_repairs_dangling_edges_and_empty_summary() -> None:
    raw = DiagramData(
        diagram_type="circuit",
        title="Kirchhoff Junction",
        nodes=[DiagramNode(id="junction", label="Junction")],
        edges=[
            DiagramEdge(source="junction", target="I1", label="out"),
            DiagramEdge(source="I2", target="junction", label="in"),
            DiagramEdge(source="", target="I1", label="bad"),
        ],
        summary_en="",
        summary_hi="",
    )
    cleaned = sanitize_diagram_data(raw, caption_text="Figure 10.17 Junction rule")

    node_ids = {n.id for n in cleaned.nodes}
    assert {"junction", "I1", "I2"}.issubset(node_ids)
    assert len(cleaned.edges) == 2
    assert "Figure 10.17" in cleaned.summary_en
    assert cleaned.summary_en.strip() != ""

    block = PageBlock(
        block_id="blk_p001_r01",
        page_number=1,
        order_index=0,
        block_type=BlockType.diagram,
        diagram=cleaned,
        source_crop=RegionCrop(
            region_id="p001_r01",
            page_number=1,
            order_index=0,
            block_type=BlockType.diagram,
            bbox=BBox(x1=0, y1=0, x2=200, y2=150),
            image_path="fake.png",
            image_width=200,
            image_height=150,
            caption_text="Figure 10.17 Junction rule",
        ),
    )
    ver = verify_diagram_block(block)
    assert ver.structural_valid is True
    assert not ver.warnings_en


def test_narrate_block_retries_on_empty_narration_then_recovers(tmp_path: Path) -> None:
    calls: list[dict] = []

    class _FakeCompletions:
        async def create(self, **kwargs):
            calls.append(kwargs)
            if len(calls) == 1:
                content = json.dumps({"narration": "", "key_concept": "test"})
            else:
                content = json.dumps(
                    {
                        "narration": "Current entering a junction equals current leaving it.",
                        "key_concept": "Charge conservation",
                    }
                )
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
            )

    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=_FakeCompletions()))
    block = {
        "block_id": "blk_diag_1",
        "block_type": "diagram",
        "diagram": {
            "title": "Junction Rule",
            "summary_en": "Two incoming currents split into two outgoing currents.",
        },
    }
    res = asyncio.run(
        narrate_block_async(
            block=block,
            lang="en",
            style="teach",
            cache_dir=tmp_path,
            groq_client=fake_client,
        )
    )
    assert len(calls) == 2
    assert res.fallback is False
    assert "junction" in res.narration.lower()


def test_narrate_block_empty_narration_falls_back_cleanly(tmp_path: Path) -> None:
    class _AlwaysEmptyCompletions:
        async def create(self, **kwargs):
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content=json.dumps({"narration": "   "}))
                    )
                ]
            )

    fake_client = SimpleNamespace(
        chat=SimpleNamespace(completions=_AlwaysEmptyCompletions())
    )
    block = {
        "block_id": "blk_diag_2",
        "block_type": "diagram",
        "diagram": {
            "title": "Phase Diagram",
            "summary_en": "Shows solid, liquid, and gas regions versus pressure and temperature.",
        },
    }
    res = asyncio.run(
        narrate_block_async(
            block=block,
            lang="en",
            style="teach",
            cache_dir=tmp_path,
            groq_client=fake_client,
        )
    )
    assert res.fallback is True
    assert "solid, liquid, and gas" in res.narration.lower()


def test_equation_pass1_skips_full_page_image() -> None:
    eq_crop = RegionCrop(
        region_id="p001_r04",
        page_number=1,
        order_index=3,
        block_type=BlockType.equation,
        bbox=BBox(x1=0, y1=0, x2=400, y2=120),
        image_path="eq_crop.png",
        image_width=400,
        image_height=120,
    )
    diag_crop = eq_crop.model_copy(update={"block_type": BlockType.diagram, "image_path": "diag_crop.png"})
    assert _pass1_image_paths("full_page.png", eq_crop, page_is_large=True) == ["eq_crop.png"]
    assert _pass1_image_paths("full_page.png", eq_crop, page_is_large=False) == ["full_page.png", "eq_crop.png"]
    assert _pass1_image_paths("full_page.png", diag_crop, page_is_large=True) == ["full_page.png", "diag_crop.png"]


def test_quantum_physics_latex_tier2_verified() -> None:
    for latex in (
        r"-\frac{\hbar^2}{2m}\frac{d^2\psi(x)}{dx^2} = E\psi(x)",
        r"\langle p \rangle = -i\hbar \int_0^L \psi^*(x)\frac{d\psi(x)}{dx}\,dx",
    ):
        block = PageBlock(
            block_id="blk_eq_qm",
            page_number=1,
            order_index=0,
            block_type=BlockType.equation,
            equation=EquationData(
                latex=latex,
                domain="algebraic_calculus",
                spoken_en="Quantum equation",
                spoken_hi="क्वांटम समीकरण",
            ),
        )
        ver = verify_equation_block(block)
        assert ver.valid_syntax is True
        assert ver.structural_valid is True
        assert ver.tier_passed >= 2
        assert ver.warnings_en == []
