import { expect, test } from '@playwright/test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '../apps/web/src/components/ui/Button';
import { WorkOrderBriefModal } from '../apps/web/src/pages/work-orders/WorkOrderBriefModal';
import { VersionDiffModal } from '../apps/web/src/pages/requirements-workspace/WorkspaceModals';
import { VersionsTab } from '../apps/web/src/pages/review-delivery/VersionsTab';
import { scopePagesToRequirements } from '../apps/web/src/review-site/page-directory';
import { AnnotationDrawer } from '../apps/web/src/review-site/AnnotationDrawer';
import type { ComponentProps } from 'react';
import { openCommandPalette } from './support/command-palette';

const project = '/?project=persim-demo&tab=';
const noop = () => {};

test('C03 account creation sends the selected scope once and reconciles an incomplete receipt', async ({ page }) => {
  await page.route('**/api/workbench-users', route => route.fulfill({ json: { users: [] } }));
  await page.goto('/?tab=system');
  await page.getByRole('button', { name: '工作台账号' }).click();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: '创建账号' }) });
  await form.getByLabel('用户名').fill('scope_test');
  await form.getByLabel('角色').selectOption('reviewer');
  await form.getByLabel('初始密码').fill('TestFixture839!');
  await form.getByLabel('仅指定项目').check();
  const checkbox = form.getByRole('checkbox').first();
  await checkbox.check();
  const request = page.waitForRequest(r => r.url().endsWith('/workbench-users') && r.method() === 'POST');
  await form.getByRole('button', { name: '创建账号' }).click();
  const body = (await request).postDataJSON();
  expect(body.projectScopeMode).toBe('selected');
  expect(body.projectIds).toHaveLength(1);
  await expect(page.getByText(/服务端未返回本次操作的账号信息/)).toBeVisible();
  await expect(form.getByLabel('用户名')).toHaveValue('scope_test');
  await page.getByRole('button', { name: '重新读取账号列表' }).click();
  await expect(form.getByRole('button', { name: '创建账号' })).toBeEnabled();
});

test('C04 a failed authorization refresh never opens the cached PRD', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' },
    authenticated: true, authType: 'member', member: { id: 'member', role: 'pm', canViewPrd: true }
  } }));
  await page.addInitScript(() => localStorage.setItem('suria:review-cache:v276:proj:member:formal', JSON.stringify({
    ts: Date.now(), data: { requirements: [{ id: 'restricted', title: 'Removed title', previewMarkdown: 'Removed text' }], pages: [], activeSnapshot: { id: 'snap' } }
  })));
  await page.route('**/review-data?**', route => route.fulfill({ status: 503, json: { error: '请重试' } }));
  await page.goto('/?mode=formal-review&prd=restricted');
  await expect(page.getByText('请重试')).toBeVisible();
  await expect(page.getByText('Removed title')).toHaveCount(0);
});

test('C04b the review site shows cached data only after the server confirms it', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' },
    authenticated: true, authType: 'member', member: { id: 'member', role: 'pm', canViewPrd: true }
  } }));
  await page.addInitScript(() => localStorage.setItem('suria:review-cache:v276:proj:member:formal', JSON.stringify({
    ts: Date.now(), etag: '"old-scope"',
    data: { project: { id: 'proj', name: 'Review', summary: '' }, requirements: [{ id: 'restricted', title: 'Removed title', previewMarkdown: 'Removed text' }], pages: [], activeSnapshot: { id: 'snap' } }
  })));
  let answer: () => void = () => {};
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.route('**/review-data?**', async route => {
    await answered;
    await route.fulfill({ status: 503, json: { error: '请重试' } });
  });
  const asked = page.waitForRequest('**/review-data?**');
  await page.goto('/?mode=formal-review');
  expect((await asked).headers()['if-none-match']).toBe('"old-scope"');
  await expect(page.getByText('Removed title')).toHaveCount(0);
  answer();
  await expect(page.getByText('请重试')).toBeVisible();
  await expect(page.getByText('Removed title')).toHaveCount(0);

  // Once the server answers 304 for the same ETag, the cached copy is the confirmed one.
  await page.unroute('**/review-data?**');
  await page.route('**/review-data?**', route => route.fulfill({ status: 304, headers: { ETag: '"old-scope"' } }));
  await page.reload();
  await expect(page.getByText('Removed title').first()).toBeVisible();
});

test('C04c a refresh withdraws what the member may have lost and keeps what they typed', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' }, authenticated: true,
    authType: 'member', member: { id: 'member', username: 'm', displayName: '成员', role: 'pm', canViewPrd: true }
  } }));
  let phase: 'wide' | 'failing' | 'narrow' = 'wide';
  await page.route('**/review-data?**', route => {
    if (phase === 'failing') return route.fulfill({ status: 503, json: { error: '请重试' } });
    return route.fulfill({ json: {
      project: { id: 'proj', name: 'Review', summary: '' }, pages: [], activeSnapshot: { id: 'snap' },
      requirements: phase === 'wide' ? [{ id: 'restricted', title: 'Removed title', previewMarkdown: 'Removed text' }] : []
    } });
  });
  const commentReads = { failing: 0, narrow: 0 };
  await page.route('**/api/projects/*/annotations', route => {
    if (phase !== 'wide') commentReads[phase]++;
    return route.fulfill({ json: { annotations: phase !== 'wide' ? [] : [{
      id: 'ann_out', projectId: 'proj', targetType: 'project', content: 'Out of scope comment',
      status: 'open', authorName: '成员', createdAt: '2026-12-03T00:00:00Z', comments: []
    }] } });
  });
  await page.goto('/?mode=formal-review');
  await expect(page.getByText('Removed title').first()).toBeVisible();
  await page.getByRole('button', { name: '评论', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '全局评论' });
  await expect(drawer.getByText('Out of scope comment')).toBeVisible();
  await drawer.getByPlaceholder('输入针对本项目的全局评论...').fill('未发送的草稿');
  await drawer.getByRole('button', { name: '关闭评论' }).click();

  // The refresh fails: nothing the member may have lost stays readable, and no comments are read.
  phase = 'failing';
  await page.getByRole('button', { name: '账号：成员' }).click();
  await page.getByRole('button', { name: '刷新评审数据' }).click();
  await expect(page.getByText('请重试')).toBeVisible();
  await expect(page.getByText('Removed title')).toHaveCount(0);
  expect(commentReads.failing).toBe(0);

  // The retry succeeds under the narrowed scope: comments are read again, once, and the draft is back.
  phase = 'narrow';
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect.poll(() => commentReads.narrow).toBe(1);
  await page.getByRole('button', { name: '评论', exact: true }).click();
  await expect(drawer.getByText('Out of scope comment')).toHaveCount(0);
  await expect(drawer.getByPlaceholder('输入针对本项目的全局评论...')).toHaveValue('未发送的草稿');
});

