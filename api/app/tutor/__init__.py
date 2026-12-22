"""LLM-powered teachable narration generator for STEMSense."""

from api.app.tutor.companion import (
    AskResult,
    QuizResult,
    ask_page_async,
    generate_quiz_async,
)
from api.app.tutor.narrator import (
    DEFAULT_TUTOR_CACHE_DIR,
    NarrationGlossaryItem,
    NarrationResult,
    build_page_context,
    is_skippable_block,
    narrate_block,
    narrate_block_async,
    narrate_page_async,
)

__all__ = [
    "AskResult",
    "DEFAULT_TUTOR_CACHE_DIR",
    "NarrationGlossaryItem",
    "NarrationResult",
    "QuizResult",
    "ask_page_async",
    "build_page_context",
    "generate_quiz_async",
    "is_skippable_block",
    "narrate_block",
    "narrate_block_async",
    "narrate_page_async",
]
