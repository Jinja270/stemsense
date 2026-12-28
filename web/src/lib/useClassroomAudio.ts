"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ClientWsMessage,
  ParticipantInfo,
  RoomRole,
  ServerWsMessage,
} from "@/lib/classroomSync";
import type { LanguageCode } from "@/types/stemsense";

const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

interface UseClassroomAudioOptions {
  role: RoomRole | null;
  roomCode: string | null;
  myPeerId: string | null;
  participants: ParticipantInfo[];
  lang: LanguageCode;
  sendSignal: (msg: ClientWsMessage) => boolean;
  subscribeSignal: (fn: ((msg: ServerWsMessage) => void) | null) => void;
}

export interface UseClassroomAudioResult {
  micOn: boolean;
  micAllowed: boolean;
  audioLevel: number;
  teacherMutedLocally: boolean;
  remoteAudioStream: MediaStream | null;
  audioError: string | null;
  toggleMic: () => Promise<void>;
  setTeacherMutedLocally: (muted: boolean) => void;
  clearAudioError: () => void;
  remoteAudioRef: React.RefObject<HTMLAudioElement | null>;
}

export function useClassroomAudio({
  role,
  roomCode,
  myPeerId,
  participants,
  lang,
  sendSignal,
  subscribeSignal,
}: UseClassroomAudioOptions): UseClassroomAudioResult {
  const isHi = lang === "hi";
  const [micOn, setMicOn] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [teacherMutedLocally, setTeacherMutedLocally] = useState(false);
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micOnRef = useRef(false);
  const roleRef = useRef<RoomRole | null>(role);
  const sendSignalRef = useRef(sendSignal);

  roleRef.current = role;
  sendSignalRef.current = sendSignal;
  micOnRef.current = micOn;

  const myParticipant = participants.find((p) => p.peer_id === myPeerId);
  const micAllowed = role === "teacher" ? true : Boolean(myParticipant?.mic_allowed);

  const stopMeter = useCallback(() => {
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startMeter = useCallback((stream: MediaStream) => {
    stopMeter();
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const norm = Math.min(1, sum / (data.length * 140));
        setAudioLevel(norm);
        analyserRafRef.current = window.requestAnimationFrame(tick);
      };
      analyserRafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // ignore analyser errors
    }
  }, [stopMeter]);

  const closeAllConnections = useCallback(() => {
    pcsRef.current.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // ignore
      }
    });
    pcsRef.current.clear();
  }, []);

  const stopLocalMic = useCallback(() => {
    stopMeter();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setMicOn(false);
    micOnRef.current = false;
    if (roleRef.current) {
      sendSignalRef.current({ type: "audio_state", mic_on: false, speaking: false });
    }
  }, [stopMeter]);

  const getOrCreatePeer = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcsRef.current.set(peerId, pc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendSignalRef.current({
            type: "rtc_ice",
            target_peer_id: peerId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams?.[0] ?? new MediaStream([ev.track]);
        setRemoteAudioStream(stream);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          void remoteAudioRef.current.play().catch(() => {
            // Autoplay blocked until user gesture
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "closed" || pc.connectionState === "failed") {
          pcsRef.current.delete(peerId);
        }
      };

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      return pc;
    },
    []
  );

  // Sync mute state on remote <audio> element
  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = teacherMutedLocally;
    }
  }, [teacherMutedLocally]);

  // Subscribe to WebRTC signaling messages without reconnecting WS
  useEffect(() => {
    if (!roomCode) {
      subscribeSignal(null);
      return;
    }
    const handleSignal = async (msg: ServerWsMessage) => {
      try {
        if (msg.type === "rtc_offer") {
          const pc = getOrCreatePeer(msg.from_peer_id);
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSignalRef.current({
            type: "rtc_answer",
            target_peer_id: msg.from_peer_id,
            sdp: answer,
          });
        } else if (msg.type === "rtc_answer") {
          const pc = pcsRef.current.get(msg.from_peer_id);
          if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          }
        } else if (msg.type === "rtc_ice" && msg.candidate) {
          const pc = pcsRef.current.get(msg.from_peer_id);
          if (pc) {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          }
        }
      } catch {
        // Non-fatal signaling glitch
      }
    };

    subscribeSignal((msg) => {
      void handleSignal(msg);
    });
    return () => subscribeSignal(null);
  }, [roomCode, getOrCreatePeer, subscribeSignal]);

  // Teacher auto-offers to newly joined students while mic is active
  useEffect(() => {
    if (role !== "teacher" || !micOn || !localStreamRef.current) return;
    const students = participants.filter((p) => p.role === "student");
    students.forEach((stu) => {
      if (!pcsRef.current.has(stu.peer_id)) {
        const pc = getOrCreatePeer(stu.peer_id);
        void pc
          .createOffer()
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => {
            sendSignalRef.current({
              type: "rtc_offer",
              target_peer_id: stu.peer_id,
              sdp: offer,
            });
          })
          .catch(() => {
            // ignore offer error for transient peer
          });
      }
    });
  }, [role, micOn, participants, getOrCreatePeer]);

  // Revoke student mic cleanly if teacher revokes permission
  useEffect(() => {
    if (role === "student" && !micAllowed && micOnRef.current) {
      stopLocalMic();
    }
  }, [role, micAllowed, stopLocalMic]);

  // Cleanup on room exit / unmount
  useEffect(() => {
    return () => {
      stopLocalMic();
      closeAllConnections();
      setRemoteAudioStream(null);
    };
  }, [roomCode, stopLocalMic, closeAllConnections]);

  const toggleMic = useCallback(async () => {
    setAudioError(null);
    if (micOnRef.current) {
      stopLocalMic();
      return;
    }
    if (roleRef.current === "student" && !micAllowed) {
      setAudioError(
        isHi
          ? "बोलने के लिए पहले हाथ उठाएँ और शिक्षक से माइक की अनुमति लें।"
          : "Raise your hand and wait for the teacher to allow your microphone."
      );
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setAudioError(
        isHi
          ? "इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है।"
          : "Microphone access is unavailable in this browser."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      setMicOn(true);
      micOnRef.current = true;
      startMeter(stream);
      sendSignalRef.current({ type: "audio_state", mic_on: true, speaking: true });

      // Offer to relevant peers
      const targets =
        roleRef.current === "teacher"
          ? participants.filter((p) => p.role === "student")
          : participants.filter((p) => p.role === "teacher");
      for (const peer of targets) {
        const pc = getOrCreatePeer(peer.peer_id);
        const alreadyHas = pc.getSenders().some((s) => s.track?.kind === "audio");
        if (!alreadyHas) {
          stream.getTracks().forEach((t) => pc.addTrack(t, stream));
        }
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendSignalRef.current({
            type: "rtc_offer",
            target_peer_id: peer.peer_id,
            sdp: offer,
          });
        } catch {
          // continue offering to remaining peers
        }
      }
    } catch {
      setAudioError(
        isHi
          ? "माइक्रोफ़ोन अनुमति अस्वीकृत हुई या डिवाइस नहीं मिला।"
          : "Microphone permission was denied or no microphone was found."
      );
    }
  }, [micAllowed, isHi, participants, getOrCreatePeer, startMeter, stopLocalMic]);

  return {
    micOn,
    micAllowed,
    audioLevel,
    teacherMutedLocally,
    remoteAudioStream,
    audioError,
    toggleMic,
    setTeacherMutedLocally,
    clearAudioError: () => setAudioError(null),
    remoteAudioRef,
  };
}
