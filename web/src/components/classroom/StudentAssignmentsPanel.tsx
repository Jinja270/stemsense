"use client";

import {
  Calendar,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  Play,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AssignmentDetailItem,
  AssignmentDetailModal,
} from "@/components/classroom/AssignmentDetailModal";
import {
  StudentTimedQuizModal,
  type StudentTimedQuizResult,
  type StudentTimedQuizSnapshot,
} from "@/components/classroom/StudentTimedQuizModal";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  LmsApiError,
  type StudentWorkItem,
  getOrCreateClientUuid,
  listStudentWork,
  submitAssignmentText,
  submitClassWork,
  submitQuizAnswers,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface StudentAssignmentsPanelProps {
  lang: LanguageCode;
  studentName?: string;
  serverBaseUrl?: string | null;
  isEnrolled?: boolean;
  refreshTick?: number;
}

function toAssignmentDetail(item: StudentWorkItem): AssignmentDetailItem {
  const textSub = item.submission ?? null;
  const legacySub = item.latest_submission ?? null;
  const score = textSub?.score ?? legacySub?.score ?? null;
  const maxScore = legacySub?.max_score ?? null;
  const isGraded = Boolean(
    textSub?.status === "graded" || (score !== null && score !== undefined)
  );

  return {
    id: item.id,
    class_id: item.class_id,
    class_name: item.class_name,
    title: item.title,
    description: item.description || "",
    due_at: item.due_at ?? null,
    max_points: maxScore,
    submission: textSub
      ? {
          id: textSub.id,
          text_content: textSub.text_content,
          status: isGraded ? "graded" : textSub.status,
          score,
          max_score: maxScore,
          feedback: textSub.feedback || legacySub?.teacher_feedback || null,
          submitted_at: textSub.submitted_at,
          graded_at: textSub.graded_at ?? legacySub?.graded_at ?? null,
        }
      : null,
  };
}

function formatDueShort(raw: string | null | undefined, lang: LanguageCode): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", {
    day: "numeric",
    month: "short",
  });
}

