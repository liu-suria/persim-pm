import { useEffect, useRef, useState } from 'react';
import {
  formatProposalInvitation,
  parseProposalReceipt,
  type DecisionWorkspace,
  type ProposalInvitation,
  type ProposalInvitationTokens,
  type ProposalReviewView,
  type ProposalRound,
  type ProposalWorkspace,
  type ProposalInvite,
} from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { copyText } from '../../lib/clipboard';
import { ProposalReviewEditor, sourceKey, type SourceCard } from './ProposalReviewEditor';
import { ProposalRoundSetup, proposalField } from './ProposalRoundSetup';

const statusLabel = { open: '征稿中', signed: '已签发', superseded: '已改题', closed: '已结束' };
const localTime = (s: string) => new Date(s).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
type Tab = 'manuscripts' | 'review';
function DraftHistory({ invite, deadline, closed }: { invite: ProposalInvite; deadline: string; closed: boolean }) {
  if (!invite.submissions.length)
    return (
      <p className="text-xs text-stone-600">
        {closed
          ? '缺席 · 本轮结束时未交稿'
          : deadline && Date.parse(deadline) < Date.now()
            ? '已过截止时间，仍未交稿'
            : '暂无稿件'}
      </p>
    );
  return (
    <div className="space-y-1">
      {[...invite.submissions]
        .sort((a, b) => b.revision - a.revision)
        .map((s) => (
          <details key={s.id} className="rounded border border-line bg-white p-2 text-xs">
            <summary className="cursor-pointer">
              第 {s.revision} 版 · {s.draft.model || '未填模型'} · {s.source === 'mcp' ? 'MCP 交稿' : '离线回执'} ·{' '}
              {localTime(s.submittedAt)} {deadline && s.submittedAt > deadline && '· 迟交'}
            </summary>
            {s.draft.points.map((p, i) => (
              <div key={i} className="mt-2 border-l-2 border-line pl-2 whitespace-pre-wrap">
                <strong>{p.topic}</strong>
                <p>适用条件　{p.condition}</p>
                <p>建议　{p.proposal}</p>
                <p>依据　{p.basis}</p>
                <p>验收场景　{p.acceptance}</p>
                {p.assumption && <p>待验证假设</p>}
              </div>
            ))}
            {s.draft.decisionIds?.length ? <p>引用的澄清　{s.draft.decisionIds.join('、')}</p> : null}
          </details>
        ))}
    </div>
  );
}
export function ProposalWorkspaceDialog({
  orderId,
  goal,
  editable,
  onClose,
  returnToRequirement,
  onSigned,
  onEnded,
}: {
  orderId: string;
  goal: string;
  editable: boolean;
  onClose: () => void;
  returnToRequirement: boolean;
  onSigned: () => void;
  onEnded: () => void;
}) {
  const path = '/api/work-orders/' + encodeURIComponent(orderId) + '/proposals';
  const dialog = useRef<HTMLDialogElement>(null);
  const [workspace, setWorkspace] = useState<ProposalWorkspace | null>(null),
    [selected, select] = useState('');
  const [tab, setTab] = useState<Tab>('manuscripts'),
    [review, setReview] = useState<ProposalReviewView | null>(null);
  const [tokens, setTokens] = useState<Record<string, string>>({}),
    [copied, setCopied] = useState('');
  const [ending, setEnding] = useState(false),
    [closeReason, setCloseReason] = useState('');
  const [now, setNow] = useState(Date.now());
  const [denied, setDenied] = useState(false);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [retopic, setRetopic] = useState(false),
    [inviteOpen, setInviteOpen] = useState(false),
    [name, setName] = useState(''),
    [angle, setAngle] = useState('');
  const [receipt, setReceipt] = useState(''),
    [recipient, setRecipient] = useState(''),
    [renew, setRenew] = useState('');
  const [clarify, setClarify] = useState(false),
    [question, setQuestion] = useState(''),
    [answer, setAnswer] = useState('');
  const [decisionId, setDecisionId] = useState(''),
    [decisions, setDecisions] = useState<DecisionWorkspace['decisions']>([]);
  const round = workspace?.rounds.find((r) => r.id === selected);
  const active = round?.status === 'open' && editable;
  const cutoff = round?.deadline ? Date.parse(round.deadline) : null;
  const accepting = active && (cutoff === null || now < cutoff);
  useEffect(() => {
    let timer: number | undefined;
    function tick() {
      const time = Date.now();
      setNow(time);
      if (cutoff !== null && time < cutoff) timer = window.setTimeout(tick, Math.min(cutoff - time + 1, 86400000));
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [cutoff]);
  const send = <T,>(body: Record<string, unknown>) =>
    requestJson<T>(path, { method: 'POST', body: JSON.stringify(body) });
  function remember(v: ProposalInvitationTokens) {
    setTokens((prev) => ({ ...prev, ...Object.fromEntries(v.invitations.map((i) => [i.inviteId, i.inviteToken])) }));
  }
  function showError(e: unknown) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      setDenied(true);
      setWorkspace(null);
      setReview(null);
      setTokens({});
      setCopied('');
      setReceipt('');
      setMessage('');
    }
    setError(e instanceof Error ? e.message : '竞稿操作失败，请重新加载。');
  }
  async function refresh(id?: string) {
    const w = await requestJson<ProposalWorkspace>(path);
    setWorkspace(w);
    select(id || [...w.rounds].sort((a, b) => b.number - a.number)[0]?.id || '');
  }
  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    requestJson<ProposalWorkspace>(path)
      .then((w) => {
        if (live) {
          setWorkspace(w);
          select([...w.rounds].sort((a, b) => b.number - a.number)[0]?.id || '');
        }
      })
      .catch((e) => {
        if (live) showError(e);
      });
    return () => {
      live = false;
    };
  }, [path]);
  useEffect(() => {
    let live = true;
    setReview(null);
    if (tab === 'review' && selected)
      requestJson<ProposalReviewView>(path + '?roundId=' + encodeURIComponent(selected))
        .then((v) => {
          if (live) setReview(v);
        })
        .catch((e) => {
          if (live) showError(e);
        });
    return () => {
      live = false;
    };
  }, [tab, selected, path]);
  useEffect(() => {
    if (!clarify) return;
    let live = true;
    requestJson<DecisionWorkspace>('/api/work-orders/' + orderId + '/decisions')
      .then((d) => {
        if (live) setDecisions(d.decisions.filter((x) => x.answeredAt));
      })
      .catch((e) => {
        if (live) showError(e);
      });
    return () => {
      live = false;
    };
  }, [clarify, orderId]);
  async function run(fn: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await fn();
      return true;
    } catch (e) {
      showError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function resetInputs() {
    setEnding(false);
    setCloseReason('');
    setRetopic(false);
    setInviteOpen(false);
    setName('');
    setAngle('');
    setReceipt('');
    setRecipient('');
    setCopied('');
    setRenew('');
    setClarify(false);
    setQuestion('');
    setAnswer('');
    setDecisionId('');
    setMessage('');
    setError('');
  }
  function selectRound(id: string) {
    resetInputs();
    select(id);
    setTab('manuscripts');
  }
  function challenge(text: string) {
    if (!accepting) {
      setRetopic(true);
      setTab('manuscripts');
      return;
    }
    setInviteOpen(true);
    setAngle('复核争点：' + text);
    setName('');
    setTab('manuscripts');
  }
  async function preview(inviteId: string, newToken?: string) {
    const invitation = await send<ProposalInvitation>({ action: 'preview_invite', roundId: selected, inviteId });
    const text = formatProposalInvitation(invitation, newToken ?? tokens[inviteId]);
    setCopied(text);
    setMessage((await copyText(text)) ? '已复制独立简报及离线回执模板。' : '请选择下方完整简报并复制。');
  }
  const cards = new Map<string, SourceCard>();
  for (const inv of round?.invites ?? [])
    for (const submission of inv.submissions)
      submission.draft.points.forEach((point, pointIndex) =>
        cards.set(sourceKey({ submissionId: submission.id, pointIndex }), {
          ...point,
          label: inv.name + ' · 第 ' + submission.revision + ' 版',
        }),
      );
  return (
    <dialog
      ref={dialog}
      aria-labelledby="proposal-dialog-title"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
      className="m-auto max-h-[90vh] w-[min(94vw,54rem)] overflow-y-auto rounded-2xl border border-line bg-white p-5 shadow-xl backdrop:bg-stone-900/40"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <h2 id="proposal-dialog-title" className="text-lg font-bold">
          需求确认竞稿
        </h2>
        <Button disabled={busy} onClick={onClose}>
          关闭
        </Button>
      </div>
      {error && (
        <p role="alert" className="mb-3 rounded bg-rose-50 p-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-3 text-sm text-brand-ink">
          {message}
        </p>
      )}
      {!workspace && !error && <p>加载中…</p>}
      {!denied && workspace && (
        <>
          {workspace.rounds.length > 0 && (
            <label className="mb-3 block text-xs">
              竞稿轮次
              <select
                className={proposalField}
                disabled={busy}
                value={selected}
                onChange={(e) => selectRound(e.target.value)}
              >
                {[...workspace.rounds]
                  .sort((a, b) => b.number - a.number)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      第 {r.number} 轮 · {statusLabel[r.status]} · {r.question}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {(!workspace.rounds.length || retopic) &&
            (editable ? (
              <ProposalRoundSetup
                key={round?.id || 'new'}
                initialQuestion={round?.question || goal}
                initialInvites={retopic ? round?.invites.map((i) => ({ name: i.name, angle: i.angle })) : undefined}
                busy={busy}
                onCancel={retopic ? () => setRetopic(false) : undefined}
                onOpen={(payload) =>
                  run(async () => {
                    const v = await send<ProposalInvitationTokens>({
                      action: 'open',
                      ...payload,
                      ...(retopic ? { previousRoundId: selected } : {}),
                    });
                    remember(v);
                    resetInputs();
                    setTab('manuscripts');
                    await refresh(v.roundId);
                  })
                }
              />
            ) : (
              <p>暂无竞稿轮次。</p>
            ))}
          {round && !retopic && (
            <div className="space-y-4">
              <div className="rounded-lg bg-canvas p-3">
                <h3 className="font-semibold">{round.question}</h3>
                <p className="text-xs text-stone-600">
                  {statusLabel[round.status]} · 已交 {round.invites.filter((i) => i.submissions.length).length}/
                  {round.invites.length}
                  {round.deadline && ' · 截止 ' + localTime(round.deadline)}
                </p>
                {round.closeReason && <p className="mt-2 text-sm">结束原因　{round.closeReason}</p>}
                {active && !accepting && (
                  <p className="mt-2 text-sm">本轮已截稿。迟交可在新一轮重新邀请；现有稿件仍可对照签发。</p>
                )}
                <details className="mt-2 text-xs">
                  <summary>本轮冻结的共同简报</summary>
                  <pre className="mt-2 whitespace-pre-wrap break-words">{round.brief}</pre>
                </details>
              </div>
              {round.invites.some((i) => !i.submissions.length) && (
                <p className="text-xs text-stone-600">
                  尚缺以下观察角度　
                  {round.invites
                    .filter((i) => !i.submissions.length)
                    .map((i) => i.name + (i.angle ? ' · ' + i.angle : ''))
                    .join('；')}
                </p>
              )}
              <nav aria-label="竞稿视图" className="flex gap-2">
                <Button
                  variant={tab === 'manuscripts' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setTab('manuscripts');
                    setError('');
                  }}
                >
                  邀请与原稿
                </Button>
                <Button
                  variant={tab === 'review' ? 'primary' : 'secondary'}
                  onClick={() => {
                    setTab('review');
                    setError('');
                  }}
                >
                  差异对照与签发
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await refresh(selected);
                      if (tab === 'review')
                        setReview(
                          await requestJson<ProposalReviewView>(path + '?roundId=' + encodeURIComponent(selected)),
                        );
                    })
                  }
                >
                  刷新征稿记录
                </Button>
              </nav>
              {tab === 'review' ? (
                review && (
                  <ProposalReviewEditor
                    view={review}
                    cards={cards}
                    busy={busy}
                    locked={!active}
                    onChallenge={challenge}
                    returnToRequirement={returnToRequirement}
                    onSigned={onSigned}
                    send={(action, items, confirmation) =>
                      run(async () => {
                        const next = await send<ProposalReviewView>({
                          action: action === 'save' ? 'review' : action === 'analyze' ? 'compare' : 'sign',
                          roundId: round.id,
                          roundRevision: review.roundRevision,
                          scopeRevision: review.scopeRevision,
                          reviewRevision: review.reviewRevision,
                          items,
                          ...(confirmation ? { ownerConfirmation: confirmation } : {}),
                        });
                        setReview(next);
                        if (action !== 'sign')
                          setMessage(action === 'save' ? '逐项处理已保存。' : 'AI 对照已完成，请核对所引原稿。');
                      })
                    }
                  />
                )
              ) : (
                <>
                  {round.clarifications.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="font-semibold">全员共同澄清</h3>
                      {round.clarifications.map((c) => (
                        <div key={c.id} className="rounded border border-line p-2 text-sm">
                          <strong>{c.question}</strong>
                          <p>{c.answer}</p>
                        </div>
                      ))}
                    </section>
                  )}
                  {round.invites.map((inv) => (
                    <section key={inv.id} className="space-y-2 rounded-lg border border-line p-3">
                      <h3 className="font-semibold">{inv.name}</h3>
                      <p className="text-sm">{inv.angle}</p>
                      {accepting && (
                        <div className="flex flex-wrap gap-2">
                          <Button size="xs" disabled={busy} onClick={() => void run(() => preview(inv.id))}>
                            {tokens[inv.id] ? '复制完整独立简报' : '复制离线独立简报'}
                          </Button>
                          {!tokens[inv.id] && (
                            <Button size="xs" onClick={() => setRenew(inv.id)}>
                              更新 MCP 邀请
                            </Button>
                          )}
                          <Button
                            size="xs"
                            onClick={() => {
                              setRecipient(inv.id);
                              setReceipt('');
                              setError('');
                            }}
                          >
                            粘贴此人的离线回执
                          </Button>
                        </div>
                      )}
                      {accepting && renew === inv.id && (
                        <div className="rounded bg-amber-50 p-2 text-xs">
                          更新后旧邀请凭据失效。
                          <Button
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                const v = await send<ProposalInvitationTokens>({
                                  action: 'renew_invite',
                                  roundId: round.id,
                                  inviteId: inv.id,
                                });
                                remember(v);
                                setRenew('');
                                await preview(inv.id, v.invitations[0].inviteToken);
                              })
                            }
                          >
                            确认更新并复制
                          </Button>
                          <Button size="xs" onClick={() => setRenew('')}>
                            取消更新
                          </Button>
                        </div>
                      )}
                      {accepting && recipient === inv.id && (
                        <form
                          className="space-y-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void run(async () => {
                              const body = parseProposalReceipt(receipt);
                              if (body.workOrderId !== orderId || body.roundId !== round.id || body.inviteId !== inv.id)
                                throw new Error('回执对应的工单、轮次或受邀人与当前选择不符。');
                              await send({ action: 'submit', ...body });
                              setReceipt('');
                              setRecipient('');
                              await refresh(round.id);
                            });
                          }}
                        >
                          <label className="block text-xs">
                            离线竞稿回执
                            <textarea
                              className={proposalField}
                              required
                              rows={5}
                              value={receipt}
                              onChange={(e) => setReceipt(e.target.value)}
                            />
                          </label>
                          <Button type="submit" disabled={busy || !receipt.trim()}>
                            登记回执
                          </Button>
                        </form>
                      )}
                      <DraftHistory invite={inv} deadline={round.deadline} closed={round.status !== 'open'} />
                    </section>
                  ))}
                  {copied && (
                    <details open>
                      <summary className="cursor-pointer text-sm">本次邀请的完整简报与回执模板</summary>
                      <textarea aria-label="完整独立简报" className={proposalField} rows={6} readOnly value={copied} />
                    </details>
                  )}
                  {active && (
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={!accepting} onClick={() => setInviteOpen(true)}>
                        补邀参与者
                      </Button>
                      <Button onClick={() => setClarify(true)}>向全员同步澄清</Button>
                      <Button onClick={() => setRetopic(true)}>改题另开一轮</Button>
                      <Button onClick={() => setEnding(true)}>结束竞稿，返回常规确认</Button>
                    </div>
                  )}
                  {active && ending && (
                    <form
                      className="space-y-2 rounded border border-amber-200 p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          await send({
                            action: 'close',
                            roundId: round.id,
                            expectedRevision: round.revision,
                            reason: closeReason.trim(),
                          });
                          onEnded();
                        });
                      }}
                    >
                      <label className="block text-xs">
                        结束原因
                        <textarea
                          className={proposalField}
                          required
                          maxLength={2000}
                          value={closeReason}
                          onChange={(e) => setCloseReason(e.target.value)}
                        />
                      </label>
                      <p className="text-xs">已交稿件将归档。返回常规确认后，由负责人填写范围与验收条件。</p>
                      <Button type="submit" disabled={busy || !closeReason.trim()}>
                        确认结束本轮
                      </Button>
                      <Button onClick={() => setEnding(false)}>继续竞稿</Button>
                    </form>
                  )}
                  {accepting && inviteOpen && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          const v = await send<ProposalInvitationTokens>({
                            action: 'add_invite',
                            roundId: round.id,
                            name: name.trim(),
                            angle: angle.trim(),
                          });
                          remember(v);
                          setName('');
                          setAngle('');
                          setInviteOpen(false);
                          await refresh(round.id);
                        });
                      }}
                    >
                      <label className="block text-xs">
                        补邀人名称
                        <input
                          className={proposalField}
                          value={name}
                          required
                          onChange={(e) => setName(e.target.value)}
                        />
                      </label>
                      <label className="block text-xs">
                        补邀角度或待复核争点
                        <textarea
                          className={proposalField}
                          required
                          value={angle}
                          onChange={(e) => setAngle(e.target.value)}
                        />
                      </label>
                      <Button type="submit" disabled={busy || !name.trim() || !angle.trim()}>
                        发出补邀
                      </Button>
                      <Button onClick={() => setInviteOpen(false)}>取消补邀</Button>
                    </form>
                  )}
                  {active && clarify && (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void run(async () => {
                          await send({
                            action: 'clarify',
                            roundId: round.id,
                            ...(decisionId ? { decisionId } : { question, text: answer }),
                          });
                          setQuestion('');
                          setAnswer('');
                          setDecisionId('');
                          setClarify(false);
                          await refresh(round.id);
                        });
                      }}
                    >
                      {decisions.length > 0 && (
                        <label className="block text-xs">
                          引用已有答复
                          <select
                            className={proposalField}
                            value={decisionId}
                            onChange={(e) => setDecisionId(e.target.value)}
                          >
                            <option value="">登记新的共同澄清</option>
                            {decisions.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.question} · {d.answer}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {!decisionId && (
                        <>
                          <label className="block text-xs">
                            共同澄清的问题
                            <input
                              className={proposalField}
                              required
                              value={question}
                              onChange={(e) => setQuestion(e.target.value)}
                            />
                          </label>
                          <label className="block text-xs">
                            负责人答复原文
                            <textarea
                              className={proposalField}
                              required
                              value={answer}
                              onChange={(e) => setAnswer(e.target.value)}
                            />
                          </label>
                        </>
                      )}
                      <Button type="submit" disabled={busy}>
                        确认同步给本轮所有人
                      </Button>
                      <Button onClick={() => setClarify(false)}>取消澄清</Button>
                    </form>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </dialog>
  );
}
