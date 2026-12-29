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
import { useEffect, useRef, useState } from "react";
import type { ClassroomConnectionStatus } from "@/components/ClassroomModal";
import type { LiveDoubtItem } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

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
  onToggleRaiseHand?: () => void;
  onToggleMic?: () => void;
  onToggleTeacherMute?: () => void;
  onClearAudioError?: () => void;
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
  compactMode?: boolean;
}

function formatRecordingDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function ClassroomStudentBar({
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
  onToggleRaiseHand,
  onToggleMic,
  onToggleTeacherMute,
  onClearAudioError,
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
  compactMode = false,
}: ClassroomStudentBarProps) {
  const isHi = lang === "hi";
  const [repeatSent, setRepeatSent] = useState(false);
  const [doubtsOpen, setDoubtsOpen] = useState(false);
  const [latestReplyToast, setLatestReplyToast] = useState<LiveDoubtItem | null>(null);
  const seenAnsweredKeysRef = useRef<Set<string>>(new Set());

  const answeredDoubtsCount = liveDoubts.filter((d) => d.status === "answered").length;

  useEffect(() => {
    for (const d of liveDoubts) {
      if (d.status !== "answered") continue;
      const key = `${d.id}:${d.reply_text ?? ""}`;
      if (!seenAnsweredKeysRef.current.has(key)) {
        seenAnsweredKeysRef.current.add(key);
        setLatestReplyToast(d);
      }
    }
  }, [liveDoubts]);

  const handleRepeat = () => {
    onRequestRepeat();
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
            <span className="lms-pill px-2 py-0.5 text-[11px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] truncate max-w-[190px]">
              {activeSectionTitle}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {audioBlocked && onUnlockAudio && (
            <button
              type="button"
              onClick={onUnlockAudio}
              className="min-h-8 px-3 py-1 rounded border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? "शिक्षक ऑडियो चालू करें" : "Enable Teacher Audio"}</span>
            </button>
          )}

          {onToggleTeacherMute && (
            <button
              type="button"
              onClick={onToggleTeacherMute}
              aria-pressed={teacherMutedLocally}
              aria-keyshortcuts="Control+Shift+M"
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
              title={
                isHi
                  ? "हाथ उठाएँ या नीचे करें (Alt+H)"
                  : "Raise or lower hand (Alt+H)"
              }
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                handRaised
                  ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <Hand className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{handRaised ? (isHi ? "हाथ नीचे" : "Lower Hand") : isHi ? "हाथ उठाएँ" : "Raise Hand"}</span>
            </button>
          )}

          {micAllowed && onToggleMic && (
            <button
              type="button"
              onClick={onToggleMic}
              aria-pressed={micOn}
              aria-keyshortcuts="Alt+M"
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
              aria-label={
                repeatSent
                  ? isHi
                    ? "अनुरोध भेजा गया"
                    : "Sent repeat request to teacher"
                  : isHi
                    ? "दोहराने का अनुरोध शिक्षक को भेजें"
                    : "Request Repeat from teacher"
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
              title={
                isHi
                  ? "ऑटो-रिकॉर्ड कक्षा नोट्स चालू/बंद करें (Alt+N)"
                  : "Toggle auto-record class notes (Alt+N)"
              }
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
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
              <span>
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
            </button>
          )}

          {onSaveNoteNow && (autoRecordNotes || isRecordingNotes || notesSaving || !compactMode) && (
            <button
              type="button"
              disabled={notesSaving}
              onClick={onSaveNoteNow}
              aria-keyshortcuts="Alt+S"
              title={
                isHi
                  ? "वर्तमान कक्षा नोट तुरंत सहेजें (Alt+S)"
                  : "Save current class note now (Alt+S)"
              }
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {notesSaving ? (isHi ? "सहेज रहे..." : "Saving...") : isHi ? "नोट सहेजें" : "Save Note"}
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
              type="button"
              onClick={() => setDoubtsOpen((prev) => !prev)}
              aria-expanded={doubtsOpen}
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
            title={
              isHi
                ? "लाइव कक्षा छोड़ें (Alt+L)"
                : "Leave live class (Alt+L)"
            }
            className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--danger-bg)] hover:text-[var(--danger-ink)] hover:border-[var(--danger-border)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isHi ? "छोड़ें" : "Leave Room"}</span>
          </button>
        </div>
      </div>

      {latestReplyToast && !doubtsOpen && (
        <output
          aria-live="assertive"
          className="max-w-[1600px] mx-auto mt-1.5 px-3 py-2 lms-surface border-[1.5px] border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-[var(--accent)]">
                {isHi ? "शिक्षक ने आपके प्रश्न का उत्तर दिया:" : "Teacher replied to your doubt:"}
              </p>
              <p className="text-[var(--ink-secondary)] truncate">{latestReplyToast.question_text}</p>
              <p className="font-semibold text-[var(--ink-primary)] break-words">
                {latestReplyToast.reply_text?.trim()
                  ? latestReplyToast.reply_text
                  : isHi
                    ? "उत्तरित चिह्नित किया गया।"
                    : "Marked as answered."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {latestReplyToast.reply_text?.trim() && onSpeakText && (
              <button
                type="button"
                onClick={() => onSpeakText(latestReplyToast.reply_text!)}
                className="min-h-7 px-2.5 lms-control border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-bold inline-flex items-center gap-1"
              >
                <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "सुनें" : "Read Aloud"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setDoubtsOpen(true)}
              className="min-h-7 px-2.5 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold"
            >
              {isHi ? "सभी देखें" : "View All"}
            </button>
            <button
              type="button"
              onClick={() => setLatestReplyToast(null)}
              aria-label={isHi ? "उत्तर सूचना बंद करें" : "Dismiss reply notice"}
              className="min-w-7 min-h-7 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </output>
      )}

      {doubtsOpen && (
        <div className="max-w-[1600px] mx-auto mt-2 p-3 lms-card bg-[var(--bg-surface)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold mono-data uppercase">
              {isHi
                ? `लाइव प्रश्न व शिक्षक के उत्तर (${answeredDoubtsCount}/${liveDoubts.length})`
                : `Live Doubts & Teacher Replies (${answeredDoubtsCount}/${liveDoubts.length})`}
            </h3>
            <button
              type="button"
              onClick={() => setDoubtsOpen(false)}
              aria-label={isHi ? "प्रश्न पैनल बंद करें" : "Close live doubts drawer"}
              className="p-0.5"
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
              {liveDoubts.map((d) => (
                <li
                  key={d.id}
                  className="p-2.5 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5 text-xs"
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
        </div>
      )}

      {/* Dedicated polite live region: announces sync updates ONLY while following */}
      {audioError && (
        <div
          role="alert"
          className="max-w-[1600px] mx-auto mt-1.5 px-2.5 py-1 lms-surface border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{audioError}</span>
          {onClearAudioError && (
            <button type="button" onClick={onClearAudioError} aria-label="Dismiss audio alert" className="p-0.5">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <output aria-live="polite" className="sr-only">
        {notesStatus || (following ? liveAnnouncement : "")}
      </output>
    </section>
  );
}
