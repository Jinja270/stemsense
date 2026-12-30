"use client";

import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabaseClient";
import { playAlertClip } from "@/lib/alertAudio";

let syncAlertContextGetter: (() => { lang: string; screenReaderMode: boolean }) | null = null;

export function registerCloudSyncAlertContext(
  getter: (() => { lang: string; screenReaderMode: boolean }) | null
): void {
  syncAlertContextGetter = getter;
}

export type CloudSyncOpType =
  | "upsert_class"
  | "delete_class"
  | "update_class_live_state"
  | "upsert_enrollment"
  | "delete_enrollment"
  | "upsert_quiz"
  | "delete_quiz"
  | "upsert_assignment"
  | "delete_assignment"
  | "upsert_submission"
  | "update_submission_grade"
  | "upsert_assignment_submission"
  | "update_assignment_grade"
  | "upsert_attendance"
  | "upsert_doubt"
  | "update_doubt_reply"
  | "upsert_study_note"
  | "delete_study_note";

export interface CloudSyncQueueItem {
  id: string;
  op: CloudSyncOpType;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
}

export interface CloudUserProfile {
  id: string;
  email: string;
  full_name: string;
  role: "teacher" | "student";
}

export interface CloudSyncStatus {
  configured: boolean;
  signedIn: boolean;
  user: CloudUserProfile | null;
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface JoinedCloudClass {
  id: string;
  code: string;
  name: string;
  subject: string | null;
  teacher_name: string | null;
  active_room_code: string | null;
  live_server_url: string | null;
}

const QUEUE_KEY = "stemsense.cloud_sync_queue.v1";

let teacherTokenGetter: (() => string | null) | null = null;

export function registerTeacherTokenGetter(getter: () => string | null): void {
  teacherTokenGetter = getter;
}

function getLocalTeacherHeaders(): HeadersInit | undefined {
  const token = teacherTokenGetter?.();
  if (!token) return undefined;
  return { "X-STEMSense-Teacher-Token": token };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

function readQueue(): CloudSyncQueueItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CloudSyncQueueItem[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: CloudSyncQueueItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getPendingCloudSyncCount(): number {
  return readQueue().length;
}

export function enqueueCloudSync(
  op: CloudSyncOpType,
  payload: Record<string, unknown>
): void {
  if (!isSupabaseConfigured()) return;
  let items = readQueue();
  if (op === "delete_class") {
    const targetId = String(payload.id || "");
    if (targetId) {
      items = items.filter((item) => {
        if (
          (item.op === "upsert_class" || item.op === "update_class_live_state") &&
          String(item.payload.id || "") === targetId
        ) {
          return false;
        }
        if (
          (item.op === "upsert_enrollment" ||
            item.op === "upsert_quiz" ||
            item.op === "upsert_assignment") &&
          String(item.payload.class_id || "") === targetId
        ) {
          return false;
        }
        return true;
      });
    }
  }
  items.push({
    id:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sync-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    op,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  });
  writeQueue(items);
  if (typeof navigator !== "undefined" && navigator.onLine) {
    void flushCloudSyncQueue();
  }
}

async function applyQueueItem(
  item: CloudSyncQueueItem,
  userId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error("Supabase not configured");

  switch (item.op) {
    case "upsert_class": {
      const { error } = await client
        .from("classes")
        .upsert({ ...item.payload, teacher_id: userId });
      if (error) throw error;
      break;
    }
    case "update_class_live_state": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const patch: Record<string, unknown> = {
        active_room_code: item.payload.active_room_code ?? null,
        updated_at: item.payload.updated_at ?? new Date().toISOString(),
      };
      if ("live_server_url" in item.payload) {
        patch.live_server_url = item.payload.live_server_url ?? null;
      }
      const { error } = await client.from("classes").update(patch).eq("id", id);
      if (error) {
        if ("live_server_url" in patch && /live_server_url/i.test(error.message || "")) {
          delete patch.live_server_url;
          const retry = await client.from("classes").update(patch).eq("id", id);
          if (retry.error) throw retry.error;
          break;
        }
        throw error;
      }
      break;
    }
    case "delete_class": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const { error } = await client.from("classes").delete().eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_enrollment": {
      const { error } = await client.from("enrollments").upsert(item.payload);
      if (error) throw error;
      break;
    }
    case "delete_enrollment": {
      const rawId = String(item.payload.id || "");
      const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
      const classId = String(item.payload.class_id || "");
      const rawSid = String(
        item.payload.student_local_id || item.payload.student_id || ""
      );
      const safeSid = rawSid.replace(/[^a-zA-Z0-9_-]/g, "");
      const email = String(item.payload.email || "").trim().toLowerCase();

      if (classId) {
        const orParts: string[] = [];
        if (safeId) orParts.push(`id.eq.${safeId}`);
        if (safeSid) {
          orParts.push(`student_local_id.eq.${safeSid}`);
          if (isUuid(safeSid)) {
            orParts.push(`student_id.eq.${safeSid}`);
          }
        }
        if (orParts.length > 0) {
          const { error } = await client
            .from("enrollments")
            .delete()
            .eq("class_id", classId)
            .or(orParts.join(","));
          if (error) throw error;
        }
        if (email) {
          const { error } = await client
            .from("enrollments")
            .delete()
            .eq("class_id", classId)
            .eq("email", email);
          if (error) throw error;
        }
      } else if (safeId) {
        const { error } = await client.from("enrollments").delete().eq("id", safeId);
        if (error) throw error;
      }
      break;
    }
    case "upsert_quiz": {
      const { error } = await client.from("custom_quizzes").upsert(item.payload);
      if (error) throw error;
      break;
    }
    case "delete_quiz": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const { error } = await client.from("custom_quizzes").delete().eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_assignment": {
      const { error } = await client.from("assignments").upsert(item.payload);
      if (error) throw error;
      break;
    }
    case "delete_assignment": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const { error } = await client.from("assignments").delete().eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_submission": {
      const { error } = await client
        .from("submissions")
        .upsert({ ...item.payload, student_id: item.payload.student_id || userId });
      if (error) throw error;
      break;
    }
    case "update_submission_grade": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const patch: Record<string, unknown> = {
        score: item.payload.score ?? null,
        max_score: item.payload.max_score ?? null,
        teacher_feedback: item.payload.teacher_feedback ?? "",
        graded_at: item.payload.graded_at ?? new Date().toISOString(),
      };
      const { error } = await client.from("submissions").update(patch).eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_assignment_submission": {
      const { error } = await client
        .from("assignment_submissions")
        .upsert(
          { ...item.payload, student_id: item.payload.student_id || userId },
          { onConflict: "assignment_id,student_id" }
        );
      if (error) throw error;
      break;
    }
    case "update_assignment_grade": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const patch: Record<string, unknown> = {
        status: item.payload.status ?? "graded",
        score: item.payload.score ?? null,
        feedback: item.payload.feedback ?? "",
        graded_at: item.payload.graded_at ?? new Date().toISOString(),
      };
      const { error } = await client
        .from("assignment_submissions")
        .update(patch)
        .eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_attendance": {
      const id = String(item.payload.id || "");
      const hasFullRow = Boolean(item.payload.class_id && item.payload.student_name);
      if (id && !hasFullRow) {
        const { error } = await client
          .from("attendance_logs")
          .update({ status: item.payload.status })
          .eq("id", id);
        if (error) throw error;
      } else {
        const { error } = await client.from("attendance_logs").upsert(item.payload);
        if (error) throw error;
      }
      break;
    }
    case "upsert_doubt": {
      const { error } = await client
        .from("doubts")
        .upsert({ ...item.payload, student_id: item.payload.student_id || userId });
      if (error) throw error;
      break;
    }
    case "update_doubt_reply": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const patch: Record<string, unknown> = {};
      for (const key of ["status", "reply_text", "reply_audio_url", "replied_at"]) {
        if (key in item.payload && item.payload[key] !== undefined) {
          patch[key] = item.payload[key];
        }
      }
      const { error } = await client.from("doubts").update(patch).eq("id", id);
      if (error) throw error;
      break;
    }
    case "upsert_study_note": {
      const { error } = await client
        .from("study_notes")
        .upsert({ ...item.payload, owner_id: userId });
      if (error) throw error;
      break;
    }
    case "delete_study_note": {
      const id = String(item.payload.id || "");
      if (!id) return;
      const { error } = await client.from("study_notes").delete().eq("id", id);
      if (error) throw error;
      break;
    }
  }
}

