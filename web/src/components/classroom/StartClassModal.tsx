"use client";

import {
  BookOpen,
  Check,
  FileUp,
  FolderOpen,
  Loader2,
  Radio,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { type ClassRecord } from "@/lib/lmsClient";
import { type BookShelfEntry, loadBookShelf } from "@/lib/studyTools";
import type { LanguageCode, NcertSampleInfo } from "@/types/stemsense";

export interface StartClassSelection {
  bookId?: string;
  sample?: NcertSampleInfo;
  sessionId?: string;
  sessionEntry?: BookShelfEntry;
  file?: File;
}

export interface StartClassModalProps {
  open: boolean;
  lang: LanguageCode;
  classRecord: ClassRecord | null;
  launching?: boolean;
  onClose: () => void;
  onStartClass: (cls: ClassRecord, selection: StartClassSelection) => Promise<void>;
}

const KNOWN_BOOK_TITLES: Record<string, string> = {
  "openstax-wave-optics": "Wave Optics: Interference & Diffraction",
  "openstax-dc-circuits": "DC Circuits & Kirchhoff's Rules",
  "openstax-quantum-mechanics": "Quantum Mechanics & Wave Functions",
  "openstax-calculus-integrals": "Derivatives & Riemann Integrals",
  "openstax-chem-vsepr-phase": "VSEPR Geometry & Phase Diagrams",
  "openstax-bio-central-dogma": "DNA Replication & Transcription",
};

function formatHumanTitle(raw: string, fallbackId?: string): string {
  const idKey = (fallbackId || "").trim().toLowerCase();
  if (idKey && idKey in KNOWN_BOOK_TITLES) {
    return KNOWN_BOOK_TITLES[idKey];
  }
  const cleaned = raw
    .replace(/\.(pdf|epub|docx|pptx|html|htm|md|txt|png|jpe?g|webp)$/i, "")
    .replace(/\s*[-–—]\s*(openstax|ncert)-[a-z0-9-]+$/i, "")
    .trim();
  const lower = cleaned.toLowerCase();
  if (lower in KNOWN_BOOK_TITLES) {
    return KNOWN_BOOK_TITLES[lower];
  }
  if (/^(openstax|ncert)-[a-z0-9-]+$/i.test(cleaned)) {
    return cleaned
      .replace(/^(openstax|ncert)-/i, "")
      .split("-")
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
      .join(" ");
  }
  return cleaned || (fallbackId ? formatHumanTitle(fallbackId) : "Textbook Chapter");
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "button:not([disabled])",
    "a[href]",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  );
}

const SHELF_STORAGE_KEY = "stemsense.bookshelf.v1";

