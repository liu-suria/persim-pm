/** Project page graph, page lineage / impact, and work-order page context. */
import type { DatabaseSync } from 'node:sqlite';
import type { PageGraphBrokenLink, PageGraphEdge, PageGraphNode, PageLinkKind, PageLinkSource } from '@persim/shared';
import type { PageDbRow, EndpointDbRow, RequirementDbRow, PageLinkDbRow } from './page-graph-types.js';
import { normalizeCanonicalKey, loadUnsyncedHtmlEdges, resolveTargetPage, scanExtractedEdges } from './link-scan.js';
import type { PageSourceReader } from './page-scripts.js';
import { crossEndpoint } from './page-endpoint.js';
import { reviewLinkRows, reviewFlowRows, visibleFlowRules, visiblePageLink } from './review-relations.js';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { type Snapshot } from '../review/snapshot-content.js';
import { buildMenuTreeForPages } from './menu-tree.js';

interface FlowTransitionSource {
  id: string;
  requirementId: string;
  updatedAt: string;
  nodes: Array<{
    id: string;
    pageId: string;
    parentNodeId: string | null;
    triggerLabel: string;
    targetFlowId: string | null;
  }>;
}

function loadFlowTransitionLinks(
  db: DatabaseSync,
  projectId: string,
  pageById: ReadonlyMap<string, PageDbRow>,
  existingPagePairs: Set<string>,
  snapshot?: Snapshot
): PageLinkDbRow[] {
  const flows: FlowTransitionSource[] = [];
  if (snapshot) {
    const frozenFlows = snapshot.manifest.catalog?.storyboard?.requirementFlows ?? [];
    for (const f of frozenFlows) {
      flows.push({
        id: f.id,
        requirementId: f.requirementId,
        updatedAt: f.updatedAt ?? '',
        nodes: (f.nodes ?? [])
          .filter((n): n is typeof n & { pageId: string } => typeof n.pageId === 'string' && n.pageId.length > 0)
          .map(n => ({
            id: n.id,
            pageId: n.pageId,
            parentNodeId: n.parentNodeId ?? null,
            triggerLabel: n.triggerLabel ?? '',
            targetFlowId: n.targetFlowId ?? null
          }))
      });
    }
  } else {
    const rows = db.prepare(
      `SELECT f.id AS flow_id, f.requirement_id, f.updated_at AS flow_updated_at,
              n.id AS node_id, n.page_id, n.parent_node_id, n.trigger_label, n.target_flow_id
       FROM requirement_flow_nodes n
       JOIN requirement_flows f ON f.id = n.flow_id
       JOIN requirements r ON r.id = f.requirement_id AND r.deleted_at IS NULL
       WHERE f.project_id = ? AND n.page_id IS NOT NULL
       ORDER BY f.sort_order ASC, f.created_at ASC, n.sort_order ASC, n.created_at ASC, n.id ASC`
    ).all(projectId) as Array<{
      flow_id: string;
      requirement_id: string;
      flow_updated_at: string;
      node_id: string;
      page_id: string;
      parent_node_id: string | null;
      trigger_label: string;
      target_flow_id: string | null;
    }>;
    const byFlow = new Map<string, FlowTransitionSource>();
    for (const row of rows) {
      let entry = byFlow.get(row.flow_id);
      if (!entry) {
        entry = {
          id: row.flow_id,
          requirementId: row.requirement_id,
          updatedAt: row.flow_updated_at ?? '',
          nodes: []
        };
        byFlow.set(row.flow_id, entry);
        flows.push(entry);
      }
      entry.nodes.push({
        id: row.node_id,
        pageId: row.page_id,
        parentNodeId: row.parent_node_id ?? null,
        triggerLabel: row.trigger_label ?? '',
        targetFlowId: row.target_flow_id ?? null
      });
    }
  }

  const firstMainPageByFlow = new Map<string, string>();
  for (const flow of flows) {
    const firstMain = flow.nodes.find(n => !n.parentNodeId);
    if (firstMain) firstMainPageByFlow.set(flow.id, firstMain.pageId);
  }

  const flowLinks: PageLinkDbRow[] = [];
  for (const flow of flows) {
    const nodeById = new Map(flow.nodes.map(n => [n.id, n]));
    const mainNodes = flow.nodes.filter(n => !n.parentNodeId);
    const branchNodes = flow.nodes.filter(n => Boolean(n.parentNodeId));
    let idx = 0;

    const pushEdge = (sourcePageId: string, targetPageId: string, triggerLabel: string) => {
      if (!sourcePageId || !targetPageId || sourcePageId === targetPageId) return;
      const srcPage = pageById.get(sourcePageId);
      const tgtPage = pageById.get(targetPageId);
      if (!srcPage || !tgtPage) return;
      const pairKey = `${sourcePageId}>${targetPageId}`;
      if (existingPagePairs.has(pairKey)) return;
      existingPagePairs.add(pairKey);
      flowLinks.push({
        id: `flow_${flow.id}_${idx++}`,
        project_id: projectId,
        source_page_id: sourcePageId,
        target_page_id: targetPageId,
        target_canonical_key: tgtPage.canonical_key || normalizeCanonicalKey(tgtPage.code, tgtPage.title, tgtPage.endpoint_id),
        target_code: tgtPage.code,
        trigger_label: triggerLabel.trim(),
        link_type: crossEndpoint(srcPage, tgtPage) ? 'cross_end' : 'same_end',
        origin: 'flow_rule',
        params_note: '',
        requirement_id: flow.requirementId,
        created_at: flow.updatedAt,
        updated_at: flow.updatedAt
      });
    };

    for (let i = 0; i < mainNodes.length - 1; i++) {
      pushEdge(mainNodes[i]!.pageId, mainNodes[i + 1]!.pageId, mainNodes[i + 1]!.triggerLabel);
    }
    for (const branch of branchNodes) {
      const parent = branch.parentNodeId ? nodeById.get(branch.parentNodeId) : undefined;
      if (parent) {
        pushEdge(parent.pageId, branch.pageId, branch.triggerLabel);
      }
    }
    for (const node of flow.nodes) {
      if (node.targetFlowId) {
        const targetFirstPageId = firstMainPageByFlow.get(node.targetFlowId);
        if (targetFirstPageId) {
          pushEdge(node.pageId, targetFirstPageId, node.triggerLabel);
        }
      }
    }
  }

  return flowLinks;
}

