"""Follow-up OCR benchmark: RapidOCR INT8 (QUInt8) + thread-pinned (8T) + retry Hindi cloud Vision."""

from __future__ import annotations

import base64
import json
import os
import re
import tempfile
import time
from pathlib import Path

import cv2
import jiwer
import psutil
import rapidocr_onnxruntime as ror
from dotenv import load_dotenv
from groq import Groq
from onnxruntime.quantization import QuantType, quantize_dynamic
from rapidocr_onnxruntime import RapidOCR

ROOT = Path(__file__).resolve().parent.parent
FIX_DIR = ROOT / "scripts" / "bench_fixtures"
REPORT_PATH = ROOT / "reports" / "ocr_benchmark.json"

load_dotenv(ROOT / ".env")


def _norm_text(s: str) -> str:
    s = s.lower()
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _cer_wer(gt: str, hyp: str) -> dict[str, float]:
    ng = _norm_text(gt)
    nh = _norm_text(hyp)
    if not ng:
        return {"cer": 0.0, "wer": 0.0}
    if not nh:
        return {"cer": 1.0, "wer": 1.0}
    return {"cer": round(float(jiwer.cer(ng, nh)), 4), "wer": round(float(jiwer.wer(ng, nh)), 4)}


def _run_rapid(label: str, engine: RapidOCR, ocr_items: list[dict], load_s: float, ram_delta: float) -> dict:
    pages = []
    for item in ocr_items:
        gt = Path(item["gt_path"]).read_text(encoding="utf-8")
        img = cv2.imread(item["image_path"])
        t0 = time.perf_counter()
        result, _ = engine(img)
        dt = time.perf_counter() - t0
        lines = [r[1] for r in result] if result else []
        hyp = "\n".join(lines)
        m = _cer_wer(gt, hyp)
        pages.append(
            {
                "id": item["id"],
                "lang": item["lang"],
                "latency_s": round(dt, 3),
                "chars_out": len(hyp),
                "gt_chars": len(gt),
                "cer": m["cer"],
                "wer": m["wer"],
                "sample": hyp[:180].replace("\n", " "),
            }
        )
        print(f"[{label}] {item['id']} ({item['lang']}): {dt:.3f}s | CER={m['cer']:.3f} | WER={m['wer']:.3f}")
    return {"engine": label, "load_s": round(load_s, 3), "ram_delta_mb": round(ram_delta, 1), "pages": pages}


