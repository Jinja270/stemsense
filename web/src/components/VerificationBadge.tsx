"use client";

import { AlertTriangle, ShieldAlert, ShieldCheck } from "lucide-react";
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

  return (
    <div lang={lang} className="flex flex-col items-end gap-1.5">
      <span
        className={`mono-data inline-flex items-center gap-1.5 text-xs font-bold leading-normal px-2.5 py-1 border-[1.5px] whitespace-nowrap shrink-0 ${badgeStyles}`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
      {showWarnings && warnings.length > 0 && (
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
