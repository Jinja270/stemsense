"""Physical refreshable Braille display bridge (BRLTTY/BrlAPI probe, liblouis auto-detect, 40x25 BRF)."""

from __future__ import annotations

import socket
import struct
from typing import Any

from api.app.accessibility.math_braille import text_to_grade1_braille, unicode_braille_to_brf

BRLAPI_DEFAULT_HOST = "127.0.0.1"
BRLAPI_DEFAULT_PORT = 4101
BRLAPI_PROTOCOL_VERSION = 8
BRLAPI_PACKET_AUTH = 0x00000061  # 'a'
BRLAPI_AUTH_KEY = 0x00000002


def _detect_liblouis() -> dict[str, Any]:
    try:
        import louis  # type: ignore[import-not-found]

        return {"available": True, "version": getattr(louis, "version", lambda: "unknown")()}
    except Exception:
        return {"available": False, "version": None}


def probe_brltty(host: str = BRLAPI_DEFAULT_HOST, port: int = BRLAPI_DEFAULT_PORT, timeout_s: float = 0.35) -> dict[str, Any]:
    """Probe a running BRLTTY/BrlAPI daemon over local TCP."""
    louis_info = _detect_liblouis()
    try:
        with socket.create_connection((host, port), timeout=timeout_s) as sock:
            sock.settimeout(timeout_s)
            # BrlAPI GetVersion packet header: size(4) + type(4)='v'
            hdr = struct.pack(">II", 0, 0x00000076)
            sock.sendall(hdr)
            raw = sock.recv(64)
            return {
                "connected": True,
                "host": host,
                "port": port,
                "protocol_response_bytes": len(raw),
                "liblouis": louis_info,
                "driver_mode": "brltty_brlapi",
                "message": "BRLTTY/BrlAPI daemon responded on local port 4101.",
            }
    except OSError:
        return {
            "connected": False,
            "host": host,
            "port": port,
            "protocol_response_bytes": 0,
            "liblouis": louis_info,
            "driver_mode": "virtual_preview_and_web_serial",
            "message": (
                "No local BRLTTY daemon detected on 127.0.0.1:4101. "
                "Use the live 40-cell preview, Chrome/Edge Web Serial/HID connect, or download a 40x25 .brf file."
            ),
        }


def _grade2_contract_ueb(text: str) -> str:
    """Built-in UEB Grade-2 contracted English Braille (whole-word & strong group signs) when liblouis is absent."""
    import re as _re

    whole_word = {
        "but": "\u2803", "can": "\u2809", "do": "\u2819", "every": "\u2811", "from": "\u280b",
        "go": "\u281b", "have": "\u2813", "just": "\u281a", "knowledge": "\u2805", "like": "\u2807",
        "more": "\u280d", "not": "\u281d", "people": "\u280f", "quite": "\u281f", "rather": "\u2817",
        "so": "\u280e", "that": "\u281e", "us": "\u2825", "very": "\u2827", "will": "\u283a",
        "it": "\u282d", "you": "\u283d", "as": "\u2835",
        "and": "\u282f", "for": "\u283f", "of": "\u2837", "the": "\u282e", "with": "\u283e",
    }
    group_signs = [
        ("ing", "\u282c"), ("ch", "\u2821"), ("sh", "\u2829"), ("th", "\u2839"),
        ("wh", "\u2831"), ("ou", "\u2833"), ("ow", "\u282a"), ("st", "\u280c"),
        ("ar", "\u281c"), ("er", "\u283b"), ("ed", "\u282b"), ("en", "\u2822"), ("in", "\u2814"),
    ]
    tokens = _re.split(r"(\s+)", text)
    out: list[str] = []
    for tok in tokens:
        if not tok or tok.isspace():
            out.append(tok)
            continue
        m = _re.match(r"^([^A-Za-z]*)([A-Za-z]+)([^A-Za-z]*)$", tok)
        if not m:
            out.append(text_to_grade1_braille(tok))
            continue
        pre, word, post = m.groups()
        low = word.lower()
        cap = "\u2820" if word[0].isupper() else ""
        if low in whole_word:
            out.append(text_to_grade1_braille(pre) + cap + whole_word[low] + text_to_grade1_braille(post))
            continue
        # Apply part-word group signs
        res = low
        markers: dict[str, str] = {}
        for i, (pat, uni) in enumerate(group_signs):
            if pat in res:
                ph = f"\u0001{i}\u0002"
                res = res.replace(pat, ph)
                markers[ph] = uni
        rendered = []
        idx = 0
        while idx < len(res):
            if res[idx] == "\u0001":
                end = res.find("\u0002", idx)
                if end > idx:
                    rendered.append(markers.get(res[idx : end + 1], ""))
                    idx = end + 1
                    continue
            rendered.append(text_to_grade1_braille(res[idx]))
            idx += 1
        out.append(text_to_grade1_braille(pre) + cap + "".join(rendered) + text_to_grade1_braille(post))
    return "".join(out)


