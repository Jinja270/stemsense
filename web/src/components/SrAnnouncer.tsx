"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type AnnouncePriority = "polite" | "assertive";

interface SrAnnouncerContextValue {
  announce: (message: string, priority?: AnnouncePriority) => void;
  clear: () => void;
}

const DEFAULT_CONTEXT: SrAnnouncerContextValue = {
  announce: () => {},
  clear: () => {},
};

const SrAnnouncerContext = createContext<SrAnnouncerContextValue>(DEFAULT_CONTEXT);

type DispatcherFn = (message: string, priority?: AnnouncePriority) => void;
let globalDispatcher: DispatcherFn | null = null;

/**
 * Module-level dispatcher so components, callbacks, and portals can route
 * NVDA/JAWS-reliable announcements through the single persistent live-region pair.
 */
export function announceToScreenReader(
  message: string,
  priority: AnnouncePriority = "polite"
): void {
  const cleaned = message.trim();
  if (!cleaned) return;
  if (globalDispatcher) {
    globalDispatcher(cleaned, priority);
  }
}

export function useSrAnnouncer(): SrAnnouncerContextValue {
  return useContext(SrAnnouncerContext);
}

/**
 * Ref-counted Virtual Cursor / Browse Mode containment controller.
 * Sets both `inert` and `aria-hidden="true"` on background app shell landmarks
 * (`header`, `nav`, `main`, `aside`, `footer`) that do NOT contain an open dialog,
 * and reliably restores them when the last modal closes or unmounts.
 */
let inertLockCount = 0;
const savedElementState = new Map<
  HTMLElement,
  { hadInert: boolean; prevAriaHidden: string | null }
>();

function applyShellInert(): void {
  if (typeof document === "undefined") return;
  const openDialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], dialog[open]')
  );
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>("header, nav, main, aside, footer")
  );
  for (const el of candidates) {
    // Skip any landmark that is inside a dialog or contains an open dialog
    const isInsideDialog = openDialogs.some((dlg) => dlg.contains(el));
    const containsDialog = openDialogs.some((dlg) => el.contains(dlg));
    if (isInsideDialog || containsDialog) continue;

    if (!savedElementState.has(el)) {
      savedElementState.set(el, {
        hadInert: el.hasAttribute("inert"),
        prevAriaHidden: el.getAttribute("aria-hidden"),
      });
    }
    el.setAttribute("inert", "");
    el.setAttribute("aria-hidden", "true");
  }
}

function restoreShellInert(): void {
  if (typeof document === "undefined") return;
  savedElementState.forEach((state, el) => {
    if (!state.hadInert) {
      el.removeAttribute("inert");
    }
    if (state.prevAriaHidden === null) {
      el.removeAttribute("aria-hidden");
    } else {
      el.setAttribute("aria-hidden", state.prevAriaHidden);
    }
  });
  savedElementState.clear();
}

