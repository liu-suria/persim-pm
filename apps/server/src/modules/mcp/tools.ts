import { TASK_RULE_SCENES } from '@persim/shared';
import { ENDPOINT_THEME_TOOL } from './handlers/endpoint-theme-handler.js';
import { UI_LIBRARY_TOOLS } from './handlers/ui-library-handlers.js';
import { DESIGN_REFERENCE_TOOLS } from './handlers/design-reference-handlers.js';

import { PROPOSAL_TOOLS } from './proposal-tools.js';

export const PRODUCT_TOOLS = [
  ...PROPOSAL_TOOLS,
  { name:'search_project_knowledge', description:'Search authorized, confirmed project evidence (kind="evidence", default) or on-demand workbench master skills (kind="skill", returns up to 3 compact cards).',
    inputSchema:{type:'object',properties:{
      projectId:{type:'string',description:'Required for kind="evidence"; optional for kind="skill" to include project-scoped skills.'},
      kind:{type:'string',enum:['evidence','skill'],description:'Search mode: evidence (default) or skill (on-demand workbench master skills).'},
      taskStage:{type:'string',description:'Optional stage filter when kind="skill" (discovery|prd|prototype|engineering|review|release).'},
      query:{type:'string'},
      limit:{type:'integer',minimum:1,maximum:3,description:'Max skill cards when kind="skill" (default 3, max 3).'},
      offset:{type:'integer',minimum:0}
    }}},
  { name:'get_workbench_skill', description:'Read the full 6-section playbook of an enabled workbench master skill by id or slug.',
    inputSchema:{type:'object',properties:{
      idOrSlug:{type:'string',description:'Skill ID (e.g. skill_policy-decision-table) or slug (e.g. policy-decision-table).'},
      projectId:{type:'string',description:'Optional project ID or slug to include project-scoped skills.'}
    },required:['idOrSlug']}},
  { name:'get_project_evidence', description:'Read a cited source version and quote.',
    inputSchema:{type:'object',properties:{projectId:{type:'string'},findingId:{type:'string'}},required:['projectId','findingId']}},
  {
    name: 'get_work_order_relay',
    description: 'Entry point for work-order execution: returns executionInstruction, lane, ownerDecisions, criterionReview, ruleIndex, project specs, and design context.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        taskId: { type: 'string' },
        agent: { type: 'string', description: 'Delegated name if different from the connector label. Claims bind to credentials.' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'record_work_order_conversation',
    description: 'Record progress, ask decisionQuestion for taskId, or transcribe exact ownerReply with questionId and stable externalMessageId. Mark scopeQuestion when acceptance changes.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        summary: { type: 'string' },
        proposalRoundId:{type:'string'}, inviteToken:{type:'string'}, shareWithRound:{type:'boolean',description:'Share the factual question and answer with this round.'},
        decisionQuestion:{type:'string'}, questionId:{type:'string'}, ownerReply:{type:'string'}, externalMessageId:{type:'string'},
        recommendation:{type:'string'},options:{type:'array',items:{type:'string'}},blocking:{type:'boolean'},scopeQuestion:{type:'boolean'},
        decisions: { type: 'array', items: { type: 'string' } },
        openQuestions: { type: 'array', items: { type: 'string' } },
        nextStep: { type: 'string' },
        taskId: { type: 'string' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'confirm_work_order_scope',
    description: 'Record owner-approved scope and deliverables. Required before drafting on standard work orders; skipped on quick_fix.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        deliveryKind: { type: 'string', enum: ['product','research','release_notes','acceptance_report'] },
        ownerConfirmation: { type: 'string', description: 'Verbatim answer approving this scope for production.' },
        understanding: { type: 'string' },
        goal: { type: 'string' },
        inScope: { type: 'string' },
        outOfScope: { type: 'string' },
        deliverables: { type: 'array', items: { type: 'string' } },
        acceptance: { type: 'array', items: { type: 'string' } }
      },
      required: ['workOrderId', 'ownerConfirmation']
    }
  },
  {
    name:'execute_work_order_step',
    description:'Claim, handoff, or deliver a step from relay.stepExecutions. Claim returns attemptId required by write tools. Agent/model self-reported.',
    inputSchema:{type:'object',properties:{
      workOrderId:{type:'string'},taskId:{type:'string'},action:{type:'string',enum:['claim','handoff','deliver']},
      agent:{type:'string'},model:{type:'string'},attemptId:{type:'string'},previousAttemptId:{type:'string'},
      briefVersionId:{type:'string'},summary:{type:'string'},evidence:{type:'string'}
    },required:['workOrderId','taskId','action']}
  },
  {
    name: 'advance_work_order_task',
    description: 'Start, complete, or reset a baseline task (clarify|requirements|business|prototype|prd|verify|apply_fix|self_check|tidy_*). Pair with execute_work_order_step when step executions are active.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        taskId: { type: 'string' },
        action: { type: 'string', description: 'start_task | complete_task | reset_task' },
        status: { type: 'string', description: 'working | completed | pending' },
        summary: { type: 'string' },
        evidence: { type: 'string' }
      },
      required: ['workOrderId', 'taskId']
    }
  },
  {
    name: 'create_or_update_requirement',
    description: 'Create/update requirement metadata & PRD draft for a workOrder. Status is human-only and ignored. Returns `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'get_working_draft; omit on create.' },
        workOrderId: { type: 'string' },
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        title: { type: 'string' },
        code: { type: 'string' },
        endpointId: { type: 'string' },
        endpointIds: { type: 'array', items: { type: 'string' } },
        priority: { type: 'string', description: 'p0|p1|p2' },
        docMode: { type: 'string', enum: ['prd', 'quick_spec'] },
        appetiteDays: { type: ['integer', 'null'], minimum: 1, description: 'Appetite time budget in days (positive integer or null).' },
        primaryKpiId: { type: ['string', 'null'], description: 'Primary linked project KPI ID (or null).' },
        summary: { type: 'string' },
        prdMarkdown: { type: 'string' },
        note: { type: 'string' }
      }
    }
  },
  {
    name: 'create_or_update_page',
    description: 'Create/update page metadata & specMd. HTML uses save_page_draft.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        workOrderId: { type: 'string' },
        requirementId: { type: 'string' },
        pageId: { type: 'string' },
        code: { type: 'string' },
        title: { type: 'string' },
        endpointId: { type: 'string' },
        menuPath: { type: 'string' },
        canonicalKey: { type: 'string' },
        sourcePageId: { type: 'string', description: 'Source page lineage ID.' },
        isReusable: { type: 'boolean' },
        specMd: { type: 'string' },
        changeRole: { type: 'string', description: 'new|modified|context or project key' },
        changeNote: { type: 'string' },
        note: { type: 'string' }
      }
    }
  },
  {
    name: 'delete_page',
    description: 'Trash an unconfirmed, unreferenced page. Ask the owner first; pass their reply verbatim as ownerConfirmation.',
    inputSchema: {
      type: 'object',
      required: ['pageId', 'ownerConfirmation', 'reason'],
      properties: {
        pageId: { type: 'string' },
        ownerConfirmation: { type: 'string' },
        reason: { type: 'string' },
        workOrderId: { type: 'string' }
      }
    }
  },
  {
    name: 'link_requirement_context_pages',
    description: 'Link project context pages to a requirement.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        attemptId: { type: 'string', description: 'Step claim ID.' },
        requirementId: { type: 'string' },
        pages: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pageId: { type: 'string' },
              pageCode: { type: 'string' },
              note: { type: 'string' }
            }
          }
        },
        replace: { type: 'boolean' }
      },
      required: ['requirementId', 'pages']
    }
  },
  {
    name: 'resolve_work_order_annotation',
    description: 'Mark a 4D canvas DOM pin annotation resolved.',
    inputSchema: {
      type: 'object',
      properties: {
        annotationId: { type: 'string' },
        workOrderId: { type: 'string' },
        resolutionNote: { type: 'string' }
      },
      required: ['annotationId']
    }
  },
  {
    name: 'list_work_orders',
    description: 'Filter orders by status.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        status: { type: 'string', description: 'open|in_progress|submitted|awaiting_review|rework|accepted|resolved|closed' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_work_order_brief',
    description: 'Full readable brief. Prefer get_work_order_relay during active work-order execution.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        briefVersionId: { type: 'string', description: 'Issued brief ID.' },
        mode: { type: 'string' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'get_working_draft',
    description: 'Read draft and revision before editing.',
    inputSchema: {
      type: 'object',
      properties: {
        entityType: { type: 'string', enum: ['requirement_prd', 'page_html'] },
        entityId: { type: 'string' }
      },
      required: ['entityType', 'entityId']
    }
  },
  {
    name: 'save_prd_draft',
    description: 'Save PRD working draft. Formal releases use the confirmed PRD milestone. Returns Auto-Lint `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'get_working_draft; omit on create.' },
        requirementId: { type: 'string' },
        content: { type: 'string' },
        note: { type: 'string' },
        workOrderId: { type: 'string' }
      },
      required: ['requirementId', 'content']
    }
  },
  {
    name: 'save_page_draft',
    description: 'Save pure-v2 HTML (data-nav="view:<key>"|"page:<key>"|"back"; never ?entry= or *.html; desktop uses persim:shared/desktop/admin-*), assets, specMd. Returns lint.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'get_working_draft; omit on create.' },
        pageId: { type: 'string' },
        content: { type: 'string' },
        assets: { type: 'object', description: 'path → text | data: URL | {encoding:"base64",data} | null (remove). Unsent files carry over.' },
        note: { type: 'string' },
        specMd: { type: 'string' },
        baseSpecMd: { type: 'string', description: 'First save only: the spec you started from, when replacing a spec someone else wrote.' },
        workOrderId: { type: 'string' }
      },
      required: ['pageId', 'content']
    }
  },
  {
    name: 'submit_work_order',
    description: 'Verify the requirement page list, then submit for review. Check receipt warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        briefVersionId: { type: 'string', description: 'Issued brief ID.' },
        criterionEvidence: { type:'array', description:'Per criterion (0-based); rework: relay.criterionReview.',items:{
          type:'object',properties:{index:{type:'integer',minimum:0},location:{type:'string'},artifactVersion:{type:'string'},explanation:{type:'string'},source:{type:'string',description:'Output ID, report field or external; omit for whole delivery.'}},
          required:['index','location','artifactVersion','explanation'] } },
        summary: { type: 'string' },
        deliveryReport: { type: 'object', properties: {
          content: { type: 'string' }, evidence: { type: 'string' }, counterEvidence: { type: 'string' },
          decision: { type: 'string', enum: ['continue','pause','stop'] },
          reopenCondition: { type: 'string', maxLength: 500, description: 'Evidence needed to reopen.' }
        }, required: ['content','evidence'] },
        visibleChanges: { type: 'string' },
        alignedSiblings: { type: 'string' },
        pendingDecisions: { type: 'string' },
        siblingChecks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'checked', 'not_applicable'] },
              note: { type: 'string' }
            }
          }
        },
        allowPageDrop: { type: 'boolean', description: 'PM confirmation required to drop confirmed pages.' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'list_page_flow_rules',
    description: '[Deprecated — use list_requirement_flows / save_requirement_flow] List legacy page flow rules.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        pageId: { type: 'string' },
        direction: { type: 'string', enum: ['outgoing', 'incoming', 'both'] }
      }
    }
  },
  {
    name: 'list_requirement_flows',
    description: 'List mobile main flow storyboards.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        endpointId: { type: 'string' }
      }
    }
  },
  {
    name: 'save_requirement_flow',
    description: 'Create/update requirement flow storyboard (auto-assigns code).',
    inputSchema: {
      type: 'object',
      required: ['requirementId'],
      properties: {
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        flowId: { type: 'string' },
        workOrderId: { type: 'string' },
        attemptId: { type: 'string' },
        expectedUpdatedAt: { type: 'string', description: 'Required to replace nodes on existing board.' },
        endpointId: { type: ['string', 'null'] },
        projectFlowId: { type: ['string', 'null'], description: 'Project flow ID.' },
        projectFlowCode: { type: 'string', description: 'Project flow code (e.g. F-M-01).' },
        title: { type: 'string' },
        description: { type: 'string' },
        sortOrder: { type: 'number' },
        nodes: { type: 'array', items: { type: 'object' } }
      }
    }
  },
  {
    name: 'upsert_page_flow_rules',
    description: '[Deprecated — use list_requirement_flows / save_requirement_flow] Append same-end rules. Replace removes omitted rules. Parent IDs are batch-local.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        attemptId: { type: 'string', description: 'Step claim ID.' },
        projectId: { type: 'string' },
        pageId: { type: 'string' },
        mode: { type: 'string', enum: ['replace', 'append'], default: 'append' },
        preview: { type: 'boolean', description: 'Preview the rules removed by replace.' },
        expectedRuleRevision: { type: 'string', description: 'Revision from a replace preview.' },
        rules: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              parentRuleId: { type: ['string', 'null'] },
              modalEntryFile: { type: 'string' },
              requirementId: { type: ['string', 'null'] },
              sourceType: { type: 'string', enum: ['page', 'external'] },
              externalChannel: { type: 'string', description: 'qrcode|miniprogram_launch|app_launch|push_msg|share_card|h5_link|other' },
              externalEntryLabel: { type: 'string' },
              scenarioName: { type: 'string' },
              entryCode: { type: 'string' },
              sourcePageId: { type: 'string' },
              sourcePageCode: { type: 'string' },
              triggerLabel: { type: 'string' },
              conditionLabel: { type: 'string' },
              actionType: { type: 'string', enum: ['forward', 'return_to_source', 'toast_stay', 'stay_end'] },
              targetPageId: { type: ['string', 'null'] },
              targetPageCode: { type: ['string', 'null'] },
              targetSubView: { type: ['string', 'null'] },
              toastText: { type: ['string', 'null'] },
              note: { type: ['string', 'null'] }
            },
            required: ['triggerLabel', 'actionType']
          }
        }
      },
      required: ['pageId', 'rules']
    }
  },
  {
    name: 'extract_page_copy_bundle',
    description: 'Extract UI copy & specMd from a page for copy polish.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string' }
      },
      required: ['pageId']
    }
  },
  {
    name: 'get_project_specs',
    description: 'Read specs, UI kits, active endpoints and optional endpoint shell/golden pages.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpointId: { type: 'string', description: 'Include shell contract and golden pages.' },
        ruleScene: { type: 'string', enum: Object.keys(TASK_RULE_SCENES), description: 'Read rules that apply to this task.' },
        ruleId: { type: 'string', description: 'Read enabled rule text and version.' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_project_context_pack',
    description: 'Read project strategic context pack (charter with BRD/MRD fields, KPIs, and competitors).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (defaults to token-scoped project when omitted).' }
      }
    }
  },
  {
    name: 'get_project_architecture',
    description: 'Read project architecture registry (domain entities, ID prefixes, state machines, ADRs, actor capabilities) or strategy-to-delivery rollup.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional only when token is pinned to one project).' },
        section: { type: 'string', enum: ['summary', 'entities', 'adrs', 'capabilities', 'delivery'], description: 'Section to read (default: summary).' },
        key: { type: 'string', description: 'Optional entityKey, ADR id, actorKey, or kpiId (when section=delivery).' },
        endpointId: { type: 'string', description: 'Optional endpoint ID filter.' },
        requirementId: { type: 'string', description: 'Optional requirement ID filter (for ADRs).' },
        status: { type: 'string', description: 'Optional ADR status filter (proposed|accepted|superseded).' },
        cursor: { type: 'string', description: 'Optional pagination cursor.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Page size (default 20, max 50).' }
      }
    }
  },
  {
    name: 'check_architecture_impact',
    description: 'Analyze cross-artifact impact and architecture compliance findings for an entity, ADR, capability, endpoint, KPI, requirement, page, contract, rule, or work order.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional only when token is pinned to one project).' },
        kind: { type: 'string', enum: ['entity', 'adr', 'capability', 'endpoint', 'kpi', 'requirement', 'page', 'contract', 'rule', 'workOrder'] },
        key: { type: 'string', description: 'Target key or ID (actorKey when kind=capability).' },
        endpointId: { type: 'string', description: 'Required when kind=capability.' },
        member: { type: 'string', description: 'Optional field, state, action, or prefix to narrow impact.' },
        cursor: { type: 'string', description: 'Optional pagination cursor.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Page size (default 20, max 50).' }
      },
      required: ['kind', 'key']
    }
  },
  {
    name: 'propose_architecture_adr',
    description: 'Create or update a draft Architecture Decision Record (ADR) strictly with status="proposed" for human PM sign-off in the workbench UI. Never auto-accepts.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional only when token is pinned to one project).' },
        adrId: { type: 'string', description: 'ADR identifier (e.g. ADR-002).' },
        title: { type: 'string', description: 'Concise ADR title.' },
        context: { type: 'string', description: 'Architectural background and problem statement.' },
        decision: { type: 'string', description: 'Proposed architectural decision.' },
        rejectedAlternatives: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              option: { type: 'string' },
              reason: { type: 'string' }
            },
            required: ['option', 'reason']
          }
        },
        affectedScope: {
          type: 'object',
          properties: {
            entityKeys: { type: 'array', items: { type: 'string' } },
            endpointIds: { type: 'array', items: { type: 'string' } },
            requirementIds: { type: 'array', items: { type: 'string' } },
            constraints: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  entityKey: { type: 'string' },
                  field: { type: 'string' },
                  op: { type: 'string', enum: ['eq', 'neq', 'in', 'not_in'] },
                  value: {}
                },
                required: ['field', 'op', 'value']
              }
            }
          }
        },
        expectedRevision: { type: 'integer', minimum: 0, description: '0 when creating a new ADR (default); current revision when updating an existing proposed ADR.' }
      },
      required: ['adrId', 'title', 'context', 'decision']
    }
  },
  {
    name: 'list_dev_issues',
    description: 'List developer collaboration issues for the project (optionally filtered by requirementId and status).',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional when token is pinned to one project).' },
        requirementId: { type: 'string', description: 'Optional requirement ID filter.' },
        status: { type: 'string', enum: ['open', 'resolved', 'wontfix', 'all'], description: 'Status filter (default: open).' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max items to return (default 50, max 100).' }
      }
    }
  },
  {
    name: 'reply_dev_issue',
    description: 'Reply to a developer collaboration issue and optionally update its status (open|resolved|wontfix).',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID or slug.' },
        issueId: { type: 'string', description: 'Target dev issue ID.' },
        reply: { type: 'string', description: 'Product reply / clarification text.' },
        status: { type: 'string', enum: ['open', 'resolved', 'wontfix'], description: 'Optional updated status.' }
      },
      required: ['issueId', 'reply']
    }
  },
  {
    name: 'upsert_acceptance_criteria',
    description: 'Insert or update structured Given/When/Then acceptance criteria rows for a requirement and return the updated list.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID or slug.' },
        requirementId: { type: 'string', description: 'Target requirement ID.' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Existing acceptance criterion ID when updating; omit to create.' },
              title: { type: 'string' },
              givenText: { type: 'string' },
              whenText: { type: 'string' },
              thenText: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'passed', 'failed', 'waived'] }
            },
            required: ['title', 'givenText', 'whenText', 'thenText']
          }
        }
      },
      required: ['requirementId', 'items']
    }
  },
  {
    name: 'list_tracking_events',
    description: 'List analytics tracking plan events for the project (filterable by requirementId, endpointId, kpiId, status).',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional when token is pinned to one project).' },
        requirementId: { type: 'string' },
        endpointId: { type: 'string' },
        kpiId: { type: 'string' },
        status: { type: 'string', enum: ['planned', 'implemented', 'verified'] }
      }
    }
  },
  {
    name: 'upsert_tracking_event',
    description: 'Create or update (by eventKey) an analytics tracking plan event linked to a requirement, endpoint, and/or KPI.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID or slug (optional when token is pinned to one project).' },
        eventKey: { type: 'string', description: 'Unique tracking event key.' },
        eventName: { type: 'string', description: 'Display name of the tracking event.' },
        triggerAction: { type: 'string', description: 'Trigger action or timing.' },
        requirementId: { type: ['string', 'null'] },
        endpointId: { type: ['string', 'null'] },
        kpiId: { type: ['string', 'null'] },
        properties: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              type: { type: 'string', enum: ['string', 'number', 'boolean', 'enum', 'object'] },
              required: { type: 'boolean' },
              description: { type: 'string' }
            },
            required: ['name', 'type', 'required']
          }
        },
        status: { type: 'string', enum: ['planned', 'implemented', 'verified'] },
        owner: { type: 'string' }
      },
      required: ['eventKey', 'eventName']
    }
  },
  ENDPOINT_THEME_TOOL,
  ...UI_LIBRARY_TOOLS,
  ...DESIGN_REFERENCE_TOOLS
] as const;


export const ACCEPT_WORK_ORDER_TOOL = {
  name: 'accept_work_order',
  description: 'Record explicit owner confirmation accepting a submitted work order. Preview first, then submit with revision and verbatim ownerConfirmation.',
  inputSchema: {
    type: 'object',
    properties: {
      workOrderId: { type: 'string' }, preview: { type: 'boolean', description: 'Preview scope and revision for owner confirmation.' }, revision: { type: 'string', description: 'Required: owner-approved revision.' }, note: { type: 'string' },
      ownerConfirmation: { type: 'string', description: 'Verbatim owner response accepting the previewed revision.' },
      lintExceptionReason: { type:'string',maxLength:1500,description:'Record the owner’s reason for accepting the specific errors in this revision.' },
      confirmLintErrors: { type: 'boolean', description: 'Explicit owner override of error findings shown in the preview.' },
      confirmMilestones: { type: 'boolean' }, acceptWithOpenAnnotations: { type: 'boolean' }
    },
    required: ['workOrderId'],
    anyOf: [
      { required: ['preview'], properties: { preview: { const: true } } },
      { required: ['revision', 'ownerConfirmation'] }
    ]
  }
} as const;
