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


def test_launcher_resolve_ports_defaults_and_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    launcher = _load_module("launch_stemsense_ports_test", ROOT_DIR / "launch_stemsense.py")
    monkeypatch.delenv("STEMSENSE_API_PORT", raising=False)
    monkeypatch.delenv("STEMSENSE_WEB_PORT", raising=False)

    assert launcher.resolve_ports("both") == (8000, 3000)
    assert launcher.resolve_ports("teacher") == (8000, 3000)
    assert launcher.resolve_ports("student") == (8001, 3001)

    # Explicit api_port / web_port overrides
    assert launcher.resolve_ports("teacher", api_port=9100, web_port=9200) == (9100, 9200)
    assert launcher.resolve_ports("student", api_port=8111) == (8111, 3001)
    assert launcher.resolve_ports("student", web_port=3111) == (8001, 3111)

    # Environment variable overrides
    monkeypatch.setenv("STEMSENSE_API_PORT", "8200")
    monkeypatch.setenv("STEMSENSE_WEB_PORT", "3200")
    assert launcher.resolve_ports("both") == (8200, 3200)
    assert launcher.resolve_ports("teacher") == (8200, 3200)
    assert launcher.resolve_ports("student") == (8200, 3200)

    # Explicit overrides take precedence over env vars
    assert launcher.resolve_ports("student", api_port=9001, web_port=9002) == (9001, 9002)


def test_dual_iss_scripts_have_distinct_ids_dirs_outputs_and_launchers() -> None:
    import re

    scripts = {
        "teacher": (ROOT_DIR / "packaging" / "stemsense_teacher.iss", "Launch_STEMSense_Teacher.bat"),
        "student": (ROOT_DIR / "packaging" / "stemsense_student.iss", "Launch_STEMSense_Student.bat"),
        "both": (ROOT_DIR / "packaging" / "stemsense.iss", "Launch_STEMSense.bat"),
    }

    app_ids: dict[str, str] = {}
    default_dirs: dict[str, str] = {}
    output_names: dict[str, str] = {}

    for edition, (path, expected_bat) in scripts.items():
        assert path.is_file(), f"Missing installer script: {path}"
        text = path.read_text(encoding="utf-8")

        defines = dict(re.findall(r'^#define\s+(\w+)\s+"([^"]*)"', text, flags=re.MULTILINE))
        app_id_match = re.search(r"^AppId=(\{\{[0-9A-Fa-f\-]+\})", text, flags=re.MULTILINE)
        dir_match = re.search(r"^DefaultDirName=(.+)$", text, flags=re.MULTILINE)
        out_match = re.search(r"^OutputBaseFilename=(.+)$", text, flags=re.MULTILINE)

        assert app_id_match, f"Missing or invalid AppId GUID in {path.name}"
        assert dir_match, f"Missing DefaultDirName in {path.name}"
        assert out_match, f"Missing OutputBaseFilename in {path.name}"

        resolved_dir = dir_match.group(1).strip().replace("{#MyAppName}", defines.get("MyAppName", ""))
        app_ids[edition] = app_id_match.group(1).strip().upper()
        default_dirs[edition] = resolved_dir
        output_names[edition] = out_match.group(1).strip()

        assert defines.get("MyAppExeName") == expected_bat, (
            f"{path.name} MyAppExeName={defines.get('MyAppExeName')!r}, expected {expected_bat!r}"
        )
        assert expected_bat in text, f"{path.name} does not reference {expected_bat}"

    assert len(set(app_ids.values())) == 3, f"AppId GUIDs must be distinct: {app_ids}"
    assert len(set(default_dirs.values())) == 3, f"DefaultDirName values must be distinct: {default_dirs}"
    assert len(set(output_names.values())) == 3, f"OutputBaseFilename values must be distinct: {output_names}"


@pytest.mark.skipif(sys.platform != "win32", reason="Windows PowerShell installer check")
@pytest.mark.parametrize("edition", ["teacher", "student"])
def test_powershell_installer_edition_checkonly_dryrun_emits_valid_json(edition: str) -> None:
    script = ROOT_DIR / "scripts" / "install_windows.ps1"
    proc = subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(script),
            "-Edition",
            edition,
            "-CheckOnly",
            "-DryRun",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"edition={edition} stderr: {proc.stderr}\nstdout: {proc.stdout}"
    data = json.loads(proc.stdout)
    expected_keys = {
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
    assert expected_keys.issubset(data.keys()), f"edition={edition} missing keys: {expected_keys - data.keys()}"
    assert isinstance(data["kokoro_supported"], bool)
    assert data["kokoro_tier"] in {"optimal", "compatible", "fallback_recommended"}
    assert "reason" in data and isinstance(data["reason"], str)
    assert data["cpu_logical_cores"] >= 1
    assert data["free_disk_gb"] >= 0


def test_separate_edition_profile_dirs_and_app_user_model_ids() -> None:
    import re

    launcher = _load_module("launch_stemsense_aumid_test", ROOT_DIR / "launch_stemsense.py")
    p_both = launcher._get_app_profile_dir("both")
    p_teacher = launcher._get_app_profile_dir("teacher")
    p_student = launcher._get_app_profile_dir("student")
    assert len({p_both, p_teacher, p_student}) == 3, (
        f"Editions must use distinct browser profile dirs: {p_both}, {p_teacher}, {p_student}"
    )

    a_both = launcher._get_app_user_model_id("both")
    a_teacher = launcher._get_app_user_model_id("teacher")
    a_student = launcher._get_app_user_model_id("student")
    assert len({a_both, a_teacher, a_student}) == 3

    iss_aumids = {}
    for key, filename in (
        ("both", "stemsense.iss"),
        ("teacher", "stemsense_teacher.iss"),
        ("student", "stemsense_student.iss"),
    ):
        text = (ROOT_DIR / "packaging" / filename).read_text(encoding="utf-8")
        m = re.search(r'#define\s+MyAppUserModelId\s+"([^"]+)"', text)
        assert m, f"{filename} missing MyAppUserModelId define"
        iss_aumids[key] = m.group(1)

    assert len(set(iss_aumids.values())) == 3
    assert iss_aumids["teacher"] == a_teacher
    assert iss_aumids["student"] == a_student
    assert iss_aumids["both"] == a_both
