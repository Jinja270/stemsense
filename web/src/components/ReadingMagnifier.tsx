"use client";

import { Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MathView } from "@/components/MathView";
import { playEarcon } from "@/lib/audioCues";
import { tokenizeForHighlight } from "@/lib/readingOrder";
import type { LensStyle } from "@/lib/visionProfiles";
import type { LanguageCode } from "@/types/stemsense";

const MAG_LEVELS = [1.5, 2.0, 2.5, 3.0] as const;
type MagLevel = (typeof MAG_LEVELS)[number];

interface ReadingMagnifierProps {
  open: boolean;
  lang: LanguageCode;
  headline: string;
  text: string;
  activeWordIndex: number;
  activeSentenceIndex: number;
  equationLatex?: string | null;
  lensStyle?: LensStyle;
  onChangeLensStyle?: (style: LensStyle) => void;
  onClose: () => void;
}

const GLASS_SIZE = 216;
const GLASS_HALF = GLASS_SIZE / 2;
const HANDLE_REACH_BOTTOM = 54;
const HANDLE_REACH_RIGHT = 54;

function getRenderedImageBox(img: HTMLImageElement): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const rect = img.getBoundingClientRect();
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  const natRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = rect.width / Math.max(1, rect.height);
  if (Math.abs(natRatio - boxRatio) < 0.01) {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  if (natRatio > boxRatio) {
    const height = rect.width / natRatio;
    return {
      left: rect.left,
      top: rect.top + (rect.height - height) / 2,
      width: rect.width,
      height,
    };
  }
  const width = rect.height * natRatio;
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top,
    width,
    height: rect.height,
  };
}

