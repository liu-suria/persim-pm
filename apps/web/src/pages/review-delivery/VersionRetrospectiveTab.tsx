import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CheckCircle2, History, Loader2, Plus, Save } from 'lucide-react';
import type { ProjectVersionItem } from '../../lib/api';
import { lifecycleApi, type VersionRetrospective } from '../../lib/api/lifecycle';
import { useUnsavedChanges, useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { useConfigAccess } from '../../components/workbench-access';
import { Button } from '../../components/ui/Button';
import type { NotifyFn } from './types';

interface VersionRetrospectiveTabProps {
  projectId: string;
  versions: ProjectVersionItem[];
  onNotify: NotifyFn;
}

export function VersionRetrospectiveTab({ projectId, versions, onNotify }: VersionRetrospectiveTabProps) {
  const { config: canEdit } = useConfigAccess();
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [selectedVerId, setSelectedVerId] = useState<string>(() => versions[0]?.id ?? '');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retro, setRetro] = useState<VersionRetrospective | null>(null);
  const [baseline, setBaseline] = useState('');
  const [newFollowUp, setNewFollowUp] = useState('');
  const [promotingKey, setPromotingKey] = useState<string | null>(null);
  const loadSeqRef = useRef(0);
  const activeVerRef = useRef(selectedVerId);
  activeVerRef.current = selectedVerId;

  useEffect(() => {
    if (!selectedVerId && versions[0]) setSelectedVerId(versions[0].id);
  }, [selectedVerId, versions]);

  const loadRetro = useCallback(async () => {
    if (!selectedVerId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setRetro(null);
    try {
      const res = await lifecycleApi.getRetrospective(projectId, selectedVerId);
      if (seq !== loadSeqRef.current) return;
      setRetro(res.retrospective);
      setBaseline(JSON.stringify(res.retrospective));
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setRetro(null);
        setBaseline('');
        onNotify(err instanceof Error ? err.message : '加载版本复盘失败', 'error');
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [projectId, selectedVerId, onNotify]);

  useEffect(() => {
    void loadRetro();
  }, [loadRetro]);

  const isDirty = Boolean(retro && JSON.stringify(retro) !== baseline);
  useUnsavedChangesGuard(`version-retro:${projectId}`, isDirty, '版本复盘');

  const handleSelectVersion = async (nextVerId: string) => {
    if (nextVerId === selectedVerId) return;
    if (!(await confirmLeaveIfDirty('切换复盘版本'))) return;
    setSelectedVerId(nextVerId);
  };

  const handleSave = async () => {
    if (!retro || !selectedVerId || saving) return;
    const verAtSave = selectedVerId;
    const snapshotToSave = retro;
    setSaving(true);
    try {
      await lifecycleApi.saveRetrospective(projectId, verAtSave, snapshotToSave);
      if (activeVerRef.current === verAtSave) {
        setBaseline(JSON.stringify(snapshotToSave));
      }
      onNotify('版本复盘已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存复盘失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddFollowUp = () => {
    if (!retro || !newFollowUp.trim()) return;
    const key = `fu-${Date.now().toString(36)}`;
    setRetro({
      ...retro,
      followUpItems: [...retro.followUpItems, { key, title: newFollowUp.trim() }],
    });
    setNewFollowUp('');
  };

  const handlePromoteFollowUp = async (item: { key: string; title: string; promotedRequirementId?: string }) => {
    if (!retro || !selectedVerId || promotingKey) return;
    const verAtPromote = selectedVerId;
    setPromotingKey(item.key);
    try {
      // Single atomic server transaction: creates/deduplicates requirement + persists promotedRequirementId
      const res = await lifecycleApi.promoteRetroFollowUp(projectId, verAtPromote, {
        key: item.key,
        title: item.title,
      });
      if (activeVerRef.current === verAtPromote) {
        setRetro((prev) =>
          prev
            ? {
                ...prev,
                followUpItems: prev.followUpItems.map((it) =>
                  it.key === item.key ? { ...it, promotedRequirementId: res.requirement.id } : it
                ),
              }
            : prev
        );
      }
      onNotify(
        res.deduplicated
          ? `该复盘行动项已关联需求 ${res.requirement.code}`
          : `已幂等转入需求池：${res.requirement.code} · ${res.requirement.title}`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '转入需求池失败', 'error');
    } finally {
      setPromotingKey(null);
    }
  };

  if (versions.length === 0) {
    return (
      <div className="rounded-2xl border border-line bg-white p-8 text-center text-xs text-stone-400">
        暂无版本，请先在「上线版本规划」中创建版本。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {versions.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => void handleSelectVersion(v.id)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
              selectedVerId === v.id
                ? 'bg-brand-soft text-brand-ink border border-brand-border'
                : 'bg-white text-stone-600 border border-line hover:bg-canvas'
            }`}
          >
            {v.code} · {v.title}
          </button>
        ))}
      </div>

      {loading || !retro ? (
        <div className="h-44 rounded-2xl border border-line bg-white animate-pulse" />
      ) : (
        <div className="rounded-2xl border border-line bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-brand" />
              <span className="text-sm font-bold text-stone-900">版本上线复盘与后续行动项</span>
            </div>
            {canEdit && (
              <Button variant="primary" size="sm" disabled={saving || !isDirty} onClick={() => void handleSave()}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>保存复盘</span>
              </Button>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">复盘结论摘要</label>
              <textarea
                rows={2}
                value={retro.summary}
                onChange={(e) => setRetro({ ...retro, summary: e.target.value })}
                placeholder="总结本版本目标达成情况与核心上线反馈..."
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">做得好的地方（Keep）</label>
                <textarea
                  rows={3}
                  value={retro.whatWentWell}
                  onChange={(e) => setRetro({ ...retro, whatWentWell: e.target.value })}
                  className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">待改进项（Improve）</label>
                <textarea
                  rows={3}
                  value={retro.whatToImprove}
                  onChange={(e) => setRetro({ ...retro, whatToImprove: e.target.value })}
                  className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Follow-up items -> idempotent backlog promote */}
          <div className="pt-3 border-t border-line/70 space-y-2.5">
            <div className="text-xs font-semibold text-stone-700">后续改进项（支持一键幂等转入需求池）</div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newFollowUp}
                onChange={(e) => setNewFollowUp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddFollowUp();
                  }
                }}
                placeholder="输入下期要跟进的改进需求，按回车添加..."
                className="flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs"
              />
              <Button variant="secondary" size="sm" disabled={!newFollowUp.trim()} onClick={handleAddFollowUp}>
                <Plus className="w-3.5 h-3.5" />
                <span>添加</span>
              </Button>
            </div>

            {retro.followUpItems.length > 0 && (
              <div className="space-y-1.5">
                {retro.followUpItems.map((it) => (
                  <div
                    key={it.key}
                    className="rounded-xl border border-line bg-canvas/50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-stone-800">{it.title}</span>
                    {it.promotedRequirementId ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已转入需求池
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={promotingKey === it.key}
                        onClick={() => void handlePromoteFollowUp(it)}
                      >
                        {promotingKey === it.key ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        )}
                        <span>转入需求池</span>
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
