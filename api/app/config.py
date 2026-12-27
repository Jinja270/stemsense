"""Application configuration for the STEMSense backend."""

from __future__ import annotations

import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_temp_dir() -> Path:
    return Path(tempfile.gettempdir()) / "stemsense_sessions"


class Settings(BaseSettings):
    """Runtime settings loaded from environment variables and optional .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    GROQ_API_KEY: str = Field(default="", description="Groq API key for multimodal extraction")
    GROQ_API_KEYS: str = Field(
        default="",
        description="Optional comma-separated pool of Groq API keys for automatic rotation on 429",
    )
    GROQ_VISION_MODEL: str = Field(
        default="qwen/qwen3.8-27b",
        description="Primary multimodal vision model on Groq",
    )
    GROQ_REPAIR_MODEL: str = Field(
        default="openai/gpt-oss-120b",
        description="JSON repair and fallback reasoning model on Groq",
    )
    GROQ_TUTOR_MODEL: str = Field(
        default="openai/gpt-oss-120b",
        description="Primary LLM for simplified teachable narration on Groq",
    )
    GROQ_TUTOR_FALLBACK_MODEL: str = Field(
        default="openai/gpt-oss-20b",
        description="Fast fallback LLM for teachable narration on Groq",
    )
    RENDER_DPI: int = Field(default=300, ge=72, le=600)
    CROP_PAD_PX: int = Field(default=30, ge=0, le=200)
    MAX_PAGES: int = Field(default=20, ge=1, le=200)
    TEMP_DIR: Path = Field(default_factory=_default_temp_dir)
    SESSION_TTL_SECONDS: int = Field(default=1800, ge=60)
    MAX_CONCURRENT_EXTRACTIONS: int = Field(default=1, ge=1, le=16)
    TTS_PREFERRED_PROVIDER: Literal["auto", "supertonic", "kokoro", "groq", "edge"] = Field(
        default="auto",
        description="Preferred primary TTS provider determined by hardware probe or user override",
    )
    STEMSENSE_EDITION: Literal["both", "teacher", "student"] = Field(
        default="both",
        description="Runtime edition mode: both, teacher, or student",
    )

    @field_validator("TEMP_DIR", mode="before")
    @classmethod
    def _coerce_empty_temp_dir(cls, value: object) -> Path:
        if value is None:
            return _default_temp_dir()
        if isinstance(value, str):
            cleaned = value.strip()
            if not cleaned or cleaned in {".", "./", ".\\"}:
                return _default_temp_dir()
            return Path(cleaned)
        if isinstance(value, Path):
            if str(value).strip() in {"", "."}:
                return _default_temp_dir()
            return value
        return Path(str(value))

    def ensure_temp_dir(self) -> Path:
        """Create and return the root temporary session directory."""
        if self.TEMP_DIR.resolve() == Path.cwd().resolve():
            raise ValueError("TEMP_DIR must not resolve to the current working directory.")
        self.TEMP_DIR.mkdir(parents=True, exist_ok=True)
        return self.TEMP_DIR


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()


settings = get_settings()
