import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, firestoreDb, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  AuthUser,
  NotificationPreferences,
  ProjectEntry,
  PublicStudent,
  StudentProfile,
  VerificationSummary,
} from '../types/campus.ts';

export const ADMIN_EMAIL = 'connect.pratikshak@gmail.com';

export function uidToNumericId(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 2147483646) + 1;
}

const fileKeyByNumericId = new Map<number, string>();
const entityDocIdByNumeric = new Map<string, string>(); // `${col}:${numId}` -> docId

export function registerEntityId(col: string, docId: string, numericId?: number): number {
  const num = numericId && numericId > 0 ? numericId : uidToNumericId(`${col}:${docId}`);
  entityDocIdByNumeric.set(`${col}:${num}`, docId);
  return num;
}

export function getRegisteredDocId(col: string, numericId: number): string | null {
  return entityDocIdByNumeric.get(`${col}:${numericId}`) || null;
}

export function registerFileKey(storageKey?: string | null): number | null {
  if (!storageKey) return null;
  const num = uidToNumericId(`file:${storageKey}`);
  fileKeyByNumericId.set(num, storageKey);
  return num;
}

export function getFileStorageKey(fileId: number | null | undefined): string | null {
  if (!fileId) return null;
  return fileKeyByNumericId.get(fileId) || null;
}

export function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function safeUrl(raw?: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export function parseTags(raw: unknown): string[] {
  let items: string[] = [];
  if (Array.isArray(raw)) items = raw.map((x) => String(x));
  else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) items = parsed.map((x) => String(x));
      } catch {
        items = trimmed.split(',');
      }
    } else if (trimmed) items = trimmed.split(',');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.replace(/^#+/, '').trim().slice(0, 32);
    const k = clean.toLowerCase();
    if (clean && !seen.has(k)) {
      seen.add(k);
      out.push(clean);
    }
    if (out.length >= 15) break;
  }
  return out;
}

export function defaultNotificationPrefs(): NotificationPreferences {
  return { connections: true, messages: true, rooms: true, meetings: true, deadlines: true };
}

export function isCurrentAdmin(): boolean {
  const u = auth.currentUser;
  return Boolean(u && u.emailVerified && u.email?.toLowerCase() === ADMIN_EMAIL);
}

export function newDocId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function sortPairKey(a: string, b: string): string {
  return [a, b].sort().join('__');
}

export async function resolveDocIdByNumeric(col: string, numericId: number): Promise<string | null> {
  const cached = getRegisteredDocId(col, numericId);
  if (cached) return cached;
  try {
    const snap = await getDocs(
      query(collection(firestoreDb, col), where('numericId', '==', numericId), limit(1))
    );
    if (!snap.empty) {
      const id = snap.docs[0].id;
      registerEntityId(col, id, numericId);
      return id;
    }
    return null;
  } catch {
    return null;
  }
}

export function mapUserDocToPublic(
  uid: string,
  data: Record<string, unknown>,
  onlineSet?: Set<number>
): PublicStudent {
  const numericId = Number(data.numericId) || registerEntityId('users', uid);
  registerEntityId('users', uid, numericId);
  const avatarKey = typeof data.avatarFileId === 'string' && data.avatarFileId ? data.avatarFileId : null;
  return {
    id: numericId,
    role: String(data.role || 'student'),
    verificationStatus: String(data.verificationStatus || 'pending'),
    isClubLeaderVerified: Boolean(data.isClubLeaderVerified),
    isGlobalClubLeader: Boolean(data.isGlobalClubLeader),
    isOnline: onlineSet ? onlineSet.has(numericId) : false,
    fullName: String(data.fullName || 'Student'),
    collegeName: String(data.collegeName || ''),
    branch: String(data.branch || ''),
    academicYear: String(data.academicYear || ''),
    avatarFileId: registerFileKey(avatarKey),
    aboutMe: String(data.aboutMe || ''),
    skills: Array.isArray(data.skills) ? data.skills.map(String) : [],
    interests: Array.isArray(data.interests) ? data.interests.map(String) : [],
    projects: Array.isArray(data.projects) ? (data.projects as ProjectEntry[]) : [],
    achievements: Array.isArray(data.achievements) ? data.achievements.map(String) : [],
    githubUrl: String(data.githubUrl || ''),
    linkedinUrl: String(data.linkedinUrl || ''),
    portfolioUrl: String(data.portfolioUrl || ''),
    websiteUrl: String(data.websiteUrl || ''),
    contactPreferences: String(data.contactPreferences || 'Verified campus connections'),
  };
}

