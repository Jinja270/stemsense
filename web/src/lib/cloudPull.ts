"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabaseClient";
import type {
  AssignmentRecord,
  AssignmentSubmissionRecord,
  AttendanceLog,
  AttendanceResponse,
  AttendanceSession,
  AttendanceStatus,
  ClassGradebookResponse,
  ClassRecord,
  CustomQuizRecord,
  DoubtRecord,
  GradebookItem,
  RosterStudent,
  StudentWorkItem,
  StudyNoteRecord,
  SubmissionRecord,
} from "@/lib/lmsClient";

const CLOUD_PULL_TIMEOUT_MS = 3000;

interface CachedCloudSession {
  userId: string;
  email: string;
}

let cachedSession: CachedCloudSession | null | undefined;
let subscribedClient: SupabaseClient | null = null;
let unsubscribeAuth: (() => void) | null = null;

function ensureAuthSubscription(client: SupabaseClient): void {
  if (subscribedClient === client) return;
  if (unsubscribeAuth) {
    unsubscribeAuth();
    unsubscribeAuth = null;
  }
  subscribedClient = client;
  cachedSession = undefined;
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    cachedSession = session?.user
      ? { userId: session.user.id, email: (session.user.email || "").toLowerCase() }
      : null;
  });
  unsubscribeAuth = () => data.subscription.unsubscribe();
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function getSignedSession(): Promise<CachedCloudSession | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const client = getSupabaseClient();
  if (!client) return null;
  ensureAuthSubscription(client);
  if (cachedSession !== undefined) return cachedSession;
  try {
    const { data } = await client.auth.getSession();
    const user = data.session?.user;
    cachedSession = user
      ? { userId: user.id, email: (user.email || "").toLowerCase() }
      : null;
    return cachedSession;
  } catch {
    return null;
  }
}

export async function isCloudSignedIn(): Promise<boolean> {
  return (await getSignedSession()) !== null;
}

export async function getCloudUserId(): Promise<string | null> {
  const s = await getSignedSession();
  return s?.userId ?? null;
}

export function mergeById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) map.set(item.id, item);
  return Array.from(map.values());
}

export function mergeRoster(local: RosterStudent[], remote: RosterStudent[]): RosterStudent[] {
  const map = new Map<string, RosterStudent>();
  const keyOf = (s: RosterStudent) =>
    (s.email && s.email.trim().toLowerCase()) || `${s.student_id}`;
  for (const s of local) map.set(keyOf(s), s);
  for (const r of remote) {
    const k = keyOf(r);
    const prev = map.get(k);
    if (!prev || r.status === "joined") {
      map.set(k, r);
    }
  }
  return Array.from(map.values());
}

async function resolveAudioUrl(raw: string | null | undefined): Promise<string | null> {
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw) || raw.startsWith("/")) return raw;
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.storage
      .from("doubt-audio")
      .createSignedUrl(raw, 3600);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

