"use client";

import {
  CheckCircle2,
  Hand,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import type { ParticipantInfo } from "@/lib/classroomSync";
import type { LiveDoubtItem } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface ClassroomMeetBarProps {
  roomCode: string;
  lang: LanguageCode;
  micOn: boolean;
  audioLevel: number;
  audioError: string | null;
  activeSectionTitle: string | null;
  participants: ParticipantInfo[];
  liveDoubts: LiveDoubtItem[];
  onToggleMic: () => void;
  onClearAudioError: () => void;
  onGrantMic: (peerId: string) => void;
  onRevokeMic: (peerId: string) => void;
  onResolveDoubt: (doubtId: string, replyText?: string | null) => void;
  onEndRoom: () => void;
}

export function ClassroomMeetBar({
  roomCode,
  lang,
  micOn,
  audioLevel,
  audioError,
  activeSectionTitle,
  participants,
  liveDoubts,
  onToggleMic,
  onClearAudioError,
  onGrantMic,
  onRevokeMic,
  onResolveDoubt,
  onEndRoom,
}: ClassroomMeetBarProps) {
  const isHi = lang === "hi";
  const [drawer, setDrawer] = useState<"none" | "participants" | "doubts">("none");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const students = participants.filter((p) => p.role === "student");
  const raisedHandsCount = students.filter((s) => s.hand_raised).length;
  const openDoubts = liveDoubts.filter((d) => d.status === "open");

  return (
    <section
      aria-label={isHi ? `शिक्षक लाइव कक्षा नियंत्रण — कमरा ${roomCode}` : `Teacher live class controls — Room ${roomCode}`}
      className="shrink-0 w-full border-b-[1.5px] border-[var(--border-strong)] bg-[var(--bg-chrome)] text-[var(--ink-primary)] px-3 sm:px-5 py-2"
    >
      <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="lms-pill px-2.5 py-1 bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-bold mono-data inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <Radio className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span>{isHi ? `कमरा ${roomCode}` : `Room ${roomCode}`}</span>
          </span>

          {activeSectionTitle && (
            <span className="lms-pill px-2.5 py-1 bg-[var(--accent-soft)] border border-[var(--accent)] text-xs font-semibold truncate max-w-[220px]">
              {activeSectionTitle}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleMic}
            aria-pressed={micOn}
            className={`min-h-8 px-2.5 py-1 lms-control border text-xs font-bold mono-data inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              micOn
                ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
            }`}
          >
            {micOn ? <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            <span>{micOn ? (isHi ? "माइक चालू" : "Mic On") : isHi ? "माइक म्यूट" : "Mic Muted"}</span>
            {micOn && audioLevel > 0.08 && (
              <span
                aria-hidden="true"
                className="inline-block w-2 h-2 rounded-full bg-[var(--accent-ink)] shrink-0"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawer((prev) => (prev === "participants" ? "none" : "participants"))}
            aria-expanded={drawer === "participants"}
            className="min-h-8 px-2.5 py-1 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold mono-data inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{students.length}</span>
            <span className="sr-only">{isHi ? " प्रतिभागी" : " Participants"}</span>
            {raisedHandsCount > 0 && (
              <span className="lms-pill px-1.5 py-0.5 text-[10px] bg-[var(--warn-bg)] text-[var(--warn-ink)] border border-[var(--warn-border)] inline-flex items-center gap-0.5">
                <Hand className="w-2.5 h-2.5" aria-hidden="true" />
                {raisedHandsCount}
                <span className="sr-only">{isHi ? " ने हाथ उठाया" : " raised hand"}</span>
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawer((prev) => (prev === "doubts" ? "none" : "doubts"))}
            aria-expanded={drawer === "doubts"}
            className="min-h-8 px-2.5 py-1 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold mono-data inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isHi ? "प्रश्न" : "Doubts"}</span>
            {openDoubts.length > 0 && (
              <span className="lms-pill px-1.5 py-0.5 text-[10px] bg-[var(--accent)] text-[var(--accent-ink)]">
                {openDoubts.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onEndRoom}
            className="min-h-8 px-2.5 py-1 lms-control border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isHi ? "कक्षा समाप्त" : "End Class"}</span>
          </button>
        </div>
      </div>

      {audioError && (
        <div
          role="alert"
          className="max-w-[1600px] mx-auto mt-2 px-3 py-1.5 lms-surface border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{audioError}</span>
          <button type="button" onClick={onClearAudioError} aria-label="Dismiss audio alert" className="p-0.5">
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {drawer === "participants" && (
        <div className="max-w-[1600px] mx-auto mt-2 p-3 lms-card bg-[var(--bg-surface)] space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold mono-data uppercase">
              {isHi ? `जुड़े छात्र (${students.length})` : `Connected Students (${students.length})`}
            </h3>
            <button type="button" onClick={() => setDrawer("none")} aria-label="Close participants drawer">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {students.length === 0 ? (
            <p className="text-xs text-[var(--ink-secondary)]">
              {isHi ? "अभी कोई छात्र नहीं जुड़ा है।" : "No students connected yet."}
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {students.map((s) => (
                <li key={s.peer_id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">{s.display_name || "Student"}</span>
                    {s.hand_raised && (
                      <span className="lms-pill px-2 py-0.5 text-[10px] font-bold bg-[var(--warn-bg)] text-[var(--warn-ink)] border border-[var(--warn-border)]">
                        {isHi ? "हाथ उठाया" : "Hand Raised"}
                      </span>
                    )}
                    {s.mic_on && (
                      <span className="lms-pill px-2 py-0.5 text-[10px] font-bold bg-[var(--accent-soft)] text-[var(--accent)]">
                        {isHi ? "बोल रहे हैं" : "Mic Live"}
                      </span>
                    )}
                  </div>
                  {s.mic_allowed ? (
                    <button
                      type="button"
                      onClick={() => onRevokeMic(s.peer_id)}
                      className="min-h-7 px-2.5 lms-control border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] font-bold"
                    >
                      {isHi ? "म्यूट करें" : "Mute"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onGrantMic(s.peer_id)}
                      className="min-h-7 px-2.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] font-bold"
                    >
                      {isHi ? "माइक की अनुमति दें" : "Allow Mic"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {drawer === "doubts" && (
        <div className="max-w-[1600px] mx-auto mt-2 p-3 lms-card bg-[var(--bg-surface)] space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold mono-data uppercase">
              {isHi ? `लाइव प्रश्न (${openDoubts.length} खुले)` : `Live Doubts (${openDoubts.length} open)`}
            </h3>
            <button type="button" onClick={() => setDrawer("none")} aria-label="Close doubts drawer">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {liveDoubts.length === 0 ? (
            <p className="text-xs text-[var(--ink-secondary)]">
              {isHi ? "अभी कोई लाइव प्रश्न नहीं आया है।" : "No live doubts raised yet."}
            </p>
          ) : (
            <ul className="space-y-2">
              {liveDoubts.map((d) => (
                <li
                  key={d.id}
                  className="p-2.5 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{d.student_name}</span>
                    <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      {d.status === "answered" ? (isHi ? "उत्तरित" : "Answered") : isHi ? "खुला" : "Open"}
                    </span>
                  </div>
                  <p className="font-semibold">{d.question_text}</p>
                  {d.ai_attempt && (
                    <p className="text-[11px] text-[var(--ink-secondary)]">
                      AI: {d.ai_attempt}
                    </p>
                  )}
                  {d.status === "open" ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <input
                        type="text"
                        aria-label={`Reply to ${d.student_name}`}
                        value={replyDrafts[d.id] ?? ""}
                        onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))}
                        placeholder={isHi ? "वैकल्पिक उत्तर..." : "Optional reply note..."}
                        className="flex-1 min-w-[160px] min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => onResolveDoubt(d.id, replyDrafts[d.id]?.trim() || null)}
                        className="min-h-8 px-3 lms-control bg-[var(--accent)] text-[var(--accent-ink)] font-bold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isHi ? "उत्तरित चिह्नित करें" : "Mark Answered"}</span>
                      </button>
                    </div>
                  ) : d.reply_text ? (
                    <p className="text-[11px] font-semibold text-[var(--accent)]">
                      {isHi ? "उत्तर:" : "Reply:"} {d.reply_text}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