export function useBackgroundInert(isOpen: boolean): void {
  useEffect(() => {
    if (!isOpen) return;
    inertLockCount += 1;
    // Defer by a tick so newly-mounted dialogs/portals are present in the DOM
    // before we decide which landmarks contain or sit inside them.
    applyShellInert();
    const raf = window.requestAnimationFrame(() => {
      if (inertLockCount > 0) applyShellInert();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      inertLockCount = Math.max(0, inertLockCount - 1);
      if (inertLockCount === 0) {
        restoreShellInert();
      } else {
        // Re-evaluate remaining open dialogs
        restoreShellInert();
        applyShellInert();
      }
    };
  }, [isOpen]);
}

export function SrAnnouncerProvider({ children }: { children: ReactNode }) {
  const [politeText, setPoliteText] = useState("");
  const [assertiveText, setAssertiveText] = useState("");
  const politeTimerRef = useRef<number | null>(null);
  const assertiveTimerRef = useRef<number | null>(null);
  const lastSpokenRef = useRef<{ text: string; priority: AnnouncePriority; at: number }>({
    text: "",
    priority: "polite",
    at: 0,
  });
  const recentAnnouncementsRef = useRef<
    Map<string, { priority: AnnouncePriority; at: number }>
  >(new Map());
  const pendingPoliteTextRef = useRef<string>("");
  const lastPoliteTextRef = useRef<string>("");

  const clear = useCallback(() => {
    if (politeTimerRef.current !== null) {
      window.clearTimeout(politeTimerRef.current);
      politeTimerRef.current = null;
    }
    if (assertiveTimerRef.current !== null) {
      window.clearTimeout(assertiveTimerRef.current);
      assertiveTimerRef.current = null;
    }
    pendingPoliteTextRef.current = "";
    lastPoliteTextRef.current = "";
    setPoliteText("");
    setAssertiveText("");
  }, []);

  const announce = useCallback(
    (message: string, priority: AnnouncePriority = "polite") => {
      const cleaned = message.trim();
      if (!cleaned) return;
      const now = Date.now();
      const DEDUPE_WINDOW_MS = 400;

      // Prune stale entries so the dedupe map stays tiny
      const recentMap = recentAnnouncementsRef.current;
      recentMap.forEach((entry, key) => {
        if (now - entry.at >= 1000) {
          recentMap.delete(key);
        }
      });

      const prev = recentMap.get(cleaned);
      if (prev && now - prev.at < DEDUPE_WINDOW_MS) {
        if (priority === "polite") {
          // Suppress identical polite duplicates after either polite or assertive within 400ms
          return;
        }
        if (prev.priority === "assertive") {
          // Suppress identical assertive duplicates within 400ms
          return;
        }
        // Assertive superseding an identical polite call within 400ms:
        // suppress the polite duplicate and keep assertive.
        if (pendingPoliteTextRef.current === cleaned && politeTimerRef.current !== null) {
          window.clearTimeout(politeTimerRef.current);
          politeTimerRef.current = null;
          pendingPoliteTextRef.current = "";
        }
        if (lastPoliteTextRef.current === cleaned) {
          lastPoliteTextRef.current = "";
          setPoliteText("");
        }
      }

      if (
        lastSpokenRef.current.text === cleaned &&
        now - lastSpokenRef.current.at < DEDUPE_WINDOW_MS &&
        (priority === "polite" || lastSpokenRef.current.priority === "assertive")
      ) {
        return;
      }

      lastSpokenRef.current = { text: cleaned, priority, at: now };
      recentMap.set(cleaned, { priority, at: now });

      if (priority === "assertive") {
        if (assertiveTimerRef.current !== null) {
          window.clearTimeout(assertiveTimerRef.current);
          assertiveTimerRef.current = null;
        }
        // Clear-then-set tick forces NVDA/JAWS to speak repeated identical messages
        setAssertiveText("");
        assertiveTimerRef.current = window.setTimeout(() => {
          assertiveTimerRef.current = null;
          setAssertiveText(cleaned);
        }, 40);
      } else {
        if (politeTimerRef.current !== null) {
          window.clearTimeout(politeTimerRef.current);
          politeTimerRef.current = null;
        }
        pendingPoliteTextRef.current = cleaned;
        setPoliteText("");
        politeTimerRef.current = window.setTimeout(() => {
          politeTimerRef.current = null;
          pendingPoliteTextRef.current = "";
          lastPoliteTextRef.current = cleaned;
          setPoliteText(cleaned);
        }, 40);
      }
    },
    []
  );

  useEffect(() => {
    globalDispatcher = announce;
    return () => {
      if (globalDispatcher === announce) {
        globalDispatcher = null;
      }
      if (politeTimerRef.current !== null) window.clearTimeout(politeTimerRef.current);
      if (assertiveTimerRef.current !== null) window.clearTimeout(assertiveTimerRef.current);
    };
  }, [announce]);

  return (
    <SrAnnouncerContext.Provider value={{ announce, clear }}>
      {children}
      {/* Two persistent live regions mounted once at initial page load for NVDA & JAWS */}
      <output
        id="sr-announcer-polite"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {politeText}
      </output>
      <div
        id="sr-announcer-assertive"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      >
        {assertiveText}
      </div>
    </SrAnnouncerContext.Provider>
  );
}
