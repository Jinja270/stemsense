"use client";

import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Mic,
  Pause,
  Play,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import { playEarcon } from "@/lib/audioCues";
import { getDefaultVoice, stopAllAppAudio, UnifiedSpeechController } from "@/lib/ttsClient";
import type { LanguageCode } from "@/types/stemsense";

export interface AssignmentDetailSubmission {
  id: string;
  text_content: string;
  status: string;
  score: number | null;
  max_score?: number | null;
  feedback?: string | null;
  submitted_at: string;
  graded_at?: string | null;
}

export interface AssignmentDetailItem {
  id: string;
  class_id: string;
  class_name: string;
  title: string;
  description: string;
  due_at?: string | null;
  max_points?: number | null;
  submission?: AssignmentDetailSubmission | null;
}

interface AssignmentDetailModalProps {
  open: boolean;
  assignment: AssignmentDetailItem | null;
  lang: LanguageCode;
  screenReaderMode?: boolean;
  serverBaseUrl?: string | null;
  onSpeakText?: (text: string) => void;
  onStopSpeech?: () => void;
  onSubmitText: (assignmentId: string, textContent: string) => Promise<void>;
  onClose: () => void;
}

type TtsPlaybackState = "idle" | "loading" | "playing" | "paused";

const DRAFT_KEY_PREFIX = "stemsense.assignment_draft.v1.";

