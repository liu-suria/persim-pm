import { safeDecryptSecretValue } from '../../utils/secret-box.js';
import { outbound } from '../../utils/outbound.js';
import { runTransaction } from '../../db/connection.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { withPageFileTransaction, type StagePageFiles } from './page-files.js';
import type { FinalizationItem, ConfirmAllResponse, DraftResponse, DraftRestoreResponse, DraftSaveResponse, MilestoneResponse, MilestonesListResponse } from '@persim/shared';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { syncAutoPageLinksForPage } from '../page-graph/link-scan.js';
import { lintPageHtmlDraft, lintPrdMarkdownDraft } from './lint.js';
import { DraftError } from './draft-error.js';
import { batchConfirmRequirementMilestones, requirementChecklist, ChecklistConflict, type BatchConfirmRequirementResult } from './requirement-finalization.js';
import { confirmMilestone } from './milestones.js';
import { readEditableDraft, externalDraftPrecondition, isDraftEntityType, resolveEntityProjectId, restorePreviousDraft, saveWorkingDraft } from './service.js';
import { listMilestones } from './milestone-history.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { workbenchActor } from '../../utils/actor.js';

function notifyEnabledChannelsBestEffort(
  db: DatabaseSync,
  result: BatchConfirmRequirementResult,
  summaryNote: string
): void {
  try {
    const rows = db
      .prepare(
        `SELECT provider, name, config_json
         FROM integrations
         WHERE enabled = 1 AND (project_id = ? OR project_id IS NULL)`
      )
      .all(result.projectId) as Array<{
      provider: string;
      name: string;
      config_json: string;
    }>;

    if (rows.length === 0) return;

    const title = `【${result.projectName}】里程碑批量确认完成`;
    const bodyLines = [
      `需求：${result.requirementCode} ${result.requirementTitle}`,
      `已确认：${result.confirmedCount} 项，跳过：${result.skippedCount} 项`
    ];
    if (summaryNote) {
      bodyLines.push(`说明：${summaryNote}`);
    }
    if (result.publicDomain) {
      bodyLines.push(`评审域名：${result.publicDomain}`);
    }
    const textBody = bodyLines.join('\n');

    for (const row of rows) {
      let cfg: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(safeDecryptSecretValue(row.config_json || '{}') || '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          cfg = parsed as Record<string, unknown>;
        }
      } catch {
        continue;
      }

      const pick = (...keys: string[]): string => {
        for (const k of keys) {
          const v = cfg[k];
          if (typeof v === 'string' && v.trim()) return v.trim();
        }
        return '';
      };

      const providerLower = row.provider.trim().toLowerCase();
      const cfgProviderLower = pick('provider', 'kind').toLowerCase();
      const url = pick('webhookUrl', 'webhook_url', 'url', 'endpoint');
      if (!url || !/^https?:\/\//i.test(url)) continue;

      const isFeishu =
        providerLower === 'feishu' ||
        cfgProviderLower === 'feishu' ||
        /feishu|larksuite/i.test(url);
      const isBark =
        !isFeishu &&
        (providerLower === 'bark' ||
          cfgProviderLower === 'bark' ||
          /api\.day\.app|\/push(\/|$|\?)/i.test(url));

      if (isFeishu) {
        void outbound.fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msg_type: 'text',
            content: { text: `${title}\n${textBody}` }
          }),
          signal: AbortSignal.timeout(5000)
        }).catch(() => {
          // Best-effort: swallow network/timeout errors
        });
      } else if (isBark) {
        const deviceKey = pick('deviceKey', 'device_key');
        const payload: Record<string, string> = { title, body: textBody };
        if (deviceKey) payload.device_key = deviceKey;
        void outbound.fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000)
        }).catch(() => {
          // Best-effort: swallow network/timeout errors
        });
      }
    }
  } catch {
    // Best-effort: never fail confirm-all
  }
}

