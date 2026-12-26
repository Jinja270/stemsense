// STEMSense Live Judge Playground — 100% Client-Side Zero-Build ES Module
import {
  I18N,
  DIAGRAMS,
  EQUATIONS,
  TACTILE_PRESETS,
  TACTILE_PAGE_SIZES,
  LIVE_QUIZZES,
} from "./data.js";

const STORAGE_KEYS = {
  theme: "stemsense_pg_theme",
  lang: "stemsense_pg_lang",
  srFirst: "stemsense_pg_sr_first",
};

const state = {
  theme: "standard",
  lang: "en",
  srFirst: false,
  activeTab: "tab-tour",
  // Tab 1: Guided Tour
  diagramId: "kirchhoff",
  tourStep: 0,
  tourPlaying: false,
  tourTimer: null,
  speechRate: 1.0,
  // Tab 2: Math Tree
  eqId: "kirchhoff",
  path: [], // array of child indices from root
  // Tab 3: Sonification
  sonifyCurve: "wave",
  sonifySpeed: "normal",
  sonifyPlaying: false,
  sonifyCtx: null,
  sonifyNodes: [],
  sonifyOscs: [],
  sonifyRaf: null,
  sonifyTimer: null,
  sonifyFinishTimer: null,
  sonifyRunId: 0,
  // Tab 4: Tactile SVG
  tactilePreset: "kirchhoff",
  tactileSize: "letter",
  tactileDotGrid: true,
  tactileShowLegend: true,
  // Tab 5: Classroom Sync
  syncDiagram: "kirchhoff",
  syncTeacherStep: 0,
  syncStudentStep: 0,
  syncStudentExploring: false,
  syncPendingStep: null,
  syncStudentTheme: "dark-hc",
  syncStudentLang: "en",
  syncQuizActive: false,
  syncQuizAnswerShown: false,
  syncRepeatRequests: 0,
  syncLatencyMs: 0.4,
};

const $ = (id) => document.getElementById(id);

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function t(key) {
  return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
}

function announce(msg) {
  const el = $("live-announcer");
  if (!el) return;
  el.textContent = "";
  window.setTimeout(() => {
    el.textContent = msg;
  }, 20);
}

function stopSpeech() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Safe fallback
    }
  }
}

function speakText(text, force = false) {
  if (state.srFirst && !force) return;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    const status = $("speech-status");
    if (status) status.textContent = t("t1NoSpeech");
    return;
  }
  stopSpeech();
  try {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = state.lang === "hi" ? "hi-IN" : "en-US";
    utter.rate = state.speechRate;
    window.speechSynthesis.speak(utter);
  } catch {
    const status = $("speech-status");
    if (status) status.textContent = t("t1NoSpeech");
  }
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(STORAGE_KEYS.theme, theme);
  } catch {
    // Ignore storage failure
  }
  document.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.setTheme === theme ? "true" : "false");
  });
  announce(`${t("toolbarThemeLabel")}: ${btnLabelForTheme(theme)}`);
}

function btnLabelForTheme(theme) {
  if (theme === "dark") return t("themeDark");
  if (theme === "high-contrast") return t("themeHC");
  if (theme === "dyslexia") return t("themeDyslexia");
  return t("themeStandard");
}

function applyLang(lang) {
  state.lang = lang === "hi" ? "hi" : "en";
  document.documentElement.lang = state.lang;
  try {
    localStorage.setItem(STORAGE_KEYS.lang, state.lang);
  } catch {
    // Ignore
  }
  document.querySelectorAll("[data-set-lang]").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.setLang === state.lang ? "true" : "false");
  });
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });
  document.title = state.lang === "hi"
    ? "STEMSense — लाइव जज प्लेग्राउंड"
    : "STEMSense — Live Judge Playground";
  renderTour();
  renderMathTree();
  renderSonifyCurve();
  renderTactile();
  renderClassroom();
  updateShortcutHints();
}

function applySrFirst(enabled) {
  state.srFirst = Boolean(enabled);
  try {
    localStorage.setItem(STORAGE_KEYS.srFirst, state.srFirst ? "1" : "0");
  } catch {
    // Ignore
  }
  const btn = $("btn-sr-first");
  if (btn) btn.setAttribute("aria-pressed", state.srFirst ? "true" : "false");
  const banner = $("sr-banner");
  if (banner) banner.hidden = !state.srFirst;
  if (state.srFirst) stopSpeech();
  updateShortcutHints();
  announce(state.srFirst ? t("srBanner") : t("t1ShortcutStd"));
}

function updateShortcutHints() {
  const hint = $("tour-shortcut-hint");
  if (hint) hint.textContent = state.srFirst ? t("t1ShortcutSR") : t("t1ShortcutStd");
  const kPrev = $("kbd-prev");
  const kRep = $("kbd-repeat");
  const kNext = $("kbd-next");
  const kPlay = $("kbd-play");
  if (kPrev) kPrev.textContent = state.srFirst ? "Alt+Shift+1" : "1";
  if (kRep) kRep.textContent = state.srFirst ? "Alt+Shift+2" : "2";
  if (kNext) kNext.textContent = state.srFirst ? "Alt+Shift+3" : "3";
  if (kPlay) kPlay.textContent = state.srFirst ? "Alt+Shift+5" : "5";
}

// ---------- Tabs ----------
const TAB_IDS = ["tab-tour", "tab-math", "tab-sonify", "tab-tactile", "tab-sync"];

function selectTab(tabId, focusTab = false) {
  if (!TAB_IDS.includes(tabId)) return;
  if (state.activeTab === "tab-sonify" && tabId !== "tab-sonify") {
    stopSonification();
  }
  if (state.activeTab === "tab-tour" && tabId !== "tab-tour") {
    stopTourPlayback();
    stopSpeech();
  }
  state.activeTab = tabId;
  TAB_IDS.forEach((id) => {
    const tab = $(id);
    const panel = $(id.replace("tab-", "panel-"));
    const selected = id === tabId;
    if (tab) {
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.setAttribute("tabindex", selected ? "0" : "-1");
      if (selected && focusTab) tab.focus();
    }
    if (panel) panel.hidden = !selected;
  });
}

