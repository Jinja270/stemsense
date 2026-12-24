"""Tier 3 unified deterministic verification gate for PageBlock payloads."""

from __future__ import annotations

import re

from api.app.schemas import (
    BlockType,
    ConfidenceLevel,
    DiagramType,
    PageBlock,
    VerificationResult,
)
from api.app.verify.symbolic import verify_equation_symbolic
from api.app.verify.syntax import verify_latex_syntax

_CONFIDENCE_RANK = {
    ConfidenceLevel.low: 0,
    ConfidenceLevel.medium: 1,
    ConfidenceLevel.high: 2,
}


def _min_confidence(a: ConfidenceLevel, b: ConfidenceLevel) -> ConfidenceLevel:
    return a if _CONFIDENCE_RANK[a] <= _CONFIDENCE_RANK[b] else b


_ADVANCED_PHYSICS_MACROS_RE = re.compile(
    r"\\(?:hbar|langle|rangle|bra|ket|braket|psi|Psi|phi|Phi|nabla|partial|hat|vec|mathbf|mathcal|mathbb|dagger|otimes|oplus|propto|approx|equiv|sim)\b"
)


def verify_equation_block(block: PageBlock) -> VerificationResult:
    """Verify an equation PageBlock via Tier 1 syntax and Tier 2 domain-aware symbolic checks."""
    if block.equation is None:
        return VerificationResult(
            tier_passed=0,
            valid_syntax=False,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Equation block is missing 'equation' payload."],
            warnings_hi=["समीकरण ब्लॉक में 'equation' डेटा अनुपस्थित है।"],
        )

    syntax_res = verify_latex_syntax(block.equation.latex)
    if not syntax_res.valid:
        return VerificationResult(
            tier_passed=0,
            valid_syntax=False,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=list(syntax_res.errors_en),
            warnings_hi=list(syntax_res.errors_hi),
        )

    symbolic_res = verify_equation_symbolic(block.equation)
    if symbolic_res.valid_symbolic is False or not symbolic_res.structural_valid:
        # Do not falsely hard-flag syntactically valid university physics/Dirac LaTeX
        # solely because SymPy's LaTeX parser lacks macros like \hbar, \langle, \psi.
        is_sympy_parse_miss = bool(symbolic_res.warnings_en) and all(
            "failed symbolic ast parse" in w.lower() or "failed symbolic parse" in w.lower()
            for w in symbolic_res.warnings_en
        )
        if is_sympy_parse_miss and _ADVANCED_PHYSICS_MACROS_RE.search(block.equation.latex or ""):
            return VerificationResult(
                tier_passed=2,
                valid_syntax=True,
                valid_symbolic=None,
                structural_valid=True,
                confidence=ConfidenceLevel.medium,
                warnings_en=[],
                warnings_hi=[],
            )
        return VerificationResult(
            tier_passed=1,
            valid_syntax=True,
            valid_symbolic=symbolic_res.valid_symbolic,
            structural_valid=symbolic_res.structural_valid,
            confidence=symbolic_res.confidence,
            warnings_en=list(symbolic_res.warnings_en),
            warnings_hi=list(symbolic_res.warnings_hi),
        )

    tier = 3 if symbolic_res.confidence == ConfidenceLevel.high else 2
    return VerificationResult(
        tier_passed=tier,
        valid_syntax=True,
        valid_symbolic=symbolic_res.valid_symbolic,
        structural_valid=True,
        confidence=symbolic_res.confidence,
        warnings_en=list(symbolic_res.warnings_en),
        warnings_hi=list(symbolic_res.warnings_hi),
    )


