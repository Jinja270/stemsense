"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Globe,
  Highlighter,
  LogOut,
  Printer,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useBackgroundInert } from "@/components/SrAnnouncer";
import {
  type AnnotationRecord,
  type AuthUser,
  type BrailleDisplayStatus,
  type BrailleDisplayWindow,
  type MathConvertResponse,
  type MathTreeNode,
  type SearchResultItem,
  type TactileBrailleLegendEntry,
  type TactilePaperSize,
  authLogin,
  authLogout,
  authMe,
  authRegister,
  convertMathAccessible,
  createUserAnnotation,
  deleteUserAnnotation,
  downloadBrfFile,
  downloadStudyGuide,
  fetchBrailleDisplayStatus,
  generateBanaTactileSvg,
  importMultiFormatFile,
  importWebUrl,
  indexAllNcertChapters,
  listUserAnnotations,
  runMultiChapterSearch,
  sendBrailleDisplay,
  syncPreferencesDown,
  syncPreferencesUp,
  triggerDbBackup,
} from "@/lib/parityClient";

export type ParityTab = "math" | "braille" | "import" | "search" | "account" | "tactile";

interface ParitySuiteModalProps {
  open: boolean;
  initialTab?: ParityTab;
  screenReaderMode?: boolean;
  docId: string;
  docTitle: string;
  pageNumber: number;
  activeBlockId: string;
  activeText: string;
  activeLatex?: string;
  activeDiagramTitle?: string;
  activeDiagramLabels?: string[];
  activeDiagramCropUrl?: string;
  pageParagraphs: string[];
  currentPreferences: Record<string, unknown>;
  onClose: () => void;
  onSpeakText: (text: string) => void;
  onJumpToPage?: (pageNum: number) => void;
  onOpenLibraryPdf?: (docId: string, pageNum: number) => void;
  onLoadImportedDoc?: (doc: Record<string, unknown>) => void;
  onPreferencesPulled?: (prefs: Record<string, unknown>) => void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    return el.getClientRects().length > 0;
  });
}

function trapTabKey(e: React.KeyboardEvent, container: HTMLElement | null): void {
  if (e.key !== "Tab" || !container) return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    e.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else {
    if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }
}

