"""Tier 2 domain-aware symbolic and structural verification for STEM equations."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import sympy as sp

from api.app.schemas import ConfidenceLevel, EquationData, EquationDomain
from api.app.verify.syntax import normalize_latex, verify_latex_syntax

_CHEM_ARROW_COMMANDS = (
    r"\rightleftharpoons",
    r"\leftrightharpoons",
    r"\xrightarrow",
    r"\xleftarrow",
    r"\rightarrow",
    r"\leftrightarrow",
    r"\to",
)
_CHEM_TEXT_ARROWS = ("<=>", "<->", "->", "⇌", "→", "⇄")
_CHEM_STATE_TAG_RE = re.compile(r"\((?:aq|s|l|g)\)")
_CHEM_FORMULA_RE = re.compile(
    r"(?:\\ce\s*\{|(?:[A-Z][a-z]?(?:_\{\d+\}|_\d+)?){2,}|(?:^|[\s+])(?:\d*\s*)?(?:H_?2O|CO_?2|O_?2|H_?2|N_?2|Cl_?2|NH_?3|CH_?4|NaCl|HCl|H_?2SO_?4|NaOH)\b)"
)

_DIM_FORMULA_RE = re.compile(
    r"^\s*\[\s*(?:[MLTAK]\s*(?:\^\{?-?\d+\}?|\^\(-?\d+\))?\s*)+\]\s*$"
)
_CALCULUS_MARKERS = (r"\int", r"\sum", r"\prod", r"\lim", r"\partial", r"\frac{d")
_UNIT_TOKEN_RE = re.compile(
    r"(?:\\(?:text|mathrm|operatorname)\s*\{\s*(?:m/s\^?2?|m/s|m\s*s\^?\{?-?\d+\}?|kg|g|mg|N|J|W|V|A|Hz|Pa|kPa|MPa|kWh|Wh|dyne|erg|eV|MeV|GeV|mol|cd|C|F|H|T|Wb|cm|mm|km|nm|ms|s|min|hr|h|K|rad|sr|atm|bar|L|mL|m\^?2|m\^?3|ohm|Ω)(?:\b|[^A-Za-z])|\\Omega\b|\\mu\s*(?:\\text|\\mathrm)?\s*\{?[FAmVs]\}?|\\degree\b|\^\\circ)"
)

_RELATION_COMMANDS = (
    "equiv",
    "approx",
    "simeq",
    "cong",
    "propto",
    "leq",
    "le",
    "geq",
    "ge",
    "neq",
    "ne",
)

_LEADING_CONNECTIVE_RE = re.compile(
    r"^\s*(?:&\s*)?(?:\\(?:implies|Rightarrow|therefore|because|quad|qquad)(?![A-Za-z])\s*)*"
)


@dataclass(slots=True)
class SymbolicCheckResult:
    """Result of Tier 2 domain-aware symbolic verification."""

    domain: EquationDomain
    valid_symbolic: bool | None
    structural_valid: bool
    confidence: ConfidenceLevel
    warnings_en: list[str] = field(default_factory=list)
    warnings_hi: list[str] = field(default_factory=list)


def infer_equation_domain(
    latex: str,
    declared_domain: EquationDomain = EquationDomain.other,
) -> EquationDomain:
    """Resolve EquationDomain, applying deterministic heuristics when declared_domain is other."""
    if declared_domain != EquationDomain.other:
        return declared_domain

    cleaned = normalize_latex(latex)
    if not cleaned:
        return EquationDomain.other

    has_calculus = any(marker in cleaned for marker in _CALCULUS_MARKERS)

    # 1. Chemical equation detection (prioritized over unit wrappers because state tags/formulas use text).
    if r"\ce{" in cleaned or r"\ce " in cleaned:
        return EquationDomain.chemical_equation
    if any(cmd in cleaned for cmd in (r"\rightleftharpoons", r"\leftrightharpoons", r"\xrightarrow", r"\xleftarrow")):
        return EquationDomain.chemical_equation
    if (r"\rightarrow" in cleaned or r"\leftrightarrow" in cleaned or "->" in cleaned) and not has_calculus:
        if _CHEM_STATE_TAG_RE.search(cleaned) or _CHEM_FORMULA_RE.search(cleaned):
            return EquationDomain.chemical_equation

    # 2. Physics units / dimensional formula detection.
    if _DIM_FORMULA_RE.match(cleaned):
        return EquationDomain.physics_units
    if not has_calculus and _UNIT_TOKEN_RE.search(cleaned):
        return EquationDomain.physics_units

    # 3. Algebraic / calculus fallback if clear math tokens exist.
    if any(tok in cleaned for tok in ("=", r"\frac", r"\sqrt", "^", "+", "-", r"\int", r"\sum", r"\lim")):
        return EquationDomain.algebraic_calculus

    return EquationDomain.other


def _split_chemical_arrow(latex: str) -> tuple[str, str] | None:
    """Split a chemical reaction on its primary reaction arrow, stripping arrow annotations."""
    i = 0
    n = len(latex)
    depth = 0
    while i < n:
        ch = latex[i]
        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth = max(0, depth - 1)
            i += 1
            continue

        if depth == 0 and ch == "\\":
            j = i + 1
            while j < n and latex[j].isalpha():
                j += 1
            cmd = "\\" + latex[i + 1 : j]
            if cmd in _CHEM_ARROW_COMMANDS:
                lhs = latex[:i].strip()
                rhs_start = j
                if cmd in (r"\xrightarrow", r"\xleftarrow"):
                    # Skip optional [below] and required {above} arrow annotations.
                    while rhs_start < n and latex[rhs_start].isspace():
                        rhs_start += 1
                    if rhs_start < n and latex[rhs_start] == "[":
                        close_b = latex.find("]", rhs_start + 1)
                        if close_b != -1:
                            rhs_start = close_b + 1
                    while rhs_start < n and latex[rhs_start].isspace():
                        rhs_start += 1
                    if rhs_start < n and latex[rhs_start] == "{":
                        b_depth = 0
                        k = rhs_start
                        while k < n:
                            if latex[k] == "{":
                                b_depth += 1
                            elif latex[k] == "}":
                                b_depth -= 1
                                if b_depth == 0:
                                    rhs_start = k + 1
                                    break
                            k += 1
                rhs = latex[rhs_start:].strip()
                return lhs, rhs
            i = j
            continue

        if depth == 0:
            for arrow in _CHEM_TEXT_ARROWS:
                if latex.startswith(arrow, i):
                    return latex[:i].strip(), latex[i + len(arrow) :].strip()
        i += 1
    return None


def verify_chemical_equation(latex: str) -> SymbolicCheckResult:
    """Validate chemical reaction arrow and reactant/product side structure without SymPy algebra."""
    cleaned = normalize_latex(latex)
    split = _split_chemical_arrow(cleaned)
    if split is None:
        return SymbolicCheckResult(
            domain=EquationDomain.chemical_equation,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Chemical equation is missing a reaction arrow (e.g. \\rightarrow or \\rightleftharpoons)."],
            warnings_hi=["रासायनिक समीकरण में अभिक्रिया तीर (जैसे \\rightarrow या \\rightleftharpoons) अनुपस्थित है।"],
        )

    lhs, rhs = split
    if not lhs or not rhs:
        missing_side_en = "reactants (left side)" if not lhs else "products (right side)"
        missing_side_hi = "अभिकारक (बायाँ पक्ष)" if not lhs else "उत्पाद (दायाँ पक्ष)"
        return SymbolicCheckResult(
            domain=EquationDomain.chemical_equation,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=[f"Chemical equation is missing {missing_side_en} around the reaction arrow."],
            warnings_hi=[f"रासायनिक समीकरण में अभिक्रिया तीर के पास {missing_side_hi} अनुपस्थित है।"],
        )

    # Check balanced parentheses for state tags like (aq), (s), (l), (g).
    paren_depth = 0
    for ch in cleaned:
        if ch == "(":
            paren_depth += 1
        elif ch == ")":
            paren_depth -= 1
            if paren_depth < 0:
                return SymbolicCheckResult(
                    domain=EquationDomain.chemical_equation,
                    valid_symbolic=False,
                    structural_valid=False,
                    confidence=ConfidenceLevel.medium,
                    warnings_en=["Unmatched closing parenthesis ')' in chemical state tag or formula."],
                    warnings_hi=["रासायनिक सूत्र या अवस्था टैग में असंगत कोष्ठक ')' है।"],
                )
    if paren_depth != 0:
        return SymbolicCheckResult(
            domain=EquationDomain.chemical_equation,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.medium,
            warnings_en=["Unclosed opening parenthesis '(' in chemical state tag or formula."],
            warnings_hi=["रासायनिक सूत्र या अवस्था टैग में अधूरा कोष्ठक '(' है।"],
        )

    return SymbolicCheckResult(
        domain=EquationDomain.chemical_equation,
        valid_symbolic=None,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def verify_physics_units(latex: str) -> SymbolicCheckResult:
    """Validate physics unit or dimensional expression structure without SymPy equivalence."""
    cleaned = normalize_latex(latex)
    if not cleaned:
        return SymbolicCheckResult(
            domain=EquationDomain.physics_units,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Physics unit expression is empty."],
            warnings_hi=["भौतिकी मात्रक अभिव्यक्ति खाली है।"],
        )

    # Validate square bracket balance for dimensional formulas such as [M^1 L^2 T^{-2}].
    sq_depth = 0
    for ch in cleaned:
        if ch == "[":
            sq_depth += 1
        elif ch == "]":
            sq_depth -= 1
            if sq_depth < 0:
                return SymbolicCheckResult(
                    domain=EquationDomain.physics_units,
                    valid_symbolic=False,
                    structural_valid=False,
                    confidence=ConfidenceLevel.low,
                    warnings_en=["Unmatched closing bracket ']' in dimensional/unit expression."],
                    warnings_hi=["विमीय/मात्रक अभिव्यक्ति में असंगत बंद कोष्ठक ']' है।"],
                )
    if sq_depth != 0:
        return SymbolicCheckResult(
            domain=EquationDomain.physics_units,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Unclosed opening bracket '[' in dimensional/unit expression."],
            warnings_hi=["विमीय/मात्रक अभिव्यक्ति में अधूरा कोष्ठक '[' है।"],
        )

    segments, operators = split_top_level_relations(cleaned)
    if operators and any(not seg.strip() for seg in segments):
        return SymbolicCheckResult(
            domain=EquationDomain.physics_units,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=["Physics equation/unit relation has an empty left or right side."],
            warnings_hi=["भौतिकी समीकरण/मात्रक संबंध का बायाँ या दायाँ पक्ष खाली है।"],
        )

    return SymbolicCheckResult(
        domain=EquationDomain.physics_units,
        valid_symbolic=None,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def split_top_level_relations(latex: str) -> tuple[list[str], list[str]]:
    """Split LaTeX at brace-depth-0 relation operators (`=`, `\\leq`, `\\approx`, `<`, `>`, etc.)."""
    segments: list[str] = []
    operators: list[str] = []
    depth = 0
    start = 0
    i = 0
    n = len(latex)

    while i < n:
        ch = latex[i]
        if ch == "\\" and i + 1 < n:
            if not latex[i + 1].isalpha():
                i += 2
                continue
            j = i + 1
            while j < n and latex[j].isalpha():
                j += 1
            cmd = latex[i + 1 : j]
            if depth == 0 and cmd in _RELATION_COMMANDS:
                segments.append(latex[start:i].strip())
                operators.append("\\" + cmd)
                start = j
            i = j
            continue

        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth = max(0, depth - 1)
            i += 1
            continue

        if depth == 0:
            two = latex[i : i + 2]
            if two in ("<=", ">=", "!="):
                segments.append(latex[start:i].strip())
                operators.append(two)
                start = i + 2
                i += 2
                continue
            if ch in ("=", "<", ">"):
                segments.append(latex[start:i].strip())
                operators.append(ch)
                start = i + 1
                i += 1
                continue
        i += 1

    segments.append(latex[start:].strip())
    return segments, operators


def _expand_pm_branches(expr_latex: str) -> list[str]:
    """Expand `\\pm` / `\\mp` into concrete `+`/`-` branches so latex2sympy2 can build ASTs."""
    if r"\pm" not in expr_latex and r"\mp" not in expr_latex:
        return [expr_latex]
    plus_branch = re.sub(r"\\pm(?![A-Za-z])", "+", expr_latex)
    plus_branch = re.sub(r"\\mp(?![A-Za-z])", "-", plus_branch)
    minus_branch = re.sub(r"\\pm(?![A-Za-z])", "-", expr_latex)
    minus_branch = re.sub(r"\\mp(?![A-Za-z])", "+", minus_branch)
    return [plus_branch, minus_branch]


def _parse_single_sympy_expr(expr_latex: str) -> sp.Basic:
    """Parse one side (relation-free LaTeX) into a SymPy Basic expression."""
    import latex2sympy2
    import sympy as sp

    cleaned = normalize_latex(expr_latex)
    cleaned = _LEADING_CONNECTIVE_RE.sub("", cleaned).strip()
    if not cleaned:
        raise ValueError("Empty mathematical expression segment.")

    parsed_branches: list[sp.Basic] = []
    for branch in _expand_pm_branches(cleaned):
        res: Any = latex2sympy2.latex2sympy(branch)
        if isinstance(res, list):
            if not res:
                raise ValueError(f"Empty SymPy parse result for '{branch}'.")
            res = res[0]
        if res is None or not isinstance(res, sp.Basic):
            raise ValueError(f"Unexpected SymPy AST type {type(res).__name__} for '{branch}'.")
        parsed_branches.append(res)
    return parsed_branches[0]


def _parse_latex_relation_or_expr(
    latex: str,
    *,
    allow_leading_equals: bool = False,
) -> tuple[str, list[sp.Basic], list[str]]:
    """Parse LaTeX into `(kind, parsed_sides, operators)`.

    `kind` is `'expr'`, `'eq'`, `'leading_eq'`, or `'rel'`.
    """
    cleaned = normalize_latex(latex)
    cleaned = _LEADING_CONNECTIVE_RE.sub("", cleaned).strip()
    segments, operators = split_top_level_relations(cleaned)

    if not operators:
        return "expr", [_parse_single_sympy_expr(segments[0])], []

    if (
        allow_leading_equals
        and len(operators) == 1
        and operators[0] == "="
        and not segments[0]
        and segments[1]
    ):
        return "leading_eq", [_parse_single_sympy_expr(segments[1])], operators

    if any(not seg for seg in segments):
        raise ValueError("Equation or relation has an empty left or right side.")

    parsed_sides = [_parse_single_sympy_expr(seg) for seg in segments]
    if all(op == "=" for op in operators):
        return "eq", parsed_sides, operators
    return "rel", parsed_sides, operators


def _evaluate_expr(expr: sp.Basic) -> sp.Basic:
    """Evaluate unevaluated derivatives/integrals/limits when possible."""
    try:
        if hasattr(expr, "doit"):
            return expr.doit()
    except Exception:
        pass
    return expr


def _expressions_equivalent(a: sp.Basic, b: sp.Basic) -> bool:
    """Return True if two SymPy expressions simplify to the same mathematical expression."""
    import sympy as sp

    ea = _evaluate_expr(a)
    eb = _evaluate_expr(b)
    diff = ea - eb
    try:
        if sp.simplify(diff) == 0:
            return True
    except Exception:
        pass
    try:
        if sp.expand(diff) == 0:
            return True
    except Exception:
        pass
    return False


def _equations_equivalent(lhs_a: sp.Basic, rhs_a: sp.Basic, lhs_b: sp.Basic, rhs_b: sp.Basic) -> bool:
    """Check equivalence of two `LHS = RHS` equations (exact diff match or nonzero constant scaling)."""
    import sympy as sp

    diff_a = sp.simplify(_evaluate_expr(lhs_a) - _evaluate_expr(rhs_a))
    diff_b = sp.simplify(_evaluate_expr(lhs_b) - _evaluate_expr(rhs_b))

    try:
        if sp.simplify(diff_a - diff_b) == 0 or sp.simplify(diff_a + diff_b) == 0:
            return True
    except Exception:
        pass

    if diff_a == 0 and diff_b == 0:
        return True
    if diff_a == 0 or diff_b == 0:
        return False

    try:
        ratio = sp.simplify(diff_a / diff_b)
        if ratio != 0 and not getattr(ratio, "free_symbols", set()):
            return True
    except Exception:
        pass
    return False


def verify_algebraic_calculus(
    equation: EquationData,
    *,
    resolved_domain: EquationDomain = EquationDomain.algebraic_calculus,
) -> SymbolicCheckResult:
    """Verify algebraic/calculus expression or relation parses to a valid SymPy AST."""
    try:
        _parse_latex_relation_or_expr(equation.latex)
    except Exception as exc:
        return SymbolicCheckResult(
            domain=resolved_domain,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=[f"Failed symbolic AST parse for equation: {exc}"],
            warnings_hi=[f"समीकरण का प्रतीकात्मक (SymPy) पार्स विफल रहा: {exc}"],
        )

    for idx, step in enumerate(equation.steps):
        syntax_res = verify_latex_syntax(step.latex)
        if not syntax_res.valid:
            return SymbolicCheckResult(
                domain=resolved_domain,
                valid_symbolic=False,
                structural_valid=False,
                confidence=ConfidenceLevel.low,
                warnings_en=[
                    f"Step {idx + 1} (index {idx}) failed LaTeX syntax check: "
                    + "; ".join(syntax_res.errors_en)
                ],
                warnings_hi=[
                    f"चरण {idx + 1} (इंडेक्स {idx}) LaTeX वाक्यविन्यास जांच में विफल रहा: "
                    + "; ".join(syntax_res.errors_hi)
                ],
            )
        try:
            _parse_latex_relation_or_expr(step.latex, allow_leading_equals=True)
        except Exception as exc:
            return SymbolicCheckResult(
                domain=resolved_domain,
                valid_symbolic=False,
                structural_valid=False,
                confidence=ConfidenceLevel.low,
                warnings_en=[f"Step {idx + 1} (index {idx}) failed symbolic parse: {exc}"],
                warnings_hi=[f"चरण {idx + 1} (इंडेक्स {idx}) प्रतीकात्मक पार्स में विफल रहा: {exc}"],
            )

    return SymbolicCheckResult(
        domain=resolved_domain,
        valid_symbolic=True,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def verify_derivation_steps(equation: EquationData) -> SymbolicCheckResult:
    """Verify each derivation step and check adjacent algebraic equivalence."""
    if not equation.steps:
        return verify_algebraic_calculus(
            equation, resolved_domain=EquationDomain.derivation_steps
        )

    parsed_steps: list[tuple[str, list[sp.Basic], list[str]]] = []
    for idx, step in enumerate(equation.steps):
        syntax_res = verify_latex_syntax(step.latex)
        if not syntax_res.valid:
            return SymbolicCheckResult(
                domain=EquationDomain.derivation_steps,
                valid_symbolic=False,
                structural_valid=False,
                confidence=ConfidenceLevel.low,
                warnings_en=[
                    f"Derivation step {idx + 1} (index {idx}) has invalid LaTeX syntax: "
                    + "; ".join(syntax_res.errors_en)
                ],
                warnings_hi=[
                    f"व्युत्पत्ति चरण {idx + 1} (इंडेक्स {idx}) में अमान्य LaTeX वाक्यविन्यास है: "
                    + "; ".join(syntax_res.errors_hi)
                ],
            )
        try:
            parsed = _parse_latex_relation_or_expr(step.latex, allow_leading_equals=(idx > 0))
        except Exception as exc:
            return SymbolicCheckResult(
                domain=EquationDomain.derivation_steps,
                valid_symbolic=False,
                structural_valid=False,
                confidence=ConfidenceLevel.low,
                warnings_en=[
                    f"Derivation step {idx + 1} (index {idx}) failed symbolic parse: {exc}"
                ],
                warnings_hi=[
                    f"व्युत्पत्ति चरण {idx + 1} (इंडेक्स {idx}) प्रतीकात्मक पार्स में विफल रहा: {exc}"
                ],
            )
        parsed_steps.append(parsed)

    warnings_en: list[str] = []
    warnings_hi: list[str] = []

    for idx in range(len(parsed_steps) - 1):
        kind_a, sides_a, _ = parsed_steps[idx]
        kind_b, sides_b, _ = parsed_steps[idx + 1]

        equivalent = False
        if kind_b == "leading_eq":
            anchor_expr = sides_a[-1]
            equivalent = _expressions_equivalent(anchor_expr, sides_b[0])
        elif kind_a in ("expr", "leading_eq") and kind_b == "expr":
            equivalent = _expressions_equivalent(sides_a[0], sides_b[0])
        elif kind_a == "eq" and kind_b == "eq" and len(sides_a) == 2 and len(sides_b) == 2:
            equivalent = _equations_equivalent(sides_a[0], sides_a[1], sides_b[0], sides_b[1])
        elif kind_a == "eq" and kind_b == "expr" and len(sides_a) == 2:
            # Allow `LHS = RHS` followed by simplified `RHS` only when `LHS = RHS` is an identity.
            if _expressions_equivalent(sides_a[0], sides_a[1]):
                equivalent = _expressions_equivalent(sides_a[1], sides_b[0])
        elif kind_a == "expr" and kind_b == "eq" and len(sides_b) == 2:
            # Allow `expr` followed by `expr = simplified`.
            equivalent = _expressions_equivalent(sides_a[0], sides_b[0]) and _expressions_equivalent(
                sides_b[0], sides_b[1]
            )

        if not equivalent:
            warnings_en.append(
                f"Algebraic mismatch between derivation step {idx + 1} (index {idx}) "
                f"and step {idx + 2} (index {idx + 1})."
            )
            warnings_hi.append(
                f"व्युत्पत्ति चरण {idx + 1} (इंडेक्स {idx}) और चरण {idx + 2} (इंडेक्स {idx + 1}) "
                f"के बीच बीजीय असंगति है।"
            )

    if warnings_en:
        return SymbolicCheckResult(
            domain=EquationDomain.derivation_steps,
            valid_symbolic=False,
            structural_valid=False,
            confidence=ConfidenceLevel.low,
            warnings_en=warnings_en,
            warnings_hi=warnings_hi,
        )

    return SymbolicCheckResult(
        domain=EquationDomain.derivation_steps,
        valid_symbolic=True,
        structural_valid=True,
        confidence=ConfidenceLevel.high,
    )


def verify_equation_symbolic(equation: EquationData) -> SymbolicCheckResult:
    """Dispatch Tier 2 verification according to EquationDomain (with heuristic fallback)."""
    resolved = infer_equation_domain(equation.latex, equation.domain)

    if resolved == EquationDomain.chemical_equation:
        return verify_chemical_equation(equation.latex)

    if resolved == EquationDomain.physics_units:
        return verify_physics_units(equation.latex)

    if resolved == EquationDomain.derivation_steps:
        return verify_derivation_steps(equation)

    if resolved == EquationDomain.algebraic_calculus:
        return verify_algebraic_calculus(equation, resolved_domain=resolved)

    # EquationDomain.other with no heuristic match: try soft SymPy parse.
    try:
        _parse_latex_relation_or_expr(equation.latex)
        return SymbolicCheckResult(
            domain=EquationDomain.other,
            valid_symbolic=True,
            structural_valid=True,
            confidence=ConfidenceLevel.high,
        )
    except Exception as exc:
        return SymbolicCheckResult(
            domain=EquationDomain.other,
            valid_symbolic=False,
            structural_valid=True,
            confidence=ConfidenceLevel.medium,
            warnings_en=[f"Expression passed LaTeX syntax but could not be verified symbolically: {exc}"],
            warnings_hi=[f"अभिव्यक्ति LaTeX वाक्यविन्यास में सही है पर प्रतीकात्मक सत्यापन नहीं हो सका: {exc}"],
        )
