"use client";

import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RotateCcw,
  Volume2,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import { playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import type { QuizQuestionRecord } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

export interface StudentTimedQuizResult {
  quizId: string;
  answers: (number | null)[];
  score: number;
  maxScore: number;
  earnedPoints: number;
  totalPoints: number;
  timedOut: boolean;
}

export interface StudentTimedQuizSnapshot {
  id: string;
  title: string;
  timeLimitSec: number | null;
  questions: QuizQuestionRecord[];
}

interface StudentTimedQuizModalProps {
  open: boolean;
  quiz: StudentTimedQuizSnapshot | null;
  lang: LanguageCode;
  screenReaderMode?: boolean;
  saveStatus?: "idle" | "saving" | "saved" | "error";
  saveError?: string | null;
  onRetrySave?: (result: StudentTimedQuizResult) => void;
  onSubmitResult: (result: StudentTimedQuizResult) => void | Promise<void>;
  onClose: () => void;
  onSpeakText?: (text: string) => void;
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

function getQuizOptionIndex(code: string, key: string): number {
  if (code === "Digit1" || code === "Numpad1" || key === "1") return 0;
  if (code === "Digit2" || code === "Numpad2" || key === "2") return 1;
  if (code === "Digit3" || code === "Numpad3" || key === "3") return 2;
  if (code === "Digit4" || code === "Numpad4" || key === "4") return 3;
  return -1;
}

function formatCountdown(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function computeTotals(
  questions: QuizQuestionRecord[],
  answers: (number | null)[]
): { correctCount: number; earnedPoints: number; totalPoints: number } {
  let correctCount = 0;
  let earnedPoints = 0;
  let totalPoints = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const pts = typeof q.points === "number" && q.points > 0 ? q.points : 1;
    totalPoints += pts;
    if ((answers[i] ?? null) === q.correct_index) {
      correctCount += 1;
      earnedPoints += pts;
    }
  }
  return { correctCount, earnedPoints, totalPoints };
}

function formatRemainingSpeech(sec: number, lang: LanguageCode): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  if (lang === "hi") {
    if (m > 0 && s > 0) return `शेष समय ${m} मिनट ${s} सेकंड।`;
    if (m > 0) return `शेष समय ${m} मिनट।`;
    return `शेष समय ${s} सेकंड।`;
  }
  if (m > 0 && s > 0) {
    return `${m} minute${m === 1 ? "" : "s"} and ${s} second${s === 1 ? "" : "s"} remaining.`;
  }
  if (m > 0) return `${m} minute${m === 1 ? "" : "s"} remaining.`;
  return `${s} second${s === 1 ? "" : "s"} remaining.`;
}

function formatQuestionSpeech(
  item: QuizQuestionRecord,
  idx: number,
  total: number,
  lang: LanguageCode,
  remainingSec?: number | null
): string {
  const spokenOpts = item.options.map((o, i) => `${i + 1}: ${o}`).join(". ");
  const timePart =
    typeof remainingSec === "number" && remainingSec > 0
      ? ` ${formatRemainingSpeech(remainingSec, lang)}`
      : "";
  if (lang === "hi") {
    return `प्रश्न ${idx + 1} कुल ${total} में से।${timePart} ${item.question} विकल्प: ${spokenOpts}। उत्तर देने के लिए 1 से ${item.options.length} दबाएँ, दोहराने के लिए R, या बंद करने के लिए Escape दबाएँ।`;
  }
  return `Question ${idx + 1} of ${total}.${timePart} ${item.question} Options: ${spokenOpts}. Press 1 to ${item.options.length} to answer, R to repeat, or Escape to close.`;
}

function formatResultsReviewSpeech(
  questions: QuizQuestionRecord[],
  answers: (number | null)[],
  earnedPoints: number,
  totalPoints: number,
  timedOut: boolean,
  lang: LanguageCode,
  includePrefix = true
): string {
  const pct = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
  const correctCount = questions.reduce(
    (acc, q, i) => acc + ((answers[i] ?? null) === q.correct_index ? 1 : 0),
    0
  );
  const breakdown = questions
    .map((q, i) => {
      const chosen = answers[i] ?? null;
      const isRight = chosen === q.correct_index;
      if (lang === "hi") {
        if (isRight) return `प्रश्न ${i + 1}: सही`;
        if (chosen === null) {
          return `प्रश्न ${i + 1}: अनुत्तरित, सही उत्तर ${q.options[q.correct_index]}`;
        }
        return `प्रश्न ${i + 1}: गलत, सही उत्तर ${q.options[q.correct_index]}`;
      }
      if (isRight) return `Q${i + 1}: correct`;
      if (chosen === null) {
        return `Q${i + 1}: skipped, correct is ${q.options[q.correct_index]}`;
      }
      return `Q${i + 1}: incorrect, correct is ${q.options[q.correct_index]}`;
    })
    .join(". ");

  if (lang === "hi") {
    const head = includePrefix
      ? timedOut
        ? `समय समाप्त। प्रश्नोत्तरी पूरी हुई।`
        : `प्रश्नोत्तरी पूरी हुई।`
      : "";
    return `${head} आपका स्कोर ${formatPoints(totalPoints)} में से ${formatPoints(earnedPoints)} अंक (${pct} प्रतिशत), ${questions.length} में से ${correctCount} सही। ${breakdown}। दोहराने के लिए R दबाएँ, या बंद करने के लिए Enter दबाएँ।`.trim();
  }
  const head = includePrefix
    ? timedOut
      ? `Time is up. Quiz complete.`
      : `Quiz complete.`
    : "";
  return `${head} You scored ${formatPoints(earnedPoints)} out of ${formatPoints(totalPoints)} points (${pct} percent), ${correctCount} of ${questions.length} correct. ${breakdown}. Press R to repeat, or Enter to close.`.trim();
}

function formatPoints(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function StudentTimedQuizModal({
  open,
  quiz,
  lang,
  screenReaderMode = false,
  saveStatus = "idle",
  saveError = null,
  onRetrySave,
  onSubmitResult,
  onClose,
  onSpeakText,
}: StudentTimedQuizModalProps) {
  const isHi = lang === "hi";
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const questionHeadingRef = useRef<HTMLParagraphElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Track which quiz session is currently initialized so parent polling / re-renders NEVER reset state.
  const initializedQuizIdRef = useRef<string | null>(null);
  const submittedRef = useRef(false);
  const timerIdRef = useRef<number | null>(null);
  const answersRef = useRef<(number | null)[]>([]);
  const snapshotRef = useRef<StudentTimedQuizSnapshot | null>(null);
  const lastResultRef = useRef<StudentTimedQuizResult | null>(null);
  const milestonesRef = useRef<Set<string>>(new Set());

  const onSubmitResultRef = useRef(onSubmitResult);
  const onCloseRef = useRef(onClose);
  const onSpeakTextRef = useRef(onSpeakText);
  const remainingSecRef = useRef<number | null>(null);
  const screenReaderModeRef = useRef(screenReaderMode);

  useEffect(() => {
    onSubmitResultRef.current = onSubmitResult;
    onCloseRef.current = onClose;
    onSpeakTextRef.current = onSpeakText;
    screenReaderModeRef.current = screenReaderMode;
  }, [onSubmitResult, onClose, onSpeakText, screenReaderMode]);

  const speakOrAnnounce = useCallback((text: string, priority: "polite" | "assertive" = "polite") => {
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
  }, []);

  const [snapshot, setSnapshot] = useState<StudentTimedQuizSnapshot | null>(null);
  const [qIdx, setQIdx] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [timerNotice, setTimerNotice] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    remainingSecRef.current = remainingSec;
  }, [remainingSec]);

  // Only lock background landmarks once the dialog element is actually mounted (after snapshot initializes).
  useBackgroundInert(open && Boolean(snapshot));

  const stopTimer = useCallback(() => {
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }
  }, []);

  const finalizeQuiz = useCallback(
    (wasTimedOut: boolean) => {
      if (submittedRef.current) return;
      const activeSnap = snapshotRef.current;
      if (!activeSnap || activeSnap.questions.length === 0) return;

      submittedRef.current = true;
      stopTimer();

      const paddedAnswers = activeSnap.questions.map((_, i) => answersRef.current[i] ?? null);
      const { earnedPoints, totalPoints } = computeTotals(activeSnap.questions, paddedAnswers);

      const result: StudentTimedQuizResult = {
        quizId: activeSnap.id,
        answers: paddedAnswers,
        score: earnedPoints,
        maxScore: totalPoints,
        earnedPoints,
        totalPoints,
        timedOut: wasTimedOut,
      };
      lastResultRef.current = result;

      setAnswers(paddedAnswers);
      setTimedOut(wasTimedOut);
      setIsSubmitted(true);
      setQIdx(activeSnap.questions.length);

      playEarcon("pageEnd");
      const summary = formatResultsReviewSpeech(
        activeSnap.questions,
        paddedAnswers,
        earnedPoints,
        totalPoints,
        wasTimedOut && !milestonesRef.current.has("done"),
        lang,
        true
      );
      speakOrAnnounce(summary, "polite");

      void onSubmitResultRef.current(result);
    },
    [lang, speakOrAnnounce, stopTimer]
  );

  // Initialize ONCE per quiz.id when opening. Never re-runs on new array/callback references from parent!
  const activeQuizId = open && quiz ? quiz.id : null;
  useEffect(() => {
    if (!activeQuizId || !quiz) {
      stopTimer();
      initializedQuizIdRef.current = null;
      submittedRef.current = false;
      snapshotRef.current = null;
      lastResultRef.current = null;
      return;
    }

    if (initializedQuizIdRef.current === activeQuizId) {
      return;
    }

    initializedQuizIdRef.current = activeQuizId;
    submittedRef.current = false;
    lastResultRef.current = null;
    milestonesRef.current = new Set();

    const frozenSnap: StudentTimedQuizSnapshot = {
      id: quiz.id,
      title: quiz.title,
      timeLimitSec:
        typeof quiz.timeLimitSec === "number" && quiz.timeLimitSec > 0
          ? Math.floor(quiz.timeLimitSec)
          : null,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        question: q.question,
        options: [...q.options],
        correct_index: q.correct_index,
        explanation: q.explanation || "",
        points: typeof q.points === "number" && q.points > 0 ? q.points : 1,
      })),
    };

    snapshotRef.current = frozenSnap;
    answersRef.current = frozenSnap.questions.map(() => null);

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    setSnapshot(frozenSnap);
    setQIdx(0);
    setSelected(null);
    setAnswers(frozenSnap.questions.map(() => null));
    setRemainingSec(frozenSnap.timeLimitSec);
    setTimerNotice("");
    setIsSubmitted(false);
    setTimedOut(false);

    playEarcon("askOpen");
    if (frozenSnap.questions.length > 0) {
      speakOrAnnounce(
        formatQuestionSpeech(
          frozenSnap.questions[0],
          0,
          frozenSnap.questions.length,
          lang,
          frozenSnap.timeLimitSec
        ),
        "polite"
      );
    }

    const focusTimer = window.setTimeout(() => {
      if (questionHeadingRef.current) questionHeadingRef.current.focus();
      else dialogRef.current?.focus();
    }, 30);
    return () => {
      window.clearTimeout(focusTimer);
    };
    // Intentionally depend ONLY on activeQuizId so parent refreshes never reset an active quiz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuizId]);

  // Restore focus when modal closes or unmounts
  useEffect(() => {
    if (open) return;
    const prev = previousFocusRef.current;
    if (prev && typeof prev.focus === "function" && prev !== document.body) {
      previousFocusRef.current = null;
      window.setTimeout(() => {
        if (document.body.contains(prev)) prev.focus();
      }, 0);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === "function" && prev !== document.body) {
        window.setTimeout(() => {
          if (document.body.contains(prev)) prev.focus();
        }, 0);
      }
    };
  }, []);

  // Escape handler at window level so Escape always closes cleanly
  useEffect(() => {
    if (!open) return;
    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        stopTimer();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);
    return () => window.removeEventListener("keydown", onWinEscape, true);
  }, [open, stopTimer]);

  const prevSaveStatusRef = useRef<string>("idle");
  useEffect(() => {
    const prev = prevSaveStatusRef.current;
    prevSaveStatusRef.current = saveStatus;
    if (prev !== "error" && saveStatus === "error") {
      const failText =
        saveError ||
        (isHi
          ? "अंक सहेज नहीं पाए। पुनः प्रयास करने के लिए R दबाएँ।"
          : "Could not save score. Press R to retry.");
      playAlertClip("quiz_save_failed", lang, {
        earcon: "error",
        srText: failText,
        screenReaderMode,
      });
    } else if (prev !== "saved" && saveStatus === "saved") {
      speakOrAnnounce(
        isHi ? "स्कोर सफलतापूर्वक दर्ज हो गया।" : "Score saved to teacher gradebook.",
        "polite"
      );
    }
  }, [isHi, lang, saveError, saveStatus, screenReaderMode, speakOrAnnounce]);

  // Countdown timer — runs only while open, has time limit, and NOT submitted.
  const hasTimer = Boolean(open && snapshot && snapshot.timeLimitSec && !isSubmitted);
  useEffect(() => {
    if (!hasTimer || !snapshot || !snapshot.timeLimitSec) {
      stopTimer();
      return;
    }

    const total = snapshot.timeLimitSec;
    const halfPoint = Math.floor(total / 2);

    stopTimer();
    const id = window.setInterval(() => {
      if (submittedRef.current) {
        stopTimer();
        return;
      }
      setRemainingSec((prev) => {
        if (prev === null || submittedRef.current) return prev;
        const next = prev - 1;
        if (next <= 0) {
          stopTimer();
          if (!milestonesRef.current.has("done")) {
            milestonesRef.current.add("done");
            const msg = isHi
              ? "समय समाप्त हो गया। उत्तर जमा किए जा रहे हैं।"
              : "Time is up. Submitting your answers.";
            setTimerNotice(msg);
            playAlertClip("quiz_time_up", lang, {
              earcon: "pageEnd",
              srText: msg,
              screenReaderMode,
            });
          }
          window.setTimeout(() => finalizeQuiz(true), 0);
          return 0;
        }
        if (halfPoint > 15 && next === halfPoint && !milestonesRef.current.has("half")) {
          milestonesRef.current.add("half");
          setTimerNotice(isHi ? "आधा समय बचा है।" : "Halfway through the quiz timer.");
        } else if (total > 60 && next === 60 && !milestonesRef.current.has("60s")) {
          milestonesRef.current.add("60s");
          const msg = isHi ? "एक मिनट शेष है।" : "1 minute remaining.";
          setTimerNotice(msg);
          playAlertClip("quiz_1m_left", lang, {
            earcon: "tick",
            srText: msg,
            screenReaderMode,
          });
        } else if (next === 15 && !milestonesRef.current.has("15s")) {
          milestonesRef.current.add("15s");
          const msg = isHi ? "15 सेकंड शेष हैं।" : "15 seconds remaining.";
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
    timerIdRef.current = id;

    return () => {
      stopTimer();
    };
  }, [hasTimer, snapshot, isHi, lang, screenReaderMode, finalizeQuiz, stopTimer]);

  if (!open || !snapshot) return null;

  const questions = snapshot.questions;
  const current = !isSubmitted ? questions[qIdx] ?? null : null;
  const { earnedPoints, totalPoints, correctCount } = computeTotals(questions, answers);

  const handleClose = () => {
    stopTimer();
    onCloseRef.current();
  };

  const repeatCurrentQuestion = () => {
    if (!current) return;
    speakOrAnnounce(
      formatQuestionSpeech(current, qIdx, questions.length, lang, remainingSecRef.current),
      "polite"
    );
  };

  const replayResultsSummary = () => {
    const summary = formatResultsReviewSpeech(
      questions,
      answers,
      earnedPoints,
      totalPoints,
      timedOut,
      lang,
      false
    );
    speakOrAnnounce(summary, "polite");
  };

  const pickOption = (optIdx: number) => {
    if (!current || selected !== null || submittedRef.current) return;
    answersRef.current[qIdx] = optIdx;
    setAnswers([...answersRef.current]);
    setSelected(optIdx);

    const hasNext = qIdx + 1 < questions.length;
    const nextHint = hasNext
      ? isHi
        ? " अगले प्रश्न के लिए Enter दबाएँ।"
        : " Press Enter for next."
      : isHi
        ? " स्कोर देखने के लिए Enter दबाएँ।"
        : " Press Enter to see score.";

    const correct = optIdx === current.correct_index;
    if (correct) {
      playEarcon("correct");
      speakOrAnnounce(
        (isHi
          ? `सही उत्तर! ${current.explanation}`
          : `Correct! ${current.explanation}`) + nextHint,
        "polite"
      );
    } else {
      playEarcon("wrong");
      speakOrAnnounce(
        (isHi
          ? `यह सही नहीं है। सही उत्तर विकल्प ${current.correct_index + 1} है: ${current.options[current.correct_index]}। ${current.explanation}`
          : `Not quite. The right answer is option ${current.correct_index + 1}: ${current.options[current.correct_index]}. ${current.explanation}`) + nextHint,
        "polite"
      );
    }
  };

  const advance = () => {
    if (submittedRef.current) return;
    const nextIdx = qIdx + 1;
    if (nextIdx >= questions.length) {
      finalizeQuiz(false);
      return;
    }
    setSelected(null);
    setQIdx(nextIdx);
    speakOrAnnounce(
      formatQuestionSpeech(
        questions[nextIdx],
        nextIdx,
        questions.length,
        lang,
        remainingSecRef.current
      ),
      "polite"
    );
    window.setTimeout(() => {
      questionHeadingRef.current?.focus();
    }, 20);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-[var(--backdrop)] flex items-center justify-center p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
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
            handleClose();
            return;
          }
          if (
            isSubmitted &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            (e.key === "r" || e.key === "R")
          ) {
            e.preventDefault();
            if (saveStatus === "error" && onRetrySave && lastResultRef.current) {
              speakOrAnnounce(
                isHi ? "स्कोर पुनः सहेजा जा रहा है।" : "Retrying save.",
                "polite"
              );
              onRetrySave(lastResultRef.current);
            } else {
              replayResultsSummary();
            }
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
          if (e.key === "Enter") {
            if (isSubmitted) {
              // Avoid accidental close if Enter is pressed on a focused Retry button
              if (
                document.activeElement instanceof HTMLButtonElement &&
                document.activeElement.dataset.quizAction === "retry"
              ) {
                return;
              }
              e.preventDefault();
              handleClose();
            } else if (selected !== null) {
              e.preventDefault();
              advance();
            }
          }
        }}
        className="w-full max-w-[660px] max-h-[90vh] flex flex-col border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] lms-surface overflow-hidden"
      >
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2 id={titleId} className="text-base font-bold truncate">
              {snapshot.title}
            </h2>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
              {isHi ? "शिक्षक प्रश्नोत्तरी" : "Teacher Quiz"}
            </span>
            {remainingSec !== null && !isSubmitted && (
              <span
                aria-label={
                  isHi
                    ? `शेष समय ${formatCountdown(remainingSec)}`
                    : `Time remaining ${formatCountdown(remainingSec)}`
                }
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold mono-data border shrink-0 ${
                  remainingSec <= 15
                    ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
                }`}
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                {formatCountdown(remainingSec)}
              </span>
            )}
            {isSubmitted && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold mono-data border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] shrink-0">
                <CheckCircle2 className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                {isHi ? "जमा किया गया" : "Completed"}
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
            onClick={handleClose}
            aria-label={isHi ? "प्रश्नोत्तरी बंद करें" : "Close quiz"}
            className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 flex flex-col gap-4">
          {!isSubmitted && current && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="mono-data text-xs font-bold text-[var(--ink-secondary)]">
                  {isHi
                    ? `प्रश्न ${qIdx + 1} / ${questions.length} · उत्तर के लिए 1–${current.options.length} दबाएँ`
                    : `Question ${qIdx + 1} of ${questions.length} · Press 1–${current.options.length} to answer`}
                </p>
                <button
                  type="button"
                  onClick={repeatCurrentQuestion}
                  aria-keyshortcuts="r"
                  aria-label={isHi ? "प्रश्न दोहराएँ (R)" : "Repeat question (R)"}
                  className="min-h-8 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isHi ? "दोहराएँ (R)" : "Repeat (R)"}</span>
                </button>
              </div>

              <p
                ref={questionHeadingRef}
                tabIndex={-1}
                className="text-base font-bold leading-snug outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                {current.question}
              </p>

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
                      <span className="flex-1 min-w-0 break-words">{opt}</span>
                      {showState && isRight && (
                        <CheckCircle2
                          className="w-4 h-4 text-[var(--accent)] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {showState && isPicked && !isRight && (
                        <XCircle
                          className="w-4 h-4 text-[var(--danger-ink)] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {selected !== null && (
                <div
                  aria-live="polite"
                  className="border-[1.5px] border-l-[4px] border-[var(--border-strong)] border-l-[var(--accent)] bg-[var(--bg-plate)] p-3 flex flex-col gap-2"
                >
                  <p className="text-xs font-bold mono-data text-[var(--accent)]">
                    {selected === current.correct_index
                      ? isHi
                        ? `सही उत्तर (+${formatPoints(current.points)} अंक)`
                        : `Correct (+${formatPoints(current.points)} pt${current.points === 1 ? "" : "s"})`
                      : isHi
                        ? `सही उत्तर: विकल्प ${current.correct_index + 1}`
                        : `Correct answer: Option ${current.correct_index + 1}`}
                  </p>
                  {current.explanation && (
                    <p className="text-sm leading-relaxed">{current.explanation}</p>
                  )}
                  <button
                    type="button"
                    onClick={advance}
                    className="self-start min-h-9 px-3.5 py-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold"
                  >
                    {qIdx + 1 < questions.length
                      ? isHi
                        ? "अगला प्रश्न (Enter)"
                        : "Next Question (Enter)"
                      : isHi
                        ? "स्कोर देखें (Enter)"
                        : "See Score (Enter)"}
                  </button>
                </div>
              )}
            </>
          )}

          {isSubmitted && (
            <div aria-live="polite" className="flex flex-col gap-4">
              <div className="p-4 lms-control border-[1.5px] border-[var(--accent)] bg-[var(--accent-soft)] space-y-1.5">
                {timedOut && (
                  <p className="text-xs font-bold text-[var(--danger-ink)]">
                    {isHi ? "समय समाप्त हो गया था।" : "Time ran out — your answers were submitted."}
                  </p>
                )}
                <p className="text-2xl font-bold tracking-tight mono-data">
                  {formatPoints(earnedPoints)} / {formatPoints(totalPoints)}{" "}
                  {isHi ? "अंक" : "pts"}
                </p>
                <p className="text-xs font-semibold text-[var(--ink-secondary)]">
                  {isHi
                    ? `${questions.length} में से ${correctCount} प्रश्न सही`
                    : `${correctCount} of ${questions.length} questions correct (${
                        totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0
                      }%)`}
                </p>
              </div>

              {saveStatus === "saving" && (
                <p className="text-xs font-semibold text-[var(--ink-secondary)]">
                  {isHi ? "आपका स्कोर सहेजा जा रहा है..." : "Saving your score to your class..."}
                </p>
              )}

              {saveStatus === "saved" && (
                <p className="text-xs font-bold text-[var(--accent)] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isHi ? "स्कोर सफलतापूर्वक दर्ज हो गया।" : "Score saved to teacher gradebook."}
                  </span>
                </p>
              )}

              {saveStatus === "error" && (
                <div
                  role="alert"
                  className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {saveError ||
                        (isHi
                          ? "स्कोर सर्वर पर सहेजा नहीं जा सका।"
                          : "Could not save score to server.")}
                    </span>
                  </span>
                  {onRetrySave && lastResultRef.current && (
                    <button
                      type="button"
                      data-quiz-action="retry"
                      aria-keyshortcuts="r"
                      onClick={() => {
                        if (lastResultRef.current) {
                          speakOrAnnounce(
                            isHi ? "स्कोर पुनः सहेजा जा रहा है।" : "Retrying save.",
                            "polite"
                          );
                          onRetrySave(lastResultRef.current);
                        }
                      }}
                      className="min-h-8 px-2.5 lms-control border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isHi ? "पुनः सहेजें (R)" : "Retry Save (R)"}</span>
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <h3 className="text-sm font-bold">
                  {isHi ? "प्रश्न-दर-प्रश्न समीक्षा" : "Question Breakdown"}
                </h3>
                <ol className="space-y-2.5">
                  {questions.map((q, idx) => {
                    const chosen = answers[idx] ?? null;
                    const isRight = chosen === q.correct_index;
                    const pts = typeof q.points === "number" && q.points > 0 ? q.points : 1;
                    return (
                      <li
                        key={q.id || idx}
                        className={`p-3 lms-control border-[1.5px] space-y-1.5 text-xs ${
                          isRight
                            ? "border-[var(--accent)] bg-[var(--bg-canvas)]"
                            : "border-[var(--danger-border)] bg-[var(--danger-bg)]"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <span className="font-bold text-sm text-[var(--ink-primary)] flex-1 min-w-0">
                            {idx + 1}. {q.question}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-bold mono-data shrink-0 ${
                              isRight ? "text-[var(--accent)]" : "text-[var(--danger-ink)]"
                            }`}
                          >
                            {isRight ? (
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {isRight ? formatPoints(pts) : "0"} / {formatPoints(pts)}{" "}
                              {isHi ? "अंक" : "pts"}
                            </span>
                          </span>
                        </div>

                        <p className="text-[var(--ink-primary)]">
                          <span className="font-bold">
                            {isHi ? "आपका उत्तर:" : "Your answer:"}
                          </span>{" "}
                          {chosen !== null && q.options[chosen] !== undefined
                            ? q.options[chosen]
                            : isHi
                              ? "उत्तर नहीं दिया गया"
                              : "Not answered"}
                        </p>

                        {!isRight && (
                          <p className="text-[var(--ink-primary)]">
                            <span className="font-bold">
                              {isHi ? "सही उत्तर:" : "Correct answer:"}
                            </span>{" "}
                            {q.options[q.correct_index]}
                          </p>
                        )}

                        {q.explanation && (
                          <p className="text-[var(--ink-secondary)] leading-relaxed">
                            {q.explanation}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>

              <div className="pt-1 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  aria-keyshortcuts="r"
                  onClick={replayResultsSummary}
                  className="min-h-10 px-4 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isHi ? "परिणाम सुनें (R)" : "Read Results (R)"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-10 px-5 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold"
                >
                  {isHi ? "बंद करें" : "Close"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
