# STEMSense

**Blind-first, multilingual accessible STEM textbook reader** built for AnitaB.org India GHCI 27 Hackathon (Problem Statement 2 — Accessible Learning).

STEMSense converts real OpenStax & NCERT PDFs and textbook photos into a keyboard-controlled, voice-guided learning workspace with verified equations, clock-face spatial diagram tours, synchronized word highlighting, adaptive low-vision profiles, offline study-pack exports, and a smartphone swipe-tour remote companion.

---

## Architecture Overview

```mermaid
flowchart LR
  A["PDF / Image Ingest & PyMuPDF Anchoring"] --> B["DocLayout-YOLO Segmentation (300 DPI)"]
  B --> C["Tier 1-3 Verification Gate (Syntax / SymPy / Graph)"]
  C --> D["SSE Progressive Streaming (block_ready)"]
  D --> E["Kokoro-82M INT8 TTS (Cloud Failover)"]
  D --> F["Interactive Math Tree & Nemeth / UEB Braille"]
  D --> G["Web Audio Diagram Sonification"]
  D --> H["BANA Tactile SVG (Swell-Paper + Braille)"]
  D --> I["NVDA & JAWS Screen-Reader First Mode"]
```

---

## Verified Engineering Proof
- **Backend tests:** `238` pytest tests **PASS** (`.venv\Scripts\pytest -q`, including installer, SSE streaming, caption fallback, adversarial fuzz resilience, BANA Tactile SVG generation, fresh-clone parity with zero `models/` or `data/ncert/`, and session path-traversal security tests).
- **Accessibility & E2E audit:** `22/22` Playwright tests **PASS** (`0` WCAG 2.2 AA violations across all 8 vision/accessibility themes, open modals, and `320×640` 400%-zoom reflow — `6/6` `test:a11y`, `1/1` `keyboard.spec.ts`, `1/1` `screenreader.spec.ts`, `14/14` `wcag_matrix.spec.ts`).
- **Frontend quality:** `0` ESLint errors, `0` TypeScript errors (`tsc --noEmit`), clean production build (`next build`)
- **Live SSE streaming:** First `block_ready` delivered in **`3.08 s`** on uncached OpenStax Wave Optics page 3 (`13.31 s` total); cached SSE replay **`< 100 ms`**
- **OpenStax 42-page benchmark:** `453` blocks, `70` diagrams, `247` Guided Tour steps, `42/42` narration ok, `0` crashes/truncations (`reports/openstax_full_benchmark.md`)

---

## Screenshots

> Generated at `1920×1080` via `node scripts/capture_pitch_screenshots.mjs` against the live app.

### 1. Library Hub (6 OpenStax STEM Chapters)
![Library Hub with all 6 OpenStax STEM chapters](docs/screenshots/01_library_hub.png)

### 2. Wave Optics (Figure 3.4) & Guided Tour
![Wave Optics Figure 3.4 with Guided Tour](docs/screenshots/02_wave_optics_reader_tour.png)

### 3. DC Circuits (Figure 10.20) Grounded Clock-Face Description
![DC Circuits Figure 10.20 clock-face grounded description](docs/screenshots/03_dc_circuits_fig1020_grounded.png)

### 4. Interactive Math Tree Explorer & Nemeth Braille Strip
![Interactive Math Tree Explorer with breadcrumb and Nemeth Braille strip](docs/screenshots/04_math_tree_nemeth.png)

### 5. Adaptive Low-Vision Profile (Dark Anti-Glare / Dyslexia Focus)
![Dark Anti-Glare reading profile with inverted diagrams](docs/screenshots/05_dyslexia_dark_profiles.png)

### 6. Embosser-Ready BANA Tactile SVG & Braille Legend Preview
![Embosser-ready BANA Tactile SVG and Braille preview](docs/screenshots/06_tactile_svg_braille.png)

---

## Key Features
- **300-DPI Ingestion & Layout Segmentation (`api/app/ingest/`)**: Extracts text, diagrams, equations, and tables from PDFs/images without dropping visual figures.
- **Multimodal Extraction + 3-Tier Verification (`api/app/extract/`, `api/app/verify/`)**: Uses Groq vision extraction (with multi-key pool rotation, `Retry-After` backoff, and equation token optimization) plus deterministic syntax (`latex2mathml`), symbolic (`sympy` / `latex2sympy2` with Tier-2 support for physics/Dirac LaTeX macros), and structural checks (including automatic dangling graph-edge repair and summary synthesis).
- **Bilingual Teacher Mode & Clock-Face Guided Tours (`api/app/tutor/`)**: Generates simplified narration leading with macro shape and clock-face positions (`center`, `12 o'clock`, `3 o'clock`, etc.), compact retry/fallback protection against empty LLM narration, plus interactive **Equation Drill-Down**.
- **Hardware-Aware Adaptive TTS (`scripts/hardware_probe.py`, `api/app/tts/`)**:
  - 2-stage hardware probe (`Stage 1` CPU/RAM/disk pre-check + `Stage 2` live Kokoro INT8 RTF calibration).
  - Measured **`RTF = 0.392`** (~2.55× faster than real-time on Intel i9-13900H) for offline **Kokoro-82M INT8**.
  - Automatic **Cloud Groq Orpheus + Edge Neural** failover for older school PCs.
  - Up to **`2.0×` live playback** with 1-block-ahead TTS audio prefetch, ALL-CAPS speech normalization, user Pronunciation Dictionary, and downloadable MP3 page audio.
