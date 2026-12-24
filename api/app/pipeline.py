"""Orchestration pipeline wiring ingest -> extractor -> math_gate -> session cleanup."""

from __future__ import annotations

import asyncio
import base64
import inspect
import json
import logging
import os
import re
import shutil
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pymupdf

from api.app.config import Settings, get_settings
from api.app.schemas import (
    DocumentAnalysisResponse,
    PageBlock,
    PageResult,
    RegionCrop,
)

logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp"}
_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_SAFE_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_PAGE_LOCKS: dict[tuple[str, int], asyncio.Lock] = {}
_PREFETCH_TASKS: dict[tuple[str, int], asyncio.Task[Any]] = {}


def _get_page_lock(session_id: str, page_number: int) -> asyncio.Lock:
    key = (session_id, page_number)
    lock = _PAGE_LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _PAGE_LOCKS[key] = lock
    return lock


class UnsupportedMediaTypeError(ValueError):
    """Raised when an uploaded file has an unsupported extension or empty payload."""


class SessionResourceNotFoundError(FileNotFoundError):
    """Raised when a session or cropped PNG file cannot be found."""


async def _maybe_await(result: Any) -> Any:
    if inspect.isawaitable(result):
        return await result
    return result


def validate_upload(filename: str, file_bytes: bytes) -> str:
    """Validate uploaded filename and non-empty payload, returning normalized extension."""
    if not filename:
        raise UnsupportedMediaTypeError("Uploaded file must have a filename.")
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        allowed = ", ".join(sorted(SUPPORTED_EXTENSIONS))
        raise UnsupportedMediaTypeError(
            f"Unsupported file type '{ext or 'unknown'}'. Allowed types: {allowed}."
        )
    if not file_bytes:
        raise UnsupportedMediaTypeError("Uploaded file is empty.")
    return ext


def cleanup_expired_sessions(temp_dir: Path, ttl_seconds: int) -> int:
    """Remove session directories older than ttl_seconds. Returns count removed."""
    if not temp_dir.exists():
        return 0
    resolved = temp_dir.resolve()
    if resolved == Path.cwd().resolve() or len(resolved.parts) <= 2:
        logger.warning("Refusing session cleanup on unsafe temp_dir: %s", resolved)
        return 0
    if (resolved / "pyproject.toml").exists() or (resolved / ".git").exists():
        logger.warning("Refusing session cleanup on project root: %s", resolved)
        return 0
    cutoff = time.time() - ttl_seconds
    removed = 0
    for entry in temp_dir.iterdir():
        if not entry.is_dir():
            continue
        try:
            if entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry, ignore_errors=True)
                removed += 1
        except OSError as exc:
            logger.debug("Skipping cleanup for %s: %s", entry, exc)
    return removed


def resolve_session_dir(
    session_id: str,
    settings_obj: Settings | None = None,
) -> Path:
    """Strictly validate session_id and resolve it directly inside TEMP_DIR."""
    cfg = settings_obj or get_settings()
    if not isinstance(session_id, str) or not _SAFE_SESSION_ID_RE.match(session_id):
        raise ValueError("Invalid session_id format.")
    base_dir = cfg.TEMP_DIR.resolve()
    session_dir = (base_dir / session_id).resolve()
    if session_dir.parent != base_dir:
        raise ValueError("Invalid session_id format.")
    return session_dir


def delete_session(session_id: str, settings_obj: Settings | None = None) -> bool:
    """Delete an ephemeral session directory by session_id."""
    session_dir = resolve_session_dir(session_id, settings_obj=settings_obj)
    if not session_dir.exists():
        return False
    shutil.rmtree(session_dir, ignore_errors=True)
    return True


