# OpenStax 6-Chapter Full Benchmark (42 Pages)

Paced end-to-end evaluation across all 6 curated OpenStax STEM chapters (`data/openstax_chapters/`, 7 pages each, 42 pages total) generated from `tmp/bench_group_a.json` and `tmp/bench_group_b.json`.

## Summary Metrics

| Chapter | Pages | Blocks | Equations Verified | Diagrams (Total / T3 / T1) | Avg Label Recall* | Narration | Tour Steps | Avg Cold Page Latency |
| --- | ---: | ---: | ---: | :---: | ---: | :---: | ---: | ---: |
| `openstax-wave-optics` | 7 | 71 | 0 | 9 (2 / 7) | 1.000 | 7/7 ok | 35 | 16.22 s |
| `openstax-dc-circuits` | 7 | 65 | 0 | 11 (6 / 5) | 0.987 | 7/7 ok | 39 | 14.23 s |
| `openstax-quantum-mechanics` | 7 | 104 | 0 | 18 (1 / 17) | 1.000 | 7/7 ok | 58 | 5.90 s |
| `openstax-calculus-integrals` | 7 | 75 | 0 | 20 (4 / 16) | 1.000 | 7/7 ok | 65 | 16.48 s |
| `openstax-chem-vsepr-phase` | 7 | 66 | 0 | 8 (1 / 7) | 1.000 | 7/7 ok | 31 | 5.73 s |
| `openstax-bio-central-dogma` | 7 | 72 | 0 | 4 (1 / 3) | 1.000 | 7/7 ok | 19 | 5.41 s |
| **Total / Avg** | **42** | **453** | **0** | **70 (15 / 55)** | **0.998*** | **42/42 ok** | **247** | **10.66 s** |

- **Stability:** 0 uncaught exceptions, 0 JSON truncations, 0 `NoneType` crashes, 0 tiny crops (`<80 px`), and 42/42 pages narrated without fallback errors.
- **Cold vs. Cached SSE Latency:** Live cold SSE streaming on `openstax-wave-optics` page 3 emitted `block_ready` 1/8 at **`3.08 s`** (total `13.31 s`); cached SSE pages stream in **`< 100 ms`** (`tests/test_sse_streaming.py`).
- **Pre-warm Utility:** `scripts/prewarm_demo_cache.py --chapters all --include-tts-first-chunk` pre-populates `.cache/demo_prewarm/` and Sentence-1 Kokoro TTS chunks for zero-429 live demos.

*\*`Avg Label Recall` is trivially `1.000` on Tier-1 fallback diagrams where no entities were extracted due to cloud rate limits; on DC Circuits p2 (`Figure 10.19`, Tier 3), recall was `0.987` (missing label `['R5']`).*

## Root-Cause Findings

1. **Groq Vision 7,000 ITPM/org Quota (55/70 diagrams at Tier 1):** Running two concurrent benchmark agents (`bench-a` + `bench-b`) hit the `qwen/qwen3.8-27b` 7,000 ITPM org limit, opening per-page Vision circuit breakers (`16x` in Group A, `15x` in Group B). Single-page paced execution and `.cache/` pre-warming avoid this completely during live demos.
2. **`equations_total = 0` across all 42 OpenStax pages:** Root cause verified directly against the PDFs:
   - DocLayout-YOLO ONNX weights (`models/`) are not bundled in the repo (`resolve_onnx_model_path() == None`), so the deterministic PyMuPDF fallback (`_detect_pdf_layout`) runs.
   - OpenStax PDFs compile display equations as **vector drawing paths** rather than Unicode text (e.g., `openstax-calculus-integrals.pdf` p2 has `672` vector drawings with blank gaps where equations sit in `get_text("text")`), so `_looks_like_equation()` never sees equation characters.
   - Installing DocLayout-YOLO ONNX weights enables visual `isolate_formula` detection on vector-outlined PDFs.
3. **Tier-1 Fallback Multi-Line Caption Titles (Fixed):** Multi-line full figure captions were previously fused into `diagram.title` during Tier-1 fallback. Added `_compact_caption_title()` in `api/app/extract/parser.py` (covered by `tests/test_caption_title_fallback.py`) to keep `title` concise and single-line while preserving the full caption in `summary_en`.
