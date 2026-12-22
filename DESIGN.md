---
name: "STEMSense"
description: "Accessible Flowing Textbook Reader & Guided Tour explorer for STEM diagrams, tables, equations, and verified bilingual spoken math."
colors:
  deep-forest-teal: "#0B4D40"
  soft-teal-wash: "#E3F3EE"
  sentence-teal-wash: "#E9F4F0"
  nocturnal-amber: "#F59E0B"
  nocturnal-amber-wash: "#262012"
  sentence-amber-wash: "#1F1B12"
  warm-archival-paper: "#F6F3EC"
  plate-margin-chrome: "#EAE6DC"
  plate-well-cream: "#F1EDE4"
  activity-cream: "#F3EFE6"
  crisp-surface-white: "#FFFFFF"
  deep-carbon-ink: "#14191F"
  muted-graphite-ink: "#3A424D"
  muted-ui-rule: "#767268"
  nocturnal-obsidian: "#0B111A"
  dock-void-black: "#070B12"
  midnight-slate-chrome: "#131C2A"
  deep-plate-well: "#0E1622"
  elevated-slate-hover: "#1C2636"
  chalk-white-ink: "#F1F5F9"
  silver-slate-ink: "#CBD5E1"
  slate-ui-rule: "#64748B"
  amber-wash: "#FEF3C7"
  deep-ochre-ink: "#92400E"
  ochre-rule: "#B45309"
  crimson-wash: "#FEE2E2"
  deep-crimson-ink: "#991B1B"
  crimson-rule: "#B91C1C"
  dark-amber-wash: "#29200A"
  bright-amber-ink: "#FCD34D"
  dark-crimson-wash: "#361216"
  soft-coral-ink: "#FCA5A5"
  coral-rule: "#F87171"
  backdrop-paper: "rgba(20, 25, 31, 0.58)"
  backdrop-contrast: "rgba(0, 0, 0, 0.72)"
typography:
  display:
    fontFamily: "Atkinson Hyperlegible, Noto Sans Devanagari, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Atkinson Hyperlegible, Noto Sans Devanagari, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Atkinson Hyperlegible, Noto Sans Devanagari, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Atkinson Hyperlegible, Noto Sans Devanagari, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "JetBrains Mono, Noto Sans Devanagari, monospace"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0em"
rounded:
  none: "0px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.deep-forest-teal}"
    textColor: "{colors.warm-archival-paper}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "8px 14px"
  button-secondary:
    backgroundColor: "{colors.crisp-surface-white}"
    textColor: "{colors.deep-carbon-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "6px 12px"
  nav-utility-bar:
    backgroundColor: "{colors.plate-margin-chrome}"
    textColor: "{colors.deep-carbon-ink}"
    height: "min 64px"
    padding: "8px 24px"
  nav-page-strip:
    backgroundColor: "{colors.warm-archival-paper}"
    textColor: "{colors.deep-carbon-ink}"
    typography: "{typography.label}"
    height: "min 40px"
    padding: "6px 24px"
  chip-verification:
    backgroundColor: "{colors.soft-teal-wash}"
    textColor: "{colors.deep-forest-teal}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "4px 10px"
  pane-textbook-reader:
    backgroundColor: "{colors.crisp-surface-white}"
    textColor: "{colors.deep-carbon-ink}"
    rounded: "{rounded.none}"
    padding: "20px"
  pane-guided-tour:
    backgroundColor: "{colors.plate-well-cream}"
    textColor: "{colors.deep-carbon-ink}"
    rounded: "{rounded.none}"
    padding: "16px"
  strip-reading-magnifier:
    backgroundColor: "{colors.crisp-surface-white}"
    textColor: "{colors.deep-carbon-ink}"
    rounded: "{rounded.none}"
    padding: "12px 16px"
  modal-study-dialog:
    backgroundColor: "{colors.crisp-surface-white}"
    backdropColor: "{colors.backdrop-paper}"
    textColor: "{colors.deep-carbon-ink}"
    rounded: "{rounded.none}"
    padding: "20px"
  dock-reader:
    backgroundColor: "{colors.deep-carbon-ink}"
    textColor: "{colors.warm-archival-paper}"
    typography: "{typography.body}"
    padding: "10px 24px"
---

# Design System: STEMSense

## Overview

**Creative North Star: "Archival Textbook & Guided Tour"**

