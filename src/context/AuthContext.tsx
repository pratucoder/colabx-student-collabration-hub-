import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onIdTokenChanged, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { apiFetch } from '../lib/api.ts';
import type { AuthUser, StudentProfile, VerificationSummary } from '../types/campus.ts';

interface AuthContextValue {
  token: string | null;
  user: AuthUser | null;
  profile: StudentProfile | null;
  latestVerification: VerificationSummary | null;
  needsRegistration: boolean;
  loading: boolean;
  onlineUserIds: number[];
  ws: WebSocket | null;
  wsSubscribers: React.MutableRefObject<Set<(msg: Record<string, unknown>) => void>>;
  refreshMe: () => Promise<void>;
  setSessionFromAuthResponse: (data: {
    token?: string;
    user: AuthUser;
    profile: StudentProfile | null;
    latestVerification: VerificationSummary | null;
    needsRegistration?: boolean;
  }) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  subscribeRoom: (roomKey: string) => void;
  unsubscribeRoom: (roomKey: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_TOKEN_KEY = 'cc_session_token';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [latestVerification, setLatestVerification] = useState<VerificationSummary | null>(null);
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [loading, setLoading] = useState(true);
  const [onlineUserIds, setOnlineUserIds] = useState<number[]>([]);
  const [wsInstance, setWsInstance] = useState<WebSocket | null>(null);
  const wsSubscribers = useRef<Set<(msg: Record<string, unknown>) => void>>(new Set());
  const activeRoomsRef = useRef<Set<string>>(new Set());
  const customTokenRef = useRef<string | null>(null);
  const syncingGoogleRef = useRef(false);

  const setSessionFromAuthResponse = useCallback(
    (data: {
      token?: string;
      user: AuthUser;
      profile: StudentProfile | null;
      latestVerification: VerificationSummary | null;
      needsRegistration?: boolean;
    }) => {
      if (data.token) {
        customTokenRef.current = data.token;
        setToken(data.token);
        try {
          localStorage.setItem(SESSION_TOKEN_KEY, data.token);
        } catch {
          // ignore storage errors
        }
      }
      setUser(data.user);
      setProfile(data.profile);
      setLatestVerification(data.latestVerification);
      setNeedsRegistration(Boolean(data.needsRegistration));
    },
    []
  );

  const refreshMe = useCallback(async () => {
    const activeToken = customTokenRef.current || token;
    if (!activeToken) return;
    const data = await apiFetch<{
      user: AuthUser;
      profile: StudentProfile | null;
      latestVerification: VerificationSummary | null;
      needsRegistration: boolean;
    }>('/api/auth/me', activeToken);
    setUser(data.user);
    setProfile(data.profile);
    setLatestVerification(data.latestVerification);
    setNeedsRegistration(data.needsRegistration);
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | undefined;

    const initAuth = async () => {
      let savedToken: string | null = null;
      try {
        savedToken = localStorage.getItem(SESSION_TOKEN_KEY);
      } catch {
        savedToken = null;
      }

      if (savedToken) {
        try {
          customTokenRef.current = savedToken;
          const res = await apiFetch<{
            user: AuthUser;
            profile: StudentProfile | null;
            latestVerification: VerificationSummary | null;
            needsRegistration: boolean;
          }>('/api/auth/me', savedToken);
          if (!cancelled) {
            setToken(savedToken);
            setUser(res.user);
            setProfile(res.profile);
            setLatestVerification(res.latestVerification);
            setNeedsRegistration(res.needsRegistration);
            setLoading(false);
          }
        } catch {
          customTokenRef.current = null;
          try {
            localStorage.removeItem(SESSION_TOKEN_KEY);
          } catch {
            // ignore
          }
        }
      }

      unsub = onIdTokenChanged(auth, async (fbUser) => {
        if (cancelled || customTokenRef.current || syncingGoogleRef.current) {
          if (!cancelled && !syncingGoogleRef.current) setLoading(false);
          return;
        }
        if (!fbUser) {
          setToken(null);
          setUser(null);
          setProfile(null);
          setLatestVerification(null);
          setNeedsRegistration(false);
          setLoading(false);
          return;
        }
        try {
          const idToken = await fbUser.getIdToken();
          setToken(idToken);
          const res = await apiFetch<{
            user: AuthUser;
            profile: StudentProfile | null;
            latestVerification: VerificationSummary | null;
            needsRegistration: boolean;
          }>('/api/auth/firebase-sync', idToken, { method: 'POST' });
          if (!cancelled) {
            setSessionFromAuthResponse(res);
          }
        } catch (err) {
          console.error('Firebase auth sync error:', err);
        } finally {
          if (!cancelled) setLoading(false);
        }
      });
    };

    void initAuth();

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [setSessionFromAuthResponse]);

  // Real-time WebSocket connection
  useEffect(() => {
    if (!token || !user) {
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
        if (parsed.type === 'auth:ok' && Array.isArray(parsed.onlineUserIds)) {
          setOnlineUserIds(parsed.onlineUserIds);
        } else if (parsed.type === 'presence:update' && Array.isArray(parsed.onlineUserIds)) {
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
    customTokenRef.current = null;
    try {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // ignore
    }
    syncingGoogleRef.current = true;
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      setToken(idToken);
      const res = await apiFetch<{
        user: AuthUser;
        profile: StudentProfile | null;
        latestVerification: VerificationSummary | null;
        needsRegistration: boolean;
      }>('/api/auth/firebase-sync', idToken, { method: 'POST' });
      setSessionFromAuthResponse(res);
    } finally {
      syncingGoogleRef.current = false;
    }
  }, [setSessionFromAuthResponse]);

  const signOut = useCallback(async () => {
    customTokenRef.current = null;
    try {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
    setProfile(null);
    setLatestVerification(null);
    setNeedsRegistration(false);
    try {
      await firebaseSignOut(auth);
    } catch {
      // ignore if signed in via custom session
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        profile,
        latestVerification,
        needsRegistration,
        loading,
        onlineUserIds,
        ws: wsInstance,
        wsSubscribers,
        refreshMe,
        setSessionFromAuthResponse,
        signInWithGoogle,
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
