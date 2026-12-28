"use client";

import { Inbox, Mic, Send, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  type ClassRecord,
  type DoubtRecord,
  LmsApiError,
  listAllTeacherDoubts,
  replyToDoubt,
  resolveDoubtAudioUrl,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface TeacherDoubtInboxProps {
  lang: LanguageCode;
  classes: ClassRecord[];
  onCountsChanged?: () => void;
}

export function TeacherDoubtInbox({
  lang,
  classes,
  onCountsChanged,
}: TeacherDoubtInboxProps) {
  const isHi = lang === "hi";
  const [doubts, setDoubts] = useState<DoubtRecord[]>([]);
  const [classFilter, setClassFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "open" | "answered">("");
  const [modeFilter, setModeFilter] = useState<"" | "live" | "async">("");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [replyBlobs, setReplyBlobs] = useState<Record<string, { blob: Blob; url: string }>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const loadDoubts = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await listAllTeacherDoubts({
        classId: classFilter || null,
        status: statusFilter || undefined,
        mode: modeFilter || undefined,
      });
      setDoubts(data);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "प्रश्न इनबॉक्स लोड नहीं हो सका।"
            : "Could not load doubts inbox."
      );
    } finally {
      setLoading(false);
    }
  }, [classFilter, statusFilter, modeFilter, isHi]);

  useEffect(() => {
    void loadDoubts();
  }, [loadDoubts]);

  const stopVoiceReply = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setRecordingId(null);
  };

  const startVoiceReply = async (doubtId: string) => {
    setErrorMsg(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorMsg(isHi ? "ब्राउज़र में रिकॉर्डिंग उपलब्ध नहीं है।" : "Voice recording unavailable in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        const url = URL.createObjectURL(blob);
        setReplyBlobs((prev) => ({ ...prev, [doubtId]: { blob, url } }));
        setRecordingId(null);
      };
      rec.start();
      recorderRef.current = rec;
      setRecordingId(doubtId);
    } catch {
      setErrorMsg(isHi ? "माइक्रोफ़ोन अनुमति नहीं मिली।" : "Could not access microphone.");
    }
  };

  const handleSendReply = async (doubtId: string) => {
    const text = (replyTexts[doubtId] || "").trim();
    const audioEntry = replyBlobs[doubtId] || null;
    if (!text && !audioEntry) {
      setErrorMsg(isHi ? "कृपया उत्तर लिखें या आवाज़ रिकॉर्ड करें।" : "Enter a reply or record a voice reply first.");
      return;
    }
    setSendingId(doubtId);
    setErrorMsg(null);
    try {
      const updated = await replyToDoubt(doubtId, {
        reply_text: text,
        lang,
        audio: audioEntry?.blob ?? null,
      });
      setDoubts((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setReplyTexts((prev) => ({ ...prev, [doubtId]: "" }));
      if (audioEntry) {
        URL.revokeObjectURL(audioEntry.url);
        setReplyBlobs((prev) => {
          const copy = { ...prev };
          delete copy[doubtId];
          return copy;
        });
      }
      const msg = isHi ? "उत्तर भेजा गया।" : "Reply sent to student.";
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
      onCountsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not send reply.");
    } finally {
      setSendingId(null);
    }
  };

  return (
    <section aria-labelledby="teacher-inbox-heading" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="teacher-inbox-heading" className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Inbox className="w-6 h-6 text-[var(--accent)]" aria-hidden="true" />
            <span>{isHi ? "प्रश्न इनबॉक्स" : "Doubt Inbox"}</span>
          </h2>
          <p className="text-sm text-[var(--ink-secondary)]">
            {isHi
              ? "छात्रों के लाइव और स्व-अध्ययन प्रश्नों का टेक्स्ट या आवाज़ में उत्तर दें।"
              : "Review live and self-study student doubts and reply with text or voice."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={isHi ? "कक्षा फ़िल्टर" : "Filter by class"}
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-semibold"
          >
            <option value="">{isHi ? "सभी कक्षाएँ" : "All Classes"}</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label={isHi ? "स्थिति फ़िल्टर" : "Filter by status"}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | "open" | "answered")}
            className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-semibold"
          >
            <option value="">{isHi ? "सभी स्थितियाँ" : "All Status"}</option>
            <option value="open">{isHi ? "खुले" : "Open"}</option>
            <option value="answered">{isHi ? "उत्तरित" : "Answered"}</option>
          </select>

          <select
            aria-label={isHi ? "मोड फ़िल्टर" : "Filter by mode"}
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as "" | "live" | "async")}
            className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-semibold"
          >
            <option value="">{isHi ? "सभी मोड" : "All Modes"}</option>
            <option value="live">{isHi ? "लाइव" : "Live"}</option>
            <option value="async">{isHi ? "स्व-अध्ययन" : "Self-Study Async"}</option>
          </select>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && !errorMsg && (
        <output className="block p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-xs font-semibold">
          {statusMsg}
        </output>
      )}

      {loading ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi ? "प्रश्न लोड हो रहे हैं..." : "Loading doubts..."}
        </div>
      ) : doubts.length === 0 ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi ? "इस फ़िल्टर के लिए कोई प्रश्न नहीं है।" : "No student doubts match the current filters."}
        </div>
      ) : (
        <ul className="space-y-4">
          {doubts.map((d) => {
            const qAudio = resolveDoubtAudioUrl(d.question_audio_url, null, null);
            const rAudio = resolveDoubtAudioUrl(d.reply_audio_url, null, null);
            const draftAudio = replyBlobs[d.id];
            return (
              <li key={d.id} className="lms-card bg-[var(--bg-surface)] p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm">{d.student_name}</span>
                    {d.class_name && (
                      <span className="lms-pill px-2 py-0.5 text-[10px] font-bold bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                        {d.class_name}
                      </span>
                    )}
                    <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                      {d.mode === "live" ? (isHi ? "लाइव" : "Live") : isHi ? "स्व-अध्ययन" : "Async"}
                    </span>
                  </div>
                  <span
                    className={`lms-pill px-2.5 py-0.5 text-[10px] font-bold mono-data ${
                      d.status === "answered"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]"
                        : "bg-[var(--warn-bg)] text-[var(--warn-ink)] border border-[var(--warn-border)]"
                    }`}
                  >
                    {d.status === "answered" ? (isHi ? "उत्तरित" : "Answered") : isHi ? "खुला" : "Open"}
                  </span>
                </div>

                <p className="text-sm font-semibold">{d.question_text}</p>

                {qAudio && <audio controls src={qAudio} className="w-full h-9" />}

                {d.ai_attempt && (
                  <details>
                    <summary className="cursor-pointer font-semibold text-[var(--ink-secondary)]">
                      {isHi ? "AI का पिछला उत्तर देखें" : "Show AI Attempt"}
                    </summary>
                    <p className="mt-1 p-2.5 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)]">
                      {d.ai_attempt}
                    </p>
                  </details>
                )}

                {d.status === "answered" && (d.reply_text || rAudio) && (
                  <div className="p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] space-y-1.5">
                    <span className="font-bold text-[var(--accent)]">{isHi ? "आपका उत्तर:" : "Your Reply:"}</span>
                    {d.reply_text && <p>{d.reply_text}</p>}
                    {rAudio && <audio controls src={rAudio} className="w-full h-9" />}
                  </div>
                )}

                {d.status === "open" && (
                  <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                    <textarea
                      rows={2}
                      aria-label={`Reply to ${d.student_name}`}
                      value={replyTexts[d.id] ?? ""}
                      onChange={(e) => setReplyTexts((prev) => ({ ...prev, [d.id]: e.target.value }))}
                      placeholder={isHi ? "उत्तर लिखें या आवाज़ रिकॉर्ड करें..." : "Write a reply or record a voice reply..."}
                      className="w-full p-2.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {recordingId === d.id ? (
                          <button
                            type="button"
                            onClick={stopVoiceReply}
                            className="min-h-8 px-3 lms-control border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] font-bold inline-flex items-center gap-1"
                          >
                            <Square className="w-3 h-3" aria-hidden="true" />
                            <span>{isHi ? "रोकें" : "Stop"}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void startVoiceReply(d.id)}
                            className="min-h-8 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-bold inline-flex items-center gap-1"
                          >
                            <Mic className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                            <span>{isHi ? "आवाज़ उत्तर रिकॉर्ड करें" : "Record Voice Reply"}</span>
                          </button>
                        )}
                        {draftAudio && (
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(draftAudio.url);
                              setReplyBlobs((prev) => {
                                const copy = { ...prev };
                                delete copy[d.id];
                                return copy;
                              });
                            }}
                            className="min-h-8 px-2 lms-control border border-[var(--border-subtle)] text-[var(--danger-ink)] inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>{isHi ? "हटाएँ" : "Clear"}</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={sendingId === d.id}
                        onClick={() => void handleSendReply(d.id)}
                        className="min-h-8 px-3.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] font-bold inline-flex items-center gap-1 disabled:opacity-60"
                      >
                        <Send className="w-3 h-3" aria-hidden="true" />
                        <span>{sendingId === d.id ? (isHi ? "भेज रहे..." : "Sending...") : isHi ? "उत्तर भेजें" : "Send Reply"}</span>
                      </button>
                    </div>
                    {draftAudio && <audio controls src={draftAudio.url} className="w-full h-9" />}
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
