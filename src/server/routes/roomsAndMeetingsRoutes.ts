import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  clubEventRegistrations,
  clubEvents,
  clubMemberships,
  clubRooms,
  leaderChannels,
  leaderRoomMembers,
  leaderRooms,
  meetings,
  messages,
  roomAccessRequests,
  studentProfiles,
  tasks,
  teamMembers,
  teamRooms,
  uploadedFiles,
  users,
} from '../../db/schema.ts';
import {
  requireAuth,
  requireClubGovernance,
  requireVerifiedStudent,
  type AuthRequest,
} from '../authMiddleware.ts';
import {
  createNotification,
  getClubMembership,
  getLeaderRoomMembership,
  getStudentSummaryMap,
  getTeamMembership,
  isAllowedDocumentOrImage,
  isAllowedImage,
  parseTagsInput,
  storeFileRecord,
  syncExpiredTeams,
  uploadMiddleware,
} from '../helpers.ts';
import { wsHub } from '../wsHub.ts';

export const roomsMeetingsRouter = Router();

/* ============================================================================
 * 1. LEADER ROOMS (Discord-inspired private communities)
 * ========================================================================== */

roomsMeetingsRouter.get('/leader-rooms', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const meId = req.currentUser!.id;
    const myMemberships = await db
      .select()
      .from(leaderRoomMembers)
      .where(
        and(
          eq(leaderRoomMembers.userId, meId),
          or(eq(leaderRoomMembers.status, 'active'), eq(leaderRoomMembers.status, 'invited'))
        )
      );

    const roomIds = myMemberships.map((m) => m.roomId);
    const rooms = roomIds.length
      ? await db.select().from(leaderRooms).where(inArray(leaderRooms.id, roomIds)).orderBy(desc(leaderRooms.createdAt))
      : [];

    const allMemCounts = roomIds.length
      ? await db
          .select()
          .from(leaderRoomMembers)
          .where(and(inArray(leaderRoomMembers.roomId, roomIds), eq(leaderRoomMembers.status, 'active')))
      : [];

    const creatorMap = await getStudentSummaryMap(rooms.map((r) => r.creatorId));
    const memByRoom = new Map(myMemberships.map((m) => [m.roomId, m]));

    return res.json({
      rooms: rooms.map((r) => ({
        ...r,
        creator: creatorMap.get(r.creatorId) || null,
        myMembership: memByRoom.get(r.id) || null,
        memberCount: allMemCounts.filter((m) => m.roomId === r.id).length,
      })),
    });
  } catch (error) {
    console.error('List leader rooms failed:', error);
    return res.status(500).json({ error: 'Failed to load Leader Rooms.' });
  }
});

// Public Leader Room Tag Directory (Leader Room tags are visible to everyone across CampusConnect)
roomsMeetingsRouter.get('/leader-rooms/public-tags', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const meId = req.currentUser!.id;
    const [allRooms, allMembers] = await Promise.all([
      db.select().from(leaderRooms).orderBy(desc(leaderRooms.createdAt)),
      db.select().from(leaderRoomMembers),
    ]);
    const creatorMap = await getStudentSummaryMap(allRooms.map((r) => r.creatorId));

    return res.json({
      rooms: allRooms.map((r) => {
        const roomMems = allMembers.filter((m) => m.roomId === r.id);
        const myMem = roomMems.find((m) => m.userId === meId) || null;
        return {
          id: r.id,
          name: r.name,
          description: r.description,
          isPrivate: r.isPrivate,
          tags: r.tags || [],
          creator: creatorMap.get(r.creatorId) || null,
          memberCount: roomMems.filter((m) => m.status === 'active').length,
          isMember: r.creatorId === meId || myMem?.status === 'active',
          myStatus: myMem?.status || null,
        };
      }),
    });
  } catch (error) {
    console.error('List public leader room tags failed:', error);
    return res.status(500).json({ error: 'Failed to load Leader Room tags.' });
  }
});

roomsMeetingsRouter.post(
  '/leader-rooms',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('icon'),
  async (req: AuthRequest, res) => {
    try {
      const { name, description, isPrivate, allowMemberInvites, invitedUserIds, tags } = req.body;
      if (!name?.trim() || !description?.trim()) {
        return res.status(400).json({ error: 'Room name and description are required.' });
      }

      let iconFileId: number | null = null;
      if (req.file) {
        if (!isAllowedImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Room icon must be JPG, PNG, or WEBP.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'room_icon',
          visibility: 'public_verified',
        });
        iconFileId = rec.id;
      }

      const [room] = await db
        .insert(leaderRooms)
        .values({
          creatorId: req.currentUser!.id,
          name: String(name).trim(),
          description: String(description).trim(),
          iconFileId,
          isPrivate: isPrivate !== 'false' && isPrivate !== false,
          allowMemberInvites: allowMemberInvites === 'true' || allowMemberInvites === true,
          tags: parseTagsInput(tags),
        })
        .returning();

      await db.insert(leaderRoomMembers).values({
        roomId: room.id,
        userId: req.currentUser!.id,
        role: 'creator',
        status: 'active',
        canSendMessages: true,
        canInvite: true,
        invitedBy: req.currentUser!.id,
      });

      await db.insert(leaderChannels).values([
        { roomId: room.id, name: 'general', channelType: 'text' },
        { roomId: room.id, name: 'announcements', channelType: 'announcements' },
      ]);

      let parsedInvites: number[] = [];
      if (typeof invitedUserIds === 'string' && invitedUserIds.trim()) {
        try {
          parsedInvites = JSON.parse(invitedUserIds);
        } catch {
          parsedInvites = [];
        }
      } else if (Array.isArray(invitedUserIds)) {
        parsedInvites = invitedUserIds.map(Number);
      }

      const creatorName = req.currentUser!.profile?.fullName || req.currentUser!.email;
      for (const uid of parsedInvites) {
        if (!Number.isInteger(uid) || uid <= 0 || uid === req.currentUser!.id) continue;
        await db
          .insert(leaderRoomMembers)
          .values({
            roomId: room.id,
            userId: uid,
            role: 'member',
            status: 'invited',
            canSendMessages: true,
            canInvite: false,
            invitedBy: req.currentUser!.id,
          })
          .onConflictDoNothing();
        await createNotification({
          userId: uid,
          type: 'leader_room_invite',
          title: `Leader Room Invitation: ${room.name}`,
          body: `${creatorName} invited you to join private Leader Room "${room.name}".`,
          linkType: 'leader',
          linkId: room.id,
        });
      }

      return res.status(201).json({ room });
    } catch (error) {
      console.error('Create leader room failed:', error);
      return res.status(500).json({ error: 'Failed to create Leader Room.' });
    }
  }
);

roomsMeetingsRouter.get('/leader-rooms/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || !access.member || access.member.status === 'removed') {
      return res.status(403).json({ error: 'You are not permitted to access this private Leader Room.' });
    }

    const [channels, memberRows, roomFiles, roomMeetings] = await Promise.all([
      db.select().from(leaderChannels).where(eq(leaderChannels.roomId, roomId)).orderBy(leaderChannels.id),
      db.select().from(leaderRoomMembers).where(eq(leaderRoomMembers.roomId, roomId)),
      db
        .select()
        .from(uploadedFiles)
        .where(and(eq(uploadedFiles.roomType, 'leader'), eq(uploadedFiles.roomId, roomId)))
        .orderBy(desc(uploadedFiles.createdAt)),
      db
        .select()
        .from(meetings)
        .where(and(eq(meetings.scopeType, 'leader'), eq(meetings.scopeId, roomId)))
        .orderBy(desc(meetings.createdAt)),
    ]);

    const summaryMap = await getStudentSummaryMap(memberRows.map((m) => m.userId));
    return res.json({
      room: access.room,
      myMembership: access.member,
      channels,
      members: memberRows
        .filter((m) => m.status !== 'removed')
        .map((m) => ({ ...m, student: summaryMap.get(m.userId) || null })),
      files: roomFiles,
      meetings: roomMeetings,
    });
  } catch (error) {
    console.error('Get leader room failed:', error);
    return res.status(500).json({ error: 'Failed to load Leader Room details.' });
  }
});

roomsMeetingsRouter.patch('/leader-rooms/:id/tags', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (
      !access ||
      (access.room.creatorId !== req.currentUser!.id &&
        !(access.member?.role === 'moderator' && access.member.status === 'active'))
    ) {
      return res.status(403).json({ error: 'Only Leader Room creator or moderators can update tags.' });
    }
    const cleanTags = parseTagsInput(req.body.tags);
    const [updated] = await db
      .update(leaderRooms)
      .set({ tags: cleanTags })
      .where(eq(leaderRooms.id, roomId))
      .returning();
    return res.json({ tags: updated.tags });
  } catch (error) {
    console.error('Update leader room tags failed:', error);
    return res.status(500).json({ error: 'Failed to update Leader Room tags.' });
  }
});

