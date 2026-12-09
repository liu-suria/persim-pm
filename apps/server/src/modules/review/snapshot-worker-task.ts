import { parseJsonOr } from '../../utils/json.js';
import { resolveActiveProject } from '../../utils/primitives.js';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import type { ChangelogSuggestionsResponse, UnconfirmedReleaseItem } from '@persim/shared';
import { snapshotListDiff } from '../../db/snapshot-summaries.js';
import { nowIso } from '../../utils/ids.js';
import { selectConfirmedRelease } from './confirmed-release.js';
import { prepareReviewContent, RetiredPageDependency } from './snapshot-content.js';
import { diffManifests, endpointStyleHashes, type SnapshotManifest, type SnapshotRow } from './snapshot-manifest.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { CommandError } from '../../utils/command.js';
import { snapshotFile } from '../review-access/snapshot-store.js';
import { resolveSnapshotPackage, snapshotPageMissingFiles } from './snapshot-package.js';

export type SnapshotWorkerInput =
  | { op: 'preflight'; dbPath: string; projectId: string; assetsRootDir: string }
  | { op: 'changelog'; dbPath: string; projectId: string; assetsRootDir: string }
  | {
      op: 'prepare_publish';
      dbPath: string;
      projectId: string;
      assetsRootDir: string;
      activate: boolean;
      acknowledgeUnconfirmed: boolean;
    }
  | {
      op: 'activate_check';
      dbPath: string;
      projectId: string;
      snapId: string;
      assetsRootDir: string;
      acknowledgeUnconfirmed: boolean;
    };

export interface PreparedPublishResult {
  projectSlug: string;
  projectReviewRev: unknown;
  sharedFilesDigest: string;
  requirementCount: number;
  pageCount: number;
  unconfirmed: UnconfirmedReleaseItem[];
  manifestJson: string;
  refsJson: string;
  filesSize: number;
  fullDiff: string;
  listDiff: string;
  diffSummary: ReturnType<typeof diffManifests>;
  newBlobs: Array<{ hash: string; bytes: Uint8Array }>;
}

export interface ActivateCheckResult {
  projectReviewRev: unknown;
  snapshotStatus: string;
  unconfirmed: UnconfirmedReleaseItem[];
  emptyPageCodes: string[];
  invalidAssetPath: string | null;
  /** Pages whose recorded package disagrees with the snapshot's frozen files and no frozen package stands in. */
  inconsistentPackagePageCodes: string[];
}

export interface SnapshotWorkerErrorPayload {
  statusCode: number;
  code?: string;
  message: string;
  unconfirmed?: UnconfirmedReleaseItem[];
  pageCodes?: string[];
}

function emptyFrozenPageCodes(db: DatabaseSync, snapshotId: string, pages: SnapshotManifest['pages']) {
  const read = db.prepare(`SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`);
  return pages
    .filter(page => {
      const row = read.get(snapshotId, 'documents/pages/' + page.id);
      return !row || !Buffer.from(row.bytes as Uint8Array).toString().trim();
    })
    .map(page => page.code);
}

