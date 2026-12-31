import { loadPronunciationMap } from "@/lib/studyTools";
import type {
  SpeechRate,
  StudyLanguageCode,
  TtsResponse,
  TtsVoiceInfo,
  TtsWordTiming,
} from "@/types/stemsense";

const STUDY_LANGS = new Set<StudyLanguageCode>(["en", "hi", "ta", "te", "ml", "bn", "mr", "kn"]);

const BROWSER_LOCALE_MAP: Record<StudyLanguageCode, string> = {
  en: "en-US",
  hi: "hi-IN",
  ta: "ta-IN",
  te: "te-IN",
  ml: "ml-IN",
  bn: "bn-IN",
  mr: "mr-IN",
  kn: "kn-IN",
};

export const STOP_ALL_AUDIO_EVENT = "stemsense:stop-all-audio";

export function stopAllAppAudio(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(STOP_ALL_AUDIO_EVENT));
  } catch {
    // ignore
  }
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function normalizeStudyLang(raw?: string | null): StudyLanguageCode {
  if (!raw) return "en";
  const prefix = raw.trim().toLowerCase().split("-")[0].split("_")[0] as StudyLanguageCode;
  return STUDY_LANGS.has(prefix) ? prefix : "en";
}

export const REGIONAL_DEFAULT_VOICES: Record<StudyLanguageCode, string> = {
  en: "supertonic:F1",
  hi: "supertonic:hi:F1",
  ta: "ta-IN-PallaviNeural",
  te: "te-IN-ShrutiNeural",
  ml: "ml-IN-SobhanaNeural",
  bn: "bn-IN-TanishaaNeural",
  mr: "mr-IN-AarohiNeural",
  kn: "kn-IN-SapnaNeural",
};

export function isLocalOfflineVoice(voiceId?: string | null): boolean {
  return Boolean(voiceId && (voiceId.startsWith("supertonic:") || voiceId.startsWith("kokoro:")));
}

const SUPERTONIC_FRIENDLY_NAMES: Record<string, { short: string; full: string }> = {
  "supertonic:F1": { short: "Maya (Supertonic)", full: "Maya (Offline, Supertonic 3)" },
  "supertonic:F2": { short: "Ananya (Supertonic)", full: "Ananya (Offline, Supertonic 3)" },
  "supertonic:F3": { short: "Claire (Supertonic)", full: "Claire (Offline, Supertonic 3)" },
  "supertonic:F4": { short: "Elena (Supertonic)", full: "Elena (Offline, Supertonic 3)" },
  "supertonic:F5": { short: "Zara (Supertonic)", full: "Zara (Offline, Supertonic 3)" },
  "supertonic:M1": { short: "Aarav (Supertonic)", full: "Aarav (Offline, Supertonic 3)" },
  "supertonic:M2": { short: "Liam (Supertonic)", full: "Liam (Offline, Supertonic 3)" },
  "supertonic:M3": { short: "Rohan (Supertonic)", full: "Rohan (Offline, Supertonic 3)" },
  "supertonic:M4": { short: "Noah (Supertonic)", full: "Noah (Offline, Supertonic 3)" },
  "supertonic:M5": { short: "David (Supertonic)", full: "David (Offline, Supertonic 3)" },
  "supertonic:hi:F1": { short: "Priya HI (Supertonic)", full: "Priya — Hindi (Offline, Supertonic 3)" },
  "supertonic:hi:M1": { short: "Kabir HI (Supertonic)", full: "Kabir — Hindi (Offline, Supertonic 3)" },
};