STEMSense renders every STEM textbook page as a synchronized bilingual reading workbench: a flowing, word-highlighted textbook column anchored beside a step-by-step diagram Guided Tour, an optional high-definition optical loupe and enlarged reading strip, focus-trapped study dialogs, and a persistent dark audio dock. Built first for blind and low-vision learners—and transparent to educators reviewing English and Hindi NCERT pages—it prioritizes predictable spatial order, unambiguous focus geometry, unified `0–9` keyboard operation, and honest deterministic verification over decorative consumer-app polish.

The visual world relies on warm archival paper grounds, crisp ink rules, zero drop shadows, and high-contrast bilingual typography (`Atkinson Hyperlegible` paired with `Noto Sans Devanagari` and tabular `JetBrains Mono`). Every surface reads strictly from CSS custom properties so the default Paper theme and Nocturnal Amber Contrast mode (`[data-theme="contrast"]`) maintain full parity and strong contrast.

**Key Characteristics:**
- Warm archival paper ground (`#F6F3EC`) and deep carbon ink (`#14191F`) in the default Paper theme, paired with a full Nocturnal Amber Contrast mode (`#0B111A` / `#F59E0B`) and distinct dark dock surface (`#070B12`).
- Zero corner radii (`0px`) and zero drop shadows; hierarchy relies exclusively on tonal surface shifts and crisp 1px–2px structural rules meeting `>=3:1` UI boundary contrast.
- Bilingual high-legibility typography combining `Atkinson Hyperlegible`, `Noto Sans Devanagari`, and `JetBrains Mono` (including Devanagari fallback inside `.mono-data`) with global `tabular-nums` and percentage root scaling (`100%` / `115%` / `130%`).
- Deterministic verification badges (`VERIFIED`, `CHECK WARNING`, `LOW CONFIDENCE`, `UNVERIFIED`) pairing distinct geometric SVG icons, color tokens, and explicit text labels.
- Unified keyboard-first accessibility (`skip-link`, `3px` solid focus rings with dedicated `--footer-focus-ring` on dark dock controls, roving `tabindex`, focus-trapped dialogs, `aria-live="polite"` status region, and `prefers-reduced-motion` support).

## Colors

The palette pairs warm archival paper tones and AAA-tuned deep forest-teal accents in the default Paper preset with a nocturnal obsidian-and-amber High-Contrast preset (`[data-theme="contrast"]`), backed by ochre/crimson verification ramps and tokenised modal backdrops.

### Primary
- **Deep Forest Teal** (`#0B4D40`): Primary accent (`--accent`) and canvas focus ring (`--focus-ring`) in Paper mode; fills active toggles (`EN`/`हिंदी`, active view modes), primary playback/study actions, active word highlights, and `::selection` highlights.
- **Soft Teal Wash** (`#E3F3EE`) & **Sentence Teal Wash** (`#E9F4F0`): Soft primary surfaces (`--accent-soft`, `--accent-sentence`) tinting active blocks, active sentence spans during narration, and high-confidence `VerificationBadge` fills.

### Secondary
- **Nocturnal Amber** (`#F59E0B`): Primary accent (`--accent`), focus ring (`--focus-ring`), and warning border (`--warn-border`) in Contrast mode; also serves as `--footer-focus-ring` in **both** themes so keyboard focus stays clearly visible (`>=3:1`) against the dark `ReaderDock`.
- **Nocturnal Amber Wash** (`#262012`) & **Sentence Amber Wash** (`#1F1B12`): Contrast-mode `--accent-soft` and `--accent-sentence` fills for active tour items, badges, and narrated sentences.

### Tertiary
- **Amber Wash** (`#FEF3C7`), **Deep Ochre Ink** (`#92400E`), and **Ochre Rule** (`#B45309`): Paper-theme warning tokens (`--warn-bg`, `--warn-ink`, `--warn-border`); paired with **Dark Amber Wash** (`#29200A`) and **Bright Amber Ink** (`#FCD34D`) in Contrast mode.
- **Crimson Wash** (`#FEE2E2`), **Deep Crimson Ink** (`#991B1B`), and **Crimson Rule** (`#B91C1C`): Paper-theme danger tokens (`--danger-bg`, `--danger-ink`, `--danger-border`) for error alerts, low-confidence badges, and KaTeX fallbacks; paired with **Dark Crimson Wash** (`#361216`), **Soft Coral Ink** (`#FCA5A5`), and **Coral Rule** (`#F87171`) in Contrast mode.

