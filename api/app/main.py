"""FastAPI application entrypoint for the STEMSense backend engine."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import asyncio
import json
import logging
from pathlib import Path
import re
from typing import Any, Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from api.app.config import Settings, get_settings
from api.app.groq_pool import (
    available_keys,
    create_async_groq_client,
    filter_real_groq_keys,
    get_configured_keys,
    get_groq_proxy_config,
    is_pool_rotation_error,
    mark_key_error,
)
from api.app.pipeline import (
    SessionResourceNotFoundError,
    UnsupportedMediaTypeError,
    analyze_document,
    analyze_session_page,
    create_book_session,
    delete_session,
    resolve_crop_path,
    resolve_session_dir,
    schedule_session_page_prefetch,
    stream_session_page,
)
from api.app.rooms import (
    LAN_CORS_ORIGIN_REGEX,
    is_lan_hosting_enabled,
    router as rooms_router,
)
from api.app.routes_lms import router as lms_router
from api.app.routes_parity import read_upload_bounded, router as parity_router
from api.app.storage.classroom_db import clear_all_active_rooms
from api.app.samples import list_available_samples, load_sample_pdf_bytes
from api.app.schemas import DocumentAnalysisResponse
from api.app.tts import (
    CACHE_KEY_RE,
    DEFAULT_CACHE_DIR,
    get_cached_audio_path,
    list_supported_voices,
    synthesize_speech_async,
)
from api.app.tutor import (
    DEFAULT_TUTOR_CACHE_DIR,
    ask_page_async,
    generate_quiz_async,
    narrate_block_async,
    narrate_page_async,
)

MAX_DOCUMENT_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB hard cap
MAX_STT_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB hard cap
EXTENSION_CORS_ORIGIN_REGEX = r"^chrome-extension://[a-z0-9]+$"


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Clear stale active_room_code pointers left over from prior server processes."""
    try:
        clear_all_active_rooms()
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("Startup active room cleanup skipped: %s", exc)
    import asyncio as _asyncio
    import os as _os

    if not _os.getenv("PYTEST_CURRENT_TEST") and _os.getenv("STEMSENSE_SKIP_TTS_WARM") != "1":
        try:
            from api.app.tts.supertonic_engine import schedule_supertonic_warm

            _asyncio.get_running_loop().call_later(0.3, schedule_supertonic_warm)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).debug("Supertonic warm schedule skipped: %s", exc)
    yield


app = FastAPI(
    title="STEMSense Backend API",
    version="0.1.0",
    description=(
        "Lossless PDF/image STEM ingestion, multimodal bilingual extraction, "
        "and deterministic mathematical/structural verification."
    ),
    lifespan=lifespan,
)

app.include_router(parity_router)
app.include_router(rooms_router)
app.include_router(lms_router)

_origin_regex = (
    f"(?:{LAN_CORS_ORIGIN_REGEX})|(?:{EXTENSION_CORS_ORIGIN_REGEX})"
    if is_lan_hosting_enabled()
    else EXTENSION_CORS_ORIGIN_REGEX
)
_cors_kwargs: dict[str, Any] = {
    "allow_origins": [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ],
    "allow_origin_regex": _origin_regex,
    "allow_credentials": True,
    "allow_methods": ["*"],
    "allow_headers": ["*"],
}

app.add_middleware(CORSMiddleware, **_cors_kwargs)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logging.getLogger(__name__).exception(
        "Unhandled server error on %s %s: %s",
        request.method,
        request.url.path,
        exc,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Internal server error."},
    )


class TtsRequest(BaseModel):
    """Request payload for humanized neural speech synthesis."""

    text: str = Field(..., min_length=1, max_length=20000)
    lang: str = Field(default="en", description="Target language: 'en' or 'hi'")
    voice: str | None = Field(default=None, description="Optional edge-tts voice ID")
    rate: float = Field(default=1.0, ge=0.5, le=2.0, description="Speaking rate multiplier")
    skip_timestamps: bool = Field(
        default=False,
        description="Skip Whisper word-alignment pass for faster announcements without word highlighting",
    )
    priority: Literal["high", "normal", "low"] = Field(
        default="normal",
        description="Synthesis queue priority: 'high' (foreground), 'normal' (default), or 'low' (prefetch/warm)",
    )
    pronunciation_map: dict[str, str] = Field(
        default_factory=dict,
        description="Optional user word -> spoken replacement overrides",
    )


class TtsExportRequest(BaseModel):
    """Request payload for exporting a full page or passage as a downloadable MP3 file."""

    text: str = Field(..., min_length=1, max_length=25000)
    lang: str = Field(default="en")
    voice: str | None = Field(default=None)
    rate: float = Field(default=1.0, ge=0.5, le=2.0)
    filename: str = Field(default="stemsense-page.mp3", max_length=120)
    pronunciation_map: dict[str, str] = Field(default_factory=dict)


class DictateMathRequest(BaseModel):
    """Request payload to turn spoken/typed math phrasing into clean LaTeX."""

    spoken_text: str = Field(..., min_length=1, max_length=1000)
    lang: str = Field(default="en")


