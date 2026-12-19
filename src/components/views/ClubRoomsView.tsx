import React, { useEffect, useState } from 'react';
import { Calendar, FileText, Lock, Megaphone, Plus, Send, Users, Video } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, apiFormFetch, protectedFileUrl } from '../../lib/api.ts';
import type { ChatMessage, MeetingItem, PublicStudent } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';
import { VideoMeetingRoom } from './VideoMeetingRoom.tsx';

interface ClubSummary {
  id: number;
  leaderId: number;
  name: string;
  category: string;
  collegeAffiliation: string;
  description: string;
  logoFileId: number | null;
  isPrivate: boolean;
  isOfficialApproved: boolean;
  isActualMember?: boolean;
  memberCount: number;
  leader: PublicStudent | null;
  myMembership: { id: number; role: string; status: string } | null;
}

interface ClubDetail {
  club: ClubSummary & { tags?: string[] };
  myMembership: { id: number; role: string; status: string } | null;
  isApprovedMember: boolean;
  members: { id: number; userId: number; role: string; status: string; student: PublicStudent | null }[];
  events: {
    id: number;
    title: string;
    description: string;
    eventDate: string;
    location: string;
    registrationsCount: number;
    registeredByMe: boolean;
  }[];
  messages: ChatMessage[];
  files: { id: number; originalName: string }[];
  meetings: MeetingItem[];
}

