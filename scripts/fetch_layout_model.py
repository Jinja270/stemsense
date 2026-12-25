#!/usr/bin/env python3
"""Resumable downloader and SHA256 verifier for DocLayout-YOLO DocStructBench ONNX (stdlib only).

Downloads `doclayout_yolo_docstructbench_imgsz1024.onnx` (~75.3 MB) into the
gitignored model directory `.cache/models/` expected by `api/app/ingest/layout.py`.
"""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

MODEL_FILENAME = "doclayout_yolo_docstructbench_imgsz1024.onnx"
MODEL_URL = (
    "https://huggingface.co/wybxc/DocLayout-YOLO-DocStructBench-onnx/resolve/main/"
    f"{MODEL_FILENAME}"
)
MODEL_SHA256 = "fece9af02f618b603ff7921ccec6861d13e7e1f9830e091dfb7e8ad9311e5b21"

ROOT_DIR = Path(__file__).resolve().parents[1]
DEFAULT_MODEL_DIR = ROOT_DIR / ".cache" / "models"
DEFAULT_DEST = DEFAULT_MODEL_DIR / MODEL_FILENAME
CHUNK_SIZE = 1024 * 1024
USER_AGENT = "STEMSense-ModelFetcher/1.0"


def compute_sha256(path: Path, chunk_size: int = CHUNK_SIZE) -> str:
    """Compute lowercase hexadecimal SHA256 digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest().lower()


def verify_file(path: Path, expected_sha256: str = MODEL_SHA256) -> bool:
    """Return True iff `path` is a regular file whose SHA256 matches `expected_sha256`."""
    if not path.is_file():
        return False
    return compute_sha256(path) == expected_sha256.strip().lower()


def _resolve_dest(dest: Path) -> Path:
    if dest.exists() and dest.is_dir():
        return dest / MODEL_FILENAME
    if not dest.suffix:
        return dest / MODEL_FILENAME
    return dest


def _download_with_resume(
    url: str,
    part_path: Path,
    *,
    timeout: float,
    quiet: bool,
    max_retries: int = 3,
) -> None:
    part_path.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None

    for attempt in range(1, max_retries + 1):
        existing_bytes = part_path.stat().st_size if part_path.is_file() else 0
        headers = {"User-Agent": USER_AGENT}
        if existing_bytes > 0:
            headers["Range"] = f"bytes={existing_bytes}-"

        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = getattr(resp, "status", 200)
                if status == 206 and existing_bytes > 0:
                    mode = "ab"
                    downloaded = existing_bytes
                    content_range = resp.headers.get("Content-Range", "")
                    total = None
                    if "/" in content_range:
                        total_str = content_range.rsplit("/", 1)[-1].strip()
                        if total_str.isdigit():
                            total = int(total_str)
                else:
                    mode = "wb"
                    downloaded = 0
                    cl = resp.headers.get("Content-Length", "").strip()
                    total = int(cl) if cl.isdigit() else None

                last_pct = -10
                with part_path.open(mode) as out_fh:
                    while True:
                        chunk = resp.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        out_fh.write(chunk)
                        downloaded += len(chunk)
                        if not quiet and total and total > 0:
                            pct = int((downloaded * 100) / total)
                            if pct >= last_pct + 10 or downloaded == total:
                                last_pct = pct
                                print(
                                    f"  {downloaded / (1024 * 1024):.1f} / "
                                    f"{total / (1024 * 1024):.1f} MB ({pct}%)",
                                    flush=True,
                                )
            return
        except urllib.error.HTTPError as exc:
            if exc.code == 416 and existing_bytes > 0:
                # Existing .part file is already at or beyond remote length; caller verifies SHA256.
                return
            last_err = exc
            if attempt < max_retries:
                if not quiet:
                    print(f"HTTP {exc.code} on attempt {attempt}/{max_retries}; retrying...", flush=True)
                time.sleep(min(5.0, float(attempt) * 1.5))
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            if attempt < max_retries:
                if not quiet:
                    print(f"Download error on attempt {attempt}/{max_retries}: {exc}; retrying...", flush=True)
                time.sleep(min(5.0, float(attempt) * 1.5))

    raise RuntimeError(f"Failed to download {url} after {max_retries} attempts: {last_err}") from last_err


def download_layout_model(
    dest: Path = DEFAULT_DEST,
    *,
    url: str = MODEL_URL,
    expected_sha256: str = MODEL_SHA256,
    force: bool = False,
    quiet: bool = False,
    timeout: float = 60.0,
) -> Path:
    """Download and SHA256-verify DocLayout-YOLO ONNX weights atomically via a `.part` file."""
    target = _resolve_dest(dest)
    expected = expected_sha256.strip().lower()

    if not force and target.is_file():
        if verify_file(target, expected):
            if not quiet:
                print(f"[SKIP] DocLayout-YOLO ONNX already verified at {target}")
            return target
        if not quiet:
            print(f"[WARN] Existing file failed SHA256 verification; re-downloading: {target}")

    target.parent.mkdir(parents=True, exist_ok=True)
    part_path = target.with_name(f"{target.name}.part")
    if force and part_path.is_file():
        part_path.unlink(missing_ok=True)

    if not quiet:
        print(f"[INFO] Fetching {MODEL_FILENAME} -> {target}", flush=True)

    _download_with_resume(url, part_path, timeout=timeout, quiet=quiet)

    actual_sha = compute_sha256(part_path)
    if actual_sha != expected:
        # Handle stale/corrupt resumed .part once by restarting cleanly.
        if not force and part_path.is_file():
            part_path.unlink(missing_ok=True)
            if not quiet:
                print("[WARN] Partial file SHA256 mismatch; restarting clean download...", flush=True)
            _download_with_resume(url, part_path, timeout=timeout, quiet=quiet)
            actual_sha = compute_sha256(part_path)

    if actual_sha != expected:
        part_path.unlink(missing_ok=True)
        raise ValueError(
            f"SHA256 mismatch for {MODEL_FILENAME}: expected {expected}, got {actual_sha}"
        )

    os.replace(part_path, target)
    if not quiet:
        size_mb = target.stat().st_size / (1024 * 1024)
        print(f"[OK] Verified {target} ({size_mb:.2f} MB, sha256={actual_sha})")
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Download and SHA256-verify DocLayout-YOLO DocStructBench ONNX weights."
    )
    parser.add_argument(
        "--dest",
        type=Path,
        default=DEFAULT_DEST,
        help=f"Destination file or directory (default: {DEFAULT_DEST})",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify existing model file SHA256 without downloading (exit 0 if ready, 1 if missing/invalid).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-download even if the model already exists with matching SHA256.",
    )
    parser.add_argument(
        "--quiet",
        action="store_true",
        help="Suppress progress and status messages.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=60.0,
        help="HTTP read timeout in seconds (default: 60).",
    )
    args = parser.parse_args(argv)

    target = _resolve_dest(args.dest)
    if args.check:
        ok = verify_file(target, MODEL_SHA256)
        if not args.quiet:
            if ok:
                size_mb = target.stat().st_size / (1024 * 1024)
                print(f"[OK] Model ready: {target} ({size_mb:.2f} MB, sha256={MODEL_SHA256})")
            elif target.is_file():
                print(f"[MISSING] SHA256 mismatch at {target}")
            else:
                print(f"[MISSING] Model not found at {target}")
        return 0 if ok else 1

    try:
        download_layout_model(
            target,
            force=args.force,
            quiet=args.quiet,
            timeout=args.timeout,
        )
    except Exception as exc:  # noqa: BLE001
        if not args.quiet:
            print(f"[ERROR] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
