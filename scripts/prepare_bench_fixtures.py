"""Generate ground-truth audio (EN/HI) and OCR/Math-OCR fixtures for local vs cloud benchmarks."""

from __future__ import annotations

import json
from pathlib import Path

import fitz  # PyMuPDF
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent.parent
FIX_DIR = ROOT / "scripts" / "bench_fixtures"
AUDIO_DIR = FIX_DIR / "audio"
OCR_DIR = FIX_DIR / "ocr"
MATH_DIR = FIX_DIR / "math"

for d in (AUDIO_DIR, OCR_DIR, MATH_DIR):
    d.mkdir(parents=True, exist_ok=True)


AUDIO_SAMPLES = [
    {
        "id": "en_cmd_1",
        "lang": "en",
        "voice": "af_heart",
        "text": "Go to page four and explain the diagram.",
        "category": "command",
    },
    {
        "id": "en_phys_1",
        "lang": "en",
        "voice": "af_heart",
        "text": "Why does Huygens principle say that every point on a wavefront acts as a source of secondary wavelets?",
        "category": "physics_qa",
    },
    {
        "id": "en_phys_2",
        "lang": "en",
        "voice": "af_heart",
        "text": "In Snell's law, does n one sine theta one equal n two sine theta two when light enters glass from air?",
        "category": "physics_math",
    },
    {
        "id": "en_phys_3",
        "lang": "en",
        "voice": "af_heart",
        "text": "What is the formula for equivalent resistance when two resistors are connected in parallel?",
        "category": "physics_qa",
    },
    {
        "id": "hi_cmd_1",
        "lang": "hi",
        "voice": "hf_alpha",
        "text": "अगले पृष्ठ पर जाओ और इस चित्र को समझाओ।",
        "category": "command",
    },
    {
        "id": "hi_phys_1",
        "lang": "hi",
        "voice": "hf_alpha",
        "text": "ओम का नियम क्या है और प्रतिरोध का मात्रक क्या होता है?",
        "category": "physics_qa",
    },
]


def _resample_to_16k(samples: np.ndarray, sr: int) -> np.ndarray:
    if sr == 16000:
        return samples.astype(np.float32)
    duration = len(samples) / sr
    target_len = int(round(duration * 16000))
    x_old = np.linspace(0.0, 1.0, len(samples), endpoint=False)
    x_new = np.linspace(0.0, 1.0, target_len, endpoint=False)
    return np.interp(x_new, x_old, samples).astype(np.float32)


def generate_audio_fixtures() -> list[dict]:
    model_path = ROOT / "models" / "kokoro" / "kokoro-v1.0.int8.onnx"
    voices_path = ROOT / "models" / "kokoro" / "voices-v1.0.bin"
    kokoro = Kokoro(str(model_path), str(voices_path))

    manifest = []
    for item in AUDIO_SAMPLES:
        lang_tag = "hi" if item["lang"] == "hi" else "en-us"
        samples, sr = kokoro.create(item["text"], voice=item["voice"], speed=1.0, lang=lang_tag)
        samples_16k = _resample_to_16k(np.asarray(samples, dtype=np.float32), int(sr))
        out_path = AUDIO_DIR / f"{item['id']}.wav"
        sf.write(str(out_path), samples_16k, 16000, subtype="PCM_16")
        dur = len(samples_16k) / 16000.0
        manifest.append(
            {
                **item,
                "path": str(out_path),
                "duration_s": round(dur, 3),
                "size_bytes": out_path.stat().st_size,
            }
        )
        print(f"[audio] {item['id']}: {dur:.2f}s ({out_path.stat().st_size} bytes)")
    return manifest