export async function loadAllVisibleUsers(): Promise<Map<string, { raw: Record<string, unknown>; public: PublicStudent }>> {
  const map = new Map<string, { raw: Record<string, unknown>; public: PublicStudent }>();
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return map;

  try {
    const q = isCurrentAdmin()
      ? query(collection(firestoreDb, 'users'), limit(200))
      : query(collection(firestoreDb, 'users'), where('visibility', '==', 'verified'), limit(200));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, unknown>;
      map.set(d.id, { raw, public: mapUserDocToPublic(d.id, raw) });
    }
    if (!map.has(fbUser.uid)) {
      const selfSnap = await getDoc(doc(firestoreDb, 'users', fbUser.uid));
      if (selfSnap.exists()) {
        const raw = selfSnap.data() as Record<string, unknown>;
        map.set(selfSnap.id, { raw, public: mapUserDocToPublic(selfSnap.id, raw) });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
  return map;
}

export async function ensureAuthSessionDocs(): Promise<{
  user: AuthUser;
  profile: StudentProfile | null;
  latestVerification: VerificationSummary | null;
  needsRegistration: boolean;
} | null> {
  const fbUser = auth.currentUser;
  if (!fbUser) return null;

  const uid = fbUser.uid;
  const email = (fbUser.email || '').toLowerCase();
  const isAdminEmail = fbUser.emailVerified && email === ADMIN_EMAIL;
  const numericId = uidToNumericId(uid);
  registerEntityId('users', uid, numericId);

  if (!fbUser.emailVerified) {
    return {
      user: {
        id: numericId,
        uid,
        email,
        role: 'student',
        verificationStatus: 'pending',
        isSuspended: false,
        isClubLeaderVerified: false,
        isGlobalClubLeader: false,
        canCreateClub: false,
        canCreateTeam: false,
      },
      profile: null,
      latestVerification: null,
      needsRegistration: true,
    };
  }

  let userData: Record<string, unknown> | null = null;
  let privateData: Record<string, unknown> | null = null;
  let verifData: Record<string, unknown> | null = null;

  try {
    const userSnap = await getDoc(doc(firestoreDb, 'users', uid));
    if (userSnap.exists()) {
      userData = userSnap.data() as Record<string, unknown>;
    } else if (isAdminEmail) {
      const payload = {
        uid,
        numericId,
        fullName: (fbUser.displayName || 'Administrator').slice(0, 120),
        collegeName: 'CampusConnect Administration',
        branch: 'Platform Admin',
        academicYear: 'Admin',
        verificationStatus: 'approved',
        role: 'admin',
        isSuspended: false,
        isClubLeaderVerified: true,
        isGlobalClubLeader: false,
        canCreateClub: true,
        canCreateTeam: true,
        visibility: 'verified',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(firestoreDb, 'users', uid), payload);
      await setDoc(doc(firestoreDb, 'users', uid, 'private', 'account'), {
        uid,
        email: email.slice(0, 254),
        prnNumber: 'ADMIN',
        notificationPrefs: defaultNotificationPrefs(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      userData = { ...payload, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (userData) {
    try {
      const privSnap = await getDoc(doc(firestoreDb, 'users', uid, 'private', 'account'));
      if (privSnap.exists()) privateData = privSnap.data() as Record<string, unknown>;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}/private/account`);
    }
  }

  try {
    const verifSnap = await getDoc(doc(firestoreDb, 'verifications', uid));
    if (verifSnap.exists()) verifData = verifSnap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `verifications/${uid}`);
  }

  const resolvedRole: 'student' | 'admin' =
    isAdminEmail || userData?.role === 'admin' ? 'admin' : 'student';
  const resolvedNumId = Number(userData?.numericId) || numericId;
  registerEntityId('users', uid, resolvedNumId);

  const authUser: AuthUser = {
    id: resolvedNumId,
    uid,
    email: String(privateData?.email || email),
    role: resolvedRole,
    verificationStatus: (isAdminEmail
      ? 'approved'
      : (userData?.verificationStatus as 'pending' | 'approved' | 'rejected') || 'pending'),
    isSuspended: Boolean(userData?.isSuspended),
    isClubLeaderVerified: Boolean(userData?.isClubLeaderVerified || isAdminEmail),
    isGlobalClubLeader: Boolean(userData?.isGlobalClubLeader),
    canCreateClub: Boolean(userData?.canCreateClub || resolvedRole === 'admin' || userData?.isGlobalClubLeader),
    canCreateTeam: Boolean(userData?.canCreateTeam || resolvedRole === 'admin' || userData?.isGlobalClubLeader),
    createdAt: userData ? tsToIso(userData.createdAt) : undefined,
  };

  const avatarKey = typeof userData?.avatarFileId === 'string' && userData.avatarFileId ? userData.avatarFileId : null;
  const profile: StudentProfile | null = userData
    ? {
        id: resolvedNumId,
        userId: resolvedNumId,
        fullName: String(userData.fullName || fbUser.displayName || 'Student'),
        collegeName: String(userData.collegeName || ''),
        branch: String(userData.branch || ''),
        academicYear: String(userData.academicYear || 'Second Year'),
        prnNumber: String(privateData?.prnNumber || verifData?.submittedPrn || ''),
        avatarFileId: registerFileKey(avatarKey),
        aboutMe: String(userData.aboutMe || ''),
        skills: Array.isArray(userData.skills) ? userData.skills.map(String) : [],
        interests: Array.isArray(userData.interests) ? userData.interests.map(String) : [],
        projects: Array.isArray(userData.projects) ? (userData.projects as ProjectEntry[]) : [],
        achievements: Array.isArray(userData.achievements) ? userData.achievements.map(String) : [],
        githubUrl: String(userData.githubUrl || ''),
        linkedinUrl: String(userData.linkedinUrl || ''),
        portfolioUrl: String(userData.portfolioUrl || ''),
        websiteUrl: String(userData.websiteUrl || ''),
        contactPreferences: String(userData.contactPreferences || 'Verified campus connections'),
        notificationPrefs:
          (privateData?.notificationPrefs as NotificationPreferences | undefined) ||
          defaultNotificationPrefs(),
      }
    : null;

  const latestVerification: VerificationSummary | null = verifData
    ? {
        id: uidToNumericId(`verif:${uid}`),
        submittedName: String(verifData.submittedName || ''),
        submittedPrn: String(verifData.submittedPrn || ''),
        submittedCollege: String(verifData.submittedCollege || ''),
        submittedBranch: String(verifData.submittedBranch || ''),
        submittedYear: String(verifData.submittedYear || 'Second Year'),
        status: (verifData.status as 'pending' | 'approved' | 'rejected') || 'pending',
        statusMessage: String(verifData.statusMessage || ''),
        rejectionReason: verifData.rejectionReason ? String(verifData.rejectionReason) : null,
        createdAt: tsToIso(verifData.createdAt),
        reviewedAt: verifData.status !== 'pending' ? tsToIso(verifData.updatedAt) : null,
      }
    : null;

  return {
    user: authUser,
    profile,
    latestVerification,
    needsRegistration: resolvedRole !== 'admin' && !userData,
  };
}

export async function uploadBinaryFile(
  file: File,
  category: 'id_card' | 'certificate' | 'avatar' | 'post_media' | 'room_icon' | 'room_file',
  visibility: 'admin_only' | 'public_verified' | 'room_member' | 'owner',
  roomType?: 'leader' | 'club' | 'team',
  roomId?: string
): Promise<{ storageKey: string; numericFileId: number; metaDocId: string; originalName: string; mimeType: string; sizeBytes: number }> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new Error('You must be signed in to upload files.');
  const idToken = await fbUser.getIdToken();
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/files/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
    body: fd,
  });
  const data = (await res.json().catch(() => ({}))) as {
    storageKey?: string;
    originalName?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };
  if (!res.ok || !data.storageKey) {
    throw new Error(data.error || `File upload failed (${res.status}).`);
  }

  const metaDocId = newDocId('file');
  try {
    await setDoc(doc(firestoreDb, 'uploadedFiles', metaDocId), {
      ownerId: fbUser.uid,
      category,
      visibility,
      ...(roomType ? { roomType } : {}),
      ...(roomId ? { roomId } : {}),
      originalName: (data.originalName || file.name).slice(0, 240),
      mimeType: (data.mimeType || file.type || 'application/octet-stream').slice(0, 120),
      sizeBytes: Math.max(1, Math.min(8388608, Number(data.sizeBytes || file.size))),
      storageKey: data.storageKey,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `uploadedFiles/${metaDocId}`);
  }

  const numericFileId = registerFileKey(data.storageKey)!;
  return {
    storageKey: data.storageKey,
    numericFileId,
    metaDocId,
    originalName: data.originalName || file.name,
    mimeType: data.mimeType || file.type,
    sizeBytes: Number(data.sizeBytes || file.size),
  };
}

export async function createFirestoreNotification(params: {
  userId: string;
  type: string;
  title: string;
  body: string;
  linkType?: string;
  linkId?: string;
}) {
  try {
    await addDoc(collection(firestoreDb, 'notifications'), {
      userId: params.userId,
      type: params.type.slice(0, 64),
      title: params.title.slice(0, 200),
      body: params.body.slice(0, 1000),
      ...(params.linkType ? { linkType: params.linkType.slice(0, 64) } : {}),
      ...(params.linkId ? { linkId: params.linkId.slice(0, 128) } : {}),
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Notification write skipped:', err);
  }
}

export async function writeAdminLog(action: string, targetType: string, targetId: string, details: string) {
  const fbUser = auth.currentUser;
  if (!fbUser || !isCurrentAdmin()) return;
  const logId = newDocId('log');
  try {
    await setDoc(doc(firestoreDb, 'adminLogs', logId), {
      adminId: fbUser.uid,
      action: action.slice(0, 120),
      targetType: targetType.slice(0, 64),
      targetId: targetId.slice(0, 128),
      details: details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Admin log write skipped:', err);
  }
}

export async function upsertUserMembershipIndex(
  uid: string,
  roomType: 'leader' | 'club' | 'team',
  roomId: string,
  status: 'invited' | 'pending' | 'active' | 'approved' | 'rejected' | 'removed'
) {
  const ref = doc(firestoreDb, 'users', uid, 'memberships', `${roomType}_${roomId}`);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      userId: uid,
      roomType,
      roomId,
      status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(ref, { status, updatedAt: serverTimestamp() });
  }
}
