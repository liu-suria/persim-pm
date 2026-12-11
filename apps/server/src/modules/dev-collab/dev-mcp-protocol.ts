

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export const DEV_MCP_TOOLS = [
  {
    name: 'get_dev_handoff',
    description:
      'Fetch PRDs and complete page packages from the active confirmed release, or confirmed milestones before release, project specs, endpoints, published API contracts, and open dev issues for this project. Pass optional requirementId (requirement ID or code like GM-008) to filter for a single requirement.',
    inputSchema: {
      type: 'object',
      properties: {
        requirementId: {
          type: 'string',
          description: 'Optional requirement ID or code (e.g. GM-008) to filter the handoff payload'
        }
      }
    }
  },
  {
    name: 'get_requirement_spec',
    description:
      'Fetch PRD markdown, requirement flows and prototype pages with their shared files from the active confirmed release (confirmed milestones before release), published OpenAPI contracts, and open dev issues for a specific requirement (by ID or code like GM-008).',
    inputSchema: {
      type: 'object',
      properties: {
        requirementId: {
          type: 'string',
          description: 'Requirement ID or code (e.g. GM-008)'
        }
      },
      required: ['requirementId']
    }
  },
  {
    name: 'get_endpoint_design_md',
    description:
      'Compile and return the deterministic DESIGN.md visual & interaction contract for an endpoint in this project, including resolved --ui-* tokens and pinned project design references.',
    inputSchema: {
      type: 'object',
      properties: {
        endpointId: {
          type: 'string',
          description: 'Target endpoint ID'
        }
      },
      required: ['endpointId']
    }
  },
  {
    name: 'get_project_context_pack',
    description:
      'Read project strategic context pack (charter with BRD/MRD fields, KPIs, and competitors) for this project.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_project_architecture',
    description:
      'Read project architecture registry (domain entities, ID prefixes, state machines, ADRs, actor capabilities) or strategy-to-delivery rollup for this project.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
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
    description:
      'Analyze confirmed-artifact impact and architecture compliance findings for an entity, ADR, capability, endpoint, KPI, requirement, page, contract, rule, or work order in this project.',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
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
    name: 'update_dev_status',
    description:
      'Update the development/QA review status of a requirement or prototype page (e.g. in_progress, testing, done). A change needs the responsible person\'s explicit approval, passed verbatim as ownerConfirmation.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['requirement', 'page'],
          description: 'Target entity kind: requirement or page'
        },
        id: {
          type: 'string',
          description: 'Requirement/Page ID or code (e.g. GM-008 or OP-SETTLE-LIST)'
        },
        status: {
          type: 'string',
          description:
            'New status key. Use a key from the handoff `vocabulary.pageStatuses` / `vocabulary.requirementStatuses` (project-configured; disabled or role-restricted keys are rejected).'
        },
        ownerConfirmation: {
          type: 'string',
          description:
            'Required when the status changes: the responsible person\'s verbatim reply approving this exact change. Ask them first; without it the call is refused and nothing changes.'
        }
      },
      required: ['kind', 'id', 'status']
    }
  },
  {
    name: 'update_dev_progress',
    description:
      'Report R&D development/testing progress with a note, git branch or previewUrl. Pass the current status to only report; a different status needs the responsible person\'s explicit approval as ownerConfirmation. Never modifies PRD or prototype content.',
    inputSchema: {
      type: 'object',
      properties: {
        entityType: {
          type: 'string',
          enum: ['requirement', 'page'],
          description: 'Target entity type: requirement or page'
        },
        entityId: {
          type: 'string',
          description: 'Target requirement or page ID (optional if code is provided)'
        },
        code: {
          type: 'string',
          description: 'Target requirement or page code, e.g. GM-008 or OP-SETTLE-LIST (optional if entityId is provided)'
        },
        status: {
          type: 'string',
          description: 'New status key from handoff vocabulary (e.g. in_progress, testing, done)'
        },
        note: {
          type: 'string',
          description: 'Optional progress note'
        },
        branch: {
          type: 'string',
          description: 'Optional git branch name'
        },
        previewUrl: {
          type: 'string',
          description: 'Optional preview or staging URL'
        },
        ownerConfirmation: {
          type: 'string',
          description:
            'Required when the status changes: the responsible person\'s verbatim reply approving this exact change. Ask them first; without it the call is refused and nothing changes.'
        }
      },
      required: ['entityType', 'status']
    }
  },
  {
    name: 'publish_contract',
    description: 'Publish an OpenAPI JSON or YAML contract for this project (auto-checks alignment against project field constraints and computes semantic diff).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Contract title' },
        specText: { type: 'string', description: 'OpenAPI JSON or YAML document' },
        format: { type: 'string', enum: ['json', 'yaml'], description: 'Optional format override' },
        version: { type: 'string', description: 'Semantic version (default 1.0.0)' },
        requirementId: { type: 'string', description: 'Optional linked requirement ID' }
      },
      required: ['title', 'specText']
    }
  },
  {
    name: 'ack_contract',
    description: 'Acknowledge that frontend/QA has consumed a published OpenAPI contract version.',
    inputSchema: {
      type: 'object',
      properties: {
        contractId: { type: 'string', description: 'API contract ID' },
        specHash: { type: 'string', description: 'Fingerprint returned with the viewed contract' },
        expectedVersion: { type: 'string', description: 'Published version seen by the client' },
        note: { type: 'string', description: 'Optional consumption note' }
      },
      required: ['contractId', 'expectedVersion', 'specHash']
    }
  },
  {
    name: 'list_dev_issues',
    description: 'List developer collaboration issues for this project.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter' },
        requirementId: { type: 'string' },
        contractId: { type: 'string' },
        toTrack: { type: 'string', description: 'Optional target track filter (product, frontend, backend, fullstack)' }
      }
    }
  },
  {
    name: 'report_dev_issue',
    description: 'Report a new collaboration issue for this project (fromTrack is derived automatically from your token).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Issue title' },
        description: { type: 'string', description: 'Detailed description' },
        toTrack: { type: 'string', description: 'Target track (default: product)' },
        category: { type: 'string', description: 'Use vocabulary.devIssueCategories. A new category on creation is registered in the project dictionary. Default: clarification.' },
        requirementId: { type: 'string' },
        contractId: { type: 'string' },
        pageId: { type: 'string' }
      },
      required: ['title']
    }
  },
  {
    name: 'update_dev_issue',
    description: 'Update status or add a reply to an existing dev issue in this project.',
    inputSchema: {
      type: 'object',
      properties: {
        issueId: { type: 'string', description: 'Dev issue ID' },
        status: {
          type: 'string',
          description:
            'Dev issue status key; allowed keys are listed in the handoff `vocabulary.devIssueStatuses` (built-in: open / triaged / in_progress / resolved / closed). Invalid keys are rejected.'
        },
        reply: { type: 'string', description: 'Reply message' },
        toTrack: { type: 'string' },
        category: { type: 'string' }
      },
      required: ['issueId']
    }
  },
  {
    name: 'update_tracking_event_status',
    description: 'Update the implementation/verification status of an analytics tracking plan event in this project.',
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        eventId: { type: 'string', description: 'Tracking event ID (e.g. trk_...)' },
        status: {
          type: 'string',
          enum: ['planned', 'implemented', 'verified'],
          description: 'Updated tracking event status'
        }
      },
      required: ['eventId', 'status']
    }
  }
] as const;

export function mcpToolResult(data: unknown, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {})
  };
}
