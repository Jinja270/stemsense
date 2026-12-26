"""Multi-format document ingestion: EPUB, DOCX, PPTX, HTML, Markdown, TXT, and Web URLs."""

from __future__ import annotations

import base64
import html
import io
import mimetypes
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

SUPPORTED_MULTI_EXTS = {".epub", ".docx", ".pptx", ".html", ".htm", ".md", ".txt"}


class _ReadableHtmlParser(HTMLParser):
    """Extract clean readable headings, paragraphs, and list items from HTML/XHTML."""

    _SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer"}
    _BLOCK_TAGS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "pre", "tr", "dt", "dd"}

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._cur_tag = ""
        self._cur_buf: list[str] = []
        self.blocks: list[dict[str, str]] = []
        self.title: str = ""
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth += 1
            return
        if t == "title":
            self._in_title = True
            return
        if self._skip_depth == 0 and t in self._BLOCK_TAGS:
            self._flush()
            self._cur_tag = t

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if t == "title":
            self._in_title = False
            return
        if self._skip_depth == 0 and t in self._BLOCK_TAGS:
            self._flush()
            self._cur_tag = ""

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
            return
        if self._skip_depth > 0:
            return
        self._cur_buf.append(data)

    def _flush(self) -> None:
        txt = re.sub(r"\s+", " ", html.unescape("".join(self._cur_buf))).strip()
        self._cur_buf = []
        if txt and len(txt) >= 2:
            kind = "heading" if self._cur_tag in {"h1", "h2", "h3", "h4", "h5", "h6"} else "text"
            self.blocks.append({"kind": kind, "text": txt})

    def finalize(self) -> tuple[str, list[dict[str, str]]]:
        self._flush()
        return self.title.strip(), self.blocks


def _chunk_blocks_into_pages(
    blocks: list[dict[str, str]],
    max_chars_per_page: int = 2400,
    max_blocks_per_page: int = 12,
) -> list[list[dict[str, str]]]:
    if not blocks:
        return [[{"kind": "text", "text": "No readable text found in document."}]]
    pages: list[list[dict[str, str]]] = []
    cur: list[dict[str, str]] = []
    cur_chars = 0
    for b in blocks:
        b_len = len(b.get("text", ""))
        if cur and (cur_chars + b_len > max_chars_per_page or len(cur) >= max_blocks_per_page):
            pages.append(cur)
            cur = []
            cur_chars = 0
        cur.append(b)
        cur_chars += b_len
    if cur:
        pages.append(cur)
    return pages


_MAX_ZIP_TOTAL_BYTES = 20_000_000
_MAX_ZIP_MEMBER_BYTES = 10_000_000


def _read_zip_member_safe(zf: zipfile.ZipFile, member: str, running_total: list[int]) -> bytes:
    info = zf.getinfo(member)
    if info.file_size > _MAX_ZIP_MEMBER_BYTES:
        raise ValueError(f"ZIP entry '{member}' exceeds maximum uncompressed size limit.")
    running_total[0] += info.file_size
    if running_total[0] > _MAX_ZIP_TOTAL_BYTES:
        raise ValueError("Archive uncompressed contents exceed maximum safety limit.")
    raw = zf.read(member)
    if len(raw) > _MAX_ZIP_MEMBER_BYTES:
        raise ValueError(f"ZIP entry '{member}' exceeds maximum uncompressed size limit.")
    return raw


