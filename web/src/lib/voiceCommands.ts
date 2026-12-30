/**
 * Hands-free Voice Command parser (Web Speech API continuous recognition).
 * Lets blind learners control STEMSense without touching the keyboard or mouse.
 */

import type { VisionProfileId } from "@/lib/visionProfiles";

export type VoiceCommandAction =
  // Reader actions (existing)
  | { type: "play_pause" }
  | { type: "stop" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "repeat" }
  | { type: "next_diagram" }
  | { type: "next_equation" }
  | { type: "next_table" }
  | { type: "next_page" }
  | { type: "prev_page" }
  | { type: "jump_page"; page: number }
  | { type: "lang_hi" }
  | { type: "lang_en" }
  | { type: "set_lang"; lang: StudyLanguageCode }
  | { type: "ask" }
  | { type: "quiz" }
  | { type: "open_quiz_smart" }
  | { type: "where_am_i" }
  | { type: "bookmark" }
  | { type: "help" }
  // Expanded reader & study actions (#38)
  | { type: "sonify" }
  | { type: "sonify_speed" }
  | { type: "math_tree" }
  | { type: "dictionary" }
  | { type: "toggle_ruler" }
  | { type: "study_tools" }
  | { type: "open_parity" }
  | { type: "toggle_tutor_mode" }
  | { type: "faster_speed" }
  | { type: "slower_speed" }
  | { type: "cycle_rate" }
  | { type: "cycle_voice" }
  | { type: "toggle_magnifier" }
  | { type: "reading_view" }
  | { type: "original_view" }
  | { type: "toggle_earcons" }
  | { type: "toggle_number_shortcuts" }
  | { type: "invert_colors" }
  | { type: "toggle_table_view" }
  | { type: "start_tour" }
  | { type: "export_brf" }
  | { type: "export_svg" }
  | { type: "export_mp3" }
  | { type: "export_pack" }
  // Global app navigation
  | { type: "go_home" }
  | { type: "go_library" }
  | { type: "open_palette" }
  | { type: "open_auth" }
  | { type: "dismiss_notice" }
  | { type: "voice_off" }
  // Student Home & LMS
  | { type: "focus_join_code" }
  | { type: "join_live_class" }
  | { type: "open_study_guides" }
  | { type: "open_doubts" }
  | { type: "ask_teacher" }
  | { type: "open_assignments" }
  | { type: "refresh_classes" }
  | { type: "toggle_auto_join" }
  | { type: "sync_doubts" }
  | { type: "toggle_auto_speak" }
  | { type: "upload_file" }
  | { type: "voice_search" }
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
  | { type: "enable_audio" }
  | { type: "leave_class" }
  // In-quiz commands
  | { type: "quiz_option"; option: number }
  | { type: "quiz_repeat" }
  | { type: "quiz_next" }
  // Accessibility & appearance (#60 explicit setters)
  | { type: "toggle_sr_mode" }
  | { type: "set_profile"; profile: VisionProfileId }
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
  if (hasTerm("enable audio|unlock audio|unblock audio|ऑडियो चालू|ऑडियो शुरू")) {
    return { type: "enable_audio" };
  }
  if (hasTerm("sign in|log in|account|साइन इन|खाता")) return { type: "open_auth" };
  if (hasTerm("dismiss notice|close notice|clear notice|सूचना हटाएं|सूचना हटाओ")) {
    return { type: "dismiss_notice" };
  }

  // Explicit theme setters (#60) before generic cycle_profile
  if (hasTerm("dark mode|anti glare|डार्क मोड|एंटी ग्लेयर")) {
    return { type: "set_profile", profile: "antiglare" };
  }
  if (hasTerm("high contrast|उच्च कॉन्ट्रास्ट|हाई कॉन्ट्रास्ट")) {
    return { type: "set_profile", profile: "antiglare" };
  }
  if (hasTerm("dyslexia theme|dyslexia mode|dyslexia|डिसलेक्सिया")) {
    return { type: "set_profile", profile: "dyslexia" };
  }
  if (hasTerm("standard theme|default theme|normal theme|मानक थीम|सामान्य थीम")) {
    return { type: "set_profile", profile: "standard" };
  }
  if (hasTerm("change theme|next theme|cycle theme|cycle profile|थीम बदलो")) {
    return { type: "cycle_profile" };
  }

  // In-quiz voice commands (specific multi-word phrases)
  const optMatch = t.match(/(?:^|[\s,।.])(?:option|choice|answer|विकल्प|उत्तर)\s+([1-4])(?=[\s,।.]|$)/);
  if (optMatch) {
    return { type: "quiz_option", option: Number(optMatch[1]) };
  }
  if (hasTerm("repeat question|read question|read quiz|read options|read choices|प्रश्न दोहराओ|प्रश्न फिर से|प्रश्न पढ़ो|विकल्प पढ़ो")) {
    return { type: "quiz_repeat" };
  }
  if (hasTerm("next question|अगला प्रश्न")) return { type: "quiz_next" };
  if (hasTerm("open quiz|start quiz|take quiz|क्विज़ खोलो|क्विज खोलो|क्विज़ शुरू|क्विज शुरू")) {
    return { type: "open_quiz_smart" };
  }
  if (hasTerm("what s on screen|whats on screen|what is on screen|read screen|स्क्रीन पर क्या है|स्क्रीन पढ़ो")) {
    return { type: "where_am_i" };
  }

  // Exports (specific multi-word phrases before shorter verbs)
  if (hasTerm("export braille|export brf|download braille|ब्रेल निर्यात|ब्रेल डाउनलोड")) {
    return { type: "export_brf" };
  }
  if (hasTerm("export tactile|export svg|download svg|स्पर्श आरेख निर्यात")) {
    return { type: "export_svg" };
  }
  if (hasTerm("export audio|export mp3|download audio|download mp3|ऑडियो निर्यात")) {
    return { type: "export_mp3" };
  }
  if (hasTerm("export study pack|export pack|download pack|अध्ययन पैक निर्यात")) {
    return { type: "export_pack" };
  }

  // Accessibility & reading tool toggles (longest-phrase-first)
  if (hasTerm("toggle number shortcuts|number shortcuts|संख्या शॉर्टकट")) {
    return { type: "toggle_number_shortcuts" };
  }
  if (hasTerm("toggle earcons|sound cues|earcons|ध्वनि संकेत")) return { type: "toggle_earcons" };
  if (hasTerm("invert colors|invert colour|रंग उलटो")) return { type: "invert_colors" };
  if (hasTerm("toggle reading ruler|reading ruler|ruler|रीडिंग रूलर")) return { type: "toggle_ruler" };
  if (hasTerm("toggle magnifier|magnifier|zoom lens|मैग्नीफायर")) return { type: "toggle_magnifier" };
  if (hasTerm("toggle table view|table view|तालिका दृश्य")) return { type: "toggle_table_view" };
  if (hasTerm("reading view|accessible view|पठन दृश्य")) return { type: "reading_view" };
  if (hasTerm("original view|page view|pdf view|मूल दृश्य")) return { type: "original_view" };
  if (hasTerm("toggle tutor mode|tutor mode|शिक्षक मोड|ट्यूटर मोड")) {
    return { type: "toggle_tutor_mode" };
  }
  if (hasTerm("faster speed|read faster|speed up|तेज पढ़ो|तेज़ पढ़ो|गति बढ़ाओ")) {
    return { type: "faster_speed" };
  }
  if (hasTerm("slower speed|read slower|slow down|धीरे पढ़ो|गति घटाओ")) {
    return { type: "slower_speed" };
  }
  if (hasTerm("change speed|cycle speed|playback speed|गति बदलो")) return { type: "cycle_rate" };
  if (hasTerm("change voice|next voice|cycle voice|आवाज बदलो|आवाज़ बदलो")) {
    return { type: "cycle_voice" };
  }
  if (hasTerm("sonify speed|sonification speed|सोनो गति")) return { type: "sonify_speed" };
  if (hasTerm("sonify diagram|sonify graph|sonify|ध्वनि ग्राफ|सोनिफाई")) return { type: "sonify" };
  if (hasTerm("math tree|equation tree|explore equation|समीकरण ट्री|गणित ट्री")) {
    return { type: "math_tree" };
  }
  if (hasTerm("dictionary|define word|meaning|शब्दकोश|अर्थ")) return { type: "dictionary" };
  if (hasTerm("study tools|अध्ययन उपकरण")) return { type: "study_tools" };
  if (hasTerm("parity suite|parity tools|advanced tools|parity|उन्नत उपकरण")) {
    return { type: "open_parity" };
  }
  if (hasTerm("start tour|guided tour|diagram tour|आरेख टूर|टूर शुरू")) return { type: "start_tour" };
  if (hasTerm("next equation|equation|अगला समीकरण|समीकरण")) return { type: "next_equation" };
  if (hasTerm("next table|अगली तालिका|तालिका")) return { type: "next_table" };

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
  if (hasTerm("leave class|exit class|कक्षा छोड़ें|कक्षा छोडें|क्लास छोड़ो")) return { type: "leave_class" };
  if (hasTerm("mute teacher|unmute teacher|शिक्षक म्यूट|टीचर म्यूट")) {
    return { type: "toggle_teacher_mute" };
  }
  if (hasTerm("toggle mic|unmute mic|mute mic|माइक")) return { type: "toggle_mic" };
  if (hasTerm("raise hand|lower hand|हाथ उठाओ|हाथ नीचे")) return { type: "raise_hand" };
  if (hasTerm("follow teacher|explore independently|शिक्षक का अनुसरण|फॉलो")) {
    return { type: "toggle_follow" };
  }
  if (hasTerm("auto record|record notes|auto notes|ऑटो रिकॉर्ड|ऑटो नोट्स")) {
    return { type: "toggle_auto_notes" };
  }
  if (hasTerm("save note|नोट सहेजो|नोट सेव करो")) return { type: "save_note_now" };

  // Student Home & LMS (specific phrases before "ask", "question", "home", etc.).
  if (hasTerm("toggle auto join|auto join|ऑटो जॉइन")) return { type: "toggle_auto_join" };
  if (hasTerm("sync doubts|सिंक प्रश्न|संदेह सिंक")) return { type: "sync_doubts" };
  if (hasTerm("toggle auto speak|auto speak|स्वतः पढ़ें")) return { type: "toggle_auto_speak" };
  if (hasTerm("upload file|open file|import file|फ़ाइल अपलोड|फाइल अपलोड")) {
    return { type: "upload_file" };
  }
  if (hasTerm("voice search|search by voice|बोलकर खोजो|आवाज़ से खोजो")) {
    return { type: "voice_search" };
  }
  if (hasTerm("ask teacher|new doubt|शिक्षक से पूछें")) return { type: "ask_teacher" };
  if (hasTerm("join live class|join live|लाइव कक्षा जुड़ें|लाइव कक्षा जुडें|लाइव क्लास")) {
    return { type: "join_live_class" };
  }
  if (hasTerm("enter code|class code|कोड")) return { type: "focus_join_code" };
  if (hasTerm("study guides|saved notes|my notes|अध्ययन गाइड|नोट्स")) {
    return { type: "open_study_guides" };
  }
  if (hasTerm("my doubts|doubts|मेरे प्रश्न|डाउट|डाउट्स")) return { type: "open_doubts" };
  if (
    hasTerm(
      "open assignment|start assignment|assignments|my work|what s due|whats due|what is due|pending work|असाइनमेंट|क्या बाकी है"
    ) ||
    /^(?:homework|my homework|show homework|open homework|check homework)$/.test(t)
  ) {
    return { type: "open_assignments" };
  }
  if (hasTerm("refresh classes|refresh|रीफ्रेश")) return { type: "refresh_classes" };

  // Global app navigation.
  if (hasTerm("go home|student home|home|गृह|होम")) return { type: "go_home" };
  if (hasTerm("open library|self study|library|पुस्तकालय|लाइब्रेरी|स्व अध्ययन")) {
    return { type: "go_library" };
  }

  // Reader actions (existing order preserved).
  if (hasTerm("next page|turn page|अगला पृष्ठ")) return { type: "next_page" };
  if (hasTerm("previous page|prev page|last page|पिछला पृष्ठ")) return { type: "prev_page" };

  if (hasTerm("where am i|status|current page|मैं कहाँ|कहाँ हूँ")) return { type: "where_am_i" };
  if (hasTerm("switch to tamil|tamil|தமிழ்|तमिल")) return { type: "set_lang", lang: "ta" };
  if (hasTerm("switch to telugu|telugu|తెలుగు|तेलुगु")) return { type: "set_lang", lang: "te" };
  if (hasTerm("switch to malayalam|malayalam|മലയാളം|मलयालम")) return { type: "set_lang", lang: "ml" };
  if (hasTerm("switch to bengali|bengali|bangla|বাংলা|बंगाली")) return { type: "set_lang", lang: "bn" };
  if (hasTerm("switch to marathi|marathi|मराठी")) return { type: "set_lang", lang: "mr" };
  if (hasTerm("switch to kannada|kannada|ಕನ್ನಡ|कन्नड़")) return { type: "set_lang", lang: "kn" };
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
