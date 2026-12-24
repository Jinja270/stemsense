# 04 · Extract — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/extract/groq_client.py`
- **`_encode_png_bytes`** *(function, L39)* — Called by (2): `api/app/extract/groq_client.py:68` (encode_image_data_url), `api/app/extract/groq_client.py:81` (encode_image_data_url)
- **`encode_image_data_url`** *(function, L45)* — Called by (3): `api/app/extract/groq_client.py:265` (GroqClient._attach_images_to_messages), `tests/test_extract.py:465` (test_base64_size_guard_compresses_and_downscales_only_over_threshold), `tests/test_extract.py:479` (test_base64_size_guard_compresses_and_downscales_only_over_threshold)
- **`_prepare_strict_json_schema`** *(function, L91)* — Called by (1): `api/app/extract/groq_client.py:362` (GroqClient.repair_json)
- **`_extract_status_code`** *(function, L112)* — Called by (2): `api/app/extract/groq_client.py:126` (_is_rate_limit_error), `api/app/extract/groq_client.py:142` (_is_retryable_error)
- **`_is_rate_limit_error`** *(function, L123)* — Called by (2): `api/app/extract/groq_client.py:210` (GroqClient._retry_delay_seconds), `api/app/extract/groq_client.py:234` (GroqClient._call_with_retry)
- **`_is_retryable_error`** *(function, L129)* — Called by (1): `api/app/extract/groq_client.py:232` (GroqClient._call_with_retry)
- **`_strip_json_wrappers`** *(function, L148)* — Called by (1): `api/app/extract/groq_client.py:165` (_is_valid_for_model)
- **`_is_valid_for_model`** *(function, L163)* — Called by (2): `api/app/extract/groq_client.py:423` (GroqClient.repair_json), `api/app/extract/groq_client.py:471` (GroqClient.repair_json)
- **`GroqClient`** *(class, L173)* — Called by (8): `api/app/pipeline.py:183` (_default_groq_client), `api/app/extract/parser.py:367` (extract_page_blocks), `tests/test_extract.py:288` (test_pass1_and_pass2_extraction_for_all_stem_types), `tests/test_extract.py:365` (test_json_repair_via_gpt_oss_and_llama_fallback), `tests/test_extract.py:409` (test_json_repair_via_gpt_oss_and_llama_fallback), `tests/test_extract.py:453` (test_exponential_backoff_retry_on_429_and_5xx) *(+2 more)*

### `api/app/extract/parser.py`
- **`_is_devanagari_dominant`** *(function, L36)* — Called by (1): `api/app/extract/parser.py:64` (_text_hint_block)
- **`_clean_text_hint`** *(function, L43)* — Called by (2): `api/app/extract/parser.py:60` (_text_hint_block), `api/app/extract/parser.py:172` (_build_fallback_block)
- **`_text_hint_block`** *(function, L56)* — Called by (1): `api/app/extract/parser.py:272` (extract_region_block)
- **`TextBlockPayload`** *(class, L71)* — Called by (2): `api/app/extract/parser.py:65` (_text_hint_block), `api/app/extract/parser.py:67` (_text_hint_block)
- **`extract_json_text`** *(function, L86)* — Called by (1): `api/app/extract/parser.py:111` (parse_and_validate)
- **`parse_and_validate`** *(function, L109)* — Called by (2): `api/app/extract/parser.py:124` (_parse_with_repair), `api/app/extract/parser.py:136` (_parse_with_repair)
- **`_parse_with_repair`** *(function, L118)* — Called by (2): `api/app/extract/parser.py:298` (extract_region_block), `api/app/extract/parser.py:342` (extract_region_block)
- **`_pass1_image_paths`** *(function, L139)* — Called by (1): `api/app/extract/parser.py:296` (extract_region_block)
- **`_build_page_block`** *(function, L146)* — Called by (2): `api/app/extract/parser.py:68` (_text_hint_block), `api/app/extract/parser.py:350` (extract_region_block)
- **`_build_fallback_block`** *(function, L169)* — Called by (3): `api/app/extract/parser.py:282` (extract_region_block), `api/app/extract/parser.py:288` (extract_region_block), `api/app/extract/parser.py:314` (extract_region_block)
- **`_is_pool_exhausted_error`** *(function, L249)* — Called by (1): `api/app/extract/parser.py:300` (extract_region_block)
- **`extract_region_block`** *(function, L261)* — Called by (1): `api/app/extract/parser.py:388` (extract_page_blocks)

### `api/app/extract/prompts.py`
- **`build_pass1_messages`** *(function, L122)* — Called by (1): `api/app/extract/parser.py:290` (extract_region_block)
- **`build_pass2_audit_messages`** *(function, L136)* — Called by (1): `api/app/extract/parser.py:332` (extract_region_block)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/extract/groq_client.py` | `_encode_png_bytes`, `encode_image_data_url`, `_prepare_strict_json_schema`, `_extract_status_code`, `_is_rate_limit_error`, `_is_retryable_error` | — |
| `api/app/extract/parser.py` | `_is_devanagari_dominant`, `_clean_text_hint`, `_text_hint_block`, `TextBlockPayload`, `extract_json_text`, `parse_and_validate` | — |
| `api/app/extract/prompts.py` | `build_pass1_messages`, `build_pass2_audit_messages` | — |
| `api/app/extract/__init__.py` | — | — |
