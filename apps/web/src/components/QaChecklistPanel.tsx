import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Download, Loader2, Plus, Sparkles, Trash2, XCircle } from 'lucide-react';
import { csvEscapeCell } from '@persim/shared';
import { confirmMessage } from './ui/feedback';
import { useConfigAccess } from './workbench-access';
import { requestJson } from '../lib/api/client';
import { Button } from './ui/Button';
import { saveBlob } from '../lib/download';
import { errorText } from '@persim/shared';

interface QaCaseItem {
  id: string;
  projectId: string;
  requirementId: string;
  category: 'functional' | 'boundary' | 'exception' | 'permission';
  title: string;
  precondition: string;
  steps: string;
  expectedResult: string;
  priority: 'p0' | 'p1' | 'p2';
  status: 'pending' | 'passed' | 'failed' | 'blocked';
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

const CATEGORY_LABELS: Record<QaCaseItem['category'], string> = {
  functional: '正向主流程',
  boundary: '边界值',
  exception: '异常/并发',
  permission: '权限越权',
};

const STATUS_BADGE: Record<QaCaseItem['status'], { label: string; cls: string }> = {
  pending: { label: '待测', cls: 'bg-stone-100 text-stone-600' },
  passed: { label: '通过', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
  failed: { label: '不通过', cls: 'bg-rose-50 text-rose-700 border border-rose-200' },
  blocked: { label: '阻塞', cls: 'bg-amber-50 text-amber-700 border border-amber-200' },
};

export function QaChecklistPanel({
  projectId,
  requirementId,
  requirementCode,
  archived,
  onNotify,
}: {
  projectId: string;
  requirementId: string;
  requirementCode?: string;
  archived?: boolean;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const { library } = useConfigAccess();
  const editable = library && !archived;
  const [readError, setReadError] = useState('');
  const [cases, setCases] = useState<QaCaseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const loadSeqRef = useRef(0);
  const activeReqIdRef = useRef(requirementId);
  activeReqIdRef.current = requirementId;

  const loadCases = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setReadError('');
    try {
      const res = await requestJson<{ cases: QaCaseItem[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(requirementId)}/qa-cases`
      );
      if (seq !== loadSeqRef.current) return;
      setCases(res.cases ?? []);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setReadError(errorText(err, '读取测试用例失败'));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [projectId, requirementId]);

  useEffect(() => {
    loadSeqRef.current += 1;
    setCases([]);
    setReadError('');
    return () => {
      loadSeqRef.current += 1;
    };
  }, [projectId, requirementId]);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const handleGenerate = async () => {
    if (generating) return;
    const targetReqId = requirementId;
    setGenerating(true);
    try {
      const res = await requestJson<{
        ok: boolean;
        source: 'ai' | 'rule_based';
        generatedCount: number;
        cases: QaCaseItem[];
      }>(
        `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(targetReqId)}/generate-qa-cases`,
        { method: 'POST', body: JSON.stringify({ replace: false }) }
      );
      if (activeReqIdRef.current !== targetReqId) return;
      setCases(res.cases ?? []);
      onNotify?.(
        res.generatedCount === 0 ? '清单已包含本次生成的用例' : `已生成 ${res.generatedCount} 条 QA 测试用例（${res.source === 'ai' ? '内置 AI 生成' : '规则引擎生成'}）`,
        'success'
      );
    } catch (err) {
      if (activeReqIdRef.current === targetReqId) {
        onNotify?.(errorText(err, '生成 QA 用例失败'), 'error');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleAddManual = async () => {
    if (!newTitle.trim() || adding || loading || generating || readError) return;
    setAdding(true);
    try {
      const res = await requestJson<{ qaCase: QaCaseItem }>(
        `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(requirementId)}/qa-cases`,
        { method: 'POST', body: JSON.stringify({ title: newTitle.trim(), category: 'functional', priority: 'p1' }) }
      );
      setCases((prev) => [...prev, res.qaCase]);
      setNewTitle(latest => latest === newTitle ? '' : latest);
    } catch (err) {
      onNotify?.(errorText(err, '添加用例失败'), 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleStatusChange = async (item: QaCaseItem, status: QaCaseItem['status']) => {
    try {
      const res = await requestJson<{ qaCase: QaCaseItem }>(
        `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(requirementId)}/qa-cases/${encodeURIComponent(item.id)}`,
        { method: 'PATCH', body: JSON.stringify({ status }) }
      );
      setCases((prev) => prev.map((c) => (c.id === item.id ? res.qaCase : c)));
    } catch (err) {
      onNotify?.(errorText(err, '更新状态失败'), 'error');
    }
  };

  const handleDelete = async (item: QaCaseItem) => {
    if (!await confirmMessage('删除测试用例「' + item.title + '」？', {danger:true, confirmLabel:'删除用例'})) return;
    const caseId = item.id;
    try {
      await requestJson(
        `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(requirementId)}/qa-cases/${encodeURIComponent(caseId)}`,
        { method: 'DELETE' }
      );
      setCases((prev) => prev.filter((c) => c.id !== caseId));
    } catch (err) {
      onNotify?.(errorText(err, '删除用例失败'), 'error');
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['优先级', '分类', '用例标题', '前置条件', '操作步骤', '预期结果', '验收状态'].map(csvEscapeCell).join(','),
      ...cases.map((c) =>
        [
          c.priority.toUpperCase(),
          CATEGORY_LABELS[c.category] ?? c.category,
          c.title,
          c.precondition,
          c.steps,
          c.expectedResult,
          STATUS_BADGE[c.status]?.label ?? c.status,
        ]
          .map(csvEscapeCell)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    saveBlob(blob, `${requirementCode || requirementId}-qa-cases.csv`);
  };

  const passedCount = cases.filter((c) => c.status === 'passed').length;

  return (
    <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-brand" />
          <span className="text-xs font-bold text-stone-900">QA 测试用例与验收清单</span>
          <span className="text-[11px] font-mono text-stone-500">
            {passedCount}/{cases.length} 通过
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {cases.length > 0 && (
            <Button variant="secondary" size="xs" icon={Download} onClick={handleExportCsv}>
              <span>导出 CSV</span>
            </Button>
          )}
          {editable && <Button variant="primary" size="xs" disabled={loading || !!readError || adding} icon={Sparkles} loading={generating} onClick={() => void handleGenerate()}>
            <span>一键生成 QA 清单</span>
          </Button>}
        </div>
      </div>

      {editable && <div className="flex gap-2">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleAddManual();
            }
          }}
          placeholder="手动补充一条测试用例标题，按回车添加..."
          className="flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs"
        />
        <Button variant="secondary" size="xs" icon={Plus} disabled={!newTitle.trim() || adding || generating || loading || !!readError} onClick={() => void handleAddManual()}>
          <span>添加</span>
        </Button>
      </div>}

      {readError ? <div role="alert">{readError} <Button size="xs" onClick={() => void loadCases()}>重试</Button></div> : loading ? (
        <div className="py-6 text-center text-xs text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" />
          加载测试用例...
        </div>
      ) : cases.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line py-6 text-center text-xs text-stone-400">
          {editable ? '暂无 QA 用例，可根据当前 PRD 与验收标准生成清单。' : '暂无 QA 用例。'}
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {cases.map((c) => {
            const st = STATUS_BADGE[c.status] ?? STATUS_BADGE.pending;
            return (
              <div key={c.id} role="group" aria-label={c.title} className="rounded-xl border border-line/80 bg-canvas/40 p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white border border-line text-stone-700">
                      {c.priority}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-soft text-brand-ink font-medium">
                      {CATEGORY_LABELS[c.category] ?? c.category}
                    </span>
                    <span className="text-xs font-semibold text-stone-900">{c.title}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                    {editable && <><button
                      type="button" disabled={generating}
                      title="标记通过"
                      onClick={() => void handleStatusChange(c, c.status === 'passed' ? 'pending' : 'passed')}
                      className="p-1 rounded hover:bg-emerald-50 text-stone-400 hover:text-emerald-600"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={generating} title="标记不通过"
                      onClick={() => void handleStatusChange(c, c.status === 'failed' ? 'pending' : 'failed')}
                      className="p-1 rounded hover:bg-rose-50 text-stone-400 hover:text-rose-600"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={generating} title="删除"
                      onClick={() => void handleDelete(c)}
                      className="p-1 rounded hover:bg-stone-100 text-stone-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button></>}
                  </div>
                </div>
                {(c.precondition || c.steps || c.expectedResult) && (
                  <div className="text-[11px] text-stone-600 space-y-0.5 pl-1">
                    {c.precondition && <div>前置条件：{c.precondition}</div>}
                    {c.steps && <div>步骤：{c.steps}</div>}
                    {c.expectedResult && <div className="text-stone-500">预期：{c.expectedResult}</div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