export const ClubRoomsView: React.FC = () => {
  const { token, user, profile, subscribeRoom, unsubscribeRoom, wsSubscribers } = useAuth();
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [selectedClubId, setSelectedClubId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ClubDetail | null>(null);
  const [tab, setTab] = useState<'discussions' | 'events' | 'members'>('discussions');
  const [activeMeetingSlug, setActiveMeetingSlug] = useState<string | null>(null);

  // Create Club Modal
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Coding Club');
  const [collegeAffiliation, setCollegeAffiliation] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [tagsInput, setTagsInput] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Leader Creation Access Request State
  const [hasPendingAccessReq, setHasPendingAccessReq] = useState(false);
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [accessReason, setAccessReason] = useState('');
  const [accessMessage, setAccessMessage] = useState<string | null>(null);

  // In-room Tags editor
  const [editingTags, setEditingTags] = useState(false);
  const [tagsDraft, setTagsDraft] = useState('');

  // Event & Message Forms
  const [msgText, setMsgText] = useState('');
  const [isAnnouncement, setIsAnnouncement] = useState(false);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [evTitle, setEvTitle] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evDate, setEvDate] = useState('');
  const [evLoc, setEvLoc] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadClubs = async () => {
    if (!token) return;
    const [res, reqRes] = await Promise.all([
      apiFetch<{ clubs: ClubSummary[] }>('/api/clubs', token),
      apiFetch<{ requests: { requestType: string; status: string }[] }>('/api/governance/my-requests', token),
    ]);
    setClubs(res.clubs);
    setHasPendingAccessReq(
      reqRes.requests.some(
        (r) => r.status === 'pending' && (r.requestType === 'club' || r.requestType === 'both')
      )
    );
  };

  const loadClubDetail = async (id: number) => {
    if (!token) return;
    try {
      setError(null);
      const res = await apiFetch<ClubDetail>(`/api/clubs/${id}`, token);
      setDetail(res);
      setTagsDraft((res.club.tags || []).join(', '));
      setEditingTags(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enter this Club Room.');
      setSelectedClubId(null);
      setDetail(null);
    }
  };

  useEffect(() => {
    loadClubs();
  }, [token]);

  useEffect(() => {
    if (!selectedClubId) return;
    loadClubDetail(selectedClubId);
    const key = `club:${selectedClubId}`;
    subscribeRoom(key);
    return () => unsubscribeRoom(key);
  }, [selectedClubId]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'room:message' && msg.scopeType === 'club' && msg.scopeId === selectedClubId && msg.message) {
        const incoming = msg.message as ChatMessage;
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.some((m) => m.id === incoming.id)
                  ? prev.messages
                  : [...prev.messages, incoming],
              }
            : prev
        );
      }
    };
    wsSubscribers.current.add(handler);
    return () => {
      wsSubscribers.current.delete(handler);
    };
  }, [selectedClubId, wsSubscribers]);

  const handleCreateClub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    setModalError(null);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('name', name.trim());
      fd.append('category', category);
      fd.append('collegeAffiliation', collegeAffiliation.trim());
      fd.append('description', description.trim());
      fd.append('isPrivate', String(isPrivate));
      fd.append('tags', tagsInput);
      if (logoFile) fd.append('logo', logoFile);

      const res = await apiFormFetch('/api/clubs', token, fd);
      const text = await res.text();
      let data: { error?: string; club?: ClubSummary } = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: res.statusText || 'Server error while creating club.' };
      }

      if (!res.ok || !data.club) {
        const msg = data.error || 'Could not create official club.';
        setModalError(msg);
        setError(msg);
        return;
      }
      setShowCreate(false);
      setName('');
      setCollegeAffiliation('');
      setDescription('');
      setIsPrivate(false);
      setTagsInput('');
      setLogoFile(null);
      await loadClubs();
      setSelectedClubId(data.club.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error while creating club.';
      setModalError(msg);
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestCreationAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    await apiFetch('/api/governance/request-access', token, {
      method: 'POST',
      body: JSON.stringify({ requestType: 'club', reason: accessReason }),
    });
    setShowAccessModal(false);
    setAccessReason('');
    setAccessMessage('Your request was sent to the Overall Club Leader. Once approved, you can create Club Rooms.');
    await loadClubs();
  };

  const handleSaveClubTags = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedClubId) return;
    await apiFetch(`/api/clubs/${selectedClubId}/tags`, token, {
      method: 'PATCH',
      body: JSON.stringify({ tags: tagsDraft }),
    });
    setEditingTags(false);
    await loadClubDetail(selectedClubId);
  };

  const handleJoinClub = async (clubId: number) => {
    if (!token) return;
    await apiFetch(`/api/clubs/${clubId}/join`, token, { method: 'POST' });
    await loadClubs();
    if (selectedClubId === clubId) await loadClubDetail(clubId);
  };

  const handleUpdateMember = async (memberId: number, patch: { status?: string; role?: string }) => {
    if (!token || !selectedClubId) return;
    await apiFetch(`/api/clubs/${selectedClubId}/members/${memberId}`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadClubDetail(selectedClubId);
  };

  const handleSendClubMsg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedClubId || (!msgText.trim() && !docFile)) return;
    const fd = new FormData();
    fd.append('content', msgText.trim());
    fd.append('isAnnouncement', String(isAnnouncement));
    fd.append('channelName', isAnnouncement ? 'announcements' : 'general');
    if (docFile) fd.append('file', docFile);

    const res = await apiFormFetch(`/api/clubs/${selectedClubId}/messages`, token, fd);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.some((m) => m.id === data.message.id)
                  ? prev.messages
                  : [...prev.messages, data.message as ChatMessage],
              }
            : prev
        );
      }
      setMsgText('');
      setDocFile(null);
      setIsAnnouncement(false);
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not send club message.');
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedClubId) return;
    await apiFetch(`/api/clubs/${selectedClubId}/events`, token, {
      method: 'POST',
      body: JSON.stringify({ title: evTitle, description: evDesc, eventDate: evDate, location: evLoc }),
    });
    setEvTitle('');
    setEvDesc('');
    setEvDate('');
    setEvLoc('');
    await loadClubDetail(selectedClubId);
  };

  const handleToggleEventReg = async (eventId: number) => {
    if (!token || !selectedClubId) return;
    await apiFetch(`/api/clubs/events/${eventId}/register`, token, { method: 'POST' });
    await loadClubDetail(selectedClubId);
  };

  const handleStartClubMeeting = async () => {
    if (!token || !detail) return;
    const res = await apiFetch<{ meeting: MeetingItem }>('/api/meetings', token, {
      method: 'POST',
      body: JSON.stringify({
        scopeType: 'club',
        scopeId: detail.club.id,
        title: `${detail.club.name} — Club Session`,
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
          if (selectedClubId) loadClubDetail(selectedClubId);
        }}
      />
    );
  }

  const canCreateOfficialClub = Boolean(
    user?.canCreateClub || user?.isClubLeaderVerified || user?.isGlobalClubLeader || user?.role === 'admin'
  );
  const isLeaderOrMod =
    detail &&
    (detail.club.leaderId === user?.id ||
      (detail.myMembership?.role === 'moderator' && detail.myMembership.status === 'approved'));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Official College Club Rooms
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Explore verified college clubs, request membership, RSVP for events, and collaborate inside your rooms.
          </p>
        </div>

        {canCreateOfficialClub ? (
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              if (!collegeAffiliation && profile?.collegeName) {
                setCollegeAffiliation(profile.collegeName);
              }
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
          >
            <Plus className="h-4 w-4" /> Create Official Club
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowAccessModal(true)}
            disabled={hasPendingAccessReq}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-900 px-4 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 disabled:opacity-60 cursor-pointer dark:border-blue-400 dark:text-blue-400 dark:hover:bg-slate-800"
          >
            <Lock className="h-3.5 w-3.5" />
            {hasPendingAccessReq ? 'Club Creation Access Pending Leader' : 'Request Club Creation Access'}
          </button>
        )}
      </div>

      {!canCreateOfficialClub && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          The Overall Club Leader must grant you Club Creation access before you can create a new Club Room.
        </div>
      )}

      {accessMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {accessMessage}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {!selectedClubId ? (
        clubs.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
            <p className="text-sm text-slate-500">
              No official college clubs have been registered yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {clubs.map((c) => (
              <div
                key={c.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-center gap-3">
                    <Avatar name={c.name} fileId={c.logoFileId} size="md" />
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                        {c.name}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {c.category} · {c.collegeAffiliation}
                        {c.isPrivate ? ' · Private Club' : ''}
                      </p>
                      {!c.isOfficialApproved && (
                        <p className="mt-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          Disabled / Pending Approval
                        </p>
                      )}
                    </div>
                  </div>
                  <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {c.description}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">
                    Leader: {c.leader?.fullName || 'Verified Leader'} ·{' '}
                    <span className="tabular-nums">{c.memberCount}</span> members
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSelectedClubId(c.id)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                  >
                    {c.isPrivate && !c.isActualMember ? 'Private Room' : 'View Club'}
                  </button>
                  {!c.myMembership ? (
                    <button
                      type="button"
                      onClick={() => handleJoinClub(c.id)}
                      className="rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                    >
                      Request to Join
                    </button>
                  ) : (
                    <span className="text-xs font-semibold capitalize text-blue-700 dark:text-blue-400">
                      {c.myMembership.status}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        detail && (
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => {
                setSelectedClubId(null);
                setDetail(null);
              }}
              className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
            >
              All Club Rooms
            </button>

            {!detail.club.isOfficialApproved && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                Pending administrator approval. Once an admin approves this club in the Admin Console, it will become visible to all verified students.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-4">
                <Avatar name={detail.club.name} fileId={detail.club.logoFileId} size="lg" />
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                    {detail.club.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {detail.club.category} · {detail.club.collegeAffiliation} · Leader:{' '}
                    {detail.club.leader?.fullName}
                    {detail.club.isPrivate ? ' · Private Club Room' : ''}
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {detail.club.description}
                  </p>
                  {detail.isApprovedMember && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-500">Room-Only Tags (Valid only in this club):</span>
                      {!editingTags ? (
                        <>
                          {(detail.club.tags || []).length > 0 ? (
                            <span className="flex flex-wrap gap-2 font-semibold text-indigo-800 dark:text-blue-400">
                              {(detail.club.tags || []).map((t) => (
                                <span key={t}>#{t}</span>
                              ))}
                            </span>
                          ) : (
                            <span className="text-slate-400">None</span>
                          )}
                          {isLeaderOrMod && (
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
                        <form onSubmit={handleSaveClubTags} className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            value={tagsDraft}
                            onChange={(e) => setTagsDraft(e.target.value)}
                            placeholder="e.g. sprint, hardware-lab, mentors"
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
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!detail.myMembership && (
                  <button
                    type="button"
                    onClick={() => handleJoinClub(detail.club.id)}
                    className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                  >
                    Request Membership
                  </button>
                )}
                {detail.myMembership?.status === 'invited' && (
                  <button
                    type="button"
                    onClick={() => handleJoinClub(detail.club.id)}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Accept Club Invitation
                  </button>
                )}
                {detail.isApprovedMember && (
                  <button
                    type="button"
                    onClick={handleStartClubMeeting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                  >
                    <Video className="h-3.5 w-3.5" /> Start Club Meeting
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
              {(
                [
                  ['discussions', 'Announcements & Discussions'],
                  ['events', `Events (${detail.events.length})`],
                  ['members', `Members (${detail.members.length})`],
                ] as const
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    tab === t
                      ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'discussions' && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                {detail.isApprovedMember && (
                  <form onSubmit={handleSendClubMsg} className="space-y-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                    <textarea
                      rows={2}
                      value={msgText}
                      onChange={(e) => setMsgText(e.target.value)}
                      placeholder="Post in club discussion or attach a resource..."
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-4">
                        <input
                          type="file"
                          onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                          className="text-xs text-slate-600 dark:text-slate-300"
                        />
                        {isLeaderOrMod && (
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900 dark:text-blue-400">
                            <input
                              type="checkbox"
                              checked={isAnnouncement}
                              onChange={(e) => setIsAnnouncement(e.target.checked)}
                            />
                            Official Announcement
                          </label>
                        )}
                      </div>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                      >
                        <Send className="h-3.5 w-3.5" /> Post
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-4">
                  {detail.messages.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      {detail.isApprovedMember
                        ? 'No announcements or messages yet.'
                        : 'Join this club to view full member discussions.'}
                    </p>
                  ) : (
                    detail.messages.map((m) => (
                      <div key={m.id} className="border-b border-slate-100 pb-3 last:border-0 dark:border-slate-800">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {m.sender?.fullName || 'Member'}
                          </span>
                          {m.isAnnouncement && (
                            <span className="inline-flex items-center gap-1 font-semibold text-indigo-900 dark:text-blue-400">
                              <Megaphone className="h-3 w-3" /> Announcement
                            </span>
                          )}
                          <span className="text-slate-400">{new Date(m.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="mt-1 text-sm text-slate-800 dark:text-slate-200">{m.content}</p>
                        {m.attachmentFileId && (
                          <a
                            href={protectedFileUrl(m.attachmentFileId, token) || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
                          >
                            <FileText className="h-3.5 w-3.5" /> View Document
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === 'events' && (
              <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                {isLeaderOrMod && (
                  <form onSubmit={handleCreateEvent} className="grid grid-cols-1 gap-3 border-b border-slate-200 pb-5 sm:grid-cols-2 dark:border-slate-800">
                    <input
                      type="text"
                      required
                      value={evTitle}
                      onChange={(e) => setEvTitle(e.target.value)}
                      placeholder="Event title"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="date"
                      required
                      value={evDate}
                      onChange={(e) => setEvDate(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="text"
                      required
                      value={evLoc}
                      onChange={(e) => setEvLoc(e.target.value)}
                      placeholder="Venue or Meeting Link"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="text"
                      required
                      value={evDesc}
                      onChange={(e) => setEvDesc(e.target.value)}
                      placeholder="Short event summary"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                      >
                        Publish Event
                      </button>
                    </div>
                  </form>
                )}

                {detail.events.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">No upcoming club events.</p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {detail.events.map((ev) => (
                      <div key={ev.id} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{ev.title}</h3>
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                            <Calendar className="h-3.5 w-3.5" />
                            <span>
                              {ev.eventDate} · {ev.location} · <span className="tabular-nums">{ev.registrationsCount}</span> registered
                            </span>
                          </p>
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{ev.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleEventReg(ev.id)}
                          className={`rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer ${
                            ev.registeredByMe
                              ? 'border border-emerald-700 text-emerald-700 dark:text-emerald-400'
                              : 'bg-indigo-900 text-white hover:bg-blue-700 dark:bg-blue-600'
                          }`}
                        >
                          {ev.registeredByMe ? 'Registered' : 'Register'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'members' && (
              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white p-6 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {detail.members.map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                      <Avatar name={m.student?.fullName || 'Student'} fileId={m.student?.avatarFileId} size="sm" />
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {m.student?.fullName || `User #${m.userId}`}
                        </p>
                        <p className="text-xs text-slate-500">
                          {m.role} · {m.status} · {m.student?.branch}
                        </p>
                      </div>
                    </div>

                    {isLeaderOrMod && m.userId !== detail.club.leaderId && (
                      <div className="flex items-center gap-2 text-xs">
                        {m.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleUpdateMember(m.id, { status: 'approved' })}
                              className="rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateMember(m.id, { status: 'rejected' })}
                              className="rounded-lg border border-slate-300 px-3 py-1 font-semibold cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {m.status === 'approved' && detail.club.leaderId === user?.id && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateMember(m.id, {
                                role: m.role === 'moderator' ? 'member' : 'moderator',
                              })
                            }
                            className="font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                          >
                            {m.role === 'moderator' ? 'Remove Mod' : 'Assign Mod'}
                          </button>
                        )}
                        {m.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateMember(m.id, { status: 'removed' })}
                            className="font-semibold text-red-600 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      )}

      {/* Create Club Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateClub}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <div>
              <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                {canCreateOfficialClub ? 'Launch Official Club Room' : 'Propose Official Club Room'}
              </h2>
              {!canCreateOfficialClub && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Your club proposal will be sent to platform administrators for official approval before opening to all students.
                </p>
              )}
            </div>

            {modalError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                {modalError}
              </div>
            )}

            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Club Name (e.g. Robotics Society)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="Coding Club">Coding Club</option>
              <option value="Robotics Club">Robotics Club</option>
              <option value="AI/ML Club">AI/ML Club</option>
              <option value="Entrepreneurship Cell">Entrepreneurship Cell</option>
              <option value="Technical Society">Technical Society</option>
              <option value="Cultural Club">Cultural Club</option>
              <option value="Photography Club">Photography Club</option>
              <option value="Sports Club">Sports Club</option>
            </select>
            <input
              type="text"
              required
              value={collegeAffiliation}
              onChange={(e) => setCollegeAffiliation(e.target.value)}
              placeholder="College Affiliation"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <textarea
              rows={2}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Club mission and activities..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Club-only tags (comma-separated, valid only inside this room)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Private Club Room (only approved members can enter; Overall Club Leader &amp; Admins manage externally and cannot enter inside)
              </span>
            </label>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Club Logo (optional)</label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                className="mt-1 w-full text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setShowCreate(false);
                  setModalError(null);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer dark:bg-blue-600"
              >
                {submitting ? 'Creating...' : 'Create Club'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Request Creation Access Modal */}
      {showAccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleRequestCreationAccess}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Request Club Creation Access
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Before creating a Club Room, the Overall Club Leader must grant you access. Describe the club you want to launch.
            </p>
            <textarea
              rows={3}
              required
              value={accessReason}
              onChange={(e) => setAccessReason(e.target.value)}
              placeholder="e.g. Launching the Cyber Security Guild for CS/IT students..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAccessModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold cursor-pointer dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
              >
                Send Request to Leader
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