roomsMeetingsRouter.post('/leader-rooms/:id/accept', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || !access.member || access.member.status !== 'invited') {
      return res.status(400).json({ error: 'No pending room invitation found.' });
    }
    const [updated] = await db
      .update(leaderRoomMembers)
      .set({ status: 'active' })
      .where(eq(leaderRoomMembers.id, access.member.id))
      .returning();
    return res.json({ membership: updated });
  } catch (error) {
    console.error('Accept leader invite failed:', error);
    return res.status(500).json({ error: 'Failed to accept invitation.' });
  }
});

roomsMeetingsRouter.post('/leader-rooms/:id/invite', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.body.userId);
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || !access.member || access.member.status !== 'active') {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const isCreator = access.room.creatorId === req.currentUser!.id;
    const canInvite = isCreator || access.member.canInvite || (access.room.allowMemberInvites && access.member.role === 'moderator');
    if (!canInvite) {
      return res.status(403).json({ error: 'You do not have permission to invite members to this room.' });
    }

    const [targetUser] = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
    if (!targetUser || targetUser.verificationStatus !== 'approved') {
      return res.status(404).json({ error: 'Verified student not found.' });
    }

    const [existing] = await db
      .select()
      .from(leaderRoomMembers)
      .where(and(eq(leaderRoomMembers.roomId, roomId), eq(leaderRoomMembers.userId, targetUserId)))
      .limit(1);

    if (existing) {
      if (existing.status === 'removed') {
        await db
          .update(leaderRoomMembers)
          .set({ status: 'invited', invitedBy: req.currentUser!.id })
          .where(eq(leaderRoomMembers.id, existing.id));
      }
    } else {
      await db.insert(leaderRoomMembers).values({
        roomId,
        userId: targetUserId,
        role: 'member',
        status: 'invited',
        canSendMessages: true,
        canInvite: false,
        invitedBy: req.currentUser!.id,
      });
    }

    const inviterName = req.currentUser!.profile?.fullName || req.currentUser!.email;
    await createNotification({
      userId: targetUserId,
      type: 'leader_room_invite',
      title: `Leader Room Invitation: ${access.room.name}`,
      body: `${inviterName} invited you to join "${access.room.name}".`,
      linkType: 'leader',
      linkId: roomId,
    });
    return res.json({ invited: true });
  } catch (error) {
    console.error('Leader invite failed:', error);
    return res.status(500).json({ error: 'Failed to invite student.' });
  }
});

// Creator-enforced member permissions management
roomsMeetingsRouter.patch('/leader-rooms/:id/members/:memberId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const memberRowId = Number(req.params.memberId);
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || !access.member || access.member.status !== 'active') {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const isCreator = access.room.creatorId === req.currentUser!.id;
    const isMod = access.member.role === 'moderator';
    if (!isCreator && !isMod) {
      return res.status(403).json({ error: 'Only creator or moderators can manage members.' });
    }

    const [target] = await db
      .select()
      .from(leaderRoomMembers)
      .where(and(eq(leaderRoomMembers.id, memberRowId), eq(leaderRoomMembers.roomId, roomId)))
      .limit(1);
    if (!target) return res.status(404).json({ error: 'Member not found.' });

    // CRITICAL: Creator is the ultimate owner; moderators can NEVER override or modify creator or other moderators!
    if (target.userId === access.room.creatorId) {
      return res.status(403).json({ error: 'Room creator ownership permissions cannot be overridden.' });
    }
    if (!isCreator && target.role === 'moderator') {
      return res.status(403).json({ error: 'Only the room creator can modify moderators.' });
    }

    const { role, canSendMessages, canInvite, status } = req.body;
    const updates: Partial<typeof leaderRoomMembers.$inferInsert> = {};
    if (isCreator && (role === 'moderator' || role === 'member')) updates.role = role;
    if (typeof canSendMessages === 'boolean') updates.canSendMessages = canSendMessages;
    if (isCreator && typeof canInvite === 'boolean') updates.canInvite = canInvite;
    if (status === 'removed') updates.status = 'removed';

    const [updated] = await db
      .update(leaderRoomMembers)
      .set(updates)
      .where(eq(leaderRoomMembers.id, memberRowId))
      .returning();

    return res.json({ member: updated });
  } catch (error) {
    console.error('Update leader member failed:', error);
    return res.status(500).json({ error: 'Failed to update member permissions.' });
  }
});

roomsMeetingsRouter.post('/leader-rooms/:id/channels', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const { name, channelType } = req.body;
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || (access.room.creatorId !== req.currentUser!.id && access.member?.role !== 'moderator')) {
      return res.status(403).json({ error: 'Only creator or moderators can create channels.' });
    }
    const cleanName = String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-');
    if (!cleanName) return res.status(400).json({ error: 'Valid channel name required.' });

    const [channel] = await db
      .insert(leaderChannels)
      .values({
        roomId,
        name: cleanName,
        channelType: channelType === 'announcements' ? 'announcements' : 'text',
      })
      .returning();
    return res.status(201).json({ channel });
  } catch (error) {
    console.error('Create channel failed:', error);
    return res.status(500).json({ error: 'Failed to create channel.' });
  }
});

roomsMeetingsRouter.get('/leader-rooms/:id/messages', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const roomId = Number(req.params.id);
    const channelName = String(req.query.channel || 'general');
    const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
    if (!access || !access.member || access.member.status !== 'active') {
      return res.status(403).json({ error: 'Accept your invitation or join to view room messages.' });
    }
    const rows = await db
      .select()
      .from(messages)
      .where(and(eq(messages.scopeType, 'leader'), eq(messages.scopeId, roomId), eq(messages.channelName, channelName)))
      .orderBy(messages.createdAt);
    const map = await getStudentSummaryMap(rows.map((r) => r.senderId));
    return res.json({
      messages: rows.map((m) => ({ ...m, sender: map.get(m.senderId) || null })),
    });
  } catch (error) {
    console.error('Get leader messages failed:', error);
    return res.status(500).json({ error: 'Failed to load messages.' });
  }
});

roomsMeetingsRouter.post(
  '/leader-rooms/:id/messages',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const roomId = Number(req.params.id);
      const { channelName = 'general', content = '', replyToId, mentions, isAnnouncement } = req.body;
      const access = await getLeaderRoomMembership(roomId, req.currentUser!.id);
      if (!access || !access.member || access.member.status !== 'active') {
        return res.status(403).json({ error: 'Active room membership required.' });
      }
      if (!access.member.canSendMessages && access.room.creatorId !== req.currentUser!.id) {
        return res.status(403).json({ error: 'Your messaging permission is restricted in this room.' });
      }
      if (channelName === 'announcements' && access.room.creatorId !== req.currentUser!.id && access.member.role !== 'moderator') {
        return res.status(403).json({ error: 'Only creator or moderators can post announcements.' });
      }
      if (!String(content).trim() && !req.file) {
        return res.status(400).json({ error: 'Message content or file is required.' });
      }

      let attachmentFileId: number | null = null;
      if (req.file) {
        if (!isAllowedDocumentOrImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported file format.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'room_file',
          visibility: 'room_member',
          roomType: 'leader',
          roomId,
        });
        attachmentFileId = rec.id;
      }

      let mentionIds: number[] = [];
      if (typeof mentions === 'string' && mentions.trim()) {
        try {
          mentionIds = JSON.parse(mentions);
        } catch {
          mentionIds = [];
        }
      } else if (Array.isArray(mentions)) {
        mentionIds = mentions.map(Number);
      }

      const [created] = await db
        .insert(messages)
        .values({
          scopeType: 'leader',
          scopeId: roomId,
          channelName: String(channelName),
          senderId: req.currentUser!.id,
          content: String(content).trim(),
          replyToId: replyToId ? Number(replyToId) : null,
          attachmentFileId,
          mentions: mentionIds,
          isAnnouncement: channelName === 'announcements' || isAnnouncement === 'true' || isAnnouncement === true,
        })
        .returning();

      const map = await getStudentSummaryMap([req.currentUser!.id]);
      const payload = { ...created, sender: map.get(req.currentUser!.id) || null };

      wsHub.broadcastToRoom(`leader:${roomId}`, { type: 'room:message', scopeType: 'leader', scopeId: roomId, message: payload });

      const senderName = req.currentUser!.profile?.fullName || req.currentUser!.email;
      for (const uid of mentionIds) {
        if (uid !== req.currentUser!.id) {
          await createNotification({
            userId: uid,
            type: 'mention',
            title: `Mentioned in ${access.room.name}`,
            body: `${senderName} mentioned you: "${String(content).slice(0, 80)}"`,
            linkType: 'leader',
            linkId: roomId,
          });
        }
      }

      return res.status(201).json({ message: payload });
    } catch (error) {
      console.error('Send leader message failed:', error);
      return res.status(500).json({ error: 'Failed to send message.' });
    }
  }
);

