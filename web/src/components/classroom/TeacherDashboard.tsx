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
  Plus,
  Radio,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { AttendancePanel } from "@/components/classroom/AttendancePanel";
import { CloudAuthButton } from "@/components/classroom/CloudAuthModal";
import {
  type CloudUserProfile,
  publishClassLiveState,
  syncAllTeacherLocalDataToCloud,
} from "@/lib/cloudSync";
import { getSupabaseClient } from "@/lib/supabaseClient";
import { CustomQuizBuilder } from "@/components/classroom/CustomQuizBuilder";
import { GradebookPanel } from "@/components/classroom/GradebookPanel";
import {
  StartClassModal,
  type StartClassSelection,
} from "@/components/classroom/StartClassModal";
import { TeacherDoubtInbox } from "@/components/classroom/TeacherDoubtInbox";
import {
  type ClassRecord,
  type CustomQuizRecord,
  LmsApiError,
  type RosterEntryInput,
  type RosterStudent,
  addRosterStudent,
  bulkAddRosterStudents,
  createClass,
  deleteClass,
  getClassRoster,
  listClasses,
  removeRosterStudent,
} from "@/lib/lmsClient";
import { type VisionProfileId } from "@/lib/visionProfiles";
import type { LanguageCode } from "@/types/stemsense";

export type { StartClassSelection };

