import React, { useEffect, useState } from 'react';
import { Check, FileText, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, protectedFileUrl } from '../../lib/api.ts';

interface VerificationQueueItem {
  id: number;
  userId: number;
  email: string;
  submittedName: string;
  submittedPrn: string;
  submittedCollege: string;
  submittedBranch: string;
  idCardFileId: number;
  status: 'pending' | 'approved' | 'rejected';
  statusMessage: string;
  rejectionReason: string | null;
  createdAt: string;
}

interface AdminStudentRow {
  id: number;
  email: string;
  verificationStatus: string;
  isSuspended: boolean;
  isClubLeaderVerified: boolean;
  isGlobalClubLeader: boolean;
  canCreateClub: boolean;
  canCreateTeam: boolean;
  fullName: string;
  collegeName: string;
  branch: string;
  academicYear: string;
  prnNumber: string;
}

interface AdminClubRow {
  id: number;
  name: string;
  category: string;
  collegeAffiliation: string;
  leaderName: string;
  isPrivate: boolean;
  isOfficialApproved: boolean;
}

interface AdminReportRow {
  id: number;
  reporterName: string;
  targetType: string;
  targetId: number;
  reason: string;
  status: string;
  createdAt: string;
}

interface AdminLogRow {
  id: number;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: number;
  details: string;
  createdAt: string;
}

