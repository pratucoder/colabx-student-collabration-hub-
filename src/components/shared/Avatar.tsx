import React, { useState } from 'react';
import { protectedFileUrl } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';

interface AvatarProps {
  name: string;
  fileId?: number | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
}

export const Avatar: React.FC<AvatarProps> = ({ name, fileId, size = 'md', isOnline }) => {
  const { token } = useAuth();
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'h-8 w-8 text-xs'
      : size === 'lg'
      ? 'h-14 w-14 text-base'
      : size === 'xl'
      ? 'h-20 w-20 text-xl'
      : 'h-10 w-10 text-sm';

  const initials = (name || 'CC')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const url = !imgFailed ? protectedFileUrl(fileId, token) : null;

  return (
    <div className="relative inline-flex shrink-0">
      {url ? (
        <img
          src={url}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${dims} rounded-full border border-slate-200 object-cover dark:border-slate-700`}
        />
      ) : (
        <div
          className={`${dims} flex items-center justify-center rounded-full border border-slate-200 bg-indigo-900 font-display font-semibold text-white dark:border-slate-700 dark:bg-blue-700`}
        >
          {initials || 'CC'}
        </div>
      )}
      {typeof isOnline === 'boolean' && (
        <span
          title={isOnline ? 'Online' : 'Offline'}
          className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 ${
            isOnline ? 'bg-emerald-500' : 'bg-slate-400'
          }`}
        />
      )}
    </div>
  );
};