def _find_brlapi_key() -> bytes | None:
    """Locate optional local BrlAPI auth key (brlapi.key) for authenticated hardware display writes."""
    from pathlib import Path

    candidates = [
        Path("/etc/brlapi.key"),
        Path.home() / ".brlapi.key",
        Path("C:/ProgramData/brltty/brlapi.key"),
    ]
    for c in candidates:
        try:
            if c.exists() and c.is_file():
                return c.read_bytes().strip()
        except OSError:
            continue
    return None


# NIEPVD Standard Bharati Braille Unicode cell map for Devanagari (Grade-1 phonetic mapping).
_BHARATI_DEVANAGARI_MAP: dict[str, str] = {
    "अ": "⠁", "आ": "⠜", "इ": "⠊", "ई": "⠔", "उ": "⠥", "ऊ": "⠳", "ऋ": "⠐⠗",
    "ए": "⠑", "ऐ": "⠌", "ओ": "⠕", "औ": "⠪", "अं": "⠰", "अः": "⠠",
    "ा": "⠜", "ि": "⠊", "ी": "⠔", "ु": "⠥", "ू": "⠳", "ृ": "⠐⠗",
    "े": "⠑", "ै": "⠌", "ो": "⠕", "ौ": "⠪", "ं": "⠰", "ः": "⠠", "ँ": "⠈",
    "्": "⠈",
    "क": "⠅", "ख": "⠨", "ग": "⠛", "घ": "⠣", "ङ": "⠬",
    "च": "⠉", "छ": "⠡", "ज": "⠚", "झ": "⠴", "ञ": "⠒",
    "ट": "⠾", "ठ": "⠺", "ड": "⠫", "ढ": "⠿", "ण": "⠼",
    "त": "⠞", "थ": "⠹", "द": "⠙", "ध": "⠮", "न": "⠝",
    "प": "⠏", "फ": "⠖", "ब": "⠃", "भ": "⠘", "म": "⠍",
    "य": "⠽", "र": "⠗", "ल": "⠇", "व": "⠧", "ळ": "⠸",
    "श": "⠩", "ष": "⠯", "स": "⠎", "ह": "⠓",
    "क्ष": "⠅⠈⠯", "त्र": "⠞⠈⠗", "ज्ञ": "⠚⠈⠒",
    "।": "⠲", "॥": "⠲⠲",
    "०": "⠼⠚", "१": "⠼⠁", "२": "⠼⠃", "३": "⠼⠉", "४": "⠼⠙",
    "५": "⠼⠑", "६": "⠼⠋", "७": "⠼⠛", "८": "⠼⠓", "९": "⠼⠊",
}


def _has_devanagari(text: str) -> bool:
    return any("\u0900" <= ch <= "\u097f" for ch in text)


def text_to_bharati_braille(text: str) -> str:
    """Convert Devanagari Hindi text (mixed with Latin/digits) to NIEPVD Bharati Braille Unicode."""
    out: list[str] = []
    for ch in text:
        if ch in _BHARATI_DEVANAGARI_MAP:
            out.append(_BHARATI_DEVANAGARI_MAP[ch])
        elif "\u0900" <= ch <= "\u097f":
            continue
        else:
            out.append(text_to_grade1_braille(ch))
    return "".join(out)


def translate_text_braille(text: str, use_liblouis: bool = True, grade: int = 2) -> dict[str, str]:
    """Translate text using liblouis (if installed), Bharati Braille for Devanagari, or UEB Grade-2/1."""
    is_hi = _has_devanagari(text)
    if use_liblouis:
        try:
            import louis  # type: ignore[import-not-found]

            if is_hi:
                tables = ["hi-in-g1.ctb"]
                brf = louis.translateString(tables, text)
                uni = text_to_bharati_braille(text)
                return {"translator": "liblouis:hi-in-g1", "unicode": uni, "brf": brf}
            tables = ["en-ueb-g2.ctb", "en-us-g1.ctb"] if grade == 2 else ["en-us-g1.ctb"]
            brf = louis.translateString(tables, text)
            uni = _grade2_contract_ueb(text) if grade == 2 else text_to_grade1_braille(text)
            return {"translator": f"liblouis:en-ueb-g{grade}", "unicode": uni, "brf": brf}
        except Exception:
            pass
    if is_hi:
        uni = text_to_bharati_braille(text)
        return {"translator": "stemsense:bharati-hi-g1", "unicode": uni, "brf": unicode_braille_to_brf(uni)}
    if grade == 2:
        uni = _grade2_contract_ueb(text)
        return {"translator": "stemsense:ueb-g2-builtin", "unicode": uni, "brf": unicode_braille_to_brf(uni)}
    uni = text_to_grade1_braille(text)
    return {"translator": "stemsense:ueb-g1", "unicode": uni, "brf": unicode_braille_to_brf(uni)}


