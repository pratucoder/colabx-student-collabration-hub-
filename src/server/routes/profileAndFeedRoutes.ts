import fs from 'node:fs';
import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  certificates,
  clubMemberships,
  clubRooms,
  comments,
  connections,
  followers,
  leaderRoomMembers,
  meetings,
  notifications,
  postLikes,
  posts,
  savedPosts,
  studentProfiles,
  teamMembers,
  teamRooms,
  uploadedFiles,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireVerifiedStudent, type AuthRequest } from '../authMiddleware.ts';
import {
  formatPublicStudent,
  getClubMembership,
  getLeaderRoomMembership,
  getStudentSummaryMap,
  getTeamMembership,
  isAllowedDocumentOrImage,
  isAllowedImage,
  storeFileRecord,
  syncExpiredTeams,
  uploadMiddleware,
} from '../helpers.ts';
import { resolveSafeStoragePath, sanitizeExternalUrl } from '../security.ts';
import { wsHub } from '../wsHub.ts';

export const profileFeedRouter = Router();

// Secure file serving with strict server-side access control
profileFeedRouter.get('/files/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const fileId = Number(req.params.id);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return res.status(400).json({ error: 'Invalid file ID.' });
    }
    const [fileRec] = await db
      .select()
      .from(uploadedFiles)
      .where(eq(uploadedFiles.id, fileId))
      .limit(1);
    if (!fileRec) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const user = req.currentUser!;
    let allowed = false;

    if (fileRec.visibility === 'room_member' && fileRec.roomType === 'club' && fileRec.roomId) {
      const mem = await getClubMembership(fileRec.roomId, user.id);
      if (mem?.club.isPrivate) {
        // Private club room files are strictly restricted to approved club members / creator (no admin or global leader bypass)
        allowed =
          fileRec.ownerId === user.id ||
          mem.club.leaderId === user.id ||
          (user.verificationStatus === 'approved' && mem.member?.status === 'approved');
      } else if (user.role === 'admin' || fileRec.ownerId === user.id) {
        allowed = true;
      } else if (user.verificationStatus === 'approved') {
        allowed = Boolean(mem && (mem.club.leaderId === user.id || mem.member?.status === 'approved'));
      }
    } else if (user.role === 'admin' || fileRec.ownerId === user.id) {
      allowed = true;
    } else if (fileRec.visibility === 'admin_only') {
      allowed = false;
    } else if (fileRec.visibility === 'public_verified') {
      allowed = user.verificationStatus === 'approved';
    } else if (fileRec.visibility === 'room_member' && user.verificationStatus === 'approved') {
      if (fileRec.roomType === 'leader' && fileRec.roomId) {
        const mem = await getLeaderRoomMembership(fileRec.roomId, user.id);
        allowed = Boolean(mem?.member && (mem.member.status === 'active' || mem.member.status === 'invited'));
      } else if (fileRec.roomType === 'team' && fileRec.roomId) {
        const mem = await getTeamMembership(fileRec.roomId, user.id);
        const okMember = mem?.member && mem.member.status === 'approved';
        const archiveOk = mem?.team.status !== 'archived' || mem.team.retainArchiveAccess;
        allowed = Boolean(okMember && archiveOk);
      }
    }

    if (!allowed) {
      return res.status(403).json({ error: 'Access denied to this private file.' });
    }

    const safePath = resolveSafeStoragePath(fileRec.storageKey);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ error: 'Stored file missing on disk.' });
    }

    res.setHeader('Content-Type', fileRec.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(fileRec.originalName)}"`);
    return res.sendFile(safePath);
  } catch (error) {
    console.error('File download error:', error);
    return res.status(500).json({ error: 'Failed to retrieve file.' });
  }
});

