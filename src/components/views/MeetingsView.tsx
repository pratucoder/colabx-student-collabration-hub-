import React, { useEffect, useState } from 'react';
import { Calendar, Copy, Plus, Video } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import type { MeetingItem } from '../../types/campus.ts';
import { VideoMeetingRoom } from './VideoMeetingRoom.tsx';

interface MeetingsViewProps {
  initialSlug?: string | null;
}

export const MeetingsView: React.FC<MeetingsViewProps> = ({ initialSlug }) => {
  const { token } = useAuth();
  const [meetings, setMeetings] = useState<MeetingItem[]>([]);
  const [activeSlug, setActiveSlug] = useState<string | null>(initialSlug || null);
  const [loading, setLoading] = useState(true);

  const [leaderRooms, setLeaderRooms] = useState<{ id: number; name: string }[]>([]);
  const [clubs, setClubs] = useState<{ id: number; name: string }[]>([]);
  const [teams, setTeams] = useState<{ id: number; teamName: string }[]>([]);

  const [showCreate, setShowCreate] = useState(false);
  const [scopeType, setScopeType] = useState<'leader' | 'club' | 'team'>('team');
  const [scopeId, setScopeId] = useState('');
  const [title, setTitle] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [mode, setMode] = useState<'live' | 'scheduled'>('live');
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [mRes, lRes, cRes, tRes] = await Promise.all([
        apiFetch<{ meetings: MeetingItem[] }>('/api/meetings', token),
        apiFetch<{ rooms: { id: number; name: string }[] }>('/api/leader-rooms', token),
        apiFetch<{ clubs: { id: number; name: string; myMembership: { status: string } | null }[] }>('/api/clubs', token),
        apiFetch<{ teams: { id: number; teamName: string }[] }>('/api/teams', token),
      ]);
      setMeetings(mRes.meetings);
      setLeaderRooms(lRes.rooms);
      setClubs(cRes.clubs.filter((c) => c.myMembership?.status === 'approved'));
      setTeams(tRes.teams);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [token]);

  useEffect(() => {
    if (initialSlug) setActiveSlug(initialSlug);
  }, [initialSlug]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !scopeId || !title.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ meeting: MeetingItem }>('/api/meetings', token, {
        method: 'POST',
        body: JSON.stringify({
          scopeType,
          scopeId: Number(scopeId),
          title: title.trim(),
          scheduledFor: scheduledFor || new Date().toISOString(),
          status: mode,
        }),
      });
      setShowCreate(false);
      setTitle('');
      await loadAll();
      if (res.meeting.status === 'live') {
        setActiveSlug(res.meeting.meetingSlug);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create meeting.');
    }
  };

  if (activeSlug) {
    return (
      <VideoMeetingRoom
        meetingSlug={activeSlug}
        onLeave={() => {
          setActiveSlug(null);
          loadAll();
        }}
      />
    );
  }

  const scopeOptions =
    scopeType === 'leader'
      ? leaderRooms.map((r) => ({ id: r.id, label: r.name }))
      : scopeType === 'club'
      ? clubs.map((c) => ({ id: c.id, label: c.name }))
      : teams.map((t) => ({ id: t.id, label: t.teamName }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Video Meetings &amp; Scheduling
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Permission-gated WebRTC video rooms across your Leader Rooms, Club Rooms, and Team Rooms.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate(!showCreate)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
        >
          <Plus className="h-4 w-4" />
          New Meeting
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
            Start or Schedule a Room Meeting
          </h2>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Room Type</label>
              <select
                value={scopeType}
                onChange={(e) => {
                  setScopeType(e.target.value as 'leader' | 'club' | 'team');
                  setScopeId('');
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="team">Team Room</option>
                <option value="leader">Leader Room</option>
                <option value="club">Club Room</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Select Room</label>
              <select
                required
                value={scopeId}
                onChange={(e) => setScopeId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Choose an authorized room...</option>
                {scopeOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Meeting Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Sprint Standup"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'live' | 'scheduled')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="live">Start Now (Live)</option>
                <option value="scheduled">Schedule for Later</option>
              </select>
            </div>
          </div>

          {mode === 'scheduled' && (
            <div className="max-w-xs">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Date &amp; Time</label>
              <input
                type="datetime-local"
                required
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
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
              {mode === 'live' ? 'Launch Meeting' : 'Schedule Meeting'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
      ) : meetings.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">
            No meetings yet. Start a video conference from any Leader, Club, or Team Room.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {meetings.map((m) => (
            <div
              key={m.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="capitalize">
                    {m.scopeType} room · Host: {m.host?.fullName || 'Member'}
                  </span>
                  <span
                    className={`font-semibold ${
                      m.status === 'live'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : m.status === 'scheduled'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {m.status.toUpperCase()}
                  </span>
                </div>
                <h3 className="mt-2 font-display text-base font-bold text-slate-950 dark:text-white">
                  {m.title}
                </h3>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                  <Calendar className="h-3.5 w-3.5" />
                  <span className="tabular-nums">{new Date(m.scheduledFor).toLocaleString()}</span>
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(m.meetingSlug)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" /> {m.meetingSlug}
                </button>
                {m.status !== 'ended' && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (m.status === 'scheduled' && token) {
                        await apiFetch(`/api/meetings/${m.meetingSlug}/start`, token, { method: 'POST' });
                      }
                      setActiveSlug(m.meetingSlug);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                  >
                    <Video className="h-3.5 w-3.5" />
                    {m.status === 'live' ? 'Join Meeting' : 'Start Meeting'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
