import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { ATOMIC_PROTOTYPE_TABLES_DDL, ATOMIC_PROTOTYPE_TRIGGERS_DDL } from '../../apps/server/src/db/schema/atomic-prototype.js';
import type { PackageManifestV2 } from '../../packages/shared/src/prototype-v2/contract.js';
import {
  COMPILER_VERSION,
  RULES_VERSION,
  type CompiledPageResult,
  type LegacyAliasRecord,
  type MigrationMode,
  type PageCensus,
  type SharedAssetCandidate,
  mimeTypeForPath,
  sha256Hex,
} from './types.js';

const ALTER_COLUMNS: Array<[string, string, string]> = [
  ['projects', 'prototype_mode', "ALTER TABLE projects ADD COLUMN prototype_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (prototype_mode IN ('legacy','shadow','atomic'))"],
  ['projects', 'prototype_epoch', 'ALTER TABLE projects ADD COLUMN prototype_epoch INTEGER NOT NULL DEFAULT 1'],
  ['endpoints', 'shell_profile_json', "ALTER TABLE endpoints ADD COLUMN shell_profile_json TEXT NOT NULL DEFAULT '{}'"],
  ['milestones', 'package_id', 'ALTER TABLE milestones ADD COLUMN package_id TEXT REFERENCES page_packages(id)'],
  ['requirement_flow_nodes', 'view_key', "ALTER TABLE requirement_flow_nodes ADD COLUMN view_key TEXT NOT NULL DEFAULT ''"],
  ['page_flow_rules', 'target_view_key', "ALTER TABLE page_flow_rules ADD COLUMN target_view_key TEXT NOT NULL DEFAULT ''"],
  ['annotations', 'view_key', "ALTER TABLE annotations ADD COLUMN view_key TEXT NOT NULL DEFAULT ''"],
  ['annotations', 'anchor_v2', "ALTER TABLE annotations ADD COLUMN anchor_v2 TEXT NOT NULL DEFAULT ''"],
  ['annotations', 'remap_status', "ALTER TABLE annotations ADD COLUMN remap_status TEXT NOT NULL DEFAULT '' CHECK (remap_status IN ('','mapped','page_level','unmapped'))"],
];

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

/** Applies the 9 ALTER columns idempotently, then the atomic tables and triggers. */
export function ensureAtomicSchema(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = ON;');
  for (const [table, column, sql] of ALTER_COLUMNS) {
    if (!hasColumn(db, table, column)) db.exec(sql);
  }
  db.exec(ATOMIC_PROTOTYPE_TABLES_DDL);
  db.exec(ATOMIC_PROTOTYPE_TRIGGERS_DDL);
}

export function putBlob(db: DatabaseSync, bytes: Uint8Array, now: string, precomputedHash?: string): string {
  const hash = precomputedHash ?? sha256Hex(bytes);
  db.prepare('INSERT OR IGNORE INTO content_blobs (hash, bytes, size_bytes, created_at) VALUES (?, ?, ?, ?)').run(
    hash, bytes, bytes.byteLength, now,
  );
  return hash;
}

