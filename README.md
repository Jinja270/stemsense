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

## Generative AI Architecture & Prompts

GenAI is the core engine that turns dense visual STEM pages into accurate, screen-reader-ready teaching material. Every model call is paired with strict JSON schemas, cross-checks against the PDF's own coordinate/text layer, and deterministic offline fallbacks.

### Model Roster & Routing

| Task | Primary Model | Fallback / Secondary | Runtime Parameters | Source |
| --- | --- | --- | --- | --- |
| **Multimodal Page Extraction** (diagrams, tables, equations, text) | `qwen/qwen3.8-27b` (Groq) | Retry + multi-key pool rotation | Up to 3 images (`<= 15 MiB` PNG guard), strict JSON | `api/app/extract/groq_client.py` |
| **Pass-2 Completeness Audit & JSON Repair** | `openai/gpt-oss-120b` (Groq) | `llama-3.3-70b-versatile` | Strict `json_schema` mode (`additionalProperties: false`) | `api/app/extract/groq_client.py` |
| **Whole-Page Narration & Guided Diagram Tour** | `openai/gpt-oss-120b` (Groq) | `openai/gpt-oss-20b` | `max_tokens=3800`, `timeout=32s`, schema v6 cache | `api/app/tutor/narrator.py` |
| **Ask the Page (Grounded Q&A)** | `openai/gpt-oss-120b` (Groq) | `openai/gpt-oss-20b` | `temperature=0.4`, `max_tokens=1600`, `reasoning_effort="low"` | `api/app/tutor/companion.py` |
| **Quick Check Quizzes (MCQ)** | `openai/gpt-oss-120b` (Groq) | `openai/gpt-oss-20b` | `temperature=0.45`, `max_tokens=2000`, `reasoning_effort="low"` | `api/app/tutor/companion.py` |
| **Voice Questions & Dictate Math (STT)** | `whisper-large-v3-turbo` (Groq) | Offline graceful fallback | Push-to-talk audio transcription | `api/app/main.py` |
| **Expressive Cloud Speech** | `canopylabs/orpheus-v1-english` (Groq) | Local ONNX / Edge Neural | English-only, circuit breaker on 429 | `api/app/tts/engine.py` |
| **Local On-Device ML (Non-LLM)** | `DocLayout-YOLO ONNX` · `Supertonic 3 ONNX` | `PyMuPDF` · `Kokoro-82M INT8` | Runs 100% locally on CPU | `api/app/ingest/`, `api/app/tts/` |

### Two-Pass Multimodal Extraction Prompts (`api/app/extract/prompts.py`)

Both passes share a lossless JSON-only system prompt:

```text
You are STEMSense, a lossless scientific & NCERT textbook accessibility extractor.
You receive normalized 300-DPI textbook images and return strictly valid JSON matching the requested schema.
Rules:
1. Never hallucinate labels, numbers, units, or arrowheads not present in the image.
2. Preserve subscripts, superscripts, Greek symbols, units, and Devanagari/English text accurately.
3. Output ONLY a single valid JSON object (no markdown fences, no commentary).
```