test('C04d a sign-in made in another tab drops the previous viewer\'s unsent drafts', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' }, authenticated: true,
    authType: 'member', member: { id: 'member', username: 'm', displayName: '成员', role: 'pm', canViewPrd: true }
  } }));
  // Cookies are shared by tabs: the server names whom it answered for, and that changes under the page.
  let viewer = 'aaaaaaaaaaaaaaaa';
  await page.route('**/review-data?**', route => route.fulfill({
    headers: { 'X-Review-Viewer': viewer },
    json: { project: { id: 'proj', name: 'Review', summary: '' }, pages: [], requirements: [], activeSnapshot: { id: 'snap' } }
  }));
  await page.route('**/api/projects/*/annotations', route => route.fulfill({ json: { annotations: [] } }));
  await page.goto('/?mode=formal-review');
  await page.getByRole('button', { name: '评论', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '全局评论' });
  const box = drawer.getByPlaceholder('输入针对本项目的全局评论...');
  await box.fill('上一位的草稿');
  await drawer.getByRole('button', { name: '关闭评论' }).click();

  // Same viewer: a refresh keeps the draft.
  await page.getByRole('button', { name: '账号：成员' }).click();
  await page.getByRole('button', { name: '刷新评审数据' }).click();
  await page.getByRole('button', { name: '评论', exact: true }).click();
  await expect(box).toHaveValue('上一位的草稿');
  await drawer.getByRole('button', { name: '关闭评论' }).click();

  // Another account signed in elsewhere: while the answer is on its way the drafts cannot be opened,
  // and once it names another viewer they are gone.
  viewer = 'bbbbbbbbbbbbbbbb';
  let answer: () => void = () => {};
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.unroute('**/review-data?**');
  await page.route('**/review-data?**', async route => {
    await answered;
    await route.fulfill({
      headers: { 'X-Review-Viewer': viewer },
      json: { project: { id: 'proj', name: 'Review', summary: '' }, pages: [], requirements: [], activeSnapshot: { id: 'snap' } }
    });
  });
  await page.getByRole('button', { name: '账号：成员' }).click();
  await page.getByRole('button', { name: '刷新评审数据' }).click();
  await page.getByRole('button', { name: '评论', exact: true }).click({ timeout: 2000 }).catch(() => {});
  await expect(page.getByText('上一位的草稿')).toHaveCount(0);
  await expect(page.getByPlaceholder('输入针对本项目的全局评论...')).toHaveCount(0);
  answer();
  // A click made while loading may open the drawer once the data is confirmed; either way it is empty.
  // The queued click can open the drawer a moment later (the page behind it then turns inert), so
  // open it only while it is still closed and settle on the drawer itself.
  await expect(async () => {
    if (!(await box.isVisible())) await page.getByRole('button', { name: '评论', exact: true }).click({ timeout: 1000 });
    await expect(box).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(box).toHaveValue('');
});

test('C04g a hover-opened top-bar menu stays open when its button is then clicked', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' }, authenticated: true,
    authType: 'member', member: { id: 'member', username: 'm', displayName: '成员', role: 'pm', canViewPrd: true }
  } }));
  await page.route('**/review-data?**', route => route.fulfill({
    json: { project: { id: 'proj', name: 'Review', summary: '' }, pages: [], requirements: [], activeSnapshot: { id: 'snap' } }
  }));
  await page.route('**/api/projects/*/annotations', route => route.fulfill({ json: { annotations: [] } }));
  await page.goto('/?mode=formal-review');
  const account = page.getByRole('button', { name: '账号：成员' });
  const refresh = page.getByRole('button', { name: '刷新评审数据' });
  await account.hover();
  await expect(refresh).toBeVisible();
  await account.click();
  await expect(refresh).toBeVisible();
  // A second click on a menu the click now owns closes it.
  await account.click();
  await expect(refresh).toHaveCount(0);
});

test('C04e a late send receipt keeps text typed after the send, even when it reads the same', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: 'proj', slug: 'proj', name: 'Review' }, authenticated: true,
    authType: 'member', member: { id: 'member', username: 'm', displayName: '成员', role: 'pm', canViewPrd: true }
  } }));
  await page.route('**/review-data?**', route => route.fulfill({
    json: { project: { id: 'proj', name: 'Review', summary: '' }, pages: [], requirements: [], activeSnapshot: { id: 'snap' } }
  }));
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/projects/*/annotations', async route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { annotations: [] } });
    await held;
    return route.fulfill({ json: { annotation: {
      id: 'ann_sent', projectId: 'proj', targetType: 'project', content: '同一句话', status: 'open',
      authorName: '成员', createdAt: '2026-12-03T00:00:00Z', comments: []
    } } });
  });
  await page.goto('/?mode=formal-review');
  await page.getByRole('button', { name: '评论', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '全局评论' });
  const box = drawer.getByPlaceholder('输入针对本项目的全局评论...');
  await box.fill('同一句话');
  const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('/annotations'));
  await drawer.locator('form').evaluate(form => (form as HTMLFormElement).requestSubmit());
  await sent;
  // Typed again while the send is in flight, ending on the same words: it is new text.
  await box.fill('改一下');
  await box.fill('同一句话');
  release();
  await expect(drawer.getByText('同一句话').first()).toBeVisible();
  await expect(box).toHaveValue('同一句话');
});

test('C04f the form names the pinned page and sends there, whatever page is selected now', () => {
  const pageOf = (id: string, code: string, title: string) => ({ id, code, title, projectId: 'p', requirementId: 'r', endpointId: null }) as never;
  const render = (pages: never[]) => renderToStaticMarkup(createElement(AnnotationDrawer, {
    open: true, onClose: noop, projectId: 'p', brandColor: '#000', canViewPrd: true, targetUnavailable: false, linkedId: null,
    selection: { type: 'page', id: 'page_b' }, targetTitle: 'Version B', targetCode: 'P-B',
    pages, defaultAuthorName: '成员', authorRole: 'pm',
    pendingPin: { pageId: 'page_a', xPct: 40, yPct: 60 },
    annotations: [], setAnnotations: noop, fetchAnnotations: async () => {}, loading: false, error: '',
  } as unknown as ComponentProps<typeof AnnotationDrawer>));
  const both = render([pageOf('page_a', 'P-A', 'Version A'), pageOf('page_b', 'P-B', 'Version B')]);
  expect(both).toContain('提交到：P-A · Version A');
  expect(both).not.toContain('Version B');
  const revoked = render([pageOf('page_b', 'P-B', 'Version B')]);
  expect(revoked).toContain('原页面已不可见');
  expect(revoked).not.toContain('Version A');
});

test('C05 a failed endpoint change hides the previous library editor', async ({ page }) => {
  await page.goto(project + 'settings&section=ui-library');
  const endpoints = page.getByRole('tablist', { name: '选择产品端' }).getByRole('tab');
  await expect(endpoints.first()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: '创建界面库' })).toBeVisible();
  await page.route('**/endpoints/*/ui-library', route => route.fulfill({ status: 503, json: { error: '端读取失败' } }));
  await endpoints.nth(1).click();
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '创建界面库' })).toHaveCount(0);
});

test('C06 a mismatched relay cannot be displayed or copied', () => {
  const props: ComponentProps<typeof WorkOrderBriefModal> = {
    open: true, workOrderId: 'B', orderTitle: 'B', briefData: { workOrderId: 'A', relayPrompt: 'foreign relay' } as ComponentProps<typeof WorkOrderBriefModal>['briefData'],
    briefBusy: false, briefCopied: false, briefPreviewMode: 'relay', onChangeMode: noop, onRefresh: async () => null, onCopied: noop, onNotify: noop, onClose: noop
  };
  const html = renderToStaticMarkup(createElement(WorkOrderBriefModal, props));
  expect(html.includes('foreign relay')).toBe(false);
  expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>)[\s\S])*复制接力指令/);
});

test('C07 a draft survives both viewport transitions', async ({ page }) => {
  await page.goto('/?tab=standards');
  const editor = page.locator('main textarea').first();
  await editor.fill('跨断点保留草稿');
  for (const width of [850, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(editor).toHaveValue('跨断点保留草稿');
  }
});

test('C08 module failure preserves navigation and provides recovery', async ({ page }) => {
  await page.route('**/pages/WorkbenchStandardsPage.tsx*', route => route.abort());
  await page.goto('/?tab=standards');
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
  await expect(page.locator('aside')).toBeVisible();
  await page.getByRole('button', { name: '全部项目', exact: true }).first().click();
  await expect(page.getByRole('main').getByRole('heading', { name: '全部项目' })).toBeVisible();
});

