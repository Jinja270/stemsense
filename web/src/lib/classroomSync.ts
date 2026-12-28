"use client";

import type { LiveDoubtItem } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

export type RoomRole = "teacher" | "student";

export interface ParticipantInfo {
  peer_id: string;
  role: RoomRole;
  student_id: string | null;
  display_name: string | null;
  hand_raised: boolean;
  mic_allowed: boolean;
  mic_on: boolean;
  speaking: boolean;
  joined_at: string;
}

export interface PushedQuizQuestion {
  id?: string;
  question: string;
  options: string[];
  correct_index: number | null;
  explanation?: string;
  points?: number;
}

export interface PushedQuiz {
  id: string;
  question: string;
  options: string[];
  correct_index: number | null;
  explanation: string;
  pushed_at: string;
  title?: string;
  time_limit_sec?: number | null;
  class_id?: string | null;
  custom_quiz_id?: string | null;
  questions?: PushedQuizQuestion[];
}

export interface RoomState {
  doc_id: string | null;
  page: number | null;
  active_figure_id: string | null;
  active_block_id?: string | null;
  active_section_title?: string | null;
  tour_step: number | null;
  math_equation_id: string | null;
  math_node_path: string | (string | number)[] | null;
  pushed_quiz: PushedQuiz | null;
  updated_at: string;
}

export interface RoomTally {
  student_count: number;
  repeat_requests: number;
  quiz_answered_count: number;
  quiz_correct_count: number;
}

export interface CreateRoomResponse extends RoomTally {
  code: string;
  teacher_token: string;
  lan_ip: string;
  lan_enabled: boolean;
  join_url: string;
  state: RoomState;
  created_at: string;
  updated_at: string;
}

export interface RoomStatusResponse extends RoomTally {
  code: string;
  state: RoomState;
  created_at: string;
  updated_at: string;
}

export type SyncStatePayload = Partial<Omit<RoomState, "updated_at">>;

export type PushQuizPayload = {
  id?: string;
  question: string;
  options: string[];
  correct_index?: number | null;
  explanation?: string;
  title?: string;
  time_limit_sec?: number | null;
  class_id?: string | null;
  custom_quiz_id?: string | null;
  questions?: PushedQuizQuestion[];
};

export type ServerWsMessage =
  | {
      type: "state_sync";
      code: string;
      state: RoomState;
      student_count: number;
      updated_at: string;
      peer_id?: string;
      role?: RoomRole;
      session_id?: string;
      participants?: ParticipantInfo[];
      live_doubts?: LiveDoubtItem[];
    }
  | {
      type: "state_ack";
      code: string;
      state: RoomState;
      student_count: number;
      updated_at: string;
    }
  | {
      type: "quiz_pushed";
      code: string;
      quiz: PushedQuiz;
      updated_at: string;
    }
  | {
      type: "tally_update";
      code: string;
      student_count: number;
      repeat_requests: number;
      quiz_answered_count: number;
      quiz_correct_count: number;
      updated_at: string;
    }
  | {
      type: "ack";
      event: "ping_repeat" | "quiz_answer";
      code: string;
      duplicate?: boolean;
    }
  | {
      type: "room_ended";
      code: string;
      message: string;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "welcome";
      peer_id: string;
      role: RoomRole;
      session_id: string;
      participants: ParticipantInfo[];
      live_doubts: LiveDoubtItem[];
    }
  | {
      type: "participants_update";
      participants: ParticipantInfo[];
    }
  | {
      type: "rtc_offer";
      from_peer_id: string;
      target_peer_id?: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc_answer";
      from_peer_id: string;
      target_peer_id?: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc_ice";
      from_peer_id: string;
      target_peer_id?: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: "live_doubt_raised";
      doubt: LiveDoubtItem;
    }
  | {
      type: "live_doubt_ack";
      doubt: LiveDoubtItem;
    }
  | {
      type: "live_doubt_resolved";
      doubt_id: string;
      doubt: LiveDoubtItem | null;
      reply_text?: string | null;
    }
  | {
      type: "pong";
    };

export type ClientWsMessage =
  | { type: "sync_state"; payload: SyncStatePayload }
  | { type: "push_quiz"; quiz: PushQuizPayload }
  | { type: "clear_repeat_pings" }
  | { type: "end_room" }
  | { type: "ping_repeat" }
  | { type: "quiz_answer"; correct: boolean; quiz_id?: string }
  | { type: "rtc_offer"; target_peer_id: string; sdp: RTCSessionDescriptionInit }
  | { type: "rtc_answer"; target_peer_id: string; sdp: RTCSessionDescriptionInit }
  | { type: "rtc_ice"; target_peer_id: string; candidate: RTCIceCandidateInit }
  | { type: "audio_state"; mic_on: boolean; speaking?: boolean }
  | { type: "raise_hand" }
  | { type: "lower_hand" }
  | { type: "grant_mic"; target_peer_id: string }
  | { type: "revoke_mic"; target_peer_id: string }
  | {
      type: "raise_live_doubt";
      question_text: string;
      ai_attempt?: string | null;
      doc_id?: string | null;
      page_number?: number | null;
      block_id?: string | null;
      region_label?: string | null;
    }
  | { type: "resolve_live_doubt"; doubt_id: string; reply_text?: string | null }
  | { type: "ping" };

