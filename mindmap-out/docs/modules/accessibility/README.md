# 03 · Accessibility

## Key entry points

- `api/app/accessibility/math_braille.py` — Deterministic LaTeX -> Math AST -> MathML, Nemeth Braille, UEB Math Braille, and semantic nav tree.
- `api/app/accessibility/braille_display.py` — Physical refreshable Braille display bridge (BRLTTY/BrlAPI probe, liblouis auto-detect, 40x25 BRF).
- `api/app/accessibility/tactile_svg.py` — Embosser-ready BANA-compliant tactile SVG generator with Braille labels, collision-free callouts, and multi-texture lines.
- `api/app/accessibility/__init__.py` — Accessibility utilities: Nemeth/UEB Math Braille, MathML, BRLTTY/BRF, and BANA tactile SVG.

## Dependencies

- **Depends on:** —
- **Used by:** API

## Details

- [Full file list](files.md)
- [Symbol callers & dependency graph](graph.md)
