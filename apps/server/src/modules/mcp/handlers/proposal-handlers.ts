import { CommandError } from '../../../utils/command.js';
import { runTransaction } from '../../../db/connection.js';
import { askDecision } from '../../work-orders/owner-decisions.js';
import {
  linkProposalQuestion,
  proposalInvitation,
  submitProposal,
  type ProposalContext,
} from '../../work-orders/proposal-rounds.js';
import { assertOrderAccess, readOrder } from '../../work-order-model/order-access.js';
import { ensureWorkOrderPipeline } from '../../work-order-model/work-order-pipeline.js';
import { executionActor, toolResult, type ProductToolContext } from './shared.js';

export function handleProposalTool(ctx: ProductToolContext, name: string, args: Record<string, unknown>) {
  const { db, auth } = ctx;
  const execute = () => {
    if (typeof args.workOrderId !== 'string' || !args.workOrderId.trim()) throw new CommandError('请提供工单编号', 400);
    const wo = readOrder(db, args.workOrderId);
    assertOrderAccess(db, wo, auth);
    const participant: ProposalContext = {
      db,
      wo,
      access: auth,
      actor: auth.actor,
      credential: executionActor(auth).key,
    };
    if (name === 'get_proposal_invitation') return toolResult(proposalInvitation(participant, args));
    if (name === 'submit_proposal') return toolResult(submitProposal(participant, args));
    if (
      args.shareWithRound !== true ||
      !args.decisionQuestion ||
      args.scopeQuestion ||
      args.ownerReply !== undefined ||
      args.questionId !== undefined
    )
      throw new CommandError('请明确共享本轮的事实问题；更改范围须单独由负责人确认', 400);
    const invitation = proposalInvitation(participant, {
      roundId: args.proposalRoundId,
      inviteToken: args.inviteToken,
    });
    const taskId = args.taskId ?? ensureWorkOrderPipeline(db, wo).tasks.find((task) => task.phase === 'discovery')?.id;
    const questionId = askDecision(
      db,
      wo,
      { ...args, question: args.decisionQuestion, taskId, blocking: args.blocking ?? false },
      auth.actor,
      auth,
      undefined,
      invitation.inviteId,
    );
    linkProposalQuestion(participant, {
      roundId: invitation.roundId,
      inviteToken: args.inviteToken,
      decisionId: questionId,
    });
    return toolResult({ ok: true, questionId, sharedWithRound: true });
  };
  // A failed link must roll back the question and the first-use credential binding together.
  if (db.isTransaction) return execute();
  try {
    return runTransaction(db, execute);
  } catch (error) {
    if (error instanceof CommandError) return toolResult({ error: error.message, status: error.statusCode }, true);
    throw error;
  }
}