export class RoomApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "RoomApiError";
    this.status = status;
  }
}

export const TERMINAL_WS_CLOSE_CODES = new Set<number>([1000, 4400, 4403, 4404]);

export function sanitizeRoomCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 4);
}

export function isValidRoomCode(code: string): boolean {
  return /^\d{4}$/.test(code);
}

export function normalizeServerBaseUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function getBackendHttpBase(serverBaseUrl?: string | null): string {
  const override = normalizeServerBaseUrl(serverBaseUrl);
  if (override) return override;
  if (typeof window === "undefined") {
    return "http://127.0.0.1:8000";
  }
  const protocol = window.location.protocol === "https:" ? "https:" : "http:";
  const hostname = window.location.hostname || "127.0.0.1";
  return `${protocol}//${hostname}:8000`;
}

export function buildRoomWsUrl(
  code: string,
  role: RoomRole,
  teacherToken?: string | null,
  serverBaseUrl?: string | null,
  identity?: { studentId?: string | null; displayName?: string | null }
): string {
  const override = normalizeServerBaseUrl(serverBaseUrl);
  const params = new URLSearchParams({ role });
  if (role === "teacher" && teacherToken) {
    params.set("token", teacherToken);
  }
  if (identity?.studentId) {
    params.set("student_id", identity.studentId);
  }
  if (identity?.displayName) {
    params.set("display_name", identity.displayName);
  }
  if (override) {
    const wsOverride = override.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    return `${wsOverride}/ws/rooms/${encodeURIComponent(code)}?${params.toString()}`;
  }
  const wsProto =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "wss:"
      : "ws:";
  const hostname =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "127.0.0.1";
  return `${wsProto}//${hostname}:8000/ws/rooms/${encodeURIComponent(code)}?${params.toString()}`;
}

export function buildLocalJoinUrl(code: string, fallbackJoinUrl?: string): string {
  if (typeof window !== "undefined") {
    const hostname = window.location.hostname;
    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
    }
    if (fallbackJoinUrl) {
      return fallbackJoinUrl;
    }
    return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
  }
  return fallbackJoinUrl || `http://127.0.0.1:3000/?room=${encodeURIComponent(code)}`;
}

export async function createRoom(options?: {
  classId?: string | null;
  serverBaseUrl?: string | null;
}): Promise<CreateRoomResponse> {
  const body: { origin_host?: string; class_id?: string } = {};
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    // Pass LAN host when accessed over LAN; omit on localhost so backend returns detected LAN IP if enabled
    if (host && host !== "localhost" && host !== "127.0.0.1") {
      body.origin_host = host;
    }
  }
  if (options?.classId) {
    body.class_id = options.classId;
  }
  const override = normalizeServerBaseUrl(options?.serverBaseUrl);
  const endpoint = override ? `${override}/api/rooms` : "/api/rooms";
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = "";
    try {
      const data = (await res.json()) as { detail?: string };
      detail = data?.detail || "";
    } catch {
      // ignore non-JSON error
    }
    throw new RoomApiError(
      res.status,
      detail ||
        (res.status === 503
          ? "Maximum classroom room capacity reached. Please try again later."
          : `Could not create room (HTTP ${res.status}).`)
    );
  }
  return (await res.json()) as CreateRoomResponse;
}

export async function getRoomStatus(
  code: string,
  serverBaseUrl?: string | null
): Promise<RoomStatusResponse> {
  const clean = sanitizeRoomCode(code);
  const override = normalizeServerBaseUrl(serverBaseUrl);
  const endpoint = override
    ? `${override}/api/rooms/${encodeURIComponent(clean)}`
    : `/api/rooms/${encodeURIComponent(clean)}`;
  const res = await fetch(endpoint, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try {
      const data = (await res.json()) as { detail?: string };
      detail = data?.detail || "";
    } catch {
      // ignore non-JSON error
    }
    throw new RoomApiError(
      res.status,
      detail ||
        (res.status === 404
          ? "Room not found or has ended."
          : `Could not reach room (HTTP ${res.status}).`)
    );
  }
  return (await res.json()) as RoomStatusResponse;
}

export function normalizeNodePath(
  raw: string | (string | number)[] | null | undefined
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return raw || null;
  if (Array.isArray(raw) && raw.length > 0) {
    return String(raw[raw.length - 1]);
  }
  return null;
}

export function statesEqual(a: SyncStatePayload, b: SyncStatePayload): boolean {
  return (
    (a.doc_id ?? null) === (b.doc_id ?? null) &&
    (a.page ?? null) === (b.page ?? null) &&
    (a.active_figure_id ?? null) === (b.active_figure_id ?? null) &&
    (a.active_block_id ?? null) === (b.active_block_id ?? null) &&
    (a.active_section_title ?? null) === (b.active_section_title ?? null) &&
    (a.tour_step ?? null) === (b.tour_step ?? null) &&
    (a.math_equation_id ?? null) === (b.math_equation_id ?? null) &&
    normalizeNodePath(a.math_node_path) === normalizeNodePath(b.math_node_path)
  );
}

