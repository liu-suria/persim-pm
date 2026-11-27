import { extractPageCopyBundle } from '../../ai-governance/lint-guards.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

export function handleExtractPageCopyBundle(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const pageId = String(args.pageId ?? '').trim();
  if (!pageId) {
    return toolResult({ error: 'pageId is required' }, true);
  }
  const pageProj = ctx.db
    .prepare('SELECT project_id FROM pages WHERE id = ? AND deleted_at IS NULL')
    .get(pageId) as { project_id: string } | undefined;
  if (!pageProj) {
    return toolResult({ error: `Page not found: ${pageId}` }, true);
  }
  if (ctx.auth.tokenProjectId && pageProj.project_id !== ctx.auth.tokenProjectId) {
    return toolResult({ error: '目标项目超出当前产品令牌的授权范围' }, true);
  }
  const bundle = extractPageCopyBundle(ctx.db, pageId, ctx.assetsRootDir);
  if (!bundle) {
    return toolResult({ error: `Page not found: ${pageId}` }, true);
  }
  return toolResult(bundle);
}
