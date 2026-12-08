import type { DatabaseSync } from 'node:sqlite';
import { ATOMIC_RULES_VERSION, type GateReport, type PackageOrigin } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { recordPageLibraryUsage } from '../ai-governance/ui-library-lint.js';
import { nowIso } from '../../utils/ids.js';
import { HeadConflictError, readHead, type PageHeadRow } from './heads.js';
import { createPackage, listPackageViews, readPackage, sealPackage, type NewPackageViewInput } from './package-store.js';
import type { PreparedAtomicPage } from './prepare.js';

export class GateRejectedError extends CommandError {
  readonly report: GateReport;

  constructor(report: GateReport) {
    const first = report.errors[0];
    super(
      first ? `${first.ruleId}: ${first.message}` : '原子原型 v2 门禁校验未通过',
      422,
      'ATOMIC_GATE_REJECTED'
    );
    this.name = 'GateRejectedError';
    this.report = report;
  }
}

export class EpochMismatchError extends CommandError {
  readonly expectedEpoch: number;
  readonly actualEpoch: number;

  constructor(projectId: string, expectedEpoch: number, actualEpoch: number) {
    super(
      `项目 "${projectId}" 原型代次不匹配：期望 ${expectedEpoch}，实际 ${actualEpoch}`,
      409,
      'PROTOTYPE_EPOCH_MISMATCH'
    );
    this.name = 'EpochMismatchError';
    this.expectedEpoch = expectedEpoch;
    this.actualEpoch = actualEpoch;
  }
}

export interface CommitAtomicPageOptions {
  projectId: string;
  pageId: string;
  expectedRevision?: number;
  expectedEpoch?: number;
  actor: string;
  origin: PackageOrigin;
  originRef?: string;
  legacyPackageId?: string | null;
}

export interface CommitAtomicPageResult {
  revision: number;
  packageId: string;
  packageHash: string;
  unchanged: boolean;
  head: PageHeadRow;
}

/**
 * Single write kernel for `page_packages` and `page_heads` (§6.2, §7).
 * Executes in `BEGIN IMMEDIATE`, validates `projects.prototype_epoch` and CAS `expectedRevision`,
 * short-circuits idempotently when `package_hash` matches current draft, otherwise creates/seals
 * the package and rotates `page_heads`.
 */
/**
 * The old *.html entry a migrated page mapped to a view is package metadata the HTML cannot express; a new
 * package of the same page keeps it for every view key it still has, so links naming that file keep opening
 * the same screen after an edit.
 */
function inheritLegacyFiles(db: DatabaseSync, parentPackageId: string | null, views: NewPackageViewInput[]) {
  if (!parentPackageId) return views;
  const legacy = new Map(
    listPackageViews(db, parentPackageId).filter((v) => v.legacy_file).map((v) => [v.view_key, v.legacy_file])
  );
  if (!legacy.size) return views;
  return views.map((v) => (v.legacyFile || !legacy.has(v.viewKey) ? v : { ...v, legacyFile: legacy.get(v.viewKey) }));
}

