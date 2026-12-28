import { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  Room,
  RoomEvent,
  Track,
  createLocalTracks,
  type LocalTrack,
  type RemoteTrack,
} from 'livekit-client';
import {
  acceptDirectCall,
  endDirectCall,
  rejectDirectCall,
} from '../api/client';
import { IconPhone, IconVideo } from './Icons';

export interface ActiveDirectCall {
  callId: string;
  mode: 'outgoing' | 'incoming' | 'connected';
  callType: 'audio' | 'video';
  peerId: number;
  peerName: string;
  peerDepartment?: string;
  roomName: string;
  livekitEnabled: boolean;
  livekitUrl?: string;
  livekitToken?: string;
}

interface DirectCallModalProps {
  call: ActiveDirectCall;
  socket: Socket | null;
  onClose: (reason?: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function DirectCallModal({ call, socket, onClose }: DirectCallModalProps) {
  const [mode, setMode] = useState<'outgoing' | 'incoming' | 'connected'>(call.mode);
  const [statusText, setStatusText] = useState(
    call.mode === 'incoming'
      ? `Incoming ${call.callType === 'video' ? 'Video' : 'Voice'} Call`
      : 'Calling...'
  );
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(call.callType === 'video');
  const [isCameraOff, setIsCameraOff] = useState(call.callType === 'audio');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const lkRoomRef = useRef<Room | null>(null);
  const lkLocalTracksRef = useRef<LocalTrack[]>([]);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const closedRef = useRef(false);

  const cleanupMedia = () => {
    try {
      lkLocalTracksRef.current.forEach((t) => {
        t.stop();
      });
      lkLocalTracksRef.current = [];
      if (lkRoomRef.current) {
        void lkRoomRef.current.disconnect();
        lkRoomRef.current = null;
      }
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const closeCleanly = (reason?: string) => {
    if (closedRef.current) return;
    closedRef.current = true;
    cleanupMedia();
    onClose(reason);
  };

  const connectLiveKit = async (url: string, token: string) => {
    const room = new Room({ adaptiveStream: true, dynacast: true });
    lkRoomRef.current = room;

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video && remoteVideoRef.current) {
        track.attach(remoteVideoRef.current);
      } else if (track.kind === Track.Kind.Audio && remoteAudioRef.current) {
        track.attach(remoteAudioRef.current);
      }
    });

    room.on(RoomEvent.Reconnecting, () => setReconnecting(true));
    room.on(RoomEvent.Reconnected, () => setReconnecting(false));
    room.on(RoomEvent.Disconnected, () => {
      if (!closedRef.current) {
        closeCleanly('Disconnected');
      }
    });

    await room.connect(url, token);

    const tracks = await createLocalTracks({
      audio: true,
      video: call.callType === 'video' ? { facingMode } : false,
    });
    lkLocalTracksRef.current = tracks;

    for (const track of tracks) {
      await room.localParticipant.publishTrack(track);
      if (track.kind === Track.Kind.Video && localVideoRef.current) {
        track.attach(localVideoRef.current);
      }
    }
  };

  const ensurePeerConnection = async () => {
    if (pcRef.current) return pcRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera/Microphone requires HTTPS or localhost.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.callType === 'video' ? { facingMode } : false,
    });
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (!remoteStream) return;
      if (call.callType === 'video' && remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      } else if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('call:webrtc-ice', {
          callId: call.callId,
          targetUserId: call.peerId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setReconnecting(false);
        setMode('connected');
      } else if (pc.connectionState === 'disconnected') {
        setReconnecting(true);
      } else if (pc.connectionState === 'failed') {
        setMediaError('Connection lost.');
      }
    };

