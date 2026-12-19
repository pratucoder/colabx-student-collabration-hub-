import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export const UPLOAD_BASE_DIR = path.resolve(process.cwd(), 'storage', 'uploads');

export function ensureUploadDir(): void {
  if (!fs.existsSync(UPLOAD_BASE_DIR)) {
    fs.mkdirSync(UPLOAD_BASE_DIR, { recursive: true });
  }
}

export function uidToNumericId(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483646 + 1;
}

export function saveUploadedBuffer(buffer: Buffer, originalName: string): string {
  ensureUploadDir();
  const ext = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  const storageKey = `${Date.now()}_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const resolved = path.resolve(UPLOAD_BASE_DIR, storageKey);
  if (!resolved.startsWith(UPLOAD_BASE_DIR + path.sep)) {
    throw new Error('Invalid file storage path');
  }
  fs.writeFileSync(resolved, buffer);
  return storageKey;
}

export function resolveSafeStoragePath(storageKey: string): string | null {
  ensureUploadDir();
  const cleanName = path.basename(storageKey);
  const resolved = path.resolve(UPLOAD_BASE_DIR, cleanName);
  if (!resolved.startsWith(UPLOAD_BASE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function isAllowedDocumentOrImage(mimeType: string): boolean {
  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'].includes(
    mimeType.toLowerCase()
  );
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    }
    return next();
  };
}