// Personalized Student Home Dashboard
profileFeedRouter.get('/dashboard', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    await syncExpiredTeams();
    const current = req.currentUser!;

    const [myConns, allApprovedUsers, myTeamsMem, myClubsMem, myLeaderMem, recentPosts, unreadNotifs] =
      await Promise.all([
        db
          .select()
          .from(connections)
          .where(
            and(
              eq(connections.status, 'accepted'),
              or(eq(connections.requesterId, current.id), eq(connections.recipientId, current.id))
            )
          ),
        db
          .select()
          .from(users)
          .where(and(eq(users.verificationStatus, 'approved'), eq(users.isSuspended, false))),
        db
          .select()
          .from(teamMembers)
          .where(and(eq(teamMembers.userId, current.id), eq(teamMembers.status, 'approved'))),
        db
          .select()
          .from(clubMemberships)
          .where(and(eq(clubMemberships.userId, current.id), eq(clubMemberships.status, 'approved'))),
        db
          .select()
          .from(leaderRoomMembers)
          .where(
            and(
              eq(leaderRoomMembers.userId, current.id),
              or(eq(leaderRoomMembers.status, 'active'), eq(leaderRoomMembers.status, 'invited'))
            )
          ),
        db.select().from(posts).orderBy(desc(posts.createdAt)).limit(6),
        db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, current.id))
          .orderBy(desc(notifications.createdAt))
          .limit(8),
      ]);

    const connectedIds = new Set(
      myConns.map((c) => (c.requesterId === current.id ? c.recipientId : c.requesterId))
    );

    const otherStudentIds = allApprovedUsers
      .filter((u) => u.id !== current.id && u.role !== 'admin')
      .map((u) => u.id);
    const summaryMap = await getStudentSummaryMap([
      current.id,
      ...otherStudentIds,
      ...recentPosts.map((p) => p.authorId),
    ]);

    const onlineSet = new Set(wsHub.getOnlineUserIds());
    const activeConnections = Array.from(connectedIds)
      .map((id) => summaryMap.get(id))
      .filter(Boolean)
      .sort((a, b) => Number(b!.isOnline) - Number(a!.isOnline))
      .slice(0, 6);

    const mySkills = new Set((current.profile?.skills || []).map((s) => s.toLowerCase()));
    const recommendedStudents = otherStudentIds
      .filter((id) => !connectedIds.has(id))
      .map((id) => summaryMap.get(id)!)
      .filter(Boolean)
      .map((s) => {
        let score = 0;
        if (s.collegeName && s.collegeName === current.profile?.collegeName) score += 3;
        if (s.branch && s.branch === current.profile?.branch) score += 2;
        for (const sk of s.skills) {
          if (mySkills.has(sk.toLowerCase())) score += 2;
        }
        return { student: s, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((item) => item.student);

    const myTeamIds = myTeamsMem.map((m) => m.teamId);
    const activeTeams = myTeamIds.length
      ? await db.select().from(teamRooms).where(inArray(teamRooms.id, myTeamIds)).limit(6)
      : [];

    const myClubIds = myClubsMem.map((m) => m.clubId);
    const myLeaderIds = myLeaderMem.map((m) => m.roomId);
    const allMeetings = await db
      .select()
      .from(meetings)
      .where(or(eq(meetings.status, 'live'), eq(meetings.status, 'scheduled')))
      .orderBy(desc(meetings.createdAt));

    const upcomingMeetings = allMeetings
      .filter((m) => {
        if (m.scopeType === 'team') return myTeamIds.includes(m.scopeId);
        if (m.scopeType === 'club') return myClubIds.includes(m.scopeId);
        if (m.scopeType === 'leader') return myLeaderIds.includes(m.scopeId);
        return false;
      })
      .slice(0, 6);

    return res.json({
      me: summaryMap.get(current.id) || null,
      onlineCount: onlineSet.size,
      activeConnections,
      recommendedStudents,
      activeTeams,
      upcomingMeetings,
      recentPosts: recentPosts.map((p) => ({
        ...p,
        author: summaryMap.get(p.authorId) || null,
      })),
      notifications: unreadNotifs,
    });
  } catch (error) {
    console.error('Dashboard load failed:', error);
    return res.status(500).json({ error: 'Failed to load dashboard.' });
  }
});

// Get & Update Own Profile
profileFeedRouter.get('/profile/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const current = req.currentUser!;
    const certs = await db
      .select()
      .from(certificates)
      .where(eq(certificates.userId, current.id))
      .orderBy(desc(certificates.createdAt));
    return res.json({
      user: {
        id: current.id,
        email: current.email,
        role: current.role,
        verificationStatus: current.verificationStatus,
        isClubLeaderVerified: current.isClubLeaderVerified,
      },
      profile: current.profile,
      certificates: certs,
    });
  } catch (error) {
    console.error('Fetch own profile failed:', error);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
});

