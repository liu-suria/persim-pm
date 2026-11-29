import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './fixtures/authenticated-setup.js';

test('original-chat answers are shared only with the explicitly invited round and its signed scope is used for delivery', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const owner = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'owner', displayName: '负责人', password: 'ValidPass!12345' },
  });
  assert.equal(owner.statusCode, 201, owner.body);
  const cookie = [owner.headers['set-cookie']]
    .flat()
    .map((s) => s?.split(';')[0])
    .join('; ');
  const write = async (url: string, payload: Record<string, unknown>, status = 200) => {
    const response = await app.inject({ method: 'POST', url, headers: { cookie }, payload });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  };
  const project = await write('/api/projects', { name: '签收需求', slug: 'competition' }, 201);
  const base = '/api/projects/' + project.id;
  const req = await write(base + '/requirements', { title: '夜班签收' }, 201);
  const order = (await write(base + '/work-orders', { goal: '制作夜班签收页面', requirementId: req.id }, 201)).workOrder
    .id;
  const path = '/api/work-orders/' + order;
  const token = async () => (await write(base + '/dev-tokens', { label: '观察员', track: 'product' }, 201)).token;
  const [first, second] = [await token(), await token()];
  const { roundId, invitations } = await write(path + '/proposals', {
    action: 'open',
    question: '何时允许交班？',
    invites: [{ name: '门店' }, { name: '审计' }],
  });
  async function rpc(key: string, name: string, args: Record<string, unknown>, status = 200) {
    const reply = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: 'Bearer ' + key },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { workOrderId: order, ...args } },
      },
    });
    assert.equal(reply.statusCode, 200, reply.body);
    const result = reply.json().result;
    const data = JSON.parse(result.content[0].text);
    assert.equal(result.isError ? data.status : 200, status, JSON.stringify(data));
    return data;
  }
  const i1 = { roundId, inviteToken: invitations[0].inviteToken },
    i2 = { roundId, inviteToken: invitations[1].inviteToken };
  const own = await rpc(first, 'get_proposal_invitation', i1);
  const peer = await rpc(second, 'get_proposal_invitation', i2);
  assert.equal(own.brief, peer.brief);
  const question = { decisionQuestion: '夜班交班由谁签字？', taskId: 'clarify', blocking: false };
  const privateId = (await rpc(second, 'record_work_order_conversation', {
    ...question, proposalRoundId: roundId, inviteToken: i2.inviteToken, shareWithRound: false,
  })).questionId;
  const sharedArgs = { ...question, proposalRoundId: roundId, inviteToken: i1.inviteToken, shareWithRound: true };
  const sharedId = (await rpc(first, 'record_work_order_conversation', sharedArgs)).questionId;
  assert.notEqual(sharedId, privateId);
  assert.equal((await rpc(first, 'record_work_order_conversation', sharedArgs)).questionId, sharedId);
  for (const [key, id, answer] of [
    [second, privateId, '个人备忘'],
    [first, sharedId, '由当班主管签字'],
  ]) {
    await rpc(key, 'record_work_order_conversation', {
      questionId: id,
      ownerReply: answer,
      externalMessageId: 'original-reply-' + id,
    });
  }
  assert.deepEqual(
    (await rpc(second, 'get_proposal_invitation', i2)).clarifications.map((item: { id: string }) => item.id),
    [sharedId],
  );
  const draft = {
    model: '研究模型',
    points: [
      {
        topic: '弱网',
        condition: '离线时',
        proposal: '允许纸签',
        basis: '值班记录',
        acceptance: '回网补录',
        assumption: false,
      },
    ],
    decisionIds: [sharedId],
  };
  const message = { ...i1, messageId: 'thread-1:8', expectedRevision: 0, draft };
  const revision = await rpc(first, 'submit_proposal', message);
  assert.equal((await rpc(first, 'submit_proposal', message)).id, revision.id);
  assert.equal((await rpc(second, 'get_proposal_invitation', i2)).submissions.length, 0);
  // Separate chats often both number their messages from 1. The invitation identifies each conversation.
  for (const [index, expectedRevision] of [1, 0].entries()) {
    const receipt = {
      action: 'submit',
      roundId,
      inviteId: invitations[index].inviteId,
      messageId: '1',
      expectedRevision,
      draft,
    };
    const saved = await write(path + '/proposals', receipt);
    assert.equal((await write(path + '/proposals', receipt)).id, saved.id);
  }
  const ownerOnly = await app.inject({ url: path + '/proposals', headers: { authorization: 'Bearer ' + first } });
  assert.ok([401, 403].includes(ownerOnly.statusCode), ownerOnly.body);
  await write(path + '/stage-action', { action: 'confirm_scope' }, 409);
  const view = (await app.inject({ url: path + '/proposals?roundId=' + roundId, headers: { cookie } })).json();
  const signed = await write(path + '/proposals', {
    action: 'sign',
    roundId,
    ...view,
    items: view.items.map((i: object) => ({ ...i, field: 'acceptance', disposition: 'adopt', reason: '现场验证' })),
    ownerConfirmation: '按此范围制作',
  });
  const brief = (await app.inject({ url: path + '/brief', headers: { cookie } })).json();
  assert.equal(signed.signedBrief.id, brief.version.id);
  assert.match(brief.fullBrief, /允许纸签/);
});
