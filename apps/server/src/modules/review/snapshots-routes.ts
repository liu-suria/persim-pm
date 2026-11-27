import { snapshotListDiff } from '../../db/snapshot-summaries.js';
import { initializeMilestonePackages, upsertProjectReleaseLog } from '../drafts/service.js';
import { createNotification } from '../notifications/routes.js';
import type { DatabaseSync } from 'node:sqlite';
import { selectConfirmedRelease } from './confirmed-release.js';
import type { ChangelogSuggestionsResponse, OkIdResponse, ReviewSnapshotResponse, ReviewSnapshotsListResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { prepareReviewContent, RetiredPageDependency } from './snapshot-content.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { resolveReviewActor } from './auth.js';
import {
  type SnapshotRow,
  type SnapshotListRow,
  snapshotListColumns,
  type SnapshotManifest,
  safeParseJson,
  resolveProject,
  diffManifests,
  endpointStyleHashes,
  mapSnapshotListItem
} from './snapshot-manifest.js';
import { registerVerdictAndConsistencyRoutes } from './verdict-consistency-routes.js';
import { workbenchActor } from '../../utils/actor.js';

function emptyFrozenPageCodes(db: DatabaseSync, snapshotId: string, pages: SnapshotManifest['pages']) {
  const read = db.prepare(`SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`);
  return pages.filter(page => {
    const row = read.get(snapshotId, 'documents/pages/' + page.id);
    return !row || !Buffer.from(row.bytes as Uint8Array).toString().trim();
  }).map(page => page.code);
}

class EmptyReleasePages extends Error {
  constructor(readonly pageCodes: string[]) { super('页面主入口为空：' + pageCodes.join('、')); }
  response() { return { error: this.message, code: 'empty_release_pages', pageCodes: this.pageCodes }; }
}

// Call inside the activation transaction. Consuming the draft makes retries and rollback
// to an already-published release silent. createNotification dispatches after commit.
function publishReleaseDraft(db: DatabaseSync, projectId: string, id: string, ts: string) {
  const draft = db.prepare('SELECT log_json,notify_members FROM review_release_drafts WHERE snapshot_id=?').get(id);
  if (!draft) return;
  const log = JSON.parse(String(draft.log_json)) as {title: string; content: string; requirementIds: string[]; pageIds: string[]};
  upsertProjectReleaseLog(db, { ...log, projectId, key: id, projectWide: true, publishedAt: ts });
  if (draft.notify_members) {
    const members = db.prepare("SELECT id FROM project_members WHERE project_id=? AND enabled=1 AND scope_type='project' AND can_view_prd=1").all(projectId);
    createNotification(db, { projectId, type: 'release_published', title: log.title, body: log.content, targetTab: 'review',
      targetId: id, entityType: 'release', entityId: id, targetMemberIds: members.length ? members.map(m => String(m.id)) : ['__none__'] });
  }
  db.prepare('DELETE FROM review_release_drafts WHERE snapshot_id=?').run(id);
}

export function registerReviewSnapshotRoutes(app: FastifyInstance, assetsRootDir: string): void {
  initializeMilestonePackages(app.db, assetsRootDir);
  app.get<{Params: {id: string}}>('/api/projects/:id/snapshots/preflight', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({error:'Project not found'});
    const {unconfirmed} = selectConfirmedRelease(app.db, project.id, assetsRootDir);
    return {unconfirmed};
  });

  // 1. List immutable review snapshots (omit heavy manifest_json)
  app.get<{ Params: { id: string } }>('/api/projects/:id/snapshots', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const rows = app.db
      .prepare(
        `SELECT ${snapshotListColumns} FROM review_snapshots
           WHERE project_id = ?
           ORDER BY created_at DESC, id DESC`
      )
      .all(project.id) as unknown as SnapshotListRow[];

    return {
      snapshots: rows.map(row => mapSnapshotListItem(row))
    } satisfies ReviewSnapshotsListResponse;
  });

  // 2. Auto-changelog suggestions (compare live requirements & pages vs active snapshot)
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/snapshots/changelog-suggestions',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }

      const activeRow = app.db
        .prepare(
          `SELECT id, version_label, manifest_json FROM review_snapshots
           WHERE project_id = ? AND status = 'active'
           ORDER BY activated_at DESC, created_at DESC
           LIMIT 1`
        )
        .get(project.id) as Pick<SnapshotRow, 'id' | 'version_label' | 'manifest_json'> | undefined;

      const {manifest: currentManifest, milestones} = selectConfirmedRelease(app.db, project.id, assetsRootDir);
      const endpoints = app.db.prepare('SELECT id, name FROM endpoints WHERE project_id=?').all(project.id);
      const {catalog} = prepareReviewContent(app, project, currentManifest, milestones, assetsRootDir);
      currentManifest.endpointStyleHashes = endpointStyleHashes(catalog);
      const prevManifest = activeRow
        ? safeParseJson<SnapshotManifest | null>(activeRow.manifest_json, null)
        : null;

      const diff = diffManifests(
        currentManifest,
        prevManifest,
        activeRow ? { id: activeRow.id, versionLabel: activeRow.version_label } : null
      );

      const today = nowIso().slice(0, 10);
      const suggestedTitle = activeRow
        ? `基于 ${activeRow.version_label} 的评审更新（${today}）`
        : `${project.name} 评审发布说明（${today}）`;

      const lines: string[] = [];
      if (diff.changedEndpointStyles?.length) {
        lines.push('### 端主题或界面库运行时更新');
        for (const id of diff.changedEndpointStyles) lines.push('- ' + (endpoints.find(ep => ep.id === id)?.name ?? id));
      }
      if (diff.sharedAssetsChanged) lines.push('### 共享资源更新','- 本次快照的项目共享资源有变更。');
      if (diff.addedRequirements.length > 0) {
        lines.push('### 新增需求');
        for (const r of diff.addedRequirements) {
          lines.push(`- [${r.code}] ${r.title}${r.confirmedVersion > 0 ? ` (v${r.confirmedVersion})` : ''}`);
        }
      }
      if (diff.changedRequirements.length > 0) {
        lines.push('### 更新需求');
        for (const r of diff.changedRequirements) {
          const verTag =
            r.previousVersion !== undefined && r.previousVersion !== r.confirmedVersion
              ? ` (v${r.previousVersion} → v${r.confirmedVersion})`
              : '';
          lines.push(`- [${r.code}] ${r.title}${verTag}`);
        }
      }
      if (diff.removedRequirements.length > 0) {
        lines.push('### 移除需求');
        for (const r of diff.removedRequirements) {
          lines.push(`- [${r.code}] ${r.title}`);
        }
      }
      if (diff.addedPages.length > 0) {
        lines.push('### 新增页面');
        for (const p of diff.addedPages) {
          lines.push(`- [${p.code}] ${p.title}${p.confirmedVersion > 0 ? ` (v${p.confirmedVersion})` : ''}`);
        }
      }
      if (diff.changedPages.length > 0) {
        lines.push('### 更新页面');
        for (const p of diff.changedPages) {
          const verTag =
            p.previousVersion !== undefined && p.previousVersion !== p.confirmedVersion
              ? ` (v${p.previousVersion} → v${p.confirmedVersion})`
              : '';
          const relTag = p.relationsOnly ? '（改版要点 / 跳转规则 / 页面通知调整）' : '';
          lines.push(`- [${p.code}] ${p.title}${verTag}${relTag}${p.placementChanges?.length ? '（' + p.placementChanges.join('、') + '）' : ''}`);
        }
      }
      if (diff.removedPages.length > 0) {
        lines.push('### 移除页面');
        for (const p of diff.removedPages) {
          lines.push(`- [${p.code}] ${p.title}`);
        }
      }

      for (const page of diff.incomparablePages ?? []) {
        lines.push(`- [${currentManifest.pages.find(p => p.id === page.id)?.code ?? page.id}] 无法比较（${page.fields.join('、')}）`);
      }

      const suggestedContent =
        lines.length > 0
          ? lines.join('\n')
          : activeRow
            ? `相较当前生效快照（${activeRow.version_label}），暂无需求或页面变更。`
            : '当前项目暂无需求或页面记录。';

      return {
        suggestedTitle,
        suggestedContent,
        diff
      } satisfies ChangelogSuggestionsResponse;
    }
  );

  // 3. Create (freeze) a new immutable review snapshot
  app.post<{
    Params: { id: string };
    Body: {
      versionLabel?: string;
      note?: string;
      activate?: boolean;
      acknowledgeUnconfirmed?: boolean;
      publishChangelog?: { title?: string; notes: string; notifyMembers?: boolean };
      createdBy?: string;
    };
  }>('/api/projects/:id/snapshots', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const changelog = body.publishChangelog;
    if (changelog !== undefined && (!changelog || typeof changelog.notes !== 'string' || !changelog.notes.trim()
      || (changelog.title !== undefined && typeof changelog.title !== 'string')
      || (changelog.notifyMembers !== undefined && typeof changelog.notifyMembers !== 'boolean'))) {
      return reply.code(400).send({ error: '发布日志需要非空 notes 和有效的 title、notifyMembers' });
    }
    const inserted = new Set<string>();
    try {
      const prevActive = app.db
        .prepare(
          `SELECT id, version_label, manifest_json FROM review_snapshots
             WHERE project_id = ? AND status = 'active'
             ORDER BY activated_at DESC, created_at DESC
             LIMIT 1`
        )
        .get(project.id) as Pick<SnapshotRow, 'id' | 'version_label' | 'manifest_json'> | undefined;

      const {manifest: currentManifest, milestones, unconfirmed} = selectConfirmedRelease(app.db, project.id, assetsRootDir);
      if (unconfirmed.length && body.acknowledgeUnconfirmed !== true) {
        return reply.code(409).send({code:'unconfirmed_changes', error:'存在未定稿改动，请核对排除清单', unconfirmed});
      }
      if (unconfirmed.some(item => item.reason === 'milestone_missing' || item.reason === 'package_unavailable')) {
        return reply.code(409).send({code:'milestone_unavailable', error:'无法还原定稿，请重新核对并定稿', unconfirmed});
      }
      const prevManifest = prevActive
        ? safeParseJson<SnapshotManifest | null>(prevActive.manifest_json, null)
        : null;

      const { catalog, files, emptyPageCodes, sharedPaths, verifySharedFiles } = prepareReviewContent(app, project, currentManifest, milestones, assetsRootDir, inserted);
      if (body.activate === true && emptyPageCodes.length) throw new EmptyReleasePages(emptyPageCodes);
      currentManifest.endpointStyleHashes = endpointStyleHashes(catalog);
      const manifestJson = JSON.stringify({ ...currentManifest, confirmedOnly:true, catalog, sharedPaths });
      const refsJson = JSON.stringify(Object.fromEntries(files));
      const diffSummary = diffManifests(currentManifest, prevManifest,
        prevActive ? { id: prevActive.id, versionLabel: prevActive.version_label } : null);
      const fullDiff = JSON.stringify({...diffSummary, excludedUnconfirmed:unconfirmed});
      const listDiff = JSON.stringify({...snapshotListDiff({ ...diffSummary }), excludedUnconfirmed:unconfirmed});
      const checkRevision = () => {
        if (app.db.prepare('SELECT review_rev FROM projects WHERE id=?').get(project.id)?.review_rev !== project.review_rev) {
          throw Object.assign(new Error('冻结期间项目已变更，请重新生成快照'), { statusCode: 409 });
        }
      };
      checkRevision();
      const verified = selectConfirmedRelease(app.db, project.id, assetsRootDir);
      if (JSON.stringify(verified.unconfirmed) !== JSON.stringify(unconfirmed)) {
        throw Object.assign(new Error('冻结期间草稿已变化，请核对排除清单'), {statusCode:409, unconfirmed:verified.unconfirmed});
      }
      verifySharedFiles();
      const created = runTransaction(app.db, () => {
        checkRevision();
        const labels = app.db.prepare('SELECT version_label FROM review_snapshots WHERE project_id=?').all(project.id);
        const highest = labels.reduce((max, row) => {
          const match = /^R(\d+)$/i.exec(String(row.version_label));
          return match && BigInt(match[1]) > max ? BigInt(match[1]) : max;
        }, 0n);
        const versionLabel = String(body.versionLabel ?? '').trim() || `R${highest + 1n}`;
        const note = String(body.note ?? '').trim();
        const activate = body.activate === true;

        const actorInfo = resolveReviewActor(app.db, request, project.id);
        const createdBy = workbenchActor(request, String(body.createdBy ?? '').trim() || actorInfo.actor);

        const id = createId('snap');
        const ts = nowIso();
        const status = activate ? 'active' : 'candidate';
        const activatedAt = activate ? ts : null;

        if (activate) {
          app.db
            .prepare(
              `UPDATE review_snapshots
                   SET status = 'archived'
                   WHERE project_id = ? AND status = 'active'`
            )
            .run(project.id);
        }

        app.db.prepare(`INSERT INTO review_snapshots
          (id,project_id,version_label,note,status,manifest_json,diff_summary_json,created_by,created_at,activated_at,
           requirement_count,page_count,list_diff_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, project.id, versionLabel, note, 'candidate', manifestJson, fullDiff, createdBy, ts, activatedAt,
            currentManifest.requirements.length, currentManifest.pages.length, listDiff);
        const linked = app.db.prepare(`INSERT INTO review_snapshot_files(snapshot_id,path,hash)
          SELECT ?, j.key, b.hash FROM json_each(?) j JOIN review_content_blobs b ON b.hash=j.value`).run(id, refsJson);
        if (Number(linked.changes) !== files.size) {
          throw Object.assign(new Error('冻结期间资源已被清理，请重新生成快照'), { statusCode: 409 });
        }
        if (activate) {
          app.db.prepare("UPDATE review_snapshots SET status='active' WHERE id=?").run(id);
        }
        logAudit(app.db, {
          projectId: project.id,
          actor: createdBy,
          action: 'review_snapshot.created',
          entityType: 'review_snapshot',
          entityId: id,
          payload: {
            versionLabel,
            status,
            excludedUnconfirmed: unconfirmed,
            requirementCount: currentManifest.requirements.length,
            pageCount: currentManifest.pages.length
          }
        });

        if (changelog) {
          const log = { title: changelog.title?.trim() || versionLabel, content: changelog.notes.trim(),
            requirementIds: [...diffSummary.addedRequirements, ...diffSummary.changedRequirements, ...diffSummary.removedRequirements].map(r => r.id),
            pageIds: [...diffSummary.addedPages, ...diffSummary.changedPages, ...diffSummary.removedPages].map(p => p.id) };
          app.db.prepare('INSERT INTO review_release_drafts(snapshot_id,log_json,notify_members) VALUES (?,?,?)')
            .run(id, JSON.stringify(log), changelog.notifyMembers ? 1 : 0);
          if (activate) publishReleaseDraft(app.db, project.id, id, ts);
        }
        const snapshot = app.db.prepare(`SELECT ${snapshotListColumns} FROM review_snapshots WHERE id=?`).get(id) as unknown as SnapshotListRow;
        return snapshot;
      });
      return reply.code(201).send({
        snapshot: mapSnapshotListItem(created, { ...diffSummary })
      } satisfies ReviewSnapshotResponse);
    } catch (error) {
      // Reclaim only blobs introduced by this capture and still unreferenced after rollback.
      if (inserted.size) app.db.prepare(`DELETE FROM review_content_blobs WHERE hash IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM review_snapshot_files f WHERE f.hash=review_content_blobs.hash)`)
        .run(JSON.stringify([...inserted]));
      if (error instanceof Error && 'unconfirmed' in error) return reply.code(409).send({code:'unconfirmed_changes', error:error.message, unconfirmed:error.unconfirmed});
      if (error instanceof EmptyReleasePages) return reply.code(409).send(error.response());
      if (error instanceof RetiredPageDependency) return reply.code(409).send({code:'retired_page_dependency',error:error.message});
      // Release conflicts carry a message the publisher can act on (re-confirm, publish again).
      if (error instanceof Error && (error as { statusCode?: number }).statusCode === 409) return reply.code(409).send({error:error.message});
      throw error;
    }
  });

  // 4. Activate / 1-click rollback to a snapshot
  app.post<{ Params: { id: string; snapId: string }; Body: {acknowledgeUnconfirmed?: boolean} }>(
    '/api/projects/:id/snapshots/:snapId/activate',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }

      return runTransaction(app.db, () => {
        const existing = app.db
          .prepare('SELECT * FROM review_snapshots WHERE id = ? AND project_id = ?')
          .get(request.params.snapId, project.id) as unknown as SnapshotRow | undefined;
        if (!existing) {
          return reply.code(404).send({ error: 'Snapshot not found' });
        }

        const ts = nowIso();
        const manifest = safeParseJson<Partial<SnapshotManifest> & { catalog?: unknown; confirmedOnly?: boolean }>(existing.manifest_json, {});
        if (existing.status === 'candidate') {
          if (!manifest.confirmedOnly) return reply.code(409).send({error:'旧候选快照未按定稿冻结，请重新生成快照'});
          const {unconfirmed} = selectConfirmedRelease(app.db, project.id, assetsRootDir);
          if (unconfirmed.length && request.body?.acknowledgeUnconfirmed !== true) {
            return reply.code(409).send({code:'unconfirmed_changes', error:'存在未定稿改动，请核对排除清单', unconfirmed});
          }
          if (unconfirmed.length) {
            const frozen = safeParseJson<{excludedUnconfirmed?: typeof unconfirmed}>(existing.list_diff_json ?? '{}', {});
            const excluded = [...new Map([...(frozen.excludedUnconfirmed ?? []), ...unconfirmed].map(item => [item.id,item])).values()];
            app.db.prepare(`UPDATE review_snapshots SET list_diff_json=json_set(COALESCE(list_diff_json,'{}'),'$.excludedUnconfirmed',json(?)),
              diff_summary_json=json_set(diff_summary_json,'$.excludedUnconfirmed',json(?)) WHERE id=?`)
              .run(JSON.stringify(excluded), JSON.stringify(excluded), existing.id);
          }
        }
        if (!manifest.catalog && existing.status !== 'active') {
          return reply.code(409).send({ error: '此旧快照只有清单，未保存完整分屏和资源，无法完整回切' });
        }
        if (existing.status !== 'active') {
          const missing = emptyFrozenPageCodes(app.db, existing.id, manifest.pages ?? []);
          if (missing.length) return reply.code(409).send(new EmptyReleasePages(missing).response());
          const pageIds = new Set(manifest.pages?.map(p => p.id));
          const files = app.db.prepare("SELECT path FROM review_snapshot_files WHERE snapshot_id=? AND path LIKE 'assets/pages/%'").iterate(existing.id);
          for (const file of files) {
            const path = String(file.path);
            if (!pageIds.has(path.split('/')[2])) return reply.code(409).send({ error: '旧快照含不在发布范围的页面资源，请迁移依赖并重新冻结：' + path });
          }
        }
        app.db
          .prepare(
            `UPDATE review_snapshots
             SET status = 'archived'
             WHERE project_id = ? AND status = 'active' AND id != ?`
          )
          .run(project.id, existing.id);

        app.db
          .prepare(
            `UPDATE review_snapshots
             SET status = 'active', activated_at = ?
             WHERE id = ? AND project_id = ?`
          )
          .run(ts, existing.id, project.id);
        publishReleaseDraft(app.db, project.id, existing.id, ts);

        const actorInfo = resolveReviewActor(app.db, request, project.id);
        logAudit(app.db, {
          projectId: project.id,
          actor: actorInfo.actor || 'pm',
          action: 'review_snapshot.activated',
          entityType: 'review_snapshot',
          entityId: existing.id,
          payload: { versionLabel: existing.version_label, previousStatus: existing.status }
        });

        const updated = app.db
          .prepare(`SELECT ${snapshotListColumns} FROM review_snapshots WHERE id=?`)
          .get(existing.id) as unknown as SnapshotListRow;
        return {
          snapshot: mapSnapshotListItem({
            ...updated,
            requirement_count: updated.requirement_count ?? manifest.requirements?.length ?? 0,
            page_count: updated.page_count ?? manifest.pages?.length ?? 0
          }, safeParseJson(existing.diff_summary_json, {}))
        } satisfies ReviewSnapshotResponse;
      });
    }
  );

  // 5. Delete a non-active snapshot
  app.delete<{ Params: { id: string; snapId: string } }>(
    '/api/projects/:id/snapshots/:snapId',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }

      const existing = app.db
        .prepare('SELECT * FROM review_snapshots WHERE id = ? AND project_id = ?')
        .get(request.params.snapId, project.id) as unknown as SnapshotRow | undefined;
      if (!existing) {
        return reply.code(404).send({ error: 'Snapshot not found' });
      }

      if (existing.status === 'active') {
        return reply.code(400).send({ error: 'Cannot delete currently active snapshot' });
      }

      runTransaction(app.db, () => {
        app.db
          .prepare('DELETE FROM review_snapshots WHERE id = ? AND project_id = ?')
          .run(existing.id, project.id);
        app.db.exec(
          'DELETE FROM review_content_blobs WHERE NOT EXISTS (SELECT 1 FROM review_snapshot_files f WHERE f.hash=review_content_blobs.hash)'
        );
      });

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor || 'pm',
        action: 'review_snapshot.deleted',
        entityType: 'review_snapshot',
        entityId: existing.id,
        payload: { versionLabel: existing.version_label }
      });

      return { ok: true, id: existing.id } satisfies OkIdResponse;
    }
  );

  registerVerdictAndConsistencyRoutes(app, assetsRootDir);
}
