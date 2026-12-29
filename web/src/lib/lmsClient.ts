"use client";

import { normalizeServerBaseUrl } from "@/lib/classroomSync";
import {
  deleteClassFromCloud,
  enqueueCloudSync,
  uploadDoubtAudioToCloud,
} from "@/lib/cloudSync";
export {
  joinCloudClassByCode,
  listJoinedCloudClasses,
  publishClassLiveState,
  type JoinedCloudClass,
} from "@/lib/cloudSync";
import {
  mergeById,
  mergeRoster,
  pullCloudAssignmentSubmissions,
  pullCloudAssignments,
  pullCloudAttendance,
  pullCloudClasses,
  pullCloudDoubts,
  pullCloudGradebook,
  pullCloudQuizzes,
  pullCloudRoster,
  pullCloudStudentWork,
  pullCloudStudyNotes,
} from "@/lib/cloudPull";

export type AppEdition = "both" | "teacher" | "student";

export interface EditionResponse {
  edition: AppEdition;
  lan_enabled: boolean;
  lan_ip: string | null;
  db_ready: boolean;
  supabase_url?: string | null;
  supabase_publishable_key?: string | null;
  teacher_api_token?: string | null;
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
  live_server_url?: string | null;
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
  email: string;
  status: "invited" | "joined";
  joined_at: string;
  attendance_count: number;
  submission_count: number;
}

export interface RosterEntryInput {
  full_name?: string;
  email?: string;
}

export interface BulkRosterResponse {
  class_id: string;
  added: RosterStudent[];
  added_count: number;
  skipped_count: number;
  students: RosterStudent[];
}

export interface ClassRosterResponse {
  class_id: string;
  students: RosterStudent[];
}

export interface JoinClassResponse {
  class: ClassRecord;
  enrollment: {
    id?: string;
    class_id: string;
    student_id: string;
    student_name: string;
    email?: string;
    status?: "invited" | "joined";
    joined_at: string;
  };
  active_room_code: string | null;
}

export interface QuizQuestionRecord {
  id: string;
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  points: number;
}

export interface CustomQuizRecord {
  id: string;
  class_id: string;
  title: string;
  time_limit_sec: number | null;
  is_published: boolean;
  questions: QuizQuestionRecord[];
  created_at: string;
  updated_at: string;
}

export interface CustomQuizPayload {
  title: string;
  time_limit_sec?: number | null;
  is_published?: boolean;
  questions: Array<{
    id?: string;
    question: string;
    options: string[];
    correct_index: number;
    explanation?: string;
    points?: number;
  }>;
}

export interface AssignmentRecord {
  id: string;
  class_id: string;
  title: string;
  description: string;
  doc_id: string | null;
  quiz_id: string | null;
  due_at: string | null;
  created_at: string;
}

export interface AssignmentPayload {
  title: string;
  description?: string;
  doc_id?: string | null;
  quiz_id?: string | null;
  due_at?: string | null;
}

export interface QuestionBreakdownItem {
  question_id: string;
  chosen_index: number | null;
  correct_index: number;
  is_correct: boolean;
  earned: number;
  points: number;
}

export interface SubmissionRecord {
  id: string;
  class_id: string;
  student_id: string;
  student_name: string;
  quiz_id: string | null;
  assignment_id: string | null;
  answers?: (number | null)[];
  score: number | null;
  max_score: number | null;
  teacher_feedback: string;
  submitted_at: string;
  graded_at: string | null;
  question_breakdown?: QuestionBreakdownItem[];
}

export interface SubmitWorkPayload {
  student_id: string;
  student_name: string;
  quiz_id?: string | null;
  assignment_id?: string | null;
  answers?: (number | null)[];
}

export interface GradebookItem {
  key: string;
  kind: "quiz" | "assignment";
  id: string;
  title: string;
  max_score: number | null;
  due_at?: string | null;
  quiz_id?: string | null;
}

export interface ClassGradebookResponse {
  class_id: string;
  class_name: string;
  class_code: string;
  students: RosterStudent[];
  items: GradebookItem[];
  submissions: SubmissionRecord[];
  matrix: Record<string, Record<string, SubmissionRecord | null>>;
  student_averages: Record<string, number | null>;
  summary: {
    enrolled_count: number;
    submission_count: number;
    graded_count: number;
    class_average_pct: number | null;
  };
}

export interface AssignmentTextSubmissionSummary {
  id: string;
  text_content: string;
  status: "submitted" | "graded";
  score: number | null;
  feedback: string;
  submitted_at: string;
  graded_at: string | null;
}

export interface AssignmentSubmissionRecord extends AssignmentTextSubmissionSummary {
  assignment_id: string;
  class_id: string;
  student_id: string;
  student_name: string;
}

export interface StudentWorkItem {
  class_id: string;
  class_name: string;
  class_code: string;
  kind: "quiz" | "assignment";
  id: string;
  title: string;
  description?: string;
  time_limit_sec?: number | null;
  questions?: QuizQuestionRecord[];
  doc_id?: string | null;
  quiz_id?: string | null;
  due_at?: string | null;
  submission?: AssignmentTextSubmissionSummary | null;
  latest_submission: SubmissionRecord | null;
}

export interface QuizSubmitResponse extends SubmissionRecord {
  total_points: number;
  results: QuestionBreakdownItem[];
}

export type AttendanceStatus = "present" | "late" | "excused" | "absent";

export interface AttendanceSession {
  session_id: string;
  room_code: string;
  started_at: string;
  student_count: number;
}