// ---------- Tab 1: Diagram & Clock-Face Guided Tour ----------
function buildDiagramSvg(diagramId) {
  if (diagramId === "interference") {
    return `
      <svg viewBox="0 0 640 340" role="group" aria-labelledby="diag-svg-title">
        <title id="diag-svg-title">${escapeXml(DIAGRAMS.interference.title[state.lang])}</title>
        <rect x="0" y="0" width="640" height="340" rx="10" fill="var(--svg-bg)" />
        <!-- Concentric wavefront arcs -->
        <g fill="none" stroke="var(--svg-wave-a)" stroke-width="1.8" opacity="0.65">
          <circle cx="110" cy="115" r="46" /><circle cx="110" cy="115" r="92" />
          <circle cx="110" cy="115" r="138" /><circle cx="110" cy="115" r="184" />
        </g>
        <g fill="none" stroke="var(--svg-wave-b)" stroke-width="1.8" opacity="0.65" stroke-dasharray="6 4">
          <circle cx="110" cy="225" r="46" /><circle cx="110" cy="225" r="92" />
          <circle cx="110" cy="225" r="138" /><circle cx="110" cy="225" r="184" />
        </g>
        <!-- Rays -->
        <line x1="110" y1="115" x2="500" y2="170" stroke="var(--svg-stroke)" stroke-width="2" />
        <line x1="110" y1="225" x2="500" y2="170" stroke="var(--svg-stroke)" stroke-width="2" />
        <line x1="110" y1="115" x2="500" y2="95" stroke="var(--svg-muted)" stroke-width="1.8" stroke-dasharray="5 5" />
        <line x1="110" y1="225" x2="500" y2="95" stroke="var(--svg-muted)" stroke-width="1.8" stroke-dasharray="5 5" />
        <!-- Source S1 -->
        <g class="tour-region" data-region="w-s1" tabindex="0" role="button" aria-label="S₁ 10 o'clock Source">
          <circle class="region-halo" cx="110" cy="115" r="34" />
          <circle cx="110" cy="115" r="17" fill="var(--svg-wave-a)" stroke="var(--svg-bg)" stroke-width="3" />
          <text x="110" y="121" text-anchor="middle" fill="#FFFFFF" font-weight="800" font-size="14">S₁</text>
          <text x="86" y="110" text-anchor="end" fill="var(--svg-stroke)" font-weight="700" font-size="15.5">10 o'clock</text>
        </g>
        <!-- Source S2 -->
        <g class="tour-region" data-region="w-s2" tabindex="0" role="button" aria-label="S₂ 8 o'clock Source">
          <circle class="region-halo" cx="110" cy="225" r="34" />
          <circle cx="110" cy="225" r="17" fill="var(--svg-wave-b)" stroke="var(--svg-bg)" stroke-width="3" />
          <text x="110" y="231" text-anchor="middle" fill="#FFFFFF" font-weight="800" font-size="14">S₂</text>
          <text x="86" y="231" text-anchor="end" fill="var(--svg-stroke)" font-weight="700" font-size="15.5">8 o'clock</text>
        </g>
        <!-- Screen -->
        <g class="tour-region" data-region="w-screen" tabindex="0" role="button" aria-label="Observation Screen">
          <rect class="region-halo" x="488" y="34" width="136" height="272" rx="10" />
          <line x1="500" y1="42" x2="500" y2="298" stroke="var(--svg-stroke)" stroke-width="4" />
          <path d="M500 50 Q520 65 500 80 Q512 95 500 110 Q560 140 592 170 Q560 200 500 230 Q512 245 500 260 Q520 275 500 290" fill="none" stroke="var(--svg-wave-sum)" stroke-width="3.2" />
          <text x="556" y="46" text-anchor="middle" fill="var(--svg-stroke)" font-weight="700" font-size="14">Screen</text>
        </g>
        <!-- Constructive Peak -->
        <g class="tour-region" data-region="w-peak" tabindex="0" role="button" aria-label="Max (Δ=0) Constructive Peak">
          <rect class="region-halo" x="470" y="146" width="154" height="48" rx="10" />
          <circle cx="500" cy="170" r="8" fill="var(--svg-highlight)" />
          <text x="514" y="175" fill="var(--svg-stroke)" font-weight="800" font-size="14">Max (Δ=0)</text>
        </g>
        <!-- Destructive Node -->
        <g class="tour-region" data-region="w-node" tabindex="0" role="button" aria-label="Node (Δ=λ/2) Destructive Node">
          <rect class="region-halo" x="466" y="72" width="158" height="44" rx="10" />
          <circle cx="500" cy="95" r="7" fill="var(--svg-bg)" stroke="var(--svg-stroke)" stroke-width="3" />
          <text x="514" y="100" fill="var(--svg-stroke)" font-weight="700" font-size="14">Node (Δ=λ/2)</text>
        </g>
        <text x="110" y="176" text-anchor="middle" fill="var(--svg-stroke)" font-weight="700" font-size="14">d</text>
        <line x1="110" y1="133" x2="110" y2="207" stroke="var(--svg-stroke)" stroke-width="1.6" stroke-dasharray="3 3" />
      </svg>`;
  }

  return `
    <svg viewBox="0 0 640 340" role="group" aria-labelledby="diag-svg-title">
      <title id="diag-svg-title">${escapeXml(DIAGRAMS.kirchhoff.title[state.lang])}</title>
      <defs>
        <marker id="arr-k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)" />
        </marker>
      </defs>
      <rect x="0" y="0" width="640" height="340" rx="10" fill="var(--svg-bg)" />
      <!-- Subtle clock compass hint -->
      <circle cx="300" cy="155" r="112" fill="none" stroke="var(--svg-muted)" stroke-width="1.2" stroke-dasharray="4 6" opacity="0.5" />
      <text x="300" y="30" text-anchor="middle" fill="var(--svg-muted)" font-size="15.5" font-weight="800">12</text>
      <text x="430" y="160" text-anchor="middle" fill="var(--svg-muted)" font-size="15.5" font-weight="800">3</text>
      <!-- Incoming I1 -->
      <g class="tour-region" data-region="r-in" tabindex="0" role="button" aria-label="I₁ = 11 A (in) 9 o'clock →">
        <rect class="region-halo" x="46" y="106" width="224" height="94" rx="12" />
        <line x1="65" y1="155" x2="274" y2="155" stroke="var(--svg-accent)" stroke-width="5" marker-end="url(#arr-k)" />
        <text x="158" y="134" text-anchor="middle" fill="var(--svg-stroke)" font-size="18.5" font-weight="800">I₁ = 11 A (in)</text>
        <text x="158" y="186" text-anchor="middle" fill="var(--svg-muted)" font-size="16" font-weight="700">9 o'clock →</text>
      </g>
      <!-- Outgoing I2 -->
      <g class="tour-region" data-region="r-top" tabindex="0" role="button" aria-label="I₂ = 7 A (out) 2 o'clock ↗">
        <rect class="region-halo" x="315" y="42" width="282" height="112" rx="12" />
        <line x1="300" y1="155" x2="540" y2="66" stroke="var(--svg-accent-2)" stroke-width="4.5" marker-end="url(#arr-k)" />
        <text x="480" y="122" text-anchor="middle" fill="var(--svg-stroke)" font-size="18.5" font-weight="800">I₂ = 7 A (out)</text>
        <text x="480" y="145" text-anchor="middle" fill="var(--svg-muted)" font-size="16" font-weight="700">2 o'clock ↗</text>
      </g>
      <!-- Outgoing I3 -->
      <g class="tour-region" data-region="r-bottom" tabindex="0" role="button" aria-label="I₃ = 4 A (out) 5 o'clock ↘">
        <rect class="region-halo" x="315" y="164" width="282" height="104" rx="12" />
        <line x1="300" y1="155" x2="536" y2="206" stroke="var(--svg-accent-2)" stroke-width="4.5" marker-end="url(#arr-k)" />
        <text x="454" y="233" text-anchor="middle" fill="var(--svg-stroke)" font-size="18.5" font-weight="800">I₃ = 4 A (out)</text>
        <text x="454" y="256" text-anchor="middle" fill="var(--svg-muted)" font-size="16" font-weight="700">5 o'clock ↘</text>
      </g>
      <!-- Junction P -->
      <g class="tour-region" data-region="r-center" tabindex="0" role="button" aria-label="P Junction Node">
        <circle class="region-halo" cx="300" cy="155" r="38" />
        <circle cx="300" cy="155" r="18" fill="var(--svg-accent)" stroke="var(--svg-bg)" stroke-width="3" />
        <text x="300" y="161" text-anchor="middle" fill="#FFFFFF" font-size="16" font-weight="800">P</text>
      </g>
      <!-- Conservation Equation Banner -->
      <g class="tour-region" data-region="r-eq" tabindex="0" role="button" aria-label="Σ Iᵢₙ = Σ Iₒᵤₜ · 11 A = 7 A + 4 A">
        <rect class="region-halo" x="128" y="274" width="384" height="50" rx="10" />
        <rect x="138" y="281" width="364" height="36" rx="8" fill="var(--svg-bg)" stroke="var(--svg-stroke)" stroke-width="2" />
        <text x="320" y="305" text-anchor="middle" fill="var(--svg-stroke)" font-size="16" font-weight="800" font-family="var(--font-sans)">Σ Iᵢₙ = Σ Iₒᵤₜ  ·  11 A = 7 A + 4 A</text>
      </g>
    </svg>`;
}

