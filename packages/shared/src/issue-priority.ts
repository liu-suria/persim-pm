/** Built-in issue categories which block delivery, in both review and engineering. */
export const blockingCategories = ['blocker', 'bug'];

export function issuePriority(category: string): 'p0' | 'p1' {
  return blockingCategories.includes(category) ? 'p0' : 'p1';
}