export interface AttendanceLog {
  id: string;
  class_id: string;
  session_id: string;
  room_code: string;
  student_id: string;
  student_name: string;
  joined_at: string;
  left_at: string | null;
  duration_sec: number | null;
  status: AttendanceStatus;
}

export interface AttendanceResponse {
  class_id: string;
  sessions: AttendanceSession[];
  logs: AttendanceLog[];
  summary: {
    total_sessions: number;
    unique_students: number;
    avg_duration_sec: number;
  };
}

export interface LiveDoubtItem {
  id: string;
  class_id: string | null;
  class_name?: string | null;
  student_id: string;
  student_name: string;
  mode: "live" | "async";
  doc_id: string | null;
  page_number: number | null;
  block_id: string | null;
  region_label: string | null;
  ai_attempt: string | null;
  question_text: string;
  question_audio_url?: string | null;
  status: "open" | "answered";
  reply_text: string | null;
  reply_audio_url?: string | null;
  synced?: boolean | number;
  created_at: string;
  replied_at: string | null;
}

export type DoubtRecord = LiveDoubtItem;

export interface StudyNoteRecord {
  id: string;
  class_id: string | null;
  session_id: string | null;
  doc_id: string | null;
  doc_title: string | null;
  page_number: number | null;
  block_id: string | null;
  section_title: string | null;
  transcript_text: string;
  summary_md: string;
  key_points: string[];
  created_at: string;
}

export interface GenerateStudyNotePayload {
  class_id?: string | null;
  session_id?: string | null;
  doc_id?: string | null;
  doc_title?: string | null;
  page_number?: number | null;
  block_id?: string | null;
  section_title?: string | null;
  textbook_context?: string;
  transcript_text?: string;
  lang?: "en" | "hi";
  audio?: Blob | null;
  audioFilename?: string;
}

export interface OfflinePendingDoubt {
  local_id: string;
  class_id: string;
  student_id: string;
  student_name: string;
  question_text: string;
  mode: "live" | "async";
  doc_id?: string | null;
  page_number?: number | null;
  block_id?: string | null;
  region_label?: string | null;
  ai_attempt?: string | null;
  audio_base64?: string | null;
  audio_mime?: string | null;
  audio_dropped_quota?: boolean;
  created_at: string;
}

export interface CreateDoubtPayload {
  student_id: string;
  student_name: string;
  question_text: string;
  mode?: "live" | "async";
  doc_id?: string | null;
  page_number?: number | null;
  block_id?: string | null;
  region_label?: string | null;
  ai_attempt?: string | null;
}

export class LmsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "LmsApiError";
    this.status = status;
  }
}

// Ephemeral in-memory Teacher API token (NEVER persisted to localStorage).
let teacherApiToken: string | null = null;

export function setTeacherApiToken(token: string | null): void {
  teacherApiToken = typeof token === "string" && token.trim() ? token.trim() : null;
}

export function getTeacherApiToken(): string | null {
  return teacherApiToken;
}

function withTeacherHeaders(
  base?: HeadersInit,
  serverBaseUrl?: string | null
): Headers | undefined {
  if (!teacherApiToken || normalizeServerBaseUrl(serverBaseUrl)) {
    return base ? new Headers(base) : undefined;
  }
  const headers = new Headers(base);
  headers.set("X-STEMSense-Teacher-Token", teacherApiToken);
  return headers;
}

function appendQueryParam(url: string, key: string, value: string): string {
  const hashIdx = url.indexOf("#");
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : "";
  const withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const sep = withoutHash.includes("?") ? "&" : "?";
  return `${withoutHash}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash}`;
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

async function settleLocal<T>(promise: Promise<T>): Promise<
  { ok: true; value: T } | { ok: false; error: unknown }
> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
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
    supabase_url: typeof data.supabase_url === "string" ? data.supabase_url : null,
    supabase_publishable_key:
      typeof data.supabase_publishable_key === "string"
        ? data.supabase_publishable_key
        : null,
    teacher_api_token:
      typeof data.teacher_api_token === "string" ? data.teacher_api_token : null,
  };
}

export async function fetchProfile(serverBaseUrl?: string | null): Promise<ProfileRecord> {
  const res = await fetch(buildApiUrl("/api/v1/profile", serverBaseUrl), {
    method: "GET",
    cache: "no-store",
    headers: withTeacherHeaders(undefined, serverBaseUrl),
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
    headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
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
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(buildApiUrl("/api/v1/classes", serverBaseUrl), {
          method: "GET",
          cache: "no-store",
          headers: withTeacherHeaders(undefined, serverBaseUrl),
        });
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load classes (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { classes?: ClassRecord[] };
        return Array.isArray(data.classes) ? data.classes : [];
      })()
    ),
    pullCloudClasses(),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function listStudentEnrolledClasses(
  studentId: string,
  serverBaseUrl?: string | null
): Promise<ClassRecord[]> {
  const res = await fetch(
    buildApiUrl(`/api/v1/students/${encodeURIComponent(studentId)}/classes`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load enrolled classes (HTTP ${res.status})`)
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
    headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create class (HTTP ${res.status})`)
    );
  }
  const created = (await res.json()) as ClassRecord;
  enqueueCloudSync("upsert_class", {
    id: created.id,
    code: created.code,
    name: created.name,
    subject: created.subject ?? null,
    teacher_name: created.teacher_name ?? null,
    active_room_code: created.active_room_code ?? null,
    created_at: created.created_at,
    updated_at: created.updated_at,
  });
  return created;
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
  payload: { student_id: string; student_name: string; email?: string },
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
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/roster`, serverBaseUrl),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load roster (HTTP ${res.status})`)
          );
        }
        return (await res.json()) as ClassRosterResponse;
      })()
    ),
    pullCloudRoster(classId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return { class_id: classId, students: remote };
    throw localRes.error;
  }
  if (!remote) return localRes.value;
  return {
    ...localRes.value,
    students: mergeRoster(localRes.value.students || [], remote),
  };
}

