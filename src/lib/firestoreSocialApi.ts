import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, firestoreDb, handleFirestoreError, OperationType } from './firebase.ts';
import {
  createFirestoreNotification,
  defaultNotificationPrefs,
  ensureAuthSessionDocs,
  loadAllVisibleUsers,
  newDocId,
  parseTags,
  registerEntityId,
  registerFileKey,
  resolveDocIdByNumeric,
  safeUrl,
  sortPairKey,
  tsToIso,
  uidToNumericId,
  uploadBinaryFile,
} from './firestoreCore.ts';
import type {
  CertificateItem,
  ChatMessage,
  FeedPost,
  MeetingItem,
  NotificationItem,
  PublicStudent,
} from '../types/campus.ts';

function parseBody(body: BodyInit | null | undefined): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

export async function handleSocialApi(
  pathname: string,
  searchParams: URLSearchParams,
  method: string,
  options: RequestInit
): Promise<{ handled: boolean; data?: unknown }> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) {
    if (pathname.startsWith('/api/')) {
      return { handled: false };
    }
  }
  const uid = fbUser!.uid;
  const body = options.body instanceof FormData ? null : parseBody(options.body);

  // GET /api/profile/me
  if (pathname === '/api/profile/me' && method === 'GET') {
    const snap = await ensureAuthSessionDocs();
    const certsSnap = await getDocs(
      query(collection(firestoreDb, 'certificates'), where('ownerId', '==', uid), limit(50))
    );
    const certificates: CertificateItem[] = certsSnap.docs.map((d) => {
      const c = d.data() as Record<string, unknown>;
      return {
        id: registerEntityId('certificates', d.id),
        userId: uidToNumericId(uid),
        title: String(c.title || ''),
        issuingOrg: String(c.issuingOrg || ''),
        issueDate: String(c.issueDate || ''),
        description: String(c.description || ''),
        fileId: registerFileKey(String(c.fileId || '')) || 0,
        createdAt: tsToIso(c.createdAt),
      };
    });
    return {
      handled: true,
      data: { profile: snap?.profile || null, certificates },
    };
  }

  // PUT /api/profile/me
  if (pathname === '/api/profile/me' && method === 'PUT') {
    const userRef = doc(firestoreDb, 'users', uid);
    const existing = await getDoc(userRef);
    if (!existing.exists()) throw new Error('Profile not found.');
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof body?.fullName === 'string' && body.fullName.trim()) patch.fullName = body.fullName.trim().slice(0, 120);
    if (typeof body?.collegeName === 'string' && body.collegeName.trim()) patch.collegeName = body.collegeName.trim().slice(0, 160);
    if (typeof body?.branch === 'string' && body.branch.trim()) patch.branch = body.branch.trim().slice(0, 120);
    if (typeof body?.academicYear === 'string' && body.academicYear.trim()) patch.academicYear = body.academicYear.trim().slice(0, 60);
    if (typeof body?.aboutMe === 'string') patch.aboutMe = body.aboutMe.trim().slice(0, 2000);
    if (body?.skills !== undefined) patch.skills = parseTags(body.skills).slice(0, 40);
    if (body?.interests !== undefined) patch.interests = parseTags(body.interests).slice(0, 40);
    if (body?.achievements !== undefined) {
      const arr = Array.isArray(body.achievements)
        ? body.achievements.map((x) => String(x).trim()).filter(Boolean).slice(0, 40)
        : [];
      patch.achievements = arr;
    }
    if (Array.isArray(body?.projects)) {
      patch.projects = body.projects
        .slice(0, 25)
        .map((p: Record<string, unknown>) => ({
          title: String(p.title || '').trim().slice(0, 120),
          description: String(p.description || '').trim().slice(0, 500),
          url: safeUrl(p.url),
        }))
        .filter((p) => p.title);
    }
    if (typeof body?.githubUrl === 'string') patch.githubUrl = safeUrl(body.githubUrl).slice(0, 500);
    if (typeof body?.linkedinUrl === 'string') patch.linkedinUrl = safeUrl(body.linkedinUrl).slice(0, 500);
    if (typeof body?.portfolioUrl === 'string') patch.portfolioUrl = safeUrl(body.portfolioUrl).slice(0, 500);
    if (typeof body?.websiteUrl === 'string') patch.websiteUrl = safeUrl(body.websiteUrl).slice(0, 500);
    if (typeof body?.contactPreferences === 'string') {
      patch.contactPreferences = body.contactPreferences.trim().slice(0, 200);
    }
    try {
      await updateDoc(userRef, patch);
      if (body?.notificationPrefs && typeof body.notificationPrefs === 'object') {
        const privRef = doc(firestoreDb, 'users', uid, 'private', 'account');
        const privSnap = await getDoc(privRef);
        const prefs = body.notificationPrefs as Record<string, unknown>;
        const cleanPrefs = {
          connections: prefs.connections !== false,
          messages: prefs.messages !== false,
          rooms: prefs.rooms !== false,
          meetings: prefs.meetings !== false,
          deadlines: prefs.deadlines !== false,
        };
        if (privSnap.exists()) {
          await updateDoc(privRef, { notificationPrefs: cleanPrefs, updatedAt: serverTimestamp() });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
    const refreshed = await ensureAuthSessionDocs();
    return { handled: true, data: { profile: refreshed?.profile || null } };
  }

  // POST /api/profile/avatar (FormData)
  if (pathname === '/api/profile/avatar' && method === 'POST' && options.body instanceof FormData) {
    const file = options.body.get('avatar');
    if (!(file instanceof File)) throw new Error('Avatar image file is required.');
    const uploaded = await uploadBinaryFile(file, 'avatar', 'public_verified');
    await updateDoc(doc(firestoreDb, 'users', uid), {
      avatarFileId: uploaded.storageKey,
      updatedAt: serverTimestamp(),
    });
    return { handled: true, data: { avatarFileId: uploaded.numericFileId } };
  }

  // POST /api/certificates (FormData)
  if (pathname === '/api/certificates' && method === 'POST' && options.body instanceof FormData) {
    const fd = options.body;
    const file = fd.get('file');
    const title = String(fd.get('title') || '').trim().slice(0, 160);
    const issuingOrg = String(fd.get('issuingOrg') || '').trim().slice(0, 160);
    const issueDate = String(fd.get('issueDate') || '').trim().slice(0, 40);
    const description = String(fd.get('description') || '').trim().slice(0, 1000);
    if (!title || !issuingOrg || !issueDate || !(file instanceof File)) {
      throw new Error('Title, issuing organization, issue date, and file are required.');
    }
    const uploaded = await uploadBinaryFile(file, 'certificate', 'public_verified');
    const certId = newDocId('cert');
    await setDoc(doc(firestoreDb, 'certificates', certId), {
      ownerId: uid,
      title,
      issuingOrg,
      issueDate,
      description,
      fileId: uploaded.storageKey,
      visibility: 'verified',
      createdAt: serverTimestamp(),
    });
    return {
      handled: true,
      data: {
        certificate: {
          id: registerEntityId('certificates', certId),
          userId: uidToNumericId(uid),
          title,
          issuingOrg,
          issueDate,
          description,
          fileId: uploaded.numericFileId,
          createdAt: new Date().toISOString(),
        },
      },
    };
  }

  // DELETE /api/certificates/:id
  const certMatch = pathname.match(/^\/api\/certificates\/(\d+)$/);
  if (certMatch && method === 'DELETE') {
    const docId = await resolveDocIdByNumeric('certificates', Number(certMatch[1]));
    if (docId) {
      await deleteDoc(doc(firestoreDb, 'certificates', docId));
    }
    return { handled: true, data: { ok: true } };
  }

  // GET /api/dashboard
  if (pathname === '/api/dashboard' && method === 'GET') {
    const [usersMap, postsSnap, teamsSnap, meetingsSnap, connsSnap, notifsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'posts'), where('visibility', '==', 'verified'), limit(10))),
      getDocs(query(collection(firestoreDb, 'teamRooms'), where('visibility', '==', 'public'), limit(20))),
      getDocs(query(collection(firestoreDb, 'meetings'), where('visibility', '==', 'verified'), limit(15))),
      getDocs(query(collection(firestoreDb, 'connections'), where('participants', 'array-contains', uid), limit(50))),
      getDocs(query(collection(firestoreDb, 'notifications'), where('userId', '==', uid), limit(15))),
    ]);

    const connectedUids = new Set<string>();
    const pendingOrConnected = new Set<string>();
    for (const d of connsSnap.docs) {
      const c = d.data() as Record<string, unknown>;
      const other = c.requesterId === uid ? String(c.recipientId) : String(c.requesterId);
      pendingOrConnected.add(other);
      if (c.status === 'accepted') connectedUids.add(other);
    }

    const activeConnections: PublicStudent[] = [];
    const recommendedStudents: PublicStudent[] = [];
    for (const [id, entry] of usersMap.entries()) {
      if (id === uid) continue;
      if (connectedUids.has(id)) activeConnections.push(entry.public);
      else if (!pendingOrConnected.has(id) && entry.raw.verificationStatus === 'approved') {
        recommendedStudents.push(entry.public);
      }
    }

    const activeTeams = teamsSnap.docs
      .map((d) => {
        const t = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('teamRooms', d.id, Number(t.numericId)),
          teamName: String(t.teamName || ''),
          projectTitle: String(t.projectTitle || ''),
          endDate: String(t.endDate || ''),
          status: String(t.status || 'active'),
        };
      })
      .filter((t) => t.status === 'active')
      .slice(0, 6);

    const upcomingMeetings: MeetingItem[] = meetingsSnap.docs
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('meetings', d.id, Number(m.numericId)),
          scopeType: (m.scopeType as MeetingItem['scopeType']) || 'team',
          scopeId: uidToNumericId(String(m.scopeId || '')),
          title: String(m.title || ''),
          meetingSlug: String(m.meetingSlug || d.id),
          hostId: uidToNumericId(String(m.hostId || '')),
          scheduledFor: String(m.scheduledFor || ''),
          status: (m.status as MeetingItem['status']) || 'scheduled',
          createdAt: tsToIso(m.createdAt),
          host: usersMap.get(String(m.hostId))?.public || null,
        };
      })
      .filter((m) => m.status !== 'ended')
      .slice(0, 6);

    const recentPosts = postsSnap.docs
      .map((d) => {
        const p = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('posts', d.id, Number(p.numericId)),
          postType: String(p.postType || 'update'),
          content: String(p.content || ''),
          createdAt: tsToIso(p.createdAt),
          author: usersMap.get(String(p.authorId))?.public || null,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);

    const notifications: NotificationItem[] = notifsSnap.docs
      .map((d) => {
        const n = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('notifications', d.id),
          userId: uidToNumericId(uid),
          type: String(n.type || ''),
          title: String(n.title || ''),
          body: String(n.body || ''),
          linkType: n.linkType ? String(n.linkType) : null,
          linkId: n.linkId ? uidToNumericId(String(n.linkId)) : null,
          isRead: Boolean(n.isRead),
          createdAt: tsToIso(n.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 8);

    return {
      handled: true,
      data: {
        me: usersMap.get(uid)?.public || null,
        onlineCount: usersMap.size,
        activeConnections,
        recommendedStudents: recommendedStudents.slice(0, 6),
        activeTeams,
        upcomingMeetings,
        recentPosts,
        notifications,
      },
    };
  }

  // GET /api/students
  if (pathname === '/api/students' && method === 'GET') {
    const [usersMap, connsSnap, followsSnap, clubsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'connections'), where('participants', 'array-contains', uid), limit(100))),
      getDocs(query(collection(firestoreDb, 'followers'), where('followerId', '==', uid), limit(100))),
      getDocs(query(collection(firestoreDb, 'clubRooms'), where('visibility', '==', 'verified'), limit(30))),
    ]);

    const followingSet = new Set(followsSnap.docs.map((d) => String(d.data().followingId)));
    const connByOther = new Map<string, { status: 'sent' | 'incoming' | 'connected'; id: number }>();
    for (const d of connsSnap.docs) {
      const c = d.data() as Record<string, unknown>;
      const other = c.requesterId === uid ? String(c.recipientId) : String(c.requesterId);
      const cid = registerEntityId('connections', d.id);
      if (c.status === 'accepted') connByOther.set(other, { status: 'connected', id: cid });
      else if (c.status === 'pending') {
        connByOther.set(other, {
          status: c.requesterId === uid ? 'sent' : 'incoming',
          id: cid,
        });
      }
    }

    const qText = (searchParams.get('q') || '').trim().toLowerCase();
    const college = (searchParams.get('college') || '').trim().toLowerCase();
    const branch = (searchParams.get('branch') || '').trim().toLowerCase();
    const year = (searchParams.get('year') || '').trim().toLowerCase();
    const skill = (searchParams.get('skill') || '').trim().toLowerCase();
    const clubNames = new Map(clubsSnap.docs.map((d) => [String(d.data().leaderId), String(d.data().name)]));

    const students = Array.from(usersMap.entries())
      .filter(([id]) => id !== uid)
      .map(([id, entry]) => {
        const pub = entry.public;
        const cInfo = connByOther.get(id);
        return {
          ...pub,
          clubs: clubNames.has(id) ? [clubNames.get(id)!] : [],
          isFollowing: followingSet.has(id),
          connectionStatus: cInfo?.status || 'none',
          connectionId: cInfo?.id || null,
        };
      })
      .filter((s) => {
        if (college && !s.collegeName.toLowerCase().includes(college)) return false;
        if (branch && !s.branch.toLowerCase().includes(branch)) return false;
        if (year && !s.academicYear.toLowerCase().includes(year)) return false;
        if (skill && !s.skills.some((k) => k.toLowerCase().includes(skill))) return false;
        if (qText) {
          const hay = `${s.fullName} ${s.collegeName} ${s.branch} ${s.skills.join(' ')} ${s.interests.join(' ')}`.toLowerCase();
          if (!hay.includes(qText)) return false;
        }
        return true;
      });

    return { handled: true, data: { students } };
  }

  // GET /api/students/:id
  const studentMatch = pathname.match(/^\/api\/students\/(\d+)$/);
  if (studentMatch && method === 'GET') {
    const targetNum = Number(studentMatch[1]);
    const targetUid = await resolveDocIdByNumeric('users', targetNum);
    if (!targetUid) throw new Error('Student not found.');
    const [usersMap, postsSnap, certsSnap, followsInSnap, followsOutSnap, myFollowSnap, myConnSnap] =
      await Promise.all([
        loadAllVisibleUsers(),
        getDocs(query(collection(firestoreDb, 'posts'), where('authorId', '==', targetUid), limit(30))),
        getDocs(query(collection(firestoreDb, 'certificates'), where('ownerId', '==', targetUid), limit(30))),
        getDocs(query(collection(firestoreDb, 'followers'), where('followingId', '==', targetUid), limit(100))),
        getDocs(query(collection(firestoreDb, 'followers'), where('followerId', '==', targetUid), limit(100))),
        getDoc(doc(firestoreDb, 'followers', `${uid}_${targetUid}`)),
        getDoc(doc(firestoreDb, 'connections', sortPairKey(uid, targetUid))),
      ]);
    const target = usersMap.get(targetUid);
    if (!target) throw new Error('Student profile is not accessible.');
    const connData = myConnSnap.exists() ? (myConnSnap.data() as Record<string, unknown>) : null;
    let connectionStatus: 'none' | 'sent' | 'incoming' | 'connected' = 'none';
    if (connData?.status === 'accepted') connectionStatus = 'connected';
    else if (connData?.status === 'pending') {
      connectionStatus = connData.requesterId === uid ? 'sent' : 'incoming';
    }
    return {
      handled: true,
      data: {
        student: {
          ...target.public,
          isFollowing: myFollowSnap.exists(),
          connectionStatus,
          connectionId: connData ? registerEntityId('connections', myConnSnap.id) : null,
        },
        clubs: [],
        isFollowing: myFollowSnap.exists(),
        followersCount: followsInSnap.size,
        followingCount: followsOutSnap.size,
        certificates: certsSnap.docs.map((d) => {
          const c = d.data() as Record<string, unknown>;
          return {
            id: registerEntityId('certificates', d.id),
            userId: targetNum,
            title: String(c.title || ''),
            issuingOrg: String(c.issuingOrg || ''),
            issueDate: String(c.issueDate || ''),
            description: String(c.description || ''),
            fileId: registerFileKey(String(c.fileId || '')) || 0,
            createdAt: tsToIso(c.createdAt),
          };
        }),
        posts: postsSnap.docs.map((d) => {
          const p = d.data() as Record<string, unknown>;
          return {
            id: registerEntityId('posts', d.id, Number(p.numericId)),
            authorId: targetNum,
            postType: String(p.postType || 'update'),
            content: String(p.content || ''),
            githubLink: p.githubLink ? String(p.githubLink) : null,
            linkedinLink: p.linkedinLink ? String(p.linkedinLink) : null,
            createdAt: tsToIso(p.createdAt),
          };
        }),
      },
    };
  }

  // GET /api/connections
  if (pathname === '/api/connections' && method === 'GET') {
    const [usersMap, connsSnap, followersSnap, followingSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'connections'), where('participants', 'array-contains', uid), limit(100))),
      getDocs(query(collection(firestoreDb, 'followers'), where('followingId', '==', uid), limit(100))),
      getDocs(query(collection(firestoreDb, 'followers'), where('followerId', '==', uid), limit(100))),
    ]);

    const accepted: { connectionId: number; student: PublicStudent }[] = [];
    const incoming: { connectionId: number; student: PublicStudent; createdAt: string }[] = [];
    const sent: { connectionId: number; student: PublicStudent; createdAt: string }[] = [];

    for (const d of connsSnap.docs) {
      const c = d.data() as Record<string, unknown>;
      const otherUid = c.requesterId === uid ? String(c.recipientId) : String(c.requesterId);
      const student = usersMap.get(otherUid)?.public;
      if (!student) continue;
      const cid = registerEntityId('connections', d.id);
      if (c.status === 'accepted') accepted.push({ connectionId: cid, student });
      else if (c.status === 'pending' && c.recipientId === uid) {
        incoming.push({ connectionId: cid, student, createdAt: tsToIso(c.createdAt) });
      } else if (c.status === 'pending' && c.requesterId === uid) {
        sent.push({ connectionId: cid, student, createdAt: tsToIso(c.createdAt) });
      }
    }

    const followers = followersSnap.docs
      .map((d) => usersMap.get(String(d.data().followerId))?.public)
      .filter((x): x is PublicStudent => Boolean(x));
    const following = followingSnap.docs
      .map((d) => usersMap.get(String(d.data().followingId))?.public)
      .filter((x): x is PublicStudent => Boolean(x));

    return { handled: true, data: { accepted, incoming, sent, followers, following } };
  }

  // POST /api/connections/request
  if (pathname === '/api/connections/request' && method === 'POST') {
    const recipientNum = Number(body?.recipientId);
    const recipientUid = await resolveDocIdByNumeric('users', recipientNum);
    if (!recipientUid || recipientUid === uid) throw new Error('Invalid recipient.');
    const connId = sortPairKey(uid, recipientUid);
    const ref = doc(firestoreDb, 'connections', connId);
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        requesterId: uid,
        recipientId: recipientUid,
        participants: [uid, recipientUid].sort(),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await createFirestoreNotification({
        userId: recipientUid,
        type: 'connection_request',
        title: 'New connection request',
        body: `${fbUser?.displayName || 'A verified student'} sent you a connection request.`,
        linkType: 'connections',
      });
    }
    return { handled: true, data: { connectionId: registerEntityId('connections', connId) } };
  }

  // POST /api/connections/:id/respond
  const connRespMatch = pathname.match(/^\/api\/connections\/(\d+)\/respond$/);
  if (connRespMatch && method === 'POST') {
    const connId = await resolveDocIdByNumeric('connections', Number(connRespMatch[1]));
    if (!connId) throw new Error('Connection request not found.');
    const action = body?.action === 'accept' ? 'accepted' : 'rejected';
    await updateDoc(doc(firestoreDb, 'connections', connId), {
      status: action,
      updatedAt: serverTimestamp(),
    });
    return { handled: true, data: { status: action } };
  }

  // POST /api/follow/:userId
  const followMatch = pathname.match(/^\/api\/follow\/(\d+)$/);
  if (followMatch && method === 'POST') {
    const targetUid = await resolveDocIdByNumeric('users', Number(followMatch[1]));
    if (!targetUid || targetUid === uid) throw new Error('Invalid user.');
    const fId = `${uid}_${targetUid}`;
    const ref = doc(firestoreDb, 'followers', fId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
      return { handled: true, data: { following: false } };
    }
    await setDoc(ref, {
      followerId: uid,
      followingId: targetUid,
      visibility: 'verified',
      createdAt: serverTimestamp(),
    });
    return { handled: true, data: { following: true } };
  }

  // GET /api/dm/:partnerId
  const dmMatch = pathname.match(/^\/api\/dm\/(\d+)$/);
  if (dmMatch && method === 'GET') {
    const partnerUid = await resolveDocIdByNumeric('users', Number(dmMatch[1]));
    if (!partnerUid) throw new Error('Student not found.');
    const pairKey = sortPairKey(uid, partnerUid);
    const [usersMap, msgsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'directMessages'), where('participants', 'array-contains', uid), limit(150))),
    ]);
    const messages: ChatMessage[] = msgsSnap.docs
      .filter((d) => String(d.data().pairKey) === pairKey)
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        const senderUid = String(m.senderId);
        return {
          id: registerEntityId('directMessages', d.id),
          scopeType: 'dm',
          scopeId: Number(dmMatch[1]),
          channelName: 'dm',
          senderId: uidToNumericId(senderUid),
          content: String(m.content || ''),
          replyToId: null,
          attachmentFileId: registerFileKey(typeof m.attachmentFileId === 'string' ? m.attachmentFileId : null),
          mentions: [],
          reactions: {},
          isAnnouncement: false,
          createdAt: tsToIso(m.createdAt),
          sender: usersMap.get(senderUid)?.public || null,
        };
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { handled: true, data: { messages, channelKey: `dm:${pairKey}` } };
  }

  // POST /api/dm/:partnerId
  if (dmMatch && method === 'POST') {
    const partnerUid = await resolveDocIdByNumeric('users', Number(dmMatch[1]));
    if (!partnerUid) throw new Error('Student not found.');
    const content = String(body?.content || '').trim().slice(0, 4000);
    if (!content) throw new Error('Message content is required.');
    const pairKey = sortPairKey(uid, partnerUid);
    const msgId = newDocId('dm');
    await setDoc(doc(firestoreDb, 'directMessages', msgId), {
      pairKey,
      senderId: uid,
      recipientId: partnerUid,
      participants: [uid, partnerUid].sort(),
      content,
      createdAt: serverTimestamp(),
    });
    const usersMap = await loadAllVisibleUsers();
    return {
      handled: true,
      data: {
        message: {
          id: registerEntityId('directMessages', msgId),
          scopeType: 'dm',
          scopeId: Number(dmMatch[1]),
          channelName: 'dm',
          senderId: uidToNumericId(uid),
          content,
          replyToId: null,
          attachmentFileId: null,
          mentions: [],
          reactions: {},
          isAnnouncement: false,
          createdAt: new Date().toISOString(),
          sender: usersMap.get(uid)?.public || null,
        },
      },
    };
  }

  // GET /api/posts
  if (pathname === '/api/posts' && method === 'GET') {
    const filter = (searchParams.get('filter') || 'all').toLowerCase();
    const [usersMap, postsSnap, likesSnap, savedSnap, commentsSnap, certsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'posts'), where('visibility', '==', 'verified'), limit(60))),
      getDocs(query(collection(firestoreDb, 'postLikes'), where('visibility', '==', 'verified'), limit(400))),
      getDocs(query(collection(firestoreDb, 'savedPosts'), where('userId', '==', uid), limit(150))),
      getDocs(query(collection(firestoreDb, 'comments'), where('visibility', '==', 'verified'), limit(300))),
      getDocs(query(collection(firestoreDb, 'certificates'), where('visibility', '==', 'verified'), limit(100))),
    ]);

    const likesByPost = new Map<string, Set<string>>();
    for (const d of likesSnap.docs) {
      const l = d.data();
      const pid = String(l.postId);
      if (!likesByPost.has(pid)) likesByPost.set(pid, new Set());
      likesByPost.get(pid)!.add(String(l.userId));
    }
    const savedSet = new Set(savedSnap.docs.map((d) => String(d.data().postId)));
    const commentsByPost = new Map<string, FeedPost['comments']>();
    for (const d of commentsSnap.docs) {
      const c = d.data() as Record<string, unknown>;
      const pid = String(c.postId);
      if (!commentsByPost.has(pid)) commentsByPost.set(pid, []);
      const aUid = String(c.authorId);
      commentsByPost.get(pid)!.push({
        id: registerEntityId('comments', d.id),
        postId: uidToNumericId(`posts:${pid}`),
        authorId: uidToNumericId(aUid),
        content: String(c.content || ''),
        createdAt: tsToIso(c.createdAt),
        author: usersMap.get(aUid)?.public || null,
      });
    }
    const certMap = new Map<string, CertificateItem>();
    for (const d of certsSnap.docs) {
      const c = d.data() as Record<string, unknown>;
      certMap.set(d.id, {
        id: registerEntityId('certificates', d.id),
        userId: uidToNumericId(String(c.ownerId)),
        title: String(c.title || ''),
        issuingOrg: String(c.issuingOrg || ''),
        issueDate: String(c.issueDate || ''),
        description: String(c.description || ''),
        fileId: registerFileKey(String(c.fileId || '')) || 0,
        createdAt: tsToIso(c.createdAt),
      });
    }

    let posts: FeedPost[] = postsSnap.docs.map((d) => {
      const p = d.data() as Record<string, unknown>;
      const numericId = registerEntityId('posts', d.id, Number(p.numericId));
      const authorUid = String(p.authorId);
      const likers = likesByPost.get(d.id) || new Set<string>();
      const certIdStr = typeof p.certificateId === 'string' && p.certificateId ? p.certificateId : null;
      const cert = certIdStr ? certMap.get(certIdStr) || null : null;
      const mediaKey = typeof p.mediaFileId === 'string' && p.mediaFileId ? p.mediaFileId : null;
      return {
        id: numericId,
        authorId: uidToNumericId(authorUid),
        postType: (p.postType as FeedPost['postType']) || 'update',
        content: String(p.content || ''),
        mediaFileId: registerFileKey(mediaKey),
        githubLink: p.githubLink ? String(p.githubLink) : null,
        linkedinLink: p.linkedinLink ? String(p.linkedinLink) : null,
        certificateId: cert ? cert.id : null,
        sharesCount: Number(p.sharesCount || 0),
        createdAt: tsToIso(p.createdAt),
        author: usersMap.get(authorUid)?.public || {
          id: uidToNumericId(authorUid),
          role: 'student',
          verificationStatus: 'approved',
          isClubLeaderVerified: false,
          isOnline: false,
          fullName: String(p.authorName || 'Student'),
          collegeName: String(p.authorCollege || ''),
          branch: String(p.authorBranch || ''),
          academicYear: '',
          avatarFileId: null,
          aboutMe: '',
          skills: [],
          interests: [],
          projects: [],
          achievements: [],
          githubUrl: '',
          linkedinUrl: '',
          portfolioUrl: '',
          websiteUrl: '',
          contactPreferences: '',
        },
        certificate: cert,
        likesCount: likers.size,
        likedByMe: likers.has(uid),
        savedByMe: savedSet.has(d.id),
        comments: (commentsByPost.get(d.id) || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      };
    });

    if (filter === 'saved') posts = posts.filter((p) => p.savedByMe);
    else if (filter === 'following') {
      const fSnap = await getDocs(query(collection(firestoreDb, 'followers'), where('followerId', '==', uid), limit(100)));
      const followingIds = new Set(fSnap.docs.map((d) => uidToNumericId(String(d.data().followingId))));
      posts = posts.filter((p) => followingIds.has(p.authorId));
    } else if (filter === 'project' || filter === 'certificate' || filter === 'achievement') {
      posts = posts.filter((p) => p.postType === filter);
    }
    posts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { handled: true, data: { posts } };
  }

  // POST /api/posts (FormData)
  if (pathname === '/api/posts' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const content = String(fd ? fd.get('content') : body?.content || '').trim().slice(0, 4000);
    const postTypeRaw = String(fd ? fd.get('postType') : body?.postType || 'update');
    const postType = ['update', 'project', 'certificate', 'achievement'].includes(postTypeRaw)
      ? postTypeRaw
      : 'update';
    const githubLink = safeUrl(fd ? fd.get('githubLink') : body?.githubLink).slice(0, 500);
    const linkedinLink = safeUrl(fd ? fd.get('linkedinLink') : body?.linkedinLink).slice(0, 500);
    const certNumRaw = fd ? fd.get('certificateId') : body?.certificateId;
    const certDocId = certNumRaw ? await resolveDocIdByNumeric('certificates', Number(certNumRaw)) : null;
    if (!content) throw new Error('Post content is required.');

    let mediaStorageKey = '';
    if (fd) {
      const mediaFile = fd.get('media');
      if (mediaFile instanceof File && mediaFile.size > 0) {
        const up = await uploadBinaryFile(mediaFile, 'post_media', 'public_verified');
        mediaStorageKey = up.storageKey;
      }
    }

    const usersMap = await loadAllVisibleUsers();
    const me = usersMap.get(uid)?.public;
    const postId = newDocId('p');
    const numericId = registerEntityId('posts', postId);
    await setDoc(doc(firestoreDb, 'posts', postId), {
      numericId,
      authorId: uid,
      authorName: (me?.fullName || fbUser?.displayName || 'Student').slice(0, 120),
      authorCollege: (me?.collegeName || '').slice(0, 160),
      authorBranch: (me?.branch || '').slice(0, 120),
      postType,
      content,
      ...(mediaStorageKey ? { mediaFileId: mediaStorageKey } : {}),
      ...(certDocId ? { certificateId: certDocId } : {}),
      githubLink,
      linkedinLink,
      sharesCount: 0,
      visibility: 'verified',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { handled: true, data: { id: numericId, postId } };
  }

  // POST /api/posts/:id/like
  const likeMatch = pathname.match(/^\/api\/posts\/(\d+)\/like$/);
  if (likeMatch && method === 'POST') {
    const postId = await resolveDocIdByNumeric('posts', Number(likeMatch[1]));
    if (!postId) throw new Error('Post not found.');
    const likeId = `${postId}_${uid}`;
    const ref = doc(firestoreDb, 'postLikes', likeId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
      return { handled: true, data: { liked: false } };
    }
    await setDoc(ref, { postId, userId: uid, visibility: 'verified', createdAt: serverTimestamp() });
    return { handled: true, data: { liked: true } };
  }

  // POST /api/posts/:id/save
  const saveMatch = pathname.match(/^\/api\/posts\/(\d+)\/save$/);
  if (saveMatch && method === 'POST') {
    const postId = await resolveDocIdByNumeric('posts', Number(saveMatch[1]));
    if (!postId) throw new Error('Post not found.');
    const saveId = `${postId}_${uid}`;
    const ref = doc(firestoreDb, 'savedPosts', saveId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
      return { handled: true, data: { saved: false } };
    }
    await setDoc(ref, { postId, userId: uid, createdAt: serverTimestamp() });
    return { handled: true, data: { saved: true } };
  }

  // POST /api/posts/:id/share
  const shareMatch = pathname.match(/^\/api\/posts\/(\d+)\/share$/);
  if (shareMatch && method === 'POST') {
    const postId = await resolveDocIdByNumeric('posts', Number(shareMatch[1]));
    if (!postId) throw new Error('Post not found.');
    const ref = doc(firestoreDb, 'posts', postId);
    const snap = await getDoc(ref);
    const nextShares = Number(snap.data()?.sharesCount || 0) + 1;
    await updateDoc(ref, { sharesCount: nextShares, updatedAt: serverTimestamp() });
    return { handled: true, data: { sharesCount: nextShares } };
  }

  // POST /api/posts/:id/comments
  const commentMatch = pathname.match(/^\/api\/posts\/(\d+)\/comments$/);
  if (commentMatch && method === 'POST') {
    const postId = await resolveDocIdByNumeric('posts', Number(commentMatch[1]));
    if (!postId) throw new Error('Post not found.');
    const content = String(body?.content || '').trim().slice(0, 1500);
    if (!content) throw new Error('Comment text is required.');
    const usersMap = await loadAllVisibleUsers();
    const me = usersMap.get(uid)?.public;
    const cId = newDocId('cmt');
    await setDoc(doc(firestoreDb, 'comments', cId), {
      postId,
      authorId: uid,
      authorName: (me?.fullName || fbUser?.displayName || 'Student').slice(0, 120),
      content,
      visibility: 'verified',
      createdAt: serverTimestamp(),
    });
    return {
      handled: true,
      data: {
        comment: {
          id: registerEntityId('comments', cId),
          postId: Number(commentMatch[1]),
          authorId: uidToNumericId(uid),
          content,
          createdAt: new Date().toISOString(),
          author: me || null,
        },
      },
    };
  }

  // GET /api/notifications
  if (pathname === '/api/notifications' && method === 'GET') {
    const snap = await getDocs(
      query(collection(firestoreDb, 'notifications'), where('userId', '==', uid), limit(60))
    );
    const notifications = snap.docs
      .map((d) => {
        const n = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('notifications', d.id),
          userId: uidToNumericId(uid),
          type: String(n.type || ''),
          title: String(n.title || ''),
          body: String(n.body || ''),
          linkType: n.linkType ? String(n.linkType) : null,
          linkId: n.linkId ? uidToNumericId(String(n.linkId)) : null,
          isRead: Boolean(n.isRead),
          createdAt: tsToIso(n.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { handled: true, data: { notifications } };
  }

  // POST /api/notifications/read-all
  if (pathname === '/api/notifications/read-all' && method === 'POST') {
    const snap = await getDocs(
      query(collection(firestoreDb, 'notifications'), where('userId', '==', uid), limit(50))
    );
    await Promise.all(
      snap.docs
        .filter((d) => !d.data().isRead)
        .map((d) => updateDoc(d.ref, { isRead: true }))
    );
    return { handled: true, data: { ok: true } };
  }

  // POST /api/notifications/:id/read
  const notifMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (notifMatch && method === 'POST') {
    const docId = await resolveDocIdByNumeric('notifications', Number(notifMatch[1]));
    if (docId) await updateDoc(doc(firestoreDb, 'notifications', docId), { isRead: true });
    return { handled: true, data: { ok: true } };
  }

  // POST /api/reports
  if (pathname === '/api/reports' && method === 'POST') {
    const targetType = String(body?.targetType || 'post');
    const targetId = String(body?.targetId || '').slice(0, 128);
    const reason = String(body?.reason || '').trim().slice(0, 1000);
    if (!targetId || !reason) throw new Error('Report reason is required.');
    const repId = newDocId('rep');
    await setDoc(doc(firestoreDb, 'reports', repId), {
      reporterId: uid,
      targetType: ['user', 'post', 'club', 'room'].includes(targetType) ? targetType : 'post',
      targetId,
      reason,
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { handled: true, data: { id: registerEntityId('reports', repId) } };
  }

  // GET /api/search
  if (pathname === '/api/search' && method === 'GET') {
    const q = (searchParams.get('q') || '').trim().toLowerCase();
    const [usersMap, clubsSnap, teamsSnap, postsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'clubRooms'), where('visibility', '==', 'verified'), limit(30))),
      getDocs(query(collection(firestoreDb, 'teamRooms'), where('visibility', '==', 'public'), limit(30))),
      getDocs(query(collection(firestoreDb, 'posts'), where('visibility', '==', 'verified'), limit(30))),
    ]);
    const students = Array.from(usersMap.values())
      .map((u) => u.public)
      .filter((s) => !q || `${s.fullName} ${s.collegeName} ${s.branch} ${s.skills.join(' ')}`.toLowerCase().includes(q))
      .slice(0, 8);
    const clubs = clubsSnap.docs
      .map((d) => ({
        id: registerEntityId('clubRooms', d.id, Number(d.data().numericId)),
        name: String(d.data().name || ''),
        category: String(d.data().category || ''),
      }))
      .filter((c) => !q || `${c.name} ${c.category}`.toLowerCase().includes(q))
      .slice(0, 6);
    const teams = teamsSnap.docs
      .map((d) => ({
        id: registerEntityId('teamRooms', d.id, Number(d.data().numericId)),
        teamName: String(d.data().teamName || ''),
        projectTitle: String(d.data().projectTitle || ''),
      }))
      .filter((t) => !q || `${t.teamName} ${t.projectTitle}`.toLowerCase().includes(q))
      .slice(0, 6);
    const posts = postsSnap.docs
      .map((d) => ({
        id: registerEntityId('posts', d.id, Number(d.data().numericId)),
        content: String(d.data().content || ''),
        postType: String(d.data().postType || 'update'),
      }))
      .filter((p) => !q || p.content.toLowerCase().includes(q))
      .slice(0, 6);
    return { handled: true, data: { students, clubs, teams, posts, meetings: [], notes: defaultNotificationPrefs() } };
  }

  return { handled: false };
}