let activeFlush: Promise<{ flushed: number; remaining: number; error: string | null }> | null =
  null;

export async function flushCloudSyncQueue(): Promise<{
  flushed: number;
  remaining: number;
  error: string | null;
}> {
  if (activeFlush) return activeFlush;

  let hasMidFlushAdditions = false;

  activeFlush = (async () => {
    const client = getSupabaseClient();
    const initial = readQueue();
    if (!client || initial.length === 0) {
      return { flushed: 0, remaining: initial.length, error: null };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { flushed: 0, remaining: initial.length, error: null };
    }

    const { data: sessionData } = await client.auth.getSession();
    const userId = sessionData.session?.user?.id;
    if (!userId) {
      return { flushed: 0, remaining: initial.length, error: null };
    }

    const initialIds = new Set(initial.map((item) => item.id));
    const succeededIds = new Set<string>();
    const failedAttempts = new Map<string, number>();
    let flushed = 0;
    let firstError: string | null = null;
    let droppedCount = 0;

    for (const item of initial) {
      try {
        await applyQueueItem(item, userId);
        succeededIds.add(item.id);
        flushed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!firstError) firstError = msg;
        failedAttempts.set(item.id, (item.attempts || 0) + 1);
      }
    }

    // Re-read the live queue atomically so items enqueued mid-flush are preserved intact.
    const latest = readQueue();
    const remaining: CloudSyncQueueItem[] = [];
    for (const item of latest) {
      if (succeededIds.has(item.id)) continue;
      if (!initialIds.has(item.id)) {
        hasMidFlushAdditions = true;
        remaining.push(item);
        continue;
      }
      const nextAttempts = failedAttempts.get(item.id);
      if (nextAttempts !== undefined) {
        if (nextAttempts < 5) {
          remaining.push({ ...item, attempts: nextAttempts });
        } else {
          // Exhausted (>= 5) items are dropped cleanly.
          droppedCount += 1;
        }
        continue;
      }
      remaining.push(item);
    }

    writeQueue(remaining);
    if (droppedCount > 0) {
      const ctx = syncAlertContextGetter?.() ?? { lang: "en", screenReaderMode: false };
      playAlertClip("sync_dropped", ctx.lang, {
        earcon: "error",
        screenReaderMode: ctx.screenReaderMode,
      });
    }
    return { flushed, remaining: remaining.length, error: firstError };
  })().finally(() => {
    activeFlush = null;
    if (hasMidFlushAdditions && typeof navigator !== "undefined" && navigator.onLine) {
      void flushCloudSyncQueue();
    }
  });

  return activeFlush;
}

