import type { DatabaseSync } from 'node:sqlite';
import { CommandError } from '../../../utils/command.js';
import { clampInt } from '../../../utils/primitives.js';
import { getDesignReferenceDetail, searchDesignReferences } from '../../design-references/service.js';
import { toolResult, type ProductToolResult } from './shared.js';

const DESIGN_REFERENCE_GUARDRAIL =
  '仅作排版层次、微交互节奏与避坑参考；落地时必须严格遵守当前项目的色板 Token、端控件库与 Atomic v2 门禁，严禁照搬外部裸色或外部壳结构。';

export function handleSearchDesignReferences(db: DatabaseSync, args: Record<string, unknown>): ProductToolResult {
  const query = typeof args.query === 'string' ? args.query : undefined;
  const category = typeof args.category === 'string' ? args.category : undefined;
  const sourceId = typeof args.sourceId === 'string' ? args.sourceId : undefined;
  const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
  const pinnedOnly = args.pinnedOnly === true;
  const limit = clampInt(args.limit, 1, 15, 8);
  const offset = clampInt(args.offset, 0, 10_000, 0);

  const res = searchDesignReferences(db, {
    query,
    category,
    sourceId,
    projectId,
    pinnedOnly,
    limit,
    offset
  });

  return toolResult({
    total: res.total,
    categories: res.categories,
    items: res.items.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.categoryZh || item.category,
      categorySlug: item.categorySlug,
      creator: item.creator,
      tags: item.tagsZh.length ? item.tagsZh : item.tags,
      summary: item.summary,
      sourceUrl: item.sourceUrl,
      pinned: item.pinned,
      hasDetail: item.hasDetail
    })),
    tip: '调用 get_design_reference(id) 可获取完整设计拆解 Markdown 与避坑指南。'
  });
}

export async function handleGetDesignReference(
  db: DatabaseSync,
  args: Record<string, unknown>
): Promise<ProductToolResult> {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) {
    return toolResult({ error: 'id is required' }, true);
  }
  try {
    const detail = await getDesignReferenceDetail(db, id);
    return toolResult({
      id: detail.id,
      title: detail.title,
      category: detail.categoryZh || detail.category,
      categorySlug: detail.categorySlug,
      creator: detail.creator,
      sourceUrl: detail.sourceUrl,
      cardUrl: detail.cardUrl,
      posterUrl: detail.posterUrl,
      videoUrl: detail.videoUrl,
      tags: detail.tagsZh.length ? detail.tagsZh : detail.tags,
      summary: detail.summary,
      detailMarkdown: detail.detailMarkdown,
      detailFetchedAt: detail.detailFetchedAt,
      guardrail: DESIGN_REFERENCE_GUARDRAIL
    });
  } catch (err) {
    if (err instanceof CommandError) {
      return toolResult({ error: err.message, status: err.statusCode }, true);
    }
    throw err;
  }
}

export const DESIGN_REFERENCE_TOOLS = [
  {
    name: 'search_design_references',
    description: 'Search synced and custom UI/UX design references (compact cards). Call get_design_reference(id) for full breakdown.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword to match title, summary, tags, or creator' },
        category: { type: 'string', description: 'Category slug or label' },
        sourceId: { type: 'string', description: 'Filter by source ID' },
        projectId: { type: 'string', description: 'Optional project ID/slug to include pinned state' },
        pinnedOnly: { type: 'boolean', description: 'When true with projectId, return only pinned references' },
        limit: { type: 'integer', minimum: 1, maximum: 15, description: 'Default 8, max 15' },
        offset: { type: 'integer', minimum: 0 }
      }
    }
  },
  {
    name: 'get_design_reference',
    description: 'Get full Markdown design breakdown for a design reference by id (lazily fetched and cached).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Design reference ID' }
      },
      required: ['id']
    }
  }
] as const;
