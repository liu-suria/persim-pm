import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { TodoItem, TodoItemKind } from '@persim/shared';
import { blockingCategories } from '../dev-collab/issue-priority.js';

const priorityRank: Record<string, number> = { p0: 0, p1: 1, p2: 2 };
type Position = [rank: number, time: string, kind: string, id: string];

function position(item: TodoItem): Position {
  return [priorityRank[item.priority] ?? 1, item.createdAt, item.kind, item.id];
}
function descending(left: string, right: string) {
  return left === right ? 0 : left > right ? -1 : 1;
}
function compare(a: Position, b: Position) {
  return a[0] - b[0] || descending(a[1], b[1]) || descending(a[2], b[2]) || descending(a[3], b[3]);
}
export function readTodoPage(query: { limit?: string; cursor?: string; kind?: string }) {
  const { cursor, kind } = query;
  const paged = query.limit !== undefined || cursor !== undefined || kind !== undefined;
  const limit = Number(query.limit ?? 30);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw Object.assign(new Error('每页条数须在 1 至 100 之间'), { statusCode: 400 });
  }
  const kinds: TodoItemKind[] = [
    'owner_decision', 'work_order_review', 'work_order_scope', 'open_annotation',
    'open_dev_issue', 'outcome_review', 'review_verdict',
  ];
  if (kind !== undefined && !kinds.some(candidate => candidate === kind)) {
    throw Object.assign(new Error('待办类型无效'), { statusCode: 400 });
  }
  let after: Position | undefined;
  if (cursor !== undefined) {
    try {
      const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      if (!Array.isArray(parsed) || parsed.length !== 4 || ![0, 1, 2].includes(parsed[0]) ||
          !parsed.slice(1).every(value => typeof value === 'string') || !kinds.includes(parsed[2])) {
        throw new Error('Invalid cursor');
      }
      after = parsed as Position;
    } catch {
      throw Object.assign(new Error('待办翻页位置无效'), { statusCode: 400 });
    }
  }
  return { limit, kind, after, paged };
}
type TodoPage = ReturnType<typeof readTodoPage>;

/** Count the entire authorized set but only hydrate issues needed for this page. */
export function issueWindow<T extends { id: string }>(
  db: DatabaseSync, select: string, params: SQLInputValue[],
  kind: 'open_annotation' | 'open_dev_issue', page: TodoPage,
) {
  const after = page.after;
  const maxRows = page.kind && page.kind !== kind ? 0 : page.limit + (page.paged ? 1 : 0);
  const rows = db.prepare(`WITH scoped AS (
      SELECT source.*, CASE WHEN category IN (SELECT value FROM json_each(?)) THEN 0 ELSE 1 END AS urgency
      FROM (${select}) source
    ), entries AS (
      SELECT * FROM scoped ${after ? 'WHERE (-urgency, created_at, ?, id) < (?, ?, ?, ?)' : ''}
      ORDER BY urgency, created_at DESC, id DESC LIMIT ?
    )
    SELECT totals.count AS total, entries.* FROM (SELECT COUNT(*) AS count FROM scoped) totals
    LEFT JOIN entries ON 1`).all(JSON.stringify(blockingCategories), ...params,
      ...(after ? [kind, -after[0], after[1], after[2], after[3]] : []),
      maxRows);
  return {
    total: Number(rows[0].total),
    rows: rows.filter(row => row.id !== null) as unknown as T[],
  };
}

export function finishTodoPage(items: TodoItem[], page: TodoPage) {
  const sorted = items.filter(item => (!page.kind || item.kind === page.kind) &&
    (!page.after || compare(position(item), page.after) > 0)).sort((a, b) => compare(position(a), position(b)));
  if (!page.paged) return { items: sorted };
  const result = sorted.slice(0, page.limit);
  const last = result.at(-1);
  const nextCursor = sorted.length > page.limit && last ? Buffer.from(JSON.stringify(position(last))).toString('base64url') : null;
  return { items: result, nextCursor };
}
