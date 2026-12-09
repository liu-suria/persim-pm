import { isBuiltin } from 'node:module';
import { posix as path } from 'node:path';
import { parseSync, transformSync } from 'rolldown/utils';

export const roots = ['apps/server/src', 'apps/web/src', 'packages/shared/src'];
// The API process, restore drill and baseline finalize are launched by apps/server/package.json, the browser by
// apps/web/index.html, and the shared package exposes its barrel in package.json#exports.
export const entrypoints = [
  'apps/server/src/index.ts', 'apps/server/src/cli/restore-drill.ts', 'apps/server/src/cli/baseline-finalize.ts',
  'apps/web/src/main.tsx', 'packages/shared/src/index.ts',
];

const coreModules = new Set([
  'auth/workbench-session', 'notifications/delivery', 'review-access/guest-session', 'review-access/snapshot-store',
  'work-orders/brief/work-order-brief', 'mcp/handlers/work-order-relay',
  'templates/endpoint-style-kits', 'versions/version-query', 'workbench-standards/standards',
].map(name => 'apps/server/src/modules/' + name + '.ts'));

const owner = file => roots.find(root => file.startsWith(root + '/'));

const domainOf = file => /^apps\/server\/src\/modules\/([^/]+)\//.exec(file)?.[1];

function projectDomains(files, runtime) {
  const domains = [...new Set(files.map(domainOf).filter(Boolean))].sort();
  const references = new Map(domains.map(domain => [domain, new Map()]));
  for (const [file, dependencies] of runtime) {
    const from = domainOf(file);
    if (!from) continue;
    for (const dependency of dependencies) {
      const to = domainOf(dependency);
      if (!to || from === to) continue;
      const targets = references.get(from);
      targets.set(to, (targets.get(to) ?? 0) + 1);
    }
  }
  const adjacency = new Map(domains.map(domain => [domain, new Set(references.get(domain).keys())]));
  const edges = domains.flatMap(from => [...adjacency.get(from)].sort().map(to => ({
    from, to, references: references.get(from).get(to),
  })));
  return { domains, edges, cycles: runtimeCycles(adjacency).cycles };
}

function literal(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

function literalTargets(node) {
  if (node?.type === 'ConditionalExpression') return [...literalTargets(node.consequent), ...literalTargets(node.alternate)];
  const spec = literal(node);
  return spec ? [spec] : [];
}

function inspect(node, record) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'ImportExpression' || node.type === 'TSImportType') {
    for (const spec of literalTargets(node.source)) record(spec, node.type === 'TSImportType' ? 'type' : 'lazy');
  }
  if (node.type === 'NewExpression' && node.callee.name === 'URL') {
    const [arg, base] = node.arguments;
    if (base?.object?.type === 'MetaProperty' && base.object.meta.name === 'import' &&
        base.object.property.name === 'meta' && base.property.name === 'url') {
      for (const spec of literalTargets(arg)) {
        if (/\.[jt]sx?$/.test(spec)) record(spec, 'module-url');
      }
    }
  }
  for (const child of Object.values(node)) inspect(child, record);
}

function reachable(graph, entries) {
  const seen = new Set(), pending = [...entries];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !graph.has(file)) continue;
    seen.add(file);
    for (const next of graph.get(file)) pending.push(next);
  }
  return seen;
}

// Tarjan's strongly connected components over synchronous module initialization edges.
function runtimeCycles(graph) {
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
  for (const file of graph.keys()) if (!indices.has(file)) visit(file);
  return { cycles, cyclicEdges: cyclicEdges.sort() };
}

