"""Interactive study companion: grounded Q&A (Ask the Page) and Quick Check quizzes."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, Field

from api.app.config import get_settings

logger = logging.getLogger(__name__)

_DEFAULT_TIMEOUT_S = 16.0


class _AskPayload(BaseModel):
    answer: str = Field(..., min_length=1)
    follow_up_hint: str = Field(default="")


class QuizQuestion(BaseModel):
    """One grounded multiple-choice comprehension check question."""

    question: str = Field(..., min_length=1)
    options: list[str] = Field(..., min_length=2, max_length=4)
    correct_index: int = Field(..., ge=0, le=3)
    explanation: str = Field(..., min_length=1)


class _QuizPayload(BaseModel):
    questions: list[QuizQuestion] = Field(..., min_length=1, max_length=4)


@dataclass(slots=True)
class AskResult:
    answer: str
    follow_up_hint: str = ""
    model: str = ""
    lang: str = "en"
    fallback: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "answer": self.answer,
            "follow_up_hint": self.follow_up_hint,
            "model": self.model,
            "lang": self.lang,
            "fallback": self.fallback,
        }


@dataclass(slots=True)
class QuizResult:
    questions: list[dict[str, Any]] = field(default_factory=list)
    model: str = ""
    lang: str = "en"
    fallback: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "questions": self.questions,
            "model": self.model,
            "lang": self.lang,
            "fallback": self.fallback,
        }


_SUPPORTED_LANGS = ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn")

LANGUAGE_PROMPTS: dict[str, str] = {
    "en": "Respond in clear, simple English.",
    "hi": "Respond in clear, simple Hindi (Devanagari script).",
    "ta": "Respond in clear, simple Tamil (தமிழ் script). Keep equations/symbols intact.",
    "te": "Respond in clear, simple Telugu (తెలుగు script). Keep equations/symbols intact.",
    "ml": "Respond in clear, simple Malayalam (മലയാളം script). Keep equations/symbols intact.",
    "bn": "Respond in clear, simple Bengali (বাংলা script). Keep equations/symbols intact.",
    "mr": "Respond in clear, simple Marathi (मराठी Devanagari script). Keep equations/symbols intact.",
    "kn": "Respond in clear, simple Kannada (ಕನ್ನಡ script). Keep equations/symbols intact.",
}


def _normalize_lang(lang: str) -> str:
    raw = str(lang or "en").strip().lower()
    prefix = raw.split("-")[0].split("_")[0]
    return prefix if prefix in _SUPPORTED_LANGS else "en"


def _clean_spoken(text: str) -> str:
    cleaned = text.strip()
    if "<think>" in cleaned and "</think>" in cleaned:
        cleaned = cleaned[cleaned.rfind("</think>") + len("</think>") :].strip()
    cleaned = re.sub(r"\*{1,3}([^*]+)\*{1,3}", r"\1", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"^#{1,6}\s+", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"^\s*[-•*]\s+", "", cleaned, flags=re.MULTILINE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _extract_json(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if "<think>" in text and "</think>" in text:
        text = text[text.rfind("</think>") + len("</think>") :].strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        s = text.find("{")
        e = text.rfind("}")
        if s < 0 or e <= s:
            raise
        parsed = json.loads(text[s : e + 1])
    if not isinstance(parsed, dict):
        raise ValueError("Expected JSON object.")
    return parsed


async def ask_page_async(
    *,
    question: str,
    page_context: str,
    active_block_text: str = "",
    lang: str = "en",
    groq_client: Any | None = None,
    api_key: str | None = None,
    primary_model: str | None = None,
    fallback_model: str | None = None,
    timeout_s: float = _DEFAULT_TIMEOUT_S,
) -> AskResult:
    """Answer a student's voice/text question grounded in the active textbook page."""
    clean_q = question.strip()
    if not clean_q:
        raise ValueError("Question must not be empty.")
    norm_lang = _normalize_lang(lang)
    cfg = get_settings()
    model_primary = primary_model or cfg.GROQ_TUTOR_MODEL
    model_fallback = fallback_model or cfg.GROQ_TUTOR_FALLBACK_MODEL
    resolved_key = (api_key if api_key is not None else cfg.GROQ_API_KEY).strip()
    explicit_key_arg = "" if (api_key is not None and not resolved_key) else (resolved_key or None)

    from api.app.groq_pool import (
        available_keys,
        create_async_groq_client,
        get_configured_keys,
        get_groq_proxy_config,
        is_pool_rotation_error,
        mark_key_error,
    )

    configured_keys = get_configured_keys(explicit_key=explicit_key_arg) if groq_client is None else []
    proxy_available = (
        groq_client is None
        and not configured_keys
        and explicit_key_arg != ""
        and get_groq_proxy_config() is not None
    )
    if groq_client is None and not configured_keys and not proxy_available:
        msg = (
            "अभी उत्तर तैयार करने के लिए Groq API कुंजी उपलब्ध नहीं है।"
            if norm_lang == "hi"
            else "I cannot answer right now because no Groq API key is configured."
        )
        return AskResult(answer=msg, model="fallback", lang=norm_lang, fallback=True)

    lang_rule = (
        "Answer in lively, warm, conversational Hindi (Devanagari script) using '।' for full stops."
        if norm_lang == "hi"
        else "Answer in lively, warm, plain spoken English with short punchy sentences."
    )
    system_prompt = (
        "You are STEMSense, an encouraging voice tutor sitting beside a blind or low-vision student.\n"
        "Strict rules:\n"
        "1. Answer the student's question directly in 2 to 4 short spoken sentences (40 to 85 words). "
        "Start with the core answer immediately — NO 'Great question!' or filler.\n"
        "2. Ground your answer in the textbook page context provided. If the question asks beyond the page, "
        "give the accurate core idea briefly and note how it connects back to the page.\n"
        "3. Numbered headings like 10.2 are SECTION numbers, never page numbers — refer to them as 'Section 10.2', "
        "and only mention a page number if one is explicitly stated in the context.\n"
        "4. Return ONLY valid JSON with keys:\n"
        '   - "answer": plain spoken text (NO markdown, NO LaTeX backslashes, NO bullet symbols).\n'
        '   - "follow_up_hint": one short optional question (<= 14 words) inviting deeper curiosity.\n'
        f"5. {lang_rule}"
    )

    user_parts = []
    if page_context.strip():
        user_parts.append(f"Textbook page context:\n{page_context.strip()[:4000]}")
    if active_block_text.strip():
        user_parts.append(f"Current section the student is listening to:\n{active_block_text.strip()[:1200]}")
    user_parts.append(f"Student's question: {clean_q}")

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": "\n\n".join(user_parts)},
    ]

    models = [model_primary] + ([model_fallback] if model_fallback and model_fallback != model_primary else [])

    last_exc: Exception | None = None
    for model_name in models:
        if groq_client is not None:
            clients_to_try: list[tuple[str | None, Any, bool]] = [(None, groq_client, False)]
        elif configured_keys:
            pool_keys = available_keys(model_name, explicit_key=resolved_key or None) or configured_keys
            clients_to_try = [
                (k, c, True)
                for k in pool_keys
                if (c := create_async_groq_client(api_key=k, timeout=timeout_s)) is not None
            ]
        else:
            proxy_client = create_async_groq_client(api_key=explicit_key_arg, timeout=timeout_s)
            clients_to_try = [(None, proxy_client, True)] if proxy_client is not None else []

        for cur_key, client, owns_client in clients_to_try:
            try:
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "response_format": {"type": "json_object"},
                    "temperature": 0.4,
                    "max_tokens": 1600,
                }
                if "gpt-oss" in model_name:
                    kwargs["reasoning_effort"] = "low"
                resp = await asyncio.wait_for(
                    client.chat.completions.create(**kwargs),
                    timeout=timeout_s,
                )
                parsed = _AskPayload.model_validate(_extract_json(resp.choices[0].message.content or ""))
                ans = _clean_spoken(parsed.answer)
                if not ans:
                    raise ValueError("Empty answer.")
                return AskResult(
                    answer=ans,
                    follow_up_hint=_clean_spoken(parsed.follow_up_hint),
                    model=model_name,
                    lang=norm_lang,
                    fallback=False,
                )
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if cur_key and is_pool_rotation_error(exc):
                    mark_key_error(cur_key, model_name, exc)
                    continue
                logger.warning("Ask tutor model %s failed (%s); trying fallback.", model_name, exc)
                break
            finally:
                if owns_client and hasattr(client, "close"):
                    try:
                        await client.close()
                    except Exception:  # noqa: BLE001
                        pass

    logger.warning("All ask tutor models failed (%s).", last_exc)
    msg = (
        "क्षमा करें, अभी उत्तर नहीं मिल पाया। कृपया दोबारा प्रयास करें।"
        if norm_lang == "hi"
        else "Sorry, I could not generate an answer just now. Please try again."
    )
    return AskResult(answer=msg, model="fallback", lang=norm_lang, fallback=True)