type TeacherTab = "classes" | "assignments" | "gradebook" | "doubts";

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
  onLaunchLiveClass: (cls: ClassRecord, selection?: StartClassSelection) => Promise<void>;
  onReturnToLiveClass?: () => void;
  onOpenLibrary?: () => void;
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
  onReturnToLiveClass,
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
  const [startClassTarget, setStartClassTarget] = useState<ClassRecord | null>(null);

  // Roster drawer & Google Classroom-style enrollment management
  const [rosterClass, setRosterClass] = useState<ClassRecord | null>(null);
  const [rosterStudents, setRosterStudents] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterNotice, setRosterNotice] = useState<string | null>(null);
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentEmail, setNewStudentEmail] = useState("");
  const [addingStudent, setAddingStudent] = useState(false);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkAdding, setBulkAdding] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingStudentId, setRemovingStudentId] = useState<string | null>(null);

  const loadClasses = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    if (!silent) setErrorMsg(null);
    try {
      const items = await listClasses();
      const stale = items.filter(
        (c) => Boolean(c.active_room_code) && c.active_room_code !== activeRoomCode
      );
      if (stale.length > 0) {
        const deadIds = new Set<string>();
        await Promise.all(
          stale.map(async (c) => {
            const code = c.active_room_code;
            if (!code) return;
            try {
              const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`, {
                cache: "no-store",
              });
              if (res.status === 404) {
                deadIds.add(c.id);
                void publishClassLiveState(c.id, null, null);
              }
            } catch {
              // Keep existing value if backend is momentarily unreachable.
            }
          })
        );
        setClasses(
          deadIds.size > 0
            ? items.map((c) => (deadIds.has(c.id) ? { ...c, active_room_code: null } : c))
            : items
        );
      } else {
        setClasses(items);
      }
    } catch (err) {
      if (!silent) {
        const msg =
          err instanceof LmsApiError
            ? err.message
            : isHi
              ? "कक्षाएँ लोड नहीं हो सकीं।"
              : "Could not load classes. Check that the backend server is running.";
        setErrorMsg(msg);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeRoomCode, isHi]);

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
    setRosterError(null);
    setRosterNotice(null);
    setNewStudentName("");
    setNewStudentEmail("");
    setShowBulkAdd(false);
    setBulkText("");
    setConfirmRemoveId(null);
    setRosterLoading(true);
    try {
      const res = await getClassRoster(cls.id);
      setRosterStudents(res.students);
    } catch (err) {
      setRosterError(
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

  const syncClassEnrolledCount = useCallback((classId: string, count: number) => {
    setClasses((prev) =>
      prev.map((c) => (c.id === classId ? { ...c, enrolled_count: count } : c))
    );
    setRosterClass((prev) =>
      prev && prev.id === classId ? { ...prev, enrolled_count: count } : prev
    );
  }, []);

  const handleAddStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!rosterClass) return;
    const cleanName = newStudentName.trim();
    const cleanEmail = newStudentEmail.trim().toLowerCase();
    if (!cleanEmail && !cleanName) {
      setRosterError(
        isHi
          ? "कृपया छात्र का ईमेल या नाम (कम से कम एक) दर्ज करें।"
          : "Please enter at least the student's email or name."
      );
      return;
    }
    setAddingStudent(true);
    setRosterError(null);
    setRosterNotice(null);
    try {
      const added = await addRosterStudent(rosterClass.id, {
        ...(cleanName ? { full_name: cleanName } : {}),
        ...(cleanEmail ? { email: cleanEmail } : {}),
      });
      const refreshed = await getClassRoster(rosterClass.id);
      setRosterStudents(refreshed.students);
      syncClassEnrolledCount(rosterClass.id, refreshed.students.length);
      setNewStudentName("");
      setNewStudentEmail("");
      const label = cleanName || cleanEmail || added.student_name;
      const msg = isHi
        ? `"${label}" को सूची में जोड़ा गया।`
        : `Added "${label}" to the roster.`;
      setRosterNotice(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setRosterError(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "छात्र जोड़ा नहीं जा सका।"
            : "Could not add student."
      );
    } finally {
      setAddingStudent(false);
    }
  };

  const handleBulkAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!rosterClass) return;
    const entries: RosterEntryInput[] = [];
    for (const rawLine of bulkText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line
        .split(/[,\t;]/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length === 0) continue;
      if (parts.length === 1) {
        const token = parts[0];
        if (token.includes("@")) {
          entries.push({ email: token });
        } else {
          entries.push({ full_name: token });
        }
      } else {
        const first = parts[0];
        const second = parts[1];
        if (first.includes("@") && !second.includes("@")) {
          entries.push({ email: first, full_name: second });
        } else {
          entries.push({ full_name: first, email: second });
        }
      }
    }
    if (entries.length === 0) {
      setRosterError(
        isHi
          ? "कम से कम एक पंक्ति दर्ज करें (जैसे: aarav@school.edu या आरव शर्मा, aarav@school.edu)।"
          : "Enter at least one line (e.g. aarav@school.edu or Aarav Sharma, aarav@school.edu)."
      );
      return;
    }
    setBulkAdding(true);
    setRosterError(null);
    setRosterNotice(null);
    try {
      const res = await bulkAddRosterStudents(rosterClass.id, entries);
      setRosterStudents(res.students);
      syncClassEnrolledCount(rosterClass.id, res.students.length);
      setBulkText("");
      setShowBulkAdd(false);
      const msg = isHi
        ? `${res.added_count} छात्र जोड़े गए (${res.skipped_count} पहले से थे)।`
        : `Added ${res.added_count} student${res.added_count === 1 ? "" : "s"}${res.skipped_count ? ` (${res.skipped_count} skipped)` : ""}.`;
      setRosterNotice(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setRosterError(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "छात्र सूची एक साथ जोड़ी नहीं जा सकी।"
            : "Could not bulk add students."
      );
    } finally {
      setBulkAdding(false);
    }
  };

  const handleRemoveStudent = async (stu: RosterStudent) => {
    if (!rosterClass) return;
    setRemovingStudentId(stu.student_id);
    setRosterError(null);
    setRosterNotice(null);
    try {
      await removeRosterStudent(rosterClass.id, stu.student_id);
      const next = rosterStudents.filter((s) => s.student_id !== stu.student_id);
      setRosterStudents(next);
      syncClassEnrolledCount(rosterClass.id, next.length);
      setConfirmRemoveId(null);
      const msg = isHi
        ? `"${stu.student_name}" को हटाया गया।`
        : `Removed "${stu.student_name}" from roster.`;
      setRosterNotice(msg);
      announceToScreenReader(msg, "polite");
    } catch (err) {
      setRosterError(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "छात्र हटाया नहीं जा सका।"
            : "Could not remove student."
      );
    } finally {
      setRemovingStudentId(null);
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

  const handleConfirmStartClass = async (cls: ClassRecord, selection: StartClassSelection) => {
    setLaunchingId(cls.id);
    setErrorMsg(null);
    try {
      await onLaunchLiveClass(cls, selection);
      setStartClassTarget(null);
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
      labelHi: "असाइनमेंट व प्रश्नोत्तरी",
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
  ];

  const [cloudProfile, setCloudProfile] = useState<CloudUserProfile | null>(null);
  const rosterClassRef = useRef<ClassRecord | null>(null);
  useEffect(() => {
    rosterClassRef.current = rosterClass;
  }, [rosterClass]);

  const lastCloudUserRef = useRef<string | null>(null);
  const handleCloudAuthChange = useCallback(
    (profile: CloudUserProfile | null) => {
      setCloudProfile(profile);
      const nextId = profile?.id ?? null;
      if (lastCloudUserRef.current !== nextId) {
        lastCloudUserRef.current = nextId;
        if (profile) {
          void syncAllTeacherLocalDataToCloud().finally(() => {
            void loadClasses();
          });
        } else {
          void loadClasses();
        }
      }
    },
    [loadClasses]
  );

  // Supabase Realtime updates so remote student joins, submissions, and async doubts
  // refresh teacher counts and open roster automatically without reloading.
  useEffect(() => {
    if (!cloudProfile) return;
    const client = getSupabaseClient();
    if (!client) return;

    let refreshTimer: number | null = null;
    let shouldRefreshRoster = false;

    const scheduleRefresh = (withRoster = false) => {
      if (withRoster) shouldRefreshRoster = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void loadClasses(true);
        const openRoster = rosterClassRef.current;
        if (shouldRefreshRoster && openRoster) {
          shouldRefreshRoster = false;
          void getClassRoster(openRoster.id)
            .then((res) => {
              if (rosterClassRef.current?.id === openRoster.id) {
                setRosterStudents(res.students);
              }
            })
            .catch(() => {
              // ignore transient background roster refresh errors
            });
        } else {
          shouldRefreshRoster = false;
        }
      }, 250);
    };

    const channel = client
      .channel(`teacher-dash-rt-${cloudProfile.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "enrollments" },
        () => scheduleRefresh(true)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "doubts" },
        () => scheduleRefresh(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "submissions" },
        () => scheduleRefresh(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "assignment_submissions" },
        () => scheduleRefresh(false)
      )
      .subscribe();

    return () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      void client.removeChannel(channel);
    };
  }, [cloudProfile, loadClasses]);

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
            {activeRoomCode && onReturnToLiveClass && (
              <button
                type="button"
                onClick={onReturnToLiveClass}
                className="min-h-9 px-3 py-1 lms-pill text-xs font-bold mono-data bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1.5 hover:opacity-90"
              >
                <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? `रूम ${activeRoomCode} पर लौटें` : `Return to Room ${activeRoomCode}`}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CloudAuthButton defaultRole="teacher" lang={lang} onAuthChange={handleCloudAuthChange} />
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

      <div className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col lg:grid lg:grid-cols-[240px_1fr] gap-6 lg:items-start lg:content-start">
        <nav
          aria-label={isHi ? "शिक्षक नेविगेशन" : "Teacher navigation"}
          className="flex flex-wrap lg:flex-col gap-1.5 min-w-0"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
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
          className="space-y-5 min-w-0 p-1 sm:p-2 lms-surface focus:outline-none focus-visible:outline-[3px] focus-visible:outline-offset-4"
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
                              <span className="inline-flex items-center gap-1.5 lms-pill px-2.5 py-0.5 text-[11px] font-extrabold mono-data border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] shrink-0 max-w-full">
                                <span
                                  aria-hidden="true"
                                  className="inline-block h-2 w-2 rounded-full bg-current motion-safe:animate-pulse shrink-0"
                                />
                                <span className="truncate">
                                  {cls.active_room_code
                                    ? isHi
                                      ? `LIVE · रूम ${cls.active_room_code}`
                                      : `LIVE · Room ${cls.active_room_code}`
                                    : isHi
                                      ? "लाइव"
                                      : "Live"}
                                </span>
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
                          {activeRoomCode && cls.active_room_code === activeRoomCode && onReturnToLiveClass ? (
                            <button
                              type="button"
                              onClick={onReturnToLiveClass}
                              className="flex-1 min-w-[140px] min-h-9 px-3 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90"
                            >
                              <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {isHi
                                  ? `लाइव कक्षा पर लौटें (${activeRoomCode})`
                                  : `Return to Live Class (${activeRoomCode})`}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={launchingId === cls.id}
                              onClick={() => setStartClassTarget(cls)}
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
                          )}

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

              {/* Google Classroom-Style Roster Management Panel */}
              {rosterClass && (
                <section
                  aria-labelledby="roster-heading"
                  className="lms-card bg-[var(--bg-surface)] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 id="roster-heading" className="text-base font-bold">
                        {isHi
                          ? `${rosterClass.name} — छात्र सूची`
                          : `${rosterClass.name} — Class Roster`}
                      </h3>
                      <p className="text-xs text-[var(--ink-secondary)]">
                        {isHi
                          ? "छात्रों को केवल ईमेल से, केवल नाम से, या दोनों से जोड़ें — या पूरी कक्षा एक साथ पेस्ट करें।"
                          : "Add students by email only, name only, or both — or paste your whole roster at once."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRosterClass(null)}
                      aria-label={isHi ? "सूची बंद करें" : "Close roster"}
                      className="min-h-9 min-w-9 inline-flex items-center justify-center lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {rosterError && (
                    <div
                      role="alert"
                      className="p-2.5 lms-surface border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
                    >
                      {rosterError}
                    </div>
                  )}

                  {rosterNotice && !rosterError && (
                    <output className="block p-2.5 lms-surface border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-semibold">
                      {rosterNotice}
                    </output>
                  )}

                  {/* Add Student Form */}
                  <div className="p-4 lms-surface border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold mono-data">
                        {isHi ? "छात्र जोड़ें" : "Add Student"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowBulkAdd((prev) => !prev);
                          setRosterError(null);
                        }}
                        aria-expanded={showBulkAdd}
                        className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold hover:bg-[var(--accent-soft)]"
                      >
                        {showBulkAdd
                          ? isHi
                            ? "एकल फ़ॉर्म दिखाएँ"
                            : "Hide Bulk Add"
                          : isHi
                            ? "एक साथ जोड़ें (Bulk Add)"
                            : "Bulk Add"}
                      </button>
                    </div>

                    {!showBulkAdd ? (
                      <form
                        onSubmit={(e) => void handleAddStudent(e)}
                        className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2.5 items-end"
                      >
                        <div className="space-y-1">
                          <label htmlFor="roster-student-email" className="block text-[11px] font-bold mono-data">
                            {isHi ? "ईमेल" : "Email"}
                          </label>
                          <input
                            id="roster-student-email"
                            type="email"
                            value={newStudentEmail}
                            onChange={(e) => setNewStudentEmail(e.target.value)}
                            placeholder="ananya@school.edu"
                            className="w-full min-h-9 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-surface)] text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="roster-student-name" className="block text-[11px] font-bold mono-data">
                            {isHi ? "छात्र का नाम (वैकल्पिक)" : "Student Name (optional)"}
                          </label>
                          <input
                            id="roster-student-name"
                            type="text"
                            value={newStudentName}
                            onChange={(e) => setNewStudentName(e.target.value)}
                            placeholder={isHi ? "जैसे: अनन्या वर्मा" : "e.g. Ananya Verma"}
                            className="w-full min-h-9 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-surface)] text-xs"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={addingStudent}
                          className="min-h-9 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {addingStudent
                              ? isHi
                                ? "जोड़ रहे..."
                                : "Adding..."
                              : isHi
                                ? "छात्र जोड़ें"
                                : "Add Student"}
                          </span>
                        </button>
                      </form>
                    ) : (
                      <form onSubmit={(e) => void handleBulkAdd(e)} className="space-y-2.5">
                        <label htmlFor="roster-bulk-textarea" className="block text-xs font-semibold text-[var(--ink-secondary)]">
                          {isHi
                            ? "हर पंक्ति में एक छात्र लिखें (email@school.edu, Name, email@school.edu, या Name):"
                            : "Paste one student per line (email@school.edu, Name, email@school.edu, or Name):"}
                        </label>
                        <textarea
                          id="roster-bulk-textarea"
                          rows={4}
                          value={bulkText}
                          onChange={(e) => setBulkText(e.target.value)}
                          placeholder={"ananya@school.edu\nAarav Sharma, aarav@school.edu\nRohan Patel"}
                          className="w-full p-2.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-surface)] text-xs font-mono"
                        />
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setShowBulkAdd(false)}
                            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold"
                          >
                            {isHi ? "रद्द करें" : "Cancel"}
                          </button>
                          <button
                            type="submit"
                            disabled={bulkAdding}
                            className="min-h-9 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold disabled:opacity-60"
                          >
                            {bulkAdding
                              ? isHi
                                ? "जोड़ रहे..."
                                : "Enrolling..."
                              : isHi
                                ? "सभी छात्र जोड़ें"
                                : "Enroll Roster"}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>

                  {/* Enrolled Students Table */}
                  {rosterLoading ? (
                    <p className="text-sm text-[var(--ink-secondary)]">
                      {isHi ? "सूची लोड हो रही है..." : "Loading roster..."}
                    </p>
                  ) : rosterStudents.length === 0 ? (
                    <p className="text-sm text-[var(--ink-secondary)]">
                      {isHi
                        ? "अभी सूची में कोई छात्र नहीं है। ऊपर से छात्र जोड़ें या नीचे दिया गया कोड साझा करें।"
                        : "No students on this roster yet. Add students above or share the self-join code below."}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] text-[var(--ink-secondary)] mono-data">
                            <th className="py-2 pr-3 font-bold">{isHi ? "छात्र का नाम" : "Student Name"}</th>
                            <th className="py-2 pr-3 font-bold">{isHi ? "ईमेल" : "Email"}</th>
                            <th className="py-2 pr-3 font-bold">{isHi ? "स्थिति" : "Status"}</th>
                            <th className="py-2 pr-3 font-bold">{isHi ? "उपस्थिति" : "Attendance"}</th>
                            <th className="py-2 pr-3 font-bold">{isHi ? "जमा कार्य" : "Submissions"}</th>
                            <th className="py-2 text-right font-bold">{isHi ? "कार्रवाई" : "Action"}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rosterStudents.map((stu) => {
                            const isJoined = stu.status === "joined";
                            const isConfirming = confirmRemoveId === stu.student_id;
                            const isRemoving = removingStudentId === stu.student_id;
                            return (
                              <tr
                                key={stu.student_id}
                                className="border-b border-[var(--border-subtle)] last:border-b-0"
                              >
                                <td className="py-2.5 pr-3">
                                  <div className="font-semibold text-[var(--ink-primary)]">
                                    {stu.student_name}
                                  </div>
                                </td>
                                <td className="py-2.5 pr-3">
                                  {stu.email ? (
                                    <span className="font-medium text-[var(--ink-primary)] break-all">
                                      {stu.email}
                                    </span>
                                  ) : (
                                    <span className="text-[var(--ink-secondary)]">—</span>
                                  )}
                                </td>
                                <td className="py-2.5 pr-3">
                                  <span
                                    className={`lms-pill px-2 py-0.5 text-[10px] font-bold mono-data inline-flex items-center gap-1 whitespace-nowrap ${
                                      isJoined
                                        ? "bg-[var(--accent-soft)] border border-[var(--accent)] text-[var(--ink-primary)]"
                                        : "bg-[var(--bg-canvas)] border border-[var(--border-muted)] text-[var(--ink-secondary)]"
                                    }`}
                                  >
                                    {isJoined && <Check className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />}
                                    <span>
                                      {isJoined
                                        ? isHi
                                          ? "जुड़ चुके"
                                          : "Joined"
                                        : isHi
                                          ? "आमंत्रित · छात्र साइन इन की प्रतीक्षा"
                                          : "Invited · waiting for student sign-in"}
                                    </span>
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3 mono-data">{stu.attendance_count}</td>
                                <td className="py-2.5 pr-3 mono-data">{stu.submission_count}</td>
                                <td className="py-2.5 text-right whitespace-nowrap">
                                  {isConfirming ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isRemoving}
                                        onClick={() => void handleRemoveStudent(stu)}
                                        className="min-h-7 px-2 lms-control bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[var(--danger-ink)] text-[11px] font-bold disabled:opacity-60"
                                      >
                                        {isRemoving
                                          ? isHi
                                            ? "हट रहा..."
                                            : "Removing..."
                                          : isHi
                                            ? "पुष्टि करें"
                                            : "Confirm"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRemoving}
                                        onClick={() => setConfirmRemoveId(null)}
                                        className="min-h-7 px-2 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-bold"
                                      >
                                        {isHi ? "नहीं" : "Cancel"}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemoveId(stu.student_id)}
                                      aria-label={
                                        isHi
                                          ? `${stu.student_name} को सूची से हटाएँ`
                                          : `Remove ${stu.student_name} from roster`
                                      }
                                      className="min-h-7 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--danger-ink)] text-[11px] font-bold hover:bg-[var(--danger-bg)]"
                                    >
                                      {isHi ? "हटाएँ" : "Remove"}
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Secondary self-join code option */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
                    <p className="text-xs text-[var(--ink-secondary)]">
                      {isHi ? "या स्वयं जुड़ने के लिए कक्षा कोड साझा करें:" : "Or share class code for self-join:"}{" "}
                      <span className="font-bold mono-data tracking-widest text-[var(--ink-primary)]">
                        {rosterClass.code}
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(rosterClass)}
                      className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold inline-flex items-center gap-1 hover:bg-[var(--accent-soft)]"
                    >
                      {copiedId === rosterClass.id ? (
                        <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {copiedId === rosterClass.id
                          ? isHi
                            ? "कॉपी हुआ"
                            : "Copied"
                          : isHi
                            ? "कोड कॉपी करें"
                            : "Copy Code"}
                      </span>
                    </button>
                  </div>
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
            <TeacherDoubtInbox
              lang={lang}
              classes={classes}
              onCountsChanged={() => void loadClasses()}
            />
          )}
        </main>
      </div>

      <StartClassModal
        open={Boolean(startClassTarget)}
        lang={lang}
        classRecord={startClassTarget}
        launching={Boolean(startClassTarget && launchingId === startClassTarget.id)}
        onClose={() => {
          if (!launchingId) setStartClassTarget(null);
        }}
        onStartClass={handleConfirmStartClass}
      />
    </div>
  );
}
