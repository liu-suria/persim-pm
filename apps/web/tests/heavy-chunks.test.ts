import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const SRC = join(import.meta.dirname, '../src');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

// mermaid (with its elk and cytoscape layouts, ~2.5 MB) loads only when a diagram is drawn:
// MermaidBlock imports it with import(). A static import would pull it into the screen's chunk.
test('heavy diagram libraries are only imported dynamically', () => {
  const STATIC = /^\s*import\s+(?!type\b)[^;]*?\bfrom\s+['"](mermaid|elkjs|cytoscape)(?:\/[^'"]*)?['"]|^\s*import\s+['"](mermaid|elkjs|cytoscape)['"]/gm;
  const violations: string[] = [];
  for (const file of walk(SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(STATIC)) {
      violations.push(`${relative(SRC, file)}: ${match[0].trim()}`);
    }
  }
  assert.deepEqual(violations, [], `Load these with import() where the diagram renders:\n${violations.join('\n')}`);
});
