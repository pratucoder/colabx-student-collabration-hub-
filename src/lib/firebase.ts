import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
export const firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export interface FirestoreStudentSnapshot {
  profile: {
    fullName: string;
    collegeName: string;
    branch: string;
    academicYear: string;
    prnNumber: string;
    email: string;
    verificationStatus: 'pending' | 'approved' | 'rejected';
  } | null;
  verification: {
    submittedName: string;
    submittedPrn: string;
    submittedCollege: string;
    submittedBranch: string;
    submittedYear: string;
    status: 'pending' | 'approved' | 'rejected';
    statusMessage: string;
    createdAt: string;
    updatedAt: string;
  } | null;
}

export async function loadStudentFromFirestore(): Promise<FirestoreStudentSnapshot | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;

  const uid = fbUser.uid;
  let profileData: Record<string, unknown> | null = null;
  let privateData: Record<string, unknown> | null = null;
  let verifData: Record<string, unknown> | null = null;

  try {
    const snap = await getDoc(doc(firestoreDb, 'users', uid));
    if (snap.exists()) profileData = snap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  try {
    const snap = await getDoc(doc(firestoreDb, 'users', uid, 'private', 'account'));
    if (snap.exists()) privateData = snap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/private/account`);
  }

  try {
    const snap = await getDoc(doc(firestoreDb, 'verifications', uid));
    if (snap.exists()) verifData = snap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `verifications/${uid}`);
  }

  const profile = profileData
    ? {
        fullName: String(profileData.fullName || ''),
        collegeName: String(profileData.collegeName || ''),
        branch: String(profileData.branch || ''),
        academicYear: String(profileData.academicYear || 'Second Year'),
        prnNumber: String(privateData?.prnNumber || verifData?.submittedPrn || ''),
        email: String(privateData?.email || fbUser.email || ''),
        verificationStatus: (profileData.verificationStatus as 'pending' | 'approved' | 'rejected') || 'pending',
      }
    : null;

  const verification = verifData
    ? {
        submittedName: String(verifData.submittedName || ''),
        submittedPrn: String(verifData.submittedPrn || ''),
        submittedCollege: String(verifData.submittedCollege || ''),
        submittedBranch: String(verifData.submittedBranch || ''),
        submittedYear: String(verifData.submittedYear || 'Second Year'),
        status: (verifData.status as 'pending' | 'approved' | 'rejected') || 'pending',
        statusMessage: String(verifData.statusMessage || ''),
        createdAt: tsToIso(verifData.createdAt),
        updatedAt: tsToIso(verifData.updatedAt),
      }
    : null;

  return { profile, verification };
}

export async function syncStudentToFirestore(params: {
  fullName: string;
  email: string;
  collegeName: string;
  branch: string;
  academicYear: string;
  prnNumber: string;
  statusMessage?: string;
}) {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = fbUser.uid;
  const userRef = doc(firestoreDb, 'users', uid);
  const privateRef = doc(firestoreDb, 'users', uid, 'private', 'account');
  const verifRef = doc(firestoreDb, 'verifications', uid);

  try {
    const existingUser = await getDoc(userRef);
    if (!existingUser.exists()) {
      await setDoc(userRef, {
        uid,
        fullName: params.fullName.slice(0, 120),
        collegeName: params.collegeName.slice(0, 160),
        branch: params.branch.slice(0, 120),
        academicYear: params.academicYear.slice(0, 60),
        verificationStatus: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        fullName: params.fullName.slice(0, 120),
        collegeName: params.collegeName.slice(0, 160),
        branch: params.branch.slice(0, 120),
        academicYear: params.academicYear.slice(0, 60),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  try {
    const existingPrivate = await getDoc(privateRef);
    if (!existingPrivate.exists()) {
      await setDoc(privateRef, {
        uid,
        email: (params.email || fbUser.email || '').slice(0, 254),
        prnNumber: params.prnNumber.slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: (params.email || fbUser.email || '').slice(0, 254),
        prnNumber: params.prnNumber.slice(0, 64),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/account`);
  }

  try {
    const existingVerif = await getDoc(verifRef);
    if (!existingVerif.exists()) {
      await setDoc(verifRef, {
        userId: uid,
        submittedName: params.fullName.slice(0, 120),
        submittedPrn: params.prnNumber.slice(0, 64),
        submittedCollege: params.collegeName.slice(0, 160),
        submittedBranch: params.branch.slice(0, 120),
        submittedYear: params.academicYear.slice(0, 60),
        status: 'pending',
        statusMessage: (
          params.statusMessage || 'Your College ID card is queued for administrator review.'
        ).slice(0, 400),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existingVerif.data()?.status === 'rejected') {
      await updateDoc(verifRef, {
        submittedName: params.fullName.slice(0, 120),
        submittedPrn: params.prnNumber.slice(0, 64),
        submittedCollege: params.collegeName.slice(0, 160),
        submittedBranch: params.branch.slice(0, 120),
        submittedYear: params.academicYear.slice(0, 60),
        status: 'pending',
        statusMessage: (
          params.statusMessage || 'Resubmitted for administrator review.'
        ).slice(0, 400),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `verifications/${uid}`);
  }
}

export async function updateStudentProfileInFirestore(params: {
  fullName: string;
  collegeName: string;
  branch: string;
  academicYear: string;
}) {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = fbUser.uid;
  const userRef = doc(firestoreDb, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    await updateDoc(userRef, {
      fullName: params.fullName.trim().slice(0, 120) || 'Student',
      collegeName: params.collegeName.trim().slice(0, 160) || 'Campus',
      branch: params.branch.trim().slice(0, 120) || 'General',
      academicYear: params.academicYear.trim().slice(0, 60) || 'Second Year',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export interface FirestoreAdminVerification {
  userId: string;
  submittedName: string;
  submittedPrn: string;
  submittedCollege: string;
  submittedBranch: string;
  submittedYear: string;
  status: 'pending' | 'approved' | 'rejected';
  statusMessage: string;
  createdAt: string;
  updatedAt: string;
}

export async function listFirestoreVerificationsForAdmin(): Promise<FirestoreAdminVerification[]> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return [];

  const path = 'verifications';
  try {
    const snap = await getDocs(query(collection(firestoreDb, path), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        userId: String(data.userId || d.id),
        submittedName: String(data.submittedName || ''),
        submittedPrn: String(data.submittedPrn || ''),
        submittedCollege: String(data.submittedCollege || ''),
        submittedBranch: String(data.submittedBranch || ''),
        submittedYear: String(data.submittedYear || ''),
        status: (data.status as 'pending' | 'approved' | 'rejected') || 'pending',
        statusMessage: String(data.statusMessage || ''),
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function decideFirestoreVerification(
  userId: string,
  decision: 'approved' | 'rejected',
  statusMessage?: string
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const finalMessage = (
    statusMessage?.trim() ||
    (decision === 'approved'
      ? 'Verified against your College ID card.'
      : 'Verification declined. Please review your details and resubmit.')
  ).slice(0, 400);

  try {
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'verifications', userId), {
      status: decision,
      statusMessage: finalMessage,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(firestoreDb, 'users', userId), {
      verificationStatus: decision,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `verifications/${userId}`);
  }
}

export interface FirestoreCommunityPost {
  id: string;
  authorId: string;
  authorName: string;
  authorCollege: string;
  authorBranch: string;
  postType: 'update' | 'project' | 'certificate' | 'achievement';
  content: string;
  githubLink: string;
  linkedinLink: string;
  createdAt: string;
}

export async function listFirestorePosts(): Promise<FirestoreCommunityPost[]> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return [];

  const path = 'posts';
  try {
    const snap = await getDocs(
      query(collection(firestoreDb, path), where('visibility', '==', 'verified'), limit(50))
    );
    const items = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        authorId: String(data.authorId || ''),
        authorName: String(data.authorName || 'Student'),
        authorCollege: String(data.authorCollege || ''),
        authorBranch: String(data.authorBranch || ''),
        postType: (data.postType as FirestoreCommunityPost['postType']) || 'update',
        content: String(data.content || ''),
        githubLink: String(data.githubLink || ''),
        linkedinLink: String(data.linkedinLink || ''),
        createdAt: tsToIso(data.createdAt),
      };
    });
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createFirestorePost(params: {
  authorName: string;
  authorCollege: string;
  authorBranch: string;
  postType: 'update' | 'project' | 'certificate' | 'achievement';
  content: string;
  githubLink?: string;
  linkedinLink?: string;
}): Promise<string | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;

  const postId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const path = `posts/${postId}`;
  try {
    await setDoc(doc(firestoreDb, 'posts', postId), {
      authorId: fbUser.uid,
      authorName: (params.authorName.trim() || fbUser.displayName || 'Student').slice(0, 120),
      authorCollege: params.authorCollege.trim().slice(0, 160),
      authorBranch: params.authorBranch.trim().slice(0, 120),
      postType: params.postType,
      content: params.content.trim().slice(0, 4000),
      githubLink: (params.githubLink || '').trim().slice(0, 500),
      linkedinLink: (params.linkedinLink || '').trim().slice(0, 500),
      visibility: 'verified',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return postId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFirestorePost(postId: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  try {
    await deleteDoc(doc(firestoreDb, 'posts', postId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `posts/${postId}`);
  }
}
