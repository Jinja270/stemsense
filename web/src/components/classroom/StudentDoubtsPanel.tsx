"use client";

import { MessageSquare, Plus, RefreshCw, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { playEarcon } from "@/lib/audioCues";
import {
  type DoubtRecord,
  LmsApiError,
  type OfflinePendingDoubt,
  getOrCreateClientUuid,
  getPendingOfflineDoubts,
  listStudentDoubts,
  resolveDoubtAudioUrl,
  syncPendingOfflineDoubts,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface StudentDoubtsPanelProps {
  lang: LanguageCode;
  serverBaseUrl?: string | null;
  refreshTick?: number;
  onSpeakText?: (text: string) => void;
  onOpenAskDoubt?: () => void;
  onCountChange?: (count: number) => void;
}

export function StudentDoubtsPanel({
  lang,
  serverBaseUrl = null,
  refreshTick = 0,
  onSpeakText,
  onOpenAskDoubt,
  onCountChange,
}: StudentDoubtsPanelProps) {
  const isHi = lang === "hi";
  const [doubts, setDoubts] = useState<DoubtRecord[]>([]);
  const [pendingOffline, setPendingOffline] = useState<OfflinePendingDoubt[]>([]);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const spokenReplyKeysRef = useRef<Set<string>>(new Set());
  const listRef = useRef<HTMLUListElement | null>(null);

  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const list = listRef.current;
    if (!list) return;
    const items = Array.from(list.querySelectorAll<HTMLLIElement>(":scope > li"));
    if (items.length === 0) return;
    const curLi = target?.closest("li");
    const curIdx = curLi ? items.indexOf(curLi) : -1;
    let nextIdx = curIdx;
    if (e.key === "ArrowDown") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
    else if (e.key === "ArrowUp") nextIdx = curIdx <= 0 ? items.length - 1 : curIdx - 1;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    const targetEl = items[nextIdx]?.querySelector<HTMLElement>("button:not([disabled]), audio, a[href]");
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
          onSpeakText?.(unseen.reply_text);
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
        setErrorMsg(
          err instanceof LmsApiError
            ? err.message
            : isHi
              ? "प्रश्न लोड नहीं हो सके।"
              : "Could not load doubts from server."
        );
        onCountChange?.(localPending.length);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [serverBaseUrl, isHi, onCountChange, autoSpeakReplies, onSpeakText]);

  useEffect(() => {
    void loadDoubts();
  }, [loadDoubts]);

  const prevRefreshTickRef = useRef(refreshTick);
  useEffect(() => {
    if (prevRefreshTickRef.current === refreshTick) return;
    prevRefreshTickRef.current = refreshTick;
    void loadDoubts(true);
  }, [refreshTick, loadDoubts]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await syncPendingOfflineDoubts(serverBaseUrl);
      await loadDoubts();
      announceToScreenReader(
        isHi
          ? `${res.syncedCount} प्रश्न सिंक किए गए।`
          : `Synced ${res.syncedCount} pending doubt${res.syncedCount === 1 ? "" : "s"}.`,
        "polite"
      );
      playEarcon("success");
    } finally {
      setSyncing(false);
    }
  };

  const speakReply = (text: string) => {
    if (onSpeakText) {
      onSpeakText(text);
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = isHi ? "hi-IN" : "en-IN";
        window.speechSynthesis.speak(u);
      } catch {
        announceToScreenReader(text, "polite");
      }
    } else {
      announceToScreenReader(text, "polite");
    }
  };

  return (
    <section aria-labelledby="student-doubts-heading" className="lms-card bg-[var(--bg-surface)] p-5 space-y-4">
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
                setAutoSpeakReplies(e.target.checked);
                playEarcon("tick");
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
        <ul className="space-y-2">
          {pendingOffline.map((p) => (
            <li
              key={p.local_id}
              className="p-3 lms-control border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{p.question_text}</span>
                <span className="lms-pill px-2 py-0.5 text-[10px] font-bold bg-[var(--bg-surface)] border border-[var(--warn-border)]">
                  {isHi ? "सिंक लंबित" : "Pending Sync"}
                </span>
              </div>
            </li>
          ))}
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
          ref={listRef}
          onKeyDown={handleListKeyDown}
          aria-label={isHi ? "प्रश्नों की सूची" : "Doubts list"}
          className="space-y-3"
        >
          {doubts.map((d) => {
            const qAudio = resolveDoubtAudioUrl(d.question_audio_url, serverBaseUrl, studentId);
            const rAudio = resolveDoubtAudioUrl(d.reply_audio_url, serverBaseUrl, studentId);
            return (
              <li
                key={d.id}
                className="p-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-sm">{d.question_text}</span>
                  <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    {d.status === "answered" ? (isHi ? "उत्तरित" : "Answered") : isHi ? "खुला" : "Open"}
                  </span>
                </div>
                {qAudio && (
                  <audio
                    controls
                    src={qAudio}
                    aria-label={isHi ? "आपके प्रश्न की ऑडियो रिकॉर्डिंग" : "Audio recording of your question"}
                    className="w-full h-9"
                  />
                )}
                {d.status === "answered" && (d.reply_text || rAudio) && (
                  <div className="p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--accent)]">
                        {isHi ? "शिक्षक का उत्तर:" : "Teacher Reply:"}
                      </span>
                      {d.reply_text && (
                        <button
                          type="button"
                          onClick={() => speakReply(d.reply_text!)}
                          className="min-h-7 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isHi ? "सुनें" : "Read Aloud"}</span>
                        </button>
                      )}
                    </div>
                    {d.reply_text && <p className="text-xs leading-relaxed">{d.reply_text}</p>}
                    {rAudio && (
                      <audio
                        controls
                        src={rAudio}
                        aria-label={isHi ? "शिक्षक के उत्तर की ऑडियो रिकॉर्डिंग" : "Audio recording of teacher's reply"}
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
}
