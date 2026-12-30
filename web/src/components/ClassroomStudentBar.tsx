"use client";

import {
  AlertCircle,
  Check,
  CheckCircle2,
  Compass,
  Hand,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import type { ClassroomConnectionStatus } from "@/components/ClassroomModal";
import { playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import type { LiveDoubtItem } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

export interface ClassroomStudentBarHandle {
  readLatestReply: () => boolean;
  toggleDoubts: () => boolean;
  dismissReplyBanner: () => boolean;
  handleEscape: () => boolean;
}

interface ClassroomStudentBarProps {
  roomCode: string;
  lang: LanguageCode;
  connectionStatus: ClassroomConnectionStatus;
  following: boolean;
  hasBufferedUpdate: boolean;
  hasActiveQuiz: boolean;
  liveAnnouncement: string;
  onToggleFollowing: () => void;
  onRequestRepeat: () => void;
  onOpenPushedQuiz: () => void;
  onLeaveRoom: () => void;
  handRaised?: boolean;
  micAllowed?: boolean;
  micOn?: boolean;
  teacherMutedLocally?: boolean;
  activeSectionTitle?: string | null;
  audioError?: string | null;
  syncError?: string | null;
  onToggleRaiseHand?: () => void;
  onToggleMic?: () => void;
  onToggleTeacherMute?: () => void;
  onClearAudioError?: () => void;
  onClearSyncError?: () => void;
  audioBlocked?: boolean;
  onUnlockAudio?: () => void;
  remoteAudioActive?: boolean;
  connectionState?: string | null;
  autoRecordNotes?: boolean;
  isRecordingNotes?: boolean;
  notesSaving?: boolean;
  recordingElapsedSec?: number;
  notesStatus?: string;
  notesSaveResult?: { ok: boolean; message: string; at: number } | null;
  onToggleAutoRecordNotes?: () => void;
  onSaveNoteNow?: () => void;
  liveDoubts?: LiveDoubtItem[];
  onSpeakText?: (text: string) => void;
  screenReaderMode?: boolean;
  compactMode?: boolean;
}

function formatRecordingDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export const ClassroomStudentBar = forwardRef<
  ClassroomStudentBarHandle,
  ClassroomStudentBarProps
>(function ClassroomStudentBar(
  {
    roomCode,
    lang,
    connectionStatus,
    following,
    hasBufferedUpdate,
    hasActiveQuiz,
    liveAnnouncement,
    onToggleFollowing,
    onRequestRepeat,
    onOpenPushedQuiz,
    onLeaveRoom,
    handRaised = false,
    micAllowed = false,
    micOn = false,
    teacherMutedLocally = false,
    activeSectionTitle = null,
    audioError = null,
    syncError = null,
    onToggleRaiseHand,
    onToggleMic,
    onToggleTeacherMute,
    onClearAudioError,
    onClearSyncError,
    audioBlocked = false,
    onUnlockAudio,
    remoteAudioActive = false,
    connectionState = null,
    autoRecordNotes = false,
    isRecordingNotes = false,
    notesSaving = false,
    recordingElapsedSec = 0,
    notesStatus = "",
    notesSaveResult = null,
    onToggleAutoRecordNotes,
    onSaveNoteNow,
    liveDoubts = [],
    onSpeakText,
    screenReaderMode = false,
    compactMode = false,
  },
  ref
) {
  const isHi = lang === "hi";
  const [repeatSent, setRepeatSent] = useState(false);
  const [doubtsOpen, setDoubtsOpen] = useState(false);
  const [latestReplyToast, setLatestReplyToast] = useState<LiveDoubtItem | null>(null);
  const [replyToastFocused, setReplyToastFocused] = useState(false);
  const seenAnsweredKeysRef = useRef<Set<string>>(new Set());
  const latestAnsweredRef = useRef<LiveDoubtItem | null>(null);
  const replyCycleIdxRef = useRef<number>(0);
  const lastSyncErrorSpokenRef = useRef<string | null>(null);
  const lastAudioErrorSpokenRef = useRef<string | null>(null);
  const lastNoteErrorAtRef = useRef<number | null>(null);
  const doubtsTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const doubtsPanelRef = useRef<HTMLDivElement | null>(null);
  const doubtItemRefs = useRef<Array<HTMLLIElement | null>>([]);
  const prevFocusBeforeDoubtsRef = useRef<HTMLElement | null>(null);
  const prevDoubtsOpenRef = useRef(false);

  const answeredDoubtsCount = liveDoubts.filter((d) => d.status === "answered").length;

  const speakOrAnnounce = useCallback(
    (msg: string, priority: "polite" | "assertive" = "polite") => {
      if (!screenReaderMode && onSpeakText) {
        onSpeakText(msg);
      } else {
        announceToScreenReader(msg, priority);
      }
    },
    [onSpeakText, screenReaderMode]
  );

  // Auto-collapse reply toast into the highlighted Doubts (N) pill after 12s,
  // pausing while focus is inside the toast so keyboard/SR users aren't cut off.
  useEffect(() => {
    if (!latestReplyToast || replyToastFocused) return;
    const t = window.setTimeout(() => {
      setLatestReplyToast((cur) => (cur?.id === latestReplyToast.id ? null : cur));
    }, 12_000);
    return () => window.clearTimeout(t);
  }, [latestReplyToast, replyToastFocused]);

  const restoreFocusAfterDismiss = useCallback(() => {
    window.setTimeout(() => {
      const target =
        doubtsTriggerBtnRef.current && document.body.contains(doubtsTriggerBtnRef.current)
          ? doubtsTriggerBtnRef.current
          : document.getElementById("reader-main");
      (target as HTMLElement | null)?.focus({ preventScroll: true });
    }, 0);
  }, []);

  useEffect(() => {
    let newestAnswered: LiveDoubtItem | null = null;
    for (const d of liveDoubts) {
      if (d.status !== "answered") continue;
      latestAnsweredRef.current = d;
      const key = `${d.id}:${d.reply_text ?? ""}`;
      if (!seenAnsweredKeysRef.current.has(key)) {
        seenAnsweredKeysRef.current.add(key);
        newestAnswered = d;
      }
    }
    if (newestAnswered) {
      setLatestReplyToast(newestAnswered);
      replyCycleIdxRef.current = 0;
      playAlertClip("live_doubt_reply", lang, {
        earcon: "teacherReply",
        screenReaderMode,
      });
    }
  }, [lang, liveDoubts, screenReaderMode]);

  const lastNoteSuccessAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (notesSaveResult?.ok && notesSaveResult.at !== lastNoteSuccessAtRef.current) {
      lastNoteSuccessAtRef.current = notesSaveResult.at;
      playEarcon("success");
    } else if (
      notesSaveResult &&
      !notesSaveResult.ok &&
      notesSaveResult.at !== lastNoteErrorAtRef.current
    ) {
      lastNoteErrorAtRef.current = notesSaveResult.at;
      playEarcon("error");
      speakOrAnnounce(notesSaveResult.message, "assertive");
    }
  }, [notesSaveResult, speakOrAnnounce]);

  useEffect(() => {
    if (!syncError) {
      lastSyncErrorSpokenRef.current = null;
      return;
    }
    if (lastSyncErrorSpokenRef.current === syncError) return;
    lastSyncErrorSpokenRef.current = syncError;
    playEarcon("error");
    speakOrAnnounce(syncError, "assertive");
  }, [speakOrAnnounce, syncError]);

  useEffect(() => {
    if (!audioError) {
      lastAudioErrorSpokenRef.current = null;
      return;
    }
    if (lastAudioErrorSpokenRef.current === audioError) return;
    lastAudioErrorSpokenRef.current = audioError;
    playEarcon("error");
    speakOrAnnounce(audioError, "assertive");
  }, [audioError, speakOrAnnounce]);

  const formatDoubtSpeech = useCallback(
    (d: LiveDoubtItem, idx: number, total: number) => {
      if (d.status === "answered") {
        const reply = d.reply_text?.trim()
          ? d.reply_text.trim()
          : isHi
            ? "शिक्षक ने इसे उत्तरित चिह्नित किया।"
            : "Marked as answered by teacher.";
        return isHi
          ? `प्रश्न ${idx + 1} / ${total}, उत्तरित। प्रश्न: ${d.question_text}. शिक्षक का उत्तर: ${reply}`
          : `Doubt ${idx + 1} of ${total}, answered. Question: ${d.question_text}. Teacher reply: ${reply}`;
      }
      return isHi
        ? `प्रश्न ${idx + 1} / ${total}, शिक्षक की प्रतीक्षा में। प्रश्न: ${d.question_text}`
        : `Doubt ${idx + 1} of ${total}, waiting for teacher. Question: ${d.question_text}`;
    },
    [isHi]
  );

  useEffect(() => {
    const wasOpen = prevDoubtsOpenRef.current;
    prevDoubtsOpenRef.current = doubtsOpen;
    if (!wasOpen && doubtsOpen) {
      const timer = window.setTimeout(() => {
        const firstItem = doubtItemRefs.current[0];
        if (firstItem && document.body.contains(firstItem)) {
          firstItem.focus({ preventScroll: true });
          return;
        }
        const panel = doubtsPanelRef.current;
        panel?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
      }, 20);
      return () => window.clearTimeout(timer);
    }
    if (wasOpen && !doubtsOpen) {
      const target =
        prevFocusBeforeDoubtsRef.current &&
        document.body.contains(prevFocusBeforeDoubtsRef.current)
          ? prevFocusBeforeDoubtsRef.current
          : doubtsTriggerBtnRef.current;
      prevFocusBeforeDoubtsRef.current = null;
      if (target) {
        window.setTimeout(() => target.focus({ preventScroll: true }), 0);
      }
    }
  }, [doubtsOpen]);

  const toggleDoubtsPanel = useCallback(() => {
    setDoubtsOpen((prev) => {
      const next = !prev;
      if (next) {
        const active = document.activeElement;
        prevFocusBeforeDoubtsRef.current =
          active instanceof HTMLElement && active !== document.body ? active : null;
        playEarcon("toggleOn");
        const msg = isHi
          ? `${liveDoubts.length} प्रश्न, ${answeredDoubtsCount} उत्तरित। तीर कुंजियों से बदलें, सुनने के लिए Enter दबाएँ।`
          : `${liveDoubts.length} doubts, ${answeredDoubtsCount} answered. Arrows to browse, Enter to read.`;
        speakOrAnnounce(msg, "polite");
      } else {
        playEarcon("toggleOff");
        speakOrAnnounce(
          isHi ? "प्रश्न पैनल बंद किया गया।" : "Doubts drawer closed.",
          "polite"
        );
      }
      return next;
    });
    return true;
  }, [answeredDoubtsCount, isHi, liveDoubts.length, speakOrAnnounce]);

  const readLatestReply = useCallback(() => {
    // Newest -> oldest order across all answered replies so repeated Alt+R cycles through them.
    const answeredNewestFirst = liveDoubts.filter((d) => d.status === "answered").slice().reverse();
    if (answeredNewestFirst.length === 0) {
      const fallback = latestReplyToast ?? latestAnsweredRef.current;
      if (!fallback) {
        playEarcon("toggleOff");
        speakOrAnnounce(
          isHi ? "अभी शिक्षक का कोई उत्तर नहीं है।" : "No teacher reply yet.",
          "polite"
        );
        return false;
      }
      const fallbackText = fallback.reply_text?.trim()
        ? fallback.reply_text.trim()
        : isHi
          ? "शिक्षक ने इसे उत्तरित चिह्नित किया।"
          : "Marked as answered by teacher.";
      speakOrAnnounce(fallbackText, "polite");
      return true;
    }
    const idx = replyCycleIdxRef.current % answeredNewestFirst.length;
    const target = answeredNewestFirst[idx];
    replyCycleIdxRef.current = (idx + 1) % answeredNewestFirst.length;
    const replyBody = target.reply_text?.trim()
      ? target.reply_text.trim()
      : isHi
        ? "शिक्षक ने इसे उत्तरित चिह्नित किया।"
        : "Marked as answered by teacher.";
    const text =
      answeredNewestFirst.length > 1
        ? isHi
          ? `उत्तर ${idx + 1} / ${answeredNewestFirst.length}: ${replyBody}`
          : `Reply ${idx + 1} of ${answeredNewestFirst.length}: ${replyBody}`
        : replyBody;
    speakOrAnnounce(text, "polite");
    return true;
  }, [isHi, latestReplyToast, liveDoubts, speakOrAnnounce]);

  const dismissReplyBanner = useCallback(() => {
    if (!latestReplyToast) return false;
    setLatestReplyToast(null);
    setReplyToastFocused(false);
    playEarcon("toggleOff");
    speakOrAnnounce(
      isHi ? "उत्तर सूचना बंद की गई।" : "Reply notice dismissed.",
      "polite"
    );
    return true;
  }, [isHi, latestReplyToast, speakOrAnnounce]);

  const handleEscape = useCallback(() => {
    if (doubtsOpen) {
      setDoubtsOpen(false);
      playEarcon("toggleOff");
      speakOrAnnounce(
        isHi ? "प्रश्न पैनल बंद किया गया।" : "Doubts drawer closed.",
        "polite"
      );
      return true;
    }
    if (latestReplyToast) {
      setLatestReplyToast(null);
      setReplyToastFocused(false);
      playEarcon("toggleOff");
      speakOrAnnounce(
        isHi ? "उत्तर सूचना बंद की गई।" : "Reply notice dismissed.",
        "polite"
      );
      return true;
    }
    if (syncError && onClearSyncError) {
      onClearSyncError();
      playEarcon("toggleOff");
      speakOrAnnounce(
        isHi ? "सिंक त्रुटि बंद की गई।" : "Sync error dismissed.",
        "polite"
      );
      restoreFocusAfterDismiss();
      return true;
    }
    if (audioError && onClearAudioError) {
      onClearAudioError();
      playEarcon("toggleOff");
      speakOrAnnounce(
        isHi ? "ऑडियो सूचना बंद की गई।" : "Audio alert dismissed.",
        "polite"
      );
      restoreFocusAfterDismiss();
      return true;
    }
    return false;
  }, [
    audioError,
    doubtsOpen,
    isHi,
    latestReplyToast,
    onClearAudioError,
    onClearSyncError,
    restoreFocusAfterDismiss,
    speakOrAnnounce,
    syncError,
  ]);

  useImperativeHandle(
    ref,
    () => ({
      readLatestReply,
      toggleDoubts: toggleDoubtsPanel,
      dismissReplyBanner,
      handleEscape,
    }),
    [dismissReplyBanner, handleEscape, readLatestReply, toggleDoubtsPanel]
  );

  const handleRepeat = () => {
    onRequestRepeat();
    playEarcon("success");
    setRepeatSent(true);
    window.setTimeout(() => setRepeatSent(false), 2400);
  };

  const modeText =
    connectionStatus === "reconnecting"
      ? isHi
        ? "पुनः जुड़ रहा है…"
        : "Reconnecting…"
      : following
        ? isHi
          ? "शिक्षक का अनुसरण"
          : "Following Teacher"
        : isHi
          ? "स्वतंत्र अन्वेषण"
          : "Exploring Independently";

  const audioStatusLabel = teacherMutedLocally
    ? isHi
      ? "म्यूट"
      : "Muted"
    : audioBlocked
      ? isHi
        ? "ऑडियो अवरुद्ध"
        : "Audio Blocked"
      : remoteAudioActive
        ? isHi
          ? "शिक्षक बोल रहे हैं"
          : "Teacher Speaking"
        : connectionState === "connected" || connectionStatus === "open"
          ? isHi
            ? "सुन रहे हैं"
            : "Listening"
          : isHi
            ? "जुड़ रहा है…"
            : "Connecting…";

  return (
    <section
      aria-label={
        isHi
          ? `कक्षा सिंक स्थिति — कमरा ${roomCode}`
          : `Classroom Sync status — Room ${roomCode}`
      }
      className="shrink-0 w-full border-b-[1.5px] border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink-primary)] px-3 sm:px-5 py-1.5"
    >
      <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold mono-data whitespace-nowrap shrink-0">
            <Radio
              className="w-3.5 h-3.5 shrink-0"
              style={{
                color:
                  connectionStatus === "open" ? "var(--accent)" : "var(--warn-border)",
              }}
              aria-hidden="true"
            />
            <span>
              {isHi
                ? `कमरा ${roomCode} · ${modeText}`
                : `Room ${roomCode} · ${modeText}`}
            </span>
          </span>
          <span
            className={`lms-pill px-2 py-0.5 text-[11px] font-bold mono-data inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border ${
              audioBlocked
                ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                : remoteAudioActive && !teacherMutedLocally
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]"
            }`}
          >
            {remoteAudioActive && !teacherMutedLocally && !audioBlocked && (
              <span aria-hidden="true" className="inline-block w-1.5 h-1.5 rounded-full bg-current" />
            )}
            <span>{audioStatusLabel}</span>
          </span>
          {activeSectionTitle && (
            <span className="hidden lg:inline-flex lms-pill px-2 py-0.5 text-[11px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] truncate max-w-[190px]">
              {activeSectionTitle}
            </span>
          )}
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 xl:gap-1.5 min-w-0">
          {audioBlocked && onUnlockAudio && (
            <button
              type="button"
              onClick={onUnlockAudio}
              aria-keyshortcuts="Alt+U"
              aria-label={isHi ? "शिक्षक ऑडियो चालू करें (Alt+U)" : "Enable Teacher Audio (Alt+U)"}
              title={isHi ? "शिक्षक ऑडियो चालू करें (Alt+U)" : "Enable Teacher Audio (Alt+U)"}
              className="min-h-8 px-2 xl:px-3 py-1 rounded border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">{isHi ? "शिक्षक ऑडियो चालू करें" : "Enable Teacher Audio"}</span>
              <span className="xl:hidden">{isHi ? "ऑडियो चालू" : "Enable Audio"}</span>
            </button>
          )}

          {onToggleTeacherMute && (
            <button
              type="button"
              onClick={onToggleTeacherMute}
              aria-pressed={teacherMutedLocally}
              aria-keyshortcuts="Control+Shift+M"
              aria-label={
                teacherMutedLocally
                  ? isHi
                    ? "शिक्षक ऑडियो अनम्यूट करें (Ctrl+Shift+M)"
                    : "Unmute teacher audio (Ctrl+Shift+M)"
                  : isHi
                    ? "शिक्षक ऑडियो म्यूट करें (Ctrl+Shift+M)"
                    : "Mute teacher audio (Ctrl+Shift+M)"
              }
              title={
                isHi
                  ? "शिक्षक ऑडियो म्यूट/अनम्यूट करें (Ctrl+Shift+M)"
                  : "Mute or unmute teacher locally (Ctrl+Shift+M)"
              }
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              {teacherMutedLocally ? (
                <VolumeX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{teacherMutedLocally ? (isHi ? "अनम्यूट" : "Unmute") : isHi ? "ऑडियो" : "Audio"}</span>
            </button>
          )}

          {onToggleRaiseHand && (
            <button
              type="button"
              onClick={onToggleRaiseHand}
              aria-pressed={handRaised}
              aria-keyshortcuts="Alt+H"
              aria-label={
                handRaised
                  ? isHi
                    ? "हाथ नीचे करें (Alt+H)"
                    : "Lower Hand (Alt+H)"
                  : isHi
                    ? "हाथ उठाएँ (Alt+H)"
                    : "Raise Hand (Alt+H)"
              }
              title={
                isHi
                  ? "हाथ उठाएँ या नीचे करें (Alt+H)"
                  : "Raise or lower hand (Alt+H)"
              }
              className={`min-h-8 px-2 xl:px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                handRaised
                  ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <Hand className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">{handRaised ? (isHi ? "हाथ नीचे" : "Lower Hand") : isHi ? "हाथ उठाएँ" : "Raise Hand"}</span>
              <span className="xl:hidden">{handRaised ? (isHi ? "नीचे" : "Lower") : isHi ? "हाथ" : "Hand"}</span>
            </button>
          )}

          {micAllowed && onToggleMic && (
            <button
              type="button"
              onClick={onToggleMic}
              aria-pressed={micOn}
              aria-keyshortcuts="Alt+M"
              aria-label={
                micOn
                  ? isHi
                    ? "माइक बंद करें (Alt+M)"
                    : "Mute Microphone (Alt+M)"
                  : isHi
                    ? "माइक खोलें (Alt+M)"
                    : "Unmute Microphone (Alt+M)"
              }
              title={
                isHi
                  ? "अपना माइक चालू या बंद करें (Alt+M)"
                  : "Toggle your microphone (Alt+M)"
              }
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                micOn
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)]"
              }`}
            >
              {micOn ? <Mic className="w-3.5 h-3.5" aria-hidden="true" /> : <MicOff className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{micOn ? (isHi ? "माइक चालू" : "Mic On") : isHi ? "माइक खोलें" : "Unmute Mic"}</span>
            </button>
          )}
          {!following && hasBufferedUpdate ? (
            <button
              type="button"
              onClick={onToggleFollowing}
              aria-keyshortcuts="Alt+F"
              title={
                isHi
                  ? "शिक्षक से फिर सिंक करें (Alt+F)"
                  : "Re-sync to teacher (Alt+F)"
              }
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isHi ? "शिक्षक आगे बढ़े — फिर सिंक करें" : "Teacher moved — Re-Sync"}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleFollowing}
              aria-pressed={!following}
              aria-keyshortcuts="Alt+F"
              title={
                isHi
                  ? "शिक्षक का अनुसरण या स्वतंत्र अन्वेषण बदलें (Alt+F)"
                  : "Toggle following teacher or exploring independently (Alt+F)"
              }
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] text-xs font-bold mono-data inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                following
                  ? "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  : "bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90"
              }`}
            >
              {following ? (
                <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {following
                  ? compactMode
                    ? isHi
                      ? "स्वतंत्र मोड"
                      : "Explore"
                    : isHi
                      ? "स्वतंत्र रूप से खोजें"
                      : "Explore Independently"
                  : compactMode
                    ? isHi
                      ? "सिंक करें"
                      : "Follow"
                    : isHi
                      ? "शिक्षक से फिर सिंक करें"
                      : "Re-Sync to Teacher"}
              </span>
            </button>
          )}

          {hasActiveQuiz && (
            <button
              type="button"
              onClick={onOpenPushedQuiz}
              aria-keyshortcuts="Alt+Q"
              title={
                isHi
                  ? "लाइव शिक्षक क्विज़ खोलें (Alt+Q)"
                  : "Open live teacher quiz (Alt+Q)"
              }
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? "शिक्षक क्विज़ खोलें" : "Open Quiz"}</span>
            </button>
          )}

          {!compactMode && (
            <button
              type="button"
              onClick={handleRepeat}
              aria-keyshortcuts="Alt+P"
              aria-label={
                repeatSent
                  ? isHi
                    ? "अनुरोध भेजा गया"
                    : "Sent repeat request to teacher"
                  : isHi
                    ? "दोहराने का अनुरोध शिक्षक को भेजें (Alt+P)"
                    : "Request Repeat from teacher (Alt+P)"
              }
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {repeatSent ? (
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Hand className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {repeatSent
                  ? isHi
                    ? "अनुरोध भेजा"
                    : "Sent"
                  : isHi
                    ? "दोहराने का अनुरोध"
                    : "Request Repeat"}
              </span>
            </button>
          )}

          {onToggleAutoRecordNotes && (
            <button
              type="button"
              onClick={onToggleAutoRecordNotes}
              aria-pressed={autoRecordNotes}
              aria-keyshortcuts="Alt+N"
              aria-label={
                autoRecordNotes
                  ? isRecordingNotes
                    ? isHi
                      ? `रिकॉर्डिंग ${formatRecordingDuration(recordingElapsedSec)} (Alt+N)`
                      : `REC ${formatRecordingDuration(recordingElapsedSec)} (Alt+N)`
                    : isHi
                      ? "रिकॉर्डिंग प्रतीक्षा (Alt+N)"
                      : "Recording Armed (Alt+N)"
                  : isHi
                    ? "ऑटो-रिकॉर्ड नोट्स (Alt+N)"
                    : "Auto-Record Notes (Alt+N)"
              }
              title={
                isHi
                  ? "ऑटो-रिकॉर्ड कक्षा नोट्स चालू/बंद करें (Alt+N)"
                  : "Toggle auto-record class notes (Alt+N)"
              }
              className={`min-h-8 px-2 xl:px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                autoRecordNotes
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              {isRecordingNotes && (
                <span
                  aria-hidden="true"
                  className="inline-block w-2 h-2 rounded-full bg-current motion-safe:animate-pulse shrink-0"
                />
              )}
              <span className="hidden xl:inline">
                {autoRecordNotes
                  ? isRecordingNotes
                    ? isHi
                      ? `रिकॉर्डिंग ${formatRecordingDuration(recordingElapsedSec)}`
                      : `REC ${formatRecordingDuration(recordingElapsedSec)}`
                    : isHi
                      ? "रिकॉर्डिंग प्रतीक्षा"
                      : "Recording Armed"
                  : isHi
                    ? "ऑटो-रिकॉर्ड नोट्स"
                    : "Auto-Record Notes"}
              </span>
              <span className="xl:hidden">
                {autoRecordNotes
                  ? isRecordingNotes
                    ? formatRecordingDuration(recordingElapsedSec)
                    : isHi
                      ? "प्रतीक्षा"
                      : "Armed"
                  : isHi
                    ? "रिकॉर्ड"
                    : "Record"}
              </span>
            </button>
          )}

          {onSaveNoteNow && (autoRecordNotes || isRecordingNotes || notesSaving || !compactMode) && (
            <button
              type="button"
              disabled={notesSaving}
              onClick={onSaveNoteNow}
              aria-keyshortcuts="Alt+S"
              aria-label={notesSaving ? (isHi ? "नोट सहेज रहे हैं" : "Saving note") : isHi ? "नोट सहेजें (Alt+S)" : "Save Note (Alt+S)"}
              title={
                isHi
                  ? "वर्तमान कक्षा नोट तुरंत सहेजें (Alt+S)"
                  : "Save current class note now (Alt+S)"
              }
              className="min-h-8 px-2 xl:px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <span className="hidden xl:inline">{notesSaving ? (isHi ? "सहेज रहे..." : "Saving...") : isHi ? "नोट सहेजें" : "Save Note"}</span>
              <span className="xl:hidden">{notesSaving ? (isHi ? "..." : "...") : isHi ? "सहेजें" : "Save"}</span>
            </button>
          )}

          {notesSaveResult && (
            <output
              aria-live="polite"
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold inline-flex items-center gap-1.5 max-w-[260px] ${
                notesSaveResult.ok
                  ? "border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
                  : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
              }`}
            >
              {notesSaveResult.ok ? (
                <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{notesSaveResult.message}</span>
            </output>
          )}

          {liveDoubts.length > 0 && (
            <button
              ref={doubtsTriggerBtnRef}
              type="button"
              onClick={toggleDoubtsPanel}
              aria-expanded={doubtsOpen}
              aria-keyshortcuts="Alt+D"
              aria-label={
                isHi
                  ? `लाइव प्रश्न (${liveDoubts.length}, ${answeredDoubtsCount} उत्तरित) — Alt+D`
                  : `Live Doubts (${liveDoubts.length}, ${answeredDoubtsCount} answered) — Alt+D`
              }
              title={
                isHi
                  ? "लाइव प्रश्न पैनल खोलें या बंद करें (Alt+D)"
                  : "Toggle live doubts drawer (Alt+D)"
              }
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                answeredDoubtsCount > 0
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isHi ? `प्रश्न (${liveDoubts.length})` : `Doubts (${liveDoubts.length})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            aria-keyshortcuts="Alt+L"
            aria-label={isHi ? "लाइव कक्षा छोड़ें (Alt+L)" : "Leave Room (Alt+L)"}
            title={
              isHi
                ? "लाइव कक्षा छोड़ें (Alt+L)"
                : "Leave live class (Alt+L)"
            }
            className="min-h-8 px-2 xl:px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--danger-bg)] hover:text-[var(--danger-ink)] hover:border-[var(--danger-border)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">{isHi ? "छोड़ें" : "Leave Room"}</span>
            <span className="xl:hidden">{isHi ? "छोड़ें" : "Leave"}</span>
          </button>
        </div>
      </div>

      {latestReplyToast && !doubtsOpen && (
        <section
          aria-label={isHi ? "शिक्षक का नया उत्तर" : "New teacher reply"}
          onFocusCapture={() => setReplyToastFocused(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setReplyToastFocused(false);
            }
          }}
          className="max-w-[1600px] mx-auto mt-1.5 px-3 py-1.5 lms-surface border-2 border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs flex items-center justify-between gap-2 shadow-md"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <p className="min-w-0 truncate">
              <strong className="text-[var(--accent)]">
                {isHi ? "शिक्षक उत्तर: " : "Reply: "}
              </strong>
              <span className="font-semibold text-[var(--ink-primary)]">
                {latestReplyToast.reply_text?.trim()
                  ? latestReplyToast.reply_text
                  : isHi
                    ? "उत्तरित चिह्नित किया गया।"
                    : "Marked as answered."}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {latestReplyToast.reply_text?.trim() && onSpeakText && (
              <button
                type="button"
                aria-keyshortcuts="Alt+R"
                onClick={() => onSpeakText(latestReplyToast.reply_text!)}
                className="min-h-7 px-2.5 lms-control border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-bold inline-flex items-center gap-1"
              >
                <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "सुनें (Alt+R)" : "Read Aloud (Alt+R)"}</span>
              </button>
            )}
            <button
              type="button"
              aria-keyshortcuts="Alt+D"
              onClick={() => {
                const active = document.activeElement;
                prevFocusBeforeDoubtsRef.current =
                  active instanceof HTMLElement && active !== document.body ? active : null;
                setDoubtsOpen(true);
                playEarcon("toggleOn");
              }}
              className="min-h-7 px-2.5 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold"
            >
              {isHi ? "सभी देखें (Alt+D)" : "View All (Alt+D)"}
            </button>
            <button
              type="button"
              aria-keyshortcuts="Escape"
              onClick={() => {
                setLatestReplyToast(null);
                playEarcon("toggleOff");
              }}
              aria-label={isHi ? "उत्तर सूचना बंद करें (Escape)" : "Dismiss reply notice (Escape)"}
              className="min-w-7 min-h-7 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {doubtsOpen && (
        <section
          ref={doubtsPanelRef as unknown as React.RefObject<HTMLElement>}
          aria-label={isHi ? "लाइव प्रश्न व शिक्षक के उत्तर" : "Live Doubts & Teacher Replies"}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDoubtsOpen(false);
              playEarcon("toggleOff");
            }
          }}
          className="max-w-[1600px] mx-auto mt-2 p-3 lms-card bg-[var(--bg-surface)] space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold mono-data uppercase">
              {isHi
                ? `लाइव प्रश्न व शिक्षक के उत्तर (${answeredDoubtsCount}/${liveDoubts.length})`
                : `Live Doubts & Teacher Replies (${answeredDoubtsCount}/${liveDoubts.length})`}
            </h3>
            <button
              type="button"
              aria-keyshortcuts="Escape"
              onClick={() => {
                setDoubtsOpen(false);
                playEarcon("toggleOff");
              }}
              aria-label={isHi ? "प्रश्न पैनल बंद करें" : "Close live doubts drawer"}
              className="min-w-7 min-h-7 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {liveDoubts.length === 0 ? (
            <p className="text-xs text-[var(--ink-secondary)]">
              {isHi ? "अभी कोई लाइव प्रश्न नहीं है।" : "No live doubts yet."}
            </p>
          ) : (
            <ul className="space-y-2 max-h-60 overflow-y-auto">
              {liveDoubts.map((d, idx) => (
                <li
                  key={d.id}
                  ref={(el) => {
                    doubtItemRefs.current[idx] = el;
                  }}
                  tabIndex={0}
                  aria-label={formatDoubtSpeech(d, idx, liveDoubts.length)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      const next = (idx + 1) % liveDoubts.length;
                      doubtItemRefs.current[next]?.focus({ preventScroll: true });
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      const prev = (idx - 1 + liveDoubts.length) % liveDoubts.length;
                      doubtItemRefs.current[prev]?.focus({ preventScroll: true });
                    } else if (e.key === "Home") {
                      e.preventDefault();
                      doubtItemRefs.current[0]?.focus({ preventScroll: true });
                    } else if (e.key === "End") {
                      e.preventDefault();
                      doubtItemRefs.current[liveDoubts.length - 1]?.focus({ preventScroll: true });
                    } else if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      speakOrAnnounce(formatDoubtSpeech(d, idx, liveDoubts.length), "polite");
                    }
                  }}
                  className="p-2.5 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--ink-primary)] break-words">
                      {d.question_text}
                    </span>
                    <span
                      className={`lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border ${
                        d.status === "answered"
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]"
                      }`}
                    >
                      {d.status === "answered"
                        ? isHi
                          ? "उत्तरित"
                          : "Answered"
                        : isHi
                          ? "शिक्षक की प्रतीक्षा"
                          : "Waiting"}
                    </span>
                  </div>
                  {d.status === "answered" && (
                    <div className="p-2 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[var(--accent)]">
                          {isHi ? "शिक्षक का उत्तर:" : "Teacher Reply:"}
                        </span>
                        {d.reply_text?.trim() && onSpeakText && (
                          <button
                            type="button"
                            onClick={() => onSpeakText(d.reply_text!)}
                            className="min-h-7 px-2 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Volume2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{isHi ? "सुनें" : "Read Aloud"}</span>
                          </button>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--ink-primary)] break-words">
                        {d.reply_text?.trim()
                          ? d.reply_text
                          : isHi
                            ? "शिक्षक ने इसे उत्तरित चिह्नित किया।"
                            : "Marked as answered by teacher."}
                      </p>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Dedicated polite live region: announces sync updates ONLY while following */}
      {syncError && (
        <div
          role="alert"
          className="max-w-[1600px] mx-auto mt-1.5 px-2.5 py-1 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{syncError}</span>
          {onClearSyncError && (
            <button
              type="button"
              onClick={() => {
                onClearSyncError();
                restoreFocusAfterDismiss();
              }}
              aria-keyshortcuts="Escape"
              aria-label={isHi ? "सिंक त्रुटि बंद करें (Escape)" : "Dismiss sync error (Escape)"}
              className="min-w-7 min-h-7 inline-flex items-center justify-center lms-control border border-[var(--danger-border)] hover:opacity-80 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {audioError && (
        <div
          role="alert"
          className="max-w-[1600px] mx-auto mt-1.5 px-2.5 py-1 lms-surface border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{audioError}</span>
          {onClearAudioError && (
            <button
              type="button"
              onClick={() => {
                onClearAudioError();
                restoreFocusAfterDismiss();
              }}
              aria-keyshortcuts="Escape"
              aria-label={isHi ? "ऑडियो सूचना बंद करें (Escape)" : "Dismiss audio alert (Escape)"}
              className="min-w-7 min-h-7 inline-flex items-center justify-center lms-control border border-[var(--warn-border)] hover:opacity-80 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <output aria-live="polite" className="sr-only">
        {notesSaveResult ? "" : notesStatus || (following ? liveAnnouncement : "")}
      </output>
    </section>
  );
});
