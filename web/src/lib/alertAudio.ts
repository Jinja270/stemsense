import { announceToScreenReader, type AnnouncePriority } from "@/components/SrAnnouncer";
import { playEarcon, type EarconKind } from "@/lib/audioCues";
import { STOP_ALL_AUDIO_EVENT } from "@/lib/ttsClient";

export type AlertClipId =
  | "class_live_home"
  | "class_live_bg"
  | "class_deleted"
  | "class_enrolled"
  | "new_assignment"
  | "new_quiz"
  | "doubt_reply_home"
  | "live_quiz_pushed"
  | "live_doubt_reply"
  | "class_ended"
  | "ws_disconnected"
  | "mic_granted"
  | "mic_revoked"
  | "audio_blocked"
  | "audio_failed"
  | "mic_blocked"
  | "sync_error"
  | "join_failed"
  | "file_import_failed"
  | "search_failed"
  | "voice_cmd_error"
  | "quiz_1m_left"
  | "quiz_15s_left"
  | "quiz_time_up"
  | "quiz_save_failed"
  | "note_save_failed"
  | "recording_failed"
  | "sync_dropped"
  | "tts_autoplay_blocked"
  | "tts_unavailable"
  | "not_in_live_class";

export type AlertLang = "en" | "hi";

export const ALERT_CLIP_TEXT: Record<AlertClipId, { en: string; hi: string }> = {
  class_live_home: {
    en: "Class live. Press J.",
    hi: "कक्षा लाइव। J दबाएँ।",
  },
  class_live_bg: {
    en: "Class live. Press Alt J.",
    hi: "लाइव कक्षा। Alt J दबाएँ।",
  },
  class_deleted: {
    en: "Teacher removed this class.",
    hi: "शिक्षक ने कक्षा हटाई।",
  },
  class_enrolled: {
    en: "Joined new class. Press I.",
    hi: "नई कक्षा जुड़ी। I दबाएँ।",
  },
  new_assignment: {
    en: "New assignment posted. Press Q.",
    hi: "नया असाइनमेंट। Q दबाएँ।",
  },
  new_quiz: {
    en: "New quiz posted. Press Q.",
    hi: "नई क्विज़। Q दबाएँ।",
  },
  doubt_reply_home: {
    en: "Teacher replied. Press D.",
    hi: "उत्तर मिला। D दबाएँ।",
  },
  live_quiz_pushed: {
    en: "Quiz started. Press Alt Q.",
    hi: "क्विज़ शुरू। Alt Q दबाएँ।",
  },
  live_doubt_reply: {
    en: "Teacher replied. Press Alt R.",
    hi: "उत्तर मिला। Alt R दबाएँ।",
  },
  class_ended: {
    en: "Class ended. Saving notes.",
    hi: "कक्षा समाप्त। नोट्स सहेज रहे।",
  },
  ws_disconnected: {
    en: "Disconnected from live class.",
    hi: "लाइव कक्षा कट गई।",
  },
  mic_granted: {
    en: "Mic ready. Press Alt M.",
    hi: "माइक तैयार। Alt M दबाएँ।",
  },
  mic_revoked: {
    en: "Teacher muted your mic.",
    hi: "शिक्षक ने माइक बंद किया।",
  },
  audio_blocked: {
    en: "Audio blocked. Press Alt U.",
    hi: "ऑडियो रुका। Alt U दबाएँ।",
  },
  audio_failed: {
    en: "Audio connection failed.",
    hi: "ऑडियो कनेक्शन विफल।",
  },
  mic_blocked: {
    en: "Microphone permission blocked.",
    hi: "माइक अनुमति बंद है।",
  },
  sync_error: {
    en: "Classroom sync error.",
    hi: "कक्षा सिंक त्रुटि।",
  },
  join_failed: {
    en: "Join failed. Press J.",
    hi: "जुड़ नहीं पाए। J दबाएँ।",
  },
  file_import_failed: {
    en: "File import failed.",
    hi: "फ़ाइल आयात विफल।",
  },
  search_failed: {
    en: "Search failed.",
    hi: "खोज विफल हुई।",
  },
  voice_cmd_error: {
    en: "Voice command error.",
    hi: "वॉयस कमांड त्रुटि।",
  },
  quiz_1m_left: {
    en: "One minute remaining.",
    hi: "एक मिनट बचा है।",
  },
  quiz_15s_left: {
    en: "Fifteen seconds left.",
    hi: "पंद्रह सेकंड बचे हैं।",
  },
  quiz_time_up: {
    en: "Time up. Submitted.",
    hi: "समय समाप्त। जमा हुआ।",
  },
  quiz_save_failed: {
    en: "Save failed. Press R.",
    hi: "सहेजना विफल। R दबाएँ।",
  },
  note_save_failed: {
    en: "Note save failed.",
    hi: "नोट सहेजना विफल।",
  },
  recording_failed: {
    en: "Recording failed.",
    hi: "रिकॉर्डिंग विफल हुई।",
  },
  sync_dropped: {
    en: "Sync failed. Check connection.",
    hi: "सिंक विफल। कनेक्शन जाँचें।",
  },
  tts_autoplay_blocked: {
    en: "Press Read Page again.",
    hi: "फिर से पढ़ें दबाएँ।",
  },
  tts_unavailable: {
    en: "Speech engine unavailable.",
    hi: "आवाज़ इंजन उपलब्ध नहीं।",
  },
  not_in_live_class: {
    en: "Not in live class.",
    hi: "लाइव कक्षा में नहीं।",
  },
};

