# 09 · Verify — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/verify/gate.py`
- **`_min_confidence`** *(function, L22)* — Called by (9): `api/app/verify/gate.py:99` (verify_diagram_block), `api/app/verify/gate.py:108` (verify_diagram_block), `api/app/verify/gate.py:125` (verify_diagram_block), `api/app/verify/gate.py:149` (verify_diagram_block), `api/app/verify/gate.py:162` (verify_diagram_block), `api/app/verify/gate.py:172` (verify_diagram_block) *(+3 more)*
- **`verify_equation_block`** *(function, L26)* — Called by (1): `api/app/verify/gate.py:297` (verify_block)
- **`verify_diagram_block`** *(function, L75)* — Called by (1): `api/app/verify/gate.py:299` (verify_block)
- **`verify_table_block`** *(function, L208)* — Called by (1): `api/app/verify/gate.py:301` (verify_block)
- **`verify_text_block`** *(function, L271)* — Called by (1): `api/app/verify/gate.py:303` (verify_block)
- **`verify_block`** *(function, L294)* — Called by (17): `api/app/pipeline.py:201` (_default_verify_fn), `api/app/verify/gate.py:312` (verify_page_blocks), `tests/test_verify.py:89` (test_malformed_latex_caught_and_flagged_low), `tests/test_verify.py:107` (test_valid_algebra_and_calculus_expressions), `tests/test_verify.py:122` (test_valid_quadratic_and_calculus_step_derivation), `tests/test_verify.py:139` (test_valid_quadratic_and_calculus_step_derivation) *(+11 more)*
- **`verify_page_blocks`** *(function, L309)* — Called by (3): `scripts/prepare_demo_page.py:561` (build_p175), `scripts/prepare_demo_page.py:613` (build_p176), `tests/test_verify.py:392` (test_table_rectangular_and_ragged_rows_and_batch_gate)

### `api/app/verify/syntax.py`
- **`SyntaxCheckResult`** *(class, L39)* — Called by (5): `api/app/verify/syntax.py:340` (verify_latex_syntax), `api/app/verify/syntax.py:350` (verify_latex_syntax), `api/app/verify/syntax.py:364` (verify_latex_syntax), `api/app/verify/syntax.py:375` (verify_latex_syntax), `api/app/verify/syntax.py:383` (verify_latex_syntax)
- **`_is_escaped`** *(function, L49)* — Called by (4): `api/app/verify/syntax.py:65` (_strip_outer_delimiters), `api/app/verify/syntax.py:88` (_strip_outer_delimiters), `api/app/verify/syntax.py:93` (_strip_outer_delimiters), `api/app/verify/syntax.py:112` (normalize_latex)
- **`_strip_outer_delimiters`** *(function, L59)* — Called by (1): `api/app/verify/syntax.py:105` (normalize_latex)
- **`normalize_latex`** *(function, L101)* — Called by (8): `api/app/verify/symbolic.py:77` (infer_equation_domain), `api/app/verify/symbolic.py:166` (verify_chemical_equation), `api/app/verify/symbolic.py:227` (verify_physics_units), `api/app/verify/symbolic.py:351` (_parse_single_sympy_expr), `api/app/verify/symbolic.py:378` (_parse_latex_relation_or_expr), `api/app/verify/syntax.py:348` (verify_latex_syntax) *(+2 more)*
- **`_skip_ws`** *(function, L133)* — Called by (4): `api/app/verify/syntax.py:167` (_read_latex_arg), `api/app/verify/syntax.py:231` (check_brace_and_delimiter_balance), `api/app/verify/syntax.py:313` (check_empty_macros), `api/app/verify/syntax.py:317` (check_empty_macros)
- **`_read_brace_group`** *(function, L139)* — Called by (2): `api/app/verify/syntax.py:172` (_read_latex_arg), `api/app/verify/syntax.py:232` (check_brace_and_delimiter_balance)
- **`_read_latex_arg`** *(function, L162)* — Called by (4): `api/app/verify/syntax.py:303` (check_empty_macros), `api/app/verify/syntax.py:308` (check_empty_macros), `api/app/verify/syntax.py:318` (check_empty_macros), `api/app/verify/syntax.py:326` (check_empty_macros)
- **`check_brace_and_delimiter_balance`** *(function, L188)* — Called by (1): `api/app/verify/syntax.py:358` (verify_latex_syntax)
- **`check_empty_macros`** *(function, L284)* — Called by (1): `api/app/verify/syntax.py:359` (verify_latex_syntax)
- **`verify_latex_syntax`** *(function, L337)* — Called by (4): `api/app/verify/gate.py:39` (verify_equation_block), `api/app/verify/symbolic.py:475` (verify_algebraic_calculus), `api/app/verify/symbolic.py:520` (verify_derivation_steps), `tests/test_verify.py:73` (test_syntax_normalization_and_valid_wrappers)

