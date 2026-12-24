# 04 · Extract

## Key entry points

- `api/app/extract/groq_client.py` — Async Groq multimodal client with base64 size guard, retries, and JSON repair.
- `api/app/extract/parser.py` — Concurrent Pass-1 extraction, JSON repair fallback, and Pass-2 completeness audit.
- `api/app/extract/prompts.py` — Structured bilingual STEM extraction and Pass-2 audit prompts.
- `api/app/extract/__init__.py` — Groq multimodal STEM extraction package.

## Dependencies

- **Depends on:** API
- **Used by:** API

## Details

- [Full file list](files.md)
- [Symbol callers & dependency graph](graph.md)
