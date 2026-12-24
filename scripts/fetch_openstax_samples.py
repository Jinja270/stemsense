#!/usr/bin/env python3
"""Download OpenStax textbooks (cached in data/openstax_raw/) and slice 6 complex,
figure-dense 6-8 page STEM chapter excerpts into data/openstax_chapters/.

Only the compact sliced excerpts are kept for runtime/library use; the raw full
PDFs are gitignored.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
from pathlib import Path
import sys
import urllib.request
from typing import Any

import pymupdf

ROOT_DIR = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT_DIR / "data" / "openstax_raw"
OUT_DIR = ROOT_DIR / "data" / "openstax_chapters"
MANIFEST_PATH = OUT_DIR / "manifest.json"
CMS_API_BASE = (
    "https://openstax.org/apps/cms/api/v2/pages/"
    "?type=books.Book&fields=high_resolution_pdf_url,low_resolution_pdf_url,title,slug&slug="
)
ASSET_BASE = "https://assets.openstax.org/oscms-prodcms/media/documents/"


@dataclass(frozen=True)
class ChapterSpec:
    sample_id: str
    title: str
    book_title: str
    slug: str
    fallback_pdf: str
    subject: str
    grade: str
    keywords: tuple[str, ...]
    feature_tags: tuple[str, ...]
    highlight: str
    slice_len: int = 7
    min_page_frac: float = 0.05
    max_page_frac: float = 0.90


CHAPTER_SPECS: tuple[ChapterSpec, ...] = (
    ChapterSpec(
        sample_id="openstax-wave-optics",
        title="Wave Optics: Interference & Diffraction",
        book_title="University Physics Vol. 3",
        slug="university-physics-volume-3",
        fallback_pdf="university-physics-volume-3_-_WEB.pdf",
        subject="Physics",
        grade="OpenStax Vol. 3",
        keywords=("interference", "diffraction", "young", "double-slit", "huygens", "wavefront", "snell", "figure"),
        feature_tags=("Wave Optics", "Plots", "Equations"),
        highlight="Ray/wavefront interference diagrams, double-slit geometry, and phase equations",
        slice_len=7,
        min_page_frac=0.05,
        max_page_frac=0.45,
    ),
    ChapterSpec(
        sample_id="openstax-dc-circuits",
        title="DC Circuits & Kirchhoff's Rules",
        book_title="University Physics Vol. 2",
        slug="university-physics-volume-2",
        fallback_pdf="university-physics-volume-2_-_WEB.pdf",
        subject="Physics",
        grade="OpenStax Vol. 2",
        keywords=("kirchhoff", "resistor", "circuit", "junction", "loop rule", "capacitor", "rc circuit", "figure"),
        feature_tags=("Circuits", "Tables", "Equations"),
        highlight="Multi-loop resistor/capacitor schematics, loop equations, and circuit tables",
        slice_len=7,
        min_page_frac=0.35,
        max_page_frac=0.80,
    ),
    ChapterSpec(
        sample_id="openstax-quantum-mechanics",
        title="Quantum Mechanics & Wave Functions",
        book_title="University Physics Vol. 3",
        slug="university-physics-volume-3",
        fallback_pdf="university-physics-volume-3_-_WEB.pdf",
        subject="Physics",
        grade="OpenStax Vol. 3",
        keywords=("schrödinger", "schrodinger", "wave function", "particle in a box", "probability density", "quantum", "eigenvalue", "figure"),
        feature_tags=("Quantum", "Plots", "Equations"),
        highlight="Probability-density plots, potential wells, and Schrödinger integrals",
        slice_len=7,
        min_page_frac=0.40,
        max_page_frac=0.85,
    ),
    ChapterSpec(
        sample_id="openstax-calculus-integrals",
        title="Derivatives & Riemann Integrals",
        book_title="Calculus Vol. 1",
        slug="calculus-volume-1",
        fallback_pdf="calculus-volume-1_-_WEB.pdf",
        subject="Mathematics",
        grade="OpenStax Vol. 1",
        keywords=("riemann", "definite integral", "concavity", "inflection", "tangent", "area under", "figure"),
        feature_tags=("Plots", "Equations", "Calculus"),
        highlight="Function graphs, tangent/Riemann area plots, and multi-line integrals",
        slice_len=7,
        min_page_frac=0.35,
        max_page_frac=0.85,
    ),
    ChapterSpec(
        sample_id="openstax-chem-vsepr-phase",
        title="VSEPR Geometry & Phase Diagrams",
        book_title="Chemistry 2e",
        slug="chemistry-2e",
        fallback_pdf="chemistry-2e_-_WEB.pdf",
        subject="Chemistry",
        grade="OpenStax 2e",
        keywords=("vsepr", "molecular geometry", "tetrahedral", "octahedral", "trigonal", "bond angle", "phase diagram", "figure"),
        feature_tags=("Molecular", "Plots", "Tables"),
        highlight="3D VSEPR molecular shapes, bond-angle tables, and phase boundary plots",
        slice_len=7,
        min_page_frac=0.25,
        max_page_frac=0.65,
    ),
    ChapterSpec(
        sample_id="openstax-bio-central-dogma",
        title="DNA Replication & Transcription",
        book_title="Biology 2e",
        slug="biology-2e",
        fallback_pdf="Biology-2e_-_WEB.pdf",
        subject="Biology",
        grade="OpenStax 2e",
        keywords=("dna replication", "transcription", "polymerase", "replication fork", "leading strand", "lagging strand", "mrna", "ribosome", "figure"),
        feature_tags=("Pathways", "Molecular", "Biology"),
        highlight="Dense multi-label DNA replication fork and transcription pathway diagrams",
        slice_len=7,
        min_page_frac=0.25,
        max_page_frac=0.55,
    ),
)


def _resolve_pdf_url(slug: str, fallback_pdf: str) -> str:
    api_url = f"{CMS_API_BASE}{slug}"
    req = urllib.request.Request(api_url, headers={"User-Agent": "STEMSense/1.0 (+https://openstax.org)"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        items = payload.get("items") or []
        if items:
            item = items[0]
            url = item.get("low_resolution_pdf_url") or item.get("high_resolution_pdf_url")
            if isinstance(url, str) and url.startswith("http"):
                return url
    except Exception as exc:
        print(f"  [warn] CMS lookup failed for {slug}: {exc}; using fallback URL", flush=True)
    return f"{ASSET_BASE}{fallback_pdf}"


def _download_book(slug: str, fallback_pdf: str) -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    dest = RAW_DIR / f"{slug}.pdf"
    if dest.is_file() and dest.stat().st_size > 1_000_000:
        print(f"[cache] {slug}.pdf ({dest.stat().st_size / (1024 * 1024):.1f} MB)", flush=True)
        return dest

    url = _resolve_pdf_url(slug, fallback_pdf)
    print(f"[download] {slug} <- {url}", flush=True)
    tmp_path = dest.with_suffix(".pdf.part")
    req = urllib.request.Request(url, headers={"User-Agent": "STEMSense/1.0 (+https://openstax.org)"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp_path, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        done = 0
        last_pct = -1
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
            done += len(chunk)
            if total > 0:
                pct = int(done * 100 / total)
                if pct >= last_pct + 20 or pct == 100:
                    print(f"  {pct}% ({done / (1024 * 1024):.1f} / {total / (1024 * 1024):.1f} MB)", flush=True)
                    last_pct = pct
    tmp_path.replace(dest)
    print(f"[saved] {dest.name} ({dest.stat().st_size / (1024 * 1024):.1f} MB)", flush=True)
    return dest


def _score_page(page: pymupdf.Page, keywords: tuple[str, ...]) -> dict[str, Any]:
    text = page.get_text("text") or ""
    low = text.lower()
    # Skip end-of-chapter problem/review lists and TOC/blank pages
    penalty = 0.0
    if len(text.strip()) < 250:
        penalty += 40.0
    for bad in ("review questions", "critical thinking questions", "key terms", "multiple choice", "chapter review", "problems"):
        if bad in low[:400]:
            penalty += 35.0
    if "contents" in low[:200] and low.count("....") > 3:
        penalty += 60.0

    kw_hits = 0
    matched_kws: list[str] = []
    for kw in keywords:
        cnt = low.count(kw.lower())
        if cnt > 0:
            kw_hits += min(cnt, 5)
            matched_kws.append(kw)

    n_images = len(page.get_images(full=False))
    n_drawings = len(page.get_drawings())
    fig_mentions = low.count("figure ")
    has_figure_bonus = 8.0 if fig_mentions > 0 else 0.0

    # Reward real diagrams (raster images + moderate/rich vector drawings), cap drawings so tables don't dominate
    visual_score = min(n_images, 6) * 5.0 + min(n_drawings, 300) / 15.0 + has_figure_bonus + min(fig_mentions, 4) * 3.0
    score = kw_hits * 4.5 + visual_score - penalty
    return {
        "score": round(score, 2),
        "kw_hits": kw_hits,
        "matched_kws": matched_kws,
        "images": n_images,
        "drawings": n_drawings,
        "fig_mentions": fig_mentions,
    }


def _slice_chapter(doc: pymupdf.Document, spec: ChapterSpec) -> dict[str, Any]:
    total = len(doc)
    start_bound = max(1, int(total * spec.min_page_frac))
    end_bound = min(total - spec.slice_len, int(total * spec.max_page_frac))
    if end_bound <= start_bound:
        start_bound, end_bound = 0, max(0, total - spec.slice_len)

    page_scores: dict[int, dict[str, Any]] = {}
    for pno in range(start_bound, min(total, end_bound + spec.slice_len)):
        page_scores[pno] = _score_page(doc[pno], spec.keywords)

    best_start = start_bound
    best_total = -1e9
    for s in range(start_bound, end_bound + 1):
        window = [page_scores[p] for p in range(s, s + spec.slice_len)]
        # Require strong keyword coverage across the window, not just generic figures
        kw_sum = sum(w["kw_hits"] for w in window)
        if kw_sum < 4:
            continue
        win_score = sum(w["score"] for w in window)
        # Prefer windows whose first page already has strong content
        win_score += window[0]["score"] * 0.25
        if win_score > best_total:
            best_total = win_score
            best_start = s

    # Pick the single hardest figure-dense page inside the slice
    slice_range = list(range(best_start, min(total, best_start + spec.slice_len)))
    hardest_orig = max(
        slice_range,
        key=lambda p: (
            page_scores[p]["images"] * 5
            + min(page_scores[p]["drawings"], 400) / 10.0
            + page_scores[p]["fig_mentions"] * 6
            + page_scores[p]["kw_hits"] * 2
        ),
    )
    hardest_local_idx = hardest_orig - best_start

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"{spec.sample_id}.pdf"
    sub = pymupdf.open()
    try:
        sub.insert_pdf(doc, from_page=best_start, to_page=best_start + len(slice_range) - 1)
        sub.save(out_path, garbage=4, deflate=True)
    finally:
        sub.close()

    size_mb = out_path.stat().st_size / (1024 * 1024)
    total_imgs = sum(page_scores[p]["images"] for p in slice_range)
    total_draws = sum(page_scores[p]["drawings"] for p in slice_range)
    hardest_meta = page_scores[hardest_orig]

    print(
        f"[sliced] {spec.sample_id}.pdf | orig p.{best_start + 1}-{best_start + len(slice_range)} "
        f"({len(slice_range)}p, {size_mb:.2f} MB) | imgs={total_imgs} draws={total_draws} "
        f"| hardest=slice p.{hardest_local_idx + 1} (orig p.{hardest_orig + 1}, "
        f"imgs={hardest_meta['images']}, draws={hardest_meta['drawings']})",
        flush=True,
    )

    return {
        "sample_id": spec.sample_id,
        "title": spec.title,
        "book_title": spec.book_title,
        "slug": spec.slug,
        "subject": spec.subject,
        "grade": spec.grade,
        "language": "en",
        "feature_tags": list(spec.feature_tags),
        "highlight": spec.highlight,
        "pdf_path": str(out_path.relative_to(ROOT_DIR)).replace("\\", "/"),
        "page_count": len(slice_range),
        "source_page_start": best_start + 1,
        "source_page_end": best_start + len(slice_range),
        "hardest_page_index": hardest_local_idx,
        "hardest_source_page": hardest_orig + 1,
        "size_kb": round(out_path.stat().st_size / 1024, 1),
        "total_images": total_imgs,
        "total_drawings": total_draws,
        "hardest_images": hardest_meta["images"],
        "hardest_drawings": hardest_meta["drawings"],
        "matched_keywords": sorted({kw for p in slice_range for kw in page_scores[p]["matched_kws"]}),
    }


def main() -> int:
    # Download unique books once
    unique_books: dict[str, str] = {}
    for spec in CHAPTER_SPECS:
        unique_books.setdefault(spec.slug, spec.fallback_pdf)

    downloaded: dict[str, Path] = {}
    for slug, fallback_pdf in unique_books.items():
        downloaded[slug] = _download_book(slug, fallback_pdf)

    # Open each book once and slice its target chapters
    manifest_entries: list[dict[str, Any]] = []
    open_docs: dict[str, pymupdf.Document] = {}
    try:
        for spec in CHAPTER_SPECS:
            if spec.slug not in open_docs:
                open_docs[spec.slug] = pymupdf.open(downloaded[spec.slug])
            entry = _slice_chapter(open_docs[spec.slug], spec)
            manifest_entries.append(entry)
    finally:
        for d in open_docs.values():
            d.close()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps({"chapters": manifest_entries}, indent=2), encoding="utf-8")
    print(f"\nWrote manifest: {MANIFEST_PATH} ({len(manifest_entries)} chapters)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
