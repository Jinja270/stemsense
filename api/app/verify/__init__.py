"""Deterministic 3-tier verification gate (syntax, symbolic, and structural)."""

from api.app.verify.gate import (
    verify_block,
    verify_blocks,
    verify_diagram_block,
    verify_equation_block,
    verify_page_blocks,
    verify_table_block,
    verify_text_block,
)
from api.app.verify.symbolic import (
    SymbolicCheckResult,
    infer_equation_domain,
    verify_algebraic_calculus,
    verify_chemical_equation,
    verify_derivation_steps,
    verify_equation_symbolic,
    verify_physics_units,
)
from api.app.verify.syntax import (
    SyntaxCheckResult,
    normalize_latex,
    verify_latex_syntax,
)

__all__ = [
    "SymbolicCheckResult",
    "SyntaxCheckResult",
    "infer_equation_domain",
    "normalize_latex",
    "verify_algebraic_calculus",
    "verify_block",
    "verify_blocks",
    "verify_chemical_equation",
    "verify_derivation_steps",
    "verify_diagram_block",
    "verify_equation_block",
    "verify_equation_symbolic",
    "verify_latex_syntax",
    "verify_page_blocks",
    "verify_physics_units",
    "verify_table_block",
    "verify_text_block",
]
