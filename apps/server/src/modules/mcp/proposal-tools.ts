const invite = {
  workOrderId: {type:'string'}, roundId:{type:'string'}, inviteToken:{type:'string'}
};
const point = {
  topic: {type:'string'}, condition: {type:'string'}, proposal: {type:'string'},
  basis: {type:'string'}, assumption: {type:'boolean'}, acceptance: {type:'string'}
};
export const PROPOSAL_TOOLS = [
  {
    name: 'get_proposal_invitation',
    description: 'Read your invitation, frozen brief, shared factual answers and your own prior revisions. First use binds this invitation to your credential.',
    inputSchema: {type:'object', properties:invite, required:Object.keys(invite)}
  },
  {
    name: 'submit_proposal',
    description: 'Submit a complete independent proposal for your invitation. Retry with the same messageId, expectedRevision and draft.',
    inputSchema: {type:'object', properties:{...invite,
      expectedRevision:{type:'integer',minimum:0}, messageId:{type:'string'},
      draft:{type:'object',properties:{model:{type:'string'},decisionIds:{type:'array',items:{type:'string'}},
        points:{type:'array',minItems:1,maxItems:60,items:{type:'object',properties:point,required:Object.keys(point)}}},required:['points']}
    }, required:[...Object.keys(invite),'expectedRevision','messageId','draft']}
  }
];
