import type { PageBlock, TutorTourStep } from "@/types/stemsense";

export type SonifySpeed = "normal" | "slow";

export interface SonifyProfile {
  /** Normalized vertical profile across the horizontal axis (0 = bottom/low, 1 = top/high). */
  samples: number[];
  /** Horizontal indices (0..samples.length-1) of major local maxima. */
  peaks: number[];
  /** Horizontal indices (0..samples.length-1) of baseline/mean crossings. */
  zeroCrossings: number[];
  /** Normalized horizontal positions (0..1) of Guided Tour hotspots. */
  hotspots: number[];
  /** Where the profile came from. */
  source: "canvas" | "curve_metadata" | "diagram_structure" | "fallback";
}

export interface SonifyOptions {
  speed?: SonifySpeed;
  image?: HTMLImageElement | null;
  block?: PageBlock | null;
  tourSteps?: TutorTourStep[];
  reducedMotion?: boolean;
  onProgress?: (progress: number) => void;
  onComplete?: () => void;
  onError?: (error: Error) => void;
}

const MIN_FREQ_HZ = 220;
const MAX_FREQ_HZ = 880;
const MIN_PAN = -0.8;
const MAX_PAN = 0.8;
const DEFAULT_SAMPLES = 96;

const DURATION_MS: Record<SonifySpeed, number> = {
  normal: 3200,
  slow: 6000,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function smoothSamples(values: number[], radius = 2): number[] {
  const n = values.length;
  if (n <= 2) return values.slice();
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let weight = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const idx = i + k;
      if (idx >= 0 && idx < n) {
        const w = radius + 1 - Math.abs(k);
        sum += values[idx] * w;
        weight += w;
      }
    }
    out[i] = weight > 0 ? clamp01(sum / weight) : clamp01(values[i]);
  }
  return out;
}

function normalizeSamples(values: number[]): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (!Number.isFinite(span) || span < 0.05) {
    return values.map(() => 0.5);
  }
  return values.map((v) => clamp01((v - min) / span));
}

function detectPeaks(samples: number[], minSpacing = 6, minProminence = 0.14): number[] {
  const peaks: number[] = [];
  const n = samples.length;
  if (n < 5) return peaks;

  const mean = samples.reduce((acc, v) => acc + v, 0) / n;
  let lastPeakIdx = -minSpacing;

  for (let i = 2; i < n - 2; i += 1) {
    const val = samples[i];
    if (
      val >= samples[i - 1] &&
      val > samples[i + 1] &&
      val >= samples[i - 2] &&
      val >= samples[i + 2] &&
      val > mean + minProminence * 0.6
    ) {
      const localMinLeft = Math.min(...samples.slice(Math.max(0, i - 8), i));
      const localMinRight = Math.min(...samples.slice(i + 1, Math.min(n, i + 9)));
      const prominence = val - Math.max(localMinLeft, localMinRight);
      if (prominence >= minProminence && i - lastPeakIdx >= minSpacing) {
        peaks.push(i);
        lastPeakIdx = i;
      }
    }
  }
  return peaks.slice(0, 6);
}

function detectZeroCrossings(samples: number[], minSpacing = 5): number[] {
  const crossings: number[] = [];
  const n = samples.length;
  if (n < 4) return crossings;

  const mean = samples.reduce((acc, v) => acc + v, 0) / n;
  const centered = samples.map((v) => v - mean);
  const deadband = 0.04;
  let lastSign = 0;
  let lastIdx = -minSpacing;

  for (let i = 0; i < n; i += 1) {
    const v = centered[i];
    if (Math.abs(v) < deadband) continue;
    const sign = v > 0 ? 1 : -1;
    if (lastSign !== 0 && sign !== lastSign && i - lastIdx >= minSpacing) {
      crossings.push(i);
      lastIdx = i;
    }
    lastSign = sign;
  }
  return crossings.slice(0, 8);
}

