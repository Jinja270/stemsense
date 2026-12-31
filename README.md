<p align="center">
  <img src="docs/images/banner.png" alt="STEMSense — Accessible STEM textbooks for blind learners (GHCI 27, Team Bolt)" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/Jinja270/stemsense/actions/workflows/ci.yml"><img src="https://github.com/Jinja270/stemsense/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://jinja270.github.io/stemsense/"><img src="https://img.shields.io/badge/Web_Demo-Try_Now-0B4D40?style=flat-square" alt="Web Demo" /></a>
  <a href="https://github.com/Jinja270/stemsense/releases"><img src="https://img.shields.io/badge/Windows_Installers-Teacher_%26_Student-10231E?style=flat-square" alt="Windows Installers" /></a>
</p>

**STEMSense** is a blind-first, multilingual STEM textbook reader built by **Team Bolt** for **AnitaB.org India GHCI 27 (Accessible Learning)**. It turns PDFs, scanned pages, and digital textbooks into checked speech, keyboard-navigable math trees, stereo wave sonification, and embosser-ready Braille — running locally on Windows with separate **Teacher** and **Student** editions.

> **Interactive web preview:** [jinja270.github.io/stemsense](https://jinja270.github.io/stemsense/) — client-side demo covering clock-face diagram tours, Math Tree + Nemeth Braille, stereo Web Audio sonification, and BANA Tactile SVG/`.BRF` export.

---

## System Architecture

Four decoupled layers keep reading, math verification, speech synthesis, and async class management resilient on CPU-only Windows machines.

<p align="center">
  <img src="docs/images/architecture.png" alt="STEMSense four-layer local system architecture: Accessible UI, Local API and SSE, Reading and Checks, Speech and Storage, plus cross-cutting Windows runtime rail" width="100%" />
</p>

---

## Reading & Verification Pipeline

AI reads complex layouts and drafts plain explanations; deterministic code checks equation syntax, symbolic equivalence, and diagram structure before anything is labeled verified.

<p align="center">
  <img src="docs/images/pipeline.png" alt="Five-stage STEMSense pipeline from Source Input through 300-DPI Crop, Vision Parse (qwen/qwen3.8-27b), Narration and Q&A (openai/gpt-oss-120b), and Math and Graph checks, splitting into Verified or Flagged output" width="100%" />
</p>

| Stage | Component | What It Does |
| --- | --- | --- |
| **01 · Input** | `PDF`, `EPUB`, `DOCX`, `PPTX`, `HTML`, scans | Stores uploads in an ephemeral local session (30-min TTL). |
| **02 · Crop** | `PyMuPDF` (300 DPI) + `DocLayout-YOLO ONNX` | Segments text, equations, tables, and figures with automatic PyMuPDF fallback when ONNX weights are absent. |
| **03 · Vision** | `qwen/qwen3.8-27b` (Groq, multi-key pool) | Parses dense formulas, matrices, tables, and labeled diagrams with retry backoff. |
| **04 · Tutor** | `openai/gpt-oss-120b` (fallback: `gpt-oss-20b`) | Generates plain-language teaching narration, clock-face diagram tours, Q&A answers, and quick checks. |
| **05 · Gate** | `latex2mathml` + `SymPy` + graph topology | Checks equation syntax, symbolic equivalence, dangling edges, and missing labels — flags uncertain items openly instead of guessing. |

---

## Benchmarks & Verification

### NCERT 28-Page Evaluation (EN + HI)

Evaluated across Class 10 Science/Vigyan Ch 11 (EN & HI), Class 12 Physics Ch 3 & Ch 10, and Class 12 Biology Ch 5 (`reports/ncert_benchmark.md`).

<p align="center">
  <img src="docs/images/ncert_benchmark.png" alt="NCERT 28-page evaluation: 0 of 68 images described by baseline PDF/OCR vs 328 structured regions recovered by STEMSense (216 text, 25 headers/other, 42 equations, 39 diagrams, 6 tables)" width="100%" />
</p>

### OpenStax 6-Chapter Benchmark & Offline CPU Speech Speed

42 pages across physics, calculus, chemistry, and biology (`reports/openstax_full_benchmark.md`), plus real-time factor (RTF) speech measurements on an Intel i9-13900H CPU (no GPU).

<p align="center">
  <img src="docs/images/openstax_and_tts.png" alt="OpenStax 6-chapter benchmark (453 blocks, 70 diagrams, 247 tour steps, 42/42 narrated, 0 crashes) and offline CPU TTS real-time factor chart (Supertonic 3 EN 0.349, HI 0.367, Kokoro-82M INT8 0.392 vs 1.00 live limit)" width="100%" />
</p>

### Automated Test Status

| Check | Result | Details |
| --- | --- | --- |
| **Backend (`pytest`)** | **314 passed** | `28` test modules in `tests/` (`.venv\Scripts\pytest.exe -q`) |
| **Frontend & A11y (`Playwright`)** | **12 spec files** | Covers WCAG 2.2 AA (`0` violations across 8 vision/accessibility profiles), keyboard-only flows, NVDA/JAWS mode, Math Tree/sonification, and LMS workflows (`web/tests/`) |
| **Streaming Latency (SSE)** | **3.08 s cold / <100 ms cached** | First `block_ready` event on OpenStax Wave Optics p. 3 (`13.31 s` total cold page) |
| **Code Quality** | **CI-enforced** | `eslint`, `tsc --noEmit`, and `next build` run on push/PR via `.github/workflows/ci.yml` |

---

## Screenshots

Captured at `1920×1080` against the running app (`node scripts/capture_pitch_screenshots.mjs`).

| Library Hub (6 OpenStax Chapters) | Wave Optics (Fig 3.4) & Guided Tour |
| --- | --- |
| ![Library Hub with 6 OpenStax STEM chapters](docs/screenshots/01_library_hub.png) | ![Wave Optics Figure 3.4 with Guided Tour](docs/screenshots/02_wave_optics_reader_tour.png) |
| **DC Circuits (Fig 10.20) Clock-Face Description** | **Math Tree Explorer & Nemeth Braille Strip** |
| ![DC Circuits Figure 10.20 clock-face description](docs/screenshots/03_dc_circuits_fig1020_grounded.png) | ![Interactive Math Tree Explorer with Nemeth Braille strip](docs/screenshots/04_math_tree_nemeth.png) |
| **Dark Anti-Glare Low-Vision Profile** | **BANA Tactile SVG & Braille Legend** |
| ![Dark Anti-Glare reading profile with inverted diagrams](docs/screenshots/05_dyslexia_dark_profiles.png) | ![Embosser-ready BANA Tactile SVG and Braille preview](docs/screenshots/06_tactile_svg_braille.png) |

---

## Core Capabilities

- **Dual Editions (Teacher & Student):** Separate desktop apps and installers backed by an async LMS (`api/app/routes_lms.py`) — classes, 6-character join codes, roster & bulk enrollment, timed quizzes, assignments, grading, CSV gradebook export, and async voice doubts (`SQLite` local storage with optional `Supabase` sync).
- **Multi-Format Reading & Search:** Opens `PDF`, `EPUB`, `DOCX`, `PPTX`, `HTML`, URLs, and textbook photos; anchors every block to a 300-DPI crop; indexes chapters locally with **SQLite FTS5** (`api/app/storage/db.py`).
- **Blind-First & Screen-Reader Controls:** Dedicated **Screen-Reader First Mode** for NVDA & JAWS (`docs/NVDA_JAWS_GUIDE.md`) remaps single-key shortcuts (`0–9`, `Space`, `/`, `M`, `U`, `S`, etc.) to `Alt+Shift+<key>`, disables conflicting auto-speech, applies `inert` background containment on open modals, and exposes native `<math>` MathML.
- **8 Vision & Reading Profiles + 400% Zoom Reflow:** `Standard (Paper)`, `Dark Anti-Glare` (auto-inverts diagrams), `Focus Column`, `Steady Reader`, `Low-Acuity Max Print`, `Color-Blind Safe & Open`, `Dyslexia & ADHD Focus`, and `Screen-Reader First`.
- **8 Indian Study & Voice Languages:** English, Hindi (`हिन्दी`), Tamil, Telugu, Malayalam, Bengali, Marathi, and Kannada.
- **Beyond Plain Speech:** Interactive **Math Tree Explorer** (Nemeth & UEB Braille output), **Web Audio Diagram Sonification** (left-to-right pitch/pan sweep), embosser-ready **BANA Tactile SVG** (Letter/A4 swell paper), ASCII `.brf` export, downloadable MP3 page audio, and `Dictate Math` (`whisper-large-v3-turbo` STT).

---

## Windows Installers & Automatic Speech Selection

Both editions ship as per-user Inno Setup Windows installers (`packaging/stemsense_teacher.iss` and `packaging/stemsense_student.iss`) with zero admin password required and no popup console windows. On setup, `scripts/hardware_probe.py` checks AVX2 support, RAM, and free disk space to choose the right speech tier automatically:

<p align="center">
  <img src="docs/images/hardware_tiers.png" alt="Automatic CPU speech tier selection diagram (generated via Napkin AI): Tier 1 AVX2 laptops run offline Supertonic 3 ONNX or Kokoro-82M INT8; Tier 2 standard PCs use Groq Orpheus + Edge Neural; Tier 3 older non-AVX2 labs fall back to browser Web Speech" width="100%" />
</p>

| Installer / Launcher | Edition | Ports | Size |
| --- | --- | --- | --- |
| `STEMSense-Teacher-Setup.exe` / `Launch_STEMSense_Teacher.bat` | Teacher LMS Console (`--lan` enabled for class access) | Web `:3000` · API `:8000` | `24.44 MB` |
| `STEMSense-Student-Setup.exe` / `Launch_STEMSense_Student.bat` | Student Reader & LMS (`127.0.0.1` default) | Web `:3001` · API `:8001` | `24.44 MB` |
| `Install_STEMSense.bat` → `scripts/install_windows.ps1` | Scripted bootstrap (`-DryRun`, `-CheckOnly`, `-SkipKokoro`, `-ForceKokoro`) | — | — |

### Speech Fallback Chain (`api/app/tts/`)
1. **Supertonic 3 ONNX** (`44.1 kHz`, 10 voices `F1–F5` / `M1–M5`, `0.75–2.0×` speed, EN `0.349` RTF / HI `0.367` RTF)
2. **Kokoro-82M INT8** (secondary offline fallback, `24 kHz`, `0.392` RTF)
3. **Groq Orpheus** (`canopylabs/orpheus-v1-english`, English only with circuit breaker)
4. **Edge Neural** (`edge-tts`, default for `TA`, `TE`, `ML`, `BN`, `MR`, `KN`)
5. **Browser Web Speech API** (zero-download fallback for older non-AVX2 PCs)

---

## Local Development Setup

### Prerequisites
- Python **3.12** (`venv` or `uv`)
- Node.js **20+**
- **`ffmpeg`** on `PATH` (for TTS chunk stitching)
- Optional `.env` copied from `.env.example` (set `GROQ_API_KEY` or `GROQ_API_KEYS` to call Groq directly, and optional `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for cloud LMS sync)

### Run Backend & Frontend
```bash
# Backend (Teacher / combined mode on :8000)
.venv\Scripts\python.exe -m uvicorn api.app.main:app --host 127.0.0.1 --port 8000

# Frontend (:3000)
cd web
npm install
npm run build
npx next start -H 127.0.0.1 -p 3000
```

Or double-click `Launch_STEMSense_Teacher.bat` (`:3000` / `:8000`) or `Launch_STEMSense_Student.bat` (`:3001` / `:8001`). Use `--console` for logs or `--print-browser` to inspect the detected browser binary.

### Verification Commands
```bash
.venv\Scripts\python.exe scripts/hardware_probe.py --benchmark
.venv\Scripts\python.exe -m pytest -q
cd web && npm run lint -- --quiet && npx tsc --noEmit && npm run test:a11y && npx playwright test tests/wcag_matrix.spec.ts
```

---

## Key API Endpoints

| Group | Routes |
| --- | --- |
| **Core & Sessions** (`api/app/main.py`) | `GET /health`, `POST /api/v1/analyze`, `POST /api/v1/sessions/upload`, `POST /api/v1/sessions/demo/leph202`, `GET /api/v1/sessions/{id}/pages/{n}`, `POST /api/v1/sessions/{id}/pages/{n}/analyze-stream` (SSE), `POST /api/v1/sessions/{id}/prefetch/{n}`, `DELETE /api/v1/sessions/{id}`, `GET /api/v1/samples`, `POST /api/v1/samples/{sample_id}/analyze`, `GET /api/v1/crops/{session_id}/{filename}` |
| **Tutor, STT & TTS** (`api/app/main.py`) | `POST /api/v1/tutor/narrate`, `POST /api/v1/tutor/narrate-page`, `POST /api/v1/tutor/ask`, `POST /api/v1/tutor/quiz`, `POST /api/v1/tutor/dictate-math`, `POST /api/v1/stt/transcribe`, `GET /api/v1/tts/voices`, `POST /api/v1/tts`, `GET /api/v1/tts/audio/{key}.{mp3,wav}`, `POST /api/v1/tts/export-page` |
| **Async LMS** (`api/app/routes_lms.py`) | `GET /api/v1/edition`, `GET/PUT /api/v1/profile`, `GET/POST /api/v1/classes`, `POST /api/v1/classes/by-code/{code}/join`, `GET/POST/DELETE /api/v1/classes/{id}/roster`, `GET/POST/PUT/DELETE /api/v1/classes/{id}/quizzes`, `POST /api/v1/quizzes/{id}/submit`, `GET/POST/DELETE /api/v1/classes/{id}/assignments`, `POST /api/v1/assignments/{id}/submit`, `GET /api/v1/classes/{id}/gradebook[.csv]`, `GET/POST /api/v1/classes/{id}/doubts`, `POST /api/v1/doubts/audio`, `POST /api/v1/doubts/{id}/reply` |
| **Braille, Import & FTS5** (`api/app/routes_parity.py`) | `POST /api/v1/accessibility/math/convert`, `GET/POST /api/v1/accessibility/braille-display/*`, `POST /api/v1/accessibility/export-brf`, `POST /api/v1/accessibility/tactile-svg`, `POST /api/v1/sessions/import-{file,url,html}`, `GET /api/v1/search`, `POST /api/v1/search/index`, `GET /api/v1/library/catalog`, `GET/POST/PATCH/DELETE /api/v1/annotations`, `POST /api/v1/auth/{register,login,logout}` |

---

## Privacy & Ephemeral Processing

- Temporary uploaded files and page crops auto-expire after **30 minutes** (`SESSION_TTL_SECONDS = 1800`) and can be removed immediately with `DELETE /api/v1/sessions/{id}`.
- Parsing, math checks, FTS5 search, and local speech run on the PC; cloud vision extraction and optional Supabase sync are opt-in.
- The backend binds to `127.0.0.1` by default on Student edition; Teacher edition passes `--lan` so enrolled students on the local network can reach the async LMS API.

---

## Open-License Content & Attribution

- **OpenStax STEM Collection** (`data/openstax_chapters/`, 6 chapters × 7 pages): *Wave Optics*, *DC Circuits*, *Quantum Mechanics*, *Calculus Integrals*, *Chem VSEPR & Phase*, *Bio Central Dogma* — free at [openstax.org](https://openstax.org) (**CC BY-NC-SA 4.0**).
- **NCERT benchmark PDFs** are evaluated locally and **not redistributed** in this repository.
- Open-source ONNX speech & layout models (**Supertonic 3**, **Kokoro-82M INT8**, **DocLayout-YOLO**).
- Hardware Speech Tiers flowchart generated via **Napkin AI**; architecture, pipeline, and benchmark visuals rendered in STEMSense's flat print palette.