function getDraftKey(assignmentId: string): string {
  return `${DRAFT_KEY_PREFIX}${assignmentId}`;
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
  } else if (!active || active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

function formatDateLabel(raw: string | null | undefined, lang: LanguageCode): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildBriefAssignmentSummary(
  assignment: AssignmentDetailItem,
  lang: LanguageCode
): string {
  const isHi = lang === "hi";
  const sub = assignment.submission ?? null;
  const isGraded = Boolean(
    sub && (sub.status === "graded" || (sub.score !== null && sub.score !== undefined))
  );
  const maxPts = sub?.max_score ?? assignment.max_points ?? null;
  const statusText = isGraded
    ? isHi
      ? `अंकित ${sub?.score ?? "—"}${maxPts !== null ? ` में से ${maxPts}` : ""}`
      : `Graded ${sub?.score ?? "—"}${maxPts !== null ? ` out of ${maxPts}` : ""}`
    : sub
      ? isHi
        ? "जमा किया गया"
        : "Submitted"
      : isHi
        ? "शुरू नहीं हुआ"
        : "Not started";
  const feedbackHint =
    isGraded && sub?.feedback
      ? isHi
        ? " शिक्षक टिप्पणी उपलब्ध है।"
        : " Teacher feedback available."
      : "";
  return isHi
    ? `${assignment.title}। कक्षा: ${assignment.class_name}। स्थिति: ${statusText}।${feedbackHint} पूरा विवरण सुनने के लिए R दबाएँ, या बंद करने के लिए Escape।`
    : `${assignment.title}. Class: ${assignment.class_name}. Status: ${statusText}.${feedbackHint} Press R to read full details, or Escape to close.`;
}

function buildFullAssignmentSpeech(
  assignment: AssignmentDetailItem,
  lang: LanguageCode
): string {
  const isHi = lang === "hi";
  const sub = assignment.submission ?? null;
  const isGraded = Boolean(
    sub && (sub.status === "graded" || (sub.score !== null && sub.score !== undefined))
  );
  const maxPts = sub?.max_score ?? assignment.max_points ?? null;
  const dueLabel = formatDateLabel(assignment.due_at, lang);
  const parts: string[] = [
    assignment.title,
    isHi ? `कक्षा: ${assignment.class_name}` : `Class: ${assignment.class_name}`,
  ];
  if (dueLabel) {
    parts.push(isHi ? `अंतिम तिथि: ${dueLabel}` : `Due: ${dueLabel}`);
  }
  if (assignment.max_points != null) {
    parts.push(
      isHi ? `अधिकतम अंक: ${assignment.max_points}` : `Max points: ${assignment.max_points}`
    );
  }
  parts.push(
    isGraded
      ? isHi
        ? `स्थिति: अंकित। स्कोर: ${sub?.score ?? "—"}${maxPts !== null ? ` / ${maxPts}` : ""}`
        : `Status: Graded. Score: ${sub?.score ?? "—"}` +
          (maxPts !== null ? ` out of ${maxPts}` : "")
      : sub
        ? isHi
          ? "स्थिति: जमा किया गया"
          : "Status: Submitted"
        : isHi
          ? "स्थिति: शुरू नहीं हुआ"
          : "Status: Not started"
  );
  parts.push(
    assignment.description?.trim()
      ? isHi
        ? `निर्देश: ${assignment.description.trim()}`
        : `Instructions: ${assignment.description.trim()}`
      : isHi
        ? "कोई अतिरिक्त निर्देश नहीं दिए गए हैं।"
        : "No additional instructions."
  );
  if (sub?.text_content?.trim()) {
    parts.push(
      isHi
        ? `आपका जमा उत्तर: ${sub.text_content.trim()}`
        : `Your submitted answer: ${sub.text_content.trim()}`
    );
  }
  if (isGraded && sub?.feedback?.trim()) {
    parts.push(
      isHi
        ? `शिक्षक टिप्पणी: ${sub.feedback.trim()}`
        : `Teacher feedback: ${sub.feedback.trim()}`
    );
  }
  return parts.join(". ");
}

export function AssignmentDetailModal({
  open,
  assignment,
  lang,
  screenReaderMode = false,
  serverBaseUrl = null,
  onSpeakText,
  onStopSpeech,
  onSubmitText,
  onClose,
}: AssignmentDetailModalProps) {
  const isHi = lang === "hi";
  const titleId = useId();
  const textareaId = useId();
  const countId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useBackgroundInert(open && Boolean(assignment));

  const speechCtrlRef = useRef<UnifiedSpeechController | null>(null);
  const onSpeakTextRef = useRef(onSpeakText);
  const onStopSpeechRef = useRef(onStopSpeech);
  const screenReaderModeRef = useRef(screenReaderMode);

  useEffect(() => {
    onSpeakTextRef.current = onSpeakText;
    onStopSpeechRef.current = onStopSpeech;
    screenReaderModeRef.current = screenReaderMode;
  }, [onSpeakText, onStopSpeech, screenReaderMode]);

  const speakOrAnnounce = useCallback(
    (text: string, priority: "polite" | "assertive" = "polite") => {
      const clean = (text || "").trim();
      if (!clean) return;
      if (screenReaderModeRef.current) {
        announceToScreenReader(clean, priority);
        return;
      }
      if (onSpeakTextRef.current) {
        onSpeakTextRef.current(clean);
      } else {
        announceToScreenReader(clean, priority);
      }
    },
    []
  );

  const [draftText, setDraftText] = useState("");
  const [editingSubmission, setEditingSubmission] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const [ttsState, setTtsState] = useState<TtsPlaybackState>("idle");
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [isDictating, setIsDictating] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [dictateNotice, setDictateNotice] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const dictateChunksRef = useRef<Blob[]>([]);
  const sttAbortRef = useRef<AbortController | null>(null);
  const draftTextRef = useRef("");
  draftTextRef.current = draftText;

  const stopDictation = useCallback((cancelTranscribe = false) => {
    if (cancelTranscribe) {
      sttAbortRef.current?.abort();
      sttAbortRef.current = null;
      setIsTranscribing(false);
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (cancelTranscribe && mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
    }
    setIsDictating(false);
  }, []);

  const stopSpeech = useCallback(() => {
    speechCtrlRef.current?.stop();
    onStopSpeechRef.current?.();
    setTtsState("idle");
  }, []);

  // Stop speech & mic when unmounting
  useEffect(() => {
    return () => {
      speechCtrlRef.current?.stop();
      speechCtrlRef.current = null;
      sttAbortRef.current?.abort();
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    };
  }, []);

  // Open/close native <dialog> cleanly + restore focus
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && assignment) {
      if (!previousFocusRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            ? document.activeElement
            : null;
      }
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // fallback if already open
        }
      }
      const timer = window.setTimeout(() => {
        headingRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    } else {
      stopSpeech();
      if (dialog.open) {
        dialog.close();
      }
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      window.setTimeout(() => {
        if (prev && typeof prev.focus === "function" && prev !== document.body && document.body.contains(prev)) {
          prev.focus({ preventScroll: true });
          return;
        }
        const fallback =
          (document.querySelector('button[data-work-kind="assignment"]') as HTMLElement | null) ??
          (document.getElementById("student-work-heading") as HTMLElement | null) ??
          (document.getElementById("reader-main") as HTMLElement | null);
        fallback?.focus({ preventScroll: true });
      }, 0);
    }
  }, [open, assignment, stopSpeech]);

  // Restore focus if unmounted while open
  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      window.setTimeout(() => {
        if (prev && typeof prev.focus === "function" && prev !== document.body && document.body.contains(prev)) {
          prev.focus({ preventScroll: true });
          return;
        }
        const fallback =
          (document.querySelector('button[data-work-kind="assignment"]') as HTMLElement | null) ??
          (document.getElementById("student-work-heading") as HTMLElement | null) ??
          (document.getElementById("reader-main") as HTMLElement | null);
        fallback?.focus({ preventScroll: true });
      }, 0);
    };
  }, []);

  // Load saved draft / submission state ONCE per assignment id when opened
  const activeId = open && assignment ? assignment.id : null;
  useEffect(() => {
    if (!activeId || !assignment) return;
    stopSpeech();
    setSubmitError(null);
    setSubmitSuccess(null);
    setTtsNotice(null);

    const existingSub = assignment.submission;
    setEditingSubmission(!existingSub);

    let savedDraft: string | null = null;
    try {
      savedDraft = window.localStorage.getItem(getDraftKey(assignment.id));
    } catch {
      savedDraft = null;
    }

    if (savedDraft !== null && savedDraft.length > 0) {
      setDraftText(savedDraft);
    } else if (existingSub && existingSub.text_content) {
      setDraftText(existingSub.text_content);
    } else {
      setDraftText("");
    }
    speakOrAnnounce(buildBriefAssignmentSummary(assignment, lang), "polite");
    // Intentionally reset draft and speak opening summary only when opening a different assignment
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const handleDraftChangeRef = useRef<(next: string) => void>(() => {});
  const handleDraftChange = useCallback(
    (next: string) => {
      draftTextRef.current = next;
      setDraftText(next);
      if (submitError) setSubmitError(null);
      if (submitSuccess) setSubmitSuccess(null);
      if (!assignment) return;
      try {
        if (next) {
          window.localStorage.setItem(getDraftKey(assignment.id), next);
        } else {
          window.localStorage.removeItem(getDraftKey(assignment.id));
        }
      } catch {
        // ignore storage errors
      }
    },
    [assignment, submitError, submitSuccess]
  );
  handleDraftChangeRef.current = handleDraftChange;

  const handleReadAloud = useCallback(() => {
    if (!assignment) return;
    setTtsNotice(null);

    const textToSpeak = buildFullAssignmentSpeech(assignment, lang);

    if (screenReaderModeRef.current) {
      announceToScreenReader(textToSpeak, "polite");
      return;
    }

    if (ttsState === "playing" && speechCtrlRef.current) {
      speechCtrlRef.current.pause();
      setTtsState("paused");
      return;
    }

    if (ttsState === "paused" && speechCtrlRef.current) {
      speechCtrlRef.current.resume();
      setTtsState("playing");
      return;
    }

    stopSpeech();
    if (!speechCtrlRef.current) {
      speechCtrlRef.current = new UnifiedSpeechController();
    }
    setTtsState("loading");
    setTtsNotice(isHi ? "असाइनमेंट लोड हो रहा है..." : "Loading audio...");

    const ttsLang = isHi ? "hi" : "en";

    void speechCtrlRef.current.play(
      {
        text: textToSpeak,
        lang: ttsLang,
        voice: getDefaultVoice(ttsLang),
        rate: 1.0,
        skipTimestamps: true,
        fastFirstChunk: true,
      },
      {
        onStart: () => {
          setTtsState("playing");
          setTtsNotice(
            isHi ? "पूर्ण असाइनमेंट विवरण पढ़ा जा रहा है।" : "Reading full assignment details."
          );
        },
        onBuffering: () => {
          setTtsState("loading");
        },
        onEnd: () => {
          setTtsState("idle");
          setTtsNotice(null);
        },
        onError: (_err, code) => {
          if (code === "cancelled") return;
          setTtsState("idle");
          const msg =
            code === "autoplay_blocked"
              ? isHi
                ? "ऑडियो स्वतः चलना रुका है — सुनने के लिए दोबारा क्लिक करें।"
                : "Audio autoplay was blocked — press Read Aloud again to listen."
              : isHi
                ? "ऑडियो इंजन उपलब्ध नहीं है।"
                : "Read aloud service is currently unavailable.";
          setTtsNotice(msg);
          announceToScreenReader(msg, "assertive");
        },
      }
    );
  }, [assignment, isHi, lang, stopSpeech, ttsState]);

  const handleToggleDictation = useCallback(async () => {
    if (isTranscribing) return;
    if (isDictating) {
      stopDictation(false);
      setDictateNotice(isHi ? "लिख रहा हूँ..." : "Transcribing your answer...");
      announceToScreenReader(isHi ? "लिख रहा हूँ..." : "Transcribing your answer...", "polite");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      const msg = isHi
        ? "इस ब्राउज़र में माइक रिकॉर्डिंग उपलब्ध नहीं है।"
        : "Microphone recording is not available in this browser.";
      setDictateNotice(msg);
      playEarcon("error");
      announceToScreenReader(msg, "assertive");
      return;
    }

    stopSpeech();
    stopAllAppAudio();
    setDictateNotice(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      dictateChunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          dictateChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = dictateChunksRef.current;
        dictateChunksRef.current = [];
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsDictating(false);

        const blobType = recorder.mimeType || "audio/webm";
        const ext = blobType.includes("ogg") ? "ogg" : blobType.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(chunks, { type: blobType });
        if (blob.size < 250) {
          const msg = isHi
            ? "कोई आवाज़ रिकॉर्ड नहीं हुई। पुनः बोलने के लिए Alt+M दबाएँ।"
            : "No audio captured. Press Alt+M and speak closer to your mic.";
          setDictateNotice(msg);
          playEarcon("error");
          announceToScreenReader(msg, "assertive");
          return;
        }

        sttAbortRef.current?.abort();
        const ctrl = new AbortController();
        sttAbortRef.current = ctrl;
        setIsTranscribing(true);

        const fd = new FormData();
        fd.append("file", blob, `answer.${ext}`);
        fd.append("lang", isHi ? "hi" : "en");

        void fetch("/api/v1/stt/transcribe", {
          method: "POST",
          body: fd,
          signal: ctrl.signal,
        })
          .then(async (r) => {
            if (!r.ok) {
              throw new Error(`HTTP ${r.status}`);
            }
            return (await r.json()) as { text?: string };
          })
          .then((data) => {
            if (ctrl.signal.aborted) return;
            const spoken = (data.text || "").trim();
            if (!spoken) {
              const msg = isHi
                ? "आवाज़ स्पष्ट नहीं सुनाई दी। पुनः प्रयास करें।"
                : "Could not hear speech clearly. Try again.";
              setDictateNotice(msg);
              playEarcon("error");
              announceToScreenReader(msg, "assertive");
              return;
            }
            const cur = draftTextRef.current.trim();
            const merged = cur ? `${cur} ${spoken}` : spoken;
            handleDraftChangeRef.current(merged);
            const okMsg = isHi ? `जोड़ा गया: ${spoken}` : `Added: ${spoken}`;
            setDictateNotice(okMsg);
            playEarcon("success");
            announceToScreenReader(okMsg, "polite");
            const ta = document.getElementById(textareaId) as HTMLTextAreaElement | null;
            ta?.focus({ preventScroll: true });
          })
          .catch((err: unknown) => {
            if (ctrl.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
            const msg = isHi
              ? "उत्तर लिखने की सेवा उपलब्ध नहीं है।"
              : "Voice-to-text failed. Check your mic or try again.";
            setDictateNotice(msg);
            playEarcon("error");
            announceToScreenReader(msg, "assertive");
          })
          .finally(() => {
            if (sttAbortRef.current === ctrl) sttAbortRef.current = null;
            setIsTranscribing(false);
          });
      };

      recorder.start();
      setIsDictating(true);
      const listenMsg = isHi
        ? "सुन रहा हूँ... रोकने के लिए Alt+M दबाएँ।"
        : "Listening... speak your answer, then press Alt+M to stop.";
      setDictateNotice(listenMsg);
      playEarcon("micReady");
      announceToScreenReader(listenMsg, "polite");
    } catch {
      const msg = isHi
        ? "माइक्रोफ़ोन अनुमति नहीं मिली।"
        : "Microphone permission denied. Allow mic access to dictate your answer.";
      setDictateNotice(msg);
      playEarcon("error");
      announceToScreenReader(msg, "assertive");
    }
  }, [isDictating, isHi, isTranscribing, stopDictation, stopSpeech, textareaId]);

  const handleClose = () => {
    stopSpeech();
    stopDictation(true);
    setDictateNotice(null);
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignment) return;
    const cleaned = draftText.trim();
    if (!cleaned) {
      const msg = isHi
        ? "जमा करने से पहले कृपया अपना उत्तर लिखें।"
        : "Please write your response before submitting.";
      setSubmitError(msg);
      speakOrAnnounce(msg, "assertive");
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      await onSubmitText(assignment.id, cleaned);
      try {
        window.localStorage.removeItem(getDraftKey(assignment.id));
      } catch {
        // ignore storage errors
      }
      setEditingSubmission(false);
      const okMsg = isHi ? "असाइनमेंट जमा किया गया।" : "Assignment submitted.";
      setSubmitSuccess(okMsg);
      speakOrAnnounce(okMsg, "polite");
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : isHi
            ? "असाइनमेंट जमा नहीं किया जा सका।"
            : "Could not submit assignment.";
      setSubmitError(msg);
      speakOrAnnounce(msg, "assertive");
    } finally {
      setSubmitting(false);
    }
  };

  const sub = assignment?.submission ?? null;
  const isGraded = Boolean(
    sub && (sub.status === "graded" || (sub.score !== null && sub.score !== undefined))
  );
  const effectiveMaxPoints =
    sub?.max_score ?? assignment?.max_points ?? null;
  const dueLabel = formatDateLabel(assignment?.due_at, lang);
  const submittedLabel = formatDateLabel(sub?.submitted_at, lang);
  const gradedLabel = formatDateLabel(sub?.graded_at, lang);
  const wordCount = countWords(draftText);
  const charCount = draftText.length;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          handleClose();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          trapTabKey(e, dialogRef.current);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          handleClose();
          return;
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "r" || e.key === "R")) {
          e.preventDefault();
          e.stopPropagation();
          void handleReadAloud();
          return;
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "m" || e.key === "M")) {
          if (!isGraded && editingSubmission) {
            e.preventDefault();
            e.stopPropagation();
            void handleToggleDictation();
          }
          return;
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "r" || e.key === "R")) {
          const target = e.target as HTMLElement | null;
          if (!target?.closest("input, textarea, select, [contenteditable='true']")) {
            e.preventDefault();
            e.stopPropagation();
            void handleReadAloud();
          }
        }
      }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-[680px] max-h-[90vh] p-0 border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] lms-surface backdrop:bg-[var(--backdrop)] overflow-hidden"
    >
      {assignment && (
        <div className="flex flex-col max-h-[90vh]">
          <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 sm:px-5 py-3 flex items-start justify-between gap-3 shrink-0">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <h2
                  ref={headingRef}
                  tabIndex={-1}
                  id={titleId}
                  className="text-base sm:text-lg font-bold leading-snug break-words outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                >
                  {assignment.title}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] mono-data">
                <span className="lms-pill px-2 py-0.5 font-bold bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  {assignment.class_name}
                </span>
                {isGraded ? (
                  <span className="lms-pill px-2 py-0.5 font-bold border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)]">
                    {isHi ? "अंकित:" : "Graded:"} {sub?.score ?? "—"}
                    {effectiveMaxPoints !== null ? `/${effectiveMaxPoints}` : ""}
                  </span>
                ) : sub ? (
                  <span className="lms-pill px-2 py-0.5 font-bold border border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)]">
                    {isHi ? "जमा किया गया" : "Submitted"}
                  </span>
                ) : (
                  <span className="lms-pill px-2 py-0.5 font-bold border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)]">
                    {isHi ? "शुरू नहीं हुआ" : "Not Started"}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label={isHi ? "असाइनमेंट बंद करें" : "Close assignment"}
              className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-5">
            {(dueLabel || assignment.max_points != null) && (
              <div className="flex flex-wrap items-center gap-4 text-xs mono-data text-[var(--ink-secondary)] border-b border-[var(--border-subtle)] pb-3">
                {dueLabel && (
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {isHi ? "अंतिम तिथि:" : "Due:"} {dueLabel}
                    </span>
                  </span>
                )}
                {assignment.max_points != null && (
                  <span className="font-bold text-[var(--ink-primary)]">
                    {isHi ? "अधिकतम अंक:" : "Points:"} {assignment.max_points}
                  </span>
                )}
              </div>
            )}

            {/* Text-only instructions + Read Aloud */}
            <section aria-labelledby={`${titleId}-instructions`} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`${titleId}-instructions`} className="text-sm font-bold">
                  {isHi ? "निर्देश" : "Instructions"}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-keyshortcuts="r"
                    onClick={() => void handleReadAloud()}
                    className="min-h-8 px-3 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    {ttsState === "loading" ? (
                      <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : ttsState === "playing" ? (
                      <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : ttsState === "paused" ? (
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {ttsState === "loading"
                        ? isHi
                          ? "लोड हो रहा है..."
                          : "Loading..."
                        : ttsState === "playing"
                          ? isHi
                            ? "रोकें"
                            : "Pause"
                          : ttsState === "paused"
                            ? isHi
                              ? "जारी रखें"
                              : "Resume"
                            : isHi
                              ? "ज़ोर से पढ़ें (R)"
                              : "Read Aloud (R)"}
                    </span>
                  </button>
                  {(ttsState === "playing" || ttsState === "paused" || ttsState === "loading") && (
                    <button
                      type="button"
                      onClick={stopSpeech}
                      aria-label={isHi ? "पढ़ना बंद करें" : "Stop reading aloud"}
                      className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3" aria-hidden="true" />
                      <span>{isHi ? "बंद" : "Stop"}</span>
                    </button>
                  )}
                </div>
              </div>

              {ttsNotice && (
                <p className="text-[11px] text-[var(--ink-secondary)]" aria-live="polite">
                  {ttsNotice}
                </p>
              )}

              <div className="p-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm leading-relaxed whitespace-pre-wrap break-words">
                {assignment.description?.trim()
                  ? assignment.description
                  : isHi
                    ? "इस असाइनमेंट के लिए कोई अतिरिक्त निर्देश नहीं दिए गए हैं।"
                    : "No additional instructions were provided for this assignment."}
              </div>
            </section>

            {/* Graded Feedback Banner */}
            {isGraded && sub && (
              <section
                aria-label={isHi ? "शिक्षक मूल्यांकन" : "Teacher Grade and Feedback"}
                className="p-4 lms-control border-[1.5px] border-[var(--accent)] bg-[var(--accent-soft)] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--ink-primary)]">
                    <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                    <span>
                      {isHi ? "अंक:" : "Score:"} {sub.score ?? "—"}
                      {effectiveMaxPoints !== null ? ` / ${effectiveMaxPoints}` : ""}
                    </span>
                  </span>
                  {gradedLabel && (
                    <span className="text-[11px] mono-data text-[var(--ink-secondary)]">
                      {isHi ? "मूल्यांकित:" : "Graded:"} {gradedLabel}
                    </span>
                  )}
                </div>
                {sub.feedback && (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    <span className="font-bold">{isHi ? "टिप्पणी: " : "Feedback: "}</span>
                    {sub.feedback}
                  </p>
                )}
              </section>
            )}

            {/* Existing Submission View */}
            {sub && !editingSubmission && (
              <section aria-labelledby={`${titleId}-your-submission`} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 id={`${titleId}-your-submission`} className="text-sm font-bold">
                    {isHi ? "आपका जमा उत्तर" : "Your Submission"}
                  </h3>
                  {submittedLabel && (
                    <span className="text-[11px] mono-data text-[var(--ink-secondary)]">
                      {isHi ? "जमा समय:" : "Submitted:"} {submittedLabel}
                    </span>
                  )}
                </div>
                <div className="p-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm leading-relaxed whitespace-pre-wrap break-words">
                  {sub.text_content || (isHi ? "(खाली)" : "(empty)")}
                </div>
                {!isGraded && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftText(sub.text_content || "");
                      setSubmitError(null);
                      setSubmitSuccess(null);
                      setEditingSubmission(true);
                    }}
                    className="min-h-9 px-3.5 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] text-xs font-bold"
                  >
                    {isHi ? "उत्तर संशोधित करें" : "Edit & Resubmit"}
                  </button>
                )}
              </section>
            )}

            {/* Submission Feedback Messages */}
            {submitError && (
              <div
                role="alert"
                className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
              >
                {submitError}
              </div>
            )}

            {submitSuccess && !submitError && (
              <output className="block p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-semibold">
                {submitSuccess}
              </output>
            )}

            {/* Text Response Form (only when not graded and creating/editing) */}
            {!isGraded && editingSubmission && (
              <form
                ref={formRef}
                onSubmit={(e) => void handleSubmit(e)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !submitting && draftText.trim()) {
                    e.preventDefault();
                    formRef.current?.requestSubmit();
                  }
                }}
                className="space-y-2.5"
                noValidate
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={textareaId} className="text-sm font-bold">
                    {isHi ? "आपका उत्तर" : "Your Response"}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isTranscribing || submitting}
                      aria-pressed={isDictating}
                      aria-keyshortcuts="Alt+M"
                      onClick={() => void handleToggleDictation()}
                      className={`min-h-8 px-3 lms-control border-[1.5px] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 ${
                        isDictating
                          ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]"
                          : "border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                      }`}
                    >
                      {isTranscribing ? (
                        <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
                      ) : isDictating ? (
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isTranscribing
                          ? isHi
                            ? "लिख रहा हूँ..."
                            : "Transcribing..."
                          : isDictating
                            ? isHi
                              ? "रोकें (Alt+M)"
                              : "Stop Dictating (Alt+M)"
                            : isHi
                              ? "बोलकर लिखें (Alt+M)"
                              : "Dictate Answer (Alt+M)"}
                      </span>
                    </button>
                    <span id={countId} className="text-[11px] mono-data text-[var(--ink-secondary)]">
                      {wordCount} {isHi ? "शब्द" : wordCount === 1 ? "word" : "words"} · {charCount}{" "}
                      {isHi ? "अक्षर" : charCount === 1 ? "char" : "chars"}
                    </span>
                  </div>
                </div>

                {dictateNotice && (
                  <p className="text-[11px] font-medium text-[var(--ink-secondary)]" aria-live="polite">
                    {dictateNotice}
                  </p>
                )}

                <textarea
                  id={textareaId}
                  aria-describedby={countId}
                  value={draftText}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  rows={7}
                  placeholder={
                    isHi
                      ? "अपना उत्तर यहाँ लिखें (ड्राफ़्ट स्वतः सहेजा जाता है)..."
                      : "Write your response here (draft auto-saves on this device)..."
                  }
                  className="w-full p-3 lms-control border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-sm leading-relaxed resize-y"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[var(--ink-secondary)]">
                    {isHi
                      ? "ड्राफ़्ट इस डिवाइस पर स्वतः सहेजा जाता है।"
                      : "Draft saved automatically on this device."}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {sub && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setEditingSubmission(false);
                          setSubmitError(null);
                        }}
                        className="min-h-10 px-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)]"
                      >
                        {isHi ? "रद्द करें" : "Cancel"}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={submitting || !draftText.trim()}
                      aria-keyshortcuts="Control+Enter"
                      className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60"
                    >
                      {submitting && (
                        <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                      )}
                      <span>
                        {submitting
                          ? isHi
                            ? "जमा हो रहा है..."
                            : "Submitting..."
                          : sub
                            ? isHi
                              ? "पुनः जमा करें"
                              : "Update Submission"
                            : isHi
                              ? "असाइनमेंट जमा करें"
                              : "Submit Assignment"}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 sm:px-5 py-2.5 flex justify-end shrink-0">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-9 px-4 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)]"
            >
              {isHi ? "बंद करें" : "Close"}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