function renderTour(shouldSpeak = false) {
  const diag = DIAGRAMS[state.diagramId];
  const step = diag.steps[state.tourStep];
  $("tour-diagram-badge").textContent = diag.badge;
  $("tour-diagram-container").innerHTML = buildDiagramSvg(state.diagramId);
  $("tour-diagram-select").value = state.diagramId;

  document.querySelectorAll("#tour-diagram-container .tour-region").forEach((el) => {
    const active = el.getAttribute("data-region") === step.regionId;
    el.classList.toggle("is-active", active);
    const activate = () => {
      const idx = diag.steps.findIndex((s) => s.regionId === el.getAttribute("data-region"));
      if (idx >= 0) {
        state.tourStep = idx;
        renderTour(true);
      }
    };
    el.addEventListener("click", activate);
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
  });

  $("tour-clock-pill").textContent = `${step.clock[state.lang]} · ${state.tourStep + 1}/${diag.steps.length}`;
  $("tour-step-title").textContent = step.title[state.lang];
  $("tour-step-text").textContent = step.narration[state.lang];

  const list = $("tour-steps-list");
  list.innerHTML = "";
  diag.steps.forEach((s, idx) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tour-step-item";
    btn.setAttribute("aria-current", idx === state.tourStep ? "step" : "false");
    btn.innerHTML = `<span>${idx + 1}. ${escapeXml(s.title[state.lang])}</span><span>${escapeXml(s.clock[state.lang])}</span>`;
    btn.addEventListener("click", () => {
      state.tourStep = idx;
      renderTour(true);
    });
    li.appendChild(btn);
    list.appendChild(li);
  });

  const playBtn = $("btn-tour-play");
  if (playBtn) {
    playBtn.innerHTML = `${state.tourPlaying ? t("t1Pause") : t("t1Play")} <span class="kbd" id="kbd-play">${state.srFirst ? "Alt+Shift+5" : "5"}</span>`;
  }

  if (shouldSpeak) {
    const msg = `${step.title[state.lang]}. ${step.narration[state.lang]}`;
    announce(msg);
    speakText(msg);
  }
}

function tourStepMove(delta) {
  const diag = DIAGRAMS[state.diagramId];
  state.tourStep = (state.tourStep + delta + diag.steps.length) % diag.steps.length;
  renderTour(true);
}

function stopTourPlayback() {
  state.tourPlaying = false;
  if (state.tourTimer) {
    window.clearInterval(state.tourTimer);
    state.tourTimer = null;
  }
  const playBtn = $("btn-tour-play");
  if (playBtn) {
    playBtn.innerHTML = `${t("t1Play")} <span class="kbd" id="kbd-play">${state.srFirst ? "Alt+Shift+5" : "5"}</span>`;
  }
}

function toggleTourPlayback() {
  if (state.tourPlaying) {
    stopTourPlayback();
    stopSpeech();
    return;
  }
  state.tourPlaying = true;
  renderTour(true);
  state.tourTimer = window.setInterval(() => {
    const diag = DIAGRAMS[state.diagramId];
    if (state.tourStep >= diag.steps.length - 1) {
      stopTourPlayback();
      return;
    }
    state.tourStep += 1;
    renderTour(true);
  }, Math.round(4200 / state.speechRate));
}

// ---------- Tab 2: Interactive Math Tree & Nemeth Braille ----------
function getCurrentEquation() {
  return EQUATIONS.find((e) => e.id === state.eqId) || EQUATIONS[0];
}

function getNodeByPath(root, path) {
  let node = root;
  const chain = [root];
  for (const idx of path) {
    if (node.children && node.children[idx]) {
      node = node.children[idx];
      chain.push(node);
    } else {
      break;
    }
  }
  return { node, chain };
}

function renderMathTree(shouldAnnounce = false) {
  const eq = getCurrentEquation();
  $("math-eq-select").value = eq.id;
  $("math-display").innerHTML = eq.mathml;
  $("math-latex-source").textContent = eq.latex;

  const { node, chain } = getNodeByPath(eq.tree, state.path);

  const crumb = $("math-breadcrumb");
  crumb.innerHTML = "";
  chain.forEach((item, depth) => {
    if (depth > 0) {
      const sep = document.createElement("span");
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "›";
      crumb.appendChild(sep);
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = "node-pill";
    b.textContent = item.label;
    b.setAttribute("aria-current", depth === chain.length - 1 ? "true" : "false");
    b.addEventListener("click", () => {
      state.path = state.path.slice(0, depth);
      renderMathTree(true);
    });
    crumb.appendChild(b);
  });

  const spoken = node.speech[state.lang] || node.speech.en;
  $("math-node-role").textContent = `${node.role} · ${node.id}`;
  $("math-node-speech").textContent = spoken;
  $("math-nemeth-unicode").textContent = node.nemeth;
  $("math-nemeth-brf").textContent = `BRF (full eq): ${eq.nemeth_brf}`;
  $("math-ueb-unicode").textContent = node.ueb;
  if ($("math-ueb-brf")) $("math-ueb-brf").textContent = `BRF (full eq): ${eq.ueb_brf}`;

  const kidsWrap = $("math-children");
  kidsWrap.innerHTML = "";
  if (node.children && node.children.length > 0) {
    node.children.forEach((ch, idx) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "node-pill";
      pill.textContent = `${ch.label} (${ch.role})`;
      pill.addEventListener("click", () => {
        state.path = [...state.path, idx];
        renderMathTree(true);
      });
      kidsWrap.appendChild(pill);
    });
  } else {
    const span = document.createElement("span");
    span.className = "section-note";
    span.textContent = t("t2LeafHint");
    kidsWrap.appendChild(span);
  }

  if (shouldAnnounce) {
    announce(`${node.role}: ${spoken}`);
    speakText(spoken);
  }
}

function mathNav(action) {
  const eq = getCurrentEquation();
  const { node } = getNodeByPath(eq.tree, state.path);
  if (action === "into") {
    if (node.children && node.children.length > 0) {
      state.path = [...state.path, 0];
      renderMathTree(true);
    } else {
      announce(t("t2LeafHint"));
    }
  } else if (action === "out") {
    if (state.path.length > 0) {
      state.path = state.path.slice(0, -1);
      renderMathTree(true);
    }
  } else if (action === "root") {
    state.path = [];
    renderMathTree(true);
  } else if (action === "prev" || action === "next") {
    if (state.path.length === 0) return;
    const parentPath = state.path.slice(0, -1);
    const curIdx = state.path[state.path.length - 1];
    const { node: parent } = getNodeByPath(eq.tree, parentPath);
    const nextIdx = action === "next" ? curIdx + 1 : curIdx - 1;
    if (parent.children && nextIdx >= 0 && nextIdx < parent.children.length) {
      state.path = [...parentPath, nextIdx];
      renderMathTree(true);
    }
  } else if (action === "speak") {
    const spoken = node.speech[state.lang] || node.speech.en;
    announce(spoken);
    speakText(spoken, true);
  }
}

// ---------- Tab 3: Stereo Web Audio Sonification (mirrors web/src/lib/sonifyEngine.ts) ----------
const SONIFY_MIN_HZ = 220;
const SONIFY_MAX_HZ = 880;
const SONIFY_MIN_PAN = -0.8;
const SONIFY_MAX_PAN = 0.8;
const SONIFY_SAMPLES = 96;

