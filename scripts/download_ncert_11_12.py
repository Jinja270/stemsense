"""Download official NCERT Class 11 & 12 English STEM PDFs (Physics, Chem, Bio, Math) and index into SQLite FTS5."""

from __future__ import annotations

import sys
import urllib.error
import urllib.request
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from api.app.storage.db import index_document_pages  # noqa: E402

OUT_ROOT = ROOT / "data" / "ncert" / "en"
BASE_URL = "https://ncert.nic.in/textbook/pdf"

BOOKS: list[tuple[str, str, str, int]] = [
    # (folder, subject, book_code, max_chapters_to_probe)
    ("class11/physics", "Class 11 Physics Part 1", "keph1", 10),
    ("class11/physics", "Class 11 Physics Part 2", "keph2", 10),
    ("class11/chemistry", "Class 11 Chemistry Part 1", "kech1", 10),
    ("class11/chemistry", "Class 11 Chemistry Part 2", "kech2", 6),
    ("class11/biology", "Class 11 Biology", "kebo1", 22),
    ("class11/math", "Class 11 Maths", "kemh1", 18),
    ("class12/physics", "Class 12 Physics Part 1", "leph1", 10),
    ("class12/physics", "Class 12 Physics Part 2", "leph2", 8),
    ("class12/chemistry", "Class 12 Chemistry Part 1", "lech1", 8),
    ("class12/chemistry", "Class 12 Chemistry Part 2", "lech2", 8),
    ("class12/biology", "Class 12 Biology", "lebo1", 16),
    ("class12/math", "Class 12 Maths Part 1", "lemh1", 8),
    ("class12/math", "Class 12 Maths Part 2", "lemh2", 9),
]


def _download_pdf(url: str, dest: Path, retries: int = 3) -> bool:
    import time

    if dest.exists() and dest.stat().st_size > 10_000:
        return True
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) STEMSense/1.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=35) as resp:
                if resp.status != 200:
                    return False
                raw = resp.read()
            if len(raw) < 5_000 or not raw.startswith(b"%PDF"):
                return False
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_suffix(".pdf.tmp")
            tmp.write_bytes(raw)
            tmp.replace(dest)
            return True
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return False
            if attempt == retries:
                return False
            time.sleep(1.5 * attempt)
        except Exception:
            if attempt == retries:
                return False
            time.sleep(1.5 * attempt)
    return False


def _index_pdf(pdf_path: Path, title_prefix: str, ch_num: int) -> int:
    try:
        doc = pymupdf.open(str(pdf_path))
    except Exception:
        return 0
    entries = []
    for i in range(len(doc)):
        txt = doc[i].get_text("text").strip()
        if txt:
            entries.append(
                {
                    "page_number": i + 1,
                    "block_id": f"p{i + 1}_text",
                    "block_type": "text",
                    "content": txt,
                }
            )
    doc.close()
    doc_title = f"{title_prefix} · Ch {ch_num:02d}"
    return index_document_pages(pdf_path.name, doc_title, entries)


def main() -> None:
    total_pdfs = 0
    total_bytes = 0
    total_pages_indexed = 0

    for folder, label, code, max_ch in BOOKS:
        consecutive_misses = 0
        book_count = 0
        for ch in range(1, max_ch + 1):
            fname = f"{code}{ch:02d}.pdf"
            url = f"{BASE_URL}/{fname}"
            dest = OUT_ROOT / folder / fname
            ok = _download_pdf(url, dest)
            if not ok:
                consecutive_misses += 1
                if consecutive_misses >= 2:
                    break
                continue
            consecutive_misses = 0
            pages = _index_pdf(dest, label, ch)
            size = dest.stat().st_size
            total_pdfs += 1
            total_bytes += size
            total_pages_indexed += pages
            book_count += 1
            print(f"[ok] {folder}/{fname} ({size // 1024} KB, {pages} pages indexed)")
        print(f"--- {label}: {book_count} chapters ready ---")

    print(
        f"\nDONE: {total_pdfs} PDFs ready | {total_bytes / (1024 * 1024):.1f} MB | {total_pages_indexed} pages indexed in SQLite FTS5"
    )


if __name__ == "__main__":
    main()
