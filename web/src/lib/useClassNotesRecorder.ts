"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playAlertClip } from "@/lib/alertAudio";
import { generateStudyNote } from "@/lib/lmsClient";
import type { LanguageCode } from "@/types/stemsense";

interface UseClassNotesRecorderOptions {
  enabledInRoom: boolean;
  remoteAudioStream: MediaStream | null;
  classId?: string | null;
  sessionId?: string | null;
  docId?: string | null;
  docTitle?: string | null;
  pageNumber?: number | null;
  activeBlockId?: string | null;
  activeSectionTitle?: string | null;
  textbookContext?: string;
  lang: LanguageCode;
  serverBaseUrl?: string | null;
  screenReaderMode?: boolean;
}

interface RecordingMeta {
  blockId: string | null;
  title: string | null;
  textbookContext: string;
  docId: string | null;
  docTitle: string | null;
  pageNumber: number | null;
}

export interface NotesSaveResult {
  ok: boolean;
  message: string;
  at: number;
}

export interface UseClassNotesRecorderResult {
  autoRecordEnabled: boolean;
  isRecording: boolean;
  isSaving: boolean;
  recordingElapsedSec: number;
  lastSavedStatus: string;
  lastSaveResult: NotesSaveResult | null;
  setAutoRecordEnabled: (next: boolean) => void;
  saveNoteNow: () => Promise<void>;
  flushPendingNote: () => Promise<void>;
  flushAndStop: () => Promise<void>;
}

