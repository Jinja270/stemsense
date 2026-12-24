"""Tests for the LLM-powered teachable narration generator (api.app.tutor)."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from api.app.main import app, get_tutor_dependencies
from api.app.tutor import (
    AskResult,
    NarrationResult,
    QuizResult,
    ask_page_async,
    build_page_context,
    generate_quiz_async,
    is_skippable_block,
    narrate_block_async,
    narrate_page_async,
)


class _FakeCompletions:
    def __init__(self, handler):
        self._handler = handler
        self.calls: list[dict] = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        content = self._handler(kwargs)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
        )


class _FakeGroq:
    def __init__(self, handler):
        self.chat = SimpleNamespace(completions=_FakeCompletions(handler))


def test_build_page_context_summarizes_mixed_blocks() -> None:
    blocks = [
        {"block_type": "text", "text_en": "11.4 Ohm's Law. Set up a circuit using a nichrome wire."},
        {
            "block_type": "equation",
            "equation": {"latex": r"\frac{V}{I} = R", "spoken_en": "V divided by I equals R"},
        },
        {
            "block_type": "diagram",
            "diagram": {"title": "Figure 11.2", "summary_en": "Four cells connected in series."},
        },
        {
            "block_type": "table",
            "table": {"headers": ["No. of cells", "Current (A)", "V/I"], "summary_en": "Ohm's law table."},
        },
    ]
    ctx = build_page_context(blocks)
    assert "[1 text]" in ctx
    assert "[2 equation]" in ctx
    assert "[3 diagram] Figure 11.2" in ctx
    assert "No. of cells, Current (A), V/I" in ctx


@pytest.mark.asyncio
async def test_narrate_block_cleans_output_and_caches(tmp_path: Path) -> None:
    def _handler(_kwargs):
        return (
            "<think>plan briefly</think>\n"
            "```json\n"
            '{"narration":"**Potential difference** is the push that moves charges. '
            'In Ohm\'s law, V equals I times R.",'
            '"key_concept":"Voltage pushes current against resistance.",'
            '"glossary":[{"term":"resistance","simple_meaning":"how strongly a wire slows current"}]}\n'
            "```"
        )

    fake = _FakeGroq(_handler)
    block = {
        "block_id": "eq_ohm",
        "block_type": "equation",
        "equation": {"latex": "V = I R", "spoken_en": "V equals I R"},
    }

    res1 = await narrate_block_async(
        block=block,
        page_context="Section 11.4 Ohm's Law",
        lang="en",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert not res1.cached
    assert not res1.fallback
    assert "**" not in res1.narration
    assert "<think>" not in res1.narration
    assert "Potential difference" in res1.narration
    assert res1.key_concept == "Voltage pushes current against resistance."
    assert res1.glossary[0]["term"] == "resistance"
    assert len(fake.chat.completions.calls) == 1

    # Cache hit must not call the LLM again.
    res2 = await narrate_block_async(
        block=block,
        page_context="Section 11.4 Ohm's Law",
        lang="en",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert res2.cached is True
    assert res2.narration == res1.narration
    assert len(fake.chat.completions.calls) == 1


@pytest.mark.asyncio
async def test_narrate_block_falls_back_to_secondary_model(tmp_path: Path) -> None:
    def _handler(kwargs):
        if kwargs["model"] == "openai/gpt-oss-120b":
            raise RuntimeError("rate limit 429")
        return json.dumps(
            {
                "narration": "A voltmeter sits across two points to measure voltage.",
                "key_concept": "Voltmeter measures potential difference in parallel.",
                "glossary": [],
            }
        )

    fake = _FakeGroq(_handler)
    res = await narrate_block_async(
        block={"block_id": "fig1", "block_type": "diagram", "diagram": {"title": "Fig 11.2", "summary_en": "Circuit"}},
        node_label="voltmeter V",
        node_detail="Parallel across XY",
        lang="en",
        style="brief",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert res.fallback is False
    assert res.model == "openai/gpt-oss-20b"
    assert len(fake.chat.completions.calls) == 2


@pytest.mark.asyncio
async def test_narrate_block_without_key_returns_verbatim_fallback(tmp_path: Path) -> None:
    res = await narrate_block_async(
        block={"block_id": "b1", "block_type": "text", "text_en": "Set up a circuit."},
        lang="en",
        cache_dir=tmp_path,
        api_key="",
    )
    assert res.fallback is True
    assert res.model == "fallback"
    assert res.narration == "Set up a circuit."


def test_tutor_narrate_endpoint(tmp_path: Path) -> None:
    async def _fake_narrate(**kwargs):
        assert kwargs["block"]["block_id"] == "blk_1"
        assert kwargs["node_label"] == "ammeter A"
        return NarrationResult(
            cache_key="abc123",
            narration="The ammeter measures how much electric current flows through the loop.",
            key_concept="Ammeter measures current in series.",
            glossary=[{"term": "ammeter", "simple_meaning": "a tool that counts electric current"}],
            model="openai/gpt-oss-120b",
            lang="en",
            style="brief",
            cached=False,
            fallback=False,
        )

    app.dependency_overrides[get_tutor_dependencies] = lambda: {
        "narrate_fn": _fake_narrate,
        "cache_dir": tmp_path,
    }
    try:
        client = TestClient(app)
        resp = client.post(
            "/api/v1/tutor/narrate",
            json={
                "block": {"block_id": "blk_1", "block_type": "diagram"},
                "page_context": "Ohm's Law circuit",
                "lang": "en",
                "style": "brief",
                "node_label": "ammeter A",
                "node_detail": "Series current meter",
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["key_concept"] == "Ammeter measures current in series."
        assert body["glossary"][0]["term"] == "ammeter"
        assert body["fallback"] is False
    finally:
        app.dependency_overrides.pop(get_tutor_dependencies, None)


@pytest.mark.asyncio
async def test_skips_missing_extraction_and_decorative_header_logos(tmp_path: Path) -> None:
    missing_icon = {
        "block_id": "blk_p001_r04",
        "block_type": "diagram",
        "diagram": {
            "title": "p001_r04",
            "summary_en": "Extraction unavailable for p001_r04.",
            "nodes": [],
            "components": [],
            "edges": [],
            "connections": [],
            "axes": [],
            "curves": [],
        },
        "source_crop": {"image_width": 182, "image_height": 178},
    }
    physics_logo = {
        "block_id": "blk_p002_r01",
        "block_type": "diagram",
        "diagram": {
            "title": "Physics",
            "summary_en": "A header graphic displaying the word 'Physics' next to a logo composed of a grey square and a blue square.",
            "nodes": [],
            "components": [],
            "edges": [],
            "connections": [],
            "axes": [],
            "curves": [],
        },
        "source_crop": {"image_width": 500, "image_height": 140},
    }
    real_prose = {
        "block_id": "blk_p002_r02",
        "block_type": "text",
        "text_en": "Thomas Young performed his interference experiment in 1801.",
    }
    assert is_skippable_block(missing_icon) is True
    assert is_skippable_block(physics_logo) is True
    assert is_skippable_block(real_prose) is False

    fake = _FakeGroq(
        lambda _kw: json.dumps(
            {
                "blocks": {
                    "blk_p002_r02": {
                        "narration": "In 1801, Thomas Young proved that light behaves like a wave.",
                        "key_concept": "Young's experiment confirmed light is a wave.",
                        "glossary": [],
                    }
                }
            }
        )
    )
    items = await narrate_page_async(
        blocks=[missing_icon, physics_logo, real_prose],
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert items["blk_p001_r04"].skipped is True
    assert items["blk_p002_r01"].skipped is True
    assert items["blk_p002_r02"].skipped is False
    assert "Young" in items["blk_p002_r02"].narration
    # Only the 1 real prose block should have hit the LLM.
    assert len(fake.chat.completions.calls) == 1


@pytest.mark.asyncio
async def test_ask_page_and_generate_quiz_helpers_and_endpoints() -> None:
    fake_ask = _FakeGroq(
        lambda _kw: json.dumps(
            {
                "answer": "Light slows down in water because water is optically denser than air.",
                "follow_up_hint": "Want to hear how Snell's law measures that bend?",
            }
        )
    )
    ask_res = await ask_page_async(
        question="Why does light slow down in water?",
        page_context="Huygens wave model predicts light slows down in denser media.",
        lang="en",
        groq_client=fake_ask,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert not ask_res.fallback
    assert "optically denser" in ask_res.answer

    fake_quiz = _FakeGroq(
        lambda _kw: json.dumps(
            {
                "questions": [
                    {
                        "question": "According to Huygens' wave theory, what happens to light entering water?",
                        "options": ["It speeds up", "It slows down", "It stops", "It turns red"],
                        "correct_index": 1,
                        "explanation": "Wave optics predicts light slows down when bending toward the normal.",
                    }
                ]
            }
        )
    )
    quiz_res = await generate_quiz_async(
        page_context="Huygens wave model predicts light slows down in denser media.",
        lang="en",
        count=1,
        groq_client=fake_quiz,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert not quiz_res.fallback
    assert len(quiz_res.questions) == 1
    assert quiz_res.questions[0]["correct_index"] == 1

    async def _fake_ask_fn(**_kw):
        return AskResult(answer="Wave speed drops in water.", follow_up_hint="Try the quiz with Q!")

    async def _fake_quiz_fn(**_kw):
        return QuizResult(
            questions=[
                {
                    "question": "Which model matched Foucault's 1850 water experiment?",
                    "options": ["Particle", "Wave", "Thermal", "Sound"],
                    "correct_index": 1,
                    "explanation": "Foucault confirmed light travels slower in water.",
                }
            ]
        )

    async def _fake_stt_fn(audio_bytes: bytes, filename: str, lang: str) -> str:
        assert audio_bytes == b"fakewebm"
        assert lang == "en"
        return "Why does light slow down?"

    app.dependency_overrides[get_tutor_dependencies] = lambda: {
        "ask_fn": _fake_ask_fn,
        "quiz_fn": _fake_quiz_fn,
        "stt_fn": _fake_stt_fn,
    }
    try:
        client = TestClient(app)
        r_ask = client.post(
            "/api/v1/tutor/ask",
            json={"question": "Why?", "page_context": "Wave optics", "lang": "en"},
        )
        assert r_ask.status_code == 200
        assert r_ask.json()["answer"] == "Wave speed drops in water."

        r_quiz = client.post(
            "/api/v1/tutor/quiz",
            json={"page_context": "Wave optics", "lang": "en", "count": 1},
        )
        assert r_quiz.status_code == 200
        assert len(r_quiz.json()["questions"]) == 1

        r_stt = client.post(
            "/api/v1/stt/transcribe",
            files={"file": ("q.webm", b"fakewebm", "audio/webm")},
            data={"lang": "en"},
        )
        assert r_stt.status_code == 200
        assert r_stt.json()["text"] == "Why does light slow down?"
    finally:
        app.dependency_overrides.pop(get_tutor_dependencies, None)


@pytest.mark.asyncio
async def test_narrate_page_whole_lesson_single_call_headings_and_cache(tmp_path: Path) -> None:
    heading1 = {"block_id": "h1", "block_type": "text", "text_en": "Chapter Ten WAVE OPTICS"}
    heading2 = {"block_id": "h2", "block_type": "text", "text_en": "10.1 INTRODUCTION"}
    prose1 = {
        "block_id": "p1",
        "block_type": "text",
        "text_en": "Descartes proposed a corpuscular model of light in 1637 and derived Snell's law.",
    }
    prose2 = {
        "block_id": "p2",
        "block_type": "text",
        "text_en": "Huygens introduced the wave theory in 1678, predicting that light slows down in water.",
    }
    diag1 = {
        "block_id": "d1",
        "block_type": "diagram",
        "diagram": {
            "diagram_type": "circuit",
            "title": "Figure 11.2",
            "summary_en": "Cell on the top left, ammeter on the right, voltmeter in parallel across XY.",
            "components": [{"id": "c1", "type": "ammeter", "label": "A", "value": None}],
            "nodes": [],
            "edges": [],
            "connections": [],
        },
    }

    captured_kwargs: list[dict] = []

    def _handler(kwargs: dict) -> str:
        captured_kwargs.append(kwargs)
        return json.dumps(
            {
                "blocks": {
                    "p1": {
                        "narration": "In 1637, Descartes modeled light as tiny particles and derived Snell's law of refraction.",
                        "key_concept": "Descartes described light as moving particles.",
                        "glossary": [{"term": "refraction", "simple_meaning": "bending of light across media"}],
                    },
                    "p2": {
                        "narration": "Next, in 1678, Huygens proposed a wave model predicting that light slows down when entering water.",
                        "key_concept": "Huygens modeled light as a wave.",
                        "glossary": [],
                    },
                    "d1": {
                        "narration": "This diagram puts the cell on the top left and the ammeter on the right in series, with the voltmeter connected in parallel across XY.",
                        "key_concept": "Ammeter measures current in series; voltmeter sits across XY.",
                        "glossary": [],
                    },
                }
            }
        )

    fake = _FakeGroq(_handler)
    blocks = [heading1, heading2, prose1, prose2, diag1]

    res1 = await narrate_page_async(
        blocks=blocks,
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )

    assert len(captured_kwargs) == 1
    assert captured_kwargs[0]["max_tokens"] == 3800
    assert captured_kwargs[0]["reasoning_effort"] == "low"
    sys_prompt = captured_kwargs[0]["messages"][0]["content"]
    assert "BANNED CLICHÉS" in sys_prompt
    assert "MENTAL-CANVAS VISUALIZATION" in sys_prompt

    # Headings remain crisp and deterministic (no expansion, empty key_concept/glossary).
    assert res1["h1"].model == "heading"
    assert res1["h1"].narration == "Chapter Ten WAVE OPTICS"
    assert res1["h1"].key_concept == ""
    assert res1["h1"].glossary == []
    assert res1["h2"].model == "heading"
    assert res1["h2"].narration == "10.1 INTRODUCTION"

    # Prose and diagram populated in one call with zero fallbacks.
    assert res1["p1"].fallback is False
    assert res1["p2"].fallback is False
    assert res1["d1"].fallback is False
    assert "top left" in res1["d1"].narration
    assert "parallel across XY" in res1["d1"].narration

    # Second call hits whole-page cache (0 additional LLM calls).
    res2 = await narrate_page_async(
        blocks=blocks,
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert len(captured_kwargs) == 1
    assert res2["p1"].cached is True
    assert res2["p2"].cached is True
    assert res2["d1"].cached is True
    assert res2["p1"].narration == res1["p1"].narration


@pytest.mark.asyncio
async def test_narrate_page_partial_response_falls_back_only_for_missing_block(tmp_path: Path) -> None:
    b1 = {
        "block_id": "p1",
        "block_type": "text",
        "text_en": "Foucault showed in 1850 that light travels slower in water than in air.",
    }
    b2 = {
        "block_id": "p2",
        "block_type": "text",
        "text_en": "This matched the prediction of Huygens' wave theory rather than the particle model.",
    }

    calls: list[dict] = []

    def _handler(kwargs: dict) -> str:
        calls.append(kwargs)
        if len(calls) == 1:
            # Whole-page call intentionally omits p2.
            return json.dumps(
                {
                    "blocks": [
                        {
                            "block_id": "p1",
                            "narration": "In 1850, Foucault measured that light slows down in water compared to air.",
                            "key_concept": "Light travels slower in water.",
                            "glossary": [],
                        }
                    ]
                }
            )
        # Single-block fallback must only be invoked for p2.
        user_msg = kwargs["messages"][1]["content"]
        assert "p2" in user_msg
        assert "Active textbook block:" in user_msg
        return json.dumps(
            {
                "narration": "That measurement confirmed the wave theory prediction over the particle model.",
                "key_concept": "Water speed test favored wave theory.",
                "glossary": [],
            }
        )

    fake = _FakeGroq(_handler)
    res = await narrate_page_async(
        blocks=[b1, b2],
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )

    assert len(calls) == 2
    assert res["p1"].fallback is False
    assert res["p2"].fallback is False
    assert "Foucault" in res["p1"].narration
    assert "wave theory" in res["p2"].narration

    # Next call hits the newly written whole-page cache (0 more LLM calls).
    res_cached = await narrate_page_async(
        blocks=[b1, b2],
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
        fallback_model="openai/gpt-oss-20b",
    )
    assert len(calls) == 2
    assert res_cached["p1"].cached is True
    assert res_cached["p2"].cached is True


@pytest.mark.asyncio
async def test_narrate_block_includes_node_continuity_context(tmp_path: Path) -> None:
    captured: list[dict] = []

    def _handler(kwargs: dict) -> str:
        captured.append(kwargs)
        return json.dumps(
            {
                "narration": "Right outside Wavefront 1 sits Wavefront 2, the middle spherical shell moving outward.",
                "key_concept": "Wavefront 2 is the middle expanding shell.",
                "glossary": [],
            }
        )

    fake = _FakeGroq(_handler)
    diag = {
        "block_id": "d_wave",
        "block_type": "diagram",
        "diagram": {
            "diagram_type": "concept",
            "title": "FIGURE 10.1 (a)",
            "summary_en": "Diverging spherical wave with three concentric wavefronts.",
            "nodes": [
                {"id": "n1", "label": "Point Source", "role": "origin", "description": "Center"},
                {"id": "n2", "label": "Wavefront 1", "role": "wavefront", "description": "Innermost"},
                {"id": "n3", "label": "Wavefront 2", "role": "wavefront", "description": "Middle"},
            ],
        },
    }

    r1 = await narrate_block_async(
        block=diag,
        node_label="n3 · Wavefront 2",
        node_detail="The middle spherical wavefront.",
        previous_nodes=["n2 · Wavefront 1: The innermost shell closest to the source."],
        node_position="3 of 4",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
    )
    assert r1.fallback is False
    assert len(captured) == 1
    sys_msg = captured[0]["messages"][0]["content"]
    user_msg = captured[0]["messages"][1]["content"]
    assert "Here you see" in sys_msg
    assert "Step position in diagram: 3 of 4" in user_msg
    assert "Previously explained nodes" in user_msg
    assert "Wavefront 1" in user_msg


@pytest.mark.asyncio
async def test_narrate_page_returns_and_caches_tour_steps_with_fallback(tmp_path: Path) -> None:
    d_llm = {
        "block_id": "d_llm",
        "block_type": "diagram",
        "diagram": {
            "diagram_type": "concept",
            "title": "Figure 10.1",
            "summary_en": "Point source emitting three spherical wavefronts.",
            "nodes": [
                {"id": "n1", "label": "Point Source", "role": "origin", "description": "Center of wave."},
                {"id": "n2", "label": "Wavefront 1", "role": "wavefront", "description": "Inner shell."},
            ],
        },
    }
    d_fb = {
        "block_id": "d_fb",
        "block_type": "diagram",
        "diagram": {
            "diagram_type": "circuit",
            "title": "Figure 10.2",
            "summary_en": "Simple circuit with cell and resistor.",
            "components": [
                {"id": "c1", "type": "cell", "label": "Cell", "value": "1.5V"},
                {"id": "c2", "type": "resistor", "label": "Resistor R", "value": "10 ohm"},
            ],
        },
    }

    calls: list[dict] = []

    def _handler(kwargs: dict) -> str:
        calls.append(kwargs)
        return json.dumps(
            {
                "blocks": {
                    "d_llm": {
                        "narration": "A central source emits three expanding spherical wavefronts.",
                        "key_concept": "Wavefronts expand radially from a point source.",
                        "glossary": [],
                        "tour_steps": [
                            {"title": "Point source", "narration": "Start at the glowing center point where the wave begins."},
                            {"title": "First shell", "narration": "Just outside it sits Wavefront 1, the innermost sphere."},
                        ],
                    },
                    "d_fb": {
                        "narration": "A 1.5 volt cell drives current through resistor R.",
                        "key_concept": "Voltage drives current through resistance.",
                        "glossary": [],
                        # Intentionally omit tour_steps to test deterministic fallback.
                    },
                }
            }
        )

    fake = _FakeGroq(_handler)
    res1 = await narrate_page_async(
        blocks=[d_llm, d_fb],
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
    )
    assert len(calls) == 1
    assert len(res1["d_llm"].tour_steps) == 2
    assert res1["d_llm"].tour_steps[0]["title"] == "Point source"
    assert len(res1["d_fb"].tour_steps) >= 3
    assert res1["d_fb"].tour_steps[0]["title"] == "Mental frame"
    assert "Cell" in res1["d_fb"].tour_steps[1]["title"]

    # Cache hit preserves tour_steps without extra LLM call.
    res2 = await narrate_page_async(
        blocks=[d_llm, d_fb],
        lang="en",
        style="teach",
        cache_dir=tmp_path,
        groq_client=fake,
        primary_model="openai/gpt-oss-120b",
    )
    assert len(calls) == 1
    assert res2["d_llm"].cached is True
    assert res2["d_llm"].tour_steps == res1["d_llm"].tour_steps
    assert res2["d_fb"].tour_steps == res1["d_fb"].tour_steps


def test_regional_indian_languages_in_narrator_and_companion() -> None:
    from api.app.tutor import companion, narrator

    for code in ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn"):
        assert narrator._normalize_lang(code) == code
        assert narrator._normalize_lang(f"{code}-IN") == code
        assert code in narrator.LANGUAGE_PROMPTS
        assert companion._normalize_lang(code) == code
        assert companion._normalize_lang(f"{code}-IN") == code
        assert code in companion.LANGUAGE_PROMPTS
    assert narrator._normalize_lang("zz") == "en"
    assert companion._normalize_lang("zz") == "en"
