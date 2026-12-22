"""Tests for the 3-tier deterministic verification gate (syntax, symbolic, and structural)."""

from __future__ import annotations

from api.app.schemas import (
    BBox,
    BlockType,
    CircuitComponent,
    CircuitConnection,
    ConfidenceLevel,
    DiagramData,
    DiagramEdge,
    DiagramNode,
    DiagramType,
    EquationData,
    EquationDomain,
    EquationStep,
    PageBlock,
    PlotAxis,
    PlotCurve,
    RegionCrop,
    TableData,
)
from api.app.verify.gate import verify_block, verify_page_blocks
from api.app.verify.symbolic import infer_equation_domain
from api.app.verify.syntax import normalize_latex, verify_latex_syntax


def _make_eq_block(
    latex: str,
    domain: EquationDomain = EquationDomain.algebraic_calculus,
    steps: list[EquationStep] | None = None,
    block_id: str = "eq_1",
) -> PageBlock:
    step_list = steps or []
    return PageBlock(
        block_id=block_id,
        page_number=1,
        order_index=0,
        block_type=BlockType.equation,
        equation=EquationData(
            latex=latex,
            domain=domain,
            spoken_en="equation",
            spoken_hi="समीकरण",
            steps=step_list,
            is_multi_step=bool(step_list),
        ),
    )


def _make_crop(block_type: BlockType = BlockType.diagram, width: int = 300, height: int = 200) -> RegionCrop:
    return RegionCrop(
        region_id="p1_r1",
        page_number=1,
        block_type=block_type,
        bbox=BBox(x1=0, y1=0, x2=width, y2=height),
        image_path="page_001_r01.png",
        image_width=width,
        image_height=height,
    )


def test_syntax_normalization_and_valid_wrappers() -> None:
    assert normalize_latex(r"$$ \displaystyle \frac{1}{2} m v^2 $$") == r"\frac{1}{2} m v^2"
    assert normalize_latex(r"\( x^2 + 1 \)") == r"x^2 + 1"

    for expr in [
        r"$$ \displaystyle \frac{1}{2} m v^2 $$",
        r"\( 9.8\,\text{m/s}^2 \)",
        r"\[ \int_0^1 x^2\,dx = \frac{1}{3} \]",
    ]:
        res = verify_latex_syntax(expr)
        assert res.valid is True, f"Expected valid syntax for {expr}, got {res.errors_en}"
        assert res.mathml is not None and "<math" in res.mathml


def test_malformed_latex_caught_and_flagged_low() -> None:
    malformed_samples = [
        r"\frac{1}{2",
        r"\left( x + 1",
        r"\frac{}{2}",
        r"\frac{1}",
        r"\sqrt{}",
        r"x^{}",
        "",
    ]
    for bad in malformed_samples:
        blk = verify_block(_make_eq_block(bad, domain=EquationDomain.algebraic_calculus))
        assert blk.verification is not None
        assert blk.verification.valid_syntax is False, f"Failed to reject {bad!r}"
        assert blk.verification.confidence == ConfidenceLevel.low
        assert blk.verification.tier_passed == 0
        assert len(blk.verification.warnings_en) > 0
        assert len(blk.verification.warnings_hi) > 0


def test_valid_algebra_and_calculus_expressions() -> None:
    valid_exprs = [
        r"x^2 + 2x + 1 = 0",
        r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}",
        r"\int_0^1 x^2\,dx = \frac{1}{3}",
        r"\sum_{i=1}^{n} i = \frac{n(n+1)}{2}",
        r"\lim_{x \to 0} \frac{\sin x}{x} = 1",
    ]
    for latex in valid_exprs:
        blk = verify_block(_make_eq_block(latex, domain=EquationDomain.algebraic_calculus))
        assert blk.verification is not None
        assert blk.verification.valid_syntax is True
        assert blk.verification.valid_symbolic is True
        assert blk.verification.structural_valid is True
        assert blk.verification.confidence == ConfidenceLevel.high
        assert blk.verification.tier_passed == 3
        assert blk.verification.warnings_en == []