def resolve_crop_path(
    session_id: str,
    filename: str,
    settings_obj: Settings | None = None,
) -> Path:
    """Safely resolve a cropped PNG path within TEMP_DIR/{session_id}/{filename}."""
    try:
        base_dir = resolve_session_dir(session_id, settings_obj=settings_obj)
    except ValueError as exc:
        raise SessionResourceNotFoundError("Invalid session identifier.") from exc
    if not _SAFE_SEGMENT_RE.match(filename) or ".." in filename:
        raise SessionResourceNotFoundError("Invalid crop filename.")
    if Path(filename).suffix.lower() != ".png":
        raise SessionResourceNotFoundError("Only PNG crop files can be retrieved.")

    target = (base_dir / filename).resolve()
    if not target.is_relative_to(base_dir) or not target.is_file():
        raise SessionResourceNotFoundError(
            f"Crop '{filename}' not found for session '{session_id}'."
        )
    return target


def _populate_crop_metadata(
    session_id: str,
    crops: list[RegionCrop],
    blocks: list[PageBlock],
    include_base64: bool,
) -> None:
    """Attach crop_url and optional base64 PNG data to crops and matching block source_crops."""
    crop_by_id: dict[str, RegionCrop] = {}
    for crop in crops:
        crop_filename = Path(crop.image_path).name
        crop.crop_url = f"/api/v1/crops/{session_id}/{crop_filename}"
        if include_base64:
            crop_file = Path(crop.image_path)
            if crop_file.is_file():
                crop.image_base64 = base64.b64encode(crop_file.read_bytes()).decode("ascii")
        crop_by_id[crop.region_id] = crop

    for block in blocks:
        if block.source_crop is not None:
            matched = crop_by_id.get(block.source_crop.region_id)
            if matched is not None:
                block.source_crop = matched
            else:
                crop_filename = Path(block.source_crop.image_path).name
                block.source_crop.crop_url = f"/api/v1/crops/{session_id}/{crop_filename}"
                if include_base64 and not block.source_crop.image_base64:
                    crop_file = Path(block.source_crop.image_path)
                    if crop_file.is_file():
                        block.source_crop.image_base64 = base64.b64encode(
                            crop_file.read_bytes()
                        ).decode("ascii")


def _default_ingest_fn() -> Callable[..., Any]:
    from api.app.ingest.pipeline import ingest_document

    return ingest_document


def _default_extract_fn() -> Callable[..., Any]:
    from api.app.extract.parser import extract_page_blocks

    return extract_page_blocks


def _default_groq_client(cfg: Settings) -> Any:
    from api.app.extract.groq_client import GroqClient

    return GroqClient(
        api_key=cfg.GROQ_API_KEY,
        vision_model=cfg.GROQ_VISION_MODEL,
        repair_model=cfg.GROQ_REPAIR_MODEL,
    )


def _default_verify_fn() -> Callable[[list[PageBlock]], list[PageBlock]]:
    from api.app.verify import gate

    if hasattr(gate, "verify_page_blocks"):
        return gate.verify_page_blocks
    if hasattr(gate, "verify_blocks"):
        return gate.verify_blocks
    if hasattr(gate, "verify_block"):
        def _verify_all(blocks: list[PageBlock]) -> list[PageBlock]:
            verified: list[PageBlock] = []
            for blk in blocks:
                res = gate.verify_block(blk)
                if isinstance(res, PageBlock):
                    verified.append(res)
                else:
                    blk.verification = res
                    verified.append(blk)
            return verified

        return _verify_all
    raise ImportError("api.app.verify.gate must expose verify_page_blocks, verify_blocks, or verify_block")


