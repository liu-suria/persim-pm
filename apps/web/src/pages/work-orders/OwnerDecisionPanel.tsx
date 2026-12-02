import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkbenchRefresh } from '../../hooks/useWorkbenchRefresh';
import type { DecisionWorkspace, OwnerDecision } from '@persim/shared';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { copyText } from '../../lib/clipboard';

const field = 'rounded-lg border border-line bg-white px-2 py-1.5 text-sm';
const receipt = (q: OwnerDecision) => '拍板 ' + q.id + '\n';
export function parseOwnerReceipt(text: string) {
  const match = /^拍板[ \t]+(\S+)[ \t]*\r?\n([\s\S]*)$/u.exec(text.trim());
  return match ? { decisionId: match[1], answer: match[2].trim() } : null;
}
export function OwnerDecisionPanel({
  orderId,
  questionId,
  initialAnswer,
  onChange,
  onPending
}: {
  orderId: string;
  questionId?: string;
  initialAnswer?: string;
  onChange: () => void;
  onPending?: (questions: OwnerDecision[]) => void;
}) {
  const [data, setData] = useState<DecisionWorkspace | null>(null);
  const [selected, setSelected] = useState(questionId || '');
  const [answer, setAnswer] = useState(''),
    [acceptance, setAcceptance] = useState('');
  const [targets, setTargets] = useState<string[]>([]),
    [change, setChange] = useState(false);
  const [task, setTask] = useState(''),
    [question, setQuestion] = useState(''),
    [options, setOptions] = useState(''),
    [advice, setAdvice] = useState('');
  const [blocking, setBlocking] = useState(true),
    [scopeQuestion, setScopeQuestion] = useState(false);
  const [reference, setReference] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [copied, setCopied] = useState('');
  const [tick, setTick] = useState(0);
  const editKey = useRef('');
  const [editRevision, setEditRevision] = useState('');
  useWorkbenchRefresh(useCallback(() => setTick((n) => n + 1), []));
  useEffect(() => {
    let active = true;
    api
      .workOrderDecisions(orderId)
      .then((d) => {
        if (!active) return;
        setData(d);
        setTask((v) => (d.tasks.some((t) => t.id === v) ? v : d.tasks[0]?.id || ''));
        onPending?.(d.canSign ? d.decisions.filter((x) => x.sourceOrderId === orderId && !x.answeredAt) : []);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [orderId, tick, onPending]);
  const target = data?.decisions.find((q) => q.id === selected);
  useEffect(() => {
    if (!target || !data) {
      editKey.current = '';
      return;
    }
    if (editKey.current === target.id) return;
    editKey.current = target.id;
    setEditRevision(data.revision);
    setAnswer(initialAnswer ?? target.proposals.at(-1)?.text ?? '');
    setChange(false);
    setTargets([]);
    setAcceptance(data.acceptance.join('\n'));
  }, [target, data, initialAnswer]);
  const run = useCallback(
    async (args: Record<string, unknown>) => {
      setBusy(true);
      setError('');
      try {
        await api.decide(orderId, args);
        setTick((n) => n + 1);
        setSelected('');
        setQuestion('');
        setOptions('');
        setAdvice('');
        setReference('');
        onChange();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [orderId, onChange]
  );
  const content = (
    <div className="mt-3 grid gap-3 text-sm">
      {data?.decisions
        .filter((q) => !questionId || q.id === questionId)
        .map((q) => (
          <article key={q.id} className="rounded-lg border border-line p-3">
            <p className="font-semibold">{q.question}</p>
            <p className="text-xs text-stone-500">
              {q.sourceTitle} · {data.tasks.find((t) => t.id === q.taskId)?.name || q.taskId} ·{' '}
              {q.answeredAt ? '已答复' : q.blocking ? '该步等答复' : '待澄清'} · {q.askedBy}
            </p>
            {q.options.length > 0 && <p>选项 · {q.options.join(' / ')}</p>}
            {q.recommendation && <p>Agent 建议 · {q.recommendation}</p>}
            {q.proposals.map((p, i) => (
              <p key={i} className="mt-2 whitespace-pre-wrap">
                外部会话提议 · {p.text}
                <br />
                <small>
                  {p.credentialTag.startsWith('offline:') ? '离线转录 · 录入人' : 'Agent 转录'} · {p.actor} · 凭证{' '}
                  {p.credentialTag}
                </small>
              </p>
            ))}
            {q.answeredAt ? (
              <p className="mt-2 whitespace-pre-wrap">
                {q.answer}
                <br />
                <small>
                  {q.answerSource === 'offline'
                    ? '离线转录 · 录入人'
                    : q.answerSource === 'transcribed'
                      ? 'Agent 转录的负责人答复'
                      : '工作台负责人答复'}{' '}
                  · {q.answeredBy} {q.credentialTag && ' · 凭证 ' + q.credentialTag}
                </small>
              </p>
            ) : (
              q.sourceOrderId === orderId && (
                <div className="mt-2 flex gap-2">
                  {data.canSign && selected !== q.id && <Button onClick={() => setSelected(q.id)}>回答此问题</Button>}
                  <Button
                    onClick={async () => {
                      try {
                        if (!(await copyText(
                          '待拍板问题 · ' +
                            q.question +
                            '\n请将下列回执连同负责人原话贴回此工单讨论输入框。\n\n' +
                            receipt(q) +
                            '（填写负责人原话）'
                        ))) throw new Error('复制失败');
                        setCopied(q.id);
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    {copied === q.id ? '已复制' : '复制离线回执格式'}
                  </Button>
                </div>
              )
            )}
          </article>
        ))}
      {target && !target.answeredAt && data?.canSign && (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run({
              action: 'answer',
              decisionId: target.id,
              answer,
              keepAcceptance: target.scopeQuestion && !change,
              ...(targets.length ? { targetIds: targets, confirmShare: true } : {}),
              ...(change
                ? {
                    confirmAcceptance: true,
                    revision: editRevision,
                    acceptance: acceptance
                      .split('\n')
                      .map((v) => v.trim())
                      .filter(Boolean)
                  }
                : {})
            });
          }}
        >
          <label className="grid gap-1">
            负责人答复
            <textarea
              aria-label="负责人答复"
              className={field}
              required
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            />
          </label>
          {data.targets.length > 0 && (
            <details>
              <summary className="cursor-pointer">同时共享给指定工单（选填）</summary>
              {data.targets.map((t) => (
                <label className="mt-1 block" key={t.id}>
                  <input
                    type="checkbox"
                    checked={targets.includes(t.id)}
                    onChange={(e) =>
                      setTargets((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)))
                    }
                  />{' '}
                  {t.title}
                </label>
              ))}
            </details>
          )}
          {data.scopeConfirmed && (
            <label>
              <input type="checkbox" checked={change} onChange={(e) => setChange(e.target.checked)} />{' '}
              同时变更本单已确认的验收条件，并签发新简报
            </label>
          )}
          {target.proposals.length > 0 && (
            <Button onClick={() => setAnswer(target.proposals.at(-1)!.text)} type="button">
              采用最近转录的原话
            </Button>
          )}
          {change && data.revision !== editRevision && (
            <p>
              当前范围已变更。
              <Button
                type="button"
                onClick={() => {
                  setAcceptance(data.acceptance.join('\n'));
                  setEditRevision(data.revision);
                }}
              >
                重新核对当前条件
              </Button>
            </p>
          )}
          {change && target.proposals.length > 0 && (
            <Button
              type="button"
              onClick={() => setAcceptance((prev) => [prev, target.proposals.at(-1)!.text].filter(Boolean).join('\n'))}
            >
              将转录提议加入新条件
            </Button>
          )}
          {change && (
            <label className="grid">
              新验收条件（每行一条）
              <textarea className={field} value={acceptance} onChange={(e) => setAcceptance(e.target.value)} required />
            </label>
          )}
          <Button type="submit" disabled={busy || !answer.trim() || (change && editRevision !== data.revision)}>
            {change
              ? '确认答复并签发新验收条件'
              : targets.length
                ? '确认答复并共享给所选工单'
                : target.scopeQuestion
                  ? '确认答复并保留原验收条件'
                  : '确认答复'}
          </Button>
        </form>
      )}
      {!questionId && data?.canSign && (
        <>
          <details>
            <summary className="cursor-pointer">提出待拍板问题</summary>
            <form
              className="mt-2 grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run({
                  action: 'ask',
                  taskId: task,
                  question,
                  options: options
                    .split('\n')
                    .map((x) => x.trim())
                    .filter(Boolean),
                  recommendation: advice,
                  blocking,
                  scopeQuestion
                });
              }}
            >
              <label>
                所属步骤{' '}
                <select className={field} value={task} onChange={(e) => setTask(e.target.value)}>
                  {data.tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid">
                需要负责人决定什么
                <textarea required className={field} value={question} onChange={(e) => setQuestion(e.target.value)} />
              </label>
              <label className="grid">
                可选方案（每行一项，选填）
                <textarea className={field} value={options} onChange={(e) => setOptions(e.target.value)} />
              </label>
              <label>
                建议（选填） <input className={field} value={advice} onChange={(e) => setAdvice(e.target.value)} />
              </label>
              <label>
                <input type="checkbox" checked={blocking} onChange={(e) => setBlocking(e.target.checked)} />{' '}
                此步骤须等答复才能继续
              </label>
              <label>
                <input type="checkbox" checked={scopeQuestion} onChange={(e) => setScopeQuestion(e.target.checked)} />{' '}
                涉及修改原验收条件，须在工作台确认
              </label>
              <Button type="submit" disabled={busy}>
                交给负责人拍板
              </Button>
            </form>
          </details>
          {data.availableDecisions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label>
                引用其他工单的决定{' '}
                <select className={field} value={reference} onChange={(e) => setReference(e.target.value)}>
                  <option value="">请选择</option>
                  {data.availableDecisions.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.sourceTitle} · {q.question} · {q.answer}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                disabled={busy || !reference}
                onClick={() => void run({ action: 'reference', decisionId: reference, confirmShare: true })}
              >
                确认引用到本单
              </Button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </div>
  );
  return questionId ? (
    content
  ) : (
    <details className="rounded-2xl border border-line bg-white p-4">
      <summary className="cursor-pointer font-semibold">
        给我拍板{data?.decisions.some((q) => !q.answeredAt) ? ' · 待答复' : ''}
      </summary>
      {content}
    </details>
  );
}
