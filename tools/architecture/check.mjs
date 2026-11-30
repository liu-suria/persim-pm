import { readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { domainCycleViolations } from './domain-cycles.mjs';
import { analyzeModules, roots } from './graph.mjs';

const sources = new Map();
for (const root of roots) {
  for (const name of readdirSync(root, { recursive: true })) {
    if (!/\.tsx?$/.test(name) || name.endsWith('.d.ts')) continue;
    const file = path.join(root, name);
    sources.set(file, readFileSync(file, 'utf8'));
  }
}
if (process.argv.includes('--duplicates')) {
  const { findDuplicateBodies } = await import('./duplicate-bodies.mjs');
  console.log(JSON.stringify(findDuplicateBodies(sources), null, 2));
} else {
  const { files, edges, cycles, domainGraph, cyclicEdges, orphans, violations } = analyzeModules(sources);
  const domainBaseline = JSON.parse(readFileSync(new URL('./domain-cycle-baseline.json', import.meta.url), 'utf8'));
  violations.push(...domainCycleViolations(domainGraph, domainBaseline));
  if (process.argv.includes('--graph')) {
    console.log(JSON.stringify({ files, edges, cycles, orphans, domainGraph }, null, 2));
  } else if (process.argv.includes('--list-cycles')) {
    console.log(cyclicEdges.join('\n'));
  } else {
    for (const edge of cyclicEdges) violations.push('Cyclic dependency: ' + edge);
    for (const file of orphans) violations.push('Unreachable production module: ' + file);
    console.log(`${files.length} source modules, ${cycles.length} cyclic groups, ${cyclicEdges.length} cyclic edges, ${orphans.length} unreachable modules`);
  }
  if (violations.length) {
    console.error(violations.join('\n'));
    process.exitCode = 1;
  }
}
