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
  return {
    id: user.id,
    email: user.email || "",
    full_name: user.email?.split("@")[0] || "User",
    role: "student",
  };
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
    // Claim any pre-enrolled invites matching this email automatically
    await client
      .from("enrollments")
      .update({ student_id: data.user.id, status: "joined" })
      .eq("status", "invited")
      .ilike("email", opts.email.trim());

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

  // Automatically claim any class invites sent to this email
  await client
    .from("enrollments")
    .update({ student_id: data.user.id, status: "joined" })
    .eq("status", "invited")
    .ilike("email", email.trim());

  void flushCloudSyncQueue();
  const profile = await getCurrentCloudProfile();
  return (
    profile || {
      id: data.user.id,
      email: data.user.email || email.trim().toLowerCase(),
      full_name: email.split("@")[0] || "User",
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
  const client = getSupabaseClient();
  if (!client) return [];
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user || !user.email) return [];

  await client
    .from("enrollments")
    .update({ student_id: user.id, status: "joined" })
    .eq("status", "invited")
    .ilike("email", user.email);

  const { data } = await client
    .from("classes")
    .select("id, code, name, subject, teacher_name")
    .order("created_at", { ascending: false });

  return Array.isArray(data) ? data : [];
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