test('C09 export choices use the active snapshot catalog', async ({ page }) => {
  await page.route('**/export/spec-pack?**', route => {
    expect(new URL(route.request().url()).searchParams.get('expectedSnapshot')).toBe('frozen');
    expect(new URL(route.request().url()).searchParams.get('requirementId')).toBe('frozen-only');
    return route.fulfill({ contentType: 'text/html', body: '<article class="block" data-requirement-id="frozen-only"><h3>REQ-F · 快照内</h3><pre class="doc">已定稿</pre></article><article class="block"><pre class="doc">接口契约</pre></article>' });
  });
  await page.route('**/review-data?**', route => route.fulfill({ json: { activeSnapshot: { id: 'frozen', versionLabel: 'v1' }, requirements: [{ id: 'frozen-only', code: 'REQ-F', title: '快照内', confirmedVersion: 1 }] } }));
  await page.goto(project + 'delivery-audit');
  const select = page.locator('main select').last();
  await expect(select.locator('option')).toHaveCount(2);
  await select.selectOption('frozen-only');
  await expect(page.getByRole('link', { name: '下载交付包' })).toHaveAttribute('href', /^blob:/);
  await select.selectOption('');
  await page.route('**/export/spec-pack?**', route => route.fulfill({ contentType: 'text/html', body: '<article data-requirement-id="a-different-id"></article>' }));
  await select.selectOption('frozen-only');
  await expect(page.getByRole('alert')).toContainText('未包含所选需求');
  await expect(page.locator('a[download]').filter({ hasText: '下载交付包' })).not.toHaveAttribute('href', /.+/);
});

test('C10 a long PRD insertion preserves unchanged lines', () => {
  const original = Array.from({ length: 1000 }, (_, i) => 'line ' + i).join('\n');
  const html = renderToStaticMarkup(createElement(VersionDiffModal, {
    open: true, kind: 'prd', title: 'diff', previousDraft: { content: original } as NonNullable<ComponentProps<typeof VersionDiffModal>['previousDraft']>,
    currentContent: 'inserted\n' + original, milestones: [], onClose: noop
  }));
  expect(html.includes('+1 新增')).toBe(true);
  expect(html.includes('1000 行未变更')).toBe(true);
});

test('C11 legacy QA is in progress in the workbench', () => {
  const html = renderToStaticMarkup(createElement(VersionsTab, {
    projectId: 'p', versions: [{ id: 'v', code: 'v1', title: 'v1', status: 'planned', requirementIds: ['r'] }] as ComponentProps<typeof VersionsTab>['versions'],
    requirements: [{ id: 'r', reviewStatus: 'qa' }] as ComponentProps<typeof VersionsTab>['requirements'],
    onNotify: noop, onRefresh: async () => {}, onShareVersion: noop
  }));
  expect(html.includes('开发中 1')).toBe(true);
});

test('C12 a link expires on screen and G01 legacy delivery tabs stay selectable', async ({ page }) => {
  const now = new Date();
  await page.clock.install({ time: now });
  await page.route('**/api/projects/*/guest-links', route => route.fulfill({ json: { links: [{ id: 'expiry', expiresAt: new Date(+now + 60000).toISOString() }] } }));
  await page.goto(project + 'delivery-audit');
  const count = page.getByRole('button', { name: /生效中客户分享链接/ });
  await expect(count).toContainText('1条');
  await page.clock.fastForward(61000);
  await expect(count).toContainText('0条');
  const tab = page.getByRole('tab', { name: '客户分享链接' });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});

test('C33 a loading button is disabled and announces its busy state', () => {
  const html = renderToStaticMarkup(createElement(Button, { loading: true, disabled: false }));
  expect(html).toContain('disabled=""');
  expect(html).toContain('aria-busy="true"');
});

for (const dialog of ['copy', 'guide']) {
  test('G04 ' + dialog + ' dialog offers a retry after a failed load', async ({ page }) => {
    const resource = dialog === 'copy' ? '**/fixture/copy-bundle' : '**/fixture/review-agent-guide';
    await page.route(resource, route => route.fulfill({ status: 503, json: { error: '暂时不可用' } }));
    await page.goto('/#' + dialog);
    await page.addScriptTag({ type: 'module', url: '/@fs' + process.cwd() + '/e2e/support/review-dialogs.tsx' });
    const retry = page.locator('.ui-overlay').getByRole('button', { name: '重试' });
    await expect(retry).toBeVisible();
    const request = page.waitForRequest(r => r.url().includes(dialog === 'copy' ? 'copy-bundle' : 'review-agent-guide'));
    await retry.click();
    await request;
  });
}

test('G02 work order actions stay below the shell header', async ({ page, request }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects;
  const pid = projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const created = await (await request.post('/api/projects/' + pid + '/work-orders', { data: { title: '吸顶检查', goal: '检查操作栏' } })).json();
  await page.goto(project + 'work-orders&wo=' + (created.workOrder ?? created).id);
  const back = page.getByRole('button', { name: '返回列表' });
  await expect(back).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 350));
  expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(52);
});

test('G03 guest login is outside the interactive canvas', async ({ page }) => {
  await page.route('**/api/site-context*', route => route.fulfill({ json: { mode: 'formal-review',
    authenticated: true, authType: 'guest', project: { id: 'guest-project', slug: 'guest', name: 'Guest' }, guest: { linkId: 'link' } } }));
  await page.route('**/review-data?**', route => route.fulfill({ json: { requirements: [], pages: [], activeSnapshot: { id: 'snap' } } }));
  await page.goto('/?mode=formal-review');
  const login = page.getByRole('button', { name: '成员登录', exact: true });
  await expect(login).toBeVisible();
  const box = (await login.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('main').first().boundingBox())!.y);
});

test('G05 mobile prototype offers confirmation without an unused save action', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const item = data.pages[0];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(project + 'requirements&req=' + item.requirementId + '&page=' + item.id);
  await expect(page.getByRole('button', { name: '确认定稿', exact: true }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: '保存修改', exact: true })).toHaveCount(0);
});

