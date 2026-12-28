#!/usr/bin/env python3
"""Desktop launcher for STEMSense (FastAPI :8000 + Next.js :3000)."""

from __future__ import annotations

import argparse
import ctypes
import ipaddress
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser

ROOT_DIR = Path(__file__).resolve().parent
WEB_DIR = ROOT_DIR / "web"
LOG_PATH = ROOT_DIR / "data" / "launcher.log"
API_URL = "http://127.0.0.1:8000/health"
FRONTEND_URL = "http://127.0.0.1:3000"

DEFAULT_PORTS: dict[str, tuple[int, int]] = {
    "both": (8000, 3000),
    "teacher": (8000, 3000),
    "student": (8001, 3001),
}


def _parse_port(value: int | str | None, name: str) -> int | None:
    if value is None or value == "":
        return None
    port = int(value)
    if not (1 <= port <= 65535):
        raise ValueError(f"{name} must be between 1 and 65535, got {port}")
    return port


def resolve_ports(
    edition: str,
    api_port: int | None = None,
    web_port: int | None = None,
) -> tuple[int, int]:
    """Resolve (api_port, web_port) using CLI args, env vars, then edition defaults."""
    default_api, default_web = DEFAULT_PORTS.get(edition.strip().lower(), (8000, 3000))
    resolved_api = _parse_port(api_port, "api_port")
    if resolved_api is None:
        env_api = os.getenv("STEMSENSE_API_PORT", "").strip()
        resolved_api = _parse_port(env_api, "STEMSENSE_API_PORT") if env_api else default_api
    resolved_web = _parse_port(web_port, "web_port")
    if resolved_web is None:
        env_web = os.getenv("STEMSENSE_WEB_PORT", "").strip()
        resolved_web = _parse_port(env_web, "STEMSENSE_WEB_PORT") if env_web else default_web
    return resolved_api, resolved_web


def _is_lan_enabled(cli_flag: bool) -> bool:
    env_flag = os.getenv("STEMSENSE_LAN_HOST", "").strip().lower() in {"1", "true", "yes", "on"}
    return bool(cli_flag or env_flag)


def _detect_local_lan_ip() -> str:
    """Safely detect local LAN IPv4 address for display, falling back to 127.0.0.1."""
    candidates: list[str] = []
    for target in ("10.255.255.255", "192.0.2.1"):
        sock: socket.socket | None = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.settimeout(0.2)
            sock.connect((target, 1))
            ip = sock.getsockname()[0]
            addr = ipaddress.IPv4Address(ip)
            if not (addr.is_loopback or addr.is_unspecified or addr.is_multicast):
                candidates.append(ip)
        except (OSError, ValueError):
            pass
        finally:
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if isinstance(ip, str):
                addr = ipaddress.IPv4Address(ip)
                if not (addr.is_loopback or addr.is_unspecified or addr.is_multicast) and ip not in candidates:
                    candidates.append(ip)
    except (OSError, ValueError):
        pass
    for ip in candidates:
        addr = ipaddress.IPv4Address(ip)
        if addr.is_private and not addr.is_link_local:
            return ip
    return candidates[0] if candidates else "127.0.0.1"


