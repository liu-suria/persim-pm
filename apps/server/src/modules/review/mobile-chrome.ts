/**
 * Realistic iOS status bar (9:41 + Dynamic Island + vector signal/Wi-Fi/battery),
 * authentic WeChat Mini-Program capsule (•●• | ◉), and subtle bottom Home Indicator
 * injected at render time for mobile & miniprogram prototypes without altering any
 * inner `.screen-body` business layout.
 */
export function mobileNativeChromeCss(): string {
  return `
.suria-ios-statusbar{
  box-sizing:border-box!important;
  position:sticky!important;
  top:0!important;
  z-index:9998!important;
  display:flex!important;
  align-items:center!important;
  justify-content:space-between!important;
  width:100%!important;
  height:44px!important;
  min-height:44px!important;
  max-height:44px!important;
  padding:10px 20px 6px!important;
  margin:0!important;
  background:#fff!important;
  color:#0f172a!important;
  border:0!important;
  line-height:1!important;
  overflow:visible!important;
  flex-shrink:0!important;
  user-select:none!important;
}
.device-status,.device>.sb,.screen>.sb,.device-notch,.device-home-bar{
  display:none!important;
}
html body.page-toolbar-host[data-toolbar-area] .phone>.status,
html body.page-toolbar-host[data-toolbar-area] .phone>.statusbar,
html body.page-toolbar-host[data-toolbar-area] .mini-app-shell>.mini-app-statusbar,
html body .phone>.status,
html body .phone>.statusbar,
html body .mini-app-shell>.mini-app-statusbar{
  box-sizing:border-box!important;
  position:relative!important;
  display:flex!important;
  align-items:center!important;
  justify-content:space-between!important;
  height:44px!important;
  min-height:44px!important;
  max-height:44px!important;
  padding:10px 20px 6px!important;
  margin:0!important;
  background:#fff!important;
  color:#0f172a!important;
  border:0!important;
  line-height:1!important;
  overflow:visible!important;
  flex-shrink:0!important;
  user-select:none!important;
}
html body.page-toolbar-host[data-toolbar-area] .phone>.status::before,
html body.page-toolbar-host[data-toolbar-area] .phone>.status::after,
html body.page-toolbar-host[data-toolbar-area] .phone>.statusbar::before,
html body.page-toolbar-host[data-toolbar-area] .phone>.statusbar::after,
html body.page-toolbar-host[data-toolbar-area] .mini-app-shell>.mini-app-statusbar::before,
html body.page-toolbar-host[data-toolbar-area] .mini-app-shell>.mini-app-statusbar::after,
html body .phone>.status::before,html body .phone>.status::after,
html body .phone>.statusbar::before,html body .phone>.statusbar::after,
html body .mini-app-shell>.mini-app-statusbar::before,
html body .mini-app-shell>.mini-app-statusbar::after{
  content:none!important;
  display:none!important;
}
.suria-ios-time{
  display:inline-flex!important;
  align-items:center!important;
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif!important;
  font-size:14px!important;
  font-weight:600!important;
  line-height:18px!important;
  letter-spacing:-0.3px!important;
  color:#0f172a!important;
  font-variant-numeric:tabular-nums!important;
  min-width:44px!important;
}
.suria-ios-island{
  position:absolute!important;
  top:9px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
  width:92px!important;
  height:22px!important;
  border-radius:999px!important;
  background:#0b0d11!important;
  box-shadow:inset 0 0 0 0.5px rgba(255,255,255,0.08)!important;
  pointer-events:none!important;
}
.suria-ios-island::after{
  content:""!important;
  position:absolute!important;
  top:6px!important;
  right:13px!important;
  width:10px!important;
  height:10px!important;
  border-radius:50%!important;
  background:radial-gradient(circle at 35% 35%,#253659 0%,#0f172a 55%,#05070a 100%)!important;
  box-shadow:0 0 0 1px rgba(255,255,255,0.06)!important;
}
.suria-ios-icons{
  display:inline-flex!important;
  align-items:center!important;
  gap:5px!important;
  color:#0f172a!important;
  flex-shrink:0!important;
}
html body.page-toolbar-host[data-toolbar-area] .phone>.nav,
html body.page-toolbar-host[data-toolbar-area] .mini-app-shell>.mini-app-navbar,
html body .phone>.nav,
html body .mini-app-shell>.mini-app-navbar{
  box-sizing:border-box!important;
  display:flex!important;
  align-items:center!important;
  justify-content:space-between!important;
  position:relative!important;
  height:44px!important;
  min-height:44px!important;
  padding:0 12px!important;
  background:#fff!important;
  border-bottom:1px solid #eef2f6!important;
  flex-shrink:0!important;
}
html body .phone>.nav>strong,
html body .mini-app-shell>.mini-app-navbar>strong,
html body .mini-app-shell>.mini-app-navbar .mini-app-title{
  position:absolute!important;
  left:50%!important;
  transform:translateX(-50%)!important;
  max-width:52%!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
  white-space:nowrap!important;
  font-size:15.5px!important;
  font-weight:600!important;
  color:#0f172a!important;
  pointer-events:none!important;
}
.suria-wx-capsule{
  display:inline-flex!important;
  align-items:center!important;
  justify-content:space-between!important;
  width:78px!important;
  height:28px!important;
  padding:0 9px!important;
  border-radius:999px!important;
  border:0.8px solid rgba(15,23,42,0.14)!important;
  background:rgba(255,255,255,0.9)!important;
  box-sizing:border-box!important;
  flex-shrink:0!important;
  color:#0f172a!important;
  margin-left:auto!important;
}
.suria-wx-capsule-div{
  width:1px!important;
  height:14px!important;
  background:rgba(15,23,42,0.15)!important;
  flex-shrink:0!important;
}
.suria-ios-home-bar{
  position:fixed!important;
  left:50%!important;
  bottom:5px!important;
  transform:translateX(-50%)!important;
  width:124px!important;
  height:4px!important;
  border-radius:999px!important;
  background:rgba(15,23,42,0.22)!important;
  pointer-events:none!important;
  z-index:9999!important;
}
`;
}

