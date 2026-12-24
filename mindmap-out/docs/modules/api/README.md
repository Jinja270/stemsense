# 02 · API

## Key entry points

- `api/app/schemas.py` — Shared Pydantic v2 schemas for the STEMSense backend pipeline.
- `api/app/config.py` — Application configuration for the STEMSense backend.
- `api/app/groq_pool.py` — Round-robin Groq API key pool with per-(key, model) cooldown tracking.
- `api/app/main.py` — FastAPI application entrypoint for the STEMSense backend engine.
- `api/app/pipeline.py` — Orchestration pipeline wiring ingest -> extractor -> math_gate -> session cleanup.

## Dependencies

- **Depends on:** Accessibility, Verify, Tutor, Tts, Ingest, Extract, Storage
- **Used by:** Tutor, Extract, Verify, Tts, Ingest, Scripts

## Details

- [Full file list](files.md)
- [Symbol callers & dependency graph](graph.md)