def generate_ocr_fixtures() -> list[dict]:
    targets = [
        {
            "id": "en_wave_p1",
            "lang": "en",
            "pdf": ROOT / "data" / "ncert" / "en" / "class12_physics_ch10_wave_optics_leph202.pdf",
            "page_index": 0,
            "dpi": 200,
        },
        {
            "id": "en_wave_p3",
            "lang": "en",
            "pdf": ROOT / "data" / "ncert" / "en" / "class12_physics_ch10_wave_optics_leph202.pdf",
            "page_index": 2,
            "dpi": 200,
        },
        {
            "id": "hi_vigyan_p1",
            "lang": "hi",
            "pdf": ROOT / "data" / "ncert" / "hi" / "class10_vigyan_ch11_vidyut_jhsc111.pdf",
            "page_index": 0,
            "dpi": 200,
        },
    ]
    manifest = []
    for t in targets:
        doc = fitz.open(str(t["pdf"]))
        page = doc[t["page_index"]]
        pix = page.get_pixmap(dpi=t["dpi"])
        out_img = OCR_DIR / f"{t['id']}.png"
        pix.save(str(out_img))
        gt_text = page.get_text("text").strip()
        out_gt = OCR_DIR / f"{t['id']}.txt"
        out_gt.write_text(gt_text, encoding="utf-8")
        doc.close()
        manifest.append(
            {
                "id": t["id"],
                "lang": t["lang"],
                "image_path": str(out_img),
                "gt_path": str(out_gt),
                "width": pix.width,
                "height": pix.height,
                "gt_chars": len(gt_text),
                "gt_words": len(gt_text.split()),
            }
        )
        print(f"[ocr] {t['id']}: {pix.width}x{pix.height}, {len(gt_text)} chars, {len(gt_text.split())} words")
    return manifest


def generate_math_fixtures() -> list[dict]:
    """Render clean high-DPI synthetic physics equation images with exact LaTeX ground truth."""
    import cv2

    # Use PyMuPDF's crisp HTML/SVG or PIL rendering for reliable clean equation images
    # (avoids matplotlib dependency if not installed).
    eqs = [
        {"id": "eq_snell", "text": "n₁ sin θ₁ = n₂ sin θ₂", "latex_gt": r"n_1 \sin \theta_1 = n_2 \sin \theta_2"},
        {"id": "eq_ohm", "text": "V = I × R", "latex_gt": r"V = I R"},
        {"id": "eq_parallel", "text": "1 / R = 1 / R₁ + 1 / R₂", "latex_gt": r"\frac{1}{R} = \frac{1}{R_1} + \frac{1}{R_2}"},
        {"id": "eq_einstein", "text": "E = mc²", "latex_gt": r"E = m c^2"},
    ]

    # Try matplotlib first for genuine typeset LaTeX equations (fractions, subscripts, Greek)
    use_mpl = False
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt

        use_mpl = True
    except ImportError:
        use_mpl = False

    manifest = []
    for eq in eqs:
        out_img = MATH_DIR / f"{eq['id']}.png"
        if use_mpl:
            fig = plt.figure(figsize=(4.2, 1.1), dpi=220)
            fig.patch.set_facecolor("white")
            ax = fig.add_axes([0, 0, 1, 1])
            ax.set_axis_off()
            ax.text(
                0.5,
                0.5,
                f"${eq['latex_gt']}$",
                fontsize=22,
                ha="center",
                va="center",
                color="black",
            )
            fig.savefig(str(out_img), dpi=220, bbox_inches="tight", pad_inches=0.18, facecolor="white")
            plt.close(fig)
        else:
            img = np.full((120, 620, 3), 255, dtype=np.uint8)
            cv2.putText(img, eq["latex_gt"], (24, 72), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 2, cv2.LINE_AA)
            cv2.imwrite(str(out_img), img)

        manifest.append(
            {
                "id": eq["id"],
                "image_path": str(out_img),
                "latex_gt": eq["latex_gt"],
                "renderer": "matplotlib" if use_mpl else "opencv_fallback",
            }
        )
        print(f"[math] {eq['id']}: {eq['latex_gt']} (renderer={manifest[-1]['renderer']})")
    return manifest


def main() -> None:
    audio = generate_audio_fixtures()
    ocr = generate_ocr_fixtures()
    math = generate_math_fixtures()
    manifest = {"audio": audio, "ocr": ocr, "math": math}
    manifest_path = FIX_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote manifest to {manifest_path}")


if __name__ == "__main__":
    main()
