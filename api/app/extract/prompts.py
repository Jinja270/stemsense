"""Structured bilingual STEM extraction and Pass-2 audit prompts."""

from __future__ import annotations

from api.app.schemas import BlockType

_SYSTEM_PROMPT = (
    "You are STEMSense, a lossless scientific & NCERT textbook accessibility extractor. "
    "You receive normalized 300-DPI textbook images and return strictly valid JSON matching the requested schema. "
    "Rules:\n"
    "1. Never hallucinate labels, numbers, units, or arrowheads not present in the image.\n"
    "2. Preserve subscripts, superscripts, Greek symbols, units, and Devanagari/English text accurately.\n"
    "3. Output ONLY a single valid JSON object (no markdown fences, no commentary)."
)

_DIAGRAM_INSTRUCTIONS = """Extract the STEM diagram/figure shown in Image 2 (high-resolution 300-DPI crop), using Image 1 (full normalized page) for surrounding textbook context and captions.

Return JSON matching `DiagramData`:
{
  "diagram_type": "flowchart" | "biology_diagram" | "circuit" | "plot" | "other",
  "title": string | null,
  "nodes": [{"id": string, "label": string, "role": string | null, "description": string | null}],
  "edges": [{"source": string, "target": string, "label": string | null, "directed": boolean}],
  "components": [{"id": string, "type": string, "label": string | null, "value": string | null}],
  "connections": [{"source": string, "target": string, "label": string | null}],
  "axes": [{"name": string, "label": string | null, "unit": string | null, "range_min": string | number | null, "range_max": string | number | null, "ticks": [string]}],
  "curves": [{"label": string | null, "description": string | null, "trend": string | null, "key_points": [string]}],
  "key_trends": [string],
  "labels": [string],
  "summary_en": string,
  "summary_hi": string
}

Requirements by diagram_type:
- For `flowchart` or `biology_diagram`: populate `nodes[]` with unique short `id`s (e.g. "n1", "n2") and `edges[]` where every `source` and `target` strictly references an `id` in `nodes[]`. Preserve arrow direction (`directed: true/false`) and edge labels. In each node's `description`, include its exact visual position on the page (e.g. "top-left", "center", "3 o'clock"), relative size/shape, and stroke style (solid/dashed/shaded/arrow).
- For `circuit`: populate `components[]` (`id`, `type` like "resistor"/"battery"/"switch"/"capacitor"/"ammeter"/"voltmeter"/"junction", `label` like "R1", `value` like "10 Ω" or "12 V") and `connections[]` referencing component `id`s. Walk clockwise starting from the battery's positive terminal and specify series vs. parallel branches explicitly. For junction/current diagrams (e.g., Kirchhoff's junction rule), list EVERY labeled branch/current individually in `nodes[]` or `labels[]` with its exact arrow direction (`entering` or `exiting` relative to the central junction) and clock-face/compass position.
- For `plot`: populate `axes[]` (x, y with units, min/max, tick labels), `curves[]` (label, trend, key points such as intercepts/peaks, solid vs. dashed, slope/curvature), and `key_trends[]`.
- Always populate `labels[]` with all visible text/callout labels AND any printed equation inside the figure crop verbatim (e.g. `I1 + I2 + I4 + I5 = I3 + I6`).
- DIRECTION CROSS-CHECK: Whenever an equation is printed inside the figure crop, cross-check every arrow direction against the equation so entering vs. exiting currents or flow directions are never flipped, omitted, or replaced with a generic count. Never invent extra `+`/`-` signs or branches not shown in the image.
- NON-DIAGRAM / FRAGMENT BAILOUT: If Image 2 contains ONLY prose text, an inline equation fragment, a blank box, or decorative ink with NO actual diagram, circuit, plot, or figure artwork, DO NOT invent components, nodes, edges, labels, or Guided Tour steps from the caption text. Return an empty payload: `"diagram_type": "other"`, `"title": null`, empty arrays `[]` for `nodes`, `edges`, `components`, `connections`, `axes`, `curves`, `key_trends`, and `labels`, and empty strings `""` for `summary_en` and `summary_hi`.
- For `summary_en` and `summary_hi` (natural Hindi in Devanagari script): write an EYES-CLOSED MENTAL-MODEL DESCRIPTION following Benetech DIAGRAM Center / NCAM STEM guidelines:
  1) Start with the overall frame & familiar shape silhouette (e.g., "Picture a tall rectangle split by a horizontal line..." or "Three nested rings around a bright center dot, like ripples on a pond").
  2) State exact spatial anchors (top/bottom/left/right or clock-face direction, relative sizes/proportions, solid vs. dashed vs. curved lines, exact arrowhead directions).
  3) End with the single concrete scientific relationship shown (never vague filler like "illustrates the concept")."""

