/**
 * One-time upgrade step: records a packaged version for every page whose latest finalized version predates
 * page packages (see baselineFinalizeLegacyVersions). Run with `--dry-run` first; take a hot backup before.
 *   node dist/cli/baseline-finalize.js [--dry-run] [--project <id>]
 */
import { openDatabase } from '../db/connection.js';
import { resolveRuntimeConfig } from '../config/env.js';
import { baselineFinalizeLegacyVersions } from '../modules/drafts/baseline-finalize.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const projectAt = args.indexOf('--project');
const projectId = projectAt >= 0 ? args[projectAt + 1] : undefined;

const db = openDatabase(resolveRuntimeConfig().dbPath);
try {
  const report = baselineFinalizeLegacyVersions(db, { projectId, dryRun });
  console.log(JSON.stringify({ dryRun, baselined: report.baselined.length, skipped: report.skipped }, null, 2));
} finally {
  db.close();
}
