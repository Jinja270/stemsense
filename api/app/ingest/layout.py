"""Document layout detection via DocLayout-YOLO ONNX with deterministic offline fallback."""

from __future__ import annotations

import os
import re
import threading
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import numpy as np


def _get_ort() -> Any:
    """Lazily load onnxruntime while preserving `layout.ort` monkeypatch hooks."""
    mod = globals().get("ort")
    if mod is None:
        import onnxruntime as _ort

        mod = _ort
        globals()["ort"] = mod
    return mod


def __getattr__(name: str) -> Any:
    if name == "ort":
        return _get_ort()
    if name == "cv2":
        import cv2 as _cv2

        globals()["cv2"] = _cv2
        return _cv2
    if name == "np":
        import numpy as _np

        globals()["np"] = _np
        return _np
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

from api.app.ingest.normalize import (
    NormalizedPage,
    TextBlockInfo,
    _count_enclosed_prose_blocks,
    _is_noise_or_callout_cluster,
)

_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_MODEL_DIR = Path(".cache") / "models"
DEFAULT_ONNX_FILENAME = "doclayout_yolo_docstructbench_imgsz1024.onnx"
DEFAULT_HF_REPOS = (
    ("wybxc/DocLayout-YOLO-DocStructBench-onnx", DEFAULT_ONNX_FILENAME),
    ("juliozhao/DocLayout-YOLO-DocStructBench", DEFAULT_ONNX_FILENAME),
)
_TRUTHY_ENV = frozenset({"1", "true", "yes"})
_DETECTOR_LOCK = threading.Lock()
_DETECTOR_CACHE: dict[tuple[str, int, int, int, float, float], "DocLayoutONNXDetector"] = {}


def is_yolo_disabled() -> bool:
    """Return True when STEMSENSE_DISABLE_YOLO disables DocLayout-YOLO ONNX inference."""
    return os.environ.get("STEMSENSE_DISABLE_YOLO", "").strip().lower() in _TRUTHY_ENV

_FIG_CAPTION_RE = re.compile(
    r"^\s*(?:fig(?:ure)?|diagram|chart|graph|illustration|चित्र|आकृति)\b[\s.:]*\d*",
    re.IGNORECASE,
)
_TABLE_CAPTION_RE = re.compile(
    r"^\s*(?:table|tab\.?|तालिका|सारणी)\b[\s.:]*\d*",
    re.IGNORECASE,
)
_EQ_NUMBER_RE = re.compile(r"(?:\(\s*\d+(?:\.\d+)?\s*\)|\[\s*\d+(?:\.\d+)?\s*\])\s*$")
_MATH_SYMBOL_RE = re.compile(r"[=≠≈≤≥±×÷∑∏∫√∂∇→⇌↔ΔθαβγλμπΩ∞^]")
_CHEM_STATE_RE = re.compile(r"\((?:aq|s|l|g)\)")
_CHEM_ARROW_RE = re.compile(r"(?:->|-->|⇌|→|\\rightarrow|\\rightleftharpoons)")


class LayoutClass(str, Enum):
    """Granular layout region classes produced prior to crop association."""

    figure = "figure"
    figure_caption = "figure_caption"
    table = "table"
    table_caption = "table_caption"
    equation = "equation"
    text = "text"


@dataclass(slots=True)
class DetectedRegion:
    """Detected page layout region in 300-DPI pixel coordinates."""

    layout_class: LayoutClass
    x1: int
    y1: int
    x2: int
    y2: int
    confidence: float = 1.0
    text_hint: str | None = None
    source: str = "deterministic"


# DocLayout-YOLO DocStructBench 10-class mapping
_DOCSTRUCT_CLASS_MAP: dict[int, LayoutClass | None] = {
    0: LayoutClass.text,  # title
    1: LayoutClass.text,  # plain text
    2: None,  # abandon (headers/footers/page numbers)
    3: LayoutClass.figure,  # figure
    4: LayoutClass.figure_caption,
    5: LayoutClass.table,
    6: LayoutClass.table_caption,
    7: LayoutClass.text,  # table_footnote
    8: LayoutClass.equation,  # isolate_formula
    9: None,  # formula_caption
}


def _box_area(x1: int, y1: int, x2: int, y2: int) -> int:
    return max(0, x2 - x1) * max(0, y2 - y1)