export function analyzeModules(sources, entries = entrypoints) {
  const files = [...sources.keys()].sort();
  const edges = [], violations = [], erased = new Set();
  const adjacency = () => new Map(files.map(file => [file, new Set()]));
  const sync = adjacency(), runtime = adjacency(), all = adjacency();
  for (const file of files) {
    const recorded = new Set();
    function record(spec, kind) {
      if (owner(file) === 'packages/shared/src' &&
          (isBuiltin(spec) || /^(?:react|react-dom|fastify|@fastify\/[^/]+)(?:\/|$)/.test(spec))) {
        violations.push(`Shared contract depends on a runtime-specific module: ${file} -> ${spec}`);
      }
      let to;
      if (spec === '@persim/shared') to = 'packages/shared/src/index.ts';
      else if (spec.startsWith('.')) {
        const base = path.join(path.dirname(file), spec.replace(/\.jsx?$/, ''));
        to = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(f => sources.has(f));
        if (!to && !/\.(css|json|svg|png)$/.test(spec)) violations.push(`Unresolved ${file} -> ${spec}`);
      } else if (spec.startsWith('@persim/')) violations.push(`Private workspace import ${file} -> ${spec}`);
      if (!to || !sources.has(to)) return;
      const edgeKey = kind + ':' + to;
      if (recorded.has(edgeKey)) return;
      recorded.add(edgeKey);
      if (owner(file) !== owner(to) && spec !== '@persim/shared') violations.push(`Cross-workspace import ${file} -> ${to}`);
      const fromDomain = domainOf(file), toDomain = domainOf(to);
      if (kind !== 'type' && fromDomain === 'drafts' && toDomain === 'requirements')
        violations.push(`Draft persistence depends on requirement workflows: ${file} -> ${to}`);
      if (kind !== 'type' && fromDomain === 'templates' && toDomain === 'ui-library')
        violations.push(`Template primitives depend on the UI library consumer: ${file} -> ${to}`);
      if (kind !== 'type' && /\/(?:routes|[^/]+-routes)\.tsx?$/.test(to)) {
        if (file === 'apps/server/src/app.ts' && to.startsWith('apps/server/src/modules/'))
          violations.push(`Register domain routes in modules/registry.ts: ${file} -> ${to}`);
        if (coreModules.has(file)) violations.push(`Domain module depends on HTTP registration: ${file} -> ${to}`);
        else if (fromDomain && toDomain && fromDomain !== toDomain)
          violations.push(`Cross-domain HTTP registration dependency: ${file} -> ${to}`);
      }
      edges.push({ from: file, to, kind });
      all.get(file).add(to);
      if (kind !== 'type') runtime.get(file).add(to);
      if (kind === 'runtime') sync.get(file).add(to);
    }
    const source = sources.get(file);
    const { program, errors } = parseSync(file, source);
    // NodeNext elides empty named import/export lists. The transform retains those
    // as side effects, and the AST represents a bare import with the same empty list.
    const emptyLists = program.body.filter(node => node.source && !node.specifiers?.length && (
      node.type === 'ExportNamedDeclaration' || (node.type === 'ImportDeclaration' &&
        source.slice(node.start, node.source.start).replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').includes('{'))
    ));
    let transformSource = source;
    for (const node of emptyLists.toReversed())
      transformSource = transformSource.slice(0, node.start) + ';' + transformSource.slice(node.end);
    const emitted = transformSync(file, transformSource);
    const js = parseSync(file + '.js', emitted.code);
    for (const error of [...errors, ...emitted.errors, ...js.errors]) violations.push(`${file}: ${error.message}`);
    // The TypeScript transform also removes normal imports used only in annotations. Side-effect
    // imports and value re-exports survive. Type declarations may emit only the ES module marker.
    if (js.program.body.every(n => n.type === 'EmptyStatement' || n.type === 'ExportNamedDeclaration' && !n.source &&
        !n.declaration && !n.specifiers.length)) erased.add(file);
    // Match emitted bindings by local name. A value import from a module does not
    // make a second type-only declaration from that same module a runtime edge.
    const emittedImports = new Set(js.program.body.filter(n => n.type === 'ImportDeclaration')
      .flatMap(n => n.specifiers.map(binding => binding.local.name)));
    for (const node of program.body) {
      if (!node.source) continue;
      const spec = node.source.value;
      if (emptyLists.includes(node)) record(spec, 'type');
      else if (node.type === 'ImportDeclaration') {
        if (node.importKind === 'type') record(spec, 'type');
        else if (!node.specifiers.length) record(spec, 'runtime');
        else for (const binding of node.specifiers)
          record(spec, emittedImports.has(binding.local.name) ? 'runtime' : 'type');
      } else if (node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') {
        if (node.exportKind === 'type') record(spec, 'type');
        else if (!node.specifiers?.length) record(spec, 'runtime');
        else for (const binding of node.specifiers)
          record(spec, binding.exportKind === 'type' ? 'type' : 'runtime');
      }
    }
    inspect(program, record);
  }
  for (const entry of entries) if (!sources.has(entry)) violations.push('Missing production entry: ' + entry);
  const commands = 'apps/server/src/modules/work-orders/work-order-commands.ts';
  const orderReaders = [
    'work-order-model/order-access', 'rule-evaluation/method-replays',
    'knowledge/rule-case-evidence', 'requirements/outcome-follow-ups',
  ].map(name => 'apps/server/src/modules/' + name + '.ts');
  for (const reader of orderReaders) {
    if (reachable(runtime, [reader]).has(commands)) {
      violations.push(`Work-order reader loads mutation commands: ${reader} -> ${commands}`);
    }
  }
  const live = reachable(runtime, entries), referenced = reachable(all, entries);
  const orphans = files.filter(file => !(erased.has(file) ? referenced : live).has(file));
  return { files, edges, ...runtimeCycles(sync), domainGraph: projectDomains(files, runtime), orphans, violations };
}
