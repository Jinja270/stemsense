"""Regression tests for diagram grounding consistency and Tier-3 verification gate."""

from __future__ import annotations

from api.app.schemas import (
    BlockType,
    ConfidenceLevel,
    DiagramData,
    DiagramEdge,
    DiagramNode,
    DiagramType,
    PageBlock,
)
from api.app.verify.gate import check_narration_diagram_consistency, verify_diagram_block


def test_caption_only_diagram_never_gets_tier3_high_confidence() -> None:
    block = PageBlock(
        block_id="p001_r01",
        page_number=1,
        order_index=0,
        block_type=BlockType.diagram,
        diagram=DiagramData(
            diagram_type=DiagramType.other,
            title="FIGURE 10.20",
            summary_en="Charge must be conserved at a junction.",
            nodes=[],
            components=[],
            edges=[],
            connections=[],
            labels=[],
        ),
    )
    res = verify_diagram_block(block)
    assert res.tier_passed < 3
    assert res.confidence != ConfidenceLevel.high
    assert res.structural_valid is False
    assert any("no extracted structured entities" in w.lower() for w in res.warnings_en)


def test_narration_consistency_flags_hallucinated_three_spoke_junction() -> None:
    diag = {
        "diagram_type": "circuit",
        "title": "Figure 10.20",
        "nodes": [
            {"id": "j", "label": "Junction"},
            {"id": "i1", "label": "I1"},
            {"id": "i2", "label": "I2"},
            {"id": "i3", "label": "I3"},
            {"id": "i4", "label": "I4"},
            {"id": "i5", "label": "I5"},
            {"id": "i6", "label": "I6"},
        ],
        "labels": ["I1", "I2", "I3", "I4", "I5", "I6", "I1 + I2 + I4 + I5 = I3 + I6"],
    }
    hallucinated = (
        "Picture a point like three garden hoses where I1 enters and I2 and I3 exit."
    )
    ok, missing, warning = check_narration_diagram_consistency(diag, hallucinated)
    assert ok is False
    assert "I4" in missing and "I5" in missing and "I6" in missing
    assert "low label recall" in warning.lower()

    grounded = (
        "At the central Junction, four currents enter: I1, I2, I4, and I5. "
        "Two currents exit: I3 and I6. Thus I1 + I2 + I4 + I5 = I3 + I6."
    )
    ok2, missing2, _ = check_narration_diagram_consistency(diag, grounded)
    assert ok2 is True
    assert missing2 == []


def test_junction_equation_vs_edges_flags_flipped_arrows() -> None:
    nodes = [
        DiagramNode(id="j", label="Junction"),
        DiagramNode(id="n1", label="I1"),
        DiagramNode(id="n2", label="I2"),
        DiagramNode(id="n3", label="I3"),
        DiagramNode(id="n4", label="I4"),
        DiagramNode(id="n5", label="I5"),
        DiagramNode(id="n6", label="I6"),
    ]
    labels = ["I1", "I2", "I3", "I4", "I5", "I6", "I1 + I2 + I4 + I5 = I3 + I6"]

    # Flipped: I3 entering, I4 & I5 exiting (3 in / 3 out contradicts 4 in / 2 out)
    flipped_block = PageBlock(
        block_id="p002_r01",
        page_number=2,
        order_index=0,
        block_type=BlockType.diagram,
        diagram=DiagramData(
            diagram_type=DiagramType.circuit,
            title="Figure 10.20",
            summary_en="Six wires meet at a central junction.",
            nodes=nodes,
            edges=[
                DiagramEdge(source="n1", target="j", label="I1", directed=True),
                DiagramEdge(source="n2", target="j", label="I2", directed=True),
                DiagramEdge(source="n3", target="j", label="I3", directed=True),
                DiagramEdge(source="j", target="n4", label="I4", directed=True),
                DiagramEdge(source="j", target="n5", label="I5", directed=True),
                DiagramEdge(source="j", target="n6", label="I6", directed=True),
            ],
            labels=labels,
        ),
    )
    bad = verify_diagram_block(flipped_block)
    assert bad.tier_passed < 3
    assert bad.confidence != ConfidenceLevel.high
    assert any("contradict printed equation" in w.lower() for w in bad.warnings_en)

    # Correct: I1, I2, I4, I5 entering; I3, I6 exiting
    correct_block = flipped_block.model_copy(
        update={
            "diagram": flipped_block.diagram.model_copy(  # type: ignore[union-attr]
                update={
                    "edges": [
                        DiagramEdge(source="n1", target="j", label="I1", directed=True),
                        DiagramEdge(source="n2", target="j", label="I2", directed=True),
                        DiagramEdge(source="n4", target="j", label="I4", directed=True),
                        DiagramEdge(source="n5", target="j", label="I5", directed=True),
                        DiagramEdge(source="j", target="n3", label="I3", directed=True),
                        DiagramEdge(source="j", target="n6", label="I6", directed=True),
                    ]
                }
            )
        }
    )
    good = verify_diagram_block(correct_block)
    assert good.tier_passed == 3
    assert good.confidence == ConfidenceLevel.high


def test_consistency_gate_catches_invented_signs_and_wrong_branch_counts() -> None:
    from api.app.verify.gate import verify_diagram_narration_consistency

    diag = {
        "diagram_type": "circuit",
        "title": "Figure 10.20",
        "nodes": [{"id": f"n{i}", "label": f"I{i}"} for i in range(1, 7)],
        "edges": [
            {"source": f"n{i}", "target": "j", "label": f"I{i}", "directed": True}
            for i in range(1, 7)
        ],
        "labels": ["I1", "I2", "I3", "I4", "I5", "I6"],
        "summary_en": "Six current arrows meet at a central junction.",
    }
    bad = verify_diagram_narration_consistency(
        diag,
        "Picture three garden hoses meeting at a plus sign where I1, I2, I3, I4, I5, and I6 meet.",
    )
    assert bad["ok"] is False
    assert len(bad["invented_claims"]) == 2
    assert any("+/- sign" in c.lower() for c in bad["invented_claims"])
    assert any("three garden hoses" in c.lower() for c in bad["invented_claims"])


def test_extract_figure_text_anchors_from_vector_pdf() -> None:
    import pymupdf
    from api.app.ingest.cropper import extract_figure_text_anchors

    doc = pymupdf.open()
    pg = doc.new_page(width=400, height=300)
    pg.insert_text((60, 80), "I1")
    pg.insert_text((260, 80), "I2")
    pg.insert_text((260, 80), "I2")  # duplicate should be deduplicated
    pg.insert_text((180, 220), "Junction")
    anchors = extract_figure_text_anchors(pg, clip_rect_pt=(40, 40, 320, 260))
    doc.close()

    labels = [a["label"] for a in anchors]
    assert labels == ["I1", "I2", "Junction"]
    for a in anchors:
        assert 0.0 <= float(a["x"]) <= 1.0  # type: ignore[arg-type]
        assert 0.0 <= float(a["y"]) <= 1.0  # type: ignore[arg-type]
