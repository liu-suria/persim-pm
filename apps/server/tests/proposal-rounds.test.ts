import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { readOrder } from '../src/modules/work-orders/work-order-commands.js';
import { askDecision, answerDecision, requireDecision } from '../src/modules/work-orders/owner-decisions.js';
import {
  openProposalRound,
  closeProposalRound,
  proposalInvitation,
  submitProposal,
  addProposalInvite,
  previewProposalInvite,
  rotateProposalInvite,
  proposalWorkspace,
  clarifyProposalRound,
  linkProposalQuestion,
  requireProposalRound,
  type ProposalContext,
} from '../src/modules/work-orders/proposal-rounds.js';

test('proposal rounds isolate invite identities, freeze the same topic, and preserve receipts, missing invitations and old revisions', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ url, payload, method: 'POST' });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', { name: '竞稿', slug: 'blind-rounds' })).id;
  const base = '/api/projects/' + project;
  const req = (await post(base + '/requirements', { title: '访谈参考', summary: '三家门店' })).id;
  const create = async () =>
    (await post(base + '/work-orders', { goal: '决定门店核销路径', requirementId: req })).workOrder.id;
  const id = await create(),
    unrelated = await create();
  const owner: ProposalContext = { db: app.db, wo: readOrder(app.db, id), access: {}, actor: 'PM' };
  const input = {
    question: '核销是在付款前还是付款后？',
    invites: [
      { name: '甲', angle: '风险' },
      { name: '乙', angle: '体验' },
    ],
  };
  const round = openProposalRound(owner, input);
  const roundId = round.roundId;
  const [first, second] = round.invitations;
  assert.ok(first.inviteToken.length >= 40);
  const inviter = (token: string) => ({ roundId, inviteToken: token });
  const mcp = (credential: string) => ({ ...owner, credential, actor: '同名连接器' });
  const alice = mcp('same-label-1'),
    bob = mcp('same-label-2');
  const get = (ctx: ProposalContext, token: string) => proposalInvitation(ctx, inviter(token));
  const a = get(alice, first.inviteToken);
  assert.ok(a.brief.includes('三家门店'));
  assert.equal(a.expectedRevision, 0);
  assert.deepEqual(a.brief, get(bob, second.inviteToken).brief);
  assert.throws(() => get(bob, first.inviteToken));
  assert.throws(() => get(alice, second.inviteToken));
  assert.throws(() => proposalWorkspace(alice));
  assert.throws(() => previewProposalInvite(alice, { roundId, inviteId: second.inviteId }));
  assert.throws(() => proposalInvitation({ ...alice, wo: readOrder(app.db, unrelated) }, inviter(first.inviteToken)));
  assert.throws(() =>
    proposalInvitation({ ...alice, access: { projectScope: new Set() } }, inviter(first.inviteToken)),
  );
  const point = {
    topic: '异常核销',
    condition: '无网络',
    proposal: '保留纸质凭据',
    basis: '访谈资料',
    assumption: false,
    acceptance: '复核凭据号',
  };
  const msg = {
    ...inviter(first.inviteToken),
    expectedRevision: 0,
    messageId: 'a-1',
    draft: { model: 'M', points: [point] },
  };
  const sub = submitProposal(alice, msg);
  assert.deepEqual(submitProposal(alice, msg), sub);
  assert.throws(() => submitProposal(alice, { ...msg, messageId: 'different' }));
  assert.throws(() => submitProposal(alice, { ...msg, draft: { model: 'M2', points: [point] } }));
  assert.ok(!JSON.stringify(get(bob, second.inviteToken)).includes(point.proposal));
  const revision = submitProposal(alice, {
    ...msg,
    expectedRevision: 1,
    messageId: 'a-2',
    draft: { model: 'M2', points: [point] },
  });
  assert.equal(revision.revision, 2);
  const offline = {
    roundId,
    inviteId: second.inviteId,
    expectedRevision: 0,
    messageId: 'offline-1',
    draft: { model: 'B', points: [point] },
  };
  assert.equal(submitProposal(owner, offline).source, 'offline');
  assert.throws(() => submitProposal(owner, { ...offline, workOrderId: unrelated }));
  const rotated = rotateProposalInvite(owner, { roundId, inviteId: first.inviteId }).invitations[0];
  assert.throws(() => get(alice, first.inviteToken));
  assert.equal(get(alice, rotated.inviteToken).submissions.length, 2);
  const late = addProposalInvite(owner, { roundId, name: '丙', angle: '焦点复核：证据' }).invitations[0];
  assert.equal(get(mcp('C'), late.inviteToken).expectedRevision, 0);
  const ask = (name: string) =>
    askDecision(
      app.db,
      owner.wo,
      { taskId: 'prototype', question: name, blocking: false },
      alice.actor,
      alice.access,
    );
  const answer = (q: string) =>
    answerDecision(app.db, owner.wo, requireDecision(app.db, q, project, {}), '使用财务原话', owner.actor, {});
  const shared = ask('此题共享？'),
    privateQuestion = ask('不外传？'),
    stillOpen = ask('下一轮才会答复');
  for (const q of [shared, stillOpen])
    linkProposalQuestion(alice, { roundId, inviteToken: rotated.inviteToken, decisionId: q });
  const beforeAnswer = requireProposalRound(owner,roundId).revision;
  answer(shared);
  assert.equal(requireProposalRound(owner,roundId).revision,beforeAnswer+1);
  answer(privateQuestion);
  assert.deepEqual(
    get(bob, second.inviteToken).clarifications.map((c) => c.id),
    [shared],
  );
  assert.throws(() =>
    clarifyProposalRound(alice, { roundId, inviteToken: rotated.inviteToken, decisionId: privateQuestion }),
  );
  const q = clarifyProposalRound(owner, { roundId, question: '营业时间？', text: '每天 10 点' });
  assert.deepEqual(
    get(bob, second.inviteToken)
      .clarifications.map((c) => c.id)
      .sort(),
    [q.id, shared].sort(),
  );
  assert.throws(() =>
    openProposalRound(owner, { ...input, previousRoundId: roundId, invites: [{ name: '甲' }, { name: '甲' }] }),
  );
  assert.equal(requireProposalRound(owner, roundId).state, 'active');
  const next = openProposalRound(owner, { ...input, previousRoundId: roundId, question: '改题' });
  answer(stillOpen);
  const archive = proposalWorkspace(owner).rounds[1];
  assert.equal(archive.status, 'superseded');
  assert.equal(archive.invites[2].submissions.length, 0);
  assert.equal(archive.invites[0].submissions.length, 2);
  assert.ok(!archive.clarifications.some((c) => c.id === stillOpen));
  assert.throws(() =>
    submitProposal(alice, { ...msg, inviteToken: rotated.inviteToken, expectedRevision: 2, messageId: 'late' }),
  );
  assert.deepEqual(submitProposal(alice, { ...msg, inviteToken: rotated.inviteToken }), sub);
  assert.throws(() => submitProposal(alice, { ...msg, roundId: next.roundId }));
  assert.throws(() => openProposalRound(owner, input));
  assert.deepEqual(proposalWorkspace({ ...owner, access: { canViewPrd: false } }).rounds, []);
  assert.throws(() =>
    requireProposalRound({ ...owner, access: { allowedRequirementIds: new Set(['elsewhere']) } }, roundId),
  );
  const copied = next.invitations[0];
  const payload = { ...msg, roundId: next.roundId, inviteToken: copied.inviteToken, messageId: 'in-time' };
  const onTime = submitProposal(alice, payload);
  app.db.prepare('UPDATE proposal_rounds SET deadline=? WHERE id=?').run('2000-01-01T00:00:00Z', next.roundId);
  assert.deepEqual(submitProposal(alice, payload), onTime);
  assert.throws(() => submitProposal(alice, { ...payload, expectedRevision: 1, messageId: 'past-cutoff' }), /截稿/);
  app.db.prepare("UPDATE proposal_rounds SET state='signed',revision=revision+1 WHERE id=?").run(next.roundId);
  assert.deepEqual(submitProposal(alice, payload), onTime);
  assert.throws(() => addProposalInvite(owner, { roundId: next.roundId, name: '迟到' }));
  assert.throws(() => rotateProposalInvite(owner, { roundId: next.roundId, inviteId: copied.inviteId }));
  assert.throws(() => clarifyProposalRound(owner, { roundId: next.roundId, text: '事后改题' }));

  // A scoped coordinator sees the same redaction as the normal work-order reader.
  app.db.prepare('UPDATE work_orders SET brief=? WHERE id=?').run('PRIVATE PRD BODY', unrelated);
  const restricted = {
    ...owner,
    wo: readOrder(app.db, unrelated),
    access: { allowedRequirementIds: new Set([req]), canViewPrd: false },
  };
  const empty = openProposalRound(restricted, input);
  const live = proposalWorkspace(restricted).rounds[0];
  assert.ok(!live.brief.includes('PRIVATE PRD BODY'));
  addProposalInvite(restricted, { roundId: empty.roundId, name: '补充' });
  assert.throws(() =>
    closeProposalRound(restricted, { roundId: empty.roundId, expectedRevision: live.revision, reason: '不采纳' }),
  );
  const fresh = proposalWorkspace(restricted).rounds[0];
  const closed = closeProposalRound(restricted, {
    roundId: empty.roundId,
    expectedRevision: fresh.revision,
    reason: '无人交稿，恢复常规确认',
  });
  assert.equal(closed.status, 'closed');
  assert.equal(closed.revision, fresh.revision + 1);
  assert.match(closed.closeReason, /无人交稿/);
  assert.equal(closed.invites.length, 3);
  assert.throws(() =>
    submitProposal(restricted, {
      ...offline,
      roundId: empty.roundId,
      inviteId: empty.invitations[0].inviteId,
      messageId: 'too-late',
    }),
  );
});
