import { expect, type APIRequestContext, type PlaywrightWorkerArgs } from '@playwright/test';

/**
 * v2.18: once the instance has any workbench account, issuing a project token needs a signed-in
 * admin / PM (even with auth off). Tests issue tokens through this helper so their order does not
 * matter.
 */
export async function issueDevToken(
  request: APIRequestContext,
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string | undefined,
  projectId: string,
  data: { label: string; track: string }
): Promise<string> {
  await request.post('/api/workbench-users', { data: { username: 'e2e_token_pm', password: 'Suria-Test-2026', role: 'pm' } });
  const signer = await playwright.request.newContext({ baseURL });
  expect((await signer.post('/api/auth/login', { data: { username: 'e2e_token_pm', password: 'Suria-Test-2026' } })).ok()).toBe(true);
  const issued = await (await signer.post(`/api/projects/${projectId}/dev-tokens`, { data })).json();
  await signer.dispose();
  const token = (issued.token ?? issued.devToken?.token) as string;
  expect(token).toMatch(/^suria_dev_/);
  return token;
}
