"""Offline local ONNX TTS engine backed by Supertonic 3 (`supertonic` package).

Fresh-clone parity:
- Importing this module never downloads weights, touches the network, or loads ONNX sessions.
- Runtime readiness checks verify the installed `supertonic` package and local cached ONNX/style files
  with `auto_download=False`.
- A single lazy singleton model instance is protected by a dedicated lock + single-thread executor
  so background warmers and concurrent SSE prefetch calls never contend on ONNX inference.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import io
import logging
import os
from pathlib import Path
import threading
from typing import Any

import numpy as np

logger = logging.getLogger(__name__)

SUPERTONIC_MODEL_NAME = "supertonic-3"
SUPERTONIC_SAMPLE_RATE = 44100
SUPERTONIC_DEFAULT_STEPS = 6
SUPERTONIC_MIN_SPEED = 0.75
SUPERTONIC_MAX_SPEED = 2.0
# Raw Supertonic 3 output peaks around -8 to -11 dBFS (~0.30-0.41 linear) with a small DC offset,
# which is ~6.5-7.8 dB quieter than Edge Neural (-19.5 to -20.7 dBFS RMS). Normalize gently to
# -2.5 dBFS peak (~0.75 linear, max +9.5 dB gain) so playback matches Edge/Kokoro loudness safely.
SUPERTONIC_TARGET_PEAK = 0.75
SUPERTONIC_MAX_GAIN = 3.0
SUPERTONIC_MIN_PEAK_TO_NORMALIZE = 1e-4
SUPERTONIC_FEMALE_PRESETS: tuple[str, ...] = ("F1", "F2", "F3", "F4", "F5")
SUPERTONIC_MALE_PRESETS: tuple[str, ...] = ("M1", "M2", "M3", "M4", "M5")
SUPERTONIC_PRESETS: tuple[str, ...] = SUPERTONIC_FEMALE_PRESETS + SUPERTONIC_MALE_PRESETS
SUPERTONIC_DEFAULT_EN_PRESET = "F1"
SUPERTONIC_DEFAULT_HI_PRESET = "F1"

# Languages natively supported by Supertonic 3 (`en` and `hi` plus 29 others).
# Regional Indian languages (`ta`, `te`, `ml`, `bn`, `mr`, `kn`) are not in this set
# and default to Edge Neural; if invoked explicitly on Supertonic they map to `"na"`.
SUPERTONIC_SUPPORTED_LANGS: frozenset[str] = frozenset(
    {
        "en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es",
        "et", "fi", "fr", "hi", "hr", "hu", "id", "it", "lt", "lv",
        "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi",
    }
)

_MODEL_INSTANCE: Any | None = None
_STYLE_CACHE: dict[str, Any] = {}
_INSTANCE_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="supertonic-tts")


def get_model_cache_dir(model_name: str = SUPERTONIC_MODEL_NAME) -> Path:
    """Return the local cache directory where Supertonic stores ONNX weights and styles."""
    from supertonic.loader import get_model_cache_dir as _loader_cache_dir

    return Path(_loader_cache_dir(model_name))


def _has_local_weights(model_dir: Path) -> bool:
    """Return True if all required ONNX modules, config, and voice styles exist locally."""
    from supertonic.loader import (
        CFG_REL_PATH,
        UNICODE_INDEXER_REL_PATH,
        VOICE_STYLES_DIR,
        has_all_onnx_modules,
    )

    if not model_dir.is_dir():
        return False
    if not has_all_onnx_modules(model_dir):
        return False
    if not (model_dir / CFG_REL_PATH).is_file():
        return False
    if not (model_dir / UNICODE_INDEXER_REL_PATH).is_file():
        return False
    styles_dir = model_dir / VOICE_STYLES_DIR
    if not styles_dir.is_dir():
        return False
    return all((styles_dir / f"{name}.json").is_file() for name in SUPERTONIC_PRESETS)


def is_supertonic_runtime_ready(model_dir: Path | None = None) -> bool:
    """Safely check whether `supertonic` is installed and local weights exist without downloading."""
    try:
        if importlib.util.find_spec("supertonic") is None:
            return False
        target_dir = Path(model_dir) if model_dir is not None else get_model_cache_dir()
        return _has_local_weights(target_dir)
    except Exception:
        return False


def is_available(model_dir: Path | None = None) -> bool:
    """Alias for `is_supertonic_runtime_ready()`."""
    return is_supertonic_runtime_ready(model_dir=model_dir)


def parse_supertonic_voice_id(voice_id: str | None, norm_lang: str = "en") -> str:
    """Parse a `supertonic:*` or bare preset voice ID into a canonical preset ('F1'-'F5', 'M1'-'M5')."""
    default_preset = SUPERTONIC_DEFAULT_HI_PRESET if norm_lang == "hi" else SUPERTONIC_DEFAULT_EN_PRESET
    if not voice_id:
        return default_preset
    cleaned = voice_id.strip()
    if cleaned.lower().startswith("supertonic:"):
        tail = cleaned.split(":", 1)[1].strip()
        # Handle language-qualified IDs like `supertonic:hi:F1`.
        if ":" in tail:
            tail = tail.rsplit(":", 1)[-1].strip()
        candidate = tail.upper()
    else:
        candidate = cleaned.upper()
    if candidate in SUPERTONIC_PRESETS:
        return candidate
    return default_preset


def is_supertonic_voice_id(voice_id: str | None) -> bool:
    """Return True if `voice_id` explicitly targets Supertonic 3."""
    if not voice_id:
        return False
    cleaned = voice_id.strip()
    if cleaned.lower().startswith("supertonic:"):
        return True
    return cleaned.upper() in SUPERTONIC_PRESETS


def map_lang_code(norm_lang: str | None) -> str:
    """Map an app language code to a Supertonic 3 `lang` argument (`en`, `hi`, ..., or `na`)."""
    if not norm_lang:
        return "en"
    code = norm_lang.strip().lower().split("-")[0].split("_")[0]
    if code in SUPERTONIC_SUPPORTED_LANGS:
        return code
    return "na"


def clamp_speed(rate: float) -> float:
    """Clamp speech speed multiplier to Supertonic's supported `[0.75, 2.0]` range."""
    return max(SUPERTONIC_MIN_SPEED, min(SUPERTONIC_MAX_SPEED, float(rate)))


