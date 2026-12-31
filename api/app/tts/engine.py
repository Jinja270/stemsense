"""Humanized neural TTS engine backed by edge-tts with exact word timestamps and real pauses."""

from __future__ import annotations

import asyncio
import concurrent.futures
from concurrent.futures import ThreadPoolExecutor
import contextvars
from dataclasses import asdict, dataclass
import hashlib
import io
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import threading
import time
from typing import Any, Callable
import unicodedata
import uuid
import wave
import weakref

class _LazyEdgeTtsProxy:
    """Defer importing `edge_tts` (~640 ms cold cost) until Edge TTS is actually accessed."""

    __slots__ = ("_mod",)

    def __init__(self) -> None:
        object.__setattr__(self, "_mod", None)

    def _load(self) -> Any:
        mod = object.__getattribute__(self, "_mod")
        if mod is None:
            import edge_tts as _real_edge_tts

            mod = _real_edge_tts
            object.__setattr__(self, "_mod", mod)
        return mod

    def __getattr__(self, name: str) -> Any:
        return getattr(self._load(), name)

    def __setattr__(self, name: str, value: Any) -> None:
        setattr(self._load(), name, value)

    def __delattr__(self, name: str) -> None:
        delattr(self._load(), name)


edge_tts: Any = _LazyEdgeTtsProxy()

from .humanizer import SentenceChunk, split_into_sentences
from .supertonic_engine import (
    PRIORITY_RANKS as _SUPERTONIC_PRIORITY_RANKS,
    SUPERTONIC_SAMPLE_RATE,
    TtsPriority,
    get_executor as _get_supertonic_executor,
    is_supertonic_runtime_ready,
    is_supertonic_voice_id,
    normalize_tts_priority,
    parse_supertonic_voice_id,
    run_supertonic_priority_async,
    schedule_supertonic_warm,
    synthesize_waveform_sync as _synthesize_supertonic_waveform_sync,
)

__all__ = [
    "CACHE_KEY_RE",
    "DEFAULT_CACHE_DIR",
    "DEFAULT_VOICES",
    "SUPPORTED_VOICES",
    "SentenceTiming",
    "TtsResult",
    "WordTiming",
    "get_cached_audio_path",
    "get_effective_tts_provider",
    "is_kokoro_runtime_ready",
    "is_supertonic_runtime_ready",
    "list_supported_voices",
    "resolve_voice",
    "resolve_voice_async",
    "schedule_supertonic_warm",
    "synthesize_speech",
    "synthesize_speech_async",
]

SAMPLE_RATE = 24000
CHANNELS = 1
BYTES_PER_SAMPLE = 2
MS_TO_BYTES = SAMPLE_RATE * BYTES_PER_SAMPLE // 1000  # 48 bytes per ms at 24kHz s16le mono
FRAME_SAMPLES_20MS = SAMPLE_RATE // 50  # 480 samples
FINAL_TAIL_SILENCE_MS = 100
SAFETY_TAIL_MS = 60
MAX_EXTRA_ACTIVE_MS = 120
ACTIVE_RMS_THRESHOLD = 100.0
FADE_OUT_MS = 10

DEFAULT_CACHE_DIR = Path(".cache") / "tts"
KOKORO_MODEL_DIR = Path(__file__).resolve().parents[3] / "models" / "kokoro"
KOKORO_ONNX_FILE = "kokoro-v1.0.int8.onnx"
KOKORO_VOICES_FILE = "voices-v1.0.bin"
_KOKORO_INSTANCE: Any | None = None
_KOKORO_LOCK = threading.Lock()
_KOKORO_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="kokoro-tts")
CACHE_KEY_RE = re.compile(r"^[a-f0-9]{16,64}$")
_CACHE_SCHEMA_VERSION = 3
ORPHEUS_MODEL = "canopylabs/orpheus-v1-english"
ORPHEUS_WHISPER_MODEL = "whisper-large-v3-turbo"
ORPHEUS_MAX_CHARS = 195

logger = logging.getLogger(__name__)

# In-memory circuit breaker for Groq Orpheus TTS rate limits (monotonic timestamp).
_ORPHEUS_COOLDOWN_UNTIL: float = 0.0
_ORPHEUS_DEFAULT_TPD_COOLDOWN_S: float = 300.0
_ORPHEUS_DEFAULT_TPM_COOLDOWN_S: float = 60.0
_ORPHEUS_RETRY_AFTER_RE = re.compile(
    r"try\s+again\s+in\s+((?:\d+(?:\.\d+)?\s*(?:h|ms|m|s)\s*)+)",
    re.IGNORECASE,
)
_DURATION_PART_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(h|ms|m|s)", re.IGNORECASE)

class _InflightMeta:
    """Tracks active waiters and optional priority-promotion callback for an in-flight TTS task."""

    def __init__(self, priority: TtsPriority) -> None:
        self.priority: TtsPriority = priority
        self.waiters: int = 1
        self._promote_fn: Callable[[TtsPriority], None] | None = None

    def set_promote_fn(self, fn: Callable[[TtsPriority], None]) -> None:
        self._promote_fn = fn
        if _SUPERTONIC_PRIORITY_RANKS[self.priority] < _SUPERTONIC_PRIORITY_RANKS["low"]:
            fn(self.priority)

    def promote(self, new_priority: TtsPriority) -> None:
        if _SUPERTONIC_PRIORITY_RANKS[new_priority] < _SUPERTONIC_PRIORITY_RANKS[self.priority]:
            self.priority = new_priority
            if self._promote_fn is not None:
                self._promote_fn(new_priority)


# Per-event-loop in-flight synthesis deduplication so concurrent/prefetched calls coalesce cleanly.
_INFLIGHT_SYNTHESIS: weakref.WeakKeyDictionary[
    asyncio.AbstractEventLoop,
    dict[tuple[str, str], asyncio.Task[TtsResult]],
] = weakref.WeakKeyDictionary()
_INFLIGHT_META: weakref.WeakKeyDictionary[asyncio.Task[Any], _InflightMeta] = (
    weakref.WeakKeyDictionary()
)
_CURRENT_PROMOTE_CB: contextvars.ContextVar[Callable[[Callable[[TtsPriority], None]], None] | None] = (
    contextvars.ContextVar("_CURRENT_PROMOTE_CB", default=None)
)

SUPPORTED_VOICES: tuple[dict[str, Any], ...] = (
    {
        "id": "supertonic:F1",
        "label": "F1 (Offline, Supertonic 3)",
        "short_label": "F1 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": True,
        "provider": "supertonic",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "supertonic:F2",
        "label": "F2 (Offline, Supertonic 3)",
        "short_label": "F2 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "supertonic:F3",
        "label": "F3 (Offline, Supertonic 3)",
        "short_label": "F3 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "supertonic:F4",
        "label": "F4 (Offline, Supertonic 3)",
        "short_label": "F4 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "supertonic:F5",
        "label": "F5 (Offline, Supertonic 3)",
        "short_label": "F5 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "supertonic:M1",
        "label": "M1 (Offline, Supertonic 3)",
        "short_label": "M1 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "supertonic:M2",
        "label": "M2 (Offline, Supertonic 3)",
        "short_label": "M2 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "supertonic:M3",
        "label": "M3 (Offline, Supertonic 3)",
        "short_label": "M3 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "supertonic:M4",
        "label": "M4 (Offline, Supertonic 3)",
        "short_label": "M4 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "supertonic:M5",
        "label": "M5 (Offline, Supertonic 3)",
        "short_label": "M5 (Supertonic)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "supertonic:hi:F1",
        "label": "F1 HI (Offline, Supertonic 3)",
        "short_label": "F1 HI (Supertonic)",
        "lang": "hi",
        "locale": "hi-IN",
        "gender": "Female",
        "default": True,
        "provider": "supertonic",
        "fallback": "hi-IN-SwaraNeural",
    },
    {
        "id": "supertonic:hi:M1",
        "label": "M1 HI (Offline, Supertonic 3)",
        "short_label": "M1 HI (Supertonic)",
        "lang": "hi",
        "locale": "hi-IN",
        "gender": "Male",
        "default": False,
        "provider": "supertonic",
        "fallback": "hi-IN-MadhurNeural",
    },
    {
        "id": "kokoro:af_heart",
        "label": "Heart (Offline, Kokoro INT8)",
        "short_label": "Heart (Kokoro)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "kokoro",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "kokoro:af_bella",
        "label": "Bella (Offline, Kokoro INT8)",
        "short_label": "Bella (Kokoro)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "kokoro",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "kokoro:am_adam",
        "label": "Adam (Offline, Kokoro INT8)",
        "short_label": "Adam (Kokoro)",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "kokoro",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "kokoro:bf_emma",
        "label": "Emma UK (Offline, Kokoro INT8)",
        "short_label": "Emma (Kokoro)",
        "lang": "en",
        "locale": "en-GB",
        "gender": "Female",
        "default": False,
        "provider": "kokoro",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "kokoro:hf_alpha",
        "label": "Alpha HI (Offline, Kokoro INT8)",
        "short_label": "Alpha (Kokoro)",
        "lang": "hi",
        "locale": "hi-IN",
        "gender": "Female",
        "default": True,
        "provider": "kokoro",
        "fallback": "hi-IN-SwaraNeural",
    },
    {
        "id": "orpheus:autumn",
        "label": "Autumn (Studio, Orpheus)",
        "short_label": "Autumn",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "orpheus:diana",
        "label": "Diana (Studio, Orpheus)",
        "short_label": "Diana",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "orpheus:hannah",
        "label": "Hannah (Studio, Orpheus)",
        "short_label": "Hannah",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AvaMultilingualNeural",
    },
    {
        "id": "orpheus:daniel",
        "label": "Daniel (Studio, Orpheus)",
        "short_label": "Daniel",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "orpheus:austin",
        "label": "Austin (Studio, Orpheus)",
        "short_label": "Austin",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "orpheus:troy",
        "label": "Troy (Studio, Orpheus)",
        "short_label": "Troy",
        "lang": "en",
        "locale": "en-US",
        "gender": "Male",
        "default": False,
        "provider": "orpheus",
        "fallback": "en-US-AndrewNeural",
    },
    {
        "id": "en-US-AvaMultilingualNeural",
        "label": "Ava (Edge Neural)",
        "short_label": "Ava",
        "lang": "en",
        "locale": "en-US",
        "gender": "Female",
        "default": False,
        "provider": "edge",
        "fallback": "en-US-AvaNeural",
    },
    {
        "id": "hi-IN-SwaraNeural",
        "label": "Swara (Hindi)",
        "short_label": "Swara",
        "lang": "hi",
        "locale": "hi-IN",
        "gender": "Female",
        "default": False,
        "fallback": "hi-IN-MadhurNeural",
    },
    {
        "id": "hi-IN-MadhurNeural",
        "label": "Madhur (Hindi)",
        "short_label": "Madhur",
        "lang": "hi",
        "locale": "hi-IN",
        "gender": "Male",
        "default": False,
        "fallback": "hi-IN-SwaraNeural",
    },
    # Regional Indian Edge Neural TTS voices
    {"id": "ta-IN-PallaviNeural", "label": "Pallavi (Tamil, Edge Neural)", "short_label": "Pallavi (Tamil)", "lang": "ta", "locale": "ta-IN", "gender": "Female", "default": True, "fallback": "ta-IN-ValluvarNeural"},
    {"id": "ta-IN-ValluvarNeural", "label": "Valluvar (Tamil, Edge Neural)", "short_label": "Valluvar (Tamil)", "lang": "ta", "locale": "ta-IN", "gender": "Male", "default": False, "fallback": "ta-IN-PallaviNeural"},
    {"id": "te-IN-ShrutiNeural", "label": "Shruti (Telugu, Edge Neural)", "short_label": "Shruti (Telugu)", "lang": "te", "locale": "te-IN", "gender": "Female", "default": True, "fallback": "te-IN-MohanNeural"},
    {"id": "te-IN-MohanNeural", "label": "Mohan (Telugu, Edge Neural)", "short_label": "Mohan (Telugu)", "lang": "te", "locale": "te-IN", "gender": "Male", "default": False, "fallback": "te-IN-ShrutiNeural"},
    {"id": "ml-IN-SobhanaNeural", "label": "Sobhana (Malayalam, Edge Neural)", "short_label": "Sobhana (Malayalam)", "lang": "ml", "locale": "ml-IN", "gender": "Female", "default": True, "fallback": "ml-IN-MidhunNeural"},
    {"id": "ml-IN-MidhunNeural", "label": "Midhun (Malayalam, Edge Neural)", "short_label": "Midhun (Malayalam)", "lang": "ml", "locale": "ml-IN", "gender": "Male", "default": False, "fallback": "ml-IN-SobhanaNeural"},
    {"id": "bn-IN-TanishaaNeural", "label": "Tanishaa (Bengali, Edge Neural)", "short_label": "Tanishaa (Bengali)", "lang": "bn", "locale": "bn-IN", "gender": "Female", "default": True, "fallback": "bn-IN-BashkarNeural"},
    {"id": "bn-IN-BashkarNeural", "label": "Bashkar (Bengali, Edge Neural)", "short_label": "Bashkar (Bengali)", "lang": "bn", "locale": "bn-IN", "gender": "Male", "default": False, "fallback": "bn-IN-TanishaaNeural"},
    {"id": "mr-IN-AarohiNeural", "label": "Aarohi (Marathi, Edge Neural)", "short_label": "Aarohi (Marathi)", "lang": "mr", "locale": "mr-IN", "gender": "Female", "default": True, "fallback": "mr-IN-ManoharNeural"},
    {"id": "mr-IN-ManoharNeural", "label": "Manohar (Marathi, Edge Neural)", "short_label": "Manohar (Marathi)", "lang": "mr", "locale": "mr-IN", "gender": "Male", "default": False, "fallback": "mr-IN-AarohiNeural"},
    {"id": "kn-IN-SapnaNeural", "label": "Sapna (Kannada, Edge Neural)", "short_label": "Sapna (Kannada)", "lang": "kn", "locale": "kn-IN", "gender": "Female", "default": True, "fallback": "kn-IN-GaganNeural"},
    {"id": "kn-IN-GaganNeural", "label": "Gagan (Kannada, Edge Neural)", "short_label": "Gagan (Kannada)", "lang": "kn", "locale": "kn-IN", "gender": "Male", "default": False, "fallback": "kn-IN-SapnaNeural"},
)