export async function addRosterStudent(
  classId: string,
  payload: RosterEntryInput,
  serverBaseUrl?: string | null
): Promise<RosterStudent> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/roster`, serverBaseUrl),
    {
      method: "POST",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to add student to roster (HTTP ${res.status})`)
    );
  }
  const added = (await res.json()) as RosterStudent;
  enqueueCloudSync("upsert_enrollment", {
    id: `${classId}-${added.student_id}`,
    class_id: classId,
    student_local_id: added.student_id,
    student_name: added.student_name,
    email: added.email || "",
    status: added.status || "invited",
    joined_at: added.joined_at || new Date().toISOString(),
  });
  return added;
}

export async function bulkAddRosterStudents(
  classId: string,
  entries: RosterEntryInput[],
  serverBaseUrl?: string | null
): Promise<BulkRosterResponse> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/roster/bulk`, serverBaseUrl),
    {
      method: "POST",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify({ entries }),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to bulk import roster (HTTP ${res.status})`)
    );
  }
  const resData = (await res.json()) as BulkRosterResponse;
  for (const s of resData.added || []) {
    enqueueCloudSync("upsert_enrollment", {
      id: `${classId}-${s.student_id}`,
      class_id: classId,
      student_local_id: s.student_id,
      student_name: s.student_name,
      email: s.email || "",
      status: s.status || "invited",
      joined_at: s.joined_at || new Date().toISOString(),
    });
  }
  return resData;
}

export async function removeRosterStudent(
  classId: string,
  studentId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; class_id: string; student_id: string }> {
  const res = await fetch(
    buildApiUrl(
      `/api/v1/classes/${encodeURIComponent(classId)}/roster/${encodeURIComponent(studentId)}`,
      serverBaseUrl
    ),
    {
      method: "DELETE",
      headers: withTeacherHeaders(undefined, serverBaseUrl),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to remove student from roster (HTTP ${res.status})`)
    );
  }
  const removed = (await res.json()) as { deleted: boolean; class_id: string; student_id: string };
  if (removed.deleted) {
    enqueueCloudSync("delete_enrollment", {
      class_id: classId,
      student_local_id: studentId,
    });
  }
  return removed;
}

export async function deleteClass(
  classId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}`, serverBaseUrl),
    {
      method: "DELETE",
      headers: withTeacherHeaders(undefined, serverBaseUrl),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete class (HTTP ${res.status})`)
    );
  }
  const deleted = (await res.json()) as { deleted: boolean; id: string };
  if (deleted.deleted) {
    await Promise.race([
      deleteClassFromCloud(classId),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  }
  return deleted;
}

export async function listClassQuizzes(
  classId: string,
  serverBaseUrl?: string | null
): Promise<CustomQuizRecord[]> {
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/quizzes`, serverBaseUrl),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load quizzes (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { quizzes?: CustomQuizRecord[] };
        return Array.isArray(data.quizzes) ? data.quizzes : [];
      })()
    ),
    pullCloudQuizzes(classId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function createCustomQuiz(
  classId: string,
  payload: CustomQuizPayload,
  serverBaseUrl?: string | null
): Promise<CustomQuizRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/quizzes`, serverBaseUrl),
    {
      method: "POST",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create quiz (HTTP ${res.status})`)
    );
  }
  const quiz = (await res.json()) as CustomQuizRecord;
  enqueueCloudSync("upsert_quiz", {
    id: quiz.id,
    class_id: quiz.class_id,
    title: quiz.title,
    time_limit_sec: quiz.time_limit_sec ?? null,
    questions_json: quiz.questions || [],
    is_published: Boolean(quiz.is_published),
    created_at: quiz.created_at,
    updated_at: quiz.updated_at,
  });
  return quiz;
}

export async function updateCustomQuiz(
  quizId: string,
  payload: Partial<CustomQuizPayload>,
  serverBaseUrl?: string | null
): Promise<CustomQuizRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/quizzes/${encodeURIComponent(quizId)}`, serverBaseUrl),
    {
      method: "PUT",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to update quiz (HTTP ${res.status})`)
    );
  }
  const updated = (await res.json()) as CustomQuizRecord;
  enqueueCloudSync("upsert_quiz", {
    id: updated.id,
    class_id: updated.class_id,
    title: updated.title,
    time_limit_sec: updated.time_limit_sec ?? null,
    questions_json: updated.questions || [],
    is_published: Boolean(updated.is_published),
    created_at: updated.created_at,
    updated_at: updated.updated_at,
  });
  return updated;
}

export async function deleteCustomQuiz(
  quizId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/quizzes/${encodeURIComponent(quizId)}`, serverBaseUrl),
    {
      method: "DELETE",
      headers: withTeacherHeaders(undefined, serverBaseUrl),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete quiz (HTTP ${res.status})`)
    );
  }
  const deleted = (await res.json()) as { deleted: boolean; id: string };
  if (deleted.deleted) {
    enqueueCloudSync("delete_quiz", { id: quizId });
  }
  return deleted;
}

