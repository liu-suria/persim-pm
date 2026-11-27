import { useEffect, useRef, useState } from 'react';
import { BookOpen, Command, FileText, FolderKanban, Layout, Plus, Search, Settings, Wrench, X } from 'lucide-react';
import { requestJson } from '../lib/api/client';

export interface CommandPaletteItem {
  kind: 'project' | 'requirement' | 'page' | 'work_order' | 'skill' | 'action';
  id: string;
  projectId?: string;
  requirementId?: string;
  code?: string;
  title: string;
  subtitle?: string;
  actionId?: string;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onSelectItem: (item: CommandPaletteItem) => void;
}

const QUICK_ACTIONS: CommandPaletteItem[] = [
  { kind: 'action', id: 'act-new-project', actionId: 'new_project', title: '新建项目', subtitle: '快速创建新产品项目工作台' },
  { kind: 'action', id: 'act-skills', actionId: 'open_skills', title: '打开技能与提示词库', subtitle: '220+ 技能目录、ZIP/GitHub 导入与规则管理' },
  { kind: 'action', id: 'act-settings', actionId: 'open_settings', title: '打开系统设置', subtitle: '网络代理、异地备份、Webhook、安全与日志' },
  { kind: 'action', id: 'act-connect', actionId: 'connect_agent', title: '连接 AI 编程工具（MCP）', subtitle: '配对 Claude Code / Codex / Cursor' },
];

export function CommandPaletteModal({ open, onClose, onSelectItem }: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [remoteItems, setRemoteItems] = useState<CommandPaletteItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seq = ++seqRef.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await requestJson<{ items: CommandPaletteItem[] }>(
          `/api/system/command-search?q=${encodeURIComponent(query.trim())}&limit=16`
        );
        if (seq === seqRef.current) {
          setRemoteItems(res.items ?? []);
          setActiveIdx(0);
        }
      } catch {
        if (seq === seqRef.current) setRemoteItems([]);
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, query.trim() ? 140 : 0);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const qLower = query.trim().toLowerCase();
  const matchedActions = qLower
    ? QUICK_ACTIONS.filter((a) => a.title.toLowerCase().includes(qLower) || (a.subtitle ?? '').toLowerCase().includes(qLower))
    : QUICK_ACTIONS;
  const combined = [...remoteItems, ...matchedActions];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (combined.length > 0 ? (prev + 1) % combined.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (combined.length > 0 ? (prev - 1 + combined.length) % combined.length : 0));
    } else if (e.key === 'Enter' && combined[activeIdx]) {
      e.preventDefault();
      onSelectItem(combined[activeIdx]!);
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const renderIcon = (kind: CommandPaletteItem['kind']) => {
    if (kind === 'project') return <FolderKanban className="w-4 h-4 text-brand" />;
    if (kind === 'page') return <Layout className="w-4 h-4 text-indigo-600" />;
    if (kind === 'requirement') return <FileText className="w-4 h-4 text-emerald-600" />;
    if (kind === 'work_order') return <Wrench className="w-4 h-4 text-amber-600" />;
    if (kind === 'skill') return <BookOpen className="w-4 h-4 text-violet-600" />;
    if (kind === 'action') return <Plus className="w-4 h-4 text-stone-600" />;
    return <Settings className="w-4 h-4 text-stone-500" />;
  };

  return (
    <div className="ui-overlay fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] p-4">
      <div className="absolute inset-0 bg-stone-900/45 backdrop-blur-[1px]" onClick={onClose} />
      <div
        className="relative w-full max-w-xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-line bg-canvas/60">
          <Search className="w-4 h-4 text-stone-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="跨项目搜索页面编号（如 C-001）、需求、工单、技能或快捷命令..."
            className="flex-1 bg-transparent text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center gap-0.5 rounded border border-line bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-500">
            <Command className="w-2.5 h-2.5" />K
          </kbd>
          <button type="button" onClick={onClose} aria-label="关闭命令面板" className="p-1 rounded text-stone-400 hover:text-stone-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto divide-y divide-stone-100">
          {combined.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              {loading ? '搜索中...' : '未找到匹配的页面、需求或命令'}
            </div>
          ) : (
            combined.map((item, idx) => (
              <button
                key={`${item.kind}-${item.id}`}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onSelectItem(item);
                  onClose();
                }}
                className={`w-full px-4 py-2.5 flex items-center gap-3 text-left transition ${
                  idx === activeIdx ? 'bg-brand-soft/60' : 'hover:bg-canvas'
                }`}
              >
                <span className="shrink-0">{renderIcon(item.kind)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {item.code && (
                      <span className="font-mono text-[11px] font-bold text-stone-500 shrink-0">{item.code}</span>
                    )}
                    <span className="text-xs font-semibold text-stone-900 truncate">{item.title}</span>
                  </div>
                  {item.subtitle && <div className="text-[11px] text-stone-500 truncate">{item.subtitle}</div>}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