/**
 * Immediately publish live room state to Supabase `classes` so remote students
 * receive instant Realtime notifications; falls back to the offline queue on failure.
 */
export async function publishClassLiveState(
  classId: string,
  activeRoomCode: string | null,
  liveServerUrl?: string | null
): Promise<void> {
  if (!classId || !isSupabaseConfigured()) return;
  const updatedAt = new Date().toISOString();
  const payload: Record<string, unknown> = {
    id: classId,
    active_room_code: activeRoomCode,
    live_server_url: liveServerUrl ?? null,
    updated_at: updatedAt,
  };

  const client = getSupabaseClient();
  const online = typeof navigator === "undefined" || navigator.onLine;
  if (!client || !online) {
    enqueueCloudSync("update_class_live_state", payload);
    return;
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session?.user?.id) {
      enqueueCloudSync("update_class_live_state", payload);
      return;
    }
    const patch: Record<string, unknown> = {
      active_room_code: activeRoomCode,
      live_server_url: liveServerUrl ?? null,
      updated_at: updatedAt,
    };
    const { error } = await client.from("classes").update(patch).eq("id", classId);
    if (error) {
      if (/live_server_url/i.test(error.message || "")) {
        const retry = await client
          .from("classes")
          .update({ active_room_code: activeRoomCode, updated_at: updatedAt })
          .eq("id", classId);
        if (!retry.error) return;
      }
      enqueueCloudSync("update_class_live_state", payload);
    }
  } catch {
    enqueueCloudSync("update_class_live_state", payload);
  }
}

