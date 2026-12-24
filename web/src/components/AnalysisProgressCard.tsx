"use client";

import React, { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import type { LanguageCode } from "@/types/stemsense";

interface AnalysisProgressCardProps {
  docTitle?: string | null;
  lang: LanguageCode;
  onCancel: () => void;
}

interface StageDef {
  threshold: number;
  labelEn: string;
  labelHi: string;
}

const ANALYSIS_STAGES: StageDef[] = [
  {
    threshold: 0,
    labelEn: "Scanning page layout & figures",
    labelHi: "पृष्ठ लेआउट और आरेख स्कैन किए जा रहे हैं",
  },
  {
    threshold: 22,
    labelEn: "Cropping diagrams & equations (300 DPI)",
    labelHi: "आरेख और समीकरण क्रॉप किए जा रहे हैं (300 DPI)",
  },
  {
    threshold: 48,
    labelEn: "Verifying STEM math & structure (Tier 1–3)",
    labelHi: "गणित और संरचना सत्यापित की जा रही है (Tier 1–3)",
  },
  {
    threshold: 76,
    labelEn: "Preparing Teacher Mode & Kokoro audio",
    labelHi: "टीचर मोड और Kokoro ऑडियो तैयार किया जा रहा है",
  },
];

function computeProgress(elapsedSec: number): number {
  // Smooth deterministic curve that hits ~92% around 16s and never stalls or exceeds 92%
  if (elapsedSec <= 2) return Math.min(22, Math.round(elapsedSec * 11));
  if (elapsedSec <= 5) return Math.min(48, Math.round(22 + ((elapsedSec - 2) / 3) * 26));
  if (elapsedSec <= 10) return Math.min(76, Math.round(48 + ((elapsedSec - 5) / 5) * 28));
  const tail = 1 - Math.exp(-(elapsedSec - 10) / 5);
  return Math.min(92, Math.round(76 + tail * 16));
}

export function AnalysisProgressCard({
  docTitle,
  lang,
  onCancel,
}: AnalysisProgressCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startedAt = performance.now();
    const id = window.setInterval(() => {
      setElapsedSec((performance.now() - startedAt) / 1000);
    }, 150);
    return () => window.clearInterval(id);
  }, []);

  const progress = computeProgress(elapsedSec);
  const activeStageIndex = ANALYSIS_STAGES.reduce(
    (acc, st, idx) => (progress >= st.threshold ? idx : acc),
    0
  );
  const isHi = lang === "hi";
  const elapsedLabel = `${elapsedSec.toFixed(1)}s`;

  return (
    <div
      aria-busy="true"
      aria-label={
        isHi ? "पाठ्यपुस्तक पृष्ठ तैयार हो रहा है" : "Analyzing textbook page"
      }
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-5 h-full"
    >
      {/* Left / Primary: Staged Progress Card + lightweight layout skeletons */}
      <div className="border-2 border-[var(--border-strong)] bg-[var(--bg-plate)] p-6 flex flex-col gap-5 lg:min-h-0 overflow-hidden">
        <div className="border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 flex flex-col gap-4 shadow-sm">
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
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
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

          {/* Milestone Steps */}
          <ol className="flex flex-col gap-2.5" aria-live="polite">
            {ANALYSIS_STAGES.map((stage, idx) => {
              const isDone = idx < activeStageIndex;
              const isActive = idx === activeStageIndex;
              const label = isHi ? stage.labelHi : stage.labelEn;
              return (
                <li
                  key={stage.labelEn}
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

        {/* Lightweight shimmer skeletons below progress card */}
        <div className="flex flex-col gap-3 opacity-80" aria-hidden="true">
          <div className="h-7 w-2/3 border border-[var(--border-muted)]/40 skeleton-shimmer" />
          <div className="h-20 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
          <div className="h-36 w-full border border-[var(--border-muted)]/40 skeleton-shimmer" />
          <div className="h-14 w-5/6 border border-[var(--border-muted)]/40 skeleton-shimmer" />
        </div>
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