profileFeedRouter.put('/profile/me', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const current = req.currentUser!;
    const {
      fullName,
      collegeName,
      branch,
      aboutMe,
      skills,
      interests,
      projects,
      achievements,
      githubUrl,
      linkedinUrl,
      portfolioUrl,
      websiteUrl,
      contactPreferences,
      notificationPrefs,
      academicYear,
    } = req.body;

    const cleanFullName =
      typeof fullName === 'string' && fullName.trim()
        ? fullName.trim().slice(0, 120)
        : current.profile?.fullName || current.email.split('@')[0];
    const cleanCollege =
      typeof collegeName === 'string'
        ? collegeName.trim().slice(0, 160)
        : current.profile?.collegeName || '';
    const cleanBranch =
      typeof branch === 'string'
        ? branch.trim().slice(0, 120)
        : current.profile?.branch || '';
    const cleanYear =
      typeof academicYear === 'string' && academicYear.trim()
        ? academicYear.trim().slice(0, 60)
        : current.profile?.academicYear || 'Second Year';

    const cleanSkills = Array.isArray(skills)
      ? skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 30)
      : current.profile?.skills || [];
    const cleanInterests = Array.isArray(interests)
      ? interests.map((s) => String(s).trim()).filter(Boolean).slice(0, 30)
      : current.profile?.interests || [];
    const cleanAchievements = Array.isArray(achievements)
      ? achievements.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : current.profile?.achievements || [];
    const cleanProjects = Array.isArray(projects)
      ? projects
          .map((p: { title?: string; description?: string; url?: string }) => ({
            title: String(p.title || '').trim(),
            description: String(p.description || '').trim(),
            url: sanitizeExternalUrl(p.url),
          }))
          .filter((p) => p.title)
          .slice(0, 15)
      : current.profile?.projects || [];

    const cleanAboutMe =
      typeof aboutMe === 'string' ? aboutMe.trim() : current.profile?.aboutMe || '';
    const cleanGithub =
      githubUrl !== undefined ? sanitizeExternalUrl(githubUrl) : current.profile?.githubUrl || '';
    const cleanLinkedin =
      linkedinUrl !== undefined ? sanitizeExternalUrl(linkedinUrl) : current.profile?.linkedinUrl || '';
    const cleanPortfolio =
      portfolioUrl !== undefined ? sanitizeExternalUrl(portfolioUrl) : current.profile?.portfolioUrl || '';
    const cleanWebsite =
      websiteUrl !== undefined ? sanitizeExternalUrl(websiteUrl) : current.profile?.websiteUrl || '';
    const cleanContact =
      typeof contactPreferences === 'string'
        ? contactPreferences.trim()
        : current.profile?.contactPreferences || 'Verified campus connections';
    const cleanNotifPrefs =
      notificationPrefs && typeof notificationPrefs === 'object'
        ? {
            connections: Boolean(notificationPrefs.connections),
            messages: Boolean(notificationPrefs.messages),
            rooms: Boolean(notificationPrefs.rooms),
            meetings: Boolean(notificationPrefs.meetings),
            deadlines: Boolean(notificationPrefs.deadlines),
          }
        : current.profile?.notificationPrefs || {
            connections: true,
            messages: true,
            rooms: true,
            meetings: true,
            deadlines: true,
          };

    const [updated] = await db
      .insert(studentProfiles)
      .values({
        userId: current.id,
        fullName: cleanFullName,
        collegeName: cleanCollege,
        branch: cleanBranch,
        academicYear: cleanYear,
        prnNumber: current.profile?.prnNumber || '',
        aboutMe: cleanAboutMe,
        skills: cleanSkills,
        interests: cleanInterests,
        projects: cleanProjects,
        achievements: cleanAchievements,
        githubUrl: cleanGithub,
        linkedinUrl: cleanLinkedin,
        portfolioUrl: cleanPortfolio,
        websiteUrl: cleanWebsite,
        contactPreferences: cleanContact,
        notificationPrefs: cleanNotifPrefs,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: studentProfiles.userId,
        set: {
          fullName: cleanFullName,
          collegeName: cleanCollege,
          branch: cleanBranch,
          academicYear: cleanYear,
          aboutMe: cleanAboutMe,
          skills: cleanSkills,
          interests: cleanInterests,
          projects: cleanProjects,
          achievements: cleanAchievements,
          githubUrl: cleanGithub,
          linkedinUrl: cleanLinkedin,
          portfolioUrl: cleanPortfolio,
          websiteUrl: cleanWebsite,
          contactPreferences: cleanContact,
          notificationPrefs: cleanNotifPrefs,
          updatedAt: new Date(),
        },
      })
      .returning();

    return res.json({ profile: updated });
  } catch (error) {
    console.error('Update profile failed:', error);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

profileFeedRouter.post(
  '/profile/avatar',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('avatar'),
  async (req: AuthRequest, res) => {
    try {
      const file = req.file;
      if (!file || !isAllowedImage(file.mimetype)) {
        return res.status(400).json({ error: 'Please upload a JPG, PNG, or WEBP image.' });
      }
      const fileRec = await storeFileRecord({
        ownerId: req.currentUser!.id,
        file,
        category: 'avatar',
        visibility: 'public_verified',
      });
      const current = req.currentUser!;
      const [updated] = await db
        .insert(studentProfiles)
        .values({
          userId: current.id,
          fullName: current.profile?.fullName || current.email.split('@')[0],
          collegeName: current.profile?.collegeName || '',
          branch: current.profile?.branch || '',
          academicYear: current.profile?.academicYear || 'Second Year',
          prnNumber: current.profile?.prnNumber || '',
          avatarFileId: fileRec.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: studentProfiles.userId,
          set: { avatarFileId: fileRec.id, updatedAt: new Date() },
        })
        .returning();
      return res.json({ avatarFileId: fileRec.id, profile: updated });
    } catch (error) {
      console.error('Avatar upload failed:', error);
      return res.status(500).json({ error: 'Failed to upload profile picture.' });
    }
  }
);

// Public Verified Student Profile (PRN strictly hidden)
profileFeedRouter.get('/students/:id', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'Invalid student ID.' });
    }
    const [targetUser] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!targetUser || (targetUser.verificationStatus !== 'approved' && req.currentUser!.role !== 'admin')) {
      return res.status(404).json({ error: 'Verified student not found.' });
    }
    const [targetProfile] = await db
      .select()
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, targetId))
      .limit(1);

    const [certs, studentPosts, followerRows, followingRows, clubRows, connRows] = await Promise.all([
      db.select().from(certificates).where(eq(certificates.userId, targetId)).orderBy(desc(certificates.createdAt)),
      db.select().from(posts).where(eq(posts.authorId, targetId)).orderBy(desc(posts.createdAt)),
      db.select().from(followers).where(eq(followers.followingId, targetId)),
      db.select().from(followers).where(eq(followers.followerId, targetId)),
      db
        .select({ clubId: clubMemberships.clubId, name: clubRooms.name })
        .from(clubMemberships)
        .innerJoin(clubRooms, eq(clubMemberships.clubId, clubRooms.id))
        .where(and(eq(clubMemberships.userId, targetId), eq(clubMemberships.status, 'approved'))),
      db
        .select()
        .from(connections)
        .where(
          or(
            and(eq(connections.requesterId, req.currentUser!.id), eq(connections.recipientId, targetId)),
            and(eq(connections.requesterId, targetId), eq(connections.recipientId, req.currentUser!.id))
          )
        )
        .limit(1),
    ]);

    const onlineSet = new Set(wsHub.getOnlineUserIds());
    const student = formatPublicStudent(targetUser, targetProfile ?? null, onlineSet);

    return res.json({
      student,
      certificates: certs,
      posts: studentPosts,
      clubs: clubRows,
      followersCount: followerRows.length,
      followingCount: followingRows.length,
      isFollowing: followerRows.some((f) => f.followerId === req.currentUser!.id),
      connection: connRows[0] ?? null,
    });
  } catch (error) {
    console.error('Get student profile failed:', error);
    return res.status(500).json({ error: 'Failed to load student profile.' });
  }
});

