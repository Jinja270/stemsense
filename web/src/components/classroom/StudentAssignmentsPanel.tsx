"use client";

import { CheckCircle2, ClipboardList, Clock, Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { QuizDialog } from "@/components/StudyDialogs";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  LmsApiError,
  type StudentWorkItem,
  getOrCreateClientUuid,
  listStudentWork,
  submitClassWork,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface StudentAssignmentsPanelProps {
  lang: LanguageCode;
  studentName?: string;
  serverBaseUrl?: string | null;
  isEnrolled?: boolean;
}

export function StudentAssignmentsPanel({
  lang,
  studentName = "Student",
  serverBaseUrl,
  isEnrolled = false,
}: StudentAssignmentsPanelProps) {
  const isHi = lang === "hi";
  const [items, setItems] = useState<StudentWorkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeQuizItem, setActiveQuizItem] = useState<StudentWorkItem | null>(null);

  const loadWork = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const clientId = getOrCreateClientUuid();
      const data = await listStudentWork(clientId, { serverBaseUrl });
      setItems(data);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कार्य लोड नहीं हो सके।"
            : "Could not load assigned work."
      );
    } finally {
      setLoading(false);
    }
  }, [isHi, serverBaseUrl]);

  useEffect(() => {
    void loadWork();
  }, [loadWork]);

  const handleQuizComplete = async (
    item: StudentWorkItem,
    result: { answers: (number | null)[]; score: number; maxScore: number; timedOut: boolean }
  ) => {
    try {
      const clientId = getOrCreateClientUuid();
      const targetQuizId = item.kind === "quiz" ? item.id : item.quiz_id;
      await submitClassWork(
        item.class_id,
        {
          student_id: clientId,
          student_name: studentName || "Student",
          quiz_id: targetQuizId || null,
          assignment_id: item.kind === "assignment" ? item.id : null,
          answers: result.answers,
        },
        serverBaseUrl
      );
      await loadWork();
      announceToScreenReader(
        isHi
          ? `उत्तर जमा किए गए। स्कोर: ${result.score} / ${result.maxScore}`
          : `Submission saved. Score: ${result.score} out of ${result.maxScore}.`,
        "polite"
      );
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError ? err.message : "Could not record quiz submission."
      );
    }
  };

  return (
    <section aria-labelledby="student-work-heading" className="lms-card bg-[var(--bg-surface)] p-5 space-y-4">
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
        <ul className="space-y-2.5">
          {items.map((item) => {
            const sub = item.latest_submission;
            const hasQuestions = Boolean(item.questions && item.questions.length > 0);
            return (
              <li
                key={`${item.class_id}-${item.kind}-${item.id}`}
                className="p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">{item.title}</span>
                    <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      {item.class_name}
                    </span>
                  </div>
                  {item.description && (
                    <p className="text-xs text-[var(--ink-secondary)]">{item.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 text-[11px] mono-data text-[var(--ink-secondary)]">
                    {item.time_limit_sec ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        {Math.round(item.time_limit_sec / 60)} min
                      </span>
                    ) : null}
                    {sub && (
                      <span className="inline-flex items-center gap-1 font-bold text-[var(--accent)]">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        {sub.score ?? "—"} / {sub.max_score ?? "—"}
                      </span>
                    )}
                    {sub?.teacher_feedback && (
                      <span className="text-[var(--ink-primary)]">
                        {isHi ? "टिप्पणी:" : "Feedback:"} {sub.teacher_feedback}
                      </span>
                    )}
                  </div>
                </div>

                {hasQuestions && (
                  <button
                    type="button"
                    onClick={() => setActiveQuizItem(item)}
                    className="min-h-9 px-3.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{sub ? (isHi ? "पुनः दें" : "Retake") : isHi ? "शुरू करें" : "Start Quiz"}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {activeQuizItem && activeQuizItem.questions && (
        <QuizDialog
          open={Boolean(activeQuizItem)}
          lang={lang}
          pageContext={activeQuizItem.title}
          quizTitle={activeQuizItem.title}
          timeLimitSec={activeQuizItem.time_limit_sec ?? null}
          isTeacherPushed={true}
          pushedQuizId={activeQuizItem.id}
          pushedQuestions={activeQuizItem.questions.map((q) => ({
            question: q.question,
            options: q.options,
            correct_index: q.correct_index,
            explanation: q.explanation || "",
          }))}
          onComplete={(result) => void handleQuizComplete(activeQuizItem, result)}
          onClose={() => setActiveQuizItem(null)}
          onSpeakText={(txt) => announceToScreenReader(txt, "polite")}
        />
      )}
    </section>
  );
}
