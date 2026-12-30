"""Tests for Supertonic 3 primary offline TTS engine, fallback chain, and API endpoints."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import io
from pathlib import Path
import threading
import time
from unittest.mock import patch
import wave

from fastapi.testclient import TestClient
import numpy as np
import pytest

from api.app.config import Settings
from api.app.main import app
from api.app.tts import engine
from api.app.tts import supertonic_engine
from api.app.tts.engine import (
    DEFAULT_VOICES,
    _default_voice_for_provider,
    _pick_candidate_voice,
    get_effective_tts_provider,
    list_supported_voices,
    synthesize_speech,
)
from api.app.tts.supertonic_engine import (
    SUPERTONIC_PRESETS,
    SUPERTONIC_SAMPLE_RATE,
    clamp_speed,
    get_supertonic_model,
    is_supertonic_runtime_ready,
    map_lang_code,
    parse_supertonic_voice_id,
    reset_supertonic_cache,
    synthesize_wav_bytes_async,
    synthesize_wav_bytes_sync,
    synthesize_waveform_sync,
    warm_supertonic_sync,
)
from api.app.tts.humanizer import SentenceChunk

FAKE_MP3 = b"\xff\xfb\x90\x00" + b"\x00" * 128


def test_settings_accepts_supertonic_preferred_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = Settings(TTS_PREFERRED_PROVIDER="supertonic")
    assert cfg.TTS_PREFERRED_PROVIDER == "supertonic"
    monkeypatch.setenv("TTS_PREFERRED_PROVIDER", "supertonic")
    assert get_effective_tts_provider() == "supertonic"


def test_provider_priority_order_auto(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TTS_PREFERRED_PROVIDER", raising=False)
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: True)
    assert get_effective_tts_provider("auto") == "supertonic"

    voices = list_supported_voices("auto")
    assert voices[0]["id"] == "supertonic:F1"
    assert voices[0]["provider"] == "supertonic"
    en_defaults = [v["id"] for v in voices if v["lang"] == "en" and v["default"]]
    hi_defaults = [v["id"] for v in voices if v["lang"] == "hi" and v["default"]]
    assert en_defaults == ["supertonic:F1"]
    assert hi_defaults == ["supertonic:hi:F1"]

    # All existing provider families remain selectable alongside Supertonic 3.
    providers_present = {v.get("provider") for v in voices}
    assert {"supertonic", "kokoro", "orpheus"}.issubset(providers_present)
    assert any(v["id"] == "en-US-AvaMultilingualNeural" for v in voices)
    assert any(v["id"] == "hi-IN-SwaraNeural" for v in voices)

    # Supertonic unavailable -> Kokoro-82M.
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: False)
    assert get_effective_tts_provider("auto") == "kokoro"
    k_voices = list_supported_voices("auto")
    assert k_voices[0]["provider"] == "kokoro"
    assert all(v.get("provider") != "supertonic" for v in k_voices)
    assert [v["id"] for v in k_voices if v["lang"] == "en" and v["default"]] == ["kokoro:af_heart"]
    assert [v["id"] for v in k_voices if v["lang"] == "hi" and v["default"]] == ["kokoro:hf_alpha"]

    # Both offline engines unavailable -> Groq cloud.
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: False)
    assert get_effective_tts_provider("auto") == "groq"
    g_voices = list_supported_voices("auto")
    assert all(v.get("provider") not in {"supertonic", "kokoro"} for v in g_voices)
    assert [v["id"] for v in g_voices if v["lang"] == "en" and v["default"]] == ["orpheus:hannah"]

    # Explicit edge override still wins even when local models are ready.
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: True)
    assert get_effective_tts_provider("edge") == "edge"
    assert get_effective_tts_provider("groq") == "groq"
    assert get_effective_tts_provider("kokoro") == "kokoro"


def test_supertonic_runs_first_and_preserves_hindi_english_and_regional_routing(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, str, float]] = []

    async def _fake_supertonic(chunks, voice_id: str, norm_lang: str, rate: float):
        calls.append((voice_id, norm_lang, rate))
        return FAKE_MP3, 1200.0, [], [], " ".join(c.text for c in chunks)

    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)
    monkeypatch.delenv("TTS_PREFERRED_PROVIDER", raising=False)
    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async", side_effect=_fake_supertonic),
        patch("api.app.tts.engine._synthesize_kokoro_block_async") as mock_kokoro,
        patch("api.app.tts.engine._synthesize_orpheus_block_async") as mock_orpheus,
        patch("api.app.tts.engine._synthesize_sentence_edge") as mock_edge,
    ):
        res_en = synthesize_speech("Ohm's law relates voltage and current.", lang="en", cache_dir=tmp_path)
        res_hi = synthesize_speech("ओम का नियम वोल्टता और धारा से जुड़ा है।", lang="hi", cache_dir=tmp_path)
        res_explicit = synthesize_speech(
            "Testing male preset.",
            lang="en",
            voice="supertonic:M2",
            rate=1.25,
            cache_dir=tmp_path,
        )

    assert res_en.voice == "supertonic:F1"
    assert res_hi.voice == "supertonic:hi:F1"
    assert res_explicit.voice == "supertonic:M2"
    assert calls[0] == ("supertonic:F1", "en", 1.0)
    assert calls[1] == ("supertonic:hi:F1", "hi", 1.0)
    assert calls[2] == ("supertonic:M2", "en", 1.25)
    mock_kokoro.assert_not_called()
    mock_orpheus.assert_not_called()
    mock_edge.assert_not_called()

    # Unsupported regional Indian languages map to "na" in Supertonic and default to Edge Neural.
    expected_edge = {
        "ta": "ta-IN-PallaviNeural",
        "te": "te-IN-ShrutiNeural",
        "ml": "ml-IN-SobhanaNeural",
        "bn": "bn-IN-TanishaaNeural",
        "mr": "mr-IN-AarohiNeural",
        "kn": "kn-IN-SapnaNeural",
    }
    for code, edge_voice in expected_edge.items():
        assert map_lang_code(code) == "na"
        assert map_lang_code(f"{code}-IN") == "na"
        assert DEFAULT_VOICES[code] == edge_voice
        assert _default_voice_for_provider(code, "supertonic") == edge_voice
        assert _pick_candidate_voice(code, None, preferred_provider="supertonic") == edge_voice

    assert map_lang_code("en-US") == "en"
    assert map_lang_code("hi-IN") == "hi"
    assert parse_supertonic_voice_id("supertonic:hi:M1", norm_lang="hi") == "M1"
    assert parse_supertonic_voice_id("supertonic:F3", norm_lang="en") == "F3"
    assert clamp_speed(0.5) == 0.75
    assert clamp_speed(1.25) == 1.25
    assert clamp_speed(3.0) == 2.0


def test_supertonic_fallback_chain_kokoro_then_orpheus_then_edge(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(engine, "_ORPHEUS_COOLDOWN_UNTIL", 0.0)
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)

    async def _fail_supertonic(*args, **kwargs):
        raise RuntimeError("supertonic boom")

    async def _ok_kokoro(chunks, kokoro_voice: str, norm_lang: str, rate: float):
        return FAKE_MP3, 1100.0, [], [], " ".join(c.text for c in chunks)

    async def _fail_kokoro(*args, **kwargs):
        raise RuntimeError("kokoro boom")

    async def _ok_orpheus(chunks, orpheus_voice: str, rate: float, *, skip_timestamps: bool = False):
        return FAKE_MP3, 1050.0, [], [], " ".join(c.text for c in chunks)

    async def _fail_orpheus(*args, **kwargs):
        raise RuntimeError("orpheus boom")

    async def _ok_edge(text: str, voice: str, edge_rate: str, *, timeout_s: float = 14.0):
        return FAKE_MP3, [], voice

    def _fake_prosody(chunks, mp3_raw, raw_words):
        return mp3_raw, 1000.0, [], [], " ".join(c.text for c in chunks)

    primary_key = engine._compute_cache_key("Energy is conserved.", "en", "supertonic:F1", 1.0)

    # 1. Supertonic fails -> Kokoro-82M succeeds (primary key not poisoned).
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: True)
    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async", side_effect=_fail_supertonic),
        patch("api.app.tts.engine._synthesize_kokoro_block_async", side_effect=_ok_kokoro) as mock_k,
        patch("api.app.tts.engine._synthesize_orpheus_block_async") as mock_o,
        patch("api.app.tts.engine._synthesize_sentence_edge") as mock_e,
    ):
        res_k = synthesize_speech("Energy is conserved.", lang="en", voice="supertonic:F1", cache_dir=tmp_path)
    assert res_k.voice == "kokoro:af_heart"
    assert res_k.cache_key != primary_key
    assert not (tmp_path / f"{primary_key}.mp3").exists()
    mock_k.assert_called_once()
    mock_o.assert_not_called()
    mock_e.assert_not_called()

    # 2. Supertonic fails + Kokoro fails -> Groq Orpheus succeeds.
    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async", side_effect=_fail_supertonic),
        patch("api.app.tts.engine._synthesize_kokoro_block_async", side_effect=_fail_kokoro),
        patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_ok_orpheus) as mock_o2,
        patch("api.app.tts.engine._synthesize_sentence_edge") as mock_e2,
    ):
        res_o = synthesize_speech("Momentum is conserved.", lang="en", voice="supertonic:F1", cache_dir=tmp_path)
    assert res_o.voice == "orpheus:hannah"
    mock_o2.assert_called_once()
    mock_e2.assert_not_called()

    # 3. Supertonic + Kokoro + Orpheus all fail -> Edge Neural succeeds.
    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async", side_effect=_fail_supertonic),
        patch("api.app.tts.engine._synthesize_kokoro_block_async", side_effect=_fail_kokoro),
        patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_fail_orpheus),
        patch("api.app.tts.engine._synthesize_sentence_edge", side_effect=_ok_edge) as mock_e3,
        patch("api.app.tts.engine._synthesize_paragraph_prosody_pcm", side_effect=_fake_prosody),
    ):
        res_e = synthesize_speech("Force equals mass times acceleration.", lang="en", voice="supertonic:F1", cache_dir=tmp_path)
    assert res_e.voice == "en-US-AvaMultilingualNeural"
    mock_e3.assert_called_once()

    # 4. Hindi skips Orpheus and falls back straight from Supertonic -> Edge when Kokoro is unavailable.
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: False)
    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async", side_effect=_fail_supertonic),
        patch("api.app.tts.engine._synthesize_orpheus_block_async") as mock_o4,
        patch("api.app.tts.engine._synthesize_sentence_edge", side_effect=_ok_edge) as mock_e4,
        patch("api.app.tts.engine._synthesize_paragraph_prosody_pcm", side_effect=_fake_prosody),
    ):
        res_hi_fb = synthesize_speech("ऊर्जा संरक्षित रहती है।", lang="hi", voice="supertonic:hi:F1", cache_dir=tmp_path)
    assert res_hi_fb.voice == "hi-IN-SwaraNeural"
    mock_o4.assert_not_called()
    mock_e4.assert_called_once()


def test_explicit_kokoro_and_orpheus_bypass_supertonic(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(engine, "_ORPHEUS_COOLDOWN_UNTIL", 0.0)
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)

    async def _ok_kokoro(chunks, kokoro_voice: str, norm_lang: str, rate: float):
        return FAKE_MP3, 1000.0, [], [], " ".join(c.text for c in chunks)

    async def _ok_orpheus(chunks, orpheus_voice: str, rate: float, *, skip_timestamps: bool = False):
        return FAKE_MP3, 1000.0, [], [], " ".join(c.text for c in chunks)

    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async") as mock_st,
        patch("api.app.tts.engine._synthesize_kokoro_block_async", side_effect=_ok_kokoro) as mock_k,
        patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_ok_orpheus) as mock_o,
    ):
        rk = synthesize_speech("Explicit Kokoro.", lang="en", voice="kokoro:af_heart", cache_dir=tmp_path)
        ro = synthesize_speech("Explicit Orpheus.", lang="en", voice="orpheus:autumn", cache_dir=tmp_path)

    assert rk.voice == "kokoro:af_heart"
    assert ro.voice == "orpheus:autumn"
    mock_st.assert_not_called()
    mock_k.assert_called_once()
    mock_o.assert_called_once()

    # Explicit Kokoro failure still falls back to Edge Neural without invoking Supertonic.
    async def _fail(*args, **kwargs):
        raise RuntimeError("boom")

    async def _ok_edge(text: str, voice: str, edge_rate: str, *, timeout_s: float = 14.0):
        return FAKE_MP3, [], voice

    def _fake_prosody(chunks, mp3_raw, raw_words):
        return mp3_raw, 1000.0, [], [], " ".join(c.text for c in chunks)

    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async") as mock_st2,
        patch("api.app.tts.engine._synthesize_kokoro_block_async", side_effect=_fail),
        patch("api.app.tts.engine._synthesize_sentence_edge", side_effect=_ok_edge),
        patch("api.app.tts.engine._synthesize_paragraph_prosody_pcm", side_effect=_fake_prosody),
    ):
        rk_fb = synthesize_speech("Kokoro fails.", lang="en", voice="kokoro:af_heart", cache_dir=tmp_path)
    assert rk_fb.voice == "en-US-AvaMultilingualNeural"
    mock_st2.assert_not_called()

    with (
        patch("api.app.tts.engine._synthesize_supertonic_block_async") as mock_st3,
        patch("api.app.tts.engine._synthesize_orpheus_block_async", side_effect=_fail),
        patch("api.app.tts.engine._synthesize_sentence_edge", side_effect=_ok_edge),
        patch("api.app.tts.engine._synthesize_paragraph_prosody_pcm", side_effect=_fake_prosody),
    ):
        ro_fb = synthesize_speech("Orpheus fails.", lang="en", voice="orpheus:autumn", cache_dir=tmp_path)
    assert ro_fb.voice == "en-US-AvaMultilingualNeural"
    mock_st3.assert_not_called()


def test_concurrent_supertonic_calls_serialize_safely() -> None:
    lock_guard = threading.Lock()
    state = {"active": 0, "max_active": 0, "calls": 0}

    class _FakeTTS:
        sample_rate = SUPERTONIC_SAMPLE_RATE

        def get_voice_style(self, preset: str) -> str:
            return preset

        def synthesize(self, text: str, **kwargs):
            with lock_guard:
                state["active"] += 1
                state["calls"] += 1
                state["max_active"] = max(state["max_active"], state["active"])
            try:
                time.sleep(0.03)
                samples = np.zeros(SUPERTONIC_SAMPLE_RATE // 10, dtype=np.float32)
                return samples, 0.1
            finally:
                with lock_guard:
                    state["active"] -= 1

    fake_tts = _FakeTTS()
    with patch("api.app.tts.supertonic_engine.get_supertonic_model", return_value=fake_tts):
        # Threaded sync stress
        with ThreadPoolExecutor(max_workers=4) as pool:
            futs = [
                pool.submit(
                    synthesize_waveform_sync,
                    f"Sentence {i}",
                    voice=f"supertonic:{SUPERTONIC_PRESETS[i % len(SUPERTONIC_PRESETS)]}",
                    lang="en",
                )
                for i in range(6)
            ]
            results = [f.result(timeout=10) for f in futs]

        # Async executor stress
        async def _run_async():
            return await asyncio.gather(
                *[
                    synthesize_wav_bytes_async(f"Async {i}", voice="supertonic:F1", lang="en")
                    for i in range(4)
                ]
            )

        async_results = asyncio.run(_run_async())

    assert state["calls"] == 10
    assert state["max_active"] == 1
    assert all(sr == SUPERTONIC_SAMPLE_RATE and dur > 0 for _, sr, dur, _ in results)
    assert all(wav[:4] == b"RIFF" for wav, _, _, _ in async_results)


def test_fresh_clone_parity_empty_cache_no_download(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    empty_dir = tmp_path / "empty_supertonic_cache"
    empty_dir.mkdir()
    reset_supertonic_cache()

    assert is_supertonic_runtime_ready(model_dir=empty_dir) is False
    with pytest.raises(FileNotFoundError):
        get_supertonic_model(model_dir=empty_dir)

    monkeypatch.setattr(supertonic_engine, "get_model_cache_dir", lambda model_name="supertonic-3": empty_dir)
    monkeypatch.delenv("TTS_PREFERRED_PROVIDER", raising=False)
    assert is_supertonic_runtime_ready() is False

    # With Supertonic absent and Kokoro mocked ready, auto resolves to Kokoro cleanly.
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: True)
    assert get_effective_tts_provider("auto") == "kokoro"
    voices = list_supported_voices("auto")
    assert all(v.get("provider") != "supertonic" for v in voices)
    assert voices[0]["provider"] == "kokoro"


def test_health_and_voices_endpoints_expose_supertonic_metadata(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = TestClient(app)
    monkeypatch.delenv("TTS_PREFERRED_PROVIDER", raising=False)

    # Case 1: Supertonic available
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: True)
    monkeypatch.setattr(engine, "is_kokoro_runtime_ready", lambda: True)
    health_res = client.get("/health")
    assert health_res.status_code == 200
    h = health_res.json()
    assert h["status"] == "ok"
    assert h["supertonic_available"] is True
    assert h["kokoro_available"] is True
    assert h["tts_effective_provider"] == "supertonic"

    voices_res = client.get("/api/v1/tts/voices")
    assert voices_res.status_code == 200
    v = voices_res.json()
    assert v["active_provider"] == "supertonic"
    assert v["supertonic_available"] is True
    assert v["kokoro_available"] is True
    voice_ids = {item["id"] for item in v["voices"]}
    assert "supertonic:F1" in voice_ids
    assert "supertonic:hi:F1" in voice_ids
    assert "kokoro:af_heart" in voice_ids
    assert "orpheus:autumn" in voice_ids
    assert "en-US-AvaMultilingualNeural" in voice_ids

    # Case 2: Supertonic unavailable -> falls back to Kokoro cleanly
    monkeypatch.setattr(engine, "is_supertonic_runtime_ready", lambda: False)
    health_res2 = client.get("/health")
    assert health_res2.status_code == 200
    h2 = health_res2.json()
    assert h2["supertonic_available"] is False
    assert h2["kokoro_available"] is True
    assert h2["tts_effective_provider"] == "kokoro"

    voices_res2 = client.get("/api/v1/tts/voices")
    assert voices_res2.status_code == 200
    v2 = voices_res2.json()
    assert v2["active_provider"] == "kokoro"
    assert v2["supertonic_available"] is False
    assert v2["kokoro_available"] is True
    assert all(item.get("provider") != "supertonic" for item in v2["voices"])
    assert v2["voices"][0]["provider"] == "kokoro"


@pytest.mark.skipif(
    not is_supertonic_runtime_ready(),
    reason="Supertonic 3 weights not cached locally",
)
def test_live_supertonic_en_and_hi_wav_integration() -> None:
    en_text = "Ohm's law states that current through a conductor is proportional to voltage."
    t0 = time.perf_counter()
    en_wav, en_sr, en_dur_ms, en_preset = synthesize_wav_bytes_sync(
        en_text,
        voice="supertonic:F1",
        lang="en",
        speed=1.0,
    )
    en_infer_s = time.perf_counter() - t0
    assert en_wav[:4] == b"RIFF"
    assert en_sr == SUPERTONIC_SAMPLE_RATE
    assert en_preset == "F1"
    assert en_dur_ms > 500.0
    with wave.open(io.BytesIO(en_wav), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getsampwidth() == 2
        assert wf.getframerate() == SUPERTONIC_SAMPLE_RATE
    assert (en_infer_s / (en_dur_ms / 1000.0)) < 5.0

    hi_text = "ओम का नियम बताता है कि धारा वोल्टता के समानुपाती होती है।"
    t1 = time.perf_counter()
    hi_wav, hi_sr, hi_dur_ms, hi_preset = synthesize_wav_bytes_sync(
        hi_text,
        voice="supertonic:hi:F1",
        lang="hi",
        speed=1.0,
    )
    hi_infer_s = time.perf_counter() - t1
    assert hi_wav[:4] == b"RIFF"
    assert hi_sr == SUPERTONIC_SAMPLE_RATE
    assert hi_preset == "F1"
    assert hi_dur_ms > 500.0
    with wave.open(io.BytesIO(hi_wav), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getsampwidth() == 2
        assert wf.getframerate() == SUPERTONIC_SAMPLE_RATE
    assert (hi_infer_s / (hi_dur_ms / 1000.0)) < 5.0


def test_warm_supertonic_sync_runs_dummy_infer_without_disk_writes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict] = []

    class _FakeTTS:
        sample_rate = SUPERTONIC_SAMPLE_RATE

        def get_voice_style(self, preset: str) -> str:
            return f"style:{preset}"

        def synthesize(self, text: str, **kwargs):
            calls.append({"text": text, **kwargs})
            return np.zeros(256, dtype=np.float32), 0.01

    monkeypatch.setattr(supertonic_engine, "is_supertonic_runtime_ready", lambda: True)
    monkeypatch.setattr(supertonic_engine, "get_supertonic_model", lambda: _FakeTTS())
    monkeypatch.setattr(engine, "DEFAULT_CACHE_DIR", tmp_path)

    before_files = set(tmp_path.rglob("*"))
    real_cache = Path(".cache") / "tts"
    before_real = set(real_cache.rglob("*")) if real_cache.exists() else set()
    ok = warm_supertonic_sync("supertonic:F1")
    after_files = set(tmp_path.rglob("*"))
    after_real = set(real_cache.rglob("*")) if real_cache.exists() else set()

    assert ok is True
    assert len(calls) == 1
    assert calls[0]["text"] == "Hi."
    assert calls[0]["voice_style"] == "style:F1"
    assert calls[0]["total_steps"] == 2
    assert after_files == before_files
    assert after_real == before_real


def test_synthesize_supertonic_block_sync_returns_wav_without_ffmpeg() -> None:
    samples = (np.sin(np.linspace(0, 2 * np.pi * 440, SUPERTONIC_SAMPLE_RATE // 4)) * 0.25).astype(np.float32)

    with (
        patch.object(
            engine,
            "_synthesize_supertonic_waveform_sync",
            return_value=(samples, SUPERTONIC_SAMPLE_RATE, 250.0, "F1"),
        ),
        patch.object(engine.subprocess, "run") as mock_run,
    ):
        wav_bytes, dur_ms, sents, _wt, spoken = engine._synthesize_supertonic_block_sync(
            [
                SentenceChunk(
                    index=0,
                    display_text="Hello world.",
                    text="Hello world.",
                    pause_after_ms=0,
                )
            ],
            "supertonic:F1",
            "en",
            1.0,
        )

    mock_run.assert_not_called()
    assert wav_bytes[:4] == b"RIFF"
    assert wav_bytes[8:12] == b"WAVE"
    assert dur_ms > 0
    assert len(sents) == 1
    assert "Hello world" in spoken
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getsampwidth() == 2
        assert wf.getframerate() == SUPERTONIC_SAMPLE_RATE

