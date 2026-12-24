# 11 · Scripts

## Key entry points

- `scripts/hardware_probe.py` — 2-Stage Hardware Probe for STEMSense TTS provider selection (stdlib only).
- `scripts/prepare_demo_page.py` — Prepare real NCERT textbook page demo assets under web/public/demo/.
- `scripts/benchmark_ocr.py` — Benchmark local RapidOCR (FP32 + INT8) & RapidLatexOCR vs cloud Groq Vision (qwen/qwen3.8-27b).
- `scripts/prepare_bench_fixtures.py` — Generate ground-truth audio (EN/HI) and OCR/Math-OCR fixtures for local vs cloud benchmarks.
- `scripts/benchmark_stt.py` — Benchmark faster-whisper across CPU quantizations (int8, int8_float32, int16, float32) vs Groq whisper-large-v3-turbo.

## Dependencies

- **Depends on:** Ingest, Verify, Storage, API
- **Used by:** —

## Details

- [Full file list](files.md)
- [Symbol callers & dependency graph](graph.md)
