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

    crop = block.source_crop
    is_tiny_crop = crop is not None and (
        (crop.image_width < 280 and crop.image_height < 180)
        or crop.image_height < 110
        or crop.image_width < 110
    )
    if is_tiny_crop:
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.low)
        warnings_en.append(
            f"Diagram crop is too small/degenerate ({crop.image_width}x{crop.image_height}px) "
            "to be a verified diagram; likely an inline equation or text fragment."
        )
        warnings_hi.append(
            f"आरेख क्रॉप बहुत छोटा ({crop.image_width}x{crop.image_height}px) है; "
            "यह संभवतः एक समीकरण या पाठ अंश है।"
        )

    is_nontrivial = True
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

    # Never award Tier-3 high confidence to a caption-only diagram with zero extracted entities.
    if is_nontrivial and not (
        diagram.nodes
        or diagram.components
        or diagram.labels
        or diagram.axes
        or diagram.curves
    ):
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        msg_en = "Diagram has no extracted structured entities (nodes, components, labels, axes, or curves); visual description may be incomplete."
        if msg_en not in warnings_en:
            warnings_en.append(msg_en)
            warnings_hi.append("आरेख में कोई संरचित तत्व (नोड, घटक, लेबल, अक्ष या वक्र) नहीं निकले; विवरण अधूरा हो सकता है।")

    # Cross-check directed junction edges against any printed conservation equation (e.g. I1 + I2 + I4 + I5 = I3 + I6).
    eq_warning_en, eq_warning_hi = _check_junction_equation_vs_edges(diagram)
    if eq_warning_en:
        structural_valid = False
        confidence = _min_confidence(confidence, ConfidenceLevel.medium)
        warnings_en.append(eq_warning_en)
        warnings_hi.append(eq_warning_hi)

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


def _check_junction_equation_vs_edges(diagram: Any) -> tuple[str, str]:
    """Check if directed edges around a junction agree with a printed conservation equation."""
    import re as _re

    sub_map = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")

    def _norm(s: str) -> str:
        return _re.sub(r"[^a-z0-9]", "", s.translate(sub_map).lower())

    # Find an equation label like "I1 + I2 + I4 + I5 = I3 + I6"
    eq_label = ""
    for lbl in diagram.labels or []:
        s = str(lbl).strip()
        if "=" in s and "+" in s:
            lhs, rhs = s.split("=", 1)
            lhs_terms = [_norm(t) for t in lhs.split("+") if _norm(t)]
            rhs_terms = [_norm(t) for t in rhs.split("+") if _norm(t)]
            if len(lhs_terms) >= 1 and len(rhs_terms) >= 1 and len(lhs_terms) + len(rhs_terms) >= 3:
                eq_label = s
                break
    if not eq_label or not (diagram.edges or []):
        return "", ""

    lhs, rhs = eq_label.split("=", 1)
    lhs_set = {_norm(t) for t in lhs.split("+") if _norm(t)}
    rhs_set = {_norm(t) for t in rhs.split("+") if _norm(t)}
    eq_terms = lhs_set | rhs_set

    # Map node IDs to normalized labels and find the central hub (most incident directed edges).
    id_to_lbl = {n.id.strip(): _norm(n.label) for n in (diagram.nodes or []) if n.id and n.label}
    degree: dict[str, int] = {}
    for e in diagram.edges:
        if not e.directed:
            continue
        degree[e.source.strip()] = degree.get(e.source.strip(), 0) + 1
        degree[e.target.strip()] = degree.get(e.target.strip(), 0) + 1
    if not degree:
        return "", ""
    hub_id = max(degree, key=lambda k: degree[k])
    if degree[hub_id] < 3:
        return "", ""

    entering: set[str] = set()
    exiting: set[str] = set()
    for e in diagram.edges:
        if not e.directed:
            continue
        src = e.source.strip()
        tgt = e.target.strip()
        edge_lbl = _norm(e.label or "")
        if tgt == hub_id:
            term = edge_lbl or id_to_lbl.get(src, "")
            if term in eq_terms:
                entering.add(term)
        elif src == hub_id:
            term = edge_lbl or id_to_lbl.get(tgt, "")
            if term in eq_terms:
                exiting.add(term)

    if len(entering | exiting) < 3:
        return "", ""

    matches_direct = entering.issubset(lhs_set) and exiting.issubset(rhs_set)
    matches_swapped = entering.issubset(rhs_set) and exiting.issubset(lhs_set)
    if matches_direct or matches_swapped:
        return "", ""

    return (
        f"Extracted arrow directions contradict printed equation '{eq_label}' "
        f"(got entering={sorted(entering)}, exiting={sorted(exiting)}).",
        f"आरेख के तीरों की दिशाएँ मुद्रित समीकरण '{eq_label}' से मेल नहीं खातीं।",
    )


