import React, { useState } from 'react';
import { AlertCircle, Clock, FileUp, LogOut, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext.tsx';
import { auth, firestoreDb } from '../lib/firebase.ts';
import { defaultNotificationPrefs, uidToNumericId, uploadBinaryFile } from '../lib/firestoreCore.ts';

export const VerificationGate: React.FC = () => {
  const {
    user,
    profile,
    latestVerification,
    needsRegistration,
    emailUnverified,
    refreshMe,
    resendVerificationEmail,
    signOut,
  } = useAuth();

  const [fullName, setFullName] = useState(profile?.fullName || latestVerification?.submittedName || '');
  const [collegeName, setCollegeName] = useState(profile?.collegeName || latestVerification?.submittedCollege || '');
  const [branch, setBranch] = useState(profile?.branch || latestVerification?.submittedBranch || '');
  const [academicYear, setAcademicYear] = useState(profile?.academicYear || latestVerification?.submittedYear || 'Second Year');
  const [prnNumber, setPrnNumber] = useState(profile?.prnNumber || latestVerification?.submittedPrn || '');
  const [idCardFile, setIdCardFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!idCardFile) {
      setError('Please upload your College ID Card.');
      return;
    }
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      setError('Please verify your email address before submitting your College ID.');
      return;
    }
    setBusy(true);
    try {
      const uid = fbUser.uid;
      const uploaded = await uploadBinaryFile(idCardFile, 'id_card', 'admin_only');
      const userRef = doc(firestoreDb, 'users', uid);
      const userSnap = await getDoc(userRef);

      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid,
          numericId: uidToNumericId(uid),
          fullName: fullName.trim().slice(0, 120),
          collegeName: collegeName.trim().slice(0, 160),
          branch: branch.trim().slice(0, 120),
          academicYear: academicYear.slice(0, 60),
          verificationStatus: 'pending',
          role: 'student',
          isSuspended: false,
          isClubLeaderVerified: false,
          isGlobalClubLeader: false,
          canCreateClub: false,
          canCreateTeam: false,
          visibility: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          fullName: fullName.trim().slice(0, 120),
          collegeName: collegeName.trim().slice(0, 160),
          branch: branch.trim().slice(0, 120),
          academicYear: academicYear.slice(0, 60),
          updatedAt: serverTimestamp(),
        });
      }

      const privRef = doc(firestoreDb, 'users', uid, 'private', 'account');
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          uid,
          email: (user?.email || fbUser.email || '').slice(0, 254),
          prnNumber: prnNumber.trim().slice(0, 64),
          notificationPrefs: defaultNotificationPrefs(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privRef, {
          email: (user?.email || fbUser.email || '').slice(0, 254),
          prnNumber: prnNumber.trim().slice(0, 64),
          updatedAt: serverTimestamp(),
        });
      }

      const verifRef = doc(firestoreDb, 'verifications', uid);
      const verifSnap = await getDoc(verifRef);
      if (!verifSnap.exists()) {
        await setDoc(verifRef, {
          userId: uid,
          submittedName: fullName.trim().slice(0, 120),
          submittedPrn: prnNumber.trim().slice(0, 64),
          submittedCollege: collegeName.trim().slice(0, 160),
          submittedBranch: branch.trim().slice(0, 120),
          submittedYear: academicYear.slice(0, 60),
          idCardFileId: uploaded.storageKey,
          status: 'pending',
          statusMessage: 'Your College ID card is queued for administrator review.',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(verifRef, {
          submittedName: fullName.trim().slice(0, 120),
          submittedPrn: prnNumber.trim().slice(0, 64),
          submittedCollege: collegeName.trim().slice(0, 160),
          submittedBranch: branch.trim().slice(0, 120),
          submittedYear: academicYear.slice(0, 60),
          idCardFileId: uploaded.storageKey,
          status: 'pending',
          statusMessage: 'Resubmitted for administrator review.',
          updatedAt: serverTimestamp(),
        });
      }

      await refreshMe();
      setIdCardFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit verification.');
    } finally {
      setBusy(false);
    }
  };

  const isRejected = !needsRegistration && user?.verificationStatus === 'rejected';
  const isPending = !needsRegistration && user?.verificationStatus === 'pending';

  return (
    <div className="min-h-screen bg-slate-50 px-6 py-12 dark:bg-slate-950">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-center justify-between">
          <span className="font-display text-xl font-bold text-indigo-950 dark:text-white">
            CampusConnect
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => refreshMe()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check Status
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          {emailUnverified && (
            <div>
              <div className="flex items-center gap-3 text-indigo-900 dark:text-blue-400">
                <Mail className="h-6 w-6" />
                <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                  Verify Your Email Address
                </h1>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                We sent a verification link to <strong>{user?.email}</strong>. Click the link in your inbox, then press <strong>Check Status</strong> to complete your student profile in Firestore.
              </p>
              {notice && (
                <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  {notice}
                </div>
              )}
              <button
                type="button"
                onClick={async () => {
                  await resendVerificationEmail().catch(() => {});
                  setNotice('Verification email resent. Please check your inbox.');
                }}
                className="mt-5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
              >
                Resend Verification Email
              </button>
            </div>
          )}

          {!emailUnverified && isPending && (
            <div>
              <div className="flex items-center gap-3 text-amber-700 dark:text-amber-400">
                <Clock className="h-6 w-6" />
                <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                  Pending Verification
                </h1>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {latestVerification?.statusMessage ||
                  'Your College ID card is currently under review by an authorized CampusConnect administrator. Private communities and student networking will unlock automatically once approved.'}
              </p>

              <div className="mt-6 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm dark:border-slate-800 dark:bg-slate-950 sm:grid-cols-2">
                <div>
                  <span className="text-xs font-medium text-slate-500">Student Name</span>
                  <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {latestVerification?.submittedName || profile?.fullName}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-slate-500">PRN Number</span>
                  <p className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white">
                    {latestVerification?.submittedPrn || profile?.prnNumber}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-slate-500">College Name</span>
                  <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {latestVerification?.submittedCollege || profile?.collegeName}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-slate-500">Branch</span>
                  <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {latestVerification?.submittedBranch || profile?.branch}
                  </p>
                </div>
              </div>
            </div>
          )}

          {!emailUnverified && (isRejected || needsRegistration) && (
            <div>
              {isRejected ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-5 dark:border-red-900/50 dark:bg-red-950/40">
                  <div className="flex items-center gap-2.5 text-red-800 dark:text-red-300">
                    <ShieldAlert className="h-5 w-5" />
                    <h1 className="font-display text-lg font-bold">
                      Verification Rejected — Resubmission Required
                    </h1>
                  </div>
                  <p className="mt-2 text-sm text-red-700 dark:text-red-300">
                    Reason: {latestVerification?.rejectionReason || 'Submitted details did not match your College ID card.'}
                  </p>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2.5 text-indigo-900 dark:text-blue-400">
                    <AlertCircle className="h-5 w-5" />
                    <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                      Complete Student Verification
                    </h1>
                  </div>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                    Provide your college details and upload your official College ID card to verify your CampusConnect account.
                  </p>
                </div>
              )}

              {error && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Full Student Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      PRN Number *
                    </label>
                    <input
                      type="text"
                      required
                      value={prnNumber}
                      onChange={(e) => setPrnNumber(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      College Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={collegeName}
                      onChange={(e) => setCollegeName(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Branch *
                    </label>
                    <input
                      type="text"
                      required
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Academic Year *
                    </label>
                    <select
                      required
                      value={academicYear}
                      onChange={(e) => setAcademicYear(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="First Year">First Year</option>
                      <option value="Second Year">Second Year</option>
                      <option value="Third Year">Third Year</option>
                      <option value="Final Year">Final Year</option>
                      <option value="Postgraduate">Postgraduate</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Upload College ID Card (JPG, PNG, or PDF) *
                  </label>
                  <label className="mt-1.5 flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 hover:border-blue-600 dark:border-slate-700 dark:bg-slate-950">
                    <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
                      <FileUp className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                      <span>{idCardFile ? idCardFile.name : 'Choose College ID card file...'}</span>
                    </div>
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">Browse</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => setIdCardFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg bg-indigo-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {busy ? 'Submitting...' : isRejected ? 'Resubmit Corrected Verification' : 'Submit Verification'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