DEFAULT_VOICES: dict[str, str] = {
    "en": "supertonic:F1",
    "hi": "supertonic:hi:F1",
    "ta": "ta-IN-PallaviNeural",
    "te": "te-IN-ShrutiNeural",
    "ml": "ml-IN-SobhanaNeural",
    "bn": "bn-IN-TanishaaNeural",
    "mr": "mr-IN-AarohiNeural",
    "kn": "kn-IN-SapnaNeural",
}

_VOICE_MAP: dict[str, dict[str, Any]] = {v["id"]: v for v in SUPPORTED_VOICES}
_FALLBACK_IDS: set[str] = {v["fallback"] for v in SUPPORTED_VOICES}
_KNOWN_REMOTE_VOICES: set[str] | None = None

# Synonym table to align humanized spoken tokens back to original textbook tokens.
_SPOKEN_TO_DISPLAY_HINTS: dict[str, tuple[str, ...]] = {
    "figure": ("fig", "fig."),
    "figures": ("figs", "figs."),
    "equation": ("eq", "eq."),
    "equations": ("eqs", "eqs."),
    "example": ("e.g.", "eg", "e.g"),
    "for": ("e.g.", "eg"),
    "that": ("i.e.", "ie"),
    "is": ("i.e.", "ie"),
    "versus": ("vs", "vs."),
    "number": ("no", "no."),
    "serial": ("s.", "s.no", "sr."),
    "approximately": ("approx", "approx."),
    "and": ("etc", "etc."),
    "so": ("etc", "etc."),
    "on": ("etc", "etc."),
    "doctor": ("dr", "dr."),
    "mister": ("mr", "mr."),
    "misses": ("mrs", "mrs."),
    "professor": ("prof", "prof."),
    "ohm": ("ω", "ohm"),
    "ohms": ("ω", "ohms"),
    "ओम": ("ω", "ओम"),
    "volt": ("v", "volt"),
    "volts": ("v", "volts"),
    "वोल्ट": ("v", "वोल्ट"),
    "ampere": ("a", "ampere"),
    "amperes": ("a", "amperes"),
    "एम्पियर": ("a", "एम्पियर"),
    "watt": ("w", "watt"),
    "watts": ("w", "watts"),
    "वाट": ("w", "वाट"),
    "joule": ("j", "joule"),
    "joules": ("j", "joules"),
    "coulomb": ("c", "coulomb"),
    "coulombs": ("c", "coulombs"),
    "hertz": ("hz", "hertz"),
    "newton": ("n", "newton"),
    "newtons": ("n", "newtons"),
    "meter": ("m", "meter"),
    "meters": ("m", "meters"),
    "equals": ("=",),
    "बराबर": ("=",),
    "times": ("×", "*"),
    "गुणा": ("×",),
    "divided": ("/", "÷"),
    "by": ("/", "÷"),
    "बटा": ("/",),
    "leads": ("→",),
    "to": ("→",),
    "plus": ("±", "+"),
    "or": ("±",),
    "minus": ("±", "-"),
    "degrees": ("°c", "°f"),
    "celsius": ("°c",),
    "fahrenheit": ("°f",),
    "sixteen": ("1600s", "1637", "1678"),
    "seventeen": ("1700s",),
    "eighteen": ("1800s", "mid-1800s", "early-1800s", "late-1800s", "1801"),
    "nineteen": ("1900s", "mid-1900s", "early-1900s", "late-1900s"),
    "twenty": ("2000s", "2020s"),
    "hundreds": ("1600s", "1700s", "1800s", "1900s", "mid-1800s"),
}


@dataclass(frozen=True)
class WordTiming:
    """Word-level timestamp synchronized with the stitched output MP3."""

    word: str
    start_ms: float
    end_ms: float
    sentence_index: int
    display_token_index: int | None = None
    display_word: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SentenceTiming:
    """Sentence-level span within the stitched output MP3."""

    index: int
    text: str
    display_text: str
    start_ms: float
    end_ms: float
    pause_after_ms: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class TtsResult:
    """Synthesized neural speech artifact and exact word/sentence timing metadata."""

    cache_key: str
    audio_path: Path
    audio_url: str
    duration_ms: float
    voice: str
    lang: str
    rate: float
    spoken_text: str
    sentences: list[SentenceTiming]
    word_timings: list[WordTiming]
    cached: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "cache_key": self.cache_key,
            "audio_url": self.audio_url,
            "duration_ms": self.duration_ms,
            "voice": self.voice,
            "lang": self.lang,
            "rate": self.rate,
            "spoken_text": self.spoken_text,
            "sentences": [s.to_dict() for s in self.sentences],
            "word_timings": [w.to_dict() for w in self.word_timings],
            "cached": self.cached,
        }


_SUPPORTED_LANGS = ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn")


def _normalize_lang(lang: str | None) -> str:
    if not lang:
        return "en"
    raw = lang.strip().lower()
    prefix = raw.split("-")[0].split("_")[0]
    return prefix if prefix in _SUPPORTED_LANGS else "en"


def _clamp_rate(rate: float) -> float:
    return max(0.5, min(2.0, float(rate)))


def _format_edge_rate(rate: float) -> str:
    pct = int(round((_clamp_rate(rate) - 1.0) * 100))
    return f"{pct:+d}%"


def _resolve_kokoro_model_dir() -> Path:
    """Resolve Kokoro model directory preferring local models/kokoro/, then STEMSense-Shared."""
    if (KOKORO_MODEL_DIR / KOKORO_ONNX_FILE).is_file() and (
        KOKORO_MODEL_DIR / KOKORO_VOICES_FILE
    ).is_file():
        return KOKORO_MODEL_DIR
    shared_root = os.environ.get("STEMSENSE_SHARED_DIR", "").strip()
    if not shared_root and os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        shared_root = str(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "STEMSense-Shared")
    if shared_root:
        shared_dir = Path(shared_root) / "models" / "kokoro"
        if (shared_dir / KOKORO_ONNX_FILE).is_file() and (shared_dir / KOKORO_VOICES_FILE).is_file():
            return shared_dir
    return KOKORO_MODEL_DIR


def is_kokoro_runtime_ready() -> bool:
    """Return True if kokoro_onnx is importable and local INT8 model files exist."""
    try:
        import importlib.util

        if importlib.util.find_spec("kokoro_onnx") is None:
            return False
    except Exception:
        return False
    model_dir = _resolve_kokoro_model_dir()
    return (model_dir / KOKORO_ONNX_FILE).is_file() and (
        model_dir / KOKORO_VOICES_FILE
    ).is_file()


