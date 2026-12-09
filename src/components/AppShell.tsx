import React, { useEffect, useState } from 'react';
import {
  Bell,
  Compass,
  FolderGit2,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  User,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { Avatar } from './shared/Avatar.tsx';
import { HomeDashboardView, type NavSection } from './views/HomeDashboardView.tsx';
import { ProfileView } from './views/ProfileView.tsx';
import { FeedView } from './views/FeedView.tsx';
import { ExploreAndConnectionsView } from './views/ExploreAndConnectionsView.tsx';
import { LeaderRoomsView } from './views/LeaderRoomsView.tsx';
import { ClubRoomsView } from './views/ClubRoomsView.tsx';
import { TeamRoomsView } from './views/TeamRoomsView.tsx';
import { MeetingsView } from './views/MeetingsView.tsx';
import { NotificationsView, SettingsView } from './views/NotificationsAndSettingsView.tsx';
import { AdminConsoleView } from './views/AdminConsoleView.tsx';
import { ClubGovernanceView } from './views/ClubGovernanceView.tsx';

interface AppShellProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

interface SearchResults {
  students: { id: number; fullName: string; collegeName: string; branch: string }[];
  clubs: { id: number; name: string; category: string }[];
  leaderRooms: { id: number; name: string; tags?: string[]; isMember?: boolean }[];
  teamRooms: { id: number; teamName: string; projectTitle: string }[];
  posts: { id: number; content: string }[];
}

export const AppShell: React.FC<AppShellProps> = ({ isDark, onToggleTheme }) => {
  const { user, profile, token, wsSubscribers, signOut } = useAuth();
  const [section, setSection] = useState<NavSection>('home');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [dmPartnerId, setDmPartnerId] = useState<number | null>(null);
  const [meetingSlugPayload, setMeetingSlugPayload] = useState<string | null>(null);
  const [teamIdPayload, setTeamIdPayload] = useState<number | null>(null);
  const [leaderIdPayload, setLeaderIdPayload] = useState<number | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Global search
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ notifications: { isRead: boolean }[] }>('/api/notifications', token)
      .then((res) => setUnreadCount(res.notifications.filter((n) => !n.isRead).length))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'notification:new') {
        setUnreadCount((c) => c + 1);
      }
    };
    wsSubscribers.current.add(handler);
    return () => {
      wsSubscribers.current.delete(handler);
    };
  }, [wsSubscribers]);

  useEffect(() => {
    const trimmed = searchQ.trim();
    if (!trimmed || !token) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<SearchResults>(`/api/search?q=${encodeURIComponent(trimmed)}`, token)
        .then(setSearchResults)
        .catch(() => {});
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQ, token]);

  const handleNavigate = (next: NavSection, payload?: unknown) => {
    setSection(next);
    setSelectedStudentId(null);
    setMobileOpen(false);
    if (next === 'meetings' && typeof payload === 'string') {
      setMeetingSlugPayload(payload);
    } else if (next === 'team-rooms' && typeof payload === 'number') {
      setTeamIdPayload(payload);
    } else if (next === 'leader-rooms' && typeof payload === 'number') {
      setLeaderIdPayload(payload);
    }
  };

  const handleViewStudent = (id: number) => {
    setSelectedStudentId(id);
    setSection('profile');
    setSearchQ('');
    setSearchResults(null);
  };

  const handleStartDm = (partnerId: number) => {
    setDmPartnerId(partnerId);
    setSection('connections');
  };

  const navGroups: {
    heading: string;
    items: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[];
  }[] = [
    {
      heading: 'Discover & Network',
      items: [
        { id: 'home', label: 'Home', icon: Home },
        { id: 'feed', label: 'Community Feed', icon: MessageSquare },
        { id: 'explore', label: 'Explore Students', icon: Compass },
        { id: 'connections', label: 'My Connections', icon: Users },
      ],
    },
    {
      heading: 'Collaborate',
      items: [
        { id: 'leader-rooms', label: 'Leader Rooms', icon: Shield },
        { id: 'club-rooms', label: 'Club Rooms', icon: ShieldCheck },
        { id: 'team-rooms', label: 'Team Rooms', icon: FolderGit2 },
        { id: 'meetings', label: 'Meetings', icon: Video },
      ],
    },
    {
      heading: 'Account',
      items: [
        { id: 'profile', label: 'My Profile', icon: User },
        { id: 'notifications', label: 'Notifications', icon: Bell },
        { id: 'settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const displayName = profile?.fullName || user?.email?.split('@')[0] || 'Student';

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleNavigate('home')}
            className="font-display text-lg font-bold tracking-tight text-indigo-950 dark:text-white cursor-pointer"
          >
            CampusConnect
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="text-slate-500 lg:hidden cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {navGroups.map((group) => (
            <div key={group.heading}>
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {group.heading}
              </p>
              <div className="mt-1.5 space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-indigo-900 text-white dark:bg-blue-600'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        {item.label}
                      </span>
                      {item.id === 'notifications' && unreadCount > 0 && (
                        <span className="tabular-nums text-[11px] font-bold">({unreadCount})</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {(user?.isGlobalClubLeader || user?.role === 'admin') && (
            <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Leadership &amp; Admin
              </p>
              <button
                type="button"
                onClick={() => handleNavigate('governance')}
                className={`mt-1.5 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  section === 'governance'
                    ? 'bg-indigo-900 text-white dark:bg-blue-600'
                    : 'text-indigo-900 hover:bg-indigo-50 dark:text-blue-400 dark:hover:bg-slate-800'
                }`}
              >
                <Shield className="h-4 w-4" />
                Club Governance
              </button>
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleNavigate('admin')}
                  className={`mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    section === 'admin'
                      ? 'bg-indigo-900 text-white dark:bg-blue-600'
                      : 'text-indigo-900 hover:bg-indigo-50 dark:text-blue-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Admin Console
                </button>
              )}
            </div>
          )}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Open My Profile"
            >
              <Avatar name={displayName} fileId={profile?.avatarFileId} size="sm" isOnline />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{displayName}</p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {profile?.collegeName || (user?.role === 'admin' ? 'Administrator' : 'Edit Profile')}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              title="Sign Out"
              className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden cursor-pointer dark:text-slate-300"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Global Search Bar */}
            <div className="relative w-full max-w-md">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search students, skills, clubs, rooms, or posts..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              {searchResults && (
                <div className="absolute left-0 right-0 top-10 z-50 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-xs font-bold dark:border-slate-800">
                    <span>Search Results</span>
                    <button
                      type="button"
                      onClick={() => setSearchResults(null)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  <div className="mt-3 space-y-3 text-xs">
                    {searchResults.students.length > 0 && (
                      <div>
                        <p className="font-bold text-slate-500">STUDENTS</p>
                        {searchResults.students.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleViewStudent(s.id)}
                            className="mt-1 block w-full rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <strong>{s.fullName}</strong> · {s.collegeName} ({s.branch})
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.clubs.length > 0 && (
                      <div>
                        <p className="font-bold text-slate-500">CLUBS</p>
                        {searchResults.clubs.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              handleNavigate('club-rooms');
                              setSearchResults(null);
                            }}
                            className="mt-1 block w-full rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <strong>{c.name}</strong> · {c.category}
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.leaderRooms.length > 0 && (
                      <div>
                        <p className="font-bold text-slate-500">LEADER ROOMS &amp; PUBLIC TAGS</p>
                        {searchResults.leaderRooms.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => {
                              handleNavigate('leader-rooms', r.isMember ? r.id : undefined);
                              setSearchResults(null);
                            }}
                            className="mt-1 block w-full rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <span className="font-semibold">{r.name}</span>
                            {r.tags && r.tags.length > 0 && (
                              <span className="ml-2 text-indigo-700 dark:text-blue-400">
                                {r.tags.map((t) => `#${t}`).join(' ')}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.teamRooms.length > 0 && (
                      <div>
                        <p className="font-bold text-slate-500">TEAM ROOMS</p>
                        {searchResults.teamRooms.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              handleNavigate('team-rooms', t.id);
                              setSearchResults(null);
                            }}
                            className="mt-1 block w-full rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <strong>{t.teamName}</strong> · {t.projectTitle}
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.posts.length > 0 && (
                      <div>
                        <p className="font-bold text-slate-500">POSTS</p>
                        {searchResults.posts.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              handleNavigate('feed');
                              setSearchResults(null);
                            }}
                            className="mt-1 block w-full truncate rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {p.content}
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.students.length === 0 &&
                      searchResults.clubs.length === 0 &&
                      searchResults.leaderRooms.length === 0 &&
                      searchResults.teamRooms.length === 0 &&
                      searchResults.posts.length === 0 && (
                        <p className="text-slate-500">No matching results found.</p>
                      )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-6">
          {section === 'home' && (
            <HomeDashboardView onNavigate={handleNavigate} onViewStudent={handleViewStudent} />
          )}
          {section === 'profile' && (
            <ProfileView
              studentId={selectedStudentId}
              onBackToOwn={() => setSelectedStudentId(null)}
              onStartDm={handleStartDm}
            />
          )}
          {section === 'explore' && (
            <ExploreAndConnectionsView mode="explore" onViewStudent={handleViewStudent} />
          )}
          {section === 'connections' && (
            <ExploreAndConnectionsView
              mode="connections"
              initialDmPartnerId={dmPartnerId}
              onViewStudent={handleViewStudent}
            />
          )}
          {section === 'feed' && <FeedView onViewStudent={handleViewStudent} />}
          {section === 'leader-rooms' && <LeaderRoomsView initialRoomId={leaderIdPayload} />}
          {section === 'club-rooms' && <ClubRoomsView />}
          {section === 'team-rooms' && <TeamRoomsView initialTeamId={teamIdPayload} />}
          {section === 'meetings' && <MeetingsView initialSlug={meetingSlugPayload} />}
          {section === 'notifications' && (
            <NotificationsView onUnreadCountChange={setUnreadCount} />
          )}
          {section === 'settings' && (
            <SettingsView isDark={isDark} onToggleTheme={onToggleTheme} />
          )}
          {section === 'governance' && <ClubGovernanceView />}
          {section === 'admin' && <AdminConsoleView />}
        </main>
      </div>
    </div>
  );
};
