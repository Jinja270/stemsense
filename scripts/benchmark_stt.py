"""Benchmark faster-whisper across CPU quantizations (int8, int8_float32, int16, float32) vs Groq whisper-large-v3-turbo."""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path

import jiwer
import numpy as np
import psutil
import soundfile as sf
from dotenv import load_dotenv
from faster_whisper import WhisperModel
from groq import Groq

ROOT = Path(__file__).resolve().parent.parent
FIX_DIR = ROOT / "scripts" / "bench_fixtures"
REPORT_DIR = ROOT / "reports"
REPORT_DIR.mkdir(parents=True, exist_ok=True)

load_dotenv(ROOT / ".env")


def _norm(s: str, lang: str) -> str:
    s = s.lower() if lang == "en" else s
    s = re.sub(r"[^\w\s\u0900-\u097F]", " ", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _metrics(gt: str, hyp: str, lang: str) -> dict[str, float]:
    ng = _norm(gt, lang)
    nh = _norm(hyp, lang)
    if not ng:
        return {"wer": 0.0, "cer": 0.0}
    if not nh:
        return {"wer": 1.0, "cer": 1.0}
    return {
        "wer": round(float(jiwer.wer(ng, nh)), 4),
        "cer": round(float(jiwer.cer(ng, nh)), 4),
    }


def _get_groq_client() -> Groq | None:
    raw_pool = os.getenv("GROQ_API_KEYS", "").strip()
    key = ""
    if raw_pool:
        key = raw_pool.split(",")[0].strip()
    if not key:
        key = os.getenv("GROQ_API_KEY", "").strip()
    if not key:
        return None
    return Groq(api_key=key)


def _load_wav_f32(path: str) -> np.ndarray:
    data, _sr = sf.read(path, dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    return np.ascontiguousarray(data, dtype=np.float32)


def benchmark_local_whisper(audio_items: list[dict], model_size: str, compute_type: str, cpu_threads: int = 8) -> dict:
    proc = psutil.Process()
    ram_before = proc.memory_info().rss / (1024 * 1024)
    t_load0 = time.perf_counter()
    model = WhisperModel(model_size, device="cpu", compute_type=compute_type, cpu_threads=cpu_threads)
    load_s = time.perf_counter() - t_load0
    ram_after = proc.memory_info().rss / (1024 * 1024)

    # Pre-load WAVs as float32 16kHz numpy arrays to bypass av==19.1 metadata_errors incompatibility
    warm_audio = _load_wav_f32(audio_items[0]["path"])
    segs, _ = model.transcribe(warm_audio, language="en", beam_size=1, vad_filter=False)
    _ = " ".join(s.text for s in segs)

    clips = []
    for item in audio_items:
        audio_arr = _load_wav_f32(item["path"])
        t0 = time.perf_counter()
        segs, info = model.transcribe(audio_arr, language=item["lang"], beam_size=1, vad_filter=False)
        hyp = " ".join(s.text.strip() for s in segs).strip()
        dt = time.perf_counter() - t0
        rtf = dt / max(item["duration_s"], 0.01)
        m = _metrics(item["text"], hyp, item["lang"])
        clips.append(
            {
                "id": item["id"],
                "lang": item["lang"],
                "duration_s": item["duration_s"],
                "latency_s": round(dt, 3),
                "rtf": round(rtf, 3),
                "wer": m["wer"],
                "cer": m["cer"],
                "gt": item["text"],
                "hyp": hyp,
            }
        )
        print(
            f"[fw:{model_size}:{compute_type}:t{cpu_threads}] {item['id']} ({item['duration_s']:.1f}s): "
            f"{dt:.3f}s (RTF={rtf:.2f}) | WER={m['wer']:.3f} | CER={m['cer']:.3f} | '{hyp}'"
        )

    en_clips = [c for c in clips if c["lang"] == "en"]
    hi_clips = [c for c in clips if c["lang"] == "hi"]
    avg_lat = sum(c["latency_s"] for c in clips) / len(clips)
    avg_rtf = sum(c["rtf"] for c in clips) / len(clips)
    en_wer = sum(c["wer"] for c in en_clips) / len(en_clips) if en_clips else 0.0
    hi_wer = sum(c["wer"] for c in hi_clips) / len(hi_clips) if hi_clips else 0.0
    hi_cer = sum(c["cer"] for c in hi_clips) / len(hi_clips) if hi_clips else 0.0

    del model
    return {
        "engine": f"faster-whisper:{model_size}",
        "model_size": model_size,
        "compute_type": compute_type,
        "cpu_threads": cpu_threads,
        "load_s": round(load_s, 3),
        "ram_delta_mb": round(ram_after - ram_before, 1),
        "avg_latency_s": round(avg_lat, 3),
        "avg_rtf": round(avg_rtf, 3),
        "en_avg_wer": round(en_wer, 4),
        "hi_avg_wer": round(hi_wer, 4),
        "hi_avg_cer": round(hi_cer, 4),
        "clips": clips,
    }


def benchmark_cloud_stt(audio_items: list[dict]) -> dict:
    client = _get_groq_client()
    model = "whisper-large-v3-turbo"
    if client is None:
        return {"engine": f"groq:{model}", "error": "No GROQ_API_KEY configured"}

    clips = []
    for item in audio_items:
        audio_bytes = Path(item["path"]).read_bytes()
        t0 = time.perf_counter()
        try:
            tr = client.audio.transcriptions.create(
                file=(Path(item["path"]).name, audio_bytes),
                model=model,
                language=item["lang"],
                response_format="json",
            )
            dt = time.perf_counter() - t0
            hyp = (tr.text or "").strip()
            rtf = dt / max(item["duration_s"], 0.01)
            m = _metrics(item["text"], hyp, item["lang"])
            clips.append(
                {
                    "id": item["id"],
                    "lang": item["lang"],
                    "duration_s": item["duration_s"],
                    "latency_s": round(dt, 3),
                    "rtf": round(rtf, 3),
                    "wer": m["wer"],
                    "cer": m["cer"],
                    "gt": item["text"],
                    "hyp": hyp,
                }
            )
            print(
                f"[cloud:{model}] {item['id']} ({item['duration_s']:.1f}s): "
                f"{dt:.3f}s (RTF={rtf:.2f}) | WER={m['wer']:.3f} | CER={m['cer']:.3f} | '{hyp}'"
            )
        except Exception as exc:
            dt = time.perf_counter() - t0
            clips.append({"id": item["id"], "lang": item["lang"], "latency_s": round(dt, 3), "error": str(exc)})
            print(f"[cloud:{model}] {item['id']} ERROR ({dt:.3f}s): {exc}")

    ok_clips = [c for c in clips if "error" not in c]
    en_clips = [c for c in ok_clips if c["lang"] == "en"]
    hi_clips = [c for c in ok_clips if c["lang"] == "hi"]
    return {
        "engine": f"groq:{model}",
        "avg_latency_s": round(sum(c["latency_s"] for c in ok_clips) / len(ok_clips), 3) if ok_clips else None,
        "avg_rtf": round(sum(c["rtf"] for c in ok_clips) / len(ok_clips), 3) if ok_clips else None,
        "en_avg_wer": round(sum(c["wer"] for c in en_clips) / len(en_clips), 4) if en_clips else None,
        "hi_avg_wer": round(sum(c["wer"] for c in hi_clips) / len(hi_clips), 4) if hi_clips else None,
        "hi_avg_cer": round(sum(c["cer"] for c in hi_clips) / len(hi_clips), 4) if hi_clips else None,
        "clips": clips,
    }


def main() -> None:
    manifest = json.loads((FIX_DIR / "manifest.json").read_text(encoding="utf-8"))
    audio_items = manifest["audio"]

    configs = [
        ("tiny", "int8"),
        ("tiny", "int8_float32"),
        ("tiny", "int16"),
        ("tiny", "float32"),
        ("base", "int8"),
        ("base", "int8_float32"),
        ("base", "int16"),
        ("base", "float32"),
        ("small", "int8"),
        ("small", "int8_float32"),
        ("small", "int16"),
        ("small", "float32"),
    ]

    local_results = []
    for size, ctype in configs:
        try:
            res = benchmark_local_whisper(audio_items, size, ctype, cpu_threads=8)
            local_results.append(res)
        except Exception as exc:
            print(f"[fw:{size}:{ctype}] FAILED: {exc}")
            local_results.append({"engine": f"faster-whisper:{size}", "compute_type": ctype, "error": str(exc)})

    cloud_result = benchmark_cloud_stt(audio_items)

    out = {"local": local_results, "cloud": cloud_result}
    out_path = REPORT_DIR / "stt_benchmark.json"
    out_path.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved STT benchmark results to {out_path}")


if __name__ == "__main__":
    main()