### Neutral & Overlays
- **Warm Archival Paper** (`#F6F3EC`), **Plate Margin Chrome** (`#EAE6DC`), **Plate Well Cream** (`#F1EDE4`), **Activity Cream** (`#F3EFE6`), and **Crisp Surface White** (`#FFFFFF`): Paper surface ladder (`--bg-canvas`, `--bg-chrome`/`--bg-subtle`, `--bg-plate`, `--activity-bg`, `--bg-surface`).
- **Deep Carbon Ink** (`#14191F`) & **Muted Graphite Ink** (`#3A424D`): Primary text/structural rules (`--ink-primary`, `--border-strong`) and secondary metadata (`--ink-secondary`).
- **Muted UI Rule** (`#767268` Paper) & **Slate UI Rule** (`#64748B` Contrast & `--footer-border`): Strengthened `--border-muted` and dock border tokens meeting WCAG `>=3:1` non-text boundary contrast across panels, tracks, and secondary controls.
- **Contrast Dark Neutrals** (`#0B111A`, `#131C2A`, `#0E1622`, `#1C2636`, `#101926`, `#F1F5F9`, `#CBD5E1`, `#070B12`): Nocturnal Obsidian (`--bg-canvas`), Midnight Slate Chrome (`--bg-chrome` / `--bg-surface`), Deep Plate Well (`--bg-plate`), Elevated Slate Hover (`--bg-subtle`), Activity Dark (`--activity-bg`), Chalk White Ink (`--ink-primary`), Silver Slate Ink (`--ink-secondary` / `--border-strong`), and Dock Void Black (`--footer-bg`, distinct from `--bg-surface`).
- **Modal Backdrops** (`--backdrop`): `rgba(20, 25, 31, 0.58)` in Paper and `rgba(0, 0, 0, 0.72)` in Contrast behind `StudyDialogs` and `CommandPalette`.

### Named Rules
**The Dual-Theme Parity Rule.** Every interactive surface, border, backdrop, and semantic state must read from CSS custom properties (`var(--*)`) so switching `data-theme` between `paper` and `contrast` preserves legibility without component-level overrides.
**The Never-Color-Alone Rule.** Verification status (`high`, `medium`, `low`, `unverified`) always combines color tokens with a distinct geometric icon (`ShieldCheck`, `AlertTriangle`, `ShieldAlert`) and an explicit English or Hindi text label.

## Typography

**Display & Body Font:** `Atkinson Hyperlegible` (with `Noto Sans Devanagari`, `system-ui`, `sans-serif`)
**Label / Mono Font:** `JetBrains Mono` (with `Noto Sans Devanagari`, `monospace` via `.mono-data`)

**Character:** Hyperlegible humanist letterforms prevent ambiguity (`I`/`l`/`1`, `O`/`0`) for low-vision readers, while `Noto Sans Devanagari` backs both prose and `.mono-data` badges so mixed English/Hindi STEM labels, chips, and step counters never fall back to mismatched glyphs.

### Hierarchy
- **Display** (`700`, `1.125rem`–`1.25rem`, `line-height: 1.4`, `letter-spacing: -0.025em`): `STEMSense` header wordmark (`h1`).
- **Headline** (`700`, `1.125rem`–`1.5rem`, `line-height: 1.33`, `letter-spacing: -0.025em`): Active textbook or diagram tour heading (`h2`).
- **Title** (`700`, `1rem`–`1.125rem`, `line-height: 1.4`): Section headers inside `DiagramInspectorPanel`, `ReadingMagnifier`, and `StudyDialogs`.
- **Body** (`400` default / `700` active word or focus, `0.875rem`–`1rem`, `line-height: 1.5`): Flowing textbook prose (`max-w-[76ch]`), tour explanations, table cells, dialog transcripts, and `ReaderDock` status text.
- **Label** (`700` or `500`, `0.75rem`, `line-height: 1.33`, `tabular-nums`): Block indices, step counters, verification chips, `0.8×–1.3×` speech rates, zoom readouts, and shortcut badges via `.mono-data`.

### Named Rules
**The Root-Scale Tabular Rule.** Global `tabular-nums` is enforced on `html`, `body`, and `.mono-data`, while root `html` font-size scales via percentage strings (`100%`, `115%`, `130%`) so browser user font preferences remain honored.

## Layout

