import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  clubMemberships,
  clubRooms,
  connections,
  followers,
  leaderRoomMembers,
  leaderRooms,
  messages,
  notifications,
  posts,
  reports,
  studentProfiles,
  teamMembers,
  teamRooms,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireVerifiedStudent, type AuthRequest } from '../authMiddleware.ts';
import {
  createNotification,
  formatPublicStudent,
  getStudentSummaryMap,
  isAllowedDocumentOrImage,
  storeFileRecord,
  uploadMiddleware,
} from '../helpers.ts';
import { wsHub } from '../wsHub.ts';

export const networkRouter = Router();

// Explore Verified Students with comprehensive filters
networkRouter.get('/students', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const { college, branch, year, skill, interest, project, club, q } = req.query;

    const [approvedUsers, profiles, clubMems, allClubs, myConns, myFollows] = await Promise.all([
      db
        .select()
        .from(users)
        .where(and(eq(users.verificationStatus, 'approved'), eq(users.isSuspended, false))),
      db.select().from(studentProfiles),
      db.select().from(clubMemberships).where(eq(clubMemberships.status, 'approved')),
      db.select().from(clubRooms),
      db
        .select()
        .from(connections)
        .where(
          or(
            eq(connections.requesterId, req.currentUser!.id),
            eq(connections.recipientId, req.currentUser!.id)
          )
        ),
      db.select().from(followers).where(eq(followers.followerId, req.currentUser!.id)),
    ]);

    const profMap = new Map(profiles.map((p) => [p.userId, p]));
    const clubNameById = new Map(allClubs.map((c) => [c.id, c.name]));
    const clubsByUser = new Map<number, string[]>();
    for (const cm of clubMems) {
      const name = clubNameById.get(cm.clubId);
      if (!name) continue;
      if (!clubsByUser.has(cm.userId)) clubsByUser.set(cm.userId, []);
      clubsByUser.get(cm.userId)!.push(name);
    }

    const onlineSet = new Set(wsHub.getOnlineUserIds());
    const followingSet = new Set(myFollows.map((f) => f.followingId));

    const results = approvedUsers
      .filter((u) => u.id !== req.currentUser!.id && u.role !== 'admin')
      .map((u) => {
        const prof = profMap.get(u.id) ?? null;
        const summary = formatPublicStudent(u, prof, onlineSet);
        const userClubs = clubsByUser.get(u.id) || [];
        const conn = myConns.find(
          (c) =>
            (c.requesterId === req.currentUser!.id && c.recipientId === u.id) ||
            (c.recipientId === req.currentUser!.id && c.requesterId === u.id)
        );
        return {
          ...summary,
          clubs: userClubs,
          isFollowing: followingSet.has(u.id),
          connectionStatus: conn
            ? conn.status === 'accepted'
              ? 'connected'
              : conn.status === 'pending'
              ? conn.requesterId === req.currentUser!.id
                ? 'sent'
                : 'incoming'
              : 'none'
            : 'none',
          connectionId: conn?.id ?? null,
        };
      })
      .filter((s) => {
        if (typeof college === 'string' && college.trim()) {
          if (!s.collegeName.toLowerCase().includes(college.trim().toLowerCase())) return false;
        }
        if (typeof branch === 'string' && branch.trim()) {
          if (!s.branch.toLowerCase().includes(branch.trim().toLowerCase())) return false;
        }
        if (typeof year === 'string' && year.trim()) {
          if (!s.academicYear.toLowerCase().includes(year.trim().toLowerCase())) return false;
        }
        if (typeof skill === 'string' && skill.trim()) {
          const needle = skill.trim().toLowerCase();
          if (!s.skills.some((sk) => sk.toLowerCase().includes(needle))) return false;
        }
        if (typeof interest === 'string' && interest.trim()) {
          const needle = interest.trim().toLowerCase();
          if (!s.interests.some((it) => it.toLowerCase().includes(needle))) return false;
        }
        if (typeof project === 'string' && project.trim()) {
          const needle = project.trim().toLowerCase();
          if (
            !s.projects.some(
              (p) => p.title.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle)
            )
          )
            return false;
        }
        if (typeof club === 'string' && club.trim()) {
          const needle = club.trim().toLowerCase();
          if (!s.clubs.some((c) => c.toLowerCase().includes(needle))) return false;
        }
        if (typeof q === 'string' && q.trim()) {
          const needle = q.trim().toLowerCase();
          const hay = [
            s.fullName,
            s.collegeName,
            s.branch,
            s.aboutMe,
            ...s.skills,
            ...s.interests,
            ...s.clubs,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });

    return res.json({ students: results });
  } catch (error) {
    console.error('Explore students failed:', error);
    return res.status(500).json({ error: 'Failed to load verified students.' });
  }
});

