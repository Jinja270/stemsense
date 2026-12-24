/**
 * Hands-free Voice Command parser (Web Speech API continuous recognition).
 * Lets blind learners control STEMSense without touching the keyboard or mouse.
 */

export type VoiceCommandAction =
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
  | { type: "help" };

export function parseVoiceCommand(rawTranscript: string): VoiceCommandAction | null {
  const t = rawTranscript.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;

  const hasTerm = (pattern: string) => new RegExp(`(?:^|[\\s,।.])(?:${pattern})(?=[\\s,।.]|$)`).test(t);

  // Explicit page jump: "page 5", "go to page 12", "पृष्ठ 5"
  const pageMatch = t.match(/(?:^|[\s,।.])(?:page|पृष्ठ)\s+(\d{1,3})(?=[\s,।.]|$)/);
  if (pageMatch) {
    return { type: "jump_page", page: Number(pageMatch[1]) };
  }

  if (hasTerm("next page|turn page|अगला पृष्ठ")) return { type: "next_page" };
  if (hasTerm("previous page|prev page|last page|पिछला पृष्ठ")) return { type: "prev_page" };

  if (hasTerm("where am i|status|current page|मैं कहाँ|कहाँ हूँ")) return { type: "where_am_i" };
  if (hasTerm("switch to hindi|hindi|हिंदी|हिन्दी")) return { type: "lang_hi" };
  if (hasTerm("switch to english|english|अंग्रेज़ी|अंग्रेजी")) return { type: "lang_en" };

  if (hasTerm("diagram|figure|next diagram|आरेख|चित्र")) return { type: "next_diagram" };
  if (hasTerm("quiz|test me|क्विज़|प्रश्नोत्तरी")) return { type: "quiz" };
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

export function createVoiceCommandListener(
  lang: StudyLanguageCode,
  onCommand: (cmd: VoiceCommandAction, rawText: string) => void,
  onStatus?: (msg: string) => void
): { start: () => void; stop: () => void } {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    return { start: () => {}, stop: () => {} };
  }

  let active = false;
  let rec: SpeechRecognitionInstance | null = null;
  let lastIdx = 0;

  const start = () => {
    if (active) return;
    active = true;
    lastIdx = 0;
    try {
      rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = SPEECH_RECOGNITION_LOCALES[lang] ?? "en-IN";
      rec.onresult = (ev) => {
        for (let i = lastIdx; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          if (!item?.isFinal) continue;
          const transcript = item[0]?.transcript || "";
          const action = parseVoiceCommand(transcript);
          if (action) {
            onCommand(action, transcript);
          }
          lastIdx = i + 1;
        }
      };
      rec.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          active = false;
          onStatus?.(
            lang === "hi"
              ? "वॉइस कमांड के लिए माइक्रोफ़ोन की अनुमति नहीं मिली।"
              : "Microphone permission denied for voice commands."
          );
        }
      };
      rec.onend = () => {
        lastIdx = 0;
        if (active && rec) {
          try {
            rec.start();
          } catch {
            // Browser may throttle rapid restarts
          }
        }
      };
      rec.start();
    } catch {
      active = false;
    }
  };

  const stop = () => {
    active = false;
    if (rec) {
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
      rec = null;
    }
  };

  return { start, stop };
}