- **Pass 1 (Dual-image extraction):** Sends **Image 1** (full normalized page for surrounding caption/context) and **Image 2** (high-resolution 300-DPI region crop) with modality-specific JSON schemas:
  - **`diagram` (`DiagramData`):** Extracts `diagram_type` (`flowchart` | `biology_diagram` | `circuit` | `plot` | `other`), `nodes[]`, `edges[]`, `components[]`, `connections[]`, `axes[]`, `curves[]`, `key_trends[]`, `labels[]`, and bilingual `summary_en` / `summary_hi`.
    - *Mandatory PDF Text & Coordinate Inventory:* Injects up to 40 verbatim text labels extracted from the PDF with normalized `(x, y)` coordinates in `[0, 1]` so the vision model cannot miss or invent labels.
    - *Direction cross-check:* If an equation is printed inside a figure (e.g., Kirchhoff's junction rule `I1 + I2 + I4 + I5 = I3 + I6`), every arrow direction must agree with the equation.
    - *Non-diagram bailout:* If a crop only contains prose, an inline equation fragment, or decorative ink, the model is instructed to return empty arrays and `""` summaries instead of fabricating a figure from the caption.
    - *Benetech DIAGRAM Center / NCAM description order:* Overall silhouette first → exact spatial anchors (clock-face / compass positions, line styles, arrowhead directions) → single concrete scientific relationship.
  - **`table` (`TableData`):** Rectangular `headers` + `rows` (repeating spanned cells so column counts match strictly), `notes[]`, and bilingual summaries.
  - **`equation` (`EquationData`):** Raw `latex` (no `$$` wrappers), `domain` (`algebraic_calculus` | `derivation_steps` | `physics_units` | `chemical_equation` | `other`), multi-step `steps[]`, and screen-reader-ready `spoken_en` / `spoken_hi` with zero LaTeX backslashes.
  - **`text`:** Faithful transcription preserving quantities, units, and headings, plus paired English/Hindi (`Devanagari`) translation.
- **Pass 2 (Completeness audit):** Re-attaches the high-resolution `region_crop_png` alongside the Pass-1 JSON and asks the model to patch any omitted node labels, resistor/voltage values, negative signs, subscripts, arrowheads, table rows/columns, or derivation steps while returning the complete schema-valid JSON.

### Coordinated Whole-Page Tutor & Guided Tour Prompt (`api/app/tutor/narrator.py`)

Rather than narrating each block in isolation (which causes repetitive intros and re-defined terms), STEMSense sends **all readable blocks on the page in reading order in a single coordinated prompt** across 8 supported languages (`en`, `hi`, `ta`, `te`, `ml`, `bn`, `mr`, `kn`) and 3 depth modes (`brief`, `teach`, `deep`):

- **Voice & persona:** Calm, crisp private science tutor (*3Blue1Brown tone — zero fake hype*). Explicitly bans clichés (`"Welcome to"`, `"Let's dive in"`, `"fascinating"`, `"magical"`, `"Great question"`, `"Sure!"`, `"Here is"`).
- **Continuity across the page:** Reads as one continuous lesson; defines each STEM term in `glossary` **only on the first block that introduces it** (0–3 items per block).
- **Role-specific spoken lengths (`teach` mode):** Prose `30–75` words, diagrams `55–95` words, equations `50–90` words (plain idea first → spoken formula → units → cause/effect), tables `40–80` words.
- **Eyes-Closed Mental-Canvas rule:** Applies domain templates for *Optics* (principal axis → lens/mirror → ray traces → image), *Circuits* (clockwise from battery `+`), *Plots* (axes/units → start → curve shape → intercepts), *Free-body* (central object → clock-face force arrows), and *Biology* (outer boundary inward). Never invents symbols or substitutes generic textbook analogies.
- **Drawing-Order Guided Diagram Tour:** For every `diagram` block, generates **3–5 connected `tour_steps`** (`title <= 6 words`, `narration 24–48 words`) that build the figure stroke-by-stroke inside the listener's mind — Step 1 sets the outer frame, each subsequent step physically attaches to the previous part, and the final step states the scientific relationship.
- **Strict JSON output:**
  ```json
  {
    "blocks": {
      "<block_id>": {
        "narration": "plain spoken text (no markdown, no LaTeX backslashes)",
        "key_concept": "<=18 words",
        "glossary": [{ "term": "...", "simple_meaning": "..." }],
        "tour_steps": [{ "title": "...", "narration": "..." }]
      }
    }
  }
  ```

### Interactive Companion Prompts (`api/app/tutor/companion.py`)

- **Ask the Page (`POST /api/v1/tutor/ask`):** Takes the active page digest (up to 4,000 chars), current listening block (up to 1,200 chars), and the student's typed or voice-transcribed question.
  - Rules: Answer immediately in **2–4 short spoken sentences (40–85 words)**; stay grounded in the page (and clearly bridge if asked beyond it); treat numbered headings like `10.2` as *Section 10.2* (never page numbers); return JSON `{"answer": "...", "follow_up_hint": "<=14 words"}`.
- **Quick Check Quiz (`POST /api/v1/tutor/quiz`):** Generates **1–3 grounded conceptual MCQs** (testing *why/how/cause-effect*, not rote page numbers).
  - Rules: Exactly **4 short spoken options** (`<= 10 words` each, no `A/B/C/D` prefix), integer `correct_index` (`0–3`), 1–2 sentence encouraging spoken `explanation`, plain text only (no markdown or LaTeX backslashes).

### Reliability, Guardrails & Multi-Key Resilience

- **Strict Schema & Repair:** `_prepare_strict_json_schema()` injects `additionalProperties: false` and marks every object property required. Responses strip `<think>...</think>` reasoning blocks and markdown code fences before Pydantic validation. Malformed Pass-1 JSON triggers `GroqClient.repair_json()` (`openai/gpt-oss-120b` → `llama-3.3-70b-versatile`).
- **Deterministic Verification Gate:** Equations pass `latex2mathml` syntax parsing and `SymPy` checks; diagrams are checked for dangling edges and missing labels. Uncertain outputs are visibly flagged rather than silently marked verified.
- **Groq Key Pool & Cloud Proxy (`api/app/groq_pool.py`):** Supports comma-separated `GROQ_API_KEYS` with round-robin selection and per-`(key, model)` cooldown tracking (auth `401` / `model_terms_required` = `3600s`, timeout = `20s`, dynamic parsing of Groq `try again in ...` retry windows). If no local key is set, requests can route through the optional `supabase/functions/groq-proxy` Edge Function.
- **Image Size Guard & Graceful Offline Fallbacks:** `encode_image_data_url()` enforces a `15 MiB` PNG payload cap with progressive `0.85×` Lanczos downscaling only when needed. If all LLM keys are absent or cooling down, deterministic fallbacks keep the app usable: `_build_deterministic_tour_steps()`, `_deterministic_study_notes()`, verbatim short headings, and prewarmed OpenStax lesson caches (`narrations_{en,hi}.json`).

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
