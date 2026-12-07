import path from 'node:path';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';
import MagicString from 'magic-string';
import { VIEW_KEY_RE, type MountMode } from '../../packages/shared/src/prototype-v2/contract.js';
import { type P5Node, getAttr, setAttr } from './chrome-stripper.js';
import type { PageCensus } from './types.js';

export interface PlannedView {
  key: string;
  title: string;
  relPath: string;
  absPath: string;
  isDefault: boolean;
  reviewOnly: boolean;
  mount: MountMode;
}

export function sanitizeViewKey(raw: string, used: Set<string>): string {
  let s = raw.trim().toLowerCase();
  const strippedCode = s.replace(/^[a-z]{1,4}-\d+(?:-v\d+)?[-_]+/i, '');
  if (strippedCode) s = strippedCode;
  s = s.replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (!s || !/^[a-z]/.test(s)) s = `v-${s || 'view'}`;
  if (s.length > 36) s = s.slice(0, 36).replace(/-+$/, '');
  if (s === 'main' && !used.has('default')) s = 'default';

  let candidate = s;
  let idx = 2;
  while (used.has(candidate) || !VIEW_KEY_RE.test(candidate)) {
    const suffix = `-${idx++}`;
    candidate = `${s.slice(0, 40 - suffix.length)}${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

export function deriveViewPlan(census: PageCensus): PlannedView[] {
  const activeFiles = census.htmlFiles.filter((f) => f.verdict === 'entry' || f.verdict === 'view');
  if (activeFiles.length === 0) return [];

  const declaredByFile = new Map(census.declaredEntries.map((d) => [d.file, d]));
  const declaredOrder = new Map(census.declaredEntries.map((d, i) => [d.file, i]));
  const ordered = [...activeFiles].sort((a, b) => {
    if (a.verdict === 'entry' && b.verdict !== 'entry') return -1;
    if (b.verdict === 'entry' && a.verdict !== 'entry') return 1;
    const ia = declaredOrder.get(a.relPath) ?? 9999;
    const ib = declaredOrder.get(b.relPath) ?? 9999;
    return ia - ib || a.relPath.localeCompare(b.relPath);
  });

  const usedKeys = new Set<string>();
  const plans: PlannedView[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const f = ordered[i]!;
    const decl = declaredByFile.get(f.relPath);
    const isDefault = i === 0;
    const baseName = path.basename(f.relPath, '.html').toLowerCase();
    const isDialogs = !isDefault && (baseName === 'dialogs' || decl?.code.toUpperCase() === 'DIALOGS');
    const rawKey = isDefault && ordered.length === 1
      ? 'default'
      : baseName === 'frozen' && !decl
        ? 'frozen'
        : decl?.code || baseName;
    const key = sanitizeViewKey(rawKey, usedKeys);
    f.targetViewKey = key;
    plans.push({
      key,
      title: decl?.title || (baseName === 'frozen' ? '权限暂停' : census.page.title || key),
      relPath: f.relPath,
      absPath: f.absPath,
      isDefault,
      reviewOnly: isDialogs,
      mount: census.mountMode,
    });
  }
  return plans;
}

export function extractScenarioJson(html: string): Record<string, unknown> {
  const m = html.match(/__PROTOTYPE_SCENARIO__\s*=\s*(\{[\s\S]*?\})\s*;?/);
  if (!m) return {};
  try {
    return JSON.parse(m[1]!) as Record<string, unknown>;
  } catch {
    return { raw: m[1]!.slice(0, 500) };
  }
}

export function rewriteViewScriptAst(
  code: string,
  viewKey: string,
  idMap: Map<string, string>,
): { ok: true; wrapped: string } | { ok: false; reason: string } {
  const trimmed = code.trim();
  if (!trimmed) return { ok: true, wrapped: '' };
  if (/\beval\s*\(|\bnew\s+Function\b/.test(trimmed)) {
    return { ok: false, reason: 'uses_eval_or_new_function' };
  }

  let ast: acorn.Program;
  try {
    ast = acorn.parse(trimmed, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  } catch {
    return { ok: false, reason: 'js_parse_error' };
  }

  const ms = new MagicString(trimmed);
  let unsafeReason: string | null = null;

  walk.simple(ast, {
    CallExpression(node: any) {
      const callee = node.callee;
      if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier' && callee.object.name === 'document') {
        const prop = callee.property?.name;
        if (prop === 'getElementById' && node.arguments.length === 1) {
          const arg = node.arguments[0];
          if (arg.type === 'Literal' && typeof arg.value === 'string') {
            const mapped = idMap.get(arg.value) ?? arg.value;
            ms.overwrite(node.start, node.end, `root.querySelector(${JSON.stringify(`#${mapped}`)})`);
          } else {
            unsafeReason = 'dynamic_getElementById';
          }
        } else if ((prop === 'querySelector' || prop === 'querySelectorAll') && node.arguments.length === 1) {
          const arg = node.arguments[0];
          if (arg.type === 'Literal' && typeof arg.value === 'string') {
            let sel = arg.value;
            for (const [oldId, newId] of idMap) {
              sel = sel.replace(new RegExp(`#${oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), `#${newId}`);
            }
            ms.overwrite(node.start, node.end, `root.${prop}(${JSON.stringify(sel)})`);
          } else {
            ms.overwrite(callee.object.start, callee.object.end, 'root');
          }
        } else if (prop === 'addEventListener' && node.arguments.length >= 2) {
          const ev = node.arguments[0];
          if (ev.type === 'Literal' && ev.value === 'DOMContentLoaded') {
            ms.overwrite(ev.start, ev.end, `'persim:view-enter'`);
          }
        }
      }
    },
  });

  if (unsafeReason) return { ok: false, reason: unsafeReason };
  return {
    ok: true,
    wrapped: `window.persim && window.persim.view(${JSON.stringify(viewKey)}, function(root, ctx) {\n${ms.toString()}\n});`,
  };
}

export function collectNodeIds(node: P5Node, out: Set<string>): void {
  const id = getAttr(node, 'id');
  if (id) out.add(id);
  for (const ch of node.childNodes ?? []) collectNodeIds(ch, out);
}

export function rewriteIdsInTree(node: P5Node, idMap: Map<string, string>): void {
  if (idMap.size === 0) return;
  const id = getAttr(node, 'id');
  if (id && idMap.has(id)) setAttr(node, 'id', idMap.get(id)!);

  for (const attrName of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'list']) {
    const val = getAttr(node, attrName);
    if (!val) continue;
    const updated = val.split(/\s+/).map((tok) => idMap.get(tok) ?? tok).join(' ');
    if (updated !== val) setAttr(node, attrName, updated);
  }
  for (const attrName of ['href', 'xlink:href']) {
    const val = getAttr(node, attrName);
    if (val && val.startsWith('#')) {
      const target = val.slice(1);
      if (idMap.has(target)) setAttr(node, attrName, `#${idMap.get(target)!}`);
    }
  }
  for (const ch of node.childNodes ?? []) rewriteIdsInTree(ch, idMap);
}
