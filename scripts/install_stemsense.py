#!/usr/bin/env python3
"""Smart cross-platform installer for STEMSense."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import urllib.request

ROOT_DIR = Path(__file__).resolve().parents[1]
VENV_DIR = ROOT_DIR / ".venv"
WEB_DIR = ROOT_DIR / "web"
MODELS_DIR = ROOT_DIR / "models" / "kokoro"
ENV_FILE = ROOT_DIR / ".env"
ENV_EXAMPLE = ROOT_DIR / ".env.example"

KOKORO_ONNX_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx"
)
KOKORO_VOICES_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"
)


def _say(msg: str, spoken: bool) -> None:
    print(msg, flush=True)
    if spoken and sys.platform == "win32":
        safe = msg.replace("'", " ")
        subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                f"Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak('{safe}')",
            ],
            check=False,
        )


def _venv_python() -> Path:
    if sys.platform == "win32":
        return VENV_DIR / "Scripts" / "python.exe"
    return VENV_DIR / "bin" / "python"


def _check_prereqs(spoken: bool) -> None:
    if sys.version_info < (3, 12):
        _say("Python 3.12+ is required. On Windows run: winget install Python.Python.3.12", spoken)
        raise SystemExit(1)
    if shutil.which("node") is None or shutil.which("npm") is None:
        _say("Node.js 18+ is required. On Windows run: winget install OpenJS.NodeJS.LTS", spoken)
        raise SystemExit(1)


def _ensure_venv(spoken: bool) -> Path:
    py = _venv_python()
    if not py.is_file():
        _say("Creating Python virtual environment...", spoken)
        subprocess.run([sys.executable, "-m", "venv", str(VENV_DIR)], check=True)
    _say("Installing STEMSense backend dependencies...", spoken)
    subprocess.run([str(py), "-m", "pip", "install", "-e", str(ROOT_DIR)], check=True)
    return py


def _download_if_missing(url: str, dest: Path, spoken: bool) -> None:
    if dest.is_file() and dest.stat().st_size > 1_000_000:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    _say(f"Downloading {dest.name}...", spoken)
    urllib.request.urlretrieve(url, str(dest))


def _ensure_env(non_interactive: bool, spoken: bool) -> None:
    if not ENV_FILE.is_file() and ENV_EXAMPLE.is_file():
        shutil.copy2(ENV_EXAMPLE, ENV_FILE)
    if non_interactive or not sys.stdin.isatty():
        return
    content = ENV_FILE.read_text(encoding="utf-8") if ENV_FILE.is_file() else ""
    if "GROQ_API_KEY=" in content and "your_groq_api_key_here" not in content:
        return
    key = input("Enter GROQ_API_KEY (or press Enter to configure later in .env): ").strip()
    if key:
        lines = [ln for ln in content.splitlines() if not ln.startswith("GROQ_API_KEY=")]
        lines.insert(0, f"GROQ_API_KEY={key}")
        ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")
        _say("Saved GROQ_API_KEY to .env.", spoken)


def _create_windows_shortcut(spoken: bool) -> None:
    if sys.platform != "win32":
        return
    launcher = ROOT_DIR / "Launch_STEMSense.bat"
    if not launcher.is_file():
        return
    ps = (
        "$ws = New-Object -ComObject WScript.Shell; "
        "$lnk = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\STEMSense.lnk'); "
        f"$lnk.TargetPath = '{launcher}'; "
        f"$lnk.WorkingDirectory = '{ROOT_DIR}'; "
        "$lnk.Description = 'Launch STEMSense Accessible STEM Reader'; "
        "$lnk.Save();"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=False)
    _say("Created Desktop shortcut: STEMSense.lnk", spoken)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install STEMSense")
    parser.add_argument("--non-interactive", action="store_true")
    parser.add_argument("--skip-web-build", action="store_true")
    parser.add_argument("--spoken", action="store_true")
    args = parser.parse_args(argv)

    _say("Starting STEMSense installation.", args.spoken)
    _check_prereqs(args.spoken)
    py = _ensure_venv(args.spoken)
    _ensure_env(args.non_interactive, args.spoken)

    probe_script = ROOT_DIR / "scripts" / "hardware_probe.py"
    raw = subprocess.check_output([str(py), str(probe_script), "--json"], text=True)
    stage1 = json.loads(raw)["stage1"]
    if stage1.get("passed"):
        _say("Hardware check passed. Setting up local Supertonic 3 offline voice.", args.spoken)
        supertonic_ok = False
        try:
            subprocess.run([str(py), "-m", "pip", "install", "supertonic", "onnxruntime", "soundfile"], check=True)
            subprocess.run(
                [str(py), "-c", "from supertonic import TTS; TTS(model='supertonic-3', auto_download=True)"],
                check=True,
            )
            supertonic_ok = True
            subprocess.run([str(py), str(probe_script), "--write-env"], check=True)
            _say("Supertonic 3 offline TTS weights cached.", args.spoken)
        except Exception as exc:
            _say(f"Supertonic 3 setup failed ({exc}); trying Kokoro offline voice fallback.", args.spoken)
        if not supertonic_ok:
            try:
                subprocess.run([str(py), "-m", "pip", "install", "kokoro-onnx", "onnxruntime", "soundfile"], check=True)
                _download_if_missing(KOKORO_ONNX_URL, MODELS_DIR / "kokoro-v1.0.int8.onnx", args.spoken)
                _download_if_missing(KOKORO_VOICES_URL, MODELS_DIR / "voices-v1.0.bin", args.spoken)
                subprocess.run([str(py), str(probe_script), "--benchmark", "--write-env"], check=True)
            except Exception as exc:
                _say(f"Kokoro setup failed ({exc}); selecting Groq cloud TTS fallback.", args.spoken)
                subprocess.run([str(py), str(probe_script), "--write-env"], check=False)
    else:
        _say("Hardware check did not pass Kokoro requirements. Selecting Groq cloud TTS.", args.spoken)
        subprocess.run([str(py), str(probe_script), "--write-env"], check=True)

    if not args.skip_web_build:
        _say("Installing frontend packages and building STEMSense web app...", args.spoken)
        npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
        subprocess.run([npm_cmd, "ci"], cwd=str(WEB_DIR), check=True)
        subprocess.run([npm_cmd, "run", "build"], cwd=str(WEB_DIR), check=True)

    _create_windows_shortcut(args.spoken)
    _say("STEMSense installation complete.", args.spoken)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