def test_valid_quadratic_and_calculus_step_derivation() -> None:
    quadratic_steps = [
        EquationStep(latex=r"x^2 - 5x + 6 = 0", explanation_en="Quadratic", explanation_hi="द्विघात समीकरण"),
        EquationStep(latex=r"(x - 2)(x - 3) = 0", explanation_en="Factorize", explanation_hi="गुणनखंड करें"),
    ]
    blk_factor = verify_block(
        _make_eq_block(
            r"x^2 - 5x + 6 = 0",
            domain=EquationDomain.derivation_steps,
            steps=quadratic_steps,
        )
    )
    assert blk_factor.verification is not None
    assert blk_factor.verification.valid_syntax is True
    assert blk_factor.verification.valid_symbolic is True
    assert blk_factor.verification.confidence == ConfidenceLevel.high

    linear_steps = [
        EquationStep(latex=r"2x + 4 = 10", explanation_en="Start", explanation_hi="प्रारंभ"),
        EquationStep(latex=r"2x = 6", explanation_en="Subtract 4", explanation_hi="4 घटाएं"),
        EquationStep(latex=r"x = 3", explanation_en="Divide by 2", explanation_hi="2 से भाग दें"),
    ]
    blk_quad = verify_block(
        _make_eq_block(
            r"2x + 4 = 10 \implies x = 3",
            domain=EquationDomain.derivation_steps,
            steps=linear_steps,
        )
    )
    assert blk_quad.verification is not None
    assert blk_quad.verification.valid_syntax is True
    assert blk_quad.verification.valid_symbolic is True
    assert blk_quad.verification.confidence == ConfidenceLevel.high
    assert blk_quad.verification.tier_passed == 3

    calculus_steps = [
        EquationStep(latex=r"\frac{d}{dx}(x^3 + 2x)"),
        EquationStep(latex=r"= 3x^2 + 2"),
    ]
    blk_calc = verify_block(
        _make_eq_block(
            r"\frac{d}{dx}(x^3 + 2x) = 3x^2 + 2",
            domain=EquationDomain.derivation_steps,
            steps=calculus_steps,
        )
    )
    assert blk_calc.verification is not None
    assert blk_calc.verification.valid_symbolic is True
    assert blk_calc.verification.confidence == ConfidenceLevel.high


def test_broken_derivation_step_caught_and_flagged_low() -> None:
    broken_steps = [
        EquationStep(latex=r"(x + 2)^2"),
        EquationStep(latex=r"x^2 + 4x + 4"),
        EquationStep(latex=r"x^2 + 2x + 4"),  # Broken step: dropped factor of 2 in middle term
    ]
    blk = verify_block(
        _make_eq_block(
            r"(x + 2)^2 = x^2 + 2x + 4",
            domain=EquationDomain.derivation_steps,
            steps=broken_steps,
        )
    )
    assert blk.verification is not None
    assert blk.verification.valid_syntax is True
    assert blk.verification.valid_symbolic is False
    assert blk.verification.confidence == ConfidenceLevel.low
    assert blk.verification.tier_passed == 1
    assert any("step 2" in w.lower() and "step 3" in w.lower() for w in blk.verification.warnings_en)
    assert len(blk.verification.warnings_hi) > 0

    broken_eq_steps = [
        EquationStep(latex=r"2x + 4 = 10"),
        EquationStep(latex=r"2x = 14"),  # Added 4 instead of subtracting 4
        EquationStep(latex=r"x = 7"),
    ]
    blk2 = verify_block(
        _make_eq_block(
            r"2x + 4 = 10",
            domain=EquationDomain.derivation_steps,
            steps=broken_eq_steps,
        )
    )
    assert blk2.verification is not None
    assert blk2.verification.valid_symbolic is False
    assert blk2.verification.confidence == ConfidenceLevel.low
    assert any("index 0" in w.lower() and "index 1" in w.lower() for w in blk2.verification.warnings_en)


