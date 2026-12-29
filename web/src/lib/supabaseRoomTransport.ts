"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import type {
  ClientWsMessage,
  ParticipantInfo,
  PushedQuiz,
  RoomRole,
  RoomState,
  ServerWsMessage,
} from "@/lib/classroomSync";
import type { LiveDoubtItem } from "@/lib/lmsClient";
import { getSupabaseClient } from "@/lib/supabaseClient";

export interface ClassroomSocketHandle {
  send: (msg: Record<string, unknown>) => void;
  close: () => void;
}

export interface SupabaseRoomTransportIdentity {
  peerId?: string | null;
  studentId?: string | null;
  displayName?: string | null;
}

export interface SupabaseRoomTransportHandlers {
  onOpen?: () => void;
  onMessage: (msg: ServerWsMessage) => void;
  onStatusChange?: (status: "connecting" | "open" | "reconnecting" | "closed") => void;
  onTerminalClose?: (code: number, reason: string) => void;
  /** Teacher-only callback fired when a remote peer asks for the latest state/page snapshot. */
  onRequestSync?: (fromPeerId: string) => void;
}

export interface SupabaseRoomTransportHandle extends ClassroomSocketHandle {
  peerId: string;
  getParticipants: () => ParticipantInfo[];
  sendMessage: (msg: ClientWsMessage | Record<string, unknown>) => boolean;
  closeAfterFlush: (finalMessage?: Record<string, unknown>, flushMs?: number) => Promise<void>;
}

interface BroadcastEnvelope {
  from_peer_id: string;
  from_role: RoomRole;
  target_peer_id?: string | null;
  message: Record<string, unknown>;
}

const EMPTY_ROOM_STATE: RoomState = {
  doc_id: null,
  page: null,
  active_figure_id: null,
  active_block_id: null,
  active_section_title: null,
  tour_step: null,
  math_equation_id: null,
  math_node_path: null,
  pushed_quiz: null,
  updated_at: new Date(0).toISOString(),
};

function generatePeerId(role: RoomRole): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `sb-${role}-${rand}`;
}

function stripBase64Safe(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.trimStart().toLowerCase().startsWith("data:image/") ? "" : value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripBase64Safe(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const kl = k.toLowerCase();
    if (kl === "image_base64" || kl === "base64" || kl === "png_base64" || kl.endsWith("_base64")) {
      continue;
    }
    out[k] = stripBase64Safe(v, depth + 1);
  }
  return out;
}

const MAX_BROADCAST_SNAPSHOT_BYTES = 90_000;
const textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

function utf8ByteLength(str: string): number {
  if (textEncoder) return textEncoder.encode(str).byteLength;
  return str.length * 2;
}

function capText(value: unknown, maxLen: number): unknown {
  if (typeof value !== "string") return value;
  if (value.length <= maxLen) return value;
  return `${value.slice(0, Math.max(0, maxLen - 1))}…`;
}

