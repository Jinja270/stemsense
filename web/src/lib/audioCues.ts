import type { PageBlock } from "@/types/stemsense";

export type EarconKind =
  | "start"
  | "diagram"
  | "equation"
  | "table"
  | "nodeTick"
  | "pageLoaded"
  | "pageEnd"
  | "askOpen"
  | "askClose"
  | "correct"
  | "wrong"
  | "toggleOn"
  | "toggleOff"
  | "classLive"
  | "teacherReply"
  | "quizAlert"
  | "micReady"
  | "remoteJump"
  | "teacherMoved"
  | "reconnect"
  | "tick"
  | "success"
  | "error";

let sharedCtx: AudioContext | null = null;
let cuesEnabled = true;
let unlockBound = false;

function bindAudioUnlock(): void {
  if (unlockBound || typeof window === "undefined") return;
  unlockBound = true;
  const unlock = () => {
    const ctx = ensureRawAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    if (ctx.state === "running") {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    }
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
  window.addEventListener("touchstart", unlock, true);
}

function ensureRawAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctx();
  }
  return sharedCtx;
}

if (typeof window !== "undefined") {
  bindAudioUnlock();
}

export function setEarconsEnabled(enabled: boolean): void {
  cuesEnabled = enabled;
}

export function areEarconsEnabled(): boolean {
  return cuesEnabled;
}

function getAudioContext(): AudioContext | null {
  bindAudioUnlock();
  const ctx = ensureRawAudioContext();
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak = 0.08,
  type: OscillatorType = "sine",
  pan = 0
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    gain.connect(panner);
    panner.connect(ctx.destination);
  } else {
    gain.connect(ctx.destination);
  }

  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/**
 * Play a subtle non-verbal audio earcon so blind learners feel structure and transitions instantly.
 * `pan` (-1 left .. +1 right) lets diagram node ticks reflect position across the figure.
 */