export interface PlayAlertClipOptions {
  earcon?: EarconKind;
  srText?: string;
  screenReaderMode: boolean;
  politeness?: AnnouncePriority;
}

const DEDUPE_COOLDOWN_MS = 600;
const MAX_QUEUE_LENGTH = 6;
const GESTURE_RETRY_TTL_MS = 15_000;
const DRAIN_SAFETY_TIMEOUT_MS = 8_000;

interface PendingGestureEntry {
  url: string;
  ts: number;
}

const lastPlayedAt = new Map<AlertClipId, number>();
const preloadedUrls = new Map<string, HTMLAudioElement>();
const clipQueue: string[] = [];
const pendingGestureQueue: PendingGestureEntry[] = [];
let activeAudio: HTMLAudioElement | null = null;
let activeDrainTimer: number | null = null;
let isPlayingQueue = false;
let gestureListenersAttached = false;
let stopListenerAttached = false;

function clearActiveDrainTimer(): void {
  if (activeDrainTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(activeDrainTimer);
    activeDrainTimer = null;
  }
}

function pruneExpiredGestureEntries(now = Date.now()): void {
  for (let i = pendingGestureQueue.length - 1; i >= 0; i -= 1) {
    if (now - pendingGestureQueue[i].ts > GESTURE_RETRY_TTL_MS) {
      pendingGestureQueue.splice(i, 1);
    }
  }
}

function detachGestureRetryListeners(): void {
  if (!gestureListenersAttached || typeof window === "undefined") return;
  gestureListenersAttached = false;
  window.removeEventListener("pointerdown", flushPendingGestureClips, true);
  window.removeEventListener("keydown", flushPendingGestureClips, true);
  window.removeEventListener("touchstart", flushPendingGestureClips, true);
}

/**
 * Stop any currently playing alert clip, clear queued & pending-gesture clips,
 * and reset queue state so audio can never deadlock or bleed into the mic.
 */
export function stopAlertAudio(): void {
  clearActiveDrainTimer();
  clipQueue.length = 0;
  pendingGestureQueue.length = 0;
  detachGestureRetryListeners();
  const cur = activeAudio;
  activeAudio = null;
  isPlayingQueue = false;
  if (cur) {
    try {
      cur.pause();
      cur.removeAttribute("src");
      cur.load();
    } catch {
      // ignore teardown errors
    }
  }
}

function ensureStopListener(): void {
  if (stopListenerAttached || typeof window === "undefined") return;
  stopListenerAttached = true;
  window.addEventListener(STOP_ALL_AUDIO_EVENT, () => {
    stopAlertAudio();
  });
}

function flushPendingGestureClips(ev?: Event): void {
  // Never flush queued alert clips on Escape or microphone/voice activation keys.
  if (typeof KeyboardEvent !== "undefined" && ev instanceof KeyboardEvent) {
    const key = ev.key;
    if (key === "Escape" || key === "m" || key === "M" || key === "v" || key === "V") {
      return;
    }
  }
  detachGestureRetryListeners();
  pruneExpiredGestureEntries();
  if (pendingGestureQueue.length === 0) return;
  const pending = pendingGestureQueue.splice(0, pendingGestureQueue.length);
  for (const entry of pending) {
    if (clipQueue.length >= MAX_QUEUE_LENGTH) {
      clipQueue.shift();
    }
    clipQueue.push(entry.url);
  }
  drainQueue();
}

function attachGestureRetryListeners(): void {
  if (gestureListenersAttached || typeof window === "undefined") return;
  gestureListenersAttached = true;
  window.addEventListener("pointerdown", flushPendingGestureClips, { capture: true, passive: true });
  window.addEventListener("keydown", flushPendingGestureClips, { capture: true, passive: true });
  window.addEventListener("touchstart", flushPendingGestureClips, { capture: true, passive: true });
}

