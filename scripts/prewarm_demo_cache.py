"""Pre-warm bundled OpenStax sample artifacts for instant zero-latency hydration.

Generates per-chapter offline bundles under ``data/openstax_chapters/prewarmed/{sample_id}/``:
  - ``analysis.json`` (verified DocumentAnalysisResponse with sanitized filenames/URLs)
  - ``crops/`` (optimized PNGs for clean page and all region crops)
  - ``narrations_en.json`` (prewarmed EN whole-page + per-block tutor narrations & tours)
  - ``narrations_hi.json`` (prewarmed HI whole-page + per-block tutor narrations & tours)

Usage:
    .venv\\Scripts\\python.exe scripts/prewarm_demo_cache.py --chapters all
    .venv\\Scripts\\python.exe scripts/prewarm_demo_cache.py --chapters openstax-wave-optics --include-tts-first-chunk
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

PREWARM_DIR = ROOT / "data" / "openstax_chapters" / "prewarmed"

AVAILABLE_CHAPTERS = [
    "openstax-wave-optics",
    "openstax-dc-circuits",
    "openstax-quantum-mechanics",
    "openstax-calculus-integrals",
    "openstax-chem-vsepr-phase",
    "openstax-bio-central-dogma",
]


def _parse_chapters(raw: str) -> list[str]:
    if raw.strip().lower() == "all":
        return list(AVAILABLE_CHAPTERS)
    requested = [part.strip().removesuffix(".pdf") for part in raw.split(",") if part.strip()]
    unknown = [name for name in requested if name not in AVAILABLE_CHAPTERS]
    if unknown:
        raise SystemExit(
            f"Unknown chapter(s): {', '.join(unknown)}. Valid options: all, {', '.join(AVAILABLE_CHAPTERS)}"
        )
    return requested


def _extract_first_sentence(text: str) -> str:
    cleaned = " ".join(text.split()).strip()
    if not cleaned:
        return ""
    for sep in (". ", "? ", "! "):
        idx = cleaned.find(sep)
        if 8 <= idx <= 220:
            return cleaned[: idx + 1].strip()
    return cleaned[:220].strip()


def _optimize_png(src: Path, dst: Path, *, max_width: int, quantize_colors: int | None) -> int:
    """Write an optimized PNG from src to dst, keeping legibility crisp and size compact."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as img:
        work = img.convert("RGB") if img.mode not in ("RGB", "L", "P") else img.copy()
        if max_width > 0 and work.width > max_width:
            new_h = max(1, int(round(work.height * (max_width / work.width))))
            work = work.resize((max_width, new_h), Image.Resampling.LANCZOS)
        if quantize_colors is not None and work.mode == "RGB":
            # Adaptive palette keeps textbook diagrams, lines, and formulas crisp while shrinking ~3-6x.
            work = work.quantize(colors=quantize_colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        tmp = dst.with_suffix(".tmp.png")
        work.save(tmp, format="PNG", optimize=True, compress_level=9)
        os.replace(tmp, dst)
    # Keep original if optimized file somehow ended up larger.
    if dst.stat().st_size > src.stat().st_size and (max_width <= 0):
        shutil.copy2(src, dst)
    return dst.stat().st_size


def _assert_no_secrets_or_abs_paths(text: str, label: str) -> None:
    lowered = text.lower()
    if "gsk_" in text:
        raise RuntimeError(f"SECURITY CHECK FAILED: 'gsk_' substring leaked into {label}")
    if "c:\\users\\" in lowered or "c:/users/" in lowered:
        raise RuntimeError(f"PATH CHECK FAILED: local user path leaked into {label}")
    if "appdata\\local\\temp" in lowered or "appdata/local/temp" in lowered:
        raise RuntimeError(f"PATH CHECK FAILED: local temp path leaked into {label}")


def _sanitize_doc_for_bundle(doc: Any, sample_id: str) -> dict[str, Any]:
    """Strip ephemeral session paths & base64 payloads so analysis.json is portable and compact."""
    raw = doc.model_dump(mode="json")
    raw["session_id"] = f"prewarmed-{sample_id}"
    for page in raw.get("pages", []):
        clean_name = Path(page.get("clean_page_image_path") or "").name
        page["clean_page_image_path"] = clean_name
        page["clean_page_url"] = f"/api/v1/crops/{{SESSION_ID}}/{clean_name}" if clean_name else None
        for crop in page.get("crops", []):
            cname = Path(crop.get("image_path") or "").name
            crop["image_path"] = cname
            crop["crop_url"] = f"/api/v1/crops/{{SESSION_ID}}/{cname}" if cname else None
            crop["image_base64"] = None
        for blk in page.get("blocks", []):
            sc = blk.get("source_crop")
            if isinstance(sc, dict):
                cname = Path(sc.get("image_path") or "").name
                sc["image_path"] = cname
                sc["crop_url"] = f"/api/v1/crops/{{SESSION_ID}}/{cname}" if cname else None
                sc["image_base64"] = None
    return raw


def _copy_and_optimize_crops(
    src_session_dir: Path,
    sanitized_doc: dict[str, Any],
    crops_out_dir: Path,
    *,
    optimize_png: bool,
) -> tuple[int, int]:
    """Copy referenced clean page + crop PNGs into crops_out_dir and return (file_count, total_bytes)."""
    referenced: set[str] = set()
    clean_names: set[str] = set()
    for page in sanitized_doc.get("pages", []):
        cname = page.get("clean_page_image_path")
        if cname:
            referenced.add(cname)
            clean_names.add(cname)
        for crop in page.get("crops", []):
            fn = crop.get("image_path")
            if fn:
                referenced.add(fn)
        for blk in page.get("blocks", []):
            sc = blk.get("source_crop")
            if isinstance(sc, dict) and sc.get("image_path"):
                referenced.add(sc["image_path"])

    if crops_out_dir.exists():
        shutil.rmtree(crops_out_dir)
    crops_out_dir.mkdir(parents=True, exist_ok=True)

    total_bytes = 0
    written = 0
    for fname in sorted(referenced):
        src = src_session_dir / fname
        if not src.is_file():
            raise FileNotFoundError(f"Expected crop PNG missing in session dir: {src}")
        dst = crops_out_dir / fname
        if optimize_png:
            is_clean = fname in clean_names
            total_bytes += _optimize_png(
                src,
                dst,
                max_width=1400 if is_clean else 1200,
                quantize_colors=64 if is_clean else 96,
            )
        else:
            shutil.copy2(src, dst)
            total_bytes += dst.stat().st_size
        written += 1
    return written, total_bytes


async def _prewarm_narrations_for_lang(
    *,
    sample_id: str,
    block_dicts: list[dict[str, Any]],
    lang: str,
    style: str,
    cfg: Any,
    attempts: int = 2,
) -> dict[str, Any]:
    from api.app.tutor.narrator import (
        _CACHE_SCHEMA_VERSION,
        _compute_cache_key,
        _compute_page_cache_key,
        _is_short_heading,
        _serialize_block_for_prompt,
        build_page_context,
        is_skippable_block,
        narrate_page_async,
    )

    readable_blocks: list[tuple[str, dict[str, Any], str]] = []
    non_skipped_blocks: list[dict[str, Any]] = []
    for blk in block_dicts:
        bid = str(blk.get("block_id") or "")
        if not bid or is_skippable_block(blk):
            continue
        non_skipped_blocks.append(blk)
        if _is_short_heading(blk, lang):
            continue
        readable_blocks.append((bid, blk, _serialize_block_for_prompt(blk, lang)))

    ordered_ids = [bid for bid, _blk, _ser in readable_blocks]
    serialized_list = [ser for _bid, _blk, ser in readable_blocks]
    page_cache_key = _compute_page_cache_key(
        model=cfg.GROQ_TUTOR_MODEL,
        lang=lang,
        style=style,
        ordered_block_ids=ordered_ids,
        serialized_blocks=serialized_list,
    )
    page_context = build_page_context(non_skipped_blocks)

    with tempfile.TemporaryDirectory(prefix=f"stemsense_pw_{sample_id}_{lang}_") as tmp_dir_str:
        tmp_cache = Path(tmp_dir_str)
        results: dict[str, Any] = {}
        for attempt in range(1, attempts + 1):
            results = await narrate_page_async(
                blocks=block_dicts,
                lang=lang,
                style=style,
                cache_dir=tmp_cache,
                primary_model=cfg.GROQ_TUTOR_MODEL,
                fallback_model=cfg.GROQ_TUTOR_FALLBACK_MODEL,
            )
            missing_or_fallback = [
                bid
                for bid in ordered_ids
                if bid not in results or results[bid].fallback or not results[bid].narration.strip()
            ]
            if not missing_or_fallback:
                break
            print(
                f"  [warn] {sample_id} ({lang}) attempt {attempt}/{attempts}: "
                f"{len(missing_or_fallback)} block(s) fell back; retrying after cooldown..."
            )
            await asyncio.sleep(3.0 * attempt)

        page_blocks_payload: dict[str, dict[str, Any]] = {}
        block_entries: dict[str, dict[str, Any]] = {}
        fallback_count = 0
        tour_steps_total = 0

        for bid, blk, ser in readable_blocks:
            res = results.get(bid)
            if res is None:
                fallback_count += 1
                continue
            if res.fallback:
                fallback_count += 1
            tour_steps_total += len(res.tour_steps)
            page_blocks_payload[bid] = {
                "narration": res.narration,
                "key_concept": res.key_concept,
                "glossary": list(res.glossary),
                "tour_steps": list(res.tour_steps),
            }
            bkey = _compute_cache_key(
                model=cfg.GROQ_TUTOR_MODEL,
                lang=lang,
                style=style,
                block_json=ser,
                page_context=page_context,
                node_label=None,
                node_detail=None,
            )
            block_entries[bkey] = {
                "block_id": bid,
                "narration": res.narration,
                "key_concept": res.key_concept,
                "glossary": list(res.glossary),
                "tour_steps": list(res.tour_steps),
                "model": res.model or cfg.GROQ_TUTOR_MODEL,
                "lang": lang,
                "style": style,
            }

        used_model = next(
            (results[bid].model for bid in ordered_ids if bid in results and results[bid].model),
            cfg.GROQ_TUTOR_MODEL,
        )
        return {
            "sample_id": sample_id,
            "lang": lang,
            "style": style,
            "model": used_model,
            "cache_schema_version": _CACHE_SCHEMA_VERSION,
            "fallback_count": fallback_count,
            "readable_blocks": len(readable_blocks),
            "tour_steps_total": tour_steps_total,
            "page_cache_key": page_cache_key,
            "page_cache_entry": {
                "model": used_model,
                "lang": lang,
                "style": style,
                "blocks": page_blocks_payload,
            },
            "block_entries": block_entries,
        }


async def _prewarm_chapter(
    chapter: str,
    *,
    output_dir: Path,
    cooldown_s: float,
    include_tts_first_chunk: bool,
    optimize_png: bool,
    skip_existing: bool,
    narrations_only: bool,
) -> dict[str, Any]:
    from api.app.config import get_settings
    from api.app.pipeline import analyze_document, delete_session
    from api.app.samples import load_sample_pdf_bytes
    from api.app.schemas import DocumentAnalysisResponse

    cfg = get_settings()
    out_dir = output_dir / chapter
    analysis_path = out_dir / "analysis.json"
    crops_dir = out_dir / "crops"
    en_path = out_dir / "narrations_en.json"
    hi_path = out_dir / "narrations_hi.json"

    if skip_existing and analysis_path.is_file() and en_path.is_file() and hi_path.is_file():
        existing_bytes = sum(f.stat().st_size for f in out_dir.rglob("*") if f.is_file())
        return {
            "chapter": chapter,
            "status": "skipped_existing",
            "size_bytes": existing_bytes,
            "cache_dir": str(out_dir.relative_to(ROOT)),
        }

    t0 = time.perf_counter()
    if narrations_only and analysis_path.is_file():
        sanitized = json.loads(analysis_path.read_text(encoding="utf-8"))
        doc = DocumentAnalysisResponse.model_validate(sanitized)
        crop_count = sum(1 for f in crops_dir.glob("*.png")) if crops_dir.is_dir() else 0
        crop_bytes = sum(f.stat().st_size for f in crops_dir.glob("*.png")) if crops_dir.is_dir() else 0
        analyze_ms = 0
    else:
        filename, pdf_bytes = load_sample_pdf_bytes(chapter)
        doc = await analyze_document(pdf_bytes, filename, include_base64=False, settings_obj=cfg)
        analyze_ms = int((time.perf_counter() - t0) * 1000)

        sanitized = _sanitize_doc_for_bundle(doc, chapter)
        out_dir.mkdir(parents=True, exist_ok=True)
        session_dir = cfg.TEMP_DIR / doc.session_id
        try:
            crop_count, crop_bytes = _copy_and_optimize_crops(
                session_dir, sanitized, crops_dir, optimize_png=optimize_png
            )
        finally:
            try:
                delete_session(doc.session_id, settings_obj=cfg)
            except Exception:  # noqa: BLE001
                pass

        analysis_text = json.dumps(sanitized, ensure_ascii=False, indent=2)
        _assert_no_secrets_or_abs_paths(analysis_text, f"{chapter}/analysis.json")
        tmp_analysis = analysis_path.with_suffix(".tmp.json")
        tmp_analysis.write_text(analysis_text, encoding="utf-8")
        os.replace(tmp_analysis, analysis_path)

    page = sanitized["pages"][0]
    block_dicts: list[dict[str, Any]] = list(page.get("blocks", []))

    en_bundle = await _prewarm_narrations_for_lang(
        sample_id=chapter, block_dicts=block_dicts, lang="en", style="teach", cfg=cfg
    )
    en_text = json.dumps(en_bundle, ensure_ascii=False, indent=2)
    _assert_no_secrets_or_abs_paths(en_text, f"{chapter}/narrations_en.json")
    tmp_en = en_path.with_suffix(".tmp.json")
    tmp_en.write_text(en_text, encoding="utf-8")
    os.replace(tmp_en, en_path)

    hi_bundle = await _prewarm_narrations_for_lang(
        sample_id=chapter, block_dicts=block_dicts, lang="hi", style="teach", cfg=cfg
    )
    hi_text = json.dumps(hi_bundle, ensure_ascii=False, indent=2)
    _assert_no_secrets_or_abs_paths(hi_text, f"{chapter}/narrations_hi.json")
    tmp_hi = hi_path.with_suffix(".tmp.json")
    tmp_hi.write_text(hi_text, encoding="utf-8")
    os.replace(tmp_hi, hi_path)

    tts_warmed = 0
    if include_tts_first_chunk:
        from api.app.tts.engine import synthesize_speech_async

        for p in doc.pages:
            first_text = next(
                (
                    (b.text_en or (b.diagram.summary_en if b.diagram else "") or "").strip()
                    for b in p.blocks
                    if (b.text_en or (b.diagram.summary_en if b.diagram else "") or "").strip()
                ),
                "",
            )
            first_sentence = _extract_first_sentence(first_text)
            if not first_sentence:
                continue
            try:
                await synthesize_speech_async(text=first_sentence, lang="en", rate=1.0)
                tts_warmed += 1
            except Exception as exc:  # noqa: BLE001
                print(f"  [warn] TTS prefetch failed for {chapter} p{p.page_number}: {exc}")

    if cooldown_s > 0:
        await asyncio.sleep(cooldown_s)

    blocks_total = len(block_dicts)
    equations = sum(1 for b in block_dicts if b.get("block_type") == "equation")
    diagrams = sum(1 for b in block_dicts if b.get("block_type") == "diagram")
    tables = sum(1 for b in block_dicts if b.get("block_type") == "table")
    dir_bytes = sum(f.stat().st_size for f in out_dir.rglob("*") if f.is_file())
    elapsed_ms = int((time.perf_counter() - t0) * 1000)

    return {
        "chapter": chapter,
        "status": "ok",
        "analyze_ms": analyze_ms,
        "elapsed_ms": elapsed_ms,
        "blocks": blocks_total,
        "equations": equations,
        "diagrams": diagrams,
        "tables": tables,
        "crops": crop_count,
        "crops_kb": round(crop_bytes / 1024.0, 1),
        "total_kb": round(dir_bytes / 1024.0, 1),
        "en_readable": en_bundle["readable_blocks"],
        "en_fallbacks": en_bundle["fallback_count"],
        "en_tour_steps": en_bundle["tour_steps_total"],
        "hi_readable": hi_bundle["readable_blocks"],
        "hi_fallbacks": hi_bundle["fallback_count"],
        "hi_tour_steps": hi_bundle["tour_steps_total"],
        "tts_first_chunks_warmed": tts_warmed,
        "warnings": list(sanitized.get("warnings") or []),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Pre-warm bundled OpenStax chapters into data/openstax_chapters/prewarmed/."
    )
    parser.add_argument(
        "--chapters",
        default="all",
        help="Comma-separated chapter names or 'all' (default: all).",
    )
    parser.add_argument(
        "--output-dir",
        default=str(PREWARM_DIR),
        help="Output root for prewarmed bundles (default: data/openstax_chapters/prewarmed).",
    )
    parser.add_argument(
        "--cooldown",
        type=float,
        default=2.0,
        help="Cooldown in seconds between chapters (default: 2.0).",
    )
    parser.add_argument(
        "--include-tts-first-chunk",
        action="store_true",
        help="Also pre-synthesize Sentence-1 TTS audio for each cached page.",
    )
    parser.add_argument(
        "--no-optimize-png",
        action="store_true",
        help="Skip PNG resizing/quantization optimization.",
    )
    parser.add_argument(
        "--skip-existing",
        action="store_true",
        help="Skip chapters that already have analysis.json and narrations_{en,hi}.json.",
    )
    parser.add_argument(
        "--narrations-only",
        action="store_true",
        help="Reuse existing analysis.json/crops and regenerate only EN/HI narrations.",
    )
    args = parser.parse_args(argv)

    chapters = _parse_chapters(args.chapters)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    summary: list[dict[str, Any]] = []

    for chapter in chapters:
        print(f"[prewarm] {chapter} ...", flush=True)
        result = asyncio.run(
            _prewarm_chapter(
                chapter,
                output_dir=output_dir,
                cooldown_s=args.cooldown,
                include_tts_first_chunk=args.include_tts_first_chunk,
                optimize_png=not args.no_optimize_png,
                skip_existing=args.skip_existing,
                narrations_only=args.narrations_only,
            )
        )
        summary.append(result)
        print(f"[prewarm] {json.dumps(result)}", flush=True)

    total_kb = sum(float(item.get("total_kb", 0.0)) for item in summary)
    print(f"[prewarm] DONE: {len(summary)} chapter(s), total={total_kb / 1024.0:.2f} MB", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