// Certificates Upload & Delete
profileFeedRouter.post(
  '/certificates',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const { title, issuingOrg, issueDate, description } = req.body;
      const file = req.file;
      if (!title?.trim() || !issuingOrg?.trim() || !issueDate?.trim()) {
        return res.status(400).json({ error: 'Title, issuing organization, and issue date are required.' });
      }
      if (!file || !isAllowedDocumentOrImage(file.mimetype)) {
        return res.status(400).json({ error: 'Certificate must be PDF, JPG, PNG, or WEBP.' });
      }
      const fileRec = await storeFileRecord({
        ownerId: req.currentUser!.id,
        file,
        category: 'certificate',
        visibility: 'public_verified',
      });
      const [cert] = await db
        .insert(certificates)
        .values({
          userId: req.currentUser!.id,
          title: String(title).trim(),
          issuingOrg: String(issuingOrg).trim(),
          issueDate: String(issueDate).trim(),
          description: String(description || '').trim(),
          fileId: fileRec.id,
        })
        .returning();

      return res.status(201).json({ certificate: cert });
    } catch (error) {
      console.error('Certificate upload failed:', error);
      return res.status(500).json({ error: 'Failed to upload certificate.' });
    }
  }
);

profileFeedRouter.delete('/certificates/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const certId = Number(req.params.id);
    const [existing] = await db.select().from(certificates).where(eq(certificates.id, certId)).limit(1);
    if (!existing) return res.status(404).json({ error: 'Certificate not found.' });
    if (existing.userId !== req.currentUser!.id && req.currentUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to remove this certificate.' });
    }
    await db.delete(certificates).where(eq(certificates.id, certId));
    return res.json({ deleted: true });
  } catch (error) {
    console.error('Certificate delete failed:', error);
    return res.status(500).json({ error: 'Failed to remove certificate.' });
  }
});

