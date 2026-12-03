import type { NotificationRecord } from '@persim/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { markInboxRead, type Inbox, type NotificationReadStatus } from '../lib/inbox';
import { errorText } from '@persim/shared';

const emptyInbox: Inbox<NotificationRecord> = { items: [], unreadCount: 0 };

export function useWorkbenchInbox(notify: (message: string, tone: 'error') => void) {
  const [inbox, setInbox] = useState(emptyInbox);
  const [notificationStatus, setStatus] = useState<NotificationReadStatus>('loading');
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const generation = useRef(0);
  const acknowledgedWrites = useRef(0);
  const bulkPending = useRef(false);
  const pending = useRef(new Set<string>());

  const refreshNotifications = useCallback(async () => {
    const request = ++generation.current;
    const before = acknowledgedWrites.current;
    setStatus('loading');
    try {
      const result = await api.listNotifications({ limit: 30 });
      if (request !== generation.current || before !== acknowledgedWrites.current) return;
      setInbox(result);
      setStatus('ready');
    } catch (error) {
      if (request !== generation.current) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) setInbox(emptyInbox);
      setStatus('failed');
    }
  }, []);

  useEffect(() => {
    void refreshNotifications();
    const timer = window.setInterval(refreshNotifications, 45_000);
    return () => {
      generation.current++;
      window.clearInterval(timer);
    };
  }, [refreshNotifications]);

  const markRead = useCallback(async (id: string) => {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    try {
      await api.markNotificationRead(id);
      ++acknowledgedWrites.current;
      setInbox(prev => markInboxRead(prev, id));
      setStatus(prev => prev === 'loading' ? 'ready' : prev);
    } catch (error) {
      notify(errorText(error, '标记已读失败，请重试'), 'error');
    } finally {
      pending.current.delete(id);
    }
  }, [notify]);

  const markAllRead = useCallback(async () => {
    if (bulkPending.current) return;
    bulkPending.current = true;
    setMarkingAllRead(true);
    try {
      await api.markAllNotificationsRead();
      ++acknowledgedWrites.current;
      setInbox(prev => ({ items: prev.items.map(n => ({ ...n, isRead: true })), unreadCount: 0 }));
      setStatus(prev => prev === 'loading' ? 'ready' : prev);
    } catch (error) {
      notify(errorText(error, '标记已读失败'), 'error');
    } finally {
      bulkPending.current = false;
      setMarkingAllRead(false);
    }
  }, [notify]);

  return { ...inbox, notificationStatus, markingAllRead, refreshNotifications, markRead, markAllRead };
}
