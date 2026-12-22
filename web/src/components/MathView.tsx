"use client";

import katex from "katex";
import { useMemo } from "react";

interface MathViewProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
  spokenLabel?: string;
  lang?: "en" | "hi";
}

export function MathView({
  latex,
  displayMode = false,
  className = "",
  spokenLabel,
  lang = "en",
}: MathViewProps) {
  const rendered = useMemo(() => {
    try {
      return {
        html: katex.renderToString(latex, {
          displayMode,
          throwOnError: true,
          output: "htmlAndMathml",
          strict: false,
        }),
        error: false,
      };
    } catch {
      return { html: "", error: true };
    }
  }, [latex, displayMode]);

  if (rendered.error) {
    return (
      <code
        lang={lang}
        role="math"
        aria-label={spokenLabel || `Equation: ${latex}`}
        tabIndex={displayMode ? 0 : undefined}
        className={`mono-data text-sm px-2 py-1 border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] ${displayMode ? "block overflow-x-auto" : ""} ${className}`}
      >
        {latex}
      </code>
    );
  }

  if (displayMode) {
    return (
      <div
        lang={lang}
        role="region"
        aria-label={spokenLabel || "Equation"}
        tabIndex={0}
        className={`overflow-x-auto max-w-full ${className}`}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    );
  }

  return (
    <span
      lang={lang}
      className={className}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
}