// Community Feed Posts
profileFeedRouter.get('/posts', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const postRows = await db.select().from(posts).orderBy(desc(posts.createdAt)).limit(60);
    const postIds = postRows.map((p) => p.id);

    const [likesRows, savesRows, commentRows, certRows] = await Promise.all([
      postIds.length ? db.select().from(postLikes).where(inArray(postLikes.postId, postIds)) : [],
      postIds.length ? db.select().from(savedPosts).where(inArray(savedPosts.postId, postIds)) : [],
      postIds.length
        ? db.select().from(comments).where(inArray(comments.postId, postIds)).orderBy(comments.createdAt)
        : [],
      db.select().from(certificates),
    ]);

    const userIds = [
      ...postRows.map((p) => p.authorId),
      ...commentRows.map((c) => c.authorId),
    ];
    const summaryMap = await getStudentSummaryMap(userIds);
    const certMap = new Map(certRows.map((c) => [c.id, c]));

    const myFollows = await db
      .select()
      .from(followers)
      .where(eq(followers.followerId, req.currentUser!.id));
    const followingSet = new Set(myFollows.map((f) => f.followingId));

    const enriched = postRows
      .filter((p) => {
        if (filter === 'saved') {
          return savesRows.some((s) => s.postId === p.id && s.userId === req.currentUser!.id);
        }
        if (filter === 'following') {
          return followingSet.has(p.authorId) || p.authorId === req.currentUser!.id;
        }
        if (filter !== 'all') {
          return p.postType === filter;
        }
        return true;
      })
      .map((p) => {
        const likes = likesRows.filter((l) => l.postId === p.id);
        const postComments = commentRows
          .filter((c) => c.postId === p.id)
          .map((c) => ({
            ...c,
            author: summaryMap.get(c.authorId) || null,
          }));
        return {
          ...p,
          author: summaryMap.get(p.authorId) || null,
          certificate: p.certificateId ? certMap.get(p.certificateId) || null : null,
          likesCount: likes.length,
          likedByMe: likes.some((l) => l.userId === req.currentUser!.id),
          savedByMe: savesRows.some((s) => s.postId === p.id && s.userId === req.currentUser!.id),
          comments: postComments,
        };
      });

    return res.json({ posts: enriched });
  } catch (error) {
    console.error('Fetch posts failed:', error);
    return res.status(500).json({ error: 'Failed to load community feed.' });
  }
});

