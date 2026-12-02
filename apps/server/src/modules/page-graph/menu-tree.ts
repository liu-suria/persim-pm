/** Menu tree from page menu paths, and the Markdown / JSON menu blueprint. */
import type { DatabaseSync } from 'node:sqlite';
import type { MenuTreeNode, EndpointMenuTree } from '@persim/shared';
import {
  type PageDbRow,
  type EndpointDbRow,
  type RequirementDbRow
} from './page-graph-types.js';
import { normalizeCanonicalKey } from './link-scan.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { type Snapshot } from '../review/snapshot-content.js';

export function insertIntoMenuTree(
  roots: MenuTreeNode[],
  segments: string[],
  pageEntry: MenuTreeNode['pages'][number]
): void {
  let currentLevel = roots;
  let accumulated = '';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    accumulated = accumulated ? `${accumulated}/${seg}` : seg;
    let node = currentLevel.find(n => n.name === seg);
    if (!node) {
      node = { name: seg, fullPath: accumulated, children: [], pages: [] };
      currentLevel.push(node);
    }
    if (i === segments.length - 1) {
      node.pages.push(pageEntry);
    } else {
      currentLevel = node.children;
    }
  }
}

export function splitMenuPath(rawPath: string): string[] {
  return rawPath
    .split(/[/>｜|]+/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function buildMenuTreeForPages(
  pages: PageDbRow[],
  endpointMap: Map<string, EndpointDbRow>,
  reqMap: Map<string, RequirementDbRow>,
  versionCountByCanonical?: Map<string, number>
): { menuTree: EndpointMenuTree[]; menuPathsByEndpoint: Record<string, string[]> } {
  const byEndpoint = new Map<string, PageDbRow[]>();
  for (const p of pages) {
    const epKey = p.endpoint_id ?? 'unassigned';
    const list = byEndpoint.get(epKey) ?? [];
    list.push(p);
    byEndpoint.set(epKey, list);
  }

  const menuTree: EndpointMenuTree[] = [];
  const menuPathsByEndpoint: Record<string, string[]> = {};

  for (const [epKey, epPages] of byEndpoint.entries()) {
    const ep = epKey !== 'unassigned' ? endpointMap.get(epKey) : undefined;
    const roots: MenuTreeNode[] = [];
    const unassignedPages: MenuTreeNode['pages'] = [];
    const pathSet = new Set<string>();

    const sorted = [...epPages].sort(
      (a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)
    );

    for (const pg of sorted) {
      const req = reqMap.get(pg.requirement_id);
      const canonicalKey =
        pg.canonical_key || normalizeCanonicalKey(pg.code, pg.title, pg.endpoint_id);
      const cleanPath = String(pg.menu_path ?? '').trim();
      const entry: MenuTreeNode['pages'][number] = {
        id: pg.id,
        code: pg.code,
        title: pg.title,
        entryFile: pg.entry_file,
        menuPath: cleanPath,
        canonicalKey,
        requirementId: pg.requirement_id,
        requirementCode: req?.code ?? '',
        ...(versionCountByCanonical ? { versionCount: versionCountByCanonical.get(canonicalKey) ?? 1 } : {})
      };

      const segments = splitMenuPath(cleanPath);
      if (segments.length > 0) {
        pathSet.add(segments.join('/'));
        insertIntoMenuTree(roots, segments, entry);
      } else {
        unassignedPages.push(entry);
      }
    }

    menuPathsByEndpoint[epKey] = Array.from(pathSet).sort((a, b) => a.localeCompare(b));
    menuTree.push({
      endpointId: ep?.id ?? null,
      endpointCode: ep?.code ?? 'unassigned',
      endpointName: ep?.name ?? '未分配终端',
      endpointKind: ep?.kind ?? 'desktop',
      tree: roots,
      unassignedPages
    });
  }

  return { menuTree, menuPathsByEndpoint };
}

export function renderMenuTreeMarkdown(nodes: MenuTreeNode[], depth: number): string[] {
  const lines: string[] = [];
  const indent = '  '.repeat(depth);
  for (const node of nodes) {
    lines.push(`${indent}- **${node.name}** (\`${node.fullPath}\`)`);
    for (const pg of node.pages) {
      const verBadge = pg.versionCount && pg.versionCount > 1 ? ` · ${pg.versionCount} 版迭代` : '';
      lines.push(
        `${indent}  - [ ] \`${pg.code}\` ${pg.title} — \`${pg.entryFile}\` (${pg.requirementCode}${verBadge})`
      );
    }
    if (node.children.length > 0) {
      lines.push(...renderMenuTreeMarkdown(node.children, depth + 1));
    }
  }
  return lines;
}

export function buildMenuBlueprint(
  db: DatabaseSync,
  projectId: string,
  opts?: { allowedRequirementIds?: string[] | null; snapshot?: Snapshot }
) {
  // v2.15: with a snapshot (review readers, or the workbench's published view) the blueprint lists the frozen version.
  const snapshot = opts?.snapshot;
  const project = db
    .prepare('SELECT id, name, slug FROM projects WHERE id = ?')
    .get(projectId) as { id: string; name: string; slug: string } | undefined;

  const endpoints = snapshot ? (snapshot.manifest.catalog?.endpoints ?? []) as unknown as EndpointDbRow[] : db
    .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
    .all(projectId) as unknown as EndpointDbRow[];
  const endpointMap = new Map(endpoints.map(e => [e.id, e]));

  const requirements = snapshot ? snapshotRows(snapshot, 'requirements') as unknown as RequirementDbRow[] : db
    .prepare('SELECT id, code, title, status, updated_at FROM requirements WHERE project_id = ? AND deleted_at IS NULL')
    .all(projectId) as unknown as RequirementDbRow[];
  const reqMap = new Map(requirements.map(r => [r.id, r]));

  const allPages = snapshot
    ? (snapshotRows(snapshot, 'pages') as unknown as PageDbRow[]).slice().sort((a, b) =>
        String(b.updated_at).localeCompare(String(a.updated_at)) || String(b.created_at).localeCompare(String(a.created_at)))
    : db
    .prepare(
      `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file,
              sort_order, menu_path, canonical_key, source_page_id, confirmed_version,
              review_status, created_at, updated_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC, created_at DESC`
    )
    .all(projectId) as unknown as PageDbRow[];

  const allowedReqSet =
    opts?.allowedRequirementIds && Array.isArray(opts.allowedRequirementIds)
      ? new Set(opts.allowedRequirementIds)
      : null;

  const scopedPages = allowedReqSet
    ? allPages.filter(p => allowedReqSet.has(p.requirement_id))
    : allPages;

  // Aggregate latest page per canonical_key
  const latestByCanonical = new Map<string, PageDbRow>();
  const versionCountByCanonical = new Map<string, number>();

  for (const p of scopedPages) {
    const key = p.canonical_key || normalizeCanonicalKey(p.code, p.title, p.endpoint_id);
    versionCountByCanonical.set(key, (versionCountByCanonical.get(key) ?? 0) + 1);
    if (!latestByCanonical.has(key)) {
      latestByCanonical.set(key, p);
    }
  }

  const canonicalPages = Array.from(latestByCanonical.values());
  const { menuTree, menuPathsByEndpoint } = buildMenuTreeForPages(
    canonicalPages,
    endpointMap,
    reqMap,
    versionCountByCanonical
  );

  const mdLines: string[] = [
    `# ${project?.name ?? '项目'} — 菜单与路由蓝图`,
    '',
    `> 共计 ${canonicalPages.length} 个独立页面（按 canonical_key 聚合最新版本），覆盖 ${menuTree.length} 个终端。`,
    ''
  ];

  for (const epGroup of menuTree) {
    mdLines.push(`## ${epGroup.endpointName} (\`${epGroup.endpointKind}\`)`, '');
    if (epGroup.tree.length > 0) {
      mdLines.push(...renderMenuTreeMarkdown(epGroup.tree, 0));
    }
    if (epGroup.unassignedPages.length > 0) {
      mdLines.push('- **未分类 / 独立页面**');
      for (const pg of epGroup.unassignedPages) {
        const verBadge = pg.versionCount && pg.versionCount > 1 ? ` · ${pg.versionCount} 版迭代` : '';
        mdLines.push(
          `  - [ ] \`${pg.code}\` ${pg.title} — \`${pg.entryFile}\` (${pg.requirementCode}${verBadge})`
        );
      }
    }
    mdLines.push('');
  }

  return {
    projectId,
    projectName: project?.name ?? '',
    totalCanonicalPages: canonicalPages.length,
    endpoints: menuTree,
    menuPathsByEndpoint,
    markdown: mdLines.join('\n').trim() + '\n'
  };
}