function heightToFreq(y) {
  const clamped = Math.max(0, Math.min(1, y));
  return SONIFY_MIN_HZ * Math.pow(SONIFY_MAX_HZ / SONIFY_MIN_HZ, clamped);
}

function getSonifyProfile(curveId) {
  const samples = [];
  const peaks = [];
  const crossings = [];
  for (let i = 0; i < SONIFY_SAMPLES; i += 1) {
    const x = i / (SONIFY_SAMPLES - 1);
    let y;
    if (curveId === "parabola") {
      const u = (x - 0.5) * 2; // -1..1
      y = Math.max(0, Math.min(1, 0.08 + 0.88 * u * u));
    } else {
      // Constructive peak -> destructive cancellation -> constructive peak
      const env = Math.cos((x - 0.5) * Math.PI * 2) * 0.5 + 0.5;
      const carrier = Math.sin(x * Math.PI * 10);
      y = Math.max(0, Math.min(1, 0.5 + 0.44 * env * carrier));
    }
    samples.push(y);
  }
  for (let i = 2; i < SONIFY_SAMPLES - 2; i += 1) {
    if (samples[i] > 0.78 && samples[i] >= samples[i - 1] && samples[i] > samples[i + 1]) {
      if (peaks.length === 0 || i - peaks[peaks.length - 1] >= 8) peaks.push(i);
    }
    if ((samples[i - 1] - 0.5) * (samples[i] - 0.5) < 0) {
      if (crossings.length === 0 || i - crossings[crossings.length - 1] >= 8) crossings.push(i);
    }
  }
  return { samples, peaks, crossings };
}

function renderSonifyCurve(progress = 0) {
  const profile = getSonifyProfile(state.sonifyCurve);
  const w = 640;
  const h = 220;
  const padX = 36;
  const padY = 24;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const pts = profile.samples.map((v, i) => {
    const x = padX + (i / (SONIFY_SAMPLES - 1)) * plotW;
    const y = padY + (1 - v) * plotH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const scanX = padX + progress * plotW;
  const idx = Math.min(SONIFY_SAMPLES - 1, Math.max(0, Math.round(progress * (SONIFY_SAMPLES - 1))));
  const val = profile.samples[idx];
  const scanY = padY + (1 - val) * plotH;

  let refWave = "";
  if (state.sonifyCurve === "wave") {
    const ptsA = [];
    const ptsB = [];
    for (let i = 0; i < SONIFY_SAMPLES; i += 1) {
      const tNorm = i / (SONIFY_SAMPLES - 1);
      const x = padX + tNorm * plotW;
      const yA = padY + (0.5 - 0.22 * Math.sin(tNorm * Math.PI * 10)) * plotH;
      const yB = padY + (0.5 - 0.22 * Math.sin(tNorm * Math.PI * 10 + (tNorm - 0.5) * Math.PI * 2)) * plotH;
      ptsA.push(`${x.toFixed(1)},${yA.toFixed(1)}`);
      ptsB.push(`${x.toFixed(1)},${yB.toFixed(1)}`);
    }
    refWave = `
      <polyline points="${ptsA.join(" ")}" fill="none" stroke="var(--svg-wave-a)" stroke-width="1.5" opacity="0.45" />
      <polyline points="${ptsB.join(" ")}" fill="none" stroke="var(--svg-wave-b)" stroke-width="1.5" opacity="0.45" stroke-dasharray="4 4" />`;
  }

  const label = state.sonifyCurve === "parabola" ? "y = x² (vertex minimum at center)" : "Wave 1 + Wave 2 (Constructive → Destructive → Constructive)";
  const svg = `
    <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeXml(label)}">
      <rect x="0" y="0" width="${w}" height="${h}" rx="8" fill="var(--svg-bg)" />
      <line x1="${padX}" y1="${padY + plotH / 2}" x2="${w - padX}" y2="${padY + plotH / 2}" stroke="var(--svg-muted)" stroke-width="1.2" stroke-dasharray="4 5" />
      <line x1="${padX}" y1="${padY}" x2="${padX}" y2="${h - padY}" stroke="var(--svg-muted)" stroke-width="1.5" />
      <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="var(--svg-muted)" stroke-width="1.5" />
      ${refWave}
      <polyline points="${pts.join(" ")}" fill="none" stroke="var(--svg-wave-sum)" stroke-width="3.2" stroke-linejoin="round" />
      <line x1="${scanX.toFixed(1)}" y1="${padY - 4}" x2="${scanX.toFixed(1)}" y2="${h - padY + 4}" stroke="var(--svg-accent)" stroke-width="2.6" />
      <circle cx="${scanX.toFixed(1)}" cy="${scanY.toFixed(1)}" r="6" fill="var(--svg-accent)" stroke="var(--svg-bg)" stroke-width="2" />
      <text x="${padX}" y="15" fill="var(--svg-muted)" font-size="11" font-weight="700" font-family="var(--font-mono)">880 Hz (High)</text>
      <text x="${w - padX}" y="15" text-anchor="end" fill="var(--svg-muted)" font-size="11" font-weight="700" font-family="var(--font-mono)">${escapeXml(state.sonifyCurve === "parabola" ? "y = x²" : "∑ Waves")}</text>
      <text x="${padX}" y="${h - 6}" fill="var(--svg-muted)" font-size="11" font-weight="700" font-family="var(--font-mono)">220 Hz · Pan -0.8 (L)</text>
      <text x="${w - padX}" y="${h - 6}" text-anchor="end" fill="var(--svg-muted)" font-size="11" font-weight="700" font-family="var(--font-mono)">Pan +0.8 (R)</text>
    </svg>`;
  $("sonify-stage").innerHTML = svg;

  const hz = Math.round(heightToFreq(val));
  const pan = SONIFY_MIN_PAN + (SONIFY_MAX_PAN - SONIFY_MIN_PAN) * progress;
  $("sonify-hz").textContent = `${hz} Hz`;
  $("sonify-pan").textContent = `${pan >= 0 ? "+" : ""}${pan.toFixed(2)}`;
  $("sonify-pct").textContent = `${Math.round(progress * 100)}%`;
  $("pan-thumb").style.left = `${(progress * 100).toFixed(1)}%`;
}

function stopSonification() {
  state.sonifyRunId += 1;
  state.sonifyPlaying = false;
  if (state.sonifyRaf) {
    window.cancelAnimationFrame(state.sonifyRaf);
    state.sonifyRaf = null;
  }
  if (state.sonifyTimer) {
    window.clearInterval(state.sonifyTimer);
    state.sonifyTimer = null;
  }
  if (state.sonifyFinishTimer) {
    window.clearTimeout(state.sonifyFinishTimer);
    state.sonifyFinishTimer = null;
  }
  state.sonifyOscs.forEach((osc) => {
    try { osc.stop(); } catch { /* already stopped */ }
  });
  state.sonifyOscs = [];
  state.sonifyNodes.forEach((n) => {
    try { n.disconnect(); } catch { /* already disconnected */ }
  });
  state.sonifyNodes = [];
  if (state.sonifyCtx) {
    const ctx = state.sonifyCtx;
    state.sonifyCtx = null;
    if (ctx.state !== "closed") {
      ctx.close().catch(() => {});
    }
  }
  const btn = $("btn-sonify-play");
  if (btn) btn.textContent = t("t3Play");
}

function playSonification() {
  if (state.sonifyPlaying) {
    stopSonification();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    announce("Web Audio API not supported in this browser.");
    return;
  }

  stopSonification();
  const runId = ++state.sonifyRunId;
  const profile = getSonifyProfile(state.sonifyCurve);
  const durationMs = state.sonifySpeed === "slow" ? 6000 : 3200;
  const durationSec = durationMs / 1000;

  let ctx;
  try {
    ctx = new AudioCtx();
  } catch {
    announce("Failed to start AudioContext.");
    return;
  }
  state.sonifyCtx = ctx;
  state.sonifyPlaying = true;
  if (ctx.state === "suspended" && typeof ctx.resume === "function") {
    ctx.resume().catch(() => {});
  }
  $("btn-sonify-play").textContent = t("t3Stop");

  const now = ctx.currentTime + 0.02;
  const osc = ctx.createOscillator();
  osc.type = "triangle";

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(2200, now);
  filter.Q.setValueAtTime(0.7, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.14, now + 0.06);
  gain.gain.setValueAtTime(0.14, now + Math.max(0.1, durationSec - 0.1));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 0.04);

  osc.connect(filter);
  filter.connect(gain);

  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(SONIFY_MIN_PAN, now);
    panner.pan.linearRampToValueAtTime(SONIFY_MAX_PAN, now + durationSec);
    gain.connect(panner);
    panner.connect(ctx.destination);
    state.sonifyNodes.push(panner);
  } else {
    gain.connect(ctx.destination);
  }
  state.sonifyNodes.push(osc, filter, gain);
  state.sonifyOscs.push(osc);

  osc.frequency.setValueAtTime(heightToFreq(profile.samples[0]), now);
  for (let i = 1; i < profile.samples.length; i += 1) {
    const time = now + (i / (profile.samples.length - 1)) * durationSec;
    osc.frequency.linearRampToValueAtTime(heightToFreq(profile.samples[i]), time);
  }
  osc.start(now);
  osc.stop(now + durationSec + 0.06);

  // Soft peak chimes
  profile.peaks.forEach((idx) => {
    const rel = idx / (profile.samples.length - 1);
    const tChime = now + rel * durationSec;
    const ch = ctx.createOscillator();
    ch.type = "sine";
    ch.frequency.setValueAtTime(Math.min(1760, heightToFreq(profile.samples[idx]) * 1.5), tChime);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, tChime);
    cg.gain.exponentialRampToValueAtTime(0.055, tChime + 0.01);
    cg.gain.exponentialRampToValueAtTime(0.0001, tChime + 0.16);
    ch.connect(cg);
    if (typeof ctx.createStereoPanner === "function") {
      const cp = ctx.createStereoPanner();
      cp.pan.setValueAtTime(SONIFY_MIN_PAN + (SONIFY_MAX_PAN - SONIFY_MIN_PAN) * rel, tChime);
      cg.connect(cp);
      cp.connect(ctx.destination);
      state.sonifyNodes.push(cp);
    } else {
      cg.connect(ctx.destination);
    }
    state.sonifyNodes.push(ch, cg);
    state.sonifyOscs.push(ch);
    ch.start(tChime);
    ch.stop(tChime + 0.18);
  });

  const startPerf = performance.now();
  if (prefersReducedMotion()) {
    state.sonifyTimer = window.setInterval(() => {
      if (state.sonifyRunId !== runId) return;
      const raw = Math.min(1, (performance.now() - startPerf) / durationMs);
      renderSonifyCurve(Math.round(raw * 10) / 10);
    }, Math.max(120, Math.round(durationMs / 10)));
  } else {
    const tick = () => {
      if (state.sonifyRunId !== runId) return;
      const p = Math.min(1, (performance.now() - startPerf) / durationMs);
      renderSonifyCurve(p);
      if (p < 1) state.sonifyRaf = window.requestAnimationFrame(tick);
    };
    state.sonifyRaf = window.requestAnimationFrame(tick);
  }

  state.sonifyFinishTimer = window.setTimeout(() => {
    if (state.sonifyRunId !== runId) return;
    renderSonifyCurve(1);
    stopSonification();
    announce("Sonification sweep complete.");
  }, durationMs + 90);

  announce(`Playing ${state.sonifyCurve} stereo sweep (${state.sonifySpeed}).`);
}

