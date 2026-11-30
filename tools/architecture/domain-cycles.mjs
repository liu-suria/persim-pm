// Only directions inside the same strongly connected component participate in a domain cycle.
export function domainCycleViolations({ cycles, edges }, baseline) {
  const component = new Map();
  for (const group of cycles) for (const domain of group) component.set(domain, group);
  const current = new Set(
    edges.filter(({ from, to }) => component.has(from) && component.get(from) === component.get(to))
      .map(({ from, to }) => from + ' -> ' + to)
  );
  const allowed = new Set(Object.entries(baseline).flatMap(([from, targets]) =>
    targets.map(to => from + ' -> ' + to)
  ));
  return [
    ...[...current].filter(edge => !allowed.has(edge)).sort().map(edge => 'New cyclic domain dependency: ' + edge),
    ...[...allowed].filter(edge => !current.has(edge)).sort().map(edge => 'Remove retired domain cycle allowance: ' + edge),
  ];
}