export function publishSharedAssets(
  db: DatabaseSync,
  projectId: string,
  candidates: SharedAssetCandidate[],
  actor: string,
  now: string,
): Map<string, { id: string; version: number; hash: string }> {
  const published = new Map<string, { id: string; version: number; hash: string }>();

  for (const c of candidates) {
    const blobHash = putBlob(db, c.cleanedBytes, now, c.cleanedSha256);
    const existing = db
      .prepare('SELECT id, latest_version FROM shared_assets WHERE project_id = ? AND logical_path = ?')
      .get(projectId, c.logicalPath) as { id: string; latest_version: number } | undefined;

    if (existing && existing.latest_version >= 1) {
      const latestVer = db
        .prepare('SELECT version, blob_hash FROM shared_asset_versions WHERE asset_id = ? AND version = ?')
        .get(existing.id, existing.latest_version) as { version: number; blob_hash: string };
      if (latestVer.blob_hash === blobHash) {
        published.set(c.logicalPath, { id: existing.id, version: latestVer.version, hash: blobHash });
        continue;
      }
      const nextVersion = existing.latest_version + 1;
      db.prepare(
        'INSERT INTO shared_asset_versions (asset_id, version, blob_hash, deps_json, impact_json, note, published_by, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(existing.id, nextVersion, blobHash, '[]', JSON.stringify({ pageCount: c.pageIds.length }), 'migration_update', actor, now);
      db.prepare('UPDATE shared_assets SET draft_blob_hash = ?, latest_version = ?, updated_at = ? WHERE id = ?').run(
        blobHash, nextVersion, now, existing.id,
      );
      published.set(c.logicalPath, { id: existing.id, version: nextVersion, hash: blobHash });
    } else {
      const assetId = existing?.id ?? `sa_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      if (!existing) {
        db.prepare(
          `INSERT INTO shared_assets (id, project_id, logical_path, endpoint_kind, kind, title, draft_blob_hash, latest_version, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?)`,
        ).run(assetId, projectId, c.logicalPath, c.endpointKind, c.kind, c.title, blobHash, now, now);
      }
      db.prepare(
        `INSERT INTO shared_asset_versions (asset_id, version, blob_hash, deps_json, impact_json, note, published_by, published_at)
         VALUES (?, 1, ?, '[]', ?, 'migration_p4_initial', ?, ?)`,
      ).run(assetId, blobHash, JSON.stringify({ pageCount: c.pageIds.length, rawSha256: c.rawSha256 }), actor, now);
      db.prepare('UPDATE shared_assets SET latest_version = 1, updated_at = ? WHERE id = ?').run(now, assetId);
      published.set(c.logicalPath, { id: assetId, version: 1, hash: blobHash });
    }
  }
  return published;
}

export function archiveLegacyPackage(
  db: DatabaseSync,
  census: PageCensus,
  runId: string,
  actor: string,
  now: string,
): string {
  const legacyHash = sha256Hex(`v1_archive\n${census.files.map((f) => `${f.relPath}:${f.sha256}`).sort().join('\n')}`);
  const existing = db.prepare('SELECT id FROM page_packages WHERE page_id = ? AND package_hash = ?').get(census.page.id, legacyHash) as { id: string } | undefined;
  if (existing) return existing.id;

  const pkgId = `pkg_v1_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const manifest = { format: 1, entryFile: census.page.entry_file, fileCount: census.files.length, sourceFingerprint: census.sourceFingerprint };

  db.prepare(
    `INSERT INTO page_packages (id, project_id, page_id, format_version, package_hash, index_hash, default_view, manifest_json, compiler_version, rules_version, origin, origin_ref, created_by, created_at, sealed_at)
     VALUES (?, ?, ?, 1, ?, NULL, 'default', ?, ?, ?, 'legacy_archive', ?, ?, ?, NULL)`,
  ).run(pkgId, census.page.project_id, census.page.id, legacyHash, JSON.stringify(manifest), COMPILER_VERSION, RULES_VERSION, runId, actor, now);

  for (const f of census.files) {
    if (!f.relPath || f.relPath.startsWith('/') || f.relPath.includes('..') || f.relPath.includes('\\') || f.relPath.includes('?') || f.relPath.includes('#')) continue;
    const hash = putBlob(db, fs.readFileSync(f.absPath), now, f.sha256);
    db.prepare('INSERT INTO page_package_files (package_id, path, blob_hash, mime_type) VALUES (?, ?, ?, ?)').run(pkgId, f.relPath, hash, mimeTypeForPath(f.relPath));
  }
  db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(now, pkgId);
  return pkgId;
}

export function writeCompiledV2Package(
  db: DatabaseSync,
  compiled: CompiledPageResult,
  publishedShared: Map<string, { id: string; version: number; hash: string }>,
  runId: string,
  actor: string,
  now: string,
): string {
  const existing = db.prepare('SELECT id FROM page_packages WHERE page_id = ? AND package_hash = ?').get(compiled.page.id, compiled.packageHash) as { id: string } | undefined;
  if (existing) return existing.id;

  const pkgId = `pkg_v2_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const sharedPins: Record<string, { version: number; hash: string }> = {};
  for (const sr of compiled.sharedRefs) {
    const pub = publishedShared.get(sr.logicalPath);
    if (pub) sharedPins[sr.logicalPath] = { version: pub.version, hash: pub.hash };
  }
  const manifest: PackageManifestV2 = {
    format: 2, defaultView: compiled.defaultView, views: compiled.views, sharedPins,
    statusbar: compiled.statusbar, compilerVersion: COMPILER_VERSION, rulesVersion: RULES_VERSION,
  };

  const indexHash = putBlob(db, Buffer.from(compiled.indexHtml, 'utf8'), now, compiled.indexHash);
  for (const [filePath, entry] of compiled.packageFiles) {
    if (filePath !== 'index.html') putBlob(db, entry.bytes, now, entry.sha256);
  }

  db.prepare(
    `INSERT INTO page_packages (id, project_id, page_id, format_version, package_hash, index_hash, default_view, manifest_json, compiler_version, rules_version, origin, origin_ref, created_by, created_at, sealed_at)
     VALUES (?, ?, ?, 2, ?, ?, ?, ?, ?, ?, 'migration', ?, ?, ?, NULL)`,
  ).run(pkgId, compiled.page.project_id, compiled.page.id, compiled.packageHash, indexHash, compiled.defaultView, JSON.stringify(manifest), COMPILER_VERSION, RULES_VERSION, runId, actor, now);

  for (const [filePath, entry] of compiled.packageFiles) {
    db.prepare('INSERT INTO page_package_files (package_id, path, blob_hash, mime_type) VALUES (?, ?, ?, ?)').run(pkgId, filePath, entry.sha256, entry.mimeType);
  }
  for (let i = 0; i < compiled.views.length; i++) {
    const v = compiled.views[i]!;
    db.prepare(
      `INSERT INTO page_views (package_id, view_key, title, sort_order, mount_mode, scenario_json, is_default, review_only, legacy_file)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(pkgId, v.key, v.title, i, v.mount, v.mount === 'scenario' ? JSON.stringify(v.scenario ?? {}) : null, v.key === compiled.defaultView ? 1 : 0, v.reviewOnly ? 1 : 0, v.legacyFile ?? '');
  }
  for (const nr of compiled.navRefs) {
    db.prepare(
      `INSERT INTO page_nav_refs (package_id, project_id, ordinal, source_view, kind, target_page_key, target_view, params_json, trigger_label, anchor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(pkgId, compiled.page.project_id, nr.ordinal, nr.sourceView, nr.kind, nr.targetPageKey, nr.targetView, JSON.stringify(nr.params), nr.triggerLabel, nr.anchor);
  }
  for (const sr of compiled.sharedRefs) {
    if (!publishedShared.has(sr.logicalPath)) continue;
    db.prepare('INSERT INTO page_shared_refs (package_id, logical_path, kind, load_order) VALUES (?, ?, ?, ?)').run(pkgId, sr.logicalPath, sr.kind, sr.loadOrder);
  }

  db.prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ?').run(now, pkgId);
  return pkgId;
}

export function writeLegacyAliases(db: DatabaseSync, aliases: LegacyAliasRecord[], runId: string): number {
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO legacy_route_aliases (project_id, context_key, old_ref, status, target_page_id, target_view, confidence, evidence_json, run_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const a of aliases) {
    stmt.run(a.projectId, a.contextKey, a.oldRef, a.status, a.targetPageId, a.targetView, a.confidence, JSON.stringify(a.evidence), runId);
  }
  return aliases.length;
}

export function writeMigrationPageResult(
  db: DatabaseSync,
  runId: string,
  compiled: CompiledPageResult,
  legacyPkgId: string | null,
  resultPkgId: string | null,
): void {
  const filesSummary = compiled.census.files.map((f) => ({
    path: f.relPath, sha256: f.sha256, size: f.sizeBytes, verdict: f.verdict, reason: f.verdictReason, targetViewKey: f.targetViewKey ?? null,
  }));
  const reviewedBy = compiled.status === 'approved' ? 'owner:suria' : null;
  const reviewedAt = compiled.status === 'approved' ? new Date().toISOString() : null;
  db.prepare(
    `INSERT INTO migration_page_results (run_id, page_id, source_fingerprint, archetype, legacy_package_id, result_package_id, status, files_json, metrics_json, issues_json, reviewed_by, reviewed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(runId, compiled.page.id, compiled.census.sourceFingerprint, compiled.census.archetype, legacyPkgId, resultPkgId, compiled.status, JSON.stringify(filesSummary), JSON.stringify(compiled.metrics), JSON.stringify(compiled.issues), reviewedBy, reviewedAt);
}

export function applyCutoverHead(
  db: DatabaseSync,
  compiled: CompiledPageResult,
  legacyPkgId: string,
  resultPkgId: string,
  actor: string,
  now: string,
): void {
  const existing = db.prepare('SELECT revision, draft_package_id FROM page_heads WHERE page_id = ?').get(compiled.page.id) as { revision: number; draft_package_id: string } | undefined;
  if (!existing) {
    db.prepare(
      `INSERT INTO page_heads (page_id, project_id, draft_package_id, previous_package_id, legacy_package_id, revision, updated_by, updated_at)
       VALUES (?, ?, ?, NULL, ?, 1, ?, ?)`,
    ).run(compiled.page.id, compiled.page.project_id, resultPkgId, legacyPkgId, actor, now);
  } else if (existing.draft_package_id !== resultPkgId) {
    db.prepare('UPDATE page_heads SET previous_package_id = draft_package_id, draft_package_id = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE page_id = ?').run(
      resultPkgId, actor, now, compiled.page.id,
    );
  }
  db.prepare("UPDATE pages SET entry_file = 'index.html' WHERE id = ?").run(compiled.page.id);
}

export function createMigrationRun(db: DatabaseSync, projectId: string, mode: MigrationMode, inputFingerprint: string, actor: string, now: string): string {
  const runId = `mig_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  db.prepare(
    `INSERT INTO migration_runs (id, project_id, compiler_version, rules_version, input_fingerprint, mode, status, summary_json, started_by, started_at)
     VALUES (?, ?, ?, ?, ?, ?, 'running', '{}', ?, ?)`,
  ).run(runId, projectId, COMPILER_VERSION, RULES_VERSION, inputFingerprint, mode, actor, now);
  return runId;
}

export function finishMigrationRun(db: DatabaseSync, runId: string, status: 'done' | 'failed', summary: Record<string, unknown>, now: string): void {
  db.prepare('UPDATE migration_runs SET status = ?, summary_json = ?, finished_at = ? WHERE id = ?').run(status, JSON.stringify(summary), now, runId);
}