export async function listClassAssignments(
  classId: string,
  serverBaseUrl?: string | null
): Promise<AssignmentRecord[]> {
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/assignments`, serverBaseUrl),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load assignments (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { assignments?: AssignmentRecord[] };
        return Array.isArray(data.assignments) ? data.assignments : [];
      })()
    ),
    pullCloudAssignments(classId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function createAssignment(
  classId: string,
  payload: AssignmentPayload,
  serverBaseUrl?: string | null
): Promise<AssignmentRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/assignments`, serverBaseUrl),
    {
      method: "POST",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create assignment (HTTP ${res.status})`)
    );
  }
  const assignment = (await res.json()) as AssignmentRecord;
  enqueueCloudSync("upsert_assignment", {
    id: assignment.id,
    class_id: assignment.class_id,
    title: assignment.title,
    description: assignment.description || "",
    doc_id: assignment.doc_id ?? null,
    quiz_id: assignment.quiz_id ?? null,
    due_at: assignment.due_at ?? null,
    created_at: assignment.created_at,
  });
  return assignment;
}

export async function deleteAssignment(
  assignmentId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/assignments/${encodeURIComponent(assignmentId)}`, serverBaseUrl),
    {
      method: "DELETE",
      headers: withTeacherHeaders(undefined, serverBaseUrl),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete assignment (HTTP ${res.status})`)
    );
  }
  const deleted = (await res.json()) as { deleted: boolean; id: string };
  if (deleted.deleted) {
    enqueueCloudSync("delete_assignment", { id: assignmentId });
  }
  return deleted;
}

export async function submitQuizAnswers(
  quizId: string,
  payload: {
    student_id: string;
    student_name?: string;
    answers: (number | null)[] | Record<string, number | null>;
    assignment_id?: string | null;
  },
  serverBaseUrl?: string | null
): Promise<QuizSubmitResponse> {
  const res = await fetch(
    buildApiUrl(`/api/v1/quizzes/${encodeURIComponent(quizId)}/submit`, serverBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to submit quiz (HTTP ${res.status})`)
    );
  }
  const saved = (await res.json()) as QuizSubmitResponse;
  enqueueCloudSync("upsert_submission", {
    id: saved.id,
    class_id: saved.class_id,
    quiz_id: saved.quiz_id ?? quizId,
    assignment_id: saved.assignment_id ?? payload.assignment_id ?? null,
    student_name: saved.student_name || payload.student_name || "Student",
    answers_json: payload.answers,
    score: saved.score ?? null,
    max_score: saved.total_points ?? saved.max_score ?? null,
    submitted_at: saved.submitted_at || new Date().toISOString(),
  });
  return saved;
}

export async function submitAssignmentText(
  assignmentId: string,
  payload: { student_id: string; student_name?: string; text_content: string },
  serverBaseUrl?: string | null
): Promise<AssignmentSubmissionRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/assignments/${encodeURIComponent(assignmentId)}/submit`, serverBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to submit assignment (HTTP ${res.status})`)
    );
  }
  const saved = (await res.json()) as AssignmentSubmissionRecord;
  enqueueCloudSync("upsert_assignment_submission", {
    id: saved.id,
    assignment_id: saved.assignment_id,
    class_id: saved.class_id,
    student_name: saved.student_name || payload.student_name || "Student",
    text_content: saved.text_content,
    status: saved.status || "submitted",
    score: saved.score ?? null,
    feedback: saved.feedback || "",
    submitted_at: saved.submitted_at,
    graded_at: saved.graded_at ?? null,
  });
  return saved;
}

export async function listAssignmentSubmissions(
  assignmentId: string,
  serverBaseUrl?: string | null
): Promise<AssignmentSubmissionRecord[]> {
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(
            `/api/v1/assignments/${encodeURIComponent(assignmentId)}/submissions`,
            serverBaseUrl
          ),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(
              res,
              `Failed to load assignment submissions (HTTP ${res.status})`
            )
          );
        }
        const data = (await res.json()) as { submissions?: AssignmentSubmissionRecord[] };
        return Array.isArray(data.submissions) ? data.submissions : [];
      })()
    ),
    pullCloudAssignmentSubmissions(assignmentId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function gradeAssignmentSubmission(
  assignmentId: string,
  submissionId: string,
  payload: { score: number; feedback?: string },
  serverBaseUrl?: string | null
): Promise<AssignmentSubmissionRecord> {
  const res = await fetch(
    buildApiUrl(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(submissionId)}/grade`,
      serverBaseUrl
    ),
    {
      method: "POST",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to grade assignment submission (HTTP ${res.status})`)
    );
  }
  const graded = (await res.json()) as AssignmentSubmissionRecord;
  enqueueCloudSync("update_assignment_grade", {
    id: graded.id,
    status: graded.status || "graded",
    score: graded.score ?? null,
    feedback: graded.feedback || "",
    graded_at: graded.graded_at ?? new Date().toISOString(),
  });
  return graded;
}

export async function submitClassWork(
  classId: string,
  payload: SubmitWorkPayload,
  serverBaseUrl?: string | null
): Promise<SubmissionRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/submissions`, serverBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to submit work (HTTP ${res.status})`)
    );
  }
  const saved = (await res.json()) as SubmissionRecord;
  enqueueCloudSync("upsert_submission", {
    id: saved.id,
    class_id: saved.class_id ?? classId,
    quiz_id: saved.quiz_id ?? payload.quiz_id ?? null,
    assignment_id: saved.assignment_id ?? payload.assignment_id ?? null,
    student_name: saved.student_name || payload.student_name || "Student",
    answers_json: saved.answers ?? payload.answers ?? [],
    score: saved.score ?? null,
    max_score: saved.max_score ?? null,
    submitted_at: saved.submitted_at || new Date().toISOString(),
  });
  return saved;
}

