import type { DatabaseSync } from 'node:sqlite';
import type { AuthenticatedDevToken } from '../review-access/dev-auth.js';
import { resolveHandoffScope } from './handoff-scope.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { snapshotDocument } from '../review-access/snapshot-store.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { resolveSharedAsset } from '../prototype-v2/shared-assets.js';
import type { SharedAssetPins } from '../prototype-v2/page-source.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { readReviewStoryboard } from '../flows/storyboard.js';
import type { ReleaseMilestone } from '../review/confirmed-release.js';
import { activeProjectRiskFlags, projectRiskFlagMeta } from '../ai-governance/risk-flags.js';

/** Every file of a sealed page package (index.html and the files it loads), base64-encoded. */
function packageFiles(db: DatabaseSync, packageId: string): Array<{ path: string; base64: string }> {
  const paths = db.prepare('SELECT path FROM page_package_files WHERE package_id = ? ORDER BY path').all(packageId) as Array<{ path: string }>;
  return paths.flatMap(({ path }) => {
    const file = readPackageFile(db, packageId, path);
    return file ? [{ path, base64: Buffer.from(file.bytes).toString('base64') }] : [];
  });
}

/** The project shared assets at the versions the release pinned: sent once, not inside each page. */
function pinnedSharedFiles(db: DatabaseSync, projectId: string, pins: SharedAssetPins) {
  return Object.entries(pins).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([path, pin]) => {
    const asset = resolveSharedAsset(db, projectId, path, pin.version);
    return asset ? [{ path, version: pin.version, base64: Buffer.from(asset.bytes).toString('base64') }] : [];
  });
}