async def generate_quiz_async(
    *,
    page_context: str,
    lang: str = "en",
    count: int = 2,
    groq_client: Any | None = None,
    api_key: str | None = None,
    primary_model: str | None = None,
    fallback_model: str | None = None,
    timeout_s: float = _DEFAULT_TIMEOUT_S,
) -> QuizResult:
    """Generate 1-3 short grounded spoken multiple-choice questions for the active page."""
    clean_ctx = page_context.strip()
    if not clean_ctx:
        raise ValueError("Page context must not be empty.")
    target_count = max(1, min(3, count))
    norm_lang = _normalize_lang(lang)
    cfg = get_settings()
    model_primary = primary_model or cfg.GROQ_TUTOR_MODEL
    model_fallback = fallback_model or cfg.GROQ_TUTOR_FALLBACK_MODEL
    resolved_key = (api_key if api_key is not None else cfg.GROQ_API_KEY).strip()
    explicit_key_arg = "" if (api_key is not None and not resolved_key) else (resolved_key or None)

    from api.app.groq_pool import (
        available_keys,
        create_async_groq_client,
        get_configured_keys,
        get_groq_proxy_config,
        is_pool_rotation_error,
        mark_key_error,
    )

    configured_keys = get_configured_keys(explicit_key=explicit_key_arg) if groq_client is None else []
    proxy_available = (
        groq_client is None
        and not configured_keys
        and explicit_key_arg != ""
        and get_groq_proxy_config() is not None
    )
    if groq_client is None and not configured_keys and not proxy_available:
        return QuizResult(questions=[], model="fallback", lang=norm_lang, fallback=True)

    lang_rule = (
        "Write ALL questions, options, and explanations in natural, clear Hindi (Devanagari script)."
        if norm_lang == "hi"
        else "Write ALL questions, options, and explanations in crisp, friendly plain English."
    )
    system_prompt = (
        "You are STEMSense Quiz Master creating a quick ear-friendly understanding check for a blind student.\n"
        f"Generate exactly {target_count} multiple-choice questions grounded ONLY in the provided page.\n"
        "Strict rules:\n"
        "1. Test real understanding (why/how/cause-effect), NOT rote page numbers or trivia.\n"
        "2. Each question has EXACTLY 4 short spoken options (<= 10 words each, NO A/B/C/D prefix).\n"
        "3. `correct_index` is an integer 0, 1, 2, or 3.\n"
        "4. `explanation` is 1 to 2 encouraging spoken sentences explaining why the answer is right.\n"
        "5. Plain text ONLY — NO markdown, NO LaTeX backslashes.\n"
        f"6. {lang_rule}\n"
        '7. Return ONLY valid JSON: {"questions": [{"question": "...", "options": ["...","...","...","..."], "correct_index": 0, "explanation": "..."}]}'
    )
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": f"Active textbook page:\n{clean_ctx[:4000]}"},
    ]

    models = [model_primary] + ([model_fallback] if model_fallback and model_fallback != model_primary else [])

    last_exc: Exception | None = None
    for model_name in models:
        if groq_client is not None:
            clients_to_try: list[tuple[str | None, Any, bool]] = [(None, groq_client, False)]
        elif configured_keys:
            pool_keys = available_keys(model_name, explicit_key=resolved_key or None) or configured_keys
            clients_to_try = [
                (k, c, True)
                for k in pool_keys
                if (c := create_async_groq_client(api_key=k, timeout=timeout_s)) is not None
            ]
        else:
            proxy_client = create_async_groq_client(api_key=explicit_key_arg, timeout=timeout_s)
            clients_to_try = [(None, proxy_client, True)] if proxy_client is not None else []

        for cur_key, client, owns_client in clients_to_try:
            try:
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "response_format": {"type": "json_object"},
                    "temperature": 0.45,
                    "max_tokens": 2000,
                }
                if "gpt-oss" in model_name:
                    kwargs["reasoning_effort"] = "low"
                resp = await asyncio.wait_for(
                    client.chat.completions.create(**kwargs),
                    timeout=timeout_s,
                )
                parsed = _QuizPayload.model_validate(_extract_json(resp.choices[0].message.content or ""))
                cleaned_qs: list[dict[str, Any]] = []
                for q in parsed.questions[:target_count]:
                    opts = [_clean_spoken(o) for o in q.options if o.strip()]
                    if len(opts) < 2:
                        continue
                    idx = min(max(0, q.correct_index), len(opts) - 1)
                    cleaned_qs.append(
                        {
                            "question": _clean_spoken(q.question),
                            "options": opts,
                            "correct_index": idx,
                            "explanation": _clean_spoken(q.explanation),
                        }
                    )
                if not cleaned_qs:
                    raise ValueError("No valid quiz questions generated.")
                return QuizResult(
                    questions=cleaned_qs,
                    model=model_name,
                    lang=norm_lang,
                    fallback=False,
                )
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if cur_key and is_pool_rotation_error(exc):
                    mark_key_error(cur_key, model_name, exc)
                    continue
                logger.warning("Quiz tutor model %s failed (%s); trying fallback.", model_name, exc)
                break
            finally:
                if owns_client and hasattr(client, "close"):
                    try:
                        await client.close()
                    except Exception:  # noqa: BLE001
                        pass

    logger.warning("All quiz tutor models failed (%s).", last_exc)
    return QuizResult(questions=[], model="fallback", lang=norm_lang, fallback=True)