def verify_diagram_block(block: PageBlock) -> VerificationResult:
    """Verify topological and structural integrity of a diagram, circuit, or plot PageBlock."""
    if block.diagram is None:
        return VerificationResult(
            tier_passed=0,
            valid_syntax=False,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Diagram block is missing 'diagram' payload."],
            warnings_hi=["आरेख ब्लॉक में 'diagram' डेटा अनुपस्थित है।"],
        )

    diagram = block.diagram
    warnings_en: list[str] = []
    warnings_hi: list[str] = []
    structural_valid = True
    confidence = ConfidenceLevel.high

    is_nontrivial = block.source_crop is None or (
        block.source_crop.image_width >= 40 and block.source_crop.image_height >= 40
    )
    if is_nontrivial and not (diagram.summary_en.strip() or diagram.summary_hi.strip()):
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        warnings_en.append("Non-trivial diagram is missing an accessible EN/HI summary.")
        warnings_hi.append("महत्वपूर्ण आरेख में अंग्रेज़ी/हिंदी सारांश अनुपस्थित है।")

    # Topological integrity for node/edge graphs and circuits.
    node_ids = {n.id.strip() for n in diagram.nodes if n.id and n.id.strip()}
    comp_ids = {c.id.strip() for c in diagram.components if c.id and c.id.strip()}
    valid_entity_ids = node_ids | comp_ids
    if len(node_ids) < len(diagram.nodes):
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        warnings_en.append("Diagram contains duplicate or empty node IDs.")
        warnings_hi.append("आरेख में डुप्लिकेट या खाली नोड आईडी हैं।")

    dangling_edges: list[str] = []
    for idx, edge in enumerate(diagram.edges):
        src = edge.source.strip()
        tgt = edge.target.strip()
        if src not in valid_entity_ids or tgt not in valid_entity_ids:
            dangling_edges.append(f"edge[{idx}]({src} -> {tgt})")
    if dangling_edges:
        structural_valid = False
        target_conf = (
            ConfidenceLevel.low
            if (not valid_entity_ids or len(dangling_edges) > 1)
            else ConfidenceLevel.medium
        )
        confidence = _min_confidence(confidence, target_conf)
        joined = ", ".join(dangling_edges)
        warnings_en.append(
            f"Diagram contains dangling edge(s) referencing undefined node IDs: {joined}."
        )
        warnings_hi.append(
            f"आरेख में अपरिभाषित नोड आईडी को संदर्भित करने वाले अधूरे किनारे हैं: {joined}।"
        )

    # Topological integrity for circuit component/connection graphs.
    valid_circuit_ids = valid_entity_ids
    dangling_conns: list[str] = []
    for idx, conn in enumerate(diagram.connections):
        src = conn.source.strip()
        tgt = conn.target.strip()
        if src not in valid_circuit_ids or tgt not in valid_circuit_ids:
            dangling_conns.append(f"connection[{idx}]({src} -> {tgt})")
    if dangling_conns:
        structural_valid = False
        target_conf = (
            ConfidenceLevel.low
            if (not valid_circuit_ids or len(dangling_conns) > 1)
            else ConfidenceLevel.medium
        )
        confidence = _min_confidence(confidence, target_conf)
        joined = ", ".join(dangling_conns)
        warnings_en.append(
            f"Circuit contains dangling connection(s) referencing undefined components: {joined}."
        )
        warnings_hi.append(
            f"परिपथ में अपरिभाषित घटकों को संदर्भित करने वाले अधूरे कनेक्शन हैं: {joined}।"
        )

    if diagram.diagram_type == DiagramType.circuit and not (
        diagram.components or diagram.nodes or diagram.labels
    ):
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        warnings_en.append("Circuit diagram has no extracted components or labels.")
        warnings_hi.append("परिपथ आरेख में कोई घटक या लेबल नहीं मिला।")

    # Plot completeness check (axes + curves).
    if diagram.diagram_type == DiagramType.plot:
        has_axes = len(diagram.axes) > 0
        has_curves = len(diagram.curves) > 0
        if not has_axes and not has_curves:
            structural_valid = False
            confidence = _min_confidence(confidence, ConfidenceLevel.low)
            warnings_en.append("Plot diagram is missing both axes and curve data.")
            warnings_hi.append("ग्राफ़ आरेख में अक्ष (axes) और वक्र (curves) दोनों अनुपस्थित हैं।")
        elif not has_axes:
            structural_valid = False
            confidence = _min_confidence(confidence, ConfidenceLevel.medium)
            warnings_en.append("Plot diagram is missing axis metadata.")
            warnings_hi.append("ग्राफ़ आरेख में अक्ष (axis) विवरण अनुपस्थित है।")
        elif not has_curves:
            structural_valid = False
            confidence = _min_confidence(confidence, ConfidenceLevel.medium)
            warnings_en.append("Plot diagram is missing curve/series data.")
            warnings_hi.append("ग्राफ़ आरेख में वक्र (curve) डेटा अनुपस्थित है।")

    if diagram.diagram_type in {DiagramType.flowchart, DiagramType.biology_diagram} and not (
        diagram.nodes or diagram.labels
    ):
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        warnings_en.append(
            f"{diagram.diagram_type.value} diagram has no extracted nodes or labels."
        )
        warnings_hi.append("आरेख में कोई नोड या लेबल नहीं निकाले गए हैं।")

    tier_passed = 3 if structural_valid and confidence == ConfidenceLevel.high else 1
    return VerificationResult(
        tier_passed=tier_passed,
        valid_syntax=True,
        valid_symbolic=None,
        structural_valid=structural_valid,
        confidence=confidence,
        warnings_en=warnings_en,
        warnings_hi=warnings_hi,
    )


