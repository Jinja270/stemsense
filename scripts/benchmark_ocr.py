"""Benchmark local RapidOCR (FP32 + INT8) & RapidLatexOCR vs cloud Groq Vision (qwen/qwen3.8-27b)."""

from __future__ import annotations

import base64
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

import cv2
import jiwer
import psutil
from dotenv import load_dotenv
from groq import Groq
from rapid_latex_ocr import LaTeXOCR
from rapidocr_onnxruntime import RapidOCR

ROOT = Path(__file__).resolve().parent.parent
FIX_DIR = ROOT / "scripts" / "bench_fixtures"
REPORT_DIR = ROOT / "reports"
REPORT_DIR.mkdir(parents=True, exist_ok=True)

load_dotenv(ROOT / ".env")


def _norm_text(s: str) -> str:
    s = s.lower()
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _norm_latex(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^(\$\$|\$|\\\[|\\\()", "", s)
    s = re.sub(r"(\$\$|\$|\\\]|\\\))$", "", s)
    s = re.sub(r"\\left|\\right|\\,|\\;|\\!|\\quad|\\qquad", "", s)
    s = re.sub(r"\s+", "", s)
    return s


def _cer_wer(gt: str, hyp: str) -> dict[str, float]:
    ng = _norm_text(gt)
    nh = _norm_text(hyp)
    if not ng:
        return {"cer": 0.0, "wer": 0.0}
    if not nh:
        return {"cer": 1.0, "wer": 1.0}
    return {
        "cer": round(float(jiwer.cer(ng, nh)), 4),
        "wer": round(float(jiwer.wer(ng, nh)), 4),
    }


def _get_groq_client() -> tuple[Groq | None, str]:
    raw_pool = os.getenv("GROQ_API_KEYS", "").strip()
    key = ""
    if raw_pool:
        key = raw_pool.split(",")[0].strip()
    if not key:
        key = os.getenv("GROQ_API_KEY", "").strip()
    model = os.getenv("GROQ_VISION_MODEL", "qwen/qwen3.8-27b").strip()
    if not key:
        return None, model
    return Groq(api_key=key), model


def _img_to_data_url(path: str) -> str:
    raw = Path(path).read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/png;base64,{b64}"


def benchmark_rapidocr(ocr_items: list[dict], quantize_int8: bool = False) -> dict:
    proc = psutil.Process()
    label = "rapidocr_ppocrv4_int8" if quantize_int8 else "rapidocr_ppocrv4_fp32"
    ram_before = proc.memory_info().rss / (1024 * 1024)
    t_load0 = time.perf_counter()

    tmpdir = None
    if quantize_int8:
        import rapidocr_onnxruntime as ror
        from onnxruntime.quantization import QuantType, quantize_dynamic

        src_dir = Path(ror.__file__).parent / "models"
        tmpdir = tempfile.TemporaryDirectory(prefix="rapidocr_int8_")
        td = Path(tmpdir.name)
        det_q = td / "det_int8.onnx"
        rec_q = td / "rec_int8.onnx"
        cls_q = td / "cls_int8.onnx"
        for src, dst in [
            (src_dir / "ch_PP-OCRv4_det_infer.onnx", det_q),
            (src_dir / "ch_PP-OCRv4_rec_infer.onnx", rec_q),
            (src_dir / "ch_ppocr_mobile_v2.0_cls_infer.onnx", cls_q),
        ]:
            quantize_dynamic(str(src), str(dst), weight_type=QuantType.QUInt8)
        engine = RapidOCR(det_model_path=str(det_q), rec_model_path=str(rec_q), cls_model_path=str(cls_q))
    else:
        engine = RapidOCR()

    load_s = time.perf_counter() - t_load0
    ram_after = proc.memory_info().rss / (1024 * 1024)

    pages = []
    for item in ocr_items:
        gt = Path(item["gt_path"]).read_text(encoding="utf-8")
        img = cv2.imread(item["image_path"])
        t0 = time.perf_counter()
        result, _ = engine(img)
        dt = time.perf_counter() - t0
        lines = [r[1] for r in result] if result else []
        hyp = "\n".join(lines)
        metrics = _cer_wer(gt, hyp)
        pages.append(
            {
                "id": item["id"],
                "lang": item["lang"],
                "latency_s": round(dt, 3),
                "chars_out": len(hyp),
                "gt_chars": len(gt),
                "cer": metrics["cer"],
                "wer": metrics["wer"],
                "sample": hyp[:180].replace("\n", " "),
            }
        )
        print(
            f"[{label}] {item['id']} ({item['lang']}): {dt:.3f}s | CER={metrics['cer']:.3f} | WER={metrics['wer']:.3f} | chars={len(hyp)}/{len(gt)}"
        )

    if tmpdir is not None:
        tmpdir.cleanup()

    return {
        "engine": label,
        "load_s": round(load_s, 3),
        "ram_delta_mb": round(ram_after - ram_before, 1),
        "pages": pages,
    }


def benchmark_rapid_latex_ocr(math_items: list[dict]) -> dict:
    proc = psutil.Process()
    ram_before = proc.memory_info().rss / (1024 * 1024)
    t_load0 = time.perf_counter()
    engine = LaTeXOCR()
    load_s = time.perf_counter() - t_load0
    ram_after = proc.memory_info().rss / (1024 * 1024)

    eqs = []
    for item in math_items:
        raw = Path(item["image_path"]).read_bytes()
        t0 = time.perf_counter()
        pred, elapse = engine(raw)
        dt = time.perf_counter() - t0
        ng = _norm_latex(item["latex_gt"])
        np_ = _norm_latex(pred)
        exact = ng == np_
        cer = round(float(jiwer.cer(ng, np_)) if np_ else 1.0, 4)
        eqs.append(
            {
                "id": item["id"],
                "latency_s": round(dt, 3),
                "latex_gt": item["latex_gt"],
                "latex_pred": pred,
                "exact_match": exact,
                "norm_cer": cer,
            }
        )
        print(
            f"[rapid_latex_ocr] {item['id']}: {dt:.3f}s | exact={exact} | CER={cer:.3f} | pred={pred}"
        )

    return {
        "engine": "rapid_latex_ocr_onnx",
        "load_s": round(load_s, 3),
        "ram_delta_mb": round(ram_after - ram_before, 1),
        "equations": eqs,
    }


def benchmark_cloud_groq_vision(ocr_items: list[dict], math_items: list[dict]) -> dict:
    client, model = _get_groq_client()
    if client is None:
        return {"engine": f"groq_vision:{model}", "error": "No GROQ_API_KEY configured"}

    pages = []
    for item in ocr_items:
        gt = Path(item["gt_path"]).read_text(encoding="utf-8")
        data_url = _img_to_data_url(item["image_path"])
        t0 = time.perf_counter()
        try:
            resp = client.chat.completions.create(
                model=model,
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": "Transcribe ALL visible text on this textbook page faithfully in reading order. Return plain text only, no commentary.",
                            },
                            {"type": "image_url", "image_url": {"url": data_url}},
                        ],
                    }
                ],
                temperature=0.0,
                max_completion_tokens=2048,
            )
            dt = time.perf_counter() - t0
            hyp = (resp.choices[0].message.content or "").strip()
            metrics = _cer_wer(gt, hyp)
            usage = {
                "prompt_tokens": getattr(resp.usage, "prompt_tokens", None),
                "completion_tokens": getattr(resp.usage, "completion_tokens", None),
                "total_tokens": getattr(resp.usage, "total_tokens", None),
            }
            pages.append(
                {
                    "id": item["id"],
                    "lang": item["lang"],
                    "latency_s": round(dt, 3),
                    "chars_out": len(hyp),
                    "gt_chars": len(gt),
                    "cer": metrics["cer"],
                    "wer": metrics["wer"],
                    "usage": usage,
                    "sample": hyp[:180].replace("\n", " "),
                }
            )
            print(
                f"[cloud:{model}] {item['id']} ({item['lang']}): {dt:.3f}s | CER={metrics['cer']:.3f} | WER={metrics['wer']:.3f} | tok={usage['total_tokens']}"
            )
        except Exception as exc:
            dt = time.perf_counter() - t0
            pages.append({"id": item["id"], "lang": item["lang"], "latency_s": round(dt, 3), "error": str(exc)})
            print(f"[cloud:{model}] {item['id']} ERROR ({dt:.3f}s): {exc}")

    eqs = []
    for item in math_items:
        data_url = _img_to_data_url(item["image_path"])
        t0 = time.perf_counter()
        try:
            resp = client.chat.completions.create(
                model=model,
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": "Output ONLY the exact LaTeX for this equation. No dollar signs, no explanation.",
                            },
                            {"type": "image_url", "image_url": {"url": data_url}},
                        ],
                    }
                ],
                temperature=0.0,
                max_completion_tokens=128,
            )
            dt = time.perf_counter() - t0
            pred = (resp.choices[0].message.content or "").strip()
            ng = _norm_latex(item["latex_gt"])
            np_ = _norm_latex(pred)
            exact = ng == np_
            cer = round(float(jiwer.cer(ng, np_)) if np_ else 1.0, 4)
            eqs.append(
                {
                    "id": item["id"],
                    "latency_s": round(dt, 3),
                    "latex_gt": item["latex_gt"],
                    "latex_pred": pred,
                    "exact_match": exact,
                    "norm_cer": cer,
                }
            )
            print(f"[cloud:{model}] {item['id']}: {dt:.3f}s | exact={exact} | CER={cer:.3f} | pred={pred}")
        except Exception as exc:
            dt = time.perf_counter() - t0
            eqs.append({"id": item["id"], "latency_s": round(dt, 3), "error": str(exc)})
            print(f"[cloud:{model}] {item['id']} ERROR ({dt:.3f}s): {exc}")

    return {"engine": f"groq_vision:{model}", "pages": pages, "equations": eqs}


def main() -> None:
    manifest = json.loads((FIX_DIR / "manifest.json").read_text(encoding="utf-8"))
    ocr_items = manifest["ocr"]
    math_items = manifest["math"]

    results = {"ocr_local": [], "math_local": None, "cloud_vision": None}

    results["ocr_local"].append(benchmark_rapidocr(ocr_items, quantize_int8=False))
    try:
        results["ocr_local"].append(benchmark_rapidocr(ocr_items, quantize_int8=True))
    except Exception as exc:
        print(f"[rapidocr_int8] FAILED: {exc}")
        results["ocr_local"].append({"engine": "rapidocr_ppocrv4_int8", "error": str(exc)})

    try:
        results["math_local"] = benchmark_rapid_latex_ocr(math_items)
    except Exception as exc:
        print(f"[rapid_latex_ocr] FAILED: {exc}")
        results["math_local"] = {"engine": "rapid_latex_ocr_onnx", "error": str(exc)}

    results["cloud_vision"] = benchmark_cloud_groq_vision(ocr_items, math_items)

    out_path = REPORT_DIR / "ocr_benchmark.json"
    out_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved OCR benchmark results to {out_path}")


if __name__ == "__main__":
    main()