/** Project confirmed content onto the effective requirement and document permissions before serialization. */
export function readHandoffRelease(db: DatabaseSync, projectId: string, token: AuthenticatedDevToken | undefined, requirementFilter: string) {
  const riskMeta = projectRiskFlagMeta(db, projectId);
  const snapshot = activeReviewSnapshot(db, projectId);
  const frozenPackages = snapshot?.manifest.confirmedOnly === true;
  const frozenReqs = snapshot && snapshotRows(snapshot, 'requirements');
  const frozenPages = snapshot && snapshotRows(snapshot, 'pages');
  const scope = resolveHandoffScope(db, projectId, token, requirementFilter, frozenReqs, frozenPages);
  const { allowed, scopeJson } = scope;
  // Strictly confirmed requirements (confirmed_version > 0) + latest confirmed PRD milestone ONLY
  const reqRows = (frozenReqs ?? db
    .prepare(
      `SELECT id, endpoint_id, code, title, status, priority, doc_mode, risk_flags_json, summary, confirmed_version, confirmed_at
       FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL AND (confirmed_version > 0 OR doc_mode = 'quick_spec')
         AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))
       ORDER BY code ASC`
    )
    .all(projectId, scopeJson, scopeJson)) as Array<{
    id: string;
    endpoint_id: string | null;
    code: string;
    title: string;
    status: string;
    priority: string;
    doc_mode: string;
    risk_flags_json?: string;
    summary: string;
    confirmed_version: number;
    confirmed_at: string | null;
  }>;

  // Strictly confirmed pages (confirmed_version > 0) + latest confirmed page HTML milestone ONLY
  const pageRows = (frozenPages?.filter(p => !allowed || allowed.has(String(p.requirement_id))) ?? db
    .prepare(
      `SELECT id, requirement_id, endpoint_id, code, legacy_code, change_role, change_note, spec_md, title, entry_file, menu_path, canonical_key, source_page_id, confirmed_version, confirmed_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL AND confirmed_version > 0 AND (? IS NULL OR requirement_id IN (SELECT value FROM json_each(?)))
       ORDER BY code ASC`
    )
    .all(projectId, scopeJson, scopeJson)) as Array<{
    id: string;
    requirement_id: string;
    entries?: unknown;
    packageId?: string | null;
    endpoint_id: string | null;
    code: string;
    legacy_code: string;
    change_role: string;
    change_note: string;
    spec_md: string;
    title: string;
    entry_file: string;
    menu_path: string;
    canonical_key: string;
    source_page_id: string | null;
    confirmed_version: number;
    confirmed_at: string | null;
  }>;

  function milestones(type: 'page_html' | 'requirement_prd', rows: Array<{ id: string; confirmed_version: number }>) {
    if (snapshot && frozenPackages) {
      const kind = type === 'page_html' ? 'pages' : 'requirements';
      const source = kind === 'pages' ? frozenPages! : frozenReqs!;
      return new Map(source.filter(r => !allowed || allowed.has(String(kind === 'pages' ? r.requirement_id : r.id))).map(r => {
        const meta = r.releaseMilestone as ReleaseMilestone;
        const content = kind === 'requirements' && !scope.canReadPrd ? '' :
          snapshotDocument(db, projectId, snapshot, kind, String(r.id));
        return [String(r.id), {...meta, content}];
      }));
    }
    // Without a published release: the confirmed milestones of the versions the rows name.
    const versions = JSON.stringify(rows.filter(row => row.confirmed_version > 0).map(row => [row.id, row.confirmed_version]));
    const selected = db.prepare(`SELECT m.entity_id, m.id, m.version, m.label, m.note,
      CASE WHEN ? THEN m.content ELSE '' END AS content, m.content_hash, m.confirmed_by, m.confirmed_at
      FROM json_each(?) j JOIN milestones m ON m.entity_id=json_extract(j.value,'$[0]')
        AND m.version=json_extract(j.value,'$[1]') AND m.project_id=? AND m.entity_type=?`)
      .all(Number(type === 'page_html' || scope.canReadPrd), versions, projectId, type) as Array<{
        entity_id: string; id: string; version: number; label: string; note: string;
        content: string; content_hash: string; confirmed_by: string; confirmed_at: string;
      }>;
    return new Map(selected.map(row => [row.entity_id, row]));
  }
  const prdMilestones = milestones('requirement_prd', reqRows);
  const pageMilestones = milestones('page_html', pageRows);
  const confirmedPagesByReq = new Map<string, Array<Record<string, unknown>>>();
  for (const pg of pageRows) {
    const ms = pageMilestones.get(pg.id);
    if (!ms) continue;
    const list = confirmedPagesByReq.get(pg.requirement_id) ?? [];
    list.push({
      id: pg.id,
      requirementId: pg.requirement_id,
      code: pg.code,
      ...(pg.legacy_code ? { legacyCode: pg.legacy_code } : {}),
      title: pg.title,
      endpointId: pg.endpoint_id,
      entryFile: pg.entry_file,
      menuPath: pg.menu_path || '',
      canonicalKey: pg.canonical_key || '',
      sourcePageId: pg.source_page_id && scope.seesSourcePage(pg.source_page_id) ? pg.source_page_id : null,
      changeRole: pg.change_role || 'new',
      currentMetadata: {
        source: snapshot ? 'snapshot' : 'current_page', code: pg.code, title: pg.title, menuPath: pg.menu_path || '',
        changeNote: pg.change_note || '', specMd: pg.spec_md || ''
      },
      ...(snapshot && frozenPackages ? {entries: pg.entries, files: pg.packageId ? packageFiles(db, pg.packageId) : []} : {}),
      confirmedVersion: Number(ms.version),
      confirmedAt: ms.confirmed_at,
      milestone: {
        id: ms.id,
        version: Number(ms.version),
        label: ms.label,
        note: ms.note,
        contentHash: ms.content_hash,
        confirmedBy: ms.confirmed_by,
        confirmedAt: ms.confirmed_at,
        html: ms.content
      }
    });
    confirmedPagesByReq.set(pg.requirement_id, list);
  }

  const confirmedRequirements = reqRows.filter(r => !allowed || allowed.has(r.id))
    .map(r => {
      const ms = prdMilestones.get(r.id);
      if (!ms && !(r.doc_mode === 'quick_spec' && confirmedPagesByReq.has(r.id))) return null;
      const riskFlags = activeProjectRiskFlags(db, projectId, r.risk_flags_json);
      const deepAuditChecks = riskFlags.flatMap(f => riskMeta[f]?.deepChecks ?? []);
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        priority: r.priority,
        docMode: r.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
        riskFlags,
        ...(deepAuditChecks.length > 0 ? { deepAuditChecks } : {}),
        endpointId: r.endpoint_id,
        summary: r.summary,
        confirmedVersion: ms?.version ?? 0,
        confirmedAt: ms?.confirmed_at ?? null,
        prdApplicable: r.doc_mode !== 'quick_spec' || Boolean(ms),
        milestone: ms ? {
          id: ms.id,
          version: Number(ms.version),
          label: ms.label,
          note: ms.note,
          contentHash: ms.content_hash,
          confirmedBy: ms.confirmed_by,
          confirmedAt: ms.confirmed_at,
          prdMarkdown: !scope.canReadPrd ? '' : ms.content
        } : null,
        pages: confirmedPagesByReq.get(r.id) ?? []
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const snapshotFields = {
    ...(snapshot ? {snapshot: {id:snapshot.id, versionLabel:snapshot.versionLabel},
      // Project-level scripts, styles and data shared by every page: sent once, not inside each page.
      ...(frozenPackages && pageRows.length ? {sharedFiles: pinnedSharedFiles(db, projectId, snapshot.manifest.sharedAssetPins ?? {})} : {}),
      standalonePages: [...confirmedPagesByReq].filter(([id]) => !reqRows.some(r => r.id === id)).flatMap(([,pages]) => pages)} : {}),
  };
  const reqIdSet = new Set(confirmedRequirements.map(r => r.id));
  const board = readReviewStoryboard(db, projectId, snapshot, allowed ?? null);
  const requirementFlows = board.requirementFlows.filter(f => !requirementFilter.trim() || reqIdSet.has(f.requirementId));
  return { snapshot, scope, snapshotFields, confirmedRequirements, requirementFlows };
}