export async function listClassSubmissions(
  classId: string,
  options?: { quizId?: string; assignmentId?: string; serverBaseUrl?: string | null }
): Promise<SubmissionRecord[]> {
  const params = new URLSearchParams();
  if (options?.quizId) params.set("quiz_id", options.quizId);
  if (options?.assignmentId) params.set("assignment_id", options.assignmentId);
  const qs = params.toString();
  const path = `/api/v1/classes/${encodeURIComponent(classId)}/submissions${qs ? `?${qs}` : ""}`;
  const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
    method: "GET",
    cache: "no-store",
    headers: withTeacherHeaders(undefined, options?.serverBaseUrl),
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load submissions (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as { submissions?: SubmissionRecord[] };
  return Array.isArray(data.submissions) ? data.submissions : [];
}

export async function gradeSubmission(
  submissionId: string,
  payload: { score: number; max_score: number; teacher_feedback: string },
  serverBaseUrl?: string | null
): Promise<SubmissionRecord> {
  const res = await fetch(
    buildApiUrl(`/api/v1/submissions/${encodeURIComponent(submissionId)}/grade`, serverBaseUrl),
    {
      method: "PATCH",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to save grade (HTTP ${res.status})`)
    );
  }
  const graded = (await res.json()) as SubmissionRecord;
  enqueueCloudSync("update_submission_grade", {
    id: graded.id,
    score: graded.score ?? payload.score,
    max_score: graded.max_score ?? payload.max_score,
    teacher_feedback: graded.teacher_feedback ?? payload.teacher_feedback ?? "",
    graded_at: graded.graded_at ?? new Date().toISOString(),
  });
  return graded;
}

export async function getClassGradebook(
  classId: string,
  serverBaseUrl?: string | null
): Promise<ClassGradebookResponse> {
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/gradebook`, serverBaseUrl),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load gradebook (HTTP ${res.status})`)
          );
        }
        return (await res.json()) as ClassGradebookResponse;
      })()
    ),
    pullCloudGradebook(classId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  const local = localRes.value;
  if (!remote) return local;
  return {
    ...local,
    students: mergeRoster(local.students || [], remote.students || []),
    items: local.items?.length ? local.items : remote.items,
    submissions: mergeById(local.submissions || [], remote.submissions || []),
    matrix: { ...remote.matrix, ...local.matrix },
    student_averages: { ...remote.student_averages, ...local.student_averages },
    summary: remote.students.length >= (local.students?.length || 0) ? remote.summary : local.summary,
  };
}

export function getGradebookCsvUrl(classId: string, serverBaseUrl?: string | null): string {
  const url = buildApiUrl(
    `/api/v1/classes/${encodeURIComponent(classId)}/gradebook.csv`,
    serverBaseUrl
  );
  if (teacherApiToken && !normalizeServerBaseUrl(serverBaseUrl)) {
    return appendQueryParam(url, "teacher_token", teacherApiToken);
  }
  return url;
}

export async function listStudentWork(
  studentId: string,
  options?: { classId?: string | null; serverBaseUrl?: string | null }
): Promise<StudentWorkItem[]> {
  const qs = options?.classId ? `?class_id=${encodeURIComponent(options.classId)}` : "";
  const path = `/api/v1/students/${encodeURIComponent(studentId)}/work${qs}`;
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load student work (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { items?: StudentWorkItem[] };
        return Array.isArray(data.items) ? data.items : [];
      })()
    ),
    pullCloudStudentWork(),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function getClassAttendance(
  classId: string,
  options?: { sessionId?: string | null; serverBaseUrl?: string | null }
): Promise<AttendanceResponse> {
  const qs = options?.sessionId ? `?session_id=${encodeURIComponent(options.sessionId)}` : "";
  const path = `/api/v1/classes/${encodeURIComponent(classId)}/attendance${qs}`;
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
          method: "GET",
          cache: "no-store",
          headers: withTeacherHeaders(undefined, options?.serverBaseUrl),
        });
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load attendance (HTTP ${res.status})`)
          );
        }
        return (await res.json()) as AttendanceResponse;
      })()
    ),
    pullCloudAttendance(classId),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  const local = localRes.value;
  if (!remote) return local;
  return {
    ...local,
    logs: mergeById(local.logs || [], remote.logs || []),
    sessions: local.sessions?.length ? local.sessions : remote.sessions,
    summary: remote.logs.length >= (local.logs?.length || 0) ? remote.summary : local.summary,
  };
}