test('C05 failed policy selection clears the previous project rules', async ({ page }) => {
  await page.route('**/api/projects', async route => {
    const original = await (await route.fetch()).json();
    await route.fulfill({ json: { projects: [...original.projects, { ...original.projects[0], id: 'second', name: '第二项目' }] } });
  });
  await page.route('**/ai-governance/projects/second/policy', route => route.fulfill({ status: 503, json: { error: '读取失败' } }));
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: '工单执行规则与检查' }).click();
  const save = page.getByRole('button', { name: /保存《先问清单》/ });
  await expect(save).toBeEnabled();
  await page.locator('select').filter({ has: page.locator('option[value="second"]') }).selectOption('second');
  await expect(save).toBeDisabled();
  await expect(page.locator('textarea').first()).toHaveValue('');
});

for (const resource of ['site-context', 'auth/me', 'projects']) {
  test('C16-C17 ' + resource + ' recovers without displaying a false empty state', async ({ page }) => {
    const url = '**/api/' + resource;
    await page.route(url, route => route.fulfill({ status: 503, json: { error: '暂时无法读取' } }));
    await page.goto('/?tab=projects');
    await expect(page.getByRole('alert')).toContainText('暂时无法读取');
    await expect(page.getByRole('heading', { name: '全部项目' })).toHaveCount(0);
    await page.unroute(url);
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByRole('heading', { name: '全部项目' })).toBeVisible();
  });
}

test('C19-C21 filter, collapsed selector and history retain the selected requirement', async ({ page, request }) => {
  const pid = (await (await request.get('/api/projects')).json()).projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const rows = (await (await request.get('/api/projects/' + pid + '/requirements')).json()).requirements;
  const [a, b] = rows;
  await page.goto(project + 'requirements&req=' + a.id);
  const find = page.getByPlaceholder('筛选编号或标题...');
  // Status filtering is a row of pills; 待梳理 (draft) sits in the 更多 drawer below it.
  const status = page.getByRole('tablist', { name: '按需求状态筛选' });
  await status.getByRole('button', { name: '更多' }).click();
  await status.locator('xpath=following-sibling::div[1]').getByRole('button', { name: '待梳理', exact: true }).click();
  await expect(page.getByRole('button').filter({ hasText: 'REQ-003' })).toHaveCount(0);
  await status.getByRole('tab', { name: '全部', exact: true }).click();
  await find.fill(b.code);
  await page.getByRole('button', { name: '收起左侧需求列表' }).click();
  const select = page.getByLabel('快捷切换需求');
  await expect(select).toHaveValue(a.id);
  await select.selectOption(b.id);
  await expect(page).toHaveURL(new RegExp('req=' + b.id));
  await page.reload();
  await expect(page.getByRole('main')).toContainText(b.title);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp('req=' + a.id));
  await expect(page.getByRole('main')).toContainText(a.title);
});

test('C23 method and system navigation stay within a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 });
  for (const route of ['skills', 'system']) {
    await page.goto('/?tab=' + route);
    await expect(page.locator('main h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }
});

test('C25-C28-C34 project menu, view switch and card support the keyboard', async ({ page }) => {
  await page.goto('/?tab=projects');
  const table = page.getByRole('radio', { name: '表格' });
  await table.click();
  const archive = page.getByRole('button', { name: '归档项目', exact: true }).last();
  await archive.press('Enter');
  const cancel = page.getByRole('alertdialog').getByRole('button', { name: '取消' });
  await expect(cancel).toBeFocused();
  await cancel.press('Escape');
  await expect(archive).toBeFocused();
  await table.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '卡片' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('main').getByRole('button', { name: /^星河服务管家/ }).press('Enter');
  await expect(page).toHaveURL(/tab=overview/);
});

test('C26 composing Enter leaves the command palette open', async ({ page }) => {
  await page.goto('/?tab=projects');
  await expect(page.getByRole('heading', { name: '全部项目' })).toBeVisible();
  const input = await openCommandPalette(page);
  await expect(input).toBeVisible();
  await expect(page.locator('[data-palette-row]').first()).toBeVisible();
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(input).toBeFocused();
  await expect(page).toHaveURL(/tab=projects/);
});

test('C27 new project dialog cycles focus and restores the opener', async ({ page }) => {
  const response = Promise.withResolvers<void>();
  await page.route('**/api/projects', async route => {
    await response.promise;
    await route.fulfill({ json: { projects: [] } });
  });
  await page.goto('/?tab=projects');
  const main = page.getByRole('main');
  const opener = main.getByRole('button', { name: '新建项目' });
  try {
    await expect(main.getByRole('status')).toHaveText('正在加载项目…');
    await expect(opener).toHaveCount(1);
  } finally {
    response.resolve();
  }
  await expect(main.getByText('暂无项目。')).toBeVisible();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: '新建产品项目' });
  await expect(dialog.getByLabel('项目名称 *')).toBeFocused();
  const focusables = dialog.locator('button:enabled, input:enabled, textarea:enabled, select:enabled').filter({ visible: true });
  await focusables.last().focus();
  await page.keyboard.press('Tab');
  await expect(focusables.first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(focusables.last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('C35 reviewer can read standards but cannot edit or save', async ({ page }) => {
  await page.route('**/api/auth/me', route => route.fulfill({ json: { authRequired: true, needsSetup: false, user: { id: 'reviewer', username: 'user', displayName: 'User', role: 'reviewer' } } }));
  await page.goto('/?tab=standards');
  await expect(page.locator('main textarea').first()).toHaveAttribute('readonly', '');
  await expect(page.getByRole('button', { name: '保存母版' })).toBeDisabled();
});

test('C38 project pagination bounds mounted rows and reaches the final record', async ({ page }) => {
  await page.route('**/api/projects', async route => {
    const sample = (await (await route.fetch()).json()).projects[0];
    await route.fulfill({ json: { projects: Array.from({ length: 101 }, (_, i) => ({ ...sample, id: 'p' + i, slug: 'p' + i, name: '项目' + i })) } });
  });
  await page.goto('/?tab=projects');
  await expect(page.locator('tbody tr')).toHaveCount(50);
  await page.getByRole('button', { name: '下一页' }).click();
  await page.getByRole('button', { name: '下一页' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('项目100');
});

test('C11 confirmed requirement status updates the progress field and only acknowledged pages', async () => {
  const { useReviewStatusChange } = await import('../apps/web/src/review-site/app/useReviewStatusChange');
  const { computeVersionProgress } = await import('../apps/web/src/review-site/page-directory');
  type Props = Parameters<typeof useReviewStatusChange>[0];
  let data = {
    requirements: [{ id: 'r', reviewStatus: 'ready', status: 'ready' }],
    pages: [{ id: 'one', status: 'ready' }, { id: 'two', status: 'ready' }],
  } as unknown as NonNullable<Props['reviewData']>;
  let change: ReturnType<typeof useReviewStatusChange>;
  function Controller() {
    change = useReviewStatusChange({
      projectId: 'p', reviewData: data, authorName: 'test', showToast: noop,
      setReviewData: update => { data = (typeof update === 'function' ? update(data) : update)!; },
      statusMenu: null, setStatusMenu: noop, setPendingStatusSync: noop, statusSyncSubmitting: false,
      setStatusSyncSubmitting: noop, pendingStatusSync: {
        target: { kind: 'requirement', id: 'r', code: 'R', title: 'Requirement', currentStatus: 'ready' },
        oldStatus: 'ready', newStatus: 'done', matchingPages: data.pages
      } as Props['pendingStatusSync']
    });
    return null;
  }
  renderToStaticMarkup(createElement(Controller));
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ ok: true, reviewStatus: 'done', syncedPageIds: ['one'] });
    await change!.handleConfirmStatusSync(true);
    expect(computeVersionProgress(data.requirements).donePct).toBe(100);
    expect(data.pages.map(p => p.status)).toEqual(['done', 'ready']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('C30 duplicate acknowledgments do not reduce the unread count twice', async () => {
  const { markInboxRead } = await import('../apps/web/src/lib/inbox');
  const initial = { items: [{ id: 'a', isRead: false }, { id: 'b', isRead: false }], unreadCount: 17 };
  const read = markInboxRead(initial, 'a');
  expect(read.unreadCount).toBe(16);
  expect(markInboxRead(read, 'a')).toBe(read);
  expect(read.items[1]).toBe(initial.items[1]);
});

test('C37 rejected clipboard selects the full sync command', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('blocked'); } } });
    document.execCommand = () => false;
  });
  await page.goto(project + 'delivery-audit');
  await page.getByRole('button', { name: '复制命令' }).click();
  await expect(page.getByRole('alert')).toContainText('手动复制');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('node proto-sync.mjs --token <DEV_TOKEN>');
});

