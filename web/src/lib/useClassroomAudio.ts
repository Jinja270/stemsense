"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playAlertClip } from "@/lib/alertAudio";
import type {
  ClientWsMessage,
  ParticipantInfo,
  RoomRole,
  ServerWsMessage,
} from "@/lib/classroomSync";
import type { LanguageCode } from "@/types/stemsense";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

interface UseClassroomAudioOptions {
  role: RoomRole | null;
  roomCode: string | null;
  myPeerId: string | null;
  participants: ParticipantInfo[];
  lang: LanguageCode;
  screenReaderMode?: boolean;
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
  lastAudioError: string | null;
  audioBlocked: boolean;
  remoteAudioActive: boolean;
  teacherSpeaking: boolean;
  connectionState: RTCPeerConnectionState | "idle";
  toggleMic: () => Promise<void>;
  unlockAudio: () => Promise<void>;
  setTeacherMutedLocally: (muted: boolean) => void;
  clearAudioError: () => void;
  remoteAudioRef: React.RefObject<HTMLAudioElement | null>;
}

function computeAggregateConnectionState(
  pcs: Map<string, RTCPeerConnection>
): RTCPeerConnectionState | "idle" {
  if (pcs.size === 0) return "idle";
  const states: RTCPeerConnectionState[] = [];
  pcs.forEach((pc) => states.push(pc.connectionState));
  if (states.includes("connected")) return "connected";
  if (states.includes("connecting")) return "connecting";
  if (states.includes("disconnected")) return "disconnected";
  if (states.includes("failed")) return "failed";
  if (states.every((s) => s === "closed")) return "closed";
  return "new";
}

function isAutoplayBlockedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name || "";
  const message = (err as { message?: string }).message || "";
  return (
    name === "NotAllowedError" ||
    /not allowed|user didn't interact|autoplay/i.test(message)
  );
}

