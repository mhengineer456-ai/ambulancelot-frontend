import { useEffect, useRef, useState } from 'react';
import { sendCallSignal } from '../api/client';
import { IconPhone, IconVideo } from './Icons';

export interface IncomingCallSignal {
  conversationId: number;
  fromUserId: number;
  fromName: string;
  targetUserId?: number | null;
  type: 'call-invite' | 'call-accept' | 'call-reject' | 'call-end' | 'webrtc-offer' | 'webrtc-answer' | 'webrtc-ice';
  callType: 'audio' | 'video';
  sdp?: RTCSessionDescriptionInit | null;
  candidate?: RTCIceCandidateInit | null;
  groupTitle?: string;
}

export interface ActiveCallState {
  mode: 'outgoing' | 'incoming' | 'connected';
  callType: 'audio' | 'video';
  conversationId: number;
  groupTitle: string;
  peerUserId?: number | null;
  peerName: string;
}

interface CallModalProps {
  call: ActiveCallState;
  latestSignal: IncomingCallSignal | null;
  onClose: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function CallModal({ call, latestSignal, onClose }: CallModalProps) {
  const [statusText, setStatusText] = useState(
    call.mode === 'incoming'
      ? `Incoming ${call.callType === 'video' ? 'Video' : 'Voice'} Call`
      : 'Calling...'
  );
  const [isConnected, setIsConnected] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(call.callType === 'audio');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peerUserIdRef = useRef<number | null>(call.peerUserId ?? null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const cleanupMedia = () => {
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
  };

  const endCall = async (notifyPeer = true) => {
    if (notifyPeer) {
      await sendCallSignal({
        conversationId: call.conversationId,
        type: 'call-end',
        callType: call.callType,
        targetUserId: peerUserIdRef.current,
        groupTitle: call.groupTitle,
        wasConnected: isConnected,
        durationSec: elapsedSec,
      }).catch(() => {});
    }
    cleanupMedia();
    onClose();
  };

  const ensurePeerConnection = async () => {
    if (pcRef.current) return pcRef.current;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        'Camera/Microphone requires HTTPS or localhost in mobile browsers.'
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.callType === 'video',
    });
    localStreamRef.current = stream;

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        void sendCallSignal({
          conversationId: call.conversationId,
          type: 'webrtc-ice',
          callType: call.callType,
          targetUserId: peerUserIdRef.current,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const [remoteStream] = e.streams;
      if (!remoteStream) return;
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
      }
      setIsConnected(true);
      setStatusText('Connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setIsConnected(true);
        setStatusText('Connected');
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        void endCall(false);
      }
    };

    return pc;
  };

