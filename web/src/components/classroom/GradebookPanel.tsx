"use client";

import { Download, Save, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  type ClassGradebookResponse,
  type ClassRecord,
  LmsApiError,
  type SubmissionRecord,
  getClassGradebook,
  getGradebookCsvUrl,
  gradeAssignmentSubmission,
  gradeSubmission,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface GradebookPanelProps {
  lang: LanguageCode;
  classes: ClassRecord[];
}

export function GradebookPanel({ lang, classes }: GradebookPanelProps) {
  const isHi = lang === "hi";
  const [selectedClassId, setSelectedClassId] = useState<string>(classes[0]?.id ?? "");
  const [gradebook, setGradebook] = useState<ClassGradebookResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Selected submission for manual override
  const [activeSub, setActiveSub] = useState<SubmissionRecord | null>(null);
  const [editScore, setEditScore] = useState<string>("");
  const [editMaxScore, setEditMaxScore] = useState<string>("");
  const [editFeedback, setEditFeedback] = useState<string>("");
  const [savingGrade, setSavingGrade] = useState(false);

  useEffect(() => {
    if (!selectedClassId && classes.length > 0) {
      setSelectedClassId(classes[0].id);
    } else if (selectedClassId && !classes.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(classes[0]?.id ?? "");
    }
  }, [classes, selectedClassId]);

  const loadGradebook = useCallback(async (classId: string) => {
    if (!classId) {
      setGradebook(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getClassGradebook(classId);
      setGradebook(data);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "ग्रेडबुक लोड नहीं हो सकी।"
            : "Could not load gradebook."
      );
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  useEffect(() => {
    void loadGradebook(selectedClassId);
  }, [selectedClassId, loadGradebook]);

  const openSubmissionReview = (sub: SubmissionRecord) => {
    const isTextAssignment =
      sub.submission_kind === "assignment_text" ||
      (Boolean(sub.assignment_id) && !sub.quiz_id);
    setActiveSub(sub);
    setEditScore(sub.score !== null && sub.score !== undefined ? String(sub.score) : "0");
    setEditMaxScore(
      sub.max_score !== null && sub.max_score !== undefined
        ? String(sub.max_score)
        : isTextAssignment
          ? "100"
          : "1"
    );
    setEditFeedback(sub.teacher_feedback || "");
  };

  const handleSaveGrade = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSub) return;
    setSavingGrade(true);
    setErrorMsg(null);
    try {
      const scoreNum = Math.max(0, Number(editScore) || 0);
      const maxNum = Math.max(0.01, Number(editMaxScore) || 1);
      const isTextAssignment =
        activeSub.submission_kind === "assignment_text" ||
        (Boolean(activeSub.assignment_id) && !activeSub.quiz_id);
      if (isTextAssignment && activeSub.assignment_id) {
        await gradeAssignmentSubmission(activeSub.assignment_id, activeSub.id, {
          score: scoreNum,
          feedback: editFeedback.trim(),
        });
      } else {
        await gradeSubmission(activeSub.id, {
          score: scoreNum,
          max_score: maxNum,
          teacher_feedback: editFeedback.trim(),
        });
      }
      await loadGradebook(selectedClassId);
      setActiveSub(null);
      const msg = isHi ? "ग्रेड अपडेट किया गया।" : "Grade override saved.";
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not save grade.");
    } finally {
      setSavingGrade(false);
    }
  };

  if (classes.length === 0) {
    return (
      <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
        {isHi
          ? "ग्रेडबुक देखने के लिए पहले 'मेरी कक्षाएँ' में एक कक्षा बनाएँ।"
          : "Create a class in My Classes first to view gradebook and attendance."}
      </div>
    );
  }

  const csvUrl = selectedClassId ? getGradebookCsvUrl(selectedClassId) : "";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            {isHi ? "ग्रेडबुक व उपस्थिति" : "Gradebook & Attendance"}
          </h2>
          <p className="text-sm text-[var(--ink-secondary)]">
            {isHi
              ? "जमा कार्य देखें, स्कोर संशोधित करें और CSV डाउनलोड करें।"
              : "Review student submissions, override grades, and export safe CSV reports."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="gb-class-select" className="text-xs font-bold mono-data">
            {isHi ? "कक्षा:" : "Class:"}
          </label>
          <select
            id="gb-class-select"
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          {csvUrl && (
            <a
              href={csvUrl}
              download
              className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isHi ? "CSV डाउनलोड" : "Export Gradebook (.csv)"}</span>
            </a>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && !errorMsg && (
        <output className="block p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-semibold">
          {statusMsg}
        </output>
      )}

      {gradebook && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "नामांकित छात्र" : "Enrolled Students"}
            </span>
            <span className="text-2xl font-bold mono-data">{gradebook.summary.enrolled_count}</span>
          </div>
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "जमा व जाँचे गए" : "Submissions Graded"}
            </span>
            <span className="text-2xl font-bold mono-data">
              {gradebook.summary.graded_count} / {gradebook.summary.submission_count}
            </span>
          </div>
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "कक्षा औसत" : "Class Average"}
            </span>
            <span className="text-2xl font-bold mono-data">
              {gradebook.summary.class_average_pct !== null
                ? `${Math.round(gradebook.summary.class_average_pct)}%`
                : "—"}
            </span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi ? "ग्रेडबुक लोड हो रही है..." : "Loading gradebook..."}
        </div>
      ) : gradebook && gradebook.students.length === 0 ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi
            ? `अभी कोई छात्र नामांकित नहीं है। कक्षा कोड ${gradebook.class_code} साझा करें।`
            : `No students enrolled yet. Share class code ${gradebook.class_code} with your class.`}
        </div>
      ) : gradebook ? (
        <div className="lms-card bg-[var(--bg-surface)] p-4 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--ink-secondary)] mono-data">
                <th scope="col" className="py-2.5 pr-4 font-bold">
                  {isHi ? "छात्र" : "Student"}
                </th>
                <th scope="col" className="py-2.5 pr-3 font-bold">
                  {isHi ? "उपस्थिति" : "Att."}
                </th>
                {gradebook.items.map((item) => (
                  <th key={item.key} scope="col" className="py-2.5 px-2 font-bold whitespace-nowrap">
                    {item.title}
                  </th>
                ))}
                <th scope="col" className="py-2.5 pl-3 font-bold">
                  {isHi ? "औसत" : "Avg"}
                </th>
              </tr>
            </thead>
            <tbody>
              {gradebook.students.map((stu) => {
                const avg = gradebook.student_averages[stu.student_id];
                return (
                  <tr key={stu.student_id} className="border-b border-[var(--border-subtle)] last:border-b-0">
                    <th scope="row" className="py-2.5 pr-4 font-semibold whitespace-nowrap">
                      {stu.student_name}
                    </th>
                    <td className="py-2.5 pr-3 mono-data">{stu.attendance_count ?? 0}</td>
                    {gradebook.items.map((item) => {
                      const sub = gradebook.matrix[stu.student_id]?.[item.key] ?? null;
                      return (
                        <td key={item.key} className="py-2 px-2">
                          {sub ? (
                            <button
                              type="button"
                              onClick={() => openSubmissionReview(sub)}
                              className="px-2 py-1 lms-pill border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] font-bold mono-data text-[11px] whitespace-nowrap"
                            >
                              {sub.score ?? "—"} / {sub.max_score ?? "—"}
                            </button>
                          ) : (
                            <span className="text-[var(--ink-secondary)]">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pl-3 font-bold mono-data">
                      {avg !== null && avg !== undefined ? `${Math.round(avg)}%` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Review & Manual Grade Override Panel */}
      {activeSub && (
        <section
          aria-labelledby="grade-override-heading"
          className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 id="grade-override-heading" className="text-base font-bold">
              {isHi
                ? `${activeSub.student_name} — समीक्षा व ग्रेड संशोधन`
                : `Review & Grade Override — ${activeSub.student_name}`}
            </h3>
            <button
              type="button"
              onClick={() => setActiveSub(null)}
              aria-label="Close review panel"
              className="p-1.5 lms-control hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {activeSub.question_breakdown && activeSub.question_breakdown.length > 0 && (
            <ul className="space-y-1.5 text-xs">
              {activeSub.question_breakdown.map((b, i) => (
                <li
                  key={`${b.question_id}-${i}`}
                  className={`p-2 lms-surface border ${
                    b.is_correct
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]"
                  }`}
                >
                  Q{i + 1}: {isHi ? "चुना" : "Picked"} {b.chosen_index !== null && b.chosen_index !== undefined ? b.chosen_index + 1 : "—"} ·{" "}
                  {isHi ? "सही" : "Correct"} {b.correct_index + 1} · {b.earned}/{b.points}
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={(e) => void handleSaveGrade(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="space-y-1">
              <label htmlFor="override-score" className="block text-xs font-bold mono-data">
                {isHi ? "स्कोर" : "Score"}
              </label>
              <input
                id="override-score"
                type="number"
                step="0.5"
                min={0}
                value={editScore}
                onChange={(e) => setEditScore(e.target.value)}
                className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm mono-data"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="override-max-score" className="block text-xs font-bold mono-data">
                {isHi ? "अधिकतम स्कोर" : "Max Score"}
              </label>
              <input
                id="override-max-score"
                type="number"
                step="0.5"
                min={0.5}
                value={editMaxScore}
                onChange={(e) => setEditMaxScore(e.target.value)}
                className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm mono-data"
              />
            </div>

            <button
              type="submit"
              disabled={savingGrade}
              className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{savingGrade ? (isHi ? "सहेज रहे हैं..." : "Saving...") : isHi ? "ग्रेड सहेजें" : "Save Grade"}</span>
            </button>

            <div className="space-y-1 sm:col-span-3">
              <label htmlFor="override-feedback" className="block text-xs font-bold mono-data">
                {isHi ? "शिक्षक की टिप्पणी" : "Teacher Feedback"}
              </label>
              <input
                id="override-feedback"
                type="text"
                value={editFeedback}
                onChange={(e) => setEditFeedback(e.target.value)}
                placeholder={isHi ? "छात्र के लिए टिप्पणी लिखें..." : "Add optional feedback for the student..."}
                className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
              />
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
