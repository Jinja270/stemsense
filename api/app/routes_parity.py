"""FastAPI router for parity features: Nemeth/UEB/MathML, BRLTTY/BRF, BANA tactile SVG, multi-format import, auth, sync, annotations, and FTS5 search."""

from __future__ import annotations

from collections import OrderedDict
import copy
from pathlib import Path
import logging
import re
import threading
import time
from typing import Any
import uuid
import xml.etree.ElementTree as ET
import zipfile
import zlib

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

from api.app.accessibility.braille_display import (
    format_braille_cells,
    format_brf_document,
    map_cursor_routing_key,
    probe_brltty,
    send_to_brltty,
)
from api.app.accessibility.math_braille import convert_latex_accessible
from api.app.accessibility.tactile_svg import generate_bana_tactile_svg
from api.app.ingest.multi_format import (
    SUPPORTED_MULTI_EXTS,
    fetch_url_html_safe,
    parse_multi_format_bytes,
    sanitize_upload_filename,
)
from api.app.storage.db import (
    backup_database,
    build_study_guide_markdown,
    confirm_password_reset,
    create_annotation,
    delete_annotation,
    get_preferences,
    get_user_by_token,
    index_document_pages,
    list_annotations,
    login_user,
    logout_token,
    register_user,
    request_password_reset,
    save_preferences,
    search_multi_chapter,
    update_annotation,
)

router = APIRouter(tags=["accessibility-parity"])

MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024  # 50 MB hard cap
_IMPORTED_DOC_TTL_SECONDS = 3600.0
_IMPORTED_DOC_MAX_ITEMS = 50
_IMPORTED_DOC_LOCK = threading.Lock()
_IMPORTED_DOC_CACHE: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
_IMPORT_ID_RE = re.compile(r"^[a-f0-9]{16,64}$")