test('C39 opening and closing comments reuses the project annotation list', async ({ page, request }) => {
  const pid = (await (await request.get('/api/projects')).json()).projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: pid, name: '本地项目', slug: 'test' }, authenticated: true,
    authType: 'member', member: { id: 'm', username: 'm', displayName: '成员', role: 'pm' }
  } }));
  let reads = 0;
  await page.route('**/api/projects/*/annotations', route => {
    reads++;
    return route.fulfill({ json: { annotations: [] } });
  });
  await page.goto('/preview/persim-demo');
  await expect.poll(() => reads).toBe(1);
  await page.getByRole('button', { name: '评论', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '全局评论' })).toBeVisible();
  await page.getByRole('button', { name: '关闭评论' }).click();
  await expect(page.getByRole('dialog', { name: '全局评论' })).toHaveCount(0);
  expect(reads).toBe(1);
});

test('C13-C24 member count updates after submitting the short screen dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 460 });
  await page.goto(project + 'settings&section=members');
  const nav = page.getByRole('button', { name: /评审站与成员.*人/ });
  await expect(nav).toBeVisible();
  const before = Number((await nav.innerText()).match(/(\d+) 人/)![1]);
  await page.getByRole('button', { name: '新增成员账号' }).click();
  const dialog = page.getByRole('dialog', { name: '新增评审站 / 项目成员账号' });
  const box = (await dialog.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(460);
  await dialog.getByPlaceholder('例如：client_wang').fill('test_member_count_' + Date.now());
  await dialog.getByPlaceholder('至少 4 位').fill('TestFixture839!');
  await dialog.getByRole('button', { name: '确认创建' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(nav).toContainText((before + 1) + ' 人');
});

test('C18 failed draft switch leaves the published graph selector available', async ({ page }) => {
  let denyLive = false;
  await page.route('**/page-graph?**', async route => {
    const view = new URL(route.request().url()).searchParams.get('source');
    if (view === 'live' && denyLive) return route.fulfill({ status: 503, json: { error: '草稿不可用' } });
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, view, publishedVersionLabel: 'v-test', publishedVersionId: 'snap' } });
  });
  await page.goto(project + 'page-graph');
  const published = page.getByRole('radio', { name: '已发布 v-test' });
  const draft = page.getByRole('radio', { name: '草稿' });
  await published.click();
  await expect(page.getByText('已发布 v-test · 只读')).toBeVisible();
  denyLive = true;
  await draft.click();
  await expect(page.getByText('草稿不可用')).toBeVisible();
  await expect(published).toBeChecked();
  await expect(draft).toBeEnabled();
});

