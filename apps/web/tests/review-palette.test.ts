import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const SRC = join(import.meta.dirname, '../src');

// Warm-white neutrals that are shared tokens (canvas, wash, subtle, line*, ink*) and the exact Tailwind
// slate/stone steps. Written as hex in a colour utility they drift from the palette; use the token class.
const TOKEN_HEXES = [
  'f5f4f0', 'faf9f6', 'efede8', 'f0eeea', 'ece9e2', 'e7e5e0', 'e2dfd8', 'd6d3cd',
  '1c1917', '292524', '44403c', '57534e', '78716c', 'a8a29e', 'e7e5e4', 'f5f5f4',
  'f8fafc', 'f1f5f9', 'e2e8f0', 'cbd5e1', '94a3b8', '64748b', '475569', '334155', '1e293b', '0f172a',
];
const HEX_UTILITY = new RegExp(
  String.raw`\b(?:bg|text|border(?:-[trblxy])?|divide|ring|placeholder|from|via|to|outline)-\[#(${TOKEN_HEXES.join('|')})\]`,
  'gi',
);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

test('palette: colour utilities use the shared tokens instead of their hex values', () => {
  const violations: string[] = [];
  for (const file of walk(SRC)) {
    for (const match of readFileSync(file, 'utf8').matchAll(HEX_UTILITY)) {
      violations.push(`${relative(SRC, file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(violations, [], `Use bg-canvas / bg-wash / border-line* / text-ink* or the slate/stone class:\n${violations.join('\n')}`);
});