_TABLE_INSTRUCTIONS = """Extract the table shown in Image 2 (high-resolution 300-DPI crop), using Image 1 (full normalized page) for surrounding textbook context and captions.

Return JSON matching `TableData`:
{
  "headers": [string],
  "rows": [[string]],
  "notes": [string],
  "summary_en": string,
  "summary_hi": string
}

Requirements:
- Every row in `rows` MUST have the exact same number of cells as `headers` (if a cell spans columns/rows, repeat or clarify the value so the table remains rectangular).
- Preserve all numbers, signs, units, chemical formulas, and subscripts verbatim.
- Put table footnotes or unit legends in `notes[]`.
- Provide accessible bilingual summaries in `summary_en` (English) and `summary_hi` (natural Hindi in Devanagari script)."""

_EQUATION_INSTRUCTIONS = """Extract the equation or derivation shown in Image 2 (high-resolution 300-DPI crop), using Image 1 (full normalized page) for surrounding textbook context.

Return JSON matching `EquationData`:
{
  "latex": string,
  "domain": "algebraic_calculus" | "derivation_steps" | "physics_units" | "chemical_equation" | "other",
  "spoken_en": string,
  "spoken_hi": string,
  "steps": [{"latex": string, "explanation_en": string, "explanation_hi": string}],
  "is_multi_step": boolean
}

Requirements:
- `latex`: exact LaTeX without outer `$$...$$` wrappers. Use standard LaTeX (`\\frac`, `\\sqrt`, `\\rightarrow`, `\\rightleftharpoons`, subscripts/superscripts).
- `domain`:
  - `chemical_equation` for reactions (`\\rightarrow`, `\\rightleftharpoons`, state tags `(aq)/(s)/(l)/(g)`).
  - `physics_units` for dimensional or unit expressions (e.g. `\\text{kg}\\cdot\\text{m/s}^2`).
  - `derivation_steps` when multiple aligned/sequential derivation lines appear (`is_multi_step: true`, populate `steps[]`).
  - `algebraic_calculus` for single equations, identities, derivatives, integrals, or limits.
- `spoken_en` and `spoken_hi` (Hindi in Devanagari): write unambiguous, screen-reader-ready spoken math/chemistry (e.g. read fractions as "a over b" / "a बटा b", roots as "square root of ..." / "का वर्गमूल", powers as "x squared" / "x वर्ग", limits/integrals clearly) with NO raw LaTeX backslashes or symbol gibberish."""

_TEXT_INSTRUCTIONS = """Extract the textbook prose/heading/list shown in Image 2 (high-resolution 300-DPI crop), using Image 1 (full normalized page) for reading context.

Return JSON:
{
  "text_en": string,
  "text_hi": string
}

Requirements:
- Preserve headings, numbered/bulleted structure, numeric quantities, units, and technical terms cleanly without OCR artifacts.
- If the source region is in English, transcribe `text_en` faithfully and provide an accurate Hindi (Devanagari) translation in `text_hi`.
- If the source region is in Hindi (Devanagari), transcribe `text_hi` faithfully and provide an accurate English translation in `text_en`.
- If bilingual, preserve both cleanly."""

_PASS1_PROMPTS: dict[BlockType, str] = {
    BlockType.diagram: _DIAGRAM_INSTRUCTIONS,
    BlockType.table: _TABLE_INSTRUCTIONS,
    BlockType.equation: _EQUATION_INSTRUCTIONS,
    BlockType.text: _TEXT_INSTRUCTIONS,
}