  // Start outgoing call invite on mount and repeat every 3s while ringing
  useEffect(() => {
    if (call.mode !== 'outgoing' || isConnected) return;

    const sendInvite = () => {
      void sendCallSignal({
        conversationId: call.conversationId,
        type: 'call-invite',
        callType: call.callType,
        groupTitle: call.groupTitle,
      });
    };

    sendInvite();
    const inviteTimer = setInterval(sendInvite, 3000);
    return () => clearInterval(inviteTimer);
  }, [call.mode, call.conversationId, call.callType, call.groupTitle, isConnected]);

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, []);

  // Call duration timer
  useEffect(() => {
    if (!isConnected) return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [isConnected]);

  // Handle incoming signaling events
  useEffect(() => {
    if (!latestSignal || latestSignal.conversationId !== call.conversationId) return;

    const handleSignal = async () => {
      try {
        if (latestSignal.type === 'call-reject') {
          setStatusText('Call Declined');
          setTimeout(() => void endCall(false), 900);
          return;
        }
        if (latestSignal.type === 'call-end') {
          void endCall(false);
          return;
        }

        if (latestSignal.type === 'call-accept') {
          peerUserIdRef.current = latestSignal.fromUserId;
          setStatusText('Connecting...');
          const pc = await ensurePeerConnection();
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendCallSignal({
            conversationId: call.conversationId,
            type: 'webrtc-offer',
            callType: call.callType,
            targetUserId: latestSignal.fromUserId,
            sdp: offer,
          });
          return;
        }

        if (latestSignal.type === 'webrtc-offer' && latestSignal.sdp) {
          peerUserIdRef.current = latestSignal.fromUserId;
          const pc = await ensurePeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(latestSignal.sdp));
          for (const ice of pendingIceRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(ice));
          }
          pendingIceRef.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await sendCallSignal({
            conversationId: call.conversationId,
            type: 'webrtc-answer',
            callType: call.callType,
            targetUserId: latestSignal.fromUserId,
            sdp: answer,
          });
          setIsConnected(true);
          setStatusText('Connected');
          return;
        }

        if (latestSignal.type === 'webrtc-answer' && latestSignal.sdp) {
          const pc = pcRef.current;
          if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(latestSignal.sdp));
            for (const ice of pendingIceRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(ice));
            }
            pendingIceRef.current = [];
            setIsConnected(true);
            setStatusText('Connected');
          }
          return;
        }

        if (latestSignal.type === 'webrtc-ice' && latestSignal.candidate) {
          const pc = pcRef.current;
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(latestSignal.candidate));
          } else {
            pendingIceRef.current.push(latestSignal.candidate);
          }
        }
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Call setup failed');
      }
    };

    void handleSignal();
  }, [latestSignal]);

  const handleAcceptIncoming = async () => {
    try {
      setStatusText('Connecting...');
      await ensurePeerConnection();
      await sendCallSignal({
        conversationId: call.conversationId,
        type: 'call-accept',
        callType: call.callType,
        targetUserId: call.peerUserId,
        groupTitle: call.groupTitle,
      });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Could not access mic/camera');
    }
  };

  const handleDeclineIncoming = async () => {
    await sendCallSignal({
      conversationId: call.conversationId,
      type: 'call-reject',
      callType: call.callType,
      targetUserId: call.peerUserId,
      groupTitle: call.groupTitle,
    }).catch(() => {});
    cleanupMedia();
    onClose();
  };

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCamera = () => {
    const next = !isCameraOff;
    setIsCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const formattedTime = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(
    elapsedSec % 60
  ).padStart(2, '0')}`;

  return (
    <div className="call-overlay" role="dialog" aria-modal="true" aria-label="Group Call">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {call.callType === 'video' && (
        <video ref={remoteVideoRef} autoPlay playsInline className="call-remote-video" />
      )}

      {call.callType === 'video' && !isCameraOff && (
        <video ref={localVideoRef} autoPlay playsInline muted className="call-local-video" />
      )}

      <div className="call-top-info">
        <div className="call-group-badge">
          {call.callType === 'video' ? <IconVideo size={14} /> : <IconPhone size={14} />}
          <span>{call.groupTitle}</span>
        </div>
        <div className="call-peer-name">{call.peerName}</div>
        <div className="call-status">{isConnected ? formattedTime : statusText}</div>
        {mediaError && <div className="call-error">{mediaError}</div>}
      </div>

      <div className="call-controls">
        {call.mode === 'incoming' && !isConnected && statusText.startsWith('Incoming') ? (
          <>
            <button
              type="button"
              className="call-btn decline"
              onClick={() => void handleDeclineIncoming()}
            >
              Decline
            </button>
            <button
              type="button"
              className="call-btn accept"
              onClick={() => void handleAcceptIncoming()}
            >
              Accept
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`call-btn secondary ${isMuted ? 'active' : ''}`}
              onClick={toggleMute}
            >
              {isMuted ? 'Unmute' : 'Mute'}
            </button>
            {call.callType === 'video' && (
              <button
                type="button"
                className={`call-btn secondary ${isCameraOff ? 'active' : ''}`}
                onClick={toggleCamera}
              >
                {isCameraOff ? 'Cam On' : 'Cam Off'}
              </button>
            )}
            <button type="button" className="call-btn decline" onClick={() => void endCall(true)}>
              End
            </button>
          </>
        )}
      </div>
    </div>
  );
}