roomsMeetingsRouter.post('/messages/:msgId/react', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const msgId = Number(req.params.msgId);
    const emoji = String(req.body.emoji || '').trim();
    if (!emoji) return res.status(400).json({ error: 'Emoji reaction required.' });

    const [msg] = await db.select().from(messages).where(eq(messages.id, msgId)).limit(1);
    if (!msg) return res.status(404).json({ error: 'Message not found.' });

    const reactions = { ...(msg.reactions || {}) };
    const list = new Set<number>(reactions[emoji] || []);
    if (list.has(req.currentUser!.id)) {
      list.delete(req.currentUser!.id);
    } else {
      list.add(req.currentUser!.id);
    }
    if (list.size === 0) {
      delete reactions[emoji];
    } else {
      reactions[emoji] = Array.from(list);
    }

    const [updated] = await db
      .update(messages)
      .set({ reactions })
      .where(eq(messages.id, msgId))
      .returning();

    wsHub.broadcastToRoom(`${msg.scopeType}:${msg.scopeId}`, {
      type: 'room:reaction',
      messageId: msgId,
      reactions: updated.reactions,
    });
    return res.json({ reactions: updated.reactions });
  } catch (error) {
    console.error('React failed:', error);
    return res.status(500).json({ error: 'Failed to update reaction.' });
  }
});

/* ============================================================================
 * 2. CLUB ROOMS (Official College Club Communities)
 * ========================================================================== */

roomsMeetingsRouter.get('/clubs', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const meId = req.currentUser!.id;
    const isGovernance = req.currentUser!.role === 'admin' || req.currentUser!.isGlobalClubLeader;
    const [clubs, mems] = await Promise.all([
      db
        .select()
        .from(clubRooms)
        .where(
          isGovernance
            ? undefined
            : or(eq(clubRooms.isOfficialApproved, true), eq(clubRooms.leaderId, meId))
        )
        .orderBy(desc(clubRooms.createdAt)),
      db.select().from(clubMemberships),
    ]);
    const leaderMap = await getStudentSummaryMap(clubs.map((c) => c.leaderId));

    return res.json({
      clubs: clubs.map((c) => {
        const clubMems = mems.filter((m) => m.clubId === c.id);
        const myMem = clubMems.find((m) => m.userId === meId) || null;
        const isActualMember = c.leaderId === meId || myMem?.status === 'approved';
        // Club Room tags are strictly hidden outside that Club Room
        const { tags: _hiddenTags, ...clubSafe } = c;
        return {
          ...clubSafe,
          leader: leaderMap.get(c.leaderId) || null,
          memberCount: clubMems.filter((m) => m.status === 'approved').length,
          myMembership: myMem,
          isActualMember,
        };
      }),
    });
  } catch (error) {
    console.error('List clubs failed:', error);
    return res.status(500).json({ error: 'Failed to load Club Rooms.' });
  }
});

roomsMeetingsRouter.post(
  '/clubs',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('logo'),
  async (req: AuthRequest, res) => {
    try {
      const current = req.currentUser!;
      const hasCreationAccess =
        current.canCreateClub || current.isClubLeaderVerified || current.isGlobalClubLeader || current.role === 'admin';
      if (!hasCreationAccess) {
        return res.status(403).json({
          error: 'Leader permission required: ask the Overall Club Leader to grant you Club Room creation access before creating a club.',
        });
      }

      const { name, category, collegeAffiliation, description, isPrivate, tags } = req.body;
      if (!name?.trim() || !category?.trim() || !collegeAffiliation?.trim() || !description?.trim()) {
        return res.status(400).json({ error: 'Club name, category, college affiliation, and description are required.' });
      }

      let logoFileId: number | null = null;
      if (req.file) {
        if (!isAllowedImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Club logo must be JPG, PNG, or WEBP.' });
        }
        const rec = await storeFileRecord({
          ownerId: current.id,
          file: req.file,
          category: 'room_icon',
          visibility: 'public_verified',
        });
        logoFileId = rec.id;
      }

      const [club] = await db
        .insert(clubRooms)
        .values({
          leaderId: current.id,
          name: String(name).trim(),
          category: String(category).trim(),
          collegeAffiliation: String(collegeAffiliation).trim(),
          description: String(description).trim(),
          logoFileId,
          isPrivate: isPrivate === 'true' || isPrivate === true,
          isOfficialApproved: true,
          tags: parseTagsInput(tags),
        })
        .returning();

      await db.insert(clubMemberships).values({
        clubId: club.id,
        userId: current.id,
        role: 'leader',
        status: 'approved',
      });

      return res.status(201).json({ club });
    } catch (error) {
      console.error('Create club failed:', error);
      return res.status(500).json({ error: 'Failed to create Club Room.' });
    }
  }
);

roomsMeetingsRouter.get('/clubs/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    const isGovernance = req.currentUser!.role === 'admin' || req.currentUser!.isGlobalClubLeader;
    if (
      !access ||
      (!access.club.isOfficialApproved && !isGovernance && access.club.leaderId !== req.currentUser!.id)
    ) {
      return res.status(404).json({ error: 'Club Room not found.' });
    }

    // Strict isolation: neither Overall Club Leader nor Admin may enter a PRIVATE club room without direct approved membership
    const isActualMember =
      access.member?.status === 'approved' || access.club.leaderId === req.currentUser!.id;

    if (access.club.isPrivate && !isActualMember) {
      return res.status(403).json({
        error:
          'This Club Room is private. Even the Overall Club Leader and Admins manage clubs externally and cannot enter private club rooms without direct membership.',
        isPrivateBlocked: true,
      });
    }

    const isApprovedMember = isActualMember;

    const [members, events, regs, msgs, files, clubMeetings] = await Promise.all([
      db.select().from(clubMemberships).where(eq(clubMemberships.clubId, clubId)),
      db.select().from(clubEvents).where(eq(clubEvents.clubId, clubId)).orderBy(clubEvents.eventDate),
      db.select().from(clubEventRegistrations),
      isApprovedMember
        ? db.select().from(messages).where(and(eq(messages.scopeType, 'club'), eq(messages.scopeId, clubId))).orderBy(messages.createdAt)
        : db
            .select()
            .from(messages)
            .where(and(eq(messages.scopeType, 'club'), eq(messages.scopeId, clubId), eq(messages.isAnnouncement, true)))
            .orderBy(desc(messages.createdAt)),
      isApprovedMember
        ? db.select().from(uploadedFiles).where(and(eq(uploadedFiles.roomType, 'club'), eq(uploadedFiles.roomId, clubId))).orderBy(desc(uploadedFiles.createdAt))
        : [],
      isApprovedMember
        ? db.select().from(meetings).where(and(eq(meetings.scopeType, 'club'), eq(meetings.scopeId, clubId))).orderBy(desc(meetings.createdAt))
        : [],
    ]);

    const userIds = [access.club.leaderId, ...members.map((m) => m.userId), ...msgs.map((m) => m.senderId)];
    const summaryMap = await getStudentSummaryMap(userIds);

    return res.json({
      club: {
        ...access.club,
        // Club Room tags are valid & visible ONLY inside this room to approved members
        tags: isApprovedMember ? access.club.tags || [] : [],
        leader: summaryMap.get(access.club.leaderId) || null,
      },
      myMembership: access.member,
      isApprovedMember,
      members: members
        .filter((m) => m.status !== 'removed')
        .map((m) => ({ ...m, student: summaryMap.get(m.userId) || null })),
      events: events.map((ev) => {
        const evRegs = regs.filter((r) => r.eventId === ev.id);
        return {
          ...ev,
          registrationsCount: evRegs.length,
          registeredByMe: evRegs.some((r) => r.userId === req.currentUser!.id),
        };
      }),
      messages: msgs.map((m) => ({ ...m, sender: summaryMap.get(m.senderId) || null })),
      files,
      meetings: clubMeetings,
    });
  } catch (error) {
    console.error('Get club details failed:', error);
    return res.status(500).json({ error: 'Failed to load Club Room.' });
  }
});

