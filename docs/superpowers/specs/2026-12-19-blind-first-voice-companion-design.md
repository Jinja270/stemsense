# STEMSense — Blind-First Voice Study Companion Design

**Date:** 2026-12-19
**Selected Approach:** Approach A (Zero-Mouse Voice Study Companion) + light slice of Approach B (Earcons & Diagram/Plot Sonification)

## Intent & Why
Turn STEMSense from a passive one-way PDF reader into a lively, genuinely blind-friendly STEM study companion that students can operate **100% without a mouse**, listen to without falling asleep, hear spatial/trend structure in diagrams, and actually converse with and test themselves against.

## Goals
1. **100% mouse-free keyboard OS:** Every action reachable by single-key shortcuts, a fuzzy-searchable Command Palette (`/` or `Ctrl+K`), and an audio shortcut guide (`?`).
2. **Ear-first orientation & sonification:** Zero-dependency Web Audio earcons (page loaded, diagram ahead, equation, stereo-panned node tick, quiz right/wrong, end of page) plus pitch-sweep / stereo-loop sonification (`S`) for plots, circuits, and diagrams.
3. **Interactive study loop ("Talk Back to Your Textbook"):**
   - **Ask the Page (`A`):** Type or record a spoken question (transcribed via Groq `whisper-large-v3-turbo`), answered in 2–4 crisp grounded spoken sentences by `openai/gpt-oss-120b`.
   - **Quick Check (`Q`):** 2 grounded spoken multiple-choice questions per page with `1–4` / Arrow-key answering, instant chime feedback, and plain-language explanations.
4. **Livelier narration:** Rewrite the tutor prompt from flat summaries into punchy, conversational teacher beats (short sentences, vivid analogies, natural rhetorical rhythm). Keep zero-cap reliable playback (skipping exhausted Orpheus automatically via existing circuit breaker).

## Non-Goals
- Native Android app (still deferred).
- Replacing `Reading View` / `Original Page` dual layout or Cartographic Plate & Gazetteer tokens.
- Requiring any new paid third-party API key.

## Constraints
- Reuse existing Groq key (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `whisper-large-v3-turbo`).
- Preserve existing `edge-tts` EN/HI voices + Orpheus circuit breaker; explore local `kokoro-onnx` only if lightweight and clean.
- Strict WCAG/ARIA compliance, dual-theme parity (`paper` + `contrast`), 0px sharp corners, zero drop shadows, no eyebrow/kicker labels.
- Shortcuts must never fire inside form inputs or hijack OS/browser chords (except `Ctrl+K`).

## Approaches Considered
- **A + light B (Picked):** Full keyboard OS + Command Palette + Ask the Page (mic/text) + Quick Check quiz + Web Audio earcons/sonification + livelier teacher script. Solves all three user complaints with existing Groq models.
- **B only (Spatial Audio Lab):** Great for plots/circuits, weaker for prose-only textbook pages.
- **C (Lean cleanup):** Fixes shortcuts and TTS, but stays a passive one-way reader.

## Implementation Scope
- **Backend:** `api/app/tutor/companion.py` (`ask_page_async`, `generate_quiz_async`), `POST /api/v1/tutor/ask`, `POST /api/v1/tutor/quiz`, `POST /api/v1/stt/transcribe`, livelier prompt in `api/app/tutor/narrator.py`, plus pytest coverage.
- **Frontend:** `web/src/lib/audioCues.ts` (earcons + plot/circuit sonification), `web/src/components/CommandPalette.tsx` (`/` & `Ctrl+K` + `?` shortcut guide), `web/src/components/StudyDialogs.tsx` (**Ask the Page** with push-to-talk Whisper mic + **Quick Check** quiz), full keyboard OS & `aria-live` announcements in `WorkspaceShell.tsx`.