export function executeSnapshotWorkerOp(
  db: DatabaseSync,
  input: SnapshotWorkerInput,
  onProgress?: (pct: number, stage: string) => void
): unknown {
  const project = resolveActiveProject(db, input.projectId);
  if (!project) {
    throw new CommandError(PROJECT_NOT_FOUND, 404);
  }

  if (input.op === 'preflight') {
    onProgress?.(30, '扫描页面与定稿指纹');
    const { unconfirmed } = selectConfirmedRelease(db, project.id, input.assetsRootDir);
    onProgress?.(100, '预检完成');
    return { unconfirmed };
  }

  if (input.op === 'changelog') {
    onProgress?.(20, '读取当前生效快照');
    const activeRow = db
      .prepare(
        `SELECT id, version_label, manifest_json FROM review_snapshots
         WHERE project_id = ? AND status = 'active'
         ORDER BY activated_at DESC, created_at DESC
         LIMIT 1`
      )
      .get(project.id) as Pick<SnapshotRow, 'id' | 'version_label' | 'manifest_json'> | undefined;

    onProgress?.(45, '扫描定稿清单');
    const { manifest: currentManifest, milestones } = selectConfirmedRelease(db, project.id, input.assetsRootDir);
    const endpoints = db.prepare('SELECT id, name FROM endpoints WHERE project_id=?').all(project.id);
    onProgress?.(75, '对比版本差异');
    const { catalog } = prepareReviewContent({ db }, project, currentManifest, milestones, input.assetsRootDir);
    currentManifest.endpointStyleHashes = endpointStyleHashes(catalog);
    const prevManifest = activeRow ? parseJsonOr<SnapshotManifest | null>(activeRow.manifest_json, null) : null;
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
    if (diff.sharedAssetsChanged) lines.push('### 共享资源更新', '- 本次快照的项目共享资源有变更。');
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
      for (const r of diff.removedRequirements) lines.push(`- [${r.code}] ${r.title}`);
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
        lines.push(
          `- [${p.code}] ${p.title}${verTag}${relTag}${p.placementChanges?.length ? '（' + p.placementChanges.join('、') + '）' : ''}`
        );
      }
    }
    if (diff.removedPages.length > 0) {
      lines.push('### 移除页面');
      for (const p of diff.removedPages) lines.push(`- [${p.code}] ${p.title}`);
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

    onProgress?.(100, '完成差异建议');
    return { suggestedTitle, suggestedContent, diff } satisfies ChangelogSuggestionsResponse;
  }

  if (input.op === 'activate_check') {
    const existing = db
      .prepare('SELECT * FROM review_snapshots WHERE id = ? AND project_id = ?')
      .get(input.snapId, project.id) as unknown as SnapshotRow | undefined;
    if (!existing) throw new CommandError('快照不存在', 404);

    const manifest = parseJsonOr<Partial<SnapshotManifest> & { catalog?: unknown; confirmedOnly?: boolean }>(
      existing.manifest_json,
      {}
    );
    let unconfirmed: UnconfirmedReleaseItem[] = [];
    if (existing.status === 'candidate') {
      if (!manifest.confirmedOnly) {
        throw new CommandError('旧候选快照未按定稿冻结，请重新生成快照', 409);
      }
      onProgress?.(40, '核对未定稿改动');
      const checked = selectConfirmedRelease(db, project.id, input.assetsRootDir);
      unconfirmed = checked.unconfirmed;
      if (unconfirmed.length && !input.acknowledgeUnconfirmed) {
        throw Object.assign(new Error('存在未定稿改动，请核对排除清单'), {
          statusCode: 409,
          code: 'unconfirmed_changes',
          unconfirmed,
        });
      }
    }
    if (!manifest.catalog && existing.status !== 'active') {
      throw new CommandError('此旧快照只有清单，未保存完整分屏和资源，无法完整回切', 409);
    }
    let emptyPageCodes: string[] = [];
    let invalidAssetPath: string | null = null;
    let inconsistentPackagePageCodes: string[] = [];
    if (existing.status !== 'active') {
      onProgress?.(75, '校验冻结分屏与资源归属');
      emptyPageCodes = emptyFrozenPageCodes(db, existing.id, manifest.pages ?? []);
      const pageIds = new Set(manifest.pages?.map(p => p.id));
      const files = db
        .prepare("SELECT path FROM review_snapshot_files WHERE snapshot_id=? AND path LIKE 'assets/pages/%'")
        .iterate(existing.id);
      for (const file of files) {
        const path = String(file.path);
        if (!pageIds.has(path.split('/')[2])) {
          invalidAssetPath = path;
          break;
        }
      }
      // A page item naming a package (possibly a draft head an earlier build recorded) goes live only if
      // resolveSnapshotPackage finds the package its confirmed version froze (that version's recorded package,
      // or for a version without one the package checked against the frozen files); rendering resolves the
      // same package. Otherwise the frozen document alone cannot stand in for a v2 page.
      inconsistentPackagePageCodes = (manifest.pages ?? [])
        .filter(page => {
          // A page item without a package id still renders the package its confirmed version recorded, so it
          // is checked as well; one that resolves to none and names none renders its legacy frozen files.
          if (!page.packageId && !page.confirmedVersion) return false;
          const mainHtml = snapshotFile(db, existing.id, 'documents/pages/' + page.id)?.toString() ?? '';
          const resolved = resolveSnapshotPackage(db, { projectId: project.id, snapshotId: existing.id, page, mainHtml });
          if (resolved.recordedRejected && !resolved.packageId) return true;
          // What this snapshot renders from must hold every local file its document links (checked on the
          // snapshot's own package or frozen files, not on today's precheck, which an acknowledgement skips).
          return snapshotPageMissingFiles(db, { snapshotId: existing.id, page, mainHtml, resolved }).length > 0;
        })
        .map(page => page.code);
    }
    onProgress?.(100, '激活前校验完成');
    return {
      projectReviewRev: project.review_rev,
      snapshotStatus: existing.status,
      unconfirmed,
      emptyPageCodes,
      invalidAssetPath,
      inconsistentPackagePageCodes,
    } satisfies ActivateCheckResult;
  }

  // op === 'prepare_publish'
  onProgress?.(15, '读取生效快照与定稿清单');
  const prevActive = db
    .prepare(
      `SELECT id, version_label, manifest_json FROM review_snapshots
       WHERE project_id = ? AND status = 'active'
       ORDER BY activated_at DESC, created_at DESC
       LIMIT 1`
    )
    .get(project.id) as Pick<SnapshotRow, 'id' | 'version_label' | 'manifest_json'> | undefined;

  const { manifest: currentManifest, milestones, unconfirmed } = selectConfirmedRelease(db, project.id, input.assetsRootDir);
  if (unconfirmed.length && !input.acknowledgeUnconfirmed) {
    throw Object.assign(new Error('存在未定稿改动，请核对排除清单'), {
      statusCode: 409,
      code: 'unconfirmed_changes',
      unconfirmed,
    });
  }
  if (unconfirmed.some(item => item.reason === 'milestone_missing' || item.reason === 'package_unavailable')) {
    throw Object.assign(new Error('无法还原定稿，请重新核对并定稿'), {
      statusCode: 409,
      code: 'milestone_unavailable',
      unconfirmed,
    });
  }

  const prevManifest = prevActive ? parseJsonOr<SnapshotManifest | null>(prevActive.manifest_json, null) : null;
  const newBlobsMap = new Map<string, Buffer>();

  onProgress?.(45, '打包页面分屏、共享资源与依赖校验');
  const { catalog, files, emptyPageCodes, sharedPaths, verifySharedFiles } = prepareReviewContent(
    { db },
    project,
    currentManifest,
    milestones,
    input.assetsRootDir,
    undefined,
    newBlobsMap
  );

  if (input.activate && emptyPageCodes.length) {
    throw Object.assign(new Error('页面主入口为空：' + emptyPageCodes.join('、')), {
      statusCode: 409,
      code: 'empty_release_pages',
      pageCodes: emptyPageCodes,
    });
  }

  onProgress?.(75, '生成版本差异与一致性复核');
  currentManifest.endpointStyleHashes = endpointStyleHashes(catalog);
  const manifestJson = JSON.stringify({ ...currentManifest, confirmedOnly: true, catalog, sharedPaths });
  const refsJson = JSON.stringify(Object.fromEntries(files));
  const diffSummary = diffManifests(
    currentManifest,
    prevManifest,
    prevActive ? { id: prevActive.id, versionLabel: prevActive.version_label } : null
  );
  const fullDiff = JSON.stringify({ ...diffSummary, excludedUnconfirmed: unconfirmed });
  const listDiff = JSON.stringify({ ...snapshotListDiff({ ...diffSummary }), excludedUnconfirmed: unconfirmed });

  if (db.prepare('SELECT review_rev FROM projects WHERE id=?').get(project.id)?.review_rev !== project.review_rev) {
    throw new CommandError('冻结期间项目已变更，请重新生成快照', 409);
  }
  const verified = selectConfirmedRelease(db, project.id, input.assetsRootDir);
  if (JSON.stringify(verified.unconfirmed) !== JSON.stringify(unconfirmed)) {
    throw Object.assign(new Error('冻结期间草稿已变化，请核对排除清单'), {
      statusCode: 409,
      code: 'unconfirmed_changes',
      unconfirmed: verified.unconfirmed,
    });
  }
  verifySharedFiles();

  onProgress?.(92, '准备原子写入数据库');
  // Allocate tightly sized ArrayBuffers so postMessage transferList moves ownership with zero copy.
  const newBlobs = [...newBlobsMap.entries()].map(([hash, buf]) => {
    const copy = new Uint8Array(buf.byteLength);
    copy.set(buf);
    return { hash, bytes: copy };
  });

  return {
    projectSlug: project.slug,
    projectReviewRev: project.review_rev,
    sharedFilesDigest: currentManifest.sharedAssetHash ?? '',
    requirementCount: currentManifest.requirements.length,
    pageCount: currentManifest.pages.length,
    unconfirmed,
    manifestJson,
    refsJson,
    filesSize: files.size,
    fullDiff,
    listDiff,
    diffSummary,
    newBlobs,
  } satisfies PreparedPublishResult;
}