test('C22 a design issue deep link clears an incompatible track filter', async ({ page, request }) => {
  const pid = (await (await request.get('/api/projects')).json()).projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const issue = { id: 'design-issue', projectId: pid, fromTrack: 'design', toTrack: 'product', title: '设计核对', status: 'open', createdAt: new Date().toISOString() };
  await page.route('**/api/projects/*/dev-issues', route => route.fulfill({ json: { issues: [issue] } }));
  await page.goto(project + 'engineering');
  await page.getByRole('tab', { name: /联调问题/ }).click();
  await page.getByRole('button', { name: '设计', exact: true }).click();
  const row = page.locator('#dev-issue-design-issue');
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: '前端', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('issue', 'design-issue');
    history.pushState(null, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(row).toBeVisible();
});

test('C32 field deep link selects the matching glossary card', async ({ page }) => {
  await page.route('**/api/projects/*/specs', route => route.fulfill({ json: { specs: [
    { id: 'target-term', kind: 'glossary', key: 'term', label: '精确匹配', value: {} }
  ] } }));
  await page.goto(project + 'settings&kind=field&target=target-term');
  await expect(page.locator('#field-target-term')).toContainText('精确匹配');
  await expect(page.locator('#field-target-term')).toBeInViewport();
});

test('C36 a failed guard update leaves the action available and reports the error', async ({ page }) => {
  await page.route('**/api/ai-governance/lint-guards*', route => route.fulfill({ json: { guards: [
    { id: 'guard', code: 'G', title: '检查示例', enabled: true, baselineExemptEntityIds: [], pattern: 'example', severity: 'warning' }
  ] } }));
  await page.route('**/api/ai-governance/lint-guards/guard', route => route.fulfill({ status: 503, json: { error: '写入失败，请重试' } }));
  await page.goto('/?tab=skills');
  await page.getByRole('button', { name: '工单执行规则与检查' }).click();
  const disable = page.getByRole('button', { name: '停用', exact: true });
  await disable.click();
  await expect(page.getByText('写入失败，请重试')).toBeVisible();
  await expect(disable).toBeEnabled();
});

test('C15 returning to a requirement reloads its cancelled PRD', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const [a, b] = data.requirements;
  await page.route('**/api/site-context*', route => route.fulfill({ json: {
    mode: 'formal-review', project: { id: a.projectId, name: '本地项目', slug: 'test' },
    authenticated: true, authType: 'member', member: { id: 'viewer', role: 'pm', username: 'viewer', displayName: '成员', canViewPrd: true }
  } }));
  await page.route('**/review-data?**', route => route.fulfill({ json: {
    ...data, requirements: [a, b].map(r => ({ ...r, previewMarkdown: null, docMode: 'prd' }))
  } }));
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/review-requirements/*/content*', async route => {
    const isA = route.request().url().includes('/' + a.id + '/');
    if (isA && ++reads === 1) await held;
    await route.fulfill({ json: { previewMarkdown: isA ? '甲需求正文' : '乙需求正文' } });
  });
  const select = (id: string) => page.evaluate(id => {
    const url = new URL(location.href);
    url.searchParams.set('req', id);
    url.searchParams.set('tab', 'prd');
    history.pushState(null, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, id);
  try {
    await page.goto('/preview/test?view=requirements&tab=prd&req=' + a.id);
    await expect.poll(() => reads).toBe(1);
    await select(b.id);
    await expect(page.getByText('乙需求正文').first()).toBeVisible();
    await select(a.id);
    await expect(page.getByText('甲需求正文').first()).toBeVisible();
  } finally {
    release();
  }
});

test('C06 a late response from order A cannot populate order B’s open preview', async ({ page, request }) => {
  const projects = (await (await request.get('/api/projects')).json()).projects;
  const pid = projects.find((p: { slug: string }) => p.slug === 'persim-demo').id;
  const create = async (title: string) => {
    const response = await request.post('/api/projects/' + pid + '/work-orders', { data: { title, goal: title } });
    expect(response.ok()).toBe(true);
    const body = await response.json();
    return (body.workOrder ?? body).id as string;
  };
  const a = await create('接力验证甲');
  const b = await create('接力验证乙');
  let releaseA!: () => void, releaseB!: () => void;
  const heldA = new Promise<void>(resolve => { releaseA = resolve; });
  const heldB = new Promise<void>(resolve => { releaseB = resolve; });
  await page.route('**/work-orders/*/brief', async route => {
    const id = route.request().url().includes('/' + a + '/') ? a : b;
    await (id === a ? heldA : heldB);
    await route.fulfill({ json: { workOrderId: id, relayPrompt: 'relay-' + id, fullBrief: 'full-' + id, metadata: { matchedPromptSlugs: [], openAnnotationCount: 0 } } });
  });
  try {
    await page.goto(project + 'work-orders&wo=' + a);
    const preview = page.getByRole('button', { name: '预览接力指令' });
    const first = page.waitForRequest(r => r.url().endsWith('/' + a + '/brief'));
    await preview.click();
    await first;
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click();
    await page.getByRole('button', { name: '返回列表' }).click();
    await page.getByText('接力验证乙', { exact: true }).first().click();
    await preview.click();
    const arrived = page.waitForResponse(r => r.url().endsWith('/' + a + '/brief'));
    releaseA();
    await arrived;
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('接力验证乙');
    await expect(dialog).not.toContainText('relay-' + a);
    await expect(dialog.getByRole('button', { name: '复制接力指令', exact: true })).toBeDisabled();
    releaseB();
    await expect(dialog).toContainText('relay-' + b);
  } finally {
    releaseA();
    releaseB();
  }
});

test('C10 PRD comparison tools show the exact long insertion counts', async ({ page }) => {
  const original = Array.from({ length: 1000 }, (_, i) => 'line ' + i).join('\n');
  await page.route('**/api/drafts/requirement_prd/*', route => route.fulfill({ json: {
    current: { content: '新增行\n' + original }, previous: { content: original }
  } }));
  await page.goto(project + 'requirements');
  await page.getByRole('button', { name: 'PRD 文档', exact: true }).click();
  await page.getByRole('button', { name: '文档工具' }).click();
  await page.getByRole('button', { name: '版本对比', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('+1 新增');
  await expect(dialog).toContainText('-0 删除');
  await expect(dialog).toContainText('1000 行未变更');
});

test('C11 release planning counts a requirement with the legacy QA status as in progress', async ({ page }) => {
  await page.route('**/api/projects/*/versions', route => route.fulfill({ json: {
    versions: [{ id: 'v', title: '验证版本', code: 'v1', status: 'planned', requirementIds: ['r'] }]
  } }));
  await page.route('**/api/projects/*/requirements', route => route.fulfill({ json: {
    requirements: [{ id: 'r', code: 'REQ-Q', title: '联调', status: 'ready', reviewStatus: 'qa' }]
  } }));
  await page.goto(project + 'versions-logs');
  await expect(page.getByText('开发中 1', { exact: true })).toBeVisible();
  await expect(page.getByText('待开发 0', { exact: true })).toBeVisible();
});

test('V219 activating a candidate while other work is unconfirmed sends the acknowledgement', async ({ page }) => {
  const candidate = { id: 'cand', versionLabel: 'v9-rc', note: '', status: 'candidate', createdBy: 'pm', createdAt: new Date().toISOString(), activatedAt: null, diffSummary: {} };
  await page.route('**/api/projects/*/snapshots', route => route.fulfill({ json: { snapshots: [candidate] } }));
  await page.route('**/api/projects/*/snapshots/preflight', route => route.fulfill({ json: { unconfirmed: [{ id: 'r', code: 'REQ-9', title: '新草稿', type: 'requirement', reason: 'never_confirmed' }] } }));
  let body: unknown;
  await page.route('**/api/projects/*/snapshots/cand/activate', route => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { snapshot: { ...candidate, status: 'active', activatedAt: new Date().toISOString() } } });
  });
  await page.goto(project + 'snapshots-share');
  await page.getByRole('button', { name: '设为正式版', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('不在这个快照里');
  await dialog.getByRole('button', { name: '确定' }).click();
  await expect.poll(() => body).toEqual({ acknowledgeUnconfirmed: true });
});

test('V219 a confirmed prototype whose requirement PRD is unconfirmed still shows on the review site', () => {
  const pages = [{ id: 'p', requirementId: 'not-in-release' }, { id: 'q', requirementId: 'r1' }];
  const requirements = [{ id: 'r1' }];
  expect(scopePagesToRequirements(pages, requirements, requirements).map(p => p.id)).toEqual(['p', 'q']);
  // A requirement-scoped link narrows to its own requirements' pages.
  const all = [...requirements, { id: 'r2' }];
  const withOther = [...pages, { id: 'o', requirementId: 'r2' }];
  expect(scopePagesToRequirements(withOther, requirements, all).map(p => p.id)).toEqual(['p', 'q']);
});

test('V2191 an AI release-log draft is dropped when the linked requirements change while it is drafted', async ({ page }) => {
  let release: (() => void) | undefined;
  await page.route('**/release-logs/polish', async route => {
    await new Promise<void>(resolve => { release = resolve; });
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-A', content: 'DETAIL-A' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  await boxes.nth(0).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await boxes.nth(1).check();
  release!();
  await expect(page.getByText('已丢弃这次 AI 草稿')).toBeVisible();
  await expect(page.locator('textarea').first()).not.toHaveValue(/DETAIL-A/);
});

