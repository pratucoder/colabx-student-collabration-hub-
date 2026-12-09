import { and, eq, inArray } from 'drizzle-orm';
import multer from 'multer';
import { db } from '../db/index.ts';
import {
  clubMemberships,
  clubRooms,
  leaderRoomMembers,
  leaderRooms,
  notifications,
  studentProfiles,
  teamMembers,
  teamRooms,
  uploadedFiles,
  users,
} from '../db/schema.ts';
import { saveUploadedBuffer } from './security.ts';
import { wsHub } from './wsHub.ts';

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, // 8MB max per file
  },
});

export function isAllowedDocumentOrImage(mimeType: string): boolean {
  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'].includes(
    mimeType.toLowerCase()
  );
}

export function isAllowedImage(mimeType: string): boolean {
  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimeType.toLowerCase());
}

export async function storeFileRecord(params: {
  ownerId: number;
  file: Express.Multer.File;
  category: 'id_card' | 'certificate' | 'avatar' | 'post_media' | 'room_icon' | 'room_file';
  visibility: 'admin_only' | 'public_verified' | 'room_member' | 'owner';
  roomType?: 'leader' | 'club' | 'team';
  roomId?: number;
}) {
  const storageKey = saveUploadedBuffer(params.file.buffer, params.file.originalname);
  const inserted = await db
    .insert(uploadedFiles)
    .values({
      ownerId: params.ownerId,
      category: params.category,
      visibility: params.visibility,
      roomType: params.roomType ?? null,
      roomId: params.roomId ?? null,
      originalName: params.file.originalname,
      mimeType: params.file.mimetype,
      sizeBytes: params.file.size,
      storageKey,
    })
    .returning();
  return inserted[0];
}

export async function createNotification(params: {
  userId: number;
  type: string;
  title: string;
  body: string;
  linkType?: string;
  linkId?: number;
}) {
  const rows = await db
    .insert(notifications)
    .values({
      userId: params.userId,
      type: params.type,
      title: params.title,
      body: params.body,
      linkType: params.linkType ?? null,
      linkId: params.linkId ?? null,
    })
    .returning();
  const notif = rows[0];
  wsHub.sendToUser(params.userId, { type: 'notification:new', notification: notif });
  return notif;
}

export function parseTagsInput(raw: unknown): string[] {
  let items: string[] = [];
  if (Array.isArray(raw)) {
    items = raw.map((x) => String(x));
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) items = parsed.map((x) => String(x));
      } catch {
        items = trimmed.split(',');
      }
    } else if (trimmed) {
      items = trimmed.split(',');
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.replace(/^#+/, '').trim().slice(0, 32);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= 15) break;
  }
  return out;
}

export function formatPublicStudent(
  user: typeof users.$inferSelect,
  profile: typeof studentProfiles.$inferSelect | null,
  onlineIds?: Set<number>
) {
  return {
    id: user.id,
    role: user.role,
    verificationStatus: user.verificationStatus,
    isClubLeaderVerified: user.isClubLeaderVerified,
    isGlobalClubLeader: user.isGlobalClubLeader,
    isOnline: onlineIds ? onlineIds.has(user.id) : false,
    fullName: profile?.fullName || user.email.split('@')[0],
    collegeName: profile?.collegeName || '',
    branch: profile?.branch || '',
    academicYear: profile?.academicYear || '',
    avatarFileId: profile?.avatarFileId ?? null,
    aboutMe: profile?.aboutMe || '',
    skills: profile?.skills || [],
    interests: profile?.interests || [],
    projects: profile?.projects || [],
    achievements: profile?.achievements || [],
    githubUrl: profile?.githubUrl || '',
    linkedinUrl: profile?.linkedinUrl || '',
    portfolioUrl: profile?.portfolioUrl || '',
    websiteUrl: profile?.websiteUrl || '',
    contactPreferences: profile?.contactPreferences || 'Verified campus connections',
  };
}

export async function getStudentSummaryMap(userIds: number[]) {
  if (userIds.length === 0) return new Map<number, ReturnType<typeof formatPublicStudent>>();
  const uniqueIds = Array.from(new Set(userIds));
  const [userRows, profileRows] = await Promise.all([
    db.select().from(users).where(inArray(users.id, uniqueIds)),
    db.select().from(studentProfiles).where(inArray(studentProfiles.userId, uniqueIds)),
  ]);
  const profByUserId = new Map(profileRows.map((p) => [p.userId, p]));
  const onlineSet = new Set(wsHub.getOnlineUserIds());
  const map = new Map<number, ReturnType<typeof formatPublicStudent>>();
  for (const u of userRows) {
    map.set(u.id, formatPublicStudent(u, profByUserId.get(u.id) ?? null, onlineSet));
  }
  return map;
}

export async function getLeaderRoomMembership(roomId: number, userId: number) {
  const roomRows = await db.select().from(leaderRooms).where(eq(leaderRooms.id, roomId)).limit(1);
  const room = roomRows[0];
  if (!room) return null;
  const memRows = await db
    .select()
    .from(leaderRoomMembers)
    .where(and(eq(leaderRoomMembers.roomId, roomId), eq(leaderRoomMembers.userId, userId)))
    .limit(1);
  return { room, member: memRows[0] ?? null };
}

export async function getClubMembership(clubId: number, userId: number) {
  const clubRows = await db.select().from(clubRooms).where(eq(clubRooms.id, clubId)).limit(1);
  const club = clubRows[0];
  if (!club) return null;
  const memRows = await db
    .select()
    .from(clubMemberships)
    .where(and(eq(clubMemberships.clubId, clubId), eq(clubMemberships.userId, userId)))
    .limit(1);
  return { club, member: memRows[0] ?? null };
}

export async function getTeamMembership(teamId: number, userId: number) {
  const teamRows = await db.select().from(teamRooms).where(eq(teamRooms.id, teamId)).limit(1);
  const team = teamRows[0];
  if (!team) return null;
  const memRows = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .limit(1);
  return { team, member: memRows[0] ?? null };
}

export async function syncExpiredTeams() {
  const today = new Date().toISOString().slice(0, 10);
  const activeTeams = await db.select().from(teamRooms).where(eq(teamRooms.status, 'active'));
  for (const team of activeTeams) {
    if (team.endDate && team.endDate < today) {
      await db.update(teamRooms).set({ status: 'completed' }).where(eq(teamRooms.id, team.id));
      const members = await db
        .select()
        .from(teamMembers)
        .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.status, 'approved')));
      for (const m of members) {
        await createNotification({
          userId: m.userId,
          type: 'team_completed',
          title: `Team "${team.teamName}" reached its end date`,
          body: 'The project duration has concluded and the team is marked completed. The creator can extend the timeline or manage archive access.',
          linkType: 'team',
          linkId: team.id,
        });
      }
    }
  }
}
