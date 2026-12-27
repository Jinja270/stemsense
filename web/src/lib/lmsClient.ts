"use client";

import { normalizeServerBaseUrl } from "@/lib/classroomSync";

export type AppEdition = "both" | "teacher" | "student";

export interface EditionResponse {
  edition: AppEdition;
  lan_enabled: boolean;
  lan_ip: string | null;
  db_ready: boolean;
}

export interface ProfileRecord {
  role: string | null;
  display_name: string;
  client_uuid: string;
  teacher_server_url: string;
  updated_at: string;
}

export interface ProfileUpdatePayload {
  role?: string | null;
  display_name?: string;
  client_uuid?: string;
  teacher_server_url?: string;
}

export interface ClassRecord {
  id: string;
  code: string;
  name: string;
  subject: string;
  teacher_name: string;
  active_room_code: string | null;
  created_at: string;
  updated_at: string;
  enrolled_count: number;
  assignments_count: number;
  quizzes_count: number;
  open_doubts_count: number;
}

export interface RosterStudent {
  student_id: string;
  student_name: string;
  joined_at: string;
  attendance_count: number;
  submission_count: number;
}

export interface ClassRosterResponse {
  class_id: string;
  students: RosterStudent[];
}

export interface JoinClassResponse {
  class: ClassRecord;
  enrollment: {
    class_id: string;
    student_id: string;
    student_name: string;
    joined_at: string;
  };
  active_room_code: string | null;
}

export class LmsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "LmsApiError";
    this.status = status;
  }
}

function buildApiUrl(path: string, serverBaseUrl?: string | null): string {
  const override = normalizeServerBaseUrl(serverBaseUrl);
  if (override) {
    return `${override}${path}`;
  }
  return path;
}

async function parseErrorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: string; message?: string };
    return data?.detail || data?.message || fallback;
  } catch {
    return fallback;
  }
}

export function sanitizeClassCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function getOrCreateClientUuid(): string {
  if (typeof window === "undefined") return "server-client";
  const key = "stemsense.client_uuid.v1";
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `stu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `stu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export async function fetchEdition(serverBaseUrl?: string | null): Promise<EditionResponse> {
  const res = await fetch(buildApiUrl("/api/v1/edition", serverBaseUrl), {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load edition (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as Partial<EditionResponse>;
  const edition: AppEdition =
    data.edition === "teacher" || data.edition === "student" ? data.edition : "both";
  return {
    edition,
    lan_enabled: Boolean(data.lan_enabled),
    lan_ip: typeof data.lan_ip === "string" ? data.lan_ip : null,
    db_ready: Boolean(data.db_ready),
  };
}

export async function fetchProfile(serverBaseUrl?: string | null): Promise<ProfileRecord> {
  const res = await fetch(buildApiUrl("/api/v1/profile", serverBaseUrl), {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load profile (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as ProfileRecord;
}

export async function updateProfile(
  payload: ProfileUpdatePayload,
  serverBaseUrl?: string | null
): Promise<ProfileRecord> {
  const res = await fetch(buildApiUrl("/api/v1/profile", serverBaseUrl), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to save profile (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as ProfileRecord;
}

export async function listClasses(serverBaseUrl?: string | null): Promise<ClassRecord[]> {
  const res = await fetch(buildApiUrl("/api/v1/classes", serverBaseUrl), {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load classes (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as { classes?: ClassRecord[] };
  return Array.isArray(data.classes) ? data.classes : [];
}

export async function createClass(
  payload: { name: string; subject?: string; teacher_name?: string },
  serverBaseUrl?: string | null
): Promise<ClassRecord> {
  const res = await fetch(buildApiUrl("/api/v1/classes", serverBaseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create class (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as ClassRecord;
}

export async function getClassByCode(
  code: string,
  serverBaseUrl?: string | null
): Promise<ClassRecord> {
  const clean = sanitizeClassCode(code);
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/by-code/${encodeURIComponent(clean)}`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(
        res,
        res.status === 404
          ? `Class code "${clean}" was not found.`
          : `Failed to look up class (HTTP ${res.status})`
      )
    );
  }
  return (await res.json()) as ClassRecord;
}

export async function joinClassByCode(
  code: string,
  payload: { student_id: string; student_name: string },
  serverBaseUrl?: string | null
): Promise<JoinClassResponse> {
  const clean = sanitizeClassCode(code);
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/by-code/${encodeURIComponent(clean)}/join`, serverBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(
        res,
        res.status === 404
          ? `Class code "${clean}" was not found.`
          : `Could not join class (HTTP ${res.status})`
      )
    );
  }
  return (await res.json()) as JoinClassResponse;
}

export async function getClassRoster(
  classId: string,
  serverBaseUrl?: string | null
): Promise<ClassRosterResponse> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/roster`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load roster (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as ClassRosterResponse;
}

export async function deleteClass(
  classId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}`, serverBaseUrl),
    { method: "DELETE" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete class (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as { deleted: boolean; id: string };
}
