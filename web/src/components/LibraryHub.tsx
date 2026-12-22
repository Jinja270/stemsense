"use client";

import { BookOpen, Eye, FileUp, Mic, MicOff, Play, Search, Sparkles, Volume2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type LibraryCatalogItem,
  type SearchResultItem,
  fetchLibraryCatalog,
  importMultiFormatFile,
  runMultiChapterSearch,
  transcribeVoiceQuery,
} from "@/lib/parityClient";
import { type BookShelfEntry } from "@/lib/studyTools";
import { VISION_PROFILES, type VisionProfileId } from "@/lib/visionProfiles";
import type { LanguageCode, NcertSampleInfo } from "@/types/stemsense";

interface LibraryHubProps {
  lang: LanguageCode;
  samples: NcertSampleInfo[];
  bookShelf: BookShelfEntry[];
  lastDocTitle: string;
  lastPageNumber: number;
  lastTotalPages: number;
  activeVisionProfile: VisionProfileId;
  onChangeLang: (lang: LanguageCode) => void;
  onSelectVisionProfile: (id: VisionProfileId) => void;
  onResumeLast: () => void;
  onOpenSample: (sample: NcertSampleInfo) => void;
  onOpenShelfEntry: (entry: BookShelfEntry) => void;
  onUploadPdf: (file: File) => void;
  onOpenImportedDoc: (doc: Record<string, unknown>) => void;
  onOpenParitySuite: () => void;
  onOpenSearchPage: (pageNumber: number) => void;
  onOpenLibraryPdf: (docId: string, pageNumber: number) => void;
  onSpeak: (text: string) => void;
  shortcutsDisabled?: boolean;
}

function formatDisplayDocTitle(raw: string): string {
  return raw.replace(/\.(pdf|epub|docx|pptx|html|htm|md|txt)$/i, "").trim();
}

type LibItem =
  | { kind: "resume"; key: string; label: string; meta: string }
  | { kind: "sample"; key: string; label: string; meta: string; sample: NcertSampleInfo }
  | { kind: "shelf"; key: string; label: string; meta: string; entry: BookShelfEntry };