/**
 * Immediately delete a class from Supabase so Realtime notifies enrolled students
 * right away; purges stale queued creates/updates for that classId and falls back
 * to the offline queue on failure.
 */
export async function deleteClassFromCloud(classId: string): Promise<void> {
  if (!classId || !isSupabaseConfigured()) return;

  // Purge any stale pending queued ops for this classId so delete always wins.
  const filtered = readQueue().filter((item) => {
    if (
      (item.op === "upsert_class" || item.op === "update_class_live_state") &&
      String(item.payload.id || "") === classId
    ) {
      return false;
    }
    if (
      (item.op === "upsert_enrollment" ||
        item.op === "upsert_quiz" ||
        item.op === "upsert_assignment") &&
      String(item.payload.class_id || "") === classId
    ) {
      return false;
    }
    return true;
  });
  writeQueue(filtered);

  const client = getSupabaseClient();
  const online = typeof navigator === "undefined" || navigator.onLine;
  if (!client || !online) {
    enqueueCloudSync("delete_class", { id: classId });
    return;
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData.session?.user?.id) {
      enqueueCloudSync("delete_class", { id: classId });
      return;
    }
    const { error } = await client.from("classes").delete().eq("id", classId);
    if (error) {
      enqueueCloudSync("delete_class", { id: classId });
    }
  } catch {
    enqueueCloudSync("delete_class", { id: classId });
  }
}

export async function getCurrentCloudProfile(): Promise<CloudUserProfile | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return null;

  const { data } = await client
    .from("profiles")
    .select("id, email, full_name, role")
    .eq("id", user.id)
    .maybeSingle();

  if (data) {
    return {
      id: data.id,
      email: data.email,
      full_name: data.full_name || user.email?.split("@")[0] || "User",
      role: data.role === "teacher" ? "teacher" : "student",
    };
  }
  const metaRole: "teacher" | "student" =
    user.user_metadata?.role === "teacher" ? "teacher" : "student";
  const fallbackName =
    typeof user.user_metadata?.full_name === "string" &&
    user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : deriveNameFromEmail(user.email || "");
  const emailLower = (user.email || "").trim().toLowerCase();
  try {
    await client.from("profiles").upsert({
      id: user.id,
      email: emailLower,
      full_name: fallbackName,
      role: metaRole,
    });
  } catch {
    // Non-fatal if offline or RLS temporarily rejects upsert
  }
  return {
    id: user.id,
    email: emailLower,
    full_name: fallbackName,
    role: metaRole,
  };
}

export async function autoJoinPendingClassInvites(
  realFullName?: string | null
): Promise<string[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  const email = (user?.email || "").trim().toLowerCase();
  if (!user || !email) return [];

  const cleanName = (realFullName || "").trim();
  const { data: rows, error } = await client
    .from("enrollments")
    .select("id, class_id, student_name, email")
    .eq("status", "invited")
    .ilike("email", email);

  if (error || !Array.isArray(rows) || rows.length === 0) return [];

  const classIds = Array.from(new Set(rows.map((r) => r.class_id)));
  const { data: clsRows } = await client
    .from("classes")
    .select("id, name")
    .in("id", classIds);
  const nameById = new Map((clsRows || []).map((c) => [c.id, c.name]));

  const joinedNames: string[] = [];
  for (const row of rows) {
    const patch: Record<string, unknown> = { student_id: user.id, status: "joined" };
    if (cleanName && isPlaceholderRosterName(row.student_name, row.email || email)) {
      patch.student_name = cleanName;
    }
    const { error: updErr } = await client
      .from("enrollments")
      .update(patch)
      .eq("id", row.id)
      .eq("status", "invited");
    if (!updErr) {
      joinedNames.push(nameById.get(row.class_id) || "Class");
    }
  }
  return joinedNames;
}

