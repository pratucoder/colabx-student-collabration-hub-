import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  adminLogs,
  clubRooms,
  posts,
  reports,
  studentProfiles,
  studentVerifications,
  teamRooms,
  users,
} from '../../db/schema.ts';
import { requireAdmin, requireAuth, type AuthRequest } from '../authMiddleware.ts';
import { createNotification } from '../helpers.ts';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

async function logAdminAction(
  adminId: number,
  action: string,
  targetType: string,
  targetId: number,
  details: string
) {
  await db.insert(adminLogs).values({ adminId, action, targetType, targetId, details });
}

adminRouter.get('/stats', async (_req, res) => {
  try {
    const [allUsers, allVerifs, allClubs, allTeams, openReports] = await Promise.all([
      db.select().from(users),
      db.select().from(studentVerifications),
      db.select().from(clubRooms),
      db.select().from(teamRooms),
      db.select().from(reports).where(eq(reports.status, 'open')),
    ]);
    return res.json({
      totalStudents: allUsers.filter((u) => u.role !== 'admin').length,
      approvedStudents: allUsers.filter((u) => u.role !== 'admin' && u.verificationStatus === 'approved').length,
      pendingVerifications: allVerifs.filter((v) => v.status === 'pending').length,
      totalClubs: allClubs.length,
      activeTeams: allTeams.filter((t) => t.status === 'active').length,
      openReports: openReports.length,
    });
  } catch (error) {
    console.error('Admin stats failed:', error);
    return res.status(500).json({ error: 'Failed to load admin stats.' });
  }
});

// Student Verification Queue (only compares the 4 specified fields: Name, PRN, College, Branch)
adminRouter.get('/verifications', async (_req, res) => {
  try {
    const [verifs, allUsers] = await Promise.all([
      db.select().from(studentVerifications).orderBy(desc(studentVerifications.createdAt)),
      db.select().from(users),
    ]);
    const userById = new Map(allUsers.map((u) => [u.id, u]));

    return res.json({
      verifications: verifs.map((v) => ({
        id: v.id,
        userId: v.userId,
        email: userById.get(v.userId)?.email || '',
        submittedName: v.submittedName,
        submittedPrn: v.submittedPrn,
        submittedCollege: v.submittedCollege,
        submittedBranch: v.submittedBranch,
        idCardFileId: v.idCardFileId,
        status: v.status,
        statusMessage: v.statusMessage,
        rejectionReason: v.rejectionReason,
        createdAt: v.createdAt,
        reviewedAt: v.reviewedAt,
      })),
    });
  } catch (error) {
    console.error('Admin verifications failed:', error);
    return res.status(500).json({ error: 'Failed to load verification queue.' });
  }
});

adminRouter.post('/verifications/:id/decision', async (req: AuthRequest, res) => {
  try {
    const verifId = Number(req.params.id);
    const { decision, rejectionReason, statusMessage } = req.body;
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }

    const [verif] = await db
      .select()
      .from(studentVerifications)
      .where(eq(studentVerifications.id, verifId))
      .limit(1);
    if (!verif) return res.status(404).json({ error: 'Verification record not found.' });

    const finalMessage =
      typeof statusMessage === 'string' && statusMessage.trim()
        ? statusMessage.trim()
        : decision === 'approved'
        ? 'Verified against your College ID card.'
        : 'Verification declined. Please review the reason and resubmit corrected details.';

    await db
      .update(studentVerifications)
      .set({
        status: decision,
        rejectionReason: decision === 'rejected' ? String(rejectionReason || 'Details did not match College ID card.') : null,
        statusMessage: finalMessage,
        reviewedBy: req.currentUser!.id,
        reviewedAt: new Date(),
      })
      .where(eq(studentVerifications.id, verifId));

    await db
      .update(users)
      .set({ verificationStatus: decision })
      .where(eq(users.id, verif.userId));

    await createNotification({
      userId: verif.userId,
      type: 'verification_decision',
      title: decision === 'approved' ? 'College ID Approved' : 'College ID Verification Rejected',
      body:
        decision === 'approved'
          ? 'Your student identity is verified. Welcome to CampusConnect!'
          : `Reason: ${String(rejectionReason || 'Submitted details did not match your College ID.')}`,
      linkType: 'verification',
      linkId: verif.id,
    });

    await logAdminAction(
      req.currentUser!.id,
      `verification_${decision}`,
      'student_verification',
      verifId,
      `Student ${verif.submittedName} (${verif.submittedCollege}) marked ${decision}.`
    );

    return res.json({ ok: true, status: decision });
  } catch (error) {
    console.error('Admin verification decision failed:', error);
    return res.status(500).json({ error: 'Failed to process verification decision.' });
  }
});

