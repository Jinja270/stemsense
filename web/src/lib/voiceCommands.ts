/**
 * Hands-free Voice Command parser (Web Speech API continuous recognition).
 * Lets blind learners control STEMSense without touching the keyboard or mouse.
 */

export type VoiceCommandAction =
  // Reader actions (existing)
  | { type: "play_pause" }
  | { type: "stop" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "repeat" }
  | { type: "next_diagram" }
  | { type: "next_page" }
  | { type: "prev_page" }
  | { type: "jump_page"; page: number }
  | { type: "lang_hi" }
  | { type: "lang_en" }
  | { type: "ask" }
  | { type: "quiz" }
  | { type: "where_am_i" }
  | { type: "bookmark" }
  | { type: "help" }
  // Global app navigation
  | { type: "go_home" }
  | { type: "go_library" }
  | { type: "open_palette" }
  | { type: "voice_off" }
  // Student Home & LMS
  | { type: "focus_join_code" }
  | { type: "join_live_class" }
  | { type: "open_study_guides" }
  | { type: "open_doubts" }
  | { type: "ask_teacher" }
  | { type: "open_assignments" }
  | { type: "refresh_classes" }
  // Live classroom bar
  | { type: "raise_hand" }
  | { type: "toggle_mic" }
  | { type: "toggle_teacher_mute" }
  | { type: "toggle_follow" }
  | { type: "toggle_auto_notes" }
  | { type: "save_note_now" }
  | { type: "request_repeat" }
  | { type: "open_pushed_quiz" }
  | { type: "read_reply" }
  | { type: "dismiss_reply" }
  | { type: "leave_class" }
  // Accessibility & appearance
  | { type: "toggle_sr_mode" }
  | { type: "cycle_profile" };

