import type { DatabaseSync } from 'node:sqlite';

export function normalizeCodePrefix(raw: string | null | undefined, fallbackKind?: string, fallbackCode?: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (cleaned) return cleaned;

  const codeUpper = String(fallbackCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (codeUpper === 'USER' || codeUpper === 'CUSTOMER' || codeUpper === 'CLIENT') return 'C';
  if (codeUpper === 'TECHNICIAN' || codeUpper === 'MASTER' || codeUpper === 'STAFF') return 'M';
  if (codeUpper === 'ADMIN' || codeUpper === 'OPS' || codeUpper === 'OP') return 'OP';
  if (codeUpper === 'PARTNER' || codeUpper === 'SP' || codeUpper === 'PROVIDER') return 'SP';

  switch (fallbackKind) {
    case 'miniprogram':
      return 'C';
    case 'mobile':
      return 'M';
    case 'desktop':
      return 'OP';
    case 'h5':
      return 'H5';
    case 'tablet':
      return 'PAD';
    default:
      return codeUpper.slice(0, 4) || 'PG';
  }
}

export function parseBaseCodeAndVersion(code: string): { baseCode: string; versionNum: number | null } {
  const trimmed = String(code ?? '').trim();
  const match = /^([A-Za-z][A-Za-z0-9_-]*?)-v(\d+)$/i.exec(trimmed);
  if (match) {
    return {
      baseCode: match[1].toUpperCase(),
      versionNum: Math.max(1, Number(match[2]))
    };
  }
  return { baseCode: trimmed, versionNum: null };
}

export function getEndpointPrefix(db: DatabaseSync, endpointId: string | null | undefined): string {
  if (!endpointId) return 'PG';
  const ep = db
    .prepare('SELECT code, kind, code_prefix FROM endpoints WHERE id = ?')
    .get(endpointId) as { code: string; kind: string; code_prefix?: string | null } | undefined;
  if (!ep) return 'PG';
  return normalizeCodePrefix(ep.code_prefix, ep.kind, ep.code);
}

export function allocateNextBaseCode(db: DatabaseSync, projectId: string, endpointId: string | null | undefined, explicitPrefix?: string): string {
  const prefix = explicitPrefix
    ? normalizeCodePrefix(explicitPrefix)
    : getEndpointPrefix(db, endpointId);
  const rows = endpointId
    ? (db
        .prepare('SELECT base_code, code FROM pages WHERE project_id = ? AND endpoint_id = ?')
        .all(projectId, endpointId) as Array<{ base_code: string | null; code: string }>)
    : (db
        .prepare('SELECT base_code, code FROM pages WHERE project_id = ?')
        .all(projectId) as Array<{ base_code: string | null; code: string }>);

  const re = new RegExp(`^${prefix}-(\\d+)(?:-v\\d+)?$`, 'i');
  let maxSeq = 0;
  for (const r of rows) {
    for (const candidate of [r.base_code, r.code]) {
      if (!candidate) continue;
      const m = re.exec(candidate.trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
  }
  return `${prefix}-${String(maxSeq + 1).padStart(3, '0')}`;
}

export function allocateNextVersionNum(
  db: DatabaseSync,
  projectId: string,
  endpointId: string | null | undefined,
  baseCode: string
): number {
  const normalizedBase = baseCode.trim().toUpperCase();
  if (!normalizedBase) return 1;
  const rows = endpointId
    ? (db
        .prepare('SELECT version_num, code FROM pages WHERE project_id = ? AND endpoint_id = ? AND (UPPER(base_code) = ? OR UPPER(code) LIKE ?)')
        .all(projectId, endpointId, normalizedBase, `${normalizedBase}-V%`) as Array<{ version_num: number | null; code: string }>)
    : (db
        .prepare('SELECT version_num, code FROM pages WHERE project_id = ? AND (UPPER(base_code) = ? OR UPPER(code) LIKE ?)')
        .all(projectId, normalizedBase, `${normalizedBase}-V%`) as Array<{ version_num: number | null; code: string }>);

  let maxVer = 0;
  for (const r of rows) {
    const vn = Number(r.version_num ?? 0);
    if (vn > maxVer) maxVer = vn;
    const parsed = parseBaseCodeAndVersion(r.code);
    if (parsed.baseCode.toUpperCase() === normalizedBase && parsed.versionNum && parsed.versionNum > maxVer) {
      maxVer = parsed.versionNum;
    }
  }
  return maxVer + 1;
}

export function formatVersionedCode(baseCode: string, versionNum: number): string {
  return `${baseCode.trim().toUpperCase()}-v${Math.max(1, Math.floor(versionNum))}`;
}

/**
 * Called when a page receives a subsequent milestone confirmation (milestone version >= 2).
 * Only bumps pages that participate in the versioned base_code scheme (base_code non-empty).
 */
export function bumpPageVersionOnReconfirm(
  db: DatabaseSync,
  pageId: string,
  ts: string
): { bumped: boolean; code: string; versionNum: number } | null {
  const page = db
    .prepare('SELECT id, project_id, endpoint_id, code, base_code, version_num FROM pages WHERE id = ?')
    .get(pageId) as
    | { id: string; project_id: string; endpoint_id: string | null; code: string; base_code: string | null; version_num: number | null }
    | undefined;
  if (!page) return null;

  let baseCode = (page.base_code ?? '').trim().toUpperCase();
  if (!baseCode) {
    const parsed = parseBaseCodeAndVersion(page.code);
    if (parsed.versionNum !== null) {
      baseCode = parsed.baseCode;
    }
  }
  if (!baseCode) {
    return { bumped: false, code: page.code, versionNum: Number(page.version_num ?? 1) };
  }

  const nextVer = allocateNextVersionNum(db, page.project_id, page.endpoint_id, baseCode);
  const nextCode = formatVersionedCode(baseCode, nextVer);
  db.prepare(
    `UPDATE pages
     SET base_code = ?, version_num = ?, code = ?, updated_at = ?
     WHERE id = ?`
  ).run(baseCode, nextVer, nextCode, ts, pageId);

  return { bumped: true, code: nextCode, versionNum: nextVer };
}
