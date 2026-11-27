// Recognizable annotations belonging to the migrated presentation canvas.
const sharedBoardChrome = 'nav.page-tabs[aria-label="原型页面"]';
const mobileBoardChrome = [
  sharedBoardChrome, 'section.home-variants > article.home-variant > h2',
  '.phase-head:has(.phase-no)', '.page-flow-nav', '.step-tag',
  '.mobile-switch:has(#page-select)', '.design-rail', '.preview-heading',
  '.group-title', '.page-code', 'article.item > .tag'
].join(',');

// Operate dedicated browser QA tabs through the browser's own debugging session.
// No probe, permission change or preview backdoor is installed on the server.
export async function inspectScreens(tabs, catalog, origin, { ids, afterBatch } = {}) {
  const jobs = catalog.pages
    .filter((page) => !ids || ids.includes(page.id))
    .flatMap((page) => {
      const endpoint = catalog.endpoints.find((e) => e.id === page.endpointId);
      const mobile =
        ['mobile', 'miniprogram', 'tablet'].includes(endpoint?.kind) ||
        page.entries.every((e) => /^screen-\d+\.html$/i.test(e.file));
      return page.entries.map((e) => ({
        id: page.id,
        code: page.code,
        req: catalog.requirements.find((r) => r.id === page.requirementId)?.code,
        file: e.file,
        title: e.title,
        mobile
      }));
    });
  const results = [];
  let index = 0;
  async function worker(tab) {
    await tab.cdp('Page.enable');
    const script = await tab.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__reviewCheck={errors:[],assets:[],initialChrome:[]};
       document.addEventListener('readystatechange',()=>{
         if(document.readyState!=='interactive')return;
         const mobile=new URLSearchParams(location.search).get('viewport')==='mobile';
         const selector=mobile?${JSON.stringify(mobileBoardChrome)}:${JSON.stringify(sharedBoardChrome)};
         for(const el of document.querySelectorAll(selector)){
           if(!el.closest('.phone,.device,.screen-phone,.recruit-phone'))
             window.__reviewCheck.initialChrome.push(el.className);
         }
       });
       addEventListener('error',e=>{if(e.message)__reviewCheck.errors.push(e.message);
         else if(['IMG','LINK','SCRIPT'].includes(e.target?.tagName))__reviewCheck.assets.push(e.target.tagName)},true);
       addEventListener('unhandledrejection',e=>__reviewCheck.errors.push(String(e.reason)));
       addEventListener('securitypolicyviolation',e=>__reviewCheck.assets.push(e.violatedDirective));`
    });
    let width = 0;
    try {
      while (index < jobs.length) {
        const job = jobs[index++];
        const url = new URL(
          '/api/projects/' +
            encodeURIComponent(catalog.project.slug) +
            '/review-pages/' +
            encodeURIComponent(job.id) +
            '/render',
          origin
        );
        url.searchParams.set('entry', job.file);
        if (job.mobile) url.searchParams.set('viewport', 'mobile');
        try {
          if (width !== (job.mobile ? 391 : 1250)) {
            width = job.mobile ? 391 : 1250;
            await tab.cdp('Emulation.setDeviceMetricsOverride', {
              width,
              height: 850,
              deviceScaleFactor: 1,
              mobile: false
            });
          }
          await tab.goto(url.href, { timeout: 45000 });
          await tab.waitForLoadState();
          await tab
            .waitForFunction(
              (m) => {
                const d = document.querySelector('[data-review-device]');
                return (
                  (!m || d) &&
                  (!!document.body?.innerText.trim() ||
                    Array.from(document.images).some((i) => i.naturalWidth))
                );
              },
              job.mobile,
              { timeout: 6000 }
            )
            .catch(() => {});
          const verdict = await tab.evaluate(({mobile: m, boardChrome}) => {
            const d = document.querySelector('[data-review-device]');
            const b = d?.getBoundingClientRect();
            const box = b ? [b.x, b.y, b.width, b.height].map(Math.round) : null;
            const v = [innerWidth, innerHeight];
            const inside = (el) => {
              const r = el.getBoundingClientRect();
              return r.width && r.height && r.right > 0 && r.bottom > 0 && r.left < v[0] && r.top < v[1];
            };
            // The device may be pinned over a complete legacy board. A settled
            // screenshot then misses the headings visible before scripts run.
            const probe = window.__reviewCheck;
            const chrome = [...new Set([
              ...(probe?.initialChrome ?? []),
              ...Array.from(document.querySelectorAll(boardChrome))
                .filter((el) => !d?.contains(el))
                .map((el) => el.className)
            ])];
            const text = document.body?.innerText.trim() ?? '';
            const cards = document.querySelectorAll('article.item,article.flow-item').length;
            const resources = performance
              .getEntriesByType('resource')
              .filter((e) => e.responseStatus >= 400)
              .map((e) => e.responseStatus);
            const pixels = Array.from(document.images).some((i) => i.naturalWidth && inside(i));
            const scrollbars = [];
            if (CSS.supports('selector(::-webkit-scrollbar)') && !matchMedia('(forced-colors: active)').matches) {
              const boxes = [document.scrollingElement, ...document.body.querySelectorAll('*')];
              for (const el of boxes) {
                if (!el || !inside(el) || (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)) continue;
                const style = getComputedStyle(el);
                if (el !== document.scrollingElement && !/auto|scroll/.test(style.overflowY + style.overflowX)) continue;
                const bar=getComputedStyle(el, '::-webkit-scrollbar');
                if (bar.display === 'none' || style.scrollbarWidth === 'none') continue;
                scrollbars.push({width: bar.width, track: getComputedStyle(el,'::-webkit-scrollbar-track').backgroundColor});
              }
            }
            const findings = [];
            if (scrollbars.some(s=>s.width!=='4px' || s.track!=='rgba(0, 0, 0, 0)')) findings.push('滚动条宽度或轨道异常');
            if (!probe) findings.push('浏览器错误探针未就绪');
            if (window.origin !== 'null') findings.push('预览隔离未生效');
            if (!text && !pixels) findings.push('画面空白');
            if (/^(订单加载失败|版本数据读取超时|规则加载失败|正在加载规则)/.test(text))
              findings.push('业务数据加载失败');
            if (cards > 1) findings.push('一个入口挂载多个画面');
            if (m && (!box || box.some((n, i) => Math.abs(n - [0, 0, ...v][i]) > 2)))
              findings.push('手机画面未铺满');
            if (chrome.length) findings.push('分屏 DOM 残留旧画板目录或编号');
            if (probe?.errors.length || probe?.assets.length || resources.length)
              findings.push('脚本或资源异常');
            return {
              findings,
              scrollbars,
              box,
              viewport: v,
              cards,
              chrome,
              errors: probe?.errors ?? [],
              assets: probe?.assets ?? [],
              resources,
              active: d?.closest('article')?.id ?? null
            };
          }, {mobile: job.mobile, boardChrome: job.mobile ? mobileBoardChrome : sharedBoardChrome});
          results.push({ ...job, ...verdict });
        } catch (err) {
          results.push({ ...job, findings: ['浏览器加载失败'], error: String(err).slice(0, 220) });
        }
        if (afterBatch && results.length % 25 === 0) await afterBatch(results);
      }
    } finally {
      await tab
        .cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier })
        .catch(() => {});
      await tab.cdp('Emulation.clearDeviceMetricsOverride').catch(() => {});
    }
  }
  await Promise.all(tabs.map(worker));
  if (afterBatch) await afterBatch(results);
  return results;
}

// Walk actual overview rows. An iframe can be correct when opened directly
// yet never mount in a clipped/zoomed overview. Check the non-zoomed tile.
export async function inspectOverviews(tabs, catalog, origin, afterPage) {
  const pages = catalog.pages.filter(
    (p) => p.entries.length > 1 && p.entries.every((e) => /^screen-\d+\.html$/i.test(e.file))
  );
  const rows = [];
  let index = 0;
  async function walk(tab) {
    while (index < pages.length) {
      const record = pages[index++],
        req = catalog.requirements.find((r) => r.id === record.requirementId)?.code;
      const url = new URL(origin);
      for (const [key, value] of Object.entries({ view: 'pages', req, page: record.id }))
        url.searchParams.set(key, value);
      const row = {
        code: record.code,
        req,
        id: record.id,
        count: record.entries.length,
        verified: 0,
        findings: []
      };
      try {
        await tab.goto(url.href, { timeout: 45000 });
        await tab.waitForFunction(
          (n) => document.querySelectorAll('[data-device-tile]').length === n,
          row.count,
          { timeout: 30000 }
        );
        const rowStarts = await tab.evaluate(() => {
          const tiles = [...document.querySelectorAll('[data-device-tile]')];
          return tiles.flatMap((tile, i) =>
            !i || Math.abs(tile.getBoundingClientRect().top - tiles[i - 1].getBoundingClientRect().top) > 4
              ? [i]
              : []
          );
        });
        const seen = new Set();
        for (const i of rowStarts) {
          await tab.evaluate(
            (i) => document.querySelectorAll('[data-device-tile]')[i].scrollIntoView({ block: 'center' }),
            i
          );
          await tab.waitForFunction(
            () => {
              const b = document.querySelector('[data-prototype-scroll]').getBoundingClientRect();
              const visible = [...document.querySelectorAll('[data-device-tile]')].filter((el) => {
                const a = el.getBoundingClientRect();
                return a.bottom > b.top + 1 && a.top < b.bottom - 1;
              });
              return (
                visible.length &&
                visible.every(
                  (el) => el.querySelector('[aria-busy="false"] iframe')?.style.visibility === 'visible'
                )
              );
            },
            undefined,
            { timeout: 35000 }
          );
          const visible = await tab.evaluate(() => {
            const b = document.querySelector('[data-prototype-scroll]').getBoundingClientRect();
            return [...document.querySelectorAll('[data-device-tile]')].flatMap((el, i) => {
              const a = el.getBoundingClientRect();
              return a.bottom > b.top + 1 && a.top < b.bottom - 1 && a.width > 0 ? [i] : [];
            });
          });
          visible.forEach((x) => seen.add(x));
        }
        row.verified = seen.size;
        if (seen.size !== row.count) row.findings.push('部分预览未实际进入可见区域');
      } catch (e) {
        row.findings.push(String(e).slice(0, 180));
      }
      rows.push(row);
      if (afterPage) await afterPage(rows);
    }
  }
  await Promise.all(tabs.map(walk));
  return rows;
}
