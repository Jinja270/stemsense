"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { playEarcon } from "@/lib/audioCues";
import { loadVisionSettings } from "@/lib/visionProfiles";
import type { LanguageCode, PageBlock } from "@/types/stemsense";
import type { AnalysisProgressState, AnalysisStageName } from "@/lib/sseClient";

interface AnalysisProgressCardProps {
  docTitle?: string | null;
  lang: LanguageCode;
  progressState?: AnalysisProgressState | null;
  onCancel: () => void;
}

interface StageDef {
  id: AnalysisStageName;
  threshold: number;
  labelEn: string;
  labelHi: string;
}

const ANALYSIS_STAGES: StageDef[] = [
  {
    id: "layout",
    threshold: 0,
    labelEn: "Scanning page layout & figures",
    labelHi: "पृष्ठ लेआउट और आरेख स्कैन किए जा रहे हैं",
  },
  {
    id: "cropping",
    threshold: 20,
    labelEn: "Cropping diagrams & equations (300 DPI)",
    labelHi: "आरेख और समीकरण क्रॉप किए जा रहे हैं (300 DPI)",
  },
  {
    id: "extracting",
    threshold: 42,
    labelEn: "Extracting text, equations & visual data",
    labelHi: "पाठ, समीकरण और आरेख डेटा निकाला जा रहा है",
  },
  {
    id: "verifying",
    threshold: 68,
    labelEn: "Verifying STEM math & structure (Tier 1–3)",
    labelHi: "गणित और संरचना सत्यापित की जा रही है (Tier 1–3)",
  },
  {
    id: "narrating",
    threshold: 88,
    labelEn: "Preparing Teacher Mode & offline audio",
    labelHi: "टीचर मोड और ऑफ़लाइन ऑडियो तैयार किया जा रहा है",
  },
];

function computeFallbackProgress(elapsedSec: number): number {
  // Smooth deterministic curve used only during upload/sample/sync fallback
  if (elapsedSec <= 2) return Math.min(20, Math.round(elapsedSec * 10));
  if (elapsedSec <= 5) return Math.min(42, Math.round(20 + ((elapsedSec - 2) / 3) * 22));
  if (elapsedSec <= 9) return Math.min(68, Math.round(42 + ((elapsedSec - 5) / 4) * 26));
  if (elapsedSec <= 13) return Math.min(88, Math.round(68 + ((elapsedSec - 9) / 4) * 20));
  const tail = 1 - Math.exp(-(elapsedSec - 13) / 5);
  return Math.min(92, Math.round(88 + tail * 4));
}

function getPreviewHeadline(block: PageBlock, isHi: boolean): string {
  if (block.block_type === "diagram") {
    return (
      block.diagram?.title ||
      block.source_crop?.caption_text ||
      (isHi ? "आरेख" : "Diagram")
    );
  }
  if (block.block_type === "equation") {
    return (
      (isHi ? block.equation?.spoken_hi : block.equation?.spoken_en) ||
      block.equation?.latex ||
      (isHi ? "समीकरण" : "Equation")
    );
  }
  if (block.block_type === "table") {
    return (
      block.source_crop?.caption_text ||
      (isHi ? "तालिका" : "Table")
    );
  }
  return isHi ? "पाठ अनुभाग" : "Text section";
}

function getPreviewSnippet(block: PageBlock, isHi: boolean): string {
  if (block.block_type === "text") {
    const raw = (isHi ? block.text_hi || block.text_en : block.text_en || block.text_hi) || "";
    const trimmed = raw.replace(/\s+/g, " ").trim();
    return trimmed.length > 220 ? `${trimmed.slice(0, 220)}…` : trimmed;
  }
  if (block.block_type === "diagram") {
    const raw =
      (isHi
        ? block.diagram?.summary_hi || block.diagram?.summary_en
        : block.diagram?.summary_en || block.diagram?.summary_hi) || "";
    const trimmed = raw.replace(/\s+/g, " ").trim();
    return trimmed.length > 180 ? `${trimmed.slice(0, 180)}…` : trimmed;
  }
  if (block.block_type === "table") {
    const raw =
      (isHi
        ? block.table?.summary_hi || block.table?.summary_en
        : block.table?.summary_en || block.table?.summary_hi) || "";
    const trimmed = raw.replace(/\s+/g, " ").trim();
    return trimmed.length > 180 ? `${trimmed.slice(0, 180)}…` : trimmed;
  }
  if (block.block_type === "equation") {
    const latex = block.equation?.latex?.trim() || "";
    return latex.length > 120 ? `${latex.slice(0, 120)}…` : latex;
  }
  return "";
}

