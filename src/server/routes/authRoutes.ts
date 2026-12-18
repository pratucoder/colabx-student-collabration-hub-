import crypto from 'node:crypto';
import { Router } from 'express';
import { desc, eq, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { appSettings, studentProfiles, studentVerifications, users } from '../../db/schema.ts';
import {
  authenticateBearerToken,
  PLATFORM_ADMIN_EMAILS,
  requireAuth,
  type AuthRequest,
} from '../authMiddleware.ts';
import { isAllowedDocumentOrImage, storeFileRecord, uploadMiddleware } from '../helpers.ts';
import { hashPassword, rateLimit, signSessionToken, verifyPassword } from '../security.ts';

export const authRouter = Router();

const authLimiter = rateLimit(30, 60 * 1000);

async function buildAuthSnapshot(userId: number) {
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) return null;
  const [profile] = await db
    .select()
    .from(studentProfiles)
    .where(eq(studentProfiles.userId, userId))
    .limit(1);
  const [latestVerification] = await db
    .select()
    .from(studentVerifications)
    .where(eq(studentVerifications.userId, userId))
    .orderBy(desc(studentVerifications.createdAt))
    .limit(1);

  return {
    user: {
      id: userRow.id,
      uid: userRow.uid,
      email: userRow.email,
      role: userRow.role,
      verificationStatus: userRow.verificationStatus,
      isSuspended: userRow.isSuspended,
      isClubLeaderVerified: userRow.isClubLeaderVerified,
      isGlobalClubLeader: userRow.isGlobalClubLeader,
      canCreateClub: userRow.canCreateClub || userRow.role === 'admin' || userRow.isGlobalClubLeader,
      canCreateTeam: userRow.canCreateTeam || userRow.role === 'admin' || userRow.isGlobalClubLeader,
      createdAt: userRow.createdAt,
    },
    profile: profile ?? null,
    latestVerification: latestVerification
      ? {
          id: latestVerification.id,
          submittedName: latestVerification.submittedName,
          submittedPrn: latestVerification.submittedPrn,
          submittedCollege: latestVerification.submittedCollege,
          submittedBranch: latestVerification.submittedBranch,
          submittedYear: latestVerification.submittedYear,
          status: latestVerification.status,
          statusMessage: latestVerification.statusMessage,
          rejectionReason: latestVerification.rejectionReason,
          createdAt: latestVerification.createdAt,
          reviewedAt: latestVerification.reviewedAt,
        }
      : null,
  };
}

// 1. Student Registration with mandatory fields + College ID upload
authRouter.post(
  '/register',
  authLimiter,
  uploadMiddleware.single('idCard'),
  async (req, res) => {
    try {
      const {
        fullName,
        email,
        collegeName,
        branch,
        academicYear,
        prnNumber,
        password,
        confirmPassword,
      } = req.body;

      const file = req.file;
      if (
        !fullName?.trim() ||
        !email?.trim() ||
        !collegeName?.trim() ||
        !branch?.trim() ||
        !academicYear?.trim() ||
        !prnNumber?.trim() ||
        !password ||
        !confirmPassword
      ) {
        return res.status(400).json({ error: 'All student registration fields are mandatory.' });
      }

      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Password and Confirm Password do not match.' });
      }
      if (String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      }
      if (!file) {
        return res.status(400).json({ error: 'Uploading your official College ID Card is required.' });
      }
      if (!isAllowedDocumentOrImage(file.mimetype)) {
        return res.status(400).json({ error: 'College ID Card must be JPG, PNG, WEBP, or PDF.' });
      }

      const normalizedEmail = String(email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        return res.status(400).json({ error: 'Please enter a valid college email address.' });
      }
      const normalizedPrn = String(prnNumber).trim();

      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existingByEmail[0]) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const existingByPrn = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.prnNumber, normalizedPrn))
        .limit(1);
      if (existingByPrn[0]) {
        return res.status(409).json({ error: 'This PRN number is already registered.' });
      }

      const passwordHash = hashPassword(String(password));
      const uid = `local_${crypto.randomUUID()}`;
      const isAdminEmail = PLATFORM_ADMIN_EMAILS.has(normalizedEmail);

      const [createdUser] = await db
        .insert(users)
        .values({
          uid,
          email: normalizedEmail,
          passwordHash,
          role: isAdminEmail ? 'admin' : 'student',
          verificationStatus: isAdminEmail ? 'approved' : 'pending',
          isClubLeaderVerified: isAdminEmail,
          canCreateClub: isAdminEmail,
          canCreateTeam: isAdminEmail,
        })
        .returning();

      const fileRec = await storeFileRecord({
        ownerId: createdUser.id,
        file,
        category: 'id_card',
        visibility: 'admin_only',
      });

      await db.insert(studentProfiles).values({
        userId: createdUser.id,
        fullName: String(fullName).trim(),
        collegeName: String(collegeName).trim(),
        branch: String(branch).trim(),
        academicYear: String(academicYear).trim(),
        prnNumber: normalizedPrn,
      });

      await db.insert(studentVerifications).values({
        userId: createdUser.id,
        submittedName: String(fullName).trim(),
        submittedPrn: normalizedPrn,
        submittedCollege: String(collegeName).trim(),
        submittedBranch: String(branch).trim(),
        submittedYear: String(academicYear).trim(),
        idCardFileId: fileRec.id,
        status: isAdminEmail ? 'approved' : 'pending',
        statusMessage: isAdminEmail
          ? 'Platform administrator verified.'
          : 'Your College ID card has been securely queued for manual administrator verification.',
      });

      const token = signSessionToken({
        userId: createdUser.id,
        uid: createdUser.uid,
        role: createdUser.role,
      });
      const snapshot = await buildAuthSnapshot(createdUser.id);
      return res.status(201).json({ token, ...snapshot });
    } catch (error) {
      console.error('Registration failed:', error);
      return res.status(500).json({ error: 'Registration failed. Please try again.' });
    }
  }
);