def _apply_pronunciation_map(text: str, overrides: dict[str, str]) -> str:
    import re as _re

    if not overrides:
        return text
    out = text
    for raw_word, raw_spoken in overrides.items():
        word = (raw_word or "").strip()
        spoken = (raw_spoken or "").strip()
        if not word or not spoken or len(word) > 60 or len(spoken) > 120:
            continue
        out = _re.sub(rf"\b{_re.escape(word)}\b", spoken, out, flags=_re.IGNORECASE)
    return out


def _fallback_spoken_to_latex(spoken: str) -> str:
    import re as _re

    s = spoken.strip()
    replacements = [
        (r"\bequals\b", "="),
        (r"\bplus\b", "+"),
        (r"\bminus\b", "-"),
        (r"\btimes\b|\bmultiplied by\b", r"\\times"),
        (r"\bdivided by\b|\bover\b", "/"),
        (r"\bsquared\b", "^2"),
        (r"\bcubed\b", "^3"),
        (r"\bsquare root of\s+([A-Za-z0-9]+)", r"\\sqrt{\1}"),
        (r"\bsine\b|\bsin\b", r"\\sin"),
        (r"\bcosine\b|\bcos\b", r"\\cos"),
        (r"\btangent\b|\btan\b", r"\\tan"),
        (r"\btau\b", r"\\tau"),
        (r"\btheta\b", r"\\theta"),
        (r"\blambda\b", r"\\lambda"),
        (r"\bpi\b", r"\\pi"),
        (r"\bmu\b", r"\\mu"),
        (r"\bdelta\b", r"\\Delta"),
        (r"\bsub\s+(\d+|[a-zA-Z])\b", r"_\1"),
        (r"\bto the power of\s+(\d+|[a-zA-Z])\b", r"^{\1}"),
    ]
    for pat, rep in replacements:
        s = _re.sub(pat, rep, s, flags=_re.IGNORECASE)
    return _re.sub(r"\s+", " ", s).strip()


class TutorNarrateRequest(BaseModel):
    """Request payload for LLM-generated simplified teachable narration."""

    block: dict[str, Any] = Field(..., description="Structured PageBlock JSON")
    page_context: str = Field(default="", max_length=8000, description="Compact digest of the whole page")
    lang: str = Field(default="en", description="Target language: 'en' or 'hi'")
    style: str = Field(default="teach", description="Narration style: 'teach', 'brief', or 'deep'")
    node_label: str | None = Field(default=None, max_length=300)
    node_detail: str | None = Field(default=None, max_length=2000)
    previous_nodes: list[str] = Field(default_factory=list, description="Last 2-3 spoken node summaries for continuity")
    node_position: str = Field(default="", max_length=60, description="Optional node step label, e.g. '2 of 4'")


class TutorNarratePageRequest(BaseModel):
    """Batch request payload to prepare teacher text for every readable block on a page."""

    blocks: list[dict[str, Any]] = Field(..., description="List of PageBlock JSON objects")
    lang: str = Field(default="en", description="Target language: 'en' or 'hi'")
    style: str = Field(default="teach", description="Narration style: 'teach', 'brief', or 'deep'")


class TutorAskRequest(BaseModel):
    """Question asked about the active textbook page (typed or voice-transcribed)."""

    question: str = Field(..., min_length=1, max_length=1000)
    page_context: str = Field(default="", max_length=8000)
    active_block_text: str = Field(default="", max_length=4000)
    lang: str = Field(default="en", description="Target language: 'en' or 'hi'")


class TutorQuizRequest(BaseModel):
    """Request to generate 1-3 quick spoken comprehension questions from the active page."""

    page_context: str = Field(..., min_length=1, max_length=8000)
    lang: str = Field(default="en", description="Target language: 'en' or 'hi'")
    count: int = Field(default=2, ge=1, le=3)


def get_pipeline_dependencies() -> dict[str, Any]:
    """Overridable FastAPI dependency hook for pipeline functions/client in tests."""
    return {}


def get_tts_dependencies() -> dict[str, Any]:
    """Overridable FastAPI dependency hook for TTS synthesis and cache directory in tests."""
    return {}


def get_tutor_dependencies() -> dict[str, Any]:
    """Overridable FastAPI dependency hook for LLM tutor narration and cache directory in tests."""
    return {}


@app.get("/health")
def health_check(cfg: Settings = Depends(get_settings)) -> dict[str, Any]:
    """Return service health and non-secret runtime configuration."""
    cfg_keys = filter_real_groq_keys(cfg.GROQ_API_KEY, cfg.GROQ_API_KEYS)
    from api.app.ingest.layout import is_yolo_disabled, resolve_onnx_model_path
    from api.app.tts.engine import (
        get_effective_tts_provider,
        is_kokoro_runtime_ready,
        is_supertonic_runtime_ready,
    )

    yolo_disabled = is_yolo_disabled()
    layout_model_path = None if yolo_disabled else resolve_onnx_model_path(allow_download=False)
    layout_model_ready = layout_model_path is not None
    proxy_active = (not cfg_keys) and (get_groq_proxy_config() is not None)

    return {
        "status": "ok",
        "vision_model": cfg.GROQ_VISION_MODEL,
        "repair_model": cfg.GROQ_REPAIR_MODEL,
        "render_dpi": cfg.RENDER_DPI,
        "crop_pad_px": cfg.CROP_PAD_PX,
        "max_pages": cfg.MAX_PAGES,
        "groq_configured": bool(cfg_keys) or proxy_active,
        "groq_keys_configured": len(cfg_keys),
        "groq_proxy_active": proxy_active,
        "groq_mode": "direct" if cfg_keys else ("proxy" if proxy_active else "none"),
        "tts_preferred_provider": cfg.TTS_PREFERRED_PROVIDER,
        "tts_effective_provider": get_effective_tts_provider(cfg.TTS_PREFERRED_PROVIDER),
        "supertonic_available": is_supertonic_runtime_ready(),
        "kokoro_available": is_kokoro_runtime_ready(),
        "layout_model_ready": layout_model_ready,
        "layout_model_path": str(layout_model_path) if layout_model_path is not None else None,
    }


