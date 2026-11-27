// The application supplies only this page's demo state, never its own storage.
export const prototypeSandbox = 'allow-scripts allow-forms allow-modals allow-popups allow-downloads';
export const prototypeAssetPath = '/__prototype-assets/';

export interface PrototypeBootstrap {
  assetRoot: string;
  projectSlug: string;
  snapshotId?: string;
}

const WECHAT_SDK = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';
export function prototypePolicy(assetRoot = '', html = ''): string {
  const scripts = ["'unsafe-inline'", assetRoot].filter(Boolean).join(' ');
  return [
    "default-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    'base-uri ' + (assetRoot || "'none'"),
    'script-src ' + scripts + (html.includes(WECHAT_SDK) ? ' ' + WECHAT_SDK : ''),
    'style-src ' + scripts,
    'img-src data: blob: https: ' + assetRoot,
    'font-src data: ' + assetRoot,
    'media-src data: blob: https: ' + assetRoot,
    'frame-src data: blob: ' + assetRoot,
    'connect-src ' + (assetRoot || "'none'"),
    "worker-src 'none'"
  ].join('; ');
}

// Mounted before any authored code. In an opaque document the native Storage
// getters throw SecurityError. This synchronous implementation supports legacy
// initializers and forwards only individual, bounded mutations to its owner.
const frameRuntime = String.raw`(function () {
  var seed;
  try { seed = JSON.parse(window.name); } catch (_) {}
  if (!seed || seed.type !== 'suria:preview-seed') seed = {};
  for (var area of ['localStorage', 'sessionStorage']) install(area);
  function install(area) {
    var entries = Array.isArray(seed[area]) ? seed[area] : [];
    var values = new Map(entries);
    function commit(op, key, value) {
      if (parent !== window) parent.postMessage({type:'suria:preview-storage',area:area,op:op,key:key,value:value}, '*');
    }
    var storage = {
      get length() { return values.size; },
      key: function(i) { return Array.from(values.keys())[Number(i)] ?? null; },
      getItem: function(key) { key = String(key); return values.has(key) ? values.get(key) : null; },
      setItem: function(key, value) {
        key = String(key); value = String(value);
        if(key.length>512 || value.length>131072 || (!values.has(key) && values.size>=128))
          throw new DOMException('Prototype storage is full', 'QuotaExceededError');
        var updated = new Map(values); updated.set(key,value);
        if(JSON.stringify(Array.from(updated)).length>524288) throw new DOMException('Prototype storage is full', 'QuotaExceededError');
        values.set(key,value); commit('set',key,value);
      },
      removeItem: function(key) { key=String(key); values.delete(key); commit('remove',key); },
      clear: function() { values.clear(); commit('clear'); }
    };
    var named = new Proxy(storage, {
      get: function(obj,key) { return typeof key==='string' && !(key in obj) ? values.get(key) : Reflect.get(obj,key); },
      set: function(obj,key,value) { if(typeof key!=='string' || key in obj)return false;obj.setItem(key,value);return true; },
      deleteProperty: function(obj,key) { if(typeof key!=='string' || key in obj)return false;obj.removeItem(key);return true; },
      ownKeys: function() { return Array.from(values.keys()).filter(key=>!(key in storage)); },
      getOwnPropertyDescriptor: function(obj,key) {
        return values.has(key) ? {value:values.get(key),writable:true,configurable:true,enumerable:true} : Object.getOwnPropertyDescriptor(obj,key);
      }
    });
    Object.defineProperty(window,area,{value:named,configurable:false});
  }
  window.addEventListener('message',function(e){
    if(e.source!==parent || e.data?.type!=='suria:preview-hit' || !e.ports[0]) return;
    var x=Number(e.data.x), y=Number(e.data.y);
    if(!Number.isFinite(x)||!Number.isFinite(y))return;
    var el=document.elementFromPoint(x,y);
    if(!el)return;
    var parts=[], curr=el;
    while(curr && parts.length<4){
      var tag=curr.tagName.toLowerCase();
      if(curr.id){parts.unshift('#'+CSS.escape(curr.id));break;}
      if(tag==='html'||tag==='body'){parts.unshift(tag);break;}
      if(curr.hasAttribute('data-testid')){parts.unshift(tag+'[data-testid='+CSS.escape(curr.getAttribute('data-testid'))+']');break;}
      var classes=Array.from(curr.classList).filter(c=>c && !c.startsWith('hover:')).slice(0,2).map(c=>'.'+CSS.escape(c)).join('');
      var siblings=curr.parentElement ? Array.from(curr.parentElement.children).filter(n=>n.tagName===curr.tagName) : [];
      parts.unshift(tag+classes+(siblings.length>1?':nth-of-type('+(siblings.indexOf(curr)+1)+')':''));
      curr=curr.parentElement;
    }
    e.ports[0].postMessage({cssSelector:parts.join(' > '),elementTag:el.tagName.toLowerCase(),anchorText:(el.textContent||'').replace(/\s+/g,' ').trim().slice(0,80)});
  });
})();`;

function htmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function rewritePrototypeAssetUrls(input: string, bootstrap: PrototypeBootstrap): string {
  const prefix = '/project-assets/' + bootstrap.projectSlug + '/';
  // Authored documents may use either the full project URL or a root-relative URL.
  const origin = new URL(bootstrap.assetRoot).origin;
  input = input.replaceAll(origin + prefix, prefix);
  if (bootstrap.snapshotId)
    input = input.replaceAll(prefix + '__review/' + bootstrap.snapshotId + '/', prefix);
  return input.replaceAll(prefix, bootstrap.assetRoot + 'shared/');
}

export function isolatePrototypeDocument(raw: string, bootstrap?: PrototypeBootstrap, base?: string): string {
  const html = bootstrap ? rewritePrototypeAssetUrls(raw, bootstrap) : raw;
  const policy = prototypePolicy(bootstrap?.assetRoot, html);
  const baseTag = bootstrap
    ? '<base href="' + htmlAttribute(base ?? bootstrap.assetRoot + 'page/') + '">'
    : '';
  const head =
    '<meta http-equiv="Content-Security-Policy" content="' +
    htmlAttribute(policy) +
    '">' +
    '<meta name="referrer" content="no-referrer">' +
    baseTag +
    '<script>' +
    frameRuntime +
    '</script>';
  // Place the policy and the controlled base before the first authored script,
  // including fragments and documents which omit an explicit <head>.
  const leading =
    /^(\s*(?:<!doctype[^>]*>\s*)?(?:<html\b[^>]*>\s*)?(?:<head\b[^>]*>)?)/i.exec(html)?.[0] ?? '';
  return leading + head + html.slice(leading.length);
}