function extractTourHotspots(tourSteps?: TutorTourStep[]): number[] {
  if (!tourSteps || tourSteps.length === 0) return [];
  const positions: number[] = [];

  for (const step of tourSteps) {
    const text = `${step.title} ${step.narration}`.toLowerCase();
    const clockMatch = text.match(/\b(1[0-2]|[1-9])\s*(?:o['’]?clock)\b/);
    if (clockMatch) {
      const hour = Number(clockMatch[1]) % 12;
      const angle = ((hour * 30 - 90) * Math.PI) / 180;
      const x = 0.5 + 0.34 * Math.cos(angle);
      positions.push(clamp01(x));
      continue;
    }
    if (/\bcenter\b|\bcentre\b|\bmiddle\b/.test(text)) {
      positions.push(0.5);
    } else if (/\bleft\b/.test(text)) {
      positions.push(0.2);
    } else if (/\bright\b/.test(text)) {
      positions.push(0.8);
    }
  }

  // Deduplicate nearby hotspots
  const sorted = positions.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const p of sorted) {
    if (deduped.length === 0 || p - deduped[deduped.length - 1] >= 0.08) {
      deduped.push(p);
    }
  }
  return deduped.slice(0, 5);
}

/**
 * Analyze an HTMLImageElement on an offscreen canvas into a smoothed 1D curve profile.
 * Returns null if the image isn't ready, is blank, or the canvas is tainted/cross-origin.
 */
function analyzeImageCanvas(
  image: HTMLImageElement | null | undefined,
  sampleCount = DEFAULT_SAMPLES
): number[] | null {
  if (typeof document === "undefined" || !image) return null;
  if (!image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return null;
  }

  const width = Math.max(48, Math.min(128, sampleCount));
  const height = 80;

  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(image, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);

    // Estimate background luminance from border pixels
    let borderSum = 0;
    let borderCount = 0;
    for (let x = 0; x < width; x += 1) {
      for (const y of [0, height - 1]) {
        const idx = (y * width + x) * 4;
        const a = data[idx + 3] / 255;
        const lum = a < 0.1 ? 1 : (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
        borderSum += lum;
        borderCount += 1;
      }
    }
    const bgLum = borderCount > 0 ? borderSum / borderCount : 1;
    const isLightBg = bgLum >= 0.5;

    const raw: Array<number | null> = new Array(width).fill(null);
    let activeColumns = 0;

    for (let x = 0; x < width; x += 1) {
      let weightedY = 0;
      let totalWeight = 0;
      for (let y = 0; y < height; y += 1) {
        const idx = (y * width + x) * 4;
        const alpha = data[idx + 3] / 255;
        if (alpha < 0.15) continue;
        const lum =
          (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
        const contrast = isLightBg ? Math.max(0, bgLum - lum) : Math.max(0, lum - bgLum);
        if (contrast > 0.12) {
          // Invert y so bottom of image = 0.0 and top = 1.0
          const normY = 1 - y / (height - 1);
          const weight = contrast * contrast;
          weightedY += normY * weight;
          totalWeight += weight;
        }
      }
      if (totalWeight > 0.08) {
        raw[x] = weightedY / totalWeight;
        activeColumns += 1;
      }
    }

    // Require enough signal columns so blank images fall back cleanly
    if (activeColumns < Math.floor(width * 0.15)) {
      return null;
    }

    // Linearly interpolate missing columns
    const filled = new Array<number>(width);
    let lastValid = -1;
    for (let x = 0; x < width; x += 1) {
      if (raw[x] !== null) {
        const val = raw[x] as number;
        if (lastValid === -1) {
          for (let k = 0; k <= x; k += 1) filled[k] = val;
        } else {
          const prevVal = filled[lastValid];
          const gap = x - lastValid;
          for (let k = lastValid + 1; k <= x; k += 1) {
            filled[k] = prevVal + ((val - prevVal) * (k - lastValid)) / gap;
          }
        }
        lastValid = x;
      }
    }
    if (lastValid !== -1 && lastValid < width - 1) {
      for (let k = lastValid + 1; k < width; k += 1) {
        filled[k] = filled[lastValid];
      }
    }

    return normalizeSamples(smoothSamples(filled, 2));
  } catch {
    // Gracefully handle cross-origin / tainted canvas SecurityError
    return null;
  }
}

function buildCurveMetadataProfile(block: PageBlock, count: number): number[] | null {
  const diagram = block.diagram;
  if (!diagram) return null;
  if (diagram.diagram_type !== "plot" && diagram.curves.length === 0) return null;

  const curve = diagram.curves[0];
  const trendText = `${curve?.trend ?? ""} ${curve?.description ?? ""} ${diagram.key_trends.join(" ")}`.toLowerCase();
  const out = new Array<number>(count);

  if (/wave|sine|cos|oscillat|periodic|interference|diffraction/.test(trendText)) {
    const cycles = /interference|diffraction/.test(trendText) ? 3.5 : 2;
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const envelope = /interference|diffraction/.test(trendText)
        ? 0.45 + 0.55 * Math.exp(-Math.pow((t - 0.5) * 3.2, 2))
        : 1;
      out[i] = 0.5 + 0.42 * envelope * Math.sin(t * Math.PI * 2 * cycles);
    }
    return smoothSamples(out, 2);
  }

  if (/decreas|fall|drop|downward|inverse|decay/.test(trendText)) {
    const exponential = /decay|exponential|inverse/.test(trendText);
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      out[i] = exponential ? 0.1 + 0.85 * Math.exp(-3 * t) : 0.9 - 0.8 * t;
    }
    return smoothSamples(out, 2);
  }

  if (/peak|bell|max|parabol|rise.*fall|up.*down|gaussian/.test(trendText)) {
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      out[i] = 0.1 + 0.85 * Math.exp(-Math.pow((t - 0.5) * 3.1, 2));
    }
    return smoothSamples(out, 2);
  }

  if (/constant|flat|horizontal|plateau/.test(trendText)) {
    return out.fill(0.5);
  }

  if (/linear|proportional|straight|increas|ris|growth/.test(trendText)) {
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      out[i] = 0.12 + 0.76 * t;
    }
    return smoothSamples(out, 2);
  }

  return null;
}