// Manage Verified Students (Club Leader Authorization & Suspend/Restore)
adminRouter.get('/students', async (_req, res) => {
  try {
    const [allUsers, profiles] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(studentProfiles),
    ]);
    const profMap = new Map(profiles.map((p) => [p.userId, p]));

    return res.json({
      students: allUsers
        .filter((u) => u.role !== 'admin')
        .map((u) => {
          const p = profMap.get(u.id);
          return {
            id: u.id,
            email: u.email,
            verificationStatus: u.verificationStatus,
            isSuspended: u.isSuspended,
            isClubLeaderVerified: u.isClubLeaderVerified,
            isGlobalClubLeader: u.isGlobalClubLeader,
            canCreateClub: u.canCreateClub,
            canCreateTeam: u.canCreateTeam,
            fullName: p?.fullName || u.email,
            collegeName: p?.collegeName || '',
            branch: p?.branch || '',
            academicYear: p?.academicYear || '',
            prnNumber: p?.prnNumber || '',
            createdAt: u.createdAt,
          };
        }),
    });
  } catch (error) {
    console.error('Admin students failed:', error);
    return res.status(500).json({ error: 'Failed to load students.' });
  }
});

adminRouter.patch('/students/:id', async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.id);
    const { isSuspended, isClubLeaderVerified, isGlobalClubLeader, canCreateClub, canCreateTeam } = req.body;
    const updates: Partial<typeof users.$inferInsert> = {};
    if (typeof isSuspended === 'boolean') updates.isSuspended = isSuspended;
    if (typeof isClubLeaderVerified === 'boolean') updates.isClubLeaderVerified = isClubLeaderVerified;
    if (typeof canCreateClub === 'boolean') updates.canCreateClub = canCreateClub;
    if (typeof canCreateTeam === 'boolean') updates.canCreateTeam = canCreateTeam;

    if (isGlobalClubLeader === true) {
      // Strictly one Leader of All Clubs at a time
      await db.update(users).set({ isGlobalClubLeader: false });
      updates.isGlobalClubLeader = true;
      updates.isClubLeaderVerified = true;
      updates.canCreateClub = true;
      updates.canCreateTeam = true;
    } else if (isGlobalClubLeader === false) {
      updates.isGlobalClubLeader = false;
    }

    const [updated] = await db.update(users).set(updates).where(eq(users.id, targetId)).returning();
    if (!updated) return res.status(404).json({ error: 'Student not found.' });

    if (typeof isGlobalClubLeader === 'boolean') {
      await logAdminAction(
        req.currentUser!.id,
        isGlobalClubLeader ? 'appoint_global_club_leader' : 'revoke_global_club_leader',
        'user',
        targetId,
        `${isGlobalClubLeader ? 'Appointed' : 'Removed'} ${updated.email} as Overall Club Leader (all clubs governance; no private room entry).`
      );
      await createNotification({
        userId: targetId,
        type: 'global_club_leader_status',
        title: isGlobalClubLeader ? 'Appointed Leader of All Clubs' : 'Overall Club Leader Role Updated',
        body: isGlobalClubLeader
          ? 'You have been appointed as the Overall Club Leader to manage clubs and approve student creation access for Club & Team Rooms (private club rooms remain member-only).'
          : 'Your Overall Club Leader designation has been updated.',
      });
    }

    if (typeof isClubLeaderVerified === 'boolean' || typeof canCreateClub === 'boolean' || typeof canCreateTeam === 'boolean') {
      await logAdminAction(
        req.currentUser!.id,
        'update_room_permissions',
        'user',
        targetId,
        `Updated creation permissions for ${updated.email} (Club=${updated.canCreateClub}, Team=${updated.canCreateTeam}).`
      );
    }
    if (typeof isSuspended === 'boolean') {
      await logAdminAction(
        req.currentUser!.id,
        isSuspended ? 'suspend_account' : 'restore_account',
        'user',
        targetId,
        `${isSuspended ? 'Suspended' : 'Restored'} account ${updated.email}.`
      );
    }

    return res.json({ student: updated });
  } catch (error) {
    console.error('Admin update student failed:', error);
    return res.status(500).json({ error: 'Failed to update student account.' });
  }
});

