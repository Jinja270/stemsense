import type {
  DocumentAnalysisResponse,
  LanguageCode,
  PageBlock,
  PageResult,
  RegionCrop,
  TtsWordTiming,
} from "@/types/stemsense";

export type BlockVisualRole =
  | "chapter_heading"
  | "section_heading"
  | "activity_box"
  | "caption"
  | "paragraph"
  | "equation"
  | "diagram"
  | "table";

export interface DisplayToken {
  text: string;
  wordIndex: number; // -1 for whitespace
  sentenceIndex: number;
  normalized: string;
}

export interface SemanticTreeRow {
  id: string;
  indexBadge: string;
  label: string;
  meta: string;
  spokenText: string;
  depth: 0 | 1;
  parentId: string | null;
  hasChildren: boolean;
  latex?: string;
}

const ABBREVIATIONS = new Set([
  "fig",
  "figs",
  "eq",
  "eqs",
  "dr",
  "mr",
  "mrs",
  "ms",
  "e.g",
  "i.e",
  "vs",
  "no",
  "s",
  "etc",
  "approx",
  "prof",
  "sec",
]);

function normalizeToken(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

export function getDisplayText(block: PageBlock, lang: LanguageCode): string {
  if (block.block_type === "text") {
    const primary = lang === "hi" ? block.text_hi || block.text_en : block.text_en || block.text_hi;
    // Clean stray PDF square-bullet glyph 'n' emitted at line start by PyMuPDF on NCERT Activity lists
    return (primary || "").replace(/^n\s*\n/, "• ").trim();
  }
  if (block.block_type === "equation" && block.equation) {
    return (
      (lang === "hi" ? block.equation.spoken_hi || block.equation.spoken_en : block.equation.spoken_en || block.equation.spoken_hi) ||
      block.equation.latex
    );
  }
  if (block.block_type === "diagram" && block.diagram) {
    return (
      (lang === "hi" ? block.diagram.summary_hi || block.diagram.summary_en : block.diagram.summary_en || block.diagram.summary_hi) ||
      block.source_crop?.caption_text ||
      block.diagram.title ||
      ""
    );
  }
  if (block.block_type === "table" && block.table) {
    return (
      (lang === "hi" ? block.table.summary_hi || block.table.summary_en : block.table.summary_en || block.table.summary_hi) ||
      block.source_crop?.caption_text ||
      ""
    );
  }
  return "";
}

export function detectBlockRole(block: PageBlock): BlockVisualRole {
  if (block.block_type === "diagram") return "diagram";
  if (block.block_type === "table") return "table";
  if (block.block_type === "equation") return "equation";

  const txt = (block.text_en || block.text_hi || "").trim();
  if (!txt) return "paragraph";

  if (/^(chapter|अध्याय)\s+\d+/i.test(txt) && txt.length < 80) {
    return "chapter_heading";
  }
  if (/^\d+\.\d+(\.\d+)?\s+[A-Z\u0900-\u097F]/.test(txt) && txt.length < 95 && !txt.endsWith(".")) {
    return "section_heading";
  }
  if (/^(activity|क्रियाकलाप)\s+\d+\.\d+/i.test(txt)) {
    return "activity_box";
  }
  if (/^(figure|fig\.|table|चित्र|तालिका)\s+\d+\.\d+/i.test(txt) && txt.length < 180) {
    return "caption";
  }
  return "paragraph";
}

export function getBlockHeadline(block: PageBlock, lang: LanguageCode): string {
  if (block.block_type === "diagram" && block.diagram) {
    const raw =
      block.diagram.title ||
      block.source_crop?.caption_text ||
      (lang === "hi" ? "आरेख" : "Diagram");
    const firstLine = raw.split("\n")[0].trim();
    const figOnly = firstLine.match(
      /^((?:FIGURE|Figure|Fig\.?|चित्र)\s*\d+(?:\.\d+)?(?:\s*\([a-z0-9]+\))?)/i
    );
    if (figOnly) {
      return figOnly[1].replace(/\s+/g, " ").trim();
    }
    return firstLine.length > 48 ? firstLine.slice(0, 48).replace(/\s+\S*$/, "").trim() : firstLine;
  }
  if (block.block_type === "table") {
    const raw = block.source_crop?.caption_text || (lang === "hi" ? "तालिका" : "Table");
    return raw.split("\n")[0].trim();
  }
  if (block.block_type === "equation") {
    return block.equation?.domain === "physics_units"
      ? lang === "hi"
        ? "भौतिक सूत्र"
        : "Physics Equation"
      : lang === "hi"
        ? "समीकरण"
        : "Equation";
  }
  const role = detectBlockRole(block);
  const txt = getDisplayText(block, lang).split("\n")[0].trim();
  if (role === "activity_box" || role === "section_heading" || role === "chapter_heading") {
    return txt.slice(0, 64);
  }
  return lang === "hi" ? "पाठ अनुभाग" : "Text Passage";
}

const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  i: "ᵢ",
  j: "ⱼ",
  n: "ₙ",
  t: "ₜ",
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
};

