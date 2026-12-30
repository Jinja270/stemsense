"use client";

import {
  ArrowRight,
  BookOpen,
  Command,
  Eye,
  FileUp,
  Headphones,
  HelpCircle,
  Mic,
  MicOff,
  Play,
  Search,
  Sparkles,
  Users,
  Volume2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import {
  type LibraryCatalogItem,
  type SearchResultItem,
  fetchLibraryCatalog,
  importMultiFormatFile,
  runMultiChapterSearch,
  transcribeVoiceQuery,
} from "@/lib/parityClient";
import { type BookShelfEntry } from "@/lib/studyTools";
import { stopAllAppAudio } from "@/lib/ttsClient";
import { VISION_PROFILES, type VisionProfileId } from "@/lib/visionProfiles";
import type { LanguageCode, NcertSampleInfo, StudyLanguageCode } from "@/types/stemsense";

const STUDY_LANG_OPTIONS: { code: StudyLanguageCode; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "ta", label: "தமிழ் (Tamil)" },
  { code: "te", label: "తెలుగు (Telugu)" },
  { code: "ml", label: "മലയാളം (Malayalam)" },
  { code: "bn", label: "বাংলা (Bengali)" },
  { code: "mr", label: "मराठी (Marathi)" },
  { code: "kn", label: "ಕನ್ನಡ (Kannada)" },
];

const QUICK_PROFILE_ORDER: Array<{
  id: VisionProfileId;
  labelEn: string;
  labelHi: string;
}> = [
  { id: "standard", labelEn: "Standard", labelHi: "मानक" },
  { id: "antiglare", labelEn: "Dark Anti-Glare", labelHi: "डार्क एंटी-ग्लेयर" },
  { id: "dyslexia", labelEn: "Dyslexia & ADHD Focus", labelHi: "डिसलेक्सिया व फोकस" },
  { id: "steady", labelEn: "Steady Reader", labelHi: "स्थिर रीडर" },
  { id: "tunnel", labelEn: "Focus Column", labelHi: "फ़ोकस कॉलम" },
];

interface LibraryHubProps {
  lang: LanguageCode;
  studyLang?: StudyLanguageCode;
  onChangeStudyLang?: (next: StudyLanguageCode) => void;
  samples: NcertSampleInfo[];
  bookShelf: BookShelfEntry[];
  lastDocTitle: string;
  lastPageNumber: number;
  lastTotalPages: number;
  activeVisionProfile: VisionProfileId;
  screenReaderMode?: boolean;
  onToggleScreenReaderMode?: () => void;
  onChangeLang: (lang: LanguageCode) => void;
  onSelectVisionProfile: (id: VisionProfileId) => void;
  onResumeLast: () => void;
  onOpenSample: (sample: NcertSampleInfo) => void;
  onOpenShelfEntry: (entry: BookShelfEntry) => void;
  onUploadPdf: (file: File) => void;
  onOpenImportedDoc: (doc: Record<string, unknown>) => void;
  onOpenParitySuite: () => void;
  onOpenClassroom?: () => void;
  classroomActive?: boolean;
  classroomCode?: string | null;
  onOpenSearchPage: (pageNumber: number) => void;
  onOpenLibraryPdf: (docId: string, pageNumber: number) => void;
  onSpeak: (text: string) => void;
  shortcutsDisabled?: boolean;
  voiceCmdsOn?: boolean;
  onToggleVoiceCmds?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenHelpMenu?: () => void;
  showEditionPreview?: boolean;
  onBackToHome?: () => void;
  backToHomeLabel?: string;
}

interface TtsHealthState {
  label: string;
  labelHi: string;
  provider: string;
  online: boolean;
}