def get_effective_tts_provider(preferred: str | None = None) -> str:
    """Resolve effective primary TTS provider ('supertonic', 'kokoro', 'groq', or 'edge')."""
    if preferred is None:
        env_pref = os.environ.get("TTS_PREFERRED_PROVIDER")
        if env_pref and env_pref.strip():
            preferred = env_pref
        else:
            try:
                from api.app.config import get_settings

                preferred = get_settings().TTS_PREFERRED_PROVIDER
            except Exception:
                preferred = "auto"
    pref = str(preferred or "auto").strip().lower()
    if pref == "edge":
        return "edge"
    if pref == "groq":
        return "groq"
    if pref == "kokoro":
        return "kokoro"
    if pref == "supertonic":
        return "supertonic"
    if is_supertonic_runtime_ready():
        return "supertonic"
    if is_kokoro_runtime_ready():
        return "kokoro"
    return "groq"


def _default_voice_for_provider(norm_lang: str, provider: str) -> str:
    if provider == "edge":
        if norm_lang == "en":
            return "en-US-AvaMultilingualNeural"
        if norm_lang == "hi":
            return "hi-IN-SwaraNeural"
        return DEFAULT_VOICES.get(norm_lang, "en-US-AvaMultilingualNeural")
    if provider == "groq":
        if norm_lang == "en":
            return "orpheus:hannah"
        if norm_lang == "hi":
            return "hi-IN-SwaraNeural"
        return DEFAULT_VOICES.get(norm_lang, "en-US-AvaMultilingualNeural")
    if provider == "kokoro":
        if norm_lang == "en":
            return "kokoro:af_heart"
        if norm_lang == "hi":
            return "kokoro:hf_alpha"
        return DEFAULT_VOICES.get(norm_lang, "en-US-AvaMultilingualNeural")
    return DEFAULT_VOICES.get(norm_lang, "supertonic:F1")


def list_supported_voices(preferred_provider: str | None = None) -> list[dict[str, Any]]:
    """Return curated neural voice definitions ordered for the active TTS provider."""
    provider = get_effective_tts_provider(preferred_provider)
    supertonic_ready = is_supertonic_runtime_ready()
    out: list[dict[str, Any]] = []
    for v in SUPPORTED_VOICES:
        v_provider = v.get("provider")
        if provider in {"groq", "edge"} and v_provider in {"supertonic", "kokoro"}:
            continue
        if provider == "kokoro" and v_provider == "supertonic" and not supertonic_ready:
            continue
        item = dict(v)
        item_lang = str(item.get("lang", "en"))
        item["default"] = item["id"] == _default_voice_for_provider(item_lang, provider)
        out.append(item)
    if provider == "kokoro":
        out.sort(key=lambda item: (0 if item.get("provider") == "kokoro" else 1))
    return out


def _pick_candidate_voice(
    lang: str,
    voice: str | None,
    preferred_provider: str | None = None,
) -> str:
    norm_lang = _normalize_lang(lang)
    provider = get_effective_tts_provider(preferred_provider)
    if voice:
        cleaned = voice.strip()
        if cleaned in _VOICE_MAP or cleaned in _FALLBACK_IDS:
            return cleaned
        if is_supertonic_voice_id(cleaned):
            preset = parse_supertonic_voice_id(cleaned, norm_lang=norm_lang)
            if norm_lang == "hi" and f"supertonic:hi:{preset}" in _VOICE_MAP:
                return f"supertonic:hi:{preset}"
            if f"supertonic:{preset}" in _VOICE_MAP:
                return f"supertonic:{preset}"
            return f"supertonic:{preset}"
    return _default_voice_for_provider(norm_lang, provider)


def resolve_voice(lang: str = "en", voice: str | None = None) -> str:
    """Synchronously resolve the requested or default voice using known availability."""
    candidate = _pick_candidate_voice(lang, voice)
    if _KNOWN_REMOTE_VOICES is not None and candidate not in _KNOWN_REMOTE_VOICES:
        meta = _VOICE_MAP.get(candidate)
        if meta and meta.get("fallback") in _KNOWN_REMOTE_VOICES:
            return str(meta["fallback"])
    return candidate


async def resolve_voice_async(
    lang: str = "en",
    voice: str | None = None,
    *,
    verify_remote: bool = True,
) -> str:
    """Resolve voice and optionally verify availability via edge_tts.list_voices()."""
    global _KNOWN_REMOTE_VOICES
    candidate = _pick_candidate_voice(lang, voice)
    if verify_remote and _KNOWN_REMOTE_VOICES is None:
        try:
            voices = await edge_tts.list_voices()
            _KNOWN_REMOTE_VOICES = {
                v["ShortName"] for v in voices if isinstance(v, dict) and "ShortName" in v
            }
        except Exception:
            return candidate

    if _KNOWN_REMOTE_VOICES is not None and candidate not in _KNOWN_REMOTE_VOICES:
        meta = _VOICE_MAP.get(candidate)
        if meta and meta.get("fallback") in _KNOWN_REMOTE_VOICES:
            return str(meta["fallback"])
    return candidate


def _compute_cache_key(
    text: str,
    lang: str,
    voice: str,
    rate: float,
    *,
    skip_timestamps: bool = False,
) -> str:
    payload_dict: dict[str, Any] = {
        "v": _CACHE_SCHEMA_VERSION,
        "text": text,
        "lang": lang,
        "voice": voice,
        "rate": round(rate, 3),
    }
    if skip_timestamps:
        payload_dict["st"] = True
    payload = json.dumps(payload_dict, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _resolve_ffmpeg_exe() -> str | None:
    """Resolve system ffmpeg or bundled imageio-ffmpeg binary, or None if unavailable."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        return None
    return None


def _pcm_to_wav_bytes(pcm_bytes: bytes, sample_rate: int, channels: int = 1) -> bytes:
    """Wrap raw signed 16-bit little-endian PCM in a valid WAV container using stdlib wave."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(BYTES_PER_SAMPLE)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def _detect_audio_ext(audio_bytes: bytes) -> str:
    """Return '.wav' for RIFF/WAVE payloads and '.mp3' otherwise."""
    if len(audio_bytes) >= 12 and audio_bytes[:4] == b"RIFF" and audio_bytes[8:12] == b"WAVE":
        return ".wav"
    return ".mp3"


def get_cached_audio_path(cache_key: str, cache_dir: Path | None = None) -> Path | None:
    """Return the cached audio path (.mp3 or .wav) for a valid cache_key, or None if invalid/missing."""
    if not cache_key or not CACHE_KEY_RE.fullmatch(cache_key):
        return None
    base = (cache_dir or DEFAULT_CACHE_DIR).resolve()
    for ext in (".mp3", ".wav"):
        target = (base / f"{cache_key}{ext}").resolve()
        if target.parent == base and target.is_file():
            return target
    return None


def _decode_mp3_to_pcm(mp3_bytes: bytes) -> bytes:
    """Decode MP3 bytes to mono 24kHz signed 16-bit little-endian PCM via ffmpeg."""
    ffmpeg_exe = _resolve_ffmpeg_exe()
    if ffmpeg_exe is None:
        raise FileNotFoundError("ffmpeg executable not found (install ffmpeg or imageio-ffmpeg).")
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-v",
            "error",
            "-i",
            "pipe:0",
            "-f",
            "s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            str(CHANNELS),
            "pipe:1",
        ],
        input=mp3_bytes,
        capture_output=True,
        check=True,
        timeout=60,
    )
    return proc.stdout


def _encode_pcm_to_mp3(pcm_bytes: bytes) -> bytes:
    """Encode mono 24kHz s16le PCM to a clean single-stream MP3 with Xing duration header."""
    ffmpeg_exe = _resolve_ffmpeg_exe()
    if ffmpeg_exe is None:
        raise FileNotFoundError("ffmpeg executable not found (install ffmpeg or imageio-ffmpeg).")
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-v",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            str(CHANNELS),
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "48k",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            str(CHANNELS),
            "-write_xing",
            "1",
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=pcm_bytes,
        capture_output=True,
        check=True,
        timeout=60,
    )
    return proc.stdout


def _trim_trailing_silence(pcm_bytes: bytes, last_word_end_ms: float | None) -> bytes:
    """Trim edge-tts's ~900ms internal trailing dead silence without clipping final consonants."""
    total_samples = len(pcm_bytes) // BYTES_PER_SAMPLE
    if total_samples == 0:
        return pcm_bytes

    if last_word_end_ms is None:
        return pcm_bytes

    start_sample = min(total_samples, max(0, int(round(last_word_end_ms * SAMPLE_RATE / 1000.0))))
    max_scan_sample = min(
        total_samples,
        start_sample + int(round(MAX_EXTRA_ACTIVE_MS * SAMPLE_RATE / 1000.0)),
    )
    last_active_sample = start_sample

    if max_scan_sample > start_sample:
        tail_bytes = pcm_bytes[start_sample * BYTES_PER_SAMPLE : max_scan_sample * BYTES_PER_SAMPLE]
        usable_samples = len(tail_bytes) // BYTES_PER_SAMPLE
        if usable_samples > 0:
            samples = struct.unpack(f"<{usable_samples}h", tail_bytes[: usable_samples * 2])
            for offset in range(0, usable_samples, FRAME_SAMPLES_20MS):
                window = samples[offset : offset + FRAME_SAMPLES_20MS]
                if not window:
                    break
                rms = math.sqrt(sum(s * s for s in window) / len(window))
                if rms > ACTIVE_RMS_THRESHOLD:
                    last_active_sample = start_sample + offset + len(window)

    cut_sample = min(
        total_samples,
        last_active_sample + int(round(SAFETY_TAIL_MS * SAMPLE_RATE / 1000.0)),
    )
    if cut_sample >= total_samples:
        return pcm_bytes

    trimmed = bytearray(pcm_bytes[: cut_sample * BYTES_PER_SAMPLE])
    # Gentle 10ms linear fade-out to avoid any discontinuity click.
    fade_samples = min(cut_sample, int(round(FADE_OUT_MS * SAMPLE_RATE / 1000.0)))
    if fade_samples > 1:
        start_fade = (cut_sample - fade_samples) * BYTES_PER_SAMPLE
        vals = list(struct.unpack(f"<{fade_samples}h", trimmed[start_fade:]))
        for i in range(fade_samples):
            scale = 1.0 - (i / float(fade_samples))
            vals[i] = int(round(vals[i] * scale))
        trimmed[start_fade:] = struct.pack(f"<{fade_samples}h", *vals)
    return bytes(trimmed)


