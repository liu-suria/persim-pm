export async function verifyDirectories(page, catalog, afterMode) {
  // This QA case uses a review member who can see and change status; only
  // directory navigation is exercised. No status-write action is dispatched.
  await page.evaluate((recs) => {
    const allowed = new Map(recs.map((p) => [p.id, new Set([p.entryFile, ...p.entries.map((e) => e.file)])]));
    window.invalidReviewEntries = [];
    window.reviewEntryObserver?.disconnect();
    const check = (s) => {
      if (!s) return;
      const u = new URL(s, location.href),
        m = /\/review-pages\/([^/]+)\/render$/.exec(u.pathname);
      if (!m) return;
      const file = u.searchParams.get('entry');
      if (file && !allowed.get(decodeURIComponent(m[1]))?.has(file))
        window.invalidReviewEntries.push([m[1], file]);
    };
    window.reviewEntryObserver = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'attributes' && change.target.tagName === 'IFRAME') {
          check(change.oldValue);
          check(change.target.getAttribute('src'));
        }
        for (const node of change.addedNodes) {
          if (node.tagName === 'IFRAME') check(node.getAttribute('src'));
          node.querySelectorAll?.('iframe').forEach((f) => check(f.getAttribute('src')));
        }
      }
    });
    window.reviewEntryObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
      attributeOldValue: true
    });
  }, catalog.pages);
  const refs = catalog.pages.map((p) => ({
    id: p.id,
    code: p.code,
    title: p.title,
    status: p.reviewStatus,
    endpoint: p.endpointId
      ? (catalog.endpoints.find((e) => e.id === p.endpointId)?.name ?? '未分组端')
      : '通用端',
    req: catalog.requirements.find((r) => r.id === p.requirementId)?.code
  }));
  await page.evaluate((refs) => {
    window.walkRef = refs;
    return true;
  }, refs);
  const results = {};
  const pageRowSelector = 'button[title$="（右键可修改状态）"]:has(.lucide-file-code2)';
  const modeKey = { 按版本: 'version', 按需求: 'requirements', 按页面: 'pages' };
  for (const mode of ['按版本', '按需求', '按页面']) {
    await page.waitForFunction(
      (name) =>
        [...document.querySelectorAll('[aria-label="评审视图切换"] button')].some(
          (b) => b.innerText === name
        ),
      mode
    );
    await page.click('loc=role:button[name="' + mode + '"]');
    await page.waitForFunction(
      (key) => new URL(location.href).searchParams.get('view') === key,
      modeKey[mode]
    );
    await page.waitForSelector(pageRowSelector);
    const n = await page.evaluate(
      () =>
        [...document.querySelectorAll('button[title$="（右键可修改状态）"]')].filter((b) =>
          b.querySelector('.lucide-file-code2')
        ).length
    );
    const rows = [];
    for (let i = 0; i < n; i++) {
      // Identify the clicked record independently of the resulting URL or iframe.
      // Identically named pages can exist in different requirements and endpoints.
      const row = await page.evaluate(
        ({ i, mode, selector }) => {
          const b = document.querySelectorAll(selector)[i];
          b.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
          const [title, , status, subtitle = ''] = b.innerText.split('\n');
          const endpoint = b.parentElement.previousElementSibling?.innerText.split('\n')[0];
          let req;
          if (mode === '按页面') {
            req = subtitle.replace(/^需求\s+/, '').split(/\s/)[0];
          } else {
            for (let group = b.parentElement; group && !req; group = group.parentElement) {
              const header = group.firstElementChild;
              if (header?.tagName !== 'BUTTON') continue;
              const code = header.innerText.split('\n')[0];
              if (window.walkRef.some((r) => r.req === code)) req = code;
            }
          }
          const matches = window.walkRef.filter(
            (r) => r.title === title && r.req === req && r.endpoint === endpoint
          );
          return {
            title,
            status,
            subtitle,
            expectedId: matches.length === 1 ? matches[0].id : null,
            expectedReq: req,
            endpoint
          };
        },
        { i, mode, selector: pageRowSelector }
      );
      if (!row.expectedId) {
        rows.push({ ...row, ok: false, reason: 'ambiguous directory target' });
        continue;
      }
      // Exercise the same actionable, scrolled-into-view control as a reviewer.
      // Programmatic DOM clicks in a tight loop exercise a different input path.
      await page.click('loc=css:' + pageRowSelector + ' >> nth=' + i);
      let val;
      for (let retry = 0; retry < 150; retry++) {
        val = await page.evaluate(
          ({ row, retry }) => {
            const sp = new URL(location.href).searchParams;
            const rid = sp.get('req'),
              p = sp.get('page');
            const record = window.walkRef.find((r) => r.req === rid && (r.id === p || r.code === p));
            const status = {
              draft: '待梳理',
              organizing: '梳理中',
              designing: '设计中',
              ready: '可开发',
              in_progress: '开发中',
              queued: '待测试',
              testing: '测试中',
              defect: '有缺陷',
              retest: '待回归',
              regression: '回归中',
              accepting: '待验收',
              done: '已完成',
              deprecated: '已废弃'
            }[record?.status];
            const h = document.querySelector('[aria-label=原型工具栏]');
            const f = h?.parentElement.querySelector('iframe[data-prototype-frame]');
            const ok =
              record?.id === row.expectedId &&
              record.req === row.expectedReq &&
              record.title === row.title &&
              row.status === status &&
              h?.innerText.split('\n').includes(status) &&
              f?.dataset.prototypeFrame === record.id;
            // Overview cards mount near the viewport. Also exercise its normal single-screen entry.
            if (!ok && !f && record?.id === row.expectedId && retry === 3 && h?.innerText.includes('总览')) {
              const first = [...h.querySelectorAll('button')].find((b) => /-SCREEN-\d+ · /.test(b.title));
              first?.click();
            }
            return {
              ok: !!ok,
              req: rid,
              id: record?.id,
              code: record?.code,
              ...(ok
                ? {}
                : {
                    pageParam: p,
                    reason:
                      record?.id !== row.expectedId
                        ? 'URL and directory target differ'
                        : 'toolbar or iframe differs'
                  }),
              frame: f?.dataset.prototypeFrame
            };
          },
          { row, retry }
        );
        if (val.ok) break;
        await new Promise((r) => setTimeout(r, 55));
      }
      rows.push({ ...row, ...val });
    }
    results[mode] = rows;
    if (afterMode) await afterMode(results);
  }
  const invalid = await page.evaluate(() => {
    window.reviewEntryObserver.disconnect();
    return window.invalidReviewEntries;
  });
  if (invalid.length) throw new Error('Cross-page entry request: ' + JSON.stringify(invalid.slice(0, 5)));
  return results;
}