test('V2191 AI copy polish keeps edits made in the dialog while it ran', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const item = data.pages[0];
  let release: (() => void) | undefined;
  await page.route('**/humanize-copy', async route => {
    await new Promise<void>(resolve => { release = resolve; });
    return route.fulfill({ json: { ok: true, model: 'mock', replacements: [], specMd: 'AI-SPEC' } });
  });
  await page.goto(project + 'requirements&req=' + item.requirementId + '&page=' + item.id);
  await page.getByRole('button', { name: '更多工具' }).first().click();
  await page.getByRole('button', { name: /润色当前页文案/ }).click();
  const spec = page.locator('textarea[placeholder^="## 校验提示与文案"]');
  await expect(spec).toBeVisible();
  await page.getByRole('button', { name: '内置 AI 一键润色' }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await spec.fill('人工补充的验收规则');
  release!();
  await expect(page.getByText(/已保留，未被 AI 结果覆盖/)).toBeVisible();
  await expect(spec).toHaveValue('人工补充的验收规则');
});

test('V2191 an untouched AI release-log draft cannot be published under a different requirement selection', async ({ page }) => {
  await page.route('**/release-logs/polish', route => route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-A', content: 'DETAIL-A' } }));
  let saved = false;
  await page.route('**/specs**', route => { if (route.request().method() !== 'GET') saved = true; return route.fallback(); });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  await boxes.nth(0).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(page.locator('textarea').first()).toHaveValue('DETAIL-A');
  await boxes.nth(0).uncheck();
  await boxes.nth(1).check();
  await page.locator('textarea').first().locator('xpath=ancestor::form').locator('button[type="submit"]').click();
  await expect(page.getByText(/关联需求已变动/)).toBeVisible();
  expect(saved).toBe(false);
});

test('V2191 AI copy polish: a typed wording wins, and a re-run replaces the AI\'s own earlier text', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const item = data.pages[0];
  let round = 0;
  await page.route('**/humanize-copy', route => {
    round += 1;
    return route.fulfill({ json: { ok: true, model: 'mock', replacements: [{ from: '提交申请', to: 'AI措辞' + round }], specMd: 'AI-SPEC-' + round } });
  });
  let body: { specMd?: string; replacements?: Array<{ from: string; to: string }> } = {};
  await page.route('**/apply-copy', route => { body = route.request().postDataJSON(); return route.fulfill({ json: { ok: true, replacedCount: 1 } }); });
  await page.goto(project + 'requirements&req=' + item.requirementId + '&page=' + item.id);
  await page.getByRole('button', { name: '更多工具' }).first().click();
  await page.getByRole('button', { name: /润色当前页文案/ }).click();
  const spec = page.locator('textarea[placeholder^="## 校验提示与文案"]');
  await expect(spec).toBeVisible();
  const fromInputs = page.locator('input[placeholder^="原啰嗦文案"]');
  await fromInputs.first().fill('提交申请');
  await page.locator('input[placeholder="替换后的地道简洁文案"]').first().fill('手动确认');
  const ai = page.getByRole('button', { name: '内置 AI 一键润色' });
  await ai.click();
  await expect(spec).toHaveValue('AI-SPEC-1');
  await ai.click();
  await expect(spec).toHaveValue('AI-SPEC-2');
  await page.getByRole('button', { name: /一键回写/ }).click();
  await expect.poll(() => body.specMd).toBe('AI-SPEC-2');
  const wordings = (body.replacements ?? []).filter(r => r.from === '提交申请').map(r => r.to);
  expect(wordings).toEqual(['手动确认']);
});

test('V2191 release-log AI guard: edits do not unlock another selection, order does not matter, the next log starts clean', async ({ page }) => {
  await page.route('**/release-logs/polish', route => route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-A', content: 'DETAIL-A' } }));
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const content = page.locator('textarea').first();
  const submit = content.locator('xpath=ancestor::form').locator('button[type="submit"]');
  const blocked = page.getByText(/关联需求已变动/);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('DETAIL-A');
  await boxes.nth(1).uncheck();
  await content.fill('DETAIL-A\n');
  await submit.click();
  await expect(blocked).toBeVisible();
  await boxes.nth(1).check(); // same set as drafted, different click order
  let saves = 0;
  await page.route('**/specs**', route => { if (route.request().method() !== 'GET') saves += 1; return route.fallback(); });
  await submit.click();
  await expect.poll(() => saves).toBeGreaterThan(0);
  await expect(content).toHaveValue('');
  await page.locator('input[placeholder^="例如：发布"]').fill('手写标题');
  await content.fill('本月数据已更新');
  await boxes.nth(2).check();
  const before = saves;
  await submit.click();
  await expect.poll(() => saves).toBeGreaterThan(before);
});

test('V2191 a copy-polish re-run with no suggestions clears the previous run\'s suggestions', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const item = data.pages[0];
  let round = 0;
  await page.route('**/humanize-copy', route => {
    round += 1;
    return route.fulfill({ json: { ok: true, model: 'mock', replacements: round === 1 ? [{ from: '提交申请', to: '第一轮' }] : [], specMd: 'SPEC-' + round } });
  });
  let body: { specMd?: string; replacements?: Array<{ from: string; to: string }> } = {};
  await page.route('**/apply-copy', route => { body = route.request().postDataJSON(); return route.fulfill({ json: { ok: true, replacedCount: 0 } }); });
  await page.goto(project + 'requirements&req=' + item.requirementId + '&page=' + item.id);
  await page.getByRole('button', { name: '更多工具' }).first().click();
  await page.getByRole('button', { name: /润色当前页文案/ }).click();
  const spec = page.locator('textarea[placeholder^="## 校验提示与文案"]');
  const ai = page.getByRole('button', { name: '内置 AI 一键润色' });
  await ai.click();
  await expect(spec).toHaveValue('SPEC-1');
  await ai.click();
  await expect(spec).toHaveValue('SPEC-2');
  await page.getByRole('button', { name: /一键回写/ }).click();
  await expect.poll(() => body.specMd).toBe('SPEC-2');
  expect((body.replacements ?? []).some(r => r.to === '第一轮')).toBe(false);
});

