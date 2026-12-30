"""Lossless PDF rendering and image normalization for 300-DPI STEMSense ingestion."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import numpy as np

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}


@dataclass(slots=True)
class TextBlockInfo:
    """Text block or word/label bounding box in normalized pixel coordinates."""

    x1: int
    y1: int
    x2: int
    y2: int
    text: str
    block_no: int = 0
    is_small_label: bool = False


@dataclass(slots=True)
class VectorCluster:
    """Clustered vector graphic bounding box from PyMuPDF in normalized pixel coordinates."""

    x1: int
    y1: int
    x2: int
    y2: int


@dataclass(slots=True)
class RasterBlock:
    """Embedded raster image bounding box on a PDF page in normalized pixel coordinates."""

    x1: int
    y1: int
    x2: int
    y2: int


@dataclass(slots=True)
class TableHint:
    """Table bounding box hint detected by PyMuPDF table finder."""

    x1: int
    y1: int
    x2: int
    y2: int
    row_count: int
    col_count: int
    rows: list[list[str]] = field(default_factory=list)


@dataclass
class NormalizedPage:
    """Normalized 300-DPI RGB page plus optional PDF geometric metadata."""

    page_number: int
    width_px: int
    height_px: int
    dpi: int
    source_type: str
    image_rgb: np.ndarray
    clean_image_path: Path | None = None
    vector_clusters: list[VectorCluster] = field(default_factory=list)
    text_blocks: list[TextBlockInfo] = field(default_factory=list)
    word_boxes: list[TextBlockInfo] = field(default_factory=list)
    raster_blocks: list[RasterBlock] = field(default_factory=list)
    table_hints: list[TableHint] = field(default_factory=list)


def _clamp_box(
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    max_w: int,
    max_h: int,
) -> tuple[int, int, int, int] | None:
    """Clamp floating-point coordinates to valid integer pixel bounds."""
    import numpy as np

    ix1 = max(0, min(max_w, int(np.floor(x0))))
    iy1 = max(0, min(max_h, int(np.floor(y0))))
    ix2 = max(0, min(max_w, int(np.ceil(x1))))
    iy2 = max(0, min(max_h, int(np.ceil(y1))))
    if ix2 <= ix1 or iy2 <= iy1:
        return None
    return ix1, iy1, ix2, iy2


def save_lossless_png(image_rgb: np.ndarray, output_path: Path) -> Path:
    """Write an RGB uint8 NumPy array as a lossless PNG file."""
    from PIL import Image

    output_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(image_rgb, mode="RGB").save(output_path, format="PNG", compress_level=6)
    return output_path


def _binarize_foreground(gray: np.ndarray) -> np.ndarray:
    """Produce a binary mask with dark foreground ink as 255 on 0 background."""
    import cv2

    blur = cv2.GaussianBlur(gray, (3, 3), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    adaptive = cv2.adaptiveThreshold(
        blur,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        31,
        12,
    )
    return cv2.bitwise_or(otsu, adaptive)


def estimate_skew_angle(gray: np.ndarray) -> float:
    """Estimate document skew angle in degrees within [-45, 45]."""
    import cv2
    import numpy as np

    h, w = gray.shape[:2]
    if h < 40 or w < 40:
        return 0.0

    # Downscale large 300-DPI images for fast, noise-tolerant angle estimation
    max_dim = max(h, w)
    scale = 1200.0 / max_dim if max_dim > 1200 else 1.0
    if scale < 1.0:
        small = cv2.resize(gray, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    else:
        small = gray

    fg = _binarize_foreground(small)
    sh, sw = fg.shape[:2]

    # Dilate slightly horizontally so text lines form crisp line segments for HoughLinesP
    line_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(9, sw // 60), 1))
    merged = cv2.dilate(fg, line_kernel, iterations=1)
    edges = cv2.Canny(merged, 50, 150)

    min_len = max(40, int(sw * 0.06))
    lines = cv2.HoughLinesP(
        edges,
        rho=1,
        theta=np.pi / 720.0,
        threshold=60,
        minLineLength=min_len,
        maxLineGap=max(10, sw // 40),
    )

    angles: list[float] = []
    weights: list[float] = []
    if lines is not None and lines.size >= 4:
        for line in lines.reshape(-1, 4):
            x1, y1, x2, y2 = line
            dx = float(x2 - x1)
            dy = float(y2 - y1)
            length = float(np.hypot(dx, dy))
            if length < min_len:
                continue
            angle = float(np.degrees(np.arctan2(dy, dx)))
            # Normalize to [-90, 90]
            if angle > 90.0:
                angle -= 180.0
            elif angle < -90.0:
                angle += 180.0
            # Keep near-horizontal lines within +/- 20 degrees
            if -20.0 <= angle <= 20.0:
                angles.append(angle)
                weights.append(length)

    if len(angles) >= 3:
        order = np.argsort(angles)
        sorted_angles = np.asarray(angles, dtype=np.float64)[order]
        sorted_weights = np.asarray(weights, dtype=np.float64)[order]
        cum_w = np.cumsum(sorted_weights)
        cutoff = cum_w[-1] * 0.5
        idx = int(np.searchsorted(cum_w, cutoff))
        return float(sorted_angles[min(idx, len(sorted_angles) - 1)])

    # Fallback: minAreaRect on text-like horizontal clusters
    coords = np.column_stack(np.where(merged > 0))
    if len(coords) < 50:
        return 0.0
    # OpenCV minAreaRect expects (x, y)
    pts = coords[:, ::-1].astype(np.float32)
    rect = cv2.minAreaRect(pts)
    rect_angle = float(rect[2])
    rw, rh = rect[1]
    if rw < rh:
        rect_angle = rect_angle - 90.0
    if rect_angle < -45.0:
        rect_angle += 90.0
    elif rect_angle > 45.0:
        rect_angle -= 90.0
    return rect_angle


def deskew_image(image_rgb: np.ndarray) -> np.ndarray:
    """Rotate image to remove skew when 0.5 < |angle| < 15 degrees."""
    import cv2
    import numpy as np

    gray = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2GRAY)
    angle = estimate_skew_angle(gray)
    if not (0.5 < abs(angle) < 15.0):
        return image_rgb

    h, w = image_rgb.shape[:2]
    center = (w / 2.0, h / 2.0)
    # Positive angle from atan2(dy, dx) means tilted clockwise in image coords;
    # cv2.getRotationMatrix2D rotates counter-clockwise for positive angles,
    # so pass `angle` to rotate back toward horizontal.
    mat = cv2.getRotationMatrix2D(center, angle, 1.0)
    cos_a = abs(mat[0, 0])
    sin_a = abs(mat[0, 1])
    new_w = int(np.ceil(h * sin_a + w * cos_a))
    new_h = int(np.ceil(h * cos_a + w * sin_a))
    mat[0, 2] += (new_w / 2.0) - center[0]
    mat[1, 2] += (new_h / 2.0) - center[1]

    return cv2.warpAffine(
        image_rgb,
        mat,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )


def has_uneven_illumination(gray: np.ndarray) -> bool:
    """Detect shadowed or dimly lit camera scans while leaving clean digital PNGs untouched."""
    import numpy as np

    h, w = gray.shape[:2]
    if h < 32 or w < 32:
        return False

    grid_h = max(1, h // 8)
    grid_w = max(1, w // 8)
    p95_vals: list[float] = []
    for r in range(8):
        y1 = r * grid_h
        y2 = h if r == 7 else (r + 1) * grid_h
        for c in range(8):
            x1 = c * grid_w
            x2 = w if c == 7 else (c + 1) * grid_w
            patch = gray[y1:y2, x1:x2]
            if patch.size > 0:
                p95_vals.append(float(np.percentile(patch, 95)))

    if not p95_vals:
        return False

    # Ignore grid cells wholly covered by solid black artwork when paper cells exist
    paper_vals = [v for v in p95_vals if v >= 110.0]
    if len(paper_vals) >= 8:
        spread = max(paper_vals) - min(paper_vals)
        median_bg = float(np.median(paper_vals))
        return spread > 22.0 or median_bg < 215.0

    spread = max(p95_vals) - min(p95_vals)
    median_bg = float(np.median(p95_vals))
    return spread > 22.0 or median_bg < 215.0


def clean_shadow_and_clahe(image_rgb: np.ndarray) -> np.ndarray:
    """Normalize uneven shadow gradients and enhance local contrast via LAB CLAHE."""
    import cv2
    import numpy as np

    lab = cv2.cvtColor(image_rgb, cv2.COLOR_RGB2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    if not has_uneven_illumination(l_chan):
        return image_rgb

    h, w = l_chan.shape[:2]
    # Estimate smooth paper illumination background using large morphological closing
    ksize = max(31, (min(h, w) // 25) | 1)
    ksize = min(ksize, 101)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
    bg = cv2.morphologyEx(l_chan, cv2.MORPH_CLOSE, kernel)
    bg = cv2.GaussianBlur(bg, (ksize, ksize), 0)

    # Divide out shadow gradient while keeping bright paper white (~252)
    l_norm = np.clip((l_chan.astype(np.float32) / np.maximum(bg.astype(np.float32), 1.0)) * 252.0, 0, 255).astype(
        np.uint8
    )

    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    l_clahe = clahe.apply(l_norm)
    # Blend normalized lightness and CLAHE to preserve crisp thin lines without noise amplification
    l_final = cv2.addWeighted(l_norm, 0.6, l_clahe, 0.4, 0)

    merged = cv2.merge([l_final, a_chan, b_chan])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2RGB)


def _is_multiline_prose(tb: TextBlockInfo) -> bool:
    """Return True when a PDF text block represents multi-line or long prose text."""
    stripped = tb.text.strip()
    if len(stripped) > 45:
        return True
    lines = [ln.strip() for ln in stripped.splitlines() if ln.strip()]
    return len(lines) >= 2 and len(stripped) > 20


def _count_enclosed_prose_blocks(
    box: tuple[int, int, int, int],
    text_blocks: list[TextBlockInfo],
) -> int:
    """Count multi-line prose text blocks predominantly enclosed inside `box`."""
    bx1, by1, bx2, by2 = box
    count = 0
    for tb in text_blocks:
        if not _is_multiline_prose(tb):
            continue
        ix1 = max(bx1, tb.x1)
        iy1 = max(by1, tb.y1)
        ix2 = min(bx2, tb.x2)
        iy2 = min(by2, tb.y2)
        inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
        t_area = max(1, (tb.x2 - tb.x1) * (tb.y2 - tb.y1))
        if inter / t_area >= 0.70:
            count += 1
    return count


def _is_noise_or_callout_cluster(
    box: tuple[int, int, int, int],
    w_px: int,
    h_px: int,
    text_blocks: list[TextBlockInfo],
) -> bool:
    """Filter out callout/background boxes and top/bottom 8% page-margin badges."""
    x1, y1, x2, y2 = box
    vw = x2 - x1
    vh = y2 - y1
    # Full-page borders or giant shaded callout boxes (e.g., Activity boxes)
    if vw > w_px * 0.90 and vh > h_px * 0.90:
        return True
    if vw > w_px * 0.55 and vh > h_px * 0.35:
        return True
    # Tiny page-number / running-header badges in top 9% / bottom 11% margins
    area = vw * vh
    page_area = max(1, w_px * h_px)
    if (y2 < int(0.09 * h_px) or y1 > int(0.89 * h_px)) and area < 0.02 * page_area:
        return True
    # Any single frame enclosing 2+ multi-line prose paragraphs
    if _count_enclosed_prose_blocks(box, text_blocks) >= 2:
        return True
    return False


def _cluster_drawings_fast_mask(
    raw_drawings: list[dict],
    scale: float,
    w_px: int,
    h_px: int,
    text_blocks: list[TextBlockInfo],
) -> list[VectorCluster]:
    """Cluster high-density PDF drawings via a downscaled binary mask and connected components."""
    import cv2
    import numpy as np

    ds_factor = 0.25
    ds_w = max(1, int(np.ceil(w_px * ds_factor)))
    ds_h = max(1, int(np.ceil(h_px * ds_factor)))
    mask = np.zeros((ds_h, ds_w), dtype=np.uint8)

    for drawing in raw_drawings:
        r = drawing.get("rect")
        if r is None:
            continue
        clamped = _clamp_box(
            r.x0 * scale,
            r.y0 * scale,
            r.x1 * scale,
            r.y1 * scale,
            w_px,
            h_px,
        )
        if clamped is None:
            continue
        if _is_noise_or_callout_cluster(clamped, w_px, h_px, text_blocks):
            continue
        x1, y1, x2, y2 = clamped
        dx1 = max(0, min(ds_w - 1, int(np.floor(x1 * ds_factor))))
        dy1 = max(0, min(ds_h - 1, int(np.floor(y1 * ds_factor))))
        dx2 = max(dx1 + 1, min(ds_w, int(np.ceil(x2 * ds_factor))))
        dy2 = max(dy1 + 1, min(ds_h, int(np.ceil(y2 * ds_factor))))
        cv2.rectangle(mask, (dx1, dy1), (dx2 - 1, dy2 - 1), 255, -1)

    if not np.any(mask):
        return []

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    dilated = cv2.dilate(mask, kernel, iterations=1)
    num_labels, _, stats, _ = cv2.connectedComponentsWithStats(dilated, connectivity=8)
    clusters: list[VectorCluster] = []
    for idx in range(1, num_labels):
        cx, cy, cw, ch, _ = [int(v) for v in stats[idx]]
        clamped = _clamp_box(
            cx / ds_factor,
            cy / ds_factor,
            (cx + cw) / ds_factor,
            (cy + ch) / ds_factor,
            w_px,
            h_px,
        )
        if clamped is None:
            continue
        if _is_noise_or_callout_cluster(clamped, w_px, h_px, text_blocks):
            continue
        clusters.append(VectorCluster(*clamped))
    return clusters


def normalize_pdf(
    file_bytes: bytes,
    session_dir: Path | None = None,
    dpi: int = 300,
    max_pages: int | None = None,
    page_number: int | None = None,
) -> list[NormalizedPage]:
    """Render PDF pages to 300-DPI RGB PNG and extract scaled vector/text metadata."""
    if not file_bytes:
        raise ValueError("PDF payload is empty.")
    if b"%PDF-" not in file_bytes[:1024]:
        raise ValueError("Uploaded file is not a valid PDF document.")

    import numpy as np
    import pymupdf

    try:
        doc = pymupdf.open(stream=file_bytes, filetype="pdf")
    except Exception as exc:
        raise ValueError("Invalid or corrupted PDF file.") from exc
    try:
        if doc.needs_pass:
            raise ValueError("PDF is password-protected or encrypted and cannot be analyzed.")
        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF contains zero pages.")

        if page_number is not None:
            if page_number < 1 or page_number > total_pages:
                raise ValueError(
                    f"Requested page {page_number} is out of range (PDF has {total_pages} pages)."
                )
            page_indices = [page_number - 1]
        else:
            limit = min(total_pages, max_pages) if max_pages is not None else total_pages
            page_indices = list(range(limit))

        scale = dpi / 72.0
        matrix = pymupdf.Matrix(scale, scale)
        pages: list[NormalizedPage] = []

        for page_idx in page_indices:
            page = doc.load_page(page_idx)
            page_num = page_idx + 1

            pix = page.get_pixmap(matrix=matrix, colorspace=pymupdf.csRGB, alpha=False)
            img_rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3).copy()
            w_px, h_px = pix.width, pix.height

            clean_path: Path | None = None
            if session_dir is not None:
                clean_path = save_lossless_png(img_rgb, session_dir / f"page_{page_num:03d}_clean.png")

            text_blocks: list[TextBlockInfo] = []
            raster_blocks: list[RasterBlock] = []
            for blk in page.get_text(
                "blocks",
                flags=pymupdf.TEXTFLAGS_BLOCKS | pymupdf.TEXT_PRESERVE_IMAGES,
            ):
                bx0, by0, bx1, by1, btext, block_no, block_type = blk[:7]
                clamped = _clamp_box(
                    bx0 * scale,
                    by0 * scale,
                    bx1 * scale,
                    by1 * scale,
                    w_px,
                    h_px,
                )
                if clamped is None:
                    continue
                if block_type == 0:
                    cleaned = str(btext or "").strip()
                    if cleaned:
                        text_blocks.append(
                            TextBlockInfo(
                                *clamped,
                                text=cleaned,
                                block_no=int(block_no),
                                is_small_label=len(cleaned) <= 24,
                            )
                        )
                elif block_type == 1:
                    raster_blocks.append(RasterBlock(*clamped))

            try:
                raw_drawings = page.get_drawings()
            except Exception:
                raw_drawings = []

            filtered_drawings: list[dict] = []
            for drawing in raw_drawings:
                r = drawing.get("rect")
                if r is None:
                    continue
                clamped = _clamp_box(
                    r.x0 * scale,
                    r.y0 * scale,
                    r.x1 * scale,
                    r.y1 * scale,
                    w_px,
                    h_px,
                )
                if clamped is not None and not _is_noise_or_callout_cluster(
                    clamped, w_px, h_px, text_blocks
                ):
                    filtered_drawings.append(drawing)

            vector_clusters: list[VectorCluster] = []
            if len(filtered_drawings) > 1500:
                vector_clusters = _cluster_drawings_fast_mask(
                    raw_drawings=filtered_drawings,
                    scale=scale,
                    w_px=w_px,
                    h_px=h_px,
                    text_blocks=text_blocks,
                )
            elif filtered_drawings:
                try:
                    raw_clusters = page.cluster_drawings(
                        drawings=filtered_drawings,
                        x_tolerance=4.0,
                        y_tolerance=4.0,
                    )
                except Exception:
                    raw_clusters = []

                for rect in raw_clusters:
                    clamped = _clamp_box(
                        rect.x0 * scale,
                        rect.y0 * scale,
                        rect.x1 * scale,
                        rect.y1 * scale,
                        w_px,
                        h_px,
                    )
                    if clamped is not None and not _is_noise_or_callout_cluster(
                        clamped, w_px, h_px, text_blocks
                    ):
                        vector_clusters.append(VectorCluster(*clamped))

                # Fallback if cluster_drawings missed isolated raw drawings
                if not vector_clusters:
                    for drawing in filtered_drawings:
                        r = drawing.get("rect")
                        if r is None:
                            continue
                        clamped = _clamp_box(
                            r.x0 * scale,
                            r.y0 * scale,
                            r.x1 * scale,
                            r.y1 * scale,
                            w_px,
                            h_px,
                        )
                        if clamped is not None and not _is_noise_or_callout_cluster(
                            clamped, w_px, h_px, text_blocks
                        ):
                            vector_clusters.append(VectorCluster(*clamped))

            word_boxes: list[TextBlockInfo] = []
            for w_item in page.get_text("words"):
                wx0, wy0, wx1, wy1, wtext, block_no = w_item[:6]
                cleaned_word = str(wtext or "").strip()
                if not cleaned_word:
                    continue
                clamped = _clamp_box(
                    wx0 * scale,
                    wy0 * scale,
                    wx1 * scale,
                    wy1 * scale,
                    w_px,
                    h_px,
                )
                if clamped is not None:
                    word_boxes.append(
                        TextBlockInfo(
                            *clamped,
                            text=cleaned_word,
                            block_no=int(block_no),
                            is_small_label=True,
                        )
                    )

            table_hints: list[TableHint] = []
            try:
                finder = page.find_tables()
                for tbl in getattr(finder, "tables", []):
                    bbox = getattr(tbl, "bbox", None)
                    if bbox is None:
                        continue
                    clamped = _clamp_box(
                        bbox[0] * scale,
                        bbox[1] * scale,
                        bbox[2] * scale,
                        bbox[3] * scale,
                        w_px,
                        h_px,
                    )
                    if clamped is None:
                        continue
                    row_count = int(getattr(tbl, "row_count", 0) or 0)
                    col_count = int(getattr(tbl, "col_count", 0) or 0)
                    if row_count >= 2 and col_count >= 2:
                        extracted_rows: list[list[str]] = []
                        try:
                            raw_rows = tbl.extract() or []
                            for r in raw_rows:
                                if isinstance(r, (list, tuple)):
                                    extracted_rows.append([str(c or "").replace("\n", " ").strip() for c in r])
                        except Exception:
                            extracted_rows = []
                        table_hints.append(
                            TableHint(
                                *clamped,
                                row_count=row_count,
                                col_count=col_count,
                                rows=extracted_rows,
                            )
                        )
            except Exception:
                pass

            pages.append(
                NormalizedPage(
                    page_number=page_num,
                    width_px=w_px,
                    height_px=h_px,
                    dpi=dpi,
                    source_type="pdf",
                    image_rgb=img_rgb,
                    clean_image_path=clean_path,
                    vector_clusters=vector_clusters,
                    text_blocks=text_blocks,
                    word_boxes=word_boxes,
                    raster_blocks=raster_blocks,
                    table_hints=table_hints,
                )
            )

        return pages
    finally:
        doc.close()


def normalize_image(
    file_bytes: bytes,
    session_dir: Path | None = None,
    dpi: int = 300,
) -> list[NormalizedPage]:
    """Normalize a raster image (EXIF fix, deskew, shadow/CLAHE cleanup) to lossless RGB PNG."""
    if not file_bytes:
        raise ValueError("Image payload is empty.")

    import numpy as np
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        with Image.open(io.BytesIO(file_bytes)) as raw_img:
            img = ImageOps.exif_transpose(raw_img)
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                white_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                img_rgb_pil = Image.alpha_composite(white_bg, rgba).convert("RGB")
            else:
                img_rgb_pil = img.convert("RGB")
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("Invalid or corrupted image file.") from exc

    img_rgb = np.asarray(img_rgb_pil, dtype=np.uint8)
    img_rgb = deskew_image(img_rgb)
    img_rgb = clean_shadow_and_clahe(img_rgb)

    h_px, w_px = img_rgb.shape[:2]
    clean_path: Path | None = None
    if session_dir is not None:
        clean_path = save_lossless_png(img_rgb, session_dir / "page_001_clean.png")

    return [
        NormalizedPage(
            page_number=1,
            width_px=w_px,
            height_px=h_px,
            dpi=dpi,
            source_type="image",
            image_rgb=img_rgb,
            clean_image_path=clean_path,
        )
    ]


def normalize_document(
    file_bytes: bytes,
    filename: str,
    session_dir: Path | None = None,
    dpi: int = 300,
    max_pages: int | None = None,
    page_number: int | None = None,
) -> list[NormalizedPage]:
    """Dispatch PDF or raster image normalization based on filename extension."""
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        return normalize_pdf(
            file_bytes=file_bytes,
            session_dir=session_dir,
            dpi=dpi,
            max_pages=max_pages,
            page_number=page_number,
        )
    if ext in IMAGE_EXTENSIONS:
        return normalize_image(
            file_bytes=file_bytes,
            session_dir=session_dir,
            dpi=dpi,
        )
    raise ValueError(f"Unsupported document extension '{ext}' for ingestion.")
