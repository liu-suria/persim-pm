import { TASK_RULE_SCENES } from '@persim/shared';
import { ENDPOINT_THEME_TOOL } from './handlers/endpoint-theme-handler.js';
import { UI_LIBRARY_TOOLS } from './handlers/ui-library-handlers.js';

import { PROPOSAL_TOOLS } from './proposal-tools.js';

export const PRODUCT_TOOLS = [
  ...PROPOSAL_TOOLS,
  { name:'search_project_knowledge', description:'Search authorized, confirmed project evidence.',
    inputSchema:{type:'object',properties:{projectId:{type:'string'},query:{type:'string'},offset:{type:'integer',minimum:0}},required:['projectId']}},
  { name:'get_project_evidence', description:'Read a cited source version and quote.',
    inputSchema:{type:'object',properties:{projectId:{type:'string'},findingId:{type:'string'}},required:['projectId','findingId']}},
  {
    name: 'get_work_order_relay',
    description: 'Call first: executionInstruction, ownerDecisions, criterionReview, design context.',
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
    description: 'Record progress, ask decisionQuestion for taskId, or transcribe exact ownerReply with questionId and stable externalMessageId. Mark scopeQuestion on a question or reply changing acceptance for owner confirmation.',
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
    description: 'Record owner-approved scope and deliverables.',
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
    description:'Read relay.stepExecutions to claim/handoff/deliver. Writes use attemptId. Agent/model self-reported.',
    inputSchema:{type:'object',properties:{
      workOrderId:{type:'string'},taskId:{type:'string'},action:{type:'string',enum:['claim','handoff','deliver']},
      agent:{type:'string'},model:{type:'string'},attemptId:{type:'string'},previousAttemptId:{type:'string'},
      briefVersionId:{type:'string'},summary:{type:'string'},evidence:{type:'string'}
    },required:['workOrderId','taskId','action']}
  },
  {
    name: 'advance_work_order_task',
    description: 'Start, complete or reset a baseline task (clarify|requirements|business|prototype|prd|verify|apply_fix|self_check|tidy_*).',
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
    description: 'Create/update requirement metadata & PRD draft, linked to workOrder. Never modifies requirement status (human-managed in workbench/review site). Returns Auto-Lint `lint`.',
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
        summary: { type: 'string' },
        prdMarkdown: { type: 'string' },
        note: { type: 'string' }
      }
    }
  },
  {
    name: 'create_or_update_page',
    description: 'Create/update prototype page (metadata, specMd, HTML, entries, assets). Never modifies page review_status (human-managed). Returns Auto-Lint `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'get_working_draft; omit on create.' },
        workOrderId: { type: 'string' },
        requirementId: { type: 'string' },
        pageId: { type: 'string' },
        code: { type: 'string' },
        title: { type: 'string' },
        endpointId: { type: 'string' },
        entryFile: { type: 'string' },
        menuPath: { type: 'string' },
        canonicalKey: { type: 'string' },
        sourcePageId: { type: 'string', description: 'Source lineage. Workbench copy inherits the bundle and allocates a version.' },
        isReusable: { type: 'boolean' },
        specMd: { type: 'string' },
        changeRole: { type: 'string', description: 'new|modified|context or project key' },
        changeNote: { type: 'string' },
        htmlContent: { type: 'string' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              title: { type: 'string' },
              file: { type: 'string' },
              html: { type: 'string' }
            }
          }
        },
        assets: { type: 'object' },
        note: { type: 'string' }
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
    description: 'Full or relay brief. get_work_order_relay gives the current step and decisions.',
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
    description: 'Save pure-v2 HTML (use data-nav="view:<key>" / data-nav="page:<key>", never ?entry= or *.html; desktop pages use 7 modular shared assets), entries, assets, specMd. Returns lint.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Step claim ID.' },
        html: { type: 'string', description: 'Alias for content.' },
        expectedRevision: { type: ['string', 'null'], description: 'get_working_draft; omit on create.' },
        pageId: { type: 'string' },
        content: { type: 'string' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              title: { type: 'string' },
              file: { type: 'string' },
              html: { type: 'string' }
            }
          }
        },
        assets: { type: 'object' },
        note: { type: 'string' },
        specMd: { type: 'string' },
        workOrderId: { type: 'string' }
      },
      required: ['pageId'],
      anyOf: [{ required: ['content'] }, { required: ['entries'] }, { required: ['assets'] }, { required: ['html'] }]
    }
  },
  {
    name: 'submit_work_order',
    description: 'Verify the requirement page list, then submit for review. Check receipt for historical page warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        briefVersionId: { type: 'string', description: 'Issued brief ID.' },
        criterionEvidence: { type:'array', description:'Per original criterion (zero-based); rework uses relay.criterionReview.',items:{
          type:'object',properties:{index:{type:'integer',minimum:0},location:{type:'string'},artifactVersion:{type:'string'},explanation:{type:'string'},source:{type:'string',description:'Order output ID, report field or external. Omit for whole delivery.'}},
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
    description: 'List page flow rules.',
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
    description: 'Create/update a requirement main flow storyboard.',
    inputSchema: {
      type: 'object',
      required: ['requirementId'],
      properties: {
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        flowId: { type: 'string' },
        workOrderId: { type: 'string' },
        attemptId: { type: 'string' },
        expectedUpdatedAt: { type: 'string', description: 'Required to replace nodes on an existing board. Read updatedAt from list_requirement_flows.' },
        endpointId: { type: ['string', 'null'] },
        projectFlowId: { type: ['string', 'null'], description: 'Optional project main flow ID to bind (assigns projectFlowCode & version number).' },
        projectFlowCode: { type: 'string', description: 'Optional project main flow code (e.g. F-M-01) to bind to an existing project flow.' },
        title: { type: 'string' },
        description: { type: 'string' },
        sortOrder: { type: 'number' },
        nodes: { type: 'array', items: { type: 'object' } }
      }
    }
  },
  {
    name: 'upsert_page_flow_rules',
    description: 'Append same-end rules. Replace removes omitted rules. Parent IDs are batch-local.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        attemptId: { type: 'string', description: 'Step claim ID.' },
        projectId: { type: 'string' },
        pageId: { type: 'string' },
        mode: { type: 'string', enum: ['replace', 'append'], default: 'append' },
        preview: { type: 'boolean', description: 'Preview the rules removed by replace.' },
        expectedRuleRevision: { type: 'string', description: 'Replacement preview revision, covering current rules and submitted batch.' },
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
    name: 'get_prototype_template',
    description: '[Deprecated] Legacy full-page template lookup kept for compatibility. Prefer get_project_specs / get_ui_library atomicControls and endpointStyleKits instead.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: { type: 'string' }
      }
    }
  },
  ENDPOINT_THEME_TOOL,
  ...UI_LIBRARY_TOOLS
] as const;


export const ACCEPT_WORK_ORDER_TOOL = {
  name: 'accept_work_order',
  description: 'Record the responsible workbench user’s acceptance of a submitted work order.',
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
