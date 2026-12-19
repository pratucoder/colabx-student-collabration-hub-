import React, { useEffect, useState } from 'react';
import {
  Archive,
  Calendar,
  CheckSquare,
  FileText,
  FolderGit2,
  Lock,
  Plus,
  Send,
  Shield,
  Trash2,
  UserPlus,
  Video,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, apiFormFetch, protectedFileUrl } from '../../lib/api.ts';
import type { ChatMessage, MeetingItem, PublicStudent } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';
import { VideoMeetingRoom } from './VideoMeetingRoom.tsx';

interface TeamSummary {
  id: number;
  creatorId: number;
  teamName: string;
  projectTitle: string;
  projectDescription: string;
  teamObjective: string;
  maxMembers: number;
  startDate: string;
  endDate: string;
  category: string;
  visibility: 'public' | 'private';
  requiredSkills: string[];
  status: 'active' | 'completed' | 'archived';
  retainArchiveAccess: boolean;
  restrictFileUploads: boolean;
  memberCount: number;
  creator: PublicStudent | null;
  myMembership: {
    id: number;
    teamRole: string;
    permissionLevel: string;
    canUploadFiles: boolean;
    status: string;
  } | null;
}

interface TeamDetail {
  team: TeamSummary & { tags?: string[] };
  isApproved: boolean;
  members: {
    id: number;
    userId: number;
    teamRole: string;
    permissionLevel: string;
    canUploadFiles: boolean;
    status: string;
    student: PublicStudent | null;
  }[];
  tasks: {
    id: number;
    title: string;
    description: string;
    assigneeId: number | null;
    status: 'todo' | 'in_progress' | 'done';
    dueDate: string | null;
  }[];
  messages: ChatMessage[];
  files: { id: number; originalName: string }[];
  meetings: MeetingItem[];
}