def test_chemical_equations_not_falsely_flagged() -> None:
    chem_cases = [
        (r"2H_2(g) + O_2(g) \rightarrow 2H_2O(l)", EquationDomain.chemical_equation),
        (r"\text{CH}_4(g) + 2\text{O}_2(g) \xrightarrow{\Delta} \text{CO}_2(g) + 2\text{H}_2\text{O}(l)", EquationDomain.chemical_equation),
        (r"N_2(g) + 3H_2(g) \rightleftharpoons 2NH_3(g)", EquationDomain.other),
        (r"Zn(s) + H_2SO_4(aq) \rightarrow ZnSO_4(aq) + H_2(g)", EquationDomain.other),
    ]
    for latex, domain in chem_cases:
        assert infer_equation_domain(latex, domain) == EquationDomain.chemical_equation
        blk = verify_block(_make_eq_block(latex, domain=domain))
        assert blk.verification is not None
        assert blk.verification.valid_syntax is True
        assert blk.verification.valid_symbolic is None
        assert blk.verification.structural_valid is True
        assert blk.verification.confidence == ConfidenceLevel.high
        assert blk.verification.warnings_en == []

    # Invalid chemical equation missing RHS product side must still be flagged.
    bad_chem = verify_block(
        _make_eq_block(r"2H_2(g) + O_2(g) \rightarrow", domain=EquationDomain.chemical_equation)
    )
    assert bad_chem.verification is not None
    assert bad_chem.verification.confidence == ConfidenceLevel.low
    assert bad_chem.verification.structural_valid is False


def test_physics_units_not_falsely_flagged() -> None:
    unit_cases = [
        (r"9.8\,\text{m/s}^2", EquationDomain.physics_units),
        (r"\text{kg}\cdot\text{m}^2\text{s}^{-2}", EquationDomain.physics_units),
        (r"[M^1 L^2 T^{-2}]", EquationDomain.other),
        (r"1\,\text{kWh} = 3.6 \times 10^6\,\text{J}", EquationDomain.other),
        (r"10^5\,\Omega", EquationDomain.other),
    ]
    for latex, domain in unit_cases:
        assert infer_equation_domain(latex, domain) == EquationDomain.physics_units
        blk = verify_block(_make_eq_block(latex, domain=domain))
        assert blk.verification is not None
        assert blk.verification.valid_syntax is True
        assert blk.verification.valid_symbolic is None
        assert blk.verification.structural_valid is True
        assert blk.verification.confidence == ConfidenceLevel.high
        assert blk.verification.warnings_en == []


