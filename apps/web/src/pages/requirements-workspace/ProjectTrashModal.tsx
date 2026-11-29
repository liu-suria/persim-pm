import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useState } from 'react';
import type { ProjectTrashResponse } from '@persim/shared';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';

function formatDeletedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false });
}

/**
 * v2.7.14: project-level trash for requirements and prototype pages. Deleting moves items here
 * (drafts, milestones and work-order links are kept); restore brings them back, purge is final.
 */
export function ProjectTrashModal({
  projectId,
  onClose,
  onRestored,
  onNotify,
}: {
  projectId: string;
  onClose: () => void;
  /** Called after a restore so the workspace can reload its lists. */
  onRestored: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [trash, setTrash] = useState<ProjectTrashResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setTrash(await api.listProjectTrash(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载回收站失败');
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (kind: 'requirement' | 'page', id: string, label: string) => {
    setBusyId(id);
    try {
      const res = await api.restoreTrashItem(kind, id);
      onNotify(
        kind === 'requirement' && res.restoredPages > 0
          ? `已恢复「${label}」及 ${res.restoredPages} 个原型页`
          : `已恢复「${label}」`,
        'success'
      );
      onRestored();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const purge = async (kind: 'requirement' | 'page', id: string, label: string) => {
    const what = kind === 'requirement' ? '需求及其全部原型页与里程碑' : '原型页及其里程碑';
    if (!(await confirmMessage(`彻底删除「${label}」？\n${what}将被永久清除，无法恢复。`, { confirmLabel: '彻底删除', cancelLabel: '保留在回收站', danger: true }))) return;
    setBusyId(id);
    try {
      await api.purgeTrashItem(kind, id);
      onNotify(`已彻底删除「${label}」`, 'info');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '彻底删除失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const empty = trash && trash.requirements.length === 0 && trash.pages.length === 0;

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="需求回收站"
        className="relative w-full max-w-2xl max-h-[86vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">回收站</h3>
          </div>
          <Button icon={X} iconOnly aria-label="关闭回收站" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          <p className="text-stone-500 leading-relaxed">
            移入回收站后，评审站与 MCP 会隐藏这些内容。恢复可找回原件、里程碑和工单关联。
          </p>

          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-700 flex items-center justify-between gap-2">
              <span>{error}</span>
              <Button onClick={() => void load()}>重试</Button>
            </div>
          ) : !trash ? (
            <div className="py-10 text-center text-stone-400">正在加载回收站...</div>
          ) : empty ? (
            <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-stone-500">
              回收站为空
            </div>
          ) : (
            <>
              {trash.requirements.length > 0 && (
                <section className="space-y-2">
                  <h4 className="font-semibold text-stone-700">需求（{trash.requirements.length}）</h4>
                  {trash.requirements.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-stone-200/80 p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-stone-900 truncate">
                          <span className="font-mono text-brand mr-1.5">{r.code}</span>
                          {r.title}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {formatDeletedAt(r.deletedAt)} 删除 · 含 {r.pageCount} 个原型页
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          icon={RotateCcw}
                          loading={busyId === r.id}
                          disabled={busyId !== null}
                          onClick={() => void restore('requirement', r.id, `${r.code} ${r.title}`)}
                        >
                          恢复
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busyId !== null}
                          onClick={() => void purge('requirement', r.id, `${r.code} ${r.title}`)}
                        >
                          彻底删除
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {trash.pages.length > 0 && (
                <section className="space-y-2">
                  <h4 className="font-semibold text-stone-700">原型页（{trash.pages.length}）</h4>
                  {trash.pages.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-stone-200/80 p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-stone-900 truncate">
                          <span className="font-mono text-brand mr-1.5">{p.code}</span>
                          {p.title}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {formatDeletedAt(p.deletedAt)} 删除 · 所属需求 {p.requirementCode} {p.requirementTitle}
                          {p.requirementDeleted ? '（需求也在回收站，需先恢复需求）' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          icon={RotateCcw}
                          loading={busyId === p.id}
                          disabled={busyId !== null || p.requirementDeleted}
                          title={p.requirementDeleted ? '请先恢复所属需求' : undefined}
                          onClick={() => void restore('page', p.id, `${p.code} ${p.title}`)}
                        >
                          恢复
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busyId !== null}
                          onClick={() => void purge('page', p.id, `${p.code} ${p.title}`)}
                        >
                          彻底删除
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
