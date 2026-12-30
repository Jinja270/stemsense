"use client";

import {
  Contrast,
  GitFork,
  Layers,
  RotateCcw,
  Volume2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MathTreeExplorer } from "@/components/MathTreeExplorer";
import { MathView } from "@/components/MathView";
import { VerificationBadge } from "@/components/VerificationBadge";
import { WordHighlightText } from "@/components/WordHighlightText";
import {
  detectBlockRole,
  getBlockHeadline,
  getCropImageUrl,
  getDisplayText,
  getPageImageUrl,
  isDecorativeBlock,
  isInspectableBlock,
} from "@/lib/readingOrder";
import type {
  DocumentAnalysisResponse,
  LanguageCode,
  NarrationMode,
  PageBlock,
  PageResult,
  ReaderViewMode,
  StudyLanguageCode,
  TutorNarrationResponse,
} from "@/types/stemsense";

interface TextbookPageViewProps {
  doc: DocumentAnalysisResponse;
  page: PageResult;
  viewMode: ReaderViewMode;
  lang: LanguageCode;
  narrationMode: NarrationMode;
  tutorNotes: Record<string, TutorNarrationResponse>;
  isPreparingTutorPage: boolean;
  activeBlockId: string | null;
  activeWordIndex: number;
  activeSentenceIndex: number;
  inspectedBlockId: string | null;
  isPlaying: boolean;
  screenReaderMode?: boolean;
  studyLang?: StudyLanguageCode;
  onSpeakText?: (text: string) => void;
  onSelectBlock: (block: PageBlock, wordIndex?: number) => void;
  onInspectBlock: (block: PageBlock, focusTree?: boolean) => void;
  onOpenMathBraille?: (block: PageBlock) => void;
  externalMathEquationId?: string | null;
  externalMathNodePath?: string | null;
  externalMathSyncTick?: number;
  onMathTreeStateChange?: (equationId: string | null, nodePath: string | null) => void;
  isTeacherHosting?: boolean;
  activeSectionBlockId?: string | null;
  isStudentFollowing?: boolean;
  onTeachBlock?: (blockId: string, title: string, figureId?: string | null) => void;
}

function getFallbackLang(
  primary: string | null | undefined,
  fallback: string | null | undefined,
  lang: LanguageCode
): LanguageCode {
  if (primary && primary.trim()) return lang;
  if (fallback && fallback.trim()) return lang === "hi" ? "en" : "hi";
  return lang;
}

function shouldIgnoreBlockKeyEvent(e: React.KeyboardEvent<HTMLElement>): boolean {
  if (e.target === e.currentTarget) return false;
  const target = e.target as HTMLElement | null;
  return Boolean(target?.closest("button, a, input, select, textarea"));
}

