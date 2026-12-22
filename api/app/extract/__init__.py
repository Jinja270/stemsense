"""Groq multimodal STEM extraction package."""

from api.app.extract.groq_client import (
    FALLBACK_REPAIR_MODEL,
    MAX_IMAGE_BYTES,
    PRIMARY_REPAIR_MODEL,
    PRIMARY_VISION_MODEL,
    GroqClient,
    encode_image_data_url,
)
from api.app.extract.parser import (
    extract_json_text,
    extract_page_blocks,
    extract_region_block,
    parse_and_validate,
)

__all__ = [
    "FALLBACK_REPAIR_MODEL",
    "GroqClient",
    "MAX_IMAGE_BYTES",
    "PRIMARY_REPAIR_MODEL",
    "PRIMARY_VISION_MODEL",
    "encode_image_data_url",
    "extract_json_text",
    "extract_page_blocks",
    "extract_region_block",
    "parse_and_validate",
]