def _sanitize_response_paths(doc: DocumentAnalysisResponse) -> DocumentAnalysisResponse:
    """Strip absolute server filesystem paths from API responses while preserving URLs."""
    sanitized_pages = []
    for p in doc.pages:
        raw_path = p.clean_page_image_path or ""
        safe_path = p.clean_page_url or (Path(raw_path).name if raw_path else "")
        sanitized_pages.append(p.model_copy(update={"clean_page_image_path": safe_path}))
    return doc.model_copy(update={"pages": sanitized_pages})


@app.post("/api/v1/analyze", response_model=DocumentAnalysisResponse)
async def analyze_endpoint(
    file: UploadFile = File(...),
    include_base64: bool = Query(default=False, description="Embed base64 PNG crops in response"),
    include_base64_form: bool | None = Form(default=None, alias="include_base64"),
    page_number: int | None = Query(default=None, ge=1, description="Optional 1-based PDF page number to analyze"),
    page_number_form: int | None = Form(default=None, alias="page_number", ge=1),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_pipeline_dependencies),
) -> DocumentAnalysisResponse:
    """Analyze a STEM PDF or image (PNG/JPG/WEBP) and return structured verified blocks."""
    embed_base64 = bool(include_base64 or include_base64_form)
    selected_page = page_number if page_number is not None else page_number_form
    file_bytes = await read_upload_bounded(file, MAX_DOCUMENT_UPLOAD_BYTES, label="Uploaded document")
    filename = file.filename or "upload"

    try:
        result = await analyze_document(
            file_bytes=file_bytes,
            filename=filename,
            include_base64=embed_base64,
            page_number=selected_page,
            settings_obj=cfg,
            ingest_fn=deps.get("ingest_fn"),
            extract_fn=deps.get("extract_fn"),
            verify_fn=deps.get("verify_fn"),
            groq_client=deps.get("groq_client"),
        )
        return _sanitize_response_paths(result)
    except UnsupportedMediaTypeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@app.post("/api/v1/sessions/upload")
async def upload_book_session_endpoint(
    file: UploadFile = File(...),
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Store an uploaded PDF/image once in a session and return total page count immediately."""
    file_bytes = await read_upload_bounded(file, MAX_DOCUMENT_UPLOAD_BYTES, label="Uploaded document")
    filename = file.filename or "upload"
    try:
        return create_book_session(
            file_bytes=file_bytes,
            filename=filename,
            settings_obj=cfg,
        )
    except UnsupportedMediaTypeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@app.post("/api/v1/sessions/demo/leph202")
async def init_demo_leph202_session_endpoint(
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Create a lazy session for the bundled default OpenStax Wave Optics PDF."""
    from pathlib import Path

    pdf_path = Path(__file__).resolve().parents[2] / "data" / "openstax_chapters" / "openstax-wave-optics.pdf"
    if not pdf_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bundled openstax-wave-optics.pdf not found on disk.",
        )
    return create_book_session(
        file_bytes=pdf_path.read_bytes(),
        filename="OpenStax University Physics · Wave Optics - openstax-wave-optics.pdf",
        settings_obj=cfg,
    )


@app.get("/api/v1/sessions/{session_id}/pages/{page_number}", response_model=DocumentAnalysisResponse)
async def get_session_page_endpoint(
    session_id: str,
    page_number: int,
    include_base64: bool = Query(default=False, description="Embed base64 PNG crops in response"),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_pipeline_dependencies),
) -> DocumentAnalysisResponse:
    """Lazily extract, verify, and cache a single page from an uploaded book session."""
    if page_number < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="page_number must be >= 1.",
        )
    try:
        result = await analyze_session_page(
            session_id=session_id,
            page_number=page_number,
            include_base64=include_base64,
            settings_obj=cfg,
            ingest_fn=deps.get("ingest_fn"),
            extract_fn=deps.get("extract_fn"),
            verify_fn=deps.get("verify_fn"),
            groq_client=deps.get("groq_client"),
        )
        return _sanitize_response_paths(result)
    except SessionResourceNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@app.post("/api/v1/sessions/{session_id}/pages/{page_number}/analyze-stream")
