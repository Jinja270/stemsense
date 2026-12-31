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

export const ALERT_AUDIO_CACHE_VERSION = "2";

export const CORE_LIVE_ALERT_CLIPS: readonly AlertClipId[] = [
  "class_live_home",
  "class_live_bg",
  "live_quiz_pushed",
  "live_doubt_reply",
  "class_ended",
  "ws_disconnected",
  "mic_granted",
  "mic_revoked",
  "audio_blocked",
  "audio_failed",
  "sync_error",
  "join_failed",
];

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

const DEDUPE_COOLDOWN_MS = 1_200;
const MAX_QUEUE_LENGTH = 6;
const DRAIN_SAFETY_TIMEOUT_MS = 8_000;
// Minimal valid silent WAV (44-byte header + 1 zero sample, 8 kHz mono PCM16)
// used solely to unlock the shared alert HTMLAudioElement on the first user gesture.
const SILENT_UNLOCK_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

interface QueuedAlertEntry {
  clipId: AlertClipId;
  lang: AlertLang;
  url: string;
  message: string;
  politeness: AnnouncePriority;
  earconPlayed: boolean;
  srAnnounced: boolean;
}

const lastPlayedAt = new Map<AlertClipId, number>();
const preloadedUrls = new Map<string, HTMLAudioElement>();
const preloadedCoreLangs = new Set<AlertLang>();
const clipQueue: QueuedAlertEntry[] = [];

let sharedAlertAudio: HTMLAudioElement | null = null;
let activeDrainTimer: number | null = null;
let activeCleanup: (() => void) | null = null;
let activePlaybackToken = 0;
let isPlayingQueue = false;
let isAlertAudioUnlocked = false;
let unlockListenersAttached = false;
let stopListenerAttached = false;
let lastPreloadLang: AlertLang = "en";

function clearActiveDrainTimer(): void {
  if (activeDrainTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(activeDrainTimer);
    activeDrainTimer = null;
  }
}

function lockAudioElementProps(audio: HTMLAudioElement): void {
  audio.defaultPlaybackRate = 1.0;
  audio.playbackRate = 1.0;
  audio.volume = 1.0;
  audio.muted = false;
}

function getOrCreateSharedAlertAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined" || typeof Audio === "undefined") return null;
  if (!sharedAlertAudio) {
    try {
      const audio = new Audio();
      audio.preload = "auto";
      lockAudioElementProps(audio);
      sharedAlertAudio = audio;
    } catch {
      return null;
    }
  }
  return sharedAlertAudio;
}

function fallbackEarconForClip(clipId: AlertClipId): EarconKind {
  if (
    clipId.endsWith("_failed") ||
    clipId.endsWith("_error") ||
    clipId.endsWith("_blocked") ||
    clipId === "ws_disconnected" ||
    clipId === "sync_dropped" ||
    clipId === "tts_unavailable"
  ) {
    return "error";
  }
  if (clipId === "live_quiz_pushed" || clipId === "new_quiz" || clipId === "new_assignment") {
    return "quizAlert";
  }
  if (clipId === "live_doubt_reply" || clipId === "doubt_reply_home") {
    return "teacherReply";
  }
  if (clipId === "mic_granted") {
    return "micReady";
  }
  return "classLive";
}

function isNotAllowedError(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === "NotAllowedError") ||
    (typeof err === "object" &&
      err !== null &&
      (err as { name?: string }).name === "NotAllowedError")
  );
}

function detachUnlockListeners(): void {
  if (!unlockListenersAttached || typeof window === "undefined") return;
  unlockListenersAttached = false;
  window.removeEventListener("keydown", handleFirstUserGestureUnlock, true);
  window.removeEventListener("pointerdown", handleFirstUserGestureUnlock, true);
  window.removeEventListener("touchstart", handleFirstUserGestureUnlock, true);
}

