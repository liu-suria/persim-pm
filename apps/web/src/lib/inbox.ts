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
