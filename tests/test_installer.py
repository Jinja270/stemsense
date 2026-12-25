"""Tests for Windows installer bootstrapper, hardware probe, and launcher integration."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from types import ModuleType
from unittest.mock import patch

import pytest

ROOT_DIR = Path(__file__).resolve().parents[1]


def _load_module(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_hardware_probe_installer_check_schema_and_branches(tmp_path: Path) -> None:
    hp = _load_module("hardware_probe_installer_test", ROOT_DIR / "scripts" / "hardware_probe.py")

    required_keys = {
        "os",
        "platform",
        "arch",
        "is_64bit",
        "cpu_logical_cores",
        "cpu_physical_cores",
        "avx2_supported",
        "total_ram_gb",
        "avail_ram_gb",
        "free_disk_gb",
        "target_dir",
        "kokoro_supported",
        "kokoro_tier",
        "reason",
        "checks",
        "benchmark",
    }

    # Optimal hardware branch
    with (
        patch.object(hp, "_get_os_arch", return_value="x64"),
        patch.object(hp, "_get_cpu_counts", return_value=(8, 4)),
        patch.object(hp, "_detect_avx2", return_value=True),
        patch.object(hp, "_get_ram_gb", return_value=(16.0, 8.5)),
        patch.object(hp, "_get_free_disk_gb", return_value=25.0),
    ):
        res = hp.run_installer_check(target_dir=tmp_path, bench_kokoro=False)
        assert required_keys.issubset(res.keys())
        assert res["kokoro_supported"] is True
        assert res["kokoro_tier"] == "optimal"
        assert res["avx2_supported"] is True
        assert "AVX2" in res["reason"]

    # Compatible hardware branch (meets minimums, no AVX2 / lower free RAM)
    with (
        patch.object(hp, "_get_os_arch", return_value="x64"),
        patch.object(hp, "_get_cpu_counts", return_value=(4, 2)),
        patch.object(hp, "_detect_avx2", return_value=False),
        patch.object(hp, "_get_ram_gb", return_value=(6.0, 2.0)),
        patch.object(hp, "_get_free_disk_gb", return_value=5.0),
    ):
        res = hp.run_installer_check(target_dir=tmp_path, bench_kokoro=False)
        assert res["kokoro_supported"] is True
        assert res["kokoro_tier"] == "compatible"
        assert res["avx2_supported"] is False

    # Low RAM branch
    with (
        patch.object(hp, "_get_os_arch", return_value="x64"),
        patch.object(hp, "_get_cpu_counts", return_value=(4, 2)),
        patch.object(hp, "_detect_avx2", return_value=True),
        patch.object(hp, "_get_ram_gb", return_value=(3.5, 1.0)),
        patch.object(hp, "_get_free_disk_gb", return_value=20.0),
    ):
        res = hp.run_installer_check(target_dir=tmp_path, bench_kokoro=False)
        assert res["kokoro_supported"] is False
        assert res["kokoro_tier"] == "fallback_recommended"
        assert "RAM" in res["reason"]

    # Low disk branch
    with (
        patch.object(hp, "_get_os_arch", return_value="x64"),
        patch.object(hp, "_get_cpu_counts", return_value=(8, 4)),
        patch.object(hp, "_detect_avx2", return_value=True),
        patch.object(hp, "_get_ram_gb", return_value=(16.0, 10.0)),
        patch.object(hp, "_get_free_disk_gb", return_value=1.2),
    ):
        res = hp.run_installer_check(target_dir=tmp_path, bench_kokoro=False)
        assert res["kokoro_supported"] is False
        assert res["kokoro_tier"] == "fallback_recommended"
        assert "disk" in res["reason"].lower()

    # CLI --installer-check outputs valid JSON
    proc = subprocess.run(
        [sys.executable, str(ROOT_DIR / "scripts" / "hardware_probe.py"), "--installer-check"],
        capture_output=True,
        text=True,
        check=True,
    )
    cli_data = json.loads(proc.stdout)
    assert required_keys.issubset(cli_data.keys())
    assert cli_data["kokoro_tier"] in {"optimal", "compatible", "fallback_recommended"}


def test_launcher_discovers_bundled_chrome_and_runtime_node(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    launcher = _load_module("launch_stemsense_installer_test", ROOT_DIR / "launch_stemsense.py")
    monkeypatch.setattr(launcher, "ROOT_DIR", tmp_path)

    # Bundled Chrome for Testing binary
    if sys.platform == "win32":
        bundled_chrome = tmp_path / "runtime" / "chrome" / "chrome-win64" / "chrome.exe"
    else:
        bundled_chrome = tmp_path / "runtime" / "chrome" / "chrome"
    bundled_chrome.parent.mkdir(parents=True, exist_ok=True)
    bundled_chrome.write_bytes(b"fake-chrome")

    assert launcher.find_chromium_browser() == str(bundled_chrome)

    # Bundled runtime/node preference when system node/npm is missing
    if sys.platform == "win32":
        bundled_npm = tmp_path / "runtime" / "node" / "npm.cmd"
    else:
        bundled_npm = tmp_path / "runtime" / "node" / "bin" / "npm"
    bundled_npm.parent.mkdir(parents=True, exist_ok=True)
    bundled_npm.write_text("@echo off\n", encoding="utf-8")

    with patch.object(launcher.shutil, "which", return_value=None):
        npm_cmd, env_override = launcher._resolve_node_and_npm()
    assert npm_cmd == str(bundled_npm)
    assert env_override is not None
    assert str(bundled_npm.parent) in env_override["PATH"]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows PowerShell installer check")
def test_powershell_installer_checkonly_dryrun_emits_valid_json() -> None:
    script = ROOT_DIR / "scripts" / "install_windows.ps1"
    proc = subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(script),
            "-CheckOnly",
            "-DryRun",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"stderr: {proc.stderr}\nstdout: {proc.stdout}"
    data = json.loads(proc.stdout)
    assert isinstance(data["kokoro_supported"], bool)
    assert data["kokoro_tier"] in {"optimal", "compatible", "fallback_recommended"}
    assert "reason" in data and isinstance(data["reason"], str)
    assert data["cpu_logical_cores"] >= 1
    assert data["free_disk_gb"] >= 0