function handleFirstUserGestureUnlock(): void {
  if (isAlertAudioUnlocked) {
    detachUnlockListeners();
    return;
  }
  isAlertAudioUnlocked = true;
  detachUnlockListeners();

  // Warm core live-classroom clips for the active language after first gesture.
  preloadCoreAlertClips(lastPreloadLang);

  // Do not interrupt an alert that is already actively playing.
  if (isPlayingQueue) return;
  const audio = getOrCreateSharedAlertAudio();
  if (!audio) return;

  try {
    lockAudioElementProps(audio);
    audio.src = SILENT_UNLOCK_DATA_URI;
    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        if (!isPlayingQueue && audio.src === SILENT_UNLOCK_DATA_URI) {
          audio.pause();
        }
      }).catch(() => {
        // Keep unlocked flag false only if play was explicitly blocked again.
      });
    }
  } catch {
    // Unlocking is strictly best-effort.
  }
}

function ensureUnlockListeners(): void {
  if (isAlertAudioUnlocked || unlockListenersAttached || typeof window === "undefined") return;
  unlockListenersAttached = true;
  window.addEventListener("keydown", handleFirstUserGestureUnlock, {
    capture: true,
    passive: true,
  });
  window.addEventListener("pointerdown", handleFirstUserGestureUnlock, {
    capture: true,
    passive: true,
  });
  window.addEventListener("touchstart", handleFirstUserGestureUnlock, {
    capture: true,
    passive: true,
  });
}

function ensureStopListener(): void {
  if (stopListenerAttached || typeof window === "undefined") return;
  stopListenerAttached = true;
  window.addEventListener(STOP_ALL_AUDIO_EVENT, () => {
    stopAlertAudio();
  });
}

function normalizeAlertLang(lang: "en" | "hi" | string | undefined): AlertLang {
  if (!lang) return "en";
  return lang.toLowerCase().trim().startsWith("hi") ? "hi" : "en";
}

/**
 * Stop any currently playing alert clip, clear queued clips,
 * and reset queue state so audio can never overlap, deadlock, or bleed into the mic.
 */
export function stopAlertAudio(): void {
  activePlaybackToken += 1;
  clearActiveDrainTimer();
  clipQueue.length = 0;
  if (activeCleanup) {
    const cleanup = activeCleanup;
    activeCleanup = null;
    cleanup();
  }
  isPlayingQueue = false;
  const cur = sharedAlertAudio;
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

export function getAlertClipUrl(clipId: AlertClipId, lang: "en" | "hi" | string = "en"): string {
  const normLang = normalizeAlertLang(lang);
  return `/audio/alerts/${normLang}/${clipId}.mp3?v=${ALERT_AUDIO_CACHE_VERSION}`;
}

export function preloadAlertClip(clipId: AlertClipId, lang: "en" | "hi" | string = "en"): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  const url = getAlertClipUrl(clipId, lang);
  if (preloadedUrls.has(url)) return;
  try {
    const audio = new Audio(url);
    audio.preload = "auto";
    lockAudioElementProps(audio);
    preloadedUrls.set(url, audio);
  } catch {
    // Preloading is strictly best-effort.
  }
}

export function preloadCoreAlertClips(lang: "en" | "hi" | string = "en"): void {
  const normLang = normalizeAlertLang(lang);
  lastPreloadLang = normLang;
  if (preloadedCoreLangs.has(normLang)) return;
  preloadedCoreLangs.add(normLang);
  for (const clipId of CORE_LIVE_ALERT_CLIPS) {
    preloadAlertClip(clipId, normLang);
  }
}

function handleNotAllowedFallback(entry: QueuedAlertEntry): void {
  // Never fall back to window.speechSynthesis. Use crisp earcon + SR announcement only.
  isAlertAudioUnlocked = false;
  ensureUnlockListeners();
  if (!entry.earconPlayed) {
    entry.earconPlayed = true;
    playEarcon(fallbackEarconForClip(entry.clipId));
  }
  if (!entry.srAnnounced) {
    entry.srAnnounced = true;
    announceToScreenReader(entry.message, entry.politeness);
  }
}