def get_supertonic_model(model_dir: Path | None = None) -> Any:
    """Lazily initialize the thread-safe Supertonic 3 ONNX singleton with `auto_download=False`."""
    global _MODEL_INSTANCE
    if _MODEL_INSTANCE is not None and model_dir is None:
        return _MODEL_INSTANCE
    with _INSTANCE_LOCK:
        if _MODEL_INSTANCE is not None and model_dir is None:
            return _MODEL_INSTANCE
        target_dir = Path(model_dir) if model_dir is not None else get_model_cache_dir()
        if not _has_local_weights(target_dir):
            raise FileNotFoundError(
                f"Supertonic 3 model files not found in {target_dir}"
            )
        from supertonic import TTS

        intra_threads = max(2, min(8, (os.cpu_count() or 8) // 2))
        instance = TTS(
            model=SUPERTONIC_MODEL_NAME,
            model_dir=target_dir,
            auto_download=False,
            intra_op_num_threads=intra_threads,
            inter_op_num_threads=1,
        )
        if model_dir is None:
            _MODEL_INSTANCE = instance
            _STYLE_CACHE.clear()
        return instance


def _get_voice_style(tts: Any, preset: str) -> Any:
    """Return a cached Supertonic `Style` object for `preset`."""
    cached = _STYLE_CACHE.get(preset)
    if cached is not None and tts is _MODEL_INSTANCE:
        return cached
    style = tts.get_voice_style(preset)
    if tts is _MODEL_INSTANCE:
        _STYLE_CACHE[preset] = style
    return style


def normalize_waveform(
    waveform: np.ndarray,
    *,
    target_peak: float = SUPERTONIC_TARGET_PEAK,
    max_gain: float = SUPERTONIC_MAX_GAIN,
) -> np.ndarray:
    """Remove DC offset and apply capped peak normalization for consistent playback loudness."""
    arr = np.asarray(waveform, dtype=np.float32)
    if arr.ndim == 2:
        arr = arr[0]
    if arr.size == 0:
        return arr
    arr = arr - np.float32(np.mean(arr))
    peak = float(np.max(np.abs(arr)))
    if peak >= SUPERTONIC_MIN_PEAK_TO_NORMALIZE and target_peak > 0.0:
        gain = min(float(max_gain), float(target_peak) / peak)
        arr = arr * np.float32(gain)
    return np.clip(arr, -1.0, 1.0)


def waveform_to_wav_bytes(waveform: np.ndarray, sample_rate: int = SUPERTONIC_SAMPLE_RATE) -> bytes:
    """Convert a float32 Supertonic waveform into in-memory 16-bit PCM mono WAV bytes."""
    import soundfile as sf

    arr = np.asarray(waveform, dtype=np.float32)
    if arr.ndim == 2:
        arr = arr[0]
    arr = np.clip(arr, -1.0, 1.0)
    buf = io.BytesIO()
    sf.write(buf, arr, int(sample_rate), format="WAV", subtype="PCM_16")
    return buf.getvalue()


def synthesize_waveform_sync(
    text: str,
    *,
    voice: str | None = None,
    lang: str = "en",
    speed: float = 1.0,
    steps: int = SUPERTONIC_DEFAULT_STEPS,
    silence_duration: float = 0.0,
    model_dir: Path | None = None,
) -> tuple[np.ndarray, int, float, str]:
    """Synthesize a single utterance to `(mono_float32_samples, sample_rate, duration_ms, preset)`.

    Serialized with `_INFER_LOCK` so warmers and concurrent prefetch calls never contend on ONNX.
    """
    cleaned = text.strip()
    if not cleaned:
        raise ValueError("Cannot synthesize empty text with Supertonic 3.")

    st_lang = map_lang_code(lang)
    preset = parse_supertonic_voice_id(voice, norm_lang=lang)
    clamped_speed = clamp_speed(speed)
    total_steps = max(1, min(100, int(steps)))

    with _INFER_LOCK:
        tts = get_supertonic_model(model_dir=model_dir)
        style = _get_voice_style(tts, preset)
        wav, _dur = tts.synthesize(
            cleaned,
            voice_style=style,
            total_steps=total_steps,
            speed=clamped_speed,
            silence_duration=float(silence_duration),
            lang=st_lang,
            verbose=False,
        )
        sample_rate = int(getattr(tts, "sample_rate", SUPERTONIC_SAMPLE_RATE))

    arr = normalize_waveform(wav)
    duration_ms = (len(arr) / float(sample_rate)) * 1000.0 if sample_rate > 0 else 0.0
    return arr, sample_rate, duration_ms, preset


def synthesize_wav_bytes_sync(
    text: str,
    *,
    voice: str | None = None,
    lang: str = "en",
    speed: float = 1.0,
    steps: int = SUPERTONIC_DEFAULT_STEPS,
    silence_duration: float = 0.2,
    model_dir: Path | None = None,
) -> tuple[bytes, int, float, str]:
    """Synthesize text directly to in-memory 16-bit PCM WAV bytes with no temporary files."""
    arr, sample_rate, duration_ms, preset = synthesize_waveform_sync(
        text,
        voice=voice,
        lang=lang,
        speed=speed,
        steps=steps,
        silence_duration=silence_duration,
        model_dir=model_dir,
    )
    return waveform_to_wav_bytes(arr, sample_rate), sample_rate, duration_ms, preset


def warm_supertonic_sync(voice: str = SUPERTONIC_DEFAULT_EN_PRESET) -> bool:
    """Best-effort synchronous warmup loading ONNX sessions, style, and one silent dummy infer."""
    if not is_supertonic_runtime_ready():
        return False
    try:
        with _INFER_LOCK:
            tts = get_supertonic_model()
            preset = parse_supertonic_voice_id(voice, norm_lang="en")
            style = _get_voice_style(tts, preset)
            # Run a tiny dummy inference to warm ONNX Runtime kernels/allocators, then discard.
            dummy_wav, dummy_dur = tts.synthesize(
                "Hi.",
                voice_style=style,
                total_steps=2,
                speed=1.0,
                silence_duration=0.0,
                lang="en",
                verbose=False,
            )
            del dummy_wav, dummy_dur
        return True
    except Exception as exc:  # noqa: BLE001
        logger.debug("Supertonic warmup skipped: %s", exc)
        return False


def schedule_supertonic_warm(voice: str = SUPERTONIC_DEFAULT_EN_PRESET) -> None:
    """Schedule non-blocking background warmup on the serialized Supertonic executor."""
    if not is_supertonic_runtime_ready():
        return
    try:
        _EXECUTOR.submit(warm_supertonic_sync, voice)
    except Exception as exc:  # noqa: BLE001
        logger.debug("Supertonic background warm scheduling failed: %s", exc)


def get_executor() -> ThreadPoolExecutor:
    """Return the single-thread executor used to serialize Supertonic ONNX inference."""
    return _EXECUTOR


def reset_supertonic_cache() -> None:
    """Clear the cached singleton and voice styles (primarily for testing)."""
    global _MODEL_INSTANCE
    with _INSTANCE_LOCK:
        _MODEL_INSTANCE = None
        _STYLE_CACHE.clear()


async def synthesize_wav_bytes_async(
    text: str,
    *,
    voice: str | None = None,
    lang: str = "en",
    speed: float = 1.0,
    steps: int = SUPERTONIC_DEFAULT_STEPS,
    silence_duration: float = 0.2,
) -> tuple[bytes, int, float, str]:
    """Asynchronously synthesize 16-bit PCM WAV bytes on the serialized Supertonic executor."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _EXECUTOR,
        lambda: synthesize_wav_bytes_sync(
            text,
            voice=voice,
            lang=lang,
            speed=speed,
            steps=steps,
            silence_duration=silence_duration,
        ),
    )


__all__ = [
    "SUPERTONIC_DEFAULT_EN_PRESET",
    "SUPERTONIC_DEFAULT_HI_PRESET",
    "SUPERTONIC_DEFAULT_STEPS",
    "SUPERTONIC_FEMALE_PRESETS",
    "SUPERTONIC_MALE_PRESETS",
    "SUPERTONIC_MAX_GAIN",
    "SUPERTONIC_MAX_SPEED",
    "SUPERTONIC_MIN_PEAK_TO_NORMALIZE",
    "SUPERTONIC_MIN_SPEED",
    "SUPERTONIC_MODEL_NAME",
    "SUPERTONIC_PRESETS",
    "SUPERTONIC_SAMPLE_RATE",
    "SUPERTONIC_SUPPORTED_LANGS",
    "SUPERTONIC_TARGET_PEAK",
    "clamp_speed",
    "get_executor",
    "get_model_cache_dir",
    "get_supertonic_model",
    "is_available",
    "is_supertonic_runtime_ready",
    "is_supertonic_voice_id",
    "map_lang_code",
    "normalize_waveform",
    "parse_supertonic_voice_id",
    "reset_supertonic_cache",
    "schedule_supertonic_warm",
    "synthesize_wav_bytes_async",
    "synthesize_wav_bytes_sync",
    "synthesize_waveform_sync",
    "warm_supertonic_sync",
    "waveform_to_wav_bytes",
]
