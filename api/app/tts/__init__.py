"""Humanized Indian English & Hindi neural TTS package."""

from .engine import (
    CACHE_KEY_RE,
    DEFAULT_CACHE_DIR,
    DEFAULT_VOICES,
    SUPPORTED_VOICES,
    SentenceTiming,
    TtsResult,
    WordTiming,
    get_cached_audio_path,
    list_supported_voices,
    resolve_voice,
    resolve_voice_async,
    synthesize_speech,
    synthesize_speech_async,
)
from .humanizer import (
    SentenceChunk,
    clean_pdf_artifacts,
    humanize_for_speech,
    split_into_sentences,
)

__all__ = [
    "CACHE_KEY_RE",
    "DEFAULT_CACHE_DIR",
    "DEFAULT_VOICES",
    "SUPPORTED_VOICES",
    "SentenceChunk",
    "SentenceTiming",
    "TtsResult",
    "WordTiming",
    "clean_pdf_artifacts",
    "get_cached_audio_path",
    "humanize_for_speech",
    "list_supported_voices",
    "resolve_voice",
    "resolve_voice_async",
    "split_into_sentences",
    "synthesize_speech",
    "synthesize_speech_async",
]