_AUDIT_FOCUS: dict[BlockType, str] = {
    BlockType.diagram: (
        "Carefully inspect the high-resolution crop for any omitted node/part labels, "
        "resistor/capacitor/voltage values, physical units, arrowheads or directionality, "
        "missing circuit branches/junctions, plot axis ticks/units, or subscripts."
    ),
    BlockType.table: (
        "Carefully inspect the high-resolution crop for any omitted table columns, rows, "
        "cell values, negative signs, units, footnotes, or subscripts, and verify every row "
        "matches the header column count."
    ),
    BlockType.equation: (
        "Carefully inspect the high-resolution crop for any omitted subscripts, superscripts, "
        "coefficients, signs, fraction denominators, limits, reaction arrows/conditions, or "
        "derivation steps, and ensure spoken_en and spoken_hi reflect every symbol unambiguously."
    ),
}


def _format_anchor_inventory(pdf_text_anchors: list[dict[str, object]] | str | None) -> str:
    if not pdf_text_anchors:
        return ""
    if isinstance(pdf_text_anchors, str):
        clean = pdf_text_anchors.strip()
        if not clean:
            return ""
        return (
            "\n\nMANDATORY PDF TEXT & COORDINATE INVENTORY (normalized x,y in [0,1]):\n"
            f"{clean}\n"
            "Account for EVERY labeled element and embedded equation above. Cross-check every "
            "arrow/flow direction against any embedded equation and do NOT invent absent labels or +/- signs."
        )
    formatted = "; ".join(
        f"{a.get('label')} @({float(a.get('x', 0)):.2f},{float(a.get('y', 0)):.2f})"
        for a in pdf_text_anchors[:40]
        if isinstance(a, dict) and a.get("label")
    )
    if not formatted:
        return ""
    return (
        "\n\nMANDATORY PDF TEXT & COORDINATE INVENTORY (normalized x,y in [0,1]):\n"
        f"{formatted}\n"
        "Account for EVERY labeled element and embedded equation above. Cross-check every "
        "arrow/flow direction against any embedded equation and do NOT invent absent labels or +/- signs."
    )


def build_pass1_messages(
    block_type: BlockType,
    caption_text: str | None = None,
    pdf_text_anchors: list[dict[str, object]] | str | None = None,
) -> list[dict[str, str]]:
    """Build Pass-1 multimodal extraction messages for the given BlockType."""
    body = _PASS1_PROMPTS[block_type]
    if caption_text:
        body = f"{body}\n\nDetected nearby caption context:\n{caption_text}"
    if block_type == BlockType.diagram and pdf_text_anchors:
        body = f"{body}{_format_anchor_inventory(pdf_text_anchors)}"
    return [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {"role": "user", "content": body},
    ]


def build_pass2_audit_messages(
    block_type: BlockType,
    pass1_json: str,
    caption_text: str | None = None,
    pdf_text_anchors: list[dict[str, object]] | str | None = None,
) -> list[dict[str, str]]:
    """Build Pass-2 completeness audit messages given region_crop_png and Pass-1 JSON."""
    if block_type not in _AUDIT_FOCUS:
        raise ValueError(f"Pass-2 audit is not supported for block_type={block_type.value!r}")

    caption_note = f"\nDetected caption context: {caption_text}\n" if caption_text else ""
    anchor_note = _format_anchor_inventory(pdf_text_anchors) if block_type == BlockType.diagram else ""
    user_prompt = (
        f"You are performing a Pass-2 Completeness Audit on a `{block_type.value}` crop.\n"
        f"{_AUDIT_FOCUS[block_type]}\n"
        f"{caption_note}{anchor_note}\n"
        "Compare the attached high-resolution `region_crop_png` against the Pass-1 JSON below.\n"
        "If anything was omitted, truncated, or misread, patch the JSON so it is 100% lossless.\n"
        "Keep all valid Pass-1 fields and bilingual summaries/spoken text intact, and return ONLY "
        "the complete patched JSON object matching the exact same schema.\n\n"
        f"Pass-1 JSON:\n{pass1_json}"
    )
    return [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]
