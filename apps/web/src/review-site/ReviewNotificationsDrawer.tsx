import { markInboxRead, type Inbox } from '../lib/inbox';
import { formatMonthDayTime } from '../lib/format';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  CheckCheck,
  FileText,
  GitCommitHorizontal,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react';
import type { MainSelection } from './types';

export interface ReviewNotificationItem {
  id: string;
  projectId: string | null;
  type: string;
  title: string;
  body: string;
  targetTab?: string;
  targetId?: string | null;
  entityType?: string;
  entityId?: string | null;
  isRead: boolean;
  createdAt: string;
}

interface ReviewNotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  brandColor: string;
  onUnreadCountChange?: (count: number) => void;
  onNavigate?: (target: MainSelection) => void;
  onOpenAnnotations?: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

const formatTime = formatMonthDayTime;

function getTypeMeta(type: string) {
  switch (type) {
    case 'release_published':
      return {
        label: '发版通知',
        icon: Rocket,
        badge: 'bg-emerald-50 text-emerald-700',
      };
    case 'status_changed':
      return {
        label: '状态更新',
        icon: GitCommitHorizontal,
        badge: 'bg-sky-50 text-sky-700',
      };
    case 'requirement_updated':
      return {
        label: '需求更新',
        icon: FileText,
        badge: 'bg-violet-50 text-violet-700',
      };
    case 'page_updated':
      return {
        label: '页面更新',
        icon: Layers,
        badge: 'bg-review-50 text-review-700',
      };
    case 'review_annotation':
    case 'review_annotation_comment':
      return {
        label: '评论',
        icon: MessageSquare,
        badge: 'bg-amber-50 text-amber-700',
      };
    default:
      return {
        label: '系统消息',
        icon: Bell,
        badge: 'bg-slate-100 text-slate-600',
      };
  }
}