def _extract_epub(data: bytes) -> tuple[str, list[list[dict[str, str]]]]:
    pages: list[list[dict[str, str]]] = []
    title = ""
    total_read = [0]
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        names = zf.namelist()
        opf_path = ""
        if "META-INF/container.xml" in names:
            cxml = ET.fromstring(_read_zip_member_safe(zf, "META-INF/container.xml", total_read))
            rootfile = cxml.find(".//{*}rootfile")
            if rootfile is not None:
                opf_path = rootfile.attrib.get("full-path", "")
        spine_files: list[str] = []
        if opf_path and opf_path in names:
            opf_dir = str(Path(opf_path).parent).replace("\\", "/")
            if opf_dir == ".":
                opf_dir = ""
            opf = ET.fromstring(_read_zip_member_safe(zf, opf_path, total_read))
            t_el = opf.find(".//{*}title")
            if t_el is not None and t_el.text:
                title = t_el.text.strip()
            manifest = {}
            for item in opf.findall(".//{*}manifest/{*}item"):
                iid = item.attrib.get("id", "")
                href = item.attrib.get("href", "")
                if iid and href:
                    full = f"{opf_dir}/{href}".lstrip("/") if opf_dir else href
                    manifest[iid] = full
            for itemref in opf.findall(".//{*}spine/{*}itemref"):
                idref = itemref.attrib.get("idref", "")
                if idref in manifest and manifest[idref] in names:
                    spine_files.append(manifest[idref])
        if not spine_files:
            spine_files = sorted(n for n in names if n.lower().endswith((".xhtml", ".html", ".htm")))
        for sf in spine_files:
            raw_html = _read_zip_member_safe(zf, sf, total_read).decode("utf-8", errors="ignore")
            parser = _ReadableHtmlParser()
            parser.feed(raw_html)
            pt, blks = parser.finalize()
            if not title and pt:
                title = pt
            if blks:
                pages.extend(_chunk_blocks_into_pages(blks))
    return title or "EPUB Book", pages or [[{"kind": "text", "text": "Empty EPUB archive."}]]


def _extract_docx(data: bytes) -> tuple[str, list[list[dict[str, str]]]]:
    blocks: list[dict[str, str]] = []
    total_read = [0]
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        if "word/document.xml" not in zf.namelist():
            return "DOCX Document", [[{"kind": "text", "text": "No word/document.xml found."}]]
        root = ET.fromstring(_read_zip_member_safe(zf, "word/document.xml", total_read))
        ns_w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        for p in root.iter(f"{ns_w}p"):
            texts = [t.text for t in p.iter(f"{ns_w}t") if t.text]
            joined = re.sub(r"\s+", " ", "".join(texts)).strip()
            if not joined:
                continue
            style_el = p.find(f".//{ns_w}pStyle")
            style_val = style_el.attrib.get(f"{ns_w}val", "").lower() if style_el is not None else ""
            kind = "heading" if "heading" in style_val or "title" in style_val else "text"
            blocks.append({"kind": kind, "text": joined})
    title = next((b["text"] for b in blocks if b["kind"] == "heading"), "DOCX Document")
    return title[:120], _chunk_blocks_into_pages(blocks)


