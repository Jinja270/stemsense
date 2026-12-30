"use client";

import { useEffect, useRef, useState } from "react";
import { playEarcon } from "@/lib/audioCues";

interface ScreenMaskRulerProps {
  enabled: boolean;
  activeBlockId: string | null;
  activeWordIndex: number;
}

/**
 * Semi-opaque horizontal reading ruler / screen mask (Read&Write style).
 * Dims everything above and below the active line/block so low-vision and
 * visual-crowding readers stay locked onto what is being read without losing page context.
 */
export function ScreenMaskRuler({
  enabled,
  activeBlockId,
  activeWordIndex,
}: ScreenMaskRulerProps) {
  const [band, setBand] = useState<{ top: number; bottom: number } | null>(null);
  const prevEnabledRef = useRef<boolean>(false);
  const enabledRef = useRef<boolean>(enabled);

  useEffect(() => {
    enabledRef.current = enabled;
    if (prevEnabledRef.current !== enabled) {
      prevEnabledRef.current = enabled;
      playEarcon(enabled ? "toggleOn" : "toggleOff");
    }
  }, [enabled]);

  useEffect(() => {
    return () => {
      if (enabledRef.current) {
        playEarcon("toggleOff");
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setBand(null);
      return;
    }

    const measure = () => {
      const wordEl =
        activeWordIndex >= 0
          ? (document.querySelector('[data-active-word="true"]') as HTMLElement | null)
          : null;
      const target = wordEl;
      if (!target) {
        const vh = window.innerHeight;
        setBand({ top: Math.round(vh * 0.36), bottom: Math.round(vh * 0.52) });
        return;
      }
      const r = target.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const pad = 28;
      setBand({
        top: Math.max(56, Math.round(r.top - pad)),
        bottom: Math.min(window.innerHeight - 56, Math.round(r.bottom + pad)),
      });
    };

    const raf = requestAnimationFrame(measure);
    window.addEventListener("scroll", measure, { capture: true, passive: true });
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [enabled, activeBlockId, activeWordIndex]);

  if (!enabled || !band) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[22]"
    >
      <div
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          top: 0,
          height: `${band.top}px`,
          backgroundColor: "rgba(10, 14, 20, 0.52)",
          borderBottom: "2px solid var(--accent)",
        }}
      />
      <div
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          top: `${band.bottom}px`,
          bottom: 0,
          backgroundColor: "rgba(10, 14, 20, 0.52)",
          borderTop: "2px solid var(--accent)",
        }}
      />
    </div>
  );
}
