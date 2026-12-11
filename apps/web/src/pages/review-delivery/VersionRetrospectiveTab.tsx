import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookMarked, CheckCircle2, History, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import type { ProjectVersionItem } from '../../lib/api';
import { lifecycleApi, type VersionRetrospective } from '../../lib/api/lifecycle';
import { useUnsavedChanges, useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { Button } from '../../components/ui/Button';
import { LaunchReadinessCard } from './LaunchReadinessCard';
import type { NotifyFn } from './types';
import { errorText } from '@persim/shared';

interface VersionRetrospectiveTabProps {
  projectId: string;
  versions: ProjectVersionItem[];
  onNotify: NotifyFn;
}

export function VersionRetrospectiveTab({ projectId, versions, onNotify }: VersionRetrospectiveTabProps) {
  const { config } = useConfigAccess();
  const archived = useProjectReadonly();
  const canEdit = config && !archived;
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [selectedVerId, setSelectedVerId] = useState<string>(() => versions[0]?.id ?? '');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retro, setRetro] = useState<VersionRetrospective | null>(null);
  const [baseline, setBaseline] = useState('');
  const [newFollowUp, setNewFollowUp] = useState('');
  const [promoting, setPromoting] = useState<{ key: string; target: 'backlog' | 'project_rule' } | null>(null);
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
        onNotify(errorText(err, '加载版本复盘失败'), 'error');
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

  const MAX_RETRO_FOLLOW_UPS = 30;

  const handleSave = async () => {
    if (!retro || !selectedVerId || saving) return;
    const verAtSave = selectedVerId;
    const snapshotToSave = retro;
    setSaving(true);
    try {
      const res = await lifecycleApi.saveRetrospective(projectId, verAtSave, {
        ...snapshotToSave,
        expectedUpdatedAt: snapshotToSave.updatedAt ?? '',
      });
      if (activeVerRef.current === verAtSave) {
        const nextUpdatedAt = res.updatedAt || snapshotToSave.updatedAt;
        const savedSnapshot = { ...snapshotToSave, updatedAt: nextUpdatedAt };
        setRetro((prev) => (prev ? { ...prev, updatedAt: nextUpdatedAt } : prev));
        setBaseline(JSON.stringify(savedSnapshot));
      }
      onNotify('版本复盘已保存', 'success');
    } catch (err) {
      onNotify(errorText(err, '保存复盘失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddFollowUp = () => {
    if (!retro || !newFollowUp.trim()) return;
    if (retro.followUpItems.length >= MAX_RETRO_FOLLOW_UPS) {
      onNotify(`单次版本复盘最多支持 ${MAX_RETRO_FOLLOW_UPS} 条后续改进项`, 'error');
      return;
    }
    const key = `fu-${Date.now().toString(36)}`;
    setRetro({
      ...retro,
      followUpItems: [...retro.followUpItems, { key, title: newFollowUp.trim() }],
    });
    setNewFollowUp('');
  };

  const handleRemoveFollowUp = (key: string) => {
    if (!retro) return;
    setRetro({
      ...retro,
      followUpItems: retro.followUpItems.filter(
        (it) => it.key !== key || Boolean(it.promotedRequirementId) || Boolean(it.promotedRuleId)
      ),
    });
  };

  const handlePromoteFollowUp = async (
    item: { key: string; title: string; promotedRequirementId?: string; promotedRuleId?: string },
    target: 'backlog' | 'project_rule' = 'backlog'
  ) => {
    if (!retro || !selectedVerId || promoting) return;
    const verAtPromote = selectedVerId;
    setPromoting({ key: item.key, target });
    try {
      // Single atomic server transaction: promotes follow-up to backlog requirement or project rule
      const res = await lifecycleApi.promoteRetroFollowUp(projectId, verAtPromote, {
        key: item.key,
        title: item.title,
        target,
        expectedUpdatedAt: retro.updatedAt ?? '',
      });
      if (target === 'project_rule') {
        const ruleId = res.ruleId;
        if (activeVerRef.current === verAtPromote && ruleId) {
          setRetro((prev) =>
            prev
              ? {
                  ...prev,
                  ...(res.updatedAt ? { updatedAt: res.updatedAt } : {}),
                  followUpItems: prev.followUpItems.map((it) =>
                    it.key === item.key ? { ...it, promotedRuleId: ruleId } : it
                  ),
                }
              : prev
          );
          if (res.updatedAt) {
            setBaseline((prevBase) => {
              try {
                const parsed = JSON.parse(prevBase) as VersionRetrospective;
                return JSON.stringify({
                  ...parsed,
                  updatedAt: res.updatedAt,
                  followUpItems: (parsed.followUpItems ?? []).map((it) =>
                    it.key === item.key ? { ...it, promotedRuleId: ruleId } : it
                  ),
                });
              } catch {
                return prevBase;
              }
            });
          }
        }
        onNotify(
          res.deduplicated ? '该复盘行动项已沉淀为项目规则' : '已沉淀为项目规则',
          'success'
        );
      } else {
        const req = res.requirement;
        if (activeVerRef.current === verAtPromote && req) {
          setRetro((prev) =>
            prev
              ? {
                  ...prev,
                  ...(res.updatedAt ? { updatedAt: res.updatedAt } : {}),
                  followUpItems: prev.followUpItems.map((it) =>
                    it.key === item.key ? { ...it, promotedRequirementId: req.id } : it
                  ),
                }
              : prev
          );
          if (res.updatedAt) {
            setBaseline((prevBase) => {
              try {
                const parsed = JSON.parse(prevBase) as VersionRetrospective;
                return JSON.stringify({
                  ...parsed,
                  updatedAt: res.updatedAt,
                  followUpItems: (parsed.followUpItems ?? []).map((it) =>
                    it.key === item.key ? { ...it, promotedRequirementId: req.id } : it
                  ),
                });
              } catch {
                return prevBase;
              }
            });
          }
        }
        onNotify(
          res.deduplicated
            ? `该复盘行动项已关联需求 ${req?.code ?? ''}`
            : `已幂等转入需求池：${req?.code ?? ''} · ${req?.title ?? item.title}`,
          'success'
        );
      }
    } catch (err) {
      onNotify(errorText(err, target === 'project_rule' ? '转为项目规则失败' : '转入需求池失败'), 'error');
    } finally {
      setPromoting(null);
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

      {selectedVerId && (
        <LaunchReadinessCard
          projectId={projectId}
          versionId={selectedVerId}
          canEdit={canEdit}
          onNotify={onNotify}
        />
      )}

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
              <label htmlFor="retro-summary-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                复盘结论摘要
              </label>
              <textarea
                id="retro-summary-textarea"
                rows={2}
                value={retro.summary}
                onChange={(e) => setRetro({ ...retro, summary: e.target.value })}
                placeholder="总结本版本目标达成情况与核心上线反馈..."
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="retro-keep-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                  做得好的地方（Keep）
                </label>
                <textarea
                  id="retro-keep-textarea"
                  rows={3}
                  value={retro.whatWentWell}
                  onChange={(e) => setRetro({ ...retro, whatWentWell: e.target.value })}
                  className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="retro-improve-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                  待改进项（Improve）
                </label>
                <textarea
                  id="retro-improve-textarea"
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
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-stone-700">后续改进项（支持一键幂等转入需求池）</span>
              <span className="text-[11px] text-stone-400 font-mono">
                {retro.followUpItems.length}/{MAX_RETRO_FOLLOW_UPS}
              </span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="新增后续改进项"
                value={newFollowUp}
                onChange={(e) => setNewFollowUp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddFollowUp();
                  }
                }}
                disabled={retro.followUpItems.length >= MAX_RETRO_FOLLOW_UPS}
                placeholder={
                  retro.followUpItems.length >= MAX_RETRO_FOLLOW_UPS
                    ? `已达到 ${MAX_RETRO_FOLLOW_UPS} 条上限`
                    : '输入下期要跟进的改进需求，按回车添加...'
                }
                className="flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs disabled:opacity-60"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={!newFollowUp.trim() || retro.followUpItems.length >= MAX_RETRO_FOLLOW_UPS}
                onClick={handleAddFollowUp}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>添加</span>
              </Button>
            </div>

            {retro.followUpItems.length > 0 && (
              <div className="space-y-1.5">
                {retro.followUpItems.map((it) => {
                  const isPromotingBacklog = promoting?.key === it.key && promoting.target === 'backlog';
                  const isPromotingRule = promoting?.key === it.key && promoting.target === 'project_rule';
                  const busyItem = promoting?.key === it.key;
                  return (
                    <div
                      key={it.key}
                      className="rounded-xl border border-line bg-canvas/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-stone-800">{it.title}</span>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {it.promotedRequirementId ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            已转入需求池
                          </span>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyItem}
                            onClick={() => void handlePromoteFollowUp(it, 'backlog')}
                          >
                            {isPromotingBacklog ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                            <span>转入需求池</span>
                          </Button>
                        )}
                        {it.promotedRuleId ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            已沉淀为项目规则
                          </span>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyItem}
                            onClick={() => void handlePromoteFollowUp(it, 'project_rule')}
                          >
                            {isPromotingRule ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <BookMarked className="w-3.5 h-3.5" />
                            )}
                            <span>转为项目规则</span>
                          </Button>
                        )}
                        {canEdit && !it.promotedRequirementId && !it.promotedRuleId && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFollowUp(it.key)}
                            aria-label={`移除改进项：${it.title}`}
                            title="移除"
                            className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
