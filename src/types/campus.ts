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

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  role: 'student' | 'admin';
  verificationStatus: 'pending' | 'approved' | 'rejected';
  isSuspended: boolean;
  isClubLeaderVerified: boolean;
  isGlobalClubLeader: boolean;
  canCreateClub: boolean;
  canCreateTeam: boolean;
  createdAt?: string;
}

export interface StudentProfile {
  id: number;
  userId: number;
  fullName: string;
  collegeName: string;
  branch: string;
  academicYear: string;
  prnNumber?: string;
  avatarFileId: number | null;
  aboutMe: string;
  skills: string[];
  interests: string[];
  projects: ProjectEntry[];
  achievements: string[];
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  websiteUrl: string;
  contactPreferences: string;
  notificationPrefs: NotificationPreferences;
}

export interface VerificationSummary {
  id: number;
  submittedName: string;
  submittedPrn: string;
  submittedCollege: string;
  submittedBranch: string;
  submittedYear: string;
  status: 'pending' | 'approved' | 'rejected';
  statusMessage: string;
  rejectionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface PublicStudent {
  id: number;
  role: string;
  verificationStatus: string;
  isClubLeaderVerified: boolean;
  isGlobalClubLeader?: boolean;
  isOnline: boolean;
  fullName: string;
  collegeName: string;
  branch: string;
  academicYear: string;
  avatarFileId: number | null;
  aboutMe: string;
  skills: string[];
  interests: string[];
  projects: ProjectEntry[];
  achievements: string[];
  githubUrl: string;
  linkedinUrl: string;
  portfolioUrl: string;
  websiteUrl: string;
  contactPreferences: string;
  clubs?: string[];
  isFollowing?: boolean;
  connectionStatus?: 'none' | 'sent' | 'incoming' | 'connected';
  connectionId?: number | null;
}

export interface CertificateItem {
  id: number;
  userId: number;
  title: string;
  issuingOrg: string;
  issueDate: string;
  description: string;
  fileId: number;
  createdAt: string;
}

export interface FeedComment {
  id: number;
  postId: number;
  authorId: number;
  content: string;
  createdAt: string;
  author: PublicStudent | null;
}

export interface FeedPost {
  id: number;
  authorId: number;
  postType: 'update' | 'project' | 'certificate' | 'achievement';
  content: string;
  mediaFileId: number | null;
  githubLink: string | null;
  linkedinLink: string | null;
  certificateId: number | null;
  sharesCount: number;
  createdAt: string;
  author: PublicStudent | null;
  certificate: CertificateItem | null;
  likesCount: number;
  likedByMe: boolean;
  savedByMe: boolean;
  comments: FeedComment[];
}

export interface ChatMessage {
  id: number;
  scopeType: string;
  scopeId: number;
  channelName: string;
  senderId: number;
  content: string;
  replyToId: number | null;
  attachmentFileId: number | null;
  mentions: number[];
  reactions: Record<string, number[]>;
  isAnnouncement: boolean;
  createdAt: string;
  sender: PublicStudent | null;
}

export interface MeetingItem {
  id: number;
  scopeType: 'leader' | 'club' | 'team';
  scopeId: number;
  title: string;
  meetingSlug: string;
  hostId: number;
  scheduledFor: string;
  status: 'scheduled' | 'live' | 'ended';
  createdAt: string;
  host?: PublicStudent | null;
}

export interface NotificationItem {
  id: number;
  userId: number;
  type: string;
  title: string;
  body: string;
  linkType: string | null;
  linkId: number | null;
  isRead: boolean;
  createdAt: string;
}