def map_cursor_routing_key(text: str, cell_index: int, offset: int = 0) -> dict[str, Any]:
    """Map a physical refreshable Braille display routing button press back to the source word/char index."""
    safe_idx = max(0, offset + max(0, cell_index))
    words = text.split()
    char_pos = min(len(text), safe_idx)
    running = 0
    matched_word_idx = 0
    matched_word = words[0] if words else ""
    for wi, w in enumerate(words):
        end = running + len(w)
        if char_pos <= end:
            matched_word_idx = wi
            matched_word = w
            break
        running = end + 1
    return {
        "cell_index": cell_index,
        "offset": offset,
        "source_char_index": char_pos,
        "word_index": matched_word_idx,
        "word": matched_word,
    }


def format_braille_cells(text: str, cell_width: int = 40, offset: int = 0) -> dict[str, Any]:
    """Slice translated Braille into a refreshable display window of `cell_width` cells."""
    translated = translate_text_braille(text)
    uni = translated["unicode"]
    brf = translated["brf"]
    safe_width = max(8, min(80, cell_width))
    safe_offset = max(0, min(max(0, len(uni) - 1), offset)) if uni else 0
    win_uni = uni[safe_offset : safe_offset + safe_width]
    win_brf = brf[safe_offset : safe_offset + safe_width]
    dot_masks = [ord(ch) - 0x2800 if 0x2800 <= ord(ch) <= 0x283F else 0 for ch in win_uni]
    return {
        "translator": translated["translator"],
        "cell_width": safe_width,
        "offset": safe_offset,
        "total_cells": len(uni),
        "window_unicode": win_uni,
        "window_brf": win_brf,
        "dot_masks": dot_masks,
        "can_pan_left": safe_offset > 0,
        "can_pan_right": safe_offset + safe_width < len(uni),
    }


def send_to_brltty(text: str, cell_width: int = 40, host: str = BRLAPI_DEFAULT_HOST, port: int = BRLAPI_DEFAULT_PORT) -> dict[str, Any]:
    """Format Braille cells and push to BRLTTY/BrlAPI if connected; otherwise return packet preview."""
    window = format_braille_cells(text, cell_width=cell_width, offset=0)
    status = probe_brltty(host=host, port=port)
    sent = False
    auth_key = _find_brlapi_key()
    if status["connected"]:
        try:
            with socket.create_connection((host, port), timeout=0.5) as sock:
                sock.settimeout(0.5)
                if auth_key:
                    auth_payload = struct.pack(">I", BRLAPI_AUTH_KEY) + auth_key
                    auth_frame = struct.pack(">II", len(auth_payload), BRLAPI_PACKET_AUTH) + auth_payload
                    sock.sendall(auth_frame)
                payload = bytes(window["dot_masks"]).ljust(cell_width, b"\x00")
                # Minimal BrlAPI writeText frame (type 0x00000057 'W')
                frame = struct.pack(">II", len(payload), 0x00000057) + payload
                sock.sendall(frame)
                sent = True
        except OSError:
            sent = False
    return {
        "sent_to_hardware": sent,
        "authenticated": bool(auth_key),
        "brltty": status,
        "display": window,
    }


def format_brf_document(title: str, paragraphs: list[str], line_width: int = 40, lines_per_page: int = 25) -> str:
    """Format an embosser-ready paginated ASCII .brf document (40 cols x 25 lines, form-feed separated)."""
    all_lines: list[str] = []
    header_brf = translate_text_braille(title)["brf"]
    all_lines.extend(_wrap_brf(header_brf, line_width))
    all_lines.append("")
    for p in paragraphs:
        cleaned = " ".join(p.split())
        if not cleaned:
            continue
        brf_p = translate_text_braille(cleaned)["brf"]
        all_lines.extend(_wrap_brf(brf_p, line_width))
        all_lines.append("")

    pages: list[str] = []
    for i in range(0, len(all_lines), lines_per_page):
        chunk = all_lines[i : i + lines_per_page]
        pages.append("\r\n".join(chunk))
    return "\r\n\f\r\n".join(pages) + "\r\n"


def _wrap_brf(text: str, width: int) -> list[str]:
    words = text.split(" ")
    lines: list[str] = []
    cur = ""
    for w in words:
        if not cur:
            cur = w
        elif len(cur) + 1 + len(w) <= width:
            cur = f"{cur} {w}"
        else:
            lines.append(cur[:width])
            cur = w
        while len(cur) > width:
            lines.append(cur[:width])
            cur = cur[width:]
    if cur:
        lines.append(cur)
    return lines or [""]