// 2. Email or PRN + Password Login
authRouter.post('/login', authLimiter, async (req, res) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier?.trim() || !password) {
      return res.status(400).json({ error: 'Email or PRN number and password are required.' });
    }
    const cleanId = String(identifier).trim();

    let userRow = (
      await db.select().from(users).where(eq(users.email, cleanId.toLowerCase())).limit(1)
    )[0];

    if (!userRow) {
      const [profileMatch] = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.prnNumber, cleanId))
        .limit(1);
      if (profileMatch) {
        userRow = (await db.select().from(users).where(eq(users.id, profileMatch.userId)).limit(1))[0];
      }
    }

    if (!userRow) {
      return res.status(401).json({ error: 'Invalid credentials. No account found for that email or PRN.' });
    }

    if (userRow.isSuspended) {
      return res.status(403).json({ error: 'This account has been suspended by an administrator.' });
    }

    if (!userRow.passwordHash) {
      return res.status(401).json({
        error: 'This account was created with Google Sign-In. Please click "Continue with Google" to sign in.',
      });
    }

    if (!verifyPassword(String(password), userRow.passwordHash)) {
      return res.status(401).json({ error: 'Invalid password. Please check your credentials and try again.' });
    }

    const token = signSessionToken({
      userId: userRow.id,
      uid: userRow.uid,
      role: userRow.role,
    });
    const snapshot = await buildAuthSnapshot(userRow.id);
    return res.json({ token, ...snapshot });
  } catch (error) {
    console.error('Login failed:', error);
    return res.status(500).json({ error: 'Sign in failed.' });
  }
});

// 3. Firebase Google Sign-In Sync
authRouter.post('/firebase-sync', authLimiter, async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Missing Firebase token.' });
    }
    const current = await authenticateBearerToken(token);
    if (!current) {
      return res.status(401).json({ error: 'Invalid Firebase token.' });
    }
    if (current.isSuspended) {
      return res.status(403).json({ error: 'Account suspended by administrator.' });
    }
    const snapshot = await buildAuthSnapshot(current.id);
    return res.json({
      ...snapshot,
      needsRegistration: current.role !== 'admin' && !snapshot?.profile,
    });
  } catch (error) {
    console.error('Firebase sync failed:', error);
    return res.status(500).json({ error: 'Failed to sync Google session.' });
  }
});