def _deterministic_study_notes(
    *,
    section_title: str,
    textbook_context: str,
    transcript_text: str,
    lang: str,
) -> dict[str, Any]:
    """Build clean offline Markdown study notes when no LLM API key is available."""
    title = section_title.strip() or ("अध्ययन नोट्स" if lang == "hi" else "Study Notes")
    combined = " ".join(part.strip() for part in (transcript_text, textbook_context) if part and part.strip())
    sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?।])\s+|\n+", combined)
        if s.strip() and len(s.strip()) > 3
    ]
    key_points = sentences[:5]
    if not key_points:
        fallback_line = (
            "इस अनुभाग के लिए स्थानीय ऑफ़लाइन सारांश सहेजा गया है।"
            if lang == "hi"
            else "Saved offline study note for this section."
        )
        key_points = [fallback_line]
    summary_body = " ".join(key_points[:2])
    bullets = "\n".join(f"- {pt}" for pt in key_points)
    summary_md = f"## {title}\n\n{summary_body}\n\n### {'मुख्य बिंदु' if lang == 'hi' else 'Key Points'}\n{bullets}"
    return {
        "summary_md": summary_md,
        "key_points": key_points,
        "model": "offline-fallback",
        "fallback": True,
    }


async def generate_study_notes_async(
    *,
    section_title: str = "",
    textbook_context: str = "",
    transcript_text: str = "",
    lang: str = "en",
    groq_client: Any | None = None,
    api_key: str | None = None,
    primary_model: str | None = None,
    fallback_model: str | None = None,
    timeout_s: float = _DEFAULT_TIMEOUT_S,
) -> dict[str, Any]:
    """Generate grounded Markdown study notes and key points with safe offline fallback."""
    norm_lang = _normalize_lang(lang)
    cfg = get_settings()
    model_primary = primary_model or cfg.GROQ_TUTOR_MODEL
    model_fallback = fallback_model or cfg.GROQ_TUTOR_FALLBACK_MODEL
    resolved_key = (api_key if api_key is not None else cfg.GROQ_API_KEY).strip()
    explicit_key_arg = "" if (api_key is not None and not resolved_key) else (resolved_key or None)

    from api.app.groq_pool import (
        available_keys,
        create_async_groq_client,
        get_configured_keys,
        get_groq_proxy_config,
        is_pool_rotation_error,
        mark_key_error,
    )

    configured_keys = get_configured_keys(explicit_key=explicit_key_arg) if groq_client is None else []
    proxy_available = (
        groq_client is None
        and not configured_keys
        and explicit_key_arg != ""
        and get_groq_proxy_config() is not None
    )
    if groq_client is None and not configured_keys and not proxy_available:
        return _deterministic_study_notes(
            section_title=section_title,
            textbook_context=textbook_context,
            transcript_text=transcript_text,
            lang=norm_lang,
        )

    lang_rule = LANGUAGE_PROMPTS.get(norm_lang, LANGUAGE_PROMPTS["en"])
    system_prompt = (
        "You are STEMSense Study Guide Builder creating crisp, screen-reader-friendly notes.\n"
        "Use ONLY the provided textbook context and teacher transcript. Do not hallucinate.\n"
        f"{lang_rule}\n"
        'Return ONLY valid JSON: {"summary_md": "## Heading\\n\\nConcise summary...", "key_points": ["...", "..."]}'
    )
    user_content = (
        f"Section: {section_title.strip() or 'Untitled Section'}\n\n"
        f"Teacher Transcript:\n{transcript_text.strip()[:3000]}\n\n"
        f"Textbook Context:\n{textbook_context.strip()[:3000]}"
    )
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]

    models = [model_primary] + ([model_fallback] if model_fallback and model_fallback != model_primary else [])
    for model_name in models:
        if groq_client is not None:
            clients_to_try: list[tuple[str | None, Any, bool]] = [(None, groq_client, False)]
        elif configured_keys:
            pool_keys = available_keys(model_name, explicit_key=resolved_key or None) or configured_keys
            clients_to_try = [
                (k, c, True)
                for k in pool_keys
                if (c := create_async_groq_client(api_key=k, timeout=timeout_s)) is not None
            ]
        else:
            proxy_client = create_async_groq_client(api_key=explicit_key_arg, timeout=timeout_s)
            clients_to_try = [(None, proxy_client, True)] if proxy_client is not None else []

        for cur_key, client, owns_client in clients_to_try:
            try:
                kwargs: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "response_format": {"type": "json_object"},
                    "temperature": 0.3,
                    "max_tokens": 1200,
                }
                if "gpt-oss" in model_name:
                    kwargs["reasoning_effort"] = "low"
                resp = await asyncio.wait_for(
                    client.chat.completions.create(**kwargs),
                    timeout=timeout_s,
                )
                parsed = _extract_json(resp.choices[0].message.content or "")
                summary_md = str(parsed.get("summary_md") or "").strip()
                raw_points = parsed.get("key_points")
                key_points = (
                    [str(p).strip() for p in raw_points if str(p).strip()]
                    if isinstance(raw_points, list)
                    else []
                )
                if not summary_md:
                    raise ValueError("Empty summary_md")
                return {
                    "summary_md": summary_md,
                    "key_points": key_points,
                    "model": model_name,
                    "fallback": False,
                }
            except Exception as exc:  # noqa: BLE001
                if cur_key and is_pool_rotation_error(exc):
                    mark_key_error(cur_key, model_name, exc)
                    continue
                logger.warning("Study notes model %s failed (%s); falling back.", model_name, exc)
                break
            finally:
                if owns_client and hasattr(client, "close"):
                    try:
                        await client.close()
                    except Exception:  # noqa: BLE001
                        pass

    return _deterministic_study_notes(
        section_title=section_title,
        textbook_context=textbook_context,
        transcript_text=transcript_text,
        lang=norm_lang,
    )
