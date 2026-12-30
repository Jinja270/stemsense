"""Generate studio-consistent, broadcast-leveled EN + HI alert MP3 clips.

Uses Edge Neural TTS (`en-US-AvaMultilingualNeural` for EN, `hi-IN-SwaraNeural`
for HI) after forensic A/B testing showed Supertonic 3 draws unseeded Gaussian
latent noise (`supertonic/core.py:458`) and exhibits 2.3x wider Hindi pitch
drift (42.1 Hz vs 18.4 Hz range) and 1.7x wider English RMS drift across short
2-5 word alert phrases even when seeded at 15 steps.

Post-processing per clip (62 total: 31 EN + 31 HI):
  1. Decode to 44.1 kHz mono float32 and trim leading/trailing dead air.
  2. Pad exact 120 ms leading silence + 180 ms trailing silence so Windows
     WASAPI / Chromium never clip the attack or tail.
  3. Run 2-pass ffmpeg `loudnorm` (`I=-16:TP=-2.0:LRA=7`, `linear=true`) to
     mono 44100 Hz constant 64 kbps MP3 (`libmp3lame`).
  4. Enforce a hard verification gate exiting non-zero if ANY clip:
       - is missing or < 4 KB (4096 bytes),
       - has duration < 0.75 s or > 4.0 s,
       - deviates > 1.5 LU from -16.0 LUFS,
       - peaks above -1.0 dBTP,
       - has < 80 ms leading silence.
"""

from __future__ import annotations

import asyncio
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any

import edge_tts
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[1]
OUT_ROOT = REPO_ROOT / "web" / "public" / "audio" / "alerts"

EDGE_VOICES: dict[str, str] = {
    "en": "en-US-AvaMultilingualNeural",
    "hi": "hi-IN-SwaraNeural",
}

TARGET_SAMPLE_RATE = 44100
TARGET_BITRATE = "64k"
LEAD_SILENCE_MS = 120.0
TRAIL_SILENCE_MS = 180.0
TARGET_I_LUFS = -16.0
TARGET_TP_DBTP = -2.0
TARGET_LRA = 7.0

# Hard quality gate thresholds
MIN_FILE_BYTES = 4096
MIN_DURATION_S = 0.75
MAX_DURATION_S = 4.0
MAX_LUFS_DEVIATION = 1.5
MAX_TRUE_PEAK_DBTP = -1.0
MIN_LEAD_SILENCE_MS = 80.0
SILENCE_DETECT_THRESHOLD = 0.01  # -40 dBFS