def test_diagram_topological_and_plot_checks() -> None:
    valid_diagram = PageBlock(
        block_id="d_ok",
        page_number=1,
        order_index=0,
        block_type=BlockType.diagram,
        source_crop=_make_crop(BlockType.diagram),
        diagram=DiagramData(
            diagram_type=DiagramType.flowchart,
            nodes=[DiagramNode(id="n1", label="Input"), DiagramNode(id="n2", label="Output")],
            edges=[DiagramEdge(source="n1", target="n2", label="process")],
            summary_en="Input flows to output.",
            summary_hi="इनपुट आउटपुट की ओर जाता है।",
        ),
    )
    res_ok = verify_block(valid_diagram)
    assert res_ok.verification is not None
    assert res_ok.verification.structural_valid is True
    assert res_ok.verification.confidence == ConfidenceLevel.high

    dangling_diagram = PageBlock(
        block_id="d_bad",
        page_number=1,
        order_index=1,
        block_type=BlockType.diagram,
        source_crop=_make_crop(BlockType.diagram),
        diagram=DiagramData(
            diagram_type=DiagramType.flowchart,
            nodes=[DiagramNode(id="n1", label="Start")],
            edges=[DiagramEdge(source="n1", target="n99", label="broken")],
            summary_en="Broken edge.",
            summary_hi="टूटा हुआ किनारा।",
        ),
    )
    res_bad = verify_block(dangling_diagram)
    assert res_bad.verification is not None
    assert res_bad.verification.structural_valid is False
    assert res_bad.verification.confidence in {ConfidenceLevel.medium, ConfidenceLevel.low}
    assert any("n99" in w for w in res_bad.verification.warnings_en)

    # Circuit dangling connection check.
    dangling_circuit = PageBlock(
        block_id="c_bad",
        page_number=1,
        order_index=2,
        block_type=BlockType.diagram,
        source_crop=_make_crop(BlockType.diagram),
        diagram=DiagramData(
            diagram_type=DiagramType.circuit,
            components=[CircuitComponent(id="R1", type="resistor", value="10 ohm")],
            connections=[CircuitConnection(source="R1", target="V_missing")],
            summary_en="Incomplete circuit.",
            summary_hi="अधूरा परिपथ।",
        ),
    )
    res_circuit = verify_block(dangling_circuit)
    assert res_circuit.verification is not None
    assert res_circuit.verification.structural_valid is False
    assert res_circuit.verification.confidence in {ConfidenceLevel.medium, ConfidenceLevel.low}

    # Plot missing curves check.
    incomplete_plot = PageBlock(
        block_id="p_bad",
        page_number=1,
        order_index=3,
        block_type=BlockType.diagram,
        source_crop=_make_crop(BlockType.diagram),
        diagram=DiagramData(
            diagram_type=DiagramType.plot,
            axes=[PlotAxis(name="x", label="Time", unit="s")],
            curves=[],
            summary_en="Plot with axis only.",
            summary_hi="केवल अक्ष वाला ग्राफ़।",
        ),
    )
    res_plot = verify_block(incomplete_plot)
    assert res_plot.verification is not None
    assert res_plot.verification.structural_valid is False
    assert res_plot.verification.confidence == ConfidenceLevel.medium

    # Circuit whose edges bridge component IDs and junction node IDs must verify cleanly.
    circuit_mixed_edges = PageBlock(
        block_id="c_mixed",
        page_number=1,
        order_index=4,
        block_type=BlockType.diagram,
        source_crop=_make_crop(BlockType.diagram),
        diagram=DiagramData(
            diagram_type=DiagramType.circuit,
            nodes=[DiagramNode(id="n1", label="X"), DiagramNode(id="n2", label="Y")],
            components=[
                CircuitComponent(id="c1", type="battery", label="4 cells"),
                CircuitComponent(id="c2", type="resistor", label="R"),
            ],
            edges=[
                DiagramEdge(source="c1", target="n1"),
                DiagramEdge(source="n1", target="c2"),
                DiagramEdge(source="c2", target="n2"),
            ],
            summary_en="Circuit with battery and resistor across X-Y.",
            summary_hi="X-Y के बीच बैटरी और प्रतिरोधक वाला परिपथ।",
        ),
    )
    res_mixed = verify_block(circuit_mixed_edges)
    assert res_mixed.verification is not None
    assert res_mixed.verification.structural_valid is True
    assert res_mixed.verification.confidence == ConfidenceLevel.high
    assert res_mixed.verification.warnings_en == []


def test_table_rectangular_and_ragged_rows_and_batch_gate() -> None:
    good_table = PageBlock(
        block_id="t_ok",
        page_number=1,
        order_index=0,
        block_type=BlockType.table,
        table=TableData(
            headers=["Element", "Symbol", "Atomic No"],
            rows=[["Hydrogen", "H", "1"], ["Oxygen", "O", "8"]],
        ),
    )
    ragged_table = PageBlock(
        block_id="t_bad",
        page_number=1,
        order_index=1,
        block_type=BlockType.table,
        table=TableData(
            headers=["Element", "Symbol", "Atomic No"],
            rows=[["Hydrogen", "H", "1"], ["Carbon", "C"]],  # Missing 3rd column
        ),
    )
    valid_text = PageBlock(
        block_id="txt_ok",
        page_number=1,
        order_index=2,
        block_type=BlockType.text,
        text_en="Ohm's law states V = I R.",
        text_hi="ओम का नियम V = I R बताता है।",
    )

    verified = verify_page_blocks([good_table, ragged_table, valid_text])
    assert len(verified) == 3
    assert verified[0].verification is not None
    assert verified[0].verification.structural_valid is True
    assert verified[0].verification.confidence == ConfidenceLevel.high

    assert verified[1].verification is not None
    assert verified[1].verification.structural_valid is False
    assert verified[1].verification.confidence == ConfidenceLevel.low
    assert any("row[1]" in w for w in verified[1].verification.warnings_en)

    assert verified[2].verification is not None
    assert verified[2].verification.structural_valid is True
    assert verified[2].verification.confidence == ConfidenceLevel.high