export function parseVoiceCommand(rawTranscript: string): VoiceCommandAction | null {
  // Include \p{M} so Devanagari and Indic combining vowel marks/matras are preserved.
  const t = rawTranscript
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;

  const hasTerm = (pattern: string) =>
    new RegExp(`(?:^|[\\s,।.])(?:${pattern})(?=[\\s,।.]|$)`).test(t);

  // Explicit page jump: "page 5", "go to page 12", "पृष्ठ 5"
  const pageMatch = t.match(/(?:^|[\s,।.])(?:page|पृष्ठ)\s+(\d{1,3})(?=[\s,।.]|$)/);
  if (pageMatch) {
    return { type: "jump_page", page: Number(pageMatch[1]) };
  }

  // Higher-specificity global safety, palette, and accessibility phrases first.
  if (hasTerm("stop listening|voice off|disable voice|वॉइस बंद")) return { type: "voice_off" };
  if (hasTerm("command palette|search commands|कमांड")) return { type: "open_palette" };
  if (hasTerm("screen reader mode|स्क्रीन रीडर मोड")) return { type: "toggle_sr_mode" };
  if (
    hasTerm(
      "dark mode|high contrast|standard theme|anti glare|डार्क मोड|मानक थीम"
    )
  ) {
    return { type: "cycle_profile" };
  }

  // Live Classroom Bar (specific multi-word phrases before shorter reader verbs).
  if (hasTerm("open live quiz|pushed quiz|लाइव क्विज़|लाइव क्विज")) {
    return { type: "open_pushed_quiz" };
  }
  if (hasTerm("dismiss reply|close reply|सूचना बंद")) {
    return { type: "dismiss_reply" };
  }
  if (hasTerm("read reply|teacher reply|what did the teacher say|शिक्षक का उत्तर")) {
    return { type: "read_reply" };
  }
  if (hasTerm("say again teacher|repeat please|फिर से बताएं|फिर से बतायें")) {
    return { type: "request_repeat" };
  }
  if (hasTerm("leave class|exit class|कक्षा छोड़ें|कक्षा छोडें")) return { type: "leave_class" };
  if (hasTerm("mute teacher|unmute teacher|शिक्षक म्यूट")) {
    return { type: "toggle_teacher_mute" };
  }
  if (hasTerm("toggle mic|unmute mic|mute mic|माइक")) return { type: "toggle_mic" };
  if (hasTerm("raise hand|lower hand|हाथ उठाओ|हाथ नीचे")) return { type: "raise_hand" };
  if (hasTerm("follow teacher|explore independently|शिक्षक का अनुसरण")) {
    return { type: "toggle_follow" };
  }
  if (hasTerm("auto record|record notes|ऑटो रिकॉर्ड")) return { type: "toggle_auto_notes" };
  if (hasTerm("save note|नोट सहेजो")) return { type: "save_note_now" };

  // Student Home & LMS (specific phrases before "ask", "question", "home", etc.).
  if (hasTerm("ask teacher|new doubt|शिक्षक से पूछें")) return { type: "ask_teacher" };
  if (hasTerm("join live class|join live|लाइव कक्षा जुड़ें|लाइव कक्षा जुडें")) {
    return { type: "join_live_class" };
  }
  if (hasTerm("enter code|class code|कोड")) return { type: "focus_join_code" };
  if (hasTerm("study guides|saved notes|my notes|अध्ययन गाइड|नोट्स")) {
    return { type: "open_study_guides" };
  }
  if (hasTerm("my doubts|doubts|मेरे प्रश्न")) return { type: "open_doubts" };
  if (hasTerm("assignments|my work|असाइनमेंट")) return { type: "open_assignments" };
  if (hasTerm("refresh classes|refresh|रीफ्रेश")) return { type: "refresh_classes" };

  // Global app navigation.
  if (hasTerm("go home|student home|home|गृह|होम")) return { type: "go_home" };
  if (hasTerm("open library|self study|library|पुस्तकालय|स्व अध्ययन")) {
    return { type: "go_library" };
  }

  // Reader actions (existing order preserved).
  if (hasTerm("next page|turn page|अगला पृष्ठ")) return { type: "next_page" };
  if (hasTerm("previous page|prev page|last page|पिछला पृष्ठ")) return { type: "prev_page" };

  if (hasTerm("where am i|status|current page|मैं कहाँ|कहाँ हूँ")) return { type: "where_am_i" };
  if (hasTerm("switch to hindi|hindi|हिंदी|हिन्दी")) return { type: "lang_hi" };
  if (hasTerm("switch to english|english|अंग्रेज़ी|अंग्रेजी")) return { type: "lang_en" };

  if (hasTerm("diagram|figure|next diagram|आरेख|चित्र")) return { type: "next_diagram" };
  if (hasTerm("quiz|test me|क्विज़|क्विज|प्रश्नोत्तरी")) return { type: "quiz" };
  if (hasTerm("ask|question|ask a question|पूछो|प्रश्न")) return { type: "ask" };
  if (hasTerm("bookmark|save page|बुकमार्क")) return { type: "bookmark" };
  if (hasTerm("help|menu|commands|मदद|मेनू")) return { type: "help" };

  if (hasTerm("repeat|again|say again|दोहराओ|फिर से")) return { type: "repeat" };
  if (hasTerm("next|forward|skip|आगे|अगला")) return { type: "next" };
  if (hasTerm("previous|prev|back|पीछे|पिछला")) return { type: "prev" };

  if (hasTerm("stop|quiet|silence|रुको|बंद")) return { type: "stop" };
  if (hasTerm("play|pause|resume|read|start|पढ़ो|शुरू")) return { type: "play_pause" };

  return null;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export function isVoiceCommandsSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

import type { StudyLanguageCode } from "@/types/stemsense";

const SPEECH_RECOGNITION_LOCALES: Record<StudyLanguageCode, string> = {
  en: "en-IN",
  hi: "hi-IN",
  ta: "ta-IN",
  te: "te-IN",
  ml: "ml-IN",
  bn: "bn-IN",
  mr: "mr-IN",
  kn: "kn-IN",
};

export interface VoiceCommandListenerOptions {
  onTranscript?: (transcript: string) => void;
  onError?: (err: string) => void;
  onStatus?: (status: string) => void;
}

export interface VoiceCommandListener {
  start: () => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  isPaused: () => boolean;
  isListening: () => boolean;
  isSupported: () => boolean;
}

export function createVoiceCommandListener(
  lang: StudyLanguageCode,
  onCommand: (cmd: VoiceCommandAction, rawText: string) => void,
  onStatusOrOptions?: ((msg: string) => void) | VoiceCommandListenerOptions
): VoiceCommandListener {
  const isLegacyCallback = typeof onStatusOrOptions === "function";
  const onStatus = isLegacyCallback ? onStatusOrOptions : onStatusOrOptions?.onStatus;
  const onTranscript = isLegacyCallback ? undefined : onStatusOrOptions?.onTranscript;
  const onError = isLegacyCallback ? undefined : onStatusOrOptions?.onError;
  const emitLifecycleStatus = isLegacyCallback ? undefined : onStatusOrOptions?.onStatus;

  const w =
    typeof window !== "undefined"
      ? (window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionInstance;
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        })
      : null;
  const Ctor = w?.SpeechRecognition || w?.webkitSpeechRecognition;
  if (!Ctor) {
    return {
      start: () => {},
      stop: () => {},
      pause: () => {},
      resume: () => {},
      isPaused: () => false,
      isListening: () => false,
      isSupported: () => false,
    };
  }

  let active = false;
  let paused = false;
  let listening = false;
  let rec: SpeechRecognitionInstance | null = null;
  let lastIdx = 0;

  const detachAndStop = (instance: SpeechRecognitionInstance | null, useAbort: boolean) => {
    if (!instance) return;
    instance.onend = null;
    instance.onresult = null;
    instance.onerror = null;
    try {
      if (useAbort && typeof instance.abort === "function") {
        instance.abort();
      } else {
        instance.stop();
      }
    } catch {
      // Ignore browser state errors when already stopped
    }
  };

  const beginRecognition = (): boolean => {
    lastIdx = 0;
    try {
      const instance = new Ctor();
      rec = instance;
      instance.continuous = true;
      instance.interimResults = false;
      instance.lang = SPEECH_RECOGNITION_LOCALES[lang] ?? "en-IN";
      instance.onresult = (ev) => {
        if (!active || paused) return;
        for (let i = lastIdx; i < ev.results.length; i += 1) {
          if (!active || paused) break;
          const item = ev.results[i];
          if (!item?.isFinal) continue;
          const transcript = item[0]?.transcript || "";
          lastIdx = i + 1;
          if (transcript) {
            onTranscript?.(transcript);
          }
          const action = parseVoiceCommand(transcript);
          if (action) {
            onCommand(action, transcript);
          }
        }
      };
      instance.onerror = (ev) => {
        onError?.(ev.error);
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          active = false;
          paused = false;
          listening = false;
          detachAndStop(rec, true);
          rec = null;
          onStatus?.(
            lang === "hi"
              ? "वॉइस कमांड के लिए माइक्रोफ़ोन की अनुमति नहीं मिली।"
              : "Microphone permission denied for voice commands."
          );
        }
      };
      instance.onend = () => {
        lastIdx = 0;
        listening = false;
        if (active && !paused && rec === instance) {
          try {
            instance.start();
            listening = true;
          } catch {
            // Browser may throttle rapid restarts
            listening = false;
          }
        }
      };
      instance.start();
      listening = true;
      return true;
    } catch (err) {
      rec = null;
      listening = false;
      if (err instanceof Error) {
        onError?.(err.message);
      }
      return false;
    }
  };

  const start = () => {
    if (active) return;
    active = true;
    paused = false;
    const ok = beginRecognition();
    if (!ok) {
      active = false;
      return;
    }
    emitLifecycleStatus?.("listening");
  };

  const pause = () => {
    if (!active || paused) return;
    paused = true;
    const current = rec;
    rec = null;
    listening = false;
    lastIdx = 0;
    detachAndStop(current, true);
    emitLifecycleStatus?.("paused");
  };

  const resume = () => {
    if (!active || !paused) return;
    paused = false;
    if (beginRecognition()) {
      emitLifecycleStatus?.("listening");
    }
  };

  const stop = () => {
    const wasActive = active;
    active = false;
    paused = false;
    lastIdx = 0;
    const current = rec;
    rec = null;
    listening = false;
    detachAndStop(current, false);
    if (wasActive) {
      emitLifecycleStatus?.("stopped");
    }
  };

  return {
    start,
    stop,
    pause,
    resume,
    isPaused: () => paused,
    isListening: () => active && !paused && listening,
    isSupported: () => true,
  };
}