export async function syncAllTeacherLocalDataToCloud(): Promise<{
  classesSynced: number;
  enrollmentsSynced: number;
  error: string | null;
}> {
  const client = getSupabaseClient();
  if (!client) return { classesSynced: 0, enrollmentsSynced: 0, error: null };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { classesSynced: 0, enrollmentsSynced: 0, error: null };
  }
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return { classesSynced: 0, enrollmentsSynced: 0, error: null };

  let classesSynced = 0;
  let enrollmentsSynced = 0;
  const teacherHeaders = getLocalTeacherHeaders();
  try {
    const clsResp = await fetch("/api/v1/classes", {
      cache: "no-store",
      headers: teacherHeaders,
    });
    if (!clsResp.ok) return { classesSynced: 0, enrollmentsSynced: 0, error: null };
    const clsData = (await clsResp.json()) as {
      classes?: Array<{
        id: string;
        code: string;
        name: string;
        subject?: string | null;
        teacher_name?: string | null;
        active_room_code?: string | null;
        created_at?: string;
        updated_at?: string;
      }>;
    };
    const classes = Array.isArray(clsData.classes) ? clsData.classes : [];
    if (classes.length === 0) return { classesSynced: 0, enrollmentsSynced: 0, error: null };

    const nowIso = new Date().toISOString();
    const classRows = classes.map((c) => ({
      id: c.id,
      code: c.code,
      teacher_id: userId,
      name: c.name,
      subject: c.subject ?? null,
      teacher_name: c.teacher_name ?? null,
      active_room_code: c.active_room_code ?? null,
      created_at: c.created_at || nowIso,
      updated_at: c.updated_at || nowIso,
    }));

    // 1. Bulk upsert classes first to satisfy FK constraints.
    const { error: cErr } = await client.from("classes").upsert(classRows);
    if (cErr) return { classesSynced, enrollmentsSynced, error: cErr.message };
    classesSynced = classRows.length;

    const classIds = classes.map((c) => c.id);

    // 2. Fetch all rosters, quizzes, assignments, attendance, and existing cloud enrollments in parallel.
    const [existingEnrRes, perClassData] = await Promise.all([
      client
        .from("enrollments")
        .select("class_id, email, student_id, student_local_id")
        .in("class_id", classIds),
      Promise.all(
        classes.map(async (c) => {
          const [rResp, qResp, aResp, attResp] = await Promise.all([
            fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/roster`, {
              cache: "no-store",
              headers: teacherHeaders,
            }).catch(() => null),
            fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/quizzes`, {
              cache: "no-store",
              headers: teacherHeaders,
            }).catch(() => null),
            fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/assignments`, {
              cache: "no-store",
              headers: teacherHeaders,
            }).catch(() => null),
            fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/attendance`, {
              cache: "no-store",
              headers: teacherHeaders,
            }).catch(() => null),
          ]);
          const rData = rResp?.ok
            ? ((await rResp.json()) as {
                students?: Array<{
                  student_id: string;
                  student_name: string;
                  email?: string;
                  status?: string;
                  joined_at?: string;
                }>;
              })
            : null;
          const qData = qResp?.ok
            ? ((await qResp.json()) as {
                quizzes?: Array<{
                  id: string;
                  class_id: string;
                  title: string;
                  time_limit_sec?: number | null;
                  questions?: unknown[];
                  is_published?: boolean;
                  created_at?: string;
                  updated_at?: string;
                }>;
              })
            : null;
          const aData = aResp?.ok
            ? ((await aResp.json()) as {
                assignments?: Array<{
                  id: string;
                  class_id: string;
                  title: string;
                  description?: string;
                  doc_id?: string | null;
                  quiz_id?: string | null;
                  due_at?: string | null;
                  created_at?: string;
                }>;
              })
            : null;
          const attData = attResp?.ok
            ? ((await attResp.json()) as {
                logs?: Array<{
                  id: string;
                  class_id?: string;
                  session_id?: string;
                  room_code?: string;
                  student_id?: string;
                  student_name?: string;
                  joined_at?: string;
                  left_at?: string | null;
                  duration_sec?: number | null;
                  status?: string;
                }>;
              })
            : null;
          return {
            classId: c.id,
            students: rData?.students || [],
            quizzes: qData?.quizzes || [],
            assignments: aData?.assignments || [],
            attendanceLogs: attData?.logs || [],
          };
        })
      ),
    ]);

    const existingEmailKeys = new Set<string>();
    const cloudStudentUuidByKey = new Map<string, string>();
    const knownCloudStudentUuids = new Set<string>();
    for (const row of existingEnrRes.data || []) {
      const email = String(row.email || "").trim().toLowerCase();
      if (email) existingEmailKeys.add(`${row.class_id}::${email}`);
      if (row.student_id && isUuid(String(row.student_id))) {
        const uid = String(row.student_id);
        knownCloudStudentUuids.add(uid);
        if (row.student_local_id) {
          cloudStudentUuidByKey.set(`${row.class_id}::${row.student_local_id}`, uid);
        }
        if (email) {
          cloudStudentUuidByKey.set(`${row.class_id}::${email}`, uid);
        }
      }
    }

    const enrollmentRows: Array<Record<string, unknown>> = [];
    const quizRows: Array<Record<string, unknown>> = [];
    const assignmentRows: Array<Record<string, unknown>> = [];
    const attendanceRows: Array<Record<string, unknown>> = [];

    for (const bucket of perClassData) {
      const localEmailById = new Map<string, string>();
      for (const s of bucket.students) {
        const email = (s.email || "").trim().toLowerCase();
        if (email) localEmailById.set(s.student_id, email);
        // Skip rows already claimed/present in Supabase by email
        if (email && existingEmailKeys.has(`${bucket.classId}::${email}`)) continue;
        enrollmentRows.push({
          id: `${bucket.classId}-${s.student_id}`,
          class_id: bucket.classId,
          student_local_id: s.student_id,
          student_name: s.student_name,
          email,
          status: s.status === "joined" ? "joined" : "invited",
          joined_at: s.joined_at || nowIso,
        });
      }
      for (const q of bucket.quizzes) {
        quizRows.push({
          id: q.id,
          class_id: q.class_id,
          title: q.title,
          time_limit_sec: q.time_limit_sec ?? null,
          questions_json: q.questions || [],
          is_published: Boolean(q.is_published),
          created_at: q.created_at || nowIso,
          updated_at: q.updated_at || nowIso,
        });
      }
      for (const a of bucket.assignments) {
        assignmentRows.push({
          id: a.id,
          class_id: a.class_id,
          title: a.title,
          description: a.description || "",
          doc_id: a.doc_id ?? null,
          quiz_id: a.quiz_id ?? null,
          due_at: a.due_at ?? null,
          created_at: a.created_at || nowIso,
        });
      }
      for (const log of bucket.attendanceLogs) {
        if (!log.id) continue;
        const localSid = String(log.student_id || "");
        const mappedByLocal = localSid
          ? cloudStudentUuidByKey.get(`${bucket.classId}::${localSid}`)
          : undefined;
        const mappedByEmail =
          localSid && localEmailById.has(localSid)
            ? cloudStudentUuidByKey.get(
                `${bucket.classId}::${localEmailById.get(localSid)}`
              )
            : undefined;
        const resolvedUuid =
          mappedByLocal ||
          mappedByEmail ||
          (localSid && knownCloudStudentUuids.has(localSid) ? localSid : null);
        attendanceRows.push({
          id: log.id,
          class_id: log.class_id || bucket.classId,
          session_id: log.session_id || "",
          room_code: log.room_code || "",
          student_id: resolvedUuid,
          student_name: log.student_name || "Student",
          joined_at: log.joined_at || nowIso,
          left_at: log.left_at ?? null,
          duration_sec:
            typeof log.duration_sec === "number" && Number.isFinite(log.duration_sec)
              ? Math.max(0, Math.round(log.duration_sec))
              : 0,
          status:
            log.status === "absent" ||
            log.status === "late" ||
            log.status === "excused"
              ? log.status
              : "present",
        });
      }
    }

    // 3. Bulk upsert in strict FK order: enrollments -> custom_quizzes -> assignments -> attendance_logs.
    if (enrollmentRows.length > 0) {
      const { error: eErr } = await client.from("enrollments").upsert(enrollmentRows);
      if (eErr) return { classesSynced, enrollmentsSynced, error: eErr.message };
      enrollmentsSynced = enrollmentRows.length;
    }
    if (quizRows.length > 0) {
      const { error: qErr } = await client.from("custom_quizzes").upsert(quizRows);
      if (qErr) return { classesSynced, enrollmentsSynced, error: qErr.message };
    }
    if (assignmentRows.length > 0) {
      const { error: aErr } = await client.from("assignments").upsert(assignmentRows);
      if (aErr) return { classesSynced, enrollmentsSynced, error: aErr.message };
    }
    if (attendanceRows.length > 0) {
      await client.from("attendance_logs").upsert(attendanceRows);
    }

    return { classesSynced, enrollmentsSynced, error: null };
  } catch (err) {
    return {
      classesSynced,
      enrollmentsSynced,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function deriveNameFromEmail(email: string): string {
  const local = (email || "").trim().split("@")[0] || "";
  if (!local) return "Student";
  const parts = local
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return local;
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(" ");
}

function isPlaceholderRosterName(storedName: string | null | undefined, email: string): boolean {
  const cleanStored = (storedName || "").trim().toLowerCase();
  if (!cleanStored) return true;
  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail) return false;
  const local = cleanEmail.split("@")[0] || "";
  const derived = deriveNameFromEmail(cleanEmail).toLowerCase();
  return cleanStored === cleanEmail || cleanStored === local || cleanStored === derived;
}

export interface PendingClassInvite {
  enrollment_id: string;
  class_id: string;
  class_code: string;
  class_name: string;
  subject: string | null;
  teacher_name: string | null;
  invited_at: string;
}

export async function listPendingClassInvites(): Promise<PendingClassInvite[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  const email = (user?.email || "").trim().toLowerCase();
  if (!user || !email) return [];

  const { data: enrRows, error } = await client
    .from("enrollments")
    .select("id, class_id, joined_at, email, status")
    .eq("status", "invited")
    .ilike("email", email)
    .order("joined_at", { ascending: false });

  if (error || !Array.isArray(enrRows) || enrRows.length === 0) return [];

  const classIds = Array.from(new Set(enrRows.map((r) => r.class_id)));
  const { data: clsRows } = await client
    .from("classes")
    .select("id, code, name, subject, teacher_name")
    .in("id", classIds);

  const clsMap = new Map((clsRows || []).map((c) => [c.id, c]));
  return enrRows.map((r) => {
    const cls = clsMap.get(r.class_id);
    return {
      enrollment_id: r.id,
      class_id: r.class_id,
      class_code: cls?.code || "",
      class_name: cls?.name || "Class",
      subject: cls?.subject ?? null,
      teacher_name: cls?.teacher_name ?? null,
      invited_at: r.joined_at,
    };
  });
}

export async function acceptClassInvite(
  enrollmentId: string,
  fullName?: string | null
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return false;

  const cleanName = (fullName || "").trim();
  const { data: existing } = await client
    .from("enrollments")
    .select("id, student_name, email")
    .eq("id", enrollmentId)
    .maybeSingle();

  const patch: Record<string, unknown> = {
    student_id: user.id,
    status: "joined",
  };
  if (
    cleanName &&
    (!existing || isPlaceholderRosterName(existing.student_name, existing.email || user.email || ""))
  ) {
    patch.student_name = cleanName;
  }

  const { error } = await client
    .from("enrollments")
    .update(patch)
    .eq("id", enrollmentId)
    .eq("status", "invited");

  return !error;
}

export async function declineClassInvite(enrollmentId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { error } = await client
    .from("enrollments")
    .delete()
    .eq("id", enrollmentId)
    .eq("status", "invited");
  return !error;
}

export async function joinCloudClassByCode(
  code: string,
  studentName: string
): Promise<JoinedCloudClass | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session?.user) return null;

  const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  const { data, error } = await client.rpc("join_class_by_code_cloud", {
    p_code: cleanCode,
    p_student_name: studentName.trim(),
  });
  if (error) {
    throw new Error(error.message || `Could not join class "${cleanCode}" in cloud.`);
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const rec = row as Record<string, unknown>;
  return {
    id: String(rec.id || ""),
    code: String(rec.code || cleanCode),
    name: String(rec.name || "Class"),
    subject: typeof rec.subject === "string" ? rec.subject : null,
    teacher_name: typeof rec.teacher_name === "string" ? rec.teacher_name : null,
    active_room_code:
      typeof rec.active_room_code === "string" && rec.active_room_code
        ? rec.active_room_code
        : null,
    live_server_url:
      typeof rec.live_server_url === "string" && rec.live_server_url
        ? rec.live_server_url
        : null,
  };
}