export const DEFAULT_VOICES: TtsVoiceInfo[] = [
  {
    id: "supertonic:F1",
    label: "Maya (Offline, Supertonic 3)",
    short_label: "Maya (Supertonic)",
    lang: "en",
    gender: "female",
    provider: "supertonic",
    default: true,
  },
  {
    id: "supertonic:F2",
    label: "Ananya (Offline, Supertonic 3)",
    short_label: "Ananya (Supertonic)",
    lang: "en",
    gender: "female",
    provider: "supertonic",
  },
  {
    id: "supertonic:F3",
    label: "Claire (Offline, Supertonic 3)",
    short_label: "Claire (Supertonic)",
    lang: "en",
    gender: "female",
    provider: "supertonic",
  },
  {
    id: "supertonic:F4",
    label: "Elena (Offline, Supertonic 3)",
    short_label: "Elena (Supertonic)",
    lang: "en",
    gender: "female",
    provider: "supertonic",
  },
  {
    id: "supertonic:F5",
    label: "Zara (Offline, Supertonic 3)",
    short_label: "Zara (Supertonic)",
    lang: "en",
    gender: "female",
    provider: "supertonic",
  },
  {
    id: "supertonic:M1",
    label: "Aarav (Offline, Supertonic 3)",
    short_label: "Aarav (Supertonic)",
    lang: "en",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "supertonic:M2",
    label: "Liam (Offline, Supertonic 3)",
    short_label: "Liam (Supertonic)",
    lang: "en",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "supertonic:M3",
    label: "Rohan (Offline, Supertonic 3)",
    short_label: "Rohan (Supertonic)",
    lang: "en",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "supertonic:M4",
    label: "Noah (Offline, Supertonic 3)",
    short_label: "Noah (Supertonic)",
    lang: "en",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "supertonic:M5",
    label: "David (Offline, Supertonic 3)",
    short_label: "David (Supertonic)",
    lang: "en",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "supertonic:hi:F1",
    label: "Priya — Hindi (Offline, Supertonic 3)",
    short_label: "Priya HI (Supertonic)",
    lang: "hi",
    gender: "female",
    provider: "supertonic",
    default: true,
  },
  {
    id: "supertonic:hi:M1",
    label: "Kabir — Hindi (Offline, Supertonic 3)",
    short_label: "Kabir HI (Supertonic)",
    lang: "hi",
    gender: "male",
    provider: "supertonic",
  },
  {
    id: "kokoro:af_heart",
    label: "Heart (Offline, Kokoro INT8)",
    lang: "en",
    gender: "female",
    provider: "kokoro",
  },
  {
    id: "kokoro:af_bella",
    label: "Bella (Offline, Kokoro INT8)",
    lang: "en",
    gender: "female",
    provider: "kokoro",
  },
  {
    id: "kokoro:am_adam",
    label: "Adam (Offline, Kokoro INT8)",
    lang: "en",
    gender: "male",
    provider: "kokoro",
  },
  {
    id: "kokoro:bf_emma",
    label: "Emma UK (Offline, Kokoro INT8)",
    lang: "en",
    gender: "female",
    provider: "kokoro",
  },
  {
    id: "kokoro:hf_alpha",
    label: "Alpha HI (Offline, Kokoro INT8)",
    lang: "hi",
    gender: "female",
    provider: "kokoro",
  },
  {
    id: "orpheus:autumn",
    label: "Autumn (Studio, Orpheus)",
    lang: "en",
    gender: "female",
  },
  {
    id: "orpheus:diana",
    label: "Diana (Studio, Orpheus)",
    lang: "en",
    gender: "female",
  },
  {
    id: "orpheus:hannah",
    label: "Hannah (Studio, Orpheus)",
    lang: "en",
    gender: "female",
  },
  {
    id: "orpheus:daniel",
    label: "Daniel (Studio, Orpheus)",
    lang: "en",
    gender: "male",
  },
  {
    id: "orpheus:austin",
    label: "Austin (Studio, Orpheus)",
    lang: "en",
    gender: "male",
  },
  {
    id: "orpheus:troy",
    label: "Troy (Studio, Orpheus)",
    lang: "en",
    gender: "male",
  },
  {
    id: "en-US-AvaMultilingualNeural",
    label: "Ava (Edge Neural)",
    lang: "en",
    gender: "female",
  },
  {
    id: "hi-IN-SwaraNeural",
    label: "Swara (IN)",
    lang: "hi",
    gender: "female",
  },
  {
    id: "hi-IN-MadhurNeural",
    label: "Madhur (IN)",
    lang: "hi",
    gender: "male",
  },
  { id: "ta-IN-PallaviNeural", label: "Pallavi (Tamil, Edge Neural)", short_label: "Pallavi (Tamil)", lang: "ta", gender: "female", default: true },
  { id: "ta-IN-ValluvarNeural", label: "Valluvar (Tamil, Edge Neural)", short_label: "Valluvar (Tamil)", lang: "ta", gender: "male" },
  { id: "te-IN-ShrutiNeural", label: "Shruti (Telugu, Edge Neural)", short_label: "Shruti (Telugu)", lang: "te", gender: "female", default: true },
  { id: "te-IN-MohanNeural", label: "Mohan (Telugu, Edge Neural)", short_label: "Mohan (Telugu)", lang: "te", gender: "male" },
  { id: "ml-IN-SobhanaNeural", label: "Sobhana (Malayalam, Edge Neural)", short_label: "Sobhana (Malayalam)", lang: "ml", gender: "female", default: true },
  { id: "ml-IN-MidhunNeural", label: "Midhun (Malayalam, Edge Neural)", short_label: "Midhun (Malayalam)", lang: "ml", gender: "male" },
  { id: "bn-IN-TanishaaNeural", label: "Tanishaa (Bengali, Edge Neural)", short_label: "Tanishaa (Bengali)", lang: "bn", gender: "female", default: true },
  { id: "bn-IN-BashkarNeural", label: "Bashkar (Bengali, Edge Neural)", short_label: "Bashkar (Bengali)", lang: "bn", gender: "male" },
  { id: "mr-IN-AarohiNeural", label: "Aarohi (Marathi, Edge Neural)", short_label: "Aarohi (Marathi)", lang: "mr", gender: "female", default: true },
  { id: "mr-IN-ManoharNeural", label: "Manohar (Marathi, Edge Neural)", short_label: "Manohar (Marathi)", lang: "mr", gender: "male" },
  { id: "kn-IN-SapnaNeural", label: "Sapna (Kannada, Edge Neural)", short_label: "Sapna (Kannada)", lang: "kn", gender: "female", default: true },
  { id: "kn-IN-GaganNeural", label: "Gagan (Kannada, Edge Neural)", short_label: "Gagan (Kannada)", lang: "kn", gender: "male" },
];

export function getDefaultVoice(lang: StudyLanguageCode, voices: TtsVoiceInfo[] = DEFAULT_VOICES): string {
  const norm = normalizeStudyLang(lang);
  const pool = voices.filter((v) => v.lang === norm);
  const preferred = pool.find((v) => v.default);
  if (preferred) return preferred.id;
  if (pool[0]) return pool[0].id;
  return REGIONAL_DEFAULT_VOICES[norm];
}

function normalizeVoiceEntry(raw: Record<string, unknown>): TtsVoiceInfo | null {
  const id = typeof raw.id === "string" ? raw.id : typeof raw.voice === "string" ? raw.voice : typeof raw.voice_id === "string" ? raw.voice_id : "";
  if (!id) return null;
  const rawLang = typeof raw.lang === "string" ? raw.lang : typeof raw.language === "string" ? raw.language : id.split("-")[0];
  const lang: StudyLanguageCode = normalizeStudyLang(rawLang);
  const friendly = SUPERTONIC_FRIENDLY_NAMES[id];
  const label = friendly
    ? friendly.full
    : typeof raw.label === "string"
      ? raw.label
      : typeof raw.name === "string"
        ? raw.name
        : id;
  const short_label = friendly
    ? friendly.short
    : typeof raw.short_label === "string"
      ? raw.short_label
      : undefined;
  const genderRaw = typeof raw.gender === "string" ? raw.gender.toLowerCase() : "";
  const gender: "female" | "male" = genderRaw.includes("male") && !genderRaw.includes("female") ? "male" : "female";
  const provider = typeof raw.provider === "string" ? raw.provider : undefined;
  return {
    id,
    label,
    short_label,
    lang,
    gender,
    provider,
    default: Boolean(raw.default),
  };
}

export async function fetchTtsVoices(): Promise<TtsVoiceInfo[]> {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch("/api/v1/tts/voices", { method: "GET", signal: controller.signal });
    if (!res.ok) return DEFAULT_VOICES;
    const data = await res.json();
    const list: unknown[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.voices)
        ? data.voices
        : [];
    const normalized = list
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map(normalizeVoiceEntry)
      .filter((v): v is TtsVoiceInfo => v !== null);
    return normalized.length > 0 ? normalized : DEFAULT_VOICES;
  } catch {
    return DEFAULT_VOICES;
  } finally {
    clearTimeout(timerId);
  }
}