ALERT_CLIPS: dict[str, dict[str, str]] = {
    "class_live_home": {
        "en": "Class live. Press J.",
        "hi": "कक्षा लाइव। J दबाएँ।",
    },
    "class_live_bg": {
        "en": "Class live. Press Alt J.",
        "hi": "लाइव कक्षा। Alt J दबाएँ।",
    },
    "class_deleted": {
        "en": "Teacher removed this class.",
        "hi": "शिक्षक ने कक्षा हटाई।",
    },
    "class_enrolled": {
        "en": "Joined new class. Press I.",
        "hi": "नई कक्षा जुड़ी। I दबाएँ।",
    },
    "new_assignment": {
        "en": "New assignment posted. Press Q.",
        "hi": "नया असाइनमेंट। Q दबाएँ।",
    },
    "new_quiz": {
        "en": "New quiz posted. Press Q.",
        "hi": "नई क्विज़। Q दबाएँ।",
    },
    "doubt_reply_home": {
        "en": "Teacher replied. Press D.",
        "hi": "उत्तर मिला। D दबाएँ।",
    },
    "live_quiz_pushed": {
        "en": "Quiz started. Press Alt Q.",
        "hi": "क्विज़ शुरू। Alt Q दबाएँ।",
    },
    "live_doubt_reply": {
        "en": "Teacher replied. Press Alt R.",
        "hi": "उत्तर मिला। Alt R दबाएँ।",
    },
    "class_ended": {
        "en": "Class ended. Saving notes.",
        "hi": "कक्षा समाप्त। नोट्स सहेज रहे।",
    },
    "ws_disconnected": {
        "en": "Disconnected from live class.",
        "hi": "लाइव कक्षा कट गई।",
    },
    "mic_granted": {
        "en": "Mic ready. Press Alt M.",
        "hi": "माइक तैयार। Alt M दबाएँ।",
    },
    "mic_revoked": {
        "en": "Teacher muted your mic.",
        "hi": "शिक्षक ने माइक बंद किया।",
    },
    "audio_blocked": {
        "en": "Audio blocked. Press Alt U.",
        "hi": "ऑडियो रुका। Alt U दबाएँ।",
    },
    "audio_failed": {
        "en": "Audio connection failed.",
        "hi": "ऑडियो कनेक्शन विफल।",
    },
    "mic_blocked": {
        "en": "Microphone permission blocked.",
        "hi": "माइक अनुमति बंद है।",
    },
    "sync_error": {
        "en": "Classroom sync error.",
        "hi": "कक्षा सिंक त्रुटि।",
    },
    "join_failed": {
        "en": "Join failed. Press J.",
        "hi": "जुड़ नहीं पाए। J दबाएँ।",
    },
    "file_import_failed": {
        "en": "File import failed.",
        "hi": "फ़ाइल आयात विफल।",
    },
    "search_failed": {
        "en": "Search failed.",
        "hi": "खोज विफल हुई।",
    },
    "voice_cmd_error": {
        "en": "Voice command error.",
        "hi": "वॉयस कमांड त्रुटि।",
    },
    "quiz_1m_left": {
        "en": "One minute remaining.",
        "hi": "एक मिनट बचा है।",
    },
    "quiz_15s_left": {
        "en": "Fifteen seconds left.",
        "hi": "पंद्रह सेकंड बचे हैं।",
    },
    "quiz_time_up": {
        "en": "Time up. Submitted.",
        "hi": "समय समाप्त। जमा हुआ।",
    },
    "quiz_save_failed": {
        "en": "Save failed. Press R.",
        "hi": "सहेजना विफल। R दबाएँ।",
    },
    "note_save_failed": {
        "en": "Note save failed.",
        "hi": "नोट सहेजना विफल।",
    },
    "recording_failed": {
        "en": "Recording failed.",
        "hi": "रिकॉर्डिंग विफल हुई।",
    },
    "sync_dropped": {
        "en": "Sync failed. Check connection.",
        "hi": "सिंक विफल। कनेक्शन जाँचें।",
    },
    "tts_autoplay_blocked": {
        "en": "Press Read Page again.",
        "hi": "फिर से पढ़ें दबाएँ।",
    },
    "tts_unavailable": {
        "en": "Speech engine unavailable.",
        "hi": "आवाज़ इंजन उपलब्ध नहीं।",
    },
    "not_in_live_class": {
        "en": "Not in live class.",
        "hi": "लाइव कक्षा में नहीं।",
    },
}


def find_ffmpeg() -> str:
    """Locate ffmpeg via system PATH or imageio-ffmpeg."""
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    raise RuntimeError("ffmpeg not found (checked PATH and imageio-ffmpeg).")


def trim_and_pad(
    wav: np.ndarray,
    sample_rate: int,
    *,
    trim_threshold: float = 0.006,
    lead_ms: float = LEAD_SILENCE_MS,
    trail_ms: float = TRAIL_SILENCE_MS,
) -> np.ndarray:
    """Trim edge silence and apply exact leading + trailing silence padding."""
    arr = np.asarray(wav, dtype=np.float32)
    if arr.size == 0:
        return arr
    # Remove any tiny DC offset before edge trimming.
    arr = arr - np.float32(np.mean(arr))
    active = np.flatnonzero(np.abs(arr) > trim_threshold)
    if active.size == 0:
        return arr
    trimmed = arr[int(active[0]) : int(active[-1]) + 1]
    lead = np.zeros(int(round(sample_rate * lead_ms / 1000.0)), dtype=np.float32)
    trail = np.zeros(int(round(sample_rate * trail_ms / 1000.0)), dtype=np.float32)
    return np.concatenate([lead, trimmed, trail])


def write_pcm_wav(path: Path, wav: np.ndarray, sample_rate: int) -> None:
    """Write mono 16-bit PCM WAV using only stdlib wave."""
    import wave

    clipped = np.clip(np.asarray(wav, dtype=np.float32), -1.0, 1.0)
    pcm16 = (clipped * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())