// Club Governance (metadata only — omits private club room tags/messages)
adminRouter.get('/clubs', async (_req, res) => {
  try {
    const [clubs, profiles] = await Promise.all([
      db.select().from(clubRooms).orderBy(desc(clubRooms.createdAt)),
      db.select().from(studentProfiles),
    ]);
    const profMap = new Map(profiles.map((p) => [p.userId, p]));
    return res.json({
      clubs: clubs.map(({ tags: _hiddenTags, ...c }) => ({
        ...c,
        leaderName: profMap.get(c.leaderId)?.fullName || `User #${c.leaderId}`,
      })),
    });
  } catch (error) {
    console.error('Admin clubs failed:', error);
    return res.status(500).json({ error: 'Failed to load clubs.' });
  }
});

adminRouter.patch('/clubs/:id', async (req: AuthRequest, res) => {
  try {
    const clubId = Number(req.params.id);
    const { isOfficialApproved } = req.body;
    const [updated] = await db
      .update(clubRooms)
      .set({ isOfficialApproved: Boolean(isOfficialApproved) })
      .where(eq(clubRooms.id, clubId))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Club not found.' });
    await logAdminAction(
      req.currentUser!.id,
      updated.isOfficialApproved ? 'approve_club' : 'disable_club',
      'club',
      clubId,
      `Set official approval of "${updated.name}" to ${updated.isOfficialApproved}.`
    );
    return res.json({ club: updated });
  } catch (error) {
    console.error('Admin update club failed:', error);
    return res.status(500).json({ error: 'Failed to update club.' });
  }
});

// Reports & Content Moderation
adminRouter.get('/reports', async (_req, res) => {
  try {
    const [allReports, profiles] = await Promise.all([
      db.select().from(reports).orderBy(desc(reports.createdAt)),
      db.select().from(studentProfiles),
    ]);
    const profMap = new Map(profiles.map((p) => [p.userId, p]));
    return res.json({
      reports: allReports.map((r) => ({
        ...r,
        reporterName: profMap.get(r.reporterId)?.fullName || `User #${r.reporterId}`,
      })),
    });
  } catch (error) {
    console.error('Admin reports failed:', error);
    return res.status(500).json({ error: 'Failed to load reports.' });
  }
});

adminRouter.post('/reports/:id/resolve', async (req: AuthRequest, res) => {
  try {
    const reportId = Number(req.params.id);
    const { status, removeTargetPost } = req.body;
    if (!['resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: 'Status must be resolved or dismissed.' });
    }
    const [rep] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
    if (!rep) return res.status(404).json({ error: 'Report not found.' });

    if (removeTargetPost && rep.targetType === 'post') {
      await db.delete(posts).where(eq(posts.id, rep.targetId));
    }

    const [updated] = await db
      .update(reports)
      .set({ status })
      .where(eq(reports.id, reportId))
      .returning();

    await logAdminAction(
      req.currentUser!.id,
      `report_${status}`,
      rep.targetType,
      rep.targetId,
      `Marked report #${reportId} as ${status}${removeTargetPost ? ' and removed reported post' : ''}.`
    );
    return res.json({ report: updated });
  } catch (error) {
    console.error('Resolve report failed:', error);
    return res.status(500).json({ error: 'Failed to resolve report.' });
  }
});

// Audit Logs
adminRouter.get('/logs', async (_req, res) => {
  try {
    const [logs, allUsers] = await Promise.all([
      db.select().from(adminLogs).orderBy(desc(adminLogs.createdAt)).limit(100),
      db.select().from(users),
    ]);
    const userById = new Map(allUsers.map((u) => [u.id, u.email]));
    return res.json({
      logs: logs.map((l) => ({
        ...l,
        adminEmail: userById.get(l.adminId) || `Admin #${l.adminId}`,
      })),
    });
  } catch (error) {
    console.error('Admin logs failed:', error);
    return res.status(500).json({ error: 'Failed to load admin audit logs.' });
  }
});