function extractDocStem(raw: string): string {
  const m = raw.match(/\b([a-z]{4}\d{3})\b/i);
  if (m) return m[1].toLowerCase();
  return raw
    .replace(/\.(pdf|epub|docx|pptx|html|htm|md|txt)$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Remove redundant "Class X · Subject — " prefixes when the chapter title
 * already repeats "Class X Subject", and normalize the default Wave Optics
 * NCERT sample (`leph202`) to "Class 12 Physics · Ch 10: Wave Optics".
 */
const OPENSTAX_SLUG_TITLES: Record<string, string> = {
  "openstax-wave-optics": "Wave Optics: Interference & Diffraction",
  "openstax-dc-circuits": "DC Circuits & Kirchhoff's Rules",
  "openstax-quantum-mechanics": "Quantum Mechanics & Wave Functions",
  "openstax-calculus-integrals": "Derivatives & Riemann Integrals",
  "openstax-chem-vsepr-phase": "VSEPR Geometry & Phase Diagrams",
  "openstax-bio-central-dogma": "DNA Replication & Transcription",
};

function formatCleanBookTitle(raw: string, catalog?: LibraryCatalogItem[]): string {
  let stripped = raw
    .replace(/^(Continue Reading:\s*|पढ़ना जारी रखें:\s*)/i, "")
    .replace(/\.(pdf|epub|docx|pptx|html|htm|md|txt)$/i, "")
    .trim();

  // Strip trailing raw OpenStax slug suffixes like " - openstax-wave-optics" or " (openstax-wave-optics)"
  let trailingSlug: string | null = null;
  const suffixMatch = stripped.match(
    /\s*(?:[-–—·•]\s*(openstax-[a-z0-9-]+)|\(\s*(openstax-[a-z0-9-]+)\s*\))\s*$/i,
  );
  if (suffixMatch) {
    trailingSlug = (suffixMatch[1] || suffixMatch[2] || "").toLowerCase();
    stripped = stripped.slice(0, suffixMatch.index).trim();
  }

  const lower = stripped.toLowerCase();
  if (lower in OPENSTAX_SLUG_TITLES) {
    return OPENSTAX_SLUG_TITLES[lower];
  }
  if (!stripped && trailingSlug) {
    if (trailingSlug in OPENSTAX_SLUG_TITLES) {
      return OPENSTAX_SLUG_TITLES[trailingSlug];
    }
    return trailingSlug
      .replace(/^openstax-/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  if (/^openstax-[a-z0-9-]+$/i.test(stripped)) {
    return stripped
      .replace(/^openstax-/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  // Also strip any bare trailing hyphenated slug token matching a known slug
  for (const slug of Object.keys(OPENSTAX_SLUG_TITLES)) {
    if (lower.endsWith(slug) && lower !== slug) {
      const trimmedPrefix = stripped
        .slice(0, stripped.length - slug.length)
        .replace(/[\s\-–—·•:()]+$/, "")
        .trim();
      stripped = trimmedPrefix || OPENSTAX_SLUG_TITLES[slug];
      break;
    }
  }

  const stem = extractDocStem(stripped);

  if (stem === "leph202" || (/wave optics/i.test(stripped) && /ch\s*2\b/i.test(stripped))) {
    return "Wave Optics: Interference & Diffraction";
  }

  let candidate = stripped;
  if (catalog && catalog.length > 0) {
    const match = catalog.find(
      (c) =>
        c.doc_id.replace(/\.pdf$/i, "").toLowerCase() === stem ||
        c.filename.replace(/\.pdf$/i, "").toLowerCase() === stem,
    );
    if (match) {
      const mTitle = match.title.trim();
      const normTitle = mTitle.toLowerCase().replace(/[^a-z0-9]+/g, " ");
      const normPrefix = `${match.class_level} ${match.subject}`.toLowerCase().replace(/[^a-z0-9]+/g, " ");
      if (match.doc_id.toLowerCase().includes("leph202") || (/ch\s*2\b/i.test(mTitle) && /physics/i.test(match.subject) && /12/.test(match.class_level))) {
        if (/wave optics/i.test(mTitle) || match.doc_id.toLowerCase().includes("leph202")) {
          return "Wave Optics: Interference & Diffraction";
        }
      }
      candidate = normTitle.startsWith(normPrefix)
        ? mTitle
        : `${match.class_level} ${match.subject} · ${mTitle}`;
    }
  }

  // Strip duplicate "Class X · Subject — Class X Subject ..." prefixes
  const dupMatch = candidate.match(/^Class\s+(\d+)\s*[·•-]\s*([A-Za-z]+)\s*[—–-]\s*(Class\s+\1\s+\2\b.*)$/i);
  if (dupMatch) {
    return dupMatch[3].trim();
  }

  // Also collapse "Class 12 · Physics — Class 12 Physics · Ch 2" variants with different separators
  const looseDup = candidate.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (looseDup) {
    const leftNorm = looseDup[1].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const rightNorm = looseDup[2].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (leftNorm && rightNorm.startsWith(leftNorm)) {
      return looseDup[2].trim();
    }
  }

  return candidate;
}

/**
 * Derive card badges strictly from explicit structured metadata (`subject` +
 * `feature_tags`) — never loose substring matching across titles/highlights.
 */
function getStructuredSampleTags(sample: NcertSampleInfo): string[] {
  const tags: string[] = [];
  if (sample.subject) {
    tags.push(sample.subject);
  }
  if (Array.isArray(sample.feature_tags)) {
    for (const tag of sample.feature_tags) {
      if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
        tags.push(tag);
      }
    }
  }
  return tags.slice(0, 3);
}

type LibItem =
  | { kind: "resume"; key: string; label: string; meta: string; cleanTitle: string }
  | { kind: "sample"; key: string; label: string; meta: string; sample: NcertSampleInfo; tags: string[] }
  | { kind: "shelf"; key: string; label: string; meta: string; entry: BookShelfEntry };

export function LibraryHub({
  lang,
  studyLang,
  onChangeStudyLang,
  samples,
  bookShelf,
  lastDocTitle,
  lastPageNumber,
  lastTotalPages,
  activeVisionProfile,
  screenReaderMode = false,
  onToggleScreenReaderMode,
  onChangeLang,
  onSelectVisionProfile,
  onResumeLast,
  onOpenSample,
  onOpenShelfEntry,
  onUploadPdf,
  onOpenImportedDoc,
  onOpenParitySuite,
  onOpenClassroom,
  classroomActive = false,
  classroomCode = null,
  onOpenSearchPage,
  onOpenLibraryPdf,
  onSpeak,
  shortcutsDisabled = false,
  voiceCmdsOn = false,
  onToggleVoiceCmds,
  onOpenCommandPalette,
  onOpenHelpMenu,
  showEditionPreview = false,
  onBackToHome,
  backToHomeLabel,
}: LibraryHubProps) {
  const isHi = lang === "hi";
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [catalog, setCatalog] = useState<LibraryCatalogItem[]>([]);
  const [showCatalog, setShowCatalog] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState<string>("All");
  const [statusMsg, setStatusMsg] = useState("");
  const reportStatus = useCallback(
    (msg: string, priority: "polite" | "assertive" = "polite", speakViaKokoro = false) => {
      setStatusMsg(msg);
      announceToScreenReader(msg, priority);
      if (speakViaKokoro && !screenReaderMode) {
        onSpeak(msg);
      }
    },
    [onSpeak, screenReaderMode],
  );
  const [ttsHealth, setTtsHealth] = useState<TtsHealthState>({
    label: "TTS Ready",
    labelHi: "TTS तैयार",
    provider: "unknown",
    online: true,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const searchHitRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const hasAnnouncedRef = useRef(false);
  const hasFocusedRef = useRef(false);

  useEffect(() => {
    fetchLibraryCatalog()
      .then(setCatalog)
      .catch(() => {
        const msg = isHi
          ? "पुस्तकालय सूची लोड नहीं हो सकी।"
          : "Could not load library catalog.";
        setStatusMsg(msg);
        playAlertClip("sync_error", lang, {
          earcon: "error",
          srText: msg,
          screenReaderMode,
        });
      });
  }, [isHi, lang, screenReaderMode]);

  useEffect(() => {
    let active = true;
    fetch("/health")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ tts_effective_provider?: string }>;
      })
      .then((data) => {
        if (!active || !data) return;
        const p = (data.tts_effective_provider || "").toLowerCase();
        if (p === "supertonic") {
          setTtsHealth({ label: "Supertonic Offline", labelHi: "सुपरटॉनिक ऑफ़लाइन", provider: "supertonic", online: true });
        } else if (p === "kokoro") {
          setTtsHealth({ label: "Kokoro Offline", labelHi: "कोकोरो ऑफ़लाइन", provider: "kokoro", online: true });
        } else if (p === "groq") {
          setTtsHealth({ label: "Groq Cloud", labelHi: "ग्रोक क्लाउड", provider: "groq", online: true });
        } else if (p === "edge") {
          setTtsHealth({ label: "Edge Neural", labelHi: "एज न्यूरल", provider: "edge", online: true });
        } else {
          setTtsHealth({ label: "TTS Ready", labelHi: "TTS तैयार", provider: p || "auto", online: true });
        }
      })
      .catch(() => {
        if (!active) return;
        setTtsHealth({ label: "TTS Offline", labelHi: "TTS ऑफ़लाइन", provider: "offline", online: false });
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredCatalog = useMemo(() => {
    if (subjectFilter === "All") return catalog;
    return catalog.filter((c) => c.subject.toLowerCase() === subjectFilter.toLowerCase());
  }, [catalog, subjectFilter]);

  const items = useMemo<LibItem[]>(() => {
    const cleanLastTitle = formatCleanBookTitle(lastDocTitle, catalog);
    const seenStems = new Set<string>([extractDocStem(lastDocTitle)]);
    const seenTitles = new Set<string>([cleanLastTitle.toLowerCase()]);
    const list: LibItem[] = [
      {
        kind: "resume",
        key: "resume_last",
        cleanTitle: cleanLastTitle,
        label: isHi ? `पढ़ना जारी रखें: ${cleanLastTitle}` : `Continue Reading: ${cleanLastTitle}`,
        meta: isHi
          ? `पृष्ठ ${lastPageNumber} / ${lastTotalPages}`
          : `Page ${lastPageNumber} of ${lastTotalPages}`,
      },
    ];
    const openstaxSamples = samples.filter((s) => s.collection === "openstax");
    const curatedSamples = openstaxSamples.length > 0 ? openstaxSamples.slice(0, 6) : samples.slice(0, 6);
    for (const s of curatedSamples) {
      const cleanTitle = formatCleanBookTitle(s.title, catalog);
      seenStems.add(extractDocStem(s.sample_id));
      seenTitles.add(cleanTitle.toLowerCase());
      list.push({
        kind: "sample",
        key: `sample_${s.sample_id}`,
        label: cleanTitle,
        meta: isHi
          ? `${s.subject} · ${s.grade} · पृ. ${s.page_number}`
          : `${s.subject} · ${s.grade} · P${s.page_number}`,
        sample: s,
        tags: getStructuredSampleTags(s),
      });
    }
    for (const entry of bookShelf.slice(0, 5)) {
      const stem = extractDocStem(entry.filename);
      const cleanTitle = formatCleanBookTitle(entry.filename, catalog);
      if (seenStems.has(stem) || seenTitles.has(cleanTitle.toLowerCase())) continue;
      seenStems.add(stem);
      seenTitles.add(cleanTitle.toLowerCase());
      list.push({
        kind: "shelf",
        key: `shelf_${entry.sessionId || entry.filename}`,
        label: cleanTitle,
        meta: isHi
          ? `हालिया · पृष्ठ ${entry.lastPage} / ${entry.totalPages}`
          : `Recent · Page ${entry.lastPage} of ${entry.totalPages}`,
        entry,
      });
    }
    return list;
  }, [bookShelf, catalog, isHi, lastDocTitle, lastPageNumber, lastTotalPages, samples]);

  const resumeEntry = items[0]?.kind === "resume" ? { item: items[0], idx: 0 } : null;
  const sampleEntries = useMemo(
    () =>
      items
        .map((item, idx) => ({ item, idx }))
        .filter((x): x is { item: Extract<LibItem, { kind: "sample" }>; idx: number } => x.item.kind === "sample"),
    [items],
  );
  const shelfEntries = useMemo(
    () =>
      items
        .map((item, idx) => ({ item, idx }))
        .filter((x): x is { item: Extract<LibItem, { kind: "shelf" }>; idx: number } => x.item.kind === "shelf"),
    [items],
  );

  const singleColumnMode =
    activeVisionProfile === "tunnel" ||
    activeVisionProfile === "steady" ||
    activeVisionProfile === "dyslexia" ||
    activeVisionProfile === "maxprint";

  const progressPct = useMemo(() => {
    if (!lastTotalPages || lastTotalPages <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((lastPageNumber / lastTotalPages) * 100)));
  }, [lastPageNumber, lastTotalPages]);

  const activateItem = useCallback(
    (item: LibItem) => {
      if (item.kind === "resume") onResumeLast();
      else if (item.kind === "sample") onOpenSample(item.sample);
      else onOpenShelfEntry(item.entry);
    },
    [onOpenSample, onOpenShelfEntry, onResumeLast],
  );

  // Move DOM focus to primary Resume button once on mount and announce library state cleanly once
  useEffect(() => {
    if (hasFocusedRef.current) return;
    const t = window.setTimeout(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        itemRefs.current[0]?.focus();
      }
      if (!hasAnnouncedRef.current) {
        hasAnnouncedRef.current = true;
        const msg = isHi
          ? `स्टेमसेंस पुस्तकालय। ${items.length} आइटम उपलब्ध। नेविगेट करने के लिए ऊपर नीचे तीर दबाएँ, खोलने के लिए एंटर, खोज के लिए स्लैश, अपलोड के लिए यू, और सहायता के लिए शून्य दबाएँ।`
          : `STEMSense Library. ${items.length} items available. Focused on ${items[0]?.label || "Continue Reading"}. Use Up and Down arrows to browse, Enter to open, Slash to search, U to upload, or 0 for help.`;
        setStatusMsg(msg);
        announceToScreenReader(msg, "polite");
        if (!screenReaderMode) {
          let alreadyGreeted = false;
          try {
            alreadyGreeted = window.sessionStorage.getItem("stemsense.library_greeted.v1") === "1";
            if (!alreadyGreeted) {
              window.sessionStorage.setItem("stemsense.library_greeted.v1", "1");
            }
          } catch {
            // sessionStorage unavailable
          }
          if (!alreadyGreeted) {
            onSpeak(msg);
          }
        }
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [isHi, items, onSpeak, screenReaderMode]);

  const visibleSearchHits = useMemo(() => searchHits.slice(0, 8), [searchHits]);

  const moveFocus = useCallback(
    (nextIdx: number) => {
      const hitCount = visibleSearchHits.length;
      const totalCount = hitCount + items.length;
      if (totalCount === 0) return;
      const clamped = ((nextIdx % totalCount) + totalCount) % totalCount;
      setFocusedIdx(clamped);
      if (clamped < hitCount) {
        const hit = visibleSearchHits[clamped];
        searchHitRefs.current[clamped]?.focus();
        const title = formatCleanBookTitle(hit.doc_title, catalog);
        const msg = isHi
          ? `खोज परिणाम ${clamped + 1} / ${hitCount}: ${title}, पृष्ठ ${hit.page_number}.`
          : `Search result ${clamped + 1} of ${hitCount}: ${title}, page ${hit.page_number}.`;
        reportStatus(msg, "polite", true);
        return;
      }
      const itemIdx = clamped - hitCount;
      itemRefs.current[itemIdx]?.focus();
      const target = items[itemIdx];
      const msg = isHi
        ? `${itemIdx + 1} / ${items.length}: ${target.label}. ${target.meta}.`
        : `${itemIdx + 1} of ${items.length}: ${target.label}. ${target.meta}.`;
      reportStatus(msg, "polite", true);
    },
    [catalog, isHi, items, reportStatus, visibleSearchHits],
  );

  const runSearch = useCallback(
    async (overrideQuery?: string) => {
      const q = (overrideQuery ?? searchQuery).trim();
      if (!q) {
        setSearchHits([]);
        return;
      }
      setSearching(true);
      try {
        const hits = await runMultiChapterSearch(q);
        setSearchHits(hits);
        if (hits.length > 0) {
          setFocusedIdx(0);
          window.setTimeout(() => {
            searchHitRefs.current[0]?.focus({ preventScroll: true });
          }, 30);
        }
        const msg =
          hits.length > 0
            ? isHi
              ? `${q} के लिए ${hits.length} परिणाम मिले।`
              : `${hits.length} results found for ${q}.`
            : isHi
              ? `${q} के लिए कोई परिणाम नहीं मिला।`
              : `No results found for ${q}.`;
        reportStatus(msg, "polite", true);
      } catch {
        const msg = isHi ? "खोज विफल रही।" : "Search failed.";
        setStatusMsg(msg);
        playAlertClip("search_failed", lang, {
          earcon: "error",
          srText: msg,
          screenReaderMode,
        });
      } finally {
        setSearching(false);
      }
    },
    [isHi, lang, reportStatus, screenReaderMode, searchQuery],
  );

  const toggleVoiceSearch = useCallback(async () => {
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      stopAllAppAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        setStatusMsg(isHi ? "आवाज़ समझ रहा हूँ..." : "Transcribing voice search...");
        playEarcon("tick");
        try {
          const text = await transcribeVoiceQuery(blob, lang);
          if (text) {
            setSearchQuery(text);
            await runSearch(text);
          } else {
            const msg = isHi ? "कोई आवाज़ नहीं सुनी गई।" : "No speech detected.";
            reportStatus(msg, "polite", true);
          }
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : isHi
                ? "वॉइस खोज विफल रही।"
                : "Voice search failed.";
          setStatusMsg(msg);
          playAlertClip("search_failed", lang, {
            earcon: "error",
            srText: msg,
            screenReaderMode,
          });
        }
      };
      recorderRef.current = rec;
      rec.start();
      setIsRecording(true);
      const msg = isHi
        ? "सुन रहा हूँ... रोकने के लिए फिर दबाएँ।"
        : "Listening for search query. Press Mic or M again to search.";
      reportStatus(msg, "polite", true);
    } catch {
      const msg = isHi ? "माइक्रोफ़ोन अनुमति नहीं मिली।" : "Microphone access denied.";
      setStatusMsg(msg);
      playAlertClip("mic_blocked", lang, {
        earcon: "error",
        srText: msg,
        screenReaderMode,
      });
    }
  }, [isHi, isRecording, lang, reportStatus, runSearch, screenReaderMode]);

  const handleGlobalKey = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]') || document.querySelector('[role="dialog"]')) {
        return;
      }
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (isInput) {
        if (e.key === "Escape") {
          (target as HTMLElement).blur();
          const hitCount = visibleSearchHits.length;
          if (focusedIdx < hitCount) {
            searchHitRefs.current[focusedIdx]?.focus();
          } else {
            itemRefs.current[focusedIdx - hitCount]?.focus();
          }
        }
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        return;
      }

      // In Screen-Reader First mode (NVDA / JAWS Browse Mode), never intercept bare single keys
      // or arrow keys. Require Alt+Shift+<key> strictly.
      if (screenReaderMode) {
        if (!(e.altKey && e.shiftKey)) return;
        const lower = e.key.toLowerCase();
        if (lower === "/" || lower === "?") {
          e.preventDefault();
          searchInputRef.current?.focus();
        } else if (lower === "m") {
          e.preventDefault();
          void toggleVoiceSearch();
        } else if (lower === "u") {
          e.preventDefault();
          fileInputRef.current?.click();
        } else if (lower === "s") {
          e.preventDefault();
          onOpenParitySuite();
        } else if (lower === "0") {
          if (onOpenHelpMenu) {
            e.preventDefault();
            onOpenHelpMenu();
          } else {
            e.preventDefault();
            const help = isHi
              ? `पुस्तकालय में ${items.length} आइटम हैं। स्क्रीन-रीडर प्रथम मोड चालू है। शॉर्टकट के लिए Alt+Shift के साथ स्लैश (खोज), U (अपलोड), S (सुइट), या 1–9 दबाएँ।`
              : `STEMSense Library. ${items.length} items. Screen-Reader First mode is ON. Use Alt+Shift+Slash to search, Alt+Shift+U to upload, Alt+Shift+S for Parity Suite, or Alt+Shift+1 through 9 to open a book.`;
            reportStatus(help, "polite", false);
          }
        } else if (lower === "i") {
          e.preventDefault();
          const help = isHi
            ? `पुस्तकालय में ${items.length} आइटम हैं। स्क्रीन-रीडर प्रथम मोड चालू है। शॉर्टकट के लिए Alt+Shift के साथ स्लैश (खोज), U (अपलोड), S (सुइट), या 1–9 दबाएँ।`
            : `STEMSense Library. ${items.length} items. Screen-Reader First mode is ON. Use Alt+Shift+Slash to search, Alt+Shift+U to upload, Alt+Shift+S for Parity Suite, or Alt+Shift+1 through 9 to open a book.`;
          reportStatus(help, "polite", false);
        } else if (/^[1-9]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          if (idx >= 0 && idx < items.length) {
            e.preventDefault();
            activateItem(items[idx]);
          }
        }
        return;
      }

      if (e.altKey) {
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveFocus(focusedIdx + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveFocus(focusedIdx - 1);
      } else if (e.key === "Enter" || e.key === " ") {
        if (target?.tagName === "BUTTON") return;
        e.preventDefault();
        const hitCount = visibleSearchHits.length;
        if (focusedIdx < hitCount) {
          const hit = visibleSearchHits[focusedIdx];
          if (hit) {
            if (hit.doc_id.toLowerCase().endsWith(".pdf")) {
              onOpenLibraryPdf(hit.doc_id, hit.page_number);
            } else {
              onOpenSearchPage(hit.page_number);
            }
          }
          return;
        }
        const item = items[focusedIdx - hitCount];
        if (item) activateItem(item);
      } else if (shortcutsDisabled) {
        return;
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        moveFocus(focusedIdx + 1);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        moveFocus(focusedIdx - 1);
      } else if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        void toggleVoiceSearch();
      } else if (e.key.toLowerCase() === "u") {
        e.preventDefault();
        fileInputRef.current?.click();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        onOpenParitySuite();
      } else if (e.key === "0") {
        if (onOpenHelpMenu) {
          e.preventDefault();
          onOpenHelpMenu();
        } else {
          e.preventDefault();
          const help = isHi
            ? `पुस्तकालय में ${items.length} आइटम हैं। वर्तमान चयन: ${items[focusedIdx]?.label || ""}। ऊपर/नीचे तीर से बदलें, एंटर से खोलें, स्लैश से खोजें, यू से फ़ाइल अपलोड करें।`
            : `STEMSense Library. ${items.length} items. Currently on ${focusedIdx + 1}: ${items[focusedIdx]?.label || ""}. Keys: Up/Down browse, Enter open, 1 to ${Math.min(9, items.length)} quick open, Slash search all chapters, U upload PDF or EPUB or DOCX, S Parity Suite.`;
          reportStatus(help, "polite", true);
        }
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        const help = isHi
          ? `पुस्तकालय में ${items.length} आइटम हैं। वर्तमान चयन: ${items[focusedIdx]?.label || ""}। ऊपर/नीचे तीर से बदलें, एंटर से खोलें, स्लैश से खोजें, यू से फ़ाइल अपलोड करें।`
          : `STEMSense Library. ${items.length} items. Currently on ${focusedIdx + 1}: ${items[focusedIdx]?.label || ""}. Keys: Up/Down browse, Enter open, 1 to ${Math.min(9, items.length)} quick open, Slash search all chapters, U upload PDF or EPUB or DOCX, S Parity Suite.`;
        reportStatus(help, "polite", true);
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < items.length) {
          e.preventDefault();
          activateItem(items[idx]);
        }
      }
    },
    [
      activateItem,
      focusedIdx,
      isHi,
      items,
      moveFocus,
      onOpenHelpMenu,
      onOpenLibraryPdf,
      onOpenParitySuite,
      onOpenSearchPage,
      reportStatus,
      screenReaderMode,
      shortcutsDisabled,
      toggleVoiceSearch,
      visibleSearchHits,
    ],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [handleGlobalKey]);

  const handleFilePick = async (file: File) => {
    const ext = file.name.toLowerCase().split(".").pop() || "";
    if (["pdf", "png", "jpg", "jpeg", "webp"].includes(ext)) {
      onUploadPdf(file);
      return;
    }
    try {
      setStatusMsg(isHi ? `${file.name} आयात हो रहा है...` : `Importing ${file.name}...`);
      const doc = await importMultiFormatFile(file, lang);
      onOpenImportedDoc(doc);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isHi
            ? "फ़ाइल आयात नहीं हो सकी।"
            : "Could not import file.";
      setStatusMsg(msg);
      playAlertClip("file_import_failed", lang, {
        earcon: "error",
        srText: msg,
        screenReaderMode,
      });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-x-clip">
      {/* Editorial Desktop Top Bar (single row on lg:, wraps on narrow/400% zoom) */}
      <header
        aria-label={isHi ? "पुस्तकालय शीर्ष पट्टी" : "Library header"}
        className="border-b-[1.5px] border-[var(--border-strong)] bg-[var(--bg-chrome)] px-4 sm:px-6 py-3"
      >
        {/* Persistent Screen-Reader First toggle reachable immediately after the Skip Link */}
        {onToggleScreenReaderMode && (
          <div className="max-w-7xl mx-auto mb-2 flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-muted)]">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  const nextState = !screenReaderMode;
                  onToggleScreenReaderMode();
                  reportStatus(
                    nextState
                      ? isHi
                        ? "स्क्रीन-रीडर प्रथम मोड (NVDA / JAWS) चालू। शॉर्टकट अब Alt+Shift के साथ काम करेंगे।"
                        : "Screen-Reader First mode (NVDA / JAWS) ON. Shortcuts now use Alt+Shift."
                      : isHi
                        ? "स्क्रीन-रीडर प्रथम मोड बंद। एक-कुंजी शॉर्टकट चालू।"
                        : "Screen-Reader First mode OFF. Single-key shortcuts enabled.",
                    "polite",
                    false,
                  );
                }}
                aria-pressed={screenReaderMode}
                className={`min-h-8 px-3 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] inline-flex items-center gap-1.5 transition-colors ${
                  screenReaderMode
                    ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                }`}
              >
                <Headphones className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {isHi
                    ? `स्क्रीन-रीडर प्रथम (NVDA / JAWS): ${screenReaderMode ? "चालू" : "बंद"}`
                    : `Screen-Reader First (NVDA / JAWS): ${screenReaderMode ? "ON" : "OFF"}`}
                </span>
              </button>
              {onToggleVoiceCmds && (
                <button
                  type="button"
                  onClick={onToggleVoiceCmds}
                  aria-pressed={voiceCmdsOn}
                  aria-keyshortcuts={screenReaderMode ? "Alt+Shift+V" : "V"}
                  className={`min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    voiceCmdsOn
                      ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                  }`}
                >
                  {voiceCmdsOn ? (
                    <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {isHi
                      ? `वॉइस (V): ${voiceCmdsOn ? "चालू" : "बंद"}`
                      : `Voice (V): ${voiceCmdsOn ? "ON" : "OFF"}`}
                  </span>
                </button>
              )}
              {onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={onOpenCommandPalette}
                  aria-haspopup="dialog"
                  aria-keyshortcuts={screenReaderMode ? "Alt+Shift+K" : "Control+K"}
                  className="min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Command className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{isHi ? "कमांड" : "Commands"}</span>
                </button>
              )}
              {onOpenHelpMenu && (
                <button
                  type="button"
                  onClick={onOpenHelpMenu}
                  aria-haspopup="dialog"
                  aria-keyshortcuts={screenReaderMode ? "Alt+Shift+0" : "0"}
                  className="min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{isHi ? "शॉर्टकट (0)" : "Shortcuts (0)"}</span>
                </button>
              )}
            </div>
            <span className="hidden sm:inline text-[11px] mono-data text-[var(--ink-secondary)]">
              {screenReaderMode
                ? isHi
                  ? "Alt+Shift शॉर्टकट सक्रिय · ऑटो-स्पीच बंद"
                  : "Alt+Shift shortcuts active · Auto-speech off"
                : isHi
                  ? "NVDA / JAWS ब्राउज़ मोड सुरक्षित करने के लिए चालू करें"
                  : "Enable for zero NVDA / JAWS Browse Mode collisions"}
            </span>
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="min-h-8 px-2.5 py-1 lms-pill text-[11px] font-bold mono-data border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] whitespace-nowrap"
              >
                ← {backToHomeLabel || (isHi ? "डैशबोर्ड" : "Back to Home")}
              </button>
            )}
            {showEditionPreview && !onBackToHome && (
              <nav
                aria-label={isHi ? "संस्करण पूर्वावलोकन" : "Edition preview"}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold mono-data"
              >
                <a
                  href="?edition=teacher"
                  className="px-2 py-0.5 lms-pill border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] whitespace-nowrap"
                >
                  {isHi ? "शिक्षक दृश्य" : "Teacher View"}
                </a>
                <a
                  href="?edition=student"
                  className="px-2 py-0.5 lms-pill border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] whitespace-nowrap"
                >
                  {isHi ? "छात्र दृश्य" : "Student View"}
                </a>
              </nav>
            )}
          </div>
        )}
        <div className="max-w-7xl mx-auto flex flex-wrap 2xl:flex-nowrap items-center justify-between gap-x-4 gap-y-2.5">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0 max-w-full">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2 whitespace-nowrap shrink-0">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
                <BookOpen className="w-4 h-4" aria-hidden="true" />
              </span>
              <span>STEMSense Library</span>
            </h1>
            <div
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-muted)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-bold mono-data text-[var(--ink-primary)] whitespace-nowrap shrink-0"
            >
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full shrink-0"
                style={{
                  backgroundColor: ttsHealth.online ? "var(--accent)" : "var(--warn-border)",
                }}
              />
              <span>{isHi ? ttsHealth.labelHi : ttsHealth.label}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-start lg:justify-end gap-x-3 gap-y-2 min-w-0">
            {/* Language Controls Cluster */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Interface Language */}
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  id="ui-lang-label"
                  className="hidden xl:inline text-[11px] font-bold mono-data text-[var(--ink-secondary)] whitespace-nowrap"
                >
                  {isHi ? "इंटरफ़ेस" : "Interface"}
                </span>
                <fieldset
                  aria-label={isHi ? "इंटरफ़ेस भाषा चुनें" : "Select interface language"}
                  className="inline-flex rounded-lg overflow-hidden border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] p-0 m-0 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => onChangeLang("en")}
                    aria-pressed={lang === "en"}
                    className={`px-2.5 min-h-9 h-9 text-xs font-bold mono-data whitespace-nowrap transition-colors ${
                      lang === "en"
                        ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLang("hi")}
                    aria-pressed={lang === "hi"}
                    className={`px-2.5 min-h-9 h-9 text-xs font-bold mono-data whitespace-nowrap transition-colors ${
                      lang === "hi"
                        ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    हिन्दी
                  </button>
                </fieldset>
              </div>

              {/* Voice / Study Language */}
              {onChangeStudyLang && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <label
                    htmlFor="library-study-lang"
                    className="hidden xl:inline text-[11px] font-bold mono-data text-[var(--ink-secondary)] whitespace-nowrap"
                  >
                    {isHi ? "आवाज़ / अध्ययन" : "Voice / Study"}
                  </label>
                  <select
                    id="library-study-lang"
                    aria-label={isHi ? "अध्ययन व आवाज़ भाषा" : "Study & voice language"}
                    value={studyLang ?? lang}
                    onChange={(e) => onChangeStudyLang(e.target.value as StudyLanguageCode)}
                    className="min-h-9 h-9 px-2.5 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data max-w-[165px]"
                  >
                    {STUDY_LANG_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Action Buttons Cluster (kept grouped so Keys (0) never orphans) */}
            <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
              {onOpenClassroom && (
                <button
                  type="button"
                  onClick={onOpenClassroom}
                  aria-label={
                    classroomCode
                      ? isHi
                        ? `कक्षा सिंक — कमरा ${classroomCode} खोलें`
                        : `Classroom Sync — Room ${classroomCode}`
                      : isHi
                        ? "कक्षा सिंक खोलें — शिक्षक या छात्र के रूप में जुड़ें"
                        : "Open Classroom Sync — Host as teacher or join as student"
                  }
                  aria-haspopup="dialog"
                  className={`h-9 px-3 rounded-lg inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] text-xs font-bold mono-data transition-colors whitespace-nowrap shrink-0 ${
                    classroomActive
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {classroomCode
                      ? isHi
                        ? `कमरा ${classroomCode}`
                        : `Room ${classroomCode}`
                      : isHi
                        ? "कक्षा"
                        : "Classroom"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenParitySuite}
                className="h-9 px-3 rounded-lg inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)] transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "सुइट (S)" : "Suite (S)"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onOpenHelpMenu) {
                    onOpenHelpMenu();
                    return;
                  }
                  const help = isHi
                    ? "तीर कुंजियों से किताबें बदलें, एंटर से खोलें, स्लैश से खोजें, यू से अपलोड करें।"
                    : "Library keys: Up and Down arrows to browse, Enter to open, 1 to 9 quick launch, Slash to search all chapters, U to upload PDF, EPUB, DOCX, or PPTX, S for Parity Suite.";
                  reportStatus(help, "polite", true);
                }}
                aria-haspopup={onOpenHelpMenu ? "dialog" : undefined}
                aria-keyshortcuts={screenReaderMode ? "Alt+Shift+0" : "0"}
                className="h-9 px-3 rounded-lg inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-bold mono-data hover:bg-[var(--accent-soft)] transition-colors whitespace-nowrap shrink-0"
                aria-label={isHi ? "सहायता (0) — कीबोर्ड गाइड खोलें" : "Keys (0) — Open keyboard guide"}
              >
                <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "सहायता (0)" : "Keys (0)"}</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main
        id="reader-main"
        aria-label={isHi ? "STEMSense पुस्तकालय" : "STEMSense library"}
        tabIndex={-1}
        className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6"
      >
        {/* Aligned Search & Upload Toolbar */}
        <section
          aria-label={isHi ? "खोज और अपलोड" : "Search and upload"}
          className="rounded-lg border-[1.5px] border-[var(--border-muted)] bg-[var(--bg-surface)] p-3 flex flex-col md:flex-row items-stretch md:items-center gap-2.5"
        >
          <form
            className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <label htmlFor="library-search" className="sr-only">
              {isHi ? "सभी अध्यायों में खोजें" : "Search across all chapters"}
            </label>
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-secondary)]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                id="library-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isHi
                    ? "सभी अध्यायों में खोजें (/) ..."
                    : "Search all chapters (/) e.g. Huygens, Snell, Ohm..."
                }
                className="w-full h-11 pl-9 pr-3 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] text-sm text-[var(--ink-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => void toggleVoiceSearch()}
              aria-pressed={isRecording}
              aria-label={
                isRecording
                  ? isHi
                    ? "रोकें — वॉइस खोज रोकें (M)"
                    : "Stop — Stop voice search (M)"
                  : isHi
                    ? "Mic (M) — आवाज़ से खोजें"
                    : "Mic (M) — Voice search by microphone"
              }
              title={
                isRecording
                  ? isHi
                    ? "रोकें और खोजें (M)"
                    : "Stop & Search (M)"
                  : isHi
                    ? "आवाज़ से खोजें (M)"
                    : "Voice Search (M)"
              }
              aria-keyshortcuts="M"
              className={`h-11 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 border-[1.5px] text-xs font-bold mono-data shrink-0 transition-colors ${
                isRecording
                  ? "bg-[var(--danger-bg)] text-[var(--danger-ink)] border-[var(--danger-border)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-strong)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              {isRecording ? (
                <MicOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Mic className="w-4 h-4" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {isRecording
                  ? isHi
                    ? "रोकें"
                    : "Stop"
                  : isHi
                    ? "माइक (M)"
                    : "Mic (M)"}
              </span>
            </button>
            <button
              type="submit"
              disabled={searching}
              className="h-11 px-4 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90 transition-opacity shrink-0"
            >
              {searching ? "..." : isHi ? "खोजें" : "Search"}
            </button>
          </form>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.epub,.docx,.pptx,.html,.htm,.md,.txt"
            aria-label={
              isHi
                ? "PDF, फ़ोटो/वर्कशीट (PNG, JPG, WEBP), EPUB, DOCX, PPTX, HTML, Markdown या टेक्स्ट फ़ाइल अपलोड करें"
                : "Upload a PDF, photo/worksheet (PNG, JPG, WEBP), EPUB, DOCX, PPTX, HTML, Markdown, or text file"
            }
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFilePick(f);
              e.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-keyshortcuts="U"
            aria-label={
              isHi
                ? "PDF या फ़ोटो अपलोड करें (U)"
                : "Upload PDF or Photo (U)"
            }
            className="h-auto min-h-11 py-2 sm:py-0 px-4 rounded-lg inline-flex items-center justify-center gap-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--ink-primary)] text-[var(--bg-surface)] text-xs font-bold mono-data hover:opacity-90 transition-opacity sm:whitespace-nowrap max-w-full shrink-0"
          >
            <FileUp className="w-4 h-4" aria-hidden="true" />
            <span>{isHi ? "PDF / फ़ोटो खोलें (U)" : "Upload PDF / Photo (U)"}</span>
          </button>
        </section>

        {/* Quick Accessibility Profile Strip (above the book list) */}
        <section
          aria-label={isHi ? "त्वरित पहुँच प्रोफ़ाइल" : "Quick accessibility profile"}
          className="rounded-lg border border-[var(--border-muted)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold mono-data text-[var(--ink-secondary)] shrink-0">
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isHi ? "दृष्टि प्रोफ़ाइल" : "Accessibility Profile"}</span>
          </div>
          <fieldset
            aria-label={isHi ? "दृष्टि प्रोफ़ाइल विकल्प" : "Vision profile options"}
            className="flex flex-wrap items-center gap-1.5 border-0 p-0 m-0 min-w-0"
          >
            {QUICK_PROFILE_ORDER.map((item) => {
              const def = VISION_PROFILES.find((p) => p.id === item.id);
              const selected = !screenReaderMode && item.id === activeVisionProfile;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectVisionProfile(item.id);
                    const wasSrOn = screenReaderMode;
                    if (screenReaderMode && onToggleScreenReaderMode) {
                      onToggleScreenReaderMode();
                    }
                    const msg = isHi
                      ? `दृष्टि प्रोफ़ाइल ${item.labelHi} पर सेट की गई।`
                      : `Vision profile set to ${item.labelEn}.`;
                    if (wasSrOn || !screenReaderMode) {
                      reportStatus(msg, "polite", true);
                    }
                  }}
                  aria-pressed={selected}
                  title={def ? (isHi ? def.conditionHi : def.conditionEn) : undefined}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold mono-data border transition-colors ${
                    selected
                      ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)]"
                  }`}
                >
                  {isHi ? item.labelHi : item.labelEn}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                if (onToggleScreenReaderMode) {
                  const nextOn = !screenReaderMode;
                  onToggleScreenReaderMode();
                  const msg = nextOn
                    ? isHi
                      ? "स्क्रीन-रीडर प्रथम मोड चालू। शॉर्टकट अब Alt+Shift के साथ काम करेंगे।"
                      : "Screen-Reader First mode ON. Shortcuts now use Alt+Shift."
                    : isHi
                      ? "स्क्रीन-रीडर प्रथम मोड बंद। एक-कुंजी शॉर्टकट चालू।"
                      : "Screen-Reader First mode OFF. Single-key shortcuts enabled.";
                  setStatusMsg(msg);
                  announceToScreenReader(msg, "polite");
                  // Never speak over NVDA/JAWS when turning SR-First ON.
                  if (!nextOn) {
                    onSpeak(msg);
                  }
                } else {
                  onSelectVisionProfile("standard");
                  reportStatus(
                    isHi ? "मानक प्रोफ़ाइल चुनी गई।" : "Standard profile selected.",
                    "polite",
                    true,
                  );
                }
              }}
              aria-pressed={screenReaderMode}
              className={`px-3 py-1.5 rounded-full text-xs font-bold mono-data border inline-flex items-center gap-1.5 transition-colors ${
                screenReaderMode
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? "स्क्रीन-रीडर प्रथम" : "Screen-Reader First"}</span>
            </button>
          </fieldset>
        </section>

        {/* Live Multi-Chapter Search Results */}
        {searchHits.length > 0 && (
          <section
            aria-label={isHi ? "खोज परिणाम" : "Search results"}
            className="rounded-lg border-[1.5px] border-[var(--accent)] bg-[var(--bg-surface)] p-4 space-y-2"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold mono-data">
                {isHi ? `खोज परिणाम (${searchHits.length})` : `Search Results (${searchHits.length})`}
              </h2>
              <button
                type="button"
                onClick={() => setSearchHits([])}
                aria-keyshortcuts="Escape"
                className="text-xs underline text-[var(--ink-secondary)]"
              >
                {isHi ? "साफ़ करें" : "Clear"}
              </button>
            </div>
            <ul className="space-y-2">
              {visibleSearchHits.map((hit, idx) => (
                <li key={`${hit.doc_id}-${hit.page_number}-${idx}`}>
                  <button
                    ref={(el) => {
                      searchHitRefs.current[idx] = el;
                    }}
                    type="button"
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() =>
                      hit.doc_id.toLowerCase().endsWith(".pdf")
                        ? onOpenLibraryPdf(hit.doc_id, hit.page_number)
                        : onOpenSearchPage(hit.page_number)
                    }
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                      focusedIdx === idx
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-muted)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    }`}
                  >
                    <div className="text-xs font-bold flex items-center justify-between gap-2">
                      <span>{formatCleanBookTitle(hit.doc_title, catalog)}</span>
                      <span className="mono-data text-[11px] font-normal text-[var(--ink-secondary)] shrink-0">
                        {hit.match_count && hit.match_count > 1
                          ? isHi
                            ? `${hit.match_count} मिलान पृष्ठ · पृ. ${hit.page_number} से`
                            : `${hit.match_count} matching pages · Starts P${hit.page_number}`
                          : isHi
                            ? `पृष्ठ ${hit.page_number}`
                            : `Page ${hit.page_number}`}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] mt-0.5">{hit.snippet}</p>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Unified Accessible Library (Hero Continue Reading + Sectioned 2-Col Grid) */}
        <section aria-label={isHi ? "आपका पुस्तकालय" : "Your library"} className="space-y-6">
          {/* Hero "Continue Reading" Card (Item 1) */}
          {resumeEntry && (
            <div>
              <button
                ref={(el) => {
                  itemRefs.current[resumeEntry.idx] = el;
                }}
                type="button"
                onFocus={() => setFocusedIdx(visibleSearchHits.length + resumeEntry.idx)}
                onClick={() => activateItem(resumeEntry.item)}
                className="w-full text-left p-5 sm:p-6 rounded-lg border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:opacity-95 transition-opacity focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono-data text-xs font-bold px-2 py-0.5 rounded border border-current/40 bg-black/15">
                      1
                    </span>{" "}
                    <span className="text-xs font-bold mono-data uppercase tracking-wider opacity-90">
                      {isHi ? "पढ़ना जारी रखें" : "Continue Reading"}
                    </span>
                  </div>
                  <div className="text-lg sm:text-xl font-bold leading-snug break-words">
                    {resumeEntry.item.cleanTitle}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 max-w-md">
                    <span className="text-xs font-bold mono-data opacity-95 whitespace-nowrap">
                      {resumeEntry.item.meta}
                    </span>
                    <div
                      aria-hidden="true"
                      className="flex-1 min-w-24 h-1.5 rounded-full bg-current/25 overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-current transition-all"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className="inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold mono-data border border-current/40 bg-black/15 shrink-0 self-start sm:self-center whitespace-nowrap"
                >
                  <span>{isHi ? "पढ़ना जारी रखें" : "Resume Reading"}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </button>
            </div>
          )}

          {/* Curated STEM Chapters (2-col grid on desktop, 1-col on narrow / focus profiles) */}
          {sampleEntries.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold mono-data uppercase tracking-wider text-[var(--ink-secondary)]">
                  {isHi ? "प्रमुख ओपनस्टैक्स स्टेम अध्याय" : "Curated OpenStax STEM Chapters"}
                </h2>
                <span className="text-[11px] mono-data text-[var(--ink-secondary)]">
                  {isHi ? "↑/↓ तीर · एंटर खोलें · 1–9 तेज़" : "↑/↓ Arrows · Enter open · 1–9 quick launch"}
                </span>
              </div>
              <ul
                className={
                  singleColumnMode
                    ? "grid grid-cols-1 gap-3.5"
                    : "grid grid-cols-1 md:grid-cols-2 gap-3.5"
                }
              >
                {sampleEntries.map(({ item, idx }) => {
                  const isActive = visibleSearchHits.length + idx === focusedIdx;
                  return (
                    <li key={item.key} className="min-w-0">
                      <button
                        ref={(el) => {
                          itemRefs.current[idx] = el;
                        }}
                        type="button"
                        onFocus={() => setFocusedIdx(visibleSearchHits.length + idx)}
                        onClick={() => activateItem(item)}
                        className={`w-full h-full text-left p-4 rounded-lg border-[1.5px] transition-colors flex flex-col justify-between gap-3 focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] ${
                          isActive
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)]"
                            : "border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 min-w-0">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                aria-hidden="true"
                                className="mono-data text-xs font-bold px-1.5 py-0.5 rounded border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)] shrink-0"
                              >
                                {idx + 1}
                              </span>
                              <span className="font-bold text-sm sm:text-base leading-snug break-words">
                                {item.label}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ink-secondary)]">{item.meta}</p>
                          </div>
                          <Play
                            className="w-4 h-4 text-[var(--accent)] shrink-0 mt-1"
                            aria-hidden="true"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5" aria-hidden="true">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold mono-data border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Recent User Books / Shelf */}
          {shelfEntries.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold mono-data uppercase tracking-wider text-[var(--ink-secondary)]">
                {isHi ? "हालिया पुस्तकें" : "Recent Books"}
              </h2>
              <ul
                className={
                  singleColumnMode
                    ? "grid grid-cols-1 gap-3.5"
                    : "grid grid-cols-1 md:grid-cols-2 gap-3.5"
                }
              >
                {shelfEntries.map(({ item, idx }) => {
                  const isActive = visibleSearchHits.length + idx === focusedIdx;
                  const entryProgress =
                    item.entry.totalPages > 0
                      ? Math.min(100, Math.max(0, Math.round((item.entry.lastPage / item.entry.totalPages) * 100)))
                      : 0;
                  return (
                    <li key={item.key} className="min-w-0">
                      <button
                        ref={(el) => {
                          itemRefs.current[idx] = el;
                        }}
                        type="button"
                        onFocus={() => setFocusedIdx(visibleSearchHits.length + idx)}
                        onClick={() => activateItem(item)}
                        aria-label={`${idx + 1}. ${item.label}. ${item.meta}`}
                        className={`w-full h-full text-left p-4 rounded-lg border-[1.5px] transition-colors flex flex-col justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] ${
                          isActive
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)]"
                            : "border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 min-w-0">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                aria-hidden="true"
                                className="mono-data text-xs font-bold px-1.5 py-0.5 rounded border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)] shrink-0"
                              >
                                {idx + 1}
                              </span>
                              <span className="font-bold text-sm sm:text-base leading-snug break-words">
                                {item.label}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ink-secondary)]">{item.meta}</p>
                          </div>
                          <Play
                            className="w-4 h-4 text-[var(--accent)] shrink-0 mt-1"
                            aria-hidden="true"
                          />
                        </div>
                        <div
                          aria-hidden="true"
                          className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden"
                        >
                          <div
                            className="h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${entryProgress}%` }}
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* Open-License Attribution Footer + Browse All / Upload */}
        <footer
          aria-label={isHi ? "ओपन-लाइसेंस श्रेय और पुस्तकालय" : "Open-license attribution and library"}
          className="rounded-lg border border-[var(--border-muted)] bg-[var(--bg-surface)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-xs mono-data text-[var(--ink-secondary)]">
              OpenStax STEM Collection · Access for free at openstax.org · CC BY-NC-SA 4.0
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {catalog.length > 0 && (
                <button
                  type="button"
                  aria-expanded={showCatalog}
                  onClick={() => setShowCatalog((v) => !v)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] transition-colors"
                >
                  {showCatalog
                    ? isHi
                      ? "छिपाएँ"
                      : "Hide"
                    : isHi
                      ? `सभी देखें (${catalog.length})`
                      : `Browse All (${catalog.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-keyshortcuts="U"
                className="px-3 py-1.5 rounded-lg text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90 transition-opacity"
              >
                {isHi ? "अपलोड (U)" : "Upload PDF (U)"}
              </button>
            </div>
          </div>
          {catalog.length > 0 && showCatalog && (
            <>
              <fieldset
                aria-label={isHi ? "विषय फ़िल्टर" : "Subject filter"}
                className="flex flex-wrap gap-1.5 border-0 p-0 m-0 min-w-0"
              >
                {["All", "Physics", "Chemistry", "Biology", "Math"].map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setSubjectFilter(sub)}
                    aria-pressed={subjectFilter === sub}
                    className={`px-3 py-1 rounded-full text-xs font-bold mono-data border transition-colors ${
                      subjectFilter === sub
                        ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    {sub}
                  </button>
                ))}
              </fieldset>
              <ul className="max-h-72 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1">
                {filteredCatalog.map((item) => {
                  const cleanTitle = formatCleanBookTitle(
                    `${item.class_level} · ${item.subject} — ${item.title}`,
                    catalog,
                  );
                  return (
                    <li key={item.doc_id} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenLibraryPdf(item.doc_id, 1)}
                        className="w-full text-left px-3 py-2 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] flex items-center justify-between gap-2 text-xs transition-colors"
                      >
                        <span className="font-bold truncate">{cleanTitle}</span>
                        <span className="mono-data text-[var(--ink-secondary)] shrink-0">
                          {Math.max(1, Math.round(item.size_kb / 1024))} MB
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </footer>

        {/* Visible error alert / polite status snapshot */}
        {statusMsg && /fail|error|denied|could not|विफल|नहीं मिली|त्रुटि/i.test(statusMsg) ? (
          <div
            role="alert"
            data-library-status="true"
            className="mt-4 p-3 rounded-lg border-[1.5px] border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-bold"
          >
            {statusMsg}
          </div>
        ) : statusMsg ? (
          <span className="sr-only" data-library-status="true">{statusMsg}</span>
        ) : null}
      </main>
    </div>
  );
}
