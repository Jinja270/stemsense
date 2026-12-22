# Local vs. Cloud OCR, Math OCR & STT Benchmark

**Hardware:** Intel Core i9-13900H (14C/20T hybrid P/E cores), 15.6 GB RAM, Intel Iris Xe Graphics (no dGPU)  
**Environment:** Python 3.12.3, `ctranslate2==4.9.4`, `faster-whisper==1.2.1`, `rapidocr-onnxruntime==1.4.4`, `rapid-latex-ocr==0.0.9`, `onnxruntime==1.32.0`, `groq==1.7.0`  
**Raw JSONs:** `reports/stt_benchmark.json`, `reports/ocr_benchmark.json`  
**Date:** 2026-12-20

---

## 1. Speech-to-Text (`faster-whisper` vs. Groq `whisper-large-v3-turbo`)

**Fixtures:** 6 Kokoro-82M INT8 WAVs (16 kHz mono PCM) with exact ground truth — 4 English (short command + Wave Optics + Snell's Law + Electricity, 2.6–6.5s) and 2 Hindi (command + Ohm's Law, 3.2–4.0s).  
All local configs tested with `cpu_threads=8` and `beam_size=1` (1 warmup run excluded). Note: `av==19.1.0` broke `faster-whisper`'s internal `av.open(..., metadata_errors=...)`; benchmarks passed `soundfile` float32 numpy arrays directly.

| Engine | Quantization | Load (s) | RAM Delta (MB) | Avg Latency (s) | RTF | EN WER | HI WER | HI CER |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `faster-whisper:tiny` | `int8` | 1.34 | 98.1 | 1.612 | 0.39 | 0.187 | 1.042 | 0.908 |
| `faster-whisper:tiny` | `int8_float32` | 1.48 | 75.0 | 1.765 | 0.42 | 0.187 | 1.042 | 0.908 |
| `faster-whisper:tiny` | `int16` | 1.18 | 129.2 | 1.799 | 0.46 | 0.198 | 1.042 | 0.908 |
| `faster-whisper:tiny` | `float32` | 0.93 | 267.9 | **0.707** | **0.17** | 0.175 | 1.042 | 0.908 |
| `faster-whisper:base` | `int8` | 1.03 | 121.5 | 2.229 | 0.54 | 0.164 | 1.042 | 0.854 |
| `faster-whisper:base` | `int8_float32` | 1.67 | 120.8 | 4.157 | 0.97 | 0.164 | 1.042 | 0.854 |
| `faster-whisper:base` | `int16` | 1.80 | 211.0 | 5.777 | 1.24 | 0.150 | 1.042 | 0.864 |
| `faster-whisper:base` | `float32` | 1.89 | 423.9 | 4.689 | 1.04 | 0.141 | 1.042 | 0.854 |
| `faster-whisper:small` | `int8` | 3.77 | 306.3 | 8.860 | 2.19 | 0.155 | 0.375 | 0.156 |
| `faster-whisper:small` | `int8_float32` | 5.75 | 306.5 | **3.670** | **0.90** | 0.155 | 0.375 | 0.156 |
| `faster-whisper:small` | `int16` | 3.13 | 571.1 | 12.951 | 3.15 | 0.155 | **0.347** | **0.144** |
| `faster-whisper:small` | `float32` | 3.92 | 1301.2 | 13.370 | 3.30 | 0.155 | **0.347** | **0.144** |
| **Groq `whisper-large-v3-turbo`** | **Cloud API** | — | — | **0.531** | **0.14** | **0.127** | **0.167** | **0.077** |

### STT Findings
- **Cloud wins decisively on BOTH speed and accuracy:** `0.531s` avg latency (0.30–0.54s warm, 1.19s cold TLS), **0.127 EN WER**, **0.167 HI WER / 0.077 HI CER**.
- **Best local English-only config:** `tiny:float32` (0.707s avg, 268 MB RAM, 0.175 EN WER) — very usable for short English voice commands.
- **Best local bilingual (EN + HI) config:** `small:int8_float32` (**3.670s avg**, 306.5 MB RAM, 0.155 EN WER, 0.156 HI CER). `tiny` and `base` are **unusable for Hindi** (output Romanized transliteration or Urdu script, HI CER 0.85–0.91).
- **Surprise:** `small:int8_float32` ran **2.4× faster** than `small:int8` (3.67s vs 8.86s) and **3.6× faster** than `small:float32` (13.37s) on this i9-13900H.
- **Why local matters anyway:** Zero quota limits and works 100% offline.