// ---------- Tab 4: BANA Tactile SVG & .BRF Exporter (mirrors api/app/accessibility/tactile_svg.py) ----------
function generateTactileSvgString() {
  const preset = TACTILE_PRESETS[state.tactilePreset];
  const size = TACTILE_PAGE_SIZES[state.tactileSize];
  const { w, h, wPhys, hPhys, label } = size;
  const margin = 48;
  const headerH = 92;
  const legendH = state.tactileShowLegend ? 228 : 164;
  const diagramTop = margin + headerH;
  const diagramH = h - diagramTop - legendH - margin;
  const diagramW = w - 2 * margin;
  const artW = diagramW * 0.56;
  const calloutX = margin + artW + 32;
  const calloutW = diagramW - artW - 36;
  const cx = margin + artW * 0.5;
  const cy = diagramTop + diagramH * 0.5;
  const radius = Math.min(artW, diagramH) * 0.34;
  const count = preset.items.length;
  const calloutH = 60;
  const slotTop = diagramTop + 20;
  const slotSpan = diagramH - 40 - calloutH;
  const slotStep = count > 1 ? slotSpan / (count - 1) : 0;

  // Place pentagonal nodes, then order callout slots top-to-bottom so ZERO leader lines cross
  // each other, the pentagon interior, or the center hatched circle.
  const rawNodes = preset.items.map((item, idx) => {
    const angle = (2 * Math.PI * idx) / count - Math.PI / 2;
    const nx = cx + radius * Math.cos(angle);
    const ny = cy + radius * Math.sin(angle);
    return { ...item, idx, nx, ny };
  });

  // Deterministic non-crossing vertical slot order for 5 pentagonal points:
  // Slot 0 (topmost): idx 4 (top-left E) — exits straight UP above A
  // Slot 1:           idx 0 (top A)      — exits straight RIGHT
  // Slot 2:           idx 1 (right B)    — exits straight RIGHT
  // Slot 3:           idx 2 (bot-right C)— exits straight RIGHT
  // Slot 4 (bottom):  idx 3 (bot-left D) — exits straight DOWN below C
  const slotOrder = count === 5 ? [4, 0, 1, 2, 3] : rawNodes.map((_, i) => i);
  const slotIndexByNode = new Map();
  slotOrder.forEach((nodeIdx, slotIdx) => slotIndexByNode.set(nodeIdx, slotIdx));

  const nodes = rawNodes.map((n) => {
    const slotIdx = slotIndexByNode.get(n.idx);
    return {
      ...n,
      slotIdx,
      bx: calloutX,
      by: slotTop + slotIdx * slotStep,
      bw: calloutW,
      bh: calloutH,
    };
  });

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wPhys}" height="${hPhys}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeXml(preset.title)} BANA Tactile Graphic">`,
    `  <title>${escapeXml(preset.title)} — BANA Tactile Graphic</title>`,
    `  <desc>High-contrast black-on-white swell-paper diagram (${escapeXml(label)}) with ${count} collision-free Braille callouts.</desc>`,
    `  <defs>`,
    `    <pattern id="bana-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`,
    `      <line x1="0" y1="0" x2="0" y2="12" stroke="#000000" stroke-width="2" />`,
    `    </pattern>`,
    `    <pattern id="bana-dots" width="20" height="20" patternUnits="userSpaceOnUse">`,
    `      <circle cx="2" cy="2" r="1.1" fill="#94a3b8" />`,
    `    </pattern>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff" />`,
  ];

  if (state.tactileDotGrid) {
    parts.push(`  <rect x="${margin}" y="${margin}" width="${diagramW}" height="${h - 2 * margin}" fill="url(#bana-dots)" />`);
  }

  parts.push(
    `  <rect x="${margin - 10}" y="${margin - 10}" width="${diagramW + 20}" height="${h - 2 * margin + 20}" fill="none" stroke="#000000" stroke-width="3" />`,
    `  <text x="${margin}" y="${margin + 28}" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#000000">${escapeXml(preset.title)}</text>`,
    state.tactileShowLegend
      ? `  <text x="${margin}" y="${margin + 60}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="20" fill="#000000">${escapeXml(preset.titleBraille)}</text>`
      : "",
    `  <text x="${w - margin}" y="${margin + 26}" text-anchor="end" font-family="monospace" font-size="12" font-weight="700" fill="#000000">BANA TACTILE · ${escapeXml(label)}</text>`,
    `  <text x="${w - margin}" y="${margin + 46}" text-anchor="end" font-family="monospace" font-size="11" fill="#000000">${escapeXml(wPhys)} × ${escapeXml(hPhys)} · Swell Paper</text>`,
    `  <line x1="${margin}" y1="${margin + 76}" x2="${w - margin}" y2="${margin + 76}" stroke="#000000" stroke-width="2.5" />`,
    `  <line x1="${margin + 12}" y1="${cy.toFixed(1)}" x2="${(margin + artW - 12).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#000000" stroke-width="2" stroke-dasharray="4,10" />`,
    `  <line x1="${cx.toFixed(1)}" y1="${diagramTop + 16}" x2="${cx.toFixed(1)}" y2="${diagramTop + diagramH - 16}" stroke="#000000" stroke-width="2" stroke-dasharray="4,10" />`,
    `  <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(radius * 0.52).toFixed(1)}" fill="url(#bana-hatch)" stroke="#000000" stroke-width="3.5" />`
  );

  // Dashed ray edges
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    parts.push(`  <line x1="${a.nx.toFixed(1)}" y1="${a.ny.toFixed(1)}" x2="${b.nx.toFixed(1)}" y2="${b.ny.toFixed(1)}" stroke="#000000" stroke-width="2.6" stroke-dasharray="14,13" />`);
  }

  // Leader lines: ordered orthogonally with mathematically zero crossings across nodes,
  // pentagon edges, central hatched circle, or sibling leaders in the callout gutter.
  const orderedNodes = [...nodes].sort((a, b) => a.slotIdx - b.slotIdx);
  orderedNodes.forEach((n) => {
    const tx = n.bx;
    const ty = n.by + n.bh / 2;
    if (count === 5 && n.idx === 4) {
      // Top-left E: exit straight UP to slot 0 rail (strictly above node A), then RIGHT into box
      const pts = `${n.nx.toFixed(1)},${(n.ny - 15).toFixed(1)} ${n.nx.toFixed(1)},${ty.toFixed(1)} ${tx.toFixed(1)},${ty.toFixed(1)}`;
      parts.push(`  <polyline points="${pts}" fill="none" stroke="#000000" stroke-width="2" stroke-linejoin="round" />`);
    } else if (count === 5 && n.idx === 3) {
      // Bottom-left D: exit straight DOWN to slot 4 rail (strictly below node C), then RIGHT into box
      const pts = `${n.nx.toFixed(1)},${(n.ny + 15).toFixed(1)} ${n.nx.toFixed(1)},${ty.toFixed(1)} ${tx.toFixed(1)},${ty.toFixed(1)}`;
      parts.push(`  <polyline points="${pts}" fill="none" stroke="#000000" stroke-width="2" stroke-linejoin="round" />`);
    } else {
      // Right-facing A, B, C: exit RIGHT rim to dedicated elbow X in gutter, step cleanly to slot Y
      const elbowX = tx - 26 - Math.max(0, 2 - n.slotIdx) * 14;
      const pts = `${(n.nx + 15).toFixed(1)},${n.ny.toFixed(1)} ${elbowX.toFixed(1)},${n.ny.toFixed(1)} ${elbowX.toFixed(1)},${ty.toFixed(1)} ${tx.toFixed(1)},${ty.toFixed(1)}`;
      parts.push(`  <polyline points="${pts}" fill="none" stroke="#000000" stroke-width="2" stroke-linejoin="round" />`);
    }
  });
  nodes.forEach((n) => {
    parts.push(
      `  <circle cx="${n.nx.toFixed(1)}" cy="${n.ny.toFixed(1)}" r="15" fill="#ffffff" stroke="#000000" stroke-width="3" />`,
      `  <text x="${n.nx.toFixed(1)}" y="${(n.ny + 5).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#000000">${n.key}</text>`
    );
  });
  orderedNodes.forEach((n) => {
    parts.push(
      `  <rect x="${n.bx.toFixed(1)}" y="${n.by.toFixed(1)}" width="${n.bw.toFixed(1)}" height="${n.bh.toFixed(1)}" rx="4" fill="#ffffff" stroke="#000000" stroke-width="2" />`,
      `  <text x="${(n.bx + 10).toFixed(1)}" y="${(n.by + 20).toFixed(1)}" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#000000">${n.key}: ${escapeXml(n.label.slice(0, 26))}</text>`,
      state.tactileShowLegend
        ? `  <text x="${(n.bx + 10).toFixed(1)}" y="${(n.by + n.bh - 10).toFixed(1)}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="14" fill="#000000">${escapeXml(n.braille.slice(0, 18))}</text>`
        : ""
    );
  });

  // Legend
  const ly = h - margin - legendH + 12;
  parts.push(
    `  <rect x="${margin}" y="${ly}" width="${diagramW}" height="${legendH - 16}" fill="#ffffff" stroke="#000000" stroke-width="2.5" />`,
    `  <text x="${margin + 14}" y="${ly + 26}" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#000000">TACTILE KEY / LEGEND</text>`,
    `  <line x1="${margin + 16}" y1="${ly + 52}" x2="${margin + 68}" y2="${ly + 52}" stroke="#000000" stroke-width="3.5" />`,
    `  <text x="${margin + 80}" y="${ly + 56}" font-family="Arial, sans-serif" font-size="12" fill="#000000">Primary outline / shape</text>`,
    `  <line x1="${margin + 16}" y1="${ly + 80}" x2="${margin + 68}" y2="${ly + 80}" stroke="#000000" stroke-width="2.6" stroke-dasharray="14,13" />`,
    `  <text x="${margin + 80}" y="${ly + 84}" font-family="Arial, sans-serif" font-size="12" fill="#000000">Ray / flow / connection</text>`,
    `  <line x1="${margin + 16}" y1="${ly + 108}" x2="${margin + 68}" y2="${ly + 108}" stroke="#000000" stroke-width="2" stroke-dasharray="4,13" />`,
    `  <text x="${margin + 80}" y="${ly + 112}" font-family="Arial, sans-serif" font-size="12" fill="#000000">Axis / reference</text>`,
    `  <rect x="${margin + 16}" y="${ly + 128}" width="52" height="16" fill="url(#bana-hatch)" stroke="#000000" stroke-width="2" />`,
    `  <text x="${margin + 80}" y="${ly + 140}" font-family="Arial, sans-serif" font-size="12" fill="#000000">Filled region (cross-hatch)</text>`,
    `  <text x="${margin + diagramW * 0.48}" y="${ly + 26}" font-family="monospace" font-size="11" font-weight="700" fill="#000000">Tiger / ViewPlus / Index Ready</text>`
  );

  if (state.tactileShowLegend) {
    preset.items.forEach((item, idx) => {
      parts.push(`  <text x="${margin + diagramW * 0.48}" y="${ly + 56 + idx * 24}" font-family="DejaVu Sans, Segoe UI Symbol, sans-serif" font-size="13" fill="#000000">${item.key}: ${escapeXml(item.braille.slice(0, 18))}</text>`);
    });
  }
  parts.push(`</svg>`);
  return parts.filter(Boolean).join("\n");
}

