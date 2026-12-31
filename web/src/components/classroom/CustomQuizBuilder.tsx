"use client";

import {
  ArrowDown,
  ArrowUp,
  Check,
  Edit2,
  Plus,
  Radio,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  type AssignmentRecord,
  type AssignmentSubmissionRecord,
  type ClassRecord,
  type CustomQuizRecord,
  LmsApiError,
  createAssignment,
  createCustomQuiz,
  deleteAssignment,
  deleteCustomQuiz,
  gradeAssignmentSubmission,
  listAssignmentSubmissions,
  listClassAssignments,
  listClassQuizzes,
  updateCustomQuiz,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface DraftQuestion {
  id: string;
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  points: number;
}

function makeEmptyQuestion(idx: number): DraftQuestion {
  return {
    id: `q-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    question: "",
    options: ["", ""],
    correct_index: 0,
    explanation: "",
    points: 1,
  };
}

interface CustomQuizBuilderProps {
  lang: LanguageCode;
  classes: ClassRecord[];
  onCountsChanged?: () => void;
  onPushQuizLive?: (quiz: CustomQuizRecord, cls: ClassRecord) => Promise<void>;
}

export function CustomQuizBuilder({
  lang,
  classes,
  onCountsChanged,
  onPushQuizLive,
}: CustomQuizBuilderProps) {
  const isHi = lang === "hi";
  const [selectedClassId, setSelectedClassId] = useState<string>(classes[0]?.id ?? "");
  const [quizzes, setQuizzes] = useState<CustomQuizRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<HTMLOutputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (errorMsg) {
      errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [errorMsg]);

  useEffect(() => {
    if (statusMsg && !errorMsg) {
      statusRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [statusMsg, errorMsg]);

  // Quiz editor state
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null);
  const [quizTitle, setQuizTitle] = useState("");
  const [useTimeLimit, setUseTimeLimit] = useState(false);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(5);
  const [isPublished, setIsPublished] = useState(true);
  const [questions, setQuestions] = useState<DraftQuestion[]>([makeEmptyQuestion(1)]);
  const [savingQuiz, setSavingQuiz] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);

  // Assignment form state
  const [assignTitle, setAssignTitle] = useState("");
  const [assignDesc, setAssignDesc] = useState("");
  const [assignDocId, setAssignDocId] = useState("");
  const [assignQuizId, setAssignQuizId] = useState("");
  const [assignDueAt, setAssignDueAt] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);

  // Assignment submissions drawer state
  const [activeSubmissionsAssignment, setActiveSubmissionsAssignment] = useState<AssignmentRecord | null>(null);
  const [submissionsList, setSubmissionsList] = useState<AssignmentSubmissionRecord[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { score: string; feedback: string }>>({});
  const [savingGradeId, setSavingGradeId] = useState<string | null>(null);
  const [savedGradeId, setSavedGradeId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedClassId && classes.length > 0) {
      setSelectedClassId(classes[0].id);
    } else if (selectedClassId && !classes.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(classes[0]?.id ?? "");
    }
  }, [classes, selectedClassId]);

  const selectedClass = classes.find((c) => c.id === selectedClassId) ?? null;

  const loadData = useCallback(async (classId: string) => {
    if (!classId) {
      setQuizzes([]);
      setAssignments([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [qz, asg] = await Promise.all([
        listClassQuizzes(classId),
        listClassAssignments(classId),
      ]);
      setQuizzes(qz);
      setAssignments(asg);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "प्रश्नोत्तरी लोड नहीं हो सकीं।"
            : "Could not load quizzes and assignments."
      );
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  useEffect(() => {
    void loadData(selectedClassId);
  }, [selectedClassId, loadData]);

  const resetEditor = () => {
    setEditingQuizId(null);
    setQuizTitle("");
    setUseTimeLimit(false);
    setTimeLimitMinutes(5);
    setIsPublished(true);
    setQuestions([makeEmptyQuestion(1)]);
  };

  const handleEditQuiz = (q: CustomQuizRecord) => {
    setEditingQuizId(q.id);
    setQuizTitle(q.title);
    setUseTimeLimit(Boolean(q.time_limit_sec && q.time_limit_sec > 0));
    setTimeLimitMinutes(
      q.time_limit_sec && q.time_limit_sec > 0 ? Math.max(1, Math.round(q.time_limit_sec / 60)) : 5
    );
    setIsPublished(q.is_published);
    setQuestions(
      q.questions.length > 0
        ? q.questions.map((item) => ({
            id: item.id,
            question: item.question,
            options: [...item.options],
            correct_index: item.correct_index,
            explanation: item.explanation || "",
            points: item.points ?? 1,
          }))
        : [makeEmptyQuestion(1)]
    );
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    setQuestions((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[idx];
      copy[idx] = copy[target];
      copy[target] = temp;
      return copy;
    });
  };

  const handleDraftWithAi = async () => {
    setDraftingAi(true);
    setErrorMsg(null);
    try {
      const context = `${selectedClass?.subject || "STEM"} - ${quizTitle || selectedClass?.name || "Core Concepts"}`;
      const res = await fetch("/api/v1/tutor/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page_context: context, lang, count: 2 }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          questions?: Array<{
            question: string;
            options: string[];
            correct_index: number;
            explanation?: string;
          }>;
        };
        if (data.questions && data.questions.length > 0) {
          setQuestions(
            data.questions.map((q, i) => ({
              id: `ai-${Date.now()}-${i}`,
              question: q.question,
              options: q.options.slice(0, 6),
              correct_index: Math.max(0, Math.min(q.options.length - 1, q.correct_index || 0)),
              explanation: q.explanation || "",
              points: 1,
            }))
          );
          const msg = isHi ? "AI से प्रश्न तैयार किए गए।" : "Drafted questions with AI.";
          setStatusMsg(msg);
          announceToScreenReader(msg, "polite");
          return;
        }
      }
      // Offline / unavailable fallback template
      setQuestions([
        {
          id: `tpl-${Date.now()}-1`,
          question: isHi
            ? `${selectedClass?.subject || "विज्ञान"} में मूल सिद्धांत क्या है?`
            : `What is the primary principle covered in ${quizTitle || selectedClass?.subject || "this lesson"}?`,
          options: [
            isHi ? "विकल्प A" : "Option A",
            isHi ? "विकल्प B" : "Option B",
            isHi ? "विकल्प C" : "Option C",
            isHi ? "विकल्प D" : "Option D",
          ],
          correct_index: 0,
          explanation: isHi ? "संक्षिप्त व्याख्या यहाँ जोड़ें।" : "Add a brief explanation here.",
          points: 1,
        },
      ]);
      setStatusMsg(isHi ? "टेम्पलेट प्रश्न जोड़ा गया।" : "Inserted starter question template.");
    } catch {
      setStatusMsg(isHi ? "टेम्पलेट प्रश्न जोड़ा गया।" : "AI unavailable — inserted starter template.");
    } finally {
      setDraftingAi(false);
    }
  };

  const handleSaveQuiz = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedClassId) return;
    setErrorMsg(null);
    setStatusMsg(null);

    const cleanTitle = quizTitle.trim();
    if (!cleanTitle) {
      const msg = isHi ? "कृपया प्रश्नोत्तरी का शीर्षक लिखें।" : "Please enter a quiz title.";
      setErrorMsg(msg);
      announceToScreenReader(msg, "assertive");
      return;
    }

    const normalizedQuestions: Array<{
      id: string;
      question: string;
      options: string[];
      correct_index: number;
      explanation: string;
      points: number;
    }> = [];

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const qNum = i + 1;
      const cleanPrompt = q.question.trim();
      if (!cleanPrompt) {
        const msg = isHi
          ? `कृपया प्रश्न ${qNum} का पाठ लिखें।`
          : `Please enter question text for Question ${qNum}.`;
        setErrorMsg(msg);
        announceToScreenReader(msg, "assertive");
        return;
      }

      const trimmedOptions = q.options.map((o) => o.trim());
      const nonEmptyIndices = trimmedOptions
        .map((o, idx) => (o ? idx : -1))
        .filter((idx) => idx >= 0);

      if (nonEmptyIndices.length < 2) {
        const msg = isHi
          ? `प्रश्न ${qNum} में कम से कम 2 भरे हुए विकल्प जोड़ें।`
          : `Question ${qNum} needs at least 2 non-empty options.`;
        setErrorMsg(msg);
        announceToScreenReader(msg, "assertive");
        return;
      }

      if (
        q.correct_index < 0 ||
        q.correct_index >= trimmedOptions.length ||
        !trimmedOptions[q.correct_index]
      ) {
        const letter = String.fromCharCode(65 + Math.max(0, q.correct_index));
        const msg = isHi
          ? `प्रश्न ${qNum}: चुना गया सही उत्तर (विकल्प ${letter}) खाली है। कृपया किसी भरे हुए विकल्प का चयन करें।`
          : `Question ${qNum}: the selected correct answer (Option ${letter}) is empty. Please select a non-empty option.`;
        setErrorMsg(msg);
        announceToScreenReader(msg, "assertive");
        return;
      }

      const compactOptions = trimmedOptions.filter(Boolean);
      const mappedCorrectIndex = nonEmptyIndices.indexOf(q.correct_index);

      normalizedQuestions.push({
        id: q.id,
        question: cleanPrompt,
        options: compactOptions,
        correct_index: mappedCorrectIndex,
        explanation: q.explanation.trim(),
        points: Math.max(1, Number(q.points) || 1),
      });
    }

    const timeLimitSec = useTimeLimit ? Math.max(10, Math.min(7200, Math.round(timeLimitMinutes * 60))) : null;

    setSavingQuiz(true);
    try {
      const payload = {
        title: cleanTitle,
        time_limit_sec: timeLimitSec,
        is_published: isPublished,
        questions: normalizedQuestions,
      };
      if (editingQuizId) {
        const updated = await updateCustomQuiz(editingQuizId, payload);
        setQuizzes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        setStatusMsg(isHi ? `प्रश्नोत्तरी "${updated.title}" अपडेट हुई।` : `Updated "${updated.title}".`);
      } else {
        const created = await createCustomQuiz(selectedClassId, payload);
        setQuizzes((prev) => [created, ...prev]);
        setStatusMsg(isHi ? `प्रश्नोत्तरी "${created.title}" सहेजी गई।` : `Saved "${created.title}".`);
      }
      resetEditor();
      onCountsChanged?.();
      announceToScreenReader(isHi ? "प्रश्नोत्तरी सहेजी गई।" : "Quiz saved.", "polite");
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "प्रश्नोत्तरी सहेजी नहीं जा सकी।"
            : "Could not save quiz."
      );
    } finally {
      setSavingQuiz(false);
    }
  };

  const handleTogglePublish = async (q: CustomQuizRecord) => {
    try {
      const updated = await updateCustomQuiz(q.id, { is_published: !q.is_published });
      setQuizzes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setStatusMsg(
        updated.is_published
          ? isHi
            ? `"${updated.title}" प्रकाशित हुई।`
            : `Published "${updated.title}".`
          : isHi
            ? `"${updated.title}" ड्राफ्ट में रखी गई।`
            : `Unpublished "${updated.title}".`
      );
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not update publish status.");
    }
  };

  const handleDeleteQuiz = async (q: CustomQuizRecord) => {
    try {
      await deleteCustomQuiz(q.id);
      setQuizzes((prev) => prev.filter((item) => item.id !== q.id));
      if (editingQuizId === q.id) resetEditor();
      setStatusMsg(isHi ? `"${q.title}" हटाई गई।` : `Deleted "${q.title}".`);
      onCountsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not delete quiz.");
    }
  };

  const handleAssignQuiz = async (q: CustomQuizRecord) => {
    if (!selectedClassId) return;
    try {
      const created = await createAssignment(selectedClassId, {
        title: q.title,
        description: q.time_limit_sec
          ? `${q.questions.length} questions · ${Math.round(q.time_limit_sec / 60)} min timer`
          : `${q.questions.length} questions`,
        quiz_id: q.id,
      });
      setAssignments((prev) => [created, ...prev]);
      setStatusMsg(
        isHi ? `"${q.title}" कक्षा को असाइन किया गया।` : `Assigned "${q.title}" to class.`
      );
      onCountsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not assign quiz.");
    }
  };

  const handleCreateAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedClassId || !assignTitle.trim()) return;
    setSavingAssign(true);
    setErrorMsg(null);
    try {
      const created = await createAssignment(selectedClassId, {
        title: assignTitle.trim(),
        description: assignDesc.trim(),
        doc_id: assignDocId.trim() || null,
        quiz_id: assignQuizId || null,
        due_at: assignDueAt.trim() || null,
      });
      setAssignments((prev) => [created, ...prev]);
      setAssignTitle("");
      setAssignDesc("");
      setAssignDocId("");
      setAssignQuizId("");
      setAssignDueAt("");
      setStatusMsg(isHi ? `असाइनमेंट "${created.title}" जोड़ा गया।` : `Created assignment "${created.title}".`);
      onCountsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not create assignment.");
    } finally {
      setSavingAssign(false);
    }
  };

  const handleDeleteAssignment = async (a: AssignmentRecord) => {
    try {
      await deleteAssignment(a.id);
      setAssignments((prev) => prev.filter((item) => item.id !== a.id));
      if (activeSubmissionsAssignment?.id === a.id) {
        setActiveSubmissionsAssignment(null);
        setSubmissionsList([]);
      }
      onCountsChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not delete assignment.");
    }
  };

  const handleOpenSubmissions = async (a: AssignmentRecord) => {
    if (activeSubmissionsAssignment?.id === a.id) {
      setActiveSubmissionsAssignment(null);
      setSubmissionsList([]);
      return;
    }
    setActiveSubmissionsAssignment(a);
    setSubmissionsList([]);
    setSubmissionsError(null);
    setSavedGradeId(null);
    setSubmissionsLoading(true);
    try {
      const items = await listAssignmentSubmissions(a.id);
      setSubmissionsList(items);
      const drafts: Record<string, { score: string; feedback: string }> = {};
      for (const s of items) {
        drafts[s.id] = {
          score: s.score === null || s.score === undefined ? "" : String(s.score),
          feedback: s.feedback || "",
        };
      }
      setGradeDrafts(drafts);
    } catch (err) {
      setSubmissionsError(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "जमा किए गए कार्य लोड नहीं हो सके।"
            : "Could not load submissions."
      );
    } finally {
      setSubmissionsLoading(false);
    }
  };

  const handleSaveGrade = async (sub: AssignmentSubmissionRecord) => {
    if (!activeSubmissionsAssignment) return;
    const draft = gradeDrafts[sub.id] ?? { score: "", feedback: "" };
    const numericScore = Number(draft.score);
    if (draft.score.trim() === "" || !Number.isFinite(numericScore) || numericScore < 0) {
      setSubmissionsError(
        isHi ? "कृपया मान्य अंक (0 या अधिक) दर्ज करें।" : "Please enter a valid non-negative score."
      );
      return;
    }
    setSavingGradeId(sub.id);
    setSubmissionsError(null);
    setSavedGradeId(null);
    try {
      const updated = await gradeAssignmentSubmission(activeSubmissionsAssignment.id, sub.id, {
        score: numericScore,
        feedback: draft.feedback.trim(),
      });
      setSubmissionsList((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSavedGradeId(updated.id);
      announceToScreenReader(
        isHi ? `${updated.student_name} के अंक सहेजे गए।` : `Saved grade for ${updated.student_name}.`,
        "polite"
      );
      onCountsChanged?.();
    } catch (err) {
      setSubmissionsError(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "अंक सहेजे नहीं जा सके।"
            : "Could not save grade."
      );
    } finally {
      setSavingGradeId(null);
    }
  };

  if (classes.length === 0) {
    return (
      <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
        {isHi
          ? "प्रश्नोत्तरी या असाइनमेंट बनाने के लिए पहले 'मेरी कक्षाएँ' में एक कक्षा बनाएँ।"
          : "Create a class in My Classes first to build custom quizzes and assignments."}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            {isHi ? "असाइनमेंट व प्रश्नोत्तरी" : "Assignments & Quizzes"}
          </h2>
          <p className="text-sm text-[var(--ink-secondary)]">
            {isHi
              ? "समयबद्ध बहुविकल्पीय प्रश्नोत्तरी बनाएँ, प्रकाशित करें और कक्षा को असाइन करें।"
              : "Build timed multi-question quizzes, assign reading tasks, or push live."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="quiz-class-select" className="text-xs font-bold mono-data">
            {isHi ? "कक्षा:" : "Class:"}
          </label>
          <select
            id="quiz-class-select"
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
        </div>
      </div>

      {errorMsg && (
        <div
          ref={errorRef}
          role="alert"
          className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
        >
          {errorMsg}
        </div>
      )}

      {statusMsg && !errorMsg && (
        <output
          ref={statusRef}
          className="block p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-semibold"
        >
          {statusMsg}
        </output>
      )}

      {/* Quiz Editor */}
      <form
        ref={formRef}
        onSubmit={(e) => void handleSaveQuiz(e)}
        className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">
            {editingQuizId
              ? isHi
                ? "प्रश्नोत्तरी संपादित करें"
                : "Edit Custom Quiz"
              : isHi
                ? "नई प्रश्नोत्तरी बनाएँ"
                : "New Custom Quiz"}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={draftingAi}
              onClick={() => void handleDraftWithAi()}
              className="min-h-8 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>{draftingAi ? (isHi ? "बना रहा है..." : "Drafting...") : isHi ? "AI से ड्राफ्ट" : "Draft with AI"}</span>
            </button>
            {editingQuizId && (
              <button
                type="button"
                onClick={resetEditor}
                className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isHi ? "रद्द करें" : "Cancel Edit"}</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
          <div className="space-y-1 sm:col-span-2 lg:col-span-1">
            <label htmlFor="custom-quiz-title" className="block text-xs font-bold mono-data">
              {isHi ? "शीर्षक" : "Quiz Title"}
            </label>
            <input
              id="custom-quiz-title"
              type="text"
              required
              value={quizTitle}
              onChange={(e) => setQuizTitle(e.target.value)}
              placeholder={isHi ? "जैसे: तरंग प्रकाशिकी जांच" : "e.g. Wave Optics Check"}
              className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 min-h-10">
            <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={useTimeLimit}
                onChange={(e) => setUseTimeLimit(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span>{isHi ? "समय सीमा" : "Time Limit"}</span>
            </label>
            {useTimeLimit && (
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={120}
                  aria-label={isHi ? "समय (मिनट)" : "Time limit in minutes"}
                  value={timeLimitMinutes}
                  onChange={(e) => setTimeLimitMinutes(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
                  className="w-16 min-h-9 px-2 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs font-bold mono-data"
                />
                <span className="text-xs text-[var(--ink-secondary)]">{isHi ? "मिनट" : "min"}</span>
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 min-h-10 text-xs font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <span>{isHi ? "छात्रों के लिए प्रकाशित" : "Published for Students"}</span>
          </label>
        </div>

        <div className="space-y-3">
          {questions.map((q, qIdx) => (
            <fieldset
              key={q.id}
              className="lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-3 m-0"
            >
              <legend className="text-xs font-bold mono-data px-1">
                {isHi ? `प्रश्न ${qIdx + 1}` : `Question ${qIdx + 1}`}
              </legend>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  aria-label={`Question ${qIdx + 1} prompt`}
                  value={q.question}
                  onChange={(e) =>
                    setQuestions((prev) =>
                      prev.map((item, i) => (i === qIdx ? { ...item, question: e.target.value } : item))
                    )
                  }
                  placeholder={isHi ? "प्रश्न लिखें..." : "Enter question prompt..."}
                  className="flex-1 min-w-[200px] min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-surface)] text-sm"
                />
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveQuestion(qIdx, -1)}
                    disabled={qIdx === 0}
                    aria-label="Move question up"
                    className="p-1.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] disabled:opacity-40"
                  >
                    <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveQuestion(qIdx, 1)}
                    disabled={qIdx === questions.length - 1}
                    aria-label="Move question down"
                    className="p-1.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] disabled:opacity-40"
                  >
                    <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setQuestions((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== qIdx) : prev))
                    }
                    disabled={questions.length <= 1}
                    aria-label="Remove question"
                    className="p-1.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--danger-ink)] disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <p
                  id={`correct-help-${q.id}`}
                  className="text-xs font-semibold text-[var(--ink-secondary)]"
                >
                  {isHi
                    ? "सही उत्तर के सामने वाला रेडियो बटन चुनें"
                    : "Select the radio button next to the correct answer"}
                </p>

                {q.options.map((opt, optIdx) => {
                  const letter = String.fromCharCode(65 + optIdx);
                  const isCorrect = q.correct_index === optIdx;
                  return (
                    <div
                      key={optIdx}
                      className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 lms-control transition-colors ${
                        isCorrect
                          ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`correct-${q.id}`}
                        id={`correct-${q.id}-${optIdx}`}
                        checked={isCorrect}
                        aria-describedby={`correct-help-${q.id}`}
                        title={
                          isCorrect
                            ? isHi
                              ? `विकल्प ${letter} सही उत्तर के रूप में चुना गया है`
                              : `Option ${letter} is marked as the correct answer`
                            : isHi
                              ? `विकल्प ${letter} को सही उत्तर के रूप में चुनें`
                              : `Mark Option ${letter} as correct answer`
                        }
                        aria-label={
                          isCorrect
                            ? isHi
                              ? `विकल्प ${letter} सही उत्तर है`
                              : `Option ${letter} marked as correct answer`
                            : isHi
                              ? `विकल्प ${letter} को सही उत्तर के रूप में चुनें`
                              : `Mark Option ${letter} as correct answer`
                        }
                        onChange={() =>
                          setQuestions((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, correct_index: optIdx } : item))
                          )
                        }
                        className="w-4 h-4 accent-[var(--accent)] shrink-0 cursor-pointer"
                      />
                      <span
                        className={`text-xs font-bold mono-data w-5 shrink-0 ${
                          isCorrect ? "text-[var(--ink-primary)]" : "text-[var(--ink-secondary)]"
                        }`}
                        aria-hidden="true"
                      >
                        {letter}.
                      </span>
                      <input
                        type="text"
                        aria-label={isHi ? `विकल्प ${letter} का पाठ` : `Option ${letter} text`}
                        value={opt}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item, i) =>
                              i === qIdx
                                ? {
                                    ...item,
                                    options: item.options.map((o, oi) => (oi === optIdx ? e.target.value : o)),
                                  }
                                : item
                            )
                          )
                        }
                        placeholder={isHi ? `विकल्प ${letter}` : `Option ${letter}`}
                        className="flex-1 min-w-[140px] min-h-9 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-surface)] text-xs"
                      />
                      {isCorrect && (
                        <span className="lms-pill px-2 py-0.5 text-[11px] font-bold bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
                          <Check className="w-3 h-3" aria-hidden="true" />
                          <span>{isHi ? "सही" : "Correct"}</span>
                        </span>
                      )}
                      {q.options.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setQuestions((prev) =>
                              prev.map((item, i) =>
                                i === qIdx
                                  ? {
                                      ...item,
                                      options: item.options.filter((_, oi) => oi !== optIdx),
                                      correct_index:
                                        item.correct_index === optIdx
                                          ? 0
                                          : item.correct_index > optIdx
                                            ? item.correct_index - 1
                                            : item.correct_index,
                                    }
                                  : item
                              )
                            )
                          }
                          aria-label={isHi ? `विकल्प ${letter} हटाएँ` : `Remove option ${letter}`}
                          className="p-1.5 lms-control text-[var(--ink-secondary)] hover:text-[var(--danger-ink)] shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {q.options.length < 6 && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuestions((prev) =>
                        prev.map((item, i) => (i === qIdx ? { ...item, options: [...item.options, ""] } : item))
                      )
                    }
                    className="text-xs font-bold text-[var(--accent)] inline-flex items-center gap-1 py-1"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isHi ? "विकल्प जोड़ें" : "Add Option"}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_112px] gap-2">
                <input
                  type="text"
                  value={q.explanation}
                  onChange={(e) =>
                    setQuestions((prev) =>
                      prev.map((item, i) => (i === qIdx ? { ...item, explanation: e.target.value } : item))
                    )
                  }
                  placeholder={isHi ? "व्याख्या (वैकल्पिक)" : "Explanation (optional)"}
                  className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
                />
                <div className="inline-flex items-center gap-1.5 min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <label
                    htmlFor={`points-${q.id}`}
                    className="text-[11px] font-bold mono-data text-[var(--ink-secondary)] shrink-0"
                  >
                    {isHi ? "अंक" : "Pts"}
                  </label>
                  <input
                    id={`points-${q.id}`}
                    type="number"
                    min={1}
                    max={100}
                    aria-label={isHi ? "अंक (Points)" : "Points"}
                    value={q.points}
                    onChange={(e) =>
                      setQuestions((prev) =>
                        prev.map((item, i) =>
                          i === qIdx ? { ...item, points: Math.max(1, Number(e.target.value) || 1) } : item
                        )
                      )
                    }
                    className="w-full min-w-[40px] bg-transparent text-xs font-bold mono-data focus:outline-none"
                  />
                </div>
              </div>
            </fieldset>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => setQuestions((prev) => [...prev, makeEmptyQuestion(prev.length + 1)])}
            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isHi ? "प्रश्न जोड़ें" : "Add Question"}</span>
          </button>

          <button
            type="submit"
            disabled={savingQuiz}
            className="min-h-10 px-5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {savingQuiz
                ? isHi
                  ? "सहेज रहे हैं..."
                  : "Saving..."
                : editingQuizId
                  ? isHi
                    ? "अपडेट सहेजें"
                    : "Save Changes"
                  : isHi
                    ? "प्रश्नोत्तरी सहेजें"
                    : "Save Quiz"}
            </span>
          </button>
        </div>
      </form>

      {/* Saved Quizzes List */}
      <section aria-labelledby="saved-quizzes-heading" className="space-y-3">
        <h3 id="saved-quizzes-heading" className="text-base font-bold">
          {isHi ? `सहेजी गई प्रश्नोत्तरी (${quizzes.length})` : `Saved Quizzes (${quizzes.length})`}
        </h3>
        {loading ? (
          <p className="text-xs text-[var(--ink-secondary)]">{isHi ? "लोड हो रहा है..." : "Loading..."}</p>
        ) : quizzes.length === 0 ? (
          <div className="lms-card bg-[var(--bg-surface)] p-5 text-xs text-[var(--ink-secondary)]">
            {isHi ? "इस कक्षा के लिए अभी कोई प्रश्नोत्तरी नहीं है।" : "No custom quizzes saved for this class yet."}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {quizzes.map((q) => (
              <article key={q.id} className="lms-card bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-bold">{q.title}</h4>
                    <span className="lms-pill px-2 py-0.5 text-[10px] font-bold mono-data border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
                      {q.is_published ? (isHi ? "प्रकाशित" : "Published") : isHi ? "ड्राफ्ट" : "Draft"}
                    </span>
                  </div>
                  <p className="text-xs mono-data text-[var(--ink-secondary)]">
                    {q.questions.length} {isHi ? "प्रश्न" : "Q"}
                    {q.time_limit_sec ? ` · ${Math.round(q.time_limit_sec / 60)} min` : ` · ${isHi ? "बिना समय सीमा" : "Untimed"}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleEditQuiz(q)}
                    className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Edit2 className="w-3 h-3" aria-hidden="true" />
                    <span>{isHi ? "संपादित" : "Edit"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTogglePublish(q)}
                    className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-bold"
                  >
                    {q.is_published ? (isHi ? "छुपाएँ" : "Unpublish") : isHi ? "प्रकाशित करें" : "Publish"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAssignQuiz(q)}
                    className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Send className="w-3 h-3" aria-hidden="true" />
                    <span>{isHi ? "असाइन" : "Assign"}</span>
                  </button>
                  {selectedClass?.active_room_code && onPushQuizLive && (
                    <button
                      type="button"
                      onClick={() => void onPushQuizLive(q, selectedClass)}
                      className="min-h-8 px-2.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Radio className="w-3 h-3" aria-hidden="true" />
                      <span>{isHi ? "लाइव भेजें" : "Push Live"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDeleteQuiz(q)}
                    aria-label={`Delete ${q.title}`}
                    className="min-h-8 px-2 lms-control border border-[var(--border-subtle)] text-[var(--danger-ink)] hover:bg-[var(--danger-bg)]"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Assignments Manager */}
      <section aria-labelledby="assignments-mgr-heading" className="lms-card bg-[var(--bg-surface)] p-5 space-y-4">
        <h3 id="assignments-mgr-heading" className="text-base font-bold">
          {isHi ? `असाइनमेंट (${assignments.length})` : `Assignments (${assignments.length})`}
        </h3>
        <form onSubmit={(e) => void handleCreateAssignment(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            type="text"
            required
            aria-label="Assignment title"
            value={assignTitle}
            onChange={(e) => setAssignTitle(e.target.value)}
            placeholder={isHi ? "असाइनमेंट शीर्षक" : "Assignment title"}
            className="min-h-9 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs"
          />
          <input
            type="text"
            aria-label="Assignment description"
            value={assignDesc}
            onChange={(e) => setAssignDesc(e.target.value)}
            placeholder={isHi ? "निर्देश (वैकल्पिक)" : "Instructions (optional)"}
            className="min-h-9 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs"
          />
          <select
            aria-label="Link quiz"
            value={assignQuizId}
            onChange={(e) => setAssignQuizId(e.target.value)}
            className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs"
          >
            <option value="">{isHi ? "कोई क्विज़ नहीं जुड़ी" : "No linked quiz"}</option>
            {quizzes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={savingAssign}
            className="min-h-9 px-3 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isHi ? "असाइनमेंट जोड़ें" : "Add Assignment"}</span>
          </button>
        </form>

        {assignments.length > 0 && (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {assignments.map((a) => {
              const isOpen = activeSubmissionsAssignment?.id === a.id;
              return (
                <li key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <span className="font-bold">{a.title}</span>
                    {a.description && <span className="text-[var(--ink-secondary)]"> — {a.description}</span>}
                    {a.due_at && <span className="ml-2 mono-data text-[var(--ink-secondary)]">Due: {a.due_at}</span>}
                  </div>
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenSubmissions(a)}
                      aria-expanded={isOpen}
                      className={`min-h-8 px-2.5 lms-control text-[11px] font-bold inline-flex items-center gap-1 ${
                        isOpen
                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                      }`}
                    >
                      <span>{isHi ? "जमा कार्य" : "Submissions"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAssignment(a)}
                      aria-label={`Delete assignment ${a.title}`}
                      className="p-1.5 lms-control text-[var(--danger-ink)] hover:bg-[var(--danger-bg)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Inline Assignment Submissions & Grading Drawer */}
        {activeSubmissionsAssignment && (
          <section
            aria-label={
              isHi
                ? `${activeSubmissionsAssignment.title} के जमा कार्य`
                : `Submissions for ${activeSubmissionsAssignment.title}`
            }
            className="lms-surface border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold">
                  {isHi
                    ? `${activeSubmissionsAssignment.title} — जमा कार्य (${submissionsList.length})`
                    : `${activeSubmissionsAssignment.title} — Submissions (${submissionsList.length})`}
                </h4>
                <p className="text-[11px] text-[var(--ink-secondary)]">
                  {isHi
                    ? "छात्रों के उत्तर पढ़ें, अंक और फ़ीडबैक दें।"
                    : "Review student text responses, assign scores, and save feedback."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveSubmissionsAssignment(null);
                  setSubmissionsList([]);
                }}
                aria-label={isHi ? "जमा कार्य पैनल बंद करें" : "Close submissions panel"}
                className="min-h-8 min-w-8 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {submissionsError && (
              <div
                role="alert"
                className="p-2.5 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
              >
                {submissionsError}
              </div>
            )}

            {submissionsLoading ? (
              <p className="text-xs text-[var(--ink-secondary)]">
                {isHi ? "जमा कार्य लोड हो रहे हैं..." : "Loading submissions..."}
              </p>
            ) : submissionsList.length === 0 ? (
              <p className="text-xs text-[var(--ink-secondary)]">
                {isHi
                  ? "अभी किसी छात्र ने यह असाइनमेंट जमा नहीं किया है।"
                  : "No student submissions yet for this assignment."}
              </p>
            ) : (
              <div className="space-y-3">
                {submissionsList.map((sub) => {
                  const draft = gradeDrafts[sub.id] ?? { score: "", feedback: "" };
                  const isGraded = sub.status === "graded";
                  const submittedLabel = sub.submitted_at
                    ? new Date(sub.submitted_at).toLocaleString(isHi ? "hi-IN" : undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })
                    : "";
                  return (
                    <article
                      key={sub.id}
                      className="lms-surface border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold">{sub.student_name}</span>
                          {submittedLabel && (
                            <span className="ml-2 text-[11px] mono-data text-[var(--ink-secondary)]">
                              {submittedLabel}
                            </span>
                          )}
                        </div>
                        <span
                          className={`lms-pill px-2 py-0.5 text-[10px] font-bold mono-data ${
                            isGraded
                              ? "bg-[var(--accent-soft)] border border-[var(--accent)] text-[var(--ink-primary)]"
                              : "bg-[var(--bg-canvas)] border border-[var(--border-muted)] text-[var(--ink-secondary)]"
                          }`}
                        >
                          {isGraded
                            ? isHi
                              ? `मूल्यांकित: ${sub.score ?? 0}`
                              : `Graded: ${sub.score ?? 0}`
                            : isHi
                              ? "जमा किया गया"
                              : "Submitted"}
                        </span>
                      </div>

                      <div className="p-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs whitespace-pre-wrap leading-relaxed">
                        {sub.text_content}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr_auto] gap-2 items-end">
                        <div className="space-y-1">
                          <label htmlFor={`sub-score-${sub.id}`} className="block text-[11px] font-bold mono-data">
                            {isHi ? "अंक" : "Score"}
                          </label>
                          <input
                            id={`sub-score-${sub.id}`}
                            type="number"
                            min={0}
                            step="any"
                            value={draft.score}
                            onChange={(e) =>
                              setGradeDrafts((prev) => ({
                                ...prev,
                                [sub.id]: { ...draft, score: e.target.value },
                              }))
                            }
                            placeholder="0"
                            className="w-full min-h-9 px-2.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs font-bold mono-data"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={`sub-feedback-${sub.id}`} className="block text-[11px] font-bold mono-data">
                            {isHi ? "फ़ीडबैक" : "Feedback"}
                          </label>
                          <input
                            id={`sub-feedback-${sub.id}`}
                            type="text"
                            value={draft.feedback}
                            onChange={(e) =>
                              setGradeDrafts((prev) => ({
                                ...prev,
                                [sub.id]: { ...draft, feedback: e.target.value },
                              }))
                            }
                            placeholder={isHi ? "छात्र के लिए टिप्पणी..." : "Optional feedback for student..."}
                            className="w-full min-h-9 px-2.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={savingGradeId === sub.id}
                          onClick={() => void handleSaveGrade(sub)}
                          className="min-h-9 px-3.5 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {savingGradeId === sub.id
                              ? isHi
                                ? "सहेज रहे..."
                                : "Saving..."
                              : savedGradeId === sub.id
                                ? isHi
                                  ? "सहेजा गया"
                                  : "Saved"
                                : isHi
                                  ? "अंक सहेजें"
                                  : "Save Grade"}
                          </span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </section>
    </div>
  );
}