export async function pullCloudClasses(): Promise<ClassRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      let rows: Array<Record<string, unknown>> | null = null;
      const res = await client
        .from("classes")
        .select(
          "id, code, name, subject, teacher_name, active_room_code, live_server_url, created_at, updated_at"
        )
        .order("created_at", { ascending: false });
      if (res.error && /live_server_url/i.test(res.error.message || "")) {
        const fb = await client
          .from("classes")
          .select("id, code, name, subject, teacher_name, active_room_code, created_at, updated_at")
          .order("created_at", { ascending: false });
        if (fb.error || !Array.isArray(fb.data)) return null;
        rows = fb.data as Array<Record<string, unknown>>;
      } else if (res.error || !Array.isArray(res.data)) {
        return null;
      } else {
        rows = res.data as Array<Record<string, unknown>>;
      }
      if (rows.length === 0) return [];

      const ids = rows.map((r) => String(r.id));
      const [enrRes, asgRes, quizRes, dbtRes] = await Promise.all([
        client.from("enrollments").select("class_id").in("class_id", ids),
        client.from("assignments").select("class_id").in("class_id", ids),
        client.from("custom_quizzes").select("class_id").in("class_id", ids),
        client.from("doubts").select("class_id").in("class_id", ids).eq("status", "open"),
      ]);

      const countBy = (arr: Array<{ class_id: string }> | null | undefined) => {
        const m = new Map<string, number>();
        for (const r of arr || []) m.set(r.class_id, (m.get(r.class_id) || 0) + 1);
        return m;
      };
      const enrMap = countBy(enrRes.data);
      const asgMap = countBy(asgRes.data);
      const quizMap = countBy(quizRes.data);
      const dbtMap = countBy(dbtRes.data);

      return rows.map((r) => {
        const id = String(r.id);
        return {
          id,
          code: String(r.code || ""),
          name: String(r.name || ""),
          subject: String(r.subject || ""),
          teacher_name: String(r.teacher_name || ""),
          active_room_code:
            typeof r.active_room_code === "string" && r.active_room_code
              ? r.active_room_code
              : null,
          live_server_url:
            typeof r.live_server_url === "string" && r.live_server_url
              ? r.live_server_url
              : null,
          created_at: String(r.created_at || ""),
          updated_at: String(r.updated_at || ""),
          enrolled_count: enrMap.get(id) || 0,
          assignments_count: asgMap.get(id) || 0,
          quizzes_count: quizMap.get(id) || 0,
          open_doubts_count: dbtMap.get(id) || 0,
        };
      });
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudRoster(classId: string): Promise<RosterStudent[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data, error } = await client
        .from("enrollments")
        .select("id, class_id, student_id, student_local_id, student_name, email, status, joined_at")
        .eq("class_id", classId)
        .order("joined_at", { ascending: true });
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => ({
        class_id: r.class_id,
        student_id: r.student_id || r.student_local_id || r.id,
        student_name: r.student_name,
        email: r.email || "",
        status: r.status === "joined" ? "joined" : "invited",
        joined_at: r.joined_at,
        attendance_count: 0,
        submission_count: 0,
      }));
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudQuizzes(classId: string): Promise<CustomQuizRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data, error } = await client
        .from("custom_quizzes")
        .select("id, class_id, title, time_limit_sec, questions_json, is_published, created_at, updated_at")
        .eq("class_id", classId)
        .order("created_at", { ascending: false });
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => ({
        id: r.id,
        class_id: r.class_id,
        title: r.title,
        time_limit_sec: r.time_limit_sec ?? null,
        questions: Array.isArray(r.questions_json) ? r.questions_json : [],
        is_published: Boolean(r.is_published),
        created_at: r.created_at,
        updated_at: r.updated_at,
      }));
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudAssignments(classId: string): Promise<AssignmentRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data, error } = await client
        .from("assignments")
        .select("id, class_id, title, description, doc_id, quiz_id, due_at, created_at")
        .eq("class_id", classId)
        .order("created_at", { ascending: false });
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => ({
        id: r.id,
        class_id: r.class_id,
        title: r.title,
        description: r.description || "",
        doc_id: r.doc_id ?? null,
        quiz_id: r.quiz_id ?? null,
        due_at: r.due_at ?? null,
        created_at: r.created_at,
      }));
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudAssignmentSubmissions(
  assignmentId: string
): Promise<AssignmentSubmissionRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data, error } = await client
        .from("assignment_submissions")
        .select(
          "id, assignment_id, class_id, student_id, student_name, text_content, status, score, feedback, submitted_at, graded_at"
        )
        .eq("assignment_id", assignmentId)
        .order("submitted_at", { ascending: false });
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => ({
        id: r.id,
        assignment_id: r.assignment_id,
        class_id: r.class_id,
        student_id: r.student_id,
        student_name: r.student_name,
        text_content: r.text_content,
        status: r.status === "graded" ? "graded" : "submitted",
        score: r.score === null ? null : Number(r.score),
        feedback: r.feedback || "",
        submitted_at: r.submitted_at,
        graded_at: r.graded_at ?? null,
      }));
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudStudentWork(): Promise<StudentWorkItem[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data: classes, error: cErr } = await client
        .from("classes")
        .select("id, code, name")
        .order("created_at", { ascending: false });
      if (cErr || !Array.isArray(classes) || classes.length === 0) return [];

      const classIds = classes.map((c) => c.id);
      const classMap = new Map(classes.map((c) => [c.id, c]));

      const [quizzesRes, assignmentsRes, subsRes, textSubsRes] = await Promise.all([
        client
          .from("custom_quizzes")
          .select("id, class_id, title, time_limit_sec, questions_json, is_published, created_at")
          .in("class_id", classIds)
          .eq("is_published", true),
        client
          .from("assignments")
          .select("id, class_id, title, description, doc_id, quiz_id, due_at, created_at")
          .in("class_id", classIds),
        client
          .from("submissions")
          .select(
            "id, class_id, quiz_id, assignment_id, student_id, student_name, answers_json, score, max_score, teacher_feedback, graded_at, submitted_at"
          )
          .eq("student_id", session.userId)
          .in("class_id", classIds),
        client
          .from("assignment_submissions")
          .select(
            "id, assignment_id, text_content, status, score, feedback, submitted_at, graded_at"
          )
          .eq("student_id", session.userId)
          .in("class_id", classIds),
      ]);

      const subByQuiz = new Map<string, NonNullable<typeof subsRes.data>[number]>();
      for (const s of subsRes.data || []) {
        if (s.quiz_id) subByQuiz.set(s.quiz_id, s);
      }
      const textSubByAssignment = new Map<
        string,
        NonNullable<typeof textSubsRes.data>[number]
      >();
      for (const s of textSubsRes.data || []) {
        textSubByAssignment.set(s.assignment_id, s);
      }

      const quizIds = new Set((quizzesRes.data || []).map((q) => q.id));
      const items: StudentWorkItem[] = [];

      for (const q of quizzesRes.data || []) {
        const cls = classMap.get(q.class_id);
        const sub = subByQuiz.get(q.id);
        items.push({
          kind: "quiz",
          id: q.id,
          class_id: q.class_id,
          class_name: cls?.name || "Class",
          class_code: cls?.code || "",
          title: q.title,
          description: "",
          due_at: null,
          time_limit_sec: q.time_limit_sec ?? null,
          quiz_id: q.id,
          doc_id: null,
          questions: Array.isArray(q.questions_json) ? q.questions_json : [],
          latest_submission: sub
            ? {
                id: sub.id,
                class_id: sub.class_id,
                quiz_id: sub.quiz_id,
                assignment_id: sub.assignment_id,
                student_id: sub.student_id,
                student_name: sub.student_name,
                answers: sub.answers_json || {},
                score: sub.score === null ? null : Number(sub.score),
                max_score: sub.max_score === null ? null : Number(sub.max_score),
                teacher_feedback: sub.teacher_feedback || "",
                graded_at: sub.graded_at ?? null,
                submitted_at: sub.submitted_at,
              }
            : null,
        });
      }

      for (const a of assignmentsRes.data || []) {
        if (a.quiz_id && quizIds.has(a.quiz_id)) continue;
        const cls = classMap.get(a.class_id);
        const tsub = textSubByAssignment.get(a.id);
        items.push({
          kind: "assignment",
          id: a.id,
          class_id: a.class_id,
          class_name: cls?.name || "Class",
          class_code: cls?.code || "",
          title: a.title,
          description: a.description || "",
          due_at: a.due_at ?? null,
          time_limit_sec: null,
          quiz_id: a.quiz_id ?? null,
          doc_id: a.doc_id ?? null,
          questions: [],
          latest_submission: null,
          submission: tsub
            ? {
                id: tsub.id,
                text_content: tsub.text_content,
                status: tsub.status === "graded" ? "graded" : "submitted",
                score: tsub.score === null ? null : Number(tsub.score),
                feedback: tsub.feedback || "",
                submitted_at: tsub.submitted_at,
                graded_at: tsub.graded_at ?? null,
              }
            : null,
        });
      }

      return items;
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudDoubts(options?: {
  classId?: string | null;
  status?: "open" | "answered";
  mode?: "live" | "async";
  studentOnly?: boolean;
}): Promise<DoubtRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      let q = client
        .from("doubts")
        .select(
          "id, class_id, student_id, student_name, mode, doc_id, page_number, block_id, region_label, ai_attempt, question_text, question_audio_url, status, reply_text, reply_audio_url, created_at, replied_at"
        )
        .order("created_at", { ascending: false });
      if (options?.studentOnly) q = q.eq("student_id", session.userId);
      if (options?.classId) q = q.eq("class_id", options.classId);
      if (options?.status) q = q.eq("status", options.status);
      if (options?.mode) q = q.eq("mode", options.mode);

      const { data, error } = await q;
      if (error || !Array.isArray(data)) return null;

      // Resolve all signed audio URLs concurrently to avoid sequential round-trip waterfalls.
      return Promise.all(
        data.map(async (r) => {
          const [qAudio, rAudio] = await Promise.all([
            resolveAudioUrl(r.question_audio_url),
            resolveAudioUrl(r.reply_audio_url),
          ]);
          return {
            id: r.id,
            class_id: r.class_id ?? null,
            student_id: r.student_id || "",
            student_name: r.student_name || "Student",
            mode: r.mode === "live" ? "live" : "async",
            doc_id: r.doc_id ?? null,
            page_number: r.page_number ?? null,
            block_id: r.block_id ?? null,
            region_label: r.region_label ?? null,
            ai_attempt: r.ai_attempt ?? null,
            question_text: r.question_text || "",
            question_audio_url: qAudio,
            status: r.status === "answered" ? "answered" : "open",
            reply_text: r.reply_text ?? null,
            reply_audio_url: rAudio,
            created_at: r.created_at,
            replied_at: r.replied_at ?? null,
            synced: true,
          } satisfies DoubtRecord;
        })
      );
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudGradebook(
  classId: string
): Promise<ClassGradebookResponse | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const [clsRes, enrRes, qRes, aRes, sRes, tsRes] = await Promise.all([
        client.from("classes").select("id, code, name").eq("id", classId).maybeSingle(),
        client
          .from("enrollments")
          .select("id, class_id, student_id, student_local_id, student_name, email, status, joined_at")
          .eq("class_id", classId),
        client
          .from("custom_quizzes")
          .select("id, title")
          .eq("class_id", classId),
        client
          .from("assignments")
          .select("id, title, due_at, quiz_id")
          .eq("class_id", classId),
        client
          .from("submissions")
          .select(
            "id, class_id, quiz_id, assignment_id, student_id, student_name, answers_json, score, max_score, teacher_feedback, graded_at, submitted_at"
          )
          .eq("class_id", classId),
        client
          .from("assignment_submissions")
          .select(
            "id, assignment_id, class_id, student_id, student_name, text_content, status, score, feedback, submitted_at, graded_at"
          )
          .eq("class_id", classId),
      ]);
      if (!clsRes.data) return null;

      const students: RosterStudent[] = (enrRes.data || []).map((e) => ({
        class_id: e.class_id,
        student_id: e.student_id || e.student_local_id || e.id,
        student_local_id: e.student_local_id ?? null,
        student_name: e.student_name,
        email: e.email || "",
        status: e.status === "joined" ? "joined" : "invited",
        joined_at: e.joined_at,
        attendance_count: 0,
        submission_count: 0,
      }));

      const items: GradebookItem[] = [
        ...(qRes.data || []).map((q) => ({
          key: `quiz:${q.id}`,
          kind: "quiz" as const,
          id: q.id,
          title: q.title,
          max_score: null,
        })),
        ...(aRes.data || []).map((a) => ({
          key: `assignment:${a.id}`,
          kind: "assignment" as const,
          id: a.id,
          title: a.title,
          max_score: null,
          due_at: a.due_at ?? null,
          quiz_id: a.quiz_id ?? null,
        })),
      ];

      const quizSubmissions: SubmissionRecord[] = (sRes.data || []).map((s) => ({
        id: s.id,
        class_id: s.class_id,
        quiz_id: s.quiz_id,
        assignment_id: s.assignment_id,
        student_id: s.student_id,
        student_name: s.student_name,
        answers: s.answers_json || {},
        score: s.score === null ? null : Number(s.score),
        max_score: s.max_score === null ? null : Number(s.max_score),
        teacher_feedback: s.teacher_feedback || "",
        graded_at: s.graded_at ?? null,
        submitted_at: s.submitted_at,
        submission_kind: "quiz" as const,
      }));

      const textSubmissions: SubmissionRecord[] = (tsRes.data || []).map((ts) => {
        const hasScore = ts.score !== null && ts.score !== undefined;
        return {
          id: ts.id,
          class_id: ts.class_id,
          quiz_id: null,
          assignment_id: ts.assignment_id,
          student_id: ts.student_id,
          student_name: ts.student_name,
          score: hasScore ? Number(ts.score) : null,
          max_score: hasScore ? 100 : null,
          teacher_feedback: ts.feedback || "",
          graded_at: ts.graded_at ?? null,
          submitted_at: ts.submitted_at,
          submission_kind: "assignment_text" as const,
        };
      });

      const submissions: SubmissionRecord[] = [...quizSubmissions, ...textSubmissions];

      const matrix: Record<string, Record<string, SubmissionRecord | null>> = {};
      const studentAverages: Record<string, number | null> = {};
      const allPcts: number[] = [];
      let gradedCount = 0;

      for (const st of students) {
        matrix[st.student_id] = {};
        const pcts: number[] = [];
        for (const it of items) {
          const match = submissions.find(
            (s) =>
              s.student_id === st.student_id &&
              (it.kind === "quiz" ? s.quiz_id === it.id : s.assignment_id === it.id)
          );
          matrix[st.student_id][it.key] = match || null;
          if (match && match.score !== null && match.max_score && match.max_score > 0) {
            gradedCount += 1;
            const pct = (match.score / match.max_score) * 100;
            pcts.push(pct);
            allPcts.push(pct);
          }
        }
        studentAverages[st.student_id] =
          pcts.length > 0 ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null;
      }

      return {
        class_id: clsRes.data.id,
        class_name: clsRes.data.name,
        class_code: clsRes.data.code,
        students,
        items,
        submissions,
        matrix,
        student_averages: studentAverages,
        summary: {
          enrolled_count: students.length,
          submission_count: submissions.length,
          graded_count: gradedCount,
          class_average_pct:
            allPcts.length > 0
              ? Math.round((allPcts.reduce((a, b) => a + b, 0) / allPcts.length) * 10) / 10
              : null,
        },
      };
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudAttendance(
  classId: string
): Promise<AttendanceResponse | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      const { data, error } = await client
        .from("attendance_logs")
        .select(
          "id, class_id, session_id, room_code, student_id, student_name, joined_at, left_at, duration_sec, status"
        )
        .eq("class_id", classId)
        .order("joined_at", { ascending: false });
      if (error || !Array.isArray(data)) return null;

      const logs: AttendanceLog[] = data.map((r) => ({
        id: r.id,
        class_id: r.class_id,
        session_id: r.session_id || "",
        room_code: r.room_code || "",
        student_id: r.student_id || "",
        student_name: r.student_name,
        joined_at: r.joined_at || new Date().toISOString(),
        left_at: r.left_at ?? null,
        duration_sec: r.duration_sec ?? 0,
        status: (r.status === "absent" || r.status === "late" ? r.status : "present") as AttendanceStatus,
      }));

      const sessionMap = new Map<string, AttendanceSession>();
      const uniqueStudents = new Set<string>();
      let totalDur = 0;
      for (const l of logs) {
        if (l.student_id) uniqueStudents.add(l.student_id);
        totalDur += l.duration_sec || 0;
        const sk = l.session_id || l.room_code || "default";
        if (!sessionMap.has(sk)) {
          sessionMap.set(sk, {
            session_id: sk,
            room_code: l.room_code,
            started_at: l.joined_at,
            student_count: 1,
          });
        } else {
          sessionMap.get(sk)!.student_count += 1;
        }
      }

      return {
        class_id: classId,
        sessions: Array.from(sessionMap.values()),
        logs,
        summary: {
          total_sessions: sessionMap.size,
          unique_students: uniqueStudents.size,
          avg_duration_sec: logs.length > 0 ? Math.round(totalDur / logs.length) : 0,
        },
      };
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}

