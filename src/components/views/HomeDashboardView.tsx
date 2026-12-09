import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  FolderKanban,
  MessageSquare,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import type { MeetingItem, NotificationItem, PublicStudent } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';

export type NavSection =
  | 'home'
  | 'profile'
  | 'explore'
  | 'connections'
  | 'feed'
  | 'leader-rooms'
  | 'club-rooms'
  | 'team-rooms'
  | 'meetings'
  | 'notifications'
  | 'settings'
  | 'governance'
  | 'admin';

interface DashboardData {
  me: PublicStudent | null;
  onlineCount: number;
  activeConnections: PublicStudent[];
  recommendedStudents: PublicStudent[];
  activeTeams: { id: number; teamName: string; projectTitle: string; endDate: string; status: string }[];
  upcomingMeetings: MeetingItem[];
  recentPosts: {
    id: number;
    postType: string;
    content: string;
    createdAt: string;
    author: PublicStudent | null;
  }[];
  notifications: NotificationItem[];
}

interface HomeDashboardViewProps {
  onNavigate: (section: NavSection, payload?: unknown) => void;
  onViewStudent: (studentId: number) => void;
}

export const HomeDashboardView: React.FC<HomeDashboardViewProps> = ({
  onNavigate,
  onViewStudent,
}) => {
  const { token, profile, user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requestedIds, setRequestedIds] = useState<number[]>([]);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiFetch<DashboardData>('/api/dashboard', token)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }, [token]);

  const sendConnect = async (studentId: number) => {
    if (!token) return;
    await apiFetch('/api/connections/request', token, {
      method: 'POST',
      body: JSON.stringify({ recipientId: studentId }),
    });
    setRequestedIds((prev) => [...prev, studentId]);
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-2" />
          <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
        {error}
      </div>
    );
  }

  const displayName = profile?.fullName || user?.email?.split('@')[0] || 'Student';

  return (
    <div className="space-y-8">
      {/* Welcome & Profile Summary Banner */}
      <section className="flex flex-col justify-between gap-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center">
        <div className="flex items-center gap-4">
          <Avatar name={displayName} fileId={profile?.avatarFileId} size="lg" isOnline />
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              Welcome back, {displayName}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {profile ? (
                <>
                  {profile.collegeName} <span aria-hidden="true">·</span> {profile.branch}{' '}
                  <span aria-hidden="true">·</span> {profile.academicYear}
                </>
              ) : (
                'Platform Administrator Workspace'
              )}
            </p>
            {profile && profile.skills.length > 0 && (
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Skills: {profile.skills.slice(0, 6).join(' · ')}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Edit Profile &amp; Name
          </button>
          <button
            type="button"
            onClick={() => onNavigate('feed')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            Share Update
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      {/* Quick Actions */}
      <section className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate('leader-rooms')}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-blue-600 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          Leader Rooms
        </button>
        <button
          type="button"
          onClick={() => onNavigate('club-rooms')}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-blue-600 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          Club Rooms
        </button>
        <button
          type="button"
          onClick={() => onNavigate('team-rooms')}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-blue-600 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          Team Rooms
        </button>
        <button
          type="button"
          onClick={() => onNavigate('meetings')}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-blue-600 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          Start / Join Meeting
        </button>
        <button
          type="button"
          onClick={() => onNavigate('explore')}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-blue-600 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          Find Students
        </button>
        {user?.role === 'admin' && (
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-900 hover:border-indigo-500 cursor-pointer dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
          >
            Admin Console
          </button>
        )}
      </section>

      {/* Key Metrics Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('connections')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left hover:border-blue-600 transition-colors cursor-pointer dark:border-slate-800 dark:bg-slate-900"
        >
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Connections</span>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
            {data?.activeConnections.length ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('team-rooms')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left hover:border-blue-600 transition-colors cursor-pointer dark:border-slate-800 dark:bg-slate-900"
        >
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Team Rooms</span>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
            {data?.activeTeams.length ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('meetings')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left hover:border-blue-600 transition-colors cursor-pointer dark:border-slate-800 dark:bg-slate-900"
        >
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Room Meetings</span>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
            {data?.upcomingMeetings.length ?? 0}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('notifications')}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left hover:border-blue-600 transition-colors cursor-pointer dark:border-slate-800 dark:bg-slate-900"
        >
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Unread Alerts</span>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
            {data?.notifications.filter((n) => !n.isRead).length ?? 0}
          </p>
        </button>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left 7 Columns: Recent Feed & Active Teams */}
        <div className="space-y-8 lg:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Recent Community Posts
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('feed')}
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
              >
                Open Feed
              </button>
            </div>

            {data?.recentPosts.length ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.recentPosts.map((post) => (
                  <div key={post.id} className="py-4 first:pt-4 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => post.author && onViewStudent(post.author.id)}
                        className="font-semibold text-slate-900 hover:underline dark:text-white cursor-pointer"
                      >
                        {post.author?.fullName || 'Verified Student'}
                      </button>
                      <span>
                        {post.postType} · {new Date(post.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-sm text-slate-700 dark:text-slate-300">
                      {post.content}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No campus posts yet. Share your first project update or achievement.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('feed')}
                  className="mt-3 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                >
                  Create First Post
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-violet-700 dark:text-violet-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Active Team Projects
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('team-rooms')}
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
              >
                All Team Rooms
              </button>
            </div>

            {data?.activeTeams.length ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.activeTeams.map((team) => (
                  <div key={team.id} className="flex items-center justify-between gap-4 py-3.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {team.teamName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {team.projectTitle} · Ends <span className="tabular-nums">{team.endDate}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('team-rooms', team.id)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Not in a project team yet. Launch a temporary hackathon or capstone room.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('team-rooms')}
                  className="mt-3 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                >
                  Explore Team Rooms
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right 5 Columns: Recommended Students, Active Connections, Meetings, Alerts */}
        <div className="space-y-8 lg:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Recommended Students
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('explore')}
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
              >
                Explore All
              </button>
            </div>

            {data?.recommendedStudents.length ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.recommendedStudents.map((st) => {
                  const sent = requestedIds.includes(st.id);
                  return (
                    <div key={st.id} className="flex items-center justify-between gap-3 py-3.5">
                      <button
                        type="button"
                        onClick={() => onViewStudent(st.id)}
                        className="flex min-w-0 items-center gap-3 text-left cursor-pointer"
                      >
                        <Avatar name={st.fullName} fileId={st.avatarFileId} size="md" isOnline={st.isOnline} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {st.fullName}
                          </p>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {st.branch} · {st.collegeName}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={sent}
                        onClick={() => sendConnect(st.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        {sent ? 'Sent' : 'Connect'}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No other verified students match yet. Check Explore Students as more peers join.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Upcoming Meetings
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('meetings')}
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
              >
                Meetings Hub
              </button>
            </div>
            {data?.upcomingMeetings.length ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.upcomingMeetings.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{m.title}</p>
                      <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          {m.scopeType} room · {m.status}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('meetings', m.meetingSlug)}
                      className="rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                    >
                      Join
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No active or scheduled room meetings right now.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Recent Notifications
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
              >
                View All
              </button>
            </div>
            {data?.notifications.length ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.notifications.slice(0, 4).map((n) => (
                  <div key={n.id} className="py-3">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{n.body}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                You are all caught up.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