def _setup_logging(quiet: bool) -> object | None:
    """Redirect stdout/stderr to data/launcher.log when running under pythonw.exe."""
    if sys.stdout is None or sys.stderr is None or quiet:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        log_file = open(LOG_PATH, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_file
        if sys.stderr is None:
            sys.stderr = log_file
        return log_file
    return None


def _show_error_dialog(title: str, message: str) -> None:
    """Show a native Windows error dialog when running headless under pythonw.exe."""
    if sys.platform == "win32":
        try:
            MB_OK = 0x0
            MB_ICONERROR = 0x10
            ctypes.windll.user32.MessageBoxW(None, message, title, MB_OK | MB_ICONERROR)
        except Exception:
            pass


def _venv_python(prefer_windowless: bool = False) -> str:
    if sys.platform == "win32":
        if prefer_windowless:
            cand_w = ROOT_DIR / ".venv" / "Scripts" / "pythonw.exe"
            if cand_w.is_file():
                return str(cand_w)
        cand = ROOT_DIR / ".venv" / "Scripts" / "python.exe"
    else:
        cand = ROOT_DIR / ".venv" / "bin" / "python"
    return str(cand) if cand.is_file() else sys.executable


def _poll_url(url: str, timeout_s: float = 45.0) -> tuple[bool, str]:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if 200 <= resp.status < 500:
                    return True, resp.read().decode("utf-8", errors="ignore")
        except Exception:
            if timeout_s <= 2.0:
                break
            time.sleep(0.5)
    return False, ""


def _resolve_node_and_npm() -> tuple[str, dict[str, str] | None]:
    """Return (npm_cmd, env_override) preferring system Node, else runtime/node/."""
    npm_name = "npm.cmd" if os.name == "nt" else "npm"
    if shutil.which("node") and shutil.which(npm_name):
        return npm_name, None

    runtime_node_dir = ROOT_DIR / "runtime" / "node"
    candidates = (
        [runtime_node_dir / "npm.cmd", runtime_node_dir / "bin" / "npm"]
        if os.name == "nt"
        else [runtime_node_dir / "bin" / "npm", runtime_node_dir / "npm"]
    )
    for cand in candidates:
        if cand.is_file():
            env = os.environ.copy()
            env["PATH"] = str(cand.parent) + os.pathsep + env.get("PATH", "")
            return str(cand), env

    return npm_name, None


def find_chromium_browser(prefer_system: bool = False) -> str | None:
    """Discover a Chromium-based browser executable for standalone --app mode."""
    def _find_bundled() -> str | None:
        bundled_candidates = (
            [
                ROOT_DIR / "runtime" / "chrome" / "chrome-win64" / "chrome.exe",
                ROOT_DIR / "runtime" / "chrome" / "chrome.exe",
            ]
            if sys.platform == "win32"
            else [
                ROOT_DIR / "runtime" / "chrome" / "chrome",
            ]
        )
        for bundled in bundled_candidates:
            if bundled.is_file():
                return str(bundled)
        return None

    # Keep bundled Chrome for Testing first by default (back-compat for installer checks),
    # while allowing _open_app_window() to prefer system Edge/Chrome/Brave to avoid the
    # Chrome for Testing infobar banner on standard desktop launches.
    if not prefer_system:
        bundled = _find_bundled()
        if bundled:
            return bundled

    if sys.platform == "win32":
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pfx86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        local_app = os.environ.get("LocalAppData", "")

        explicit_candidates = [
            # 1. Microsoft Edge
            os.path.join(pfx86, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(local_app, "Microsoft", "Edge", "Application", "msedge.exe") if local_app else "",
            # 2. Google Chrome
            os.path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(pfx86, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(local_app, "Google", "Chrome", "Application", "chrome.exe") if local_app else "",
            # 3. Brave
            os.path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            os.path.join(local_app, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") if local_app else "",
        ]
        for path in explicit_candidates:
            if path and Path(path).is_file():
                return path
        for exe in ("msedge.exe", "chrome.exe", "brave.exe"):
            found = shutil.which(exe)
            if found:
                return found
    elif sys.platform == "darwin":
        mac_candidates = [
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
        for path in mac_candidates:
            if Path(path).is_file():
                return path
        for exe in ("microsoft-edge", "google-chrome", "chromium", "brave-browser"):
            found = shutil.which(exe)
            if found:
                return found
    else:
        for exe in ("microsoft-edge", "google-chrome", "chromium", "chromium-browser", "brave-browser"):
            found = shutil.which(exe)
            if found:
                return found

    if prefer_system:
        return _find_bundled()
    return None


def _get_app_profile_dir() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "STEMSense" / "AppProfile"
    return Path.home() / ".stemsense" / "app_profile"


def _open_app_window(url: str) -> tuple[subprocess.Popen[bytes] | None, Path | None]:
    browser_exe = find_chromium_browser(prefer_system=True)
    if browser_exe:
        profile_dir = _get_app_profile_dir()
        profile_dir.mkdir(parents=True, exist_ok=True)
        cmd = [
            browser_exe,
            f"--app={url}",
            f"--user-data-dir={profile_dir}",
            "--window-size=1360,860",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-mode",
        ]
        return subprocess.Popen(cmd), profile_dir
    webbrowser.open(url)
    return None, None


def _has_windows_profile_process(profile_dir: Path) -> bool:
    """Return True if any Win32_Process command line references profile_dir."""
    if sys.platform != "win32":
        return False
    needle = str(profile_dir).replace("'", "''")
    ps_cmd = (
        "$p = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | "
        f"Where-Object {{ $_.CommandLine -and $_.CommandLine.IndexOf('{needle}', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 }}; "
        "if ($p) { '1' } else { '0' }"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=10,
            creationflags=creationflags,
            check=False,
        )
        return res.stdout.strip().endswith("1")
    except Exception:
        return False


def _wait_for_app_window(app_proc: subprocess.Popen[bytes], profile_dir: Path | None) -> None:
    """Wait for the standalone Chromium window to close, handling launcher-shim handoff."""
    t_start = time.monotonic()
    app_proc.wait()
    elapsed = time.monotonic() - t_start
    if sys.platform == "win32" and profile_dir is not None and elapsed < 3.0:
        # Handle Chromium launcher-shim handoff: wait while a child process owns profile_dir.
        time.sleep(0.5)
        while _has_windows_profile_process(profile_dir):
            time.sleep(1.0)


def _chime() -> None:
    if sys.platform == "win32":
        try:
            import winsound

            winsound.MessageBeep(winsound.MB_OK)
            return
        except Exception:
            pass
    try:
        print("\a", end="", flush=True)
    except Exception:
        pass


def _terminate_tree(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=False,
        )
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
    else:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            proc.wait(timeout=5)
        except Exception:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except Exception:
                proc.kill()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Launch STEMSense standalone desktop app")
    parser.add_argument(
        "--print-browser",
        action="store_true",
        help="Print detected Chromium browser executable path and exit",
    )
    parser.add_argument(
        "--no-console-wait",
        action="store_true",
        help="Quiet windowless mode suitable for pythonw.exe",
    )
    parser.add_argument(
        "--console",
        action="store_true",
        help="Keep console output visible for debugging",
    )
    parser.add_argument(
        "--lan",
        action="store_true",
        help=(
            "Bind backend and frontend to 0.0.0.0 for trusted classroom Wi-Fi / LAN sync "
            "(also enabled by STEMSENSE_LAN_HOST=1). Default stays 127.0.0.1."
        ),
    )
    parser.add_argument(
        "--edition",
        choices=["teacher", "student", "both"],
        default=os.getenv("STEMSENSE_EDITION", "both").strip().lower()
        if os.getenv("STEMSENSE_EDITION", "").strip().lower() in {"teacher", "student", "both"}
        else "both",
        help="Runtime edition mode: teacher, student, or both (default: both).",
    )
    parser.add_argument(
        "--api-port",
        type=int,
        default=None,
        help="Backend FastAPI port (overrides STEMSENSE_API_PORT; defaults: 8000 for teacher/both, 8001 for student).",
    )
    parser.add_argument(
        "--web-port",
        type=int,
        default=None,
        help="Frontend Next.js port (overrides STEMSENSE_WEB_PORT; defaults: 3000 for teacher/both, 3001 for student).",
    )
    args = parser.parse_args(argv)

    edition: str = args.edition
    api_port, web_port = resolve_ports(edition, api_port=args.api_port, web_port=args.web_port)
    backend_url = f"http://127.0.0.1:{api_port}"
    api_url = f"{backend_url}/health"
    frontend_url = f"http://127.0.0.1:{web_port}"
    lan_enabled = _is_lan_enabled(args.lan)
    bind_host = "0.0.0.0" if lan_enabled else "127.0.0.1"
    lan_ip = _detect_local_lan_ip() if lan_enabled else "127.0.0.1"

    if args.print_browser:
        browser = find_chromium_browser()
        print(browser or "NONE")
        return 0 if browser else 1

    headless = args.no_console_wait or (
        (sys.stdout is None or sys.stderr is None) and not args.console
    )
    log_file = _setup_logging(headless)

    py = _venv_python(prefer_windowless=False)
    npm_cmd, node_env = _resolve_node_and_npm()

    popen_kwargs: dict[str, object] = {}
    if sys.platform == "win32":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    else:
        popen_kwargs["start_new_session"] = True
    if log_file is not None:
        popen_kwargs["stdout"] = log_file
        popen_kwargs["stderr"] = log_file

    api_env = dict(os.environ)
    api_env["STEMSENSE_EDITION"] = edition
    if edition == "teacher" and not api_env.get("STEMSENSE_DB_PATH", "").strip():
        api_env["STEMSENSE_DB_PATH"] = str(ROOT_DIR / "data" / "stemsense_teacher.db")
    elif edition == "student" and not api_env.get("STEMSENSE_DB_PATH", "").strip():
        api_env["STEMSENSE_DB_PATH"] = str(ROOT_DIR / "data" / "stemsense_student.db")
    if lan_enabled:
        api_env["STEMSENSE_LAN_HOST"] = "1"
    popen_kwargs["env"] = api_env

    web_popen_kwargs = dict(popen_kwargs)
    web_env = dict(node_env) if node_env is not None else dict(os.environ)
    web_env["NEXT_PUBLIC_STEMSENSE_EDITION"] = edition
    web_env["BACKEND_URL"] = backend_url
    if lan_enabled:
        web_env["STEMSENSE_LAN_HOST"] = "1"
    web_popen_kwargs["env"] = web_env

    if lan_enabled:
        print(
            f"WARNING: LAN hosting enabled (binding 0.0.0.0:{api_port} and 0.0.0.0:{web_port}).\n"
            f"Classroom devices on this network can open http://{lan_ip}:{web_port} "
            "(sync requires a 4-digit room code).\n"
            "Only use --lan on a trusted local Wi-Fi or hotspot.",
            flush=True,
        )

    api_proc: subprocess.Popen[bytes] | None = None
    web_proc: subprocess.Popen[bytes] | None = None

    try:
        api_ready, health_body = _poll_url(api_url, 1.5)
        web_ready, _ = _poll_url(frontend_url, 1.5)

        if not web_ready and not (WEB_DIR / ".next").is_dir():
            print("Building STEMSense web frontend (first launch)...", flush=True)
            build_kwargs: dict[str, object] = {"cwd": str(WEB_DIR), "check": True}
            if sys.platform == "win32":
                build_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            if log_file is not None:
                build_kwargs["stdout"] = log_file
                build_kwargs["stderr"] = log_file
            build_env = dict(node_env) if node_env is not None else dict(os.environ)
            build_env["NEXT_PUBLIC_STEMSENSE_EDITION"] = edition
            build_env["BACKEND_URL"] = backend_url
            build_kwargs["env"] = build_env
            subprocess.run([npm_cmd, "run", "build"], **build_kwargs)  # type: ignore[arg-type]

        if not api_ready:
            api_proc = subprocess.Popen(
                [py, "-m", "uvicorn", "api.app.main:app", "--host", bind_host, "--port", str(api_port)],
                cwd=str(ROOT_DIR),
                **popen_kwargs,  # type: ignore[arg-type]
            )
        if not web_ready:
            web_proc = subprocess.Popen(
                [npm_cmd, "run", "start", "--", "-H", bind_host, "-p", str(web_port)],
                cwd=str(WEB_DIR),
                **web_popen_kwargs,  # type: ignore[arg-type]
            )

        try:
            api_ok, health_body = (True, health_body) if api_ready else _poll_url(api_url, 45.0)
            web_ok, _ = (True, "") if web_ready else _poll_url(frontend_url, 45.0)
            if not (api_ok and web_ok):
                msg = (
                    "STEMSense failed to start in time.\n\n"
                    f"API ({api_url}): {'OK' if api_ok else 'FAILED'}\n"
                    f"Web ({frontend_url}): {'OK' if web_ok else 'FAILED'}\n\n"
                    f"See {LOG_PATH} for details."
                )
                print(msg, flush=True)
                if headless:
                    _show_error_dialog("STEMSense Launch Error", msg)
                return 1

            engine_label = "Groq Cloud + Edge Fallback"
            try:
                info = json.loads(health_body)
                if info.get("tts_effective_provider") == "supertonic":
                    engine_label = "Supertonic 3 Offline"
                elif info.get("tts_effective_provider") == "kokoro":
                    engine_label = "Kokoro Offline"
                elif info.get("tts_effective_provider") == "edge":
                    engine_label = "Edge Neural TTS"
            except Exception:
                pass

            print(f"STEMSense ready at {frontend_url} | Active TTS: {engine_label}", flush=True)
            _chime()
            app_proc, profile_dir = _open_app_window(frontend_url)
            if app_proc is not None:
                _wait_for_app_window(app_proc, profile_dir)
            else:
                print(
                    "No Chromium browser found; opened default browser. Press Ctrl+C to stop STEMSense.",
                    flush=True,
                )
                while (api_proc is None or api_proc.poll() is None) and (
                    web_proc is None or web_proc.poll() is None
                ):
                    time.sleep(1.0)
        except KeyboardInterrupt:
            print("\nShutting down STEMSense...", flush=True)
        finally:
            if web_proc is not None:
                _terminate_tree(web_proc)
            if api_proc is not None:
                _terminate_tree(api_proc)
    except Exception as exc:
        msg = f"STEMSense encountered a fatal error:\n\n{exc}\n\nSee {LOG_PATH} for details."
        print(msg, flush=True)
        if headless:
            _show_error_dialog("STEMSense Launch Error", msg)
        return 1
    finally:
        if log_file is not None:
            try:
                log_file.flush()
                log_file.close()
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