- **Accessibility & Multilingual Delivery**:
  - **8 Indian study/voice languages:** English, Hindi, Tamil, Telugu, Malayalam, Bengali, Marathi, and Kannada.
  - **`Dyslexia & ADHD Focus` + 6 vision profiles:** `Standard (Paper)`, `Dark Anti-Glare` (auto-inverts diagrams), `Focus Column` (tunnel vision), `Steady Reader` (stationary reading band for nystagmus/macular degeneration), `Low-Acuity Max Print`, `Color-Blind Safe & Open`, plus **NVDA/JAWS Screen-Reader First Mode** (`Alt+Shift+<key>` shortcut fallbacks).
  - **Blind-first keyboard controls:** Mouse-free via `0–9` (top row or numpad), `Space`, `Esc`, `I` (*Where am I?*), `B` (*Bookmark*), `D` (*Glossary*), `R` (*Reading Ruler*), `/` (*Search*), `M` (*Mic*), `U` (*Upload*), `S` (*Suite*).
- **Offline Study Tools**: Bookmarks, reading-position resume, Book Shelf, `Dictate Math` (voice/text → LaTeX), **Interactive Math Tree Explorer** (offline LaTeX-to-tree navigation with spoken English + Nemeth Braille), **Web Audio Diagram Sonification** (left-to-right pitch/pan sweep with Slow/Normal speeds), **SSE Progressive Page Streaming** (`POST /api/v1/sessions/{id}/pages/{n}/analyze-stream` with Kokoro Sentence-1 prefetch), offline accessible HTML Study Pack, embosser-ready **BANA Tactile SVG** (swell-paper + Braille legend, Letter/A4), ASCII `.brf` export, and Teacher Review JSON ticket.

---

## Open-License STEM Collection (OpenStax)
6 curated university-level STEM chapter excerpts (7 pages each, `0.38–1.13 MB`) in `data/openstax_chapters/`:
1. **Wave Optics: Interference & Diffraction** (University Physics Vol. 3)
2. **DC Circuits & Kirchhoff's Rules** (University Physics Vol. 2)
3. **Quantum Mechanics & Wave Functions** (University Physics Vol. 3)
4. **Derivatives & Riemann Integrals** (Calculus Vol. 1)
5. **VSEPR Geometry & Phase Diagrams** (Chemistry 2e)
6. **DNA Replication & Transcription** (Biology 2e)

*Attribution: OpenStax STEM Collection · Access for free at openstax.org · CC BY-NC-SA 4.0.*

- Re-fetch/slice excerpts: `.venv\Scripts\python.exe scripts/fetch_openstax_samples.py` (raw full PDFs are gitignored in `data/openstax_raw/`).
- Run end-to-end stress test: `.venv\Scripts\python.exe scripts/stress_test_openstax.py --cooldown 4` → writes `reports/openstax_stress_test.md` and saves 300-DPI crops to `tmp/openstax_stress_crops/` (gitignored).

---

## Real NCERT Benchmark (28 Pages, EN + HI)
Generated by `scripts/benchmark_ncert.py` → `reports/ncert_benchmark.md`:
- **28 pages** evaluated (**22 English**, **6 Hindi**) across Class 10 Science/Vigyan Ch 11, Class 12 Physics Ch 3 & Ch 10 (Wave Optics), and Class 12 Biology Ch 5.
- **68 raw embedded images** → **0.0%** semantic visual access under standard PDF/OCR extraction.
- **328 structured regions extracted** by STEMSense (**39 diagrams**, **42 equations**, **6 tables**, **241 text blocks**).

---

## Local Setup & Delivery