export function humanizeLatexForChip(latex: string): string {
  let s = (latex || "").trim();
  if (!s) return "";
  s = s
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "$1/$2")
    .replace(/\\sqrt\{([^}]*)\}/g, "√($1)")
    .replace(/\\tau\b/g, "τ")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\phi\b/g, "φ")
    .replace(/\\lambda\b/g, "λ")
    .replace(/\\mu\b/g, "μ")
    .replace(/\\pi\b/g, "π")
    .replace(/\\omega\b/g, "ω")
    .replace(/\\nu\b/g, "ν")
    .replace(/\\rho\b/g, "ρ")
    .replace(/\\sigma\b/g, "σ")
    .replace(/\\Delta\b/g, "Δ")
    .replace(/\\delta\b/g, "δ")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\pm\b/g, "±")
    .replace(/\\leq?\b/g, "≤")
    .replace(/\\geq?\b/g, "≥")
    .replace(/\\neq\b/g, "≠")
    .replace(/\\approx\b/g, "≈")
    .replace(/\\infty\b/g, "∞")
    .replace(/\\rightarrow|\\to\b/g, "→")
    .replace(/\\left|\\right/g, "")
    .replace(/\\(?:text|mathrm|mathbf|mathit)\{([^}]*)\}/g, "$1")
    .replace(/\\([a-zA-Z]+)/g, "$1")
    .replace(/_\{([0-9ijnt]+)\}/g, (_, g: string) =>
      g
        .split("")
        .map((c) => SUBSCRIPT_MAP[c] || c)
        .join("")
    )
    .replace(/_([0-9ijnt])/g, (_, c: string) => SUBSCRIPT_MAP[c] || `_${c}`)
    .replace(/\^\{([0-9+\-]+)\}/g, (_, g: string) =>
      g
        .split("")
        .map((c) => SUPERSCRIPT_MAP[c] || c)
        .join("")
    )
    .replace(/\^([0-9+\-])/g, (_, c: string) => SUPERSCRIPT_MAP[c] || `^${c}`)
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

export function buildDiagramGraphFacts(block: PageBlock | null | undefined): string {
  if (!block || block.block_type !== "diagram" || !block.diagram) return "";
  const d = block.diagram;
  const lines: string[] = ["VERIFIED DIAGRAM SCENE GRAPH (use ONLY these facts for connectivity/label questions):"];
  if (d.title) lines.push(`Title: ${d.title}`);
  if (d.nodes?.length) {
    lines.push("Nodes: " + d.nodes.map((n) => `${n.id} (${n.label}${n.role ? `, ${n.role}` : ""}): ${n.description || ""}`).join(" | "));
  }
  if (d.edges?.length) {
    lines.push("Edges: " + d.edges.map((e) => `${e.source} ${e.directed ? "->" : "--"} ${e.target}${e.label ? ` [${e.label}]` : ""}`).join(" | "));
  }
  if (d.components?.length) {
    lines.push("Components: " + d.components.map((c) => `${c.id} (${c.type}${c.label ? ` ${c.label}` : ""}${c.value ? ` = ${c.value}` : ""})`).join(" | "));
  }
  if (d.connections?.length) {
    lines.push("Connections: " + d.connections.map((c) => `${c.source} <-> ${c.target}${c.label ? ` [${c.label}]` : ""}`).join(" | "));
  }
  if (d.axes?.length) {
    lines.push("Axes: " + d.axes.map((a) => `${a.name}: ${a.label}${a.unit ? ` (${a.unit})` : ""}`).join(" | "));
  }
  if (d.curves?.length) {
    lines.push("Curves: " + d.curves.map((c) => `${c.label || "curve"} (${c.trend || ""})`).join(" | "));
  }
  if (d.labels?.length) {
    lines.push("Labels: " + d.labels.join(", "));
  }
  if (d.key_trends?.length) {
    lines.push("Key Trends: " + d.key_trends.join(" | "));
  }
  return lines.join("\n");
}

