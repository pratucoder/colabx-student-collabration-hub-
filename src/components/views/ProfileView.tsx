import React, { useEffect, useState } from 'react';
import {
  Award,
  Camera,
  ExternalLink,
  FileText,
  FolderPlus,
  Github,
  Globe,
  Linkedin,
  Plus,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, protectedFileUrl } from '../../lib/api.ts';
import type { CertificateItem, ProjectEntry, PublicStudent, StudentProfile } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';

interface ProfileViewProps {
  studentId?: number | null; // null/undefined = own profile
  onBackToOwn?: () => void;
  onStartDm?: (partnerId: number) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ studentId, onBackToOwn, onStartDm }) => {
  const { token, user, refreshMe } = useAuth();
  const isOwn = !studentId || studentId === user?.id;

  const [loading, setLoading] = useState(true);
  const [ownProfile, setOwnProfile] = useState<StudentProfile | null>(null);
  const [otherStudent, setOtherStudent] = useState<PublicStudent | null>(null);
  const [certificates, setCertificates] = useState<CertificateItem[]>([]);
  const [clubs, setClubs] = useState<{ clubId: number; name: string }[]>([]);
  const [followersCount, setFollowersCount] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);

  // Edit state
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [collegeName, setCollegeName] = useState('');
  const [branch, setBranch] = useState('');
  const [aboutMe, setAboutMe] = useState('');
  const [academicYear, setAcademicYear] = useState('Second Year');
  const [skillsText, setSkillsText] = useState('');
  const [interestsText, setInterestsText] = useState('');
  const [achievementsText, setAchievementsText] = useState('');
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [contactPreferences, setContactPreferences] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // New project form
  const [projTitle, setProjTitle] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projUrl, setProjUrl] = useState('');

  // Certificate upload form
  const [showCertModal, setShowCertModal] = useState(false);
  const [certTitle, setCertTitle] = useState('');
  const [certOrg, setCertOrg] = useState('');
  const [certDate, setCertDate] = useState('');
  const [certDesc, setCertDesc] = useState('');
  const [certFile, setCertFile] = useState<File | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadData = async () => {
    if (!token) return;
    setLoading(true);
    try {
      if (isOwn) {
        const res = await apiFetch<{ profile: StudentProfile | null; certificates: CertificateItem[] }>(
          '/api/profile/me',
          token
        );
        setOwnProfile(res.profile);
        setCertificates(res.certificates);
        if (res.profile) {
          setFullName(res.profile.fullName || '');
          setCollegeName(res.profile.collegeName || '');
          setBranch(res.profile.branch || '');
          setAboutMe(res.profile.aboutMe || '');
          setAcademicYear(res.profile.academicYear || 'Second Year');
          setSkillsText(res.profile.skills.join(', '));
          setInterestsText(res.profile.interests.join(', '));
          setAchievementsText(res.profile.achievements.join('\n'));
          setProjects(res.profile.projects || []);
          setGithubUrl(res.profile.githubUrl || '');
          setLinkedinUrl(res.profile.linkedinUrl || '');
          setPortfolioUrl(res.profile.portfolioUrl || '');
          setWebsiteUrl(res.profile.websiteUrl || '');
          setContactPreferences(res.profile.contactPreferences || '');
        } else {
          setFullName(user?.email?.split('@')[0] || '');
          setCollegeName('');
          setBranch('');
          setAcademicYear(user?.role === 'admin' ? 'Faculty / Admin' : 'Second Year');
          setContactPreferences('Verified campus connections');
          setEditing(true);
        }
      } else {
        const res = await apiFetch<{
          student: PublicStudent;
          certificates: CertificateItem[];
          clubs: { clubId: number; name: string }[];
          followersCount: number;
          isFollowing: boolean;
        }>(`/api/students/${studentId}`, token);
        setOtherStudent(res.student);
        setCertificates(res.certificates);
        setClubs(res.clubs);
        setFollowersCount(res.followersCount);
        setIsFollowing(res.isFollowing);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load profile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [token, studentId, isOwn]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await apiFetch('/api/profile/me', token, {
        method: 'PUT',
        body: JSON.stringify({
          fullName,
          collegeName,
          branch,
          aboutMe,
          academicYear,
          skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
          interests: interestsText.split(',').map((s) => s.trim()).filter(Boolean),
          achievements: achievementsText.split('\n').map((s) => s.trim()).filter(Boolean),
          projects,
          githubUrl,
          linkedinUrl,
          portfolioUrl,
          websiteUrl,
          contactPreferences,
        }),
      });
      await refreshMe();
      await loadData();
      setEditing(false);
      setStatusMsg('Profile updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (file: File) => {
    if (!token) return;
    setErrorMsg(null);
    const fd = new FormData();
    fd.append('avatar', file);
    const res = await fetch('/api/profile/avatar', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    if (res.ok) {
      await refreshMe();
      await loadData();
    } else {
      const data = await res.json().catch(() => ({}));
      setErrorMsg(data.error || 'Could not upload profile picture.');
    }
  };

  const handleUploadCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !certFile) return;
    setErrorMsg(null);
    const fd = new FormData();
    fd.append('title', certTitle);
    fd.append('issuingOrg', certOrg);
    fd.append('issueDate', certDate);
    fd.append('description', certDesc);
    fd.append('file', certFile);
    const res = await fetch('/api/certificates', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    if (res.ok) {
      setShowCertModal(false);
      setCertTitle('');
      setCertOrg('');
      setCertDate('');
      setCertDesc('');
      setCertFile(null);
      await loadData();
    } else {
      const data = await res.json().catch(() => ({}));
      setErrorMsg(data.error || 'Could not upload certificate.');
    }
  };

  const handleDeleteCertificate = async (certId: number) => {
    if (!token) return;
    await apiFetch(`/api/certificates/${certId}`, token, { method: 'DELETE' });
    await loadData();
  };

  const handleToggleFollow = async () => {
    if (!token || !otherStudent) return;
    const res = await apiFetch<{ following: boolean }>(`/api/follow/${otherStudent.id}`, token, {
      method: 'POST',
    });
    setIsFollowing(res.following);
    setFollowersCount((c) => (res.following ? c + 1 : Math.max(0, c - 1)));
  };

  if (loading) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  const fallbackOwnProfile: StudentProfile | null = isOwn
    ? {
        id: 0,
        userId: user?.id || 0,
        fullName: fullName || user?.email?.split('@')[0] || 'Student',
        collegeName: collegeName || 'CampusConnect',
        branch: branch || (user?.role === 'admin' ? 'Platform Administration' : ''),
        academicYear: academicYear || 'Second Year',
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
        contactPreferences: 'Verified campus connections',
        notificationPrefs: {
          connections: true,
          messages: true,
          rooms: true,
          meetings: true,
          deadlines: true,
        },
      }
    : null;

  const display = isOwn ? ownProfile || fallbackOwnProfile : otherStudent;
  if (!display) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-600 dark:text-slate-300">Profile not available.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!isOwn && onBackToOwn && (
        <button
          type="button"
          onClick={onBackToOwn}
          className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 cursor-pointer"
        >
          Back to My Profile
        </button>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Profile Header Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-start">
          <div className="flex items-start gap-5">
            <div className="relative">
              <Avatar
                name={display.fullName}
                fileId={display.avatarFileId}
                size="xl"
                isOnline={!isOwn ? otherStudent?.isOnline : true}
              />
              {isOwn && (
                <label
                  title="Upload profile picture"
                  className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Camera className="h-4 w-4" />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => e.target.files?.[0] && handleAvatarUpload(e.target.files[0])}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            <div>
              <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
                {display.fullName}
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {display.collegeName} <span aria-hidden="true">·</span> {display.branch}{' '}
                <span aria-hidden="true">·</span> {display.academicYear}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Contact: {display.contactPreferences}
                {!isOwn && (
                  <>
                    {' '}
                    <span aria-hidden="true">·</span> <span className="tabular-nums">{followersCount}</span> followers
                  </>
                )}
              </p>

              {/* Professional Links */}
              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold">
                {display.githubUrl && (
                  <a
                    href={display.githubUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400"
                  >
                    <Github className="h-4 w-4" /> GitHub
                  </a>
                )}
                {display.linkedinUrl && (
                  <a
                    href={display.linkedinUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400"
                  >
                    <Linkedin className="h-4 w-4" /> LinkedIn
                  </a>
                )}
                {display.portfolioUrl && (
                  <a
                    href={display.portfolioUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400"
                  >
                    <Globe className="h-4 w-4" /> Portfolio
                  </a>
                )}
                {display.websiteUrl && (
                  <a
                    href={display.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-400"
                  >
                    <ExternalLink className="h-4 w-4" /> Website
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isOwn ? (
              <>
                <button
                  type="button"
                  onClick={() => setEditing(!editing)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {editing ? 'Cancel Editing' : 'Edit Profile'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCertModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Certificate
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleToggleFollow}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {isFollowing ? 'Following' : 'Follow'}
                </button>
                {onStartDm && otherStudent && (
                  <button
                    type="button"
                    onClick={() => onStartDm(otherStudent.id)}
                    className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
                  >
                    Message
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Edit Profile Form */}
      {isOwn && editing && (
        <form
          onSubmit={handleSaveProfile}
          className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
            Edit Professional Profile
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full display name"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                College Name
              </label>
              <input
                type="text"
                value={collegeName}
                onChange={(e) => setCollegeName(e.target.value)}
                placeholder="Your college or university"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Branch / Department
              </label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="e.g. Computer Engineering"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Academic Year
              </label>
              <select
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="First Year">First Year</option>
                <option value="Second Year">Second Year</option>
                <option value="Third Year">Third Year</option>
                <option value="Final Year">Final Year</option>
                <option value="Postgraduate">Postgraduate</option>
                <option value="Faculty / Admin">Faculty / Admin</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">About Me</label>
            <textarea
              rows={3}
              value={aboutMe}
              onChange={(e) => setAboutMe(e.target.value)}
              placeholder="Summarize your technical focus, research interests, and career goals..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Technical Skills (comma-separated)
              </label>
              <input
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="TypeScript, React, PostgreSQL, PyTorch"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Areas of Interest (comma-separated)
              </label>
              <input
                type="text"
                value={interestsText}
                onChange={(e) => setInterestsText(e.target.value)}
                placeholder="Distributed Systems, Robotics, FinTech"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">GitHub URL</label>
              <input
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/username"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">LinkedIn URL</label>
              <input
                type="url"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                placeholder="https://linkedin.com/in/username"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Portfolio URL</label>
              <input
                type="url"
                value={portfolioUrl}
                onChange={(e) => setPortfolioUrl(e.target.value)}
                placeholder="https://portfolio.dev"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Personal Website URL</label>
              <input
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://yourwebsite.com"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Contact Preferences
              </label>
              <input
                type="text"
                value={contactPreferences}
                onChange={(e) => setContactPreferences(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Achievements (one per line)
            </label>
            <textarea
              rows={3}
              value={achievementsText}
              onChange={(e) => setAchievementsText(e.target.value)}
              placeholder="Smart India Hackathon 2025 Finalist&#10;Dean's Academic Merit List"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          {/* Add Project Inline */}
          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">Projects ({projects.length})</h3>
            {projects.map((p, idx) => (
              <div key={idx} className="mt-2 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>
                  <strong>{p.title}</strong> — {p.description}
                </span>
                <button
                  type="button"
                  onClick={() => setProjects(projects.filter((_, i) => i !== idx))}
                  className="text-red-600 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                placeholder="Project title"
                value={projTitle}
                onChange={(e) => setProjTitle(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <input
                type="text"
                placeholder="Short description"
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <div className="flex gap-2">
                <input
                  type="url"
                  placeholder="Repo/Demo URL"
                  value={projUrl}
                  onChange={(e) => setProjUrl(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!projTitle.trim()) return;
                    setProjects([...projects, { title: projTitle.trim(), description: projDesc.trim(), url: projUrl.trim() }]);
                    setProjTitle('');
                    setProjDesc('');
                    setProjUrl('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 shrink-0 cursor-pointer dark:border-slate-700"
                >
                  <FolderPlus className="h-3.5 w-3.5" /> Add
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-900 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {/* Profile Content Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">About</h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {display.aboutMe || 'No summary added yet.'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">Projects</h2>
            {display.projects.length ? (
              <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {display.projects.map((p, idx) => (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{p.title}</h3>
                      {p.url && (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
                        >
                          View <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{p.description}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-500">No projects listed yet.</p>
            )}
          </div>

          {/* Certificates Showcase */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Verified Certificates ({certificates.length})
                </h2>
              </div>
            </div>

            {certificates.length ? (
              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                {certificates.map((cert) => {
                  const url = protectedFileUrl(cert.fileId, token);
                  return (
                    <div key={cert.id} className="flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{cert.title}</h3>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {cert.issuingOrg} <span aria-hidden="true">·</span> Issued {cert.issueDate}
                        </p>
                        {cert.description && (
                          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{cert.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {url && (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                          >
                            <FileText className="h-3.5 w-3.5" /> View File
                          </a>
                        )}
                        {isOwn && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCertificate(cert.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Delete certificate"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-500">No certificates uploaded yet.</p>
            )}
          </div>
        </div>

        {/* Right 5 Columns: Skills, Interests, Achievements, Clubs */}
        <div className="space-y-6 lg:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
              Technical Skills
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {display.skills.length ? display.skills.join(' · ') : 'No skills added yet.'}
            </p>

            <h3 className="mt-5 font-display text-sm font-bold text-slate-950 dark:text-white">
              Areas of Interest
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {display.interests.length ? display.interests.join(' · ') : 'No interests added yet.'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">Achievements</h2>
            {display.achievements.length ? (
              <ul className="mt-2 space-y-2 text-sm text-slate-700 dark:text-slate-300">
                {display.achievements.map((a, i) => (
                  <li key={i} className="border-b border-slate-100 pb-2 last:border-0 dark:border-slate-800">
                    {a}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-500">No achievements added yet.</p>
            )}
          </div>

          {!isOwn && clubs.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                Club Memberships
              </h2>
              <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">
                {clubs.map((c) => c.name).join(' · ')}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Add Certificate Modal */}
      {showCertModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleUploadCertificate}
            className="w-full max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Upload Certificate (PDF, JPG, PNG)
            </h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Certificate Title *
              </label>
              <input
                type="text"
                required
                value={certTitle}
                onChange={(e) => setCertTitle(e.target.value)}
                placeholder="e.g. Google Cloud Associate Engineer"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Issuing Organization *
                </label>
                <input
                  type="text"
                  required
                  value={certOrg}
                  onChange={(e) => setCertOrg(e.target.value)}
                  placeholder="e.g. Google Cloud"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Issue Date *
                </label>
                <input
                  type="date"
                  required
                  value={certDate}
                  onChange={(e) => setCertDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Description</label>
              <textarea
                rows={2}
                value={certDesc}
                onChange={(e) => setCertDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Certificate File (PDF, JPG, PNG) *
              </label>
              <input
                type="file"
                required
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => setCertFile(e.target.files?.[0] || null)}
                className="mt-1 w-full text-xs text-slate-600 dark:text-slate-300"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCertModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer dark:bg-blue-600"
              >
                Upload Certificate
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
