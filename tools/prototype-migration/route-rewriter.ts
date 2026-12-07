import path from 'node:path';
import { parse, serialize } from 'parse5';
import { parseNavAttr } from '../../packages/shared/src/prototype-v2/nav.js';
import { type P5Node, getAttr, getTextContent, removeAttr, setAttr } from './chrome-stripper.js';
import type { PlannedView } from './script-rewriter.js';
import { type LegacyAliasRecord, type MigrationIssue, type NavRefRecord, type PageCensus, normalizeRelPath } from './types.js';

export interface ProjectAliasTable {
  records: LegacyAliasRecord[];
  lookup: Map<string, LegacyAliasRecord>;
  familyByPageId: Map<string, string>;
  pageIdByCode: Map<string, string>;
}

/** S5: Builds family-scoped legacy_route_aliases BEFORE rewriting any page. */
export function buildProjectAliasTable(
  projectId: string,
  censuses: PageCensus[],
  viewPlansByPage: Map<string, PlannedView[]>,
): ProjectAliasTable {
  const lookup = new Map<string, LegacyAliasRecord>();
  const familyByPageId = new Map<string, string>();
  const pageIdByCode = new Map<string, string>();
  const familyGroups = new Map<string, PageCensus[]>();

  const put = (rec: LegacyAliasRecord): void => {
    const key = `${rec.contextKey}|${rec.oldRef}`;
    if (!lookup.has(key)) lookup.set(key, rec);
  };

  for (const census of censuses) {
    const { page } = census;
    familyByPageId.set(page.id, page.family_key);
    pageIdByCode.set(page.code.toLowerCase(), page.id);
    const plans = viewPlansByPage.get(page.id) ?? [];
    const defaultView = plans[0]?.key ?? 'default';

    put({
      projectId, contextKey: 'project', oldRef: `code:${page.code.toLowerCase()}`,
      status: 'resolved', targetPageId: page.id, targetView: defaultView,
      confidence: 'exact', evidence: { familyKey: page.family_key, code: page.code },
    });

    for (const p of plans) {
      put({
        projectId, contextKey: `page:${page.id}`, oldRef: `file:${p.relPath}`,
        status: 'resolved', targetPageId: page.id, targetView: p.key,
        confidence: 'exact', evidence: { reason: p.isDefault ? 'main_entry' : 'declared_view' },
      });
    }

    for (const f of census.htmlFiles) {
      if (f.verdict === 'alias') {
        const target = f.verdictReason.includes(':') ? f.verdictReason.split(':').slice(1).join(':') : '';
        const targetView = (plans.find((p) => p.relPath === target) ?? plans[0])?.key ?? defaultView;
        for (const prefix of ['file:', 'entry:']) {
          put({
            projectId, contextKey: `page:${page.id}`, oldRef: `${prefix}${f.relPath}`,
            status: 'resolved', targetPageId: page.id, targetView,
            confidence: 'exact', evidence: { reason: f.verdictReason },
          });
        }
      } else if (f.verdict === 'history_only' || f.verdict === 'orphan') {
        put({
          projectId, contextKey: `page:${page.id}`, oldRef: `file:${f.relPath}`,
          status: 'archived', targetPageId: page.id, targetView: defaultView,
          confidence: 'exact', evidence: { verdict: f.verdict, reason: f.verdictReason },
        });
      }
    }

    if (page.entry_file) {
      const normEntry = normalizeRelPath(page.entry_file);
      const targetView = (plans.find((p) => p.relPath === normEntry) ?? plans[0])?.key ?? defaultView;
      put({
        projectId, contextKey: `page:${page.id}`, oldRef: `entry:${normEntry}`,
        status: 'resolved', targetPageId: page.id, targetView,
        confidence: 'exact', evidence: { entryFile: normEntry },
      });
    }

    if (census.screenConfig) {
      const list = familyGroups.get(census.screenConfig.routesHash) ?? [];
      list.push(census);
      familyGroups.set(census.screenConfig.routesHash, list);
    }
  }

  for (const [routesHash, members] of familyGroups) {
    const ownerByFile = new Map<string, { pageId: string; viewKey: string }>();
    for (const m of members) {
      for (const p of viewPlansByPage.get(m.page.id) ?? []) {
        if (!ownerByFile.has(p.relPath)) ownerByFile.set(p.relPath, { pageId: m.page.id, viewKey: p.key });
      }
    }
    for (const [routeKey, targetFile] of Object.entries(members[0]!.screenConfig!.routes)) {
      const cleanFile = normalizeRelPath(targetFile);
      const owner = ownerByFile.get(cleanFile);
      if (owner) {
        put({
          projectId, contextKey: `family:${routesHash}`, oldRef: `route:${routeKey}`,
          status: 'resolved', targetPageId: owner.pageId, targetView: owner.viewKey,
          confidence: 'family', evidence: { targetFile: cleanFile, familySize: members.length },
        });
        put({
          projectId, contextKey: `family:${routesHash}`, oldRef: `file:${cleanFile}`,
          status: 'resolved', targetPageId: owner.pageId, targetView: owner.viewKey,
          confidence: 'family', evidence: { routeKey, familySize: members.length },
        });
      } else {
        put({
          projectId, contextKey: `family:${routesHash}`, oldRef: `route:${routeKey}`,
          status: 'dangling', targetPageId: null, targetView: '',
          confidence: 'family', evidence: { targetFile: cleanFile, reason: 'no_owning_page_in_family' },
        });
      }
    }
  }

  // Owner-approved manual mapping for legacy 5-screen promo flow (M-027/M-043/M-044/M-045/M-046)
  const promoScreenToBase: Record<string, string> = {
    'screen-1.html': 'm-027',
    'screen-2.html': 'm-043',
    'screen-3.html': 'm-044',
    'screen-4.html': 'm-045',
    'screen-5.html': 'm-046',
  };
  const promoBases = new Set(Object.values(promoScreenToBase));
  const baseOf = (p: PageCensus['page']) => (p.base_code || p.code.replace(/-v\d+$/i, '')).toLowerCase();
  const latestByPromoBase = new Map<string, { pageId: string; versionNum: number; defaultView: string }>();
  for (const c of censuses) {
    const b = baseOf(c.page);
    if (!promoBases.has(b)) continue;
    const prev = latestByPromoBase.get(b);
    const defaultView = viewPlansByPage.get(c.page.id)?.[0]?.key ?? 'default';
    if (!prev || c.page.version_num > prev.versionNum) {
      latestByPromoBase.set(b, { pageId: c.page.id, versionNum: c.page.version_num, defaultView });
    }
  }
  for (const c of censuses) {
    if (!promoBases.has(baseOf(c.page))) continue;
    for (const [screenFile, targetBase] of Object.entries(promoScreenToBase)) {
      const target = latestByPromoBase.get(targetBase);
      if (!target) continue;
      put({
        projectId,
        contextKey: `page:${c.page.id}`,
        oldRef: `file:${screenFile}`,
        status: 'resolved',
        targetPageId: target.pageId,
        targetView: target.defaultView,
        confidence: 'manual',
        evidence: { approvedBy: 'owner', promoFlowBase: targetBase },
      });
    }
  }

  return { records: Array.from(lookup.values()), lookup, familyByPageId, pageIdByCode };
}

