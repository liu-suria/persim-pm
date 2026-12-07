// The application supplies only this page's demo state, never its own storage.
export const prototypeSandbox = 'allow-scripts allow-forms allow-modals allow-popups allow-downloads';
export const prototypeAssetPath = '/__prototype-assets/';

export interface PrototypeBootstrap {
  assetRoot: string;
  sharedAssetRoot?: string;
  projectSlug: string;
  snapshotId?: string;
}

const WECHAT_SDK = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';
export function prototypePolicy(assetRoot = '', html = '', sharedAssetRoot = ''): string {
  const roots = [assetRoot, sharedAssetRoot && sharedAssetRoot !== assetRoot ? sharedAssetRoot : '']
    .filter(Boolean)
    .join(' ');
  const scripts = ["'unsafe-inline'", roots].filter(Boolean).join(' ');
  return [
    "default-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    'base-uri ' + (assetRoot || "'none'"),
    'script-src ' + scripts + (html.includes(WECHAT_SDK) ? ' ' + WECHAT_SDK : ''),
    'style-src ' + scripts,
    'img-src data: blob: https: ' + roots,
    'font-src data: ' + roots,
    'media-src data: blob: https: ' + roots,
    'frame-src data: blob: ' + roots,
    'connect-src ' + (roots || "'none'"),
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
    if(e.source===parent && e.data?.type==='suria:preview-ready' && e.ports[0]){
      e.stopImmediatePropagation();
      e.ports[0].postMessage(true);
      e.ports[0].close();
      return;
    }
    if(e.source===parent && e.data?.type==='suria:find-entry-rect' && e.ports[0]){
      e.stopImmediatePropagation();
      var port=e.ports[0];
      try{
        var kws=(Array.isArray(e.data.keywords)?e.data.keywords:[]).map(function(s){return String(s||'').trim();}).filter(Boolean);
        var vw=window.innerWidth||document.documentElement.clientWidth||390;
        var vh=window.innerHeight||document.documentElement.clientHeight||844;
        var best=null, bestScore=Infinity;
        if(kws.length>0 && document.body){
          var all=document.body.querySelectorAll('button,a,[role="button"],div,span,li,section,p,b,strong');
          for(var i=0;i<all.length;i++){
            var el=all[i];
            var txt=(el.textContent||'').replace(/\s+/g,' ').trim();
            if(!txt || txt.length>36) continue;
            var hitKw=null, exact=false;
            for(var k=0;k<kws.length;k++){
              if(txt===kws[k]){hitKw=kws[k];exact=true;break;}
              if(!hitKw && txt.indexOf(kws[k])>=0) hitKw=kws[k];
            }
            if(!hitKw) continue;
            // Climb to tight icon+label tile or button container if current node is just the inner text leaf
            var target=el;
            var p=el.parentElement;
            if(p && p!==document.body){
              var pr=p.getBoundingClientRect();
              var ptxt=(p.textContent||'').replace(/\s+/g,' ').trim();
              var isTile=pr.width>=28 && pr.width<=vw*0.95 && pr.height>=28 && pr.height<=150;
              if((p.tagName==='BUTTON'||p.tagName==='A'||(isTile && ptxt===txt && p.querySelector('svg,img,i'))) ){
                target=p;
              }
            }
            var r=target.getBoundingClientRect();
            if(r.width<16 || r.height<14 || r.bottom<0 || r.top>vh || r.left>vw || r.right<0) continue;
            if(r.width>vw*0.98 && r.height>vh*0.5) continue;
            var area=r.width*r.height;
            var score=(exact?0:1e6)+area;
            if(score<bestScore){
              bestScore=score;
              best=r;
            }
          }
        }
        if(best){
          var pad=4;
          var left=Math.max(2,best.left-pad);
          var top=Math.max(2,best.top-pad);
          var width=Math.min(vw-left-2,best.width+pad*2);
          var height=Math.min(vh-top-2,best.height+pad*2);
          port.postMessage({
            top:(top/vh*100).toFixed(2)+'%',
            left:(left/vw*100).toFixed(2)+'%',
            width:(width/vw*100).toFixed(2)+'%',
            height:(height/vh*100).toFixed(2)+'%'
          });
        }else{
          port.postMessage(null);
        }
      }catch(_){
        port.postMessage(null);
      }
      port.close();
      return;
    }
  });
  window.addEventListener('message',function(e){
    if(e.source!==parent || e.data?.type!=='persim:capture-frame' || !e.ports[0]) return;
    var port=e.ports[0];
    var boxes=Array.isArray(e.data.annotations)?e.data.annotations:[];
    var w=Math.max(320,Math.min(1600,document.documentElement.clientWidth||window.innerWidth||800));
    var h=Math.max(240,Math.min(1200,document.documentElement.clientHeight||window.innerHeight||600));
    var resolved=[];
    for(var i=0;i<boxes.length;i++){
      var b=boxes[i]||{};
      var r=null;
      if(typeof b.x==='number'&&typeof b.y==='number'&&typeof b.width==='number'&&typeof b.height==='number'){
        r={x:b.x,y:b.y,width:b.width,height:b.height};
      }else if(typeof b.selector==='string'&&b.selector.trim()){
        try{
          var el=document.querySelector(b.selector);
          if(el){
            var cr=el.getBoundingClientRect();
            if(cr.width>2&&cr.height>2) r={x:Math.max(4,cr.left),y:Math.max(4,cr.top),width:Math.min(w-8,cr.width),height:Math.min(h-8,cr.height)};
          }
        }catch(_){}
      }
      if(r) resolved.push({step:Number(b.step||i+1),label:String(b.label||'').slice(0,40),x:r.x,y:r.y,width:r.width,height:r.height});
    }
    var overlaySvg='';
    for(var j=0;j<resolved.length;j++){
      var it=resolved[j];
      var esc=function(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');};
      overlaySvg+='<rect x="'+it.x+'" y="'+it.y+'" width="'+it.width+'" height="'+it.height+'" rx="6" fill="rgba(255,77,79,0.06)" stroke="#FF4D4F" stroke-width="2.5"/>';
      overlaySvg+='<circle cx="'+Math.max(14,it.x)+'" cy="'+Math.max(14,it.y)+'" r="11" fill="#FF4D4F"/>';
      overlaySvg+='<text x="'+Math.max(14,it.x)+'" y="'+Math.max(18,it.y+4)+'" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff" font-family="sans-serif">'+it.step+'</text>';
      if(it.label){
        var lx=Math.min(w-140,Math.max(28,it.x+16));
        var ly=Math.max(18,it.y-6);
        overlaySvg+='<text x="'+lx+'" y="'+ly+'" font-size="11" font-weight="600" fill="#FF4D4F" font-family="sans-serif">'+esc(it.label)+'</text>';
      }
    }
    try{
      var clone=document.documentElement.cloneNode(true);
      clone.querySelectorAll('script').forEach(function(s){s.remove();});
      var xhtml=new XMLSerializer().serializeToString(clone);
      var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><foreignObject width="100%" height="100%">'+xhtml+'</foreignObject>'+overlaySvg+'</svg>';
      var img=new Image();
      img.onload=function(){
        try{
          var c=document.createElement('canvas');
          c.width=w;c.height=h;
          var ctx=c.getContext('2d');
          ctx.fillStyle='#ffffff';ctx.fillRect(0,0,w,h);
          ctx.drawImage(img,0,0,w,h);
          port.postMessage({ok:true,dataUrl:c.toDataURL('image/png'),width:w,height:h,resolved:resolved});
        }catch(err){
          port.postMessage({ok:false,error:String(err&&err.message||err),resolved:resolved});
        }
      };
      img.onerror=function(){port.postMessage({ok:false,error:'svg_render_failed',resolved:resolved});};
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    }catch(err){
      port.postMessage({ok:false,error:String(err&&err.message||err),resolved:resolved});
    }
  });
  document.addEventListener('click',function(ev){
    if(ev.defaultPrevented||ev.button!==0||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey) return;
    var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;
    if(!a||a.target==='_blank'||a.hasAttribute('download')) return;
    var raw=(a.getAttribute('href')||'').trim();
    if(!raw||/^(?:https?:|mailto:|tel:|javascript:)/i.test(raw)) return;
    if(raw==='#'){ ev.preventDefault(); return; }
    if(raw[0]==='#') return;
    if(raw[0]==='?'||/^(?:\.\/)?[a-z0-9_.-]+\.html(?:[?#].*)?$/i.test(raw)){
      ev.preventDefault();
      var entryVal='';
      if(raw[0]==='?'){
        var next=new URLSearchParams(raw.slice(1).split('#')[0]);
        entryVal=(next.get('entry')||'').trim();
      }else{
        entryVal=raw.split(/[?#]/)[0].replace(/^\.\//,'').trim();
      }
      if(parent!==window&&entryVal){
        var viewKey=entryVal.replace(/\.html$/i,'').toLowerCase();
        parent.postMessage({type:'suria:navigate-page',v:2,ref:{kind:'view',view:viewKey,params:{}},href:entryVal,entry:entryVal},'*');
        return;
      }
      if(raw[0]==='?'){
        var cur=new URL(location.href);
        var next2=new URLSearchParams(raw.slice(1).split('#')[0]);
        var out=new URL(location.pathname,location.origin);
        if(cur.searchParams.has('source')&&!next2.has('source')) out.searchParams.set('source',cur.searchParams.get('source'));
        next2.forEach(function(v,k){ out.searchParams.set(k,v); });
        location.href=out.toString();
      }
    }
  },false);
  function notifyDomReady(){
    if(parent!==window) requestAnimationFrame(function(){
      parent.postMessage({type:'suria:frame-dom-ready'},'*');
    });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',notifyDomReady,{once:true});
  else notifyDomReady();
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
  const sharedBase = bootstrap.sharedAssetRoot ?? bootstrap.assetRoot;
  return input.replaceAll(prefix, sharedBase + 'shared/');
}

export function isolatePrototypeDocument(raw: string, bootstrap?: PrototypeBootstrap, base?: string): string {
  const html = bootstrap ? rewritePrototypeAssetUrls(raw, bootstrap) : raw;
  const policy = prototypePolicy(bootstrap?.assetRoot, html, bootstrap?.sharedAssetRoot);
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
