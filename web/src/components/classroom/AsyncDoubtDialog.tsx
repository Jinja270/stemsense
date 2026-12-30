"use client";

import { Mic, Send, Square, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import {
  type ClassRecord,
  blobToBase64,
  getOrCreateClientUuid,
  listJoinedCloudClasses,
  listStudentEnrolledClasses,
  queueOfflineDoubt,
  submitAudioDoubt,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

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

interface AsyncDoubtDialogProps {
  open: boolean;
  lang: LanguageCode;
  studentName?: string;
  initialClassId?: string | null;
  docId?: string | null;
  pageNumber?: number | null;
  blockId?: string | null;
  regionLabel?: string | null;
  initialQuestion?: string;
  aiAttempt?: string | null;
  serverBaseUrl?: string | null;
  onClose: () => void;
  onSubmitted?: (queuedOffline: boolean) => void;
}

export function AsyncDoubtDialog({
  open,
  lang,
  studentName = "Student",
  initialClassId = null,
  docId = null,
  pageNumber = null,
  blockId = null,
  regionLabel = null,
  initialQuestion = "",
  aiAttempt = null,
  serverBaseUrl = null,
  onClose,
  onSubmitted,
}: AsyncDoubtDialogProps) {
  const isHi = lang === "hi";
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recordedUrlRef = useRef<string | null>(null);

  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [selectedClassId, setSelectedClassId] = useState(initialClassId || "");
  const [questionText, setQuestionText] = useState(initialQuestion);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useBackgroundInert(open);

  // Save opener focus on open and restore it on close or dynamic unmount
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    return () => {
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && typeof prev.focus === "function" && prev !== document.body) {
        window.setTimeout(() => {
          if (document.body.contains(prev)) {
            prev.focus();
          }
        }, 0);
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setQuestionText(initialQuestion || "");
    setErrorMsg(null);
    setStatusMsg(null);

    const loadEnrolled = async () => {
      const clientUuid = getOrCreateClientUuid();
      const collected: ClassRecord[] = [];
      const seen = new Set<string>();
      const pushUnique = (c: ClassRecord) => {
        if (!c.id || seen.has(c.id)) return;
        seen.add(c.id);
        collected.push(c);
      };

      try {
        const list = await listStudentEnrolledClasses(clientUuid, serverBaseUrl);
        list.forEach(pushUnique);
      } catch {
        // Offline or unreachable server — fall back to local/cloud enrolled classes
      }

      if (collected.length === 0) {
        try {
          const cloudList = await listJoinedCloudClasses();
          cloudList.forEach((c) => {
            pushUnique({
              id: c.id,
              code: c.code,
              name: c.name,
              subject: c.subject ?? "",
              teacher_name: c.teacher_name ?? "",
              active_room_code: c.active_room_code ?? null,
              live_server_url: c.live_server_url ?? null,
              created_at: "",
              updated_at: "",
            } as ClassRecord);
          });
        } catch {
          // Not signed in or offline
        }
      }

      if (collected.length === 0 && typeof window !== "undefined") {
        try {
          const raw = window.localStorage.getItem("stemsense.enrolled_class.v1");
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<{
              id: string;
              name: string;
              code: string;
              subject?: string;
              teacher_name?: string;
            }>;
            if (parsed && typeof parsed.id === "string" && typeof parsed.name === "string") {
              pushUnique({
                id: parsed.id,
                name: parsed.name,
                code: typeof parsed.code === "string" ? parsed.code : "",
                subject: typeof parsed.subject === "string" ? parsed.subject : "",
                teacher_name: typeof parsed.teacher_name === "string" ? parsed.teacher_name : "",
                created_at: "",
                updated_at: "",
              } as ClassRecord);
            }
          }
        } catch {
          // Ignore malformed localStorage
        }
      }

      if (!cancelled) {
        setClasses(collected);
        setSelectedClassId((prev) => prev || initialClassId || collected[0]?.id || "");
      }
    };

    void loadEnrolled();

    const timer = window.setTimeout(() => {
      if (textareaRef.current) textareaRef.current.focus();
      else dialogRef.current?.focus();
    }, 20);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, initialQuestion, initialClassId, serverBaseUrl]);

  useEffect(() => {
    return () => {
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setIsRecording(false);
  };

  const startRecording = async () => {
    setErrorMsg(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorMsg(isHi ? "इस ब्राउज़र में रिकॉर्डिंग उपलब्ध नहीं है।" : "Voice recording is unavailable in this browser.");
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
        if (recordedUrlRef.current) {
          URL.revokeObjectURL(recordedUrlRef.current);
        }
        const nextUrl = URL.createObjectURL(blob);
        recordedUrlRef.current = nextUrl;
        setRecordedBlob(blob);
        setRecordedUrl(nextUrl);
        setIsRecording(false);
      };
      rec.start();
      recorderRef.current = rec;
      setIsRecording(true);
    } catch {
      setErrorMsg(isHi ? "माइक्रोफ़ोन अनुमति नहीं मिली।" : "Could not access microphone.");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    if (!questionText.trim() && !recordedBlob) {
      setErrorMsg(isHi ? "कृपया प्रश्न लिखें या आवाज़ रिकॉर्ड करें।" : "Please type a question or record a voice doubt.");
      return;
    }
    const targetClassId = selectedClassId || classes[0]?.id;
    if (!targetClassId) {
      setErrorMsg(isHi ? "कृपया एक कक्षा चुनें।" : "Please join or select a class first.");
      return;
    }

    setSubmitting(true);
    const clientUuid = getOrCreateClientUuid();
    try {
      await submitAudioDoubt(
        {
          class_id: targetClassId,
          student_id: clientUuid,
          student_name: studentName || "Student",
          question_text: questionText.trim(),
          mode: "async",
          doc_id: docId,
          page_number: pageNumber,
          block_id: blockId,
          region_label: regionLabel,
          ai_attempt: aiAttempt,
          lang,
          audio: recordedBlob,
        },
        serverBaseUrl
      );
      const msg = isHi ? "आपका प्रश्न शिक्षक को भेजा गया।" : "Doubt sent to your teacher.";
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
      onSubmitted?.(false);
      window.setTimeout(() => onClose(), 500);
    } catch {
      // Queue offline cleanly
      const audioBase64 = recordedBlob ? await blobToBase64(recordedBlob).catch(() => null) : null;
      const queued = queueOfflineDoubt({
        class_id: targetClassId,
        student_id: clientUuid,
        student_name: studentName || "Student",
        question_text: questionText.trim() || (isHi ? "[आवाज़ प्रश्न]" : "[Voice doubt recorded]"),
        mode: "async",
        doc_id: docId,
        page_number: pageNumber,
        block_id: blockId,
        region_label: regionLabel,
        ai_attempt: aiAttempt,
        audio_base64: audioBase64,
        audio_mime: recordedBlob?.type || "audio/webm",
      });
      const audioDroppedQuota = Boolean(queued.audio_dropped_quota);
      const msg = audioDroppedQuota
        ? isHi
          ? "सिंक लंबित — ब्राउज़र स्टोरेज सीमा के कारण केवल लिखित प्रश्न सहेजा गया (ऑडियो नहीं सहेजा जा सका)।"
          : "Saved offline as text only — audio was dropped due to browser storage limits."
        : isHi
          ? "सिंक लंबित — शिक्षक से जुड़ने पर स्वतः भेजा जाएगा।"
          : "Pending Sync — will send automatically when connected to Teacher.";
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
      onSubmitted?.(true);
      window.setTimeout(() => onClose(), audioDroppedQuota ? 2200 : 800);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-[var(--backdrop)] flex items-center justify-center p-3 sm:p-4"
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
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        className="w-full max-w-[560px] lms-modal border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] overflow-hidden"
      >
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 py-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-base font-bold">
            {isHi ? "शिक्षक को प्रश्न भेजें" : "Send Doubt to Teacher"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={isHi ? "बंद करें" : "Close doubt dialog"}
            aria-keyshortcuts="Escape"
            className="p-1.5 lms-control border border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form
          ref={formRef}
          onSubmit={(e) => void handleSubmit(e)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !submitting) {
              e.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
          className="p-4 sm:p-5 space-y-4"
        >
          {classes.length > 0 && (
            <div className="space-y-1">
              <label htmlFor="doubt-class-select" className="block text-xs font-bold mono-data">
                {isHi ? "कक्षा चुनें" : "Class"}
              </label>
              <select
                id="doubt-class-select"
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs font-bold"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(docId || pageNumber || aiAttempt) && (
            <div className="p-3 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs space-y-1">
              <p className="font-bold mono-data text-[var(--ink-secondary)]">
                {[docId, pageNumber ? `Page ${pageNumber}` : null, regionLabel].filter(Boolean).join(" · ")}
              </p>
              {aiAttempt && <p className="text-[var(--ink-secondary)]">AI: {aiAttempt}</p>}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="async-doubt-text" className="block text-xs font-bold mono-data">
              {isHi ? "अपना प्रश्न लिखें" : "Type Your Doubt"}
            </label>
            <textarea
              ref={textareaRef}
              id="async-doubt-text"
              rows={3}
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              placeholder={isHi ? "जो समझ नहीं आया वह लिखें..." : "Describe what is still unclear..."}
              className="w-full p-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {isRecording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="min-h-9 px-3 lms-control border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isHi ? "रिकॉर्डिंग रोकें" : "Stop Recording"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
                >
                  <Mic className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>{isHi ? "आवाज़ में प्रश्न रिकॉर्ड करें" : "Record Voice Doubt"}</span>
                </button>
              )}

              {recordedUrl && (
                <button
                  type="button"
                  onClick={() => {
                    if (recordedUrlRef.current) {
                      URL.revokeObjectURL(recordedUrlRef.current);
                      recordedUrlRef.current = null;
                    }
                    setRecordedUrl(null);
                    setRecordedBlob(null);
                  }}
                  className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] text-xs text-[var(--danger-ink)] inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isHi ? "हटाएँ" : "Clear"}</span>
                </button>
              )}
            </div>
            {recordedUrl && (
              <audio controls src={recordedUrl} className="w-full h-9" />
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-2.5 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
            >
              {errorMsg}
            </div>
          )}

          {statusMsg && (
            <output aria-live="polite" className="block p-2.5 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-xs font-semibold">
              {statusMsg}
            </output>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 px-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold"
            >
              {isHi ? "रद्द करें" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={submitting}
              aria-keyshortcuts="Control+Enter"
              className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{submitting ? (isHi ? "भेज रहे हैं..." : "Sending...") : isHi ? "प्रश्न भेजें" : "Send Doubt"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