export interface SynthesizeParams {
  text: string;
  lang: StudyLanguageCode;
  voice?: string;
  rate: SpeechRate;
  skipTimestamps?: boolean;
  signal?: AbortSignal;
}

const ttsMemoryCache = new Map<string, TtsResponse>();

interface InflightTtsEntry {
  promise: Promise<TtsResponse>;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
}

const inflightTtsRequests = new Map<string, InflightTtsEntry>();

function makeCacheKey(
  text: string,
  lang: StudyLanguageCode,
  voice: string | undefined,
  rate: SpeechRate,
  skipTimestamps = false
): string {
  return `${lang}|${voice ?? "default"}|${rate}|${skipTimestamps ? "fast" : "full"}|${text.trim()}`;
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

const MAX_TTS_CACHE_SIZE = 80;

function getCachedTts(key: string): TtsResponse | undefined {
  const hit = ttsMemoryCache.get(key);
  if (!hit) return undefined;
  // LRU touch: move hit to most-recent position
  ttsMemoryCache.delete(key);
  ttsMemoryCache.set(key, hit);
  return hit;
}

function setCachedTts(key: string, value: TtsResponse): void {
  if (ttsMemoryCache.has(key)) {
    ttsMemoryCache.delete(key);
  } else if (ttsMemoryCache.size >= MAX_TTS_CACHE_SIZE) {
    const oldest = ttsMemoryCache.keys().next().value;
    if (oldest !== undefined) ttsMemoryCache.delete(oldest);
  }
  ttsMemoryCache.set(key, value);
}

function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && /timed out/i.test(err.message);
}

const prefetchedAudioElements = new Map<string, HTMLAudioElement>();

function clearPrefetchedAudioElements(): void {
  for (const a of prefetchedAudioElements.values()) {
    try {
      a.pause();
      a.removeAttribute("src");
      a.load();
    } catch {
      // ignore
    }
  }
  prefetchedAudioElements.clear();
}

export function clearTtsClientCache(): void {
  ttsMemoryCache.clear();
  clearPrefetchedAudioElements();
}

export async function prefetchSpeech(params: SynthesizeParams): Promise<TtsResponse | null> {
  const clean = params.text.trim();
  if (!clean || params.signal?.aborted) return null;
  try {
    const res = await synthesizeSpeech({
      ...params,
      text: clean,
      skipTimestamps: params.skipTimestamps ?? false,
    });
    if (params.signal?.aborted || !res?.audio_url) return null;
    if (typeof window !== "undefined" && !prefetchedAudioElements.has(res.audio_url)) {
      while (prefetchedAudioElements.size >= MAX_PRELOADED_AUDIO) {
        const oldestKey = prefetchedAudioElements.keys().next().value;
        if (oldestKey === undefined) break;
        const old = prefetchedAudioElements.get(oldestKey);
        if (old) {
          try {
            old.pause();
            old.removeAttribute("src");
            old.load();
          } catch {
            // ignore
          }
        }
        prefetchedAudioElements.delete(oldestKey);
      }
      const audio = new Audio(res.audio_url);
      audio.preload = "auto";
      prefetchedAudioElements.set(res.audio_url, audio);
    }
    return res;
  } catch {
    return null;
  }
}

export async function synthesizeSpeech({
  text,
  lang,
  voice,
  rate,
  skipTimestamps = false,
  signal,
}: SynthesizeParams): Promise<TtsResponse> {
  const trimmed = text.trim();
  const pronunciationMap = loadPronunciationMap();
  const hasPronOverrides = Object.keys(pronunciationMap).length > 0;
  const fullKey = makeCacheKey(trimmed, lang, voice, rate, false);
  const key = skipTimestamps ? makeCacheKey(trimmed, lang, voice, rate, true) : fullKey;
  const cached = !hasPronOverrides
    ? getCachedTts(fullKey) || (key !== fullKey ? getCachedTts(key) : undefined)
    : undefined;
  if (cached) return cached;

  if (signal?.aborted) {
    throw abortError();
  }

  let inflightKey = key;
  let entry = inflightTtsRequests.get(fullKey);
  if (entry) {
    inflightKey = fullKey;
  } else {
    entry = inflightTtsRequests.get(key);
  }

  if (!entry) {
    inflightKey = key;
    const controller = new AbortController();
    let timedOut = false;
    const timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 90000);

    const nextEntry: InflightTtsEntry = {
      promise: Promise.resolve(undefined as unknown as TtsResponse),
      controller,
      subscribers: 0,
      settled: false,
    };

    nextEntry.promise = (async (): Promise<TtsResponse> => {
      let res: Response;
      try {
        res = await fetch("/api/v1/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: trimmed,
            lang,
            voice: voice || getDefaultVoice(lang),
            rate,
            skip_timestamps: skipTimestamps,
            pronunciation_map: pronunciationMap,
          }),
          signal: controller.signal,
        });
      } catch (err) {
        if (timedOut) {
          throw new Error("TTS request timed out after 90s");
        }
        throw err;
      } finally {
        clearTimeout(timerId);
      }

      if (!res.ok) {
        const detail = await res.text().catch(() => res.statusText);
        throw new Error(`TTS failed (${res.status}): ${detail}`);
      }

      const data = (await res.json()) as TtsResponse;
      if (!data || !data.audio_url) {
        throw new Error("TTS response missing audio_url");
      }

      setCachedTts(inflightKey, data);
      return data;
    })().finally(() => {
      nextEntry.settled = true;
      if (inflightTtsRequests.get(inflightKey) === nextEntry) {
        inflightTtsRequests.delete(inflightKey);
      }
    });

    entry = nextEntry;
    inflightTtsRequests.set(inflightKey, entry);
  }

  entry.subscribers += 1;

  if (!signal) {
    try {
      return await entry.promise;
    } finally {
      entry.subscribers -= 1;
    }
  }

  const activeKey = inflightKey;
  return await new Promise<TtsResponse>((resolve, reject) => {
    let done = false;
    const finish = (cb: () => void) => {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", onAbort);
      entry!.subscribers -= 1;
      cb();
    };

    const onAbort = () => {
      finish(() => {
        if (entry!.subscribers <= 0 && !entry!.settled) {
          entry!.controller.abort();
          if (inflightTtsRequests.get(activeKey) === entry) {
            inflightTtsRequests.delete(activeKey);
          }
        }
        reject(abortError());
      });
    };

    signal.addEventListener("abort", onAbort, { once: true });
    entry!.promise.then(
      (val) => finish(() => resolve(val)),
      (err) => finish(() => reject(err))
    );
  });
}

