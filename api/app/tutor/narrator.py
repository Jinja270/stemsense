"""Generate simplified, teachable spoken explanations grounded in textbook page content."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from groq import AsyncGroq
from pydantic import BaseModel, Field

from api.app.config import get_settings

logger = logging.getLogger(__name__)

DEFAULT_TUTOR_CACHE_DIR = Path(".cache") / "tutor"
_CACHE_SCHEMA_VERSION = 6
_DEFAULT_TIMEOUT_S = 14.0
_PAGE_LESSON_TIMEOUT_S = 32.0
_PAGE_LESSON_MAX_TOKENS = 3800
_MAX_GLOSSARY_ITEMS = 3
_MAX_TOUR_STEPS = 5

_HEADING_TERMINAL_PUNCT = (".", "?", "!", "।", "॥")
_BANNED_CLICHES_RULE = (
    'BANNED CLICHÉS — NEVER write "Welcome to", "Get ready to", "Let\'s dive in", '
    '"whole new light", "whole new wavy light", "embark on a journey", '
    '"kicks off our journey", "fascinating", "magical", "optical tricks", '
    '"Sure!", "Here is", or "Great question".'
)
_SPATIAL_LOCK_RULE = (
    "EYES-CLOSED MENTAL-CANVAS VISUALIZATION (DIAGRAM Center / NCAM / CHI guidelines): "
    "A blind student MUST be able to picture and mentally sketch this diagram with their eyes closed. "
    "NEVER write vague summaries like 'shows the process' or just list labels. For every diagram, apply:\n"
    "  (a) CANVAS & SILHOUETTE FIRST: Open with a familiar physical shape & aspect ratio "
    "(e.g. 'Picture a wide rectangle divided down the middle', 'Three nested rings like ripples on a pond', "
    "'A tilted glass wedge like a doorstop', 'A rectangular circuit loop like a racetrack').\n"
    "  (b) EXACT SPATIAL ANCHORS & LINE STYLES: Give precise positions (center, top-left, bottom-right, "
    "or clock-face 12/3/6/9 o'clock), relative sizes ('about twice as tall', 'halfway across'), "
    "line types (solid thick, dashed, dotted, curved arc, shaded fill), angles (slanted up-right, "
    "perpendicular vertical), and exact arrowhead directions/terminal signs (+/-).\n"
    "  (c) DOMAIN TEMPLATE: "
    "Optics = principal axis first -> mirror/lens curve & side -> object -> trace each ray's bend & arrowhead -> image. "
    "Circuits = series vs parallel -> walk clockwise from the battery '+' terminal naming every part in order. "
    "Plots/Graphs = graph type -> X and Y axes with units -> starting point -> curve shape (rising straight, flattening, peak) -> key intercepts. "
    "Free-body/Forces = central object -> every arrow with clock-face angle & label. "
    "Biology = outer boundary silhouette -> move inward or top-to-bottom naming containment & flow arrows.\n"
    "  (d) FAITHFULNESS & ZERO TEMPLATES: Describe ONLY the exact labels, branch count, arrow directions, "
    "equations, and geometry present in the provided diagram data. NEVER invent extra symbols (+ / - signs), "
    "omit labeled branches, or substitute generic textbook templates (such as a 3-branch 'I1 = I2 + I3' junction "
    "or 'three garden hoses') when the extracted data specifies different branches or lacks entity details."
)


class NarrationGlossaryItem(BaseModel):
    """Plain-language definition for a difficult STEM term on the block."""

    term: str = Field(..., min_length=1, max_length=60)
    simple_meaning: str = Field(..., min_length=1, max_length=180)


class TourStep(BaseModel):
    """One short, connected spoken step in a guided diagram walkthrough."""

    title: str = Field(..., min_length=1, max_length=80)
    narration: str = Field(..., min_length=1, max_length=500)


class _TutorPayload(BaseModel):
    narration: str = Field(..., min_length=1)
    key_concept: str = Field(default="")
    glossary: list[NarrationGlossaryItem] = Field(default_factory=list)
    tour_steps: list[TourStep] = Field(default_factory=list)


@dataclass(slots=True)
class NarrationResult:
    """Validated teachable narration output ready for neural TTS playback."""

    cache_key: str
    narration: str
    key_concept: str
    glossary: list[dict[str, str]] = field(default_factory=list)
    tour_steps: list[dict[str, str]] = field(default_factory=list)
    model: str = ""
    lang: str = "en"
    style: str = "teach"
    cached: bool = False
    fallback: bool = False
    skipped: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "cache_key": self.cache_key,
            "narration": self.narration,
            "key_concept": self.key_concept,
            "glossary": self.glossary,
            "tour_steps": self.tour_steps,
            "model": self.model,
            "lang": self.lang,
            "style": self.style,
            "cached": self.cached,
            "fallback": self.fallback,
            "skipped": self.skipped,
        }


_SUPPORTED_LANGS = ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn")

LANGUAGE_PROMPTS: dict[str, str] = {
    "en": "Respond in clear, simple English.",
    "hi": "Respond in clear, simple Hindi (Devanagari script).",
    "ta": "Respond in clear, simple Tamil (தமிழ் script). Keep equations/symbols intact.",
    "te": "Respond in clear, simple Telugu (తెలుగు script). Keep equations/symbols intact.",
    "ml": "Respond in clear, simple Malayalam (മലയാളം script). Keep equations/symbols intact.",
    "bn": "Respond in clear, simple Bengali (বাংলা script). Keep equations/symbols intact.",
    "mr": "Respond in clear, simple Marathi (मराठी Devanagari script). Keep equations/symbols intact.",
    "kn": "Respond in clear, simple Kannada (ಕನ್ನಡ script). Keep equations/symbols intact.",
}


def _normalize_lang(lang: str) -> str:
    raw = str(lang or "en").strip().lower()
    prefix = raw.split("-")[0].split("_")[0]
    return prefix if prefix in _SUPPORTED_LANGS else "en"


def _normalize_style(style: str) -> str:
    s = str(style).lower().strip()
    if s in {"brief", "deep", "teach"}:
        return s
    return "teach"


_DECORATIVE_DIAGRAM_RE = re.compile(
    r"(extraction unavailable|header graphic|chapter header|running header|page header|"
    r"watermark|not to be republished|logo made of|simple logo|decorative)",
    re.IGNORECASE,
)


def is_skippable_block(block: dict[str, Any]) -> bool:
    """Return True for failed placeholder crops or decorative textbook header/logo graphics."""
    bt = str(block.get("block_type") or "text")
    if bt == "diagram" and isinstance(block.get("diagram"), dict):
        d = block["diagram"]
        title = str(d.get("title") or "").strip()
        summary = str(d.get("summary_en") or d.get("summary_hi") or "").strip()
        combined = f"{title} {summary}".strip()
        if "extraction unavailable" in combined.lower():
            return True
        has_structure = any(
            len(d.get(k) or []) > 0
            for k in ("nodes", "components", "edges", "connections", "axes", "curves")
        )
        if not has_structure and _DECORATIVE_DIAGRAM_RE.search(combined):
            return True
        sc = block.get("source_crop")
        if (
            not has_structure
            and isinstance(sc, dict)
            and int(sc.get("image_width") or 0) < 220
            and int(sc.get("image_height") or 0) < 220
        ):
            return True
        if not has_structure and title.lower() in {"physics", "chemistry", "biology", "science", "mathematics"}:
            return True
    raw_text = _make_fallback_text(block, "en").lower()
    if raw_text.startswith("extraction unavailable for "):
        return True
    return False


def _get_heading_text(block: dict[str, Any], lang: str) -> str:
    bt = str(block.get("block_type") or "text")
    if bt != "text":
        return ""
    primary = block.get("text_hi") if lang == "hi" else block.get("text_en")
    alt = block.get("text_en") if lang == "hi" else block.get("text_hi")
    cleaned = re.sub(r"\s+", " ", str(primary or alt or "")).strip()
    return cleaned


def _is_short_heading(block: dict[str, Any], lang: str = "en") -> bool:
    """Return True for short heading/label text blocks that should be read crisply verbatim."""
    if str(block.get("block_type") or "text") != "text":
        return False
    cleaned = _get_heading_text(block, lang)
    if not cleaned:
        return False
    if len(cleaned) < 1 or len(cleaned) > 80:
        return False
    if cleaned.endswith(_HEADING_TERMINAL_PUNCT):
        return False
    words = cleaned.split()
    return 1 <= len(words) <= 10


def _make_heading_result(block: dict[str, Any], norm_lang: str, norm_style: str) -> NarrationResult:
    heading_text = _clean_spoken_text(_get_heading_text(block, norm_lang))
    bid = str(block.get("block_id") or "heading")
    digest = hashlib.sha256(
        f"v{_CACHE_SCHEMA_VERSION}:heading:{norm_lang}:{bid}:{heading_text}".encode("utf-8")
    ).hexdigest()[:16]
    return NarrationResult(
        cache_key=f"head-{digest}",
        narration=heading_text,
        key_concept="",
        glossary=[],
        model="heading",
        lang=norm_lang,
        style=norm_style,
        cached=True,
        fallback=False,
        skipped=False,
    )


def _clean_spoken_text(text: str) -> str:
    """Strip markdown/formatting artifacts so neural TTS reads naturally."""
    cleaned = text.strip()
    if "<think>" in cleaned and "</think>" in cleaned:
        cleaned = cleaned[cleaned.rfind("</think>") + len("</think>") :].strip()
    cleaned = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"^#{1,6}\s+", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"^\s*[-•*]\s+", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if "<think>" in text and "</think>" in text:
        text = text[text.rfind("</think>") + len("</think>") :].strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start < 0 or end <= start:
            raise
        parsed = json.loads(text[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError("Tutor LLM response must be a JSON object.")
    return parsed


def _make_fallback_text(
    block: dict[str, Any],
    lang: str,
    node_label: str | None = None,
    node_detail: str | None = None,
) -> str:
    if node_label or node_detail:
        parts = [p.strip() for p in (node_label, node_detail) if isinstance(p, str) and p.strip()]
        if parts:
            return ". ".join(parts)
    bt = str(block.get("block_type") or "text")
    if bt == "text":
        primary = block.get("text_hi") if lang == "hi" else block.get("text_en")
        alt = block.get("text_en") if lang == "hi" else block.get("text_hi")
        return str(primary or alt or "").strip()
    if bt == "equation" and isinstance(block.get("equation"), dict):
        eq = block["equation"]
        primary = eq.get("spoken_hi") if lang == "hi" else eq.get("spoken_en")
        alt = eq.get("spoken_en") if lang == "hi" else eq.get("spoken_hi")
        return str(primary or alt or eq.get("latex") or "").strip()
    if bt == "diagram" and isinstance(block.get("diagram"), dict):
        d = block["diagram"]
        primary = d.get("summary_hi") if lang == "hi" else d.get("summary_en")
        alt = d.get("summary_en") if lang == "hi" else d.get("summary_hi")
        text = str(primary or alt or "").strip()
        if text:
            return text
        title = _clean_spoken_text(str(d.get("title") or ""))
        if not title and isinstance(block.get("source_crop"), dict):
            title = _clean_spoken_text(str(block["source_crop"].get("caption_text") or ""))
        dtype = str(d.get("diagram_type") or "diagram").lower()
        parts: list[str] = []
        if lang == "hi":
            frame_map = {
                "circuit": "यह एक विद्युत परिपथ आरेख है जिसमें बंद लूप के साथ घटक जुड़े हैं।",
                "plot": "यह एक ग्राफ़ है जिसमें X और Y अक्षों पर मान दर्शाए गए हैं।",
                "biology_diagram": "यह एक जीवविज्ञान आरेख है जिसमें संरचना के प्रमुख भाग दिखाए गए हैं।",
                "flowchart": "यह एक फ़्लोचार्ट है जो चरणों का क्रम और संबंध दिखाता है।",
            }
            if title:
                parts.append(f"आरेख: {title}।")
            parts.append(frame_map.get(dtype, "यह पाठ्यपुस्तक का एक आरेख है।"))
        else:
            frame_map = {
                "circuit": "This is a circuit diagram with components arranged in a closed loop.",
                "plot": "This is a plot showing values along the X and Y axes.",
                "biology_diagram": "This is a biology diagram showing labeled anatomical parts.",
                "flowchart": "This is a flowchart showing steps connected in sequence.",
            }
            if title:
                parts.append(f"Diagram: {title}.")
            parts.append(frame_map.get(dtype, "This is a textbook diagram."))
        item_labels: list[str] = []
        for collection in (d.get("nodes") or [], d.get("components") or []):
            for item in collection[:8]:
                if isinstance(item, dict):
                    lbl = _clean_spoken_text(str(item.get("label") or item.get("name") or item.get("type") or ""))
                    if lbl and lbl not in item_labels:
                        item_labels.append(lbl)
        if not item_labels:
            for lbl in (d.get("labels") or [])[:8]:
                clean_lbl = _clean_spoken_text(str(lbl))
                if clean_lbl and clean_lbl not in item_labels:
                    item_labels.append(clean_lbl)
        if item_labels:
            joined = ", ".join(item_labels[:6])
            parts.append(f"मुख्य भाग: {joined}।" if lang == "hi" else f"Key parts include: {joined}.")
        trends = [_clean_spoken_text(str(t)) for t in (d.get("key_trends") or [])[:2] if str(t).strip()]
        if trends:
            parts.append(("मुख्य पैटर्न: " if lang == "hi" else "Key trend: ") + " ".join(trends))
        return " ".join(parts).strip()
    if bt == "table" and isinstance(block.get("table"), dict):
        t = block["table"]
        primary = t.get("summary_hi") if lang == "hi" else t.get("summary_en")
        alt = t.get("summary_en") if lang == "hi" else t.get("summary_hi")
        text = str(primary or alt or "").strip()
        if text:
            return text
        headers = [str(h).strip() for h in (t.get("headers") or []) if str(h).strip()]
        row_count = len(t.get("rows") or [])
        if headers:
            col_str = ", ".join(headers[:6])
            if lang == "hi":
                return f"यह {len(headers)} स्तंभों ({col_str}) और {row_count} पंक्तियों वाली तालिका है।"
            return f"This is a table with {len(headers)} columns ({col_str}) and {row_count} rows."
        return "यह एक तालिका है।" if lang == "hi" else "This is a data table."
    if lang == "hi":
        return "इस भाग की व्याख्या अभी उपलब्ध नहीं है।"
    return "A spoken explanation for this section is currently unavailable."


def build_page_context(blocks: list[dict[str, Any]], max_chars: int = 2400) -> str:
    """Build a compact plain-text digest of everything on the textbook page."""
    lines: list[str] = []
    for idx, b in enumerate(blocks, start=1):
        bt = str(b.get("block_type") or "text")
        if bt == "text":
            txt = str(b.get("text_en") or b.get("text_hi") or "").strip()
            if txt:
                lines.append(f"[{idx} text] {txt[:260]}")
        elif bt == "equation" and isinstance(b.get("equation"), dict):
            eq = b["equation"]
            lines.append(
                f"[{idx} equation] latex={eq.get('latex', '')} | {eq.get('spoken_en', '')[:160]}"
            )
        elif bt == "diagram" and isinstance(b.get("diagram"), dict):
            d = b["diagram"]
            title = d.get("title") or "Diagram"
            summary = str(d.get("summary_en") or "")[:200]
            lines.append(f"[{idx} diagram] {title}: {summary}")
        elif bt == "table" and isinstance(b.get("table"), dict):
            t = b["table"]
            headers = ", ".join(str(h) for h in (t.get("headers") or [])[:6])
            summary = str(t.get("summary_en") or "")[:180]
            lines.append(f"[{idx} table] columns=({headers}) | {summary}")

    digest = "\n".join(lines)
    if len(digest) > max_chars:
        return digest[:max_chars].rsplit("\n", 1)[0]
    return digest


def _serialize_block_for_prompt(block: dict[str, Any], lang: str) -> str:
    bt = str(block.get("block_type") or "text")
    compact: dict[str, Any] = {
        "block_id": block.get("block_id"),
        "block_type": bt,
    }
    if bt == "text":
        compact["text"] = block.get("text_hi") if lang == "hi" else block.get("text_en")
        if not compact["text"]:
            compact["text"] = block.get("text_en") or block.get("text_hi") or ""
    elif bt == "equation" and isinstance(block.get("equation"), dict):
        compact["equation"] = block["equation"]
    elif bt == "diagram" and isinstance(block.get("diagram"), dict):
        d = block["diagram"]
        compact["diagram"] = {
            "diagram_type": d.get("diagram_type"),
            "title": d.get("title"),
            "summary": d.get("summary_hi") if lang == "hi" else d.get("summary_en"),
            "nodes": d.get("nodes", [])[:15],
            "components": d.get("components", [])[:15],
            "connections": d.get("connections", [])[:20],
            "edges": d.get("edges", [])[:20],
            "axes": d.get("axes", [])[:6],
            "curves": d.get("curves", [])[:6],
            "key_trends": d.get("key_trends", [])[:6],
            "labels": d.get("labels", [])[:20],
        }
    elif bt == "table" and isinstance(block.get("table"), dict):
        t = block["table"]
        compact["table"] = {
            "headers": t.get("headers", []),
            "rows": t.get("rows", [])[:12],
            "notes": t.get("notes", [])[:6],
            "summary": t.get("summary_hi") if lang == "hi" else t.get("summary_en"),
        }
    sc = block.get("source_crop")
    if isinstance(sc, dict) and sc.get("caption_text"):
        compact["caption"] = sc["caption_text"]
    return json.dumps(compact, ensure_ascii=False)


def _compute_cache_key(
    *,
    model: str,
    lang: str,
    style: str,
    block_json: str,
    page_context: str,
    node_label: str | None,
    node_detail: str | None,
    previous_nodes: list[str] | None = None,
    node_position: str = "",
) -> str:
    payload_dict: dict[str, Any] = {
        "v": _CACHE_SCHEMA_VERSION,
        "model": model,
        "lang": lang,
        "style": style,
        "block": block_json,
        "context": page_context.strip()[:2400],
        "node_label": (node_label or "").strip(),
        "node_detail": (node_detail or "").strip(),
    }
    if previous_nodes:
        payload_dict["previous_nodes"] = [p.strip()[:200] for p in previous_nodes[-3:] if p.strip()]
    if node_position.strip():
        payload_dict["node_position"] = node_position.strip()
    payload = json.dumps(payload_dict, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _build_deterministic_tour_steps(block: dict[str, Any], lang: str) -> list[dict[str, str]]:
    """Build drawing-order mental-model tour steps from structured diagram data as fallback."""
    if str(block.get("block_type") or "") != "diagram" or not isinstance(block.get("diagram"), dict):
        return []
    d = block["diagram"]
    dtype = str(d.get("diagram_type") or "diagram").lower()
    steps: list[dict[str, str]] = []

    if dtype == "circuit":
        frame_en = "Picture a closed rectangular loop drawn flat on the page, like a small racetrack. Components sit directly along its top, bottom, and side wires."
        frame_hi = "कागज़ पर एक बंद आयताकार लूप की कल्पना करें। सभी विद्युत अवयव इसकी चारों भुजाओं के तारों पर जुड़े हैं।"
    elif dtype == "plot":
        frame_en = "Picture an L-shaped graph frame: a horizontal X axis running left to right along the bottom and a vertical Y axis rising straight up on the left."
        frame_hi = "एक L आकार के ग्राफ़ की कल्पना करें: नीचे बाएँ से दाएँ क्षैतिज X अक्ष और बाईं ओर ऊपर जाता ऊर्ध्वाधर Y अक्ष।"
    elif dtype == "biology_diagram":
        frame_en = "Picture the overall outline centered on the page. We will build the structure from the outer boundary inward so every part locks into place."
        frame_hi = "पृष्ठ के केंद्र में पूरी बाहरी आकृति की कल्पना करें। हम बाहर से अंदर की ओर हर भाग को जोड़कर समझेंगे।"
    elif dtype == "flowchart":
        frame_en = "Picture labeled boxes connected by directional arrows showing how one stage leads directly into the next."
        frame_hi = "तीरों से जुड़े लेबल किए गए बक्सों की कल्पना करें, जो दिखाते हैं कि एक चरण अगले चरण से कैसे जुड़ता है।"
    else:
        title_hint = _clean_spoken_text(str(d.get("title") or "the figure"))
        frame_en = f"Picture {title_hint} centered on a blank sheet, starting with its main outer shape before adding the labeled parts."
        frame_hi = f"कोरे कागज़ के केंद्र में {title_hint} की मुख्य बाहरी आकृति की कल्पना करें।"

    steps.append({
        "title": "मानसिक खाका" if lang == "hi" else "Mental frame",
        "narration": frame_hi if lang == "hi" else frame_en,
    })

    raw_nodes = d.get("nodes") or []
    raw_comps = d.get("components") or []
    raw_items = list(raw_nodes) + list(raw_comps)
    for item in raw_items:
        if len(steps) >= _MAX_TOUR_STEPS - 1 or not isinstance(item, dict):
            break
        label = _clean_spoken_text(str(item.get("label") or item.get("name") or item.get("type") or ""))
        if not label:
            continue
        desc = _clean_spoken_text(
            str(item.get("description") or item.get("detail") or item.get("value") or "")
        )
        if lang == "hi":
            prefix = "अब इसके पास जोड़ें " if len(steps) > 1 else "सबसे पहले केंद्र में रखें "
            narration = f"{prefix}{label}। {desc}" if desc else f"{prefix}{label}।"
        else:
            prefix = "Next, attach " if len(steps) > 1 else "First, place "
            narration = f"{prefix}{label}. {desc}" if desc else f"{prefix}{label}."
        steps.append({"title": label[:60], "narration": narration.strip()})

    if len(steps) < _MAX_TOUR_STEPS:
        trends = d.get("key_trends") or []
        if trends:
            first_trend = _clean_spoken_text(str(trends[0]))
            if first_trend:
                steps.append({
                    "title": "मुख्य पैटर्न" if lang == "hi" else "Key pattern",
                    "narration": first_trend,
                })
        else:
            conns = d.get("connections") or d.get("edges") or []
            if conns and isinstance(conns[0], dict):
                c0 = conns[0]
                rel = _clean_spoken_text(str(c0.get("label") or c0.get("description") or c0.get("relationship") or ""))
                if rel:
                    steps.append({
                        "title": "कैसे जुड़ता है" if lang == "hi" else "How parts connect",
                        "narration": rel,
                    })

    return steps[:_MAX_TOUR_STEPS]


def _clean_tour_steps(raw_steps: list[TourStep] | list[dict[str, Any]], block: dict[str, Any], lang: str) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    for item in raw_steps[:_MAX_TOUR_STEPS]:
        if isinstance(item, TourStep):
            t_raw, n_raw = item.title, item.narration
        elif isinstance(item, dict):
            t_raw, n_raw = str(item.get("title") or ""), str(item.get("narration") or "")
        else:
            continue
        title = _clean_spoken_text(t_raw)[:60]
        narration = _clean_spoken_text(n_raw)
        if title and narration:
            cleaned.append({"title": title, "narration": narration})
    if not cleaned and str(block.get("block_type") or "") == "diagram":
        return _build_deterministic_tour_steps(block, lang)
    return cleaned


def _read_cache(cache_dir: Path, cache_key: str) -> NarrationResult | None:
    path = cache_dir / f"{cache_key}.json"
    if not path.is_file():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return NarrationResult(
            cache_key=cache_key,
            narration=str(raw["narration"]),
            key_concept=str(raw.get("key_concept", "")),
            glossary=list(raw.get("glossary", [])),
            tour_steps=list(raw.get("tour_steps", [])),
            model=str(raw.get("model", "")),
            lang=str(raw.get("lang", "en")),
            style=str(raw.get("style", "teach")),
            cached=True,
            fallback=False,
        )
    except Exception:  # noqa: BLE001
        return None


def _write_cache(cache_dir: Path, result: NarrationResult) -> None:
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / f"{result.cache_key}.json"
    tmp = cache_dir / f"{result.cache_key}.tmp.{os.getpid()}.json"
    payload = {
        "narration": result.narration,
        "key_concept": result.key_concept,
        "glossary": result.glossary,
        "tour_steps": result.tour_steps,
        "model": result.model,
        "lang": result.lang,
        "style": result.style,
    }
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, target)


def _compute_page_cache_key(
    *,
    model: str,
    lang: str,
    style: str,
    ordered_block_ids: list[str],
    serialized_blocks: list[str],
) -> str:
    payload = json.dumps(
        {
            "v": _CACHE_SCHEMA_VERSION,
            "scope": "page_lesson",
            "model": model,
            "lang": lang,
            "style": style,
            "block_ids": ordered_block_ids,
            "blocks": serialized_blocks,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return "page-" + hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _read_page_cache(
    cache_dir: Path,
    page_cache_key: str,
    expected_block_ids: list[str],
) -> dict[str, NarrationResult] | None:
    path = cache_dir / f"{page_cache_key}.json"
    if not path.is_file():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        blocks_map = raw.get("blocks")
        if not isinstance(blocks_map, dict):
            return None
        model = str(raw.get("model", ""))
        lang = str(raw.get("lang", "en"))
        style = str(raw.get("style", "teach"))
        out: dict[str, NarrationResult] = {}
        for bid in expected_block_ids:
            entry = blocks_map.get(bid)
            if not isinstance(entry, dict) or not str(entry.get("narration") or "").strip():
                return None
            out[bid] = NarrationResult(
                cache_key=f"{page_cache_key}:{bid}",
                narration=str(entry["narration"]),
                key_concept=str(entry.get("key_concept", "")),
                glossary=list(entry.get("glossary", [])),
                tour_steps=list(entry.get("tour_steps", [])),
                model=model,
                lang=lang,
                style=style,
                cached=True,
                fallback=False,
            )
        return out
    except Exception:  # noqa: BLE001
        return None


def _write_page_cache(
    cache_dir: Path,
    page_cache_key: str,
    *,
    model: str,
    lang: str,
    style: str,
    results: dict[str, NarrationResult],
) -> None:
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / f"{page_cache_key}.json"
    tmp = cache_dir / f"{page_cache_key}.tmp.{os.getpid()}.json"
    payload = {
        "model": model,
        "lang": lang,
        "style": style,
        "blocks": {
            bid: {
                "narration": res.narration,
                "key_concept": res.key_concept,
                "glossary": res.glossary,
                "tour_steps": res.tour_steps,
            }
            for bid, res in results.items()
        },
    }
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, target)


def seed_tutor_cache_from_prewarmed(
    prewarm_dir: Path | str,
    cache_dir: Path | str = DEFAULT_TUTOR_CACHE_DIR,
) -> int:
    """Seed tutor page/block cache files from prewarmed narrations_{en,hi}.json if missing."""
    src_dir = Path(prewarm_dir)
    dst_dir = Path(cache_dir)
    seeded = 0
    for lang in ("en", "hi"):
        bundle_path = src_dir / f"narrations_{lang}.json"
        if not bundle_path.is_file():
            continue
        try:
            bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(bundle, dict):
            continue

        page_key = bundle.get("page_cache_key")
        page_entry = bundle.get("page_cache_entry")
        if (
            isinstance(page_key, str)
            and page_key.startswith("page-")
            and isinstance(page_entry, dict)
            and isinstance(page_entry.get("blocks"), dict)
        ):
            target = dst_dir / f"{page_key}.json"
            if not target.is_file():
                dst_dir.mkdir(parents=True, exist_ok=True)
                tmp = dst_dir / f"{page_key}.tmp.{os.getpid()}.json"
                tmp.write_text(json.dumps(page_entry, ensure_ascii=False), encoding="utf-8")
                os.replace(tmp, target)
                seeded += 1

        block_entries = bundle.get("block_entries")
        if isinstance(block_entries, dict):
            for bkey, bentry in block_entries.items():
                if not isinstance(bkey, str) or not re.fullmatch(r"[0-9a-f]{32}", bkey):
                    continue
                if not isinstance(bentry, dict) or not str(bentry.get("narration") or "").strip():
                    continue
                target = dst_dir / f"{bkey}.json"
                if target.is_file():
                    continue
                dst_dir.mkdir(parents=True, exist_ok=True)
                payload = {
                    "narration": str(bentry["narration"]),
                    "key_concept": str(bentry.get("key_concept", "")),
                    "glossary": list(bentry.get("glossary", [])),
                    "tour_steps": list(bentry.get("tour_steps", [])),
                    "model": str(bentry.get("model", bundle.get("model", ""))),
                    "lang": str(bentry.get("lang", lang)),
                    "style": str(bentry.get("style", bundle.get("style", "teach"))),
                }
                tmp = dst_dir / f"{bkey}.tmp.{os.getpid()}.json"
                tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
                os.replace(tmp, target)
                seeded += 1
    return seeded


def _extract_page_blocks_map(parsed: dict[str, Any]) -> dict[str, dict[str, Any]]:
    raw_blocks = parsed.get("blocks")
    out: dict[str, dict[str, Any]] = {}
    if isinstance(raw_blocks, dict):
        for bid, entry in raw_blocks.items():
            if isinstance(entry, dict):
                out[str(bid)] = entry
    elif isinstance(raw_blocks, list):
        for entry in raw_blocks:
            if isinstance(entry, dict) and entry.get("block_id"):
                out[str(entry["block_id"])] = entry
    return out


def _build_page_lesson_messages(
    *,
    readable_blocks: list[tuple[str, dict[str, Any], str]],
    page_context: str,
    lang: str,
    style: str,
) -> list[dict[str, str]]:
    if lang == "hi":
        language_rule = (
            "Write ALL fields in natural, warm, conversational Hindi (Devanagari script) like a calm, "
            "crisp private tutor. Vary sentence length with short clear sentences and natural '।' stops. "
            "Keep standard symbols/units clear (e.g. 'V बराबर I गुणा R', '1.5 वोल्ट')."
        )
    else:
        language_rule = (
            "Write ALL fields in crisp, warm, calm spoken English like a clear private tutor (3Blue1Brown tone — "
            "zero fake hype). Vary short sentences with natural commas, question marks, and full stops so speech breathes."
        )

    if style == "brief":
        length_rule = (
            "Keep each block brief: 1 to 2 crisp sentences (20 to 45 words) per block."
        )
    elif style == "deep":
        length_rule = (
            "For each block, give clear intuitive depth (4 to 6 short sentences, 80 to 130 words for prose/diagrams/equations) "
            "with one concrete everyday picture when helpful."
        )
    else:
        length_rule = (
            "Role-specific lengths:\n"
            "- text prose: 2 to 4 crisp spoken sentences (30 to 75 words). Lead with the core idea first, "
            "then why it works or one concrete everyday picture, then link smoothly to context.\n"
            "- diagram: 3 to 5 short sentences (55 to 95 words). Paint the exact mental picture and layout first, "
            "then explain key parts and connections.\n"
            "- equation: 3 to 5 short sentences (50 to 90 words). Plain idea FIRST -> spoken formula -> symbols/units "
            "-> cause-and-effect intuition.\n"
            "- table: 2 to 4 short sentences (40 to 80 words). What it compares -> main columns -> key takeaway. "
            "Never read raw pipes or blank cells."
        )

    block_ids_list = [bid for bid, _blk, _ser in readable_blocks]
    system_prompt = (
        "You are STEMSense Tutor, a calm, crisp private science tutor (3Blue1Brown tone — zero fake hype) "
        "helping blind, low-vision, and first-time students learn an entire textbook page by listening.\n"
        "You are writing a SINGLE coordinated lesson script for all readable blocks on this page in reading order.\n"
        "Strict rules:\n"
        "1. GROUNDING: Stay 100% faithful to the provided facts. Never invent numbers, missing pictures, or "
        "contradictory claims. Never comment on OCR or extraction errors. Plain spoken text ONLY "
        "(no markdown, no asterisks, no bullet symbols, no LaTeX backslashes, no JSON syntax inside strings).\n"
        f"2. {_BANNED_CLICHES_RULE}\n"
        "3. NO REPETITION ACROSS THE PAGE: Write the blocks as one continuous lesson in reading order. "
        "Never repeat an intro, conclusion, or definition already covered in an earlier block. Link smoothly "
        'where helpful (e.g. "Next...", "To test that...", "This diagram shows...").\n'
        "4. EARNED GLOSSARY: Define a STEM term in \"glossary\" ONLY on the FIRST block on this page that "
        "introduces it. Do not re-define the same term on later blocks. Keep 0 to 3 items per block.\n"
        f"5. {_SPATIAL_LOCK_RULE}\n"
        f"6. {language_rule}\n"
        f"7. {length_rule}\n"
        "8. DRAWING-ORDER GUIDED DIAGRAM TOUR: For EVERY block where block_type is \"diagram\", ALSO include "
        "\"tour_steps\": an ordered array of 3 to 5 short connected steps "
        '[{"title": "<=6 plain words", "narration": "2 crisp vivid sentences (24 to 48 words)"}]. '
        "Keep \"narration\" as the vivid 2 to 4 sentence mental-canvas overview (silhouette, proportions, and takeaway). "
        "Then make tour_steps DRAW THE DIAGRAM STROKE BY STROKE inside the listener's mind: "
        "Step 1 sets the base frame/anchor line or center shape; each next step physically attaches to the previous "
        "part ('From that center dot, draw...', 'Along the top edge, place...', 'Where those two lines cross, mark...'); "
        "the final step states the key physics/math relationship you can now 'see'. "
        "NEVER restart with 'Here you see' or 'This diagram shows', NEVER use raw IDs like 'n1' or 'origin', "
        "and keep one clear spatial focus per step so working memory is never overloaded. "
        "For non-diagram blocks, omit \"tour_steps\" or return [].\n"
        "9. OUTPUT FORMAT: Return ONLY a valid JSON object matching:\n"
        '   {"blocks": {"<block_id>": {"narration": "...", "key_concept": "<=18 words", '
        '"glossary": [{"term": "...", "simple_meaning": "..."}], '
        '"tour_steps": [{"title": "...", "narration": "..."}]}}}\n'
        f"   Include EVERY one of these block IDs exactly as keys: {json.dumps(block_ids_list)}"
    )

    user_parts: list[str] = []
    if page_context.strip():
        user_parts.append(f"Full page outline (including headings skipped from expansion):\n{page_context.strip()}")
    serialized_section = "\n\n".join(
        f"Block {idx} (block_id={bid}):\n{ser}"
        for idx, (bid, _blk, ser) in enumerate(readable_blocks, start=1)
    )
    user_parts.append(f"Readable blocks to narrate in exact reading order:\n\n{serialized_section}")
    user_parts.append("Generate the coordinated whole-page lesson JSON now.")

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": "\n\n".join(user_parts)},
    ]


def _build_messages(
    *,
    block: dict[str, Any],
    block_json: str,
    page_context: str,
    lang: str,
    style: str,
    node_label: str | None,
    node_detail: str | None,
    previous_nodes: list[str] | None = None,
    node_position: str = "",
) -> list[dict[str, str]]:
    is_node = bool(node_label or node_detail)
    clean_prev = [p.strip()[:220] for p in (previous_nodes or []) if isinstance(p, str) and p.strip()][-3:]
    bt = str(block.get("block_type") or "text")

    if lang == "hi":
        language_rule = (
            "Write ALL fields in natural, warm, conversational Hindi (Devanagari script) like a calm, "
            "crisp private tutor. Vary sentence length with short clear sentences and natural '।' stops. "
            "Keep standard symbols/units clear (e.g. 'V बराबर I गुणा R', '1.5 वोल्ट')."
        )
    else:
        language_rule = (
            "Write ALL fields in crisp, warm, calm spoken English like a clear private tutor (3Blue1Brown tone — "
            "zero fake hype). Mix short clear sentences with natural commas, question marks, and full stops "
            "so the narrator's voice breathes."
        )

    if is_node:
        continuity_note = (
            "Continue smoothly from the immediately preceding node the student just heard "
            "(for example: 'Right outside Wavefront 1 sits Wavefront 2...' or 'Next, connected to that...'). "
            "NEVER restart the diagram overview and NEVER begin with 'Here you see', 'This shows', "
            "'In this diagram', 'This diagram shows', or 'Look at'."
            if clean_prev
            else "Jump straight into what this part is and does in this figure. "
            "NEVER open with 'Here you see', 'This shows', or 'In this diagram'."
        )
        length_rule = (
            "Explain this single diagram/table/equation part in 1 to 2 short, teachable sentences "
            "(20 to 45 words total). Say what it is, what it does in this exact figure, and why it matters. "
            + continuity_note
        )
    elif style == "brief":
        length_rule = "Give 1 to 2 crisp, clear sentences (20 to 45 words total)."
    elif style == "deep":
        length_rule = "Give 4 to 6 short, clear teaching sentences (80 to 130 words total) with an everyday intuition."
    else:
        if bt == "diagram":
            length_rule = (
                "Give 3 to 5 short sentences (55 to 95 words total). Paint a clear mental picture first "
                "(overall layout, series vs parallel, or main parts), then explain what the key parts do "
                "and how they connect."
            )
        elif bt == "equation":
            length_rule = (
                "Give 3 to 5 short sentences (50 to 90 words total). Explain the plain-language idea FIRST, "
                "then say the formula clearly in words, define each symbol and unit, and give a quick cause-and-effect intuition."
            )
        elif bt == "table":
            length_rule = (
                "Give 2 to 4 short sentences (40 to 80 words total). Do NOT read raw pipes or every blank cell. "
                "Explain what the table compares, what each main column means, and the key pattern or takeaway."
            )
        else:
            length_rule = (
                "Give 2 to 4 short sentences (30 to 75 words total). Lead with the core idea first, then why it works "
                "or one concrete everyday picture, linking naturally to context. Do NOT expand headings into intro paragraphs."
            )

    system_prompt = (
        "You are STEMSense Tutor, a calm, crisp private science tutor (3Blue1Brown tone — zero fake hype) "
        "helping blind, low-vision, and first-time students understand textbook pages by listening.\n"
        "Strict rules:\n"
        "1. Stay 100% grounded in the provided textbook block and page context. Do NOT invent numbers, "
        "experiments, missing pictures, or contradictory facts. NEVER say 'imagine the image is missing' or "
        "comment on extraction/OCR errors.\n"
        "2. Return ONLY a valid JSON object with keys:\n"
        '   - "narration": plain spoken text (NO markdown, NO asterisks, NO bullet symbols, NO LaTeX backslashes, NO JSON syntax).\n'
        '   - "key_concept": one crisp sentence (<= 18 words) summarizing the core definition or takeaway.\n'
        '   - "glossary": array of 0 to 3 objects {"term": "...", "simple_meaning": "..."} defining the hardest STEM term(s) in this item in plain words.\n'
        f"3. {_BANNED_CLICHES_RULE}\n"
        f"4. {_SPATIAL_LOCK_RULE}\n"
        f"5. {language_rule}\n"
        f"6. {length_rule}\n"
        "7. Speak directly to the student. Never repeat an intro already covered earlier on the page."
    )

    user_parts = []
    if page_context.strip():
        user_parts.append(f"Full page context (for cross-references and big picture):\n{page_context.strip()}")
    user_parts.append(f"Active textbook block:\n{block_json}")
    if is_node:
        node_lines = []
        if node_position.strip():
            node_lines.append(f"Step position in diagram: {node_position.strip()}")
        if clean_prev:
            prev_block = "\n".join(f"  - {item}" for item in clean_prev)
            node_lines.append(
                "Previously explained nodes (DO NOT repeat these; continue smoothly from the last one):\n"
                + prev_block
            )
        node_lines.append(
            f"Specific diagram/equation/table node to teach NOW:\nLabel: {node_label or ''}\nDetail: {node_detail or ''}"
        )
        user_parts.append("\n".join(node_lines))
    user_parts.append("Generate the teachable spoken narration JSON now.")

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": "\n\n".join(user_parts)},
    ]


async def narrate_block_async(
    *,
    block: dict[str, Any],
    page_context: str = "",
    lang: str = "en",
    style: str = "teach",
    node_label: str | None = None,
    node_detail: str | None = None,
    previous_nodes: list[str] | None = None,
    node_position: str = "",
    cache_dir: Path | str = DEFAULT_TUTOR_CACHE_DIR,
    groq_client: Any | None = None,
    api_key: str | None = None,
    primary_model: str | None = None,
    fallback_model: str | None = None,
    timeout_s: float = _DEFAULT_TIMEOUT_S,
) -> NarrationResult:
    """Return a cached or freshly LLM-generated teachable narration for a textbook block or node."""
    norm_lang = _normalize_lang(lang)
    norm_style = _normalize_style(style)
    if not (node_label or node_detail) and is_skippable_block(block):
        return NarrationResult(
            cache_key=f"skip-{block.get('block_id', 'unknown')}",
            narration="",
            key_concept="",
            glossary=[],
            model="skipped",
            lang=norm_lang,
            style=norm_style,
            cached=True,
            fallback=False,
            skipped=True,
        )
    if not (node_label or node_detail) and _is_short_heading(block, norm_lang):
        return _make_heading_result(block, norm_lang, norm_style)
    cfg = get_settings()
    model_primary = primary_model or cfg.GROQ_TUTOR_MODEL
    model_fallback = fallback_model or cfg.GROQ_TUTOR_FALLBACK_MODEL
    resolved_key = (api_key if api_key is not None else cfg.GROQ_API_KEY).strip()
    cache_path = Path(cache_dir)

    block_json = _serialize_block_for_prompt(block, norm_lang)
    cache_key = _compute_cache_key(
        model=model_primary,
        lang=norm_lang,
        style=norm_style,
        block_json=block_json,
        page_context=page_context,
        node_label=node_label,
        node_detail=node_detail,
        previous_nodes=previous_nodes,
        node_position=node_position,
    )

    cached = _read_cache(cache_path, cache_key)
    if cached is not None:
        return cached

    fallback_text = _make_fallback_text(block, norm_lang, node_label=node_label, node_detail=node_detail)
    fallback_tour = [] if (node_label or node_detail) else _build_deterministic_tour_steps(block, norm_lang)

    from api.app.groq_pool import (
        available_keys,
        create_async_groq_client,
        get_configured_keys,
        get_groq_proxy_config,
        is_pool_rotation_error,
        mark_key_error,
    )

    explicit_key_arg = "" if (api_key is not None and not resolved_key) else (resolved_key or None)
    configured_keys = get_configured_keys(explicit_key=explicit_key_arg) if groq_client is None else []
    proxy_available = (
        groq_client is None
        and not configured_keys
        and explicit_key_arg != ""
        and get_groq_proxy_config() is not None
    )
    if groq_client is None and not configured_keys and not proxy_available:
        logger.warning("No Groq API keys configured; returning deterministic fallback narration.")
        return NarrationResult(
            cache_key=cache_key,
            narration=fallback_text,
            key_concept="",
            glossary=[],
            tour_steps=fallback_tour,
            model="fallback",
            lang=norm_lang,
            style=norm_style,
            cached=False,
            fallback=True,
        )

    messages = _build_messages(
        block=block,
        block_json=block_json,
        page_context=page_context,
        lang=norm_lang,
        style=norm_style,
        node_label=node_label,
        node_detail=node_detail,
        previous_nodes=previous_nodes,
        node_position=node_position,
    )

    models_to_try = [model_primary]
    if model_fallback and model_fallback != model_primary:
        models_to_try.append(model_fallback)

    last_exc: Exception | None = None
    for model_name in models_to_try:
        if groq_client is not None:
            clients_to_try: list[tuple[str | None, Any, bool]] = [(None, groq_client, False)]
        elif configured_keys:
            pool_keys = available_keys(model_name, explicit_key=resolved_key or None)
            if not pool_keys:
                logger.warning("All Groq keys cooling down for %s; trying next model.", model_name)
                continue
            clients_to_try = [
                (k, c, True)
                for k in pool_keys
                if (c := create_async_groq_client(api_key=k, timeout=timeout_s)) is not None
            ]
        else:
            proxy_client = create_async_groq_client(api_key=explicit_key_arg, timeout=timeout_s)
            if proxy_client is None:
                continue
            clients_to_try = [(None, proxy_client, True)]

        for cur_key, client, owns_client in clients_to_try:
            try:
                create_kwargs: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "response_format": {"type": "json_object"},
                    "temperature": 0.35,
                    "max_tokens": 2048,
                }
                if "gpt-oss" in model_name:
                    create_kwargs["reasoning_effort"] = "low"
                response = await asyncio.wait_for(
                    client.chat.completions.create(**create_kwargs),
                    timeout=timeout_s,
                )
                raw = response.choices[0].message.content or ""
                parsed_dict = _extract_json_object(raw)
                raw_nar = str(parsed_dict.get("narration") or "").strip() if isinstance(parsed_dict, dict) else ""
                if not raw_nar:
                    # One compact retry asking strictly for a non-empty spoken narration
                    compact_messages = [
                        {
                            "role": "system",
                            "content": "Return ONLY a JSON object with a non-empty 'narration' string (2-3 spoken sentences).",
                        },
                        {
                            "role": "user",
                            "content": f"Briefly explain this textbook block in plain spoken {norm_lang}:\n{block_json[:1200]}",
                        },
                    ]
                    retry_kwargs = dict(create_kwargs)
                    retry_kwargs["messages"] = compact_messages
                    retry_resp = await asyncio.wait_for(
                        client.chat.completions.create(**retry_kwargs),
                        timeout=timeout_s,
                    )
                    retry_raw = retry_resp.choices[0].message.content or ""
                    parsed_dict = _extract_json_object(retry_raw)
                validated = _TutorPayload.model_validate(parsed_dict)
                narration_text = _clean_spoken_text(validated.narration)
                if not narration_text:
                    raise ValueError("LLM returned empty narration.")
                if str(block.get("block_type") or "") == "diagram" and isinstance(block.get("diagram"), dict) and not (node_label or node_detail):
                    from api.app.verify.gate import verify_diagram_narration_consistency

                    tour_dicts = [
                        {"title": s.title, "narration": s.narration}
                        for s in (validated.tour_steps or [])
                    ]
                    audit = verify_diagram_narration_consistency(
                        block["diagram"], narration_text, tour_steps=tour_dicts
                    )
                    if not audit["ok"]:
                        issues = []
                        if audit["missing_labels"]:
                            issues.append(f"Omitted labels: {', '.join(audit['missing_labels'])}")
                        if audit["invented_claims"]:
                            issues.append(f"Unsupported claims: {'; '.join(audit['invented_claims'])}")
                        grounded_retry_messages = [
                            {
                                "role": "system",
                                "content": (
                                    "Return ONLY a JSON object with a grounded 'narration' string (3-5 spoken sentences). "
                                    "Describe ONLY labels, counts, directions, and symbols present in the provided diagram data. "
                                    "NEVER invent branch counts, extra +/- signs, or generic textbook templates."
                                ),
                            },
                            {
                                "role": "user",
                                "content": (
                                    f"Fix these grounding issues: {' | '.join(issues)}.\n"
                                    f"Rewrite in plain spoken {norm_lang} covering ALL labels and exact directions:\n"
                                    f"{block_json[:2200]}"
                                ),
                            },
                        ]
                        try:
                            retry_kwargs = dict(create_kwargs)
                            retry_kwargs["messages"] = grounded_retry_messages
                            retry_resp = await asyncio.wait_for(
                                client.chat.completions.create(**retry_kwargs),
                                timeout=timeout_s,
                            )
                            retry_parsed = _extract_json_object(retry_resp.choices[0].message.content or "")
                            retry_val = _TutorPayload.model_validate(retry_parsed)
                            retry_nar = _clean_spoken_text(retry_val.narration)
                            retry_tours = [
                                {"title": s.title, "narration": s.narration}
                                for s in (retry_val.tour_steps or [])
                            ]
                            retry_audit = verify_diagram_narration_consistency(
                                block["diagram"], retry_nar, tour_steps=retry_tours
                            )
                            if retry_audit["ok"] and retry_nar:
                                narration_text = retry_nar
                                validated = retry_val
                            else:
                                narration_text = fallback_text
                                validated.tour_steps = []
                        except Exception:  # noqa: BLE001
                            narration_text = fallback_text
                            validated.tour_steps = []
                key_concept = _clean_spoken_text(validated.key_concept)
                glossary_clean = [
                    {
                        "term": _clean_spoken_text(item.term),
                        "simple_meaning": _clean_spoken_text(item.simple_meaning),
                    }
                    for item in validated.glossary[:_MAX_GLOSSARY_ITEMS]
                    if item.term.strip() and item.simple_meaning.strip()
                ]
                tour_steps_clean = (
                    []
                    if (node_label or node_detail)
                    else _clean_tour_steps(validated.tour_steps, block, norm_lang)
                )
                result = NarrationResult(
                    cache_key=cache_key,
                    narration=narration_text,
                    key_concept=key_concept,
                    glossary=glossary_clean,
                    tour_steps=tour_steps_clean,
                    model=model_name,
                    lang=norm_lang,
                    style=norm_style,
                    cached=False,
                    fallback=False,
                )
                try:
                    _write_cache(cache_path, result)
                except Exception as cache_exc:  # noqa: BLE001
                    logger.warning("Failed to write tutor cache %s: %s", cache_key, cache_exc)
                return result
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if cur_key and is_pool_rotation_error(exc):
                    mark_key_error(cur_key, model_name, exc)
                    continue
                logger.warning("Tutor narration model %s failed (%s); trying fallback.", model_name, exc)
                break
            finally:
                if owns_client and hasattr(client, "close"):
                    try:
                        await client.close()
                    except Exception:  # noqa: BLE001
                        pass

    logger.warning("All tutor models failed (%s); falling back to deterministic text.", last_exc)
    return NarrationResult(
        cache_key=cache_key,
        narration=fallback_text,
        key_concept="",
        glossary=[],
        tour_steps=fallback_tour,
        model="fallback",
        lang=norm_lang,
        style=norm_style,
        cached=False,
        fallback=True,
    )


def narrate_block(**kwargs: Any) -> NarrationResult:
    """Synchronous convenience wrapper around narrate_block_async."""
    return asyncio.run(narrate_block_async(**kwargs))


async def narrate_page_async(
    *,
    blocks: list[dict[str, Any]],
    lang: str = "en",
    style: str = "teach",
    cache_dir: Path | str = DEFAULT_TUTOR_CACHE_DIR,
    groq_client: Any | None = None,
    api_key: str | None = None,
    primary_model: str | None = None,
    fallback_model: str | None = None,
    max_concurrency: int = 4,
    timeout_s: float = _PAGE_LESSON_TIMEOUT_S,
) -> dict[str, NarrationResult]:
    """Generate a coordinated whole-page lesson script in one LLM call (cached atomically)."""
    norm_lang = _normalize_lang(lang)
    norm_style = _normalize_style(style)
    cfg = get_settings()
    model_primary = primary_model or cfg.GROQ_TUTOR_MODEL
    model_fallback = fallback_model or cfg.GROQ_TUTOR_FALLBACK_MODEL
    resolved_key = (api_key if api_key is not None else cfg.GROQ_API_KEY).strip()
    cache_path = Path(cache_dir)

    results: dict[str, NarrationResult] = {}
    readable_blocks: list[tuple[str, dict[str, Any], str]] = []
    non_skipped_blocks: list[dict[str, Any]] = []

    for blk in blocks:
        bid = str(blk.get("block_id") or "")
        if not bid:
            continue
        if is_skippable_block(blk):
            results[bid] = NarrationResult(
                cache_key=f"skip-{bid}",
                narration="",
                key_concept="",
                glossary=[],
                model="skipped",
                lang=norm_lang,
                style=norm_style,
                cached=True,
                fallback=False,
                skipped=True,
            )
            continue
        non_skipped_blocks.append(blk)
        if _is_short_heading(blk, norm_lang):
            results[bid] = _make_heading_result(blk, norm_lang, norm_style)
            continue
        serialized = _serialize_block_for_prompt(blk, norm_lang)
        readable_blocks.append((bid, blk, serialized))

    if not readable_blocks:
        return results

    ordered_ids = [bid for bid, _blk, _ser in readable_blocks]
    serialized_list = [ser for _bid, _blk, ser in readable_blocks]
    page_cache_key = _compute_page_cache_key(
        model=model_primary,
        lang=norm_lang,
        style=norm_style,
        ordered_block_ids=ordered_ids,
        serialized_blocks=serialized_list,
    )

    cached_page = _read_page_cache(cache_path, page_cache_key, ordered_ids)
    if cached_page is not None:
        results.update(cached_page)
        return results

    page_context = build_page_context(non_skipped_blocks)
    generated: dict[str, NarrationResult] = {}
    used_model = model_primary

    from api.app.groq_pool import (
        available_keys,
        create_async_groq_client,
        get_configured_keys,
        get_groq_proxy_config,
        is_pool_rotation_error,
        mark_key_error,
    )

    explicit_key_arg = "" if (api_key is not None and not resolved_key) else (resolved_key or None)
    configured_keys = get_configured_keys(explicit_key=explicit_key_arg) if groq_client is None else []
    proxy_available = (
        groq_client is None
        and not configured_keys
        and explicit_key_arg != ""
        and get_groq_proxy_config() is not None
    )
    if groq_client is not None or configured_keys or proxy_available:
        messages = _build_page_lesson_messages(
            readable_blocks=readable_blocks,
            page_context=page_context,
            lang=norm_lang,
            style=norm_style,
        )
        models_to_try = [model_primary]
        if model_fallback and model_fallback != model_primary:
            models_to_try.append(model_fallback)

        last_exc: Exception | None = None
        for model_name in models_to_try:
            if generated:
                break
            if groq_client is not None:
                clients_to_try: list[tuple[str | None, Any, bool]] = [(None, groq_client, False)]
            elif configured_keys:
                pool_keys = available_keys(model_name, explicit_key=resolved_key or None)
                if not pool_keys:
                    logger.warning("All Groq keys cooling down for %s; trying next model.", model_name)
                    continue
                clients_to_try = [
                    (k, c, True)
                    for k in pool_keys
                    if (c := create_async_groq_client(api_key=k, timeout=timeout_s)) is not None
                ]
            else:
                proxy_client = create_async_groq_client(api_key=explicit_key_arg, timeout=timeout_s)
                if proxy_client is None:
                    continue
                clients_to_try = [(None, proxy_client, True)]

            for cur_key, client, owns_client in clients_to_try:
                try:
                    create_kwargs: dict[str, Any] = {
                        "model": model_name,
                        "messages": messages,
                        "response_format": {"type": "json_object"},
                        "temperature": 0.35,
                        "max_tokens": _PAGE_LESSON_MAX_TOKENS,
                    }
                    if "gpt-oss" in model_name:
                        create_kwargs["reasoning_effort"] = "low"
                    response = await asyncio.wait_for(
                        client.chat.completions.create(**create_kwargs),
                        timeout=timeout_s,
                    )
                    raw = response.choices[0].message.content or ""
                    parsed_dict = _extract_json_object(raw)
                    blocks_map = _extract_page_blocks_map(parsed_dict)
                    if not blocks_map:
                        raise ValueError("Whole-page lesson JSON missing 'blocks' entries.")

                    block_lookup = {bid: blk for bid, blk, _ser in readable_blocks}
                    used_model = model_name
                    for bid in ordered_ids:
                        entry = blocks_map.get(bid)
                        if not isinstance(entry, dict):
                            continue
                        try:
                            validated = _TutorPayload.model_validate(entry)
                        except Exception:  # noqa: BLE001
                            continue
                        narration_text = _clean_spoken_text(validated.narration)
                        if not narration_text:
                            continue
                        key_concept = _clean_spoken_text(validated.key_concept)
                        glossary_clean = [
                            {
                                "term": _clean_spoken_text(item.term),
                                "simple_meaning": _clean_spoken_text(item.simple_meaning),
                            }
                            for item in validated.glossary[:_MAX_GLOSSARY_ITEMS]
                            if item.term.strip() and item.simple_meaning.strip()
                        ]
                        tour_steps_clean = _clean_tour_steps(
                            validated.tour_steps,
                            block_lookup[bid],
                            norm_lang,
                        )
                        generated[bid] = NarrationResult(
                            cache_key=f"{page_cache_key}:{bid}",
                            narration=narration_text,
                            key_concept=key_concept,
                            glossary=glossary_clean,
                            tour_steps=tour_steps_clean,
                            model=model_name,
                            lang=norm_lang,
                            style=norm_style,
                            cached=False,
                            fallback=False,
                        )
                    if generated:
                        break
                    raise ValueError("Whole-page lesson returned no valid block narrations.")
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    if cur_key and is_pool_rotation_error(exc):
                        mark_key_error(cur_key, model_name, exc)
                        continue
                    logger.warning(
                        "Whole-page tutor narration model %s failed (%s); trying fallback.",
                        model_name,
                        exc,
                    )
                    break
                finally:
                    if owns_client and hasattr(client, "close"):
                        try:
                            await client.close()
                        except Exception:  # noqa: BLE001
                            pass
        if not generated and last_exc is not None:
            logger.warning(
                "Whole-page tutor narration failed across all models (%s); falling back per block.",
                last_exc,
            )

    results.update(generated)
    missing_blocks = [(bid, blk) for bid, blk, _ser in readable_blocks if bid not in generated]

    if missing_blocks:
        sem = asyncio.Semaphore(max(1, max_concurrency))

        async def _run_missing(bid: str, blk: dict[str, Any]) -> None:
            async with sem:
                res = await narrate_block_async(
                    block=blk,
                    page_context=page_context,
                    lang=norm_lang,
                    style=norm_style,
                    cache_dir=cache_path,
                    groq_client=groq_client,
                    api_key=api_key,
                    primary_model=primary_model,
                    fallback_model=fallback_model,
                    timeout_s=min(timeout_s, _DEFAULT_TIMEOUT_S),
                )
                results[bid] = res

        await asyncio.gather(*[_run_missing(bid, blk) for bid, blk in missing_blocks])

    # Only cache the whole-page script when every readable block was produced cleanly (no fallback).
    if all(
        bid in results and not results[bid].fallback and not results[bid].skipped
        for bid in ordered_ids
    ):
        try:
            _write_page_cache(
                cache_path,
                page_cache_key,
                model=used_model,
                lang=norm_lang,
                style=norm_style,
                results={bid: results[bid] for bid in ordered_ids},
            )
        except Exception as cache_exc:  # noqa: BLE001
            logger.warning("Failed to write page tutor cache %s: %s", page_cache_key, cache_exc)

    return results
