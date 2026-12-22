"""Ingestion pipeline entry points combining normalization, layout detection, and cropping."""

from __future__ import annotations

import asyncio
from pathlib import Path

from api.app.ingest.cropper import export_page_crops
from api.app.ingest.layout import DEFAULT_MODEL_DIR, detect_page_layout
from api.app.ingest.normalize import normalize_document
from api.app.schemas import PageResult


def ingest_document_sync(
    file_bytes: bytes,
    filename: str,
    session_dir: Path | str,
    dpi: int = 300,
    pad_px: int = 30,
    *,
    max_pages: int | None = None,
    page_number: int | None = None,
    model_dir: Path | None = None,
    allow_download: bool = False,
) -> list[PageResult]:
    """Synchronously normalize, detect layout, and export lossless 300-DPI region crops."""
    out_dir = Path(session_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    effective_model_dir = model_dir if model_dir is not None else DEFAULT_MODEL_DIR

    normalized_pages = normalize_document(
        file_bytes=file_bytes,
        filename=filename,
        session_dir=out_dir,
        dpi=dpi,
        max_pages=max_pages,
        page_number=page_number,
    )

    results: list[PageResult] = []
    for norm_page in normalized_pages:
        regions = detect_page_layout(
            norm_page,
            model_dir=effective_model_dir,
            allow_download=allow_download,
        )
        page_result = export_page_crops(
            page=norm_page,
            regions=regions,
            session_dir=out_dir,
            pad_px=pad_px,
        )
        results.append(page_result)
    return results


async def ingest_document(
    file_bytes: bytes,
    filename: str,
    session_dir: Path | str,
    dpi: int = 300,
    pad_px: int = 30,
    *,
    max_pages: int | None = None,
    page_number: int | None = None,
    model_dir: Path | None = None,
    allow_download: bool = False,
) -> list[PageResult]:
    """Async entry point offloading CPU-bound PDF/OpenCV ingestion to a worker thread."""
    return await asyncio.to_thread(
        ingest_document_sync,
        file_bytes,
        filename,
        session_dir,
        dpi,
        pad_px,
        max_pages=max_pages,
        page_number=page_number,
        model_dir=model_dir,
        allow_download=allow_download,
    )
