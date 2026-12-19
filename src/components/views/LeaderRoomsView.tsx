import React, { useEffect, useState } from 'react';
import {
  FileText,
  Hash,
  Lock,
  Megaphone,
  Paperclip,
  Plus,
  Reply,
  Send,
  Shield,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, apiFormFetch, protectedFileUrl } from '../../lib/api.ts';
import type { ChatMessage, MeetingItem, PublicStudent } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';
import { VideoMeetingRoom } from './VideoMeetingRoom.tsx';

interface LeaderRoomSummary {
  id: number;
  creatorId: number;
  name: string;
  description: string;
  iconFileId: number | null;
  isPrivate: boolean;
  allowMemberInvites: boolean;
  tags: string[];
  memberCount: number;
  myMembership: {
    id: number;
    role: string;
    status: string;
    canSendMessages: boolean;
    canInvite: boolean;
  } | null;
}

interface PublicLeaderTagRoom {
  id: number;
  name: string;
  description: string;
  isPrivate: boolean;
  tags: string[];
  creator: PublicStudent | null;
  memberCount: number;
  isMember: boolean;
  myStatus: string | null;
}

interface LeaderRoomDetail {
  room: LeaderRoomSummary;
  myMembership: {
    id: number;
    role: string;
    status: string;
    canSendMessages: boolean;
    canInvite: boolean;
  };
  channels: { id: number; name: string; channelType: string }[];
  members: {
    id: number;
    userId: number;
    role: string;
    status: string;
    canSendMessages: boolean;
    canInvite: boolean;
    student: PublicStudent | null;
  }[];
  files: { id: number; originalName: string; mimeType: string; sizeBytes: number }[];
  meetings: MeetingItem[];
}