def _silence_pcm(duration_ms: int) -> bytes:
    """Return exact zero-filled mono 24kHz s16le PCM silence of duration_ms."""
    if duration_ms <= 0:
        return b""
    samples = int(round(duration_ms * SAMPLE_RATE / 1000.0))
    return b"\x00\x00" * samples


def _norm_token(token: str) -> str:
    return token.strip().strip(".,;:!?\"'()[]{}`*।॥–—").lower()


def _matches_display_token(spoken_norm: str, display_raw: str) -> bool:
    disp_norm = _norm_token(display_raw)
    if not spoken_norm or not disp_norm:
        return False
    if spoken_norm == disp_norm:
        return True
    # Match numerator/denominator inside compact ratios like "V/I" or "1.5V"
    if len(spoken_norm) == 1 and spoken_norm.isalpha():
        if re.search(rf"(?<![a-z]){re.escape(spoken_norm)}(?![a-z])", disp_norm):
            return True
    elif len(spoken_norm) >= 2 and len(disp_norm) >= 2:
        if disp_norm.startswith(spoken_norm) or spoken_norm.startswith(disp_norm):
            return True
        if spoken_norm in disp_norm or disp_norm in spoken_norm:
            return True
    hints = _SPOKEN_TO_DISPLAY_HINTS.get(spoken_norm)
    if hints:
        disp_low = display_raw.strip().lower()
        for hint in hints:
            if disp_norm == hint or disp_low == hint or hint in disp_low:
                return True
    return False


def _align_sentence_words(
    raw_words: list[dict[str, Any]],
    display_sentence: str,
    token_offset: int,
) -> list[tuple[int | None, str | None]]:
    """Map spoken WordBoundary tokens monotonically back to display text token indices."""
    disp_tokens = display_sentence.split()
    if not disp_tokens:
        return [(None, None) for _ in raw_words]

    mappings: list[tuple[int | None, str | None]] = []
    cursor = 0
    last_matched: int | None = None

    for item in raw_words:
        spoken_norm = _norm_token(str(item.get("text", "")))
        matched_idx: int | None = None

        # Search forward within a small window to skip unvoiced punctuation tokens.
        upper = min(len(disp_tokens), cursor + 5)
        for idx in range(cursor, upper):
            if _matches_display_token(spoken_norm, disp_tokens[idx]):
                matched_idx = idx
                cursor = idx + 1
                break

        # If this is a multi-word expansion continuation (e.g. "example" after "for" for "e.g."),
        # attach it to the previous matched display token when it matches its hints.
        if matched_idx is None and last_matched is not None:
            if _matches_display_token(spoken_norm, disp_tokens[last_matched]):
                matched_idx = last_matched

        if matched_idx is not None:
            last_matched = matched_idx
            mappings.append((token_offset + matched_idx, disp_tokens[matched_idx]))
        else:
            mappings.append((None, None))

    return mappings


async def _synthesize_sentence_edge(
    text: str,
    voice: str,
    edge_rate: str,
    timeout_s: float = 14.0,
) -> tuple[bytes, list[dict[str, Any]], str]:
    """Call edge-tts with timeout, paired neural fallback, and return (audio, words, used_voice)."""
    meta = _VOICE_MAP.get(voice)
    candidate_voices: list[str] = [voice]
    if meta and meta.get("fallback") and meta["fallback"] not in candidate_voices:
        candidate_voices.append(str(meta["fallback"]))
    if voice.startswith("en-US-") and "en-US-AriaNeural" not in candidate_voices:
        candidate_voices.append("en-US-AriaNeural")

    last_exc: Exception | None = None
    for idx, cur_voice in enumerate(candidate_voices):
        try:
            async def _run(_v: str = cur_voice) -> tuple[bytes, list[dict[str, Any]]]:
                communicate = edge_tts.Communicate(
                    text,
                    _v,
                    rate=edge_rate,
                    boundary="WordBoundary",
                )
                audio = bytearray()
                words: list[dict[str, Any]] = []
                async for chunk in communicate.stream():
                    chunk_type = chunk.get("type")
                    if chunk_type == "audio":
                        audio.extend(chunk.get("data", b""))
                    elif chunk_type == "WordBoundary":
                        words.append(chunk)
                if not audio:
                    raise RuntimeError(f"Empty audio stream from {_v}")
                return bytes(audio), words

            audio_bytes, raw_words = await asyncio.wait_for(_run(), timeout=timeout_s)
            return audio_bytes, raw_words, cur_voice
        except Exception as exc:
            last_exc = exc
            if idx < len(candidate_voices) - 1:
                await asyncio.sleep(0.25)
    raise RuntimeError(f"edge-tts failed across {candidate_voices}: {last_exc}") from last_exc


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / f".{path.name}.tmp.{os.getpid()}.{uuid.uuid4().hex}"
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    data = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    _atomic_write_bytes(path, data)


def _load_cached_result(cache_key: str, cache_dir: Path) -> TtsResult | None:
    meta_path = cache_dir / f"{cache_key}.json"
    if not meta_path.is_file():
        return None
    try:
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
        preferred_ext = raw.get("audio_ext") if raw.get("audio_ext") in {".mp3", ".wav"} else None
        candidates = [preferred_ext] if preferred_ext else [".mp3", ".wav"]
        if preferred_ext == ".mp3":
            candidates.append(".wav")
        elif preferred_ext == ".wav":
            candidates.append(".mp3")
        audio_path: Path | None = None
        audio_ext = ".mp3"
        for ext in candidates:
            p = cache_dir / f"{cache_key}{ext}"
            if p.is_file():
                audio_path = p
                audio_ext = ext
                break
        if audio_path is None:
            return None
        sentences = [SentenceTiming(**s) for s in raw["sentences"]]
        word_timings = [WordTiming(**w) for w in raw["word_timings"]]
        return TtsResult(
            cache_key=cache_key,
            audio_path=audio_path,
            audio_url=f"/api/v1/tts/audio/{cache_key}{audio_ext}",
            duration_ms=float(raw["duration_ms"]),
            voice=str(raw["voice"]),
            lang=str(raw["lang"]),
            rate=float(raw["rate"]),
            spoken_text=str(raw["spoken_text"]),
            sentences=sentences,
            word_timings=word_timings,
            cached=True,
        )
    except Exception:
        return None