def _extract_pptx(data: bytes) -> tuple[str, list[list[dict[str, str]]]]:
    pages: list[list[dict[str, str]]] = []
    total_read = [0]
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        slide_names = sorted(
            (n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
            key=lambda s: int(re.search(r"(\d+)", s).group(1)),  # type: ignore[union-attr]
        )
        ns_a = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
        for idx, sn in enumerate(slide_names, start=1):
            root = ET.fromstring(_read_zip_member_safe(zf, sn, total_read))
            slide_blocks: list[dict[str, str]] = []
            for p_idx, p in enumerate(root.iter(f"{ns_a}p")):
                texts = [t.text for t in p.iter(f"{ns_a}t") if t.text]
                joined = re.sub(r"\s+", " ", "".join(texts)).strip()
                if joined:
                    slide_blocks.append({"kind": "heading" if p_idx == 0 else "text", "text": joined})
            if not slide_blocks:
                slide_blocks.append({"kind": "heading", "text": f"Slide {idx}"})
            pages.append(slide_blocks)
    title = pages[0][0]["text"][:120] if pages and pages[0] else "PPTX Presentation"
    return title, pages or [[{"kind": "text", "text": "No slides found in PPTX."}]]


def _extract_markdown_or_text(data: bytes) -> tuple[str, list[list[dict[str, str]]]]:
    raw = data.decode("utf-8", errors="ignore")
    blocks: list[dict[str, str]] = []
    title = ""
    for line in re.split(r"\r?\n\s*\r?\n", raw):
        cleaned = line.strip()
        if not cleaned:
            continue
        if cleaned.startswith("#"):
            htxt = re.sub(r"^#+\s*", "", cleaned).strip()
            if not title:
                title = htxt
            blocks.append({"kind": "heading", "text": htxt})
        else:
            blocks.append({"kind": "text", "text": re.sub(r"\s+", " ", cleaned)})
    return title or "Text Document", _chunk_blocks_into_pages(blocks)


def _extract_html(data: bytes) -> tuple[str, list[list[dict[str, str]]]]:
    raw = data.decode("utf-8", errors="ignore")
    parser = _ReadableHtmlParser()
    parser.feed(raw)
    title, blocks = parser.finalize()
    return title or "Web Article", _chunk_blocks_into_pages(blocks)


def sanitize_upload_filename(raw_name: str | None, default: str = "document.txt") -> str:
    """Strip directory traversal, path separators, and null bytes from an uploaded filename."""
    cleaned = (raw_name or "").replace("\\", "/").replace("\x00", "")
    base = Path(cleaned).name.replace("..", "").strip(" .")
    if not base or base in {"/", "\\"}:
        return default
    return base


def _extract_archive_images(data: bytes, prefix_hints: tuple[str, ...], limit: int = 8) -> list[dict[str, str]]:
    """Extract embedded raster images from EPUB/DOCX/PPTX ZIP archives as data URLs."""
    images: list[dict[str, str]] = []
    valid_exts = (".png", ".jpg", ".jpeg", ".webp", ".gif")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            for name in sorted(zf.namelist()):
                low = name.lower()
                if not low.endswith(valid_exts):
                    continue
                if prefix_hints and not any(h in low for h in prefix_hints):
                    continue
                info = zf.getinfo(name)
                if info.file_size < 1024 or info.file_size > 2_500_000:
                    continue
                raw = zf.read(name)
                if len(raw) < 1024 or len(raw) > 2_500_000:
                    continue
                mime = mimetypes.guess_type(name)[0] or "image/png"
                b64 = base64.b64encode(raw).decode("ascii")
                images.append(
                    {
                        "name": Path(name).name,
                        "mime": mime,
                        "data_url": f"data:{mime};base64,{b64}",
                    }
                )
                if len(images) >= limit:
                    break
    except zipfile.BadZipFile:
        return []
    return images


def parse_multi_format_bytes(data: bytes, filename: str, lang: str = "en") -> dict[str, Any]:
    """Parse EPUB/DOCX/PPTX/HTML/MD/TXT bytes into a STEMSense DocumentAnalysisResponse dict."""
    filename = sanitize_upload_filename(filename, default="document.txt")
    ext = Path(filename).suffix.lower()
    embedded_images: list[dict[str, str]] = []
    if ext == ".epub":
        title, raw_pages = _extract_epub(data)
        embedded_images = _extract_archive_images(data, ("image", "img", "media"))
    elif ext == ".docx":
        title, raw_pages = _extract_docx(data)
        embedded_images = _extract_archive_images(data, ("word/media/",))
    elif ext == ".pptx":
        title, raw_pages = _extract_pptx(data)
        embedded_images = _extract_archive_images(data, ("ppt/media/",))
    elif ext in {".html", ".htm"}:
        title, raw_pages = _extract_html(data)
    else:
        title, raw_pages = _extract_markdown_or_text(data)

    norm_lang = "hi" if lang.lower().startswith("hi") else "en"
    page_results: list[dict[str, Any]] = []
    for p_idx, p_blocks in enumerate(raw_pages, start=1):
        blocks_out: list[dict[str, Any]] = []
        for b_idx, blk in enumerate(p_blocks):
            txt = blk["text"]
            region_id = f"p{p_idx}_mf_{b_idx}"
            y1 = 80 + b_idx * 160
            blocks_out.append(
                {
                    "block_id": region_id,
                    "region_id": region_id,
                    "page_number": p_idx,
                    "block_type": "text",
                    "order_index": b_idx,
                    "bbox": {"x1": 60, "y1": y1, "x2": 1600, "y2": y1 + 120},
                    "source_crop": None,
                    "crop_url": None,
                    "text": txt,
                    "text_en": txt,
                    "text_hi": txt,
                    "diagram": None,
                    "table": None,
                    "equation": None,
                    "verification": {
                        "tier_passed": 1,
                        "valid_syntax": True,
                        "valid_symbolic": None,
                        "structural_valid": True,
                        "confidence": "high",
                        "warnings_en": [],
                        "warnings_hi": [],
                    },
                }
            )
        # Attach extracted embedded images to page 1 as diagram blocks so they render in the reader
        if p_idx == 1 and embedded_images:
            for i_idx, img in enumerate(embedded_images):
                rid = f"p1_img_{i_idx}"
                blocks_out.append(
                    {
                        "block_id": rid,
                        "region_id": rid,
                        "page_number": 1,
                        "block_type": "diagram",
                        "order_index": len(blocks_out),
                        "bbox": {"x1": 60, "y1": 80 + len(blocks_out) * 160, "x2": 1200, "y2": 580 + len(blocks_out) * 160},
                        "source_crop": {
                            "region_id": rid,
                            "page_number": 1,
                            "block_type": "diagram",
                            "bbox": {"x1": 0, "y1": 0, "x2": 800, "y2": 600},
                            "image_path": img["name"],
                            "image_width": 800,
                            "image_height": 600,
                            "image_base64": img["data_url"].split(",", 1)[1] if "," in img["data_url"] else None,
                            "crop_url": img["data_url"],
                            "order_index": len(blocks_out),
                        },
                        "crop_url": img["data_url"],
                        "text": f"Embedded figure: {img['name']}",
                        "text_en": f"Embedded figure: {img['name']}",
                        "text_hi": f"संलग्न चित्र: {img['name']}",
                        "diagram": {
                            "diagram_type": "other",
                            "title": img["name"],
                            "summary_en": f"Embedded image extracted from {filename}: {img['name']}.",
                            "summary_hi": f"{filename} से निकाला गया संलग्न चित्र: {img['name']}।",
                            "nodes": [{"id": "n0", "label": img["name"], "role": "figure", "description": "Embedded figure"}],
                            "edges": [],
                            "connections": [],
                            "labels": [img["name"]],
                        },
                        "table": None,
                        "equation": None,
                        "verification": {
                            "tier_passed": 1,
                            "valid_syntax": True,
                            "valid_symbolic": None,
                            "structural_valid": True,
                            "confidence": "medium",
                            "warnings_en": [],
                            "warnings_hi": [],
                        },
                    }
                )
        page_results.append(
            {
                "page_number": p_idx,
                "width_px": 1654,
                "height_px": 2339,
                "width": 1654,
                "height": 2339,
                "dpi": 200,
                "clean_page_image_path": "",
                "crops": [],
                "status": "ready",
                "blocks": blocks_out,
                "warnings": [],
            }
        )

    return {
        "session_id": f"mf_{abs(hash(filename + str(len(data)))) % 10_000_000}",
        "document_name": filename or f"{title}{ext}",
        "filename": filename or f"{title}{ext}",
        "title": title,
        "format": ext.lstrip(".") or "txt",
        "language": norm_lang,
        "page_count": len(page_results),
        "total_pages": len(page_results),
        "embedded_images_count": len(embedded_images),
        "processing_ms": 0,
        "pages": page_results,
        "warnings": [],
    }


def _validate_public_url(url: str) -> urllib.parse.ParseResult:
    import ipaddress
    import socket

    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("Only http:// and https:// URLs are supported.")
    host = (parsed.hostname or "").strip().lower()
    if not host or host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"}:
        raise ValueError("Private or localhost URLs are not permitted.")
    # Reject direct private/non-global IP literals (including 172.16/12 and IPv6 fc00::/7, fe80::/10)
    try:
        ip_obj = ipaddress.ip_address(host.strip("[]"))
        if not ip_obj.is_global:
            raise ValueError("Private or localhost URLs are not permitted.")
    except ValueError as exc:
        if "not permitted" in str(exc):
            raise
    # Resolve DNS and ensure every resolved address is globally routable
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve hostname '{host}'.") from exc
    for info in infos:
        sockaddr = info[4]
        ip_str = sockaddr[0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
            if not ip_obj.is_global:
                raise ValueError("Private or localhost URLs are not permitted.")
        except ValueError as exc:
            if "not permitted" in str(exc):
                raise
    return parsed


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        _validate_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_url_html_safe(url: str, timeout_s: float = 12.0, max_bytes: int = 2_000_000) -> tuple[bytes, str]:
    """Fetch a public http/https URL safely (rejects non-http schemes, private/IPv6/DNS-private hosts, and unsafe redirects)."""
    parsed = _validate_public_url(url)
    host = (parsed.hostname or "").lower()
    opener = urllib.request.build_opener(_SafeRedirectHandler())
    req = urllib.request.Request(
        url.strip(),
        headers={"User-Agent": "STEMSense-Accessible-Reader/1.0"},
    )
    with opener.open(req, timeout=timeout_s) as resp:
        raw = resp.read(max_bytes)
        title = Path(parsed.path).name or host
        return raw, f"{title}.html"
