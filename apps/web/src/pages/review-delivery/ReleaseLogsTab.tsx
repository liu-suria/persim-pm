import { createRequestId } from '../../lib/request-id';
import { ROLE_LABELS } from '../project-settings/shared';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { History, Loader2, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import type { RequirementItem } from '@persim/shared';
import { api, type ProjectMemberItem, type ProjectSpecItem } from '../../lib/api';
import { type NotifyFn } from './types';
import { formatTimestamp } from '../../lib/format';
import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { ReadError } from '../../components/ui/ReadError';
import { Button } from '../../components/ui/Button';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';

interface ReleaseLogsTabProps {
  projectId: string;
  requirements: RequirementItem[];
  onNotify: NotifyFn;
}

export function ReleaseLogsTab({ projectId, requirements, onNotify }: ReleaseLogsTabProps) {
  const { config } = useConfigAccess();
  const readonly = useProjectReadonly();
  const canEdit = config && !readonly;
  const [releaseLogs, setReleaseLogs] = useState<ProjectSpecItem[]>([]);
  const [projectMembers, setProjectMembers] = useState<ProjectMemberItem[]>([]);
  const [notifyMode, setNotifyMode] = useState<'all' | 'selected' | 'none'>('all');
  const [notifyMemberIds, setNotifyMemberIds] = useState<string[]>([]);
  const [loadingReleaseLogs, setLoadingReleaseLogs] = useState(false);
  const [releaseLogQuery, setReleaseLogQuery] = useState('');
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [logTitle, setLogTitle] = useState('');
  const [logContent, setLogContent] = useState('');
  const [logReqIds, setLogReqIds] = useState<string[]>([]);
  const publication = useRef<{ signature: string; id: string; publishedAt: string } | null>(null);
  const [savingLog, setSavingLog] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiAudience, setAiAudience] = useState<'team' | 'business'>('team');
  const aiSessionRef = useRef(0);
  // The requirements an AI draft was written for, and the text it produced.
  const aiDraftRef = useRef<{ reqIds: string[]; content: string } | null>(null);
  // The requirements the current title/body were written for: set when a person types (from the
  // selection at that moment), when AI fills the form, or when a published log is opened.
  const bodyReqIdsRef = useRef<string[] | null>(null);
  const liveLogRef = useRef({ logTitle, logContent, logReqIds });
  /** A person typing makes the text belong to the requirements ticked right now (or to none yet). */
  const noteHumanEdit = () => {
    const prior = bodyReqIdsRef.current;
    if (!prior || prior.length === 0) bodyReqIdsRef.current = [...liveLogRef.current.logReqIds];
  };
  // Emptying both fields means the person writes this log by hand.
  if (!logTitle.trim() && !logContent.trim()) { aiDraftRef.current = null; bodyReqIdsRef.current = null; }
  liveLogRef.current = { logTitle, logContent, logReqIds };
  const releaseLogDirty = Boolean(logTitle.trim() || logContent.trim());
  useUnsavedChangesGuard(`release-logs:${projectId}`, releaseLogDirty, '更新日志草稿');

  useEffect(() => {
    aiSessionRef.current += 1;
    setAiDrafting(false);
  }, [projectId, editingLogId]);

  const logReadSeq = useRef(0);
  const [retrying, setRetrying] = useState<string | null>(null);
  const formSignature = JSON.stringify([editingLogId, logTitle, logContent, logReqIds, notifyMode, notifyMemberIds]);
  const currentForm = useRef(formSignature);
  currentForm.current = formSignature;
  const [membersError, setMembersError] = useState('');
  const [loadingMembers, setLoadingMembers] = useState(false);
  const loadMembers = useCallback(async () => {
    setLoadingMembers(true);
    try {
      const members = await api.listProjectMembers(projectId);
      const enabled = members.filter(m => m.enabled !== false);
      setProjectMembers(enabled);
      setNotifyMemberIds(ids => ids.filter(id => enabled.some(m => m.id === id)));
      setMembersError('');
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : '读取项目成员失败');
    } finally {
      setLoadingMembers(false);
    }
  }, [projectId]);
  useEffect(() => {
    if (canEdit && notifyMode === 'selected') void loadMembers();
  }, [canEdit, notifyMode, loadMembers]);
  const [readError, setReadError] = useState('');
  const sendNotice = async (logId: string, title: string) => {
    try {
      const { notifiedCount } = await api.sendReleaseNotify(projectId, { releaseLogId: logId, title, useSavedAudience: true });
      logReadSeq.current++;
      setLoadingReleaseLogs(false);
      setReleaseLogs(prev => prev.map(log => log.id === logId ? { ...log, noticePending: false } : log));
      onNotify(`更新日志已发布，站内通知覆盖 ${notifiedCount} 位成员`, 'success');
    } catch {
      onNotify('更新日志已发布，站内通知发送失败。可在这条日志上重试通知。', 'error');
    }
  };

  const loadReleaseLogs = useCallback(async () => {
    const seq = ++logReadSeq.current;
    setLoadingReleaseLogs(true);
    try {
      const list = await api.listProjectSpecs(projectId, 'release_log');
      if (seq === logReadSeq.current) { setReadError(''); setReleaseLogs(list); }
    } catch (err) {
      if (seq === logReadSeq.current) setReadError(err instanceof Error ? err.message : '读取更新日志失败');
    } finally {
      if (seq === logReadSeq.current) setLoadingReleaseLogs(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadReleaseLogs();
  }, [loadReleaseLogs]);

  const handleSaveReleaseLog = async (e: FormEvent) => {
    e.preventDefault();
    if (!logTitle.trim()) {
      onNotify('请填写更新日志标题', 'error');
      return;
    }
    // Members are notified by the linked requirements; an untouched AI draft about other requirements
    // must not go out under this selection.
    // Once AI drafted this log for some requirements, any other selection needs a fresh draft (or an
    // emptied form): small edits to the text do not make another requirement's details safe to send.
    const draft = aiDraftRef.current;
    const sameSet = (a: string[], b: string[]) => [...a].sort().join('\n') === [...b].sort().join('\n');
    if (draft && !sameSet(draft.reqIds, logReqIds)) {
      onNotify('这条日志由 AI 按之前勾选的需求起草，关联需求已变动，请重新起草，或清空标题和正文后手写', 'error');
      return;
    }
    if (!editingLogId && notifyMode === 'selected' && (membersError || loadingMembers || !notifyMemberIds.length)) {
      onNotify('请先选择通知成员，或明确选择「不通知」', 'error');
      return;
    }
    setSavingLog(true);
    try {
      const publishedAt = new Date().toISOString();
      const value = {
        title: logTitle.trim(),
        content: logContent.trim() || logTitle.trim(),
        publishedAt,
        requirementIds: logReqIds,
        pageIds: [],
      };
      if (editingLogId) {
        // Keep everything the system recorded on the log (audience flags, linked pages, publish time):
        // the editor only changes what it shows — title, content and linked requirements.
        const existing = releaseLogs.find((l) => l.id === editingLogId)?.value ?? {};
        // Removing linked requirements shows this text to members of the remaining ones only — text
        // written for the wider audience may not fit them. Ask before narrowing (the server checks too).
        const before = Array.isArray(existing.requirementIds) ? (existing.requirementIds as string[]) : [];
        const narrowed = logReqIds.length > 0 && before.some(id => !logReqIds.includes(id));
        if (narrowed && !(await confirmMessage(
          '缩小了这条日志的关联需求。正文原本写给更大的范围，保存后新范围里的成员也能看到全部正文。请确认正文里已经没有其他需求的内容？',
          { confirmLabel: '已改写，保存' }
        ))) return;
        await api.updateProjectSpec(projectId, editingLogId, {
          acknowledgeScopeNarrowing: narrowed,
          label: logTitle.trim(),
          value: {
            ...existing,
            title: value.title,
            content: value.content,
            requirementIds: value.requirementIds,
            publishedAt: typeof existing.publishedAt === 'string' ? existing.publishedAt : value.publishedAt,
          },
        });
        onNotify('已更新发布日志', 'success');
      } else {
        const noticeMemberIds = notifyMode === 'all' ? [] : notifyMode === 'selected' && notifyMemberIds.length ? notifyMemberIds : undefined;
        const signature = JSON.stringify([projectId, value.title, value.content, [...logReqIds].sort(), noticeMemberIds?.slice().sort()]);
        if (publication.current?.signature !== signature) {
          const id = createRequestId();
          publication.current = { id, signature, publishedAt };
        }
        const attempt = publication.current;
        const createdLog = await api.createProjectSpec(projectId, {
          kind: 'release_log',
          noticeMemberIds,
          publicationRequestId: attempt.id,
          key: `rel_${attempt.id}`,
          label: logTitle.trim(),
          value: { ...value, publishedAt: attempt.publishedAt, requirementIds: [...logReqIds].sort() },
        });
        if (notifyMode === 'none') {
          onNotify('更新日志已发布，未发送成员通知', 'success');
        } else {
          await sendNotice(createdLog.id, value.title);
        }
      }
      publication.current = null;
      if (currentForm.current === formSignature) {
        setEditingLogId(null);
        setLogTitle('');
        setLogContent('');
        setLogReqIds([]);
        aiDraftRef.current = null;
        bodyReqIdsRef.current = null;
      }
      await loadReleaseLogs();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存更新日志失败', 'error');
    } finally {
      setSavingLog(false);
    }
  };

  const handleDeleteReleaseLog = async (specId: string) => {
    if (!(await confirmMessage('确认删除这条更新日志吗？'))) return;
    try {
      await api.deleteProjectSpec(projectId, specId);
      setReleaseLogs((prev) => prev.filter((item) => item.id !== specId));
      onNotify('已删除更新日志', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Publish / Edit Release Log Form */}
      {canEdit && <form
        onSubmit={handleSaveReleaseLog}
        className="lg:col-span-5 rounded-2xl border border-stone-200 bg-white p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-bold text-stone-900">
              {editingLogId ? '编辑更新日志' : '发布新更新日志'}
            </h2>
          </div>
          {editingLogId && (
            <button
              type="button"
              onClick={() => {
                setEditingLogId(null);
                setLogTitle('');
                setLogContent('');
                setLogReqIds([]);
                aiDraftRef.current = null;
                bodyReqIdsRef.current = null;
              }}
              className="text-xs text-stone-500 hover:text-stone-800"
            >
              取消编辑
            </button>
          )}
        </div>

        <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 px-3 py-2 text-[11px] text-amber-900">
          定稿里程碑、批量发布需求或验收协作工单时，系统会自动追加更新日志；您也可以在此手动发布或编辑公告，实时同步到评审站右上角。
        </div>

        <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-950">
            <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>内置 AI 按所选需求起草日志</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5 text-[10.5px]">
              {(
                [
                  ['team', '研发团队'],
                  ['business', '业务/客户'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAiAudience(k)}
                  className={`rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${
                    aiAudience === k ? 'bg-indigo-600 text-white' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={aiDrafting}
              onClick={async () => {
                if (logReqIds.length === 0 && !logTitle.trim() && !logContent.trim()) {
                  onNotify('请先在下方勾选本次发版关联的需求，或输入更新标题/要点', 'error');
                  return;
                }
                const session = ++aiSessionRef.current;
                const startSnap = { ...liveLogRef.current };
                setAiDrafting(true);
                try {
                  // A draft written for other requirements is not material for this one: re-drafting for a
                  // different selection starts from the selected requirements only.
                  // Text written while no requirement was ticked is not about any of them and may be polished.
                  const priorIds = bodyReqIdsRef.current;
                  const otherSet = priorIds !== null && priorIds.length > 0 &&
                    [...priorIds].sort().join('\n') !== [...startSnap.logReqIds].sort().join('\n');
                  const res = await api.polishReleaseLog(projectId, {
                    requirementIds: startSnap.logReqIds.slice(0, 50),
                    audience: aiAudience,
                    currentTitle: otherSet ? '' : startSnap.logTitle,
                    currentContent: otherSet ? '' : startSnap.logContent,
                  });
                  if (session !== aiSessionRef.current) return;
                  const live = liveLogRef.current;
                  // The draft describes the requirements ticked when it started; members are notified by the
                  // ticked requirements, so a changed selection must not inherit another requirement's text.
                  if ([...live.logReqIds].sort().join('\n') !== [...startSnap.logReqIds].sort().join('\n')) {
                    onNotify('起草期间关联需求有变动，已丢弃这次 AI 草稿，请按当前勾选重新起草', 'error');
                    return;
                  }
                  // A draft is one piece: title and body for the same requirements. Apply it only when both
                  // came back and neither field was touched while it was being written.
                  if (!res.title || !res.content) {
                    onNotify('内置 AI 没有同时给出标题和正文，请重试', 'error');
                    return;
                  }
                  if (live.logTitle !== startSnap.logTitle || live.logContent !== startSnap.logContent) {
                    onNotify('起草期间标题或正文有改动，已丢弃这次 AI 草稿；如需 AI 起草请重新点击', 'error');
                    return;
                  }
                  setLogTitle(res.title);
                  setLogContent(res.content);
                  aiDraftRef.current = { reqIds: [...startSnap.logReqIds], content: res.content };
                  bodyReqIdsRef.current = [...startSnap.logReqIds];
                  onNotify(`已由内置 AI（${res.model}）生成发版更新日志，确认后点击发布`, 'success');
                } catch (err) {
                  if (session !== aiSessionRef.current) return;
                  onNotify(err instanceof Error ? err.message : '内置 AI 生成发版日志失败', 'error');
                } finally {
                  if (session === aiSessionRef.current) setAiDrafting(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 text-[11px] font-semibold text-white transition disabled:opacity-50 cursor-pointer"
            >
              {aiDrafting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
              <span>{aiDrafting ? '起草中…' : 'AI 一键起草'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-700">更新标题 *</label>
          <input
            type="text"
            value={logTitle}
            onChange={(e) => { setLogTitle(e.target.value); noteHumanEdit(); }}
            placeholder="例如：发布 REQ-012 售后退款单原型与 PRD v2"
            className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-700">变更说明</label>
          <textarea
            rows={4}
            value={logContent}
            onChange={(e) => { setLogContent(e.target.value); noteHumanEdit(); }}
            placeholder="补充本次更新涉及的页面调整、字段约束变更或研发联调注意事项..."
            className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
          />
        </div>

        {requirements.length > 0 && (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-stone-700">
              关联需求（评审站日志中可直接跳转）
            </label>
            <div className="max-h-40 overflow-y-auto rounded-xl border border-stone-200 p-2 space-y-1 bg-stone-50/50">
              {requirements.map((r) => {
                const checked = logReqIds.includes(r.id);
                return (
                  <label
                    key={r.id}
                    className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-white cursor-pointer text-xs text-stone-700"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setLogReqIds((prev) =>
                          checked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                        )
                      }
                      className="rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span className="font-mono text-[11px] text-stone-500">{r.code}</span>
                    <span className="truncate">{r.title}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {!editingLogId && (
          <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-stone-700">
                接收站内通知的成员
              </label>
              <div className="inline-flex rounded-lg bg-white border border-stone-200 p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: '全部成员' },
                    { id: 'selected', label: '指定成员' },
                    { id: 'none', label: '不通知' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setNotifyMode(opt.id)}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      notifyMode === opt.id
                        ? 'bg-brand-ink text-white'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {notifyMode === 'selected' && (
              <div className="space-y-2">
                {membersError ? <ReadError message={membersError} retry={loadMembers} /> : loadingMembers ? <p role="status">正在加载成员…</p> : projectMembers.length === 0 ? (
                  <div className="text-[11px] text-stone-400">
                    当前项目暂无成员账号，请先在「项目配置 → 评审站与成员」中添加。
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="text-stone-400">快捷勾选：</span>
                      {[
                        { label: '研发', roles: ['fullstack', 'frontend', 'backend', 'dev'] },
                        { label: '测试', roles: ['qa'] },
                        { label: '产品/设计', roles: ['pm', 'designer', 'admin'] },
                        { label: '客户/业务方', roles: ['customer'] },
                      ].map((group) => (
                        <Button
                          key={group.label}
                          onClick={() => {
                            const ids = projectMembers
                              .filter((m) => group.roles.includes((m.role || '').toLowerCase()))
                              .map((m) => m.id);
                            setNotifyMemberIds((prev) =>
                              Array.from(new Set([...prev, ...ids]))
                            );
                          }}
                        >
                          + {group.label}
                        </Button>
                      ))}
                      {notifyMemberIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNotifyMemberIds([])}
                          className="text-stone-400 hover:text-stone-700 ml-auto"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-stone-200 bg-white p-1.5 space-y-1">
                      {projectMembers.map((m) => {
                        const checked = notifyMemberIds.includes(m.id);
                        return (
                          <label
                            key={m.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-stone-50 cursor-pointer text-xs text-stone-700"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNotifyMemberIds((prev) =>
                                    checked
                                      ? prev.filter((id) => id !== m.id)
                                      : [...prev, m.id]
                                  )
                                }
                                className="rounded border-stone-300 text-brand focus:ring-brand"
                              />
                              <span className="font-medium truncate">
                                {m.displayName || m.username}
                              </span>
                              <span className="font-mono text-[10px] text-stone-400">
                                @{m.username}
                              </span>
                            </span>
                            <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] text-stone-500">
                              {ROLE_LABELS[m.role]?.label || m.role}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <Button
          variant="primary"
          size="md"
          icon={Plus}
          loading={savingLog}
          className="w-full"
          type="submit"
          disabled={savingLog || (!editingLogId && notifyMode === 'selected' && (Boolean(membersError) || loadingMembers || !notifyMemberIds.length))}
        >
          <span>{editingLogId ? '保存修改' : '发布更新日志'}</span>
        </Button>
      </form>}

      {/* Release Logs List */}
      <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} rounded-2xl border border-stone-200 bg-white p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-stone-900">历史更新日志</h2>
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
              {releaseLogs.length} 条
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={releaseLogQuery}
              onChange={(e) => setReleaseLogQuery(e.target.value)}
              placeholder="搜索标题或变更说明..."
              className="rounded-xl border border-stone-200 px-3 py-1.5 text-xs text-stone-800 focus:outline-none focus:border-brand w-48"
            />
            <Button onClick={() => void loadReleaseLogs()}>
              <RefreshCw className={`w-3.5 h-3.5 ${loadingReleaseLogs ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          </div>
        </div>

        {readError ? <ReadError message={readError} retry={loadReleaseLogs} /> : loadingReleaseLogs && releaseLogs.length === 0 ? (
          <div className="py-12 text-center text-xs text-stone-400">正在加载更新日志...</div>
        ) : releaseLogs.length === 0 ? (
          <div className="py-12 text-center text-xs text-stone-400">
            暂无更新日志，可在左侧发布或定稿需求时自动生成
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
            {releaseLogs
              .filter((item) => {
                const q = releaseLogQuery.trim().toLowerCase();
                if (!q) return true;
                const val = (item.value && typeof item.value === 'object' ? item.value : {}) as Record<
                  string,
                  unknown
                >;
                const title = String(val.title ?? item.label ?? '').toLowerCase();
                const content = String(val.content ?? '').toLowerCase();
                return title.includes(q) || content.includes(q);
              })
              .map((item) => {
                const val = (item.value && typeof item.value === 'object' ? item.value : {}) as Record<
                  string,
                  unknown
                >;
                const title = String(val.title ?? item.label ?? item.key);
                const content = String(val.content ?? '').trim();
                const publishedAt = String(val.publishedAt ?? item.updatedAt ?? '');
                const reqIds = Array.isArray(val.requirementIds)
                  ? (val.requirementIds as string[])
                  : [];
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-stone-200 bg-stone-50/40 p-3.5 space-y-2 hover:border-stone-300 transition"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900">{title}</div>
                        <div className="text-[11px] text-stone-400 mt-0.5">
                          {formatTimestamp(publishedAt)}
                        </div>
                      </div>
                      {canEdit && <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="xs"
                          icon={Pencil}
                          iconOnly
                          onClick={() => {
                            setEditingLogId(item.id);
                            setLogTitle(title);
                            setLogContent(content);
                            setLogReqIds(reqIds);
                            // The editor now holds this published log; an unsaved AI draft no longer applies.
                            aiSessionRef.current += 1;
                            setAiDrafting(false);
                            aiDraftRef.current = null;
                            bodyReqIdsRef.current = [...reqIds];
                          }}
                          title="编辑"
                        />
                        <Button
                          variant="danger"
                          icon={Trash2}
                          iconOnly
                          onClick={() => void handleDeleteReleaseLog(item.id)}
                          title="删除"
                        />
                      </div>}
                    </div>
                    {canEdit && item.noticePending && (
                      <Button disabled={retrying !== null} onClick={async () => {
                        setRetrying(item.id);
                        try { await sendNotice(item.id, title); }
                        finally { setRetrying(null); }
                      }}>重试通知</Button>
                    )}
                    {content && content !== title && (
                      <div className="text-xs text-stone-600 whitespace-pre-wrap leading-relaxed">
                        {content}
                      </div>
                    )}
                    {reqIds.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {reqIds.map((rid) => {
                          const matchedReq = requirements.find((r) => r.id === rid || r.code === rid);
                          return (
                            <span
                              key={rid}
                              className="inline-flex items-center rounded-md bg-white border border-stone-200 px-2 py-0.5 text-[10px] font-medium text-stone-600"
                            >
                              {matchedReq ? `${matchedReq.code} ${matchedReq.title}` : rid}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
