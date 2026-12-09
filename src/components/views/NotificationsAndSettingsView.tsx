import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, Moon, Settings as SettingsIcon, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import type { NotificationItem, NotificationPreferences } from '../../types/campus.ts';

export const NotificationsView: React.FC<{ onUnreadCountChange?: (n: number) => void }> = ({
  onUnreadCountChange,
}) => {
  const { token, wsSubscribers } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadNotifications = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications', token);
      setItems(res.notifications);
      onUnreadCountChange?.(res.notifications.filter((n) => !n.isRead).length);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotifications();
  }, [token]);

  useEffect(() => {
    const handler = (msg: Record<string, unknown>) => {
      if (msg.type === 'notification:new' && msg.notification) {
        const incoming = msg.notification as NotificationItem;
        setItems((prev) => {
          if (prev.some((x) => x.id === incoming.id)) return prev;
          const next = [incoming, ...prev];
          onUnreadCountChange?.(next.filter((n) => !n.isRead).length);
          return next;
        });
      }
    };
    wsSubscribers.current.add(handler);
    return () => {
      wsSubscribers.current.delete(handler);
    };
  }, [wsSubscribers]);

  const markAllRead = async () => {
    if (!token) return;
    await apiFetch('/api/notifications/read-all', token, { method: 'POST' });
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    onUnreadCountChange?.(0);
  };

  const markOneRead = async (id: number) => {
    if (!token) return;
    await apiFetch(`/api/notifications/${id}/read`, token, { method: 'POST' });
    setItems((prev) => {
      const next = prev.map((n) => (n.id === id ? { ...n, isRead: true } : n));
      onUnreadCountChange?.(next.filter((n) => !n.isRead).length);
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <Bell className="h-5 w-5 text-blue-700 dark:text-blue-400" />
          <div>
            <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Notifications Center
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Real-time alerts for connections, invitations, @mentions, meetings, and deadlines.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
        >
          <CheckCheck className="h-4 w-4" /> Mark All Read
        </button>
      </div>

      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="h-40 animate-pulse p-6" />
        ) : items.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">No notifications yet.</p>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              onClick={() => !n.isRead && markOneRead(n.id)}
              className={`flex cursor-pointer items-start justify-between gap-4 p-5 transition-colors ${
                n.isRead ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20'
              }`}
            >
              <div>
                <p className="text-sm font-bold text-slate-950 dark:text-white">{n.title}</p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </div>
              {!n.isRead && (
                <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">Unread</span>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export const SettingsView: React.FC<{ isDark: boolean; onToggleTheme: () => void }> = ({
  isDark,
  onToggleTheme,
}) => {
  const { token, profile, user, refreshMe, signOut } = useAuth();
  const [contactPreferences, setContactPreferences] = useState(
    profile?.contactPreferences || 'Verified campus connections'
  );
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    profile?.notificationPrefs || {
      connections: true,
      messages: true,
      rooms: true,
      meetings: true,
      deadlines: true,
    }
  );
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    await apiFetch('/api/profile/me', token, {
      method: 'PUT',
      body: JSON.stringify({
        contactPreferences,
        notificationPrefs: prefs,
      }),
    });
    await refreshMe();
    setSavedMsg('Preferences saved.');
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <SettingsIcon className="h-5 w-5 text-blue-700 dark:text-blue-400" />
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Account &amp; Notification Settings
          </h1>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Signed in as {user?.email} ({user?.role})
        </p>

        <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-5 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Appearance</p>
            <p className="text-xs text-slate-500">Switch between Light Neutral and Deep Charcoal Dark Mode.</p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {isDark ? 'Light Mode' : 'Dark Mode'}
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-6 space-y-4 border-t border-slate-200 pt-5 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Contact Preferences
            </label>
            <input
              type="text"
              value={contactPreferences}
              onChange={(e) => setContactPreferences(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Notification Preferences
            </p>
            {(
              [
                ['connections', 'New connection requests and acceptances'],
                ['messages', 'Direct messages and @mentions'],
                ['rooms', 'Leader Room, Club Room, and Team Room invitations'],
                ['meetings', 'Video meeting invites and reminders'],
                ['deadlines', 'Project task and team completion deadlines'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={prefs[key]}
                  onChange={(e) => setPrefs({ ...prefs, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>

          {savedMsg && <p className="text-xs font-semibold text-emerald-700">{savedMsg}</p>}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => signOut()}
              className="rounded-lg border border-red-300 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer dark:border-red-900/50 dark:text-red-400"
            >
              Sign Out
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-900 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
            >
              Save Preferences
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
