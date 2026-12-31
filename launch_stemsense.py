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

EDITION_PROFILE_DIRS: dict[str, str] = {
    "both": "STEMSense",
    "teacher": "STEMSense Teacher",
    "student": "STEMSense Student",
}

EDITION_APP_USER_MODEL_IDS: dict[str, str] = {
    "both": "STEMSense.App",
    "teacher": "STEMSense.Teacher",
    "student": "STEMSense.Student",
}

EDITION_WINDOW_CLASSES: dict[str, str] = {
    "both": "STEMSense-App",
    "teacher": "STEMSense-Teacher",
    "student": "STEMSense-Student",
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


def _get_log_path(edition: str) -> Path:
    """Return per-edition launcher log path so dual-launched editions do not collide."""
    safe_ed = edition.strip().lower()
    if safe_ed not in DEFAULT_PORTS:
        safe_ed = "both"
    return ROOT_DIR / "data" / f"launcher_{safe_ed}.log"


def _setup_logging(quiet: bool, log_path: Path | None = None) -> object | None:
    """Redirect stdout/stderr to data/launcher_{edition}.log when running under pythonw.exe."""
    target = log_path or LOG_PATH
    if sys.stdout is None or sys.stderr is None or quiet:
        target.parent.mkdir(parents=True, exist_ok=True)
        log_file = open(target, "a", encoding="utf-8", buffering=1)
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


def _shared_dir() -> Path | None:
    env_shared = os.getenv("STEMSENSE_SHARED_DIR", "").strip()
    if env_shared:
        return Path(env_shared)
    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            return Path(local_app) / "Programs" / "STEMSense-Shared"
    return None


def _venv_python(prefer_windowless: bool = False) -> str:
    candidates: list[Path] = []
    shared = _shared_dir()
    if sys.platform == "win32":
        if prefer_windowless:
            candidates.append(ROOT_DIR / ".venv" / "Scripts" / "pythonw.exe")
            if shared:
                candidates.append(shared / ".venv" / "Scripts" / "pythonw.exe")
        candidates.append(ROOT_DIR / ".venv" / "Scripts" / "python.exe")
        if shared:
            candidates.append(shared / ".venv" / "Scripts" / "python.exe")
    else:
        candidates.append(ROOT_DIR / ".venv" / "bin" / "python")
        if shared:
            candidates.append(shared / ".venv" / "bin" / "python")
    for cand in candidates:
        if cand.is_file():
            return str(cand)
    return sys.executable


def _is_port_open(host: str, port: int, timeout_s: float = 0.12) -> bool:
    """Fast non-HTTP TCP connect probe to avoid Windows closed-port HTTP backoff."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(timeout_s)
            return sock.connect_ex((host, port)) == 0
    except OSError:
        return False


def _probe_url_once(url: str, timeout_s: float = 0.5) -> tuple[bool, str]:
    try:
        with urllib.request.urlopen(url, timeout=timeout_s) as resp:
            if 200 <= resp.status < 500:
                return True, resp.read().decode("utf-8", errors="ignore")
    except Exception:
        pass
    return False, ""


def _poll_url(url: str, timeout_s: float = 45.0) -> tuple[bool, str]:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        ok, body = _probe_url_once(url, timeout_s=min(2.0, timeout_s))
        if ok:
            return True, body
        if timeout_s <= 2.0:
            break
        time.sleep(0.5)
    return False, ""


def _poll_services_concurrently(
    api_url: str,
    api_port: int,
    api_ready: bool,
    api_body: str,
    frontend_url: str,
    web_port: int,
    web_ready: bool,
    timeout_s: float = 45.0,
    interval_s: float = 0.08,
    request_timeout_s: float = 0.5,
) -> tuple[bool, str, bool]:
    """Interleave fast TCP + HTTP probes for API and Web without closed-port backoff."""
    api_ok = api_ready
    health_body = api_body
    web_ok = web_ready
    deadline = time.monotonic() + timeout_s
    while not (api_ok and web_ok) and time.monotonic() < deadline:
        if not api_ok and _is_port_open("127.0.0.1", api_port, timeout_s=0.12):
            ok, body = _probe_url_once(api_url, timeout_s=request_timeout_s)
            if ok:
                api_ok = True
                health_body = body
        if not web_ok and _is_port_open("127.0.0.1", web_port, timeout_s=0.12):
            ok, _ = _probe_url_once(frontend_url, timeout_s=request_timeout_s)
            if ok:
                web_ok = True
        if api_ok and web_ok:
            break
        time.sleep(interval_s)
    return api_ok, health_body, web_ok


def _resolve_node_exe(node_env: dict[str, str] | None = None) -> str | None:
    """Resolve node executable preferring system node, then runtime/node/, then STEMSense-Shared."""
    search_path = node_env.get("PATH") if node_env else None
    found = shutil.which("node", path=search_path) or shutil.which("node")
    if found:
        return found
    node_dirs = [ROOT_DIR / "runtime" / "node"]
    shared = _shared_dir()
    if shared:
        node_dirs.append(shared / "node")
    for runtime_node_dir in node_dirs:
        candidates = (
            [runtime_node_dir / "node.exe", runtime_node_dir / "bin" / "node"]
            if os.name == "nt"
            else [runtime_node_dir / "bin" / "node", runtime_node_dir / "node"]
        )
        for cand in candidates:
            if cand.is_file():
                return str(cand)
    return None


def _resolve_web_start_cmd(
    npm_cmd: str,
    node_env: dict[str, str] | None,
    bind_host: str,
    web_port: int,
) -> list[str]:
    """Launch Next.js via standalone server.js when bundled, else next start via node.exe."""
    node_exe = _resolve_node_exe(node_env)
    standalone_server = WEB_DIR / ".next" / "standalone" / "server.js"
    if standalone_server.is_file() and node_exe:
        return [node_exe, str(standalone_server)]
    next_bin = WEB_DIR / "node_modules" / "next" / "dist" / "bin" / "next"
    if next_bin.is_file() and node_exe:
        return [node_exe, str(next_bin), "start", "-H", bind_host, "-p", str(web_port)]
    return [npm_cmd, "run", "start", "--", "-H", bind_host, "-p", str(web_port)]


def _resolve_node_and_npm() -> tuple[str, dict[str, str] | None]:
    """Return (npm_cmd, env_override) preferring system Node, else runtime/node/, else STEMSense-Shared."""
    npm_name = "npm.cmd" if os.name == "nt" else "npm"
    if shutil.which("node") and shutil.which(npm_name):
        return npm_name, None

    node_dirs = [ROOT_DIR / "runtime" / "node"]
    shared = _shared_dir()
    if shared:
        node_dirs.append(shared / "node")
    for runtime_node_dir in node_dirs:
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


def _get_app_profile_dir(edition: str = "both") -> Path:
    key = edition.strip().lower()
    folder_name = EDITION_PROFILE_DIRS.get(key, "STEMSense")
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / folder_name / "AppProfile"
    slug = folder_name.lower().replace(" ", "_")
    return Path.home() / f".{slug}" / "app_profile"


def _get_app_user_model_id(edition: str = "both") -> str:
    return EDITION_APP_USER_MODEL_IDS.get(edition.strip().lower(), "STEMSense.App")


def _set_process_aumid(edition: str = "both") -> None:
    if sys.platform != "win32":
        return
    try:
        aumid = _get_app_user_model_id(edition)
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(aumid)
    except Exception:
        pass


def _assign_windows_app_id(profile_dir: Path, aumid: str) -> None:
    """Assign distinct AppUserModelID to Chromium top-level windows owning profile_dir.

    Windows 11 groups taskbar buttons by executable/AUMID; setting PKEY_AppUserModel_ID
    per edition ensures Teacher and Student sit as separate taskbar icons.
    """
    if sys.platform != "win32":
        return
    needle = str(profile_dir).replace("'", "''")
    aumid_ps = aumid.replace("'", "''")
    ps_script = f"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinAumid {{
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct PROPERTYKEY {{ public Guid fmtid; public uint pid; }}
    [StructLayout(LayoutKind.Sequential)]
    public struct PROPVARIANT {{
        public ushort vt;
        public ushort wReserved1;
        public ushort wReserved2;
        public ushort wReserved3;
        public IntPtr pwszVal;
        public IntPtr p2;
    }}
    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPropertyStore {{
        [PreserveSig] int GetCount(out uint cProps);
        [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        [PreserveSig] int Commit();
    }}
    [DllImport("shell32.dll")]
    public static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, out IPropertyStore store);
    public static int SetWindowAumid(IntPtr hwnd, string appId) {{
        Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
        IPropertyStore store;
        int hr = SHGetPropertyStoreForWindow(hwnd, ref iid, out store);
        if (hr != 0 || store == null) return hr;
        PROPERTYKEY key = new PROPERTYKEY {{ fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 }};
        PROPVARIANT pv = new PROPVARIANT {{ vt = 31, pwszVal = Marshal.StringToCoTaskMemUni(appId) }};
        try {{
            hr = store.SetValue(ref key, ref pv);
            if (hr == 0) hr = store.Commit();
        }} finally {{
            if (pv.pwszVal != IntPtr.Zero) Marshal.FreeCoTaskMem(pv.pwszVal);
            Marshal.ReleaseComObject(store);
        }}
        return hr;
    }}
}}
"@
$deadline = (Get-Date).AddSeconds(20)
$applied = 0
while ((Get-Date) -lt $deadline) {{
    $procs = Get-CimInstance Win32_Process | Where-Object {{
        $_.CommandLine -and $_.CommandLine.IndexOf('{needle}', [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    }}
    foreach ($p in $procs) {{
        $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
        if ($gp -and $gp.MainWindowHandle -ne [IntPtr]::Zero) {{
            $null = [WinAumid]::SetWindowAumid($gp.MainWindowHandle, '{aumid_ps}')
            $applied++
        }}
    }}
    if ($applied -gt 0) {{ break }}
    Start-Sleep -Milliseconds 350
}}
"""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        subprocess.Popen(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )
    except Exception:
        pass


def _open_app_window(url: str, edition: str = "both") -> tuple[subprocess.Popen[bytes] | None, Path | None]:
    _set_process_aumid(edition)
    browser_exe = find_chromium_browser(prefer_system=True)
    if browser_exe:
        key = edition.strip().lower()
        profile_dir = _get_app_profile_dir(key)
        profile_dir.mkdir(parents=True, exist_ok=True)
        win_class = EDITION_WINDOW_CLASSES.get(key, "STEMSense-App")
        cmd = [
            browser_exe,
            f"--app={url}",
            f"--user-data-dir={profile_dir}",
            f"--class={win_class}",
            "--window-size=1360,860",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-mode",
            "--autoplay-policy=no-user-gesture-required",
        ]
        proc = subprocess.Popen(cmd)
        _assign_windows_app_id(profile_dir, _get_app_user_model_id(key))
        return proc, profile_dir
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
    log_path = _get_log_path(edition)
    log_file = _setup_logging(headless, log_path=log_path)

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
    web_env["HOSTNAME"] = bind_host
    web_env["PORT"] = str(web_port)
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
        api_ready, health_body = (
            _probe_url_once(api_url, timeout_s=1.5)
            if _is_port_open("127.0.0.1", api_port, timeout_s=0.12)
            else (False, "")
        )
        web_ready, _ = (
            _probe_url_once(frontend_url, timeout_s=1.5)
            if _is_port_open("127.0.0.1", web_port, timeout_s=0.12)
            else (False, "")
        )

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
            web_start_cmd = _resolve_web_start_cmd(npm_cmd, node_env, bind_host, web_port)
            web_proc = subprocess.Popen(
                web_start_cmd,
                cwd=str(WEB_DIR),
                **web_popen_kwargs,  # type: ignore[arg-type]
            )

        try:
            api_ok, health_body, web_ok = _poll_services_concurrently(
                api_url=api_url,
                api_port=api_port,
                api_ready=api_ready,
                api_body=health_body,
                frontend_url=frontend_url,
                web_port=web_port,
                web_ready=web_ready,
                timeout_s=45.0,
                interval_s=0.08,
                request_timeout_s=0.5,
            )
            if not (api_ok and web_ok):
                msg = (
                    "STEMSense failed to start in time.\n\n"
                    f"API ({api_url}): {'OK' if api_ok else 'FAILED'}\n"
                    f"Web ({frontend_url}): {'OK' if web_ok else 'FAILED'}\n\n"
                    f"See {log_path} for details."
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
            app_proc, profile_dir = _open_app_window(frontend_url, edition=edition)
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
        msg = f"STEMSense encountered a fatal error:\n\n{exc}\n\nSee {log_path} for details."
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
