#!/usr/bin/env python3
"""End-to-end stress test on the hardest figure-dense page of each of the 6
sliced OpenStax chapters through STEMSense's real pipeline:
  layout detection -> 300-DPI cropping -> Groq VLM extraction ->
  3-tier verification gate -> Teacher Mode narration & Guided Diagram Tour.

Saves 300-DPI crops to tmp/openstax_stress_crops/ (gitignored) and writes a
detailed report to reports/openstax_stress_test.md.
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
import shutil
import sys
import time
from typing import Any

import pymupdf

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from api.app.config import get_settings
from api.app.pipeline import analyze_document
from api.app.tutor.narrator import narrate_page_async

CHAPTER_DIR = ROOT_DIR / "data" / "openstax_chapters"
MANIFEST_PATH = CHAPTER_DIR / "manifest.json"
CROPS_OUT_DIR = ROOT_DIR / "tmp" / "openstax_stress_crops"
REPORT_PATH = ROOT_DIR / "reports" / "openstax_stress_test.md"


def _slice_single_page(pdf_path: Path, page_index: int) -> tuple[bytes, int, int]:
    src = pymupdf.open(pdf_path)
    try:
        idx = max(0, min(page_index, len(src) - 1))
        p = src[idx]
        n_images = len(p.get_images(full=False))
        n_drawings = len(p.get_drawings())
        one = pymupdf.open()
        try:
            one.insert_pdf(src, from_page=idx, to_page=idx)
            return one.tobytes(), n_images, n_drawings
        finally:
            one.close()
    finally:
        src.close()


def _copy_crops(session_id: str, sample_id: str, temp_dir: Path) -> list[str]:
    src_dir = temp_dir / session_id
    if not src_dir.is_dir():
        return []
    dest_dir = CROPS_OUT_DIR / sample_id
    if dest_dir.exists():
        shutil.rmtree(dest_dir, ignore_errors=True)
    dest_dir.mkdir(parents=True, exist_ok=True)
    copied: list[str] = []
    for png in sorted(src_dir.glob("*.png")):
        shutil.copy2(png, dest_dir / png.name)
        copied.append(str((dest_dir / png.name).relative_to(ROOT_DIR)).replace("\\", "/"))
    return copied


def _verification_counts(blocks: list[dict[str, Any]]) -> tuple[int, int, list[str]]:
    passed = 0
    flagged = 0
    notes: list[str] = []
    for b in blocks:
        v = b.get("verification") or {}
        if not isinstance(v, dict):
            continue
        tier_passed = int(v.get("tier_passed") or 0)
        warnings_en = v.get("warnings_en") or []
        valid_syntax = v.get("valid_syntax", True)
        structural_valid = v.get("structural_valid", True)
        valid_symbolic = v.get("valid_symbolic")
        confidence = str(getattr(v.get("confidence"), "value", v.get("confidence")) or "").lower()
        bid = str(b.get("block_id") or "")
        btype = str(getattr(b.get("block_type"), "value", b.get("block_type")) or "")
        has_flag = (
            not valid_syntax
            or not structural_valid
            or valid_symbolic is False
            or bool(warnings_en)
            or confidence in {"low", "needs_review"}
        )
        if has_flag:
            flagged += 1
            reason = "; ".join(str(w) for w in warnings_en[:2]) if warnings_en else f"tier_passed={tier_passed}, confidence={confidence or 'n/a'}"
            notes.append(f"`{bid}` ({btype}, T{tier_passed}): {reason[:180]}")
        elif tier_passed >= 1:
            passed += 1
    return passed, flagged, notes


async def _run_chapter(entry: dict[str, Any]) -> dict[str, Any]:
    cfg = get_settings()
    sample_id = str(entry["sample_id"])
    title = str(entry["title"])
    pdf_path = ROOT_DIR / str(entry["pdf_path"])
    hardest_idx = int(entry.get("hardest_page_index") or 0)
    hardest_src_page = int(entry.get("hardest_source_page") or (hardest_idx + 1))

    pdf_bytes, raw_imgs, raw_draws = _slice_single_page(pdf_path, hardest_idx)
    print(
        f"[stress] {sample_id} (slice p.{hardest_idx + 1}, orig p.{hardest_src_page}, "
        f"imgs={raw_imgs}, draws={raw_draws})...",
        flush=True,
    )

    t0 = time.perf_counter()
    doc_resp = await analyze_document(
        file_bytes=pdf_bytes,
        filename=f"{sample_id}_p{hardest_idx + 1}.pdf",
        include_base64=False,
        settings_obj=cfg,
    )
    elapsed_analyze = time.perf_counter() - t0

    copied_crops = _copy_crops(doc_resp.session_id, sample_id, cfg.TEMP_DIR)

    page = doc_resp.pages[0] if doc_resp.pages else None
    blocks = [b.model_dump() for b in page.blocks] if page else []
    diag_blocks = [
        b for b in blocks
        if str(getattr(b.get("block_type"), "value", b.get("block_type")) or "").lower()
        in {"diagram", "figure", "chart", "image", "circuit"}
    ]
    eq_blocks = [
        b for b in blocks
        if str(getattr(b.get("block_type"), "value", b.get("block_type")) or "").lower()
        in {"equation", "formula"}
    ]
    passed, flagged, ver_notes = _verification_counts(blocks)

    t1 = time.perf_counter()
    narrations: dict[str, Any] = {}
    narrate_error = ""
    if blocks:
        try:
            narrations = await narrate_page_async(
                blocks=blocks,
                lang="en",
                style="teach",
            )
        except Exception as exc:
            narrate_error = f"{type(exc).__name__}: {exc}"
    elapsed_narrate = time.perf_counter() - t1

    # Choose the richest diagram block (fallback to first block)
    target_block = None
    if diag_blocks:
        target_block = max(
            diag_blocks,
            key=lambda b: len(str((b.get("diagram") or {}).get("summary_en") or b.get("text_en") or "")),
        )
    elif blocks:
        target_block = blocks[0]

    tour_overview = ""
    tour_steps: list[dict[str, str]] = []
    teacher_text = ""
    target_id = ""
    target_type = ""
    if target_block is not None:
        target_id = str(target_block.get("block_id") or "")
        target_type = str(getattr(target_block.get("block_type"), "value", target_block.get("block_type")) or "")
        nar = narrations.get(target_id)
        if nar is not None:
            teacher_text = str(getattr(nar, "narration", "") or "").strip()
            tour_overview = str(getattr(nar, "key_concept", "") or "").strip()
            if not tour_overview:
                diag_summary = str((target_block.get("diagram") or {}).get("summary_en") or "").strip()
                tour_overview = diag_summary
            raw_steps = getattr(nar, "tour_steps", None) or []
            for st in raw_steps[:3]:
                if isinstance(st, dict):
                    tour_steps.append(
                        {
                            "region": str(st.get("title") or st.get("region") or ""),
                            "text": str(st.get("narration") or st.get("text") or ""),
                        }
                    )
                else:
                    tour_steps.append(
                        {
                            "region": str(getattr(st, "title", "") or getattr(st, "region", "")),
                            "text": str(getattr(st, "narration", "") or getattr(st, "text", "")),
                        }
                    )

    edge_cases: list[str] = list(ver_notes)
    if (raw_imgs > 0 or raw_draws > 30) and len(diag_blocks) == 0:
        edge_cases.append(
            f"Missed visual content: raw PDF had {raw_imgs} images and {raw_draws} vector drawings, "
            "but 0 diagram blocks were detected."
        )
    if narrate_error:
        edge_cases.append(f"Narration error: {narrate_error}")
    for w in doc_resp.warnings:
        edge_cases.append(f"Pipeline warning: {w}")

    total_latency = round(elapsed_analyze + elapsed_narrate, 2)
    print(
        f"  -> done in {total_latency:.2f}s | diagrams={len(diag_blocks)} eqs={len(eq_blocks)} "
        f"| verify pass={passed} flag={flagged} | crops={len(copied_crops)}",
        flush=True,
    )

    return {
        "sample_id": sample_id,
        "title": title,
        "slice_page": hardest_idx + 1,
        "orig_page": hardest_src_page,
        "raw_images": raw_imgs,
        "raw_drawings": raw_draws,
        "diagrams_detected": len(diag_blocks),
        "equations_detected": len(eq_blocks),
        "total_blocks": len(blocks),
        "verify_passed": passed,
        "verify_flagged": flagged,
        "latency_s": total_latency,
        "analyze_s": round(elapsed_analyze, 2),
        "narrate_s": round(elapsed_narrate, 2),
        "crops": copied_crops,
        "target_id": target_id,
        "target_type": target_type,
        "tour_overview": tour_overview,
        "tour_steps": tour_steps,
        "teacher_text": teacher_text,
        "edge_cases": edge_cases,
    }


def _render_report(results: list[dict[str, Any]]) -> str:
    lines: list[str] = [
        "# OpenStax Complex-Textbook Stress Test Report",
        "",
        "Tested the single hardest figure-dense page from each of the 6 sliced OpenStax chapters",
        "through STEMSense's live pipeline (layout detection -> 300-DPI cropping -> Groq VLM",
        "extraction -> 3-tier verification gate -> Teacher Mode narration & Guided Diagram Tour).",
        "",
        "## 1. Per-Chapter Summary Table",
        "",
        "| Chapter | Page | Raw PDF Images / Vector Drawings | Diagrams Detected | Equations Detected | Tier 1-3 Pass / Flagged | Latency (s) |",
        "| --- | --- | --- | ---: | ---: | --- | ---: |",
    ]
    for r in results:
        lines.append(
            f"| {r['title']} | Slice p.{r['slice_page']} (orig p.{r['orig_page']}) "
            f"| {r['raw_images']} img / {r['raw_drawings']} vec "
            f"| {r['diagrams_detected']} | {r['equations_detected']} "
            f"| {r['verify_passed']} pass / {r['verify_flagged']} flagged "
            f"| {r['latency_s']:.2f} |"
        )

    lines.extend(["", "## 2. Sample Explanations (Guided Tour + Teacher Mode)", ""])
    for r in results:
        lines.append(f"### {r['title']} (`{r['sample_id']}`, orig p.{r['orig_page']})")
        lines.append(
            f"- **Target block:** `{r['target_id'] or 'none'}` (`{r['target_type'] or 'n/a'}`) "
            f"| **Crops saved:** {len(r['crops'])}"
        )
        if r["crops"]:
            lines.append(f"- **Crop paths:** {', '.join(f'`{c}`' for c in r['crops'][:4])}")
        lines.append("")
        lines.append("**Guided Diagram Tour (overview + first 3 steps):**")
        if r["tour_overview"]:
            lines.append(f"- Overview: {r['tour_overview']}")
        else:
            lines.append("- Overview: _(none returned)_")
        if r["tour_steps"]:
            for i, st in enumerate(r["tour_steps"], start=1):
                region = st["region"] or f"Step {i}"
                lines.append(f"  {i}. **{region}:** {st['text']}")
        else:
            lines.append("  - _(no spatial tour steps produced)_")
        lines.append("")
        lines.append("**Teacher Mode Explanation:**")
        lines.append(f"> {r['teacher_text'] or '_(empty)_'}")
        lines.append("")

    lines.extend(["## 3. Failures / Edge Cases Found", ""])
    any_issue = False
    for r in results:
        if not r["edge_cases"]:
            continue
        any_issue = True
        lines.append(f"### {r['title']} (`{r['sample_id']}`)")
        for issue in r["edge_cases"]:
            lines.append(f"- {issue}")
        lines.append("")
    if not any_issue:
        lines.append("- No failures, missed diagrams, or verification flags recorded.")

    return "\n".join(lines).rstrip() + "\n"


async def main_async(cooldown_s: float = 4.0) -> int:
    if not MANIFEST_PATH.is_file():
        print(f"Manifest not found: {MANIFEST_PATH}. Run scripts/fetch_openstax_samples.py first.")
        return 1

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    chapters = manifest.get("chapters") or []
    if not chapters:
        print("Manifest contains no chapters.")
        return 1

    CROPS_OUT_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)

    results: list[dict[str, Any]] = []
    for idx, entry in enumerate(chapters):
        if idx > 0 and cooldown_s > 0:
            print(f"[cooldown] sleeping {cooldown_s:.1f}s before next chapter...", flush=True)
            await asyncio.sleep(cooldown_s)
        try:
            res = await _run_chapter(entry)
        except Exception as exc:
            print(f"  [ERROR] {entry.get('sample_id')}: {type(exc).__name__}: {exc}", flush=True)
            res = {
                "sample_id": entry.get("sample_id", "unknown"),
                "title": entry.get("title", "unknown"),
                "slice_page": int(entry.get("hardest_page_index", 0)) + 1,
                "orig_page": int(entry.get("hardest_source_page", 1)),
                "raw_images": int(entry.get("hardest_images", 0)),
                "raw_drawings": int(entry.get("hardest_drawings", 0)),
                "diagrams_detected": 0,
                "equations_detected": 0,
                "total_blocks": 0,
                "verify_passed": 0,
                "verify_flagged": 1,
                "latency_s": 0.0,
                "analyze_s": 0.0,
                "narrate_s": 0.0,
                "crops": [],
                "target_id": "",
                "target_type": "",
                "tour_overview": "",
                "tour_steps": [],
                "teacher_text": "",
                "edge_cases": [f"Fatal pipeline error: {type(exc).__name__}: {exc}"],
            }
        results.append(res)

    report = _render_report(results)
    REPORT_PATH.write_text(report, encoding="utf-8")
    print(f"\nWrote stress test report: {REPORT_PATH}", flush=True)
    print(f"Saved 300-DPI crops under: {CROPS_OUT_DIR}", flush=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Stress test STEMSense on sliced OpenStax chapters")
    parser.add_argument(
        "--cooldown",
        type=float,
        default=4.0,
        help="Seconds to pause between sequential chapters (default: 4.0)",
    )
    args = parser.parse_args()
    return asyncio.run(main_async(cooldown_s=max(0.0, args.cooldown)))


if __name__ == "__main__":
    raise SystemExit(main())
