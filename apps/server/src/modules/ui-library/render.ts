import type { DatabaseSync } from 'node:sqlite';
import { fillEndpointSlots } from '@persim/shared';
import { loadSingleEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { compileLibraryCss, getPublishedSnapshot, libraryRuntimeJs } from './service.js';

/** Theme CSS for rendering a prototype page: endpoint style kit + its published UI library. */
export function endpointRenderCss(db: DatabaseSync, projectId: string, endpointId: string | null | undefined): string | undefined {
  if (!endpointId) return undefined;
  const kit = loadSingleEndpointStyleKit(db, projectId, endpointId);
  if (!kit) return undefined;
  const snap = getPublishedSnapshot(db, endpointId);
  return snap ? `${kit.compiledCss}\n${compileLibraryCss(snap.doc)}` : kit.compiledCss;
}

/** Fills `data-slot="endpoint.logo|endpoint.name|project.name"` with the page's endpoint identity. */
export function fillPageIdentity(db: DatabaseSync, projectId: string, endpointId: string | null | undefined, html: string): string {
  if (!html.includes('data-slot')) return html;
  const row = db
    .prepare(
      `SELECT p.name AS project, e.name AS endpoint, e.logo_url AS logo
       FROM projects p LEFT JOIN endpoints e ON e.id = ? AND e.project_id = p.id WHERE p.id = ?`
    )
    .get(endpointId ?? '', projectId) as { project: string; endpoint: string | null; logo: string | null } | undefined;
  if (!row) return html;
  return fillEndpointSlots(html, { projectName: row.project, endpointName: row.endpoint ?? row.project, logoUrl: row.logo });
}

/** Identity slots of a frozen review snapshot use the names captured with it, never live data. */
export function frozenPageIdentity(
  catalog: { projectName?: string; endpoints?: Array<Record<string, unknown>> } | undefined,
  endpointId: string | null,
  html: string
): string {
  if (!html.includes('data-slot') || !catalog || typeof catalog.projectName !== 'string') return html;
  const ep = catalog.endpoints?.find(e => String(e.id) === endpointId);
  return fillEndpointSlots(html, {
    projectName: catalog.projectName,
    endpointName: ep ? String(ep.name ?? '') || catalog.projectName : catalog.projectName,
    logoUrl: ep && typeof ep.logo_url === 'string' ? ep.logo_url : null
  });
}

/** Published library runtime (icons, interaction helpers) for an endpoint, or ''. */
export function endpointRuntimeJs(db: DatabaseSync, endpointId: string | null | undefined): string {
  if (!endpointId) return '';
  const snap = getPublishedSnapshot(db, endpointId);
  return snap ? libraryRuntimeJs(snap.doc) : '';
}

/** Adds the library runtime at the end of the page (before </body> when there is one). */
export function withLibraryRuntime(html: string, js: string): string {
  if (!js) return html;
  const tag = `<script data-ui-runtime>${js.replace(/<\/script/gi, '<\\/script')}</script>`;
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at === -1 ? html + tag : html.slice(0, at) + tag + html.slice(at);
}