async def analyze_document(
    file_bytes: bytes,
    filename: str,
    *,
    include_base64: bool = False,
    page_number: int | None = None,
    settings_obj: Settings | None = None,
    ingest_fn: Callable[..., Any] | None = None,
    extract_fn: Callable[..., Any] | None = None,
    verify_fn: Callable[..., Any] | None = None,
    groq_client: Any | None = None,
) -> DocumentAnalysisResponse:
    """Execute the full STEMSense pipeline: ingest -> extract -> verify -> package response."""
    cfg = settings_obj or get_settings()
    validate_upload(filename, file_bytes)

    started = time.perf_counter()
    temp_root = cfg.ensure_temp_dir()
    cleanup_expired_sessions(temp_root, cfg.SESSION_TTL_SECONDS)

    session_id = uuid.uuid4().hex
    session_dir = temp_root / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    (session_dir / ".stemsense_session").write_text(session_id, encoding="utf-8")
    warnings: list[str] = []

    ingest = ingest_fn or _default_ingest_fn()
    ingest_kwargs: dict[str, Any] = {
        "file_bytes": file_bytes,
        "filename": filename,
        "session_dir": session_dir,
        "dpi": cfg.RENDER_DPI,
        "pad_px": cfg.CROP_PAD_PX,
    }
    ingest_sig = inspect.signature(ingest)
    if "max_pages" in ingest_sig.parameters:
        ingest_kwargs["max_pages"] = cfg.MAX_PAGES
    if page_number is not None and "page_number" in ingest_sig.parameters:
        ingest_kwargs["page_number"] = page_number

    pages: list[PageResult] = await _maybe_await(ingest(**ingest_kwargs))
    if len(pages) > cfg.MAX_PAGES:
        warnings.append(
            f"Document exceeded MAX_PAGES={cfg.MAX_PAGES}; processed first {cfg.MAX_PAGES} pages."
        )
        pages = pages[: cfg.MAX_PAGES]

    extract = extract_fn or _default_extract_fn()
    extract_sig = inspect.signature(extract)
    verify = verify_fn or _default_verify_fn()
    client = groq_client if groq_client is not None else _default_groq_client(cfg)

    for page in pages:
        extract_kwargs: dict[str, Any] = {
            "page_clean_path": page.clean_page_image_path,
            "crops": page.crops,
            "client": client,
        }
        if "max_concurrency" in extract_sig.parameters:
            extract_kwargs["max_concurrency"] = cfg.MAX_CONCURRENT_EXTRACTIONS

        blocks: list[PageBlock] = await _maybe_await(extract(**extract_kwargs))
        verified_blocks: list[PageBlock] = await _maybe_await(verify(blocks))
        verified_blocks.sort(key=lambda b: b.order_index)
        _populate_crop_metadata(
            session_id=session_id,
            crops=page.crops,
            blocks=verified_blocks,
            include_base64=include_base64,
        )
        if page.clean_page_image_path:
            page.clean_page_url = (
                f"/api/v1/crops/{session_id}/{Path(page.clean_page_image_path).name}"
            )
        page.blocks = verified_blocks

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return DocumentAnalysisResponse(
        session_id=session_id,
        filename=Path(filename).name,
        page_count=len(pages),
        pages=pages,
        processing_ms=elapsed_ms,
        warnings=warnings,
    )


def create_book_session(
    file_bytes: bytes,
    filename: str,
    *,
    settings_obj: Settings | None = None,
) -> dict[str, Any]:
    """Store an uploaded PDF/image once in an ephemeral session and return total page count."""
    cfg = settings_obj or get_settings()
    ext = validate_upload(filename, file_bytes)

    temp_root = cfg.ensure_temp_dir()
    cleanup_expired_sessions(temp_root, cfg.SESSION_TTL_SECONDS)

    if ext == ".pdf":
        doc = pymupdf.open(stream=file_bytes, filetype="pdf")
        try:
            total_pages = len(doc)
        finally:
            doc.close()
        if total_pages == 0:
            raise ValueError("PDF contains zero pages.")
    else:
        total_pages = 1

    session_id = uuid.uuid4().hex
    session_dir = temp_root / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    (session_dir / ".stemsense_session").write_text(session_id, encoding="utf-8")

    safe_name = Path(filename).name
    source_path = session_dir / f"source{ext}"
    source_path.write_bytes(file_bytes)

    meta = {
        "session_id": session_id,
        "filename": safe_name,
        "ext": ext,
        "total_pages": total_pages,
    }
    meta_path = session_dir / "meta.json"
    meta_tmp = session_dir / f"meta.tmp.{os.getpid()}.json"
    meta_tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    os.replace(meta_tmp, meta_path)

    return {
        "session_id": session_id,
        "filename": safe_name,
        "total_pages": total_pages,
    }


