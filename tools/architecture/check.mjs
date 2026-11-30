import { readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { parseSync } from 'rolldown/utils';

const roots = ['apps/server/src', 'apps/web/src', 'packages/shared/src'];
const files = new Set(roots.flatMap(root =>
  readdirSync(root, { recursive: true }).filter(name => /\.tsx?$/.test(name)).map(name => path.join(root, name))
).sort());
const edges = [];
const violations = [];
const owner = file => roots.find(root => file.startsWith(root + '/'));

const coreModules = new Set([
  'auth/workbench-session', 'notifications/delivery', 'review/guest-session', 'review/snapshot-rows',
  'templates/endpoint-style-kits', 'versions/version-query', 'workbench-standards/standards',
].map(name => 'apps/server/src/modules/' + name + '.ts'));

function record(from, spec, kind) {
  let to;
  if (spec === '@persim/shared') to = 'packages/shared/src/index.ts';
  else if (spec.startsWith('.')) {
    const base = path.join(path.dirname(from), spec.replace(/\.jsx?$/, ''));
    to = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(f => files.has(f));
    if (!to && !/\.(css|json|svg|png)$/.test(spec)) violations.push(`Unresolved ${from} -> ${spec}`);
  } else if (spec.startsWith('@persim/')) violations.push(`Private workspace import ${from} -> ${spec}`);
  if (!to) return;
  if (owner(from) !== owner(to) && spec !== '@persim/shared') violations.push(`Cross-workspace import ${from} -> ${to}`);
  if (from === 'apps/server/src/app.ts' && kind !== 'type' &&
      to.startsWith('apps/server/src/modules/') && /\/(?:routes|[^/]+-routes)\.ts$/.test(to)) {
    violations.push(`Register domain routes in modules/registry.ts: ${from} -> ${to}`);
  }
  if (kind !== 'type' && coreModules.has(from) && /\/(?:routes|[^/]+-routes)\.tsx?$/.test(to)) {
    violations.push(`Domain module depends on HTTP registration: ${from} -> ${to}`);
  }
  edges.push({ from, to, kind });
}

// Inspect lazy imports and Worker URLs separately from synchronous module initialization.
function inspectExpression(node, from) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'ImportExpression' && typeof node.source.value === 'string') record(from, node.source.value, 'lazy');
  if (node.type === 'NewExpression' && node.callee.name === 'URL' && node.arguments[1]?.object?.type === 'MetaProperty') {
    const arg = node.arguments[0];
    for (const value of arg.type === 'ConditionalExpression' ? [arg.consequent, arg.alternate] : [arg]) {
      if (typeof value.value === 'string' && /\.[jt]s$/.test(value.value)) record(from, value.value, 'module-url');
    }
  }
  for (const child of Object.values(node)) inspectExpression(child, from);
}

for (const file of files) {
  const { module, program, errors } = parseSync(file, readFileSync(file, 'utf8'));
  for (const error of errors) violations.push(`${file}: ${error.message}`);
  for (const item of module.staticImports) {
    record(file, item.moduleRequest.value, item.entries.length && item.entries.every(e => e.isType) ? 'type' : 'runtime');
  }
  for (const item of module.staticExports) {
    for (const e of item.entries) if (e.moduleRequest) record(file, e.moduleRequest.value, e.isType ? 'type' : 'runtime');
  }
  inspectExpression(program, file);
}

const graph = new Map([...files].map(file => [file, new Set()]));
for (const {from, to, kind} of edges) if (kind === 'runtime') graph.get(from).add(to);

// Tarjan's strongly connected components identify every edge that participates in a runtime cycle.
const indices = new Map(), low = new Map(), stack = [], active = new Set();
const cycles = [], cyclicEdges = [];
function visit(file) {
  indices.set(file, indices.size);
  low.set(file, indices.get(file));
  active.add(file);
  stack.push(file);
  for (const next of graph.get(file)) {
    if (!indices.has(next)) {
      visit(next);
      low.set(file, Math.min(low.get(file), low.get(next)));
    } else if (active.has(next)) low.set(file, Math.min(low.get(file), indices.get(next)));
  }
  if (indices.get(file) !== low.get(file)) return;
  const members = new Set();
  let top;
  do {
    top = stack.pop();
    members.add(top);
    active.delete(top);
  } while (top !== file);
  if (members.size === 1 && !graph.get(file).has(file)) return;
  cycles.push([...members].sort());
  for (const from of members) for (const to of graph.get(from)) if (members.has(to)) cyclicEdges.push(from + ' -> ' + to);
}
for (const file of files) if (!indices.has(file)) visit(file);
cyclicEdges.sort();

if (process.argv.includes('--graph')) {
  console.log(JSON.stringify({ files: [...files], edges, cycles }, null, 2));
} else if (process.argv.includes('--list-cycles')) {
  console.log(cyclicEdges.join('\n'));
} else {
  for (const edge of cyclicEdges) violations.push('Cyclic dependency: ' + edge);
  console.log(`${files.size} source modules, ${cycles.length} cyclic groups, ${cyclicEdges.length} cyclic edges`);
}
if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
}
