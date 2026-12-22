"""Prepare real NCERT textbook page demo assets under web/public/demo/.

Exports verified, DocumentAnalysisResponse-compatible JSON and lossless 300-DPI PNG crops
from data/ncert/en/class10_science_ch11_electricity_jesc111.pdf (page 5 = textbook p. 175,
and page 6 = textbook p. 176).
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path
from typing import Any

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.app.ingest.pipeline import ingest_document_sync
from api.app.schemas import (
    BBox,
    BlockType,
    DiagramData,
    DocumentAnalysisResponse,
    EquationData,
    EquationDomain,
    EquationStep,
    PageBlock,
    PageResult,
    RegionCrop,
    TableData,
)
from api.app.verify.gate import verify_page_blocks

PDF_PATH = ROOT / "data" / "ncert" / "en" / "class10_science_ch11_electricity_jesc111.pdf"
LIVE_CIRCUIT_PATH = ROOT / "tmp" / "live_circuit_tree.json"
DEMO_DIR = ROOT / "web" / "public" / "demo"
WORK_DIR = ROOT / "tmp" / "prepare_demo"
DPI = 300
PAD_PX = 30


def _dedup_lines(text: str) -> str:
    out: list[str] = []
    for raw in text.splitlines():
        line = " ".join(raw.split())
        if not line:
            continue
        if out and out[-1] == line:
            continue
        out.append(line)
    return "\n".join(out)


def _slice_pdf_page(pdf_path: Path, page_index: int) -> bytes:
    src = pymupdf.open(pdf_path)
    try:
        one = pymupdf.open()
        try:
            one.insert_pdf(src, from_page=page_index, to_page=page_index)
            return one.tobytes()
        finally:
            one.close()
    finally:
        src.close()


def _find_line_bbox_px(
    pdf_path: Path,
    page_index: int,
    substring: str,
    width_px: int,
    height_px: int,
    dpi: int = DPI,
) -> BBox | None:
    """Locate the union pixel bbox of PDF text lines containing `substring`."""
    scale = dpi / 72.0
    doc = pymupdf.open(pdf_path)
    try:
        page = doc[page_index]
        data: dict[str, Any] = page.get_text("dict")  # type: ignore[assignment]
        hits: list[tuple[float, float, float, float]] = []
        needle = substring.lower()
        for blk in data.get("blocks", []):
            if blk.get("type") != 0:
                continue
            for line in blk.get("lines", []):
                txt = "".join(span.get("text", "") for span in line.get("spans", []))
                if needle in txt.lower():
                    hits.append(tuple(line["bbox"]))
        if not hits:
            return None
        x1 = max(0, int(round(min(b[0] for b in hits) * scale)) - 14)
        y1 = max(0, int(round(min(b[1] for b in hits) * scale)) - 10)
        x2 = min(width_px, int(round(max(b[2] for b in hits) * scale)) + 14)
        y2 = min(height_px, int(round(max(b[3] for b in hits) * scale)) + 10)
        return BBox(x1=x1, y1=y1, x2=x2, y2=y2)
    finally:
        doc.close()


def _union_bboxes(boxes: list[BBox | None]) -> BBox | None:
    valid = [b for b in boxes if b is not None]
    if not valid:
        return None
    return BBox(
        x1=min(b.x1 for b in valid),
        y1=min(b.y1 for b in valid),
        x2=max(b.x2 for b in valid),
        y2=max(b.y2 for b in valid),
    )


def _crop_with_url(
    base: RegionCrop,
    crop_url: str,
    *,
    bbox_override: BBox | None = None,
    caption_override: str | None = None,
    order_index: int = 0,
    text_hint_override: str | None = None,
) -> RegionCrop:
    bbox = bbox_override or base.bbox
    return RegionCrop(
        region_id=base.region_id,
        page_number=base.page_number,
        block_type=base.block_type,
        bbox=bbox,
        image_path=crop_url,
        image_width=bbox.width if bbox_override else base.image_width,
        image_height=bbox.height if bbox_override else base.image_height,
        caption_text=caption_override if caption_override is not None else base.caption_text,
        text_hint=text_hint_override if text_hint_override is not None else base.text_hint,
        crop_url=crop_url,
        order_index=order_index,
    )


def _synthetic_text_crop(
    region_id: str,
    page_number: int,
    bbox: BBox,
    order_index: int,
    text_hint: str,
    clean_url: str,
) -> RegionCrop:
    return RegionCrop(
        region_id=region_id,
        page_number=page_number,
        block_type=BlockType.text,
        bbox=bbox,
        image_path=clean_url,
        image_width=bbox.width,
        image_height=bbox.height,
        text_hint=text_hint,
        crop_url=None,
        order_index=order_index,
    )


def _load_verified_circuit_diagram() -> DiagramData:
    if not LIVE_CIRCUIT_PATH.is_file():
        raise FileNotFoundError(f"Expected live circuit scene graph at {LIVE_CIRCUIT_PATH}")
    raw = json.loads(LIVE_CIRCUIT_PATH.read_text(encoding="utf-8"))
    diagram = DiagramData.model_validate(raw["diagram"])
    # Normalize the cell labels against the rendered 300-DPI crop (+V, V, V, V-) and closed key K.
    diagram.title = "Electric circuit for studying Ohm's law"
    diagram.labels = [
        "Figure 11.2",
        "Electric circuit for studying Ohm's law",
        "+V",
        "V",
        "V",
        "V−",
        "X",
        "R",
        "Y",
        "+",
        "A",
        "−",
        "K",
        "+",
        "V",
        "−",
    ]
    for comp in diagram.components:
        if comp.id == "c5":
            comp.type = "plug_key"
            comp.label = "K"
            comp.value = "Closed plug key"
        elif comp.id == "c1":
            comp.value = "1.5 V each (4 cells in series, 6 V max)"
        elif comp.id == "c2":
            comp.value = "Nichrome wire XY (0.5 m)"
        elif comp.id == "c3":
            comp.value = "Series current meter (+ to X side, − to K side)"
        elif comp.id == "c4":
            comp.value = "Parallel across XY (+ to X side, − to Y side)"
    diagram.summary_en = (
        "Electric circuit for studying Ohm's law. A battery of four 1.5 V cells (with dashed tap "
        "points for connecting 1, 2, 3, or 4 cells) is connected in series with a nichrome wire "
        "resistor XY (labeled R, length about 0.5 m), an ammeter A, and a closed plug key K. "
        "A voltmeter V is connected in parallel across terminals X and Y to measure potential "
        "difference. Arrows show conventional current flowing from the positive battery terminal "
        "down the left branch, right through XY and ammeter A, through key K, and back along the "
        "top branch to the negative terminal."
    )
    diagram.summary_hi = (
        "ओम के नियम का अध्ययन करने के लिए विद्युत परिपथ आरेख। 1.5 वोल्ट के चार सेलों की बैटरी "
        "(1, 2, 3 या 4 सेल जोड़ने के लिए बिंदु-रेखा विकल्पों सहित) को एक निक्रोम तार प्रतिरोधक XY "
        "(लेबल R, लंबाई लगभग 0.5 मीटर), एक एमीटर A, और एक बंद प्लग कुंजी K के साथ श्रेणीक्रम में "
        "जोड़ा गया है। विभवांतर मापने के लिए एक वोल्टमीटर V को सिरे X और Y के समांतर क्रम में जोड़ा "
        "गया है। तीर पारंपरिक विद्युत धारा की दिशा को बैटरी के धन सिरे से बाईं भुजा, XY, एमीटर A, "
        "कुंजी K से होते हुए ऋण सिरे की ओर दर्शाते हैं।"
    )
    return diagram


def build_p175() -> DocumentAnalysisResponse:
    p175_work = WORK_DIR / "p175"
    if p175_work.exists():
        shutil.rmtree(p175_work)
    p175_work.mkdir(parents=True, exist_ok=True)

    pdf_bytes = _slice_pdf_page(PDF_PATH, 4)
    pages = ingest_document_sync(pdf_bytes, "jesc111_p5.pdf", p175_work, dpi=DPI, pad_px=PAD_PX)
    page = pages[0]

    clean_dest = DEMO_DIR / "jesc111_p5_clean.png"
    shutil.copy2(page.clean_page_image_path, clean_dest)

    by_id = {c.region_id: c for c in page.crops}
    fig_crop_src = by_id["p001_r07"]
    sym_crop_src = by_id["p001_r01"]
    obs_crop_src = by_id["p001_r08"]

    shutil.copy2(fig_crop_src.image_path, DEMO_DIR / "jesc111_p5_fig11_2.png")
    shutil.copy2(sym_crop_src.image_path, DEMO_DIR / "jesc111_p5_symbols_table.png")
    shutil.copy2(obs_crop_src.image_path, DEMO_DIR / "jesc111_p5_obs_table.png")

    clean_url = "/demo/jesc111_p5_clean.png"
    fig_url = "/demo/jesc111_p5_fig11_2.png"
    sym_url = "/demo/jesc111_p5_symbols_table.png"
    obs_url = "/demo/jesc111_p5_obs_table.png"

    # Exact PyMuPDF pixel bboxes for the 3 Activity bullets that span across the page width
    # beneath the Figure 11.2 / bullet-2 columns.
    b3_bbox = _union_bboxes(
        [
            _find_line_bbox_px(PDF_PATH, 4, "Next connect two cells", page.width_px, page.height_px),
            _find_line_bbox_px(PDF_PATH, 4, "note the respective readings", page.width_px, page.height_px),
            _find_line_bbox_px(PDF_PATH, 4, "the nichrome wire and potential", page.width_px, page.height_px),
        ]
    ) or BBox(x1=278, y1=2035, x2=2150, y2=2160)

    b4_bbox = _find_line_bbox_px(
        PDF_PATH, 4, "Repeat the above steps", page.width_px, page.height_px
    ) or BBox(x1=278, y1=2160, x2=2000, y2=2215)

    b5_bbox = _find_line_bbox_px(
        PDF_PATH, 4, "Calculate the ratio of V to I", page.width_px, page.height_px
    ) or BBox(x1=278, y1=2215, x2=1850, y2=2265)

    blocks: list[PageBlock] = []
    idx = 0

    def add_text_block(
        block_id: str,
        crop: RegionCrop,
        en: str,
        hi: str,
    ) -> None:
        nonlocal idx
        crop_copy = crop.model_copy(update={"order_index": idx})
        blocks.append(
            PageBlock(
                block_id=block_id,
                page_number=175,
                order_index=idx,
                block_type=BlockType.text,
                source_crop=crop_copy,
                text_en=en,
                text_hi=hi,
            )
        )
        idx += 1

    # 0. Top circuit symbols table (Table 11.1 continuation, items 7–11)
    sym_crop = _crop_with_url(
        sym_crop_src,
        sym_url,
        caption_override="Table 11.1 (continued) — Symbols of some commonly used components in circuit diagrams",
        order_index=idx,
    )
    blocks.append(
        PageBlock(
            block_id="blk_p175_symbols_table",
            page_number=175,
            order_index=idx,
            block_type=BlockType.table,
            source_crop=sym_crop,
            table=TableData(
                headers=["S. No.", "Component", "Symbol Description"],
                rows=[
                    ["7", "Electric bulb", "Loop filament symbol or glowing bulb icon with + and − terminals"],
                    ["8", "A resistor of resistance R", "Zig-zag line connecting two straight leads"],
                    ["9", "Variable resistance or rheostat", "Zig-zag resistor with diagonal arrow across it, or sliding contact arrow above"],
                    ["10", "Ammeter", "Circle labeled A with + terminal on the left and − terminal on the right"],
                    ["11", "Voltmeter", "Circle labeled V with + terminal on the left and − terminal on the right"],
                ],
                notes=["Continued from page 174 (Table 11.1, items 1–6)."],
                summary_en=(
                    "Standard circuit diagram symbols 7 through 11: electric bulb, fixed resistor R, "
                    "variable resistance or rheostat, ammeter A with positive and negative terminals, "
                    "and voltmeter V with positive and negative terminals."
                ),
                summary_hi=(
                    "मानक विद्युत परिपथ प्रतीक 7 से 11: विद्युत बल्ब, नियत प्रतिरोधक R, परिवर्ती प्रतिरोध "
                    "या धारा नियंत्रक (रियोस्टेट), धन तथा ऋण टर्मिनलों वाला एमीटर A, और धन तथा ऋण टर्मिनलों "
                    "वाला वोल्टमीटर V।"
                ),
            ),
        )
    )
    idx += 1

    # 1. Section heading: 11.4 OHM'S LAW
    add_text_block(
        "blk_p175_heading",
        _crop_with_url(
            by_id["p001_r02"],
            clean_url,
            order_index=idx,
            text_hint_override="11.4 OHM'S LAW",
        ).model_copy(update={"crop_url": None}),
        "11.4 OHM'S LAW",
        "11.4 ओम का नियम",
    )

    # 2. Intro question paragraph
    add_text_block(
        "blk_p175_intro",
        _crop_with_url(
            by_id["p001_r03"],
            clean_url,
            order_index=idx,
            text_hint_override=(
                "Is there a relationship between the potential difference across a conductor "
                "and the current through it? Let us explore with an Activity."
            ),
        ).model_copy(update={"crop_url": None}),
        "Is there a relationship between the potential difference across a conductor and the current through it? Let us explore with an Activity.",
        "क्या किसी चालक के सिरों के बीच विभवांतर और उससे प्रवाहित विद्युत धारा के बीच कोई संबंध है? आइए इसे एक क्रियाकलाप द्वारा समझें।",
    )

    # 3. Activity 11.1 heading
    add_text_block(
        "blk_p175_activity_title",
        _crop_with_url(
            by_id["p001_r04"],
            clean_url,
            order_index=idx,
            text_hint_override="Activity 11.1",
        ).model_copy(update={"crop_url": None}),
        "Activity 11.1",
        "क्रियाकलाप 11.1",
    )

    # 4. Activity bullet 1
    add_text_block(
        "blk_p175_act_b1",
        _crop_with_url(
            by_id["p001_r05"],
            clean_url,
            order_index=idx,
        ).model_copy(update={"crop_url": None}),
        "Set up a circuit as shown in Fig. 11.2, consisting of a nichrome wire XY of length, say 0.5 m, an ammeter, a voltmeter and four cells of 1.5 V each. (Nichrome is an alloy of nickel, chromium, manganese, and iron metals.)",
        "चित्र 11.2 में दर्शाए अनुसार एक परिपथ तैयार कीजिए, जिसमें लगभग 0.5 m लंबाई का एक निक्रोम तार XY, एक एमीटर, एक वोल्टमीटर तथा 1.5 V के चार सेल लगे हों। (निक्रोम निकल, क्रोमियम, मैंगनीज़ तथा आयरन धातुओं की एक मिश्रधातु है।)",
    )

    # 5. Figure 11.2 (placed right after bullet 1 which references Fig. 11.2, keeping exact bbox)
    fig_crop = _crop_with_url(
        fig_crop_src,
        fig_url,
        caption_override="Figure 11.2 Electric circuit for studying Ohm's law",
        order_index=idx,
    )
    blocks.append(
        PageBlock(
            block_id="blk_p175_fig11_2",
            page_number=175,
            order_index=idx,
            block_type=BlockType.diagram,
            source_crop=fig_crop,
            diagram=_load_verified_circuit_diagram(),
        )
    )
    idx += 1

    # 6. Activity bullet 2
    add_text_block(
        "blk_p175_act_b2",
        _crop_with_url(
            by_id["p001_r06"],
            clean_url,
            order_index=idx,
        ).model_copy(update={"crop_url": None}),
        "First use only one cell as the source in the circuit. Note the reading in the ammeter I, for the current and reading of the voltmeter V for the potential difference across the nichrome wire XY in the circuit. Tabulate them in the Table given.",
        "सबसे पहले परिपथ में विद्युत स्रोत के रूप में केवल एक सेल का उपयोग कीजिए। परिपथ में निक्रोम तार XY से प्रवाहित होने वाली विद्युत धारा I के लिए एमीटर का पाठ्यांक तथा तार के सिरों के बीच विभवांतर V के लिए वोल्टमीटर का पाठ्यांक नोट कीजिए। इन्हें दी गई तालिका में लिखिए।",
    )

    # 7. Activity bullet 3
    add_text_block(
        "blk_p175_act_b3",
        _synthetic_text_crop(
            "p175_b3",
            175,
            b3_bbox,
            idx,
            "Next connect two cells in the circuit and note the respective readings of the ammeter and voltmeter for the values of current through the nichrome wire and potential difference across the nichrome wire.",
            clean_url,
        ),
        "Next connect two cells in the circuit and note the respective readings of the ammeter and voltmeter for the values of current through the nichrome wire and potential difference across the nichrome wire.",
        "इसके पश्चात परिपथ में दो सेल जोड़िए और निक्रोम तार से प्रवाहित विद्युत धारा तथा उसके सिरों के बीच विभवांतर के मान के लिए क्रमशः एमीटर तथा वोल्टमीटर के पाठ्यांक नोट कीजिए।",
    )

    # 8. Activity bullet 4
    add_text_block(
        "blk_p175_act_b4",
        _synthetic_text_crop(
            "p175_b4",
            175,
            b4_bbox,
            idx,
            "Repeat the above steps using three cells and then four cells in the circuit separately.",
            clean_url,
        ),
        "Repeat the above steps using three cells and then four cells in the circuit separately.",
        "उपर्युक्त चरणों को क्रमशः तीन सेल और फिर चार सेल अलग-अलग परिपथ में जोड़कर दोहराइए।",
    )

    # 9. Activity bullet 5
    add_text_block(
        "blk_p175_act_b5",
        _synthetic_text_crop(
            "p175_b5",
            175,
            b5_bbox,
            idx,
            "Calculate the ratio of V to I for each pair of potential difference V and current I.",
            clean_url,
        ),
        "Calculate the ratio of V to I for each pair of potential difference V and current I.",
        "विभवांतर V तथा विद्युत धारा I के प्रत्येक युग्म के लिए V/I अनुपात परिकलित कीजिए।",
    )

    # 10. Activity 11.1 Observation Table
    obs_crop = _crop_with_url(
        obs_crop_src,
        obs_url,
        caption_override="Activity 11.1 — Observation Table for V and I across nichrome wire XY",
        order_index=idx,
    )
    blocks.append(
        PageBlock(
            block_id="blk_p175_obs_table",
            page_number=175,
            order_index=idx,
            block_type=BlockType.table,
            source_crop=obs_crop,
            table=TableData(
                headers=[
                    "S. No.",
                    "Number of cells used in the circuit",
                    "Current through the nichrome wire, I (ampere)",
                    "Potential difference across the nichrome wire, V (volt)",
                    "V/I (volt/ampere)",
                ],
                rows=[
                    ["1", "1", "—", "—", "—"],
                    ["2", "2", "—", "—", "—"],
                    ["3", "3", "—", "—", "—"],
                    ["4", "4", "—", "—", "—"],
                ],
                notes=[
                    "Blank cells are meant to be recorded during Activity 11.1.",
                    "Note: In the NCERT reprint PDF, the parenthetical unit '(ampere)' and 'wire, V (volt)' wrap visually slightly shifted between columns 2 and 3; headers above follow the physical quantities.",
                ],
                summary_en=(
                    "Blank observation table with 5 columns and 4 rows for recording current I in amperes, "
                    "potential difference V in volts, and the ratio V divided by I across a nichrome wire "
                    "using 1, 2, 3, and 4 cells in series."
                ),
                summary_hi=(
                    "क्रियाकलाप 11.1 के लिए 5 स्तंभों और 4 पंक्तियों की रिक्त प्रेक्षण तालिका, जिसमें 1, 2, 3 और 4 "
                    "सेलों के लिए निक्रोम तार में प्रवाहित धारा I (एम्पियर), विभवांतर V (वोल्ट), और अनुपात V/I "
                    "(वोल्ट/एम्पियर) दर्ज किए जाते हैं।"
                ),
            ),
        )
    )
    idx += 1

    # 11. Activity bullet 6
    add_text_block(
        "blk_p175_act_b6",
        _crop_with_url(
            by_id["p001_r09"],
            clean_url,
            order_index=idx,
            text_hint_override="Plot a graph between V and I, and observe the nature of the graph.",
        ).model_copy(update={"crop_url": None}),
        "Plot a graph between V and I, and observe the nature of the graph.",
        "V तथा I के बीच एक ग्राफ़ खींचिए तथा इस ग्राफ़ की प्रकृति का प्रेक्षण कीजिए।",
    )

    # 12. Key companion equation block (Ohm's law V = I R, Eq. 11.5 from the immediately following page)
    blocks.append(
        PageBlock(
            block_id="blk_p175_ohms_eq",
            page_number=175,
            order_index=idx,
            block_type=BlockType.equation,
            source_crop=None,
            equation=EquationData(
                latex=r"V = I R",
                domain=EquationDomain.physics_units,
                spoken_en=(
                    "Ohm's law key equation (from page 176): V equals I times R, where V is potential "
                    "difference in volts, I is electric current in amperes, and R is constant resistance in ohms."
                ),
                spoken_hi=(
                    "ओम के नियम का मुख्य सूत्र (पृष्ठ 176 से): V बराबर I गुणा R, जहाँ V वोल्ट में विभवांतर है, "
                    "I एम्पियर में विद्युत धारा है, और R ओम में नियत प्रतिरोध है।"
                ),
                steps=[
                    EquationStep(
                        latex=r"\frac{V}{I} = R",
                        explanation_en="Constant ratio observed across Activity 11.1 (Eq. 11.4)",
                        explanation_hi="क्रियाकलाप 11.1 में प्राप्त नियत अनुपात (समीकरण 11.4)",
                    ),
                    EquationStep(
                        latex=r"V = I R",
                        explanation_en="Multiply both sides by current I (Eq. 11.5)",
                        explanation_hi="दोनों पक्षों को धारा I से गुणा करें (समीकरण 11.5)",
                    ),
                    EquationStep(
                        latex=r"I = \frac{V}{R}",
                        explanation_en="Current is inversely proportional to resistance R (Eq. 11.7)",
                        explanation_hi="धारा प्रतिरोध R के व्युत्क्रमानुपाती होती है (समीकरण 11.7)",
                    ),
                ],
                is_multi_step=True,
            ),
        )
    )

    verified_blocks = verify_page_blocks(blocks)
    crops = [b.source_crop for b in verified_blocks if b.source_crop is not None]

    page_result = PageResult(
        page_number=175,
        width_px=page.width_px,
        height_px=page.height_px,
        clean_page_image_path=clean_url,
        clean_page_url=clean_url,
        crops=crops,
        blocks=verified_blocks,
    )

    return DocumentAnalysisResponse(
        session_id="demo-ncert-jesc111-p175",
        filename="NCERT_Class10_Science_Ch11_p175.pdf",
        page_count=1,
        pages=[page_result],
        processing_ms=0.0,
        warnings=[],
    )


def build_p176() -> DocumentAnalysisResponse | None:
    p176_work = WORK_DIR / "p176"
    if p176_work.exists():
        shutil.rmtree(p176_work)
    p176_work.mkdir(parents=True, exist_ok=True)

    pdf_bytes = _slice_pdf_page(PDF_PATH, 5)
    pages = ingest_document_sync(pdf_bytes, "jesc111_p6.pdf", p176_work, dpi=DPI, pad_px=PAD_PX)
    page = pages[0]

    clean_dest = DEMO_DIR / "jesc111_p6_clean.png"
    shutil.copy2(page.clean_page_image_path, clean_dest)

    fig_crop_src = next((c for c in page.crops if c.block_type == BlockType.diagram), None)
    if fig_crop_src is None:
        return None
    fig_dest = DEMO_DIR / "jesc111_p6_fig11_3.png"
    shutil.copy2(fig_crop_src.image_path, fig_dest)

    clean_url = "/demo/jesc111_p6_clean.png"
    fig_url = "/demo/jesc111_p6_fig11_3.png"

    fig_crop = _crop_with_url(
        fig_crop_src,
        fig_url,
        caption_override="Figure 11.3 V–I graph for a nichrome wire",
        order_index=0,
    )

    blocks = verify_page_blocks(
        [
            PageBlock(
                block_id="blk_p176_fig11_3",
                page_number=176,
                order_index=0,
                block_type=BlockType.diagram,
                source_crop=fig_crop,
                diagram=DiagramData.model_validate(
                    {
                        "diagram_type": "plot",
                        "title": "V–I graph for a nichrome wire",
                        "axes": [
                            {
                                "name": "x",
                                "label": "Current (I)",
                                "unit": "A",
                                "range_min": 0,
                                "range_max": 0.6,
                                "ticks": ["0", "0.1", "0.2", "0.3", "0.4", "0.5", "0.6"],
                            },
                            {
                                "name": "y",
                                "label": "Potential difference (V)",
                                "unit": "V",
                                "range_min": 0,
                                "range_max": 1.6,
                                "ticks": ["0", "0.4", "0.8", "1.2", "1.6"],
                            },
                        ],
                        "curves": [
                            {
                                "label": "Nichrome wire V–I line",
                                "description": "Straight line passing through the origin (0, 0).",
                                "trend": "linear increasing",
                                "key_points": ["(0, 0)"],
                            }
                        ],
                        "key_trends": [
                            "Potential difference V increases linearly with current I at constant temperature.",
                            "The straight line passes through the origin, confirming constant ratio V/I = R.",
                        ],
                        "labels": [
                            "Figure 11.3",
                            "Potential difference (V)",
                            "Current (A)",
                        ],
                        "summary_en": (
                            "A straight-line V–I graph passing through the origin for a nichrome wire. "
                            "As current I on the horizontal axis increases, potential difference V on the "
                            "vertical axis increases proportionally, illustrating Ohm's law."
                        ),
                        "summary_hi": (
                            "निक्रोम तार के लिए मूल बिंदु से गुजरने वाला सरल रेखा V–I ग्राफ़। क्षैतिज अक्ष पर "
                            "धारा I बढ़ने के साथ ऊर्ध्वाधर अक्ष पर विभवांतर V समानुपाती रूप से बढ़ता है, जो ओम के "
                            "नियम को दर्शाता है।"
                        ),
                    }
                ),
            ),
            PageBlock(
                block_id="blk_p176_eq_11_5",
                page_number=176,
                order_index=1,
                block_type=BlockType.equation,
                source_crop=None,
                equation=EquationData(
                    latex=r"V = I R",
                    domain=EquationDomain.physics_units,
                    spoken_en="V equals I times R, where R is the constant resistance of the conductor in ohms.",
                    spoken_hi="V बराबर I गुणा R, जहाँ R ओम में चालक का नियत प्रतिरोध है।",
                    steps=[
                        EquationStep(latex=r"V \propto I", explanation_en="Ohm's law (11.4)", explanation_hi="ओम का नियम (11.4)"),
                        EquationStep(latex=r"V = I R", explanation_en="Proportionality constant R (11.5)", explanation_hi="समानुपातिक स्थिरांक R (11.5)"),
                        EquationStep(latex=r"R = \frac{V}{I}", explanation_en="Resistance definition (11.6)", explanation_hi="प्रतिरोध की परिभाषा (11.6)"),
                    ],
                    is_multi_step=True,
                ),
            ),
        ]
    )

    crops = [b.source_crop for b in blocks if b.source_crop is not None]
    return DocumentAnalysisResponse(
        session_id="demo-ncert-jesc111-p176",
        filename="NCERT_Class10_Science_Ch11_p176.pdf",
        page_count=1,
        pages=[
            PageResult(
                page_number=176,
                width_px=page.width_px,
                height_px=page.height_px,
                clean_page_image_path=clean_url,
                clean_page_url=clean_url,
                crops=crops,
                blocks=blocks,
            )
        ],
        processing_ms=0.0,
        warnings=[],
    )


def main() -> None:
    DEMO_DIR.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)

    p175 = build_p175()
    out_p175 = DEMO_DIR / "ncert_p175.json"
    out_p175.write_text(p175.model_dump_json(indent=2), encoding="utf-8")
    print(f"Wrote {out_p175} ({len(p175.pages[0].blocks)} blocks, {len(p175.pages[0].crops)} crops)")
    for b in p175.pages[0].blocks:
        ver = b.verification
        print(
            f"  [{b.order_index:2d}] {b.block_id:24s} {b.block_type.value:8s} "
            f"tier={ver.tier_passed if ver else '-'} conf={ver.confidence.value if ver else '-'} "
            f"warns={len(ver.warnings_en) if ver else 0}"
        )

    p176 = build_p176()
    if p176 is not None:
        out_p176 = DEMO_DIR / "ncert_p176.json"
        out_p176.write_text(p176.model_dump_json(indent=2), encoding="utf-8")
        print(f"Wrote {out_p176} ({len(p176.pages[0].blocks)} blocks, {len(p176.pages[0].crops)} crops)")

    # Clean up temporary working dir
    shutil.rmtree(WORK_DIR, ignore_errors=True)


if __name__ == "__main__":
    main()