export function commitAtomicPage(
  db: DatabaseSync,
  prepared: PreparedAtomicPage,
  opts: CommitAtomicPageOptions
): CommitAtomicPageResult {
  if (!prepared.ok) {
    throw new GateRejectedError(prepared.report);
  }

  if (!db.isTransaction) {
    return runTransaction(db, () => commitAtomicPage(db, prepared, opts));
  }

  // 1. Verify project exists and check prototype_epoch write fence
  const proj = db
    .prepare('SELECT id, prototype_epoch FROM projects WHERE id = ?')
    .get(opts.projectId) as { id: string; prototype_epoch: number } | undefined;
  if (!proj) {
    throw new Error(`Project "${opts.projectId}" not found`);
  }
  const actualEpoch = Number(proj.prototype_epoch ?? 1);
  if (opts.expectedEpoch !== undefined && actualEpoch !== opts.expectedEpoch) {
    throw new EpochMismatchError(opts.projectId, opts.expectedEpoch, actualEpoch);
  }

  // 2. Check existing page_heads row & CAS expectedRevision
  const head = readHead(db, opts.pageId);
  if (head) {
    if (opts.expectedRevision !== undefined && head.revision !== opts.expectedRevision) {
      throw new HeadConflictError(opts.pageId, opts.expectedRevision, head.revision);
    }
    // Natural idempotency: matching package_hash on current draft -> no-op
    const currentDraft = readPackage(db, head.draft_package_id);
    if (currentDraft && currentDraft.package_hash === prepared.packageHash) {
      return {
        revision: head.revision,
        packageId: head.draft_package_id,
        packageHash: prepared.packageHash,
        unchanged: true,
        head,
      };
    }
  } else if (opts.expectedRevision !== undefined && opts.expectedRevision !== 0) {
    throw new HeadConflictError(opts.pageId, opts.expectedRevision, 0);
  }

  // 3. Reuse an existing sealed v2 package with identical (page_id, package_hash), or create & seal a new one
  const existingPkg = db
    .prepare(
      `SELECT id FROM page_packages
       WHERE page_id = ? AND package_hash = ? AND format_version = 2 AND sealed_at IS NOT NULL`
    )
    .get(opts.pageId, prepared.packageHash) as { id: string } | undefined;

  let packageId: string;
  if (existingPkg) {
    packageId = existingPkg.id;
  } else {
    packageId = createPackage(db, {
      projectId: opts.projectId,
      pageId: opts.pageId,
      formatVersion: 2,
      defaultView: prepared.defaultView,
      manifestJson: prepared.manifestJson,
      compilerVersion: prepared.manifest.compilerVersion,
      rulesVersion: prepared.manifest.rulesVersion || ATOMIC_RULES_VERSION,
      origin: opts.origin,
      originRef: opts.originRef ?? '',
      parentPackageId: head?.draft_package_id ?? null,
      createdBy: opts.actor,
      files: prepared.packageFiles,
      views: inheritLegacyFiles(db, head?.draft_package_id ?? null, prepared.views),
      navRefs: prepared.navRefs,
      sharedRefs: prepared.sharedRefs,
      packageHash: prepared.packageHash,
    });
    sealPackage(db, packageId);
  }

  // 4. Insert or CAS-update page_heads
  const now = nowIso();
  if (!head) {
    db.prepare(
      `INSERT INTO page_heads (
         page_id, project_id, draft_package_id, previous_package_id,
         legacy_package_id, revision, updated_by, updated_at
       ) VALUES (?, ?, ?, NULL, ?, 1, ?, ?)`
    ).run(opts.pageId, opts.projectId, packageId, opts.legacyPackageId ?? null, opts.actor, now);
  } else {
    const res = db
      .prepare(
        `UPDATE page_heads
         SET draft_package_id = ?,
             previous_package_id = ?,
             revision = revision + 1,
             updated_by = ?,
             updated_at = ?
         WHERE page_id = ? AND revision = ?`
      )
      .run(packageId, head.draft_package_id, opts.actor, now, opts.pageId, head.revision);
    if (Number(res.changes) !== 1) {
      const latest = readHead(db, opts.pageId);
      throw new HeadConflictError(opts.pageId, head.revision, latest?.revision ?? -1);
    }
  }

  // Which library version / components the page is built with (read by the UI-library runtime and
  // agent guide). Bookkeeping only: it never fails a commit.
  try {
    recordPageLibraryUsage(db, opts.pageId, prepared.sanitizedHtml);
  } catch {
    // best-effort
  }

  const updatedHead = readHead(db, opts.pageId)!;
  return {
    revision: updatedHead.revision,
    packageId,
    packageHash: prepared.packageHash,
    unchanged: false,
    head: updatedHead,
  };
}