export async function registerDraftRoutes(
  app: FastifyInstance,
  options: { dbPath?: string } = {}
): Promise<void> {
  const assetsRootDir =
    resolveAssetsRootDir(options.dbPath);

  function saveOrRestore(
    action: 'save' | 'restore',
    input: Parameters<typeof restorePreviousDraft>[1] & { content?: string; note?: string }
  ) {
    const write = (stage?: StagePageFiles) => {
      const result = action === 'restore'
        ? restorePreviousDraft(app.db, input)
        : saveWorkingDraft(app.db, { ...input, content: input.content! });
      if (stage && result.draft.current) {
        syncAutoPageLinksForPage(app.db, input.projectId, input.entityId, result.draft.current.content);
        stage({ projectId: input.projectId, pageId: input.entityId, html: result.draft.current.content, restorePrevious: action === 'restore' });
      }
      return result;
    };
    return input.entityType === 'page_html' ? withPageFileTransaction(app.db, assetsRootDir, write) : write();
  }

  function draftProjectId(entityType: Parameters<typeof resolveEntityProjectId>[1], entityId: string, supplied: string | undefined, scope?: Set<string>) {
    const projectId = resolveEntityProjectId(app.db, entityType, entityId);
    if (!projectId) throw Object.assign(new Error('Entity not found'), { statusCode: 404 });
    assertWorkbenchProjectAccess(scope, projectId);
    if (supplied && supplied !== projectId) {
      throw Object.assign(new Error('projectId does not match the entity'), { statusCode: 400 });
    }
    return projectId;
  }

  /** Confirm the working draft as a milestone; shared by `POST /api/drafts/:type/:id/confirm` and `POST /api/milestones`. */
  function confirmDraft(
    request: FastifyRequest,
    reply: FastifyReply,
    entityType: Parameters<typeof resolveEntityProjectId>[1],
    entityId: string,
    body: { expectedRevision?: string | null; label?: string; note?: string; confirmedBy?: string; projectId?: string }
  ) {
    const projectId = draftProjectId(entityType, entityId, body.projectId, request.workbenchProjectScope);
    try {
      const milestone = confirmMilestone(app.db, {
        expectedRevision: body.expectedRevision,
        assetsRootDir,
        projectId,
        entityType,
        entityId,
        label: body.label,
        note: body.note,
        confirmedBy: workbenchActor(request, body.confirmedBy)
      });
      return reply.code(201).send(milestone satisfies MilestoneResponse);
    } catch (err) {
      if (err instanceof DraftError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  }

  app.get<{
    Params: { entityType: string; entityId: string };
  }>('/api/drafts/:entityType/:entityId', async (request, reply) => {
    const { entityType, entityId } = request.params;
    if (!isDraftEntityType(entityType)) {
      return reply.code(400).send({ error: `Invalid entityType: ${entityType}` });
    }
    draftProjectId(entityType, entityId, undefined, request.workbenchProjectScope);
    return readEditableDraft(app.db, entityType, entityId, assetsRootDir) satisfies DraftResponse;
  });

  app.put<{
    Params: { entityType: string; entityId: string };
    Body: { expectedRevision?: string | null; content?: string; note?: string; updatedBy?: string; projectId?: string };
  }>('/api/drafts/:entityType/:entityId', async (request, reply) => {
    const { entityType, entityId } = request.params;
    if (!isDraftEntityType(entityType)) {
      return reply.code(400).send({ error: `Invalid entityType: ${entityType}` });
    }
    const body = request.body ?? {};
    if (typeof body.content !== 'string') {
      return reply.code(400).send({ error: 'content must be a string' });
    }

    const projectId = draftProjectId(entityType, entityId, body.projectId, request.workbenchProjectScope);

    try {
      const result = saveOrRestore('save', {
        ...externalDraftPrecondition(body.expectedRevision, assetsRootDir),
        projectId,
        entityType,
        entityId,
        content: body.content,
        note: body.note,
        updatedBy: workbenchActor(request, body.updatedBy)
      });
      let lint;
      if (entityType === 'page_html') {
        const epRow = app.db
          .prepare(
            `SELECT e.kind
             FROM pages pg
             LEFT JOIN endpoints e ON e.id = pg.endpoint_id
             WHERE pg.id = ?`
          )
          .get(entityId) as { kind?: string | null } | undefined;
        lint = lintPageHtmlDraft(body.content, {
          endpointKind: epRow?.kind ?? undefined,
          db: app.db,
          projectId,
          entityId
        });
      } else {
        lint = lintPrdMarkdownDraft(body.content, {
          db: app.db,
          projectId,
          entityId
        });
      }
      return {
        ...result.draft,
        grade: result.grade,
        lint
      } satisfies DraftSaveResponse;
    } catch (err) {
      if (err instanceof DraftError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post<{
    Params: { entityType: string; entityId: string };
    Body: { expectedRevision?: string | null; label?: string; note?: string; confirmedBy?: string; projectId?: string } | undefined;
  }>('/api/drafts/:entityType/:entityId/confirm', async (request, reply) => {
    const { entityType, entityId } = request.params;
    if (!isDraftEntityType(entityType)) {
      return reply.code(400).send({ error: `Invalid entityType: ${entityType}` });
    }
    return confirmDraft(request, reply, entityType, entityId, request.body ?? {});
  });

  app.get<{
    Querystring: { projectId?: string; entityType?: string; entityId?: string };
  }>('/api/milestones', async request => {
    const { projectId, entityType, entityId } = request.query;
    const milestones = listMilestones(app.db, { projectId, entityType, entityId, scope: request.workbenchProjectScope });
    return { milestones } satisfies MilestonesListResponse;
  });

  // `/restore` and `/restore-previous` are the same action; both URLs stay for existing callers (the web client uses the second).
  for (const path of ['/api/drafts/:entityType/:entityId/restore', '/api/drafts/:entityType/:entityId/restore-previous']) {
    app.post<{
      Params: { entityType: string; entityId: string };
      Body: { expectedRevision?: string | null; updatedBy?: string; projectId?: string } | undefined;
    }>(path, async (request, reply) => {
      const { entityType, entityId } = request.params;
      if (!isDraftEntityType(entityType)) {
        return reply.code(400).send({ error: `Invalid entityType: ${entityType}` });
      }
      const body = request.body ?? {};
      const projectId = draftProjectId(entityType, entityId, body.projectId, request.workbenchProjectScope);
      try {
        const result = saveOrRestore('restore', {
          ...externalDraftPrecondition(body.expectedRevision, assetsRootDir),
          projectId,
          entityType,
          entityId,
          updatedBy: workbenchActor(request, body.updatedBy)
        });
        return { ...result.draft, grade: result.grade } satisfies DraftRestoreResponse;
      } catch (err) {
        if (err instanceof DraftError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    });
  }

  app.post<{
    Body: {
      projectId?: string;
      entityType?: string;
      entityId?: string;
      label?: string;
      note?: string;
      confirmedBy?: string;
      expectedRevision?: string | null;
    };
  }>('/api/milestones', async (request, reply) => {
    const body = request.body ?? {};
    const entityType = String(body.entityType ?? '');
    const entityId = String(body.entityId ?? '');
    if (!isDraftEntityType(entityType) || !entityId) {
      return reply.code(400).send({ error: 'Valid entityType and entityId are required' });
    }
    return confirmDraft(request, reply, entityType, entityId, body);
  });

  app.get<{ Params: { id: string } }>('/api/requirements/:id/confirm-all/preview', async request => ({
    checklist: runTransaction(app.db, () => requirementChecklist(app.db, request.params.id, assetsRootDir))
  }));

  app.post<{
    Params: { id: string };
    Body: { summaryNote?: string; confirmedBy?: string; expectedRevisions?: unknown; checklist?: FinalizationItem[] } | undefined;
  }>('/api/requirements/:id/confirm-all', async (request, reply) => {
    const body = request.body ?? {};
    if (Object.hasOwn(body, 'expectedRevisions') || (body.checklist && !Array.isArray(body.checklist) && typeof body.checklist === 'object')) {
      return reply.code(409).send({ code: 'stale_client', error: '页面已更新，请刷新后重新定稿' });
    }
    const summaryNote = typeof body.summaryNote === 'string' ? body.summaryNote.trim() : '';
    const confirmedBy = workbenchActor(request, body.confirmedBy);

    try {
      const result = batchConfirmRequirementMilestones(app.db, {
        checklist: body.checklist,
        assetsRootDir,
        requirementId: request.params.id,
        summaryNote,
        confirmedBy
      });

      logAudit(app.db, {
        projectId: result.projectId,
        actor: confirmedBy,
        action: 'milestone.batch_confirmed',
        entityType: 'requirement',
        entityId: result.requirementId,
        payload: {
          requirementCode: result.requirementCode,
          requirementTitle: result.requirementTitle,
          confirmedCount: result.confirmedCount,
          skippedCount: result.skippedCount,
          milestoneIds: result.milestones.map(m => m.id),
          summaryNote
        }
      });

      // Best-effort, non-blocking notification to enabled Feishu / Bark integrations
      if (result.confirmedCount > 0) notifyEnabledChannelsBestEffort(app.db, result, summaryNote);

      return {
        ok: true,
        requirementId: result.requirementId,
        confirmedCount: result.confirmedCount,
        skippedCount: result.skippedCount,
        milestones: result.milestones,
        publicDomain: result.publicDomain
      } satisfies ConfirmAllResponse;
    } catch (err) {
      if (err instanceof ChecklistConflict) return reply.code(409).send({ error: err.message, changes: err.changes });
      if (err instanceof DraftError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });
}