export function buildEquationDrillDownSteps(
  block: PageBlock,
  glossary: Array<{ term: string; simple_meaning: string }> | undefined,
  lang: LanguageCode
): Array<{ title: string; narration: string }> {
  if (block.block_type !== "equation" || !block.equation) return [];
  const eq = block.equation;
  const steps: Array<{ title: string; narration: string }> = [];
  const spoken =
    (lang === "hi" ? eq.spoken_hi || eq.spoken_en : eq.spoken_en || eq.spoken_hi) ||
    humanizeLatexForChip(eq.latex);

  // 1. Whole equation overview
  steps.push({
    title: lang === "hi" ? "पूरा समीकरण" : "Whole equation",
    narration:
      lang === "hi"
        ? `यह समीकरण कहता है: ${spoken}`
        : `Overall, this equation reads: ${spoken}.`,
  });

  // 2. LHS / RHS structural split (prevents linear working-memory overload)
  const cleanLatex = (eq.latex || "").trim();
  const eqIdx = cleanLatex.indexOf("=");
  if (eqIdx > 0 && eqIdx < cleanLatex.length - 1) {
    const lhs = humanizeLatexForChip(cleanLatex.slice(0, eqIdx));
    const rhsRaw = cleanLatex.slice(eqIdx + 1).trim();
    const rhs = humanizeLatexForChip(rhsRaw);
    if (lhs) {
      steps.push({
        title: lang === "hi" ? "बायाँ पक्ष (LHS)" : "Left-hand side",
        narration:
          lang === "hi"
            ? `बाएँ पक्ष में है: ${lhs}।`
            : `On the left-hand side, we have ${lhs}.`,
      });
    }
    const fracMatch = rhsRaw.match(/\\frac\{([^}]*)\}\{([^}]*)\}/);
    if (fracMatch) {
      const num = humanizeLatexForChip(fracMatch[1]);
      const den = humanizeLatexForChip(fracMatch[2]);
      steps.push({
        title: lang === "hi" ? "दायाँ पक्ष: अंश / हर" : "Right-hand side (fraction)",
        narration:
          lang === "hi"
            ? `दायाँ पक्ष एक भिन्न है। अंश है ${num}, और हर है ${den}।`
            : `The right-hand side is a fraction: the numerator is ${num}, divided by the denominator ${den}.`,
      });
    } else if (rhs) {
      steps.push({
        title: lang === "hi" ? "दायाँ पक्ष (RHS)" : "Right-hand side",
        narration:
          lang === "hi"
            ? `दाएँ पक्ष में है: ${rhs}।`
            : `On the right-hand side, it equals ${rhs}.`,
      });
    }
  }

  // 3. Symbol meanings from Tutor glossary (if available)
  if (glossary && glossary.length > 0) {
    const items = glossary
      .slice(0, 4)
      .map((g) => `${g.term}: ${g.simple_meaning}`)
      .join(lang === "hi" ? "। " : ". ");
    steps.push({
      title: lang === "hi" ? "प्रतीकों का अर्थ" : "Symbol meanings",
      narration:
        lang === "hi" ? `यहाँ प्रमुख प्रतीकों का अर्थ: ${items}।` : `Key symbols here: ${items}.`,
    });
  }

  // 4. Worked derivation steps (when extracted from textbook)
  for (let i = 0; i < Math.min(3, eq.steps?.length ?? 0); i += 1) {
    const st = eq.steps[i];
    const exp =
      (lang === "hi" ? st.explanation_hi || st.explanation_en : st.explanation_en || st.explanation_hi) ||
      humanizeLatexForChip(st.latex);
    if (!exp) continue;
    steps.push({
      title: lang === "hi" ? `चरण ${i + 1}` : `Derivation step ${i + 1}`,
      narration: exp,
    });
  }

  return steps;
}

export function getShortChipLabel(block: PageBlock, lang: LanguageCode): string {
  const headline = getBlockHeadline(block, lang);
  const caption = (block.source_crop?.caption_text || "").split("\n")[0].trim();
  const combined = `${caption} ${headline}`;

  const figMatch = combined.match(/(?:Figure|Fig\.|चित्र)\s*\d+\.\d+/i);
  if (figMatch) return figMatch[0].replace(/^Figure/i, "Fig");
  const tblMatch = combined.match(/(?:Table|तालिका|Activity|क्रियाकलाप)\s*\d+\.\d+/i);
  if (tblMatch) return tblMatch[0];
  if (block.block_type === "equation" && block.equation) {
    const clean = humanizeLatexForChip(block.equation.latex);
    if (clean && clean.length <= 16) return `${lang === "hi" ? "सूत्र" : "Eq"}: ${clean}`;
    return lang === "hi" ? "समीकरण" : "Equation";
  }

  // Word-boundary trim so chips never slice mid-word
  if (headline.length <= 18) return headline;
  const trimmed = headline.slice(0, 18);
  const lastSpace = trimmed.lastIndexOf(" ");
  return lastSpace > 6 ? trimmed.slice(0, lastSpace) : trimmed;
}

