"use client";

import {
  Bookmark,
  BookOpen,
  Download,
  Flag,
  Mic,
  MicOff,
  Plus,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MathView } from "@/components/MathView";
import { useBackgroundInert } from "@/components/SrAnnouncer";
import {
  type AccessibleFontId,
  type BookmarkEntry,
  type BookShelfEntry,
} from "@/lib/studyTools";
import { clearTtsClientCache, stopAllAppAudio } from "@/lib/ttsClient";
import type { LanguageCode } from "@/types/stemsense";

export type StudyToolsTab = "bookmarks" | "pronunciation" | "shelf" | "math" | "export";

interface StudyToolsModalProps {
  open: boolean;
  initialTab?: StudyToolsTab;
  lang: LanguageCode;
  screenReaderMode?: boolean;
  fontId: AccessibleFontId;
  readingRuler: boolean;
  bookmarks: BookmarkEntry[];
  pronunciationMap: Record<string, string>;
  bookShelf: BookShelfEntry[];
  canExportDiagram: boolean;
  isExportingAudio: boolean;
  onClose: () => void;
  onChangeFont: (font: AccessibleFontId) => void;
  onToggleRuler: () => void;
  onAddBookmark: (note: string) => void;
  onDeleteBookmark: (id: string) => void;
  onJumpBookmark: (bm: BookmarkEntry) => void;
  onSavePronunciationMap: (next: Record<string, string>) => void;
  onOpenShelfEntry: (entry: BookShelfEntry) => void;
  onSpeakText: (text: string) => void;
  onExportMp3: () => void;
  onExportBrf: () => void;
  onExportHtmlPack: () => void;
  onExportTactileSvg: () => void;
  onFlagTeacherReview: () => void;
}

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
  } else {
    if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }
}

