"""Async Groq multimodal client with base64 size guard, retries, and JSON repair."""

from __future__ import annotations

import asyncio
import base64
import copy
import io
import json
import logging
import random
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypeVar

from pydantic import BaseModel, ValidationError

if TYPE_CHECKING:
    from PIL import Image

logger = logging.getLogger(__name__)

PRIMARY_VISION_MODEL = "qwen/qwen3.8-27b"
PRIMARY_REPAIR_MODEL = "openai/gpt-oss-120b"
FALLBACK_REPAIR_MODEL = "llama-3.3-70b-versatile"

MAX_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MiB raw -> ~20 MiB base64 ceiling
MAX_VISION_IMAGES = 3
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

TModel = TypeVar("TModel", bound=BaseModel)


def _encode_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True, compress_level=9)
    return buf.getvalue()


def encode_image_data_url(
    image_source: str | Path | bytes,
    max_bytes: int = MAX_IMAGE_BYTES,
) -> str:
    """Encode an image as `data:image/png;base64,...`, downscaling only if > max_bytes."""
    if isinstance(image_source, (bytes, bytearray)):
        raw_bytes = bytes(image_source)
    else:
        raw_bytes = Path(image_source).read_bytes()

    if not raw_bytes:
        raise ValueError("Cannot encode empty image payload.")

    if len(raw_bytes) <= max_bytes and raw_bytes.startswith(_PNG_SIGNATURE):
        encoded = base64.b64encode(raw_bytes).decode("ascii")
        return f"data:image/png;base64,{encoded}"

    from PIL import Image

    with Image.open(io.BytesIO(raw_bytes)) as opened:
        img = opened.copy()

    if img.mode not in {"RGB", "RGBA", "L", "LA"}:
        img = img.convert("RGB")

    png_bytes = _encode_png_bytes(img)
    if len(png_bytes) <= max_bytes:
        encoded = base64.b64encode(png_bytes).decode("ascii")
        return f"data:image/png;base64,{encoded}"

    # Only downscale when lossless compression alone cannot fit within max_bytes.
    current = img
    for _ in range(16):
        next_w = max(64, int(current.width * 0.85))
        next_h = max(64, int(current.height * 0.85))
        if next_w == current.width and next_h == current.height:
            break
        current = current.resize((next_w, next_h), Image.Resampling.LANCZOS)
        png_bytes = _encode_png_bytes(current)
        if len(png_bytes) <= max_bytes:
            encoded = base64.b64encode(png_bytes).decode("ascii")
            return f"data:image/png;base64,{encoded}"

    raise ValueError(
        f"Image remains {len(png_bytes)} bytes (> {max_bytes} byte guard) after downscaling."
    )


