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
  writeBatch,
} from 'firebase/firestore';
import { auth, firestoreDb } from './firebase.ts';
import {
  createFirestoreNotification,
  isCurrentAdmin,
  loadAllVisibleUsers,
  newDocId,
  parseTags,
  registerEntityId,
  registerFileKey,
  resolveDocIdByNumeric,
  tsToIso,
  uidToNumericId,
  uploadBinaryFile,
  upsertUserMembershipIndex,
  writeAdminLog,
} from './firestoreCore.ts';
import type { ChatMessage, MeetingItem, PublicStudent } from '../types/campus.ts';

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

function mapRoomMessage(
  scopeType: string,
  scopeNumericId: number,
  msgDocId: string,
  data: Record<string, unknown>,
  usersMap: Map<string, { raw: Record<string, unknown>; public: PublicStudent }>
): ChatMessage {
  const senderUid = String(data.senderId || '');
  const numericId = registerEntityId('messages', msgDocId, Number(data.numericId));
  const rawReactions = (data.reactions || {}) as Record<string, string[]>;
  const reactions: Record<string, number[]> = {};
  for (const [emoji, uids] of Object.entries(rawReactions)) {
    if (Array.isArray(uids)) reactions[emoji] = uids.map((u) => uidToNumericId(String(u)));
  }
  return {
    id: numericId,
    scopeType,
    scopeId: scopeNumericId,
    channelName: String(data.channelName || 'general'),
    senderId: uidToNumericId(senderUid),
    content: String(data.content || ''),
    replyToId: typeof data.replyToId === 'string' && data.replyToId ? uidToNumericId(`messages:${data.replyToId}`) : null,
    attachmentFileId: registerFileKey(typeof data.attachmentFileId === 'string' ? data.attachmentFileId : null),
    mentions: [],
    reactions,
    isAnnouncement: Boolean(data.isAnnouncement),
    createdAt: tsToIso(data.createdAt),
    sender: usersMap.get(senderUid)?.public || null,
  };
}

const messagePathByNumeric = new Map<number, string>();
const clubIdByEventId = new Map<string, string>();

