"""Tests for the humanized Indian English & Hindi neural TTS engine."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
import subprocess
from unittest.mock import patch

import pytest

from api.app.tts import (
    CACHE_KEY_RE,
    SentenceTiming,
    WordTiming,
    get_cached_audio_path,
    humanize_for_speech,
    list_supported_voices,
    split_into_sentences,
    synthesize_speech,
)
from api.app.tts.humanizer import PAUSE_CLAUSE_MS, PAUSE_PARAGRAPH_MS, PAUSE_SENTENCE_MS


def _make_tone_mp3(duration_ms: int, freq_hz: int = 440) -> bytes:
    """Generate a real mono 24kHz MP3 clip using ffmpeg for deterministic stitch tests."""
    dur_s = duration_ms / 1000.0
    proc = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency={freq_hz}:duration={dur_s:.3f}:sample_rate=24000",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "48k",
            "-f",
            "mp3",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    return proc.stdout


def _probe_mp3_duration_ms(mp3_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(mp3_path),
        ],
        text=True,
    ).strip()
    return float(out) * 1000.0


class _FakeCommunicate:
    """Deterministic async mock matching edge_tts.Communicate.stream()."""

    call_log: list[tuple[str, str, str, str]] = []

    def __init__(self, text: str, voice: str, *, rate: str = "+0%", boundary: str = "WordBoundary", **_: object) -> None:
        self.text = text
        self.voice = voice
        self.rate = rate
        self.boundary = boundary
        _FakeCommunicate.call_log.append((text, voice, rate, boundary))

    async def stream(self):
        # Emit realistic word timings with a ~320ms pause after sentence-ending punctuation.
        words = [w for w in self.text.split() if any(ch.isalnum() for ch in w)]
        cursor_ms = 100.0
        events: list[dict] = []
        for idx, word in enumerate(words):
            clean = word.strip(".,;:!?।॥")
            start_ticks = int(cursor_ms * 10_000)
            dur_ticks = int(150.0 * 10_000)
            events.append(
                {
                    "type": "WordBoundary",
                    "offset": start_ticks,
                    "duration": dur_ticks,
                    "text": clean,
                }
            )
            cursor_ms += 150.0
            if word.endswith((".", "!", "?", "।", "॥")) and idx < len(words) - 1:
                cursor_ms += 320.0
            else:
                cursor_ms += 50.0
        audio = _make_tone_mp3(max(1200, int(cursor_ms + 200.0)))
        for ev in events:
            yield ev
        # Split into 2 chunks just like real streaming.
        mid = len(audio) // 2
        yield {"type": "audio", "data": audio[:mid]}
        yield {"type": "audio", "data": audio[mid:]}


def test_humanize_cleans_pdf_artifacts_and_expands_abbreviations_en() -> None:
    raw = (
        "## **11.4 OHM'S LAW**\n"
        "• The resis-\ntance in Fig. 11.2 and Figs. 11.3, Eq. 11.5 (e.g. nichrome, i.e. alloy) "
        "vs. copper in S. No. 1, approx. 10 Ω, etc."
    )
    out = humanize_for_speech(raw, lang="en")
    assert "##" not in out
    assert "**" not in out
    assert "•" not in out
    assert "resistance" in out
    assert "Figure 11.2" in out
    assert "Figures 11.3" in out
    assert "Equation 11.5" in out
    assert "for example," in out
    assert "that is," in out
    assert "versus" in out
    assert "serial number 1" in out
    assert "approximately 10 ohms" in out
    assert "and so on" in out


def test_humanize_units_symbols_and_decimals_en_and_hi() -> None:
    en = humanize_for_speech("Set 1.5 V, 1 V, 10 A, 10 Ω, V/I = R, 5 m/s at 25 °C ± 2 × 3 → 6 ≈ 6.0.", lang="en")
    assert "1.5 volts" in en
    assert "1 volt" in en
    assert "10 amperes" in en
    assert "10 ohms" in en
    assert "V divided by I equals R" in en
    assert "5 meters per second" in en
    assert "25 degrees Celsius" in en
    assert "plus or minus" in en
    assert "times" in en
    assert "leads to" in en
    assert "approximately equal to 6.0" in en
    assert "1.5" in en
    assert "6.0" in en

    hi = humanize_for_speech("1.5 V और 10 A पर प्रतिरोध 10 Ω है। V/I = R", lang="hi")
    assert "1.5 वोल्ट" in hi
    assert "10 एम्पियर" in hi
    assert "10 ओम" in hi
    assert "V बटा I बराबर R" in hi

    # Ensure decades like 1990s are not expanded as "1990 seconds".
    assert "seconds" not in humanize_for_speech("Discovered in the 1990s.", lang="en")


def test_split_into_sentences_protects_abbreviations_decimals_and_hindi_danda() -> None:
    en_text = (
        "11.4 OHM'S LAW\n"
        "Refer to Fig. 11.2 for Dr. Ohm's setup, e.g. 1.5 V and 3.14 ratio. "
        "Note the reading in S. No. 1: 10 A!\n\n"
        "Check table:\nNext line continues."
    )
    chunks = split_into_sentences(en_text, lang="en")
    assert [c.display_text for c in chunks] == [
        "11.4 OHM'S LAW",
        "Refer to Fig. 11.2 for Dr. Ohm's setup, e.g. 1.5 V and 3.14 ratio.",
        "Note the reading in S. No. 1: 10 A!",
        "Check table:",
        "Next line continues.",
    ]
    assert chunks[0].pause_after_ms == PAUSE_PARAGRAPH_MS
    assert chunks[1].pause_after_ms == PAUSE_SENTENCE_MS
    assert chunks[2].pause_after_ms == PAUSE_PARAGRAPH_MS  # end of paragraph before blank line
    assert chunks[3].pause_after_ms == PAUSE_CLAUSE_MS  # trailing colon

    hi_text = "ओम का नियम समझें। विभवांतर 1.5 V होता है॥ क्या धारा बढ़ती है?"
    hi_chunks = split_into_sentences(hi_text, lang="hi")
    assert len(hi_chunks) == 3
    assert hi_chunks[0].display_text == "ओम का नियम समझें।"
    assert hi_chunks[0].pause_after_ms == PAUSE_SENTENCE_MS
    assert hi_chunks[1].display_text == "विभवांतर 1.5 V होता है॥"
    assert "1.5 वोल्ट" in hi_chunks[1].text
    assert hi_chunks[2].display_text == "क्या धारा बढ़ती है?"


def test_list_supported_voices_returns_curated_en_and_hi_voices() -> None:
    voices = list_supported_voices()
    ids = {v["id"] for v in voices}
    assert {
        "orpheus:autumn",
        "orpheus:diana",
        "orpheus:hannah",
        "orpheus:daniel",
        "orpheus:austin",
        "orpheus:troy",
        "en-US-AvaMultilingualNeural",
        "hi-IN-SwaraNeural",
        "hi-IN-MadhurNeural",
    }.issubset(ids)
    # Mutating returned copy must not affect subsequent calls.
    voices[0]["label"] = "mutated"
    assert list_supported_voices()[0]["label"] != "mutated"


def test_synthesize_speech_pause_insertion_cumulative_timing_and_cache(tmp_path: Path) -> None:
    _FakeCommunicate.call_log.clear()

    async def _fake_list_voices():
        return [
            {"ShortName": "en-US-AvaMultilingualNeural"},
            {"ShortName": "en-US-AvaNeural"},
            {"ShortName": "en-US-AndrewMultilingualNeural"},
            {"ShortName": "en-US-AndrewNeural"},
            {"ShortName": "en-US-EmmaMultilingualNeural"},
            {"ShortName": "en-US-EmmaNeural"},
            {"ShortName": "hi-IN-SwaraNeural"},
            {"ShortName": "hi-IN-MadhurNeural"},
        ]

    text = "Refer to Fig. 11.2. Check 1.5 V."
    with (
        patch("api.app.tts.engine.edge_tts.Communicate", _FakeCommunicate),
        patch("api.app.tts.engine.edge_tts.list_voices", _fake_list_voices),
    ):
        res1 = synthesize_speech(text, lang="en", voice="en-US-AvaMultilingualNeural", rate=1.15, cache_dir=tmp_path)

    assert not res1.cached
    assert CACHE_KEY_RE.fullmatch(res1.cache_key)
    assert res1.audio_url == f"/api/v1/tts/audio/{res1.cache_key}.mp3"
    assert res1.audio_path.is_file()
    assert get_cached_audio_path(res1.cache_key, tmp_path) == res1.audio_path.resolve()
    assert get_cached_audio_path("../evil", tmp_path) is None
    assert len(_FakeCommunicate.call_log) == 1
    assert _FakeCommunicate.call_log[0][2] == "+15%"
    assert _FakeCommunicate.call_log[0][3] == "WordBoundary"

    # Verify exact sentence boundary timing + real full-stop pause gap.
    assert len(res1.sentences) == 2
    s0, s1 = res1.sentences
    assert isinstance(s0, SentenceTiming)
    assert s0.pause_after_ms == PAUSE_SENTENCE_MS
    gap_ms = s1.start_ms - s0.end_ms
    assert gap_ms >= 0.0

    # Verify cumulative shift applied to sentence 1 word timings (native gap + inserted silence = PAUSE_SENTENCE_MS).
    s0_words = [w for w in res1.word_timings if w.sentence_index == 0]
    s1_words = [w for w in res1.word_timings if w.sentence_index == 1]
    assert s0_words and s1_words
    assert isinstance(s0_words[0], WordTiming)
    assert s1_words[0].start_ms >= s1.start_ms
    assert abs((s1_words[0].start_ms - s0_words[-1].end_ms) - PAUSE_SENTENCE_MS) <= 10.0
    # Verify display token alignment for abbreviated "Fig." -> "Figure".
    fig_word = next(w for w in s0_words if w.word == "Figure")
    assert fig_word.display_word == "Fig."
    assert fig_word.display_token_index == 2

    # Actual stitched MP3 duration matches reported duration_ms closely (~1 frame).
    probed_ms = _probe_mp3_duration_ms(res1.audio_path)
    assert abs(probed_ms - res1.duration_ms) < 80.0

    # Cache hit skips edge_tts completely.
    _FakeCommunicate.call_log.clear()
    with (
        patch("api.app.tts.engine.edge_tts.Communicate", _FakeCommunicate),
        patch("api.app.tts.engine.edge_tts.list_voices", _fake_list_voices),
    ):
        res2 = synthesize_speech(text, lang="en", voice="en-US-AvaMultilingualNeural", rate=1.15, cache_dir=tmp_path)

    assert res2.cached is True
    assert res2.cache_key == res1.cache_key
    assert _FakeCommunicate.call_log == []
    assert json.loads((tmp_path / f"{res1.cache_key}.json").read_text(encoding="utf-8"))["word_timings"]


def test_live_edge_tts_smoke_and_real_full_stop_pause(tmp_path: Path) -> None:
    """Live smoke test hitting Microsoft edge-tts; skips cleanly only when offline."""
    try:
        res = synthesize_speech(
            "Ohm studied resistance in Fig. 11.2. Potential difference is 1.5 V.",
            lang="en",
            voice="en-US-AvaMultilingualNeural",
            cache_dir=tmp_path,
        )
    except Exception as exc:
        msg = str(exc).lower()
        if any(k in msg for k in ("connect", "dns", "timeout", "network", "name or service", "gaierror", "ssl", "clientconnector")):
            pytest.skip(f"Offline environment; skipping live edge-tts smoke test: {exc}")
        raise

    assert res.audio_path.is_file()
    assert res.audio_path.stat().st_size > 2000
    assert len(res.sentences) == 2
    assert len(res.word_timings) >= 8
    assert res.voice in {"en-US-AvaMultilingualNeural", "en-US-AvaNeural"}
    # Full stop pause between last word of sentence 0 and first word of sentence 1 must be ~>= 500ms.
    s0_words = [w for w in res.word_timings if w.sentence_index == 0]
    s1_words = [w for w in res.word_timings if w.sentence_index == 1]
    assert s0_words and s1_words
    pause_gap_ms = s1_words[0].start_ms - s0_words[-1].end_ms
    assert pause_gap_ms >= 500.0
    probed_ms = _probe_mp3_duration_ms(res.audio_path)
    assert abs(probed_ms - res.duration_ms) < 100.0


def test_humanize_years_decades_keep_natural_word_spellings() -> None:
    text = (
        "In 1637 Descartes gave the corpuscular model. "
        "By the mid-1800s, scientists trusted Huygens and Fresnel. "
        "From 1801 to 1990s, optics evolved with nichrome at 1500 W."
    )
    out = humanize_for_speech(text, lang="en")
    assert "sixteen thirty seven" in out
    assert "mid eighteen hundreds" in out
    assert "eighteen oh one" in out
    assert "nineteen nineties" in out
    # Neural voices pronounce real English & scientist names better natively (no syllable hacks).
    assert "Descartes" in out
    assert "corpuscular" in out
    assert "Huygens" in out
    assert "Fresnel" in out
    assert "nichrome" in out
    # Physical quantities with units must NOT be turned into years.
    assert "1500 watts" in out


def test_orpheus_chunking_respects_195_char_limit() -> None:
    from api.app.tts.engine import ORPHEUS_MAX_CHARS, _group_chunks_for_orpheus

    long_text = (
        "In the sixteen hundreds Descartes described light as tiny particles, known as the corpuscular model, "
        "and used it to derive Snell's law for how light bends at a surface between two transparent media. "
        "Later Huygens proposed that light travels as a wave, predicting slower speed in denser media. "
        "Experiments by Foucault in eighteen fifty confirmed light travels slower in water than in air."
    )
    chunks = split_into_sentences(long_text, lang="en")
    groups = _group_chunks_for_orpheus(chunks, max_chars=ORPHEUS_MAX_CHARS)
    assert len(groups) >= 2
    for seg_text, _pause in groups:
        assert 0 < len(seg_text) <= ORPHEUS_MAX_CHARS


def test_parse_orpheus_cooldown_seconds() -> None:
    from api.app.tts.engine import _parse_orpheus_cooldown_seconds

    class _StatusErr(Exception):
        def __init__(self, msg: str, status_code: int) -> None:
            super().__init__(msg)
            self.status_code = status_code

    tpd_msg = (
        "Rate limit reached for model `canopylabs/orpheus-v1-english` ... "
        "tokens per day (TPD): Limit 3600, Used 3567, Requested 146. "
        "Please try again in 45m12s."
    )
    assert _parse_orpheus_cooldown_seconds(RuntimeError(tpd_msg)) == pytest.approx(45 * 60 + 12)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("429 Please try again in 1h2m3s.")) == pytest.approx(3723.0)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("429 Please try again in 1h 15m 30s.")) == pytest.approx(4530.0)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("Rate limit: Please try again in 18.5s.")) == pytest.approx(18.5)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("Rate limit: Please try again in 500ms.")) == pytest.approx(0.5)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("tokens per day (TPD) exceeded")) == pytest.approx(300.0)
    assert _parse_orpheus_cooldown_seconds(_StatusErr("Too many requests", 429)) == pytest.approx(300.0)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("429 tokens per minute (TPM) exceeded")) == pytest.approx(60.0)
    assert _parse_orpheus_cooldown_seconds(RuntimeError("GROQ_API_KEY not configured")) is None


def test_orpheus_circuit_breaker_skips_orpheus_and_logs_once(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from api.app.tts import engine

    monkeypatch.setattr(engine, "_ORPHEUS_COOLDOWN_UNTIL", 0.0)
    assert engine._orpheus_is_available() is True

    orpheus_calls: list[str] = []

    async def _failing_orpheus(chunks, orpheus_voice: str, rate: float):
        orpheus_calls.append(orpheus_voice)
        raise RuntimeError(
            "Rate limit reached for model `canopylabs/orpheus-v1-english` "
            "tokens per day (TPD): Limit 3600, Used 3567, Requested 146. "
            "Please try again in 45m12s."
        )

    _FakeCommunicate.call_log.clear()
    with (
        patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_failing_orpheus),
        patch("api.app.tts.engine.edge_tts.Communicate", _FakeCommunicate),
        caplog.at_level(logging.WARNING, logger="api.app.tts.engine"),
    ):
        res1 = synthesize_speech(
            "Ohm's law relates voltage and current.",
            lang="en",
            voice="orpheus:autumn",
            cache_dir=tmp_path,
        )
        assert engine._orpheus_is_available() is False
        assert len(orpheus_calls) == 1
        assert res1.voice == "en-US-AvaMultilingualNeural"
        assert res1.audio_path.is_file()
        assert len([r for r in caplog.records if "circuit breaker" in r.message.lower()]) == 1

        # Second uncached block skips Orpheus completely and logs no extra warning.
        res2 = synthesize_speech(
            "Resistance depends on length and area.",
            lang="en",
            voice="orpheus:autumn",
            cache_dir=tmp_path,
        )
        assert len(orpheus_calls) == 1
        assert res2.voice == "en-US-AvaMultilingualNeural"
        assert len([r for r in caplog.records if "circuit breaker" in r.message.lower()]) == 1

        # Sibling Orpheus female voice hits the shared Edge fallback cache in 0ms.
        _FakeCommunicate.call_log.clear()
        res3 = synthesize_speech(
            "Resistance depends on length and area.",
            lang="en",
            voice="orpheus:diana",
            cache_dir=tmp_path,
        )
        assert len(orpheus_calls) == 1
        assert res3.cached is True
        assert res3.voice == "en-US-AvaMultilingualNeural"
        assert _FakeCommunicate.call_log == []

        # Male Orpheus voice skips Orpheus and uses AndrewNeural fallback.
        res4 = synthesize_speech(
            "Electric power equals voltage times current.",
            lang="en",
            voice="orpheus:daniel",
            cache_dir=tmp_path,
        )
        assert len(orpheus_calls) == 1
        assert res4.voice == "en-US-AndrewNeural"


def test_concurrent_synthesize_speech_coalesces_inflight_calls(tmp_path: Path) -> None:
    from api.app.tts.engine import synthesize_speech_async

    _FakeCommunicate.call_log.clear()

    async def _run_both():
        return await asyncio.gather(
            synthesize_speech_async(
                "Light bends at a transparent boundary.",
                lang="en",
                voice="en-US-AvaMultilingualNeural",
                cache_dir=tmp_path,
            ),
            synthesize_speech_async(
                "Light bends at a transparent boundary.",
                lang="en",
                voice="en-US-AvaMultilingualNeural",
                cache_dir=tmp_path,
            ),
        )

    with patch("api.app.tts.engine.edge_tts.Communicate", _FakeCommunicate):
        res_a, res_b = asyncio.run(_run_both())

    assert len(_FakeCommunicate.call_log) == 1
    assert res_a.cache_key == res_b.cache_key
    assert res_a.audio_path.is_file()


def test_skip_timestamps_passes_flag_and_reuses_full_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from api.app.tts import engine

    monkeypatch.setattr(engine, "_ORPHEUS_COOLDOWN_UNTIL", 0.0)
    calls: list[bool] = []
    fake_mp3 = b"\xff\xfb\x90\x00" + b"\x00" * 128

    async def _fake_orpheus(chunks, orpheus_voice: str, rate: float, *, skip_timestamps: bool = False):
        calls.append(skip_timestamps)
        return fake_mp3, 1000.0, [], [], "Hello world."

    with patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_fake_orpheus):
        fast = synthesize_speech(
            "Hello world.",
            lang="en",
            voice="orpheus:autumn",
            cache_dir=tmp_path,
            skip_timestamps=True,
        )
        full = synthesize_speech(
            "Hello world.",
            lang="en",
            voice="orpheus:autumn",
            cache_dir=tmp_path,
            skip_timestamps=False,
        )
        fast_reused = synthesize_speech(
            "Hello world.",
            lang="en",
            voice="orpheus:autumn",
            cache_dir=tmp_path,
            skip_timestamps=True,
        )

    assert calls == [True, False]
    assert fast.cache_key != full.cache_key
    assert fast_reused.cache_key == full.cache_key
    assert fast_reused.cached is True


def test_regional_indian_languages_normalize_and_resolve_defaults() -> None:
    from api.app.tts.engine import DEFAULT_VOICES, _normalize_lang, list_supported_voices

    expected = {
        "ta": "ta-IN-PallaviNeural",
        "te": "te-IN-ShrutiNeural",
        "ml": "ml-IN-SobhanaNeural",
        "bn": "bn-IN-TanishaaNeural",
        "mr": "mr-IN-AarohiNeural",
        "kn": "kn-IN-SapnaNeural",
    }
    voices = list_supported_voices()
    for code, default_voice in expected.items():
        assert _normalize_lang(code) == code
        assert _normalize_lang(f"{code}-IN") == code
        assert DEFAULT_VOICES[code] == default_voice
        assert any(v["id"] == default_voice and v["lang"] == code for v in voices)
    assert _normalize_lang("xx-UNKNOWN") == "en"


def test_groq_preferred_provider_selects_orpheus_and_edge(monkeypatch) -> None:
    from api.app.tts.engine import _pick_candidate_voice, list_supported_voices

    assert _pick_candidate_voice("en", None, preferred_provider="groq") == "orpheus:hannah"
    assert _pick_candidate_voice("hi", None, preferred_provider="groq") == "hi-IN-SwaraNeural"
    assert _pick_candidate_voice("ta", None, preferred_provider="groq") == "ta-IN-PallaviNeural"
    voices = list_supported_voices(preferred_provider="groq")
    assert all(v.get("provider") != "kokoro" for v in voices)
    assert any(v["id"] == "orpheus:hannah" and v["default"] is True for v in voices)


def test_hardware_probe_stage1_and_env_update(tmp_path: Path) -> None:
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "hardware_probe",
        Path(__file__).resolve().parents[1] / "scripts" / "hardware_probe.py",
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    s1 = mod.run_stage1(tmp_path)
    assert isinstance(s1["passed"], bool)
    assert s1["cpu_cores"] >= 1
    assert s1["free_disk_mb"] > 0

    env_file = tmp_path / ".env"
    env_file.write_text("GROQ_API_KEY=keep_me\n", encoding="utf-8")
    mod.update_env_tts_provider("groq", env_file)
    text = env_file.read_text(encoding="utf-8")
    assert "GROQ_API_KEY=keep_me" in text
    assert "TTS_PREFERRED_PROVIDER=groq" in text
    mod.update_env_tts_provider("kokoro", env_file)
    text2 = env_file.read_text(encoding="utf-8")
    assert "GROQ_API_KEY=keep_me" in text2
    assert "TTS_PREFERRED_PROVIDER=kokoro" in text2
    assert text2.count("TTS_PREFERRED_PROVIDER=") == 1