export function ReviewNotificationsDrawer({
  open,
  onClose,
  projectId,
  brandColor,
  onUnreadCountChange,
  onNavigate,
  onOpenAnnotations,
  onNotify,
}: ReviewNotificationsDrawerProps) {
  const [{ items, unreadCount }, setInbox] = useState<Inbox<ReviewNotificationItem>>({ items: [], unreadCount: 0 });
  useEffect(() => { onUnreadCountChange?.(unreadCount); }, [unreadCount, onUnreadCountChange]);
  const [filter, setFilter] = useState<'unread' | 'all'>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  // Every load and every local "mark read" bumps this; a response only lands if nothing happened since.
  const fetchSeqRef = useRef(0);
  const authStoppedRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  const fetchNotifications = useCallback(async (opts: { silent?: boolean; force?: boolean } = {}) => {
    if (!projectId) return;
    if (opts.silent && authStoppedRef.current) return;
    const now = Date.now();
    // Deduplicate back-to-back mount + visibilitychange / open fetches within 3s.
    if (!opts.force && now - lastFetchAtRef.current < 3000) return;
    lastFetchAtRef.current = now;
    const seq = ++fetchSeqRef.current;
    if (!opts.silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-notifications?limit=60`,
        { credentials: 'include' }
      );
      if (res.status === 401 || res.status === 403) {
        authStoppedRef.current = true;
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `加载消息通知失败 (${res.status})`);
      }
      authStoppedRef.current = false;
      const data = (await res.json()) as {
        items?: ReviewNotificationItem[];
        unreadCount?: number;
      };
      if (seq !== fetchSeqRef.current) return;
      const list = Array.isArray(data.items) ? data.items : [];
      const count = typeof data.unreadCount === 'number' ? data.unreadCount : list.filter(i => !i.isRead).length;
      setInbox({ items: list, unreadCount: count });
    } catch (err) {
      // A background refresh never replaces what's on screen with an error.
      if (!opts.silent) setError(err instanceof Error ? err.message : '加载消息通知失败，请稍后重试');
    } finally {
      if (!opts.silent) setLoading(false);
    }
  }, [projectId]);

  // v2.14.1 (A12): keep the bell's unread count fresh while someone stays on the review site —
  // a light poll every 45s while the tab is visible, plus an immediate refresh when they come back to it.
  useEffect(() => {
    if (!projectId) return;
    const tick = () => {
      if (!document.hidden) void fetchNotifications({ silent: true });
    };
    const timer = window.setInterval(tick, 45_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [projectId, fetchNotifications]);

  useEffect(() => {
    if (projectId) {
      void fetchNotifications();
    }
  }, [projectId, open, fetchNotifications]);

  const handleMarkRead = async (item: ReviewNotificationItem) => {
    if (!item.isRead) {
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/review-notifications/${encodeURIComponent(item.id)}/read`,
          { method: 'POST', credentials: 'include' }
        );
        if (!res.ok) throw new Error(`标记已读失败（HTTP ${res.status}），请重试`);
        fetchSeqRef.current++;
        setInbox(prev => markInboxRead(prev, item.id));
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : '标记已读失败，请重试', 'err');
      }
    }

    // Jump to linked entity if available
    if (item.entityType === 'page' && item.entityId) {
      onNavigate?.({ type: 'page', id: item.entityId });
      onClose();
    } else if (item.entityType === 'requirement' && item.entityId) {
      onNavigate?.({ type: 'requirement', id: item.entityId, tab: 'overview' });
      onClose();
    } else if (item.entityType === 'version' && item.entityId) {
      onNavigate?.({ type: 'version', versionId: item.entityId });
      onClose();
    } else if (
      item.type === 'review_annotation' ||
      item.type === 'review_annotation_comment'
    ) {
      onClose();
      onOpenAnnotations?.();
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    fetchSeqRef.current += 1;
    setMarkingAll(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-notifications/read-all`,
        { method: 'POST', credentials: 'include' }
      );
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `标记全部已读失败 (${res.status})`);
      }
      fetchSeqRef.current++;
      setInbox(prev => ({ items: prev.items.map(i => ({ ...i, isRead: true })), unreadCount: 0 }));
      onNotify?.('已全部标为已读');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '标记全部已读失败', 'err');
    } finally {
      setMarkingAll(false);
    }
  };

  if (!open) return null;

  const visibleItems = filter === 'unread' ? items.filter(i => !i.isRead) : items;

  return (
    <div className="ui-overlay ui-overlay-right fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#0f172a]/25"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="消息通知"
        className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-[#d6dee6] bg-[#f8fafc] shadow-2xl"
      >
        <div className="border-b border-[#e2e8f0] bg-white px-5 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 shrink-0 text-review-700" />
              <h2 className="text-base font-bold text-[#0f172a]">消息通知</h2>
              {unreadCount > 0 && (
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600">
                  {unreadCount} 未读
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markingAll}
                  onClick={() => void handleMarkAllRead()}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                >
                  {markingAll ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3.5 w-3.5" />
                  )}
                  全部已读
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                aria-label="关闭消息通知"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 inline-flex rounded-lg bg-[#f1f5f9] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-md px-3 py-1 font-medium transition-colors ${
                filter === 'all'
                  ? 'bg-white text-[#0f172a] shadow-xs'
                  : 'text-[#64748b] hover:text-[#0f172a]'
              }`}
            >
              全部 ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`rounded-md px-3 py-1 font-medium transition-colors ${
                filter === 'unread'
                  ? 'bg-white text-[#0f172a] shadow-xs'
                  : 'text-[#64748b] hover:text-[#0f172a]'
              }`}
            >
              未读 ({unreadCount})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-2.5">
          {error && items.length > 0 && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <span className="truncate">{error}</span>
              <button
                type="button"
                onClick={() => void fetchNotifications({ force: true })}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
              >
                <RefreshCw className="h-3 w-3" />
                重试
              </button>
            </div>
          )}
          {loading && items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#64748b]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载消息...
            </div>
          ) : error && items.length === 0 ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-5 py-10 text-center space-y-3">
              <div className="text-xs font-medium text-rose-700">{error}</div>
              <button
                type="button"
                onClick={() => void fetchNotifications({ force: true })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 shadow-2xs transition hover:bg-rose-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新加载
              </button>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-white px-5 py-12 text-center">
              <Bell className="mx-auto mb-2.5 h-8 w-8 text-[#cbd5e1]" />
              <div className="text-sm font-medium text-[#334155]">
                {filter === 'unread' ? <>没有未读消息。<button onClick={() => setFilter('all')} className="underline">查看全部消息</button></> : '暂无消息通知'}
              </div>
              <p className="mt-1 text-xs text-[#64748b]">
                发版通知、需求/页面更新、状态变更和评论都会自动出现在这里。
              </p>
            </div>
          ) : (
            visibleItems.map(item => {
              const meta = getTypeMeta(item.type);
              const Icon = meta.icon;
              const canJump = Boolean(
                (item.entityType === 'page' && item.entityId) ||
                  (item.entityType === 'requirement' && item.entityId) ||
                  (item.entityType === 'version' && item.entityId) ||
                  item.type === 'review_annotation' ||
                  item.type === 'review_annotation_comment'
              );
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleMarkRead(item)}
                  className={`group w-full text-left rounded-xl border p-3.5 transition-colors ${
                    item.isRead
                      ? 'border-[#e2e8f0] bg-white/75 hover:bg-white'
                      : 'border-[#cbd5e1] bg-white shadow-2xs hover:border-[#94a3b8]'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {!item.isRead && (
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: brandColor }}
                        />
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.badge}`}
                      >
                        <Icon className="h-3 w-3" />
                        {meta.label}
                      </span>
                    </div>
                    <span className="text-[10px] text-[#94a3b8]">
                      {formatTime(item.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`text-xs leading-snug ${
                        item.isRead ? 'font-medium text-[#475569]' : 'font-semibold text-[#0f172a]'
                      }`}
                    >
                      {item.title}
                    </div>
                    {canJump && (
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#94a3b8] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#0f172a]" />
                    )}
                  </div>
                  {item.body && (
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#64748b]">
                      {item.body}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
