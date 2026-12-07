import fs from 'node:fs';
import path from 'node:path';
import type { MountMode } from '../../packages/shared/src/prototype-v2/contract.js';
import {
  type Archetype,
  type CensusFile,
  type DeclaredEntry,
  type MigrationIssue,
  type PageCensus,
  type PageRow,
  type SuriaScreenConfig,
  normalizeRelPath,
  sha256Hex,
} from './types.js';

const IGNORED_FILES = new Set(['.DS_Store', '.suria-index-mirror', 'Thumbs.db']);
const CRUD_CODES = new Set(['LIST', 'DETAIL', 'CREATE', 'EDIT', 'DIALOGS']);

function walkDirRecursive(rootDir: string, curDir: string, out: CensusFile[]): void {
  const entries = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (IGNORED_FILES.has(ent.name)) continue;
    const absPath = path.join(curDir, ent.name);
    if (ent.isDirectory()) {
      walkDirRecursive(rootDir, absPath, out);
    } else if (ent.isFile()) {
      const relPath = normalizeRelPath(path.relative(rootDir, absPath));
      const buf = fs.readFileSync(absPath);
      const dot = relPath.lastIndexOf('.');
      const ext = dot >= 0 ? relPath.slice(dot + 1).toLowerCase() : '';
      out.push({
        relPath, absPath, sizeBytes: buf.byteLength, sha256: sha256Hex(buf), ext,
        isHtml: ext === 'html' || ext === 'htm', isNested: relPath.includes('/'),
        verdict: 'orphan', verdictReason: 'unclassified',
      });
    }
  }
}

function loadDeclaredEntries(pageDir: string, page: PageRow): DeclaredEntry[] {
  const entriesPath = path.join(pageDir, 'entries.json');
  const result: DeclaredEntry[] = [];
  if (fs.existsSync(entriesPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(entriesPath, 'utf8'));
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : [];
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const file = typeof item.file === 'string' ? normalizeRelPath(item.file) : '';
        if (!file) continue;
        const code = typeof item.code === 'string' && item.code.trim() ? item.code.trim() : path.basename(file, '.html');
        const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : code;
        result.push({ code, title, file });
      }
    } catch { /* fallback below */ }
  }
  if (result.length === 0 && page.entry_file) {
    result.push({ code: 'DEFAULT', title: page.title || page.code, file: normalizeRelPath(page.entry_file) });
  }
  return result;
}

interface HtmlQuickScan {
  hasMetaRefresh: boolean;
  metaRefreshTarget: string | null;
  hasScenario: boolean;
  hasScreenConfig: boolean;
  screenConfigRoutes: Record<string, string> | null;
  hasToolbarTabs: boolean;
  isModernUiPage: boolean;
  cssHrefs: string[];
  jsSrcs: string[];
  htmlTargets: string[];
  bodyFingerprint: string;
}