def _prepare_strict_json_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Return a copy of a Pydantic JSON schema hardened for strict json_schema mode."""
    prepared = copy.deepcopy(schema)

    def _walk(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("type") == "object" or "properties" in node:
                node.setdefault("additionalProperties", False)
                props = node.get("properties")
                if isinstance(props, dict):
                    node["required"] = list(props.keys())
            for value in node.values():
                _walk(value)
        elif isinstance(node, list):
            for item in node:
                _walk(item)

    _walk(prepared)
    return prepared


def _extract_status_code(exc: Exception) -> int | None:
    status = getattr(exc, "status_code", None)
    if isinstance(status, int):
        return status
    resp = getattr(exc, "response", None)
    resp_status = getattr(resp, "status_code", None)
    if isinstance(resp_status, int):
        return resp_status
    return None


def _is_rate_limit_error(exc: Exception) -> bool:
    from groq import RateLimitError

    if isinstance(exc, RateLimitError):
        return True
    return _extract_status_code(exc) == 429


def _is_retryable_error(exc: Exception) -> bool:
    from groq import (
        APIConnectionError,
        APITimeoutError,
        InternalServerError,
        RateLimitError,
    )

    if isinstance(
        exc,
        (
            RateLimitError,
            InternalServerError,
            APIConnectionError,
            APITimeoutError,
            TimeoutError,
            ConnectionError,
        ),
    ):
        return True
    status = _extract_status_code(exc)
    if status is not None and (status == 429 or 500 <= status < 600):
        return True
    return False


def _strip_json_wrappers(raw_text: str) -> str:
    text = raw_text.strip()
    if "<think>" in text and "</think>" in text:
        end_idx = text.rfind("</think>")
        text = text[end_idx + len("</think>") :].strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    return text


def _is_valid_for_model(raw_text: str, target_model: type[TModel]) -> bool:
    try:
        cleaned = _strip_json_wrappers(raw_text)
        data = json.loads(cleaned)
        target_model.model_validate(data)
        return True
    except (json.JSONDecodeError, ValidationError, TypeError, ValueError):
        return False


class GroqClient:
    """Async Groq multimodal and JSON repair client."""

    def __init__(
        self,
        api_key: str = "",
        vision_model: str = PRIMARY_VISION_MODEL,
        repair_model: str = PRIMARY_REPAIR_MODEL,
        fallback_repair_model: str = FALLBACK_REPAIR_MODEL,
        max_retries: int = 3,
        max_rate_limit_retries: int = 1,
        base_delay: float = 0.5,
        max_image_bytes: int = MAX_IMAGE_BYTES,
        async_client: Any | None = None,
    ) -> None:
        self.api_key = api_key
        self.vision_model = vision_model
        self.repair_model = repair_model
        self.fallback_repair_model = fallback_repair_model
        self.max_retries = max_retries
        self.max_rate_limit_retries = max_rate_limit_retries
        self.base_delay = base_delay
        self.max_image_bytes = max_image_bytes
        self._client = async_client

    @property
    def client(self) -> Any:
        """Lazily initialize AsyncGroq when no injected client is provided."""
        if self._client is None:
            import groq as _groq_pkg

            from api.app.groq_pool import create_async_groq_client

            self._client = create_async_groq_client(
                api_key=self.api_key or None,
                timeout=30.0,
            ) or _groq_pkg.AsyncGroq(
                api_key=self.api_key or None,
                max_retries=0,
                timeout=30.0,
            )
        return self._client

    def _retry_delay_seconds(self, exc: Exception, attempt: int) -> float:
        is_rate_limit = _is_rate_limit_error(exc)
        header_cap = 6.0 if is_rate_limit else 12.0
        backoff_cap = 6.0 if is_rate_limit else 10.0
        resp = getattr(exc, "response", None)
        headers = getattr(resp, "headers", None)
        if headers:
            retry_after = headers.get("retry-after") or headers.get("Retry-After")
            if retry_after:
                try:
                    return min(header_cap, max(0.5, float(retry_after)))
                except (TypeError, ValueError):
                    pass
        return min(backoff_cap, self.base_delay * (2**attempt))

    async def _call_with_retry(self, fn: Callable[[], Awaitable[Any]]) -> Any:
        last_exc: Exception | None = None
        rate_limit_retries = 0
        for attempt in range(self.max_retries + 1):
            try:
                return await fn()
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if not _is_retryable_error(exc) or attempt >= self.max_retries:
                    raise
                if _is_rate_limit_error(exc):
                    if rate_limit_retries >= self.max_rate_limit_retries:
                        raise
                    rate_limit_retries += 1
                delay = self._retry_delay_seconds(exc, attempt)
                logger.warning(
                    "Groq API retryable error (%s); retrying in %.2fs (attempt %d/%d)",
                    type(exc).__name__,
                    delay,
                    attempt + 1,
                    self.max_retries,
                )
                await asyncio.sleep(delay)
        assert last_exc is not None
        raise last_exc

    def _attach_images_to_messages(
        self,
        messages: list[dict[str, Any]],
        image_paths: list[str | Path],
    ) -> list[dict[str, Any]]:
        if len(image_paths) > MAX_VISION_IMAGES:
            raise ValueError(
                f"Vision model '{self.vision_model}' supports at most {MAX_VISION_IMAGES} "
                f"images per request (got {len(image_paths)})."
            )

        encoded_parts = [
            {
                "type": "image_url",
                "image_url": {
                    "url": encode_image_data_url(path, max_bytes=self.max_image_bytes)
                },
            }
            for path in image_paths
        ]

        built = copy.deepcopy(messages)
        if not encoded_parts:
            return built

        for msg in reversed(built):
            if msg.get("role") == "user":
                content = msg.get("content", "")
                if isinstance(content, str):
                    msg["content"] = [{"type": "text", "text": content}, *encoded_parts]
                elif isinstance(content, list):
                    msg["content"] = [*content, *encoded_parts]
                else:
                    msg["content"] = [{"type": "text", "text": str(content)}, *encoded_parts]
                return built

        built.append({"role": "user", "content": encoded_parts})
        return built

    async def chat_vision_json(
        self,
        messages: list[dict[str, Any]],
        image_paths: list[str | Path] | None = None,
        temperature: float = 0.0,
        max_tokens: int = 900,
    ) -> str:
        """Send a multimodal JSON extraction request, rotating across GROQ_API_KEYS on 429."""
        prepared_messages = self._attach_images_to_messages(
            messages=messages,
            image_paths=image_paths or [],
        )

        # Preserve injected mock/fake clients verbatim (unit tests).
        if self._client is not None:
            async def _request() -> Any:
                return await self.client.chat.completions.create(
                    model=self.vision_model,
                    messages=prepared_messages,
                    response_format={"type": "json_object"},
                    temperature=temperature,
                    max_completion_tokens=max_tokens,
                    reasoning_effort="none",
                )

            response = await self._call_with_retry(_request)
            return response.choices[0].message.content or ""

        from api.app.groq_pool import (
            available_keys,
            create_async_groq_client,
            get_configured_keys,
            is_pool_rotation_error,
            mark_key_error,
            parse_cooldown_seconds,
        )

        # Try all healthy keys in rotation; if every key hits a short transient 429,
        # wait for the shortest Retry-After (with jitter, capped) once before giving up.
        max_pool_rounds = 2
        last_exc: Exception | None = None
        for pool_round in range(max_pool_rounds):
            keys = available_keys(self.vision_model, explicit_key=self.api_key or None)
            if not keys:
                if pool_round == 0 and not get_configured_keys(explicit_key=self.api_key or None):
                    proxy_client = create_async_groq_client(
                        api_key=self.api_key or None,
                        timeout=30.0,
                    )
                    if proxy_client is not None:
                        try:
                            response = await proxy_client.chat.completions.create(
                                model=self.vision_model,
                                messages=prepared_messages,
                                response_format={"type": "json_object"},
                                temperature=temperature,
                                max_completion_tokens=max_tokens,
                                reasoning_effort="none",
                            )
                            return response.choices[0].message.content or ""
                        finally:
                            try:
                                await proxy_client.close()
                            except Exception:  # noqa: BLE001
                                pass
                if pool_round + 1 < max_pool_rounds and last_exc is not None:
                    wait_s = min(30.0, max(1.0, parse_cooldown_seconds(last_exc)))
                    await asyncio.sleep(wait_s + random.uniform(0.15, 0.6))
                    continue
                raise RuntimeError(
                    f"All configured Groq API keys are cooling down or missing for model '{self.vision_model}'."
                )

            min_retry_after: float | None = None
            for key in keys:
                temp_client = create_async_groq_client(api_key=key, timeout=30.0)
                if temp_client is None:
                    continue
                try:
                    response = await temp_client.chat.completions.create(
                        model=self.vision_model,
                        messages=prepared_messages,
                        response_format={"type": "json_object"},
                        temperature=temperature,
                        max_completion_tokens=max_tokens,
                        reasoning_effort="none",
                    )
                    return response.choices[0].message.content or ""
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    if is_pool_rotation_error(exc):
                        cd = mark_key_error(key, self.vision_model, exc)
                        if cd > 0:
                            min_retry_after = cd if min_retry_after is None else min(min_retry_after, cd)
                        continue
                    raise
                finally:
                    try:
                        await temp_client.close()
                    except Exception:  # noqa: BLE001
                        pass

            # Only sleep and retry if the shortest cooldown is reasonably short
            if pool_round + 1 < max_pool_rounds and min_retry_after is not None and min_retry_after <= 20.0:
                delay = min_retry_after + random.uniform(0.25, 0.75)
                logger.warning(
                    "All Groq Vision keys hit 429; waiting %.2fs (Retry-After) before retry round %d/%d.",
                    delay,
                    pool_round + 2,
                    max_pool_rounds,
                )
                await asyncio.sleep(delay)
                continue
            break

        assert last_exc is not None
        raise last_exc

    async def repair_json(
        self,
        raw_output: str,
        target_model: type[TModel],
        error_message: str = "",
        temperature: float = 0.0,
        max_tokens: int = 4096,
    ) -> str:
        """Repair malformed Pass-1 JSON using gpt-oss-120b strict schema, with fallback."""
        raw_schema = target_model.model_json_schema()
        strict_schema = _prepare_strict_json_schema(raw_schema)
        repair_messages = [
            {
                "role": "system",
                "content": (
                    "You repair malformed JSON extracted from STEM textbook pages. "
                    "Return ONLY valid JSON conforming strictly to the provided JSON Schema. "
                    "Preserve all extracted scientific values, LaTeX, labels, and English/Hindi text."
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Target schema ({target_model.__name__}):\n"
                    f"{json.dumps(raw_schema, ensure_ascii=False)}\n\n"
                    f"Validation error:\n{error_message or 'Invalid JSON or schema mismatch'}\n\n"
                    f"Malformed output to repair:\n{raw_output}"
                ),
            },
        ]

        attempts: list[tuple[str, dict[str, Any]]] = [
            (
                self.repair_model,
                {
                    "type": "json_schema",
                    "json_schema": {
                        "name": target_model.__name__,
                        "strict": True,
                        "schema": strict_schema,
                    },
                },
            ),
            (self.repair_model, {"type": "json_object"}),
            (self.fallback_repair_model, {"type": "json_object"}),
        ]

        last_output = ""
        last_error: Exception | None = None

        from groq import APIStatusError

        from api.app.groq_pool import (
            available_keys,
            create_async_groq_client,
            get_configured_keys,
            is_pool_rotation_error,
            mark_key_error,
        )

        for model_name, response_format in attempts:
            if self._client is not None:
                try:
                    async def _request(
                        _model: str = model_name,
                        _fmt: dict[str, Any] = response_format,
                    ) -> Any:
                        return await self.client.chat.completions.create(
                            model=_model,
                            messages=repair_messages,
                            response_format=_fmt,
                            temperature=temperature,
                            max_completion_tokens=max_tokens,
                            reasoning_effort="low",
                        )

                    response = await self._call_with_retry(_request)
                    candidate = response.choices[0].message.content or ""
                    last_output = candidate
                    if _is_valid_for_model(candidate, target_model):
                        return candidate
                    logger.warning(
                        "Repair output from %s (%s) still failed %s validation; trying next fallback.",
                        model_name,
                        response_format.get("type"),
                        target_model.__name__,
                    )
                except APIStatusError as exc:
                    last_error = exc
                    logger.warning(
                        "Repair model %s (%s) returned status %s; trying next fallback.",
                        model_name,
                        response_format.get("type"),
                        getattr(exc, "status_code", "unknown"),
                    )
                except Exception as exc:  # noqa: BLE001
                    last_error = exc
                    logger.warning(
                        "Repair model %s (%s) failed (%s); trying next fallback.",
                        model_name,
                        response_format.get("type"),
                        exc,
                    )
                continue

            keys = available_keys(model_name, explicit_key=self.api_key or None)
            if not keys:
                if not get_configured_keys(explicit_key=self.api_key or None):
                    proxy_client = create_async_groq_client(
                        api_key=self.api_key or None,
                        timeout=30.0,
                    )
                    if proxy_client is not None:
                        try:
                            response = await proxy_client.chat.completions.create(
                                model=model_name,
                                messages=repair_messages,
                                response_format=response_format,
                                temperature=temperature,
                                max_completion_tokens=max_tokens,
                                reasoning_effort="low",
                            )
                            candidate = response.choices[0].message.content or ""
                            last_output = candidate
                            if _is_valid_for_model(candidate, target_model):
                                return candidate
                            logger.warning(
                                "Repair output from %s (%s) via proxy still failed %s validation; trying next fallback.",
                                model_name,
                                response_format.get("type"),
                                target_model.__name__,
                            )
                        except Exception as exc:  # noqa: BLE001
                            last_error = exc
                            logger.warning(
                                "Repair model %s (%s) via proxy failed (%s); trying next fallback.",
                                model_name,
                                response_format.get("type"),
                                exc,
                            )
                        finally:
                            try:
                                await proxy_client.close()
                            except Exception:  # noqa: BLE001
                                pass
                        continue
                logger.warning(
                    "No available Groq keys for repair model %s (%s); skipping.",
                    model_name,
                    response_format.get("type"),
                )
                continue

            for key in keys:
                temp_client = create_async_groq_client(api_key=key, timeout=30.0)
                if temp_client is None:
                    continue
                try:
                    response = await temp_client.chat.completions.create(
                        model=model_name,
                        messages=repair_messages,
                        response_format=response_format,
                        temperature=temperature,
                        max_completion_tokens=max_tokens,
                        reasoning_effort="low",
                    )
                    candidate = response.choices[0].message.content or ""
                    last_output = candidate
                    if _is_valid_for_model(candidate, target_model):
                        return candidate
                    logger.warning(
                        "Repair output from %s (%s) still failed %s validation; trying next fallback.",
                        model_name,
                        response_format.get("type"),
                        target_model.__name__,
                    )
                    break
                except Exception as exc:  # noqa: BLE001
                    last_error = exc
                    if is_pool_rotation_error(exc):
                        mark_key_error(key, model_name, exc)
                        continue
                    logger.warning(
                        "Repair model %s (%s) failed (%s); trying next fallback.",
                        model_name,
                        response_format.get("type"),
                        exc,
                    )
                    break
                finally:
                    try:
                        await temp_client.close()
                    except Exception:  # noqa: BLE001
                        pass

        if last_output:
            return last_output
        if last_error is not None:
            raise last_error
        raise ValueError(f"Unable to repair JSON for {target_model.__name__}.")