export function serializeWorkerError(err: unknown): SnapshotWorkerErrorPayload {
  if (err instanceof RetiredPageDependency) {
    return { statusCode: 409, code: 'retired_page_dependency', message: err.message };
  }
  if (err instanceof Error) {
    const e = err as Error & {
      statusCode?: number;
      code?: string;
      unconfirmed?: UnconfirmedReleaseItem[];
      pageCodes?: string[];
    };
    return {
      statusCode: typeof e.statusCode === 'number' ? e.statusCode : 500,
      code: e.code,
      message: e.message,
      unconfirmed: e.unconfirmed,
      pageCodes: e.pageCodes,
    };
  }
  return { statusCode: 500, message: String(err) };
}

// Entrypoint when spawned via node:worker_threads
if (parentPort && workerData && typeof workerData === 'object' && 'op' in workerData) {
  const input = workerData as SnapshotWorkerInput;
  const db = new DatabaseSync(input.dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    const data = executeSnapshotWorkerOp(db, input, (pct, stage) => {
      parentPort?.postMessage({ type: 'progress', pct, stage });
    });
    const transferList: ArrayBuffer[] = [];
    if (input.op === 'prepare_publish' && data && typeof data === 'object' && 'newBlobs' in data) {
      for (const blob of (data as PreparedPublishResult).newBlobs) {
        if (blob.bytes.byteLength > 0 && blob.bytes.buffer instanceof ArrayBuffer) {
          transferList.push(blob.bytes.buffer);
        }
      }
    }
    parentPort.postMessage({ type: 'result', data }, transferList);
  } catch (err) {
    parentPort.postMessage({ type: 'error', error: serializeWorkerError(err) });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}
