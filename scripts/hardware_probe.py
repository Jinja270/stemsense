#!/usr/bin/env python3
"""2-Stage Hardware Probe & Installer Check for STEMSense TTS provider selection (stdlib only).

Stage 1 (Static Pre-Check):
  - 64-bit architecture
  - >= 4 logical CPU cores
  - >= 4.0 GB total RAM (>= 1.5 GB available)
  - >= 500 MB free disk space

Stage 2 (Live Kokoro RTF Calibration with --benchmark):
  - Synthesizes a short ~3s calibration sentence using kokoro_onnx
  - Measures Real-Time Factor (RTF = inference_seconds / audio_duration_seconds)
  - Passes only if RTF <= 0.85

Installer Check (--installer-check):
  - Emits deterministic JSON inspecting OS architecture, CPU logical/physical cores,
    AVX2/SIMD support, total & available RAM (GB), and free disk space (GB).
  - Computes kokoro_supported (bool), kokoro_tier ("optimal" | "compatible" | "fallback_recommended"),
    and human-readable reason.
  - Optional --bench-kokoro runs live RTF benchmark when Kokoro weights are already present.
"""

from __future__ import annotations

import argparse
import ctypes
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import time
from typing import Any

ROOT_DIR = Path(__file__).resolve().parents[1]
KOKORO_MODEL_DIR = ROOT_DIR / "models" / "kokoro"
KOKORO_ONNX_FILE = KOKORO_MODEL_DIR / "kokoro-v1.0.int8.onnx"
KOKORO_VOICES_FILE = KOKORO_MODEL_DIR / "voices-v1.0.bin"
LAYOUT_MODEL_FILENAME = "doclayout_yolo_docstructbench_imgsz1024.onnx"
LAYOUT_MODEL_MIN_BYTES = 10_000_000
DEFAULT_PROFILE_PATH = ROOT_DIR / "data" / "hardware_profile.json"
DEFAULT_ENV_PATH = ROOT_DIR / ".env"

MIN_CPU_CORES = 4
MIN_TOTAL_RAM_GB = 4.0
MIN_AVAIL_RAM_GB = 1.5
MIN_FREE_DISK_MB = 500.0
MIN_INSTALLER_FREE_DISK_GB = 2.5
OPTIMAL_TOTAL_RAM_GB = 8.0
OPTIMAL_AVAIL_RAM_GB = 3.0
MAX_KOKORO_RTF = 0.85

PF_AVX2_INSTRUCTIONS_AVAILABLE = 40
SUPPORTED_KOKORO_ARCHS = {"x64", "ARM64"}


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


def _get_os_arch() -> str:
    """Return normalized OS architecture string ('x64', 'ARM64', 'x86', etc.)."""
    raw = (
        os.environ.get("PROCESSOR_ARCHITEW6432")
        or os.environ.get("PROCESSOR_ARCHITECTURE")
        or platform.machine()
        or ""
    ).strip().lower()
    if raw in {"amd64", "x86_64", "x64"}:
        return "x64"
    if raw in {"arm64", "aarch64"}:
        return "ARM64"
    if raw in {"x86", "i386", "i686"}:
        return "x86"
    return raw.upper() if raw else "UNKNOWN"


