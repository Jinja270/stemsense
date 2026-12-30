"use client";

import { MessageSquare, Plus, RefreshCw, Trash2, Volume2 } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { playEarcon } from "@/lib/audioCues";
import {
  type DoubtRecord,
  LmsApiError,
  type OfflinePendingDoubt,
  getOrCreateClientUuid,
  getPendingOfflineDoubts,
  listStudentDoubts,
  removePendingOfflineDoubt,
  resolveDoubtAudioUrl,
  syncPendingOfflineDoubts,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

export interface StudentDoubtsPanelHandle {
  focusNewestAnswered: () => boolean;
}

interface StudentDoubtsPanelProps {
  lang: LanguageCode;
  serverBaseUrl?: string | null;
  screenReaderMode?: boolean;
  refreshTick?: number;
  onSpeakText?: (text: string) => void;
  onOpenAskDoubt?: () => void;
  onCountChange?: (count: number) => void;
}

function snippet(text: string | null | undefined, max = 60): string {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

export const StudentDoubtsPanel = forwardRef<StudentDoubtsPanelHandle, StudentDoubtsPanelProps>(
  function StudentDoubtsPanel(
    {
      lang,
      serverBaseUrl = null,
      screenReaderMode = false,
      refreshTick = 0,
      onSpeakText,
      onOpenAskDoubt,
      onCountChange,
    },
    ref
  ) {
  const isHi = lang === "hi";
  const [doubts, setDoubts] = useState<DoubtRecord[]>([]);
  const [pendingOffline, setPendingOffline] = useState<OfflinePendingDoubt[]>([]);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const spokenReplyKeysRef = useRef<Set<string>>(new Set());
  const containerRef = useRef<HTMLElement | null>(null);
  const replyAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const onSpeakTextRef = useRef(onSpeakText);
  const screenReaderModeRef = useRef(screenReaderMode);

  useEffect(() => {
    onSpeakTextRef.current = onSpeakText;
    screenReaderModeRef.current = screenReaderMode;
  }, [onSpeakText, screenReaderMode]);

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

  const toggleReplyAudio = useCallback(
    (doubtId: string) => {
      const audio = replyAudioRefs.current.get(doubtId);
      if (!audio) {
        speakOrAnnounce(
          isHi
            ? "इस प्रश्न के लिए शिक्षक की ऑडियो रिकॉर्डिंग उपलब्ध नहीं है।"
            : "No voice reply audio for this doubt.",
          "polite"
        );
        return;
      }
      if (!audio.paused) {
        audio.pause();
        playEarcon("toggleOff");
        return;
      }
      for (const [id, other] of replyAudioRefs.current.entries()) {
        if (id !== doubtId && !other.paused) {
          other.pause();
        }
      }
      void audio.play().catch(() => {
        speakOrAnnounce(
          isHi
            ? "ऑडियो उत्तर चलाया नहीं जा सका।"
            : "Could not play teacher voice reply.",
          "assertive"
        );
      });
    },
    [isHi, speakOrAnnounce]
  );

  const handleContainerKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const container = containerRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLLIElement>("li[data-doubt-item='true']"));
    if (items.length === 0) return;
    const curLi = target?.closest<HTMLLIElement>("li[data-doubt-item='true']");
    const curIdx = curLi ? items.indexOf(curLi) : -1;
    let nextIdx = curIdx;
    if (e.key === "ArrowDown") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
    else if (e.key === "ArrowUp") nextIdx = curIdx <= 0 ? items.length - 1 : curIdx - 1;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    const targetEl = items[nextIdx];
    if (targetEl) {
      e.preventDefault();
      targetEl.focus();
    }
  }, []);
  const studentId = getOrCreateClientUuid();

  const loadDoubts = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    const localPending = getPendingOfflineDoubts();
    setPendingOffline(localPending);
    try {
      const clientId = getOrCreateClientUuid();
      const remote = await listStudentDoubts(clientId, { serverBaseUrl });
      setDoubts(remote);
      onCountChange?.(remote.length + localPending.length);
      if (autoSpeakReplies) {
        const answered = remote.filter((d) => d.status === "answered" && d.reply_text);
        const unseen = answered.find((d) => {
          const key = `${d.id}:${d.replied_at || d.reply_text}`;
          return !spokenReplyKeysRef.current.has(key);
        });
        for (const d of answered) {
          spokenReplyKeysRef.current.add(`${d.id}:${d.replied_at || d.reply_text}`);
        }
        if (unseen?.reply_text) {
          speakOrAnnounce(
            isHi ? `शिक्षक का उत्तर: ${unseen.reply_text}` : `Teacher reply: ${unseen.reply_text}`,
            "polite"
          );
        }
      } else {
        for (const d of remote) {
          if (d.status === "answered" && d.reply_text) {
            spokenReplyKeysRef.current.add(`${d.id}:${d.replied_at || d.reply_text}`);
          }
        }
      }
    } catch (err) {
      if (!silent) {
        const msg =
          err instanceof LmsApiError
            ? err.message
            : isHi
              ? "प्रश्न लोड नहीं हो सके।"
              : "Could not load doubts from server.";
        setErrorMsg(msg);
        speakOrAnnounce(msg, "assertive");
        onCountChange?.(localPending.length);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [serverBaseUrl, isHi, onCountChange, autoSpeakReplies, speakOrAnnounce]);

  useEffect(() => {
    void loadDoubts();
  }, [loadDoubts]);

  const prevRefreshTickRef = useRef(refreshTick);
  useEffect(() => {
    if (prevRefreshTickRef.current === refreshTick) return;
    prevRefreshTickRef.current = refreshTick;
    void loadDoubts(true);
  }, [refreshTick, loadDoubts]);

  useImperativeHandle(
    ref,
    () => ({
      focusNewestAnswered: () => {
        const container = containerRef.current;
        if (!container) return false;
        const answeredEl = container.querySelector<HTMLLIElement>("li[data-doubt-answered='true']");
        const fallbackEl =
          answeredEl ?? container.querySelector<HTMLLIElement>("li[data-doubt-item='true']");
        if (!fallbackEl) return false;
        fallbackEl.focus();
        try {
          fallbackEl.scrollIntoView({ behavior: "auto", block: "center" });
        } catch {
          // ignore scroll errors
        }
        if (answeredEl) {
          const answeredId = answeredEl.dataset.doubtId;
          const matched = doubts.find((d) => d.id === answeredId);
          if (matched) {
            const hasAudio = Boolean(
              resolveDoubtAudioUrl(matched.reply_audio_url, serverBaseUrl, studentId)
            );
            const hint = hasAudio
              ? isHi
                ? " ऑडियो उत्तर के लिए P, पढ़ने के लिए R दबाएँ।"
                : " Press P for voice reply, or R to read."
              : isHi
                ? " पढ़ने के लिए R दबाएँ।"
                : " Press R to read.";
            const body = matched.reply_text
              ? isHi
                ? `शिक्षक का उत्तर: ${matched.reply_text}.`
                : `Teacher reply: ${matched.reply_text}.`
              : isHi
                ? "शिक्षक ने ऑडियो उत्तर भेजा है।"
                : "Teacher sent a voice reply.";
            speakOrAnnounce(`${body}${hint}`, "polite");
          }
        }
        return true;
      },
    }),
    [doubts, isHi, serverBaseUrl, speakOrAnnounce, studentId]
  );

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await syncPendingOfflineDoubts(serverBaseUrl);
      await loadDoubts();
      const msg = isHi
        ? `${res.syncedCount} प्रश्न सिंक किए गए${res.failedCount > 0 ? `, ${res.failedCount} विफल` : ""}।`
        : `Synced ${res.syncedCount} pending doubt${res.syncedCount === 1 ? "" : "s"}${
            res.failedCount > 0 ? `, ${res.failedCount} failed` : ""
          }.`;
      speakOrAnnounce(msg, res.failedCount > 0 ? "assertive" : "polite");
      playEarcon(res.failedCount > 0 ? "error" : "success");
    } finally {
      setSyncing(false);
    }
  };

  const handleDeletePending = (p: OfflinePendingDoubt) => {
    removePendingOfflineDoubt(p.local_id);
    const next = getPendingOfflineDoubts();
    setPendingOffline(next);
    onCountChange?.(doubts.length + next.length);
    playEarcon("tick");
    speakOrAnnounce(
      isHi
        ? `लंबित प्रश्न हटाया गया: ${snippet(p.question_text, 40)}।`
        : `Deleted pending doubt: ${snippet(p.question_text, 40)}.`,
      "polite"
    );
  };

  const speakReply = (text: string) => {
    speakOrAnnounce(text, "polite");
  };

  return (
    <section
      ref={containerRef}
      onKeyDown={handleContainerKeyDown}
      aria-labelledby="student-doubts-heading"
      className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          <h3 id="student-doubts-heading" className="text-base font-bold">
            {isHi ? "मेरे प्रश्न (Doubts)" : "My Doubts"}
          </h3>
          <span className="lms-pill px-2 py-0.5 text-[11px] font-bold mono-data bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
            {doubts.length + pendingOffline.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={autoSpeakReplies}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoSpeakReplies(next);
                playEarcon(next ? "toggleOn" : "toggleOff");
                speakOrAnnounce(
                  next
                    ? isHi
                      ? "नए उत्तर स्वतः सुनना चालू।"
                      : "Auto-speak new replies enabled."
                    : isHi
                      ? "नए उत्तर स्वतः सुनना बंद।"
                      : "Auto-speak new replies disabled.",
                  "polite"
                );
              }}
              className="w-3.5 h-3.5 accent-[var(--accent)]"
            />
            <span>{isHi ? "नए उत्तर स्वतः सुनें" : "Auto-Speak New Replies"}</span>
          </label>

          {pendingOffline.length > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncNow()}
              className="min-h-8 px-2.5 lms-control border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? `सिंक करें (${pendingOffline.length})` : `Sync Now (${pendingOffline.length})`}</span>
            </button>
          )}

          {onOpenAskDoubt && (
            <button
              type="button"
              onClick={onOpenAskDoubt}
              className="min-h-8 px-3 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? "नया प्रश्न" : "Ask Teacher"}</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
        >
          {errorMsg}
        </div>
      )}

      {pendingOffline.length > 0 && (
        <ul aria-label={isHi ? "ऑफ़लाइन लंबित प्रश्न" : "Pending offline doubts"} className="space-y-2">
          {pendingOffline.map((p) => {
            const shortQ = snippet(p.question_text, 55);
            return (
              <li
                key={p.local_id}
                tabIndex={-1}
                data-doubt-item="true"
                aria-label={
                  isHi
                    ? `सिंक लंबित: ${shortQ}। पढ़ने के लिए R दबाएँ।`
                    : `Pending sync: ${shortQ}. Press R to read.`
                }
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
                  if (e.key === "r" || e.key === "R" || e.key === "Enter") {
                    e.preventDefault();
                    speakOrAnnounce(
                      isHi ? `लंबित प्रश्न: ${p.question_text}` : `Pending doubt: ${p.question_text}`,
                      "polite"
                    );
                  }
                }}
                className="p-3 lms-control border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs space-y-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{p.question_text}</span>
                  <span className="lms-pill px-2 py-0.5 text-[10px] font-bold bg-[var(--bg-surface)] border border-[var(--warn-border)]">
                    {isHi ? "सिंक लंबित" : "Pending Sync"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleSyncNow()}
                    aria-label={isHi ? `पुनः भेजें: ${shortQ}` : `Retry syncing doubt: ${shortQ}`}
                    className="min-h-7 px-2.5 lms-control border border-[var(--warn-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>{isHi ? "पुनः भेजें" : "Retry"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePending(p)}
                    aria-label={isHi ? `हटाएँ: ${shortQ}` : `Delete pending doubt: ${shortQ}`}
                    className="min-h-7 px-2.5 lms-control border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--danger-ink)] text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>{isHi ? "हटाएँ" : "Delete"}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {loading ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isHi ? "लोड हो रहा है..." : "Loading doubts..."}
        </p>
      ) : doubts.length === 0 && pendingOffline.length === 0 ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isHi
            ? "अभी कोई प्रश्न नहीं भेजा गया है।"
            : "No doubts submitted yet. Ask a typed or voice question anytime."}
        </p>
      ) : (
        <ul
          aria-label={
            isHi
              ? "प्रश्नों की सूची (ऊपर/नीचे तीर से नेविगेट करें, R से पढ़ें, P से ऑडियो उत्तर)"
              : "Doubts list (Up/Down arrows to navigate, R to read, P for voice reply)"
          }
          className="space-y-3"
        >
          {doubts.map((d) => {
            const qAudio = resolveDoubtAudioUrl(d.question_audio_url, serverBaseUrl, studentId);
            const rAudio = resolveDoubtAudioUrl(d.reply_audio_url, serverBaseUrl, studentId);
            const isAnswered = d.status === "answered" && Boolean(d.reply_text || rAudio);
            const shortQ = snippet(d.question_text, 60);
            const replyKind = rAudio
              ? isHi
                ? "ऑडियो उत्तर उपलब्ध"
                : "has voice reply"
              : d.reply_text
                ? isHi
                  ? "लिखित उत्तर"
                  : "text reply"
                : "";
            const keyHint = isAnswered
              ? rAudio
                ? isHi
                  ? "(P: ऑडियो · R: पढ़ें)"
                  : "(P: audio · R: read)"
                : isHi
                  ? "(R: पढ़ें)"
                  : "(R: read)"
              : isHi
                ? "(R: पढ़ें)"
                : "(R: read)";
            const itemAriaLabel = isAnswered
              ? isHi
                ? `उत्तरित: ${shortQ}। ${replyKind}। ${rAudio ? "ऑडियो के लिए P, " : ""}पढ़ने के लिए R दबाएँ।`
                : `Answered: ${shortQ}. ${replyKind}. Press ${rAudio ? "P for voice reply, or " : ""}R to read.`
              : isHi
                ? `खुला प्रश्न: ${shortQ}। पढ़ने के लिए R दबाएँ।`
                : `Open doubt: ${shortQ}. Press R to read.`;

            return (
              <li
                key={d.id}
                tabIndex={-1}
                data-doubt-item="true"
                data-doubt-id={d.id}
                data-doubt-answered={isAnswered ? "true" : undefined}
                aria-label={itemAriaLabel}
                onKeyDown={(e) => {
                  if (e.altKey || e.ctrlKey || e.metaKey) return;
                  if (e.key === "p" || e.key === "P") {
                    const target = e.target as HTMLElement | null;
                    if (!target?.closest("input, textarea, select")) {
                      e.preventDefault();
                      toggleReplyAudio(d.id);
                    }
                    return;
                  }
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "r" || e.key === "R" || e.key === "Enter") {
                    e.preventDefault();
                    if (isAnswered) {
                      const spoken = d.reply_text
                        ? isHi
                          ? `शिक्षक का उत्तर: ${d.reply_text}`
                          : `Teacher reply: ${d.reply_text}`
                        : isHi
                          ? "शिक्षक ने ऑडियो उत्तर भेजा है। सुनने के लिए P दबाएँ।"
                          : "Teacher sent a voice reply. Press P to play.";
                      speakReply(spoken);
                    } else {
                      speakReply(
                        isHi ? `खुला प्रश्न: ${d.question_text}` : `Open doubt: ${d.question_text}`
                      );
                    }
                  }
                }}
                className="p-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-sm">{d.question_text}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] mono-data text-[var(--ink-secondary)]">
                      {keyHint}
                    </span>
                    <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      {d.status === "answered" ? (isHi ? "उत्तरित" : "Answered") : isHi ? "खुला" : "Open"}
                    </span>
                  </div>
                </div>
                {qAudio && (
                  <audio
                    controls
                    src={qAudio}
                    aria-label={
                      isHi
                        ? `आपके प्रश्न की ऑडियो रिकॉर्डिंग: ${shortQ}`
                        : `Audio recording of your question: ${shortQ}`
                    }
                    className="w-full h-9"
                  />
                )}
                {isAnswered && (
                  <div className="p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--accent)]">
                        {isHi ? "शिक्षक का उत्तर:" : "Teacher Reply:"}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {d.reply_text && (
                          <button
                            type="button"
                            onClick={() => speakReply(d.reply_text!)}
                            aria-label={
                              isHi
                                ? `सुनें (R) — शिक्षक का उत्तर: ${shortQ}`
                                : `Read Aloud (R) — teacher reply for: ${shortQ}`
                            }
                            className="min-h-7 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isHi ? "सुनें (R)" : "Read Aloud (R)"}</span>
                          </button>
                        )}
                        {rAudio && (
                          <button
                            type="button"
                            aria-keyshortcuts="p"
                            onClick={() => toggleReplyAudio(d.id)}
                            aria-label={
                              isHi
                                ? `शिक्षक का ऑडियो उत्तर चलाएँ: ${shortQ}`
                                : `Play or pause teacher voice reply for: ${shortQ}`
                            }
                            className="min-h-7 px-2.5 lms-control border border-[var(--accent)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                            <span>{isHi ? "ऑडियो उत्तर (P)" : "Play Audio (P)"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    {d.reply_text && <p className="text-xs leading-relaxed">{d.reply_text}</p>}
                    {rAudio && (
                      <audio
                        ref={(el) => {
                          if (el) replyAudioRefs.current.set(d.id, el);
                          else replyAudioRefs.current.delete(d.id);
                        }}
                        controls
                        src={rAudio}
                        aria-label={
                          isHi
                            ? `शिक्षक के उत्तर की ऑडियो रिकॉर्डिंग: ${shortQ}`
                            : `Audio recording of teacher's reply: ${shortQ}`
                        }
                        className="w-full h-9"
                      />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
});