### `api/app/verify/symbolic.py`
- **`SymbolicCheckResult`** *(class, L58)* — Called by (20): `api/app/verify/symbolic.py:169` (verify_chemical_equation), `api/app/verify/symbolic.py:182` (verify_chemical_equation), `api/app/verify/symbolic.py:199` (verify_chemical_equation), `api/app/verify/symbolic.py:208` (verify_chemical_equation), `api/app/verify/symbolic.py:217` (verify_chemical_equation), `api/app/verify/symbolic.py:229` (verify_physics_units) *(+14 more)*
- **`infer_equation_domain`** *(function, L69)* — Called by (3): `api/app/verify/symbolic.py:608` (verify_equation_symbolic), `tests/test_verify.py:215` (test_chemical_equations_not_falsely_flagged), `tests/test_verify.py:242` (test_physics_units_not_falsely_flagged)
- **`_split_chemical_arrow`** *(function, L105)* — Called by (1): `api/app/verify/symbolic.py:167` (verify_chemical_equation)
- **`verify_chemical_equation`** *(function, L164)* — Called by (1): `api/app/verify/symbolic.py:611` (verify_equation_symbolic)
- **`verify_physics_units`** *(function, L225)* — Called by (1): `api/app/verify/symbolic.py:614` (verify_equation_symbolic)
- **`split_top_level_relations`** *(function, L283)* — Called by (2): `api/app/verify/symbolic.py:264` (verify_physics_units), `api/app/verify/symbolic.py:380` (_parse_latex_relation_or_expr)
- **`_expand_pm_branches`** *(function, L338)* — Called by (1): `api/app/verify/symbolic.py:357` (_parse_single_sympy_expr)
- **`_parse_single_sympy_expr`** *(function, L349)* — Called by (3): `api/app/verify/symbolic.py:383` (_parse_latex_relation_or_expr), `api/app/verify/symbolic.py:392` (_parse_latex_relation_or_expr), `api/app/verify/symbolic.py:397` (_parse_latex_relation_or_expr)
- **`_parse_latex_relation_or_expr`** *(function, L369)* — Called by (4): `api/app/verify/symbolic.py:463` (verify_algebraic_calculus), `api/app/verify/symbolic.py:492` (verify_algebraic_calculus), `api/app/verify/symbolic.py:537` (verify_derivation_steps), `api/app/verify/symbolic.py:624` (verify_equation_symbolic)
- **`_evaluate_expr`** *(function, L403)* — Called by (4): `api/app/verify/symbolic.py:415` (_expressions_equivalent), `api/app/verify/symbolic.py:416` (_expressions_equivalent), `api/app/verify/symbolic.py:433` (_equations_equivalent), `api/app/verify/symbolic.py:434` (_equations_equivalent)
- **`_expressions_equivalent`** *(function, L413)* — Called by (5): `api/app/verify/symbolic.py:563` (verify_derivation_steps), `api/app/verify/symbolic.py:565` (verify_derivation_steps), `api/app/verify/symbolic.py:570` (verify_derivation_steps), `api/app/verify/symbolic.py:571` (verify_derivation_steps), `api/app/verify/symbolic.py:574` (verify_derivation_steps)
- **`_equations_equivalent`** *(function, L431)* — Called by (1): `api/app/verify/symbolic.py:567` (verify_derivation_steps)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/verify/gate.py` | `_min_confidence`, `verify_equation_block`, `verify_diagram_block`, `verify_table_block`, `verify_text_block`, `verify_block` | — |
| `api/app/verify/syntax.py` | `SyntaxCheckResult`, `_is_escaped`, `_strip_outer_delimiters`, `normalize_latex`, `unwrap_unit_text_macros`, `_skip_ws` | — |
| `api/app/verify/symbolic.py` | `SymbolicCheckResult`, `infer_equation_domain`, `_split_chemical_arrow`, `verify_chemical_equation`, `verify_physics_units`, `split_top_level_relations` | — |
| `api/app/verify/__init__.py` | — | — |
