"use client";

import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabaseClient";

export type CloudSyncOpType =
  | "upsert_class"
  | "delete_class"
  | "upsert_enrollment"
  | "delete_enrollment"
  | "upsert_quiz"
  | "upsert_assignment"
  | "upsert_submission"
  | "upsert_assignment_submission"
  | "upsert_doubt"
  | "upsert_study_note";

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

const QUEUE_KEY = "stemsense.cloud_sync_queue.v1";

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
  const items = readQueue();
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
      const id = String(item.payload.id || "");
      const classId = String(item.payload.class_id || "");
      const studentLocalId = String(item.payload.student_local_id || "");
      const q = client.from("enrollments").delete();
      const { error } = id
        ? await q.eq("id", id)
        : await q.eq("class_id", classId).eq("student_local_id", studentLocalId);
      if (error) throw error;
      break;
    }
    case "upsert_quiz": {
      const { error } = await client.from("custom_quizzes").upsert(item.payload);
      if (error) throw error;
      break;
    }
    case "upsert_assignment": {
      const { error } = await client.from("assignments").upsert(item.payload);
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
    case "upsert_doubt": {
      const { error } = await client
        .from("doubts")
        .upsert({ ...item.payload, student_id: item.payload.student_id || userId });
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

    const remaining: CloudSyncQueueItem[] = [];
    let flushed = 0;
    let firstError: string | null = null;

    for (const item of initial) {
      try {
        await applyQueueItem(item, userId);
        flushed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!firstError) firstError = msg;
        if (item.attempts < 5) {
          remaining.push({ ...item, attempts: item.attempts + 1 });
        }
      }
    }

    writeQueue(remaining);
    return { flushed, remaining: remaining.length, error: firstError };
  })().finally(() => {
    activeFlush = null;
  });

  return activeFlush;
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
  const fallbackName = deriveNameFromEmail(user.email || "");
  return {
    id: user.id,
    email: user.email || "",
    full_name: fallbackName,
    role: "student",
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
  try {
    const clsResp = await fetch("/api/v1/classes", { cache: "no-store" });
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
    for (const c of classes) {
      const { error: cErr } = await client.from("classes").upsert({
        id: c.id,
        code: c.code,
        teacher_id: userId,
        name: c.name,
        subject: c.subject ?? null,
        teacher_name: c.teacher_name ?? null,
        active_room_code: c.active_room_code ?? null,
        created_at: c.created_at || new Date().toISOString(),
        updated_at: c.updated_at || new Date().toISOString(),
      });
      if (cErr) return { classesSynced, enrollmentsSynced, error: cErr.message };
      classesSynced += 1;

      // Sync enrollments for this class right after parent class exists
      const rResp = await fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/roster`, {
        cache: "no-store",
      });
      if (rResp.ok) {
        const rData = (await rResp.json()) as {
          students?: Array<{
            student_id: string;
            student_name: string;
            email?: string;
            status?: string;
            joined_at?: string;
          }>;
        };
        for (const s of rData.students || []) {
          const email = (s.email || "").trim().toLowerCase();
          // Skip rows already claimed in Supabase by a student
          if (email) {
            const { data: existing } = await client
              .from("enrollments")
              .select("id, status")
              .eq("class_id", c.id)
              .ilike("email", email)
              .maybeSingle();
            if (existing) continue;
          }
          const { error: eErr } = await client.from("enrollments").upsert({
            id: `${c.id}-${s.student_id}`,
            class_id: c.id,
            student_local_id: s.student_id,
            student_name: s.student_name,
            email,
            status: s.status === "joined" ? "joined" : "invited",
            joined_at: s.joined_at || new Date().toISOString(),
          });
          if (!eErr) enrollmentsSynced += 1;
        }
      }

      // Sync quizzes & assignments
      const qResp = await fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/quizzes`, {
        cache: "no-store",
      });
      if (qResp.ok) {
        const qData = (await qResp.json()) as {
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
        };
        for (const q of qData.quizzes || []) {
          await client.from("custom_quizzes").upsert({
            id: q.id,
            class_id: q.class_id,
            title: q.title,
            time_limit_sec: q.time_limit_sec ?? null,
            questions_json: q.questions || [],
            is_published: Boolean(q.is_published),
            created_at: q.created_at || new Date().toISOString(),
            updated_at: q.updated_at || new Date().toISOString(),
          });
        }
      }
      const aResp = await fetch(`/api/v1/classes/${encodeURIComponent(c.id)}/assignments`, {
        cache: "no-store",
      });
      if (aResp.ok) {
        const aData = (await aResp.json()) as {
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
        };
        for (const a of aData.assignments || []) {
          await client.from("assignments").upsert({
            id: a.id,
            class_id: a.class_id,
            title: a.title,
            description: a.description || "",
            doc_id: a.doc_id ?? null,
            quiz_id: a.quiz_id ?? null,
            due_at: a.due_at ?? null,
            created_at: a.created_at || new Date().toISOString(),
          });
        }
      }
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

export async function listJoinedCloudClasses(): Promise<
  Array<{ id: string; code: string; name: string; subject: string | null; teacher_name: string | null }>
> {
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
  const { data } = await client
    .from("classes")
    .select("id, code, name, subject, teacher_name")
    .in("id", ids)
    .order("created_at", { ascending: false });

  return Array.isArray(data) ? data : [];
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

export async function signOutCloudAccount(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function claimStudentInvitesAndListClasses(): Promise<
  Array<{ id: string; code: string; name: string; subject: string | null; teacher_name: string | null }>
> {
  // Keep backwards compatibility without silently auto-claiming pending invites.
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
