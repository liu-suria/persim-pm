import { crossEndpoint } from './page-endpoint.js';
/** Extract page links from prototype HTML and keep `page_links` (auto_scan) in sync. */
import type { DatabaseSync } from 'node:sqlite';
import { createId, nowIso } from '../../utils/ids.js';
import type { PageLinkKind } from '@persim/shared';
import {
  type PageDbRow,
  type PageLinkDbRow,
  type ExtractedLink
} from './page-graph-types.js';

const SAME_PAGE_SUBVIEW_SLUGS = new Set([
  'index', 'list', 'detail', 'view', 'create', 'new', 'add', 'edit', 'form', 'config', 'settings', 'dialog', 'dialogs', 'modal', 'modals'
]);

export function normalizeCanonicalKey(
  code: string,
  title: string,
  endpointId?: string | null
): string {
  const raw = String(code ?? '').trim() || String(title ?? '').trim();
  const normalized = raw
    .toLowerCase()
    .replace(/[\s_/\\]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fff-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const ep = String(endpointId ?? '').trim().toLowerCase();
  if (!normalized) {
    return ep ? `${ep}::untitled` : 'untitled';
  }
  return ep ? `${ep}::${normalized}` : normalized;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAttr(tagOpen: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tagOpen);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/&amp;/gi, '&').trim();
}