def _synthesize_and_stitch_chunks(
    chunks: list[SentenceChunk],
    sentence_outputs: list[tuple[bytes, list[dict[str, Any]]]],
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    """Decode sentence MP3s, trim internal dead tail, insert exact pauses, and stitch once."""
    pcm_parts: list[bytes] = []
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    spoken_parts: list[str] = []

    cumulative_ms = 0.0
    display_token_offset = 0

    for i, (chunk, (mp3_bytes, raw_words)) in enumerate(zip(chunks, sentence_outputs)):
        if not mp3_bytes:
            continue

        raw_pcm = _decode_mp3_to_pcm(mp3_bytes)
        last_word_end_ms: float | None = None
        if raw_words:
            last_ev = raw_words[-1]
            last_word_end_ms = (
                float(last_ev.get("offset", 0)) + float(last_ev.get("duration", 0))
            ) / 10_000.0

        trimmed_pcm = _trim_trailing_silence(raw_pcm, last_word_end_ms)
        seg_duration_ms = len(trimmed_pcm) / float(MS_TO_BYTES)

        sent_start_ms = cumulative_ms
        sent_end_ms = cumulative_ms + seg_duration_ms
        is_last = i == len(chunks) - 1
        pause_ms = FINAL_TAIL_SILENCE_MS if is_last else chunk.pause_after_ms

        alignments = _align_sentence_words(raw_words, chunk.display_text, display_token_offset)
        display_token_offset += len(chunk.display_text.split())

        for ev, (disp_idx, disp_word) in zip(raw_words, alignments):
            start_ms = cumulative_ms + float(ev.get("offset", 0)) / 10_000.0
            dur_ms = float(ev.get("duration", 0)) / 10_000.0
            end_ms = start_ms + dur_ms
            word_timings.append(
                WordTiming(
                    word=str(ev.get("text", "")),
                    start_ms=round(start_ms, 1),
                    end_ms=round(end_ms, 1),
                    sentence_index=chunk.index,
                    display_token_index=disp_idx,
                    display_word=disp_word,
                )
            )

        sentences.append(
            SentenceTiming(
                index=chunk.index,
                text=chunk.text,
                display_text=chunk.display_text,
                start_ms=round(sent_start_ms, 1),
                end_ms=round(sent_end_ms, 1),
                pause_after_ms=pause_ms,
            )
        )
        spoken_parts.append(chunk.text)

        pcm_parts.append(trimmed_pcm)
        if pause_ms > 0:
            pcm_parts.append(_silence_pcm(pause_ms))
        cumulative_ms += seg_duration_ms + pause_ms

    stitched_pcm = b"".join(pcm_parts)
    if not stitched_pcm:
        return b"", 0.0, [], [], ""

    mp3_out = _encode_pcm_to_mp3(stitched_pcm)
    total_duration_ms = round(len(stitched_pcm) / float(MS_TO_BYTES), 1)
    return mp3_out, total_duration_ms, sentences, word_timings, " ".join(spoken_parts)


def _split_words_across_sentences(
    chunks: list[SentenceChunk],
    raw_words: list[dict[str, Any]],
) -> list[list[dict[str, Any]]]:
    """Partition WordBoundary events from one paragraph call back into each SentenceChunk."""
    if len(chunks) <= 1:
        return [list(raw_words)] if chunks else []

    counts = [max(1, len(c.text.split())) for c in chunks]
    buckets: list[list[dict[str, Any]]] = [[] for _ in chunks]
    n_words = len(raw_words)
    if n_words == 0:
        return buckets

    # Prefer natural prosodic gaps (>= 220ms) as sentence boundaries when count matches.
    gap_indices: list[tuple[int, float]] = []
    for i in range(n_words - 1):
        end_i = (float(raw_words[i].get("offset", 0)) + float(raw_words[i].get("duration", 0))) / 10_000.0
        start_next = float(raw_words[i + 1].get("offset", 0)) / 10_000.0
        gap_indices.append((i + 1, start_next - end_i))

    target_breaks = len(chunks) - 1
    big_gaps = [g for g in gap_indices if g[1] >= 220.0]
    if len(big_gaps) == target_breaks:
        split_points = sorted(g[0] for g in big_gaps)
    else:
        # Proportional word-count partition snapped to the nearest local gap within +/- 2 words.
        total_est = sum(counts)
        split_points = []
        running = 0
        prev_pt = 0
        for c_idx in range(target_breaks):
            running += counts[c_idx]
            approx_pt = int(round(n_words * (running / float(total_est))))
            approx_pt = max(prev_pt + 1, min(n_words - (target_breaks - c_idx), approx_pt))
            best_pt = approx_pt
            best_gap = -1.0
            for idx_pt, gap_ms in gap_indices:
                if prev_pt < idx_pt < n_words - (target_breaks - c_idx - 1) and abs(idx_pt - approx_pt) <= 2:
                    if gap_ms > best_gap:
                        best_gap = gap_ms
                        best_pt = idx_pt
            split_points.append(best_pt)
            prev_pt = best_pt

    cursor = 0
    for b_idx, pt in enumerate(split_points):
        buckets[b_idx] = raw_words[cursor:pt]
        cursor = pt
    buckets[-1] = raw_words[cursor:]
    return buckets


def _synthesize_paragraph_prosody_pcm(
    chunks: list[SentenceChunk],
    mp3_bytes: bytes,
    raw_words: list[dict[str, Any]],
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    """Decode one full-paragraph edge-tts stream and widen full-stop pauses smoothly.

    Preserves natural cross-sentence intonation, pitch arcs, and breathing while ensuring
    every full stop / paragraph break has an unmistakable human-paced pause.
    """
    raw_pcm = _decode_mp3_to_pcm(mp3_bytes)
    total_raw_samples = len(raw_pcm) // BYTES_PER_SAMPLE
    if total_raw_samples == 0:
        return b"", 0.0, [], [], ""

    buckets = _split_words_across_sentences(chunks, raw_words)
    pcm_parts: list[bytes] = []
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    spoken_parts: list[str] = []

    raw_cursor_sample = 0
    out_cursor_ms = 0.0
    display_token_offset = 0

    for i, (chunk, s_words) in enumerate(zip(chunks, buckets)):
        is_last = i == len(chunks) - 1
        if s_words:
            last_ev = s_words[-1]
            raw_end_ms = (
                float(last_ev.get("offset", 0)) + float(last_ev.get("duration", 0))
            ) / 10_000.0
        else:
            raw_end_ms = (total_raw_samples / float(SAMPLE_RATE)) * 1000.0

        # Choose slice point in the middle of the native gap before the next sentence.
        if not is_last and i + 1 < len(buckets) and buckets[i + 1]:
            next_start_ms = float(buckets[i + 1][0].get("offset", 0)) / 10_000.0
            native_gap_ms = max(0.0, next_start_ms - raw_end_ms)
            cut_ms = raw_end_ms + (native_gap_ms * 0.5)
            target_gap_ms = float(chunk.pause_after_ms)
            extra_silence_ms = int(round(max(0.0, target_gap_ms - native_gap_ms)))
        else:
            cut_ms = min(
                (total_raw_samples / float(SAMPLE_RATE)) * 1000.0,
                raw_end_ms + SAFETY_TAIL_MS,
            )
            extra_silence_ms = FINAL_TAIL_SILENCE_MS

        cut_sample = min(total_raw_samples, max(raw_cursor_sample, int(round(cut_ms * SAMPLE_RATE / 1000.0))))
        seg_pcm = raw_pcm[raw_cursor_sample * BYTES_PER_SAMPLE : cut_sample * BYTES_PER_SAMPLE]
        seg_ms = len(seg_pcm) / float(MS_TO_BYTES)

        raw_start_ms = (raw_cursor_sample / float(SAMPLE_RATE)) * 1000.0
        shift_ms = out_cursor_ms - raw_start_ms

        alignments = _align_sentence_words(s_words, chunk.display_text, display_token_offset)
        display_token_offset += len(chunk.display_text.split())

        for ev, (disp_idx, disp_word) in zip(s_words, alignments):
            ev_start = float(ev.get("offset", 0)) / 10_000.0 + shift_ms
            ev_dur = float(ev.get("duration", 0)) / 10_000.0
            word_timings.append(
                WordTiming(
                    word=str(ev.get("text", "")),
                    start_ms=round(max(0.0, ev_start), 1),
                    end_ms=round(max(0.0, ev_start + ev_dur), 1),
                    sentence_index=chunk.index,
                    display_token_index=disp_idx,
                    display_word=disp_word,
                )
            )

        sentences.append(
            SentenceTiming(
                index=chunk.index,
                text=chunk.text,
                display_text=chunk.display_text,
                start_ms=round(out_cursor_ms, 1),
                end_ms=round(out_cursor_ms + seg_ms, 1),
                pause_after_ms=chunk.pause_after_ms if not is_last else FINAL_TAIL_SILENCE_MS,
            )
        )
        spoken_parts.append(chunk.text)

        pcm_parts.append(seg_pcm)
        if extra_silence_ms > 0:
            pcm_parts.append(_silence_pcm(extra_silence_ms))
        out_cursor_ms += seg_ms + extra_silence_ms
        raw_cursor_sample = cut_sample

    stitched_pcm = b"".join(pcm_parts)
    if not stitched_pcm:
        return b"", 0.0, [], [], ""
    mp3_out = _encode_pcm_to_mp3(stitched_pcm)
    total_duration_ms = round(len(stitched_pcm) / float(MS_TO_BYTES), 1)
    return mp3_out, total_duration_ms, sentences, word_timings, " ".join(spoken_parts)


def _split_long_sentence_for_orpheus(text: str, max_chars: int = ORPHEUS_MAX_CHARS) -> list[str]:
    """Split a single sentence > max_chars cleanly on clause/word boundaries."""
    cleaned = text.strip()
    if len(cleaned) <= max_chars:
        return [cleaned] if cleaned else []

    out: list[str] = []
    # Prefer splitting at commas / semicolons / em-dashes first.
    clauses = re.split(r"(?<=[,;:])\s+", cleaned)
    current = ""
    for clause in clauses:
        if not current:
            candidate = clause
        elif len(current) + 1 + len(clause) <= max_chars:
            current = f"{current} {clause}"
            continue
        else:
            out.append(current)
            candidate = clause

        if len(candidate) <= max_chars:
            current = candidate
        else:
            words = candidate.split()
            buf = ""
            for w in words:
                if not buf:
                    buf = w
                elif len(buf) + 1 + len(w) <= max_chars:
                    buf = f"{buf} {w}"
                else:
                    out.append(buf)
                    buf = w
            current = buf
    if current:
        out.append(current)
    return out


def _group_chunks_for_orpheus(
    chunks: list[SentenceChunk],
    max_chars: int = ORPHEUS_MAX_CHARS,
) -> list[tuple[str, int]]:
    """Pack consecutive short sentences up to max_chars so Orpheus never silently truncates."""
    groups: list[tuple[str, int]] = []
    buf_text = ""
    buf_pause = 0
    for ch in chunks:
        pieces = _split_long_sentence_for_orpheus(ch.text, max_chars=max_chars)
        for p_idx, piece in enumerate(pieces):
            is_last_piece = p_idx == len(pieces) - 1
            piece_pause = ch.pause_after_ms if is_last_piece else 120
            if not buf_text:
                buf_text = piece
                buf_pause = piece_pause
            elif len(buf_text) + 1 + len(piece) <= max_chars:
                buf_text = f"{buf_text} {piece}"
                buf_pause = piece_pause
            else:
                groups.append((buf_text, buf_pause))
                buf_text = piece
                buf_pause = piece_pause
    if buf_text:
        groups.append((buf_text, buf_pause))
    return groups


def _apply_atempo_pcm(pcm_bytes: bytes, rate: float) -> bytes:
    """Time-scale mono 24kHz s16le PCM cleanly via ffmpeg atempo (pitch-preserving)."""
    if abs(rate - 1.0) <= 0.02 or not pcm_bytes:
        return pcm_bytes
    ffmpeg_exe = _resolve_ffmpeg_exe()
    if ffmpeg_exe is None:
        raise FileNotFoundError("ffmpeg executable not found (install ffmpeg or imageio-ffmpeg).")
    clamped = max(0.5, min(2.0, rate))
    proc = subprocess.run(
        [
            ffmpeg_exe,
            "-v",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            str(CHANNELS),
            "-i",
            "pipe:0",
            "-filter:a",
            f"atempo={clamped:.3f}",
            "-f",
            "s16le",
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            str(CHANNELS),
            "pipe:1",
        ],
        input=pcm_bytes,
        capture_output=True,
        check=True,
        timeout=60,
    )
    return proc.stdout


def _proportional_word_timings(
    chunks: list[SentenceChunk],
    total_duration_ms: float,
) -> tuple[list[SentenceTiming], list[WordTiming]]:
    """Fallback proportional word/sentence timings if Whisper alignment is unavailable."""
    all_words = sum(max(1, len(c.display_text.split())) for c in chunks)
    cursor_ms = 0.0
    sentences: list[SentenceTiming] = []
    timings: list[WordTiming] = []
    disp_offset = 0
    for c in chunks:
        toks = c.display_text.split() or [c.text]
        seg_ms = max(250.0, total_duration_ms * (len(toks) / float(all_words)))
        per_w = seg_ms / float(len(toks))
        s_start = cursor_ms
        for i, tok in enumerate(toks):
            w_start = s_start + i * per_w
            timings.append(
                WordTiming(
                    word=tok,
                    start_ms=round(w_start, 1),
                    end_ms=round(w_start + per_w * 0.88, 1),
                    sentence_index=c.index,
                    display_token_index=disp_offset + i,
                    display_word=tok,
                )
            )
        disp_offset += len(toks)
        sentences.append(
            SentenceTiming(
                index=c.index,
                text=c.text,
                display_text=c.display_text,
                start_ms=round(s_start, 1),
                end_ms=round(s_start + seg_ms, 1),
                pause_after_ms=c.pause_after_ms,
            )
        )
        cursor_ms += seg_ms
    return sentences, timings


def _synthesize_supertonic_block_sync(
    chunks: list[SentenceChunk],
    voice_id: str,
    norm_lang: str,
    rate: float,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    """Synthesize sentence chunks offline using Supertonic 3 ONNX with real pauses and word timings."""
    import numpy as np

    preset = parse_supertonic_voice_id(voice_id, norm_lang=norm_lang)
    pcm_parts: list[bytes] = []
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    spoken_parts: list[str] = []
    offset_ms = 0.0
    output_sr = SUPERTONIC_SAMPLE_RATE

    for idx, chunk in enumerate(chunks):
        if cancel_check is not None and cancel_check():
            raise concurrent.futures.CancelledError()
        text = chunk.text.strip()
        if not text:
            continue
        spoken_parts.append(text)
        arr, sr, dur_ms, _used_preset = _synthesize_supertonic_waveform_sync(
            text,
            voice=preset,
            lang=norm_lang,
            speed=rate,
            silence_duration=0.0,
        )
        output_sr = int(sr) if sr else SUPERTONIC_SAMPLE_RATE
        pcm_int16 = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")
        pcm_bytes = pcm_int16.tobytes()

        sent_start = offset_ms
        sent_end = sent_start + dur_ms
        sentences.append(
            SentenceTiming(
                index=idx,
                text=text,
                display_text=chunk.display_text,
                start_ms=round(sent_start, 2),
                end_ms=round(sent_end, 2),
                pause_after_ms=chunk.pause_after_ms,
            )
        )

        # Proportional word-level timestamps preserving Devanagari combining matras (Mc/Mn).
        words = [w for w in text.split() if w]
        if words and dur_ms > 0:
            weights = [
                max(
                    1,
                    sum(
                        1
                        for ch in w
                        if not unicodedata.category(ch).startswith(("P", "Z"))
                    ),
                )
                for w in words
            ]
            total_w = float(sum(weights))
            cursor = sent_start
            for w_text, w_wt in zip(words, weights):
                w_dur = dur_ms * (w_wt / total_w)
                word_timings.append(
                    WordTiming(
                        word=w_text,
                        start_ms=round(cursor, 2),
                        end_ms=round(cursor + w_dur, 2),
                        sentence_index=idx,
                    )
                )
                cursor += w_dur

        pcm_parts.append(pcm_bytes)
        offset_ms = sent_end

        if chunk.pause_after_ms > 0 and idx < len(chunks) - 1:
            silence_samples = int(output_sr * (chunk.pause_after_ms / 1000.0))
            if silence_samples > 0:
                pcm_parts.append(b"\x00\x00" * silence_samples)
                offset_ms += (silence_samples / float(output_sr)) * 1000.0

    tail_samples = int(output_sr * (FINAL_TAIL_SILENCE_MS / 1000.0))
    pcm_parts.append(b"\x00\x00" * tail_samples)
    offset_ms += FINAL_TAIL_SILENCE_MS

    full_pcm = b"".join(pcm_parts)
    # Return in-memory 16-bit PCM WAV directly (zero ffmpeg.exe subprocess spawn per chunk).
    wav_bytes = _pcm_to_wav_bytes(full_pcm, output_sr, channels=1)
    return wav_bytes, offset_ms, sentences, word_timings, " ".join(spoken_parts)


async def _synthesize_supertonic_block_async(
    chunks: list[SentenceChunk],
    voice_id: str,
    norm_lang: str,
    rate: float,
    priority: TtsPriority = "normal",
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    norm_priority = normalize_tts_priority(priority)
    promote_cb = _CURRENT_PROMOTE_CB.get()
    return await run_supertonic_priority_async(
        lambda: _synthesize_supertonic_block_sync(
            chunks,
            voice_id,
            norm_lang,
            rate,
            cancel_check=cancel_check,
        ),
        priority=norm_priority,
        cancel_check=cancel_check,
        on_job_created=promote_cb,
    )


def _get_kokoro_model() -> Any:
    """Lazily load local Kokoro-82M INT8 ONNX model (thread-safe singleton)."""
    global _KOKORO_INSTANCE
    if _KOKORO_INSTANCE is not None:
        return _KOKORO_INSTANCE
    with _KOKORO_LOCK:
        if _KOKORO_INSTANCE is not None:
            return _KOKORO_INSTANCE
        model_dir = _resolve_kokoro_model_dir()
        model_path = model_dir / KOKORO_ONNX_FILE
        voices_path = model_dir / KOKORO_VOICES_FILE
        if not model_path.is_file() or not voices_path.is_file():
            raise FileNotFoundError(
                f"Kokoro INT8 model files not found in {model_dir}"
            )
        import onnxruntime as ort  # type: ignore[import-not-found]
        from kokoro_onnx import Kokoro  # type: ignore[import-not-found]

        # Pin intra-op threads to avoid E-core thrashing on hybrid Intel CPUs (2x faster on i9-13900H).
        so = ort.SessionOptions()
        so.intra_op_num_threads = max(2, min(8, (os.cpu_count() or 8) // 2))
        so.inter_op_num_threads = 1
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess = ort.InferenceSession(
            str(model_path),
            sess_options=so,
            providers=["CPUExecutionProvider"],
        )
        _KOKORO_INSTANCE = Kokoro.from_session(sess, str(voices_path))
        return _KOKORO_INSTANCE


def _synthesize_kokoro_block_sync(
    chunks: list[SentenceChunk],
    voice_name: str,
    norm_lang: str,
    rate: float,
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    """Synthesize sentence chunks offline using Kokoro INT8 with real pauses and word timings."""
    import numpy as np

    kokoro = _get_kokoro_model()
    k_lang = "hi" if norm_lang == "hi" else ("en-gb" if voice_name.startswith("b") else "en-us")
    speed = max(0.65, min(1.85, float(rate)))

    pcm_parts: list[bytes] = []
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    spoken_parts: list[str] = []
    offset_ms = 0.0
    output_sr = SAMPLE_RATE

    for idx, chunk in enumerate(chunks):
        text = chunk.text.strip()
        if not text:
            continue
        spoken_parts.append(text)
        samples, sr = kokoro.create(text, voice=voice_name, speed=speed, lang=k_lang)
        output_sr = int(sr) if sr else SAMPLE_RATE
        # Convert float32 [-1, 1] -> int16 mono PCM bytes
        arr = np.asarray(samples, dtype=np.float32)
        arr = np.clip(arr, -1.0, 1.0)
        pcm_int16 = (arr * 32767.0).astype("<i2")
        pcm_bytes = pcm_int16.tobytes()
        dur_ms = (len(pcm_int16) / float(sr)) * 1000.0

        sent_start = offset_ms
        sent_end = sent_start + dur_ms
        sentences.append(
            SentenceTiming(
                index=idx,
                text=text,
                display_text=chunk.display_text,
                start_ms=round(sent_start, 2),
                end_ms=round(sent_end, 2),
                pause_after_ms=chunk.pause_after_ms,
            )
        )

        # Proportional word-level timestamps preserving Devanagari combining matras (Mc/Mn).
        words = [w for w in text.split() if w]
        if words and dur_ms > 0:
            weights = [
                max(
                    1,
                    sum(
                        1
                        for ch in w
                        if not unicodedata.category(ch).startswith(("P", "Z"))
                    ),
                )
                for w in words
            ]
            total_w = float(sum(weights))
            cursor = sent_start
            for w_text, w_wt in zip(words, weights):
                w_dur = dur_ms * (w_wt / total_w)
                word_timings.append(
                    WordTiming(
                        word=w_text,
                        start_ms=round(cursor, 2),
                        end_ms=round(cursor + w_dur, 2),
                        sentence_index=idx,
                    )
                )
                cursor += w_dur

        pcm_parts.append(pcm_bytes)
        offset_ms = sent_end

        if chunk.pause_after_ms > 0 and idx < len(chunks) - 1:
            silence_samples = int(sr * (chunk.pause_after_ms / 1000.0))
            if silence_samples > 0:
                pcm_parts.append(b"\x00\x00" * silence_samples)
                offset_ms += (silence_samples / float(sr)) * 1000.0

    # Trailing tail silence
    tail_samples = int(output_sr * (FINAL_TAIL_SILENCE_MS / 1000.0))
    pcm_parts.append(b"\x00\x00" * tail_samples)
    offset_ms += FINAL_TAIL_SILENCE_MS

    full_pcm = b"".join(pcm_parts)
    # Encode mono s16le PCM -> MP3 via ffmpeg using actual sample rate (or WAV fallback)
    ffmpeg_exe = _resolve_ffmpeg_exe()
    if ffmpeg_exe is not None:
        try:
            proc = subprocess.run(
                [
                    ffmpeg_exe,
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "s16le",
                    "-ar",
                    str(output_sr),
                    "-ac",
                    "1",
                    "-i",
                    "pipe:0",
                    "-codec:a",
                    "libmp3lame",
                    "-q:a",
                    "4",
                    "-f",
                    "mp3",
                    "pipe:1",
                ],
                input=full_pcm,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=True,
                timeout=60,
            )
            return proc.stdout, offset_ms, sentences, word_timings, " ".join(spoken_parts)
        except (OSError, subprocess.SubprocessError) as exc:
            logger.warning(
                "ffmpeg MP3 encode failed for Kokoro TTS (%s); falling back to pure-Python WAV.",
                exc,
            )
    else:
        logger.warning(
            "ffmpeg executable not found for Kokoro TTS; falling back to pure-Python WAV."
        )
    wav_bytes = _pcm_to_wav_bytes(full_pcm, output_sr, channels=1)
    return wav_bytes, offset_ms, sentences, word_timings, " ".join(spoken_parts)


async def _synthesize_kokoro_block_async(
    chunks: list[SentenceChunk],
    voice_name: str,
    norm_lang: str,
    rate: float,
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _KOKORO_EXECUTOR,
        _synthesize_kokoro_block_sync,
        chunks,
        voice_name,
        norm_lang,
        rate,
    )


async def _synthesize_orpheus_block_async(
    chunks: list[SentenceChunk],
    orpheus_voice: str,
    rate: float,
    *,
    skip_timestamps: bool = False,
) -> tuple[bytes, float, list[SentenceTiming], list[WordTiming], str]:
    """Synthesize expressive studio speech via Groq Orpheus (parallel, key-pool rotated)."""
    from groq import AsyncGroq
    from api.app.groq_pool import available_keys, is_pool_rotation_error, mark_key_error

    candidate_keys = available_keys(ORPHEUS_MODEL)
    if not candidate_keys:
        raise RuntimeError("No healthy Groq API keys available for Orpheus TTS.")

    groups = _group_chunks_for_orpheus(chunks, max_chars=ORPHEUS_MAX_CHARS)
    sem = asyncio.Semaphore(min(max(1, len(candidate_keys)), max(1, len(groups))))

    async def _fetch_group(g_idx: int, seg_text: str) -> tuple[bytes, str]:
        async with sem:
            fresh_keys = available_keys(ORPHEUS_MODEL) or candidate_keys
            start_idx = g_idx % len(fresh_keys)
            keys_to_try = fresh_keys[start_idx:] + fresh_keys[:start_idx]
            last_exc: Exception | None = None
            for k in keys_to_try:
                client = AsyncGroq(api_key=k, max_retries=0, timeout=25.0)
                try:
                    raw_resp = await client.audio.speech.with_raw_response.create(
                        model=ORPHEUS_MODEL,
                        voice=orpheus_voice,
                        input=seg_text,
                        response_format="wav",
                    )
                    wav_bytes = await raw_resp.read()
                    if wav_bytes:
                        return wav_bytes, k
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    if is_pool_rotation_error(exc):
                        mark_key_error(k, ORPHEUS_MODEL, exc)
                        continue
                    raise
            assert last_exc is not None
            raise last_exc

    group_results = await asyncio.gather(
        *(_fetch_group(g_idx, seg_text) for g_idx, (seg_text, _pause_ms) in enumerate(groups))
    )

    pcm_parts: list[bytes] = []
    active_key = candidate_keys[0]
    for g_idx, ((wav_bytes, used_key), (_seg_text, pause_ms)) in enumerate(zip(group_results, groups)):
        active_key = used_key
        seg_pcm = _decode_mp3_to_pcm(wav_bytes)
        pcm_parts.append(seg_pcm)
        if g_idx < len(groups) - 1:
            # Orpheus already ends phrases naturally; keep a crisp gentle breath pause between chunks.
            breath_ms = min(pause_ms, 420)
            if breath_ms > 0:
                pcm_parts.append(_silence_pcm(breath_ms))
        else:
            pcm_parts.append(_silence_pcm(FINAL_TAIL_SILENCE_MS))

    stitched_pcm = b"".join(pcm_parts)
    if not stitched_pcm:
        return b"", 0.0, [], [], ""

    stitched_pcm = _apply_atempo_pcm(stitched_pcm, rate)
    total_duration_ms = round(len(stitched_pcm) / float(MS_TO_BYTES), 1)
    mp3_out = _encode_pcm_to_mp3(stitched_pcm)
    spoken_text = " ".join(c.text for c in chunks)

    # Skip Whisper alignment for announcements / Ask / Quiz that don't highlight individual words.
    if skip_timestamps:
        sentences, word_timings = _proportional_word_timings(chunks, total_duration_ms)
        return mp3_out, total_duration_ms, sentences, word_timings, spoken_text

    # Align exact word-level timestamps using Groq Whisper (fast ~1s pass, rotating across all keys).
    raw_words: list[dict[str, Any]] = []
    whisper_keys = available_keys(ORPHEUS_WHISPER_MODEL) or [active_key]
    for w_key in whisper_keys:
        w_client = AsyncGroq(api_key=w_key, max_retries=0, timeout=20.0)
        try:
            tr = await w_client.audio.transcriptions.create(
                file=("speech.mp3", mp3_out),
                model=ORPHEUS_WHISPER_MODEL,
                response_format="verbose_json",
                timestamp_granularities=["word"],
                language="en",
            )
            tr_words = getattr(tr, "words", None) or []
            for w in tr_words:
                if isinstance(w, dict):
                    w_text = str(w.get("word", "")).strip()
                    w_start = float(w.get("start", 0.0))
                    w_end = float(w.get("end", w_start))
                else:
                    w_text = str(getattr(w, "word", "")).strip()
                    w_start = float(getattr(w, "start", 0.0))
                    w_end = float(getattr(w, "end", w_start))
                if w_text:
                    raw_words.append(
                        {
                            "text": w_text,
                            "offset": int(round(w_start * 10_000_000.0)),
                            "duration": int(round(max(0.02, w_end - w_start) * 10_000_000.0)),
                        }
                    )
            if raw_words:
                break
        except Exception as exc:  # noqa: BLE001
            if is_pool_rotation_error(exc):
                mark_key_error(w_key, ORPHEUS_WHISPER_MODEL, exc)
                continue
            raw_words = []
            break
        finally:
            try:
                await w_client.close()
            except Exception:  # noqa: BLE001
                pass

    if not raw_words:
        sentences, word_timings = _proportional_word_timings(chunks, total_duration_ms)
        return mp3_out, total_duration_ms, sentences, word_timings, spoken_text

    buckets = _split_words_across_sentences(chunks, raw_words)
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    display_token_offset = 0
    for chunk, s_words in zip(chunks, buckets):
        alignments = _align_sentence_words(s_words, chunk.display_text, display_token_offset)
        display_token_offset += len(chunk.display_text.split())
        s_start = (float(s_words[0]["offset"]) / 10_000.0) if s_words else 0.0
        s_end = (
            (float(s_words[-1]["offset"]) + float(s_words[-1]["duration"])) / 10_000.0
            if s_words
            else s_start
        )
        for ev, (disp_idx, disp_word) in zip(s_words, alignments):
            st = float(ev["offset"]) / 10_000.0
            du = float(ev["duration"]) / 10_000.0
            word_timings.append(
                WordTiming(
                    word=str(ev["text"]),
                    start_ms=round(st, 1),
                    end_ms=round(st + du, 1),
                    sentence_index=chunk.index,
                    display_token_index=disp_idx,
                    display_word=disp_word,
                )
            )
        sentences.append(
            SentenceTiming(
                index=chunk.index,
                text=chunk.text,
                display_text=chunk.display_text,
                start_ms=round(s_start, 1),
                end_ms=round(s_end, 1),
                pause_after_ms=chunk.pause_after_ms,
            )
        )

    return mp3_out, total_duration_ms, sentences, word_timings, spoken_text


def _parse_orpheus_cooldown_seconds(exc: Exception) -> float | None:
    """Parse cooldown duration (seconds) from a Groq/Orpheus rate-limit error, or None otherwise."""
    msg = str(exc)
    low = msg.lower()
    status_code = getattr(exc, "status_code", None)
    is_tpd = (
        "tokens per day" in low
        or "requests per day" in low
        or "tpd" in low
        or "rpd" in low
        or "per day" in low
    )
    is_tpm = (
        "tokens per minute" in low
        or "requests per minute" in low
        or "tpm" in low
        or "rpm" in low
        or "per minute" in low
    )
    is_rate_limit = (
        status_code == 429
        or "429" in low
        or "rate limit" in low
        or "rate_limit" in low
        or is_tpd
        or is_tpm
    )
    if not is_rate_limit:
        return None

    match = _ORPHEUS_RETRY_AFTER_RE.search(msg)
    if match:
        total = 0.0
        for value_str, unit in _DURATION_PART_RE.findall(match.group(1)):
            value = float(value_str)
            u = unit.lower()
            if u == "h":
                total += value * 3600.0
            elif u == "m":
                total += value * 60.0
            elif u == "s":
                total += value
            elif u == "ms":
                total += value / 1000.0
        if total > 0.0:
            return total

    if is_tpm and not is_tpd:
        return _ORPHEUS_DEFAULT_TPM_COOLDOWN_S
    return _ORPHEUS_DEFAULT_TPD_COOLDOWN_S


def _orpheus_is_available() -> bool:
    """Return True when Groq Orpheus TTS is not currently cooling down after a 429."""
    return time.monotonic() >= _ORPHEUS_COOLDOWN_UNTIL


def _trip_orpheus_cooldown(cooldown_s: float, exc: Exception, voice: str) -> None:
    """Open the Orpheus circuit breaker and log a single warning for the transition."""
    global _ORPHEUS_COOLDOWN_UNTIL
    now = time.monotonic()
    was_available = now >= _ORPHEUS_COOLDOWN_UNTIL
    new_until = now + max(0.0, float(cooldown_s))
    if new_until > _ORPHEUS_COOLDOWN_UNTIL:
        _ORPHEUS_COOLDOWN_UNTIL = new_until
    if was_available:
        logger.warning(
            "Orpheus TTS (%s) hit rate limit; circuit breaker open for %.1fs (%s). "
            "Skipping Orpheus and using Edge TTS fallback until cooldown expires.",
            voice,
            cooldown_s,
            exc,
        )


def _write_cache_entry(
    target_cache_dir: Path,
    cache_key: str,
    mp3_out: bytes,
    total_duration_ms: float,
    voice: str,
    lang: str,
    rate: float,
    spoken_text: str,
    sentences: list[SentenceTiming],
    word_timings: list[WordTiming],
) -> Path:
    """Atomically write audio (.mp3 or .wav) and metadata JSON for a cache key and return the audio path."""
    audio_ext = _detect_audio_ext(mp3_out)
    audio_path = target_cache_dir / f"{cache_key}{audio_ext}"
    meta_path = target_cache_dir / f"{cache_key}.json"
    _atomic_write_bytes(audio_path, mp3_out)
    _atomic_write_json(
        meta_path,
        {
            "cache_key": cache_key,
            "audio_ext": audio_ext,
            "duration_ms": total_duration_ms,
            "voice": voice,
            "lang": lang,
            "rate": rate,
            "spoken_text": spoken_text,
            "sentences": [s.to_dict() for s in sentences],
            "word_timings": [w.to_dict() for w in word_timings],
        },
    )
    return audio_path


async def _synthesize_speech_uncached_async(
    text: str,
    norm_lang: str,
    requested_voice: str,
    clamped_rate: float,
    target_cache_dir: Path,
    cache_key: str,
    *,
    skip_timestamps: bool = False,
    priority: TtsPriority = "normal",
) -> TtsResult:
    """Synthesize uncached speech, respecting the Orpheus circuit breaker and caching fallback."""
    chunks = split_into_sentences(text, lang=norm_lang)
    if not chunks:
        raise ValueError("Input text produced no speakable content after normalization.")

    resolved_voice = requested_voice
    fallback_voice: str | None = None
    mp3_out = b""
    total_duration_ms = 0.0
    sentences: list[SentenceTiming] = []
    word_timings: list[WordTiming] = []
    spoken_text = ""

    if is_supertonic_voice_id(requested_voice):
        meta = _VOICE_MAP.get(requested_voice)
        fallback_voice = (
            str(meta["fallback"])
            if meta and meta.get("fallback")
            else _default_voice_for_provider(norm_lang, "edge")
        )
        norm_priority = normalize_tts_priority(priority)
        try:
            if norm_priority != "normal":
                mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                    await _synthesize_supertonic_block_async(
                        chunks,
                        requested_voice,
                        norm_lang,
                        clamped_rate,
                        priority=norm_priority,
                    )
                )
            else:
                mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                    await _synthesize_supertonic_block_async(
                        chunks,
                        requested_voice,
                        norm_lang,
                        clamped_rate,
                    )
                )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning(
                "Supertonic TTS (%s) failed (%s); falling back down provider chain.",
                requested_voice,
                exc,
            )
            # Fall back to Kokoro-82M -> Groq Orpheus -> Edge Neural.
            if is_kokoro_runtime_ready():
                kokoro_fallback_id = "kokoro:hf_alpha" if norm_lang == "hi" else "kokoro:af_heart"
                kokoro_voice_name = kokoro_fallback_id.split(":", 1)[1]
                try:
                    mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                        await _synthesize_kokoro_block_async(
                            chunks,
                            kokoro_voice_name,
                            norm_lang,
                            clamped_rate,
                        )
                    )
                    resolved_voice = kokoro_fallback_id
                except Exception as k_exc:
                    logger.warning(
                        "Kokoro fallback (%s) failed (%s); continuing to cloud/Edge fallback.",
                        kokoro_fallback_id,
                        k_exc,
                    )
            if not mp3_out and norm_lang == "en" and _orpheus_is_available():
                orpheus_fb_id = "orpheus:hannah"
                try:
                    mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                        await _synthesize_orpheus_block_async(
                            chunks,
                            "hannah",
                            clamped_rate,
                            skip_timestamps=skip_timestamps,
                        )
                    )
                    resolved_voice = orpheus_fb_id
                except Exception as o_exc:
                    cooldown_s = _parse_orpheus_cooldown_seconds(o_exc)
                    if cooldown_s is not None:
                        _trip_orpheus_cooldown(cooldown_s, o_exc, orpheus_fb_id)
                    else:
                        logger.warning(
                            "Orpheus fallback (%s) failed (%s); falling back to Edge TTS.",
                            orpheus_fb_id,
                            o_exc,
                        )
            if not mp3_out:
                resolved_voice = fallback_voice

    if not mp3_out and requested_voice.startswith("kokoro:"):
        meta = _VOICE_MAP.get(requested_voice)
        fallback_voice = (
            str(meta["fallback"])
            if meta and meta.get("fallback")
            else _default_voice_for_provider(norm_lang, "edge")
        )
        kokoro_voice_name = requested_voice.split(":", 1)[1].strip().lower()
        try:
            mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                await _synthesize_kokoro_block_async(
                    chunks,
                    kokoro_voice_name,
                    norm_lang,
                    clamped_rate,
                )
            )
        except Exception as exc:
            logger.warning(
                "Kokoro TTS (%s) failed (%s); falling back to Edge TTS.",
                requested_voice,
                exc,
            )
            resolved_voice = fallback_voice

    if not mp3_out and requested_voice.startswith("orpheus:") and norm_lang == "en":
        meta = _VOICE_MAP.get(requested_voice)
        fallback_voice = (
            str(meta["fallback"]) if meta and meta.get("fallback") else "en-US-AvaMultilingualNeural"
        )
        if not _orpheus_is_available():
            resolved_voice = fallback_voice
        else:
            orpheus_voice_name = requested_voice.split(":", 1)[1].strip().lower()
            try:
                if skip_timestamps:
                    mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                        await _synthesize_orpheus_block_async(
                            chunks,
                            orpheus_voice_name,
                            clamped_rate,
                            skip_timestamps=True,
                        )
                    )
                else:
                    mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
                        await _synthesize_orpheus_block_async(
                            chunks,
                            orpheus_voice_name,
                            clamped_rate,
                        )
                    )
            except Exception as exc:
                cooldown_s = _parse_orpheus_cooldown_seconds(exc)
                if cooldown_s is not None:
                    _trip_orpheus_cooldown(cooldown_s, exc, requested_voice)
                else:
                    logger.warning(
                        "Orpheus TTS (%s) failed (%s); falling back to Edge TTS.",
                        requested_voice,
                        exc,
                    )
                resolved_voice = fallback_voice

    if not mp3_out:
        if fallback_voice and resolved_voice == fallback_voice:
            fb_key = _compute_cache_key(text.strip(), norm_lang, fallback_voice, clamped_rate)
            fb_cached = _load_cached_result(fb_key, target_cache_dir)
            if fb_cached is not None:
                return fb_cached

        edge_rate = _format_edge_rate(clamped_rate)
        full_spoken = " ".join(c.text for c in chunks)
        synth_out = await _synthesize_sentence_edge(
            full_spoken,
            resolved_voice,
            edge_rate,
            timeout_s=14.0,
        )
        if len(synth_out) == 3:
            mp3_raw, raw_words, actual_voice = synth_out
            resolved_voice = actual_voice
        else:
            mp3_raw, raw_words = synth_out
        mp3_out, total_duration_ms, sentences, word_timings, spoken_text = (
            _synthesize_paragraph_prosody_pcm(chunks, mp3_raw, raw_words)
        )
    if not mp3_out:
        raise RuntimeError("TTS synthesis produced empty audio output.")

    # Never poison a primary provider cache key with fallback audio (causes mid-page voice switching).
    is_fallback_substitution = bool(fallback_voice and resolved_voice != requested_voice)
    stored_key = cache_key
    if is_fallback_substitution:
        fb_key = _compute_cache_key(text.strip(), norm_lang, resolved_voice, clamped_rate)
        stored_key = fb_key

    mp3_path = _write_cache_entry(
        target_cache_dir=target_cache_dir,
        cache_key=stored_key,
        mp3_out=mp3_out,
        total_duration_ms=total_duration_ms,
        voice=resolved_voice,
        lang=norm_lang,
        rate=clamped_rate,
        spoken_text=spoken_text,
        sentences=sentences,
        word_timings=word_timings,
    )

    audio_ext = _detect_audio_ext(mp3_out)
    return TtsResult(
        cache_key=stored_key,
        audio_path=mp3_path,
        audio_url=f"/api/v1/tts/audio/{stored_key}{audio_ext}",
        duration_ms=total_duration_ms,
        voice=resolved_voice,
        lang=norm_lang,
        rate=clamped_rate,
        spoken_text=spoken_text,
        sentences=sentences,
        word_timings=word_timings,
        cached=False,
    )