def _intersection_area(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> int:
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    return max(0, ix2 - ix1) * max(0, iy2 - iy1)


def _boxes_close_or_overlap(
    a: tuple[int, int, int, int],
    b: tuple[int, int, int, int],
    gap: int = 0,
) -> bool:
    return not (
        a[2] + gap < b[0]
        or b[2] + gap < a[0]
        or a[3] + gap < b[1]
        or b[3] + gap < a[1]
    )


def _merge_boxes(boxes: list[tuple[int, int, int, int]], gap: int = 30) -> list[tuple[int, int, int, int]]:
    """Iteratively merge bounding boxes within `gap` pixels of each other."""
    if not boxes:
        return []
    merged = list(boxes)
    changed = True
    while changed:
        changed = False
        next_boxes: list[tuple[int, int, int, int]] = []
        used = [False] * len(merged)
        for i in range(len(merged)):
            if used[i]:
                continue
            cur = merged[i]
            used[i] = True
            for j in range(i + 1, len(merged)):
                if used[j]:
                    continue
                if _boxes_close_or_overlap(cur, merged[j], gap=gap):
                    cur = (
                        min(cur[0], merged[j][0]),
                        min(cur[1], merged[j][1]),
                        max(cur[2], merged[j][2]),
                        max(cur[3], merged[j][3]),
                    )
                    used[j] = True
                    changed = True
            next_boxes.append(cur)
        merged = next_boxes
    return merged


def _locate_onnx_in_dir(model_dir: Path) -> Path | None:
    if not model_dir.is_dir():
        return None
    preferred = model_dir / DEFAULT_ONNX_FILENAME
    if preferred.is_file():
        return preferred
    existing = sorted(model_dir.glob("*.onnx"))
    if existing:
        return existing[0]
    return None


def resolve_onnx_model_path(
    model_dir: Path = DEFAULT_MODEL_DIR,
    model_path: Path | None = None,
    allow_download: bool = False,
) -> Path | None:
    """Locate cached DocLayout-YOLO ONNX weights or optionally download them cleanly."""
    if model_path is not None and model_path.is_file():
        return model_path

    found = _locate_onnx_in_dir(model_dir)
    if found is not None:
        return found

    if model_dir == DEFAULT_MODEL_DIR:
        repo_default_dir = _REPO_ROOT / DEFAULT_MODEL_DIR
        if repo_default_dir.resolve() != model_dir.resolve():
            found = _locate_onnx_in_dir(repo_default_dir)
            if found is not None:
                return found
        shared_root = os.environ.get("STEMSENSE_SHARED_DIR", "").strip()
        if not shared_root and os.name == "nt" and os.environ.get("LOCALAPPDATA"):
            shared_root = str(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "STEMSense-Shared")
        if shared_root:
            found = _locate_onnx_in_dir(Path(shared_root) / ".cache" / "models")
            if found is not None:
                return found

    env_download = os.environ.get("STEMSENSE_DOWNLOAD_MODELS", "").strip().lower() in _TRUTHY_ENV
    if not (allow_download or env_download):
        return None

    # Prefer the stdlib resumable + SHA256-verified fetcher when opted in.
    try:
        from scripts.fetch_layout_model import download_layout_model

        target_dir = (_REPO_ROOT / DEFAULT_MODEL_DIR) if model_dir == DEFAULT_MODEL_DIR else model_dir
        downloaded = download_layout_model(dest=target_dir / DEFAULT_ONNX_FILENAME, quiet=True)
        if downloaded.is_file():
            return downloaded
    except Exception:
        pass

    try:
        from huggingface_hub import hf_hub_download

        model_dir.mkdir(parents=True, exist_ok=True)
        for repo_id, filename in DEFAULT_HF_REPOS:
            try:
                downloaded = hf_hub_download(
                    repo_id=repo_id,
                    filename=filename,
                    local_dir=str(model_dir),
                )
                candidate = Path(downloaded)
                if candidate.is_file():
                    return candidate
            except Exception:
                continue
    except Exception:
        return None
    return None


def ensure_onnx_model_path(
    model_dir: Path = DEFAULT_MODEL_DIR,
    model_path: Path | None = None,
) -> Path | None:
    """Return cached ONNX path, auto-fetching only when STEMSENSE_DOWNLOAD_MODELS is truthy."""
    if is_yolo_disabled():
        return None
    return resolve_onnx_model_path(
        model_dir=model_dir,
        model_path=model_path,
        allow_download=False,
    )


def is_layout_model_ready(
    model_dir: Path = DEFAULT_MODEL_DIR,
    model_path: Path | None = None,
) -> bool:
    """Return True when DocLayout-YOLO ONNX is enabled and its weights exist locally."""
    if is_yolo_disabled():
        return False
    return (
        resolve_onnx_model_path(
            model_dir=model_dir,
            model_path=model_path,
            allow_download=False,
        )
        is not None
    )


class DocLayoutONNXDetector:
    """ONNXRuntime inference wrapper for DocLayout-YOLO (DocStructBench)."""

    def __init__(
        self,
        model_path: Path,
        imgsz: int = 1024,
        conf_threshold: float = 0.28,
        iou_threshold: float = 0.45,
    ) -> None:
        self.model_path = model_path
        self.imgsz = imgsz
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self.session = _get_ort().InferenceSession(
            str(model_path),
            providers=["CPUExecutionProvider"],
        )
        self.input_name = self.session.get_inputs()[0].name

    def _preprocess(self, image_rgb: np.ndarray) -> tuple[np.ndarray, float, float, float]:
        import cv2
        import numpy as np

        h, w = image_rgb.shape[:2]
        scale = min(self.imgsz / float(w), self.imgsz / float(h))
        new_w = max(1, int(round(w * scale)))
        new_h = max(1, int(round(h * scale)))

        resized = cv2.resize(image_rgb, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        pad_w = (self.imgsz - new_w) / 2.0
        pad_h = (self.imgsz - new_h) / 2.0
        top = int(round(pad_h - 0.1))
        bottom = int(round(pad_h + 0.1))
        left = int(round(pad_w - 0.1))
        right = int(round(pad_w + 0.1))

        padded = cv2.copyMakeBorder(
            resized,
            top,
            bottom,
            left,
            right,
            cv2.BORDER_CONSTANT,
            value=(114, 114, 114),
        )
        if padded.shape[0] != self.imgsz or padded.shape[1] != self.imgsz:
            padded = cv2.resize(padded, (self.imgsz, self.imgsz), interpolation=cv2.INTER_LINEAR)

        blob = padded.astype(np.float32) / 255.0
        blob = np.transpose(blob, (2, 0, 1))[None, ...]
        return np.ascontiguousarray(blob), scale, float(left), float(top)

    def _parse_outputs(
        self,
        raw_output: np.ndarray,
        orig_w: int,
        orig_h: int,
        scale: float,
        pad_x: float,
        pad_y: float,
    ) -> list[DetectedRegion]:
        import cv2
        import numpy as np

        arr = np.asarray(raw_output)
        if arr.ndim == 3:
            arr = arr[0]

        boxes_xyxy: list[list[float]] = []
        scores: list[float] = []
        class_ids: list[int] = []

        # Case 1: End-to-end NMS output (N, 6) -> [x1, y1, x2, y2, score, class_id]
        if arr.ndim == 2 and arr.shape[1] == 6:
            for row in arr:
                conf = float(row[4])
                if conf < self.conf_threshold:
                    continue
                boxes_xyxy.append([float(row[0]), float(row[1]), float(row[2]), float(row[3])])
                scores.append(conf)
                class_ids.append(int(round(float(row[5]))))
        # Case 2: Raw YOLO head (4 + C, N) or (N, 4 + C)
        elif arr.ndim == 2:
            if arr.shape[0] < arr.shape[1] and arr.shape[0] <= 32:
                arr = arr.T
            if arr.shape[1] > 4:
                cls_scores = arr[:, 4:]
                best_cls = np.argmax(cls_scores, axis=1)
                best_conf = cls_scores[np.arange(len(arr)), best_cls]
                mask = best_conf >= self.conf_threshold
                for row, cid, conf in zip(arr[mask], best_cls[mask], best_conf[mask]):
                    cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
                    boxes_xyxy.append([cx - bw / 2.0, cy - bh / 2.0, cx + bw / 2.0, cy + bh / 2.0])
                    scores.append(float(conf))
                    class_ids.append(int(cid))

        if not boxes_xyxy:
            return []

        xywh_for_nms = [
            [b[0], b[1], max(1.0, b[2] - b[0]), max(1.0, b[3] - b[1])]
            for b in boxes_xyxy
        ]
        keep = cv2.dnn.NMSBoxes(
            xywh_for_nms,
            scores,
            self.conf_threshold,
            self.iou_threshold,
        )
        if len(keep) == 0:
            return []

        regions: list[DetectedRegion] = []
        for idx in np.asarray(keep).reshape(-1):
            cls_id = class_ids[int(idx)]
            mapped = _DOCSTRUCT_CLASS_MAP.get(cls_id, LayoutClass.text)
            if mapped is None:
                continue
            bx1, by1, bx2, by2 = boxes_xyxy[int(idx)]
            ox1 = max(0, min(orig_w, int(np.floor((bx1 - pad_x) / scale))))
            oy1 = max(0, min(orig_h, int(np.floor((by1 - pad_y) / scale))))
            ox2 = max(0, min(orig_w, int(np.ceil((bx2 - pad_x) / scale))))
            oy2 = max(0, min(orig_h, int(np.ceil((by2 - pad_y) / scale))))
            if ox2 - ox1 < 8 or oy2 - oy1 < 8:
                continue
            regions.append(
                DetectedRegion(
                    layout_class=mapped,
                    x1=ox1,
                    y1=oy1,
                    x2=ox2,
                    y2=oy2,
                    confidence=scores[int(idx)],
                    source="onnx",
                )
            )
        return regions

    def detect(self, image_rgb: np.ndarray) -> list[DetectedRegion]:
        """Run DocLayout-YOLO ONNX inference on an RGB page image."""
        orig_h, orig_w = image_rgb.shape[:2]
        blob, scale, pad_x, pad_y = self._preprocess(image_rgb)
        outputs = self.session.run(None, {self.input_name: blob})
        if not outputs:
            return []
        return self._parse_outputs(outputs[0], orig_w, orig_h, scale, pad_x, pad_y)


def get_onnx_detector(
    model_path: Path,
    imgsz: int = 1024,
    conf_threshold: float = 0.28,
    iou_threshold: float = 0.45,
) -> DocLayoutONNXDetector:
    """Return a thread-safe cached DocLayoutONNXDetector singleton keyed by file metadata."""
    resolved = model_path.resolve()
    st = resolved.stat()
    key = (str(resolved), st.st_mtime_ns, st.st_size, imgsz, conf_threshold, iou_threshold)
    detector = _DETECTOR_CACHE.get(key)
    if detector is not None:
        return detector
    with _DETECTOR_LOCK:
        detector = _DETECTOR_CACHE.get(key)
        if detector is None:
            detector = DocLayoutONNXDetector(
                resolved,
                imgsz=imgsz,
                conf_threshold=conf_threshold,
                iou_threshold=iou_threshold,
            )
            _DETECTOR_CACHE[key] = detector
    return detector


def clear_onnx_detector_cache() -> None:
    """Evict cached DocLayoutONNXDetector singletons."""
    with _DETECTOR_LOCK:
        _DETECTOR_CACHE.clear()


def _detect_opencv_tables(
    image_rgb: np.ndarray,
    text_blocks: list[TextBlockInfo] | None = None,
) -> list[tuple[int, int, int, int]]:
    """Detect ruled tables via horizontal/vertical line morphology and grid intersections."""
    import cv2
    import numpy as np

    h, w = image_rgb.shape[:2]
    gray = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, binary = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    h_len = max(40, w // 22)
    v_len = max(40, h // 22)
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (h_len, 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_len))

    h_lines = cv2.morphologyEx(binary, cv2.MORPH_OPEN, h_kernel)
    v_lines = cv2.morphologyEx(binary, cv2.MORPH_OPEN, v_kernel)

    h_dil = cv2.dilate(h_lines, np.ones((5, 5), dtype=np.uint8), iterations=1)
    v_dil = cv2.dilate(v_lines, np.ones((5, 5), dtype=np.uint8), iterations=1)
    intersections = cv2.bitwise_and(h_dil, v_dil)

    grid = cv2.bitwise_or(h_lines, v_lines)
    grid = cv2.dilate(grid, np.ones((5, 5), dtype=np.uint8), iterations=1)
    contours, _ = cv2.findContours(grid, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

    tables: list[tuple[int, int, int, int]] = []
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        if bw < 90 or bh < 60:
            continue
        # Reject full-page border frames
        if bw > w * 0.92 and bh > h * 0.92:
            continue
        if text_blocks is not None and _count_enclosed_prose_blocks((x, y, x + bw, y + bh), text_blocks) >= 2:
            continue

        roi_inter = intersections[y : y + bh, x : x + bw]
        n_labels, _ = cv2.connectedComponents(roi_inter)
        num_inter = n_labels - 1

        roi_h = h_lines[y : y + bh, x : x + bw]
        roi_v = v_lines[y : y + bh, x : x + bw]
        h_proj = (np.sum(roi_h > 0, axis=1) > max(20, bw * 0.60)).astype(np.uint8)
        v_proj = (np.sum(roi_v > 0, axis=0) > max(20, bh * 0.60)).astype(np.uint8)

        # Count distinct horizontal/vertical line bands
        h_bands = int(np.sum(np.diff(np.concatenate([[0], h_proj, [0]])) == 1))
        v_bands = int(np.sum(np.diff(np.concatenate([[0], v_proj, [0]])) == 1))

        # A true grid table has >= 6 line intersections and at least 3x2 or 2x3 lines
        is_grid = num_inter >= 6 and ((h_bands >= 3 and v_bands >= 2) or (h_bands >= 2 and v_bands >= 3))
        if not is_grid:
            continue

        # If PDF text blocks are available, verify multiple text rows/cells exist inside
        if text_blocks is not None:
            inside_text = [
                tb
                for tb in text_blocks
                if _intersection_area((tb.x1, tb.y1, tb.x2, tb.y2), (x, y, x + bw, y + bh))
                >= 0.5 * _box_area(tb.x1, tb.y1, tb.x2, tb.y2)
            ]
            # If only 1 tiny label sits inside a 4-corner frame, it may be a circuit box
            if len(inside_text) <= 1 and num_inter <= 4:
                continue

        tables.append((x, y, x + bw, y + bh))

    return _merge_boxes(tables, gap=10)


def _looks_like_equation(text: str, box: tuple[int, int, int, int], page_w: int) -> bool:
    """Heuristically classify a PDF text block as a display equation."""
    stripped = text.strip()
    if not stripped or len(stripped) > 280:
        return False
    if _FIG_CAPTION_RE.match(stripped) or _TABLE_CAPTION_RE.match(stripped):
        return False

    lines = [ln.strip() for ln in stripped.splitlines() if ln.strip()]
    if len(lines) > 5:
        return False

    has_chem = bool(_CHEM_ARROW_RE.search(stripped) or _CHEM_STATE_RE.search(stripped))
    math_hits = len(_MATH_SYMBOL_RE.findall(stripped))
    has_eq_num = bool(_EQ_NUMBER_RE.search(stripped))

    if not (has_chem or math_hits >= 1):
        return False

    words = re.findall(r"[A-Za-z\u0900-\u097F]{3,}", stripped)
    # Long prose sentences with a stray symbol are prose, not display equations
    if len(words) > 10 and not has_eq_num and math_hits < 3 and not has_chem:
        return False

    x1, _, x2, _ = box
    bw = x2 - x1
    is_indented_or_compact = x1 > page_w * 0.12 or bw < page_w * 0.65
    if has_chem and (is_indented_or_compact or len(words) <= 8):
        return True
    if has_eq_num and (math_hits >= 1 or "=" in stripped):
        return True
    if "=" in stripped and (is_indented_or_compact or len(words) <= 6):
        return True
    if math_hits >= 2 and (is_indented_or_compact or len(words) <= 5):
        return True
    return False


def _dedup_consecutive_lines(text: str) -> str:
    """Remove consecutive identical lines caused by faux-bold double rendering in PDFs."""
    deduped: list[str] = []
    prev_norm: str | None = None
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        norm = " ".join(line.split())
        if norm != prev_norm:
            deduped.append(line)
            prev_norm = norm
    return "\n".join(deduped)


def _populate_onnx_text_hints(
    onnx_regions: list[DetectedRegion],
    page: NormalizedPage,
) -> None:
    """Attach deduplicated PDF text_hints to ONNX text/caption/equation regions."""
    if not page.text_blocks:
        return
    target_classes = {
        LayoutClass.figure_caption,
        LayoutClass.table_caption,
        LayoutClass.text,
        LayoutClass.equation,
    }
    for reg in onnx_regions:
        if reg.layout_class not in target_classes or reg.text_hint:
            continue
        rbox = (max(0, reg.x1 - 4), max(0, reg.y1 - 4), min(page.width_px, reg.x2 + 4), min(page.height_px, reg.y2 + 4))
        matched: list[TextBlockInfo] = []
        for tb in page.text_blocks:
            tbox = (tb.x1, tb.y1, tb.x2, tb.y2)
            t_area = max(1, _box_area(*tbox))
            inter = _intersection_area(rbox, tbox)
            cx = 0.5 * (tb.x1 + tb.x2)
            cy = 0.5 * (tb.y1 + tb.y2)
            center_inside = rbox[0] <= cx <= rbox[2] and rbox[1] <= cy <= rbox[3]
            if inter / t_area >= 0.40 or center_inside:
                matched.append(tb)
        if not matched:
            continue
        matched.sort(key=lambda b: (b.y1, b.x1))
        chunks: list[str] = []
        prev_chunk: str | None = None
        for tb in matched:
            cleaned = _dedup_consecutive_lines(tb.text)
            if not cleaned:
                continue
            norm = " ".join(cleaned.split())
            if norm != prev_chunk:
                chunks.append(cleaned)
                prev_chunk = norm
        joined = _dedup_consecutive_lines("\n".join(chunks))
        if joined:
            reg.text_hint = joined


def _detect_pdf_layout(page: NormalizedPage) -> list[DetectedRegion]:
    """Fuse PyMuPDF cluster_drawings, find_tables, text blocks, and OpenCV grid analysis."""
    regions: list[DetectedRegion] = []
    w_px, h_px = page.width_px, page.height_px

    # 1. Tables: fuse PyMuPDF table_hints and OpenCV grid detection
    raw_tables: list[tuple[int, int, int, int]] = [
        (th.x1, th.y1, th.x2, th.y2) for th in page.table_hints
    ]
    raw_tables.extend(_detect_opencv_tables(page.image_rgb, text_blocks=page.text_blocks))
    table_boxes = _merge_boxes(raw_tables, gap=12)
    for tx1, ty1, tx2, ty2 in table_boxes:
        regions.append(
            DetectedRegion(
                layout_class=LayoutClass.table,
                x1=tx1,
                y1=ty1,
                x2=tx2,
                y2=ty2,
                confidence=0.95,
                source="hybrid",
            )
        )

    # 2. Figures / Diagrams: PyMuPDF vector clusters + raster blocks outside tables
    raw_fig_boxes: list[tuple[int, int, int, int]] = []
    for vc in page.vector_clusters:
        vw = vc.x2 - vc.x1
        vh = vc.y2 - vc.y1
        # Ignore full-page frames, callout boxes, margin badges, and page-wide divider rules
        if vw > w_px * 0.65 and vh < 14:
            continue
        if vw < 4 and vh < 4:
            continue
        vbox = (vc.x1, vc.y1, vc.x2, vc.y2)
        if _is_noise_or_callout_cluster(vbox, w_px, h_px, page.text_blocks):
            continue
        varea = max(1, _box_area(*vbox))
        if any(_intersection_area(vbox, tb) / varea > 0.35 for tb in table_boxes):
            continue
        raw_fig_boxes.append(vbox)

    for rb in page.raster_blocks:
        rbox = (rb.x1, rb.y1, rb.x2, rb.y2)
        if rb.x2 - rb.x1 < 32 or rb.y2 - rb.y1 < 32:
            continue
        rarea = max(1, _box_area(*rbox))
        if any(_intersection_area(rbox, tb) / rarea > 0.5 for tb in table_boxes):
            continue
        raw_fig_boxes.append(rbox)

    merged_figs = _merge_boxes(raw_fig_boxes, gap=45)
    figure_boxes: list[tuple[int, int, int, int]] = []
    for fx1, fy1, fx2, fy2 in merged_figs:
        fw = fx2 - fx1
        fh = fy2 - fy1
        # Discard isolated thin horizontal/vertical rules (e.g., fraction bars or underlines)
        if fh < 16 or fw < 16:
            continue
        if fw < 36 and fh < 36:
            continue
        fbox = (fx1, fy1, fx2, fy2)
        if _is_noise_or_callout_cluster(fbox, w_px, h_px, page.text_blocks):
            continue
        figure_boxes.append(fbox)
        regions.append(
            DetectedRegion(
                layout_class=LayoutClass.figure,
                x1=fx1,
                y1=fy1,
                x2=fx2,
                y2=fy2,
                confidence=0.95,
                source="pymupdf",
            )
        )

    # 3. Text blocks, captions, and display equations
    text_candidates: list[DetectedRegion] = []
    for tb in page.text_blocks:
        tbox = (tb.x1, tb.y1, tb.x2, tb.y2)
        tarea = max(1, _box_area(*tbox))

        # Skip text inside detected tables
        if any(_intersection_area(tbox, t_rect) / tarea >= 0.55 for t_rect in table_boxes):
            continue

        stripped = _dedup_consecutive_lines(tb.text)
        if _FIG_CAPTION_RE.match(stripped):
            regions.append(
                DetectedRegion(
                    layout_class=LayoutClass.figure_caption,
                    x1=tb.x1,
                    y1=tb.y1,
                    x2=tb.x2,
                    y2=tb.y2,
                    confidence=0.95,
                    text_hint=stripped,
                    source="pymupdf",
                )
            )
            continue

        if _TABLE_CAPTION_RE.match(stripped):
            regions.append(
                DetectedRegion(
                    layout_class=LayoutClass.table_caption,
                    x1=tb.x1,
                    y1=tb.y1,
                    x2=tb.x2,
                    y2=tb.y2,
                    confidence=0.95,
                    text_hint=stripped,
                    source="pymupdf",
                )
            )
            continue

        # Skip short annotation labels inside or immediately hugging a figure;
        # cropper.py expands figure boxes to absorb them cleanly.
        is_short_label = len(stripped) <= 32 and (tb.x2 - tb.x1) < w_px * 0.35 and (tb.y2 - tb.y1) < 95
        if is_short_label and any(_boxes_close_or_overlap(tbox, fbox, gap=60) for fbox in figure_boxes):
            continue
        if any(_intersection_area(tbox, fbox) / tarea >= 0.65 for fbox in figure_boxes):
            continue

        if _looks_like_equation(stripped, tbox, w_px):
            regions.append(
                DetectedRegion(
                    layout_class=LayoutClass.equation,
                    x1=tb.x1,
                    y1=tb.y1,
                    x2=tb.x2,
                    y2=tb.y2,
                    confidence=0.9,
                    text_hint=stripped,
                    source="pymupdf",
                )
            )
        else:
            text_candidates.append(
                DetectedRegion(
                    layout_class=LayoutClass.text,
                    x1=tb.x1,
                    y1=tb.y1,
                    x2=tb.x2,
                    y2=tb.y2,
                    confidence=0.95,
                    text_hint=stripped,
                    source="pymupdf",
                )
            )

    regions.extend(_merge_adjacent_text_regions(text_candidates))
    return regions


def _merge_adjacent_text_regions(text_regions: list[DetectedRegion]) -> list[DetectedRegion]:
    """Merge vertically adjacent text blocks in the same column when closely spaced."""
    if len(text_regions) <= 1:
        return text_regions

    ordered = sorted(text_regions, key=lambda r: (r.y1, r.x1))
    merged: list[DetectedRegion] = [ordered[0]]
    for cur in ordered[1:]:
        prev = merged[-1]
        horiz_overlap = min(prev.x2, cur.x2) - max(prev.x1, cur.x1)
        min_w = max(1, min(prev.x2 - prev.x1, cur.x2 - cur.x1))
        v_gap = cur.y1 - prev.y2
        same_col = horiz_overlap > 0.4 * min_w and abs(prev.x1 - cur.x1) <= 45
        if same_col and -10 <= v_gap <= 22:
            combined_hint = " ".join(p for p in (prev.text_hint, cur.text_hint) if p)
            merged[-1] = DetectedRegion(
                layout_class=LayoutClass.text,
                x1=min(prev.x1, cur.x1),
                y1=min(prev.y1, cur.y1),
                x2=max(prev.x2, cur.x2),
                y2=max(prev.y2, cur.y2),
                confidence=min(prev.confidence, cur.confidence),
                text_hint=combined_hint or None,
                source=prev.source,
            )
        else:
            merged.append(cur)
    return merged


def _detect_image_layout(page: NormalizedPage) -> list[DetectedRegion]:
    """Pure OpenCV morphological contour & component layout detector for raster scans."""
    regions: list[DetectedRegion] = []
    img = page.image_rgb
    h, w = img.shape[:2]

    # 1. Tables
    table_boxes = _detect_opencv_tables(img, text_blocks=None)
    for tx1, ty1, tx2, ty2 in table_boxes:
        regions.append(
            DetectedRegion(
                layout_class=LayoutClass.table,
                x1=tx1,
                y1=ty1,
                x2=tx2,
                y2=ty2,
                confidence=0.9,
                source="opencv",
            )
        )

    # 2. Foreground mask excluding tables
    import cv2
    import numpy as np

    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, binary = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    fg_no_tables = binary.copy()
    for tx1, ty1, tx2, ty2 in table_boxes:
        fg_no_tables[max(0, ty1 - 4) : min(h, ty2 + 4), max(0, tx1 - 4) : min(w, tx2 + 4)] = 0

    # 3. Diagram / Figure detection via connected component geometry & stroke density
    num_labels, _, stats, _ = cv2.connectedComponentsWithStats(fg_no_tables, connectivity=8)
    raw_fig_seeds: list[tuple[int, int, int, int]] = []
    for idx in range(1, num_labels):
        cx, cy, cw, ch, area = [int(v) for v in stats[idx]]
        if cw > w * 0.92 and ch > h * 0.92:
            continue
        if cw < 12 and ch < 12:
            continue
        # Large graphical shapes (circuits, plots, circles, biology drawings)
        if (cw >= 85 and ch >= 85) or (cw >= 140 and ch >= 45) or (ch >= 140 and cw >= 45):
            raw_fig_seeds.append((cx, cy, cx + cw, cy + ch))

    # Also detect clusters of long/non-horizontal strokes via HoughLinesP
    edges = cv2.Canny(fg_no_tables, 50, 150)
    lines = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 180.0,
        threshold=40,
        minLineLength=max(45, w // 30),
        maxLineGap=10,
    )
    if lines is not None and lines.size >= 4:
        for line in lines.reshape(-1, 4):
            lx1, ly1, lx2, ly2 = [int(v) for v in line]
            angle = abs(float(np.degrees(np.arctan2(ly2 - ly1, lx2 - lx1))))
            length = float(np.hypot(lx2 - lx1, ly2 - ly1))
            # Diagonal or vertical strokes, or long diagram axes
            if (10.0 < angle < 170.0 and length >= 45) or length >= max(140, w * 0.12):
                bx1, by1 = min(lx1, lx2), min(ly1, ly2)
                bx2, by2 = max(lx1, lx2), max(ly1, ly2)
                raw_fig_seeds.append((bx1, by1, bx2, by2))

    merged_figs = _merge_boxes(raw_fig_seeds, gap=55)
    figure_boxes: list[tuple[int, int, int, int]] = []
    for fx1, fy1, fx2, fy2 in merged_figs:
        fw, fh = fx2 - fx1, fy2 - fy1
        if fw < 50 or fh < 45:
            continue
        # Verify it's not a dense multi-line text block that accidentally touched a line
        roi = fg_no_tables[fy1:fy2, fx1:fx2]
        fg_density = float(np.mean(roi > 0)) if roi.size else 0.0
        # Diagrams usually have sparser density than solid paragraphs, OR large connected strokes
        if fg_density > 0.35 and fh < 110:
            continue
        figure_boxes.append((fx1, fy1, fx2, fy2))
        regions.append(
            DetectedRegion(
                layout_class=LayoutClass.figure,
                x1=fx1,
                y1=fy1,
                x2=fx2,
                y2=fy2,
                confidence=0.85,
                source="opencv",
            )
        )

    # 4. Mask out figures, then group remaining foreground into text / equation lines
    fg_text = fg_no_tables.copy()
    for fx1, fy1, fx2, fy2 in figure_boxes:
        fg_text[max(0, fy1 - 6) : min(h, fy2 + 6), max(0, fx1 - 6) : min(w, fx2 + 6)] = 0

    line_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(32, w // 45), 6))
    line_mask = cv2.dilate(fg_text, line_kernel, iterations=1)
    l_contours, _ = cv2.findContours(line_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    line_boxes: list[tuple[int, int, int, int]] = []
    for cnt in l_contours:
        lx, ly, lw, lh = cv2.boundingRect(cnt)
        if lw < 18 or lh < 12:
            continue
        if lw > w * 0.92 and lh > h * 0.92:
            continue
        line_boxes.append((lx, ly, lx + lw, ly + lh))

    line_boxes.sort(key=lambda b: (b[1], b[0]))

    # Classify isolated indented/tall lines as equations vs grouped paragraph text
    text_candidates: list[DetectedRegion] = []
    for idx, (lx1, ly1, lx2, ly2) in enumerate(line_boxes):
        lw = lx2 - lx1
        lh = ly2 - ly1
        prev_gap = ly1 - line_boxes[idx - 1][3] if idx > 0 else 999
        next_gap = line_boxes[idx + 1][1] - ly2 if idx + 1 < len(line_boxes) else 999
        isolated = prev_gap > 28 and next_gap > 28
        centered_or_narrow = lx1 > w * 0.16 and lw < w * 0.65
        if isolated and centered_or_narrow and 18 <= lh <= 140:
            regions.append(
                DetectedRegion(
                    layout_class=LayoutClass.equation,
                    x1=lx1,
                    y1=ly1,
                    x2=lx2,
                    y2=ly2,
                    confidence=0.75,
                    source="opencv",
                )
            )
        else:
            text_candidates.append(
                DetectedRegion(
                    layout_class=LayoutClass.text,
                    x1=lx1,
                    y1=ly1,
                    x2=lx2,
                    y2=ly2,
                    confidence=0.85,
                    source="opencv",
                )
            )

    regions.extend(_merge_adjacent_text_regions(text_candidates))
    return regions


def detect_layout_deterministic(page: NormalizedPage) -> list[DetectedRegion]:
    """Deterministic offline layout detection for PDFs and raster images."""
    if page.source_type == "pdf":
        return _detect_pdf_layout(page)
    return _detect_image_layout(page)


def detect_page_layout(
    page: NormalizedPage,
    *,
    model_dir: Path = DEFAULT_MODEL_DIR,
    model_path: Path | None = None,
    allow_download: bool = False,
) -> list[DetectedRegion]:
    """Detect layout regions using DocLayout-YOLO ONNX if available, else deterministic fallback."""
    if is_yolo_disabled():
        return detect_layout_deterministic(page)

    resolved = resolve_onnx_model_path(
        model_dir=model_dir,
        model_path=model_path,
        allow_download=allow_download,
    )
    if resolved is not None:
        try:
            detector = get_onnx_detector(resolved)
            onnx_regions = detector.detect(page.image_rgb)
            if onnx_regions:
                # Filter out small header/footer page-number pill badges AND wide NCERT running header banners
                page_area = max(1, page.width_px * page.height_px)

                def _is_header_footer_artifact(r: DetectedRegion) -> bool:
                    if r.layout_class != LayoutClass.figure:
                        return False
                    w = max(0, r.x2 - r.x1)
                    h = max(0, r.y2 - r.y1)
                    area = w * h
                    if (r.y2 < int(0.09 * page.height_px) or r.y1 > int(0.89 * page.height_px)) and area < 0.02 * page_area:
                        return True
                    # Wide shallow running header banner at top edge (e.g. NCERT "■ Physics" blue bar)
                    if (
                        r.y1 < int(0.09 * page.height_px)
                        and r.y2 < int(0.18 * page.height_px)
                        and w > int(0.55 * page.width_px)
                        and h < int(0.15 * page.height_px)
                    ):
                        return True
                    return False

                onnx_regions = [r for r in onnx_regions if not _is_header_footer_artifact(r)]
                if page.source_type == "pdf":
                    _populate_onnx_text_hints(onnx_regions, page)
                # For PDFs, verify no vector diagram clusters were missed by ONNX
                if page.source_type == "pdf" and page.vector_clusters:
                    det_fallback = detect_layout_deterministic(page)
                    onnx_figs = [r for r in onnx_regions if r.layout_class == LayoutClass.figure]
                    onnx_non_figs = [
                        r
                        for r in onnx_regions
                        if r.layout_class in (LayoutClass.table, LayoutClass.text, LayoutClass.equation)
                    ]
                    for fb in det_fallback:
                        if fb.layout_class != LayoutClass.figure:
                            continue
                        fbox = (fb.x1, fb.y1, fb.x2, fb.y2)
                        if _is_header_footer_artifact(fb):
                            continue
                        if _is_noise_or_callout_cluster(fbox, page.width_px, page.height_px, page.text_blocks):
                            continue
                        farea = max(1, _box_area(*fbox))
                        covered = any(
                            _intersection_area(fbox, (r.x1, r.y1, r.x2, r.y2)) / farea > 0.4
                            for r in onnx_figs
                        )
                        overlaps_non_fig = any(
                            _intersection_area(fbox, (r.x1, r.y1, r.x2, r.y2)) / farea >= 0.25
                            for r in onnx_non_figs
                        )
                        if not covered and not overlaps_non_fig:
                            onnx_regions.append(fb)
                return onnx_regions
        except Exception:
            pass

    return detect_layout_deterministic(page)
