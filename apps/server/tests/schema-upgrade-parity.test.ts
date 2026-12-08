import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// A table that an upgrade step creates must end up with every column a fresh install has:
// either in the step's CREATE TABLE or through a later ADD COLUMN. Otherwise upgraded
// databases silently lack columns that new ones carry, and data copied between them breaks.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tsFiles = (dir: string) => readdirSync(new URL(dir, import.meta.url)).filter(f => f.endsWith('.ts')).sort();
// The fresh-install schema lives in schema.ts and the schema/ folder it composes.
const schema = ['../src/db/schema.ts', ...tsFiles('../src/db/schema/').map(f => '../src/db/schema/' + f)].map(read).join('\n');
// Upgrade steps live in migrations/ (one file per period); migrations.ts only runs them in order.
const stepFiles = tsFiles('../src/db/migrations/').filter(f => f !== 'helpers.ts');
const migrations = ['../src/db/migrations.ts', ...tsFiles('../src/db/migrations/').map(f => '../src/db/migrations/' + f)].map(read).join('\n');
// Upgrade steps may delegate to helpers next to migrations.ts; their ADD COLUMNs count too.
const upgradeSources = [
  ...tsFiles('../src/db/').filter(f => f !== 'schema.ts').map(f => '../src/db/' + f),
  ...tsFiles('../src/db/migrations/').map(f => '../src/db/migrations/' + f)
].map(read).join('\n');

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

test('the parity check reads every migration step file and the whole fresh schema', () => {
  assert.ok(stepFiles.length >= 4, 'migration step files found: ' + stepFiles.join(', '));
  assert.ok(tableColumns(schema).size >= 50, 'fresh schema tables parsed: ' + tableColumns(schema).size);
  for (const file of stepFiles) {
    const source = read('../src/db/migrations/' + file);
    const exported = [...source.matchAll(/export const (STEPS_\w+)\s*:\s*SchemaMigrationStep\[\]/g)].map(m => m[1]);
    assert.equal(exported.length, 1, `${file} exports exactly one STEPS_ list`);
    const name = exported[0];
    assert.match(read('../src/db/migrations.ts'), new RegExp(`\\.\\.\\.${name}\\b`), `${file}: ${name} is run by runSchemaMigrations`);
    assert.match(read('./migration-step-freeze.test.ts'), new RegExp(`\\.\\.\\.${name}\\b`), `${file}: ${name} is pinned by the freeze test`);
  }
});

test('columns of a fresh install reach upgraded databases through the migration steps', () => {
  const fresh = tableColumns(schema);
  const created = tableColumns(migrations);
  assert.ok(created.size > 0, 'tables created by migration steps were parsed');
  const gaps: string[] = [];
  let compared = 0;
  for (const [table, columns] of created) {
    const want = fresh.get(table);
    if (!want) continue;
    compared++;
    const added = new Set([
      ...[...upgradeSources.matchAll(new RegExp(`ALTER TABLE ${table} ADD COLUMN (\\w+)`, 'g'))].map(m => m[1]),
      ...[...upgradeSources.matchAll(new RegExp(`\\(db,\\s*'${table}',\\s*'(\\w+)'`, 'g'))].map(m => m[1]),
      // Step-local helpers such as addColumnIfMissing('table', 'column', definition).
      ...[...upgradeSources.matchAll(new RegExp(`\\w*[Cc]olumn\\w*\\(\\s*'${table}',\\s*'(\\w+)'`, 'g'))].map(m => m[1]),
    ]);
    for (const col of want) if (!columns.has(col) && !added.has(col)) gaps.push(`${table}.${col}`);
  }
  assert.ok(compared >= 10, 'tables both created by a step and in the fresh schema: ' + compared);
  assert.deepEqual(gaps, []);
});