STEMSense uses a full-viewport (`min-h-screen flex-col`) workbench with four horizontal bands plus an optional magnifier strip above the dock:
1. **Utility Header (`<header>`, `min-h-16`):** Brand mark, compact filename pill (`xl+`), and crisp primary actions (`Ask`, `Quiz`, `Lens`, `EN`/`हिंदी`, `0` Menu), keeping upload, sample picker, theme toggle, and text-scale controls reachable without wrapping over `<nav>` at `390px`, `768px`, `1280px`, or `1440px` (`115%`–`130%`).
2. **Page & Jump Strip (`<nav>`, `min-h-10`):** Multi-page switcher (`aria-current="page"`), diagram/section jump chips (`aria-pressed`), and a compact shortcut hint shown only at `2xl+`.
3. **Split Workspace (`<main>`):** On desktop (`lg:` at `1024px+`), a two-column asymmetric grid (`lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)]`):
   - **Left `~62%` — Flowing Textbook (`TextbookPageView`):** Centered `max-w-[76ch]` flowing reading column with clickable/keyboard-accessible blocks, synchronized word/sentence highlighting, equations, tables, activity callouts, and an optional Original Page overlay view with bounding-box buttons.
   - **Right `~38%` — Guided Tour (`DiagramInspectorPanel`):** Sticky inspector pairing the diagram preview, zoom controls, step-by-step tour controls, verification status (`role="note"`), and keyboard-roving tabs (`tablist`/`tabpanel`) over extracted diagram parts.
   - Below `1024px`, panes stack vertically in reading order.
4. **HD Lens Strip (`ReadingMagnifier`, conditional):** Collapsible low-vision bar above the dock offering an enlarged, word-highlighted live reading strip (`max-h-[112px]` compact default with Expand/Collapse toggle) and an rAF-throttled optical loupe over diagrams.
5. **Bottom Audio Dock (`ReaderDock`):** Full-width dark bar (`--footer-bg`) housing transport controls, interactive progress range slider (`>=24px` track height, `>=18x20px` thumb), voice selector, `0.8×–1.3×` speech-rate selector, AI Teach toggle, and wrapping `aria-live="polite"` status message.

### Named Rules
**The Reading-First Paired-Tour Rule.** The left `62%` column preserves continuous textbook prose flow while the right `38%` column stays locked to the active diagram tour and extracted structure, keeping explanation and visual context side by side.

## Elevation & Depth

This system uses **no drop shadows** (`box-shadow: none`). Depth and visual grouping rely strictly on stepped surface contrast (`--bg-canvas` -> `--bg-plate` / `--bg-chrome` -> `--bg-surface`, plus `--footer-bg`), solid `1px`–`2px` ink rules (`--border-strong` for major panes/modals, `--border-muted` >=3:1 for internal dividers and tracks), and `--backdrop` dimming behind modal dialogs.

### Named Rules
**The Ink-Rule Over Shadow Rule.** Never apply blurred `box-shadow` elevation; separate layers with solid `1px`–`2px` ink borders and deliberate surface value steps.

## Shapes

Every container, button, tab, badge, table, dialog, magnifier bar, and slider thumb uses **sharp `0px` square corners** (`rounded: 0px`). Stroke weight carries hierarchy: `2px` solid `--border-strong` frames outer panes, modals, popovers, and error banners; `1.5px` borders frame buttons and chips; `1px` `--border-muted` rules tables and dividers; and `:focus-visible` renders a `3px solid` outline (`--focus-ring` on light/contrast panes, `--footer-focus-ring` `#F59E0B` inside `ReaderDock`) with a `2px` offset.

## Components

Components are tactile, crisp-edged, and keyboard-first, with `>=32px` standard toolbar/dock button targets, `prefers-reduced-motion` guards on transitions/spinners/scrolls, and immediate color inversion (`--accent` / `--accent-ink`) for active states.

### Buttons & Chips
- **Primary:** Sharp `0px`, `1.5px` border, `--accent` fill (`#0B4D40` Paper / `#F59E0B` Contrast) with `--accent-ink` bold text for active toggles, playback, and primary study CTAs.
- **Secondary / Ghost:** `--bg-surface` fill with `--ink-primary` text and `1.5px` `--border-strong` rule (`hover:bg-[var(--bg-subtle)]`, `disabled:opacity-40`).
- **VerificationBadge:** `.mono-data` rectangular badge pairing SVG icon + text across `VERIFIED`, `CHECK WARNING`, `LOW CONFIDENCE`, and `UNVERIFIED`, using `role="note"` (never `role="alert"`) for static verification metadata.

### Flowing Textbook (`TextbookPageView`)
- Keyboard-operable reading blocks (`role="button"`, `tabIndex={0}`, `Enter`/`Space` handling), centered `max-w-[76ch]` column, live word/sentence highlight (`data-active-word` / `data-active-sentence`), KaTeX `MathView` (`output: "htmlAndMathml"`, keyboard-scrollable overflow region, `role="math"` error fallback), and Original Page bbox overlay (`role="region"`, `>=24×24px` hit targets).