function capSnapshotPayload(snapshot: unknown, maxBytes = MAX_BROADCAST_SNAPSHOT_BYTES): unknown {
  const cleaned = stripBase64Safe(snapshot);
  if (!cleaned || typeof cleaned !== "object" || Array.isArray(cleaned)) return cleaned;
  if (utf8ByteLength(JSON.stringify(cleaned)) <= maxBytes) return cleaned;

  const copy = { ...(cleaned as Record<string, unknown>) };
  const rawBlocks = Array.isArray(copy.blocks) ? copy.blocks : [];

  // Stage 1: drop heavy optional crop blobs from blocks.
  let blocks = rawBlocks.map((b) => {
    if (!b || typeof b !== "object" || Array.isArray(b)) return b;
    const rec = { ...(b as Record<string, unknown>) };
    delete rec.source_crop;
    return rec;
  });
  copy.blocks = blocks;
  if (utf8ByteLength(JSON.stringify(copy)) <= maxBytes) return copy;

  // Stage 2: progressively truncate block text fields and narrations.
  for (const limit of [1200, 600, 300, 160]) {
    blocks = blocks.map((b) => {
      if (!b || typeof b !== "object" || Array.isArray(b)) return b;
      const rec = { ...(b as Record<string, unknown>) };
      rec.text_en = capText(rec.text_en, limit);
      rec.text_hi = capText(rec.text_hi, limit);
      rec.explanation = capText(rec.explanation, Math.floor(limit / 2));
      rec.diagram_summary = capText(rec.diagram_summary, Math.floor(limit / 2));
      if (limit <= 300) {
        delete rec.diagram;
        delete rec.verification;
      }
      return rec;
    });
    copy.blocks = blocks;
    if (copy.narrations && typeof copy.narrations === "object" && !Array.isArray(copy.narrations)) {
      if (limit <= 300) {
        delete copy.narrations;
      } else {
        const nextNarr: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(copy.narrations as Record<string, unknown>)) {
          if (v && typeof v === "object" && !Array.isArray(v)) {
            const nr = v as Record<string, unknown>;
            nextNarr[k] = {
              narration: capText(nr.narration, Math.floor(limit / 2)),
              ...(nr.key_concept ? { key_concept: capText(nr.key_concept, 200) } : {}),
            };
          }
        }
        copy.narrations = nextNarr;
      }
    }
    if (utf8ByteLength(JSON.stringify(copy)) <= maxBytes) return copy;
  }

  // Stage 3: trim trailing blocks until serialized frame fits within maxBytes.
  delete copy.narrations;
  while (blocks.length > 0 && utf8ByteLength(JSON.stringify({ ...copy, blocks })) > maxBytes) {
    blocks = blocks.slice(0, blocks.length - 1);
  }
  copy.blocks = blocks;
  return copy;
}

/**
 * Connect to a live classroom room over Supabase Realtime Broadcast + Presence.
 * Enables cross-network Teacher ↔ Student classrooms when direct localhost/LAN
 * WebSockets are unreachable.
 */
