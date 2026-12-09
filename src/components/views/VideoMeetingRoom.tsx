import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Send,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import type { ChatMessage, MeetingItem } from '../../types/campus.ts';

interface PeerState {
  userId: number;
  name: string;
  audioOn: boolean;
  videoOn: boolean;
  screenSharing: boolean;
  stream?: MediaStream;
}

interface VideoMeetingRoomProps {
  meetingSlug: string;
  onLeave: () => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
};

export const VideoMeetingRoom: React.FC<VideoMeetingRoomProps> = ({ meetingSlug, onLeave }) => {
  const { token, user, ws, wsSubscribers, subscribeRoom, unsubscribeRoom } = useAuth();
  const [meeting, setMeeting] = useState<MeetingItem | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [audioOn, setAudioOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [peers, setPeers] = useState<Map<number, PeerState>>(new Map());

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map());

  // Load meeting metadata & verify room permission via backend
  useEffect(() => {
    if (!token) return;
    apiFetch<{ meeting: MeetingItem; messages: ChatMessage[] }>(`/api/meetings/${meetingSlug}`, token)
      .then((res) => {
        setMeeting(res.meeting);
        setMessages(res.messages);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to enter meeting.'));
  }, [meetingSlug, token]);

  // Helper to create or fetch peer connection
  const getOrCreatePeerConnection = (targetUserId: number, targetName: string) => {
    const existing = pcsRef.current.get(targetUserId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcsRef.current.set(targetUserId, pc);

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'rtc:ice-candidate',
            targetUserId,
            candidate: event.candidate,
          })
        );
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      setPeers((prev) => {
        const next = new Map(prev);
        const cur = next.get(targetUserId) || {
          userId: targetUserId,
          name: targetName,
          audioOn: true,
          videoOn: true,
          screenSharing: false,
        };
        next.set(targetUserId, { ...cur, stream: remoteStream });
        return next;
      });
    };

    return pc;
  };

  // Initialize local media & WebRTC signaling
  useEffect(() => {
    if (!meeting || !ws || ws.readyState !== WebSocket.OPEN) return;

    let cancelled = false;
    const roomKey = `meeting:${meetingSlug}`;
    subscribeRoom(roomKey);

    const startMediaAndJoin = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      } catch {
        setMediaNotice('Camera/microphone permission unavailable in browser — joined in listen & chat mode.');
        setAudioOn(false);
        setVideoOn(false);
      }

      ws.send(
        JSON.stringify({
          type: 'rtc:join',
          meetingSlug,
          audioOn: Boolean(localStreamRef.current),
          videoOn: Boolean(localStreamRef.current),
        })
      );
    };

    startMediaAndJoin();

    const handleWsMessage = async (msg: Record<string, unknown>) => {
      if (msg.type === 'meeting:message' && msg.meetingSlug === meetingSlug && msg.message) {
        const incoming = msg.message as ChatMessage;
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
      }

      if (msg.meetingSlug !== meetingSlug) return;

      if (msg.type === 'rtc:peers' && Array.isArray(msg.peers)) {
        const list = msg.peers as PeerState[];
        const initial = new Map<number, PeerState>();
        for (const p of list) {
          initial.set(p.userId, p);
        }
        setPeers(initial);

        for (const p of list) {
          const pc = getOrCreatePeerConnection(p.userId, p.name);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({ type: 'rtc:offer', targetUserId: p.userId, sdp: offer }));
        }
      }

      if (msg.type === 'rtc:peer-joined' && msg.peer) {
        const p = msg.peer as PeerState;
        setPeers((prev) => {
          const next = new Map(prev);
          next.set(p.userId, p);
          return next;
        });
      }

      if (msg.type === 'rtc:peer-left' && typeof msg.userId === 'number') {
        const pc = pcsRef.current.get(msg.userId);
        pc?.close();
        pcsRef.current.delete(msg.userId);
        setPeers((prev) => {
          const next = new Map(prev);
          next.delete(msg.userId as number);
          return next;
        });
      }

      if (msg.type === 'rtc:media-state' && typeof msg.userId === 'number') {
        setPeers((prev) => {
          const next = new Map(prev);
          const cur = next.get(msg.userId as number);
          if (cur) {
            next.set(msg.userId as number, {
              ...cur,
              audioOn: Boolean(msg.audioOn),
              videoOn: Boolean(msg.videoOn),
              screenSharing: Boolean(msg.screenSharing),
            });
          }
          return next;
        });
      }

      if (msg.type === 'rtc:offer' && typeof msg.fromUserId === 'number' && msg.sdp) {
        const pc = getOrCreatePeerConnection(msg.fromUserId, String(msg.fromName || 'Participant'));
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ws.send(JSON.stringify({ type: 'rtc:answer', targetUserId: msg.fromUserId, sdp: answer }));
      }

      if (msg.type === 'rtc:answer' && typeof msg.fromUserId === 'number' && msg.sdp) {
        const pc = pcsRef.current.get(msg.fromUserId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
        }
      }

      if (msg.type === 'rtc:ice-candidate' && typeof msg.fromUserId === 'number' && msg.candidate) {
        const pc = pcsRef.current.get(msg.fromUserId);
        if (pc) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit)).catch(() => {});
        }
      }
    };

    wsSubscribers.current.add(handleWsMessage);

    return () => {
      cancelled = true;
      wsSubscribers.current.delete(handleWsMessage);
      unsubscribeRoom(roomKey);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'rtc:leave' }));
      }
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
    };
  }, [meeting?.id, ws]);

  const toggleAudio = () => {
    const next = !audioOn;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setAudioOn(next);
    ws?.send(JSON.stringify({ type: 'rtc:media-state', audioOn: next, videoOn, screenSharing }));
  };

  const toggleVideo = () => {
    const next = !videoOn;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setVideoOn(next);
    ws?.send(JSON.stringify({ type: 'rtc:media-state', audioOn, videoOn: next, screenSharing }));
  };

  const toggleScreenShare = async () => {
    if (!screenSharing) {
      try {
        const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
        screenStreamRef.current = display;
        const screenTrack = display.getVideoTracks()[0];
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = display;
        }
        pcsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(screenTrack);
        });
        screenTrack.onended = () => {
          setScreenSharing(false);
          const camTrack = localStreamRef.current?.getVideoTracks()[0];
          if (localVideoRef.current && localStreamRef.current) {
            localVideoRef.current.srcObject = localStreamRef.current;
          }
          if (camTrack) {
            pcsRef.current.forEach((pc) => {
              const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
              if (sender) sender.replaceTrack(camTrack);
            });
          }
        };
        setScreenSharing(true);
        ws?.send(JSON.stringify({ type: 'rtc:media-state', audioOn, videoOn, screenSharing: true }));
      } catch {
        setMediaNotice('Screen share cancelled or blocked by browser.');
      }
    } else {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      if (camTrack) {
        pcsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(camTrack);
        });
      }
      setScreenSharing(false);
      ws?.send(JSON.stringify({ type: 'rtc:media-state', audioOn, videoOn, screenSharing: false }));
    }
  };

  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !chatInput.trim()) return;
    const content = chatInput.trim();
    setChatInput('');
    await apiFetch(`/api/meetings/${meetingSlug}/messages`, token, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  };

  const handleEndMeeting = async () => {
    if (!token) return;
    await apiFetch(`/api/meetings/${meetingSlug}/end`, token, { method: 'POST' });
    onLeave();
  };

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center dark:border-red-900/50 dark:bg-red-950/40">
        <p className="text-sm font-semibold text-red-800 dark:text-red-300">{error}</p>
        <button
          type="button"
          onClick={onLeave}
          className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 cursor-pointer"
        >
          Return
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-white dark:border-slate-800">
      {/* Meeting Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-5 py-3">
        <div>
          <h2 className="font-display text-base font-bold">{meeting?.title || 'Live Meeting'}</h2>
          <p className="text-xs text-slate-400">
            Room: {meeting?.scopeType} · Code: <span className="font-mono">{meetingSlug}</span>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(window.location.origin + '?meeting=' + meetingSlug);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold hover:bg-slate-800 cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied ? 'Link Copied' : 'Copy Link'}
          </button>
          {meeting?.hostId === user?.id && (
            <button
              type="button"
              onClick={handleEndMeeting}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-600 cursor-pointer"
            >
              End Meeting for All
            </button>
          )}
        </div>
      </div>

      {mediaNotice && (
        <div className="border-b border-slate-800 bg-slate-900 px-5 py-2 text-xs text-amber-300">
          {mediaNotice}
        </div>
      )}

      {/* Main Grid: Video Stage + Side Chat/Participants */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        <div className="grid auto-rows-fr grid-cols-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2 lg:col-span-8">
          {/* Local Video Tile */}
          <div className="relative flex min-h-[240px] items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="h-full w-full object-cover"
            />
            <div className="absolute bottom-3 left-3 rounded-md bg-slate-950/80 px-2.5 py-1 text-xs font-medium">
              You ({audioOn ? 'Mic On' : 'Muted'} · {screenSharing ? 'Sharing Screen' : videoOn ? 'Cam On' : 'Cam Off'})
            </div>
          </div>

          {/* Remote WebRTC Peers */}
          {Array.from(peers.values()).map((peer) => (
            <RemotePeerTile key={peer.userId} peer={peer} />
          ))}
        </div>

        {/* Participant List & Real-time Meeting Chat */}
        <div className="flex flex-col border-t border-slate-800 bg-slate-900/60 lg:col-span-4 lg:border-l lg:border-t-0">
          <div className="border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <Users className="h-4 w-4 text-blue-400" />
              <span>Participants ({peers.size + 1})</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-400">
              <span>You (Host/Member)</span>
              {Array.from(peers.values()).map((p) => (
                <span key={p.userId}>· {p.name}</span>
              ))}
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No meeting chat messages yet.</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="text-xs">
                  <span className="font-semibold text-blue-400">
                    {m.sender?.fullName || 'Member'}:{' '}
                  </span>
                  <span className="text-slate-200">{m.content}</span>
                </div>
              ))
            )}
          </div>

          <form onSubmit={sendChat} className="flex gap-2 border-t border-slate-800 p-3">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Send meeting chat..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-500 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="flex items-center justify-center gap-4 border-t border-slate-800 bg-slate-950 py-3.5">
        <button
          type="button"
          onClick={toggleAudio}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer ${
            audioOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-red-700 text-white'
          }`}
        >
          {audioOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          {audioOn ? 'Mute' : 'Unmute'}
        </button>

        <button
          type="button"
          onClick={toggleVideo}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer ${
            videoOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-red-700 text-white'
          }`}
        >
          {videoOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          {videoOn ? 'Stop Video' : 'Start Video'}
        </button>

        <button
          type="button"
          onClick={toggleScreenShare}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer ${
            screenSharing ? 'bg-blue-600 text-white' : 'bg-slate-800 text-white hover:bg-slate-700'
          }`}
        >
          {screenSharing ? <MonitorOff className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
          {screenSharing ? 'Stop Share' : 'Share Screen'}
        </button>

        <button
          type="button"
          onClick={onLeave}
          className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-5 py-2 text-xs font-semibold text-white hover:bg-red-600 cursor-pointer"
        >
          <PhoneOff className="h-4 w-4" />
          Leave Meeting
        </button>
      </div>
    </div>
  );
};

const RemotePeerTile: React.FC<{ peer: PeerState }> = ({ peer }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
  }, [peer.stream]);

  return (
    <div className="relative flex min-h-[240px] items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      {peer.stream ? (
        <video ref={videoRef} autoPlay playsInline className="h-full w-full object-cover" />
      ) : (
        <div className="text-sm font-semibold text-slate-400">{peer.name} (Audio/Connecting)</div>
      )}
      <div className="absolute bottom-3 left-3 rounded-md bg-slate-950/80 px-2.5 py-1 text-xs font-medium">
        {peer.name} · {peer.audioOn ? 'Mic On' : 'Muted'}
      </div>
    </div>
  );
};
