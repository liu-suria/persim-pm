import type { MountMode } from '@persim/shared';

export interface RuntimeViewSpec {
  key: string;
  mount: MountMode;
  reviewOnly?: boolean;
  scenario?: Record<string, unknown>;
}

export interface RuntimeScriptOptions {
  pageId: string;
  frameId?: string;
  defaultView: string;
  initialView: string;
  views: readonly RuntimeViewSpec[];
  sessionKey?: string;
}

function safeJsonEmbed(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds the L4 iframe runtime script injected before page scripts (§4.2, §2.2, §2.3).
 * Provides:
 * - `window.persim = { view, nav, toast, state, switchView, activeView }`
 * - `<template data-view>` mount/dispose lifecycle with `AbortSignal` and `data-active-view`
 * - `scenario` mode bootstrap (`window.__PROTOTYPE_SCENARIO__`) and reload on switch
 * - `isolated` mode `<iframe srcdoc>` fallback
 * - Delegated `[data-nav]` click handler posting v2 `suria:navigate-page` messages
 */
export function buildL4RuntimeScript(opts: RuntimeScriptOptions): string {
  const config = {
    pageId: opts.pageId,
    frameId: opts.frameId ?? '',
    defaultView: opts.defaultView,
    initialView: opts.initialView,
    sessionKey: opts.sessionKey ?? 'default',
    views: opts.views.map((v) => ({
      key: v.key,
      mount: v.mount,
      reviewOnly: Boolean(v.reviewOnly),
      scenario: v.scenario ?? null,
    })),
  };

  return `(function(){
"use strict";
var CFG = ${safeJsonEmbed(config)};
var viewMap = Object.create(null);
for (var i = 0; i < CFG.views.length; i++) viewMap[CFG.views[i].key] = CFG.views[i];

function hashViewKey() {
  try {
    var m = /(?:^|[#&])view=([a-z][a-z0-9-]{0,39})/i.exec(window.location.hash || "");
    return m ? m[1].toLowerCase() : "";
  } catch (_) { return ""; }
}

var currentView = hashViewKey() || CFG.initialView || CFG.defaultView;
if (!viewMap[currentView]) currentView = CFG.defaultView;

// Scenario mount bootstrap MUST run before page scripts (§2.2)
var initSpec = viewMap[currentView];
if (initSpec && initSpec.mount === "scenario" && initSpec.scenario !== null) {
  window.__PROTOTYPE_SCENARIO__ = initSpec.scenario;
}

var handlers = Object.create(null);
var activeAbort = null;
var activeDispose = null;
var memState = Object.create(null);
var reqSeq = 0;

function stateKey(k) { return "persim:state:" + CFG.sessionKey + ":" + CFG.pageId + ":" + k; }

var stateApi = {
  get: function(k) {
    try {
      var raw = window.sessionStorage.getItem(stateKey(k));
      return raw === null ? memState[k] : JSON.parse(raw);
    } catch (_) { return memState[k]; }
  },
  set: function(k, v) {
    memState[k] = v;
    try { window.sessionStorage.setItem(stateKey(k), JSON.stringify(v)); } catch (_) {}
  }
};

function showToast(text) {
  if (!text || !document.body) return;
  var el = document.getElementById("__persim_toast__");
  if (!el) {
    el = document.createElement("div");
    el.id = "__persim_toast__";
    el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:rgba(28,25,23,.92);box-shadow:0 8px 24px rgba(28,25,23,.22);color:#fff;padding:8px 14px;border-radius:999px;font:500 13px/1.3 -apple-system,BlinkMacSystemFont,sans-serif;pointer-events:none;transition:opacity .2s;opacity:0;max-width:85vw;text-align:center;";
    document.body.appendChild(el);
  }
  el.textContent = String(text);
  el.style.opacity = "1";
  clearTimeout(el.__t);
  el.__t = setTimeout(function() { el.style.opacity = "0"; }, 2200);
}

function parseNavString(raw, el) {
  var trimmed = String(raw || "").trim();
  var lower = trimmed.toLowerCase();
  var params = {};
  if (el && el.attributes) {
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      var n = a.name.toLowerCase();
      if (n.indexOf("data-nav-param-") === 0) {
        var key = n.slice(15).replace(/-([a-z0-9])/g, function(_, c) { return c.toUpperCase(); });
        if (key) params[key] = a.value;
      }
    }
  }
  if (lower === "back") return { kind: "back" };
  if (lower.indexOf("https://") === 0 || lower.indexOf("external:") === 0) {
    return { kind: "external", href: lower.indexOf("external:") === 0 ? trimmed.slice(9).trim() : trimmed };
  }
  if (lower.indexOf("view:") === 0) {
    var vBody = trimmed.slice(5).trim();
    var q = vBody.indexOf("?");
    return { kind: "view", view: (q >= 0 ? vBody.slice(0, q) : vBody).toLowerCase(), params: params };
  }
  if (lower.indexOf("page:") === 0) {
    var pBody = trimmed.slice(5).trim();
    var pq = pBody.indexOf("?");
    var pKey = (pq >= 0 ? pBody.slice(0, pq) : pBody).toLowerCase();
    var targetView = el ? (el.getAttribute("data-nav-view") || "").trim().toLowerCase() : "";
    var ref = { kind: "page", pageKey: pKey, params: params };
    if (targetView) ref.view = targetView;
    return ref;
  }
  return null;
}

function postNavMessage(ref, params) {
  try {
    window.parent.postMessage({
      type: "suria:navigate-page",
      v: 2,
      frameId: CFG.frameId,
      sourceView: currentView,
      ref: ref,
      params: params || {},
      requestId: "nav_" + (++reqSeq)
    }, "*");
  } catch (_) {}
}

function disposeActive() {
  if (activeAbort) { try { activeAbort.abort(); } catch (_) {} activeAbort = null; }
  if (typeof activeDispose === "function") { try { activeDispose(); } catch (_) {} }
  activeDispose = null;
}

function mountView(key, params) {
  var spec = viewMap[key];
  if (!spec) return false;
  if (spec.mount === "scenario" && key !== currentView) {
    window.location.hash = "#view=" + encodeURIComponent(key);
    window.location.reload();
    return true;
  }
  disposeActive();
  currentView = key;
  var outlet = document.querySelector("[data-view-outlet]");
  if (spec.mount === "template" && outlet) {
    var tpl = document.querySelector('template[data-view="' + key + '"]');
    outlet.innerHTML = "";
    outlet.setAttribute("data-active-view", key);
    if (tpl && tpl.content) outlet.appendChild(document.importNode(tpl.content, true));
  } else if (spec.mount === "isolated" && outlet) {
    var isoTpl = document.querySelector('template[data-view="' + key + '"]');
    outlet.innerHTML = "";
    outlet.setAttribute("data-active-view", key);
    var frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.style.cssText = "width:100%;height:100%;border:0;display:block;";
    frame.srcdoc = isoTpl ? isoTpl.innerHTML : "";
    outlet.appendChild(frame);
  }
  activeAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
  var root = outlet || document.body;
  var fn = handlers[key];
  if (typeof fn === "function" && root) {
    var ctx = { viewKey: key, params: params || {}, signal: activeAbort ? activeAbort.signal : undefined, nav: persimApi.nav };
    var ret = fn(root, ctx);
    if (typeof ret === "function") activeDispose = ret;
  }
  var ev = new CustomEvent("persim:view-enter", { detail: { viewKey: key, params: params || {} } });
  if (root) root.dispatchEvent(ev);
  window.dispatchEvent(ev);
  return true;
}

var persimApi = {
  view: function(key, mountFn) {
    var k = String(key || "").trim().toLowerCase();
    if (!k || typeof mountFn !== "function") return;
    handlers[k] = mountFn;
    if (document.readyState !== "loading" && k === currentView) {
      var outlet = document.querySelector("[data-view-outlet]");
      var root = outlet || document.body;
      if (root && (!activeAbort)) {
        activeAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
        var ret = mountFn(root, { viewKey: k, params: {}, signal: activeAbort ? activeAbort.signal : undefined, nav: persimApi.nav });
        if (typeof ret === "function") activeDispose = ret;
      }
    }
  },
  nav: function(refStr, extraParams) {
    var ref = typeof refStr === "string" ? parseNavString(refStr, null) : refStr;
    if (!ref) return;
    var merged = Object.assign({}, ref.params || {}, extraParams || {});
    if (ref.kind === "view") {
      mountView(ref.view, merged);
      postNavMessage({ kind: "view", view: ref.view, params: merged }, merged);
      return;
    }
    if (ref.kind === "external" && ref.href) {
      window.open(ref.href, "_blank", "noopener,noreferrer");
      return;
    }
    postNavMessage(ref, merged);
  },
  toast: showToast,
  state: stateApi,
  switchView: function(key, params) { return mountView(String(key || "").toLowerCase(), params); },
  activeView: function() { return currentView; }
};

window.persim = persimApi;

document.addEventListener("click", function(e) {
  var target = e.target && e.target.closest ? e.target.closest("[data-nav]") : null;
  if (!target) return;
  var raw = target.getAttribute("data-nav");
  if (!raw) return;
  var ref = parseNavString(raw, target);
  if (!ref) return;
  e.preventDefault();
  persimApi.nav(ref, ref.params);
}, false);

window.addEventListener("message", function(e) {
  var data = e && e.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "persim:switch-view" && typeof data.viewKey === "string") {
    mountView(data.viewKey.toLowerCase(), data.params || {});
  }
});

var domMounted = false;
var handlersRan = false;
function mountDomOnly() {
  if (domMounted) return;
  domMounted = true;
  var spec = viewMap[currentView];
  if (spec && (spec.mount === "template" || spec.mount === "isolated")) {
    var outlet = document.querySelector("[data-view-outlet]");
    var tpl = document.querySelector('template[data-view="' + currentView + '"]');
    if (outlet && tpl && spec.mount === "template") {
      outlet.innerHTML = "";
      outlet.setAttribute("data-active-view", currentView);
      outlet.appendChild(tpl.content.cloneNode(true));
    }
  }
}
function onReady() {
  if (handlersRan) return;
  handlersRan = true;
  var spec = viewMap[currentView];
  if (spec && (spec.mount === "template" || spec.mount === "isolated")) {
    if (domMounted && spec.mount === "template") {
      var outlet = document.querySelector("[data-view-outlet]");
      var fn = handlers[currentView];
      if (outlet && typeof fn === "function") {
        var ac = typeof AbortController !== "undefined" ? new AbortController() : null;
        activeAbort = ac;
        try {
          var disp = fn(outlet, { viewKey: currentView, params: {}, signal: ac ? ac.signal : null, nav: persimApi.nav });
          if (typeof disp === "function") activeDispose = disp;
        } catch (err) { console.error(err); }
      }
      window.dispatchEvent(new CustomEvent("persim:view-enter", { detail: { viewKey: currentView, params: {} } }));
    } else {
      mountView(currentView, {});
    }
  } else {
    window.dispatchEvent(new CustomEvent("persim:view-enter", { detail: { viewKey: currentView, params: {} } }));
  }
}
persimApi.__mountDomOnly = mountDomOnly;
persimApi.__mountNow = onReady;
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onReady, { once: true });
else onReady();
})();`;
}