export async function updateAttendanceStatus(
  attendanceId: string,
  status: AttendanceStatus,
  serverBaseUrl?: string | null
): Promise<AttendanceLog> {
  const res = await fetch(
    buildApiUrl(`/api/v1/attendance/${encodeURIComponent(attendanceId)}`, serverBaseUrl),
    {
      method: "PATCH",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify({ status }),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to update attendance (HTTP ${res.status})`)
    );
  }
  const updated = (await res.json()) as AttendanceLog;
  enqueueCloudSync("upsert_attendance", {
    id: updated.id,
    status: updated.status,
  });
  return updated;
}

export function getAttendanceCsvUrl(classId: string, serverBaseUrl?: string | null): string {
  const url = buildApiUrl(
    `/api/v1/classes/${encodeURIComponent(classId)}/attendance.csv`,
    serverBaseUrl
  );
  if (teacherApiToken && !normalizeServerBaseUrl(serverBaseUrl)) {
    return appendQueryParam(url, "teacher_token", teacherApiToken);
  }
  return url;
}

export async function createClassDoubt(
  classId: string,
  payload: CreateDoubtPayload,
  serverBaseUrl?: string | null
): Promise<LiveDoubtItem> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/doubts`, serverBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to raise doubt (HTTP ${res.status})`)
    );
  }
  const created = (await res.json()) as LiveDoubtItem;
  enqueueCloudSync("upsert_doubt", {
    id: created.id,
    class_id: created.class_id ?? classId,
    student_name: created.student_name || payload.student_name,
    mode: created.mode || payload.mode || "async",
    doc_id: created.doc_id ?? null,
    page_number: created.page_number ?? null,
    block_id: created.block_id ?? null,
    region_label: created.region_label ?? null,
    ai_attempt: created.ai_attempt ?? null,
    question_text: created.question_text || payload.question_text,
    status: created.status || "open",
    reply_text: created.reply_text ?? null,
    created_at: created.created_at,
  });
  return created;
}

export async function listClassDoubts(
  classId: string,
  options?: { status?: "open" | "answered"; mode?: "live" | "async"; serverBaseUrl?: string | null }
): Promise<LiveDoubtItem[]> {
  const params = new URLSearchParams();
  if (options?.status) params.set("status", options.status);
  if (options?.mode) params.set("mode", options.mode);
  const qs = params.toString();
  const path = `/api/v1/classes/${encodeURIComponent(classId)}/doubts${qs ? `?${qs}` : ""}`;
  const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
    method: "GET",
    cache: "no-store",
    headers: withTeacherHeaders(undefined, options?.serverBaseUrl),
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load doubts (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as { doubts?: LiveDoubtItem[] };
  return Array.isArray(data.doubts) ? data.doubts : [];
}

export async function resolveClassDoubt(
  doubtId: string,
  replyText?: string | null,
  serverBaseUrl?: string | null
): Promise<LiveDoubtItem> {
  const res = await fetch(
    buildApiUrl(`/api/v1/doubts/${encodeURIComponent(doubtId)}/resolve`, serverBaseUrl),
    {
      method: "PATCH",
      headers: withTeacherHeaders({ "Content-Type": "application/json" }, serverBaseUrl),
      body: JSON.stringify({ reply_text: replyText ?? null }),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to resolve doubt (HTTP ${res.status})`)
    );
  }
  const resolved = (await res.json()) as LiveDoubtItem;
  enqueueCloudSync("update_doubt_reply", {
    id: resolved.id,
    status: "answered",
    reply_text: resolved.reply_text ?? replyText ?? null,
    replied_at: resolved.replied_at ?? new Date().toISOString(),
  });
  return resolved;
}

// --- Phase 4: Study Notes & Audio Doubts ---

export function resolveDoubtAudioUrl(
  url?: string | null,
  serverBaseUrl?: string | null,
  studentId?: string | null
): string | null {
  if (!url) return null;
  const isHttp = /^https?:\/\//i.test(url);
  if (isHttp && !url.includes("/api/v1/doubts/")) {
    return url;
  }
  const resolved = isHttp ? url : buildApiUrl(url, serverBaseUrl);
  const cleanStudentId = typeof studentId === "string" && studentId.trim() ? studentId.trim() : null;
  if (cleanStudentId) {
    return appendQueryParam(resolved, "student_id", cleanStudentId);
  }
  if (teacherApiToken && !normalizeServerBaseUrl(serverBaseUrl)) {
    return appendQueryParam(resolved, "teacher_token", teacherApiToken);
  }
  return resolved;
}

export function getStudyNoteExportUrl(noteId: string, serverBaseUrl?: string | null): string {
  return buildApiUrl(`/api/v1/study-notes/${encodeURIComponent(noteId)}/export.md`, serverBaseUrl);
}