export async function listJoinedCloudClasses(): Promise<JoinedCloudClass[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return [];

  const { data: enrRows } = await client
    .from("enrollments")
    .select("class_id")
    .eq("student_id", user.id)
    .eq("status", "joined");

  if (!Array.isArray(enrRows) || enrRows.length === 0) return [];
  const ids = Array.from(new Set(enrRows.map((r) => r.class_id)));
  const { data, error } = await client
    .from("classes")
    .select("id, code, name, subject, teacher_name, active_room_code, live_server_url")
    .in("id", ids)
    .order("created_at", { ascending: false });

  if (error && /live_server_url/i.test(error.message || "")) {
    const fallback = await client
      .from("classes")
      .select("id, code, name, subject, teacher_name, active_room_code")
      .in("id", ids)
      .order("created_at", { ascending: false });
    return Array.isArray(fallback.data)
      ? fallback.data.map((r) => ({ ...r, live_server_url: null }))
      : [];
  }

  return Array.isArray(data)
    ? data.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        subject: r.subject ?? null,
        teacher_name: r.teacher_name ?? null,
        active_room_code: r.active_room_code ?? null,
        live_server_url: r.live_server_url ?? null,
      }))
    : [];
}

export async function signUpCloudAccount(opts: {
  email: string;
  password: string;
  fullName: string;
  role: "teacher" | "student";
}): Promise<{ profile: CloudUserProfile | null; needsEmailConfirm: boolean }> {
  const client = getSupabaseClient();
  if (!client) throw new Error("Cloud sync is not configured.");

  const { data, error } = await client.auth.signUp({
    email: opts.email.trim(),
    password: opts.password,
    options: {
      data: {
        full_name: opts.fullName.trim(),
        role: opts.role,
      },
    },
  });
  if (error) throw error;

  if (data.session && data.user) {
    await client.from("profiles").upsert({
      id: data.user.id,
      email: opts.email.trim().toLowerCase(),
      full_name: opts.fullName.trim(),
      role: opts.role,
    });
    void flushCloudSyncQueue();
    return {
      profile: {
        id: data.user.id,
        email: opts.email.trim().toLowerCase(),
        full_name: opts.fullName.trim(),
        role: opts.role,
      },
      needsEmailConfirm: false,
    };
  }

  return { profile: null, needsEmailConfirm: true };
}