export const AdminConsoleView: React.FC = () => {
  const { token, user } = useAuth();
  const [tab, setTab] = useState<'verifications' | 'students' | 'clubs' | 'reports' | 'logs'>('verifications');
  const [stats, setStats] = useState<{
    totalStudents: number;
    approvedStudents: number;
    pendingVerifications: number;
    totalClubs: number;
    activeTeams: number;
    openReports: number;
  } | null>(null);

  const [verifications, setVerifications] = useState<VerificationQueueItem[]>([]);
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [clubs, setClubs] = useState<AdminClubRow[]>([]);
  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [logs, setLogs] = useState<AdminLogRow[]>([]);
  const [rejectReasons, setRejectReasons] = useState<Record<number, string>>({});
  const [statusNotes, setStatusNotes] = useState<Record<number, string>>({});
  const [selectedIdCardUrl, setSelectedIdCardUrl] = useState<string | null>(null);

  const loadAll = async () => {
    if (!token) return;
    const [sRes, vRes, stRes, cRes, rRes, lRes] = await Promise.all([
      apiFetch<typeof stats>('/api/admin/stats', token),
      apiFetch<{ verifications: VerificationQueueItem[] }>('/api/admin/verifications', token),
      apiFetch<{ students: AdminStudentRow[] }>('/api/admin/students', token),
      apiFetch<{ clubs: AdminClubRow[] }>('/api/admin/clubs', token),
      apiFetch<{ reports: AdminReportRow[] }>('/api/admin/reports', token),
      apiFetch<{ logs: AdminLogRow[] }>('/api/admin/logs', token),
    ]);
    setStats(sRes);
    setVerifications(vRes.verifications);
    setStudents(stRes.students);
    setClubs(cRes.clubs);
    setReports(rRes.reports);
    setLogs(lRes.logs);
  };

  useEffect(() => {
    if (user?.role === 'admin') {
      loadAll();
    }
  }, [token, user?.role]);

  if (user?.role !== 'admin') {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm font-semibold text-red-800">
        Administrator privileges required.
      </div>
    );
  }

  const handleDecision = async (id: number, decision: 'approved' | 'rejected') => {
    if (!token) return;
    await apiFetch(`/api/admin/verifications/${id}/decision`, token, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        rejectionReason: rejectReasons[id] || '',
        statusMessage: statusNotes[id] || '',
      }),
    });
    await loadAll();
  };

  const handleToggleStudent = async (
    id: number,
    patch: {
      isSuspended?: boolean;
      isClubLeaderVerified?: boolean;
      isGlobalClubLeader?: boolean;
      canCreateClub?: boolean;
      canCreateTeam?: boolean;
    }
  ) => {
    if (!token) return;
    await apiFetch(`/api/admin/students/${id}`, token, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadAll();
  };

  const handleToggleClub = async (id: number, isOfficialApproved: boolean) => {
    if (!token) return;
    await apiFetch(`/api/admin/clubs/${id}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ isOfficialApproved }),
    });
    await loadAll();
  };

  const handleResolveReport = async (id: number, status: 'resolved' | 'dismissed', removeTargetPost = false) => {
    if (!token) return;
    await apiFetch(`/api/admin/reports/${id}/resolve`, token, {
      method: 'POST',
      body: JSON.stringify({ status, removeTargetPost }),
    });
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5 text-indigo-900 dark:text-blue-400">
          <ShieldCheck className="h-5 w-5" />
          <h1 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            Platform Administrator &amp; Verification Dashboard
          </h1>
        </div>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          Verify ONLY the four required fields (Student Name, PRN Number, College Name, Branch) against each submitted ID card. All administrative actions are logged.
        </p>

        {stats && (
          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 dark:border-slate-800 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <span className="text-[11px] font-medium text-slate-500">Total Students</span>
              <p className="font-display text-xl font-bold tabular-nums">{stats.totalStudents}</p>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Approved</span>
              <p className="font-display text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {stats.approvedStudents}
              </p>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Pending IDs</span>
              <p className="font-display text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {stats.pendingVerifications}
              </p>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Clubs</span>
              <p className="font-display text-xl font-bold tabular-nums">{stats.totalClubs}</p>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Active Teams</span>
              <p className="font-display text-xl font-bold tabular-nums">{stats.activeTeams}</p>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Open Reports</span>
              <p className="font-display text-xl font-bold tabular-nums text-red-700 dark:text-red-400">
                {stats.openReports}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
        {(
          [
            ['verifications', `ID Verification Queue (${verifications.filter((v) => v.status === 'pending').length})`],
            ['students', `Students & Club Leaders (${students.length})`],
            ['clubs', `Official Clubs (${clubs.length})`],
            ['reports', `Reports (${reports.filter((r) => r.status === 'open').length})`],
            ['logs', `Audit Logs (${logs.length})`],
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

      {tab === 'verifications' && (
        <div className="space-y-4">
          {verifications.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              No student verification submissions yet.
            </div>
          ) : (
            verifications.map((v) => {
              const cardUrl = protectedFileUrl(v.idCardFileId, token);
              return (
                <div
                  key={v.id}
                  className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                    <div>
                      <span className="text-xs font-medium text-slate-500">
                        Submission #{v.id} · {v.email} · {new Date(v.createdAt).toLocaleString()}
                      </span>
                      <p
                        className={`mt-0.5 text-xs font-bold uppercase ${
                          v.status === 'approved'
                            ? 'text-emerald-700'
                            : v.status === 'rejected'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        Status: {v.status}
                      </p>
                    </div>
                    {cardUrl && (
                      <button
                        type="button"
                        onClick={() => setSelectedIdCardUrl(cardUrl)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                      >
                        <FileText className="h-4 w-4" /> View Submitted ID Card
                      </button>
                    )}
                  </div>

                  {/* ONLY the 4 verified comparison fields */}
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-950 sm:grid-cols-4">
                    <div>
                      <span className="text-[11px] font-medium text-slate-500">1. Student Name</span>
                      <p className="mt-0.5 font-semibold text-slate-950 dark:text-white">
                        {v.submittedName}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-slate-500">2. PRN Number</span>
                      <p className="mt-0.5 font-mono font-semibold text-slate-950 dark:text-white">
                        {v.submittedPrn}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-slate-500">3. College Name</span>
                      <p className="mt-0.5 font-semibold text-slate-950 dark:text-white">
                        {v.submittedCollege}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-slate-500">4. Branch</span>
                      <p className="mt-0.5 font-semibold text-slate-950 dark:text-white">
                        {v.submittedBranch}
                      </p>
                    </div>
                  </div>

                  {v.status === 'pending' && (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <input
                        type="text"
                        value={statusNotes[v.id] || ''}
                        onChange={(e) => setStatusNotes({ ...statusNotes, [v.id]: e.target.value })}
                        placeholder="Optional status message to student"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                      <input
                        type="text"
                        value={rejectReasons[v.id] || ''}
                        onChange={(e) => setRejectReasons({ ...rejectReasons, [v.id]: e.target.value })}
                        placeholder="Rejection reason (if rejecting)"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleDecision(v.id, 'approved')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-600 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(v.id, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-600 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {v.status === 'rejected' && v.rejectionReason && (
                    <p className="mt-3 text-xs text-red-700 dark:text-red-400">
                      Rejection Reason: {v.rejectionReason}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'students' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">College &amp; Branch</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Overall Club Leader</th>
                <th className="px-4 py-3">Room Creation Access</th>
                <th className="px-4 py-3 text-right">Account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {students.map((st) => (
                <tr key={st.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900 dark:text-white">{st.fullName}</p>
                    <p className="text-slate-500">{st.email}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {st.collegeName} · {st.branch}
                  </td>
                  <td className="px-4 py-3 capitalize font-semibold">
                    {st.isSuspended ? 'Suspended' : st.verificationStatus}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleStudent(st.id, { isGlobalClubLeader: !st.isGlobalClubLeader })
                      }
                      className={`font-semibold hover:underline cursor-pointer ${
                        st.isGlobalClubLeader
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-indigo-800 dark:text-blue-400'
                      }`}
                    >
                      {st.isGlobalClubLeader ? 'Overall Leader (Revoke)' : 'Appoint Overall Leader'}
                    </button>
                  </td>
                  <td className="px-4 py-3 space-x-3">
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleStudent(st.id, {
                          canCreateClub: !st.canCreateClub,
                          isClubLeaderVerified: !st.canCreateClub,
                        })
                      }
                      className="font-semibold text-blue-700 hover:underline cursor-pointer dark:text-blue-400"
                    >
                      {st.canCreateClub ? 'Club: Allowed' : 'Allow Club'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleStudent(st.id, { canCreateTeam: !st.canCreateTeam })
                      }
                      className="font-semibold text-violet-700 hover:underline cursor-pointer dark:text-violet-400"
                    >
                      {st.canCreateTeam ? 'Team: Allowed' : 'Allow Team'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleStudent(st.id, { isSuspended: !st.isSuspended })}
                      className="font-semibold text-red-600 hover:underline cursor-pointer"
                    >
                      {st.isSuspended ? 'Restore' : 'Suspend'}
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
          {clubs.length === 0 ? (
            <p className="text-center text-sm text-slate-500">No clubs created yet.</p>
          ) : (
            clubs.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {c.name}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({c.isPrivate ? 'Private Room — External Mgmt Only' : 'Public'})
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {c.category} · {c.collegeAffiliation} · Leader: {c.leaderName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleClub(c.id, !c.isOfficialApproved)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    c.isOfficialApproved
                      ? 'border border-red-300 text-red-700'
                      : 'bg-emerald-700 text-white'
                  }`}
                >
                  {c.isOfficialApproved ? 'Disable Club' : 'Approve Club'}
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'reports' && (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white p-6 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {reports.length === 0 ? (
            <p className="text-center text-sm text-slate-500">No content or user reports.</p>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {r.targetType} #{r.targetId} — {r.reason}
                  </p>
                  <p className="text-xs text-slate-500">
                    Reported by {r.reporterName} · Status: {r.status}
                  </p>
                </div>
                {r.status === 'open' && (
                  <div className="flex items-center gap-2 text-xs">
                    {r.targetType === 'post' && (
                      <button
                        type="button"
                        onClick={() => handleResolveReport(r.id, 'resolved', true)}
                        className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white cursor-pointer"
                      >
                        Remove Post &amp; Resolve
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleResolveReport(r.id, 'dismissed')}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white p-6 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {logs.length === 0 ? (
            <p className="text-center text-sm text-slate-500">No admin actions recorded yet.</p>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="py-2.5 text-xs">
                <p className="font-semibold text-slate-900 dark:text-white">
                  {l.action} · {l.targetType} #{l.targetId}
                </p>
                <p className="text-slate-600 dark:text-slate-300">{l.details}</p>
                <p className="text-slate-400">
                  By {l.adminEmail} · {new Date(l.createdAt).toLocaleString()}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* ID Card Preview Modal */}
      {selectedIdCardUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-700 bg-white dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                Private College ID Card Inspection
              </span>
              <button
                type="button"
                onClick={() => setSelectedIdCardUrl(null)}
                className="rounded p-1 text-slate-500 hover:text-slate-900 cursor-pointer dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[75vh] items-center justify-center bg-slate-100 p-4 dark:bg-slate-950">
              <img
                src={selectedIdCardUrl}
                alt="Submitted College ID card"
                referrerPolicy="no-referrer"
                className="max-h-[68vh] rounded object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