// 4. Complete Student Registration for Firebase Google Sign-In Users
authRouter.post(
  '/complete-registration',
  requireAuth,
  uploadMiddleware.single('idCard'),
  async (req: AuthRequest, res) => {
    try {
      const current = req.currentUser!;
      const { fullName, collegeName, branch, academicYear, prnNumber, password, confirmPassword } =
        req.body;
      const file = req.file;

      if (
        !fullName?.trim() ||
        !collegeName?.trim() ||
        !branch?.trim() ||
        !academicYear?.trim() ||
        !prnNumber?.trim()
      ) {
        return res.status(400).json({ error: 'All student registration fields are mandatory.' });
      }
      if (password || confirmPassword) {
        if (password !== confirmPassword) {
          return res.status(400).json({ error: 'Password and Confirm Password must match.' });
        }
        if (String(password).length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        }
      }
      if (!file) {
        return res.status(400).json({ error: 'College ID Card upload is required.' });
      }
      if (!isAllowedDocumentOrImage(file.mimetype)) {
        return res.status(400).json({ error: 'College ID Card must be JPG, PNG, WEBP, or PDF.' });
      }

      const normalizedPrn = String(prnNumber).trim();
      const [existingPrn] = await db
        .select()
        .from(studentProfiles)
        .where(eq(studentProfiles.prnNumber, normalizedPrn))
        .limit(1);
      if (existingPrn && existingPrn.userId !== current.id) {
        return res.status(409).json({ error: 'This PRN number is already registered.' });
      }

      if (password) {
        await db
          .update(users)
          .set({ passwordHash: hashPassword(String(password)) })
          .where(eq(users.id, current.id));
      }

      const fileRec = await storeFileRecord({
        ownerId: current.id,
        file,
        category: 'id_card',
        visibility: 'admin_only',
      });

      await db
        .insert(studentProfiles)
        .values({
          userId: current.id,
          fullName: String(fullName).trim(),
          collegeName: String(collegeName).trim(),
          branch: String(branch).trim(),
          academicYear: String(academicYear).trim(),
          prnNumber: normalizedPrn,
        })
        .onConflictDoUpdate({
          target: studentProfiles.userId,
          set: {
            fullName: String(fullName).trim(),
            collegeName: String(collegeName).trim(),
            branch: String(branch).trim(),
            academicYear: String(academicYear).trim(),
            prnNumber: normalizedPrn,
          },
        });

      await db.insert(studentVerifications).values({
        userId: current.id,
        submittedName: String(fullName).trim(),
        submittedPrn: normalizedPrn,
        submittedCollege: String(collegeName).trim(),
        submittedBranch: String(branch).trim(),
        submittedYear: String(academicYear).trim(),
        idCardFileId: fileRec.id,
        status: current.role === 'admin' ? 'approved' : 'pending',
        statusMessage: 'Your College ID card is queued for administrator review.',
      });

      const snapshot = await buildAuthSnapshot(current.id);
      return res.json(snapshot);
    } catch (error) {
      console.error('Complete registration failed:', error);
      return res.status(500).json({ error: 'Failed to submit student verification.' });
    }
  }
);

// 5. Resubmit Verification after Rejection
authRouter.post(
  '/resubmit-verification',
  requireAuth,
  uploadMiddleware.single('idCard'),
  async (req: AuthRequest, res) => {
    try {
      const current = req.currentUser!;
      const { fullName, collegeName, branch, academicYear, prnNumber } = req.body;
      const file = req.file;

      if (
        !fullName?.trim() ||
        !collegeName?.trim() ||
        !branch?.trim() ||
        !academicYear?.trim() ||
        !prnNumber?.trim()
      ) {
        return res.status(400).json({ error: 'All corrected student fields are required.' });
      }
      if (!file) {
        return res.status(400).json({ error: 'Please upload an updated College ID Card.' });
      }
      if (!isAllowedDocumentOrImage(file.mimetype)) {
        return res.status(400).json({ error: 'College ID Card must be JPG, PNG, WEBP, or PDF.' });
      }

      const fileRec = await storeFileRecord({
        ownerId: current.id,
        file,
        category: 'id_card',
        visibility: 'admin_only',
      });

      await db
        .update(users)
        .set({ verificationStatus: 'pending' })
        .where(eq(users.id, current.id));

      await db
        .update(studentProfiles)
        .set({
          fullName: String(fullName).trim(),
          collegeName: String(collegeName).trim(),
          branch: String(branch).trim(),
          academicYear: String(academicYear).trim(),
          prnNumber: String(prnNumber).trim(),
          updatedAt: new Date(),
        })
        .where(eq(studentProfiles.userId, current.id));

      await db.insert(studentVerifications).values({
        userId: current.id,
        submittedName: String(fullName).trim(),
        submittedPrn: String(prnNumber).trim(),
        submittedCollege: String(collegeName).trim(),
        submittedBranch: String(branch).trim(),
        submittedYear: String(academicYear).trim(),
        idCardFileId: fileRec.id,
        status: 'pending',
        statusMessage: 'Resubmitted for administrator review.',
      });

      const snapshot = await buildAuthSnapshot(current.id);
      return res.json(snapshot);
    } catch (error) {
      console.error('Resubmission failed:', error);
      return res.status(500).json({ error: 'Failed to resubmit verification.' });
    }
  }
);

// 6. Current User Snapshot
authRouter.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const snapshot = await buildAuthSnapshot(req.currentUser!.id);
    return res.json({
      ...snapshot,
      needsRegistration: req.currentUser!.role !== 'admin' && !snapshot?.profile,
    });
  } catch (error) {
    console.error('Get me failed:', error);
    return res.status(500).json({ error: 'Failed to fetch account details.' });
  }
});

