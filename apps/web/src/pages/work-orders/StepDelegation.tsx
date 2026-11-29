import { useEffect, useState } from 'react';
import {
  STEP_OUTCOMES,
  type DelegationChoices,
  type StepDelegation,
  type StepOutcome,
  type WorkOrderExecutionView,
} from '@persim/shared';
import { api, type WorkOrderItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';

const field = 'rounded-lg border border-line bg-white px-2 py-1.5 text-sm';
function candidates(choices: DelegationChoices | null, taskId: string) {
  const agents = choices?.tasks.find((t) => t.id === taskId)?.agents ?? [];
  const blocked = new Set(agents.filter((a) => a.preference === 'blocked').map((a) => a.agent));
  return [
    ...new Set([...agents.filter((a) => a.preference === 'preferred').map((a) => a.agent), ...(choices?.recent ?? [])]),
  ].filter((a) => !blocked.has(a));
}

export function CreateDelegation({
  projectId,
  workflow,
  kind,
  value,
  update,
}: {
  projectId: string;
  workflow: string;
  kind: string;
  value: StepDelegation;
  update: (next: StepDelegation) => void;
}) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<DelegationChoices | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setChoices(null);
    api
      .workOrderDelegation(projectId, workflow, kind)
      .then((result) => {
        if (!stale) {
          setChoices(result);
          setError('');
        }
      })
      .catch((e) => {
        if (!stale) setError(e.message);
      });
    return () => {
      stale = true;
    };
  }, [open, projectId, workflow, kind]);
  return (
    <details className="rounded-xl border border-line p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">委派 Agent（选填）</summary>
      {open && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs">
            整单默认 Agent
            <input
              className={field}
              list="default-agents"
              value={value.defaultAgent ?? ''}
              onChange={(e) => update({ ...value, defaultAgent: e.target.value })}
            />
          </label>
          <datalist id="default-agents">
            {choices?.recent
              .filter(
                (agent) =>
                  !choices.tasks.some((t) => t.agents.some((a) => a.agent === agent && a.preference === 'blocked')),
              )
              .map((a) => (
                <option key={a}>{a}</option>
              ))}
          </datalist>
          {choices?.tasks.map((t) => (
            <label key={t.id} className="grid gap-1 text-xs">
              {t.name} · Agent
              <input
                className={field}
                list={'agent-' + t.id}
                value={value.steps?.[t.id] ?? ''}
                placeholder={value.defaultAgent || '可单独指定'}
                onChange={(e) => update({ ...value, steps: { ...value.steps, [t.id]: e.target.value } })}
              />
              <datalist id={'agent-' + t.id}>
                {candidates(choices, t.id).map((agent) => {
                  const stats = t.agents.find((entry) => entry.agent === agent);
                  const label =
                    stats &&
                    [
                      stats.preference === 'preferred' && '优先委派',
                      stats.firstDecided > 0 && `首次通过 ${stats.firstPassed}/${stats.firstDecided}`,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  return <option key={agent} value={agent} label={label || undefined} />;
                })}
              </datalist>
            </label>
          ))}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </details>
  );
}

export function StepExecutionPanel({
  order,
  projectSlug,
  refresh,
}: {
  order: WorkOrderItem;
  projectSlug: string;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<WorkOrderExecutionView | null>(null);
  const [choices, setChoices] = useState<DelegationChoices | null>(null);
  const [taskId, setTaskId] = useState('');
  const [agent, setAgent] = useState('');
  const [model, setModel] = useState('');
  const [summary, setSummary] = useState('');
  const [evidence, setEvidence] = useState('');
  const [condition, setCondition] = useState('');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<StepOutcome>('pass');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tick, reload] = useState(0);
  const [version, setVersion] = useState('');
  const requested = new URLSearchParams(location.search).get('attempt');
  useEffect(() => {
    if (requested) setOpen(true);
  }, [requested]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([
      api.workOrderExecutions(order.id),
      api.workOrderDelegation(order.projectId, order.workflowType || '', order.pipeline?.deliveryKind || 'product'),
    ])
      .then(([v, c]) => {
        if (cancelled) return;
        setView(v);
        setChoices(c);
        setTaskId(
          (current) =>
            v.tasks.find((t) => requested && t.attempts.some((a) => a.id === requested))?.id ||
            (v.tasks.some((t) => t.id === current) ? current : v.tasks[0]?.id || ''),
        );
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    order.id,
    order.updatedAt,
    order.projectId,
    order.workflowType,
    order.pipeline?.deliveryKind,
    tick,
    requested,
  ]);
  const task = view?.tasks.find((t) => t.id === taskId);
  const latest = task?.attempts[0];
  useEffect(() => {
    setAgent(task?.assignedAgent || '');
    setCondition(latest?.criteria[0] || '');
    setReason('');
    setSummary('');
    setEvidence('');
    setVersion('');
    setError('');
  }, [task?.id, task?.assignedAgent, latest?.id, latest?.state]);
  const stats = choices?.tasks.find((t) => t.id === taskId)?.agents ?? [];
  const final = ['accepted', 'closed', 'resolved', 'submitted', 'awaiting_review'].includes(order.status);
  async function command(action: string, extra: Record<string, unknown> = {}) {
    if (!task || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.stepCommand(order.id, {
        action,
        taskId,
        agent,
        model,
        attemptId: latest?.id,
        previousAttemptId: latest?.id,
        briefVersionId: version || undefined,
        summary,
        evidence,
        outcome,
        condition,
        reasoning: reason,
        ...extra,
      });
      setView(result);
      reload((x) => x + 1);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function copyHandoff() {
    if (!task) return;
    try {
      const continuing = latest && ['active', 'handed_off', 'delivered'].includes(latest.state);
      const brief = await api.getWorkOrderBrief(order.id, version || (continuing ? latest.version?.id : undefined));
      const parts = [
        brief.fullBrief,
        '步骤 · ' + task.name + '（' + task.id + '）',
        '委派 · ' + (task.assignedAgent || '未指定'),
      ];
      if (latest) {
        parts.push(
          '上次执行 · ' + latest.id,
          '交接材料（执行者提供的资料）\n' +
            JSON.stringify(
              {
                已完成及剩余: latest.summary,
                证据位置: latest.evidence,
                已核对条件: latest.condition,
                人工判定依据: latest.reasoning,
                已记录写入: latest.writes ?? [],
              },
              null,
              2,
            ),
        );
      }
      if (latest?.state === 'active') parts.push('本步已有执行人。接手前请先登记交接，保留当前执行人的材料。');
      else if (latest?.state === 'delivered') parts.push('本次执行已提交，等待负责人核对条件并判定。');
      else if (!task.retired)
        parts.push(
          'MCP 认领 · execute_work_order_step(' +
            JSON.stringify({
              action: 'claim',
              workOrderId: order.id,
              taskId: task.id,
              agent: task.assignedAgent || '填写实际 Agent 名称',
              previousAttemptId: latest?.id,
              briefVersionId: brief.version?.id,
            }) +
            ')。离线执行请负责人在工作台记录认领。',
        );
      await navigator.clipboard.writeText(parts.join('\n\n'));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-2xl border border-line bg-white p-4"
    >
      <summary className="cursor-pointer font-semibold">步骤委派与执行记录</summary>
      {open && (
        <div className="mt-3 grid gap-3 text-sm">
          <label>
            工单步骤{' '}
            <select className={field} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
              {view?.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.retired && '（历史步骤）'}
                </option>
              ))}
            </select>
          </label>
          {task && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label>
                  Agent 名称{' '}
                  <input
                    className={field}
                    list="step-agent-names"
                    value={agent}
                    onChange={(e) => setAgent(e.target.value)}
                  />
                </label>
                <datalist id="step-agent-names">
                  {candidates(choices, taskId).map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </datalist>
                <Button onClick={() => void copyHandoff()}>复制此步接手材料</Button>
              </div>
              {!task.retired && !final && !['active', 'delivered'].includes(latest?.state ?? '') && (
                <div className="flex flex-wrap gap-2 items-center">
                  <label>
                    自报模型{' '}
                    <input
                      className={field}
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="选填"
                    />
                  </label>
                  <label>
                    使用简报 ID{' '}
                    <input
                      className={field}
                      value={version}
                      placeholder={view?.currentVersion?.id || '范围尚未确认'}
                      onChange={(e) => setVersion(e.target.value)}
                    />
                  </label>
                  <Button disabled={busy} onClick={() => void command('assign')}>
                    保存委派
                  </Button>
                  <Button disabled={busy || !agent.trim()} onClick={() => void command('claim')}>
                    记录认领
                  </Button>
                </div>
              )}
              {latest?.state === 'active' && (
                <div className="grid gap-2">
                  <label className="grid">
                    已完成内容、剩余事项
                    <textarea className={field} value={summary} onChange={(e) => setSummary(e.target.value)} />
                  </label>
                  <label className="grid">
                    证据与产物位置
                    <textarea className={field} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                  </label>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy || !summary.trim() || !evidence.trim()}
                      onClick={() => void command('deliver')}
                    >
                      提交本步执行
                    </Button>
                    <Button
                      disabled={busy || !summary.trim() || !evidence.trim() || !agent.trim() || agent === latest.agent}
                      onClick={() => void command('handoff')}
                    >
                      交接给所填 Agent
                    </Button>
                  </div>
                </div>
              )}
              {latest?.state === 'delivered' && (
                <div className="grid gap-2">
                  <label>
                    核对条件{' '}
                    <select className={field} value={condition} onChange={(e) => setCondition(e.target.value)}>
                      {latest.criteria.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    执行判定{' '}
                    <select
                      className={field}
                      value={outcome}
                      onChange={(e) => setOutcome(e.target.value as StepOutcome)}
                    >
                      {Object.entries(STEP_OUTCOMES).map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid">
                    判定依据
                    <textarea className={field} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                  <Button disabled={busy || !reason.trim()} onClick={() => void command('evaluate')}>
                    保存人工判定
                  </Button>
                </div>
              )}
              {!task.attempts.length && <p>本步骤尚无执行归因记录。</p>}
              {task.attempts.map((a) => (
                <article id={a.id} className="border-l-2 border-brand-border pl-3" key={a.id}>
                  <strong>
                    第 {a.ordinal} 次 · {a.agent}
                  </strong>{' '}
                  · {{ active: '执行中', delivered: '待人工判定', evaluated: '已判定', handed_off: '已交接' }[a.state]}{' '}
                  · {a.version ? '简报 v' + a.version.number : '确认范围前'}
                  <p>
                    {a.source === 'manual' ? '工作台人工录入' : 'MCP ' + a.source.slice(4)} · {a.actor}
                    {a.credential && ' · 凭证标识 ' + a.credential}
                    {a.model && ' · 自报模型 ' + a.model}
                  </p>
                  {a.summary && (
                    <p>
                      {a.summary} · {a.evidence}（记录人 {a.recordedBy}）
                    </p>
                  )}
                  {a.writes?.map((w, i) => (
                    <p key={i}>
                      MCP 写入 · {w.tool} · {w.artifact} · {w.revision || w.at}
                    </p>
                  ))}
                  {a.handedTo && <p>接手 Agent · {a.handedTo}</p>}
                  {a.outcome && (
                    <p>
                      {STEP_OUTCOMES[a.outcome]} · {a.condition} · {a.reasoning}（{a.reviewedBy}）
                    </p>
                  )}
                </article>
              ))}
              <details>
                <summary className="cursor-pointer">本项目同类步骤 · 最近 90 天</summary>
                {stats.map((s) => (
                  <div className="mt-2" key={s.agent}>
                    <strong>{s.agent}</strong> · 首次通过 {s.firstPassed}/{s.firstDecided} · 原要求遗漏{' '}
                    {s.counts.omission} · 输入不足 {s.counts.missing_input} · 需求变化 {s.counts.scope_change}
                    <select
                      aria-label={s.agent + '的委派偏好'}
                      className={field}
                      disabled={busy}
                      value={s.preference}
                      onChange={(e) => void command('prefer', { agent: s.agent, preference: e.target.value })}
                    >
                      <option value="normal">正常委派</option>
                      <option value="preferred">优先委派</option>
                      <option value="blocked">不再委派</option>
                    </select>
                    {s.samples.map((example) => (
                      <p key={example.attemptId}>
                        <a
                          className="text-brand-ink underline"
                          href={
                            '/?' +
                            new URLSearchParams({
                              project: projectSlug,
                              tab: 'work-orders',
                              wo: example.orderId,
                              attempt: example.attemptId,
                            })
                          }
                        >
                          {example.title} · {STEP_OUTCOMES[example.outcome]}
                        </a>{' '}
                        · {example.condition} · {example.reasoning}
                      </p>
                    ))}
                  </div>
                ))}
                {!stats.length && <p>此类步骤暂无样本。</p>}
              </details>
            </>
          )}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </details>
  );
}
