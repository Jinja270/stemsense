# 11 · Scripts — Files

| File | Lines | Dependents | Summary |
| :-- | --: | --: | :-- |
| `scripts/hardware_probe.py` | 226 | 1 | 2-Stage Hardware Probe for STEMSense TTS provider selection (stdlib only). |
| `scripts/benchmark_ncert.py` | 189 | 0 | STEMSense Round 2 Benchmark: 25+ Real NCERT Pages (English & Hindi). |
| `scripts/benchmark_ocr.py` | 317 | 0 | Benchmark local RapidOCR (FP32 + INT8) & RapidLatexOCR vs cloud Groq Vision (qwen/qwen3.8-27b). |
| `scripts/benchmark_ocr_followup.py` | 203 | 0 | Follow-up OCR benchmark: RapidOCR INT8 (QUInt8) + thread-pinned (8T) + retry Hindi cloud Vision. |
| `scripts/benchmark_stt.py` | 226 | 0 | Benchmark faster-whisper across CPU quantizations (int8, int8_float32, int16, float32) vs Groq whisper-large-v3-turbo. |
| `scripts/download_ncert_11_12.py` | 130 | 0 | Download official NCERT Class 11 & 12 English STEM PDFs (Physics, Chem, Bio, Math) and index into SQLite FTS5. |
| `scripts/install_stemsense.py` | 154 | 0 | Smart cross-platform installer for STEMSense. |
| `scripts/prepare_bench_fixtures.py` | 228 | 0 | Generate ground-truth audio (EN/HI) and OCR/Math-OCR fixtures for local vs cloud benchmarks. |
| `scripts/prepare_demo_page.py` | 744 | 0 | Prepare real NCERT textbook page demo assets under web/public/demo/. |