const stripVersionSuffix = (code: string): string => code.trim().toLowerCase().replace(/-v\d+$/i, '');
const toKebabParam = (key: string): string => key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9-]/g, '-');

function parseQueryParams(query: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = eq >= 0 ? part.slice(0, eq) : part;
    const v = eq >= 0 ? part.slice(eq + 1) : '';
    if (k) out[k] = decodeURIComponent(v || '');
  }
  return out;
}

export interface RewriteRoutesOutput {
  html: string;
  navRefs: NavRefRecord[];
  issues: MigrationIssue[];
}

/** S9: Rewrites legacy navigation into v2 data-nav contracts. Does NOT auto-guess missing card jumps (D4). */
export function rewritePageRoutes(
  html: string,
  census: PageCensus,
  aliasTable: ProjectAliasTable,
  defaultView: string,
): RewriteRoutesOutput {
  const doc = parse(html) as unknown as P5Node;
  const pageId = census.page.id;
  const routesHash = census.screenConfig?.routesHash ?? null;
  const navRefs: NavRefRecord[] = [];
  const issues: MigrationIssue[] = [];
  let navCounter = 0;

  function resolveFileTarget(rawHref: string): { nav: string; view?: string; params: Record<string, string> } | null {
    const [filePart, queryPart = ''] = rawHref.split('#')[0]!.split('?');
    const cleanFile = normalizeRelPath(path.basename(filePart || ''));
    if (!cleanFile || !cleanFile.endsWith('.html')) return null;
    const params = parseQueryParams(queryPart);

    const samePage = aliasTable.lookup.get(`page:${pageId}|file:${cleanFile}`);
    if (samePage && samePage.status === 'resolved' && samePage.targetView) return { nav: `view:${samePage.targetView}`, params };

    if (routesHash) {
      const fam = aliasTable.lookup.get(`family:${routesHash}|file:${cleanFile}`);
      if (fam && fam.status === 'resolved' && fam.targetPageId) {
        if (fam.targetPageId === pageId && fam.targetView) return { nav: `view:${fam.targetView}`, params };
        const fk = aliasTable.familyByPageId.get(fam.targetPageId);
        if (fk) return { nav: `page:${fk}`, view: fam.targetView || undefined, params };
      }
    }
    return null;
  }

  function recordNav(node: P5Node, sourceView: string): void {
    const rawNav = getAttr(node, 'data-nav');
    if (!rawNav) return;
    const attrs: Record<string, string> = {};
    for (const a of node.attrs ?? []) attrs[a.name] = a.value;
    const parsed = parseNavAttr(rawNav, attrs);
    if ('ok' in parsed && !parsed.ok) {
      issues.push({ code: 'INVALID_NAV_ATTR', severity: 'warn', message: `Invalid data-nav="${rawNav}": ${parsed.message}`, viewKey: sourceView });
      return;
    }

    const anchor = getAttr(node, 'data-nav-id') ?? `nav-${navCounter++}`;
    setAttr(node, 'data-nav-id', anchor);
    const triggerLabel = getTextContent(node).trim().replace(/\s+/g, ' ').slice(0, 80);

    navRefs.push({
      ordinal: navRefs.length,
      sourceView,
      kind: parsed.kind,
      targetPageKey: parsed.kind === 'page' ? parsed.pageKey.toLowerCase() : '',
      targetView: parsed.kind === 'page' ? (parsed.view ?? '') : parsed.kind === 'view' ? parsed.view : '',
      params: parsed.kind === 'page' || parsed.kind === 'view' ? parsed.params : {},
      triggerLabel,
      anchor,
    });
  }

  function walk(node: P5Node, currentView: string): void {
    const tag = node.tagName?.toLowerCase();
    const nextView = tag === 'template' && getAttr(node, 'data-view') ? getAttr(node, 'data-view')! : currentView;

    if (node.attrs) {
      const pageCode = getAttr(node, 'data-page-code');
      if (pageCode) {
        const fk = stripVersionSuffix(pageCode);
        if (fk) {
          setAttr(node, 'data-nav', `page:${fk}`);
          removeAttr(node, 'data-page-code');
        }
      }

      const href = getAttr(node, 'href');
      if (href && /\.html(?:[?#]|$)/i.test(href) && !/^https?:\/\//i.test(href)) {
        const resolved = resolveFileTarget(href);
        if (resolved) {
          setAttr(node, 'data-nav', resolved.nav);
          if (resolved.view) setAttr(node, 'data-nav-view', resolved.view);
          for (const [k, v] of Object.entries(resolved.params)) setAttr(node, `data-nav-param-${toKebabParam(k)}`, v);
          removeAttr(node, 'href');
        } else {
          issues.push({ code: 'UNRESOLVED_FILE_NAV', severity: 'warn', message: `Could not resolve legacy file href="${href}"`, viewKey: nextView });
        }
      }

      const onclick = getAttr(node, 'onclick');
      if (onclick) {
        const locMatch = onclick.match(/(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+\.html(?:[?#][^'"]*)?)['"]/i);
        if (locMatch) {
          const resolved = resolveFileTarget(locMatch[1]!);
          if (resolved) {
            setAttr(node, 'data-nav', resolved.nav);
            if (resolved.view) setAttr(node, 'data-nav-view', resolved.view);
            for (const [k, v] of Object.entries(resolved.params)) setAttr(node, `data-nav-param-${toKebabParam(k)}`, v);
            removeAttr(node, 'onclick');
          } else {
            issues.push({ code: 'UNRESOLVED_FILE_NAV', severity: 'warn', message: `Could not resolve legacy onclick location="${locMatch[1]}"`, viewKey: nextView });
          }
        } else if (/history\.back\s*\(\s*\)/i.test(onclick)) {
          setAttr(node, 'data-nav', 'back');
          removeAttr(node, 'onclick');
        }
      }

      const existingNav = getAttr(node, 'data-nav');
      if (existingNav && /^page:[a-z0-9_-]+-v\d+$/i.test(existingNav.trim())) {
        setAttr(node, 'data-nav', `page:${stripVersionSuffix(existingNav.trim().slice(5))}`);
      }
      if (getAttr(node, 'data-nav')) recordNav(node, nextView);
    }

    if (node.childNodes) {
      node.childNodes = node.childNodes.filter((ch) => {
        const ct = ch.tagName?.toLowerCase();
        if (ct === 'meta' && (getAttr(ch, 'http-equiv') ?? '').toLowerCase() === 'refresh') return false;
        if (ct === 'script' && (getAttr(ch, 'id') ?? '').toLowerCase() === 'suria-screen-config') return false;
        return true;
      });
      for (const ch of node.childNodes) walk(ch, nextView);
    }
    if (tag === 'template' && node.content) walk(node.content, nextView);
  }

  walk(doc, defaultView);
  return { html: serialize(doc as never), navRefs, issues };
}