def _get_cpu_counts() -> tuple[int, int]:
    """Return (logical_cores, physical_cores) using stdlib/OS fallbacks."""
    logical = int(os.cpu_count() or 1)
    physical = 0

    if sys.platform == "win32":
        try:
            res = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    "(Get-CimInstance -ClassName Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum",
                ],
                capture_output=True,
                text=True,
                timeout=5,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                check=False,
            )
            out = res.stdout.strip()
            if out.isdigit() and int(out) > 0:
                physical = int(out)
        except Exception:
            physical = 0
    else:
        cpuinfo = Path("/proc/cpuinfo")
        if cpuinfo.is_file():
            try:
                core_pairs: set[tuple[str, str]] = set()
                phys_id = ""
                core_id = ""
                for line in cpuinfo.read_text(encoding="utf-8", errors="ignore").splitlines():
                    if line.startswith("physical id"):
                        phys_id = line.split(":", 1)[1].strip()
                    elif line.startswith("core id"):
                        core_id = line.split(":", 1)[1].strip()
                    elif not line.strip() and phys_id and core_id:
                        core_pairs.add((phys_id, core_id))
                        phys_id = ""
                        core_id = ""
                if phys_id and core_id:
                    core_pairs.add((phys_id, core_id))
                if core_pairs:
                    physical = len(core_pairs)
            except Exception:
                physical = 0

    if physical <= 0:
        physical = max(1, logical // 2) if logical >= 2 else 1
    return logical, min(physical, logical)


def _detect_avx2() -> bool:
    """Detect AVX2 instruction support via ctypes/OS info with safe stdlib fallback."""
    arch = _get_os_arch()
    if arch == "ARM64":
        return False

    if sys.platform == "win32":
        try:
            is_present = ctypes.windll.kernel32.IsProcessorFeaturePresent
            is_present.argtypes = [ctypes.c_uint32]
            is_present.restype = ctypes.c_int
            return bool(is_present(PF_AVX2_INSTRUCTIONS_AVAILABLE))
        except Exception:
            return False

    cpuinfo = Path("/proc/cpuinfo")
    if cpuinfo.is_file():
        try:
            text = cpuinfo.read_text(encoding="utf-8", errors="ignore")
            return bool(re.search(r"\bavx2\b", text, re.IGNORECASE))
        except Exception:
            return False
    return False


def _get_free_disk_gb(target_dir: Path) -> float:
    """Return free disk space in GiB for target_dir (or its nearest existing parent)."""
    probe_path = target_dir.resolve()
    while not probe_path.exists() and probe_path.parent != probe_path:
        probe_path = probe_path.parent
    return round(shutil.disk_usage(probe_path).free / (1024.0 ** 3), 2)


def _is_supertonic_ready() -> bool:
    """Return True if the `supertonic` package and local Supertonic 3 weights are ready."""
    try:
        if importlib.util.find_spec("supertonic") is None:
            return False
        from supertonic.loader import (  # type: ignore[import-not-found]
            CFG_REL_PATH,
            UNICODE_INDEXER_REL_PATH,
            VOICE_STYLES_DIR,
            get_model_cache_dir,
            has_all_onnx_modules,
        )

        model_dir = Path(get_model_cache_dir("supertonic-3"))
        if not model_dir.is_dir():
            return False
        if not has_all_onnx_modules(model_dir):
            return False
        if not (model_dir / CFG_REL_PATH).is_file():
            return False
        if not (model_dir / UNICODE_INDEXER_REL_PATH).is_file():
            return False
        styles_dir = model_dir / VOICE_STYLES_DIR
        return styles_dir.is_dir() and any(styles_dir.glob("*.json"))
    except Exception:
        return False


def _shared_root() -> Path | None:
    env_shared = os.environ.get("STEMSENSE_SHARED_DIR", "").strip()
    if env_shared:
        return Path(env_shared)
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "Programs" / "STEMSense-Shared"
    return None


def _resolve_kokoro_paths() -> tuple[Path, Path]:
    if KOKORO_ONNX_FILE.is_file() and KOKORO_VOICES_FILE.is_file():
        return KOKORO_ONNX_FILE, KOKORO_VOICES_FILE
    shared = _shared_root()
    if shared is not None:
        cand_dir = shared / "models" / "kokoro"
        onnx_c = cand_dir / "kokoro-v1.0.int8.onnx"
        voices_c = cand_dir / "voices-v1.0.bin"
        if onnx_c.is_file() and voices_c.is_file():
            return onnx_c, voices_c
    return KOKORO_ONNX_FILE, KOKORO_VOICES_FILE


def _check_layout_model(target_dir: Path = ROOT_DIR) -> tuple[bool, str | None]:
    """Return (ready, path) for the DocLayout-YOLO ONNX weights under `.cache/models/` or STEMSense-Shared."""
    disabled = os.environ.get("STEMSENSE_DISABLE_YOLO", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if disabled:
        return False, None
    candidates = [target_dir / ".cache" / "models" / LAYOUT_MODEL_FILENAME]
    if target_dir.resolve() != ROOT_DIR.resolve():
        candidates.append(ROOT_DIR / ".cache" / "models" / LAYOUT_MODEL_FILENAME)
    shared = _shared_root()
    if shared is not None:
        candidates.append(shared / ".cache" / "models" / LAYOUT_MODEL_FILENAME)
    for candidate in candidates:
        try:
            if candidate.is_file() and candidate.stat().st_size >= LAYOUT_MODEL_MIN_BYTES:
                return True, str(candidate.resolve())
        except OSError:
            continue
    return False, None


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
    kokoro_onnx, kokoro_voices = _resolve_kokoro_paths()
    if not (kokoro_onnx.is_file() and kokoro_voices.is_file()):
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
        kokoro = Kokoro(str(kokoro_onnx), str(kokoro_voices))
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


def run_installer_check(
    target_dir: Path = ROOT_DIR,
    bench_kokoro: bool = False,
) -> dict[str, Any]:
    """Run deterministic system requirements probe for the Windows installer."""
    arch = _get_os_arch()
    is_64bit = sys.maxsize > 2**32 or arch in SUPPORTED_KOKORO_ARCHS
    logical_cores, physical_cores = _get_cpu_counts()
    avx2_supported = _detect_avx2()
    total_ram_gb, avail_ram_gb = _get_ram_gb()
    free_disk_gb = _get_free_disk_gb(target_dir)

    arch_ok = arch in SUPPORTED_KOKORO_ARCHS and is_64bit
    cpu_ok = logical_cores >= MIN_CPU_CORES
    total_ram_ok = total_ram_gb >= MIN_TOTAL_RAM_GB
    avail_ram_ok = avail_ram_gb >= MIN_AVAIL_RAM_GB
    disk_ok = free_disk_gb >= MIN_INSTALLER_FREE_DISK_GB

    failure_reasons: list[str] = []
    if not arch_ok:
        failure_reasons.append(f"Unsupported architecture '{arch}' (Windows x64 or ARM64 required)")
    if not cpu_ok:
        failure_reasons.append(f"CPU logical cores {logical_cores} < {MIN_CPU_CORES}")
    if not total_ram_ok:
        failure_reasons.append(f"Total RAM {total_ram_gb:.2f} GB < {MIN_TOTAL_RAM_GB:.1f} GB")
    if not avail_ram_ok:
        failure_reasons.append(f"Available RAM {avail_ram_gb:.2f} GB < {MIN_AVAIL_RAM_GB:.1f} GB")
    if not disk_ok:
        failure_reasons.append(f"Free disk {free_disk_gb:.2f} GB < {MIN_INSTALLER_FREE_DISK_GB:.1f} GB")

    kokoro_supported = len(failure_reasons) == 0
    if not kokoro_supported:
        kokoro_tier = "fallback_recommended"
        reason = "Kokoro offline TTS not recommended: " + "; ".join(failure_reasons) + "."
    elif (
        (avx2_supported or arch == "ARM64")
        and total_ram_gb >= OPTIMAL_TOTAL_RAM_GB
        and avail_ram_gb >= OPTIMAL_AVAIL_RAM_GB
    ):
        kokoro_tier = "optimal"
        simd_note = "AVX2 enabled for fast INT8 ONNX" if avx2_supported else "ARM64 NEON SIMD available"
        reason = (
            f"Hardware meets optimal Kokoro INT8 requirements "
            f"({arch}, {logical_cores} logical cores, {total_ram_gb:.1f} GB RAM, {free_disk_gb:.1f} GB free disk; {simd_note})."
        )
    else:
        kokoro_tier = "compatible"
        simd_note = "AVX2 present" if avx2_supported else "AVX2 not detected (slower INT8 inference)"
        reason = (
            f"Hardware meets minimum Kokoro INT8 requirements "
            f"({arch}, {logical_cores} logical cores, {total_ram_gb:.1f} GB RAM, {free_disk_gb:.1f} GB free disk; {simd_note})."
        )

    layout_model_ready, layout_model_path = _check_layout_model(target_dir)

    result: dict[str, Any] = {
        "os": platform.platform(),
        "platform": sys.platform,
        "arch": arch,
        "is_64bit": is_64bit,
        "cpu_logical_cores": logical_cores,
        "cpu_physical_cores": physical_cores,
        "avx2_supported": avx2_supported,
        "total_ram_gb": total_ram_gb,
        "avail_ram_gb": avail_ram_gb,
        "free_disk_gb": free_disk_gb,
        "target_dir": str(target_dir.resolve()),
        "supertonic_supported": kokoro_supported,
        "supertonic_tier": kokoro_tier,
        "kokoro_supported": kokoro_supported,
        "kokoro_tier": kokoro_tier,
        "layout_model_ready": layout_model_ready,
        "layout_model_path": layout_model_path,
        "reason": reason,
        "checks": {
            "arch_ok": arch_ok,
            "cpu_ok": cpu_ok,
            "total_ram_ok": total_ram_ok,
            "avail_ram_ok": avail_ram_ok,
            "disk_ok": disk_ok,
            "avx2_ok": avx2_supported,
        },
        "benchmark": None,
    }

    if bench_kokoro:
        _k_onnx, _k_voices = _resolve_kokoro_paths()
        if _k_onnx.is_file() and _k_voices.is_file():
            result["benchmark"] = run_stage2_benchmark()
        else:
            result["benchmark"] = {
                "ran": False,
                "passed": False,
                "rtf": None,
                "reason": "Kokoro weights not present in models/kokoro/",
            }

    return result


def update_env_tts_provider(provider: str, env_path: Path = DEFAULT_ENV_PATH) -> None:
    """Safely update or append ONLY TTS_PREFERRED_PROVIDER in .env without touching other keys."""
    if provider not in {"supertonic", "kokoro", "groq", "edge", "auto"}:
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
    parser.add_argument("--bench-kokoro", action="store_true", help="Run Kokoro RTF benchmark if weights exist")
    parser.add_argument("--installer-check", action="store_true", help="Emit deterministic JSON probe for installer")
    parser.add_argument("--target-dir", type=Path, default=ROOT_DIR, help="Install directory for free disk check")
    parser.add_argument("--write-env", action="store_true", help="Update TTS_PREFERRED_PROVIDER in .env")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON only")
    parser.add_argument("--output", type=Path, default=DEFAULT_PROFILE_PATH, help="Output profile JSON path")
    args = parser.parse_args(argv)

    if args.installer_check:
        installer_result = run_installer_check(
            target_dir=args.target_dir,
            bench_kokoro=args.bench_kokoro or args.benchmark,
        )
        print(json.dumps(installer_result, indent=2))
        return 0

    stage1 = run_stage1(args.target_dir)
    stage2: dict[str, Any] = {"ran": False, "passed": False, "rtf": None, "reason": "Not requested"}
    if stage1["passed"] and (args.benchmark or args.bench_kokoro):
        stage2 = run_stage2_benchmark()

    if stage1["passed"] and (stage2["passed"] if (args.benchmark or args.bench_kokoro) else True):
        selected_tts = "supertonic" if _is_supertonic_ready() else "kokoro"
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
