import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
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
      await setDoc(
        userRef,
        {
          fullName: params.fullName.slice(0, 120),
          collegeName: params.collegeName.slice(0, 160),
          branch: params.branch.slice(0, 120),
          academicYear: params.academicYear.slice(0, 60),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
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
      await setDoc(
        privateRef,
        {
          email: (params.email || fbUser.email || '').slice(0, 254),
          prnNumber: params.prnNumber.slice(0, 64),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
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
      await setDoc(
        verifRef,
        {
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
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `verifications/${uid}`);
  }
}
