import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { EndpointKind } from '../../packages/shared/src/endpoint-kinds.js';
import { ATOMIC_MAX_INDEX_HTML_BYTES, ATOMIC_MAX_PACKAGE_BYTES } from '../../packages/shared/src/prototype-v2/contract.js';
import { familyKey } from '../../packages/shared/src/prototype-v2/nav.js';
import { runProjectCensus } from './census.js';
import {
  applyCutoverHead,
  archiveLegacyPackage,
  createMigrationRun,
  ensureAtomicSchema,
  finishMigrationRun,
  publishSharedAssets,
  writeCompiledV2Package,
  writeLegacyAliases,
  writeMigrationPageResult,
} from './db-writer.js';
import { buildMigrationReport, type DeterminismCheckItem } from './report.js';
import { buildProjectAliasTable, rewritePageRoutes } from './route-rewriter.js';
import { buildSharedAssetIndex } from './style-merger.js';
import {
  COMPILER_VERSION,
  RULES_VERSION,
  type BatchSelector,
  type CompiledPageResult,
  type MigrationMode,
  type PageCensus,
  type PageResultStatus,
  type PageRow,
  mimeTypeForPath,
  sha256Hex,
} from './types.js';
import { deriveViewPlan, mergePageViews } from './view-merger.js';

interface CliArgs {
  dbPath: string;
  assetsRoot: string;
  projectId: string;
  mode: MigrationMode;
  batch: BatchSelector;
  outPath: string;
  actor: string;
}

function parseCliArgs(argv: string[]): CliArgs {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true';
      map.set(k, v);
    }
  }
  const dbPath = map.get('db');
  const assetsRoot = map.get('assets');
  if (!dbPath || !assetsRoot) {
    throw new Error(
      'Usage: npx tsx tools/prototype-migration/cli.ts --db <path> --assets <path> --project <id> --mode dry_run|shadow|cutover [--batch 0|1|2|3|all] --out <report.json>',
    );
  }
  return {
    dbPath,
    assetsRoot,
    projectId: map.get('project') ?? 'gome-manager',
    mode: (map.get('mode') ?? 'shadow') as MigrationMode,
    batch: (map.get('batch') ?? 'all') as BatchSelector,
    outPath: map.get('out') ?? path.resolve(process.cwd(), 'migration-report.json'),
    actor: map.get('actor') ?? 'migration-cli',
  };
}

const BATCH_0_CODES = new Set([
  'M-019-v10', 'OP-001-v1', 'M-027-v11', 'C-011-v5', 'C-041-v5', 'M-047-v10', 'H5-001-v1', 'H5-002-v1',
]);

function selectBatchPages(allPages: PageRow[], batch: BatchSelector): PageRow[] {
  if (batch === 'all') return allPages;
  if (batch === '1') return allPages.filter((p) => p.endpoint_kind === 'desktop' || p.endpoint_kind === 'h5');
  if (batch === '2') return allPages.filter((p) => p.endpoint_kind === 'mobile');
  if (batch === '3') return allPages.filter((p) => p.endpoint_kind === 'miniprogram');

  const picked = allPages.filter((p) => BATCH_0_CODES.has(p.code));
  const pickedIds = new Set(picked.map((p) => p.id));
  const spPage = allPages.find((p) => p.endpoint_name.includes('服务商') && !pickedIds.has(p.id));
  if (spPage) {
    picked.push(spPage);
    pickedIds.add(spPage.id);
  }
  for (const p of allPages) {
    if (picked.length >= 10) break;
    if (!pickedIds.has(p.id)) {
      picked.push(p);
      pickedIds.add(p.id);
    }
  }
  return picked;
}

