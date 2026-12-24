# 02 · API — Files

| File | Lines | Dependents | Summary |
| :-- | --: | --: | :-- |
| `api/app/schemas.py` | 262 | 13 | Shared Pydantic v2 schemas for the STEMSense backend pipeline. |
| `api/app/config.py` | 90 | 10 | Application configuration for the STEMSense backend. |
| `api/app/groq_pool.py` | 158 | 6 | Round-robin Groq API key pool with per-(key, model) cooldown tracking. |
| `api/app/main.py` | 859 | 3 | FastAPI application entrypoint for the STEMSense backend engine. |
| `api/app/pipeline.py` | 579 | 3 | Orchestration pipeline wiring ingest -> extractor -> math_gate -> session cleanup. |
| `api/app/routes_parity.py` | 574 | 1 | FastAPI router for parity features: Nemeth/UEB/MathML, BRLTTY/BRF, BANA tactile SVG, multi-format import, auth, sync, annotations, and FTS5 search. |
| `api/app/samples.py` | 118 | 1 | Registry of bundled real NCERT sample pages for one-click exploration. |
| `api/app/__init__.py` | 2 | 0 | STEMSense backend PDF and image reading engine. |
