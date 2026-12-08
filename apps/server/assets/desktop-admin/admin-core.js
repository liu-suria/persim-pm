/* Persim Desktop Admin UI — Module 1/4: Core Namespace, View Sync & Formatters (ProTable v3.1, pure v2 navigation) */
(function () {
  "use strict";
  var PersimAdmin = window.PersimAdmin || {};

  /** The active v2 view: the runtime's own record, else the default template. */
  function activeViewKey() {
    var rt = window.persim;
    var key = rt && typeof rt.activeView === "function" ? rt.activeView() : "";
    if (key) return key;
    var tpl = document.querySelector("template[data-view][data-default]") || document.querySelector("template[data-view]");
    return tpl ? tpl.getAttribute("data-view") : "list";
  }

  function syncBodyView(viewKey) {
    if (!document.body) return "list";
    var q = viewKey || activeViewKey();
    var tpl = document.querySelector('template[data-view="' + q + '"]') || document.querySelector("template[data-view]");
    if (tpl) {
      if (tpl.dataset.bodyView) document.body.dataset.view = tpl.dataset.bodyView;
      if (tpl.dataset.bodyModule) document.body.dataset.module = tpl.dataset.bodyModule;
    } else if (!document.body.getAttribute("data-view")) {
      document.body.setAttribute("data-view", q);
    }
    if (!document.body.classList.contains("admin-prototype")) document.body.classList.add("admin-prototype");
    return document.body.dataset.view || q;
  }
  syncBodyView();
  if (!document.body) {
    var bodyMo = new MutationObserver(function () { if (document.body) { syncBodyView(); bodyMo.disconnect(); } });
    bodyMo.observe(document.documentElement, { childList: true });
  }
  window.addEventListener("persim:view-enter", function (ev) {
    syncBodyView(ev && ev.detail ? ev.detail.viewKey : "");
  });

  /** Switches view through the v2 runtime (pure v2: no query-string views or page reloads). */
  function navigateView(viewKey) {
    var rt = window.persim;
    if (rt && typeof rt.nav === "function") rt.nav("view:" + viewKey);
  }

  function formatCurrency(fenOrYuan, isFen) {
    var n = Number(fenOrYuan || 0);
    if (isFen) n = n / 100;
    return "¥" + n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function maskPhone(phone) {
    var s = String(phone || "").replace(/\D/g, "");
    return s.length === 11 ? s.slice(0, 3) + "****" + s.slice(7) : String(phone || "-");
  }

  function showToast(msg) {
    var old = document.getElementById("persimToast");
    if (old) old.remove();
    var t = document.createElement("div");
    t.id = "persimToast";
    t.setAttribute("role", "status");
    t.style.cssText = "position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:99999;padding:9px 18px;border-radius:8px;background:#1C1917;color:#FFFFFF;font-size:13px;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,.18);pointer-events:none;";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.remove(); }, 2200);
  }

  PersimAdmin.syncBodyView = syncBodyView;
  PersimAdmin.navigate = navigateView;
  PersimAdmin.formatCurrency = formatCurrency;
  PersimAdmin.maskPhone = maskPhone;
  PersimAdmin.showToast = showToast;
  PersimAdmin.refreshSemantics = function () {};
  PersimAdmin.activeView = activeViewKey;
  window.PersimAdmin = PersimAdmin;
})();
