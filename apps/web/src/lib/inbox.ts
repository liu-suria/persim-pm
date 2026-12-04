export type NotificationReadStatus = 'loading' | 'ready' | 'failed';

export interface Inbox<T> {
  items: T[];
  unreadCount: number;
}

/** Apply an acknowledged read exactly once, even when a refresh or another click finished first. */
export function markInboxRead<T extends { id: string; isRead: boolean }>(inbox: Inbox<T>, id: string): Inbox<T> {
  if (!inbox.items.some(item => item.id === id && !item.isRead)) return inbox;
  return {
    items: inbox.items.map(item => item.id === id ? { ...item, isRead: true } : item),
    unreadCount: Math.max(0, inbox.unreadCount - 1),
  };
}

/**
 * Whether a failed notification read invalidates the viewer's cached inbox/badge:
 * - 401/403 (polling landed in the gap between logout and next login)
 * - VIEWER_CHANGED (cookie switched to another user)
 * - VIEWER_UNKNOWN (reverse proxy stripped X-Review-Viewer, cannot trust viewer identity)
 */
export function shouldClearInboxOnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; code?: unknown; data?: { code?: unknown } };
  const code = e.data?.code ?? e.code;
  return (
    e.status === 401 ||
    e.status === 403 ||
    code === 'VIEWER_CHANGED' ||
    code === 'VIEWER_UNKNOWN'
  );
}
