"use client";

import {
  ChevronDown,
  ChevronRight,
  Contrast,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MathView } from "@/components/MathView";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { VerificationBadge } from "@/components/VerificationBadge";
import { SonifyEngine, type SonifySpeed } from "@/lib/sonifyEngine";
import {
  buildSemanticTree,
  getBlockHeadline,
  getCropImageUrl,
  getShortChipLabel,
  type SemanticTreeRow,
} from "@/lib/readingOrder";
import type { LanguageCode, PageBlock, TutorTourStep } from "@/types/stemsense";

interface DiagramInspectorPanelProps {
  block: PageBlock | null;
  inspectableBlocks: PageBlock[];
  lang: LanguageCode;
  screenReaderMode?: boolean;
  onSpeakText?: (text: string) => void;
  tourSteps: TutorTourStep[];
  activeTourStepIndex: number;
  isTourActive: boolean;
  tourComplete: boolean;
  pausedAtDiagram: boolean;
  isActiveSpeechNode: boolean;
  focusTrigger: number;
  onSelectInspectable: (block: PageBlock) => void;
  onPlayTourStep: (stepIndex: number, block: PageBlock) => void;
  onReplayDiagramTour: (block: PageBlock) => void;
  onPrevTourStep: () => void;
  onRepeatTourStep: () => void;
  onNextTourStep: () => void;
  onSpeakRawRow: (row: SemanticTreeRow, block: PageBlock) => void;
  onContinueReading: () => void;
  onReturnToPage: () => void;
  onExploreStateChange?: (exploring: boolean) => void;
  onSonifyBlock?: (block: PageBlock) => void;
  sonifyTrigger?: number;
  onOpenTactileSvg?: (block: PageBlock) => void;
  onOpenMathBraille?: (block: PageBlock) => void;
}

