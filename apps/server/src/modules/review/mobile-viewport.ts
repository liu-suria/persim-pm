// The review station owns the device bezel. Identify the authored screen and
// flatten only its presentation ancestors; leave the business DOM, dialogs and controls in place.
export const mobileViewport = `<style data-review-viewport>
html[data-review-mobile],html[data-review-mobile] body{margin:0!important;padding:0!important;width:100%!important;max-width:none!important;height:100%!important}
html[data-review-mobile] body{--mobile-preview-width:100vw!important;display:block!important;overflow:hidden!important}
html[data-review-mobile] body [data-review-wrapper],html[data-review-mobile] body [data-review-device]{
 box-sizing:border-box!important;width:100%!important;min-width:0!important;max-width:none!important;
 height:100%!important;min-height:0!important;max-height:none!important;margin:0!important;padding:0!important;
 border:0!important;border-radius:0!important;box-shadow:none!important;transform:none!important}
html[data-review-mobile] body [data-review-wrapper]{display:block!important;position:static!important;overflow:visible!important}
html[data-review-mobile] body :is(#suria-viewport-root,[data-review-device]){
 position:fixed!important;inset:0!important;box-sizing:border-box!important;
 width:100vw!important;min-width:100vw!important;max-width:100vw!important;height:100dvh!important;
 margin:0!important;overflow-x:hidden!important}
html[data-review-mobile] body [data-review-device] > #app{width:100%!important;max-width:none!important}
html[data-review-mobile] body [data-review-device] > .device-status{width:100%!important;box-sizing:border-box!important}

html[data-review-mobile] [data-review-chrome]{display:none!important}
</style><script data-review-viewport>
(function(){
  var root=document.documentElement, device=null;
  function fit(){
    var selected=document.querySelector('article[data-suria-screen-active="1"]');
    var frame=selected && selected.querySelector('.phone,.device,.screen-phone,.recruit-phone');
    if(!frame) frame=document.querySelector('main.preview-stage > section.device,body > .screen,body > main.poster');
    if(!frame){
      var devices=Array.from(document.querySelectorAll('.phone,.device,.screen-phone,.recruit-phone')).filter(function(el){return el.getClientRects().length>0});
      if(devices.length===1) frame=devices[0];
    }
    if(!frame || !document.body.contains(frame)) return;
    if(device!==frame){
      document.querySelectorAll('[data-review-wrapper],[data-review-chrome],[data-review-device]').forEach(function(el){
        el.removeAttribute('data-review-wrapper');el.removeAttribute('data-review-device');el.removeAttribute('data-review-chrome');
      });
      device=frame;root.setAttribute('data-review-mobile','');frame.setAttribute('data-review-device','');
    }
    for(var child=frame; child && child!==document.body; child=child.parentElement){
      var parent=child.parentElement;if(!parent)break;
      if(parent!==document.body)parent.setAttribute('data-review-wrapper','');
      Array.from(parent.children).forEach(function(el){
        if(el===child)return;
        if(el.matches('h1,h2,h3,h4,.group-title,.step-tag,.tag,.label,.screen-label,.preview-heading,.design-rail,.page-flow-nav,.document-head,.mobile-switch:has(#page-select),.flow-group,.phase,.flow-item,.item') ||
          (el.matches('div,span,header') && !el.children.length && /^([A-Z]+[-–][A-Z0-9-]+|[0-9]+[.、] )/.test(el.textContent.trim())))el.setAttribute('data-review-chrome','');
      });
    }
  }
  var pending=false;
  function schedule(){if(!pending){pending=true;requestAnimationFrame(function(){pending=false;fit()})}}
  function start(){fit();new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-suria-screen-active']})}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
  window.addEventListener('load',fit);
})();</script>`;
