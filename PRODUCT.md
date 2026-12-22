# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js (TypeScript + Tailwind CSS) frontend talking to the Python FastAPI backend (`api/app/main.py`), deployable locally and to Vercel/cloud hosting.

## Users

Primary users are blind and low-vision secondary and undergraduate STEM students who rely on screen readers or high-contrast magnification. Secondary users during evaluation and classroom prep are educators and hackathon reviewers inspecting NCERT English and Hindi course material.

## Product Purpose

Turn scanned or digital STEM textbook pages—especially diagrams, circuit schematics, flowcharts, data plots, tables, and multi-line equations—into a keyboard-navigable semantic tree and unambiguous bilingual (English and Hindi) audio/math study experience. Success means a learner can navigate every component, connection, axis trend, and equation step with Arrow keys, Tab, and clear speech without clipped labels or hallucinated formulas.

## Positioning

Unlike standard PDF readers, OCR tools, or plain alt-text dumps that flatten layouts and skip spatial relationships, STEMSense combines 300-DPI lossless region cropping, a multimodal VLM constrained to strict topological scene graphs (nodes, directed edges, circuit components, plot axes/curves, table headers, and LaTeX), and a deterministic 3-tier verification gate (`latex2mathml`, domain-aware `sympy`, and graph/table structural checks) that flags low-confidence scans instead of reading wrong formulas aloud.

## Operating Context

Learners upload NCERT-style PDF pages or camera photos (or load bundled NCERT Class 10–12 Physics, Math, and Biology samples in English and Hindi) in an ephemeral session. They step through page blocks and diagram trees via keyboard (`Tab`, `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`, `Enter`) with ARIA live-region announcements, toggle English/Hindi spoken explanations, and adjust low-vision zoom, contrast, and typography controls while keeping the cropped 300-DPI diagram synced beside the explorer.

## Capabilities and Constraints

- Backend engine (`api/`) already implemented and verified: `POST /api/v1/analyze`, `GET /api/v1/crops/{session_id}/{filename}`, `DELETE /api/v1/sessions/{session_id}`, `GET /health`.
- Core Explorer scope confirmed by user: PDF/image upload + NCERT sample loader, synced diagram crop zoom/contrast viewer, keyboard-navigable semantic tree, EN/HI audio + KaTeX math stepper.
- Ephemeral privacy constraint: zero persistent storage of student uploads or user accounts; temporary session crops are served per session and cleaned up on TTL/delete.
- No native Android app in current scope (web UI only for now).
- Deterministic verification flags (`high` / `medium` / `low` confidence + EN/HI warnings) must remain visible and audible to the learner.

## Evidence on Hand

- Official NCERT English & Hindi PDFs downloaded in `data/ncert/en/` and `data/ncert/hi/` (10 chapters, 310 pages).
- Real cropped 300-DPI NCERT sample outputs generated under `tmp/ncert_preview_v3/` (`Figure 11.2` circuit, `Figure 11.3` V-I plot, `चित्र 11.4` Hindi circuit, `FIGURE 3.11`, Biology `Figure 5.2`/`5.3`/Central Dogma).
- Live Groq `qwen/qwen3.8-27b` extraction sample saved at `tmp/live_circuit_tree.json`.
- Undecided / unbuilt: full 25+ NCERT page benchmark numbers and automated `axe-core` WCAG report (must not be fabricated before running).

## Product Principles

- **Keyboard and screen reader first:** Every tree node, equation step, language switch, and verification warning works completely without a mouse via native ARIA roles, focus management, and `aria-live` announcements.
- **Spatial truth over prose dumps:** Preserve diagram topology (components, junctions, directed edges, plot axes, and table coordinates) as a step-by-step tree synced to the visual crop.
- **Honest verification:** Never conceal low-confidence or failed symbolic/structural checks; surface deterministic warnings clearly in both English and Hindi.
- **Calm, low-vision clarity:** High-contrast surfaces, generous interactive targets, legible math rendering, and zero decorative clutter that competes with study content.

## Accessibility & Inclusion

Target WCAG 2.2 AA compliance (with optional AAA high-contrast viewing modes), full keyboard operability (`role="tree"`, roving `tabindex`, `aria-expanded`, `aria-live="polite"`), MathML/KaTeX accessible math presentation, English and Hindi (`en-IN` / `hi-IN`) speech synthesis, and low-vision zoom/invert/font-spacing controls.