export function useClassNotesRecorder({
  enabledInRoom,
  remoteAudioStream,
  classId = null,
  sessionId = null,
  docId = null,
  docTitle = null,
  pageNumber = null,
  activeBlockId = null,
  activeSectionTitle = null,
  textbookContext = "",
  lang,
  serverBaseUrl = null,
  screenReaderMode = false,
}: UseClassNotesRecorderOptions): UseClassNotesRecorderResult {
  const isHi = lang === "hi";
  const langRef = useRef(lang);
  const screenReaderModeRef = useRef(screenReaderMode);
  langRef.current = lang;
  screenReaderModeRef.current = screenReaderMode;
  const [autoRecordEnabled, setAutoRecordEnabledState] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [lastSavedStatus, setLastSavedStatus] = useState("");
  const [lastSaveResult, setLastSaveResult] = useState<NotesSaveResult | null>(null);
  const saveFeedbackTimerRef = useRef<number | null>(null);

  const reportSaveResult = useCallback((ok: boolean, message: string) => {
    setLastSavedStatus(message);
    setLastSaveResult({ ok, message, at: Date.now() });
    if (saveFeedbackTimerRef.current !== null) {
      window.clearTimeout(saveFeedbackTimerRef.current);
    }
    saveFeedbackTimerRef.current = window.setTimeout(() => {
      setLastSaveResult(null);
      saveFeedbackTimerRef.current = null;
    }, 8000);
  }, []);

  useEffect(() => {
    return () => {
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isRecording) {
      setRecordingElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setRecordingElapsedSec(0);
    const timer = window.setInterval(() => {
      setRecordingElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isRecording]);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const activeRecordedStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const flushingRef = useRef(false);
  const activeStopPromiseRef = useRef<Promise<Blob | null> | null>(null);
  const activeFlushPromiseRef = useRef<Promise<void> | null>(null);

  const enabledInRoomRef = useRef(enabledInRoom);
  enabledInRoomRef.current = enabledInRoom;
  const autoRecordEnabledRef = useRef(autoRecordEnabled);
  const remoteAudioStreamRef = useRef(remoteAudioStream);
  remoteAudioStreamRef.current = remoteAudioStream;

  const latestMetaRef = useRef<RecordingMeta>({
    blockId: activeBlockId,
    title: activeSectionTitle,
    textbookContext,
    docId,
    docTitle,
    pageNumber,
  });
  latestMetaRef.current = {
    blockId: activeBlockId,
    title: activeSectionTitle,
    textbookContext,
    docId,
    docTitle,
    pageNumber,
  };

  const recordingMetaRef = useRef<RecordingMeta | null>(null);
  const prevSectionRef = useRef<{ blockId: string | null; title: string | null }>({
    blockId: activeBlockId,
    title: activeSectionTitle,
  });

  const setAutoRecordEnabled = useCallback((next: boolean) => {
    autoRecordEnabledRef.current = next;
    setAutoRecordEnabledState(next);
  }, []);

  const flushChunk = useCallback(
    async (audioBlob: Blob | null, meta: RecordingMeta) => {
      if (!meta.textbookContext.trim() && !audioBlob) {
        reportSaveResult(
          false,
          isHi ? "सहेजने के लिए अभी कोई रिकॉर्डिंग या पाठ नहीं है।" : "Nothing to save yet."
        );
        return;
      }
      setIsSaving(true);
      try {
        const label = meta.title || meta.docTitle || (isHi ? "कक्षा नोट" : "Class Section");
        await generateStudyNote(
          {
            class_id: classId,
            session_id: sessionId,
            doc_id: meta.docId,
            doc_title: meta.docTitle,
            page_number: meta.pageNumber,
            block_id: meta.blockId,
            section_title: label,
            textbook_context: meta.textbookContext,
            transcript_text: audioBlob ? "" : meta.textbookContext.slice(0, 800),
            lang,
            audio: audioBlob,
          },
          serverBaseUrl
        );
        reportSaveResult(
          true,
          isHi ? `नोट सहेजा गया: ${label}` : `Note saved: ${label}`
        );
      } catch {
        const msg = isHi ? "नोट सहेजा नहीं जा सका — पुनः प्रयास करें।" : "Could not save note — try again.";
        reportSaveResult(false, msg);
        playAlertClip("note_save_failed", langRef.current, {
          earcon: "error",
          srText: msg,
          screenReaderMode: screenReaderModeRef.current,
        });
      } finally {
        setIsSaving(false);
      }
    },
    [classId, sessionId, lang, isHi, serverBaseUrl, reportSaveResult]
  );

  const stopRecorderAndCollect = useCallback((): Promise<Blob | null> => {
    if (activeStopPromiseRef.current) {
      return activeStopPromiseRef.current;
    }
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") {
      if (chunksRef.current.length > 0) {
        const collected = [...chunksRef.current];
        chunksRef.current = [];
        const mime = rec?.mimeType || "audio/webm";
        recorderRef.current = null;
        activeRecordedStreamRef.current = null;
        return Promise.resolve(new Blob(collected, { type: mime }));
      }
      activeRecordedStreamRef.current = null;
      return Promise.resolve(null);
    }
    const stopPromise = new Promise<Blob | null>((resolve) => {
      let settled = false;
      const finalize = (mime: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        const collected = [...chunksRef.current];
        chunksRef.current = [];
        setIsRecording(false);
        if (recorderRef.current === rec) {
          recorderRef.current = null;
          activeRecordedStreamRef.current = null;
        }
        activeStopPromiseRef.current = null;
        if (collected.length > 0) {
          resolve(new Blob(collected, { type: mime || "audio/webm" }));
        } else {
          resolve(null);
        }
      };

      const fallbackTimer = window.setTimeout(() => {
        finalize(rec.mimeType || "audio/webm");
      }, 3000);

      rec.onstop = () => {
        finalize(rec.mimeType || "audio/webm");
      };
      try {
        rec.stop();
      } catch {
        finalize(rec.mimeType || "audio/webm");
      }
    });
    activeStopPromiseRef.current = stopPromise;
    return stopPromise;
  }, []);

  const startRecorder = useCallback(() => {
    if (!enabledInRoomRef.current || !autoRecordEnabledRef.current || !remoteAudioStreamRef.current) return;
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return;
    if (recorderRef.current && recorderRef.current.state !== "inactive") return;

    try {
      const stream = remoteAudioStreamRef.current;
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      recordingMetaRef.current = { ...latestMetaRef.current };
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onerror = () => {
        activeRecordedStreamRef.current = null;
        setIsRecording(false);
        playAlertClip("recording_failed", langRef.current, {
          earcon: "error",
          screenReaderMode: screenReaderModeRef.current,
        });
      };
      rec.start(1000);
      recorderRef.current = rec;
      activeRecordedStreamRef.current = stream;
      setIsRecording(true);
    } catch {
      activeRecordedStreamRef.current = null;
      setIsRecording(false);
      playAlertClip("recording_failed", langRef.current, {
        earcon: "error",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
  }, []);

  const flushPendingNote = useCallback(async () => {
    if (flushingRef.current) {
      if (activeFlushPromiseRef.current) {
        await activeFlushPromiseRef.current;
      }
      return;
    }
    const hasActiveRecorder = Boolean(recorderRef.current && recorderRef.current.state !== "inactive");
    if (!hasActiveRecorder && chunksRef.current.length === 0) {
      return;
    }
    flushingRef.current = true;
    const metaSnapshot: RecordingMeta = recordingMetaRef.current ?? { ...latestMetaRef.current };
    const promise = (async () => {
      try {
        const blob = await stopRecorderAndCollect();
        if (blob || metaSnapshot.textbookContext.trim()) {
          await flushChunk(blob, metaSnapshot);
        }
        recordingMetaRef.current = null;
      } finally {
        flushingRef.current = false;
        activeFlushPromiseRef.current = null;
      }
    })();
    activeFlushPromiseRef.current = promise;
    await promise;
  }, [stopRecorderAndCollect, flushChunk]);

  // Start/stop recorder when toggle or stream changes
  useEffect(() => {
    autoRecordEnabledRef.current = autoRecordEnabled;
    if (enabledInRoom && autoRecordEnabled && remoteAudioStream) {
      const activeRec = recorderRef.current;
      const recordedStream = activeRecordedStreamRef.current;
      if (
        activeRec &&
        activeRec.state !== "inactive" &&
        recordedStream &&
        recordedStream !== remoteAudioStream
      ) {
        if (activeStopPromiseRef.current) {
          return;
        }
        const metaSnapshot: RecordingMeta = recordingMetaRef.current ?? { ...latestMetaRef.current };
        void (async () => {
          const blob = await stopRecorderAndCollect();
          const stoppedCurrent = !recorderRef.current || recorderRef.current.state === "inactive";
          if (stoppedCurrent) {
            recordingMetaRef.current = null;
            if (
              enabledInRoomRef.current &&
              autoRecordEnabledRef.current &&
              remoteAudioStreamRef.current
            ) {
              startRecorder();
            }
          }
          if (blob) {
            await flushChunk(blob, metaSnapshot);
          }
        })();
      } else {
        startRecorder();
      }
    } else if (!autoRecordEnabled || !enabledInRoom) {
      void flushPendingNote();
    }
  }, [enabledInRoom, autoRecordEnabled, remoteAudioStream, startRecorder, flushPendingNote, stopRecorderAndCollect, flushChunk]);

  // Best-effort cleanup on unmount only (does not disrupt active flushes on re-renders)
  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive" && !flushingRef.current) {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Section-anchored chunk flush on active section change
  useEffect(() => {
    const prev = prevSectionRef.current;
    if (prev.blockId !== activeBlockId || prev.title !== activeSectionTitle) {
      const capturedMeta: RecordingMeta = recordingMetaRef.current ?? {
        ...latestMetaRef.current,
        blockId: prev.blockId,
        title: prev.title,
      };
      prevSectionRef.current = { blockId: activeBlockId, title: activeSectionTitle };
      if (enabledInRoom && autoRecordEnabled && (prev.blockId || prev.title)) {
        if (!flushingRef.current) {
          flushingRef.current = true;
          const p = (async () => {
            try {
              const blob = await stopRecorderAndCollect();
              await flushChunk(blob, capturedMeta);
              recordingMetaRef.current = null;
            } finally {
              flushingRef.current = false;
              activeFlushPromiseRef.current = null;
              if (enabledInRoomRef.current && autoRecordEnabledRef.current && remoteAudioStreamRef.current) {
                startRecorder();
              }
            }
          })();
          activeFlushPromiseRef.current = p;
        }
      }
    }
  }, [activeBlockId, activeSectionTitle, enabledInRoom, autoRecordEnabled, stopRecorderAndCollect, flushChunk, startRecorder]);

  const saveNoteNow = useCallback(async () => {
    if (flushingRef.current) {
      if (activeFlushPromiseRef.current) {
        await activeFlushPromiseRef.current;
      }
      return;
    }
    flushingRef.current = true;
    const metaSnapshot: RecordingMeta = recordingMetaRef.current ?? { ...latestMetaRef.current };
    const promise = (async () => {
      try {
        const blob = await stopRecorderAndCollect();
        await flushChunk(blob, metaSnapshot);
        recordingMetaRef.current = null;
      } finally {
        flushingRef.current = false;
        activeFlushPromiseRef.current = null;
        if (enabledInRoomRef.current && autoRecordEnabledRef.current && remoteAudioStreamRef.current) {
          startRecorder();
        }
      }
    })();
    activeFlushPromiseRef.current = promise;
    await promise;
  }, [stopRecorderAndCollect, flushChunk, startRecorder]);

  return {
    autoRecordEnabled,
    isRecording,
    isSaving,
    recordingElapsedSec,
    lastSavedStatus,
    lastSaveResult,
    setAutoRecordEnabled,
    saveNoteNow,
    flushPendingNote,
    flushAndStop: flushPendingNote,
  };
}
