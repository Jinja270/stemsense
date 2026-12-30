"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import type { ClassroomConnectionStatus } from "@/components/ClassroomModal";
import type { QuizQuestionItem } from "@/components/StudyDialogs";
import {
  type ClassroomSocketHandle,
  type ClientWsMessage,
  type CreateRoomResponse,
  type ParticipantInfo,
  type PushedQuiz,
  type RoomRole,
  type RoomState,
  type RoomTally,
  type ServerWsMessage,
  type SyncStatePayload,
  RoomApiError,
  buildLocalJoinUrl,
  connectClassroomSocket,
  createRoom,
  describeRoomStateChange,
  getRoomStatus,
  isValidRoomCode,
  normalizeServerBaseUrl,
  sanitizeRoomCode,
  statesEqual,
} from "@/lib/classroomSync";
import { enqueueCloudSync, publishClassLiveState } from "@/lib/cloudSync";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabaseClient";
import {
  type SupabaseRoomTransportHandle,
  connectSupabaseRoomTransport,
} from "@/lib/supabaseRoomTransport";
import type { CustomQuizRecord, LiveDoubtItem } from "@/lib/lmsClient";
import type { LanguageCode, StudyLanguageCode } from "@/types/stemsense";

const EMPTY_TALLY: RoomTally = {
  student_count: 0,
  repeat_requests: 0,
  quiz_answered_count: 0,
  quiz_correct_count: 0,
};

const MAX_SYNCED_PAGES_CACHE = 20;

export interface SyncedBlockNarration {
  narration: string;
  key_concept?: string;
  glossary?: Array<{ term: string; simple_meaning: string }>;
  tour_steps?: Array<{ title: string; narration: string; focus_label?: string | null }>;
  lang?: string;
  style?: string;
  model?: string;
  fallback?: boolean;
  skipped?: boolean;
}

export interface SyncedPageBlock {
  block_id: string;
  page_number?: number;
  order_index?: number;
  block_type?: string;
  text_en?: string | null;
  text_hi?: string | null;
  explanation?: string | null;
  diagram_summary?: string | null;
  diagram?: Record<string, unknown> | null;
  equation?: Record<string, unknown> | null;
  table?: Record<string, unknown> | null;
  verification?: Record<string, unknown> | null;
  source_crop?: Record<string, unknown> | null;
}

export interface SyncedPageContent {
  doc_id: string;
  page_number: number;
  title?: string | null;
  blocks: SyncedPageBlock[];
  narrations?: Record<string, SyncedBlockNarration>;
  updated_at?: string;
}

function makePageContentKey(docId: string, pageNumber: number): string {
  return `${docId}::${pageNumber}`;
}

function stripBase64Deep(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.trimStart().toLowerCase().startsWith("data:image/") ? "" : value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripBase64Deep(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const kl = k.toLowerCase();
    if (kl === "image_base64" || kl === "base64" || kl === "png_base64" || kl.endsWith("_base64")) {
      continue;
    }
    out[k] = stripBase64Deep(v, depth + 1);
  }
  return out;
}

const DIRECT_JOIN_TIMEOUT_MS = 2500;
const CLOUD_VERIFY_TIMEOUT_MS = 3500;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

async function findActiveCloudClassByRoomCode(
  code: string
): Promise<{ id: string; code: string; name: string } | null> {
  if (!isSupabaseConfigured()) return null;
  const client = getSupabaseClient();
  if (!client) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queryPromise = (async () => {
      const { data, error } = await client
        .from("classes")
        .select("id, code, name")
        .eq("active_room_code", code)
        .limit(1)
        .maybeSingle();
      if (error || !data) return null;
      return {
        id: String(data.id),
        code: String(data.code || ""),
        name: String(data.name || ""),
      };
    })();
    return await Promise.race([
      queryPromise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), DIRECT_JOIN_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function isSupabaseSignedIn(): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { data } = await client.auth.getSession();
    return Boolean(data.session?.user?.id);
  } catch {
    return false;
  }
}

function resolveLiveServerUrl(
  created: CreateRoomResponse,
  serverBaseUrl?: string | null
): string | null {
  const override = normalizeServerBaseUrl(serverBaseUrl);
  if (override) return override;
  if (created.lan_enabled && created.lan_ip) {
    return `http://${created.lan_ip}:8000`;
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host && host !== "localhost" && host !== "127.0.0.1") {
      return `${window.location.protocol}//${host}:8000`;
    }
  }
  return null;
}

function getRoomStatusWithTimeout(
  code: string,
  serverBaseUrl?: string | null,
  timeoutMs = DIRECT_JOIN_TIMEOUT_MS
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    getRoomStatus(code, serverBaseUrl),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Direct server connection timed out")), timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function mergeParticipantsById(
  wsList: ParticipantInfo[],
  sbList: ParticipantInfo[]
): ParticipantInfo[] {
  const map = new Map<string, ParticipantInfo>();
  for (const p of wsList) map.set(p.peer_id, p);
  for (const p of sbList) {
    // Avoid showing duplicate teacher entries when teacher runs dual bridge
    if (p.role === "teacher" && wsList.some((w) => w.role === "teacher")) continue;
    map.set(p.peer_id, p);
  }
  return Array.from(map.values());
}

interface UseClassroomSyncOptions {
  lang: LanguageCode;
  studyLang: StudyLanguageCode;
  screenReaderMode?: boolean;
  pageContext: string;
  hasReadablePage: boolean;
  teacherSnapshot: SyncStatePayload;
  onApplyTeacherState: (state: RoomState) => void;
  onOpenPushedQuiz: (quiz: PushedQuiz) => void;
  onPageContentSynced?: (snapshot: SyncedPageContent) => void;
  onNotice?: (message: string) => void;
  onRoomEnded?: (endedRole: RoomRole | null) => void;
}

