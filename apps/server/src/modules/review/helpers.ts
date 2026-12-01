import { statSync } from 'node:fs';
import { join } from 'node:path';
import { reviewScrollbarCss } from '@persim/shared';
import { mobileNativeChromeCss, mobileNativeChromeScript } from './mobile-chrome.js';
import { mobileViewport } from './mobile-viewport.js';
import { readPageFile } from '../../utils/safe-file.js';
import { escapeHtml } from '../../utils/crypto.js';
export const PAGE_ASSET_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8'
};

export { REQUIREMENT_LIFECYCLE_MAP } from '../project-config/status-config.js';

type PageEntryItem = { code: string; title: string; file: string; mirrorsMain?: boolean };
const MAX_PAGE_ENTRIES_CACHE = 512;
const pageEntriesCache = new Map<string, { mtimeMs: number; entries: PageEntryItem[] }>();

export function loadPageEntries(
  assetsRootDir: string,
  projectSlug: string,
  pageId: string
): PageEntryItem[] {
  if (!/^[\w-]+$/.test(projectSlug) || !/^[\w-]+$/.test(pageId)) return [];
  const fullPath = join(assetsRootDir, projectSlug, 'pages', pageId, 'entries.json');
  try {
    let mtimeMs: number;
    try {
      mtimeMs = statSync(fullPath).mtimeMs;
    } catch {
      pageEntriesCache.delete(fullPath);
      return [];
    }
    const cached = pageEntriesCache.get(fullPath);
    if (cached && cached.mtimeMs === mtimeMs) {
      pageEntriesCache.delete(fullPath);
      pageEntriesCache.set(fullPath, cached);
      return cached.entries;
    }
    const manifest = readPageFile(assetsRootDir, projectSlug, pageId, 'entries.json');
    if (!manifest) return [];
    const parsed = JSON.parse(manifest.toString('utf8'));
    const entries: PageEntryItem[] = Array.isArray(parsed) ? parsed : [];
    if (pageEntriesCache.size >= MAX_PAGE_ENTRIES_CACHE) {
      const oldest = pageEntriesCache.keys().next().value;
      if (oldest) pageEntriesCache.delete(oldest);
    }
    pageEntriesCache.set(fullPath, { mtimeMs, entries });
    return entries;
  } catch {
    return [];
  }
}