export function ParitySuiteModal({
  open,
  initialTab = "math",
  screenReaderMode = false,
  docId,
  docTitle,
  pageNumber,
  activeBlockId,
  activeText,
  activeLatex,
  activeDiagramTitle,
  activeDiagramLabels,
  activeDiagramCropUrl,
  pageParagraphs,
  currentPreferences,
  onClose,
  onSpeakText,
  onJumpToPage,
  onOpenLibraryPdf,
  onLoadImportedDoc,
  onPreferencesPulled,
}: ParitySuiteModalProps) {
  const [tab, setTab] = useState<ParityTab>(initialTab);
  const [statusMsg, setStatusMsg] = useState("");
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const treeContainerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const baseId = useId();

  useBackgroundInert(open);

  const speakIfVoice = useCallback(
    (msg: string) => {
      if (!screenReaderMode) onSpeakText(msg);
    },
    [onSpeakText, screenReaderMode]
  );

  const speakIfVoiceRef = useRef(speakIfVoice);
  speakIfVoiceRef.current = speakIfVoice;

  // Math tree + Nemeth/UEB state
  const [latexInput, setLatexInput] = useState(activeLatex || "\\frac{\\sin i}{\\sin r} = \\frac{v_1}{v_2}");
  const [mathLang, setMathLang] = useState<"en" | "hi">("en");
  const [mathVerbosity, setMathVerbosity] = useState<"verbose" | "terse" | "overview">("verbose");
  const [mathRes, setMathRes] = useState<MathConvertResponse | null>(null);
  const [navPath, setNavPath] = useState<number[]>([]);

  // Braille display state
  const [brlStatus, setBrlStatus] = useState<BrailleDisplayStatus | null>(null);
  const [brlWin, setBrlWin] = useState<BrailleDisplayWindow | null>(null);
  const [brlOffset, setBrlOffset] = useState(0);
  const [serialConnected, setSerialConnected] = useState(false);

  // Import state
  const [importUrl, setImportUrl] = useState("");
  const [importPreview, setImportPreview] = useState<string>("");
  const [importedDoc, setImportedDoc] = useState<Record<string, unknown> | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);

  // Account & annotations state
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [noteInput, setNoteInput] = useState("");

  // BANA tactile SVG state
  const [tactilePageSize, setTactilePageSize] = useState<TactilePaperSize>("letter");
  const [tactileDotGrid, setTactileDotGrid] = useState(false);
  const [tactileSwellBw, setTactileSwellBw] = useState(true);
  const [tactileShowBrailleLegend, setTactileShowBrailleLegend] = useState(true);
  const [tactileSvg, setTactileSvg] = useState<string>("");
  const [tactileMeta, setTactileMeta] = useState<string>("");
  const [tactileTitleBraille, setTactileTitleBraille] = useState<string>("");
  const [tactileBrailleLegend, setTactileBrailleLegend] = useState<TactileBrailleLegendEntry[]>([]);
  const [tactilePhysSize, setTactilePhysSize] = useState<{ width: string; height: string } | null>(null);
  const [tactileLoading, setTactileLoading] = useState(false);

  useEffect(() => {
    if (open) {
      previouslyFocusedRef.current =
        document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : null;
      setTab(initialTab);
      if (activeLatex) setLatexInput(activeLatex);
      speakIfVoiceRef.current("Parity Suite opened.");
      const timer = window.setTimeout(() => headingRef.current?.focus(), 0);
      return () => {
        window.clearTimeout(timer);
        const prev = previouslyFocusedRef.current;
        previouslyFocusedRef.current = null;
        if (prev && typeof prev.focus === "function" && prev !== document.body) {
          window.setTimeout(() => {
            if (document.body.contains(prev)) prev.focus();
          }, 0);
        }
      };
    }
  }, [open, initialTab, activeLatex]);

  useEffect(() => {
    if (!open) return;
    authMe()
      .then((u) => {
        setUser(u);
        if (u) listUserAnnotations(docId).then(setAnnotations).catch(() => {});
      })
      .catch(() => {});
  }, [open, docId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const handleConvertMath = useCallback(async () => {
    try {
      const r = await convertMathAccessible(latexInput, mathLang, mathVerbosity);
      setMathRes(r);
      setNavPath([]);
      speakIfVoice(r.speech);
      setStatusMsg(`Converted (${mathLang.toUpperCase()} · ${mathVerbosity}) to MathML, Nemeth, UEB & semantic tree.`);
      window.setTimeout(() => treeContainerRef.current?.focus(), 0);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Conversion failed.";
      setStatusMsg(msg);
      speakIfVoice(msg);
    }
  }, [latexInput, mathLang, mathVerbosity, speakIfVoice]);

  const currentTreeNode = ((): MathTreeNode | null => {
    if (!mathRes) return null;
    let cur = mathRes.tree;
    for (const idx of navPath) {
      if (cur.children[idx]) cur = cur.children[idx];
      else break;
    }
    return cur;
  })();

  const handleTreeKeyDown = (e: React.KeyboardEvent) => {
    if (!mathRes || !currentTreeNode) return;
    const announce = (msg: string) => {
      setStatusMsg(msg);
      speakIfVoice(msg);
    };
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (currentTreeNode.children.length > 0) {
        const next = [...navPath, 0];
        setNavPath(next);
        speakIfVoice(currentTreeNode.children[0].speech);
      } else {
        announce("No smaller parts");
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (navPath.length > 0) {
        const next = navPath.slice(0, -1);
        setNavPath(next);
        let parent = mathRes.tree;
        for (const idx of next) parent = parent.children[idx];
        speakIfVoice(parent.speech);
      } else {
        announce("Top of expression");
      }
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      if (navPath.length === 0) {
        announce("Top of expression");
        return;
      }
      let parent = mathRes.tree;
      for (const idx of navPath.slice(0, -1)) parent = parent.children[idx];
      const curIdx = navPath[navPath.length - 1];
      const target = e.key === "ArrowRight" ? curIdx + 1 : curIdx - 1;
      if (target >= 0 && target < parent.children.length) {
        setNavPath([...navPath.slice(0, -1), target]);
        speakIfVoice(parent.children[target].speech);
      } else {
        announce(e.key === "ArrowLeft" ? "First item" : "Last item");
      }
    } else if (e.key === "Home") {
      e.preventDefault();
      if (navPath.length === 0) {
        announce("Top of expression");
        return;
      }
      let parent = mathRes.tree;
      for (const idx of navPath.slice(0, -1)) parent = parent.children[idx];
      if (navPath[navPath.length - 1] === 0) {
        announce("First item");
      } else {
        setNavPath([...navPath.slice(0, -1), 0]);
        speakIfVoice(parent.children[0].speech);
      }
    } else if (e.key === "End") {
      e.preventDefault();
      if (navPath.length === 0) {
        announce("Top of expression");
        return;
      }
      let parent = mathRes.tree;
      for (const idx of navPath.slice(0, -1)) parent = parent.children[idx];
      const lastIdx = parent.children.length - 1;
      if (navPath[navPath.length - 1] === lastIdx) {
        announce("Last item");
      } else {
        setNavPath([...navPath.slice(0, -1), lastIdx]);
        speakIfVoice(parent.children[lastIdx].speech);
      }
    }
  };

  const refreshBraille = useCallback(
    async (offset = 0, push = false) => {
      try {
        const [st, sent] = await Promise.all([
          fetchBrailleDisplayStatus(),
          sendBrailleDisplay(activeText || docTitle, 40, offset, push),
        ]);
        setBrlStatus(st);
        setBrlWin(sent.display);
        setBrlOffset(sent.display.offset);
        setStatusMsg(sent.sent_to_hardware ? "Sent to BRLTTY hardware display." : "40-cell Braille preview updated.");
      } catch (e) {
        setStatusMsg(e instanceof Error ? e.message : "Braille display error.");
      }
    },
    [activeText, docTitle],
  );

  useEffect(() => {
    if (open && tab === "braille") refreshBraille(0, false);
  }, [open, tab, refreshBraille]);

  const activeDiagramLabelsKey = (activeDiagramLabels ?? []).join("\u001f");

  const generateTactilePreview = useCallback(
    async (announce = false) => {
      setTactileLoading(true);
      try {
        let imgDataUrl: string | undefined;
        if (activeDiagramCropUrl) {
          if (activeDiagramCropUrl.startsWith("data:image/")) {
            imgDataUrl = activeDiagramCropUrl;
          } else {
            try {
              const r = await fetch(activeDiagramCropUrl);
              if (r.ok) {
                const blob = await r.blob();
                imgDataUrl = await new Promise<string>((resolve) => {
                  const fr = new FileReader();
                  fr.onload = () => resolve(String(fr.result || ""));
                  fr.readAsDataURL(blob);
                });
              }
            } catch {
              imgDataUrl = undefined;
            }
          }
        }
        const labelsList = activeDiagramLabelsKey ? activeDiagramLabelsKey.split("\u001f") : [];
        const res = await generateBanaTactileSvg({
          title: activeDiagramTitle || `${docTitle} — Page ${pageNumber}`,
          labels: labelsList.length ? labelsList : ["Source", "Wavefront", "Ray", "Normal"],
          page_size: tactilePageSize,
          paper_size: tactilePageSize,
          include_dot_grid: tactileDotGrid,
          include_braille_legend: tactileShowBrailleLegend,
          image_data_url: imgDataUrl,
        });
        setTactileSvg(res.svg);
        setTactileTitleBraille(res.title_braille ?? "");
        setTactileBrailleLegend(res.braille_legend ?? []);
        setTactilePhysSize(
          res.physical_width && res.physical_height
            ? { width: res.physical_width, height: res.physical_height }
            : null,
        );
        const dimLabel =
          res.physical_width && res.physical_height ? ` · ${res.physical_width} × ${res.physical_height}` : "";
        setTactileMeta(
          `Labels: ${res.labels_placed}${dimLabel} · Traced strokes: ${res.traced_strokes ?? 0} · Collisions resolved: ${res.collisions_resolved}`,
        );
        const msg = "Generated BANA-compliant tactile SVG.";
        setStatusMsg(msg);
        if (announce) speakIfVoice(msg);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Tactile SVG generation failed.";
        setStatusMsg(msg);
        if (announce) speakIfVoice(msg);
      } finally {
        setTactileLoading(false);
      }
    },
    [
      activeDiagramCropUrl,
      activeDiagramLabelsKey,
      activeDiagramTitle,
      docTitle,
      pageNumber,
      speakIfVoice,
      tactileDotGrid,
      tactilePageSize,
      tactileShowBrailleLegend,
    ],
  );

  useEffect(() => {
    if (!open || tab !== "tactile") return;
    void generateTactilePreview(false);
  }, [open, tab, generateTactilePreview]);

  const handlePrintTactileSvg = useCallback(() => {
    if (!tactileSvg) return;
    const sizeRule = tactilePhysSize ? `${tactilePhysSize.width} ${tactilePhysSize.height}` : "auto";
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const frameDoc = iframe.contentWindow?.document;
    if (!frameDoc) {
      document.body.removeChild(iframe);
      setStatusMsg("Unable to open print frame.");
      speakIfVoice("Unable to open print frame.");
      return;
    }
    frameDoc.open();
    frameDoc.write(`<!doctype html><html><head><meta charset="utf-8" /><title>STEMSense Tactile SVG</title><style>
      @page { size: ${sizeRule}; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; color: #000; }
      svg { display: block; width: 100%; height: auto; max-width: 100%; }
    </style></head><body>${tactileSvg}</body></html>`);
    frameDoc.close();
    const cleanup = () => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    };
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setStatusMsg("Opened tactile SVG print preview.");
        speakIfVoice("Opened tactile SVG print preview.");
      } catch {
        setStatusMsg("Print dialog could not be opened.");
        speakIfVoice("Print dialog could not be opened.");
      } finally {
        window.setTimeout(cleanup, 1500);
      }
    }, 100);
  }, [speakIfVoice, tactilePhysSize, tactileSvg]);

  const handleWebSerialConnect = async () => {
    const nav = navigator as Navigator & { serial?: { requestPort: () => Promise<unknown> } };
    if (!nav.serial) {
      setStatusMsg("Web Serial requires Chrome/Edge desktop.");
      return;
    }
    try {
      await nav.serial.requestPort();
      setSerialConnected(true);
      setStatusMsg("Hardware serial Braille display paired.");
    } catch {
      setStatusMsg("Serial device selection cancelled.");
    }
  };

  if (!open) return null;

  const tabs: { id: ParityTab; label: string }[] = [
    { id: "math", label: "Math Tree / Nemeth" },
    { id: "braille", label: "Braille Display" },
    { id: "tactile", label: "BANA Tactile SVG" },
    { id: "import", label: "Import Formats" },
    { id: "search", label: "Chapter Search" },
    { id: "account", label: "Account & Notes" },
  ];

  const handleTabBarKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = tabs[nextIdx];
      setTab(target.id);
      tabRefs.current[target.id]?.focus();
      speakIfVoice(target.label);
    }
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) return;
    try {
      const results = await runMultiChapterSearch(searchQuery.trim());
      setSearchResults(results);
      const msg = `Found ${results.length} result${results.length === 1 ? "" : "s"}.`;
      setStatusMsg(msg);
      speakIfVoice(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Search failed.";
      setStatusMsg(msg);
      speakIfVoice(msg);
    }
  };

  return (
    <dialog
      open
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 m-0 h-full w-full max-w-none max-h-none border-0 bg-transparent flex items-center justify-center p-3"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-[var(--backdrop)]"
      />
      <div
        ref={dialogRef}
        onKeyDown={(e) => trapTabKey(e, dialogRef.current)}
        className="relative z-10 w-full max-w-4xl max-h-[90vh] flex flex-col border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--border-strong)] bg-[var(--bg-subtle)]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            <h2
              ref={headingRef}
              tabIndex={-1}
              id={titleId}
              className="font-bold text-sm tracking-tight outline-none focus-visible:outline-[2px] focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              STEMSense Parity Suite
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="STEMSense Parity Suite tabs"
          className="flex flex-wrap gap-1 px-3 py-2 border-b border-[var(--border-muted)] bg-[var(--bg-canvas)]"
        >
          {tabs.map((t, idx) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`${baseId}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`${baseId}-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => {
                setTab(t.id);
                speakIfVoice(t.label);
              }}
              onKeyDown={(e) => handleTabBarKeyDown(e, idx)}
              className={`px-2.5 py-1.5 text-xs font-bold mono-data border transition-colors ${
                tab === t.id
                  ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--border-strong)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id={`${baseId}-panel-${tab}`}
          aria-labelledby={`${baseId}-tab-${tab}`}
          className="flex-1 overflow-y-auto p-4 space-y-4 text-sm"
        >
          {tab === "math" && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <input
                  value={latexInput}
                  onChange={(e) => setLatexInput(e.target.value)}
                  aria-label="LaTeX equation"
                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] px-3 py-2 font-mono text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                />
                <select
                  value={mathLang}
                  onChange={(e) => setMathLang(e.target.value as "en" | "hi")}
                  aria-label="Math speech language"
                  className="px-2 py-2 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="en">EN</option>
                  <option value="hi">HI</option>
                </select>
                <select
                  value={mathVerbosity}
                  onChange={(e) => setMathVerbosity(e.target.value as "verbose" | "terse" | "overview")}
                  aria-label="Math speech verbosity"
                  className="px-2 py-2 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                >
                  <option value="verbose">Verbose</option>
                  <option value="terse">Terse</option>
                  <option value="overview">Overview</option>
                </select>
                <button
                  type="button"
                  onClick={handleConvertMath}
                  className="px-3 py-2 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                >
                  Convert & Explore
                </button>
              </div>
              {mathRes && (
                <>
                  <div
                    ref={treeContainerRef}
                    role="tree"
                    tabIndex={0}
                    onKeyDown={handleTreeKeyDown}
                    aria-label="Math semantic navigation tree. Use arrow keys to explore."
                    className="p-3 border-2 border-[var(--accent)] bg-[var(--bg-canvas)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    <div className="text-xs mono-data text-[var(--ink-secondary)] mb-1">
                      Semantic Explorer (Arrow Keys: Down=Enter, Up=Parent, Left/Right=Siblings, Home/End=First/Last)
                    </div>
                    <div
                      role="treeitem"
                      aria-level={navPath.length + 1}
                      aria-selected={true}
                      aria-expanded={currentTreeNode && currentTreeNode.children.length > 0 ? true : undefined}
                    >
                      <div className="font-bold text-base">{currentTreeNode?.speech}</div>
                      <div className="mt-1 text-2xl font-mono" aria-label="Nemeth Braille of active node">
                        {currentTreeNode?.nemeth}
                      </div>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                      <div className="text-xs font-bold mono-data mb-1">Nemeth Math Braille</div>
                      <div className="text-xl break-all">{mathRes.nemeth_unicode}</div>
                      <div className="text-xs font-mono mt-1 text-[var(--ink-secondary)]">BRF: {mathRes.nemeth_brf}</div>
                    </div>
                    <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
                      <div className="text-xs font-bold mono-data mb-1">UEB Math Braille</div>
                      <div className="text-xl break-all">{mathRes.ueb_unicode}</div>
                      <div className="text-xs font-mono mt-1 text-[var(--ink-secondary)]">BRF: {mathRes.ueb_brf}</div>
                    </div>
                  </div>
                  <div className="p-3 border border-[var(--border-muted)] bg-[var(--bg-canvas)]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold mono-data">MathML Output</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(mathRes.mathml);
                          setStatusMsg("Copied MathML to clipboard (paste into Word / EquatIO).");
                        }}
                        className="px-2 py-0.5 text-[11px] font-bold border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                      >
                        Copy MathML
                      </button>
                    </div>
                    <pre className="text-[11px] font-mono whitespace-pre-wrap break-all">{mathRes.mathml}</pre>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "braille" && (
            <div className="space-y-3">
              <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold">
                    BRLTTY / BrlAPI: {brlStatus?.connected ? "Connected (127.0.0.1:4101)" : "Not detected (Virtual + Web Serial mode)"}
                  </div>
                  <div className="text-[var(--ink-secondary)]">
                    liblouis: {brlStatus?.liblouis?.available ? "Available" : "Using built-in UEB/Nemeth engine"} ·{" "}
                    {serialConnected ? "Web Serial paired" : "Web Serial ready"}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleWebSerialConnect}
                    className="px-2.5 py-1.5 text-xs font-bold border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                  >
                    Connect USB/Serial
                  </button>
                  <button
                    type="button"
                    onClick={() => refreshBraille(brlOffset, true)}
                    className="px-2.5 py-1.5 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                  >
                    Push to Display
                  </button>
                </div>
              </div>
              {brlWin && (
                <div className="p-4 border-2 border-[var(--border-strong)] bg-[var(--footer-bg)] text-[var(--footer-ink)] space-y-2">
                  <div className="text-[11px] font-mono flex justify-between text-[var(--footer-muted)]">
                    <span>40-CELL REFRESHABLE DISPLAY ({brlWin.translator})</span>
                    <span>
                      Cells {brlWin.offset + 1}–{Math.min(brlWin.total_cells, brlWin.offset + brlWin.cell_width)} / {brlWin.total_cells}
                    </span>
                  </div>
                  <div className="text-2xl tracking-widest font-mono break-all min-h-[36px] text-[var(--accent)]">{brlWin.window_unicode}</div>
                  <div className="text-xs font-mono text-[var(--footer-muted)]">BRF: {brlWin.window_brf}</div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={!brlWin.can_pan_left}
                      onClick={() => refreshBraille(Math.max(0, brlOffset - 40), false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--footer-border)] disabled:opacity-30"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Pan Left
                    </button>
                    <button
                      type="button"
                      disabled={!brlWin.can_pan_right}
                      onClick={() => refreshBraille(brlOffset + 40, false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--footer-border)] disabled:opacity-30"
                    >
                      Pan Right <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadBrfFile(docTitle || "STEMSense Page", pageParagraphs.length ? pageParagraphs : [activeText], `${docId}.brf`)
                      }
                      className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)]"
                    >
                      <Download className="w-3.5 h-3.5" /> Export 40×25 .BRF
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "tactile" && (
            <div className="space-y-3 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <select
                  value={tactilePageSize}
                  onChange={(e) => setTactilePageSize(e.target.value as TactilePaperSize)}
                  aria-label="Embosser paper size"
                  className="max-w-full min-w-0 px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                >
                  <option value="letter">8.5 × 11 in (US Letter Swell Paper)</option>
                  <option value="letter-landscape">11 × 8.5 in (US Letter Landscape)</option>
                  <option value="a4">210 × 297 mm (A4 Swell Paper)</option>
                  <option value="a4-landscape">297 × 210 mm (A4 Landscape)</option>
                  <option value="11x11.5">11 × 11.5 in (Braille Embosser)</option>
                </select>
                <button
                  type="button"
                  aria-pressed={tactileSwellBw}
                  onClick={() => setTactileSwellBw((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-bold border border-[var(--border-strong)] transition-colors ${
                    tactileSwellBw
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Swell-Paper Black &amp; White
                </button>
                <button
                  type="button"
                  aria-pressed={tactileShowBrailleLegend}
                  onClick={() => setTactileShowBrailleLegend((v) => !v)}
                  className={`px-2.5 py-1.5 text-xs font-bold border border-[var(--border-strong)] transition-colors ${
                    tactileShowBrailleLegend
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  Braille Legend
                </button>
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-primary)]">
                  <input
                    type="checkbox"
                    checked={tactileDotGrid}
                    onChange={(e) => setTactileDotGrid(e.target.checked)}
                  />
                  Show Embosser Dot Grid
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <button
                  type="button"
                  disabled={tactileLoading}
                  onClick={() => void generateTactilePreview(true)}
                  className="px-3 py-1.5 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)] disabled:opacity-60"
                >
                  {tactileLoading ? "Generating..." : "Generate BANA Tactile SVG"}
                </button>
                {tactileSvg && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([tactileSvg], { type: "image/svg+xml;charset=utf-8" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `bana-tactile-p${pageNumber}-${tactilePageSize}.svg`;
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setStatusMsg("Downloaded embosser-ready tactile SVG.");
                        speakIfVoice("Downloaded embosser-ready tactile SVG.");
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download .svg
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintTactileSvg}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Printer className="w-3.5 h-3.5" aria-hidden="true" /> Print
                    </button>
                  </>
                )}
              </div>
              {tactileMeta && <div className="text-xs font-mono text-[var(--ink-secondary)] break-words">{tactileMeta}</div>}
              {tactileSvg && (
                <section
                  tabIndex={0}
                  aria-label={tactileSwellBw ? "Swell-Paper Black and White Tactile SVG Preview" : "Tactile SVG Preview"}
                  className={`border-2 border-[var(--border-strong)] bg-white text-black p-2 overflow-auto max-h-[420px] max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [&>svg]:max-w-full [&>svg]:h-auto [&>svg]:block [&>svg]:mx-auto ${
                    tactileSwellBw ? "[filter:grayscale(1)_contrast(1.35)]" : ""
                  }`}
                  dangerouslySetInnerHTML={{ __html: tactileSvg }}
                />
              )}
              {tactileShowBrailleLegend && tactileBrailleLegend.length > 0 && (
                <section
                  aria-label="Braille Legend"
                  className="border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] p-3 space-y-2 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide">Braille Legend Readout</h3>
                    {tactileTitleBraille && (
                      <span className="text-sm font-mono break-all" aria-label={`Title in Braille: ${tactileTitleBraille}`}>
                        {tactileTitleBraille}
                      </span>
                    )}
                  </div>
                  <div
                    tabIndex={0}
                    className="overflow-x-auto max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border-strong)]">
                          <th scope="col" className="py-1 pr-2 font-bold">Key</th>
                          <th scope="col" className="py-1 pr-2 font-bold">Label</th>
                          <th scope="col" className="py-1 pr-2 font-bold">Unicode Braille</th>
                          <th scope="col" className="py-1 pr-2 font-bold">Code</th>
                          <th scope="col" className="py-1 font-bold">BRF</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tactileBrailleLegend.map((entry) => (
                          <tr key={entry.key} className="border-b border-[var(--border-muted)] last:border-b-0">
                            <td className="py-1 pr-2 font-mono font-bold">{entry.key}</td>
                            <td className="py-1 pr-2 break-words">{entry.label}</td>
                            <td className="py-1 pr-2 text-base leading-snug tracking-wide">{entry.braille}</td>
                            <td className="py-1 pr-2 font-mono text-[var(--ink-secondary)]">{entry.code}</td>
                            <td className="py-1 font-mono text-[var(--ink-secondary)]">{entry.brf}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          )}

          {tab === "import" && (
            <div className="space-y-4">
              <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] space-y-2">
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <FileUp className="w-4 h-4" /> Import EPUB, DOCX, PPTX, HTML, Markdown, or TXT
                </div>
                <label htmlFor={`${baseId}-import-file`} className="sr-only">
                  Import document file (EPUB, DOCX, PPTX, HTML, Markdown, or TXT)
                </label>
                <input
                  id={`${baseId}-import-file`}
                  type="file"
                  accept=".epub,.docx,.pptx,.html,.htm,.md,.txt"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      const doc = await importMultiFormatFile(f, "en");
                      setImportedDoc(doc);
                      setImportPreview(`Imported "${String(doc.title)}" (${String(doc.total_pages)} pages) and indexed for search.`);
                      setStatusMsg("Document imported & indexed.");
                      speakIfVoice("Document imported and indexed.");
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : "Import failed.";
                      setStatusMsg(msg);
                      speakIfVoice(msg);
                    }
                  }}
                  className="text-xs"
                />
              </div>
              <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] space-y-2">
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <Globe className="w-4 h-4" /> Import Web Article / LMS Page by URL
                </div>
                <div className="flex gap-2">
                  <label htmlFor={`${baseId}-import-url`} className="sr-only">
                    Web article or LMS page URL
                  </label>
                  <input
                    id={`${baseId}-import-url`}
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                    placeholder="https://en.wikipedia.org/wiki/Huygens%E2%80%93Fresnel_principle"
                    className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!importUrl.trim()) return;
                      try {
                        const doc = await importWebUrl(importUrl.trim(), "en");
                        setImportedDoc(doc);
                        setImportPreview(`Imported "${String(doc.title)}" (${String(doc.total_pages)} pages) and indexed for search.`);
                        setStatusMsg("Web article imported & indexed.");
                        speakIfVoice("Web article imported and indexed.");
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : "URL import failed.";
                        setStatusMsg(msg);
                        speakIfVoice(msg);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                  >
                    Import URL
                  </button>
                </div>
              </div>
              <div className="p-3 border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs text-[var(--ink-secondary)]">
                <strong>Chrome Extension & Mobile PWA:</strong> Load unpacked extension from{" "}
                <code>extensions/chrome-stemsense</code> in <code>chrome://extensions</code> to send any tab straight into
                STEMSense. Installable PWA manifest is active at <code>/manifest.json</code>.
              </div>
              {importPreview && (
                <div className="p-2.5 border border-[var(--accent)] text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>{importPreview}</span>
                  {importedDoc && onLoadImportedDoc && (
                    <button
                      type="button"
                      onClick={() => {
                        onLoadImportedDoc(importedDoc);
                        onClose();
                      }}
                      className="px-2.5 py-1 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                    >
                      Open in Reader
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === "search" && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <label htmlFor={`${baseId}-search-query`} className="sr-only">
                  Search across all NCERT chapters
                </label>
                <input
                  id={`${baseId}-search-query`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runSearch();
                  }}
                  placeholder="Search across all NCERT chapters (e.g., Huygens, Snell, resistance)..."
                  className="flex-1 px-3 py-2 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                />
                <button
                  type="button"
                  onClick={() => void runSearch()}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                >
                  <Search className="w-3.5 h-3.5" /> Search
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await indexAllNcertChapters();
                      const msg = `Indexed ${r.indexed_docs} NCERT chapters (${r.indexed_entries} pages).`;
                      setStatusMsg(msg);
                      speakIfVoice(msg);
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : "Indexing failed.";
                      setStatusMsg(msg);
                      speakIfVoice(msg);
                    }
                  }}
                  className="px-2.5 py-2 text-xs font-bold border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]"
                >
                  Index All NCERT
                </button>
              </div>
              <div className="space-y-2">
                {searchResults.map((hit, idx) => (
                  <button
                    key={`${hit.doc_id}-${hit.page_number}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (hit.doc_id.toLowerCase().endsWith(".pdf") && hit.doc_id !== docId && onOpenLibraryPdf) {
                        onOpenLibraryPdf(hit.doc_id, hit.page_number);
                      } else if (onJumpToPage) {
                        onJumpToPage(hit.page_number);
                      }
                      onClose();
                    }}
                    className="w-full text-left p-2.5 border border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]"
                  >
                    <div className="text-xs font-bold">
                      {hit.doc_title} · Page {hit.page_number}
                    </div>
                    <div className="text-xs text-[var(--ink-secondary)] mt-0.5">{hit.snippet}</div>
                  </button>
                ))}
                {searchResults.length === 0 && (
                  <div className="text-xs text-[var(--ink-secondary)]">
                    Click &ldquo;Index All NCERT&rdquo; once to enable instant FTS5 search across all chapters.
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "account" && (
            <div className="space-y-4">
              {!user ? (
                <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] space-y-2.5 max-w-md">
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-4 h-4" /> {authMode === "login" ? "Sign In to Sync" : "Create Account"}
                  </div>
                  {authMode === "register" && (
                    <>
                      <label htmlFor={`${baseId}-display-name`} className="sr-only">
                        Display name
                      </label>
                      <input
                        id={`${baseId}-display-name`}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Display name"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                      />
                    </>
                  )}
                  <label htmlFor={`${baseId}-email`} className="sr-only">
                    Email address
                  </label>
                  <input
                    id={`${baseId}-email`}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="w-full px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                  />
                  <label htmlFor={`${baseId}-password`} className="sr-only">
                    Password
                  </label>
                  <input
                    id={`${baseId}-password`}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password (min 6 chars)"
                    className="w-full px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const data =
                            authMode === "register"
                              ? await authRegister(email, password, displayName)
                              : await authLogin(email, password);
                          setUser(data.user);
                          setAnnotations(await listUserAnnotations(docId));
                          setStatusMsg(`Signed in as ${data.user.display_name}.`);
                        } catch (err) {
                          setStatusMsg(err instanceof Error ? err.message : "Auth failed.");
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                    >
                      {authMode === "login" ? "Sign In" : "Register"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
                      className="px-2.5 py-1.5 text-xs underline"
                    >
                      {authMode === "login" ? "Need an account?" : "Already registered?"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <strong>{user.display_name}</strong> ({user.email})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await syncPreferencesUp(currentPreferences);
                            setStatusMsg("Preferences synced to cloud DB.");
                            speakIfVoice("Preferences synced to cloud DB.");
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : "Push sync failed.";
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-bold border border-[var(--border-strong)]"
                      >
                        Push Sync
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const prefs = await syncPreferencesDown();
                            onPreferencesPulled?.(prefs);
                            setStatusMsg("Pulled preferences from cloud DB.");
                            speakIfVoice("Pulled preferences from cloud DB.");
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : "Pull sync failed.";
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-bold border border-[var(--border-strong)]"
                      >
                        Pull Sync
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadStudyGuide(docId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                      >
                        <Download className="w-3.5 h-3.5" /> Study Guide (.md)
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const b = await triggerDbBackup();
                            const msg = `Backup created (${Math.round(b.size_bytes / 1024)} KB).`;
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : "Backup failed.";
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-bold border border-[var(--border-strong)]"
                      >
                        Backup DB
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await authLogout();
                            setUser(null);
                            setAnnotations([]);
                            setStatusMsg("Signed out.");
                            speakIfVoice("Signed out.");
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : "Sign out failed.";
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--border-strong)]"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Sign Out
                      </button>
                    </div>
                  </div>
                  <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-canvas)] space-y-2">
                    <div className="text-xs font-bold flex items-center gap-1.5">
                      <Highlighter className="w-3.5 h-3.5" /> Add Highlight / Sticky Note (Page {pageNumber})
                    </div>
                    <div className="flex gap-2">
                      <label htmlFor={`${baseId}-sticky-note`} className="sr-only">
                        Sticky note for active block
                      </label>
                      <input
                        id={`${baseId}-sticky-note`}
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Write a sticky note for the active block..."
                        className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const ann = await createUserAnnotation({
                              doc_id: docId,
                              doc_title: docTitle,
                              page_number: pageNumber,
                              block_id: activeBlockId || `p${pageNumber}_b0`,
                              kind: noteInput.trim() ? "note" : "highlight",
                              color: "amber",
                              quote: activeText.slice(0, 220),
                              note_text: noteInput.trim(),
                            });
                            setAnnotations((prev) => [...prev, ann]);
                            setNoteInput("");
                            setStatusMsg("Saved annotation.");
                            speakIfVoice("Saved annotation.");
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : "Failed to save annotation.";
                            setStatusMsg(msg);
                            speakIfVoice(msg);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] border border-[var(--border-strong)]"
                      >
                        Save
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pt-1">
                      {annotations.map((ann) => (
                        <div key={ann.id} className="p-2 border border-[var(--border-muted)] flex justify-between items-start gap-2 text-xs">
                          <div>
                            <span className="font-bold mono-data uppercase">[{ann.kind} · P{ann.page_number}]</span>{" "}
                            {ann.note_text || ann.quote}
                          </div>
                          <button
                            type="button"
                            aria-label="Delete annotation"
                            onClick={async () => {
                              try {
                                await deleteUserAnnotation(ann.id);
                                setAnnotations((prev) => prev.filter((x) => x.id !== ann.id));
                                setStatusMsg("Deleted annotation.");
                                speakIfVoice("Deleted annotation.");
                              } catch (err) {
                                const msg = err instanceof Error ? err.message : "Failed to delete annotation.";
                                setStatusMsg(msg);
                                speakIfVoice(msg);
                              }
                            }}
                            className="p-1 text-[var(--danger-ink)] hover:bg-[var(--danger-bg)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-muted)] bg-[var(--bg-subtle)] text-xs font-mono flex justify-between gap-2">
          <output aria-live="polite" aria-atomic="true">
            {statusMsg || "Ready"}
          </output>
          <span className="text-[var(--ink-secondary)] shrink-0">Esc to close</span>
        </div>
      </div>
    </dialog>
  );
}