### Guided Tour (`DiagramInspectorPanel`)
- Pairs diagram preview and zoom controls with step-by-step tour narration, focus-managed end-of-tour Continue action, ARIA `tablist`/`tabpanel` (`ArrowLeft`/`ArrowRight`, roving `tabIndex`), and an expandable raw parts tree (`role="tree"`, `aria-setsize`, `aria-posinset`).

### HD Lens & Loupe (`ReadingMagnifier`)
- Toggleable low-vision strip displaying live synchronized word highlighting (including during Guided Tour steps) in a compact expandable box (`aria-live="off"` to prevent screen-reader clashes with TTS) alongside an rAF-throttled optical image loupe driven via DOM refs. Closed cleanly by `Escape` with focus restored to the Lens trigger.

### Study Dialogs & Command Palette (`StudyDialogs`, `CommandPalette`)
- Focus-trapped modal overlays (`AskPageDialog`, `QuizDialog`, `JumpPageDialog`, `CommandPalette`) dimmed by `--backdrop`, labelled via `aria-labelledby`, and restoring focus to the invoking element on close.
- **Ask (`4`):** Bilingual voice/text Q&A scoped by `pageKey` so toggling `EN`/`हिंदी` preserves history; input typing never steals digits `1`/`2`/`3`.
- **Quiz (`6`):** Bilingual spoken questions, options, feedback, and score summary with `Numpad1–4` selection, Repeat Question (`R`/`2`), `Enter`-to-close on score screen, and spoken error retry.
- **Jump Page / Command Palette (`0`):** Explicit `<label>` page input and keyboard-navigable command/help menu with `aria-live="polite"` empty search state and Number Shortcuts toggle.

### Bottom Audio Dock (`ReaderDock`)
- Dark `--footer-bg` bar with `--footer-border` (`#64748B`), `--footer-focus-ring` (`#F59E0B`), Prev/Play-Pause/Next controls (`canPrev`/`canNext` aware of active tours and page-end state), `>=24px`-high progress slider, voice picker, **`0.8×` / `1.0×` / `1.15×` / `1.3×`** speech-rate selector, AI Teach toggle, and wrapping `aria-live="polite"` status text.

### Unified Keyboard Controls
Both top-row digits and Numpad keys share one unified mapping (disabled inside text inputs and dialogs that own typing):

| Key | Action |
| :--- | :--- |
| `1` | Previous section / tour step |
| `2` | Repeat current section / step |
| `3` | Next section / tour step |
| `4` | Open Ask Page dialog |
| `5` / `Space` | Play / Pause (or Continue at diagram pause) |
| `6` | Open Quick Quiz dialog |
| `7` | Jump to diagram / Guided Tour |
| `8` | Toggle English / Hindi (`EN` ↔ `हिंदी`) |
| `9` / `Shift+9` | Next / Previous page |
| `0` | Open Commands & Help menu |
| `Esc` | Close active dialog/popover/magnifier or stop playback |

## Do's and Don'ts

### Do:
- **Do** reference CSS custom properties (`var(--*)`, including `--border-muted`, `--footer-focus-ring`, `--footer-border`, and `--backdrop`) so Paper and Contrast themes stay synchronized.
- **Do** preserve `0px` square corners, flat `1px`–`2px` ink rules (`>=3:1` UI boundaries), and zero drop shadows.
- **Do** keep `Noto Sans Devanagari` fallback on both body typography and `.mono-data`, and scale root text via percentages (`100%` / `115%` / `130%`).
- **Do** pair geometric icons and plain-language EN/HI labels with verification colors, and reserve `role="alert"` strictly for transient errors.
- **Do** maintain full keyboard parity (`0–9` top-row/Numpad, `Space`, `Esc`), modal focus traps, and focus restoration to the invoking control.

### Don't:
- **Don't** introduce `box-shadow` elevation, translucent blur glassmorphism, or rounded corners (`border-radius > 0`).
- **Don't** encode verification status, tour selection, or active narration using color alone.
- **Don't** hardcode hex colors inside components outside `globals.css`, or steal digit keys while the learner is typing inside an input.
- **Don't** leak developer jargon or stale legacy shortcuts (`A`, `Q`, `C`, `E`, `?`, `Arrow Down`) into spoken prompts or visible UI copy.
