"use client";

import {
  Check,
  Copy,
  Hand,
  Link2,
  Loader2,
  Radio,
  Send,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useBackgroundInert } from "@/components/SrAnnouncer";
import {
  type PushedQuiz,
  type RoomRole,
  type RoomTally,
  sanitizeRoomCode,
  isValidRoomCode,
} from "@/lib/classroomSync";
import type { CustomQuizRecord } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

export type ClassroomConnectionStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";

interface ClassroomModalProps {
  open: boolean;
  lang: LanguageCode;
  screenReaderMode?: boolean;
  onSpeakText?: (text: string) => void;
  edition?: "teacher" | "student" | "both";
  role: RoomRole | null;
  roomCode: string | null;
  joinUrl: string | null;
  lanEnabled: boolean;
  connectionStatus: ClassroomConnectionStatus;
  tally: RoomTally;
  activePushedQuiz: PushedQuiz | null;
  hasMoreQueuedQuizQuestions: boolean;
  isBusy: boolean;
  isPushingQuiz: boolean;
  canPushQuiz: boolean;
  errorMessage: string | null;
  initialJoinCode?: string;
  studentFollowing: boolean;
  studentHasBufferedUpdate: boolean;
  onClose: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onPushQuiz: () => void;
  savedQuizzes?: CustomQuizRecord[];
  onPushCustomQuiz?: (quiz: CustomQuizRecord) => void;
  onClearRepeatRequests: () => void;
  onEndRoom: () => void;
  onLeaveRoom: () => void;
  onToggleStudentFollowing: () => void;
  onRequestRepeat: () => void;
  onClearError: () => void;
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

export function ClassroomModal({
  open,
  lang,
  screenReaderMode = false,
  onSpeakText,
  edition = "both",
  role,
  roomCode,
  joinUrl,
  lanEnabled,
  connectionStatus,
  tally,
  activePushedQuiz,
  hasMoreQueuedQuizQuestions,
  isBusy,
  isPushingQuiz,
  canPushQuiz,
  errorMessage,
  initialJoinCode = "",
  studentFollowing,
  studentHasBufferedUpdate,
  onClose,
  onCreateRoom,
  onJoinRoom,
  onPushQuiz,
  savedQuizzes = [],
  onPushCustomQuiz,
  onClearRepeatRequests,
  onEndRoom,
  onLeaveRoom,
  onToggleStudentFollowing,
  onRequestRepeat,
  onClearError,
}: ClassroomModalProps) {
  const isHi = lang === "hi";
  const titleId = useId();
  const descId = useId();
  const codeInputId = useId();
  const codeErrorId = useId();

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const onSpeakTextRef = useRef(onSpeakText);
  onSpeakTextRef.current = onSpeakText;

  const speakIfVoice = useCallback(
    (msg: string) => {
      if (!screenReaderMode && onSpeakTextRef.current) {
        onSpeakTextRef.current(msg);
      }
    },
    [screenReaderMode]
  );

  const [joinCode, setJoinCode] = useState(() => sanitizeRoomCode(initialJoinCode));
  const [localError, setLocalError] = useState<string | null>(null);
  const [selectedCustomQuizId, setSelectedCustomQuizId] = useState<string>("");
  const [copiedTarget, setCopiedTarget] = useState<"code" | "link" | null>(null);
  const [feedback, setFeedback] = useState<string>("");

  useBackgroundInert(open);

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(sanitizeRoomCode(initialJoinCode));
    }
  }, [initialJoinCode]);

  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    setLocalError(null);
    setCopiedTarget(null);
    setFeedback("");

    const focusTimer = window.setTimeout(() => {
      if (!role && initialJoinCode && codeInputRef.current) {
        codeInputRef.current.focus();
      } else if (headingRef.current) {
        headingRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    }, 30);
    speakIfVoice(
      isHi
        ? role && roomCode
          ? `कक्षा सिंक। कमरा ${roomCode}।`
          : "कक्षा सिंक संवाद खुला।"
        : role && roomCode
          ? `Classroom sync. Room ${roomCode}.`
          : "Classroom sync dialog opened."
    );

    const onWinEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onWinEscape, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onWinEscape, true);
      const restore = previouslyFocusedRef.current;
      if (restore && typeof restore.focus === "function" && document.body.contains(restore)) {
        restore.focus();
      }
    };
  }, [open, onClose, role, initialJoinCode]);

  const copyText = useCallback(
    async (value: string, target: "code" | "link") => {
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
        } catch {
          // ignore
        }
        document.body.removeChild(ta);
      }
      setCopiedTarget(target);
      const copyMsg =
        target === "code"
          ? isHi
            ? `कमरा कोड ${value} कॉपी किया गया।`
            : `Room code ${value} copied.`
          : isHi
            ? "जुड़ने का लिंक कॉपी किया गया।"
            : "Join link copied.";
      setFeedback(copyMsg);
      speakIfVoice(copyMsg);
      window.setTimeout(() => {
        setCopiedTarget((cur) => (cur === target ? null : cur));
      }, 2200);
    },
    [isHi, speakIfVoice]
  );

  if (!open) return null;

  const combinedError = localError || errorMessage;
  const answered = tally.quiz_answered_count;
  const totalStudents = tally.student_count;
  const correctPct = answered > 0 ? Math.round((tally.quiz_correct_count / answered) * 100) : 0;

  const statusLabel =
    connectionStatus === "open"
      ? isHi
        ? "लाइव"
        : "Live"
      : connectionStatus === "reconnecting"
        ? isHi
          ? "पुनः जुड़ रहा है…"
          : "Reconnecting…"
        : connectionStatus === "connecting"
          ? isHi
            ? "जुड़ रहा है…"
            : "Connecting…"
          : isHi
            ? "बंद"
            : "Offline";

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeRoomCode(joinCode);
    if (!isValidRoomCode(cleaned)) {
      const msg = isHi
        ? "कृपया 4 अंकों का मान्य कमरा कोड दर्ज करें।"
        : "Please enter a valid 4-digit room code.";
      setLocalError(msg);
      speakIfVoice(msg);
      codeInputRef.current?.focus();
      return;
    }
    setLocalError(null);
    onClearError();
    onJoinRoom(cleaned);
  };

  return (
    <div
      className="fixed inset-0 z-[110] bg-[var(--backdrop)] flex items-center justify-center p-3 sm:p-4"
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
        aria-describedby={descId}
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
          if (role === "student" && roomCode && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            const k = e.key.toLowerCase();
            if (k === "f") {
              e.preventDefault();
              onToggleStudentFollowing();
              return;
            }
            if (k === "l") {
              e.preventDefault();
              onLeaveRoom();
              return;
            }
          }
        }}
        className="w-full max-w-[600px] max-h-[90vh] overflow-y-auto border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] rounded-lg"
      >
        {/* Header */}
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Users className="w-5 h-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <h2
              ref={headingRef}
              tabIndex={-1}
              id={titleId}
              className="text-base sm:text-lg font-bold leading-tight outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {isHi ? "कक्षा सिंक" : "Classroom Sync"}
            </h2>
            {role && roomCode && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs font-bold mono-data">
                <Radio
                  className="w-3 h-3 shrink-0"
                  style={{
                    color:
                      connectionStatus === "open" ? "var(--accent)" : "var(--warn-border)",
                  }}
                  aria-hidden="true"
                />
                <span>{statusLabel}</span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isHi ? "कक्षा सिंक बंद करें" : "Close Classroom Sync"}
            className="min-w-9 min-h-9 w-9 h-9 rounded inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <p id={descId} className="text-sm text-[var(--ink-secondary)] leading-relaxed">
            {isHi
              ? "छात्र बिना किसी खाते के 4 अंकों के कोड से जुड़ते हैं। प्रत्येक छात्र की अपनी थीम, भाषा, आवाज़ और स्क्रीन-रीडर सेटिंग सुरक्षित रहती है।"
              : "Students join with a 4-digit code — no accounts or student data stored. Every student keeps their own theme, language, TTS voice, and NVDA/JAWS settings."}
          </p>

          {/* Error banner */}
          {combinedError && (
            <div
              id={codeErrorId}
              role="alert"
              className="rounded border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] px-3 py-2.5 text-sm font-bold"
            >
              {combinedError}
            </div>
          )}

          {/* Polite status feedback */}
          <output aria-live="polite" className="sr-only">
            {feedback}
          </output>

          {/* STATE 1: Not yet in a room */}
          {!role && (
            <div
              className={
                edition === "student"
                  ? "grid grid-cols-1 max-w-sm mx-auto gap-4"
                  : "grid grid-cols-1 sm:grid-cols-2 gap-4"
              }
            >
              {/* Host as Teacher */}
              {edition !== "student" && (
              <section
                aria-label={isHi ? "शिक्षक के रूप में कक्षा शुरू करें" : "Host as Teacher"}
                className="rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] p-4 flex flex-col justify-between gap-3 min-w-0"
              >
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                    {isHi ? "शिक्षक के रूप में होस्ट करें" : "Host as Teacher"}
                  </h3>
                  <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                    {isHi
                      ? "एक नया 4 अंकों का कमरा बनाएँ। आपका पृष्ठ, चित्र, निर्देशित भ्रमण, गणित ट्री और प्रश्नोत्तरी छात्रों तक स्वतः सिंक होंगी।"
                      : "Create a 4-digit room. Your page, diagram, Guided Tour step, Math Tree node, and quizzes sync live to students."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    onClearError();
                    onCreateRoom();
                  }}
                  disabled={isBusy}
                  className="w-full min-h-10 px-3 py-2 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold hover:opacity-90 disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {isBusy && <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />}
                  <span>{isHi ? "कमरा बनाएँ" : "Start Classroom Room"}</span>
                </button>
              </section>
              )}

              {/* Join as Student */}
              <section
                aria-label={isHi ? "छात्र के रूप में जुड़ें" : "Join as Student"}
                className="rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-3 min-w-0"
              >
                <form onSubmit={handleJoinSubmit} className="space-y-3" noValidate>
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                      {isHi ? "छात्र के रूप में जुड़ें" : "Join as Student"}
                    </h3>
                    <label
                      htmlFor={codeInputId}
                      className="block text-xs text-[var(--ink-secondary)]"
                    >
                      {isHi ? "4 अंकों का कमरा कोड दर्ज करें" : "Enter 4-digit room code"}
                    </label>
                  </div>
                  <input
                    ref={codeInputRef}
                    id={codeInputId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={4}
                    placeholder="4829"
                    value={joinCode}
                    aria-invalid={Boolean(combinedError)}
                    aria-describedby={combinedError ? codeErrorId : undefined}
                    onChange={(e) => {
                      const next = sanitizeRoomCode(e.target.value);
                      setJoinCode(next);
                      if (localError) setLocalError(null);
                      if (errorMessage) onClearError();
                    }}
                    className="w-full min-h-11 px-3 py-2 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xl font-bold tracking-[0.25em] text-center"
                  />
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="w-full min-h-10 px-3 py-2 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-chrome)] text-[var(--ink-primary)] text-sm font-bold hover:bg-[var(--accent-soft)] disabled:opacity-60 inline-flex items-center justify-center gap-2"
                  >
                    {isBusy && <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />}
                    <span>{isHi ? "कमरे से जुड़ें" : "Join Room"}</span>
                  </button>
                </form>
              </section>
            </div>
          )}

          {/* STATE 2: Hosting as Teacher */}
          {role === "teacher" && roomCode && (
            <div className="space-y-4">
              {/* Big code + copy actions */}
              <div className="rounded-lg border-2 border-[var(--border-strong)] bg-[var(--bg-plate)] p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold mono-data uppercase tracking-wider text-[var(--ink-secondary)]">
                      {isHi ? "कमरा कोड" : "Room Code"}
                    </div>
                    <div
                      aria-label={
                        isHi
                          ? `कमरा कोड ${roomCode.split("").join(" ")}`
                          : `Room code ${roomCode.split("").join(" ")}`
                      }
                      className="mono-data text-4xl sm:text-5xl font-bold tracking-[0.18em] text-[var(--accent)] mt-0.5 select-all"
                    >
                      {roomCode}
                    </div>
                  </div>
                  <div className="rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-center min-w-[110px]">
                    <div className="mono-data text-2xl font-bold text-[var(--ink-primary)]">
                      {totalStudents}
                    </div>
                    <div className="text-xs font-bold text-[var(--ink-secondary)]">
                      {isHi ? "जुड़े छात्र" : totalStudents === 1 ? "Student" : "Students"}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(roomCode, "code")}
                    className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5"
                  >
                    {copiedTarget === "code" ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {copiedTarget === "code"
                        ? isHi
                          ? "कॉपी हुआ"
                          : "Copied"
                        : isHi
                          ? "कोड कॉपी करें"
                          : "Copy Code"}
                    </span>
                  </button>
                  {joinUrl && (
                    <button
                      type="button"
                      onClick={() => void copyText(joinUrl, "link")}
                      className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5"
                    >
                      {copiedTarget === "link" ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {copiedTarget === "link"
                          ? isHi
                            ? "लिंक कॉपी हुआ"
                            : "Link Copied"
                          : isHi
                            ? "जुड़ने का लिंक कॉपी करें"
                            : "Copy Join Link"}
                      </span>
                    </button>
                  )}
                </div>

                {joinUrl && (
                  <p className="text-xs mono-data text-[var(--ink-secondary)] break-all">
                    {lanEnabled
                      ? isHi
                        ? `LAN लिंक: ${joinUrl}`
                        : `LAN join link: ${joinUrl}`
                      : isHi
                        ? `स्थानीय लिंक: ${joinUrl} (अन्य उपकरणों के लिए --lan के साथ शुरू करें)`
                        : `Local link: ${joinUrl} (launch with --lan for other classroom devices)`}
                  </p>
                )}
              </div>

              {/* Repeat Requests alert */}
              {tally.repeat_requests > 0 && (
                <output
                  aria-live="polite"
                  className="rounded-lg border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 w-full"
                >
                  <div className="flex items-center gap-2 text-sm font-bold">
                    <Hand className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isHi
                        ? `दोहराने का अनुरोध: ${tally.repeat_requests}`
                        : `Repeat Requests: ${tally.repeat_requests}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onClearRepeatRequests}
                    className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--warn-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)]"
                  >
                    {isHi ? "हटाएँ" : "Clear"}
                  </button>
                </output>
              )}

              {/* Push Quiz + Anonymous Tally */}
              <section
                aria-label={isHi ? "कक्षा में प्रश्नोत्तरी भेजें" : "Push Quiz to Class"}
                className="rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                    {isHi ? "कक्षा प्रश्नोत्तरी" : "Class Quiz"}
                  </h3>
                  <button
                    type="button"
                    onClick={onPushQuiz}
                    disabled={isPushingQuiz || !canPushQuiz}
                    className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90 disabled:opacity-55 inline-flex items-center gap-1.5"
                  >
                    {isPushingQuiz ? (
                      <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {hasMoreQueuedQuizQuestions
                        ? isHi
                          ? "अगला प्रश्न भेजें"
                          : "Push Next Question"
                        : isHi
                          ? "कक्षा को क्विज़ भेजें"
                          : "Push Quiz to Class"}
                    </span>
                  </button>
                </div>

                {!canPushQuiz && (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {isHi
                      ? "प्रश्नोत्तरी बनाने और भेजने के लिए पहले रीडर में कोई अध्याय पृष्ठ खोलें।"
                      : "Open a chapter page in the Reader to generate and push a quiz."}
                  </p>
                )}

                {savedQuizzes.length > 0 && onPushCustomQuiz && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <select
                      aria-label={isHi ? "सहेजी गई प्रश्नोत्तरी चुनें" : "Select saved custom quiz"}
                      value={selectedCustomQuizId || savedQuizzes[0]?.id || ""}
                      onChange={(e) => setSelectedCustomQuizId(e.target.value)}
                      className="flex-1 min-w-[160px] min-h-9 px-2.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs font-semibold"
                    >
                      {savedQuizzes.map((qz) => (
                        <option key={qz.id} value={qz.id}>
                          {qz.title} ({qz.questions.length} Q)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const target =
                          savedQuizzes.find((qz) => qz.id === (selectedCustomQuizId || savedQuizzes[0]?.id)) ?? null;
                        if (target) onPushCustomQuiz(target);
                      }}
                      className="min-h-9 px-3 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--accent-soft)]"
                    >
                      {isHi ? "चयनित क्विज़ भेजें" : "Push Saved Quiz"}
                    </button>
                  </div>
                )}

                {activePushedQuiz && (
                  <div className="rounded border border-[var(--border-muted)] bg-[var(--bg-plate)] p-3 space-y-2">
                    <p className="text-xs font-bold text-[var(--ink-primary)]">
                      {activePushedQuiz.question}
                    </p>
                    <p
                      aria-live="polite"
                      className="text-xs font-bold mono-data text-[var(--accent)]"
                    >
                      {isHi
                        ? `उत्तर दिया: ${answered}/${totalStudents} · ${correctPct}% सही`
                        : `Answered: ${answered}/${totalStudents} · ${correctPct}% correct`}
                    </p>
                  </div>
                )}
              </section>

              {/* Footer actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-muted)]">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-9 px-3.5 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)]"
                >
                  {isHi ? "पठन जारी रखें" : "Keep Teaching"}
                </button>
                <button
                  type="button"
                  onClick={onEndRoom}
                  className="min-h-9 px-3.5 py-1.5 rounded-lg border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-bold mono-data hover:opacity-90"
                >
                  {isHi ? "कमरा समाप्त करें" : "End Room"}
                </button>
              </div>
            </div>
          )}

          {/* STATE 3: Joined as Student */}
          {role === "student" && roomCode && (
            <div className="space-y-4">
              <div className="rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold mono-data text-[var(--ink-primary)]">
                    {isHi ? `कमरा ${roomCode}` : `Room ${roomCode}`}
                  </span>
                  <span className="text-xs font-bold mono-data text-[var(--accent)]">
                    {studentFollowing
                      ? isHi
                        ? "शिक्षक का अनुसरण कर रहे हैं"
                        : "Following Teacher"
                      : isHi
                        ? "स्वतंत्र रूप से खोज रहे हैं"
                        : "Exploring Independently"}
                  </span>
                </div>
                {!studentFollowing && studentHasBufferedUpdate && (
                  <p className="text-xs font-bold text-[var(--warn-ink)] bg-[var(--warn-bg)] border border-[var(--warn-border)] rounded px-2.5 py-1.5">
                    {isHi
                      ? "शिक्षक आगे बढ़ गए हैं। नवीनतम पृष्ठ पर जाने के लिए फिर सिंक करें।"
                      : "Teacher moved ahead. Re-Sync to jump to the latest position."}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleStudentFollowing}
                  aria-keyshortcuts="Alt+F"
                  className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90"
                >
                  {studentFollowing
                    ? isHi
                      ? "स्वतंत्र रूप से खोजें"
                      : "Explore Independently"
                    : isHi
                      ? "शिक्षक से फिर सिंक करें"
                      : "Re-Sync to Teacher"}
                </button>
                <button
                  type="button"
                  onClick={onRequestRepeat}
                  className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)]"
                >
                  {isHi ? "दोहराने का अनुरोध करें" : "Request Repeat"}
                </button>
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  aria-keyshortcuts="Alt+L"
                  className="min-h-9 px-3 py-1.5 rounded-lg border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-bold mono-data hover:opacity-90"
                >
                  {isHi ? "कमरा छोड़ें" : "Leave Room"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