/** Percent-decoding that keeps the raw text when it is not valid (one bad link must not fail a whole scan). */
function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function parseTargetAndParams(rawTarget: string): { code: string; paramsNote: string } {
  const trimmed = rawTarget.trim();
  if (!trimmed) return { code: '', paramsNote: '' };

  // #page=CODE&foo=bar or #page=CODE?foo=bar
  const hashPageMatch = /^#page=([^&#?\s]+)(?:[&?](.+))?$/i.exec(trimmed);
  if (hashPageMatch) {
    return {
      code: safeDecode(hashPageMatch[1] ?? '').trim(),
      paramsNote: (hashPageMatch[2] ?? '').trim()
    };
  }

  // Skip external URLs, anchors, mailto, tel, javascript:void
  if (/^(?:https?:|mailto:|tel:|data:|blob:|#$)/i.test(trimmed)) {
    return { code: '', paramsNote: '' };
  }
  if (/^javascript:/i.test(trimmed)) {
    const jsNavMatch = /['"]([a-zA-Z0-9_-]{2,40})['"]/.exec(trimmed);
    if (jsNavMatch && !/void/i.test(trimmed)) {
      return { code: jsNavMatch[1] ?? '', paramsNote: '' };
    }
    return { code: '', paramsNote: '' };
  }

  // Strip query/hash for path-like hrefs: ./pg-02.html?id=1 or /pages/PG-02
  const [pathPart, queryPart = ''] = trimmed.split(/\?([\s\S]*)/, 2);
  const cleanPath = (pathPart ?? '').split('#')[0]?.trim() ?? '';
  if (!cleanPath) return { code: '', paramsNote: '' };

  // Ignore static asset links (.css, .js, .png, .svg, etc.)
  if (/\.(?:css|js|mjs|json|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|pdf|zip)$/i.test(cleanPath)) {
    return { code: '', paramsNote: '' };
  }

  const htmlFileMatch = /(?:^|\/)([^/]+)\.html?$/i.exec(cleanPath);
  if (htmlFileMatch) {
    return {
      code: (htmlFileMatch[1] ?? '').trim(),
      paramsNote: queryPart.trim()
    };
  }

  const pagesPathMatch = /(?:^|\/)pages\/([^/]+)$/i.exec(cleanPath);
  if (pagesPathMatch) {
    return {
      code: (pagesPathMatch[1] ?? '').trim(),
      paramsNote: queryPart.trim()
    };
  }

  return { code: '', paramsNote: '' };
}

export function extractHtmlPageLinks(html: string): ExtractedLink[] {
  if (!html || typeof html !== 'string') return [];

  const results: ExtractedLink[] = [];
  const seen = new Set<string>();

  const pushLink = (
    targetCode: string,
    triggerLabel: string,
    paramsNote: string,
    linkTypeHint?: PageLinkKind
  ) => {
    const cleanCode = targetCode.trim();
    if (!cleanCode || cleanCode.length > 120) return;
    const cleanLabel = triggerLabel.trim().slice(0, 60);
    const dedupeKey = JSON.stringify([cleanCode.toLowerCase(), cleanLabel.toLowerCase(), paramsNote.trim(), linkTypeHint ?? 'same_end']);
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    results.push({
      targetCode: cleanCode,
      triggerLabel: cleanLabel,
      paramsNote: paramsNote.trim().slice(0, 200),
      linkTypeHint
    });
  };

  // 1. Scan HTML elements with data-page-code, data-page, data-nav-page, or href
  const elemRe =
    /<([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*?(?:\bdata-page-code|\bdata-page|\bdata-nav-page|\bhref)\s*=\s*[^>]*?)>(?:([\s\S]*?)<\/\1>)?/gi;

  let match: RegExpExecArray | null;
  while ((match = elemRe.exec(html)) !== null) {
    const attrs = match[2] ?? '';
    const innerHtml = match[3] ?? '';

    const dataCode =
      extractAttr(attrs, 'data-page-code') ||
      extractAttr(attrs, 'data-nav-page') ||
      extractAttr(attrs, 'data-page');
    const hrefVal = extractAttr(attrs, 'href');
    const explicitParams = extractAttr(attrs, 'data-params');
    const explicitLinkType = extractAttr(attrs, 'data-link-type');
    const hasModalAttr = /\bdata-(?:modal|drawer|dialog)\b/i.test(attrs);

    let linkTypeHint: PageLinkKind | undefined;
    if (
      explicitLinkType === 'same_end' ||
      explicitLinkType === 'cross_end' ||
      explicitLinkType === 'modal_sub'
    ) {
      linkTypeHint = explicitLinkType;
    } else if (hasModalAttr) {
      linkTypeHint = 'modal_sub';
    }

    const label =
      extractAttr(attrs, 'data-label') ||
      extractAttr(attrs, 'aria-label') ||
      extractAttr(attrs, 'title') ||
      stripHtmlTags(innerHtml);

    if (dataCode) {
      const [codePart, paramPart = ''] = dataCode.split(/[?&]([\s\S]*)/, 2);
      pushLink(
        (codePart ?? '').trim(),
        label,
        explicitParams || paramPart,
        linkTypeHint
      );
      continue;
    }

    if (hrefVal) {
      const parsed = parseTargetAndParams(hrefVal);
      if (parsed.code) {
        pushLink(parsed.code, label, explicitParams || parsed.paramsNote, linkTypeHint);
      }
    }
  }

  // 2. Scan inline script/text for #page=CODE patterns that may not be inside an <a> tag
  const hashPageGlobalRe = /#page=([a-zA-Z0-9_-]{2,64})(?:[&?]([a-zA-Z0-9_=&%-]{1,120}))?/g;
  while ((match = hashPageGlobalRe.exec(html)) !== null) {
    const code = (match[1] ?? '').trim();
    const params = (match[2] ?? '').trim();
    const alreadyHasTarget = results.some(r => r.targetCode.toLowerCase() === code.toLowerCase() && r.paramsNote === params);
    if (!alreadyHasTarget && code) {
      pushLink(code, '', params);
    }
  }

  return results;
}

export function resolveTargetPage(
  targetCode: string,
  sourcePage: Pick<PageDbRow, 'id' | 'requirement_id' | 'endpoint_id' | 'code'>,
  projectPages: PageDbRow[]
): PageDbRow | null {
  const needle = targetCode.trim().toLowerCase();
  if (!needle) return null;

  const candidates = projectPages.filter(p => {
    if (p.id === sourcePage.id) return false;
    const codeLower = p.code.trim().toLowerCase();
    const entryLower = p.entry_file.trim().toLowerCase();
    const entryBase = entryLower.replace(/\.html?$/i, '');
    const canonicalLower = (p.canonical_key || '').trim().toLowerCase();
    return (
      p.id.toLowerCase() === needle ||
      codeLower === needle ||
      entryLower === needle ||
      entryBase === needle ||
      canonicalLower === needle ||
      (canonicalLower.includes('::') && canonicalLower.split('::').pop() === needle)
    );
  });

  if (candidates.length === 0) return null;

  // Resolve within the endpoint first, then prefer the local requirement and newest version.
  candidates.sort((a, b) => {
    const endpointOrder = Number(crossEndpoint(sourcePage, a)) - Number(crossEndpoint(sourcePage, b));
    if (endpointOrder) return endpointOrder;
    const aSameReq = a.requirement_id === sourcePage.requirement_id ? 1 : 0;
    const bSameReq = b.requirement_id === sourcePage.requirement_id ? 1 : 0;
    if (aSameReq !== bSameReq) return bSameReq - aSameReq;

    const aSameEp = a.endpoint_id && a.endpoint_id === sourcePage.endpoint_id ? 1 : 0;
    const bSameEp = b.endpoint_id && b.endpoint_id === sourcePage.endpoint_id ? 1 : 0;
    if (aSameEp !== bSameEp) return bSameEp - aSameEp;

    return b.updated_at.localeCompare(a.updated_at);
  });

  return candidates[0] ?? null;
}

export function syncAutoPageLinksForPage(
  db: DatabaseSync,
  projectId: string,
  pageId: string,
  html: string
): void {
  db.exec('SAVEPOINT sync_auto_page_links');
  try {
    const sourcePage = db
      .prepare(
        `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file,
                sort_order, menu_path, canonical_key, source_page_id, confirmed_version,
                review_status, created_at, updated_at
         FROM pages
         WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
      )
      .get(pageId, projectId) as unknown as PageDbRow | undefined;

    if (!sourcePage) {
      db.exec('RELEASE SAVEPOINT sync_auto_page_links');
      return;
    }

    const projectPages = db
      .prepare(
        `SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file,
                sort_order, menu_path, canonical_key, source_page_id, confirmed_version,
                review_status, created_at, updated_at
         FROM pages
         WHERE project_id = ? AND deleted_at IS NULL`
      )
      .all(projectId) as unknown as PageDbRow[];

    const extracted = extractHtmlPageLinks(html);
    const ts = nowIso();
    db.prepare(
      `DELETE FROM page_links
       WHERE project_id = ? AND source_page_id = ? AND origin = 'auto_scan'`
    ).run(projectId, pageId);

    const insertStmt = db.prepare(
      `INSERT INTO page_links (
         id, project_id, requirement_id, source_page_id, target_page_id, target_canonical_key,
         target_code, trigger_label, link_type, origin, params_note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto_scan', ?, ?, ?)`
    );

    for (const item of extracted) {
      if (item.targetCode.toLowerCase() === sourcePage.code.trim().toLowerCase()) {
        continue;
      }
      const target = resolveTargetPage(item.targetCode, sourcePage, projectPages);
      if (target && target.id === sourcePage.id) {
        continue;
      }
      if (!target && SAME_PAGE_SUBVIEW_SLUGS.has(item.targetCode.trim().toLowerCase())) {
        continue;
      }
      const targetPageId = target?.id ?? null;
      const targetCanonicalKey = target
        ? target.canonical_key || normalizeCanonicalKey(target.code, target.title, target.endpoint_id)
        : normalizeCanonicalKey(item.targetCode, '', sourcePage.endpoint_id);
      if (item.linkTypeHint === 'cross_end' || crossEndpoint(sourcePage, target ?? { code: item.targetCode, endpoint_id: null })) continue;
      const linkType = item.linkTypeHint ?? 'same_end';

      insertStmt.run(
        createId('plk'),
        projectId,
        sourcePage.requirement_id || null,
        sourcePage.id,
        targetPageId,
        targetCanonicalKey,
        target?.code ?? item.targetCode,
        item.triggerLabel,
        linkType,
        item.paramsNote,
        ts,
        ts
      );
    }

    db.exec('RELEASE SAVEPOINT sync_auto_page_links');
  } catch (err) {
    try {
      db.exec('ROLLBACK TO SAVEPOINT sync_auto_page_links');
      db.exec('RELEASE SAVEPOINT sync_auto_page_links');
    } catch {
      // ignore
    }
    throw err;
  }
}

export function loadUnsyncedHtmlEdges(
  db: DatabaseSync,
  projectId: string,
  pagesNeedingFallback: PageDbRow[],
  allProjectPages: PageDbRow[]
): PageLinkDbRow[] {
  if (pagesNeedingFallback.length === 0) return [];

  const syntheticLinks: PageLinkDbRow[] = [];
  const handledV2 = new Set<number>();
  const v2Rows = db.prepare(`SELECT wanted.key AS page_index, b.bytes, h.updated_at
    FROM json_each(?) wanted
    JOIN page_heads h ON h.project_id=? AND h.page_id=wanted.value
    JOIN page_package_files f ON f.package_id=h.draft_package_id AND f.path='index.html'
    JOIN content_blobs b ON b.hash=f.blob_hash`)
    .all(JSON.stringify(pagesNeedingFallback.map(page => page.id)), projectId) as Array<{
      page_index: number;
      bytes: Uint8Array;
      updated_at: string;
    }>;
  const decoder = new TextDecoder();
  for (const row of v2Rows) {
    handledV2.add(row.page_index);
    const content = decoder.decode(row.bytes);
    if (!content) continue;
    const page = pagesNeedingFallback[row.page_index];
    syntheticLinks.push(...scanPageMarkupEdges(projectId, page, content, allProjectPages, `auto_${page.id}_`, row.updated_at));
  }

  // Drive the join in caller order and stream one draft at a time during snapshot capture.
  const drafts = db.prepare(`SELECT wanted.key AS page_index, d.content, d.updated_at
    FROM json_each(?) wanted CROSS JOIN working_drafts d
    WHERE d.project_id=? AND d.entity_type='page_html' AND d.entity_id=wanted.value AND d.slot='current'`)
    .iterate(JSON.stringify(pagesNeedingFallback.map(page => page.id)), projectId);
  for (const row of drafts) {
    const draft = row as { page_index: number; content: string; updated_at: string };
    if (handledV2.has(draft.page_index) || !draft.content) continue;
    const page = pagesNeedingFallback[draft.page_index];
    syntheticLinks.push(...scanPageMarkupEdges(projectId, page, draft.content, allProjectPages, `auto_${page.id}_`, draft.updated_at));
  }

  return syntheticLinks;
}

/**
 * Same-end page links found in one page's markup or script (HTML draft, or a page-local app.js).
 * Self links and cross-end links are skipped, exactly as when links are synced on save.
 */
export function scanPageMarkupEdges(
  projectId: string,
  page: PageDbRow,
  markup: string,
  allProjectPages: PageDbRow[],
  idPrefix: string,
  timestamp: string
): PageLinkDbRow[] {
  return scanExtractedEdges(projectId, page, extractHtmlPageLinks(markup), allProjectPages, idPrefix, timestamp);
}

/** Same as scanPageMarkupEdges, for links already extracted (v2.17: the graph caches extraction per file). */
export function scanExtractedEdges(
  projectId: string,
  page: PageDbRow,
  extracted: ExtractedLink[],
  allProjectPages: PageDbRow[],
  idPrefix: string,
  timestamp: string
): PageLinkDbRow[] {
  const links: PageLinkDbRow[] = [];
  let idx = 0;
  for (const item of extracted) {
    if (item.targetCode.toLowerCase() === page.code.trim().toLowerCase()) continue;
    const target = resolveTargetPage(item.targetCode, page, allProjectPages);
    if (target && target.id === page.id) continue;
    if (!target && SAME_PAGE_SUBVIEW_SLUGS.has(item.targetCode.trim().toLowerCase())) continue;
    const targetCanonicalKey = target
      ? target.canonical_key || normalizeCanonicalKey(target.code, target.title, target.endpoint_id)
      : normalizeCanonicalKey(item.targetCode, '', page.endpoint_id);
    if (item.linkTypeHint === 'cross_end' || crossEndpoint(page, target ?? { code: item.targetCode, endpoint_id: null })) continue;
    links.push({
      id: `${idPrefix}${idx++}`,
      project_id: projectId,
      source_page_id: page.id,
      target_page_id: target?.id ?? null,
      target_canonical_key: targetCanonicalKey,
      target_code: target?.code ?? item.targetCode,
      trigger_label: item.triggerLabel,
      link_type: item.linkTypeHint ?? 'same_end',
      origin: 'auto_scan',
      params_note: item.paramsNote,
      created_at: timestamp,
      updated_at: timestamp
    });
  }
  return links;
}
