import type { Row, Snapshot, SnapshotItem } from './snapshot-content.js';

function mapManifestItemToRow(item: SnapshotItem, kind: 'pages' | 'requirements'): Row {
  if (kind === 'requirements') {
    const rawPrdScore = item.prdScore !== undefined ? item.prdScore : item.prd_score;
    return {
      id: item.id,
      project_id: item.projectId ?? item.project_id,
      endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
      code: item.code,
      title: item.title,
      status: item.status ?? 'confirmed',
      priority: item.priority ?? 'p1',
      doc_mode:
        item.docMode === 'quick_spec' || item.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
      summary: item.summary ?? '',
      prd_score: rawPrdScore === null || rawPrdScore === undefined ? null : Number(rawPrdScore),
      confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
      confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
      review_status: item.reviewStatus ?? item.review_status ?? 'ready',
      updated_at: item.updatedAt ?? item.updated_at ?? ''
    };
  }

  const rawReusable = item.isReusable !== undefined ? item.isReusable : item.is_reusable;
  return {
    id: item.id,
    project_id: item.projectId ?? item.project_id,
    requirement_id: item.requirementId ?? item.requirement_id ?? '',
    endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
    code: item.code,
    base_code: item.baseCode ?? item.base_code ?? '',
    version_num: Number(item.versionNum ?? item.version_num ?? 1),
    legacy_code: item.legacyCode ?? item.legacy_code ?? '',
    change_role: item.changeRole ?? item.change_role ?? 'new',
    change_note: item.changeNote ?? item.change_note ?? '',
    spec_md: item.specMd ?? item.spec_md ?? '',
    is_reusable: rawReusable ? 1 : 0,
    title: item.title,
    entry_file: item.entryFile ?? item.entry_file ?? 'index.html',
    menu_path: item.menuPath ?? item.menu_path ?? '',
    canonical_key: item.canonicalKey ?? item.canonical_key ?? '',
    source_page_id:
      item.sourcePageId !== undefined ? item.sourcePageId : (item.source_page_id ?? null),
    entries: Array.isArray(item.entries) ? item.entries : [],
    sort_order: Number(item.sortOrder ?? item.sort_order ?? 0),
    confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
    confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
    review_status: item.reviewStatus ?? item.review_status ?? 'ready',
    updated_at: item.updatedAt ?? item.updated_at ?? ''
  };
}

/**
 * Frozen rows of one kind. `onlyRequirementId` (pages only) keeps just that requirement's pages
 * and skips mapping/merging every other page (v2.17: single-requirement spec pack export).
 */
export function snapshotRows(
  snapshot: Pick<Snapshot, 'manifest'>,
  kind: 'pages' | 'requirements',
  onlyRequirementId?: string
): Row[] {
  const allItems = Array.isArray(snapshot.manifest[kind]) ? snapshot.manifest[kind] : [];
  const itemRequirementId = (item: SnapshotItem) => String(item.requirementId ?? item.requirement_id ?? '');
  const manifestItems = onlyRequirementId === undefined
    ? allItems
    : allItems.filter(item => itemRequirementId(item) === onlyRequirementId);
  const allCatalogRows = snapshot.manifest.catalog?.[kind];
  if (!allCatalogRows) {
    return manifestItems.map(item => mapManifestItemToRow(item, kind));
  }
  const itemById = new Map(manifestItems.map(item => [String(item.id), item]));
  const catalogRows = onlyRequirementId === undefined
    ? allCatalogRows
    : allCatalogRows.filter(row => row.requirement_id == null
        ? itemById.has(String(row.id))
        : String(row.requirement_id) === onlyRequirementId);
  return catalogRows.map(row => {
    const fallbackItem = itemById.get(String(row.id));
    if (!fallbackItem) return row;
    const mappedFallback = mapManifestItemToRow(fallbackItem, kind);
    const merged: Row = { ...mappedFallback, ...row };
    if (kind === 'pages' && !Array.isArray(merged.entries)) {
      merged.entries = Array.isArray(fallbackItem.entries) ? fallbackItem.entries : [];
    }
    return merged;
  });
}
