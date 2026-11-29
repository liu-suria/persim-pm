import { TASK_RULE_SCENES } from '@persim/shared';
import { ENDPOINT_THEME_TOOL } from './handlers/endpoint-theme-handler.js';
import { UI_LIBRARY_TOOLS } from './handlers/ui-library-handlers.js';

import { PROPOSAL_TOOLS } from './proposal-tools.js';

export const PRODUCT_TOOLS = [
  ...PROPOSAL_TOOLS,
  {
    name: 'get_work_order_relay',
    description: 'Call first. Read executionInstruction for the live next step, ownerDecisions for in-chat answers, and criterionReview for outstanding evidence. Includes PRD/pages, annotations, rules and design context.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        taskId: { type: 'string' },
        agent: { type: 'string', description: 'Optional assigned Agent name for this handoff. Use when the connector label differs from the delegated name. Active work remains bound to its claiming credential.' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'record_work_order_conversation',
    description: 'Record a round, ask decisionQuestion for taskId, or transcribe the owner’s exact ownerReply with questionId and a stable externalMessageId. Mark scopeQuestion on either the question or the reply if acceptance changes. The owner confirms in the workbench.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        summary: { type: 'string' },
        proposalRoundId:{type:'string'}, inviteToken:{type:'string'}, shareWithRound:{type:'boolean',description:'Explicitly share this factual question and its subsequent answer with the invited participants of this round.'},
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
    description: 'Record the owner’s explicit approval of the current scope and deliverables. Task completion alone is not approval.',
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
    description:'Claim, hand off or deliver one delegated step. Read get_work_order_relay.stepExecutions first. Use the returned attemptId on delegated draft writes. Agent and model names are self-reported.',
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
    description: 'Create/update requirement metadata & PRD draft, linked to workOrder. Returns Auto-Lint `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'Use revision from get_working_draft; omit only on first creation.' },
        workOrderId: { type: 'string' },
        projectId: { type: 'string' },
        requirementId: { type: 'string' },
        title: { type: 'string' },
        code: { type: 'string' },
        endpointId: { type: 'string' },
        endpointIds: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', description: 'idea|draft|in_review|confirmed|in_dev|shipped' },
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
    description: 'Create/update prototype page (metadata, specMd, HTML, entries, assets). Returns Auto-Lint `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'Use revision from get_working_draft; omit only on first creation.' },
        workOrderId: { type: 'string' },
        requirementId: { type: 'string' },
        pageId: { type: 'string' },
        code: { type: 'string' },
        title: { type: 'string' },
        endpointId: { type: 'string' },
        entryFile: { type: 'string' },
        menuPath: { type: 'string' },
        canonicalKey: { type: 'string' },
        sourcePageId: { type: 'string', description: 'Records source lineage. Use workbench copy to inherit a bundle and allocate a family version.' },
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
    description: 'Link reusable/context pages in project to a requirement (upserts requirement_page_refs).',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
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
    description: 'List project work orders, optionally filtered by status.',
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
    description: 'Get the work order brief (mode="full"|"relay"). Read get_work_order_relay for the current executable step and any later decisions.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        briefVersionId: { type: 'string', description: 'Immutable brief ID copied from this work order.' },
        mode: { type: 'string' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'get_working_draft',
    description: 'Read draft content and revision before editing.',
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
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
        expectedRevision: { type: ['string', 'null'], description: 'Use revision from get_working_draft; omit only on first creation.' },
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
    description: 'Save page HTML draft (2-slot engine), optional entries, assets, specMd. Formal releases use the complete confirmed page package. Returns `lint`.',
    inputSchema: {
      type: 'object',
      properties: {
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
        html: { type: 'string', description: 'Alias for content.' },
        expectedRevision: { type: ['string', 'null'], description: 'Use revision from get_working_draft; omit only on first creation.' },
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
    description: 'Submit reviewed deliverables → awaiting_review. The receipt can include a historical page warning. Verify the requirement page list before submitting.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        briefVersionId: { type: 'string', description: 'Immutable brief ID copied from this work order.' },
        criterionEvidence: { type:'array', description:'逐项提交原简报的验收证据。index 从 0 开始；返工查看 get_work_order_relay.criterionReview。',items:{
          type:'object',properties:{index:{type:'integer',minimum:0},location:{type:'string'},artifactVersion:{type:'string'},explanation:{type:'string'},source:{type:'string',description:'可填本单交付对象 ID、report.content / report.evidence 等报告字段，或 external。省略则核对整个交付。'}},
          required:['index','location','artifactVersion','explanation'] } },
        summary: { type: 'string' },
        deliveryReport: { type: 'object', properties: {
          content: { type: 'string' }, evidence: { type: 'string' }, counterEvidence: { type: 'string' },
          decision: { type: 'string', enum: ['continue','pause','stop'] },
          reopenCondition: { type: 'string', maxLength: 500, description: 'Optional evidence that would justify reopening a paused investigation.' }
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
        allowPageDrop: { type: 'boolean', description: 'Set true only when intentionally removing previously confirmed pages after PM confirmation' }
      },
      required: ['workOrderId']
    }
  },
  {
    name: 'list_page_flow_rules',
    description: 'List page flow rules (entries, triggers, conditions, actionType, target, toastText).',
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
    name: 'upsert_page_flow_rules',
    description: 'Append same-end page rules by default. Explicit replace removes omitted rules from this page. Item IDs are batch-local parent references.',
    inputSchema: {
      type: 'object',
      properties: {
        workOrderId: { type: 'string' },
        attemptId: { type: 'string', description: 'Current delegated step execution ID.' },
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
    description: 'Get project specs, uiKitGuide, endpointStyleKits, active endpoints, and optional endpoint shellContract/goldenPages.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpointId: { type: 'string', description: 'Optional endpoint ID to include its AppShell contract and pinned golden pages.' },
        ruleScene: { type: 'string', enum: Object.keys(TASK_RULE_SCENES), description: 'Read rules that apply to this task.' },
        ruleId: { type: 'string', description: 'Return the full text and version of this enabled project or global rule.' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_prototype_template',
    description: 'Fetch an industry SOP prototype template by ID/slug, or list all.',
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
      workOrderId: { type: 'string' }, preview: { type: 'boolean', description: 'Read the scope and revision without accepting. Show them to the owner before confirmation.' }, revision: { type: 'string', description: 'Required for acceptance. Use the revision approved by the owner.' }, note: { type: 'string' },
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
