import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// A table that an upgrade step creates must end up with every column a fresh install has:
// either in the step's CREATE TABLE or through a later ADD COLUMN. Otherwise upgraded
// databases silently lack columns that new ones carry, and data copied between them breaks.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const schema = read('../src/db/schema.ts');
const migrations = read('../src/db/migrations.ts');
// Upgrade steps may delegate to helpers next to migrations.ts; their ADD COLUMNs count too.
const upgradeSources = readdirSync(new URL('../src/db/', import.meta.url))
  .filter(f => f.endsWith('.ts') && f !== 'schema.ts')
  .map(f => read('../src/db/' + f))
  .join('\n');

function tableColumns(src: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const m of src.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\s*\);/g)) {
    const cols = out.get(m[1]) ?? new Set<string>();
    for (const line of m[2].split('\n')) {
      const col = /^\s*([a-z_][a-z0-9_]*)\s+[A-Z]/.exec(line)?.[1];
      if (col) cols.add(col);
    }
    out.set(m[1], cols);
  }
  return out;
}

test('columns of a fresh install reach upgraded databases through the migration steps', () => {
  const fresh = tableColumns(schema);
  const gaps: string[] = [];
  for (const [table, created] of tableColumns(migrations)) {
    const want = fresh.get(table);
    if (!want) continue;
    const added = new Set([
      ...[...upgradeSources.matchAll(new RegExp(`ALTER TABLE ${table} ADD COLUMN (\\w+)`, 'g'))].map(m => m[1]),
      ...[...upgradeSources.matchAll(new RegExp(`\\(db,\\s*'${table}',\\s*'(\\w+)'`, 'g'))].map(m => m[1]),
    ]);
    for (const col of want) if (!created.has(col) && !added.has(col)) gaps.push(`${table}.${col}`);
  }
  assert.deepEqual(gaps, []);
});