function buildStructureFallbackProfile(block: PageBlock | null | undefined, count: number): {
  samples: number[];
  source: "diagram_structure" | "fallback";
} {
  if (block?.diagram) {
    const items = [
      ...block.diagram.nodes.map((n) => n.label || n.id),
      ...block.diagram.components.map((c) => c.label || c.type || c.id),
    ];
    if (items.length > 0) {
      const anchors = items.map((label, idx) => {
        const h = hashString(`${block.block_id}:${idx}:${label}`);
        return 0.18 + ((h % 1000) / 1000) * 0.68;
      });
      const out = new Array<number>(count);
      for (let i = 0; i < count; i += 1) {
        const pos = (i / (count - 1)) * Math.max(1, anchors.length - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(anchors.length - 1, lo + 1);
        const frac = pos - lo;
        const eased = (1 - Math.cos(frac * Math.PI)) * 0.5;
        out[i] = anchors[lo] * (1 - eased) + anchors[hi] * eased;
      }
      return { samples: smoothSamples(out, 2), source: "diagram_structure" };
    }
  }

  const seed = hashString(block?.block_id ?? "default-diagram");
  const phase = ((seed % 360) * Math.PI) / 180;
  const out = new Array<number>(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    out[i] = 0.5 + 0.28 * Math.sin(t * Math.PI * 2 + phase) + 0.12 * Math.cos(t * Math.PI * 4);
  }
  return { samples: normalizeSamples(smoothSamples(out, 2)), source: "fallback" };
}

export function buildSonifyProfile(options: {
  image?: HTMLImageElement | null;
  block?: PageBlock | null;
  tourSteps?: TutorTourStep[];
  sampleCount?: number;
}): SonifyProfile {
  const sampleCount = options.sampleCount ?? DEFAULT_SAMPLES;
  const hotspots = extractTourHotspots(options.tourSteps);

  const canvasSamples = analyzeImageCanvas(options.image, sampleCount);
  if (canvasSamples) {
    return {
      samples: canvasSamples,
      peaks: detectPeaks(canvasSamples),
      zeroCrossings: detectZeroCrossings(canvasSamples),
      hotspots,
      source: "canvas",
    };
  }

  if (options.block) {
    const curveSamples = buildCurveMetadataProfile(options.block, sampleCount);
    if (curveSamples) {
      return {
        samples: curveSamples,
        peaks: detectPeaks(curveSamples),
        zeroCrossings: detectZeroCrossings(curveSamples),
        hotspots,
        source: "curve_metadata",
      };
    }
  }

  const fallback = buildStructureFallbackProfile(options.block, sampleCount);
  return {
    samples: fallback.samples,
    peaks: detectPeaks(fallback.samples),
    zeroCrossings: detectZeroCrossings(fallback.samples),
    hotspots,
    source: fallback.source,
  };
}

function heightToFrequency(height: number): number {
  const clamped = clamp01(height);
  return MIN_FREQ_HZ * Math.pow(MAX_FREQ_HZ / MIN_FREQ_HZ, clamped);
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export class SonifyEngine {
  private ctx: AudioContext | null = null;
  private activeNodes: AudioNode[] = [];
  private activeOscillators: OscillatorNode[] = [];
  private rafId: number | null = null;
  private timerId: number | null = null;
  private finishTimerId: number | null = null;
  private playing = false;
  private runId = 0;

  get isPlaying(): boolean {
    return this.playing;
  }

  play(options: SonifyOptions): SonifyProfile | null {
    this.stop();
    const currentRunId = ++this.runId;

    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      options.onError?.(new Error("Web Audio API is not supported in this browser."));
      return null;
    }

    const profile = buildSonifyProfile({
      image: options.image,
      block: options.block,
      tourSteps: options.tourSteps,
    });

    const speed: SonifySpeed = options.speed ?? "normal";
    const durationMs = DURATION_MS[speed];
    const durationSec = durationMs / 1000;

    let ctx: AudioContext;
    try {
      ctx = new AudioCtx();
    } catch (err) {
      options.onError?.(err instanceof Error ? err : new Error("Failed to initialize AudioContext."));
      return null;
    }

    this.ctx = ctx;
    this.playing = true;

    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      ctx.resume().catch(() => {
        // Ignore resume rejection; browser may handle state lazily
      });
    }

    const now = ctx.currentTime + 0.02;
    const samples = profile.samples;
    const n = samples.length;

    // Continuous sweep voice: warm triangle osc -> gentle lowpass -> envelope gain -> stereo panner
    const mainOsc = ctx.createOscillator();
    mainOsc.type = "triangle";

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(2200, now);
    filter.Q.setValueAtTime(0.7, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.exponentialRampToValueAtTime(0.14, now + 0.06);
    masterGain.gain.setValueAtTime(0.14, now + Math.max(0.1, durationSec - 0.1));
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 0.04);

    const panner =
      typeof ctx.createStereoPanner === "function" ? ctx.createStereoPanner() : null;

    mainOsc.connect(filter);
    filter.connect(masterGain);
    if (panner) {
      panner.pan.setValueAtTime(MIN_PAN, now);
      panner.pan.linearRampToValueAtTime(MAX_PAN, now + durationSec);
      masterGain.connect(panner);
      panner.connect(ctx.destination);
      this.activeNodes.push(panner);
    } else {
      masterGain.connect(ctx.destination);
    }
    this.activeNodes.push(mainOsc, filter, masterGain);
    this.activeOscillators.push(mainOsc);

    // Schedule logarithmic pitch sweep across all samples
    mainOsc.frequency.setValueAtTime(heightToFrequency(samples[0] ?? 0.5), now);
    for (let i = 1; i < n; i += 1) {
      const t = now + (i / (n - 1)) * durationSec;
      mainOsc.frequency.linearRampToValueAtTime(heightToFrequency(samples[i]), t);
    }

    mainOsc.start(now);
    mainOsc.stop(now + durationSec + 0.06);

    // Schedule distinct soft chimes/clicks at peaks, zero-crossings, and tour hotspots
    const scheduledTimes: number[] = [];
    const canScheduleAt = (timeSec: number, minGapSec = 0.16): boolean => {
      if (scheduledTimes.some((prev) => Math.abs(prev - timeSec) < minGapSec)) return false;
      scheduledTimes.push(timeSec);
      return true;
    };

    const scheduleMarker = (
      relProgress: number,
      freq: number,
      gainLevel: number,
      decaySec: number,
      type: OscillatorType = "sine"
    ) => {
      const t = now + clamp01(relProgress) * durationSec;
      const pan = MIN_PAN + (MAX_PAN - MIN_PAN) * clamp01(relProgress);

      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gainLevel, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);

      osc.connect(g);
      if (typeof ctx.createStereoPanner === "function") {
        const p = ctx.createStereoPanner();
        p.pan.setValueAtTime(pan, t);
        g.connect(p);
        p.connect(ctx.destination);
        this.activeNodes.push(p);
      } else {
        g.connect(ctx.destination);
      }
      this.activeNodes.push(osc, g);
      this.activeOscillators.push(osc);

      osc.start(t);
      osc.stop(t + decaySec + 0.02);
    };

    // Peaks: bright soft chime harmonic above sweep tone
    for (const idx of profile.peaks) {
      const rel = n > 1 ? idx / (n - 1) : 0.5;
      const t = now + rel * durationSec;
      if (!canScheduleAt(t, 0.2)) continue;
      const chimeFreq = Math.min(1760, heightToFrequency(samples[idx]) * 1.5);
      scheduleMarker(rel, chimeFreq, 0.06, 0.16, "sine");
    }

    // Guided tour hotspots: gentle musical bell pair
    for (const rel of profile.hotspots) {
      const t = now + rel * durationSec;
      if (!canScheduleAt(t, 0.22)) continue;
      scheduleMarker(rel, 523.25, 0.05, 0.18, "sine");
      scheduleMarker(Math.min(1, rel + 0.018), 659.25, 0.04, 0.18, "sine");
    }

    // Zero-crossings: very subtle soft click/tick
    for (const idx of profile.zeroCrossings) {
      const rel = n > 1 ? idx / (n - 1) : 0.5;
      const t = now + rel * durationSec;
      if (!canScheduleAt(t, 0.14)) continue;
      scheduleMarker(rel, 330, 0.032, 0.035, "sine");
    }

    // Progress reporting
    const startPerf = performance.now();
    options.onProgress?.(0);

    if (options.reducedMotion) {
      // Static discrete steps (10% increments) to honor prefers-reduced-motion
      this.timerId = window.setInterval(() => {
        if (this.runId !== currentRunId) return;
        const elapsed = performance.now() - startPerf;
        const raw = clamp01(elapsed / durationMs);
        const stepped = Math.round(raw * 10) / 10;
        options.onProgress?.(stepped);
        if (raw >= 1) {
          this.stop();
          options.onComplete?.();
        }
      }, Math.max(120, Math.round(durationMs / 10)));
    } else {
      const tick = () => {
        if (this.runId !== currentRunId) return;
        const elapsed = performance.now() - startPerf;
        const progress = clamp01(elapsed / durationMs);
        options.onProgress?.(progress);
        if (progress < 1) {
          this.rafId = window.requestAnimationFrame(tick);
        }
      };
      this.rafId = window.requestAnimationFrame(tick);
    }

    this.finishTimerId = window.setTimeout(() => {
      if (this.runId !== currentRunId) return;
      options.onProgress?.(1);
      this.stop();
      options.onComplete?.();
    }, durationMs + 80);

    return profile;
  }

  stop(): void {
    this.runId += 1;
    this.playing = false;

    if (this.rafId !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.timerId !== null && typeof window !== "undefined") {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.finishTimerId !== null && typeof window !== "undefined") {
      window.clearTimeout(this.finishTimerId);
      this.finishTimerId = null;
    }

    for (const osc of this.activeOscillators) {
      try {
        osc.stop();
      } catch {
        // Oscillator may already be stopped
      }
    }
    this.activeOscillators = [];

    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.activeNodes = [];

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      if (ctx.state !== "closed" && typeof ctx.close === "function") {
        ctx.close().catch(() => {
          // Safe to ignore close rejections on already-closing contexts
        });
      }
    }
  }

  dispose(): void {
    this.stop();
  }
}
