"use client";

import { Cloud, CloudOff, LogOut, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  type CloudUserProfile,
  flushCloudSyncQueue,
  getCurrentCloudProfile,
  getPendingCloudSyncCount,
  signInCloudAccount,
  signOutCloudAccount,
  signUpCloudAccount,
} from "@/lib/cloudSync";
import { isSupabaseConfigured } from "@/lib/supabaseClient";
import type { LanguageCode } from "@/types/stemsense";

interface CloudAuthButtonProps {
  defaultRole: "teacher" | "student";
  lang: LanguageCode;
  onAuthChange?: (profile: CloudUserProfile | null) => void;
}

export function CloudAuthButton({
  defaultRole,
  lang,
  onAuthChange,
}: CloudAuthButtonProps) {
  const isHi = lang === "hi";
  const configured = isSupabaseConfigured();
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (modalOpen) {
      if (!dlg.open) dlg.showModal();
      window.setTimeout(() => emailInputRef.current?.focus(), 20);
    } else if (dlg.open) {
      dlg.close();
    }
  }, [modalOpen]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setErrorMsg(null);
    try {
      const res = await flushCloudSyncQueue();
      setPendingCount(res.remaining);
      if (res.error) setErrorMsg(res.error);
      else {
        setInfoMsg(
          isHi
            ? `क्लाउड सिंक पूर्ण (${res.flushed} अपलोड)।`
            : `Cloud sync complete (${res.flushed} synced).`
        );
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
      setErrorMsg(
        isHi ? "ईमेल और पासवर्ड आवश्यक हैं।" : "Email and password are required."
      );
      return;
    }
    setBusy(true);
    try {
      if (mode === "signin") {
        const p = await signInCloudAccount(email, password);
        setProfile(p);
        onAuthChange?.(p);
        announceToScreenReader(
          isHi ? "क्लाउड सिंक साइन इन सफल।" : "Signed in to cloud sync.",
          "polite"
        );
        setModalOpen(false);
        setPassword("");
      } else {
        if (!fullName.trim()) {
          setErrorMsg(isHi ? "पूरा नाम आवश्यक है।" : "Full name is required.");
          return;
        }
        const res = await signUpCloudAccount({
          email,
          password,
          fullName,
          role,
        });
        if (res.needsEmailConfirm) {
          setInfoMsg(
            isHi
              ? "खाता बन गया! साइन इन करने से पहले अपने ईमेल की पुष्टि करें।"
              : "Account created! Check your email to confirm before signing in."
          );
          setMode("signin");
        } else {
          setProfile(res.profile);
          onAuthChange?.(res.profile);
          setModalOpen(false);
          setPassword("");
        }
      }
      setPendingCount(getPendingCloudSyncCount());
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isHi
            ? "प्रमाणीकरण विफल।"
            : "Authentication failed."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutCloudAccount();
      setProfile(null);
      onAuthChange?.(null);
      setModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (!configured) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErrorMsg(null);
          setInfoMsg(null);
          setModalOpen(true);
        }}
        className="lms-pill px-3 py-1.5 text-xs font-bold border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--accent)] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
      >
        {online ? (
          <Cloud className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
        ) : (
          <CloudOff className="w-3.5 h-3.5 text-[var(--ink-secondary)]" aria-hidden="true" />
        )}
        <span>
          {profile
            ? pendingCount > 0
              ? `${isHi ? "सिंक" : "Sync"} (${pendingCount})`
              : isHi
                ? "क्लाउड चालू"
                : "Cloud On"
            : isHi
              ? "क्लाउड साइन इन"
              : "Cloud Sign In"}
        </span>
      </button>

      <dialog
        ref={dialogRef}
        aria-modal="true"
        aria-labelledby="cloud-auth-title"
        onCancel={(e) => {
          e.preventDefault();
          setModalOpen(false);
        }}
        className="m-auto w-[min(94vw,440px)] p-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-2xl backdrop:bg-black/60"
      >
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="cloud-auth-title" className="text-lg font-extrabold">
                {profile
                  ? isHi
                    ? "क्लाउड सिंक सक्रिय"
                    : "Cloud Sync Account"
                  : mode === "signin"
                    ? isHi
                      ? "क्लाउड सिंक में साइन इन करें"
                      : "Sign in to Cloud Sync"
                    : isHi
                      ? "क्लाउड खाता बनाएँ"
                      : "Create Cloud Account"}
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                {isHi
                  ? "ऑफ़लाइन होने पर डेटा स्थानीय रूप से सहेजा जाता है और ऑनलाइन आने पर अपने आप सिंक होता है।"
                  : "Everything works offline on your device and syncs via Supabase when online."}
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
              <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1 text-sm">
                <p className="font-bold">{profile.full_name}</p>
                <p className="text-xs text-[var(--ink-secondary)]">{profile.email}</p>
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  {profile.role === "teacher"
                    ? isHi
                      ? "शिक्षक"
                      : "Teacher"
                    : isHi
                      ? "छात्र"
                      : "Student"}
                </p>
                <p className="text-xs text-[var(--ink-secondary)] pt-1">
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
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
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
                {busy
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
      </dialog>
    </>
  );
}
