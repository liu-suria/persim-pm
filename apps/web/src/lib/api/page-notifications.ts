import type { PageNotificationRule } from '@persim/shared';
import { requestJson } from './client';

/** A page's notification rules; shared by the workbench spec drawer and the review site panel. */
const rulesPath = (projectId: string, pageId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/notifications`;

export async function listPageNotificationRules(projectId: string, pageId: string): Promise<PageNotificationRule[]> {
  return (await requestJson<{ notifications?: PageNotificationRule[] }>(rulesPath(projectId, pageId))).notifications ?? [];
}

export async function createPageNotificationRule(
  projectId: string,
  pageId: string,
  rule: { channel: string; triggerEvent: string; title: string; bodyTemplate: string; targetPageId: string | null }
): Promise<PageNotificationRule> {
  const data = await requestJson<{ notification: PageNotificationRule }>(rulesPath(projectId, pageId), {
    method: 'POST',
    body: JSON.stringify(rule),
  });
  return data.notification;
}

export async function deletePageNotificationRule(projectId: string, pageId: string, ruleId: string): Promise<void> {
  await requestJson(`${rulesPath(projectId, pageId)}/${encodeURIComponent(ruleId)}`, { method: 'DELETE' });
}
