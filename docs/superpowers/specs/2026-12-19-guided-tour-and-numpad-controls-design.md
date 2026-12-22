# Guided Diagram Tour & Numpad-First Controls — Design Doc

Date: 2026-12-19
Status: Draft — awaiting user approval
Size: Small-to-medium feature change (no new services or dependencies)

## Intent & Why
Blind and low-vision students using STEMSense reported three friction points during live testing:
1. **Shortcut overload:** 25 scattered letter/symbol keys (`A, Q, S, J, K, R, E, C, D, M, T, G, O, B, L, V, X, W, H, Z, N, [, ], /, ?`) are hard to remember and find by touch.
2. **Per-node LLM lag:** Stepping down through diagram nodes fired a separate `/api/v1/tutor/narrate` LLM call on landing, with no pre-generation or debounce.
3. **Raw JSON tree UX:** Displaying 18 items like `00 Overview · biology diagram`, `03 n1 · Point Source — origin`, `07 Connections` forces a blind student to guess where facts live instead of hearing a clear, connected explanation.

## Goals
- Replace the default 18-item node tree with a **continuous Guided Audio Tour** of 3–5 pre-written, spatially-locked steps per diagram (`Step 1 of 4` → `Step 4 of 4`).
- Pre-generate all `tour_steps` inside the **existing single whole-page call** (`narrate_page_async`) — zero extra Groq calls per diagram, instant Back/Repeat/Next stepping.
- Consolidate primary controls onto **`0–9` (identical on both Numpad and top number row)** plus tactile anchors **`Space`** and **`Esc`** (and keep `ArrowLeft`/`ArrowRight` as simple Back/Next inside dialogs/tours).
- Keep the verified JSON scene graph accessible inside a collapsed `"Inspect extracted parts"` disclosure for sighted reviewers/GHCI judges.

## Non-Goals & Anti-Goals
- **Non-goal:** Removing the backend JSON scene graph or deterministic verification pipeline (`schemas.py`, `verify/`).
- **Non-goal:** Changing Ask, Quiz, TTS synthesis, or PDF extraction logic beyond passing `tour_steps` through and updating hotkey hints.
- **Anti-goal:** Pausing blindly inside a diagram and forcing keypresses just to hear the next part.
- **Anti-goal:** Firing an LLM call when a student steps through tour steps.
- **Anti-goal:** Showing raw developer metadata (`biology diagram`, `origin`, `n1 · ...`) as the primary student-facing copy.

## Constraints
- Single Groq whole-page call (`narrate_page_async`) must stay within `_PAGE_LESSON_MAX_TOKENS` (bump gently if needed, e.g., `3200 → 3800`).
- Dual-theme `paper` + `contrast`, 0px sharp corners, zero drop shadows (`DESIGN.md`).
- Zero-mouse keyboard operability with `aria-live` announcements and WAI-ARIA dialog focus handling.
- In modal contexts (`AskPageDialog`, `QuizDialog`, `CommandPalette`, `JumpPageDialog`), modal keys take precedence (`1–4` answer Quiz; typing in an `<input>`/`<textarea>`/`<select>` never triggers global `0–9` shortcuts).
- Bilingual English and Hindi (`en` / `hi`).

## Approaches Considered
- **Approach A (Chosen):** Pre-generated `tour_steps` inside `narrate_page_async` + continuous Guided Tour right panel + unified `0–9` number-key map (`Numpad0–9` and `Digit0–9`). Zero extra Groq calls, instant step switching, guaranteed cross-step continuity, one compact key zone.
- **Approach B (Rejected):** Separate `/api/v1/tutor/diagram-tour` endpoint + keep all 25 letter shortcuts silently. Adds an extra LLM call per diagram (higher rate-limit risk) and maintains two overlapping shortcut systems.
- **Approach C (Rejected):** Single paragraph per diagram with no steps. Simplest, but removes the ability to replay a specific part of a complex circuit/plot and weakens the Round 2 accessible-diagram differentiator.

## Chosen Design

### 1. Backend: `tour_steps` in `api/app/tutor/narrator.py`
- Bump `_CACHE_SCHEMA_VERSION` from `3` to `4` so cached pages regenerate with `tour_steps`.
- Add `TourStep` model (`title: str <= 60 chars`, `narration: str`) and `tour_steps: list[dict[str, str]] = field(default_factory=list)` on `NarrationResult` and its `to_dict()` payload.
- Update `_build_page_lesson_messages()` so for every `diagram` block (and optionally multi-row `table` if simple — builder call: focus on `diagram` first, leave `table`/`equation` clean unless helpful), the single whole-page JSON returns:
  - `narration`: 2–3 sentence overview painting the big picture first.
  - `tour_steps`: **3 to 5 ordered, connected steps** (`1–2` short sentences each, 18–35 words), flowing continuously from the previous step with spatial lock preserved. No `"Here you see"` / `"This diagram shows"` restarts on step 2+.
