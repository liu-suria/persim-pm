import { createHash } from 'node:crypto';
import { parseSync } from 'rolldown/utils';

const ignoredFields = new Set(['start', 'end', 'loc', 'range', 'raw', 'typeAnnotation', 'returnType']);
function normalizedField(key, value) {
  if (ignoredFields.has(key)) return undefined;
  return typeof value === 'bigint' ? { bigint: String(value) } : value;
}

// Matching syntax is a review candidate. Callers, permissions and closure variables can differ.
export function findDuplicateBodies(sources) {
  let functionBodies = 0;
  const byBody = new Map();
  for (const [file, source] of [...sources].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const { program, errors } = parseSync(file, source);
    if (errors.length) throw new Error(`Cannot scan ${file}: ${errors[0].message}`);
    function visit(node, parent) {
      if (!node || typeof node !== 'object') return;
      if (node.body?.type === 'BlockStatement' &&
          ['FunctionDeclaration', 'ArrowFunctionExpression', 'FunctionExpression'].includes(node.type)) {
        functionBodies++;
        const body = source.slice(node.body.start, node.body.end);
        const lines = body.split('\n').length;
        if (lines >= 5 && body.length >= 160) {
          const fingerprint = createHash('sha256').update(JSON.stringify(node.body, normalizedField)).digest('hex');
          const sites = byBody.get(fingerprint) ?? [];
          const symbol = node.id?.name ?? parent?.id?.name ?? parent?.key?.name ?? '(callback)';
          sites.push({ file, line: source.slice(0, node.body.start).split('\n').length, symbol, lines });
          byBody.set(fingerprint, sites);
        }
      }
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) {
          for (const item of child) visit(item, node);
        } else {
          visit(child, node);
        }
      }
    }
    visit(program);
  }
  const groups = [...byBody.values()].filter(sites => new Set(sites.map(site => site.file)).size > 1);
  return { files: sources.size, functionBodies, groups };
}