function escapeCssUrl(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function getVerticalScrollParent(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function ensureWordVisibleForLens(el: HTMLElement) {
  if (typeof window === "undefined") return;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return;

  const headerBottom = Math.max(
    document.querySelector("header")?.getBoundingClientRect().bottom ?? 0,
    document.querySelector("nav")?.getBoundingClientRect().bottom ?? 0
  );
  const footerTop =
    document.querySelector("footer")?.getBoundingClientRect().top ?? window.innerHeight;

  const scrollParent = getVerticalScrollParent(el);
  const containerTop = scrollParent
    ? Math.max(headerBottom, scrollParent.getBoundingClientRect().top)
    : headerBottom;
  const containerBottom = scrollParent
    ? Math.min(footerTop, scrollParent.getBoundingClientRect().bottom)
    : footerTop;

  const topClear = GLASS_HALF + 12;
  const botClear = GLASS_HALF + HANDLE_REACH_BOTTOM + 12;
  const minCenterY = containerTop + topClear;
  const maxCenterY = containerBottom - botClear;
  const wordCenterY = r.top + r.height / 2;

  let desiredCenterY: number;
  if (minCenterY > maxCenterY) {
    desiredCenterY = (containerTop + containerBottom) / 2;
    if (Math.abs(wordCenterY - desiredCenterY) < 8) return;
  } else {
    if (wordCenterY >= minCenterY && wordCenterY <= maxCenterY) {
      return;
    }
    const band = maxCenterY - minCenterY;
    desiredCenterY =
      wordCenterY > maxCenterY
        ? minCenterY + band * 0.35
        : minCenterY + band * 0.25;
  }

  const delta = wordCenterY - desiredCenterY;
  if (Math.abs(delta) < 2) return;

  const prefersReduced =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const behavior: ScrollBehavior = prefersReduced ? "auto" : "smooth";

  if (scrollParent) {
    const maxScrollTop = Math.max(0, scrollParent.scrollHeight - scrollParent.clientHeight);
    const targetScrollTop = Math.max(0, Math.min(maxScrollTop, scrollParent.scrollTop + delta));
    if (Math.abs(targetScrollTop - scrollParent.scrollTop) < 2) return;
    scrollParent.scrollTo({ top: targetScrollTop, behavior });
  } else {
    const targetScrollY = Math.max(0, window.scrollY + delta);
    if (Math.abs(targetScrollY - window.scrollY) < 2) return;
    window.scrollTo({ top: targetScrollY, behavior });
  }
}

function getSafeBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
  if (typeof window === "undefined") {
    return { minX: 140, maxX: 900, minY: 160, maxY: 600 };
  }
  const headerBottom = Math.max(
    document.querySelector("header")?.getBoundingClientRect().bottom ?? 0,
    document.querySelector("nav")?.getBoundingClientRect().bottom ?? 0
  );
  const footerTop =
    document.querySelector("footer")?.getBoundingClientRect().top ?? window.innerHeight;

  const minX = GLASS_HALF + 10;
  const maxX = Math.max(minX, window.innerWidth - GLASS_HALF - HANDLE_REACH_RIGHT - 10);
  const minY = Math.max(GLASS_HALF + 10, headerBottom + GLASS_HALF + 10);
  const maxY = Math.max(minY, footerTop - GLASS_HALF - HANDLE_REACH_BOTTOM - 8);
  return { minX, maxX, minY, maxY };
}

/**
 * Floating realistic optical HD magnifying glass.
 * - Glides sideways directly over the live narrated word with single-line HD vector text.
 * - Switches cleanly to a true 300-DPI pixel loupe when hovering over diagram images.
 * - Parks quietly to the side (never glitching or overlapping the bottom dock) when speaking
 *   off-page announcements or when idle.
 */
export function ReadingMagnifier({
  open,
  lang,
  headline,
  text,
  activeWordIndex,
  activeSentenceIndex,
  equationLatex,
  lensStyle = "glass",
  onChangeLensStyle,
  onClose,
}: ReadingMagnifierProps) {
  const [zoomIdx, setZoomIdx] = useState(1); // default 2.0x HD
  const [mode, setMode] = useState<"text" | "image" | "parked">("parked");
  const [magStatus, setMagStatus] = useState("");
  const prevZoomIdxRef = useRef(zoomIdx);
  const prevLensStyleRef = useRef(lensStyle);
  const panAnnounceAtRef = useRef(0);
  const [positioned, setPositioned] = useState(false);

  const glassRef = useRef<HTMLDivElement | null>(null);
  const imageLayerRef = useRef<HTMLDivElement | null>(null);
  const filterCacheRef = useRef<WeakMap<HTMLImageElement, string>>(new WeakMap());
  const rafRef = useRef<number | null>(null);
  const pointerHoveringImgRef = useRef(false);
  const lastImgMoveTsRef = useRef(0);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);

  const zoom: MagLevel = MAG_LEVELS[zoomIdx];

  useEffect(() => {
    if (!open) return;
    if (prevZoomIdxRef.current !== zoomIdx) {
      prevZoomIdxRef.current = zoomIdx;
      playEarcon("tick");
      setMagStatus(
        lang === "hi"
          ? `मैग्निफायर ज़ूम ${zoom.toFixed(1)} गुना`
          : `Magnifier zoom ${zoom.toFixed(1)}x`
      );
    }
  }, [open, zoomIdx, zoom, lang]);

  useEffect(() => {
    if (!open) return;
    if (prevLensStyleRef.current !== lensStyle) {
      prevLensStyleRef.current = lensStyle;
      if (lensStyle !== "off") {
        playEarcon("tick");
        setMagStatus(
          lensStyle === "band"
            ? lang === "hi"
              ? "स्थिर पठन पट्टी चालू"
              : "Steady reading band mode"
            : lang === "hi"
              ? "मैग्निफाइंग ग्लास चालू"
              : "Magnifying glass mode"
        );
      }
    }
  }, [open, lensStyle, lang]);

  const moveGlassTo = (centerX: number, centerY: number, clampFullFrame = false) => {
    const el = glassRef.current;
    if (!el || typeof window === "undefined") return;
    // Keep glass rim + handle fully inside viewport horizontally when tracking text or parked.
    // Header, nav, and bottom ReaderDock sit at z-40 above this z-[25] glass so the dock is NEVER covered.
    const minX = clampFullFrame ? GLASS_HALF + 8 : GLASS_HALF - 16;
    const maxX = clampFullFrame
      ? Math.max(minX, window.innerWidth - GLASS_HALF - HANDLE_REACH_RIGHT - 8)
      : window.innerWidth - GLASS_HALF + 16;
    const clampedX = Math.max(minX, Math.min(maxX, centerX));
    lastPosRef.current = { x: clampedX, y: centerY };
    const tx = Math.round(clampedX - GLASS_HALF);
    const ty = Math.round(centerY - GLASS_HALF);
    el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    if (!positioned) setPositioned(true);
  };

  const parkToSide = () => {
    const main = document.getElementById("reader-main");
    const bounds = getSafeBounds();
    const parkedY = Math.min(bounds.maxY, bounds.minY + 12);
    if (main) {
      const mr = main.getBoundingClientRect();
      moveGlassTo(
        Math.min(bounds.maxX, Math.max(bounds.minX, mr.left + mr.width * 0.56 - GLASS_HALF)),
        parkedY,
        true
      );
    } else {
      moveGlassTo(bounds.maxX - 8, parkedY, true);
    }
  };

  // Signal to WordHighlightText / TextbookPageView that the floating glass owns auto-scrolling
  useEffect(() => {
    if (!open || lensStyle !== "glass") {
      delete document.documentElement.dataset.magnifierOpen;
      return;
    }
    document.documentElement.dataset.magnifierOpen = "true";
    return () => {
      delete document.documentElement.dataset.magnifierOpen;
    };
  }, [open, lensStyle]);

  // Track active spoken word directly (dead-center); auto-scroll so the full glass + handle stay visible
  useEffect(() => {
    if (!open) return;

    const positionOverActiveText = (shouldScroll: boolean) => {
      if (pointerHoveringImgRef.current && Date.now() - lastImgMoveTsRef.current < 2500) {
        return;
      }

      const activeWordEl =
        activeWordIndex >= 0
          ? (document.querySelector('[data-active-word="true"]') as HTMLElement | null)
          : null;

      if (!activeWordEl) {
        setMode((prev) => (prev === "image" ? prev : "parked"));
        parkToSide();
        return;
      }

      const r = activeWordEl.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        setMode("parked");
        parkToSide();
        return;
      }

      if (shouldScroll) {
        ensureWordVisibleForLens(activeWordEl);
      }

      setMode("text");
      const updatedRect = activeWordEl.getBoundingClientRect();
      moveGlassTo(
        updatedRect.left + updatedRect.width / 2,
        updatedRect.top + updatedRect.height / 2,
        true
      );
    };

    const onScrollOrResize = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => positionOverActiveText(false));
    };

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => positionOverActiveText(true));
    // Re-sample once after auto-scroll settles so the glass locks accurately to the active word
    const settleTimer = window.setTimeout(onScrollOrResize, 220);
    window.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    return () => {
      window.clearTimeout(settleTimer);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeWordIndex, activeSentenceIndex, text, zoom]);

  // Optical HD pixel loupe when hovering any 300-DPI diagram crop or Original Page scan
  useEffect(() => {
    if (!open) {
      pointerHoveringImgRef.current = false;
      return;
    }

    let pending: MouseEvent | null = null;
    let imgRaf: number | null = null;

    const flush = () => {
      imgRaf = null;
      const e = pending;
      pending = null;
      if (!e) return;

      const el = e.target as HTMLElement | null;
      const img = el?.closest("img") as HTMLImageElement | null;
      const layer = imageLayerRef.current;

      if (
        !img ||
        !img.complete ||
        img.naturalWidth === 0 ||
        img.getBoundingClientRect().width < 48 ||
        !layer
      ) {
        if (pointerHoveringImgRef.current) {
          pointerHoveringImgRef.current = false;
          setMode(activeWordIndex >= 0 ? "text" : "parked");
          if (activeWordIndex < 0) parkToSide();
        }
        return;
      }

      const box = getRenderedImageBox(img);
      const relX = e.clientX - box.left;
      const relY = e.clientY - box.top;
      if (relX < 0 || relY < 0 || relX > box.width || relY > box.height) {
        if (pointerHoveringImgRef.current) {
          pointerHoveringImgRef.current = false;
          setMode(activeWordIndex >= 0 ? "text" : "parked");
          if (activeWordIndex < 0) parkToSide();
        }
        return;
      }

      const filter = window.getComputedStyle(img).filter || "none";

      const pctX = relX / Math.max(1, box.width);
      const pctY = relY / Math.max(1, box.height);
      const bgW = box.width * zoom;
      const bgH = box.height * zoom;
      const posX = -(pctX * bgW - GLASS_HALF);
      const posY = -(pctY * bgH - GLASS_HALF);

      pointerHoveringImgRef.current = true;
      lastImgMoveTsRef.current = Date.now();
      layer.style.backgroundImage = `url("${escapeCssUrl(img.currentSrc || img.src)}")`;
      layer.style.backgroundSize = `${bgW}px ${bgH}px`;
      layer.style.backgroundPosition = `${posX}px ${posY}px`;
      layer.style.filter = filter;

      setMode("image");
      moveGlassTo(e.clientX, e.clientY);
    };

    const onMove = (e: MouseEvent) => {
      pending = e;
      if (imgRaf === null) imgRaf = requestAnimationFrame(flush);
    };

    const onLeave = () => {
      pointerHoveringImgRef.current = false;
      setMode(activeWordIndex >= 0 ? "text" : "parked");
      if (activeWordIndex < 0) parkToSide();
    };

    const onKeyMove = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const step = e.shiftKey ? 72 : 36;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -step;
      else if (e.key === "ArrowRight") dx = step;
      else if (e.key === "ArrowUp") dy = -step;
      else if (e.key === "ArrowDown") dy = step;
      else return;
      e.preventDefault();
      const glass = glassRef.current;
      const curX = glass
        ? glass.getBoundingClientRect().left + GLASS_HALF
        : window.innerWidth / 2;
      const curY = glass
        ? glass.getBoundingClientRect().top + GLASS_HALF
        : window.innerHeight / 2;
      moveGlassTo(
        Math.max(GLASS_HALF, Math.min(window.innerWidth - GLASS_HALF, curX + dx)),
        Math.max(GLASS_HALF, Math.min(window.innerHeight - GLASS_HALF, curY + dy))
      );
      const now = performance.now();
      if (now - panAnnounceAtRef.current >= 350) {
        panAnnounceAtRef.current = now;
        playEarcon("tick");
        const dir =
          dx < 0 ? (lang === "hi" ? "बाएँ" : "left")
          : dx > 0 ? (lang === "hi" ? "दाएँ" : "right")
          : dy < 0 ? (lang === "hi" ? "ऊपर" : "up")
          : lang === "hi" ? "नीचे" : "down";
        setMagStatus(lang === "hi" ? `लेंस ${dir} सरकाया` : `Lens panned ${dir}`);
      }
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    window.addEventListener("keydown", onKeyMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("keydown", onKeyMove);
      if (imgRaf !== null) cancelAnimationFrame(imgRaf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, zoom, activeWordIndex]);

  // Single-line horizontal slice around the active word (dead-center in the optical glass)
  const lensSlice = useMemo(() => {
    if (!open || activeWordIndex < 0) {
      return { prev: [] as string[], active: "", next: [] as string[] };
    }
    const clean = (text || "").trim();
    if (!clean) return { prev: [] as string[], active: "", next: [] as string[] };
    const all = tokenizeForHighlight(clean);
    const wordsOnly = all.filter((t) => t.wordIndex >= 0);
    if (wordsOnly.length === 0) return { prev: [] as string[], active: "", next: [] as string[] };

    const activePos = wordsOnly.findIndex((t) => t.wordIndex === activeWordIndex);
    if (activePos < 0) return { prev: [] as string[], active: "", next: [] as string[] };
    return {
      prev: wordsOnly.slice(Math.max(0, activePos - 3), activePos).map((t) => t.text),
      active: wordsOnly[activePos].text,
      next: wordsOnly.slice(activePos + 1, Math.min(wordsOnly.length, activePos + 4)).map((t) => t.text),
    };
  }, [open, text, activeWordIndex]);

  if (!open || lensStyle === "off") return null;

  const fontSizeRem = Math.min(2.45, 0.9 * zoom);
  const bandFontSizeRem = Math.min(2.6, 1.05 * zoom);

  if (lensStyle === "band") {
    return (
      <section
        aria-label={lang === "hi" ? "स्थिर बड़ा प्रिंट पठन पट्टी" : "Stationary large-print reading band"}
        className="shrink-0 w-full border-t-[3px] border-[var(--accent)] bg-[var(--bg-surface)] px-4 sm:px-6 py-2.5 z-40"
      >
        <output aria-live="polite" aria-atomic="true" className="sr-only">
          {magStatus}
        </output>
        <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 overflow-hidden">
            {lensSlice.active ? (
              <p
                className="truncate font-bold text-[var(--ink-primary)]"
                style={{ fontSize: `${bandFontSizeRem}rem`, lineHeight: 1.25 }}
              >
                <span className="text-[var(--ink-secondary)] font-normal mr-2">
                  {lensSlice.prev.join(" ")}
                </span>
                <span className="bg-[var(--accent)] text-[var(--accent-ink)] px-2 underline decoration-[4px] underline-offset-4">
                  {lensSlice.active}
                </span>
                <span className="text-[var(--ink-secondary)] font-normal ml-2">
                  {lensSlice.next.join(" ")}
                </span>
              </p>
            ) : equationLatex ? (
              <div className="text-[var(--ink-primary)]" style={{ fontSize: `${Math.min(1.8, 0.85 * zoom)}rem` }}>
                <MathView latex={equationLatex} displayMode={false} />
              </div>
            ) : (
              <p className="text-base font-bold text-[var(--ink-secondary)] truncate">
                {headline || (lang === "hi" ? "स्थिर पठन पट्टी तैयार" : "Steady reading band ready")}
              </p>
            )}
          </div>
          <div className="shrink-0 flex items-center gap-1">
            {onChangeLensStyle && (
              <button
                type="button"
                onClick={() => onChangeLensStyle("glass")}
                className="h-7 px-2 border border-[var(--border-strong)] bg-[var(--bg-chrome)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
              >
                {lang === "hi" ? "ग्लास" : "Glass"}
              </button>
            )}
            <span className="mono-data text-xs font-bold text-[var(--accent)] px-1">
              {zoom.toFixed(1)}×
            </span>
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
              disabled={zoomIdx === 0}
              aria-label={lang === "hi" ? "ज़ूम कम करें" : "Decrease lens zoom"}
              className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.min(MAG_LEVELS.length - 1, i + 1))}
              disabled={zoomIdx === MAG_LEVELS.length - 1}
              aria-label={lang === "hi" ? "ज़ूम बढ़ाएँ" : "Increase lens zoom"}
              className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === "hi" ? "पठन पट्टी बंद करें" : "Close reading band"}
              className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      {/* Compact floating zoom pill anchored top-right (zero layout height consumed) */}
      <section
        aria-label={lang === "hi" ? "मैग्निफायर नियंत्रण" : "Magnifying glass controls"}
        className="fixed top-[68px] right-4 z-[95] flex items-center gap-1 border-2 border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 py-1 text-[var(--ink-primary)]"
      >
        <output aria-live="polite" aria-atomic="true" className="sr-only">
          {magStatus}
        </output>
        {onChangeLensStyle && (
          <button
            type="button"
            onClick={() => onChangeLensStyle("band")}
            className="h-7 px-2 border border-[var(--border-strong)] bg-[var(--bg-chrome)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
          >
            {lang === "hi" ? "स्थिर पट्टी" : "Steady Band"}
          </button>
        )}
        <span className="mono-data text-xs font-bold text-[var(--accent)] px-1">
          {zoom.toFixed(1)}×
        </span>
        <button
          type="button"
          onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
          disabled={zoomIdx === 0}
          aria-label={lang === "hi" ? "ज़ूम कम करें" : "Decrease lens zoom"}
          className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setZoomIdx((i) => Math.min(MAG_LEVELS.length - 1, i + 1))}
          disabled={zoomIdx === MAG_LEVELS.length - 1}
          aria-label={lang === "hi" ? "ज़ूम बढ़ाएँ" : "Increase lens zoom"}
          className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={lang === "hi" ? "मैग्निफायर बंद करें" : "Close magnifying glass"}
          className="w-7 h-7 inline-flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </section>

      {/* Realistic Floating Optical Magnifying Glass (sits strictly between header and footer dock) */}
      <div
        ref={glassRef}
        aria-hidden="true"
        style={{
          position: "fixed",
          left: 0,
          top: 0,
          width: `${GLASS_SIZE}px`,
          height: `${GLASS_SIZE}px`,
          transform: "translate3d(260px, 160px, 0)",
          pointerEvents: "none",
          willChange: "transform",
          opacity: positioned ? (mode === "parked" ? 0.88 : 1) : 0,
          transition:
            mode === "image"
              ? "opacity 160ms ease-out"
              : "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out",
        }}
        className="z-[25] motion-reduce:!transition-none"
      >
        {/* Realistic Tapered Handle with Metallic Ferrule & Grip Highlight */}
        <svg
          width="96"
          height="96"
          viewBox="0 0 96 96"
          className="absolute pointer-events-none"
          style={{ right: "-54px", bottom: "-54px", zIndex: 0 }}
        >
          {/* Outer dark rim under collar */}
          <line x1="6" y1="6" x2="26" y2="26" stroke="#1f2933" strokeWidth="17" strokeLinecap="butt" />
          {/* Brushed brass/steel ferrule collar */}
          <line x1="8" y1="8" x2="24" y2="24" stroke="var(--accent)" strokeWidth="13" strokeLinecap="butt" />
          <line x1="10" y1="6" x2="22" y2="18" stroke="rgba(255,255,255,0.42)" strokeWidth="2.5" strokeLinecap="round" />
          {/* Walnut/graphite handle body */}
          <line x1="22" y1="22" x2="74" y2="74" stroke="#252c35" strokeWidth="21" strokeLinecap="round" />
          <line x1="23" y1="23" x2="73" y2="73" stroke="#36414f" strokeWidth="15" strokeLinecap="round" />
          {/* Specular grip ridge */}
          <line x1="28" y1="24" x2="68" y2="64" stroke="rgba(255,255,255,0.28)" strokeWidth="3.5" strokeLinecap="round" />
          {/* Subtle brass end-cap accent */}
          <circle cx="74" cy="74" r="4" fill="var(--accent)" opacity="0.7" />
        </svg>

        {/* Outer Brushed Metal Rim + Inner Optical Glass */}
        <div
          style={{
            width: `${GLASS_SIZE}px`,
            height: `${GLASS_SIZE}px`,
            borderRadius: "9999px",
            boxSizing: "border-box",
            background:
              "linear-gradient(145deg, #d7dde3 0%, #7d8792 28%, #262e38 62%, #9aa4af 100%)",
            padding: "8px",
            boxShadow:
              "0 10px 26px rgba(10, 15, 22, 0.28), 0 2px 6px rgba(10, 15, 22, 0.22)",
          }}
          className="relative z-10"
        >
          {/* Inner Glass Cavity */}
          <div
            style={{
              width: "100%",
              height: "100%",
              borderRadius: "9999px",
              boxShadow:
                "inset 0 0 18px rgba(15, 25, 35, 0.22), inset 0 2px 6px rgba(255,255,255,0.45)",
            }}
            className="relative overflow-hidden border-[2px] border-[var(--accent)] bg-[var(--bg-surface)] flex items-center justify-center"
          >
            {/* Subtle top-left optical glass glare / reflection crescent */}
            <svg
              viewBox="0 0 200 200"
              className="absolute inset-0 w-full h-full pointer-events-none z-30"
              aria-hidden="true"
            >
              <path
                d="M 38 78 A 72 72 0 0 1 118 28"
                fill="none"
                stroke="rgba(255,255,255,0.52)"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <path
                d="M 52 54 A 72 72 0 0 1 78 36"
                fill="none"
                stroke="rgba(255,255,255,0.35)"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>

            {/* Optical pixel tint ring for genuine lens depth */}
            <div
              style={{
                borderRadius: "9999px",
                background:
                  "radial-gradient(circle at 38% 34%, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.0) 58%, rgba(15, 92, 77, 0.08) 100%)",
              }}
              className="absolute inset-0 pointer-events-none z-20"
            />

            {/* Optical pixel zoom layer (300-DPI diagram crops & scans) */}
            <div
              ref={imageLayerRef}
              style={{
                display: mode === "image" ? "block" : "none",
                backgroundRepeat: "no-repeat",
                borderRadius: "9999px",
              }}
              className="absolute inset-0 z-10 bg-[var(--bg-surface)]"
            />

            {/* Vector HD single-line horizontal text zoom layer */}
            {mode !== "image" && (
              <div className="relative z-10 w-full flex items-center justify-center overflow-hidden font-bold text-[var(--ink-primary)] select-none">
                {mode === "text" && lensSlice.active ? (
                  <div
                    className="grid w-full items-center whitespace-nowrap"
                    style={{
                      gridTemplateColumns: "1fr auto 1fr",
                      fontSize: `${fontSizeRem}rem`,
                      lineHeight: 1.15,
                    }}
                  >
                    <span className="flex justify-end overflow-hidden pr-2 text-[var(--ink-secondary)]">
                      {lensSlice.prev.join(" ")}
                    </span>
                    <span className="shrink-0 bg-[var(--accent)] text-[var(--accent-ink)] px-1.5 underline decoration-[3px] underline-offset-4">
                      {lensSlice.active}
                    </span>
                    <span className="flex justify-start overflow-hidden pl-2 text-[var(--ink-secondary)]">
                      {lensSlice.next.join(" ")}
                    </span>
                  </div>
                ) : mode === "text" && equationLatex ? (
                  <div style={{ transform: `scale(${Math.min(1.5, zoom * 0.68)})` }}>
                    <MathView latex={equationLatex} displayMode={false} />
                  </div>
                ) : (
                  <div className="px-5 text-center">
                    <p className="mono-data text-xs font-bold text-[var(--accent)]">
                      {lang === "hi" ? "तैयार" : "Lens Parked"}
                    </p>
                    <p className="text-xs text-[var(--ink-secondary)] mt-1 leading-snug">
                      {headline
                        ? headline
                        : lang === "hi"
                          ? "पठन या आरेख पर होवर करें"
                          : "Tracks narration or diagram hover"}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