function loadAlivePages(db: DatabaseSync, projectId: string): PageRow[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.project_id, p.requirement_id, p.endpoint_id, e.kind AS endpoint_kind, e.name AS endpoint_name,
              p.code, p.base_code, p.canonical_key, p.title, p.entry_file, p.version_num
       FROM pages p JOIN endpoints e ON e.id = p.endpoint_id
       WHERE p.project_id = ? AND p.deleted_at IS NULL ORDER BY p.id ASC`,
    )
    .all(projectId) as Array<Omit<PageRow, 'family_key'>>;

  return rows.map((r) => ({
    ...r,
    endpoint_kind: r.endpoint_kind as EndpointKind,
    family_key: familyKey({ canonical_key: r.canonical_key, base_code: r.base_code, code: r.code }),
  }));
}

function compileSinglePage(
  census: PageCensus,
  viewPlansByPage: Map<string, ReturnType<typeof deriveViewPlan>>,
  sharedIndex: ReturnType<typeof buildSharedAssetIndex>,
  aliasTable: ReturnType<typeof buildProjectAliasTable>,
  assetsRoot: string,
  projectId: string,
): CompiledPageResult {
  const plans = viewPlansByPage.get(census.page.id) ?? [];
  if (!census.dirExists || plans.length === 0) {
    const emptyHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${census.page.code}</title></head><body></body></html>`;
    const idxHash = sha256Hex(emptyHtml);
    return {
      page: census.page, census, status: 'failed', defaultView: 'default', statusbar: 'dark',
      views: [], navRefs: [], sharedRefs: [], packageFiles: new Map(), indexHtml: emptyHtml, indexHash: idxHash, packageHash: idxHash,
      metrics: { legacyFileCount: census.files.length, legacyHtmlCount: census.htmlFiles.length, v2FileCount: 0, viewCount: 0, isolatedViewCount: 0, chromeNodesRemoved: 0, chromeCssRulesRemoved: 0, importantStripped: 0, sharedRefsCount: 0, navRefsCount: 0, indexBytes: 0, totalV2Bytes: 0 },
      issues: census.issues,
    };
  }

  const merged = mergePageViews(census, plans, sharedIndex, assetsRoot, projectId);
  const rewritten = rewritePageRoutes(merged.indexHtml, census, aliasTable, merged.defaultView);
  const issues = [...merged.issues, ...rewritten.issues];

  const packageFiles = new Map<string, { bytes: Uint8Array; mimeType: string; sha256: string }>();
  for (const [k, v] of Array.from(merged.packageAssets.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    packageFiles.set(k, v);
  }

  // Extract large inline base64 data:image URIs (> 4KB) into assets/inline-<sha8>.<ext>
  const finalHtml = rewritten.html.replace(
    /data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,([A-Za-z0-9+/=\s]{4096,})/gi,
    (_m, rawExt: string, b64: string) => {
      const ext = rawExt.toLowerCase() === 'jpeg' ? 'jpg' : rawExt.toLowerCase() === 'svg+xml' ? 'svg' : rawExt.toLowerCase();
      const buf = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
      const h = sha256Hex(buf);
      const assetPath = `assets/inline-${h.slice(0, 8)}.${ext}`;
      if (!packageFiles.has(assetPath)) {
        packageFiles.set(assetPath, { bytes: buf, mimeType: mimeTypeForPath(assetPath), sha256: h });
      }
      return `./${assetPath}`;
    },
  );
  const indexBytesBuf = Buffer.from(finalHtml, 'utf8');
  const indexHash = sha256Hex(indexBytesBuf);
  packageFiles.set('index.html', { bytes: indexBytesBuf, mimeType: mimeTypeForPath('index.html'), sha256: indexHash });

  let totalV2Bytes = 0;
  for (const v of packageFiles.values()) totalV2Bytes += v.bytes.byteLength;
  if (indexBytesBuf.byteLength > ATOMIC_MAX_INDEX_HTML_BYTES) {
    issues.push({ code: 'P2_SIZE_INDEX', severity: 'warn', message: `index.html size (${indexBytesBuf.byteLength} bytes) exceeds 512 KB` });
  }
  if (totalV2Bytes > ATOMIC_MAX_PACKAGE_BYTES) {
    issues.push({ code: 'P2_SIZE_PACKAGE', severity: 'warn', message: `Total v2 package size (${totalV2Bytes} bytes) exceeds 8 MB` });
  }
  // Guard: never allow empty <template data-view="..."> or empty <body> when source had content
  if (/<template\b[^>]*\bdata-view="[^"]+"[^>]*>\s*<\/template>/i.test(finalHtml)) {
    issues.push({ code: 'EMPTY_VIEW_BODY', severity: 'error', message: 'Compiled index.html contains an empty <template data-view> element' });
  }
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(finalHtml);
  const bodyInner = (bodyMatch?.[1] ?? '').replace(/<script\b[\s\S]*?<\/script>/gi, '').trim();
  if (!bodyInner) {
    issues.push({ code: 'EMPTY_VIEW_BODY', severity: 'error', message: 'Compiled index.html has empty <body>' });
  }

  const fileSig = Array.from(packageFiles.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([p, f]) => `${p}:${f.sha256}`).join('\n');
  const packageHash = sha256Hex(
    JSON.stringify({ v: 2, compiler: COMPILER_VERSION, rules: RULES_VERSION, defaultView: merged.defaultView, statusbar: merged.statusbar, views: merged.views, sharedRefs: merged.sharedRefs, navRefs: rewritten.navRefs, files: fileSig }),
  );

  const hasError = issues.some((i) => i.severity === 'error');
  const reviewCodes = issues
    .filter((i) => ['PENDING_FILE', 'LOW_CONFIDENCE_CHROME', 'SCRIPT_AST_FALLBACK', 'UNRESOLVED_FILE_NAV', 'P2_SIZE_INDEX', 'P2_SIZE_PACKAGE'].includes(i.code))
    .map((i) => i.code);
  const onlyApprovedIsolated = reviewCodes.length > 0 && reviewCodes.every((c) => c === 'SCRIPT_AST_FALLBACK');
  const status: PageResultStatus = hasError
    ? 'failed'
    : reviewCodes.length === 0
      ? 'ok'
      : onlyApprovedIsolated
        ? 'approved'
        : 'needs_review';

  return {
    page: census.page, census, status, defaultView: merged.defaultView, statusbar: merged.statusbar,
    views: merged.views, navRefs: rewritten.navRefs, sharedRefs: merged.sharedRefs, packageFiles,
    indexHtml: finalHtml, indexHash, packageHash,
    metrics: {
      legacyFileCount: census.files.length, legacyHtmlCount: census.htmlFiles.length, v2FileCount: packageFiles.size,
      viewCount: merged.views.length, isolatedViewCount: merged.isolatedViewCount,
      chromeNodesRemoved: merged.chromeNodesRemoved, chromeCssRulesRemoved: merged.chromeCssRulesRemoved,
      importantStripped: merged.importantStripped, sharedRefsCount: merged.sharedRefs.length,
      navRefsCount: rewritten.navRefs.length, indexBytes: indexBytesBuf.byteLength, totalV2Bytes,
    },
    issues,
  };
}

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const db = new DatabaseSync(args.dbPath);
  ensureAtomicSchema(db);

  const allPages = loadAlivePages(db, args.projectId);
  const targetPages = selectBatchPages(allPages, args.batch);
  const targetIds = new Set(targetPages.map((p) => p.id));

  const allCensuses = runProjectCensus(allPages, args.assetsRoot);
  const viewPlansByPage = new Map<string, ReturnType<typeof deriveViewPlan>>();
  for (const c of allCensuses) viewPlansByPage.set(c.page.id, deriveViewPlan(c));

  const aliasTable = buildProjectAliasTable(args.projectId, allCensuses, viewPlansByPage);
  const sharedIndex = buildSharedAssetIndex(allCensuses, args.assetsRoot, args.projectId, 3);

  const targetCensuses = allCensuses.filter((c) => targetIds.has(c.page.id));
  const compiledResults = targetCensuses.map((c) =>
    compileSinglePage(c, viewPlansByPage, sharedIndex, aliasTable, args.assetsRoot, args.projectId),
  );

  // S12 Determinism check on Batch 0
  const batch0Ids = new Set(selectBatchPages(allPages, '0').map((p) => p.id));
  const determinismChecks: DeterminismCheckItem[] = [];
  for (const c of allCensuses) {
    if (!batch0Ids.has(c.page.id)) continue;
    const first = compiledResults.find((r) => r.page.id === c.page.id)
      ?? compileSinglePage(c, viewPlansByPage, sharedIndex, aliasTable, args.assetsRoot, args.projectId);
    const second = compileSinglePage(c, viewPlansByPage, sharedIndex, aliasTable, args.assetsRoot, args.projectId);
    determinismChecks.push({
      pageId: c.page.id, code: c.page.code,
      match: first.packageHash === second.packageHash && first.indexHash === second.indexHash,
      hash1: first.packageHash, hash2: second.packageHash,
    });
  }

  const inputFingerprint = sha256Hex(targetCensuses.map((c) => `${c.page.id}:${c.sourceFingerprint}`).join('\n'));
  const now = new Date().toISOString();
  let runId: string | null = null;

  // Prune 0-ref shared assets before publishing so shared_assets stays 100% clean
  const usedSharedPaths = new Set<string>();
  for (const r of compiledResults) {
    for (const ref of r.sharedRefs) usedSharedPaths.add(ref.logicalPath);
  }
  const activeSharedAssets = sharedIndex.assets.filter((a) => usedSharedPaths.has(a.logicalPath));

  if (args.mode === 'shadow' || args.mode === 'cutover') {
    db.exec('BEGIN IMMEDIATE;');
    try {
      runId = createMigrationRun(db, args.projectId, args.mode, inputFingerprint, args.actor, now);
      const publishedShared = publishSharedAssets(db, args.projectId, activeSharedAssets, args.actor, now);
      const aliasesWritten = writeLegacyAliases(db, aliasTable.records, runId);

      for (const r of compiledResults) {
        const legacyPkgId = r.census.dirExists ? archiveLegacyPackage(db, r.census, runId, args.actor, now) : null;
        const resultPkgId = r.status !== 'failed' ? writeCompiledV2Package(db, r, publishedShared, runId, args.actor, now) : null;
        writeMigrationPageResult(db, runId, r, legacyPkgId, resultPkgId);
        if (args.mode === 'cutover' && legacyPkgId && resultPkgId) {
          applyCutoverHead(db, r, legacyPkgId, resultPkgId, args.actor, now);
        }
      }
      if (args.mode === 'cutover') {
        db.prepare('UPDATE projects SET prototype_epoch = prototype_epoch + 1 WHERE id = ?').run(args.projectId);
      }
      finishMigrationRun(
        db,
        runId,
        'done',
        { batch: args.batch, processedPages: compiledResults.length, sharedAssetsPublished: publishedShared.size, aliasesWritten, determinismAllMatched: determinismChecks.every((d) => d.match) },
        new Date().toISOString(),
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const fkViolations = db.prepare('PRAGMA foreign_key_check;').all();
  const integrityRows = db.prepare('PRAGMA integrity_check;').all() as Array<{ integrity_check: string }>;
  const integrityOk = integrityRows.length === 1 && integrityRows[0]?.integrity_check === 'ok';
  const pageHeadsCount = (db.prepare('SELECT COUNT(*) AS cnt FROM page_heads').get() as { cnt: number }).cnt;

  const report = buildMigrationReport({
    projectId: args.projectId, mode: args.mode, batch: args.batch, runId, now,
    totalAlivePages: allPages.length, compiledResults, sharedIndex, aliasRecords: aliasTable.records,
    determinismChecks, fkViolationsCount: fkViolations.length,
    integrityCheck: integrityOk ? 'ok' : integrityRows, pageHeadsCount,
  });

  fs.mkdirSync(path.dirname(path.resolve(args.outPath)), { recursive: true });
  fs.writeFileSync(args.outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report.summary, null, 2));
  console.log(`DB verification: fkViolations=${fkViolations.length}, integrity=${integrityOk ? 'ok' : 'FAIL'}, page_heads=${pageHeadsCount}`);
  db.close();
}

main();