// Connections & Followers overview
networkRouter.get('/connections', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const meId = req.currentUser!.id;
    const [allConns, myFollowers, myFollowing] = await Promise.all([
      db
        .select()
        .from(connections)
        .where(or(eq(connections.requesterId, meId), eq(connections.recipientId, meId)))
        .orderBy(desc(connections.updatedAt)),
      db.select().from(followers).where(eq(followers.followingId, meId)),
      db.select().from(followers).where(eq(followers.followerId, meId)),
    ]);

    const relatedIds = [
      ...allConns.map((c) => (c.requesterId === meId ? c.recipientId : c.requesterId)),
      ...myFollowers.map((f) => f.followerId),
      ...myFollowing.map((f) => f.followingId),
    ];
    const summaryMap = await getStudentSummaryMap(relatedIds);

    const accepted = allConns
      .filter((c) => c.status === 'accepted')
      .map((c) => ({
        connectionId: c.id,
        student: summaryMap.get(c.requesterId === meId ? c.recipientId : c.requesterId),
      }))
      .filter((x) => x.student);

    const incoming = allConns
      .filter((c) => c.status === 'pending' && c.recipientId === meId)
      .map((c) => ({
        connectionId: c.id,
        student: summaryMap.get(c.requesterId),
        createdAt: c.createdAt,
      }))
      .filter((x) => x.student);

    const sent = allConns
      .filter((c) => c.status === 'pending' && c.requesterId === meId)
      .map((c) => ({
        connectionId: c.id,
        student: summaryMap.get(c.recipientId),
        createdAt: c.createdAt,
      }))
      .filter((x) => x.student);

    const followerStudents = myFollowers.map((f) => summaryMap.get(f.followerId)).filter(Boolean);
    const followingStudents = myFollowing.map((f) => summaryMap.get(f.followingId)).filter(Boolean);

    return res.json({
      accepted,
      incoming,
      sent,
      followers: followerStudents,
      following: followingStudents,
    });
  } catch (error) {
    console.error('Get connections failed:', error);
    return res.status(500).json({ error: 'Failed to load connections.' });
  }
});

networkRouter.post('/connections/request', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const meId = req.currentUser!.id;
    const recipientId = Number(req.body.recipientId);
    if (!Number.isInteger(recipientId) || recipientId <= 0 || recipientId === meId) {
      return res.status(400).json({ error: 'Invalid recipient student.' });
    }

    const [target] = await db.select().from(users).where(eq(users.id, recipientId)).limit(1);
    if (!target || target.verificationStatus !== 'approved') {
      return res.status(404).json({ error: 'Verified student not found.' });
    }

    const existing = await db
      .select()
      .from(connections)
      .where(
        or(
          and(eq(connections.requesterId, meId), eq(connections.recipientId, recipientId)),
          and(eq(connections.requesterId, recipientId), eq(connections.recipientId, meId))
        )
      )
      .limit(1);

    if (existing[0]) {
      if (existing[0].status === 'rejected') {
        const [updated] = await db
          .update(connections)
          .set({ requesterId: meId, recipientId, status: 'pending', updatedAt: new Date() })
          .where(eq(connections.id, existing[0].id))
          .returning();
        return res.json({ connection: updated });
      }
      return res.json({ connection: existing[0] });
    }

    const [created] = await db
      .insert(connections)
      .values({ requesterId: meId, recipientId, status: 'pending' })
      .returning();

    const senderName = req.currentUser!.profile?.fullName || req.currentUser!.email;
    await createNotification({
      userId: recipientId,
      type: 'connection_request',
      title: 'New Connection Request',
      body: `${senderName} sent you a connection request.`,
      linkType: 'connections',
      linkId: created.id,
    });

    return res.status(201).json({ connection: created });
  } catch (error) {
    console.error('Connection request failed:', error);
    return res.status(500).json({ error: 'Failed to send connection request.' });
  }
});

