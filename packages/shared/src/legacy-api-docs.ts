/**
 * Importing legacy external API doc links (project_api_docs) as structured contracts. One rule
 * decides both what the import creates and whether the workbench offers the import at all.
 */

export interface LegacyApiDocValue {
  key: string;
  label: string;
  /** The parsed value of the doc: `{ type, url, note | description }`. */
  value: Record<string, unknown>;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Title, link and note of a legacy doc; the title falls back from type to label to key. */
export function legacyApiDocFields(doc: LegacyApiDocValue): { title: string; url: string; note: string } {
  return {
    title: text(doc.value.type) || doc.label.trim() || doc.key.trim(),
    url: text(doc.value.url),
    // A note that exists wins even when blank, as the original import did.
    note: typeof doc.value.note === 'string' ? doc.value.note.trim() : text(doc.value.description),
  };
}

/**
 * The legacy docs an import would turn into contracts, in order: non-empty docs whose key is not
 * already recorded in a contract's `x-legacy-doc-key` and whose title no contract (or earlier doc
 * in the same import) uses yet. Titles and keys compare case-insensitively.
 */
export function legacyApiDocsToImport<T extends LegacyApiDocValue>(
  docs: readonly T[],
  contracts: ReadonlyArray<{ title: string; specText: string }>
): T[] {
  // Untitled contracts count too: an untitled doc imported once must not be imported again.
  const titles = new Set(contracts.map((c) => c.title.trim().toLowerCase()));
  const keys = new Set<string>();
  for (const c of contracts) {
    try {
      const key = (JSON.parse(c.specText) as Record<string, unknown>)['x-legacy-doc-key'];
      if (typeof key === 'string' && key.trim()) keys.add(key.trim().toLowerCase());
    } catch {
      // YAML or other non-JSON specs only take part through their title.
    }
  }
  const out: T[] = [];
  for (const doc of docs) {
    const { title, url, note } = legacyApiDocFields(doc);
    if (!title && !url && !note) continue;
    const key = doc.key.trim().toLowerCase();
    const titleKey = title.toLowerCase();
    if (keys.has(key) || titles.has(titleKey)) continue;
    keys.add(key);
    titles.add(titleKey);
    out.push(doc);
  }
  return out;
}
