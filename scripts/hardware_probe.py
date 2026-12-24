#!/usr/bin/env python3
"""2-Stage Hardware Probe for STEMSense TTS provider selection (stdlib only).

Stage 1 (Static Pre-Check):
  - 64-bit architecture
  - >= 4 logical CPU cores
  - >= 4.0 GB total RAM (>= 1.5 GB available)
  - >= 500 MB free disk space

Stage 2 (Live Kokoro RTF Calibration with --benchmark):
  - Synthesizes a short ~3s calibration sentence using kokoro_onnx
  - Measures Real-Time Factor (RTF = inference_seconds / audio_duration_seconds)
  - Passes only if RTF <= 0.85
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
from pathlib import Path
import platform
import re
import shutil
import sys
import time
from typing import Any

ROOT_DIR = Path(__file__).resolve().parents[1]
KOKORO_MODEL_DIR = ROOT_DIR / "models" / "kokoro"
KOKORO_ONNX_FILE = KOKORO_MODEL_DIR / "kokoro-v1.0.int8.onnx"
KOKORO_VOICES_FILE = KOKORO_MODEL_DIR / "voices-v1.0.bin"
DEFAULT_PROFILE_PATH = ROOT_DIR / "data" / "hardware_profile.json"
DEFAULT_ENV_PATH = ROOT_DIR / ".env"

MIN_CPU_CORES = 4
MIN_TOTAL_RAM_GB = 4.0
MIN_AVAIL_RAM_GB = 1.5
MIN_FREE_DISK_MB = 500.0
MAX_KOKORO_RTF = 0.85


def _get_ram_gb() -> tuple[float, float]:
    """Return (total_gb, available_gb) using Python stdlib only."""
    if sys.platform == "win32":
        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        stat = MEMORYSTATUSEX()
        stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
            gib = 1024.0 ** 3
            return round(stat.ullTotalPhys / gib, 2), round(stat.ullAvailPhys / gib, 2)
    else:
        meminfo = Path("/proc/meminfo")
        if meminfo.is_file():
            total_kb = 0.0
            avail_kb = 0.0
            for line in meminfo.read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.startswith("MemTotal:"):
                    total_kb = float(line.split()[1])
                elif line.startswith("MemAvailable:"):
                    avail_kb = float(line.split()[1])
            gib = 1024.0 ** 2
            return round(total_kb / gib, 2), round(avail_kb / gib, 2)
    return 0.0, 0.0


def run_stage1(target_dir: Path = ROOT_DIR) -> dict[str, Any]:
    """Run static hardware pre-check."""
    is_64bit = sys.maxsize > 2**32
    cpu_cores = int(os.cpu_count() or 1)
    total_ram_gb, avail_ram_gb = _get_ram_gb()
    free_disk_mb = round(shutil.disk_usage(target_dir).free / (1024.0 ** 2), 1)

    reasons: list[str] = []
    if not is_64bit:
        reasons.append("32-bit Python/OS detected (64-bit required)")
    if cpu_cores < MIN_CPU_CORES:
        reasons.append(f"CPU cores {cpu_cores} < {MIN_CPU_CORES}")
    if total_ram_gb < MIN_TOTAL_RAM_GB:
        reasons.append(f"Total RAM {total_ram_gb:.2f} GB < {MIN_TOTAL_RAM_GB:.1f} GB")
    if avail_ram_gb < MIN_AVAIL_RAM_GB:
        reasons.append(f"Available RAM {avail_ram_gb:.2f} GB < {MIN_AVAIL_RAM_GB:.1f} GB")
    if free_disk_mb < MIN_FREE_DISK_MB:
        reasons.append(f"Free disk {free_disk_mb:.1f} MB < {MIN_FREE_DISK_MB:.0f} MB")

    return {
        "passed": len(reasons) == 0,
        "platform": platform.platform(),
        "machine": platform.machine(),
        "is_64bit": is_64bit,
        "cpu_cores": cpu_cores,
        "total_ram_gb": total_ram_gb,
        "avail_ram_gb": avail_ram_gb,
        "free_disk_mb": free_disk_mb,
        "reasons": reasons,
    }


def run_stage2_benchmark() -> dict[str, Any]:
    """Measure live Kokoro INT8 Real-Time Factor if installed and model files exist."""
    if not (KOKORO_ONNX_FILE.is_file() and KOKORO_VOICES_FILE.is_file()):
        return {
            "ran": False,
            "passed": False,
            "rtf": None,
            "reason": "Kokoro model files not present in models/kokoro/",
        }
    try:
        from kokoro_onnx import Kokoro  # type: ignore[import-not-found]
    except Exception as exc:
        return {
            "ran": False,
            "passed": False,
            "rtf": None,
            "reason": f"kokoro_onnx not importable: {exc}",
        }

    try:
        kokoro = Kokoro(str(KOKORO_ONNX_FILE), str(KOKORO_VOICES_FILE))
        text = "Light travels in straight lines until it hits a mirror or lens."
        t0 = time.perf_counter()
        samples, sample_rate = kokoro.create(text, voice="af_heart", speed=1.0, lang="en-us")
        elapsed = time.perf_counter() - t0
        audio_s = max(0.001, len(samples) / float(sample_rate))
        rtf = round(elapsed / audio_s, 3)
        return {
            "ran": True,
            "passed": rtf <= MAX_KOKORO_RTF,
            "inference_seconds": round(elapsed, 3),
            "audio_seconds": round(audio_s, 3),
            "rtf": rtf,
            "threshold": MAX_KOKORO_RTF,
            "reason": "" if rtf <= MAX_KOKORO_RTF else f"RTF {rtf:.3f} > {MAX_KOKORO_RTF}",
        }
    except Exception as exc:
        return {
            "ran": True,
            "passed": False,
            "rtf": None,
            "reason": f"Kokoro benchmark failed: {exc}",
        }


def update_env_tts_provider(provider: str, env_path: Path = DEFAULT_ENV_PATH) -> None:
    """Safely update or append ONLY TTS_PREFERRED_PROVIDER in .env without touching other keys."""
    if provider not in {"kokoro", "groq", "edge", "auto"}:
        raise ValueError(f"Unsupported provider: {provider}")
    line = f"TTS_PREFERRED_PROVIDER={provider}"
    if env_path.is_file():
        content = env_path.read_text(encoding="utf-8")
        pattern = re.compile(r"^TTS_PREFERRED_PROVIDER=.*$", re.MULTILINE)
        if pattern.search(content):
            updated = pattern.sub(line, content, count=1)
        else:
            sep = "" if content.endswith("\n") or not content else "\n"
            updated = f"{content}{sep}{line}\n"
        env_path.write_text(updated, encoding="utf-8")
    else:
        env_path.write_text(f"{line}\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="STEMSense 2-stage TTS hardware probe")
    parser.add_argument("--benchmark", action="store_true", help="Run Stage 2 live Kokoro RTF calibration")
    parser.add_argument("--write-env", action="store_true", help="Update TTS_PREFERRED_PROVIDER in .env")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON only")
    parser.add_argument("--output", type=Path, default=DEFAULT_PROFILE_PATH, help="Output profile JSON path")
    args = parser.parse_args(argv)

    stage1 = run_stage1(ROOT_DIR)
    stage2: dict[str, Any] = {"ran": False, "passed": False, "rtf": None, "reason": "Not requested"}
    if stage1["passed"] and args.benchmark:
        stage2 = run_stage2_benchmark()

    if stage1["passed"] and (stage2["passed"] if args.benchmark else True):
        selected_tts = "kokoro"
    else:
        selected_tts = "groq"

    result = {
        "stage1": stage1,
        "stage2": stage2,
        "selected_tts": selected_tts,
    }

    try:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    except Exception:
        pass

    if args.write_env:
        update_env_tts_provider(selected_tts, DEFAULT_ENV_PATH)

    if args.json:
        print(json.dumps(result, indent=2))
    else:
        s1 = stage1
        print("STEMSense Hardware Probe")
        print(f"  CPU:  {s1['cpu_cores']} logical cores ({s1['machine']}, 64-bit={s1['is_64bit']})")
        print(f"  RAM:  {s1['avail_ram_gb']:.2f} GB available / {s1['total_ram_gb']:.2f} GB total")
        print(f"  Disk: {s1['free_disk_mb']:.1f} MB free")
        print(f"  Stage 1: {'PASS' if s1['passed'] else 'FAIL (' + '; '.join(s1['reasons']) + ')'}")
        if stage2["ran"]:
            if stage2["passed"]:
                print(f"  Stage 2: PASS (RTF={stage2['rtf']:.3f})")
            else:
                rtf_part = f"RTF={stage2['rtf']:.3f}; " if stage2.get("rtf") is not None else ""
                reason = stage2.get("reason") or "unknown reason"
                print(f"  Stage 2: FAIL ({rtf_part}{reason})")
        else:
            reason = stage2.get("reason") or "not run"
            print(f"  Stage 2: SKIP ({reason})")
        print(f"  Selected TTS: {selected_tts}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