export async function generateStudyNote(
  payload: GenerateStudyNotePayload,
  serverBaseUrl?: string | null
): Promise<StudyNoteRecord> {
  const endpoint = buildApiUrl("/api/v1/study-notes/generate", serverBaseUrl);
  let res: Response;
  if (payload.audio) {
    const fd = new FormData();
    if (payload.class_id) fd.append("class_id", payload.class_id);
    if (payload.session_id) fd.append("session_id", payload.session_id);
    if (payload.doc_id) fd.append("doc_id", payload.doc_id);
    if (payload.doc_title) fd.append("doc_title", payload.doc_title);
    if (payload.page_number !== null && payload.page_number !== undefined) {
      fd.append("page_number", String(payload.page_number));
    }
    if (payload.block_id) fd.append("block_id", payload.block_id);
    if (payload.section_title) fd.append("section_title", payload.section_title);
    if (payload.textbook_context) fd.append("textbook_context", payload.textbook_context);
    if (payload.transcript_text) fd.append("transcript_text", payload.transcript_text);
    fd.append("lang", payload.lang || "en");
    fd.append("audio", payload.audio, payload.audioFilename || "lecture-chunk.webm");
    res = await fetch(endpoint, { method: "POST", body: fd });
  } else {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        class_id: payload.class_id ?? null,
        session_id: payload.session_id ?? null,
        doc_id: payload.doc_id ?? null,
        doc_title: payload.doc_title ?? null,
        page_number: payload.page_number ?? null,
        block_id: payload.block_id ?? null,
        section_title: payload.section_title ?? null,
        textbook_context: payload.textbook_context ?? "",
        transcript_text: payload.transcript_text ?? "",
        lang: payload.lang || "en",
      }),
    });
  }
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to generate study note (HTTP ${res.status})`)
    );
  }
  const note = (await res.json()) as StudyNoteRecord;
  enqueueCloudSync("upsert_study_note", {
    id: note.id,
    class_id: note.class_id ?? null,
    session_id: note.session_id ?? null,
    doc_id: note.doc_id ?? null,
    doc_title: note.doc_title ?? null,
    page_number: note.page_number ?? null,
    block_id: note.block_id ?? null,
    section_title: note.section_title ?? null,
    transcript_text: note.transcript_text || "",
    summary_md: note.summary_md || "",
    key_points_json: note.key_points || [],
    created_at: note.created_at,
  });
  return note;
}

export async function listStudyNotes(
  options?: { docId?: string | null; classId?: string | null; sessionId?: string | null; serverBaseUrl?: string | null }
): Promise<StudyNoteRecord[]> {
  const params = new URLSearchParams();
  if (options?.docId) params.set("doc_id", options.docId);
  if (options?.classId) params.set("class_id", options.classId);
  if (options?.sessionId) params.set("session_id", options.sessionId);
  const qs = params.toString();
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/study-notes${qs ? `?${qs}` : ""}`, options?.serverBaseUrl),
          { method: "GET", cache: "no-store" }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load study notes (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { notes?: StudyNoteRecord[] };
        return Array.isArray(data.notes) ? data.notes : [];
      })()
    ),
    pullCloudStudyNotes({
      docId: options?.docId,
      classId: options?.classId,
      sessionId: options?.sessionId,
    }),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function deleteStudyNote(
  noteId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(buildApiUrl(`/api/v1/study-notes/${encodeURIComponent(noteId)}`, serverBaseUrl), {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete study note (HTTP ${res.status})`)
    );
  }
  const deleted = (await res.json()) as { deleted: boolean; id: string };
  if (deleted.deleted) {
    enqueueCloudSync("delete_study_note", { id: noteId });
  }
  return deleted;
}

export async function submitAudioDoubt(
  payload: {
    class_id: string;
    student_id: string;
    student_name: string;
    question_text?: string;
    mode?: "live" | "async";
    doc_id?: string | null;
    page_number?: number | null;
    block_id?: string | null;
    region_label?: string | null;
    ai_attempt?: string | null;
    lang?: "en" | "hi";
    audio?: Blob | null;
    audioFilename?: string;
  },
  serverBaseUrl?: string | null
): Promise<DoubtRecord> {
  const fd = new FormData();
  fd.append("class_id", payload.class_id);
  fd.append("student_id", payload.student_id);
  fd.append("student_name", payload.student_name);
  fd.append("mode", payload.mode || "async");
  fd.append("lang", payload.lang || "en");
  if (payload.question_text) fd.append("question_text", payload.question_text);
  if (payload.doc_id) fd.append("doc_id", payload.doc_id);
  if (payload.page_number !== null && payload.page_number !== undefined) {
    fd.append("page_number", String(payload.page_number));
  }
  if (payload.block_id) fd.append("block_id", payload.block_id);
  if (payload.region_label) fd.append("region_label", payload.region_label);
  if (payload.ai_attempt) fd.append("ai_attempt", payload.ai_attempt);
  if (payload.audio) fd.append("audio", payload.audio, payload.audioFilename || "doubt.webm");

  const res = await fetch(buildApiUrl("/api/v1/doubts/audio", serverBaseUrl), {
    method: "POST",
    body: fd,
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to submit doubt (HTTP ${res.status})`)
    );
  }
  const created = (await res.json()) as DoubtRecord;
  void (async () => {
    let storagePath: string | null = null;
    if (payload.audio) {
      const ext = (payload.audioFilename || "doubt.webm").split(".").pop() || "webm";
      storagePath = await uploadDoubtAudioToCloud(payload.audio, created.id, ext);
    }
    enqueueCloudSync("upsert_doubt", {
      id: created.id,
      class_id: created.class_id ?? payload.class_id,
      student_name: created.student_name || payload.student_name,
      mode: created.mode || payload.mode || "async",
      doc_id: created.doc_id ?? null,
      page_number: created.page_number ?? null,
      block_id: created.block_id ?? null,
      region_label: created.region_label ?? null,
      ai_attempt: created.ai_attempt ?? null,
      question_text: created.question_text || "",
      question_audio_url: storagePath,
      status: created.status || "open",
      reply_text: created.reply_text ?? null,
      created_at: created.created_at,
    });
  })();
  return created;
}

