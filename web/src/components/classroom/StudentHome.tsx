"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  FileText,
  Headphones,
  MessageSquare,
  Server,
  Users,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { AsyncDoubtDialog } from "@/components/classroom/AsyncDoubtDialog";
import { CloudAuthButton } from "@/components/classroom/CloudAuthModal";
import {
  type CloudUserProfile,
  type PendingClassInvite,
  acceptClassInvite,
  declineClassInvite,
  listJoinedCloudClasses,
  listPendingClassInvites,
} from "@/lib/cloudSync";
import { StudentAssignmentsPanel } from "@/components/classroom/StudentAssignmentsPanel";
import { StudentDoubtsPanel } from "@/components/classroom/StudentDoubtsPanel";
import { StudentNotesPanel } from "@/components/classroom/StudentNotesPanel";
import { isValidRoomCode, normalizeServerBaseUrl, sanitizeRoomCode } from "@/lib/classroomSync";
import {
  type ClassRecord,
  LmsApiError,
  fetchProfile,
  getOrCreateClientUuid,
  joinClassByCode,
  sanitizeClassCode,
  updateProfile,
} from "@/lib/lmsClient";
import { type VisionProfileId } from "@/lib/visionProfiles";
import type { LanguageCode } from "@/types/stemsense";

const QUICK_VISION_OPTIONS: Array<{ id: VisionProfileId; labelEn: string; labelHi: string }> = [
  { id: "standard", labelEn: "Standard", labelHi: "मानक" },
  { id: "antiglare", labelEn: "Dark Anti-Glare", labelHi: "डार्क एंटी-ग्लेयर" },
  { id: "dyslexia", labelEn: "Dyslexia & Focus", labelHi: "डिसलेक्सिया व फोकस" },
  { id: "steady", labelEn: "Steady Reader", labelHi: "स्थिर रीडर" },
];

export interface StudentJoinedClassInfo {
  classRecord: ClassRecord;
  activeRoomCode: string | null;
  studentName: string;
  serverBaseUrl: string | null;
}

interface StudentHomeProps {
  lang: LanguageCode;
  activeVisionProfile: VisionProfileId;
  screenReaderMode: boolean;
  savedGuidesCount?: number;
  doubtsCount?: number;
  onChangeLang: (lang: LanguageCode) => void;
  onSelectVisionProfile: (id: VisionProfileId) => void;
  onToggleScreenReaderMode: () => void;
  onJoinLiveRoom: (
    code: string,
    serverBaseUrl?: string | null,
    identity?: { studentId?: string | null; displayName?: string | null }
  ) => Promise<boolean>;
  onJoinedClass: (info: StudentJoinedClassInfo) => void;
  onOpenSelfStudy: () => void;
  onOpenStudyGuides?: () => void;
  onOpenDoubts?: () => void;
  onOpenFullApp?: () => void;
  classEndedNotice?: string | null;
  onDismissClassEndedNotice?: () => void;
}

const ENROLLED_CLASS_STORAGE_KEY = "stemsense.enrolled_class.v1";
const CLASS_ENDED_NOTICE_STORAGE_KEY = "stemsense.class_ended_notice.v1";

interface EnrolledClassSummary {
  id: string;
  name: string;
  code: string;
  subject?: string;
  teacher_name?: string;
}

