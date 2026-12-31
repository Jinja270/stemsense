"use client";

import {
  CheckCircle2,
  History,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Volume2,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useBackgroundInert } from "@/components/SrAnnouncer";
import { playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import type { LanguageCode, StudyLanguageCode } from "@/types/stemsense";

export interface QuizQuestionItem {
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

export interface AskHistoryItem {
  id: number;
  question: string;
  answer: string;
  followUp?: string;
}

interface AskPageDialogProps {
  open: boolean;
  lang: LanguageCode;
  studyLang?: StudyLanguageCode;
  screenReaderMode?: boolean;
  pageContext: string;
  pageKey?: string;
  activeBlockText: string;
  onClose: () => void;
  onSpeakText: (text: string) => void;
  onAnswerReceived?: (question: string, answer: string) => void;
  canEscalateToTeacher?: boolean;
  escalateLabel?: string;
  onEscalateDoubt?: (payload: { question: string; aiAnswer: string }) => Promise<void> | void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    return el.getClientRects().length > 0;
  });
}

function trapTabKey(e: React.KeyboardEvent, container: HTMLElement | null): void {
  if (e.key !== "Tab" || !container) return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    e.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else {
    if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }
}

function getQuizOptionIndex(code: string, key: string): number {
  switch (code) {
    case "Digit1":
    case "Numpad1":
      return 0;
    case "Digit2":
    case "Numpad2":
      return 1;
    case "Digit3":
    case "Numpad3":
      return 2;
    case "Digit4":
    case "Numpad4":
      return 3;
    default:
      break;
  }
  if (key === "1") return 0;
  if (key === "2") return 1;
  if (key === "3") return 2;
  if (key === "4") return 3;
  return -1;
}

function toFriendlyDialogError(
  status: number | null,
  lang: LanguageCode,
  kind: "ask" | "stt" | "quiz"
): string {
  if (status === 429) {
    return lang === "hi"
      ? "अभी बहुत अधिक अनुरोध हैं। कृपया कुछ क्षण बाद पुनः प्रयास करें।"
      : "Too many requests right now. Please wait a moment and try again.";
  }
  if (status !== null && status >= 500) {
    return lang === "hi"
      ? "सेवा अभी व्यस्त है। कृपया थोड़ी देर में फिर प्रयास करें।"
      : "The tutor service is temporarily unavailable. Please try again shortly.";
  }
  if (kind === "stt") {
    return lang === "hi"
      ? "आपकी आवाज़ को टेक्स्ट में नहीं बदला जा सका। कृपया फिर बोलें या टाइप करें।"
      : "Voice transcription failed. Please try speaking again or type your question.";
  }
  if (kind === "quiz") {
    return lang === "hi"
      ? "इस पृष्ठ से प्रश्नोत्तरी नहीं बन सकी। कृपया पुनः प्रयास करें।"
      : "Could not generate quiz questions right now. Please try again.";
  }
  return lang === "hi"
    ? "अभी शिक्षक से संपर्क नहीं हो सका। कृपया फिर प्रयास करें।"
    : "Could not reach the tutor right now. Please try again.";
}

function pickSupportedAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: "", ext: "webm" };
  }
  const candidates = [
    { mimeType: "audio/webm;codecs=opus", ext: "webm" },
    { mimeType: "audio/webm", ext: "webm" },
    { mimeType: "audio/ogg;codecs=opus", ext: "ogg" },
    { mimeType: "audio/mp4", ext: "mp4" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: "", ext: "webm" };
}