export const LeaderRoomsView: React.FC<{ initialRoomId?: number | null }> = ({ initialRoomId }) => {
  const { token, user, subscribeRoom, unsubscribeRoom, wsSubscribers, onlineUserIds } = useAuth();
  const [rooms, setRooms] = useState<LeaderRoomSummary[]>([]);
  const [publicTagRooms, setPublicTagRooms] = useState<PublicLeaderTagRoom[]>([]);
  const [viewMode, setViewMode] = useState<'rooms' | 'public-tags'>('rooms');
  const [tagFilter, setTagFilter] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(initialRoomId || null);
  const [detail, setDetail] = useState<LeaderRoomDetail | null>(null);
  const [activeChannel, setActiveChannel] = useState('general');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [msgText, setMsgText] = useState('');
  const [msgFile, setMsgFile] = useState<File | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [activeMeetingSlug, setActiveMeetingSlug] = useState<string | null>(null);

  // Create room modal
  const [showCreate, setShowCreate] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [roomTags, setRoomTags] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [allowMemberInvites, setAllowMemberInvites] = useState(false);
  const [iconFile, setIconFile] = useState<File | null>(null);

  // Edit tags inside room
  const [editingTags, setEditingTags] = useState(false);
  const [tagsDraft, setTagsDraft] = useState('');

  // Verified students for inviting
  const [allStudents, setAllStudents] = useState<PublicStudent[]>([]);
  const [inviteStudentId, setInviteStudentId] = useState('');
  const [newChannelName, setNewChannelName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadRooms = async () => {
    if (!token) return;
    const [res, pubRes] = await Promise.all([
      apiFetch<{ rooms: LeaderRoomSummary[] }>('/api/leader-rooms', token),
      apiFetch<{ rooms: PublicLeaderTagRoom[] }>('/api/leader-rooms/public-tags', token),
    ]);
    setRooms(res.rooms);
    setPublicTagRooms(pubRes.rooms);
    if (!selectedRoomId && res.rooms.length > 0) {
      setSelectedRoomId(res.rooms[0].id);
    }
  };

  const loadRoomDetail = async (roomId: number) => {
    if (!token) return;
    try {
      const res = await apiFetch<LeaderRoomDetail>(`/api/leader-rooms/${roomId}`, token);
      setDetail(res);
      setTagsDraft((res.room.tags || []).join(', '));
      setEditingTags(false);
      setError(null);
      if (res.myMembership.status === 'active') {
        const msgRes = await apiFetch<{ messages: ChatMessage[] }>(
          `/api/leader-rooms/${roomId}/messages?channel=${encodeURIComponent(activeChannel)}`,
          token
        );
        setMessages(msgRes.messages);
      } else {
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Leader Room.');
    }
  };

  useEffect(() => {
    if (!token) return;
    loadRooms();
    apiFetch<{ students: PublicStudent[] }>('/api/students', token)
      .then((r) => setAllStudents(r.students))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!selectedRoomId) return;
    loadRoomDetail(selectedRoomId);
    const key = `leader:${selectedRoomId}`;
    subscribeRoom(key);
    return () => unsubscribeRoom(key);
  }, [selectedRoomId, activeChannel]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'room:message' && msg.scopeType === 'leader' && msg.scopeId === selectedRoomId && msg.message) {
        const incoming = msg.message as ChatMessage;
        if (incoming.channelName === activeChannel) {
          setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        }
      }
      if (msg.type === 'room:reaction' && typeof msg.messageId === 'number') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.messageId ? { ...m, reactions: msg.reactions as Record<string, number[]> } : m
          )
        );
      }
    };
    wsSubscribers.current.add(handler);
    return () => {
      wsSubscribers.current.delete(handler);
    };
  }, [selectedRoomId, activeChannel, wsSubscribers]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !roomName.trim() || !roomDesc.trim()) return;
    const fd = new FormData();
    fd.append('name', roomName.trim());
    fd.append('description', roomDesc.trim());
    fd.append('tags', roomTags);
    fd.append('isPrivate', String(isPrivate));
    fd.append('allowMemberInvites', String(allowMemberInvites));
    if (iconFile) fd.append('icon', iconFile);

    const res = await apiFormFetch('/api/leader-rooms', token, fd);
    const data = await res.json();
    if (res.ok) {
      setShowCreate(false);
      setRoomName('');
      setRoomDesc('');
      setRoomTags('');
      setIconFile(null);
      setViewMode('rooms');
      await loadRooms();
      setSelectedRoomId(data.room.id);
    }
  };

  const handleSaveRoomTags = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedRoomId) return;
    await apiFetch(`/api/leader-rooms/${selectedRoomId}/tags`, token, {
      method: 'PATCH',
      body: JSON.stringify({ tags: tagsDraft }),
    });
    setEditingTags(false);
    await Promise.all([loadRoomDetail(selectedRoomId), loadRooms()]);
  };

  const handleAcceptInvite = async (roomId: number) => {
    if (!token) return;
    await apiFetch(`/api/leader-rooms/${roomId}/accept`, token, { method: 'POST' });
    await loadRooms();
    await loadRoomDetail(roomId);
  };

  const handleInviteStudent = async () => {
    if (!token || !selectedRoomId || !inviteStudentId) return;
    await apiFetch(`/api/leader-rooms/${selectedRoomId}/invite`, token, {
      method: 'POST',
      body: JSON.stringify({ userId: Number(inviteStudentId) }),
    });
    setInviteStudentId('');
    await loadRoomDetail(selectedRoomId);
  };

  const handleMemberUpdate = async (
    memberId: number,
    patch: { role?: string; canSendMessages?: boolean; canInvite?: boolean; status?: string }
  ) => {
    if (!token || !selectedRoomId) return;
    await apiFetch(`/api/leader-rooms/${selectedRoomId}/members/${memberId}`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadRoomDetail(selectedRoomId);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedRoomId || !newChannelName.trim()) return;
    await apiFetch(`/api/leader-rooms/${selectedRoomId}/channels`, token, {
      method: 'POST',
      body: JSON.stringify({ name: newChannelName.trim(), channelType: 'text' }),
    });
    setNewChannelName('');
    await loadRoomDetail(selectedRoomId);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedRoomId || (!msgText.trim() && !msgFile)) return;
    const mentionIds =
      detail?.members
        .filter((m) => m.student && msgText.toLowerCase().includes(`@${m.student.fullName.toLowerCase()}`))
        .map((m) => m.userId) || [];

    const fd = new FormData();
    fd.append('channelName', activeChannel);
    fd.append('content', msgText.trim());
    fd.append('mentions', JSON.stringify(mentionIds));
    if (replyTo) fd.append('replyToId', String(replyTo.id));
    if (msgFile) fd.append('file', msgFile);

    const res = await apiFormFetch(`/api/leader-rooms/${selectedRoomId}/messages`, token, fd);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message as ChatMessage]
        );
      }
      setMsgText('');
      setMsgFile(null);
      setReplyTo(null);
    } else {
      const data = await res.json();
      setError(data.error || 'Message could not be sent.');
    }
  };

  const handleReact = async (msgId: number, emoji: string) => {
    if (!token) return;
    await apiFetch(`/api/messages/${msgId}/react`, token, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  };

  const handleStartRoomMeeting = async () => {
    if (!token || !selectedRoomId || !detail) return;
    const res = await apiFetch<{ meeting: MeetingItem }>('/api/meetings', token, {
      method: 'POST',
      body: JSON.stringify({
        scopeType: 'leader',
        scopeId: selectedRoomId,
        title: `${detail.room.name} — Live Session`,
        status: 'live',
      }),
    });
    setActiveMeetingSlug(res.meeting.meetingSlug);
  };

  if (activeMeetingSlug) {
    return (
      <VideoMeetingRoom
        meetingSlug={activeMeetingSlug}
        onLeave={() => {
          setActiveMeetingSlug(null);
          if (selectedRoomId) loadRoomDetail(selectedRoomId);
        }}
      />
    );
  }

  const isCreator = detail?.room.creatorId === user?.id;
  const isMod = detail?.myMembership.role === 'moderator';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Leader Rooms
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Invite-only Discord-inspired spaces with immutable creator ownership and integrated video meetings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
            <button
              type="button"
              onClick={() => setViewMode('rooms')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === 'rooms'
                  ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              My Leader Rooms ({rooms.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('public-tags')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === 'public-tags'
                  ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Public Leader Tags ({publicTagRooms.length})
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
          >
            <Plus className="h-4 w-4" /> Create Leader Room
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {viewMode === 'public-tags' ? (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                Public Leader Room Tag Section (Visible to Everyone)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                All verified students can view Leader Room tags across CampusConnect, while private room channels and messages remain invite-only.
              </p>
            </div>
            <input
              type="text"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              placeholder="Filter by tag or room name..."
              className="w-full max-w-xs rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          {publicTagRooms.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">No Leader Rooms exist yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {publicTagRooms
                .filter((r) => {
                  const q = tagFilter.trim().toLowerCase();
                  if (!q) return true;
                  return `${r.name} ${r.description} ${(r.tags || []).join(' ')}`.toLowerCase().includes(q);
                })
                .map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white">
                          {r.name}
                        </h3>
                        <span className="text-[11px] font-semibold text-slate-500">
                          {r.isPrivate ? 'Invite-only' : 'Open'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{r.description}</p>
                      <div className="mt-3 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                        <p className="text-[11px] font-bold text-slate-500">LEADER TAGS</p>
                        {r.tags && r.tags.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-2 text-xs font-semibold text-indigo-800 dark:text-blue-400">
                            {r.tags.map((tag) => (
                              <span key={tag}>#{tag}</span>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1 text-xs text-slate-400">No tags set yet.</p>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between pt-2 text-[11px] text-slate-500">
                      <span>Lead: {r.creator?.fullName || 'Leader'} · {r.memberCount} active</span>
                      {r.isMember && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRoomId(r.id);
                            setViewMode('rooms');
                          }}
                          className="font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                        >
                          Open Room
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      ) : (
      <div className="grid min-h-[600px] grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:grid-cols-12">
        {/* Column 1: Rooms & Channels */}
        <aside className="flex flex-col border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950 lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="border-b border-slate-200 p-3 dark:border-slate-800">
            <p className="text-xs font-bold text-slate-500">MY LEADER ROOMS ({rooms.length})</p>
            <div className="mt-2 space-y-1">
              {rooms.length === 0 ? (
                <p className="py-2 text-xs text-slate-500">No Leader Rooms yet.</p>
              ) : (
                rooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSelectedRoomId(r.id);
                      setActiveChannel('general');
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      selectedRoomId === r.id
                        ? 'bg-indigo-900 text-white dark:bg-blue-600'
                        : 'text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">{r.name}</span>
                    {r.myMembership?.status === 'invited' && (
                      <span className="ml-2 text-[10px] underline">Invited</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          {detail && detail.myMembership.status === 'active' && (
            <div className="flex-1 space-y-4 p-3">
              <div>
                <p className="text-xs font-bold text-slate-500">CHANNELS</p>
                <div className="mt-1.5 space-y-1">
                  {detail.channels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setActiveChannel(ch.name)}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                        activeChannel === ch.name
                          ? 'bg-slate-200 text-slate-950 dark:bg-slate-800 dark:text-white'
                          : 'text-slate-600 hover:bg-slate-200/50 dark:text-slate-400'
                      }`}
                    >
                      {ch.channelType === 'announcements' ? (
                        <Megaphone className="h-3.5 w-3.5" />
                      ) : (
                        <Hash className="h-3.5 w-3.5" />
                      )}
                      {ch.name}
                    </button>
                  ))}
                </div>

                {(isCreator || isMod) && (
                  <form onSubmit={handleCreateChannel} className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={newChannelName}
                      onChange={(e) => setNewChannelName(e.target.value)}
                      placeholder="New channel..."
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold cursor-pointer dark:border-slate-700"
                    >
                      +
                    </button>
                  </form>
                )}
              </div>

              {/* Shared Files */}
              {detail.files.length > 0 && (
                <div>
                  <p className="text-xs font-bold text-slate-500">SHARED FILES</p>
                  <div className="mt-1.5 space-y-1">
                    {detail.files.slice(0, 5).map((f) => (
                      <a
                        key={f.id}
                        href={protectedFileUrl(f.id, token) || '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 truncate text-xs text-blue-700 hover:underline dark:text-blue-400"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{f.originalName}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Column 2: Chat Stream */}
        <section className="flex flex-col lg:col-span-6">
          {!detail ? (
            <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-slate-500">
              Select or create a private Leader Room to collaborate.
            </div>
          ) : detail.myMembership.status === 'invited' ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <Lock className="h-8 w-8 text-indigo-900 dark:text-blue-400" />
              <h2 className="mt-3 font-display text-lg font-bold text-slate-950 dark:text-white">
                You are invited to {detail.room.name}
              </h2>
              <p className="mt-1 max-w-md text-xs text-slate-600 dark:text-slate-400">
                {detail.room.description}
              </p>
              <button
                type="button"
                onClick={() => handleAcceptInvite(detail.room.id)}
                className="mt-4 rounded-lg bg-indigo-900 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
              >
                Accept Invitation &amp; Enter Room
              </button>
            </div>
          ) : (
            <>
              {/* Room Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                      {detail.room.name}
                    </h2>
                    <span className="text-xs text-slate-500">· #{activeChannel}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{detail.room.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-500">Tags (Visible to Everyone):</span>
                    {!editingTags ? (
                      <>
                        {(detail.room.tags || []).length > 0 ? (
                          <span className="flex flex-wrap gap-2 font-semibold text-indigo-800 dark:text-blue-400">
                            {(detail.room.tags || []).map((t) => (
                              <span key={t}>#{t}</span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                        {(isCreator || isMod) && (
                          <button
                            type="button"
                            onClick={() => setEditingTags(true)}
                            className="ml-1 font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                          >
                            Edit Tags
                          </button>
                        )}
                      </>
                    ) : (
                      <form onSubmit={handleSaveRoomTags} className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          value={tagsDraft}
                          onChange={(e) => setTagsDraft(e.target.value)}
                          placeholder="e.g. robotics, mentorship, core-team"
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                        <button
                          type="submit"
                          className="rounded bg-indigo-900 px-2.5 py-1 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTags(false)}
                          className="text-xs text-slate-500 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </form>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {detail.meetings.find((m) => m.status === 'live') ? (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveMeetingSlug(detail.meetings.find((m) => m.status === 'live')!.meetingSlug)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Video className="h-3.5 w-3.5" /> Join Live Meeting
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartRoomMeeting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                    >
                      <Video className="h-3.5 w-3.5" /> Start Meeting
                    </button>
                  )}
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {messages.length === 0 ? (
                  <p className="py-12 text-center text-xs text-slate-500">
                    No messages in #{activeChannel} yet.
                  </p>
                ) : (
                  messages.map((m) => {
                    const attachUrl = protectedFileUrl(m.attachmentFileId, token);
                    const replied = m.replyToId ? messages.find((x) => x.id === m.replyToId) : null;
                    return (
                      <div key={m.id} className="group flex items-start gap-3">
                        <Avatar
                          name={m.sender?.fullName || 'Member'}
                          fileId={m.sender?.avatarFileId}
                          size="sm"
                          isOnline={onlineUserIds.includes(m.senderId)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {m.sender?.fullName || 'Member'}
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          {replied && (
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              Replying to {replied.sender?.fullName}: &ldquo;{replied.content.slice(0, 50)}&rdquo;
                            </p>
                          )}
                          {m.content && (
                            <p className="mt-1 whitespace-pre-line text-sm text-slate-800 dark:text-slate-200">
                              {m.content}
                            </p>
                          )}
                          {attachUrl && (
                            <a
                              href={attachUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-slate-50 dark:border-slate-700 dark:text-blue-400"
                            >
                              <FileText className="h-3.5 w-3.5" /> Open Attachment
                            </a>
                          )}

                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {Object.entries(m.reactions || {}).map(([emoji, uids]) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => handleReact(m.id, emoji)}
                                className="rounded border border-slate-200 px-1.5 py-0.5 text-xs hover:bg-slate-100 cursor-pointer dark:border-slate-700"
                              >
                                {emoji} <span className="tabular-nums">{uids.length}</span>
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => handleReact(m.id, '👍')}
                              className="text-[11px] text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 cursor-pointer"
                            >
                              +👍
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReact(m.id, '🔥')}
                              className="text-[11px] text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 cursor-pointer"
                            >
                              +🔥
                            </button>
                            <button
                              type="button"
                              onClick={() => setReplyTo(m)}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 cursor-pointer"
                            >
                              <Reply className="h-3 w-3" /> Reply
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Composer */}
              <form onSubmit={handleSendMessage} className="border-t border-slate-200 p-4 dark:border-slate-800">
                {replyTo && (
                  <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
                    <span>Replying to {replyTo.sender?.fullName}</span>
                    <button type="button" onClick={() => setReplyTo(null)} className="cursor-pointer">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <label className="cursor-pointer rounded-lg border border-slate-300 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300">
                    <Paperclip className="h-4 w-4" />
                    <input
                      type="file"
                      onChange={(e) => setMsgFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                  <input
                    type="text"
                    disabled={!detail.myMembership.canSendMessages && !isCreator}
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    placeholder={
                      !detail.myMembership.canSendMessages && !isCreator
                        ? 'Messaging restricted in this room'
                        : `Message #${activeChannel} (use @Name to mention)...`
                    }
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={!detail.myMembership.canSendMessages && !isCreator}
                    className="rounded-lg bg-indigo-900 px-3.5 py-2 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer dark:bg-blue-600"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
                {msgFile && <p className="mt-1 text-xs text-blue-700">Attached: {msgFile.name}</p>}
              </form>
            </>
          )}
        </section>

        {/* Column 3: Members & Creator Ownership Controls */}
        <aside className="border-t border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950 lg:col-span-3 lg:border-l lg:border-t-0">
          {detail && (
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-500">
                    MEMBERS ({detail.members.length})
                  </p>
                  {isCreator && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-900 dark:text-blue-400">
                      <Shield className="h-3 w-3" /> Owner
                    </span>
                  )}
                </div>

                {/* Invite Student Control */}
                {(isCreator || detail.myMembership.canInvite) && (
                  <div className="mt-3 flex gap-1.5">
                    <select
                      value={inviteStudentId}
                      onChange={(e) => setInviteStudentId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      <option value="">Invite verified student...</option>
                      {allStudents
                        .filter((s) => !detail.members.some((m) => m.userId === s.id))
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.fullName} ({s.branch})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleInviteStudent}
                      className="rounded-lg bg-indigo-900 px-2.5 py-1.5 text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                      title="Invite student"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  {detail.members.map((m) => {
                    const online = onlineUserIds.includes(m.userId);
                    const isMemberCreator = m.userId === detail.room.creatorId;
                    return (
                      <div key={m.id} className="space-y-1.5 border-b border-slate-200 pb-2.5 last:border-0 dark:border-slate-800">
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={m.student?.fullName || 'Member'}
                            fileId={m.student?.avatarFileId}
                            size="sm"
                            isOnline={online}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                              {m.student?.fullName || `User #${m.userId}`}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {m.role} · {m.status} · {online ? 'Online' : 'Offline'}
                            </p>
                          </div>
                        </div>

                        {!isMemberCreator && (isCreator || (isMod && m.role === 'member')) && (
                          <div className="flex flex-wrap gap-1.5 pl-10 text-[11px]">
                            {isCreator && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleMemberUpdate(m.id, {
                                    role: m.role === 'moderator' ? 'member' : 'moderator',
                                  })
                                }
                                className="font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                              >
                                {m.role === 'moderator' ? 'Demote' : 'Make Mod'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleMemberUpdate(m.id, { canSendMessages: !m.canSendMessages })
                              }
                              className="font-semibold text-slate-600 hover:underline cursor-pointer dark:text-slate-300"
                            >
                              {m.canSendMessages ? 'Mute Chat' : 'Allow Chat'}
                            </button>
                            {isCreator && (
                              <button
                                type="button"
                                onClick={() => handleMemberUpdate(m.id, { canInvite: !m.canInvite })}
                                className="font-semibold text-slate-600 hover:underline cursor-pointer dark:text-slate-300"
                              >
                                {m.canInvite ? 'Revoke Invite' : 'Allow Invite'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleMemberUpdate(m.id, { status: 'removed' })}
                              className="font-semibold text-red-600 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
      )}

      {/* Create Leader Room Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateRoom}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Create Private Leader Room
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Room Name *</label>
              <input
                type="text"
                required
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="e.g. Systems Research Core"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Description *</label>
              <textarea
                rows={2}
                required
                value={roomDesc}
                onChange={(e) => setRoomDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Public Leader Room Tags (visible to everyone, comma-separated)
              </label>
              <input
                type="text"
                value={roomTags}
                onChange={(e) => setRoomTags(e.target.value)}
                placeholder="e.g. AI Research, Core Council, Open Mentorship"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Room Icon (optional)
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setIconFile(e.target.files?.[0] || null)}
                className="mt-1 w-full text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
              Invite-only private community
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={allowMemberInvites}
                onChange={(e) => setAllowMemberInvites(e.target.checked)}
              />
              Allow promoted moderators to invite students
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
              >
                Create Room
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
