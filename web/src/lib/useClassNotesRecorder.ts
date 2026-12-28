"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
}

interface RecordingMeta {
  blockId: string | null;
  title: string | null;
  textbookContext: string;
  docId: string | null;
  docTitle: string | null;
  pageNumber: number | null;
}

export interface UseClassNotesRecorderResult {
  autoRecordEnabled: boolean;
  isRecording: boolean;
  isSaving: boolean;
  lastSavedStatus: string;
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
}: UseClassNotesRecorderOptions): UseClassNotesRecorderResult {
  const isHi = lang === "hi";
  const [autoRecordEnabled, setAutoRecordEnabledState] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedStatus, setLastSavedStatus] = useState("");

  const recorderRef = useRef<MediaRecorder | null>(null);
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
      if (!meta.textbookContext.trim() && !audioBlob) return;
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
        setLastSavedStatus(
          isHi ? `अध्ययन नोट सहेजा गया: ${label}` : `Study note saved for ${label}`
        );
      } catch {
        setLastSavedStatus(
          isHi ? "अध्ययन नोट सहेजा नहीं जा सका।" : "Could not save study note right now."
        );
      } finally {
        setIsSaving(false);
      }
    },
    [classId, sessionId, lang, isHi, serverBaseUrl]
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
        return Promise.resolve(new Blob(collected, { type: mime }));
      }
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
      const rec = new MediaRecorder(remoteAudioStreamRef.current);
      chunksRef.current = [];
      recordingMetaRef.current = { ...latestMetaRef.current };
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.start(1000);
      recorderRef.current = rec;
      setIsRecording(true);
    } catch {
      setIsRecording(false);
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
      startRecorder();
    } else if (!autoRecordEnabled || !enabledInRoom) {
      void flushPendingNote();
    }
  }, [enabledInRoom, autoRecordEnabled, remoteAudioStream, startRecorder, flushPendingNote]);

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
    lastSavedStatus,
    setAutoRecordEnabled,
    saveNoteNow,
    flushPendingNote,
    flushAndStop: flushPendingNote,
  };
}