function readVisibleGraph(
  db: DatabaseSync,
  projectId: string,
  scope: Set<string> | null,
  snapshot?: Snapshot,
  readSources?: PageSourceReader
) {
  const endpoints = snapshot ? (snapshot.manifest.catalog?.endpoints ?? []) as unknown as EndpointDbRow[] : db
    .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
    .all(projectId) as unknown as EndpointDbRow[];
  const endpointMap = new Map(endpoints.map(e => [e.id, e]));

  const requirements = snapshot ? snapshotRows(snapshot, 'requirements') as unknown as RequirementDbRow[] : db
    .prepare('SELECT id, code, title, status, updated_at FROM requirements WHERE project_id = ? AND deleted_at IS NULL')
    .all(projectId) as unknown as RequirementDbRow[];
  const reqMap = new Map(requirements.map(r => [r.id, r]));

  const allPages = snapshot ? snapshotRows(snapshot, 'pages') as unknown as PageDbRow[] : db
    .prepare(
      `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file,
              sort_order, menu_path, canonical_key, source_page_id, confirmed_version,
              review_status, created_at, updated_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(projectId) as unknown as PageDbRow[];

  const pages = scope ? allPages.filter(p => scope.has(p.requirement_id)) : allPages;
  const authorizedIds = new Set(pages.map(p => p.id));
  const ruleIds = new Set(visibleFlowRules(reviewFlowRows(db, projectId, snapshot), authorizedIds, scope).map(r => r.id));
  // v2.15: a link saved before its target page existed keeps a null target; resolve it now (as the former
  // flow-map scan did on every read) so it is not reported as a dead link. Rules:
  //  - only links of the version being read: live links for drafts, links frozen with the snapshot for a published
  //    version (an old snapshot without frozen links reads live rows; those keep their saved target);
  //  - the same matching as when the link was saved: manual links by page code, scanned links by the scanner's rule;
  //  - cross-endpoint matches stay unresolved.
  const pageById = new Map(allPages.map(p => [p.id, p]));
  const linksBelongToVersion = !snapshot || Boolean(snapshot.manifest.catalog?.pageLinks);
  // v2.17: without a published version, a reader limited to confirmed content does not get the links the scanner
  // stored from unconfirmed drafts; those pages' markup links come from their latest milestone instead (below).
  // Hand-made links stay, as before.
  const confirmedOnlyLive = !snapshot && Boolean(readSources?.confirmedOnly);
  const storedRows = reviewLinkRows(db, projectId, snapshot)
    .filter(link => !confirmedOnlyLive || link.origin !== 'auto_scan');
  const storedLinks = storedRows.map(link => {
    if (!linksBelongToVersion || link.target_page_id || !link.target_code) return link;
    const source = pageById.get(link.source_page_id);
    if (!source) return link;
    const needle = link.target_code.trim().toLowerCase();
    const target = link.origin === 'manual'
      ? allPages
          .filter(p => p.id !== source.id && p.code.trim().toLowerCase() === needle)
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] ?? null
      : resolveTargetPage(link.target_code, source, allPages);
    if (!target || crossEndpoint(source, target)) return link;
    return { ...link, target_page_id: target.id };
  });
  const pagesWithStoredLinks = new Set(storedLinks.map(l => l.source_page_id));
  const pagesNeedingFallback = pages.filter(p => !pagesWithStoredLinks.has(p.id));
  // v2.17: markup links of a published version come only from what was frozen with it (never from the
  // working drafts written after publishing); a reader limited to confirmed content skips drafts too.
  const fallbackLinks = snapshot
    ? snapshot.manifest.catalog?.fallbackLinks ?? []
    : readSources?.confirmedOnly
    ? []
    : loadUnsyncedHtmlEdges(db, projectId, pagesNeedingFallback, allPages);
  // v2.17: a page with no saved links and no working draft (its markup lives only in the entry HTML on disk
  // or in a milestone — or, for a published version, only in the frozen page document) is scanned too.
  const pagesWithFallback = new Set(fallbackLinks.map(l => l.source_page_id));
  const pagesWithDraft = snapshot || readSources?.confirmedOnly ? new Set<string>() : new Set((db.prepare(
    `SELECT entity_id FROM working_drafts
     WHERE project_id = ? AND entity_type = 'page_html' AND slot = 'current' AND length(content) > 0
     UNION
     SELECT page_id AS entity_id FROM page_heads WHERE project_id = ?`
  ).all(projectId, projectId) as Array<{ entity_id: string }>).map(r => r.entity_id));
  const storedKeys = new Set(storedLinks.map(l => `${l.source_page_id}>${l.target_code.toLowerCase()}`));
  const entryLinks = readSources
    ? (confirmedOnlyLive ? pages : pagesNeedingFallback).flatMap(page => {
        if (pagesWithFallback.has(page.id) || pagesWithDraft.has(page.id)) return [];
        const entry = readSources.entryLinks(page);
        if (!entry || entry.links.length === 0) return [];
        return scanExtractedEdges(projectId, page, entry.links, allPages, `entry_${page.id}_`, entry.updatedAt)
          .filter(l => !storedKeys.has(`${l.source_page_id}>${l.target_code.toLowerCase()}`));
      })
    : [];
  // v2.15: links that only appear in a page's app.js (the former flow-map scan) join the graph,
  // unless the same source → target is already known from the HTML or a manual link.
  const knownTargets = new Set([...storedLinks, ...fallbackLinks, ...entryLinks].map(l => `${l.source_page_id}>${l.target_code.toLowerCase()}`));
  const scriptLinks = readSources
    ? pages.flatMap(page => {
        const extracted = readSources.scriptLinks(page);
        if (extracted.length === 0) return [];
        return scanExtractedEdges(projectId, page, extracted, allPages, `js_${page.id}_`, page.updated_at)
          .filter(l => !knownTargets.has(`${l.source_page_id}>${l.target_code.toLowerCase()}`));
      })
    : [];
  const baseLinks = [...storedLinks, ...fallbackLinks, ...entryLinks, ...scriptLinks];
  const existingPagePairs = new Set(
    baseLinks.filter(l => l.target_page_id).map(l => `${l.source_page_id}>${l.target_page_id}`)
  );
  const flowLinks = loadFlowTransitionLinks(db, projectId, pageById, existingPagePairs, snapshot);
  const combinedLinks = [...baseLinks, ...flowLinks].filter(l => visiblePageLink(l, authorizedIds, scope, ruleIds));

  return { pages, authorizedIds, reqMap, endpointMap, links: combinedLinks };
}

export function buildProjectPageGraph(
  db: DatabaseSync,
  projectId: string,
  opts?: {
    snapshot?: Snapshot;
    allowedRequirementIds?: string[] | null;
    endpointId?: string;
    requirementId?: string;
    readSources?: PageSourceReader;
  }
) {
  const { pages: allPages, authorizedIds, reqMap, endpointMap, links: combinedLinks } = readVisibleGraph(
    db, projectId, opts?.allowedRequirementIds ? new Set(opts.allowedRequirementIds) : null, opts?.snapshot, opts?.readSources
  );
  const allPageById = new Map(allPages.map(p => [p.id, p]));
  const visiblePages = allPages.filter(p =>
    (!opts?.endpointId || p.endpoint_id === opts.endpointId) &&
    (!opts?.requirementId || p.requirement_id === opts.requirementId));
  const visiblePageIds = new Set(visiblePages.map(p => p.id));

  const inDegreeMap = new Map<string, number>();
  const outDegreeMap = new Map<string, number>();
  for (const p of visiblePages) {
    inDegreeMap.set(p.id, 0);
    outDegreeMap.set(p.id, 0);
  }

  const edges: PageGraphEdge[] = [];
  const brokenLinks: PageGraphBrokenLink[] = [];

  for (const link of combinedLinks) {
    if (!visiblePageIds.has(link.source_page_id)) continue;

    const targetExistsInProject = Boolean(link.target_page_id && allPageById.has(link.target_page_id));
    const targetVisible = Boolean(link.target_page_id && visiblePageIds.has(link.target_page_id));
    const broken = !targetExistsInProject;

    outDegreeMap.set(link.source_page_id, (outDegreeMap.get(link.source_page_id) ?? 0) + 1);
    if (targetVisible && link.target_page_id) {
      inDegreeMap.set(link.target_page_id, (inDegreeMap.get(link.target_page_id) ?? 0) + 1);
    }

    edges.push({
      id: link.id,
      sourcePageId: link.source_page_id,
      targetPageId: link.target_page_id,
      targetCanonicalKey: link.target_canonical_key,
      targetCode: link.target_code,
      triggerLabel: link.trigger_label,
      linkType: link.link_type,
      origin: link.origin,
      paramsNote: link.params_note,
      broken,
      ...(targetExistsInProject && !targetVisible ? { externalTarget: true } : {})
    });

    if (broken) {
      const src = allPageById.get(link.source_page_id);
      brokenLinks.push({
        edgeId: link.id,
        sourcePageId: link.source_page_id,
        sourceCode: src?.code ?? '',
        targetCode: link.target_code,
        triggerLabel: link.trigger_label
      });
    }
  }

  // 每个需求的页面数（按全项目统计，不受当前筛选影响），用于“需求唯一页不算死胡同”。
  const pageCountByRequirement = new Map<string, number>();
  for (const p of allPages) {
    pageCountByRequirement.set(p.requirement_id, (pageCountByRequirement.get(p.requirement_id) ?? 0) + 1);
  }

  const nodes: PageGraphNode[] = visiblePages.map(p => {
    const ep = p.endpoint_id ? endpointMap.get(p.endpoint_id) : undefined;
    const req = reqMap.get(p.requirement_id);
    const inDegree = inDegreeMap.get(p.id) ?? 0;
    const outDegree = outDegreeMap.get(p.id) ?? 0;
    const endpointKind = ep?.kind ?? 'desktop';
    // 桌面后台按 menuPath 组织、不维护跳转链接：不做孤岛/死胡同巡检，改为检查是否已归档到菜单。
    const healthMode: PageGraphNode['healthMode'] = endpointKind === 'desktop' ? 'menu' : 'links';
    const menuPath = (p.menu_path ?? '').trim();
    const isOnlyPageOfRequirement = (pageCountByRequirement.get(p.requirement_id) ?? 0) <= 1;
    return {
      id: p.id,
      projectId: p.project_id,
      requirementId: p.requirement_id,
      requirementCode: req?.code ?? '',
      requirementTitle: req?.title ?? '',
      endpointId: p.endpoint_id,
      endpointCode: ep?.code ?? '',
      endpointName: ep?.name ?? '未分配终端',
      endpointKind,
      code: p.code,
      title: p.title,
      entryFile: p.entry_file,
      menuPath: p.menu_path ?? '',
      canonicalKey: p.canonical_key || normalizeCanonicalKey(p.code, p.title, p.endpoint_id),
      sourcePageId: p.source_page_id && authorizedIds.has(p.source_page_id) ? p.source_page_id : null,
      confirmedVersion: Number(p.confirmed_version ?? 0),
      reviewStatus: p.review_status ?? 'ready',
      updatedAt: p.updated_at,
      inDegree,
      outDegree,
      healthMode,
      isOrphan: healthMode === 'links' && inDegree === 0,
      isDeadEnd: healthMode === 'links' && outDegree === 0 && !isOnlyPageOfRequirement,
      isUnfiled: healthMode === 'menu' && menuPath === ''
    };
  });

  const orphanPageIds = nodes.filter(n => n.isOrphan).map(n => n.id);
  const deadEndPageIds = nodes.filter(n => n.isDeadEnd).map(n => n.id);
  const unfiledPageIds = nodes.filter(n => n.isUnfiled).map(n => n.id);

  const { menuTree, menuPathsByEndpoint } = buildMenuTreeForPages(
    visiblePages,
    endpointMap,
    reqMap
  );

  // v2.17: the endpoints and requirements of the version being read (drafts or the published snapshot),
  // so the workbench's filters and column names match what is on screen instead of the current drafts.
  const scopeIds = opts?.allowedRequirementIds ? new Set(opts.allowedRequirementIds) : null;
  const versionEndpoints = Array.from(endpointMap.values()).map(ep => ({
    id: ep.id, code: ep.code ?? '', name: ep.name ?? '', kind: ep.kind ?? 'desktop', brandColor: ep.brand_color ?? ''
  }));
  const versionRequirements = Array.from(reqMap.values())
    .filter(r => !scopeIds || scopeIds.has(r.id))
    .map(r => ({ id: r.id, code: r.code ?? '', title: r.title ?? '' }))
    .sort((a, b) => a.code.localeCompare(b.code, 'zh-CN', { numeric: true }));

  return {
    nodes,
    edges,
    versionEndpoints,
    versionRequirements,
    health: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      orphanCount: orphanPageIds.length,
      deadEndCount: deadEndPageIds.length,
      unfiledCount: unfiledPageIds.length,
      brokenCount: brokenLinks.length,
      orphanPageIds,
      deadEndPageIds,
      unfiledPageIds,
      brokenLinks
    },
    menuTree,
    menuPathsByEndpoint
  };
}

export function getPageLineageAndImpact(
  db: DatabaseSync,
  projectId: string,
  pageId: string,
  scope: Set<string> | null = null,
  snapshot?: Snapshot,
  readSources?: PageSourceReader
) {
  const { pages: allPages, reqMap, endpointMap, links: allLinks } = readVisibleGraph(db, projectId, scope, snapshot, readSources);
  const pageMap = new Map(allPages.map(p => [p.id, p]));
  const page = pageMap.get(pageId);
  if (!page) return null;

  const effectiveCanonicalKey =
    page.canonical_key || normalizeCanonicalKey(page.code, page.title, page.endpoint_id);

  // Collect connected lineage component: same canonical_key + source_page_id ancestors & descendants
  const lineageIds = new Set<string>([page.id]);
  for (const p of allPages) {
    const pKey = p.canonical_key || normalizeCanonicalKey(p.code, p.title, p.endpoint_id);
    if (pKey && pKey === effectiveCanonicalKey) {
      lineageIds.add(p.id);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const p of allPages) {
      if (lineageIds.has(p.id) && p.source_page_id && pageMap.has(p.source_page_id) && !lineageIds.has(p.source_page_id)) {
        lineageIds.add(p.source_page_id);
        changed = true;
      }
      if (p.source_page_id && lineageIds.has(p.source_page_id) && !lineageIds.has(p.id)) {
        lineageIds.add(p.id);
        changed = true;
      }
    }
  }

  const formatPageSummary = (p: PageDbRow) => {
    const req = reqMap.get(p.requirement_id);
    const ep = p.endpoint_id ? endpointMap.get(p.endpoint_id) : undefined;
    return {
      id: p.id,
      code: p.code,
      title: p.title,
      entryFile: p.entry_file,
      menuPath: p.menu_path ?? '',
      canonicalKey: p.canonical_key || normalizeCanonicalKey(p.code, p.title, p.endpoint_id),
      sourcePageId: p.source_page_id && pageMap.has(p.source_page_id) ? p.source_page_id : null,
      requirementId: p.requirement_id,
      requirementCode: req?.code ?? '',
      requirementTitle: req?.title ?? '',
      requirementStatus: req?.status ?? 'draft',
      endpointId: p.endpoint_id,
      endpointName: ep?.name ?? '未分配终端',
      endpointKind: ep?.kind ?? 'desktop',
      confirmedVersion: Number(p.confirmed_version ?? 0),
      reviewStatus: p.review_status ?? 'ready',
      createdAt: p.created_at || p.updated_at || '',
      updatedAt: p.updated_at,
      isCurrent: p.id === page.id
    };
  };

  const lineageVersions = Array.from(lineageIds)
    .map(id => pageMap.get(id)!)
    .sort((a, b) => (a.created_at || a.updated_at || '').localeCompare(b.created_at || b.updated_at || '') ||
      (a.updated_at || '').localeCompare(b.updated_at || '') || a.id.localeCompare(b.id))
    .map(formatPageSummary);

  const rawCanonicalKey = String(page.canonical_key ?? '').trim();
  const siblingPageIds = new Set<string>([page.id]);
  if (rawCanonicalKey) {
    for (const p of allPages) {
      if (String(p.canonical_key ?? '').trim() === rawCanonicalKey) {
        siblingPageIds.add(p.id);
      }
    }
  }

  const directUpstreamLinks = allLinks.filter(
    l =>
      l.source_page_id !== page.id &&
      (l.target_page_id === page.id ||
        (!l.target_page_id && l.target_canonical_key === effectiveCanonicalKey))
  );
  const siblingUpstreamLinks = rawCanonicalKey
    ? allLinks.filter(
        l =>
          !siblingPageIds.has(l.source_page_id) &&
          ((l.target_page_id !== null &&
            l.target_page_id !== page.id &&
            siblingPageIds.has(l.target_page_id)) ||
            (!l.target_page_id && l.target_canonical_key === rawCanonicalKey))
      )
    : [];

  const seenUpstream = new Set<string>();
  const upstream: Array<{
    id: string;
    linkId: string;
    sourcePageId: string;
    targetPageId: string | null;
    sourceCode: string;
    sourceTitle: string;
    targetCode: string;
    targetTitle: string;
    sourceEndpointId: string | null;
    sourceEndpointName: string;
    sourceRequirementId: string;
    sourceRequirementCode: string;
    triggerLabel: string;
    linkType: PageLinkKind;
    origin: PageLinkSource;
    paramsNote: string;
    requirementId: string | null;
  }> = [];

  for (const l of [...directUpstreamLinks, ...siblingUpstreamLinks]) {
    const src = pageMap.get(l.source_page_id);
    const tgt = l.target_page_id ? pageMap.get(l.target_page_id) : page;
    const srcCanonical = src
      ? String(src.canonical_key ?? '').trim() ||
        normalizeCanonicalKey(src.code, src.title, src.endpoint_id)
      : l.source_page_id;
    const dedupeKey = `${srcCanonical.toLowerCase()}::${l.link_type}::${String(l.trigger_label ?? '').trim().toLowerCase()}`;
    if (seenUpstream.has(dedupeKey)) continue;
    seenUpstream.add(dedupeKey);

    const srcEp = src?.endpoint_id ? endpointMap.get(src.endpoint_id) : undefined;
    const srcReq = src ? reqMap.get(src.requirement_id) : undefined;
    upstream.push({
      id: l.id,
      linkId: l.id,
      sourcePageId: l.source_page_id,
      targetPageId: l.target_page_id ?? page.id,
      sourceCode: src?.code ?? '',
      sourceTitle: src?.title ?? '',
      targetCode: tgt?.code ?? (l.target_code || page.code),
      targetTitle: tgt?.title ?? page.title,
      sourceEndpointId: src?.endpoint_id ?? null,
      sourceEndpointName: srcEp?.name ?? '未分配终端',
      sourceRequirementId: src?.requirement_id ?? '',
      sourceRequirementCode: srcReq?.code ?? '',
      triggerLabel: l.trigger_label,
      linkType: l.link_type,
      origin: l.origin,
      paramsNote: l.params_note,
      requirementId: l.requirement_id ?? null
    });
  }

  const directDownstreamLinks = allLinks.filter(
    l => l.source_page_id === page.id && l.target_page_id !== page.id
  );
  const siblingDownstreamLinks = rawCanonicalKey
    ? allLinks.filter(
        l =>
          l.source_page_id !== page.id &&
          siblingPageIds.has(l.source_page_id) &&
          (!l.target_page_id || !siblingPageIds.has(l.target_page_id))
      )
    : [];

  const seenDownstream = new Set<string>();
  const downstream: Array<{
    id: string;
    linkId: string;
    sourcePageId: string;
    targetPageId: string | null;
    sourceCode: string;
    sourceTitle: string;
    targetCode: string;
    targetTitle: string;
    targetEndpointId: string | null;
    targetEndpointName: string;
    targetRequirementId: string;
    targetRequirementCode: string;
    triggerLabel: string;
    linkType: PageLinkKind;
    origin: PageLinkSource;
    paramsNote: string;
    requirementId: string | null;
    broken: boolean;
  }> = [];

  for (const l of [...directDownstreamLinks, ...siblingDownstreamLinks]) {
    const src = pageMap.get(l.source_page_id) ?? page;
    const tgt = l.target_page_id ? pageMap.get(l.target_page_id) : undefined;
    const tgtCanonical = tgt
      ? String(tgt.canonical_key ?? '').trim() ||
        normalizeCanonicalKey(tgt.code, tgt.title, tgt.endpoint_id)
      : String(l.target_canonical_key ?? '').trim() ||
        String(l.target_code ?? '').trim().toLowerCase();
    const dedupeKey = `${tgtCanonical.toLowerCase()}::${l.link_type}::${String(l.trigger_label ?? '').trim().toLowerCase()}`;
    if (seenDownstream.has(dedupeKey)) continue;
    seenDownstream.add(dedupeKey);

    const tgtEp = tgt?.endpoint_id ? endpointMap.get(tgt.endpoint_id) : undefined;
    const tgtReq = tgt ? reqMap.get(tgt.requirement_id) : undefined;
    downstream.push({
      id: l.id,
      linkId: l.id,
      sourcePageId: l.source_page_id,
      targetPageId: l.target_page_id,
      sourceCode: src.code,
      sourceTitle: src.title,
      targetCode: tgt?.code ?? l.target_code,
      targetTitle: tgt?.title ?? '',
      targetEndpointId: tgt?.endpoint_id ?? null,
      targetEndpointName: tgtEp?.name ?? (tgt ? '未分配终端' : ''),
      targetRequirementId: tgt?.requirement_id ?? '',
      targetRequirementCode: tgtReq?.code ?? '',
      triggerLabel: l.trigger_label,
      linkType: l.link_type,
      origin: l.origin,
      paramsNote: l.params_note,
      requirementId: l.requirement_id ?? null,
      broken: !tgt
    });
  }

  const crossEndLinks = [
    ...upstream
      .filter(
        u =>
          u.linkType === 'cross_end' ||
          (u.sourceEndpointId && page.endpoint_id && u.sourceEndpointId !== page.endpoint_id)
      )
      .map(u => ({ direction: 'upstream' as const, ...u })),
    ...downstream
      .filter(
        d =>
          d.linkType === 'cross_end' ||
          (d.targetEndpointId && page.endpoint_id && d.targetEndpointId !== page.endpoint_id)
      )
      .map(d => ({ direction: 'downstream' as const, ...d }))
  ];

  return {
    page: formatPageSummary(page),
    lineageVersions,
    upstream,
    downstream,
    crossEndLinks
  };
}

export function getWorkOrderPageGraphContext(
  db: DatabaseSync,
  projectId: string,
  pageIds: string[],
  allowed?: ReadonlySet<string> | null
): {
  menuPathsByEndpoint: Record<string, string[]>;
  upstream: Array<{
    sourceCode: string;
    sourceTitle: string;
    sourceEndpoint: string;
    targetCode: string;
    triggerLabel: string;
    linkType: string;
  }>;
  downstream: Array<{
    sourceCode: string;
    targetCode: string;
    targetTitle: string;
    targetEndpoint: string;
    triggerLabel: string;
    linkType: string;
    broken: boolean;
  }>;
} {
  const endpoints = db
    .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE project_id = ?')
    .all(projectId) as unknown as EndpointDbRow[];
  const endpointMap = new Map(endpoints.map(e => [e.id, e]));

  const allPages = (db
    .prepare(
      `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file,
              sort_order, menu_path, canonical_key, source_page_id, confirmed_version,
              review_status, created_at, updated_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL`
    )
    .all(projectId) as unknown as PageDbRow[]).filter(p => !allowed || allowed.has(p.requirement_id));
  const pageMap = new Map(allPages.map(p => [p.id, p]));

  // Distinct menu_path grouped by endpoint name (preset endpoint menu_paths_json + existing pages)
  const pathSetsByEndpoint = new Map<string, Set<string>>();
  const presetEndpointRows = db
    .prepare('SELECT id, name, menu_paths_json FROM endpoints WHERE project_id = ?')
    .all(projectId) as Array<{ id: string; name: string; menu_paths_json?: string }>;
  for (const ep of presetEndpointRows) {
    if (typeof ep.menu_paths_json !== 'string' || !ep.menu_paths_json.trim()) continue;
    try {
      const parsed = JSON.parse(ep.menu_paths_json);
      if (Array.isArray(parsed)) {
        const set = pathSetsByEndpoint.get(ep.name) ?? new Set<string>();
        for (const item of parsed) {
          const clean = String(item ?? '').trim();
          if (clean) set.add(clean);
        }
        if (set.size > 0) pathSetsByEndpoint.set(ep.name, set);
      }
    } catch {
      // ignore
    }
  }
  for (const p of allPages) {
    const cleanPath = String(p.menu_path ?? '').trim();
    if (!cleanPath) continue;
    const epLabel = p.endpoint_id ? endpointMap.get(p.endpoint_id)?.name ?? p.endpoint_id : '未分配终端';
    const set = pathSetsByEndpoint.get(epLabel) ?? new Set<string>();
    set.add(cleanPath);
    pathSetsByEndpoint.set(epLabel, set);
  }
  const menuPathsByEndpoint: Record<string, string[]> = {};
  for (const [epLabel, set] of pathSetsByEndpoint.entries()) {
    menuPathsByEndpoint[epLabel] = Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  const targetPageIdSet = new Set(pageIds.filter(Boolean));
  if (targetPageIdSet.size === 0) {
    return { menuPathsByEndpoint, upstream: [], downstream: [] };
  }

  const targetCanonicalKeys = new Set<string>();
  for (const pid of targetPageIdSet) {
    const pg = pageMap.get(pid);
    if (pg) {
      targetCanonicalKeys.add(
        pg.canonical_key || normalizeCanonicalKey(pg.code, pg.title, pg.endpoint_id)
      );
    }
  }

  const storedLinks = db
    .prepare(
      `SELECT id, project_id, source_page_id, target_page_id, target_canonical_key,
              target_code, trigger_label, link_type, source AS origin, params_note, requirement_id, created_at, updated_at
       FROM page_links
       WHERE project_id = ?
         AND NOT EXISTS (SELECT 1 FROM pages d WHERE d.deleted_at IS NOT NULL AND d.id IN (page_links.source_page_id, page_links.target_page_id))`
    )
    .all(projectId) as unknown as PageLinkDbRow[];

  const pagesWithStoredLinks = new Set(storedLinks.map(l => l.source_page_id));
  const pagesNeedingFallback = allPages.filter(p => !pagesWithStoredLinks.has(p.id));
  const fallbackLinks = loadUnsyncedHtmlEdges(db, projectId, pagesNeedingFallback, allPages);
  const allLinks = [...storedLinks, ...fallbackLinks];

  const upstream: Array<{
    sourceCode: string;
    sourceTitle: string;
    sourceEndpoint: string;
    targetCode: string;
    triggerLabel: string;
    linkType: string;
  }> = [];

  const downstream: Array<{
    sourceCode: string;
    targetCode: string;
    targetTitle: string;
    targetEndpoint: string;
    triggerLabel: string;
    linkType: string;
    broken: boolean;
  }> = [];

  for (const l of allLinks) {
    if (allowed && (!l.target_page_id || !pageMap.has(l.target_page_id) || (l.requirement_id && !allowed.has(l.requirement_id)))) continue;
    const src = pageMap.get(l.source_page_id);
    if (!src) continue;

    if (targetPageIdSet.has(l.source_page_id)) {
      const tgt = l.target_page_id ? pageMap.get(l.target_page_id) : undefined;
      const tgtEp = tgt?.endpoint_id ? endpointMap.get(tgt.endpoint_id)?.name ?? '' : '';
      downstream.push({
        sourceCode: src.code,
        targetCode: tgt?.code ?? l.target_code,
        targetTitle: tgt?.title ?? '',
        targetEndpoint: tgtEp,
        triggerLabel: l.trigger_label,
        linkType: l.link_type,
        broken: !tgt
      });
    }

    const targetsOneOfOurs =
      (l.target_page_id && targetPageIdSet.has(l.target_page_id)) ||
      (!l.target_page_id && l.target_canonical_key && targetCanonicalKeys.has(l.target_canonical_key));

    if (targetsOneOfOurs && !targetPageIdSet.has(l.source_page_id)) {
      const srcEp = src.endpoint_id ? endpointMap.get(src.endpoint_id)?.name ?? '' : '';
      const tgt = l.target_page_id ? pageMap.get(l.target_page_id) : undefined;
      upstream.push({
        sourceCode: src.code,
        sourceTitle: src.title,
        sourceEndpoint: srcEp,
        targetCode: tgt?.code ?? l.target_code,
        triggerLabel: l.trigger_label,
        linkType: l.link_type
      });
    }
  }

  return { menuPathsByEndpoint, upstream, downstream };
}
