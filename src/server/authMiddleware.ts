import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { studentProfiles, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifySessionToken } from './security.ts';

export const PLATFORM_ADMIN_EMAILS = new Set([
  'connect.pratikshak@gmail.com',
  ...(process.env.ADMIN_EMAIL ? [process.env.ADMIN_EMAIL.toLowerCase()] : []),
]);

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  role: string;
  verificationStatus: string;
  isSuspended: boolean;
  isClubLeaderVerified: boolean;
  isGlobalClubLeader: boolean;
  canCreateClub: boolean;
  canCreateTeam: boolean;
  profile: typeof studentProfiles.$inferSelect | null;
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
}

export async function authenticateBearerToken(token: string): Promise<AuthenticatedUser | null> {
  // 1. Check CampusConnect signed session token
  const session = verifySessionToken(token);
  if (session) {
    const rows = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
    const user = rows[0];
    if (!user) return null;
    const profiles = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id))
      .limit(1);
    return {
      id: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
      verificationStatus: user.verificationStatus,
      isSuspended: user.isSuspended,
      isClubLeaderVerified: user.isClubLeaderVerified,
      isGlobalClubLeader: user.isGlobalClubLeader,
      canCreateClub: user.canCreateClub || user.role === 'admin' || user.isGlobalClubLeader,
      canCreateTeam: user.canCreateTeam || user.role === 'admin' || user.isGlobalClubLeader,
      profile: profiles[0] ?? null,
    };
  }

  // 2. Otherwise verify Firebase ID Token
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || `${decoded.uid}@campusconnect.local`).toLowerCase();
    const isAdminEmail = PLATFORM_ADMIN_EMAILS.has(email);

    const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    let user = existing[0];
    if (!user) {
      const byEmail = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (byEmail[0]) {
        user = byEmail[0];
      } else {
        const inserted = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email,
            role: isAdminEmail ? 'admin' : 'student',
            verificationStatus: isAdminEmail ? 'approved' : 'pending',
            isClubLeaderVerified: isAdminEmail,
            canCreateClub: isAdminEmail,
            canCreateTeam: isAdminEmail,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: { email },
          })
          .returning();
        user = inserted[0];
      }
    }

    if (isAdminEmail && user.role !== 'admin') {
      const updated = await db
        .update(users)
        .set({
          role: 'admin',
          verificationStatus: 'approved',
          isClubLeaderVerified: true,
          canCreateClub: true,
          canCreateTeam: true,
        })
        .where(eq(users.id, user.id))
        .returning();
      user = updated[0];
    }

    const profiles = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, user.id))
      .limit(1);

    return {
      id: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
      verificationStatus: user.verificationStatus,
      isSuspended: user.isSuspended,
      isClubLeaderVerified: user.isClubLeaderVerified,
      isGlobalClubLeader: user.isGlobalClubLeader,
      canCreateClub: user.canCreateClub || user.role === 'admin' || user.isGlobalClubLeader,
      canCreateTeam: user.canCreateTeam || user.role === 'admin' || user.isGlobalClubLeader,
      profile: profiles[0] ?? null,
    };
  } catch {
    return null;
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (typeof req.query.token === 'string' && req.query.token.trim()) {
    // Allow signed token query param strictly for inline file previews (<img> / <object>)
    token = req.query.token.trim();
  }

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const user = await authenticateBearerToken(token);
    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired authentication session' });
    }
    if (user.isSuspended) {
      return res.status(403).json({ error: 'Account suspended by platform administrator' });
    }
    req.currentUser = user;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(500).json({ error: 'Authentication check failed' });
  }
};

export const requireVerifiedStudent = (req: AuthRequest, res: Response, next: NextFunction) => {
  const user = req.currentUser;
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (user.role === 'admin') {
    return next();
  }
  if (user.verificationStatus !== 'approved') {
    return res.status(403).json({
      error: 'Student ID verification must be approved before accessing CampusConnect communities.',
      verificationStatus: user.verificationStatus,
    });
  }
  next();
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  const user = req.currentUser;
  if (!user || user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator privileges required' });
  }
  next();
};

export const requireClubGovernance = (req: AuthRequest, res: Response, next: NextFunction) => {
  const user = req.currentUser;
  if (!user || (!user.isGlobalClubLeader && user.role !== 'admin')) {
    return res.status(403).json({ error: 'Overall Club Leader or Administrator privileges required.' });
  }
  next();
};
