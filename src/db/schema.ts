import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface ProjectEntry {
  title: string;
  description: string;
  url?: string;
}

export interface NotificationPreferences {
  connections: boolean;
  messages: boolean;
  rooms: boolean;
  meetings: boolean;
  deadlines: boolean;
}

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('student'), // 'student' | 'admin'
  verificationStatus: text('verification_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  isSuspended: boolean('is_suspended').notNull().default(false),
  isClubLeaderVerified: boolean('is_club_leader_verified').notNull().default(false),
  isGlobalClubLeader: boolean('is_global_club_leader').notNull().default(false),
  canCreateClub: boolean('can_create_club').notNull().default(false),
  canCreateTeam: boolean('can_create_team').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const uploadedFiles = pgTable('uploaded_files', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  category: text('category').notNull(), // 'id_card' | 'certificate' | 'avatar' | 'post_media' | 'room_icon' | 'room_file'
  visibility: text('visibility').notNull().default('owner'), // 'admin_only' | 'public_verified' | 'room_member' | 'owner'
  roomType: text('room_type'), // 'leader' | 'club' | 'team'
  roomId: integer('room_id'),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const studentProfiles = pgTable('student_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  fullName: text('full_name').notNull(),
  collegeName: text('college_name').notNull(),
  branch: text('branch').notNull(),
  academicYear: text('academic_year').notNull(),
  prnNumber: text('prn_number').notNull(),
  avatarFileId: integer('avatar_file_id'),
  aboutMe: text('about_me').notNull().default(''),
  skills: jsonb('skills').$type<string[]>().notNull().default([]),
  interests: jsonb('interests').$type<string[]>().notNull().default([]),
  projects: jsonb('projects').$type<ProjectEntry[]>().notNull().default([]),
  achievements: jsonb('achievements').$type<string[]>().notNull().default([]),
  githubUrl: text('github_url').notNull().default(''),
  linkedinUrl: text('linkedin_url').notNull().default(''),
  portfolioUrl: text('portfolio_url').notNull().default(''),
  websiteUrl: text('website_url').notNull().default(''),
  contactPreferences: text('contact_preferences').notNull().default('Verified campus connections'),
  notificationPrefs: jsonb('notification_prefs')
    .$type<NotificationPreferences>()
    .notNull()
    .default({
      connections: true,
      messages: true,
      rooms: true,
      meetings: true,
      deadlines: true,
    }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const studentVerifications = pgTable('student_verifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  submittedName: text('submitted_name').notNull(),
  submittedPrn: text('submitted_prn').notNull(),
  submittedCollege: text('submitted_college').notNull(),
  submittedBranch: text('submitted_branch').notNull(),
  submittedYear: text('submitted_year').notNull(),
  idCardFileId: integer('id_card_file_id').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  statusMessage: text('status_message')
    .notNull()
    .default('Your College ID is queued for administrator review (typically verified within 24 hours).'),
  rejectionReason: text('rejection_reason'),
  reviewedBy: integer('reviewed_by'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const certificates = pgTable('certificates', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  issuingOrg: text('issuing_org').notNull(),
  issueDate: text('issue_date').notNull(),
  description: text('description').notNull().default(''),
  fileId: integer('file_id').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
  authorId: integer('author_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  postType: text('post_type').notNull().default('update'), // 'update' | 'project' | 'certificate' | 'achievement'
  content: text('content').notNull(),
  mediaFileId: integer('media_file_id'),
  githubLink: text('github_link'),
  linkedinLink: text('linkedin_link'),
  certificateId: integer('certificate_id'),
  sharesCount: integer('shares_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const postLikes = pgTable(
  'post_likes',
  {
    id: serial('id').primaryKey(),
    postId: integer('post_id')
      .references(() => posts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('post_likes_unique').on(table.postId, table.userId)]
);

export const savedPosts = pgTable(
  'saved_posts',
  {
    id: serial('id').primaryKey(),
    postId: integer('post_id')
      .references(() => posts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('saved_posts_unique').on(table.postId, table.userId)]
);

export const comments = pgTable('comments', {
  id: serial('id').primaryKey(),
  postId: integer('post_id')
    .references(() => posts.id, { onDelete: 'cascade' })
    .notNull(),
  authorId: integer('author_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const connections = pgTable(
  'connections',
  {
    id: serial('id').primaryKey(),
    requesterId: integer('requester_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    recipientId: integer('recipient_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'rejected'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('connections_pair_unique').on(table.requesterId, table.recipientId)]
);

export const followers = pgTable(
  'followers',
  {
    id: serial('id').primaryKey(),
    followerId: integer('follower_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    followingId: integer('following_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('followers_pair_unique').on(table.followerId, table.followingId)]
);

export const leaderRooms = pgTable('leader_rooms', {
  id: serial('id').primaryKey(),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  iconFileId: integer('icon_file_id'),
  isPrivate: boolean('is_private').notNull().default(true),
  allowMemberInvites: boolean('allow_member_invites').notNull().default(false),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const leaderRoomMembers = pgTable(
  'leader_room_members',
  {
    id: serial('id').primaryKey(),
    roomId: integer('room_id')
      .references(() => leaderRooms.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // 'creator' | 'moderator' | 'member'
    status: text('status').notNull().default('active'), // 'invited' | 'active' | 'removed'
    canSendMessages: boolean('can_send_messages').notNull().default(true),
    canInvite: boolean('can_invite').notNull().default(false),
    invitedBy: integer('invited_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('leader_room_member_unique').on(table.roomId, table.userId)]
);

export const leaderChannels = pgTable('leader_channels', {
  id: serial('id').primaryKey(),
  roomId: integer('room_id')
    .references(() => leaderRooms.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  channelType: text('channel_type').notNull().default('text'), // 'text' | 'announcements'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clubRooms = pgTable('club_rooms', {
  id: serial('id').primaryKey(),
  leaderId: integer('leader_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  collegeAffiliation: text('college_affiliation').notNull(),
  description: text('description').notNull(),
  logoFileId: integer('logo_file_id'),
  isPrivate: boolean('is_private').notNull().default(false),
  isOfficialApproved: boolean('is_official_approved').notNull().default(true),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clubMemberships = pgTable(
  'club_memberships',
  {
    id: serial('id').primaryKey(),
    clubId: integer('club_id')
      .references(() => clubRooms.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // 'leader' | 'moderator' | 'member'
    status: text('status').notNull().default('pending'), // 'pending' | 'invited' | 'approved' | 'rejected' | 'removed'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('club_member_unique').on(table.clubId, table.userId)]
);

export const clubEvents = pgTable('club_events', {
  id: serial('id').primaryKey(),
  clubId: integer('club_id')
    .references(() => clubRooms.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  eventDate: text('event_date').notNull(),
  location: text('location').notNull(),
  createdBy: integer('created_by')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clubEventRegistrations = pgTable(
  'club_event_registrations',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .references(() => clubEvents.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('club_event_reg_unique').on(table.eventId, table.userId)]
);

export const teamRooms = pgTable('team_rooms', {
  id: serial('id').primaryKey(),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  teamName: text('team_name').notNull(),
  projectTitle: text('project_title').notNull(),
  projectDescription: text('project_description').notNull(),
  teamObjective: text('team_objective').notNull(),
  maxMembers: integer('max_members').notNull().default(5),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  category: text('category').notNull(),
  visibility: text('visibility').notNull().default('public'), // 'public' | 'private'
  requiredSkills: jsonb('required_skills').$type<string[]>().notNull().default([]),
  status: text('status').notNull().default('active'), // 'active' | 'completed' | 'archived'
  retainArchiveAccess: boolean('retain_archive_access').notNull().default(true),
  restrictFileUploads: boolean('restrict_file_uploads').notNull().default(false),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const teamMembers = pgTable(
  'team_members',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .references(() => teamRooms.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    teamRole: text('team_role').notNull().default('Member'),
    permissionLevel: text('permission_level').notNull().default('member'), // 'creator' | 'moderator' | 'member'
    canUploadFiles: boolean('can_upload_files').notNull().default(true),
    status: text('status').notNull().default('pending'), // 'pending' | 'invited' | 'approved' | 'rejected' | 'removed'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('team_member_unique').on(table.teamId, table.userId)]
);

export const tasks = pgTable('tasks', {
  id: serial('id').primaryKey(),
  teamId: integer('team_id')
    .references(() => teamRooms.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  assigneeId: integer('assignee_id'),
  status: text('status').notNull().default('todo'), // 'todo' | 'in_progress' | 'done'
  dueDate: text('due_date'),
  createdBy: integer('created_by')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  scopeType: text('scope_type').notNull(), // 'dm' | 'leader' | 'club' | 'team' | 'meeting'
  scopeId: integer('scope_id').notNull(),
  channelName: text('channel_name').notNull().default('general'),
  senderId: integer('sender_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  content: text('content').notNull(),
  replyToId: integer('reply_to_id'),
  attachmentFileId: integer('attachment_file_id'),
  mentions: jsonb('mentions').$type<number[]>().notNull().default([]),
  reactions: jsonb('reactions').$type<Record<string, number[]>>().notNull().default({}),
  isAnnouncement: boolean('is_announcement').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const meetings = pgTable('meetings', {
  id: serial('id').primaryKey(),
  scopeType: text('scope_type').notNull(), // 'leader' | 'club' | 'team'
  scopeId: integer('scope_id').notNull(),
  title: text('title').notNull(),
  meetingSlug: text('meeting_slug').notNull().unique(),
  hostId: integer('host_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  scheduledFor: text('scheduled_for').notNull(),
  status: text('status').notNull().default('live'), // 'scheduled' | 'live' | 'ended'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  linkType: text('link_type'),
  linkId: integer('link_id'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reports = pgTable('reports', {
  id: serial('id').primaryKey(),
  reporterId: integer('reporter_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  targetType: text('target_type').notNull(), // 'user' | 'post' | 'club' | 'room'
  targetId: integer('target_id').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('open'), // 'open' | 'resolved' | 'dismissed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminLogs = pgTable('admin_logs', {
  id: serial('id').primaryKey(),
  adminId: integer('admin_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: integer('target_id').notNull(),
  details: text('details').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const roomAccessRequests = pgTable('room_access_requests', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  requestType: text('request_type').notNull(), // 'club' | 'team' | 'both'
  reason: text('reason').notNull().default(''),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  reviewedBy: integer('reviewed_by'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

