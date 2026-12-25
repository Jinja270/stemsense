"use client";

import {
  Check,
  Compass,
  Hand,
  LogOut,
  Radio,
  RefreshCw,
  Send,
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
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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
      <output aria-live="polite" className="sr-only">
        {following ? liveAnnouncement : ""}
      </output>
    </section>
  );
}
