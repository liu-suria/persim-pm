export interface ProposalPoint {
  topic: string;
  condition: string;
  proposal: string;
  basis: string;
  assumption: boolean;
  acceptance: string;
}

export interface ProposalDraft {
  model: string;
  points: ProposalPoint[];
  decisionIds?: string[];
}

export interface ProposalSubmission {
  id: string;
  revision: number;
  submittedAt: string;
  source: 'mcp' | 'offline';
  draft: ProposalDraft;
}

export interface ProposalInvite {
  id: string;
  name: string;
  angle: string;
  submissions: ProposalSubmission[];
}

export interface ProposalRound {
  id: string;
  number: number;
  question: string;
  brief: string;
  status: 'open' | 'signed' | 'superseded' | 'closed';
  revision: number;
  closeReason: string;
  createdAt: string;
  deadline: string;
  invites: ProposalInvite[];
  clarifications: Array<{ id: string; question: string; answer: string }>;
}

export interface ProposalWorkspace {
  rounds: ProposalRound[];
}

export interface ProposalInvitation {
  workOrderId: string;
  roundId: string;
  inviteId: string;
  name: string;
  angle: string;
  question: string;
  brief: string;
  roundNumber: number;
  expectedRevision: number;
  clarifications: ProposalRound['clarifications'];
  submissions: ProposalSubmission[];
}

export interface ProposalInvitationTokens {
  roundId: string;
  invitations: Array<{ inviteId: string; inviteToken: string }>;
}

export interface ProposalReceipt {
  workOrderId: string;
  roundId: string;
  inviteId: string;
  messageId: string;
  expectedRevision: number;
  draft: ProposalDraft;
}

const header = '需求竞稿回执';

export function formatProposalInvitation(invitation: ProposalInvitation, inviteToken?: string): string {
  const { workOrderId, roundId, inviteId, expectedRevision } = invitation;
  const template: ProposalReceipt = {
    workOrderId,
    roundId,
    inviteId,
    expectedRevision,
    messageId: '本次会话的唯一消息标识',
    draft: {
      model: '',
      points: [{ topic: '', condition: '', proposal: '', basis: '', assumption: false, acceptance: '' }],
      decisionIds: [],
    },
  };
  const original = invitation.submissions.find((s) => s.revision === expectedRevision);
  return [
    '需求竞稿 · 第 ' + invitation.roundNumber + ' 轮 · ' + invitation.name,
    invitation.angle && '观察角度 · ' + invitation.angle,
    '本轮问题 · ' + invitation.question,
    invitation.brief,
    ...invitation.clarifications.map((d) => '本轮共同澄清 ' + d.id + '\n' + d.question + '\n负责人原话 · ' + d.answer),
    original && '你先前提交的第 ' + original.revision + ' 版稿件\n' + JSON.stringify(original.draft),
    '请独立交稿，按业务问题列出适用条件、建议、可核对的依据和验收场景。缺少依据时标记 assumption=true，并说明如何验证。每次修改提交完整稿，保留仍适用的条目。',
    '向负责人提问时说明哪些澄清需要同步给本轮参与者。比较和范围签发由负责人办理。',
    inviteToken &&
      '连接 MCP 时先读取 get_proposal_invitation' +
        JSON.stringify({ workOrderId, roundId, inviteToken }) +
        '。交稿调用 submit_proposal，传入 workOrderId、roundId、inviteToken、expectedRevision、messageId 和 draft。重试使用原消息标识与原稿。' +
        '如需把事实澄清共享给本轮所有参与者，调用 record_work_order_conversation，带上 workOrderId、proposalRoundId（本轮 roundId）、inviteToken、decisionQuestion 和 shareWithRound=true。负责人可在原会话答复，再次读取自己的邀请即可看到已共享的答复。',
    '普通聊天可将下面的回执填好后交给负责人粘贴。messageId 填本次实际消息标识，新一版使用新标识。decisionIds 可引用本轮已共享的决定。',
    header + '\n' + JSON.stringify(template, null, 2),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function parseProposalReceipt(raw: string): ProposalReceipt {
  const body = raw.trim();
  let value: unknown;
  try {
    value = JSON.parse(body.startsWith(header) ? body.slice(header.length).trim() : body);
  } catch {
    throw new Error('请粘贴完整的需求竞稿 JSON 回执');
  }
  const item = value as Partial<ProposalReceipt> | null;
  if (
    !item ||
    ![item.workOrderId, item.roundId, item.inviteId, item.messageId].every((v) => typeof v === 'string' && v.trim()) ||
    item.messageId === '本次会话的唯一消息标识' ||
    !Number.isInteger(item.expectedRevision) ||
    item.expectedRevision! < 0 ||
    !Array.isArray(item.draft?.points) ||
    !item.draft.points.length
  ) {
    throw new Error('请核对回执中的工单、轮次、邀请、消息标识、原修订号和稿件');
  }
  return item as ProposalReceipt;
}
