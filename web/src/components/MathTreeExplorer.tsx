"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  Home,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { playEarcon } from "@/lib/audioCues";
import { createPortal } from "react-dom";
import { MathView } from "@/components/MathView";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import { buildMathTree } from "@/lib/mathTree";
import { getDefaultVoice, synthesizeSpeech } from "@/lib/ttsClient";
import type { LanguageCode, StudyLanguageCode } from "@/types/stemsense";

interface MathTreeExplorerProps {
  latex: string;
  spokenLabel?: string;
  caption?: string | null;
  lang: LanguageCode;
  studyLang?: StudyLanguageCode;
  screenReaderMode?: boolean;
  onSpeakText?: (text: string) => void;
  returnFocusEl?: HTMLElement | null;
  externalNodeId?: string | null;
  onNodeChange?: (nodeId: string) => void;
  onClose: () => void;
}

export function MathTreeExplorer({
  latex,
  spokenLabel,
  caption,
  lang,
  studyLang,
  screenReaderMode = false,
  onSpeakText,
  returnFocusEl,
  externalNodeId,
  onNodeChange,
  onClose,
}: MathTreeExplorerProps) {
  const activeSpeechLang: StudyLanguageCode = studyLang ?? lang;
  const isHi = lang === "hi";
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const tree = useMemo(
    () => buildMathTree(latex, spokenLabel),
    [latex, spokenLabel]
  );

  const [activeId, setActiveId] = useState<string>(tree.root.id);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [copiedBraille, setCopiedBraille] = useState(false);

  // Contain NVDA Browse Mode & JAWS Virtual Cursor inside the modal dialog
  useBackgroundInert(true);

  const activeNode = tree.byId[activeId] ?? tree.root;
  const breadcrumb = useMemo(() => tree.getBreadcrumb(activeNode.id), [tree, activeNode.id]);
  const parentNode = tree.getParent(activeNode.id);
  const prevSibling = tree.getPrevSibling(activeNode.id);
  const nextSibling = tree.getNextSibling(activeNode.id);
  const firstChild = tree.getFirstChild(activeNode.id);

  const stopSpeech = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    setIsSpeaking(false);
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      if (onSpeakText) {
        onSpeakText(cleaned);
        return;
      }
      stopSpeech();
      setIsSpeaking(true);

      const controller = new AbortController();
      ttsAbortRef.current = controller;

      try {
        const res = await synthesizeSpeech({
          text: cleaned,
          lang: activeSpeechLang,
          voice: getDefaultVoice(activeSpeechLang),
          rate: 1.0,
          skipTimestamps: true,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const audio = new Audio(res.audio_url);
        audioRef.current = audio;
        audio.onended = () => {
          if (audioRef.current === audio) {
            audioRef.current = null;
            setIsSpeaking(false);
          }
        };
        audio.onerror = () => {
          if (audioRef.current === audio) {
            audioRef.current = null;
            setIsSpeaking(false);
          }
        };
        await audio.play();
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setIsSpeaking(false);
      }
    },
    [activeSpeechLang, onSpeakText, stopSpeech]
  );

  const emitNodeMessage = useCallback(
    (msg: string) => {
      if (screenReaderMode) {
        announceToScreenReader(msg, "assertive");
      } else if (onSpeakText) {
        onSpeakText(msg);
      } else {
        announceToScreenReader(msg, "assertive");
        void speakText(msg);
      }
    },
    [onSpeakText, screenReaderMode, speakText]
  );

  const onNodeChangeRef = useRef(onNodeChange);
  useEffect(() => {
    onNodeChangeRef.current = onNodeChange;
  }, [onNodeChange]);

  // Reset active node when equation changes
  useEffect(() => {
    const initialId =
      externalNodeId && tree.byId[externalNodeId] ? externalNodeId : tree.root.id;
    setActiveId(initialId);
    const initialNode = tree.byId[initialId] ?? tree.root;
    onNodeChangeRef.current?.(initialNode.id);
    const hint = tree.getNavigationHint(initialNode.id);
    const intro = isHi
      ? `${initialNode.roleLabel}: ${initialNode.spoken}${hint ? `। तीर कुंजियों से नेविगेट करें।` : ""}`
      : `${initialNode.roleLabel}: ${initialNode.spoken}${hint ? `. ${hint}` : ""}`;
    emitNodeMessage(intro);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree]);

  // Apply external node navigation from Classroom Sync when following teacher
  useEffect(() => {
    if (!externalNodeId) return;
    if (!tree.byId[externalNodeId]) return;
    setActiveId((prev) => (prev === externalNodeId ? prev : externalNodeId));
  }, [externalNodeId, tree]);

  // Save & restore focus, move initial focus into navigator stage, cleanup speech on unmount
  useEffect(() => {
    previouslyFocusedRef.current =
      returnFocusEl ?? (document.activeElement as HTMLElement | null);
    stageRef.current?.focus();

    return () => {
      stopSpeech();
      const target = previouslyFocusedRef.current;
      if (target && typeof target.focus === "function" && document.body.contains(target)) {
        target.focus();
      }
    };
  }, [returnFocusEl, stopSpeech]);

  const navigateTo = useCallback(
    (nodeId: string) => {
      const node = tree.byId[nodeId];
      if (!node) return;
      setActiveId(node.id);
      onNodeChangeRef.current?.(node.id);
      const hint = tree.getNavigationHint(node.id);
      const msg = isHi
        ? `${node.roleLabel}: ${node.spoken}`
        : `${node.roleLabel}: ${node.spoken}${hint ? `. ${hint}` : ""}`;
      emitNodeMessage(msg);
    },
    [emitNodeMessage, isHi, tree]
  );

  const handleClose = useCallback(() => {
    stopSpeech();
    onClose();
  }, [onClose, stopSpeech]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDialogElement>) => {
      // Focus trap for Tab / Shift+Tab
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement as HTMLElement | null;

        if (e.shiftKey && (current === first || !dialogRef.current.contains(current))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && current === last) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      const target = e.target as HTMLElement | null;
      const isNativeButton = Boolean(target?.closest("button, a, input, select, textarea"));

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        if (firstChild) {
          navigateTo(firstChild.id);
        } else {
          emitNodeMessage(
            isHi
              ? `${activeNode.roleLabel} के अंदर कोई उप-पद नहीं है।`
              : `No sub-terms inside ${activeNode.roleLabel}`
          );
        }
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (parentNode) {
          navigateTo(parentNode.id);
        } else {
          emitNodeMessage(
            isHi ? "पहले से ही पूर्ण समीकरण पर हैं।" : "Already at full equation"
          );
        }
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        if (prevSibling) {
          navigateTo(prevSibling.id);
        } else {
          emitNodeMessage(
            isHi ? "इस समूह का पहला पद।" : "First term in this group"
          );
        }
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        if (nextSibling) {
          navigateTo(nextSibling.id);
        } else {
          emitNodeMessage(
            isHi ? "इस समूह का अंतिम पद।" : "Last term in this group"
          );
        }
        return;
      }

      if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        navigateTo(tree.root.id);
        return;
      }

      if ((e.key === " " || e.key === "Enter") && !isNativeButton) {
        e.preventDefault();
        e.stopPropagation();
        void speakText(`${activeNode.roleLabel}: ${activeNode.spoken}`);
      }
    },
    [
      activeNode,
      emitNodeMessage,
      firstChild,
      handleClose,
      isHi,
      navigateTo,
      nextSibling,
      parentNode,
      prevSibling,
      speakText,
      tree.root.id,
    ]
  );

  const handleCopyBraille = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(activeNode.nemeth);
      setCopiedBraille(true);
      playEarcon("success");
      announceToScreenReader(
        lang === "hi" ? "नेमेथ ब्रेल क्लिपबोर्ड पर कॉपी हो गया।" : "Copied Nemeth Braille to clipboard.",
        "polite"
      );
      setTimeout(() => setCopiedBraille(false), 1800);
    } catch {
      playEarcon("error");
      announceToScreenReader(
        lang === "hi" ? "नेमेथ ब्रेल कॉपी नहीं हो सका।" : "Could not copy Nemeth Braille to clipboard.",
        "polite"
      );
    }
  }, [activeNode.nemeth, lang]);

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <dialog
        ref={dialogRef}
        open
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onKeyDown={handleKeyDown}
        className="relative m-0 w-full max-w-3xl max-h-[90vh] overflow-y-auto border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xl flex flex-col p-0"
      >
        {/* Header */}
        <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base sm:text-lg font-bold text-[var(--ink-primary)] truncate">
              {caption || (lang === "hi" ? "गणित ट्री एक्सप्लोरर" : "Math Tree Explorer")}
            </h2>
            <p id={descId} className="mono-data text-xs text-[var(--ink-secondary)] mt-0.5">
              {isHi
                ? "↓ अंदर · ↑ बाहर · ← → पद · Home मूल · Space सुनें · Esc बंद करें"
                : "↓ Into · ↑ Out · ← → Siblings · Home Root · Space Speak · Esc Close"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={lang === "hi" ? "बंद करें (Esc)" : "Close Math Tree Explorer (Escape)"}
            className="min-w-9 min-h-9 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Breadcrumb path */}
        <nav
          aria-label={lang === "hi" ? "समीकरण पथ" : "Equation breadcrumb path"}
          className="border-b border-[var(--border-muted)] bg-[var(--bg-plate)] px-5 py-2.5 flex flex-wrap items-center gap-1 text-xs"
        >
          {breadcrumb.map((crumb, idx) => {
            const isCurrent = idx === breadcrumb.length - 1;
            return (
              <span key={crumb.id} className="inline-flex items-center gap-1">
                {idx > 0 && (
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-secondary)]" aria-hidden="true" />
                )}
                <button
                  type="button"
                  onClick={() => navigateTo(crumb.id)}
                  aria-current={isCurrent ? "location" : undefined}
                  className={`px-2 py-0.5 border font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors ${
                    isCurrent
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {crumb.roleLabel}
                </button>
              </span>
            );
          })}
        </nav>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4">
          {/* Full Equation Overview */}
          <div className="border border-[var(--border-muted)] bg-[var(--bg-plate)] px-4 py-3">
            <div className="mono-data text-[11px] font-bold uppercase tracking-wide text-[var(--ink-secondary)] mb-1">
              {lang === "hi" ? "पूर्ण समीकरण" : "Full Equation"}
            </div>
            <div className="text-lg sm:text-xl text-[var(--ink-primary)] overflow-x-auto">
              <MathView
                latex={tree.root.latex}
                displayMode={true}
                spokenLabel={tree.root.spoken}
                lang={lang}
              />
            </div>
          </div>

          {/* Focused Sub-expression Stage (primary arrow-key target) */}
          <div
            ref={stageRef}
            tabIndex={0}
            aria-label={
              isHi
                ? `${activeNode.roleLabel}: ${activeNode.spoken}। नेविगेट करने के लिए तीर कुंजियाँ, बोलने के लिए Space, बंद करने के लिए Escape दबाएँ।`
                : `${activeNode.roleLabel}: ${activeNode.spoken}. Use arrow keys to navigate, Space to speak, Escape to close.`
            }
            className="border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="mono-data text-xs font-bold px-2 py-0.5 bg-[var(--accent)] text-[var(--accent-ink)]">
                {activeNode.roleLabel}
              </span>
              <button
                type="button"
                onClick={() => void speakText(`${activeNode.roleLabel}: ${activeNode.spoken}`)}
                className="min-h-8 inline-flex items-center gap-1.5 px-3 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isSpeaking ? (isHi ? "बोल रहा है…" : "Speaking…") : (isHi ? "सुनें (Space)" : "Speak (Space)")}</span>
              </button>
            </div>

            <div className="text-2xl sm:text-3xl text-[var(--ink-primary)] py-2 overflow-x-auto">
              <MathView
                latex={activeNode.latex || "\\text{ }"}
                displayMode={true}
                spokenLabel={activeNode.spoken}
                lang={lang}
              />
            </div>

            <p lang={lang} className="mt-2 text-base font-medium text-[var(--ink-primary)] leading-relaxed">
              {activeNode.spoken}
            </p>
          </div>

          {/* Live Nemeth Braille Strip */}
          <div className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="mono-data text-[11px] font-bold uppercase tracking-wide text-[var(--ink-secondary)]">
                {isHi ? "नेमेथ ब्रेल" : "Nemeth Braille"}
              </div>
              <div
                aria-label={
                  isHi
                    ? `${activeNode.roleLabel} के लिए नेमेथ ब्रेल`
                    : `Nemeth Braille for ${activeNode.roleLabel}`
                }
                className="mt-1 font-mono text-2xl tracking-wider text-[var(--ink-primary)] break-all select-all"
              >
                {activeNode.nemeth || "—"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyBraille()}
              disabled={!activeNode.nemeth}
              className="min-h-8 inline-flex items-center gap-1.5 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors shrink-0"
            >
              {copiedBraille ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {/* Direct Navigation Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigateTo(tree.root.id)}
                disabled={activeNode.id === tree.root.id}
                className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <Home className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Root</span>
              </button>
              <button
                type="button"
                onClick={() => parentNode && navigateTo(parentNode.id)}
                disabled={!parentNode}
                className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Parent</span>
              </button>
              <button
                type="button"
                onClick={() => prevSibling && navigateTo(prevSibling.id)}
                disabled={!prevSibling}
                className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                onClick={() => nextSibling && navigateTo(nextSibling.id)}
                disabled={!nextSibling}
                className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Next</span>
              </button>
              <button
                type="button"
                onClick={() => firstChild && navigateTo(firstChild.id)}
                disabled={!firstChild}
                className="min-h-8 inline-flex items-center gap-1 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors"
              >
                <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Into</span>
              </button>
            </div>

            {activeNode.children.length > 0 && (
              <span className="mono-data text-xs text-[var(--ink-secondary)]">
                {activeNode.children.length}{" "}
                {activeNode.children.length === 1 ? "sub-term" : "sub-terms"} inside
              </span>
            )}
          </div>

          {/* Child term chips for quick pointer/keyboard jumping */}
          {activeNode.children.length > 0 && (
            <div className="border-t border-[var(--border-muted)] pt-3">
              <div className="mono-data text-[11px] font-bold uppercase tracking-wide text-[var(--ink-secondary)] mb-2">
                {lang === "hi" ? "अंदर के पद" : "Sub-terms inside"}
              </div>
              <div className="flex flex-wrap gap-2">
                {activeNode.children.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => navigateTo(child.id)}
                    className="px-3 py-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)] text-xs font-bold hover:bg-[var(--bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] motion-safe:transition-colors text-left"
                  >
                    <span className="mono-data text-[var(--accent)] mr-1.5">{child.roleLabel}:</span>
                    <span>{child.spoken}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </dialog>
    </div>
  );

  if (typeof document === "undefined") {
    return modalContent;
  }
  return createPortal(modalContent, document.body);
}
