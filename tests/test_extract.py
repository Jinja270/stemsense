"""Unit tests for the Groq multimodal extraction engine."""

from __future__ import annotations

import asyncio
import base64
import io
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import numpy as np
import pytest
from groq import APIStatusError, InternalServerError, RateLimitError
from PIL import Image

from api.app.extract.groq_client import (
    FALLBACK_REPAIR_MODEL,
    MAX_IMAGE_BYTES,
    PRIMARY_REPAIR_MODEL,
    PRIMARY_VISION_MODEL,
    GroqClient,
    encode_image_data_url,
)
from api.app.extract.parser import extract_page_blocks
from api.app.schemas import (
    BBox,
    BlockType,
    DiagramType,
    EquationDomain,
    RegionCrop,
)


def _make_png(path: Path, size: tuple[int, int] = (120, 80), color: tuple[int, int, int] = (240, 240, 240)) -> Path:
    img = Image.new("RGB", size, color)
    img.save(path, format="PNG")
    return path


def _make_crop(
    tmp_path: Path,
    region_id: str,
    block_type: BlockType,
    order_index: int,
    caption: str | None = None,
) -> RegionCrop:
    img_path = _make_png(tmp_path / f"{region_id}.png")
    return RegionCrop(
        region_id=region_id,
        page_number=1,
        block_type=block_type,
        bbox=BBox(x1=10, y1=10 + order_index * 100, x2=130, y2=90 + order_index * 100),
        image_path=str(img_path),
        image_width=120,
        image_height=80,
        caption_text=caption,
        order_index=order_index,
    )


def _fake_completion(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
    )


def _image_urls_from_messages(messages: list[dict[str, Any]]) -> list[str]:
    urls: list[str] = []
    for msg in messages:
        content = msg.get("content")
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get("type") == "image_url":
                    urls.append(part["image_url"]["url"])
    return urls