export function StudentAssignmentsPanel({
  lang,
  studentName = "Student",
  serverBaseUrl,
  isEnrolled = false,
  refreshTick = 0,
}: StudentAssignmentsPanelProps) {
  const isHi = lang === "hi";
  const [items, setItems] = useState<StudentWorkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active timed quiz snapshot (frozen on click so background refreshes never reset it)
  const [activeQuizItem, setActiveQuizItem] = useState<StudentWorkItem | null>(null);
  const [activeQuizSnapshot, setActiveQuizSnapshot] =
    useState<StudentTimedQuizSnapshot | null>(null);
  const [quizSaveStatus, setQuizSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [quizSaveError, setQuizSaveError] = useState<string | null>(null);
  const pendingRefreshRef = useRef(false);

  // Active text-based assignment detail modal
  const [activeAssignment, setActiveAssignment] = useState<AssignmentDetailItem | null>(
    null
  );
  const listRef = useRef<HTMLUListElement | null>(null);

  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const list = listRef.current;
    if (!list) return;
    const cardButtons = Array.from(
      list.querySelectorAll<HTMLButtonElement>(":scope > li button:not([disabled])")
    ).filter((btn) => btn.getClientRects().length > 0);
    if (cardButtons.length === 0) return;

    const currentIdx = target ? cardButtons.findIndex((btn) => btn === target || btn.contains(target)) : -1;
    let nextIdx = currentIdx;
    if (e.key === "ArrowDown") {
      nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % cardButtons.length;
    } else if (e.key === "ArrowUp") {
      nextIdx = currentIdx <= 0 ? cardButtons.length - 1 : currentIdx - 1;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = cardButtons.length - 1;
    }
    e.preventDefault();
    cardButtons[nextIdx]?.focus();
  }, []);

  const loadWork = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const clientId = getOrCreateClientUuid();
      const data = await listStudentWork(clientId, { serverBaseUrl });
      const quizIds = new Set(
        data.filter((item) => item.kind === "quiz").map((item) => item.id)
      );
      const deduped = data.filter(
        (item) => !(item.kind === "assignment" && item.quiz_id && quizIds.has(item.quiz_id))
      );
      setItems(deduped);
    } catch (err) {
      if (!silent) {
        setErrorMsg(
          err instanceof LmsApiError
            ? err.message
            : isHi
              ? "कार्य लोड नहीं हो सके।"
              : "Could not load assigned work."
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isHi, serverBaseUrl]);

  useEffect(() => {
    void loadWork();
  }, [loadWork]);

  const prevRefreshTickRef = useRef(refreshTick);
  useEffect(() => {
    if (prevRefreshTickRef.current === refreshTick) return;
    prevRefreshTickRef.current = refreshTick;
    if (activeQuizSnapshot) {
      pendingRefreshRef.current = true;
      return;
    }
    void loadWork(true);
  }, [refreshTick, activeQuizSnapshot, loadWork]);

  const openQuiz = (item: StudentWorkItem) => {
    if (!item.questions || item.questions.length === 0) return;
    setQuizSaveStatus("idle");
    setQuizSaveError(null);
    pendingRefreshRef.current = false;
    setActiveQuizItem(item);
    setActiveQuizSnapshot({
      id: item.id,
      title: item.title,
      timeLimitSec: item.time_limit_sec ?? null,
      questions: item.questions.map((q) => ({
        id: q.id,
        question: q.question,
        options: [...q.options],
        correct_index: q.correct_index,
        explanation: q.explanation || "",
        points: typeof q.points === "number" && q.points > 0 ? q.points : 1,
      })),
    });
  };

  const handleQuizSubmit = useCallback(
    async (result: StudentTimedQuizResult) => {
      const targetItem = activeQuizItem;
      if (!targetItem) return;

      setQuizSaveStatus("saving");
      setQuizSaveError(null);
      pendingRefreshRef.current = true;

      try {
        const clientId = getOrCreateClientUuid();
        const targetQuizId =
          targetItem.kind === "quiz" ? targetItem.id : targetItem.quiz_id;
        if (targetQuizId) {
          await submitQuizAnswers(
            targetQuizId,
            {
              student_id: clientId,
              student_name: studentName || "Student",
              answers: result.answers,
              assignment_id: targetItem.kind === "assignment" ? targetItem.id : null,
            },
            serverBaseUrl
          );
        } else {
          await submitClassWork(
            targetItem.class_id,
            {
              student_id: clientId,
              student_name: studentName || "Student",
              quiz_id: null,
              assignment_id: targetItem.id,
              answers: result.answers,
            },
            serverBaseUrl
          );
        }
        setQuizSaveStatus("saved");
        announceToScreenReader(
          isHi
            ? `उत्तर जमा किए गए। स्कोर: ${result.earnedPoints} / ${result.totalPoints} अंक।`
            : `Submission saved. Score: ${result.earnedPoints} out of ${result.totalPoints} points.`,
          "polite"
        );
      } catch (err) {
        const msg =
          err instanceof LmsApiError
            ? err.message
            : isHi
              ? "प्रश्नोत्तरी उत्तर सहेजे नहीं जा सके।"
              : "Could not record quiz submission.";
        setQuizSaveStatus("error");
        setQuizSaveError(msg);
      }
    },
    [activeQuizItem, isHi, serverBaseUrl, studentName]
  );

  const handleQuizClose = useCallback(() => {
    setActiveQuizSnapshot(null);
    setActiveQuizItem(null);
    setQuizSaveStatus("idle");
    setQuizSaveError(null);
    if (pendingRefreshRef.current) {
      pendingRefreshRef.current = false;
      void loadWork();
    }
  }, [loadWork]);

  const handleAssignmentSubmitText = useCallback(
    async (assignmentId: string, textContent: string) => {
      const clientId = getOrCreateClientUuid();
      const saved = await submitAssignmentText(
        assignmentId,
        {
          student_id: clientId,
          student_name: studentName || "Student",
          text_content: textContent,
        },
        serverBaseUrl
      );

      setActiveAssignment((prev) =>
        prev && prev.id === assignmentId
          ? {
              ...prev,
              submission: {
                id: saved.id,
                text_content: saved.text_content,
                status: saved.status,
                score: saved.score,
                max_score: prev.max_points ?? null,
                feedback: saved.feedback || null,
                submitted_at: saved.submitted_at,
                graded_at: saved.graded_at,
              },
            }
          : prev
      );

      void loadWork();
    },
    [loadWork, serverBaseUrl, studentName]
  );

  const speakText = useCallback((txt: string) => {
    announceToScreenReader(txt, "polite");
  }, []);

  return (
    <section
      aria-labelledby="student-work-heading"
      className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          <h3 id="student-work-heading" className="text-base font-bold">
            {isHi ? "मेरे असाइनमेंट और प्रश्नोत्तरी" : "My Assigned Quizzes & Tasks"}
          </h3>
        </div>
        <span className="lms-pill px-2 py-0.5 text-[11px] font-bold mono-data bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          {items.length}
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isHi ? "लोड हो रहा है..." : "Loading assigned work..."}
        </p>
      ) : items.length === 0 ? (
        <p className="text-xs text-[var(--ink-secondary)]">
          {isEnrolled
            ? isHi
              ? "आपकी कक्षा के लिए अभी कोई असाइनमेंट या प्रश्नोत्तरी प्रकाशित नहीं हुई है।"
              : "No assigned quizzes or tasks posted for your class yet."
            : isHi
              ? "अभी कोई प्रकाशित कार्य नहीं है। कक्षा में जुड़ने पर शिक्षक के कार्य यहाँ दिखेंगे।"
              : "No assigned quizzes or tasks yet. Join a class to see your teacher's work here."}
        </p>
      ) : (
        <ul
          ref={listRef}
          onKeyDown={handleListKeyDown}
          aria-label={
            isHi
              ? "असाइनमेंट और प्रश्नोत्तरी सूची (ऊपर/नीचे तीर कुंजी से नेविगेट करें)"
              : "Assigned quizzes and tasks list (use Up and Down arrow keys to navigate)"
          }
          className="space-y-2.5"
        >
          {items.map((item) => {
            const sub = item.latest_submission;
            const textSub = item.submission ?? null;
            const hasQuestions = Boolean(item.questions && item.questions.length > 0);
            const dueShort = formatDueShort(item.due_at, lang);

            if (hasQuestions) {
              return (
                <li
                  key={`${item.class_id}-${item.kind}-${item.id}`}
                  className="p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold break-words">{item.title}</span>
                      <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        {item.class_name}
                      </span>
                      {sub ? (
                        <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                          <span>
                            {isHi ? "अंकित:" : "Graded:"} {sub.score ?? "—"} /{" "}
                            {sub.max_score ?? "—"}
                          </span>
                        </span>
                      ) : (
                        <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
                          {isHi ? "शुरू नहीं हुआ" : "Not Started"}
                        </span>
                      )}
                    </div>
                    {item.description && (
                      <p className="text-xs text-[var(--ink-secondary)] line-clamp-2">
                        {item.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] mono-data text-[var(--ink-secondary)]">
                      {item.time_limit_sec ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {Math.round(item.time_limit_sec / 60)} min
                        </span>
                      ) : null}
                      {dueShort && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" aria-hidden="true" />
                          {isHi ? "अंतिम तिथि:" : "Due:"} {dueShort}
                        </span>
                      )}
                      {sub?.teacher_feedback && (
                        <span className="text-[var(--ink-primary)]">
                          {isHi ? "टिप्पणी:" : "Feedback:"} {sub.teacher_feedback}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openQuiz(item)}
                    className="min-h-9 px-3.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {sub ? (isHi ? "पुनः दें" : "Retake") : isHi ? "शुरू करें" : "Start Quiz"}
                    </span>
                  </button>
                </li>
              );
            }

            // Clickable text-based Assignment card
            const score = textSub?.score ?? sub?.score ?? null;
            const maxScore = sub?.max_score ?? null;
            const isGraded = Boolean(
              textSub?.status === "graded" || (score !== null && score !== undefined)
            );
            const isSubmitted = Boolean(textSub || sub);

            return (
              <li key={`${item.class_id}-${item.kind}-${item.id}`}>
                <button
                  type="button"
                  onClick={() => setActiveAssignment(toAssignmentDetail(item))}
                  className="w-full text-left p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] hover:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] transition-colors flex flex-wrap items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileText
                        className="w-4 h-4 text-[var(--accent)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-sm font-bold break-words">{item.title}</span>
                      <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        {item.class_name}
                      </span>
                      {isGraded ? (
                        <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] inline-flex items-center gap-1">
                          <CheckCircle2
                            className="w-3 h-3 text-[var(--accent)]"
                            aria-hidden="true"
                          />
                          <span>
                            {isHi ? "अंकित:" : "Graded:"} {score ?? "—"}
                            {maxScore !== null ? `/${maxScore}` : ""}
                          </span>
                        </span>
                      ) : isSubmitted ? (
                        <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          <span>{isHi ? "जमा किया गया" : "Submitted"}</span>
                        </span>
                      ) : (
                        <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)]">
                          {isHi ? "शुरू नहीं हुआ" : "Not Started"}
                        </span>
                      )}
                    </div>

                    {item.description && (
                      <p className="text-xs text-[var(--ink-secondary)] line-clamp-2">
                        {item.description}
                      </p>
                    )}

                    {(dueShort || textSub?.feedback || sub?.teacher_feedback) && (
                      <div className="flex flex-wrap items-center gap-3 text-[11px] mono-data text-[var(--ink-secondary)]">
                        {dueShort && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" aria-hidden="true" />
                            {isHi ? "अंतिम तिथि:" : "Due:"} {dueShort}
                          </span>
                        )}
                        {(textSub?.feedback || sub?.teacher_feedback) && (
                          <span className="text-[var(--ink-primary)] line-clamp-1">
                            {isHi ? "टिप्पणी:" : "Feedback:"}{" "}
                            {textSub?.feedback || sub?.teacher_feedback}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <span className="min-h-8 px-3 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold inline-flex items-center gap-1 shrink-0">
                    <span>
                      {isGraded
                        ? isHi
                          ? "देखें"
                          : "View"
                        : isSubmitted
                          ? isHi
                            ? "खोलें"
                            : "Open"
                          : isHi
                            ? "खोलें"
                            : "Open"}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <StudentTimedQuizModal
        open={Boolean(activeQuizSnapshot)}
        quiz={activeQuizSnapshot}
        lang={lang}
        saveStatus={quizSaveStatus}
        saveError={quizSaveError}
        onSubmitResult={handleQuizSubmit}
        onRetrySave={handleQuizSubmit}
        onClose={handleQuizClose}
        onSpeakText={speakText}
      />

      <AssignmentDetailModal
        open={Boolean(activeAssignment)}
        assignment={activeAssignment}
        lang={lang}
        onSubmitText={handleAssignmentSubmitText}
        onClose={() => setActiveAssignment(null)}
      />
    </section>
  );
}
