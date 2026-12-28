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
  latest_submission: SubmissionRecord | null;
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
  student_id: string;
  student_name: string;
  mode: "live" | "async";
  doc_id: string | null;
  page_number: number | null;
  block_id: string | null;
  region_label: string | null;
  ai_attempt: string | null;
  question_text: string;
  status: "open" | "answered";
  reply_text: string | null;
  created_at: string;
  replied_at: string | null;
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

export async function listClassQuizzes(
  classId: string,
  serverBaseUrl?: string | null
): Promise<CustomQuizRecord[]> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/quizzes`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load quizzes (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as { quizzes?: CustomQuizRecord[] };
  return Array.isArray(data.quizzes) ? data.quizzes : [];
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create quiz (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as CustomQuizRecord;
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to update quiz (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as CustomQuizRecord;
}

export async function deleteCustomQuiz(
  quizId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/quizzes/${encodeURIComponent(quizId)}`, serverBaseUrl),
    { method: "DELETE" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete quiz (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as { deleted: boolean; id: string };
}

export async function listClassAssignments(
  classId: string,
  serverBaseUrl?: string | null
): Promise<AssignmentRecord[]> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/assignments`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load assignments (HTTP ${res.status})`)
    );
  }
  const data = (await res.json()) as { assignments?: AssignmentRecord[] };
  return Array.isArray(data.assignments) ? data.assignments : [];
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to create assignment (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as AssignmentRecord;
}

export async function deleteAssignment(
  assignmentId: string,
  serverBaseUrl?: string | null
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(
    buildApiUrl(`/api/v1/assignments/${encodeURIComponent(assignmentId)}`, serverBaseUrl),
    { method: "DELETE" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to delete assignment (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as { deleted: boolean; id: string };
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
  return (await res.json()) as SubmissionRecord;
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to save grade (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as SubmissionRecord;
}

export async function getClassGradebook(
  classId: string,
  serverBaseUrl?: string | null
): Promise<ClassGradebookResponse> {
  const res = await fetch(
    buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/gradebook`, serverBaseUrl),
    { method: "GET", cache: "no-store" }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load gradebook (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as ClassGradebookResponse;
}

export function getGradebookCsvUrl(classId: string, serverBaseUrl?: string | null): string {
  return buildApiUrl(`/api/v1/classes/${encodeURIComponent(classId)}/gradebook.csv`, serverBaseUrl);
}

export async function listStudentWork(
  studentId: string,
  options?: { classId?: string | null; serverBaseUrl?: string | null }
): Promise<StudentWorkItem[]> {
  const qs = options?.classId ? `?class_id=${encodeURIComponent(options.classId)}` : "";
  const path = `/api/v1/students/${encodeURIComponent(studentId)}/work${qs}`;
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
}

export async function getClassAttendance(
  classId: string,
  options?: { sessionId?: string | null; serverBaseUrl?: string | null }
): Promise<AttendanceResponse> {
  const qs = options?.sessionId ? `?session_id=${encodeURIComponent(options.sessionId)}` : "";
  const path = `/api/v1/classes/${encodeURIComponent(classId)}/attendance${qs}`;
  const res = await fetch(buildApiUrl(path, options?.serverBaseUrl), {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to load attendance (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as AttendanceResponse;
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to update attendance (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as AttendanceLog;
}

export function getAttendanceCsvUrl(classId: string, serverBaseUrl?: string | null): string {
  return buildApiUrl(
    `/api/v1/classes/${encodeURIComponent(classId)}/attendance.csv`,
    serverBaseUrl
  );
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
  return (await res.json()) as LiveDoubtItem;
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reply_text: replyText ?? null }),
    }
  );
  if (!res.ok) {
    throw new LmsApiError(
      res.status,
      await parseErrorDetail(res, `Failed to resolve doubt (HTTP ${res.status})`)
    );
  }
  return (await res.json()) as LiveDoubtItem;
}
