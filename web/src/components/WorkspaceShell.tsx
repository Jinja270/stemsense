"use client";

import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Contrast,
  FileImage,
  FileText,
  FolderOpen,
  HelpCircle,
  Layers,
  Loader2,
  MessageSquare,
  Search,
  Sun,
  Type,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnalysisProgressCard } from "@/components/AnalysisProgressCard";
import { ClassroomModal } from "@/components/ClassroomModal";
import {
  ClassroomStudentBar,
  type ClassroomStudentBarHandle,
} from "@/components/ClassroomStudentBar";
import { CommandPalette, type PaletteCommand } from "@/components/CommandPalette";
import { DiagramInspectorPanel } from "@/components/DiagramInspectorPanel";
import { ReaderDock } from "@/components/ReaderDock";
import { ReadingMagnifier } from "@/components/ReadingMagnifier";
import { ScreenMaskRuler } from "@/components/ScreenMaskRuler";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import { AskPageDialog, JumpPageDialog, QuizDialog } from "@/components/StudyDialogs";
import { LibraryHub } from "@/components/LibraryHub";
import { AsyncDoubtDialog } from "@/components/classroom/AsyncDoubtDialog";
import { StudentHome, type StudentHomeHandle } from "@/components/classroom/StudentHome";
import { ClassroomMeetBar } from "@/components/classroom/ClassroomMeetBar";
import { TeacherDashboard } from "@/components/classroom/TeacherDashboard";
import { ParitySuiteModal, type ParityTab } from "@/components/ParitySuiteModal";
import {
  type PushedQuiz,
  type RoomRole,
  type RoomState,
  normalizeNodePath,
  normalizeServerBaseUrl,
  sanitizeRoomCode,
} from "@/lib/classroomSync";
import { listJoinedCloudClasses } from "@/lib/cloudSync";
import {
  type CustomQuizRecord,
  fetchProfile,
  getOrCreateClientUuid,
  listClassQuizzes,
  sanitizeClassCode,
  submitClassWork,
  submitQuizAnswers,
} from "@/lib/lmsClient";
import { getSupabaseClient } from "@/lib/supabaseClient";
import {
  type SyncedBlockNarration,
  type SyncedPageBlock,
  type SyncedPageContent,
  useClassroomSync,
} from "@/lib/useClassroomSync";
import { useClassroomAudio } from "@/lib/useClassroomAudio";
import {
  useClassNotesRecorder,
  type UseClassNotesRecorderResult,
} from "@/lib/useClassNotesRecorder";
import { useEdition } from "@/lib/useEdition";
import { openLibraryPdfSession } from "@/lib/parityClient";
import { StudyToolsModal, type StudyToolsTab } from "@/components/StudyToolsModal";
import { TextbookPageView } from "@/components/TextbookPageView";
import { playAlertClip, setAlertAudioEnabled } from "@/lib/alertAudio";
import { registerCloudSyncAlertContext } from "@/lib/cloudSync";
import {
  playEarcon,
  playTourStepSpatialCue,
  setEarconsEnabled,
  sonifyBlock,
} from "@/lib/audioCues";
import {
  buildDiagramGraphFacts,
  buildEquationDrillDownSteps,
  buildSpeechTextForBlock,
  getBlockHeadline,
  getDisplayText,
  getShortChipLabel,
  isAutoPauseBlock,
  isDecorativeBlock,
  isInspectableBlock,
  mapTimingToDisplayWordIndex,
  tokenizeForHighlight,
  type SemanticTreeRow,
} from "@/lib/readingOrder";
import { fetchDemoDocument, SAMPLE_DOCUMENT } from "@/lib/sampleData";
import {
  downloadOfflineStudyPackHtml,
  downloadTactileDiagramSvg,
} from "@/lib/studyPackExport";
import {
  applyAccessibleFont,
  downloadBrailleBrf,
  downloadTeacherReviewTicket,
  loadAccessibleFont,
  loadBookmarks,
  loadBookShelf,
  loadPronunciationMap,
  saveBookmarks,
  savePronunciationMap,
  saveReadingPosition,
  upsertBookShelfEntry,
  type AccessibleFontId,
  type BookmarkEntry,
  type BookShelfEntry,
} from "@/lib/studyTools";
import {
  applyVisionSettingsToDom,
  DEFAULT_VISION_SETTINGS,
  loadVisionSettings,
  saveVisionSettings,
  VISION_PROFILES,
  type LensStyle,
  type VisionProfileId,
  type VisionSettings,
} from "@/lib/visionProfiles";
import {
  createVoiceCommandListener,
  isVoiceCommandsSupported,
  type VoiceCommandAction,
  type VoiceCommandListener,
} from "@/lib/voiceCommands";
import {
  buildPageContext,
  fetchPageTutorNarrations,
  fetchTutorNarration,
} from "@/lib/tutorClient";
import {
  DEFAULT_VOICES,
  fetchTtsVoices,
  getDefaultVoice,
  getFirstSpeechChunk,
  isLocalOfflineVoice,
  prefetchSpeech,
  prefetchSpeechChunks,
  setSpeechPlaybackEnabled,
  splitIntoSpeechChunks,
  stopAllAppAudio,
  UnifiedSpeechController,
} from "@/lib/ttsClient";
import {
  createInitialAnalysisProgress,
  fetchPageWithStreamFallback,
  type AnalysisProgressState,
} from "@/lib/sseClient";
import type {
  DocumentAnalysisResponse,
  LanguageCode,
  StudyLanguageCode,
  NarrationMode,
  NcertSampleInfo,
  PageBlock,
  ReaderViewMode,
  SpeechRate,
  TextScale,
  ThemeMode,
  TtsVoiceInfo,
  TutorNarrationResponse,
  TutorTourStep,
} from "@/types/stemsense";

const TEXT_SCALES: TextScale[] = [100, 115, 130];
const SCALE_PERCENT: Record<TextScale, string> = {
  100: "100%",
  115: "115%",
  130: "130%",
};
const PAGE_CACHE_MAX = 15;
const TUTOR_CACHE_MAX = 20;

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function buildPageEndMessage(
  pageNum: number,
  hasNext: boolean,
  curLang: LanguageCode
): string {
  if (curLang === "hi") {
    return hasNext
      ? `आपने पृष्ठ ${pageNum} पूरा कर लिया। अगले पृष्ठ के लिए 3 या 9 दबाएँ, फिर से समझाने के लिए 2 दबाएँ, या प्रश्न पूछने के लिए 4 दबाएँ।`
      : "आपने अंतिम पृष्ठ पूरा कर लिया। फिर से समझाने के लिए 2 दबाएँ, या प्रश्न पूछने के लिए 4 दबाएँ।";
  }
  return hasNext
    ? `You finished page ${pageNum}. Press 3 or 9 for the next page, 2 to re-explain this page, or 4 to ask a question.`
    : "You finished the last page. Press 2 to re-explain this page, or 4 to ask a question.";
}

function buildTourEndMessage(curLang: LanguageCode): string {
  return curLang === "hi"
    ? "आरेख टूर पूरा हुआ। आगे का पृष्ठ पढ़ने के लिए 3 दबाएँ, या फिर समझने के लिए 2 दबाएँ।"
    : "End of diagram tour. Press 3 to continue reading the page, or 2 to replay this diagram.";
}

function buildFallbackStatusMessage(curLang: LanguageCode): string {
  return curLang === "hi"
    ? "डिवाइस की आवाज़ से वाचन जारी है।"
    : "Using device voice for playback.";
}

function friendlyErrorText(
  raw: string | null | undefined,
  fallbackEn: string,
  fallbackHi: string,
  curLang: LanguageCode
): string {
  const cleaned = (raw ?? "").trim();
  const looksLikeMarkupOrJson =
    !cleaned ||
    cleaned.startsWith("{") ||
    cleaned.startsWith("[") ||
    cleaned.startsWith("<!") ||
    cleaned.startsWith("<html") ||
    /traceback|exception|econnrefused|failed to fetch|networkerror/i.test(cleaned);
  if (looksLikeMarkupOrJson) {
    return curLang === "hi" ? fallbackHi : fallbackEn;
  }
  const singleLine = cleaned.replace(/\s+/g, " ").slice(0, 180);
  return singleLine || (curLang === "hi" ? fallbackHi : fallbackEn);
}

function getTourStepsForBlock(
  block: PageBlock | null,
  note: TutorNarrationResponse | undefined,
  lang: LanguageCode
): TutorTourStep[] {
  if (!block) return [];
  if (note?.tour_steps && note.tour_steps.length > 0) {
    return note.tour_steps;
  }
  if (block.block_type === "equation" && block.equation) {
    return buildEquationDrillDownSteps(block, note?.glossary, lang);
  }
  if (block.block_type !== "diagram" || !block.diagram) {
    return [];
  }
  const d = block.diagram;
  const steps: TutorTourStep[] = [];
  const items: Array<{
    label?: string | null;
    description?: string | null;
    name?: string | null;
    type?: string | null;
    value?: string | null;
  }> = [...(d.nodes || []), ...(d.components || [])];
  for (const item of items) {
    if (steps.length >= 4) break;
    const title = (item.label || item.name || item.type || "").trim();
    if (!title) continue;
    const desc = (item.description || item.value || "").trim();
    const prefix =
      lang === "hi"
        ? steps.length === 0
          ? "शुरुआत करें "
          : "इसके बाद है "
        : steps.length === 0
          ? "Start with "
          : "Next is ";
    steps.push({
      title: title.slice(0, 60),
      narration: desc
        ? lang === "hi"
          ? `${prefix}${title}। ${desc}`
          : `${prefix}${title}. ${desc}`
        : lang === "hi"
          ? `${prefix}${title}।`
          : `${prefix}${title}.`,
    });
  }
  if (steps.length < 5 && d.key_trends && d.key_trends.length > 0) {
    steps.push({
      title: lang === "hi" ? "मुख्य पैटर्न" : "Key pattern",
      narration: d.key_trends[0],
    });
  }
  return steps;
}

function getNumberKeyDigit(code: string, key?: string): number | null {
  if (/^Digit[0-9]$/.test(code)) return Number(code.slice(5));
  if (/^Numpad[0-9]$/.test(code)) return Number(code.slice(6));
  if (key && /^[0-9]$/.test(key)) return Number(key);
  return null;
}

function buildSyncedPageContent(
  docId: string,
  pageNumber: number,
  title: string | null,
  blocks: PageBlock[],
  tutorNotes: Record<string, TutorNarrationResponse>
): SyncedPageContent {
  const serializedBlocks: SyncedPageBlock[] = blocks.map((blk) => {
    const note = tutorNotes[blk.block_id];
    const lightCrop = blk.source_crop
      ? {
          region_id: blk.source_crop.region_id,
          page_number: blk.source_crop.page_number,
          block_type: blk.source_crop.block_type,
          bbox: blk.source_crop.bbox,
          image_width: blk.source_crop.image_width,
          image_height: blk.source_crop.image_height,
          caption_text: blk.source_crop.caption_text,
          crop_url: blk.source_crop.crop_url,
          order_index: blk.source_crop.order_index,
          text_hint: blk.source_crop.text_hint ?? null,
        }
      : null;
    return {
      block_id: blk.block_id,
      page_number: blk.page_number,
      order_index: blk.order_index,
      block_type: blk.block_type,
      text_en: blk.text_en ?? null,
      text_hi: blk.text_hi ?? null,
      explanation: note?.narration ?? null,
      diagram_summary: blk.diagram
        ? blk.diagram.summary_en || blk.diagram.summary_hi || null
        : null,
      diagram: blk.diagram
        ? (blk.diagram as unknown as Record<string, unknown>)
        : null,
      equation: blk.equation
        ? (blk.equation as unknown as Record<string, unknown>)
        : null,
      table: blk.table
        ? (blk.table as unknown as Record<string, unknown>)
        : null,
      verification: blk.verification
        ? (blk.verification as unknown as Record<string, unknown>)
        : null,
      source_crop: lightCrop,
    };
  });

  const narrations: Record<string, SyncedBlockNarration> = {};
  for (const [bid, note] of Object.entries(tutorNotes)) {
    if (!note || !note.narration) continue;
    narrations[bid] = {
      narration: note.narration,
      key_concept: note.key_concept || "",
      glossary: Array.isArray(note.glossary) ? note.glossary : [],
      tour_steps: Array.isArray(note.tour_steps)
        ? note.tour_steps.map((s) => ({ title: s.title, narration: s.narration }))
        : undefined,
      lang: note.lang,
      style: note.style,
      model: note.model,
      fallback: note.fallback,
      skipped: note.skipped,
    };
  }

  return {
    doc_id: docId,
    page_number: pageNumber,
    title,
    blocks: serializedBlocks,
    narrations,
  };
}

function applySyncedNarrationsToTutorNotes(
  snapshot: SyncedPageContent,
  fallbackLang: StudyLanguageCode
): Record<string, TutorNarrationResponse> {
  const out: Record<string, TutorNarrationResponse> = {};
  const narrations = snapshot.narrations ?? {};
  for (const [bid, n] of Object.entries(narrations)) {
    if (!n || !n.narration) continue;
    const style =
      n.style === "brief" || n.style === "deep" ? n.style : "teach";
    out[bid] = {
      cache_key: `synced:${snapshot.doc_id}:${snapshot.page_number}:${bid}`,
      narration: n.narration,
      key_concept: n.key_concept ?? "",
      glossary: Array.isArray(n.glossary) ? n.glossary : [],
      tour_steps: Array.isArray(n.tour_steps)
        ? n.tour_steps.map((s) => ({ title: s.title, narration: s.narration }))
        : undefined,
      model: n.model ?? "teacher-sync",
      lang: (n.lang as StudyLanguageCode) || fallbackLang,
      style,
      cached: true,
      fallback: Boolean(n.fallback),
      skipped: Boolean(n.skipped),
    };
  }
  // Ensure block-level explanation fallback also appears if narrations map omitted it
  for (const blk of snapshot.blocks ?? []) {
    if (!out[blk.block_id] && blk.explanation) {
      out[blk.block_id] = {
        cache_key: `synced:${snapshot.doc_id}:${snapshot.page_number}:${blk.block_id}`,
        narration: blk.explanation,
        key_concept: "",
        glossary: [],
        model: "teacher-sync",
        lang: fallbackLang,
        style: "teach",
        cached: true,
        fallback: false,
        skipped: false,
      };
    }
  }
  return out;
}

function mergeSyncedPageBlocks(
  localBlocks: PageBlock[],
  syncedBlocks: SyncedPageBlock[],
  pageNumber: number
): PageBlock[] {
  const localById = new Map(localBlocks.map((b) => [b.block_id, b]));
  return syncedBlocks
    .map((s, idx): PageBlock => {
      const local = localById.get(s.block_id);
      const blockTypeRaw = s.block_type ?? local?.block_type ?? "text";
      const blockType =
        blockTypeRaw === "equation" ||
        blockTypeRaw === "diagram" ||
        blockTypeRaw === "table"
          ? blockTypeRaw
          : "text";
      const mergedDiagram = s.diagram
        ? ({
            ...(local?.diagram ?? {}),
            ...s.diagram,
            ...(s.diagram_summary && !(s.diagram as Record<string, unknown>).summary_en
              ? { summary_en: s.diagram_summary }
              : {}),
          } as unknown as PageBlock["diagram"])
        : (local?.diagram ?? null);
      const mergedEquation = s.equation
        ? ({ ...(local?.equation ?? {}), ...s.equation } as unknown as PageBlock["equation"])
        : (local?.equation ?? null);
      const mergedTable = s.table
        ? ({ ...(local?.table ?? {}), ...s.table } as unknown as PageBlock["table"])
        : (local?.table ?? null);
      const mergedVerification = s.verification
        ? ({
            ...(local?.verification ?? {}),
            ...s.verification,
          } as unknown as PageBlock["verification"])
        : (local?.verification ?? null);
      const mergedCrop =
        local?.source_crop && local.block_type === blockType
          ? local.source_crop
          : s.source_crop
            ? ({
                image_path: "",
                image_base64: null,
                crop_url: null,
                caption_text: null,
                region_id: s.block_id,
                page_number: s.page_number ?? pageNumber,
                block_type: blockType,
                bbox: { x1: 0, y1: 0, x2: 0, y2: 0 },
                image_width: 0,
                image_height: 0,
                order_index: s.order_index ?? idx,
                ...s.source_crop,
              } as unknown as PageBlock["source_crop"])
            : null;
      return {
        block_id: s.block_id,
        page_number: s.page_number ?? local?.page_number ?? pageNumber,
        order_index: s.order_index ?? local?.order_index ?? idx,
        block_type: blockType,
        source_crop: mergedCrop,
        text_en: typeof s.text_en === "string" ? s.text_en : (local?.text_en ?? null),
        text_hi: typeof s.text_hi === "string" ? s.text_hi : (local?.text_hi ?? null),
        diagram: mergedDiagram,
        table: mergedTable,
        equation: mergedEquation,
        verification: mergedVerification,
      };
    })
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
}

export function WorkspaceShell() {
  const editionInfo = useEdition();
  const isTeacherEdition = editionInfo.edition === "teacher";
  const isTeacherEditionRef = useRef(isTeacherEdition);
  isTeacherEditionRef.current = isTeacherEdition;
  useEffect(() => {
    if (editionInfo.edition === "teacher") {
      setAlertAudioEnabled(false);
      setEarconsEnabled(false);
      setSpeechPlaybackEnabled(false);
    } else if (editionInfo.isResolved) {
      setAlertAudioEnabled(true);
      setSpeechPlaybackEnabled(true);
    }
    if (typeof document === "undefined") return;
    if (editionInfo.edition === "teacher") {
      document.title = "STEMSense Teacher — Classroom Console";
    } else if (editionInfo.edition === "student") {
      document.title = "STEMSense Student — Accessible STEM Reader";
    } else {
      document.title = "STEMSense — Interactive Textbook Reader & Diagram Explorer";
    }
  }, [editionInfo.edition, editionInfo.isResolved]);

  const [doc, setDoc] = useState<DocumentAnalysisResponse>(SAMPLE_DOCUMENT);
  const [pageIdx, setPageIdx] = useState(0);
  const [viewMode, setViewMode] = useState<ReaderViewMode>("reading");
  const [lang, setLang] = useState<LanguageCode>("en");
  const [theme, setTheme] = useState<ThemeMode>("paper");
  const [textScale, setTextScale] = useState<TextScale>(100);
  const [visionSettings, setVisionSettings] = useState<VisionSettings>(DEFAULT_VISION_SETTINGS);
  const visionHydratedRef = useRef(false);
  const [fontId, setFontId] = useState<AccessibleFontId>("default");
  const [readingRuler, setReadingRuler] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);
  const [pronunciationMap, setPronunciationMap] = useState<Record<string, string>>({});
  const [bookShelf, setBookShelf] = useState<BookShelfEntry[]>([]);
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  const [studyToolsOpen, setStudyToolsOpen] = useState(false);
  const [appScreen, setAppScreen] = useState<"library" | "reader">("library");
  const [syncDocKey, setSyncDocKey] = useState<string>("demo");
  const syncDocKeyRef = useRef<string>("demo");
  syncDocKeyRef.current = syncDocKey;
  const loadedDocKeyRef = useRef<string>("demo");
  const pendingDocSwitchRef = useRef<string | null>(null);
  const [mathTreeState, setMathTreeState] = useState<{
    equationId: string | null;
    nodePath: string | null;
  }>({ equationId: null, nodePath: null });
  const [externalMathSync, setExternalMathSync] = useState<{
    equationId: string | null;
    nodePath: string | null;
    tick: number;
  }>({ equationId: null, nodePath: null, tick: 0 });
  const [pushedQuizForDialog, setPushedQuizForDialog] = useState<PushedQuiz | null>(null);
  const pendingSyncedPageRef = useRef<number | null>(null);
  const pendingSyncedFigureRef = useRef<string | null>(null);
  const pendingSyncedTourStepRef = useRef<number | null>(null);
  const [parityOpen, setParityOpen] = useState(false);
  const [parityTab, setParityTab] = useState<ParityTab>("math");
  const [studyToolsTab, setStudyToolsTab] = useState<StudyToolsTab>("bookmarks");
  const [isExportingAudio, setIsExportingAudio] = useState(false);
  const [sonifyTrigger, setSonifyTrigger] = useState(0);
  const [voiceCmdsOn, setVoiceCmdsOn] = useState(false);
  const voiceCmdsHydratedRef = useRef(false);
  const shouldPauseVoiceRef = useRef(false);
  const isStudentHomeActiveRef = useRef(false);
  const studentHomeRef = useRef<StudentHomeHandle | null>(null);
  const classroomBarRef = useRef<ClassroomStudentBarHandle | null>(null);
  const [bgLiveRoom, setBgLiveRoom] = useState<{
    className: string;
    roomCode: string;
    serverUrl: string | null;
  } | null>(null);
  const bgLiveRoomRef = useRef<{
    className: string;
    roomCode: string;
    serverUrl: string | null;
  } | null>(null);
  bgLiveRoomRef.current = bgLiveRoom;
  const announcedBgLiveRoomsRef = useRef<Set<string>>(new Set());
  const prevPushedQuizIdRef = useRef<string | null>(null);
  const prevMicAllowedRef = useRef(false);
  const voiceListenerRef = useRef<VoiceCommandListener | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("stemsense.voice_cmds.v1");
      if (raw === "true" || raw === "1") {
        setVoiceCmdsOn(true);
      }
    } catch {
      // ignore storage errors
    } finally {
      voiceCmdsHydratedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!voiceCmdsHydratedRef.current) return;
    try {
      window.localStorage.setItem("stemsense.voice_cmds.v1", voiceCmdsOn ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [voiceCmdsOn]);

  // Audio & TTS state
  const [studyLang, setStudyLang] = useState<StudyLanguageCode>("en");
  const studyLangRef = useRef<StudyLanguageCode>("en");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("stemsense.study_lang.v1") as StudyLanguageCode | null;
      if (saved && ["en", "hi", "ta", "te", "ml", "bn", "mr", "kn"].includes(saved)) {
        setStudyLang(saved);
        studyLangRef.current = saved;
      }
    } catch {
      // ignore storage errors
    }
  }, []);
  const [voices, setVoices] = useState<TtsVoiceInfo[]>(DEFAULT_VOICES);
  const [selectedVoice, setSelectedVoice] = useState<string>(getDefaultVoice("en", DEFAULT_VOICES));
  const [rate, setRate] = useState<SpeechRate>(1.0);
  const [narrationMode, setNarrationMode] = useState<NarrationMode>("teach");
  const [tutorNotes, setTutorNotes] = useState<Record<string, TutorNarrationResponse>>({});
  const [isPreparingTutorPage, setIsPreparingTutorPage] = useState(false);
  const [isGeneratingTutor, setIsGeneratingTutor] = useState(false);
  const [autoPauseDiagrams, setAutoPauseDiagrams] = useState(false);
  const [activeTourBlockId, setActiveTourBlockId] = useState<string | null>(null);
  const [activeTourStepIndex, setActiveTourStepIndex] = useState(-1);
  const [tourCompleteBlockId, setTourCompleteBlockId] = useState<string | null>(null);
  const [pageComplete, setPageComplete] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [audioMode, setAudioMode] = useState<"idle" | "neural" | "browser">("idle");
  const [pausedAtDiagram, setPausedAtDiagram] = useState(false);
  const [isSpeakingNode, setIsSpeakingNode] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Ready. Press Space or 5 to read aloud, 1/2/3 to move, and 0 to hear all number keys."
  );

  // Sync status & validation error messages to the persistent NVDA/JAWS live announcer
  const lastAnnouncedStatusRef = useRef<string>("");
  useEffect(() => {
    const clean = statusMessage.trim();
    if (!clean || clean === lastAnnouncedStatusRef.current) return;
    lastAnnouncedStatusRef.current = clean;
    announceToScreenReader(clean, "polite");
  }, [statusMessage]);

  // Reading cursor state
  const [activeBlockId, setActiveBlockId] = useState<string | null>(
    SAMPLE_DOCUMENT.pages[0]?.blocks[0]?.block_id ?? null
  );
  const [inspectedBlockId, setInspectedBlockId] = useState<string | null>(
    SAMPLE_DOCUMENT.pages[0]?.blocks.find(isInspectableBlock)?.block_id ?? null
  );
  const [activeWordIndex, setActiveWordIndex] = useState(-1);
  const [activeSentenceIndex, setActiveSentenceIndex] = useState(-1);
  const [inspectorFocusTrigger, setInspectorFocusTrigger] = useState(0);

  // Upload / Samples / Loading / Errors
  const [samples, setSamples] = useState<NcertSampleInfo[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadPageNumber, setUploadPageNumber] = useState<string>("1");
  const [bookSession, setBookSession] = useState<{
    sessionId: string;
    filename: string;
    totalPages: number;
    currentPage: number;
  } | null>(null);
  const [pageJumpInput, setPageJumpInput] = useState<string>("1");
  const [isPrefetchingPage, setIsPrefetchingPage] = useState(false);
  const [failedPageRequest, setFailedPageRequest] = useState<{
    sessionId: string;
    filename: string;
    totalPages: number;
    targetPage: number;
  } | null>(null);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgressState | null>(null);
  const [pendingDocTitle, setPendingDocTitle] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [paletteMode, setPaletteMode] = useState<"closed" | "commands" | "help">("closed");
  const [askOpen, setAskOpen] = useState(false);
  const [quizOpen, setQuizOpen] = useState(false);
  const [jumpPageOpen, setJumpPageOpen] = useState(false);
  const [magnifierOpen, setMagnifierOpen] = useState(false);
  const [earconsOn, setEarconsOn] = useState(true);
  useEffect(() => {
    setEarconsEnabled(isTeacherEdition ? false : earconsOn);
  }, [isTeacherEdition, earconsOn]);
  const [numberShortcutsOn, setNumberShortcutsOn] = useState(true);

  const controllerRef = useRef<UnifiedSpeechController | null>(null);
  const prefetchedBlockKeyRef = useRef<string>("");
  const continuousRef = useRef(false);
  const playRequestIdRef = useRef(0);
  const pageLoadSeqRef = useRef(0);
  const block1PrefetchedSeqRef = useRef(-1);
  const pageLoadAbortRef = useRef<AbortController | null>(null);
  const pageCacheRef = useRef<Map<string, DocumentAnalysisResponse>>(new Map());
  const prefetchedTutorNotesRef = useRef<Map<string, Record<string, TutorNarrationResponse>>>(
    new Map()
  );
  const classroomRoleRef = useRef<RoomRole | null>(null);
  const classroomRoomCodeRef = useRef<string | null>(null);
  const getSyncedPageContentRef = useRef<
    ((docId: string | null | undefined, pageNumber: number | null | undefined) => SyncedPageContent | null) | null
  >(null);
  const [isStudentInLiveRoom, setIsStudentInLiveRoom] = useState(false);
  const [activeTeacherServerUrl, setActiveTeacherServerUrl] = useState<string | null>(null);
  const activeTeacherServerUrlRef = useRef<string | null>(null);
  activeTeacherServerUrlRef.current = activeTeacherServerUrl;
  const studentDisplayNameRef = useRef<string>("Student");
  const [savedQuizzes, setSavedQuizzes] = useState<CustomQuizRecord[]>([]);
  const importedLoadedRef = useRef(false);
  const syncedPageSnapshotsRef = useRef<Map<string, SyncedPageContent>>(new Map());
  const lastAppliedSyncedSigRef = useRef<string>("");
  const applySyncedSnapshotToStudentRef = useRef<((snapshot: SyncedPageContent) => void) | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const prefetchPollTimerRef = useRef<number | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const ttsWarmAbortRef = useRef<AbortController | null>(null);
  const pendingTimersRef = useRef<Set<number>>(new Set());
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const uploadBtnRef = useRef<HTMLButtonElement | null>(null);
  const samplesBtnRef = useRef<HTMLButtonElement | null>(null);
  const lensBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const uploadPopoverRef = useRef<HTMLDivElement | null>(null);
  const samplesPopoverRef = useRef<HTMLDivElement | null>(null);
  const uploadStartInputRef = useRef<HTMLInputElement | null>(null);
  const samplesCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentPage = doc.pages[pageIdx] ?? doc.pages[0];
  const rawBlocks = useMemo(() => currentPage?.blocks ?? [], [currentPage]);
  const blocks = useMemo(() => rawBlocks.filter((b) => !isDecorativeBlock(b)), [rawBlocks]);
  const pageContext = useMemo(() => buildPageContext(blocks), [blocks]);
  const inspectableBlocks = useMemo(() => blocks.filter(isInspectableBlock), [blocks]);

  const chipLabelMap = useMemo(() => {
    const counts = new Map<string, number>();
    const bases = inspectableBlocks.map((item) => getShortChipLabel(item, lang));
    for (const base of bases) {
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    const result = new Map<string, string>();
    inspectableBlocks.forEach((item, idx) => {
      const base = bases[idx];
      const total = counts.get(base) ?? 1;
      if (total > 1) {
        const rank = (seen.get(base) ?? 0) + 1;
        seen.set(base, rank);
        result.set(item.block_id, `${base} (${rank})`);
      } else {
        result.set(item.block_id, base);
      }
    });
    return result;
  }, [inspectableBlocks, lang]);

  const activeBlockIndex = useMemo(() => {
    if (!activeBlockId) return 0;
    const idx = blocks.findIndex((b) => b.block_id === activeBlockId);
    return idx >= 0 ? idx : 0;
  }, [blocks, activeBlockId]);

  const inspectedBlock = useMemo(() => {
    if (inspectedBlockId) {
      const found = blocks.find((b) => b.block_id === inspectedBlockId);
      if (found) return found;
    }
    return inspectableBlocks[0] ?? null;
  }, [blocks, inspectedBlockId, inspectableBlocks]);

  // Keep refs fresh for async callbacks and keyboard handler
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const langRef = useRef(lang);
  langRef.current = lang;
  const voicesRef = useRef(voices);
  voicesRef.current = voices;
  const voiceRef = useRef(selectedVoice);
  voiceRef.current = selectedVoice;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const autoPauseRef = useRef(autoPauseDiagrams);
  autoPauseRef.current = autoPauseDiagrams;
  const narrationModeRef = useRef(narrationMode);
  narrationModeRef.current = narrationMode;
  const tutorNotesRef = useRef(tutorNotes);
  tutorNotesRef.current = tutorNotes;
  const pageContextRef = useRef(pageContext);
  pageContextRef.current = pageContext;
  const activeBlockIndexRef = useRef(activeBlockIndex);
  activeBlockIndexRef.current = activeBlockIndex;
  const bookSessionRef = useRef(bookSession);
  bookSessionRef.current = bookSession;
  const activeTourStepIndexRef = useRef(-1);
  activeTourStepIndexRef.current = activeTourStepIndex;
  const activeTourBlockIdRef = useRef<string | null>(null);
  activeTourBlockIdRef.current = activeTourBlockId;
  const tourCompleteBlockIdRef = useRef<string | null>(null);
  tourCompleteBlockIdRef.current = tourCompleteBlockId;
  const pageCompleteRef = useRef(false);
  pageCompleteRef.current = pageComplete;
  const docRef = useRef(doc);
  docRef.current = doc;
  const pageIdxRef = useRef(pageIdx);
  pageIdxRef.current = pageIdx;
  const magnifierOpenRef = useRef(magnifierOpen);
  magnifierOpenRef.current = magnifierOpen;
  const numberShortcutsOnRef = useRef(numberShortcutsOn);
  numberShortcutsOnRef.current = numberShortcutsOn;
  const screenReaderModeRef = useRef(visionSettings.screenReaderMode);
  screenReaderModeRef.current = visionSettings.screenReaderMode;
  const visionSettingsRef = useRef(visionSettings);
  visionSettingsRef.current = visionSettings;
  const appScreenRef = useRef(appScreen);
  appScreenRef.current = appScreen;

  // Contain NVDA Browse Mode & JAWS Virtual Cursor inside any open modal dialog
  const anyModalOpen =
    askOpen ||
    quizOpen ||
    jumpPageOpen ||
    paletteMode !== "closed" ||
    parityOpen ||
    studyToolsOpen ||
    uploadOpen ||
    samplesOpen;
  useBackgroundInert(anyModalOpen);

  useEffect(() => {
    if (!errorMessage) return;
    if (!screenReaderModeRef.current) {
      speakAnnouncementRef.current(errorMessage);
    } else {
      announceToScreenReader(errorMessage, "assertive");
    }
  }, [errorMessage]);

  const prevOfflineErrorRef = useRef(false);
  useEffect(() => {
    const isOffline = Boolean(editionInfo.offlineError);
    if (isOffline && !prevOfflineErrorRef.current && editionInfo.edition === "student") {
      playAlertClip("sync_dropped", langRef.current, {
        earcon: "error",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
    prevOfflineErrorRef.current = isOffline;
  }, [editionInfo.edition, editionInfo.offlineError]);
  const pausedAtDiagramRef = useRef(pausedAtDiagram);
  pausedAtDiagramRef.current = pausedAtDiagram;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const isSynthesizingRef = useRef(isSynthesizing);
  isSynthesizingRef.current = isSynthesizing;
  const loadBookPageRef = useRef<
    (sessionId: string, filename: string, totalPages: number, targetPage: number) => Promise<void>
  >(async () => {});

  const scheduleTimer = useCallback((fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      pendingTimersRef.current.delete(id);
      fn();
    }, ms);
    pendingTimersRef.current.add(id);
    return id;
  }, []);

  const captureFocus = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      lastFocusRef.current = active;
    } else {
      lastFocusRef.current = null;
    }
  }, []);

  const restoreFocus = useCallback(
    (fallback?: HTMLElement | null) => {
      const target = lastFocusRef.current;
      lastFocusRef.current = null;
      const applyFocus = (attempt: number) => {
        const candidate =
          target && document.body.contains(target)
            ? target
            : fallback && document.body.contains(fallback)
              ? fallback
              : (document.getElementById("reader-main") as HTMLElement | null);
        if (!candidate) return;
        if (candidate.closest("[inert]") && attempt < 4) {
          scheduleTimer(() => applyFocus(attempt + 1), 16);
          return;
        }
        candidate.focus({ preventScroll: true });
      };
      scheduleTimer(() => applyFocus(0), 0);
    },
    [scheduleTimer]
  );

  // Initialize speech controller once and focus #reader-main only if focus is still on document.body
  // (Skip initial mount focus steal on StudentHome so Tab visits Skip -> SR First -> Voice -> Commands -> Shortcuts.)
  useEffect(() => {
    controllerRef.current = new UnifiedSpeechController();
    const timers = pendingTimersRef.current;
    const focusTimer = scheduleTimer(() => {
      if (isStudentHomeActiveRef.current) return;
      if (document.activeElement === document.body) {
        const main = document.getElementById("reader-main") as HTMLElement | null;
        main?.focus({ preventScroll: true });
      }
    }, 60);
    return () => {
      window.clearTimeout(focusTimer);
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
      controllerRef.current?.stop();
    };
  }, [scheduleTimer]);

  const pickDefaultInspected = (blks: PageBlock[]): string | null => {
    const firstDiagram = blks.find((b) => b.block_type === "diagram");
    if (firstDiagram) return firstDiagram.block_id;
    return blks.find(isInspectableBlock)?.block_id ?? null;
  };

  // Load real demo JSON, TTS voices, and NCERT samples on mount
  useEffect(() => {
    let cancelled = false;
    const samplesAbort = new AbortController();
    const hasImportedParam =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("imported");

    if (!hasImportedParam && !importedLoadedRef.current) {
      void fetchDemoDocument().then(({ doc: loaded }) => {
        if (cancelled || importedLoadedRef.current || pendingDocSwitchRef.current || syncDocKeyRef.current !== "demo") return;
        loadedDocKeyRef.current = "demo";
        setDoc(loaded);
        const startPageIdx =
          loaded.session_id === "demo-leph202-wave-optics" && loaded.pages.length >= 3 ? 2 : 0;
        setPageIdx(startPageIdx);
        const loadedPage = loaded.pages[startPageIdx] ?? loaded.pages[0];
        const firstBlocks = (loadedPage?.blocks ?? []).filter((b) => !isDecorativeBlock(b));
        setActiveBlockId(firstBlocks[0]?.block_id ?? null);
        setInspectedBlockId(pickDefaultInspected(firstBlocks));
        const pgNum = loadedPage?.page_number ?? startPageIdx + 1;
        const curLang = langRef.current;
        setStatusMessage(
          curLang === "hi"
            ? `${loaded.filename} तैयार (पृष्ठ ${pgNum}, ${firstBlocks.length} अनुभाग)। पढ़ने के लिए Space या 5 दबाएँ, सभी नंबर कुंजियों के लिए 0 दबाएँ।`
            : `Ready: ${loaded.filename}, page ${pgNum} (${firstBlocks.length} sections). Press Space or 5 to read, 1/2/3 to move, and 0 for help.`
        );
        // Attach lazy 19-page backend session for default Wave Optics PDF while keeping cached P1-P4 instant
        if (loaded.session_id === "demo-leph202-wave-optics") {
          void fetch("/api/v1/sessions/demo/leph202", {
            method: "POST",
            signal: samplesAbort.signal,
          })
            .then((res) => (res.ok ? res.json() : null))
            .then((meta: { session_id?: string; filename?: string; total_pages?: number } | null) => {
              if (cancelled || importedLoadedRef.current || pendingDocSwitchRef.current || syncDocKeyRef.current !== "demo" || !meta?.session_id || !meta.total_pages) return;
              if (docRef.current.session_id !== "demo-leph202-wave-optics") return;
              const sid = meta.session_id;
              const fname = meta.filename || loaded.filename;
              const total = meta.total_pages;
              for (const pg of loaded.pages) {
                const singlePageDoc: DocumentAnalysisResponse = {
                  ...loaded,
                  session_id: sid,
                  filename: fname,
                  page_count: total,
                  pages: [pg],
                };
                setBoundedMap(pageCacheRef.current, `${sid}:${pg.page_number}`, singlePageDoc, PAGE_CACHE_MAX);
              }
              setDoc((prev) =>
                prev.session_id === "demo-leph202-wave-optics"
                  ? { ...prev, page_count: total }
                  : prev
              );
              setBookSession((prev) =>
                prev ? prev : { sessionId: sid, filename: fname, totalPages: total, currentPage: pgNum }
              );
              setPageJumpInput(String(pgNum));
            })
            .catch(() => {
              // Keep instant 4-page offline demo if backend is unavailable
            });
        }
      });
    }

    void fetchTtsVoices().then((list) => {
      if (cancelled) return;
      setVoices(list);
      voicesRef.current = list;
      const defaultVoice = getDefaultVoice(langRef.current, list);
      voiceRef.current = defaultVoice;
      setSelectedVoice(defaultVoice);
    });

    return () => {
      cancelled = true;
      samplesAbort.abort();
    };
  }, []);

  // Fetch curated OpenStax/NCERT samples with short retries so Library Hub recovers
  // automatically if :3000 loads slightly before :8000 or returns to Library with an empty list.
  useEffect(() => {
    if (samples.length > 0) return;
    let cancelled = false;
    const ctrl = new AbortController();
    let retryTimer: number | null = null;
    const retryDelays = [800, 1500, 2500, 4000];

    const loadSamples = async (attempt: number) => {
      try {
        const res = await fetch("/api/v1/samples", { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        const list = Array.isArray(data)
          ? data
          : Array.isArray(data?.samples)
            ? data.samples
            : [];
        if (list.length > 0) {
          setSamples(list as NcertSampleInfo[]);
          return;
        }
      } catch {
        if (cancelled) return;
      }
      if (attempt < retryDelays.length && !cancelled) {
        retryTimer = window.setTimeout(() => {
          void loadSamples(attempt + 1);
        }, retryDelays[attempt]);
      }
    };

    void loadSamples(0);
    return () => {
      cancelled = true;
      ctrl.abort();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [appScreen, samples.length]);

  // Hydrate persisted Vision Profile & Study Tools settings once on mount
  useEffect(() => {
    const saved = loadVisionSettings();
    visionHydratedRef.current = true;
    setVisionSettings(saved);
    setTheme(saved.theme);
    applyVisionSettingsToDom(saved);

    const savedFont = loadAccessibleFont();
    setFontId(savedFont);
    applyAccessibleFont(savedFont);

    setBookmarks(loadBookmarks());
    setPronunciationMap(loadPronunciationMap());
    setBookShelf(loadBookShelf());
  }, []);

  // Auto-save reading position & update Book Shelf
  useEffect(() => {
    const pgNum = bookSession?.currentPage ?? currentPage?.page_number ?? pageIdx + 1;
    const total = bookSession?.totalPages ?? doc.page_count ?? doc.pages.length;
    if (!doc.filename || doc.session_id === SAMPLE_DOCUMENT.session_id) return;
    const docKey = doc.filename.toLowerCase();
    saveReadingPosition({
      docKey,
      filename: doc.filename,
      pageNumber: pgNum,
      blockId: activeBlockId || "",
      updatedAt: Date.now(),
    });
    const nextShelf = upsertBookShelfEntry({
      docKey,
      sessionId: bookSession?.sessionId ?? doc.session_id,
      filename: doc.filename,
      totalPages: total,
      lastPage: pgNum,
      lastOpenedAt: Date.now(),
      source: doc.session_id.startsWith("demo-") ? "demo" : bookSession ? "upload" : "sample",
    });
    setBookShelf(nextShelf);
  }, [activeBlockId, bookSession, currentPage?.page_number, doc.filename, doc.page_count, doc.pages.length, doc.session_id, pageIdx]);

  // Sync theme, text scale (percentage preserves browser zoom preference), and document lang
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.fontSize = SCALE_PERCENT[textScale];
  }, [textScale]);

  useEffect(() => {
    if (!visionHydratedRef.current) return;
    applyVisionSettingsToDom(visionSettings);
    saveVisionSettings(visionSettings);
  }, [visionSettings]);

  const applyVisionProfile = useCallback((id: VisionProfileId) => {
    const found = VISION_PROFILES.find((p) => p.id === id);
    if (!found) return;
    setVisionSettings((prev) => {
      const next: VisionSettings = {
        ...prev,
        profile: id,
        ...found.settings,
      };
      setTheme(next.theme);
      applyVisionSettingsToDom(next);
      saveVisionSettings(next);
      return next;
    });
    if (found.settings.lensStyle === "off") {
      setMagnifierOpen(false);
      magnifierOpenRef.current = false;
    } else if (found.settings.lensStyle === "band") {
      setMagnifierOpen(true);
      magnifierOpenRef.current = true;
    }
    if (found.preferredFont) {
      applyAccessibleFont(found.preferredFont);
    }
    if (found.autoRuler) {
      setReadingRuler(true);
    }
    if (id === "dyslexia") {
      setNarrationMode("teach");
    }
    const label = langRef.current === "hi" ? found.labelHi : found.labelEn;
    setStatusMessage(
      langRef.current === "hi"
        ? `विज़न प्रोफ़ाइल लागू: ${label}।`
        : `Vision profile applied: ${label}.`
    );
  }, []);

  const updateVisionSetting = useCallback((patch: Partial<VisionSettings>) => {
    setVisionSettings((prev) => {
      const next: VisionSettings = { ...prev, ...patch };
      if (patch.theme) setTheme(patch.theme);
      applyVisionSettingsToDom(next);
      saveVisionSettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === "hi" ? "hi" : "en";
  }, [lang]);

  // Automatically prepare simplified teacher text for readable blocks when Teach: AI is ON
  useEffect(() => {
    if (appScreen !== "reader" || narrationMode !== "teach" || blocks.length === 0) {
      setIsPreparingTutorPage(false);
      return;
    }
    const activePageNum = currentPage?.page_number ?? 0;
    const activeDocKey = syncDocKeyRef.current || doc.filename || "demo";
    const syncedSnap =
      classroomRoleRef.current === "student"
        ? syncedPageSnapshotsRef.current.get(`${activeDocKey}::${activePageNum}`)
        : undefined;
    if (syncedSnap) {
      const syncedNotes = applySyncedNarrationsToTutorNotes(syncedSnap, lang);
      if (Object.keys(syncedNotes).length > 0) {
        const tutorKey = `${doc.session_id}:${activePageNum}:${lang}`;
        setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, syncedNotes, TUTOR_CACHE_MAX);
        setTutorNotes(syncedNotes);
        setIsPreparingTutorPage(false);
        return;
      }
    }
    const tutorKey = `${doc.session_id}:${activePageNum}:${lang}`;
    const prefetched = prefetchedTutorNotesRef.current.get(tutorKey);
    if (prefetched && Object.keys(prefetched).length > 0) {
      setTutorNotes(prefetched);
      setIsPreparingTutorPage(false);
      return;
    }
    let cancelled = false;
    setIsPreparingTutorPage(true);
    setTutorNotes({});
    void fetchPageTutorNarrations(blocks, lang, "teach")
      .then((items) => {
        if (cancelled) return;
        setTutorNotes(items);
        if (Object.keys(items).length > 0) {
          setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, items, TUTOR_CACHE_MAX);
        }
      })
      .finally(() => {
        if (!cancelled) setIsPreparingTutorPage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [appScreen, doc.session_id, doc.filename, currentPage?.page_number, lang, narrationMode, blocks]);

  // Sequential sentence-chunk TTS pre-warming (matches TtsAudioController cache keys,
  // avoids ONNX contention, and prioritizes the first chunks of upcoming blocks).
  useEffect(() => {
    if (!editionInfo.isResolved || isTeacherEdition || isStudentInLiveRoom || appScreen !== "reader") return;
    if (visionSettings.screenReaderMode || askOpen || quizOpen) return;
    if (isAnalyzing || blocks.length === 0) return;
    if (narrationMode === "teach" && isPreparingTutorPage) return;

    if (ttsWarmAbortRef.current) {
      ttsWarmAbortRef.current.abort();
      ttsWarmAbortRef.current = null;
    }
    const abort = new AbortController();
    ttsWarmAbortRef.current = abort;

    const timer = window.setTimeout(() => {
      if (abort.signal.aborted) return;
      const startIdx = Math.max(0, Math.min(blocks.length - 1, activeBlockIndexRef.current));
      const firstChunks: Array<{ text: string; skipTimestamps: boolean }> = [];
      const trailingChunks: Array<{ text: string; skipTimestamps: boolean }> = [];
      const seen = new Set<string>();
      const pushUnique = (
        target: Array<{ text: string; skipTimestamps: boolean }>,
        text: string,
        skipTimestamps: boolean
      ) => {
        const clean = text.trim();
        if (!clean) return;
        const key = `${skipTimestamps ? "1" : "0"}::${clean}`;
        if (seen.has(key)) return;
        seen.add(key);
        target.push({ text: clean, skipTimestamps });
      };

      for (let i = startIdx; i < blocks.length; i += 1) {
        const blk = blocks[i];
        if (!blk || isDecorativeBlock(blk)) continue;
        let textToWarm = "";
        if (narrationMode === "teach") {
          const note = tutorNotesRef.current[blk.block_id];
          if (note && !note.skipped && note.narration) {
            textToWarm = note.narration.trim();
          } else if (!note) {
            textToWarm = buildSpeechTextForBlock(blk, lang, 0).trim();
          }
        } else {
          textToWarm = buildSpeechTextForBlock(blk, lang, 0).trim();
        }
        if (textToWarm) {
          const chunks = splitIntoSpeechChunks(textToWarm);
          if (chunks.length > 0) {
            pushUnique(firstChunks, chunks[0].text, false);
            if (i === startIdx && chunks.length > 1) {
              pushUnique(firstChunks, chunks[1].text, false);
              for (let c = 2; c < chunks.length; c += 1) {
                pushUnique(trailingChunks, chunks[c].text, false);
              }
            } else {
              for (let c = 1; c < chunks.length; c += 1) {
                pushUnique(trailingChunks, chunks[c].text, false);
              }
            }
          }
        }
        if (blk.block_type === "diagram") {
          const steps = getTourStepsForBlock(blk, tutorNotesRef.current[blk.block_id], lang);
          if (steps[0]?.narration) {
            pushUnique(
              trailingChunks,
              getFirstSpeechChunk(steps[0].narration, { fastFirstChunk: true }),
              true
            );
          }
        }
      }

      const queue = [...firstChunks, ...trailingChunks];
      void (async () => {
        for (const job of queue) {
          if (abort.signal.aborted) break;
          // Yield to active playback so UnifiedSpeechController's sequential lookahead owns the engine.
          while (!abort.signal.aborted && isPlayingRef.current) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
          }
          if (abort.signal.aborted) break;
          try {
            await prefetchSpeech({
              text: job.text,
              lang,
              voice: selectedVoice,
              rate,
              skipTimestamps: job.skipTimestamps,
              signal: abort.signal,
            });
          } catch {
            // Best-effort silent pre-warm
          }
        }
      })();
    }, 80);

    return () => {
      window.clearTimeout(timer);
      abort.abort();
      if (ttsWarmAbortRef.current === abort) {
        ttsWarmAbortRef.current = null;
      }
    };
  }, [
    editionInfo.isResolved,
    isTeacherEdition,
    isStudentInLiveRoom,
    appScreen,
    doc.session_id,
    currentPage?.page_number,
    lang,
    selectedVoice,
    rate,
    narrationMode,
    isPreparingTutorPage,
    isAnalyzing,
    blocks,
    visionSettings.screenReaderMode,
    askOpen,
    quizOpen,
  ]);

  // Debounced silent Chunk-0 prefetch for live-class students when a page or Teacher's
  // highlighted section (`activeBlockId`) changes. Never auto-plays, never runs in
  // Screen-Reader First mode, and never touches Voice (V) state (`shouldPauseVoice`).
  useEffect(() => {
    if (!editionInfo.isResolved || isTeacherEdition || !isStudentInLiveRoom || appScreen !== "reader") return;
    if (visionSettings.screenReaderMode || askOpen || quizOpen) return;
    if (isAnalyzing || blocks.length === 0) return;
    if (isPlayingRef.current) return;

    const targetBlock = blocks[activeBlockIndex] ?? blocks[0];
    if (!targetBlock || isDecorativeBlock(targetBlock)) return;

    const getBlockSpeech = (blk: PageBlock): string => {
      const note = narrationMode === "teach" ? tutorNotesRef.current[blk.block_id] : undefined;
      return note && !note.skipped && note.narration
        ? note.narration.trim()
        : buildSpeechTextForBlock(blk, lang, 0).trim();
    };
    const jobs: string[] = [];
    const seen = new Set<string>();
    const addJob = (txt: string) => {
      const clean = txt.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      jobs.push(clean);
    };
    const activeChunks = splitIntoSpeechChunks(getBlockSpeech(targetBlock));
    if (activeChunks[0]?.text) addJob(activeChunks[0].text);
    if (activeChunks[1]?.text) addJob(activeChunks[1].text);
    for (let offset = 1; offset <= 2; offset += 1) {
      const nextBlk = blocks[activeBlockIndex + offset];
      if (!nextBlk || isDecorativeBlock(nextBlk)) continue;
      addJob(getFirstSpeechChunk(getBlockSpeech(nextBlk)));
    }
    if (jobs.length === 0) return;

    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      if (abort.signal.aborted || screenReaderModeRef.current || isPlayingRef.current) return;
      void (async () => {
        for (const chunkText of jobs) {
          if (abort.signal.aborted || screenReaderModeRef.current || isPlayingRef.current) break;
          await prefetchSpeech({
            text: chunkText,
            lang,
            voice: selectedVoice,
            rate,
            skipTimestamps: false,
            signal: abort.signal,
          });
        }
      })();
    }, 200);

    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [
    editionInfo.isResolved,
    isTeacherEdition,
    isStudentInLiveRoom,
    appScreen,
    visionSettings.screenReaderMode,
    isAnalyzing,
    blocks,
    activeBlockIndex,
    doc.session_id,
    currentPage?.page_number,
    lang,
    selectedVoice,
    rate,
    narrationMode,
    askOpen,
    quizOpen,
  ]);

  // Focus inside Upload / Samples popovers when opened, and dismiss on Escape or outside click
  useEffect(() => {
    if (uploadOpen) {
      const t = scheduleTimer(() => uploadStartInputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [uploadOpen, scheduleTimer]);

  useEffect(() => {
    if (samplesOpen) {
      const t = scheduleTimer(() => samplesCloseBtnRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [samplesOpen, scheduleTimer]);

  useEffect(() => {
    if (!uploadOpen && !samplesOpen) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (uploadOpen) {
          setUploadOpen(false);
          restoreFocus(uploadBtnRef.current ?? menuBtnRef.current);
        }
        if (samplesOpen) {
          setSamplesOpen(false);
          restoreFocus(samplesBtnRef.current ?? menuBtnRef.current);
        }
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        uploadOpen &&
        !uploadPopoverRef.current?.contains(target) &&
        !uploadBtnRef.current?.contains(target)
      ) {
        setUploadOpen(false);
      }
      if (
        samplesOpen &&
        !samplesPopoverRef.current?.contains(target) &&
        !samplesBtnRef.current?.contains(target)
      ) {
        setSamplesOpen(false);
      }
    };

    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClickOutside);
    };
  }, [uploadOpen, samplesOpen, restoreFocus]);

  const stopPlayback = useCallback((quiet = false, preserveCompletion = false) => {
    playRequestIdRef.current += 1;
    continuousRef.current = false;
    controllerRef.current?.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setIsSynthesizing(false);
    setIsGeneratingTutor(false);
    setIsSpeakingNode(false);
    setPausedAtDiagram(false);
    if (!preserveCompletion) {
      setActiveTourStepIndex(-1);
      activeTourStepIndexRef.current = -1;
      setActiveTourBlockId(null);
      activeTourBlockIdRef.current = null;
      setTourCompleteBlockId(null);
      tourCompleteBlockIdRef.current = null;
      setPageComplete(false);
      pageCompleteRef.current = false;
    }
    setActiveWordIndex(-1);
    setActiveSentenceIndex(-1);
    if (!quiet) {
      setStatusMessage(langRef.current === "hi" ? "वाचन रोक दिया गया।" : "Playback stopped.");
    }
  }, []);

  const triggerPageComplete = useCallback((requestId: number) => {
    const controller = controllerRef.current;
    const curLang = langRef.current;
    setActiveTourBlockId(null);
    activeTourBlockIdRef.current = null;
    setActiveTourStepIndex(-1);
    activeTourStepIndexRef.current = -1;
    setTourCompleteBlockId(null);
    tourCompleteBlockIdRef.current = null;
    setIsSpeakingNode(false);
    setIsPlaying(false);
    setIsPaused(false);
    setActiveWordIndex(-1);
    setActiveSentenceIndex(-1);
    playEarcon("pageEnd");
    const bs = bookSessionRef.current;
    const curDoc = docRef.current;
    const curPageNum = bs
      ? bs.currentPage
      : (curDoc.pages[pageIdxRef.current]?.page_number ?? pageIdxRef.current + 1);
    const hasNext = bs
      ? bs.currentPage < bs.totalPages
      : pageIdxRef.current + 1 < curDoc.pages.length;
    const endMsg = buildPageEndMessage(curPageNum, hasNext, curLang);
    setPageComplete(true);
    pageCompleteRef.current = true;
    setStatusMessage(endMsg);
    if (!controller) return;
    void controller.play(
      {
        text: endMsg,
        lang: curLang,
        voice: voiceRef.current,
        rate: rateRef.current,
        skipTimestamps: true,
      },
      {
        onStart: ({ mode }) => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(true);
          setAudioMode(mode);
        },
        onFallback: () => {
          if (requestId !== playRequestIdRef.current) return;
          setAudioMode("browser");
          playEarcon("tick");
          setStatusMessage(buildFallbackStatusMessage(curLang));
        },
        onEnd: () => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
        },
        onError: () => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
        },
      }
    );
  }, []);

  const playTourStepRef = useRef<
    (block: PageBlock, stepIndex: number, autoAdvance: boolean) => void
  >(() => {});

  const playBlock = useCallback(
    (block: PageBlock, startWordIndex = 0, continuous = true) => {
      const controller = controllerRef.current;
      if (!controller) return;

      const requestId = ++playRequestIdRef.current;
      const curLang = langRef.current;
      const curMode = narrationModeRef.current;
      const useTeach = curMode === "teach" && startWordIndex === 0;
      const verbatimText = buildSpeechTextForBlock(block, curLang, startWordIndex);

      if (!verbatimText.trim()) {
        if (continuous) {
          const curIdx = blocksRef.current.findIndex((b) => b.block_id === block.block_id);
          const next = blocksRef.current[curIdx + 1];
          if (next) playBlock(next, 0, true);
        }
        return;
      }

      controller.stop();
      continuousRef.current = continuous;
      setActiveTourBlockId(null);
      activeTourBlockIdRef.current = null;
      setActiveTourStepIndex(-1);
      activeTourStepIndexRef.current = -1;
      setTourCompleteBlockId(null);
      tourCompleteBlockIdRef.current = null;
      setPageComplete(false);
      pageCompleteRef.current = false;
      setActiveBlockId(block.block_id);
      setIsSpeakingNode(false);
      setIsPaused(false);
      setActiveWordIndex(-1);
      setActiveSentenceIndex(-1);

      if (isInspectableBlock(block)) {
        setInspectedBlockId(block.block_id);
      }

      const willAutoPauseHere = continuous && autoPauseRef.current && isAutoPauseBlock(block);
      setPausedAtDiagram(willAutoPauseHere);

      if (willAutoPauseHere) {
        setInspectorFocusTrigger((n) => n + 1);
      }

      const headline = getBlockHeadline(block, curLang);

      const startSpeaking = (speechText: string, highlightText: string, wordOffset: number) => {
        if (requestId !== playRequestIdRef.current) return;
        playEarcon(
          block.block_type === "diagram"
            ? "diagram"
            : block.block_type === "equation"
              ? "equation"
              : block.block_type === "table"
                ? "table"
                : "start"
        );
        setIsGeneratingTutor(false);
        setIsPlaying(false);
        setIsSynthesizing(true);
        setActiveWordIndex(wordOffset);
        setActiveSentenceIndex(0);

        const displayTokens = tokenizeForHighlight(highlightText);
        const wordsOnly = displayTokens.filter((t) => t.wordIndex >= 0);
        let lastMatchedWord = wordOffset;
        let totalTimingsCount = Math.max(1, wordsOnly.length - wordOffset);

        setStatusMessage(
          willAutoPauseHere
            ? curLang === "hi"
              ? `${headline} — सरल आरेख परिचय सुनाया जा रहा है।`
              : `${headline} — reading diagram intro, pausing for guided tour.`
            : curLang === "hi"
              ? `${headline} तैयार किया जा रहा है…`
              : `Preparing audio for ${headline}…`
        );

        const tourStepsForIntro =
          block.block_type === "diagram"
            ? getTourStepsForBlock(block, tutorNotesRef.current[block.block_id], curLang)
            : [];
        const hasLeadingIntro =
          /^(the upcoming|this diagram|this figure|upcoming diagram|diagram:|figure:|अगला आरेख|यह आरेख|आरेख:|चित्र:)/i.test(
            speechText.trim()
          );
        const needSeparateIntro =
          block.block_type === "diagram" &&
          tourStepsForIntro.length > 0 &&
          !hasLeadingIntro &&
          continuous &&
          !willAutoPauseHere;

        const prefetchUpcomingForTransition = (mode: "neural" | "browser") => {
          if (visionSettings.screenReaderMode || !continuous || willAutoPauseHere) return;
          try {
            const curIdx = blocksRef.current.findIndex((b) => b.block_id === block.block_id);
            if (curIdx < 0) return;

            if (block.block_type === "diagram" && tourStepsForIntro.length > 0 && mode === "neural") {
              void prefetchSpeech({
                text: tourStepsForIntro[0].narration,
                lang: curLang,
                voice: voiceRef.current,
                rate: rateRef.current,
                skipTimestamps: true,
                fastFirstChunk: true,
              });
            }

            if (curIdx === blocksRef.current.length - 1 && mode === "neural") {
              const bs = bookSessionRef.current;
              const curDoc = docRef.current;
              const curPageNum = bs
                ? bs.currentPage
                : (curDoc.pages[pageIdxRef.current]?.page_number ?? pageIdxRef.current + 1);
              const hasNext = bs
                ? bs.currentPage < bs.totalPages
                : pageIdxRef.current + 1 < curDoc.pages.length;
              const endMsg = buildPageEndMessage(curPageNum, hasNext, curLang);
              void prefetchSpeech({
                text: endMsg,
                lang: curLang,
                voice: voiceRef.current,
                rate: rateRef.current,
                skipTimestamps: true,
                fastFirstChunk: true,
              });
              return;
            }

            const nextBlk = blocksRef.current[curIdx + 1];
            if (!nextBlk) return;
            const pKey = `${nextBlk.block_id}|${studyLangRef.current}|${narrationModeRef.current}|${voiceRef.current}|${rateRef.current}`;
            if (prefetchedBlockKeyRef.current === pKey) return;
            const nextFallback = buildSpeechTextForBlock(nextBlk, curLang, 0);
            if (!nextFallback.trim()) return;
            prefetchedBlockKeyRef.current = pKey;

            const cachedNote = tutorNotesRef.current[nextBlk.block_id];
            if (narrationModeRef.current === "teach" && cachedNote?.narration) {
              if (mode === "neural") {
                void prefetchSpeech({
                  text: cachedNote.narration,
                  lang: curLang,
                  voice: voiceRef.current,
                  rate: rateRef.current,
                  fastFirstChunk: false,
                });
              }
            } else if (narrationModeRef.current === "teach") {
              void fetchTutorNarration({
                block: nextBlk,
                pageContext: pageContextRef.current,
                lang: curLang,
                style: "teach",
                fallbackText: nextFallback,
              })
                .then((note) => {
                  if (mode === "neural" && note.narration) {
                    return prefetchSpeech({
                      text: note.narration,
                      lang: curLang,
                      voice: voiceRef.current,
                      rate: rateRef.current,
                      fastFirstChunk: false,
                    });
                  }
                  return null;
                })
                .catch(() => {});
            } else if (mode === "neural") {
              void prefetchSpeech({
                text: nextFallback,
                lang: curLang,
                voice: voiceRef.current,
                rate: rateRef.current,
                fastFirstChunk: false,
              });
            }
          } catch {
            // Best-effort prefetch only
          }
        };

        const beginMainBlockSpeech = () => {
          if (requestId !== playRequestIdRef.current) return;
          let activeMode: "neural" | "browser" = "neural";
          void controller.play(
            {
              text: speechText,
              lang: curLang,
              voice: voiceRef.current,
              rate: rateRef.current,
              startWordIndex,
            },
            {
              onStart: ({ mode, wordTimings }) => {
                if (requestId !== playRequestIdRef.current) return;
                activeMode = mode;
                totalTimingsCount = Math.max(wordsOnly.length - wordOffset, wordTimings.length);
                setIsSynthesizing(false);
                setIsPlaying(true);
                setAudioMode(mode);
                setStatusMessage(
                  willAutoPauseHere
                    ? curLang === "hi"
                      ? `आरेख: ${headline}। 1/2/3 से चरण सुनें या आगे बढ़ें।`
                      : `Diagram: ${headline}. Press 1/2/3 for steps or continue.`
                    : mode === "browser"
                      ? curLang === "hi"
                        ? `डिवाइस आवाज़ से पढ़ा जा रहा है: ${headline}`
                        : `Reading with device voice: ${headline}`
                      : curLang === "hi"
                        ? `पढ़ा जा रहा है: ${headline}`
                        : `Reading: ${headline}`
                );
              },
              onBuffering: () => {
                if (requestId !== playRequestIdRef.current) return;
                setIsSynthesizing(true);
                setStatusMessage(
                  curLang === "hi"
                    ? "ऑडियो तैयार किया जा रहा है…"
                    : "Preparing audio…"
                );
              },
              onNearEnd: () => {
                if (requestId !== playRequestIdRef.current) return;
                prefetchUpcomingForTransition(activeMode);
              },
              onFallback: () => {
                if (requestId !== playRequestIdRef.current) return;
                activeMode = "browser";
                setAudioMode("browser");
                playEarcon("tick");
                setStatusMessage(buildFallbackStatusMessage(curLang));
              },
              onHighlight: (hl) => {
                if (requestId !== playRequestIdRef.current) return;
                setIsSynthesizing(false);
                const mapped = mapTimingToDisplayWordIndex(
                  displayTokens,
                  {
                    word: hl.word,
                    start_ms: hl.currentTimeMs,
                    end_ms: hl.currentTimeMs,
                    sentence_index: hl.sentenceIndex,
                    display_token_index: hl.displayTokenIndex,
                  },
                  hl.wordTimingIndex,
                  totalTimingsCount,
                  wordOffset,
                  lastMatchedWord
                );
                lastMatchedWord = mapped;
                const matchedTok = wordsOnly[mapped];
                const sentIdx = matchedTok ? matchedTok.sentenceIndex : hl.sentenceIndex;
                setActiveWordIndex(mapped);
                setActiveSentenceIndex(sentIdx);
              },
              onEnd: () => {
                if (requestId !== playRequestIdRef.current) return;
                setIsSynthesizing(false);
                if (willAutoPauseHere) {
                  setIsPlaying(false);
                  setIsPaused(false);
                  setActiveWordIndex(-1);
                  setActiveSentenceIndex(-1);
                  continuousRef.current = false;
                  setStatusMessage(
                    curLang === "hi"
                      ? `${headline} पर रुका हुआ है। चरण सुनने के लिए 1/2/3 दबाएँ।`
                      : `Paused at ${headline}. Press 1/2/3 to explore tour steps.`
                  );
                  return;
                }

                if (continuousRef.current) {
                  const list = blocksRef.current;
                  const idx = list.findIndex((b) => b.block_id === block.block_id);
                  const tourSteps = getTourStepsForBlock(
                    block,
                    tutorNotesRef.current[block.block_id],
                    curLang
                  );
                  if (block.block_type === "diagram" && tourSteps.length > 0) {
                    playTourStepRef.current(block, 0, true);
                    return;
                  }
                  const nextBlock = idx >= 0 ? list[idx + 1] : undefined;
                  if (nextBlock) {
                    playBlock(nextBlock, 0, true);
                    return;
                  }
                }

                triggerPageComplete(requestId);
              },
              onError: (err, code) => {
                if (requestId !== playRequestIdRef.current) return;
                setIsSynthesizing(false);
                setIsPlaying(false);
                if (code === "cancelled") return;
                const msg = friendlyErrorText(
                  err,
                  "Audio playback failed. Press 2 to try again.",
                  "ऑडियो चलाने में समस्या हुई। पुनः प्रयास के लिए 2 दबाएँ।",
                  curLang
                );
                setStatusMessage(msg);
                if (code === "autoplay_blocked") {
                  playAlertClip("tts_autoplay_blocked", curLang, {
                    earcon: "error",
                    srText: msg,
                    screenReaderMode: screenReaderModeRef.current,
                  });
                } else if (code === "unavailable") {
                  playAlertClip("tts_unavailable", curLang, {
                    earcon: "error",
                    srText: msg,
                    screenReaderMode: screenReaderModeRef.current,
                  });
                }
              },
            }
          );
        };

        if (needSeparateIntro) {
          const introLine =
            curLang === "hi"
              ? `अगला आरेख: ${headline}।`
              : `The upcoming diagram is ${headline}.`;
          setActiveWordIndex(-1);
          setActiveSentenceIndex(-1);
          setStatusMessage(introLine);
          void controller.play(
            {
              text: introLine,
              lang: curLang,
              voice: voiceRef.current,
              rate: rateRef.current,
              skipTimestamps: true,
            },
            {
              onStart: ({ mode }) => {
                if (requestId !== playRequestIdRef.current) return;
                setIsSynthesizing(false);
                setIsPlaying(true);
                setAudioMode(mode);
              },
              onFallback: () => {
                if (requestId !== playRequestIdRef.current) return;
                setAudioMode("browser");
                playEarcon("tick");
                setStatusMessage(buildFallbackStatusMessage(curLang));
              },
              onEnd: () => {
                if (requestId !== playRequestIdRef.current) return;
                beginMainBlockSpeech();
              },
              onError: () => {
                if (requestId !== playRequestIdRef.current) return;
                beginMainBlockSpeech();
              },
            }
          );
        } else {
          beginMainBlockSpeech();
        }
      };

      if (useTeach) {
        const cachedNote = tutorNotesRef.current[block.block_id];
        if (cachedNote && !cachedNote.skipped && cachedNote.narration) {
          startSpeaking(cachedNote.narration, cachedNote.narration, 0);
        } else {
          setIsGeneratingTutor(true);
          setIsSynthesizing(false);
          setStatusMessage(
            curLang === "hi"
              ? `${headline} को सरल भाषा में समझाया जा रहा है…`
              : `Simplifying ${headline} into teachable sentences…`
          );
          void fetchTutorNarration({
            block,
            pageContext: pageContextRef.current,
            lang: curLang,
            style: "teach",
            fallbackText: verbatimText,
          }).then((note) => {
            if (requestId !== playRequestIdRef.current) return;
            if (!note.skipped && note.narration) {
              setTutorNotes((prev) => {
                const updated = { ...prev, [block.block_id]: note };
                const curDoc = docRef.current;
                const curPageNum =
                  curDoc.pages[pageIdxRef.current]?.page_number ?? 0;
                const tutorKey = `${curDoc.session_id}:${curPageNum}:${curLang}`;
                setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, updated, TUTOR_CACHE_MAX);
                return updated;
              });
            }
            const textToSpeak = note.narration || verbatimText;
            startSpeaking(textToSpeak, textToSpeak, 0);
          });
        }
      } else {
        setIsGeneratingTutor(false);
        const displayText = getDisplayText(block, curLang);
        startSpeaking(verbatimText, displayText, block.block_type === "text" ? startWordIndex : 0);
      }
    },
    [triggerPageComplete]
  );

  const playTourStep = useCallback(
    (block: PageBlock, stepIndex: number, autoAdvance: boolean) => {
      const controller = controllerRef.current;
      if (!controller) return;
      const curLang = langRef.current;
      const steps = getTourStepsForBlock(
        block,
        tutorNotesRef.current[block.block_id],
        curLang
      );
      if (steps.length === 0) {
        playBlock(block, 0, autoAdvance);
        return;
      }
      const clamped = Math.max(0, Math.min(steps.length - 1, stepIndex));
      const step = steps[clamped];
      const requestId = ++playRequestIdRef.current;

      controller.stop();
      continuousRef.current = autoAdvance;
      setActiveTourBlockId(block.block_id);
      activeTourBlockIdRef.current = block.block_id;
      activeTourStepIndexRef.current = clamped;
      setActiveTourStepIndex(clamped);
      setTourCompleteBlockId(null);
      tourCompleteBlockIdRef.current = null;
      setPageComplete(false);
      pageCompleteRef.current = false;
      setActiveBlockId(block.block_id);
      setInspectedBlockId(block.block_id);
      setPausedAtDiagram(false);
      setIsPaused(false);
      setIsGeneratingTutor(false);
      setIsSynthesizing(true);
      setIsSpeakingNode(true);
      setActiveWordIndex(magnifierOpenRef.current ? 0 : -1);
      setActiveSentenceIndex(magnifierOpenRef.current ? 0 : -1);
      setStatusMessage(
        curLang === "hi"
          ? `चरण ${clamped + 1} / ${steps.length}: ${step.title}`
          : `Step ${clamped + 1} of ${steps.length}: ${step.title}`
      );
      playTourStepSpatialCue(step.title, step.narration, clamped, steps.length);

      const displayTokens = tokenizeForHighlight(step.narration);
      const wordsOnly = displayTokens.filter((t) => t.wordIndex >= 0);
      let lastMatchedWord = 0;
      let totalTimingsCount = 0;

      const nextStep = steps[clamped + 1];
      const endPromptText = buildTourEndMessage(curLang);

      void controller.play(
        {
          text: step.narration,
          lang: curLang,
          voice: voiceRef.current,
          rate: rateRef.current,
          skipTimestamps: !magnifierOpenRef.current,
        },
        {
          onStart: ({ mode, wordTimings }) => {
            if (requestId !== playRequestIdRef.current) return;
            totalTimingsCount = wordTimings.length;
            setIsSynthesizing(false);
            setIsPlaying(true);
            setAudioMode(mode);
            setActiveWordIndex(0);
            setActiveSentenceIndex(0);
            if (mode === "neural" && !screenReaderModeRef.current) {
              if (nextStep) {
                prefetchSpeechChunks({
                  text: nextStep.narration,
                  lang: curLang,
                  voice: voiceRef.current,
                  rate: rateRef.current,
                  skipTimestamps: true,
                  fastFirstChunk: true,
                });
              } else if (autoAdvance) {
                prefetchSpeechChunks({
                  text: endPromptText,
                  lang: curLang,
                  voice: voiceRef.current,
                  rate: rateRef.current,
                  skipTimestamps: true,
                  fastFirstChunk: true,
                });
              }
            }
          },
          onFallback: () => {
            if (requestId !== playRequestIdRef.current) return;
            setAudioMode("browser");
            playEarcon("tick");
            setStatusMessage(buildFallbackStatusMessage(curLang));
          },
          onHighlight: (hl) => {
            if (requestId !== playRequestIdRef.current) return;
            const mapped = mapTimingToDisplayWordIndex(
              displayTokens,
              {
                word: hl.word,
                start_ms: hl.currentTimeMs,
                end_ms: hl.currentTimeMs,
                sentence_index: hl.sentenceIndex,
                display_token_index: hl.displayTokenIndex,
              },
              hl.wordTimingIndex,
              totalTimingsCount,
              0,
              lastMatchedWord
            );
            lastMatchedWord = mapped;
            const matchedTok = wordsOnly[mapped];
            setActiveWordIndex(mapped);
            setActiveSentenceIndex(matchedTok ? matchedTok.sentenceIndex : hl.sentenceIndex);
          },
          onEnd: () => {
            if (requestId !== playRequestIdRef.current) return;
            if (continuousRef.current) {
              if (clamped + 1 < steps.length) {
                playTourStepRef.current(block, clamped + 1, true);
                return;
              }
              continuousRef.current = false;
              setTourCompleteBlockId(block.block_id);
              tourCompleteBlockIdRef.current = block.block_id;
              setIsSpeakingNode(false);
              setActiveWordIndex(-1);
              setActiveSentenceIndex(-1);
              setStatusMessage(endPromptText);
              void controller.play(
                {
                  text: endPromptText,
                  lang: curLang,
                  voice: voiceRef.current,
                  rate: rateRef.current,
                  skipTimestamps: true,
                },
                {
                  onStart: ({ mode }) => {
                    if (requestId !== playRequestIdRef.current) return;
                    setIsSynthesizing(false);
                    setIsPlaying(true);
                    setAudioMode(mode);
                  },
                  onFallback: () => {
                    if (requestId !== playRequestIdRef.current) return;
                    setAudioMode("browser");
                    playEarcon("tick");
                    setStatusMessage(buildFallbackStatusMessage(curLang));
                  },
                  onEnd: () => {
                    if (requestId !== playRequestIdRef.current) return;
                    setIsSynthesizing(false);
                    setIsPlaying(false);
                  },
                  onError: () => {
                    if (requestId !== playRequestIdRef.current) return;
                    setIsSynthesizing(false);
                    setIsPlaying(false);
                  },
                }
              );
              return;
            }
            setIsSynthesizing(false);
            setIsPlaying(false);
            setIsSpeakingNode(false);
            setActiveWordIndex(-1);
            setActiveSentenceIndex(-1);
          },
          onError: (err, code) => {
            if (requestId !== playRequestIdRef.current) return;
            setIsSynthesizing(false);
            setIsPlaying(false);
            setIsSpeakingNode(false);
            setActiveWordIndex(-1);
            setActiveSentenceIndex(-1);
            const msg = friendlyErrorText(
              err,
              "Could not play this step. Press 2 to try again.",
              "यह चरण नहीं चल सका। पुनः प्रयास के लिए 2 दबाएँ।",
              curLang
            );
            setStatusMessage(msg);
            if (code === "autoplay_blocked") {
              playAlertClip("tts_autoplay_blocked", curLang, {
                earcon: "error",
                srText: msg,
                screenReaderMode: screenReaderModeRef.current,
              });
            } else if (code === "unavailable") {
              playAlertClip("tts_unavailable", curLang, {
                earcon: "error",
                srText: msg,
                screenReaderMode: screenReaderModeRef.current,
              });
            }
          },
        }
      );
    },
    [playBlock]
  );
  playTourStepRef.current = playTourStep;

  const handleTogglePlay = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller || blocks.length === 0) return;

    if (isPlaying && !isPaused) {
      controller.pause();
      setIsPaused(true);
      setStatusMessage(langRef.current === "hi" ? "वाचन रोका गया।" : "Paused.");
      return;
    }

    if (isPaused) {
      controller.resume();
      setIsPaused(false);
      setStatusMessage(langRef.current === "hi" ? "वाचन जारी।" : "Resumed.");
      return;
    }

    // Clear completion banners when restarting play via Space / 5
    setTourCompleteBlockId(null);
    tourCompleteBlockIdRef.current = null;
    setPageComplete(false);
    pageCompleteRef.current = false;

    const startBlock = blocks[activeBlockIndex] ?? blocks[0];
    if (startBlock) {
      playBlock(startBlock, 0, true);
    }
  }, [blocks, activeBlockIndex, isPlaying, isPaused, playBlock]);

  const handleContinueAfterDiagram = useCallback(() => {
    const list = blocksRef.current;
    const baseIdx = inspectedBlock
      ? list.findIndex((b) => b.block_id === inspectedBlock.block_id)
      : activeBlockIndexRef.current;
    const nextBlock = list[baseIdx + 1];
    setPausedAtDiagram(false);
    setTourCompleteBlockId(null);
    tourCompleteBlockIdRef.current = null;
    if (nextBlock) {
      playBlock(nextBlock, 0, true);
    } else {
      triggerPageComplete(++playRequestIdRef.current);
    }
  }, [inspectedBlock, playBlock, triggerPageComplete]);

  const handleSpeakRawRow = useCallback((row: SemanticTreeRow, block: PageBlock) => {
    const controller = controllerRef.current;
    if (!controller) return;
    const requestId = ++playRequestIdRef.current;
    const curLang = langRef.current;
    controller.stop();
    continuousRef.current = false;
    setIsSpeakingNode(true);
    setIsPaused(false);
    setIsGeneratingTutor(false);
    setIsSynthesizing(true);
    setActiveBlockId(block.block_id);
    setInspectedBlockId(block.block_id);
    setStatusMessage(row.spokenText);
    void controller.play(
      {
        text: row.spokenText,
        lang: curLang,
        voice: voiceRef.current,
        rate: rateRef.current,
        skipTimestamps: true,
      },
      {
        onStart: ({ mode }) => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(true);
          setAudioMode(mode);
        },
        onFallback: () => {
          if (requestId !== playRequestIdRef.current) return;
          setAudioMode("browser");
          playEarcon("tick");
          setStatusMessage(buildFallbackStatusMessage(curLang));
        },
        onEnd: () => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
          setIsSpeakingNode(false);
        },
        onError: () => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
          setIsSpeakingNode(false);
        },
      }
    );
  }, []);

  const handlePrevBlock = useCallback(() => {
    // Always clear completion banners when stepping back with 1
    setTourCompleteBlockId(null);
    tourCompleteBlockIdRef.current = null;
    setPageComplete(false);
    pageCompleteRef.current = false;

    const tourBid = activeTourBlockIdRef.current;
    const tourIdx = activeTourStepIndexRef.current;
    if (tourBid && tourIdx >= 0) {
      const blk = blocksRef.current.find((b) => b.block_id === tourBid);
      if (blk) {
        if (tourIdx > 0) {
          playTourStep(blk, tourIdx - 1, false);
          return;
        }
        setActiveTourBlockId(null);
        activeTourBlockIdRef.current = null;
        activeTourStepIndexRef.current = -1;
        setActiveTourStepIndex(-1);
        playBlock(blk, 0, false);
        return;
      }
    }
    if (blocks.length === 0) return;
    const targetIdx = Math.max(0, activeBlockIndex - 1);
    const target = blocks[targetIdx];
    if (target) {
      playBlock(target, 0, false);
    }
  }, [blocks, activeBlockIndex, playBlock, playTourStep]);

  const handleNextBlock = useCallback(() => {
    if (pageCompleteRef.current) {
      setPageComplete(false);
      pageCompleteRef.current = false;
      const bs = bookSessionRef.current;
      if (bs && bs.currentPage < bs.totalPages) {
        void loadBookPageRef.current(bs.sessionId, bs.filename, bs.totalPages, bs.currentPage + 1);
        return;
      }
      const curDoc = docRef.current;
      if (!bs && pageIdxRef.current + 1 < curDoc.pages.length) {
        const nextIdx = pageIdxRef.current + 1;
        stopPlayback(true);
        setPageIdx(nextIdx);
        setActiveBlockId(curDoc.pages[nextIdx].blocks[0]?.block_id ?? null);
        setInspectedBlockId(
          curDoc.pages[nextIdx].blocks.find(isInspectableBlock)?.block_id ?? null
        );
        return;
      }
      triggerPageComplete(++playRequestIdRef.current);
      return;
    }

    const completeBid = tourCompleteBlockIdRef.current;
    if (completeBid) {
      setTourCompleteBlockId(null);
      tourCompleteBlockIdRef.current = null;
      setActiveTourBlockId(null);
      activeTourBlockIdRef.current = null;
      activeTourStepIndexRef.current = -1;
      setActiveTourStepIndex(-1);
      const curIdx = blocksRef.current.findIndex((b) => b.block_id === completeBid);
      const nextBlk = curIdx >= 0 ? blocksRef.current[curIdx + 1] : undefined;
      if (nextBlk) {
        playBlock(nextBlk, 0, true);
        return;
      }
      triggerPageComplete(++playRequestIdRef.current);
      return;
    }

    const tourBid = activeTourBlockIdRef.current;
    const tourIdx = activeTourStepIndexRef.current;
    if (tourBid && tourIdx >= 0) {
      const blk = blocksRef.current.find((b) => b.block_id === tourBid);
      if (blk) {
        const steps = getTourStepsForBlock(
          blk,
          tutorNotesRef.current[blk.block_id],
          langRef.current
        );
        if (tourIdx + 1 < steps.length) {
          playTourStep(blk, tourIdx + 1, false);
          return;
        }
        setActiveTourBlockId(null);
        activeTourBlockIdRef.current = null;
        activeTourStepIndexRef.current = -1;
        setActiveTourStepIndex(-1);
        const curIdx = blocksRef.current.findIndex((b) => b.block_id === blk.block_id);
        const nextBlk = curIdx >= 0 ? blocksRef.current[curIdx + 1] : undefined;
        if (nextBlk) {
          playBlock(nextBlk, 0, false);
          return;
        }
        triggerPageComplete(++playRequestIdRef.current);
        return;
      }
    }

    if (blocks.length === 0) return;
    if (activeBlockIndex >= blocks.length - 1) {
      triggerPageComplete(++playRequestIdRef.current);
      return;
    }
    const target = blocks[activeBlockIndex + 1];
    if (target) {
      playBlock(target, 0, false);
    }
  }, [blocks, activeBlockIndex, playBlock, playTourStep, stopPlayback, triggerPageComplete]);

  const handleRepeatBlock = useCallback(() => {
    if (pageCompleteRef.current) {
      setPageComplete(false);
      pageCompleteRef.current = false;
      const first = blocksRef.current[0];
      if (first) {
        playBlock(first, 0, true);
        return;
      }
    }
    const completeBid = tourCompleteBlockIdRef.current;
    if (completeBid) {
      const blk = blocksRef.current.find((b) => b.block_id === completeBid);
      if (blk) {
        setTourCompleteBlockId(null);
        tourCompleteBlockIdRef.current = null;
        setActiveTourBlockId(null);
        activeTourBlockIdRef.current = null;
        setActiveTourStepIndex(-1);
        activeTourStepIndexRef.current = -1;
        playBlock(blk, 0, true);
        return;
      }
    }
    const tourBid = activeTourBlockIdRef.current;
    const tourIdx = activeTourStepIndexRef.current;
    if (tourBid && tourIdx >= 0) {
      const blk = blocksRef.current.find((b) => b.block_id === tourBid);
      if (blk) {
        playTourStep(blk, tourIdx, false);
        return;
      }
    }
    const current = blocks[activeBlockIndex] ?? blocks[0];
    if (current) {
      playBlock(current, 0, false);
    }
  }, [blocks, activeBlockIndex, playBlock, playTourStep]);

  const handleSeekBlock = useCallback(
    (idx: number) => {
      const target = blocks[idx];
      if (!target) return;
      setActiveBlockId(target.block_id);
      if (isInspectableBlock(target)) {
        setInspectedBlockId(target.block_id);
      }
      if (isPlaying || isPaused) {
        playBlock(target, 0, continuousRef.current);
      }
    },
    [blocks, isPlaying, isPaused, playBlock]
  );

  const handleSelectBlockFromPage = useCallback(
    (block: PageBlock, wordIndex = 0) => {
      setActiveBlockId(block.block_id);
      if (isInspectableBlock(block)) {
        setInspectedBlockId(block.block_id);
      }
      // Teacher is sighted: clicking selects & updates inspector/Teach target with zero auto-TTS.
      if (isTeacherEditionRef.current) {
        return;
      }
      playBlock(block, wordIndex, true);
    },
    [playBlock]
  );

  const handleInspectBlock = useCallback((block: PageBlock, focusTree = false) => {
    setInspectedBlockId(block.block_id);
    if (focusTree) {
      setInspectorFocusTrigger((n) => n + 1);
    }
  }, []);

  const handleLanguageChange = useCallback(
    (nextLang: LanguageCode) => {
      stopPlayback(true);
      langRef.current = nextLang;
      setLang(nextLang);
      studyLangRef.current = nextLang;
      setStudyLang(nextLang);
      try {
        window.localStorage.setItem("stemsense.study_lang.v1", nextLang);
      } catch {
        // ignore
      }
      const nextVoice = getDefaultVoice(nextLang, voicesRef.current);
      voiceRef.current = nextVoice;
      setSelectedVoice(nextVoice);
      setStatusMessage(
        nextLang === "hi"
          ? "भाषा हिंदी में बदली गई। पढ़ने के लिए Space या 5 दबाएँ।"
          : "Language switched to English. Press Space or 5 to read."
      );
    },
    [stopPlayback]
  );

  const applyNewDocument = useCallback(
    (nextDoc: DocumentAnalysisResponse, targetLang?: LanguageCode) => {
      const activeLang = targetLang ?? langRef.current;
      stopPlayback(true);
      setDoc(nextDoc);
      setPendingDocTitle(null);
      setPageIdx(0);
      setErrorMessage(null);
      const firstBlocks = (nextDoc.pages[0]?.blocks ?? []).filter((b) => !isDecorativeBlock(b));
      setActiveBlockId(firstBlocks[0]?.block_id ?? null);
      setInspectedBlockId(pickDefaultInspected(firstBlocks));
      setStatusMessage(
        activeLang === "hi"
          ? `${nextDoc.filename} लोड हुआ (${firstBlocks.length} अनुभाग)।`
          : `Loaded ${nextDoc.filename} (${firstBlocks.length} sections).`
      );
    },
    [stopPlayback]
  );

  const parseErrorResponse = useCallback(
    async (res: Response, curLang: LanguageCode): Promise<string> => {
      const rawText = await res.text().catch(() => "");
      let detail = "";
      if (rawText) {
        try {
          const errJson = JSON.parse(rawText) as { detail?: string; message?: string };
          detail = errJson.detail || errJson.message || "";
        } catch {
          detail = rawText;
        }
      }
      return friendlyErrorText(
        detail,
        res.status === 404
          ? "That page or sample could not be found."
          : "The document service could not complete this request. Please try again.",
        res.status === 404
          ? "यह पृष्ठ या नमूना नहीं मिला।"
          : "यह अनुरोध पूरा नहीं हो सका। कृपया पुनः प्रयास करें।",
        curLang
      );
    },
    []
  );

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
    if (prefetchPollTimerRef.current !== null) {
      window.clearTimeout(prefetchPollTimerRef.current);
      prefetchPollTimerRef.current = null;
    }
    if (prefetchAbortRef.current) {
      prefetchAbortRef.current.abort();
      prefetchAbortRef.current = null;
    }
    setIsPrefetchingPage(false);
  }, []);

  const scheduleNextPagePrefetch = useCallback(
    (sessionId: string, totalPages: number, currentPageNum: number, targetLang?: LanguageCode) => {
      cancelPrefetch();
      // While a student is actively following a live classroom room, skip background
      // next-page prefetching so the student backend stays responsive for the active page.
      if (classroomRoleRef.current === "student") return;
      const nextPage = currentPageNum + 1;
      if (nextPage > totalPages) return;
      const cacheKey = `${sessionId}:${nextPage}`;
      const activeLang = targetLang ?? langRef.current;

      const warmPageAndTutor = async (abort: AbortController): Promise<void> => {
        if (abort.signal.aborted || pageCacheRef.current.has(cacheKey)) return;
        const res = await fetch(
          `/api/v1/sessions/${encodeURIComponent(sessionId)}/pages/${nextPage}`,
          { signal: abort.signal }
        );
        if (!res.ok || abort.signal.aborted) return;
        const parsed = (await res.json()) as DocumentAnalysisResponse;
        setBoundedMap(pageCacheRef.current, cacheKey, parsed, PAGE_CACHE_MAX);

        const nextBlocks = (parsed.pages[0]?.blocks ?? []).filter((b) => !isDecorativeBlock(b));
        const tutorKey = `${parsed.session_id}:${parsed.pages[0]?.page_number ?? nextPage}:${activeLang}`;
        if (
          narrationModeRef.current === "teach" &&
          nextBlocks.length > 0 &&
          !prefetchedTutorNotesRef.current.has(tutorKey) &&
          !abort.signal.aborted
        ) {
          const notes = await fetchPageTutorNarrations(nextBlocks, activeLang, "teach");
          if (Object.keys(notes).length > 0 && !abort.signal.aborted) {
            setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, notes, TUTOR_CACHE_MAX);
          }
        }
      };

      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        if (pageCacheRef.current.has(cacheKey)) return;
        const abort = new AbortController();
        prefetchAbortRef.current = abort;
        setIsPrefetchingPage(true);

        void (async () => {
          try {
            const prefetchRes = await fetch(
              `/api/v1/sessions/${encodeURIComponent(sessionId)}/prefetch/${nextPage}?lang=${encodeURIComponent(activeLang)}`,
              { method: "POST", signal: abort.signal }
            );
            if (abort.signal.aborted) return;

            if (prefetchRes.status === 202 || prefetchRes.ok) {
              const payload = (await prefetchRes.json().catch(() => ({}))) as {
                status?: string;
              };
              if (abort.signal.aborted) return;
              if (payload.status === "cached") {
                await warmPageAndTutor(abort);
              } else {
                await new Promise<void>((resolve) => {
                  prefetchPollTimerRef.current = window.setTimeout(() => {
                    prefetchPollTimerRef.current = null;
                    resolve();
                  }, 5000);
                });
                if (!abort.signal.aborted) {
                  await warmPageAndTutor(abort);
                }
              }
            } else {
              await warmPageAndTutor(abort);
            }
          } catch {
            if (!abort.signal.aborted) {
              try {
                await warmPageAndTutor(abort);
              } catch {
                // Best-effort prefetch
              }
            }
          } finally {
            if (prefetchAbortRef.current === abort) {
              prefetchAbortRef.current = null;
              setIsPrefetchingPage(false);
            }
          }
        })();
      }, 1000);
    },
    [cancelPrefetch]
  );

  useEffect(() => {
    return () => {
      cancelPrefetch();
      if (pageLoadAbortRef.current) {
        pageLoadAbortRef.current.abort();
        pageLoadAbortRef.current = null;
      }
      if (ttsWarmAbortRef.current) {
        ttsWarmAbortRef.current.abort();
        ttsWarmAbortRef.current = null;
      }
    };
  }, [cancelPrefetch]);

  // Sequential whole-book background audio warmer (Supertonic 3 / Kokoro INT8 are local & unlimited).
  // Walks page 2 -> 3 -> ... -> N (and current page's remaining blocks) strictly 1 request
  // at a time so it NEVER piles up behind live playback or triggers Browser Fallback.
  const warmedAudioPagesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!editionInfo.isResolved || isTeacherEdition || isStudentInLiveRoom || appScreen !== "reader") return;
    if (visionSettings.screenReaderMode || askOpen || quizOpen) return;
    const activeVoice = selectedVoice;
    if (!isLocalOfflineVoice(activeVoice)) return;
    if (!bookSession || bookSession.totalPages < 1) return;

    let cancelled = false;
    const abort = new AbortController();
    const sid = bookSession.sessionId;
    const total = bookSession.totalPages;
    const activeLang = lang;
    const activeRate = rate;

    const waitWhileBusy = async () => {
      while (!cancelled && (isSynthesizingRef.current || isPlayingRef.current)) {
        await new Promise((r) => window.setTimeout(r, 400));
      }
    };

    void (async () => {
      const warmClip = async (clipText: string, skipTs: boolean) => {
        const clean = (clipText || "").trim();
        if (clean.length < 2 || cancelled) return;
        const chunks = splitIntoSpeechChunks(clean, { fastFirstChunk: skipTs });
        for (const chunk of chunks) {
          if (cancelled) return;
          await waitWhileBusy();
          if (cancelled) return;
          try {
            await prefetchSpeech({
              text: chunk.text,
              lang: activeLang,
              voice: activeVoice,
              rate: activeRate,
              skipTimestamps: skipTs,
              signal: abort.signal,
            });
          } catch {
            // Non-fatal background warm failure
          }
        }
      };

      // Warm reusable end-of-tour prompt once for all pages
      const promptKey = `prompts:${activeLang}:${activeVoice}:${activeRate}`;
      if (!warmedAudioPagesRef.current.has(promptKey)) {
        await warmClip(buildTourEndMessage(activeLang), true);
        warmedAudioPagesRef.current.add(promptKey);
      }

      // Order: current page first, then page 1..total sequentially
      const curPg = bookSession.currentPage;
      const order: number[] = [curPg];
      for (let p = 1; p <= total; p += 1) {
        if (p !== curPg) order.push(p);
      }

      for (const pgNum of order) {
        if (cancelled) return;
        const warmKey = `${sid}:${pgNum}:${activeLang}:${activeVoice}:${activeRate}`;
        if (warmedAudioPagesRef.current.has(warmKey)) continue;

        const cacheKey = `${sid}:${pgNum}`;
        let pageDoc = pageCacheRef.current.get(cacheKey);
        if (!pageDoc) {
          await waitWhileBusy();
          if (cancelled) return;
          try {
            const res = await fetch(
              `/api/v1/sessions/${encodeURIComponent(sid)}/pages/${pgNum}`,
              { signal: abort.signal }
            );
            if (!res.ok || cancelled) continue;
            pageDoc = (await res.json()) as DocumentAnalysisResponse;
            setBoundedMap(pageCacheRef.current, cacheKey, pageDoc, PAGE_CACHE_MAX);
          } catch {
            if (cancelled) return;
            continue;
          }
        }

        const pageBlocks = (pageDoc.pages[0]?.blocks ?? []).filter((b) => !isDecorativeBlock(b));
        if (pageBlocks.length === 0) {
          warmedAudioPagesRef.current.add(warmKey);
          continue;
        }

        const tutorKey = `${pageDoc.session_id}:${pageDoc.pages[0]?.page_number ?? pgNum}:${activeLang}`;
        let notes = prefetchedTutorNotesRef.current.get(tutorKey) || {};
        if (narrationModeRef.current === "teach" && Object.keys(notes).length === 0) {
          await waitWhileBusy();
          if (cancelled) return;
          try {
            notes = await fetchPageTutorNarrations(pageBlocks, activeLang, "teach");
            if (Object.keys(notes).length > 0 && !cancelled) {
              setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, notes, TUTOR_CACHE_MAX);
            }
          } catch {
            // Fall back to raw block text cleanly
          }
        }

        // Warm every clip in exact playback order:
        // diagram intro -> block narration -> every Guided Tour / Equation Drill-Down step
        for (const blk of pageBlocks) {
          if (cancelled) return;
          const note = notes[blk.block_id];
          if (blk.block_type === "diagram") {
            const headline = getBlockHeadline(blk, activeLang);
            const introClip =
              activeLang === "hi"
                ? `आगे का आरेख है: ${headline}।`
                : `The upcoming diagram is ${headline}.`;
            await warmClip(introClip, true);
          }
          const text = note?.narration || getDisplayText(blk, activeLang);
          await warmClip(text, false);

          const tourSteps = getTourStepsForBlock(blk, note, activeLang);
          for (const st of tourSteps) {
            if (cancelled) return;
            await warmClip(st.narration, false);
          }
        }

        // Warm this page's end-of-page spoken prompt before the reader reaches the bottom
        await warmClip(buildPageEndMessage(pgNum, pgNum < total, activeLang), true);

        warmedAudioPagesRef.current.add(warmKey);
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [editionInfo.isResolved, isTeacherEdition, isStudentInLiveRoom, appScreen, visionSettings.screenReaderMode, askOpen, quizOpen, bookSession?.sessionId, bookSession?.totalPages, bookSession?.currentPage, lang, rate, selectedVoice]);

  const speakAnnouncementRef = useRef<(text: string, preserveStatus?: boolean, forceSpeak?: boolean) => void>(() => {});
  const speakAnnouncement = useCallback((text: string, preserveStatus = false, forceSpeak = false) => {
    const clean = text.trim();
    if (!clean) return;
    // Always expose status via the persistent NVDA/JAWS live announcer
    announceToScreenReader(clean, "polite");
    if (!preserveStatus) {
      setStatusMessage(clean);
    }
    // In Screen-Reader First mode or Teacher Edition (unless explicitly previewing), NEVER auto-play TTS
    if (screenReaderModeRef.current || (isTeacherEditionRef.current && !forceSpeak)) {
      return;
    }
    const controller = controllerRef.current;
    if (!controller) return;
    const requestId = ++playRequestIdRef.current;
    const curLang = langRef.current;
    if (ttsWarmAbortRef.current) {
      ttsWarmAbortRef.current.abort();
      ttsWarmAbortRef.current = null;
    }
    continuousRef.current = false;
    setIsSpeakingNode(false);
    setIsGeneratingTutor(false);
    setIsPaused(false);
    setIsSynthesizing(true);
    void controller.play(
      {
        text: clean,
        lang: curLang,
        voice: voiceRef.current,
        rate: rateRef.current,
        skipTimestamps: true,
      },
      {
        onStart: ({ mode }) => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(true);
          setAudioMode(mode);
        },
        onFallback: () => {
          if (requestId !== playRequestIdRef.current) return;
          setAudioMode("browser");
          playEarcon("tick");
          setStatusMessage(buildFallbackStatusMessage(curLang));
        },
        onEnd: () => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
        },
        onError: (_err, code) => {
          if (requestId !== playRequestIdRef.current) return;
          setIsSynthesizing(false);
          setIsPlaying(false);
          if (code === "autoplay_blocked") {
            playAlertClip("tts_autoplay_blocked", curLang, {
              earcon: "error",
              screenReaderMode: screenReaderModeRef.current,
            });
          } else if (code === "unavailable") {
            playAlertClip("tts_unavailable", curLang, {
              earcon: "error",
              screenReaderMode: screenReaderModeRef.current,
            });
          }
        },
      }
    );
  }, []);
  speakAnnouncementRef.current = speakAnnouncement;

  const whereAmIToggleRef = useRef(false);

  const announceWhereAmI = useCallback(() => {
    const curLang = langRef.current;
    const pgNum = bookSessionRef.current?.currentPage ?? currentPage?.page_number ?? pageIdx + 1;
    const totalPg = bookSessionRef.current?.totalPages ?? doc.page_count ?? doc.pages.length;
    const activeBlk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
    const headline = activeBlk ? getBlockHeadline(activeBlk, curLang) : "";
    const stateLabel = isPlaying
      ? curLang === "hi"
        ? "पढ़ा जा रहा है"
        : "reading aloud"
      : isPaused
        ? curLang === "hi"
          ? "रोका गया"
          : "paused"
        : curLang === "hi"
          ? "तैयार"
          : "ready";
    const tourInfo =
      activeTourBlockIdRef.current && activeTourStepIndexRef.current >= 0
        ? curLang === "hi"
          ? `, गाइडेड टूर चरण ${activeTourStepIndexRef.current + 1}`
          : `, Guided Tour step ${activeTourStepIndexRef.current + 1}`
        : "";
    const msg =
      curLang === "hi"
        ? `आप पृष्ठ ${pgNum} / ${totalPg} पर हैं। ${headline ? `वर्तमान भाग: ${headline}` : ""}${tourInfo}। स्थिति: ${stateLabel}।`
        : `You are on page ${pgNum} of ${totalPg}. ${headline ? `Active section: ${headline}` : ""}${tourInfo}. Status: ${stateLabel}.`;
    whereAmIToggleRef.current = !whereAmIToggleRef.current;
    const liveMsg = whereAmIToggleRef.current ? msg : `${msg}\u00A0`;
    setStatusMessage(liveMsg);
    speakAnnouncement(msg, true);
  }, [activeBlockIndex, blocks, currentPage?.page_number, doc.page_count, doc.pages.length, isPaused, isPlaying, pageIdx, speakAnnouncement]);

  // Fallback focus guarantee for QuizDialog and Help Menu when opened
  useEffect(() => {
    if (!quizOpen && paletteMode === "closed") return;
    const t = window.setTimeout(() => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      if (!dialog) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && dialog.contains(active)) return;
      const firstFocusable = dialog.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (firstFocusable) firstFocusable.focus();
      else dialog.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [quizOpen, paletteMode]);

  const handlePreferencesPulled = useCallback((prefs: Record<string, unknown>) => {
    const allowedFonts: AccessibleFontId[] = ["default", "hyperlegible", "dyslexic"];
    if (typeof prefs.fontId === "string" && allowedFonts.includes(prefs.fontId as AccessibleFontId)) {
      const nextFont = prefs.fontId as AccessibleFontId;
      setFontId(nextFont);
      applyAccessibleFont(nextFont);
    }
    if (prefs.lang === "en" || prefs.lang === "hi") {
      setLang(prefs.lang);
      langRef.current = prefs.lang;
    }
    if (typeof prefs.rate === "number" && Number.isFinite(prefs.rate)) {
      const allowedRates: SpeechRate[] = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
      const closestRate = allowedRates.reduce((best, cur) =>
        Math.abs(cur - (prefs.rate as number)) < Math.abs(best - (prefs.rate as number)) ? cur : best
      );
      setRate(closestRate);
      rateRef.current = closestRate;
    }
    if (typeof prefs.readingRuler === "boolean") {
      setReadingRuler(prefs.readingRuler);
    }
  }, []);

  const handleOpenStudyTools = useCallback((tab: StudyToolsTab = "bookmarks") => {
    captureFocus();
    setStudyToolsTab(tab);
    setStudyToolsOpen(true);
  }, [captureFocus]);

  const studentActionsRef = useRef<{
    isStudentHome: () => boolean;
    isInLiveRoom: () => boolean;
    goToStudentHome: () => void;
    goToLibrary: () => void;
    openCommandPalette: () => void;
    toggleVoiceCmds: () => void;
    toggleScreenReaderMode: () => void;
    cycleQuickVisionProfile: () => void;
    focusJoinCode: () => void;
    joinLiveClass: () => void;
    toggleGuides: () => void;
    toggleDoubts: () => void;
    openAskTeacher: () => void;
    focusAssignments: () => void;
    refreshClasses: () => void;
    announceHomeStatus: () => void;
    raiseHand: () => void;
    toggleMic: () => void;
    toggleTeacherMute: () => void;
    toggleFollow: () => void;
    toggleAutoNotes: () => void;
    saveNoteNow: () => void;
    requestRepeat: () => void;
    openPushedQuiz: () => void;
    readReply: () => void;
    dismissReply: () => void;
    joinBgLiveClass: () => void;
    leaveClass: () => void;
  }>({
    isStudentHome: () => false,
    isInLiveRoom: () => false,
    goToStudentHome: () => {},
    goToLibrary: () => {},
    openCommandPalette: () => {},
    toggleVoiceCmds: () => {},
    toggleScreenReaderMode: () => {},
    cycleQuickVisionProfile: () => {},
    focusJoinCode: () => {},
    joinLiveClass: () => {},
    toggleGuides: () => {},
    toggleDoubts: () => {},
    openAskTeacher: () => {},
    focusAssignments: () => {},
    refreshClasses: () => {},
    announceHomeStatus: () => {},
    raiseHand: () => {},
    toggleMic: () => {},
    toggleTeacherMute: () => {},
    toggleFollow: () => {},
    toggleAutoNotes: () => {},
    saveNoteNow: () => {},
    requestRepeat: () => {},
    openPushedQuiz: () => {},
    readReply: () => {},
    dismissReply: () => {},
    joinBgLiveClass: () => {},
    leaveClass: () => {},
  });

  const dispatchVoiceActionRef = useRef<(cmd: VoiceCommandAction) => void>(() => {});
  dispatchVoiceActionRef.current = (cmd: VoiceCommandAction) => {
    const acts = studentActionsRef.current;
    switch (cmd.type) {
      case "go_home":
        acts.goToStudentHome();
        break;
      case "go_library":
        acts.goToLibrary();
        break;
      case "open_palette":
        acts.openCommandPalette();
        break;
      case "voice_off":
        setVoiceCmdsOn(false);
        {
          const offMsg =
            langRef.current === "hi"
              ? "हैंड्स-फ़्री वॉइस कमांड बंद।"
              : "Hands-free voice commands turned off.";
          setStatusMessage(offMsg);
          speakAnnouncement(offMsg);
        }
        break;
      case "focus_join_code":
        acts.focusJoinCode();
        break;
      case "join_live_class":
        acts.joinLiveClass();
        break;
      case "open_study_guides":
        acts.toggleGuides();
        break;
      case "open_doubts":
        if (acts.isInLiveRoom()) {
          classroomBarRef.current?.toggleDoubts();
        } else {
          acts.toggleDoubts();
        }
        break;
      case "ask_teacher":
        acts.openAskTeacher();
        break;
      case "open_assignments":
        acts.focusAssignments();
        break;
      case "refresh_classes":
        acts.refreshClasses();
        break;
      case "raise_hand":
        acts.raiseHand();
        break;
      case "toggle_mic":
        acts.toggleMic();
        break;
      case "toggle_teacher_mute":
        acts.toggleTeacherMute();
        break;
      case "toggle_follow":
        acts.toggleFollow();
        break;
      case "toggle_auto_notes":
        acts.toggleAutoNotes();
        break;
      case "save_note_now":
        acts.saveNoteNow();
        break;
      case "request_repeat":
        acts.requestRepeat();
        break;
      case "open_pushed_quiz":
        acts.openPushedQuiz();
        break;
      case "read_reply":
        acts.readReply();
        break;
      case "dismiss_reply":
        acts.dismissReply();
        break;
      case "leave_class":
        acts.leaveClass();
        break;
      case "toggle_sr_mode":
        acts.toggleScreenReaderMode();
        break;
      case "set_profile":
        applyVisionProfile(cmd.profile);
        playEarcon("toggleOn");
        break;
      case "cycle_profile":
        acts.cycleQuickVisionProfile();
        break;
      case "enable_audio":
        if (acts.isInLiveRoom()) {
          void classroomAudio.unlockAudio();
          playEarcon("success");
        } else {
          playAlertClip("not_in_live_class", langRef.current, {
            earcon: "error",
            screenReaderMode: screenReaderModeRef.current,
          });
        }
        break;
      case "open_quiz_smart":
        if (acts.isInLiveRoom()) {
          acts.openPushedQuiz();
        } else if (acts.isStudentHome()) {
          const opened = studentHomeRef.current?.openFirstPendingQuiz() ?? false;
          if (!opened) {
            acts.focusAssignments();
          }
        } else if (appScreenRef.current === "reader") {
          openQuizDialog();
        } else {
          acts.focusAssignments();
        }
        break;
      case "open_auth": {
        const authBtn = document.querySelector<HTMLButtonElement>(
          '[data-cloud-auth-btn="true"], [data-cloud-auth-btn], button[aria-label*="Sign in" i], button[aria-label*="Account" i]'
        );
        if (authBtn) {
          authBtn.click();
        } else {
          acts.goToStudentHome();
        }
        break;
      }
      case "dismiss_notice":
        if (acts.isInLiveRoom()) {
          classroomBarRef.current?.dismissReplyBanner();
        }
        break;
      case "sonify": {
        const targetDiagram =
          (inspectedBlock?.block_type === "diagram" ? inspectedBlock : null) ??
          blocksRef.current.find((b) => b.block_type === "diagram") ??
          (inspectedBlock && isInspectableBlock(inspectedBlock) ? inspectedBlock : null) ??
          blocksRef.current.find(isInspectableBlock) ??
          null;
        if (targetDiagram) {
          if (targetDiagram.block_id !== inspectedBlock?.block_id) {
            setInspectedBlockId(targetDiagram.block_id);
          }
          setSonifyTrigger((n) => n + 1);
        } else {
          handleSonifyActive();
        }
        break;
      }
      case "sonify_speed": {
        const speedBtn = document.querySelector<HTMLButtonElement>(
          'button[aria-keyshortcuts="Alt+Shift+S"], button[aria-label*="sonify sweep" i], button[aria-label*="सोनो गति" i]'
        );
        if (speedBtn) {
          speedBtn.click();
        } else {
          window.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "s",
              code: "KeyS",
              altKey: true,
              shiftKey: true,
              bubbles: true,
            })
          );
        }
        break;
      }
      case "math_tree":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          speakAnnouncement(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first."
          );
        } else {
          const targetEq =
            (inspectedBlock?.equation ? inspectedBlock : null) ??
            (blocksRef.current[activeBlockIndexRef.current]?.equation
              ? blocksRef.current[activeBlockIndexRef.current]
              : null) ??
            blocksRef.current.find((b) => Boolean(b.equation)) ??
            null;
          if (!targetEq) {
            playEarcon("error");
            speakAnnouncement(
              langRef.current === "hi"
                ? "इस पृष्ठ पर कोई समीकरण नहीं मिला।"
                : "No equation found on this page to explore."
            );
          } else {
            setActiveBlockId(targetEq.block_id);
            setExternalMathSync((prev) => ({
              equationId: targetEq.block_id,
              nodePath: null,
              tick: prev.tick + 1,
            }));
          }
        }
        break;
      case "dictionary":
        void handleDictionaryLookup();
        break;
      case "toggle_ruler":
        setReadingRuler((v) => !v);
        playEarcon("tick");
        break;
      case "study_tools":
        handleOpenStudyTools("bookmarks");
        break;
      case "open_parity":
        captureFocus();
        setParityTab("search");
        setParityOpen(true);
        break;
      case "next_equation":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
        } else {
          jumpToBlockType("equation");
        }
        break;
      case "next_table":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
        } else {
          jumpToBlockType("table");
        }
        break;
      case "toggle_tutor_mode":
        handleToggleNarrationMode();
        break;
      case "faster_speed": {
        const rates: SpeechRate[] = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
        const idx = rates.indexOf(rateRef.current);
        const next = rates[Math.min(rates.length - 1, idx + 1)];
        rateRef.current = next;
        setRate(next);
        controllerRef.current?.setPlaybackRate(next);
        playEarcon("tick");
        setStatusMessage(langRef.current === "hi" ? `वाचन गति: ${next} गुना।` : `Speech speed: ${next}x.`);
        break;
      }
      case "slower_speed": {
        const rates: SpeechRate[] = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
        const idx = rates.indexOf(rateRef.current);
        const next = rates[Math.max(0, idx - 1)];
        rateRef.current = next;
        setRate(next);
        controllerRef.current?.setPlaybackRate(next);
        playEarcon("tick");
        setStatusMessage(langRef.current === "hi" ? `वाचन गति: ${next} गुना।` : `Speech speed: ${next}x.`);
        break;
      }
      case "cycle_rate":
        handleCycleRate();
        break;
      case "cycle_voice":
        handleCycleVoice();
        break;
      case "toggle_magnifier":
        handleToggleMagnifier();
        break;
      case "reading_view":
        setViewMode("reading");
        playEarcon("tick");
        break;
      case "original_view":
        setViewMode("original");
        playEarcon("tick");
        break;
      case "toggle_earcons":
        handleToggleEarcons();
        break;
      case "toggle_number_shortcuts":
        handleToggleNumberShortcuts();
        break;
      case "invert_colors":
        updateVisionSetting({ invertDiagrams: !visionSettingsRef.current.invertDiagrams });
        playEarcon("tick");
        break;
      case "toggle_table_view": {
        const tblBtn = document.querySelector<HTMLButtonElement>(
          'button[aria-label*="table view" i], button[aria-label*="grid view" i], button[aria-label*="तालिका दृश्य" i]'
        );
        if (tblBtn) {
          tblBtn.click();
          playEarcon("tick");
        } else if (appScreenRef.current === "reader") {
          jumpToBlockType("table");
        } else {
          playEarcon("error");
        }
        break;
      }
      case "start_tour": {
        const blk = inspectedBlock ?? blocksRef.current[activeBlockIndexRef.current];
        if (blk && appScreenRef.current === "reader") {
          playTourStepRef.current(blk, 0, true);
        } else {
          playEarcon("error");
        }
        break;
      }
      case "export_brf":
        if (currentPage) {
          downloadBrailleBrf(docRef.current, currentPage, langRef.current, tutorNotesRef.current);
          playEarcon("success");
        } else {
          playEarcon("error");
        }
        break;
      case "export_svg": {
        const target =
          inspectedBlock && inspectedBlock.block_type === "diagram"
            ? inspectedBlock
            : blocksRef.current.find((b) => b.block_type === "diagram") ?? null;
        if (target) {
          downloadTactileDiagramSvg(target, langRef.current);
          playEarcon("success");
        } else {
          playEarcon("error");
        }
        break;
      }
      case "export_mp3":
        void handleExportPageMp3();
        break;
      case "export_pack":
        if (currentPage) {
          downloadOfflineStudyPackHtml(docRef.current, currentPage, langRef.current, tutorNotesRef.current);
          playEarcon("success");
        } else {
          playEarcon("error");
        }
        break;
      case "toggle_auto_join": {
        const cb = document.getElementById("student-auto-join-live") as HTMLInputElement | null;
        if (cb) cb.click();
        break;
      }
      case "sync_doubts": {
        const syncBtn = document.querySelector<HTMLButtonElement>(
          '[data-sync-doubts-btn], button[aria-label*="Sync Now" i], button[aria-label*="सिंक" i]'
        );
        if (syncBtn) {
          syncBtn.click();
        } else {
          acts.toggleDoubts();
        }
        break;
      }
      case "toggle_auto_speak": {
        const cb = document.querySelector<HTMLInputElement>("[data-auto-speak-toggle]");
        if (cb) {
          cb.click();
        } else {
          playEarcon("toggleOff");
          speakAnnouncement(
            langRef.current === "hi"
              ? "पहले मेरे प्रश्न पैनल खोलें।"
              : "Open the My Doubts panel first to toggle auto-speak."
          );
        }
        break;
      }
      case "upload_file": {
        const fileBtn = document.querySelector<HTMLButtonElement>(
          'button[aria-label*="Upload" i], button[aria-label*="अपलोड" i], button[aria-label*="Import" i]'
        );
        if (fileBtn) {
          fileBtn.click();
        } else if (fileInputRef.current) {
          fileInputRef.current.click();
        }
        break;
      }
      case "voice_search": {
        const micBtn = document.querySelector<HTMLButtonElement>(
          'button[aria-label*="Voice search" i], button[aria-label*="Mic (M)" i], button[aria-label*="Stop voice search" i], button[aria-label*="रोकें" i]'
        );
        if (micBtn) micBtn.click();
        break;
      }
      case "quiz_option": {
        const dialog = document.querySelector("[role='dialog']");
        const k = String(cmd.option);
        if (dialog) {
          const ev = new KeyboardEvent("keydown", { key: k, code: `Digit${k}`, bubbles: true });
          dialog.dispatchEvent(ev);
          window.dispatchEvent(ev);
        }
        break;
      }
      case "quiz_repeat": {
        const dialog = document.querySelector("[role='dialog']");
        if (dialog) {
          const ev = new KeyboardEvent("keydown", { key: "r", code: "KeyR", bubbles: true });
          dialog.dispatchEvent(ev);
          window.dispatchEvent(ev);
        }
        break;
      }
      case "quiz_next": {
        const dialog = document.querySelector("[role='dialog']");
        if (dialog) {
          const ev = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true });
          dialog.dispatchEvent(ev);
          window.dispatchEvent(ev);
        }
        break;
      }
      case "set_lang":
        studyLangRef.current = cmd.lang;
        setStudyLang(cmd.lang);
        try {
          window.localStorage.setItem("stemsense.study_lang.v1", cmd.lang);
        } catch {
          // ignore
        }
        if (cmd.lang === "hi" || cmd.lang === "en") {
          handleLanguageChange(cmd.lang);
        } else {
          const nextVoice = getDefaultVoice(cmd.lang, voicesRef.current);
          voiceRef.current = nextVoice;
          setSelectedVoice(nextVoice);
          playEarcon("tick");
          setStatusMessage(`Study language set to ${cmd.lang.toUpperCase()}.`);
        }
        break;
      case "play_pause":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        if (pausedAtDiagramRef.current) handleContinueAfterDiagram();
        else handleTogglePlay();
        break;
      case "stop":
        stopPlayback(false);
        break;
      case "next":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        handleNextBlock();
        break;
      case "prev":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        handlePrevBlock();
        break;
      case "repeat":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        handleRepeatBlock();
        break;
      case "next_diagram":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        jumpToBlockType("diagram");
        break;
      case "next_page":
        handleTurnPage(1);
        break;
      case "prev_page":
        handleTurnPage(-1);
        break;
      case "jump_page":
        if (appScreenRef.current !== "reader" || !bookSessionRef.current) {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi"
              ? "इस दस्तावेज़ में पृष्ठ बदलना उपलब्ध नहीं है।"
              : "Page jump is unavailable right now.",
            "polite"
          );
          break;
        }
        void loadBookPage(
          bookSessionRef.current.sessionId,
          bookSessionRef.current.filename,
          bookSessionRef.current.totalPages,
          cmd.page
        );
        break;
      case "lang_hi":
        handleLanguageChange("hi");
        break;
      case "lang_en":
        handleLanguageChange("en");
        break;
      case "ask":
        openAskDialog();
        break;
      case "quiz":
        openQuizDialog();
        break;
      case "where_am_i":
        if (acts.isStudentHome()) {
          acts.announceHomeStatus();
        } else if (appScreenRef.current === "library") {
          speakAnnouncement(
            langRef.current === "hi"
              ? "STEMSense पुस्तकालय। नेविगेट करने के लिए तीर कुंजियाँ, खोलने के लिए एंटर, और सहायता के लिए 0 दबाएँ।"
              : "STEMSense Self-Study Library. Use arrow keys to browse, Enter to open, Shift+H for Student Home, or 0 for help."
          );
        } else {
          announceWhereAmI();
        }
        break;
      case "bookmark":
        if (appScreenRef.current !== "reader") {
          playEarcon("error");
          announceToScreenReader(
            langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
            "polite"
          );
          break;
        }
        handleQuickBookmark("");
        break;
      case "help":
        openHelpMenu();
        break;
    }
  };

  useEffect(() => {
    if (!voiceCmdsOn || isTeacherEdition) {
      voiceListenerRef.current?.stop();
      voiceListenerRef.current = null;
      return;
    }
    if (!isVoiceCommandsSupported()) {
      const msg =
        langRef.current === "hi"
          ? "इस ब्राउज़र में वॉइस कमांड उपलब्ध नहीं है।"
          : "Hands-free voice commands are unsupported in this browser (try Chrome or Edge).";
      setStatusMessage(msg);
      speakAnnouncement(msg);
      setVoiceCmdsOn(false);
      return;
    }
    const onMsg =
      langRef.current === "hi"
        ? "हैंड्स-फ़्री वॉइस कमांड चालू। बोलें: होम, लाइब्रेरी, अगला, दोहराओ, हाथ उठाएँ, या मदद।"
        : "Hands-free voice commands ON. Say home, library, next, repeat, raise hand, ask teacher, or help.";
    setStatusMessage(onMsg);
    announceToScreenReader(onMsg, "polite");
    // Stop any app audio/TTS BEFORE opening the microphone so we never transcribe our own voice.
    stopAllAppAudio();
    playEarcon("micReady");
    const listener = createVoiceCommandListener(
      studyLang,
      (action, raw) => {
        setStatusMessage(
          langRef.current === "hi" ? `कमांड सुना: ${raw}` : `Voice command: "${raw}"`
        );
        dispatchVoiceActionRef.current(action);
      },
      {
        onError: (err) => {
          if (err === "not-allowed" || err === "service-not-allowed") {
            playAlertClip("mic_blocked", langRef.current, {
              earcon: "error",
              screenReaderMode: screenReaderModeRef.current,
            });
          } else if (err && err !== "no-speech" && err !== "aborted") {
            playAlertClip("voice_cmd_error", langRef.current, {
              earcon: "error",
              srText: err,
              screenReaderMode: screenReaderModeRef.current,
            });
          }
        },
        onStatus: (errMsg) => {
          if (errMsg && errMsg !== "listening" && errMsg !== "paused" && errMsg !== "stopped") {
            setStatusMessage(errMsg);
          }
        },
      }
    );
    voiceListenerRef.current = listener;
    listener.start();
    if (shouldPauseVoiceRef.current) {
      listener.pause?.();
    }
    return () => {
      listener.stop();
      if (voiceListenerRef.current === listener) voiceListenerRef.current = null;
    };
  }, [voiceCmdsOn, isTeacherEdition, lang, studyLang, speakAnnouncement]);

  const handleQuickBookmark = useCallback(
    (note = "") => {
      const pgNum = bookSessionRef.current?.currentPage ?? currentPage?.page_number ?? pageIdx + 1;
      const activeBlk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
      const label = activeBlk ? getBlockHeadline(activeBlk, langRef.current) : `Page ${pgNum}`;
      const entry: BookmarkEntry = {
        id: `bm-${Date.now()}`,
        docKey: doc.filename.toLowerCase(),
        filename: doc.filename,
        pageNumber: pgNum,
        blockId: activeBlk?.block_id ?? "",
        label,
        note,
        createdAt: Date.now(),
      };
      setBookmarks((prev) => {
        const next = [entry, ...prev];
        saveBookmarks(next);
        return next;
      });
      setStatusMessage(
        langRef.current === "hi"
          ? `बुकमार्क सहेजा गया: पृष्ठ ${pgNum} · ${label}।`
          : `Bookmark saved: Page ${pgNum} · ${label}.`
      );
    },
    [activeBlockIndex, blocks, currentPage?.page_number, doc.filename, pageIdx]
  );

  const handleDictionaryLookup = useCallback(async () => {
    const curLang = langRef.current;
    const activeBlk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
    const note = activeBlk ? tutorNotesRef.current[activeBlk.block_id] : undefined;
    const sel =
      typeof window !== "undefined" ? (window.getSelection()?.toString() || "").trim() : "";
    const activeWordEl =
      typeof document !== "undefined"
        ? (document.querySelector('[data-active-word="true"]') as HTMLElement | null)
        : null;
    const activeWord = (activeWordEl?.textContent || "").replace(/[^\p{L}\p{N}'-]+/gu, "").trim();
    const targetTerm = sel || activeWord;

    if (!targetTerm) {
      const promptMsg =
        curLang === "hi"
          ? "कोई शब्द चुना नहीं गया है। किसी वाक्य को पढ़ें या शब्द चुनें, फिर D दबाएँ।"
          : "No word is highlighted right now. Press 5 to read a sentence or select a word, then press D.";
      setStatusMessage(promptMsg);
      speakAnnouncement(promptMsg);
      return;
    }

    // Match the exact targeted word against the tutor glossary for instant zero-latency definition
    const lowerTarget = targetTerm.toLowerCase();
    const glossaryHit = note?.glossary?.find(
      (g) => g.term.toLowerCase() === lowerTarget || g.term.toLowerCase().includes(lowerTarget)
    );
    if (glossaryHit) {
      const msg = `${glossaryHit.term}: ${glossaryHit.simple_meaning}`;
      setStatusMessage(msg);
      speakAnnouncement(msg);
      return;
    }

    setStatusMessage(
      curLang === "hi" ? `${targetTerm} का अर्थ खोजा जा रहा है…` : `Looking up "${targetTerm}"…`
    );
    try {
      const res = await fetch("/api/v1/tutor/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question:
            curLang === "hi"
              ? `${targetTerm} को एक छोटे सरल वाक्य में परिभाषित करें।`
              : `Define "${targetTerm}" in one short plain sentence for a student.`,
          page_context: pageContext,
          active_block_text: activeBlk ? getDisplayText(activeBlk, curLang) : "",
          lang: curLang,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { answer?: string };
      const ans = (data.answer || "").trim();
      if (ans) {
        setStatusMessage(ans);
        speakAnnouncement(ans);
      }
    } catch {
      // ignore
    }
  }, [activeBlockIndex, blocks, pageContext, speakAnnouncement]);

  const handleExportPageMp3 = useCallback(async () => {
    const curLang = langRef.current;
    const pgNum = bookSessionRef.current?.currentPage ?? currentPage?.page_number ?? pageIdx + 1;
    const text = blocks
      .map((blk) => tutorNotesRef.current[blk.block_id]?.narration || getDisplayText(blk, curLang))
      .filter(Boolean)
      .join("\n\n");
    if (!text) return;
    setIsExportingAudio(true);
    setStatusMessage(
      curLang === "hi" ? "पृष्ठ ऑडियो MP3 तैयार हो रहा है…" : "Generating downloadable page MP3…"
    );
    try {
      const res = await fetch("/api/v1/tts/export-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          lang: curLang,
          voice: voiceRef.current,
          rate: rateRef.current,
          filename: `${doc.filename.replace(/\.[^.]+$/, "")}-page-${pgNum}.mp3`,
          pronunciation_map: loadPronunciationMap(),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stemsense-page-${pgNum}.mp3`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMessage(
        curLang === "hi" ? "MP3 डाउनलोड शुरू हुआ।" : "Page MP3 downloaded."
      );
    } catch {
      setStatusMessage(
        curLang === "hi" ? "MP3 निर्यात विफल रहा।" : "Could not export page MP3 right now."
      );
    } finally {
      setIsExportingAudio(false);
    }
  }, [blocks, currentPage?.page_number, doc.filename, pageIdx]);

  const loadBookPage = useCallback(
    async (sessionId: string, filename: string, totalPages: number, targetPage: number) => {
      const clamped = Math.max(1, Math.min(totalPages, targetPage));
      const seq = ++pageLoadSeqRef.current;
      const cacheKey = `${sessionId}:${clamped}`;
      const curLang = langRef.current;

      if (pageLoadAbortRef.current) {
        pageLoadAbortRef.current.abort();
        pageLoadAbortRef.current = null;
      }
      cancelPrefetch();

      setErrorMessage(null);
      setFailedPageRequest(null);
      stopPlayback(true);
      setPageJumpInput(String(clamped));

      const cachedDoc = pageCacheRef.current.get(cacheKey);
      if (cachedDoc) {
        setIsAnalyzing(false);
        setAnalysisProgress(null);
        setBoundedMap(pageCacheRef.current, cacheKey, cachedDoc, PAGE_CACHE_MAX);
        setBookSession({ sessionId, filename, totalPages, currentPage: clamped });
        loadedDocKeyRef.current = syncDocKeyRef.current;
        pendingDocSwitchRef.current = null;
        applyNewDocument(cachedDoc, curLang);
        if (classroomRoleRef.current === "student") {
          const snapKey = `${syncDocKeyRef.current}::${clamped}`;
          const pendingSnap =
            syncedPageSnapshotsRef.current.get(snapKey) ??
            getSyncedPageContentRef.current?.(syncDocKeyRef.current, clamped) ??
            null;
          if (pendingSnap) {
            lastAppliedSyncedSigRef.current = "";
            applySyncedSnapshotToStudentRef.current?.(pendingSnap);
          }
        }
        const pageMsg =
          curLang === "hi"
            ? `अब आप पृष्ठ ${clamped} / ${totalPages} पर हैं। पढ़ने के लिए 5 दबाएँ।`
            : `Now on page ${clamped} of ${totalPages}. Press 5 to read.`;
        setStatusMessage(pageMsg);
        speakAnnouncement(pageMsg);
        scheduleNextPagePrefetch(sessionId, totalPages, clamped, curLang);
        return;
      }

      const abort = new AbortController();
      pageLoadAbortRef.current = abort;
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, 90000);

      setPendingDocTitle(filename);
      setAnalysisProgress(createInitialAnalysisProgress());
      setIsAnalyzing(true);
      setStatusMessage(
        curLang === "hi"
          ? `${filename} का पृष्ठ ${clamped}/${totalPages} तैयार किया जा रहा है…`
          : `Preparing page ${clamped} of ${totalPages} from ${filename}…`
      );
      try {
        const parsed = await fetchPageWithStreamFallback({
          sessionId,
          pageNumber: clamped,
          signal: abort.signal,
          parseErrorResponse: (res) => parseErrorResponse(res, curLang),
          onStage: (evt) => {
            if (seq !== pageLoadSeqRef.current) return;
            setAnalysisProgress((prev) => {
              const base = prev ?? createInitialAnalysisProgress();
              return {
                ...base,
                stage: evt.stage,
                step: evt.step,
                totalSteps: evt.total_steps || 5,
                label: evt.label || base.label,
                percent: Math.max(base.percent, Math.min(100, evt.percent)),
                totalBlocks:
                  typeof evt.total_blocks === "number" && evt.total_blocks > 0
                    ? evt.total_blocks
                    : base.totalBlocks,
                isFallback: false,
              };
            });
            if (evt.label) {
              setStatusMessage(evt.label);
            }
          },
          onBlockReady: (evt) => {
            if (seq !== pageLoadSeqRef.current) return;
            setAnalysisProgress((prev) => {
              const base = prev ?? createInitialAnalysisProgress();
              const existing = base.streamingBlocks;
              const deduped = existing.some((b) => b.block_id === evt.block.block_id)
                ? existing.map((b) => (b.block_id === evt.block.block_id ? evt.block : b))
                : [...existing, evt.block].sort(
                    (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)
                  );
              return {
                ...base,
                verifiedCount: evt.verified_count,
                totalBlocks:
                  evt.total_blocks > 0 ? evt.total_blocks : Math.max(base.totalBlocks, deduped.length),
                streamingBlocks: deduped,
              };
            });
            // Immediately prefetch Sentence-1 Kokoro audio for Block 1 so playback is ready
            if (
              !isTeacherEditionRef.current &&
              !screenReaderModeRef.current &&
              block1PrefetchedSeqRef.current !== seq &&
              !isDecorativeBlock(evt.block)
            ) {
              const blockText = getDisplayText(evt.block, curLang);
              const firstChunk = getFirstSpeechChunk(blockText);
              if (firstChunk) {
                block1PrefetchedSeqRef.current = seq;
                void prefetchSpeech({
                  text: firstChunk,
                  lang: curLang,
                  voice: voiceRef.current,
                  rate: rateRef.current,
                  skipTimestamps: false,
                });
              }
            }
          },
          onDone: (evt) => {
            if (seq !== pageLoadSeqRef.current) return;
            setAnalysisProgress((prev) => {
              const base = prev ?? createInitialAnalysisProgress();
              return {
                ...base,
                percent: 100,
                cached: evt.cached,
                elapsedMs: evt.elapsed_ms,
              };
            });
          },
          onFallback: () => {
            if (seq !== pageLoadSeqRef.current) return;
            setAnalysisProgress((prev) => ({
              ...(prev ?? createInitialAnalysisProgress()),
              isFallback: true,
            }));
          },
        });
        setBoundedMap(pageCacheRef.current, cacheKey, parsed, PAGE_CACHE_MAX);
        if (seq !== pageLoadSeqRef.current) return;
        setFailedPageRequest(null);
        setBookSession({ sessionId, filename, totalPages, currentPage: clamped });
        loadedDocKeyRef.current = syncDocKeyRef.current;
        pendingDocSwitchRef.current = null;
        applyNewDocument(parsed, curLang);
        if (classroomRoleRef.current === "student") {
          const snapKey = `${syncDocKeyRef.current}::${clamped}`;
          const pendingSnap =
            syncedPageSnapshotsRef.current.get(snapKey) ??
            getSyncedPageContentRef.current?.(syncDocKeyRef.current, clamped) ??
            null;
          if (pendingSnap) {
            lastAppliedSyncedSigRef.current = "";
            applySyncedSnapshotToStudentRef.current?.(pendingSnap);
          }
        }
        playEarcon("pageLoaded");
        const loadedBlocks = (parsed.pages[0]?.blocks ?? []).filter((b) => !isDecorativeBlock(b));
        const diagCnt = loadedBlocks.filter((b) => b.block_type === "diagram").length;
        const eqCnt = loadedBlocks.filter((b) => b.block_type === "equation").length;
        const loadedMsg =
          curLang === "hi"
            ? `अब आप पृष्ठ ${clamped} / ${totalPages} पर हैं। ${loadedBlocks.length} अनुभाग, ${diagCnt} आरेख। पढ़ने के लिए 5 दबाएँ।`
            : `Now on page ${clamped} of ${totalPages}. ${loadedBlocks.length} sections, ${diagCnt} diagram${diagCnt === 1 ? "" : "s"}, ${eqCnt} equation${eqCnt === 1 ? "" : "s"}. Press 5 to read.`;
        setStatusMessage(loadedMsg);
        speakAnnouncement(loadedMsg);
        scheduleNextPagePrefetch(sessionId, totalPages, clamped, curLang);
      } catch (err) {
        if (seq !== pageLoadSeqRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError" && !timedOut) {
          if (bookSessionRef.current) {
            setPageJumpInput(String(bookSessionRef.current.currentPage));
          }
          return;
        }
        if (bookSessionRef.current) {
          setPageJumpInput(String(bookSessionRef.current.currentPage));
        }
        setFailedPageRequest({ sessionId, filename, totalPages, targetPage: clamped });
        const rawErr = err instanceof Error ? err.message : "";
        const isExpiredSession =
          /not found|expired|404|नहीं मिला/i.test(rawErr);
        if (isExpiredSession) {
          const pruned = loadBookShelf().filter((entry) => entry.sessionId !== sessionId);
          try {
            window.localStorage.setItem("stemsense.bookshelf.v1", JSON.stringify(pruned));
          } catch {
            // ignore storage errors
          }
          setBookShelf(pruned);
        }
        const msg = timedOut
          ? curLang === "hi"
            ? `पृष्ठ ${clamped} लोड होने में बहुत समय लगा। पिछला पृष्ठ दिखाया जा रहा है — पुनः प्रयास करें।`
            : `Page ${clamped} took too long to load. Keeping your previous page visible — please try again.`
          : isExpiredSession
            ? curLang === "hi"
              ? `"${filename}" सत्र सर्वर पर समाप्त हो गया है। कृपया PDF पुनः अपलोड करें।`
              : `The uploaded session "${filename}" has expired on the server. Please re-upload the PDF.`
            : friendlyErrorText(
                err instanceof Error ? err.message : null,
                `Could not load page ${clamped} of ${filename}. Please try again.`,
                `पृष्ठ ${clamped} लोड नहीं हो सका। कृपया पुनः प्रयास करें।`,
                curLang
              );
        setErrorMessage(msg);
        speakAnnouncement(msg);
      } finally {
        window.clearTimeout(timeoutId);
        if (pageLoadAbortRef.current === abort) {
          pageLoadAbortRef.current = null;
        }
        if (seq === pageLoadSeqRef.current) {
          setIsAnalyzing(false);
          setAnalysisProgress(null);
        }
      }
    },
    [applyNewDocument, cancelPrefetch, parseErrorResponse, scheduleNextPagePrefetch, speakAnnouncement, stopPlayback]
  );

  loadBookPageRef.current = loadBookPage;

  const handleFileUpload = async (file: File) => {
    const seq = ++pageLoadSeqRef.current;
    const curLang = langRef.current;
    setUploadOpen(false);
    setErrorMessage(null);
    setFailedPageRequest(null);
    setPendingDocTitle(file.name);
    setSyncDocKey(file.name);
    setIsAnalyzing(true);
    stopPlayback(true);
    cancelPrefetch();
    if (pageLoadAbortRef.current) {
      pageLoadAbortRef.current.abort();
      pageLoadAbortRef.current = null;
    }
    if (ttsWarmAbortRef.current) {
      ttsWarmAbortRef.current.abort();
      ttsWarmAbortRef.current = null;
    }

    const abort = new AbortController();
    pageLoadAbortRef.current = abort;

    const isPdf = file.name.toLowerCase().endsWith(".pdf");
    const parsedPageNum = Number.parseInt(uploadPageNumber, 10);
    const startPage =
      isPdf && Number.isFinite(parsedPageNum) && parsedPageNum >= 1 ? parsedPageNum : 1;

    setStatusMessage(
      curLang === "hi"
        ? `${file.name} अपलोड किया जा रहा है…`
        : `Uploading ${file.name}…`
    );

    try {
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetch("/api/v1/sessions/upload", {
        method: "POST",
        body: formData,
        signal: abort.signal,
      });
      if (!uploadRes.ok) {
        throw new Error(await parseErrorResponse(uploadRes, curLang));
      }
      const meta = (await uploadRes.json()) as {
        session_id: string;
        filename: string;
        total_pages: number;
      };
      if (seq !== pageLoadSeqRef.current) return;
      pageCacheRef.current.clear();
      prefetchedTutorNotesRef.current.clear();
      if (pageLoadAbortRef.current === abort) {
        pageLoadAbortRef.current = null;
      }
      const clampedStart = Math.max(1, Math.min(meta.total_pages, startPage));
      await loadBookPage(meta.session_id, meta.filename, meta.total_pages, clampedStart);
    } catch (err) {
      if (seq !== pageLoadSeqRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const msg = friendlyErrorText(
        err instanceof Error ? err.message : null,
        "Could not open this file right now. Check that the reading service is running, or continue with the preloaded lesson.",
        "यह फ़ाइल अभी नहीं खुल सकी। सेवा चालू होने की जाँच करें, या पहले से लोड पाठ पढ़ना जारी रखें।",
        curLang
      );
      setErrorMessage(msg);
      speakAnnouncement(msg);
    } finally {
      if (pageLoadAbortRef.current === abort) {
        pageLoadAbortRef.current = null;
      }
      if (seq === pageLoadSeqRef.current) {
        setIsAnalyzing(false);
      }
    }
  };

  const handleSampleSelect = async (
    sample: NcertSampleInfo,
    options?: { preserveLanguage?: boolean }
  ) => {
    const seq = ++pageLoadSeqRef.current;
    const curLang = langRef.current;
    setSamplesOpen(false);
    setFailedPageRequest(null);
    cancelPrefetch();
    if (pageLoadAbortRef.current) {
      pageLoadAbortRef.current.abort();
      pageLoadAbortRef.current = null;
    }
    if (ttsWarmAbortRef.current) {
      ttsWarmAbortRef.current.abort();
      ttsWarmAbortRef.current = null;
    }
    const abort = new AbortController();
    pageLoadAbortRef.current = abort;

    setErrorMessage(null);
    setPendingDocTitle(sample.title);
    const targetSampleKey = `sample:${sample.sample_id}`;
    pendingDocSwitchRef.current = targetSampleKey;
    syncDocKeyRef.current = targetSampleKey;
    setSyncDocKey(targetSampleKey);
    bookSessionRef.current = null;
    setBookSession(null);
    setIsAnalyzing(true);
    stopPlayback(true);
    setStatusMessage(
      curLang === "hi"
        ? `नमूना लोड किया जा रहा है: ${sample.title}…`
        : `Loading sample: ${sample.title}…`
    );

    try {
      const res = await fetch(`/api/v1/samples/${encodeURIComponent(sample.sample_id)}/analyze`, {
        method: "POST",
        signal: abort.signal,
      });
      if (!res.ok) {
        throw new Error(await parseErrorResponse(res, curLang));
      }
      const parsed = (await res.json()) as DocumentAnalysisResponse;
      if (seq !== pageLoadSeqRef.current) return;

      pageCacheRef.current.clear();
      prefetchedTutorNotesRef.current.clear();
      bookSessionRef.current = null;
      setBookSession(null);

      // Update language and voice BEFORE applyNewDocument unless student sync preserves local prefs
      const nextLang: LanguageCode = options?.preserveLanguage
        ? langRef.current
        : sample.language.toLowerCase().startsWith("hi")
          ? "hi"
          : "en";
      if (!options?.preserveLanguage) {
        langRef.current = nextLang;
        setLang(nextLang);
        studyLangRef.current = nextLang;
        setStudyLang(nextLang);
        try {
          window.localStorage.setItem("stemsense.study_lang.v1", nextLang);
        } catch {
          // ignore
        }
        const nextVoice = getDefaultVoice(nextLang, voicesRef.current);
        voiceRef.current = nextVoice;
        setSelectedVoice(nextVoice);
      }

      loadedDocKeyRef.current = targetSampleKey;
      pendingDocSwitchRef.current = null;
      applyNewDocument(parsed, nextLang);
      if (classroomRoleRef.current === "student") {
        const pgNum = parsed.pages[0]?.page_number ?? 1;
        const snapKey = `${targetSampleKey}::${pgNum}`;
        const pendingSnap =
          syncedPageSnapshotsRef.current.get(snapKey) ??
          getSyncedPageContentRef.current?.(targetSampleKey, pgNum) ??
          null;
        if (pendingSnap) {
          lastAppliedSyncedSigRef.current = "";
          applySyncedSnapshotToStudentRef.current?.(pendingSnap);
        }
      }
    } catch (err) {
      if (seq !== pageLoadSeqRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const msg = friendlyErrorText(
        err instanceof Error ? err.message : null,
        `Could not load sample "${sample.title}". Please try again.`,
        `नमूना "${sample.title}" लोड नहीं हो सका। कृपया पुनः प्रयास करें।`,
        curLang
      );
      setErrorMessage(msg);
      speakAnnouncement(msg);
    } finally {
      if (pageLoadAbortRef.current === abort) {
        pageLoadAbortRef.current = null;
      }
      if (seq === pageLoadSeqRef.current) {
        if (pendingDocSwitchRef.current === targetSampleKey) {
          pendingDocSwitchRef.current = null;
        }
        setIsAnalyzing(false);
      }
    }
  };

  const prefetchAnnouncement = useCallback((text: string) => {
    if (isTeacherEditionRef.current || screenReaderModeRef.current) return;
    const clean = text.trim();
    if (!clean) return;
    prefetchSpeechChunks({
      text: clean,
      lang: langRef.current,
      voice: voiceRef.current,
      rate: rateRef.current,
      skipTimestamps: true,
      fastFirstChunk: true,
    });
  }, []);

  const jumpToBlockType = useCallback(
    (kind: "diagram" | "equation" | "table") => {
      const list = blocksRef.current;
      const matches = list.filter((b) => b.block_type === kind);
      if (matches.length === 0) {
        const msg =
          langRef.current === "hi"
            ? `इस पृष्ठ पर कोई ${kind === "diagram" ? "आरेख" : kind === "equation" ? "समीकरण" : "तालिका"} नहीं है।`
            : `No ${kind}s on this page.`;
        setStatusMessage(msg);
        speakAnnouncement(msg);
        return;
      }
      const currentIdx = activeBlockIndexRef.current;
      const nextAfter =
        matches.find((m) => list.findIndex((b) => b.block_id === m.block_id) > currentIdx) ??
        matches[0];
      setActiveBlockId(nextAfter.block_id);
      setInspectedBlockId(nextAfter.block_id);
      if (kind === "diagram" || kind === "table") {
        setInspectorFocusTrigger((n) => n + 1);
      }
      const curLang = langRef.current;
      const headline = getBlockHeadline(nextAfter, curLang);
      const jumpMsg =
        curLang === "hi"
          ? `अब आप ${headline} पर हैं। सुनने के लिए 5 दबाएँ।`
          : `Now at ${headline}. Press 5 to listen.`;
      setStatusMessage(jumpMsg);
      speakAnnouncement(jumpMsg);
    },
    [speakAnnouncement]
  );

  const handleToggleEarcons = useCallback(() => {
    if (isTeacherEditionRef.current) {
      setEarconsEnabled(false);
      return;
    }
    setEarconsOn((prev) => {
      const next = !prev;
      setEarconsEnabled(next);
      setStatusMessage(
        langRef.current === "hi"
          ? next
            ? "ध्वनि संकेत चालू।"
            : "ध्वनि संकेत बंद।"
          : next
            ? "Sound cues ON."
            : "Sound cues OFF."
      );
      return next;
    });
  }, []);

  const handleToggleNumberShortcuts = useCallback(() => {
    setNumberShortcutsOn((prev) => {
      const next = !prev;
      numberShortcutsOnRef.current = next;
      const msg =
        langRef.current === "hi"
          ? next
            ? "नंबर शॉर्टकट (1–9) चालू किए गए।"
            : "नंबर शॉर्टकट (1–9) बंद किए गए। मेनू के लिए 0 दबाएँ।"
          : next
            ? "Number shortcuts (1–9) ON."
            : "Number shortcuts (1–9) OFF. Press 0 anytime for the menu.";
      setStatusMessage(msg);
      speakAnnouncement(msg);
      return next;
    });
  }, [speakAnnouncement]);

  const handleSonifyActive = useCallback(() => {
    const target = inspectedBlock ?? blocksRef.current[activeBlockIndexRef.current];
    if (!target) return;
    const desc = sonifyBlock(target, langRef.current);
    setStatusMessage(desc);
  }, [inspectedBlock]);

  const handleCycleVoice = useCallback(() => {
    const pool = voicesRef.current.filter((v) => v.lang === langRef.current);
    if (pool.length === 0) return;
    const idx = pool.findIndex((v) => v.id === voiceRef.current);
    const next = pool[(idx + 1) % pool.length];
    voiceRef.current = next.id;
    setSelectedVoice(next.id);
    speakAnnouncement(
      langRef.current === "hi"
        ? `आवाज़ बदली गई: ${next.label}।`
        : `Voice set to ${next.label.split("(")[0].trim()}.`
    );
  }, [speakAnnouncement]);

  const handleCycleRate = useCallback(() => {
    const rates: SpeechRate[] = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
    const idx = rates.indexOf(rateRef.current);
    const next = rates[(idx + 1) % rates.length];
    rateRef.current = next;
    setRate(next);
    controllerRef.current?.setPlaybackRate(next);
    setStatusMessage(
      langRef.current === "hi" ? `वाचन गति: ${next} गुना।` : `Speech speed: ${next}x.`
    );
  }, []);

  const handleToggleNarrationMode = useCallback(() => {
    const next: NarrationMode = narrationModeRef.current === "teach" ? "verbatim" : "teach";
    narrationModeRef.current = next;
    setNarrationMode(next);
    const current = blocksRef.current[activeBlockIndexRef.current] ?? blocksRef.current[0];
    if ((isPlayingRef.current || isSynthesizingRef.current) && current) {
      playBlock(current, 0, continuousRef.current);
    } else {
      setStatusMessage(
        langRef.current === "hi"
          ? next === "teach"
            ? "सरल शिक्षक मोड चालू।"
            : "मूल पाठ मोड चालू: पाठ्यपुस्तक शब्दशः पढ़ी जाएगी।"
          : next === "teach"
            ? "Teacher mode ON: simplified explanations."
            : "Exact text mode ON: reading textbook word for word."
      );
    }
  }, [playBlock]);

  const speakNumberHelp = useCallback(() => {
    const isHi = langRef.current === "hi";
    const sr = screenReaderModeRef.current;
    const prefix = sr ? "Alt+Shift+" : "";
    if (classroomRoleRef.current === "student" && Boolean(classroomRoomCodeRef.current)) {
      speakAnnouncement(
        isHi
          ? `लाइव कक्षा शॉर्टकट। Alt+H हाथ उठाएँ, Alt+M माइक, Ctrl+Shift+M शिक्षक म्यूट, Alt+F अनुसरण, Alt+N ऑटो नोट्स, Alt+S नोट सहेजें, Alt+Q लाइव क्विज़, Alt+R उत्तर सुनें, Alt+D प्रश्न पैनल, Alt+U ऑडियो चालू, Alt+P दोहराएँ, Alt+L कक्षा छोड़ें। ${prefix}0 सहायता, Escape बंद करें।`
          : `Live class shortcuts. Alt+H raise hand, Alt+M toggle mic, Ctrl+Shift+M mute teacher, Alt+F follow teacher, Alt+N auto notes, Alt+S save note, Alt+Q live quiz, Alt+R read reply, Alt+D doubts drawer, Alt+U enable audio, Alt+P request repeat, Alt+L leave class. ${prefix}0 help menu, Escape close or stop.`
      );
      return;
    }
    if (isStudentHomeActiveRef.current) {
      speakAnnouncement(
        isHi
          ? `छात्र गृह शॉर्टकट। ${prefix}J लाइव कक्षा जुड़ें, ${prefix}Q असाइनमेंट और क्विज़, ${prefix}D मेरे प्रश्न, ${prefix}A शिक्षक से पूछें, ${prefix}N नोट्स और गाइड, ${prefix}L पुस्तकालय, ${prefix}R रीफ्रेश, ${prefix}P प्रोफ़ाइल बदलें, ${prefix}I स्थिति, ${prefix}V वॉइस कमांड, ${prefix}0 यह मेनू।`
          : `Student Home shortcuts. ${prefix}J join live class, ${prefix}Q assignments and quizzes, ${prefix}D my doubts, ${prefix}A ask teacher, ${prefix}N notes and guides, ${prefix}L library, ${prefix}R refresh, ${prefix}P cycle profile, ${prefix}I status, ${prefix}V voice commands, ${prefix}0 this help menu.`
      );
      return;
    }
    if (appScreenRef.current === "library") {
      speakAnnouncement(
        isHi
          ? `पुस्तकालय शॉर्टकट। तीर कुंजियाँ किताबें बदलें, Enter खोलें, 1 से 9 तेज़ लॉन्च, स्लैश खोजें, ${prefix}M वॉइस खोज, ${prefix}U फ़ाइल अपलोड, ${prefix}S सुइट, Ctrl+Shift+K कमांड पैलेट, ${prefix}V वॉइस कमांड, ${prefix}0 यह सहायता मेनू।`
          : `Library shortcuts. Arrows browse, Enter open, 1 to 9 quick launch, Slash search chapters, ${prefix}M voice search, ${prefix}U upload PDF or photo, ${prefix}S parity suite, Ctrl+Shift+K command palette, ${prefix}V voice commands, ${prefix}0 this help menu.`
      );
      return;
    }
    speakAnnouncement(
      isHi
        ? `रीडर शॉर्टकट। ${prefix}Space या 5 पढ़ें/रोकें, 1 पिछला, 2 दोहराएँ, 3 अगला, 4 प्रश्न पूछें, 6 क्विज़, 7 आरेख, 8 भाषा बदलें, 9 अगला पृष्ठ, Shift+9 पिछला पृष्ठ, ${prefix}S ध्वनि ग्राफ, ${prefix}E समीकरण ट्री, ${prefix}I मैं कहाँ हूँ, ${prefix}H पुस्तकालय, ${prefix}0 यह मेनू, Escape रोकें।`
        : `Reader shortcuts. ${prefix}Space or 5 play or pause, 1 previous, 2 repeat, 3 next, 4 ask this page, 6 quiz, 7 next diagram, 8 switch language, 9 next page, Shift+9 previous page, ${prefix}S sonify, ${prefix}E math tree, ${prefix}I where am I, ${prefix}H library, ${prefix}0 this help menu, Escape stop or close.`
    );
  }, [speakAnnouncement]);

  const handleToggleMagnifier = useCallback(() => {
    setMagnifierOpen((prev) => {
      const next = !prev;
      magnifierOpenRef.current = next;
      setStatusMessage(
        langRef.current === "hi"
          ? next
            ? "HD मैग्निफायर चालू।"
            : "HD मैग्निफायर बंद।"
          : next
            ? "HD Reading Magnifier ON."
            : "HD Reading Magnifier OFF."
      );
      return next;
    });
  }, []);

  const cycleTextScale = useCallback(() => {
    setTextScale((prev) => {
      const idx = TEXT_SCALES.indexOf(prev);
      const next = TEXT_SCALES[(idx + 1) % TEXT_SCALES.length];
      setStatusMessage(
        langRef.current === "hi"
          ? `टेक्स्ट आकार: ${next}%।`
          : `Text size set to ${next}%.`
      );
      return next;
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "paper" ? "contrast" : "paper";
      setStatusMessage(
        langRef.current === "hi"
          ? next === "contrast"
            ? "उच्च कंट्रास्ट थीम चालू।"
            : "पेपर थीम चालू।"
          : next === "contrast"
            ? "High Contrast theme ON."
            : "Paper theme ON."
      );
      return next;
    });
  }, []);

  const handleTurnPage = useCallback(
    (direction: 1 | -1) => {
      const bs = bookSessionRef.current;
      const curDoc = docRef.current;
      const curLang = langRef.current;
      if (bs && bs.totalPages > 1) {
        const target = bs.currentPage + direction;
        if (target < 1) {
          const msg =
            curLang === "hi"
              ? "आप पहले पृष्ठ पर हैं।"
              : "You are already on the first page.";
          setStatusMessage(msg);
          speakAnnouncement(msg);
          return;
        }
        if (target > bs.totalPages) {
          const msg =
            curLang === "hi"
              ? "आप अंतिम पृष्ठ पर हैं।"
              : "You are already on the last page.";
          setStatusMessage(msg);
          speakAnnouncement(msg);
          return;
        }
        setPageComplete(false);
        pageCompleteRef.current = false;
        void loadBookPageRef.current(bs.sessionId, bs.filename, bs.totalPages, target);
        return;
      }
      if (!bs && curDoc.pages.length > 1) {
        const targetIdx = pageIdxRef.current + direction;
        if (targetIdx < 0) {
          const msg =
            curLang === "hi"
              ? "आप पहले पृष्ठ पर हैं।"
              : "You are already on the first page.";
          setStatusMessage(msg);
          speakAnnouncement(msg);
          return;
        }
        if (targetIdx >= curDoc.pages.length) {
          const msg =
            curLang === "hi"
              ? "आप अंतिम पृष्ठ पर हैं।"
              : "You are already on the last page.";
          setStatusMessage(msg);
          speakAnnouncement(msg);
          return;
        }
        stopPlayback(true);
        setPageIdx(targetIdx);
        const targetBlocks = curDoc.pages[targetIdx].blocks.filter((b) => !isDecorativeBlock(b));
        setActiveBlockId(targetBlocks[0]?.block_id ?? null);
        setInspectedBlockId(pickDefaultInspected(targetBlocks));
        const pgNum = curDoc.pages[targetIdx].page_number;
        const msg =
          curLang === "hi"
            ? `पृष्ठ ${pgNum} खोला गया।`
            : `Opened page ${pgNum}.`;
        setStatusMessage(msg);
        speakAnnouncement(msg);
        return;
      }
      const msg =
        curLang === "hi"
          ? "इस पाठ में केवल एक पृष्ठ है।"
          : "This document has only one page.";
      setStatusMessage(msg);
      speakAnnouncement(msg);
    },
    [speakAnnouncement, stopPlayback]
  );

  const openAskDialog = useCallback(() => {
    if (appScreenRef.current !== "reader") {
      playEarcon("error");
      announceToScreenReader(
        langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
        "polite"
      );
      return;
    }
    captureFocus();
    stopPlayback(true, true);
    setAskOpen(true);
  }, [captureFocus, stopPlayback]);

  const openQuizDialog = useCallback(() => {
    if (appScreenRef.current !== "reader") {
      playEarcon("error");
      announceToScreenReader(
        langRef.current === "hi" ? "पहले कोई पुस्तक पृष्ठ खोलें।" : "Open a book page first.",
        "polite"
      );
      return;
    }
    captureFocus();
    stopPlayback(true, true);
    setQuizOpen(true);
  }, [captureFocus, stopPlayback]);

  const openHelpMenu = useCallback(() => {
    captureFocus();
    setPaletteMode("help");
    speakNumberHelp();
  }, [captureFocus, speakNumberHelp]);

  const commands: PaletteCommand[] = useMemo(
    () => [
      {
        id: "play",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "पढ़ो" : "play",
        label: lang === "hi" ? "पढ़ें / रोकें" : "Read / Pause Page",
        shortcut: "Space / 5",
        description:
          lang === "hi"
            ? "वाचन शुरू करें, रोकें या फिर जारी रखें"
            : "Start, pause, or resume narrated reading",
        run: () => (pausedAtDiagramRef.current ? handleContinueAfterDiagram() : handleTogglePlay()),
      },
      {
        id: "prev-block",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "पिछला" : "previous",
        label: lang === "hi" ? "पिछला अनुभाग / चरण" : "Previous Section or Step",
        shortcut: "1",
        description:
          lang === "hi"
            ? "एक अनुभाग या आरेख चरण पीछे जाएँ"
            : "Step back one section or diagram tour step",
        run: handlePrevBlock,
      },
      {
        id: "repeat",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "दोहराओ" : "repeat",
        label: lang === "hi" ? "दोहराएँ" : "Repeat Current Section or Step",
        shortcut: "2",
        description:
          lang === "hi"
            ? "वर्तमान अनुभाग या आरेख चरण फिर से सुनें"
            : "Replay the active section or diagram tour step",
        run: handleRepeatBlock,
      },
      {
        id: "next-block",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "अगला" : "next",
        label: lang === "hi" ? "अगला अनुभाग / चरण" : "Next Section or Step",
        shortcut: "3",
        description:
          lang === "hi"
            ? "एक अनुभाग या आरेख चरण आगे जाएँ"
            : "Step forward one section or diagram tour step",
        run: handleNextBlock,
      },
      {
        id: "ask",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "पूछो" : "ask",
        label: lang === "hi" ? "इस पृष्ठ से प्रश्न पूछें" : "Ask This Page",
        shortcut: "4",
        description:
          lang === "hi"
            ? "बोलकर या लिखकर प्रश्न पूछें"
            : "Ask a question aloud with microphone or type it",
        run: openAskDialog,
      },
      {
        id: "quiz",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "क्विज़" : "quiz",
        label: lang === "hi" ? "त्वरित जाँच प्रश्नोत्तरी" : "Quick Check Quiz",
        shortcut: "6",
        description:
          lang === "hi"
            ? "2 छोटे प्रश्नों से समझ जाँचें (उत्तर के लिए 1–4)"
            : "Check understanding with 2 spoken questions (press 1–4 to answer)",
        run: openQuizDialog,
      },
      {
        id: "jump-diagram",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "आरेख" : "diagram",
        label: lang === "hi" ? "अगला आरेख" : "Jump to Next Diagram",
        shortcut: "7",
        description:
          lang === "hi"
            ? "सीधे अगले चित्र या आरेख पर जाएँ"
            : "Move straight to the next diagram or figure",
        run: () => jumpToBlockType("diagram"),
      },
      {
        id: "lang",
        isSetting: true,
        group: lang === "hi" ? "सुलभता व दृश्य" : "Accessibility & Appearance",
        voicePhrase: lang === "hi" ? "अंग्रेज़ी" : "switch to hindi",
        label: lang === "hi" ? "अंग्रेज़ी / हिंदी बदलें" : "Switch English / Hindi",
        shortcut: "8",
        description:
          lang === "hi"
            ? "वाचन और आवाज़ को अंग्रेज़ी और हिंदी में बदलें"
            : "Switch reading, explanations, and voice between English and Hindi",
        run: () => handleLanguageChange(langRef.current === "en" ? "hi" : "en"),
      },
      {
        id: "next-page",
        label: lang === "hi" ? "अगला पृष्ठ" : "Next Book Page",
        shortcut: "9",
        description:
          lang === "hi"
            ? "दस्तावेज़ का अगला पृष्ठ खोलें"
            : "Load the next page of this book",
        run: () => handleTurnPage(1),
      },
      {
        id: "prev-page",
        label: lang === "hi" ? "पिछला पृष्ठ" : "Previous Book Page",
        shortcut: "Shift+9",
        description:
          lang === "hi"
            ? "दस्तावेज़ का पिछला पृष्ठ खोलें"
            : "Load the previous page of this book",
        run: () => handleTurnPage(-1),
      },
      {
        id: "stop",
        label: lang === "hi" ? "वाचन रोकें या लेंस बंद करें" : "Stop Reading / Close Lens",
        shortcut: "Esc",
        description:
          lang === "hi"
            ? "ऑडियो बंद करें या खुली हुई विंडो/लेंस बंद करें"
            : "Stop audio playback or close the open lens or dialog",
        run: () => {
          if (magnifierOpenRef.current) {
            handleToggleMagnifier();
          } else {
            stopPlayback(false);
          }
        },
      },
      {
        id: "help",
        group: lang === "hi" ? "नेविगेशन" : "Navigation",
        voicePhrase: lang === "hi" ? "मदद" : "help",
        label: lang === "hi" ? "सहायता व सभी कुंजियाँ सुनें" : "Help & Spoken Key Guide",
        shortcut: "0",
        description:
          lang === "hi"
            ? "यह मेनू खोलें और सभी नंबर कुंजियाँ सुनें"
            : "Open this guide and hear every number key aloud",
        run: openHelpMenu,
      },
      {
        id: "upload",
        label: lang === "hi" ? "PDF / फ़ोटो अपलोड करें" : "Upload PDF / Photo",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "अपने डिवाइस से पाठ्यपुस्तक PDF या फ़ोटो खोलें"
            : "Open a textbook PDF or image from your device",
        run: () => {
          captureFocus();
          setSamplesOpen(false);
          setUploadOpen(true);
        },
      },
      {
        id: "where-am-i",
        group: lang === "hi" ? "नेविगेशन" : "Navigation",
        voicePhrase: lang === "hi" ? "मैं कहाँ हूँ" : "where am i",
        label: lang === "hi" ? "मैं कहाँ हूँ? (स्थिति सुनें)" : "Where Am I? (Spoken Status)",
        shortcut: "I",
        description:
          lang === "hi"
            ? "पृष्ठ, वर्तमान आरेख/समीकरण, टूर चरण और वाचन स्थिति सुनें"
            : "Hear your current page, active section, tour step, and playback state",
        run: announceWhereAmI,
      },
      {
        id: "toggle-voice-commands",
        isSetting: true,
        group: lang === "hi" ? "सुलभता व दृश्य" : "Accessibility & Appearance",
        voicePhrase: lang === "hi" ? "वॉइस बंद" : "voice off",
        label:
          lang === "hi"
            ? `हैंड्स-फ़्री वॉइस कमांड: ${voiceCmdsOn ? "चालू" : "बंद"}`
            : `Hands-Free Voice Commands: ${voiceCmdsOn ? "ON" : "OFF"}`,
        shortcut: "V",
        description:
          lang === "hi"
            ? "बोलकर चलाएँ: 'होम', 'लाइब्रेरी', 'हाथ उठाओ', 'डाउट', 'अगला', 'दोहराओ'"
            : "Control with voice: 'home', 'library', 'raise hand', 'my doubts', 'next', 'quiz'",
        run: () => studentActionsRef.current.toggleVoiceCmds(),
      },
      {
        id: "study-tools-bookmarks",
        isSetting: true,
        label: lang === "hi" ? "अध्ययन उपकरण (बुकमार्क, उच्चारण, गणित, निर्यात)" : "Study Tools Hub (Bookmarks, Pronunciation, Shelf, Math, Export)",
        shortcut: "T",
        description:
          lang === "hi"
            ? "बुकमार्क, उच्चारण शब्दकोश, पुस्तकें, गणित श्रुतलेख, MP3 व ब्रेल निर्यात"
            : "Open Bookmarks, Pronunciation Editor, Book Shelf, Dictate Math, MP3/BRF/HTML/SVG Export",
        run: () => handleOpenStudyTools("bookmarks"),
      },
      {
        id: "quick-bookmark",
        label: lang === "hi" ? "इस भाग को बुकमार्क करें" : "Quick Bookmark Current Section",
        shortcut: "B",
        description:
          lang === "hi"
            ? "वर्तमान पृष्ठ और आरेख को बुकमार्क में सहेजें"
            : "Save the active page and section to your bookmarks",
        run: () => handleQuickBookmark(""),
      },
      {
        id: "dictionary-lookup",
        label: lang === "hi" ? "शब्दार्थ / शब्दकोश सुनें" : "Instant Glossary / Word Definition",
        shortcut: "D",
        description:
          lang === "hi"
            ? "वर्तमान शब्द या विषय की सरल परिभाषा तुरंत सुनें"
            : "Hear a 1-sentence plain definition of the selected term or active section",
        run: () => void handleDictionaryLookup(),
      },
      {
        id: "toggle-reading-ruler",
        isSetting: true,
        label:
          lang === "hi"
            ? `रीडिंग रूलर (स्क्रीन मास्क): ${readingRuler ? "चालू" : "बंद"}`
            : `Reading Ruler (Screen Mask): ${readingRuler ? "ON" : "OFF"}`,
        shortcut: "R",
        description:
          lang === "hi"
            ? "सक्रिय पंक्ति के ऊपर व नीचे का भाग हल्का धुंधला करें"
            : "Dim lines above and below the active word to reduce crowding",
        run: () => setReadingRuler((v) => !v),
      },
      {
        id: "open-pronunciation",
        isSetting: true,
        label: lang === "hi" ? "उच्चारण शब्दकोश संपादित करें" : "Pronunciation Dictionary Editor",
        shortcut: lang === "hi" ? "उपकरण" : "Tools",
        description:
          lang === "hi"
            ? "किसी भी वैज्ञानिक शब्द का बोलने का तरीका बदलें"
            : "Override how tricky STEM words or names are pronounced aloud",
        run: () => handleOpenStudyTools("pronunciation"),
      },
      {
        id: "open-dictate-math",
        isSetting: true,
        label: lang === "hi" ? "बोलकर गणित समीकरण लिखें" : "Dictate Math (Speech to LaTeX)",
        shortcut: lang === "hi" ? "उपकरण" : "Tools",
        description:
          lang === "hi"
            ? "बोलचाल के वाक्य को तुरंत LaTeX समीकरण में बदलें"
            : "Turn spoken math descriptions into clean rendered LaTeX",
        run: () => handleOpenStudyTools("math"),
      },
      {
        id: "export-mp3",
        isSetting: true,
        label: lang === "hi" ? "पृष्ठ ऑडियो MP3 डाउनलोड करें" : "Export Page Audio (MP3)",
        shortcut: lang === "hi" ? "निर्यात" : "Export",
        description:
          lang === "hi"
            ? "ऑफ़लाइन सुनने के लिए इस पृष्ठ की MP3 डाउनलोड करें"
            : "Download this page as an offline playable MP3 audio file",
        run: () => void handleExportPageMp3(),
      },
      {
        id: "open-braille-export",
        isSetting: true,
        label: lang === "hi" ? "ब्रेल व निर्यात सुइट खोलें" : "Open Braille & Export Suite",
        shortcut: lang === "hi" ? "निर्यात" : "Export",
        description:
          lang === "hi"
            ? "Math Tree, Braille Display, Tactile SVG, Import और Search खोलें"
            : "Open Math Tree, Braille Display, BANA Tactile SVG, Import, and Search",
        run: () => {
          captureFocus();
          setParityTab("math");
          setParityOpen(true);
        },
      },
      {
        id: "export-brf",
        isSetting: true,
        label: lang === "hi" ? "ब्रेल फ़ाइल डाउनलोड करें (.BRF)" : "Export Braille Ready File (.BRF)",
        shortcut: lang === "hi" ? "निर्यात" : "Export",
        description:
          lang === "hi"
            ? "रिफ़्रेशेबल ब्रेल डिस्प्ले व एम्बॉसर के लिए .BRF फ़ाइल"
            : "Export Grade-1/Nemeth-style text for refreshable Braille displays",
        run: () => {
          if (!currentPage) return;
          downloadBrailleBrf(doc, currentPage, langRef.current, tutorNotesRef.current);
          setStatusMessage(
            langRef.current === "hi" ? "ब्रेल .BRF फ़ाइल डाउनलोड हो रही है।" : "Downloading Braille .BRF file."
          );
        },
      },
      {
        id: "flag-teacher-review",
        isSetting: true,
        label: lang === "hi" ? "शिक्षक समीक्षा टिकट सहेजें" : "Flag Block for Teacher Review (JSON)",
        shortcut: lang === "hi" ? "निर्यात" : "Export",
        description:
          lang === "hi"
            ? "कम-विश्वास वाले आरेख/समीकरण का समीक्षा टिकट निर्यात करें"
            : "Export the active block with crop and confidence details for human review",
        run: () => {
          const blk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
          if (!currentPage || !blk) return;
          downloadTeacherReviewTicket(doc, currentPage, blk, langRef.current);
          setStatusMessage(
            langRef.current === "hi" ? "शिक्षक समीक्षा टिकट सहेजा गया।" : "Teacher review JSON exported."
          );
        },
      },
      ...VISION_PROFILES.map((prof) => ({
        id: `vision-${prof.id}`,
        isSetting: true,
        group: lang === "hi" ? "सुलभता व दृश्य" : "Accessibility & Appearance",
        voicePhrase: prof.id === "antiglare" ? "cycle profile" : undefined,
        label:
          lang === "hi"
            ? `दृष्टि प्रोफ़ाइल: ${prof.labelHi}${visionSettings.profile === prof.id ? " ✓" : ""}`
            : `Vision Profile: ${prof.labelEn}${visionSettings.profile === prof.id ? " ✓" : ""}`,
        shortcut: lang === "hi" ? "प्रोफ़ाइल" : "Profile",
        description: lang === "hi" ? prof.conditionHi : prof.conditionEn,
        run: () => applyVisionProfile(prof.id),
      })),
      {
        id: "toggle-invert-diagrams",
        isSetting: true,
        label:
          lang === "hi"
            ? `आरेख उलटें: ${visionSettings.invertDiagrams ? "चालू" : "बंद"}`
            : `Invert Diagrams (Anti-Glare): ${visionSettings.invertDiagrams ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "सफ़ेद पृष्ठभूमि की चमक कम करने के लिए सभी आरेख उलटें"
            : "Auto-invert white textbook figures and scans for photophobia or cataracts",
        run: () => updateVisionSetting({ invertDiagrams: !visionSettings.invertDiagrams }),
      },
      {
        id: "toggle-single-column",
        isSetting: true,
        label:
          lang === "hi"
            ? `एकल कॉलम (टनल विज़न): ${visionSettings.singleColumn ? "चालू" : "बंद"}`
            : `Single Focus Column (Tunnel Vision): ${visionSettings.singleColumn ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "दाईं पट्टी हटाकर संकीर्ण केंद्रीय कॉलम में पढ़ें"
            : "Keep reading in one narrow centered column without sideways eye scanning",
        run: () => updateVisionSetting({ singleColumn: !visionSettings.singleColumn }),
      },
      {
        id: "cycle-lens-style",
        isSetting: true,
        label:
          lang === "hi"
            ? `लेंस प्रकार: ${visionSettings.lensStyle === "glass" ? "तैरता ग्लास" : visionSettings.lensStyle === "band" ? "स्थिर पट्टी" : "बंद"}`
            : `Lens Style: ${visionSettings.lensStyle === "glass" ? "Floating Glass" : visionSettings.lensStyle === "band" ? "Stationary Band" : "Off"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "निस्टैग्मस / मैक्युलर डिजनरेशन के लिए स्थिर पट्टी चुनें"
            : "Switch between Floating Glass, Stationary Band (zero jumping), or Off",
        run: () => {
          const order: LensStyle[] = ["glass", "band", "off"];
          const next = order[(order.indexOf(visionSettings.lensStyle) + 1) % order.length];
          updateVisionSetting({ lensStyle: next });
          setMagnifierOpen(next !== "off");
          magnifierOpenRef.current = next !== "off";
        },
      },
      {
        id: "toggle-reduced-motion",
        isSetting: true,
        label:
          lang === "hi"
            ? `कम एनीमेशन: ${visionSettings.reducedMotion ? "चालू" : "बंद"}`
            : `Reduced Motion: ${visionSettings.reducedMotion ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "चक्कर/आँखों की थकान से बचने के लिए सभी एनीमेशन रोकें"
            : "Disable smooth scroll and transitions immediately for nystagmus/motion sensitivity",
        run: () => updateVisionSetting({ reducedMotion: !visionSettings.reducedMotion }),
      },
      {
        id: "toggle-screen-reader-mode",
        isSetting: true,
        group: lang === "hi" ? "सुलभता व दृश्य" : "Accessibility & Appearance",
        voicePhrase: lang === "hi" ? "स्क्रीन रीडर मोड" : "screen reader mode",
        label:
          lang === "hi"
            ? `स्क्रीन-रीडर प्रथम मोड: ${visionSettings.screenReaderMode ? "चालू" : "बंद"}`
            : `Screen-Reader First Mode: ${visionSettings.screenReaderMode ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "पूर्ण दृष्टिहीन उपयोगकर्ताओं के लिए बिना दृश्य लेंस व न्यूनतम शोर"
            : "Disables visual lens overlays and reduces duplicate live-region chatter for NVDA/JAWS",
        run: () => studentActionsRef.current.toggleScreenReaderMode(),
      },
      {
        id: "toggle-auto-pause-diagrams",
        isSetting: true,
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        label:
          lang === "hi"
            ? `आरेख विराम: ${autoPauseDiagrams ? "चालू" : "बंद"}`
            : `Pause at Diagrams: ${autoPauseDiagrams ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "टॉगल" : "Toggle",
        description:
          lang === "hi"
            ? "आरेख पर पहुँचकर स्वतः रुकें ताकि आप 1/2/3 कुंजियों से भाग सुन सकें"
            : "Automatically pause at diagrams so you can explore explanation nodes with 1/2/3 keys",
        run: () => setAutoPauseDiagrams((v) => !v),
      },
      {
        id: "export-study-pack",
        isSetting: true,
        label:
          lang === "hi"
            ? "ऑफ़लाइन स्टडी पैक डाउनलोड करें"
            : "Export Offline Study Pack (HTML)",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "इस पृष्ठ को स्क्रीन-रीडर HTML और प्रिंट योग्य स्पर्श आरेख सहित सहेजें"
            : "Save this page as a single offline screen-reader HTML bundle with tactile SVG outlines",
        run: () => {
          if (!currentPage) return;
          downloadOfflineStudyPackHtml(doc, currentPage, langRef.current, tutorNotesRef.current);
          setStatusMessage(
            langRef.current === "hi"
              ? "ऑफ़लाइन स्टडी पैक डाउनलोड हो रहा है।"
              : "Downloading offline accessible Study Pack HTML."
          );
        },
      },
      {
        id: "export-tactile-svg",
        isSetting: true,
        label:
          lang === "hi"
            ? "स्पर्श आरेख SVG डाउनलोड करें"
            : "Export Tactile Diagram Outline (SVG)",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "स्वेल-पेपर / प्रिंट के लिए उच्च-कंट्रास्ट काला-सफ़ेद आरेख डाउनलोड करें"
            : "Download a high-contrast black-and-white SVG outline for swell-paper tactile printing",
        run: () => {
          const target =
            inspectedBlock && inspectedBlock.block_type === "diagram"
              ? inspectedBlock
              : blocks.find((b) => b.block_type === "diagram") ?? null;
          if (!target || !downloadTactileDiagramSvg(target, langRef.current)) {
            setStatusMessage(
              langRef.current === "hi"
                ? "इस पृष्ठ पर कोई आरेख नहीं है।"
                : "No diagram on this page to export."
            );
            return;
          }
          setStatusMessage(
            langRef.current === "hi"
              ? "स्पर्श आरेख SVG डाउनलोड हो रहा है।"
              : "Downloading printable tactile SVG outline."
          );
        },
      },
      {
        id: "samples",
        label: lang === "hi" ? "NCERT नमूने देखें" : "Browse NCERT Samples",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "साथ दिए गए NCERT नमूना पृष्ठ चुनें"
            : "Pick from bundled NCERT sample pages",
        run: () => {
          captureFocus();
          setUploadOpen(false);
          setSamplesOpen(true);
        },
      },
      {
        id: "theme",
        isSetting: true,
        label: lang === "hi" ? "पेपर / उच्च कंट्रास्ट थीम" : "Switch Paper / High Contrast Theme",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "पेपर और उच्च कंट्रास्ट रंग मोड बदलें"
            : "Switch between warm paper and high contrast dark display",
        run: handleToggleTheme,
      },
      {
        id: "scale",
        isSetting: true,
        label:
          lang === "hi"
            ? `टेक्स्ट आकार बदलें (${textScale}%)`
            : `Cycle Text Size (${textScale}%)`,
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "100%, 115%, और 130% के बीच टेक्स्ट ज़ूम बदलें"
            : "Cycle text zoom between 100%, 115%, and 130%",
        run: cycleTextScale,
      },
      {
        id: "magnifier",
        isSetting: true,
        label:
          lang === "hi"
            ? `HD मैग्निफायर (${magnifierOpen ? "चालू" : "बंद"})`
            : `HD Reading Magnifier (${magnifierOpen ? "ON" : "OFF"})`,
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "बड़ा टेक्स्ट लेंस और आरेख ज़ूम लूप दिखाएँ"
            : "Show enlarged live text lens and optical diagram loupe",
        run: handleToggleMagnifier,
      },
      {
        id: "number-shortcuts",
        isSetting: true,
        label:
          lang === "hi"
            ? `नंबर शॉर्टकट (1–9): ${numberShortcutsOn ? "चालू" : "बंद"}`
            : `Number shortcuts: ${numberShortcutsOn ? "ON" : "OFF"}`,
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "एक-कुंजी 1–9 शॉर्टकट चालू या बंद करें (0 हमेशा काम करेगा)"
            : "Enable or disable single-key 1–9 shortcuts (0 always works)",
        run: handleToggleNumberShortcuts,
      },
      {
        id: "sonify",
        label: lang === "hi" ? "आरेख / ग्राफ़ की ध्वनि सुनें" : "Sonify Active Diagram or Graph",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "ग्राफ़ के उतार-चढ़ाव या सर्किट भागों को ध्वनि से सुनें"
            : "Hear a graph curve or sweep across diagram parts in stereo",
        run: handleSonifyActive,
      },
      {
        id: "jump-equation",
        label: lang === "hi" ? "अगला समीकरण" : "Jump to Next Equation",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "सीधे अगले गणितीय समीकरण पर जाएँ"
            : "Move straight to the next equation on this page",
        run: () => jumpToBlockType("equation"),
      },
      {
        id: "jump-table",
        label: lang === "hi" ? "अगली तालिका" : "Jump to Next Table",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "सीधे अगली डेटा तालिका पर जाएँ"
            : "Move straight to the next table on this page",
        run: () => jumpToBlockType("table"),
      },
      {
        id: "jump-page",
        label: lang === "hi" ? "पृष्ठ संख्या पर जाएँ" : "Jump to Page Number",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "सीधे किसी भी पृष्ठ संख्या पर जाएँ"
            : "Open the page number jump box",
        run: () => {
          if ((bookSession && bookSession.totalPages > 1) || doc.pages.length > 1) {
            captureFocus();
            setJumpPageOpen(true);
          }
        },
      },
      {
        id: "voice",
        isSetting: true,
        label: lang === "hi" ? "आवाज़ बदलें" : "Cycle Voice",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "अगली उपलब्ध वाचन आवाज़ चुनें"
            : "Switch to the next narrator voice",
        run: handleCycleVoice,
      },
      {
        id: "rate",
        isSetting: true,
        label: lang === "hi" ? "वाचन गति बदलें" : "Cycle Speech Speed",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "0.75x से 2.0x के बीच वाचन गति बदलें"
            : "Cycle speech speed between 0.75x and 2.0x",
        run: handleCycleRate,
      },
      {
        id: "mode",
        isSetting: true,
        label: lang === "hi" ? "शिक्षक / मूल पाठ मोड बदलें" : "Switch Teacher / Exact Text Mode",
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "सरल व्याख्या और शब्दशः पाठ्यपुस्तक पाठ के बीच बदलें"
            : "Switch between simplified explanations and exact textbook text",
        run: handleToggleNarrationMode,
      },
      {
        id: "earcons",
        isSetting: true,
        label:
          lang === "hi"
            ? `ध्वनि संकेत (${earconsOn ? "चालू" : "बंद"})`
            : `Sound Cues (${earconsOn ? "ON" : "OFF"})`,
        shortcut: lang === "hi" ? "मेनू" : "Menu",
        description:
          lang === "hi"
            ? "मृदु ध्वनि संकेत चालू या बंद करें"
            : "Mute or enable chimes for diagrams, equations, and page ends",
        run: handleToggleEarcons,
      },
      {
        id: "go-library-reader",
        group: lang === "hi" ? "नेविगेशन" : "Navigation",
        voicePhrase: lang === "hi" ? "लाइब्रेरी" : "open library",
        label: lang === "hi" ? "पुस्तकालय पर वापस जाएँ" : "Back to Library",
        shortcut: visionSettings.screenReaderMode ? "Alt+Shift+H" : "H",
        description:
          lang === "hi"
            ? "वर्तमान पुस्तक छोड़कर पुस्तकालय खोलें"
            : "Return to the Library screen",
        run: () => {
          stopPlayback();
          setAppScreen("library");
          speakAnnouncement(
            langRef.current === "hi" ? "पुस्तकालय खुल गया।" : "Returned to Library."
          );
        },
      },
      {
        id: "sonify-shortcut",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "सोनिफाई" : "sonify",
        label: lang === "hi" ? "सक्रिय आरेख / ग्राफ़ ध्वनि" : "Sonify Active Diagram",
        shortcut: visionSettings.screenReaderMode ? "Alt+Shift+S" : "S",
        description:
          lang === "hi"
            ? "आरेख की बाएँ-से-दाएँ ध्वनि सुनें (धीमी गति: Alt+Shift+S)"
            : "Play diagram left-to-right sonification (slow speed: Alt+Shift+S)",
        run: () => dispatchVoiceActionRef.current({ type: "sonify" }),
      },
      {
        id: "math-tree-shortcut",
        group: lang === "hi" ? "पठन नियंत्रण" : "Reading",
        voicePhrase: lang === "hi" ? "समीकरण ट्री" : "math tree",
        label: lang === "hi" ? "समीकरण ट्री एक्सप्लोरर खोलें" : "Explore Math Equation Tree",
        shortcut: visionSettings.screenReaderMode ? "Alt+Shift+E" : "E",
        description:
          lang === "hi"
            ? "वर्तमान समीकरण को भाग-दर-भाग समझें"
            : "Open interactive Math Tree Explorer on the active equation",
        run: () => dispatchVoiceActionRef.current({ type: "math_tree" }),
      },
      {
        id: "landmark-cycle-shortcut",
        group: lang === "hi" ? "नेविगेशन" : "Navigation",
        label: lang === "hi" ? "पैन / मुख्य भाग बदलें" : "Switch Landmark / Pane",
        shortcut: "F6",
        description:
          lang === "hi"
            ? "पुस्तक पृष्ठ और निरीक्षक पैनल के बीच फ़ोकस बदलें"
            : "Move keyboard focus between main textbook page and inspector panel",
        run: () => {
          const insp = document.querySelector<HTMLElement>(
            'aside[aria-label], [aria-label*="Inspector" i], [aria-label*="निरीक्षक"]'
          );
          if (insp && !insp.contains(document.activeElement)) {
            insp.focus({ preventScroll: true });
          } else {
            document.getElementById("reader-main")?.focus({ preventScroll: true });
          }
        },
      },
    ],
    [
      lang,
      textScale,
      bookSession,
      earconsOn,
      magnifierOpen,
      numberShortcutsOn,
      voiceCmdsOn,
      visionSettings.profile,
      visionSettings.screenReaderMode,
      captureFocus,
      cycleTextScale,
      handleContinueAfterDiagram,
      handleCycleRate,
      handleCycleVoice,
      handleLanguageChange,
      handleNextBlock,
      handlePrevBlock,
      handleRepeatBlock,
      handleSonifyActive,
      handleToggleEarcons,
      handleToggleMagnifier,
      handleToggleNarrationMode,
      handleToggleNumberShortcuts,
      handleTogglePlay,
      handleToggleTheme,
      handleTurnPage,
      jumpToBlockType,
      openAskDialog,
      openHelpMenu,
      openQuizDialog,
      stopPlayback,
    ]
  );

  // Unified Numpad / Top-Row 0–9 + Space + Esc controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (appScreen === "library" || parityOpen || studyToolsOpen) return;
      if (paletteMode !== "closed" || askOpen || quizOpen || jumpPageOpen) return;
      if (uploadOpen || samplesOpen) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      const inputType =
        tag === "input" ? (target as HTMLInputElement).type.toLowerCase() : "";
      const isTextTypingInput =
        tag === "textarea" ||
        Boolean(target?.isContentEditable) ||
        (tag === "input" &&
          !["range", "button", "checkbox", "radio", "submit"].includes(inputType));
      if (isTextTypingInput) {
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      // F6 / Shift+F6 landmark region cycling (Header -> Reading Pane -> Diagram/Tour Pane -> Audio Bar)
      if (e.key === "F6") {
        e.preventDefault();
        const isVisible = (el: HTMLElement | null): el is HTMLElement =>
          el instanceof HTMLElement &&
          el.getClientRects().length > 0 &&
          window.getComputedStyle(el).visibility !== "hidden";
        const headerEl = Array.from(document.querySelectorAll<HTMLElement>("header[aria-label]")).find(
          (el) => !el.closest("#reader-main") && isVisible(el)
        ) ?? null;
        const mainEl = (() => {
          const el = document.querySelector<HTMLElement>("main#reader-main");
          return isVisible(el) ? el : null;
        })();
        const asideEl = Array.from(document.querySelectorAll<HTMLElement>("aside[aria-label]")).find(
          isVisible
        ) ?? null;
        const footerEl = Array.from(document.querySelectorAll<HTMLElement>("footer[aria-label]")).find(
          isVisible
        ) ?? null;
        const regions = [headerEl, mainEl, asideEl, footerEl].filter(
          (el): el is HTMLElement => el instanceof HTMLElement
        );
        if (regions.length === 0) return;
        const active = document.activeElement as HTMLElement | null;
        // Check more-specific aside before containing #reader-main
        let idx = -1;
        if (active) {
          if (headerEl && headerEl.contains(active)) idx = regions.indexOf(headerEl);
          else if (asideEl && asideEl.contains(active)) idx = regions.indexOf(asideEl);
          else if (footerEl && footerEl.contains(active)) idx = regions.indexOf(footerEl);
          else if (mainEl && mainEl.contains(active)) idx = regions.indexOf(mainEl);
        }
        const delta = e.shiftKey ? -1 : 1;
        idx = idx < 0 ? 0 : (idx + delta + regions.length) % regions.length;
        const targetRegion = regions[idx];
        const candidates = Array.from(
          targetRegion.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter(isVisible);
        const firstFocusable =
          targetRegion === mainEl && asideEl
            ? candidates.find((el) => !asideEl.contains(el))
            : candidates[0];
        if (firstFocusable) {
          firstFocusable.focus();
        }
        if (!targetRegion.contains(document.activeElement)) {
          if (!targetRegion.hasAttribute("tabindex")) targetRegion.setAttribute("tabindex", "-1");
          targetRegion.focus();
        }
        return;
      }
      // In screenReaderMode (NVDA/JAWS Browse Mode), require Alt+Shift+<key> so bare single keys never collide.
      if (visionSettings.screenReaderMode) {
        if (!(e.altKey && e.shiftKey)) return;
      } else if (e.altKey) {
        return;
      }

      const insideTree = Boolean(target?.closest('[role="tree"]'));

      if (e.key === "Escape") {
        e.preventDefault();
        if (magnifierOpenRef.current) {
          setMagnifierOpen(false);
          magnifierOpenRef.current = false;
          setStatusMessage(
            langRef.current === "hi"
              ? "HD मैग्निफायर बंद किया गया।"
              : "HD Reading Magnifier closed."
          );
          restoreFocus(lensBtnRef.current);
          return;
        }
        stopAllAppAudio();
        stopPlayback(false);
        if (errorMessage) {
          setErrorMessage(null);
          setFailedPageRequest(null);
          speakAnnouncement(
            langRef.current === "hi" ? "त्रुटि संदेश हटाया गया।" : "Error dismissed."
          );
        }
        return;
      }

      const isNativeSpaceControl =
        insideTree ||
        tag === "button" ||
        tag === "a" ||
        tag === "select" ||
        tag === "summary" ||
        (tag === "input" && ["range", "checkbox", "radio", "submit"].includes(inputType));

      if (e.key === " " && !isNativeSpaceControl) {
        e.preventDefault();
        if (pausedAtDiagramRef.current) {
          handleContinueAfterDiagram();
        } else {
          handleTogglePlay();
        }
        return;
      }

      const digit = getNumberKeyDigit(e.code, e.key);
      if (digit === null) {
        if (!e.ctrlKey && !e.metaKey && (!e.altKey || (visionSettings.screenReaderMode && e.shiftKey))) {
          const lower = e.key.toLowerCase();
          if (lower === "h" && !e.shiftKey) {
            e.preventDefault();
            stopPlayback();
            setAppScreen("library");
            void speakAnnouncement(
              langRef.current === "hi" ? "पुस्तकालय खुल गया।" : "Returned to Library.",
            );
            return;
          }
          if (lower === "i" || lower === "w") {
            e.preventDefault();
            announceWhereAmI();
          } else if (lower === "b") {
            e.preventDefault();
            handleQuickBookmark("");
          } else if (lower === "d") {
            e.preventDefault();
            void handleDictionaryLookup();
          } else if (lower === "r") {
            if (errorMessage && failedPageRequest) {
              e.preventDefault();
              void loadBookPage(
                failedPageRequest.sessionId,
                failedPageRequest.filename,
                failedPageRequest.totalPages,
                failedPageRequest.targetPage
              );
            } else {
              e.preventDefault();
              setReadingRuler((v) => !v);
            }
          } else if (lower === "p" && errorMessage && failedPageRequest && failedPageRequest.targetPage > 1) {
            e.preventDefault();
            void loadBookPage(
              failedPageRequest.sessionId,
              failedPageRequest.filename,
              failedPageRequest.totalPages,
              failedPageRequest.targetPage - 1
            );
          } else if (lower === "t") {
            e.preventDefault();
            handleOpenStudyTools("bookmarks");
          } else if (lower === "v") {
            e.preventDefault();
            setVoiceCmdsOn((v) => !v);
          } else if (lower === "s") {
            e.preventDefault();
            const targetDiagram =
              (inspectedBlock?.block_type === "diagram" ? inspectedBlock : null) ??
              blocksRef.current.find((b) => b.block_type === "diagram") ??
              (inspectedBlock && isInspectableBlock(inspectedBlock) ? inspectedBlock : null) ??
              blocksRef.current.find(isInspectableBlock) ??
              null;
            if (targetDiagram) {
              if (targetDiagram.block_id !== inspectedBlock?.block_id) {
                setInspectedBlockId(targetDiagram.block_id);
              }
              setSonifyTrigger((n) => n + 1);
            } else {
              handleSonifyActive();
            }
          } else if (lower === "e") {
            e.preventDefault();
            const targetEq =
              (inspectedBlock?.equation ? inspectedBlock : null) ??
              (blocksRef.current[activeBlockIndexRef.current]?.equation
                ? blocksRef.current[activeBlockIndexRef.current]
                : null) ??
              blocksRef.current.find((b) => Boolean(b.equation)) ??
              null;
            if (!targetEq) {
              const msg =
                langRef.current === "hi"
                  ? "इस पृष्ठ पर कोई समीकरण नहीं मिला।"
                  : "No equation found on this page to explore.";
              setStatusMessage(msg);
              speakAnnouncement(msg);
              return;
            }
            setActiveBlockId(targetEq.block_id);
            setExternalMathSync((prev) => ({
              equationId: targetEq.block_id,
              nodePath: null,
              tick: prev.tick + 1,
            }));
          }
        }
        return;
      }

      // Always allow 0 (Help menu) so learners can re-enable shortcuts if turned off
      if (digit === 0) {
        e.preventDefault();
        openHelpMenu();
        return;
      }

      if (!numberShortcutsOnRef.current) return;

      switch (digit) {
        case 1:
          e.preventDefault();
          handlePrevBlock();
          break;
        case 2:
          e.preventDefault();
          handleRepeatBlock();
          break;
        case 3:
          e.preventDefault();
          handleNextBlock();
          break;
        case 4:
          e.preventDefault();
          openAskDialog();
          break;
        case 5:
          e.preventDefault();
          if (pausedAtDiagramRef.current) {
            handleContinueAfterDiagram();
          } else {
            handleTogglePlay();
          }
          break;
        case 6:
          e.preventDefault();
          openQuizDialog();
          break;
        case 7:
          e.preventDefault();
          jumpToBlockType("diagram");
          break;
        case 8:
          e.preventDefault();
          handleLanguageChange(langRef.current === "en" ? "hi" : "en");
          break;
        case 9:
          e.preventDefault();
          handleTurnPage(e.shiftKey ? -1 : 1);
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    appScreen,
    parityOpen,
    studyToolsOpen,
    paletteMode,
    askOpen,
    quizOpen,
    jumpPageOpen,
    uploadOpen,
    samplesOpen,
    errorMessage,
    failedPageRequest,
    loadBookPage,
    speakAnnouncement,
    visionSettings.screenReaderMode,
    handleTogglePlay,
    handleContinueAfterDiagram,
    handleNextBlock,
    handlePrevBlock,
    handleRepeatBlock,
    handleLanguageChange,
    handleTurnPage,
    jumpToBlockType,
    openAskDialog,
    openHelpMenu,
    openQuizDialog,
    restoreFocus,
    stopPlayback,
    announceWhereAmI,
    handleQuickBookmark,
    handleDictionaryLookup,
    handleOpenStudyTools,
    handleSonifyActive,
    inspectedBlock,
  ]);

  // Short-circuit ReadingMagnifier props when closed
  const magnifierData = useMemo(() => {
    if (!magnifierOpen) {
      return {
        headline: "",
        text: "",
        activeWordIndex: -1,
        activeSentenceIndex: -1,
        equationLatex: null as string | null,
      };
    }
    const activeBlk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
    const activeNote = activeBlk ? tutorNotes[activeBlk.block_id] : undefined;
    const activeTourSteps =
      activeBlk && activeTourBlockId === activeBlk.block_id
        ? getTourStepsForBlock(activeBlk, activeNote, lang)
        : [];
    const activeTourStep =
      activeTourStepIndex >= 0 && activeTourStepIndex < activeTourSteps.length
        ? activeTourSteps[activeTourStepIndex]
        : null;
    const baseHeadline = activeBlk ? getBlockHeadline(activeBlk, lang) : "";
    if (activeTourStep) {
      const stepLabel =
        lang === "hi"
          ? `चरण ${activeTourStepIndex + 1} / ${activeTourSteps.length}: ${activeTourStep.title}`
          : `Step ${activeTourStepIndex + 1} of ${activeTourSteps.length}: ${activeTourStep.title}`;
      return {
        headline: `${baseHeadline} · ${stepLabel}`,
        text: activeTourStep.narration,
        activeWordIndex,
        activeSentenceIndex,
        equationLatex: null as string | null,
      };
    }
    const magText = activeBlk
      ? narrationMode === "teach" && activeNote?.narration
        ? activeNote.narration
        : getDisplayText(activeBlk, lang)
      : "";
    const magLatex =
      activeBlk?.block_type === "equation" && activeBlk.equation?.latex
        ? activeBlk.equation.latex
        : null;
    return {
      headline: baseHeadline,
      text: magText,
      activeWordIndex,
      activeSentenceIndex,
      equationLatex: magLatex,
    };
  }, [
    magnifierOpen,
    blocks,
    activeBlockIndex,
    tutorNotes,
    activeTourBlockId,
    activeTourStepIndex,
    lang,
    narrationMode,
    activeWordIndex,
    activeSentenceIndex,
  ]);

  const hasNextPage = Boolean(
    (bookSession && bookSession.currentPage < bookSession.totalPages) ||
      (!bookSession && pageIdx + 1 < doc.pages.length)
  );
  const canPrevDock =
    activeBlockIndex > 0 ||
    activeTourStepIndex >= 0 ||
    Boolean(tourCompleteBlockId) ||
    pageComplete;
  const canNextDock =
    activeBlockIndex < Math.max(0, blocks.length - 1) ||
    activeTourStepIndex >= 0 ||
    Boolean(tourCompleteBlockId) ||
    hasNextPage;

  const reannouncePostDialogState = useCallback(
    (wasPageComplete: boolean, wasTourCompleteBid: string | null) => {
      if (wasPageComplete) {
        const bs = bookSessionRef.current;
        const curDoc = docRef.current;
        const curPageNum = bs
          ? bs.currentPage
          : (curDoc.pages[pageIdxRef.current]?.page_number ?? pageIdxRef.current + 1);
        const hasNext = bs
          ? bs.currentPage < bs.totalPages
          : pageIdxRef.current + 1 < curDoc.pages.length;
        speakAnnouncement(buildPageEndMessage(curPageNum, hasNext, langRef.current));
      } else if (wasTourCompleteBid) {
        speakAnnouncement(buildTourEndMessage(langRef.current));
      }
    },
    [speakAnnouncement]
  );

  const returnToLibrary = useCallback(() => {
    stopPlayback();
    setAppScreen("library");
    void speakAnnouncement(
      langRef.current === "hi" ? "पुस्तकालय खुल गया।" : "Returned to Library.",
    );
  }, [speakAnnouncement, stopPlayback]);

  const currentPageNumberForSync =
    bookSession?.currentPage ?? currentPage?.page_number ?? pageIdx + 1;

  const teacherSnapshot = useMemo(() => {
    const activeBlk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
    const sectionTitle = activeBlk ? getBlockHeadline(activeBlk, lang) : null;
    return {
      doc_id: syncDocKey || doc.filename || "demo",
      page: currentPageNumberForSync,
      active_block_id: activeBlk?.block_id ?? null,
      active_section_title: sectionTitle || null,
      active_figure_id: inspectedBlockId ?? null,
      tour_step:
        activeTourBlockId && activeTourStepIndex >= 0 ? activeTourStepIndex : null,
      math_equation_id: mathTreeState.equationId,
      math_node_path: mathTreeState.nodePath,
    };
  }, [
    syncDocKey,
    doc.filename,
    currentPageNumberForSync,
    blocks,
    activeBlockIndex,
    lang,
    inspectedBlockId,
    activeTourBlockId,
    activeTourStepIndex,
    mathTreeState.equationId,
    mathTreeState.nodePath,
  ]);

  const samplesRef = useRef(samples);
  samplesRef.current = samples;
  const inspectedBlockIdRef = useRef(inspectedBlockId);
  inspectedBlockIdRef.current = inspectedBlockId;

  const applyTeacherStateToStudent = useCallback(
    (state: RoomState) => {
      // Never mutate student's theme, language, voice, speed, or NVDA/JAWS mode.
      if (state.doc_id || typeof state.page === "number") {
        setAppScreen("reader");
      }

      const targetPage =
        typeof state.page === "number" && state.page >= 1 ? state.page : null;
      const targetDoc = state.doc_id ?? null;
      let switchingDoc = false;

      if (targetDoc && targetDoc !== syncDocKeyRef.current) {
        if (targetDoc.startsWith("sample:")) {
          const sid = targetDoc.slice("sample:".length);
          const found =
            samplesRef.current.find((s) => s.sample_id === sid) ??
            ({
              sample_id: sid,
              title: sid,
              subject: "",
              grade: "",
              language: langRef.current,
              page_number: targetPage ?? 1,
              highlight: "",
            } satisfies NcertSampleInfo);
          switchingDoc = true;
          syncDocKeyRef.current = targetDoc;
          setSyncDocKey(targetDoc);
          pendingDocSwitchRef.current = targetDoc;
          bookSessionRef.current = null;
          setBookSession(null);
          pendingSyncedPageRef.current = targetPage;
          pendingSyncedFigureRef.current = state.active_figure_id ?? null;
          pendingSyncedTourStepRef.current =
            typeof state.tour_step === "number" && state.tour_step >= 0
              ? state.tour_step
              : null;
          void handleSampleSelect(found, { preserveLanguage: true });
        } else if (targetDoc.startsWith("library:")) {
          const libId = targetDoc.slice("library:".length);
          if (libId) {
            switchingDoc = true;
            syncDocKeyRef.current = targetDoc;
            setSyncDocKey(targetDoc);
            pendingDocSwitchRef.current = targetDoc;
            setPendingDocTitle(libId);
            pendingSyncedFigureRef.current = state.active_figure_id ?? null;
            pendingSyncedTourStepRef.current =
              typeof state.tour_step === "number" && state.tour_step >= 0
                ? state.tour_step
                : null;
            void openLibraryPdfSession(libId, targetPage ?? 1)
              .then((info) =>
                loadBookPageRef.current(
                  info.session_id,
                  info.filename,
                  info.page_count,
                  info.requested_page
                )
              )
              .catch(() => {
                if (pendingDocSwitchRef.current === targetDoc) {
                  pendingDocSwitchRef.current = null;
                }
                // Keep student safe if library doc isn't present locally
              });
          }
        } else if (targetDoc === "demo" || targetDoc === SAMPLE_DOCUMENT.filename) {
          syncDocKeyRef.current = "demo";
          setSyncDocKey("demo");
          loadedDocKeyRef.current = "demo";
          pendingDocSwitchRef.current = null;
          bookSessionRef.current = null;
          setBookSession(null);
          applyNewDocument(SAMPLE_DOCUMENT, langRef.current);
        } else {
          // Teacher uploaded a custom PDF/image (or imported document): switch student
          // into a synced placeholder document so incoming snapshots render immediately.
          switchingDoc = true;
          pageLoadSeqRef.current += 1;
          if (pageLoadAbortRef.current) {
            pageLoadAbortRef.current.abort();
            pageLoadAbortRef.current = null;
          }
          setAnalysisProgress(null);
          setIsAnalyzing(false);
          syncDocKeyRef.current = targetDoc;
          setSyncDocKey(targetDoc);
          loadedDocKeyRef.current = targetDoc;
          pendingDocSwitchRef.current = null;
          bookSessionRef.current = null;
          setBookSession(null);
          setPendingDocTitle(targetDoc);
          pendingSyncedPageRef.current = targetPage;
          pendingSyncedFigureRef.current = state.active_figure_id ?? null;
          pendingSyncedTourStepRef.current =
            typeof state.tour_step === "number" && state.tour_step >= 0
              ? state.tour_step
              : null;
          lastAppliedSyncedSigRef.current = "";
          const desiredPage = targetPage ?? 1;
          const cachedSnap =
            syncedPageSnapshotsRef.current.get(`${targetDoc}::${desiredPage}`) ??
            getSyncedPageContentRef.current?.(targetDoc, desiredPage) ??
            null;
          const placeholderDoc: DocumentAnalysisResponse = {
            session_id: `synced:${targetDoc}`,
            filename: cachedSnap?.title || targetDoc,
            page_count: desiredPage,
            processing_ms: 0,
            warnings: [],
            pages: [
              {
                page_number: desiredPage,
                width_px: 0,
                height_px: 0,
                clean_page_image_path: "",
                crops: [],
                blocks: cachedSnap?.blocks?.length
                  ? mergeSyncedPageBlocks([], cachedSnap.blocks, desiredPage)
                  : [],
              },
            ],
          };
          applyNewDocument(placeholderDoc, langRef.current);
          if (cachedSnap) {
            lastAppliedSyncedSigRef.current = "";
            applySyncedSnapshotToStudent(cachedSnap);
          } else if (classroomRoomCodeRef.current) {
            const base = normalizeServerBaseUrl(activeTeacherServerUrlRef.current) || "";
            const roomCodeVal = classroomRoomCodeRef.current;
            void fetch(
              `${base}/api/rooms/${encodeURIComponent(roomCodeVal)}/page-content?doc_id=${encodeURIComponent(targetDoc)}&page_number=${desiredPage}`,
              { cache: "no-store" }
            )
              .then(async (res) => {
                if (!res.ok) return;
                const payload = (await res.json()) as { snapshot?: SyncedPageContent };
                if (payload.snapshot) {
                  applySyncedSnapshotToStudent(payload.snapshot);
                }
              })
              .catch(() => {
                // Snapshot will also arrive via live room push
              });
          }
        }
      }

      if (!switchingDoc && !pendingDocSwitchRef.current && targetPage !== null) {
        const bs = bookSessionRef.current;
        if (bs && bs.totalPages > 1) {
          if (bs.currentPage !== targetPage) {
            void loadBookPageRef.current(bs.sessionId, bs.filename, bs.totalPages, targetPage);
          }
        } else {
          const idx = docRef.current.pages.findIndex((p) => p.page_number === targetPage);
          if (idx >= 0 && idx !== pageIdxRef.current) {
            setPageIdx(idx);
          } else if (
            idx < 0 &&
            docRef.current.session_id.startsWith("synced:") &&
            classroomRoomCodeRef.current
          ) {
            const roomCodeVal = classroomRoomCodeRef.current;
            const docKeyVal = syncDocKeyRef.current;
            pendingSyncedPageRef.current = targetPage;
            const cachedSnap =
              syncedPageSnapshotsRef.current.get(`${docKeyVal}::${targetPage}`) ??
              getSyncedPageContentRef.current?.(docKeyVal, targetPage) ??
              null;
            if (cachedSnap) {
              applySyncedSnapshotToStudent(cachedSnap);
            } else {
              const base = normalizeServerBaseUrl(activeTeacherServerUrlRef.current) || "";
              void fetch(
                `${base}/api/rooms/${encodeURIComponent(roomCodeVal)}/page-content?doc_id=${encodeURIComponent(docKeyVal)}&page_number=${targetPage}`,
                { cache: "no-store" }
              )
                .then(async (res) => {
                  if (!res.ok) return;
                  const payload = (await res.json()) as { snapshot?: SyncedPageContent };
                  if (payload.snapshot) {
                    applySyncedSnapshotToStudent(payload.snapshot);
                  }
                })
                .catch(() => {
                  // Snapshot will arrive via live push
                });
            }
          }
        }
      }

      if (state.active_figure_id) {
        setInspectedBlockId(state.active_figure_id);
      }

      if (state.active_block_id) {
        setActiveBlockId(state.active_block_id);
      }

      if (typeof state.tour_step === "number" && state.tour_step >= 0) {
        const tourBid = state.active_figure_id ?? inspectedBlockIdRef.current;
        if (tourBid) {
          setActiveTourBlockId(tourBid);
          activeTourBlockIdRef.current = tourBid;
          setActiveTourStepIndex(state.tour_step);
          activeTourStepIndexRef.current = state.tour_step;
        }
      } else if (state.tour_step === null) {
        setActiveTourBlockId(null);
        activeTourBlockIdRef.current = null;
        setActiveTourStepIndex(-1);
        activeTourStepIndexRef.current = -1;
      }

      const nextNodePath = normalizeNodePath(state.math_node_path);
      setExternalMathSync((prev) => ({
        equationId: state.math_equation_id ?? null,
        nodePath: nextNodePath,
        tick: prev.tick + 1,
      }));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyNewDocument]
  );

  // Apply deferred figure/tour/page once a synced document finishes loading
  useEffect(() => {
    const deferredPage = pendingSyncedPageRef.current;
    if (deferredPage !== null && doc.pages.length > 0) {
      const idx = doc.pages.findIndex((p) => p.page_number === deferredPage);
      if (idx >= 0) {
        setPageIdx(idx);
      }
      pendingSyncedPageRef.current = null;
    }
    const deferredFig = pendingSyncedFigureRef.current;
    if (deferredFig && currentPage?.blocks.some((b) => b.block_id === deferredFig)) {
      setInspectedBlockId(deferredFig);
      pendingSyncedFigureRef.current = null;
    }
    const deferredTour = pendingSyncedTourStepRef.current;
    if (deferredTour !== null && deferredTour >= 0) {
      const bid = deferredFig ?? inspectedBlockIdRef.current;
      if (bid && currentPage?.blocks.some((b) => b.block_id === bid)) {
        setActiveTourBlockId(bid);
        activeTourBlockIdRef.current = bid;
        setActiveTourStepIndex(deferredTour);
        activeTourStepIndexRef.current = deferredTour;
        pendingSyncedTourStepRef.current = null;
      }
    }
  }, [doc, currentPage]);

  const handleOpenPushedQuiz = useCallback(
    (quiz: PushedQuiz) => {
      captureFocus();
      stopPlayback(true, true);
      setPushedQuizForDialog(quiz);
      setQuizOpen(true);
    },
    [captureFocus, stopPlayback]
  );

  const [editionHomeDismissed, setEditionHomeDismissed] = useState(false);
  const CLASS_ENDED_NOTICE_KEY = "stemsense.class_ended_notice.v1";
  const [classEndedNotice, setClassEndedNotice] = useState<string | null>(null);
  const [classEndingState, setClassEndingState] = useState<"idle" | "saving" | "saved">("idle");
  const classEndingTimerRef = useRef<number | null>(null);
  const classEndingReturnBtnRef = useRef<HTMLButtonElement | null>(null);
  const notesRecorderRef = useRef<UseClassNotesRecorderResult | null>(null);
  const [selfStudyDoubt, setSelfStudyDoubt] = useState<{
    open: boolean;
    question: string;
    aiAnswer: string;
  }>({ open: false, question: "", aiAnswer: "" });

  const finalizeStudentClassEnd = useCallback(() => {
    if (classEndingTimerRef.current !== null) {
      window.clearTimeout(classEndingTimerRef.current);
      classEndingTimerRef.current = null;
    }
    const notice =
      langRef.current === "hi"
        ? "कक्षा समाप्त हो गई — आपके नोट्स और रिकॉर्डिंग सहेज लिए गए हैं।"
        : "Class ended — your notes and recording were saved.";
    try {
      window.sessionStorage.setItem(CLASS_ENDED_NOTICE_KEY, notice);
    } catch {
      // ignore
    }
    setClassEndedNotice(notice);
    setClassEndingState("idle");
    if (editionInfo.edition === "student") {
      setEditionHomeDismissed(false);
      setAppScreen("library");
    }
    setStatusMessage(notice);
  }, [editionInfo.edition]);

  useEffect(() => {
    return () => {
      if (classEndingTimerRef.current !== null) {
        window.clearTimeout(classEndingTimerRef.current);
        classEndingTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (classEndingState !== "idle") {
      classEndingReturnBtnRef.current?.focus();
    }
  }, [classEndingState]);

  const handleRoomEnded = useCallback(
    (endedRole?: RoomRole | null) => {
      const roleNow = endedRole ?? classroomRoleRef.current;
      if (roleNow === "student") {
        stopPlayback();
        setQuizOpen(false);
        setPushedQuizForDialog(null);
        setAskOpen(false);
        const isHiNow = langRef.current === "hi";
        const savingMsg = isHiNow
          ? "कक्षा समाप्त हो गई है। आपके कक्षा नोट्स और रिकॉर्डिंग सहेजे जा रहे हैं..."
          : "Class has ended. Saving your class notes and recording...";
        setClassEndingState("saving");
        setStatusMessage(savingMsg);
        playAlertClip("class_ended", langRef.current, {
          earcon: "pageEnd",
          srText: savingMsg,
          screenReaderMode: screenReaderModeRef.current,
        });

        const startedAt = Date.now();
        const rec = notesRecorderRef.current;
        const flushPromise =
          rec && (rec.isRecording || rec.autoRecordEnabled)
            ? Promise.race([
                rec.flushAndStop().catch(() => {
                  playAlertClip("note_save_failed", langRef.current, {
                    earcon: "error",
                    screenReaderMode: screenReaderModeRef.current,
                  });
                }),
                new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
              ]).finally(() => {
                rec.setAutoRecordEnabled(false);
              })
            : Promise.resolve();

        void flushPromise.then(() => {
          const elapsed = Date.now() - startedAt;
          const remainingSavingMs = Math.max(0, 900 - elapsed);
          if (classEndingTimerRef.current !== null) {
            window.clearTimeout(classEndingTimerRef.current);
          }
          classEndingTimerRef.current = window.setTimeout(() => {
            const savedMsg = isHiNow
              ? "नोट्स सहेज लिए गए हैं। छात्र गृह पर लौट रहे हैं..."
              : "Notes saved. Returning to Student Home...";
            setClassEndingState("saved");
            setStatusMessage(savedMsg);
            classEndingTimerRef.current = window.setTimeout(() => {
              finalizeStudentClassEnd();
            }, 1100);
          }, remainingSavingMs);
        });
      } else if (roleNow === "teacher" && editionInfo.edition === "teacher") {
        stopPlayback();
        setEditionHomeDismissed(false);
        setAppScreen("library");
        const msg =
          langRef.current === "hi"
            ? "कक्षा समाप्त हो गई। डैशबोर्ड पर वापस लौट रहे हैं।"
            : "Class ended. Returned to Teacher Dashboard.";
        setStatusMessage(msg);
        speakAnnouncement(msg);
      }
    },
    [editionInfo.edition, finalizeStudentClassEnd, speakAnnouncement, stopPlayback]
  );

  const applySyncedSnapshotToStudent = useCallback((snapshot: SyncedPageContent) => {
    if (!snapshot || !snapshot.doc_id || typeof snapshot.page_number !== "number") return;
    const key = `${snapshot.doc_id}::${snapshot.page_number}`;
    syncedPageSnapshotsRef.current.set(key, snapshot);
    if (classroomRoleRef.current !== "student") return;

    const activeDocId = syncDocKeyRef.current || docRef.current.filename || "demo";
    const curPageNum =
      bookSessionRef.current?.currentPage ??
      docRef.current.pages[pageIdxRef.current]?.page_number ??
      pageIdxRef.current + 1;
    if (snapshot.doc_id !== activeDocId) {
      return;
    }
    if (pendingDocSwitchRef.current === snapshot.doc_id) {
      return;
    }
    if (
      !docRef.current.session_id.startsWith("synced:") &&
      loadedDocKeyRef.current !== snapshot.doc_id
    ) {
      return;
    }
    const isPendingSyncedPage =
      docRef.current.session_id.startsWith("synced:") &&
      pendingSyncedPageRef.current === snapshot.page_number;
    if (snapshot.page_number !== curPageNum && !isPendingSyncedPage) {
      return;
    }

    const sig = JSON.stringify([
      key,
      snapshot.updated_at ?? "",
      snapshot.blocks?.map((b) => [b.block_id, b.text_en, b.text_hi, b.explanation, b.diagram_summary]),
      Object.entries(snapshot.narrations ?? {}).map(([id, n]) => [id, n.narration, n.key_concept]),
    ]);
    if (sig === lastAppliedSyncedSigRef.current) return;
    lastAppliedSyncedSigRef.current = sig;

    // Apply Teacher's exact AI explanation / tutor notes (preserving Student theme/font/lang/voice)
    const syncedNotes = applySyncedNarrationsToTutorNotes(snapshot, langRef.current);
    if (Object.keys(syncedNotes).length > 0) {
      const tutorKey = `${docRef.current.session_id}:${snapshot.page_number}:${langRef.current}`;
      setBoundedMap(prefetchedTutorNotesRef.current, tutorKey, syncedNotes, TUTOR_CACHE_MAX);
      setTutorNotes(syncedNotes);
      setIsPreparingTutorPage(false);
    }

    // Apply Teacher's exact extracted blocks (text_en / text_hi / diagram / equation / table)
    if (Array.isArray(snapshot.blocks) && snapshot.blocks.length > 0) {
      if (docRef.current.session_id.startsWith("synced:")) {
        setAnalysisProgress(null);
        setIsAnalyzing(false);
      }
      setDoc((prev) => {
        const idx = prev.pages.findIndex((p) => p.page_number === snapshot.page_number);
        if (idx < 0) {
          if (!prev.session_id.startsWith("synced:")) return prev;
          const merged = mergeSyncedPageBlocks([], snapshot.blocks, snapshot.page_number);
          const nextPages = [
            ...prev.pages,
            {
              page_number: snapshot.page_number,
              width_px: 0,
              height_px: 0,
              clean_page_image_path: "",
              crops: [],
              blocks: merged,
            },
          ].sort((a, b) => a.page_number - b.page_number);
          playEarcon("pageLoaded");
          return {
            ...prev,
            page_count: Math.max(prev.page_count, nextPages.length, snapshot.page_number),
            pages: nextPages,
          };
        }
        const page = prev.pages[idx];
        const hadNoBlocks = page.blocks.length === 0;
        const merged = mergeSyncedPageBlocks(page.blocks, snapshot.blocks, snapshot.page_number);
        if (hadNoBlocks && merged.length > 0 && prev.session_id.startsWith("synced:")) {
          playEarcon("pageLoaded");
        }
        const nextPages = prev.pages.slice();
        nextPages[idx] = { ...page, blocks: merged };
        return { ...prev, pages: nextPages };
      });
    }
  }, []);

  applySyncedSnapshotToStudentRef.current = applySyncedSnapshotToStudent;

  const classroom = useClassroomSync({
    lang,
    studyLang,
    screenReaderMode: visionSettings.screenReaderMode,
    pageContext,
    hasReadablePage: appScreen === "reader" && blocks.length > 0,
    teacherSnapshot,
    onApplyTeacherState: applyTeacherStateToStudent,
    onOpenPushedQuiz: handleOpenPushedQuiz,
    onPageContentSynced: applySyncedSnapshotToStudent,
    onRoomEnded: handleRoomEnded,
    onNotice: (msg) => {
      setStatusMessage(msg);
      if (!screenReaderModeRef.current) {
        speakAnnouncementRef.current(msg);
      } else {
        announceToScreenReader(msg, "polite");
      }
    },
  });
  classroomRoleRef.current = classroom.role;
  classroomRoomCodeRef.current = classroom.roomCode;
  const { publishPageContent, getSyncedPageContent } = classroom;
  getSyncedPageContentRef.current = getSyncedPageContent;

  useEffect(() => {
    setIsStudentInLiveRoom(classroom.role === "student");
  }, [classroom.role]);

  // Hydrate Student's active Teacher serverBaseUrl and display name for self-study doubts & quiz submissions
  useEffect(() => {
    if (typeof window === "undefined") return;
    const defaultPort3001Url =
      window.location.port === "3001"
        ? `${window.location.protocol}//${window.location.hostname}:8000`
        : null;
    let active = true;
    void fetchProfile()
      .then((profile) => {
        if (!active) return;
        if (profile.display_name) {
          studentDisplayNameRef.current = profile.display_name;
        }
        const resolved = normalizeServerBaseUrl(profile.teacher_server_url) || defaultPort3001Url;
        if (resolved) {
          setActiveTeacherServerUrl((prev) => prev || resolved);
        }
      })
      .catch(() => {
        if (active && defaultPort3001Url) {
          setActiveTeacherServerUrl((prev) => prev || defaultPort3001Url);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Load saved custom quizzes for the Teacher's active class room
  useEffect(() => {
    if (classroom.role !== "teacher" || !classroom.activeClassId) {
      setSavedQuizzes([]);
      return;
    }
    let active = true;
    void listClassQuizzes(classroom.activeClassId)
      .then((items) => {
        if (active) setSavedQuizzes(items);
      })
      .catch(() => {
        if (active) setSavedQuizzes([]);
      });
    return () => {
      active = false;
    };
  }, [classroom.role, classroom.activeClassId]);

  // Support Chrome extension ?imported=<import_id> deep-link load
  useEffect(() => {
    if (importedLoadedRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const importId = params.get("imported")?.trim();
    if (!importId) return;
    importedLoadedRef.current = true;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/sessions/imported/${encodeURIComponent(importId)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const payload = (await res.json()) as
          | DocumentAnalysisResponse
          | { document?: DocumentAnalysisResponse };
        const docData =
          "document" in payload && payload.document
            ? payload.document
            : (payload as DocumentAnalysisResponse);
        if (docData?.pages?.length) {
          setBookSession(null);
          setSyncDocKey(docData.filename || `imported:${importId}`);
          setEditionHomeDismissed(true);
          setAppScreen("reader");
          applyNewDocument(docData, langRef.current);
          setStatusMessage(`Opened imported document: ${docData.filename}`);
        }
      } catch {
        setStatusMessage(
          langRef.current === "hi"
            ? "आयातित दस्तावेज़ समाप्त हो गया या नहीं मिला।"
            : "Imported document expired or could not be loaded."
        );
      } finally {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("imported");
        window.history.replaceState({}, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      }
    })();
  }, [applyNewDocument]);

  // Teacher: publish exact extracted page blocks + AI explanation text to room whenever ready
  const publishCurrentPageToRoom = useCallback(() => {
    if (classroom.role !== "teacher" || !classroom.roomCode) return;
    if (appScreen !== "reader" || blocksRef.current.length === 0) return;
    const activeDocId = syncDocKeyRef.current || docRef.current.filename || "demo";
    const pageNum =
      bookSessionRef.current?.currentPage ??
      docRef.current.pages[pageIdxRef.current]?.page_number ??
      pageIdxRef.current + 1;
    publishPageContent(
      buildSyncedPageContent(
        activeDocId,
        pageNum,
        docRef.current.filename || null,
        blocksRef.current,
        tutorNotesRef.current
      )
    );
  }, [classroom.role, classroom.roomCode, publishPageContent, appScreen]);

  useEffect(() => {
    if (classroom.role !== "teacher" || !classroom.roomCode) return;
    if (appScreen !== "reader" || blocks.length === 0) return;
    publishCurrentPageToRoom();
  }, [
    classroom.role,
    classroom.roomCode,
    appScreen,
    syncDocKey,
    doc.filename,
    currentPageNumberForSync,
    blocks,
    tutorNotes,
    publishCurrentPageToRoom,
  ]);

  // Student: apply cached Teacher snapshot immediately when switching/loading the matching page
  useEffect(() => {
    if (classroom.role !== "student") return;
    const activeDocId = syncDocKey || doc.filename || "demo";
    const snap = getSyncedPageContent(activeDocId, currentPageNumberForSync);
    if (snap) {
      applySyncedSnapshotToStudent(snap);
    }
  }, [
    classroom.role,
    classroom.syncedPagesByKey,
    getSyncedPageContent,
    syncDocKey,
    doc.filename,
    currentPageNumberForSync,
    applySyncedSnapshotToStudent,
  ]);

  const handleEndRoomAndReturn = useCallback(() => {
    classroom.endRoom();
    if (editionInfo.edition === "teacher") {
      stopPlayback();
      setEditionHomeDismissed(false);
      setAppScreen("library");
    }
  }, [classroom, editionInfo.edition, stopPlayback]);

  const handleLeaveRoomAndReturn = useCallback(() => {
    const leavingRoom = classroom.roomCode ? sanitizeRoomCode(classroom.roomCode) : "";
    if (leavingRoom) {
      try {
        const key = "stemsense.manually_left_rooms.v1";
        const raw = window.sessionStorage.getItem(key);
        const list = raw ? (JSON.parse(raw) as unknown) : [];
        const next = new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : []);
        next.add(leavingRoom);
        window.sessionStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // ignore storage errors
      }
    }
    const rec = notesRecorderRef.current;
    if (rec && (rec.isRecording || rec.autoRecordEnabled)) {
      void rec.flushAndStop();
      rec.setAutoRecordEnabled(false);
    }
    classroom.leaveRoom();
    if (editionInfo.edition === "student") {
      stopPlayback();
      setEditionHomeDismissed(false);
      setAppScreen("library");
    }
  }, [classroom, editionInfo.edition, stopPlayback]);

  const pushedQuizItems = useMemo(
    () =>
      pushedQuizForDialog
        ? pushedQuizForDialog.questions?.length
          ? pushedQuizForDialog.questions.map((q) => ({
              question: q.question,
              options: q.options,
              correct_index: q.correct_index ?? 0,
              explanation: q.explanation || "",
            }))
          : [
              {
                question: pushedQuizForDialog.question,
                options: pushedQuizForDialog.options,
                correct_index: pushedQuizForDialog.correct_index ?? 0,
                explanation: pushedQuizForDialog.explanation || "",
              },
            ]
        : null,
    [pushedQuizForDialog]
  );

  const classEndingModalEl =
    classEndingState !== "idle" ? (
      <dialog
        open
        aria-modal="true"
        aria-labelledby="class-ending-title"
        aria-describedby="class-ending-desc"
        className="fixed inset-0 z-[100] m-0 border-0 w-screen h-screen max-w-none max-h-none flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 text-left"
      >
        <div className="w-full max-w-md lms-card bg-[var(--bg-surface)] border-[1.5px] border-[var(--border-strong)] p-6 space-y-4 text-[var(--ink-primary)] shadow-2xl">
          <div className="flex items-start gap-3">
            {classEndingState === "saving" ? (
              <Loader2
                className="w-6 h-6 text-[var(--accent)] shrink-0 mt-0.5 motion-safe:animate-spin"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2
                className="w-6 h-6 text-[var(--accent)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 space-y-1">
              <h2 id="class-ending-title" className="text-lg font-bold tracking-tight">
                {lang === "hi" ? "कक्षा समाप्त हो गई है" : "Class has ended"}
              </h2>
              <p id="class-ending-desc" className="text-sm text-[var(--ink-secondary)] leading-relaxed">
                {classEndingState === "saving"
                  ? lang === "hi"
                    ? "आपके कक्षा नोट्स और रिकॉर्डिंग सहेजे जा रहे हैं। कुछ ही क्षणों में आप वापस लौट आएँगे…"
                    : "Saving your class notes and recording. You'll return to Student Home in a moment…"
                  : lang === "hi"
                    ? "आपके नोट्स और रिकॉर्डिंग सहेज लिए गए हैं। अब वापस लौट रहे हैं…"
                    : "Your notes and recording were saved. Returning to Student Home…"}
              </p>
            </div>
          </div>
          <div className="flex justify-end pt-1">
            <button
              ref={classEndingReturnBtnRef}
              type="button"
              onClick={finalizeStudentClassEnd}
              className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold hover:opacity-95 cursor-pointer"
            >
              {editionInfo.edition === "student"
                ? lang === "hi"
                  ? "अभी छात्र गृह पर जाएँ"
                  : "Return to Student Home"
                : lang === "hi"
                  ? "ठीक है"
                  : "OK"}
            </button>
          </div>
        </div>
      </dialog>
    ) : null;

  const classroomModalEl = (
    <ClassroomModal
      open={classroom.modalOpen}
      lang={lang}
      edition={editionInfo.edition}
      screenReaderMode={visionSettings.screenReaderMode}
      onSpeakText={speakAnnouncement}
      role={classroom.role}
      roomCode={classroom.roomCode}
      joinUrl={classroom.joinUrl}
      lanEnabled={classroom.lanEnabled}
      connectionStatus={classroom.connectionStatus}
      tally={classroom.tally}
      activePushedQuiz={classroom.activePushedQuiz}
      hasMoreQueuedQuizQuestions={classroom.hasMoreQueuedQuizQuestions}
      isBusy={classroom.isBusy}
      isPushingQuiz={classroom.isPushingQuiz}
      canPushQuiz={appScreen === "reader" && blocks.length > 0}
      errorMessage={classroom.errorMessage}
      initialJoinCode={classroom.initialJoinCode}
      studentFollowing={classroom.studentFollowing}
      studentHasBufferedUpdate={classroom.studentHasBufferedUpdate}
      onClose={classroom.closeModal}
      onCreateRoom={() => void classroom.createAndHostRoom()}
      onJoinRoom={(code) => void classroom.joinRoomAsStudent(code)}
      onPushQuiz={() => void classroom.pushQuizToClass()}
      savedQuizzes={savedQuizzes}
      onPushCustomQuiz={(quiz) => {
        classroom.pushCustomQuizToClass(quiz, classroom.activeClassId);
      }}
      onClearRepeatRequests={classroom.clearRepeatRequests}
      onEndRoom={handleEndRoomAndReturn}
      onLeaveRoom={handleLeaveRoomAndReturn}
      onToggleStudentFollowing={classroom.toggleStudentFollowing}
      onRequestRepeat={classroom.requestRepeat}
      onClearError={classroom.clearError}
    />
  );

  const classroomAudio = useClassroomAudio({
    role: classroom.role,
    roomCode: classroom.roomCode,
    myPeerId: classroom.myPeerId,
    participants: classroom.participants,
    lang,
    screenReaderMode: visionSettings.screenReaderMode,
    sendSignal: classroom.sendSignalMessage,
    subscribeSignal: classroom.subscribeSignal,
  });

  const notesRecorder = useClassNotesRecorder({
    enabledInRoom: classroom.role === "student" && Boolean(classroom.roomCode),
    remoteAudioStream: classroomAudio.remoteAudioStream,
    classId: classroom.activeClassId,
    sessionId: classroom.sessionId,
    docId: syncDocKey || doc.filename || null,
    docTitle: doc.filename || null,
    pageNumber: currentPage?.page_number ?? null,
    activeBlockId: classroom.activeBlockId,
    activeSectionTitle: classroom.activeSectionTitle,
    textbookContext: pageContext,
    lang,
    screenReaderMode: visionSettings.screenReaderMode,
  });
  notesRecorderRef.current = notesRecorder;

  const persistentRemoteAudioEl = classroom.roomCode ? (
    <audio
      ref={classroomAudio.remoteAudioRef}
      autoPlay
      playsInline
      muted={classroomAudio.teacherMutedLocally}
      className="sr-only"
    />
  ) : null;

  const isTeacherLiveClass =
    isTeacherEdition && classroom.role === "teacher" && Boolean(classroom.roomCode);
  const isStudentLiveClass =
    editionInfo.edition === "student" &&
    classroom.role === "student" &&
    Boolean(classroom.roomCode);
  const isAnyStudentLiveRoom =
    classroom.role === "student" && Boolean(classroom.roomCode);
  const isStudentHomeActive =
    editionInfo.edition === "student" &&
    !editionHomeDismissed &&
    appScreen === "library";
  isStudentHomeActiveRef.current = isStudentHomeActive;

  // Keep cloudSync drop alerts aligned with live language & SR-First mode
  useEffect(() => {
    registerCloudSyncAlertContext(() => ({
      lang: langRef.current,
      screenReaderMode: screenReaderModeRef.current,
    }));
    return () => registerCloudSyncAlertContext(null);
  }, []);

  // Async Teacher Event #3: Live quiz pushed (pre-baked non-interrupting clip)
  useEffect(() => {
    if (!isAnyStudentLiveRoom) {
      prevPushedQuizIdRef.current = null;
      return;
    }
    const nextQuizId = classroom.activePushedQuiz?.id ?? null;
    if (nextQuizId && prevPushedQuizIdRef.current !== nextQuizId) {
      playAlertClip("live_quiz_pushed", langRef.current, {
        earcon: "quizAlert",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
    prevPushedQuizIdRef.current = nextQuizId;
  }, [classroom.activePushedQuiz, isAnyStudentLiveRoom]);

  // Async Teacher Event #4: Teacher unlocks student mic (pre-baked non-interrupting clip)
  useEffect(() => {
    if (!isAnyStudentLiveRoom) {
      prevMicAllowedRef.current = false;
      return;
    }
    const allowed = Boolean(classroomAudio.micAllowed);
    if (allowed && !prevMicAllowedRef.current) {
      playAlertClip("mic_granted", langRef.current, {
        earcon: "micReady",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
    prevMicAllowedRef.current = allowed;
  }, [classroomAudio.micAllowed, isAnyStudentLiveRoom]);

  // Async Teacher Event #1 (Cross-screen): Detect live class while Student is in Library/Reader
  useEffect(() => {
    if (
      isTeacherEdition ||
      editionInfo.edition !== "student" ||
      isStudentHomeActive ||
      isAnyStudentLiveRoom
    ) {
      return;
    }
    let active = true;
    const handleFoundLive = (className: string, roomCode: string, serverUrl: string | null) => {
      if (!active) return;
      const cleanRoom = sanitizeRoomCode(roomCode);
      if (!cleanRoom) return;
      setBgLiveRoom({ className, roomCode: cleanRoom, serverUrl });
      if (!announcedBgLiveRoomsRef.current.has(cleanRoom)) {
        announcedBgLiveRoomsRef.current.add(cleanRoom);
        playAlertClip("class_live_bg", langRef.current, {
          earcon: "classLive",
          srText:
            langRef.current === "hi"
              ? `${className} लाइव है। Alt+J दबाएँ।`
              : `${className} live. Press Alt+J.`,
          screenReaderMode: screenReaderModeRef.current,
        });
      }
    };

    const checkLiveOnce = async () => {
      if (!active) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const defaultPort3001Url =
        typeof window !== "undefined" && window.location.port === "3001"
          ? `${window.location.protocol}//${window.location.hostname}:8000`
          : null;
      const baseUrl = normalizeServerBaseUrl(activeTeacherServerUrlRef.current) || defaultPort3001Url;

      let localFound = false;
      try {
        const raw = window.localStorage.getItem("stemsense.enrolled_class.v1");
        if (raw) {
          const parsed = JSON.parse(raw) as { code?: string; name?: string };
          const classCode = parsed?.code ? sanitizeClassCode(parsed.code) : "";
          if (classCode && classCode.length >= 4) {
            const res = await fetch(
              `${baseUrl ?? ""}/api/v1/classes/by-code/${encodeURIComponent(classCode)}`,
              { method: "GET", cache: "no-store" }
            );
            if (res.ok) {
              const data = (await res.json()) as {
                name?: string;
                active_room_code?: string | null;
                live_server_url?: string | null;
              };
              const rc = typeof data.active_room_code === "string" ? data.active_room_code.trim() : "";
              if (rc) {
                localFound = true;
                handleFoundLive(
                  data.name || parsed.name || classCode,
                  rc,
                  (typeof data.live_server_url === "string" && data.live_server_url.trim()) || baseUrl
                );
              }
            }
          }
        }
      } catch {
        // Offline or teacher server unreachable — ignore quietly.
      }

      if (!localFound && navigator.onLine) {
        try {
          const classes = await listJoinedCloudClasses();
          for (const cls of classes) {
            const rc = cls.active_room_code?.trim() || "";
            if (rc) {
              handleFoundLive(cls.name, rc, cls.live_server_url || baseUrl);
              return;
            }
          }
          if (active) setBgLiveRoom(null);
        } catch {
          // ignore
        }
      }
    };

    void checkLiveOnce();
    const timer = window.setInterval(() => {
      void checkLiveOnce();
    }, 10_000);

    const client = getSupabaseClient();
    const rtChannel = client
      ? client
          .channel("student-bg-live-alert")
          .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "classes" },
            () => {
              void checkLiveOnce();
            }
          )
          .subscribe()
      : null;

    return () => {
      active = false;
      window.clearInterval(timer);
      if (client && rtChannel) {
        void client.removeChannel(rtChannel);
      }
    };
  }, [editionInfo.edition, isAnyStudentLiveRoom, isStudentHomeActive, isTeacherEdition]);

  const focusMainLandmark = useCallback(() => {
    window.setTimeout(() => {
      const main = document.getElementById("reader-main") as HTMLElement | null;
      if (main) main.focus({ preventScroll: true });
    }, 60);
  }, []);

  const handleToggleScreenReaderModeShared = useCallback(() => {
    const next = !visionSettingsRef.current.screenReaderMode;
    updateVisionSetting({
      screenReaderMode: next,
      lensStyle: next ? "off" : visionSettingsRef.current.lensStyle,
      reducedMotion: next ? true : visionSettingsRef.current.reducedMotion,
    });
    if (next) {
      setMagnifierOpen(false);
      magnifierOpenRef.current = false;
    }
    const msg = next
      ? langRef.current === "hi"
        ? "स्क्रीन-रीडर प्रथम मोड (NVDA / JAWS) चालू। शॉर्टकट अब Alt+Shift के साथ काम करेंगे और ऑटो-स्पीच बंद है।"
        : "Screen-Reader First mode (NVDA / JAWS) ON. Shortcuts now require Alt+Shift and auto-speech is off."
      : langRef.current === "hi"
        ? "स्क्रीन-रीडर प्रथम मोड बंद। एक-कुंजी शॉर्टकट चालू।"
        : "Screen-Reader First mode OFF. Single-key shortcuts enabled.";
    setStatusMessage(msg);
    if (!next) {
      speakAnnouncement(msg);
    } else {
      announceToScreenReader(msg, "polite");
    }
  }, [speakAnnouncement, updateVisionSetting]);

  const handleToggleVoiceCmdsShared = useCallback(() => {
    setVoiceCmdsOn((prev) => {
      const next = !prev;
      if (!next) {
        const msg =
          langRef.current === "hi"
            ? "हैंड्स-फ़्री वॉइस कमांड बंद।"
            : "Hands-free voice commands OFF.";
        setStatusMessage(msg);
        speakAnnouncement(msg);
      }
      return next;
    });
  }, [speakAnnouncement]);

  const handleOpenCommandPaletteShared = useCallback(() => {
    captureFocus();
    setPaletteMode("commands");
  }, [captureFocus]);

  const handleTeacherServerUrlChange = useCallback((url: string | null) => {
    setActiveTeacherServerUrl(normalizeServerBaseUrl(url));
  }, []);

  const cycleQuickVisionProfile = useCallback(() => {
    const order: VisionProfileId[] = ["standard", "antiglare", "dyslexia", "steady"];
    const idx = order.indexOf(visionSettingsRef.current.profile);
    const next = order[(idx + 1) % order.length];
    applyVisionProfile(next);
    const found = VISION_PROFILES.find((p) => p.id === next);
    if (found) {
      const label = langRef.current === "hi" ? found.labelHi : found.labelEn;
      speakAnnouncement(
        langRef.current === "hi"
          ? `दृष्टि प्रोफ़ाइल बदली गई: ${label}`
          : `Vision profile changed to ${label}`
      );
    }
  }, [applyVisionProfile, speakAnnouncement]);

  const goToStudentHome = useCallback(() => {
    stopPlayback();
    setEditionHomeDismissed(false);
    setAppScreen("library");
    const msg =
      editionInfo.edition === "student"
        ? langRef.current === "hi"
          ? "छात्र गृह खुल गया।"
          : "Opened Student Home."
        : langRef.current === "hi"
          ? "पुस्तकालय खुल गया।"
          : "Opened Library.";
    speakAnnouncement(msg);
    focusMainLandmark();
  }, [editionInfo.edition, focusMainLandmark, speakAnnouncement, stopPlayback]);

  const goToLibraryScreen = useCallback(() => {
    stopPlayback();
    setEditionHomeDismissed(true);
    setAppScreen("library");
    speakAnnouncement(
      langRef.current === "hi"
        ? "स्व-अध्ययन पुस्तकालय खुल गया।"
        : "Opened Self-Study Library."
    );
  }, [speakAnnouncement, stopPlayback]);

  const ensureStudentHomeThen = useCallback(
    (action: () => void) => {
      if (isAnyStudentLiveRoom) {
        playEarcon("error");
        announceToScreenReader(
          langRef.current === "hi" ? "पहले कक्षा छोड़ें।" : "Leave class first.",
          "polite"
        );
        return;
      }
      if (isStudentHomeActive) {
        action();
        return;
      }
      stopPlayback();
      setEditionHomeDismissed(false);
      setAppScreen("library");
      window.setTimeout(() => {
        action();
      }, 120);
    },
    [isAnyStudentLiveRoom, isStudentHomeActive, stopPlayback]
  );

  // Auto-pause hands-free voice command listener while TTS plays or Student mic is live
  const shouldPauseVoice = isPlaying || isSynthesizing || (isAnyStudentLiveRoom && classroomAudio.micOn);
  shouldPauseVoiceRef.current = shouldPauseVoice;
  useEffect(() => {
    if (!voiceCmdsOn || !voiceListenerRef.current) return;
    if (shouldPauseVoice) {
      voiceListenerRef.current.pause?.();
    } else {
      voiceListenerRef.current.resume?.();
    }
  }, [voiceCmdsOn, shouldPauseVoice]);

  studentActionsRef.current = {
    isStudentHome: () => isStudentHomeActive,
    isInLiveRoom: () => isAnyStudentLiveRoom,
    goToStudentHome,
    goToLibrary: goToLibraryScreen,
    openCommandPalette: handleOpenCommandPaletteShared,
    toggleVoiceCmds: handleToggleVoiceCmdsShared,
    toggleScreenReaderMode: handleToggleScreenReaderModeShared,
    cycleQuickVisionProfile,
    focusJoinCode: () => ensureStudentHomeThen(() => studentHomeRef.current?.focusJoinCode()),
    joinLiveClass: () => ensureStudentHomeThen(() => { studentHomeRef.current?.joinLiveClass(); }),
    toggleGuides: () => ensureStudentHomeThen(() => studentHomeRef.current?.toggleGuides()),
    toggleDoubts: () => ensureStudentHomeThen(() => studentHomeRef.current?.toggleDoubts()),
    openAskTeacher: () => {
      if (isStudentHomeActive && studentHomeRef.current) {
        studentHomeRef.current.openAskTeacher();
      } else {
        captureFocus();
        setSelfStudyDoubt({ open: true, question: "", aiAnswer: "" });
        speakAnnouncement(
          langRef.current === "hi" ? "शिक्षक से पूछें संवाद खोला गया।" : "Ask Teacher dialog opened."
        );
      }
    },
    focusAssignments: () => ensureStudentHomeThen(() => studentHomeRef.current?.focusAssignments()),
    refreshClasses: () => ensureStudentHomeThen(() => studentHomeRef.current?.refreshClasses()),
    announceHomeStatus: () => ensureStudentHomeThen(() => studentHomeRef.current?.announceHomeStatus()),
    raiseHand: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      const nextRaised = !Boolean(myStudentParticipant?.hand_raised);
      playEarcon(nextRaised ? "toggleOn" : "toggleOff");
      announceToScreenReader(
        nextRaised
          ? langRef.current === "hi"
            ? "हाथ उठाया गया।"
            : "Hand raised."
          : langRef.current === "hi"
            ? "हाथ नीचे किया गया।"
            : "Hand lowered.",
        "polite"
      );
      classroom.toggleRaiseHand();
    },
    toggleMic: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      if (!classroomAudio.micAllowed) {
        playEarcon("toggleOff");
        announceToScreenReader(
          langRef.current === "hi"
            ? "शिक्षक ने अभी माइक की अनुमति नहीं दी है।"
            : "Teacher has not enabled your microphone yet.",
          "polite"
        );
        return;
      }
      const nextMicOn = !classroomAudio.micOn;
      playEarcon(nextMicOn ? "toggleOn" : "toggleOff");
      announceToScreenReader(
        nextMicOn
          ? langRef.current === "hi"
            ? "माइक चालू।"
            : "Microphone on."
          : langRef.current === "hi"
            ? "माइक बंद।"
            : "Microphone muted.",
        "polite"
      );
      void classroomAudio.toggleMic();
    },
    toggleTeacherMute: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      const nextMuted = !classroomAudio.teacherMutedLocally;
      playEarcon(nextMuted ? "toggleOff" : "toggleOn");
      announceToScreenReader(
        nextMuted
          ? langRef.current === "hi"
            ? "शिक्षक ऑडियो म्यूट।"
            : "Teacher audio muted."
          : langRef.current === "hi"
            ? "शिक्षक ऑडियो अनम्यूट।"
            : "Teacher audio unmuted.",
        "polite"
      );
      classroomAudio.setTeacherMutedLocally(nextMuted);
    },
    toggleFollow: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      const nextFollow = !classroom.studentFollowing;
      playEarcon(nextFollow ? "toggleOn" : "toggleOff");
      announceToScreenReader(
        nextFollow
          ? langRef.current === "hi"
            ? "शिक्षक का अनुसरण चालू।"
            : "Following teacher."
          : langRef.current === "hi"
            ? "स्वतंत्र अन्वेषण चालू।"
            : "Exploring independently.",
        "polite"
      );
      classroom.toggleStudentFollowing();
    },
    toggleAutoNotes: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      const nextAuto = !notesRecorder.autoRecordEnabled;
      playEarcon(nextAuto ? "toggleOn" : "toggleOff");
      announceToScreenReader(
        nextAuto
          ? langRef.current === "hi"
            ? "ऑटो-रिकॉर्ड नोट्स चालू।"
            : "Auto-record notes on."
          : langRef.current === "hi"
            ? "ऑटो-रिकॉर्ड नोट्स बंद।"
            : "Auto-record notes off.",
        "polite"
      );
      notesRecorder.setAutoRecordEnabled(nextAuto);
    },
    saveNoteNow: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      playEarcon("toggleOn");
      announceToScreenReader(
        langRef.current === "hi" ? "कक्षा नोट सहेजा जा रहा है।" : "Saving class note.",
        "polite"
      );
      void notesRecorder.saveNoteNow();
    },
    requestRepeat: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      playEarcon("toggleOn");
      classroom.requestRepeat();
    },
    openPushedQuiz: () => {
      if (!isAnyStudentLiveRoom || !classroom.activePushedQuiz) {
        playEarcon("toggleOff");
        announceToScreenReader(
          langRef.current === "hi" ? "अभी कोई लाइव क्विज़ सक्रिय नहीं है।" : "No active pushed quiz right now.",
          "polite"
        );
        return;
      }
      classroom.openActivePushedQuiz();
    },
    readReply: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      classroomBarRef.current?.readLatestReply();
    },
    dismissReply: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      classroomBarRef.current?.dismissReplyBanner();
    },
    joinBgLiveClass: () => {
      if (isAnyStudentLiveRoom) return;
      const live = bgLiveRoomRef.current;
      if (live?.roomCode) {
        const normalized = normalizeServerBaseUrl(live.serverUrl);
        if (normalized) setActiveTeacherServerUrl(normalized);
        void classroom
          .joinRoomAsStudent(live.roomCode, live.serverUrl, {
            studentId: getOrCreateClientUuid(),
            displayName: studentDisplayNameRef.current || (langRef.current === "hi" ? "छात्र" : "Student"),
          })
          .then((ok) => {
            if (ok) {
              setEditionHomeDismissed(true);
              setAppScreen("reader");
              speakAnnouncement(
                langRef.current === "hi"
                  ? `लाइव कक्षा ${live.roomCode} खुल गई।`
                  : `Joined live classroom ${live.roomCode}.`
              );
              focusMainLandmark();
            } else {
              playEarcon("toggleOff");
              announceToScreenReader(
                langRef.current === "hi"
                  ? "लाइव कक्षा समाप्त हो गई या नहीं मिली।"
                  : "Live class ended or was not found.",
                "assertive"
              );
            }
          });
        return;
      }
      if (isStudentHomeActive && studentHomeRef.current) {
        studentHomeRef.current.joinLiveClass();
        return;
      }
      playEarcon("toggleOff");
      announceToScreenReader(
        langRef.current === "hi"
          ? "अभी कोई लाइव कक्षा नहीं चल रही है।"
          : "No live class is active right now.",
        "polite"
      );
    },
    leaveClass: () => {
      if (!isAnyStudentLiveRoom) {
        playAlertClip("not_in_live_class", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
        return;
      }
      handleLeaveRoomAndReturn();
    },
  };

  // Global screen-aware Student keyboard handler (StudentHome, LibraryHub, Reader, Live Class Bar)
  useEffect(() => {
    if (isTeacherEdition) return;
    const onGlobalStudentKey = (e: KeyboardEvent) => {
      if (
        paletteMode !== "closed" ||
        askOpen ||
        quizOpen ||
        jumpPageOpen ||
        parityOpen ||
        studyToolsOpen ||
        uploadOpen ||
        samplesOpen ||
        selfStudyDoubt.open ||
        classroom.modalOpen
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      const inputType = tag === "input" ? (target as HTMLInputElement).type.toLowerCase() : "";
      const isTextTyping =
        tag === "textarea" ||
        tag === "select" ||
        Boolean(target?.isContentEditable) ||
        (tag === "input" && !["range", "button", "checkbox", "radio", "submit"].includes(inputType));
      const inDialog = Boolean(
        target?.closest('[role="dialog"], dialog[open], [aria-modal="true"]') ||
          document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')
      );
      if (inDialog) return;

      const sr = visionSettings.screenReaderMode;
      const lower = e.key.toLowerCase();

      // Command Palette: Ctrl+K on StudentHome & Reader, Ctrl+Shift+K on LibraryHub; Alt+Shift+K everywhere in SR mode
      if ((e.ctrlKey || e.metaKey) && !e.altKey && lower === "k") {
        const isLibView = appScreen === "library" && !isStudentHomeActive;
        if (isLibView ? e.shiftKey : !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          handleOpenCommandPaletteShared();
          return;
        }
      }
      if (sr && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && lower === "k") {
        e.preventDefault();
        e.stopPropagation();
        handleOpenCommandPaletteShared();
        return;
      }

      // Cross-screen quick join live class (Alt+J) when not already inside a live room
      if (!isAnyStudentLiveRoom && !isTextTyping && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && lower === "j") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.joinBgLiveClass();
        return;
      }

      // Live Classroom shortcuts (active whenever Student is inside a live room)
      if (isAnyStudentLiveRoom && !isTextTyping) {
        if (e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey) {
          stopAllAppAudio();
          if (classroomBarRef.current?.handleEscape()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
        }
        if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && lower === "m") {
          e.preventDefault();
          e.stopPropagation();
          studentActionsRef.current.toggleTeacherMute();
          return;
        }
        if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
          if (lower === "r") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.readReply();
            return;
          }
          if (lower === "d") {
            e.preventDefault();
            e.stopPropagation();
            classroomBarRef.current?.toggleDoubts();
            return;
          }
          if (lower === "h") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.raiseHand();
            return;
          }
          if (lower === "m") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.toggleMic();
            return;
          }
          if (lower === "f") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.toggleFollow();
            return;
          }
          if (lower === "n") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.toggleAutoNotes();
            return;
          }
          if (lower === "s") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.saveNoteNow();
            return;
          }
          if (lower === "q") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.openPushedQuiz();
            return;
          }
          if (lower === "l") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.leaveClass();
            return;
          }
          if (lower === "p") {
            e.preventDefault();
            e.stopPropagation();
            studentActionsRef.current.requestRepeat();
            playEarcon("success");
            return;
          }
          if (lower === "u") {
            e.preventDefault();
            e.stopPropagation();
            void classroomAudio.unlockAudio();
            playEarcon("success");
            return;
          }
        }
      }

      if (isTextTyping) return;

      const modMatch = sr
        ? e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey
        : !e.altKey && !e.ctrlKey && !e.metaKey;
      if (!modMatch) return;

      // Global across StudentHome, LibraryHub, and Reader
      const digit = getNumberKeyDigit(e.code, e.key);
      if (digit === 0) {
        e.preventDefault();
        e.stopPropagation();
        openHelpMenu();
        return;
      }
      if (lower === "v") {
        e.preventDefault();
        e.stopPropagation();
        handleToggleVoiceCmdsShared();
        return;
      }
      if (e.shiftKey && lower === "h" && !isStudentHomeActive) {
        e.preventDefault();
        e.stopPropagation();
        goToStudentHome();
        return;
      }

      // StudentHome single-key shortcuts (or Alt+Shift+<key> in SR-First mode)
      if (!isStudentHomeActive) return;
      if (!sr && e.shiftKey) return;
      if (lower === "j") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.joinLiveClass();
      } else if (lower === "l") {
        e.preventDefault();
        e.stopPropagation();
        goToLibraryScreen();
      } else if (lower === "n") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.toggleGuides();
      } else if (lower === "d") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.toggleDoubts();
      } else if (lower === "a") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.openAskTeacher();
      } else if (lower === "q") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.focusAssignments();
      } else if (lower === "r") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.refreshClasses();
      } else if (lower === "p") {
        e.preventDefault();
        e.stopPropagation();
        cycleQuickVisionProfile();
      } else if (lower === "i") {
        e.preventDefault();
        e.stopPropagation();
        studentActionsRef.current.announceHomeStatus();
      }
    };

    window.addEventListener("keydown", onGlobalStudentKey, true);
    return () => window.removeEventListener("keydown", onGlobalStudentKey, true);
  }, [
    isTeacherEdition,
    paletteMode,
    askOpen,
    quizOpen,
    jumpPageOpen,
    parityOpen,
    studyToolsOpen,
    uploadOpen,
    samplesOpen,
    errorMessage,
    failedPageRequest,
    loadBookPage,
    speakAnnouncement,
    selfStudyDoubt.open,
    classroom.modalOpen,
    visionSettings.screenReaderMode,
    appScreen,
    isStudentHomeActive,
    isAnyStudentLiveRoom,
    handleOpenCommandPaletteShared,
    handleToggleVoiceCmdsShared,
    openHelpMenu,
    goToStudentHome,
    goToLibraryScreen,
    cycleQuickVisionProfile,
  ]);

  const studentCommands: PaletteCommand[] = useMemo(() => {
    const isHi = lang === "hi";
    const sr = visionSettings.screenReaderMode;
    const sc = (bare: string) => (sr ? `Alt+Shift+${bare}` : bare);
    const list: PaletteCommand[] = [
      {
        id: "student-go-home",
        group: isHi ? "नेविगेशन" : "Navigation",
        label: isHi ? "छात्र गृह खोलें" : "Go to Student Home",
        shortcut: sr ? "Alt+Shift+H" : "Shift+H",
        voicePhrase: isHi ? "होम" : "go home",
        description: isHi
          ? "लाइव कक्षाओं, असाइनमेंट और सहेजे गए गाइड पर लौटें"
          : "Return to Student Home with live classes, assignments, and saved guides",
        run: () => studentActionsRef.current.goToStudentHome(),
      },
      {
        id: "student-go-library",
        group: isHi ? "नेविगेशन" : "Navigation",
        label: isHi ? "स्व-अध्ययन पुस्तकालय खोलें" : "Open Self-Study Library",
        shortcut: sc("L"),
        voicePhrase: isHi ? "लाइब्रेरी" : "open library",
        description: isHi
          ? "NCERT और OpenStax अध्यायों का पुस्तकालय खोलें"
          : "Browse and search NCERT and OpenStax textbook chapters",
        run: () => studentActionsRef.current.goToLibrary(),
      },
      {
        id: "student-join-live",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "लाइव कक्षा से जुड़ें / कोड बॉक्स" : "Join Live Class / Focus Class Code",
        shortcut: sc("J"),
        voicePhrase: isHi ? "लाइव क्लास" : "join live class",
        description: isHi
          ? "चल रही लाइव कक्षा से जुड़ें या कक्षा कोड बॉक्स पर जाएँ"
          : "Join an active live class or focus the Class/Room Code input",
        run: () => studentActionsRef.current.joinLiveClass(),
      },
      {
        id: "student-study-guides",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "मेरे सहेजे गए अध्ययन गाइड / नोट्स" : "My Saved Study Guides & Notes",
        shortcut: sc("N"),
        voicePhrase: isHi ? "नोट्स" : "study guides",
        description: isHi
          ? "ऑफ़लाइन रिवीज़न पैक और सहेजे गए कक्षा नोट्स देखें"
          : "Toggle saved offline revision packs and recorded class notes",
        run: () => studentActionsRef.current.toggleGuides(),
      },
      {
        id: "student-my-doubts",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "मेरे प्रश्न (Doubts) देखें" : "My Doubts & Teacher Replies",
        shortcut: sc("D"),
        voicePhrase: isHi ? "डाउट" : "my doubts",
        description: isHi
          ? "शिक्षक को भेजे गए प्रश्न और उत्तर खोलें"
          : "Open the My Doubts panel to read teacher replies",
        run: () => studentActionsRef.current.toggleDoubts(),
      },
      {
        id: "student-ask-teacher",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "शिक्षक से प्रश्न पूछें" : "Ask Teacher a Doubt",
        shortcut: sc("A"),
        voicePhrase: isHi ? "शिक्षक से पूछें" : "ask teacher",
        description: isHi
          ? "शिक्षक को लिखकर या बोलकर नया प्रश्न भेजें"
          : "Send an asynchronous question directly to your teacher",
        run: () => studentActionsRef.current.openAskTeacher(),
      },
      {
        id: "student-assignments",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "असाइनमेंट और क्विज़ देखें" : "Assignments & Quizzes",
        shortcut: sc("Q"),
        voicePhrase: isHi ? "असाइनमेंट" : "assignments",
        description: isHi
          ? "कक्षा के असाइनमेंट और क्विज़ अनुभाग पर जाएँ"
          : "Focus the Assignments and Quizzes section on Student Home",
        run: () => studentActionsRef.current.focusAssignments(),
      },
      {
        id: "student-refresh-classes",
        group: isHi ? "छात्र गृह व LMS" : "Student Home & LMS",
        label: isHi ? "कक्षाएँ रीफ्रेश करें" : "Refresh Classes & Assignments",
        shortcut: sc("R"),
        voicePhrase: isHi ? "रीफ्रेश" : "refresh classes",
        description: isHi
          ? "नई लाइव कक्षाओं और कार्यों की जाँच करें"
          : "Check for newly live classes, quizzes, and replies",
        run: () => studentActionsRef.current.refreshClasses(),
      },
      {
        id: "student-cycle-profile",
        isSetting: true,
        group: isHi ? "सुलभता व दृश्य" : "Accessibility & Appearance",
        label: isHi ? "दृष्टि प्रोफ़ाइल बदलें (Dark / Dyslexia / Steady)" : "Cycle Vision Profile (Paper / Dark / Dyslexia / Steady)",
        shortcut: sc("P"),
        voicePhrase: isHi ? "थीम बदलो" : "cycle profile",
        description: isHi
          ? "Standard, Dark Anti-Glare, Dyslexia और Steady Reader में बदलें"
          : "Cycle through Standard, Dark Anti-Glare, Dyslexia & Focus, and Steady Reader",
        run: () => studentActionsRef.current.cycleQuickVisionProfile(),
      },
      {
        id: "student-home-status",
        group: isHi ? "नेविगेशन" : "Navigation",
        label: isHi ? "स्थिति सुनें (छात्र गृह)" : "Where Am I / Home Status",
        shortcut: sc("I"),
        voicePhrase: isHi ? "मैं कहाँ हूँ" : "where am i",
        description: isHi
          ? "वर्तमान लाइव कक्षा, लंबित क्विज़ और उत्तर स्थिति सुनें"
          : "Hear current live class, pending quizzes, and reply status",
        run: () => studentActionsRef.current.announceHomeStatus(),
      },
    ];

    if (isAnyStudentLiveRoom) {
      list.push(
        {
          id: "live-raise-hand",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "हाथ उठाएँ / नीचे करें" : "Raise / Lower Hand",
          shortcut: "Alt+H",
          voicePhrase: isHi ? "हाथ उठाओ" : "raise hand",
          description: isHi ? "लाइव कक्षा में शिक्षक को संकेत दें" : "Raise or lower your hand in the live class",
          run: () => studentActionsRef.current.raiseHand(),
        },
        {
          id: "live-toggle-mic",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "छात्र माइक चालू / बंद करें" : "Toggle Student Microphone",
          shortcut: "Alt+M",
          voicePhrase: isHi ? "माइक" : "toggle mic",
          description: isHi ? "अनुमति मिलने पर अपना माइक चालू या बंद करें" : "Mute or unmute your microphone when allowed by teacher",
          run: () => studentActionsRef.current.toggleMic(),
        },
        {
          id: "live-mute-teacher",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "शिक्षक ऑडियो म्यूट / अनम्यूट करें" : "Mute / Unmute Teacher Locally",
          shortcut: "Ctrl+Shift+M",
          voicePhrase: isHi ? "टीचर म्यूट" : "mute teacher",
          description: isHi ? "केवल अपने डिवाइस पर शिक्षक की आवाज़ बंद या चालू करें" : "Locally mute or unmute teacher audio",
          run: () => studentActionsRef.current.toggleTeacherMute(),
        },
        {
          id: "live-follow-toggle",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "शिक्षक का अनुसरण / स्वतंत्र अन्वेषण" : "Follow Teacher / Explore Independently",
          shortcut: "Alt+F",
          voicePhrase: isHi ? "फॉलो" : "follow teacher",
          description: isHi ? "शिक्षक के पृष्ठ से सिंक रहें या स्वतंत्र पढ़ें" : "Switch between following teacher and exploring independently",
          run: () => studentActionsRef.current.toggleFollow(),
        },
        {
          id: "live-auto-notes",
          isSetting: true,
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "ऑटो-रिकॉर्ड कक्षा नोट्स चालू / बंद" : "Toggle Auto-Record Class Notes",
          shortcut: "Alt+N",
          voicePhrase: isHi ? "ऑटो नोट्स" : "auto notes",
          description: isHi ? "लाइव कक्षा ऑडियो से अपने-आप नोट्स सहेजें" : "Automatically record and summarize live class notes",
          run: () => studentActionsRef.current.toggleAutoNotes(),
        },
        {
          id: "live-save-note",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "कक्षा नोट अभी सहेजें" : "Save Class Note Now",
          shortcut: "Alt+S",
          voicePhrase: isHi ? "नोट सेव करो" : "save note",
          description: isHi ? "वर्तमान रिकॉर्डेड कक्षा नोट तुरंत सहेजें" : "Save the current live class note immediately",
          run: () => studentActionsRef.current.saveNoteNow(),
        },
        {
          id: "live-read-reply",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "शिक्षक का ताज़ा उत्तर सुनें" : "Read Latest Teacher Reply",
          shortcut: "Alt+R",
          voicePhrase: isHi ? "शिक्षक का उत्तर" : "read reply",
          description: isHi
            ? "सूचना बंद करने के बाद भी शिक्षक का ताज़ा उत्तर सुनें"
            : "Read the latest teacher reply aloud anytime during class",
          run: () => studentActionsRef.current.readReply(),
        },
        {
          id: "live-toggle-doubts",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "लाइव प्रश्न पैनल खोलें / बंद करें" : "Toggle Live Doubts Drawer",
          shortcut: "Alt+D",
          voicePhrase: isHi ? "मेरे प्रश्न" : "my doubts",
          description: isHi
            ? "सभी लाइव प्रश्न और शिक्षक के उत्तर देखें"
            : "Open or close the live doubts and replies drawer",
          run: () => {
            classroomBarRef.current?.toggleDoubts();
          },
        },
        {
          id: "live-dismiss-reply",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "उत्तर सूचना या प्रश्न पैनल बंद करें" : "Dismiss Reply Notice / Close Doubts",
          shortcut: "Escape",
          voicePhrase: isHi ? "सूचना बंद" : "dismiss reply",
          description: isHi
            ? "शिक्षक उत्तर बैनर या प्रश्न पैनल बंद करें"
            : "Dismiss the reply toast or close the live doubts drawer",
          run: () => {
            classroomBarRef.current?.handleEscape();
          },
        },
        {
          id: "live-open-quiz",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "लाइव शिक्षक क्विज़ खोलें" : "Open Pushed Live Quiz",
          shortcut: "Alt+Q",
          voicePhrase: isHi ? "लाइव क्विज़" : "open quiz",
          description: isHi ? "शिक्षक द्वारा भेजा गया सक्रिय क्विज़ खोलें" : "Open the quiz pushed by your teacher",
          run: () => studentActionsRef.current.openPushedQuiz(),
        },
        {
          id: "live-leave-class",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "लाइव कक्षा छोड़ें" : "Leave Live Class",
          shortcut: "Alt+L",
          voicePhrase: isHi ? "क्लास छोड़ो" : "leave class",
          description: isHi ? "नोट्स सहेजकर लाइव कक्षा से बाहर निकलें" : "Save notes and leave the live classroom",
          run: () => studentActionsRef.current.leaveClass(),
        }
      );
    } else {
      // Keep core live-class shortcuts discoverable even before joining a room
      list.push(
        {
          id: "live-join-any-screen",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "किसी भी स्क्रीन से लाइव कक्षा से जुड़ें" : "Join Live Class from Any Screen",
          shortcut: "Alt+J",
          voicePhrase: isHi ? "लाइव क्लास" : "join live class",
          description: isHi
            ? "पुस्तकालय या रीडर से चल रही लाइव कक्षा से जुड़ें"
            : "Jump directly into a live class from Library or Reader",
          run: () => studentActionsRef.current.joinBgLiveClass(),
        },
        {
          id: "live-raise-hand-hint",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "हाथ उठाएँ (लाइव कक्षा में उपलब्ध)" : "Raise / Lower Hand (Live Class)",
          shortcut: "Alt+H",
          voicePhrase: isHi ? "हाथ उठाओ" : "raise hand",
          description: isHi ? "लाइव कक्षा में शामिल होने के बाद सक्रिय" : "Active while joined in a live class",
          run: () => studentActionsRef.current.raiseHand(),
        },
        {
          id: "live-unlock-audio-hint",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "शिक्षक ऑडियो चालू करें (लाइव कक्षा में)" : "Enable Teacher Audio (Live Class)",
          shortcut: "Alt+U",
          voicePhrase: isHi ? "ऑडियो चालू" : "enable audio",
          description: isHi ? "ऑडियो रुका हो तो तुरंत चालू करें" : "Unblock teacher audio inside a live class",
          run: () => dispatchVoiceActionRef.current({ type: "enable_audio" }),
        },
        {
          id: "live-request-repeat-hint",
          group: isHi ? "लाइव कक्षा" : "Live Classroom",
          label: isHi ? "दोहराने का अनुरोध (लाइव कक्षा में)" : "Request Repeat from Teacher (Live Class)",
          shortcut: "Alt+P",
          voicePhrase: isHi ? "फिर से बताएं" : "repeat please",
          description: isHi ? "शिक्षक को पिछली बात दोहराने का संकेत भेजें" : "Signal the teacher to repeat the last explanation",
          run: () => studentActionsRef.current.requestRepeat(),
        }
      );
    }

    return list;
  }, [isAnyStudentLiveRoom, lang, visionSettings.screenReaderMode]);

  const allCommands: PaletteCommand[] = useMemo(() => {
    if (!isTeacherEdition) return [...studentCommands, ...commands];
    const studentOnlyIds = new Set([
      "play",
      "repeat",
      "stop",
      "ask",
      "quiz",
      "toggle-voice-commands",
      "toggle-screen-reader-mode",
      "flag-teacher-review",
      "study-tools-bookmarks",
      "quick-bookmark",
      "dictionary-lookup",
      "toggle-reading-ruler",
      "open-pronunciation",
      "cycle-lens-style",
      "toggle-auto-pause-diagrams",
    ]);
    return commands.filter((cmd) => !studentOnlyIds.has(cmd.id));
  }, [isTeacherEdition, studentCommands, commands]);

  const commandPaletteEl = (
    <CommandPalette
      open={paletteMode !== "closed"}
      mode={paletteMode === "help" ? "help" : "commands"}
      lang={lang}
      commands={allCommands}
      screenReaderMode={visionSettings.screenReaderMode}
      onClose={() => {
        setPaletteMode("closed");
      }}
      onAnnounce={(msg) => {
        setStatusMessage(msg);
        if (!screenReaderModeRef.current) {
          speakAnnouncement(msg);
        } else {
          announceToScreenReader(msg, "polite");
        }
      }}
    />
  );

  const bgLiveRoomBannerEl =
    !isTeacherEdition && !isAnyStudentLiveRoom && bgLiveRoom ? (
      <section
        aria-label={
          lang === "hi"
            ? `लाइव कक्षा जारी है: ${bgLiveRoom.className}`
            : `Live class active: ${bgLiveRoom.className}`
        }
        className="w-full border-b-2 border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] px-4 py-2 shrink-0"
      >
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold">
            {lang === "hi"
              ? `लाइव कक्षा चालू है: ${bgLiveRoom.className} (कमरा ${bgLiveRoom.roomCode})`
              : `Live class in progress: ${bgLiveRoom.className} (Room ${bgLiveRoom.roomCode})`}
          </p>
          <button
            type="button"
            onClick={() => studentActionsRef.current.joinBgLiveClass()}
            aria-keyshortcuts="Alt+J"
            className="min-h-8 px-3 py-1 rounded border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold mono-data hover:opacity-90 whitespace-nowrap"
          >
            {lang === "hi" ? "लाइव कक्षा से जुड़ें (Alt+J)" : "Join Live Class (Alt+J)"}
          </button>
        </div>
      </section>
    ) : null;

  const classroomMeetBarBottomEl =
    classroom.role === "teacher" && classroom.roomCode ? (
      <ClassroomMeetBar
        placement="bottom"
        roomCode={classroom.roomCode}
        lang={lang}
        micOn={classroomAudio.micOn}
        audioLevel={classroomAudio.audioLevel}
        audioError={classroomAudio.audioError}
        activeSectionTitle={classroom.activeSectionTitle}
        participants={classroom.participants}
        liveDoubts={classroom.liveDoubts}
        onToggleMic={() => void classroomAudio.toggleMic()}
        onClearAudioError={classroomAudio.clearAudioError}
        onGrantMic={classroom.grantStudentMic}
        onRevokeMic={classroom.revokeStudentMic}
        onResolveDoubt={classroom.resolveLiveDoubt}
        onOpenQuizModal={classroom.openModal}
        onEndRoom={handleEndRoomAndReturn}
      />
    ) : null;

  const classroomMeetBarEl =
    classroom.role === "teacher" && classroom.roomCode ? (
      <ClassroomMeetBar
        roomCode={classroom.roomCode}
        lang={lang}
        micOn={classroomAudio.micOn}
        audioLevel={classroomAudio.audioLevel}
        audioError={classroomAudio.audioError}
        activeSectionTitle={classroom.activeSectionTitle}
        participants={classroom.participants}
        liveDoubts={classroom.liveDoubts}
        onToggleMic={() => void classroomAudio.toggleMic()}
        onClearAudioError={classroomAudio.clearAudioError}
        onGrantMic={classroom.grantStudentMic}
        onRevokeMic={classroom.revokeStudentMic}
        onResolveDoubt={classroom.resolveLiveDoubt}
        onOpenQuizModal={classroom.openModal}
        onEndRoom={handleEndRoomAndReturn}
      />
    ) : null;

  const myStudentParticipant = classroom.participants.find(
    (p) => p.peer_id === classroom.myPeerId
  );

  const classroomStudentBarEl =
    classroom.role === "student" && classroom.roomCode ? (
      <ClassroomStudentBar
        ref={classroomBarRef}
        roomCode={classroom.roomCode}
        lang={lang}
        connectionStatus={classroom.connectionStatus}
        following={classroom.studentFollowing}
        hasBufferedUpdate={classroom.studentHasBufferedUpdate}
        hasActiveQuiz={Boolean(classroom.activePushedQuiz)}
        liveAnnouncement={classroom.studentLiveAnnouncement}
        handRaised={Boolean(myStudentParticipant?.hand_raised)}
        micAllowed={classroomAudio.micAllowed}
        micOn={classroomAudio.micOn}
        teacherMutedLocally={classroomAudio.teacherMutedLocally}
        activeSectionTitle={classroom.activeSectionTitle}
        audioError={classroomAudio.audioError || classroomAudio.lastAudioError}
        syncError={classroom.errorMessage}
        audioBlocked={classroomAudio.audioBlocked}
        onUnlockAudio={() => void classroomAudio.unlockAudio()}
        remoteAudioActive={classroomAudio.remoteAudioActive || classroomAudio.teacherSpeaking}
        connectionState={classroomAudio.connectionState}
        onToggleRaiseHand={() => studentActionsRef.current.raiseHand()}
        onToggleMic={() => studentActionsRef.current.toggleMic()}
        onToggleTeacherMute={() => studentActionsRef.current.toggleTeacherMute()}
        onClearAudioError={classroomAudio.clearAudioError}
        onClearSyncError={classroom.clearError}
        autoRecordNotes={notesRecorder.autoRecordEnabled}
        isRecordingNotes={notesRecorder.isRecording}
        notesSaving={notesRecorder.isSaving}
        recordingElapsedSec={notesRecorder.recordingElapsedSec}
        notesStatus={notesRecorder.lastSavedStatus}
        notesSaveResult={notesRecorder.lastSaveResult}
        onToggleAutoRecordNotes={() => studentActionsRef.current.toggleAutoNotes()}
        onSaveNoteNow={() => studentActionsRef.current.saveNoteNow()}
        liveDoubts={classroom.liveDoubts}
        onSpeakText={speakAnnouncement}
        screenReaderMode={visionSettings.screenReaderMode}
        onToggleFollowing={() => studentActionsRef.current.toggleFollow()}
        onRequestRepeat={() => studentActionsRef.current.requestRepeat()}
        onOpenPushedQuiz={classroom.openActivePushedQuiz}
        onLeaveRoom={handleLeaveRoomAndReturn}
        compactMode={editionInfo.edition === "student"}
      />
    ) : null;

  if (!editionInfo.isResolved && appScreen === "library") {
    return (
      <>
        {persistentRemoteAudioEl}
        <main
          id="reader-main"
          className="min-h-screen bg-[var(--bg-canvas)] text-[var(--ink-secondary)] flex items-center justify-center"
        >
          <output className="text-sm font-medium">
            {lang === "hi" ? "STEMSense लोड हो रहा है…" : "Loading STEMSense…"}
          </output>
        </main>
      </>
    );
  }

  if (
    editionInfo.edition === "teacher" &&
    !editionHomeDismissed &&
    appScreen === "library"
  ) {
    return (
      <>
        {persistentRemoteAudioEl}
        <TeacherDashboard
          lang={lang}
          activeVisionProfile={visionSettings.profile}
          screenReaderMode={visionSettings.screenReaderMode}
          lanIp={editionInfo.lanIp}
          activeRoomCode={classroom.roomCode}
          onChangeLang={(next) => {
            setLang(next);
            langRef.current = next;
            studyLangRef.current = next;
            setStudyLang(next);
            const nextVoice = getDefaultVoice(next, voicesRef.current);
            voiceRef.current = nextVoice;
            setSelectedVoice(nextVoice);
            try {
              window.localStorage.setItem("stemsense.study_lang.v1", next);
            } catch {
              // ignore
            }
          }}
          onSelectVisionProfile={(id) => applyVisionProfile(id)}
          onToggleScreenReaderMode={() => {
            const next = !visionSettings.screenReaderMode;
            updateVisionSetting({
              screenReaderMode: next,
              lensStyle: next ? "off" : visionSettings.lensStyle,
              reducedMotion: next ? true : visionSettings.reducedMotion,
            });
            if (next) {
              setMagnifierOpen(false);
              magnifierOpenRef.current = false;
            }
          }}
          onLaunchLiveClass={async (cls, selection) => {
            if (selection?.sessionEntry?.sessionId) {
              const entry = selection.sessionEntry;
              try {
                const probePage = Math.max(1, entry.lastPage || 1);
                const probeRes = await fetch(
                  `/api/v1/sessions/${encodeURIComponent(entry.sessionId)}/prefetch/${probePage}`,
                  { method: "POST" }
                );
                if (probeRes.status === 404) {
                  const pruned = loadBookShelf().filter((x) => x.sessionId !== entry.sessionId);
                  try {
                    window.localStorage.setItem("stemsense.bookshelf.v1", JSON.stringify(pruned));
                  } catch {
                    // ignore
                  }
                  setBookShelf(pruned);
                  throw new Error(
                    langRef.current === "hi"
                      ? `"${entry.filename}" सत्र समाप्त हो गया है। कृपया PDF पुनः अपलोड करें।`
                      : `The uploaded session "${entry.filename}" has expired. Please re-upload the PDF.`
                  );
                }
              } catch (err) {
                if (err instanceof Error && /expired|समाप्त/i.test(err.message)) {
                  throw err;
                }
              }
            }
            const created = await classroom.createAndHostRoom({ classId: cls.id });
            if (created) {
              setEditionHomeDismissed(true);
              setAppScreen("reader");
              if (selection?.file) {
                void handleFileUpload(selection.file);
              } else if (selection?.sample) {
                void handleSampleSelect(selection.sample, { preserveLanguage: true });
              } else if (selection?.sessionEntry?.sessionId) {
                const entry = selection.sessionEntry;
                void loadBookPage(
                  entry.sessionId,
                  entry.filename,
                  entry.totalPages || 1,
                  entry.lastPage || 1,
                );
              } else if (selection?.sessionId) {
                void loadBookPage(
                  selection.sessionId,
                  selection.bookId || "Uploaded Textbook",
                  1,
                  1,
                );
              } else if (selection?.bookId) {
                const found = samplesRef.current.find(
                  (s) => s.sample_id === selection.bookId,
                );
                if (found) {
                  void handleSampleSelect(found, { preserveLanguage: true });
                } else {
                  setPendingDocTitle(selection.bookId);
                  setSyncDocKey(`library:${selection.bookId}`);
                  void openLibraryPdfSession(selection.bookId, 1)
                    .then((info) =>
                      loadBookPage(
                        info.session_id,
                        info.filename,
                        info.page_count,
                        info.requested_page,
                      ),
                    )
                    .catch(() => {
                      // keep default document if offline
                    });
                }
              }
            }
          }}
          onReturnToLiveClass={() => {
            setEditionHomeDismissed(true);
            setAppScreen("reader");
          }}
          onOpenLibrary={() => {
            setEditionHomeDismissed(true);
            setAppScreen("library");
          }}
          onPushQuizLive={async (quiz, cls) => {
            if (
              classroom.role === "teacher" &&
              classroom.roomCode &&
              (!classroom.activeClassId || classroom.activeClassId === cls.id)
            ) {
              const ok = classroom.pushCustomQuizToClass(quiz, cls.id);
              if (ok) {
                setEditionHomeDismissed(true);
                setAppScreen("reader");
              }
            } else {
              const msg =
                langRef.current === "hi"
                  ? "क्विज़ लाइव भेजने के लिए पहले इस कक्षा के लिए लाइव कक्षा शुरू करें।"
                  : "Launch a live class for this class first to push a quiz live.";
              setStatusMessage(msg);
              announceToScreenReader(msg, "polite");
            }
          }}
        />
        {classroomModalEl}
        {classEndingModalEl}
      <AsyncDoubtDialog
        open={selfStudyDoubt.open}
        lang={lang}
        serverBaseUrl={activeTeacherServerUrl}
        docId={syncDocKey || doc.filename || null}
        pageNumber={currentPage?.page_number ?? null}
        blockId={activeBlockId}
        initialQuestion={selfStudyDoubt.question}
        aiAttempt={selfStudyDoubt.aiAnswer}
        screenReaderMode={visionSettings.screenReaderMode}
        onSpeakText={speakAnnouncement}
        onClose={() => setSelfStudyDoubt({ open: false, question: "", aiAnswer: "" })}
      />
      </>
    );
  }

  if (
    editionInfo.edition === "student" &&
    !editionHomeDismissed &&
    appScreen === "library"
  ) {
    return (
      <>
        {persistentRemoteAudioEl}
        <StudentHome
          ref={studentHomeRef}
          lang={lang}
          activeVisionProfile={visionSettings.profile}
          screenReaderMode={visionSettings.screenReaderMode}
          voiceCmdsOn={voiceCmdsOn}
          onToggleVoiceCmds={handleToggleVoiceCmdsShared}
          onOpenCommandPalette={handleOpenCommandPaletteShared}
          onOpenHelpMenu={openHelpMenu}
          shortcutsDisabled={!numberShortcutsOn}
          onChangeLang={(next) => {
            setLang(next);
            langRef.current = next;
            studyLangRef.current = next;
            setStudyLang(next);
            const nextVoice = getDefaultVoice(next, voicesRef.current);
            voiceRef.current = nextVoice;
            setSelectedVoice(nextVoice);
            try {
              window.localStorage.setItem("stemsense.study_lang.v1", next);
            } catch {
              // ignore
            }
          }}
          onSelectVisionProfile={(id) => applyVisionProfile(id)}
          onToggleScreenReaderMode={handleToggleScreenReaderModeShared}
          onTeacherServerUrlChange={handleTeacherServerUrlChange}
          onJoinLiveRoom={async (code, serverBaseUrl, identity) => {
            const normalized = normalizeServerBaseUrl(serverBaseUrl);
            if (normalized) setActiveTeacherServerUrl(normalized);
            if (identity?.displayName) studentDisplayNameRef.current = identity.displayName;
            const ok = await classroom.joinRoomAsStudent(code, serverBaseUrl, identity);
            if (ok) {
              setEditionHomeDismissed(true);
              setAppScreen("reader");
              speakAnnouncement(
                langRef.current === "hi"
                  ? `लाइव कक्षा ${code} खुल गई।`
                  : `Joined live classroom ${code}.`
              );
              focusMainLandmark();
            }
            return ok;
          }}
          onJoinedClass={(info) => {
            const normalized = normalizeServerBaseUrl(info.serverBaseUrl);
            if (normalized) setActiveTeacherServerUrl(normalized);
            if (info.studentName) studentDisplayNameRef.current = info.studentName;
            if (info.activeRoomCode) {
              setEditionHomeDismissed(true);
              setAppScreen("reader");
              focusMainLandmark();
            }
          }}
          onOpenSelfStudy={() => {
            goToLibraryScreen();
          }}
          classEndedNotice={classEndedNotice}
          onDismissClassEndedNotice={() => {
            setClassEndedNotice(null);
            try {
              window.sessionStorage.removeItem(CLASS_ENDED_NOTICE_KEY);
            } catch {
              // ignore
            }
          }}
        />
        {commandPaletteEl}
        {classroomModalEl}
        {classEndingModalEl}
      <AsyncDoubtDialog
        open={selfStudyDoubt.open}
        lang={lang}
        serverBaseUrl={activeTeacherServerUrl}
        docId={syncDocKey || doc.filename || null}
        pageNumber={currentPage?.page_number ?? null}
        blockId={activeBlockId}
        initialQuestion={selfStudyDoubt.question}
        aiAttempt={selfStudyDoubt.aiAnswer}
        screenReaderMode={visionSettings.screenReaderMode}
        onSpeakText={speakAnnouncement}
        onClose={() => setSelfStudyDoubt({ open: false, question: "", aiAnswer: "" })}
      />
      </>
    );
  }

  return appScreen === "library" ? (
    <>
      {persistentRemoteAudioEl}
      {bgLiveRoomBannerEl}
      {classroomMeetBarEl}
      {classroomStudentBarEl}
      <LibraryHub
        lang={lang}
        studyLang={studyLang}
        onChangeStudyLang={(next) => {
          studyLangRef.current = next;
          setStudyLang(next);
          try {
            window.localStorage.setItem("stemsense.study_lang.v1", next);
          } catch {
            // ignore
          }
          const nextVoice = getDefaultVoice(next, voicesRef.current);
          voiceRef.current = nextVoice;
          setSelectedVoice(nextVoice);
        }}
        samples={samples}
        bookShelf={bookShelf}
        lastDocTitle={bookSession?.filename || doc.filename || "Wave Optics"}
        lastPageNumber={bookSession?.currentPage || currentPage?.page_number || pageIdx + 1}
        lastTotalPages={bookSession?.totalPages || doc.page_count || doc.pages.length || 1}
        activeVisionProfile={visionSettings.profile}
        screenReaderMode={visionSettings.screenReaderMode}
        onToggleScreenReaderMode={handleToggleScreenReaderModeShared}
        shortcutsDisabled={!numberShortcutsOn}
        voiceCmdsOn={voiceCmdsOn}
        onToggleVoiceCmds={handleToggleVoiceCmdsShared}
        onOpenCommandPalette={handleOpenCommandPaletteShared}
        onOpenHelpMenu={openHelpMenu}
        onChangeLang={(next) => {
          setLang(next);
          langRef.current = next;
          studyLangRef.current = next;
          setStudyLang(next);
          const nextVoice = getDefaultVoice(next, voicesRef.current);
          voiceRef.current = nextVoice;
          setSelectedVoice(nextVoice);
          try {
            window.localStorage.setItem("stemsense.study_lang.v1", next);
          } catch {
            // ignore
          }
        }}
        onSelectVisionProfile={(id) => applyVisionProfile(id)}
        onResumeLast={() => {
          setAppScreen("reader");
          focusMainLandmark();
          void speakAnnouncement(
            langRef.current === "hi"
              ? `${bookSession?.filename || doc.filename} खोला गया। पढ़ने के लिए 5 या स्पेस दबाएँ।`
              : `Resumed ${bookSession?.filename || doc.filename}, page ${bookSession?.currentPage || currentPage?.page_number || pageIdx + 1}. Press 5 or Space to read.`,
          );
        }}
        onOpenSample={(s) => {
          setAppScreen("reader");
          focusMainLandmark();
          void handleSampleSelect(s);
        }}
        onOpenShelfEntry={(entry) => {
          setAppScreen("reader");
          focusMainLandmark();
          if (entry.sessionId && entry.totalPages > 1) {
            void loadBookPage(entry.sessionId, entry.filename, entry.totalPages, entry.lastPage);
          }
        }}
        onUploadPdf={(file) => {
          setAppScreen("reader");
          void handleFileUpload(file);
        }}
        onOpenImportedDoc={(rawDoc) => {
          const cast = rawDoc as unknown as DocumentAnalysisResponse;
          if (cast?.pages?.length) {
            setBookSession(null);
            setSyncDocKey(cast.filename || "imported");
            setDoc(cast);
            setPageIdx(0);
            setActiveBlockId(cast.pages[0]?.blocks?.[0]?.block_id ?? null);
            setAppScreen("reader");
            setStatusMessage(`Opened imported document: ${cast.filename}`);
          }
        }}
        onOpenParitySuite={() => {
          captureFocus();
          setParityTab("math");
          setParityOpen(true);
        }}
        onOpenClassroom={classroom.openModal}
        classroomActive={Boolean(classroom.roomCode)}
        classroomCode={classroom.roomCode}
        onOpenSearchPage={(pgNum) => {
          setAppScreen("reader");
          if (bookSession) {
            void loadBookPage(bookSession.sessionId, bookSession.filename, bookSession.totalPages, pgNum);
          } else {
            const idx = doc.pages.findIndex((p) => p.page_number === pgNum);
            if (idx >= 0) setPageIdx(idx);
          }
        }}
        onOpenLibraryPdf={(docId, pgNum) => {
          setPendingDocTitle(docId);
          setSyncDocKey(`library:${docId}`);
          setAppScreen("reader");
          setStatusMessage(`Opening ${docId}, page ${pgNum}...`);
          void openLibraryPdfSession(docId, pgNum)
            .then((info) => loadBookPage(info.session_id, info.filename, info.page_count, info.requested_page))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : `Could not open ${docId}.`;
              setStatusMessage(msg);
              void speakAnnouncement(msg);
            });
        }}
        onSpeak={(txt) => {
          void speakAnnouncement(txt, false, true);
        }}
        showEditionPreview={editionInfo.edition === "both"}
        onBackToHome={
          editionInfo.edition === "teacher" || editionInfo.edition === "student"
            ? () => setEditionHomeDismissed(false)
            : undefined
        }
        backToHomeLabel={
          editionInfo.edition === "teacher"
            ? lang === "hi"
              ? "शिक्षक डैशबोर्ड"
              : "Back to Dashboard"
            : lang === "hi"
              ? "छात्र गृह"
              : "Back to Home"
        }
      />
      <ParitySuiteModal
        open={parityOpen}
        initialTab={parityTab}
        screenReaderMode={visionSettings.screenReaderMode}
        docId={doc.filename || bookSession?.filename || "document"}
        docTitle={doc.filename || bookSession?.filename || "STEMSense Document"}
        pageNumber={bookSession?.currentPage || currentPage?.page_number || pageIdx + 1}
        activeBlockId={activeBlockId || ""}
        activeText={
          (lang === "hi"
            ? blocks[activeBlockIndex]?.text_hi || blocks[activeBlockIndex]?.text_en
            : blocks[activeBlockIndex]?.text_en || blocks[activeBlockIndex]?.text_hi) || ""
        }
        activeLatex={
          (inspectedBlock?.block_type === "equation"
            ? inspectedBlock.equation?.latex
            : blocks.find((b) => b.block_type === "equation")?.equation?.latex) || ""
        }
        activeDiagramTitle={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock.diagram?.title
            : blocks.find((b) => b.block_type === "diagram")?.diagram?.title) || undefined
        }
        activeDiagramLabels={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock
            : blocks.find((b) => b.block_type === "diagram")
          )?.diagram?.nodes
            ?.map((n) => n.label)
            .filter((x): x is string => Boolean(x)) || []
        }
        activeDiagramCropUrl={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock.source_crop?.crop_url
            : blocks.find((b) => b.block_type === "diagram")?.source_crop?.crop_url) || undefined
        }
        onLoadImportedDoc={(rawDoc) => {
          const cast = rawDoc as unknown as DocumentAnalysisResponse;
          if (cast?.pages?.length) {
            setBookSession(null);
            setDoc(cast);
            setPageIdx(0);
            setActiveBlockId(cast.pages[0]?.blocks?.[0]?.block_id ?? null);
            setAppScreen("reader");
          }
        }}
        pageParagraphs={blocks
          .map((b) => (lang === "hi" ? b.text_hi || b.text_en : b.text_en || b.text_hi) || "")
          .filter(Boolean)}
        currentPreferences={{ fontId, lang, rate, readingRuler }}
        onPreferencesPulled={handlePreferencesPulled}
        onOpenLibraryPdf={(docId, pgNum) => {
          setParityOpen(false);
          setAppScreen("reader");
          setStatusMessage(`Opening ${docId}, page ${pgNum}...`);
          void openLibraryPdfSession(docId, pgNum)
            .then((info) => loadBookPage(info.session_id, info.filename, info.page_count, info.requested_page))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : `Could not open ${docId}.`;
              setStatusMessage(msg);
              void speakAnnouncement(msg, true);
            });
        }}
        onClose={() => {
          setParityOpen(false);
          restoreFocus();
        }}
        onSpeakText={(txt) => {
          void speakAnnouncement(txt, false, true);
        }}
        onJumpToPage={(pgNum) => {
          setAppScreen("reader");
          if (bookSession) {
            void loadBookPage(bookSession.sessionId, bookSession.filename, bookSession.totalPages, pgNum);
          } else {
            const idx = doc.pages.findIndex((p) => p.page_number === pgNum);
            if (idx >= 0) setPageIdx(idx);
          }
        }}
      />
      {commandPaletteEl}
      {classroomModalEl}
      {classEndingModalEl}
      <AsyncDoubtDialog
        open={selfStudyDoubt.open}
        lang={lang}
        serverBaseUrl={activeTeacherServerUrl}
        docId={syncDocKey || doc.filename || null}
        pageNumber={currentPage?.page_number ?? null}
        blockId={activeBlockId}
        initialQuestion={selfStudyDoubt.question}
        aiAttempt={selfStudyDoubt.aiAnswer}
        screenReaderMode={visionSettings.screenReaderMode}
        onSpeakText={speakAnnouncement}
        onClose={() => setSelfStudyDoubt({ open: false, question: "", aiAnswer: "" })}
      />
    </>
  ) : (
    <>
    {persistentRemoteAudioEl}
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {bgLiveRoomBannerEl}
      {/* Top Utility Header */}
      <header
        aria-label={lang === "hi" ? "रीडर शीर्ष पट्टी" : "Reader header"}
        className="relative z-40 shrink-0 min-h-14 lg:min-h-16 border-b-2 border-[var(--border-strong)] bg-[var(--bg-chrome)] px-3 sm:px-5 py-2"
      >
        {/* Active-only Screen-Reader First banner when ON (compact pill sits first in header DOM order when OFF) */}
        {!isTeacherEdition && visionSettings.screenReaderMode && (
          <div className="max-w-[1600px] mx-auto mb-1.5 flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--border-muted)]">
            <span className="text-[11px] font-bold mono-data text-[var(--accent)]">
              {lang === "hi"
                ? "स्क्रीन-रीडर प्रथम (NVDA / JAWS) चालू · Alt+Shift शॉर्टकट · ऑटो-स्पीच बंद"
                : "Screen-Reader First (NVDA / JAWS) active · Alt+Shift shortcuts · Auto-speech off"}
            </span>
          </div>
        )}
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          {/* Compact SR-First toggle (first Tab stop after Skip Link!) + Brand Wordmark + Back Escape Hatch + Single Filename */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {!isTeacherEdition && (
              <button
                type="button"
                onClick={() => {
                  const next = !visionSettings.screenReaderMode;
                  updateVisionSetting({
                    screenReaderMode: next,
                    lensStyle: next ? "off" : visionSettings.lensStyle,
                    reducedMotion: next ? true : visionSettings.reducedMotion,
                  });
                  if (next) {
                    setMagnifierOpen(false);
                    magnifierOpenRef.current = false;
                  }
                  const msg = next
                    ? lang === "hi"
                      ? "स्क्रीन-रीडर प्रथम मोड (NVDA / JAWS) चालू। शॉर्टकट अब Alt+Shift के साथ काम करेंगे और ऑटो-स्पीच बंद है।"
                      : "Screen-Reader First mode (NVDA / JAWS) ON. Shortcuts now require Alt+Shift and auto-speech is off."
                    : lang === "hi"
                      ? "स्क्रीन-रीडर प्रथम मोड बंद। एक-कुंजी शॉर्टकट चालू।"
                      : "Screen-Reader First mode OFF. Single-key shortcuts enabled.";
                  setStatusMessage(msg);
                  if (!next) {
                    speakAnnouncement(msg);
                  } else {
                    announceToScreenReader(msg, "polite");
                  }
                }}
                aria-pressed={visionSettings.screenReaderMode}
                title={
                  lang === "hi"
                    ? "NVDA / JAWS के लिए Alt+Shift शॉर्टकट चालू करें"
                    : "Enable Screen-Reader First mode (Alt+Shift shortcuts for NVDA / JAWS)"
                }
                className={`h-8 px-2.5 rounded-full text-xs font-bold mono-data border-[1.5px] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                  !isTeacherEdition && !visionSettings.screenReaderMode
                    ? "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[200]"
                    : ""
                } ${
                  visionSettings.screenReaderMode
                    ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                }`}
              >
                <span className="sr-only">
                  {lang === "hi" ? "स्क्रीन-रीडर प्रथम (NVDA / JAWS): " : "Screen-Reader First (NVDA / JAWS): "}
                </span>
                <span>
                  {lang === "hi"
                    ? `SR: ${visionSettings.screenReaderMode ? "चालू" : "बंद"}`
                    : `SR First: ${visionSettings.screenReaderMode ? "ON" : "OFF"}`}
                </span>
              </button>
            )}
            {(!isStudentLiveClass || isTeacherEdition) && (
            <button
              type="button"
              onClick={() => {
                if (isTeacherEdition) {
                  stopPlayback();
                  setEditionHomeDismissed(false);
                  setAppScreen("library");
                  void speakAnnouncement(
                    langRef.current === "hi"
                      ? "शिक्षक डैशबोर्ड खुल गया।"
                      : "Returned to Teacher Dashboard.",
                  );
                } else if (isStudentLiveClass) {
                  handleLeaveRoomAndReturn();
                } else {
                  returnToLibrary();
                }
              }}
              aria-label={
                isTeacherEdition
                  ? lang === "hi"
                    ? "शिक्षक डैशबोर्ड पर वापस जाएँ"
                    : "Back to Dashboard"
                  : isStudentLiveClass
                    ? lang === "hi"
                      ? "छात्र गृह पर वापस जाएँ"
                      : "Back to Home"
                    : lang === "hi"
                      ? "पुस्तकालय पर वापस जाएँ"
                      : "Back to Library"
              }
              className="h-9 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
            >
              <span aria-hidden="true">←</span>
              <span className="hidden sm:inline">
                {isTeacherEdition
                  ? lang === "hi"
                    ? "डैशबोर्ड"
                    : "Dashboard"
                  : isStudentLiveClass
                    ? lang === "hi"
                      ? "गृह"
                      : "Home"
                    : lang === "hi"
                      ? "पुस्तकालय"
                      : "Library"}
              </span>
            </button>
            )}
            <h1 className="text-lg lg:text-xl font-bold tracking-tight text-[var(--ink-primary)] flex items-center gap-2 shrink-0">
              <BookOpen className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
              <span>STEMSense</span>
            </h1>
            <span
              className="hidden md:inline-block h-5 w-px bg-[var(--border-muted)]"
              aria-hidden="true"
            />
            <span
              lang="en"
              className="hidden md:inline-block mono-data text-xs font-bold px-2 py-1 border border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] truncate max-w-[200px] lg:max-w-[260px]"
            >
              {(pendingDocTitle || doc.filename)
                .replace(/\s*[-–—]\s*openstax-[a-z0-9-]+(?:\.pdf)?$/i, "")
                .replace(/\s*\(openstax-[a-z0-9-]+(?:\.pdf)?\)$/i, "")}
            </span>
          </div>

          {/* Primary Top-Bar Controls (<=5) + Secondary Utilities at 2xl+ */}
          <div className="flex flex-wrap items-center gap-1.5">
            {!isTeacherEdition && (
            <button
              type="button"
              onClick={openAskDialog}
              title={
                lang === "hi"
                  ? "बोलकर या लिखकर प्रश्न पूछें (4)"
                  : "Ask this page by voice or text (4)"
              }
              className="h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90 whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lang === "hi" ? "पूछें (4)" : "Ask (4)"}</span>
              <span className="sr-only">
                {lang === "hi"
                  ? ": इस पृष्ठ से प्रश्न पूछें"
                  : ": ask this page by voice or text"}
              </span>
            </button>
            )}

            {!isTeacherLiveClass && !isStudentLiveClass && (
              <>
            <button
              type="button"
              onClick={openQuizDialog}
              aria-label={
                lang === "hi"
                  ? "त्वरित जाँच प्रश्नोत्तरी (6)"
                  : "Quick Check quiz (6)"
              }
              title={lang === "hi" ? "त्वरित प्रश्नोत्तरी (6)" : "Quick Check quiz (6)"}
              className="h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <span>{lang === "hi" ? "क्विज़ (6)" : "Quiz (6)"}</span>
            </button>

            <button
              ref={lensBtnRef}
              type="button"
              onClick={handleToggleMagnifier}
              aria-pressed={magnifierOpen}
              aria-label={
                lang === "hi"
                  ? "लेंस — HD मैग्निफायर चालू या बंद करें"
                  : "Lens — Toggle HD reading magnifier"
              }
              title={
                lang === "hi"
                  ? "वर्तमान वाक्य और आरेख पर HD ज़ूम लेंस"
                  : "HD reading magnifier lens"
              }
              className={`h-9 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold transition-colors whitespace-nowrap ${
                magnifierOpen
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              }`}
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{lang === "hi" ? "लेंस" : "Lens"}</span>
            </button>
              </>
            )}

            {/* Single consolidated Voice (V) toggle promoted into top bar (Student & both modes) */}
            {!isTeacherEdition && (
              <button
                type="button"
                aria-pressed={voiceCmdsOn}
                onClick={() => setVoiceCmdsOn((v) => !v)}
                className={`h-9 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold whitespace-nowrap transition-colors ${
                  voiceCmdsOn
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <span>
                  {lang === "hi"
                    ? `वॉइस (V): ${voiceCmdsOn ? "चालू" : "बंद"}`
                    : `Voice (V): ${voiceCmdsOn ? "ON" : "OFF"}`}
                </span>
              </button>
            )}

            {/* Single Consolidated Study & Voice Language Selector (preserves all 8 languages + shortcut 8) */}
            <select
              aria-label="Study & voice language"
              value={studyLang}
              onChange={(e) => {
                const next = e.target.value as StudyLanguageCode;
                stopPlayback(true);
                studyLangRef.current = next;
                setStudyLang(next);
                try {
                  window.localStorage.setItem("stemsense.study_lang.v1", next);
                } catch {
                  // ignore
                }
                if (next === "en" || next === "hi") {
                  handleLanguageChange(next);
                } else {
                  const nextVoice = getDefaultVoice(next, voicesRef.current);
                  voiceRef.current = nextVoice;
                  setSelectedVoice(nextVoice);
                }
                e.currentTarget.blur();
              }}
              className={`h-9 px-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs mono-data font-bold max-w-[140px] shrink-0 ${
                !isTeacherEdition && isStudentLiveClass ? "max-w-[112px] lg:max-w-[140px]" : ""
              }`}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
              <option value="ta">தமிழ் (Tamil)</option>
              <option value="te">తెలుగు (Telugu)</option>
              <option value="ml">മലയാളം (Malayalam)</option>
              <option value="bn">বাংলা (Bengali)</option>
              <option value="mr">मराठी (Marathi)</option>
              <option value="kn">ಕನ್ನಡ (Kannada)</option>
            </select>

            {/* Upload & Samples live in Menu (0) and ← Library; keep Theme & Text Size at 2xl+ */}
            {!isTeacherLiveClass && !isStudentLiveClass && (
            <div className="hidden 2xl:inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-pressed={theme === "contrast"}
                aria-label={
                  lang === "hi"
                    ? theme === "contrast"
                      ? "पेपर थीम पर जाएँ"
                      : "उच्च कंट्रास्ट थीम चालू करें"
                    : theme === "contrast"
                      ? "Switch to Paper theme"
                      : "Switch to High Contrast theme"
                }
                title={
                  lang === "hi"
                    ? "पेपर / उच्च कंट्रास्ट थीम बदलें"
                    : "Switch Paper / High Contrast theme"
                }
                className={`h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold transition-colors whitespace-nowrap ${
                  theme === "contrast"
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                {theme === "contrast" ? (
                  <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Contrast className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {lang === "hi"
                    ? theme === "contrast"
                      ? "कंट्रास्ट"
                      : "पेपर"
                    : theme === "contrast"
                      ? "Contrast"
                      : "Paper"}
                </span>
              </button>

              <button
                type="button"
                onClick={cycleTextScale}
                aria-label={
                  lang === "hi"
                    ? `टेक्स्ट आकार ${textScale}%। बड़ा करने के लिए दबाएँ।`
                    : `Text size ${textScale}%. Press to enlarge.`
                }
                title={
                  lang === "hi"
                    ? "टेक्स्ट आकार बदलें (100% / 115% / 130%)"
                    : "Cycle text size (100% / 115% / 130%)"
                }
                className="h-9 px-2.5 inline-flex items-center gap-1 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap"
              >
                <Type className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{textScale}%</span>
              </button>
            </div>
            )}

            {!isTeacherLiveClass && !isStudentLiveClass && (
            <button
              type="button"
              onClick={
                editionInfo.edition === "student" ? goToStudentHome : classroom.openModal
              }
              aria-label={
                editionInfo.edition === "student"
                  ? lang === "hi"
                    ? "छात्र गृह — लाइव कक्षा से जुड़ें या होम पर लौटें"
                    : "Student Home — Join live class or return home"
                  : classroom.roomCode
                    ? lang === "hi"
                      ? `कक्षा सिंक — कमरा ${classroom.roomCode} खोलें`
                      : `Classroom Sync — Room ${classroom.roomCode}`
                    : lang === "hi"
                      ? "कक्षा सिंक खोलें — शिक्षक या छात्र के रूप में जुड़ें"
                      : "Open Classroom Sync — Host as teacher or join as student"
              }
              aria-haspopup={editionInfo.edition === "student" ? undefined : "dialog"}
              className={`h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold transition-colors whitespace-nowrap ${
                classroom.roomCode
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">
                {editionInfo.edition === "student"
                  ? lang === "hi"
                    ? "छात्र गृह"
                    : "Student Home"
                  : classroom.roomCode
                    ? lang === "hi"
                      ? `कमरा ${classroom.roomCode}`
                      : `Room ${classroom.roomCode}`
                    : lang === "hi"
                      ? "कक्षा"
                      : "Classroom"}
              </span>
            </button>
            )}
            {!isStudentLiveClass && (
            <button
              type="button"
              onClick={() => {
                captureFocus();
                setParityTab("math");
                setParityOpen(true);
              }}
              aria-label={
                lang === "hi"
                  ? "ब्रेल व निर्यात — Math Tree, Braille Display, BANA Tactile SVG, Import, Search, Account"
                  : "Braille & Export — Math Tree, Braille Display, BANA Tactile SVG, Import, Search, Account"
              }
              className="h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90 whitespace-nowrap"
            >
              <span className="hidden sm:inline">{lang === "hi" ? "ब्रेल व निर्यात" : "Braille & Export"}</span>
              <span className="sm:hidden" aria-hidden="true">★</span>
            </button>
            )}
            <button
              ref={menuBtnRef}
              type="button"
              onClick={openHelpMenu}
              title={
                lang === "hi"
                  ? "मेनू, अपलोड, थीम व सहायता (0)"
                  : "Menu, Upload, Samples, Theme & Help (0)"
              }
              className="h-9 px-2.5 inline-flex items-center gap-1.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{lang === "hi" ? "मेनू (0)" : "Menu (0)"}</span>
              <span className="sr-only">
                {lang === "hi"
                  ? ": सभी शॉर्टकट खोलें"
                  : ": open menu and spoken key guide"}
              </span>
            </button>
          </div>
        </div>
      </header>
      {!isTeacherEdition && classroomMeetBarEl}
      {classroomStudentBarEl}

      {/* Hidden file input always mounted so Menu -> Upload works on all screen sizes */}
      <label htmlFor="stemsense-file-upload" className="sr-only">
        {lang === "hi" ? "पाठ्यपुस्तक PDF या छवि चुनें" : "Choose textbook PDF or image file"}
      </label>
      <input
        id="stemsense-file-upload"
        ref={fileInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileUpload(f);
          e.target.value = "";
        }}
      />

      {/* Upload Popover (fixed top-right so it always renders whether opened from header or Menu 0) */}
      {uploadOpen && (
        // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
        <div
          id="upload-popover"
          ref={uploadPopoverRef}
          role="dialog"
          aria-labelledby="upload-popover-title"
          className="fixed right-3 sm:right-5 top-16 z-[70] w-[min(92vw,380px)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-4"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 id="upload-popover-title" className="text-sm font-bold text-[var(--ink-primary)]">
              {lang === "hi" ? "पाठ्यपुस्तक पृष्ठ अपलोड करें" : "Upload Textbook Page"}
            </h2>
            <button
              type="button"
              onClick={() => {
                setUploadOpen(false);
                restoreFocus(uploadBtnRef.current ?? menuBtnRef.current);
              }}
              aria-label={lang === "hi" ? "अपलोड विंडो बंद करें" : "Close upload dialog"}
              className="w-8 h-8 inline-flex items-center justify-center border border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs text-[var(--ink-secondary)] leading-relaxed mb-3">
            {lang === "hi"
              ? "पूरी किताब या अध्याय एक बार अपलोड करें — चुना हुआ पृष्ठ तुरंत खुलेगा और बाकी पृष्ठ बदलते ही लोड होंगे।"
              : "Upload a whole chapter or book PDF once. It opens at the chosen page and loads other pages on demand as you flip."}
          </p>
          <label className="flex items-center justify-between gap-3 mb-3 text-xs font-bold text-[var(--ink-primary)]">
            <span>{lang === "hi" ? "प्रारंभिक पृष्ठ #" : "Start at Page #"}</span>
            <input
              ref={uploadStartInputRef}
              type="number"
              min={1}
              step={1}
              value={uploadPageNumber}
              onChange={(e) => setUploadPageNumber(e.target.value)}
              className="w-20 h-8 px-2 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-plate)] text-[var(--ink-primary)] mono-data text-xs font-bold"
              aria-label={lang === "hi" ? "विश्लेषण हेतु PDF पृष्ठ संख्या" : "PDF page number to open first"}
            />
          </label>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-2.5 px-3 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90"
          >
            {lang === "hi" ? "फ़ाइल चुनें…" : "Choose File from Device…"}
          </button>
        </div>
      )}

      {/* Samples Popover (fixed top-right so it always renders whether opened from header or Menu 0) */}
      {samplesOpen && (
        // eslint-disable-next-line jsx-a11y/prefer-tag-over-role
        <div
          id="samples-popover"
          ref={samplesPopoverRef}
          role="dialog"
          aria-labelledby="samples-popover-title"
          className="fixed right-3 sm:right-5 top-16 z-[70] w-[min(92vw,420px)] border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 max-h-[70vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 id="samples-popover-title" className="text-sm font-bold text-[var(--ink-primary)]">
              {lang === "hi" ? "NCERT पाठ्यपुस्तक नमूने" : "Bundled NCERT Samples"}
            </h2>
            <button
              ref={samplesCloseBtnRef}
              type="button"
              onClick={() => {
                setSamplesOpen(false);
                restoreFocus(samplesBtnRef.current ?? menuBtnRef.current);
              }}
              aria-label={lang === "hi" ? "नमूने विंडो बंद करें" : "Close samples dialog"}
              className="w-8 h-8 inline-flex items-center justify-center border border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {samples.length === 0 ? (
            <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
              {lang === "hi"
                ? "अतिरिक्त नमूना पृष्ठ अभी उपलब्ध नहीं हैं। पहले से लोड पाठ पढ़ने के लिए Space या 5 दबाएँ।"
                : "More sample pages are unavailable right now. Check that the reading service is running, or keep reading the preloaded lesson."}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {samples.map((s) => (
                <li key={s.sample_id}>
                  <button
                    type="button"
                    onClick={() => void handleSampleSelect(s)}
                    className="w-full text-left border border-[var(--border-muted)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] hover:border-[var(--accent)] p-2.5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        lang={s.language.toLowerCase().startsWith("hi") ? "hi" : "en"}
                        className="text-sm font-bold text-[var(--ink-primary)]"
                      >
                        {s.title}
                      </span>
                      <span className="mono-data text-xs font-bold px-1.5 py-0.5 border border-[var(--border-muted)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] shrink-0">
                        {s.language.toUpperCase()} · P{s.page_number}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] mt-1">
                      {s.subject} · {s.grade} — {s.highlight}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Secondary Sub-Navigation Strip */}
      <nav
        aria-label={lang === "hi" ? "दृश्य व आरेख नेविगेशन" : "Page view and figure navigation"}
        className="relative shrink-0 z-40 min-h-11 border-b border-[var(--border-muted)] bg-[var(--bg-canvas)] px-3 sm:px-5 py-1.5"
      >
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle: Reading View vs Original Page */}
            {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role */}
            <div
              role="group"
              aria-label={lang === "hi" ? "पृष्ठ दृश्य चुनें" : "Page view mode"}
              className="inline-flex border-[1.5px] border-[var(--border-strong)]"
            >
              <button
                type="button"
                aria-pressed={viewMode === "reading"}
                onClick={() => setViewMode("reading")}
                className={`min-h-8 h-auto py-1 sm:h-8 sm:py-0 px-2.5 inline-flex items-center gap-1.5 mono-data text-xs font-bold transition-colors ${
                  viewMode === "reading"
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "hi" ? "पठन दृश्य" : "Reading View"}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "original"}
                onClick={() => setViewMode("original")}
                className={`min-h-8 h-auto py-1 sm:h-8 sm:py-0 px-2.5 inline-flex items-center gap-1.5 border-l-[1.5px] border-[var(--border-strong)] mono-data text-xs font-bold transition-colors ${
                  viewMode === "original"
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <FileImage className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === "hi" ? "मूल पृष्ठ" : "Original Page"}</span>
              </button>
            </div>

            {/* Lazy book pagination controls (uploaded multi-page PDFs) */}
            {bookSession && bookSession.totalPages > 1 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const num = Number.parseInt(pageJumpInput, 10);
                  if (Number.isFinite(num)) {
                    void loadBookPage(
                      bookSession.sessionId,
                      bookSession.filename,
                      bookSession.totalPages,
                      num
                    );
                  }
                  (document.activeElement as HTMLElement | null)?.blur?.();
                }}
                aria-label={lang === "hi" ? "पुस्तक पृष्ठ नेविगेशन" : "Book page navigation"}
                className="inline-flex items-center border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)]"
              >
                <button
                  type="button"
                  disabled={bookSession.currentPage <= 1 || isAnalyzing}
                  onClick={() =>
                    void loadBookPage(
                      bookSession.sessionId,
                      bookSession.filename,
                      bookSession.totalPages,
                      bookSession.currentPage - 1
                    )
                  }
                  aria-label={lang === "hi" ? "पिछला पृष्ठ" : "Previous book page"}
                  title={lang === "hi" ? "पिछला पृष्ठ (Shift+9)" : "Previous page (Shift+9)"}
                  className="h-8 w-8 inline-flex items-center justify-center hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <label className="inline-flex items-center gap-1 px-1.5 border-x border-[var(--border-muted)] mono-data text-xs font-bold text-[var(--ink-primary)]">
                  <span className="sr-only">
                    {lang === "hi" ? "पृष्ठ संख्या पर जाएँ" : "Jump to page number"}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={bookSession.totalPages}
                    value={pageJumpInput}
                    onChange={(e) => setPageJumpInput(e.target.value)}
                    disabled={isAnalyzing}
                    className="w-11 h-7 px-1 text-center bg-transparent mono-data text-xs font-bold focus-visible:outline-[var(--accent)]"
                  />
                  <span className="text-[var(--ink-secondary)] pr-0.5">
                    /{bookSession.totalPages}
                  </span>
                </label>
                <button
                  type="button"
                  disabled={bookSession.currentPage >= bookSession.totalPages || isAnalyzing}
                  onClick={() =>
                    void loadBookPage(
                      bookSession.sessionId,
                      bookSession.filename,
                      bookSession.totalPages,
                      bookSession.currentPage + 1
                    )
                  }
                  aria-label={lang === "hi" ? "अगला पृष्ठ" : "Next book page"}
                  title={lang === "hi" ? "अगला पृष्ठ (9)" : "Next page (9)"}
                  className="h-8 w-8 inline-flex items-center justify-center hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
                {isPrefetchingPage && (
                  <span
                    className="px-1.5 border-l border-[var(--border-muted)] mono-data text-xs text-[var(--ink-secondary)] hidden xl:inline"
                    title={
                      lang === "hi"
                        ? "अगला पृष्ठ पहले से तैयार किया जा रहा है"
                        : "Preparing next page in the background"
                    }
                  >
                    {lang === "hi" ? "अगला…" : "+1…"}
                  </span>
                )}
              </form>
            )}

            {/* Multi-page selector when doc has > 1 page */}
            {!bookSession && doc.pages.length > 1 && (
              <div className="inline-flex items-center gap-1">
                {doc.pages.map((p, i) => (
                  <button
                    key={p.page_number}
                    type="button"
                    aria-current={i === pageIdx ? "page" : undefined}
                    aria-label={lang === "hi" ? `P${p.page_number} — पृष्ठ ${p.page_number}` : `P${p.page_number} — Page ${p.page_number}`}
                    onClick={() => {
                      stopPlayback(true);
                      setPageIdx(i);
                      const nextBlks = p.blocks.filter((b) => !isDecorativeBlock(b));
                      setActiveBlockId(nextBlks[0]?.block_id ?? null);
                      setInspectedBlockId(pickDefaultInspected(nextBlks));
                    }}
                    className={`h-8 px-2 mono-data text-xs font-bold border-[1.5px] ${
                      i === pageIdx
                        ? "bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)]"
                        : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    P{p.page_number}
                  </button>
                ))}
              </div>
            )}

            {/* Quick Figure / Table / Equation Jumps (hidden while analyzing incoming document) */}
            {!isAnalyzing && inspectableBlocks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="hidden sm:inline mono-data text-xs text-[var(--ink-secondary)] pl-1">
                  <Layers className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
                  {lang === "hi" ? "आरेख:" : "Jump:"}
                </span>
                {inspectableBlocks.map((item) => {
                  const selected = inspectedBlock?.block_id === item.block_id;
                  const label = chipLabelMap.get(item.block_id) ?? getShortChipLabel(item, lang);
                  return (
                    <button
                      key={item.block_id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setActiveBlockId(item.block_id);
                        handleInspectBlock(item, true);
                      }}
                      className={`h-8 px-2 mono-data text-xs font-bold border transition-colors ${
                        selected
                          ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]"
                          : "bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-muted)] hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {currentPage && doc && (
            <span className="mono-data text-xs font-bold px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] whitespace-nowrap shrink-0">
              {lang === "hi"
                ? `पृष्ठ ${currentPage.page_number} / ${doc.page_count}`
                : `Page ${currentPage.page_number} of ${doc.page_count}`}
            </span>
          )}
        </div>
      </nav>

      {/* Error Alert Banner (clamped height with scroll) */}
      {errorMessage && (
        <div
          role="alert"
          className="max-w-[1600px] w-full mx-auto px-3 sm:px-5 pt-2 shrink-0"
        >
          <div className="border-2 border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] px-4 py-2.5 flex flex-wrap items-start justify-between gap-3 max-h-[120px] overflow-y-auto">
            <div className="flex items-start gap-2 text-sm min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {failedPageRequest && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void loadBookPage(
                        failedPageRequest.sessionId,
                        failedPageRequest.filename,
                        failedPageRequest.totalPages,
                        failedPageRequest.targetPage
                      )
                    }
                    className="h-8 px-2.5 border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
                    aria-keyshortcuts="r"
                  >
                    {lang === "hi"
                      ? `पृष्ठ ${failedPageRequest.targetPage} पुनः प्रयास`
                      : `Retry Page ${failedPageRequest.targetPage}`}
                  </button>
                  {failedPageRequest.targetPage > 1 &&
                    bookSession?.currentPage !== failedPageRequest.targetPage - 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          void loadBookPage(
                            failedPageRequest.sessionId,
                            failedPageRequest.filename,
                            failedPageRequest.totalPages,
                            failedPageRequest.targetPage - 1
                          )
                        }
                        aria-keyshortcuts="p"
                        className="h-8 px-2.5 border border-[var(--danger-border)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)]"
                      >
                        {lang === "hi" ? "पिछला पृष्ठ" : "Prev Page"}
                      </button>
                    )}
                </>
              )}
              <button
                type="button"
                aria-keyshortcuts="Escape"
                onClick={() => {
                  setErrorMessage(null);
                  setFailedPageRequest(null);
                }}
                aria-label={lang === "hi" ? "त्रुटि संदेश हटाएँ" : "Dismiss error"}
                className="w-8 h-8 inline-flex items-center justify-center border border-[var(--danger-border)] shrink-0 hover:opacity-80"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <main
        id="reader-main"
        aria-label={lang === "hi" ? "पाठ्यपुस्तक रीडर कार्यक्षेत्र" : "Textbook reader workspace"}
        tabIndex={-1}
        className="flex-1 lg:min-h-0 w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-3 lg:py-4 lg:overflow-hidden"
      >
        {isAnalyzing ? (
          <AnalysisProgressCard
            docTitle={pendingDocTitle}
            lang={lang}
            progressState={analysisProgress}
            onCancel={() => {
              pageLoadSeqRef.current += 1;
              if (pageLoadAbortRef.current) {
                pageLoadAbortRef.current.abort();
                pageLoadAbortRef.current = null;
              }
              setPendingDocTitle(null);
              setAnalysisProgress(null);
              setIsAnalyzing(false);
              if (bookSession) {
                setPageJumpInput(String(bookSession.currentPage));
                setStatusMessage(
                  lang === "hi"
                    ? `पृष्ठ लोड रद्द किया गया। पृष्ठ ${bookSession.currentPage} दिखाया जा रहा है।`
                    : `Cancelled page load. Showing page ${bookSession.currentPage}.`
                );
              } else {
                setStatusMessage(
                  lang === "hi"
                    ? "अपलोड रद्द किया गया।"
                    : "Cancelled upload."
                );
              }
            }}
          />
        ) : (
          <div
            className={`grid gap-4 lg:gap-5 lg:h-full lg:min-h-0 ${
              visionSettings.singleColumn
                ? "grid-cols-1 max-w-[54ch] mx-auto w-full"
                : "grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)]"
            }`}
          >
            {/* Left / Primary: Flowing Textbook Page OR Original Scan */}
            <div
              className={`lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1 ${
                magnifierOpen && visionSettings.lensStyle === "glass" && !askOpen && !quizOpen
                  ? "pt-12 pb-44"
                  : ""
              }`}
            >
              <TextbookPageView
                doc={doc}
                page={currentPage}
                viewMode={viewMode}
                lang={lang}
                narrationMode={narrationMode}
                tutorNotes={tutorNotes}
                isPreparingTutorPage={isPreparingTutorPage}
                activeBlockId={activeBlockId}
                activeWordIndex={activeTourBlockId ? -1 : activeWordIndex}
                activeSentenceIndex={activeTourBlockId ? -1 : activeSentenceIndex}
                inspectedBlockId={inspectedBlock?.block_id ?? null}
                isPlaying={isPlaying}
                screenReaderMode={visionSettings.screenReaderMode}
                studyLang={studyLang}
                onSpeakText={speakAnnouncement}
                onSelectBlock={handleSelectBlockFromPage}
                onInspectBlock={handleInspectBlock}
                onOpenMathBraille={(blk) => {
                  setInspectedBlockId(blk.block_id);
                  captureFocus();
                  setParityTab("math");
                  setParityOpen(true);
                }}
                externalMathEquationId={externalMathSync.equationId}
                externalMathNodePath={externalMathSync.nodePath}
                externalMathSyncTick={externalMathSync.tick}
                onMathTreeStateChange={(equationId, nodePath) => {
                  setMathTreeState((prev) =>
                    prev.equationId === equationId && prev.nodePath === nodePath
                      ? prev
                      : { equationId, nodePath }
                  );
                }}
                isTeacherHosting={classroom.role === "teacher" && Boolean(classroom.roomCode)}
                activeSectionBlockId={classroom.activeBlockId}
                isStudentFollowing={classroom.role === "student" && classroom.studentFollowing}
                onTeachBlock={(blockId, title, figureId) => {
                  setActiveBlockId(blockId);
                  if (figureId) {
                    setInspectedBlockId(figureId);
                  }
                  publishCurrentPageToRoom();
                  classroom.broadcastActiveSection(blockId, title, figureId);
                }}
              />
            </div>

            {/* Right: Continuous Guided Tour Card */}
            <div
              className={`lg:h-full lg:min-h-0 ${
                visionSettings.singleColumn && !activeTourBlockId ? "hidden" : ""
              }`}
            >
              <DiagramInspectorPanel
                block={inspectedBlock}
                inspectableBlocks={inspectableBlocks}
                lang={lang}
                screenReaderMode={visionSettings.screenReaderMode}
                onSpeakText={speakAnnouncement}
                tourSteps={getTourStepsForBlock(
                  inspectedBlock,
                  inspectedBlock ? tutorNotes[inspectedBlock.block_id] : undefined,
                  lang
                )}
                activeTourStepIndex={
                  inspectedBlock && activeTourBlockId === inspectedBlock.block_id
                    ? activeTourStepIndex
                    : -1
                }
                isTourActive={
                  Boolean(inspectedBlock) &&
                  activeTourBlockId === inspectedBlock?.block_id &&
                  activeTourStepIndex >= 0
                }
                tourComplete={
                  Boolean(inspectedBlock) && tourCompleteBlockId === inspectedBlock?.block_id
                }
                pausedAtDiagram={pausedAtDiagram}
                isActiveSpeechNode={isSpeakingNode && isPlaying}
                focusTrigger={inspectorFocusTrigger}
                onSelectInspectable={(blk) => handleInspectBlock(blk, false)}
                onPlayTourStep={(stepIdx, blk) => playTourStep(blk, stepIdx, false)}
                onReplayDiagramTour={(blk) => {
                  setTourCompleteBlockId(null);
                  tourCompleteBlockIdRef.current = null;
                  setActiveTourBlockId(null);
                  activeTourBlockIdRef.current = null;
                  setActiveTourStepIndex(-1);
                  activeTourStepIndexRef.current = -1;
                  playBlock(blk, 0, true);
                }}
                onPrevTourStep={handlePrevBlock}
                onRepeatTourStep={handleRepeatBlock}
                onNextTourStep={handleNextBlock}
                onSpeakRawRow={handleSpeakRawRow}
                onContinueReading={handleContinueAfterDiagram}
                onReturnToPage={() => {
                  (document.getElementById("reader-main") as HTMLElement | null)?.focus();
                }}
                onSonifyBlock={(blk) => {
                  const desc = sonifyBlock(blk, langRef.current);
                  setStatusMessage(desc);
                  void speakAnnouncement(desc);
                }}
                sonifyTrigger={sonifyTrigger}
                onOpenTactileSvg={(blk) => {
                  setInspectedBlockId(blk.block_id);
                  captureFocus();
                  setParityTab("tactile");
                  setParityOpen(true);
                }}
                onOpenMathBraille={(blk) => {
                  setInspectedBlockId(blk.block_id);
                  captureFocus();
                  setParityTab("math");
                  setParityOpen(true);
                }}
              />
            </div>
          </div>
        )}
      </main>

      {/* Screen Masking / Reading Ruler (R) */}
      <ScreenMaskRuler
        enabled={readingRuler && !askOpen && !quizOpen && !studyToolsOpen}
        activeBlockId={activeBlockId}
        activeWordIndex={activeTourBlockId ? -1 : activeWordIndex}
      />

      {/* HD Reading Magnifier Lens (Floating Glass OR Stationary Reading Band) */}
      <ReadingMagnifier
        open={magnifierOpen && !visionSettings.screenReaderMode && !askOpen && !quizOpen}
        lang={lang}
        headline={magnifierData.headline}
        text={magnifierData.text}
        activeWordIndex={magnifierData.activeWordIndex}
        activeSentenceIndex={magnifierData.activeSentenceIndex}
        equationLatex={magnifierData.equationLatex}
        lensStyle={visionSettings.lensStyle}
        onChangeLensStyle={(nextStyle) => {
          updateVisionSetting({ lensStyle: nextStyle });
          if (nextStyle === "off") {
            setMagnifierOpen(false);
            magnifierOpenRef.current = false;
          }
        }}
        onClose={() => {
          setMagnifierOpen(false);
          magnifierOpenRef.current = false;
          setStatusMessage(
            langRef.current === "hi"
              ? "HD मैग्निफायर बंद किया गया।"
              : "HD Reading Magnifier closed."
          );
          restoreFocus(lensBtnRef.current);
        }}
      />

      {/* Slim single-row End-of-page voice choice strip (live region owned by SrAnnouncer) */}
      {pageComplete && (
        <div
          aria-live="off"
          className="shrink-0 w-full border-t-2 border-[var(--accent)] bg-[var(--accent-soft)] px-3 sm:px-5 py-1.5"
        >
          <div className="max-w-[1600px] mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[var(--ink-primary)] truncate">
              {lang === "hi" ? "पृष्ठ पूरा हुआ:" : "Page finished:"}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {hasNextPage && (
                <button
                  type="button"
                  onClick={handleNextBlock}
                  className="h-7 px-2.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)] mono-data text-xs font-bold hover:opacity-90 whitespace-nowrap"
                >
                  {lang === "hi" ? "अगला (3/9)" : "Next Page (3/9)"}
                </button>
              )}
              <button
                type="button"
                onClick={handleRepeatBlock}
                className="h-7 px-2.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap"
              >
                {lang === "hi" ? "दोहराएँ (2)" : "Re-explain (2)"}
              </button>
              {!isTeacherEdition && (
              <button
                type="button"
                onClick={openAskDialog}
                className="h-7 px-2.5 border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] mono-data text-xs font-bold hover:bg-[var(--bg-subtle)] whitespace-nowrap"
              >
                {lang === "hi" ? "पूछें (4)" : "Ask (4)"}
              </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Auto-hidden Live Speech Caption Bar (shown only while speaking/buffering/paused; Voice (V) lives in header) */}
      {!isTeacherEdition && (isPlaying || isSynthesizing || isGeneratingTutor || pausedAtDiagram) && (
      <div
        aria-live="off"
        data-caption-bar="true"
        className="shrink-0 border-t border-[var(--border-muted)] bg-[var(--bg-chrome)] px-3 sm:px-5 py-1.5 flex items-center justify-between gap-2 text-xs"
      >
        <div className="min-w-0 flex-1 flex items-center gap-2 truncate">
          <span className="mono-data font-bold uppercase px-1.5 py-0.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shrink-0">
            {lang === "hi" ? "कैप्शन" : "Caption"}
          </span>
          <span className="truncate text-[var(--ink-primary)]">
            {statusMessage || (lang === "hi" ? "वाचन जारी…" : "Reading…")}
          </span>
        </div>
      </div>
      )}

      {/* Teacher Bottom Classroom Dock (replaces AI reader controls on Teacher Edition) */}
      {isTeacherEdition && classroomMeetBarBottomEl}

      {/* Bottom Sticky Synchronized Playback Dock */}
      {!isTeacherEdition && (
      <ReaderDock
        lang={lang}
        studyLang={studyLang}
        onStudyLangChange={(next) => {
          stopPlayback(true);
          studyLangRef.current = next;
          setStudyLang(next);
          try {
            window.localStorage.setItem("stemsense.study_lang.v1", next);
          } catch {
            // ignore
          }
          const nextVoice = getDefaultVoice(next, voicesRef.current);
          voiceRef.current = nextVoice;
          setSelectedVoice(nextVoice);
        }}
        isPlaying={isPlaying}
        isPaused={isPaused}
        isSynthesizing={isSynthesizing}
        isGeneratingTutor={isGeneratingTutor}
        audioMode={audioMode}
        narrationMode={narrationMode}
        statusMessage={errorMessage && statusMessage === errorMessage ? "" : statusMessage}
        currentBlockIndex={isAnalyzing ? 0 : activeBlockIndex}
        totalBlocks={isAnalyzing ? 0 : blocks.length}
        canPrev={canPrevDock}
        canNext={canNextDock}
        voices={voices}
        selectedVoice={selectedVoice}
        rate={rate}
        autoPauseDiagrams={autoPauseDiagrams}
        pausedAtDiagram={pausedAtDiagram}
        onTogglePlay={handleTogglePlay}
        onStop={() => stopPlayback(false)}
        onPrevBlock={handlePrevBlock}
        onNextBlock={handleNextBlock}
        onRepeatBlock={handleRepeatBlock}
        onSeekBlock={handleSeekBlock}
        onVoiceChange={(voiceId) => {
          voiceRef.current = voiceId;
          setSelectedVoice(voiceId);
          const tourBid = activeTourBlockIdRef.current;
          const tourIdx = activeTourStepIndexRef.current;
          if (tourBid && tourIdx >= 0) {
            const tourBlk = blocksRef.current.find((b) => b.block_id === tourBid);
            if (tourBlk) {
              playTourStep(tourBlk, tourIdx, continuousRef.current);
              return;
            }
          }
          const current = blocksRef.current[activeBlockIndexRef.current] ?? blocksRef.current[0];
          if ((isPlayingRef.current || isPausedRef.current || isSynthesizingRef.current) && current) {
            playBlock(current, 0, continuousRef.current);
            return;
          }
          const matched = voicesRef.current.find((v) => v.id === voiceId);
          const shortName = matched ? matched.label.split("(")[0].trim() : voiceId;
          speakAnnouncement(
            langRef.current === "hi"
              ? `आवाज़ बदली गई: ${shortName}।`
              : `Voice set to ${shortName}.`
          );
        }}
        onRateChange={(nextRate) => {
          rateRef.current = nextRate;
          setRate(nextRate);
          controllerRef.current?.setPlaybackRate(nextRate);
          playEarcon("tick");
        }}
        onToggleNarrationMode={handleToggleNarrationMode}
        onToggleAutoPause={() => setAutoPauseDiagrams((v) => !v)}
        onContinueAfterDiagram={handleContinueAfterDiagram}
      />
      )}

      {/* Menu & Number-Key Guide (0) */}
      {commandPaletteEl}

      {/* Ask This Page (4) — Voice or Text */}
      <AskPageDialog
        open={askOpen}
        lang={lang}
        studyLang={studyLang}
        screenReaderMode={visionSettings.screenReaderMode}
        pageKey={`${doc.session_id}:${currentPage?.page_number ?? 0}`}
        pageContext={pageContext}
        activeBlockText={
          [
            blocks[activeBlockIndex]
              ? tutorNotes[blocks[activeBlockIndex].block_id]?.narration ||
                getDisplayText(blocks[activeBlockIndex], lang)
              : "",
            buildDiagramGraphFacts(
              inspectedBlock?.block_type === "diagram"
                ? inspectedBlock
                : blocks[activeBlockIndex]?.block_type === "diagram"
                  ? blocks[activeBlockIndex]
                  : null
            ),
          ]
            .filter(Boolean)
            .join("\n\n")
        }
        onClose={() => {
          const wasPageComplete = pageCompleteRef.current;
          const wasTourCompleteBid = tourCompleteBlockIdRef.current;
          stopPlayback(true, wasPageComplete || Boolean(wasTourCompleteBid));
          setAskOpen(false);
          restoreFocus();
          reannouncePostDialogState(wasPageComplete, wasTourCompleteBid);
        }}
        onSpeakText={speakAnnouncement}
        canEscalateToTeacher={classroom.role !== "teacher"}
        escalateLabel={
          classroom.role === "student" && classroom.roomCode
            ? lang === "hi"
              ? "अस्पष्ट है? शिक्षक से पूछें"
              : "Still unclear? Raise Doubt to Teacher"
            : lang === "hi"
              ? "अस्पष्ट है? शिक्षक को भेजें"
              : "Still unclear? Send Doubt to Teacher"
        }
        onEscalateDoubt={({ question: q, aiAnswer }) => {
          if (classroom.role === "student" && classroom.roomCode) {
            classroom.raiseLiveDoubt({
              question_text: q,
              ai_attempt: aiAnswer,
              doc_id: syncDocKey || doc.filename || null,
              page_number: currentPage?.page_number ?? null,
              block_id: activeBlockId,
            });
          } else {
            setSelfStudyDoubt({ open: true, question: q, aiAnswer });
          }
        }}
        onAnswerReceived={(q, ans) => {
          // Match Q&A back to the closest diagram/equation Guided Tour step so the UI highlights it live
          const words = `${q} ${ans}`
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter((w) => w.length >= 4);
          if (words.length === 0) return;
          const wordSet = new Set(words);
          let bestBlock: PageBlock | null = null;
          let bestStepIdx = -1;
          let bestScore = 0;

          for (const blk of inspectableBlocks) {
            const steps = getTourStepsForBlock(blk, tutorNotesRef.current[blk.block_id], langRef.current);
            for (let i = 0; i < steps.length; i += 1) {
              const tokens = `${steps[i].title} ${steps[i].narration}`
                .toLowerCase()
                .split(/[^\p{L}\p{N}]+/u)
                .filter((w) => w.length >= 4);
              let score = 0;
              for (const tok of tokens) {
                if (wordSet.has(tok)) score += 1;
              }
              if (score > bestScore) {
                bestScore = score;
                bestBlock = blk;
                bestStepIdx = i;
              }
            }
          }
          if (bestBlock && bestStepIdx >= 0 && bestScore >= 2) {
            setInspectedBlockId(bestBlock.block_id);
            setActiveTourBlockId(bestBlock.block_id);
            activeTourBlockIdRef.current = bestBlock.block_id;
            setActiveTourStepIndex(bestStepIdx);
            activeTourStepIndexRef.current = bestStepIdx;
          }
        }}
      />

      {/* Quick Check Quiz (6) — 2 Grounded Spoken MCQs */}
      <QuizDialog
        open={quizOpen}
        lang={lang}
        studyLang={studyLang}
        screenReaderMode={visionSettings.screenReaderMode}
        pageContext={pageContext}
        pushedQuestions={pushedQuizItems}
        pushedQuizId={pushedQuizForDialog?.id ?? null}
        isTeacherPushed={Boolean(pushedQuizForDialog)}
        quizTitle={pushedQuizForDialog?.title}
        timeLimitSec={pushedQuizForDialog?.time_limit_sec ?? null}
        onComplete={(result) => {
          if (!pushedQuizForDialog) return;
          const studentId = getOrCreateClientUuid();
          const studentName = studentDisplayNameRef.current || "Student";
          const serverBase = activeTeacherServerUrlRef.current;
          if (pushedQuizForDialog.custom_quiz_id) {
            void submitQuizAnswers(
              pushedQuizForDialog.custom_quiz_id,
              {
                student_id: studentId,
                student_name: studentName,
                answers: result.answers,
              },
              serverBase
            ).catch((err) => {
              console.warn("submitQuizAnswers failed:", err);
              playAlertClip("quiz_save_failed", langRef.current, {
                earcon: "error",
                screenReaderMode: screenReaderModeRef.current,
              });
            });
          } else if (pushedQuizForDialog.class_id) {
            void submitClassWork(
              pushedQuizForDialog.class_id,
              {
                student_id: studentId,
                student_name: studentName,
                answers: result.answers,
              },
              serverBase
            ).catch((err) => {
              console.warn("submitClassWork failed:", err);
              playAlertClip("quiz_save_failed", langRef.current, {
                earcon: "error",
                screenReaderMode: screenReaderModeRef.current,
              });
            });
          }
        }}
        onAnswerSubmitted={(_idx, correct) => {
          if (pushedQuizForDialog) {
            classroom.submitQuizAnswer(correct, pushedQuizForDialog.id);
          }
        }}
        onClose={() => {
          const wasPageComplete = pageCompleteRef.current;
          const wasTourCompleteBid = tourCompleteBlockIdRef.current;
          stopPlayback(true, wasPageComplete || Boolean(wasTourCompleteBid));
          setQuizOpen(false);
          setPushedQuizForDialog(null);
          restoreFocus();
          reannouncePostDialogState(wasPageComplete, wasTourCompleteBid);
        }}
        onSpeakText={speakAnnouncement}
        onPrefetchSpeech={prefetchAnnouncement}
      />

      {/* Jump to Page (Menu) */}
      {((bookSession && bookSession.totalPages > 1) || doc.pages.length > 1) && (
        <JumpPageDialog
          open={jumpPageOpen}
          totalPages={bookSession ? bookSession.totalPages : doc.pages.length}
          currentPage={bookSession ? bookSession.currentPage : pageIdx + 1}
          lang={lang}
          screenReaderMode={visionSettings.screenReaderMode}
          onSpeakText={speakAnnouncement}
          onJump={(pg) => {
            if (bookSession) {
              void loadBookPage(
                bookSession.sessionId,
                bookSession.filename,
                bookSession.totalPages,
                pg
              );
            } else {
              const target = Math.max(0, Math.min(doc.pages.length - 1, pg - 1));
              setPageIdx(target);
              setActiveBlockId(doc.pages[target]?.blocks[0]?.block_id ?? null);
            }
          }}
          onClose={() => {
            setJumpPageOpen(false);
            restoreFocus();
          }}
        />
      )}

      <ParitySuiteModal
        open={parityOpen}
        initialTab={parityTab}
        screenReaderMode={visionSettings.screenReaderMode}
        docId={doc.filename || bookSession?.filename || "document"}
        docTitle={doc.filename || bookSession?.filename || "STEMSense Document"}
        pageNumber={bookSession?.currentPage || currentPage?.page_number || pageIdx + 1}
        activeBlockId={activeBlockId || ""}
        activeText={
          (lang === "hi"
            ? blocks[activeBlockIndex]?.text_hi || blocks[activeBlockIndex]?.text_en
            : blocks[activeBlockIndex]?.text_en || blocks[activeBlockIndex]?.text_hi) ||
          blocks[activeBlockIndex]?.diagram?.summary_en ||
          ""
        }
        activeLatex={
          (inspectedBlock?.block_type === "equation"
            ? inspectedBlock.equation?.latex
            : blocks.find((b) => b.block_type === "equation")?.equation?.latex) || ""
        }
        activeDiagramTitle={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock.diagram?.title
            : blocks.find((b) => b.block_type === "diagram")?.diagram?.title) || undefined
        }
        activeDiagramLabels={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock
            : blocks.find((b) => b.block_type === "diagram")
          )?.diagram?.nodes
            ?.map((n) => n.label)
            .filter((x): x is string => Boolean(x)) || []
        }
        activeDiagramCropUrl={
          (inspectedBlock?.block_type === "diagram"
            ? inspectedBlock.source_crop?.crop_url
            : blocks.find((b) => b.block_type === "diagram")?.source_crop?.crop_url) || undefined
        }
        onLoadImportedDoc={(rawDoc) => {
          const cast = rawDoc as unknown as DocumentAnalysisResponse;
          if (cast?.pages?.length) {
            setBookSession(null);
            setDoc(cast);
            setPageIdx(0);
            setActiveBlockId(cast.pages[0]?.blocks?.[0]?.block_id ?? null);
            setStatusMessage(`Opened imported document: ${cast.filename}`);
          }
        }}
        pageParagraphs={blocks
          .map((b) => (lang === "hi" ? b.text_hi || b.text_en : b.text_en || b.text_hi) || "")
          .filter(Boolean)}
        currentPreferences={{ fontId, lang, rate, readingRuler }}
        onPreferencesPulled={handlePreferencesPulled}
        onOpenLibraryPdf={(docId, pgNum) => {
          setParityOpen(false);
          setSyncDocKey(`library:${docId}`);
          setStatusMessage(`Opening ${docId}, page ${pgNum}...`);
          void openLibraryPdfSession(docId, pgNum)
            .then((info) => loadBookPage(info.session_id, info.filename, info.page_count, info.requested_page))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : `Could not open ${docId}.`;
              setStatusMessage(msg);
              void speakAnnouncement(msg, true);
            });
        }}
        onClose={() => {
          setParityOpen(false);
          restoreFocus();
        }}
        onSpeakText={(txt) => {
          void speakAnnouncement(txt, false, true);
        }}
        onJumpToPage={(pgNum) => {
          if (bookSession) {
            void loadBookPage(bookSession.sessionId, bookSession.filename, bookSession.totalPages, pgNum);
          } else {
            const idx = doc.pages.findIndex((p) => p.page_number === pgNum);
            if (idx >= 0) setPageIdx(idx);
          }
        }}
      />

      {/* Study Tools Modal (Bookmarks, Pronunciation, Book Shelf, Dictate Math, Export & Font) */}
      <StudyToolsModal
        open={studyToolsOpen}
        initialTab={studyToolsTab}
        lang={lang}
        screenReaderMode={visionSettings.screenReaderMode}
        fontId={fontId}
        readingRuler={readingRuler}
        bookmarks={bookmarks}
        pronunciationMap={pronunciationMap}
        bookShelf={bookShelf}
        canExportDiagram={blocks.some((b) => b.block_type === "diagram")}
        isExportingAudio={isExportingAudio}
        onClose={() => {
          setStudyToolsOpen(false);
          restoreFocus();
        }}
        onChangeFont={(nextFont) => {
          setFontId(nextFont);
          applyAccessibleFont(nextFont);
        }}
        onToggleRuler={() => setReadingRuler((v) => !v)}
        onAddBookmark={handleQuickBookmark}
        onDeleteBookmark={(id) => {
          setBookmarks((prev) => {
            const next = prev.filter((x) => x.id !== id);
            saveBookmarks(next);
            return next;
          });
          playEarcon("success");
        }}
        onJumpBookmark={(bm) => {
          if (bookSession && bm.pageNumber !== bookSession.currentPage) {
            void loadBookPage(
              bookSession.sessionId,
              bookSession.filename,
              bookSession.totalPages,
              bm.pageNumber
            );
          } else {
            const idx = doc.pages.findIndex((p) => p.page_number === bm.pageNumber);
            if (idx >= 0) setPageIdx(idx);
          }
          if (bm.blockId) setActiveBlockId(bm.blockId);
        }}
        onSavePronunciationMap={(next) => {
          setPronunciationMap(next);
          savePronunciationMap(next);
          setStatusMessage(
            langRef.current === "hi"
              ? "उच्चारण शब्दकोश सहेजा गया।"
              : "Pronunciation dictionary updated."
          );
        }}
        onOpenShelfEntry={(entry) => {
          if (entry.sessionId && entry.totalPages > 1) {
            void loadBookPage(entry.sessionId, entry.filename, entry.totalPages, entry.lastPage);
          }
        }}
        onSpeakText={speakAnnouncement}
        onExportMp3={() => void handleExportPageMp3()}
        onExportBrf={() => {
          if (!currentPage) {
            playEarcon("error");
            return;
          }
          downloadBrailleBrf(doc, currentPage, langRef.current, tutorNotesRef.current);
          playEarcon("success");
        }}
        onExportHtmlPack={() => {
          if (!currentPage) {
            playEarcon("error");
            return;
          }
          downloadOfflineStudyPackHtml(doc, currentPage, langRef.current, tutorNotesRef.current);
          playEarcon("success");
        }}
        onExportTactileSvg={() => {
          const target =
            inspectedBlock && inspectedBlock.block_type === "diagram"
              ? inspectedBlock
              : blocks.find((b) => b.block_type === "diagram") ?? null;
          if (target) {
            downloadTactileDiagramSvg(target, langRef.current);
            playEarcon("success");
          } else {
            playEarcon("error");
          }
        }}
        onFlagTeacherReview={() => {
          const blk = blocks[activeBlockIndex] ?? blocks[0] ?? null;
          if (currentPage && blk) {
            downloadTeacherReviewTicket(doc, currentPage, blk, langRef.current);
            playEarcon("success");
          } else {
            playEarcon("error");
          }
        }}
      />
      {classroomModalEl}
      {classEndingModalEl}
      <AsyncDoubtDialog
        open={selfStudyDoubt.open}
        lang={lang}
        serverBaseUrl={activeTeacherServerUrl}
        docId={syncDocKey || doc.filename || null}
        pageNumber={currentPage?.page_number ?? null}
        blockId={activeBlockId}
        initialQuestion={selfStudyDoubt.question}
        aiAttempt={selfStudyDoubt.aiAnswer}
        screenReaderMode={visionSettings.screenReaderMode}
        onSpeakText={speakAnnouncement}
        onClose={() => setSelfStudyDoubt({ open: false, question: "", aiAnswer: "" })}
      />
    </div>
    </>
  );
}
