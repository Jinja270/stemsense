"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ClassroomConnectionStatus } from "@/components/ClassroomModal";
import type { QuizQuestionItem } from "@/components/StudyDialogs";
import {
  type ClassroomSocketHandle,
  type ClientWsMessage,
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
  sanitizeRoomCode,
  statesEqual,
} from "@/lib/classroomSync";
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

interface UseClassroomSyncOptions {
  lang: LanguageCode;
  studyLang: StudyLanguageCode;
  pageContext: string;
  hasReadablePage: boolean;
  teacherSnapshot: SyncStatePayload;
  onApplyTeacherState: (state: RoomState) => void;
  onOpenPushedQuiz: (quiz: PushedQuiz) => void;
  onPageContentSynced?: (snapshot: SyncedPageContent) => void;
  onNotice?: (message: string) => void;
  onRoomEnded?: () => void;
}

export function useClassroomSync({
  lang,
  studyLang,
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
  const roleRef = useRef<RoomRole | null>(null);
  const langRef = useRef<LanguageCode>(lang);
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

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);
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
  }, []);

  const resetRoomState = useCallback(() => {
    disconnectSocket();
    setRole(null);
    roleRef.current = null;
    setRoomCode(null);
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
  }, [disconnectSocket]);

  // Clean up socket on unmount
  useEffect(() => {
    return () => {
      disconnectSocket();
    };
  }, [disconnectSocket]);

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
        resetRoomState();
        const notice = isHi
          ? "शिक्षक ने कक्षा समाप्त कर दी।"
          : "The teacher ended the classroom room.";
        onNoticeRef.current?.(notice);
        onRoomEndedRef.current?.();
        return;
      }
      switch (msg.type) {
        case "state_sync": {
          setTally((prev) => ({ ...prev, student_count: msg.student_count }));
          if (msg.peer_id) setMyPeerId(msg.peer_id);
          if (msg.session_id) setSessionId(msg.session_id);
          if (Array.isArray(msg.participants)) setParticipants(msg.participants);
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
            const desc = describeRoomStateChange(
              lastAppliedStateRef.current,
              msg.state,
              curLang
            );
            lastAppliedStateRef.current = msg.state;
            bufferedStateRef.current = null;
            setStudentHasBufferedUpdate(false);
            onApplyTeacherStateRef.current(msg.state);
            if (desc) {
              setStudentLiveAnnouncement(desc);
            }
          } else {
            bufferedStateRef.current = msg.state;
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
              setStudentLiveAnnouncement(
                isHi
                  ? "शिक्षक ने नई प्रश्नोत्तरी भेजी।"
                  : "New quiz pushed by teacher."
              );
              onOpenPushedQuizRef.current(msg.quiz);
            } else {
              bufferedQuizRef.current = msg.quiz;
              setStudentHasBufferedUpdate(true);
            }
          }
          break;
        }
        case "tally_update": {
          setTally({
            student_count: msg.student_count,
            repeat_requests: msg.repeat_requests,
            quiz_answered_count: msg.quiz_answered_count,
            quiz_correct_count: msg.quiz_correct_count,
          });
          break;
        }
        case "room_ended": {
          resetRoomState();
          const notice = isHi
            ? "शिक्षक ने कक्षा समाप्त कर दी।"
            : "The teacher ended the classroom room.";
          onNoticeRef.current?.(notice);
          break;
        }
        case "error": {
          setErrorMessage(msg.message);
          break;
        }
        case "welcome": {
          setMyPeerId(msg.peer_id);
          setSessionId(msg.session_id);
          setParticipants(Array.isArray(msg.participants) ? msg.participants : []);
          setLiveDoubts(Array.isArray(msg.live_doubts) ? msg.live_doubts : []);
          break;
        }
        case "participants_update": {
          setParticipants(Array.isArray(msg.participants) ? msg.participants : []);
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
          setLiveDoubts((prev) =>
            prev.map((d) =>
              d.id === msg.doubt_id
                ? msg.doubt ?? { ...d, status: "answered", reply_text: msg.reply_text ?? d.reply_text }
                : d
            )
          );
          if (roleRef.current === "student") {
            setStudentLiveAnnouncement(
              isHi ? "शिक्षक ने आपके प्रश्न का उत्तर दिया।" : "Teacher answered a live doubt."
            );
          }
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
    [resetRoomState, recordSyncedPageSnapshot]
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
      socketRef.current = connectClassroomSocket(code, nextRole, token ?? null, {
        onStatusChange: (status) => {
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
            resetRoomState();
            const notice = isHi
              ? "शिक्षक ने कक्षा समाप्त कर दी।"
              : "The teacher ended the classroom room.";
            onNoticeRef.current?.(notice);
            onRoomEndedRef.current?.();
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
      setActiveClassId(options?.classId ?? null);
      setLanEnabled(created.lan_enabled);
      setJoinUrl(buildLocalJoinUrl(created.code, created.join_url));
      setTally({
        student_count: created.student_count,
        repeat_requests: created.repeat_requests,
        quiz_answered_count: created.quiz_answered_count,
        quiz_correct_count: created.quiz_correct_count,
      });
      setActivePushedQuiz(created.state.pushed_quiz ?? null);
      openSocket(created.code, "teacher", created.teacher_token, options?.serverBaseUrl);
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
      return null;
    } finally {
      setIsBusy(false);
    }
  }, [openSocket]);

  const joinRoomAsStudent = useCallback(
    async (
      rawCode: string,
      serverBaseUrl?: string | null,
      identity?: { studentId?: string | null; displayName?: string | null }
    ) => {
      const code = sanitizeRoomCode(rawCode);
      const isHi = langRef.current === "hi";
      if (!isValidRoomCode(code)) {
        setErrorMessage(
          isHi
            ? "कृपया 4 अंकों का मान्य कमरा कोड दर्ज करें।"
            : "Please enter a valid 4-digit room code."
        );
        return false;
      }
      setIsBusy(true);
      setErrorMessage(null);
      try {
        const status = await getRoomStatus(code, serverBaseUrl);
        roomEndedNotifiedRef.current = false;
        setRole("student");
        roleRef.current = "student";
        setRoomCode(status.code);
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
        setActiveBlockId(status.state.active_block_id ?? null);
        setActiveSectionTitle(status.state.active_section_title ?? null);
        lastAppliedStateRef.current = status.state;
        onApplyTeacherStateRef.current(status.state);
        setModalOpen(false);
        openSocket(status.code, "student", null, serverBaseUrl, identity);
        const joinedMsg = isHi
          ? `कमरा ${status.code} से जुड़ गए। शिक्षक का अनुसरण चालू है।`
          : `Joined room ${status.code}. Following teacher.`;
        setStudentLiveAnnouncement(joinedMsg);
        onNoticeRef.current?.(joinedMsg);
        return true;
      } catch (err) {
        const msg =
          err instanceof RoomApiError && err.status === 404
            ? isHi
              ? `कमरा ${code} नहीं मिला या समाप्त हो चुका है।`
              : `Room ${code} was not found or has ended.`
            : err instanceof RoomApiError
              ? err.message
              : isHi
                ? "कमरे से जुड़ नहीं सके। कृपया कोड और कनेक्शन जाँचें।"
                : "Could not join room. Check the code and connection.";
        setErrorMessage(msg);
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [openSocket]
  );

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
    void joinRoomAsStudent(code);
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
      socketRef.current.send({ type: "sync_state", payload: teacherSnapshot });
    }, 180);
    return () => {
      if (broadcastTimerRef.current !== null) {
        window.clearTimeout(broadcastTimerRef.current);
        broadcastTimerRef.current = null;
      }
    };
  }, [role, connectionStatus, teacherSnapshot]);

  const pushQuizToClass = useCallback(async () => {
    if (roleRef.current !== "teacher" || !socketRef.current) return;
    const isHi = langRef.current === "hi";
    if (!hasReadablePage || !pageContext.trim()) {
      setErrorMessage(
        isHi
          ? "क्विज़ भेजने के लिए पहले रीडर में कोई अध्याय पृष्ठ खोलें।"
          : "Open a chapter page in the Reader before pushing a quiz."
      );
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
      const sent = socketRef.current.send({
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
      setTally((prev) => ({
        ...prev,
        quiz_answered_count: 0,
        quiz_correct_count: 0,
      }));
      onNoticeRef.current?.(
        isHi ? "प्रश्नोत्तरी कक्षा को भेजी गई।" : "Quiz pushed to the class."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error && !err.message.startsWith("HTTP ")
          ? err.message
          : isHi
            ? "प्रश्नोत्तरी बनाई या भेजी नहीं जा सकी।"
            : "Could not generate or push quiz right now."
      );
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
    const sent = socketRef.current.send({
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
      setTally((prev) => ({ ...prev, quiz_answered_count: 0, quiz_correct_count: 0 }));
      onNoticeRef.current?.(
        isHi ? `प्रश्नोत्तरी "${quiz.title}" कक्षा को भेजी गई।` : `Pushed "${quiz.title}" to the class.`
      );
    }
    return sent;
  }, []);

  const clearRepeatRequests = useCallback(() => {
    if (roleRef.current !== "teacher") return;
    socketRef.current?.send({ type: "clear_repeat_pings" });
    setTally((prev) => ({ ...prev, repeat_requests: 0 }));
  }, []);

  const endRoom = useCallback(() => {
    roomEndedNotifiedRef.current = true;
    if (roleRef.current === "teacher") {
      socketRef.current?.send({ type: "end_room" });
    }
    resetRoomState();
    setModalOpen(false);
    onNoticeRef.current?.(
      langRef.current === "hi" ? "कक्षा कमरा समाप्त हो गया।" : "Classroom room ended."
    );
    onRoomEndedRef.current?.();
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
      setStudentLiveAnnouncement("");
    } else {
      setStudentFollowing(true);
      studentFollowingRef.current = true;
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
    if (roleRef.current !== "teacher" || !socketRef.current) return;
    socketRef.current.send({ type: "grant_mic", target_peer_id: targetPeerId });
  }, []);

  const revokeStudentMic = useCallback((targetPeerId: string) => {
    if (roleRef.current !== "teacher" || !socketRef.current) return;
    socketRef.current.send({ type: "revoke_mic", target_peer_id: targetPeerId });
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
    if (roleRef.current !== "teacher" || !socketRef.current) return false;
    return socketRef.current.send({
      type: "resolve_live_doubt",
      doubt_id: doubtId,
      reply_text: replyText ?? null,
    });
  }, []);

  const broadcastActiveSection = useCallback((blockId: string | null, sectionTitle: string | null, figureId?: string | null) => {
    setActiveBlockId(blockId);
    setActiveSectionTitle(sectionTitle);
    if (roleRef.current !== "teacher" || !socketRef.current) return false;
    const patch: SyncStatePayload = {
      ...teacherSnapshotRef.current,
      active_block_id: blockId,
      active_section_title: sectionTitle,
      ...(figureId !== undefined ? { active_figure_id: figureId } : {}),
    };
    lastSentStateRef.current = patch;
    return socketRef.current.send({ type: "sync_state", payload: patch });
  }, []);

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
    if (roleRef.current !== "teacher" || !socketRef.current) return false;
    if (lastPublishedPageSigRef.current === sig) return true;
    const sent = socketRef.current.send({
      type: "sync_page_content",
      payload: sanitized,
    } as unknown as ClientWsMessage);
    if (sent) {
      lastPublishedPageSigRef.current = sig;
    }
    return sent;
  }, []);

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