test('V2192 a re-draft that returns only a title keeps the old body blocked; editing a published log is not blocked', async ({ page }) => {
  let round = 0;
  await page.route('**/release-logs/polish', route => {
    round += 1;
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-' + round, content: round === 1 ? 'DETAIL-A' : '' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const content = page.locator('textarea').first();
  const submit = content.locator('xpath=ancestor::form').locator('button[type="submit"]');
  // A published log to edit later.
  await page.locator('input[placeholder^="例如：发布"]').fill('已发布 V2192');
  await content.fill('已发布正文');
  await boxes.nth(2).check();
  await submit.click();
  await expect(content).toHaveValue('');
  await boxes.nth(0).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('DETAIL-A');
  await boxes.nth(0).uncheck();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect.poll(() => round).toBe(2);
  await submit.click();
  await expect(page.getByText(/关联需求已变动/)).toBeVisible();
  // Opening a published log for editing replaces the form; the unsaved AI draft no longer applies.
  let saves = 0;
  await page.route('**/specs/**', route => { if (route.request().method() !== 'GET') saves += 1; return route.fallback(); });
  await page.locator('div', { hasText: /^已发布 V2192/ }).locator('xpath=ancestor::div[.//button[@title="编辑"]][1]').getByTitle('编辑').first().click();
  await expect(content).toHaveValue('已发布正文');
  await page.locator('input[placeholder^="例如：发布"]').fill('订正后的标题');
  await submit.click();
  await expect.poll(() => saves).toBeGreaterThan(0);
});

test('V2192 a suggestion for an extracted phrase fills that row instead of adding a second one', async ({ page, request }) => {
  const data = await (await request.get('/api/projects/persim-demo/review-data?lite=1&source=live')).json();
  const item = data.pages[0];
  await page.route('**/copy-bundle', async route => {
    const res = await route.fetch();
    const json = await res.json();
    json.extractedTexts.longHelperSentences = ['通过本页面您可以提交申请'];
    return route.fulfill({ json });
  });
  await page.route('**/humanize-copy', route => route.fulfill({ json: { ok: true, model: 'mock', replacements: [{ from: '通过本页面您可以提交申请', to: 'AI 用语' }], specMd: '' } }));
  let body: { replacements?: Array<{ from: string; to: string }> } = {};
  await page.route('**/apply-copy', route => { body = route.request().postDataJSON(); return route.fulfill({ json: { ok: true, replacedCount: 1 } }); });
  await page.goto(project + 'requirements&req=' + item.requirementId + '&page=' + item.id);
  await page.getByRole('button', { name: '更多工具' }).first().click();
  await page.getByRole('button', { name: /润色当前页文案/ }).click();
  await page.getByRole('button', { name: '内置 AI 一键润色' }).click();
  const fromInputs = page.locator('input[placeholder^="原啰嗦文案"]');
  await expect(fromInputs).toHaveCount(1);
  await page.locator('input[placeholder="替换后的地道简洁文案"]').first().fill('人工已确认用语');
  await page.getByRole('button', { name: /一键回写/ }).click();
  await expect.poll(() => body.replacements?.length).toBe(1);
  expect(body.replacements![0].to).toBe('人工已确认用语');
});

test('V2193 an AI release-log draft is applied whole or not at all', async ({ page }) => {
  let round = 0;
  let release: (() => void) | undefined;
  await page.route('**/release-logs/polish', async route => {
    round += 1;
    if (round === 1) return route.fulfill({ json: { ok: true, model: 'mock', title: 'ONLY-TITLE', content: '' } });
    await new Promise<void>(resolve => { release = resolve; });
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-B', content: 'DETAIL-B' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const title = page.locator('input[placeholder^="例如：发布"]');
  const content = page.locator('textarea').first();
  await page.locator('label input[type="checkbox"]').nth(0).check();
  await title.fill('人工标题');
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(page.getByText(/没有同时给出标题和正文/)).toBeVisible();
  await expect(title).toHaveValue('人工标题');
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await title.fill('人工标题（本周）');
  release!();
  await expect(page.getByText(/标题或正文有改动，已丢弃/)).toBeVisible();
  await expect(title).toHaveValue('人工标题（本周）');
  await expect(content).toHaveValue('');
});

test('V2193 re-drafting for another requirement set does not send the previous draft to the model', async ({ page }) => {
  const sent: Array<{ currentTitle?: string; currentContent?: string }> = [];
  await page.route('**/release-logs/polish', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'TITLE-' + sent.length, content: 'DETAIL-' + sent.length } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const content = page.locator('textarea').first();
  await boxes.nth(0).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('DETAIL-1');
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('DETAIL-2');
  expect(sent[1].currentContent).toBe('DETAIL-1'); // same set: polishing the current draft is fine
  await boxes.nth(0).uncheck();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('DETAIL-3');
  expect(sent[2].currentContent ?? '').toBe('');
  expect(sent[2].currentTitle ?? '').toBe('');
});

test('V2194 re-drafting an edited published log for fewer requirements does not send its old body', async ({ page }) => {
  const sent: Array<{ currentContent?: string }> = [];
  await page.route('**/release-logs/polish', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'T-B', content: 'D-B' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const content = page.locator('textarea').first();
  const submit = content.locator('xpath=ancestor::form').locator('button[type="submit"]');
  await page.locator('input[placeholder^="例如：发布"]').fill('合刊 V2194');
  await content.fill('A 规则：五万元须财务总监审批');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await submit.click();
  await expect(content).toHaveValue('');
  await page.locator('div', { hasText: /^合刊 V2194/ }).locator('xpath=ancestor::div[.//button[@title="编辑"]][1]').getByTitle('编辑').first().click();
  await expect(content).toHaveValue('A 规则：五万元须财务总监审批');
  await boxes.nth(0).uncheck();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('D-B');
  expect(sent.at(-1)!.currentContent ?? '').toBe('');
});

test('V2195 a log rewritten from scratch after opening history keeps the new text for the AI', async ({ page }) => {
  const sent: Array<{ currentContent?: string }> = [];
  await page.route('**/release-logs/polish', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'T', content: 'D' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const title = page.locator('input[placeholder^="例如：发布"]');
  const content = page.locator('textarea').first();
  const submit = content.locator('xpath=ancestor::form').locator('button[type="submit"]');
  await title.fill('合刊 V2195');
  await content.fill('旧正文');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await submit.click();
  await expect(content).toHaveValue('');
  await page.locator('div', { hasText: /^合刊 V2195/ }).locator('xpath=ancestor::div[.//button[@title="编辑"]][1]').getByTitle('编辑').first().click();
  await boxes.nth(0).uncheck();
  await title.fill('');
  await content.fill('');
  await title.fill('客户门户更新');
  await content.fill('本次客户门户新增短信提醒');
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('D');
  expect(sent.at(-1)!.currentContent).toBe('本次客户门户新增短信提醒');
});

test('V2197 narrowing a published log asks first; text written for other requirements is not sent to the AI', async ({ page }) => {
  const sent: Array<{ currentContent?: string }> = [];
  await page.route('**/release-logs/polish', route => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, model: 'mock', title: 'T', content: 'D' } });
  });
  await page.goto(project + 'delivery');
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  const boxes = page.locator('label input[type="checkbox"]');
  const title = page.locator('input[placeholder^="例如：发布"]');
  const content = page.locator('textarea').first();
  const submit = content.locator('xpath=ancestor::form').locator('button[type="submit"]');
  // Written under A, then switched to B: the first AI draft starts from B only.
  await boxes.nth(0).check();
  await title.fill('A 标题');
  await content.fill('A 规则：五万元须财务总监审批');
  await boxes.nth(0).uncheck();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: 'AI 一键起草' }).click();
  await expect(content).toHaveValue('D');
  expect(sent.at(-1)!.currentContent ?? '').toBe('');
  // Narrowing a published log needs a confirmation (fresh form).
  await page.reload();
  await page.getByRole('tab', { name: '更新日志管理' }).or(page.getByRole('button', { name: '更新日志管理' })).first().click();
  await title.fill('合刊 V2197');
  await content.fill('合刊正文');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await submit.click();
  await expect(content).toHaveValue('');
  await page.locator('div', { hasText: /^合刊 V2197/ }).locator('xpath=ancestor::div[.//button[@title="编辑"]][1]').getByTitle('编辑').first().click();
  await boxes.nth(0).uncheck();
  await submit.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('缩小了这条日志的关联需求');
  await dialog.getByRole('button', { name: '已改写，保存' }).click();
  await expect(page.getByText('已更新发布日志')).toBeVisible();
});
