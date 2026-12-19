import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, firestoreDb, googleAuthProvider } from '../lib/firebase.ts';
import {
  defaultNotificationPrefs,
  ensureAuthSessionDocs,
  uidToNumericId,
  uploadBinaryFile,
} from '../lib/firestoreCore.ts';
import type { AuthUser, StudentProfile, VerificationSummary } from '../types/campus.ts';

interface RegisterParams {
  fullName: string;
  email: string;
  collegeName: string;
  branch: string;
  academicYear: string;
  prnNumber: string;
  password: string;
  idCardFile: File;
}

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  profile: StudentProfile | null;
  latestVerification: VerificationSummary | null;
  needsRegistration: boolean;
  emailUnverified: boolean;
  loading: boolean;
  onlineUserIds: number[];
  ws: WebSocket | null;
  wsSubscribers: React.MutableRefObject<Set<(msg: Record<string, unknown>) => void>>;
  refreshMe: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: RegisterParams) => Promise<{ needsEmailVerify: boolean }>;
  resendVerificationEmail: () => Promise<void>;
  signOut: () => Promise<void>;
  subscribeRoom: (roomKey: string) => void;
  unsubscribeRoom: (roomKey: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [latestVerification, setLatestVerification] = useState<VerificationSummary | null>(null);
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [emailUnverified, setEmailUnverified] = useState(false);
  const [loading, setLoading] = useState(true);
  const [onlineUserIds, setOnlineUserIds] = useState<number[]>([]);
  const [wsInstance, setWsInstance] = useState<WebSocket | null>(null);
  const wsSubscribers = useRef<Set<(msg: Record<string, unknown>) => void>>(new Set());
  const activeRoomsRef = useRef<Set<string>>(new Set());

  const applySession = useCallback(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      setToken(null);
      setUser(null);
      setProfile(null);
      setLatestVerification(null);
      setNeedsRegistration(false);
      setEmailUnverified(false);
      return;
    }
    const idToken = await fbUser.getIdToken();
    setToken(idToken);
    setEmailUnverified(!fbUser.emailVerified);
    const snap = await ensureAuthSessionDocs();
    if (snap) {
      setUser(snap.user);
      setProfile(snap.profile);
      setLatestVerification(snap.latestVerification);
      setNeedsRegistration(Boolean(snap.needsRegistration));
    }
  }, []);

  const refreshMe = useCallback(async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload().catch(() => {});
      await auth.currentUser.getIdToken(true).catch(() => {});
    }
    await applySession();
  }, [applySession]);

  useEffect(() => {
    let cancelled = false;
    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      if (cancelled) return;
      if (!fbUser) {
        setToken(null);
        setUser(null);
        setProfile(null);
        setLatestVerification(null);
        setNeedsRegistration(false);
        setEmailUnverified(false);
        setLoading(false);
        return;
      }
      try {
        await applySession();
      } catch (err) {
        console.error('Firestore auth hydration error:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [applySession]);

  // Real-time WebSocket connection for presence & WebRTC signaling
  useEffect(() => {
    if (!token || !user || !auth.currentUser?.emailVerified) {
      if (wsInstance) {
        wsInstance.close();
        setWsInstance(null);
      }
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    setWsInstance(ws);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token }));
      for (const rk of activeRoomsRef.current) {
        ws.send(JSON.stringify({ type: 'room:subscribe', roomKey: rk }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        if (
          (parsed.type === 'auth:ok' || parsed.type === 'presence:update') &&
          Array.isArray(parsed.onlineUserIds)
        ) {
          setOnlineUserIds(parsed.onlineUserIds);
        }
        for (const cb of wsSubscribers.current) {
          cb(parsed);
        }
      } catch {
        // ignore invalid json
      }
    };

    ws.onclose = () => {
      setWsInstance(null);
    };

    return () => {
      ws.close();
    };
  }, [token, user?.id]);

  const subscribeRoom = useCallback(
    (roomKey: string) => {
      activeRoomsRef.current.add(roomKey);
      if (wsInstance && wsInstance.readyState === WebSocket.OPEN) {
        wsInstance.send(JSON.stringify({ type: 'room:subscribe', roomKey }));
      }
    },
    [wsInstance]
  );

  const unsubscribeRoom = useCallback(
    (roomKey: string) => {
      activeRoomsRef.current.delete(roomKey);
      if (wsInstance && wsInstance.readyState === WebSocket.OPEN) {
        wsInstance.send(JSON.stringify({ type: 'room:unsubscribe', roomKey }));
      }
    },
    [wsInstance]
  );

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleAuthProvider);
    await applySession();
  }, [applySession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      await applySession();
    },
    [applySession]
  );

  const registerWithEmail = useCallback(
    async (params: RegisterParams): Promise<{ needsEmailVerify: boolean }> => {
      const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
      await updateProfile(cred.user, { displayName: params.fullName.trim() });
      const uploaded = await uploadBinaryFile(params.idCardFile, 'id_card', 'admin_only');
      if (!cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => {});
        await applySession();
        return { needsEmailVerify: true };
      }

      const uid = cred.user.uid;
      const numericId = uidToNumericId(uid);
      await setDoc(doc(firestoreDb, 'users', uid), {
        uid,
        numericId,
        fullName: params.fullName.trim().slice(0, 120),
        collegeName: params.collegeName.trim().slice(0, 160),
        branch: params.branch.trim().slice(0, 120),
        academicYear: params.academicYear.trim().slice(0, 60),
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
      await setDoc(doc(firestoreDb, 'users', uid, 'private', 'account'), {
        uid,
        email: params.email.trim().toLowerCase().slice(0, 254),
        prnNumber: params.prnNumber.trim().slice(0, 64),
        notificationPrefs: defaultNotificationPrefs(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(firestoreDb, 'verifications', uid), {
        userId: uid,
        submittedName: params.fullName.trim().slice(0, 120),
        submittedPrn: params.prnNumber.trim().slice(0, 64),
        submittedCollege: params.collegeName.trim().slice(0, 160),
        submittedBranch: params.branch.trim().slice(0, 120),
        submittedYear: params.academicYear.trim().slice(0, 60),
        idCardFileId: uploaded.storageKey,
        status: 'pending',
        statusMessage: 'Your College ID card is queued for administrator review.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await applySession();
      return { needsEmailVerify: false };
    },
    [applySession]
  );

  const resendVerificationEmail = useCallback(async () => {
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await sendEmailVerification(auth.currentUser);
    }
  }, []);

  const signOut = useCallback(async () => {
    setToken(null);
    setUser(null);
    setProfile(null);
    setLatestVerification(null);
    setNeedsRegistration(false);
    setEmailUnverified(false);
    await firebaseSignOut(auth).catch(() => {});
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        profile,
        latestVerification,
        needsRegistration,
        emailUnverified,
        loading,
        onlineUserIds,
        ws: wsInstance,
        wsSubscribers,
        refreshMe,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resendVerificationEmail,
        signOut,
        subscribeRoom,
        unsubscribeRoom,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
