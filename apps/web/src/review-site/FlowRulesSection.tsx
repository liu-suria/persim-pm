import type { PageFlowRule } from '@persim/shared';

/**
 * Deletes a legacy review flow rule with optimistic descendant/version checks.
 * The legacy FlowRulesSection UI was retired in v1.2.5 in favor of FlowStoryboardCanvas;
 * this client helper is preserved for API contract compatibility and regression tests.
 */
export async function deleteReviewFlowRule(projectId: string, ruleId: string, rules: PageFlowRule[]) {
  const expectedDescendantIds: string[] = [];
  const queue = [ruleId];
  while (queue.length) {
    const parent = queue.shift()!;
    for (const r of rules) {
      if (r.parentRuleId === parent && !expectedDescendantIds.includes(r.id)) {
        expectedDescendantIds.push(r.id);
        queue.push(r.id);
      }
    }
  }
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/flow-rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedDescendantIds,
      expectedVersions: Object.fromEntries(
        [ruleId, ...expectedDescendantIds].map(id => [id, rules.find(r => r.id === id)?.updatedAt ?? ''])
      ),
    }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    if (res.status === 409) {
      throw new Error('这条规则在发布后又改过（或草稿里新增了分支），为避免误删未发布的内容，请到工作台草稿中确认后再删除。');
    }
    if (res.status === 428) {
      throw new Error('页面内容已更新，请刷新页面后再删除。');
    }
    throw new Error(error.message || error.error || `删除失败 (${res.status})`);
  }
  const { affectedRuleIds } = (await res.json()) as { affectedRuleIds: string[] };
  const deleted = new Set(affectedRuleIds);
  return rules.filter(rule => !deleted.has(rule.id));
}