def verify_table_block(block: PageBlock) -> VerificationResult:
    """Verify rectangular column consistency across table headers and rows."""
    if block.table is None:
        return VerificationResult(
            tier_passed=0,
            valid_syntax=False,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Table block is missing 'table' payload."],
            warnings_hi=["तालिका ब्लॉक में 'table' डेटा अनुपस्थित है।"],
        )

    table = block.table
    if not table.headers and not table.rows:
        return VerificationResult(
            tier_passed=1,
            valid_syntax=True,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Table contains neither headers nor data rows."],
            warnings_hi=["तालिका में न तो शीर्षक (headers) हैं और न ही पंक्तियाँ (rows)।"],
        )

    expected_cols = len(table.headers) if table.headers else len(table.rows[0])
    if expected_cols == 0:
        return VerificationResult(
            tier_passed=1,
            valid_syntax=True,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Table has zero columns."],
            warnings_hi=["तालिका में शून्य स्तंभ (columns) हैं।"],
        )

    ragged_rows: list[str] = []
    for idx, row in enumerate(table.rows):
        if len(row) != expected_cols:
            ragged_rows.append(f"row[{idx}] has {len(row)} cols (expected {expected_cols})")

    if ragged_rows:
        details = "; ".join(ragged_rows)
        return VerificationResult(
            tier_passed=1,
            valid_syntax=True,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=[f"Table has ragged/inconsistent column counts: {details}."],
            warnings_hi=[f"तालिका की पंक्तियों में स्तंभों की संख्या असंगत है: {details}।"],
        )

    return VerificationResult(
        tier_passed=3,
        valid_syntax=True,
        valid_symbolic=None,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def verify_text_block(block: PageBlock) -> VerificationResult:
    """Verify a text PageBlock contains non-empty bilingual or primary text."""
    has_text = bool((block.text_en and block.text_en.strip()) or (block.text_hi and block.text_hi.strip()))
    if not has_text:
        return VerificationResult(
            tier_passed=1,
            valid_syntax=True,
            valid_symbolic=None,
            structural_valid=False,
            confidence=ConfidenceLevel.medium,
            warnings_en=["Text block has empty EN and HI text."],
            warnings_hi=["पाठ ब्लॉक में अंग्रेज़ी और हिंदी दोनों पाठ खाली हैं।"],
        )

    return VerificationResult(
        tier_passed=3,
        valid_syntax=True,
        valid_symbolic=None,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def verify_block(block: PageBlock) -> PageBlock:
    """Run Tier 3 verification on a single PageBlock and attach its VerificationResult."""
    if block.block_type == BlockType.equation:
        result = verify_equation_block(block)
    elif block.block_type == BlockType.diagram:
        result = verify_diagram_block(block)
    elif block.block_type == BlockType.table:
        result = verify_table_block(block)
    else:
        result = verify_text_block(block)

    block.verification = result
    return block


def verify_page_blocks(blocks: list[PageBlock]) -> list[PageBlock]:
    """Verify all PageBlocks on a page deterministically and return them in order."""
    for block in blocks:
        verify_block(block)
    return blocks


verify_blocks = verify_page_blocks