networkRouter.post('/connections/:id/respond', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const connId = Number(req.params.id);
    const { decision } = req.body;
    if (!['accepted', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be accepted or rejected.' });
    }
    const [conn] = await db.select().from(connections).where(eq(connections.id, connId)).limit(1);
    if (!conn || conn.recipientId !== req.currentUser!.id) {
      return res.status(403).json({ error: 'Not authorized to respond to this request.' });
    }
    const [updated] = await db
      .update(connections)
      .set({ status: decision, updatedAt: new Date() })
      .where(eq(connections.id, connId))
      .returning();

    if (decision === 'accepted') {
      const myName = req.currentUser!.profile?.fullName || req.currentUser!.email;
      await createNotification({
        userId: conn.requesterId,
        type: 'connection_accepted',
        title: 'Connection Accepted',
        body: `${myName} accepted your connection request.`,
        linkType: 'connections',
        linkId: conn.id,
      });
    }
    return res.json({ connection: updated });
  } catch (error) {
    console.error('Respond connection failed:', error);
    return res.status(500).json({ error: 'Failed to respond to connection request.' });
  }
});

networkRouter.post('/follow/:userId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.userId);
    if (targetId === req.currentUser!.id) {
      return res.status(400).json({ error: 'You cannot follow yourself.' });
    }
    const existing = await db
      .select()
      .from(followers)
      .where(and(eq(followers.followerId, req.currentUser!.id), eq(followers.followingId, targetId)))
      .limit(1);
    if (existing[0]) {
      await db.delete(followers).where(eq(followers.id, existing[0].id));
      return res.json({ following: false });
    }
    await db.insert(followers).values({ followerId: req.currentUser!.id, followingId: targetId });
    return res.json({ following: true });
  } catch (error) {
    console.error('Follow toggle failed:', error);
    return res.status(500).json({ error: 'Failed to toggle follow.' });
  }
});

// Direct Messaging (real-time WebSocket + PostgreSQL)
function getDmChannelKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

networkRouter.get('/dm/:partnerId', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const partnerId = Number(req.params.partnerId);
    const channelKey = getDmChannelKey(req.currentUser!.id, partnerId);
    const rows = await db
      .select()
      .from(messages)
      .where(and(eq(messages.scopeType, 'dm'), eq(messages.channelName, channelKey)))
      .orderBy(messages.createdAt);
    const map = await getStudentSummaryMap([req.currentUser!.id, partnerId]);
    return res.json({
      channelKey,
      partner: map.get(partnerId) || null,
      messages: rows.map((m) => ({ ...m, sender: map.get(m.senderId) || null })),
    });
  } catch (error) {
    console.error('Get DM failed:', error);
    return res.status(500).json({ error: 'Failed to load messages.' });
  }
});

networkRouter.post(
  '/dm/:partnerId',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const partnerId = Number(req.params.partnerId);
      const { content } = req.body;
      if (!content?.trim() && !req.file) {
        return res.status(400).json({ error: 'Message text or attachment required.' });
      }
      let attachmentFileId: number | null = null;
      if (req.file) {
        if (!isAllowedDocumentOrImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported attachment type.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'room_file',
          visibility: 'public_verified',
        });
        attachmentFileId = rec.id;
      }

      const channelKey = getDmChannelKey(req.currentUser!.id, partnerId);
      const [created] = await db
        .insert(messages)
        .values({
          scopeType: 'dm',
          scopeId: partnerId,
          channelName: channelKey,
          senderId: req.currentUser!.id,
          content: String(content || '').trim(),
          attachmentFileId,
        })
        .returning();

      const map = await getStudentSummaryMap([req.currentUser!.id]);
      const payload = { ...created, sender: map.get(req.currentUser!.id) || null };

      wsHub.sendToUser(partnerId, { type: 'dm:message', channelKey, message: payload });
      wsHub.sendToUser(req.currentUser!.id, { type: 'dm:message', channelKey, message: payload });

      await createNotification({
        userId: partnerId,
        type: 'new_message',
        title: `Message from ${req.currentUser!.profile?.fullName || req.currentUser!.email}`,
        body: String(content || 'Sent an attachment').slice(0, 100),
        linkType: 'dm',
        linkId: req.currentUser!.id,
      });

      return res.status(201).json({ message: payload });
    } catch (error) {
      console.error('Send DM failed:', error);
      return res.status(500).json({ error: 'Failed to send message.' });
    }
  }
);

