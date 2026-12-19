import { handleSocialApi } from './firestoreSocialApi.ts';
import { handleRoomsAndAdminApi } from './firestoreRoomsApi.ts';
import { getFileStorageKey } from './firestoreCore.ts';

export async function apiFetch<T = unknown>(
  path: string,
  token: string | null,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const url = new URL(path, 'http://local');

  const social = await handleSocialApi(url.pathname, url.searchParams, method, options);
  if (social.handled) {
    return social.data as T;
  }

  const rooms = await handleRoomsAndAdminApi(url.pathname, url.searchParams, method, options);
  if (rooms.handled) {
    return rooms.data as T;
  }

  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function apiFormFetch(path: string, token: string | null, formData: FormData): Promise<Response> {
  try {
    const data = await apiFetch(path, token, { method: 'POST', body: formData });
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Request failed.';
    return new Response(JSON.stringify({ error: msg }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export function protectedFileUrl(fileId: number | null | undefined, token: string | null): string | null {
  if (!fileId || !token) return null;
  const key = getFileStorageKey(fileId);
  if (!key) return null;
  return `/api/files/${encodeURIComponent(key)}?token=${encodeURIComponent(token)}`;
}