def _user_text_from_messages(messages: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for msg in messages:
        if msg.get("role") != "user":
            continue
        content = msg.get("content")
        if isinstance(content, str):
            parts.append(content)
        elif isinstance(content, list):
            for item in content:
                if isinstance(item, dict) and item.get("type") == "text":
                    parts.append(item["text"])
    return "\n".join(parts)


class _FakeCompletions:
    def __init__(self, handler: Any) -> None:
        self._handler = handler
        self.calls: list[dict[str, Any]] = []

    async def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        result = self._handler(kwargs, len(self.calls))
        if asyncio.iscoroutine(result):
            return await result
        return result


class _FakeAsyncGroq:
    def __init__(self, handler: Any) -> None:
        self.completions = _FakeCompletions(handler)
        self.chat = SimpleNamespace(completions=self.completions)


@pytest.mark.asyncio
async def test_pass1_and_pass2_extraction_for_all_stem_types(tmp_path: Path) -> None:
    clean_page = _make_png(tmp_path / "page_001_clean.png", size=(400, 600))
    crops = [
        _make_crop(tmp_path, "r01_flowchart", BlockType.diagram, 0, "Fig 6.1 Photosynthesis"),
        _make_crop(tmp_path, "r02_circuit", BlockType.diagram, 1, "Fig 12.4 Series Circuit"),
        _make_crop(tmp_path, "r03_plot", BlockType.diagram, 2, "Fig 8.2 Velocity-Time Graph"),
        _make_crop(tmp_path, "r04_table", BlockType.table, 3, "Table 10.1 Refractive Index"),
        _make_crop(tmp_path, "r05_eq", BlockType.equation, 4),
        _make_crop(tmp_path, "r06_text", BlockType.text, 5),
    ]

    def handler(kwargs: dict[str, Any], _call_idx: int) -> SimpleNamespace:
        assert kwargs["model"] == PRIMARY_VISION_MODEL
        assert kwargs["response_format"] == {"type": "json_object"}
        text = _user_text_from_messages(kwargs["messages"])
        urls = _image_urls_from_messages(kwargs["messages"])
        is_pass2 = "Pass-2 Completeness Audit" in text

        if is_pass2:
            assert len(urls) == 1
        else:
            assert len(urls) == 2
        assert all(u.startswith("data:image/png;base64,") for u in urls)

        if "Fig 6.1 Photosynthesis" in text:
            if not is_pass2:
                return _fake_completion(
                    json.dumps(
                        {
                            "diagram_type": "flowchart",
                            "title": "Photosynthesis Flow",
                            "nodes": [
                                {"id": "n1", "label": "Sunlight + CO2 + H2O"},
                                {"id": "n2", "label": "Chloroplast"},
                            ],
                            "edges": [
                                {"source": "n1", "target": "n2", "label": "absorbed", "directed": True}
                            ],
                            "labels": ["Sunlight", "Chloroplast"],
                            "summary_en": "Sunlight and water enter the chloroplast.",
                            "summary_hi": "सूर्य का प्रकाश और जल हरितलवक में प्रवेश करते हैं।",
                        }
                    )
                )
            # Pass 2 patches a missing node & edge
            return _fake_completion(
                json.dumps(
                    {
                        "diagram_type": "flowchart",
                        "title": "Photosynthesis Flow",
                        "nodes": [
                            {"id": "n1", "label": "Sunlight + CO2 + H2O"},
                            {"id": "n2", "label": "Chloroplast"},
                            {"id": "n3", "label": "Glucose + O2"},
                        ],
                        "edges": [
                            {"source": "n1", "target": "n2", "label": "absorbed", "directed": True},
                            {"source": "n2", "target": "n3", "label": "produces", "directed": True},
                        ],
                        "labels": ["Sunlight", "Chloroplast", "Glucose + O2"],
                        "summary_en": "Sunlight, CO2, and water enter the chloroplast to produce glucose and oxygen.",
                        "summary_hi": "सूर्य का प्रकाश, CO2 और जल हरितलवक में प्रवेश कर ग्लूकोज और ऑक्सीजन बनाते हैं।",
                    }
                )
            )

        if "Fig 12.4 Series Circuit" in text:
            if not is_pass2:
                return _fake_completion(
                    json.dumps(
                        {
                            "diagram_type": "circuit",
                            "title": "Series Resistor Circuit",
                            "components": [
                                {"id": "v1", "type": "battery", "label": "V", "value": "12 V"},
                                {"id": "r1", "type": "resistor", "label": "R1", "value": None},
                            ],
                            "connections": [{"source": "v1", "target": "r1", "label": "wire"}],
                            "labels": ["12 V", "R1"],
                            "summary_en": "A 12 V battery connected to resistor R1.",
                            "summary_hi": "12 वोल्ट की बैटरी प्रतिरोधक R1 से जुड़ी है।",
                        }
                    )
                )
            # Pass 2 recovers omitted resistor value 10 ohm
            return _fake_completion(
                json.dumps(
                    {
                        "diagram_type": "circuit",
                        "title": "Series Resistor Circuit",
                        "components": [
                            {"id": "v1", "type": "battery", "label": "V", "value": "12 V"},
                            {"id": "r1", "type": "resistor", "label": "R1", "value": "10 Ω"},
                        ],
                        "connections": [{"source": "v1", "target": "r1", "label": "wire"}],
                        "labels": ["12 V", "R1 = 10 Ω"],
                        "summary_en": "A 12 V battery connected in series with a 10 ohm resistor R1.",
                        "summary_hi": "12 वोल्ट की बैटरी 10 ओम के प्रतिरोधक R1 के साथ श्रेणीक्रम में जुड़ी है।",
                    }
                )
            )

        if "Fig 8.2 Velocity-Time Graph" in text:
            return _fake_completion(
                json.dumps(
                    {
                        "diagram_type": "plot",
                        "title": "Velocity vs Time",
                        "axes": [
                            {"name": "x", "label": "Time", "unit": "s", "range_min": 0, "range_max": 10, "ticks": ["0", "5", "10"]},
                            {"name": "y", "label": "Velocity", "unit": "m/s", "range_min": 0, "range_max": 20, "ticks": ["0", "10", "20"]},
                        ],
                        "curves": [
                            {"label": "Uniform acceleration", "trend": "linear increasing", "key_points": ["(0, 0)", "(10, 20)"]}
                        ],
                        "key_trends": ["Constant positive slope of 2 m/s^2"],
                        "labels": ["Time (s)", "Velocity (m/s)"],
                        "summary_en": "Velocity increases linearly from 0 to 20 m/s over 10 s.",
                        "summary_hi": "वेग 10 सेकंड में 0 से 20 मीटर/सेकंड तक रैखिक रूप से बढ़ता है।",
                    }
                )
            )

        if "Table 10.1 Refractive Index" in text:
            return _fake_completion(
                json.dumps(
                    {
                        "headers": ["Medium", "Refractive Index"],
                        "rows": [["Air", "1.0003"], ["Water", "1.33"], ["Crown glass", "1.52"]],
                        "notes": ["Measured at 20 °C"],
                        "summary_en": "Refractive indices of air, water, and crown glass.",
                        "summary_hi": "वायु, जल और क्राउन कांच के अपवर्तनांक।",
                    }
                )
            )

        if "Extract the equation" in text or "`equation` crop" in text:
            return _fake_completion(
                json.dumps(
                    {
                        "latex": r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}",
                        "domain": "algebraic_calculus",
                        "spoken_en": "x equals minus b plus or minus the square root of b squared minus 4 a c, all divided by 2 a.",
                        "spoken_hi": "एक्स बराबर माइनस बी प्लस या माइनस बी वर्ग माइनस चार ए सी का वर्गमूल, पूरे का बटा दो ए।",
                        "steps": [
                            {
                                "latex": r"ax^2 + bx + c = 0",
                                "explanation_en": "Standard quadratic equation",
                                "explanation_hi": "मानक द्विघात समीकरण",
                            },
                            {
                                "latex": r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}",
                                "explanation_en": "Quadratic formula solution",
                                "explanation_hi": "द्विघात सूत्र द्वारा हल",
                            },
                        ],
                        "is_multi_step": True,
                    }
                )
            )

        # Text block (no Pass 2 audit)
        return _fake_completion(
            json.dumps(
                {
                    "text_en": "Ohm's law states that V = I R at constant temperature.",
                    "text_hi": "ओम के नियम के अनुसार नियत ताप पर V = I R होता है।",
                }
            )
        )

    fake_sdk = _FakeAsyncGroq(handler)
    client = GroqClient(api_key="test-key", base_delay=0.0, async_client=fake_sdk)

    blocks = await extract_page_blocks(clean_page, crops, client=client)

    assert [b.order_index for b in blocks] == [0, 1, 2, 3, 4, 5]
    # 5 visual/equation blocks * 2 passes + 1 text block * 1 pass = 11 calls
    assert len(fake_sdk.completions.calls) == 11

    # Flowchart patched by Pass 2
    assert blocks[0].diagram is not None
    assert blocks[0].diagram.diagram_type == DiagramType.flowchart
    assert len(blocks[0].diagram.nodes) == 3
    assert len(blocks[0].diagram.edges) == 2
    assert "हरितलवक" in blocks[0].diagram.summary_hi

    # Circuit resistor value patched by Pass 2
    assert blocks[1].diagram is not None
    assert blocks[1].diagram.diagram_type == DiagramType.circuit
    assert blocks[1].diagram.components[1].value == "10 Ω"

    # Plot
    assert blocks[2].diagram is not None
    assert blocks[2].diagram.diagram_type == DiagramType.plot
    assert len(blocks[2].diagram.axes) == 2
    assert blocks[2].diagram.curves[0].key_points == ["(0, 0)", "(10, 20)"]

    # Table
    assert blocks[3].table is not None
    assert blocks[3].table.headers == ["Medium", "Refractive Index"]
    assert len(blocks[3].table.rows) == 3
    assert "अपवर्तनांक" in blocks[3].table.summary_hi

    # Equation
    assert blocks[4].equation is not None
    assert blocks[4].equation.domain == EquationDomain.algebraic_calculus
    assert blocks[4].equation.is_multi_step is True
    assert len(blocks[4].equation.steps) == 2
    assert "वर्गमूल" in blocks[4].equation.spoken_hi
    assert "square root" in blocks[4].equation.spoken_en

    # Text
    assert blocks[5].text_en is not None and "Ohm's law" in blocks[5].text_en
    assert blocks[5].text_hi is not None and "ओम" in blocks[5].text_hi