export function AskPageDialog({
  open,
  lang,
  studyLang,
  screenReaderMode = false,
  pageContext,
  pageKey,
  activeBlockText,
  onClose,
  onSpeakText,
  onAnswerReceived,
  canEscalateToTeacher = false,
  escalateLabel,
  onEscalateDoubt,
}: AskPageDialogProps) {
  const titleId = useId();
  const [question, setQuestion] = useState("");
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [escalated, setEscalated] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [history, setHistory] = useState<AskHistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const historyListRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  useBackgroundInert(open);

  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    return () => {
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && typeof prev.focus === "function" && prev !== document.body) {
        window.setTimeout(() => {
          if (document.body.contains(prev)) prev.focus();
        }, 0);
      }
    };
  }, [open]);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const skipUploadRef = useRef(false);
  const askAbortRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const openRef = useRef(open);
  const historySeqRef = useRef(0);

  const langRef = useRef(lang);
  const studyLangRef = useRef<StudyLanguageCode>(studyLang ?? lang);
  studyLangRef.current = studyLang ?? lang;
  const screenReaderModeRef = useRef(screenReaderMode);
  screenReaderModeRef.current = screenReaderMode;
  const canEscalateRef = useRef(canEscalateToTeacher);
  canEscalateRef.current = canEscalateToTeacher;
  const pageContextRef = useRef(pageContext);
  const activeBlockTextRef = useRef(activeBlockText);
  const onSpeakTextRef = useRef(onSpeakText);
  const onAnswerReceivedRef = useRef(onAnswerReceived);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    langRef.current = lang;
    pageContextRef.current = pageContext;
    activeBlockTextRef.current = activeBlockText;
    onSpeakTextRef.current = onSpeakText;
    onAnswerReceivedRef.current = onAnswerReceived;
  }, [lang, pageContext, activeBlockText, onSpeakText, onAnswerReceived]);

  const effectiveHistoryKey = pageKey !== undefined ? pageKey : pageContext;
  const prevHistoryKeyRef = useRef(effectiveHistoryKey);

  const triggerEscalateDoubt = useCallback(() => {
    if (
      !canEscalateToTeacher ||
      !onEscalateDoubt ||
      !lastQuestion ||
      !answer ||
      escalating ||
      escalated
    ) {
      return;
    }
    setEscalating(true);
    const sentMsg =
      langRef.current === "hi"
        ? "प्रश्न शिक्षक को भेजा गया।"
        : "Doubt sent to teacher.";
    void Promise.resolve(
      onEscalateDoubt({ question: lastQuestion, aiAnswer: answer })
    )
      .then(() => {
        setEscalated(true);
        onSpeakTextRef.current(sentMsg);
      })
      .finally(() => setEscalating(false));
  }, [canEscalateToTeacher, onEscalateDoubt, lastQuestion, answer, escalating, escalated]);

  const stopActiveMedia = useCallback((skipUpload: boolean) => {
    if (skipUpload) {
      skipUploadRef.current = true;
    }
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (rec && rec.state !== "inactive") {
      if (skipUpload) {
        rec.onstop = null;
        rec.ondataavailable = null;
        rec.onerror = null;
      }
      try {
        rec.stop();
      } catch {
        // Recorder may already be stopping
      }
    }
    if (skipUpload && streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (skipUpload) {
      chunksRef.current = [];
    }
  }, []);

  const abortInFlight = useCallback(() => {
    askAbortRef.current?.abort();
    askAbortRef.current = null;
    sttAbortRef.current?.abort();
    sttAbortRef.current = null;
  }, []);

  useEffect(() => {
    if (prevHistoryKeyRef.current !== effectiveHistoryKey) {
      prevHistoryKeyRef.current = effectiveHistoryKey;
      abortInFlight();
      setHistory([]);
      setLastQuestion(null);
      setAnswer(null);
      setFollowUp(null);
      setEscalated(false);
      setEscalating(false);
      setShowHistory(false);
      setError(null);
      setIsLoading(false);
      setIsTranscribing(false);
    }
  }, [effectiveHistoryKey, abortInFlight]);

  const autoMicStartedRef = useRef(false);

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      autoMicStartedRef.current = false;
      return;
    }
    skipUploadRef.current = false;
    setError(null);
    playEarcon("askOpen");
    inputRef.current?.focus();
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);
    return () => {
      openRef.current = false;
      window.clearTimeout(t);
      window.removeEventListener("keydown", onWinEscape, true);
      abortInFlight();
      stopActiveMedia(true);
      setIsRecording(false);
      setIsTranscribing(false);
      setIsLoading(false);
      setEscalated(false);
      setEscalating(false);
    };
  }, [open, abortInFlight, stopActiveMedia]);

  const submitQuestion = useCallback(
    async (rawQ: string) => {
      const clean = rawQ.trim();
      if (!clean) return;
      askAbortRef.current?.abort();
      const controller = new AbortController();
      askAbortRef.current = controller;

      const curLang = langRef.current;
      const curPageContext = pageContextRef.current;
      const curActiveBlockText = activeBlockTextRef.current;

      setQuestion("");
      stopActiveMedia(true);
      setIsRecording(false);
      setLastQuestion(clean);
      setShowHistory(false);
      setIsLoading(true);
      setError(null);
      setAnswer(null);
      setFollowUp(null);
      setEscalated(false);
      setEscalating(false);
      try {
        const res = await fetch("/api/v1/tutor/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            question: clean,
            page_context: curPageContext,
            active_block_text: curActiveBlockText,
            lang: studyLangRef.current ?? curLang,
          }),
        });
        if (!res.ok) {
          throw new Error(toFriendlyDialogError(res.status, curLang, "ask"));
        }
        const data = (await res.json()) as { answer: string; follow_up_hint?: string };
        if (controller.signal.aborted || !openRef.current) return;
        const cleanAnswer = (data.answer || "").trim();
        const cleanFollowUp = (data.follow_up_hint || "").trim() || undefined;
        setAnswer(cleanAnswer);
        setFollowUp(cleanFollowUp || null);
        historySeqRef.current += 1;
        setHistory((prev) => [
          { id: historySeqRef.current, question: clean, answer: cleanAnswer, followUp: cleanFollowUp },
          ...prev,
        ]);
        // Speak answer with concise follow-up cue when not in SR-first mode.
        onAnswerReceivedRef.current?.(clean, cleanAnswer);
        const cue = screenReaderModeRef.current
          ? ""
          : curLang === "hi"
            ? canEscalateRef.current
              ? " (Space अगला प्रश्न · 3 फिर सुनें · 4 शिक्षक)"
              : " (Space अगला प्रश्न · 3 फिर सुनें)"
            : canEscalateRef.current
              ? " (Space follow-up · 3 replay · 4 teacher)"
              : " (Space follow-up · 3 replay)";
        onSpeakTextRef.current(`${cleanAnswer}${cue}`);
        // Move focus to dialog container so pressing Space immediately starts a follow-up question
        window.setTimeout(() => {
          if (openRef.current) dialogRef.current?.focus({ preventScroll: true });
        }, 40);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        if (openRef.current) {
          const msg =
            err instanceof Error && err.message && !err.message.startsWith("HTTP ")
              ? err.message
              : toFriendlyDialogError(null, curLang, "ask");
          setError(msg);
          onSpeakTextRef.current(msg);
          window.setTimeout(() => {
            if (openRef.current) dialogRef.current?.focus({ preventScroll: true });
          }, 40);
        }
      } finally {
        if (askAbortRef.current === controller) {
          askAbortRef.current = null;
        }
        if (openRef.current && !controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  const toggleRecording = useCallback(async () => {
    const curLang = langRef.current;
    if (isRecording) {
      skipUploadRef.current = false;
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        rec.stop();
      }
      setIsRecording(false);
      playEarcon("askClose");
      return;
    }

    setError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const msg =
        curLang === "hi"
          ? "इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है।"
          : "Microphone recording is unavailable in this browser. Type your question instead.";
      setError(msg);
      if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!openRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      skipUploadRef.current = false;

      // Track live peak RMS so silent/virtual/muted mics never trigger Whisper "Thank you." hallucinations
      let peakRms = 0;
      let rmsSampled = false;
      let audioCtx: AudioContext | null = null;
      let rmsTimer: number | null = null;
      try {
        const AudioCtxCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtxCtor) {
          audioCtx = new AudioCtxCtor();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const buf = new Float32Array(analyser.fftSize);
          rmsTimer = window.setInterval(() => {
            analyser.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / buf.length);
            rmsSampled = true;
            if (rms > peakRms) peakRms = rms;
          }, 60);
        }
      } catch {
        // Proceed without client RMS gating if AudioContext is unavailable
      }
      const stopRmsMonitor = () => {
        if (rmsTimer !== null) {
          window.clearInterval(rmsTimer);
          rmsTimer = null;
        }
        if (audioCtx) {
          void audioCtx.close().catch(() => {});
          audioCtx = null;
        }
      };

      const { mimeType, ext } = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onerror = () => {
        stopRmsMonitor();
        stream.getTracks().forEach((t) => t.stop());
        if (streamRef.current === stream) streamRef.current = null;
        if (!openRef.current || skipUploadRef.current) return;
        setIsRecording(false);
        setIsTranscribing(false);
        const msg =
          langRef.current === "hi"
            ? "माइक्रोफ़ोन रिकॉर्डिंग में त्रुटि हुई।"
            : "Microphone recording failed. Try again or type your question.";
        setError(msg);
        if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
      };
      recorder.onstop = () => {
        stopRmsMonitor();
        stream.getTracks().forEach((t) => t.stop());
        if (streamRef.current === stream) streamRef.current = null;
        const resolvedType = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: resolvedType });
        chunksRef.current = [];

        if (skipUploadRef.current || !openRef.current) {
          return;
        }
        setIsRecording(false);

        const activeLang = langRef.current;
        if (blob.size < 200) {
          const msg =
            activeLang === "hi"
              ? "रिकॉर्डिंग बहुत छोटी थी। कृपया थोड़ा अधिक देर बोलें।"
              : "Recording was too short. Press Speak, ask your question, then press Stop.";
          setError(msg);
          if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
          return;
        }
        if (rmsSampled && peakRms < 0.008) {
          const msg =
            activeLang === "hi"
              ? "माइक्रोफ़ोन से कोई आवाज़ नहीं मिली। जाँचें कि आपका सही माइक चुना है और म्यूट नहीं है।"
              : "No voice detected from your microphone. Check that your real mic is selected and not muted.";
          setError(msg);
          if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
          return;
        }
        sttAbortRef.current?.abort();
        const sttController = new AbortController();
        sttAbortRef.current = sttController;

        setIsTranscribing(true);
        const fd = new FormData();
        fd.append("file", blob, `question.${ext}`);
        fd.append("lang", activeLang);
        void fetch("/api/v1/stt/transcribe", {
          method: "POST",
          body: fd,
          signal: sttController.signal,
        })
          .then(async (r) => {
            if (!r.ok) {
              throw new Error(toFriendlyDialogError(r.status, activeLang, "stt"));
            }
            return (await r.json()) as { text?: string };
          })
          .then((d) => {
            if (sttController.signal.aborted || !openRef.current) return;
            const spoken = (d.text || "").trim();
            const isSilenceHallucination =
              rmsSampled &&
              peakRms < 0.025 &&
              /^(thank you\.?|thanks for watching\.?|thank you for watching\.?|bye\.?|you\.?|subtitles by.*)$/i.test(
                spoken
              );
            if (spoken && !isSilenceHallucination) {
              setQuestion(spoken);
              void submitQuestion(spoken);
            } else {
              const msg =
                langRef.current === "hi"
                  ? "आवाज़ सुनाई नहीं दी। माइक के पास बोलें या सही माइक चुनें।"
                  : "Could not hear speech clearly. Check your selected microphone or speak closer.";
              setError(msg);
              if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
            }
          })
          .catch((e: unknown) => {
            if (sttController.signal.aborted || (e instanceof Error && e.name === "AbortError")) {
              return;
            }
            if (openRef.current) {
              const msg =
                e instanceof Error && e.message && !e.message.startsWith("HTTP ")
                  ? e.message
                  : toFriendlyDialogError(null, langRef.current, "stt");
              setError(msg);
              onSpeakTextRef.current(msg);
            }
          })
          .finally(() => {
            if (sttAbortRef.current === sttController) {
              sttAbortRef.current = null;
            }
            if (openRef.current && !sttController.signal.aborted) {
              setIsTranscribing(false);
            }
          });
      };
      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      playEarcon("askOpen");
      if (!screenReaderModeRef.current) {
        onSpeakTextRef.current(
          langRef.current === "hi"
            ? "सुन रहे हैं। अपना प्रश्न बोलें।"
            : "Listening. Speak your question."
        );
      }
    } catch {
      setIsRecording(false);
      const msg =
        langRef.current === "hi"
          ? "माइक्रोफ़ोन अनुमति नहीं मिली।"
          : "Microphone permission denied. Type your question instead.";
      setError(msg);
      if (!screenReaderModeRef.current) onSpeakTextRef.current(msg);
    }
  }, [isRecording, submitQuestion]);

  // Auto-activate microphone when Ask dialog opens so blind learners can speak immediately
  useEffect(() => {
    if (!open || autoMicStartedRef.current || isRecording || isTranscribing || isLoading) return;
    autoMicStartedRef.current = true;
    const timer = window.setTimeout(() => {
      if (openRef.current) {
        void toggleRecording();
      }
    }, 240);
    return () => window.clearTimeout(timer);
  }, [open, isRecording, isTranscribing, isLoading, toggleRecording]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-center justify-center px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          // Lock ALL key input to the foreground Ask dialog — never leak to background shortcuts.
          e.stopPropagation();
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          const isTypingInBox = e.target === inputRef.current && question.trim().length > 0;
          const isSpace = e.key === " " || e.code === "Space";
          // Single-key blind-friendly Space toggle: stop & ask while recording, or start follow-up recording when idle!
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            if (isRecording && !question.trim() && (isSpace || e.key === "Enter")) {
              e.preventDefault();
              void toggleRecording();
              return;
            }
            if (
              !isRecording &&
              !isLoading &&
              !isTranscribing &&
              isSpace &&
              !isTypingInBox &&
              !(e.target instanceof HTMLButtonElement && e.target.textContent?.trim() !== "Speak" && !/speak|बोलें/i.test(e.target.textContent || ""))
            ) {
              e.preventDefault();
              void toggleRecording();
              return;
            }
          }
          if (e.ctrlKey && (e.key === "m" || e.key === "M")) {
            e.preventDefault();
            void toggleRecording();
            return;
          }
          const isInInput = e.target === inputRef.current;
          // Alt+1..4 work even inside the text input (#59)
          if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            if (e.code === "Digit1" || e.code === "Numpad1") {
              e.preventDefault();
              setShowHistory((v) => !v);
              return;
            }
            if (e.code === "Digit2" || e.code === "Numpad2") {
              e.preventDefault();
              if (!isLoading && !isTranscribing) void toggleRecording();
              return;
            }
            if ((e.code === "Digit3" || e.code === "Numpad3") && answer) {
              e.preventDefault();
              onSpeakText(answer);
              return;
            }
            if ((e.code === "Digit4" || e.code === "Numpad4") && answer) {
              e.preventDefault();
              if (canEscalateToTeacher && onEscalateDoubt && lastQuestion && !escalating && !escalated) {
                triggerEscalateDoubt();
              } else if (!canEscalateToTeacher) {
                const msg =
                  lang === "hi"
                    ? "शिक्षक को प्रश्न भेजने के लिए कक्षा से जुड़ें।"
                    : "Join a class to send doubts to a teacher.";
                setError(msg);
                onSpeakTextRef.current(msg);
              }
              return;
            }
          }
          // ArrowUp/ArrowDown navigation across History cards when History is open
          if (
            showHistory &&
            !isInInput &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            (e.key === "ArrowDown" || e.key === "ArrowUp")
          ) {
            const btns = Array.from(
              historyListRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? []
            );
            if (btns.length > 0) {
              const idx = btns.findIndex((b) => b === document.activeElement);
              const next =
                e.key === "ArrowDown"
                  ? idx < 0 ? 0 : (idx + 1) % btns.length
                  : idx <= 0 ? btns.length - 1 : idx - 1;
              e.preventDefault();
              btns[next]?.focus();
              return;
            }
          }
          if (!e.ctrlKey && !e.metaKey && !e.altKey && !isInInput) {
            if (e.code === "Digit1" || e.code === "Numpad1") {
              e.preventDefault();
              setShowHistory((v) => !v);
            } else if (e.code === "Digit2" || e.code === "Numpad2") {
              e.preventDefault();
              if (!isLoading && !isTranscribing) void toggleRecording();
            } else if ((e.code === "Digit3" || e.code === "Numpad3") && answer) {
              e.preventDefault();
              onSpeakText(answer);
            } else if ((e.code === "Digit4" || e.code === "Numpad4") && answer) {
              e.preventDefault();
              if (canEscalateToTeacher && onEscalateDoubt && lastQuestion && !escalating && !escalated) {
                triggerEscalateDoubt();
              } else if (!canEscalateToTeacher) {
                const msg =
                  lang === "hi"
                    ? "शिक्षक को प्रश्न भेजने के लिए कक्षा से जुड़ें।"
                    : "Join a class to send doubts to a teacher.";
                setError(msg);
                onSpeakTextRef.current(msg);
              }
            }
          }
        }}
        className="w-full max-w-[640px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
      >
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-bold">
            {lang === "hi" ? "इस पृष्ठ से प्रश्न पूछें (4)" : "Ask This Page (4)"}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              aria-keyshortcuts="1"
              className={`min-h-8 h-8 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold whitespace-nowrap transition-colors ${
                showHistory
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {lang === "hi"
                  ? `इतिहास (${history.length}) · कुंजी 1`
                  : `History (${history.length}) · Key 1`}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === "hi" ? "बंद करें" : "Close ask dialog"}
              className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim()) {
              const msg =
                lang === "hi"
                  ? "प्रश्न टाइप करें या बोलने के लिए Space दबाएँ।"
                  : "Type a question or press Space to speak.";
              setError(msg);
              if (!screenReaderMode) onSpeakText(msg);
              return;
            }
            void submitQuestion(question);
          }}
          className="p-4 flex flex-col gap-3"
        >
          <p className="text-xs text-[var(--ink-secondary)]">
            {lang === "hi"
              ? "अपना प्रश्न बोलें (रोकने और पूछने के लिए Space या Enter दबाएँ) या नीचे टाइप करें।"
              : "Ask by voice (press Space or Enter to stop & ask) or type your question below. The answer is read aloud immediately."}
          </p>

          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                lang === "hi"
                  ? "उदाहरण: पानी में प्रकाश की चाल धीमी क्यों होती है?"
                  : "e.g. Why does light slow down in water?"
              }
              aria-label={lang === "hi" ? "आपका प्रश्न" : "Your question"}
              className="flex-1 h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] text-sm text-[var(--ink-primary)] focus-visible:outline-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => void toggleRecording()}
              disabled={isLoading || isTranscribing}
              aria-pressed={isRecording}
              className={`h-10 px-3 inline-flex items-center gap-1.5 border-[1.5px] mono-data text-xs font-bold whitespace-nowrap transition-colors ${
                isRecording
                  ? "bg-[var(--danger-bg)] text-[var(--danger-ink)] border-[var(--danger-border)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              }`}
            >
              {isRecording ? (
                <>
                  <MicOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{lang === "hi" ? "रोकें" : "Stop"}</span>
                </>
              ) : isTranscribing ? (
                <>
                  <Loader2 className="w-4 h-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                  <span>{lang === "hi" ? "लिख रहे हैं…" : "Transcribing…"}</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{lang === "hi" ? "बोलें" : "Speak"}</span>
                </>
              )}
            </button>
            <button
              type="submit"
              disabled={isLoading || isTranscribing || !question.trim()}
              className="h-10 px-3 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold disabled:opacity-40 whitespace-nowrap"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{lang === "hi" ? "पूछें" : "Ask"}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(lang === "hi"
              ? ["सरल भाषा में समझाएँ", "दैनिक जीवन का उदाहरण", "संभावित परीक्षा प्रश्न"]
              : ["Explain simpler", "Real-world analogy", "Likely exam question"]
            ).map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isLoading || isTranscribing}
                onClick={() => void submitQuestion(chip)}
                className="min-h-8 px-2.5 py-1 border border-[var(--border-muted)] bg-[var(--bg-plate)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-xs font-medium transition-colors disabled:opacity-40"
              >
                {chip}
              </button>
            ))}
          </div>

          {isRecording && (
            <p
              aria-live="polite"
              className="text-xs font-bold text-[var(--danger-ink)] bg-[var(--danger-bg)] border border-[var(--danger-border)] px-2.5 py-1.5"
            >
              {lang === "hi"
                ? "माइक्रोफ़ोन चालू है — अपना प्रश्न बोलें, फिर रोकने और पूछने के लिए Space या Enter दबाएँ।"
                : "Listening — speak your question, then press Space or Enter to stop & ask."}
            </p>
          )}

          {isTranscribing && (
            <p aria-live="polite" className="text-xs font-bold text-[var(--ink-secondary)]">
              {lang === "hi" ? "आपकी आवाज़ को टेक्स्ट में बदला जा रहा है…" : "Transcribing your voice question…"}
            </p>
          )}

          {isLoading && lastQuestion && !isRecording && !isTranscribing && (
            <p
              aria-live="polite"
              className="text-xs font-bold text-[var(--ink-primary)] bg-[var(--accent-soft)] border border-[var(--accent)] px-2.5 py-1.5"
            >
              {lang === "hi"
                ? `सुना गया: “${lastQuestion}” — उत्तर तैयार किया जा रहा है…`
                : `Heard: “${lastQuestion}” — thinking…`}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="text-xs font-bold text-[var(--danger-ink)] bg-[var(--danger-bg)] border border-[var(--danger-border)] px-2.5 py-1.5"
            >
              {error}
            </p>
          )}

          {showHistory ? (
            <div
              ref={historyListRef}
              className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] max-h-[280px] overflow-y-auto divide-y divide-[var(--border-muted)]"
            >
              {history.length === 0 ? (
                <p className="p-3.5 text-sm text-[var(--ink-secondary)]">
                  {lang === "hi"
                    ? "इस पृष्ठ पर अभी कोई पिछला प्रश्न नहीं है।"
                    : "No previous questions on this page yet."}
                </p>
              ) : (
                history.map((item) => (
                  <div key={item.id} className="p-3 flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-[var(--ink-secondary)]">
                        {item.question}
                      </p>
                      <button
                        type="button"
                        onClick={() => onSpeakText(item.answer)}
                        aria-label={lang === "hi" ? "उत्तर फिर सुनें" : "Replay answer"}
                        className="min-h-7 px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold inline-flex items-center gap-1 shrink-0"
                      >
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{lang === "hi" ? "सुनें" : "Replay"}</span>
                      </button>
                    </div>
                    <p className="text-sm leading-relaxed text-[var(--ink-primary)]">{item.answer}</p>
                  </div>
                ))
              )}
            </div>
          ) : (
            answer && (
              <div
                aria-live="off"
                className="border-[1.5px] border-l-[4px] border-[var(--border-strong)] border-l-[var(--accent)] bg-[var(--bg-plate)] p-3.5"
              >
                {lastQuestion && (
                  <p className="mb-1.5 text-xs font-bold text-[var(--ink-secondary)]">
                    {lang === "hi" ? `आपने पूछा: “${lastQuestion}”` : `You asked: “${lastQuestion}”`}
                  </p>
                )}
                <p className="text-base leading-relaxed text-[var(--ink-primary)]">{answer}</p>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  {followUp ? (
                    <button
                      type="button"
                      onClick={() => void submitQuestion(followUp)}
                      className="text-left text-xs font-bold text-[var(--accent)] hover:underline underline-offset-4"
                    >
                      {followUp}
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    onClick={() => onSpeakText(answer)}
                    aria-label={lang === "hi" ? "उत्तर फिर सुनें (3)" : "Replay answer (3)"}
                    className="min-h-7 px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{lang === "hi" ? "सुनें (3)" : "Replay (3)"}</span>
                  </button>
                </div>
                {canEscalateToTeacher && onEscalateDoubt && lastQuestion && (
                  <div className="mt-2.5 pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                    {escalated ? (
                      <output aria-live="polite" className="text-xs font-bold text-[var(--accent)]">
                        {lang === "hi" ? "प्रश्न शिक्षक को भेजा गया।" : "Doubt sent to teacher."}
                      </output>
                    ) : (
                      <button
                        type="button"
                        disabled={escalating}
                        aria-keyshortcuts="4"
                        onClick={triggerEscalateDoubt}
                        className="min-h-8 px-3 lms-control border border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)] text-xs font-bold hover:bg-[var(--accent-soft)] disabled:opacity-60"
                      >
                        {escalating
                          ? lang === "hi"
                            ? "भेजा जा रहा है..."
                            : "Sending..."
                          : escalateLabel
                            ? escalateLabel.includes("(4)")
                              ? escalateLabel
                              : `${escalateLabel} (4)`
                            : lang === "hi"
                              ? "अस्पष्ट है? शिक्षक से पूछें (4)"
                              : "Still unclear? Raise Doubt to Teacher (4)"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          )}
        </form>
      </div>
    </div>
  );
}

interface QuizDialogProps {
  open: boolean;
  lang: LanguageCode;
  studyLang?: StudyLanguageCode;
  screenReaderMode?: boolean;
  pageContext: string;
  pushedQuestions?: QuizQuestionItem[] | null;
  pushedQuizId?: string | null;
  isTeacherPushed?: boolean;
  quizTitle?: string;
  timeLimitSec?: number | null;
  onComplete?: (result: {
    answers: (number | null)[];
    score: number;
    maxScore: number;
    timedOut: boolean;
  }) => void;
  onAnswerSubmitted?: (questionIdx: number, correct: boolean) => void;
  onClose: () => void;
  onSpeakText: (text: string) => void;
  onPrefetchSpeech?: (text: string) => void;
}

function formatCountdown(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatQuizQuestionSpeech(
  item: QuizQuestionItem,
  idx: number,
  total: number,
  lang: LanguageCode
): string {
  const spokenOpts = item.options.map((o, i) => `${i + 1}: ${o}`).join(". ");
  if (lang === "hi") {
    return `प्रश्न ${idx + 1} कुल ${total} में से। ${item.question} विकल्प: ${spokenOpts}। उत्तर देने के लिए 1 से 4 दबाएँ। दोहराने के लिए R दबाएँ।`;
  }
  return `Question ${idx + 1} of ${total}. ${item.question} Options: ${spokenOpts}. Press 1 to 4 to answer, or R to repeat.`;
}

function formatQuizFeedbackCorrect(item: QuizQuestionItem, lang: LanguageCode): string {
  if (lang === "hi") {
    return `सही उत्तर! ${item.explanation} अगले प्रश्न के लिए Enter दबाएँ।`;
  }
  return `Correct! ${item.explanation} Press Enter for next.`;
}

function formatQuizFeedbackWrong(item: QuizQuestionItem, lang: LanguageCode): string {
  if (lang === "hi") {
    return `यह सही नहीं है। सही उत्तर विकल्प ${item.correct_index + 1} है: ${item.options[item.correct_index]}। ${item.explanation} अगले प्रश्न के लिए Enter दबाएँ।`;
  }
  return `Not quite. The right answer is option ${item.correct_index + 1}: ${item.options[item.correct_index]}. ${item.explanation} Press Enter for next.`;
}

function formatQuizScoreSummary(score: number, total: number, lang: LanguageCode): string {
  if (lang === "hi") {
    return `त्वरित जाँच पूरी हुई। आपका स्कोर ${total} में से ${score} है। वापस जाने के लिए Enter या Escape दबाएँ।`;
  }
  return `Quick check complete. You scored ${score} out of ${total}. Press Enter or Escape to return.`;
}

export function QuizDialog({
  open,
  lang,
  studyLang,
  screenReaderMode = false,
  pageContext,
  pushedQuestions,
  pushedQuizId,
  isTeacherPushed = false,
  quizTitle,
  timeLimitSec = null,
  onComplete,
  onAnswerSubmitted,
  onClose,
  onSpeakText,
  onPrefetchSpeech,
}: QuizDialogProps) {
  const titleId = useId();
  const [questions, setQuestions] = useState<QuizQuestionItem[]>([]);
  const [qIdx, setQIdx] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [score, setScore] = useState(0);
          const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [timerNotice, setTimerNotice] = useState<string>("");
  const [timedOut, setTimedOut] = useState(false);
  const quizHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const quizPrevFocusRef = useRef<HTMLElement | null>(null);

  useBackgroundInert(open);

  useEffect(() => {
    if (!open) return;
    quizPrevFocusRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    return () => {
      const prev = quizPrevFocusRef.current;
      quizPrevFocusRef.current = null;
      if (prev && typeof prev.focus === "function" && prev !== document.body) {
        window.setTimeout(() => {
          if (document.body.contains(prev)) prev.focus();
        }, 0);
      }
    };
  }, [open]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const scoreRef = useRef(0);
  const answersRef = useRef<(number | null)[]>([]);
  const completedRef = useRef(false);
  const announcedMilestonesRef = useRef<Set<string>>(new Set());
  const onCompleteRef = useRef(onComplete);
  const onSpeakTextRef = useRef(onSpeakText);
  const onPrefetchSpeechRef = useRef(onPrefetchSpeech);
  const onCloseRef = useRef(onClose);
  const pushedQuestionsRef = useRef(pushedQuestions);
  const pageContextRef = useRef(pageContext);
  const initializedKeyRef = useRef<string | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);

  const clearScheduledPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  const scheduleQuizPrefetch = useCallback(
    (items: QuizQuestionItem[], idx: number, targetLang: LanguageCode) => {
      clearScheduledPrefetch();
      const currentItem = items[idx];
      if (!currentItem) return;
      // Defer slightly so the active question's high/normal chunks start first;
      // prefetchAnnouncement enqueues each item sequentially at priority "low".
      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        const prefetch = onPrefetchSpeechRef.current;
        if (!prefetch) return;
        prefetch(formatQuizFeedbackCorrect(currentItem, targetLang));
        prefetch(formatQuizFeedbackWrong(currentItem, targetLang));
        if (idx + 1 < items.length) {
          prefetch(formatQuizQuestionSpeech(items[idx + 1], idx + 1, items.length, targetLang));
        }
      }, 150);
    },
    [clearScheduledPrefetch]
  );

  useEffect(() => {
    return () => clearScheduledPrefetch();
  }, [clearScheduledPrefetch]);

  useEffect(() => {
    onSpeakTextRef.current = onSpeakText;
    onPrefetchSpeechRef.current = onPrefetchSpeech;
    onCompleteRef.current = onComplete;
    onCloseRef.current = onClose;
    pushedQuestionsRef.current = pushedQuestions;
    pageContextRef.current = pageContext;
  }, [onSpeakText, onPrefetchSpeech, onComplete, onClose, pushedQuestions, pageContext]);

  const finishQuizOnce = (wasTimedOut: boolean, list: QuizQuestionItem[]) => {
    if (completedRef.current || list.length === 0) return;
    completedRef.current = true;
    const paddedAnswers = list.map((_, i) => (answersRef.current[i] ?? null));
    onCompleteRef.current?.({
      answers: paddedAnswers,
      score: scoreRef.current,
      maxScore: list.length,
      timedOut: wasTimedOut,
    });
  };

  useEffect(() => {
    if (!open) {
      initializedKeyRef.current = null;
      clearScheduledPrefetch();
      return;
    }
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);

    const hasPushed = Boolean(pushedQuestionsRef.current && pushedQuestionsRef.current.length > 0);
    const sessionKey = pushedQuizId
      ? `pushed:${pushedQuizId}:r${retryCount}`
      : hasPushed
        ? `pushed-inline:r${retryCount}`
        : `page:${pageContextRef.current}:s${studyLang ?? lang}:r${retryCount}`;

    if (initializedKeyRef.current === sessionKey) {
      return () => {
        window.removeEventListener("keydown", onWinEscape, true);
      };
    }
    initializedKeyRef.current = sessionKey;

    const controller = new AbortController();
    setQuestions([]);
    setQIdx(0);
    setSelected(null);
    setScore(0);
    scoreRef.current = 0;
    answersRef.current = [];
    completedRef.current = false;
    announcedMilestonesRef.current = new Set();
    setTimedOut(false);
    setTimerNotice("");
    setRemainingSec(timeLimitSec && timeLimitSec > 0 ? Math.floor(timeLimitSec) : null);
    setError(null);
    setIsLoading(true);
    playEarcon("askOpen");
    const focusTimer = window.setTimeout(() => {
      if (quizHeadingRef.current) quizHeadingRef.current.focus();
      else dialogRef.current?.focus();
    }, 30);

    const snapshotPushed = pushedQuestionsRef.current;
    if (snapshotPushed && snapshotPushed.length > 0) {
      const frozen = snapshotPushed.map((q) => ({ ...q, options: [...q.options] }));
      setQuestions(frozen);
      setIsLoading(false);
      onSpeakTextRef.current(
        formatQuizQuestionSpeech(frozen[0], 0, frozen.length, lang)
      );
      scheduleQuizPrefetch(frozen, 0, lang);
      return () => {
        window.clearTimeout(focusTimer);
        clearScheduledPrefetch();
        window.removeEventListener("keydown", onWinEscape, true);
        controller.abort();
      };
    }

    void fetch("/api/v1/tutor/quiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ page_context: pageContextRef.current, lang: studyLang ?? lang, count: 2 }),
    })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(toFriendlyDialogError(r.status, lang, "quiz"));
        }
        return (await r.json()) as { questions?: QuizQuestionItem[] };
      })
      .then((d) => {
        if (controller.signal.aborted) return;
        const list = d.questions || [];
        if (list.length === 0) {
          const msg =
            lang === "hi"
              ? "इस पृष्ठ से प्रश्न नहीं बन सके। कृपया पुनः प्रयास करें।"
              : "Could not generate quiz questions for this page. Please try again.";
          setError(msg);
          onSpeakTextRef.current(msg);
          return;
        }
        setQuestions(list);
        onSpeakTextRef.current(formatQuizQuestionSpeech(list[0], 0, list.length, lang));
        scheduleQuizPrefetch(list, 0, lang);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted || (e instanceof Error && e.name === "AbortError")) {
          return;
        }
        const msg =
          e instanceof Error && e.message && !e.message.startsWith("HTTP ")
            ? e.message
            : toFriendlyDialogError(null, lang, "quiz");
        setError(msg);
        onSpeakTextRef.current(msg);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      window.clearTimeout(focusTimer);
      clearScheduledPrefetch();
      window.removeEventListener("keydown", onWinEscape, true);
      controller.abort();
    };
    // Snapshot once per open/quiz key so unstable parent props (inline onClose, fresh pushedQuestions)
    // never reset an in-progress attempt or restart its timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pushedQuizId, retryCount, studyLang, timeLimitSec]);

  const isFinished = questions.length > 0 && qIdx >= questions.length;

  // Countdown timer with polite milestone announcements only
  useEffect(() => {
    if (!open || !timeLimitSec || timeLimitSec <= 0 || questions.length === 0) return;
    if (isFinished || timedOut) return;

    const total = Math.floor(timeLimitSec);
    const halfPoint = Math.floor(total / 2);

    const interval = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev === null) return null;
        const next = prev - 1;
        if (next <= 0) {
          window.clearInterval(interval);
          if (!announcedMilestonesRef.current.has("done")) {
            announcedMilestonesRef.current.add("done");
            const msg = lang === "hi" ? "समय समाप्त हो गया। उत्तर जमा किए गए।" : "Time is up. Submitting your answers.";
            setTimerNotice(msg);
            playAlertClip("quiz_time_up", lang, {
              earcon: "pageEnd",
              srText: msg,
              screenReaderMode,
            });
          }
          setTimedOut(true);
          setQIdx(questions.length);
          onSpeakTextRef.current(formatQuizScoreSummary(scoreRef.current, questions.length, lang));
          finishQuizOnce(true, questions);
          return 0;
        }
        if (halfPoint > 15 && next === halfPoint && !announcedMilestonesRef.current.has("half")) {
          announcedMilestonesRef.current.add("half");
          setTimerNotice(lang === "hi" ? "आधा समय बचा है।" : "Halfway through the quiz timer.");
        } else if (total > 60 && next === 60 && !announcedMilestonesRef.current.has("60s")) {
          announcedMilestonesRef.current.add("60s");
          const msg = lang === "hi" ? "एक मिनट शेष है।" : "1 minute remaining.";
          setTimerNotice(msg);
          playAlertClip("quiz_1m_left", lang, {
            earcon: "tick",
            srText: msg,
            screenReaderMode,
          });
        } else if (next === 15 && !announcedMilestonesRef.current.has("15s")) {
          announcedMilestonesRef.current.add("15s");
          const msg = lang === "hi" ? "15 सेकंड शेष हैं।" : "15 seconds remaining.";
          setTimerNotice(msg);
          playAlertClip("quiz_15s_left", lang, {
            earcon: "tick",
            srText: msg,
            screenReaderMode,
          });
        }
        return next;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [open, timeLimitSec, questions, isFinished, timedOut, lang, screenReaderMode]);

  if (!open) return null;

  const current = questions[qIdx] ?? null;

  const repeatCurrentQuestion = () => {
    if (!current) return;
    clearScheduledPrefetch();
    onSpeakTextRef.current(formatQuizQuestionSpeech(current, qIdx, questions.length, lang));
  };

  const pickOption = (optIdx: number) => {
    if (!current || selected !== null) return;
    clearScheduledPrefetch();
    setSelected(optIdx);
    answersRef.current[qIdx] = optIdx;
    const correct = optIdx === current.correct_index;
    if (correct) {
      const nextScore = scoreRef.current + 1;
      scoreRef.current = nextScore;
      setScore(nextScore);
      playEarcon("correct");
      onSpeakTextRef.current(formatQuizFeedbackCorrect(current, lang));
    } else {
      playEarcon("wrong");
      onSpeakTextRef.current(formatQuizFeedbackWrong(current, lang));
    }
    onAnswerSubmitted?.(qIdx, correct);
  };

  const advance = () => {
    const nextIdx = qIdx + 1;
    setSelected(null);
    setQIdx(nextIdx);
    if (nextIdx >= questions.length) {
      clearScheduledPrefetch();
      playEarcon("pageEnd");
      onSpeakTextRef.current(formatQuizScoreSummary(scoreRef.current, questions.length, lang));
      finishQuizOnce(false, questions);
    } else {
      onSpeakTextRef.current(formatQuizQuestionSpeech(questions[nextIdx], nextIdx, questions.length, lang));
      scheduleQuizPrefetch(questions, nextIdx, lang);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-center justify-center px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          if (current && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (e.key === "r" || e.key === "R") {
              e.preventDefault();
              repeatCurrentQuestion();
              return;
            }
            if (selected === null) {
              const idx = getQuizOptionIndex(e.code, e.key);
              if (idx >= 0 && idx < current.options.length) {
                e.preventDefault();
                pickOption(idx);
                return;
              }
            }
          }
          if (isFinished && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "r" || e.key === "R")) {
            e.preventDefault();
            onSpeakTextRef.current(formatQuizScoreSummary(score, questions.length, lang));
            return;
          }
          if (e.key === "Enter") {
            if (isFinished) {
              e.preventDefault();
              onClose();
            } else if (selected !== null) {
              e.preventDefault();
              advance();
            }
          }
        }}
        className="w-full max-w-[620px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
      >
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              ref={quizHeadingRef}
              tabIndex={-1}
              id={titleId}
              className="text-base font-bold outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              {quizTitle || (lang === "hi" ? "त्वरित जाँच (6)" : "Quick Check Quiz (6)")}
            </h2>
            {isTeacherPushed && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)]">
                {lang === "hi" ? "शिक्षक प्रश्नोत्तरी" : "Teacher Quiz"}
              </span>
            )}
            {remainingSec !== null && !isFinished && (
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold mono-data border ${
                  remainingSec <= 15
                    ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
                }`}
              >
                {formatCountdown(remainingSec)}
              </span>
            )}
          </div>
          {timerNotice && (
            <output aria-live="polite" className="sr-only">
              {timerNotice}
            </output>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === "hi" ? "बंद करें" : "Close quiz"}
            className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          {isLoading && (
            <p
              aria-live="polite"
              className="text-sm flex items-center gap-2 text-[var(--ink-secondary)]"
            >
              <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
              <span>
                {lang === "hi"
                  ? "इस पृष्ठ से प्रश्न बनाए जा रहे हैं…"
                  : "Building 2 quick questions from this page…"}
              </span>
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-col gap-2 text-sm font-bold text-[var(--danger-ink)] bg-[var(--danger-bg)] border border-[var(--danger-border)] px-3 py-2.5"
            >
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                className="self-start min-h-8 px-3 py-1 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "hi" ? "पुनः प्रयास करें" : "Retry"}</span>
              </button>
            </div>
          )}

          {isFinished && (
            <div aria-live="polite" className="py-4 flex flex-col gap-3">
              <p className="text-xl font-bold">
                {lang === "hi"
                  ? `आपका स्कोर: ${score} / ${questions.length}`
                  : `Score: ${score} / ${questions.length}`}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="self-start min-h-9 px-4 py-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold"
              >
                {lang === "hi" ? "पठन पर लौटें (Enter / Esc)" : "Back to Reading (Enter / Esc)"}
              </button>
            </div>
          )}

          {current && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="mono-data text-xs font-bold text-[var(--ink-secondary)]">
                  {lang === "hi"
                    ? `प्रश्न ${qIdx + 1} / ${questions.length} · उत्तर के लिए 1–4 दबाएँ`
                    : `Question ${qIdx + 1} of ${questions.length} · Press 1–4 to answer`}
                </p>
                <button
                  type="button"
                  onClick={repeatCurrentQuestion}
                  aria-label={lang === "hi" ? "प्रश्न दोहराएँ (R)" : "Repeat question (R)"}
                  className="min-h-8 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{lang === "hi" ? "प्रश्न दोहराएँ (R)" : "Repeat (R)"}</span>
                </button>
              </div>
              <p className="text-base font-bold leading-snug">{current.question}</p>
              <div className="flex flex-col gap-2">
                {current.options.map((opt, idx) => {
                  const isPicked = selected === idx;
                  const isRight = idx === current.correct_index;
                  const showState = selected !== null;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={showState}
                      onClick={() => pickOption(idx)}
                      className={`w-full text-left px-3 py-2.5 border-[1.5px] flex items-center gap-2.5 text-sm transition-colors ${
                        showState && isRight
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] font-bold"
                          : showState && isPicked && !isRight
                            ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] font-bold"
                            : "border-[var(--border-strong)] bg-[var(--bg-plate)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <kbd className="mono-data text-xs font-bold w-6 h-6 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] shrink-0">
                        {idx + 1}
                      </kbd>
                      <span className="flex-1">{opt}</span>
                      {showState && isRight && (
                        <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      )}
                      {showState && isPicked && !isRight && (
                        <XCircle className="w-4 h-4 text-[var(--danger-ink)] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>

              {selected !== null && (
                <div
                  aria-live="off"
                  className="border-[1.5px] border-l-[4px] border-[var(--border-strong)] border-l-[var(--accent)] bg-[var(--bg-plate)] p-3 flex flex-col gap-2"
                >
                  <p className="text-sm leading-relaxed">{current.explanation}</p>
                  <button
                    type="button"
                    onClick={advance}
                    className="self-start min-h-8 px-3 py-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold"
                  >
                    {qIdx + 1 < questions.length
                      ? lang === "hi"
                        ? "अगला प्रश्न (Enter)"
                        : "Next Question (Enter)"
                      : lang === "hi"
                        ? "स्कोर देखें (Enter)"
                        : "See Score (Enter)"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface JumpPageDialogProps {
  open: boolean;
  totalPages: number;
  currentPage: number;
  lang: LanguageCode;
  screenReaderMode?: boolean;
  onSpeakText?: (text: string) => void;
  onJump: (page: number) => void;
  onClose: () => void;
}

export function JumpPageDialog({
  open,
  totalPages,
  currentPage,
  lang,
  screenReaderMode = false,
  onSpeakText,
  onJump,
  onClose,
}: JumpPageDialogProps) {
  const titleId = useId();
  const inputId = useId();
  const [val, setVal] = useState(String(currentPage));
  const [jumpError, setJumpError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLFormElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const onSpeakTextRef = useRef(onSpeakText);
  onSpeakTextRef.current = onSpeakText;

  useBackgroundInert(open);

  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    setVal(String(currentPage));
    setJumpError(null);
    inputRef.current?.focus();
    inputRef.current?.select();
    if (!screenReaderMode && onSpeakTextRef.current) {
      onSpeakTextRef.current(
        lang === "hi"
          ? `पृष्ठ पर जाएँ। सीमा 1 से ${totalPages}। वर्तमान पृष्ठ ${currentPage}।`
          : `Jump to page. Range 1 to ${totalPages}. Current page ${currentPage}.`
      );
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onWinEscape, true);
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && typeof prev.focus === "function" && prev !== document.body) {
        window.setTimeout(() => {
          if (document.body.contains(prev)) prev.focus();
        }, 0);
      }
    };
  }, [open, currentPage, totalPages, lang, screenReaderMode, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-center justify-center px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <form
        ref={dialogRef}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = val.trim();
          const isNumeric = /^\d+$/.test(trimmed);
          const n = isNumeric ? Number.parseInt(trimmed, 10) : Number.NaN;
          if (isNumeric && Number.isFinite(n) && n >= 1 && n <= totalPages) {
            setJumpError(null);
            onJump(n);
            onClose();
          } else {
            const msg =
              lang === "hi"
                ? `कृपया 1 से ${totalPages} के बीच मान्य पृष्ठ संख्या दर्ज करें।`
                : `Enter a valid page number between 1 and ${totalPages}.`;
            setJumpError(msg);
            if (!screenReaderMode && onSpeakTextRef.current) {
              onSpeakTextRef.current(msg);
            }
            inputRef.current?.focus();
            inputRef.current?.select();
          }
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        className="w-full max-w-[360px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-bold">
            {lang === "hi" ? `पृष्ठ पर जाएँ (1–${totalPages})` : `Jump to Page (1–${totalPages})`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === "hi" ? "बंद करें" : "Close"}
            className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-xs font-bold text-[var(--ink-secondary)]">
            {lang === "hi" ? "पृष्ठ संख्या" : "Page number"}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="number"
            min={1}
            max={totalPages}
            value={val}
            onChange={(e) => {
              setVal(e.target.value);
              if (jumpError) setJumpError(null);
            }}
            aria-invalid={Boolean(jumpError)}
            className="h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] mono-data text-sm font-bold"
          />
          {jumpError && (
            <p role="alert" className="text-xs font-bold text-[var(--danger-ink)]">
              {jumpError}
            </p>
          )}
        </div>
        <button
          type="submit"
          className="h-9 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold"
        >
          {lang === "hi" ? "जाएँ (Enter)" : "Go to Page (Enter)"}
        </button>
      </form>
    </div>
  );
}
