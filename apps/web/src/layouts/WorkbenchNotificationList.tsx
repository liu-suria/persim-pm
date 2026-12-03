import type { NotificationRecord } from '@persim/shared';
import { ReadError } from '../components/ui/ReadError';


import type { NotificationReadStatus } from '../lib/inbox';
import { formatTimestamp } from '../lib/format';

export function WorkbenchNotificationList({ items, status, onSelect, onRefresh }: {
  items: NotificationRecord[];
  status: NotificationReadStatus;
  onSelect: (item: NotificationRecord) => void;
  onRefresh: () => void;
}) {
  return <>
    {status === 'failed' && <ReadError message={items.length ? '通知读取失败，以下是上次读取的记录。' : '通知读取失败'} retry={onRefresh} />}
    {status === 'loading' && !items.length && <p role="status" className="py-10 text-center text-xs text-stone-500">正在读取通知…</p>}
    {status === 'ready' && !items.length && <p className="py-10 text-center text-xs text-stone-500">暂无站内通知。项目动态会显示在这里。</p>}
    {items.map(item => (
      <button key={item.id} type="button" onClick={() => onSelect(item)}
        className={`flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition hover:bg-canvas ${item.isRead ? 'opacity-75' : 'bg-brand-soft/30'}`}>
        <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.isRead ? 'bg-stone-300' : 'bg-brand'}`} />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-xs font-semibold text-stone-900">{item.isRead ? '已读' : '未读'} · {item.title}</span>
          {item.body && <span className="line-clamp-2 text-[11px] leading-relaxed text-stone-500">{item.body}</span>}
          <time dateTime={item.createdAt} className="block text-[10px] text-stone-500">{formatTimestamp(item.createdAt)}</time>
        </span>
      </button>
    ))}
  </>;
}
