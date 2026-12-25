# STEMSense — NVDA & JAWS Screen-Reader Guide

STEMSense is engineered to work cleanly with **NVDA 2024+ (with MathCAT)** and **JAWS 2024+** on Windows. Enable **Screen-Reader First (NVDA / JAWS)** mode to eliminate Browse Mode shortcut collisions and prevent automatic Kokoro neural speech from talking over your screen reader.

## 1. Enabling Screen-Reader First Mode

1. Open STEMSense in Chrome or Edge.
2. Press `Tab` once to reach **Skip to Textbook Reader**.
3. Press `Tab` once more to reach **Screen-Reader First (NVDA / JAWS): OFF** (present on both Library Hub and Reader).
4. Press `Enter` or `Space` to toggle it **ON**. Your choice persists automatically in `localStorage`.

When **Screen-Reader First** mode is **ON**:
- All colliding single-key shortcuts (`1–9`, `0`, `/`, `E`, `M`, `U`, `V`, `S`, `H`, `B`, `F`, `L`, `T`, `G`, `I`, `D`, `R`, `Space`) are completely suppressed so NVDA/JAWS Browse Mode navigation (`H` headings, `B` buttons, `F` forms, `T` tables, `L` lists, `G` graphics, arrow keys) works natively.
- Automatic Kokoro speech-on-page-load and speech-on-focus are **disabled**. Start Kokoro narration explicitly anytime with `Alt+Shift+5` or the **Read Page** button.
- Live milestones (page loads, SSE stage updates, block changes, Guided Tour steps, Math Tree traversal, sonification state, and errors) are announced via two persistent `.sr-only` live regions (`role="status"` polite and `role="alert"` assertive).

## 2. Shortcut Map (`Alt+Shift` in Screen-Reader First Mode)

STEMSense never uses `Insert+` or `CapsLock+`.

| Action | Standard Mode | Screen-Reader First Mode |
| --- | --- | --- |
| Read / Pause / Resume (Kokoro) | `Space` or `5` | `Alt+Shift+5` |
| Previous section / tour step | `1` | `Alt+Shift+1` |
| Repeat section / tour step | `2` | `Alt+Shift+2` |
| Next section / tour step | `3` | `Alt+Shift+3` |
| Ask This Page dialog | `4` | `Alt+Shift+4` |
| Quick Check Quiz dialog | `6` | `Alt+Shift+6` |
| Jump to next diagram | `7` | `Alt+Shift+7` |
| Switch English / Hindi | `8` | `Alt+Shift+8` |
| Next / Previous book page | `9` / `Shift+9` | `Alt+Shift+9` (next) |
| Help Menu & Spoken Key Guide | `0` | `Alt+Shift+0` |
| Explore Math Tree (on equation) | `E` | `Alt+Shift+E` |
| Library Search / Voice Search | `/` / `M` | `Alt+Shift+/` / `Alt+Shift+M` |
| Upload PDF / Open Parity Suite | `U` / `S` | `Alt+Shift+U` / `Alt+Shift+S` |
| Return to Library Hub | `H` | `Alt+Shift+H` |
| Where Am I? / Bookmark / Dict. | `I` / `B` / `D` | `Alt+Shift+I` / `Alt+Shift+B` / `Alt+Shift+D` |
| Reading Ruler / Study Tools / Voice | `R` / `T` / `V` | `Alt+Shift+R` / `Alt+Shift+T` / `Alt+Shift+V` |
| Cycle Landmark Regions | `F6` / `Shift+F6` | `F6` / `Shift+F6` |
| Close open dialog / Stop sonify | `Esc` | `Esc` |

## 3. Browse Mode vs. Focus Mode Behavior

- **Reading textbook pages (Browse Mode):** Keep NVDA/JAWS in Browse Mode to move naturally with arrow keys, headings (`H`), tables (`T`), landmarks (`D` / `R`), and equations.
- **Native MathML:** Every equation renders semantic `<math>` inside `.katex-mathml` (visual `.katex-html` has `aria-hidden="true"`). NVDA with **MathCAT** and JAWS 2024+ read fractions, superscripts, Greek letters, and operators natively.
- **Interactive controls (Focus Mode):** Entering the **Math Tree Explorer** (`Alt+Shift+E`), **Ask**, **Quiz**, **Study Tools**, or **Braille & Export** modal traps keyboard focus and applies both `inert` and `aria-hidden="true"` to the background app shell (`<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`). Your virtual cursor cannot arrow out into background content until you press `Esc` or close the dialog.
- **Math Tree Explorer:** Uses `↓` (into term), `↑` (parent), `←` / `→` (siblings), `Home` (full equation), `Space` (explicit Kokoro readout), and `Esc` (close and restore focus).

## 4. Manual Verification Checklist

- [ ] **Toggle reachability:** From page load, `Tab` lands on *Skip to Textbook Reader*, then *Screen-Reader First (NVDA / JAWS)* on both Library Hub and Reader.
- [ ] **No auto-speech:** With Screen-Reader First ON, reload and navigate Library/Reader — Kokoro stays silent unless Play or `Alt+Shift+5` is pressed.
- [ ] **Browse Mode keys intact:** With Screen-Reader First ON, press `H`, `B`, `F`, `T`, `G`, `L`, `1–9`, and `/` — NVDA/JAWS perform native Browse Mode jumps instead of triggering STEMSense shortcuts.
- [ ] **Modal containment:** Open *Ask*, *Quiz*, *Samples*, *Braille & Export*, and *Math Tree Explorer*. Arrow up/down repeatedly — virtual cursor stays strictly inside the dialog and cannot reach background header/page/footer text. Press `Esc` — focus returns to the triggering button and background content becomes navigable again.
- [ ] **MathML readout:** Navigate to an equation block in Browse Mode — NVDA + MathCAT / JAWS reads the semantic equation cleanly without reading visual duplicate glyphs.
- [ ] **Live announcements:** Trigger page navigation, sonification, and Math Tree traversal — each change speaks once without double-speaking, and repeated identical actions (e.g., hitting the root term twice) speak again.
- [ ] **Audio scrubber & ARIA states:** Focus the bottom section slider — AT reads `"Section X of Y"` via `aria-valuetext`. Toggles report `pressed`/`not pressed`, tabs report `selected`, and expanders report `expanded`/`collapsed`.