def get_book_session_meta(
    session_id: str,
    *,
    settings_obj: Settings | None = None,
) -> dict[str, Any]:
    """Load session metadata for an active lazy-paginated upload session."""
    try:
        session_dir = resolve_session_dir(session_id, settings_obj=settings_obj)
    except ValueError as exc:
        raise SessionResourceNotFoundError("Invalid session identifier.") from exc
    meta_path = session_dir / "meta.json"
    if not meta_path.is_file():
        raise SessionResourceNotFoundError(f"Session '{session_id}' not found.")
    return json.loads(meta_path.read_text(encoding="utf-8"))


async def analyze_session_page(
    session_id: str,
    page_number: int,
    *,
    include_base64: bool = False,
    settings_obj: Settings | None = None,
    ingest_fn: Callable[..., Any] | None = None,
    extract_fn: Callable[..., Any] | None = None,
    verify_fn: Callable[..., Any] | None = None,
    groq_client: Any | None = None,
) -> DocumentAnalysisResponse:
    """Lazily extract, verify, and cache a single page from an uploaded book session."""
    cfg = settings_obj or get_settings()
    meta = get_book_session_meta(session_id, settings_obj=cfg)
    total_pages = int(meta["total_pages"])
    if page_number < 1 or page_number > total_pages:
        raise ValueError(
            f"Requested page {page_number} is out of range (document has {total_pages} pages)."
        )

    session_dir = resolve_session_dir(session_id, settings_obj=cfg)
    cache_path = session_dir / f"page_{page_number:03d}_result.json"

    lock = _get_page_lock(session_id, page_number)
    async with lock:
        if cache_path.is_file() and not include_base64:
            try:
                cached_json = json.loads(cache_path.read_text(encoding="utf-8"))
                return DocumentAnalysisResponse.model_validate(cached_json)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Ignoring corrupt cached page %s: %s", cache_path, exc)

        ext = str(meta["ext"])
        source_path = session_dir / f"source{ext}"
        if not source_path.is_file():
            raise SessionResourceNotFoundError(
                f"Source document for session '{session_id}' is missing."
            )

        started = time.perf_counter()
        file_bytes = source_path.read_bytes()
        filename = str(meta["filename"])

        ingest = ingest_fn or _default_ingest_fn()
        ingest_kwargs: dict[str, Any] = {
            "file_bytes": file_bytes,
            "filename": filename,
            "session_dir": session_dir,
            "dpi": cfg.RENDER_DPI,
            "pad_px": cfg.CROP_PAD_PX,
        }
        ingest_sig = inspect.signature(ingest)
        if "page_number" in ingest_sig.parameters:
            ingest_kwargs["page_number"] = page_number
        elif "max_pages" in ingest_sig.parameters:
            ingest_kwargs["max_pages"] = 1

        pages: list[PageResult] = await _maybe_await(ingest(**ingest_kwargs))
        if not pages:
            raise ValueError(f"No page rendered for page {page_number}.")

        extract = extract_fn or _default_extract_fn()
        extract_sig = inspect.signature(extract)
        verify = verify_fn or _default_verify_fn()
        client = groq_client if groq_client is not None else _default_groq_client(cfg)

        page = pages[0]
        extract_kwargs: dict[str, Any] = {
            "page_clean_path": page.clean_page_image_path,
            "crops": page.crops,
            "client": client,
        }
        if "max_concurrency" in extract_sig.parameters:
            extract_kwargs["max_concurrency"] = cfg.MAX_CONCURRENT_EXTRACTIONS
        if "enable_pass2_audit" in extract_sig.parameters:
            extract_kwargs["enable_pass2_audit"] = False

        blocks: list[PageBlock] = await _maybe_await(extract(**extract_kwargs))
        verified_blocks: list[PageBlock] = await _maybe_await(verify(blocks))
        verified_blocks.sort(key=lambda b: b.order_index)
        _populate_crop_metadata(
            session_id=session_id,
            crops=page.crops,
            blocks=verified_blocks,
            include_base64=include_base64,
        )
        if page.clean_page_image_path:
            page.clean_page_url = (
                f"/api/v1/crops/{session_id}/{Path(page.clean_page_image_path).name}"
            )
        page.blocks = verified_blocks

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response = DocumentAnalysisResponse(
            session_id=session_id,
            filename=filename,
            page_count=total_pages,
            pages=[page],
            processing_ms=elapsed_ms,
            warnings=[],
        )

        if not include_base64:
            tmp_cache = session_dir / f"page_{page_number:03d}_result.tmp.{os.getpid()}.json"
            tmp_cache.write_text(
                response.model_dump_json(),
                encoding="utf-8",
            )
            os.replace(tmp_cache, cache_path)

        return response


