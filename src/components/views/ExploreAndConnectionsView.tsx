import React, { useEffect, useState } from 'react';
import {
  Check,
  Github,
  Linkedin,
  MessageSquare,
  Search,
  Send,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import type { ChatMessage, PublicStudent } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';

interface ExploreStudent extends PublicStudent {
  clubs: string[];
  isFollowing: boolean;
  connectionStatus: 'none' | 'sent' | 'incoming' | 'connected';
  connectionId: number | null;
}

interface ConnectionsPayload {
  accepted: { connectionId: number; student: PublicStudent }[];
  incoming: { connectionId: number; student: PublicStudent; createdAt: string }[];
  sent: { connectionId: number; student: PublicStudent; createdAt: string }[];
  followers: PublicStudent[];
  following: PublicStudent[];
}

interface ExploreAndConnectionsViewProps {
  mode: 'explore' | 'connections';
  initialDmPartnerId?: number | null;
  onViewStudent: (studentId: number) => void;
}

export const ExploreAndConnectionsView: React.FC<ExploreAndConnectionsViewProps> = ({
  mode,
  initialDmPartnerId,
  onViewStudent,
}) => {
  const { token, user, wsSubscribers } = useAuth();

  // Explore filters
  const [q, setQ] = useState('');
  const [college, setCollege] = useState('');
  const [branch, setBranch] = useState('');
  const [year, setYear] = useState('');
  const [skill, setSkill] = useState('');
  const [interest, setInterest] = useState('');
  const [project, setProject] = useState('');
  const [club, setClub] = useState('');
  const [students, setStudents] = useState<ExploreStudent[]>([]);
  const [loading, setLoading] = useState(true);

  // Connections tab
  const [connTab, setConnTab] = useState<'accepted' | 'incoming' | 'sent' | 'followers'>('accepted');
  const [connectionsData, setConnectionsData] = useState<ConnectionsPayload | null>(null);

  // Direct Messaging drawer
  const [dmPartner, setDmPartner] = useState<PublicStudent | null>(null);
  const [dmMessages, setDmMessages] = useState<ChatMessage[]>([]);
  const [dmText, setDmText] = useState('');
  const [dmChannelKey, setDmChannelKey] = useState<string | null>(null);

  const loadExplore = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (college) params.set('college', college);
      if (branch) params.set('branch', branch);
      if (year) params.set('year', year);
      if (skill) params.set('skill', skill);
      if (interest) params.set('interest', interest);
      if (project) params.set('project', project);
      if (club) params.set('club', club);

      const res = await apiFetch<{ students: ExploreStudent[] }>(`/api/students?${params.toString()}`, token);
      setStudents(res.students);
    } finally {
      setLoading(false);
    }
  };

  const loadConnections = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<ConnectionsPayload>('/api/connections', token);
      setConnectionsData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'explore') loadExplore();
    else loadConnections();
  }, [mode, token]);

  const openDm = async (partnerId: number) => {
    if (!token) return;
    const res = await apiFetch<{
      channelKey: string;
      partner: PublicStudent | null;
      messages: ChatMessage[];
    }>(`/api/dm/${partnerId}`, token);
    setDmChannelKey(res.channelKey);
    setDmPartner(res.partner);
    setDmMessages(res.messages);
  };

  useEffect(() => {
    if (initialDmPartnerId) {
      openDm(initialDmPartnerId);
    }
  }, [initialDmPartnerId]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'dm:message' && msg.channelKey === dmChannelKey && msg.message) {
        const incoming = msg.message as ChatMessage;
        setDmMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
      }
    };
    wsSubscribers.current.add(handler);
    return () => {
      wsSubscribers.current.delete(handler);
    };
  }, [dmChannelKey, wsSubscribers]);

  const sendDm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !dmPartner || !dmText.trim()) return;
    const text = dmText.trim();
    setDmText('');
    await apiFetch(`/api/dm/${dmPartner.id}`, token, {
      method: 'POST',
      body: JSON.stringify({ content: text }),
    });
  };

  const handleConnectRequest = async (recipientId: number) => {
    if (!token) return;
    await apiFetch('/api/connections/request', token, {
      method: 'POST',
      body: JSON.stringify({ recipientId }),
    });
    await loadExplore();
  };

  const handleRespondConnection = async (connectionId: number, decision: 'accepted' | 'rejected') => {
    if (!token) return;
    await apiFetch(`/api/connections/${connectionId}/respond`, token, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    if (mode === 'explore') await loadExplore();
    else await loadConnections();
  };

  const handleToggleFollow = async (studentId: number) => {
    if (!token) return;
    await apiFetch(`/api/follow/${studentId}`, token, { method: 'POST' });
    await loadExplore();
  };

  return (
    <div className="space-y-6">
      {mode === 'explore' ? (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Explore Verified Students
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Discover verified peers by college, branch, skills, interests, projects, and clubs. PRN numbers remain private.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadExplore();
              }}
              className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search name or keyword..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <input
                type="text"
                value={college}
                onChange={(e) => setCollege(e.target.value)}
                placeholder="Filter by College"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Filter by Branch"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="Academic Year (e.g. Third Year)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                value={skill}
                onChange={(e) => setSkill(e.target.value)}
                placeholder="Skill (e.g. React, Python)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                value={interest}
                onChange={(e) => setInterest(e.target.value)}
                placeholder="Interest (e.g. AI, Robotics)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                value={project}
                onChange={(e) => setProject(e.target.value)}
                placeholder="Project keyword"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={club}
                  onChange={(e) => setClub(e.target.value)}
                  placeholder="Club name"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 shrink-0 cursor-pointer dark:bg-blue-600"
                >
                  Apply
                </button>
              </div>
            </form>
          </div>

          {loading ? (
            <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ) : students.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No verified students match those filters yet.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {students.map((st) => (
                <div
                  key={st.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onViewStudent(st.id)}
                        className="flex items-center gap-3 text-left cursor-pointer"
                      >
                        <Avatar name={st.fullName} fileId={st.avatarFileId} size="md" isOnline={st.isOnline} />
                        <div>
                          <h2 className="text-sm font-bold text-slate-950 hover:underline dark:text-white">
                            {st.fullName}
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {st.collegeName} · {st.branch}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-2 text-slate-400">
                        {st.githubUrl && (
                          <a href={st.githubUrl} target="_blank" rel="noreferrer" className="hover:text-slate-900 dark:hover:text-white">
                            <Github className="h-4 w-4" />
                          </a>
                        )}
                        {st.linkedinUrl && (
                          <a href={st.linkedinUrl} target="_blank" rel="noreferrer" className="hover:text-blue-700 dark:hover:text-blue-400">
                            <Linkedin className="h-4 w-4" />
                          </a>
                        )}
                      </div>
                    </div>

                    <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {st.aboutMe || `${st.academicYear} student in ${st.branch}.`}
                    </p>

                    {st.skills.length > 0 && (
                      <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                        {st.skills.slice(0, 5).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onViewStudent(st.id)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                    >
                      Profile
                    </button>

                    {st.connectionStatus === 'none' && (
                      <button
                        type="button"
                        onClick={() => handleConnectRequest(st.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Connect
                      </button>
                    )}
                    {st.connectionStatus === 'sent' && (
                      <span className="text-xs font-medium text-slate-500">Request Sent</span>
                    )}
                    {st.connectionStatus === 'incoming' && st.connectionId && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRespondConnection(st.connectionId!, 'accepted')}
                          className="rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondConnection(st.connectionId!, 'rejected')}
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {st.connectionStatus === 'connected' && (
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        Connected
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => handleToggleFollow(st.id)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                    >
                      {st.isFollowing ? 'Following' : 'Follow'}
                    </button>

                    <button
                      type="button"
                      onClick={() => openDm(st.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                    >
                      <MessageSquare className="h-3.5 w-3.5" /> Message
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* My Connections View */
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                My Network &amp; Connections
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Manage connection requests, peers, followers, and direct messages.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  ['accepted', `Connections (${connectionsData?.accepted.length ?? 0})`],
                  ['incoming', `Pending Requests (${connectionsData?.incoming.length ?? 0})`],
                  ['sent', `Sent (${connectionsData?.sent.length ?? 0})`],
                  ['followers', `Followers (${connectionsData?.followers.length ?? 0})`],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setConnTab(tab)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    connTab === tab
                      ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            {connTab === 'accepted' && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {connectionsData?.accepted.length ? (
                  connectionsData.accepted.map(({ connectionId, student }) => (
                    <div key={connectionId} className="flex items-center justify-between gap-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => onViewStudent(student.id)}
                        className="flex items-center gap-3 text-left cursor-pointer"
                      >
                        <Avatar name={student.fullName} fileId={student.avatarFileId} size="md" isOnline={student.isOnline} />
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">{student.fullName}</p>
                          <p className="text-xs text-slate-500">
                            {student.collegeName} · {student.branch}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDm(student.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> Message
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="py-6 text-center text-sm text-slate-500">No accepted connections yet.</p>
                )}
              </div>
            )}

            {connTab === 'incoming' && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {connectionsData?.incoming.length ? (
                  connectionsData.incoming.map(({ connectionId, student }) => (
                    <div key={connectionId} className="flex items-center justify-between gap-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={student.fullName} fileId={student.avatarFileId} size="md" />
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">{student.fullName}</p>
                          <p className="text-xs text-slate-500">
                            {student.collegeName} · {student.branch}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRespondConnection(connectionId, 'accepted')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" /> Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondConnection(connectionId, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="py-6 text-center text-sm text-slate-500">No pending incoming connection requests.</p>
                )}
              </div>
            )}

            {connTab === 'sent' && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {connectionsData?.sent.length ? (
                  connectionsData.sent.map(({ connectionId, student }) => (
                    <div key={connectionId} className="flex items-center justify-between gap-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={student.fullName} fileId={student.avatarFileId} size="md" />
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">{student.fullName}</p>
                          <p className="text-xs text-slate-500">
                            {student.collegeName} · {student.branch}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-slate-500">Awaiting response</span>
                    </div>
                  ))
                ) : (
                  <p className="py-6 text-center text-sm text-slate-500">No sent pending requests.</p>
                )}
              </div>
            )}

            {connTab === 'followers' && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {connectionsData?.followers.length ? (
                  connectionsData.followers.map((student) => (
                    <div key={student.id} className="flex items-center justify-between gap-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={student.fullName} fileId={student.avatarFileId} size="md" />
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">{student.fullName}</p>
                          <p className="text-xs text-slate-500">
                            {student.collegeName} · {student.branch}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onViewStudent(student.id)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                      >
                        View Profile
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="py-6 text-center text-sm text-slate-500">No followers yet.</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Real-Time Direct Messaging Drawer */}
      {dmPartner && (
        <div className="fixed bottom-4 right-4 z-50 flex h-[440px] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 bg-indigo-950 px-4 py-3 text-white dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Avatar name={dmPartner.fullName} fileId={dmPartner.avatarFileId} size="sm" isOnline={dmPartner.isOnline} />
              <div>
                <p className="text-xs font-bold">{dmPartner.fullName}</p>
                <p className="text-[11px] text-indigo-200">{dmPartner.collegeName}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDmPartner(null)}
              className="rounded p-1 text-indigo-200 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {dmMessages.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-500">
                Start a direct conversation with {dmPartner.fullName}.
              </p>
            ) : (
              dmMessages.map((m) => {
                const mine = m.senderId === user?.id;
                return (
                  <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[80%] rounded-lg px-3 py-2 text-xs ${
                        mine
                          ? 'bg-indigo-900 text-white dark:bg-blue-600'
                          : 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {m.content}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={sendDm} className="flex gap-2 border-t border-slate-200 p-3 dark:border-slate-800">
            <input
              type="text"
              value={dmText}
              onChange={(e) => setDmText(e.target.value)}
              placeholder="Write a message..."
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center rounded-lg bg-indigo-900 px-3 py-1.5 text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
