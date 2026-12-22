"""Registry of bundled real NCERT sample pages for one-click exploration."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pymupdf


@dataclass(frozen=True, slots=True)
class NcertSample:
    """Metadata for a single real NCERT textbook page sample."""

    sample_id: str
    title: str
    subject: str
    grade: str
    language: str
    pdf_path: Path
    page_index: int
    highlight: str


NCERT_SAMPLES: tuple[NcertSample, ...] = (
    NcertSample(
        sample_id="ncert-10-ohms-circuit",
        title="Ohm's Law Circuit & Table (Fig. 11.2)",
        subject="Science / Physics",
        grade="Class 10",
        language="en",
        pdf_path=Path("data/ncert/en/class10_science_ch11_electricity_jesc111.pdf"),
        page_index=4,
        highlight="Circuit schematic, parallel voltmeter, and experimental V/I table",
    ),
    NcertSample(
        sample_id="ncert-10-vi-graph",
        title="V–I Linear Plot & Equations (Fig. 11.3)",
        subject="Science / Physics",
        grade="Class 10",
        language="en",
        pdf_path=Path("data/ncert/en/class10_science_ch11_electricity_jesc111.pdf"),
        page_index=5,
        highlight="Linear graph plot with Ohm's law equations",
    ),
    NcertSample(
        sample_id="ncert-10-hindi-circuit",
        title="विद्युत परिपथ आरेख (चित्र 11.4)",
        subject="विज्ञान (भौतिकी)",
        grade="कक्षा 10",
        language="hi",
        pdf_path=Path("data/ncert/hi/class10_vigyan_ch11_vidyut_jhsc111.pdf"),
        page_index=6,
        highlight="Hindi-medium circuit diagram with Devanagari labels",
    ),
    NcertSample(
        sample_id="ncert-12-joule-heating",
        title="Joule Heating & Resistor Circuit (Fig. 3.11)",
        subject="Physics",
        grade="Class 12",
        language="en",
        pdf_path=Path("data/ncert/en/class12_physics_ch03_current_electricity_leph103.pdf"),
        page_index=12,
        highlight="Multi-step power derivation and electrolytic cell circuit",
    ),
    NcertSample(
        sample_id="ncert-12-dna-helix",
        title="DNA Double Helix & Central Dogma (Fig. 5.2–5.3)",
        subject="Biology",
        grade="Class 12",
        language="en",
        pdf_path=Path("data/ncert/en/class12_biology_ch05_molecular_inheritance_lebo105.pdf"),
        page_index=3,
        highlight="Dense multi-diagram page: polynucleotide chain, double helix, central dogma",
    ),
)

_SAMPLE_MAP = {s.sample_id: s for s in NCERT_SAMPLES}


def list_available_samples() -> list[dict[str, str | int]]:
    """Return available NCERT samples whose PDF files exist on disk."""
    items: list[dict[str, str | int]] = []
    for s in NCERT_SAMPLES:
        if s.pdf_path.is_file():
            items.append(
                {
                    "sample_id": s.sample_id,
                    "title": s.title,
                    "subject": s.subject,
                    "grade": s.grade,
                    "language": s.language,
                    "page_number": s.page_index + 1,
                    "highlight": s.highlight,
                }
            )
    return items


def load_sample_pdf_bytes(sample_id: str) -> tuple[str, bytes]:
    """Slice the single target page from the NCERT PDF into an ephemeral 1-page PDF."""
    sample = _SAMPLE_MAP.get(sample_id)
    if sample is None or not sample.pdf_path.is_file():
        raise FileNotFoundError(f"NCERT sample '{sample_id}' not found.")

    src = pymupdf.open(sample.pdf_path)
    try:
        one = pymupdf.open()
        try:
            one.insert_pdf(src, from_page=sample.page_index, to_page=sample.page_index)
            pdf_bytes = one.tobytes()
        finally:
            one.close()
    finally:
        src.close()

    return f"{sample_id}.pdf", pdf_bytes