function parseClockAnchor(step?: TutorTourStep | null): { x: number; y: number; label: string } | null {
  if (!step) return null;
  const text = `${step.title} ${step.narration}`.toLowerCase();
  const clockMatch = text.match(/\b(1[0-2]|[1-9])\s*(?:o['’]?clock)\b/);
  if (clockMatch) {
    const hour = Number(clockMatch[1]) % 12;
    const angle = ((hour * 30 - 90) * Math.PI) / 180;
    return {
      x: Math.round(50 + 34 * Math.cos(angle)),
      y: Math.round(50 + 34 * Math.sin(angle)),
      label: `${clockMatch[1]} o'clock`,
    };
  }
  if (/\bcenter\b|\bcentre\b|\bmiddle\b/.test(text)) return { x: 50, y: 50, label: "Center" };
  if (/\btop\b|\bupper\b/.test(text)) return { x: 50, y: 18, label: "Top" };
  if (/\bbottom\b|\blower\b/.test(text)) return { x: 50, y: 82, label: "Bottom" };
  if (/\bleft\b/.test(text)) return { x: 18, y: 50, label: "Left" };
  if (/\bright\b/.test(text)) return { x: 82, y: 50, label: "Right" };
  return null;
}

function buildDeduplicatedChipLabels(
  items: PageBlock[],
  lang: LanguageCode
): Map<string, string> {
  const baseLabels = items.map((item) => getShortChipLabel(item, lang));
  const counts = new Map<string, number>();
  for (const lbl of baseLabels) {
    counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const result = new Map<string, string>();
  items.forEach((item, idx) => {
    const lbl = baseLabels[idx];
    const total = counts.get(lbl) ?? 1;
    if (total > 1) {
      const n = (seen.get(lbl) ?? 0) + 1;
      seen.set(lbl, n);
      result.set(item.block_id, `${lbl} (${n})`);
    } else {
      result.set(item.block_id, lbl);
    }
  });
  return result;
}

export function DiagramInspectorPanel({
  block,
  inspectableBlocks,
  lang,
  screenReaderMode = false,
  onSpeakText,
  tourSteps,
  activeTourStepIndex,
  isTourActive,
  tourComplete,
  pausedAtDiagram,
  isActiveSpeechNode,
  focusTrigger,
  onSelectInspectable,
  onPlayTourStep,
  onReplayDiagramTour,
  onPrevTourStep,
  onRepeatTourStep,
  onNextTourStep,
  onSpeakRawRow,
  onContinueReading,
  onReturnToPage,
  onExploreStateChange,
  onSonifyBlock: _onSonifyBlock,
  sonifyTrigger = 0,
  onOpenTactileSvg,
  onOpenMathBraille,
}: DiagramInspectorPanelProps) {
  const panelBaseId = useId();
  const [zoom, setZoom] = useState(1);
  const [inverted, setInverted] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [focusedRowId, setFocusedRowId] = useState("grp-overview");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [isSonifying, setIsSonifying] = useState(false);
  const [sonifyProgress, setSonifyProgress] = useState(0);
  const [sonifySpeed, setSonifySpeed] = useState<SonifySpeed>("normal");
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const stepRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const panelRef = useRef<HTMLElement | null>(null);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const prevRawOpenRef = useRef(false);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const sonifyEngineRef = useRef<SonifyEngine | null>(null);
  const continueBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevTourCompleteRef = useRef(tourComplete);
  const activeTourStepIndexRef = useRef(activeTourStepIndex);
  const lastSonifyTriggerRef = useRef(sonifyTrigger);
  const onSpeakTextRef = useRef(onSpeakText);
  onSpeakTextRef.current = onSpeakText;

  const announceStatus = useCallback(
    (msg: string, politeness: "polite" | "assertive" = "polite") => {
      if (screenReaderMode) {
        announceToScreenReader(msg, politeness);
      } else if (onSpeakTextRef.current) {
        onSpeakTextRef.current(msg);
      } else {
        announceToScreenReader(msg, politeness);
      }
    },
    [screenReaderMode]
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  const stopSonify = useCallback((announceStop = false) => {
    sonifyEngineRef.current?.dispose();
    sonifyEngineRef.current = null;
    setIsSonifying(false);
    setSonifyProgress(0);
    if (announceStop) {
      announceStatus(
        lang === "hi" ? "ध्वनि रूपांतरण रोका गया।" : "Diagram sonification stopped.",
        "polite"
      );
    }
  }, [announceStatus, lang]);

  useEffect(() => {
    return () => {
      sonifyEngineRef.current?.dispose();
      sonifyEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isSonifying) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        stopSonify(true);
      }
    };
    window.addEventListener("keydown", onWindowKeyDown, true);
    return () => window.removeEventListener("keydown", onWindowKeyDown, true);
  }, [isSonifying, stopSonify]);

  const handleToggleSonify = useCallback(() => {
    if (!block) return;
    if (isSonifying) {
      stopSonify(true);
      return;
    }

    if (!sonifyEngineRef.current) {
      sonifyEngineRef.current = new SonifyEngine();
    }

    const reduced =
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    setPrefersReducedMotion(reduced);
    setSonifyProgress(0);
    setIsSonifying(true);

    const profile = sonifyEngineRef.current.play({
      speed: sonifySpeed,
      image: previewImgRef.current,
      block,
      tourSteps,
      reducedMotion: reduced,
      onProgress: (progress) => setSonifyProgress(progress),
      onComplete: () => {
        sonifyEngineRef.current?.dispose();
        sonifyEngineRef.current = null;
        setIsSonifying(false);
        setSonifyProgress(0);
        announceStatus(
          lang === "hi" ? "ध्वनि रूपांतरण पूरा हुआ।" : "Diagram sonification complete.",
          "polite"
        );
      },
      onError: () => {
        sonifyEngineRef.current?.dispose();
        sonifyEngineRef.current = null;
        setIsSonifying(false);
        setSonifyProgress(0);
        announceStatus(
          lang === "hi"
            ? "इस ब्राउज़र में वेब ऑडियो ध्वनि उपलब्ध नहीं है।"
            : "Audio sonification is unavailable in this browser.",
          "assertive"
        );
      },
    });

    if (profile) {
      const speedLabel = sonifySpeed === "slow" ? (lang === "hi" ? "धीमी गति" : "slow speed") : (lang === "hi" ? "सामान्य गति" : "normal speed");
      const peakText =
        profile.peaks.length > 0
          ? lang === "hi"
            ? `${profile.peaks.length} प्रमुख शिखर`
            : `${profile.peaks.length} peak${profile.peaks.length === 1 ? "" : "s"}`
          : lang === "hi"
            ? "निरंतर वक्र"
            : "continuous contour";
      announceStatus(
        lang === "hi"
          ? `आरेख ध्वनि चल रही है (${speedLabel}, ${peakText})। रोकने के लिए Escape दबाएँ।`
          : `Playing diagram sonification (${speedLabel}, ${peakText}). Press Escape to stop.`,
        "polite"
      );
    }
  }, [announceStatus, block, isSonifying, lang, sonifySpeed, stopSonify, tourSteps]);

  const handleToggleSonifySpeed = useCallback(() => {
    setSonifySpeed((prev) => {
      const next: SonifySpeed = prev === "normal" ? "slow" : "normal";
      announceStatus(
        lang === "hi"
          ? `ध्वनि गति: ${next === "slow" ? "धीमी" : "सामान्य"}`
          : `Sonification sweep speed set to ${next}.`,
        "polite"
      );
      return next;
    });
  }, [announceStatus, lang]);

  useEffect(() => {
    activeTourStepIndexRef.current = activeTourStepIndex;
  }, [activeTourStepIndex]);

  const chipLabels = useMemo(
    () => buildDeduplicatedChipLabels(inspectableBlocks, lang),
    [inspectableBlocks, lang]
  );

  const allRows = useMemo(
    () => (block ? buildSemanticTree(block, lang) : []),
    [block, lang]
  );

  const blockId = block?.block_id ?? null;
  const blockType = block?.block_type ?? null;

  useEffect(() => {
    sonifyEngineRef.current?.dispose();
    sonifyEngineRef.current = null;
    setIsSonifying(false);
    setSonifyProgress(0);
    setZoom(1);
    setRawOpen(false);
    setFocusedRowId("grp-overview");
    if (!blockId) return;
    if (blockType === "diagram") {
      setCollapsedGroups(new Set(["grp-overview", "grp-labels", "grp-connections"]));
    } else if (blockType === "table") {
      setCollapsedGroups(new Set(["grp-overview", "grp-table-headers"]));
    } else {
      setCollapsedGroups(new Set());
    }
  }, [blockId, blockType]);

  useEffect(() => {
    if (sonifyTrigger === lastSonifyTriggerRef.current) return;
    lastSonifyTriggerRef.current = sonifyTrigger;
    if (!block) return;
    handleToggleSonify();
  }, [sonifyTrigger, block, handleToggleSonify]);

  const visibleRows = useMemo(
    () => allRows.filter((row) => !row.parentId || !collapsedGroups.has(row.parentId)),
    [allRows, collapsedGroups]
  );

  const treeSetMeta = useMemo(() => {
    const groups = new Map<string, SemanticTreeRow[]>();
    for (const row of visibleRows) {
      const key = row.parentId ?? "__root__";
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    }
    const meta = new Map<string, { setSize: number; posInSet: number }>();
    groups.forEach((list) => {
      list.forEach((row, idx) => {
        meta.set(row.id, { setSize: list.length, posInSet: idx + 1 });
      });
    });
    return meta;
  }, [visibleRows]);

  const activeRowIndex = useMemo(() => {
    const idx = visibleRows.findIndex((r) => r.id === focusedRowId);
    return idx >= 0 ? idx : 0;
  }, [visibleRows, focusedRowId]);

  const activeRow = visibleRows[activeRowIndex] ?? visibleRows[0] ?? null;

  useEffect(() => {
    if (focusTrigger <= 0) return;
    const timer = window.setTimeout(() => {
      const targetStep = stepRefs.current.get(Math.max(0, activeTourStepIndexRef.current));
      if (targetStep) {
        targetStep.focus({ preventScroll: false });
      } else {
        panelRef.current?.focus();
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [focusTrigger]);

  useEffect(() => {
    if (!isTourActive || activeTourStepIndex < 0) return;
    const el = stepRefs.current.get(activeTourStepIndex);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      block: "nearest",
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }, [isTourActive, activeTourStepIndex]);

  useEffect(() => {
    const wasComplete = prevTourCompleteRef.current;
    prevTourCompleteRef.current = tourComplete;
    if (tourComplete && !wasComplete && tourSteps.length > 0) {
      const timer = window.setTimeout(() => {
        continueBtnRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [tourComplete, tourSteps.length]);

  const returnFocusToActiveBlock = useCallback(() => {
    if (block) {
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(block.block_id)
          : block.block_id.replace(/"/g, '\\"');
      const triggerEl =
        document.querySelector<HTMLElement>(`[data-block-trigger="${escaped}"]`) ??
        document.querySelector<HTMLElement>(`[data-block-id="${escaped}"]`);
      if (triggerEl && typeof triggerEl.focus === "function") {
        triggerEl.focus();
        return;
      }
    }
    onReturnToPage();
  }, [block, onReturnToPage]);

  // Focus first treeitem when Extracted Parts <details> opens
  useEffect(() => {
    const wasOpen = prevRawOpenRef.current;
    prevRawOpenRef.current = rawOpen;
    if (rawOpen && !wasOpen) {
      const timer = window.setTimeout(() => {
        const firstItem = treeRef.current?.querySelector<HTMLElement>('[role="treeitem"]');
        if (firstItem) {
          firstItem.focus();
        } else {
          treeRef.current?.focus();
        }
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [rawOpen]);

  const moveRawFocus = (nextIdx: number, speakNow: boolean) => {
    if (!block || visibleRows.length === 0) return;
    const clamped = Math.max(0, Math.min(visibleRows.length - 1, nextIdx));
    const target = visibleRows[clamped];
    setFocusedRowId(target.id);
    itemRefs.current.get(target.id)?.focus();
    if (speakNow) onSpeakRawRow(target, block);
  };

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const handleTreeKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    row: SemanticTreeRow,
    idx: number
  ) => {
    if (!block) return;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveRawFocus(idx + 1, true);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveRawFocus(idx - 1, true);
        break;
      case "Home":
        e.preventDefault();
        moveRawFocus(0, true);
        break;
      case "End":
        e.preventDefault();
        moveRawFocus(visibleRows.length - 1, true);
        break;
      case "ArrowRight":
        e.preventDefault();
        if (row.hasChildren && collapsedGroups.has(row.id)) toggleGroup(row.id);
        else if (row.hasChildren) moveRawFocus(idx + 1, true);
        else onSpeakRawRow(row, block);
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (row.hasChildren && !collapsedGroups.has(row.id)) toggleGroup(row.id);
        else if (row.parentId) {
          const parentIdx = visibleRows.findIndex((r) => r.id === row.parentId);
          if (parentIdx >= 0) moveRawFocus(parentIdx, true);
        }
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        e.stopPropagation();
        onSpeakRawRow(row, block);
        break;
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        returnFocusToActiveBlock();
        break;
      default:
        break;
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (inspectableBlocks.length <= 1) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") {
      nextIdx = (currentIdx + 1) % inspectableBlocks.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (currentIdx - 1 + inspectableBlocks.length) % inspectableBlocks.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = inspectableBlocks.length - 1;
    }
    if (nextIdx >= 0) {
      e.preventDefault();
      e.stopPropagation();
      const target = inspectableBlocks[nextIdx];
      onSelectInspectable(target);
      tabRefs.current.get(target.block_id)?.focus();
    }
  };

  if (!block) {
    return (
      <aside
        aria-label={lang === "hi" ? "आरेख गाइडेड टूर" : "Guided diagram tour"}
        className="border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 lg:h-full flex flex-col"
      >
        <h2 className="text-base font-bold text-[var(--ink-primary)]">
          {lang === "hi" ? "गाइडेड टूर" : "Guided Tour"}
        </h2>
        <p className="text-sm text-[var(--ink-secondary)] mt-2">
          {lang === "hi"
            ? "इस पृष्ठ पर अभी कोई आरेख, तालिका या समीकरण उपलब्ध नहीं है।"
            : "No diagrams, tables, or equations detected on this page yet."}
        </p>
      </aside>
    );
  }

  const cropUrl = getCropImageUrl(block.source_crop);
  const headline = getBlockHeadline(block, lang);
  const clampedStepIdx =
    activeTourStepIndex >= 0 && activeTourStepIndex < tourSteps.length
      ? activeTourStepIndex
      : 0;
  const activeStep = tourSteps[clampedStepIdx] ?? null;
  const hasMultipleTabs = inspectableBlocks.length > 1;
  const tabPanelId = `${panelBaseId}-tabpanel`;
  const activeTabId = `${panelBaseId}-tab-${block.block_id}`;
  const warnings =
    block.verification
      ? lang === "hi"
        ? block.verification.warnings_hi
        : block.verification.warnings_en
      : [];

  const handleInspectorKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!block) return;
    const target = e.target as HTMLElement | null;
    const isTyping = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
    if (e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (isSonifying) return;
      e.preventDefault();
      e.stopPropagation();
      returnFocusToActiveBlock();
      return;
    }
    if (isTyping || e.ctrlKey || e.metaKey) return;

    const k = e.key.toLowerCase();
    if (!e.altKey && !e.shiftKey && (e.key === "+" || e.key === "=")) {
      if (cropUrl) {
        e.preventDefault();
        e.stopPropagation();
        setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      }
      return;
    }
    if (!e.altKey && !e.shiftKey && e.key === "-") {
      if (cropUrl) {
        e.preventDefault();
        e.stopPropagation();
        setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))));
      }
      return;
    }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && k === "s" && cropUrl) {
      e.preventDefault();
      e.stopPropagation();
      handleToggleSonifySpeed();
      return;
    }
    if (e.altKey && !e.shiftKey) {
      if (k === "0" && cropUrl && zoom > 1) {
        e.preventDefault();
        e.stopPropagation();
        setZoom(1);
      } else if (k === "i" && cropUrl) {
        e.preventDefault();
        e.stopPropagation();
        setInverted((v) => !v);
      } else if (k === "t" && onOpenTactileSvg) {
        e.preventDefault();
        e.stopPropagation();
        onOpenTactileSvg(block);
      } else if (k === "b" && onOpenMathBraille && block.block_type === "equation") {
        e.preventDefault();
        e.stopPropagation();
        onOpenMathBraille(block);
      } else if (k === "e") {
        e.preventDefault();
        e.stopPropagation();
        setRawOpen((prev) => !prev);
      }
    }
  };

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      onKeyDown={handleInspectorKeyDown}
      onFocus={() => onExploreStateChange?.(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onExploreStateChange?.(false);
        }
      }}
      aria-label={
        lang === "hi"
          ? `${headline} गाइडेड टूर`
          : `${headline} guided tour`
      }
      className={`border-2 bg-[var(--bg-surface)] flex flex-col lg:h-full lg:min-h-0 lg:overflow-hidden ${
        isTourActive || pausedAtDiagram
          ? "border-[var(--accent)]"
          : "border-[var(--border-strong)]"
      }`}
    >
      {/* Header */}
      <div className="border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-[180px]">
            <h2 className="text-base font-bold text-[var(--ink-primary)] leading-snug break-words">
              {headline}
            </h2>
            <p className="mono-data text-xs text-[var(--ink-secondary)] mt-0.5">
              {tourSteps.length > 0
                ? isTourActive && activeTourStepIndex >= 0
                  ? lang === "hi"
                    ? `गाइडेड टूर · चरण ${clampedStepIdx + 1} / ${tourSteps.length}`
                    : `Guided Tour · Step ${clampedStepIdx + 1} of ${tourSteps.length}`
                  : lang === "hi"
                    ? `गाइडेड टूर · ${tourSteps.length} चरण`
                    : `Guided Tour · ${tourSteps.length} steps`
                : lang === "hi"
                  ? "आरेख विवरण"
                  : "Figure details"}
            </p>
          </div>
        </div>

        {/* Deduplicated switcher when page has multiple figures/tables/equations */}
        {hasMultipleTabs && (
          <div
            role="tablist"
            aria-label={lang === "hi" ? "आरेख व तालिका चुनें" : "Select diagram, table, or equation"}
            className="flex flex-wrap gap-1.5 pt-1"
          >
            {inspectableBlocks.map((item, idx) => {
              const selected = item.block_id === block.block_id;
              return (
                <button
                  key={item.block_id}
                  id={`${panelBaseId}-tab-${item.block_id}`}
                  ref={(el) => {
                    if (el) tabRefs.current.set(item.block_id, el);
                    else tabRefs.current.delete(item.block_id);
                  }}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={tabPanelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onSelectInspectable(item)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`mono-data text-xs font-bold min-h-8 px-2.5 py-1 border-[1.5px] transition-colors ${
                    selected
                      ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {chipLabels.get(item.block_id) ?? getShortChipLabel(item, lang)}
                </button>
              );
            })}
          </div>
        )}

        {/* Optional pause banner if user explicitly turned Pause at Diagrams ON */}
        {pausedAtDiagram && (
          <div className="border-[1.5px] border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[var(--ink-primary)]">
              {lang === "hi"
                ? "आरेख पर रुका हुआ है — 1/2/3 से चरण सुनें"
                : "Paused at figure — press 1/2/3 for steps"}
            </p>
            <button
              type="button"
              onClick={onContinueReading}
              className="min-h-8 inline-flex items-center gap-1.5 px-2.5 py-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90 transition-opacity"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lang === "hi" ? "आगे पढ़ें (3)" : "Continue (3)"}</span>
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div
        id={hasMultipleTabs ? tabPanelId : undefined}
        role={hasMultipleTabs ? "tabpanel" : undefined}
        aria-labelledby={hasMultipleTabs ? activeTabId : undefined}
        className="flex-1 overflow-y-auto flex flex-col"
      >
        {/* Compact cropped preview */}
        {cropUrl && (
          <div className="border-b border-[var(--border-muted)] bg-[var(--bg-plate)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="mono-data text-xs font-bold text-[var(--ink-secondary)]">
                {lang === "hi" ? "आरेख झलक" : "Diagram preview"}
              </span>
              <div className="flex flex-wrap items-center gap-1 max-w-full">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                  disabled={zoom <= 1}
                  aria-keyshortcuts="-"
                  className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  aria-label={lang === "hi" ? "ज़ूम कम करें" : "Zoom out"}
                >
                  <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <span className="mono-data text-xs font-bold px-1.5 min-w-[42px] text-center text-[var(--ink-primary)]">
                  {zoom.toFixed(zoom === 1 ? 0 : 2)}×
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  disabled={zoom >= 3}
                  aria-keyshortcuts="+"
                  className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  aria-label={lang === "hi" ? "ज़ूम बढ़ाएँ" : "Zoom in"}
                >
                  <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setInverted((v) => !v)}
                  aria-pressed={inverted}
                  aria-keyshortcuts="Alt+I"
                  className={`min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] text-xs mono-data font-bold transition-colors ${
                    inverted
                      ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                  }`}
                  aria-label={lang === "hi" ? "रंग उलटें" : "Invert diagram colors"}
                >
                  <Contrast className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{lang === "hi" ? "उलट" : "Invert"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleSonify}
                  aria-pressed={isSonifying}
                  aria-keyshortcuts={isSonifying ? "Escape" : "s"}
                  aria-label={
                    isSonifying
                      ? lang === "hi"
                        ? "आरेख ध्वनि रोकें (Escape)"
                        : "Stop diagram sonification (Escape)"
                      : lang === "hi"
                        ? "आरेख ध्वनि चलाएँ"
                        : "Sonify diagram left to right"
                  }
                  className={`min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] text-xs mono-data font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                    isSonifying
                      ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {isSonifying ? (
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {isSonifying
                      ? lang === "hi"
                        ? "रोकें"
                        : "Stop"
                      : lang === "hi"
                        ? "ध्वनि"
                        : "Sonify"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleSonifySpeed}
                  aria-pressed={sonifySpeed === "slow"}
                  aria-keyshortcuts="Alt+Shift+S"
                  aria-label={
                    sonifySpeed === "slow"
                      ? lang === "hi"
                        ? "गति: धीमी — सामान्य करने के लिए दबाएँ"
                        : "Speed: Slow. Activate to switch sonify sweep to Normal."
                      : lang === "hi"
                        ? "गति: सामान्य — धीमी करने के लिए दबाएँ"
                        : "Speed: Normal. Activate to switch sonify sweep to Slow."
                  }
                  className={`min-h-8 h-8 px-2 inline-flex items-center border-[1.5px] text-xs mono-data font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                    sonifySpeed === "slow"
                      ? "bg-[var(--accent-soft)] text-[var(--ink-primary)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {sonifySpeed === "slow"
                    ? lang === "hi"
                      ? "गति: धीमी"
                      : "Speed: Slow"
                    : lang === "hi"
                      ? "गति: सामान्य"
                      : "Speed: Normal"}
                </button>
                {onOpenTactileSvg && (
                  <button
                    type="button"
                    onClick={() => onOpenTactileSvg(block)}
                    aria-keyshortcuts="Alt+T"
                    className="min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] text-xs mono-data font-bold"
                  >
                    <span>{lang === "hi" ? "टैक्टाइल SVG" : "Tactile SVG"}</span>
                  </button>
                )}
                {onOpenMathBraille && block.block_type === "equation" && (
                  <button
                    type="button"
                    onClick={() => onOpenMathBraille(block)}
                    aria-keyshortcuts="Alt+B"
                    className="min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] text-xs mono-data font-bold"
                  >
                    <span>{lang === "hi" ? "नेमेथ ब्रेल" : "Nemeth & Math Tree"}</span>
                  </button>
                )}
                {zoom > 1 && (
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    aria-keyshortcuts="Alt+0"
                    className="min-w-8 min-h-8 w-8 h-8 inline-flex items-center justify-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    aria-label={lang === "hi" ? "आकार रीसेट करें" : "Reset zoom"}
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="relative border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-auto min-h-[240px] max-h-[42vh] flex items-center justify-center p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={previewImgRef}
                src={cropUrl}
                alt={block.source_crop?.caption_text || headline}
                style={
                  zoom === 1
                    ? { filter: inverted ? "invert(1) hue-rotate(180deg)" : "none" }
                    : {
                        transform: `scale(${zoom})`,
                        transformOrigin: "top center",
                        filter: inverted ? "invert(1) hue-rotate(180deg)" : "none",
                      }
                }
                className={
                  zoom === 1
                    ? "max-h-[38vh] w-auto max-w-full object-contain block select-none"
                    : "max-w-full h-auto block select-none"
                }
              />
              {isSonifying && (() => {
                const displayProgress = prefersReducedMotion
                  ? Math.round(sonifyProgress * 10) / 10
                  : sonifyProgress;
                const leftPct = Math.max(0, Math.min(100, displayProgress * 100));
                return (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                  >
                    <div
                      style={{ left: `${leftPct}%` }}
                      className="absolute top-0 bottom-0 -translate-x-1/2 w-[3px] bg-[var(--accent)] shadow-[0_0_0_1px_var(--bg-surface)]"
                    />
                    <span className="absolute top-2 right-2 px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-[10px] font-bold">
                      {lang === "hi"
                        ? `ध्वनि ${Math.round(leftPct)}%`
                        : `Sweep ${Math.round(leftPct)}%`}
                    </span>
                  </div>
                );
              })()}
              {(() => {
                const anchor = isTourActive
                  ? parseClockAnchor(tourSteps[activeTourStepIndex] ?? null)
                  : null;
                if (!anchor) return null;
                return (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                  >
                    <span
                      style={{ left: `${anchor.x}%`, top: `${anchor.y}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full border-2 border-[var(--accent)] bg-[var(--accent)]/20 flex items-center justify-center shadow-sm"
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent)]" />
                    </span>
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-[10px] font-bold">
                      {lang === "hi"
                        ? `चरण ${activeTourStepIndex + 1}/${tourSteps.length} · ${anchor.label}`
                        : `Step ${activeTourStepIndex + 1}/${tourSteps.length} · ${anchor.label}`}
                    </span>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* Verification warnings if any (static metadata note, not role="alert") */}
        {warnings.length > 0 && (
          <div
            role="note"
            className="mx-3 mt-3 border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] px-3 py-2 text-xs"
          >
            {warnings.map((w, idx) => (
              <p key={idx}>{w}</p>
            ))}
          </div>
        )}

        {/* End-of-tour prompt: continue reading page OR replay diagram */}
        {tourComplete && tourSteps.length > 0 && (
          <div
            aria-live="off"
            className="mx-3 mt-3 border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-3 flex flex-col gap-2"
          >
            <p className="text-xs font-bold text-[var(--ink-primary)]">
              {lang === "hi"
                ? "आरेख टूर पूरा हुआ। आगे का पृष्ठ पढ़ें या इस आरेख को फिर समझाएँ?"
                : "Tour finished. Continue reading the page, or replay this diagram?"}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                ref={continueBtnRef}
                type="button"
                onClick={onContinueReading}
                className="min-h-8 h-8 px-3 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "hi" ? "आगे पढ़ें (3)" : "Continue Page (3)"}</span>
              </button>
              <button
                type="button"
                onClick={() => onReplayDiagramTour(block)}
                className="min-h-8 h-8 px-3 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "hi" ? "फिर समझाएँ (2)" : "Replay Diagram (2)"}</span>
              </button>
            </div>
          </div>
        )}

        {/* Primary View: Continuous Guided Audio Tour */}
        <div className="p-3 flex flex-col gap-2">
          {tourSteps.length > 0 ? (
            <ol
              aria-label={lang === "hi" ? "आरेख टूर चरण" : "Guided tour steps"}
              className="flex flex-col gap-2"
            >
              {tourSteps.map((step, idx) => {
                const isCurrent = isTourActive && idx === activeTourStepIndex;
                return (
                  <li key={`${block.block_id}-step-${idx}`}>
                    <button
                      ref={(el) => {
                        if (el) stepRefs.current.set(idx, el);
                        else stepRefs.current.delete(idx);
                      }}
                      type="button"
                      aria-current={isCurrent ? "step" : undefined}
                      onClick={() => onPlayTourStep(idx, block)}
                      className={`w-full text-left px-3 py-2.5 border-[1.5px] transition-colors flex items-start gap-2.5 ${
                        isCurrent
                          ? "border-[var(--accent)] border-l-[4px] bg-[var(--accent-soft)] text-[var(--ink-primary)]"
                          : "border-[var(--border-muted)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                      }`}
                    >
                      <span
                        className={`mono-data text-xs font-bold w-6 h-6 shrink-0 inline-flex items-center justify-center border ${
                          isCurrent
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-chrome)] text-[var(--ink-primary)]"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold leading-snug">
                          {step.title}
                        </span>
                        <span className="block text-xs text-[var(--ink-secondary)] leading-relaxed mt-1">
                          {step.narration}
                        </span>
                      </span>
                      {isCurrent && (
                        <Volume2
                          className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-[var(--ink-secondary)] px-1 py-2">
              {lang === "hi"
                ? "इस आइटम के लिए सीधी व्याख्या बाईं ओर पढ़ी जाएगी।"
                : "This item plays straight through on the left. Open extracted parts below to inspect extracted details."}
            </p>
          )}

          {/* Collapsed Reviewer Toggle: Extracted Parts Tree */}
          <details
            open={rawOpen}
            onToggle={(e) => setRawOpen((e.currentTarget as HTMLDetailsElement).open)}
            className="mt-2 border-t border-[var(--border-muted)] pt-2"
          >
            <summary
              aria-keyshortcuts="Alt+E"
              className="cursor-pointer mono-data text-xs font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] py-1.5 select-none"
            >
              {lang === "hi"
                ? `निकाले गए भाग देखें (${allRows.length})`
                : `Inspect extracted parts (${allRows.length})`}
            </summary>

            {rawOpen && (
              <div
                ref={treeRef}
                tabIndex={-1}
                role="tree"
                aria-label={
                  lang === "hi"
                    ? `${headline} निकाले गए भाग`
                    : `${headline} extracted parts`
                }
                className="flex flex-col gap-1 mt-1.5 pb-1"
              >
                {visibleRows.map((row, idx) => {
                  const isFocused = row.id === (activeRow?.id ?? "");
                  const isExpanded = row.hasChildren && !collapsedGroups.has(row.id);
                  const setInfo = treeSetMeta.get(row.id);

                  return (
                    <div
                      key={row.id}
                      ref={(el) => {
                        if (el) itemRefs.current.set(row.id, el);
                        else itemRefs.current.delete(row.id);
                      }}
                      role="treeitem"
                      aria-level={row.depth + 1}
                      aria-setsize={setInfo?.setSize}
                      aria-posinset={setInfo?.posInSet}
                      aria-selected={isFocused}
                      aria-expanded={row.hasChildren ? isExpanded : undefined}
                      tabIndex={isFocused ? 0 : -1}
                      onClick={() => {
                        setFocusedRowId(row.id);
                        if (row.hasChildren) toggleGroup(row.id);
                        onSpeakRawRow(row, block);
                      }}
                      onKeyDown={(e) => handleTreeKeyDown(e, row, idx)}
                      className={`flex items-start gap-2 px-2 py-1.5 cursor-pointer text-xs transition-colors ${
                        row.depth === 1
                          ? "ml-4 border-l-[2px] border-l-[var(--border-muted)]"
                          : ""
                      } ${
                        isFocused
                          ? "border-[1.5px] border-[var(--accent)] bg-[var(--accent-soft)] font-bold"
                          : "border-[1.5px] border-transparent bg-[var(--bg-plate)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <span className="mt-0.5 w-3.5 h-3.5 shrink-0 inline-flex items-center justify-center text-[var(--ink-secondary)]">
                        {row.hasChildren ? (
                          isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          )
                        ) : (
                          <span className="w-1.5 h-1.5 bg-[var(--accent)]" aria-hidden="true" />
                        )}
                      </span>
                      <span className="flex-1 min-w-0 leading-snug">
                        {row.latex && (
                          <span className="block mb-1">
                            <MathView latex={row.latex} displayMode={false} />
                          </span>
                        )}
                        <span className="block break-words">{row.label}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </details>
        </div>
      </div>

      {/* Tour Transport Footer */}
      {tourSteps.length > 0 && (
        <div className="border-t-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 py-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onPrevTourStep}
                aria-label={lang === "hi" ? "1 — पिछला चरण" : "1 — Previous step"}
                className="min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold"
              >
                <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
                <span>1</span>
              </button>
              <button
                type="button"
                onClick={onRepeatTourStep}
                aria-label={lang === "hi" ? "2 — चरण दोहराएँ" : "2 — Repeat step"}
                className={`min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] mono-data text-xs font-bold ${
                  isActiveSpeechNode
                    ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>2</span>
              </button>
              <button
                type="button"
                onClick={onNextTourStep}
                aria-label={lang === "hi" ? "3 — अगला चरण" : "3 — Next step"}
                className="min-h-8 h-8 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] mono-data text-xs font-bold"
              >
                <span>3</span>
                <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