---

## 2. Page OCR (`RapidOCR` PP-OCRv4 ONNX vs. Groq Vision `qwen/qwen3.8-27b`)

**Fixtures:** 3 real NCERT pages rendered at 200 DPI as PNGs (`en_wave_p1`, `en_wave_p3` from `class12_physics_ch10_wave_optics_leph202.pdf`, `hi_vigyan_p1` from `class10_vigyan_ch11_vidyut_jhsc111.pdf`). Ground truth = PyMuPDF native text.

| Engine | Page | Lang | Latency (s) | CER | WER | Notes |
|---|---|---:|---:|---:|---:|---|
| `RapidOCR` FP32 (default threads) | `en_wave_p1` | EN | 33.60 | 0.025 | 0.082 | Load 0.41s, +35.8 MB |
| `RapidOCR` FP32 (default threads) | `en_wave_p3` | EN | 54.84 | 0.209 | 0.257 | |
| `RapidOCR` FP32 (default threads) | `hi_vigyan_p1` | HI | 37.29 | 0.941 | 0.993 | Fails on Devanagari |
| `RapidOCR` FP32 (`8 threads`) | `en_wave_p1` | EN | 12.04 | 0.025 | 0.082 | 2.8× faster than default |
| `RapidOCR` FP32 (`8 threads`) | `en_wave_p3` | EN | 30.60 | 0.209 | 0.257 | 1.8× faster than default |
| `RapidOCR` FP32 (`8 threads`) | `hi_vigyan_p1` | HI | 21.89 | 0.941 | 0.993 | Fails on Devanagari |
| `RapidOCR` INT8 (`QUInt8`, `8 threads`) | `en_wave_p1` | EN | 17.16 | 0.025 | 0.082 | Partial quant (`det/rec` MatMul+Gemm, `cls` full) |
| `RapidOCR` INT8 (`QUInt8`, `8 threads`) | `en_wave_p3` | EN | 29.92 | 0.202 | 0.251 | |
| `RapidOCR` INT8 (`QUInt8`, `8 threads`) | `hi_vigyan_p1` | HI | 14.94 | 0.941 | 0.993 | Fails on Devanagari |
| **Groq `qwen/qwen3.8-27b`** | `en_wave_p1` | EN | **1.98** | **0.019** | **0.025** | 2,148 tokens |
| **Groq `qwen/qwen3.8-27b`** | `en_wave_p3` | EN | **2.05** | **0.110** | **0.133** | 2,433 tokens |
| **Groq `qwen/qwen3.8-27b`** | `hi_vigyan_p1` | HI | **2.73*** | **0.353** | **0.539** | 2,531 tokens (*hit 429 on first burst) |

### Page OCR Findings
- **Cloud is 6–15× faster and 2–3× more accurate** on English, AND reads Hindi (whereas default PP-OCRv4 English/Chinese completely fails on Devanagari, CER `0.941`).
- **Cloud's real flaw:** Hit Groq's **1,000 OTPM free-tier limit** after just 2 back-to-back pages (`29.3s` wait before retry succeeded).
- **Thread pinning matters on Intel hybrid CPUs:** Pinning `intra_op_num_threads=8` sped up `RapidOCR` FP32 by **1.8–2.8×** over default threads.
- **Dynamic INT8 quantization was NOT a clear win:** Paddle2ONNX's non-initializer conv weights blocked full conv quantization (`ValueError: Expected conv2d_394.w_0 to be an initializer`), leaving only `MatMul`/`Gemm` quantized on `det`/`rec` (slightly slower on `p1`, slightly faster on `hi_p1`).

---

