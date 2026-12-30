"use client";

import { Check, CloudOff, Copy, LogIn, LogOut, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { announceToScreenReader, useBackgroundInert } from "@/components/SrAnnouncer";
import {
  type CloudUserProfile,
  flushCloudSyncQueue,
  getCurrentCloudProfile,
  getPendingCloudSyncCount,
  signInCloudAccount,
  signInDemoAccount,
  signOutCloudAccount,
  signUpCloudAccount,
} from "@/lib/cloudSync";
import { isSupabaseConfigured, subscribeSupabaseConfig } from "@/lib/supabaseClient";
import type { LanguageCode } from "@/types/stemsense";

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "textarea:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.hasAttribute("disabled") || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    return el.getClientRects().length > 0;
  });
}

function trapTabKey(e: React.KeyboardEvent, container: HTMLElement | null): void {
  if (e.key !== "Tab" || !container) return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) {
    e.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

interface CloudAuthButtonProps {
  defaultRole: "teacher" | "student";
  lang: LanguageCode;
  screenReaderMode?: boolean;
  onSpeakText?: (text: string) => void;
  onAuthChange?: (profile: CloudUserProfile | null) => void;
}

export function CloudAuthButton({
  defaultRole,
  lang,
  screenReaderMode = false,
  onSpeakText,
  onAuthChange,
}: CloudAuthButtonProps) {
  const isHi = lang === "hi";
  const [configured, setConfigured] = useState<boolean>(() => isSupabaseConfigured());
  const [profile, setProfile] = useState<CloudUserProfile | null>(null);
  const [online, setOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"teacher" | "student">(defaultRole);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    setRole(defaultRole);
  }, [defaultRole]);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onSpeakTextRef = useRef(onSpeakText);
  const screenReaderModeRef = useRef(screenReaderMode);

  useBackgroundInert(modalOpen);

  useEffect(() => {
    onSpeakTextRef.current = onSpeakText;
    screenReaderModeRef.current = screenReaderMode;
  }, [onSpeakText, screenReaderMode]);

  const speakOrAnnounce = useCallback((text: string, priority: "polite" | "assertive" = "polite") => {
    const clean = (text || "").trim();
    if (!clean) return;
    if (screenReaderModeRef.current) {
      announceToScreenReader(clean, priority);
      return;
    }
    if (onSpeakTextRef.current) {
      onSpeakTextRef.current(clean);
    } else {
      announceToScreenReader(clean, priority);
    }
  }, []);

  const refreshState = useCallback(async () => {
    setPendingCount(getPendingCloudSyncCount());
    setOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    if (!configured) return;
    try {
      const p = await getCurrentCloudProfile();
      setProfile(p);
      onAuthChange?.(p);
    } catch {
      // Offline / unreachable — preserve local mode silently
    }
  }, [configured, onAuthChange]);

  useEffect(() => {
    setConfigured(isSupabaseConfigured());
    return subscribeSupabaseConfig(() => {
      setConfigured(isSupabaseConfigured());
    });
  }, []);

  useEffect(() => {
    void refreshState();
    const handleOnline = () => {
      setOnline(true);
      void flushCloudSyncQueue().then(() => refreshState());
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const timer = window.setInterval(() => {
      setPendingCount(getPendingCloudSyncCount());
      if (navigator.onLine && configured) {
        void flushCloudSyncQueue().then((res) => {
          setPendingCount(res.remaining);
        });
      }
    }, 30_000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearInterval(timer);
    };
  }, [configured, refreshState]);

  const restoreOpenerFocus = useCallback(() => {
    const prev = previousFocusRef.current || triggerBtnRef.current;
    previousFocusRef.current = null;
    if (prev && typeof prev.focus === "function" && prev !== document.body) {
      window.setTimeout(() => {
        if (document.body.contains(prev)) {
          prev.focus();
        } else if (triggerBtnRef.current && document.body.contains(triggerBtnRef.current)) {
          triggerBtnRef.current.focus();
        }
      }, 0);
    }
  }, []);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (modalOpen) {
      if (!wasOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            ? document.activeElement
            : triggerBtnRef.current;
        wasOpenRef.current = true;
        speakOrAnnounce(
          profile
            ? isHi
              ? "खाता संवाद खुला। सिंक या साइन आउट चुनें, या Escape दबाएँ।"
              : "Account dialog open. Choose Sync Now or Sign Out, or press Escape to close."
            : isHi
              ? "साइन इन संवाद खुला। ईमेल और पासवर्ड दर्ज करें, या डेमो खाता आज़माएँ।"
              : "Sign in dialog open. Enter email and password, or try the demo account.",
          "polite"
        );
      }
      if (!dlg.open) dlg.showModal();
      const focusInitial = () => {
        if (!profile && emailInputRef.current) {
          emailInputRef.current.focus();
        } else {
          headingRef.current?.focus();
        }
      };
      focusInitial();
      const timer = window.setTimeout(focusInitial, 20);
      return () => window.clearTimeout(timer);
    }
    if (dlg.open) {
      dlg.close();
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      restoreOpenerFocus();
    }
  }, [modalOpen, profile, restoreOpenerFocus]);

  // Ensure focus is restored if unmounted while open (e.g. view switch after sign-in/out)
  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (prev && typeof prev.focus === "function" && prev !== document.body) {
          window.setTimeout(() => {
            if (document.body.contains(prev)) prev.focus();
          }, 0);
        }
      }
    };
  }, []);

  const handleSyncNow = async () => {
    setSyncing(true);
    setErrorMsg(null);
    try {
      const res = await flushCloudSyncQueue();
      setPendingCount(res.remaining);
      if (res.error) {
        setErrorMsg(res.error);
        speakOrAnnounce(res.error, "assertive");
      } else {
        const msg = isHi
          ? `क्लाउड सिंक पूर्ण (${res.flushed} अपलोड)।`
          : `Cloud sync complete (${res.flushed} synced).`;
        setInfoMsg(msg);
        speakOrAnnounce(msg, "polite");
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!email.trim() || !password) {
      const msg = isHi ? "ईमेल और पासवर्ड आवश्यक हैं।" : "Email and password are required.";
      setErrorMsg(msg);
      speakOrAnnounce(msg, "assertive");
      return;
    }
    if (mode === "signup" && !fullName.trim()) {
      const msg = isHi ? "पूरा नाम आवश्यक है।" : "Full name is required.";
      setErrorMsg(msg);
      speakOrAnnounce(msg, "assertive");
      return;
    }
    if (mode === "signup" && password.length < 6) {
      const msg = isHi
        ? "पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।"
        : "Password must be at least 6 characters.";
      setErrorMsg(msg);
      speakOrAnnounce(msg, "assertive");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signin") {
        const p = await signInCloudAccount(email, password);
        setProfile(p);
        onAuthChange?.(p);
        speakOrAnnounce(
          isHi ? "क्लाउड सिंक साइन इन सफल।" : "Signed in to cloud sync.",
          "polite"
        );
        setModalOpen(false);
        setPassword("");
      } else {
        const res = await signUpCloudAccount({
          email,
          password,
          fullName,
          role,
        });
        if (res.needsEmailConfirm) {
          const msg = isHi
            ? "खाता बन गया! साइन इन करने से पहले अपने ईमेल की पुष्टि करें।"
            : "Account created! Check your email to confirm before signing in.";
          setInfoMsg(msg);
          speakOrAnnounce(msg, "polite");
          setMode("signin");
        } else {
          setProfile(res.profile);
          onAuthChange?.(res.profile);
          speakOrAnnounce(
            isHi ? "खाता बन गया और साइन इन सफल।" : "Account created and signed in.",
            "polite"
          );
          setModalOpen(false);
          setPassword("");
        }
      }
      setPendingCount(getPendingCloudSyncCount());
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isHi
            ? "प्रमाणीकरण विफल।"
            : "Authentication failed.";
      setErrorMsg(msg);
      speakOrAnnounce(msg, "assertive");
    } finally {
      setBusy(false);
    }
  };

  const handleDemoSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    const targetRole = role;
    setBusy(true);
    setDemoBusy(true);
    speakOrAnnounce(
      targetRole === "teacher"
        ? isHi
          ? "शिक्षक डेमो खाते में साइन इन किया जा रहा है..."
          : "Signing into demo teacher account..."
        : isHi
          ? "छात्र डेमो खाते में साइन इन किया जा रहा है..."
          : "Signing into demo student account...",
      "polite"
    );
    try {
      const p = await signInDemoAccount(targetRole);
      setProfile(p);
      onAuthChange?.(p);
      speakOrAnnounce(
        targetRole === "teacher"
          ? isHi
            ? "शिक्षक डेमो खाते में साइन इन सफल।"
            : "Signed in to demo teacher account."
          : isHi
            ? "छात्र डेमो खाते में साइन इन सफल।"
            : "Signed in to demo student account.",
        "polite"
      );
      setModalOpen(false);
      setPassword("");
      setPendingCount(getPendingCloudSyncCount());
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isHi
            ? "डेमो खाता साइन इन विफल।"
            : "Demo account sign in failed.";
      setErrorMsg(msg);
      speakOrAnnounce(msg, "assertive");
    } finally {
      setDemoBusy(false);
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutCloudAccount();
      setProfile(null);
      onAuthChange?.(null);
      speakOrAnnounce(isHi ? "साइन आउट सफल।" : "Signed out.", "polite");
      setModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyEmail = async () => {
    if (!profile?.email) return;
    try {
      await navigator.clipboard.writeText(profile.email);
      setCopiedEmail(true);
      speakOrAnnounce(
        isHi ? `ईमेल ${profile.email} कॉपी हो गया।` : `Copied email ${profile.email}.`,
        "polite"
      );
      window.setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      const msg = isHi
        ? `क्लिपबोर्ड कॉपी विफल। ईमेल: ${profile.email}`
        : `Could not copy email. Email is ${profile.email}.`;
      setInfoMsg(profile.email);
      speakOrAnnounce(msg, "assertive");
    }
  };

  const displayName = profile
    ? (profile.full_name || profile.email.split("@")[0] || (isHi ? "उपयोगकर्ता" : "User")).trim()
    : "";
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("") || "?";

  if (!configured) return null;

  return (
    <>
      <button
        ref={triggerBtnRef}
        type="button"
        data-cloud-auth-btn="true"
        title={
          profile
            ? `${displayName}${profile.email ? ` · ${profile.email}` : ""}${!online ? (isHi ? " (ऑफ़लाइन)" : " (offline)") : ""}${pendingCount > 0 ? ` (${pendingCount} ${isHi ? "प्रतीक्षित" : "pending"})` : ""}`
            : isHi
              ? "साइन इन"
              : "Sign In"
        }
        onClick={() => {
          setErrorMsg(null);
          setInfoMsg(null);
          setCopiedEmail(false);
          setModalOpen(true);
        }}
        className="lms-pill min-h-9 px-2.5 sm:px-3 py-1 text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--accent)] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 max-w-[260px] cursor-pointer"
      >
        {profile ? (
          <>
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-extrabold shrink-0"
            >
              {initials}
            </span>
            <span className="truncate font-bold">{displayName}</span>
            {profile.email && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-[var(--ink-secondary)]">
                  ·
                </span>
                <span className="hidden sm:inline truncate text-[11px] font-medium text-[var(--ink-secondary)] max-w-[140px]">
                  {profile.email}
                </span>
                <span className="sr-only sm:hidden"> ({profile.email})</span>
              </>
            )}
            {!online && (
              <CloudOff
                className="w-3.5 h-3.5 text-[var(--ink-secondary)] shrink-0"
                aria-hidden="true"
              />
            )}
            {pendingCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold mono-data text-[var(--warn-ink)] shrink-0">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--warn-border)]"
                />
                <span>({pendingCount})</span>
              </span>
            )}
          </>
        ) : (
          <>
            <LogIn className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span className="font-bold">{isHi ? "साइन इन" : "Sign In"}</span>
          </>
        )}
      </button>

      {typeof document !== "undefined"
        ? createPortal(
      <dialog
        ref={dialogRef}
        tabIndex={-1}
        aria-modal={modalOpen ? "true" : undefined}
        aria-labelledby="cloud-auth-title"
        onCancel={(e) => {
          e.preventDefault();
          setModalOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            trapTabKey(e, dialogRef.current);
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setModalOpen(false);
          }
        }}
        className="m-auto w-[min(94vw,440px)] p-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xl backdrop:bg-black/60"
      >
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                ref={headingRef}
                tabIndex={-1}
                id="cloud-auth-title"
                className="text-lg font-extrabold outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                {profile
                  ? isHi
                    ? "आपका खाता"
                    : "Your Account"
                  : mode === "signin"
                    ? isHi
                      ? "साइन इन करें"
                      : "Sign In"
                    : isHi
                      ? "खाता बनाएँ"
                      : "Create Account"}
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                {isHi
                  ? "ऑफ़लाइन होने पर डेटा स्थानीय रूप से सहेजा जाता है और ऑनलाइन आने पर अपने आप सिंक होता है।"
                  : "Everything works offline on your device and syncs automatically when online."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label={isHi ? "बंद करें" : "Close"}
              className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-[var(--accent)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-2.5 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)] text-xs font-semibold"
            >
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <output
              className="block p-2.5 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink-primary)] text-xs font-semibold"
            >
              {infoMsg}
            </output>
          )}

          {profile ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-extrabold shrink-0"
                    >
                      {initials}
                    </span>
                    <div className="min-w-0">
                      <p className="font-bold truncate">{displayName}</p>
                      <p className="text-xs text-[var(--ink-secondary)] break-all">
                        {profile.email}
                      </p>
                    </div>
                  </div>
                  {profile.email && (
                    <button
                      type="button"
                      onClick={() => void handleCopyEmail()}
                      className="min-h-8 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-bold inline-flex items-center gap-1 hover:border-[var(--accent)] shrink-0 cursor-pointer"
                    >
                      {copiedEmail ? (
                        <Check className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>
                        {copiedEmail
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
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  {profile.role === "teacher"
                    ? isHi
                      ? "शिक्षक"
                      : "Teacher"
                    : isHi
                      ? "छात्र"
                      : "Student"}
                </p>
                <p className="text-xs text-[var(--ink-secondary)]">
                  {online
                    ? isHi
                      ? `ऑनलाइन · प्रतीक्षित परिवर्तन: ${pendingCount}`
                      : `Online · Pending changes: ${pendingCount}`
                    : isHi
                      ? `ऑफ़लाइन · प्रतीक्षित परिवर्तन: ${pendingCount}`
                      : `Offline · Pending changes: ${pendingCount}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={syncing || !online}
                  onClick={() => void handleSyncNow()}
                  className="lms-control px-4 py-2 text-xs font-bold bg-[var(--accent)] text-[var(--accent-ink)] inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{isHi ? "अभी सिंक करें" : "Sync Now"}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  className="lms-control px-4 py-2 text-xs font-bold border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--danger-border)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isHi ? "साइन आउट" : "Sign Out"}</span>
                </button>
              </div>
            </div>
          ) : (
            <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              {mode === "signup" && (
                <>
                  <label className="block space-y-1 text-xs font-bold">
                    <span>{isHi ? "पूरा नाम" : "Full Name"}</span>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      className="w-full lms-control px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                    />
                  </label>
                  <label className="block space-y-1 text-xs font-bold">
                    <span>{isHi ? "भूमिका" : "Role"}</span>
                    <select
                      value={role}
                      onChange={(e) =>
                        setRole(e.target.value === "teacher" ? "teacher" : "student")
                      }
                      className="w-full lms-control px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                    >
                      <option value="teacher">{isHi ? "शिक्षक" : "Teacher"}</option>
                      <option value="student">{isHi ? "छात्र" : "Student"}</option>
                    </select>
                  </label>
                </>
              )}

              <label className="block space-y-1 text-xs font-bold">
                <span>{isHi ? "ईमेल" : "Email"}</span>
                <input
                  ref={emailInputRef}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full lms-control px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                />
              </label>

              <label className="block space-y-1 text-xs font-bold">
                <span>{isHi ? "पासवर्ड" : "Password"}</span>
                <input
                  type="password"
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  className="w-full lms-control px-3 py-2 text-sm border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                />
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full lms-control px-4 py-2.5 text-sm font-bold bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-60 cursor-pointer"
              >
                {busy && !demoBusy
                  ? isHi
                    ? "कृपया प्रतीक्षा करें..."
                    : "Please wait..."
                  : mode === "signin"
                    ? isHi
                      ? "साइन इन करें"
                      : "Sign In"
                    : isHi
                      ? "खाता बनाएँ"
                      : "Create Account"}
              </button>

              <div className="flex items-center gap-2 py-0.5" aria-hidden="true">
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
                  {isHi ? "या" : "or"}
                </span>
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDemoSignIn()}
                className="w-full min-h-10 lms-control px-3 py-2.5 text-sm font-bold border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] transition-colors inline-flex flex-wrap items-center justify-center gap-1.5 text-center leading-snug disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                <span>
                  {demoBusy
                    ? isHi
                      ? "डेमो में साइन इन हो रहा है..."
                      : "Signing in to demo..."
                    : role === "teacher"
                      ? isHi
                        ? "शिक्षक डेमो खाता आज़माएँ"
                        : "Try Demo Teacher Account"
                      : isHi
                        ? "छात्र डेमो खाता आज़माएँ"
                        : "Try Demo Student Account"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setMode(mode === "signin" ? "signup" : "signin");
                }}
                className="w-full text-xs font-semibold text-[var(--accent)] hover:underline py-1 cursor-pointer"
              >
                {mode === "signin"
                  ? isHi
                    ? "नए उपयोगकर्ता? खाता बनाएँ"
                    : "New here? Create an account"
                  : isHi
                    ? "पहले से खाता है? साइन इन करें"
                    : "Already have an account? Sign in"}
              </button>
            </form>
          )}
        </div>
      </dialog>,
            document.body
          )
        : null}
    </>
  );
}
