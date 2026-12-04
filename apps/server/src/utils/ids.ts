import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export function createId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Hex SHA-256 of text (UTF-8) or bytes: the one content digest compared across snapshots, assets and archives. */
export function sha256(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export function slugify(input: string, fallback = 'project'): string {
  const ascii = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (ascii.length >= 2) return ascii;
  return `${fallback}-${randomUUID().slice(0, 6)}`;
}

export function nextSequentialCode(
  db: DatabaseSync,
  table: 'requirements' | 'pages',
  projectId: string,
  prefix: string
): string {
  const rows = db
    .prepare(`SELECT code FROM ${table} WHERE project_id = ?`)
    .all(projectId) as Array<{ code: string }>;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escapedPrefix}-(\\d+)$`);
  let max = 0;
  for (const row of rows) {
    const match = pattern.exec(row.code);
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num > max) {
        max = num;
      }
    }
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export function allocateNextRequirementCode(
  db: DatabaseSync,
  projectId: string,
  explicitPrefix?: string
): string {
  let configuredPrefix = String(explicitPrefix ?? '').trim().toUpperCase();
  if (!configuredPrefix) {
    try {
      const proj = db
        .prepare('SELECT requirement_code_prefix FROM projects WHERE id = ?')
        .get(projectId) as { requirement_code_prefix?: string } | undefined;
      configuredPrefix = String(proj?.requirement_code_prefix ?? '').trim().toUpperCase();
    } catch {
      configuredPrefix = '';
    }
  }

  const rows = db
    .prepare('SELECT code FROM requirements WHERE project_id = ?')
    .all(projectId) as Array<{ code: string }>;

  const prefixStats = new Map<string, { count: number; maxNum: number; padWidth: number }>();
  const genericPattern = /^([A-Za-z][A-Za-z0-9_]*)-(\d+)$/;

  for (const row of rows) {
    const code = String(row.code ?? '').trim();
    const match = genericPattern.exec(code);
    if (!match) continue;
    const pfx = match[1].toUpperCase();
    const digits = match[2];
    const num = Number.parseInt(digits, 10);
    if (!Number.isFinite(num)) continue;
    const prev = prefixStats.get(pfx);
    if (!prev) {
      prefixStats.set(pfx, { count: 1, maxNum: num, padWidth: digits.length });
    } else {
      prev.count += 1;
      if (num > prev.maxNum) prev.maxNum = num;
      if (digits.length > prev.padWidth) prev.padWidth = digits.length;
    }
  }

  let chosenPrefix = configuredPrefix;
  if (!chosenPrefix) {
    // Prefer any non-REQ project-specific prefix (e.g. GM) over fallback REQ
    let bestCustom: { pfx: string; count: number } | null = null;
    for (const [pfx, st] of prefixStats.entries()) {
      if (pfx === 'REQ') continue;
      if (!bestCustom || st.count > bestCustom.count) {
        bestCustom = { pfx, count: st.count };
      }
    }
    if (bestCustom) {
      chosenPrefix = bestCustom.pfx;
    } else {
      chosenPrefix = 'REQ';
    }
  }

  const stat = prefixStats.get(chosenPrefix);
  const nextNum = (stat?.maxNum ?? 0) + 1;
  const padWidth = stat ? Math.max(2, stat.padWidth) : chosenPrefix === 'REQ' ? 3 : 2;
  return `${chosenPrefix}-${String(nextNum).padStart(padWidth, '0')}`;
}
