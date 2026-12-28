"use client";

import { Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { announceToScreenReader } from "@/components/SrAnnouncer";
import {
  type AttendanceResponse,
  type AttendanceStatus,
  type ClassRecord,
  LmsApiError,
  getAttendanceCsvUrl,
  getClassAttendance,
  updateAttendanceStatus,
} from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "—";
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${s}s`;
}

interface AttendancePanelProps {
  lang: LanguageCode;
  classes: ClassRecord[];
}

export function AttendancePanel({ lang, classes }: AttendancePanelProps) {
  const isHi = lang === "hi";
  const [selectedClassId, setSelectedClassId] = useState<string>(classes[0]?.id ?? "");
  const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  const [attendance, setAttendance] = useState<AttendanceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedClassId && classes.length > 0) {
      setSelectedClassId(classes[0].id);
    } else if (selectedClassId && !classes.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(classes[0]?.id ?? "");
    }
  }, [classes, selectedClassId]);

  const loadAttendance = useCallback(async (classId: string, sessionId: string) => {
    if (!classId) {
      setAttendance(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getClassAttendance(classId, { sessionId: sessionId || null });
      setAttendance(data);
    } catch (err) {
      setErrorMsg(
        err instanceof LmsApiError
          ? err.message
          : isHi
            ? "उपस्थिति लोड नहीं हो सकी।"
            : "Could not load attendance logs."
      );
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  useEffect(() => {
    void loadAttendance(selectedClassId, selectedSessionId);
  }, [selectedClassId, selectedSessionId, loadAttendance]);

  const handleStatusChange = async (attendanceId: string, status: AttendanceStatus) => {
    try {
      const updated = await updateAttendanceStatus(attendanceId, status);
      setAttendance((prev) =>
        prev
          ? {
              ...prev,
              logs: prev.logs.map((l) => (l.id === updated.id ? { ...l, status: updated.status } : l)),
            }
          : prev
      );
      announceToScreenReader(
        isHi ? `उपस्थिति स्थिति अपडेट हुई: ${status}` : `Attendance status updated to ${status}.`,
        "polite"
      );
    } catch (err) {
      setErrorMsg(err instanceof LmsApiError ? err.message : "Could not update status.");
    }
  };

  if (classes.length === 0) {
    return (
      <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
        {isHi
          ? "उपस्थिति देखने के लिए पहले 'मेरी कक्षाएँ' में एक कक्षा बनाएँ।"
          : "Create a class in My Classes first to track live attendance."}
      </div>
    );
  }

  const csvUrl = selectedClassId ? getAttendanceCsvUrl(selectedClassId) : "";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="att-class-select" className="text-xs font-bold mono-data">
            {isHi ? "कक्षा:" : "Class:"}
          </label>
          <select
            id="att-class-select"
            value={selectedClassId}
            onChange={(e) => {
              setSelectedClassId(e.target.value);
              setSelectedSessionId("");
            }}
            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          {attendance && attendance.sessions.length > 0 && (
            <select
              aria-label={isHi ? "सत्र फ़िल्टर" : "Filter by session"}
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="min-h-9 px-2.5 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs"
            >
              <option value="">{isHi ? "सभी सत्र" : "All Sessions"}</option>
              {attendance.sessions.map((s) => (
                <option key={s.session_id} value={s.session_id}>
                  Room {s.room_code} ({s.student_count})
                </option>
              ))}
            </select>
          )}
        </div>

        {csvUrl && (
          <a
            href={csvUrl}
            download
            className="min-h-9 px-3 lms-control border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-bold inline-flex items-center gap-1.5 hover:bg-[var(--accent-soft)]"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isHi ? "उपस्थिति CSV डाउनलोड" : "Export Attendance (.csv)"}</span>
          </a>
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

      {attendance && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "कुल सत्र" : "Total Sessions"}
            </span>
            <span className="text-2xl font-bold mono-data">{attendance.summary.total_sessions}</span>
          </div>
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "विशिष्ट छात्र" : "Unique Students"}
            </span>
            <span className="text-2xl font-bold mono-data">{attendance.summary.unique_students}</span>
          </div>
          <div className="lms-card bg-[var(--bg-surface)] p-4">
            <span className="block text-[11px] font-bold mono-data text-[var(--ink-secondary)]">
              {isHi ? "औसत अवधि" : "Avg Duration"}
            </span>
            <span className="text-2xl font-bold mono-data">
              {formatDuration(attendance.summary.avg_duration_sec)}
            </span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi ? "उपस्थिति लोड हो रही है..." : "Loading attendance..."}
        </div>
      ) : attendance && attendance.logs.length === 0 ? (
        <div className="lms-card bg-[var(--bg-surface)] p-6 text-sm text-[var(--ink-secondary)]">
          {isHi
            ? "अभी कोई उपस्थिति रिकॉर्ड नहीं है। लाइव कक्षा शुरू करने पर छात्र स्वतः दर्ज होंगे।"
            : "No attendance logs recorded yet. Students joining a linked live room are logged automatically."}
        </div>
      ) : attendance ? (
        <div className="lms-card bg-[var(--bg-surface)] p-4 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--ink-secondary)] mono-data">
                <th scope="col" className="py-2.5 pr-3 font-bold">
                  {isHi ? "छात्र" : "Student"}
                </th>
                <th scope="col" className="py-2.5 pr-3 font-bold">
                  {isHi ? "कमरा" : "Room"}
                </th>
                <th scope="col" className="py-2.5 pr-3 font-bold">
                  {isHi ? "जुड़े" : "Joined"}
                </th>
                <th scope="col" className="py-2.5 pr-3 font-bold">
                  {isHi ? "अवधि" : "Duration"}
                </th>
                <th scope="col" className="py-2.5 font-bold">
                  {isHi ? "स्थिति" : "Status"}
                </th>
              </tr>
            </thead>
            <tbody>
              {attendance.logs.map((log) => (
                <tr key={log.id} className="border-b border-[var(--border-subtle)] last:border-b-0">
                  <th scope="row" className="py-2.5 pr-3 font-semibold whitespace-nowrap">
                    {log.student_name}
                  </th>
                  <td className="py-2.5 pr-3 mono-data">{log.room_code}</td>
                  <td className="py-2.5 pr-3 mono-data whitespace-nowrap">
                    {new Date(log.joined_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="py-2.5 pr-3 mono-data whitespace-nowrap">
                    {formatDuration(log.duration_sec)}
                  </td>
                  <td className="py-2">
                    <select
                      aria-label={`Attendance status for ${log.student_name}`}
                      value={log.status}
                      onChange={(e) => void handleStatusChange(log.id, e.target.value as AttendanceStatus)}
                      className="min-h-8 px-2 lms-control border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-semibold"
                    >
                      <option value="present">{isHi ? "उपस्थित" : "Present"}</option>
                      <option value="late">{isHi ? "विलंब" : "Late"}</option>
                      <option value="excused">{isHi ? "छुट्टी" : "Excused"}</option>
                      <option value="absent">{isHi ? "अनुपस्थित" : "Absent"}</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