export function connectSupabaseRoomTransport(
  code: string,
  role: RoomRole,
  identity: SupabaseRoomTransportIdentity | undefined,
  handlers: SupabaseRoomTransportHandlers
): SupabaseRoomTransportHandle {
  const client = getSupabaseClient();
  const peerId = identity?.peerId || generatePeerId(role);
  const nowIso = new Date().toISOString();

  if (!client) {
    handlers.onStatusChange?.("closed");
    return {
      peerId,
      getParticipants: () => [],
      send: () => {
        // noop when Supabase is unavailable
      },
      sendMessage: () => false,
      close: () => {
        handlers.onStatusChange?.("closed");
      },
      closeAfterFlush: async () => {
        handlers.onStatusChange?.("closed");
      },
    };
  }

  let disposed = false;
  let subscribed = false;
  let currentParticipants: ParticipantInfo[] = [];
  let roomState: RoomState = { ...EMPTY_ROOM_STATE, updated_at: nowIso };
  let repeatRequests = 0;
  let quizAnsweredCount = 0;
  let quizCorrectCount = 0;
  const repeatPeers = new Set<string>();
  const quizPeers = new Set<string>();
  const participantOverrides = new Map<
    string,
    Partial<Pick<ParticipantInfo, "hand_raised" | "mic_allowed" | "mic_on" | "speaking">>
  >();

  let myPresence: ParticipantInfo = {
    peer_id: peerId,
    role,
    student_id: identity?.studentId ?? null,
    display_name:
      identity?.displayName || (role === "teacher" ? "Teacher" : "Student"),
    hand_raised: false,
    mic_allowed: role === "teacher",
    mic_on: false,
    speaking: false,
    joined_at: nowIso,
  };

  const getStudentCount = () =>
    currentParticipants.filter((p) => p.role === "student").length;

  const emitTally = () => {
    handlers.onMessage({
      type: "tally_update",
      code,
      student_count: getStudentCount(),
      repeat_requests: repeatRequests,
      quiz_answered_count: quizAnsweredCount,
      quiz_correct_count: quizCorrectCount,
      updated_at: new Date().toISOString(),
    });
  };

  const buildParticipantsFromPresence = (ch: RealtimeChannel): ParticipantInfo[] => {
    const raw = ch.presenceState<Record<string, unknown>>();
    const activePeerIds = new Set<string>([peerId]);
    const byId = new Map<string, ParticipantInfo>();
    for (const [key, metas] of Object.entries(raw)) {
      const meta = Array.isArray(metas) && metas.length > 0 ? metas[metas.length - 1] : null;
      if (!meta || typeof meta !== "object") continue;
      const pid = String(meta.peer_id || key);
      activePeerIds.add(pid);
      const override = participantOverrides.get(pid);
      byId.set(pid, {
        peer_id: pid,
        role: meta.role === "teacher" ? "teacher" : "student",
        student_id: typeof meta.student_id === "string" ? meta.student_id : null,
        display_name: typeof meta.display_name === "string" ? meta.display_name : null,
        hand_raised: override?.hand_raised ?? Boolean(meta.hand_raised),
        mic_allowed: override?.mic_allowed ?? Boolean(meta.mic_allowed),
        mic_on: override?.mic_on ?? Boolean(meta.mic_on),
        speaking: override?.speaking ?? Boolean(meta.speaking),
        joined_at: typeof meta.joined_at === "string" ? meta.joined_at : nowIso,
      });
    }
    for (const overridePeerId of Array.from(participantOverrides.keys())) {
      if (!activePeerIds.has(overridePeerId)) {
        participantOverrides.delete(overridePeerId);
      }
    }
    if (!byId.has(peerId)) {
      byId.set(peerId, myPresence);
    }
    return Array.from(byId.values());
  };

  const updatePresenceState = (
    channel: RealtimeChannel,
    patch: Partial<Pick<ParticipantInfo, "hand_raised" | "mic_allowed" | "mic_on" | "speaking">>
  ) => {
    myPresence = { ...myPresence, ...patch };
    if (subscribed && !disposed) {
      void channel.track(myPresence).catch(() => {
        // ignore transient track failure
      });
    }
  };

  const emitParticipants = (channel: RealtimeChannel) => {
    currentParticipants = buildParticipantsFromPresence(channel);
    handlers.onMessage({
      type: "participants_update",
      participants: currentParticipants,
    });
    emitTally();
  };

  const applyOverrideAndEmit = (
    channel: RealtimeChannel,
    targetId: string,
    patch: Partial<Pick<ParticipantInfo, "hand_raised" | "mic_allowed" | "mic_on" | "speaking">>
  ) => {
    const prev = participantOverrides.get(targetId) || {};
    participantOverrides.set(targetId, { ...prev, ...patch });
    emitParticipants(channel);
  };

  handlers.onStatusChange?.("connecting");

  const channel = client.channel(`stemsense-room:${code}`, {
    config: {
      broadcast: { self: false, ack: false },
      presence: { key: peerId },
    },
  });

  const sendEnvelopeAsync = async (
    message: Record<string, unknown>,
    targetPeerId?: string | null
  ): Promise<boolean> => {
    if (disposed || !subscribed) return false;
    const envelope: BroadcastEnvelope = {
      from_peer_id: peerId,
      from_role: role,
      ...(targetPeerId ? { target_peer_id: targetPeerId } : {}),
      message,
    };
    try {
      await channel.send({
        type: "broadcast",
        event: "room_msg",
        payload: envelope,
      });
      return true;
    } catch {
      return false;
    }
  };

  const sendEnvelope = (
    message: Record<string, unknown>,
    targetPeerId?: string | null
  ): boolean => {
    if (disposed || !subscribed) return false;
    void sendEnvelopeAsync(message, targetPeerId);
    return true;
  };

  channel.on("presence", { event: "sync" }, () => {
    if (disposed) return;
    emitParticipants(channel);
  });

  channel.on("broadcast", { event: "room_msg" }, (packet) => {
    if (disposed) return;
    const env = packet?.payload as BroadcastEnvelope | undefined;
    if (!env || typeof env !== "object" || !env.message || typeof env.message !== "object") {
      return;
    }
    if (env.from_peer_id === peerId) return;
    if (env.target_peer_id && env.target_peer_id !== peerId) return;

    const msg = env.message;
    const msgType = String(msg.type || "");
    const updatedAt = new Date().toISOString();

    switch (msgType) {
      case "request_sync": {
        if (role === "teacher") {
          handlers.onRequestSync?.(env.from_peer_id);
        }
        break;
      }
      case "sync_state": {
        if (env.from_role !== "teacher") return;
        const patch = (msg.payload || msg.state || {}) as Partial<RoomState>;
        roomState = { ...roomState, ...patch, updated_at: updatedAt };
        if (role === "student") {
          handlers.onMessage({
            type: "state_sync",
            code,
            state: roomState,
            student_count: getStudentCount(),
            updated_at: updatedAt,
            participants: currentParticipants,
          });
        }
        break;
      }
      case "state_sync": {
        if (env.from_role !== "teacher") return;
        const nextState = (msg.state || msg.payload || {}) as Partial<RoomState>;
        roomState = { ...roomState, ...nextState, updated_at: updatedAt };
        if (role === "student") {
          const snapshot = msg.page_snapshot ? stripBase64Safe(msg.page_snapshot) : undefined;
          handlers.onMessage({
            type: "state_sync",
            code,
            state: roomState,
            student_count:
              typeof msg.student_count === "number" ? msg.student_count : getStudentCount(),
            updated_at: updatedAt,
            participants: currentParticipants,
            ...(snapshot ? { page_snapshot: snapshot } : {}),
          } as ServerWsMessage);
        }
        break;
      }
      case "sync_page_content":
      case "page_snapshot": {
        if (env.from_role !== "teacher") return;
        const rawSnapshot = msg.snapshot ?? msg.payload;
        if (rawSnapshot && typeof rawSnapshot === "object") {
          const snapshot = stripBase64Safe(rawSnapshot);
          handlers.onMessage({
            type: "page_snapshot",
            snapshot,
          } as unknown as ServerWsMessage);
        }
        break;
      }
      case "push_quiz":
      case "quiz_pushed": {
        if (env.from_role !== "teacher") return;
        const rawQuiz = (msg.quiz || {}) as Partial<PushedQuiz>;
        if (!rawQuiz.question || !Array.isArray(rawQuiz.options)) return;
        const quiz: PushedQuiz = {
          id: rawQuiz.id || `quiz-${Date.now()}`,
          question: rawQuiz.question,
          options: rawQuiz.options,
          correct_index:
            typeof rawQuiz.correct_index === "number" ? rawQuiz.correct_index : null,
          explanation: rawQuiz.explanation || "",
          pushed_at: rawQuiz.pushed_at || updatedAt,
          ...(rawQuiz.title ? { title: rawQuiz.title } : {}),
          ...(rawQuiz.time_limit_sec !== undefined
            ? { time_limit_sec: rawQuiz.time_limit_sec }
            : {}),
          ...(rawQuiz.class_id !== undefined ? { class_id: rawQuiz.class_id } : {}),
          ...(rawQuiz.custom_quiz_id !== undefined
            ? { custom_quiz_id: rawQuiz.custom_quiz_id }
            : {}),
          ...(Array.isArray(rawQuiz.questions) ? { questions: rawQuiz.questions } : {}),
        };
        roomState = { ...roomState, pushed_quiz: quiz, updated_at: updatedAt };
        if (role === "student") {
          handlers.onMessage({
            type: "quiz_pushed",
            code,
            quiz,
            updated_at: updatedAt,
          });
        }
        break;
      }
      case "end_room":
      case "room_ended":
      case "room_closed": {
        if (env.from_role !== "teacher") return;
        if (role === "student") {
          handlers.onMessage({
            type: "room_ended",
            code,
            message: "The teacher ended the classroom room.",
          });
        }
        break;
      }
      case "ping_repeat": {
        if (role === "teacher" && !repeatPeers.has(env.from_peer_id)) {
          repeatPeers.add(env.from_peer_id);
          repeatRequests += 1;
          emitTally();
        }
        break;
      }
      case "clear_repeat_pings": {
        if (env.from_role !== "teacher") return;
        repeatPeers.clear();
        repeatRequests = 0;
        emitTally();
        break;
      }
      case "quiz_answer": {
        if (role === "teacher") {
          const answerKey = `${env.from_peer_id}:${String(msg.quiz_id || roomState.pushed_quiz?.id || "default")}`;
          if (!quizPeers.has(answerKey)) {
            quizPeers.add(answerKey);
            quizAnsweredCount += 1;
            if (msg.correct) quizCorrectCount += 1;
            emitTally();
          }
        }
        break;
      }
      case "raise_hand": {
        applyOverrideAndEmit(channel, env.from_peer_id, { hand_raised: true });
        break;
      }
      case "lower_hand": {
        applyOverrideAndEmit(channel, env.from_peer_id, { hand_raised: false });
        break;
      }
      case "grant_mic": {
        if (env.from_role !== "teacher") return;
        const targetId = String(msg.target_peer_id || "");
        if (targetId === peerId) {
          updatePresenceState(channel, { mic_allowed: true });
        }
        if (targetId) {
          applyOverrideAndEmit(channel, targetId, { mic_allowed: true });
        }
        break;
      }
      case "revoke_mic": {
        if (env.from_role !== "teacher") return;
        const targetId = String(msg.target_peer_id || "");
        if (targetId === peerId) {
          updatePresenceState(channel, { mic_allowed: false, mic_on: false, speaking: false });
        }
        if (targetId) {
          applyOverrideAndEmit(channel, targetId, {
            mic_allowed: false,
            mic_on: false,
            speaking: false,
          });
        }
        break;
      }
      case "audio_state": {
        applyOverrideAndEmit(channel, env.from_peer_id, {
          mic_on: Boolean(msg.mic_on),
          speaking: Boolean(msg.speaking),
        });
        break;
      }
      case "raise_live_doubt": {
        const sender = currentParticipants.find((p) => p.peer_id === env.from_peer_id);
        const doubt: LiveDoubtItem = {
          id:
            typeof msg.id === "string" && msg.id
              ? msg.id
              : `live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          class_id: typeof msg.class_id === "string" ? msg.class_id : null,
          student_id: sender?.student_id || env.from_peer_id,
          student_name: sender?.display_name || "Student",
          mode: "live",
          doc_id: typeof msg.doc_id === "string" ? msg.doc_id : null,
          page_number: typeof msg.page_number === "number" ? msg.page_number : null,
          block_id: typeof msg.block_id === "string" ? msg.block_id : null,
          region_label: typeof msg.region_label === "string" ? msg.region_label : null,
          ai_attempt: typeof msg.ai_attempt === "string" ? msg.ai_attempt : null,
          question_text: typeof msg.question_text === "string" ? msg.question_text : "",
          status: "open",
          reply_text: null,
          created_at: updatedAt,
          replied_at: null,
        };
        if (role === "teacher") {
          sendEnvelope({ type: "live_doubt_ack", doubt }, env.from_peer_id);
        }
        handlers.onMessage({ type: "live_doubt_raised", doubt });
        break;
      }
      case "live_doubt_ack": {
        if (env.from_role !== "teacher") return;
        if (msg.doubt && typeof msg.doubt === "object") {
          handlers.onMessage({
            type: "live_doubt_ack",
            doubt: msg.doubt as LiveDoubtItem,
          });
        }
        break;
      }
      case "resolve_live_doubt": {
        if (env.from_role !== "teacher") return;
        const doubtId = String(msg.doubt_id || "");
        if (!doubtId) return;
        handlers.onMessage({
          type: "live_doubt_resolved",
          doubt_id: doubtId,
          doubt: (msg.doubt as LiveDoubtItem | null | undefined) ?? null,
          reply_text: typeof msg.reply_text === "string" ? msg.reply_text : null,
        });
        break;
      }
      case "rtc_offer": {
        if (msg.sdp) {
          handlers.onMessage({
            type: "rtc_offer",
            from_peer_id: env.from_peer_id,
            target_peer_id: env.target_peer_id ?? undefined,
            sdp: msg.sdp as RTCSessionDescriptionInit,
          });
        }
        break;
      }
      case "rtc_answer": {
        if (msg.sdp) {
          handlers.onMessage({
            type: "rtc_answer",
            from_peer_id: env.from_peer_id,
            target_peer_id: env.target_peer_id ?? undefined,
            sdp: msg.sdp as RTCSessionDescriptionInit,
          });
        }
        break;
      }
      case "rtc_ice": {
        if (msg.candidate) {
          handlers.onMessage({
            type: "rtc_ice",
            from_peer_id: env.from_peer_id,
            target_peer_id: env.target_peer_id ?? undefined,
            candidate: msg.candidate as RTCIceCandidateInit,
          });
        }
        break;
      }
      default:
        break;
    }
  });

  channel.subscribe((status) => {
    if (disposed) return;
    if (status === "SUBSCRIBED") {
      subscribed = true;
      handlers.onStatusChange?.("open");
      updatePresenceState(channel, {});
      currentParticipants = buildParticipantsFromPresence(channel);
      handlers.onMessage({
        type: "welcome",
        peer_id: peerId,
        role,
        session_id: `sb-${code}`,
        participants: currentParticipants,
        live_doubts: [],
      });
      if (role === "student") {
        sendEnvelope({ type: "request_sync" });
      }
      handlers.onOpen?.();
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      subscribed = false;
      handlers.onStatusChange?.("reconnecting");
    } else if (status === "CLOSED") {
      subscribed = false;
      handlers.onStatusChange?.("closed");
    }
  });

  const sendMessage = (raw: ClientWsMessage | Record<string, unknown>): boolean => {
    const msg = raw as Record<string, unknown>;
    const msgType = String(msg.type || "");
    const targetPeerId =
      typeof msg.target_peer_id === "string" && msg.target_peer_id
        ? msg.target_peer_id
        : undefined;

    if (msgType === "raise_hand") {
      updatePresenceState(channel, { hand_raised: true });
    } else if (msgType === "lower_hand") {
      updatePresenceState(channel, { hand_raised: false });
    } else if (msgType === "audio_state") {
      updatePresenceState(channel, {
        mic_on: Boolean(msg.mic_on),
        speaking: Boolean(msg.speaking),
      });
    } else if (msgType === "clear_repeat_pings") {
      repeatPeers.clear();
      repeatRequests = 0;
    } else if (msgType === "grant_mic" && targetPeerId) {
      applyOverrideAndEmit(channel, targetPeerId, { mic_allowed: true });
    } else if (msgType === "revoke_mic" && targetPeerId) {
      applyOverrideAndEmit(channel, targetPeerId, {
        mic_allowed: false,
        mic_on: false,
        speaking: false,
      });
    } else if (msgType === "push_quiz") {
      quizPeers.clear();
      quizAnsweredCount = 0;
      quizCorrectCount = 0;
    }

    if (msgType === "sync_page_content" || msgType === "page_snapshot") {
      const cappedPayload = capSnapshotPayload(msg.snapshot ?? msg.payload);
      return sendEnvelope(
        { type: "page_snapshot", snapshot: cappedPayload },
        targetPeerId
      );
    }

    if (msgType === "state_sync" && msg.page_snapshot) {
      const cappedSnapshot = capSnapshotPayload(msg.page_snapshot);
      return sendEnvelope({ ...msg, page_snapshot: cappedSnapshot }, targetPeerId);
    }

    if (msgType === "end_room") {
      const a = sendEnvelope({ type: "room_closed", code });
      const b = sendEnvelope({ type: "room_ended", code });
      return a || b;
    }

    return sendEnvelope(msg, targetPeerId);
  };

  const teardownChannel = () => {
    if (disposed) return;
    disposed = true;
    subscribed = false;
    void channel.untrack().catch(() => {
      // ignore cleanup errors
    });
    void client.removeChannel(channel).catch(() => {
      // ignore cleanup errors
    });
    handlers.onStatusChange?.("closed");
  };

  return {
    peerId,
    getParticipants: () => currentParticipants,
    send(msg: Record<string, unknown>) {
      void sendMessage(msg);
    },
    sendMessage,
    close: teardownChannel,
    async closeAfterFlush(finalMessage?: Record<string, unknown>, flushMs = 150) {
      if (disposed) return;
      if (finalMessage && subscribed) {
        if (finalMessage.type === "end_room") {
          await Promise.all([
            sendEnvelopeAsync({ type: "room_closed", code }),
            sendEnvelopeAsync({ type: "room_ended", code }),
          ]);
        } else {
          await sendEnvelopeAsync(finalMessage);
        }
        if (flushMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, flushMs));
        }
      }
      teardownChannel();
    },
  };
}