export function playEarcon(kind: EarconKind, pan = 0): void {
  if (!cuesEnabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const run = () => {
    try {
      switch (kind) {
        case "start":
          playTone(ctx, 440, 0, 0.09, 0.08, "triangle");
          playTone(ctx, 554.37, 0.07, 0.12, 0.08, "triangle");
          break;
        case "diagram":
          playTone(ctx, 392, 0, 0.16, 0.08, "triangle");
          playTone(ctx, 493.88, 0.08, 0.18, 0.07, "triangle");
          playTone(ctx, 587.33, 0.16, 0.24, 0.08, "sine");
          break;
        case "equation":
          playTone(ctx, 659.25, 0, 0.12, 0.07, "sine");
          playTone(ctx, 987.77, 0.08, 0.2, 0.06, "sine");
          break;
        case "table":
          playTone(ctx, 329.63, 0, 0.1, 0.075, "triangle");
          playTone(ctx, 440, 0.08, 0.12, 0.075, "triangle");
          break;
        case "nodeTick":
          playTone(ctx, 520 + pan * 90, 0, 0.055, 0.06, "triangle", pan);
          break;
        case "pageLoaded":
          playTone(ctx, 392, 0, 0.12, 0.075, "sine");
          playTone(ctx, 523.25, 0.09, 0.2, 0.08, "sine");
          break;
        case "pageEnd":
          playTone(ctx, 523.25, 0, 0.16, 0.075, "sine");
          playTone(ctx, 392, 0.14, 0.26, 0.075, "sine");
          break;
        case "askOpen":
          playTone(ctx, 523.25, 0, 0.08, 0.08, "sine");
          playTone(ctx, 659.25, 0.06, 0.12, 0.085, "sine");
          break;
        case "askClose":
          playTone(ctx, 659.25, 0, 0.08, 0.07, "sine");
          playTone(ctx, 440, 0.06, 0.11, 0.07, "sine");
          break;
        case "correct":
          playTone(ctx, 523.25, 0, 0.1, 0.1, "triangle");
          playTone(ctx, 659.25, 0.09, 0.12, 0.1, "triangle");
          playTone(ctx, 783.99, 0.18, 0.24, 0.11, "sine");
          break;
        case "wrong":
          playTone(ctx, 293.66, 0, 0.16, 0.08, "sawtooth");
          playTone(ctx, 246.94, 0.14, 0.24, 0.075, "triangle");
          break;
        case "toggleOn":
          playTone(ctx, 523.25, 0, 0.055, 0.11, "triangle");
          playTone(ctx, 659.25, 0.05, 0.075, 0.12, "sine");
          break;
        case "toggleOff":
          playTone(ctx, 587.33, 0, 0.055, 0.11, "triangle");
          playTone(ctx, 415.3, 0.05, 0.075, 0.1, "sine");
          break;
        case "classLive":
          playTone(ctx, 523.25, 0, 0.06, 0.18, "triangle");
          playTone(ctx, 659.25, 0.055, 0.06, 0.2, "triangle");
          playTone(ctx, 783.99, 0.11, 0.1, 0.22, "triangle");
          break;
        case "teacherReply":
          playTone(ctx, 587.33, 0, 0.075, 0.18, "triangle");
          playTone(ctx, 880, 0.075, 0.14, 0.22, "sine");
          break;
        case "quizAlert":
          playTone(ctx, 659.25, 0, 0.06, 0.19, "triangle");
          playTone(ctx, 880, 0.065, 0.11, 0.22, "triangle");
          break;
        case "micReady":
          playTone(ctx, 587.33, 0, 0.06, 0.14, "sine");
          playTone(ctx, 880, 0.05, 0.11, 0.16, "sine");
          break;
        case "remoteJump":
          playTone(ctx, 440, 0, 0.055, 0.11, "triangle");
          playTone(ctx, 659.25, 0.05, 0.09, 0.12, "triangle");
          break;
        case "teacherMoved":
          playTone(ctx, 392, 0, 0.065, 0.09, "sine");
          playTone(ctx, 493.88, 0.055, 0.11, 0.1, "sine");
          break;
        case "reconnect":
          playTone(ctx, 392, 0, 0.05, 0.11, "triangle");
          playTone(ctx, 523.25, 0.045, 0.055, 0.12, "triangle");
          playTone(ctx, 659.25, 0.09, 0.09, 0.13, "sine");
          break;
        case "tick":
          playTone(ctx, 987.77, 0, 0.04, 0.08, "triangle");
          break;
        case "success":
          playTone(ctx, 523.25, 0, 0.065, 0.12, "triangle");
          playTone(ctx, 783.99, 0.055, 0.12, 0.13, "sine");
          break;
        case "error":
          playTone(ctx, 311.13, 0, 0.075, 0.1, "sawtooth");
          playTone(ctx, 233.08, 0.065, 0.11, 0.1, "triangle");
          break;
      }
    } catch {
      // Web Audio errors must never disrupt reading
    }
  };

  if (ctx.state === "suspended") {
    void ctx.resume().then(run).catch(() => {});
    return;
  }
  run();
}

/**
 * Sonify a plot trend, circuit component loop, or diagram node sequence so blind learners
 * can literally hear shape, direction, and spatial layout.
 * Returns a short plain-language description suitable for aria-live / TTS.
 */
export function sonifyBlock(block: PageBlock, lang: "en" | "hi" = "en"): string {
  const ctx = cuesEnabled ? getAudioContext() : null;

  if (block.block_type === "diagram" && block.diagram) {
    const d = block.diagram;
    // Plot curve sweep left-to-right
    if (d.diagram_type === "plot" || d.curves.length > 0) {
      const curve = d.curves[0];
      const trendText = `${curve?.trend || ""} ${curve?.description || ""} ${d.key_trends.join(" ")}`.toLowerCase();
      let startF = 240;
      let midF = 440;
      let endF = 660;
      let desc =
        lang === "hi"
          ? "आलेख की ध्वनि बाएँ से दाएँ: बढ़ता रुझान।"
          : "Sonifying graph left to right: rising trend.";

      if (/decreas|fall|drop|downward|inverse/.test(trendText)) {
        startF = 660;
        midF = 440;
        endF = 240;
        desc =
          lang === "hi"
            ? "आलेख की ध्वनि बाएँ से दाएँ: घटता रुझान।"
            : "Sonifying graph left to right: falling trend.";
      } else if (/peak|bell|max|parabol|rise.*fall|up.*down/.test(trendText)) {
        startF = 260;
        midF = 680;
        endF = 260;
        desc =
          lang === "hi"
            ? "आलेख की ध्वनि बाएँ से दाएँ: शिखर तक बढ़ता है, फिर घटता है।"
            : "Sonifying graph left to right: rises to a peak, then falls.";
      } else if (/constant|flat|horizontal|plateau/.test(trendText)) {
        startF = 420;
        midF = 420;
        endF = 420;
        desc =
          lang === "hi"
            ? "आलेख की ध्वनि बाएँ से दाएँ: स्थिर सीधी रेखा।"
            : "Sonifying graph left to right: steady flat line.";
      } else if (/linear|proportional|straight|increas|ris/.test(trendText)) {
        startF = 240;
        midF = 460;
        endF = 680;
        desc =
          lang === "hi"
            ? "आलेख की ध्वनि बाएँ से दाएँ: लगातार बढ़ता रैखिक रुझान।"
            : "Sonifying graph left to right: steadily rising linear trend.";
      }

      if (ctx) {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const panner = typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;
        osc.type = "sine";
        osc.frequency.setValueAtTime(startF, now);
        osc.frequency.linearRampToValueAtTime(midF, now + 0.65);
        osc.frequency.linearRampToValueAtTime(endF, now + 1.3);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.09, now + 0.06);
        gain.gain.setValueAtTime(0.09, now + 1.2);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.38);

        osc.connect(gain);
        if (panner) {
          panner.pan.setValueAtTime(-0.85, now);
          panner.pan.linearRampToValueAtTime(0.85, now + 1.3);
          gain.connect(panner);
          panner.connect(ctx.destination);
        } else {
          gain.connect(ctx.destination);
        }
        osc.start(now);
        osc.stop(now + 1.42);
      }
      return desc;
    }

    // Circuit loop stereo ping across components
    if (d.diagram_type === "circuit" || d.components.length > 0) {
      const comps = d.components.length > 0 ? d.components : d.nodes;
      const count = Math.max(1, Math.min(8, comps.length));
      if (ctx) {
        for (let i = 0; i < count; i += 1) {
          const pan = count === 1 ? 0 : -0.85 + (1.7 * i) / (count - 1);
          const freq = 330 + i * 55;
          playTone(ctx, freq, i * 0.24, 0.19, 0.08, "triangle", pan);
        }
      }
      return lang === "hi"
        ? `बाएँ से दाएँ ${count} परिपथ घटकों का ध्वनि क्रम बजाया गया।`
        : `Swept circuit loop across ${count} component${count === 1 ? "" : "s"} from left to right.`;
    }

    // Generic diagram nodes
    if (d.nodes.length > 0) {
      const count = Math.max(1, Math.min(8, d.nodes.length));
      if (ctx) {
        for (let i = 0; i < count; i += 1) {
          const pan = count === 1 ? 0 : -0.8 + (1.6 * i) / (count - 1);
          playTone(ctx, 360 + i * 48, i * 0.2, 0.14, 0.07, "sine", pan);
        }
      }
      return lang === "hi"
        ? `बाएँ से दाएँ आरेख के ${count} भागों की ध्वनि बजाई गई।`
        : `Swept ${count} diagram part${count === 1 ? "" : "s"} from left to right.`;
    }
  }

  if (block.block_type === "table" && block.table) {
    const cols = Math.max(1, Math.min(6, block.table.headers.length));
    if (ctx) {
      for (let i = 0; i < cols; i += 1) {
        const pan = cols === 1 ? 0 : -0.75 + (1.5 * i) / (cols - 1);
        playTone(ctx, 330 + i * 65, i * 0.16, 0.12, 0.07, "triangle", pan);
      }
    }
    return lang === "hi"
      ? `तालिका में ${block.table.headers.length} स्तंभ और ${block.table.rows.length} पंक्तियाँ हैं।`
      : `Table has ${block.table.headers.length} columns and ${block.table.rows.length} rows.`;
  }

  if (block.block_type === "equation") {
    playEarcon("equation");
    return lang === "hi" ? "समीकरण ध्वनि संकेत बजाया गया।" : "Equation chime played.";
  }

  playEarcon("start");
  return lang === "hi"
    ? "इस भाग में ध्वनि के लिए कोई ग्राफ़ या परिपथ संरचना नहीं है।"
    : "No plot or circuit structure on this block to sonify.";
}

