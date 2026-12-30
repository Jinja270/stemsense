"use client";

import { Download, FileText, Trash2, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { playEarcon } from "@/lib/audioCues";
import {
  LmsApiError,
  type StudyNoteRecord,
  deleteStudyNote,
  getStudyNoteExportUrl,
  listStudyNotes,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface StudentNotesPanelProps {
  lang: LanguageCode;
  docId?: string | null;
  classId?: string | null;
  serverBaseUrl?: string | null;
  onSpeakText?: (text: string) => void;
  onCountChange?: (count: number) => void;
}

export function StudentNotesPanel({
  lang,
  docId = null,
  classId = null,
  serverBaseUrl = null,
  onSpeakText,
  onCountChange,
}: StudentNotesPanelProps) {
  const isHi = lang === "hi";
  const [notes, setNotes] = useState<StudyNoteRecord[]>([]);
  const [filterDoc, setFilterDoc] = useState("");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const list = listRef.current;
    if (!list) return;
    const buttons = Array.from(
      list.querySelectorAll<HTMLElement>(":scope > li button:not([disabled])")
    ).filter((el) => el.getClientRects().length > 0);
    if (buttons.length === 0) return;
    const curLi = target?.closest("li");
    const items = Array.from(list.querySelectorAll<HTMLLIElement>(":scope > li"));
    const curIdx = curLi ? items.indexOf(curLi) : -1;
    let nextIdx = curIdx;
    if (e.key === "ArrowDown") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
    else if (e.key === "ArrowUp") nextIdx = curIdx <= 0 ? items.length - 1 : curIdx - 1;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    const nextBtn = items[nextIdx]?.querySelector<HTMLElement>("button:not([disabled]), a[href]");
    if (nextBtn) {
      e.preventDefault();
      nextBtn.focus();
    }
  }, []);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await listStudyNotes({ docId, classId, serverBaseUrl });
      setNotes(data);
      onCountChange?.(data.length);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "अध्ययन गाइड लोड नहीं हो सके।"
            : "Could not load saved study guides."
      );
    } finally {
      setLoading(false);
    }
  }, [docId, classId, serverBaseUrl, isHi, onCountChange]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleReadAloud = (note: StudyNoteRecord) => {
    const spoken = [
      note.section_title || note.doc_title || "",
      note.summary_md,
      ...(note.key_points || []),
    ]
      .filter(Boolean)
      .join(". ");
    if (onSpeakText) {
      onSpeakText(spoken);
      return;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(spoken);
        u.lang = isHi ? "hi-IN" : "en-IN";
        window.speechSynthesis.speak(u);
      } catch {
        announceToScreenReader(spoken, "polite");
      }
    } else {
      announceToScreenReader(spoken, "polite");
    }
  };

  const handleDelete = async (note: StudyNoteRecord) => {
    try {
      await deleteStudyNote(note.id, serverBaseUrl);
      setNotes((prev) => {
        const next = prev.filter((n) => n.id !== note.id);
        onCountChange?.(next.length);
        return next;
      });
      announceToScreenReader(
        isHi ? "अध्ययन गाइड हटाया गया।" : "Study guide deleted.",
        "polite"
      );
      playEarcon("success");
    } catch (err) {
      playEarcon("error");
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not delete study guide.");
    }
  };

  const uniqueChapters = Array.from(
    new Set(notes.map((n) => n.doc_title || n.doc_id || "").filter(Boolean))
  );
  const filtered = filterDoc
    ? notes.filter((n) => (n.doc_title || n.doc_id || "") === filterDoc)
    : notes;

  return (
    <section aria-labelledby="saved-guides-heading" className="lms-card bg-[var(--bg-surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          <h3 id="saved-guides-heading" className="text-base font-bold">
            {isHi ? "मेरे सहेजे गए अध्ययन गाइड" : "My Saved Study Guides"}
          </h3>
          <span
            aria-live="polite"
            className="lms-pill px-2 py-0.5 text-[11px] font-bold mono-data bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
          >
            {filtered.length}
          </span>
        </div>

        {uniqueChapters.length > 1 && (
          <select
            aria-label={isHi ? "अध्याय फ़िल्टर" : "Filter by chapter"}
            value={filterDoc}
            onChange={(e) => {
              const next = e.target.value;
              setFilterDoc(next);
              playEarcon("tick");
              const nextCount = next
                ? notes.filter((n) => (n.doc_title || n.doc_id || "") === next).length
                : notes.length;
              announceToScreenReader(
                isHi
                  ? `${nextCount} अध्ययन गाइड दिखाए जा रहे हैं।`
                  : `Showing ${nextCount} study guide${nextCount === 1 ? "" : "s"}.`,
                "polite"
              );
            }}
            className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-semibold"
          >
            <option value="">{isHi ? "सभी अध्याय" : "All Chapters"}</option>
            {uniqueChapters.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>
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

      {loading ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isHi ? "लोड हो रहा है..." : "Loading study guides..."}
        </p>
      ) : filtered.length === 0 ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isHi
            ? "अभी कोई सहेजा गया अध्ययन गाइड नहीं है। लाइव कक्षा के दौरान नोट्स स्वतः सहेजने के लिए 'ऑटो-रिकॉर्ड नोट्स' चालू करें।"
            : "No saved study guides yet. Turn on Auto-Record Notes during a live class to capture section summaries automatically."}
        </p>
      ) : (
        <ul
          ref={listRef}
          onKeyDown={handleListKeyDown}
          aria-label={isHi ? "अध्ययन गाइड सूची" : "Saved study guides list"}
          className="space-y-3"
        >
          {filtered.map((note) => (
            <li
              key={note.id}
              className="p-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold">
                    {note.section_title || note.doc_title || (isHi ? "अध्ययन नोट" : "Study Note")}
                  </h4>
                  <p className="text-[11px] mono-data text-[var(--ink-secondary)]">
                    {note.doc_title || note.doc_id || "Lesson"}
                    {note.page_number ? ` · Page ${note.page_number}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleReadAloud(note)}
                    className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1 hover:bg-[var(--accent-soft)]"
                  >
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isHi ? "सुनें" : "Read Aloud"}</span>
                  </button>
                  <a
                    href={getStudyNoteExportUrl(note.id, serverBaseUrl)}
                    download
                    onClick={() => playEarcon("success")}
                    className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1 hover:bg-[var(--accent-soft)]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isHi ? "निर्यात .md" : "Export .md"}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleDelete(note)}
                    aria-label={isHi ? `${note.section_title || "नोट"} हटाएँ` : `Delete ${note.section_title || "study note"}`}
                    className="min-h-8 px-2 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--danger-ink)] hover:bg-[var(--danger-bg)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <p className="text-xs leading-relaxed whitespace-pre-wrap">{note.summary_md}</p>

              {note.key_points && note.key_points.length > 0 && (
                <ul className="list-disc list-inside space-y-1 text-xs text-[var(--ink-secondary)]">
                  {note.key_points.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              )}

              {note.transcript_text && (
                <details className="text-xs">
                  <summary className="cursor-pointer font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]">
                    {isHi ? "शिक्षक की प्रतिलिपि देखें" : "Show Teacher Transcript"}
                  </summary>
                  <p className="mt-1.5 p-2.5 lms-surface bg-[var(--bg-surface)] border border-[var(--border-subtle)] whitespace-pre-wrap text-[var(--ink-secondary)]">
                    {note.transcript_text}
                  </p>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
