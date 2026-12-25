"""Concurrent Pass-1 extraction, JSON repair fallback, and Pass-2 completeness audit."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from api.app.config import get_settings
from api.app.extract.groq_client import GroqClient
from api.app.extract.prompts import build_pass1_messages, build_pass2_audit_messages
from api.app.schemas import (
    BlockType,
    DiagramData,
    DiagramNode,
    EquationData,
    PageBlock,
    RegionCrop,
    TableData,
)

logger = logging.getLogger(__name__)

TModel = TypeVar("TModel", bound=BaseModel)

_AUDIT_BLOCK_TYPES = frozenset(
    {BlockType.diagram, BlockType.table, BlockType.equation}
)

_MIN_TEXT_HINT_NON_SPACE = 8


def _is_devanagari_dominant(text: str) -> bool:
    """Return True when Devanagari letters outnumber Latin ASCII letters."""
    dev = sum(1 for ch in text if "\u0900" <= ch <= "\u097F")
    latin = sum(1 for ch in text if ("a" <= ch <= "z") or ("A" <= ch <= "Z"))
    return dev > 0 and dev >= latin


def _clean_text_hint(raw: str) -> str:
    """Normalize whitespace and drop immediate duplicate lines (faux-bold PDF text)."""
    cleaned_lines: list[str] = []
    for line in raw.splitlines():
        norm = " ".join(line.split())
        if not norm:
            continue
        if cleaned_lines and cleaned_lines[-1] == norm:
            continue
        cleaned_lines.append(norm)
    return "\n".join(cleaned_lines).strip()


def _text_hint_block(crop: RegionCrop) -> PageBlock | None:
    """Fast-path a plain PDF text block from PyMuPDF text_hint without calling VLM."""
    if crop.block_type != BlockType.text or not crop.text_hint:
        return None
    cleaned = _clean_text_hint(crop.text_hint)
    non_space = sum(1 for ch in cleaned if not ch.isspace())
    if non_space < _MIN_TEXT_HINT_NON_SPACE:
        return None
    if _is_devanagari_dominant(cleaned):
        payload = TextBlockPayload(text_en="", text_hi=cleaned)
    else:
        payload = TextBlockPayload(text_en=cleaned, text_hi="")
    return _build_page_block(crop, payload)


class TextBlockPayload(BaseModel):
    """Internal validation model for bilingual text block extractions."""

    text_en: str = ""
    text_hi: str = ""


_BLOCK_MODEL_MAP: dict[BlockType, type[BaseModel]] = {
    BlockType.diagram: DiagramData,
    BlockType.table: TableData,
    BlockType.equation: EquationData,
    BlockType.text: TextBlockPayload,
}


def extract_json_text(raw: str) -> str:
    """Strip reasoning tags, markdown fences, and surrounding prose to isolate JSON."""
    text = raw.strip()
    if "<think>" in text and "</think>" in text:
        end_idx = text.rfind("</think>")
        text = text[end_idx + len("</think>") :].strip()

    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()

    if not text.startswith("{"):
        first = text.find("{")
        last = text.rfind("}")
        if first != -1 and last != -1 and last > first:
            text = text[first : last + 1]
    return text


def parse_and_validate(raw_output: str, model_cls: type[TModel]) -> TModel:
    """Parse raw JSON text and validate against a Pydantic v2 model."""
    cleaned = extract_json_text(raw_output)
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError(f"Expected JSON object for {model_cls.__name__}, got {type(data).__name__}.")
    return model_cls.model_validate(data)


async def _parse_with_repair(
    raw_output: str,
    model_cls: type[TModel],
    client: Any,
) -> TModel:
    try:
        return parse_and_validate(raw_output, model_cls)
    except (json.JSONDecodeError, ValidationError, ValueError) as exc:
        logger.info(
            "Pass-1 output failed validation for %s (%s); invoking repair model.",
            model_cls.__name__,
            exc,
        )
        repaired_raw = await client.repair_json(
            raw_output=raw_output,
            target_model=model_cls,
            error_message=str(exc),
        )
        return parse_and_validate(repaired_raw, model_cls)


def _pass1_image_paths(
    page_clean_path: str | Path,
    crop: RegionCrop,
    *,
    page_is_large: bool = False,
) -> list[str]:
    # On real 300-DPI textbook pages, equation crops are self-contained; skipping the
    # giant full-page context image cuts Vision ITPM tokens ~5-8x to avoid 429 breakers.
    if crop.block_type == BlockType.equation and page_is_large:
        return [crop.image_path]
    clean_str = str(page_clean_path) if page_clean_path else ""
    if clean_str:
        return [clean_str, crop.image_path]
    return [crop.image_path]


def sanitize_diagram_data(diagram: DiagramData, caption_text: str | None = None) -> DiagramData:
    """Repair dangling graph edges and synthesize a fallback summary when Vision omits it."""
    nodes = list(diagram.nodes)
    node_ids = {n.id.strip() for n in nodes if n.id and n.id.strip()}
    comp_ids = {c.id.strip() for c in diagram.components if c.id and c.id.strip()}
    valid_ids = node_ids | comp_ids

    clean_edges = []
    auto_added: list[str] = []
    dropped_edges = 0
    for edge in diagram.edges:
        src = (edge.source or "").strip()
        tgt = (edge.target or "").strip()
        if not src or not tgt:
            dropped_edges += 1
            continue
        for endpoint in (src, tgt):
            if endpoint not in valid_ids:
                if len(endpoint) <= 40:
                    nodes.append(DiagramNode(id=endpoint, label=endpoint))
                    valid_ids.add(endpoint)
                    auto_added.append(endpoint)
                else:
                    dropped_edges += 1
                    src = ""
                    break
        if src:
            clean_edges.append(edge)

    clean_conns = []
    for conn in diagram.connections:
        src = (conn.source or "").strip()
        tgt = (conn.target or "").strip()
        if not src or not tgt:
            dropped_edges += 1
            continue
        for endpoint in (src, tgt):
            if endpoint not in valid_ids and len(endpoint) <= 40:
                nodes.append(DiagramNode(id=endpoint, label=endpoint))
                valid_ids.add(endpoint)
                auto_added.append(endpoint)
        if src in valid_ids and tgt in valid_ids:
            clean_conns.append(conn)
        else:
            dropped_edges += 1

    if auto_added or dropped_edges:
        logger.warning(
            "Sanitized diagram graph: auto-added %d node(s) %s, dropped %d invalid edge(s).",
            len(auto_added),
            auto_added[:6],
            dropped_edges,
        )

    has_entities = bool(
        nodes or diagram.components or diagram.labels or diagram.axes or diagram.curves
    )
    summary_en = (diagram.summary_en or "").strip()
    if not summary_en and has_entities:
        parts: list[str] = []
        head = (caption_text or diagram.title or "").strip()
        if head:
            parts.append(head)
        labels = [
            str(item.label).strip()
            for item in [*nodes, *diagram.components]
            if (getattr(item, "label", None) or "").strip()
        ]
        if not labels and diagram.labels:
            labels = [lbl.strip() for lbl in diagram.labels if lbl and lbl.strip()]
        if labels:
            deduped = list(dict.fromkeys(labels))[:6]
            parts.append(f"Labeled elements: {', '.join(deduped)}.")
        elif diagram.curves:
            curve_names = [c.label.strip() for c in diagram.curves if c.label and c.label.strip()][:4]
            if curve_names:
                parts.append(f"Curves plotted: {', '.join(curve_names)}.")
            else:
                parts.append(f"Plot with {len(diagram.curves)} curve(s).")
        if parts:
            summary_en = " — ".join(parts) if len(parts) > 1 else parts[0]

    return diagram.model_copy(
        update={
            "nodes": nodes,
            "edges": clean_edges,
            "connections": clean_conns,
            "summary_en": summary_en,
        }
    )


def _build_page_block(crop: RegionCrop, validated: BaseModel) -> PageBlock:
    common: dict[str, Any] = {
        "block_id": f"blk_{crop.region_id}",
        "page_number": crop.page_number,
        "order_index": crop.order_index,
        "block_type": crop.block_type,
        "source_crop": crop,
    }
    if isinstance(validated, DiagramData):
        return PageBlock(**common, diagram=sanitize_diagram_data(validated, crop.caption_text))
    if isinstance(validated, TableData):
        return PageBlock(**common, table=validated)
    if isinstance(validated, EquationData):
        return PageBlock(**common, equation=validated)
    if isinstance(validated, TextBlockPayload):
        return PageBlock(
            **common,
            text_en=validated.text_en,
            text_hi=validated.text_hi,
        )
    raise TypeError(f"Unsupported validated payload type: {type(validated).__name__}")


def _compact_caption_title(caption: str | None, max_len: int = 80) -> str:
    """Turn a potentially multi-line figure caption into a concise single-line title."""
    if not caption:
        return "Untitled figure"
    collapsed = " ".join(caption.split()).strip()
    if not collapsed:
        return "Untitled figure"
    if len(collapsed) <= max_len:
        return collapsed
    for sep in (". ", "; ", ": "):
        idx = collapsed.find(sep)
        if 12 <= idx <= max_len:
            return collapsed[:idx].strip()
    clipped = collapsed[:max_len].rsplit(" ", 1)[0].strip()
    return f"{clipped}…" if clipped else f"{collapsed[:max_len]}…"


def _build_fallback_block(crop: RegionCrop, exc: Exception) -> PageBlock:
    """Return a degraded PageBlock preserving the 300-DPI crop when extraction fails."""
    caption = (crop.caption_text or "").strip()
    hint = _clean_text_hint(crop.text_hint or "")
    default_msg = {
        BlockType.diagram: "This figure could not be read automatically.",
        BlockType.table: "This table could not be read automatically.",
        BlockType.equation: "This equation could not be read automatically.",
    }.get(crop.block_type, "This section could not be read automatically.")
    fallback_note = caption or hint or default_msg
    logger.debug("Fallback block for %s (%s): %s", crop.region_id, type(exc).__name__, exc)
    common: dict[str, Any] = {
        "block_id": f"blk_{crop.region_id}",
        "page_number": crop.page_number,
        "order_index": crop.order_index,
        "block_type": crop.block_type,
        "source_crop": crop,
    }
    if crop.block_type == BlockType.diagram:
        return PageBlock(
            **common,
            diagram=DiagramData(
                diagram_type="other",
                title=_compact_caption_title(caption),
                summary_en=fallback_note,
                summary_hi="यह चित्र स्वतः पढ़ा नहीं जा सका।",
            ),
        )
    if crop.block_type == BlockType.table:
        headers: list[str] = []
        rows: list[list[str]] = []
        notes: list[str] = []
        summary_en = fallback_note
        summary_hi = "यह तालिका स्वतः पढ़ी नहीं जा सकी।"
        if crop.table_hint_rows and len(crop.table_hint_rows) >= 2:
            headers = [str(c).strip() for c in crop.table_hint_rows[0]]
            col_count = len(headers)
            for raw_r in crop.table_hint_rows[1:]:
                padded = [str(c).strip() for c in raw_r[:col_count]]
                while len(padded) < col_count:
                    padded.append("")
                rows.append(padded)
            notes.append("Extracted directly from embedded PDF table structure.")
            summary_en = caption or (
                f"Table with {len(headers)} columns ({', '.join(h for h in headers[:6] if h)}) "
                f"and {len(rows)} rows."
            )
            summary_hi = (
                f"{len(headers)} स्तंभों ({', '.join(h for h in headers[:6] if h)}) "
                f"और {len(rows)} पंक्तियों वाली तालिका।"
            )
        else:
            notes.append("Automated visual extraction was unavailable for this table.")
        return PageBlock(
            **common,
            table=TableData(
                headers=headers,
                rows=rows,
                notes=notes,
                summary_en=summary_en,
                summary_hi=summary_hi,
            ),
        )
    if crop.block_type == BlockType.equation:
        return PageBlock(
            **common,
            equation=EquationData(
                latex="",
                domain="other",
                spoken_en=fallback_note,
                spoken_hi="यह समीकरण स्वतः पढ़ा नहीं जा सका।",
            ),
        )
    return PageBlock(
        **common,
        text_en=fallback_note,
        text_hi="",
    )


def _is_pool_exhausted_error(exc: Exception) -> bool:
    """Return True when all Groq keys are exhausted or cooling down for this page."""
    msg = str(exc).lower()
    return (
        "cooling down" in msg
        or "all configured groq api keys" in msg
        or "rate_limit_exceeded" in msg
        or "tokens per day" in msg
        or "requests per day" in msg
    )


async def extract_region_block(
    page_clean_path: str | Path,
    crop: RegionCrop,
    client: Any,
    semaphore: asyncio.Semaphore,
    enable_pass2_audit: bool = True,
    *,
    circuit_breaker: dict[str, Any] | None = None,
    page_is_large: bool | None = None,
) -> PageBlock:
    """Extract, validate/repair, and optionally Pass-2 audit a single RegionCrop."""
    fast_block = _text_hint_block(crop)
    if fast_block is not None:
        logger.debug(
            "Fast-pathed text region %s from PyMuPDF text_hint (%d chars).",
            crop.region_id,
            len(crop.text_hint or ""),
        )
        return fast_block

    if circuit_breaker and circuit_breaker.get("open"):
        return _build_fallback_block(crop, circuit_breaker["exc"])

    model_cls = _BLOCK_MODEL_MAP[crop.block_type]

    async with semaphore:
        if circuit_breaker and circuit_breaker.get("open"):
            return _build_fallback_block(crop, circuit_breaker["exc"])
        try:
            pass1_messages = build_pass1_messages(
                block_type=crop.block_type,
                caption_text=crop.caption_text,
            )
            pass1_raw = await client.chat_vision_json(
                messages=pass1_messages,
                image_paths=_pass1_image_paths(
                    page_clean_path,
                    crop,
                    page_is_large=bool(page_is_large),
                ),
            )
            validated = await _parse_with_repair(pass1_raw, model_cls, client)
        except Exception as exc:  # noqa: BLE001
            if circuit_breaker is not None and _is_pool_exhausted_error(exc):
                circuit_breaker["open"] = True
                circuit_breaker["exc"] = exc
                logger.warning(
                    "Opening per-page Vision circuit breaker after %s (%s).",
                    crop.region_id,
                    type(exc).__name__,
                )
            else:
                logger.warning(
                    "Pass-1 extraction failed for region %s (%s); keeping crop fallback.",
                    crop.region_id,
                    exc,
                )
            return _build_fallback_block(crop, exc)

        # Skip Pass-2 VLM audit on tiny icons/logos from full 300-DPI textbook pages to save API quota.
        is_tiny_icon = False
        if crop.image_width < 220 and crop.image_height < 220:
            if page_is_large is not None:
                is_tiny_icon = page_is_large
            elif page_clean_path:
                try:
                    from PIL import Image

                    with Image.open(page_clean_path) as full_img:
                        is_tiny_icon = full_img.width * full_img.height >= 1_000_000
                except Exception:  # noqa: BLE001
                    is_tiny_icon = False

        should_audit = enable_pass2_audit and crop.block_type in _AUDIT_BLOCK_TYPES and not is_tiny_icon
        if should_audit:
            audit_messages = build_pass2_audit_messages(
                block_type=crop.block_type,
                pass1_json=validated.model_dump_json(indent=2),
                caption_text=crop.caption_text,
            )
            try:
                pass2_raw = await client.chat_vision_json(
                    messages=audit_messages,
                    image_paths=[crop.image_path],
                )
                validated = await _parse_with_repair(pass2_raw, model_cls, client)
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Pass-2 audit failed for region %s (%s); keeping valid Pass-1 output.",
                    crop.region_id,
                    exc,
                )

    return _build_page_block(crop, validated)


async def extract_page_blocks(
    page_clean_path: str | Path,
    crops: list[RegionCrop],
    client: Any | None = None,
    max_concurrency: int | None = None,
    enable_pass2_audit: bool = True,
) -> list[PageBlock]:
    """Run bounded-concurrent Pass-1 + Pass-2 extraction and return ordered PageBlocks."""
    if not crops:
        return []

    cfg = get_settings()
    active_client = client
    if active_client is None:
        active_client = GroqClient(
            api_key=cfg.GROQ_API_KEY,
            vision_model=cfg.GROQ_VISION_MODEL,
            repair_model=cfg.GROQ_REPAIR_MODEL,
        )

    concurrency = max(1, max_concurrency if max_concurrency is not None else min(2, cfg.MAX_CONCURRENT_EXTRACTIONS))
    semaphore = asyncio.Semaphore(concurrency)
    circuit_breaker: dict[str, Any] = {"open": False, "exc": None}

    page_is_large: bool | None = None
    if page_clean_path:
        try:
            from PIL import Image

            with Image.open(page_clean_path) as full_img:
                page_is_large = full_img.width * full_img.height >= 1_000_000
        except Exception:  # noqa: BLE001
            page_is_large = False

    tasks = [
        extract_region_block(
            page_clean_path=page_clean_path,
            crop=crop,
            client=active_client,
            semaphore=semaphore,
            enable_pass2_audit=enable_pass2_audit,
            circuit_breaker=circuit_breaker,
            page_is_large=page_is_large,
        )
        for crop in crops
    ]
    blocks = list(await asyncio.gather(*tasks))
    blocks.sort(key=lambda blk: (blk.page_number, blk.order_index))
    return blocks