## 3. Math OCR (`RapidLatexOCR` ONNX vs. Groq Vision `qwen/qwen3.8-27b`)

**Fixtures:** 5 real typeset equation crops at 250 DPI from NCERT Wave Optics (`leph202.pdf`, Page 5, Eqs. 10.1, 10.2, 10.3, 10.4, 10.6).

| Equation | Ground Truth LaTeX | `RapidLatexOCR` ONNX (load 29.3s, +166 MB) | Groq `qwen/qwen3.8-27b` |
|---|---|---|---|
| `eq_10_1` | `\sin i = \frac{BC}{AC} = \frac{v_1 \tau}{AC}` | **8.56s** — `\mathrm{Sin}\ i={\frac{\mathrm{BC}}{\mathrm{AC}}}={\frac{v_{1}\tau}{\mathrm{AC}}}` (minor case) | **0.51s** — **Exact** (`\sin i = \frac{\mathrm{BC}}{\mathrm{AC}} = \frac{v_{1} \tau}{\mathrm{AC}}`) |
| `eq_10_2` | `\sin r = \frac{AE}{AC} = \frac{v_2 \tau}{AC}` | **10.65s** — wrong (`\Delta E / \Delta C` instead of `AE / AC`) | **17.88s*** — **Exact** |
| `eq_10_3` | `\frac{\sin i}{\sin r} = \frac{v_1}{v_2}` | **6.18s** — **Exact** | **18.71s*** — **Exact** |
| `eq_10_4` | `n_1 = \frac{c}{v_1}` | **5.51s** — hallucinated trailing `\mathrm{e}` | **18.73s*** — **Exact** |
| `eq_10_6` | `n_1 \sin i = n_2 \sin r` | **6.37s** — **garbled** (`\operatorname*{m}_{\mathbf{rw.}...}`) | **18.55s*** — **Exact** |

*\*Groq SDK auto-retried internally on the 1,000 OTPM free-tier limit (0.51s when under quota).*

### Math OCR Findings
- **Cloud VLM:** **5 / 5 semantically exact** LaTeX (`0.51s` unthrottled), but severely throttled by Groq's free-tier `1,000 OTPM` cap on back-to-back calls (`~18s` retry wait).
- **Local `RapidLatexOCR`:** Only **2 / 5 usable** (1 exact, 1 minor capitalization issue), **29.3s cold load**, **5.5–10.7s per equation**, and visibly hallucinated/garbled on `eq_10_2`, `eq_10_4`, and `eq_10_6`. Not reliable enough to replace cloud VLM for physics equations.

---

## 4. Final Verdict & Recommendation

| Task | Better Choice | Why |
|---|---|---|
| **STT (online)** | **Keep Cloud Groq `whisper-large-v3-turbo`** | 7× faster than best local bilingual (`0.53s` vs `3.67s`), 2× lower Hindi error rate (`0.077` vs `0.156` CER), rarely hits rate limits on short user queries. |
| **STT (offline fallback)** | **`faster-whisper:small` (`int8_float32`, 8 threads)** | Only local option tested that actually understands Hindi (3.67s avg, 306 MB RAM). Use `tiny:float32` (0.71s) if you ever want English-only fast commands. |
| **Digital PDFs (like NCERT)** | **Keep PyMuPDF native text** | Instant (milliseconds), exact, zero API quota. |
| **Scanned PDFs (OCR)** | **Keep Cloud Groq Vision** | 6–15× faster and far better accuracy (plus reads Hindi). `RapidOCR` (default PP-OCRv4) takes 12–30s/page on CPU and completely fails on Hindi (`CER 0.941`). |
| **Math / Equation OCR** | **Keep Cloud Groq Vision** | 5/5 exact vs 2/5 usable for `RapidLatexOCR` (and 0.51s unthrottled vs 5.5–10.7s). |

**Bottom line:** Don't switch OCR, Math OCR, or primary STT to local on this CPU — cloud wins sharply on both speed and accuracy (especially for Hindi and equations). Only add `faster-whisper:small` (`int8_float32`, 8 threads) as an **optional offline STT fallback** when there is no internet or Groq returns a 429.
