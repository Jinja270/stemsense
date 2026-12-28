"use client";

import {
  BookOpen,
  Check,
  ClipboardList,
  Copy,
  Eye,
  GraduationCap,
  Headphones,
  Inbox,
  Library,
  Plus,
  Radio,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { AttendancePanel } from "@/components/classroom/AttendancePanel";
import { CustomQuizBuilder } from "@/components/classroom/CustomQuizBuilder";
import { GradebookPanel } from "@/components/classroom/GradebookPanel";
import {
  type ClassRecord,
  type CustomQuizRecord,
  LmsApiError,
  type RosterStudent,
  createClass,
  deleteClass,
  getClassRoster,
  listClasses,
} from "@/lib/lmsClient";
import { type VisionProfileId } from "@/lib/visionProfiles";
import type { LanguageCode } from "@/types/stemsense";

type TeacherTab = "classes" | "assignments" | "gradebook" | "doubts" | "library";

const QUICK_VISION_OPTIONS: Array<{ id: VisionProfileId; labelEn: string; labelHi: string }> = [
  { id: "standard", labelEn: "Standard", labelHi: "मानक" },
  { id: "antiglare", labelEn: "Dark Anti-Glare", labelHi: "डार्क एंटी-ग्लेयर" },
  { id: "dyslexia", labelEn: "Dyslexia & Focus", labelHi: "डिसलेक्सिया व फोकस" },
  { id: "steady", labelEn: "Steady Reader", labelHi: "स्थिर रीडर" },
];

interface TeacherDashboardProps {
  lang: LanguageCode;
  activeVisionProfile: VisionProfileId;
  screenReaderMode: boolean;
  lanIp?: string | null;
  activeRoomCode?: string | null;
  onChangeLang: (lang: LanguageCode) => void;
  onSelectVisionProfile: (id: VisionProfileId) => void;
  onToggleScreenReaderMode: () => void;
  onLaunchLiveClass: (cls: ClassRecord) => Promise<void>;
  onOpenLibrary: () => void;
  onPushQuizLive?: (quiz: CustomQuizRecord, cls: ClassRecord) => Promise<void>;
}

export function TeacherDashboard({
  lang,
  activeVisionProfile,
  screenReaderMode,
  lanIp,
  activeRoomCode,
  onChangeLang,
  onSelectVisionProfile,
  onToggleScreenReaderMode,
  onLaunchLiveClass,
  onOpenLibrary,
  onPushQuizLive,
}: TeacherDashboardProps) {
  const isHi = lang === "hi";
  const [activeTab, setActiveTab] = useState<TeacherTab>("classes");
  const [gradebookSubTab, setGradebookSubTab] = useState<"grades" | "attendance">("grades");
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create class form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [className, setClassName] = useState("");
  const [subject, setSubject] = useState("Physics");
  const [teacherName, setTeacherName] = useState("");
  const [creating, setCreating] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);

  // Roster drawer
  const [rosterClass, setRosterClass] = useState<ClassRecord | null>(null);
  const [rosterStudents, setRosterStudents] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);

  const loadClasses = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const items = await listClasses();
      setClasses(items);
    } catch (err) {
      const msg =
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कक्षाएँ लोड नहीं हो सकीं।"
            : "Could not load classes. Check that the backend server is running.";
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  const handleCreateClass = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = className.trim();
    if (!cleanName) {
      setErrorMsg(isHi ? "कृपया कक्षा का नाम लिखें।" : "Please enter a class name.");
      return;
    }
    setCreating(true);
    setErrorMsg(null);
    try {
      const created = await createClass({
        name: cleanName,
        subject: subject.trim() || "STEM",
        teacher_name: teacherName.trim() || "Teacher",
      });
      setClasses((prev) => [created, ...prev]);
      setClassName("");
      setShowCreateForm(false);
      const msg = isHi
        ? `कक्षा "${created.name}" बनाई गई। कोड: ${created.code}`
        : `Created "${created.name}". Class Code: ${created.code}`;
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कक्षा बनाई नहीं जा सकी।"
            : "Could not create class."
      );
    } finally {
      setCreating(false);
    }
  };

  const handleCopyCode = async (cls: ClassRecord) => {
    try {
      await navigator.clipboard.writeText(cls.code);
      setCopiedId(cls.id);
      announceToScreenReader(
        isHi ? `कोड ${cls.code} कॉपी हो गया।` : `Copied class code ${cls.code}.`,
        "polite"
      );
      window.setTimeout(() => setCopiedId((cur) => (cur === cls.id ? null : cur)), 1800);
    } catch {
      setStatusMsg(isHi ? `कक्षा कोड: ${cls.code}` : `Class code: ${cls.code}`);
    }
  };

  const handleViewRoster = async (cls: ClassRecord) => {
    setRosterClass(cls);
    setRosterStudents([]);
    setRosterLoading(true);
    try {
      const res = await getClassRoster(cls.id);
      setRosterStudents(res.students);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "छात्र सूची लोड नहीं हो सकी।"
            : "Could not load student roster."
      );
    } finally {
      setRosterLoading(false);
    }
  };

  const handleDeleteClass = async (cls: ClassRecord) => {
    try {
      await deleteClass(cls.id);
      setClasses((prev) => prev.filter((item) => item.id !== cls.id));
      if (rosterClass?.id === cls.id) setRosterClass(null);
      const msg = isHi ? `कक्षा "${cls.name}" हटाई गई।` : `Deleted "${cls.name}".`;
      setStatusMsg(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कक्षा हटाई नहीं जा सकी।"
            : "Could not delete class."
      );
    }
  };

  const handleLaunchLive = async (cls: ClassRecord) => {
    setLaunchingId(cls.id);
    setErrorMsg(null);
    try {
      await onLaunchLiveClass(cls);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isHi
            ? "लाइव कक्षा शुरू नहीं हो सकी।"
            : "Could not launch live class."
      );
    } finally {
      setLaunchingId(null);
    }
  };

  const totalStudents = classes.reduce((sum, c) => sum + (c.enrolled_count || 0), 0);
  const totalAssignments = classes.reduce((sum, c) => sum + (c.assignments_count || 0), 0);
  const totalQuizzes = classes.reduce((sum, c) => sum + (c.quizzes_count || 0), 0);
  const totalOpenDoubts = classes.reduce((sum, c) => sum + (c.open_doubts_count || 0), 0);

  const navItems: Array<{
    id: TeacherTab;
    labelEn: string;
    labelHi: string;
    icon: typeof Users;
    badge?: number;
  }> = [
    { id: "classes", labelEn: "My Classes", labelHi: "मेरी कक्षाएँ", icon: Users, badge: classes.length },
    {
      id: "assignments",
      labelEn: "Assignments & Quizzes",
      labelHi: "कार्य व प्रश्नोत्तरी",
      icon: ClipboardList,
      badge: totalAssignments + totalQuizzes,
    },
    {
      id: "gradebook",
      labelEn: "Gradebook & Attendance",
      labelHi: "ग्रेडबुक व उपस्थिति",
      icon: GraduationCap,
      badge: totalStudents,
    },
    {
      id: "doubts",
      labelEn: "Doubt Inbox",
      labelHi: "प्रश्न इनबॉक्स",
      icon: Inbox,
      badge: totalOpenDoubts,
    },
    { id: "library", labelEn: "Textbook Library", labelHi: "पाठ्यपुस्तक पुस्तकालय", icon: Library },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-x-clip">
      <header
        aria-label={isHi ? "शिक्षक कंसोल शीर्ष पट्टी" : "Teacher Console header"}
        className="border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 sm:px-6 py-3"
      >
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 items-center justify-center lms-control bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight leading-tight truncate">
                STEMSense
              </h1>
              <p className="text-[11px] font-semibold mono-data text-[var(--ink-secondary)]">
                {isHi ? "शिक्षक कंसोल" : "Teacher Console"}
              </p>
            </div>
            {lanIp && (
              <span className="hidden sm:inline-flex items-center gap-1.5 lms-pill px-2.5 py-1 text-[11px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <Radio className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                <span>LAN: {lanIp}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleScreenReaderMode}
              aria-pressed={screenReaderMode}
              className={`min-h-9 px-3 py-1 lms-pill text-xs font-bold mono-data border inline-flex items-center gap-1.5 transition-colors ${
                screenReaderMode
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              <Headphones className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isHi ? `SR: ${screenReaderMode ? "चालू" : "बंद"}` : `SR First: ${screenReaderMode ? "ON" : "OFF"}`}</span>
            </button>

            <div className="inline-flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" aria-hidden="true" />
              <label htmlFor="teacher-vision-profile" className="sr-only">
                {isHi ? "दृष्टि प्रोफ़ाइल" : "Vision Profile"}
              </label>
              <select
                id="teacher-vision-profile"
                value={activeVisionProfile}
                onChange={(e) => onSelectVisionProfile(e.target.value as VisionProfileId)}
                className="min-h-9 h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] text-xs font-bold mono-data max-w-full"
              >
                {QUICK_VISION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {isHi ? opt.labelHi : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <fieldset
              aria-label={isHi ? "इंटरफ़ेस भाषा चुनें" : "Select interface language"}
              className="inline-flex lms-control overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0 m-0"
            >
              <button
                type="button"
                onClick={() => onChangeLang("en")}
                aria-pressed={lang === "en"}
                className={`px-2.5 min-h-9 h-9 text-xs font-bold mono-data transition-colors ${
                  lang === "en"
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => onChangeLang("hi")}
                aria-pressed={lang === "hi"}
                className={`px-2.5 min-h-9 h-9 text-xs font-bold mono-data transition-colors ${
                  lang === "hi"
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                हिन्दी
              </button>
            </fieldset>
          </div>
        </div>
      </header>

      <div className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
        <nav
          aria-label={isHi ? "शिक्षक नेविगेशन" : "Teacher navigation"}
          className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === "library") {
                    onOpenLibrary();
                    return;
                  }
                  setActiveTab(item.id);
                }}
                aria-current={isActive ? "page" : undefined}
                className={`min-h-10 px-3 py-2 lms-control text-left text-sm font-semibold inline-flex items-center justify-between gap-2 whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "bg-transparent text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{isHi ? item.labelHi : item.labelEn}</span>
                </span>
                {typeof item.badge === "number" && (
                  <span
                    className={`lms-pill px-2 py-0.5 text-[11px] font-bold mono-data ${
                      isActive
                        ? "bg-[var(--bg-surface)] text-[var(--ink-primary)]"
                        : "bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <main
          id="reader-main"
          tabIndex={-1}
          className="space-y-5 min-w-0 p-2 sm:p-3 -m-2 sm:-m-3 lms-surface focus:outline-none focus-visible:outline-[3px] focus-visible:outline-offset-4"
        >
          {errorMsg && (
            <div
              role="alert"
              className="p-3 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-sm font-medium"
            >
              {errorMsg}
            </div>
          )}

          {statusMsg && !errorMsg && (
            <output className="block p-3 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-sm font-medium">
              {statusMsg}
            </output>
          )}

          {activeTab === "classes" && (
            <section aria-labelledby="teacher-classes-heading" className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id="teacher-classes-heading" className="text-2xl font-bold tracking-tight">
                    {isHi ? "मेरी कक्षाएँ" : "My Classes"}
                  </h2>
                  <p className="text-sm text-[var(--ink-secondary)]">
                    {isHi
                      ? "कक्षा बनाएँ, 6-अक्षर कोड साझा करें और लाइव पाठ शुरू करें।"
                      : "Create classes, share 6-character join codes, and launch live lessons."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowCreateForm((prev) => !prev)}
                  className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity"
                >
                  <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{isHi ? "नई कक्षा बनाएँ" : "Create Class"}</span>
                </button>
              </div>

              {showCreateForm && (
                <form
                  onSubmit={(e) => void handleCreateClass(e)}
                  className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold">
                      {isHi ? "नई कक्षा का विवरण" : "New Class Details"}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowCreateForm(false)}
                      aria-label={isHi ? "फ़ॉर्म बंद करें" : "Close form"}
                      className="p-1.5 lms-control hover:bg-[var(--bg-subtle)]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="new-class-name" className="block text-xs font-bold mono-data">
                        {isHi ? "कक्षा का नाम" : "Class Name"}
                      </label>
                      <input
                        id="new-class-name"
                        type="text"
                        required
                        value={className}
                        onChange={(e) => setClassName(e.target.value)}
                        placeholder={isHi ? "जैसे: कक्षा 12 भौतिकी A" : "e.g. Class 12 Physics A"}
                        className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-class-subject" className="block text-xs font-bold mono-data">
                        {isHi ? "विषय" : "Subject"}
                      </label>
                      <input
                        id="new-class-subject"
                        type="text"
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder="Physics"
                        className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-class-teacher" className="block text-xs font-bold mono-data">
                        {isHi ? "शिक्षक का नाम" : "Teacher Name"}
                      </label>
                      <input
                        id="new-class-teacher"
                        type="text"
                        value={teacherName}
                        onChange={(e) => setTeacherName(e.target.value)}
                        placeholder={isHi ? "आपका नाम" : "Your name"}
                        className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setShowCreateForm(false)}
                      className="min-h-9 px-4 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold"
                    >
                      {isHi ? "रद्द करें" : "Cancel"}
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="min-h-9 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold disabled:opacity-60"
                    >
                      {creating
                        ? isHi
                          ? "बन रहा है..."
                          : "Creating..."
                        : isHi
                          ? "कक्षा सहेजें"
                          : "Save Class"}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
                  {isHi ? "कक्षाएँ लोड हो रही हैं..." : "Loading classes..."}
                </div>
              ) : classes.length === 0 ? (
                <div className="lms-card bg-[var(--bg-surface)] p-8 text-center space-y-3">
                  <Users className="w-8 h-8 mx-auto text-[var(--accent)]" aria-hidden="true" />
                  <h3 className="text-lg font-bold">
                    {isHi ? "अभी कोई कक्षा नहीं है" : "No classes yet"}
                  </h3>
                  <p className="text-sm text-[var(--ink-secondary)] max-w-md mx-auto">
                    {isHi
                      ? "अपनी पहली कक्षा बनाएँ ताकि आपको 6-अक्षर का जॉइन कोड और लाइव रूम मिल सके।"
                      : "Create your first class to get a 6-character join code and link live classroom sessions."}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(true)}
                    className="min-h-10 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{isHi ? "पहली कक्षा बनाएँ" : "Create First Class"}</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {classes.map((cls) => {
                    const isLive = Boolean(
                      cls.active_room_code || (activeRoomCode && cls.active_room_code === activeRoomCode)
                    );
                    return (
                      <article
                        key={cls.id}
                        className="lms-card bg-[var(--bg-surface)] p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="text-lg font-bold tracking-tight truncate">
                                {cls.name}
                              </h3>
                              <p className="text-xs text-[var(--ink-secondary)]">
                                {cls.subject}
                                {cls.teacher_name ? ` · ${cls.teacher_name}` : ""}
                              </p>
                            </div>
                            {isLive && (
                              <span className="lms-pill px-2.5 py-0.5 text-[11px] font-bold mono-data bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                                {isHi ? "लाइव" : "Live"}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 lms-surface bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                            <div>
                              <span className="block text-[10px] font-bold mono-data uppercase text-[var(--ink-secondary)]">
                                {isHi ? "कक्षा कोड" : "Class Code"}
                              </span>
                              <span className="text-base font-bold mono-data tracking-widest">
                                {cls.code}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyCode(cls)}
                              className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1 hover:bg-[var(--accent-soft)]"
                            >
                              {copiedId === cls.id ? (
                                <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>{copiedId === cls.id ? (isHi ? "कॉपी हुआ" : "Copied") : isHi ? "कॉपी" : "Copy Code"}</span>
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-3 text-xs font-semibold text-[var(--ink-secondary)] mono-data">
                            <span>
                              {cls.enrolled_count} {isHi ? "छात्र" : "students"}
                            </span>
                            <span>
                              {cls.assignments_count + cls.quizzes_count} {isHi ? "कार्य/क्विज़" : "tasks"}
                            </span>
                            <span>
                              {cls.open_doubts_count} {isHi ? "खुले प्रश्न" : "open doubts"}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={launchingId === cls.id}
                            onClick={() => void handleLaunchLive(cls)}
                            className="flex-1 min-w-[140px] min-h-9 px-3 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                          >
                            <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {launchingId === cls.id
                                ? isHi
                                  ? "शुरू हो रहा..."
                                  : "Launching..."
                                : isHi
                                  ? "लाइव कक्षा शुरू करें"
                                  : "Launch Live Class"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleViewRoster(cls)}
                            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold hover:bg-[var(--accent-soft)]"
                          >
                            {isHi ? "छात्र सूची" : "View Roster"}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteClass(cls)}
                            aria-label={isHi ? `${cls.name} हटाएँ` : `Delete ${cls.name}`}
                            className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--danger-ink)] hover:bg-[var(--danger-bg)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Roster Drawer / Panel */}
              {rosterClass && (
                <section
                  aria-labelledby="roster-heading"
                  className="lms-card bg-[var(--bg-surface)] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 id="roster-heading" className="text-base font-bold">
                      {isHi
                        ? `${rosterClass.name} — छात्र सूची`
                        : `${rosterClass.name} — Enrolled Roster`}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setRosterClass(null)}
                      aria-label={isHi ? "सूची बंद करें" : "Close roster"}
                      className="p-1.5 lms-control hover:bg-[var(--bg-subtle)]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {rosterLoading ? (
                    <p className="text-sm text-[var(--ink-secondary)]">
                      {isHi ? "सूची लोड हो रही है..." : "Loading roster..."}
                    </p>
                  ) : rosterStudents.length === 0 ? (
                    <p className="text-sm text-[var(--ink-secondary)]">
                      {isHi
                        ? `अभी कोई छात्र नहीं जुड़ा है। कक्षा कोड ${rosterClass.code} छात्रों के साथ साझा करें।`
                        : `No students enrolled yet. Share class code ${rosterClass.code} with your students.`}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] text-[var(--ink-secondary)] mono-data">
                            <th className="py-2 pr-3 font-bold">{isHi ? "छात्र का नाम" : "Student Name"}</th>
                            <th className="py-2 pr-3 font-bold">{isHi ? "उपस्थिति" : "Attendance"}</th>
                            <th className="py-2 font-bold">{isHi ? "जमा कार्य" : "Submissions"}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rosterStudents.map((stu) => (
                            <tr key={stu.student_id} className="border-b border-[var(--border-subtle)] last:border-b-0">
                              <td className="py-2 pr-3 font-semibold">{stu.student_name}</td>
                              <td className="py-2 pr-3 mono-data">{stu.attendance_count}</td>
                              <td className="py-2 mono-data">{stu.submission_count}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </section>
          )}

          {activeTab === "assignments" && (
            <CustomQuizBuilder
              lang={lang}
              classes={classes}
              onCountsChanged={() => void loadClasses()}
              onPushQuizLive={onPushQuizLive}
            />
          )}

          {activeTab === "gradebook" && (
            <div className="space-y-4">
              <div
                role="tablist"
                aria-label={isHi ? "ग्रेडबुक अनुभाग" : "Gradebook sections"}
                className="inline-flex lms-control overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={gradebookSubTab === "grades"}
                  onClick={() => setGradebookSubTab("grades")}
                  className={`min-h-8 px-3.5 lms-control text-xs font-bold ${
                    gradebookSubTab === "grades"
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {isHi ? "ग्रेड" : "Grades"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={gradebookSubTab === "attendance"}
                  onClick={() => setGradebookSubTab("attendance")}
                  className={`min-h-8 px-3.5 lms-control text-xs font-bold ${
                    gradebookSubTab === "attendance"
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {isHi ? "उपस्थिति" : "Attendance"}
                </button>
              </div>
              {gradebookSubTab === "grades" ? (
                <GradebookPanel lang={lang} classes={classes} />
              ) : (
                <AttendancePanel lang={lang} classes={classes} />
              )}
            </div>
          )}

          {activeTab === "doubts" && (
            <section className="lms-card bg-[var(--bg-surface)] p-6 space-y-2">
              <h2 className="text-xl font-bold tracking-tight">
                {isHi ? "प्रश्न इनबॉक्स" : "Doubt Inbox"}
              </h2>
              <p className="text-sm text-[var(--ink-secondary)]">
                {isHi
                  ? `खुले प्रश्न: ${totalOpenDoubts}`
                  : `Open student doubts: ${totalOpenDoubts}`}
              </p>
              <p className="text-xs text-[var(--ink-secondary)]">
                {isHi
                  ? "छात्रों द्वारा भेजे गए प्रश्न और फॉलो-अप यहाँ दिखाई देंगे।"
                  : "Questions raised by enrolled students during classes and self study will appear here."}
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