function removeSessionFromLocalShelf(sessionId: string): BookShelfEntry[] {
  const remaining = loadBookShelf().filter((entry) => entry.sessionId !== sessionId);
  try {
    window.localStorage.setItem(SHELF_STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // ignore storage errors
  }
  return remaining.filter((entry) => entry.source === "upload" && Boolean(entry.sessionId));
}

type SourceTab = "openstax" | "sessions" | "upload";

export function StartClassModal({
  open,
  lang,
  classRecord,
  launching = false,
  onClose,
  onStartClass,
}: StartClassModalProps) {
  const isHi = lang === "hi";
  const headingId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<SourceTab>("openstax");
  const [samples, setSamples] = useState<NcertSampleInfo[]>([]);
  const [samplesLoading, setSamplesLoading] = useState(false);
  const [samplesError, setSamplesError] = useState<string | null>(null);
  const [uploadedSessions, setUploadedSessions] = useState<BookShelfEntry[]>([]);

  const [selectedSampleId, setSelectedSampleId] = useState<string>("");
  const [selectedSessionKey, setSelectedSessionKey] = useState<string>("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [validatingSession, setValidatingSession] = useState(false);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setLocalError(null);
    setSelectedFile(null);
    setTab("openstax");

    // Load previously uploaded PDF/photo sessions from local bookshelf
    const shelf = loadBookShelf().filter(
      (entry) => entry.source === "upload" && Boolean(entry.sessionId)
    );
    setUploadedSessions(shelf);
    setSelectedSessionKey(shelf[0]?.docKey ?? "");

    // Fetch curated OpenStax / NCERT sample chapters
    const ctrl = new AbortController();
    setSamplesLoading(true);
    setSamplesError(null);
    void (async () => {
      try {
        const res = await fetch("/api/v1/samples", { signal: ctrl.signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { samples?: NcertSampleInfo[] };
        const list = Array.isArray(data.samples) ? data.samples : [];
        setSamples(list);
        const preferred =
          list.find((s) => s.sample_id === "openstax-wave-optics") ??
          list.find((s) => s.collection === "openstax") ??
          list[0];
        setSelectedSampleId(preferred?.sample_id ?? "");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setSamplesError(
          isHi
            ? "पाठ्यपुस्तक सूची लोड नहीं हो सकी। आप नया PDF/फ़ोटो अपलोड कर सकते हैं।"
            : "Could not load sample chapters. You can still upload a PDF or photo."
        );
      } finally {
        setSamplesLoading(false);
      }
    })();

    const focusTimer = window.setTimeout(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = getFocusableElements(dialog);
      (focusables[0] ?? dialog).focus();
    }, 0);

    return () => {
      ctrl.abort();
      window.clearTimeout(focusTimer);
      previousFocusRef.current?.focus();
    };
  }, [open, isHi]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !launching) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, launching, onClose]);

  const openstaxSamples = useMemo(
    () => samples.filter((s) => s.collection === "openstax" || s.sample_id.startsWith("openstax-")),
    [samples]
  );
  const otherSamples = useMemo(
    () => samples.filter((s) => !(s.collection === "openstax" || s.sample_id.startsWith("openstax-"))),
    [samples]
  );
  const curatedChapters = useMemo(
    () => (openstaxSamples.length > 0 ? openstaxSamples : samples),
    [openstaxSamples, samples]
  );

  if (!open || !classRecord) return null;

  const canConfirm =
    !launching &&
    !validatingSession &&
    ((tab === "openstax" && Boolean(selectedSampleId)) ||
      (tab === "sessions" && Boolean(selectedSessionKey)) ||
      (tab === "upload" && Boolean(selectedFile)));

  const handleConfirm = async () => {
    setLocalError(null);
    if (tab === "openstax") {
      const sample = samples.find((s) => s.sample_id === selectedSampleId);
      if (!sample) {
        setLocalError(
          isHi ? "कृपया पढ़ाने के लिए एक अध्याय चुनें।" : "Please choose a chapter to teach."
        );
        return;
      }
      await onStartClass(classRecord, { bookId: sample.sample_id, sample });
      return;
    }
    if (tab === "sessions") {
      const entry = uploadedSessions.find((s) => s.docKey === selectedSessionKey);
      if (!entry) {
        setLocalError(
          isHi
            ? "कृपया पहले अपलोड किया गया कोई सत्र चुनें।"
            : "Please select a previously uploaded session."
        );
        return;
      }
      setValidatingSession(true);
      try {
        const probePage = Math.max(1, entry.lastPage || 1);
        const probeRes = await fetch(
          `/api/v1/sessions/${encodeURIComponent(entry.sessionId)}/prefetch/${probePage}`,
          { method: "POST" }
        );
        if (probeRes.status === 404) {
          const remaining = removeSessionFromLocalShelf(entry.sessionId);
          setUploadedSessions(remaining);
          setSelectedSessionKey(remaining[0]?.docKey ?? "");
          setLocalError(
            isHi
              ? `"${formatHumanTitle(entry.filename, entry.sessionId)}" सर्वर पर समाप्त हो गया है। कृपया PDF पुनः अपलोड करें।`
              : `"${formatHumanTitle(entry.filename, entry.sessionId)}" has expired on the server. Please re-upload the PDF.`
          );
          return;
        }
      } catch {
        // Proceed if probe cannot reach server; launch handler will surface network error cleanly.
      } finally {
        setValidatingSession(false);
      }
      await onStartClass(classRecord, { sessionId: entry.sessionId, sessionEntry: entry });
      return;
    }
    if (!selectedFile) {
      setLocalError(
        isHi ? "कृपया एक PDF या फ़ोटो फ़ाइल चुनें।" : "Please choose a PDF or photo file."
      );
      return;
    }
    await onStartClass(classRecord, { file: selectedFile });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !launching) onClose();
      }}
    >
      <dialog
        ref={dialogRef}
        open
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descId}
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[90vh] m-auto p-0 flex flex-col lms-modal bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-strong)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)]">
          <div className="min-w-0">
            <h2 id={headingId} className="text-lg font-bold tracking-tight">
              {isHi ? "लाइव कक्षा शुरू करें" : "Start Live Class"}
            </h2>
            <p id={descId} className="text-xs text-[var(--ink-secondary)] mt-0.5">
              {isHi
                ? `${classRecord.name} (${classRecord.code}) के लिए पढ़ाने वाली पाठ्यपुस्तक या अध्याय चुनें।`
                : `Choose the textbook chapter or document to teach in ${classRecord.name} (${classRecord.code}).`}
            </p>
          </div>
          <button
            type="button"
            disabled={launching}
            onClick={onClose}
            aria-label={isHi ? "बंद करें" : "Close modal"}
            className="min-h-9 min-w-9 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 pt-4 pb-2 border-b border-[var(--border-subtle)]">
          <div
            role="tablist"
            aria-label={isHi ? "सामग्री स्रोत" : "Lesson source"}
            className="flex flex-wrap gap-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "openstax"}
              onClick={() => {
                setTab("openstax");
                setLocalError(null);
              }}
              className={`min-h-9 px-3 lms-control text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                tab === "openstax"
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? "OpenStax अध्याय" : "OpenStax Chapters"}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === "sessions"}
              onClick={() => {
                setTab("sessions");
                setLocalError(null);
              }}
              className={`min-h-9 px-3 lms-control text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                tab === "sessions"
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isHi
                  ? `अपलोड सत्र (${uploadedSessions.length})`
                  : `Uploaded Sessions (${uploadedSessions.length})`}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === "upload"}
              onClick={() => {
                setTab("upload");
                setLocalError(null);
              }}
              className={`min-h-9 px-3 lms-control text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                tab === "upload"
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <FileUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? "नया PDF / फ़ोटो" : "Upload New PDF / Photo"}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {localError && (
            <div
              role="alert"
              className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
            >
              {localError}
            </div>
          )}

          {tab === "openstax" && (
            <div role="tabpanel" aria-label={isHi ? "OpenStax अध्याय" : "OpenStax Chapters"} className="space-y-3">
              {samplesLoading ? (
                <div className="p-6 text-center text-sm text-[var(--ink-secondary)] inline-flex items-center justify-center gap-2 w-full">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>{isHi ? "पाठ्यपुस्तक अध्याय लोड हो रहे हैं..." : "Loading textbook chapters..."}</span>
                </div>
              ) : samplesError ? (
                <div
                  role="alert"
                  className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
                >
                  {samplesError}
                </div>
              ) : curatedChapters.length === 0 ? (
                <p className="text-sm text-[var(--ink-secondary)]">
                  {isHi
                    ? "कोई पहले से लोड अध्याय नहीं मिला। 'नया PDF / फ़ोटो' टैब से फ़ाइल अपलोड करें।"
                    : "No curated chapters found. Use the Upload New PDF / Photo tab to start teaching."}
                </p>
              ) : (
                <fieldset className="space-y-2 m-0 p-0 border-0">
                  <legend className="text-xs font-semibold text-[var(--ink-secondary)] mb-2">
                    {isHi
                      ? "पढ़ाने के लिए एक अध्याय चुनें:"
                      : "Select a chapter to open for your class:"}
                  </legend>
                  {curatedChapters.map((sample) => {
                    const checked = selectedSampleId === sample.sample_id;
                    const cleanTitle = formatHumanTitle(sample.title, sample.sample_id);
                    return (
                      <label
                        key={sample.sample_id}
                        className={`flex items-start gap-3 p-3 lms-control cursor-pointer transition-colors ${
                          checked
                            ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="start-class-sample"
                          value={sample.sample_id}
                          checked={checked}
                          onChange={() => setSelectedSampleId(sample.sample_id)}
                          className="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-bold leading-snug">{cleanTitle}</span>
                            {checked && (
                              <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1 shrink-0">
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>{isHi ? "चयनित" : "Selected"}</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-semibold mono-data text-[var(--ink-secondary)] mt-0.5">
                            {sample.subject} · {sample.grade}
                          </p>
                          {sample.highlight && (
                            <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-relaxed">
                              {sample.highlight}
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}

                  {openstaxSamples.length > 0 && otherSamples.length > 0 && (
                    <div className="pt-2 space-y-2">
                      <p className="text-xs font-bold mono-data text-[var(--ink-secondary)]">
                        {isHi ? "अतिरिक्त NCERT नमूना पृष्ठ" : "Additional NCERT Sample Pages"}
                      </p>
                      {otherSamples.map((sample) => {
                        const checked = selectedSampleId === sample.sample_id;
                        const cleanTitle = formatHumanTitle(sample.title, sample.sample_id);
                        return (
                          <label
                            key={sample.sample_id}
                            className={`flex items-start gap-3 p-3 lms-control cursor-pointer transition-colors ${
                              checked
                                ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]"
                                : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]"
                            }`}
                          >
                            <input
                              type="radio"
                              name="start-class-sample"
                              value={sample.sample_id}
                              checked={checked}
                              onChange={() => setSelectedSampleId(sample.sample_id)}
                              className="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sm font-bold leading-snug">{cleanTitle}</span>
                                {checked && (
                                  <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1 shrink-0">
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                    <span>{isHi ? "चयनित" : "Selected"}</span>
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-semibold mono-data text-[var(--ink-secondary)] mt-0.5">
                                {sample.subject} · {sample.grade}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>
              )}
            </div>
          )}

          {tab === "sessions" && (
            <div role="tabpanel" aria-label={isHi ? "अपलोड सत्र" : "Uploaded Sessions"} className="space-y-2">
              {uploadedSessions.length === 0 ? (
                <div className="p-6 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-center space-y-2">
                  <FolderOpen className="w-7 h-7 mx-auto text-[var(--ink-secondary)]" aria-hidden="true" />
                  <p className="text-sm font-semibold">
                    {isHi ? "अभी कोई अपलोड किया गया सत्र नहीं है" : "No uploaded sessions yet"}
                  </p>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {isHi
                      ? "कोई OpenStax अध्याय चुनें या 'नया PDF / फ़ोटो' टैब से फ़ाइल अपलोड करें।"
                      : "Pick an OpenStax chapter or upload a PDF/photo from the next tab."}
                  </p>
                </div>
              ) : (
                <fieldset className="space-y-2 m-0 p-0 border-0">
                  <legend className="text-xs font-semibold text-[var(--ink-secondary)] mb-2">
                    {isHi
                      ? "पहले से अपलोड किया गया दस्तावेज़ चुनें:"
                      : "Select a previously uploaded PDF or photo session:"}
                  </legend>
                  {uploadedSessions.map((entry) => {
                    const checked = selectedSessionKey === entry.docKey;
                    const cleanTitle = formatHumanTitle(entry.filename, entry.sessionId);
                    return (
                      <label
                        key={entry.docKey}
                        className={`flex items-start gap-3 p-3 lms-control cursor-pointer transition-colors ${
                          checked
                            ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="start-class-session"
                          value={entry.docKey}
                          checked={checked}
                          onChange={() => setSelectedSessionKey(entry.docKey)}
                          className="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-bold leading-snug truncate">{cleanTitle}</span>
                            {checked && (
                              <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1 shrink-0">
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>{isHi ? "चयनित" : "Selected"}</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-semibold mono-data text-[var(--ink-secondary)] mt-0.5">
                            {isHi
                              ? `पृष्ठ ${entry.lastPage} / ${entry.totalPages}`
                              : `Page ${entry.lastPage} of ${entry.totalPages}`}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </fieldset>
              )}
            </div>
          )}

          {tab === "upload" && (
            <div role="tabpanel" aria-label={isHi ? "नया PDF / फ़ोटो" : "Upload New PDF / Photo"} className="space-y-3">
              <div className="p-5 lms-surface border-2 border-dashed border-[var(--border-muted)] bg-[var(--bg-canvas)] text-center space-y-3">
                <FileUp className="w-8 h-8 mx-auto text-[var(--accent)]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-bold">
                    {isHi ? "कक्षा के लिए नया PDF या पृष्ठ फ़ोटो चुनें" : "Choose a new PDF or textbook page photo"}
                  </p>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {isHi
                      ? "PDF, PNG, JPG या WEBP समर्थित हैं।"
                      : "Supports PDF, PNG, JPG, or WEBP files."}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  id="start-class-file-input"
                  type="file"
                  accept=".pdf,image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setSelectedFile(file);
                    setLocalError(null);
                  }}
                  className="sr-only"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-10 px-4 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
                >
                  <FileUp className="w-4 h-4" aria-hidden="true" />
                  <span>{isHi ? "फ़ाइल चुनें" : "Browse File"}</span>
                </button>
                {selectedFile && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <span className="lms-pill px-3 py-1 text-xs font-bold bg-[var(--accent-soft)] border border-[var(--accent)] text-[var(--ink-primary)] inline-flex items-center gap-1.5 max-w-full">
                      <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      <span className="truncate">{selectedFile.name}</span>
                      <span className="mono-data text-[var(--ink-secondary)] shrink-0">
                        ({Math.max(1, Math.round(selectedFile.size / 1024))} KB)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = "";
                      }}
                      className="text-xs font-bold text-[var(--danger-ink)] underline"
                    >
                      {isHi ? "हटाएँ" : "Clear"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)]">
          <button
            type="button"
            disabled={launching}
            onClick={onClose}
            className="min-h-10 px-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            {isHi ? "रद्द करें" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => void handleConfirm()}
            className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {launching ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Radio className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {launching
                ? isHi
                  ? "शुरू हो रहा है..."
                  : "Starting..."
                : isHi
                  ? "कक्षा शुरू करें व पुस्तक खोलें"
                  : "Start Class & Open Textbook"}
            </span>
          </button>
        </div>
      </dialog>
    </div>
  );
}
