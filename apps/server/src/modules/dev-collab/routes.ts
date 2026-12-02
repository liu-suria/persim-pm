import { issuePriority } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { ensureDevIssueCategory, isValidDevIssueStatus } from '../project-config/dictionaries.js';
import type { ContractResponse, ContractsListResponse, DevIssueResponse, DevIssueToWorkOrderResponse, DevIssuesListResponse, ImportLegacyApiDocsResponse, OkIdResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { CONTRACT_EDITORS } from '../auth/workbench-roles.js';
import { createId, nowIso } from '../../utils/ids.js';
import { createNotification } from '../notifications/delivery.js';
import { WORK_ORDER_SELECT, mapWorkOrderRow, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { workbenchActor } from '../../utils/actor.js';
import {
  VALID_CONTRACT_STATUSES,
  evaluateContractAlignmentAndDiff,
  managementContract,
  mapContractRow,
  mapDevIssueRow,
  parseOpenApiSpec,
  savePublishedContractAck,
  serializeContractSummaryPayload,
  type ContractRow,
  type DevIssueRow,
} from './contract-service.js';

export async function registerDevCollabRoutes(app: FastifyInstance): Promise<void> {
  // Contracts
  app.get<{
    Params: { id: string };
    Querystring: { status?: string; requirementId?: string };
  }>('/api/projects/:id/contracts', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }
    if (request.query.requirementId) {
      clauses.push('requirement_id = ?');
      params.push(request.query.requirementId);
    }

    const rows = app.db
      .prepare(`SELECT * FROM api_contracts WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
      .all(...params) as unknown as ContractRow[];

    return { contracts: rows.map(row => managementContract(row, request.workbenchRole)) } satisfies ContractsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string | null;
      title?: string;
      format?: 'json' | 'yaml';
      specText?: string;
      version?: string;
      status?: 'draft' | 'published' | 'deprecated';
    };
  }>('/api/projects/:id/contracts', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    const specText = String(body.specText ?? '');
    if (!title) {
      return reply.code(400).send({ error: 'Contract title is required' });
    }
    if (!specText.trim()) {
      return reply.code(400).send({ error: 'Contract specText is required' });
    }

    const format: 'json' | 'yaml' =
      body.format === 'yaml' || body.format === 'json'
        ? body.format
        : specText.trim().startsWith('{')
          ? 'json'
          : 'yaml';

    const parsed = parseOpenApiSpec(specText, format);
    if (!parsed.ok) {
      return reply.code(400).send({ error: parsed.error });
    }

    const version = String(body.version ?? '1.0.0').trim() || '1.0.0';
    const status: 'draft' | 'published' | 'deprecated' =
      body.status && VALID_CONTRACT_STATUSES.includes(body.status) ? body.status : 'published';
    const id = createId('ctr');
    const ts = nowIso();

    const prevRow = app.db
      .prepare(
        `SELECT * FROM api_contracts
         WHERE project_id = ? AND LOWER(title) = LOWER(?)
         ORDER BY updated_at DESC, id DESC LIMIT 1`
      )
      .get(project.id, title) as unknown as ContractRow | undefined;
    const prevOps = prevRow ? mapContractRow(prevRow).pathsSummary : undefined;

    const { alignment, diff } = evaluateContractAlignmentAndDiff(
      app.db,
      project.id,
      specText,
      format,
      parsed.pathsSummary,
      prevOps
    );

    const summaryPayload = serializeContractSummaryPayload(parsed.pathsSummary, alignment, diff, []);

    app.db
      .prepare(
        `INSERT INTO api_contracts (
           id, project_id, requirement_id, title, version, format, status,
           spec_text, endpoint_count, paths_summary_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        body.requirementId ?? null,
        title,
        version,
        format,
        status,
        specText,
        parsed.endpointCount,
        summaryPayload,
        ts,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request, undefined, 'dev'),
      action: 'api_contract.created',
      entityType: 'api_contract',
      entityId: id,
      payload: { title, version, format, status, endpointCount: parsed.endpointCount }
    });

    const row = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(id) as unknown as ContractRow;
    return reply.code(201).send({ contract: managementContract(row, request.workbenchRole) } satisfies ContractResponse);
  });

  // One-click migrate legacy project_api_docs -> api_contracts (idempotent by title / doc_key)
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/api-contracts/import-legacy-docs',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL')
        .get(request.params.id) as { id: string } | undefined;
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }

      const legacyRows = app.db
        .prepare(
          `SELECT id, doc_key, label, value_json, updated_at
           FROM project_api_docs
           WHERE project_id = ?
           ORDER BY updated_at ASC, id ASC`
        )
        .all(project.id) as Array<{
        id: string;
        doc_key: string;
        label: string;
        value_json: string;
        updated_at: string;
      }>;

      const importedCount = runTransaction(app.db, () => {
        const existingContracts = app.db
          .prepare('SELECT title, spec_text FROM api_contracts WHERE project_id = ?')
          .all(project.id) as Array<{ title: string; spec_text: string }>;

        const existingTitles = new Set(existingContracts.map(c => c.title.trim().toLowerCase()));
        const existingDocKeys = new Set<string>();
        for (const c of existingContracts) {
          try {
            const parsedSpec = JSON.parse(c.spec_text) as Record<string, unknown>;
            if (typeof parsedSpec['x-legacy-doc-key'] === 'string' && parsedSpec['x-legacy-doc-key'].trim()) {
              existingDocKeys.add(parsedSpec['x-legacy-doc-key'].trim().toLowerCase());
            }
          } catch {
            // Non-JSON specs (e.g. YAML) are fine; title check still applies.
          }
        }

        const ts = nowIso();
        let count = 0;

        for (const doc of legacyRows) {
          let valueObj: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(doc.value_json);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              valueObj = parsed as Record<string, unknown>;
            }
          } catch {
            // Fallback to raw label
          }

          const rawType = typeof valueObj.type === 'string' ? valueObj.type.trim() : '';
          const rawUrl = typeof valueObj.url === 'string' ? valueObj.url.trim() : '';
          const rawNote =
            typeof valueObj.note === 'string'
              ? valueObj.note.trim()
              : typeof valueObj.description === 'string'
                ? valueObj.description.trim()
                : '';
          const title = rawType || doc.label.trim() || doc.doc_key.trim();

          // Skip completely empty entries
          if (!title && !rawUrl && !rawNote) continue;
          const docKeyNorm = doc.doc_key.trim().toLowerCase();
          const titleNorm = title.toLowerCase();
          if (existingDocKeys.has(docKeyNorm) || existingTitles.has(titleNorm)) {
            continue;
          }

          const specObj: Record<string, unknown> = {
            openapi: '3.0.3',
            info: {
              title,
              version: '1.0.0',
              description: rawNote || (rawUrl ? `从旧版接口文档导入：${rawUrl}` : '从旧版接口文档导入'),
            },
            ...(rawUrl ? { externalDocs: { description: rawNote || title, url: rawUrl } } : {}),
            'x-legacy-doc-key': doc.doc_key,
            paths: {},
          };
          const specText = JSON.stringify(specObj, null, 2);
          const parsedSpec = parseOpenApiSpec(specText, 'json');
          if (!parsedSpec.ok) continue;

          const { alignment, diff } = evaluateContractAlignmentAndDiff(
            app.db,
            project.id,
            specText,
            'json',
            parsedSpec.pathsSummary,
            undefined
          );
          const summaryPayload = serializeContractSummaryPayload(parsedSpec.pathsSummary, alignment, diff, []);
          const id = createId('ctr');

          app.db
            .prepare(
              `INSERT INTO api_contracts (
                 id, project_id, requirement_id, title, version, format, status,
                 spec_text, endpoint_count, paths_summary_json, created_at, updated_at
               ) VALUES (?, ?, NULL, ?, '1.0.0', 'json', 'published', ?, ?, ?, ?, ?)`
            )
            .run(id, project.id, title, specText, parsedSpec.endpointCount, summaryPayload, ts, ts);

          existingTitles.add(titleNorm);
          existingDocKeys.add(docKeyNorm);
          count += 1;
        }

        if (count > 0) {
          logAudit(app.db, {
            projectId: project.id,
            actor: workbenchActor(request, 'pm'),
            action: 'contract.import_legacy_docs',
            entityType: 'project',
            entityId: project.id,
            payload: { importedCount: count },
          });
        }

        return count;
      });

      return { ok: true, importedCount } satisfies ImportLegacyApiDocsResponse;
    }
  );

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      version?: string;
      format?: 'json' | 'yaml';
      specText?: string;
      status?: 'draft' | 'published' | 'deprecated' | 'active';
    };
  }>('/api/contracts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(request.params.id) as unknown as ContractRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    if (typeof body.version === 'string' && body.version.trim()) {
      updates.push('version = ?');
      params.push(body.version.trim());
    }
    if (body.status !== undefined) {
      const normalizedStatus = body.status === 'active' ? 'published' : body.status;
      if (!VALID_CONTRACT_STATUSES.includes(normalizedStatus as 'draft' | 'published' | 'deprecated')) {
        return reply.code(400).send({ error: `Invalid contract status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(normalizedStatus);
    }

    const formatChanged = body.format === 'json' || body.format === 'yaml';
    const specChanged = typeof body.specText === 'string';
    if (formatChanged || specChanged) {
      const nextFormat: 'json' | 'yaml' = formatChanged ? body.format! : existing.format;
      const nextSpecText = specChanged ? body.specText! : existing.spec_text;
      const parsed = parseOpenApiSpec(nextSpecText, nextFormat);
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error });
      }
      const prevMapped = mapContractRow(existing);
      const { alignment, diff } = evaluateContractAlignmentAndDiff(
        app.db,
        existing.project_id,
        nextSpecText,
        nextFormat,
        parsed.pathsSummary,
        prevMapped.pathsSummary
      );
      const summaryPayload = serializeContractSummaryPayload(
        parsed.pathsSummary,
        alignment,
        diff,
        [...prevMapped.acks, ...prevMapped.staleAcks]
      );
      updates.push('format = ?', 'spec_text = ?', 'endpoint_count = ?', 'paths_summary_json = ?');
      params.push(nextFormat, nextSpecText, parsed.endpointCount, summaryPayload);
    }

    if (updates.length > 0) {
      const ts = nowIso();
      updates.push('updated_at = ?');
      params.push(ts, existing.id);
      // Preserve acknowledgments committed after this edit read the previous summary.
      const checkSummary = formatChanged || specChanged;
      if (checkSummary) params.push(existing.paths_summary_json, existing.spec_text);
      const changed = app.db.prepare(`UPDATE api_contracts SET ${updates.join(', ')} WHERE id = ?
        ${checkSummary ? 'AND paths_summary_json=? AND spec_text=?' : ''}`).run(...params);
      if (!changed.changes) return reply.code(409).send({ error: 'Contract changed. Refresh before editing.' });

      logAudit(app.db, {
        projectId: existing.project_id,
        actor: workbenchActor(request, undefined, 'dev'),
        action: 'api_contract.updated',
        entityType: 'api_contract',
        entityId: existing.id,
        payload: { title: body.title, version: body.version, status: body.status }
      });
    }

    const row = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(existing.id) as unknown as ContractRow;
    return { contract: managementContract(row, request.workbenchRole) } satisfies ContractResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { track?: string; actor?: string; note?: string; specHash?: string; expectedVersion?: string } | undefined;
  }>('/api/contracts/:id/ack', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM api_contracts WHERE id = ?')
      .get(request.params.id) as unknown as ContractRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    const body = request.body ?? {};
    const track = String(body.track ?? 'frontend').trim() || 'frontend';
    const actor = workbenchActor(request, body.actor, '前端研发');
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const ts = nowIso();

    const mapped = mapContractRow(existing);
    const nextAcks = [
      ...mapped.staleAcks,
      ...mapped.acks.filter(a => !(a.track === track && a.version === existing.version)),
      {
        track,
        actor,
        version: existing.version,
        specHash: mapped.specHash,
        ...(note ? { note } : {}),
        createdAt: ts
      }
    ];

    const summaryPayload = serializeContractSummaryPayload(
      mapped.pathsSummary,
      mapped.alignment,
      mapped.diff,
      nextAcks
    );

    const saved = savePublishedContractAck(app.db, existing, body.expectedVersion, body.specHash, summaryPayload, ts);
    if (!saved.ok) return reply.code(saved.statusCode).send({ error: saved.error });

    logAudit(app.db, {
      projectId: existing.project_id,
      actor,
      action: 'api_contract.acked',
      entityType: 'api_contract',
      entityId: existing.id,
      payload: { track, version: existing.version, note }
    });

    return { contract: saved.contract } satisfies ContractResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/contracts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title FROM api_contracts WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string; title: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Contract not found' });
    }

    app.db.prepare('DELETE FROM api_contracts WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      actor: workbenchActor(request, undefined, 'dev'),
      action: 'api_contract.deleted',
      entityType: 'api_contract',
      entityId: existing.id,
      payload: { title: existing.title }
    });

    return { ok: true, id: existing.id } satisfies OkIdResponse;
  });

  // Dev Issues
  app.get<{
    Params: { id: string };
    Querystring: { status?: string; requirementId?: string; contractId?: string; toTrack?: string };
  }>('/api/projects/:id/dev-issues', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.status) {
      clauses.push('status = ?');
      params.push(request.query.status);
    }
    if (request.query.requirementId) {
      clauses.push('requirement_id = ?');
      params.push(request.query.requirementId);
    }
    if (request.query.contractId) {
      clauses.push('contract_id = ?');
      params.push(request.query.contractId);
    }
    if (request.query.toTrack) {
      clauses.push('to_track = ?');
      params.push(request.query.toTrack);
    }

    const rows = app.db
      .prepare(`SELECT * FROM dev_issues WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
      .all(...params) as unknown as DevIssueRow[];

    return { issues: rows.map(mapDevIssueRow) } satisfies DevIssuesListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      requirementId?: string | null;
      contractId?: string | null;
      pageId?: string | null;
      fromTrack?: string;
      toTrack?: string;
      category?: string;
      title?: string;
      description?: string;
      body?: string;
    };
  }>('/api/projects/:id/dev-issues', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    if (!title) {
      return reply.code(400).send({ error: 'Issue title is required' });
    }

    const id = createId('iss');
    const ts = nowIso();
    const fromTrack = String(body.fromTrack ?? 'frontend').trim() || 'frontend';
    const toTrack = String(body.toTrack ?? 'product').trim() || 'product';
    const category = ensureDevIssueCategory(app.db, project.id, String(body.category ?? 'clarification'));
    const description = String(body.description ?? body.body ?? '').trim();

    app.db
      .prepare(
        `INSERT INTO dev_issues (
           id, project_id, requirement_id, contract_id, page_id, work_order_id,
           from_track, to_track, category, title, description, reply, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, '', 'open', ?, ?)`
      )
      .run(
        id,
        project.id,
        body.requirementId ?? null,
        body.contractId ?? null,
        body.pageId ?? null,
        fromTrack,
        toTrack,
        category,
        title,
        description,
        ts,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      actor: fromTrack,
      action: 'dev_issue.created',
      entityType: 'dev_issue',
      entityId: id,
      payload: { fromTrack, toTrack, category, title }
    });

    createNotification(app.db, {
      projectId: project.id,
      type: 'dev_issue.created',
      title: `新研发协同问题：${title}`,
      body: description || `${fromTrack} → ${toTrack} (${category})`,
      targetTab: 'dev-collab',
      targetId: id
    });

    const row = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(id) as unknown as DevIssueRow;
    return reply.code(201).send({ issue: mapDevIssueRow(row) } satisfies DevIssueResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      status?: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
      reply?: string;
      toTrack?: string;
      category?: string;
    };
  }>('/api/dev-issues/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title, reply FROM dev_issues WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string; title: string; reply: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Dev issue not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];

    if (body.status !== undefined) {
      const nextStatus = String(body.status).trim();
      if (!isValidDevIssueStatus(app.db, existing.project_id, nextStatus)) {
        return reply.code(400).send({ error: `Invalid dev issue status: ${body.status}` });
      }
      updates.push('status = ?');
      params.push(nextStatus.slice(0, 32));
    }
    const trimmedReply = typeof body.reply === 'string' ? body.reply.trim() : undefined;
    if (trimmedReply !== undefined) {
      updates.push('reply = ?');
      params.push(trimmedReply);
    }
    if (typeof body.toTrack === 'string' && body.toTrack.trim()) {
      updates.push('to_track = ?');
      params.push(body.toTrack.trim());
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.push('category = ?');
      params.push(body.category.trim());
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE dev_issues SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      if (trimmedReply && trimmedReply !== existing.reply) {
        createNotification(app.db, {
          projectId: existing.project_id,
          type: 'dev_issue.replied',
          title: `研发协同问题已回复：${existing.title}`,
          body: trimmedReply,
          targetTab: 'dev-collab',
          targetId: existing.id
        });
      }
    }

    const row = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(existing.id) as unknown as DevIssueRow;
    return { issue: mapDevIssueRow(row) } satisfies DevIssueResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { title?: string; workflowType?: string } | undefined;
  }>('/api/dev-issues/:id/to-work-order', async (request, reply) => runTransaction(app.db, () => {
    const issue = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(request.params.id) as unknown as DevIssueRow | undefined;
    if (!issue) {
      return reply.code(404).send({ error: 'Dev issue not found' });
    }

    // Idempotent if already linked to an existing work order
    if (issue.work_order_id) {
      const existingWo = app.db
        .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
        .get(issue.work_order_id) as unknown as WorkOrderRow | undefined;
      if (existingWo) {
        return reply.code(200).send({
          workOrder: mapWorkOrderRow(existingWo),
          issue: mapDevIssueRow(issue),
          created: false
        } satisfies DevIssueToWorkOrderResponse);
      }
    }

    const body = request.body ?? {};
    const woId = createId('wo');
    const ts = nowIso();
    const title = String(body.title ?? '').trim() || `[研发协同] ${issue.title}`;
    const goal = `解决 ${issue.from_track} → ${issue.to_track} 的 ${issue.category} 问题：${issue.title}`;
    const workflowType = String(body.workflowType ?? 'dev_collab').trim() || 'dev_collab';
    const briefLines = [
      `### 来源研发协同问题（${issue.id}）`,
      `- 协作路径：\`${issue.from_track}\` → \`${issue.to_track}\``,
      `- 问题分类：\`${issue.category}\``,
      issue.contract_id ? `- 关联契约：\`${issue.contract_id}\`` : '',
      issue.requirement_id ? `- 关联需求：\`${issue.requirement_id}\`` : '',
      '',
      `#### 问题描述`,
      issue.description || '（无详细描述）',
      issue.reply ? `\n#### 已有回复\n${issue.reply}` : ''
    ].filter(Boolean);

    const contractReqId = issue.contract_id
      ? ((app.db
          .prepare('SELECT requirement_id FROM api_contracts WHERE id = ? AND project_id = ?')
          .get(issue.contract_id, issue.project_id) as { requirement_id?: string | null } | undefined)?.requirement_id ?? null)
      : null;
    // Keep primary requirement_id strictly as issue.requirement_id so contract-only issues do not turn
    // an unrelated contract requirement into a PRD acceptance target; record contractReqId in linked scope.
    const linkedReqIds = [...new Set([issue.requirement_id, contractReqId].filter((id): id is string => Boolean(id)))];

    app.db
      .prepare(
        `INSERT INTO work_orders (
           id, project_id, requirement_id, page_id, linked_requirement_ids_json, title, goal, workflow_type,
           brief, description, status, priority, assignee, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 'ai', ?, ?, ?)`
      )
      .run(
        woId,
        issue.project_id,
        issue.requirement_id,
        issue.page_id,
        JSON.stringify(linkedReqIds),
        title,
        goal,
        workflowType,
        briefLines.join('\n'),
        goal,
        issuePriority(issue.category),
        issue.from_track,
        ts,
        ts
      );

    app.db
      .prepare(
        `UPDATE dev_issues
         SET work_order_id = ?, status = CASE WHEN status = 'open' THEN 'triaged' ELSE status END, updated_at = ?
         WHERE id = ?`
      )
      .run(woId, ts, issue.id);

    logAudit(app.db, {
      projectId: issue.project_id,
      actor: issue.from_track,
      action: 'dev_issue.to_work_order',
      entityType: 'work_order',
      entityId: woId,
      payload: { issueId: issue.id, title }
    });

    const woRow = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(woId) as unknown as WorkOrderRow;
    const updatedIssue = app.db
      .prepare('SELECT * FROM dev_issues WHERE id = ?')
      .get(issue.id) as unknown as DevIssueRow;

    reply.code(201);
    return {
      workOrder: mapWorkOrderRow(woRow),
      issue: mapDevIssueRow(updatedIssue),
      created: true
    } satisfies DevIssueToWorkOrderResponse;
  }));
}
