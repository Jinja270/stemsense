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
import concurrent.futures
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import importlib.util
import io
import itertools
import logging
import os
from pathlib import Path
import queue
import threading
from typing import Any, Callable, Literal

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

TtsPriority = Literal["high", "normal", "low"]
PRIORITY_RANKS: dict[TtsPriority, int] = {"high": 0, "normal": 1, "low": 2}


def normalize_tts_priority(priority: str | None) -> TtsPriority:
    """Normalize a TTS queue priority string, defaulting None/invalid values to 'normal'."""
    if not isinstance(priority, str):
        return "normal"
    cleaned = priority.strip().lower()
    if cleaned in PRIORITY_RANKS:
        return cleaned  # type: ignore[return-value]
    return "normal"


@dataclass
class _QueuedSupertonicJob:
    rank: int
    seq: int
    fn: Callable[[], Any]
    future: concurrent.futures.Future[Any] | None = None
    loop: asyncio.AbstractEventLoop | None = None
    async_future: asyncio.Future[Any] | None = None
    cancel_check: Callable[[], bool] | None = None
    started: bool = False
    done: bool = False
    cancelled: bool = False


_MODEL_INSTANCE: Any | None = None
_STYLE_CACHE: dict[str, Any] = {}
_INSTANCE_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="supertonic-tts")
_PRIORITY_QUEUE: queue.PriorityQueue[tuple[int, int, _QueuedSupertonicJob]] = queue.PriorityQueue()
_QUEUE_SEQ = itertools.count()
_WORKER_LOCK = threading.Lock()
_WORKER_THREAD: threading.Thread | None = None


def _safe_cancel_check(cancel_check: Callable[[], bool] | None) -> bool:
    if cancel_check is None:
        return False
    try:
        return bool(cancel_check())
    except Exception as exc:  # noqa: BLE001
        logger.debug("Supertonic cancel_check failed: %s", exc)
        return False


def _resolve_async_future_cancel(
    loop: asyncio.AbstractEventLoop | None,
    fut: asyncio.Future[Any] | None,
) -> None:
    if loop is None or fut is None or loop.is_closed():
        return

    def _cancel() -> None:
        if not fut.done():
            fut.cancel()

    try:
        loop.call_soon_threadsafe(_cancel)
    except RuntimeError:
        pass


def _resolve_async_future_result(
    loop: asyncio.AbstractEventLoop | None,
    fut: asyncio.Future[Any] | None,
    value: Any,
) -> None:
    if loop is None or fut is None or loop.is_closed():
        return

    def _set() -> None:
        if not fut.done():
            fut.set_result(value)

    try:
        loop.call_soon_threadsafe(_set)
    except RuntimeError:
        pass


def _resolve_async_future_exception(
    loop: asyncio.AbstractEventLoop | None,
    fut: asyncio.Future[Any] | None,
    exc: BaseException,
) -> None:
    if loop is None or fut is None or loop.is_closed():
        return

    def _set_exc() -> None:
        if not fut.done():
            fut.set_exception(exc)

    try:
        loop.call_soon_threadsafe(_set_exc)
    except RuntimeError:
        pass


def _priority_worker_loop() -> None:
    """Single daemon worker draining Supertonic jobs strictly in (priority_rank, seq) order."""
    while True:
        _rank, _seq, job = _PRIORITY_QUEUE.get()
        try:
            with _WORKER_LOCK:
                if job.started or job.done or job.cancelled:
                    continue
                if (
                    (job.future is not None and job.future.cancelled())
                    or (job.async_future is not None and job.async_future.cancelled())
                    or _safe_cancel_check(job.cancel_check)
                ):
                    job.cancelled = True
                    job.done = True
                    should_cancel = True
                elif job.future is not None and not job.future.set_running_or_notify_cancel():
                    job.cancelled = True
                    job.done = True
                    should_cancel = True
                else:
                    job.started = True
                    should_cancel = False

            if should_cancel:
                if job.future is not None and not job.future.done():
                    job.future.cancel()
                _resolve_async_future_cancel(job.loop, job.async_future)
                continue

            try:
                result = job.fn()
            except concurrent.futures.CancelledError:
                with _WORKER_LOCK:
                    job.cancelled = True
                    job.done = True
                if job.future is not None and not job.future.done():
                    job.future.cancel()
                _resolve_async_future_cancel(job.loop, job.async_future)
            except Exception as exc:  # noqa: BLE001
                with _WORKER_LOCK:
                    job.done = True
                if job.future is not None and not job.future.done():
                    job.future.set_exception(exc)
                _resolve_async_future_exception(job.loop, job.async_future, exc)
            else:
                with _WORKER_LOCK:
                    job.done = True
                if job.future is not None and not job.future.done():
                    job.future.set_result(result)
                _resolve_async_future_result(job.loop, job.async_future, result)
        except Exception as exc:  # noqa: BLE001
            logger.debug("Supertonic priority worker recovered from error: %s", exc)
        finally:
            _PRIORITY_QUEUE.task_done()