export function useClassroomAudio({
  role,
  roomCode,
  myPeerId,
  participants,
  lang,
  screenReaderMode = false,
  sendSignal,
  subscribeSignal,
}: UseClassroomAudioOptions): UseClassroomAudioResult {
  const isHi = lang === "hi";
  const langRef = useRef(lang);
  const screenReaderModeRef = useRef(screenReaderMode);
  langRef.current = lang;
  screenReaderModeRef.current = screenReaderMode;
  const prevMicAllowedRef = useRef<boolean | null>(null);
  const prevAudioBlockedRef = useRef(false);
  const [micOn, setMicOn] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [teacherMutedLocally, setTeacherMutedLocally] = useState(false);
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [lastAudioError, setLastAudioError] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [remoteAudioActive, setRemoteAudioActive] = useState(false);
  const [remoteTrackUnmuted, setRemoteTrackUnmuted] = useState(false);
  const [connectionState, setConnectionState] = useState<RTCPeerConnectionState | "idle">("idle");

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Set<string>>(new Set());
  const signalChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const disconnectTimersRef = useRef<Map<string, number>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBoundElRef = useRef<HTMLAudioElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamsByPeerRef = useRef<Map<string, MediaStream>>(new Map());
  const remoteTracksByPeerRef = useRef<Map<string, MediaStreamTrack>>(new Map());
  const mixerCtxRef = useRef<AudioContext | null>(null);
  const mixerGainRef = useRef<GainNode | null>(null);
  const mixerCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const mixerDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mixerSourcesRef = useRef<Map<string, MediaStreamAudioSourceNode>>(new Map());
  const mixerSinkElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const analyserRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micOnRef = useRef(false);
  const roleRef = useRef<RoomRole | null>(role);
  const roomCodeRef = useRef<string | null>(roomCode);
  const participantsRef = useRef<ParticipantInfo[]>(participants);
  const mutedLocallyRef = useRef(teacherMutedLocally);
  const isHiRef = useRef(isHi);
  const sendSignalRef = useRef(sendSignal);

  roleRef.current = role;
  roomCodeRef.current = roomCode;
  participantsRef.current = participants;
  mutedLocallyRef.current = teacherMutedLocally;
  isHiRef.current = isHi;
  sendSignalRef.current = sendSignal;
  micOnRef.current = micOn;

  const myParticipant = participants.find((p) => p.peer_id === myPeerId);
  const micAllowed = role === "teacher" ? true : Boolean(myParticipant?.mic_allowed);
  const teacherParticipant = participants.find((p) => p.role === "teacher");
  const teacherSpeaking = Boolean(
    teacherParticipant?.speaking ||
      teacherParticipant?.mic_on ||
      (role === "student" && remoteAudioActive && remoteTrackUnmuted)
  );

  const syncConnectionState = useCallback(() => {
    setConnectionState(computeAggregateConnectionState(pcsRef.current));
  }, []);

  const getOrCreateAudioElement = useCallback((): HTMLAudioElement | null => {
    if (remoteAudioRef.current) {
      // If a fallback audio element was previously playing, detach it so there is no echo.
      if (fallbackAudioRef.current && fallbackAudioRef.current.srcObject) {
        try {
          fallbackAudioRef.current.pause();
          fallbackAudioRef.current.srcObject = null;
        } catch {
          // ignore
        }
      }
      return remoteAudioRef.current;
    }
    if (typeof document === "undefined") return null;
    if (!fallbackAudioRef.current) {
      const el = document.createElement("audio");
      el.autoplay = true;
      el.setAttribute("playsinline", "true");
      el.setAttribute("data-stemsense-classroom-audio", "fallback");
      el.className = "hidden";
      document.body.appendChild(el);
      fallbackAudioRef.current = el;
    }
    return fallbackAudioRef.current;
  }, []);

  const bindAndPlayRemoteStream = useCallback(
    async (stream: MediaStream | null, forcePlay = false) => {
      if (!stream) {
        if (activeBoundElRef.current) {
          try {
            activeBoundElRef.current.srcObject = null;
          } catch {
            // ignore
          }
          activeBoundElRef.current = null;
        }
        if (fallbackAudioRef.current) {
          try {
            fallbackAudioRef.current.pause();
            fallbackAudioRef.current.srcObject = null;
          } catch {
            // ignore
          }
        }
        return;
      }

      const el = getOrCreateAudioElement();
      if (!el) return;

      const elementChanged = activeBoundElRef.current !== el;
      const streamChanged = el.srcObject !== stream;
      if (streamChanged) {
        el.srcObject = stream;
      }
      activeBoundElRef.current = el;
      el.muted = mutedLocallyRef.current;
      el.volume = 1;

      if (!streamChanged && !elementChanged && !forcePlay && !el.paused) {
        return;
      }

      try {
        await el.play();
        setAudioBlocked(false);
        setLastAudioError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (isAutoplayBlockedError(err)) {
          setAudioBlocked(true);
          setLastAudioError(
            isHiRef.current
              ? "ब्राउज़र ने शिक्षक की आवाज़ रोकी है। सुनने के लिए \"ऑडियो चालू करें\" दबाएँ।"
              : "Browser blocked autoplay audio. Click \"Enable Audio\" to hear the teacher."
          );
        } else if ((err as { name?: string })?.name !== "AbortError") {
          const errMsg = message || "Audio playback failed.";
          setLastAudioError(errMsg);
          playAlertClip("audio_failed", langRef.current, {
            earcon: "error",
            srText: errMsg,
            screenReaderMode: screenReaderModeRef.current,
          });
        }
      }
    },
    [getOrCreateAudioElement]
  );

  const teardownMixer = useCallback(() => {
    mixerSourcesRef.current.forEach((src) => {
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    });
    mixerSourcesRef.current.clear();
    mixerSinkElsRef.current.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        // ignore
      }
    });
    mixerSinkElsRef.current.clear();
    if (mixerGainRef.current) {
      try {
        mixerGainRef.current.disconnect();
      } catch {
        // ignore
      }
      mixerGainRef.current = null;
    }
    if (mixerCompressorRef.current) {
      try {
        mixerCompressorRef.current.disconnect();
      } catch {
        // ignore
      }
      mixerCompressorRef.current = null;
    }
    if (mixerDestRef.current) {
      try {
        mixerDestRef.current.disconnect();
      } catch {
        // ignore
      }
      mixerDestRef.current = null;
    }
    if (mixerCtxRef.current) {
      try {
        void mixerCtxRef.current.close();
      } catch {
        // ignore
      }
      mixerCtxRef.current = null;
    }
  }, []);

  const syncRemoteTrackStatus = useCallback(() => {
    let anyActive = false;
    let anyUnmuted = false;
    remoteTracksByPeerRef.current.forEach((t) => {
      if (t.readyState === "live" && t.enabled) {
        anyActive = true;
        if (!t.muted) anyUnmuted = true;
      }
    });
    setRemoteAudioActive(anyActive);
    setRemoteTrackUnmuted(anyUnmuted);
  }, []);

  const syncPeerAudioMixer = useCallback(
    (forcePlay = false) => {
      const entries = Array.from(remoteStreamsByPeerRef.current.entries()).filter(([, stream]) =>
        stream.getAudioTracks().some((t) => t.readyState === "live")
      );

      if (entries.length === 0) {
        teardownMixer();
        remoteStreamRef.current = null;
        setRemoteAudioStream(null);
        void bindAndPlayRemoteStream(null, false);
        return;
      }

      if (entries.length === 1) {
        teardownMixer();
        const [, singleStream] = entries[0];
        const changed = remoteStreamRef.current !== singleStream;
        remoteStreamRef.current = singleStream;
        if (changed) {
          setRemoteAudioStream(singleStream);
        }
        void bindAndPlayRemoteStream(singleStream, forcePlay || changed);
        return;
      }

      // 2+ active peers: mix incoming tracks via Web Audio AudioContext.createMediaStreamDestination()
      const AudioCtx =
        typeof window !== "undefined"
          ? window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;

      if (!AudioCtx) {
        const [, fallbackStream] = entries[entries.length - 1];
        const changed = remoteStreamRef.current !== fallbackStream;
        remoteStreamRef.current = fallbackStream;
        if (changed) setRemoteAudioStream(fallbackStream);
        void bindAndPlayRemoteStream(fallbackStream, forcePlay || changed);
        return;
      }

      try {
        if (!mixerCtxRef.current || mixerCtxRef.current.state === "closed") {
          const newCtx = new AudioCtx();
          const newGain = newCtx.createGain();
          const newComp = newCtx.createDynamicsCompressor();
          newComp.threshold.value = -12;
          newComp.knee.value = 6;
          newComp.ratio.value = 20;
          newComp.attack.value = 0.001;
          newComp.release.value = 0.15;
          const newDest = newCtx.createMediaStreamDestination();
          newGain.connect(newComp);
          newComp.connect(newDest);
          mixerCtxRef.current = newCtx;
          mixerGainRef.current = newGain;
          mixerCompressorRef.current = newComp;
          mixerDestRef.current = newDest;
          mixerSourcesRef.current.clear();
        }
        const ctx = mixerCtxRef.current;
        const dest = mixerDestRef.current ?? ctx.createMediaStreamDestination();
        mixerDestRef.current = dest;
        if (!mixerGainRef.current || !mixerCompressorRef.current) {
          const newGain = ctx.createGain();
          const newComp = ctx.createDynamicsCompressor();
          newComp.threshold.value = -12;
          newComp.knee.value = 6;
          newComp.ratio.value = 20;
          newComp.attack.value = 0.001;
          newComp.release.value = 0.15;
          newGain.connect(newComp);
          newComp.connect(dest);
          mixerGainRef.current = newGain;
          mixerCompressorRef.current = newComp;
        }
        const mixGain = mixerGainRef.current;
        mixGain.gain.value = 0.85 / Math.sqrt(Math.max(1, entries.length));

        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {
            // Will resume on unlockAudio user gesture
          });
        }

        const activePeerIds = new Set(entries.map(([peerId]) => peerId));
        mixerSourcesRef.current.forEach((src, peerId) => {
          if (!activePeerIds.has(peerId)) {
            try {
              src.disconnect();
            } catch {
              // ignore
            }
            mixerSourcesRef.current.delete(peerId);
          }
        });
        mixerSinkElsRef.current.forEach((el, peerId) => {
          if (!activePeerIds.has(peerId)) {
            try {
              el.pause();
              el.srcObject = null;
              el.remove();
            } catch {
              // ignore
            }
            mixerSinkElsRef.current.delete(peerId);
          }
        });

        for (const [peerId, peerStream] of entries) {
          // Attach raw peerStream to a hidden muted <audio muted playsInline> sink so
          // Chromium keeps pulling WebRTC frames through the WebAudio graph instead of
          // outputting silence when mixing 2+ speakers.
          if (typeof document !== "undefined") {
            let sink = mixerSinkElsRef.current.get(peerId);
            let needsPlay = false;
            if (!sink) {
              sink = document.createElement("audio");
              sink.muted = true;
              sink.autoplay = true;
              sink.setAttribute("muted", "true");
              sink.setAttribute("playsinline", "true");
              sink.setAttribute("data-stemsense-mixer-sink", peerId);
              sink.className = "hidden";
              document.body.appendChild(sink);
              mixerSinkElsRef.current.set(peerId, sink);
              needsPlay = true;
            }
            sink.muted = true;
            if (sink.srcObject !== peerStream) {
              sink.srcObject = peerStream;
              needsPlay = true;
            }
            if (needsPlay || sink.paused) {
              void sink.play().catch((err) => {
                if (isAutoplayBlockedError(err)) {
                  setAudioBlocked(true);
                  setLastAudioError(
                    isHiRef.current
                      ? "ब्राउज़र ने शिक्षक की आवाज़ रोकी है। सुनने के लिए \"ऑडियो चालू करें\" दबाएँ।"
                      : "Browser blocked autoplay audio. Click \"Enable Audio\" to hear the teacher."
                  );
                } else if ((err as { name?: string })?.name !== "AbortError") {
                  const errMsg = err instanceof Error ? err.message : "Audio mixer playback failed.";
                  setLastAudioError(errMsg);
                }
              });
            }
          }

          const existingSrc = mixerSourcesRef.current.get(peerId);
          if (existingSrc && existingSrc.mediaStream === peerStream) {
            continue;
          }
          if (existingSrc) {
            try {
              existingSrc.disconnect();
            } catch {
              // ignore
            }
            mixerSourcesRef.current.delete(peerId);
          }
          const src = ctx.createMediaStreamSource(peerStream);
          src.connect(mixGain);
          mixerSourcesRef.current.set(peerId, src);
        }

        const mixedStream = dest.stream;
        const changed = remoteStreamRef.current !== mixedStream;
        remoteStreamRef.current = mixedStream;
        if (changed) setRemoteAudioStream(mixedStream);
        void bindAndPlayRemoteStream(mixedStream, forcePlay || changed);
      } catch {
        teardownMixer();
        const [, fallbackStream] = entries[entries.length - 1];
        const changed = remoteStreamRef.current !== fallbackStream;
        remoteStreamRef.current = fallbackStream;
        if (changed) setRemoteAudioStream(fallbackStream);
        void bindAndPlayRemoteStream(fallbackStream, forcePlay || changed);
      }
    },
    [bindAndPlayRemoteStream, teardownMixer]
  );

  const removePeerRemoteAudio = useCallback(
    (peerId: string) => {
      const src = mixerSourcesRef.current.get(peerId);
      if (src) {
        try {
          src.disconnect();
        } catch {
          // ignore
        }
        mixerSourcesRef.current.delete(peerId);
      }
      const sink = mixerSinkElsRef.current.get(peerId);
      if (sink) {
        try {
          sink.pause();
          sink.srcObject = null;
          sink.remove();
        } catch {
          // ignore
        }
        mixerSinkElsRef.current.delete(peerId);
      }
      const prevTrack = remoteTracksByPeerRef.current.get(peerId);
      if (prevTrack) {
        prevTrack.onunmute = null;
        prevTrack.onmute = null;
        prevTrack.onended = null;
        remoteTracksByPeerRef.current.delete(peerId);
      }
      if (remoteStreamsByPeerRef.current.delete(peerId)) {
        syncRemoteTrackStatus();
        syncPeerAudioMixer(false);
      } else if (prevTrack) {
        syncRemoteTrackStatus();
      }
    },
    [syncPeerAudioMixer, syncRemoteTrackStatus]
  );

  const unlockAudio = useCallback(async () => {
    setAudioError(null);
    if (mixerCtxRef.current && mixerCtxRef.current.state === "suspended") {
      try {
        await mixerCtxRef.current.resume();
      } catch (err) {
        if (isAutoplayBlockedError(err) || mixerCtxRef.current.state === "suspended") {
          const blockedMsg = isHiRef.current
            ? "ब्राउज़र ने ऑडियो संदर्भ को रोका है। कृपया पुनः \"ऑडियो चालू करें\" दबाएँ।"
            : "Browser blocked audio context resume. Please click \"Enable Audio\" again.";
          setAudioBlocked(true);
          setLastAudioError(blockedMsg);
          return;
        }
      }
      if (mixerCtxRef.current.state === "suspended") {
        const blockedMsg = isHiRef.current
          ? "ब्राउज़र ने ऑडियो संदर्भ को रोका है। कृपया पुनः \"ऑडियो चालू करें\" दबाएँ।"
          : "Browser blocked audio context resume. Please click \"Enable Audio\" again.";
        setAudioBlocked(true);
        setLastAudioError(blockedMsg);
        return;
      }
    }
    const stream = remoteStreamRef.current;
    if (!stream) {
      // Prime the audio element inside the user gesture so future remote tracks play freely.
      const el = getOrCreateAudioElement();
      if (el) {
        el.muted = mutedLocallyRef.current;
        el.volume = 1;
        try {
          await el.play();
        } catch {
          // Empty srcObject may reject with NotSupportedError; that is expected until a track arrives.
        }
      }
      setAudioBlocked(false);
      setLastAudioError(null);
      return;
    }
    await bindAndPlayRemoteStream(stream, true);
  }, [bindAndPlayRemoteStream, getOrCreateAudioElement]);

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

  const startMeter = useCallback(
    (stream: MediaStream) => {
      stopMeter();
      if (typeof window === "undefined") return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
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
    },
    [stopMeter]
  );

  const detachTrackedRemoteTrack = useCallback(() => {
    remoteTracksByPeerRef.current.forEach((track) => {
      track.onunmute = null;
      track.onmute = null;
      track.onended = null;
    });
    remoteTracksByPeerRef.current.clear();
    remoteStreamsByPeerRef.current.clear();
    teardownMixer();
    setRemoteAudioActive(false);
    setRemoteTrackUnmuted(false);
  }, [teardownMixer]);

  const closeAllConnections = useCallback(() => {
    pcsRef.current.forEach((pc) => {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // ignore
      }
    });
    pcsRef.current.clear();
    disconnectTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    disconnectTimersRef.current.clear();
    pendingIceRef.current.clear();
    makingOfferRef.current.clear();
    signalChainRef.current.clear();
    detachTrackedRemoteTrack();
    remoteStreamRef.current = null;
    setConnectionState("idle");
    setAudioBlocked(false);
  }, [detachTrackedRemoteTrack]);

  const stopLocalMic = useCallback(
    (notifyServer = true) => {
      const wasOn = micOnRef.current || Boolean(localStreamRef.current);
      stopMeter();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => {
          t.enabled = false;
          t.stop();
        });
        localStreamRef.current = null;
      }
      // Clear ended tracks from active senders so a subsequent unmute cleanly calls replaceTrack().
      pcsRef.current.forEach((pc) => {
        try {
          pc.getSenders().forEach((sender) => {
            if (sender.track && sender.track.kind === "audio") {
              void sender.replaceTrack(null).catch(() => {
                // ignore transient replaceTrack failure
              });
            }
          });
        } catch {
          // ignore
        }
      });
      setMicOn(false);
      micOnRef.current = false;
      if (notifyServer && wasOn && roleRef.current && roomCodeRef.current) {
        sendSignalRef.current({ type: "audio_state", mic_on: false, speaking: false });
      }
    },
    [stopMeter]
  );

  const attachLocalStreamToPeer = useCallback(
    async (pc: RTCPeerConnection, stream: MediaStream): Promise<boolean> => {
      const track = stream.getAudioTracks()[0];
      if (!track) return false;
      track.enabled = true;

      let needsRenegotiation = false;
      const transceivers = pc.getTransceivers?.() ?? [];
      const audioTransceiver = transceivers.find(
        (tr) =>
          tr.sender?.track?.kind === "audio" ||
          tr.receiver?.track?.kind === "audio"
      );

      if (audioTransceiver) {
        if (audioTransceiver.sender.track !== track) {
          await audioTransceiver.sender.replaceTrack(track);
        }
        if (audioTransceiver.direction === "recvonly") {
          audioTransceiver.direction = "sendrecv";
          needsRenegotiation = true;
        } else if (audioTransceiver.direction === "inactive") {
          audioTransceiver.direction = "sendonly";
          needsRenegotiation = true;
        } else if (pc.signalingState === "stable" && !pc.currentLocalDescription) {
          needsRenegotiation = true;
        } else if (
          pc.signalingState === "stable" &&
          audioTransceiver.currentDirection !== "sendrecv" &&
          audioTransceiver.currentDirection !== "sendonly"
        ) {
          needsRenegotiation = true;
        }
      } else {
        const existingAudioSender = pc
          .getSenders()
          .find((s) => s.track?.kind === "audio");
        if (existingAudioSender) {
          if (existingAudioSender.track !== track) {
            await existingAudioSender.replaceTrack(track);
          }
          if (!pc.currentLocalDescription) {
            needsRenegotiation = true;
          }
        } else {
          pc.addTrack(track, stream);
          needsRenegotiation = true;
        }
      }
      return needsRenegotiation;
    },
    []
  );

  const drainPendingIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(peerId);
    if (!queued || queued.length === 0 || !pc.remoteDescription) return;
    pendingIceRef.current.delete(peerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        // Ignore stale candidates after renegotiation/close.
        if ((err as { name?: string })?.name !== "OperationError") {
          setLastAudioError(err instanceof Error ? err.message : String(err));
        }
      }
    }
  }, []);

  const enqueueForPeer = useCallback((peerId: string, task: () => Promise<void>) => {
    const prev = signalChainRef.current.get(peerId) ?? Promise.resolve();
    const next = prev.then(task, task).catch((err) => {
      setLastAudioError(err instanceof Error ? err.message : String(err));
    });
    signalChainRef.current.set(peerId, next);
    return next;
  }, []);

  const sendOfferToPeer = useCallback(
    async (peerId: string, pc: RTCPeerConnection) => {
      if (makingOfferRef.current.has(peerId)) return;
      makingOfferRef.current.add(peerId);
      try {
        const offer = await pc.createOffer();
        if (pc.signalingState !== "stable" && pc.signalingState !== "have-local-offer") {
          return;
        }
        await pc.setLocalDescription(offer);
        const desc = pc.localDescription ?? offer;
        const sent = sendSignalRef.current({
          type: "rtc_offer",
          target_peer_id: peerId,
          sdp: { type: desc.type, sdp: desc.sdp },
        });
        if (!sent) {
          setLastAudioError(
            isHiRef.current
              ? "ऑडियो सिग्नल भेजा नहीं जा सका (कनेक्शन लाइव नहीं है)।"
              : "Could not send audio offer (room socket not connected)."
          );
        }
      } catch (err) {
        setLastAudioError(
          err instanceof Error ? err.message : "Failed to create WebRTC offer."
        );
      } finally {
        makingOfferRef.current.delete(peerId);
      }
    },
    []
  );

  const createAndSendOffer = useCallback(
    (peerId: string, pc: RTCPeerConnection): Promise<void> =>
      enqueueForPeer(peerId, async () => {
        if (pc.connectionState === "closed") return;
        await sendOfferToPeer(peerId, pc);
      }),
    [enqueueForPeer, sendOfferToPeer]
  );

  const getOrCreatePeer = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing && existing.connectionState !== "closed") return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcsRef.current.set(peerId, pc);
      syncConnectionState();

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
        if (ev.track.kind !== "audio") return;
        const track = ev.track;
        const existingPeerStream = remoteStreamsByPeerRef.current.get(peerId);
        let peerStream: MediaStream;
        if (ev.streams?.[0]) {
          peerStream = ev.streams[0];
        } else if (existingPeerStream) {
          peerStream = existingPeerStream;
          if (!peerStream.getTracks().includes(track)) {
            peerStream.addTrack(track);
          }
        } else {
          peerStream = new MediaStream([track]);
        }

        const prevTrack = remoteTracksByPeerRef.current.get(peerId);
        if (prevTrack && prevTrack !== track) {
          prevTrack.onunmute = null;
          prevTrack.onmute = null;
          prevTrack.onended = null;
        }
        remoteStreamsByPeerRef.current.set(peerId, peerStream);
        remoteTracksByPeerRef.current.set(peerId, track);

        track.onunmute = () => {
          syncRemoteTrackStatus();
          syncPeerAudioMixer(false);
        };
        track.onmute = () => {
          syncRemoteTrackStatus();
        };
        track.onended = () => {
          if (remoteTracksByPeerRef.current.get(peerId) === track) {
            removePeerRemoteAudio(peerId);
          }
        };

        syncRemoteTrackStatus();
        syncPeerAudioMixer(true);
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        const existingTimer = disconnectTimersRef.current.get(peerId);
        if (state === "disconnected") {
          if (existingTimer === undefined && typeof window !== "undefined") {
            const timerId = window.setTimeout(() => {
              disconnectTimersRef.current.delete(peerId);
              const currentPc = pcsRef.current.get(peerId);
              if (currentPc === pc && currentPc.connectionState === "disconnected") {
                playAlertClip("ws_disconnected", langRef.current, {
                  earcon: "reconnect",
                  screenReaderMode: screenReaderModeRef.current,
                });
              }
            }, 2000);
            disconnectTimersRef.current.set(peerId, timerId);
          }
        } else if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
          disconnectTimersRef.current.delete(peerId);
        }
        if (state === "closed" || state === "failed") {
          pcsRef.current.delete(peerId);
          pendingIceRef.current.delete(peerId);
          makingOfferRef.current.delete(peerId);
          signalChainRef.current.delete(peerId);
          removePeerRemoteAudio(peerId);
          if (state === "failed") {
            const msg = isHiRef.current
              ? "ऑडियो कनेक्शन टूट गया।"
              : "WebRTC audio connection failed.";
            setLastAudioError(msg);
            playAlertClip("audio_failed", langRef.current, {
              earcon: "error",
              srText: msg,
              screenReaderMode: screenReaderModeRef.current,
            });
          }
        }
        syncConnectionState();
      };

      if (localStreamRef.current) {
        const audioTrack = localStreamRef.current.getAudioTracks()[0];
        if (audioTrack && audioTrack.readyState === "live") {
          audioTrack.enabled = true;
          pc.addTrack(audioTrack, localStreamRef.current);
        }
      }

      return pc;
    },
    [removePeerRemoteAudio, syncConnectionState, syncPeerAudioMixer, syncRemoteTrackStatus]
  );

  // Sync mute state on remote <audio> element
  useEffect(() => {
    const el = remoteAudioRef.current ?? fallbackAudioRef.current;
    if (el) {
      el.muted = teacherMutedLocally;
      el.volume = 1;
    }
  }, [teacherMutedLocally]);

  // Re-bind remoteAudioStream when it changes or when screen navigation remounts <audio>
  useEffect(() => {
    if (!remoteAudioStream) return;
    void bindAndPlayRemoteStream(remoteAudioStream, false);
  }, [remoteAudioStream, bindAndPlayRemoteStream]);

  useEffect(() => {
    if (!remoteStreamRef.current) return;
    const targetEl = remoteAudioRef.current;
    if (targetEl && (activeBoundElRef.current !== targetEl || targetEl.srcObject !== remoteStreamRef.current)) {
      void bindAndPlayRemoteStream(remoteStreamRef.current, false);
    }
  });

  // Auto-retry playback on next user gesture whenever autoplay was blocked
  useEffect(() => {
    if (!audioBlocked || typeof window === "undefined") return;
    const onGesture = () => {
      void unlockAudio();
    };
    window.addEventListener("pointerdown", onGesture, { once: true });
    window.addEventListener("keydown", onGesture, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, [audioBlocked, unlockAudio]);

  // Subscribe to WebRTC signaling messages without reconnecting WS
  useEffect(() => {
    if (!roomCode) {
      subscribeSignal(null);
      return;
    }

    const handleSignal = async (msg: ServerWsMessage) => {
      if (msg.type === "rtc_offer") {
        const peerId = msg.from_peer_id;
        enqueueForPeer(peerId, async () => {
          const pc = getOrCreatePeer(peerId);
          const isPolite = roleRef.current === "student";
          const offerCollision =
            makingOfferRef.current.has(peerId) || pc.signalingState !== "stable";

          if (offerCollision) {
            if (!isPolite) {
              // Impolite teacher wins glare collisions; student will roll back and answer.
              return;
            }
            try {
              await pc.setLocalDescription({ type: "rollback" });
            } catch {
              // proceed if browser already reset signaling state
            }
          }

          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await drainPendingIce(peerId, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          const desc = pc.localDescription ?? answer;
          sendSignalRef.current({
            type: "rtc_answer",
            target_peer_id: peerId,
            sdp: { type: desc.type, sdp: desc.sdp },
          });
        });
      } else if (msg.type === "rtc_answer") {
        const peerId = msg.from_peer_id;
        enqueueForPeer(peerId, async () => {
          const pc = pcsRef.current.get(peerId);
          if (!pc) return;
          if (pc.signalingState !== "have-local-offer") return;
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await drainPendingIce(peerId, pc);
        });
      } else if (msg.type === "rtc_ice" && msg.candidate) {
        const peerId = msg.from_peer_id;
        enqueueForPeer(peerId, async () => {
          const pc = pcsRef.current.get(peerId);
          if (!pc || !pc.remoteDescription) {
            const list = pendingIceRef.current.get(peerId) ?? [];
            list.push(msg.candidate);
            pendingIceRef.current.set(peerId, list);
            return;
          }
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch (err) {
            if ((err as { name?: string })?.name !== "OperationError") {
              setLastAudioError(err instanceof Error ? err.message : String(err));
            }
          }
        });
      }
    };

    subscribeSignal((msg) => {
      void handleSignal(msg);
    });
    return () => subscribeSignal(null);
  }, [roomCode, getOrCreatePeer, drainPendingIce, enqueueForPeer, subscribeSignal]);

  // Teacher auto-offers (or renegotiates) to students while mic is active
  useEffect(() => {
    if (role !== "teacher" || !micOn || !localStreamRef.current) return;
    const localStream = localStreamRef.current;
    const liveTrack = localStream.getAudioTracks()[0];
    if (!liveTrack || liveTrack.readyState !== "live") return;

    const students = participants.filter((p) => p.role === "student");
    students.forEach((stu) => {
      const existing = pcsRef.current.get(stu.peer_id);
      if (!existing || existing.connectionState === "closed") {
        const pc = getOrCreatePeer(stu.peer_id);
        void createAndSendOffer(stu.peer_id, pc);
        return;
      }
      const hasLiveSender = existing
        .getSenders()
        .some((s) => s.track && s.track.kind === "audio" && s.track.readyState === "live");
      if (!hasLiveSender && existing.signalingState === "stable") {
        void enqueueForPeer(stu.peer_id, async () => {
          const needsRenegotiation = await attachLocalStreamToPeer(existing, localStream);
          if (needsRenegotiation || !existing.currentLocalDescription) {
            await sendOfferToPeer(stu.peer_id, existing);
          }
        });
      }
    });
  }, [
    role,
    micOn,
    participants,
    getOrCreatePeer,
    attachLocalStreamToPeer,
    sendOfferToPeer,
    createAndSendOffer,
    enqueueForPeer,
  ]);

  // #2: Revoke student mic cleanly if teacher revokes permission & alert student
  useEffect(() => {
    if (role !== "student" || !roomCode) {
      prevMicAllowedRef.current = null;
      return;
    }
    const prev = prevMicAllowedRef.current;
    prevMicAllowedRef.current = micAllowed;
    if (prev === true && !micAllowed) {
      playAlertClip("mic_revoked", langRef.current, {
        earcon: "error",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
    if (!micAllowed && micOnRef.current) {
      stopLocalMic(true);
    }
  }, [role, roomCode, micAllowed, stopLocalMic]);

  // #3: Alert student when browser autoplay blocks incoming teacher audio
  useEffect(() => {
    const prev = prevAudioBlockedRef.current;
    prevAudioBlockedRef.current = audioBlocked;
    if (!prev && audioBlocked) {
      playAlertClip("audio_blocked", langRef.current, {
        earcon: "error",
        screenReaderMode: screenReaderModeRef.current,
      });
    }
  }, [audioBlocked]);

  // Cleanup on room change / exit / unmount
  useEffect(() => {
    return () => {
      stopLocalMic(false);
      closeAllConnections();
      setRemoteAudioStream(null);
      if (fallbackAudioRef.current) {
        try {
          fallbackAudioRef.current.pause();
          fallbackAudioRef.current.srcObject = null;
          fallbackAudioRef.current.remove();
        } catch {
          // ignore
        }
        fallbackAudioRef.current = null;
      }
      activeBoundElRef.current = null;
    };
  }, [roomCode, stopLocalMic, closeAllConnections]);

  const toggleMic = useCallback(async () => {
    setAudioError(null);
    setLastAudioError(null);
    if (micOnRef.current) {
      stopLocalMic(true);
      return;
    }
    if (roleRef.current === "student" && !micAllowed) {
      const msg = isHi
        ? "बोलने के लिए पहले हाथ उठाएँ और शिक्षक से माइक की अनुमति लें।"
        : "Raise your hand and wait for the teacher to allow your microphone.";
      setAudioError(msg);
      setLastAudioError(msg);
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const msg = isHi
        ? "इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है।"
        : "Microphone access is unavailable in this browser.";
      setAudioError(msg);
      setLastAudioError(msg);
      playAlertClip("mic_blocked", langRef.current, {
        earcon: "error",
        srText: msg,
        screenReaderMode: screenReaderModeRef.current,
      });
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
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      localStreamRef.current = stream;
      setMicOn(true);
      micOnRef.current = true;
      startMeter(stream);
      sendSignalRef.current({ type: "audio_state", mic_on: true, speaking: true });

      const currentParticipants = participantsRef.current;
      const targets =
        roleRef.current === "teacher"
          ? currentParticipants.filter((p) => p.role === "student")
          : currentParticipants.filter((p) => p.role === "teacher");

      for (const peer of targets) {
        const hadPc = pcsRef.current.has(peer.peer_id);
        const pc = getOrCreatePeer(peer.peer_id);
        await enqueueForPeer(peer.peer_id, async () => {
          if (hadPc) {
            await attachLocalStreamToPeer(pc, stream);
          }
          // Always renegotiate when re-enabling mic on an existing peer so direction/SDP stays synced.
          await sendOfferToPeer(peer.peer_id, pc);
        });
      }
    } catch (err) {
      const msg = isHi
        ? "माइक्रोफ़ोन अनुमति अस्वीकृत हुई या डिवाइस नहीं मिला।"
        : "Microphone permission was denied or no microphone was found.";
      setAudioError(msg);
      setLastAudioError(err instanceof Error ? `${msg} (${err.name})` : msg);
      playAlertClip("mic_blocked", langRef.current, {
        earcon: "error",
        srText: msg,
        screenReaderMode: screenReaderModeRef.current,
      });
    }
  }, [
    micAllowed,
    isHi,
    getOrCreatePeer,
    attachLocalStreamToPeer,
    sendOfferToPeer,
    enqueueForPeer,
    startMeter,
    stopLocalMic,
  ]);

  return {
    micOn,
    micAllowed,
    audioLevel,
    teacherMutedLocally,
    remoteAudioStream,
    audioError,
    lastAudioError,
    audioBlocked,
    remoteAudioActive,
    teacherSpeaking,
    connectionState,
    toggleMic,
    unlockAudio,
    setTeacherMutedLocally,
    clearAudioError: () => {
      setAudioError(null);
      setLastAudioError(null);
    },
    remoteAudioRef,
  };
}