function getBlockTypeBadge(blockType: PageBlock["block_type"], isHi: boolean): string {
  switch (blockType) {
    case "diagram":
      return isHi ? "आरेख" : "Diagram";
    case "equation":
      return isHi ? "समीकरण" : "Equation";
    case "table":
      return isHi ? "तालिका" : "Table";
    default:
      return isHi ? "पाठ" : "Text";
  }
}

export function AnalysisProgressCard({
  docTitle,
  lang,
  progressState,
  onCancel,
}: AnalysisProgressCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const lastAnnouncedStageRef = useRef<string | null>(null);
  const lastEarconErrorRef = useRef<string | null>(null);
  const lastAnnouncedCountAtRef = useRef<number>(0);
  const lastAnnouncedCountRef = useRef<number>(0);
  const hasErrorRef = useRef(false);
  hasErrorRef.current = Boolean(progressState?.error);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Soft 5-second heartbeat tick during long analyses for non-SR users
  useEffect(() => {
    const id = window.setInterval(() => {
      if (hasErrorRef.current) return;
      try {
        if (!loadVisionSettings().screenReaderMode) {
          playEarcon("tick");
        }
      } catch {
        // ignore
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, []);

  // Bind Escape to cancel active analysis when no dialog/modal is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "Escape" || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      onCancelRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const startedAt = performance.now();
    const id = window.setInterval(() => {
      setElapsedSec((performance.now() - startedAt) / 1000);
    }, 150);
    return () => window.clearInterval(id);
  }, []);

  const isHi = lang === "hi";
  const hasRealStream = Boolean(
    progressState && !progressState.isFallback && progressState.stage !== null
  );

  const progress = useMemo(() => {
    if (hasRealStream && progressState) {
      return Math.max(0, Math.min(100, Math.round(progressState.percent)));
    }
    return computeFallbackProgress(elapsedSec);
  }, [hasRealStream, progressState, elapsedSec]);

  const activeStageIndex = useMemo(() => {
    if (hasRealStream && progressState?.stage) {
      const idx = ANALYSIS_STAGES.findIndex((st) => st.id === progressState.stage);
      if (idx >= 0) return idx;
      if (progressState.step >= 1 && progressState.step <= ANALYSIS_STAGES.length) {
        return progressState.step - 1;
      }
    }
    return ANALYSIS_STAGES.reduce(
      (acc, st, idx) => (progress >= st.threshold ? idx : acc),
      0
    );
  }, [hasRealStream, progressState, progress]);

  const activeStage = ANALYSIS_STAGES[activeStageIndex];
  const liveStageText =
    hasRealStream && progressState?.label
      ? progressState.label
      : isHi
        ? activeStage.labelHi
        : activeStage.labelEn;

  const verifiedCount = progressState?.verifiedCount ?? 0;
  const totalBlocks = progressState?.totalBlocks ?? 0;
  const streamingBlocks = progressState?.streamingBlocks ?? [];

  const displayElapsedSec =
    progressState?.elapsedMs != null ? progressState.elapsedMs / 1000 : elapsedSec;
  const elapsedLabel = `${displayElapsedSec.toFixed(1)}s`;

  // Throttled screen-reader polite announcements:
  // announce major stage transitions immediately, throttle block-count updates to >= 2.5s
  useEffect(() => {
    if (progressState?.error) {
      setLiveAnnouncement(progressState.error);
      if (lastEarconErrorRef.current !== progressState.error) {
        lastEarconErrorRef.current = progressState.error;
        playEarcon("error");
      }
      return;
    }

    const stageKey = hasRealStream && progressState?.stage
      ? progressState.stage
      : activeStage.id;

    if (lastAnnouncedStageRef.current !== stageKey) {
      const isTransition = lastAnnouncedStageRef.current !== null;
      lastAnnouncedStageRef.current = stageKey;
      const stageLabel =
        hasRealStream && progressState?.label
          ? progressState.label
          : isHi
            ? activeStage.labelHi
            : activeStage.labelEn;
      setLiveAnnouncement(stageLabel);
      if (isTransition) {
        try {
          if (!loadVisionSettings().screenReaderMode) {
            playEarcon("tick");
          }
        } catch {
          // ignore
        }
      }
      return;
    }

    if (totalBlocks > 0 && verifiedCount > lastAnnouncedCountRef.current) {
      const now = performance.now();
      const isFinalBlock = verifiedCount >= totalBlocks;
      if (isFinalBlock || now - lastAnnouncedCountAtRef.current >= 2500) {
        lastAnnouncedCountAtRef.current = now;
        lastAnnouncedCountRef.current = verifiedCount;
        setLiveAnnouncement(
          isHi
            ? `${verifiedCount} में से ${totalBlocks} अनुभाग तैयार हैं।`
            : `${verifiedCount} of ${totalBlocks} sections ready.`
        );
      }
    }
  }, [
    activeStage.id,
    activeStage.labelEn,
    activeStage.labelHi,
    hasRealStream,
    isHi,
    progressState?.error,
    progressState?.label,
    progressState?.stage,
    totalBlocks,
    verifiedCount,
  ]);

  return (
    <div
      aria-busy="true"
      aria-label={
        isHi ? "पाठ्यपुस्तक पृष्ठ तैयार हो रहा है" : "Analyzing textbook page"
      }
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-5 h-full"
    >
      {/* Dedicated screen-reader status region (throttled to avoid chunk spam) */}
      <output aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </output>

      {/* Left / Primary: Staged Progress Card + progressive block preview or skeletons */}
      <div className="border-2 border-[var(--border-strong)] bg-[var(--bg-plate)] p-6 flex flex-col gap-5 lg:min-h-0 overflow-y-auto">
        <div className="border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 flex flex-col gap-4 shadow-sm shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex flex-col gap-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--ink-primary)]">
                <Loader2
                  className="w-4 h-4 shrink-0 motion-safe:animate-spin text-[var(--accent)]"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {docTitle
                    ? isHi
                      ? `${docTitle} तैयार हो रहा है`
                      : `Preparing ${docTitle}`
                    : isHi
                      ? "पाठ्यपुस्तक पृष्ठ तैयार हो रहा है"
                      : "Preparing textbook page"}
                </span>
              </div>
              <p className="mono-data text-xs text-[var(--ink-secondary)]">
                {isHi
                  ? `प्रगति ${progress}% · समय ${elapsedLabel}`
                  : `Progress ${progress}% · Elapsed ${elapsedLabel}`}
                {totalBlocks > 0
                  ? isHi
                    ? ` · ${verifiedCount}/${totalBlocks} अनुभाग तैयार`
                    : ` · ${verifiedCount}/${totalBlocks} sections ready`
                  : ""}
              </p>
              <p className="text-xs font-medium text-[var(--accent)] truncate">
                {liveStageText}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-keyshortcuts="Escape"
              className="h-8 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
            >
              {isHi ? "रद्द करें" : "Cancel"}
            </button>
          </div>

          {/* Horizontal Progress Bar (native semantic <progress>) */}
          <progress
            value={progress}
            max={100}
            aria-label={
              isHi
                ? `पृष्ठ विश्लेषण प्रगति ${progress} प्रतिशत`
                : `Page analysis progress ${progress} percent`
            }
            className="stemsense-progress h-3 w-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] overflow-hidden"
          />

          {/* Milestone Steps (visual list; polite announcements handled by sr-only region above) */}
          <ol className="flex flex-col gap-2" aria-live="off">
            {ANALYSIS_STAGES.map((stage, idx) => {
              const isDone = idx < activeStageIndex;
              const isActive = idx === activeStageIndex;
              const label =
                isActive && hasRealStream && progressState?.label
                  ? progressState.label
                  : isHi
                    ? stage.labelHi
                    : stage.labelEn;
              return (
                <li
                  key={stage.id}
                  className={`flex items-center gap-2.5 text-sm ${
                    isActive
                      ? "font-bold text-[var(--ink-primary)]"
                      : isDone
                        ? "font-medium text-[var(--accent)]"
                        : "text-[var(--ink-secondary)]"
                  }`}
                >
                  <span
                    className={`w-5 h-5 shrink-0 flex items-center justify-center border-[1.5px] ${
                      isDone
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : isActive
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border-muted)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
                    }`}
                    aria-hidden="true"
                  >
                    {isDone ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : isActive ? (
                      <span className="w-2 h-2 rounded-full bg-[var(--accent)] motion-safe:animate-pulse" />
                    ) : (
                      <span className="text-[10px] mono-data font-bold">
                        {idx + 1}
                      </span>
                    )}
                  </span>
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Progressive reading pane preview of verified blocks as they stream in */}
        {streamingBlocks.length > 0 ? (
          <section
            aria-label={isHi ? "सत्यापित अनुभाग पूर्वावलोकन" : "Verified sections preview"}
            className="flex flex-col gap-3"
          >
            {streamingBlocks.map((block, idx) => {
              const headline = getPreviewHeadline(block, isHi);
              const snippet = getPreviewSnippet(block, isHi);
              const isVerified = block.verification?.structural_valid ?? true;
              return (
                <article
                  key={block.block_id || `stream-${idx}`}
                  className="border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-col gap-1.5 motion-safe:transition-opacity motion-safe:duration-200"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="mono-data text-[11px] font-bold uppercase px-1.5 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink-primary)] shrink-0">
                        {getBlockTypeBadge(block.block_type, isHi)}
                      </span>
                      <span className="text-sm font-bold text-[var(--ink-primary)] truncate">
                        {headline}
                      </span>
                    </div>
                    {isVerified && (
                      <span className="inline-flex items-center gap-1 mono-data text-[11px] font-bold text-[var(--accent)] shrink-0">
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                        {isHi ? "सत्यापित" : "Verified"}
                      </span>
                    )}
                  </div>
                  {snippet && (
                    <p
                      className={`text-sm text-[var(--ink-secondary)] leading-relaxed ${
                        block.block_type === "equation" ? "mono-data" : ""
                      }`}
                    >
                      {snippet}
                    </p>
                  )}
                </article>
              );
            })}
            {totalBlocks > streamingBlocks.length && (
              <div className="h-16 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" aria-hidden="true" />
            )}
          </section>
        ) : (
          /* Lightweight shimmer skeletons before first verified block arrives */
          <div className="flex flex-col gap-3 opacity-80" aria-hidden="true">
            <div className="h-7 w-2/3 border border-[var(--border-muted)]/40 skeleton-shimmer" />
            <div className="h-20 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
            <div className="h-36 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
            <div className="h-14 w-5/6 border border-[var(--border-muted)]/40 skeleton-shimmer" />
          </div>
        )}
      </div>

      {/* Right / Diagram Inspector Skeleton */}
      <div
        className="border-2 border-[var(--border-strong)] bg-[var(--bg-plate)] p-5 flex flex-col gap-3 lg:min-h-0 overflow-hidden"
        aria-hidden="true"
      >
        <div className="h-6 w-1/2 border border-[var(--border-muted)]/40 skeleton-shimmer" />
        <div className="h-40 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
        <div className="h-9 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
        <div className="h-9 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
      </div>
    </div>
  );
}