export function mobileNativeChromeScript(forceMiniProgram: boolean): string {
  const signalSvg =
    '<svg width="16" height="11" viewBox="0 0 16 11" fill="currentColor" aria-hidden="true">' +
    '<rect x="0.5" y="7.2" width="2.5" height="3.3" rx="0.8"/>' +
    '<rect x="4.5" y="5.1" width="2.5" height="5.4" rx="0.8"/>' +
    '<rect x="8.5" y="2.8" width="2.5" height="7.7" rx="0.8"/>' +
    '<rect x="12.5" y="0.5" width="2.5" height="10" rx="0.8"/>' +
    '</svg>';
  const wifiSvg =
    '<svg width="14" height="11" viewBox="0 0 15 11" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M1.2 3.6C4.7 0.5 10.3 0.5 13.8 3.6"/>' +
    '<path d="M3.6 6.2C5.8 4.2 9.2 4.2 11.4 6.2"/>' +
    '<circle cx="7.5" cy="9.2" r="1.1" fill="currentColor" stroke="none"/>' +
    '</svg>';
  const batterySvg =
    '<svg width="23" height="11" viewBox="0 0 25 12" fill="none" aria-hidden="true">' +
    '<rect x="0.7" y="1" width="20.6" height="10" rx="2.6" stroke="currentColor" stroke-opacity="0.38" stroke-width="1.1"/>' +
    '<rect x="2.4" y="2.7" width="15.2" height="6.6" rx="1.4" fill="currentColor"/>' +
    '<path d="M22.5 4.2v3.6c0.8-0.3 1.3-1 1.3-1.8s-0.5-1.5-1.3-1.8z" fill="currentColor" fill-opacity="0.45"/>' +
    '</svg>';
  const wxDotsSvg =
    '<svg width="18" height="10" viewBox="0 0 18 10" fill="currentColor" aria-hidden="true">' +
    '<circle cx="3" cy="5" r="1.4"/>' +
    '<circle cx="9" cy="5" r="2.1"/>' +
    '<circle cx="15" cy="5" r="1.4"/>' +
    '</svg>';
  const wxTargetSvg =
    '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/>' +
    '<circle cx="8" cy="8" r="2.2" fill="currentColor"/>' +
    '</svg>';

  const backChevronSvg =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M15 18l-6-6 6-6"/>' +
    '</svg>';

  return `
function enhanceMobileChrome(){
  try{
    if(!document.body)return;
    var statusHtml='<span class="suria-ios-time">9:41</span>'
      +'<span class="suria-ios-island" aria-hidden="true"></span>'
      +'<span class="suria-ios-icons">${signalSvg}${wifiSvg}${batterySvg}</span>';
    var shells=document.querySelectorAll('.phone,.mini-app-shell');
    var isMini=${forceMiniProgram ? 'true' : 'false'}||/小程序/.test((document.body&&document.body.dataset&&document.body.dataset.toolbarArea)||'')||Boolean(document.querySelector('.mini-app-shell'));
    if(shells.length){
      shells.forEach(function(shell){
        if(shell.dataset)shell.dataset.repairShellNormalized='true';
        var st=shell.querySelector(':scope>.status,:scope>.statusbar,:scope>.mini-app-statusbar,:scope>.suria-ios-statusbar');
        if(st){
          if(!st.querySelector('.suria-ios-icons'))st.innerHTML=statusHtml;
        }else{
          var stBar=document.createElement('div');
          stBar.className='suria-ios-statusbar';
          stBar.setAttribute('aria-hidden','true');
          stBar.innerHTML=statusHtml;
          shell.insertBefore(stBar,shell.firstChild);
        }
        var nav=shell.querySelector(':scope>.nav,:scope>.mini-app-navbar');
        if(nav){
          var backEl=nav.querySelector('[data-lucide="chevron-left"]');
          if(backEl&&!backEl.querySelector('svg')){
            var backSpan=document.createElement('span');
            backSpan.style.cssText='display:inline-flex;align-items:center;color:#0f172a;flex-shrink:0;';
            backSpan.innerHTML='${backChevronSvg}';
            backEl.replaceWith(backSpan);
          }
        }
        if(nav&&isMini&&!nav.querySelector('.suria-wx-capsule')){
          var existingCap=nav.querySelector('.mini-app-capsule,.wx-capsule,.capsule,[data-lucide="more-horizontal"]');
          var cap=document.createElement('span');
          cap.className='suria-wx-capsule';
          cap.setAttribute('aria-hidden','true');
          cap.innerHTML='${wxDotsSvg}<span class="suria-wx-capsule-div"></span>${wxTargetSvg}';
          if(existingCap){
            existingCap.replaceWith(cap);
          }else{
            var last=nav.lastElementChild;
            if(last&&last.tagName!=='STRONG'&&last!==nav.firstElementChild&&!last.classList.contains('mini-app-title')){
              last.replaceWith(cap);
            }else{
              nav.appendChild(cap);
            }
          }
        }
      });
    }else if(!document.querySelector('.suria-ios-icons,.suria-ios-statusbar')){
      var host=document.querySelector('.device>.screen,.device')
        ||document.querySelector('body>.m-page,body>.ui-page')
        ||document.body;
      var injected=document.createElement('div');
      injected.className='suria-ios-statusbar';
      injected.setAttribute('aria-hidden','true');
      injected.innerHTML=statusHtml;
      host.insertBefore(injected,host.firstChild);
    }
    if(!document.querySelector('.suria-ios-home-bar')){
      var bar=document.createElement('div');
      bar.className='suria-ios-home-bar';
      bar.setAttribute('aria-hidden','true');
      document.body.appendChild(bar);
    }
  }catch(e){}
}
enhanceMobileChrome();
setTimeout(enhanceMobileChrome,120);
setTimeout(enhanceMobileChrome,400);
`;
}
