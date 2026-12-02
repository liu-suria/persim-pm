import { createRequestId } from '../../lib/request-id';
import { readStored } from '../../lib/storage';
import type { api } from '../../lib/api';

export type PublishInput = Parameters<typeof api.createReviewSnapshotAsync>[1];
export type PublicationReceipt = { input: PublishInput & { requestId: string } };
type Record = PublicationReceipt & {
  scope: string;
  createdAt: number;
  openScope?: string;
  imported?: boolean;
};

function previousReceipts(scope: string): PublicationReceipt[] {
  const key = 'persim:snapshot-request:' + scope;
  const values: PublicationReceipt[] = [];
  for (const area of ['session', 'local'] as const) {
    try {
      const value = JSON.parse(readStored(key, area) ?? 'null') as PublicationReceipt | null;
      if (value && typeof value.input?.requestId === 'string' && typeof value.input.versionLabel === 'string')
        values.push(value);
    } catch {
      // IndexedDB is authoritative. A disabled legacy storage area may still allow IndexedDB.
    }
  }
  return values;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('persim-snapshot-publications', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('receipts', { keyPath: ['scope', 'requestId'] });
      store.createIndex('openScope', 'openScope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// The write transaction serializes confirmations from every tab for this origin, including on HTTP.
// Sending the POST only after oncomplete also makes quota and storage failures unambiguous.
export async function findPublication(
  scope: string,
  options: { input?: PublishInput; retire?: string } = {},
) {
  const db = await openDatabase();
  try {
    return await new Promise<{ receipt: PublicationReceipt | null; created: boolean }>((resolve, reject) => {
      const tx = db.transaction('receipts', 'readwrite');
      const store = tx.objectStore('receipts');
      let result: { receipt: PublicationReceipt | null; created: boolean } = {
        receipt: null,
        created: false,
      };
      tx.onabort = () => reject(tx.error ?? Error('无法记录发布请求'));
      tx.oncomplete = () => resolve(result);
      // Retain a tiny tombstone for imported IDs while a prior-version tab can still carry the old slot.
      for (const legacy of previousReceipts(scope)) {
        const id = legacy.input.requestId;
        const read = store.get([scope, id]);
        read.onsuccess = () => {
          if (!read.result)
            store.put({
              scope,
              openScope: scope,
              requestId: id,
              input: legacy.input,
              createdAt: 0,
              imported: true,
            });
        };
      }
      // Queue after all import callbacks (including their writes) before reading the pending list.
      const barrier = store.count();
      barrier.onsuccess = () => {
        const retired = options.retire;
        if (retired) {
          const read = store.get([scope, retired]);
          read.onsuccess = () => {
            const retirement = read.result?.imported
              ? store.put({ scope, requestId: retired, imported: true })
              : store.delete([scope, retired]);
            retirement.onsuccess = choose;
          };
        } else choose();
      };
      function choose() {
        const pending = store.index('openScope').getAll(scope);
        pending.onsuccess = () => {
          const first = (pending.result as Record[]).sort((a, b) => a.createdAt - b.createdAt)[0];
          if (first) {
            result.receipt = { input: first.input };
            return;
          }
          if (!options.input) return;
          const requestId = createRequestId();
          const input = { ...options.input, requestId };
          store.add({ scope, openScope: scope, requestId, input, createdAt: Date.now() });
          result = { receipt: { input }, created: true };
        };
      }
    });
  } finally {
    db.close();
  }
}