// 7. Admin Passcode Status / Claim / Login (First-run preview usability + process.env override)
authRouter.get('/admin-setup-status', async (_req, res) => {
  try {
    const envConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim());
    const [claimed] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'admin_passcode_hash'))
      .limit(1);
    return res.json({
      envConfigured,
      isClaimed: envConfigured || Boolean(claimed),
    });
  } catch (error) {
    console.error('Admin setup status failed:', error);
    return res.status(500).json({ error: 'Failed to check admin setup status.' });
  }
});

authRouter.post('/admin-claim', authLimiter, async (req, res) => {
  try {
    if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim()) {
      return res.status(403).json({ error: 'Admin passcode is managed by environment secrets.' });
    }
    const { email, passcode } = req.body;
    if (!email?.trim() || !passcode || String(passcode).length < 8) {
      return res.status(400).json({ error: 'Admin email and a passcode of at least 8 characters are required.' });
    }

    const [existingClaim] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'admin_passcode_hash'))
      .limit(1);
    if (existingClaim) {
      return res.status(409).json({ error: 'Admin passcode has already been claimed. Please sign in.' });
    }

    const passcodeHash = hashPassword(String(passcode));
    await db
      .insert(appSettings)
      .values({ key: 'admin_passcode_hash', value: passcodeHash })
      .onConflictDoNothing();

    const cleanEmail = String(email).trim().toLowerCase();
    let [adminUser] = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
    if (!adminUser) {
      [adminUser] = await db
        .insert(users)
        .values({
          uid: `admin_${crypto.randomUUID()}`,
          email: cleanEmail,
          passwordHash: passcodeHash,
          role: 'admin',
          verificationStatus: 'approved',
          isClubLeaderVerified: true,
          canCreateClub: true,
          canCreateTeam: true,
        })
        .returning();
    } else {
      [adminUser] = await db
        .update(users)
        .set({
          role: 'admin',
          verificationStatus: 'approved',
          isClubLeaderVerified: true,
          canCreateClub: true,
          canCreateTeam: true,
        })
        .where(eq(users.id, adminUser.id))
        .returning();
    }

    const token = signSessionToken({
      userId: adminUser.id,
      uid: adminUser.uid,
      role: 'admin',
    });
    const snapshot = await buildAuthSnapshot(adminUser.id);
    return res.status(201).json({ token, ...snapshot });
  } catch (error) {
    console.error('Admin claim failed:', error);
    return res.status(500).json({ error: 'Failed to claim admin access.' });
  }
});

authRouter.post('/admin-login', authLimiter, async (req, res) => {
  try {
    const { email, passcode } = req.body;
    if (!email?.trim() || !passcode) {
      return res.status(400).json({ error: 'Admin email and passcode are required.' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const envPass = process.env.ADMIN_PASSCODE?.trim();

    let valid = false;
    if (envPass) {
      valid = String(passcode) === envPass;
    } else {
      const [claimed] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, 'admin_passcode_hash'))
        .limit(1);
      if (claimed) {
        valid = verifyPassword(String(passcode), claimed.value);
      }
    }

    if (!valid) {
      return res.status(401).json({ error: 'Invalid administrator passcode.' });
    }

    let [adminUser] = await db
      .select()
      .from(users)
      .where(or(eq(users.email, cleanEmail), eq(users.role, 'admin')))
      .limit(1);

    if (!adminUser || adminUser.email !== cleanEmail) {
      const existingEmail = (
        await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1)
      )[0];
      if (existingEmail) {
        [adminUser] = await db
          .update(users)
          .set({
            role: 'admin',
            verificationStatus: 'approved',
            isClubLeaderVerified: true,
            canCreateClub: true,
            canCreateTeam: true,
          })
          .where(eq(users.id, existingEmail.id))
          .returning();
      } else {
        [adminUser] = await db
          .insert(users)
          .values({
            uid: `admin_${crypto.randomUUID()}`,
            email: cleanEmail,
            role: 'admin',
            verificationStatus: 'approved',
            isClubLeaderVerified: true,
            canCreateClub: true,
            canCreateTeam: true,
          })
          .returning();
      }
    }

    const token = signSessionToken({
      userId: adminUser.id,
      uid: adminUser.uid,
      role: 'admin',
    });
    const snapshot = await buildAuthSnapshot(adminUser.id);
    return res.json({ token, ...snapshot });
  } catch (error) {
    console.error('Admin login failed:', error);
    return res.status(500).json({ error: 'Admin authentication failed.' });
  }
});