- Increase `_PAGE_LESSON_MAX_TOKENS` from `3200` to `3800` so pages with 2–3 diagrams never truncate JSON.
- Update `_read_page_cache()` / `_write_page_cache()` and `_read_cache()` / `_write_cache()` to persist and restore `tour_steps`.
- Fallback: if a diagram has no LLM `tour_steps` (e.g., offline fallback or missing in partial response), synthesize deterministic plain-language steps from `diagram.nodes` / `components` / `connections` / `key_trends` (never raw IDs like `n1 · origin`).

### 2. Types & Client: `web/src/types/stemsense.ts`, `web/src/lib/tutorClient.ts`
- Add `export interface TutorTourStep { title: string; narration: string; }` and optional `tour_steps?: TutorTourStep[]` on `TutorNarrationResponse`.
- Preserve `tour_steps` when normalizing responses in `fetchTutorNarration()` and `fetchPageTutorNarrations()`.

### 3. Guided Tour Playback: `web/src/components/WorkspaceShell.tsx`
- When continuous playback lands on a diagram that has `tour_steps` (`>= 1`):
  - Play the overview (`narration`) first, then automatically advance through `tour_steps[0]`, `tour_steps[1]`, ..., `tour_steps[n-1]` without waiting for keypresses.
  - Each step plays immediately from the pre-generated text (zero LLM wait) and updates `activeTourStepIndex` so the right-hand Guided Tour card highlights the active step live.
  - Pre-warm the next tour step's TTS audio in the background while the current step plays (`synthesizeSpeech`), so step transitions feel seamless.
  - After the final step finishes, continue straight to the next block on the page.
  - Note: default `autoPauseDiagrams` to `false` (continuous guided tour by default), keeping a subtle toggle for users who still want manual pause at diagrams.
- When user presses `1` (Previous), `2` (Repeat), or `3` (Next) **while inside a diagram tour**:
  - `1`: step back to the previous tour step (or previous block if on step 0 / overview).
  - `2`: repeat the current tour step immediately from cache.
  - `3`: jump forward to the next tour step (or next block if on the last step).
- Pressing `Esc` during a diagram tour stops or skips cleanly out of the tour.

### 4. Right Panel UI: `web/src/components/DiagramInspectorPanel.tsx`
- Replace the default 18-row `Explanation Nodes` tree with a clean **Guided Tour** card:
  - Header: figure title + verification badge + `Step X of N` counter + figure jump chips (deduplicate duplicate chip labels like `Fig 10.1 / Fig 10.1` cleanly, e.g., `Fig 10.1a`, `Fig 10.1b`).
  - Optional figure crop thumbnail with zoom & invert controls (kept compact).
  - Ordered list of the 3–5 tour steps (`1`, `2`, `3`, `4` — zero-based `00..17` developer numbering removed), active step clearly highlighted with left accent border and `aria-current="step"`. Clicking any step plays it instantly.
  - Bottom hint: `1 Prev · 2 Repeat · 3 Next · 5 Play/Pause · Esc Exit`.
- Add a collapsed `<details>` / button toggle labeled **`Inspect extracted parts (N)`** that reveals the existing accessible WAI-ARIA semantic tree on demand for sighted judges/reviewers — never shown by default and never triggers slow per-node LLM calls on click.

### 5. Unified `0–9` Number-Key Map: `web/src/components/WorkspaceShell.tsx`, `CommandPalette.tsx`, `ReaderDock.tsx`, `StudyDialogs.tsx`
Match both `DigitN` and `NumpadN` via `e.code` (ignoring when typing in inputs or holding `Ctrl`/`Meta`/`Alt`):

| Key (`Digit` / `Numpad`) | Action |
|---|---|
| `Space` / `5` | Play or Pause (`5` sits on the numpad tactile bump) |
| `1` | Previous block (or previous tour step inside a diagram) |
| `2` | Repeat current block (or current tour step) |
| `3` | Next block (or next tour step inside a diagram) |
| `4` | Ask This Page (voice or type) |
| `6` | Quick Check Quiz (`1–4` answer inside Quiz modal) |
| `7` | Jump to next Diagram / Figure |
| `8` | Switch Language (English / Hindi) |
| `9` | Next Page (`Shift+9` = Previous Page) |
| `0` | Open & speak Help / Command Menu (lists every key aloud) |
| `Esc` | Close modal / Stop playback / Skip out of diagram tour |

- Update button labels, top shortcut strip, `CommandPalette.tsx` help guide, and spoken welcome/help text to advertise **only** this compact `0–9` + `Space`/`Esc` map (removing the 25 scattered letter shortcuts from the global listener and UI hints).
- Keep secondary controls (Sonify sound cue, Voice, Speed, Teach/Verbatim toggle, Theme, Zoom, Samples, Upload, Earcons) cleanly reachable via the `0` menu and top/dock buttons without competing for letter keys.

## Left to Builder
- Exact wording of Hindi (`hi`) button labels and spoken help summary matching existing terminology.
- Deduplicating identical `Fig 10.1` chip labels in `DiagramInspectorPanel.tsx` (e.g., append index suffix when two chips share a label).
- Unit tests covering: `tour_steps` serialization/caching & deterministic fallback in `tests/test_tutor.py`; `0–9` Numpad/Digit mapping check; `cd web && npm run build`; live end-to-end verification on `leph202.pdf` page 3.