async def read_upload_bounded(
    upload: UploadFile,
    max_bytes: int,
    *,
    label: str = "Uploaded file",
) -> bytes:
    """Stream an UploadFile in 64 KB chunks and raise HTTP 413 if it exceeds max_bytes."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(64 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            limit_mb = max_bytes // (1024 * 1024)
            raise HTTPException(
                status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
                detail=f"{label} exceeds the {limit_mb} MB limit.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _prune_imported_docs_locked(now: float) -> None:
    expired = [k for k, (ts, _) in _IMPORTED_DOC_CACHE.items() if (now - ts) >= _IMPORTED_DOC_TTL_SECONDS]
    for k in expired:
        _IMPORTED_DOC_CACHE.pop(k, None)


def _store_imported_doc(doc: dict[str, Any]) -> str:
    now = time.monotonic()
    import_id = uuid.uuid4().hex
    stored = copy.deepcopy(doc)
    stored["import_id"] = import_id
    with _IMPORTED_DOC_LOCK:
        _prune_imported_docs_locked(now)
        while len(_IMPORTED_DOC_CACHE) >= _IMPORTED_DOC_MAX_ITEMS:
            _IMPORTED_DOC_CACHE.popitem(last=False)
        _IMPORTED_DOC_CACHE[import_id] = (now, stored)
    return import_id


def _get_imported_doc(import_id: str) -> dict[str, Any] | None:
    if not _IMPORT_ID_RE.fullmatch(import_id):
        return None
    now = time.monotonic()
    with _IMPORTED_DOC_LOCK:
        _prune_imported_docs_locked(now)
        entry = _IMPORTED_DOC_CACHE.get(import_id)
        if entry is None:
            return None
        return copy.deepcopy(entry[1])


def _extract_bearer(authorization: str | None) -> str:
    if not authorization:
        return ""
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return authorization.strip()


def _require_user(authorization: str | None) -> dict[str, Any]:
    token = _extract_bearer(authorization)
    user = get_user_by_token(token)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return user


# --- Request models ---


class MathConvertRequest(BaseModel):
    latex: str = Field(..., min_length=1, max_length=2000)
    lang: str = Field(default="en")
    verbosity: str = Field(default="verbose")


class BrailleRouteRequest(BaseModel):
    text: str = Field(..., max_length=4000)
    cell_index: int = Field(..., ge=0)
    offset: int = Field(default=0, ge=0)


class PasswordResetRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=200)


class PasswordResetConfirmRequest(BaseModel):
    reset_token: str = Field(..., min_length=8, max_length=200)
    new_password: str = Field(..., min_length=6, max_length=200)


class BrailleSendRequest(BaseModel):
    text: str = Field(..., max_length=4000)
    cell_width: int = Field(default=40, ge=8, le=80)
    offset: int = Field(default=0, ge=0)
    push_hardware: bool = Field(default=False)


class BrfExportRequest(BaseModel):
    title: str = Field(default="STEMSense Export", max_length=200)
    paragraphs: list[str] = Field(default_factory=list)
    line_width: int = Field(default=40, ge=20, le=42)
    lines_per_page: int = Field(default=25, ge=10, le=30)
    filename: str = Field(default="stemsense-braille.brf", max_length=120)


class TactileSvgRequest(BaseModel):
    title: str = Field(default="STEM Diagram", max_length=200)
    labels: list[str] = Field(default_factory=list)
    edges: list[list[str]] = Field(default_factory=list)
    page_size: str = Field(default="11x11.5")
    paper_size: str | None = Field(default=None)
    include_dot_grid: bool = Field(default=False)
    include_braille_legend: bool = Field(default=True)
    image_data_url: str | None = Field(default=None)


class ImportUrlRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=2000)
    lang: str = Field(default="en")


class ImportHtmlRequest(BaseModel):
    title: str = Field(default="Web Article", max_length=200)
    url: str = Field(default="", max_length=2000)
    html: str = Field(..., min_length=1, max_length=2_000_000)
    lang: str = Field(default="en")


class AuthRegisterRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=200)
    password: str = Field(..., min_length=6, max_length=200)
    display_name: str = Field(default="", max_length=120)


class AuthLoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=200)
    password: str = Field(..., min_length=1, max_length=200)


class PrefsUpdateRequest(BaseModel):
    preferences: dict[str, Any] = Field(default_factory=dict)


class AnnotationCreateRequest(BaseModel):
    doc_id: str = Field(..., min_length=1, max_length=200)
    doc_title: str = Field(default="", max_length=250)
    page_number: int = Field(..., ge=1)
    block_id: str = Field(..., min_length=1, max_length=200)
    kind: str = Field(default="note")
    color: str = Field(default="amber", max_length=32)
    quote: str = Field(default="", max_length=4000)
    note_text: str = Field(default="", max_length=4000)


class AnnotationUpdateRequest(BaseModel):
    note_text: str | None = Field(default=None, max_length=4000)
    color: str | None = Field(default=None, max_length=32)


class SearchIndexEntry(BaseModel):
    page_number: int = Field(..., ge=1)
    block_id: str = Field(default="")
    block_type: str = Field(default="text")
    content: str = Field(..., min_length=1)


class SearchIndexRequest(BaseModel):
    doc_id: str = Field(..., min_length=1, max_length=200)
    doc_title: str = Field(..., min_length=1, max_length=250)
    entries: list[SearchIndexEntry] = Field(default_factory=list)


# --- Item 2: Math Braille & MathML ---


@router.post("/api/v1/accessibility/math/convert")
def api_math_convert(payload: MathConvertRequest) -> dict[str, Any]:
    return convert_latex_accessible(payload.latex, lang=payload.lang, verbosity=payload.verbosity)


@router.post("/api/v1/accessibility/braille-display/route")
def api_braille_route(payload: BrailleRouteRequest) -> dict[str, Any]:
    return map_cursor_routing_key(payload.text, cell_index=payload.cell_index, offset=payload.offset)


# --- Item 5: Braille Display / BRLTTY / BRF ---


@router.get("/api/v1/accessibility/braille-display/status")
def api_braille_display_status() -> dict[str, Any]:
    return probe_brltty()


@router.post("/api/v1/accessibility/braille-display/send")
def api_braille_display_send(payload: BrailleSendRequest) -> dict[str, Any]:
    if payload.push_hardware:
        return send_to_brltty(payload.text, cell_width=payload.cell_width)
    return {
        "sent_to_hardware": False,
        "display": format_braille_cells(payload.text, cell_width=payload.cell_width, offset=payload.offset),
    }


@router.post("/api/v1/accessibility/export-brf")
def api_export_brf(payload: BrfExportRequest) -> Response:
    brf_text = format_brf_document(
        title=payload.title,
        paragraphs=payload.paragraphs,
        line_width=payload.line_width,
        lines_per_page=payload.lines_per_page,
    )
    raw_name = Path(payload.filename.replace("\\", "/")).name or "stemsense-braille.brf"
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", raw_name)
    safe_name = re.sub(r"\.{2,}", ".", safe_name).strip("._") or "stemsense-braille.brf"
    if not safe_name.lower().endswith(".brf"):
        safe_name += ".brf"
    return Response(
        content=brf_text.encode("ascii", errors="replace"),
        media_type="text/plain; charset=ascii",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


# --- Item 7: BANA Tactile SVG ---


@router.post("/api/v1/accessibility/tactile-svg")
def api_tactile_svg(payload: TactileSvgRequest) -> dict[str, Any]:
    edge_pairs = [(e[0], e[1]) for e in payload.edges if len(e) >= 2]
    return generate_bana_tactile_svg(
        title=payload.title,
        labels=payload.labels,
        edges=edge_pairs,
        page_size=payload.page_size,
        paper_size=payload.paper_size,
        include_dot_grid=payload.include_dot_grid,
        include_braille_legend=payload.include_braille_legend,
        image_data_url=payload.image_data_url,
    )


# --- Item 4: Multi-Format Ingestion & Web Importer ---


@router.post("/api/v1/sessions/import-file")
async def api_import_multi_format(
    file: UploadFile = File(...),
    lang: str = Form(default="en"),
) -> dict[str, Any]:
    filename = sanitize_upload_filename(file.filename, default="document.txt")
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_MULTI_EXTS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported format '{ext}'. Supported: {', '.join(sorted(SUPPORTED_MULTI_EXTS))}",
        )
    data = await read_upload_bounded(file, MAX_IMPORT_FILE_BYTES, label="Uploaded file")
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    try:
        doc = parse_multi_format_bytes(data, filename=filename, lang=lang)
    except (
        zipfile.BadZipFile,
        zipfile.LargeZipFile,
        zlib.error,
        RuntimeError,
        ET.ParseError,
        KeyError,
        OSError,
        UnicodeDecodeError,
        ValueError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not parse uploaded file. The document may be corrupted or invalid.",
        ) from exc
    # Automatically index in FTS5 multi-chapter search
    entries = []
    for p in doc.get("pages", []):
        for b in p.get("blocks", []):
            if b.get("text"):
                entries.append(
                    {
                        "page_number": p["page_number"],
                        "block_id": b["region_id"],
                        "block_type": b["block_type"],
                        "content": b["text"],
                    }
                )
    index_document_pages(doc["document_name"], doc["title"], entries)
    doc["import_id"] = _store_imported_doc(doc)
    return doc


@router.get("/api/v1/sessions/imported/{import_id}")
def api_get_imported_doc(import_id: str) -> dict[str, Any]:
    """Retrieve a previously imported HTML document from the bounded TTL cache."""
    doc = _get_imported_doc(import_id)
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Imported document not found or expired.",
        )
    return doc


@router.post("/api/v1/sessions/import-url")
def api_import_url(payload: ImportUrlRequest) -> dict[str, Any]:
    try:
        raw, fname = fetch_url_html_safe(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logging.getLogger(__name__).warning("URL import fetch failed: %s", exc)
        raise HTTPException(status_code=502, detail="Could not fetch URL.") from exc
    try:
        doc = parse_multi_format_bytes(raw, filename=fname, lang=payload.lang)
    except (
        zipfile.BadZipFile,
        zipfile.LargeZipFile,
        zlib.error,
        RuntimeError,
        ET.ParseError,
        KeyError,
        OSError,
        UnicodeDecodeError,
        ValueError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not parse fetched document content.",
        ) from exc
    doc["source_url"] = payload.url
    entries = [
        {"page_number": p["page_number"], "block_id": b["region_id"], "block_type": b["block_type"], "content": b["text"]}
        for p in doc.get("pages", [])
        for b in p.get("blocks", [])
        if b.get("text")
    ]
    index_document_pages(doc["document_name"], doc["title"], entries)
    doc["import_id"] = _store_imported_doc(doc)
    return doc


@router.get("/api/v1/sessions/imported/{import_id}")
def api_get_imported_doc(import_id: str) -> dict[str, Any]:
    """Retrieve a previously imported HTML document from the bounded TTL cache."""
    doc = _get_imported_doc(import_id)
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Imported document not found or expired.",
        )
    return doc


@router.post("/api/v1/sessions/import-html")
def api_import_html(payload: ImportHtmlRequest) -> dict[str, Any]:
    safe_stem = sanitize_upload_filename(payload.title[:48].strip().replace(" ", "_"), default="web_article")
    safe_name = f"{safe_stem}.html"
    try:
        doc = parse_multi_format_bytes(payload.html.encode("utf-8"), filename=safe_name, lang=payload.lang)
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not parse HTML content.",
        ) from exc
    doc["title"] = payload.title
    if payload.url:
        doc["source_url"] = payload.url
    entries = [
        {"page_number": p["page_number"], "block_id": b["region_id"], "block_type": b["block_type"], "content": b["text"]}
        for p in doc.get("pages", [])
        for b in p.get("blocks", [])
        if b.get("text")
    ]
    index_document_pages(doc["document_name"], doc["title"], entries)
    doc["import_id"] = _store_imported_doc(doc)
    return doc


@router.get("/api/v1/sessions/imported/{import_id}")
def api_get_imported_doc(import_id: str) -> dict[str, Any]:
    """Retrieve a previously imported HTML document from the bounded TTL cache."""
    doc = _get_imported_doc(import_id)
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Imported document not found or expired.",
        )
    return doc


# --- Item 6: Auth, Sync, Annotations, Study Guide & Multi-Chapter FTS5 Search ---


@router.post("/api/v1/auth/register")
def api_auth_register(payload: AuthRegisterRequest) -> dict[str, Any]:
    try:
        return register_user(payload.email, payload.password, payload.display_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/v1/auth/login")
def api_auth_login(payload: AuthLoginRequest) -> dict[str, Any]:
    try:
        return login_user(payload.email, payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


@router.post("/api/v1/auth/logout")
def api_auth_logout(authorization: str | None = Header(default=None)) -> dict[str, bool]:
    logout_token(_extract_bearer(authorization))
    return {"ok": True}


@router.post("/api/v1/auth/request-reset")
def api_auth_request_reset(payload: PasswordResetRequest) -> dict[str, Any]:
    # Never expose plaintext reset tokens over HTTP; deliver out-of-band in production.
    request_password_reset(payload.email)
    return {"ok": True}


@router.post("/api/v1/auth/confirm-reset")
def api_auth_confirm_reset(payload: PasswordResetConfirmRequest) -> dict[str, bool]:
    try:
        return {"ok": confirm_password_reset(payload.reset_token, payload.new_password)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/v1/storage/backup")
def api_storage_backup(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _require_user(authorization)
    return backup_database()


@router.get("/api/v1/auth/me")
def api_auth_me(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return {"user": _require_user(authorization)}


@router.get("/api/v1/sync/preferences")
def api_get_prefs(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = _require_user(authorization)
    return get_preferences(user["id"])


@router.put("/api/v1/sync/preferences")
def api_put_prefs(payload: PrefsUpdateRequest, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = _require_user(authorization)
    return save_preferences(user["id"], payload.preferences)


@router.get("/api/v1/annotations")
def api_list_annotations(
    doc_id: str | None = Query(default=None),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    user = _require_user(authorization)
    return {"annotations": list_annotations(user["id"], doc_id=doc_id)}


@router.post("/api/v1/annotations")
def api_create_annotation(
    payload: AnnotationCreateRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    user = _require_user(authorization)
    ann = create_annotation(
        user_id=user["id"],
        doc_id=payload.doc_id,
        doc_title=payload.doc_title,
        page_number=payload.page_number,
        block_id=payload.block_id,
        kind=payload.kind,
        color=payload.color,
        quote=payload.quote,
        note_text=payload.note_text,
    )
    return {"annotation": ann}


@router.patch("/api/v1/annotations/{annotation_id}")
def api_update_annotation(
    annotation_id: str,
    payload: AnnotationUpdateRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    user = _require_user(authorization)
    updated = update_annotation(user["id"], annotation_id, note_text=payload.note_text, color=payload.color)
    if updated is None:
        raise HTTPException(status_code=404, detail="Annotation not found.")
    return {"annotation": updated}


@router.delete("/api/v1/annotations/{annotation_id}")
def api_delete_annotation(
    annotation_id: str,
    authorization: str | None = Header(default=None),
) -> dict[str, bool]:
    user = _require_user(authorization)
    ok = delete_annotation(user["id"], annotation_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Annotation not found.")
    return {"deleted": True}


@router.get("/api/v1/study-guide/{doc_id}")
def api_study_guide(
    doc_id: str,
    authorization: str | None = Header(default=None),
) -> PlainTextResponse:
    user = _require_user(authorization)
    md = build_study_guide_markdown(user["id"], doc_id)
    safe_stem = re.sub(r"[^A-Za-z0-9._-]", "_", Path(doc_id).stem) or "document"
    return PlainTextResponse(
        content=md,
        headers={"Content-Disposition": f'attachment; filename="study-guide-{safe_stem}.md"'},
    )


@router.post("/api/v1/search/index")
def api_search_index(payload: SearchIndexRequest) -> dict[str, Any]:
    count = index_document_pages(
        doc_id=payload.doc_id,
        doc_title=payload.doc_title,
        entries=[e.model_dump() for e in payload.entries],
    )
    return {"doc_id": payload.doc_id, "indexed_entries": count}


@router.post("/api/v1/search/index-ncert")
def api_search_index_ncert() -> dict[str, Any]:
    import pymupdf

    ncert_root = Path(__file__).resolve().parent.parent.parent / "data" / "ncert"
    if not ncert_root.exists():
        return {"indexed_docs": 0, "indexed_entries": 0}
    docs = 0
    total_entries = 0
    for pdf_path in sorted(ncert_root.rglob("*.pdf")):
        entries = []
        with pymupdf.open(str(pdf_path)) as doc:
            for idx in range(len(doc)):
                txt = doc[idx].get_text("text").strip()
                if txt:
                    entries.append(
                        {
                            "page_number": idx + 1,
                            "block_id": f"p{idx + 1}_text",
                            "block_type": "text",
                            "content": txt,
                        }
                    )
        total_entries += index_document_pages(pdf_path.name, pdf_path.stem.replace("_", " ").title(), entries)
        docs += 1
    return {"indexed_docs": docs, "indexed_entries": total_entries}


@router.get("/api/v1/search")
def api_search(
    q: str = Query(..., min_length=1, max_length=200),
    doc_id: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
) -> dict[str, Any]:
    return {"query": q, "results": search_multi_chapter(q, doc_id=doc_id, limit=limit)}


class OpenLibraryPdfRequest(BaseModel):
    doc_id: str = Field(..., min_length=1, max_length=200)
    page_number: int = Field(default=1, ge=1)


def _find_library_pdf(doc_id: str) -> Path | None:
    safe_name = Path(doc_id).name
    if not safe_name.lower().endswith(".pdf"):
        return None
    ncert_root = (Path(__file__).resolve().parent.parent.parent / "data" / "ncert").resolve()
    if not ncert_root.exists():
        return None
    for pdf_path in ncert_root.rglob("*.pdf"):
        if pdf_path.name == safe_name and pdf_path.resolve().is_relative_to(ncert_root):
            return pdf_path
    return None


_NCERT_CLASS_MAP = {"i": "Class 9", "j": "Class 10", "k": "Class 11", "l": "Class 12"}
_NCERT_SUBJ_MAP = {
    "mh": "Maths",
    "ph": "Physics",
    "ch": "Chemistry",
    "bo": "Biology",
    "sc": "Science",
    "ss": "Social Science",
    "ec": "Economics",
}
_NCERT_CODE_RE = re.compile(r"^([ijkl])e([a-z]{2})(\d)(\d{2})$", re.IGNORECASE)


def _humanize_catalog_title(stem: str, fallback_class: str, fallback_subject: str) -> tuple[str, str, str]:
    m = _NCERT_CODE_RE.match(stem.strip())
    if m:
        cls = _NCERT_CLASS_MAP.get(m.group(1).lower(), fallback_class)
        subj = _NCERT_SUBJ_MAP.get(m.group(2).lower(), fallback_subject)
        ch = int(m.group(4))
        return f"{cls} {subj} · Ch {ch}", cls, subj
    cleaned = re.sub(r"_[ijkl]e[a-z]{2}\d{3}$", "", stem, flags=re.IGNORECASE)
    cleaned = cleaned.replace("_", " ").strip()
    cleaned = re.sub(r"\bch(\d+)\b", r"· Ch \1", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\bclass(\d+)\b", r"Class \1", cleaned, flags=re.IGNORECASE)
    title = " ".join(w.title() if not w.startswith("·") and w.lower() != "ch" else w for w in cleaned.split())
    title = title.replace(" · Ch ", " · Ch ").replace("  ", " ").strip()
    return (title or stem.upper()), fallback_class, fallback_subject


@router.get("/api/v1/library/catalog")
def api_library_catalog() -> dict[str, Any]:
    ncert_root = Path(__file__).resolve().parent.parent.parent / "data" / "ncert" / "en"
    if not ncert_root.exists():
        return {"items": [], "total": 0}
    items: list[dict[str, Any]] = []
    for pdf_path in sorted(ncert_root.rglob("*.pdf")):
        rel = pdf_path.relative_to(ncert_root)
        parts = rel.parts
        raw_class = parts[0].replace("class", "Class ") if len(parts) >= 2 and parts[0].startswith("class") else "NCERT"
        raw_subj = parts[1].title() if len(parts) >= 3 else "Science"
        human_title, class_level, subject = _humanize_catalog_title(pdf_path.stem, raw_class, raw_subj)
        items.append(
            {
                "doc_id": pdf_path.name,
                "filename": pdf_path.name,
                "title": human_title,
                "class_level": class_level,
                "subject": subject,
                "size_kb": pdf_path.stat().st_size // 1024,
            }
        )
    return {"items": items, "total": len(items)}


@router.post("/api/v1/sessions/open-library-pdf")
def api_open_library_pdf(payload: OpenLibraryPdfRequest) -> dict[str, Any]:
    from api.app.config import get_settings
    from api.app.pipeline import create_book_session

    pdf_path = _find_library_pdf(payload.doc_id)
    if pdf_path is None:
        raise HTTPException(status_code=404, detail=f"Library PDF '{payload.doc_id}' not found.")
    cfg = get_settings()
    session_info = create_book_session(pdf_path.read_bytes(), pdf_path.name, settings_obj=cfg)
    total = int(session_info.get("total_pages", session_info.get("page_count", 1)))
    session_info["page_count"] = total
    session_info["requested_page"] = max(1, min(total, payload.page_number))
    return session_info