async def analyze_session_page_stream_endpoint(
    session_id: str,
    page_number: int,
    request: Request,
    include_base64: bool = Query(default=False, description="Embed base64 PNG crops in response"),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_pipeline_dependencies),
) -> StreamingResponse:
    """Stream SSE events as a single book session page is ingested, extracted, and verified."""
    import json as _json

    try:
        session_dir = resolve_session_dir(session_id, settings_obj=cfg)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid session identifier.",
        ) from exc

    if page_number < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="page_number must be >= 1.",
        )

    meta_path = session_dir / "meta.json"
    if not meta_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{session_id}' not found.",
        )

    meta = _json.loads(meta_path.read_text(encoding="utf-8"))
    total_pages = int(meta["total_pages"])
    if page_number > total_pages:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Requested page {page_number} is out of range (document has {total_pages} pages).",
        )

    event_stream = stream_session_page(
        session_id=session_id,
        page_number=page_number,
        include_base64=include_base64,
        settings_obj=cfg,
        ingest_fn=deps.get("ingest_fn"),
        extract_fn=deps.get("extract_fn"),
        verify_fn=deps.get("verify_fn"),
        groq_client=deps.get("groq_client"),
        is_disconnected=request.is_disconnected,
    )

    return StreamingResponse(
        event_stream,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post(
    "/api/v1/sessions/{session_id}/prefetch/{page_number}",
    status_code=status.HTTP_202_ACCEPTED,
)
async def prefetch_session_page_endpoint(
    session_id: str,
    page_number: int,
    lang: str = Query(default="en", description="Language to warm teacher notes for: 'en' or 'hi'"),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_pipeline_dependencies),
    tutor_deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Queue non-blocking background extraction and English/Hindi tutor warm for a page."""
    if page_number < 1:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="page_number must be >= 1.",
        )
    try:
        prefetch_status = schedule_session_page_prefetch(
            session_id=session_id,
            page_number=page_number,
            lang=lang,
            settings_obj=cfg,
            ingest_fn=deps.get("ingest_fn"),
            extract_fn=deps.get("extract_fn"),
            verify_fn=deps.get("verify_fn"),
            groq_client=deps.get("groq_client"),
            narrate_page_fn=tutor_deps.get("narrate_page_fn"),
            tutor_cache_dir=tutor_deps.get("cache_dir"),
        )
    except SessionResourceNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    return {
        "status": prefetch_status,
        "session_id": session_id,
        "page_number": page_number,
    }


@app.get("/api/v1/samples")
def list_samples_endpoint() -> dict[str, Any]:
    """List bundled real NCERT textbook pages available for one-click analysis."""
    return {"samples": list_available_samples()}


_PREWARMED_OPENSTAX_DIR = (
    Path(__file__).resolve().parents[2] / "data" / "openstax_chapters" / "prewarmed"
)
_SAFE_SAMPLE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$")


def _hydrate_prewarmed_sample(
    sample_id: str,
    *,
    include_base64: bool,
    cfg: Settings,
    tutor_cache_dir: Path | str,
) -> DocumentAnalysisResponse | None:
    """Hydrate a prewarmed OpenStax sample into a fresh session dir in <200 ms."""
    import base64
    import os
    import shutil
    import time
    import uuid

    from api.app.tutor.narrator import seed_tutor_cache_from_prewarmed

    if not _SAFE_SAMPLE_ID_RE.match(sample_id):
        return None
    root = _PREWARMED_OPENSTAX_DIR.resolve()
    prewarm_dir = (root / sample_id).resolve()
    if prewarm_dir.parent != root:
        return None
    analysis_path = prewarm_dir / "analysis.json"
    if not analysis_path.is_file():
        return None

    started = time.perf_counter()
    raw = json.loads(analysis_path.read_text(encoding="utf-8"))
    doc = DocumentAnalysisResponse.model_validate(raw)

    temp_root = cfg.ensure_temp_dir()
    session_id = uuid.uuid4().hex
    session_dir = temp_root / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    (session_dir / ".stemsense_session").write_text(session_id, encoding="utf-8")

    crops_src_dir = prewarm_dir / "crops"
    b64_cache: dict[str, str] = {}
    if crops_src_dir.is_dir():
        for src_file in crops_src_dir.iterdir():
            if not src_file.is_file() or src_file.suffix.lower() != ".png":
                continue
            dst_file = session_dir / src_file.name
            try:
                os.link(src_file, dst_file)
            except OSError:
                shutil.copy2(src_file, dst_file)

    def _read_b64(filename: str) -> str | None:
        if not include_base64:
            return None
        if filename not in b64_cache:
            target = session_dir / filename
            if target.is_file():
                b64_cache[filename] = base64.b64encode(target.read_bytes()).decode("ascii")
            else:
                b64_cache[filename] = ""
        return b64_cache[filename] or None

    hydrated_pages = []
    for page in doc.pages:
        clean_name = Path(page.clean_page_image_path).name if page.clean_page_image_path else ""
        clean_url = f"/api/v1/crops/{session_id}/{clean_name}" if clean_name else None

        crop_by_id = {}
        new_crops = []
        for crop in page.crops:
            fname = Path(crop.image_path).name
            updated_crop = crop.model_copy(
                update={
                    "image_path": fname,
                    "crop_url": f"/api/v1/crops/{session_id}/{fname}",
                    "image_base64": _read_b64(fname),
                }
            )
            new_crops.append(updated_crop)
            crop_by_id[updated_crop.region_id] = updated_crop

        new_blocks = []
        for blk in page.blocks:
            if blk.source_crop is not None:
                matched = crop_by_id.get(blk.source_crop.region_id)
                if matched is not None:
                    new_sc = matched
                else:
                    fname = Path(blk.source_crop.image_path).name
                    new_sc = blk.source_crop.model_copy(
                        update={
                            "image_path": fname,
                            "crop_url": f"/api/v1/crops/{session_id}/{fname}",
                            "image_base64": _read_b64(fname),
                        }
                    )
                new_blocks.append(blk.model_copy(update={"source_crop": new_sc}))
            else:
                new_blocks.append(blk)

        hydrated_pages.append(
            page.model_copy(
                update={
                    "clean_page_image_path": clean_url or clean_name,
                    "clean_page_url": clean_url,
                    "crops": new_crops,
                    "blocks": new_blocks,
                }
            )
        )

    try:
        seed_tutor_cache_from_prewarmed(prewarm_dir, cache_dir=tutor_cache_dir)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "Failed to seed prewarmed tutor cache for %s: %s", sample_id, exc
        )

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    return _sanitize_response_paths(
        doc.model_copy(
            update={
                "session_id": session_id,
                "pages": hydrated_pages,
                "processing_ms": elapsed_ms,
            }
        )
    )


@app.post("/api/v1/samples/{sample_id}/analyze", response_model=DocumentAnalysisResponse)
async def analyze_sample_endpoint(
    sample_id: str,
    include_base64: bool = Query(default=False, description="Embed base64 PNG crops in response"),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_pipeline_dependencies),
    tutor_deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> DocumentAnalysisResponse:
    """Analyze a bundled real NCERT or OpenStax single-page sample end-to-end."""
    if (
        deps.get("ingest_fn") is None
        and deps.get("extract_fn") is None
        and deps.get("groq_client") is None
    ):
        try:
            hydrated = _hydrate_prewarmed_sample(
                sample_id,
                include_base64=include_base64,
                cfg=cfg,
                tutor_cache_dir=tutor_deps.get("cache_dir", DEFAULT_TUTOR_CACHE_DIR),
            )
            if hydrated is not None:
                return hydrated
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).warning(
                "Prewarmed hydration failed for %s (%s); falling back to live analysis.",
                sample_id,
                exc,
            )

    try:
        filename, file_bytes = load_sample_pdf_bytes(sample_id)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    result = await analyze_document(
        file_bytes=file_bytes,
        filename=filename,
        include_base64=include_base64,
        settings_obj=cfg,
        ingest_fn=deps.get("ingest_fn"),
        extract_fn=deps.get("extract_fn"),
        verify_fn=deps.get("verify_fn"),
        groq_client=deps.get("groq_client"),
    )
    return _sanitize_response_paths(result)


@app.get("/api/v1/tts/voices")
def list_tts_voices_endpoint() -> dict[str, Any]:
    """Return curated English and Hindi neural TTS voices."""
    from api.app.tts.engine import (
        get_effective_tts_provider,
        is_kokoro_runtime_ready,
        is_supertonic_runtime_ready,
    )

    return {
        "voices": list_supported_voices(),
        "active_provider": get_effective_tts_provider(),
        "supertonic_available": is_supertonic_runtime_ready(),
        "kokoro_available": is_kokoro_runtime_ready(),
    }


@app.post("/api/v1/tutor/narrate")
async def tutor_narrate_endpoint(
    payload: TutorNarrateRequest,
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Generate simplified, teachable spoken narration grounded in the textbook page."""
    narrate_fn = deps.get("narrate_fn", narrate_block_async)
    cache_dir = deps.get("cache_dir", DEFAULT_TUTOR_CACHE_DIR)
    try:
        result = await narrate_fn(
            block=payload.block,
            page_context=payload.page_context,
            lang=payload.lang,
            style=payload.style,
            node_label=payload.node_label,
            node_detail=payload.node_detail,
            previous_nodes=payload.previous_nodes,
            node_position=payload.node_position,
            cache_dir=cache_dir,
            groq_client=deps.get("groq_client"),
            api_key=cfg.GROQ_API_KEY or None,
            primary_model=cfg.GROQ_TUTOR_MODEL,
            fallback_model=cfg.GROQ_TUTOR_FALLBACK_MODEL,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Tutor narration failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Tutor narration failed. Please try again.",
        ) from exc

    if hasattr(result, "to_dict"):
        return result.to_dict()
    return dict(result)


@app.post("/api/v1/tutor/narrate-page")
async def tutor_narrate_page_endpoint(
    payload: TutorNarratePageRequest,
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Generate simplified teacher text for all readable blocks on a page in parallel."""
    narrate_page_fn = deps.get("narrate_page_fn", narrate_page_async)
    cache_dir = deps.get("cache_dir", DEFAULT_TUTOR_CACHE_DIR)
    try:
        items = await narrate_page_fn(
            blocks=payload.blocks,
            lang=payload.lang,
            style=payload.style,
            cache_dir=cache_dir,
            groq_client=deps.get("groq_client"),
            api_key=cfg.GROQ_API_KEY or None,
            primary_model=cfg.GROQ_TUTOR_MODEL,
            fallback_model=cfg.GROQ_TUTOR_FALLBACK_MODEL,
        )
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Page tutor narration failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Page tutor narration failed. Please try again.",
        ) from exc

    serialized: dict[str, Any] = {}
    for bid, res in items.items():
        serialized[bid] = res.to_dict() if hasattr(res, "to_dict") else dict(res)
    return {"items": serialized}


@app.post("/api/v1/tutor/ask")
async def tutor_ask_endpoint(
    payload: TutorAskRequest,
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Answer a student's question grounded in the active textbook page."""
    ask_fn = deps.get("ask_fn", ask_page_async)
    try:
        result = await ask_fn(
            question=payload.question,
            page_context=payload.page_context,
            active_block_text=payload.active_block_text,
            lang=payload.lang,
            groq_client=deps.get("groq_client"),
            api_key=cfg.GROQ_API_KEY or None,
            primary_model=cfg.GROQ_TUTOR_MODEL,
            fallback_model=cfg.GROQ_TUTOR_FALLBACK_MODEL,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Ask tutor failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Ask tutor failed. Please try again.",
        ) from exc
    return result.to_dict() if hasattr(result, "to_dict") else dict(result)


@app.post("/api/v1/tutor/quiz")
async def tutor_quiz_endpoint(
    payload: TutorQuizRequest,
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Generate short ear-friendly comprehension questions for the active page."""
    quiz_fn = deps.get("quiz_fn", generate_quiz_async)
    try:
        result = await quiz_fn(
            page_context=payload.page_context,
            lang=payload.lang,
            count=payload.count,
            groq_client=deps.get("groq_client"),
            api_key=cfg.GROQ_API_KEY or None,
            primary_model=cfg.GROQ_TUTOR_MODEL,
            fallback_model=cfg.GROQ_TUTOR_FALLBACK_MODEL,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Quiz generation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Quiz generation failed. Please try again.",
        ) from exc
    return result.to_dict() if hasattr(result, "to_dict") else dict(result)


@app.post("/api/v1/stt/transcribe")
async def stt_transcribe_endpoint(
    file: UploadFile = File(...),
    lang: str = Form(default="en"),
    cfg: Settings = Depends(get_settings),
    deps: dict[str, Any] = Depends(get_tutor_dependencies),
) -> dict[str, Any]:
    """Transcribe push-to-talk voice questions via Groq whisper-large-v3-turbo."""
    audio_bytes = await read_upload_bounded(file, MAX_STT_UPLOAD_BYTES, label="Audio recording")
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Audio recording is empty.",
        )

    filename = (file.filename or "").strip()
    if not filename:
        ct = (file.content_type or "").lower()
        if "ogg" in ct:
            filename = "question.ogg"
        elif "mp4" in ct or "m4a" in ct:
            filename = "question.mp4"
        elif "wav" in ct:
            filename = "question.wav"
        else:
            filename = "question.webm"

    stt_fn = deps.get("stt_fn")
    supported_stt_langs = ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn")
    raw_lang = (lang or "en").strip().lower().split("-")[0].split("_")[0]
    norm_lang = raw_lang if raw_lang in supported_stt_langs else "en"
    if stt_fn is not None:
        text = await stt_fn(audio_bytes, filename, norm_lang)
        return {"text": str(text).strip(), "language": norm_lang}

    stt_model = "whisper-large-v3-turbo"
    real_cfg_keys = filter_real_groq_keys(cfg.GROQ_API_KEY, cfg.GROQ_API_KEYS)
    explicit_key = filter_real_groq_keys(cfg.GROQ_API_KEY)[0] if filter_real_groq_keys(cfg.GROQ_API_KEY) else None
    pool_keys = (
        [explicit_key]
        if deps.get("groq_client") is not None
        else available_keys(stt_model, explicit_key=explicit_key)
    )
    if deps.get("groq_client") is None and not pool_keys and real_cfg_keys:
        pool_keys = get_configured_keys()
    proxy_client = None
    if deps.get("groq_client") is None and not pool_keys:
        proxy_client = create_async_groq_client(api_key=None, timeout=20.0, allow_env_keys=False)
    if deps.get("groq_client") is None and not pool_keys and proxy_client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GROQ_API_KEY is required for voice transcription.",
        )

    logger = logging.getLogger(__name__)
    last_exc: Exception | None = None
    clients_to_try: list[tuple[str | None, Any, bool]]
    if deps.get("groq_client") is not None:
        clients_to_try = [(None, deps["groq_client"], False)]
    elif pool_keys:
        clients_to_try = [
            (k, c, True)
            for k in pool_keys
            if k and (c := create_async_groq_client(api_key=k, timeout=20.0)) is not None
        ]
    else:
        clients_to_try = [(None, proxy_client, True)] if proxy_client is not None else []

    for cur_key, client, owns_client in clients_to_try:
        try:
            try:
                tr = await client.audio.transcriptions.create(
                    file=(filename, audio_bytes),
                    model=stt_model,
                    language=norm_lang,
                    response_format="verbose_json",
                )
            except Exception as fmt_exc:  # noqa: BLE001
                err_msg = str(fmt_exc).lower()
                if "verbose_json" in err_msg or "response_format" in err_msg:
                    tr = await client.audio.transcriptions.create(
                        file=(filename, audio_bytes),
                        model=stt_model,
                        language=norm_lang,
                        response_format="json",
                    )
                else:
                    raise
            text = (getattr(tr, "text", None) or (tr.get("text") if isinstance(tr, dict) else "") or "").strip()
            segments = getattr(tr, "segments", None)
            if segments is None and isinstance(tr, dict):
                segments = tr.get("segments")
            if text and isinstance(segments, list) and segments:
                probs: list[float] = []
                for seg in segments:
                    raw_prob = (
                        seg.get("no_speech_prob")
                        if isinstance(seg, dict)
                        else getattr(seg, "no_speech_prob", None)
                    )
                    if isinstance(raw_prob, (int, float)):
                        probs.append(float(raw_prob))
                if probs:
                    avg_no_speech = sum(probs) / len(probs)
                    all_silent = all(p > 0.6 for p in probs)
                    if all_silent or (avg_no_speech > 0.6 and len(text) <= 48):
                        logger.info(
                            "Filtered silent/hallucinated STT output (avg_no_speech=%.2f, len=%d)",
                            avg_no_speech,
                            len(text),
                        )
                        text = ""
            return {"text": text, "language": norm_lang}
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            logger.warning("STT transcription failed on %s: %s", filename, exc)
            if cur_key and is_pool_rotation_error(exc):
                mark_key_error(cur_key, stt_model, exc)
                continue
            break
        finally:
            if owns_client and hasattr(client, "close"):
                try:
                    await client.close()
                except Exception:  # noqa: BLE001
                    pass

    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail="Voice transcription failed. Please try again.",
    ) from last_exc


@app.post("/api/v1/tts", response_model=None)
async def synthesize_tts_endpoint(
    payload: TtsRequest,
    request: Request,
    deps: dict[str, Any] = Depends(get_tts_dependencies),
) -> dict[str, Any] | Response:
    """Synthesize humanized neural speech with sentence pauses and word-level timestamps."""
    text = _apply_pronunciation_map(payload.text.strip(), payload.pronunciation_map)
    if not text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Text must not be empty.",
        )

    if await request.is_disconnected():
        return Response(status_code=499)

    synth_fn = deps.get("synthesize_fn", synthesize_speech_async)
    cache_dir = deps.get("cache_dir", DEFAULT_CACHE_DIR)
    synth_kwargs: dict[str, Any] = {
        "text": text,
        "lang": payload.lang,
        "voice": payload.voice,
        "rate": payload.rate,
        "cache_dir": cache_dir,
    }
    if payload.skip_timestamps:
        synth_kwargs["skip_timestamps"] = True
    if payload.priority != "normal":
        synth_kwargs["priority"] = payload.priority

    try:
        synth_task = asyncio.create_task(synth_fn(**synth_kwargs))
        disconnect_task: asyncio.Task[bool] | None = None

        async def _watch_disconnect() -> bool:
            while not synth_task.done():
                if await request.is_disconnected():
                    return True
                await asyncio.sleep(0.15)
            return False

        disconnect_task = asyncio.create_task(_watch_disconnect())
        try:
            done, _pending = await asyncio.wait(
                {synth_task, disconnect_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            if disconnect_task in done and disconnect_task.result() and not synth_task.done():
                synth_task.cancel()
                try:
                    await synth_task
                except asyncio.CancelledError:
                    pass
                return Response(status_code=499)
            result = await synth_task
        finally:
            if disconnect_task is not None and not disconnect_task.done():
                disconnect_task.cancel()
                try:
                    await disconnect_task
                except (asyncio.CancelledError, Exception):  # noqa: BLE001
                    pass
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Neural TTS synthesis failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Neural TTS synthesis failed. Please try again.",
        ) from exc

    if hasattr(result, "to_dict"):
        return result.to_dict()
    return dict(result)


def _serve_tts_audio_file(cache_key: str, deps: dict[str, Any]) -> FileResponse:
    if not CACHE_KEY_RE.fullmatch(cache_key):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid TTS cache key.",
        )
    cache_dir = deps.get("cache_dir", DEFAULT_CACHE_DIR)
    audio_path = get_cached_audio_path(cache_key=cache_key, cache_dir=cache_dir)
    if audio_path is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"TTS audio '{cache_key}' not found.",
        )
    ext = audio_path.suffix.lower()
    media_type = "audio/wav" if ext == ".wav" else "audio/mpeg"
    return FileResponse(path=audio_path, media_type=media_type, filename=f"{cache_key}{ext}")


@app.get("/api/v1/tts/audio/{cache_key}.mp3")
def get_tts_audio(
    cache_key: str,
    deps: dict[str, Any] = Depends(get_tts_dependencies),
) -> FileResponse:
    """Serve a cached synthesized audio file validated against a strict hex cache key."""
    return _serve_tts_audio_file(cache_key, deps)


@app.get("/api/v1/tts/audio/{cache_key}.wav")
def get_tts_audio_wav(
    cache_key: str,
    deps: dict[str, Any] = Depends(get_tts_dependencies),
) -> FileResponse:
    """Serve a cached synthesized WAV audio file validated against a strict hex cache key."""
    return _serve_tts_audio_file(cache_key, deps)


@app.post("/api/v1/tts/export-page")
async def export_page_audio_endpoint(
    payload: TtsExportRequest,
    deps: dict[str, Any] = Depends(get_tts_dependencies),
) -> FileResponse:
    """Synthesize a passage or full page and return it as a downloadable offline MP3."""
    text = _apply_pronunciation_map(payload.text.strip(), payload.pronunciation_map)
    if not text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Text must not be empty.",
        )
    synth_fn = deps.get("synthesize_fn", synthesize_speech_async)
    cache_dir = deps.get("cache_dir", DEFAULT_CACHE_DIR)
    try:
        result = await synth_fn(
            text=text,
            lang=payload.lang,
            voice=payload.voice,
            rate=payload.rate,
            cache_dir=cache_dir,
            skip_timestamps=True,
        )
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).exception("Audio export failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Audio export failed. Please try again.",
        ) from exc

    cache_key = str(
        result.get("cache_key") if isinstance(result, dict) else getattr(result, "cache_key", "") or ""
    )
    audio_path = get_cached_audio_path(cache_key=cache_key, cache_dir=cache_dir)
    if audio_path is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Generated audio file could not be located.",
        )
    from pathlib import Path as _Path
    import re as _re

    actual_ext = audio_path.suffix.lower() if audio_path.suffix.lower() in {".mp3", ".wav"} else ".mp3"
    media_type = "audio/wav" if actual_ext == ".wav" else "audio/mpeg"
    raw_name = _Path(payload.filename.replace("\\", "/")).name or f"stemsense-page{actual_ext}"
    safe_name = "".join(c for c in raw_name if c.isalnum() or c in "-_.")
    safe_name = _re.sub(r"\.{2,}", ".", safe_name).strip("._") or f"stemsense-page{actual_ext}"
    if actual_ext == ".wav" and safe_name.lower().endswith(".mp3"):
        safe_name = safe_name[:-4] + ".wav"
    elif not safe_name.lower().endswith(actual_ext):
        safe_name = f"{safe_name}{actual_ext}"
    return FileResponse(
        path=audio_path,
        media_type=media_type,
        filename=safe_name,
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@app.post("/api/v1/tutor/dictate-math")
async def dictate_math_endpoint(
    payload: DictateMathRequest,
    cfg: Settings = Depends(get_settings),
) -> dict[str, str]:
    """Convert spoken or plain-text math descriptions into clean LaTeX."""
    spoken = payload.spoken_text.strip()
    fallback_latex = _fallback_spoken_to_latex(spoken)

    real_cfg_keys = filter_real_groq_keys(cfg.GROQ_API_KEY, cfg.GROQ_API_KEYS)
    explicit_key = filter_real_groq_keys(cfg.GROQ_API_KEY)[0] if filter_real_groq_keys(cfg.GROQ_API_KEY) else ""
    clients_to_try: list[tuple[str | None, Any]] = []
    if real_cfg_keys:
        pool_keys = (
            available_keys(cfg.GROQ_TUTOR_MODEL, explicit_key=explicit_key or None)
            or get_configured_keys(explicit_key=explicit_key or None)
        )
        clients_to_try = [
            (k, c)
            for k in pool_keys
            if (c := create_async_groq_client(api_key=k, timeout=12.0)) is not None
        ]
    else:
        proxy_client = create_async_groq_client(api_key=None, timeout=12.0, allow_env_keys=False)
        if proxy_client is not None:
            clients_to_try = [(None, proxy_client)]

    if not clients_to_try:
        return {"latex": fallback_latex, "spoken": spoken, "source": "deterministic"}

    prompt = (
        "Convert the following spoken math/physics expression into ONLY raw LaTeX "
        "(no dollar signs, no markdown fences, no explanation).\n"
        f"Input: {spoken}"
    )
    for cur_key, client in clients_to_try:
        try:
            resp = await client.chat.completions.create(
                model=cfg.GROQ_TUTOR_MODEL,
                messages=[{"role": "user", "content": prompt}],
                max_tokens=120,
                temperature=0.0,
            )
            latex = (resp.choices[0].message.content or "").strip()
            latex = latex.replace("$$", "").replace("$", "").replace("```latex", "").replace("```", "").strip()
            if latex:
                return {"latex": latex, "spoken": spoken, "source": "llm"}
        except Exception as exc:  # noqa: BLE001
            if cur_key and is_pool_rotation_error(exc):
                mark_key_error(cur_key, cfg.GROQ_TUTOR_MODEL, exc)
                continue
            break
        finally:
            try:
                await client.close()
            except Exception:  # noqa: BLE001
                pass

    return {"latex": fallback_latex, "spoken": spoken, "source": "deterministic"}


@app.get("/api/v1/crops/{session_id}/{filename}")
def get_crop_image(
    session_id: str,
    filename: str,
    cfg: Settings = Depends(get_settings),
) -> FileResponse:
    """Serve a cropped PNG image generated for an active analysis session."""
    try:
        crop_path = resolve_crop_path(session_id=session_id, filename=filename, settings_obj=cfg)
    except SessionResourceNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    return FileResponse(path=crop_path, media_type="image/png", filename=crop_path.name)


@app.delete("/api/v1/sessions/{session_id}")
def cleanup_session_endpoint(
    session_id: str,
    cfg: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Delete an ephemeral session directory and its temporary PNG crops."""
    try:
        deleted = delete_session(session_id=session_id, settings_obj=cfg)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{session_id}' not found.",
        )
    return {"status": "deleted", "session_id": session_id}
