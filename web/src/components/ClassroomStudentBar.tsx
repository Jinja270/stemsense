"use client";

import {
  Check,
  Compass,
  Hand,
  LogOut,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useState } from "react";
import type { ClassroomConnectionStatus } from "@/components/ClassroomModal";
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
  autoRecordNotes?: boolean;
  notesSaving?: boolean;
  notesStatus?: string;
  onToggleAutoRecordNotes?: () => void;
  onSaveNoteNow?: () => void;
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
  autoRecordNotes = false,
  notesSaving = false,
  notesStatus = "",
  onToggleAutoRecordNotes,
  onSaveNoteNow,
}: ClassroomStudentBarProps) {
  const isHi = lang === "hi";
  const [repeatSent, setRepeatSent] = useState(false);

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
          <span className="inline-flex items-center gap-1.5 text-xs font-bold mono-data whitespace-nowrap">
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
          {activeSectionTitle && (
            <span className="lms-pill px-2 py-0.5 text-[11px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] truncate max-w-[200px]">
              {activeSectionTitle}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onToggleTeacherMute && (
            <button
              type="button"
              onClick={onToggleTeacherMute}
              aria-pressed={teacherMutedLocally}
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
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
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 ${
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
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 ${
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
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1.5"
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
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] text-xs font-bold mono-data inline-flex items-center gap-1.5 transition-colors ${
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
                  ? isHi
                    ? "स्वतंत्र रूप से खोजें"
                    : "Explore Independently"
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
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90 inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? "शिक्षक क्विज़ खोलें" : "Open Quiz"}</span>
            </button>
          )}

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
            className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1.5"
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

          {onToggleAutoRecordNotes && (
            <button
              type="button"
              onClick={onToggleAutoRecordNotes}
              aria-pressed={autoRecordNotes}
              className={`min-h-8 px-2.5 py-1 rounded border-[1.5px] text-xs font-bold mono-data inline-flex items-center gap-1 ${
                autoRecordNotes
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <span>{autoRecordNotes ? (isHi ? "नोट्स रिकॉर्डिंग चालू" : "Recording Notes") : isHi ? "ऑटो-रिकॉर्ड नोट्स" : "Auto-Record Notes"}</span>
            </button>
          )}

          {onSaveNoteNow && (
            <button
              type="button"
              disabled={notesSaving}
              onClick={onSaveNoteNow}
              className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)] disabled:opacity-60"
            >
              {notesSaving ? (isHi ? "सहेज रहे..." : "Saving...") : isHi ? "नोट सहेजें" : "Save Note Now"}
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            className="min-h-8 px-2.5 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--danger-bg)] hover:text-[var(--danger-ink)] hover:border-[var(--danger-border)] inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isHi ? "छोड़ें" : "Leave Room"}</span>
          </button>
        </div>
      </div>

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