@pytest.mark.asyncio
async def test_json_repair_via_gpt_oss_and_llama_fallback(tmp_path: Path) -> None:
    clean_page = _make_png(tmp_path / "clean.png")
    crop = _make_crop(tmp_path, "r01_eq", BlockType.equation, 0)

    seen_models: list[tuple[str, str]] = []

    def handler_gpt_oss(kwargs: dict[str, Any], call_idx: int) -> SimpleNamespace:
        model = kwargs["model"]
        fmt_type = kwargs["response_format"]["type"]
        seen_models.append((model, fmt_type))
        if call_idx == 1:
            # Malformed Pass-1 JSON (missing closing brace and wrong field type)
            return _fake_completion('{"latex": "E = mc^2", "domain": "physics_units", "spoken_en": ')
        # Repair call via openai/gpt-oss-120b with strict json_schema
        assert model == PRIMARY_REPAIR_MODEL
        assert fmt_type == "json_schema"
        assert kwargs["response_format"]["json_schema"]["strict"] is True
        return _fake_completion(
            json.dumps(
                {
                    "latex": "E = mc^2",
                    "domain": "physics_units",
                    "spoken_en": "E equals m c squared",
                    "spoken_hi": "ई बराबर एम सी वर्ग",
                    "steps": [],
                    "is_multi_step": False,
                }
            )
        )

    sdk1 = _FakeAsyncGroq(handler_gpt_oss)
    client1 = GroqClient(api_key="test-key", base_delay=0.0, async_client=sdk1)
    blocks1 = await extract_page_blocks(
        clean_page, [crop], client=client1, enable_pass2_audit=False
    )
    assert blocks1[0].equation is not None
    assert blocks1[0].equation.latex == "E = mc^2"
    assert seen_models == [
        (PRIMARY_VISION_MODEL, "json_object"),
        (PRIMARY_REPAIR_MODEL, "json_schema"),
    ]

    # Now test fallback when gpt-oss-120b strict + json_object both fail -> llama-3.3-70b-versatile
    fallback_models: list[tuple[str, str]] = []

    def handler_fallback(kwargs: dict[str, Any], call_idx: int) -> SimpleNamespace:
        model = kwargs["model"]
        fmt_type = kwargs["response_format"]["type"]
        fallback_models.append((model, fmt_type))
        if call_idx == 1:
            # Invalid Pydantic enum value triggers repair
            return _fake_completion(
                json.dumps({"latex": "F = ma", "domain": "invalid_domain"})
            )
        if model == PRIMARY_REPAIR_MODEL and fmt_type == "json_schema":
            req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
            resp = httpx.Response(400, request=req)
            raise APIStatusError("strict schema unsupported", response=resp, body=None)
        if model == PRIMARY_REPAIR_MODEL and fmt_type == "json_object":
            return _fake_completion("{still broken")
        assert model == FALLBACK_REPAIR_MODEL
        return _fake_completion(
            json.dumps(
                {
                    "latex": "F = ma",
                    "domain": "physics_units",
                    "spoken_en": "F equals m a",
                    "spoken_hi": "एफ बराबर एम ए",
                    "steps": [],
                    "is_multi_step": False,
                }
            )
        )

    sdk2 = _FakeAsyncGroq(handler_fallback)
    client2 = GroqClient(api_key="test-key", base_delay=0.0, async_client=sdk2)
    blocks2 = await extract_page_blocks(
        clean_page, [crop], client=client2, enable_pass2_audit=False
    )
    assert blocks2[0].equation is not None
    assert blocks2[0].equation.domain == EquationDomain.physics_units
    assert fallback_models == [
        (PRIMARY_VISION_MODEL, "json_object"),
        (PRIMARY_REPAIR_MODEL, "json_schema"),
        (PRIMARY_REPAIR_MODEL, "json_object"),
        (FALLBACK_REPAIR_MODEL, "json_object"),
    ]