def parse_loudnorm_json(stderr: str) -> dict[str, str]:
    """Extract the JSON stats block emitted by ffmpeg's loudnorm filter."""
    match = re.search(r"\{[\s\S]*?\}", stderr)
    if not match:
        raise RuntimeError(f"Could not find loudnorm JSON in ffmpeg output:\n{stderr}")
    return json.loads(match.group(0))


PRE_LOUDNORM_FILTER = "highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=60:makeup=1"


def measure_loudnorm(ffmpeg_exe: str, media_path: Path, *, pre_filter: str = "") -> dict[str, Any]:
    """Run pass-1 loudnorm analysis on a media file and return parsed float stats."""
    ln = f"loudnorm=I={TARGET_I_LUFS}:TP={TARGET_TP_DBTP}:LRA={TARGET_LRA}:print_format=json"
    af = f"{pre_filter},{ln}" if pre_filter else ln
    proc = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-nostats", "-i", str(media_path), "-af", af, "-f", "null", "-"],
        capture_output=True,
        text=True,
        check=True,
    )
    raw = parse_loudnorm_json(proc.stderr)
    return {
        "input_i": float(raw["input_i"]),
        "input_tp": float(raw["input_tp"]),
        "input_lra": float(raw["input_lra"]),
        "input_thresh": float(raw["input_thresh"]),
        "target_offset": float(raw["target_offset"]),
    }