function generateBrfText() {
  const preset = TACTILE_PRESETS[state.tactilePreset];
  const size = TACTILE_PAGE_SIZES[state.tactileSize];
  const asciiPaper = size.label.replaceAll("×", "x").replace(/[^\x20-\x7E]/g, "").toUpperCase();
  const lines = [
    `STEMSENSE BANA TACTILE BRF`,
    `PAPER: ${asciiPaper}`,
    `TITLE: ${preset.titleBrf}`,
    `----------------------------------------`,
    ...preset.items.map((it) => `${it.key}: ${it.brf}`),
    `----------------------------------------`,
    `END OF PAGE`,
  ];
  return lines.join("\r\n") + "\r\n";
}

function renderTactile() {
  $("tactile-preset-select").value = state.tactilePreset;
  $("tactile-size-select").value = state.tactileSize;
  $("tactile-dot-grid").checked = state.tactileDotGrid;
  $("tactile-show-legend").checked = state.tactileShowLegend;
  $("tactile-preview").innerHTML = generateTactileSvgString();

  const preset = TACTILE_PRESETS[state.tactilePreset];
  const tbody = $("tactile-legend-body");
  tbody.innerHTML = "";
  preset.items.forEach((it) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${it.key}</strong></td>
      <td>${escapeXml(it.label)}</td>
      <td>${escapeXml(it.code)}</td>
      <td style="font-family:var(--font-braille);font-size:1rem;">${escapeXml(it.braille)}</td>
      <td style="font-family:var(--font-mono);">${escapeXml(it.brf)}</td>`;
    tbody.appendChild(tr);
  });
}

function triggerBlobDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const st = $("tactile-status");
  if (st) st.textContent = `${t("t4Downloaded")} ${filename}`;
  announce(`${t("t4Downloaded")} ${filename}`);
}

// ---------- Tab 5: Live Classroom Sync Simulator ----------
function renderClassroom() {
  const diag = DIAGRAMS[state.syncDiagram];
  const teacherStep = diag.steps[state.syncTeacherStep];
  const studentStep = diag.steps[state.syncStudentStep];
  const sLang = state.syncStudentLang;
  const sI18n = I18N[sLang];

  $("sync-latency-val").textContent = `${state.syncLatencyMs.toFixed(2)} ms`;
  $("sync-teacher-diag").textContent = diag.title.en;
  $("sync-teacher-step-title").textContent = `Step ${state.syncTeacherStep + 1}/${diag.steps.length}: ${teacherStep.title.en}`;
  $("sync-teacher-step-body").textContent = teacherStep.narration.en;
  $("sync-repeat-count").textContent = String(state.syncRepeatRequests);

  const studentPane = $("sync-student-pane");
  studentPane.setAttribute("data-student-theme", state.syncStudentTheme);
  $("sync-student-title").textContent = sI18n.t5StudentTitle;
  $("sync-student-diag").textContent = diag.title[sLang];
  $("sync-student-step-title").textContent = `${sLang === "hi" ? "चरण" : "Step"} ${state.syncStudentStep + 1}/${diag.steps.length}: ${studentStep.title[sLang]}`;
  $("sync-student-step-body").textContent = studentStep.narration[sLang];
  $("btn-sync-explore").textContent = state.syncStudentExploring ? sI18n.t5Resync : sI18n.t5Explore;
  $("btn-sync-explore").setAttribute("aria-pressed", state.syncStudentExploring ? "true" : "false");
  $("btn-sync-req-repeat").textContent = sI18n.t5ReqRepeat;
  $("btn-sync-st-theme").textContent = state.syncStudentTheme === "dark-hc" ? sI18n.t5ThemeStd : sI18n.t5ThemeDarkHC;
  $("btn-sync-st-lang").textContent = state.syncStudentLang === "en" ? "Switch: हिन्दी" : "Switch: EN";

  const bufBanner = $("sync-buffer-banner");
  if (state.syncStudentExploring && state.syncPendingStep !== null) {
    bufBanner.hidden = false;
    $("sync-buffer-text").textContent = `${sI18n.t5MovedPrefix} ${state.syncPendingStep + 1}`;
    $("btn-sync-banner-resync").textContent = sI18n.t5Resync;
  } else {
    bufBanner.hidden = true;
  }

  const quizBox = $("sync-quiz-box");
  if (state.syncQuizActive) {
    const q = LIVE_QUIZZES[state.syncDiagram];
    quizBox.hidden = false;
    $("sync-quiz-heading").textContent = sI18n.t5QuizLabel;
    $("sync-quiz-text").textContent = q[sLang];
    $("sync-quiz-ans").textContent = state.syncQuizAnswerShown ? q.answer[sLang] : "";
    $("btn-sync-quiz-ans").textContent = sLang === "hi" ? "उत्तर दिखाएँ" : "Reveal Answer";
  } else {
    quizBox.hidden = true;
  }
}

function measureSyncUpdate(fn) {
  const t0 = performance.now();
  fn();
  renderClassroom();
  state.syncLatencyMs = Math.max(0.05, performance.now() - t0);
  $("sync-latency-val").textContent = `${state.syncLatencyMs.toFixed(2)} ms`;
}

// ---------- Wiring ----------
function init() {
  // Restore persisted prefs
  try {
    const savedTheme = localStorage.getItem(STORAGE_KEYS.theme);
    if (savedTheme && ["standard", "dark", "high-contrast", "dyslexia"].includes(savedTheme)) {
      state.theme = savedTheme;
    }
    const savedLang = localStorage.getItem(STORAGE_KEYS.lang);
    if (savedLang === "hi" || savedLang === "en") state.lang = savedLang;
    state.srFirst = localStorage.getItem(STORAGE_KEYS.srFirst) === "1";
  } catch {
    // Ignore
  }

  applyTheme(state.theme);
  applyLang(state.lang);
  applySrFirst(state.srFirst);

  document.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.setTheme));
  });
  document.querySelectorAll("[data-set-lang]").forEach((btn) => {
    btn.addEventListener("click", () => applyLang(btn.dataset.setLang));
  });
  $("btn-sr-first").addEventListener("click", () => applySrFirst(!state.srFirst));

  // Tabs (ARIA left/right/home/end)
  TAB_IDS.forEach((id, idx) => {
    const btn = $(id);
    btn.addEventListener("click", () => selectTab(id, false));
    btn.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        selectTab(TAB_IDS[(idx + 1) % TAB_IDS.length], true);
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        selectTab(TAB_IDS[(idx - 1 + TAB_IDS.length) % TAB_IDS.length], true);
      } else if (ev.key === "Home") {
        ev.preventDefault();
        selectTab(TAB_IDS[0], true);
      } else if (ev.key === "End") {
        ev.preventDefault();
        selectTab(TAB_IDS[TAB_IDS.length - 1], true);
      }
    });
  });

  // Tab 1 controls
  $("tour-diagram-select").addEventListener("change", (ev) => {
    stopTourPlayback();
    state.diagramId = ev.target.value;
    state.tourStep = 0;
    renderTour(false);
  });
  $("btn-tour-prev").addEventListener("click", () => tourStepMove(-1));
  $("btn-tour-next").addEventListener("click", () => tourStepMove(1));
  $("btn-tour-repeat").addEventListener("click", () => renderTour(true));
  $("btn-tour-play").addEventListener("click", toggleTourPlayback);
  $("btn-tour-mute").addEventListener("click", () => {
    stopTourPlayback();
    stopSpeech();
    announce("Speech stopped.");
  });
  $("tour-speed").addEventListener("change", (ev) => {
    state.speechRate = parseFloat(ev.target.value) || 1.0;
  });

  // Global keyboard shortcuts for Guided Tour (respects NVDA/JAWS Alt+Shift remapping!)
  document.addEventListener("keydown", (ev) => {
    const tag = (ev.target && ev.target.tagName) || "";
    if (["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
    if (state.activeTab !== "tab-tour") return;

    if (state.srFirst) {
      if (ev.altKey && ev.shiftKey) {
        if (ev.key === "1") { ev.preventDefault(); tourStepMove(-1); }
        else if (ev.key === "2") { ev.preventDefault(); renderTour(true); }
        else if (ev.key === "3") { ev.preventDefault(); tourStepMove(1); }
        else if (ev.key === "5") { ev.preventDefault(); toggleTourPlayback(); }
      }
    } else if (!ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      if (ev.key === "1") { ev.preventDefault(); tourStepMove(-1); }
      else if (ev.key === "2") { ev.preventDefault(); renderTour(true); }
      else if (ev.key === "3") { ev.preventDefault(); tourStepMove(1); }
      else if (ev.key === "5") { ev.preventDefault(); toggleTourPlayback(); }
    }
  });

  // Tab 2 controls
  $("math-eq-select").addEventListener("change", (ev) => {
    state.eqId = ev.target.value;
    state.path = [];
    renderMathTree(true);
  });
  $("btn-math-into").addEventListener("click", () => mathNav("into"));
  $("btn-math-out").addEventListener("click", () => mathNav("out"));
  $("btn-math-prev").addEventListener("click", () => mathNav("prev"));
  $("btn-math-next").addEventListener("click", () => mathNav("next"));
  $("btn-math-root").addEventListener("click", () => mathNav("root"));
  $("btn-math-speak").addEventListener("click", () => mathNav("speak"));
  $("btn-copy-braille").addEventListener("click", async () => {
    const eq = getCurrentEquation();
    const { node } = getNodeByPath(eq.tree, state.path);
    const st = $("math-copy-status");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(node.nemeth);
      } else {
        throw new Error("no clipboard");
      }
      st.textContent = t("t2Copied");
      announce(t("t2Copied"));
    } catch {
      st.textContent = t("t2CopyFail");
      announce(t("t2CopyFail"));
    }
  });
  $("btn-copy-ueb").addEventListener("click", async () => {
    const eq = getCurrentEquation();
    const { node } = getNodeByPath(eq.tree, state.path);
    const st = $("math-ueb-copy-status");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(node.ueb);
      } else {
        throw new Error("no clipboard");
      }
      st.textContent = t("t2CopiedUeb");
      announce(t("t2CopiedUeb"));
    } catch {
      st.textContent = t("t2CopyFail");
      announce(t("t2CopyFail"));
    }
  });
  $("math-explorer-zone").addEventListener("keydown", (ev) => {
    if (["INPUT", "SELECT", "TEXTAREA"].includes(ev.target.tagName)) return;
    if (ev.key === "ArrowDown") { ev.preventDefault(); mathNav("into"); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); mathNav("out"); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); mathNav("prev"); }
    else if (ev.key === "ArrowRight") { ev.preventDefault(); mathNav("next"); }
    else if (ev.key === "Home") { ev.preventDefault(); mathNav("root"); }
    else if (ev.key === " ") { ev.preventDefault(); mathNav("speak"); }
  });

  // Tab 3 controls
  $("sonify-curve-select").addEventListener("change", (ev) => {
    stopSonification();
    state.sonifyCurve = ev.target.value;
    renderSonifyCurve(0);
  });
  $("sonify-speed-select").addEventListener("change", (ev) => {
    state.sonifySpeed = ev.target.value;
  });
  $("btn-sonify-play").addEventListener("click", playSonification);

  // Tab 4 controls
  $("tactile-preset-select").addEventListener("change", (ev) => {
    state.tactilePreset = ev.target.value;
    renderTactile();
  });
  $("tactile-size-select").addEventListener("change", (ev) => {
    state.tactileSize = ev.target.value;
    renderTactile();
  });
  $("tactile-dot-grid").addEventListener("change", (ev) => {
    state.tactileDotGrid = ev.target.checked;
    renderTactile();
  });
  $("tactile-show-legend").addEventListener("change", (ev) => {
    state.tactileShowLegend = ev.target.checked;
    renderTactile();
  });
  $("btn-dl-svg").addEventListener("click", () => {
    triggerBlobDownload(
      generateTactileSvgString(),
      `stemsense-${state.tactilePreset}-${state.tactileSize}.svg`,
      "image/svg+xml;charset=utf-8"
    );
  });
  $("btn-dl-brf").addEventListener("click", () => {
    triggerBlobDownload(
      generateBrfText(),
      `stemsense-${state.tactilePreset}-${state.tactileSize}.brf`,
      "text/plain;charset=utf-8"
    );
  });

  // Tab 5 controls
  $("btn-sync-next").addEventListener("click", () => {
    measureSyncUpdate(() => {
      const diag = DIAGRAMS[state.syncDiagram];
      state.syncTeacherStep = (state.syncTeacherStep + 1) % diag.steps.length;
      if (state.syncStudentExploring) {
        state.syncPendingStep = state.syncTeacherStep;
      } else {
        state.syncStudentStep = state.syncTeacherStep;
        state.syncPendingStep = null;
      }
    });
  });
  $("btn-sync-switch-diag").addEventListener("click", () => {
    measureSyncUpdate(() => {
      state.syncDiagram = state.syncDiagram === "kirchhoff" ? "interference" : "kirchhoff";
      state.syncTeacherStep = 0;
      state.syncStudentStep = 0;
      state.syncPendingStep = null;
      state.syncQuizActive = false;
      state.syncQuizAnswerShown = false;
    });
  });
  $("btn-sync-quiz").addEventListener("click", () => {
    measureSyncUpdate(() => {
      state.syncQuizActive = !state.syncQuizActive;
      state.syncQuizAnswerShown = false;
    });
  });
  $("btn-sync-explore").addEventListener("click", () => {
    if (state.syncStudentExploring) {
      state.syncStudentExploring = false;
      state.syncStudentStep = state.syncTeacherStep;
      state.syncPendingStep = null;
    } else {
      state.syncStudentExploring = true;
    }
    renderClassroom();
  });
  $("btn-sync-banner-resync").addEventListener("click", () => {
    state.syncStudentExploring = false;
    state.syncStudentStep = state.syncTeacherStep;
    state.syncPendingStep = null;
    renderClassroom();
  });
  $("btn-sync-req-repeat").addEventListener("click", () => {
    measureSyncUpdate(() => {
      state.syncRepeatRequests += 1;
    });
    announce(`Repeat requested (${state.syncRepeatRequests}).`);
  });
  $("btn-sync-st-theme").addEventListener("click", () => {
    state.syncStudentTheme = state.syncStudentTheme === "dark-hc" ? "standard" : "dark-hc";
    renderClassroom();
  });
  $("btn-sync-st-lang").addEventListener("click", () => {
    state.syncStudentLang = state.syncStudentLang === "en" ? "hi" : "en";
    renderClassroom();
  });
  $("btn-sync-quiz-ans").addEventListener("click", () => {
    state.syncQuizAnswerShown = true;
    renderClassroom();
  });

  // Initial renders
  selectTab("tab-tour", false);
  renderTour(false);
  renderMathTree(false);
  renderSonifyCurve(0);
  renderTactile();
  renderClassroom();
}

document.addEventListener("DOMContentLoaded", init);
