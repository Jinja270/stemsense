"""Generate compact pre-baked EN + HI alert MP3 clips using local Supertonic 3 (F1).

Outputs 62 mono MP3 clips into `web/public/audio/alerts/{en,hi}/{clip_id}.mp3`,
targeting crisp speech with total size strictly under 600 KB.
"""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from api.app.tts.supertonic_engine import (  # noqa: E402
    SUPERTONIC_DEFAULT_STEPS,
    is_supertonic_runtime_ready,
    synthesize_waveform_sync,
    waveform_to_wav_bytes,
)

OUT_ROOT = REPO_ROOT / "web" / "public" / "audio" / "alerts"
MAX_TOTAL_BYTES = 600 * 1024  # strictly < 600 KB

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
    """Locate ffmpeg via imageio-ffmpeg or system PATH."""
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    raise RuntimeError("ffmpeg not found (checked imageio-ffmpeg and PATH).")


def trim_silence(
    wav: np.ndarray,
    sample_rate: int,
    *,
    threshold: float = 0.008,
    pad_lead_ms: float = 20.0,
    pad_tail_ms: float = 45.0,
) -> np.ndarray:
    """Trim leading/trailing dead air while preserving crisp natural attack and decay."""
    arr = np.asarray(wav, dtype=np.float32)
    if arr.size == 0:
        return arr
    active = np.flatnonzero(np.abs(arr) > threshold)
    if active.size == 0:
        return arr
    lead = int(sample_rate * pad_lead_ms / 1000.0)
    tail = int(sample_rate * pad_tail_ms / 1000.0)
    start = max(0, int(active[0]) - lead)
    end = min(arr.size, int(active[-1]) + 1 + tail)
    return arr[start:end]


def encode_mp3(
    ffmpeg_exe: str,
    wav_bytes: bytes,
    out_path: Path,
    *,
    sample_rate: int,
    bitrate: str,
) -> None:
    """Encode PCM WAV bytes to a compact mono MP3 file atomically."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_wav:
        tmp_wav.write(wav_bytes)
        tmp_wav_path = Path(tmp_wav.name)
    tmp_mp3_path = out_path.with_suffix(".tmp.mp3")
    try:
        cmd = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(tmp_wav_path),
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
        os.replace(tmp_mp3_path, out_path)
    finally:
        tmp_wav_path.unlink(missing_ok=True)
        tmp_mp3_path.unlink(missing_ok=True)


def generate_all(
    *,
    sample_rate: int = 24000,
    bitrate: str = "32k",
    steps: int = SUPERTONIC_DEFAULT_STEPS,
    speed: float = 1.05,
) -> tuple[int, int]:
    """Synthesize all 31 EN + 31 HI clips and return (count, total_bytes)."""
    if not is_supertonic_runtime_ready():
        raise RuntimeError(
            "Supertonic 3 runtime or local weights are not ready. "
            "Ensure `supertonic` is installed and weights are cached locally."
        )
    ffmpeg_exe = find_ffmpeg()
    print(f"Using ffmpeg: {ffmpeg_exe}", flush=True)
    print(
        f"Output dir: {OUT_ROOT} (mono {sample_rate}Hz @ {bitrate}, steps={steps}, speed={speed})",
        flush=True,
    )

    total_bytes = 0
    count = 0
    wav_cache: dict[tuple[str, str], bytes] = {}
    for lang in ("en", "hi"):
        for clip_id, phrases in ALERT_CLIPS.items():
            text = phrases[lang]
            wav, sr, _dur_ms, preset = synthesize_waveform_sync(
                text,
                voice="F1",
                lang=lang,
                speed=speed,
                steps=steps,
                silence_duration=0.0,
            )
            trimmed = trim_silence(wav, sr)
            peak = float(np.max(np.abs(trimmed))) if trimmed.size else 0.0
            if peak < 1e-3:
                raise RuntimeError(f"Synthesized silent clip for [{lang}] {clip_id}: {text!r}")
            wav_bytes = waveform_to_wav_bytes(trimmed, sr)
            dur_ms = (trimmed.size / float(sr)) * 1000.0 if sr > 0 else 0.0
            out_path = OUT_ROOT / lang / f"{clip_id}.mp3"
            encode_mp3(ffmpeg_exe, wav_bytes, out_path, sample_rate=sample_rate, bitrate=bitrate)
            size = out_path.stat().st_size
            if size <= 0:
                raise RuntimeError(f"Generated empty MP3: {out_path}")
            wav_cache[(lang, clip_id)] = wav_bytes
            total_bytes += size
            count += 1
            print(
                f"  [{count:2d}/62] [{lang}] {clip_id} ({preset}): {dur_ms:.0f}ms, peak={peak:.2f}, {size}B",
                flush=True,
            )

    print(
        f"Encoded {count} clips at {sample_rate}Hz mono {bitrate}: "
        f"{total_bytes} bytes ({total_bytes / 1024:.2f} KB)",
        flush=True,
    )
    if total_bytes < MAX_TOTAL_BYTES:
        return count, total_bytes

    for sr_out, br in [(22050, "32k"), (24000, "24k"), (22050, "24k")]:
        total_bytes = 0
        count = 0
        for (lang, clip_id), wav_bytes in wav_cache.items():
            out_path = OUT_ROOT / lang / f"{clip_id}.mp3"
            encode_mp3(ffmpeg_exe, wav_bytes, out_path, sample_rate=sr_out, bitrate=br)
            size = out_path.stat().st_size
            if size <= 0:
                raise RuntimeError(f"Generated empty MP3: {out_path}")
            total_bytes += size
            count += 1
        print(
            f"Re-encoded {count} clips at {sr_out}Hz mono {br}: "
            f"{total_bytes} bytes ({total_bytes / 1024:.2f} KB)",
            flush=True,
        )
        if total_bytes < MAX_TOTAL_BYTES:
            return count, total_bytes

    raise RuntimeError(
        f"Total MP3 size {total_bytes} bytes ({total_bytes / 1024:.2f} KB) exceeds 600 KB budget "
        f"across {count} clips."
    )


def main() -> int:
    count, total_bytes = generate_all()
    print(f"DONE: {count} clips, total {total_bytes} bytes ({total_bytes / 1024:.2f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