def main() -> None:
    manifest = json.loads((FIX_DIR / "manifest.json").read_text(encoding="utf-8"))
    ocr_items = manifest["ocr"]
    existing = json.loads(REPORT_PATH.read_text(encoding="utf-8"))

    proc = psutil.Process()

    # 1. RapidOCR FP32 with intra_op_num_threads=8
    ram0 = proc.memory_info().rss / (1024 * 1024)
    t0 = time.perf_counter()
    eng_fp32_t8 = RapidOCR(intra_op_num_threads=8, inter_op_num_threads=1)
    load_t8 = time.perf_counter() - t0
    ram1 = proc.memory_info().rss / (1024 * 1024)
    res_fp32_t8 = _run_rapid("rapidocr_ppocrv4_fp32_8t", eng_fp32_t8, ocr_items, load_t8, ram1 - ram0)

    # 2. RapidOCR INT8 (dynamic QUInt8) with intra_op_num_threads=8
    src_dir = Path(ror.__file__).parent / "models"
    res_int8 = {"engine": "rapidocr_ppocrv4_int8_8t"}
    try:
        with tempfile.TemporaryDirectory(prefix="rapidocr_int8_") as td_s:
            td = Path(td_s)
            det_q = td / "det_int8.onnx"
            rec_q = td / "rec_int8.onnx"
            cls_q = td / "cls_int8.onnx"
            quant_notes = []
            for name, src, dst in [
                ("det", src_dir / "ch_PP-OCRv4_det_infer.onnx", det_q),
                ("rec", src_dir / "ch_PP-OCRv4_rec_infer.onnx", rec_q),
                ("cls", src_dir / "ch_ppocr_mobile_v2.0_cls_infer.onnx", cls_q),
            ]:
                try:
                    quantize_dynamic(str(src), str(dst), weight_type=QuantType.QUInt8)
                    quant_notes.append(f"{name}:full_quint8")
                except Exception as q_exc:
                    try:
                        quantize_dynamic(
                            str(src),
                            str(dst),
                            weight_type=QuantType.QUInt8,
                            op_types_to_quantize=["MatMul", "Gemm"],
                        )
                        quant_notes.append(f"{name}:matmul_gemm_quint8")
                    except Exception:
                        dst.write_bytes(src.read_bytes())
                        quant_notes.append(f"{name}:fp32_fallback({type(q_exc).__name__})")
            ram0 = proc.memory_info().rss / (1024 * 1024)
            t0 = time.perf_counter()
            eng_int8 = RapidOCR(
                det_model_path=str(det_q),
                rec_model_path=str(rec_q),
                cls_model_path=str(cls_q),
                intra_op_num_threads=8,
                inter_op_num_threads=1,
            )
            load_q = time.perf_counter() - t0
            ram1 = proc.memory_info().rss / (1024 * 1024)
            res_int8 = _run_rapid("rapidocr_ppocrv4_int8_8t", eng_int8, ocr_items, load_q, ram1 - ram0)
            res_int8["quant_notes"] = quant_notes
            print(f"[rapidocr_int8] notes={quant_notes}")
    except Exception as exc:
        res_int8 = {"engine": "rapidocr_ppocrv4_int8_8t", "error": str(exc)}
        print(f"[rapidocr_int8] FAILED: {exc}")

    # 3. Retry Hindi page on Groq Vision
    hi_item = next(x for x in ocr_items if x["id"] == "hi_vigyan_p1")
    raw_pool = os.getenv("GROQ_API_KEYS", "").strip()
    key = raw_pool.split(",")[0].strip() if raw_pool else os.getenv("GROQ_API_KEY", "").strip()
    model = os.getenv("GROQ_VISION_MODEL", "qwen/qwen3.8-27b").strip()
    hi_cloud = None
    if key:
        client = Groq(api_key=key)
        b64 = base64.b64encode(Path(hi_item["image_path"]).read_bytes()).decode("ascii")
        gt = Path(hi_item["gt_path"]).read_text(encoding="utf-8")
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
                            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
                        ],
                    }
                ],
                temperature=0.0,
                max_completion_tokens=2048,
            )
            dt = time.perf_counter() - t0
            hyp = (resp.choices[0].message.content or "").strip()
            m = _cer_wer(gt, hyp)
            hi_cloud = {
                "id": hi_item["id"],
                "lang": "hi",
                "latency_s": round(dt, 3),
                "chars_out": len(hyp),
                "gt_chars": len(gt),
                "cer": m["cer"],
                "wer": m["wer"],
                "usage": {
                    "prompt_tokens": getattr(resp.usage, "prompt_tokens", None),
                    "completion_tokens": getattr(resp.usage, "completion_tokens", None),
                    "total_tokens": getattr(resp.usage, "total_tokens", None),
                },
                "sample": hyp[:180].replace("\n", " "),
            }
            print(f"[cloud:{model}] hi_vigyan_p1 RETRY: {dt:.3f}s | CER={m['cer']:.3f} | WER={m['wer']:.3f}")
        except Exception as exc:
            hi_cloud = {"id": hi_item["id"], "lang": "hi", "error": str(exc)}
            print(f"[cloud:{model}] hi_vigyan_p1 RETRY ERROR: {exc}")

    # Merge into existing JSON
    existing["ocr_local"] = [
        x for x in existing["ocr_local"] if x.get("engine") == "rapidocr_ppocrv4_fp32"
    ] + [res_fp32_t8, res_int8]

    if hi_cloud is not None and existing.get("cloud_vision", {}).get("pages"):
        existing["cloud_vision"]["pages"] = [
            hi_cloud if p.get("id") == "hi_vigyan_p1" else p for p in existing["cloud_vision"]["pages"]
        ]

    REPORT_PATH.write_text(json.dumps(existing, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Updated {REPORT_PATH}")


if __name__ == "__main__":
    main()