async def synthesize_speech_async(
    text: str,
    lang: str = "en",
    voice: str | None = None,
    rate: float = 1.0,
    cache_dir: Path | None = None,
    skip_timestamps: bool = False,
    priority: TtsPriority = "normal",
) -> TtsResult:
    """Asynchronously synthesize expressive neural speech (Supertonic 3 / Kokoro / Orpheus / Edge)."""
    if not text or not text.strip():
        raise ValueError("Cannot synthesize empty text.")

    norm_lang = _normalize_lang(lang)
    clamped_rate = _clamp_rate(rate)
    norm_priority = normalize_tts_priority(priority)
    requested_voice = _pick_candidate_voice(norm_lang, voice)
    target_cache_dir = Path(cache_dir) if cache_dir is not None else DEFAULT_CACHE_DIR
    target_cache_dir.mkdir(parents=True, exist_ok=True)

    full_key = _compute_cache_key(text.strip(), norm_lang, requested_voice, clamped_rate, skip_timestamps=False)
    cached_full = _load_cached_result(full_key, target_cache_dir)
    if cached_full is not None:
        return cached_full

    cache_key = (
        _compute_cache_key(text.strip(), norm_lang, requested_voice, clamped_rate, skip_timestamps=True)
        if (skip_timestamps and requested_voice.startswith("orpheus:") and norm_lang == "en")
        else full_key
    )
    if cache_key != full_key:
        cached = _load_cached_result(cache_key, target_cache_dir)
        if cached is not None:
            return cached

    loop = asyncio.get_running_loop()
    loop_inflight = _INFLIGHT_SYNTHESIS.setdefault(loop, {})
    inflight_key = (str(target_cache_dir.resolve()), cache_key)
    existing_task = loop_inflight.get(inflight_key)
    if existing_task is not None and not existing_task.done() and not existing_task.cancelled():
        meta = _INFLIGHT_META.get(existing_task)
        if meta is not None:
            meta.waiters += 1
            meta.promote(norm_priority)
        try:
            return await asyncio.shield(existing_task)
        finally:
            if meta is not None:
                meta.waiters -= 1
                if meta.waiters <= 0 and not existing_task.done():
                    if loop_inflight.get(inflight_key) is existing_task:
                        loop_inflight.pop(inflight_key, None)
                    existing_task.cancel()

    meta = _InflightMeta(norm_priority)

    async def _run_and_clear() -> TtsResult:
        token = _CURRENT_PROMOTE_CB.set(meta.set_promote_fn)
        try:
            return await _synthesize_speech_uncached_async(
                text=text,
                norm_lang=norm_lang,
                requested_voice=requested_voice,
                clamped_rate=clamped_rate,
                target_cache_dir=target_cache_dir,
                cache_key=cache_key,
                skip_timestamps=skip_timestamps,
                priority=norm_priority,
            )
        finally:
            _CURRENT_PROMOTE_CB.reset(token)
            if loop_inflight.get(inflight_key) is task:
                loop_inflight.pop(inflight_key, None)

    task = loop.create_task(_run_and_clear())
    loop_inflight[inflight_key] = task
    _INFLIGHT_META[task] = meta
    try:
        return await asyncio.shield(task)
    finally:
        meta.waiters -= 1
        if meta.waiters <= 0 and not task.done():
            if loop_inflight.get(inflight_key) is task:
                loop_inflight.pop(inflight_key, None)
            task.cancel()


def synthesize_speech(
    text: str,
    lang: str = "en",
    voice: str | None = None,
    rate: float = 1.0,
    cache_dir: Path | None = None,
    skip_timestamps: bool = False,
    priority: TtsPriority = "normal",
) -> TtsResult:
    """Synchronously synthesize humanized neural speech with exact word timestamps and pauses."""
    coro = synthesize_speech_async(
        text=text,
        lang=lang,
        voice=voice,
        rate=rate,
        cache_dir=cache_dir,
        skip_timestamps=skip_timestamps,
        priority=priority,
    )
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)

    # Already inside a running event loop: execute in a dedicated worker thread.
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()