export function StudentHome({
  lang,
  activeVisionProfile,
  screenReaderMode,
  savedGuidesCount = 0,
  doubtsCount = 0,
  onChangeLang,
  onSelectVisionProfile,
  onToggleScreenReaderMode,
  onJoinLiveRoom,
  onJoinedClass,
  onOpenSelfStudy,
  onOpenStudyGuides,
  onOpenDoubts,
  classEndedNotice = null,
  onDismissClassEndedNotice,
}: StudentHomeProps) {
  const isHi = lang === "hi";
  const [codeInput, setCodeInput] = useState("");
  const [studentName, setStudentName] = useState("");
  const [serverAddress, setServerAddress] = useState("");
  const [showServerOptions, setShowServerOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [activeQuickTab, setActiveQuickTab] = useState<"none" | "guides" | "doubts">("none");
  const [notesCount, setNotesCount] = useState(savedGuidesCount);
  const [studentDoubtsCount, setStudentDoubtsCount] = useState(doubtsCount);
  const [asyncDoubtOpen, setAsyncDoubtOpen] = useState(false);
  const [enrolledClass, setEnrolledClass] = useState<EnrolledClassSummary | null>(null);
  const [joinedClasses, setJoinedClasses] = useState<EnrolledClassSummary[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingClassInvite[]>([]);
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);
  const [checkingInvites, setCheckingInvites] = useState(false);
  const [cloudProfile, setCloudProfile] = useState<CloudUserProfile | null>(null);
  const [copiedAccountEmail, setCopiedAccountEmail] = useState(false);
  const [cloudRefreshTick, setCloudRefreshTick] = useState(0);
  const lastCloudUserRef = useRef<string | null>(null);

  const refreshCloudClassesAndInvites = useCallback(async () => {
    setCheckingInvites(true);
    try {
      const [invites, classes] = await Promise.all([
        listPendingClassInvites(),
        listJoinedCloudClasses(),
      ]);
      setPendingInvites(invites);
      const mapped = classes.map((c) => ({ id: c.id, name: c.name, code: c.code }));
      setJoinedClasses(mapped);
      if (mapped.length > 0) {
        const first = mapped[0];
        setEnrolledClass(first);
        try {
          window.localStorage.setItem(ENROLLED_CLASS_STORAGE_KEY, JSON.stringify(first));
        } catch {
          // ignore storage errors
        }
      }
    } finally {
      setCheckingInvites(false);
    }
  }, []);

  const handleCloudAuthChange = useCallback(
    (profile: CloudUserProfile | null) => {
      setCloudProfile(profile);
      if (profile?.full_name) {
        setStudentName((prev) => (prev.trim() ? prev : profile.full_name));
      }
      const nextId = profile?.id ?? null;
      if (lastCloudUserRef.current === nextId) return;
      lastCloudUserRef.current = nextId;
      setCloudRefreshTick((n) => n + 1);
      if (profile) {
        void refreshCloudClassesAndInvites();
      } else {
        setPendingInvites([]);
        setJoinedClasses([]);
      }
    },
    [refreshCloudClassesAndInvites]
  );

  useEffect(() => {
    if (!cloudProfile) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine) void refreshCloudClassesAndInvites();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [cloudProfile, refreshCloudClassesAndInvites]);

  const handleAcceptInvite = async (invite: PendingClassInvite) => {
    setInviteBusyId(invite.enrollment_id);
    setErrorMsg(null);
    try {
      const ok = await acceptClassInvite(
        invite.enrollment_id,
        studentName.trim() || cloudProfile?.full_name || null
      );
      if (!ok) {
        setErrorMsg(
          isHi
            ? "निमंत्रण स्वीकार नहीं हो सका। कृपया पुनः प्रयास करें।"
            : "Could not accept invite. Please try again."
        );
        return;
      }
      setStatusMsg(
        isHi
          ? `कक्षा "${invite.class_name}" में जुड़ गए!`
          : `Joined "${invite.class_name}"!`
      );
      announceToScreenReader(
        isHi
          ? `कक्षा ${invite.class_name} में जुड़ गए।`
          : `Accepted invite and joined ${invite.class_name}.`,
        "polite"
      );
      setCloudRefreshTick((n) => n + 1);
      await refreshCloudClassesAndInvites();
    } finally {
      setInviteBusyId(null);
    }
  };

  const handleDeclineInvite = async (invite: PendingClassInvite) => {
    setInviteBusyId(invite.enrollment_id);
    setErrorMsg(null);
    try {
      const ok = await declineClassInvite(invite.enrollment_id);
      if (!ok) {
        setErrorMsg(
          isHi
            ? "निमंत्रण अस्वीकार नहीं हो सका।"
            : "Could not decline invite."
        );
        return;
      }
      setPendingInvites((prev) =>
        prev.filter((item) => item.enrollment_id !== invite.enrollment_id)
      );
      setStatusMsg(
        isHi
          ? `"${invite.class_name}" का निमंत्रण अस्वीकार कर दिया।`
          : `Declined invite to "${invite.class_name}".`
      );
    } finally {
      setInviteBusyId(null);
    }
  };

  const handleCopyAccountEmail = async () => {
    if (!cloudProfile?.email) return;
    try {
      await navigator.clipboard.writeText(cloudProfile.email);
      setCopiedAccountEmail(true);
      announceToScreenReader(
        isHi
          ? `ईमेल ${cloudProfile.email} कॉपी हो गया।`
          : `Copied email ${cloudProfile.email}.`,
        "polite"
      );
      window.setTimeout(() => setCopiedAccountEmail(false), 1800);
    } catch {
      setStatusMsg(cloudProfile.email);
    }
  };
  const [storedClassEndedNotice, setStoredClassEndedNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const rawNotice = window.sessionStorage.getItem(CLASS_ENDED_NOTICE_STORAGE_KEY);
      if (rawNotice && rawNotice.trim()) {
        setStoredClassEndedNotice(rawNotice.trim());
      }
    } catch {
      // ignore sessionStorage errors
    }
  }, []);

  const defaultEndedNoticeText = isHi
    ? "कक्षा समाप्त हो गई — आपके नोट्स और रिकॉर्डिंग सहेज लिए गए हैं।"
    : "Class ended — your notes and recording were saved.";
  const rawActiveNotice = classEndedNotice ?? storedClassEndedNotice;
  const resolvedClassEndedNotice = rawActiveNotice
    ? rawActiveNotice === "1" || rawActiveNotice === "true"
      ? defaultEndedNoticeText
      : rawActiveNotice
    : null;

  const dismissClassEndedNotice = () => {
    setStoredClassEndedNotice(null);
    try {
      window.sessionStorage.removeItem(CLASS_ENDED_NOTICE_STORAGE_KEY);
    } catch {
      // ignore sessionStorage errors
    }
    onDismissClassEndedNotice?.();
  };

  useEffect(() => {
    if (!resolvedClassEndedNotice) return;
    announceToScreenReader(resolvedClassEndedNotice, "polite");
  }, [resolvedClassEndedNotice]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(ENROLLED_CLASS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<EnrolledClassSummary>;
        if (parsed && typeof parsed.name === "string" && typeof parsed.code === "string") {
          setEnrolledClass({
            id: typeof parsed.id === "string" ? parsed.id : "",
            name: parsed.name,
            code: parsed.code,
            subject: typeof parsed.subject === "string" ? parsed.subject : undefined,
            teacher_name: typeof parsed.teacher_name === "string" ? parsed.teacher_name : undefined,
          });
        }
      }
    } catch {
      // ignore corrupted localStorage
    }
  }, []);

  useEffect(() => {
    let active = true;
    const defaultTeacherServerUrl =
      typeof window !== "undefined" && window.location.port === "3001"
        ? `${window.location.protocol}//${window.location.hostname}:8000`
        : "";
    void fetchProfile()
      .then((profile) => {
        if (!active) return;
        if (profile.display_name) setStudentName(profile.display_name);
        if (profile.teacher_server_url) {
          setServerAddress(profile.teacher_server_url);
        } else if (defaultTeacherServerUrl) {
          setServerAddress(defaultTeacherServerUrl);
        }
      })
      .catch(() => {
        // Offline / backend not running yet — keep port-3001 teacher default if applicable
        if (active && defaultTeacherServerUrl) {
          setServerAddress((prev) => prev || defaultTeacherServerUrl);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    const trimmedRaw = codeInput.trim();
    const numericOnly = sanitizeRoomCode(trimmedRaw);
    const serverBaseUrl = normalizeServerBaseUrl(serverAddress);

    if (!trimmedRaw) {
      const msg = isHi
        ? "कृपया 6-अक्षर का कक्षा कोड या 4-अंक का लाइव रूम कोड दर्ज करें।"
        : "Please enter a 6-character Class Code or 4-digit Live Room Code.";
      setErrorMsg(msg);
      announceToScreenReader(msg, "assertive");
      return;
    }

    setBusy(true);
    try {
      const cleanName = studentName.trim() || (isHi ? "छात्र" : "Student");
      const clientUuid = getOrCreateClientUuid();

      // Persist name & teacher server address locally/in SQLite (best effort)
      void updateProfile({
        role: "student",
        display_name: cleanName,
        client_uuid: clientUuid,
        teacher_server_url: serverBaseUrl || "",
      }).catch(() => {
        // ignore profile persistence failure when connecting to remote server
      });

      // 4-digit pure numeric input joins a live room directly
      if (/^\d{4}$/.test(trimmedRaw) && isValidRoomCode(numericOnly)) {
        const ok = await onJoinLiveRoom(numericOnly, serverBaseUrl, {
          studentId: clientUuid,
          displayName: cleanName,
        });
        if (!ok) {
          const msg = isHi
            ? `लाइव रूम ${numericOnly} नहीं मिला या समाप्त हो चुका है।`
            : `Live room ${numericOnly} was not found or has ended.`;
          setErrorMsg(msg);
          announceToScreenReader(msg, "assertive");
        }
        return;
      }

      // Otherwise treat as 6-character class code
      const classCode = sanitizeClassCode(trimmedRaw);
      if (classCode.length < 4) {
        const msg = isHi
          ? "कृपया 6-अक्षर का कक्षा कोड या 4-अंक का लाइव रूम कोड दर्ज करें।"
          : "Enter a valid 6-character Class Code or 4-digit Live Room Code.";
        setErrorMsg(msg);
        announceToScreenReader(msg, "assertive");
        return;
      }

      const joined = await joinClassByCode(
        classCode,
        {
          student_id: clientUuid,
          student_name: cleanName,
          email: cloudProfile?.email || undefined,
        },
        serverBaseUrl
      );

      const joinedSummary: EnrolledClassSummary = {
        id: joined.class.id,
        name: joined.class.name,
        code: joined.class.code,
        subject: joined.class.subject,
        teacher_name: joined.class.teacher_name,
      };
      setEnrolledClass(joinedSummary);
      try {
        window.localStorage.setItem(ENROLLED_CLASS_STORAGE_KEY, JSON.stringify(joinedSummary));
      } catch {
        // ignore storage quota errors
      }

      const joinedText = isHi
        ? `${joined.class.name} से सफलतापूर्वक जुड़ गए।`
        : `Joined ${joined.class.name}.`;
      setStatusMsg(joinedText);
      announceToScreenReader(joinedText, "polite");

      if (joined.active_room_code) {
        await onJoinLiveRoom(joined.active_room_code, serverBaseUrl, {
          studentId: clientUuid,
          displayName: cleanName,
        });
      }

      onJoinedClass({
        classRecord: joined.class,
        activeRoomCode: joined.active_room_code,
        studentName: cleanName,
        serverBaseUrl,
      });
    } catch (err) {
      const msg =
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कक्षा से जुड़ नहीं सके। कोड या शिक्षक सर्वर पता जाँचें।"
            : "Could not join class. Check the code or teacher server address.";
      setErrorMsg(msg);
      announceToScreenReader(msg, "assertive");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-x-clip">
      <header
        aria-label={isHi ? "छात्र गृह शीर्ष पट्टी" : "Student Home header"}
        className="border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 sm:px-6 py-3"
      >
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 items-center justify-center lms-control bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
              <BookOpen className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight leading-tight truncate">
                STEMSense
              </h1>
              <p className="text-[11px] font-semibold mono-data text-[var(--ink-secondary)]">
                {isHi ? "छात्र संस्करण" : "Student Home"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CloudAuthButton defaultRole="student" lang={lang} onAuthChange={handleCloudAuthChange} />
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
              <span>
                {isHi
                  ? `स्क्रीन-रीडर: ${screenReaderMode ? "चालू" : "बंद"}`
                  : `SR First: ${screenReaderMode ? "ON" : "OFF"}`}
              </span>
            </button>

            <div className="inline-flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0" aria-hidden="true" />
              <label htmlFor="student-vision-profile" className="sr-only">
                {isHi ? "दृष्टि प्रोफ़ाइल" : "Vision Profile"}
              </label>
              <select
                id="student-vision-profile"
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

      <main
        id="reader-main"
        data-no-focus-frame="true"
        tabIndex={-1}
        className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6"
      >
        {resolvedClassEndedNotice && (
          <output
            aria-live="polite"
            className="w-full p-3.5 sm:p-4 lms-surface border-[1.5px] border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] flex items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2
                className="w-5 h-5 text-[var(--accent)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-sm font-semibold leading-snug break-words">
                {resolvedClassEndedNotice}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissClassEndedNotice}
              aria-label={isHi ? "सूचना बंद करें" : "Dismiss class ended notice"}
              className="min-w-8 min-h-8 w-8 h-8 lms-control border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </output>
        )}

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {isHi ? "आप आज कैसे पढ़ना चाहेंगे?" : "How would you like to study today?"}
            </h2>
            <p className="text-sm sm:text-base text-[var(--ink-secondary)]">
              {isHi
                ? "शिक्षक की कक्षा से जुड़ें या अपनी गति से स्व-अध्ययन पुस्तकालय खोलें।"
                : "Join your teacher's class with a code, or jump straight into Self Study."}
            </p>
          </div>

          {cloudProfile && (
            <div
              aria-label={isHi ? "साइन इन किया गया छात्र खाता" : "Signed-in student account"}
              className="lms-surface border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex items-center gap-3 max-w-full"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-extrabold shrink-0"
              >
                {(cloudProfile.full_name || cloudProfile.email || "S")
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((p) => p.charAt(0).toUpperCase())
                  .join("")}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[var(--ink-primary)] truncate">
                  {cloudProfile.full_name || cloudProfile.email.split("@")[0]}
                </p>
                <p className="text-[11px] text-[var(--ink-secondary)] break-all">
                  {cloudProfile.email}
                </p>
              </div>
              {cloudProfile.email && (
                <button
                  type="button"
                  onClick={() => void handleCopyAccountEmail()}
                  className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] font-bold inline-flex items-center gap-1 hover:border-[var(--accent)] shrink-0 cursor-pointer"
                >
                  {copiedAccountEmail ? (
                    <Check className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>
                    {copiedAccountEmail
                      ? isHi
                        ? "कॉपी हुआ"
                        : "Copied"
                      : isHi
                        ? "ईमेल कॉपी"
                        : "Copy Email"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {cloudProfile && (pendingInvites.length > 0 || joinedClasses.length > 0 || checkingInvites) && (
          <section
            aria-labelledby="student-invites-heading"
            className="lms-card bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3 border-[1.5px] border-[var(--accent)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <h3 id="student-invites-heading" className="text-sm sm:text-base font-bold">
                  {pendingInvites.length > 0
                    ? isHi
                      ? `कक्षा निमंत्रण (${pendingInvites.length})`
                      : `Class Invitations (${pendingInvites.length})`
                    : isHi
                      ? `मेरी कक्षाएँ (${joinedClasses.length})`
                      : `My Classes (${joinedClasses.length})`}
                </h3>
              </div>
              <button
                type="button"
                disabled={checkingInvites}
                onClick={() => void refreshCloudClassesAndInvites()}
                className="min-h-8 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold hover:border-[var(--accent)] disabled:opacity-60 cursor-pointer"
              >
                {checkingInvites
                  ? isHi
                    ? "जाँच रहे हैं..."
                    : "Checking..."
                  : isHi
                    ? "रीफ्रेश"
                    : "Check Invites"}
              </button>
            </div>

            {pendingInvites.length > 0 && (
              <ul className="space-y-2.5">
                {pendingInvites.map((inv) => {
                  const isBusy = inviteBusyId === inv.enrollment_id;
                  return (
                    <li
                      key={inv.enrollment_id}
                      className="p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-bold text-[var(--ink-primary)] break-words">
                          {inv.class_name}
                          {inv.class_code ? (
                            <span className="ml-2 text-[11px] font-bold mono-data px-2 py-0.5 lms-pill border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                              {inv.class_code}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs text-[var(--ink-secondary)]">
                          {[inv.subject, inv.teacher_name].filter(Boolean).join(" · ") ||
                            (isHi ? "शिक्षक ने आपको आमंत्रित किया है" : "Invited by your teacher")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAcceptInvite(inv)}
                          className="min-h-9 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-bold disabled:opacity-60 cursor-pointer"
                        >
                          {isBusy
                            ? isHi
                              ? "प्रक्रिया..."
                              : "Working..."
                            : isHi
                              ? "स्वीकार करें"
                              : "Accept Invite"}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeclineInvite(inv)}
                          className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold hover:border-[var(--danger-border)] disabled:opacity-60 cursor-pointer"
                        >
                          {isHi ? "अस्वीकार" : "Decline"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {joinedClasses.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {joinedClasses.map((cls) => (
                  <span
                    key={cls.id}
                    className="inline-flex items-center gap-1.5 lms-pill px-2.5 py-1 text-xs font-bold bg-[var(--accent-soft)] text-[var(--ink-primary)] border border-[var(--accent)]"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{cls.name}</span>
                    {cls.code ? <span className="mono-data opacity-80">({cls.code})</span> : null}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
          {/* Door 1: Join a Class */}
          <section
            aria-labelledby="student-join-heading"
            className="lms-card bg-[var(--bg-surface)] p-5 sm:p-6 flex flex-col justify-between gap-5"
          >
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center lms-control bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                  <Users className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 id="student-join-heading" className="text-xl font-bold tracking-tight">
                    {isHi ? "कक्षा से जुड़ें" : "Join a Class"}
                  </h3>
                  <p className="text-sm text-[var(--ink-secondary)] mt-0.5">
                    {isHi
                      ? "6-अक्षर का कक्षा कोड या 4-अंक का लाइव रूम कोड दर्ज करें।"
                      : "Enter your 6-character Class Code or 4-digit Live Room Code."}
                  </p>
                  {enrolledClass && (
                    <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 lms-pill px-2.5 py-1 text-[11px] font-bold bg-[var(--accent-soft)] text-[var(--ink-primary)] border border-[var(--accent)]">
                      <span>{isHi ? "जुड़ी कक्षा:" : "Enrolled:"}</span>
                      <span>{enrolledClass.name}</span>
                      <span className="mono-data">({enrolledClass.code})</span>
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-3.5" noValidate>
                <div className="space-y-1">
                  <label htmlFor="student-class-code" className="block text-xs font-bold mono-data text-[var(--ink-primary)]">
                    {isHi ? "कक्षा या रूम कोड" : "Class or Live Room Code"}
                  </label>
                  <input
                    id="student-class-code"
                    type="text"
                    autoComplete="off"
                    value={codeInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase().slice(0, 6);
                      setCodeInput(next);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder={isHi ? "जैसे: PHY12A या 4821" : "e.g. PHY12A or 4821"}
                    className="w-full min-h-11 px-3.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-base font-bold mono-data tracking-wider uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="student-display-name" className="block text-xs font-bold mono-data text-[var(--ink-primary)]">
                    {isHi ? "आपका नाम" : "Your Name"}
                  </label>
                  <input
                    id="student-display-name"
                    type="text"
                    autoComplete="name"
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder={isHi ? "अपना नाम लिखें" : "Enter your name"}
                    className="w-full min-h-10 px-3.5 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-sm"
                  />
                  {cloudProfile?.email && (
                    <p className="text-[11px] text-[var(--ink-secondary)]">
                      {isHi ? "साइन इन:" : "Signed in as"}{" "}
                      <span className="font-semibold text-[var(--ink-primary)] break-all">
                        {cloudProfile.email}
                      </span>
                    </p>
                  )}
                </div>

                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowServerOptions((prev) => !prev)}
                    aria-expanded={showServerOptions}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] py-1"
                  >
                    <Server className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {isHi
                        ? "शिक्षक सर्वर पता (वैकल्पिक, स्कूल वाई-फ़ाई के लिए)"
                        : "Teacher Server Address (optional, for school Wi-Fi)"}
                    </span>
                    {showServerOptions ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {showServerOptions && (
                    <div className="mt-2 space-y-1">
                      <label htmlFor="student-server-url" className="sr-only">
                        {isHi ? "शिक्षक सर्वर पता" : "Teacher Server Address"}
                      </label>
                      <input
                        id="student-server-url"
                        type="url"
                        value={serverAddress}
                        onChange={(e) => setServerAddress(e.target.value)}
                        placeholder="http://192.168.1.42:8000"
                        className="w-full min-h-10 px-3 lms-control border border-[var(--border-muted)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-xs mono-data"
                      />
                      <p className="text-[11px] text-[var(--ink-secondary)]">
                        {(typeof window !== "undefined" && window.location.port === "3001") ||
                        serverAddress.includes(":8000")
                          ? isHi
                            ? "इस कंप्यूटर पर पोर्ट 8000 वाले शिक्षक ऐप का डिफ़ॉल्ट पता है। स्कूल वाई-फ़ाई के लिए शिक्षक का LAN पता दर्ज करें।"
                            : "Defaults to your teacher app on port 8000 on this computer. Enter the teacher's LAN address for school Wi-Fi."
                          : isHi
                            ? "एक ही डिवाइस पर परीक्षण के लिए खाली छोड़ दें।"
                            : "Leave blank when running on the same computer as your teacher."}
                      </p>
                    </div>
                  )}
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

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-11 px-4 lms-control bg-[var(--accent)] text-[var(--accent-ink)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 transition-opacity"
                >
                  <span>
                    {busy
                      ? isHi
                        ? "जुड़ रहे हैं..."
                        : "Joining..."
                      : isHi
                        ? "कक्षा में प्रवेश करें"
                        : "Join Class"}
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
              </form>
            </div>
          </section>

          {/* Door 2: Self Study */}
          <section
            aria-labelledby="student-selfstudy-heading"
            className="lms-card bg-[var(--bg-surface)] p-5 sm:p-6 flex flex-col justify-between gap-5"
          >
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center lms-control bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                  <BookOpen className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 id="student-selfstudy-heading" className="text-xl font-bold tracking-tight">
                    {isHi ? "स्व-अध्ययन" : "Self Study"}
                  </h3>
                  <p className="text-sm text-[var(--ink-secondary)] mt-0.5">
                    {isHi
                      ? "एनसीईआरटी व ओपनस्टैक्स अध्याय पढ़ें, ऑडियो गाइड सुनें और आरेख समझें।"
                      : "Read NCERT & OpenStax chapters, explore diagrams, and listen with full keyboard control."}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenStudyGuides) {
                      onOpenStudyGuides();
                    } else {
                      setActiveQuickTab((prev) => (prev === "guides" ? "none" : "guides"));
                    }
                  }}
                  aria-pressed={activeQuickTab === "guides"}
                  className="text-left p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <FileText className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                    <span className="lms-pill px-2 py-0.5 text-[11px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      {notesCount}
                    </span>
                  </div>
                  <div className="text-sm font-bold">
                    {isHi ? "मेरे सहेजे गए अध्ययन गाइड" : "My Saved Study Guides"}
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {isHi ? "ऑफ़लाइन रिवीज़न पैक और सारांश" : "Offline revision packs & notes"}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (onOpenDoubts) {
                      onOpenDoubts();
                    } else {
                      setActiveQuickTab((prev) => (prev === "doubts" ? "none" : "doubts"));
                    }
                  }}
                  aria-pressed={activeQuickTab === "doubts"}
                  className="text-left p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <MessageSquare className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                    <span className="lms-pill px-2 py-0.5 text-[11px] font-bold mono-data bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      {studentDoubtsCount}
                    </span>
                  </div>
                  <div className="text-sm font-bold">
                    {isHi ? "मेरे प्रश्न (Doubts)" : "My Doubts"}
                  </div>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    {isHi ? "शिक्षक के उत्तर और चर्चाएँ" : "Questions sent to your teacher"}
                  </p>
                </button>
              </div>

              {activeQuickTab === "guides" && (
                <StudentNotesPanel
                  lang={lang}
                  serverBaseUrl={
                    typeof window !== "undefined" && window.location.port === "3001"
                      ? null
                      : normalizeServerBaseUrl(serverAddress)
                  }
                  onCountChange={setNotesCount}
                />
              )}

              {activeQuickTab === "doubts" && (
                <StudentDoubtsPanel
                  lang={lang}
                  serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
                  onOpenAskDoubt={() => setAsyncDoubtOpen(true)}
                  onCountChange={setStudentDoubtsCount}
                />
              )}
            </div>

            <button
              type="button"
              onClick={onOpenSelfStudy}
              className="w-full min-h-11 px-4 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-[var(--accent-soft)] transition-colors"
            >
              <span>{isHi ? "पुस्तकालय खोलें" : "Open Self Study Library"}</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </section>
        </div>

        <StudentAssignmentsPanel
          key={`work-${cloudRefreshTick}`}
          lang={lang}
          studentName={studentName || cloudProfile?.full_name || "Student"}
          serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
          isEnrolled={Boolean(enrolledClass)}
        />
      </main>

      <AsyncDoubtDialog
        open={asyncDoubtOpen}
        lang={lang}
        studentName={studentName || cloudProfile?.full_name || "Student"}
        serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
        onClose={() => setAsyncDoubtOpen(false)}
        onSubmitted={() => {
          setActiveQuickTab("doubts");
        }}
      />
    </div>
  );
}