function retainForGestureRetry(url: string): void {
  const now = Date.now();
  pruneExpiredGestureEntries(now);
  const existing = pendingGestureQueue.find((e) => e.url === url);
  if (existing) {
    existing.ts = now;
    attachGestureRetryListeners();
    return;
  }
  if (pendingGestureQueue.length >= MAX_QUEUE_LENGTH) {
    pendingGestureQueue.shift();
  }
  pendingGestureQueue.push({ url, ts: now });
  attachGestureRetryListeners();
}

function normalizeAlertLang(lang: "en" | "hi" | string | undefined): AlertLang {
  if (!lang) return "en";
  return lang.toLowerCase().trim().startsWith("hi") ? "hi" : "en";
}

export function getAlertClipUrl(clipId: AlertClipId, lang: "en" | "hi" | string = "en"): string {
  const normLang = normalizeAlertLang(lang);
  return `/audio/alerts/${normLang}/${clipId}.mp3`;
}

export function preloadAlertClip(clipId: AlertClipId, lang: "en" | "hi" | string = "en"): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  const url = getAlertClipUrl(clipId, lang);
  if (preloadedUrls.has(url)) return;
  try {
    const audio = new Audio(url);
    audio.preload = "auto";
    preloadedUrls.set(url, audio);
  } catch {
    // Preloading is strictly best-effort
  }
}

function drainQueue(): void {
  if (isPlayingQueue) return;
  const nextUrl = clipQueue.shift();
  if (!nextUrl) return;
  if (typeof window === "undefined" || typeof Audio === "undefined") {
    clipQueue.length = 0;
    return;
  }

  isPlayingQueue = true;
  let audio: HTMLAudioElement;
  try {
    audio = new Audio(nextUrl);
    audio.preload = "auto";
    audio.volume = 0.92;
  } catch {
    isPlayingQueue = false;
    activeAudio = null;
    drainQueue();
    return;
  }

  activeAudio = audio;
  let settled = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    clearActiveDrainTimer();
    audio.removeEventListener("ended", finish);
    audio.removeEventListener("error", finish);
    audio.removeEventListener("stalled", finish);
    audio.removeEventListener("abort", finish);
    if (activeAudio === audio) {
      activeAudio = null;
    }
    isPlayingQueue = false;
    drainQueue();
  };

  audio.addEventListener("ended", finish, { once: true });
  audio.addEventListener("error", finish, { once: true });
  audio.addEventListener("stalled", finish, { once: true });
  audio.addEventListener("abort", finish, { once: true });
  if (typeof window !== "undefined") {
    clearActiveDrainTimer();
    activeDrainTimer = window.setTimeout(finish, DRAIN_SAFETY_TIMEOUT_MS);
  }

  try {
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((err: unknown) => {
        const isNotAllowed =
          (err instanceof Error && err.name === "NotAllowedError") ||
          (typeof err === "object" && err !== null && (err as { name?: string }).name === "NotAllowedError");
        if (isNotAllowed) {
          retainForGestureRetry(nextUrl);
        }
        finish();
      });
    }
  } catch (err: unknown) {
    const isNotAllowed =
      (err instanceof Error && err.name === "NotAllowedError") ||
      (typeof err === "object" && err !== null && (err as { name?: string }).name === "NotAllowedError");
    if (isNotAllowed) {
      retainForGestureRetry(nextUrl);
    }
    finish();
  }
}

function enqueueClip(clipId: AlertClipId, normLang: AlertLang): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  ensureStopListener();
  const now = Date.now();
  const prevAt = lastPlayedAt.get(clipId) ?? 0;
  if (now - prevAt < DEDUPE_COOLDOWN_MS) {
    return;
  }
  lastPlayedAt.set(clipId, now);

  const url = getAlertClipUrl(clipId, normLang);
  if (clipQueue.length >= MAX_QUEUE_LENGTH) {
    clipQueue.shift();
  }
  clipQueue.push(url);
  drainQueue();
}

/**
 * Play a non-interrupting pre-baked alert clip on a dedicated overlay HTMLAudioElement queue.
 * Never touches UnifiedSpeechController or playRequestIdRef.
 * When `screenReaderMode` is true, plays only the optional earcon and emits exactly one
 * deduplicated screen-reader announcement without playing the spoken MP3 clip.
 */
export function playAlertClip(
  clipId: AlertClipId,
  lang: "en" | "hi" | string,
  opts: PlayAlertClipOptions
): void {
  const normLang = normalizeAlertLang(lang);
  if (opts.earcon) {
    playEarcon(opts.earcon);
  }
  const message = opts.srText ?? ALERT_CLIP_TEXT[clipId][normLang];
  announceToScreenReader(message, opts.politeness ?? "assertive");
  if (!opts.screenReaderMode) {
    enqueueClip(clipId, normLang);
  }
}