export function buildDeduplicatedChipLabels(
  items: PageBlock[],
  lang: LanguageCode
): Map<string, string> {
  const baseLabels = items.map((item) => getShortChipLabel(item, lang));
  const counts = new Map<string, number>();
  for (const lbl of baseLabels) {
    counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const result = new Map<string, string>();
  items.forEach((item, idx) => {
    const lbl = baseLabels[idx];
    const total = counts.get(lbl) ?? 1;
    if (total > 1) {
      const n = (seen.get(lbl) ?? 0) + 1;
      seen.set(lbl, n);
      result.set(item.block_id, `${lbl} (${n})`);
    } else {
      result.set(item.block_id, lbl);
    }
  });
  return result;
}

const DECORATIVE_DIAGRAM_RE =
  /(extraction unavailable|header graphic|chapter header|running header|page header|watermark|not to be republished|logo made of|simple logo|decorative)/i;

export function isDecorativeBlock(block: PageBlock): boolean {
  if (block.block_type === "diagram" && block.diagram) {
    const d = block.diagram;
    const title = (d.title || "").trim();
    const summary = (d.summary_en || d.summary_hi || "").trim();
    const combined = `${title} ${summary}`.trim();
    if (/extraction unavailable/i.test(combined)) return true;
    const hasStructure =
      (d.nodes?.length || 0) > 0 ||
      (d.components?.length || 0) > 0 ||
      (d.edges?.length || 0) > 0 ||
      (d.connections?.length || 0) > 0 ||
      (d.axes?.length || 0) > 0 ||
      (d.curves?.length || 0) > 0;
    if (!hasStructure && DECORATIVE_DIAGRAM_RE.test(combined)) return true;
    if (
      !hasStructure &&
      block.source_crop &&
      block.source_crop.image_width < 220 &&
      block.source_crop.image_height < 220
    ) {
      return true;
    }
    if (
      !hasStructure &&
      /^(physics|chemistry|biology|science|mathematics)$/i.test(title)
    ) {
      return true;
    }
    // Reject wide shallow running header banners (e.g. NCERT top blue "■ Physics" bar) even if VLM hallucinated nodes
    if (block.source_crop && block.source_crop.image_width > 0 && block.source_crop.image_height > 0) {
      const cw = block.source_crop.image_width;
      const ch = block.source_crop.image_height;
      const aspect = cw / Math.max(1, ch);
      const isTopBanner = block.source_crop.bbox && block.source_crop.bbox.y1 < 280 && block.source_crop.bbox.y2 < 620;
      if (isTopBanner && aspect >= 3.2 && ch < 420) {
        return true;
      }
    }
  }
  if (block.block_type === "text") {
    const raw = (block.text_en || block.text_hi || "").trim();
    if (/^extraction unavailable for /i.test(raw)) return true;
  }
  return false;
}

export function isInspectableBlock(block: PageBlock): boolean {
  if (isDecorativeBlock(block)) return false;
  return block.block_type === "diagram" || block.block_type === "table" || block.block_type === "equation";
}

export function isAutoPauseBlock(block: PageBlock): boolean {
  if (isDecorativeBlock(block)) return false;
  return block.block_type === "diagram" || block.block_type === "table";
}

export function buildSpokenIntro(block: PageBlock, lang: LanguageCode): string {
  if (block.block_type === "diagram" && block.diagram) {
    const d = block.diagram;
    const title = getBlockHeadline(block, lang);
    const summary =
      (lang === "hi" ? d.summary_hi || d.summary_en : d.summary_en || d.summary_hi) || "";
    const count =
      d.components.length > 0
        ? d.components.length
        : d.nodes.length > 0
          ? d.nodes.length
          : d.curves.length;
    const countKindEn =
      d.components.length > 0
        ? "components"
        : d.nodes.length > 0
          ? "nodes"
          : d.curves.length > 0
            ? "curves"
            : "details";
    const countKindHi =
      d.components.length > 0
        ? "घटक"
        : d.nodes.length > 0
          ? "भाग"
          : d.curves.length > 0
            ? "वक्र"
            : "विवरण";

    if (lang === "hi") {
      return `आरेख: ${title}. ${summary} ${count > 0 ? `${count} ${countKindHi} सुनने के लिए 1, 2 या 3 दबाएँ,` : "विवरण सुनने के लिए 1, 2 या 3 दबाएँ,"} सवाल पूछने के लिए 4, क्विज़ के लिए 6, या मदद के लिए 0 दबाएँ.`;
    }
    return `Diagram: ${title}. ${summary} Use 1, 2, or 3 to step through ${count > 0 ? `${count} ${countKindEn}` : "its parts"}, 4 to ask, 6 for quiz, or 0 for help.`;
  }

  if (block.block_type === "table" && block.table) {
    const t = block.table;
    const title = getBlockHeadline(block, lang);
    const summary =
      (lang === "hi" ? t.summary_hi || t.summary_en : t.summary_en || t.summary_hi) || "";
    if (lang === "hi") {
      return `तालिका: ${title}. ${t.headers.length} स्तंभ और ${t.rows.length} पंक्तियाँ. ${summary} पंक्तियाँ सुनने के लिए 1, 2 या 3 दबाएँ, पूछने के लिए 4, क्विज़ के लिए 6, या मदद के लिए 0 दबाएँ.`;
    }
    return `Table: ${title}. ${t.headers.length} columns and ${t.rows.length} rows. ${summary} Use 1, 2, or 3 to step through rows, 4 to ask, 6 for quiz, or 0 for help.`;
  }

  if (block.block_type === "equation" && block.equation) {
    const e = block.equation;
    const spoken = lang === "hi" ? e.spoken_hi || e.spoken_en : e.spoken_en || e.spoken_hi;
    return spoken || e.latex;
  }

  return getDisplayText(block, lang);
}

export function buildSpeechTextForBlock(block: PageBlock, lang: LanguageCode, fromWordIndex = 0): string {
  const full = buildSpokenIntro(block, lang);
  if (fromWordIndex <= 0 || block.block_type !== "text") return full;
  const tokens = tokenizeForHighlight(full);
  const startTokenIdx = tokens.findIndex((t) => t.wordIndex >= fromWordIndex);
  if (startTokenIdx < 0) return full;
  return tokens
    .slice(startTokenIdx)
    .map((t) => t.text)
    .join("")
    .trim();
}

export function tokenizeForHighlight(text: string): DisplayToken[] {
  if (!text) return [];
  const rawParts = text.split(/(\s+)/);
  const tokens: DisplayToken[] = [];
  let wordIndex = 0;
  let sentenceIndex = 0;

  for (const part of rawParts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      tokens.push({
        text: part,
        wordIndex: -1,
        sentenceIndex,
        normalized: "",
      });
      if (part.includes("\n")) {
        sentenceIndex += 1;
      }
      continue;
    }

    tokens.push({
      text: part,
      wordIndex,
      sentenceIndex,
      normalized: normalizeToken(part),
    });
    wordIndex += 1;

    // Detect sentence boundaries while protecting abbreviations & decimals
    const trimmed = part.trim();
    if (/[!?।॥]+["'”’)\]]*$/.test(trimmed)) {
      sentenceIndex += 1;
    } else if (/\.["'”’)\]]*$/.test(trimmed)) {
      const bare = trimmed.replace(/\.["'”’)\]]*$/, "").toLowerCase();
      const isDecimal = /^\d+\.\d+/.test(trimmed);
      const isSingleInitial = /^[a-z]$/i.test(bare);
      if (!isDecimal && !isSingleInitial && !ABBREVIATIONS.has(bare)) {
        sentenceIndex += 1;
      }
    }
  }

  return tokens;
}

export function mapTimingToDisplayWordIndex(
  displayTokens: DisplayToken[],
  timing: TtsWordTiming,
  timingIndex: number,
  totalTimings: number,
  wordOffset = 0,
  lastMatchedWordIndex = -1
): number {
  const words = displayTokens.filter((t) => t.wordIndex >= 0);
  if (words.length === 0) return -1;

  // Prefer direct display_token_index from @tts engine (exact alignment across expanded units/abbreviations!)
  if (typeof timing.display_token_index === "number" && timing.display_token_index >= 0) {
    const candidate = timing.display_token_index + wordOffset;
    if (candidate >= 0 && candidate < words.length) {
      return candidate;
    }
  }

  // Secondary direct token_index fallback
  if (typeof timing.token_index === "number" && timing.token_index >= 0) {
    const candidate = timing.token_index + wordOffset;
    if (candidate >= 0 && candidate < words.length) {
      return candidate;
    }
  }

  const targetNorm = normalizeToken(timing.word);
  const startSearch = Math.max(wordOffset, lastMatchedWordIndex);

  if (targetNorm) {
    // Search forward in a tight local window first
    const maxLookahead = Math.min(words.length, startSearch + 8);
    for (let i = startSearch; i < maxLookahead; i += 1) {
      const wNorm = words[i].normalized;
      if (wNorm === targetNorm || (wNorm.length >= 3 && targetNorm.startsWith(wNorm)) || (targetNorm.length >= 3 && wNorm.startsWith(targetNorm))) {
        return i;
      }
    }
  }

  // Fallback proportional index anchored smoothly so expanded words like "ohms" or "volts" don't stall highlight
  const available = Math.max(1, words.length - wordOffset);
  const ratio = totalTimings > 1 ? timingIndex / (totalTimings - 1) : 0;
  const approx = wordOffset + Math.round(ratio * (available - 1));
  return Math.max(startSearch, Math.min(words.length - 1, approx));
}

export function getPageImageUrl(page: PageResult, doc: DocumentAnalysisResponse): string | null {
  if (page.clean_page_url) return page.clean_page_url;
  const p = page.clean_page_image_path || "";
  if (p.startsWith("/demo/") || p.startsWith("/api/") || p.startsWith("http")) {
    return p;
  }
  if (p && doc.session_id && doc.session_id !== "demo-sample") {
    const filename = p.split(/[/\\]/).pop();
    if (filename) return `/api/v1/crops/${doc.session_id}/${filename}`;
  }
  return null;
}

export function getCropImageUrl(crop: RegionCrop | null): string | null {
  if (!crop) return null;
  if (crop.crop_url) return crop.crop_url;
  if (crop.image_base64) return `data:image/png;base64,${crop.image_base64}`;
  if (crop.image_path && (crop.image_path.startsWith("/demo/") || crop.image_path.startsWith("/api/"))) {
    return crop.image_path;
  }
  return null;
}

export function buildSemanticTree(block: PageBlock, lang: LanguageCode): SemanticTreeRow[] {
  const rows: SemanticTreeRow[] = [];
  let seq = 0;
  const nextBadge = () => String(seq++).padStart(2, "0");

  if (block.block_type === "diagram" && block.diagram) {
    const d = block.diagram;
    const overview =
      (lang === "hi" ? d.summary_hi || d.summary_en : d.summary_en || d.summary_hi) ||
      (lang === "hi" ? "कोई सारांश उपलब्ध नहीं।" : "No summary extracted.");

    rows.push({
      id: "grp-overview",
      indexBadge: nextBadge(),
      label: lang === "hi" ? "सारांश" : "Overview",
      meta: d.diagram_type.replace("_", " "),
      spokenText: overview,
      depth: 0,
      parentId: null,
      hasChildren: true,
    });
    rows.push({
      id: "overview-text",
      indexBadge: nextBadge(),
      label: overview,
      meta: lang === "hi" ? "विवरण" : "Summary",
      spokenText: overview,
      depth: 1,
      parentId: "grp-overview",
      hasChildren: false,
    });

    if (d.components.length > 0) {
      const grpId = "grp-components";
      rows.push({
        id: grpId,
        indexBadge: nextBadge(),
        label: lang === "hi" ? `घटक (${d.components.length})` : `Components (${d.components.length})`,
        meta: lang === "hi" ? "परिपथ भाग" : "Circuit parts",
        spokenText:
          lang === "hi"
            ? `${d.components.length} परिपथ घटक. आगे-पीछे सुनने के लिए 1, 2 या 3 दबाएँ.`
            : `${d.components.length} circuit components. Use 1, 2, or 3 to step through each part.`,
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      for (const comp of d.components) {
        const desc = [comp.label || comp.id, comp.value ? `value ${comp.value}` : ""].filter(Boolean).join(", ");
        rows.push({
          id: `comp-${comp.id}`,
          indexBadge: nextBadge(),
          label: `${comp.id} · ${comp.type}: ${comp.label || comp.id}${comp.value ? ` (${comp.value})` : ""}`,
          meta: comp.type,
          spokenText:
            lang === "hi"
              ? `घटक ${comp.id}, ${comp.type}, ${comp.label || comp.id}${comp.value ? `, मान ${comp.value}` : ""}.`
              : `Component ${comp.id}, ${comp.type}, ${desc}.`,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      }
    }

    if (d.nodes.length > 0) {
      const grpId = "grp-nodes";
      const labelTitle =
        d.diagram_type === "circuit"
          ? lang === "hi"
            ? `संधि बिंदु (${d.nodes.length})`
            : `Junctions (${d.nodes.length})`
          : lang === "hi"
            ? `मुख्य भाग (${d.nodes.length})`
            : `Nodes (${d.nodes.length})`;
      rows.push({
        id: grpId,
        indexBadge: nextBadge(),
        label: labelTitle,
        meta: lang === "hi" ? "भाग" : "Parts",
        spokenText: labelTitle,
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      for (const node of d.nodes) {
        const detail = [node.label, node.role, node.description].filter(Boolean).join(" — ");
        rows.push({
          id: `node-${node.id}`,
          indexBadge: nextBadge(),
          label: `${node.id} · ${detail}`,
          meta: node.role || (lang === "hi" ? "भाग" : "node"),
          spokenText: lang === "hi" ? `${node.id}: ${detail}.` : `${node.label}${node.description ? `. ${node.description}` : ""}.`,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      }
    }

    if (d.connections.length > 0 || d.edges.length > 0) {
      const grpId = "grp-connections";
      const total = d.connections.length + d.edges.length;
      rows.push({
        id: grpId,
        indexBadge: nextBadge(),
        label: lang === "hi" ? `संयोजन एवं प्रवाह (${total})` : `Connections & Flow (${total})`,
        meta: lang === "hi" ? "क्रम" : "Flow",
        spokenText:
          lang === "hi" ? `${total} संयोजन मार्ग.` : `${total} connections showing flow through the diagram.`,
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      d.connections.forEach((conn, idx) => {
        rows.push({
          id: `conn-${idx}`,
          indexBadge: nextBadge(),
          label: `${conn.source} → ${conn.target}${conn.label ? ` (${conn.label})` : ""}`,
          meta: lang === "hi" ? "संपर्क" : "wire",
          spokenText:
            lang === "hi"
              ? `${conn.source} से ${conn.target}${conn.label ? `, ${conn.label}` : ""}.`
              : `${conn.source} connects to ${conn.target}${conn.label ? `, ${conn.label}` : ""}.`,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
      d.edges.forEach((edge, idx) => {
        rows.push({
          id: `edge-${idx}`,
          indexBadge: nextBadge(),
          label: `${edge.source} ${edge.directed ? "→" : "—"} ${edge.target}${edge.label ? ` (${edge.label})` : ""}`,
          meta: edge.directed ? (lang === "hi" ? "दिशा" : "directed") : lang === "hi" ? "संबंध" : "link",
          spokenText:
            lang === "hi"
              ? `${edge.source} ${edge.directed ? "से" : "और"} ${edge.target}${edge.label ? `, ${edge.label}` : ""}.`
              : `${edge.source} ${edge.directed ? "leads to" : "links with"} ${edge.target}${edge.label ? `, ${edge.label}` : ""}.`,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
    }

    if (d.axes.length > 0 || d.curves.length > 0 || d.key_trends.length > 0) {
      const grpId = "grp-plot";
      rows.push({
        id: grpId,
        indexBadge: nextBadge(),
        label: lang === "hi" ? "अक्ष एवं प्रवृत्तियाँ" : "Axes, Curves & Trends",
        meta: lang === "hi" ? "आलेख" : "Plot data",
        spokenText: lang === "hi" ? "आलेख अक्ष और मुख्य प्रवृत्तियाँ." : "Plot axes and key trends.",
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      d.axes.forEach((ax, idx) => {
        const range = ax.range_min !== null && ax.range_max !== null ? `${ax.range_min} to ${ax.range_max}` : "";
        const label = `${ax.name}-axis: ${ax.label || ""}${ax.unit ? ` (${ax.unit})` : ""}${range ? ` · ${range}` : ""}`;
        rows.push({
          id: `axis-${idx}`,
          indexBadge: nextBadge(),
          label,
          meta: "axis",
          spokenText: label,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
      d.curves.forEach((curve, idx) => {
        const text = `${curve.label || `Curve ${idx + 1}`}: ${curve.description || ""} ${curve.trend || ""}`.trim();
        rows.push({
          id: `curve-${idx}`,
          indexBadge: nextBadge(),
          label: text,
          meta: "curve",
          spokenText: text,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
      d.key_trends.forEach((trend, idx) => {
        rows.push({
          id: `trend-${idx}`,
          indexBadge: nextBadge(),
          label: trend,
          meta: "trend",
          spokenText: trend,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
    }

    if (d.labels.length > 0) {
      const grpId = "grp-labels";
      rows.push({
        id: grpId,
        indexBadge: nextBadge(),
        label: lang === "hi" ? `मुद्रित लेबल (${d.labels.length})` : `Printed Labels (${d.labels.length})`,
        meta: lang === "hi" ? "मुद्रित" : "On figure",
        spokenText:
          lang === "hi"
            ? `${d.labels.length} मुद्रित लेबल.`
            : `${d.labels.length} printed labels on the diagram.`,
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      d.labels.forEach((lbl, idx) => {
        rows.push({
          id: `label-${idx}`,
          indexBadge: nextBadge(),
          label: lbl,
          meta: "label",
          spokenText: lbl,
          depth: 1,
          parentId: grpId,
          hasChildren: false,
        });
      });
    }

    return rows;
  }

  if (block.block_type === "table" && block.table) {
    const t = block.table;
    const summary =
      (lang === "hi" ? t.summary_hi || t.summary_en : t.summary_en || t.summary_hi) ||
      (lang === "hi" ? "तालिका सारांश उपलब्ध नहीं।" : "Table summary unavailable.");

    rows.push({
      id: "grp-overview",
      indexBadge: nextBadge(),
      label: lang === "hi" ? "तालिका सारांश" : "Table Summary",
      meta: `${t.headers.length} × ${t.rows.length}`,
      spokenText: summary,
      depth: 0,
      parentId: null,
      hasChildren: true,
    });
    rows.push({
      id: "table-summary",
      indexBadge: nextBadge(),
      label: summary,
      meta: "summary",
      spokenText: summary,
      depth: 1,
      parentId: "grp-overview",
      hasChildren: false,
    });

    const grpHeaders = "grp-table-headers";
    rows.push({
      id: grpHeaders,
      indexBadge: nextBadge(),
      label: lang === "hi" ? `स्तंभ शीर्षक (${t.headers.length})` : `Column Headers (${t.headers.length})`,
      meta: "headers",
      spokenText: t.headers.join(", "),
      depth: 0,
      parentId: null,
      hasChildren: true,
    });
    rows.push({
      id: "table-headers-list",
      indexBadge: nextBadge(),
      label: t.headers.join(" | "),
      meta: "columns",
      spokenText:
        lang === "hi"
          ? `स्तंभ हैं: ${t.headers.join(", ")}.`
          : `Columns are: ${t.headers.join(", ")}.`,
      depth: 1,
      parentId: grpHeaders,
      hasChildren: false,
    });

    const grpRows = "grp-table-rows";
    rows.push({
      id: grpRows,
      indexBadge: nextBadge(),
      label: lang === "hi" ? `पंक्तियाँ (${t.rows.length})` : `Rows (${t.rows.length})`,
      meta: "data",
      spokenText:
        lang === "hi" ? `${t.rows.length} डेटा पंक्तियाँ.` : `${t.rows.length} data rows.`,
      depth: 0,
      parentId: null,
      hasChildren: true,
    });
    t.rows.forEach((cells, rIdx) => {
      const spoken = cells
        .map(
          (val, cIdx) =>
            `${
              t.headers[cIdx] || (lang === "hi" ? `स्तंभ ${cIdx + 1}` : `Column ${cIdx + 1}`)
            }: ${val || (lang === "hi" ? "खाली" : "empty")}`
        )
        .join(". ");
      rows.push({
        id: `trow-${rIdx}`,
        indexBadge: nextBadge(),
        label: cells.map((c) => c || "—").join("  ·  "),
        meta: `R${rIdx + 1}`,
        spokenText: lang === "hi" ? `पंक्ति ${rIdx + 1}. ${spoken}.` : `Row ${rIdx + 1}. ${spoken}.`,
        depth: 1,
        parentId: grpRows,
        hasChildren: false,
      });
    });

    if (t.notes.length > 0) {
      const grpNotes = "grp-notes";
      rows.push({
        id: grpNotes,
        indexBadge: nextBadge(),
        label: lang === "hi" ? `टिप्पणियाँ (${t.notes.length})` : `Notes (${t.notes.length})`,
        meta: "notes",
        spokenText: t.notes.join(". "),
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      t.notes.forEach((n, idx) => {
        rows.push({
          id: `note-${idx}`,
          indexBadge: nextBadge(),
          label: n,
          meta: "note",
          spokenText: n,
          depth: 1,
          parentId: grpNotes,
          hasChildren: false,
        });
      });
    }

    return rows;
  }

  if (block.block_type === "equation" && block.equation) {
    const eq = block.equation;
    const spoken = lang === "hi" ? eq.spoken_hi || eq.spoken_en : eq.spoken_en || eq.spoken_hi;
    rows.push({
      id: "grp-overview",
      indexBadge: nextBadge(),
      label: lang === "hi" ? "मुख्य समीकरण" : "Main Equation",
      meta: eq.domain.replace("_", " "),
      spokenText: spoken,
      depth: 0,
      parentId: null,
      hasChildren: true,
      latex: eq.latex,
    });
    rows.push({
      id: "eq-spoken",
      indexBadge: nextBadge(),
      label: spoken,
      meta: lang === "hi" ? "बोलने योग्य" : "spoken",
      spokenText: spoken,
      depth: 1,
      parentId: "grp-overview",
      hasChildren: false,
    });

    if (eq.steps.length > 0) {
      const grpSteps = "grp-steps";
      rows.push({
        id: grpSteps,
        indexBadge: nextBadge(),
        label: lang === "hi" ? `चरण-दर-चरण हल (${eq.steps.length})` : `Step-by-Step Derivation (${eq.steps.length})`,
        meta: "steps",
        spokenText:
          lang === "hi" ? `${eq.steps.length} चरण.` : `${eq.steps.length} derivation steps.`,
        depth: 0,
        parentId: null,
        hasChildren: true,
      });
      eq.steps.forEach((step, idx) => {
        const exp = lang === "hi" ? step.explanation_hi || step.explanation_en : step.explanation_en || step.explanation_hi;
        rows.push({
          id: `eq-step-${idx}`,
          indexBadge: nextBadge(),
          label: exp,
          meta: `Step ${idx + 1}`,
          spokenText: lang === "hi" ? `चरण ${idx + 1}: ${exp}` : `Step ${idx + 1}: ${exp}`,
          depth: 1,
          parentId: grpSteps,
          hasChildren: false,
          latex: step.latex,
        });
      });
    }

    return rows;
  }

  const txt = getDisplayText(block, lang);
  rows.push({
    id: "grp-overview",
    indexBadge: nextBadge(),
    label: lang === "hi" ? "पाठ" : "Text Passage",
    meta: "prose",
    spokenText: txt,
    depth: 0,
    parentId: null,
    hasChildren: false,
  });
  return rows;
}