export function LibraryHub({
  lang,
  samples,
  bookShelf,
  lastDocTitle,
  lastPageNumber,
  lastTotalPages,
  activeVisionProfile,
  onChangeLang,
  onSelectVisionProfile,
  onResumeLast,
  onOpenSample,
  onOpenShelfEntry,
  onUploadPdf,
  onOpenImportedDoc,
  onOpenParitySuite,
  onOpenSearchPage,
  onOpenLibraryPdf,
  onSpeak,
  shortcutsDisabled = false,
}: LibraryHubProps) {
  const isHi = lang === "hi";
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [catalog, setCatalog] = useState<LibraryCatalogItem[]>([]);
  const [showCatalog, setShowCatalog] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState<string>("All");
  const [statusMsg, setStatusMsg] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const hasAnnouncedRef = useRef(false);
  const hasFocusedRef = useRef(false);

  useEffect(() => {
    fetchLibraryCatalog().then(setCatalog).catch(() => {});
  }, []);

  const filteredCatalog = useMemo(() => {
    if (subjectFilter === "All") return catalog;
    return catalog.filter((c) => c.subject.toLowerCase() === subjectFilter.toLowerCase());
  }, [catalog, subjectFilter]);

  const items = useMemo<LibItem[]>(() => {
    const cleanLastTitle = formatDisplayDocTitle(lastDocTitle);
    const list: LibItem[] = [
      {
        kind: "resume",
        key: "resume_last",
        label: isHi ? `पढ़ना जारी रखें: ${cleanLastTitle}` : `Continue Reading: ${cleanLastTitle}`,
        meta: isHi
          ? `पृष्ठ ${lastPageNumber} / ${lastTotalPages}`
          : `Page ${lastPageNumber} of ${lastTotalPages}`,
      },
    ];
    for (const s of samples) {
      list.push({
        kind: "sample",
        key: `sample_${s.sample_id}`,
        label: s.title,
        meta: isHi
          ? `${s.subject} · ${s.grade} · ${s.language.toUpperCase()} · पृ. ${s.page_number}`
          : `${s.subject} · ${s.grade} · ${s.language.toUpperCase()} · P${s.page_number}`,
        sample: s,
      });
    }
    for (const entry of bookShelf.slice(0, 5)) {
      if (entry.filename === lastDocTitle) continue;
      list.push({
        kind: "shelf",
        key: `shelf_${entry.sessionId || entry.filename}`,
        label: formatDisplayDocTitle(entry.filename),
        meta: isHi
          ? `हालिया · पृष्ठ ${entry.lastPage} / ${entry.totalPages}`
          : `Recent · Page ${entry.lastPage} of ${entry.totalPages}`,
        entry,
      });
    }
    return list;
  }, [bookShelf, isHi, lastDocTitle, lastPageNumber, lastTotalPages, samples]);

  const activateItem = useCallback(
    (item: LibItem) => {
      if (item.kind === "resume") onResumeLast();
      else if (item.kind === "sample") onOpenSample(item.sample);
      else onOpenShelfEntry(item.entry);
    },
    [onOpenSample, onOpenShelfEntry, onResumeLast],
  );

  // Move DOM focus to primary Resume button once on mount and announce library state cleanly once
  useEffect(() => {
    if (hasFocusedRef.current) return;
    const t = window.setTimeout(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        itemRefs.current[0]?.focus();
      }
      if (!hasAnnouncedRef.current) {
        hasAnnouncedRef.current = true;
        const msg = isHi
          ? `स्टेमसेंस पुस्तकालय। ${items.length} आइटम उपलब्ध। नेविगेट करने के लिए ऊपर नीचे तीर दबाएँ, खोलने के लिए एंटर, खोज के लिए स्लैश, अपलोड के लिए यू, और सहायता के लिए शून्य दबाएँ।`
          : `STEMSense Library. ${items.length} items available. Focused on ${items[0]?.label || "Continue Reading"}. Use Up and Down arrows to browse, Enter to open, Slash to search, U to upload, or 0 for help.`;
        setStatusMsg(msg);
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [isHi, items]);

  const moveFocus = useCallback(
    (nextIdx: number) => {
      if (items.length === 0) return;
      const clamped = ((nextIdx % items.length) + items.length) % items.length;
      setFocusedIdx(clamped);
      itemRefs.current[clamped]?.focus();
      const target = items[clamped];
      const msg = isHi
        ? `${clamped + 1} / ${items.length}: ${target.label}. ${target.meta}.`
        : `${clamped + 1} of ${items.length}: ${target.label}. ${target.meta}.`;
      setStatusMsg(msg);
      onSpeak(msg);
    },
    [isHi, items, onSpeak],
  );

  const runSearch = useCallback(
    async (overrideQuery?: string) => {
      const q = (overrideQuery ?? searchQuery).trim();
      if (!q) {
        setSearchHits([]);
        return;
      }
      setSearching(true);
      try {
        const hits = await runMultiChapterSearch(q);
        setSearchHits(hits);
        const msg =
          hits.length > 0
            ? isHi
              ? `${q} के लिए ${hits.length} परिणाम मिले।`
              : `${hits.length} results found for ${q}.`
            : isHi
              ? `${q} के लिए कोई परिणाम नहीं मिला।`
              : `No results found for ${q}.`;
        setStatusMsg(msg);
        onSpeak(msg);
      } catch {
        setStatusMsg(isHi ? "खोज विफल रही।" : "Search failed.");
      } finally {
        setSearching(false);
      }
    },
    [isHi, onSpeak, searchQuery],
  );

  const toggleVoiceSearch = useCallback(async () => {
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        setStatusMsg(isHi ? "आवाज़ समझ रहा हूँ..." : "Transcribing voice search...");
        try {
          const text = await transcribeVoiceQuery(blob, lang);
          if (text) {
            setSearchQuery(text);
            await runSearch(text);
          } else {
            const msg = isHi ? "कोई आवाज़ नहीं सुनी गई।" : "No speech detected.";
            setStatusMsg(msg);
            onSpeak(msg);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Voice search failed.";
          setStatusMsg(msg);
          onSpeak(msg);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      const msg = isHi
        ? "सुन रहा हूँ... रोकने के लिए फिर दबाएँ।"
        : "Listening for search query. Press Mic or M again to search.";
      setStatusMsg(msg);
      onSpeak(msg);
    } catch {
      const msg = isHi ? "माइक्रोफ़ोन अनुमति नहीं मिली।" : "Microphone access denied.";
      setStatusMsg(msg);
      onSpeak(msg);
    }
  }, [isHi, isRecording, lang, onSpeak, runSearch]);

  const handleGlobalKey = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]') || document.querySelector('[role="dialog"]')) {
        return;
      }
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (isInput) {
        if (e.key === "Escape") {
          (target as HTMLElement).blur();
          itemRefs.current[focusedIdx]?.focus();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveFocus(focusedIdx + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveFocus(focusedIdx - 1);
      } else if (e.key === "Enter" || e.key === " ") {
        if (target?.tagName === "BUTTON") return;
        e.preventDefault();
        const item = items[focusedIdx];
        if (item) activateItem(item);
      } else if (shortcutsDisabled) {
        return;
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        moveFocus(focusedIdx + 1);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        moveFocus(focusedIdx - 1);
      } else if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        void toggleVoiceSearch();
      } else if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        fileInputRef.current?.click();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        onOpenParitySuite();
      } else if (e.key.toLowerCase() === "i" || e.key === "0") {
        e.preventDefault();
        const help = isHi
          ? `पुस्तकालय में ${items.length} आइटम हैं। वर्तमान चयन: ${items[focusedIdx]?.label || ""}। ऊपर/नीचे तीर से बदलें, एंटर से खोलें, स्लैश से खोजें, यू से फ़ाइल अपलोड करें।`
          : `STEMSense Library. ${items.length} items. Currently on ${focusedIdx + 1}: ${items[focusedIdx]?.label || ""}. Keys: Up/Down browse, Enter open, 1 to ${Math.min(9, items.length)} quick open, Slash search all chapters, U upload PDF or EPUB or DOCX, S Parity Suite.`;
        setStatusMsg(help);
        onSpeak(help);
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < items.length) {
          e.preventDefault();
          activateItem(items[idx]);
        }
      }
    },
    [
      activateItem,
      focusedIdx,
      isHi,
      items,
      moveFocus,
      onOpenParitySuite,
      onSpeak,
      shortcutsDisabled,
      toggleVoiceSearch,
    ],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [handleGlobalKey]);

  const handleFilePick = async (file: File) => {
    const ext = file.name.toLowerCase().split(".").pop() || "";
    if (ext === "pdf") {
      onUploadPdf(file);
      return;
    }
    try {
      setStatusMsg(`Importing ${file.name}...`);
      const doc = await importMultiFormatFile(file, lang);
      onOpenImportedDoc(doc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not import file.";
      setStatusMsg(msg);
      onSpeak(msg);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Clean Accessible Header */}
      <header className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-[var(--accent)]" aria-hidden="true" />
            <span>STEMSense Library</span>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={isHi ? "भाषा चुनें" : "Select language"}
              className="inline-flex border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)]"
            >
              <button
                type="button"
                onClick={() => onChangeLang("en")}
                aria-pressed={lang === "en"}
                className={`px-2.5 h-9 text-xs font-bold mono-data ${
                  lang === "en" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--ink-primary)]"
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => onChangeLang("hi")}
                aria-pressed={lang === "hi"}
                className={`px-2.5 h-9 text-xs font-bold mono-data ${
                  lang === "hi" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "text-[var(--ink-primary)]"
                }`}
              >
                हिन्दी
              </button>
            </div>
            <button
              type="button"
              onClick={onOpenParitySuite}
              className="h-9 px-3 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)]"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? "सुइट (S)" : "Suite (S)"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const help = isHi
                  ? "तीर कुंजियों से किताबें बदलें, एंटर से खोलें, स्लैश से खोजें, यू से अपलोड करें।"
                  : "Library keys: Up and Down arrows to browse, Enter to open, 1 to 9 quick launch, Slash to search all chapters, U to upload PDF, EPUB, DOCX, or PPTX, S for Parity Suite.";
                setStatusMsg(help);
                onSpeak(help);
              }}
              className="h-9 px-3 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold mono-data hover:bg-[var(--bg-subtle)]"
              aria-label="Speak keyboard guide (0)"
            >
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? "सहायता (0)" : "Keys (0)"}</span>
            </button>
          </div>
        </div>
      </header>

      <main id="reader-main" className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Search & Upload Primary Actions */}
        <section aria-label={isHi ? "खोज और अपलोड" : "Search and upload"} className="flex flex-col sm:flex-row gap-2.5">
          <form
            className="flex-1 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <label htmlFor="library-search" className="sr-only">
              {isHi ? "सभी अध्यायों में खोजें" : "Search across all chapters"}
            </label>
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                id="library-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isHi
                    ? "सभी अध्यायों में खोजें (/) ..."
                    : "Search all chapters (/) e.g. Huygens, Snell, Ohm..."
                }
                className="w-full h-11 pl-9 pr-3 border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm text-[var(--ink-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => void toggleVoiceSearch()}
              aria-pressed={isRecording}
              aria-label={
                isRecording
                  ? isHi
                    ? "वॉइस खोज रोकें (M)"
                    : "Stop voice search (M)"
                  : isHi
                    ? "आवाज़ से खोजें (M)"
                    : "Voice search by microphone (M)"
              }
              title={isRecording ? "Stop & Search (M)" : "Voice Search (M)"}
              className={`h-11 px-3 inline-flex items-center justify-center gap-1.5 border-2 text-xs font-bold mono-data shrink-0 ${
                isRecording
                  ? "bg-[var(--danger-bg)] text-[var(--danger-ink)] border-[var(--danger-border)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              {isRecording ? <MicOff className="w-4 h-4" aria-hidden="true" /> : <Mic className="w-4 h-4" aria-hidden="true" />}
              <span className="hidden sm:inline">{isRecording ? "Stop" : "Mic (M)"}</span>
            </button>
            <button
              type="submit"
              disabled={searching}
              className="h-11 px-4 border-2 border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90"
            >
              {searching ? "..." : isHi ? "खोजें" : "Search"}
            </button>
          </form>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.epub,.docx,.pptx,.html,.htm,.md,.txt"
            aria-label={
              isHi
                ? "PDF, EPUB, DOCX, PPTX, HTML, Markdown या टेक्स्ट फ़ाइल अपलोड करें"
                : "Upload a PDF, EPUB, DOCX, PPTX, HTML, Markdown, or text file"
            }
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFilePick(f);
              e.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-11 px-4 inline-flex items-center justify-center gap-2 border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)] whitespace-nowrap"
          >
            <FileUp className="w-4 h-4" aria-hidden="true" />
            <span>{isHi ? "फ़ाइल खोलें (U)" : "Upload File (U)"}</span>
          </button>
        </section>

        {/* Live Multi-Chapter Search Results */}
        {searchHits.length > 0 && (
          <section
            aria-label={isHi ? "खोज परिणाम" : "Search results"}
            className="border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-4 space-y-2"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold mono-data">
                {isHi ? `खोज परिणाम (${searchHits.length})` : `Search Results (${searchHits.length})`}
              </h2>
              <button
                type="button"
                onClick={() => setSearchHits([])}
                className="text-xs underline text-[var(--ink-secondary)]"
              >
                {isHi ? "साफ़ करें" : "Clear"}
              </button>
            </div>
            <ul className="space-y-2">
              {searchHits.slice(0, 8).map((hit, idx) => (
                <li key={`${hit.doc_id}-${hit.page_number}-${idx}`}>
                  <button
                    type="button"
                    onClick={() =>
                      hit.doc_id.toLowerCase().endsWith(".pdf")
                        ? onOpenLibraryPdf(hit.doc_id, hit.page_number)
                        : onOpenSearchPage(hit.page_number)
                    }
                    className="w-full text-left p-2.5 border border-[var(--border-muted)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <div className="text-xs font-bold flex items-center justify-between gap-2">
                      <span>{hit.doc_title}</span>
                      <span className="mono-data text-[11px] font-normal text-[var(--ink-secondary)] shrink-0">
                        {hit.match_count && hit.match_count > 1
                          ? `${hit.match_count} matching pages · Starts P${hit.page_number}`
                          : `Page ${hit.page_number}`}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] mt-0.5">{hit.snippet}</p>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Single-Column Accessible Library List (Resume + NCERT + Recent) */}
        <section aria-label={isHi ? "आपका पुस्तकालय" : "Your library"} className="space-y-2">
          <h2 className="text-xs font-bold mono-data uppercase tracking-wider text-[var(--ink-secondary)]">
            {isHi
              ? "पुस्तकें और अध्याय (तीर कुंजियाँ ↑/↓ · एंटर खोलें)"
              : "Books & Chapters (Use ↑/↓ arrows · Enter to open · 1–9 quick launch)"}
          </h2>
          <ul className="flex flex-col gap-2.5">
            {items.map((item, idx) => {
              const isResume = item.kind === "resume";
              const isActive = idx === focusedIdx;
              return (
                <li key={item.key}>
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => activateItem(item)}
                    aria-label={`${idx + 1}. ${item.label}. ${item.meta}`}
                    className={`w-full text-left p-4 border-2 transition-colors flex items-center justify-between gap-3 focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                      isResume
                        ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : isActive
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)]"
                          : "border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`mono-data text-xs font-bold px-1.5 py-0.5 border ${
                            isResume
                              ? "border-current/40 bg-black/15"
                              : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)]"
                          }`}
                        >
                          {idx + 1}
                        </span>{" "}
                        <span className="font-bold text-base truncate">{item.label}</span>
                      </div>
                      <p
                        className={`text-xs mt-1 ${
                          isResume ? "opacity-90" : "text-[var(--ink-secondary)]"
                        }`}
                      >
                        {" "}{item.meta}
                      </p>
                    </div>
                    <Play className="w-5 h-5 shrink-0" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Browsable All 110 NCERT Class 11 & 12 Chapters */}
        {catalog.length > 0 && (
          <section
            aria-label={isHi ? "सभी एनसीईआरटी अध्याय" : "All NCERT Class 11 and 12 chapters"}
            className="border border-[var(--border-muted)] bg-[var(--bg-surface)] p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold mono-data uppercase tracking-wider text-[var(--ink-secondary)]">
                {isHi
                  ? `पूर्ण एनसीईआरटी पुस्तकालय (${catalog.length} अध्याय)`
                  : `Full NCERT Library (${catalog.length} Class 11 & 12 chapters)`}
              </h2>
              <button
                type="button"
                aria-expanded={showCatalog}
                onClick={() => setShowCatalog((v) => !v)}
                className="px-2.5 py-1 text-xs font-bold mono-data border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)]"
              >
                {showCatalog ? (isHi ? "छिपाएँ" : "Hide") : isHi ? "सभी देखें" : "Browse All"}
              </button>
            </div>
            {showCatalog && (
              <>
                <div
            role="group"
            aria-label={isHi ? "दृष्टि प्रोफ़ाइल विकल्प" : "Vision profile options"}
            className="flex flex-wrap gap-1.5"
          >
                  {["All", "Physics", "Chemistry", "Biology", "Math"].map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => setSubjectFilter(sub)}
                      aria-pressed={subjectFilter === sub}
                      className={`px-2.5 py-1 text-xs font-bold mono-data border ${
                        subjectFilter === sub
                          ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                      }`}
                    >
                      {sub}
                    </button>
                  ))}
                </div>
                <ul className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                  {filteredCatalog.map((item) => (
                    <li key={item.doc_id}>
                      <button
                        type="button"
                        onClick={() => onOpenLibraryPdf(item.doc_id, 1)}
                        className="w-full text-left px-3 py-2 border border-[var(--border-muted)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-bold truncate">
                          {item.class_level} · {item.subject} — {item.title}
                        </span>
                        <span className="mono-data text-[var(--ink-secondary)] shrink-0">
                          {Math.max(1, Math.round(item.size_kb / 1024))} MB
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {/* Non-blocking Vision Profile Quick-Strip */}
        <section
          aria-label={isHi ? "दृष्टि प्रोफ़ाइल" : "Quick vision profile"}
          className="border border-[var(--border-muted)] bg-[var(--bg-surface)] p-3.5 space-y-2"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold mono-data text-[var(--ink-secondary)]">
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isHi ? "वैकल्पिक दृष्टि प्रोफ़ाइल" : "Optional Vision Profile (no setup required)"}</span>
          </div>
          <div
            role="group"
            aria-label={isHi ? "दृष्टि प्रोफ़ाइल विकल्प" : "Vision profile options"}
            className="flex flex-wrap gap-1.5"
          >
            {VISION_PROFILES.slice(0, 6).map((p) => {
              const selected = p.id === activeVisionProfile;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectVisionProfile(p.id);
                    onSpeak(`Vision profile set to ${isHi ? p.labelHi : p.labelEn}.`);
                  }}
                  aria-pressed={selected}
                  className={`px-2.5 py-1.5 text-xs font-bold mono-data border ${
                    selected
                      ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {isHi ? p.labelHi : p.labelEn}
                </button>
              );
            })}
          </div>
        </section>

        {/* Live screen-reader status region */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {statusMsg}
        </div>
      </main>
    </div>
  );
}
