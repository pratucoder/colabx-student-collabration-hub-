import type { NextFunction, Request, Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { uidToNumericId } from './security.ts';

export const PLATFORM_ADMIN_EMAILS = new Set([
  'connect.pratikshak@gmail.com',
  ...(process.env.ADMIN_EMAIL ? [process.env.ADMIN_EMAIL.toLowerCase()] : []),
]);

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: 'student' | 'admin';
  emailVerified: boolean;
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
}

export async function authenticateFirebaseToken(token: string): Promise<AuthenticatedUser | null> {
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);
    const isAdmin = emailVerified && PLATFORM_ADMIN_EMAILS.has(email);
    return {
      id: uidToNumericId(decoded.uid),
      uid: decoded.uid,
      email,
      name: decoded.name || (email ? email.split('@')[0] : 'Student'),
      role: isAdmin ? 'admin' : 'student',
      emailVerified,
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
    token = req.query.token.trim();
  }

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = await authenticateFirebaseToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired Firebase authentication token' });
  }
  req.currentUser = user;
  next();
};