// Global Search (Strictly respects privacy and room permissions)
networkRouter.get('/search', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) {
      return res.json({ students: [], clubs: [], leaderRooms: [], teamRooms: [], posts: [] });
    }
    const meId = req.currentUser!.id;

    const [
      approvedUsers,
      profiles,
      clubs,
      myLeaderMem,
      allLeaderRooms,
      allTeamRooms,
      myTeamMem,
      recentPosts,
    ] = await Promise.all([
      db.select().from(users).where(and(eq(users.verificationStatus, 'approved'), eq(users.isSuspended, false))),
      db.select().from(studentProfiles),
      db.select().from(clubRooms).where(eq(clubRooms.isOfficialApproved, true)),
      db
        .select()
        .from(leaderRoomMembers)
        .where(and(eq(leaderRoomMembers.userId, meId), or(eq(leaderRoomMembers.status, 'active'), eq(leaderRoomMembers.status, 'invited')))),
      db.select().from(leaderRooms),
      db.select().from(teamRooms),
      db.select().from(teamMembers).where(and(eq(teamMembers.userId, meId), eq(teamMembers.status, 'approved'))),
      db.select().from(posts).orderBy(desc(posts.createdAt)).limit(100),
    ]);

    const profMap = new Map(profiles.map((p) => [p.userId, p]));
    const onlineSet = new Set(wsHub.getOnlineUserIds());
    const students = approvedUsers
      .filter((u) => u.role !== 'admin')
      .map((u) => formatPublicStudent(u, profMap.get(u.id) ?? null, onlineSet))
      .filter((s) =>
        [s.fullName, s.collegeName, s.branch, ...s.skills, ...s.interests, ...s.projects.map((p) => p.title)]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 8);

    const matchedClubs = clubs
      .filter((c) => `${c.name} ${c.category} ${c.collegeAffiliation} ${c.description}`.toLowerCase().includes(q))
      .slice(0, 8)
      .map(({ tags: _hiddenTags, ...c }) => c);

    const allowedLeaderIds = new Set(myLeaderMem.map((m) => m.roomId));
    // Leader Room tag sections are visible to everyone across CampusConnect
    const matchedLeaderRooms = allLeaderRooms
      .filter((r) => `${r.name} ${r.description} ${(r.tags || []).join(' ')}`.toLowerCase().includes(q))
      .slice(0, 8)
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        tags: r.tags || [],
        isPrivate: r.isPrivate,
        isMember: allowedLeaderIds.has(r.id) || r.creatorId === meId,
      }));

    const myTeamIds = new Set(myTeamMem.map((m) => m.teamId));
    const matchedTeams = allTeamRooms
      .filter(
        (t) =>
          (t.visibility === 'public' || myTeamIds.has(t.id) || t.creatorId === meId) &&
          `${t.teamName} ${t.projectTitle} ${t.category} ${t.requiredSkills.join(' ')}`.toLowerCase().includes(q)
      )
      .slice(0, 8)
      .map(({ tags: _hiddenTags, ...t }) => t);

    const summaryMap = await getStudentSummaryMap(recentPosts.map((p) => p.authorId));
    const matchedPosts = recentPosts
      .filter((p) => p.content.toLowerCase().includes(q))
      .slice(0, 8)
      .map((p) => ({ ...p, author: summaryMap.get(p.authorId) || null }));

    return res.json({
      students,
      clubs: matchedClubs,
      leaderRooms: matchedLeaderRooms,
      teamRooms: matchedTeams,
      posts: matchedPosts,
    });
  } catch (error) {
    console.error('Search failed:', error);
    return res.status(500).json({ error: 'Search failed.' });
  }
});

// Notifications
networkRouter.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.currentUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
    return res.json({ notifications: items });
  } catch (error) {
    console.error('Get notifications failed:', error);
    return res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

networkRouter.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.userId, req.currentUser!.id));
    return res.json({ ok: true });
  } catch (error) {
    console.error('Read all notifications failed:', error);
    return res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});

networkRouter.post('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, req.currentUser!.id)));
    return res.json({ ok: true });
  } catch (error) {
    console.error('Read notification failed:', error);
    return res.status(500).json({ error: 'Failed to mark notification read.' });
  }
});

// Reports
networkRouter.post('/reports', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const { targetType, targetId, reason } = req.body;
    if (!['user', 'post', 'club', 'room'].includes(targetType) || !targetId || !reason?.trim()) {
      return res.status(400).json({ error: 'Valid report target and reason are required.' });
    }
    const [created] = await db
      .insert(reports)
      .values({
        reporterId: req.currentUser!.id,
        targetType,
        targetId: Number(targetId),
        reason: String(reason).trim(),
      })
      .returning();
    return res.status(201).json({ report: created });
  } catch (error) {
    console.error('Submit report failed:', error);
    return res.status(500).json({ error: 'Failed to submit report.' });
  }
});
