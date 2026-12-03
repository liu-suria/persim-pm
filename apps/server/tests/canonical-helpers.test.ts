import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// Each shared helper has one home. A local copy, a renamed alias or a forwarding wrapper elsewhere
// brings back the drift removed here: a same-named safeParseJson that meant parseJsonOr, three names
// for one JSON parser, project lookups that each returned a different subset of the row.
const HOMES: Record<string, string> = {
  resolveProject: '',
  resolveActiveProject: 'apps/server/src/utils/primitives.ts',
  isPlainObject: 'apps/server/src/utils/primitives.ts',
  hasColumn: 'apps/server/src/db/migrations/helpers.ts',
  safeParseJson: 'apps/server/src/utils/json.ts',
  parseJsonOr: 'apps/server/src/utils/json.ts',
  safeJsonParse: '',
};

it('shared server helpers are defined, aliased and re-exported only in their home', () => {
  const repo = join(import.meta.dirname, '../../..');
  const offenders: string[] = [];
  const names = Object.keys(HOMES).join('|');
  const definition = new RegExp(`(?:function|const|let)\\s+(${names})\\b|\\bas\\s+(${names})\\b|=\\s*(parseJsonOr|safeParseJson)\\s*;`, 'g');
  const forwarding = /export\s*\{[^}]*\}\s*from\s*'[^']*utils\/json\.js'/;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(repo.length + 1);
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(definition)) {
        const helper = m[1] ?? m[2] ?? m[3];
        if (HOMES[helper] !== rel) offenders.push(`${rel}: ${m[0]}`);
      }
      if (rel !== 'apps/server/src/utils/primitives.ts' && forwarding.test(text)) offenders.push(`${rel}: re-exports utils/json`);
    }
  };
  walk(join(repo, 'apps/server/src'));
  assert.deepEqual(offenders, []);
});

// A module that re-exports another module's names gives callers two import paths for one thing;
// renames then miss one of them and the domain graph shows an edge that does not exist. The only
// facades are primitives.ts, which AGENTS.md names as the entry for JSON parsing, and the UI library's
// service.ts, the one public surface other domains use for that domain's split store/publication files.
const FACADES = new Set(['utils/primitives.ts', 'modules/ui-library/service.ts']);
it('server modules do not forward exports from other modules', () => {
  const root = join(import.meta.dirname, '../src');
  const offenders: string[] = [];
  const forward = /^export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+'[^']+'/gm;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith('.ts')) continue;
      const rel = path.slice(root.length + 1);
      if (FACADES.has(rel)) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(forward)) offenders.push(`${rel}: ${m[0]}`);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