### One-Click Windows Installer
- **Automated bootstrap (`Install_STEMSense.bat` -> `scripts/install_windows.ps1`):** Double-click `Install_STEMSense.bat` (keyboard & screen-reader accessible, idempotent, resumable). Automatically installs or verifies Python 3.11/3.12, Node.js LTS (>= 20), a dedicated **Chrome for Testing** binary in `runtime/chrome/chrome-win64/chrome.exe` (automatically discovered by `launch_stemsense.py`), backend `.venv`, frontend build, and DocLayout-YOLO weights.
- **Hardware-gated Kokoro TTS detection:** Runs `scripts/hardware_probe.py --installer-check` (OS arch, CPU cores, AVX2 SIMD, RAM, free disk) to choose `optimal` / `compatible` offline **Kokoro-82M INT8** (`KOKORO_ENABLED=true`) or automatic `fallback_recommended` Web Speech fallback (`KOKORO_ENABLED=false`, `TTS_FALLBACK=web_speech`). Supports `-DryRun`, `-CheckOnly`, `-SkipKokoro`, `-ForceKokoro`, and `-InstallDir`.
- **Launch:** Double-click `Launch_STEMSense.bat` to open STEMSense as a standalone **Chromium `--app` desktop window** (automatically shuts down `:8000` and `:3000` on close). Use `Launch_STEMSense.bat --console` for logs or `--print-browser` to inspect the detected browser path.
- **Native `.exe` wrapper:** Ready-to-compile Inno Setup script at `packaging/stemsense.iss`.

### NVDA & JAWS Screen-Reader Support
- **Screen-Reader First Mode (NVDA / JAWS):** Persistent toggle immediately after the Skip Link on both Library Hub and Reader (`localStorage`-persisted). Suppresses colliding single-key Browse Mode shortcuts (`1–9`, `0`, `/`, `E`, `M`, `U`, `V`, etc.) in favor of `Alt+Shift+<key>` and prevents auto-playing Kokoro speech from talking over NVDA/JAWS.
- **Virtual Cursor containment & reliable live regions:** Open modal dialogs apply `inert` and `aria-hidden="true"` to background shell landmarks (`SrAnnouncer.tsx`), while persistent polite/assertive live regions announce SSE stages, Math Tree traversal, Guided Tour steps, and Sonification state.
- **Native MathML:** Equations expose unhidden `<math>` MathML compatible with NVDA MathCAT and JAWS.
- **Full guide:** See `docs/NVDA_JAWS_GUIDE.md`.

### Manual Development Setup

#### Prerequisites
- Python **3.12** (`uv` or `venv`)
- Node.js **20+**
- **`ffmpeg`** on `PATH` (used by TTS chunk stitching)
- Groq API key(s) in `.env` (`GROQ_API_KEY` or comma-separated `GROQ_API_KEYS`)

#### 1. Backend (`127.0.0.1:8000`)
```bash
.venv\Scripts\python.exe -m uvicorn api.app.main:app --host 127.0.0.1 --port 8000
```

#### 2. Frontend (`127.0.0.1:3000`)
```bash
cd web
npm install
npm run build
npx next start -H 127.0.0.1 -p 3000
```

Open `http://127.0.0.1:3000`.

#### 3. Verification
```bash
.venv\Scripts\python.exe scripts/hardware_probe.py --benchmark
.venv\Scripts\python.exe -m pytest -q
cd web && npm run lint -- --quiet && npx tsc --noEmit && npm run test:a11y && npx playwright test tests/wcag_matrix.spec.ts
node scripts/capture_pitch_screenshots.mjs
```

---

## Key Backend Endpoints
- `GET /health`
- `POST /api/v1/analyze`
- `POST /api/v1/sessions/upload` · `POST /api/v1/sessions/demo/leph202` · `GET /api/v1/sessions/{id}/pages/{n}`
- `POST /api/v1/sessions/{id}/prefetch/{n}` · `DELETE /api/v1/sessions/{id}`
- `GET /api/v1/samples` · `POST /api/v1/samples/{sample_id}/analyze`
- `GET /api/v1/tts/voices` · `POST /api/v1/tts` · `GET /api/v1/tts/audio/{key}.mp3` · `POST /api/v1/tts/export-page`
- `POST /api/v1/tutor/narrate` · `POST /api/v1/tutor/narrate-page` · `POST /api/v1/tutor/ask` · `POST /api/v1/tutor/quiz` · `POST /api/v1/tutor/dictate-math`
- `POST /api/v1/stt/transcribe`
- `GET /api/v1/tactile/lan-ip` · `POST /api/v1/tactile/sync` · `GET /api/v1/tactile/{pair_code}`

---

## Privacy & Ephemeral Processing
Uploaded textbook files are processed in temporary session folders with automatic TTL expiry and explicit `DELETE /api/v1/sessions/{id}` cleanup. No student voice recordings or personal profiles are stored on the server.