/**
 * Play a subtle stereo spatial cue paired with a Guided Tour step so blind learners
 * hear direction, refraction bending, or outward wave propagation alongside narration.
 */
export function playTourStepSpatialCue(
  title: string,
  narration: string,
  stepIdx: number,
  totalSteps: number
): void {
  if (!cuesEnabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const pan =
    totalSteps <= 1 ? 0 : Math.max(-0.85, Math.min(0.85, -0.75 + (1.5 * stepIdx) / (totalSteps - 1)));
  const combined = `${title} ${narration}`.toLowerCase();

  try {
    // Refraction / bending toward or away from normal
    if (/refract|bend|normal|interface|denser|rarer|अपवर्त|अभिलंब|मुड़/.test(combined)) {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const panner = typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;
      osc.type = "sine";
      osc.frequency.setValueAtTime(540, now);
      osc.frequency.linearRampToValueAtTime(495, now + 0.14);
      osc.frequency.linearRampToValueAtTime(360, now + 0.34);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      osc.connect(gain);
      if (panner) {
        panner.pan.setValueAtTime(-0.55, now);
        panner.pan.linearRampToValueAtTime(0.55, now + 0.34);
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        gain.connect(ctx.destination);
      }
      osc.start(now);
      osc.stop(now + 0.38);
      return;
    }

    // Expanding / diverging spherical wave or outward propagation
    if (/diverg|expand|spherical|wavefront|outward|propagat|गोलाकार|तरंगाग्र|फैल/.test(combined)) {
      playTone(ctx, 392, 0, 0.11, 0.048, "sine", Math.max(-0.85, pan - 0.18));
      playTone(ctx, 523.25, 0.08, 0.18, 0.042, "sine", Math.min(0.85, pan + 0.18));
      return;
    }

    // Rising / falling trend cue
    if (/decreas|fall|drop|घट/.test(combined)) {
      playTone(ctx, 520, 0, 0.1, 0.045, "triangle", pan);
      playTone(ctx, 360, 0.08, 0.14, 0.04, "triangle", pan);
      return;
    }
    if (/increas|ris|grow|बढ़/.test(combined)) {
      playTone(ctx, 360, 0, 0.1, 0.045, "triangle", pan);
      playTone(ctx, 520, 0.08, 0.14, 0.04, "triangle", pan);
      return;
    }

    playEarcon("nodeTick", pan);
  } catch {
    // Non-fatal
  }
}