export async function replyToDoubt(
  doubtId: string,
  payload: {
    reply_text?: string;
    lang?: "en" | "hi";
    audio?: Blob | null;
    audioFilename?: string;
  },
  serverBaseUrl?: string | null
): Promise<DoubtRecord> {
  const fd = new FormData();
  fd.append("lang", payload.lang || "en");
  if (payload.reply_text) fd.append("reply_text", payload.reply_text);
  if (payload.audio) fd.append("audio", payload.audio, payload.audioFilename || "reply.webm");

  const res = await fetch(
    buildApiUrl(`/api/v1/doubts/${encodeURIComponent(doubtId)}/reply`, serverBaseUrl),
    {
      method: "POST",
      headers: withTeacherHeaders(undefined, serverBaseUrl),
      body: fd,
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to send reply (HTTP ${res.status})`)
    );
  }
  const updated = (await res.json()) as DoubtRecord;
  void (async () => {
    let replyPath: string | null = null;
    if (payload.audio) {
      const ext = (payload.audioFilename || "reply.webm").split(".").pop() || "webm";
      replyPath = await uploadDoubtAudioToCloud(payload.audio, `${updated.id}-reply`, ext);
    }
    enqueueCloudSync("update_doubt_reply", {
      id: updated.id,
      status: "answered",
      reply_text: updated.reply_text ?? payload.reply_text ?? null,
      ...(replyPath ? { reply_audio_url: replyPath } : {}),
      replied_at: updated.replied_at ?? new Date().toISOString(),
    });
  })();
  return updated;
}

export async function listStudentDoubts(
  studentId: string,
  options?: { classId?: string | null; status?: "open" | "answered"; serverBaseUrl?: string | null }
): Promise<DoubtRecord[]> {
  const params = new URLSearchParams();
  if (options?.classId) params.set("class_id", options.classId);
  if (options?.status) params.set("status", options.status);
  const qs = params.toString();
  const path = `/api/v1/students/${encodeURIComponent(studentId)}/doubts${qs ? `?${qs}` : ""}`;
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load student doubts (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { doubts?: DoubtRecord[] };
        return Array.isArray(data.doubts) ? data.doubts : [];
      })()
    ),
    pullCloudDoubts({
      classId: options?.classId,
      status: options?.status,
      studentOnly: true,
    }),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

export async function listAllTeacherDoubts(
  options?: { classId?: string | null; status?: "open" | "answered"; mode?: "live" | "async"; serverBaseUrl?: string | null }
): Promise<DoubtRecord[]> {
  const params = new URLSearchParams();
  if (options?.classId) params.set("class_id", options.classId);
  if (options?.status) params.set("status", options.status);
  if (options?.mode) params.set("mode", options.mode);
  const qs = params.toString();
  const [localRes, remote] = await Promise.all([
    settleLocal(
      (async () => {
        const res = await fetch(
          buildApiUrl(`/api/v1/doubts${qs ? `?${qs}` : ""}`, options?.serverBaseUrl),
          {
            method: "GET",
            cache: "no-store",
            headers: withTeacherHeaders(undefined, options?.serverBaseUrl),
          }
        );
        if (!res.ok) {
          throw new LmsApiError(
            res.status,
            await parseErrorDetail(res, `Failed to load doubts inbox (HTTP ${res.status})`)
          );
        }
        const data = (await res.json()) as { doubts?: DoubtRecord[] };
        return Array.isArray(data.doubts) ? data.doubts : [];
      })()
    ),
    pullCloudDoubts({
      classId: options?.classId,
      status: options?.status,
      mode: options?.mode,
      studentOnly: false,
    }),
  ]);
  if (!localRes.ok) {
    if (remote !== null) return remote;
    throw localRes.error;
  }
  return remote ? mergeById(localRes.value, remote) : localRes.value;
}

// --- Offline Doubt Queue (localStorage) ---

const OFFLINE_DOUBTS_KEY = "stemsense_offline_doubts_v1";

export function getPendingOfflineDoubts(): OfflinePendingDoubt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_DOUBTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflinePendingDoubt[]) : [];
  } catch {
    return [];
  }
}

const MAX_OFFLINE_AUDIO_BASE64_LEN = 2_500_000;

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    e.code === 22 ||
    e.code === 1014
  );
}

export function queueOfflineDoubt(
  item: Omit<OfflinePendingDoubt, "local_id" | "created_at">
): OfflinePendingDoubt {
  const oversized =
    typeof item.audio_base64 === "string" &&
    item.audio_base64.length > MAX_OFFLINE_AUDIO_BASE64_LEN;
  const entry: OfflinePendingDoubt = {
    ...item,
    ...(oversized
      ? { audio_base64: null, audio_mime: null, audio_dropped_quota: true }
      : {}),
    local_id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    created_at: new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    const existing = getPendingOfflineDoubts();
    try {
      window.localStorage.setItem(
        OFFLINE_DOUBTS_KEY,
        JSON.stringify([entry, ...existing])
      );
    } catch (err) {
      if (isQuotaExceededError(err) || entry.audio_base64) {
        const textOnly: OfflinePendingDoubt = {
          ...entry,
          audio_base64: null,
          audio_mime: null,
          audio_dropped_quota: true,
        };
        try {
          window.localStorage.setItem(
            OFFLINE_DOUBTS_KEY,
            JSON.stringify([textOnly, ...existing])
          );
        } catch {
          // Storage completely full; still return textOnly flag cleanly.
        }
        return textOnly;
      }
    }
  }
  return entry;
}

export function removePendingOfflineDoubt(localId: string): void {
  if (typeof window === "undefined") return;
  try {
    const filtered = getPendingOfflineDoubts().filter((d) => d.local_id !== localId);
    window.localStorage.setItem(OFFLINE_DOUBTS_KEY, JSON.stringify(filtered));
  } catch {
    // ignore
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.includes(",") ? result.split(",")[1] || "" : result);
    };
    reader.onerror = () => reject(new Error("Could not read audio blob"));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mime = "audio/webm"): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function syncPendingOfflineDoubts(serverBaseUrl?: string | null): Promise<{ syncedCount: number; failedCount: number }> {
  const queue = getPendingOfflineDoubts();
  let syncedCount = 0;
  let failedCount = 0;
  for (const item of queue) {
    try {
      const audioBlob = item.audio_base64 ? base64ToBlob(item.audio_base64, item.audio_mime || "audio/webm") : null;
      await submitAudioDoubt(
        {
          class_id: item.class_id,
          student_id: item.student_id,
          student_name: item.student_name,
          question_text: item.question_text,
          mode: item.mode,
          doc_id: item.doc_id,
          page_number: item.page_number,
          block_id: item.block_id,
          region_label: item.region_label,
          ai_attempt: item.ai_attempt,
          audio: audioBlob,
        },
        serverBaseUrl
      );
      removePendingOfflineDoubt(item.local_id);
      syncedCount += 1;
    } catch {
      failedCount += 1;
    }
  }
  return { syncedCount, failedCount };
}
