/** Look up records by id: one Map from a list, later records winning on a repeated id. */
export function indexById<T extends { id: string }>(items: Iterable<T>): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.id, item);
  return map;
}