export const TeamRoomsView: React.FC<{ initialTeamId?: number | null }> = ({ initialTeamId }) => {
  const { token, user, subscribeRoom, unsubscribeRoom, wsSubscribers } = useAuth();
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(initialTeamId || null);
  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [tab, setTab] = useState<'tasks' | 'chat' | 'members' | 'settings'>('tasks');
  const [activeMeetingSlug, setActiveMeetingSlug] = useState<string | null>(null);

  // Create Team Modal
  const [showCreate, setShowCreate] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [teamObjective, setTeamObjective] = useState('');
  const [maxMembers, setMaxMembers] = useState(5);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
  );
  const [category, setCategory] = useState('Hackathon Team');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [requiredSkills, setRequiredSkills] = useState('');
  const [tagsInput, setTagsInput] = useState('');

  // Leader Creation Access Request State
  const [hasPendingAccessReq, setHasPendingAccessReq] = useState(false);
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [accessReason, setAccessReason] = useState('');
  const [accessMessage, setAccessMessage] = useState<string | null>(null);

  // In-room Tags editor
  const [editingTags, setEditingTags] = useState(false);
  const [tagsDraft, setTagsDraft] = useState('');

  // Task & Chat & Invite State
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [msgText, setMsgText] = useState('');
  const [msgFile, setMsgFile] = useState<File | null>(null);
  const [allStudents, setAllStudents] = useState<PublicStudent[]>([]);
  const [inviteId, setInviteId] = useState('');
  const [extendDate, setExtendDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadTeams = async () => {
    if (!token) return;
    const [res, reqRes] = await Promise.all([
      apiFetch<{ teams: TeamSummary[] }>('/api/teams', token),
      apiFetch<{ requests: { requestType: string; status: string }[] }>('/api/governance/my-requests', token),
    ]);
    setTeams(res.teams);
    setHasPendingAccessReq(
      reqRes.requests.some(
        (r) => r.status === 'pending' && (r.requestType === 'team' || r.requestType === 'both')
      )
    );
  };

  const loadDetail = async (id: number) => {
    if (!token) return;
    const res = await apiFetch<TeamDetail>(`/api/teams/${id}`, token);
    setDetail(res);
    setExtendDate(res.team.endDate);
    setTagsDraft((res.team.tags || []).join(', '));
    setEditingTags(false);
  };

  useEffect(() => {
    if (!token) return;
    loadTeams();
    apiFetch<{ students: PublicStudent[] }>('/api/students', token)
      .then((r) => setAllStudents(r.students))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!selectedTeamId) return;
    loadDetail(selectedTeamId);
    const key = `team:${selectedTeamId}`;
    subscribeRoom(key);
    return () => unsubscribeRoom(key);
  }, [selectedTeamId]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'room:message' && msg.scopeType === 'team' && msg.scopeId === selectedTeamId && msg.message) {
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
  }, [selectedTeamId, wsSubscribers]);

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    try {
      const res = await apiFetch<{ team: TeamSummary }>('/api/teams', token, {
        method: 'POST',
        body: JSON.stringify({
          teamName,
          projectTitle,
          projectDescription,
          teamObjective,
          maxMembers,
          startDate,
          endDate,
          category,
          visibility,
          requiredSkills,
          tags: tagsInput,
        }),
      });
      setShowCreate(false);
      setTeamName('');
      setProjectTitle('');
      setProjectDescription('');
      setTeamObjective('');
      setTagsInput('');
      await loadTeams();
      setSelectedTeamId(res.team.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create Team Room.');
    }
  };

  const handleRequestTeamAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    await apiFetch('/api/governance/request-access', token, {
      method: 'POST',
      body: JSON.stringify({ requestType: 'team', reason: accessReason }),
    });
    setShowAccessModal(false);
    setAccessReason('');
    setAccessMessage('Your Team Room creation request was sent to the Overall Club Leader.');
    await loadTeams();
  };

  const handleSaveTeamTags = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedTeamId) return;
    await apiFetch(`/api/teams/${selectedTeamId}/tags`, token, {
      method: 'PATCH',
      body: JSON.stringify({ tags: tagsDraft }),
    });
    setEditingTags(false);
    await loadDetail(selectedTeamId);
  };

  const handleJoinTeam = async (teamId: number) => {
    if (!token) return;
    await apiFetch(`/api/teams/${teamId}/join`, token, { method: 'POST' });
    await loadTeams();
    if (selectedTeamId === teamId) await loadDetail(teamId);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedTeamId || !taskTitle.trim()) return;
    await apiFetch(`/api/teams/${selectedTeamId}/tasks`, token, {
      method: 'POST',
      body: JSON.stringify({
        title: taskTitle.trim(),
        assigneeId: taskAssignee ? Number(taskAssignee) : null,
        dueDate: taskDue || null,
      }),
    });
    setTaskTitle('');
    setTaskDue('');
    await loadDetail(selectedTeamId);
  };

  const handleUpdateTaskStatus = async (taskId: number, status: 'todo' | 'in_progress' | 'done') => {
    if (!token || !selectedTeamId) return;
    await apiFetch(`/api/teams/${selectedTeamId}/tasks/${taskId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadDetail(selectedTeamId);
  };

  const handleSendTeamMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedTeamId || (!msgText.trim() && !msgFile)) return;
    setError(null);
    const fd = new FormData();
    fd.append('content', msgText.trim());
    if (msgFile) fd.append('file', msgFile);
    const res = await apiFormFetch(`/api/teams/${selectedTeamId}/messages`, token, fd);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not send message.');
      return;
    }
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
    setMsgFile(null);
  };

  const handleCreatorMemberPatch = async (
    memberId: number,
    patch: { status?: string; teamRole?: string; permissionLevel?: string; canUploadFiles?: boolean }
  ) => {
    if (!token || !selectedTeamId) return;
    await apiFetch(`/api/teams/${selectedTeamId}/members/${memberId}`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadDetail(selectedTeamId);
  };

  const handleUpdateSettings = async (patch: {
    endDate?: string;
    status?: string;
    retainArchiveAccess?: boolean;
    restrictFileUploads?: boolean;
  }) => {
    if (!token || !selectedTeamId) return;
    await apiFetch(`/api/teams/${selectedTeamId}/settings`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadDetail(selectedTeamId);
    await loadTeams();
  };

  const handleDeleteTeam = async () => {
    if (!token || !selectedTeamId) return;
    await apiFetch(`/api/teams/${selectedTeamId}`, token, { method: 'DELETE' });
    setSelectedTeamId(null);
    setDetail(null);
    await loadTeams();
  };

  const handleStartTeamMeeting = async () => {
    if (!token || !detail) return;
    const res = await apiFetch<{ meeting: MeetingItem }>('/api/meetings', token, {
      method: 'POST',
      body: JSON.stringify({
        scopeType: 'team',
        scopeId: detail.team.id,
        title: `${detail.team.teamName} — Project Sync`,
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
          if (selectedTeamId) loadDetail(selectedTeamId);
        }}
      />
    );
  }

  const isCreator = detail?.team.creatorId === user?.id;
  const isMod = detail?.members.some(
    (m) => m.userId === user?.id && m.permissionLevel === 'moderator' && m.status === 'approved'
  );
  const canCreateTeamRoom = Boolean(
    user?.canCreateTeam || user?.isGlobalClubLeader || user?.role === 'admin'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Temporary Project Team Rooms
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Time-boxed spaces for hackathons, mini-projects, research, and startups with creator-owned permissions.
          </p>
        </div>
        {canCreateTeamRoom ? (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
          >
            <Plus className="h-4 w-4" /> Create Team Room
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowAccessModal(true)}
            disabled={hasPendingAccessReq}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-900 px-4 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 disabled:opacity-60 cursor-pointer dark:border-blue-400 dark:text-blue-400 dark:hover:bg-slate-800"
          >
            <Lock className="h-3.5 w-3.5" />
            {hasPendingAccessReq ? 'Team Creation Access Pending Leader' : 'Request Team Creation Access'}
          </button>
        )}
      </div>

      {!canCreateTeamRoom && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          The Overall Club Leader must grant you Team Creation access before you can create a new Team Room.
        </div>
      )}

      {accessMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {accessMessage}
        </div>
      )}

      {!selectedTeamId ? (
        teams.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
            <p className="text-sm text-slate-500">
              No Team Rooms created yet. Launch a temporary project team to start collaborating.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {teams.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>{t.category}</span>
                    <span
                      className={`font-semibold capitalize ${
                        t.status === 'active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <h2 className="mt-2 font-display text-base font-bold text-slate-950 dark:text-white">
                    {t.teamName}
                  </h2>
                  <p className="text-xs font-semibold text-indigo-900 dark:text-blue-400">
                    {t.projectTitle}
                  </p>
                  <p className="mt-2 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                    {t.projectDescription}
                  </p>
                  <p className="mt-2.5 text-xs text-slate-500 tabular-nums">
                    {t.startDate} → {t.endDate} · {t.memberCount}/{t.maxMembers} members
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSelectedTeamId(t.id)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                  >
                    Open Team
                  </button>
                  {!t.myMembership && t.status === 'active' ? (
                    <button
                      type="button"
                      onClick={() => handleJoinTeam(t.id)}
                      className="rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                    >
                      Request to Join
                    </button>
                  ) : (
                    <span className="text-xs font-semibold capitalize text-blue-700 dark:text-blue-400">
                      {t.myMembership?.status || t.status}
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
                setSelectedTeamId(null);
                setDetail(null);
              }}
              className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
            >
              All Team Rooms
            </button>

            <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <FolderGit2 className="h-4 w-4 text-violet-700 dark:text-violet-400" />
                  <span>
                    {detail.team.category} · {detail.team.visibility} · Status:{' '}
                    <strong className="uppercase">{detail.team.status}</strong>
                  </span>
                </div>
                <h2 className="mt-1.5 font-display text-2xl font-bold text-slate-950 dark:text-white">
                  {detail.team.teamName} — {detail.team.projectTitle}
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {detail.team.projectDescription}
                </p>
                <p className="mt-2 text-xs text-slate-500 tabular-nums">
                  Objective: {detail.team.teamObjective} · Timeline: {detail.team.startDate} to {detail.team.endDate}
                </p>
                {detail.isApproved && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-500">Room-Only Tags (Valid only in this team):</span>
                    {!editingTags ? (
                      <>
                        {(detail.team.tags || []).length > 0 ? (
                          <span className="flex flex-wrap gap-2 font-semibold text-indigo-800 dark:text-blue-400">
                            {(detail.team.tags || []).map((t) => (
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
                      <form onSubmit={handleSaveTeamTags} className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          value={tagsDraft}
                          onChange={(e) => setTagsDraft(e.target.value)}
                          placeholder="e.g. sprint-2, backend-api, pitch-deck"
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

              <div className="flex items-center gap-2">
                {detail.isApproved && (
                  <button
                    type="button"
                    onClick={handleStartTeamMeeting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                  >
                    <Video className="h-3.5 w-3.5" /> Start Team Meeting
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
              {(
                [
                  ['tasks', `Tasks (${detail.tasks.length})`],
                  ['chat', 'Team Chat & Files'],
                  ['members', `Members (${detail.members.length}/${detail.team.maxMembers})`],
                  ...(isCreator ? ([['settings', 'Creator Controls']] as const) : []),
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

            {/* Tasks Tab */}
            {tab === 'tasks' && detail.isApproved && (
              <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <form onSubmit={handleCreateTask} className="grid grid-cols-1 gap-3 border-b border-slate-200 pb-4 sm:grid-cols-4 dark:border-slate-800">
                  <input
                    type="text"
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="New task title..."
                    className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <select
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="">Assign member...</option>
                    {detail.members
                      .filter((m) => m.status === 'approved')
                      .map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.student?.fullName}
                        </option>
                      ))}
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={taskDue}
                      onChange={(e) => setTaskDue(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-indigo-900 px-3 py-2 text-xs font-semibold text-white shrink-0 cursor-pointer dark:bg-blue-600"
                    >
                      Add
                    </button>
                  </div>
                </form>

                {/* Progress summary */}
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckSquare className="h-4 w-4 text-emerald-700" />
                    Progress:{' '}
                    <span className="tabular-nums">
                      {detail.tasks.filter((t) => t.status === 'done').length}/{detail.tasks.length}
                    </span>{' '}
                    completed
                  </span>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {detail.tasks.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">No tasks created yet.</p>
                  ) : (
                    detail.tasks.map((tk) => {
                      const assignee = detail.members.find((m) => m.userId === tk.assigneeId)?.student;
                      return (
                        <div key={tk.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">{tk.title}</p>
                            <p className="text-xs text-slate-500">
                              Assignee: {assignee?.fullName || 'Unassigned'}
                              {tk.dueDate && <> · Due <span className="tabular-nums">{tk.dueDate}</span></>}
                            </p>
                          </div>
                          <select
                            value={tk.status}
                            onChange={(e) =>
                              handleUpdateTaskStatus(tk.id, e.target.value as 'todo' | 'in_progress' | 'done')
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          >
                            <option value="todo">To Do</option>
                            <option value="in_progress">In Progress</option>
                            <option value="done">Done</option>
                          </select>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Chat & Files Tab */}
            {tab === 'chat' && detail.isApproved && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
                  <div className="max-h-96 flex-1 space-y-3 overflow-y-auto pb-4">
                    {detail.messages.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">No team messages yet.</p>
                    ) : (
                      detail.messages.map((m) => (
                        <div key={m.id} className="text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {m.sender?.fullName}:{' '}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">{m.content}</span>
                          {m.attachmentFileId && (
                            <a
                              href={protectedFileUrl(m.attachmentFileId, token) || '#'}
                              target="_blank"
                              rel="noreferrer"
                              className="ml-2 font-semibold text-blue-700 hover:underline dark:text-blue-400"
                            >
                              [File]
                            </a>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  <form onSubmit={handleSendTeamMessage} className="flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <input
                      type="text"
                      value={msgText}
                      onChange={(e) => setMsgText(e.target.value)}
                      placeholder="Message team..."
                      className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="file"
                      onChange={(e) => setMsgFile(e.target.files?.[0] || null)}
                      className="text-xs text-slate-500"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-900 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                    >
                      <Send className="h-3.5 w-3.5" /> Send
                    </button>
                  </form>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
                  <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white">
                    Shared Resources ({detail.files.length})
                  </h3>
                  <div className="mt-3 space-y-2">
                    {detail.files.length === 0 ? (
                      <p className="text-xs text-slate-500">No files uploaded yet.</p>
                    ) : (
                      detail.files.map((f) => (
                        <a
                          key={f.id}
                          href={protectedFileUrl(f.id, token) || '#'}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-2 text-xs text-blue-700 hover:underline dark:text-blue-400"
                        >
                          <FileText className="h-4 w-4" />
                          <span className="truncate">{f.originalName}</span>
                        </a>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Members Tab */}
            {tab === 'members' && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                {isCreator && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                    <select
                      value={inviteId}
                      onChange={(e) => setInviteId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
                      onClick={async () => {
                        if (!token || !inviteId) return;
                        await apiFetch(`/api/teams/${detail.team.id}/invite`, token, {
                          method: 'POST',
                          body: JSON.stringify({ userId: Number(inviteId) }),
                        });
                        setInviteId('');
                        await loadDetail(detail.team.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-900 px-3 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> Invite
                    </button>
                  </div>
                )}

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {detail.members.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={m.student?.fullName || 'Student'} fileId={m.student?.avatarFileId} size="sm" />
                        <div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            {m.student?.fullName || `User #${m.userId}`}
                          </p>
                          <p className="text-xs text-slate-500">
                            {m.teamRole} · {m.permissionLevel} · {m.status}
                          </p>
                        </div>
                      </div>

                      {isCreator && m.userId !== detail.team.creatorId && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {m.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleCreatorMemberPatch(m.id, { status: 'approved' })}
                                className="rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCreatorMemberPatch(m.id, { status: 'rejected' })}
                                className="rounded-lg border border-slate-300 px-3 py-1 font-semibold cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {m.status === 'approved' && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCreatorMemberPatch(m.id, {
                                    permissionLevel: m.permissionLevel === 'moderator' ? 'member' : 'moderator',
                                  })
                                }
                                className="font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                              >
                                {m.permissionLevel === 'moderator' ? 'Set Member' : 'Make Moderator'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCreatorMemberPatch(m.id, { canUploadFiles: !m.canUploadFiles })
                                }
                                className="font-semibold text-slate-600 hover:underline cursor-pointer dark:text-slate-300"
                              >
                                {m.canUploadFiles ? 'Restrict Uploads' : 'Allow Uploads'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCreatorMemberPatch(m.id, { status: 'removed' })}
                                className="font-semibold text-red-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Creator Ownership Settings Tab */}
            {tab === 'settings' && isCreator && (
              <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center gap-2 text-indigo-900 dark:text-blue-400">
                  <Shield className="h-5 w-5" />
                  <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                    Team Creator Ultimate Ownership Settings
                  </h3>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Extend / Update Project End Date
                    </label>
                    <div className="mt-1.5 flex gap-2">
                      <input
                        type="date"
                        value={extendDate}
                        onChange={(e) => setExtendDate(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateSettings({ endDate: extendDate })}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-900 px-3 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
                      >
                        <Calendar className="h-3.5 w-3.5" /> Update Duration
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 text-xs">
                    <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={detail.team.restrictFileUploads}
                        onChange={(e) =>
                          handleUpdateSettings({ restrictFileUploads: e.target.checked })
                        }
                      />
                      Restrict file uploads for all non-creator members
                    </label>
                    <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={detail.team.retainArchiveAccess}
                        onChange={(e) =>
                          handleUpdateSettings({ retainArchiveAccess: e.target.checked })
                        }
                      />
                      Preserve member read access after room is archived
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateSettings({
                        status: detail.team.status === 'archived' ? 'active' : 'archived',
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                  >
                    <Archive className="h-4 w-4" />
                    {detail.team.status === 'archived' ? 'Reopen Team Room' : 'Archive Team Room'}
                  </button>

                  <button
                    type="button"
                    onClick={handleDeleteTeam}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" /> Close &amp; Delete Team Room
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* Create Team Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto border-[#1d0f2b] bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateTeam}
            className="w-full max-w-lg space-y-3.5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Create Temporary Team Room
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="Team Name *"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                required
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                placeholder="Project Title *"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <textarea
              rows={2}
              required
              value={projectDescription}
              onChange={(e) => setProjectDescription(e.target.value)}
              placeholder="Project Description *"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <input
              type="text"
              required
              value={teamObjective}
              onChange={(e) => setTeamObjective(e.target.value)}
              placeholder="Team Objective *"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-600">Max Members</label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={maxMembers}
                  onChange={(e) => setMaxMembers(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600">Start Date *</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600">End Date *</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="Hackathon Team">Hackathon Team</option>
                <option value="Mini-Project">College Mini-Project</option>
                <option value="Final-Year Project">Final-Year Project</option>
                <option value="Research Team">Research Team</option>
                <option value="Startup Team">Startup Team</option>
                <option value="Coding Competition">Coding Competition</option>
              </select>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="public">Public (Discoverable)</option>
                <option value="private">Private (Invite Only)</option>
              </select>
            </div>
            <input
              type="text"
              value={requiredSkills}
              onChange={(e) => setRequiredSkills(e.target.value)}
              placeholder="Required skills (comma-separated, e.g. React, Go, Figma)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Team-only tags (comma-separated, valid only inside this room)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />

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
                className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-blue-600"
              >
                Create Team Room
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Request Team Creation Access Modal */}
      {showAccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleRequestTeamAccess}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Request Team Creation Access
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Before creating a Team Room, the Overall Club Leader must grant you access. Briefly describe your project or hackathon goal.
            </p>
            <textarea
              rows={3}
              required
              value={accessReason}
              onChange={(e) => setAccessReason(e.target.value)}
              placeholder="e.g. Forming a 4-member Smart India Hackathon team..."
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