roomsMeetingsRouter.patch('/clubs/:id/tags', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    const isLeader = access?.club.leaderId === req.currentUser!.id;
    const isMod = access?.member?.role === 'moderator' && access.member.status === 'approved';
    if (!access || (!isLeader && !isMod)) {
      return res.status(403).json({ error: 'Only this Club Room leader or moderators can manage club tags.' });
    }
    const cleanTags = parseTagsInput(req.body.tags);
    const [updated] = await db
      .update(clubRooms)
      .set({ tags: cleanTags })
      .where(eq(clubRooms.id, clubId))
      .returning();
    return res.json({ tags: updated.tags });
  } catch (error) {
    console.error('Update club tags failed:', error);
    return res.status(500).json({ error: 'Failed to update Club Room tags.' });
  }
});

roomsMeetingsRouter.post('/clubs/:id/join', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    if (!access || !access.club.isOfficialApproved) {
      return res.status(404).json({ error: 'Official Club Room not found or pending approval.' });
    }
    if (access.member) {
      if (access.member.status === 'invited') {
        const [updated] = await db
          .update(clubMemberships)
          .set({ status: 'approved' })
          .where(eq(clubMemberships.id, access.member.id))
          .returning();
        return res.json({ membership: updated });
      }
      return res.json({ membership: access.member });
    }
    const [created] = await db
      .insert(clubMemberships)
      .values({ clubId, userId: req.currentUser!.id, role: 'member', status: 'pending' })
      .returning();

    const studentName = req.currentUser!.profile?.fullName || req.currentUser!.email;
    await createNotification({
      userId: access.club.leaderId,
      type: 'club_join_request',
      title: `New Club Request: ${access.club.name}`,
      body: `${studentName} requested to join ${access.club.name}.`,
      linkType: 'club',
      linkId: clubId,
    });
    return res.status(201).json({ membership: created });
  } catch (error) {
    console.error('Join club failed:', error);
    return res.status(500).json({ error: 'Failed to request club membership.' });
  }
});

roomsMeetingsRouter.post('/clubs/:id/invite', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const targetUserId = Number(req.body.userId);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    if (!access || (access.club.leaderId !== req.currentUser!.id && access.member?.role !== 'moderator')) {
      return res.status(403).json({ error: 'Only club leadership can invite members.' });
    }
    await db
      .insert(clubMemberships)
      .values({ clubId, userId: targetUserId, role: 'member', status: 'invited' })
      .onConflictDoNothing();
    await createNotification({
      userId: targetUserId,
      type: 'club_invite',
      title: `Invited to ${access.club.name}`,
      body: `You were invited to join ${access.club.name}.`,
      linkType: 'club',
      linkId: clubId,
    });
    return res.json({ invited: true });
  } catch (error) {
    console.error('Club invite failed:', error);
    return res.status(500).json({ error: 'Failed to invite student.' });
  }
});

roomsMeetingsRouter.patch('/clubs/:id/members/:memberId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const memberId = Number(req.params.memberId);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    const isLeader = access?.club.leaderId === req.currentUser!.id;
    const isMod = access?.member?.role === 'moderator' && access.member.status === 'approved';
    if (!access || (!isLeader && !isMod)) {
      return res.status(403).json({ error: 'Club leadership permission required.' });
    }

    const [target] = await db
      .select()
      .from(clubMemberships)
      .where(and(eq(clubMemberships.id, memberId), eq(clubMemberships.clubId, clubId)))
      .limit(1);
    if (!target) return res.status(404).json({ error: 'Membership not found.' });
    if (target.userId === access.club.leaderId) {
      return res.status(403).json({ error: 'Club leader permissions cannot be altered.' });
    }

    const { status, role } = req.body;
    const updates: Partial<typeof clubMemberships.$inferInsert> = {};
    if (['approved', 'rejected', 'removed'].includes(status)) updates.status = status;
    if (isLeader && ['moderator', 'member'].includes(role)) updates.role = role;

    const [updated] = await db
      .update(clubMemberships)
      .set(updates)
      .where(eq(clubMemberships.id, memberId))
      .returning();

    if (status === 'approved' || status === 'rejected') {
      await createNotification({
        userId: target.userId,
        type: 'club_decision',
        title: `Club Membership ${status === 'approved' ? 'Approved' : 'Declined'}`,
        body: `Your request to join ${access.club.name} was ${status}.`,
        linkType: 'club',
        linkId: clubId,
      });
    }

    return res.json({ membership: updated });
  } catch (error) {
    console.error('Update club member failed:', error);
    return res.status(500).json({ error: 'Failed to update club member.' });
  }
});

roomsMeetingsRouter.post('/clubs/:id/events', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const access = await getClubMembership(clubId, req.currentUser!.id);
    if (!access || (access.club.leaderId !== req.currentUser!.id && access.member?.role !== 'moderator')) {
      return res.status(403).json({ error: 'Only club leader or moderators can create events.' });
    }
    const { title, description, eventDate, location } = req.body;
    if (!title?.trim() || !description?.trim() || !eventDate?.trim() || !location?.trim()) {
      return res.status(400).json({ error: 'All event fields are required.' });
    }
    const [ev] = await db
      .insert(clubEvents)
      .values({
        clubId,
        title: String(title).trim(),
        description: String(description).trim(),
        eventDate: String(eventDate).trim(),
        location: String(location).trim(),
        createdBy: req.currentUser!.id,
      })
      .returning();
    return res.status(201).json({ event: ev });
  } catch (error) {
    console.error('Create club event failed:', error);
    return res.status(500).json({ error: 'Failed to create club event.' });
  }
});

roomsMeetingsRouter.post('/clubs/events/:eventId/register', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const eventId = Number(req.params.eventId);
    const existing = await db
      .select()
      .from(clubEventRegistrations)
      .where(and(eq(clubEventRegistrations.eventId, eventId), eq(clubEventRegistrations.userId, req.currentUser!.id)))
      .limit(1);
    if (existing[0]) {
      await db.delete(clubEventRegistrations).where(eq(clubEventRegistrations.id, existing[0].id));
      return res.json({ registered: false });
    }
    await db.insert(clubEventRegistrations).values({ eventId, userId: req.currentUser!.id });
    return res.json({ registered: true });
  } catch (error) {
    console.error('Event registration failed:', error);
    return res.status(500).json({ error: 'Failed to update event registration.' });
  }
});

roomsMeetingsRouter.post(
  '/clubs/:id/messages',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const clubId = Number(req.params.id);
      const { channelName = 'general', content = '', isAnnouncement } = req.body;
      const access = await getClubMembership(clubId, req.currentUser!.id);
      const isLeader = access?.club.leaderId === req.currentUser!.id;
      const isMod = access?.member?.role === 'moderator' && access.member.status === 'approved';
      if (!access || (access.member?.status !== 'approved' && !isLeader)) {
        return res.status(403).json({ error: 'Approved club membership required.' });
      }
      if ((isAnnouncement === 'true' || isAnnouncement === true || channelName === 'announcements') && !isLeader && !isMod) {
        return res.status(403).json({ error: 'Only club leadership can post official announcements.' });
      }
      if (!String(content).trim() && !req.file) {
        return res.status(400).json({ error: 'Message content or document is required.' });
      }

      let attachmentFileId: number | null = null;
      if (req.file) {
        if (!isAllowedDocumentOrImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported document type.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'room_file',
          visibility: 'room_member',
          roomType: 'club',
          roomId: clubId,
        });
        attachmentFileId = rec.id;
      }

      const [created] = await db
        .insert(messages)
        .values({
          scopeType: 'club',
          scopeId: clubId,
          channelName: String(channelName),
          senderId: req.currentUser!.id,
          content: String(content).trim(),
          attachmentFileId,
          isAnnouncement: channelName === 'announcements' || isAnnouncement === 'true' || isAnnouncement === true,
        })
        .returning();

      const map = await getStudentSummaryMap([req.currentUser!.id]);
      const payload = { ...created, sender: map.get(req.currentUser!.id) || null };
      wsHub.broadcastToRoom(`club:${clubId}`, { type: 'room:message', scopeType: 'club', scopeId: clubId, message: payload });
      return res.status(201).json({ message: payload });
    } catch (error) {
      console.error('Club message failed:', error);
      return res.status(500).json({ error: 'Failed to post club message.' });
    }
  }
);

/* ============================================================================
 * 3. TEAM ROOMS (Temporary Project Collaboration)
 * ========================================================================== */

