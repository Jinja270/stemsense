"""Pre-warm local `.cache/` for OpenStax demo chapters and Sentence-1 Kokoro TTS audio.

Usage:
    .venv\\Scripts\\python.exe scripts/prewarm_demo_cache.py --chapters all
    .venv\\Scripts\\python.exe scripts/prewarm_demo_cache.py --chapters openstax-wave-optics --include-tts-first-chunk
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

CHAPTER_DIR = ROOT / "data" / "openstax_chapters"
CACHE_DIR = ROOT / ".cache" / "demo_prewarm"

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


async def _prewarm_chapter(
    chapter: str,
    *,
    max_pages: int | None,
    cooldown_s: float,
    include_tts_first_chunk: bool,
) -> dict[str, object]:
    from api.app.pipeline import analyze_document

    pdf_path = CHAPTER_DIR / f"{chapter}.pdf"
    if not pdf_path.exists():
        return {"chapter": chapter, "status": "missing_pdf", "path": str(pdf_path)}

    pdf_bytes = pdf_path.read_bytes()
    t0 = time.perf_counter()
    doc = await analyze_document(
        pdf_bytes,
        pdf_path.name,
        max_pages=max_pages,
    )
    elapsed_ms = int((time.perf_counter() - t0) * 1000)

    out_dir = CACHE_DIR / chapter
    out_dir.mkdir(parents=True, exist_ok=True)
    for page in doc.pages:
        page_file = out_dir / f"page_{page.page_number:03d}_result.json"
        page_file.write_text(page.model_dump_json(indent=2), encoding="utf-8")

    tts_warmed = 0
    if include_tts_first_chunk:
        from api.app.tts.service import synthesize_speech

        for page in doc.pages:
            first_text = next(
                (
                    (b.text_en or (b.diagram.summary_en if b.diagram else "") or "").strip()
                    for b in page.blocks
                    if (b.text_en or (b.diagram.summary_en if b.diagram else "") or "").strip()
                ),
                "",
            )
            first_sentence = _extract_first_sentence(first_text)
            if not first_sentence:
                continue
            try:
                await asyncio.to_thread(
                    synthesize_speech,
                    text=first_sentence,
                    lang="en",
                    rate=1.0,
                )
                tts_warmed += 1
            except Exception as exc:
                print(f"  [warn] TTS prefetch failed for {chapter} p{page.page_number}: {exc}")

    if cooldown_s > 0:
        await asyncio.sleep(cooldown_s)

    return {
        "chapter": chapter,
        "status": "ok",
        "pages_cached": len(doc.pages),
        "blocks_total": sum(len(p.blocks) for p in doc.pages),
        "tts_first_chunks_warmed": tts_warmed,
        "elapsed_ms": elapsed_ms,
        "cache_dir": str(out_dir),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Pre-warm local .cache/ for OpenStax demo chapters.")
    parser.add_argument(
        "--chapters",
        default="all",
        help="Comma-separated chapter names or 'all' (default: all).",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=None,
        help="Optional cap on pages per chapter.",
    )
    parser.add_argument(
        "--cooldown",
        type=float,
        default=4.0,
        help="Cooldown in seconds between chapters (default: 4.0).",
    )
    parser.add_argument(
        "--include-tts-first-chunk",
        action="store_true",
        help="Also pre-synthesize Sentence-1 Kokoro TTS audio for each cached page.",
    )
    args = parser.parse_args(argv)

    chapters = _parse_chapters(args.chapters)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    summary: list[dict[str, object]] = []

    for chapter in chapters:
        print(f"[prewarm] {chapter} ...")
        result = asyncio.run(
            _prewarm_chapter(
                chapter,
                max_pages=args.max_pages,
                cooldown_s=args.cooldown,
                include_tts_first_chunk=args.include_tts_first_chunk,
            )
        )
        summary.append(result)
        print(f"[prewarm] {json.dumps(result)}")

    manifest = CACHE_DIR / "manifest.json"
    manifest.write_text(json.dumps({"chapters": summary}, indent=2), encoding="utf-8")
    print(f"[prewarm] wrote manifest: {manifest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