function drainQueue(): void {
  if (isPlayingQueue) return;
  const nextEntry = clipQueue.shift();
  if (!nextEntry) return;

  const audio = getOrCreateSharedAlertAudio();
  if (!audio) {
    clipQueue.length = 0;
    return;
  }

  isPlayingQueue = true;
  const token = ++activePlaybackToken;
  let settled = false;

  const finish = () => {
    if (settled || token !== activePlaybackToken) return;
    settled = true;
    clearActiveDrainTimer();
    if (activeCleanup) {
      const cleanup = activeCleanup;
      activeCleanup = null;
      cleanup();
    }
    try {
      audio.pause();
    } catch {
      // ignore teardown errors
    }
    isPlayingQueue = false;
    drainQueue();
  };

  const onEnded = () => finish();
  const onError = () => finish();

  // Do NOT attach `stalled` or `abort` before swapping `audio.src`: Chromium fires
  // `abort` synchronously when replacing an existing `src` (e.g. silent unlock URI or
  // prior alert clip), which previously cancelled the new clip before `play()` ran.
  if (typeof window !== "undefined") {
    clearActiveDrainTimer();
    activeDrainTimer = window.setTimeout(finish, DRAIN_SAFETY_TIMEOUT_MS);
  }

  try {
    audio.pause();
    lockAudioElementProps(audio);
    audio.src = nextEntry.url;
    audio.currentTime = 0;

    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    activeCleanup = () => {
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          if (token === activePlaybackToken) {
            isAlertAudioUnlocked = true;
          }
        })
        .catch((err: unknown) => {
          if (token !== activePlaybackToken) return;
          if (isNotAllowedError(err)) {
            handleNotAllowedFallback(nextEntry);
          }
          finish();
        });
    }
  } catch (err: unknown) {
    if (isNotAllowedError(err)) {
      handleNotAllowedFallback(nextEntry);
    }
    finish();
  }
}

function enqueueClip(entry: QueuedAlertEntry): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  ensureStopListener();
  ensureUnlockListeners();
  lastPreloadLang = entry.lang;

  const now = Date.now();
  const prevAt = lastPlayedAt.get(entry.clipId) ?? 0;
  if (now - prevAt < DEDUPE_COOLDOWN_MS) {
    return;
  }
  lastPlayedAt.set(entry.clipId, now);

  if (clipQueue.length >= MAX_QUEUE_LENGTH) {
    clipQueue.shift();
  }
  clipQueue.push(entry);
  drainQueue();
}

let alertAudioEnabled = true;

export function setAlertAudioEnabled(enabled: boolean): void {
  alertAudioEnabled = enabled;
  if (!enabled) {
    stopAlertAudio();
  }
}

export function isAlertAudioEnabled(): boolean {
  return alertAudioEnabled;
}

export function isAlertAudioPlaying(): boolean {
  return isPlayingQueue || clipQueue.length > 0;
}

/**
 * Play a non-interrupting pre-baked alert clip on a single dedicated overlay HTMLAudioElement.
 * Never touches UnifiedSpeechController, controllerRef, playRequestIdRef, or window.speechSynthesis.
 * When `screenReaderMode` is true, plays only the optional earcon and emits exactly one
 * deduplicated screen-reader announcement without playing the spoken MP3 clip.
 */
export function playAlertClip(
  clipId: AlertClipId,
  lang: "en" | "hi" | string,
  opts: PlayAlertClipOptions
): void {
  if (!alertAudioEnabled) return;
  const normLang = normalizeAlertLang(lang);
  let earconPlayed = false;
  if (opts.earcon) {
    playEarcon(opts.earcon);
    earconPlayed = true;
  }
  const message = opts.srText ?? ALERT_CLIP_TEXT[clipId][normLang];
  const politeness = opts.politeness ?? "assertive";
  announceToScreenReader(message, politeness);

  if (!opts.screenReaderMode) {
    enqueueClip({
      clipId,
      lang: normLang,
      url: getAlertClipUrl(clipId, normLang),
      message,
      politeness,
      earconPlayed,
      srAnnounced: true,
    });
  }
}