roomsMeetingsRouter.get('/teams', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    await syncExpiredTeams();
    const meId = req.currentUser!.id;
    const [allTeams, allMembers] = await Promise.all([
      db.select().from(teamRooms).orderBy(desc(teamRooms.createdAt)),
      db.select().from(teamMembers),
    ]);
    const creatorMap = await getStudentSummaryMap(allTeams.map((t) => t.creatorId));

    const visible = allTeams
      .filter((t) => {
        const myMem = allMembers.find((m) => m.teamId === t.id && m.userId === meId);
        if (t.status === 'archived' && !t.retainArchiveAccess && t.creatorId !== meId) return false;
        if (t.visibility === 'private') {
          return t.creatorId === meId || Boolean(myMem && myMem.status !== 'removed');
        }
        return true;
      })
      .map((t) => {
        const tMems = allMembers.filter((m) => m.teamId === t.id);
        const myMem = tMems.find((m) => m.userId === meId) || null;
        // Team Room tags are valid & visible ONLY inside that Team Room
        const { tags: _hiddenTags, ...teamSafe } = t;
        return {
          ...teamSafe,
          creator: creatorMap.get(t.creatorId) || null,
          myMembership: myMem,
          memberCount: tMems.filter((m) => m.status === 'approved').length,
        };
      });

    return res.json({ teams: visible });
  } catch (error) {
    console.error('List teams failed:', error);
    return res.status(500).json({ error: 'Failed to load Team Rooms.' });
  }
});

roomsMeetingsRouter.post('/teams', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const current = req.currentUser!;
    const hasTeamAccess = current.canCreateTeam || current.isGlobalClubLeader || current.role === 'admin';
    if (!hasTeamAccess) {
      return res.status(403).json({
        error: 'Leader permission required: ask the Overall Club Leader to grant you Team Room creation access before creating a Team Room.',
      });
    }

    const {
      teamName,
      projectTitle,
      projectDescription,
      teamObjective,
      maxMembers,
      startDate,
      endDate,
      category,
      visibility,
      requiredSkills,
      tags,
    } = req.body;

    if (
      !teamName?.trim() ||
      !projectTitle?.trim() ||
      !projectDescription?.trim() ||
      !teamObjective?.trim() ||
      !startDate ||
      !endDate ||
      !category?.trim()
    ) {
      return res.status(400).json({ error: 'All Team Room fields are required.' });
    }

    const skillsArr = Array.isArray(requiredSkills)
      ? requiredSkills.map((s) => String(s).trim()).filter(Boolean)
      : typeof requiredSkills === 'string'
      ? requiredSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const [team] = await db
      .insert(teamRooms)
      .values({
        creatorId: current.id,
        teamName: String(teamName).trim(),
        projectTitle: String(projectTitle).trim(),
        projectDescription: String(projectDescription).trim(),
        teamObjective: String(teamObjective).trim(),
        maxMembers: Math.max(2, Math.min(30, Number(maxMembers) || 5)),
        startDate: String(startDate),
        endDate: String(endDate),
        category: String(category).trim(),
        visibility: visibility === 'private' ? 'private' : 'public',
        requiredSkills: skillsArr,
        tags: parseTagsInput(tags),
        status: 'active',
      })
      .returning();

    await db.insert(teamMembers).values({
      teamId: team.id,
      userId: current.id,
      teamRole: 'Creator / Owner',
      permissionLevel: 'creator',
      canUploadFiles: true,
      status: 'approved',
    });

    return res.status(201).json({ team });
  } catch (error) {
    console.error('Create team failed:', error);
    return res.status(500).json({ error: 'Failed to create Team Room.' });
  }
});

roomsMeetingsRouter.get('/teams/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    await syncExpiredTeams();
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access) return res.status(404).json({ error: 'Team Room not found.' });

    const isCreator = access.team.creatorId === req.currentUser!.id;
    const isApproved = access.member?.status === 'approved' || isCreator;
    if (access.team.visibility === 'private' && !isApproved && access.member?.status !== 'invited') {
      return res.status(403).json({ error: 'This Team Room is private.' });
    }
    if (access.team.status === 'archived' && !access.team.retainArchiveAccess && !isCreator) {
      return res.status(403).json({ error: 'Archived room access has been closed by the creator.' });
    }

    const [members, teamTasks, msgs, files, teamMeetings] = await Promise.all([
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)),
      isApproved ? db.select().from(tasks).where(eq(tasks.teamId, teamId)).orderBy(tasks.id) : [],
      isApproved
        ? db.select().from(messages).where(and(eq(messages.scopeType, 'team'), eq(messages.scopeId, teamId))).orderBy(messages.createdAt)
        : [],
      isApproved
        ? db.select().from(uploadedFiles).where(and(eq(uploadedFiles.roomType, 'team'), eq(uploadedFiles.roomId, teamId))).orderBy(desc(uploadedFiles.createdAt))
        : [],
      isApproved
        ? db.select().from(meetings).where(and(eq(meetings.scopeType, 'team'), eq(meetings.scopeId, teamId))).orderBy(desc(meetings.createdAt))
        : [],
    ]);

    const summaryMap = await getStudentSummaryMap([
      access.team.creatorId,
      ...members.map((m) => m.userId),
      ...msgs.map((m) => m.senderId),
    ]);

    return res.json({
      team: {
        ...access.team,
        // Team Room tags are valid & visible ONLY inside this room to approved members
        tags: isApproved ? access.team.tags || [] : [],
        creator: summaryMap.get(access.team.creatorId) || null,
      },
      myMembership: access.member,
      isApproved,
      members: members
        .filter((m) => m.status !== 'removed')
        .map((m) => ({ ...m, student: summaryMap.get(m.userId) || null })),
      tasks: teamTasks,
      messages: msgs.map((m) => ({ ...m, sender: summaryMap.get(m.senderId) || null })),
      files,
      meetings: teamMeetings,
    });
  } catch (error) {
    console.error('Get team room failed:', error);
    return res.status(500).json({ error: 'Failed to load Team Room.' });
  }
});

roomsMeetingsRouter.patch('/teams/:id/tags', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    const isCreator = access?.team.creatorId === req.currentUser!.id;
    const isMod = access?.member?.permissionLevel === 'moderator' && access.member.status === 'approved';
    if (!access || (!isCreator && !isMod)) {
      return res.status(403).json({ error: 'Only Team Room creator or moderators can manage team tags.' });
    }
    const cleanTags = parseTagsInput(req.body.tags);
    const [updated] = await db
      .update(teamRooms)
      .set({ tags: cleanTags })
      .where(eq(teamRooms.id, teamId))
      .returning();
    return res.json({ tags: updated.tags });
  } catch (error) {
    console.error('Update team tags failed:', error);
    return res.status(500).json({ error: 'Failed to update Team Room tags.' });
  }
});

roomsMeetingsRouter.post('/teams/:id/join', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access) return res.status(404).json({ error: 'Team Room not found.' });
    if (access.team.status !== 'active') {
      return res.status(400).json({ error: 'This Team Room is no longer accepting new members.' });
    }
    if (access.member) {
      if (access.member.status === 'invited') {
        const [updated] = await db
          .update(teamMembers)
          .set({ status: 'approved' })
          .where(eq(teamMembers.id, access.member.id))
          .returning();
        return res.json({ membership: updated });
      }
      return res.json({ membership: access.member });
    }

    const approvedCount = (
      await db.select().from(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.status, 'approved')))
    ).length;
    if (approvedCount >= access.team.maxMembers) {
      return res.status(400).json({ error: 'This team has reached its maximum member capacity.' });
    }

    const [created] = await db
      .insert(teamMembers)
      .values({
        teamId,
        userId: req.currentUser!.id,
        teamRole: String(req.body.teamRole || 'Member'),
        permissionLevel: 'member',
        canUploadFiles: !access.team.restrictFileUploads,
        status: 'pending',
      })
      .returning();

    const studentName = req.currentUser!.profile?.fullName || req.currentUser!.email;
    await createNotification({
      userId: access.team.creatorId,
      type: 'team_join_request',
      title: `Team Join Request: ${access.team.teamName}`,
      body: `${studentName} requested to join "${access.team.teamName}".`,
      linkType: 'team',
      linkId: teamId,
    });
    return res.status(201).json({ membership: created });
  } catch (error) {
    console.error('Join team failed:', error);
    return res.status(500).json({ error: 'Failed to request team membership.' });
  }
});

