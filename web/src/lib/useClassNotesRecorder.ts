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

export interface UseClassNotesRecorderResult {
  autoRecordEnabled: boolean;
  isRecording: boolean;
  isSaving: boolean;
  lastSavedStatus: string;
  setAutoRecordEnabled: (next: boolean) => void;
  saveNoteNow: () => Promise<void>;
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
  const [autoRecordEnabled, setAutoRecordEnabled] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedStatus, setLastSavedStatus] = useState("");

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const prevSectionRef = useRef<{ blockId: string | null; title: string | null }>({
    blockId: activeBlockId,
    title: activeSectionTitle,
  });

  const flushChunk = useCallback(
    async (audioBlob: Blob | null, sectionTitle: string | null, blockId: string | null) => {
      if (!textbookContext.trim() && !audioBlob) return;
      setIsSaving(true);
      try {
        const label = sectionTitle || docTitle || (isHi ? "कक्षा नोट" : "Class Section");
        await generateStudyNote(
          {
            class_id: classId,
            session_id: sessionId,
            doc_id: docId,
            doc_title: docTitle,
            page_number: pageNumber,
            block_id: blockId,
            section_title: label,
            textbook_context: textbookContext,
            transcript_text: audioBlob ? "" : textbookContext.slice(0, 800),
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
    [classId, sessionId, docId, docTitle, pageNumber, textbookContext, lang, isHi, serverBaseUrl]
  );

  const stopRecorderAndCollect = useCallback((): Promise<Blob | null> => {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const collected = [...chunksRef.current];
      chunksRef.current = [];
      rec.onstop = () => {
        setIsRecording(false);
        recorderRef.current = null;
        if (collected.length > 0) {
          resolve(new Blob(collected, { type: rec.mimeType || "audio/webm" }));
        } else {
          resolve(null);
        }
      };
      try {
        rec.stop();
      } catch {
        setIsRecording(false);
        recorderRef.current = null;
        resolve(null);
      }
    });
  }, []);

  const startRecorder = useCallback(() => {
    if (!enabledInRoom || !autoRecordEnabled || !remoteAudioStream) return;
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return;
    if (recorderRef.current && recorderRef.current.state !== "inactive") return;

    try {
      const rec = new MediaRecorder(remoteAudioStream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.start(1000);
      recorderRef.current = rec;
      setIsRecording(true);
    } catch {
      setIsRecording(false);
    }
  }, [enabledInRoom, autoRecordEnabled, remoteAudioStream]);

  // Start/stop recorder when toggle or stream changes
  useEffect(() => {
    if (enabledInRoom && autoRecordEnabled && remoteAudioStream) {
      startRecorder();
    } else if (!autoRecordEnabled || !enabledInRoom) {
      void stopRecorderAndCollect();
    }
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [enabledInRoom, autoRecordEnabled, remoteAudioStream, startRecorder, stopRecorderAndCollect]);

  // Section-anchored chunk flush on active section change
  useEffect(() => {
    const prev = prevSectionRef.current;
    if (prev.blockId !== activeBlockId || prev.title !== activeSectionTitle) {
      if (enabledInRoom && autoRecordEnabled && (prev.blockId || prev.title)) {
        void stopRecorderAndCollect().then(async (blob) => {
          await flushChunk(blob, prev.title, prev.blockId);
          startRecorder();
        });
      }
      prevSectionRef.current = { blockId: activeBlockId, title: activeSectionTitle };
    }
  }, [activeBlockId, activeSectionTitle, enabledInRoom, autoRecordEnabled, stopRecorderAndCollect, flushChunk, startRecorder]);

  const saveNoteNow = useCallback(async () => {
    const blob = await stopRecorderAndCollect();
    await flushChunk(blob, activeSectionTitle, activeBlockId);
    if (enabledInRoom && autoRecordEnabled && remoteAudioStream) {
      startRecorder();
    }
  }, [stopRecorderAndCollect, flushChunk, activeSectionTitle, activeBlockId, enabledInRoom, autoRecordEnabled, remoteAudioStream, startRecorder]);

  return {
    autoRecordEnabled,
    isRecording,
    isSaving,
    lastSavedStatus,
    setAutoRecordEnabled,
    saveNoteNow,
  };
}
