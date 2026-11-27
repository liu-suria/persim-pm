import { expect, type APIRequestContext } from '@playwright/test';

/**
 * v2.18.3: a release freezes confirmed content only. Tests confirm every requirement the way a
 * person would (confirm-all with its preview), then publish.
 */
export async function confirmAllAndPublish(request: APIRequestContext, pid: string, note = 'e2e') {
  const reqs = (await (await request.get(`/api/projects/${pid}/requirements`)).json()) as Array<{ id: string }> | { requirements: Array<{ id: string }> };
  const list = Array.isArray(reqs) ? reqs : reqs.requirements;
  for (const r of list) {
    const preview = await (await request.get(`/api/requirements/${r.id}/confirm-all/preview`)).json();
    const done = await request.post(`/api/requirements/${r.id}/confirm-all`, { data: preview });
    expect(done.ok(), `confirm-all ${r.id}: ${await done.text()}`).toBeTruthy();
  }
  const res = await request.post(`/api/projects/${pid}/snapshots`, { data: { note, activate: true, acknowledgeUnconfirmed: true } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res;
}