export function describeRoomStateChange(
  prev: RoomState | null,
  next: RoomState,
  lang: LanguageCode
): string | null {
  const isHi = lang === "hi";
  const parts: string[] = [];

  if (!prev || prev.doc_id !== next.doc_id) {
    if (next.doc_id) {
      const label = next.doc_id.replace(/^(sample|library):/, "");
      parts.push(isHi ? `पाठ ${label}` : `chapter ${label}`);
    }
  }
  if (!prev || prev.page !== next.page) {
    if (typeof next.page === "number") {
      parts.push(isHi ? `पृष्ठ ${next.page}` : `page ${next.page}`);
    }
  }
  if (
    prev &&
    prev.tour_step !== next.tour_step &&
    typeof next.tour_step === "number" &&
    next.tour_step >= 0
  ) {
    parts.push(
      isHi ? `निर्देशित भ्रमण चरण ${next.tour_step + 1}` : `guided tour step ${next.tour_step + 1}`
    );
  } else if (prev && prev.active_figure_id !== next.active_figure_id && next.active_figure_id) {
    parts.push(isHi ? "चित्र पर केंद्रित" : "focused diagram");
  }
  if (
    prev &&
    (prev.math_equation_id !== next.math_equation_id ||
      normalizeNodePath(prev.math_node_path) !== normalizeNodePath(next.math_node_path))
  ) {
    if (next.math_equation_id) {
      parts.push(isHi ? "समीकरण अन्वेषण अद्यतन" : "equation view updated");
    }
  }
  if (
    next.pushed_quiz &&
    (!prev?.pushed_quiz || prev.pushed_quiz.id !== next.pushed_quiz.id)
  ) {
    parts.push(isHi ? "शिक्षक ने प्रश्नोत्तरी भेजी" : "new teacher quiz received");
  }

  if (parts.length === 0) return null;
  return isHi
    ? `शिक्षक सिंक: ${parts.join(", ")}।`
    : `Synced with teacher: ${parts.join(", ")}.`;
}

export interface ClassroomSocketHandlers {
  onOpen?: () => void;
  onMessage: (msg: ServerWsMessage) => void;
  onStatusChange?: (status: "connecting" | "open" | "reconnecting" | "closed") => void;
  onTerminalClose?: (code: number, reason: string) => void;
}

export interface ClassroomSocketHandle {
  send: (msg: ClientWsMessage) => boolean;
  close: () => void;
}

export function connectClassroomSocket(
  code: string,
  role: RoomRole,
  teacherToken: string | null | undefined,
  handlers: ClassroomSocketHandlers,
  serverBaseUrl?: string | null,
  identity?: { studentId?: string | null; displayName?: string | null }
): ClassroomSocketHandle {
  let disposed = false;
  let ws: WebSocket | null = null;
  let retryAttempt = 0;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const openSocket = () => {
    if (disposed || typeof window === "undefined") return;
    handlers.onStatusChange?.(retryAttempt === 0 ? "connecting" : "reconnecting");
    const url = buildRoomWsUrl(code, role, teacherToken, serverBaseUrl, identity);
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.onopen = () => {
      if (disposed || ws !== socket) return;
      retryAttempt = 0;
      handlers.onStatusChange?.("open");
      handlers.onOpen?.();
      pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ type: "ping" }));
          } catch {
            // ignore transient send error
          }
        }
      }, 25000);
    };

    socket.onmessage = (event) => {
      if (disposed || ws !== socket) return;
      if (typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        if (parsed && typeof parsed.type === "string") {
          handlers.onMessage(parsed);
        }
      } catch {
        // ignore malformed frames
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect / terminal cleanup
    };

    socket.onclose = (event) => {
      if (ws === socket) {
        ws = null;
      }
      clearTimers();
      if (disposed) return;
      if (TERMINAL_WS_CLOSE_CODES.has(event.code)) {
        handlers.onStatusChange?.("closed");
        handlers.onTerminalClose?.(event.code, event.reason || "");
        return;
      }
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (disposed) return;
    retryAttempt += 1;
    if (retryAttempt > 6) {
      handlers.onStatusChange?.("closed");
      return;
    }
    const delay = Math.min(8000, 600 * Math.pow(1.6, retryAttempt - 1));
    handlers.onStatusChange?.("reconnecting");
    reconnectTimer = window.setTimeout(openSocket, delay);
  };

  openSocket();

  return {
    send(msg: ClientWsMessage): boolean {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(JSON.stringify(msg));
        return true;
      } catch {
        return false;
      }
    },
    close() {
      disposed = true;
      clearTimers();
      if (ws) {
        try {
          ws.close(1000, "Client left");
        } catch {
          // ignore close errors
        }
        ws = null;
      }
      handlers.onStatusChange?.("closed");
    },
  };
}
