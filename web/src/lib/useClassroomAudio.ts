"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  sendSignal,
  subscribeSignal,
}: UseClassroomAudioOptions): UseClassroomAudioResult {
  const isHi = lang === "hi";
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
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBoundElRef = useRef<HTMLAudioElement | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const trackedRemoteTrackRef = useRef<MediaStreamTrack | null>(null);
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
          setLastAudioError(message || "Audio playback failed.");
        }
      }
    },
    [getOrCreateAudioElement]
  );

  const unlockAudio = useCallback(async () => {
    setAudioError(null);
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
    const prev = trackedRemoteTrackRef.current;
    if (prev) {
      prev.onunmute = null;
      prev.onmute = null;
      prev.onended = null;
      trackedRemoteTrackRef.current = null;
    }
    setRemoteAudioActive(false);
    setRemoteTrackUnmuted(false);
  }, []);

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
        const stream =
          ev.streams?.[0] ??
          remoteStreamRef.current ??
          new MediaStream([ev.track]);
        if (ev.streams?.[0] == null && !stream.getTracks().includes(ev.track)) {
          stream.addTrack(ev.track);
        }
        const streamChanged = remoteStreamRef.current !== stream;
        remoteStreamRef.current = stream;
        if (streamChanged) {
          setRemoteAudioStream(stream);
        }

        const track = ev.track;
        if (trackedRemoteTrackRef.current && trackedRemoteTrackRef.current !== track) {
          trackedRemoteTrackRef.current.onunmute = null;
          trackedRemoteTrackRef.current.onmute = null;
          trackedRemoteTrackRef.current.onended = null;
        }
        trackedRemoteTrackRef.current = track;
        setRemoteAudioActive(track.readyState === "live" && track.enabled);
        setRemoteTrackUnmuted(!track.muted);
        track.onunmute = () => {
          setRemoteAudioActive(track.readyState === "live" && track.enabled);
          setRemoteTrackUnmuted(true);
          void bindAndPlayRemoteStream(stream, false);
        };
        track.onmute = () => {
          setRemoteTrackUnmuted(false);
        };
        track.onended = () => {
          setRemoteAudioActive(false);
          setRemoteTrackUnmuted(false);
        };

        void bindAndPlayRemoteStream(stream, true);
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === "closed" || state === "failed") {
          pcsRef.current.delete(peerId);
          pendingIceRef.current.delete(peerId);
          makingOfferRef.current.delete(peerId);
          if (state === "failed") {
            setLastAudioError(
              isHiRef.current
                ? "ऑडियो कनेक्शन टूट गया।"
                : "WebRTC audio connection failed."
            );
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
    [bindAndPlayRemoteStream, syncConnectionState]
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

  // Revoke student mic cleanly if teacher revokes permission
  useEffect(() => {
    if (role === "student" && !micAllowed && micOnRef.current) {
      stopLocalMic(true);
    }
  }, [role, micAllowed, stopLocalMic]);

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

