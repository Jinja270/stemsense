"""Generate STEMSense Direction 1 (Forest & Paper) Inno Setup 6 bitmap assets.

Outputs 24-bit RGB BMPs into assets/installer/ matching Inno Setup 6 modern wizard geometry:
- Sidebar hero (WizardImageFile): 328x628 (@200% DPI)
- Header badge (WizardSmallImageFile): 110x110 (@200% DPI)
"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "installer"

FOREST = (11, 77, 64)        # #0B4D40
PAPER = (246, 243, 236)      # #F6F3EC
LIGHT_MUTED = (182, 196, 192)
OCHRE = (217, 119, 6)        # #D97706 (Teacher accent)
SAGE = (46, 168, 134)        # #2EA886 (Student accent)

FONTS = Path(r"C:\Windows\Fonts")


def _load_font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


def _bezier(p0, p1, p2, steps: int = 24):
    return [
        (
            (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t ** 2 * p2[0],
            (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t ** 2 * p2[1],
        )
        for t in (i / steps for i in range(steps + 1))
    ]


def _draw_open_book(draw: ImageDraw.ImageDraw, cx: float, cy: float, size: float, color, stroke: int) -> None:
    """Render the Lucide open-book path from assets/stemsense-logo.svg (viewBox 0 0 24 24)."""
    s = size / 24.0
    ox, oy = cx - 12 * s, cy - 12 * s
    p = lambda x, y: (ox + x * s, oy + y * s)

    draw.line([p(12, 7), p(12, 21)], fill=color, width=stroke, joint="curve")
    left = [p(12, 7)] + _bezier(p(12, 7), p(11.6, 3.3), p(7.8, 3.0))
    left += [p(3.0, 3.0), p(2.3, 3.2), p(2.0, 4.0), p(2.0, 17.0), p(2.3, 17.7), p(3.0, 18.0), p(9.0, 18.0)]
    left += _bezier(p(9.0, 18.0), p(11.6, 18.2), p(12.0, 21.0))
    draw.line(left, fill=color, width=stroke, joint="curve")

    right = [p(12, 7)] + _bezier(p(12, 7), p(12.4, 3.3), p(16.2, 3.0))
    right += [p(21.0, 3.0), p(21.7, 3.2), p(22.0, 4.0), p(22.0, 17.0), p(21.7, 17.7), p(21.0, 18.0), p(15.0, 18.0)]
    right += _bezier(p(15.0, 18.0), p(12.4, 18.2), p(12.0, 21.0))
    draw.line(right, fill=color, width=stroke, joint="curve")

    r = stroke / 2.0
    for pt in (p(12, 7), p(12, 21)):
        draw.ellipse([pt[0] - r, pt[1] - r, pt[0] + r, pt[1] + r], fill=color)


def _center_text(draw: ImageDraw.ImageDraw, cx: float, y: float, text: str, font, fill) -> float:
    bb = draw.textbbox((0, 0), text, font=font)
    draw.text((cx - (bb[2] - bb[0]) / 2 - bb[0], y - bb[1]), text, font=font, fill=fill)
    return y + (bb[3] - bb[1])


def render_sidebar(edition: str) -> Image.Image:
    w_out, h_out, s = 328, 628, 3
    w, h = w_out * s, h_out * s
    is_teacher = edition == "teacher"
    accent = OCHRE if is_teacher else SAGE
    subtitle = "Teacher Edition" if is_teacher else "Student Edition"
    ports = "Ports 8000 / 3000" if is_teacher else "Ports 8001 / 3001"

    img = Image.new("RGB", (w, h), FOREST)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 4 * s], fill=accent)

    _draw_open_book(d, w / 2, 232 * s, 68 * s, PAPER, stroke=int(4.5 * s))
    y = _center_text(d, w / 2, 292 * s, "STEMSense", _load_font("segoeuib.ttf", 34 * s), PAPER)
    _center_text(d, w / 2, y + 10 * s, subtitle, _load_font("segoeui.ttf", 16 * s), (222, 235, 230))

    d.line([(36 * s, 558 * s), (w - 36 * s, 558 * s)], fill=PAPER, width=1)
    d.text((36 * s, 574 * s), ports, font=_load_font("consola.ttf", 11 * s), fill=LIGHT_MUTED)
    ver = "v1.0.0"
    vb = d.textbbox((0, 0), ver, font=_load_font("consola.ttf", 11 * s))
    d.text((w - 36 * s - (vb[2] - vb[0]), 574 * s), ver, font=_load_font("consola.ttf", 11 * s), fill=LIGHT_MUTED)

    return img.resize((w_out, h_out), Image.Resampling.LANCZOS)


def render_badge(edition: str) -> Image.Image:
    sz_out, s = 110, 4
    sz = sz_out * s
    accent = OCHRE if edition == "teacher" else SAGE

    img = Image.new("RGB", (sz, sz), FOREST)
    d = ImageDraw.Draw(img)
    d.rectangle([0, sz - 5 * s, sz, sz], fill=accent)
    _draw_open_book(d, sz / 2, sz / 2 - 2 * s, 54 * s, PAPER, stroke=4 * s)

    return img.resize((sz_out, sz_out), Image.Resampling.LANCZOS)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for edition in ("teacher", "student"):
        sb_path = OUT_DIR / f"wizard_{edition}.bmp"
        sm_path = OUT_DIR / f"wizard_{edition}_small.bmp"
        render_sidebar(edition).save(sb_path, "BMP")
        render_badge(edition).save(sm_path, "BMP")
        print(f"wrote {sb_path} ({sb_path.stat().st_size:,} B)")
        print(f"wrote {sm_path} ({sm_path.stat().st_size:,} B)")


if __name__ == "__main__":
    main()