def _ensure_worker_locked() -> None:
    global _WORKER_THREAD
    if _WORKER_THREAD is None or not _WORKER_THREAD.is_alive():
        _WORKER_THREAD = threading.Thread(
            target=_priority_worker_loop,
            name="supertonic-priority-tts",
            daemon=True,
        )
        _WORKER_THREAD.start()


def _enqueue_supertonic_job(
    fn: Callable[[], Any],
    *,
    priority: TtsPriority = "normal",
    future: concurrent.futures.Future[Any] | None = None,
    loop: asyncio.AbstractEventLoop | None = None,
    async_future: asyncio.Future[Any] | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> _QueuedSupertonicJob:
    norm_priority = normalize_tts_priority(priority)
    rank = PRIORITY_RANKS[norm_priority]
    job = _QueuedSupertonicJob(
        rank=rank,
        seq=next(_QUEUE_SEQ),
        fn=fn,
        future=future,
        loop=loop,
        async_future=async_future,
        cancel_check=cancel_check,
    )
    with _WORKER_LOCK:
        _ensure_worker_locked()
        _PRIORITY_QUEUE.put((rank, job.seq, job))
    return job


def _promote_supertonic_job(job: _QueuedSupertonicJob, priority: TtsPriority) -> None:
    norm_priority = normalize_tts_priority(priority)
    new_rank = PRIORITY_RANKS[norm_priority]
    with _WORKER_LOCK:
        if job.started or job.done or job.cancelled or new_rank >= job.rank:
            return
        job.rank = new_rank
        _ensure_worker_locked()
        _PRIORITY_QUEUE.put((new_rank, next(_QUEUE_SEQ), job))


async def run_supertonic_priority_async(
    fn: Callable[[], Any],
    *,
    priority: TtsPriority = "normal",
    cancel_check: Callable[[], bool] | None = None,
    on_job_created: Callable[[Callable[[TtsPriority], None]], None] | None = None,
) -> Any:
    """Run a blocking Supertonic job on the single-worker priority queue."""
    loop = asyncio.get_running_loop()
    async_future: asyncio.Future[Any] = loop.create_future()
    job = _enqueue_supertonic_job(
        fn,
        priority=priority,
        loop=loop,
        async_future=async_future,
        cancel_check=cancel_check,
    )
    if on_job_created is not None:
        on_job_created(lambda new_priority: _promote_supertonic_job(job, new_priority))
    return await async_future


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
    """Schedule non-blocking low-priority background warmup on the Supertonic priority queue."""
    if not is_supertonic_runtime_ready():
        return
    try:
        _enqueue_supertonic_job(
            lambda: warm_supertonic_sync(voice),
            priority="low",
        )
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
    priority: TtsPriority = "normal",
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[bytes, int, float, str]:
    """Asynchronously synthesize 16-bit PCM WAV bytes on the serialized Supertonic priority queue."""
    return await run_supertonic_priority_async(
        lambda: synthesize_wav_bytes_sync(
            text,
            voice=voice,
            lang=lang,
            speed=speed,
            steps=steps,
            silence_duration=silence_duration,
        ),
        priority=priority,
        cancel_check=cancel_check,
    )


__all__ = [
    "PRIORITY_RANKS",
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
    "TtsPriority",
    "clamp_speed",
    "get_executor",
    "get_model_cache_dir",
    "get_supertonic_model",
    "is_available",
    "is_supertonic_runtime_ready",
    "is_supertonic_voice_id",
    "map_lang_code",
    "normalize_tts_priority",
    "normalize_waveform",
    "parse_supertonic_voice_id",
    "reset_supertonic_cache",
    "run_supertonic_priority_async",
    "schedule_supertonic_warm",
    "synthesize_wav_bytes_async",
    "synthesize_wav_bytes_sync",
    "synthesize_waveform_sync",
    "warm_supertonic_sync",
    "waveform_to_wav_bytes",
]