export function StudyToolsModal({
  open,
  initialTab = "bookmarks",
  lang,
  screenReaderMode = false,
  fontId,
  readingRuler,
  bookmarks,
  pronunciationMap,
  bookShelf,
  canExportDiagram,
  isExportingAudio,
  onClose,
  onChangeFont,
  onToggleRuler,
  onAddBookmark,
  onDeleteBookmark,
  onJumpBookmark,
  onSavePronunciationMap,
  onOpenShelfEntry,
  onSpeakText,
  onExportMp3,
  onExportBrf,
  onExportHtmlPack,
  onExportTactileSvg,
  onFlagTeacherReview,
}: StudyToolsModalProps) {
  const [tab, setTab] = useState<StudyToolsTab>(initialTab);
  const [bmNote, setBmNote] = useState("");
  const [pronWord, setPronWord] = useState("");
  const [pronSpoken, setPronSpoken] = useState("");
  const [mathInput, setMathInput] = useState("");
  const [mathLatex, setMathLatex] = useState("");
  const [mathLoading, setMathLoading] = useState(false);
  const [mathError, setMathError] = useState<string | null>(null);
  const [copiedLatex, setCopiedLatex] = useState(false);
  const [mathRecording, setMathRecording] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const mathRecorderRef = useRef<MediaRecorder | null>(null);
  const mathStreamRef = useRef<MediaStream | null>(null);
  const mathChunksRef = useRef<Blob[]>([]);
  const abortTranscriptionRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const titleId = useId();
  const baseId = useId();

  useBackgroundInert(open);

  const speakIfVoice = useCallback(
    (msg: string) => {
      if (!screenReaderMode) onSpeakText(msg);
    },
    [onSpeakText, screenReaderMode]
  );

  const onSpeakRef = useRef(speakIfVoice);
  onSpeakRef.current = speakIfVoice;

  const stopMathMic = useCallback((cancelTranscription = false) => {
    if (cancelTranscription) {
      abortTranscriptionRef.current = true;
    }
    const rec = mathRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    mathRecorderRef.current = null;
    if (mathStreamRef.current) {
      mathStreamRef.current.getTracks().forEach((t) => t.stop());
      mathStreamRef.current = null;
    }
    setMathRecording(false);
  }, []);

  useEffect(() => {
    if (open) {
      previouslyFocusedRef.current =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
      setTab(initialTab);
      setStatusMsg("");
      abortTranscriptionRef.current = false;
      onSpeakRef.current(
        lang === "hi" ? "अध्ययन उपकरण खुले।" : "Study tools opened."
      );
      const timer = window.setTimeout(() => headingRef.current?.focus(), 0);
      return () => {
        window.clearTimeout(timer);
        const prev = previouslyFocusedRef.current;
        previouslyFocusedRef.current = null;
        if (prev && typeof prev.focus === "function" && prev !== document.body) {
          window.setTimeout(() => {
            if (document.body.contains(prev)) prev.focus();
          }, 0);
        }
      };
    } else {
      stopMathMic(true);
    }
  }, [open, initialTab, stopMathMic]);

  useEffect(() => {
    return () => {
      stopMathMic(true);
    };
  }, [stopMathMic]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const tabs: Array<{ id: StudyToolsTab; labelEn: string; labelHi: string }> = [
    { id: "bookmarks", labelEn: "Bookmarks", labelHi: "बुकमार्क" },
    { id: "pronunciation", labelEn: "Pronunciation", labelHi: "उच्चारण" },
    { id: "shelf", labelEn: "Book Shelf", labelHi: "पुस्तकें" },
    { id: "math", labelEn: "Dictate Math", labelHi: "गणित लिखें" },
    { id: "export", labelEn: "Export & Font", labelHi: "निर्यात व फ़ॉन्ट" },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = tabs[nextIdx];
      setTab(target.id);
      tabRefs.current[target.id]?.focus();
      speakIfVoice(lang === "hi" ? target.labelHi : target.labelEn);
    }
  };

  const handleAddPron = () => {
    const w = pronWord.trim();
    const s = pronSpoken.trim();
    if (!w || !s) return;
    const next = { ...pronunciationMap, [w]: s };
    clearTtsClientCache();
    onSavePronunciationMap(next);
    setPronWord("");
    setPronSpoken("");
    const msg =
      lang === "hi"
        ? `उच्चारण जोड़ा गया: ${w} → ${s}`
        : `Added pronunciation: ${w} as ${s}.`;
    setStatusMsg(msg);
    speakIfVoice(msg);
  };

  const handleRemovePron = (word: string) => {
    const next = { ...pronunciationMap };
    delete next[word];
    clearTtsClientCache();
    onSavePronunciationMap(next);
    const msg =
      lang === "hi" ? `उच्चारण हटाया गया: ${word}` : `Removed pronunciation for ${word}.`;
    setStatusMsg(msg);
    speakIfVoice(msg);
  };

  const handleConvertMath = async (override?: string) => {
    const clean = (override ?? mathInput).trim();
    if (!clean) return;
    setMathLoading(true);
    setMathError(null);
    setCopiedLatex(false);
    try {
      const res = await fetch("/api/v1/tutor/dictate-math", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spoken_text: clean, lang }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { latex: string };
      setMathLatex(data.latex || "");
      const msg =
        lang === "hi" ? "LaTeX समीकरण तैयार है।" : "Converted spoken math to LaTeX.";
      setStatusMsg(msg);
      speakIfVoice(msg);
    } catch {
      const msg =
        lang === "hi"
          ? "समीकरण रूपांतरण विफल रहा।"
          : "Could not convert spoken math right now.";
      setMathError(msg);
      setStatusMsg(msg);
      speakIfVoice(msg);
    } finally {
      setMathLoading(false);
    }
  };

  const toggleMathMic = async () => {
    if (mathRecording) {
      stopMathMic(false);
      return;
    }
    abortTranscriptionRef.current = false;
    setMathError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const msg =
        lang === "hi"
          ? "इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है।"
          : "Microphone is unavailable in this browser.";
      setMathError(msg);
      setStatusMsg(msg);
      speakIfVoice(msg);
      return;
    }
    try {
      stopAllAppAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mathStreamRef.current = stream;
      const rec = new MediaRecorder(stream);
      mathChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) mathChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (mathStreamRef.current === stream) {
          mathStreamRef.current = null;
        }
        const blob = new Blob(mathChunksRef.current, { type: rec.mimeType || "audio/webm" });
        mathChunksRef.current = [];
        if (abortTranscriptionRef.current || blob.size < 200) return;
        setMathLoading(true);
        try {
          const fd = new FormData();
          fd.append("file", blob, "math.webm");
          fd.append("lang", lang);
          const r = await fetch("/api/v1/stt/transcribe", { method: "POST", body: fd });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const d = (await r.json()) as { text?: string };
          const spoken = (d.text || "").trim();
          if (spoken && !abortTranscriptionRef.current) {
            setMathInput(spoken);
            await handleConvertMath(spoken);
          } else {
            setMathLoading(false);
          }
        } catch {
          const msg =
            lang === "hi"
              ? "आवाज़ ट्रांसक्राइब नहीं हो सकी। लिखकर प्रयास करें।"
              : "Could not transcribe voice. Try typing.";
          setMathError(msg);
          setStatusMsg(msg);
          speakIfVoice(msg);
          setMathLoading(false);
        }
      };
      mathRecorderRef.current = rec;
      rec.start(250);
      setMathRecording(true);
      const msg = lang === "hi" ? "माइक्रोफ़ोन रिकॉर्ड कर रहा है…" : "Recording spoken math…";
      setStatusMsg(msg);
      speakIfVoice(msg);
    } catch {
      const msg =
        lang === "hi"
          ? "माइक्रोफ़ोन की अनुमति नहीं मिली।"
          : "Microphone permission denied.";
      setMathError(msg);
      setStatusMsg(msg);
      speakIfVoice(msg);
    }
  };

  return (
    <dialog
      open
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[110] m-0 h-full w-full max-w-none max-h-none border-0 bg-transparent flex items-center justify-center p-4"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-[var(--backdrop)]"
      />
      <div
        ref={dialogRef}
        onKeyDown={(e) => trapTabKey(e, dialogRef.current)}
        className="relative z-10 w-full max-w-2xl max-h-[85vh] flex flex-col border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3">
          <h2
            ref={headingRef}
            tabIndex={-1}
            id={titleId}
            className="text-base font-bold outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {lang === "hi" ? "अध्ययन उपकरण (Study Tools)" : "Study Tools"}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={lang === "hi" ? "बंद करें" : "Close Study Tools"}
            className="w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label={lang === "hi" ? "अध्ययन उपकरण टैब" : "Study tools sections"}
          className="flex flex-wrap border-b border-[var(--border-strong)] bg-[var(--bg-plate)] px-2 pt-2 gap-1"
        >
          {tabs.map((t, idx) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`${baseId}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`${baseId}-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => {
                setTab(t.id);
                speakIfVoice(lang === "hi" ? t.labelHi : t.labelEn);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`px-3 py-2 text-xs font-bold border-t-[1.5px] border-x-[1.5px] ${
                tab === t.id
                  ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              {lang === "hi" ? t.labelHi : t.labelEn}
            </button>
          ))}
        </div>

        {/* Body */}
        <div
          role="tabpanel"
          id={`${baseId}-panel-${tab}`}
          aria-labelledby={`${baseId}-tab-${tab}`}
          className="flex-1 overflow-y-auto p-4 flex flex-col gap-4"
        >
          {tab === "bookmarks" && (
            <>
              <div className="flex flex-col sm:flex-row gap-2">
                <label htmlFor={`${baseId}-bm-note`} className="sr-only">
                  {lang === "hi" ? "बुकमार्क नोट" : "Bookmark study note"}
                </label>
                <input
                  id={`${baseId}-bm-note`}
                  type="text"
                  value={bmNote}
                  onChange={(e) => setBmNote(e.target.value)}
                  placeholder={
                    lang === "hi"
                      ? "इस बुकमार्क के लिए नोट लिखें…"
                      : "Optional study note for this section…"
                  }
                  className="flex-1 h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    onAddBookmark(bmNote.trim());
                    setBmNote("");
                    const msg = lang === "hi" ? "बुकमार्क सहेजा गया।" : "Bookmark saved.";
                    setStatusMsg(msg);
                    speakIfVoice(msg);
                  }}
                  className="h-10 px-4 inline-flex items-center justify-center gap-1.5 bg-[var(--accent)] text-[var(--accent-ink)] font-bold text-xs border-[1.5px] border-[var(--accent)]"
                >
                  <Bookmark className="w-4 h-4" aria-hidden="true" />
                  <span>{lang === "hi" ? "बुकमार्क जोड़ें" : "Save Bookmark"}</span>
                </button>
              </div>
              {bookmarks.length === 0 ? (
                <p className="text-sm text-[var(--ink-secondary)]">
                  {lang === "hi"
                    ? "अभी कोई बुकमार्क नहीं है। पढ़ने के दौरान B दबाकर बुकमार्क जोड़ें।"
                    : "No bookmarks yet. Press B while reading to save any page or diagram."}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {bookmarks.map((bm) => (
                    <li
                      key={bm.id}
                      className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] p-3 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onJumpBookmark(bm);
                          onClose();
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-sm font-bold text-[var(--ink-primary)] truncate">
                          P{bm.pageNumber} · {bm.label}
                        </p>
                        {bm.note && (
                          <p className="text-xs text-[var(--ink-secondary)] mt-0.5">{bm.note}</p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBookmark(bm.id);
                          const msg = lang === "hi" ? "बुकमार्क हटाया गया।" : "Bookmark deleted.";
                          setStatusMsg(msg);
                          speakIfVoice(msg);
                        }}
                        aria-label="Delete bookmark"
                        className="w-8 h-8 inline-flex items-center justify-center border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === "pronunciation" && (
            <>
              <p className="text-xs text-[var(--ink-secondary)]">
                {lang === "hi"
                  ? "कठिन वैज्ञानिक शब्दों या नामों का उच्चारण यहाँ तय करें। बदलाव तुरंत सभी वाचन पर लागू होगा।"
                  : "Override how specific scientific terms or names are spoken aloud. Changes apply immediately to future narration."}
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <label htmlFor={`${baseId}-pron-word`} className="sr-only">
                  {lang === "hi" ? "मूल शब्द" : "Word to override"}
                </label>
                <input
                  id={`${baseId}-pron-word`}
                  type="text"
                  value={pronWord}
                  onChange={(e) => setPronWord(e.target.value)}
                  placeholder={lang === "hi" ? "मूल शब्द (जैसे Huygens)" : "Word (e.g. Huygens)"}
                  className="flex-1 h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm"
                />
                <label htmlFor={`${baseId}-pron-spoken`} className="sr-only">
                  {lang === "hi" ? "उच्चारण कैसे बोलें" : "Spoken pronunciation"}
                </label>
                <input
                  id={`${baseId}-pron-spoken`}
                  type="text"
                  value={pronSpoken}
                  onChange={(e) => setPronSpoken(e.target.value)}
                  placeholder={lang === "hi" ? "कैसे बोलें (जैसे Hoy-gens)" : "Say as (e.g. Hoy-gens)"}
                  className="flex-1 h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm"
                />
                <button
                  type="button"
                  onClick={handleAddPron}
                  className="h-10 px-3 inline-flex items-center justify-center gap-1 bg-[var(--accent)] text-[var(--accent-ink)] font-bold text-xs"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>{lang === "hi" ? "जोड़ें" : "Add"}</span>
                </button>
              </div>
              {Object.keys(pronunciationMap).length === 0 ? (
                <p className="text-sm text-[var(--ink-secondary)]">
                  {lang === "hi" ? "कोई कस्टम उच्चारण नहीं है।" : "No custom pronunciations yet."}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {Object.entries(pronunciationMap).map(([word, spoken]) => (
                    <li
                      key={word}
                      className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 text-sm">
                        <strong>{word}</strong> → <span className="mono-data">{spoken}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSpeakText(spoken)}
                          aria-label={`Test pronunciation of ${word}`}
                          className="w-8 h-8 inline-flex items-center justify-center border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemovePron(word)}
                          aria-label={`Remove ${word}`}
                          className="w-8 h-8 inline-flex items-center justify-center border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === "shelf" && (
            <>
              {bookShelf.length === 0 ? (
                <p className="text-sm text-[var(--ink-secondary)]">
                  {lang === "hi"
                    ? "आपकी पुस्तक सूची अभी खाली है।"
                    : "Your recent books and chapters will appear here automatically."}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {bookShelf.map((item) => (
                    <li
                      key={item.docKey}
                      className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate flex items-center gap-1.5">
                          <BookOpen className="w-4 h-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                          <span className="truncate">{item.filename}</span>
                        </p>
                        <p className="mono-data text-xs text-[var(--ink-secondary)] mt-0.5">
                          {lang === "hi"
                            ? `अंतिम पृष्ठ ${item.lastPage} / ${item.totalPages}`
                            : `Last read: Page ${item.lastPage} of ${item.totalPages}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenShelfEntry(item);
                          onClose();
                        }}
                        className="h-8 px-3 shrink-0 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold"
                      >
                        {lang === "hi" ? "खोलें" : "Open"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === "math" && (
            <>
              <p className="text-xs text-[var(--ink-secondary)]">
                {lang === "hi"
                  ? "बोलचाल में समीकरण लिखें (जैसे 'v equals u plus a t') और उसे तुरंत LaTeX में बदलें।"
                  : "Type a spoken math/physics phrase (e.g. 'distance BC equals v sub 1 times tau') to convert into clean LaTeX."}
              </p>
              <div className="flex gap-2">
                <label htmlFor={`${baseId}-math-input`} className="sr-only">
                  {lang === "hi" ? "बोलचाल में गणित का समीकरण" : "Spoken math equation"}
                </label>
                <input
                  id={`${baseId}-math-input`}
                  type="text"
                  value={mathInput}
                  onChange={(e) => setMathInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleConvertMath();
                  }}
                  placeholder="e.g. v squared equals u squared plus 2 a s"
                  className="flex-1 h-10 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm"
                />
                <button
                  type="button"
                  onClick={() => void toggleMathMic()}
                  aria-label={mathRecording ? "Stop recording" : "Speak math equation"}
                  className={`h-10 px-3 inline-flex items-center gap-1.5 text-xs font-bold border-[1.5px] ${
                    mathRecording
                      ? "bg-[var(--danger-bg)] text-[var(--danger-ink)] border-[var(--danger-border)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {mathRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{mathRecording ? (lang === "hi" ? "रोकें" : "Stop") : lang === "hi" ? "बोलें" : "Speak"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleConvertMath()}
                  disabled={mathLoading}
                  className="h-10 px-4 inline-flex items-center gap-1.5 bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold disabled:opacity-50"
                >
                  <span>{mathLoading ? "…" : lang === "hi" ? "बदलें" : "Convert"}</span>
                </button>
              </div>
              {mathError && (
                <p role="alert" className="text-xs font-bold text-[var(--danger-ink)]">
                  {mathError}
                </p>
              )}
              {mathLatex && (
                <div className="border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-4 flex flex-col gap-3">
                  <div className="text-2xl text-[var(--ink-primary)]">
                    <MathView latex={mathLatex} displayMode={true} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="mono-data text-xs bg-[var(--bg-surface)] border border-[var(--border-strong)] px-2 py-1">
                      {mathLatex}
                    </code>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(mathLatex);
                          setCopiedLatex(true);
                          setStatusMsg(lang === "hi" ? "LaTeX क्लिपबोर्ड पर कॉपी हो गया।" : "Copied LaTeX to clipboard.");
                        }}
                        className="h-8 px-3 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold"
                      >
                        {copiedLatex ? "Copied" : "Copy LaTeX"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSpeakText(mathInput)}
                        className="h-8 px-3 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold"
                      >
                        Speak
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === "export" && (
            <>
              <div className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] p-3 flex flex-col gap-2">
                <p className="text-xs font-bold">
                  {lang === "hi" ? "पठनीय फ़ॉन्ट और स्क्रीन रूलर" : "Accessible Font & Reading Ruler"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["default", "Default Sans"],
                      ["hyperlegible", "Atkinson Hyperlegible"],
                      ["dyslexic", "OpenDyslexic"],
                    ] as Array<[AccessibleFontId, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChangeFont(id)}
                      className={`h-8 px-3 text-xs font-bold border-[1.5px] ${
                        fontId === id
                          ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                          : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={onToggleRuler}
                    aria-pressed={readingRuler}
                    className={`h-8 px-3 text-xs font-bold border-[1.5px] ${
                      readingRuler
                        ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                        : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)]"
                    }`}
                  >
                    {lang === "hi"
                      ? `रीडिंग रूलर: ${readingRuler ? "चालू" : "बंद"}`
                      : `Reading Ruler: ${readingRuler ? "ON" : "OFF"}`}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onExportMp3}
                  disabled={isExportingAudio}
                  className="h-11 px-3 inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold disabled:opacity-50"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {isExportingAudio
                      ? lang === "hi"
                        ? "MP3 बन रहा है…"
                        : "Generating MP3…"
                      : lang === "hi"
                        ? "पृष्ठ MP3 डाउनलोड करें"
                        : "Download Page Audio (MP3)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onExportBrf}
                  className="h-11 px-3 inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)]"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {lang === "hi" ? "ब्रेल फ़ाइल (.BRF)" : "Download Braille (.BRF)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onExportHtmlPack}
                  className="h-11 px-3 inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)]"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {lang === "hi" ? "ऑफ़लाइन स्टडी पैक (HTML)" : "Offline Study Pack (HTML)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onExportTactileSvg}
                  disabled={!canExportDiagram}
                  className="h-11 px-3 inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {lang === "hi" ? "स्पर्श आरेख (SVG)" : "Tactile Diagram (SVG)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onFlagTeacherReview}
                  className="sm:col-span-2 h-10 px-3 inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-ink)] text-xs font-bold"
                >
                  <Flag className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {lang === "hi"
                      ? "शिक्षक समीक्षा के लिए चिह्नित करें (JSON टिकट)"
                      : "Flag Current Block for Teacher Review (JSON)"}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
        <div className="px-4 py-2 border-t border-[var(--border-strong)] bg-[var(--bg-chrome)] text-xs mono-data flex justify-between gap-2">
          <output aria-live="polite" aria-atomic="true">
            {statusMsg || (lang === "hi" ? "तैयार" : "Ready")}
          </output>
          <span className="text-[var(--ink-secondary)] shrink-0">
            {lang === "hi" ? "बंद करने के लिए Esc" : "Esc to close"}
          </span>
        </div>
      </div>
    </dialog>
  );
}