export function useClassroomSync({
  lang,
  studyLang,
  screenReaderMode = false,
  pageContext,
  hasReadablePage,
  teacherSnapshot,
  onApplyTeacherState,
  onOpenPushedQuiz,
  onPageContentSynced,
  onNotice,
  onRoomEnded,
}: UseClassroomSyncOptions) {
  const [modalOpen, setModalOpen] = useState(false);
  const [role, setRole] = useState<RoomRole | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [joinUrl, setJoinUrl] = useState<string | null>(null);
  const [lanEnabled, setLanEnabled] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<ClassroomConnectionStatus>("idle");
  const [tally, setTally] = useState<RoomTally>(EMPTY_TALLY);
  const [activePushedQuiz, setActivePushedQuiz] = useState<PushedQuiz | null>(null);
  const [studentFollowing, setStudentFollowing] = useState(true);
  const [studentHasBufferedUpdate, setStudentHasBufferedUpdate] = useState(false);
  const [studentLiveAnnouncement, setStudentLiveAnnouncement] = useState("");
  const [initialJoinCode, setInitialJoinCode] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [isPushingQuiz, setIsPushingQuiz] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [queuedQuizCount, setQueuedQuizCount] = useState(0);
  const [queuedQuizIndex, setQueuedQuizIndex] = useState(0);
  const [participants, setParticipants] = useState<ParticipantInfo[]>([]);
  const [liveDoubts, setLiveDoubts] = useState<LiveDoubtItem[]>([]);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [activeSectionTitle, setActiveSectionTitle] = useState<string | null>(null);
  const [activeClassId, setActiveClassId] = useState<string | null>(null);
  const [latestSyncedPageContent, setLatestSyncedPageContent] = useState<SyncedPageContent | null>(null);
  const [syncedPagesByKey, setSyncedPagesByKey] = useState<Record<string, SyncedPageContent>>({});

  const signalListenerRef = useRef<((msg: ServerWsMessage) => void) | null>(null);

  const socketRef = useRef<ClassroomSocketHandle | null>(null);
  const supabaseBridgeRef = useRef<SupabaseRoomTransportHandle | null>(null);
  const transportModeRef = useRef<"ws" | "supabase" | null>(null);
  const wsParticipantsRef = useRef<ParticipantInfo[]>([]);
  const sbParticipantsRef = useRef<ParticipantInfo[]>([]);
  const supabasePeerIdsRef = useRef<Set<string>>(new Set());
  const roleRef = useRef<RoomRole | null>(null);
  const roomCodeRef = useRef<string | null>(null);
  const teacherTokenRef = useRef<string | null>(null);
  const activeRoomServerRef = useRef<string | null>(null);
  const activeClassIdRef = useRef<string | null>(null);
  const activePushedQuizRef = useRef<PushedQuiz | null>(null);
  const langRef = useRef<LanguageCode>(lang);
  const screenReaderModeRef = useRef<boolean>(screenReaderMode);
  const lastReconnectEarconAtRef = useRef<number>(0);
  const prevConnStatusRef = useRef<ClassroomConnectionStatus>("idle");
  const prevBufferedRef = useRef<boolean>(false);
  const prevTeacherPresentRef = useRef<boolean | null>(null);
  const prevTeacherMicOnRef = useRef<boolean | null>(null);
  const studentFollowingRef = useRef(true);
  const teacherSnapshotRef = useRef<SyncStatePayload>(teacherSnapshot);
  const lastSentStateRef = useRef<SyncStatePayload | null>(null);
  const lastPublishedPageRef = useRef<SyncedPageContent | null>(null);
  const lastPublishedPageSigRef = useRef<string | null>(null);
  const syncedPagesMapRef = useRef<Record<string, SyncedPageContent>>({});
  const lastAppliedStateRef = useRef<RoomState | null>(null);
  const bufferedStateRef = useRef<RoomState | null>(null);
  const bufferedQuizRef = useRef<PushedQuiz | null>(null);
  const broadcastTimerRef = useRef<number | null>(null);
  const autoJoinedParamRef = useRef(false);
  const quizBatchRef = useRef<{ context: string; questions: QuizQuestionItem[]; nextIdx: number }>({
    context: "",
    questions: [],
    nextIdx: 0,
  });

  const onApplyTeacherStateRef = useRef(onApplyTeacherState);
  const onOpenPushedQuizRef = useRef(onOpenPushedQuiz);
  const onPageContentSyncedRef = useRef(onPageContentSynced);
  const onNoticeRef = useRef(onNotice);
  const onRoomEndedRef = useRef(onRoomEnded);
  const roomEndedNotifiedRef = useRef(false);
  const attendanceRecordRef = useRef<{
    id: string;
    classId: string;
    sessionId: string;
    roomCode: string;
    studentId: string;
    studentName: string;
    joinedAt: string;
    joinedAtMs: number;
    finalized: boolean;
  } | null>(null);

  const finalizeStudentCloudAttendance = useCallback(() => {
    const rec = attendanceRecordRef.current;
    if (!rec || rec.finalized) return;
    rec.finalized = true;
    attendanceRecordRef.current = null;
    const leftAt = new Date().toISOString();
    const durationSec = Math.max(0, Math.round((Date.now() - rec.joinedAtMs) / 1000));
    enqueueCloudSync("upsert_attendance", {
      id: rec.id,
      class_id: rec.classId,
      session_id: rec.sessionId,
      room_code: rec.roomCode,
      student_id: rec.studentId,
      student_name: rec.studentName,
      joined_at: rec.joinedAt,
      left_at: leftAt,
      duration_sec: durationSec,
      status: "present",
    });
  }, []);

  const startStudentCloudAttendance = useCallback(
    async (
      code: string,
      explicitClassId?: string | null,
      displayName?: string | null,
      sessionIdHint?: string | null
    ) => {
      if (!isSupabaseConfigured()) return;
      const client = getSupabaseClient();
      if (!client) return;
      try {
        const { data } = await client.auth.getSession();
        const user = data.session?.user;
        if (!user?.id) return;
        const resolvedClassId =
          explicitClassId ||
          activeClassIdRef.current ||
          (await findActiveCloudClassByRoomCode(code))?.id ||
          null;
        if (!resolvedClassId) return;
        if (roleRef.current !== "student" || roomCodeRef.current !== code) return;
        if (
          attendanceRecordRef.current &&
          !attendanceRecordRef.current.finalized &&
          attendanceRecordRef.current.roomCode === code
        ) {
          return;
        }
        const now = Date.now();
        const joinedAt = new Date(now).toISOString();
        const dateKey = joinedAt.slice(0, 10);
        const sessId = sessionIdHint || `live-${code}-${dateKey}`;
        const studentName =
          (displayName && displayName.trim()) ||
          (typeof user.user_metadata?.full_name === "string" &&
            user.user_metadata.full_name.trim()) ||
          (user.email ? user.email.split("@")[0] : "Student");
        const attId = `att-${resolvedClassId}-${code}-${user.id.slice(0, 8)}-${now}`;
        attendanceRecordRef.current = {
          id: attId,
          classId: resolvedClassId,
          sessionId: sessId,
          roomCode: code,
          studentId: user.id,
          studentName,
          joinedAt,
          joinedAtMs: now,
          finalized: false,
        };
        setActiveClassId(resolvedClassId);
        activeClassIdRef.current = resolvedClassId;
        enqueueCloudSync("upsert_attendance", {
          id: attId,
          class_id: resolvedClassId,
          session_id: sessId,
          room_code: code,
          student_id: user.id,
          student_name: studentName,
          joined_at: joinedAt,
          left_at: null,
          duration_sec: 0,
          status: "present",
        });
      } catch {
        // Non-fatal: attendance logging must never disrupt live join.
      }
    },
    []
  );

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  useEffect(() => {
    screenReaderModeRef.current = screenReaderMode;
  }, [screenReaderMode]);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);
  useEffect(() => {
    roomCodeRef.current = roomCode;
  }, [roomCode]);
  useEffect(() => {
    activeClassIdRef.current = activeClassId;
  }, [activeClassId]);
  useEffect(() => {
    activePushedQuizRef.current = activePushedQuiz;
  }, [activePushedQuiz]);
  useEffect(() => {
    studentFollowingRef.current = studentFollowing;
  }, [studentFollowing]);
  useEffect(() => {
    teacherSnapshotRef.current = teacherSnapshot;
  }, [teacherSnapshot]);
  useEffect(() => {
    onApplyTeacherStateRef.current = onApplyTeacherState;
  }, [onApplyTeacherState]);
  useEffect(() => {
    onOpenPushedQuizRef.current = onOpenPushedQuiz;
  }, [onOpenPushedQuiz]);
  useEffect(() => {
    onPageContentSyncedRef.current = onPageContentSynced;
  }, [onPageContentSynced]);
  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);
  useEffect(() => {
    onRoomEndedRef.current = onRoomEnded;
  }, [onRoomEnded]);

  // Reset cached teacher quiz batch when moving to a different page
  useEffect(() => {
    if (quizBatchRef.current.context && quizBatchRef.current.context !== pageContext) {
      quizBatchRef.current = { context: "", questions: [], nextIdx: 0 };
      setQueuedQuizCount(0);
      setQueuedQuizIndex(0);
    }
  }, [pageContext]);

  const disconnectSocket = useCallback(() => {
    if (broadcastTimerRef.current !== null) {
      window.clearTimeout(broadcastTimerRef.current);
      broadcastTimerRef.current = null;
    }
    if (socketRef.current) {
      socketRef.current.close();
      socketRef.current = null;
    }
    if (supabaseBridgeRef.current) {
      supabaseBridgeRef.current.close();
      supabaseBridgeRef.current = null;
    }
    transportModeRef.current = null;
    wsParticipantsRef.current = [];
    sbParticipantsRef.current = [];
    supabasePeerIdsRef.current.clear();
  }, []);

  const broadcastToRoom = useCallback((msg: ClientWsMessage | Record<string, unknown>): boolean => {
    let sent = false;
    if (socketRef.current) {
      sent = socketRef.current.send(msg as ClientWsMessage) || sent;
    }
    if (supabaseBridgeRef.current) {
      sent = supabaseBridgeRef.current.sendMessage(msg) || sent;
    }
    return sent;
  }, []);

  const syncMergedParticipants = useCallback(() => {
    const merged = mergeParticipantsById(wsParticipantsRef.current, sbParticipantsRef.current);
    setParticipants(merged);
    const studentCount = merged.filter((p) => p.role === "student").length;
    setTally((prev) => ({ ...prev, student_count: studentCount }));
    if (roleRef.current === "student") {
      const teacher = merged.find((p) => p.role === "teacher") ?? null;
      const teacherPresent = teacher !== null;
      const teacherMicOn = teacher ? Boolean(teacher.mic_on) : false;
      if (prevTeacherPresentRef.current !== null && prevTeacherPresentRef.current !== teacherPresent) {
        playEarcon(teacherPresent ? "teacherMoved" : "toggleOff");
      } else if (
        teacherPresent &&
        prevTeacherMicOnRef.current !== null &&
        prevTeacherMicOnRef.current !== teacherMicOn
      ) {
        playEarcon(teacherMicOn ? "teacherMoved" : "toggleOff");
      }
      prevTeacherPresentRef.current = teacherPresent;
      prevTeacherMicOnRef.current = teacherPresent ? teacherMicOn : null;
    }
  }, []);

  const resetRoomState = useCallback(() => {
    finalizeStudentCloudAttendance();
    disconnectSocket();
    setRole(null);
    roleRef.current = null;
    setRoomCode(null);
    roomCodeRef.current = null;
    teacherTokenRef.current = null;
    activeRoomServerRef.current = null;
    activeClassIdRef.current = null;
    activePushedQuizRef.current = null;
    setJoinUrl(null);
    setLanEnabled(false);
    setConnectionStatus("idle");
    setTally(EMPTY_TALLY);
    setActivePushedQuiz(null);
    setStudentFollowing(true);
    studentFollowingRef.current = true;
    setStudentHasBufferedUpdate(false);
    setStudentLiveAnnouncement("");
    lastSentStateRef.current = null;
    lastPublishedPageRef.current = null;
    lastPublishedPageSigRef.current = null;
    syncedPagesMapRef.current = {};
    setLatestSyncedPageContent(null);
    setSyncedPagesByKey({});
    lastAppliedStateRef.current = null;
    bufferedStateRef.current = null;
    bufferedQuizRef.current = null;
    quizBatchRef.current = { context: "", questions: [], nextIdx: 0 };
    setQueuedQuizCount(0);
    setQueuedQuizIndex(0);
    setParticipants([]);
    setLiveDoubts([]);
    setMyPeerId(null);
    setSessionId(null);
    setActiveBlockId(null);
    setActiveSectionTitle(null);
    setActiveClassId(null);
    prevTeacherPresentRef.current = null;
    prevTeacherMicOnRef.current = null;
  }, [disconnectSocket, finalizeStudentCloudAttendance]);

  // Clean up socket on unmount
  useEffect(() => {
    return () => {
      finalizeStudentCloudAttendance();
      disconnectSocket();
    };
  }, [disconnectSocket, finalizeStudentCloudAttendance]);

  const recordSyncedPageSnapshot = useCallback((snapshot: SyncedPageContent) => {
    if (!snapshot || !snapshot.doc_id || !snapshot.page_number) return;
    const key = makePageContentKey(snapshot.doc_id, snapshot.page_number);
    const nextMap: Record<string, SyncedPageContent> = {
      ...syncedPagesMapRef.current,
      [key]: snapshot,
    };
    const keys = Object.keys(nextMap);
    if (keys.length > MAX_SYNCED_PAGES_CACHE) {
      delete nextMap[keys[0]];
    }
    syncedPagesMapRef.current = nextMap;
    setSyncedPagesByKey(nextMap);
    setLatestSyncedPageContent(snapshot);
    onPageContentSyncedRef.current?.(snapshot);
  }, []);

  const handleServerMessage = useCallback(
    (msg: ServerWsMessage) => {
      const curLang = langRef.current;
      const isHi = curLang === "hi";
      const rawType = (msg as { type: string }).type;
      if (rawType === "page_snapshot") {
        const snapshot = (msg as unknown as { snapshot?: SyncedPageContent }).snapshot;
        if (snapshot && roleRef.current === "student") {
          recordSyncedPageSnapshot(snapshot);
        }
        return;
      }
      if (rawType === "page_snapshot_ack") {
        return;
      }
      if (rawType === "room_closed" || rawType === "room_ended") {
        if (roomEndedNotifiedRef.current) return;
        roomEndedNotifiedRef.current = true;
        const endedRole = roleRef.current;
        resetRoomState();
        const notice = isHi
          ? "शिक्षक ने कक्षा समाप्त कर दी।"
          : "The teacher ended the classroom room.";
        onNoticeRef.current?.(notice);
        onRoomEndedRef.current?.(endedRole);
        return;
      }
      switch (msg.type) {
        case "state_sync": {
          if (msg.peer_id) setMyPeerId(msg.peer_id);
          if (msg.session_id) {
            setSessionId(msg.session_id);
            if (attendanceRecordRef.current && !attendanceRecordRef.current.finalized) {
              attendanceRecordRef.current.sessionId = msg.session_id;
            }
          }
          if (Array.isArray(msg.participants)) {
            if (transportModeRef.current === "supabase") {
              sbParticipantsRef.current = msg.participants;
            } else {
              wsParticipantsRef.current = msg.participants;
            }
            syncMergedParticipants();
          } else {
            setTally((prev) => ({ ...prev, student_count: msg.student_count }));
          }
          if (Array.isArray(msg.live_doubts)) setLiveDoubts(msg.live_doubts);
          const embeddedSnapshot = (msg as unknown as { page_snapshot?: SyncedPageContent }).page_snapshot;
          if (embeddedSnapshot && roleRef.current === "student") {
            recordSyncedPageSnapshot(embeddedSnapshot);
          }
          if (roleRef.current !== "student") {
            return;
          }
          if (msg.state.pushed_quiz) {
            setActivePushedQuiz(msg.state.pushed_quiz);
          }
          if (msg.state.active_block_id !== undefined) {
            setActiveBlockId(msg.state.active_block_id ?? null);
          }
          if (msg.state.active_section_title !== undefined) {
            setActiveSectionTitle(msg.state.active_section_title ?? null);
          }
          if (studentFollowingRef.current) {
            const prevState = lastAppliedStateRef.current;
            const desc = describeRoomStateChange(
              prevState,
              msg.state,
              curLang
            );
            lastAppliedStateRef.current = msg.state;
            bufferedStateRef.current = null;
            prevBufferedRef.current = false;
            setStudentHasBufferedUpdate(false);
            onApplyTeacherStateRef.current(msg.state);
            if (prevState && (prevState.doc_id !== msg.state.doc_id || prevState.page !== msg.state.page || prevState.active_block_id !== msg.state.active_block_id)) {
              playEarcon("remoteJump");
            }
            if (desc) {
              setStudentLiveAnnouncement(desc);
            }
          } else {
            bufferedStateRef.current = msg.state;
            if (!prevBufferedRef.current) {
              prevBufferedRef.current = true;
              playEarcon("teacherMoved");
            }
            setStudentHasBufferedUpdate(true);
          }
          break;
        }
        case "state_ack": {
          setTally((prev) => ({ ...prev, student_count: msg.student_count }));
          break;
        }
        case "quiz_pushed": {
          setActivePushedQuiz(msg.quiz);
          if (roleRef.current === "student") {
            if (studentFollowingRef.current) {
              bufferedQuizRef.current = null;
              onOpenPushedQuizRef.current(msg.quiz);
            } else {
              bufferedQuizRef.current = msg.quiz;
              if (!prevBufferedRef.current) {
                prevBufferedRef.current = true;
                playEarcon("teacherMoved");
              }
              setStudentHasBufferedUpdate(true);
            }
          }
          break;
        }
        case "tally_update": {
          setTally((prev) => {
            const mergedStudents = mergeParticipantsById(
              wsParticipantsRef.current,
              sbParticipantsRef.current
            ).filter((p) => p.role === "student").length;
            return {
              student_count:
                supabaseBridgeRef.current && roleRef.current === "teacher"
                  ? Math.max(mergedStudents, msg.student_count)
                  : msg.student_count,
              repeat_requests:
                supabaseBridgeRef.current && roleRef.current === "teacher"
                  ? Math.max(prev.repeat_requests, msg.repeat_requests)
                  : msg.repeat_requests,
              quiz_answered_count:
                supabaseBridgeRef.current && roleRef.current === "teacher"
                  ? Math.max(prev.quiz_answered_count, msg.quiz_answered_count)
                  : msg.quiz_answered_count,
              quiz_correct_count:
                supabaseBridgeRef.current && roleRef.current === "teacher"
                  ? Math.max(prev.quiz_correct_count, msg.quiz_correct_count)
                  : msg.quiz_correct_count,
            };
          });
          break;
        }
        case "room_ended": {
          if (roomEndedNotifiedRef.current) break;
          roomEndedNotifiedRef.current = true;
          const endedRole = roleRef.current;
          resetRoomState();
          const notice = isHi
            ? "शिक्षक ने कक्षा समाप्त कर दी।"
            : "The teacher ended the classroom room.";
          onNoticeRef.current?.(notice);
          onRoomEndedRef.current?.(endedRole);
          break;
        }
        case "error": {
          setErrorMessage(msg.message);
          playAlertClip("sync_error", langRef.current, {
            earcon: "error",
            srText: msg.message,
            screenReaderMode: screenReaderModeRef.current,
          });
          break;
        }
        case "welcome": {
          setMyPeerId(msg.peer_id);
          setSessionId(msg.session_id);
          if (
            msg.session_id &&
            attendanceRecordRef.current &&
            !attendanceRecordRef.current.finalized
          ) {
            attendanceRecordRef.current.sessionId = msg.session_id;
          }
          const list = Array.isArray(msg.participants) ? msg.participants : [];
          if (transportModeRef.current === "supabase") {
            sbParticipantsRef.current = list;
          } else {
            wsParticipantsRef.current = list;
          }
          syncMergedParticipants();
          setLiveDoubts(Array.isArray(msg.live_doubts) ? msg.live_doubts : []);
          break;
        }
        case "participants_update": {
          const list = Array.isArray(msg.participants) ? msg.participants : [];
          if (transportModeRef.current === "supabase") {
            sbParticipantsRef.current = list;
            supabasePeerIdsRef.current = new Set(list.map((p) => p.peer_id));
          } else {
            wsParticipantsRef.current = list;
          }
          syncMergedParticipants();
          break;
        }
        case "live_doubt_raised": {
          setLiveDoubts((prev) =>
            prev.some((d) => d.id === msg.doubt.id) ? prev : [msg.doubt, ...prev]
          );
          if (roleRef.current === "teacher") {
            const note = isHi
              ? `${msg.doubt.student_name} ने एक प्रश्न पूछा।`
              : `${msg.doubt.student_name} raised a live doubt.`;
            setStudentLiveAnnouncement(note);
            onNoticeRef.current?.(note);
          }
          break;
        }
        case "live_doubt_ack": {
          setLiveDoubts((prev) =>
            prev.some((d) => d.id === msg.doubt.id) ? prev : [msg.doubt, ...prev]
          );
          break;
        }
        case "live_doubt_resolved": {
          const fallbackReply = typeof msg.reply_text === "string" ? msg.reply_text : null;
          setLiveDoubts((prev) => {
            const exists = prev.some((d) => d.id === msg.doubt_id);
            if (!exists) {
              return msg.doubt ? [msg.doubt, ...prev] : prev;
            }
            return prev.map((d) =>
              d.id === msg.doubt_id
                ? msg.doubt
                  ? {
                      ...d,
                      ...msg.doubt,
                      status: "answered",
                      reply_text: msg.doubt.reply_text ?? fallbackReply ?? d.reply_text,
                    }
                  : { ...d, status: "answered", reply_text: fallbackReply ?? d.reply_text }
                : d
            );
          });
          break;
        }
        case "rtc_offer":
        case "rtc_answer":
        case "rtc_ice": {
          signalListenerRef.current?.(msg);
          break;
        }
        default:
          break;
      }
    },
    [resetRoomState, recordSyncedPageSnapshot, syncMergedParticipants]
  );

  const openSupabaseTeacherBridge = useCallback(
    async (code: string) => {
      const signedIn = await isSupabaseSignedIn();
      if (!signedIn) return;
      if (roleRef.current !== "teacher" || roomCodeRef.current !== code) return;
      if (supabaseBridgeRef.current) {
        supabaseBridgeRef.current.close();
        supabaseBridgeRef.current = null;
      }

      const bridge = connectSupabaseRoomTransport(
        code,
        "teacher",
        { displayName: "Teacher" },
        {
          onOpen: () => {
            const snap = teacherSnapshotRef.current;
            const currentState: RoomState = {
              doc_id: snap.doc_id ?? null,
              page: snap.page ?? null,
              active_figure_id: snap.active_figure_id ?? null,
              active_block_id: snap.active_block_id ?? null,
              active_section_title: snap.active_section_title ?? null,
              tour_step: snap.tour_step ?? null,
              math_equation_id: snap.math_equation_id ?? null,
              math_node_path: snap.math_node_path ?? null,
              pushed_quiz: activePushedQuizRef.current,
              updated_at: new Date().toISOString(),
            };
            bridge.sendMessage({
              type: "state_sync",
              code,
              state: currentState,
              updated_at: currentState.updated_at,
            });
            if (lastPublishedPageRef.current) {
              bridge.sendMessage({
                type: "page_snapshot",
                snapshot: lastPublishedPageRef.current,
              });
            }
          },
          onRequestSync: (fromPeerId) => {
            const snap = teacherSnapshotRef.current;
            const currentState: RoomState = {
              doc_id: snap.doc_id ?? null,
              page: snap.page ?? null,
              active_figure_id: snap.active_figure_id ?? null,
              active_block_id: snap.active_block_id ?? null,
              active_section_title: snap.active_section_title ?? null,
              tour_step: snap.tour_step ?? null,
              math_equation_id: snap.math_equation_id ?? null,
              math_node_path: snap.math_node_path ?? null,
              pushed_quiz: activePushedQuizRef.current,
              updated_at: new Date().toISOString(),
            };
            bridge.sendMessage({
              type: "state_sync",
              code,
              target_peer_id: fromPeerId,
              state: currentState,
              student_count: mergeParticipantsById(
                wsParticipantsRef.current,
                sbParticipantsRef.current
              ).filter((p) => p.role === "student").length,
              updated_at: currentState.updated_at,
              ...(lastPublishedPageRef.current
                ? { page_snapshot: lastPublishedPageRef.current }
                : {}),
            });
          },
          onMessage: (msg) => {
            if (msg.type === "welcome") return;
            if (msg.type === "participants_update") {
              sbParticipantsRef.current = Array.isArray(msg.participants)
                ? msg.participants
                : [];
              supabasePeerIdsRef.current = new Set(
                sbParticipantsRef.current.map((p) => p.peer_id)
              );
              syncMergedParticipants();
              return;
            }
            if (msg.type === "live_doubt_raised") {
              const doubt = msg.doubt;
              const resolvedClassId = doubt.class_id ?? activeClassIdRef.current ?? null;
              const enrichedDoubt: LiveDoubtItem = {
                ...doubt,
                class_id: resolvedClassId,
              };
              enqueueCloudSync("upsert_doubt", {
                id: enrichedDoubt.id,
                class_id: resolvedClassId,
                ...(isUuid(enrichedDoubt.student_id)
                  ? { student_id: enrichedDoubt.student_id }
                  : {}),
                student_name: enrichedDoubt.student_name || "Student",
                mode: "live",
                doc_id: enrichedDoubt.doc_id ?? null,
                page_number: enrichedDoubt.page_number ?? null,
                block_id: enrichedDoubt.block_id ?? null,
                region_label: enrichedDoubt.region_label ?? null,
                ai_attempt: enrichedDoubt.ai_attempt ?? null,
                question_text: enrichedDoubt.question_text || "",
                status: "open",
                reply_text: null,
                created_at: enrichedDoubt.created_at,
              });
              if (resolvedClassId) {
                const base = activeRoomServerRef.current || "";
                void fetch(
                  `${base}/api/v1/classes/${encodeURIComponent(resolvedClassId)}/doubts`,
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      student_id: enrichedDoubt.student_id,
                      student_name: enrichedDoubt.student_name || "Student",
                      question_text: enrichedDoubt.question_text || "",
                      mode: "live",
                      doc_id: enrichedDoubt.doc_id ?? null,
                      page_number: enrichedDoubt.page_number ?? null,
                      block_id: enrichedDoubt.block_id ?? null,
                      region_label: enrichedDoubt.region_label ?? null,
                      ai_attempt: enrichedDoubt.ai_attempt ?? null,
                    }),
                  }
                ).catch((err) => {
                  if (typeof navigator === "undefined" || navigator.onLine !== false) {
                    console.warn("Failed to sync AI attempt doubt to server:", err);
                    playEarcon("error");
                  }
                });
              }
              handleServerMessage({ ...msg, doubt: enrichedDoubt });
              return;
            }
            handleServerMessage(msg);
          },
        }
      );

      if (roleRef.current !== "teacher" || roomCodeRef.current !== code) {
        bridge.close();
        return;
      }
      supabaseBridgeRef.current = bridge;
    },
    [handleServerMessage, syncMergedParticipants]
  );

  const openSocket = useCallback(
    (
      code: string,
      nextRole: RoomRole,
      token?: string | null,
      serverBaseUrl?: string | null,
      identity?: { studentId?: string | null; displayName?: string | null }
    ) => {
      disconnectSocket();
      transportModeRef.current = "ws";
      socketRef.current = connectClassroomSocket(code, nextRole, token ?? null, {
        onStatusChange: (status) => {
          const prev = prevConnStatusRef.current;
          prevConnStatusRef.current = status;
          if (
            (prev === "open" && status === "reconnecting") ||
            (prev === "reconnecting" && status === "open")
          ) {
            const now = Date.now();
            if (now - lastReconnectEarconAtRef.current >= 3000) {
              lastReconnectEarconAtRef.current = now;
              playEarcon("reconnect");
            }
          }
          setConnectionStatus(status);
        },
        onOpen: () => {
          if (nextRole === "teacher") {
            const snap = teacherSnapshotRef.current;
            lastSentStateRef.current = snap;
            socketRef.current?.send({ type: "sync_state", payload: snap });
            const pageSnap = lastPublishedPageRef.current;
            if (pageSnap) {
              socketRef.current?.send({
                type: "sync_page_content",
                payload: pageSnap,
              } as unknown as ClientWsMessage);
            }
          }
        },
        onMessage: handleServerMessage,
        onTerminalClose: (closeCode, closeReason) => {
          const isHi = langRef.current === "hi";
          if (
            closeCode === 1000 &&
            (closeReason === "teacher_ended" || closeReason === "Room ended") &&
            !roomEndedNotifiedRef.current
          ) {
            roomEndedNotifiedRef.current = true;
            const endedRole = roleRef.current;
            resetRoomState();
            const notice = isHi
              ? "शिक्षक ने कक्षा समाप्त कर दी।"
              : "The teacher ended the classroom room.";
            onNoticeRef.current?.(notice);
            onRoomEndedRef.current?.(endedRole);
            return;
          }
          if (closeCode === 4404 || closeCode === 4403 || closeCode === 4400) {
            resetRoomState();
            const err =
              closeCode === 4404
                ? isHi
                  ? "यह कमरा नहीं मिला या समाप्त हो चुका है।"
                  : "Room not found or has ended."
                : isHi
                  ? "कमरे से जुड़ने की अनुमति नहीं मिली।"
                  : "Not authorized to connect to this room.";
            setErrorMessage(err);
            playAlertClip("ws_disconnected", langRef.current, {
              earcon: "error",
              srText: err,
              screenReaderMode: screenReaderModeRef.current,
            });
            setModalOpen(true);
          }
        },
      }, serverBaseUrl, identity);
    },
    [disconnectSocket, handleServerMessage, resetRoomState]
  );

  const createAndHostRoom = useCallback(async (options?: { classId?: string | null; serverBaseUrl?: string | null }) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const created = await createRoom(options);
      roomEndedNotifiedRef.current = false;
      setRole("teacher");
      roleRef.current = "teacher";
      setRoomCode(created.code);
      roomCodeRef.current = created.code;
      teacherTokenRef.current = created.teacher_token ?? null;
      activeRoomServerRef.current = normalizeServerBaseUrl(options?.serverBaseUrl) ?? null;
      setActiveClassId(options?.classId ?? null);
      activeClassIdRef.current = options?.classId ?? null;
      setLanEnabled(created.lan_enabled);
      setJoinUrl(buildLocalJoinUrl(created.code, created.join_url));
      setTally({
        student_count: created.student_count,
        repeat_requests: created.repeat_requests,
        quiz_answered_count: created.quiz_answered_count,
        quiz_correct_count: created.quiz_correct_count,
      });
      setActivePushedQuiz(created.state.pushed_quiz ?? null);
      activePushedQuizRef.current = created.state.pushed_quiz ?? null;
      openSocket(created.code, "teacher", created.teacher_token, options?.serverBaseUrl);

      if (options?.classId) {
        const liveServerUrl = resolveLiveServerUrl(created, options.serverBaseUrl);
        void publishClassLiveState(options.classId, created.code, liveServerUrl);
      }
      void openSupabaseTeacherBridge(created.code);

      onNoticeRef.current?.(
        langRef.current === "hi"
          ? `कक्षा कमरा ${created.code} तैयार है।`
          : `Classroom room ${created.code} created.`
      );
      return created;
    } catch (err) {
      const isHi = langRef.current === "hi";
      const msg =
        err instanceof RoomApiError
          ? err.message
          : isHi
            ? "कमरा बनाया नहीं जा सका। कृपया सेवा चालू होने की जाँच करें।"
            : "Could not create room. Check that the backend server is running.";
      setErrorMessage(msg);
      playAlertClip("join_failed", langRef.current, {
        earcon: "error",
        srText: msg,
        screenReaderMode: screenReaderModeRef.current,
      });
      return null;
    } finally {
      setIsBusy(false);
    }
  }, [openSocket, openSupabaseTeacherBridge]);

  const joinRoomAsStudent = useCallback(
    async (
      rawCode: string,
      serverBaseUrl?: string | null,
      identity?: {
        studentId?: string | null;
        displayName?: string | null;
        classId?: string | null;
      }
    ) => {
      const code = sanitizeRoomCode(rawCode);
      const isHi = langRef.current === "hi";
      if (!isValidRoomCode(code)) {
        const msg = isHi
          ? "कृपया 4 अंकों का मान्य कमरा कोड दर्ज करें।"
          : "Please enter a valid 4-digit room code.";
        setErrorMessage(msg);
        playAlertClip("join_failed", langRef.current, {
          earcon: "error",
          srText: msg,
          screenReaderMode: screenReaderModeRef.current,
        });
        return false;
      }
      setIsBusy(true);
      setErrorMessage(null);
      try {
        const status = await getRoomStatusWithTimeout(code, serverBaseUrl);
        roomEndedNotifiedRef.current = false;
        setRole("student");
        roleRef.current = "student";
        setRoomCode(status.code);
        roomCodeRef.current = status.code;
        activeRoomServerRef.current = normalizeServerBaseUrl(serverBaseUrl) ?? null;
        setJoinUrl(null);
        setLanEnabled(false);
        setStudentFollowing(true);
        studentFollowingRef.current = true;
        setStudentHasBufferedUpdate(false);
        bufferedStateRef.current = null;
        bufferedQuizRef.current = null;
        setTally({
          student_count: status.student_count,
          repeat_requests: status.repeat_requests,
          quiz_answered_count: status.quiz_answered_count,
          quiz_correct_count: status.quiz_correct_count,
        });
        setActivePushedQuiz(status.state.pushed_quiz ?? null);
        activePushedQuizRef.current = status.state.pushed_quiz ?? null;
        setActiveBlockId(status.state.active_block_id ?? null);
        setActiveSectionTitle(status.state.active_section_title ?? null);
        lastAppliedStateRef.current = status.state;
        onApplyTeacherStateRef.current(status.state);
        setModalOpen(false);
        openSocket(status.code, "student", null, serverBaseUrl, identity);
        void startStudentCloudAttendance(
          status.code,
          identity?.classId ?? null,
          identity?.displayName ?? null
        );
        const joinedMsg = isHi
          ? `कमरा ${status.code} से जुड़ गए। शिक्षक का अनुसरण चालू है।`
          : `Joined room ${status.code}. Following teacher.`;
        setStudentLiveAnnouncement(joinedMsg);
        onNoticeRef.current?.(joinedMsg);
        return true;
      } catch (err) {
        const isExplicit404 = err instanceof RoomApiError && err.status === 404;
        const canUseCloud = await isSupabaseSignedIn();
        if (canUseCloud) {
          const verifiedCloudClass = await findActiveCloudClassByRoomCode(code);
          // Do not enter a phantom cloud room on an explicit 404 from a reachable server
          // unless Supabase confirms an active class owns this room code.
          if (isExplicit404 && !verifiedCloudClass) {
            const msg = isHi
              ? `कमरा ${code} नहीं मिला या समाप्त हो चुका है।`
              : `Room ${code} was not found or has ended.`;
            setErrorMessage(msg);
            playAlertClip("join_failed", langRef.current, {
              earcon: "error",
              srText: msg,
              screenReaderMode: screenReaderModeRef.current,
            });
            return false;
          }

          disconnectSocket();
          const commitStudentCloudRoom = (handle: SupabaseRoomTransportHandle) => {
            roomEndedNotifiedRef.current = false;
            setRole("student");
            roleRef.current = "student";
            setRoomCode(code);
            roomCodeRef.current = code;
            setJoinUrl(null);
            setLanEnabled(false);
            setStudentFollowing(true);
            studentFollowingRef.current = true;
            setStudentHasBufferedUpdate(false);
            bufferedStateRef.current = null;
            bufferedQuizRef.current = null;
            setTally(EMPTY_TALLY);
            setModalOpen(false);
            transportModeRef.current = "supabase";
            socketRef.current = {
              send: (m) => handle.sendMessage(m),
              close: () => handle.close(),
            };
            const resolvedClassId =
              verifiedCloudClass?.id ?? identity?.classId ?? null;
            if (resolvedClassId) {
              setActiveClassId(resolvedClassId);
              activeClassIdRef.current = resolvedClassId;
            }
            void startStudentCloudAttendance(
              code,
              resolvedClassId,
              identity?.displayName ?? null
            );
            const joinedMsg = isHi
              ? `कमरा ${code} (क्लाउड) से जुड़ गए। शिक्षक का अनुसरण चालू है।`
              : `Joined room ${code} over cloud. Following teacher.`;
            setStudentLiveAnnouncement(joinedMsg);
            onNoticeRef.current?.(joinedMsg);
          };

          if (verifiedCloudClass) {
            const handle = connectSupabaseRoomTransport(code, "student", identity, {
              onStatusChange: (status) => setConnectionStatus(status),
              onMessage: handleServerMessage,
            });
            commitStudentCloudRoom(handle);
            return true;
          }

          // Unverified cloud fallback (direct server unreachable/timed out):
          // Wait up to 3.5s for teacher presence or state_sync before admitting student.
          let verified = false;
          let settled = false;
          const pendingMessages: ServerWsMessage[] = [];
          let resolveVerify!: (ok: boolean) => void;
          const verifyPromise = new Promise<boolean>((resolve) => {
            resolveVerify = resolve;
          });
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              resolveVerify(false);
            }
          }, CLOUD_VERIFY_TIMEOUT_MS);

          const handle = connectSupabaseRoomTransport(code, "student", identity, {
            onStatusChange: (status) => {
              if (verified) setConnectionStatus(status);
            },
            onMessage: (msg) => {
              if (verified) {
                handleServerMessage(msg);
                return;
              }
              pendingMessages.push(msg);
              const hasTeacher =
                msg.type === "state_sync" ||
                ((msg.type === "welcome" || msg.type === "participants_update") &&
                  Array.isArray(msg.participants) &&
                  msg.participants.some((p) => p.role === "teacher"));
              if (hasTeacher && !settled) {
                settled = true;
                verified = true;
                clearTimeout(timer);
                resolveVerify(true);
              }
            },
          });

          const ok = await verifyPromise;
          if (!ok) {
            handle.close();
            const msg = isHi
              ? `कमरा ${code} नहीं मिला या समाप्त हो चुका है।`
              : `Room ${code} was not found or has ended.`;
            setErrorMessage(msg);
            playAlertClip("join_failed", langRef.current, {
              earcon: "error",
              srText: msg,
              screenReaderMode: screenReaderModeRef.current,
            });
            return false;
          }

          commitStudentCloudRoom(handle);
          setConnectionStatus("open");
          for (const queued of pendingMessages) {
            handleServerMessage(queued);
          }
          return true;
        }

        const msg = isExplicit404
          ? isHi
            ? `कमरा ${code} नहीं मिला या समाप्त हो चुका है।`
            : `Room ${code} was not found or has ended.`
          : err instanceof RoomApiError
            ? err.message
            : isHi
              ? "कमरे से जुड़ नहीं सके। कृपया कोड और कनेक्शन जाँचें।"
              : "Could not join room. Check the code and connection.";
        setErrorMessage(msg);
        playAlertClip("join_failed", langRef.current, {
          earcon: "error",
          srText: msg,
          screenReaderMode: screenReaderModeRef.current,
        });
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [disconnectSocket, handleServerMessage, openSocket, startStudentCloudAttendance]
  );

  // Best-effort cleanup when teacher closes tab/window while hosting a live class
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBeforeUnload = () => {
      if (roleRef.current === "student") {
        finalizeStudentCloudAttendance();
        return;
      }
      if (roleRef.current !== "teacher") return;
      supabaseBridgeRef.current?.sendMessage({ type: "end_room" });
      const code = roomCodeRef.current;
      const token = teacherTokenRef.current;
      const base = activeRoomServerRef.current || "";
      if (code && token) {
        void fetch(
          `${base}/api/rooms/${encodeURIComponent(code)}?token=${encodeURIComponent(token)}`,
          { method: "DELETE", keepalive: true }
        ).catch(() => {});
      }
      if (activeClassIdRef.current) {
        void publishClassLiveState(activeClassIdRef.current, null, null);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [finalizeStudentCloudAttendance]);

  // Auto-open & attempt join if URL contains ?room=XXXX (client-only effect, SSR-safe)
  useEffect(() => {
    if (autoJoinedParamRef.current || typeof window === "undefined") return;
    const raw = new URLSearchParams(window.location.search).get("room");
    if (!raw) return;
    const code = sanitizeRoomCode(raw);
    if (!isValidRoomCode(code)) return;
    autoJoinedParamRef.current = true;
    setInitialJoinCode(code);
    setModalOpen(true);
    const fallbackServer =
      window.location.port === "3001"
        ? `${window.location.protocol}//${window.location.hostname}:8000`
        : null;
    void joinRoomAsStudent(code, fallbackServer);
  }, [joinRoomAsStudent]);

  // Debounced + deduplicated teacher state broadcast
  useEffect(() => {
    if (role !== "teacher" || connectionStatus !== "open") return;
    if (
      lastSentStateRef.current &&
      statesEqual(lastSentStateRef.current, teacherSnapshot)
    ) {
      return;
    }
    if (broadcastTimerRef.current !== null) {
      window.clearTimeout(broadcastTimerRef.current);
    }
    broadcastTimerRef.current = window.setTimeout(() => {
      broadcastTimerRef.current = null;
      if (roleRef.current !== "teacher" || !socketRef.current) return;
      lastSentStateRef.current = teacherSnapshot;
      broadcastToRoom({ type: "sync_state", payload: teacherSnapshot });
    }, 180);
    return () => {
      if (broadcastTimerRef.current !== null) {
        window.clearTimeout(broadcastTimerRef.current);
        broadcastTimerRef.current = null;
      }
    };
  }, [role, connectionStatus, teacherSnapshot, broadcastToRoom]);

  const pushQuizToClass = useCallback(async () => {
    if (roleRef.current !== "teacher" || !socketRef.current) return;
    const isHi = langRef.current === "hi";
    if (!hasReadablePage || !pageContext.trim()) {
      const msg = isHi
        ? "क्विज़ भेजने के लिए पहले रीडर में कोई अध्याय पृष्ठ खोलें।"
        : "Open a chapter page in the Reader before pushing a quiz.";
      setErrorMessage(msg);
      playAlertClip("sync_error", langRef.current, {
        earcon: "error",
        srText: msg,
        screenReaderMode: screenReaderModeRef.current,
      });
      return;
    }
    setIsPushingQuiz(true);
    setErrorMessage(null);
    try {
      let batch = quizBatchRef.current;
      if (
        batch.context !== pageContext ||
        batch.questions.length === 0 ||
        batch.nextIdx >= batch.questions.length
      ) {
        const res = await fetch("/api/v1/tutor/quiz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            page_context: pageContext,
            lang: studyLang ?? langRef.current,
            count: 2,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { questions?: QuizQuestionItem[] };
        const list = (data.questions ?? []).filter(
          (q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2
        );
        if (list.length === 0) {
          throw new Error(
            isHi
              ? "इस पृष्ठ से प्रश्न नहीं बन सके।"
              : "Could not generate quiz questions for this page."
          );
        }
        batch = { context: pageContext, questions: list, nextIdx: 0 };
        quizBatchRef.current = batch;
      }

      const item = batch.questions[batch.nextIdx];
      batch.nextIdx += 1;
      setQueuedQuizCount(batch.questions.length);
      setQueuedQuizIndex(batch.nextIdx);

      const quizId = `quiz-${Date.now()}-${batch.nextIdx}`;
      const pushed: PushedQuiz = {
        id: quizId,
        question: item.question,
        options: item.options.slice(0, 6),
        correct_index: item.correct_index,
        explanation: item.explanation || "",
        pushed_at: new Date().toISOString(),
      };
      const sent = broadcastToRoom({
        type: "push_quiz",
        quiz: {
          id: pushed.id,
          question: pushed.question,
          options: pushed.options,
          correct_index: pushed.correct_index,
          explanation: pushed.explanation,
        },
      });
      if (!sent) {
        throw new Error(
          isHi ? "कमरा कनेक्शन अभी लाइव नहीं है।" : "Room connection is not live yet."
        );
      }
      setActivePushedQuiz(pushed);
      activePushedQuizRef.current = pushed;
      setTally((prev) => ({
        ...prev,
        quiz_answered_count: 0,
        quiz_correct_count: 0,
      }));
      onNoticeRef.current?.(
        isHi ? "प्रश्नोत्तरी कक्षा को भेजी गई।" : "Quiz pushed to the class."
      );
    } catch (err) {
      const msg =
        err instanceof Error && !err.message.startsWith("HTTP ")
          ? err.message
          : isHi
            ? "प्रश्नोत्तरी बनाई या भेजी नहीं जा सकी।"
            : "Could not generate or push quiz right now.";
      setErrorMessage(msg);
      playAlertClip("sync_error", langRef.current, {
        earcon: "error",
        srText: msg,
        screenReaderMode: screenReaderModeRef.current,
      });
    } finally {
      setIsPushingQuiz(false);
    }
  }, [hasReadablePage, pageContext, studyLang]);

  const pushCustomQuizToClass = useCallback((quiz: CustomQuizRecord, classId?: string | null) => {
    if (roleRef.current !== "teacher" || !socketRef.current) return false;
    const isHi = langRef.current === "hi";
    const first = quiz.questions[0];
    if (!first) return false;
    const quizId = `quiz-${Date.now()}`;
    const questions = quiz.questions.slice(0, 30).map((q) => ({
      id: q.id,
      question: q.question,
      options: q.options.slice(0, 6),
      correct_index: q.correct_index,
      explanation: q.explanation || "",
      points: q.points ?? 1,
    }));
    const pushed: PushedQuiz = {
      id: quizId,
      question: first.question,
      options: first.options.slice(0, 6),
      correct_index: first.correct_index,
      explanation: first.explanation || "",
      pushed_at: new Date().toISOString(),
      title: quiz.title,
      time_limit_sec: quiz.time_limit_sec,
      class_id: classId ?? quiz.class_id,
      custom_quiz_id: quiz.id,
      questions,
    };
    const sent = broadcastToRoom({
      type: "push_quiz",
      quiz: {
        id: pushed.id,
        question: pushed.question,
        options: pushed.options,
        correct_index: pushed.correct_index,
        explanation: pushed.explanation,
        title: pushed.title,
        time_limit_sec: pushed.time_limit_sec,
        class_id: pushed.class_id,
        custom_quiz_id: pushed.custom_quiz_id,
        questions,
      },
    });
    if (sent) {
      setActivePushedQuiz(pushed);
      activePushedQuizRef.current = pushed;
      setTally((prev) => ({ ...prev, quiz_answered_count: 0, quiz_correct_count: 0 }));
      onNoticeRef.current?.(
        isHi ? `प्रश्नोत्तरी "${quiz.title}" कक्षा को भेजी गई।` : `Pushed "${quiz.title}" to the class.`
      );
    }
    return sent;
  }, [broadcastToRoom]);

  const clearRepeatRequests = useCallback(() => {
    if (roleRef.current !== "teacher") return;
    broadcastToRoom({ type: "clear_repeat_pings" });
    setTally((prev) => ({ ...prev, repeat_requests: 0 }));
  }, [broadcastToRoom]);

  const endRoom = useCallback(() => {
    roomEndedNotifiedRef.current = true;
    const endedRole = roleRef.current;
    const code = roomCodeRef.current;
    const token = teacherTokenRef.current;
    const base = activeRoomServerRef.current || "";
    const bridgeToFlush = supabaseBridgeRef.current;
    if (bridgeToFlush) {
      supabaseBridgeRef.current = null;
    }
    if (endedRole === "teacher") {
      const sentViaWs = Boolean(socketRef.current?.send({ type: "end_room" }));
      if (bridgeToFlush) {
        void bridgeToFlush.closeAfterFlush({ type: "end_room" });
      }
      if (!sentViaWs && code && token) {
        void fetch(
          `${base}/api/rooms/${encodeURIComponent(code)}?token=${encodeURIComponent(token)}`,
          { method: "DELETE", keepalive: true }
        ).catch(() => {});
      }
      if (activeClassIdRef.current) {
        void publishClassLiveState(activeClassIdRef.current, null, null);
      }
    } else if (bridgeToFlush) {
      bridgeToFlush.close();
    }
    resetRoomState();
    setModalOpen(false);
    onNoticeRef.current?.(
      langRef.current === "hi" ? "कक्षा कमरा समाप्त हो गया।" : "Classroom room ended."
    );
    onRoomEndedRef.current?.(endedRole);
  }, [resetRoomState]);

  const leaveRoom = useCallback(() => {
    resetRoomState();
    setModalOpen(false);
    if (typeof window !== "undefined" && window.location.search.includes("room=")) {
      const url = new URL(window.location.href);
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    }
    onNoticeRef.current?.(
      langRef.current === "hi" ? "आप कक्षा से बाहर आ गए।" : "Left classroom room."
    );
  }, [resetRoomState]);

  const toggleStudentFollowing = useCallback(() => {
    const isHi = langRef.current === "hi";
    if (studentFollowingRef.current) {
      setStudentFollowing(false);
      studentFollowingRef.current = false;
      prevBufferedRef.current = false;
      setStudentLiveAnnouncement("");
    } else {
      setStudentFollowing(true);
      studentFollowingRef.current = true;
      prevBufferedRef.current = false;
      const pending = bufferedStateRef.current;
      const pendingQuiz = bufferedQuizRef.current;
      bufferedStateRef.current = null;
      bufferedQuizRef.current = null;
      setStudentHasBufferedUpdate(false);
      if (pending) {
        const desc = describeRoomStateChange(
          lastAppliedStateRef.current,
          pending,
          langRef.current
        );
        lastAppliedStateRef.current = pending;
        onApplyTeacherStateRef.current(pending);
        setStudentLiveAnnouncement(
          desc ||
            (isHi
              ? "शिक्षक के नवीनतम स्थान से सिंक किया गया।"
              : "Re-synced with teacher's latest position.")
        );
      } else {
        setStudentLiveAnnouncement(
          isHi ? "शिक्षक का अनुसरण फिर से चालू।" : "Resumed following teacher."
        );
      }
      if (pendingQuiz) {
        onOpenPushedQuizRef.current(pendingQuiz);
      }
    }
  }, []);

  const requestRepeat = useCallback(() => {
    if (roleRef.current !== "student") return;
    socketRef.current?.send({ type: "ping_repeat" });
    setStudentLiveAnnouncement(
      langRef.current === "hi"
        ? "शिक्षक को दोहराने का अनुरोध भेजा गया।"
        : "Repeat request sent to teacher."
    );
  }, []);

  const submitQuizAnswer = useCallback((correct: boolean, quizId?: string) => {
    if (roleRef.current !== "student") return;
    socketRef.current?.send({
      type: "quiz_answer",
      correct,
      ...(quizId ? { quiz_id: quizId } : {}),
    });
  }, []);

  const sendSignalMessage = useCallback((msg: ClientWsMessage): boolean => {
    if (
      roleRef.current === "teacher" &&
      "target_peer_id" in msg &&
      typeof msg.target_peer_id === "string" &&
      supabasePeerIdsRef.current.has(msg.target_peer_id) &&
      supabaseBridgeRef.current
    ) {
      return supabaseBridgeRef.current.sendMessage(msg);
    }
    if (!socketRef.current) return false;
    return socketRef.current.send(msg);
  }, []);

  const subscribeSignal = useCallback((fn: ((msg: ServerWsMessage) => void) | null) => {
    signalListenerRef.current = fn;
  }, []);

  const toggleRaiseHand = useCallback((raised?: boolean) => {
    if (roleRef.current !== "student" || !socketRef.current) return;
    const me = participants.find((p) => p.peer_id === myPeerId);
    const next = raised !== undefined ? raised : !me?.hand_raised;
    socketRef.current.send({ type: next ? "raise_hand" : "lower_hand" });
  }, [participants, myPeerId]);

  const grantStudentMic = useCallback((targetPeerId: string) => {
    if (roleRef.current !== "teacher") return;
    const msg: ClientWsMessage = { type: "grant_mic", target_peer_id: targetPeerId };
    if (supabasePeerIdsRef.current.has(targetPeerId) && supabaseBridgeRef.current) {
      supabaseBridgeRef.current.sendMessage(msg);
      return;
    }
    socketRef.current?.send(msg);
  }, []);

  const revokeStudentMic = useCallback((targetPeerId: string) => {
    if (roleRef.current !== "teacher") return;
    const msg: ClientWsMessage = { type: "revoke_mic", target_peer_id: targetPeerId };
    if (supabasePeerIdsRef.current.has(targetPeerId) && supabaseBridgeRef.current) {
      supabaseBridgeRef.current.sendMessage(msg);
      return;
    }
    socketRef.current?.send(msg);
  }, []);

  const raiseLiveDoubt = useCallback((payload: {
    question_text: string;
    ai_attempt?: string | null;
    doc_id?: string | null;
    page_number?: number | null;
    block_id?: string | null;
    region_label?: string | null;
  }) => {
    if (!socketRef.current) return false;
    return socketRef.current.send({
      type: "raise_live_doubt",
      ...payload,
    });
  }, []);

  const resolveLiveDoubt = useCallback((doubtId: string, replyText?: string | null) => {
    if (roleRef.current !== "teacher") return false;
    return broadcastToRoom({
      type: "resolve_live_doubt",
      doubt_id: doubtId,
      reply_text: replyText ?? null,
    });
  }, [broadcastToRoom]);

  const broadcastActiveSection = useCallback((blockId: string | null, sectionTitle: string | null, figureId?: string | null) => {
    setActiveBlockId(blockId);
    setActiveSectionTitle(sectionTitle);
    if (roleRef.current !== "teacher") return false;
    const patch: SyncStatePayload = {
      ...teacherSnapshotRef.current,
      active_block_id: blockId,
      active_section_title: sectionTitle,
      ...(figureId !== undefined ? { active_figure_id: figureId } : {}),
    };
    lastSentStateRef.current = patch;
    return broadcastToRoom({ type: "sync_state", payload: patch });
  }, [broadcastToRoom]);

  const publishPageContent = useCallback((payload: SyncedPageContent): boolean => {
    if (!payload || !payload.doc_id || !payload.page_number) return false;
    const sanitized = stripBase64Deep({
      doc_id: payload.doc_id,
      page_number: payload.page_number,
      ...(payload.title !== undefined ? { title: payload.title } : {}),
      blocks: Array.isArray(payload.blocks) ? payload.blocks : [],
      ...(payload.narrations ? { narrations: payload.narrations } : {}),
    }) as SyncedPageContent;
    const sig = JSON.stringify(sanitized);
    lastPublishedPageRef.current = sanitized;
    if (roleRef.current !== "teacher") return false;
    if (lastPublishedPageSigRef.current === sig) return true;
    const sent = broadcastToRoom({
      type: "sync_page_content",
      payload: sanitized,
    });
    if (sent) {
      lastPublishedPageSigRef.current = sig;
    }
    return sent;
  }, [broadcastToRoom]);

  const getSyncedPageContent = useCallback(
    (docId: string | null | undefined, pageNumber: number | null | undefined): SyncedPageContent | null => {
      if (!docId || !pageNumber) return null;
      return syncedPagesMapRef.current[makePageContentKey(docId, pageNumber)] ?? null;
    },
    []
  );

  const openActivePushedQuiz = useCallback(() => {
    if (activePushedQuiz) {
      onOpenPushedQuizRef.current(activePushedQuiz);
    }
  }, [activePushedQuiz]);

  return {
    modalOpen,
    openModal: () => {
      setErrorMessage(null);
      setModalOpen(true);
    },
    closeModal: () => setModalOpen(false),
    role,
    roomCode,
    activeClassId,
    myPeerId,
    sessionId,
    participants,
    liveDoubts,
    activeBlockId,
    activeSectionTitle,
    latestSyncedPageContent,
    syncedPagesByKey,
    joinUrl,
    lanEnabled,
    connectionStatus,
    tally,
    activePushedQuiz,
    studentFollowing,
    studentHasBufferedUpdate,
    studentLiveAnnouncement,
    initialJoinCode,
    isBusy,
    isPushingQuiz,
    hasMoreQueuedQuizQuestions: queuedQuizCount > 0 && queuedQuizIndex < queuedQuizCount,
    errorMessage,
    createAndHostRoom,
    joinRoomAsStudent,
    pushQuizToClass,
    pushCustomQuizToClass,
    clearRepeatRequests,
    endRoom,
    leaveRoom,
    toggleStudentFollowing,
    requestRepeat,
    submitQuizAnswer,
    openActivePushedQuiz,
    sendSignalMessage,
    subscribeSignal,
    toggleRaiseHand,
    grantStudentMic,
    revokeStudentMic,
    raiseLiveDoubt,
    resolveLiveDoubt,
    broadcastActiveSection,
    publishPageContent,
    getSyncedPageContent,
    clearError: () => setErrorMessage(null),
  };
}
