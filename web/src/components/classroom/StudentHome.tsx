"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Command,
  Copy,
  Eye,
  Headphones,
  HelpCircle,
  MessageSquare,
  Mic,
  MicOff,
  Server,
  Users,
} from "lucide-react";
import { type FormEvent, forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import { AsyncDoubtDialog } from "@/components/classroom/AsyncDoubtDialog";
import { CloudAuthButton } from "@/components/classroom/CloudAuthModal";
import {
  type CloudUserProfile,
  type JoinedCloudClass,
  autoJoinPendingClassInvites,
  joinCloudClassByCode,
  listJoinedCloudClasses,
} from "@/lib/cloudSync";
import { getSupabaseClient } from "@/lib/supabaseClient";
import {
  StudentAssignmentsPanel,
  type StudentAssignmentsPanelHandle,
} from "@/components/classroom/StudentAssignmentsPanel";
import {
  StudentDoubtsPanel,
  type StudentDoubtsPanelHandle,
} from "@/components/classroom/StudentDoubtsPanel";
import { isAlertAudioPlaying, playAlertClip } from "@/lib/alertAudio";
import { playEarcon } from "@/lib/audioCues";
import {
  type ClassRecord,
  LmsApiError,
  fetchProfile,
  getOrCreateClientUuid,
  joinClassByCode,
  normalizeServerBaseUrl,
  sanitizeClassCode,
  updateProfile,
} from "@/lib/lmsClient";
import { type VisionProfileId } from "@/lib/visionProfiles";
import { UnifiedSpeechController, getDefaultVoice, isAnySpeechControllerActive } from "@/lib/ttsClient";
import type { LanguageCode } from "@/types/stemsense";

const QUICK_VISION_OPTIONS: Array<{ id: VisionProfileId; labelEn: string; labelHi: string }> = [
  { id: "standard", labelEn: "Standard", labelHi: "मानक" },
  { id: "antiglare", labelEn: "Dark Anti-Glare", labelHi: "डार्क एंटी-ग्लेयर" },
  { id: "dyslexia", labelEn: "Dyslexia & Focus", labelHi: "डिसलेक्सिया व फोकस" },
  { id: "steady", labelEn: "Steady Reader", labelHi: "स्थिर रीडर" },
];

export interface StudentJoinedClassInfo {
  classRecord: ClassRecord;
  studentName: string;
  serverBaseUrl: string | null;
}

export interface StudentHomeHandle {
  focusJoinCode: () => void;
  toggleDoubts: () => void;
  openAskTeacher: () => void;
  focusAssignments: () => void;
  openFirstPendingQuiz: () => boolean;
  refreshClasses: () => void;
  announceHomeStatus: () => void;
}

interface StudentHomeProps {
  lang: LanguageCode;
  activeVisionProfile: VisionProfileId;
  screenReaderMode: boolean;
  doubtsCount?: number;
  voiceCmdsOn?: boolean;
  onToggleVoiceCmds?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenHelpMenu?: () => void;
  shortcutsDisabled?: boolean;
  onChangeLang: (lang: LanguageCode) => void;
  onSelectVisionProfile: (id: VisionProfileId) => void;
  onToggleScreenReaderMode: () => void;
  onJoinedClass: (info: StudentJoinedClassInfo) => void;
  onOpenSelfStudy: () => void;
  onOpenDoubts?: () => void;
  onOpenFullApp?: () => void;
  onTeacherServerUrlChange?: (url: string | null) => void;
}

const ENROLLED_CLASS_STORAGE_KEY = "stemsense.enrolled_class.v1";
const STUDENT_HOME_GREETED_KEY = "stemsense.student_home_greeted.v1";

interface EnrolledClassSummary {
  id: string;
  name: string;
  code: string;
  subject?: string;
  teacher_name?: string;
}

export const StudentHome = forwardRef<StudentHomeHandle, StudentHomeProps>(function StudentHome(
  {
    lang,
    activeVisionProfile,
    screenReaderMode,
    doubtsCount = 0,
    voiceCmdsOn = false,
    onToggleVoiceCmds,
    onOpenCommandPalette,
    onOpenHelpMenu,
    shortcutsDisabled: _shortcutsDisabled = false,
    onChangeLang,
    onSelectVisionProfile,
    onToggleScreenReaderMode,
    onJoinedClass,
    onOpenSelfStudy,
    onOpenDoubts,
    onTeacherServerUrlChange,
  },
  ref
) {
  const isHi = lang === "hi";
  const [codeInput, setCodeInput] = useState("");
  const [studentName, setStudentName] = useState("");
  const [serverAddress, setServerAddress] = useState("");
  const [showServerOptions, setShowServerOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [doubtsOpen, setDoubtsOpen] = useState(false);
  const [studentDoubtsCount, setStudentDoubtsCount] = useState(doubtsCount);
  const [asyncDoubtOpen, setAsyncDoubtOpen] = useState(false);
  const [enrolledClass, setEnrolledClass] = useState<EnrolledClassSummary | null>(null);
  const [joinedClasses, setJoinedClasses] = useState<JoinedCloudClass[]>([]);
  const [checkingClasses, setCheckingClasses] = useState(false);
  const [cloudProfile, setCloudProfile] = useState<CloudUserProfile | null>(null);
  const [copiedAccountEmail, setCopiedAccountEmail] = useState(false);
  const [cloudRefreshTick, setCloudRefreshTick] = useState(0);
  const lastCloudUserRef = useRef<string | null>(null);
  const enrolledClassRef = useRef<EnrolledClassSummary | null>(null);
  const joinedClassesRef = useRef<JoinedCloudClass[]>([]);
  const lastClassIdsSigRef = useRef<string>("");
  const lastFocusBeforeDoubtRef = useRef<HTMLElement | null>(null);
  const doubtRestoreTimerRef = useRef<number | null>(null);
  const speechCtrlRef = useRef<UnifiedSpeechController | null>(null);
  const assignmentsPanelRef = useRef<StudentAssignmentsPanelHandle | null>(null);
  const doubtsPanelRef = useRef<StudentDoubtsPanelHandle | null>(null);
  const doubtsTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const onTeacherServerUrlChangeRef = useRef(onTeacherServerUrlChange);
  const screenReaderModeRef = useRef(screenReaderMode);
  const langRef = useRef(lang);

  useEffect(() => {
    onTeacherServerUrlChangeRef.current = onTeacherServerUrlChange;
  }, [onTeacherServerUrlChange]);

  useEffect(() => {
    screenReaderModeRef.current = screenReaderMode;
    langRef.current = lang;
    if (screenReaderMode) {
      speechCtrlRef.current?.stop();
    }
  }, [screenReaderMode, lang]);

  useEffect(() => {
    return () => {
      if (doubtRestoreTimerRef.current !== null) {
        window.clearTimeout(doubtRestoreTimerRef.current);
        doubtRestoreTimerRef.current = null;
      }
    };
  }, []);

  const openAskDoubtWithFocusCapture = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      lastFocusBeforeDoubtRef.current = active;
    } else {
      lastFocusBeforeDoubtRef.current = null;
    }
    setAsyncDoubtOpen(true);
  }, []);

  const closeAskDoubtAndRestoreFocus = useCallback(() => {
    const target = lastFocusBeforeDoubtRef.current;
    lastFocusBeforeDoubtRef.current = null;
    setAsyncDoubtOpen(false);
    const applyFocus = (attempt: number) => {
      const candidate =
        target && document.body.contains(target)
          ? target
          : (document.getElementById("reader-main") as HTMLElement | null);
      if (!candidate) return;
      if (candidate.closest("[inert]") && attempt < 4) {
        doubtRestoreTimerRef.current = window.setTimeout(() => applyFocus(attempt + 1), 16);
        return;
      }
      doubtRestoreTimerRef.current = null;
      candidate.focus({ preventScroll: true });
    };
    if (doubtRestoreTimerRef.current !== null) {
      window.clearTimeout(doubtRestoreTimerRef.current);
    }
    doubtRestoreTimerRef.current = window.setTimeout(() => applyFocus(0), 0);
  }, []);

  const stopStudentHomeTts = useCallback(() => {
    speechCtrlRef.current?.stop();
  }, []);

  useEffect(() => {
    return () => {
      speechCtrlRef.current?.stop();
      speechCtrlRef.current = null;
    };
  }, []);

  const handleSpeakText = useCallback(
    (text: string) => {
      const clean = (text || "").trim();
      if (!clean || screenReaderModeRef.current) return;
      if (!speechCtrlRef.current) {
        speechCtrlRef.current = new UnifiedSpeechController();
      }
      const targetLang = langRef.current === "hi" ? "hi" : "en";
      void speechCtrlRef.current.play(
        {
          text: clean,
          lang: targetLang,
          voice: getDefaultVoice(targetLang),
          rate: 1.0,
          skipTimestamps: true,
        },
        {
          onError: (errMsg, code) => {
            if (code === "cancelled") return;
            const visibleMsg =
              code === "autoplay_blocked"
                ? targetLang === "hi"
                  ? "ऑडियो स्वतः चलना रुका है — सुनने के लिए कोई कुंजी दबाएँ।"
                  : "Audio autoplay was blocked — press a key or click again to hear speech."
                : errMsg ||
                  (targetLang === "hi"
                    ? "आवाज़ इंजन उपलब्ध नहीं है।"
                    : "Speech engine is unavailable right now.");
            setStatusMsg(visibleMsg);
            playAlertClip(
              code === "autoplay_blocked" ? "tts_autoplay_blocked" : "tts_unavailable",
              targetLang,
              {
                earcon: "error",
                srText: visibleMsg,
                screenReaderMode: screenReaderModeRef.current,
              }
            );
          },
        }
      );
    },
    []
  );

  const speakOrAnnounce = useCallback(
    (text: string, priority: "polite" | "assertive" = "polite") => {
      const clean = (text || "").trim();
      if (!clean) return;
      if (screenReaderModeRef.current) {
        announceToScreenReader(clean, priority);
      } else {
        handleSpeakText(clean);
      }
    },
    [handleSpeakText]
  );

  useEffect(() => {
    enrolledClassRef.current = enrolledClass;
  }, [enrolledClass]);

  useEffect(() => {
    joinedClassesRef.current = joinedClasses;
  }, [joinedClasses]);

  const syncStudentClasses = useCallback(
    async (profileName?: string | null, announceResult = false) => {
      setCheckingClasses(true);
      try {
        // Automatically accept & claim every class added for this student's email
        // (zero manual Accept click needed for blind/low-vision students).
        const newlyJoined = await autoJoinPendingClassInvites(profileName);
        const classes = await listJoinedCloudClasses();
        setJoinedClasses(classes);
        joinedClassesRef.current = classes;
        const nextIdsSig = classes.map((c) => c.id).sort().join(",");
        const classSetChanged = nextIdsSig !== lastClassIdsSigRef.current;
        lastClassIdsSigRef.current = nextIdsSig;

        if (classes.length > 0) {
          const cur = enrolledClassRef.current;
          const kept = cur
            ? classes.find((c) => c.id === cur.id || (cur.code && c.code === cur.code))
            : undefined;
          const target = kept ?? classes[0];
          const nextSummary: EnrolledClassSummary = {
            id: target.id,
            name: target.name,
            code: target.code,
            subject: target.subject ?? undefined,
            teacher_name: target.teacher_name ?? undefined,
          };
          setEnrolledClass(nextSummary);
          try {
            window.localStorage.setItem(ENROLLED_CLASS_STORAGE_KEY, JSON.stringify(nextSummary));
          } catch {
            // ignore storage errors
          }
        } else {
          setEnrolledClass(null);
          try {
            window.localStorage.removeItem(ENROLLED_CLASS_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        }

        if (classSetChanged) {
          setCloudRefreshTick((n) => n + 1);
        }
        if (newlyJoined.length > 0) {
          const msg = isHi
            ? `आपको कक्षा में जोड़ा गया: ${newlyJoined.join(", ")}`
            : `Added to class automatically: ${newlyJoined.join(", ")}`;
          setStatusMsg(msg);
          playAlertClip("class_enrolled", lang, {
            earcon: "success",
            srText: msg,
            screenReaderMode,
            politeness: "polite",
          });
          if (!classSetChanged) {
            setCloudRefreshTick((n) => n + 1);
          }
        } else if (announceResult) {
          const summaryMsg = isHi
            ? `अपडेट पूर्ण: ${classes.length} कक्षाएँ।`
            : `Updated: ${classes.length} ${classes.length === 1 ? "class" : "classes"}.`;
          setStatusMsg(summaryMsg);
          playEarcon("success");
          speakOrAnnounce(summaryMsg, "polite");
        }
      } catch {
        if (announceResult) {
          const errText = isHi
            ? "कक्षाएँ अपडेट नहीं हो सकीं।"
            : "Could not refresh classes. Check your connection.";
          setErrorMsg(errText);
          playEarcon("error");
          speakOrAnnounce(errText, "assertive");
        }
      } finally {
        setCheckingClasses(false);
      }
    },
    [isHi, lang, screenReaderMode, speakOrAnnounce]
  );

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
        void syncStudentClasses(profile.full_name);
      } else {
        setJoinedClasses([]);
        joinedClassesRef.current = [];
        lastClassIdsSigRef.current = "";
      }
    },
    [syncStudentClasses]
  );

  useEffect(() => {
    if (!cloudProfile) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine) void syncStudentClasses(cloudProfile.full_name);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [cloudProfile, syncStudentClasses]);

  // Supabase Realtime listener for class updates, enrollments,
  // new quizzes/assignments, and doubt replies.
  useEffect(() => {
    if (!cloudProfile) return;
    const client = getSupabaseClient();
    if (!client) return;

    const channel = client
      .channel(`student-home-rt-${cloudProfile.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "classes" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const oldRow = payload.old as { id?: string; code?: string } | null;
            const deletedId = oldRow?.id;
            const deletedCode = oldRow?.code;
            if (deletedId || deletedCode) {
              const wasJoined = joinedClassesRef.current.some(
                (cls) =>
                  (deletedId && cls.id === deletedId) ||
                  (deletedCode && cls.code === deletedCode)
              );
              const curEnrolledMatch =
                enrolledClassRef.current &&
                ((deletedId && enrolledClassRef.current.id === deletedId) ||
                  (deletedCode && enrolledClassRef.current.code === deletedCode));
              if (wasJoined || curEnrolledMatch) {
                playAlertClip("class_deleted", lang, {
                  earcon: "error",
                  screenReaderMode,
                });
              }
              setJoinedClasses((prev) => {
                const next = prev.filter(
                  (cls) =>
                    !(
                      (deletedId && cls.id === deletedId) ||
                      (deletedCode && cls.code === deletedCode)
                    )
                );
                joinedClassesRef.current = next;
                return next;
              });
              const curEnrolled = enrolledClassRef.current;
              if (
                curEnrolled &&
                ((deletedId && curEnrolled.id === deletedId) ||
                  (deletedCode && curEnrolled.code === deletedCode))
              ) {
                setEnrolledClass(null);
                try {
                  window.localStorage.removeItem(ENROLLED_CLASS_STORAGE_KEY);
                } catch {
                  // ignore storage errors
                }
              }
              setCloudRefreshTick((n) => n + 1);
            }
            void syncStudentClasses(cloudProfile.full_name);
            return;
          }
          if (payload.eventType === "INSERT") {
            void syncStudentClasses(cloudProfile.full_name);
            return;
          }
          const row = payload.new as {
            id?: string;
            code?: string;
            name?: string;
          } | null;
          if (!row?.id && !row?.code) return;

          setJoinedClasses((prev) => {
            let matched = false;
            const updated = prev.map((cls) => {
              const isMatch =
                (row.id && cls.id === row.id) || (row.code && cls.code === row.code);
              if (!isMatch) return cls;
              matched = true;
              return {
                ...cls,
                name: row.name || cls.name,
              };
            });
            return matched ? updated : prev;
          });
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "enrollments" },
        () => {
          void syncStudentClasses(cloudProfile.full_name);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "custom_quizzes" },
        (payload) => {
          const newRow = payload.new as { is_published?: boolean; class_id?: string } | null;
          const oldRow = payload.old as { is_published?: boolean; class_id?: string } | null;
          const rowClassId = newRow?.class_id || oldRow?.class_id;
          const isEnrolledClass =
            Boolean(rowClassId) &&
            (joinedClassesRef.current.some((cls) => cls.id === rowClassId) ||
              enrolledClassRef.current?.id === rowClassId);
          if (!isEnrolledClass) return;
          if (
            (payload.eventType === "INSERT" && newRow?.is_published !== false) ||
            (payload.eventType === "UPDATE" && newRow?.is_published === true && oldRow?.is_published !== true)
          ) {
            playAlertClip("new_quiz", lang, {
              earcon: "tick",
              srText: isHi ? "नई प्रश्नोत्तरी मिली। Q दबाएँ।" : "New quiz posted. Press Q.",
              screenReaderMode,
              politeness: "polite",
            });
          }
          setCloudRefreshTick((n) => n + 1);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "assignments" },
        (payload) => {
          const newRow = payload.new as { class_id?: string } | null;
          const oldRow = payload.old as { class_id?: string } | null;
          const rowClassId = newRow?.class_id || oldRow?.class_id;
          const isEnrolledClass =
            Boolean(rowClassId) &&
            (joinedClassesRef.current.some((cls) => cls.id === rowClassId) ||
              enrolledClassRef.current?.id === rowClassId);
          if (!isEnrolledClass) return;
          if (payload.eventType === "INSERT") {
            playAlertClip("new_assignment", lang, {
              earcon: "tick",
              srText: isHi ? "नया असाइनमेंट मिला। Q दबाएँ।" : "New assignment posted. Press Q.",
              screenReaderMode,
              politeness: "polite",
            });
          }
          setCloudRefreshTick((n) => n + 1);
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "doubts" },
        (payload) => {
          const newRow = payload.new as { status?: string; student_id?: string } | null;
          const oldRow = payload.old as { status?: string } | null;
          if (
            newRow?.status === "answered" &&
            oldRow?.status !== "answered" &&
            (!newRow.student_id || newRow.student_id === cloudProfile.id)
          ) {
            playAlertClip("doubt_reply_home", lang, {
              earcon: "teacherReply",
              screenReaderMode,
            });
          }
          setCloudRefreshTick((n) => n + 1);
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [cloudProfile, isHi, lang, screenReaderMode, syncStudentClasses]);

  const handleCopyAccountEmail = async () => {
    if (!cloudProfile?.email) return;
    try {
      await navigator.clipboard.writeText(cloudProfile.email);
      setCopiedAccountEmail(true);
      playEarcon("success");
      speakOrAnnounce(
        isHi
          ? `ईमेल ${cloudProfile.email} कॉपी हो गया।`
          : `Copied email ${cloudProfile.email}.`,
        "polite"
      );
      window.setTimeout(() => setCopiedAccountEmail(false), 1800);
    } catch {
      playEarcon("error");
      const msg = isHi
        ? `क्लिपबोर्ड कॉपी विफल। ईमेल: ${cloudProfile.email}`
        : `Could not copy email. Email is ${cloudProfile.email}.`;
      setStatusMsg(cloudProfile.email);
      speakOrAnnounce(msg, "assertive");
    }
  };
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
          onTeacherServerUrlChangeRef.current?.(normalizeServerBaseUrl(profile.teacher_server_url));
        } else if (defaultTeacherServerUrl) {
          setServerAddress(defaultTeacherServerUrl);
          onTeacherServerUrlChangeRef.current?.(normalizeServerBaseUrl(defaultTeacherServerUrl));
        }
      })
      .catch(() => {
        // Offline / backend not running yet — keep port-3001 teacher default if applicable
        if (active && defaultTeacherServerUrl) {
          setServerAddress((prev) => prev || defaultTeacherServerUrl);
          onTeacherServerUrlChangeRef.current?.(normalizeServerBaseUrl(defaultTeacherServerUrl));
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
    const defaultTeacherServerUrl =
      typeof window !== "undefined" && window.location.port === "3001"
        ? `${window.location.protocol}//${window.location.hostname}:8000`
        : "";
    const rawServerInput = serverAddress.trim();
    if (rawServerInput && !normalizeServerBaseUrl(rawServerInput)) {
      const msg = isHi
        ? "अमान्य शिक्षक सर्वर पता। उदाहरण: http://192.168.1.42:8000"
        : "Invalid teacher server address. Use format http://192.168.1.42:8000.";
      setShowServerOptions(true);
      setErrorMsg(msg);
      playEarcon("error");
      speakOrAnnounce(msg, "assertive");
      return;
    }
    const serverBaseUrl = normalizeServerBaseUrl(rawServerInput || defaultTeacherServerUrl);
    if (serverBaseUrl) {
      onTeacherServerUrlChangeRef.current?.(serverBaseUrl);
    }

    if (!trimmedRaw) {
      const msg = isHi
        ? "कृपया 6-अक्षर का कक्षा कोड दर्ज करें।"
        : "Please enter a 6-character Class Code.";
      setErrorMsg(msg);
      playAlertClip("join_failed", lang, {
        earcon: "error",
        srText: msg,
        screenReaderMode,
      });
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

      const classCode = sanitizeClassCode(trimmedRaw);
      if (classCode.length < 4) {
        const msg = isHi
          ? "कृपया 6-अक्षर का कक्षा कोड दर्ज करें।"
          : "Enter a valid 6-character Class Code.";
        setErrorMsg(msg);
        playAlertClip("join_failed", lang, {
          earcon: "error",
          srText: msg,
          screenReaderMode,
        });
        return;
      }

      let joined: Awaited<ReturnType<typeof joinClassByCode>> | null = null;
      let localErr: unknown = null;
      try {
        joined = await joinClassByCode(
          classCode,
          {
            student_id: clientUuid,
            student_name: cleanName,
            email: cloudProfile?.email || undefined,
          },
          serverBaseUrl
        );
      } catch (err) {
        localErr = err;
      }

      if (joined) {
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

        onJoinedClass({
          classRecord: joined.class,
          studentName: cleanName,
          serverBaseUrl,
        });
        return;
      }

      // Cross-system fallback: if direct server join fails and student is signed into Supabase,
      // join through cloud RPC so students on another network can enter immediately.
      if (cloudProfile) {
        const cloudJoined = await joinCloudClassByCode(classCode, cleanName);
        if (cloudJoined) {
          const joinedSummary: EnrolledClassSummary = {
            id: cloudJoined.id,
            name: cloudJoined.name,
            code: cloudJoined.code,
            subject: cloudJoined.subject ?? undefined,
            teacher_name: cloudJoined.teacher_name ?? undefined,
          };
          setEnrolledClass(joinedSummary);
          try {
            window.localStorage.setItem(ENROLLED_CLASS_STORAGE_KEY, JSON.stringify(joinedSummary));
          } catch {
            // ignore storage quota errors
          }

          setJoinedClasses((prev) => {
            const exists = prev.some((c) => c.id === cloudJoined.id);
            const nextItem: JoinedCloudClass = {
              id: cloudJoined.id,
              name: cloudJoined.name,
              code: cloudJoined.code,
              subject: cloudJoined.subject,
              teacher_name: cloudJoined.teacher_name,
            };
            return exists
              ? prev.map((c) => (c.id === cloudJoined.id ? nextItem : c))
              : [nextItem, ...prev];
          });

          const joinedText = isHi
            ? `${cloudJoined.name} से सफलतापूर्वक जुड़ गए।`
            : `Joined ${cloudJoined.name}.`;
          setStatusMsg(joinedText);
          announceToScreenReader(joinedText, "polite");
          setCloudRefreshTick((n) => n + 1);

          const nowIso = new Date().toISOString();
          onJoinedClass({
            classRecord: {
              id: cloudJoined.id,
              code: cloudJoined.code,
              name: cloudJoined.name,
              subject: cloudJoined.subject || "STEM",
              teacher_name: cloudJoined.teacher_name || "Teacher",
              created_at: nowIso,
              updated_at: nowIso,
              enrolled_count: 1,
              assignments_count: 0,
              quizzes_count: 0,
              open_doubts_count: 0,
            },
            studentName: cleanName,
            serverBaseUrl,
          });
          return;
        }
      }

      throw localErr;
    } catch (err) {
      const msg =
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "कक्षा से जुड़ नहीं सके। कोड या शिक्षक सर्वर पता जाँचें।"
            : "Could not join class. Check the code or teacher server address.";
      setErrorMsg(msg);
      playAlertClip("join_failed", lang, {
        earcon: "error",
        srText: msg,
        screenReaderMode,
      });
      window.setTimeout(() => {
        const inputEl = document.getElementById("student-class-code") as HTMLInputElement | null;
        if (inputEl && document.body.contains(inputEl)) {
          inputEl.focus();
        }
      }, 0);
    } finally {
      setBusy(false);
    }
  };

  const focusHeadingById = useCallback((id: string) => {
    window.setTimeout(() => {
      const el = document.getElementById(id) as HTMLElement | null;
      if (!el) return;
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      el.focus();
      try {
        el.scrollIntoView({ behavior: "auto", block: "center" });
      } catch {
        // ignore scroll errors
      }
    }, 60);
  }, []);

  // Once-per-app-launch cold-start cue when SR First is OFF
  useEffect(() => {
    if (screenReaderModeRef.current || typeof window === "undefined") return;
    try {
      if (window.sessionStorage.getItem(STUDENT_HOME_GREETED_KEY) === "1") return;
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      if (screenReaderModeRef.current) return;
      if (isAlertAudioPlaying() || isAnySpeechControllerActive()) return;
      try {
        if (window.sessionStorage.getItem(STUDENT_HOME_GREETED_KEY) === "1") return;
        window.sessionStorage.setItem(STUDENT_HOME_GREETED_KEY, "1");
      } catch {
        return;
      }
      const base =
        langRef.current === "hi"
          ? "छात्र गृह। स्थिति के लिए I या सहायता के लिए 0 दबाएँ।"
          : "Student Home. Press I for status, or 0 for help.";
      playEarcon("start");
      handleSpeakText(base);
    }, 650);
    return () => window.clearTimeout(timer);
    // Intentionally fire only once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape closes inline My Doubts panel and restores focus to trigger
  useEffect(() => {
    if (!doubtsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "Escape" || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      setDoubtsOpen(false);
      speakOrAnnounce(
        isHi ? "मेरे प्रश्न पैनल बंद किया गया।" : "My Doubts panel closed.",
        "polite"
      );
      window.setTimeout(() => {
        doubtsTriggerBtnRef.current?.focus();
      }, 0);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [doubtsOpen, isHi, speakOrAnnounce]);

  useImperativeHandle(
    ref,
    () => ({
      focusJoinCode: () => {
        const el = document.getElementById("student-class-code") as HTMLInputElement | null;
        if (el) {
          el.focus();
          try {
            el.scrollIntoView({ behavior: "auto", block: "center" });
          } catch {
            // ignore
          }
        }
        speakOrAnnounce(
          isHi
            ? "कक्षा कोड बॉक्स पर फ़ोकस किया गया।"
            : "Focused on Class Code input.",
          "polite"
        );
      },
      toggleDoubts: () => {
        if (onOpenDoubts) {
          onOpenDoubts();
          return;
        }
        setDoubtsOpen((prev) => {
          const next = !prev;
          if (next) {
            speakOrAnnounce(
              isHi ? "मेरे प्रश्न पैनल खोला गया।" : "My Doubts panel opened.",
              "polite"
            );
            window.setTimeout(() => {
              const jumped = doubtsPanelRef.current?.focusNewestAnswered();
              if (!jumped) focusHeadingById("student-doubts-heading");
            }, 120);
          } else {
            speakOrAnnounce(
              isHi ? "मेरे प्रश्न पैनल बंद किया गया।" : "My Doubts panel closed.",
              "polite"
            );
            window.setTimeout(() => doubtsTriggerBtnRef.current?.focus(), 0);
          }
          return next;
        });
      },
      openAskTeacher: () => {
        openAskDoubtWithFocusCapture();
        if (screenReaderModeRef.current) {
          announceToScreenReader(
            isHi ? "शिक्षक से पूछें संवाद खोला गया।" : "Ask Teacher dialog opened.",
            "polite"
          );
        }
      },
      focusAssignments: () => {
        const focusedQuiz = assignmentsPanelRef.current?.focusNewestQuiz() ?? false;
        if (focusedQuiz) return;
        const focusedTask = assignmentsPanelRef.current?.focusNewestAssignment() ?? false;
        if (focusedTask) return;
        focusHeadingById("student-work-heading");
        speakOrAnnounce(
          isHi
            ? "असाइनमेंट और क्विज़ अनुभाग पर फ़ोकस किया गया।"
            : "Focused on Assignments and Quizzes section.",
          "polite"
        );
      },
      openFirstPendingQuiz: () => {
        const opened = assignmentsPanelRef.current?.openFirstPendingQuiz() ?? false;
        if (!opened) {
          const msg = isHi
            ? "अभी कोई लंबित प्रश्नोत्तरी नहीं है।"
            : "No pending quizzes right now.";
          speakOrAnnounce(msg, "polite");
        }
        return opened;
      },
      refreshClasses: () => {
        setCloudRefreshTick((n) => n + 1);
        playEarcon("tick");
        if (cloudProfile) {
          const startMsg = isHi
            ? "कक्षाएँ और कार्य रीफ्रेश हो रहे हैं।"
            : "Refreshing classes and assignments.";
          setStatusMsg(startMsg);
          void syncStudentClasses(cloudProfile.full_name, true);
        } else {
          const msg = isHi
            ? "असाइनमेंट और प्रश्न रीफ्रेश किए जा रहे हैं।"
            : "Refreshed assignments and doubts.";
          setStatusMsg(msg);
          speakOrAnnounce(msg, "polite");
        }
      },
      announceHomeStatus: () => {
        const mod = screenReaderMode ? "Alt+Shift+" : "";
        const classSummary =
          joinedClassesRef.current.length > 0
            ? isHi
              ? `${joinedClassesRef.current.length} जुड़ी हुई कक्षाएँ`
              : `${joinedClassesRef.current.length} joined ${joinedClassesRef.current.length === 1 ? "class" : "classes"}`
            : enrolledClass
              ? isHi
                ? `जुड़ी कक्षा ${enrolledClass.name}`
                : `enrolled in ${enrolledClass.name}`
              : isHi
                ? "अभी कोई जुड़ी कक्षा नहीं"
                : "no joined classes yet";
        const msg = isHi
          ? `छात्र गृह। ${classSummary}। ${studentDoubtsCount} प्रश्न। शॉर्टकट: ${mod}J कक्षा कोड, ${mod}L पुस्तकालय, ${mod}D प्रश्न, ${mod}A शिक्षक से पूछें, ${mod}Q असाइनमेंट, ${mod}R रीफ्रेश, ${mod}P दृष्टि प्रोफ़ाइल, ${mod}V वॉइस कमांड, ${mod}0 सहायता।`
          : `Student Home. ${classSummary}. ${studentDoubtsCount} doubts. Shortcuts: ${mod}J class code box, ${mod}L library, ${mod}D doubts, ${mod}A ask teacher, ${mod}Q assignments, ${mod}R refresh, ${mod}P vision profile, ${mod}V voice commands, ${mod}0 help.`;
        setStatusMsg(msg);
        speakOrAnnounce(msg, "polite");
      },
    }),
    [
      cloudProfile,
      enrolledClass,
      focusHeadingById,
      isHi,
      onOpenDoubts,
      openAskDoubtWithFocusCapture,
      screenReaderMode,
      speakOrAnnounce,
      studentDoubtsCount,
      syncStudentClasses,
    ]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] overflow-x-clip">
      <header
        aria-label={isHi ? "छात्र गृह शीर्ष पट्टी" : "Student Home header"}
        className="border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 sm:px-6 py-3"
      >
        <div className="max-w-5xl mx-auto mb-2.5 flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-muted)]">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onToggleScreenReaderMode}
              aria-pressed={screenReaderMode}
              className={`min-h-8 px-3 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] inline-flex items-center gap-1.5 transition-colors ${
                screenReaderMode
                  ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              <Headphones className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isHi
                  ? `स्क्रीन-रीडर: ${screenReaderMode ? "चालू" : "बंद"}`
                  : `SR First: ${screenReaderMode ? "ON" : "OFF"}`}
              </span>
            </button>
            {onToggleVoiceCmds && (
              <button
                type="button"
                onClick={onToggleVoiceCmds}
                aria-pressed={voiceCmdsOn}
                aria-keyshortcuts={screenReaderMode ? "Alt+Shift+V" : "V"}
                className={`min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  voiceCmdsOn
                    ? "border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)]"
                }`}
              >
                {voiceCmdsOn ? (
                  <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isHi
                    ? `वॉइस (V): ${voiceCmdsOn ? "चालू" : "बंद"}`
                    : `Voice (V): ${voiceCmdsOn ? "ON" : "OFF"}`}
                </span>
              </button>
            )}
            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                aria-haspopup="dialog"
                aria-keyshortcuts={screenReaderMode ? "Alt+Shift+K" : "Control+K"}
                className="min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Command className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "कमांड" : "Commands"}</span>
              </button>
            )}
            {onOpenHelpMenu && (
              <button
                type="button"
                onClick={onOpenHelpMenu}
                aria-haspopup="dialog"
                aria-keyshortcuts={screenReaderMode ? "Alt+Shift+0" : "0"}
                className="min-h-8 px-2.5 py-1 rounded-full text-xs font-bold mono-data border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--accent-soft)] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isHi ? "शॉर्टकट (0)" : "Shortcuts (0)"}</span>
              </button>
            )}
          </div>
          <span className="hidden sm:inline text-[11px] mono-data text-[var(--ink-secondary)]">
            {screenReaderMode
              ? isHi
                ? "Alt+Shift शॉर्टकट सक्रिय · ऑटो-स्पीच बंद"
                : "Alt+Shift shortcuts active · Auto-speech off"
              : isHi
                ? "J: कोड · L: पुस्तकालय · D: प्रश्न · A: पूछें · 0: सहायता"
                : "J: Code · L: Library · D: Doubts · A: Ask · 0: Help"}
          </span>
        </div>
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
            <CloudAuthButton
              defaultRole="student"
              lang={lang}
              screenReaderMode={screenReaderMode}
              onSpeakText={handleSpeakText}
              onAuthChange={handleCloudAuthChange}
            />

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
        tabIndex={-1}
        className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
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

        {cloudProfile && joinedClasses.length > 0 && (
          <section
            aria-labelledby="student-classes-heading"
            className="lms-card bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <h3 id="student-classes-heading" className="text-sm sm:text-base font-bold">
                  {isHi
                    ? `मेरी कक्षाएँ (${joinedClasses.length})`
                    : `My Classes (${joinedClasses.length})`}
                </h3>
              </div>
              <button
                type="button"
                disabled={checkingClasses}
                onClick={() => void syncStudentClasses(cloudProfile.full_name, true)}
                className="min-h-8 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-bold hover:border-[var(--accent)] disabled:opacity-60 cursor-pointer"
              >
                {checkingClasses
                  ? isHi
                    ? "अपडेट हो रहा है..."
                    : "Updating..."
                  : isHi
                    ? "रीफ्रेश"
                    : "Refresh"}
              </button>
            </div>
            <ul className="grid grid-cols-1 gap-2.5">
              {joinedClasses.map((cls) => (
                <li
                  key={cls.id}
                  className="flex flex-wrap items-center justify-between gap-3 lms-control px-3.5 py-2.5 text-xs font-bold border bg-[var(--accent-soft)] text-[var(--ink-primary)] border-[var(--accent)]"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <CheckCircle2
                      className="w-4 h-4 shrink-0 text-[var(--accent)]"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-bold break-words">{cls.name}</span>
                    {(cls.subject || cls.teacher_name) && (
                      <span className="font-medium text-[var(--ink-secondary)]">
                        · {[cls.subject, cls.teacher_name].filter(Boolean).join(" · ")}
                      </span>
                    )}
                    {cls.code && (
                      <span className="mono-data text-[11px] opacity-85">({cls.code})</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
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
                      ? "6-अक्षर का कक्षा कोड दर्ज करें।"
                      : "Enter your 6-character Class Code."}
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
                    {isHi ? "कक्षा कोड" : "Class Code"}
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
                    placeholder={isHi ? "जैसे: PHY12A" : "e.g. PHY12A"}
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
                    onClick={() => {
                      setShowServerOptions((prev) => !prev);
                      playEarcon("tick");
                    }}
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

              <button
                type="button"
                onClick={onOpenSelfStudy}
                className="w-full min-h-11 px-4 lms-control border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-[var(--accent-soft)] transition-colors"
              >
                <span>{isHi ? "पुस्तकालय खोलें" : "Open Self Study Library"}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>

              <div className="pt-1">
                <button
                  ref={doubtsTriggerBtnRef}
                  type="button"
                  onClick={() => {
                    if (onOpenDoubts) {
                      onOpenDoubts();
                    } else {
                      setDoubtsOpen((prev) => !prev);
                    }
                  }}
                  aria-pressed={doubtsOpen}
                  className="w-full text-left p-3.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--accent-soft)] transition-colors space-y-1"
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

              {doubtsOpen && (
                <StudentDoubtsPanel
                  ref={doubtsPanelRef}
                  key={`doubts-${cloudRefreshTick}`}
                  lang={lang}
                  screenReaderMode={screenReaderMode}
                  serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
                  refreshTick={cloudRefreshTick}
                  onSpeakText={handleSpeakText}
                  onOpenAskDoubt={openAskDoubtWithFocusCapture}
                  onCountChange={setStudentDoubtsCount}
                />
              )}
            </div>
          </section>
        </div>

        <StudentAssignmentsPanel
          ref={assignmentsPanelRef}
          lang={lang}
          studentName={studentName || cloudProfile?.full_name || "Student"}
          serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
          screenReaderMode={screenReaderMode}
          onSpeakText={handleSpeakText}
          onStopSpeech={stopStudentHomeTts}
          isEnrolled={Boolean(enrolledClass)}
          refreshTick={cloudRefreshTick}
        />
      </main>

      <AsyncDoubtDialog
        open={asyncDoubtOpen}
        lang={lang}
        studentName={studentName || cloudProfile?.full_name || "Student"}
        serverBaseUrl={normalizeServerBaseUrl(serverAddress)}
        screenReaderMode={screenReaderMode}
        onSpeakText={handleSpeakText}
        onClose={closeAskDoubtAndRestoreFocus}
        onSubmitted={() => {
          setDoubtsOpen(true);
        }}
      />
    </div>
  );
});