    return pc;
  };

  // Start media/LiveKit for outgoing call when accepted or immediately if LiveKit
  useEffect(() => {
    if (!socket) return;

    const onAccepted = async (data: { callId: string }) => {
      if (data.callId !== call.callId) return;
      setMode('connected');
      setStatusText('Connected');

      try {
        if (call.livekitEnabled && call.livekitUrl && call.livekitToken) {
          await connectLiveKit(call.livekitUrl, call.livekitToken);
        } else {
          const pc = await ensurePeerConnection();
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('call:webrtc-offer', {
            callId: call.callId,
            targetUserId: call.peerId,
            sdp: offer,
          });
        }
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Unable to start media');
      }
    };

    const onRejected = (data: { callId: string }) => {
      if (data.callId !== call.callId) return;
      closeCleanly('Call declined');
    };

    const onEnded = (data: { callId: string }) => {
      if (data.callId !== call.callId) return;
      closeCleanly('Call ended');
    };

    const onMissed = (data: { callId: string }) => {
      if (data.callId !== call.callId) return;
      closeCleanly('No answer');
    };

    const onWebRtcOffer = async (data: {
      callId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (data.callId !== call.callId) return;
      try {
        const pc = await ensurePeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        for (const c of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        }
        pendingIceRef.current = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('call:webrtc-answer', {
          callId: call.callId,
          targetUserId: call.peerId,
          sdp: answer,
        });
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'WebRTC offer error');
      }
    };

    const onWebRtcAnswer = async (data: {
      callId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (data.callId !== call.callId || !pcRef.current) return;
      await pcRef.current.setRemoteDescription(new RTCSessionDescription(data.sdp));
      for (const c of pendingIceRef.current) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(c));
      }
      pendingIceRef.current = [];
    };

    const onWebRtcIce = async (data: {
      callId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (data.callId !== call.callId) return;
      if (pcRef.current && pcRef.current.remoteDescription) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(data.candidate);
      }
    };

    socket.on('call:accepted', onAccepted);
    socket.on('call:rejected', onRejected);
    socket.on('call:ended', onEnded);
    socket.on('call:cancelled', onEnded);
    socket.on('call:missed', onMissed);
    socket.on('call:webrtc-offer', onWebRtcOffer);
    socket.on('call:webrtc-answer', onWebRtcAnswer);
    socket.on('call:webrtc-ice', onWebRtcIce);

    return () => {
      socket.off('call:accepted', onAccepted);
      socket.off('call:rejected', onRejected);
      socket.off('call:ended', onEnded);
      socket.off('call:cancelled', onEnded);
      socket.off('call:missed', onMissed);
      socket.off('call:webrtc-offer', onWebRtcOffer);
      socket.off('call:webrtc-answer', onWebRtcAnswer);
      socket.off('call:webrtc-ice', onWebRtcIce);
    };
  }, [socket, call.callId]);

  useEffect(() => {
    return () => cleanupMedia();
  }, []);

  useEffect(() => {
    if (mode !== 'connected') return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [mode]);

  const handleAccept = async () => {
    try {
      setStatusText('Connecting...');
      const res = await acceptDirectCall(call.callId);
      setMode('connected');
      setStatusText('Connected');
      if (res.livekitEnabled && res.url && res.token) {
        await connectLiveKit(res.url, res.token);
      } else {
        await ensurePeerConnection();
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Unable to accept call');
    }
  };

  const handleReject = async () => {
    await rejectDirectCall(call.callId).catch(() => {});
    closeCleanly('Rejected');
  };

  const handleEnd = async () => {
    await endDirectCall(call.callId).catch(() => {});
    closeCleanly('Ended');
  };

  const toggleMute = () => {
    const next = !isMuted;
    if (lkRoomRef.current) {
      void lkRoomRef.current.localParticipant.setMicrophoneEnabled(!next);
    }
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setIsMuted(next);
  };

  const toggleCamera = () => {
    const next = !isCameraOff;
    if (lkRoomRef.current) {
      void lkRoomRef.current.localParticipant.setCameraEnabled(!next);
    }
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setIsCameraOff(next);
  };

  const switchCamera = async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    try {
      if (localStreamRef.current) {
        const oldTrack = localStreamRef.current.getVideoTracks()[0];
        const newStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing },
        });
        const newTrack = newStream.getVideoTracks()[0];
        if (newTrack) {
          const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) await sender.replaceTrack(newTrack);
          if (oldTrack) {
            oldTrack.stop();
            localStreamRef.current.removeTrack(oldTrack);
          }
          localStreamRef.current.addTrack(newTrack);
          if (localVideoRef.current) {
            localVideoRef.current.srcObject = localStreamRef.current;
          }
        }
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Camera switch not supported');
    }
  };

  const toggleSpeaker = async () => {
    const next = !isSpeaker;
    setIsSpeaker(next);
    const el = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el && typeof el.setSinkId === 'function' && navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((d) => d.kind === 'audiooutput');
        if (outputs.length > 1) {
          await el.setSinkId(next ? outputs[outputs.length - 1].deviceId : outputs[0].deviceId);
        }
      } catch {
        // Browser manages audio routing automatically
      }
    }
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="call-overlay" role="dialog" aria-modal="true" aria-label="Direct Call">
      <div className="call-card">
        <div className="call-top">
          <div className="call-badge">
            {call.callType === 'video' ? <IconVideo size={15} /> : <IconPhone size={15} />}
            <span>{call.callType === 'video' ? 'Video Call' : 'Voice Call'}</span>
          </div>
          <h2 className="call-title">{call.peerName}</h2>
          {call.peerDepartment && (
            <div style={{ fontSize: '0.78rem', color: '#bfdbfe', marginBottom: 4 }}>
              {call.peerDepartment}
            </div>
          )}
          <p className="call-status">
            {reconnecting
              ? 'Reconnecting network...'
              : mode === 'connected'
                ? `${mm}:${ss}`
                : statusText}
          </p>
          {mediaError && <div className="call-error">{mediaError}</div>}
        </div>

        {call.callType === 'video' ? (
          <div className="call-video-stage">
            <video ref={remoteVideoRef} autoPlay playsInline className="call-remote-video" />
            <video ref={localVideoRef} autoPlay playsInline muted className="call-local-video" />
          </div>
        ) : (
          <div className="call-voice-avatar">
            <span>{call.peerName.slice(0, 2).toUpperCase()}</span>
          </div>
        )}

        <audio ref={remoteAudioRef} autoPlay />

        <div className="call-controls">
          {mode === 'incoming' ? (
            <>
              <button type="button" className="call-btn accept" onClick={() => void handleAccept()}>
                Accept
              </button>
              <button type="button" className="call-btn reject" onClick={() => void handleReject()}>
                Reject
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`call-btn neutral ${isMuted ? 'active' : ''}`}
                onClick={toggleMute}
              >
                {isMuted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                className={`call-btn neutral ${isSpeaker ? 'active' : ''}`}
                onClick={() => void toggleSpeaker()}
              >
                {isSpeaker ? 'Speaker On' : 'Speaker'}
              </button>
              {call.callType === 'video' && (
                <>
                  <button
                    type="button"
                    className={`call-btn neutral ${isCameraOff ? 'active' : ''}`}
                    onClick={toggleCamera}
                  >
                    {isCameraOff ? 'Cam On' : 'Cam Off'}
                  </button>
                  <button
                    type="button"
                    className="call-btn neutral"
                    onClick={() => void switchCamera()}
                  >
                    Flip
                  </button>
                </>
              )}
              <button type="button" className="call-btn reject" onClick={() => void handleEnd()}>
                {mode === 'outgoing' ? 'Cancel' : 'End'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
