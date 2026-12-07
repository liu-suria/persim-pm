import { COMPILER_VERSION, RULES_VERSION, type CompiledPageResult, type LegacyAliasRecord, type MigrationMode, type BatchSelector } from './types.js';
import type { SharedAssetIndex } from './style-merger.js';

export interface DeterminismCheckItem {
  pageId: string;
  code: string;
  match: boolean;
  hash1: string;
  hash2: string;
}

export interface BuildReportInput {
  projectId: string;
  mode: MigrationMode;
  batch: BatchSelector;
  runId: string | null;
  now: string;
  totalAlivePages: number;
  compiledResults: CompiledPageResult[];
  sharedIndex: SharedAssetIndex;
  aliasRecords: LegacyAliasRecord[];
  determinismChecks: DeterminismCheckItem[];
  fkViolationsCount: number;
  integrityCheck: string | unknown;
  pageHeadsCount: number;
}

export function buildMigrationReport(input: BuildReportInput) {
  const archetypeCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = { ok: 0, needs_review: 0, failed: 0, skipped: 0 };
  const issueCounts: Record<string, number> = {};
  let totalLegacyFiles = 0;
  let totalLegacyHtmls = 0;
  let totalV2Files = 0;
  let totalViews = 0;
  let totalIsolatedViews = 0;
  let totalChromeNodesRemoved = 0;
  let totalChromeCssRulesRemoved = 0;
  let totalImportantStripped = 0;
  let totalNavRefs = 0;

  for (const r of input.compiledResults) {
    archetypeCounts[r.census.archetype] = (archetypeCounts[r.census.archetype] ?? 0) + 1;
    statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    totalLegacyFiles += r.metrics.legacyFileCount;
    totalLegacyHtmls += r.metrics.legacyHtmlCount;
    totalV2Files += r.metrics.v2FileCount;
    totalViews += r.metrics.viewCount;
    totalIsolatedViews += r.metrics.isolatedViewCount;
    totalChromeNodesRemoved += r.metrics.chromeNodesRemoved;
    totalChromeCssRulesRemoved += r.metrics.chromeCssRulesRemoved;
    totalImportantStripped += r.metrics.importantStripped;
    totalNavRefs += r.metrics.navRefsCount;
    for (const iss of r.issues) {
      issueCounts[iss.code] = (issueCounts[iss.code] ?? 0) + 1;
    }
  }

  const determinismAllMatched = input.determinismChecks.every((d) => d.match);

  return {
    compilerVersion: COMPILER_VERSION,
    rulesVersion: RULES_VERSION,
    projectId: input.projectId,
    mode: input.mode,
    batch: input.batch,
    runId: input.runId,
    generatedAt: input.now,
    dbVerification: {
      foreignKeyViolations: input.fkViolationsCount,
      integrityCheck: input.integrityCheck,
      pageHeadsCount: input.pageHeadsCount,
    },
    summary: {
      totalAlivePagesInProject: input.totalAlivePages,
      processedPages: input.compiledResults.length,
      archetypeCounts,
      statusCounts,
      issueCounts,
      sharedAssets: {
        totalCreated: input.sharedIndex.assets.length,
        cssCount: input.sharedIndex.assets.filter((a) => a.kind === 'css').length,
        jsCount: input.sharedIndex.assets.filter((a) => a.kind === 'js').length,
        discardedThemeRefs: input.sharedIndex.discardedThemeCount,
        discardedShellCssRefs: input.sharedIndex.discardedShellCssCount,
      },
      aliases: {
        total: input.aliasRecords.length,
        resolved: input.aliasRecords.filter((a) => a.status === 'resolved').length,
        archived: input.aliasRecords.filter((a) => a.status === 'archived').length,
        dangling: input.aliasRecords.filter((a) => a.status === 'dangling').length,
      },
      fileReduction: {
        totalLegacyFiles,
        totalLegacyHtmls,
        totalV2Files,
        filesReduced: totalLegacyFiles - totalV2Files,
        reductionPct:
          totalLegacyFiles > 0
            ? Number((((totalLegacyFiles - totalV2Files) / totalLegacyFiles) * 100).toFixed(2))
            : 0,
      },
      views: {
        totalViews,
        totalIsolatedViews,
        isolatedPct: totalViews > 0 ? Number(((totalIsolatedViews / totalViews) * 100).toFixed(2)) : 0,
      },
      chromeStripping: {
        chromeNodesRemoved: totalChromeNodesRemoved,
        chromeCssRulesRemoved: totalChromeCssRulesRemoved,
        importantStripped: totalImportantStripped,
      },
      navRefsExtracted: totalNavRefs,
      determinismS12: {
        batch0Checked: input.determinismChecks.length,
        allMatched: determinismAllMatched,
        mismatches: input.determinismChecks.filter((d) => !d.match),
      },
    },
    sharedAssetList: input.sharedIndex.assets.map((a) => ({
      logicalPath: a.logicalPath,
      endpointKind: a.endpointKind,
      kind: a.kind,
      reusePageCount: a.pageIds.length,
      cleanedSha256: a.cleanedSha256,
      strippedImportant: a.strippedImportant,
      removedChromeRules: a.removedChromeRules,
    })),
    pages: input.compiledResults.map((r) => ({
      pageId: r.page.id,
      code: r.page.code,
      endpointKind: r.page.endpoint_kind,
      archetype: r.census.archetype,
      status: r.status,
      defaultView: r.defaultView,
      packageHash: r.packageHash,
      metrics: r.metrics,
      issues: r.issues,
    })),
  };
}