def encode_loudnorm_mp3(
    ffmpeg_exe: str,
    padded_wav: np.ndarray,
    out_path: Path,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
    bitrate: str = TARGET_BITRATE,
) -> None:
    """Run broadcast voice chain + 2-pass ffmpeg loudnorm and encode atomically to CBR MP3."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_wav:
        tmp_wav_path = Path(tmp_wav.name)
    tmp_mp3_path = out_path.with_suffix(".tmp.mp3")
    try:
        write_pcm_wav(tmp_wav_path, padded_wav, sample_rate)
        stats = measure_loudnorm(ffmpeg_exe, tmp_wav_path, pre_filter=PRE_LOUDNORM_FILTER)
        af_pass2 = (
            f"{PRE_LOUDNORM_FILTER},"
            f"loudnorm=I={TARGET_I_LUFS}:TP={TARGET_TP_DBTP}:LRA={TARGET_LRA}:"
            f"measured_I={stats['input_i']:.2f}:measured_TP={stats['input_tp']:.2f}:"
            f"measured_LRA={stats['input_lra']:.2f}:measured_thresh={stats['input_thresh']:.2f}:"
            f"offset={stats['target_offset']:.2f}:linear=true:print_format=summary"
        )
        cmd = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(tmp_wav_path),
            "-af",
            af_pass2,
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            "-write_xing",
            "0",
            "-id3v2_version",
            "0",
            str(tmp_mp3_path),
        ]
        subprocess.run(cmd, check=True)
        # On short (<3 s) clips ffmpeg's loudnorm can under-shoot -16 LUFS to protect
        # transient peaks. Refine with exact ITU-R BS.1770 gain + gentle limiter if needed.
        for _ in range(2):
            post_stats = measure_loudnorm(ffmpeg_exe, tmp_mp3_path)
            delta_lu = TARGET_I_LUFS - post_stats["input_i"]
            if math.isfinite(delta_lu) and abs(delta_lu) <= 0.5 and post_stats["input_tp"] <= -1.5:
                break
            trim_db = max(-6.0, min(6.0, delta_lu))
            refine_af = (
                f"volume={trim_db:.2f}dB,"
                "alimiter=limit=0.75:attack=5:release=50:level=disabled"
            )
            tmp_refine_path = out_path.with_suffix(".refine.mp3")
            try:
                subprocess.run(
                    [
                        ffmpeg_exe,
                        "-y",
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-i",
                        str(tmp_mp3_path),
                        "-af",
                        refine_af,
                        "-ac",
                        "1",
                        "-ar",
                        str(sample_rate),
                        "-c:a",
                        "libmp3lame",
                        "-b:a",
                        bitrate,
                        "-write_xing",
                        "0",
                        "-id3v2_version",
                        "0",
                        str(tmp_refine_path),
                    ],
                    check=True,
                )
                os.replace(tmp_refine_path, tmp_mp3_path)
            finally:
                tmp_refine_path.unlink(missing_ok=True)
        os.replace(tmp_mp3_path, out_path)
    finally:
        tmp_wav_path.unlink(missing_ok=True)
        tmp_mp3_path.unlink(missing_ok=True)


def decode_to_float32(ffmpeg_exe: str, source: bytes | Path, sample_rate: int = TARGET_SAMPLE_RATE) -> np.ndarray:
    """Decode audio bytes or file path to mono float32 PCM samples at `sample_rate`."""
    if isinstance(source, Path):
        cmd = [ffmpeg_exe, "-v", "error", "-i", str(source), "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "-"]
        proc = subprocess.run(cmd, capture_output=True, check=True)
    else:
        cmd = [ffmpeg_exe, "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "-"]
        proc = subprocess.run(cmd, input=source, capture_output=True, check=True)
    return np.frombuffer(proc.stdout, dtype=np.float32)


async def synth_edge_bytes(text: str, voice: str, *, retries: int = 3) -> bytes:
    """Synthesize text with Edge Neural TTS and retry transient network failures."""
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            comm = edge_tts.Communicate(text, voice, rate="+0%")
            buf = bytearray()
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    buf.extend(chunk["data"])
            if not buf:
                raise RuntimeError(f"Edge Neural returned empty audio for {voice}: {text!r}")
            return bytes(buf)
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            if attempt < retries:
                await asyncio.sleep(0.6 * attempt)
    raise RuntimeError(f"Edge Neural failed after {retries} attempts for {text!r}: {last_err}")


def verify_all_clips(ffmpeg_exe: str) -> list[dict[str, Any]]:
    """Hard verification gate over all 62 output MP3 files. Raises on any failure."""
    failures: list[str] = []
    metrics: list[dict[str, Any]] = []

    for lang in ("en", "hi"):
        for clip_id in ALERT_CLIPS:
            path = OUT_ROOT / lang / f"{clip_id}.mp3"
            label = f"[{lang}] {clip_id}"
            if not path.is_file():
                failures.append(f"{label}: MISSING file {path}")
                continue
            size = path.stat().st_size
            if size < MIN_FILE_BYTES:
                failures.append(f"{label}: size {size}B < {MIN_FILE_BYTES}B")

            wav = decode_to_float32(ffmpeg_exe, path, TARGET_SAMPLE_RATE)
            dur = len(wav) / float(TARGET_SAMPLE_RATE)
            if dur < MIN_DURATION_S or dur > MAX_DURATION_S:
                failures.append(f"{label}: duration {dur:.3f}s outside [{MIN_DURATION_S}, {MAX_DURATION_S}]s")

            rms = float(np.sqrt(np.mean(wav**2))) if wav.size else 0.0
            rms_db = 20.0 * math.log10(max(rms, 1e-12))

            active = np.flatnonzero(np.abs(wav) > SILENCE_DETECT_THRESHOLD)
            lead_ms = (int(active[0]) / float(TARGET_SAMPLE_RATE) * 1000.0) if active.size else dur * 1000.0
            trail_ms = (
                ((len(wav) - 1 - int(active[-1])) / float(TARGET_SAMPLE_RATE) * 1000.0)
                if active.size
                else dur * 1000.0
            )
            if lead_ms < MIN_LEAD_SILENCE_MS:
                failures.append(f"{label}: leading silence {lead_ms:.1f}ms < {MIN_LEAD_SILENCE_MS:.1f}ms")

            ln = measure_loudnorm(ffmpeg_exe, path)
            lufs = ln["input_i"]
            tp = ln["input_tp"]
            if not math.isfinite(lufs) or abs(lufs - TARGET_I_LUFS) > MAX_LUFS_DEVIATION:
                failures.append(
                    f"{label}: LUFS {lufs:.2f} deviates > {MAX_LUFS_DEVIATION:.1f} LU from {TARGET_I_LUFS:.1f}"
                )
            if not math.isfinite(tp) or tp > MAX_TRUE_PEAK_DBTP:
                failures.append(f"{label}: true peak {tp:.2f} dBTP > {MAX_TRUE_PEAK_DBTP:.1f} dBTP")

            metrics.append(
                {
                    "lang": lang,
                    "clip_id": clip_id,
                    "size_bytes": size,
                    "duration_s": dur,
                    "rms_dbfs": rms_db,
                    "lufs": lufs,
                    "tp_dbtp": tp,
                    "lead_ms": lead_ms,
                    "trail_ms": trail_ms,
                }
            )

    if failures:
        print("VERIFICATION GATE FAILED:", file=sys.stderr)
        for msg in failures:
            print(f"  FAIL: {msg}", file=sys.stderr)
        raise SystemExit(1)

    total_bytes = sum(m["size_bytes"] for m in metrics)
    durs = [m["duration_s"] for m in metrics]
    rmss = [m["rms_dbfs"] for m in metrics]
    lufss = [m["lufs"] for m in metrics]
    tps = [m["tp_dbtp"] for m in metrics]
    leads = [m["lead_ms"] for m in metrics]
    trails = [m["trail_ms"] for m in metrics]
    print(f"VERIFICATION GATE PASSED: {len(metrics)}/62 clips")
    print(f"  Total size:       {total_bytes} bytes ({total_bytes / 1024:.2f} KB)")
    print(f"  Duration (s):     min={min(durs):.3f} max={max(durs):.3f} mean={np.mean(durs):.3f}")
    print(f"  RMS (dBFS):       min={min(rmss):.2f} max={max(rmss):.2f} mean={np.mean(rmss):.2f} std={np.std(rmss):.2f}")
    print(f"  LUFS (loudnorm):  min={min(lufss):.2f} max={max(lufss):.2f} mean={np.mean(lufss):.2f} std={np.std(lufss):.2f}")
    print(f"  True Peak (dBTP): min={min(tps):.2f} max={max(tps):.2f} mean={np.mean(tps):.2f}")
    print(f"  Lead silence(ms): min={min(leads):.1f} max={max(leads):.1f} mean={np.mean(leads):.1f}")
    print(f"  Trail silence(ms):min={min(trails):.1f} max={max(trails):.1f} mean={np.mean(trails):.1f}")
    return metrics


async def generate_all_async() -> list[dict[str, Any]]:
    """Synthesize, trim/pad, 2-pass loudnorm encode, and strictly verify all 62 clips."""
    ffmpeg_exe = find_ffmpeg()
    print(f"Using ffmpeg: {ffmpeg_exe}", flush=True)
    print(
        f"Engines: EN={EDGE_VOICES['en']}, HI={EDGE_VOICES['hi']} | "
        f"pad={LEAD_SILENCE_MS:.0f}ms/{TRAIL_SILENCE_MS:.0f}ms | "
        f"loudnorm=I={TARGET_I_LUFS}:TP={TARGET_TP_DBTP}:LRA={TARGET_LRA} | "
        f"mono {TARGET_SAMPLE_RATE}Hz CBR {TARGET_BITRATE}",
        flush=True,
    )

    count = 0
    for lang in ("en", "hi"):
        voice = EDGE_VOICES[lang]
        for clip_id, phrases in ALERT_CLIPS.items():
            text = phrases[lang]
            raw_mp3 = await synth_edge_bytes(text, voice)
            raw_wav = decode_to_float32(ffmpeg_exe, raw_mp3, TARGET_SAMPLE_RATE)
            padded_wav = trim_and_pad(raw_wav, TARGET_SAMPLE_RATE)
            peak = float(np.max(np.abs(padded_wav))) if padded_wav.size else 0.0
            if peak < 1e-3:
                raise RuntimeError(f"Synthesized silent clip for [{lang}] {clip_id}: {text!r}")

            out_path = OUT_ROOT / lang / f"{clip_id}.mp3"
            encode_loudnorm_mp3(ffmpeg_exe, padded_wav, out_path)
            count += 1
            print(
                f"  [{count:2d}/62] [{lang}] {clip_id}: "
                f"{len(padded_wav) / TARGET_SAMPLE_RATE:.3f}s, {out_path.stat().st_size}B",
                flush=True,
            )

    return verify_all_clips(ffmpeg_exe)


def main() -> int:
    asyncio.run(generate_all_async())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
