# STEMSense — Round 2 Demo Script (3.5–4.5 min) & PPT Outline

## Demo Video Script (`3–5 min`, `.mp4`, `< 100 MB`)

1. **0:00–0:35 — The Real Barrier**
   - Show an NCERT Class 12 Physics PDF (`leph202.pdf`, Page 3) in a normal PDF viewer.
   - Explain: screen readers skip diagrams entirely (`0/68` raw embedded images have semantic access across our 28-page NCERT benchmark) and flatten multi-term equations into confusing text.
2. **0:35–1:25 — Blind-First Reading & Guided Diagram Tour**
   - Open `http://127.0.0.1:3000` (loads directly on Wave Optics Page 3, lazy 19-page session).
   - Press **`5`** (no mouse!). Hear the heading, simplified teacher narration, and automatic intro → **Guided Tour** with **clock-face spatial overview** and **stereo audio cues**.
   - Show **`1` / `2` / `3`** stepping and **`I`** (*"Where am I?"* spoken status).
3. **1:25–2:05 — Interactive Equation Drill-Down + Voice Ask & Quiz**
   - Press **`7`** or step onto an equation → open **Step through equation (7)** (`Overview → LHS → RHS/fraction → symbols`).
   - Press **`4`** (**Ask**) → mic auto-activates immediately → ask a question by voice → closes cleanly and preserves place.
   - Press **`6`** (**Quiz**) → answer with **`1–4`** keys.
4. **2:05–2:50 — Low-Vision Profiles & Bilingual Hindi Support**
   - Press **`8`** to switch live to **Hindi** (spoken & rendered).
   - Open **`Menu (0)`** → demonstrate **`Dark Anti-Glare`** (auto-inverts white diagrams), **`Steady Reader`** (stationary reading band, zero jumping), and **`Focus Column`** (tunnel vision).
   - Briefly toggle **`R`** (**Reading Ruler**).
5. **2:50–3:35 — Phone Tour Remote (`/touch`) + Honest HCD Pivot**
   - Press **`P`**, scan the offline QR code on a phone (same Wi-Fi).
   - Show **Swipe Right / Left / Tap** walking through the diagram with haptic buzz + speech.
   - *Key judge moment:* Briefly share **why we pivoted away from freehand vibrotactile line-tracing** after blind-testing it ourselves (glass flatness & motor drift documented in CHI/ASSETS literature) to a reliable 1D swipe tour remote.
6. **3:35–4:15 — Offline Exports, Verification & Benchmark Proof**
   - Open **`T`** (**Study Tools**) → show **Pronunciation Dictionary**, **Dictate Math** (mic → LaTeX), **MP3 export**, **Offline Study Pack HTML**, and **Teacher Review JSON ticket**.
   - Show `reports/ncert_benchmark.md` (28 pages: 22 EN, 6 HI; 68 images; 328 structured regions extracted).

---

## 10-Slide PPT Outline
1. **Title**: STEMSense — Blind-First Bilingual STEM Textbook Reader (GHCI 27 · Track 2).
2. **Problem & Target Learner**: Blind & low-vision NCERT students lose diagrams, circuits, plots, and equations (`0%` visual access in standard PDFs).
3. **Solution Overview**: Single keyboard-first web workspace + paired phone tour remote.
4. **Core Features**: Guided Diagram Tour (clock-face spatial cues), Equation Drill-Down, Auto-Mic Voice Ask, Quiz, EN↔HI, 6 Low-Vision Profiles, Offline Exports.
5. **Human-Centered Design Pivot (Evidence!)**: Real eyes-closed tests revealed freehand glass tracing fails (matches CHI/ASSETS literature) → pivoted to 1D Swipe Tour Remote + Stationary Reading Band.
6. **System Architecture**: 300-DPI ingestion → layout detection → Groq VLM → 3-tier verification gate → Bilingual tutor → Neural TTS + Word alignment → Next.js 15 UI + `/touch` LAN sync.
7. **GenAI Models & Deterministic Guardrails**: `qwen/qwen3.8-27b` (vision), `openai/gpt-oss-120b` (repair/tutor), `whisper-large-v3-turbo` (STT), `orpheus:hannah` & `hi-IN-SwaraNeural` (TTS), guarded by `latex2mathml` + `sympy` + schema checks.
8. **Data Sources & Real NCERT Benchmark**: 5 real NCERT PDFs (EN + HI), 28 pages evaluated (`0%` baseline vs. `328` structured regions: `39` diagrams, `42` equations, `6` tables).
9. **Security, Privacy & Responsible AI**: Ephemeral session storage with TTL expiry, explicit session delete, zero student voice storage, human-in-the-loop Teacher Review JSON flag.
10. **Impact, Scalability & Next Steps**: Browser-only (zero ₹30,000+ hardware), offline Study Pack HTML/MP3 export, extensible to more Indian languages, liblouis Grade-2 Braille, and institutional deployment.