export async function pullCloudStudyNotes(options?: {
  docId?: string | null;
  classId?: string | null;
  sessionId?: string | null;
}): Promise<StudyNoteRecord[] | null> {
  return withTimeout(
    (async () => {
      const session = await getSignedSession();
      const client = getSupabaseClient();
      if (!session || !client) return null;
      let q = client
        .from("study_notes")
        .select(
          "id, class_id, session_id, doc_id, doc_title, page_number, block_id, section_title, transcript_text, summary_md, key_points_json, created_at"
        )
        .eq("owner_id", session.userId)
        .order("created_at", { ascending: false });
      if (options?.docId) q = q.eq("doc_id", options.docId);
      if (options?.classId) q = q.eq("class_id", options.classId);
      if (options?.sessionId) q = q.eq("session_id", options.sessionId);
      const { data, error } = await q;
      if (error || !Array.isArray(data)) return null;
      return data.map((r) => ({
        id: r.id,
        class_id: r.class_id ?? null,
        session_id: r.session_id ?? null,
        doc_id: r.doc_id ?? null,
        doc_title: r.doc_title ?? null,
        page_number: r.page_number ?? null,
        block_id: r.block_id ?? null,
        section_title: r.section_title ?? null,
        transcript_text: r.transcript_text || "",
        summary_md: r.summary_md || "",
        key_points: Array.isArray(r.key_points_json) ? r.key_points_json : [],
        created_at: r.created_at,
      }));
    })(),
    CLOUD_PULL_TIMEOUT_MS,
    null
  );
}