export interface PlaybackHighlight {
  wordTimingIndex: number;
  word: string;
  sentenceIndex: number;
  displayTokenIndex: number | null;
  currentTimeMs: number;
  durationMs: number;
}

export interface SpeechChunk {
  text: string;
  wordOffset: number;
  sentenceOffset: number;
  wordCount: number;
}

const SPEECH_ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "vs",
  "etc",
  "fig",
  "eq",
  "sec",
  "ch",
  "no",
  "vol",
  "p",
  "pp",
  "e.g",
  "i.e",
  "cf",
  "al",
]);

/**
 * Split spoken block text into sentence chunks (~10-25 words each) while
 * preserving exact cumulative word and sentence offsets for word highlighting.
 */
export interface SplitSpeechChunksOptions {
  fastFirstChunk?: boolean;
}

export function splitIntoSpeechChunks(
  text: string,
  options?: SplitSpeechChunksOptions
): SpeechChunk[] {
  const fastFirstChunk = options?.fastFirstChunk === true;
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (tokens.length <= 14) {
    return [{ text: tokens.join(" "), wordOffset: 0, sentenceOffset: 0, wordCount: tokens.length }];
  }

  // First pass: split into raw sentences respecting abbreviations, decimals, initials, and danda.
  const rawSentences: { tokens: string[]; wordOffset: number; sentenceIndex: number }[] = [];
  let start = 0;
  let sentenceIdx = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const endsSentence = /[.!?।॥]["')\]”’]*$/.test(tok);
    if (!endsSentence) continue;
    const bare = tok.replace(/["'()\[\]“”‘’.,!?।॥]+$/g, "").toLowerCase();
    const isDecimal = /\d+\.\d+$/.test(tok.replace(/["')\]”’]+$/g, ""));
    const isSingleInitial = /^[a-z]\.$/i.test(tok);
    const isAbbrev = SPEECH_ABBREVIATIONS.has(bare);
    if (isDecimal || isSingleInitial || isAbbrev) continue;

    rawSentences.push({
      tokens: tokens.slice(start, i + 1),
      wordOffset: start,
      sentenceIndex: sentenceIdx,
    });
    start = i + 1;
    sentenceIdx += 1;
  }
  if (start < tokens.length) {
    rawSentences.push({
      tokens: tokens.slice(start),
      wordOffset: start,
      sentenceIndex: sentenceIdx,
    });
  }

  if (rawSentences.length <= 1) {
    // For single sentences up to 26 words, split chunk[0] at a clause break in words 8-14 if present.
    if (tokens.length <= 26) {
      if (fastFirstChunk || tokens.length > 16) {
        const maxBreak = Math.min(14, tokens.length - 4);
        for (let k = maxBreak; k >= 8; k -= 1) {
          if (/[,;:—–]$/.test(tokens[k - 1])) {
            return [
              { text: tokens.slice(0, k).join(" "), wordOffset: 0, sentenceOffset: 0, wordCount: k },
              {
                text: tokens.slice(k).join(" "),
                wordOffset: k,
                sentenceOffset: 0,
                wordCount: tokens.length - k,
              },
            ];
          }
        }
      }
      return [{ text: tokens.join(" "), wordOffset: 0, sentenceOffset: 0, wordCount: tokens.length }];
    }
    // Fallback for long unpunctuated text: fast-start chunk[0] on a clause break around 8-14 words, then ~22 words.
    const chunks: SpeechChunk[] = [];
    let cursor = 0;
    while (cursor < tokens.length) {
      let end = Math.min(tokens.length, cursor + 22);
      if (end < tokens.length) {
        if (cursor === 0) {
          let fastBreak = -1;
          const maxFast = Math.min(14, tokens.length - 4);
          for (let k = maxFast; k >= 8; k -= 1) {
            if (/[,;:—–]$/.test(tokens[k - 1])) {
              fastBreak = k;
              break;
            }
          }
          if (fastBreak > 0) {
            end = fastBreak;
          } else {
            for (let k = end; k >= cursor + 10; k -= 1) {
              if (/[,;:—–]$/.test(tokens[k - 1])) {
                end = k;
                break;
              }
            }
          }
        } else {
          for (let k = end; k >= cursor + 10; k -= 1) {
            if (/[,;:—–]$/.test(tokens[k - 1])) {
              end = k;
              break;
            }
          }
        }
      }
      chunks.push({
        text: tokens.slice(cursor, end).join(" "),
        wordOffset: cursor,
        sentenceOffset: 0,
        wordCount: end - cursor,
      });
      cursor = end;
    }
    return chunks;
  }

  // Split an unusually long first sentence (>16 words, or >14 in fast-start mode) at a clause break around words 8-14.
  if (rawSentences[0].tokens.length > (fastFirstChunk ? 14 : 16)) {
    const first = rawSentences[0];
    let splitAt = -1;
    const maxBreak = Math.min(14, first.tokens.length - 4);
    for (let k = maxBreak; k >= 8; k -= 1) {
      if (/[,;:—–]$/.test(first.tokens[k - 1])) {
        splitAt = k;
        break;
      }
    }
    if (splitAt > 0) {
      rawSentences.splice(
        0,
        1,
        {
          tokens: first.tokens.slice(0, splitAt),
          wordOffset: first.wordOffset,
          sentenceIndex: first.sentenceIndex,
        },
        {
          tokens: first.tokens.slice(splitAt),
          wordOffset: first.wordOffset + splitAt,
          sentenceIndex: first.sentenceIndex,
        }
      );
    }
  }

  // Second pass: merge very short fragments (< 8 words) so playback stays natural,
  // but NEVER merge sentence 2 onto chunk[0] so first-word audio starts immediately.
  const merged: SpeechChunk[] = [];
  for (const s of rawSentences) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      merged.length > 1 &&
      (prev.wordCount < 8 || (s.tokens.length < 7 && prev.wordCount + s.tokens.length <= 28))
    ) {
      prev.text = `${prev.text} ${s.tokens.join(" ")}`;
      prev.wordCount += s.tokens.length;
    } else {
      merged.push({
        text: s.tokens.join(" "),
        wordOffset: s.wordOffset,
        sentenceOffset: s.sentenceIndex,
        wordCount: s.tokens.length,
      });
    }
  }
  return merged;
}

export function getFirstSpeechChunk(text: string): string {
  const chunks = splitIntoSpeechChunks(text);
  return chunks.length > 0 ? chunks[0].text : text.trim();
}

export type TtsErrorCode = "autoplay_blocked" | "unavailable" | "cancelled";

export interface PlayCallbacks {
  onStart?: (meta: { mode: "neural" | "browser"; voice: string; durationMs: number; wordTimings: TtsWordTiming[] }) => void;
  onHighlight?: (hl: PlaybackHighlight) => void;
  onBuffering?: (chunkIndex: number, totalChunks: number) => void;
  onNearEnd?: () => void;
  onEnd?: () => void;
  onError?: (err: string, code?: TtsErrorCode) => void;
  onFallback?: () => void;
}

export interface PlayRequest {
  text: string;
  lang: StudyLanguageCode;
  voice?: string;
  rate: SpeechRate;
  startWordIndex?: number;
  skipTimestamps?: boolean;
}

function buildFallbackWords(text: string, rate: number): TtsWordTiming[] {
  const words = text.split(/\s+/).filter(Boolean);
  const msPerWord = Math.round(330 / Math.max(0.6, rate));
  let cursor = 0;
  let sentenceIdx = 0;
  return words.map((w) => {
    const start_ms = cursor;
    const isEnd = /[.!?।॥]$/.test(w);
    const end_ms = start_ms + msPerWord;
    cursor = end_ms + (isEnd ? Math.round(420 / Math.max(0.6, rate)) : 35);
    const timing: TtsWordTiming = {
      word: w,
      start_ms,
      end_ms,
      sentence_index: sentenceIdx,
    };
    if (isEnd) sentenceIdx += 1;
    return timing;
  });
}

const MAX_PRELOADED_AUDIO = 12;
let nextSpeechControllerId = 0;
let activeSpeechControllerId: number | null = null;
let activeSpeechControllerPreempt: (() => void) | null = null;
let speechPlaybackEnabled = true;

export function setSpeechPlaybackEnabled(enabled: boolean): void {
  speechPlaybackEnabled = enabled;
  if (!enabled && activeSpeechControllerPreempt) {
    const preempt = activeSpeechControllerPreempt;
    activeSpeechControllerId = null;
    activeSpeechControllerPreempt = null;
    preempt();
  }
}

export function isAnySpeechControllerActive(): boolean {
  return activeSpeechControllerId !== null;
}

export class UnifiedSpeechController {
  private readonly controllerId = ++nextSpeechControllerId;
  private audio: HTMLAudioElement | null = null;
  private preloadedAudio: Map<string, HTMLAudioElement> = new Map();
  private audioStartTimerId: number | null = null;
  private audioWatchdogTimerId: number | null = null;
  private audioStallTimerId: number | null = null;
  private stopAllListener: (() => void) | null = null;
  private currentRate = 1.0;

  private bindStopAllListener() {
    if (typeof window === "undefined" || this.stopAllListener) return;
    this.stopAllListener = () => {
      if (this.mode !== "idle" || this.abortController || this.audio) {
        this.stop();
        this.activeCallbacks.onEnd?.();
      }
    };
    window.addEventListener(STOP_ALL_AUDIO_EVENT, this.stopAllListener);
  }

  private unbindStopAllListener() {
    if (typeof window === "undefined" || !this.stopAllListener) return;
    window.removeEventListener(STOP_ALL_AUDIO_EVENT, this.stopAllListener);
    this.stopAllListener = null;
  }

  public setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.5, Math.min(2.5, Number(rate) || 1.0));
    this.currentRate = clamped;
    if (this.audio) {
      this.audio.playbackRate = clamped;
    }
  }
  private rafId: number | null = null;
  private fallbackTimerId: number | null = null;
  private abortController: AbortController | null = null;
  private prefetchAbortControllers: Set<AbortController> = new Set();
  private sessionToken = 0;
  private mode: "idle" | "neural" | "browser" = "idle";
  private paused = false;
  private currentTimings: TtsWordTiming[] = [];
  private currentDurationMs = 0;
  private currentWordOffset = 0;
  private currentSentenceOffset = 0;
  private lastTimingIndex = -1;
  private activeCallbacks: PlayCallbacks = {};
  private fallbackStartTs = 0;
  private fallbackPausedOffsetMs = 0;

  private clearPreloadedAudio() {
    for (const a of this.preloadedAudio.values()) {
      try {
        a.pause();
        a.removeAttribute("src");
        a.load();
      } catch {
        // ignore
      }
    }
    this.preloadedAudio.clear();
  }

  private destroyAudio() {
    if (this.audioStartTimerId !== null) {
      window.clearTimeout(this.audioStartTimerId);
      this.audioStartTimerId = null;
    }
    if (this.audioWatchdogTimerId !== null) {
      window.clearTimeout(this.audioWatchdogTimerId);
      this.audioWatchdogTimerId = null;
    }
    if (this.audioStallTimerId !== null) {
      window.clearTimeout(this.audioStallTimerId);
      this.audioStallTimerId = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audio) {
      const a = this.audio;
      this.audio = null;
      try {
        a.onended = null;
        a.onerror = null;
        a.onstalled = null;
        a.onplaying = null;
        a.onprogress = null;
        a.ontimeupdate = null;
        a.pause();
        a.removeAttribute("src");
        a.load();
      } catch {
        // ignore audio reset issues
      }
    }
  }

  private cancelBrowserSpeech() {
    if (this.fallbackTimerId !== null) {
      window.clearInterval(this.fallbackTimerId);
      this.fallbackTimerId = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  stop() {
    if (activeSpeechControllerId === this.controllerId) {
      activeSpeechControllerId = null;
      activeSpeechControllerPreempt = null;
    }
    this.sessionToken += 1;
    this.paused = false;
    this.mode = "idle";
    this.lastTimingIndex = -1;
    this.currentWordOffset = 0;
    this.currentSentenceOffset = 0;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    for (const c of this.prefetchAbortControllers) {
      c.abort();
    }
    this.prefetchAbortControllers.clear();

    this.destroyAudio();
    this.clearPreloadedAudio();
    this.cancelBrowserSpeech();
    this.unbindStopAllListener();
  }

  pause() {
    if (this.paused || this.mode === "idle") return;
    this.paused = true;
    if (this.mode === "neural" && this.audio) {
      this.audio.pause();
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (this.mode === "browser" && typeof window !== "undefined" && "speechSynthesis" in window) {
      this.fallbackPausedOffsetMs = Math.max(0, performance.now() - this.fallbackStartTs);
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore
      }
    }
  }

  resume() {
    if (!this.paused || this.mode === "idle") return;
    this.paused = false;
    if (this.mode === "neural" && this.audio) {
      const token = this.sessionToken;
      void this.audio.play().catch((err) => {
        if (token === this.sessionToken) {
          if (err instanceof DOMException && err.name === "NotAllowedError") {
            this.activeCallbacks.onError?.(
              "Audio autoplay blocked — press Read Page again to start playback.",
              "autoplay_blocked"
            );
          } else {
            this.activeCallbacks.onError?.("Could not resume audio playback.", "unavailable");
          }
        }
      });
      this.startNeuralRaf(token);
    } else if (this.mode === "browser" && typeof window !== "undefined" && "speechSynthesis" in window) {
      this.fallbackStartTs = performance.now() - this.fallbackPausedOffsetMs;
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  async play(req: PlayRequest, callbacks: PlayCallbacks): Promise<void> {
    if (!speechPlaybackEnabled) {
      callbacks.onEnd?.();
      return;
    }
    if (activeSpeechControllerId !== null && activeSpeechControllerId !== this.controllerId) {
      const preempt = activeSpeechControllerPreempt;
      activeSpeechControllerId = null;
      activeSpeechControllerPreempt = null;
      preempt?.();
    }
    this.stop();
    activeSpeechControllerId = this.controllerId;
    activeSpeechControllerPreempt = () => {
      const cb = this.activeCallbacks;
      this.activeCallbacks = {};
      this.stop();
      cb.onError?.("Preempted by another speech request.", "cancelled");
    };
    this.bindStopAllListener();
    const token = this.sessionToken;
    this.activeCallbacks = callbacks;
    this.currentRate = Math.max(0.5, Math.min(2.5, Number(req.rate) || 1.0));

    const text = req.text.trim();
    if (!text) {
      callbacks.onEnd?.();
      return;
    }

    const chunks = req.skipTimestamps
      ? splitIntoSpeechChunks(text, { fastFirstChunk: true })
      : splitIntoSpeechChunks(text);
    const totalChunks = chunks.length;
    const chunkPromises = new Map<number, Promise<TtsResponse>>();
    let nearEndFired = false;
    let startedFired = false;

    const preloadUrl = (audioUrl: string) => {
      if (typeof window === "undefined" || this.preloadedAudio.has(audioUrl)) return;
      try {
        while (this.preloadedAudio.size >= MAX_PRELOADED_AUDIO) {
          const oldestKey = this.preloadedAudio.keys().next().value;
          if (oldestKey === undefined) break;
          const old = this.preloadedAudio.get(oldestKey);
          if (old) {
            try {
              old.pause();
              old.src = "";
            } catch {
              // ignore
            }
          }
          this.preloadedAudio.delete(oldestKey);
        }
        const a = new Audio(audioUrl);
        a.preload = "auto";
        a.playbackRate = this.currentRate;
        this.preloadedAudio.set(audioUrl, a);
      } catch {
        // ignore preload failures
      }
    };

    const fetchChunk = (idx: number, signal?: AbortSignal): Promise<TtsResponse> => {
      const existing = chunkPromises.get(idx);
      if (existing) return existing;
      const chunk = chunks[idx];
      const p = synthesizeSpeech({
        text: chunk.text,
        lang: req.lang,
        voice: req.voice,
        rate: req.rate,
        skipTimestamps: req.skipTimestamps,
        signal,
      }).then((res) => {
        if (token === this.sessionToken) {
          preloadUrl(res.audio_url);
        }
        return res;
      });
      chunkPromises.set(idx, p);
      return p;
    };

    // Sequential 3-chunk lookahead prefetch so local TTS workers (Supertonic 3 / Kokoro) never starve chunk[0]
    let prefetchCursor = 1;
    let prefetchInFlight = false;
    const pumpLookahead = (currentIdx: number) => {
      if (prefetchInFlight || token !== this.sessionToken) return;
      const targetMax = Math.min(totalChunks - 1, currentIdx + 3);
      if (prefetchCursor <= currentIdx) prefetchCursor = currentIdx + 1;
      if (prefetchCursor > targetMax) return;

      const nextIdx = prefetchCursor;
      prefetchCursor += 1;
      prefetchInFlight = true;
      const pfAbort = new AbortController();
      this.prefetchAbortControllers.add(pfAbort);
      void fetchChunk(nextIdx, pfAbort.signal)
        .catch(() => {
          chunkPromises.delete(nextIdx);
        })
        .finally(() => {
          this.prefetchAbortControllers.delete(pfAbort);
          prefetchInFlight = false;
          if (token === this.sessionToken) {
            pumpLookahead(currentIdx);
          }
        });
    };

    for (let i = 0; i < totalChunks; i += 1) {
      if (token !== this.sessionToken) return;
      const chunk = chunks[i];
      const abort = new AbortController();
      this.abortController = abort;

      // Notify UI if this chunk is still cold-synthesizing
      if (i > 0 && !chunkPromises.has(i)) {
        callbacks.onBuffering?.(i, totalChunks);
      }

      let tts: TtsResponse;
      try {
        tts = await fetchChunk(i, abort.signal);
      } catch (firstErr) {
        if (token !== this.sessionToken) return;
        chunkPromises.delete(i);
        if (firstErr instanceof DOMException && firstErr.name === "AbortError") {
          callbacks.onError?.("Playback cancelled.");
          return;
        }
        if (isTimeoutError(firstErr)) {
          this.playBrowserFallback(chunks.slice(i).map((c) => c.text).join(" "), req.lang, req.rate, token, callbacks);
          return;
        }
        // Retry once before touching browser fallback
        try {
          tts = await fetchChunk(i, abort.signal);
        } catch (retryErr) {
          if (token !== this.sessionToken) return;
          chunkPromises.delete(i);
          if (retryErr instanceof DOMException && retryErr.name === "AbortError") {
            callbacks.onError?.("Playback cancelled.");
            return;
          }
          this.playBrowserFallback(chunks.slice(i).map((c) => c.text).join(" "), req.lang, req.rate, token, callbacks);
          return;
        }
      }

      if (token !== this.sessionToken) return;

      // Kick off lookahead prefetch for the next 2 sentences immediately
      pumpLookahead(i);

      // Fire onNearEnd once when entering the last 1-2 chunks for seamless next-block prefetch
      if (!nearEndFired && i >= Math.max(0, totalChunks - 2)) {
        nearEndFired = true;
        callbacks.onNearEnd?.();
      }

      // Guarantee zero overlap before starting this chunk's audio element
      this.destroyAudio();
      this.cancelBrowserSpeech();

      const pre = this.preloadedAudio.get(tts.audio_url);
      if (pre) this.preloadedAudio.delete(tts.audio_url);
      const audio = pre || new Audio(tts.audio_url);
      audio.preload = "auto";
      audio.playbackRate = this.currentRate;
      this.audio = audio;
      this.mode = "neural";
      this.paused = false;
      this.currentTimings = Array.isArray(tts.word_timings) ? tts.word_timings : [];
      this.currentDurationMs = tts.duration_ms || 0;
      this.currentWordOffset = chunk.wordOffset;
      this.currentSentenceOffset = chunk.sentenceOffset;
      this.lastTimingIndex = -1;

      const chunkCompleted = await new Promise<"ended" | "error" | "cancelled">((resolve) => {
        let settled = false;
        const resolveOnce = (result: "ended" | "error" | "cancelled") => {
          if (settled) return;
          settled = true;
          resolve(result);
        };
        const clearStallTimer = () => {
          if (this.audioStallTimerId !== null) {
            window.clearTimeout(this.audioStallTimerId);
            this.audioStallTimerId = null;
          }
        };
        const armWatchdog = () => {
          if (this.audioWatchdogTimerId !== null) {
            window.clearTimeout(this.audioWatchdogTimerId);
          }
          const durationMs = this.currentDurationMs || (Number.isFinite(audio.duration) ? audio.duration * 1000 : 0);
          const watchdogMs = Math.max(20000, Math.round((durationMs / Math.max(0.5, this.currentRate)) * 1.5));
          this.audioWatchdogTimerId = window.setTimeout(() => {
            if (token !== this.sessionToken || this.audio !== audio || settled) return;
            if (this.paused) {
              armWatchdog();
              return;
            }
            this.destroyAudio();
            resolveOnce("error");
          }, watchdogMs);
        };

        audio.onended = () => {
          if (token !== this.sessionToken) {
            resolveOnce("cancelled");
            return;
          }
          this.destroyAudio();
          resolveOnce("ended");
        };
        audio.onerror = () => {
          if (token !== this.sessionToken) {
            resolveOnce("cancelled");
            return;
          }
          this.destroyAudio();
          resolveOnce("error");
        };
        audio.onstalled = () => {
          if (token !== this.sessionToken || this.audio !== audio || this.paused || settled) return;
          clearStallTimer();
          this.audioStallTimerId = window.setTimeout(() => {
            if (token !== this.sessionToken || this.audio !== audio || this.paused || settled) return;
            this.destroyAudio();
            resolveOnce("error");
          }, 8000);
        };
        audio.onplaying = clearStallTimer;
        audio.onprogress = clearStallTimer;
        audio.ontimeupdate = clearStallTimer;

        armWatchdog();

        const playPromise = audio.play();
        const startCheck = playPromise
          ? Promise.race([
              playPromise,
              new Promise<never>((_, reject) => {
                this.audioStartTimerId = window.setTimeout(
                  () => reject(new Error("Audio playback start timed out")),
                  25000
                );
              }),
            ])
          : Promise.resolve();

        startCheck
          .then(() => {
            if (this.audioStartTimerId !== null) {
              window.clearTimeout(this.audioStartTimerId);
              this.audioStartTimerId = null;
            }
            if (token !== this.sessionToken || this.audio !== audio) {
              try {
                audio.onended = null;
                audio.onerror = null;
                audio.onstalled = null;
                audio.onplaying = null;
                audio.onprogress = null;
                audio.ontimeupdate = null;
                audio.pause();
                audio.removeAttribute("src");
                audio.load();
              } catch {
                // ignore
              }
              resolveOnce("cancelled");
              return;
            }
            if (!startedFired) {
              startedFired = true;
              callbacks.onStart?.({
                mode: "neural",
                voice: tts.voice || req.voice || getDefaultVoice(req.lang),
                durationMs: this.currentDurationMs,
                wordTimings: this.currentTimings,
              });
            }
            this.startNeuralRaf(token);
          })
          .catch((err) => {
            if (this.audioStartTimerId !== null) {
              window.clearTimeout(this.audioStartTimerId);
              this.audioStartTimerId = null;
            }
            if (token !== this.sessionToken) {
              resolveOnce("cancelled");
              return;
            }
            this.destroyAudio();
            if (err instanceof DOMException && err.name === "AbortError") {
              callbacks.onError?.("Playback cancelled.", "cancelled");
              resolveOnce("cancelled");
              return;
            }
            if (err instanceof DOMException && err.name === "NotAllowedError") {
              callbacks.onError?.(
                "Neural audio is ready — click Read Page again to start playback.",
                "autoplay_blocked"
              );
              resolveOnce("cancelled");
              return;
            }
            resolveOnce("error");
          });
      });

      if (chunkCompleted === "cancelled") return;
      if (chunkCompleted === "error") {
        this.playBrowserFallback(chunks.slice(i).map((c) => c.text).join(" "), req.lang, req.rate, token, callbacks);
        return;
      }
    }

    if (token !== this.sessionToken) return;
    this.mode = "idle";
    this.clearPreloadedAudio();
    this.unbindStopAllListener();
    callbacks.onEnd?.();
  }

  private startNeuralRaf(token: number) {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }

    const tick = () => {
      if (token !== this.sessionToken || !this.audio || this.paused) return;
      const ms = this.audio.currentTime * 1000;
      const durationMs =
        this.currentDurationMs || (Number.isFinite(this.audio.duration) ? this.audio.duration * 1000 : 0);

      if (this.currentTimings.length > 0) {
        let activeIdx = -1;
        for (let i = 0; i < this.currentTimings.length; i += 1) {
          const wt = this.currentTimings[i];
          if (ms >= wt.start_ms - 18) {
            activeIdx = i;
          } else {
            break;
          }
        }
        if (activeIdx >= 0 && activeIdx !== this.lastTimingIndex) {
          this.lastTimingIndex = activeIdx;
          const wt = this.currentTimings[activeIdx];
          const rawDispIdx =
            typeof wt.display_token_index === "number"
              ? wt.display_token_index
              : typeof wt.token_index === "number"
                ? wt.token_index
                : null;
          this.activeCallbacks.onHighlight?.({
            wordTimingIndex: this.currentWordOffset + activeIdx,
            word: wt.display_word || wt.word,
            sentenceIndex: this.currentSentenceOffset + (wt.sentence_index ?? 0),
            displayTokenIndex:
              rawDispIdx !== null ? this.currentWordOffset + rawDispIdx : null,
            currentTimeMs: ms,
            durationMs,
          });
        }
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private playBrowserFallback(
    text: string,
    lang: StudyLanguageCode,
    rate: SpeechRate,
    token: number,
    callbacks: PlayCallbacks
  ) {
    // Always kill any lingering neural <audio> element before speaking fallback audio.
    this.destroyAudio();
    this.cancelBrowserSpeech();

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      callbacks.onError?.("Speech synthesis is unavailable in this browser.", "unavailable");
      callbacks.onEnd?.();
      return;
    }

    callbacks.onFallback?.();
    this.mode = "browser";
    this.paused = false;

    const synth = window.speechSynthesis;

    const timings = buildFallbackWords(text, rate);
    this.currentTimings = timings;
    this.currentDurationMs = timings.length > 0 ? timings[timings.length - 1].end_ms : 0;
    this.lastTimingIndex = -1;

    const normLang = normalizeStudyLang(lang);
    const targetLocale = BROWSER_LOCALE_MAP[normLang];
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = targetLocale;
    utterance.rate = rate;

    const voices = synth.getVoices();
    const matched =
      normLang === "en"
        ? voices.find((v) => v.lang.toLowerCase().startsWith("en") && /online.*natural|ava|aria|jenny|natural/i.test(v.name)) ||
          voices.find((v) => v.lang.toLowerCase().startsWith("en") && /google|zira|samantha/i.test(v.name)) ||
          voices.find((v) => v.lang.toLowerCase().startsWith("en-us")) ||
          voices.find((v) => v.lang.toLowerCase().startsWith("en"))
        : voices.find((v) => v.lang.toLowerCase().startsWith(normLang) && /natural|neural|google/i.test(v.name)) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(normLang));
    if (matched) utterance.voice = matched;

    callbacks.onStart?.({
      mode: "browser",
      voice: matched?.name || `Browser ${normLang.toUpperCase()}`,
      durationMs: this.currentDurationMs,
      wordTimings: timings,
    });

    this.fallbackStartTs = performance.now();

    utterance.onboundary = (event) => {
      if (token !== this.sessionToken || this.paused) return;
      if (event.name === "word" && typeof event.charIndex === "number") {
        const prefix = text.slice(0, event.charIndex);
        const wordIdx = prefix.trim() ? prefix.trim().split(/\s+/).length : 0;
        const clamped = Math.min(timings.length - 1, Math.max(0, wordIdx));
        if (clamped !== this.lastTimingIndex && timings[clamped]) {
          this.lastTimingIndex = clamped;
          callbacks.onHighlight?.({
            wordTimingIndex: clamped,
            word: timings[clamped].word,
            sentenceIndex: timings[clamped].sentence_index,
            displayTokenIndex: clamped,
            currentTimeMs: performance.now() - this.fallbackStartTs,
            durationMs: this.currentDurationMs,
          });
        }
      }
    };

    // Timer safety highlight in case browser voice doesn't fire onboundary (common on Windows Hindi voices)
    this.fallbackTimerId = window.setInterval(() => {
      if (token !== this.sessionToken || this.paused) return;
      const elapsed = performance.now() - this.fallbackStartTs;
      let idx = -1;
      for (let i = 0; i < timings.length; i += 1) {
        if (elapsed >= timings[i].start_ms) idx = i;
        else break;
      }
      if (idx > this.lastTimingIndex && timings[idx]) {
        this.lastTimingIndex = idx;
        callbacks.onHighlight?.({
          wordTimingIndex: idx,
          word: timings[idx].word,
          sentenceIndex: timings[idx].sentence_index,
          displayTokenIndex: idx,
          currentTimeMs: elapsed,
          durationMs: this.currentDurationMs,
        });
      }
    }, 110);

    utterance.onend = () => {
      if (token !== this.sessionToken) return;
      if (this.fallbackTimerId !== null) {
        window.clearInterval(this.fallbackTimerId);
        this.fallbackTimerId = null;
      }
      this.mode = "idle";
      this.unbindStopAllListener();
      callbacks.onEnd?.();
    };

    utterance.onerror = (ev) => {
      if (token !== this.sessionToken) return;
      if (this.fallbackTimerId !== null) {
        window.clearInterval(this.fallbackTimerId);
        this.fallbackTimerId = null;
      }
      this.mode = "idle";
      this.unbindStopAllListener();
      const errName = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
      if (errName === "not-allowed") {
        callbacks.onError?.("Speech playback blocked by browser.", "autoplay_blocked");
      } else if (errName !== "canceled" && errName !== "interrupted") {
        callbacks.onError?.("Speech engine unavailable.", "unavailable");
      }
      callbacks.onEnd?.();
    };

    synth.speak(utterance);
  }
}
