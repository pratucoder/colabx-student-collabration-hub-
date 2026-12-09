import React, { useEffect, useState } from 'react';
import { Check, Lock, Shield, ShieldCheck, Users, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';

interface AccessRequestRow {
  id: number;
  userId: number;
  requestType: 'club' | 'team' | 'both';
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  studentName: string;
  studentEmail: string;
  collegeName: string;
  branch: string;
  createdAt: string;
}

interface GovernanceStudentRow {
  id: number;
  email: string;
  fullName: string;
  collegeName: string;
  branch: string;
  isGlobalClubLeader: boolean;
  isClubLeaderVerified: boolean;
  canCreateClub: boolean;
  canCreateTeam: boolean;
}

interface GovernanceClubRow {
  id: number;
  name: string;
  category: string;
  collegeAffiliation: string;
  description: string;
  isPrivate: boolean;
  isOfficialApproved: boolean;
  leaderId: number;
  leaderName: string;
  memberCount: number;
}

interface GovernanceOverview {
  globalClubLeader: { id: number; email: string; fullName: string } | null;
  requests: AccessRequestRow[];
  students: GovernanceStudentRow[];
  clubs: GovernanceClubRow[];
}

export const ClubGovernanceView: React.FC = () => {
  const { token, user } = useAuth();
  const [data, setData] = useState<GovernanceOverview | null>(null);
  const [tab, setTab] = useState<'requests' | 'permissions' | 'clubs'>('requests');
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async () => {
    if (!token) return;
    try {
      const res = await apiFetch<GovernanceOverview>('/api/governance/overview', token);
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load governance panel.');
    }
  };

  useEffect(() => {
    if (user?.isGlobalClubLeader || user?.role === 'admin') {
      loadOverview();
    }
  }, [token, user?.isGlobalClubLeader, user?.role]);

  if (!user?.isGlobalClubLeader && user?.role !== 'admin') {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm font-semibold text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
        Overall Club Leader or Administrator privileges required.
      </div>
    );
  }

  const handleRequestDecision = async (reqId: number, decision: 'approved' | 'rejected') => {
    if (!token) return;
    await apiFetch(`/api/governance/requests/${reqId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    });
    await loadOverview();
  };

  const handleTogglePermission = async (
    studentId: number,
    patch: { canCreateClub?: boolean; canCreateTeam?: boolean }
  ) => {
    if (!token) return;
    await apiFetch(`/api/governance/students/${studentId}/permissions`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadOverview();
  };

  const handleToggleClub = async (clubId: number, isOfficialApproved: boolean) => {
    if (!token) return;
    await apiFetch(`/api/governance/clubs/${clubId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ isOfficialApproved }),
    });
    await loadOverview();
  };

  const pendingCount = data?.requests.filter((r) => r.status === 'pending').length || 0;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-indigo-900 dark:text-blue-400">
              <Shield className="h-5 w-5" />
              <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                Club &amp; Room Creation Governance
              </h1>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Manage all official clubs and grant student access before they can create Club Rooms or Team Rooms.
            </p>
          </div>
          <div className="text-right text-xs">
            <span className="text-slate-500 dark:text-slate-400">Overall Leader of All Clubs:</span>
            <p className="font-semibold text-slate-900 dark:text-white">
              {data?.globalClubLeader
                ? `${data.globalClubLeader.fullName} (${data.globalClubLeader.email})`
                : 'Not yet appointed (Admin acting)'}
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Private Club Room Isolation:</strong> As Overall Club Leader or Admin, you can approve or disable clubs and grant room creation permissions externally, but you cannot enter, read messages, view room-only tags, or join meetings inside a Private Club Room unless you are personally an approved member of that club.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
        {(
          [
            ['requests', `Creation Access Requests (${pendingCount})`],
            ['permissions', `Student Permissions (${data?.students.length || 0})`],
            ['clubs', `All Clubs (${data?.clubs.length || 0})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              tab === key
                ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'requests' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          {!data || data.requests.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No student room creation requests yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.requests.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-slate-950 dark:text-white">{r.studentName}</p>
                      <span className="text-xs font-semibold uppercase text-indigo-800 dark:text-blue-400">
                        {r.requestType === 'both' ? 'Club & Team Access' : `${r.requestType} Creation`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {r.studentEmail} · {r.collegeName} {r.branch ? `(${r.branch})` : ''}
                    </p>
                    {r.reason && (
                      <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">Reason: {r.reason}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    {r.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRequestDecision(r.id, 'approved')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-600 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" /> Grant Access
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDecision(r.id, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-50 cursor-pointer dark:border-red-900 dark:text-red-400"
                        >
                          <X className="h-3.5 w-3.5" /> Decline
                        </button>
                      </>
                    ) : (
                      <span
                        className={`font-bold uppercase ${
                          r.status === 'approved' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'
                        }`}
                      >
                        {r.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'permissions' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Verified Student</th>
                <th className="px-4 py-3">College &amp; Branch</th>
                <th className="px-4 py-3">Create Club Rooms</th>
                <th className="px-4 py-3">Create Team Rooms</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {data?.students.map((st) => (
                <tr key={st.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {st.fullName} {st.isGlobalClubLeader ? '· Overall Leader' : ''}
                    </p>
                    <p className="text-slate-500">{st.email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {st.collegeName} {st.branch ? `· ${st.branch}` : ''}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => handleTogglePermission(st.id, { canCreateClub: !st.canCreateClub })}
                      className={`rounded-lg px-3 py-1 font-semibold cursor-pointer ${
                        st.canCreateClub
                          ? 'bg-emerald-700 text-white'
                          : 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {st.canCreateClub ? 'Granted (Revoke)' : 'Grant Club Access'}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => handleTogglePermission(st.id, { canCreateTeam: !st.canCreateTeam })}
                      className={`rounded-lg px-3 py-1 font-semibold cursor-pointer ${
                        st.canCreateTeam
                          ? 'bg-indigo-900 text-white dark:bg-blue-600'
                          : 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {st.canCreateTeam ? 'Granted (Revoke)' : 'Grant Team Access'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'clubs' && (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white p-6 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {!data || data.clubs.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No clubs registered yet.</p>
          ) : (
            data.clubs.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-indigo-900 dark:text-blue-400" />
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{c.name}</p>
                    <span className="text-xs font-semibold text-slate-500">
                      {c.isPrivate ? '· Private Room (Entry Restricted)' : '· Public Club'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {c.category} · {c.collegeAffiliation} · Leader: {c.leaderName} ·{' '}
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Users className="h-3 w-3" /> {c.memberCount}
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleToggleClub(c.id, !c.isOfficialApproved)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    c.isOfficialApproved
                      ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400'
                      : 'bg-emerald-700 text-white hover:bg-emerald-600'
                  }`}
                >
                  {c.isOfficialApproved ? 'Disable Club' : 'Approve Club'}
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
