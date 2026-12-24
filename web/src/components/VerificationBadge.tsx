"use client";

import { useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";
import type { LanguageCode, VerificationResult } from "@/types/stemsense";

interface VerificationBadgeProps {
  verification: VerificationResult | null;
  lang: LanguageCode;
  showWarnings?: boolean;
}

export function VerificationBadge({
  verification,
  lang,
  showWarnings = true,
}: VerificationBadgeProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  if (!verification) {
    return (
      <span
        lang={lang}
        className="mono-data inline-flex items-center gap-1.5 text-xs font-bold leading-normal px-2.5 py-1 border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-subtle)] text-[var(--ink-primary)] whitespace-nowrap shrink-0"
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {lang === "hi" ? "असत्यापित" : "UNVERIFIED"}
      </span>
    );
  }

  const conf = verification.confidence;
  const warnings = lang === "hi" ? verification.warnings_hi : verification.warnings_en;
  const autoShowWarnings = showWarnings && (conf === "low" || conf === "medium") && warnings.length > 0;

  const badgeStyles =
    conf === "high"
      ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]"
      : conf === "medium"
        ? "bg-[var(--warn-bg)] text-[var(--ink-primary)] border-[var(--warn-border)]"
        : "bg-[var(--danger-bg)] text-[var(--ink-primary)] border-[var(--danger-border)]";

  const Icon =
    conf === "high" ? ShieldCheck : conf === "medium" ? AlertTriangle : ShieldAlert;

  const label =
    conf === "high"
      ? lang === "hi"
        ? `सत्यापित · स्तर ${verification.tier_passed}`
        : `VERIFIED · TIER ${verification.tier_passed}`
      : conf === "medium"
        ? lang === "hi"
          ? "समीक्षा चेतावनी · मध्यम"
          : "CHECK WARNING · MEDIUM"
        : lang === "hi"
          ? "कम विश्वसनीयता · अवरुद्ध"
          : "LOW CONFIDENCE · FLAGGED";

  const passText = lang === "hi" ? "सफल" : "Pass";
  const failText = lang === "hi" ? "असफल" : "Fail";
  const naText = lang === "hi" ? "लागू नहीं" : "N/A";

  return (
    <div
      lang={lang}
      className="flex flex-col items-end gap-1.5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          btnRef.current?.focus();
        }
      }}
    >
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`mono-data inline-flex items-center gap-1.5 text-xs font-bold leading-normal px-2.5 py-1 border-[1.5px] whitespace-nowrap shrink-0 cursor-pointer ${badgeStyles}`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div className="w-64 text-xs leading-relaxed px-3 py-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-left space-y-1">
          <div className="flex justify-between gap-2 mono-data">
            <span className="text-[var(--ink-secondary)]">
              {lang === "hi" ? "स्तर" : "Tier"}
            </span>
            <span className="font-bold">
              {lang === "hi"
                ? `स्तर ${verification.tier_passed}/3`
                : `Tier ${verification.tier_passed}/3`}
            </span>
          </div>
          <div className="flex justify-between gap-2 mono-data">
            <span className="text-[var(--ink-secondary)]">
              {lang === "hi" ? "सिंटैक्स (latex2mathml)" : "Syntax (latex2mathml)"}
            </span>
            <span className="font-bold">
              {verification.valid_syntax ? passText : failText}
            </span>
          </div>
          <div className="flex justify-between gap-2 mono-data">
            <span className="text-[var(--ink-secondary)]">
              {lang === "hi" ? "प्रतीकात्मक (SymPy)" : "Symbolic (SymPy)"}
            </span>
            <span className="font-bold">
              {verification.valid_symbolic === null
                ? naText
                : verification.valid_symbolic
                  ? passText
                  : failText}
            </span>
          </div>
          <div className="flex justify-between gap-2 mono-data">
            <span className="text-[var(--ink-secondary)]">
              {lang === "hi" ? "संरचनात्मक जाँच" : "Structural integrity"}
            </span>
            <span className="font-bold">
              {verification.structural_valid ? passText : failText}
            </span>
          </div>
          {warnings.length > 0 && (
            <ul
              role="note"
              className="mt-1.5 pt-1.5 border-t border-[var(--border-muted)] text-[var(--ink-primary)] space-y-0.5"
            >
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!open && autoShowWarnings && (
        <ul
          role="note"
          className="text-xs leading-relaxed px-2.5 py-1.5 border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--ink-primary)] max-w-md text-left"
        >
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