async function postRoomMessage(
  col: 'leaderRooms' | 'clubRooms' | 'teamRooms' | 'meetings',
  roomId: string,
  scopeType: string,
  scopeNum: number,
  options: RequestInit,
  uid: string
) {
  const fd = options.body instanceof FormData ? options.body : null;
  const body = fd ? null : parseBody(options.body);
  const channelName = String(fd ? fd.get('channelName') : body?.channelName || 'general').slice(0, 64);
  const content = String(fd ? fd.get('content') : body?.content || '').trim().slice(0, 4000);
  const isAnnouncement = fd
    ? String(fd.get('isAnnouncement')) === 'true'
    : Boolean(body?.isAnnouncement);
  let attachmentKey = '';
  if (fd) {
    const file = fd.get('file');
    if (file instanceof File && file.size > 0) {
      const up = await uploadBinaryFile(file, 'room_file', 'public_verified', scopeType as 'leader' | 'club' | 'team', roomId);
      attachmentKey = up.storageKey;
    }
  }
  if (!content && !attachmentKey) throw new Error('Message text or attachment is required.');
  const msgId = newDocId('msg');
  const numericId = registerEntityId('messages', msgId);
  const docPath = `${col}/${roomId}/messages/${msgId}`;
  messagePathByNumeric.set(numericId, docPath);
  await setDoc(doc(firestoreDb, col, roomId, 'messages', msgId), {
    numericId,
    channelName,
    senderId: uid,
    content: content || 'Shared an attachment',
    ...(attachmentKey ? { attachmentFileId: attachmentKey } : {}),
    isAnnouncement,
    reactions: {},
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const usersMap = await loadAllVisibleUsers();
  return mapRoomMessage(
    scopeType,
    scopeNum,
    msgId,
    {
      numericId,
      channelName,
      senderId: uid,
      content: content || 'Shared an attachment',
      attachmentFileId: attachmentKey || null,
      isAnnouncement,
      reactions: {},
      createdAt: new Date().toISOString(),
    },
    usersMap
  );
}

async function loadRoomFiles(roomType: string, roomId: string) {
  try {
    const snap = await getDocs(
      query(
        collection(firestoreDb, 'uploadedFiles'),
        where('visibility', '==', 'public_verified'),
        limit(100)
      )
    );
    return snap.docs
      .filter((d) => d.data().roomType === roomType && d.data().roomId === roomId)
      .map((d) => ({
        id: registerFileKey(String(d.data().storageKey || '')) || 0,
        originalName: String(d.data().originalName || 'file'),
        mimeType: String(d.data().mimeType || ''),
        sizeBytes: Number(d.data().sizeBytes || 0),
      }));
  } catch {
    return [];
  }
}

export async function handleRoomsAndAdminApi(
  pathname: string,
  searchParams: URLSearchParams,
  method: string,
  options: RequestInit
): Promise<{ handled: boolean; data?: unknown }> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return { handled: false };
  const uid = fbUser.uid;
  const admin = isCurrentAdmin();
  const body = options.body instanceof FormData ? null : parseBody(options.body);

  // ---------------- LEADER ROOMS ----------------
  if (pathname === '/api/leader-rooms' && method === 'GET') {
    const [publicSnap, mineSnap, idxSnap] = await Promise.all([
      getDocs(query(collection(firestoreDb, 'leaderRooms'), where('isPrivate', '==', false), limit(40))),
      getDocs(query(collection(firestoreDb, 'leaderRooms'), where('creatorId', '==', uid), limit(40))),
      getDocs(query(collection(firestoreDb, 'users', uid, 'memberships'), where('userId', '==', uid), limit(60))),
    ]);
    const docMap = new Map<string, Record<string, unknown>>();
    for (const d of publicSnap.docs) docMap.set(d.id, d.data() as Record<string, unknown>);
    for (const d of mineSnap.docs) docMap.set(d.id, d.data() as Record<string, unknown>);
    for (const d of idxSnap.docs) {
      const m = d.data();
      if (m.roomType === 'leader' && !docMap.has(String(m.roomId))) {
        try {
          const rs = await getDoc(doc(firestoreDb, 'leaderRooms', String(m.roomId)));
          if (rs.exists()) docMap.set(rs.id, rs.data() as Record<string, unknown>);
        } catch {
          // ignore inaccessible private room
        }
      }
    }
    const rooms = await Promise.all(
      Array.from(docMap.entries()).map(async ([roomId, r]) => {
        const memSnap = await getDoc(doc(firestoreDb, 'leaderRooms', roomId, 'members', uid)).catch(() => null);
        const myMem = memSnap?.exists() ? (memSnap.data() as Record<string, unknown>) : null;
        return {
          id: registerEntityId('leaderRooms', roomId, Number(r.numericId)),
          creatorId: uidToNumericId(String(r.creatorId)),
          name: String(r.name || ''),
          description: String(r.description || ''),
          iconFileId: registerFileKey(typeof r.iconFileId === 'string' ? r.iconFileId : null),
          isPrivate: Boolean(r.isPrivate),
          allowMemberInvites: Boolean(r.allowMemberInvites),
          tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
          memberCount: 1,
          myMembership: myMem
            ? {
                id: registerEntityId('leaderMem', `${roomId}_${uid}`),
                role: String(myMem.role || 'member'),
                status: String(myMem.status || 'active'),
                canSendMessages: myMem.canSendMessages !== false,
                canInvite: Boolean(myMem.canInvite),
              }
            : null,
        };
      })
    );
    return { handled: true, data: { rooms } };
  }

  if (pathname === '/api/leader-rooms/public-tags' && method === 'GET') {
    const tag = (searchParams.get('tag') || '').trim().toLowerCase();
    const [usersMap, snap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'leaderRooms'), where('isPrivate', '==', false), limit(40))),
    ]);
    const rooms = snap.docs
      .map((d) => {
        const r = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('leaderRooms', d.id, Number(r.numericId)),
          name: String(r.name || ''),
          description: String(r.description || ''),
          isPrivate: Boolean(r.isPrivate),
          tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
          creator: usersMap.get(String(r.creatorId))?.public || null,
          memberCount: 1,
          isMember: r.creatorId === uid,
          myStatus: r.creatorId === uid ? 'active' : null,
        };
      })
      .filter((r) => !tag || r.tags.some((t) => t.toLowerCase().includes(tag)));
    return { handled: true, data: { rooms } };
  }

  if (pathname === '/api/leader-rooms' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const name = String(fd ? fd.get('name') : body?.name || '').trim().slice(0, 120);
    const description = String(fd ? fd.get('description') : body?.description || '').trim().slice(0, 1500);
    const isPrivate = fd ? String(fd.get('isPrivate')) === 'true' : Boolean(body?.isPrivate);
    const allowMemberInvites = fd
      ? String(fd.get('allowMemberInvites')) === 'true'
      : Boolean(body?.allowMemberInvites);
    const tags = parseTags(fd ? fd.get('tags') : body?.tags);
    if (!name || !description) throw new Error('Room name and description are required.');
    let iconFileId = '';
    if (fd) {
      const f = fd.get('icon');
      if (f instanceof File && f.size > 0) {
        iconFileId = (await uploadBinaryFile(f, 'room_icon', 'public_verified')).storageKey;
      }
    }
    const roomId = newDocId('lr');
    const numericId = registerEntityId('leaderRooms', roomId);
    await setDoc(doc(firestoreDb, 'leaderRooms', roomId), {
      numericId,
      creatorId: uid,
      name,
      description,
      ...(iconFileId ? { iconFileId } : {}),
      isPrivate,
      allowMemberInvites,
      tags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(firestoreDb, 'leaderRooms', roomId, 'members', uid), {
      roomId,
      userId: uid,
      role: 'creator',
      status: 'active',
      canSendMessages: true,
      canInvite: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await upsertUserMembershipIndex(uid, 'leader', roomId, 'active');
    await setDoc(doc(firestoreDb, 'leaderRooms', roomId, 'channels', 'general'), {
      roomId,
      name: 'general',
      channelType: 'text',
      createdAt: serverTimestamp(),
    });
    await setDoc(doc(firestoreDb, 'leaderRooms', roomId, 'channels', 'announcements'), {
      roomId,
      name: 'announcements',
      channelType: 'announcements',
      createdAt: serverTimestamp(),
    });
    return { handled: true, data: { room: { id: numericId, name } } };
  }

  const lrDetailMatch = pathname.match(/^\/api\/leader-rooms\/(\d+)$/);
  if (lrDetailMatch && method === 'GET') {
    const roomNum = Number(lrDetailMatch[1]);
    const roomId = await resolveDocIdByNumeric('leaderRooms', roomNum);
    if (!roomId) throw new Error('Leader room not found.');
    const [usersMap, roomSnap, memSnap, chSnap, meetSnap, files] = await Promise.all([
      loadAllVisibleUsers(),
      getDoc(doc(firestoreDb, 'leaderRooms', roomId)),
      getDocs(query(collection(firestoreDb, 'leaderRooms', roomId, 'members'), limit(100))),
      getDocs(query(collection(firestoreDb, 'leaderRooms', roomId, 'channels'), limit(30))),
      getDocs(query(collection(firestoreDb, 'meetings'), where('visibility', '==', 'verified'), limit(30))),
      loadRoomFiles('leader', roomId),
    ]);
    if (!roomSnap.exists()) throw new Error('Leader room not found.');
    const r = roomSnap.data() as Record<string, unknown>;
    const members = memSnap.docs.map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: registerEntityId('leaderMem', `${roomId}_${d.id}`),
        userId: uidToNumericId(d.id),
        role: String(m.role || 'member'),
        status: String(m.status || 'active'),
        canSendMessages: m.canSendMessages !== false,
        canInvite: Boolean(m.canInvite),
        student: usersMap.get(d.id)?.public || null,
      };
    });
    const myMemDoc = members.find((m) => m.userId === uidToNumericId(uid)) || {
      id: 0,
      role: admin ? 'creator' : 'member',
      status: 'active',
      canSendMessages: true,
      canInvite: admin,
    };
    const meetings: MeetingItem[] = meetSnap.docs
      .filter((d) => d.data().scopeType === 'leader' && d.data().scopeId === roomId)
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('meetings', d.id, Number(m.numericId)),
          scopeType: 'leader',
          scopeId: roomNum,
          title: String(m.title || ''),
          meetingSlug: d.id,
          hostId: uidToNumericId(String(m.hostId)),
          scheduledFor: String(m.scheduledFor || ''),
          status: (m.status as MeetingItem['status']) || 'scheduled',
          createdAt: tsToIso(m.createdAt),
        };
      });
    return {
      handled: true,
      data: {
        room: {
          id: roomNum,
          creatorId: uidToNumericId(String(r.creatorId)),
          name: String(r.name || ''),
          description: String(r.description || ''),
          iconFileId: registerFileKey(typeof r.iconFileId === 'string' ? r.iconFileId : null),
          isPrivate: Boolean(r.isPrivate),
          allowMemberInvites: Boolean(r.allowMemberInvites),
          tags: Array.isArray(r.tags) ? r.tags.map(String) : [],
          memberCount: members.filter((m) => m.status === 'active').length,
          myMembership: myMemDoc,
        },
        myMembership: myMemDoc,
        channels: chSnap.docs.map((d) => ({
          id: registerEntityId('leaderCh', `${roomId}_${d.id}`),
          name: String(d.data().name || d.id),
          channelType: String(d.data().channelType || 'text'),
        })),
        members,
        files,
        meetings,
      },
    };
  }

  const lrSub = pathname.match(/^\/api\/leader-rooms\/(\d+)\/(tags|accept|invite|channels|messages)$/);
  if (lrSub) {
    const roomNum = Number(lrSub[1]);
    const action = lrSub[2];
    const roomId = await resolveDocIdByNumeric('leaderRooms', roomNum);
    if (!roomId) throw new Error('Leader room not found.');
    if (action === 'tags' && method === 'PATCH') {
      await updateDoc(doc(firestoreDb, 'leaderRooms', roomId), { tags: parseTags(body?.tags), updatedAt: serverTimestamp() });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'accept' && method === 'POST') {
      const ref = doc(firestoreDb, 'leaderRooms', roomId, 'members', uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, { status: 'active', updatedAt: serverTimestamp() });
      } else {
        await setDoc(ref, {
          roomId,
          userId: uid,
          role: 'member',
          status: 'active',
          canSendMessages: true,
          canInvite: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await upsertUserMembershipIndex(uid, 'leader', roomId, 'active');
      return { handled: true, data: { ok: true } };
    }
    if (action === 'invite' && method === 'POST') {
      const targetUid = await resolveDocIdByNumeric('users', Number(body?.userId));
      if (!targetUid) throw new Error('Student not found.');
      await setDoc(doc(firestoreDb, 'leaderRooms', roomId, 'members', targetUid), {
        roomId,
        userId: targetUid,
        role: 'member',
        status: 'invited',
        canSendMessages: true,
        canInvite: false,
        invitedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await upsertUserMembershipIndex(targetUid, 'leader', roomId, 'invited');
      await createFirestoreNotification({
        userId: targetUid,
        type: 'leader_invite',
        title: 'Leader room invitation',
        body: 'You were invited to join a CampusConnect Leader Room.',
        linkType: 'leader_room',
        linkId: roomId,
      });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'channels' && method === 'POST') {
      const chName = String(body?.name || '').trim().toLowerCase().replace(/[^a-z0-9\-]/g, '-').slice(0, 64);
      if (!chName) throw new Error('Channel name is required.');
      await setDoc(doc(firestoreDb, 'leaderRooms', roomId, 'channels', chName), {
        roomId,
        name: chName,
        channelType: body?.channelType === 'announcements' ? 'announcements' : 'text',
        createdAt: serverTimestamp(),
      });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'messages' && method === 'GET') {
      const ch = searchParams.get('channel') || 'general';
      const [usersMap, msgsSnap] = await Promise.all([
        loadAllVisibleUsers(),
        getDocs(query(collection(firestoreDb, 'leaderRooms', roomId, 'messages'), limit(150))),
      ]);
      const messages = msgsSnap.docs
        .filter((d) => String(d.data().channelName || 'general') === ch)
        .map((d) => {
          const m = mapRoomMessage('leader', roomNum, d.id, d.data() as Record<string, unknown>, usersMap);
          messagePathByNumeric.set(m.id, `leaderRooms/${roomId}/messages/${d.id}`);
          return m;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { handled: true, data: { messages } };
    }
    if (action === 'messages' && method === 'POST') {
      const message = await postRoomMessage('leaderRooms', roomId, 'leader', roomNum, options, uid);
      return { handled: true, data: { message } };
    }
  }

  const lrMemPatch = pathname.match(/^\/api\/leader-rooms\/(\d+)\/members\/(\d+)$/);
  if (lrMemPatch && method === 'PATCH') {
    const roomId = await resolveDocIdByNumeric('leaderRooms', Number(lrMemPatch[1]));
    const targetDoc = await resolveDocIdByNumeric('leaderMem', Number(lrMemPatch[2]));
    const memberUid = targetDoc?.split('_')[1];
    if (roomId && memberUid) {
      const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (typeof body?.role === 'string') patch.role = body.role.slice(0, 40);
      if (typeof body?.status === 'string') patch.status = body.status;
      if (typeof body?.canSendMessages === 'boolean') patch.canSendMessages = body.canSendMessages;
      if (typeof body?.canInvite === 'boolean') patch.canInvite = body.canInvite;
      await updateDoc(doc(firestoreDb, 'leaderRooms', roomId, 'members', memberUid), patch);
      if (typeof body?.status === 'string') {
        const validStatuses = ['invited', 'pending', 'active', 'approved', 'rejected', 'removed'] as const;
        type ValidStatus = (typeof validStatuses)[number];
        if (validStatuses.includes(body.status as ValidStatus)) {
          await upsertUserMembershipIndex(memberUid, 'leader', roomId, body.status as ValidStatus).catch(() => {});
        }
      }
    }
    return { handled: true, data: { ok: true } };
  }

  const reactMatch = pathname.match(/^\/api\/messages\/(\d+)\/react$/);
  if (reactMatch && method === 'POST') {
    const msgNum = Number(reactMatch[1]);
    const emoji = String(body?.emoji || '👍').slice(0, 8);
    const docPath = messagePathByNumeric.get(msgNum);
    if (docPath) {
      const ref = doc(firestoreDb, docPath);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const reactions = { ...((snap.data().reactions || {}) as Record<string, string[]>) };
        const list = new Set(reactions[emoji] || []);
        if (list.has(uid)) list.delete(uid);
        else list.add(uid);
        reactions[emoji] = Array.from(list);
        await updateDoc(ref, { reactions, updatedAt: serverTimestamp() });
      }
    }
    return { handled: true, data: { ok: true } };
  }

  // ---------------- CLUB ROOMS ----------------
  if (pathname === '/api/clubs' && method === 'GET') {
    const [usersMap, clubsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'clubRooms'), where('visibility', '==', 'verified'), limit(60))),
    ]);
    const clubs = await Promise.all(
      clubsSnap.docs.map(async (d) => {
        const c = d.data() as Record<string, unknown>;
        const memSnap = await getDocs(query(collection(firestoreDb, 'clubRooms', d.id, 'members'), limit(100))).catch(() => null);
        const approvedCount = memSnap ? memSnap.docs.filter((m) => m.data().status === 'approved').length : 0;
        const myDoc = memSnap?.docs.find((m) => m.id === uid);
        const myMem = myDoc ? (myDoc.data() as Record<string, unknown>) : null;
        return {
          id: registerEntityId('clubRooms', d.id, Number(c.numericId)),
          leaderId: uidToNumericId(String(c.leaderId)),
          name: String(c.name || ''),
          category: String(c.category || ''),
          collegeAffiliation: String(c.collegeAffiliation || ''),
          description: String(c.description || ''),
          logoFileId: registerFileKey(typeof c.logoFileId === 'string' ? c.logoFileId : null),
          isPrivate: Boolean(c.isPrivate),
          isOfficialApproved: Boolean(c.isOfficialApproved),
          isActualMember: myMem?.status === 'approved',
          memberCount: approvedCount,
          leader: usersMap.get(String(c.leaderId))?.public || null,
          myMembership: myMem
            ? {
                id: registerEntityId('clubMem', `${d.id}_${uid}`),
                role: String(myMem.role || 'member'),
                status: String(myMem.status || 'pending'),
              }
            : null,
        };
      })
    );
    return { handled: true, data: { clubs } };
  }

  if (pathname === '/api/clubs' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const name = String(fd ? fd.get('name') : body?.name || '').trim().slice(0, 120);
    const category = String(fd ? fd.get('category') : body?.category || 'Club').trim().slice(0, 80);
    const collegeAffiliation = String(fd ? fd.get('collegeAffiliation') : body?.collegeAffiliation || 'Campus').trim().slice(0, 160);
    const description = String(fd ? fd.get('description') : body?.description || '').trim().slice(0, 2000);
    const isPrivate = fd ? String(fd.get('isPrivate')) === 'true' : Boolean(body?.isPrivate);
    const tags = parseTags(fd ? fd.get('tags') : body?.tags);
    if (!name || !description) throw new Error('Club name and description are required.');
    let logoFileId = '';
    if (fd) {
      const f = fd.get('logo');
      if (f instanceof File && f.size > 0) {
        logoFileId = (await uploadBinaryFile(f, 'room_icon', 'public_verified')).storageKey;
      }
    }
    const clubId = newDocId('club');
    const numericId = registerEntityId('clubRooms', clubId);
    await setDoc(doc(firestoreDb, 'clubRooms', clubId), {
      numericId,
      leaderId: uid,
      name,
      category,
      collegeAffiliation,
      description,
      ...(logoFileId ? { logoFileId } : {}),
      isPrivate,
      isOfficialApproved: true,
      tags,
      visibility: 'verified',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(firestoreDb, 'clubRooms', clubId, 'members', uid), {
      roomId: clubId,
      userId: uid,
      role: 'leader',
      status: 'approved',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await upsertUserMembershipIndex(uid, 'club', clubId, 'approved');
    return { handled: true, data: { club: { id: numericId, name } } };
  }

  const clubDetailMatch = pathname.match(/^\/api\/clubs\/(\d+)$/);
  if (clubDetailMatch && method === 'GET') {
    const clubNum = Number(clubDetailMatch[1]);
    const clubId = await resolveDocIdByNumeric('clubRooms', clubNum);
    if (!clubId) throw new Error('Club not found.');
    const [usersMap, clubSnap, memSnap, eventsSnap, regsSnap, meetSnap, files] = await Promise.all([
      loadAllVisibleUsers(),
      getDoc(doc(firestoreDb, 'clubRooms', clubId)),
      getDocs(query(collection(firestoreDb, 'clubRooms', clubId, 'members'), limit(150))),
      getDocs(query(collection(firestoreDb, 'clubRooms', clubId, 'events'), limit(40))),
      getDocs(query(collection(firestoreDb, 'clubRooms', clubId, 'registrations'), limit(200))),
      getDocs(query(collection(firestoreDb, 'meetings'), where('visibility', '==', 'verified'), limit(30))),
      loadRoomFiles('club', clubId),
    ]);
    if (!clubSnap.exists()) throw new Error('Club not found.');
    const c = clubSnap.data() as Record<string, unknown>;
    const members = memSnap.docs.map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: registerEntityId('clubMem', `${clubId}_${d.id}`),
        userId: uidToNumericId(d.id),
        role: String(m.role || 'member'),
        status: String(m.status || 'pending'),
        student: usersMap.get(d.id)?.public || null,
      };
    });
    const myMem = members.find((m) => m.userId === uidToNumericId(uid)) || null;
    const isApprovedMember = Boolean(myMem?.status === 'approved' || admin);
    const messages: ChatMessage[] = isApprovedMember
      ? (await getDocs(query(collection(firestoreDb, 'clubRooms', clubId, 'messages'), limit(150))))
          .docs.map((d) => mapRoomMessage('club', clubNum, d.id, d.data() as Record<string, unknown>, usersMap))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [];
    const events = eventsSnap.docs.map((d) => {
      const ev = d.data() as Record<string, unknown>;
      const evRegs = regsSnap.docs.filter((r) => r.data().eventId === d.id);
      clubIdByEventId.set(d.id, clubId);
      return {
        id: registerEntityId('clubEvents', d.id),
        title: String(ev.title || ''),
        description: String(ev.description || ''),
        eventDate: String(ev.eventDate || ''),
        location: String(ev.location || ''),
        registrationsCount: evRegs.length,
        registeredByMe: evRegs.some((r) => r.data().userId === uid),
      };
    });
    const meetings: MeetingItem[] = meetSnap.docs
      .filter((d) => d.data().scopeType === 'club' && d.data().scopeId === clubId)
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('meetings', d.id, Number(m.numericId)),
          scopeType: 'club',
          scopeId: clubNum,
          title: String(m.title || ''),
          meetingSlug: d.id,
          hostId: uidToNumericId(String(m.hostId)),
          scheduledFor: String(m.scheduledFor || ''),
          status: (m.status as MeetingItem['status']) || 'scheduled',
          createdAt: tsToIso(m.createdAt),
        };
      });
    return {
      handled: true,
      data: {
        club: {
          id: clubNum,
          leaderId: uidToNumericId(String(c.leaderId)),
          name: String(c.name || ''),
          category: String(c.category || ''),
          collegeAffiliation: String(c.collegeAffiliation || ''),
          description: String(c.description || ''),
          logoFileId: registerFileKey(typeof c.logoFileId === 'string' ? c.logoFileId : null),
          isPrivate: Boolean(c.isPrivate),
          isOfficialApproved: Boolean(c.isOfficialApproved),
          tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
          memberCount: members.filter((m) => m.status === 'approved').length,
          leader: usersMap.get(String(c.leaderId))?.public || null,
          myMembership: myMem,
        },
        myMembership: myMem,
        isApprovedMember,
        members,
        events,
        messages,
        files,
        meetings,
      },
    };
  }

  const clubAction = pathname.match(/^\/api\/clubs\/(\d+)\/(tags|join|messages|events|invite)$/);
  if (clubAction) {
    const clubNum = Number(clubAction[1]);
    const action = clubAction[2];
    const clubId = await resolveDocIdByNumeric('clubRooms', clubNum);
    if (!clubId) throw new Error('Club not found.');
    if (action === 'tags' && method === 'PATCH') {
      await updateDoc(doc(firestoreDb, 'clubRooms', clubId), { tags: parseTags(body?.tags), updatedAt: serverTimestamp() });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'join' && method === 'POST') {
      const clubSnap = await getDoc(doc(firestoreDb, 'clubRooms', clubId));
      const status = clubSnap.data()?.isPrivate ? 'pending' : 'approved';
      await setDoc(doc(firestoreDb, 'clubRooms', clubId, 'members', uid), {
        roomId: clubId,
        userId: uid,
        role: 'member',
        status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await upsertUserMembershipIndex(uid, 'club', clubId, status);
      return { handled: true, data: { status } };
    }
    if (action === 'invite' && method === 'POST') {
      const targetUid = await resolveDocIdByNumeric('users', Number(body?.userId));
      if (!targetUid) throw new Error('Student not found.');
      await setDoc(doc(firestoreDb, 'clubRooms', clubId, 'members', targetUid), {
        roomId: clubId,
        userId: targetUid,
        role: 'member',
        status: 'invited',
        invitedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await upsertUserMembershipIndex(targetUid, 'club', clubId, 'invited').catch(() => {});
      await createFirestoreNotification({
        userId: targetUid,
        type: 'club_invite',
        title: 'Club room invitation',
        body: 'You were invited to join an official club room.',
        linkType: 'club_room',
        linkId: clubId,
      });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'messages' && method === 'POST') {
      const message = await postRoomMessage('clubRooms', clubId, 'club', clubNum, options, uid);
      return { handled: true, data: { message } };
    }
    if (action === 'events' && method === 'POST') {
      const evId = newDocId('ev');
      clubIdByEventId.set(evId, clubId);
      await setDoc(doc(firestoreDb, 'clubRooms', clubId, 'events', evId), {
        clubId,
        title: String(body?.title || '').trim().slice(0, 160),
        description: String(body?.description || '').trim().slice(0, 2000),
        eventDate: String(body?.eventDate || '').trim().slice(0, 64),
        location: String(body?.location || '').trim().slice(0, 200),
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
      return { handled: true, data: { ok: true } };
    }
  }

  const clubEvReg = pathname.match(/^\/api\/clubs\/events\/(\d+)\/register$/);
  if (clubEvReg && method === 'POST') {
    const eventId = await resolveDocIdByNumeric('clubEvents', Number(clubEvReg[1]));
    const clubId = eventId ? clubIdByEventId.get(eventId) : undefined;
    if (!eventId || !clubId) throw new Error('Club event not found.');
    const regId = `${eventId}_${uid}`;
    const ref = doc(firestoreDb, 'clubRooms', clubId, 'registrations', regId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await deleteDoc(ref);
      return { handled: true, data: { registered: false } };
    }
    await setDoc(ref, {
      eventId,
      userId: uid,
      visibility: 'verified',
      createdAt: serverTimestamp(),
    });
    return { handled: true, data: { registered: true } };
  }

  const clubMemPatch = pathname.match(/^\/api\/clubs\/(\d+)\/members\/(\d+)$/);
  if (clubMemPatch && method === 'PATCH') {
    const clubId = await resolveDocIdByNumeric('clubRooms', Number(clubMemPatch[1]));
    const targetDoc = await resolveDocIdByNumeric('clubMem', Number(clubMemPatch[2]));
    const memberUid = targetDoc?.split('_')[1];
    if (clubId && memberUid) {
      const nextStatus = body?.status ? String(body.status) : 'approved';
      await updateDoc(doc(firestoreDb, 'clubRooms', clubId, 'members', memberUid), {
        ...(body?.role ? { role: String(body.role) } : {}),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  // ---------------- TEAM ROOMS ----------------
  if (pathname === '/api/teams' && method === 'GET') {
    const [usersMap, pubSnap, mineSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'teamRooms'), where('visibility', '==', 'public'), limit(60))),
      getDocs(query(collection(firestoreDb, 'teamRooms'), where('creatorId', '==', uid), limit(40))),
    ]);
    const docMap = new Map<string, Record<string, unknown>>();
    for (const d of pubSnap.docs) docMap.set(d.id, d.data() as Record<string, unknown>);
    for (const d of mineSnap.docs) docMap.set(d.id, d.data() as Record<string, unknown>);
    const teams = await Promise.all(
      Array.from(docMap.entries()).map(async ([teamId, t]) => {
        const memSnap = await getDocs(query(collection(firestoreDb, 'teamRooms', teamId, 'members'), limit(50))).catch(() => null);
        const myDoc = memSnap?.docs.find((m) => m.id === uid);
        const myMem = myDoc ? (myDoc.data() as Record<string, unknown>) : null;
        return {
          id: registerEntityId('teamRooms', teamId, Number(t.numericId)),
          creatorId: uidToNumericId(String(t.creatorId)),
          teamName: String(t.teamName || ''),
          projectTitle: String(t.projectTitle || ''),
          projectDescription: String(t.projectDescription || ''),
          teamObjective: String(t.teamObjective || ''),
          maxMembers: Number(t.maxMembers || 5),
          startDate: String(t.startDate || ''),
          endDate: String(t.endDate || ''),
          category: String(t.category || ''),
          visibility: (t.visibility as 'public' | 'private') || 'public',
          requiredSkills: Array.isArray(t.requiredSkills) ? t.requiredSkills.map(String) : [],
          status: (t.status as 'active' | 'completed' | 'archived') || 'active',
          retainArchiveAccess: t.retainArchiveAccess !== false,
          restrictFileUploads: Boolean(t.restrictFileUploads),
          memberCount: memSnap ? memSnap.docs.filter((m) => m.data().status === 'approved').length : 1,
          creator: usersMap.get(String(t.creatorId))?.public || null,
          myMembership: myMem
            ? {
                id: registerEntityId('teamMem', `${teamId}_${uid}`),
                teamRole: String(myMem.teamRole || 'Member'),
                permissionLevel: String(myMem.permissionLevel || 'member'),
                canUploadFiles: myMem.canUploadFiles !== false,
                status: String(myMem.status || 'pending'),
              }
            : null,
        };
      })
    );
    return { handled: true, data: { teams } };
  }

  if (pathname === '/api/teams' && method === 'POST') {
    const teamId = newDocId('team');
    const numericId = registerEntityId('teamRooms', teamId);
    await setDoc(doc(firestoreDb, 'teamRooms', teamId), {
      numericId,
      creatorId: uid,
      teamName: String(body?.teamName || 'Team').trim().slice(0, 120),
      projectTitle: String(body?.projectTitle || 'Project').trim().slice(0, 160),
      projectDescription: String(body?.projectDescription || 'Collaboration project').trim().slice(0, 2000),
      teamObjective: String(body?.teamObjective || 'Ship together').trim().slice(0, 1000),
      maxMembers: Math.max(2, Math.min(50, Number(body?.maxMembers || 5))),
      startDate: String(body?.startDate || new Date().toISOString().slice(0, 10)).slice(0, 40),
      endDate: String(body?.endDate || '').slice(0, 40),
      category: String(body?.category || 'Hackathon Team').slice(0, 80),
      visibility: body?.visibility === 'private' ? 'private' : 'public',
      requiredSkills: parseTags(body?.requiredSkills).slice(0, 20),
      status: 'active',
      retainArchiveAccess: body?.retainArchiveAccess !== false,
      restrictFileUploads: Boolean(body?.restrictFileUploads),
      tags: parseTags(body?.tags),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(firestoreDb, 'teamRooms', teamId, 'members', uid), {
      roomId: teamId,
      userId: uid,
      role: 'creator',
      teamRole: 'Team Lead',
      permissionLevel: 'creator',
      canUploadFiles: true,
      status: 'approved',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await upsertUserMembershipIndex(uid, 'team', teamId, 'approved');
    return { handled: true, data: { team: { id: numericId, teamName: String(body?.teamName || '') } } };
  }

  const teamDetailMatch = pathname.match(/^\/api\/teams\/(\d+)$/);
  if (teamDetailMatch && method === 'GET') {
    const teamNum = Number(teamDetailMatch[1]);
    const teamId = await resolveDocIdByNumeric('teamRooms', teamNum);
    if (!teamId) throw new Error('Team not found.');
    const [usersMap, teamSnap, memSnap, meetSnap, files] = await Promise.all([
      loadAllVisibleUsers(),
      getDoc(doc(firestoreDb, 'teamRooms', teamId)),
      getDocs(query(collection(firestoreDb, 'teamRooms', teamId, 'members'), limit(60))),
      getDocs(query(collection(firestoreDb, 'meetings'), where('visibility', '==', 'verified'), limit(30))),
      loadRoomFiles('team', teamId),
    ]);
    if (!teamSnap.exists()) throw new Error('Team not found.');
    const t = teamSnap.data() as Record<string, unknown>;
    const members = memSnap.docs.map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: registerEntityId('teamMem', `${teamId}_${d.id}`),
        userId: uidToNumericId(d.id),
        teamRole: String(m.teamRole || 'Member'),
        permissionLevel: String(m.permissionLevel || 'member'),
        canUploadFiles: m.canUploadFiles !== false,
        status: String(m.status || 'pending'),
        student: usersMap.get(d.id)?.public || null,
      };
    });
    const myMem = members.find((m) => m.userId === uidToNumericId(uid)) || null;
    const isApproved = Boolean(myMem?.status === 'approved' || admin);
    const [tasksSnap, msgsSnap] = isApproved
      ? await Promise.all([
          getDocs(query(collection(firestoreDb, 'teamRooms', teamId, 'tasks'), limit(100))),
          getDocs(query(collection(firestoreDb, 'teamRooms', teamId, 'messages'), limit(150))),
        ])
      : [null, null];
    const tasks = tasksSnap
      ? tasksSnap.docs.map((d) => {
          const tk = d.data() as Record<string, unknown>;
          return {
            id: registerEntityId('teamTasks', d.id),
            title: String(tk.title || ''),
            description: String(tk.description || ''),
            assigneeId: typeof tk.assigneeId === 'string' && tk.assigneeId ? uidToNumericId(tk.assigneeId) : null,
            status: (tk.status as 'todo' | 'in_progress' | 'done') || 'todo',
            dueDate: tk.dueDate ? String(tk.dueDate) : null,
          };
        })
      : [];
    const messages = msgsSnap
      ? msgsSnap.docs
          .map((d) => mapRoomMessage('team', teamNum, d.id, d.data() as Record<string, unknown>, usersMap))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      : [];
    const meetings: MeetingItem[] = meetSnap.docs
      .filter((d) => d.data().scopeType === 'team' && d.data().scopeId === teamId)
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('meetings', d.id, Number(m.numericId)),
          scopeType: 'team',
          scopeId: teamNum,
          title: String(m.title || ''),
          meetingSlug: d.id,
          hostId: uidToNumericId(String(m.hostId)),
          scheduledFor: String(m.scheduledFor || ''),
          status: (m.status as MeetingItem['status']) || 'scheduled',
          createdAt: tsToIso(m.createdAt),
        };
      });
    return {
      handled: true,
      data: {
        team: {
          id: teamNum,
          creatorId: uidToNumericId(String(t.creatorId)),
          teamName: String(t.teamName || ''),
          projectTitle: String(t.projectTitle || ''),
          projectDescription: String(t.projectDescription || ''),
          teamObjective: String(t.teamObjective || ''),
          maxMembers: Number(t.maxMembers || 5),
          startDate: String(t.startDate || ''),
          endDate: String(t.endDate || ''),
          category: String(t.category || ''),
          visibility: (t.visibility as 'public' | 'private') || 'public',
          requiredSkills: Array.isArray(t.requiredSkills) ? t.requiredSkills.map(String) : [],
          status: (t.status as 'active' | 'completed' | 'archived') || 'active',
          retainArchiveAccess: t.retainArchiveAccess !== false,
          restrictFileUploads: Boolean(t.restrictFileUploads),
          tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
          memberCount: members.filter((m) => m.status === 'approved').length,
          creator: usersMap.get(String(t.creatorId))?.public || null,
          myMembership: myMem,
        },
        isApproved,
        members,
        tasks,
        messages,
        files,
        meetings,
      },
    };
  }

  if (teamDetailMatch && method === 'DELETE') {
    const teamId = await resolveDocIdByNumeric('teamRooms', Number(teamDetailMatch[1]));
    if (teamId) await deleteDoc(doc(firestoreDb, 'teamRooms', teamId));
    return { handled: true, data: { ok: true } };
  }

  const teamAction = pathname.match(/^\/api\/teams\/(\d+)\/(tags|join|tasks|messages|settings|invite)$/);
  if (teamAction) {
    const teamNum = Number(teamAction[1]);
    const action = teamAction[2];
    const teamId = await resolveDocIdByNumeric('teamRooms', teamNum);
    if (!teamId) throw new Error('Team not found.');
    if (action === 'tags' && method === 'PATCH') {
      await updateDoc(doc(firestoreDb, 'teamRooms', teamId), { tags: parseTags(body?.tags), updatedAt: serverTimestamp() });
      return { handled: true, data: { ok: true } };
    }
    if (action === 'join' && method === 'POST') {
      const tSnap = await getDoc(doc(firestoreDb, 'teamRooms', teamId));
      const status = tSnap.data()?.visibility === 'private' ? 'pending' : 'approved';
      await setDoc(doc(firestoreDb, 'teamRooms', teamId, 'members', uid), {
        roomId: teamId,
        userId: uid,
        role: 'member',
        teamRole: 'Member',
        permissionLevel: 'member',
        canUploadFiles: true,
        status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await upsertUserMembershipIndex(uid, 'team', teamId, status);
      return { handled: true, data: { status } };
    }
    if (action === 'tasks' && method === 'POST') {
      const taskId = newDocId('tsk');
      const assigneeUid = body?.assigneeId ? await resolveDocIdByNumeric('users', Number(body.assigneeId)) : null;
      await setDoc(doc(firestoreDb, 'teamRooms', teamId, 'tasks', taskId), {
        teamId,
        title: String(body?.title || 'Task').trim().slice(0, 160),
        description: String(body?.description || '').trim().slice(0, 1500),
        ...(assigneeUid ? { assigneeId: assigneeUid } : {}),
        status: 'todo',
        ...(body?.dueDate ? { dueDate: String(body.dueDate).slice(0, 40) } : {}),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { handled: true, data: { id: registerEntityId('teamTasks', taskId) } };
    }
    if (action === 'messages' && method === 'POST') {
      const message = await postRoomMessage('teamRooms', teamId, 'team', teamNum, options, uid);
      return { handled: true, data: { message } };
    }
    if (action === 'settings' && method === 'PATCH') {
      const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (typeof body?.status === 'string') patch.status = body.status;
      if (typeof body?.endDate === 'string') patch.endDate = body.endDate;
      if (typeof body?.retainArchiveAccess === 'boolean') patch.retainArchiveAccess = body.retainArchiveAccess;
      if (typeof body?.restrictFileUploads === 'boolean') patch.restrictFileUploads = body.restrictFileUploads;
      await updateDoc(doc(firestoreDb, 'teamRooms', teamId), patch);
      return { handled: true, data: { ok: true } };
    }
    if (action === 'invite' && method === 'POST') {
      const targetUid = await resolveDocIdByNumeric('users', Number(body?.userId));
      if (!targetUid) throw new Error('Student not found.');
      await setDoc(doc(firestoreDb, 'teamRooms', teamId, 'members', targetUid), {
        roomId: teamId,
        userId: targetUid,
        role: 'member',
        teamRole: String(body?.teamRole || 'Member').slice(0, 80),
        permissionLevel: 'member',
        canUploadFiles: true,
        status: 'invited',
        invitedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await upsertUserMembershipIndex(targetUid, 'team', teamId, 'invited');
      return { handled: true, data: { ok: true } };
    }
  }

  const teamMemPatch = pathname.match(/^\/api\/teams\/(\d+)\/members\/(\d+)$/);
  if (teamMemPatch && method === 'PATCH') {
    const teamId = await resolveDocIdByNumeric('teamRooms', Number(teamMemPatch[1]));
    const targetDoc = await resolveDocIdByNumeric('teamMem', Number(teamMemPatch[2]));
    const memberUid = targetDoc?.split('_')[1];
    if (teamId && memberUid) {
      const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (typeof body?.status === 'string') patch.status = body.status;
      if (typeof body?.teamRole === 'string') patch.teamRole = body.teamRole.slice(0, 80);
      if (typeof body?.permissionLevel === 'string') {
        patch.permissionLevel = body.permissionLevel;
        patch.role = body.permissionLevel;
      }
      if (typeof body?.canUploadFiles === 'boolean') patch.canUploadFiles = body.canUploadFiles;
      await updateDoc(doc(firestoreDb, 'teamRooms', teamId, 'members', memberUid), patch);
      if (typeof body?.status === 'string') {
        const validStatuses = ['invited', 'pending', 'active', 'approved', 'rejected', 'removed'] as const;
        type ValidStatus = (typeof validStatuses)[number];
        if (validStatuses.includes(body.status as ValidStatus)) {
          await upsertUserMembershipIndex(memberUid, 'team', teamId, body.status as ValidStatus).catch(() => {});
        }
      }
    }
    return { handled: true, data: { ok: true } };
  }

  const teamTaskPatch = pathname.match(/^\/api\/teams\/(\d+)\/tasks\/(\d+)$/);
  if (teamTaskPatch && method === 'PATCH') {
    const teamId = await resolveDocIdByNumeric('teamRooms', Number(teamTaskPatch[1]));
    const taskId = await resolveDocIdByNumeric('teamTasks', Number(teamTaskPatch[2]));
    if (teamId && taskId) {
      await updateDoc(doc(firestoreDb, 'teamRooms', teamId, 'tasks', taskId), {
        ...(body?.status ? { status: String(body.status) } : {}),
        ...(body?.title ? { title: String(body.title).slice(0, 160) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  // ---------------- MEETINGS ----------------
  if (pathname === '/api/meetings' && method === 'GET') {
    const [usersMap, snap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'meetings'), where('visibility', '==', 'verified'), limit(50))),
    ]);
    const meetings: MeetingItem[] = snap.docs
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          id: registerEntityId('meetings', d.id, Number(m.numericId)),
          scopeType: (m.scopeType as MeetingItem['scopeType']) || 'team',
          scopeId: uidToNumericId(String(m.scopeId || '')),
          title: String(m.title || ''),
          meetingSlug: d.id,
          hostId: uidToNumericId(String(m.hostId || '')),
          scheduledFor: String(m.scheduledFor || ''),
          status: (m.status as MeetingItem['status']) || 'scheduled',
          createdAt: tsToIso(m.createdAt),
          host: usersMap.get(String(m.hostId))?.public || null,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { handled: true, data: { meetings } };
  }

  if (pathname === '/api/meetings' && method === 'POST') {
    const scopeType = String(body?.scopeType || 'team') as 'leader' | 'club' | 'team';
    const col = scopeType === 'leader' ? 'leaderRooms' : scopeType === 'club' ? 'clubRooms' : 'teamRooms';
    const scopeDocId = (await resolveDocIdByNumeric(col, Number(body?.scopeId))) || `scope_${Number(body?.scopeId || 1)}`;
    const slug = `meet-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const numericId = registerEntityId('meetings', slug);
    const status = body?.mode === 'scheduled' ? 'scheduled' : 'live';
    const scheduledFor = String(body?.scheduledFor || new Date().toISOString()).slice(0, 64);
    const title = String(body?.title || 'CampusConnect Session').trim().slice(0, 160);
    await setDoc(doc(firestoreDb, 'meetings', slug), {
      numericId,
      meetingSlug: slug,
      scopeType,
      scopeId: scopeDocId,
      title,
      hostId: uid,
      scheduledFor,
      status,
      visibility: 'verified',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      handled: true,
      data: {
        meeting: {
          id: numericId,
          scopeType,
          scopeId: Number(body?.scopeId || 0),
          title,
          meetingSlug: slug,
          hostId: uidToNumericId(uid),
          scheduledFor,
          status,
          createdAt: new Date().toISOString(),
        },
      },
    };
  }

  const meetingSlugMatch = pathname.match(/^\/api\/meetings\/([a-zA-Z0-9_\-]+)(?:\/(start|end|messages))?$/);
  if (meetingSlugMatch) {
    const slug = meetingSlugMatch[1];
    const sub = meetingSlugMatch[2];
    if (!sub && method === 'GET') {
      const [usersMap, mSnap, msgSnap] = await Promise.all([
        loadAllVisibleUsers(),
        getDoc(doc(firestoreDb, 'meetings', slug)),
        getDocs(query(collection(firestoreDb, 'meetings', slug, 'messages'), limit(150))),
      ]);
      if (!mSnap.exists()) throw new Error('Meeting not found.');
      const m = mSnap.data() as Record<string, unknown>;
      const numId = registerEntityId('meetings', slug, Number(m.numericId));
      return {
        handled: true,
        data: {
          meeting: {
            id: numId,
            scopeType: (m.scopeType as MeetingItem['scopeType']) || 'team',
            scopeId: uidToNumericId(String(m.scopeId || '')),
            title: String(m.title || ''),
            meetingSlug: slug,
            hostId: uidToNumericId(String(m.hostId || '')),
            scheduledFor: String(m.scheduledFor || ''),
            status: (m.status as MeetingItem['status']) || 'live',
            createdAt: tsToIso(m.createdAt),
            host: usersMap.get(String(m.hostId))?.public || null,
          },
          messages: msgSnap.docs
            .map((d) => mapRoomMessage('meeting', numId, d.id, d.data() as Record<string, unknown>, usersMap))
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        },
      };
    }
    if ((sub === 'start' || sub === 'end') && method === 'POST') {
      await updateDoc(doc(firestoreDb, 'meetings', slug), {
        status: sub === 'start' ? 'live' : 'ended',
        updatedAt: serverTimestamp(),
      });
      return { handled: true, data: { ok: true } };
    }
    if (sub === 'messages' && method === 'POST') {
      const message = await postRoomMessage('meetings', slug, 'meeting', uidToNumericId(`meetings:${slug}`), options, uid);
      return { handled: true, data: { message } };
    }
  }

  // ---------------- GOVERNANCE ----------------
  if (pathname === '/api/governance/my-requests' && method === 'GET') {
    const snap = await getDocs(
      query(collection(firestoreDb, 'roomAccessRequests'), where('userId', '==', uid), limit(20))
    );
    return {
      handled: true,
      data: {
        requests: snap.docs.map((d) => ({
          requestType: String(d.data().requestType || 'club'),
          status: String(d.data().status || 'pending'),
        })),
      },
    };
  }

  if (pathname === '/api/governance/request-access' && method === 'POST') {
    const reqId = newDocId('req');
    await setDoc(doc(firestoreDb, 'roomAccessRequests', reqId), {
      userId: uid,
      requestType: ['club', 'team', 'both'].includes(String(body?.requestType)) ? String(body?.requestType) : 'club',
      reason: String(body?.reason || '').trim().slice(0, 1000),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { handled: true, data: { ok: true } };
  }

  if (pathname === '/api/governance/overview' && method === 'GET') {
    const [usersMap, reqSnap, clubsSnap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'roomAccessRequests'), limit(100))),
      getDocs(query(collection(firestoreDb, 'clubRooms'), limit(100))),
    ]);
    const students = Array.from(usersMap.entries()).map(([id, entry]) => ({
      id: entry.public.id,
      email: id === uid ? fbUser.email || '' : 'verified-student',
      fullName: entry.public.fullName,
      collegeName: entry.public.collegeName,
      branch: entry.public.branch,
      isGlobalClubLeader: Boolean(entry.raw.isGlobalClubLeader),
      isClubLeaderVerified: Boolean(entry.raw.isClubLeaderVerified),
      canCreateClub: Boolean(entry.raw.canCreateClub),
      canCreateTeam: Boolean(entry.raw.canCreateTeam),
    }));
    const requests = reqSnap.docs.map((d) => {
      const r = d.data() as Record<string, unknown>;
      const st = usersMap.get(String(r.userId))?.public;
      return {
        id: registerEntityId('roomAccessRequests', d.id),
        userId: uidToNumericId(String(r.userId)),
        requestType: (r.requestType as 'club' | 'team' | 'both') || 'club',
        reason: String(r.reason || ''),
        status: (r.status as 'pending' | 'approved' | 'rejected') || 'pending',
        studentName: st?.fullName || 'Student',
        studentEmail: '',
        collegeName: st?.collegeName || '',
        branch: st?.branch || '',
        createdAt: tsToIso(r.createdAt),
      };
    });
    const clubs = clubsSnap.docs.map((d) => {
      const c = d.data() as Record<string, unknown>;
      return {
        id: registerEntityId('clubRooms', d.id, Number(c.numericId)),
        name: String(c.name || ''),
        category: String(c.category || ''),
        collegeAffiliation: String(c.collegeAffiliation || ''),
        description: String(c.description || ''),
        isPrivate: Boolean(c.isPrivate),
        isOfficialApproved: Boolean(c.isOfficialApproved),
        leaderId: uidToNumericId(String(c.leaderId)),
        leaderName: usersMap.get(String(c.leaderId))?.public.fullName || 'Student',
        memberCount: 1,
      };
    });
    const global = students.find((s) => s.isGlobalClubLeader) || null;
    return {
      handled: true,
      data: {
        globalClubLeader: global ? { id: global.id, email: global.email, fullName: global.fullName } : null,
        requests,
        students,
        clubs,
      },
    };
  }

  const govReqPatch = pathname.match(/^\/api\/governance\/requests\/(\d+)$/);
  if (govReqPatch && method === 'PATCH') {
    const reqId = await resolveDocIdByNumeric('roomAccessRequests', Number(govReqPatch[1]));
    if (reqId) {
      const status = body?.decision === 'approve' ? 'approved' : 'rejected';
      await updateDoc(doc(firestoreDb, 'roomAccessRequests', reqId), {
        status,
        reviewedBy: uid,
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  const govPermPatch = pathname.match(/^\/api\/governance\/students\/(\d+)\/permissions$/);
  if (govPermPatch && method === 'PATCH') {
    const targetUid = await resolveDocIdByNumeric('users', Number(govPermPatch[1]));
    if (targetUid) {
      await updateDoc(doc(firestoreDb, 'users', targetUid), {
        ...(typeof body?.canCreateClub === 'boolean' ? { canCreateClub: body.canCreateClub } : {}),
        ...(typeof body?.canCreateTeam === 'boolean' ? { canCreateTeam: body.canCreateTeam } : {}),
        ...(typeof body?.isClubLeaderVerified === 'boolean' ? { isClubLeaderVerified: body.isClubLeaderVerified } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  const govClubPatch = pathname.match(/^\/api\/governance\/clubs\/(\d+)$/);
  if (govClubPatch && method === 'PATCH') {
    const clubId = await resolveDocIdByNumeric('clubRooms', Number(govClubPatch[1]));
    if (clubId) {
      await updateDoc(doc(firestoreDb, 'clubRooms', clubId), {
        ...(typeof body?.isOfficialApproved === 'boolean' ? { isOfficialApproved: body.isOfficialApproved } : {}),
        ...(typeof body?.isPrivate === 'boolean' ? { isPrivate: body.isPrivate } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  // ---------------- ADMIN CONSOLE ----------------
  if (pathname === '/api/admin/stats' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const [uSnap, vSnap, cSnap, tSnap, pSnap, rSnap] = await Promise.all([
      getDocs(query(collection(firestoreDb, 'users'), limit(200))),
      getDocs(query(collection(firestoreDb, 'verifications'), limit(200))),
      getDocs(query(collection(firestoreDb, 'clubRooms'), limit(100))),
      getDocs(query(collection(firestoreDb, 'teamRooms'), limit(100))),
      getDocs(query(collection(firestoreDb, 'posts'), limit(100))),
      getDocs(query(collection(firestoreDb, 'reports'), limit(100))),
    ]);
    return {
      handled: true,
      data: {
        totalStudents: uSnap.size,
        approvedStudents: uSnap.docs.filter((d) => d.data().verificationStatus === 'approved').length,
        pendingVerifications: vSnap.docs.filter((d) => d.data().status === 'pending').length,
        totalClubs: cSnap.size,
        activeTeams: tSnap.docs.filter((d) => d.data().status === 'active').length,
        totalPosts: pSnap.size,
        openReports: rSnap.docs.filter((d) => d.data().status === 'open').length,
      },
    };
  }

  if (pathname === '/api/admin/verifications' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const snap = await getDocs(query(collection(firestoreDb, 'verifications'), limit(150)));
    const verifications = await Promise.all(
      snap.docs.map(async (d) => {
        const v = d.data() as Record<string, unknown>;
        const priv = await getDoc(doc(firestoreDb, 'users', d.id, 'private', 'account')).catch(() => null);
        return {
          id: registerEntityId('verifications', d.id),
          userId: uidToNumericId(d.id),
          email: priv?.exists() ? String(priv.data().email || '') : '',
          submittedName: String(v.submittedName || ''),
          submittedPrn: String(v.submittedPrn || ''),
          submittedCollege: String(v.submittedCollege || ''),
          submittedBranch: String(v.submittedBranch || ''),
          idCardFileId: registerFileKey(typeof v.idCardFileId === 'string' ? v.idCardFileId : null) || 0,
          status: (v.status as 'pending' | 'approved' | 'rejected') || 'pending',
          statusMessage: String(v.statusMessage || ''),
          rejectionReason: v.rejectionReason ? String(v.rejectionReason) : null,
          createdAt: tsToIso(v.createdAt),
        };
      })
    );
    return { handled: true, data: { verifications } };
  }

  const verifDecMatch = pathname.match(/^\/api\/admin\/verifications\/(\d+)\/decision$/);
  if (verifDecMatch && method === 'POST') {
    if (!admin) throw new Error('Administrator privileges required.');
    const targetUid = await resolveDocIdByNumeric('verifications', Number(verifDecMatch[1]));
    if (!targetUid) throw new Error('Verification record not found.');
    const decision = body?.decision === 'approved' ? 'approved' : 'rejected';
    const message = String(body?.statusMessage || (decision === 'approved' ? 'Verified by admin.' : 'Please resubmit.')).slice(0, 400);
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'verifications', targetUid), {
      status: decision,
      statusMessage: message,
      ...(body?.rejectionReason ? { rejectionReason: String(body.rejectionReason).slice(0, 400) } : {}),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(firestoreDb, 'users', targetUid), {
      verificationStatus: decision,
      visibility: decision === 'approved' ? 'verified' : 'pending',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await writeAdminLog(`verification_${decision}`, 'verification', targetUid, message);
    return { handled: true, data: { ok: true } };
  }

  if (pathname === '/api/admin/students' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const snap = await getDocs(query(collection(firestoreDb, 'users'), limit(200)));
    const students = await Promise.all(
      snap.docs.map(async (d) => {
        const u = d.data() as Record<string, unknown>;
        const priv = await getDoc(doc(firestoreDb, 'users', d.id, 'private', 'account')).catch(() => null);
        return {
          id: registerEntityId('users', d.id, Number(u.numericId)),
          email: priv?.exists() ? String(priv.data().email || '') : '',
          verificationStatus: String(u.verificationStatus || 'pending'),
          isSuspended: Boolean(u.isSuspended),
          isClubLeaderVerified: Boolean(u.isClubLeaderVerified),
          isGlobalClubLeader: Boolean(u.isGlobalClubLeader),
          canCreateClub: Boolean(u.canCreateClub),
          canCreateTeam: Boolean(u.canCreateTeam),
          fullName: String(u.fullName || 'Student'),
          collegeName: String(u.collegeName || ''),
          branch: String(u.branch || ''),
          academicYear: String(u.academicYear || ''),
          prnNumber: priv?.exists() ? String(priv.data().prnNumber || '') : '',
        };
      })
    );
    return { handled: true, data: { students } };
  }

  const adminStudentMatch = pathname.match(/^\/api\/admin\/students\/(\d+)$/);
  if (adminStudentMatch && method === 'PATCH') {
    if (!admin) throw new Error('Administrator privileges required.');
    const targetUid = await resolveDocIdByNumeric('users', Number(adminStudentMatch[1]));
    if (targetUid) {
      await updateDoc(doc(firestoreDb, 'users', targetUid), {
        ...(typeof body?.isSuspended === 'boolean' ? { isSuspended: body.isSuspended } : {}),
        ...(typeof body?.isClubLeaderVerified === 'boolean' ? { isClubLeaderVerified: body.isClubLeaderVerified } : {}),
        ...(typeof body?.isGlobalClubLeader === 'boolean' ? { isGlobalClubLeader: body.isGlobalClubLeader } : {}),
        ...(typeof body?.canCreateClub === 'boolean' ? { canCreateClub: body.canCreateClub } : {}),
        ...(typeof body?.canCreateTeam === 'boolean' ? { canCreateTeam: body.canCreateTeam } : {}),
        updatedAt: serverTimestamp(),
      });
      await writeAdminLog('student_updated', 'user', targetUid, JSON.stringify(body));
    }
    return { handled: true, data: { ok: true } };
  }

  if (pathname === '/api/admin/clubs' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const [usersMap, snap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'clubRooms'), limit(100))),
    ]);
    return {
      handled: true,
      data: {
        clubs: snap.docs.map((d) => {
          const c = d.data() as Record<string, unknown>;
          return {
            id: registerEntityId('clubRooms', d.id, Number(c.numericId)),
            name: String(c.name || ''),
            category: String(c.category || ''),
            collegeAffiliation: String(c.collegeAffiliation || ''),
            leaderName: usersMap.get(String(c.leaderId))?.public.fullName || 'Student',
            isPrivate: Boolean(c.isPrivate),
            isOfficialApproved: Boolean(c.isOfficialApproved),
          };
        }),
      },
    };
  }

  const adminClubMatch = pathname.match(/^\/api\/admin\/clubs\/(\d+)$/);
  if (adminClubMatch && method === 'PATCH') {
    if (!admin) throw new Error('Administrator privileges required.');
    const clubId = await resolveDocIdByNumeric('clubRooms', Number(adminClubMatch[1]));
    if (clubId) {
      await updateDoc(doc(firestoreDb, 'clubRooms', clubId), {
        ...(typeof body?.isOfficialApproved === 'boolean' ? { isOfficialApproved: body.isOfficialApproved } : {}),
        ...(typeof body?.isPrivate === 'boolean' ? { isPrivate: body.isPrivate } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  if (pathname === '/api/admin/reports' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const [usersMap, snap] = await Promise.all([
      loadAllVisibleUsers(),
      getDocs(query(collection(firestoreDb, 'reports'), limit(100))),
    ]);
    return {
      handled: true,
      data: {
        reports: snap.docs.map((d) => {
          const r = d.data() as Record<string, unknown>;
          return {
            id: registerEntityId('reports', d.id),
            reporterName: usersMap.get(String(r.reporterId))?.public.fullName || 'Student',
            targetType: String(r.targetType || ''),
            targetId: uidToNumericId(String(r.targetId || '')),
            reason: String(r.reason || ''),
            status: String(r.status || 'open'),
            createdAt: tsToIso(r.createdAt),
          };
        }),
      },
    };
  }

  const adminRepMatch = pathname.match(/^\/api\/admin\/reports\/(\d+)\/resolve$/);
  if (adminRepMatch && method === 'POST') {
    if (!admin) throw new Error('Administrator privileges required.');
    const repId = await resolveDocIdByNumeric('reports', Number(adminRepMatch[1]));
    if (repId) {
      await updateDoc(doc(firestoreDb, 'reports', repId), {
        status: body?.status === 'dismissed' ? 'dismissed' : 'resolved',
        updatedAt: serverTimestamp(),
      });
    }
    return { handled: true, data: { ok: true } };
  }

  if (pathname === '/api/admin/logs' && method === 'GET') {
    if (!admin) throw new Error('Administrator privileges required.');
    const snap = await getDocs(query(collection(firestoreDb, 'adminLogs'), limit(100)));
    return {
      handled: true,
      data: {
        logs: snap.docs
          .map((d) => {
            const l = d.data() as Record<string, unknown>;
            return {
              id: registerEntityId('adminLogs', d.id),
              adminEmail: String(l.adminId || '').slice(0, 40),
              action: String(l.action || ''),
              targetType: String(l.targetType || ''),
              targetId: uidToNumericId(String(l.targetId || '')),
              details: String(l.details || ''),
              createdAt: tsToIso(l.createdAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      },
    };
  }

  return { handled: false };
}