export function TextbookPageView({
  doc,
  page,
  viewMode,
  lang,
  narrationMode,
  tutorNotes,
  isPreparingTutorPage,
  activeBlockId,
  activeWordIndex,
  activeSentenceIndex,
  inspectedBlockId,
  isPlaying,
  screenReaderMode = false,
  studyLang,
  onSpeakText,
  onSelectBlock,
  onInspectBlock,
  onOpenMathBraille,
  externalMathEquationId,
  externalMathNodePath,
  externalMathSyncTick,
  onMathTreeStateChange,
  isTeacherHosting = false,
  activeSectionBlockId = null,
  isStudentFollowing = false,
  onTeachBlock,
}: TextbookPageViewProps) {
  const [pageZoom, setPageZoom] = useState(1);
  const [invertPage, setInvertPage] = useState(false);
  const [flatTables, setFlatTables] = useState<Record<string, boolean>>({});
  const [exploringEqId, setExploringEqId] = useState<string | null>(null);
  const [teachMenu, setTeachMenu] = useState<{
    x: number;
    y: number;
    blockId: string;
    title: string;
    figureId: string | null;
    isDiagram: boolean;
  } | null>(null);
  const teachMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastMathSyncTickRef = useRef<number>(0);

  useEffect(() => {
    if (!teachMenu) return;
    const openedAt = Date.now();
    teachMenuBtnRef.current?.focus({ preventScroll: true });
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-teach-context-menu="true"]')) return;
      setTeachMenu(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setTeachMenu(null);
      }
    };
    const onScroll = () => {
      if (Date.now() - openedAt < 300) return;
      setTeachMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [teachMenu]);

  const openTeachContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, block: PageBlock, title: string) => {
      if (!isTeacherHosting || !onTeachBlock) return;
      e.preventDefault();
      e.stopPropagation();
      const menuWidth = 220;
      const menuHeight = 56;
      const maxX = typeof window !== "undefined" ? Math.max(8, window.innerWidth - menuWidth - 8) : e.clientX;
      const maxY = typeof window !== "undefined" ? Math.max(8, window.innerHeight - menuHeight - 8) : e.clientY;
      setTeachMenu({
        x: Math.min(Math.max(8, e.clientX), maxX),
        y: Math.min(Math.max(8, e.clientY), maxY),
        blockId: block.block_id,
        title: title.slice(0, 100),
        figureId: block.block_type === "diagram" ? block.block_id : null,
        isDiagram: block.block_type === "diagram",
      });
    },
    [isTeacherHosting, onTeachBlock]
  );

  useEffect(() => {
    if (!externalMathSyncTick || externalMathSyncTick === lastMathSyncTickRef.current) {
      return;
    }
    lastMathSyncTickRef.current = externalMathSyncTick;
    if (!externalMathEquationId) {
      setExploringEqId(null);
      return;
    }
    const found = page.blocks.find((b) => b.block_id === externalMathEquationId && b.equation);
    if (found) {
      setExploringEqId(found.block_id);
    }
  }, [externalMathSyncTick, externalMathEquationId, page.blocks]);

  const handleSetExploringEqId = useCallback(
    (nextId: string | null) => {
      setExploringEqId(nextId);
      onMathTreeStateChange?.(nextId, nextId ? null : null);
    },
    [onMathTreeStateChange]
  );
  const blockRefs = useRef<Map<string, HTMLElement>>(new Map());
  const exploreTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const activeWordIndexRef = useRef(activeWordIndex);
  activeWordIndexRef.current = activeWordIndex;

  const exploringEquationBlock = useMemo(() => {
    if (!exploringEqId) return null;
    const found = page.blocks.find((b) => b.block_id === exploringEqId);
    return found?.equation ? found : null;
  }, [exploringEqId, page.blocks]);

  const fullPageUrl = getPageImageUrl(page, doc);

  const visibleBlocks = useMemo(
    () => page.blocks.filter((b) => !isDecorativeBlock(b)),
    [page.blocks]
  );

  const setBlockRef = (blockId: string) => (el: HTMLElement | null) => {
    if (el) blockRefs.current.set(blockId, el);
    else blockRefs.current.delete(blockId);
  };

  // Scroll active diagram/equation/table block gently into view when reader lands on it
  useEffect(() => {
    const targetBlockId = isStudentFollowing && activeSectionBlockId ? activeSectionBlockId : activeBlockId;
    if (!targetBlockId || viewMode !== "reading") return;
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.magnifierOpen === "true" &&
      activeWordIndexRef.current >= 0
    ) {
      return;
    }
    const el = blockRefs.current.get(targetBlockId);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      block: isStudentFollowing && activeSectionBlockId ? "center" : "nearest",
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [activeBlockId, activeSectionBlockId, isStudentFollowing, viewMode]);

  const makeBlockKeyHandler =
    (block: PageBlock, alsoInspect = false, focusTree = false) =>
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (shouldIgnoreBlockKeyEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      onSelectBlock(block, 0);
      if (alsoInspect) {
        onInspectBlock(block, focusTree);
      }
    };

  if (viewMode === "original") {
    return (
      <section
        aria-label={lang === "hi" ? "मूल पाठ्यपुस्तक पृष्ठ" : "Original textbook page"}
        className="border-2 border-[var(--border-strong)] bg-[var(--bg-plate)] flex flex-col"
      >
        {/* Original Page controls */}
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 lang="en" className="text-sm font-bold text-[var(--ink-primary)] truncate">
              {doc.filename}
            </h2>
            <p className="mono-data text-xs text-[var(--ink-secondary)]">
              {page.width_px}×{page.height_px}px ·{" "}
              {lang === "hi"
                ? `पृष्ठ ${page.page_number} · ${page.blocks.length} खंड`
                : `Page ${page.page_number} · ${page.blocks.length} regions`}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPageZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
              disabled={pageZoom <= 0.75}
              className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
              aria-label={lang === "hi" ? "पृष्ठ ज़ूम कम करें" : "Zoom out page"}
            >
              <ZoomOut className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="mono-data text-xs font-bold min-w-[44px] text-center text-[var(--ink-primary)]">
              {Math.round(pageZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setPageZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
              disabled={pageZoom >= 2}
              className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
              aria-label={lang === "hi" ? "पृष्ठ ज़ूम बढ़ाएँ" : "Zoom in page"}
            >
              <ZoomIn className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setInvertPage((v) => !v)}
              aria-pressed={invertPage}
              className={`min-h-8 h-8 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] mono-data text-xs font-bold ${
                invertPage
                  ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <Contrast className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lang === "hi" ? "उलट" : "Invert"}</span>
            </button>
            {pageZoom !== 1 && (
              <button
                type="button"
                onClick={() => setPageZoom(1)}
                className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                aria-label={lang === "hi" ? "ज़ूम रीसेट करें" : "Reset page zoom"}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Full page scan with live bounding-box overlays */}
        <div className="p-4 overflow-auto">
          {fullPageUrl ? (
            <div
              style={{ width: `${Math.round(pageZoom * 100)}%` }}
              className="relative mx-auto max-w-[920px] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fullPageUrl}
                alt={`${doc.filename} — Page ${page.page_number}`}
                style={{
                  filter: invertPage ? "invert(1) hue-rotate(180deg)" : "none",
                }}
                className="w-full h-auto block select-none"
              />

              {/* Live Bounding-Box Highlight Overlays */}
              <section
                className="absolute inset-0 pointer-events-none"
                aria-label={lang === "hi" ? "पृष्ठ क्षेत्र चिह्न" : "Active reading region highlights"}
              >
                {page.blocks.map((blk, idx) => {
                  const bbox = blk.source_crop?.bbox;
                  if (!bbox || page.width_px <= 0 || page.height_px <= 0) return null;
                  const left = Math.max(0, (bbox.x1 / page.width_px) * 100);
                  const top = Math.max(0, (bbox.y1 / page.height_px) * 100);
                  const width = Math.min(100 - left, ((bbox.x2 - bbox.x1) / page.width_px) * 100);
                  const height = Math.min(100 - top, ((bbox.y2 - bbox.y1) / page.height_px) * 100);
                  if (width <= 0 || height <= 0) return null;

                  const isActive = blk.block_id === activeBlockId;
                  const isInspected = blk.block_id === inspectedBlockId;
                  const isDiagramLike = blk.block_type === "diagram" || blk.block_type === "table";
                  const nearTopEdge = bbox.y1 / page.height_px < 0.04;

                  return (
                    <button
                      key={blk.block_id}
                      type="button"
                      onClick={() => {
                        onSelectBlock(blk, 0);
                        if (isInspectableBlock(blk)) {
                          onInspectBlock(blk, true);
                        }
                      }}
                      style={{
                        left: `${left}%`,
                        top: `${top}%`,
                        width: `${width}%`,
                        height: `${height}%`,
                        backgroundColor: isActive
                          ? "var(--accent-overlay-fill)"
                          : isInspected && isDiagramLike
                            ? "var(--accent-overlay-fill)"
                            : "var(--accent-overlay-idle)",
                      }}
                      className={`absolute pointer-events-auto min-w-[24px] min-h-[24px] text-left transition-colors ${
                        isActive
                          ? "border-[3px] border-[var(--accent)] z-20"
                          : isInspected && isDiagramLike
                            ? "border-[2px] border-[var(--accent)] z-10"
                            : "border border-dashed border-[var(--border-muted)] hover:border-[var(--accent)]"
                      }`}
                      aria-label={`${lang === "hi" ? "पढ़ें" : "Jump to"} ${getBlockHeadline(blk, lang)}`}
                    >
                      {(isActive || isDiagramLike) && (
                        <span
                          className={`mono-data text-xs font-bold px-1.5 py-0.5 inline-block absolute left-0 whitespace-nowrap ${
                            nearTopEdge ? "top-0" : "-top-5"
                          } ${
                            isActive
                              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                              : "bg-[var(--bg-chrome)] text-[var(--ink-primary)] border border-[var(--border-strong)]"
                          }`}
                        >
                          {String(idx + 1).padStart(2, "0")} · {blk.block_type.toUpperCase()}
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            </div>
          ) : (
            <div className="border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center">
              <p className="text-sm text-[var(--ink-secondary)]">
                {lang === "hi"
                  ? "इस दस्तावेज़ के लिए मूल पृष्ठ छवि उपलब्ध नहीं है।"
                  : "Original page scan image is unavailable for this document."}
              </p>
            </div>
          )}
        </div>
      </section>
    );
  }

  // Default: Flowing Textbook Reading View (renders prepared teacher text directly when Teach: AI is ON)
  const getTutorNote = (block: PageBlock): TutorNarrationResponse | null => {
    if (narrationMode !== "teach") return null;
    const note = tutorNotes[block.block_id];
    if (!note || note.skipped || !note.narration) return null;
    return note;
  };

  const renderTutorMeta = (note: TutorNarrationResponse | null) => {
    if (!note || (!note.key_concept && note.glossary.length === 0)) return null;
    return (
      <div className="mt-2 pt-2 border-t border-[var(--border-muted)] flex flex-col gap-1 text-xs">
        {note.key_concept && (
          <p className="font-bold text-[var(--accent)] leading-snug">
            {note.key_concept}
          </p>
        )}
        {note.glossary.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--ink-secondary)]">
            {note.glossary.map((g, i) => (
              <span key={`${g.term}-${i}`}>
                <strong className="text-[var(--ink-primary)]">{g.term}:</strong>{" "}
                {g.simple_meaning}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <article
      data-reader-view="true"
      aria-label={lang === "hi" ? "पाठ्यपुस्तक पठन दृश्य" : "Textbook reading view"}
      className="border-2 border-[var(--border-strong)] bg-[var(--bg-surface)]"
    >
      {/* Textbook Running Folio Header */}
      <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-5 sm:px-7 py-2.5 flex flex-wrap items-center justify-end gap-2">
        <div className="flex items-center gap-2">
          {narrationMode === "teach" && isPreparingTutorPage && (
            <span className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]">
              {lang === "hi" ? "नोट्स बन रहे हैं…" : "Preparing notes…"}
            </span>
          )}
          <span className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)]">
            {lang === "hi"
              ? `पृष्ठ ${page.page_number} / ${doc.page_count}`
              : `Page ${page.page_number} of ${doc.page_count}`}
          </span>
        </div>
      </div>

      {/* Flowing Textbook / Teacher Body */}
      <div className="px-5 sm:px-8 py-6 sm:py-8 flex flex-col gap-6 max-w-[76ch] mx-auto">
        {visibleBlocks.length === 0 ? (
          <div className="border-2 border-[var(--border-muted)] bg-[var(--bg-plate)] p-8 text-center">
            <p className="text-base font-bold text-[var(--ink-primary)]">
              {lang === "hi"
                ? "इस पृष्ठ पर कोई पठनीय सामग्री नहीं मिली।"
                : "No readable content found on this page."}
            </p>
            <p className="text-sm text-[var(--ink-secondary)] mt-1.5">
              {lang === "hi"
                ? "दूसरा पृष्ठ चुनें या मूल पृष्ठ दृश्य देखें।"
                : "Switch to another page or open Original Page view to inspect the scan."}
            </p>
          </div>
        ) : (
          visibleBlocks.map((block, idx) => {
            const isActive = block.block_id === activeBlockId;
            const isInspected = block.block_id === inspectedBlockId;
            const role = detectBlockRole(block);
            const rawDisplayText = getDisplayText(block, lang);
            const blockTextLang =
              block.block_type === "text"
                ? getFallbackLang(
                    lang === "hi" ? block.text_hi : block.text_en,
                    lang === "hi" ? block.text_en : block.text_hi,
                    lang
                  )
                : lang;
            const tutorNote = getTutorNote(block);
            const spokenDisplayText = tutorNote ? tutorNote.narration : rawDisplayText;
            const effectiveLang = tutorNote ? lang : blockTextLang;

            if (role === "chapter_heading" || role === "section_heading") {
              const norm = (s: string) =>
                s
                  .toLowerCase()
                  .replace(/[^\p{L}\p{N}]+/gu, " ")
                  .trim();
              const isDuplicateNarration =
                Boolean(tutorNote) && norm(tutorNote!.narration) === norm(rawDisplayText);
              return (
                <header
                  key={block.block_id}
                  ref={setBlockRef(block.block_id)}
                  tabIndex={0}
                  onClick={() => onSelectBlock(block, 0)}
                  onContextMenu={(e) => openTeachContextMenu(e, block, rawDisplayText)}
                  onKeyDown={makeBlockKeyHandler(block)}
                  className={`border-b-2 pb-2.5 cursor-pointer transition-colors ${
                    isActive || activeSectionBlockId === block.block_id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 -mx-3"
                      : "border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] px-1 -mx-1"
                  }`}
                >
                  <h2
                    lang={blockTextLang}
                    className={`font-bold tracking-tight text-[var(--ink-primary)] ${
                      role === "chapter_heading"
                        ? "text-2xl sm:text-3xl leading-tight"
                        : "text-xl sm:text-2xl leading-snug"
                    }`}
                  >
                    {tutorNote && !isDuplicateNarration ? (
                      rawDisplayText
                    ) : (
                      <WordHighlightText
                        text={rawDisplayText}
                        isActiveBlock={isActive}
                        activeWordIndex={activeWordIndex}
                        activeSentenceIndex={activeSentenceIndex}
                        onWordClick={(wi) => onSelectBlock(block, wi)}
                      />
                    )}
                  </h2>
                  {tutorNote && !isDuplicateNarration && (
                    <>
                      <p lang={lang} className="mt-2 text-base leading-relaxed text-[var(--ink-primary)]">
                        <WordHighlightText
                          text={tutorNote.narration}
                          isActiveBlock={isActive}
                          activeWordIndex={activeWordIndex}
                          activeSentenceIndex={activeSentenceIndex}
                          onWordClick={(wi) => onSelectBlock(block, wi)}
                        />
                      </p>
                      {renderTutorMeta(tutorNote)}
                    </>
                  )}
                  {tutorNote && isDuplicateNarration && renderTutorMeta(tutorNote)}
                </header>
              );
            }

            if (role === "activity_box") {
              const lines = rawDisplayText.split("\n");
              const actTitle = lines[0] || (lang === "hi" ? "क्रियाकलाप" : "Activity");
              const actBody = tutorNote ? tutorNote.narration : lines.slice(1).join("\n").trim();
              return (
                <section
                  key={block.block_id}
                  ref={setBlockRef(block.block_id)}
                  tabIndex={0}
                  onClick={() => onSelectBlock(block, 0)}
                  onContextMenu={(e) => openTeachContextMenu(e, block, actTitle)}
                  onKeyDown={makeBlockKeyHandler(block)}
                  className={`border-[1.5px] border-l-[4px] bg-[var(--activity-bg)] px-5 py-4 cursor-pointer transition-colors ${
                    isActive || activeSectionBlockId === block.block_id
                      ? "border-[var(--accent)] border-l-[var(--accent)]"
                      : "border-[var(--border-strong)] border-l-[var(--accent)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <h3 lang={blockTextLang} className="text-lg font-bold text-[var(--accent)] mb-2">
                    {tutorNote ? (
                      actTitle
                    ) : (
                      <WordHighlightText
                        text={actTitle}
                        isActiveBlock={isActive}
                        activeWordIndex={activeWordIndex}
                        activeSentenceIndex={activeSentenceIndex}
                        onWordClick={(wi) => onSelectBlock(block, wi)}
                      />
                    )}
                  </h3>
                  {actBody && (
                    <p
                      lang={effectiveLang}
                      className="text-base leading-relaxed text-[var(--ink-primary)]"
                    >
                      <WordHighlightText
                        text={actBody}
                        isActiveBlock={isActive}
                        activeWordIndex={activeWordIndex}
                        activeSentenceIndex={activeSentenceIndex}
                        onWordClick={(wi) => onSelectBlock(block, wi)}
                      />
                    </p>
                  )}
                  {renderTutorMeta(tutorNote)}
                </section>
              );
            }

            if (role === "diagram" && block.diagram) {
              const cropUrl = getCropImageUrl(block.source_crop);
              const headline = getBlockHeadline(block, lang);
              const summary =
                lang === "hi"
                  ? block.diagram.summary_hi || block.diagram.summary_en
                  : block.diagram.summary_en || block.diagram.summary_hi;
              const summaryLang = getFallbackLang(
                lang === "hi" ? block.diagram.summary_hi : block.diagram.summary_en,
                lang === "hi" ? block.diagram.summary_en : block.diagram.summary_hi,
                lang
              );
              const tourStepCount = tutorNote?.tour_steps?.length ?? 0;
              const nodeCount =
                tourStepCount > 0
                  ? tourStepCount
                  : block.diagram.components.length +
                    block.diagram.nodes.length +
                    block.diagram.curves.length +
                    block.diagram.edges.length +
                    block.diagram.connections.length;

              return (
                <figure
                  key={block.block_id}
                  ref={setBlockRef(block.block_id)}
                  data-block-id={block.block_id}
                  tabIndex={0}
                  onClick={() => {
                    onSelectBlock(block, 0);
                    onInspectBlock(block, true);
                  }}
                  onContextMenu={(e) => openTeachContextMenu(e, block, headline)}
                  onKeyDown={makeBlockKeyHandler(block, true, true)}
                  className={`border-2 p-4 cursor-pointer transition-colors ${
                    isActive || isInspected || activeSectionBlockId === block.block_id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-plate)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`mono-data text-xs font-bold px-2 py-0.5 border whitespace-nowrap shrink-0 ${
                          isActive || isInspected
                            ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                            : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)]"
                        }`}
                      >
                        {isActive && isPlaying
                          ? lang === "hi"
                            ? "वाचन जारी"
                            : "READING NOW"
                          : isInspected
                            ? lang === "hi"
                              ? "सक्रिय आरेख"
                              : "ACTIVE DIAGRAM"
                            : String(idx + 1).padStart(2, "0")}
                      </span>
                      <span className="text-sm font-bold text-[var(--ink-primary)] truncate">
                        {headline}
                      </span>
                    </div>
                    <VerificationBadge
                      verification={block.verification}
                      lang={lang}
                      showWarnings={false}
                    />
                    {isTeacherHosting && onTeachBlock && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTeachBlock(
                            block.block_id,
                            headline,
                            block.block_type === "diagram" ? block.block_id : null
                          );
                        }}
                        aria-label={
                          activeSectionBlockId === block.block_id
                            ? lang === "hi"
                              ? `सिखा रहे हैं: ${headline}`
                              : `Teaching: ${headline}`
                            : lang === "hi"
                              ? `यह अनुभाग पढ़ाएँ: ${headline}`
                              : `Teach This Section: ${headline}`
                        }
                        className={`min-h-7 px-2 lms-control border text-[11px] font-bold mono-data ${
                          activeSectionBlockId === block.block_id
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                        }`}
                      >
                        {activeSectionBlockId === block.block_id
                          ? lang === "hi"
                            ? "सिखा रहे हैं"
                            : "Teaching"
                          : lang === "hi"
                            ? "यह अनुभाग पढ़ाएँ"
                            : "Teach This Section"}
                      </button>
                    )}
                    {!isTeacherHosting && isStudentFollowing && activeSectionBlockId === block.block_id && (
                      <span className="lms-pill px-2 py-0.5 text-[11px] font-bold bg-[var(--accent)] text-[var(--accent-ink)]">
                        {lang === "hi" ? "शिक्षक समझा रहे हैं" : "Teacher is explaining this section"}
                      </span>
                    )}
                  </div>

                  {cropUrl ? (
                    isInspected ? (
                      <div className="border-[1.5px] border-dashed border-[var(--accent)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs mono-data text-[var(--ink-secondary)]">
                        <span>
                          {lang === "hi"
                            ? "आरेख दाईं ओर इंस्पेक्टर में खुला है।"
                            : "Shown in Diagram Inspector →"}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectBlock(block, true);
                          }}
                          className="font-bold text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
                        >
                          {lang === "hi" ? "फ़ोकस करें" : "Focus"}
                        </button>
                      </div>
                    ) : (
                      <div className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 flex items-center justify-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={cropUrl}
                          alt={block.source_crop?.caption_text || headline}
                          className="max-h-[340px] w-auto max-w-full h-auto block"
                        />
                      </div>
                    )
                  ) : (
                    <div className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-center text-sm text-[var(--ink-secondary)]">
                      {headline}
                    </div>
                  )}

                  <figcaption className="mt-3 flex flex-col gap-2">
                    <p
                      lang={tutorNote ? lang : summaryLang}
                      className="text-base text-[var(--ink-primary)] leading-relaxed"
                    >
                      <WordHighlightText
                        text={tutorNote ? tutorNote.narration : summary}
                        isActiveBlock={isActive}
                        activeWordIndex={activeWordIndex}
                        activeSentenceIndex={activeSentenceIndex}
                        onWordClick={(wi) => onSelectBlock(block, wi)}
                      />
                    </p>
                    {renderTutorMeta(tutorNote)}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="mono-data text-xs text-[var(--ink-secondary)]">
                        {nodeCount > 0
                          ? lang === "hi"
                            ? `${nodeCount} व्याख्या चरण दाईं ओर तैयार हैं`
                            : `${nodeCount} explanation steps synced on the right`
                          : lang === "hi"
                            ? "गाइडेड टूर दाईं ओर तैयार है"
                            : "Guided Tour ready on the right"}
                      </span>
                      <button
                        type="button"
                        data-block-trigger={block.block_id}
                        aria-keyshortcuts="7"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectBlock(block, true);
                        }}
                        className="min-h-8 inline-flex items-center gap-1.5 px-3 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
                      >
                        <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{lang === "hi" ? "टूर देखें (7)" : "View Tour (7)"}</span>
                      </button>
                    </div>
                  </figcaption>
                </figure>
              );
            }

            if (role === "table" && block.table) {
              const headline = getBlockHeadline(block, lang);
              const tableCropUrl = getCropImageUrl(block.source_crop);
              const showInlineCrop =
                Boolean(tableCropUrl) && /symbol|प्रतीक/i.test(`${headline} ${block.source_crop?.caption_text || ""}`);
              const downloadTableCsv = () => {
                if (!block.table || block.table.headers.length === 0) return;
                const esc = (v: string) =>
                  `"${String(v ?? "").replaceAll('"', '""')}"`;
                const lines = [
                  block.table.headers.map(esc).join(","),
                  ...block.table.rows.map((r) => r.map(esc).join(",")),
                ];
                const blob = new Blob([lines.join("\r\n")], {
                  type: "text/csv;charset=utf-8;",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `${block.block_id}.csv`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
              };
              return (
                <section
                  key={block.block_id}
                  ref={setBlockRef(block.block_id)}
                  data-block-id={block.block_id}
                  tabIndex={0}
                  onClick={() => {
                    onSelectBlock(block, 0);
                    onInspectBlock(block, false);
                  }}
                  onContextMenu={(e) => openTeachContextMenu(e, block, headline)}
                  onKeyDown={(e) => {
                    const target = e.target as HTMLElement | null;
                    const isTyping = Boolean(
                      target?.closest("input, textarea, select, [contenteditable='true']")
                    );
                    if (!isTyping && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                      const k = e.key.toLowerCase();
                      if (k === "v" && block.table && block.table.headers.length > 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        setFlatTables((prev) => ({
                          ...prev,
                          [block.block_id]: !prev[block.block_id],
                        }));
                        return;
                      }
                      if (k === "c" && block.table && block.table.headers.length > 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        downloadTableCsv();
                        return;
                      }
                      if (k === "x") {
                        e.preventDefault();
                        e.stopPropagation();
                        onInspectBlock(block, true);
                        return;
                      }
                    }
                    makeBlockKeyHandler(block, true, false)(e);
                  }}
                  className={`border-2 p-4 cursor-pointer transition-colors ${
                    isActive || isInspected || activeSectionBlockId === block.block_id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-plate)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-base font-bold text-[var(--ink-primary)]">
                      {headline}
                    </h3>
                    <div className="flex items-center gap-2">
                      <VerificationBadge
                        verification={block.verification}
                        lang={lang}
                        showWarnings={false}
                      />
                      <button
                        type="button"
                        data-block-trigger={block.block_id}
                        aria-keyshortcuts="Alt+X"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectBlock(block, true);
                        }}
                        className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
                      >
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{lang === "hi" ? "पंक्तियाँ सुनें" : "Explore Rows"}</span>
                      </button>
                      {block.table.headers.length > 0 && (
                        <>
                          <button
                            type="button"
                            aria-pressed={Boolean(flatTables[block.block_id])}
                            aria-keyshortcuts="Alt+V"
                            aria-label={
                              flatTables[block.block_id]
                                ? lang === "hi"
                                  ? "ग्रिड तालिका दृश्य पर जाएँ"
                                  : "Switch to Grid table view"
                                : lang === "hi"
                                  ? "फ़्लैट तालिका दृश्य पर जाएँ"
                                  : "Switch to Flat table view"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              setFlatTables((prev) => ({
                                ...prev,
                                [block.block_id]: !prev[block.block_id],
                              }));
                            }}
                            className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
                          >
                            {flatTables[block.block_id]
                              ? lang === "hi"
                                ? "ग्रिड दृश्य"
                                : "Grid View"
                              : lang === "hi"
                                ? "फ़्लैट दृश्य"
                                : "Flat View"}
                          </button>
                          <button
                            type="button"
                            aria-keyshortcuts="Alt+C"
                            onClick={(e) => {
                              e.stopPropagation();
                              downloadTableCsv();
                            }}
                            className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
                          >
                            {lang === "hi" ? "CSV डाउनलोड" : "Download CSV"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {showInlineCrop && tableCropUrl && (
                    <div className="mb-3 border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-surface)] p-2 flex items-center justify-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={tableCropUrl}
                        alt={headline}
                        className="max-h-[200px] w-auto max-w-full h-auto block"
                      />
                    </div>
                  )}

                  {block.table.headers.length === 0 && block.table.rows.length === 0 ? (
                    <div className="border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-canvas)] px-3.5 py-3 text-sm text-[var(--ink-secondary)]">
                      {lang === "hi"
                        ? "इस तालिका को अभी पढ़ा नहीं जा सका (एपीआई सीमा या अस्थायी त्रुटि)। मूल पृष्ठ छवि देखने के लिए 'Original Page' चुनें या थोड़ी देर बाद पुनः प्रयास करें।"
                        : "This table could not be extracted right now (temporary API rate limit). Switch to Original Page to inspect it, or retry in a moment."}
                    </div>
                  ) : flatTables[block.block_id] ? (
                    <ol className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] divide-y divide-[var(--border-muted)] text-sm text-[var(--ink-primary)]">
                      {block.table.rows.map((row, rIdx) => (
                        <li key={rIdx} className="px-3.5 py-2.5 leading-relaxed">
                          <span className="font-bold mono-data">
                            {lang === "hi" ? `पंक्ति ${rIdx + 1}` : `Row ${rIdx + 1}`} —{" "}
                          </span>
                          {row
                            .map((cell, cIdx) => `${block.table!.headers[cIdx] ?? `Col ${cIdx + 1}`}: ${cell || "—"}`)
                            .join("; ")}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="overflow-x-auto border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)]">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg-chrome)] border-b-[1.5px] border-[var(--border-strong)]">
                            {block.table.headers.map((h, hIdx) => (
                              <th
                                key={hIdx}
                                scope="col"
                                className="px-3 py-2.5 text-xs font-bold text-[var(--ink-primary)] border-r border-[var(--border-muted)] last:border-r-0 align-top"
                              >
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {block.table.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-[var(--border-muted)] last:border-b-0"
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-3 py-2 text-sm text-[var(--ink-primary)] border-r border-[var(--border-muted)] last:border-r-0"
                                >
                                  {cell || "—"}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {block.table.notes.length > 0 &&
                    !(block.table.headers.length === 0 && block.table.rows.length === 0) && (
                      <p className="mt-2.5 text-xs text-[var(--ink-secondary)]">
                        {block.table.notes.join(" ")}
                      </p>
                    )}
                  {tutorNote &&
                    !(block.table.headers.length === 0 && block.table.rows.length === 0) && (
                    <div className="mt-3 pt-3 border-t border-[var(--border-muted)]">
                      <p lang={lang} className="text-base text-[var(--ink-primary)] leading-relaxed">
                        <WordHighlightText
                          text={tutorNote.narration}
                          isActiveBlock={isActive}
                          activeWordIndex={activeWordIndex}
                          activeSentenceIndex={activeSentenceIndex}
                          onWordClick={(wi) => onSelectBlock(block, wi)}
                        />
                      </p>
                      {renderTutorMeta(tutorNote)}
                    </div>
                  )}
                </section>
              );
            }

            if (role === "equation" && block.equation) {
              const spoken =
                lang === "hi"
                  ? block.equation.spoken_hi || block.equation.spoken_en
                  : block.equation.spoken_en || block.equation.spoken_hi;
              const eqLang = getFallbackLang(
                lang === "hi" ? block.equation.spoken_hi : block.equation.spoken_en,
                lang === "hi" ? block.equation.spoken_en : block.equation.spoken_hi,
                lang
              );
              return (
                <section
                  key={block.block_id}
                  ref={setBlockRef(block.block_id)}
                  data-block-id={block.block_id}
                  tabIndex={0}
                  onClick={() => {
                    onSelectBlock(block, 0);
                    onInspectBlock(block, false);
                  }}
                  onContextMenu={(e) =>
                    openTeachContextMenu(
                      e,
                      block,
                      block.source_crop?.caption_text || (lang === "hi" ? "समीकरण" : "Equation")
                    )
                  }
                  onKeyDown={(e) => {
                    if (
                      onOpenMathBraille &&
                      e.altKey &&
                      !e.ctrlKey &&
                      !e.metaKey &&
                      !e.shiftKey &&
                      e.key.toLowerCase() === "b" &&
                      !(e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']")
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenMathBraille(block);
                      return;
                    }
                    const isExploreShortcut = screenReaderMode
                      ? e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "e" || e.key === "E")
                      : !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "e" || e.key === "E");
                    if (isExploreShortcut && !shouldIgnoreBlockKeyEvent(e)) {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSetExploringEqId(block.block_id);
                      return;
                    }
                    makeBlockKeyHandler(block, true, false)(e);
                  }}
                  className={`border-2 p-4 sm:p-5 cursor-pointer transition-colors ${
                    isActive || isInspected
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-chrome)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="mono-data text-xs font-bold text-[var(--ink-secondary)]">
                      {block.source_crop?.caption_text || (lang === "hi" ? "समीकरण" : "Equation")}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <VerificationBadge
                        verification={block.verification}
                        lang={lang}
                        showWarnings={false}
                      />
                      {onOpenMathBraille && (
                        <button
                          type="button"
                          aria-keyshortcuts="Alt+B"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenMathBraille(block);
                          }}
                          className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
                        >
                          {lang === "hi" ? "नेमेथ व गणित ट्री" : "Nemeth & Math Tree"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div lang={eqLang} className="py-2 text-xl sm:text-2xl text-[var(--ink-primary)]">
                    <MathView
                      latex={block.equation.latex}
                      displayMode={true}
                      spokenLabel={spoken || undefined}
                      lang={eqLang}
                    />
                  </div>
                  <p
                    lang={tutorNote ? lang : eqLang}
                    className="mt-2 text-base text-[var(--ink-primary)] leading-relaxed"
                  >
                    <WordHighlightText
                      text={tutorNote ? tutorNote.narration : spoken}
                      isActiveBlock={isActive}
                      activeWordIndex={activeWordIndex}
                      activeSentenceIndex={activeSentenceIndex}
                      onWordClick={(wi) => onSelectBlock(block, wi)}
                    />
                  </p>
                  {renderTutorMeta(tutorNote)}
                  <div className="mt-3 pt-2 border-t border-[var(--border-muted)] flex flex-wrap items-center justify-end gap-2">
                    <button
                      ref={(el) => {
                        if (el) exploreTriggerRefs.current.set(block.block_id, el);
                        else exploreTriggerRefs.current.delete(block.block_id);
                      }}
                      type="button"
                      aria-keyshortcuts={screenReaderMode ? "Alt+Shift+E" : "E"}
                      aria-label={
                        lang === "hi"
                          ? screenReaderMode
                            ? "गणित ट्री एक्सप्लोर करें (Alt+Shift+E)"
                            : "गणित ट्री एक्सप्लोर करें (E)"
                          : screenReaderMode
                            ? "Explore Math (Alt+Shift+E)"
                            : "Explore Math (E)"
                      }
                      aria-expanded={exploringEqId === block.block_id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSetExploringEqId(block.block_id);
                      }}
                      className="min-h-8 inline-flex items-center gap-1.5 px-3 py-1 border-[1.5px] border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
                    >
                      <GitFork className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {lang === "hi"
                          ? screenReaderMode
                            ? "गणित ट्री (Alt+Shift+E)"
                            : "गणित ट्री (E)"
                          : screenReaderMode
                            ? "Explore Math (Alt+Shift+E)"
                            : "Explore Math (E)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-block-trigger={block.block_id}
                      aria-keyshortcuts="7"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectBlock(block, true);
                      }}
                      className="min-h-8 inline-flex items-center gap-1.5 px-3 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
                    >
                      <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{lang === "hi" ? "चरण-दर-चरण समीकरण (7)" : "Step through equation (7)"}</span>
                    </button>
                  </div>
                </section>
              );
            }

            // Standard textbook paragraph or caption (teacher text in Teach: AI mode, raw text in Verbatim mode)
            const isTeachingThisBlock = activeSectionBlockId === block.block_id;
            return (
              <section
                key={block.block_id}
                ref={setBlockRef(block.block_id)}
                tabIndex={0}
                onClick={() => onSelectBlock(block, 0)}
                onContextMenu={(e) =>
                  openTeachContextMenu(
                    e,
                    block,
                    getBlockHeadline(block, lang) || rawDisplayText.slice(0, 80)
                  )
                }
                onKeyDown={makeBlockKeyHandler(block)}
                className={`cursor-pointer transition-colors ${
                  isActive || isTeachingThisBlock
                    ? "border-l-[4px] border-l-[var(--accent)] bg-[var(--accent-soft)]/50 pl-3 py-1 -ml-3"
                    : "hover:bg-[var(--bg-subtle)]/60 px-1 -mx-1"
                }`}
              >
                {isTeachingThisBlock && (isTeacherHosting || isStudentFollowing) && (
                  <span className="inline-block mb-1 lms-pill px-2 py-0.5 text-[11px] font-bold bg-[var(--accent)] text-[var(--accent-ink)]">
                    {isTeacherHosting
                      ? lang === "hi"
                        ? "छात्रों को दिखा रहे हैं"
                        : "Teaching this"
                      : lang === "hi"
                        ? "शिक्षक यह पढ़ा रहे हैं"
                        : "Teacher is explaining this"}
                  </span>
                )}
                <p
                  lang={effectiveLang}
                  className={`leading-[1.7] ${
                    role === "caption" && !tutorNote
                      ? "text-sm font-bold text-[var(--ink-secondary)]"
                      : "text-base text-[var(--ink-primary)]"
                  }`}
                >
                  <WordHighlightText
                    text={spokenDisplayText}
                    isActiveBlock={isActive}
                    activeWordIndex={activeWordIndex}
                    activeSentenceIndex={activeSentenceIndex}
                    onWordClick={(wi) => onSelectBlock(block, wi)}
                  />
                </p>
                {renderTutorMeta(tutorNote)}
              </section>
            );
          })
        )}
      </div>

      {teachMenu && isTeacherHosting && onTeachBlock && (
        <div
          data-teach-context-menu="true"
          role="menu"
          aria-label={lang === "hi" ? "शिक्षण विकल्प" : "Teaching options"}
          style={{ left: `${teachMenu.x}px`, top: `${teachMenu.y}px` }}
          className="fixed z-[120] min-w-[200px] lms-surface border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl p-1"
        >
          <button
            ref={teachMenuBtnRef}
            type="button"
            role="menuitem"
            onClick={() => {
              onTeachBlock(teachMenu.blockId, teachMenu.title, teachMenu.figureId);
              setTeachMenu(null);
            }}
            className="w-full min-h-9 px-3 py-1.5 text-left text-xs font-bold lms-control bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] focus:bg-[var(--accent)] focus:text-[var(--accent-ink)] cursor-pointer"
          >
            {teachMenu.isDiagram
              ? lang === "hi"
                ? "यह चित्र पढ़ाएँ"
                : "Teach this image"
              : lang === "hi"
                ? "यह पढ़ाएँ"
                : "Teach this"}
          </button>
        </div>
      )}

      {exploringEquationBlock?.equation && (
        <MathTreeExplorer
          latex={exploringEquationBlock.equation.latex}
          spokenLabel={
            lang === "hi"
              ? exploringEquationBlock.equation.spoken_hi || exploringEquationBlock.equation.spoken_en
              : exploringEquationBlock.equation.spoken_en || exploringEquationBlock.equation.spoken_hi
          }
          caption={exploringEquationBlock.source_crop?.caption_text}
          lang={lang}
          studyLang={studyLang}
          screenReaderMode={screenReaderMode}
          onSpeakText={onSpeakText}
          returnFocusEl={exploreTriggerRefs.current.get(exploringEquationBlock.block_id) ?? null}
          externalNodeId={
            externalMathEquationId === exploringEquationBlock.block_id
              ? externalMathNodePath ?? null
              : null
          }
          onNodeChange={(nodeId) =>
            onMathTreeStateChange?.(exploringEquationBlock.block_id, nodeId)
          }
          onClose={() => handleSetExploringEqId(null)}
        />
      )}
    </article>
  );
}