profileFeedRouter.post(
  '/posts',
  requireAuth,
  requireVerifiedStudent,
  uploadMiddleware.single('media'),
  async (req: AuthRequest, res) => {
    try {
      const { content, postType, githubLink, linkedinLink, certificateId } = req.body;
      if (!content?.trim()) {
        return res.status(400).json({ error: 'Post content cannot be empty.' });
      }
      let mediaFileId: number | null = null;
      if (req.file) {
        if (!isAllowedDocumentOrImage(req.file.mimetype)) {
          return res.status(400).json({ error: 'Unsupported media file type.' });
        }
        const rec = await storeFileRecord({
          ownerId: req.currentUser!.id,
          file: req.file,
          category: 'post_media',
          visibility: 'public_verified',
        });
        mediaFileId = rec.id;
      }

      const [created] = await db
        .insert(posts)
        .values({
          authorId: req.currentUser!.id,
          postType: ['update', 'project', 'certificate', 'achievement'].includes(postType)
            ? postType
            : 'update',
          content: String(content).trim(),
          mediaFileId,
          githubLink: sanitizeExternalUrl(githubLink) || null,
          linkedinLink: sanitizeExternalUrl(linkedinLink) || null,
          certificateId: certificateId ? Number(certificateId) : null,
        })
        .returning();

      return res.status(201).json({ post: created });
    } catch (error) {
      console.error('Create post failed:', error);
      return res.status(500).json({ error: 'Failed to publish post.' });
    }
  }
);

profileFeedRouter.post('/posts/:id/like', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const existing = await db
      .select()
      .from(postLikes)
      .where(and(eq(postLikes.postId, postId), eq(postLikes.userId, req.currentUser!.id)))
      .limit(1);
    if (existing[0]) {
      await db.delete(postLikes).where(eq(postLikes.id, existing[0].id));
      return res.json({ liked: false });
    }
    await db.insert(postLikes).values({ postId, userId: req.currentUser!.id });
    return res.json({ liked: true });
  } catch (error) {
    console.error('Like toggle failed:', error);
    return res.status(500).json({ error: 'Failed to toggle like.' });
  }
});

profileFeedRouter.post('/posts/:id/save', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const existing = await db
      .select()
      .from(savedPosts)
      .where(and(eq(savedPosts.postId, postId), eq(savedPosts.userId, req.currentUser!.id)))
      .limit(1);
    if (existing[0]) {
      await db.delete(savedPosts).where(eq(savedPosts.id, existing[0].id));
      return res.json({ saved: false });
    }
    await db.insert(savedPosts).values({ postId, userId: req.currentUser!.id });
    return res.json({ saved: true });
  } catch (error) {
    console.error('Save toggle failed:', error);
    return res.status(500).json({ error: 'Failed to save post.' });
  }
});

profileFeedRouter.post('/posts/:id/share', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const [post] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const [updated] = await db
      .update(posts)
      .set({ sharesCount: post.sharesCount + 1 })
      .where(eq(posts.id, postId))
      .returning();
    return res.json({ sharesCount: updated.sharesCount });
  } catch (error) {
    console.error('Share post failed:', error);
    return res.status(500).json({ error: 'Failed to share post.' });
  }
});

profileFeedRouter.post('/posts/:id/comments', requireAuth, requireVerifiedStudent, async (req: AuthRequest, res) => {
  try {
    const postId = Number(req.params.id);
    const { content } = req.body;
    if (!content?.trim()) {
      return res.status(400).json({ error: 'Comment cannot be empty.' });
    }
    const [created] = await db
      .insert(comments)
      .values({
        postId,
        authorId: req.currentUser!.id,
        content: String(content).trim(),
      })
      .returning();
    const map = await getStudentSummaryMap([req.currentUser!.id]);
    return res.status(201).json({
      comment: { ...created, author: map.get(req.currentUser!.id) || null },
    });
  } catch (error) {
    console.error('Create comment failed:', error);
    return res.status(500).json({ error: 'Failed to post comment.' });
  }
});
