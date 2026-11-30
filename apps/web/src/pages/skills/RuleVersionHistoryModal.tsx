import { useEffect, useRef, useState } from 'react';
import { History, Loader2, RotateCcw, X } from 'lucide-react';
import { api, type KnowledgeRuleItem, type RuleVersionItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { confirmMessage } from '../../components/ui/feedback';

interface RuleVersionHistoryModalProps {
  rule: KnowledgeRuleItem | null;
  canWrite: boolean;
  onClose: () => void;
  onRuleUpdated: (updated: KnowledgeRuleItem) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function formatShortTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function RuleVersionHistoryModal({
  rule,
  canWrite,
  onClose,
  onRuleUpdated,
  onNotify,
}: RuleVersionHistoryModalProps) {
  const [loadedRuleId, setLoadedRuleId] = useState<string | null>(null);
  const [versions, setVersions] = useState<RuleVersionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);
  const loadSeqRef = useRef(0);
  const activeRuleIdRef = useRef<string | null>(null);
  activeRuleIdRef.current = rule?.id ?? null;

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    setVersions([]);
    setLoadedRuleId(null);
    setRollingBackVersion(null);
    if (!rule) {
      setLoading(false);
      return;
    }
    const targetRuleId = rule.id;
    setLoading(true);
    api
      .listRuleVersions(targetRuleId)
      .then((list) => {
        if (seq !== loadSeqRef.current || activeRuleIdRef.current !== targetRuleId) return;
        setVersions(list);
        setLoadedRuleId(targetRuleId);
      })
      .catch((err) => {
        if (seq !== loadSeqRef.current || activeRuleIdRef.current !== targetRuleId) return;
        onNotify?.(err instanceof Error ? err.message : '加载规则版本历史失败', 'error');
      })
      .finally(() => {
        if (seq === loadSeqRef.current) setLoading(false);
      });
  }, [rule?.id, onNotify]);

  if (!rule) return null;

  const isCurrentLoaded = loadedRuleId === rule.id;

  const handleRollback = async (targetRuleId: string, targetTitle: string, version: number) => {
    if (activeRuleIdRef.current !== targetRuleId || !isCurrentLoaded) return;
    if (!(await confirmMessage(`将规则「${targetTitle}」的 v${version} 保存为待审草稿？`))) return;
    if (activeRuleIdRef.current !== targetRuleId) return;
    setRollingBackVersion(version);
    try {
      const updated = await api.rollbackRuleVersion(targetRuleId, version, `回滚至 v${version}`);
      onRuleUpdated(updated);
      if (activeRuleIdRef.current === targetRuleId) {
        const list = await api.listRuleVersions(updated.id).catch(() => versions);
        if (activeRuleIdRef.current === targetRuleId) {
          setVersions(list);
          setLoadedRuleId(targetRuleId);
        }
      }
      onNotify?.(`已将 v${version} 保存为待审草稿`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '回滚规则版本失败', 'error');
    } finally {
      setRollingBackVersion(null);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/40" onClick={onClose} />
      <div className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">
              规则版本历史 · {rule.title}
            </h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading || !isCurrentLoaded ? (
            <div className="py-10 text-center text-xs text-stone-400">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在加载版本历史...
            </div>
          ) : versions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line py-10 text-center space-y-1.5">
              <History className="w-7 h-7 text-stone-300 mx-auto" />
              <div className="text-xs font-semibold text-stone-600">暂无历史版本快照</div>
              <p className="text-[11px] text-stone-400">
                选择历史正文可创建待审草稿，确认后生效。
              </p>
            </div>
          ) : (
            versions.map((ver, idx) => (
              <div
                key={ver.id || ver.version}
                className="rounded-xl border border-line bg-canvas/40 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-white border border-line text-brand-ink">
                      v{ver.version}
                    </span>
                    {idx === 0 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                        最新快照
                      </span>
                    )}
                    <span className="text-xs font-semibold text-stone-900">{ver.title}</span>
                  </div>
                  {canWrite && <Button
                    variant="soft"
                    size="xs"
                    icon={RotateCcw}
                    loading={rollingBackVersion === ver.version}
                    disabled={rollingBackVersion !== null}
                    onClick={() => void handleRollback(rule.id, rule.title, ver.version)}
                  >
                    <span>用此版本创建草稿</span>
                  </Button>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                  <span>操作人：{ver.changedBy || 'pm'}</span>
                  <span>时间：{formatShortTime(ver.createdAt)}</span>
                  {ver.reason && <span>说明：{ver.reason}</span>}
                </div>
                <pre className="rounded-lg border border-line/80 bg-white p-3 text-[11px] font-mono text-stone-700 whitespace-pre-wrap break-words max-h-40 overflow-y-auto leading-relaxed">
                  {ver.content}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