@pytest.mark.asyncio
async def test_exponential_backoff_retry_on_429_and_5xx(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    clean_page = _make_png(tmp_path / "clean.png")
    crop = _make_crop(tmp_path, "r01_text", BlockType.text, 0)

    sleep_delays: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleep_delays.append(delay)

    monkeypatch.setattr("api.app.extract.groq_client.asyncio.sleep", fake_sleep)

    req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")

    def handler(_kwargs: dict[str, Any], call_idx: int) -> SimpleNamespace:
        if call_idx == 1:
            raise RateLimitError(
                "rate limit", response=httpx.Response(429, request=req), body=None
            )
        if call_idx == 2:
            raise InternalServerError(
                "server error", response=httpx.Response(503, request=req), body=None
            )
        return _fake_completion(
            json.dumps({"text_en": "Recovered text", "text_hi": "पुनर्प्राप्त पाठ"})
        )

    sdk = _FakeAsyncGroq(handler)
    client = GroqClient(api_key="test-key", base_delay=0.25, max_retries=3, async_client=sdk)

    blocks = await extract_page_blocks(clean_page, [crop], client=client)
    assert len(blocks) == 1
    assert blocks[0].text_en == "Recovered text"
    assert sleep_delays == [0.25, 0.5]


def test_base64_size_guard_compresses_and_downscales_only_over_threshold(tmp_path: Path) -> None:
    # Small PNG stays untouched verbatim
    small_path = _make_png(tmp_path / "small.png", size=(64, 64), color=(10, 20, 30))
    small_raw = small_path.read_bytes()
    small_url = encode_image_data_url(small_path, max_bytes=MAX_IMAGE_BYTES)
    assert small_url.startswith("data:image/png;base64,")
    decoded_small = base64.b64decode(small_url.split(",", 1)[1])
    assert decoded_small == small_raw

    # Noisy high-entropy PNG exceeding a 40 KB guard must downscale cleanly below guard
    rng = np.random.default_rng(42)
    noisy = rng.integers(0, 256, size=(280, 280, 3), dtype=np.uint8)
    buf = io.BytesIO()
    Image.fromarray(noisy, mode="RGB").save(buf, format="PNG")
    noisy_bytes = buf.getvalue()
    guard_limit = 40 * 1024
    assert len(noisy_bytes) > guard_limit

    guarded_url = encode_image_data_url(noisy_bytes, max_bytes=guard_limit)
    assert guarded_url.startswith("data:image/png;base64,")
    decoded_guarded = base64.b64decode(guarded_url.split(",", 1)[1])
    assert len(decoded_guarded) <= guard_limit

    with Image.open(io.BytesIO(decoded_guarded)) as out_img:
        assert out_img.format == "PNG"
        assert out_img.width < 280 and out_img.height < 280


@pytest.mark.asyncio
async def test_bounded_concurrency_and_reading_order_preserved(tmp_path: Path) -> None:
    clean_page = _make_png(tmp_path / "clean.png")
    # Pass crops out of order, with staggered completion times
    crops = [
        _make_crop(tmp_path, "r03_text", BlockType.text, 2),
        _make_crop(tmp_path, "r01_text", BlockType.text, 0),
        _make_crop(tmp_path, "r04_text", BlockType.text, 3),
        _make_crop(tmp_path, "r02_text", BlockType.text, 1),
    ]

    in_flight = 0
    peak_in_flight = 0

    class _OrderedClient:
        async def chat_vision_json(
            self,
            messages: list[dict[str, Any]],
            image_paths: list[str | Path] | None = None,
            **_kwargs: Any,
        ) -> str:
            nonlocal in_flight, peak_in_flight
            in_flight += 1
            peak_in_flight = max(peak_in_flight, in_flight)
            try:
                assert image_paths is not None and len(image_paths) == 2
                crop_name = Path(image_paths[1]).stem
                # Invert delay so r01 finishes last
                delay_map = {"r01_text": 0.04, "r02_text": 0.03, "r03_text": 0.02, "r04_text": 0.01}
                await asyncio.sleep(delay_map[crop_name])
                return json.dumps({"text_en": f"EN {crop_name}", "text_hi": f"HI {crop_name}"})
            finally:
                in_flight -= 1

    blocks = await extract_page_blocks(
        clean_page, crops, client=_OrderedClient(), max_concurrency=2
    )
    assert peak_in_flight <= 2
    assert [b.order_index for b in blocks] == [0, 1, 2, 3]
    assert [b.text_en for b in blocks] == [
        "EN r01_text",
        "EN r02_text",
        "EN r03_text",
        "EN r04_text",
    ]


@pytest.mark.asyncio
async def test_pass2_audit_failure_keeps_valid_pass1_result(tmp_path: Path) -> None:
    clean_page = _make_png(tmp_path / "clean.png")
    crop = _make_crop(tmp_path, "r01_table", BlockType.table, 0)

    def handler(kwargs: dict[str, Any], _call_idx: int) -> SimpleNamespace:
        text = _user_text_from_messages(kwargs["messages"])
        if "Pass-2 Completeness Audit" in text:
            raise RuntimeError("transient pass-2 error")
        return _fake_completion(
            json.dumps(
                {
                    "headers": ["Element", "Symbol"],
                    "rows": [["Hydrogen", "H"], ["Helium", "He"]],
                    "notes": [],
                    "summary_en": "Elements table",
                    "summary_hi": "तत्वों की तालिका",
                }
            )
        )

    sdk = _FakeAsyncGroq(handler)
    client = GroqClient(api_key="test-key", base_delay=0.0, max_retries=0, async_client=sdk)

    blocks = await extract_page_blocks(clean_page, [crop], client=client)
    assert len(blocks) == 1
    assert blocks[0].table is not None
    assert blocks[0].table.rows == [["Hydrogen", "H"], ["Helium", "He"]]