export async function signInCloudAccount(
  email: string,
  password: string
): Promise<CloudUserProfile> {
  const client = getSupabaseClient();
  if (!client) throw new Error("Cloud sync is not configured.");

  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  if (!data.user) throw new Error("Sign in failed.");

  const profile = await getCurrentCloudProfile();
  void flushCloudSyncQueue();
  return (
    profile || {
      id: data.user.id,
      email: data.user.email || email.trim().toLowerCase(),
      full_name: deriveNameFromEmail(email),
      role: "student",
    }
  );
}

export interface DemoAccountInfo {
  email: string;
  password: string;
  fullName: string;
  role: "teacher" | "student";
  classCode: string;
}

export const DEMO_ACCOUNTS: Record<"teacher" | "student", DemoAccountInfo> = {
  teacher: {
    email: "teacher.demo@stemsense.app",
    password: "DemoTeacher#STEM2026",
    fullName: "Dr. Maya Nair (Demo Teacher)",
    role: "teacher",
    classCode: "DEMO01",
  },
  student: {
    email: "student.demo@stemsense.app",
    password: "DemoStudent#STEM2026",
    fullName: "Arjun Rao (Demo Student)",
    role: "student",
    classCode: "DEMO01",
  },
};

export async function signInDemoAccount(
  role: "teacher" | "student"
): Promise<CloudUserProfile> {
  const acct = DEMO_ACCOUNTS[role];
  return signInCloudAccount(acct.email, acct.password);
}

export async function signOutCloudAccount(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function claimStudentInvitesAndListClasses(): Promise<JoinedCloudClass[]> {
  return listJoinedCloudClasses();
}

export async function uploadDoubtAudioToCloud(
  blob: Blob,
  doubtId: string,
  ext = "webm"
): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return null;

  const path = `${userId}/${doubtId}.${ext}`;
  const { error } = await client.storage.from("doubt-audio").upload(path, blob, {
    upsert: true,
    contentType: blob.type || `audio/${ext}`,
  });
  if (error) return null;
  return path;
}