roomsMeetingsRouter.post('/teams/:id/invite', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const targetUserId = Number(req.body.userId);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || access.team.creatorId !== req.currentUser!.id) {
      return res.status(403).json({ error: 'Only the Team Creator can invite students.' });
    }
    await db
      .insert(teamMembers)
      .values({
        teamId,
        userId: targetUserId,
        teamRole: String(req.body.teamRole || 'Contributor'),
        permissionLevel: 'member',
        canUploadFiles: !access.team.restrictFileUploads,
        status: 'invited',
      })
      .onConflictDoNothing();

    await createNotification({
      userId: targetUserId,
      type: 'team_invite',
      title: `Team Invitation: ${access.team.teamName}`,
      body: `You were invited to join project team "${access.team.teamName}".`,
      linkType: 'team',
      linkId: teamId,
    });
    return res.json({ invited: true });
  } catch (error) {
    console.error('Team invite failed:', error);
    return res.status(500).json({ error: 'Failed to invite student.' });
  }
});

// Creator-only ownership & member permission controls
roomsMeetingsRouter.patch('/teams/:id/members/:memberId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const memberId = Number(req.params.memberId);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || access.team.creatorId !== req.currentUser!.id) {
      return res.status(403).json({
        error: 'Only the Team Creator holds ownership control over team member roles and permissions.',
      });
    }

    const [target] = await db
      .select()
      .from(teamMembers)
      .where(and(eq(teamMembers.id, memberId), eq(teamMembers.teamId, teamId)))
      .limit(1);
    if (!target) return res.status(404).json({ error: 'Team member not found.' });
    if (target.userId === access.team.creatorId) {
      return res.status(403).json({ error: 'Creator ownership cannot be removed or downgraded.' });
    }

    const { status, teamRole, permissionLevel, canUploadFiles } = req.body;
    const updates: Partial<typeof teamMembers.$inferInsert> = {};
    if (['approved', 'rejected', 'removed'].includes(status)) updates.status = status;
    if (typeof teamRole === 'string' && teamRole.trim()) updates.teamRole = teamRole.trim();
    if (['moderator', 'member'].includes(permissionLevel)) updates.permissionLevel = permissionLevel;
    if (typeof canUploadFiles === 'boolean') updates.canUploadFiles = canUploadFiles;

    const [updated] = await db
      .update(teamMembers)
      .set(updates)
      .where(eq(teamMembers.id, memberId))
      .returning();

    if (status === 'approved' || status === 'rejected') {
      await createNotification({
        userId: target.userId,
        type: 'team_decision',
        title: `Team Request ${status === 'approved' ? 'Approved' : 'Declined'}`,
        body: `Your request for "${access.team.teamName}" was ${status}.`,
        linkType: 'team',
        linkId: teamId,
      });
    }
    return res.json({ member: updated });
  } catch (error) {
    console.error('Update team member failed:', error);
    return res.status(500).json({ error: 'Failed to update team member.' });
  }
});

roomsMeetingsRouter.patch('/teams/:id/settings', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || access.team.creatorId !== req.currentUser!.id) {
      return res.status(403).json({ error: 'Only the Team Creator can update duration, archive, or upload settings.' });
    }
    const { endDate, status, retainArchiveAccess, restrictFileUploads } = req.body;
    const updates: Partial<typeof teamRooms.$inferInsert> = {};
    if (typeof endDate === 'string' && endDate.trim()) {
      updates.endDate = endDate.trim();
      if (access.team.status === 'completed' && !status) {
        updates.status = 'active';
      }
    }
    if (['active', 'completed', 'archived'].includes(status)) updates.status = status;
    if (typeof retainArchiveAccess === 'boolean') updates.retainArchiveAccess = retainArchiveAccess;
    if (typeof restrictFileUploads === 'boolean') updates.restrictFileUploads = restrictFileUploads;

    const [updated] = await db
      .update(teamRooms)
      .set(updates)
      .where(eq(teamRooms.id, teamId))
      .returning();
    return res.json({ team: updated });
  } catch (error) {
    console.error('Update team settings failed:', error);
    return res.status(500).json({ error: 'Failed to update team settings.' });
  }
});

roomsMeetingsRouter.delete('/teams/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || access.team.creatorId !== req.currentUser!.id) {
      return res.status(403).json({ error: 'Only the Team Creator can delete this Team Room.' });
    }
    await db.delete(teamRooms).where(eq(teamRooms.id, teamId));
    return res.json({ deleted: true });
  } catch (error) {
    console.error('Delete team failed:', error);
    return res.status(500).json({ error: 'Failed to delete Team Room.' });
  }
});

// Team Tasks
roomsMeetingsRouter.post('/teams/:id/tasks', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || (access.member?.status !== 'approved' && access.team.creatorId !== req.currentUser!.id)) {
      return res.status(403).json({ error: 'Approved team membership required.' });
    }
    const { title, description, assigneeId, dueDate } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Task title is required.' });

    const [task] = await db
      .insert(tasks)
      .values({
        teamId,
        title: String(title).trim(),
        description: String(description || '').trim(),
        assigneeId: assigneeId ? Number(assigneeId) : null,
        dueDate: dueDate ? String(dueDate) : null,
        createdBy: req.currentUser!.id,
      })
      .returning();

    if (assigneeId && Number(assigneeId) !== req.currentUser!.id) {
      await createNotification({
        userId: Number(assigneeId),
        type: 'task_assigned',
        title: `Task Assigned in ${access.team.teamName}`,
        body: `You were assigned "${task.title}"${dueDate ? ` (due ${dueDate})` : ''}.`,
        linkType: 'team',
        linkId: teamId,
      });
    }
    return res.status(201).json({ task });
  } catch (error) {
    console.error('Create task failed:', error);
    return res.status(500).json({ error: 'Failed to create task.' });
  }
});

roomsMeetingsRouter.patch('/teams/:id/tasks/:taskId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const teamId = Number(req.params.id);
    const taskId = Number(req.params.taskId);
    const access = await getTeamMembership(teamId, req.currentUser!.id);
    if (!access || (access.member?.status !== 'approved' && access.team.creatorId !== req.currentUser!.id)) {
      return res.status(403).json({ error: 'Approved team membership required.' });
    }
    const { status, assigneeId, title } = req.body;
    const updates: Partial<typeof tasks.$inferInsert> = {};
    if (['todo', 'in_progress', 'done'].includes(status)) updates.status = status;
    if (assigneeId !== undefined) updates.assigneeId = assigneeId ? Number(assigneeId) : null;
    if (typeof title === 'string' && title.trim()) updates.title = title.trim();

    const [updated] = await db
      .update(tasks)
      .set(updates)
      .where(and(eq(tasks.id, taskId), eq(tasks.teamId, teamId)))
      .returning();
    return res.json({ task: updated });
  } catch (error) {
    console.error('Update task failed:', error);
    return res.status(500).json({ error: 'Failed to update task.' });
  }
});

roomsMeetingsRouter.post(
  '/teams/:id/messages',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const teamId = Number(req.params.id);
      const { content = '' } = req.body;
      const access = await getTeamMembership(teamId, req.currentUser!.id);
      const isCreator = access?.team.creatorId === req.currentUser!.id;
      if (!access || (access.member?.status !== 'approved' && !isCreator)) {
        return res.status(403).json({ error: 'Approved team membership required.' });
      }
      if (!String(content).trim() && !req.file) {
        return res.status(400).json({ error: 'Message text or document required.' });
      }

      let attachmentFileId: number | null = null;
      if (req.file) {
        if (!isCreator && (access.team.restrictFileUploads || !access.member?.canUploadFiles)) {
          return res.status(403).json({ error: 'File uploads are restricted by the Team Creator.' });
        }
        if (!isAllowedDocumentOrImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported document type.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'room_file',
          visibility: 'room_member',
          roomType: 'team',
          roomId: teamId,
        });
        attachmentFileId = rec.id;
      }

      const [created] = await db
        .insert(messages)
        .values({
          scopeType: 'team',
          scopeId: teamId,
          channelName: 'general',
          senderId: req.currentUser!.id,
          content: String(content).trim(),
          attachmentFileId,
        })
        .returning();

      const map = await getStudentSummaryMap([req.currentUser!.id]);
      const payload = { ...created, sender: map.get(req.currentUser!.id) || null };
      wsHub.broadcastToRoom(`team:${teamId}`, { type: 'room:message', scopeType: 'team', scopeId: teamId, message: payload });
      return res.status(201).json({ message: payload });
    } catch (error) {
      console.error('Team message failed:', error);
      return res.status(500).json({ error: 'Failed to send team message.' });
    }
  }
);

/* ============================================================================
 * 4. INTEGRATED VIDEO CONFERENCING (WebRTC + Meeting Chat + Reminders)
 * ========================================================================== */

