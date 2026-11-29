const invite = {
  workOrderId: { type: 'string' },
  roundId: { type: 'string' },
  inviteToken: { type: 'string' },
};
const point = {
  topic: { type: 'string' },
  condition: { type: 'string' },
  proposal: { type: 'string' },
  basis: { type: 'string' },
  assumption: { type: 'boolean' },
  acceptance: { type: 'string' },
};
export const PROPOSAL_TOOLS = [
  {
    name: 'get_proposal_invitation',
    description: 'Read your frozen brief, shared answers and own revisions. First use binds the credential.',
    inputSchema: { type: 'object', properties: invite, required: Object.keys(invite) },
  },
  {
    name: 'submit_proposal',
    description: 'Submit a full proposal. Retry with identical messageId, expectedRevision and draft.',
    inputSchema: {
      type: 'object',
      properties: {
        ...invite,
        expectedRevision: { type: 'integer', minimum: 0, description: 'From get_proposal_invitation.' },
        messageId: { type: 'string' },
        draft: {
          type: 'object',
          properties: {
            model: { type: 'string' },
            decisionIds: { type: 'array', items: { type: 'string' } },
            points: {
              type: 'array',
              minItems: 1,
              maxItems: 60,
              items: { type: 'object', properties: point, required: Object.keys(point) },
            },
          },
          required: ['points'],
        },
      },
      required: [...Object.keys(invite), 'expectedRevision', 'messageId', 'draft'],
    },
  },
] as const;
