"use client";

import Link from "next/link";

import { AlertTriangle, RotateCcw } from "lucide-react";
import { useEffect } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { playEarcon } from "@/lib/audioCues";
import { loadVisionSettings } from "@/lib/visionProfiles";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorBoundary({ error, reset }: ErrorBoundaryProps) {
  useEffect(() => {
    // Log error details for diagnostics without breaking the recovery UI.
    console.error("STEMSense UI error boundary caught:", error);
    try {
      playEarcon("error");
    } catch {
      // ignore audio failures inside error boundary
    }
    const notice = "Something went wrong while displaying this page. Press Retry to reload the view.";
    try {
      const srMode = loadVisionSettings().screenReaderMode === true;
      if (srMode) {
        announceToScreenReader(notice, "assertive");
      } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(notice);
        utterance.lang = "en-US";
        window.speechSynthesis.speak(utterance);
      }
    } catch {
      // ignore speech failures inside error boundary
    }
  }, [error]);

  return (
    <main
      role="alert"
      className="min-h-screen w-full flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--ink-primary)] p-6"
    >
      <section className="w-full max-w-xl border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 sm:p-8 flex flex-col gap-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 shrink-0 flex items-center justify-center border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex flex-col gap-1">
            <p className="mono-data text-xs font-bold uppercase tracking-wider text-[var(--danger-ink)]">
              STEMSense
            </p>
            <h1 className="text-xl font-bold leading-snug text-[var(--ink-primary)]">
              Something went wrong while displaying this page
            </h1>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
          The page could not be rendered cleanly. Your textbook session is safe — press Retry to reload the view.
        </p>

        {error?.message && (
          <pre className="mono-data text-xs leading-relaxed whitespace-pre-wrap break-words border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-plate)] text-[var(--ink-secondary)] p-3 max-h-36 overflow-y-auto">
            {error.message}
          </pre>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={reset}
            className="min-h-10 px-5 inline-flex items-center gap-2 border-2 border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] font-bold text-sm hover:opacity-95 focus-visible:outline-[3px] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-2"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            Retry
          </button>
          <Link
            href="/"
            className="min-h-10 px-4 inline-flex items-center border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-primary)] font-semibold text-sm hover:bg-[var(--bg-subtle)]"
          >
            Reload App
          </Link>
        </div>
      </section>
    </main>
  );
}
