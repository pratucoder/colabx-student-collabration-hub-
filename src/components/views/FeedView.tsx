import React, { useEffect, useState } from 'react';
import {
  Award,
  Bookmark,
  ExternalLink,
  Flag,
  Github,
  Heart,
  ImagePlus,
  Linkedin,
  MessageCircle,
  Send,
  Share2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, apiFormFetch, protectedFileUrl } from '../../lib/api.ts';
import type { CertificateItem, FeedPost } from '../../types/campus.ts';
import { Avatar } from '../shared/Avatar.tsx';

interface FeedViewProps {
  onViewStudent: (studentId: number) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({ onViewStudent }) => {
  const { token } = useAuth();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [myCerts, setMyCerts] = useState<CertificateItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'project' | 'certificate' | 'achievement' | 'following' | 'saved'>('all');
  const [loading, setLoading] = useState(true);

  // Composer
  const [content, setContent] = useState('');
  const [postType, setPostType] = useState<'update' | 'project' | 'certificate' | 'achievement'>('update');
  const [githubLink, setGithubLink] = useState('');
  const [linkedinLink, setLinkedinLink] = useState('');
  const [certificateId, setCertificateId] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [posting, setPosting] = useState(false);

  // Comments input map
  const [commentInputs, setCommentInputs] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const loadFeed = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [feedRes, profRes] = await Promise.all([
        apiFetch<{ posts: FeedPost[] }>(`/api/posts?filter=${filter}`, token),
        apiFetch<{ certificates: CertificateItem[] }>('/api/profile/me', token),
      ]);
      setPosts(feedRes.posts);
      setMyCerts(profRes.certificates);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFeed();
  }, [token, filter]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !content.trim()) return;
    setPosting(true);
    try {
      const fd = new FormData();
      fd.append('content', content);
      fd.append('postType', postType);
      if (githubLink.trim()) fd.append('githubLink', githubLink.trim());
      if (linkedinLink.trim()) fd.append('linkedinLink', linkedinLink.trim());
      if (certificateId) fd.append('certificateId', certificateId);
      if (mediaFile) fd.append('media', mediaFile);

      const res = await apiFormFetch('/api/posts', token, fd);
      if (res.ok) {
        setContent('');
        setGithubLink('');
        setLinkedinLink('');
        setCertificateId('');
        setMediaFile(null);
        await loadFeed();
      } else {
        const errData = await res.json().catch(() => ({}));
        setNotice(errData.error || 'Could not publish post.');
      }
    } finally {
      setPosting(false);
    }
  };

  const toggleLike = async (postId: number) => {
    if (!token) return;
    const res = await apiFetch<{ liked: boolean }>(`/api/posts/${postId}/like`, token, { method: 'POST' });
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, likedByMe: res.liked, likesCount: res.liked ? p.likesCount + 1 : Math.max(0, p.likesCount - 1) }
          : p
      )
    );
  };

  const toggleSave = async (postId: number) => {
    if (!token) return;
    const res = await apiFetch<{ saved: boolean }>(`/api/posts/${postId}/save`, token, { method: 'POST' });
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, savedByMe: res.saved } : p)));
  };

  const handleShare = async (postId: number) => {
    if (!token) return;
    const res = await apiFetch<{ sharesCount: number }>(`/api/posts/${postId}/share`, token, { method: 'POST' });
    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, sharesCount: res.sharesCount } : p)));
    setNotice('Post share recorded.');
  };

  const handleComment = async (postId: number) => {
    const text = commentInputs[postId]?.trim();
    if (!token || !text) return;
    const res = await apiFetch<{ comment: FeedPost['comments'][0] }>(`/api/posts/${postId}/comments`, token, {
      method: 'POST',
      body: JSON.stringify({ content: text }),
    });
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, comments: [...p.comments, res.comment] } : p))
    );
    setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
  };

  const handleReportPost = async (postId: number) => {
    if (!token) return;
    await apiFetch('/api/reports', token, {
      method: 'POST',
      body: JSON.stringify({ targetType: 'post', targetId: postId, reason: 'Reported from Community Feed' }),
    });
    setNotice('Post reported to CampusConnect administrators.');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Post Composer */}
      <form
        onSubmit={handlePublish}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-lg font-bold text-slate-950 dark:text-white">
            Community Feed
          </h1>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(['update', 'project', 'certificate', 'achievement'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setPostType(t)}
                className={`rounded-md px-3 py-1 text-xs font-semibold capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                  postType === t
                    ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <textarea
          rows={3}
          required
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Share a project demo, GitHub repo, newly earned certificate, or milestone with verified peers..."
          className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="url"
            value={githubLink}
            onChange={(e) => setGithubLink(e.target.value)}
            placeholder="GitHub repository URL (optional)"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
          <input
            type="url"
            value={linkedinLink}
            onChange={(e) => setLinkedinLink(e.target.value)}
            placeholder="LinkedIn post URL (optional)"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
          <select
            value={certificateId}
            onChange={(e) => setCertificateId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="">Attach certificate (optional)</option>
            {myCerts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600 hover:text-blue-700 dark:text-slate-300">
            <ImagePlus className="h-4 w-4" />
            <span>{mediaFile ? mediaFile.name : 'Attach Image or PDF'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setMediaFile(e.target.files?.[0] || null)}
              className="hidden"
            />
          </label>

          <button
            type="submit"
            disabled={posting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer dark:bg-blue-600"
          >
            <Send className="h-3.5 w-3.5" />
            {posting ? 'Publishing...' : 'Publish Post'}
          </button>
        </div>
      </form>

      {notice && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-medium text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      {/* Feed Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800/70">
        {(
          [
            ['all', 'All Posts'],
            ['following', 'Following'],
            ['project', 'Projects'],
            ['certificate', 'Certificates'],
            ['achievement', 'Achievements'],
            ['saved', 'Saved'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setFilter(val)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              filter === val
                ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Posts List */}
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
      ) : posts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No posts match this filter yet.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {posts.map((post) => {
            const mediaUrl = protectedFileUrl(post.mediaFileId, token);
            const certUrl = protectedFileUrl(post.certificate?.fileId, token);
            return (
              <article
                key={post.id}
                className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => post.author && onViewStudent(post.author.id)}
                    className="flex items-center gap-3 text-left cursor-pointer"
                  >
                    <Avatar
                      name={post.author?.fullName || 'Student'}
                      fileId={post.author?.avatarFileId}
                      size="md"
                      isOnline={post.author?.isOnline}
                    />
                    <div>
                      <p className="text-sm font-bold text-slate-950 hover:underline dark:text-white">
                        {post.author?.fullName || 'Verified Student'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {post.author?.collegeName} · {post.author?.branch} · {post.postType} ·{' '}
                        {new Date(post.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleReportPost(post.id)}
                    title="Report post"
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Flag className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {post.content}
                </p>

                {(post.githubLink || post.linkedinLink) && (
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-xs font-semibold">
                    {post.githubLink && (
                      <a
                        href={post.githubLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300"
                      >
                        <Github className="h-4 w-4" /> GitHub Repository <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {post.linkedinLink && (
                      <a
                        href={post.linkedinLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-700 dark:text-slate-300"
                      >
                        <Linkedin className="h-4 w-4" /> LinkedIn Post <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}

                {post.certificate && (
                  <div className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center gap-2.5">
                      <Award className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          {post.certificate.title}
                        </p>
                        <p className="text-xs text-slate-500">
                          {post.certificate.issuingOrg} · {post.certificate.issueDate}
                        </p>
                      </div>
                    </div>
                    {certUrl && (
                      <a
                        href={certUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
                      >
                        View Credential
                      </a>
                    )}
                  </div>
                )}

                {mediaUrl && (
                  <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                    <img
                      src={mediaUrl}
                      alt="Post attachment"
                      referrerPolicy="no-referrer"
                      className="max-h-96 w-full object-cover"
                    />
                  </div>
                )}

                {/* Engagement Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-3 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  <div className="flex items-center gap-5">
                    <button
                      type="button"
                      onClick={() => toggleLike(post.id)}
                      className={`inline-flex items-center gap-1.5 cursor-pointer ${
                        post.likedByMe ? 'text-blue-700 dark:text-blue-400' : 'hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Heart className="h-4 w-4" />
                      <span className="tabular-nums">{post.likesCount}</span> Likes
                    </button>
                    <span className="inline-flex items-center gap-1.5">
                      <MessageCircle className="h-4 w-4" />
                      <span className="tabular-nums">{post.comments.length}</span> Comments
                    </span>
                    <button
                      type="button"
                      onClick={() => handleShare(post.id)}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <Share2 className="h-4 w-4" />
                      <span className="tabular-nums">{post.sharesCount}</span> Shares
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleSave(post.id)}
                    className={`inline-flex items-center gap-1.5 cursor-pointer ${
                      post.savedByMe ? 'text-violet-700 dark:text-violet-400' : 'hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Bookmark className="h-4 w-4" />
                    {post.savedByMe ? 'Saved' : 'Save'}
                  </button>
                </div>

                {/* Comments */}
                <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                  {post.comments.map((c) => (
                    <div key={c.id} className="text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {c.author?.fullName || 'Student'}:{' '}
                      </span>
                      <span>{c.content}</span>
                    </div>
                  ))}
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={commentInputs[post.id] || ''}
                      onChange={(e) => setCommentInputs({ ...commentInputs, [post.id]: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleComment(post.id);
                        }
                      }}
                      placeholder="Write a comment..."
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleComment(post.id)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:text-slate-200"
                    >
                      Reply
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
