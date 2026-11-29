/** Built-in issue categories which block delivery, in both review and engineering. */
export const blockingCategories = ['blocker', 'bug'];

export function issuePriority(category: string) {
  return blockingCategories.includes(category) ? 'p0' : 'p1';
}