def verify_diagram_narration_consistency(
    diagram: dict[str, Any] | None,
    narration_text: str,
    tour_steps: list[dict[str, Any]] | None = None,
    pdf_anchors: list[dict[str, Any]] | str | None = None,
) -> dict[str, Any]:
    """Audit generated diagram narration + Guided Tour against extracted diagram_data & PDF spans.

    Checks:
      1. Label recall >= 70% when >= 3 distinct labeled entities exist.
      2. Invented +/- signs not supported by diagram_data or pdf_anchors.
      3. Contradictory branch/spoke counts (e.g. 'three garden hoses' on a 6-edge junction).
    """
    import re as _re

    if not isinstance(diagram, dict) or not narration_text.strip():
        return {"ok": True, "recall": 1.0, "missing_labels": [], "invented_claims": [], "warnings_en": []}

    sub_map = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")

    def _norm(s: str) -> str:
        return _re.sub(r"[^a-z0-9]+", "", s.translate(sub_map).lower())

    combined_parts = [narration_text]
    for step in tour_steps or []:
        if isinstance(step, dict):
            combined_parts.append(str(step.get("title") or ""))
            combined_parts.append(str(step.get("narration") or ""))
    combined_text = " ".join(combined_parts)
    combined_norm = _norm(combined_text)
    combined_low = combined_text.lower()

    # Collect concise entity labels from diagram_data + optional PDF anchors
    raw_candidates: list[str] = []
    for n in diagram.get("nodes") or []:
        if isinstance(n, dict) and n.get("label"):
            raw_candidates.append(str(n["label"]).strip())
    for c in diagram.get("components") or []:
        if isinstance(c, dict) and c.get("label"):
            raw_candidates.append(str(c["label"]).strip())
    for lbl in diagram.get("labels") or []:
        s = str(lbl).strip()
        if s and "=" not in s and len(s) <= 12:
            raw_candidates.append(s)
    if isinstance(pdf_anchors, list):
        for a in pdf_anchors:
            if isinstance(a, dict) and a.get("label"):
                s = str(a["label"]).strip()
                if s and "=" not in s and len(s) <= 12:
                    raw_candidates.append(s)

    seen: set[str] = set()
    entity_labels: list[str] = []
    for cand in raw_candidates:
        norm = _norm(cand)
        if not norm or norm in seen or len(cand) > 16:
            continue
        seen.add(norm)
        entity_labels.append(cand)

    warnings_en: list[str] = []
    invented_claims: list[str] = []
    missing: list[str] = []
    recall = 1.0

    # 1. Label recall check (>= 70% required when >= 3 distinct entity labels exist)
    if len(entity_labels) >= 3:
        missing = [lbl for lbl in entity_labels if _norm(lbl) not in combined_norm]
        found = len(entity_labels) - len(missing)
        recall = round(found / float(len(entity_labels)), 3)
        if recall < 0.70:
            warnings_en.append(
                f"Low label recall ({found}/{len(entity_labels)} = {recall:.0%}): missing {', '.join(missing)}"
            )

    # 2. Invented +/- terminal/sign check
    source_blob = " ".join(
        [
            str(diagram.get("summary_en") or ""),
            " ".join(str(x) for x in (diagram.get("labels") or [])),
            " ".join(str(c.get("type") or "") for c in (diagram.get("components") or []) if isinstance(c, dict)),
            str(pdf_anchors or ""),
        ]
    ).lower()
    has_sign_evidence = any(
        tok in source_blob for tok in ("+", "-", "plus", "minus", "positive", "negative", "terminal", "battery")
    )
    if not has_sign_evidence and _re.search(
        r"\b(plus sign|minus sign|positive terminal|negative terminal|positive charge|negative charge)\b",
        combined_low,
    ):
        msg = "Narration claims explicit +/- sign or terminal not present in diagram data."
        invented_claims.append(msg)
        warnings_en.append(msg)

    # 3. Branch / spoke count contradiction check
    word_to_num = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8}
    actual_edges = len(diagram.get("edges") or [])
    if actual_edges >= 4:
        for m in _re.finditer(
            r"\b(two|three|four|five|six|seven|eight|[2-8])\s+(spokes?|branches?|garden hoses?|wires? entering)\b",
            combined_low,
        ):
            raw_n = m.group(1)
            claimed = int(raw_n) if raw_n.isdigit() else word_to_num.get(raw_n, 0)
            if claimed > 0 and abs(claimed - actual_edges) >= 2:
                msg = f"Narration states '{m.group(0)}' contradicting {actual_edges} extracted edges."
                invented_claims.append(msg)
                warnings_en.append(msg)
                break

    return {
        "ok": len(warnings_en) == 0,
        "recall": recall,
        "missing_labels": missing,
        "invented_claims": invented_claims,
        "warnings_en": warnings_en,
    }


def check_narration_diagram_consistency(
    diagram: dict[str, Any] | None,
    narration_text: str,
) -> tuple[bool, list[str], str]:
    """Check whether generated narration preserves extracted labeled entities (e.g., I1..I6)."""
    audit = verify_diagram_narration_consistency(diagram, narration_text)
    return bool(audit["ok"]), list(audit["missing_labels"]), "; ".join(audit["warnings_en"])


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