def _default_narrate_page_fn() -> Callable[..., Any]:
    from api.app.tutor import narrate_page_async

    return narrate_page_async


def schedule_session_page_prefetch(
    session_id: str,
    page_number: int,
    *,
    lang: str = "en",
    warm_tutor: bool = True,
    settings_obj: Settings | None = None,
    ingest_fn: Callable[..., Any] | None = None,
    extract_fn: Callable[..., Any] | None = None,
    verify_fn: Callable[..., Any] | None = None,
    groq_client: Any | None = None,
    narrate_page_fn: Callable[..., Any] | None = None,
    tutor_cache_dir: Path | str | None = None,
) -> str:
    """Queue a non-blocking background extraction (+ best-effort tutor warm) for a page.

    Returns one of: ``"cached"``, ``"running"``, or ``"queued"``.
    """
    cfg = settings_obj or get_settings()
    meta = get_book_session_meta(session_id, settings_obj=cfg)
    total_pages = int(meta["total_pages"])
    if page_number < 1 or page_number > total_pages:
        raise ValueError(
            f"Requested page {page_number} is out of range (document has {total_pages} pages)."
        )

    session_dir = resolve_session_dir(session_id, settings_obj=cfg)
    cache_path = session_dir / f"page_{page_number:03d}_result.json"
    if cache_path.is_file():
        return "cached"

    key = (session_id, page_number)
    existing = _PREFETCH_TASKS.get(key)
    if existing is not None and not existing.done():
        return "running"

    lock = _get_page_lock(session_id, page_number)
    if lock.locked():
        return "running"

    norm_lang = "hi" if str(lang or "en").strip().lower().startswith("hi") else "en"

    async def _run_prefetch() -> None:
        current = asyncio.current_task()
        try:
            response = await analyze_session_page(
                session_id=session_id,
                page_number=page_number,
                include_base64=False,
                settings_obj=cfg,
                ingest_fn=ingest_fn,
                extract_fn=extract_fn,
                verify_fn=verify_fn,
                groq_client=groq_client,
            )
            if warm_tutor and response.pages:
                block_dicts = [blk.model_dump(mode="json") for blk in response.pages[0].blocks]
                if block_dicts:
                    try:
                        narrate_fn = narrate_page_fn or _default_narrate_page_fn()
                        narrate_kwargs: dict[str, Any] = {
                            "blocks": block_dicts,
                            "lang": norm_lang,
                            "api_key": cfg.GROQ_API_KEY,
                            "primary_model": cfg.GROQ_TUTOR_MODEL,
                            "fallback_model": cfg.GROQ_TUTOR_FALLBACK_MODEL,
                        }
                        if tutor_cache_dir is not None:
                            narrate_kwargs["cache_dir"] = tutor_cache_dir
                        if groq_client is not None:
                            narrate_kwargs["groq_client"] = groq_client
                        await _maybe_await(narrate_fn(**narrate_kwargs))
                    except Exception as exc:  # noqa: BLE001
                        logger.warning(
                            "Background tutor warm failed for session=%s page=%d (%s)",
                            session_id,
                            page_number,
                            exc,
                        )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Background page prefetch failed for session=%s page=%d (%s)",
                session_id,
                page_number,
                exc,
            )
        finally:
            if _PREFETCH_TASKS.get(key) is current:
                _PREFETCH_TASKS.pop(key, None)

    task = asyncio.create_task(_run_prefetch())
    _PREFETCH_TASKS[key] = task
    return "queued"