export function buildRenderedPageHtml(
  rawHtml: string,
  pageTitle: string,
  effectiveEntry: string,
  endpointThemeCss?: string,
  mobile: boolean | string = false
): string {
  if (!rawHtml.trim()) {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(pageTitle)}</title></head><body style="font-family:sans-serif;display:grid;place-items:center;min-height:100vh;color:#64748b;background:#f8fafc;"><div>该页面暂无可预览的 HTML 原型内容</div></body></html>`;
  }

  const fallbackVarsTag = `<style data-suria-var-fallbacks="1">
:where(:root) {
  --primary-hover: var(--ui-primary-hover, var(--primary, #1d4ed8));
  --primary-soft: var(--ui-primary-soft, #eef3ff);
  --primary-border: var(--ui-border, #bfdbfe);
  --primary-text: var(--ui-primary, var(--primary, #2563eb));
  --viz-font-weight-medium: 500;
  --mobile-preview-width: 390px;
  --mobile-preview-height: 844px;
}
</style>`;

  const designSystemTag = endpointThemeCss?.trim()
    ? `<style data-suria-design-system="1">\n${endpointThemeCss.trim()}\n</style>`
    : '';

  const isMiniProgramEndpoint = /^miniprogram$/i.test(String(mobile || '').trim());
  const isMobileEndpoint =
    mobile === true ||
    /^(?:mobile|miniprogram|h5)$/i.test(String(mobile || '').trim());
  const isScreenEntry = /(?:^|\/)(?:screen-\d+|single-[^/]+)\.html?$/i.test(effectiveEntry);
  const useMobileFlattening = isMobileEndpoint || isScreenEntry;
  const screenRootCss = useMobileFlattening
    ? `html,body,body.page-toolbar-host{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow-x:hidden!important;overflow-y:auto!important;background:#fff!important;}
.flow.screen-root,#technician-repair-flow,#home-repair-flow,.flow-grid{display:block!important;margin:0!important;padding:0!important;width:100%!important;height:100%!important;}
.item.screen-root,.flow-item{width:100%!important;min-width:100%!important;max-width:100%!important;height:100%!important;margin:0!important;padding:0!important;}
.item.screen-root>.tag,.flow-item>.tag,.document-head,.page-flow-nav{display:none!important;}
html body.page-toolbar-host[data-toolbar-area] .phone,html body.page-toolbar-host .phone,html body .phone.screen-phone,html body .flow-item>.phone,html body .item>.phone,html body section.phone,html body>main.phone,html body .device,html body section.recruit-phone{width:100%!important;min-width:100%!important;max-width:100%!important;height:100dvh!important;border:0!important;border-width:0!important;border-radius:0!important;box-shadow:none!important;margin:0!important;}
${mobileNativeChromeCss()}`
    : '';
  const hideLegacyToolbarCss = `${useMobileFlattening ? mobileViewport : ''}<style data-suria-clean="1">
${reviewScrollbarCss}
.page-toolbar,#platform-review-toolbar,[data-platform-review-toolbar]{display:none!important;}
.dp-filters-more,.filter-more,.suria-more-filters-panel{position:static!important;left:auto!important;top:auto!important;z-index:auto!important;width:100%!important;max-width:none!important;grid-column:1/-1!important;flex:0 0 100%!important;margin-top:4px!important;padding:10px 0 2px!important;background:transparent!important;border:0!important;border-top:1px dashed var(--border,#e2e8f0)!important;border-radius:0!important;box-shadow:none!important;}
.dp-filters-more[hidden],.filter-more[hidden],.suria-more-filters-panel[hidden]{display:none!important;}
.filter-more-toggle.active,.dp-filter-fold.active,.filter-fold.active{color:var(--primary-text,var(--primary,#2563eb))!important;border-color:var(--primary,#2563eb)!important;background:var(--primary-soft,#eef3ff)!important;}
${screenRootCss}
</style>`;
  const bridgeScript = `<script data-suria-bridge="1">(function(){
document.documentElement.setAttribute('data-review-scrollbars','light');
try{var oR=history.replaceState.bind(history),oP=history.pushState.bind(history);
history.replaceState=function(s,t,u){try{return oR(s,t,u)}catch(e){}};
history.pushState=function(s,t,u){try{return oP(s,t,u)}catch(e){}};}catch(e){}
window.__SURIA_NAVIGATE__=function(payload){try{window.parent&&window.parent.postMessage(Object.assign({type:'suria:navigate-page'},payload||{}),'*')}catch(e){}};
function cleanLegacyDom(){
  try{
    document.querySelectorAll('.page-toolbar,#platform-review-toolbar').forEach(function(n){n.remove()});
    document.querySelectorAll('details.dp-filter-fold,details.filter-fold').forEach(function(det){
      var form=det.closest('form,.filter-grid,.dp-filters,.filters,.ap-filter');
      var panel=det.querySelector('.dp-filters-more,.filter-more');
      if(!form||!panel)return;
      var acting=form.querySelector('.acting,.dp-filter-actions,.filter-actions')||det.parentElement;
      var btn=document.createElement('button');
      btn.type='button';
      btn.className='btn dp-filter-fold filter-fold filter-more-toggle';
      btn.id='toggleMoreFilters';
      var isOpen=det.hasAttribute('open');
      btn.setAttribute('aria-expanded',isOpen?'true':'false');
      if(isOpen)btn.classList.add('active');
      btn.textContent=isOpen?'收起条件 ▴':'更多条件 ▾';
      panel.id=panel.id||'moreFiltersPanel';
      panel.hidden=!isOpen;
      if(acting&&acting.contains(det)){
        acting.insertBefore(btn,det);
      }else if(acting){
        var resetBtn=acting.querySelector('#reset,[type=reset]');
        if(resetBtn&&resetBtn.nextSibling)acting.insertBefore(btn,resetBtn.nextSibling);
        else acting.appendChild(btn);
      }
      form.appendChild(panel);
      det.remove();
      btn.addEventListener('click',function(){
        var open=panel.hidden;
        panel.hidden=!open;
        btn.setAttribute('aria-expanded',String(open));
        btn.classList.toggle('active',open);
        btn.textContent=open?'收起条件 ▴':'更多条件 ▾';
      });
    });
    var body=document.body;if(!body)return;
    var code=body.dataset.toolbarCode||'';
    var title=body.dataset.toolbarPage||document.title||'';
    if(code&&!/^(U-|M-|H5|OP-PT)/i.test(code)&&!/(?:DETAIL|CREATE|EDIT|DIALOG|DASHBOARD|LOGIN)/i.test(code)&&!/详情|新增|编辑|弹窗|工作台|登录/.test(title)){
      var filter=document.querySelector('.ap-filter,.filters,.filter-bar,.filter-panel,.filter-form,.search-panel,form#search,form#filter');
      if(document.querySelector('table')&&(filter||/LIST/i.test(code)||/列表/.test(title))){
        document.querySelectorAll('h1').forEach(function(h){
          if(h.closest('dialog,[role=dialog],.empty,[role=alert],[role=status]'))return;
          var header=h.closest('header,.page-head,.page-header,.ap-head,.list-header');
          if(!header||header.querySelector('table'))return;
          var grp=h.parentElement;
          if(grp){Array.from(grp.children).forEach(function(sib){if(sib===h||(/^(P|SMALL)$/.test(sib.tagName)&&!sib.querySelector('a,button,input')))sib.remove();});}
          if(!header.textContent.trim()&&!header.querySelector('button,a,input,select,textarea'))header.remove();
          else{header.style.cssText+=';display:flex;justify-content:flex-end;gap:12px;margin:0 0 16px;';if(filter&&!header.contains(filter)&&(header.compareDocumentPosition(filter)&4))filter.after(header);}
        });
      }
    }
    ${useMobileFlattening ? mobileNativeChromeScript(isMiniProgramEndpoint) : ''}
  }catch(e){}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',cleanLegacyDom);else cleanLegacyDom();
window.addEventListener('load',cleanLegacyDom);
document.addEventListener('click',function(ev){
  var el=ev.target&&ev.target.closest?ev.target.closest('[data-page-code],[data-nav-page],a[href]'):null;
  if(!el)return;
  var code=el.getAttribute('data-page-code')||el.getAttribute('data-nav-page');
  var orderNo=el.getAttribute('data-order-no')||el.getAttribute('data-entity-id')||'';
  if(code){ev.preventDefault();window.__SURIA_NAVIGATE__({pageCode:code,orderNo:orderNo});return;}
  var href=el.getAttribute('href')||'';
  if(!href||href.startsWith('#')||href.startsWith('javascript:')||/^https?:\\/\\//i.test(href))return;
  var m=href.match(/([A-Z]{1,4}-[A-Z0-9-]+)/);
  if(m||/\\.html(\\?|$|#)/i.test(href)){
    var om=href.match(/[?&](?:orderNo|order_no|id|code)=([^&#]+)/i);
    if(!orderNo&&om)orderNo=decodeURIComponent(om[1]);
    ev.preventDefault();
    window.__SURIA_NAVIGATE__({pageCode:m?m[1]:'',href:href,orderNo:orderNo});
  }
},true);
})();</script>`;

  // Strip legacy <script data-platform-review-renderer> if present
  let html = rawHtml.replace(/<script\b[^>]*\bdata-platform-review-renderer\b[^>]*>[\s\S]*?<\/script>/gi, '');
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(
      /<head[^>]*>/i,
      (match) => `${match}\n${bridgeScript}\n${fallbackVarsTag}${designSystemTag ? `\n${designSystemTag}` : ''}`
    );
  } else {
    html = `${bridgeScript}\n${fallbackVarsTag}${designSystemTag ? `\n${designSystemTag}` : ''}\n${html}`;
  }
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, (match) => `${hideLegacyToolbarCss}\n${match}`);
  } else if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, (match) => `${hideLegacyToolbarCss}\n${match}`);
  } else {
    html = `${html}\n${hideLegacyToolbarCss}`;
  }
  return html;
}

