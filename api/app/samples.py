"""Registry of bundled real OpenStax & NCERT textbook sample pages."""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path

import pymupdf

ROOT_DIR = Path(__file__).resolve().parents[2]
OPENSTAX_DIR = ROOT_DIR / "data" / "openstax_chapters"
OPENSTAX_MANIFEST = OPENSTAX_DIR / "manifest.json"


@dataclass(frozen=True, slots=True)
class NcertSample:
    """Metadata for a single real textbook page sample (OpenStax or NCERT)."""

    sample_id: str
    title: str
    subject: str
    grade: str
    language: str
    pdf_path: Path
    page_index: int
    highlight: str
    collection: str = "ncert"
    feature_tags: tuple[str, ...] = ()


OPENSTAX_SAMPLES: tuple[NcertSample, ...] = (
    NcertSample(
        sample_id="openstax-wave-optics",
        title="Wave Optics: Interference & Diffraction",
        subject="Physics",
        grade="OpenStax Vol. 3",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-wave-optics.pdf"),
        page_index=0,
        highlight="Ray/wavefront interference diagrams, double-slit geometry, and phase equations",
        collection="openstax",
        feature_tags=("Wave Optics", "Plots", "Equations"),
    ),
    NcertSample(
        sample_id="openstax-dc-circuits",
        title="DC Circuits & Kirchhoff's Rules",
        subject="Physics",
        grade="OpenStax Vol. 2",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-dc-circuits.pdf"),
        page_index=0,
        highlight="Multi-loop resistor/capacitor schematics, loop equations, and circuit tables",
        collection="openstax",
        feature_tags=("Circuits", "Tables", "Equations"),
    ),
    NcertSample(
        sample_id="openstax-quantum-mechanics",
        title="Quantum Mechanics & Wave Functions",
        subject="Physics",
        grade="OpenStax Vol. 3",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-quantum-mechanics.pdf"),
        page_index=0,
        highlight="Probability-density plots, potential wells, and Schrödinger integrals",
        collection="openstax",
        feature_tags=("Quantum", "Plots", "Equations"),
    ),
    NcertSample(
        sample_id="openstax-calculus-integrals",
        title="Derivatives & Riemann Integrals",
        subject="Mathematics",
        grade="OpenStax Vol. 1",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-calculus-integrals.pdf"),
        page_index=0,
        highlight="Function graphs, tangent/Riemann area plots, and multi-line integrals",
        collection="openstax",
        feature_tags=("Plots", "Equations", "Calculus"),
    ),
    NcertSample(
        sample_id="openstax-chem-vsepr-phase",
        title="VSEPR Geometry & Phase Diagrams",
        subject="Chemistry",
        grade="OpenStax 2e",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-chem-vsepr-phase.pdf"),
        page_index=0,
        highlight="3D VSEPR molecular shapes, bond-angle tables, and phase boundary plots",
        collection="openstax",
        feature_tags=("Molecular", "Plots", "Tables"),
    ),
    NcertSample(
        sample_id="openstax-bio-central-dogma",
        title="DNA Replication & Transcription",
        subject="Biology",
        grade="OpenStax 2e",
        language="en",
        pdf_path=Path("data/openstax_chapters/openstax-bio-central-dogma.pdf"),
        page_index=0,
        highlight="Dense multi-label DNA replication fork and transcription pathway diagrams",
        collection="openstax",
        feature_tags=("Pathways", "Molecular", "Biology"),
    ),
)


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
        collection="ncert",
        feature_tags=("Circuits", "Tables"),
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
        collection="ncert",
        feature_tags=("Plots", "Equations"),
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
        collection="ncert",
        feature_tags=("Circuits", "Hindi"),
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
        collection="ncert",
        feature_tags=("Circuits", "Equations"),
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
        collection="ncert",
        feature_tags=("Molecular", "Biology"),
    ),
)

ALL_SAMPLES: tuple[NcertSample, ...] = OPENSTAX_SAMPLES + NCERT_SAMPLES
_SAMPLE_MAP = {s.sample_id: s for s in ALL_SAMPLES}


def _load_manifest_hardest_pages() -> dict[str, int]:
    if not OPENSTAX_MANIFEST.is_file():
        return {}
    try:
        raw = json.loads(OPENSTAX_MANIFEST.read_text(encoding="utf-8"))
        out: dict[str, int] = {}
        for ch in raw.get("chapters", []):
            sid = ch.get("sample_id")
            idx = ch.get("hardest_page_index")
            if isinstance(sid, str) and isinstance(idx, int) and idx >= 0:
                out[sid] = idx
        return out
    except Exception:
        return {}


def list_available_samples() -> list[dict[str, object]]:
    """Return available OpenStax and NCERT samples whose PDF files exist on disk."""
    hardest_map = _load_manifest_hardest_pages()
    items: list[dict[str, object]] = []
    for s in ALL_SAMPLES:
        abs_path = s.pdf_path if s.pdf_path.is_absolute() else ROOT_DIR / s.pdf_path
        if abs_path.is_file():
            page_idx = hardest_map.get(s.sample_id, s.page_index)
            items.append(
                {
                    "sample_id": s.sample_id,
                    "title": s.title,
                    "subject": s.subject,
                    "grade": s.grade,
                    "language": s.language,
                    "page_number": page_idx + 1,
                    "highlight": s.highlight,
                    "collection": s.collection,
                    "feature_tags": list(s.feature_tags),
                }
            )
    return items


def load_sample_pdf_bytes(sample_id: str) -> tuple[str, bytes]:
    """Slice the single target page from the sample PDF into an ephemeral 1-page PDF."""
    sample = _SAMPLE_MAP.get(sample_id)
    if sample is None:
        raise FileNotFoundError(f"Sample '{sample_id}' not found.")
    abs_path = sample.pdf_path if sample.pdf_path.is_absolute() else ROOT_DIR / sample.pdf_path
    if not abs_path.is_file():
        raise FileNotFoundError(f"Sample '{sample_id}' not found.")

    hardest_map = _load_manifest_hardest_pages()
    target_idx = hardest_map.get(sample.sample_id, sample.page_index)

    src = pymupdf.open(abs_path)
    try:
        safe_idx = max(0, min(target_idx, len(src) - 1))
        one = pymupdf.open()
        try:
            one.insert_pdf(src, from_page=safe_idx, to_page=safe_idx)
            pdf_bytes = one.tobytes()
        finally:
            one.close()
    finally:
        src.close()

    return f"{sample_id}.pdf", pdf_bytes