async function canAccessMeetingScope(scopeType: string, scopeId: number, userId: number, isAdmin: boolean) {
  if (scopeType === 'club') {
    const acc = await getClubMembership(scopeId, userId);
    if (!acc) return false;
    if (acc.club.isPrivate) {
      // Strictly block non-members (including Admin & Overall Club Leader) from private club meetings
      return acc.club.leaderId === userId || acc.member?.status === 'approved';
    }
    return isAdmin || acc.club.leaderId === userId || acc.member?.status === 'approved';
  }
  if (isAdmin) return true;
  if (scopeType === 'leader') {
    const acc = await getLeaderRoomMembership(scopeId, userId);
    return Boolean(acc && (acc.room.creatorId === userId || acc.member?.status === 'active'));
  }
  if (scopeType === 'team') {
    const acc = await getTeamMembership(scopeId, userId);
    return Boolean(acc && (acc.team.creatorId === userId || acc.member?.status === 'approved'));
  }
  return false;
}

roomsMeetingsRouter.get('/meetings', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const allMeetings = await db.select().from(meetings).orderBy(desc(meetings.createdAt));
    const authorized = [];
    for (const m of allMeetings) {
      if (await canAccessMeetingScope(m.scopeType, m.scopeId, req.currentUser!.id, req.currentUser!.role === 'admin')) {
        authorized.push(m);
      }
    }
    const hostMap = await getStudentSummaryMap(authorized.map((m) => m.hostId));
    return res.json({
      meetings: authorized.map((m) => ({ ...m, host: hostMap.get(m.hostId) || null })),
    });
  } catch (error) {
    console.error('List meetings failed:', error);
    return res.status(500).json({ error: 'Failed to load meetings.' });
  }
});

roomsMeetingsRouter.post('/meetings', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const { scopeType, scopeId, title, scheduledFor, status } = req.body;
    if (!['leader', 'club', 'team'].includes(scopeType) || !scopeId || !title?.trim()) {
      return res.status(400).json({ error: 'Valid room scope and meeting title are required.' });
    }
    const allowed = await canAccessMeetingScope(
      scopeType,
      Number(scopeId),
      req.currentUser!.id,
      req.currentUser!.role === 'admin'
    );
    if (!allowed) {
      return res.status(403).json({ error: 'Only authorized room members can start or schedule meetings here.' });
    }

    const meetingSlug = `cc-${scopeType}-${scopeId}-${crypto.randomBytes(4).toString('hex')}`;
    const [meeting] = await db
      .insert(meetings)
      .values({
        scopeType,
        scopeId: Number(scopeId),
        title: String(title).trim(),
        meetingSlug,
        hostId: req.currentUser!.id,
        scheduledFor: scheduledFor ? String(scheduledFor) : new Date().toISOString(),
        status: status === 'scheduled' ? 'scheduled' : 'live',
      })
      .returning();

    // Notify room members
    let memberIds: number[] = [];
    if (scopeType === 'leader') {
      memberIds = (
        await db
          .select()
          .from(leaderRoomMembers)
          .where(and(eq(leaderRoomMembers.roomId, Number(scopeId)), eq(leaderRoomMembers.status, 'active')))
      ).map((m) => m.userId);
    } else if (scopeType === 'club') {
      memberIds = (
        await db
          .select()
          .from(clubMemberships)
          .where(and(eq(clubMemberships.clubId, Number(scopeId)), eq(clubMemberships.status, 'approved')))
      ).map((m) => m.userId);
    } else if (scopeType === 'team') {
      memberIds = (
        await db
          .select()
          .from(teamMembers)
          .where(and(eq(teamMembers.teamId, Number(scopeId)), eq(teamMembers.status, 'approved')))
      ).map((m) => m.userId);
    }

    const hostName = req.currentUser!.profile?.fullName || req.currentUser!.email;
    for (const uid of memberIds) {
      if (uid !== req.currentUser!.id) {
        await createNotification({
          userId: uid,
          type: 'meeting_invite',
          title: meeting.status === 'live' ? `Live Meeting Started: ${meeting.title}` : `Scheduled Meeting: ${meeting.title}`,
          body: `${hostName} ${meeting.status === 'live' ? 'started a live video meeting' : `scheduled a meeting for ${meeting.scheduledFor}`}.`,
          linkType: 'meeting',
          linkId: meeting.id,
        });
      }
    }

    return res.status(201).json({ meeting });
  } catch (error) {
    console.error('Create meeting failed:', error);
    return res.status(500).json({ error: 'Failed to create meeting.' });
  }
});

roomsMeetingsRouter.get('/meetings/:slug', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const slug = String(req.params.slug);
    const [meeting] = await db.select().from(meetings).where(eq(meetings.meetingSlug, slug)).limit(1);
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const allowed = await canAccessMeetingScope(
      meeting.scopeType,
      meeting.scopeId,
      req.currentUser!.id,
      req.currentUser!.role === 'admin'
    );
    if (!allowed) {
      return res.status(403).json({ error: 'Access denied: you are not an authorized member of this private room.' });
    }

    const chatRows = await db
      .select()
      .from(messages)
      .where(and(eq(messages.scopeType, 'meeting'), eq(messages.scopeId, meeting.id)))
      .orderBy(messages.createdAt);
    const summaryMap = await getStudentSummaryMap([meeting.hostId, ...chatRows.map((c) => c.senderId)]);

    return res.json({
      meeting: { ...meeting, host: summaryMap.get(meeting.hostId) || null },
      messages: chatRows.map((c) => ({ ...c, sender: summaryMap.get(c.senderId) || null })),
    });
  } catch (error) {
    console.error('Get meeting failed:', error);
    return res.status(500).json({ error: 'Failed to enter meeting.' });
  }
});

roomsMeetingsRouter.post('/meetings/:slug/start', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const slug = String(req.params.slug);
    const [meeting] = await db.select().from(meetings).where(eq(meetings.meetingSlug, slug)).limit(1);
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });
    const allowed = await canAccessMeetingScope(meeting.scopeType, meeting.scopeId, req.currentUser!.id, req.currentUser!.role === 'admin');
    if (!allowed) return res.status(403).json({ error: 'Access denied.' });
    const [updated] = await db.update(meetings).set({ status: 'live' }).where(eq(meetings.id, meeting.id)).returning();
    return res.json({ meeting: updated });
  } catch (error) {
    console.error('Start meeting failed:', error);
    return res.status(500).json({ error: 'Failed to start meeting.' });
  }
});

roomsMeetingsRouter.post('/meetings/:slug/end', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const slug = String(req.params.slug);
    const [meeting] = await db.select().from(meetings).where(eq(meetings.meetingSlug, slug)).limit(1);
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });
    if (meeting.hostId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Only the meeting host can end this session.' });
    }
    const [updated] = await db.update(meetings).set({ status: 'ended' }).where(eq(meetings.id, meeting.id)).returning();
    return res.json({ meeting: updated });
  } catch (error) {
    console.error('End meeting failed:', error);
    return res.status(500).json({ error: 'Failed to end meeting.' });
  }
});

roomsMeetingsRouter.post('/meetings/:slug/messages', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const slug = String(req.params.slug);
    const { content } = req.body;
    if (!content?.trim()) return res.status(400).json({ error: 'Message content required.' });
    const [meeting] = await db.select().from(meetings).where(eq(meetings.meetingSlug, slug)).limit(1);
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const allowed = await canAccessMeetingScope(
      meeting.scopeType,
      meeting.scopeId,
      req.currentUser!.id,
      req.currentUser!.role === 'admin'
    );
    if (!allowed) return res.status(403).json({ error: 'Access denied.' });

    const [created] = await db
      .insert(messages)
      .values({
        scopeType: 'meeting',
        scopeId: meeting.id,
        channelName: slug,
        senderId: req.currentUser!.id,
        content: String(content).trim(),
      })
      .returning();

    const map = await getStudentSummaryMap([req.currentUser!.id]);
    const payload = { ...created, sender: map.get(req.currentUser!.id) || null };
    wsHub.broadcastToRoom(`meeting:${slug}`, { type: 'meeting:message', meetingSlug: slug, message: payload });
    return res.status(201).json({ message: payload });
  } catch (error) {
    console.error('Meeting chat failed:', error);
    return res.status(500).json({ error: 'Failed to send meeting message.' });
  }
});

/* ============================================================================
 * 5. OVERALL CLUB LEADER & ROOM CREATION ACCESS GOVERNANCE
 * ========================================================================== */

roomsMeetingsRouter.get('/governance/my-requests', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(roomAccessRequests)
      .where(eq(roomAccessRequests.userId, req.currentUser!.id))
      .orderBy(desc(roomAccessRequests.createdAt));
    return res.json({ requests: rows });
  } catch (error) {
    console.error('Get my access requests failed:', error);
    return res.status(500).json({ error: 'Failed to load your creation access requests.' });
  }
});