function quickScanHtml(html: string): HtmlQuickScan {
  const metaMatch = html.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"'\s;>]+)/i);
  const hasMetaRefresh = Boolean(metaMatch || /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?/i.test(html));
  const metaRefreshTarget = metaMatch ? normalizeRelPath(metaMatch[1]!.replace(/['"]/g, '')) : null;
  const hasScenario = /__PROTOTYPE_SCENARIO__\s*=/.test(html);
  const hasToolbarTabs = /data-toolbar-tabs\b/i.test(html);
  const isModernUiPage = /<body\b[^>]*class\s*=\s*["'][^"']*\bui-page\b[^"']*["'][^>]*data-ui-scene\b/i.test(html)
    || /<body\b[^>]*data-ui-scene\b[^>]*class\s*=\s*["'][^"']*\bui-page\b/i.test(html);

  let hasScreenConfig = false;
  let screenConfigRoutes: Record<string, string> | null = null;
  const cfgMatch = html.match(/<script\b[^>]*id\s*=\s*["']suria-screen-config["'][^>]*>([\s\S]*?)<\/script>/i)
    || html.match(/suria-screen-config[\s\S]{0,40}?(\{[\s\S]*?\})\s*<\/script>/i);
  if (cfgMatch) {
    hasScreenConfig = true;
    try {
      const parsed = JSON.parse(cfgMatch[1]!.trim());
      const routes: Record<string, string> = {};
      if (parsed && typeof parsed === 'object') {
        const src = parsed.routes && typeof parsed.routes === 'object' ? parsed.routes : parsed;
        for (const [k, v] of Object.entries(src)) {
          if (typeof v === 'string') routes[k] = normalizeRelPath(v);
          else if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).file === 'string') {
            routes[k] = normalizeRelPath((v as Record<string, unknown>).file as string);
          }
        }
      }
      if (Object.keys(routes).length > 0) screenConfigRoutes = routes;
    } catch { /* non-JSON config */ }
  } else if (/suria-screen-config|window\.__SURIA_SCREEN_CONFIG__|SURIA_ROUTES/.test(html)) {
    hasScreenConfig = true;
  }

  const cssHrefs: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)) {
    const hrefM = m[0].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefM) cssHrefs.push(hrefM[1]!.trim());
  }
  const jsSrcs: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) jsSrcs.push(m[1]!.trim());
  const htmlTargets: string[] = [];
  for (const m of html.matchAll(/(?:href|location\.href\s*=)\s*["']([^"'#?]+\.html)(?:[?#][^"']*)?["']/gi)) {
    htmlTargets.push(normalizeRelPath(m[1]!));
  }

  const bodyM = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyClean = (bodyM ? bodyM[1]! : '').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
  return {
    hasMetaRefresh, metaRefreshTarget, hasScenario, hasScreenConfig, screenConfigRoutes,
    hasToolbarTabs, isModernUiPage, cssHrefs, jsSrcs, htmlTargets, bodyFingerprint: sha256Hex(bodyClean),
  };
}

export function runProjectCensus(pages: PageRow[], assetsRoot: string): PageCensus[] {
  const rawScans = new Map<string, { files: CensusFile[]; declared: DeclaredEntry[]; scans: Map<string, HtmlQuickScan>; dirExists: boolean; pageDir: string }>();
  const globalDeclaredHtmlHashes = new Map<string, string[]>();

  for (const page of pages) {
    const pageDir = path.join(assetsRoot, 'pages', page.id);
    const dirExists = fs.existsSync(pageDir);
    const files: CensusFile[] = [];
    if (dirExists) walkDirRecursive(pageDir, pageDir, files);
    const declared = dirExists ? loadDeclaredEntries(pageDir, page) : [];
    const declaredSet = new Set(declared.map((d) => d.file));
    if (page.entry_file) declaredSet.add(normalizeRelPath(page.entry_file));

    const scans = new Map<string, HtmlQuickScan>();
    for (const f of files) {
      if (!f.isHtml) continue;
      scans.set(f.relPath, quickScanHtml(fs.readFileSync(f.absPath, 'utf8')));
      if (declaredSet.has(f.relPath)) {
        const list = globalDeclaredHtmlHashes.get(f.sha256) ?? [];
        list.push(`${page.id}:${f.relPath}`);
        globalDeclaredHtmlHashes.set(f.sha256, list);
      }
    }
    rawScans.set(page.id, { files, declared, scans, dirExists, pageDir });
  }

  const results: PageCensus[] = [];
  for (const page of pages) {
    const { files, declared, scans, dirExists, pageDir } = rawScans.get(page.id)!;
    const issues: MigrationIssue[] = [];
    const htmlFiles = files.filter((f) => f.isHtml);
    const sourceFingerprint = sha256Hex([`entry:${normalizeRelPath(page.entry_file || '')}`, ...files.map((f) => `${f.relPath}:${f.sha256}`)].join('\n'));

    const declaredMap = new Map(declared.map((d) => [d.file, d]));
    let mainEntryPath = normalizeRelPath(page.entry_file || '');
    if (!mainEntryPath || !files.some((f) => f.relPath === mainEntryPath)) {
      mainEntryPath = declared[0] && files.some((f) => f.relPath === declared[0]!.file)
        ? declared[0]!.file
        : (htmlFiles.find((f) => !f.isNested)?.relPath ?? '');
    }

    const activeViewHashes = new Map<string, string>();
    const inboundRefs = new Set<string>();
    for (const d of declared) {
      for (const t of scans.get(d.file)?.htmlTargets ?? []) inboundRefs.add(t);
    }

    for (const f of files) {
      if (!f.isHtml) {
        f.verdict = 'view';
        f.verdictReason = 'non_html_asset';
        continue;
      }
      const sc = scans.get(f.relPath)!;
      if (f.relPath === mainEntryPath) {
        if (sc.hasMetaRefresh && sc.metaRefreshTarget && files.some((x) => x.relPath === sc.metaRefreshTarget)) {
          f.verdict = 'alias';
          f.verdictReason = `meta_refresh_to:${sc.metaRefreshTarget}`;
          mainEntryPath = sc.metaRefreshTarget;
        } else {
          f.verdict = 'entry';
          f.verdictReason = 'declared_main_entry';
          activeViewHashes.set(f.sha256, f.relPath);
        }
      } else if (declaredMap.has(f.relPath)) {
        f.verdict = sc.hasMetaRefresh && sc.metaRefreshTarget ? 'alias' : 'view';
        f.verdictReason = sc.hasMetaRefresh && sc.metaRefreshTarget ? `meta_refresh_to:${sc.metaRefreshTarget}` : 'declared_entry_view';
        if (f.verdict === 'view') activeViewHashes.set(f.sha256, f.relPath);
      } else if (sc.hasMetaRefresh && sc.metaRefreshTarget) {
        f.verdict = 'alias';
        f.verdictReason = `meta_refresh_trampoline:${sc.metaRefreshTarget}`;
      } else if (activeViewHashes.has(f.sha256)) {
        f.verdict = 'alias';
        f.verdictReason = `byte_identical_to:${activeViewHashes.get(f.sha256)}`;
      } else if (path.basename(f.relPath).toLowerCase() === 'frozen.html') {
        f.verdict = 'view';
        f.verdictReason = 'd5_promoted_frozen_view';
        activeViewHashes.set(f.sha256, f.relPath);
      } else if (f.isNested) {
        const matches = (globalDeclaredHtmlHashes.get(f.sha256) ?? []).filter((m) => !m.startsWith(`${page.id}:`));
        f.verdict = 'history_only';
        f.verdictReason = matches.length > 0 ? `nested_copy_of:${matches[0]}` : 'nested_legacy_copy_archived';
      } else if (globalDeclaredHtmlHashes.has(f.sha256)) {
        f.verdict = 'history_only';
        f.verdictReason = 'matches_other_alive_page';
      } else if (f.relPath === 'offline.html' || f.relPath === 'web.html') {
        f.verdict = 'history_only';
        f.verdictReason = 'd5_unreferenced_loop_archived';
      } else if (!inboundRefs.has(f.relPath) && /^screen-\d+\.html$|^index\.html$|^u-r\d+\.html$/i.test(f.relPath)) {
        f.verdict = 'history_only';
        f.verdictReason = 'undeclared_legacy_screen_or_trampoline';
      } else if (inboundRefs.has(f.relPath)) {
        f.verdict = 'pending';
        f.verdictReason = 'referenced_but_undeclared';
        issues.push({ code: 'PENDING_FILE', severity: 'warn', message: `Undeclared HTML "${f.relPath}" is referenced by declared entries`, file: f.relPath });
      } else {
        f.verdict = 'orphan';
        f.verdictReason = 'unreferenced_undeclared_html';
      }
    }

    const mainFile = htmlFiles.find((f) => f.relPath === mainEntryPath);
    if (mainFile && mainFile.verdict !== 'entry') {
      mainFile.verdict = 'entry';
      mainFile.verdictReason = 'resolved_main_entry';
    }

    const activeHtmlFiles = htmlFiles.filter((f) => f.verdict === 'entry' || f.verdict === 'view');
    const cssRefs: Array<{ fromFile: string; rawHref: string }> = [];
    const jsRefs: Array<{ fromFile: string; rawSrc: string }> = [];
    let screenConfig: SuriaScreenConfig | null = null;

    for (const f of activeHtmlFiles) {
      const sc = scans.get(f.relPath)!;
      for (const h of sc.cssHrefs) cssRefs.push({ fromFile: f.relPath, rawHref: h });
      for (const s of sc.jsSrcs) jsRefs.push({ fromFile: f.relPath, rawSrc: s });
      if (sc.hasScreenConfig && sc.screenConfigRoutes && !screenConfig) {
        const sortedRoutes = Object.entries(sc.screenConfigRoutes).sort(([a], [b]) => a.localeCompare(b));
        screenConfig = { routesHash: sha256Hex(JSON.stringify(sortedRoutes)).slice(0, 16), routes: sc.screenConfigRoutes, rawFile: f.relPath };
      }
    }

    const { archetype, mountMode, notes } = classifyArchetype(activeHtmlFiles, declared, scans, cssRefs);
    if (!dirExists || activeHtmlFiles.length === 0) {
      issues.push({ code: 'MISSING_SOURCE_HTML', severity: 'error', message: dirExists ? 'No active HTML entry found' : `Page directory missing: ${pageDir}` });
    }
    results.push({ page, pageDir, dirExists, sourceFingerprint, declaredEntries: declared, files, htmlFiles, archetype, archetypeNotes: notes, mountMode, screenConfig, cssRefs, jsRefs, issues });
  }
  return results;
}

function classifyArchetype(
  activeHtmlFiles: CensusFile[],
  declared: DeclaredEntry[],
  scans: Map<string, HtmlQuickScan>,
  cssRefs: Array<{ fromFile: string; rawHref: string }>,
): { archetype: Archetype; mountMode: MountMode; notes: string[] } {
  const notes: string[] = [];
  if (activeHtmlFiles.length <= 1) {
    const sc = activeHtmlFiles[0] ? scans.get(activeHtmlFiles[0].relPath) : undefined;
    const hasLocalCss = cssRefs.some((r) => !r.rawHref.startsWith('http') && !r.rawHref.startsWith('/project-assets/'));
    if (sc?.isModernUiPage && !hasLocalCss) return { archetype: 'modern', mountMode: 'static', notes: ['E: modern ui-page'] };
    return { archetype: 'single', mountMode: 'static', notes: ['single entry'] };
  }

  const activeScans = activeHtmlFiles.map((f) => scans.get(f.relPath)!);
  const scenarioCount = activeScans.filter((s) => s.hasScenario).length;
  const isD = scenarioCount >= 2 || (scenarioCount >= 1 && new Set(activeScans.map((s) => s.bodyFingerprint)).size === 1);
  const isA = activeScans.some((s) => s.hasScreenConfig);
  const isB = declared.some((d) => CRUD_CODES.has(d.code.toUpperCase()))
    || activeScans.some((s) => s.hasToolbarTabs)
    || activeHtmlFiles.some((f) => path.basename(f.relPath).toLowerCase() === 'dialogs.html');
  const activeNames = new Set(activeHtmlFiles.map((f) => f.relPath));
  const isC = activeScans.some((s) => s.htmlTargets.some((t) => activeNames.has(t)));

  const matched = [isD && 'D:scenario', isA && 'A:slice', isB && 'B:crud', isC && 'C:tabs'].filter(Boolean) as string[];
  if (matched.length > 1) notes.push(`conflict_resolved_by_priority:${matched.join('>')}`);
  if (isD) return { archetype: 'scenario', mountMode: 'scenario', notes };
  if (isA) return { archetype: 'slice', mountMode: 'template', notes };
  if (isB) return { archetype: 'crud', mountMode: 'template', notes };
  if (isC) return { archetype: 'tabs', mountMode: 'template', notes };
  return { archetype: 'tabs', mountMode: 'template', notes: ['multi_view_default_tabs'] };
}