roomsMeetingsRouter.post('/governance/request-access', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const { requestType, reason } = req.body;
    if (!['club', 'team', 'both'].includes(requestType)) {
      return res.status(400).json({ error: 'Request type must be club, team, or both.' });
    }
    const me = req.currentUser!;
    const existingPending = await db
      .select()
      .from(roomAccessRequests)
      .where(
        and(
          eq(roomAccessRequests.userId, me.id),
          eq(roomAccessRequests.status, 'pending')
        )
      )
      .limit(1);

    if (existingPending[0]) {
      const [updated] = await db
        .update(roomAccessRequests)
        .set({
          requestType: existingPending[0].requestType === requestType ? requestType : 'both',
          reason: String(reason || existingPending[0].reason || '').trim(),
        })
        .where(eq(roomAccessRequests.id, existingPending[0].id))
        .returning();
      return res.json({ request: updated });
    }

    const [created] = await db
      .insert(roomAccessRequests)
      .values({
        userId: me.id,
        requestType,
        reason: String(reason || '').trim(),
        status: 'pending',
      })
      .returning();

    const leaders = await db
      .select()
      .from(users)
      .where(or(eq(users.isGlobalClubLeader, true), eq(users.role, 'admin')));
    const studentName = me.profile?.fullName || me.email;
    for (const leader of leaders) {
      if (leader.id !== me.id) {
        await createNotification({
          userId: leader.id,
          type: 'room_access_request',
          title: `Creation Access Request (${requestType.toUpperCase()})`,
          body: `${studentName} requested permission to create ${
            requestType === 'both' ? 'Club & Team Rooms' : `${requestType} rooms`
          }.`,
          linkType: 'governance',
          linkId: created.id,
        });
      }
    }

    return res.status(201).json({ request: created });
  } catch (error) {
    console.error('Request creation access failed:', error);
    return res.status(500).json({ error: 'Failed to submit creation access request.' });
  }
});

roomsMeetingsRouter.get('/governance/overview', requireAuth, requireVerifiedStudent, requireClubGovernance, async (_req, res) => {
  try {
    const [allUsers, profiles, allClubs, mems, allReqs] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(studentProfiles),
      db.select().from(clubRooms).orderBy(desc(clubRooms.createdAt)),
      db.select().from(clubMemberships),
      db.select().from(roomAccessRequests).orderBy(desc(roomAccessRequests.createdAt)),
    ]);

    const profMap = new Map(profiles.map((p) => [p.userId, p]));
    const globalLeaderRow = allUsers.find((u) => u.isGlobalClubLeader) || null;

    return res.json({
      globalClubLeader: globalLeaderRow
        ? {
            id: globalLeaderRow.id,
            email: globalLeaderRow.email,
            fullName: profMap.get(globalLeaderRow.id)?.fullName || globalLeaderRow.email,
          }
        : null,
      requests: allReqs.map((r) => {
        const u = allUsers.find((usr) => usr.id === r.userId);
        const p = profMap.get(r.userId);
        return {
          ...r,
          studentName: p?.fullName || u?.email || `Student #${r.userId}`,
          studentEmail: u?.email || '',
          collegeName: p?.collegeName || '',
          branch: p?.branch || '',
        };
      }),
      students: allUsers
        .filter((u) => u.role !== 'admin' && u.verificationStatus === 'approved')
        .map((u) => {
          const p = profMap.get(u.id);
          return {
            id: u.id,
            email: u.email,
            fullName: p?.fullName || u.email,
            collegeName: p?.collegeName || '',
            branch: p?.branch || '',
            isGlobalClubLeader: u.isGlobalClubLeader,
            isClubLeaderVerified: u.isClubLeaderVerified,
            canCreateClub: u.canCreateClub,
            canCreateTeam: u.canCreateTeam,
          };
        }),
      // Governance sees club management metadata only — NEVER private club room tags, messages, or files
      clubs: allClubs.map(({ tags: _hiddenTags, ...c }) => ({
        ...c,
        leaderName: profMap.get(c.leaderId)?.fullName || `User #${c.leaderId}`,
        memberCount: mems.filter((m) => m.clubId === c.id && m.status === 'approved').length,
      })),
    });
  } catch (error) {
    console.error('Governance overview failed:', error);
    return res.status(500).json({ error: 'Failed to load governance overview.' });
  }
});

roomsMeetingsRouter.patch(
  '/governance/students/:id/permissions',
  requireAuth,
  requireVerifiedStudent,
  requireClubGovernance,
  async (req: AuthRequest, res) => {
    try {
      const targetId = Number(req.params.id);
      const { canCreateClub, canCreateTeam } = req.body;
      const updates: Partial<typeof users.$inferInsert> = {};
      if (typeof canCreateClub === 'boolean') {
        updates.canCreateClub = canCreateClub;
        updates.isClubLeaderVerified = canCreateClub;
      }
      if (typeof canCreateTeam === 'boolean') {
        updates.canCreateTeam = canCreateTeam;
      }

      const [updated] = await db.update(users).set(updates).where(eq(users.id, targetId)).returning();
      if (!updated) return res.status(404).json({ error: 'Student not found.' });

      await db
        .update(roomAccessRequests)
        .set({ status: 'approved', reviewedBy: req.currentUser!.id, reviewedAt: new Date() })
        .where(and(eq(roomAccessRequests.userId, targetId), eq(roomAccessRequests.status, 'pending')));

      await createNotification({
        userId: targetId,
        type: 'room_access_updated',
        title: 'Room Creation Permissions Updated',
        body: `Your room creation access was updated by leadership (Create Club: ${
          updated.canCreateClub ? 'Enabled' : 'Disabled'
        }, Create Team: ${updated.canCreateTeam ? 'Enabled' : 'Disabled'}).`,
      });

      return res.json({ student: updated });
    } catch (error) {
      console.error('Update permissions failed:', error);
      return res.status(500).json({ error: 'Failed to update creation permissions.' });
    }
  }
);

roomsMeetingsRouter.patch(
  '/governance/requests/:id',
  requireAuth,
  requireVerifiedStudent,
  requireClubGovernance,
  async (req: AuthRequest, res) => {
    try {
      const reqId = Number(req.params.id);
      const { decision } = req.body;
      if (!['approved', 'rejected'].includes(decision)) {
        return res.status(400).json({ error: 'Decision must be approved or rejected.' });
      }
      const [row] = await db.select().from(roomAccessRequests).where(eq(roomAccessRequests.id, reqId)).limit(1);
      if (!row) return res.status(404).json({ error: 'Access request not found.' });

      const [updatedReq] = await db
        .update(roomAccessRequests)
        .set({ status: decision, reviewedBy: req.currentUser!.id, reviewedAt: new Date() })
        .where(eq(roomAccessRequests.id, reqId))
        .returning();

      if (decision === 'approved') {
        const permUpdate: Partial<typeof users.$inferInsert> = {};
        if (row.requestType === 'club' || row.requestType === 'both') {
          permUpdate.canCreateClub = true;
          permUpdate.isClubLeaderVerified = true;
        }
        if (row.requestType === 'team' || row.requestType === 'both') {
          permUpdate.canCreateTeam = true;
        }
        await db.update(users).set(permUpdate).where(eq(users.id, row.userId));
      }

      await createNotification({
        userId: row.userId,
        type: 'room_access_decision',
        title: decision === 'approved' ? 'Room Creation Access Granted' : 'Room Creation Access Declined',
        body:
          decision === 'approved'
            ? `Your request for ${row.requestType === 'both' ? 'Club & Team Room' : `${row.requestType} room`} creation was approved.`
            : `Your request for ${row.requestType} creation access was declined.`,
      });

      return res.json({ request: updatedReq });
    } catch (error) {
      console.error('Process access request failed:', error);
      return res.status(500).json({ error: 'Failed to process request.' });
    }
  }
);

roomsMeetingsRouter.patch(
  '/governance/clubs/:id',
  requireAuth,
  requireVerifiedStudent,
  requireClubGovernance,
  async (req: AuthRequest, res) => {
    try {
      const clubId = Number(req.params.id);
      const { isOfficialApproved } = req.body;
      const [updated] = await db
        .update(clubRooms)
        .set({ isOfficialApproved: Boolean(isOfficialApproved) })
        .where(eq(clubRooms.id, clubId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Club not found.' });

      const { tags: _hiddenTags, ...clubSafe } = updated;
      return res.json({ club: clubSafe });
    } catch (error) {
      console.error('Governance update club failed:', error);
      return res.status(500).json({ error: 'Failed to update club status.' });
    }
  }
);

