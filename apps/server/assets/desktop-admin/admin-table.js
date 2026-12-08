/* Persim Desktop Admin UI — Module 3/4: ProTable Filtering, More-Toggle & Dynamic App Hydration */
(function () {
  "use strict";
  var PersimAdmin = window.PersimAdmin || (window.PersimAdmin = {});

  function toggleMoreFilters(btn) {
    var flt = btn.closest(".persim-protable-filter, form, section");
    if (!flt) return;
    var isExpanded = flt.classList.toggle("persim-expanded");
    Array.from(flt.querySelectorAll(".persim-extra-field")).forEach(function (el) { el.hidden = !isExpanded; });
    btn.textContent = isExpanded ? "收起条件 ▴" : "更多条件 ▾";
    btn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
  }

  function filterTable(isReset) {
    var table = document.querySelector("table tbody");
    if (!table) return;
    var rows = Array.from(table.querySelectorAll("tr"));
    if (isReset) {
      document.querySelectorAll(".persim-protable-filter input:not([type=hidden]):not([type=checkbox]):not([type=radio])").forEach(function (i) { i.value = ""; });
      document.querySelectorAll(".persim-protable-filter select").forEach(function (s) { s.selectedIndex = 0; });
      rows.forEach(function (tr) { tr.style.display = ""; });
      return;
    }
    var terms = [];
    document.querySelectorAll(".persim-protable-filter input:not([type=hidden]):not([type=checkbox]):not([type=radio])").forEach(function (i) {
      var v = (i.value || "").trim().toLowerCase();
      if (v) terms.push(v);
    });
    document.querySelectorAll(".persim-protable-filter select").forEach(function (s) {
      var opt = s.options[s.selectedIndex];
      var t = opt ? (opt.textContent || "").trim() : "";
      if (s.selectedIndex > 0 && t && !/^(全部|请选择)/.test(t)) terms.push(t.toLowerCase());
    });
    rows.forEach(function (tr) {
      var txt = (tr.textContent || "").toLowerCase();
      tr.style.display = terms.every(function (t) { return txt.indexOf(t) >= 0; }) ? "" : "none";
    });
  }

  function hydrateDynamicApps() {
    var view = PersimAdmin.activeView ? PersimAdmin.activeView() : "";
    var isDlg = String(view || "").toLowerCase().indexOf("dialog") >= 0;

    document.querySelectorAll("button, a").forEach(function (b) {
      if (b.closest("td, .modal, dialog")) return;
      var t = (b.textContent || "").replace(/\s+/g, "").trim();
      if (t === "查询" && !b.classList.contains("sem-btn-query")) b.classList.add("sem-btn-query");
      else if (t === "重置" && !b.classList.contains("sem-btn-neutral")) b.classList.add("sem-btn-neutral");
    });

    document.querySelectorAll("#app .filters, #app .filter-bar, form#search").forEach(function (flt) {
      if (flt.classList.contains("persim-protable-filter")) return;
      var fields = Array.from(flt.children).filter(function (ch) {
        return !ch.matches(".order-query-actions, .filter-actions, .actions, button") && !!ch.querySelector("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select");
      });
      if (!fields.length) return;
      flt.classList.add("persim-protable-filter");
      var actGroup = flt.querySelector(".persim-filter-actions") || document.createElement("div");
      actGroup.className = "persim-filter-actions";
      var oldAct = flt.querySelector(".order-query-actions, .filter-actions, .actions") || (flt.parentElement && flt.parentElement.querySelector(":scope > .order-query-actions, :scope > .filter-actions"));
      if (oldAct && oldAct !== actGroup) {
        Array.from(oldAct.querySelectorAll("button, a")).forEach(function (b) {
          var t = (b.textContent || "").trim();
          if (t === "刷新") { b.remove(); return; }
          if (t === "查询") b.classList.add("sem-btn-query");
          else if (t === "重置") b.classList.add("sem-btn-neutral");
          actGroup.appendChild(b);
        });
        oldAct.remove();
      }
      Array.from(flt.children).forEach(function (ch) {
        if (ch !== actGroup && fields.indexOf(ch) === -1 && ch.matches("button, a")) {
          if ((ch.textContent || "").trim() === "刷新") { ch.remove(); return; }
          actGroup.appendChild(ch);
        } else if (ch !== actGroup && fields.indexOf(ch) === -1 && (ch.textContent || "").trim().length < 24 && !ch.querySelector("input, select, button")) {
          ch.hidden = true;
        }
      });
      fields.forEach(function (f, idx) {
        f.classList.add("persim-filter-field");
        if (fields.length > 4 && idx >= 3) { f.classList.add("persim-extra-field"); f.hidden = true; }
      });
      if (fields.length > 4 && !actGroup.querySelector(".sem-btn-more")) {
        var mb = document.createElement("button");
        mb.type = "button"; mb.className = "button sem-btn-more"; mb.textContent = "更多条件 ▾";
        actGroup.appendChild(mb);
      }
      flt.appendChild(actGroup);
    });

    if (isDlg && !document.querySelector(".persim-dialog-spec-card")) {
      var cards = Array.from(document.querySelectorAll(".summary-grid > *, .dialog-grid > *, .dialogs-grid > *, .dialog-card, .modal-card, .specimen, article.generated-dialog-card"))
        .filter(function (c) { return !c.closest(".persim-dialog-spec-card") && c.tagName !== "SCRIPT" && c.tagName !== "STYLE" && (c.textContent || "").trim().length > 20; });
      if (!cards.length) {
        cards = Array.from(document.querySelectorAll("main > section, #app > section, #app > article"))
          .filter(function (c) { return !c.closest(".persim-dialog-spec-card") && (c.textContent || "").trim().length > 20; });
      }
      cards.forEach(function (card, idx) {
        if (card.closest(".persim-dialog-spec-card") || !card.parentNode) return;
        var h = card.querySelector("h2, h3, h4, header");
        var title = h ? h.textContent.replace(/[×✕]/g, "").trim() : ("弹窗 " + (idx + 1));
        var outer = document.createElement("div"); outer.className = "persim-dialog-spec-card";
        var hd = document.createElement("div"); hd.className = "persim-dialog-spec-hd"; hd.textContent = title;
        var row = document.createElement("div"); row.className = "persim-dialog-spec-row";
        var left = document.createElement("div"); left.className = "persim-dialog-spec-left";
        var aside = document.createElement("aside"); aside.className = "persim-dialog-spec-aside";
        aside.innerHTML = '<h4>' + title + '<span>交互与字段规范</span></h4><p style="margin:0;color:#57534E;">业务操作弹窗：提交前校验全部必填字段、数值范围与业务状态边界，确认后落库并刷新列表。</p>';
        card.parentNode.classList.add("persim-dialog-spec-stack");
        card.parentNode.insertBefore(outer, card);
        left.appendChild(card); row.appendChild(left); row.appendChild(aside);
        outer.appendChild(hd); outer.appendChild(row);
      });
    }
  }

  PersimAdmin.toggleMoreFilters = toggleMoreFilters;
  PersimAdmin.filterTable = filterTable;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { hydrateDynamicApps(); setTimeout(hydrateDynamicApps, 180); });
  } else {
    hydrateDynamicApps();
    setTimeout(hydrateDynamicApps, 180);
  }
})();

/* Auto-stamp data-filter-type on dynamically JS-rendered filter fields so 100% of views obey the 9-type width matrix */
(function stampFilterControlTypes() {
  function classify(el) {
    if (el.getAttribute("data-filter-type")) return;
    var inputs = Array.prototype.slice.call(el.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select"));
    var txt = (el.textContent || "").replace(/\s+/g, " ").trim();
    var ph = inputs.map(function (i) { return i.getAttribute("placeholder") || ""; }).join(" ");
    var combined = txt + " " + ph;
    var ft = "input-keyword";
    if (inputs.length >= 2) {
      if (inputs.every(function (i) { return i.tagName === "SELECT"; })) ft = "cascader";
      else if (inputs.every(function (i) { return i.type === "number" || /金额|价|元|数/.test(combined); })) ft = "number-range";
      else ft = "date-range";
    } else if (inputs[0]) {
      var inp = inputs[0];
      if (inp.tagName === "SELECT") {
        var opts = Array.prototype.slice.call(inp.querySelectorAll("option")).map(function (o) { return o.textContent.trim(); });
        var maxLen = opts.reduce(function (m, s) { return Math.max(m, s.length); }, 0);
        ft = (/状态|是否|开关|方向|启用|上架/.test(txt) && maxLen <= 6) ? "select-sm" : "select";
      } else if (inp.type === "date" || inp.type === "month" || inp.type === "datetime-local") {
        ft = "date";
      } else if (/单号|编号|编码|SKU|SPU|流水|ID|手机|电话/.test(combined)) {
        ft = "input-code";
      } else {
        ft = "input-keyword";
      }
    }
    el.setAttribute("data-filter-type", ft);
  }
  function run() {
    document.querySelectorAll(".persim-protable-filter").forEach(function (f) {
      if (!f.getAttribute("data-ctrl")) f.setAttribute("data-ctrl", "filter-bar");
      Array.prototype.slice.call(f.children).forEach(function (el) {
        if (el.classList && el.classList.contains("persim-filter-field")) classify(el);
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(run, 40); });
  else setTimeout(run, 40);
})();

/* Global CSP-safe form submit & filter/reset handler (covers ALL 44 admin list pages including .v2-filter-card) */
(function preventCspFormSubmit() {
  function runUniversalFilter(root, isReset) {
    var container = (root && root.closest && root.closest(".persim-protable-filter, .v2-filter-card, form, .filter-bar, .filters, .filter-card")) || document.querySelector(".persim-protable-filter, .v2-filter-card, form");
    var inputs = container ? Array.prototype.slice.call(container.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select")) : [];
    if (isReset) {
      inputs.forEach(function (el) {
        if (el.tagName === "SELECT") el.selectedIndex = 0;
        else el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    var terms = isReset ? [] : inputs.map(function (el) {
      var v = (el.value || "").trim().toLowerCase();
      if (!v || v === "all" || v === "全部" || /^全部/.test(v)) return "";
      if (el.tagName === "SELECT") {
        var opt = el.options[el.selectedIndex];
        var ot = opt ? (opt.textContent || "").trim().toLowerCase() : v;
        return /^全部/.test(ot) ? "" : ot;
      }
      return v;
    }).filter(Boolean);
    var tbody = document.querySelector("table tbody");
    if (!tbody) return;
    Array.prototype.slice.call(tbody.querySelectorAll("tr")).forEach(function (tr) {
      if (tr.classList.contains("persim-empty-row")) return;
      if (!terms.length) { tr.style.display = ""; return; }
      var rowTxt = (tr.textContent || "").toLowerCase();
      var ok = terms.every(function (t) { return rowTxt.indexOf(t) >= 0; });
      tr.style.display = ok ? "" : "none";
    });
  }

  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!form || form.tagName !== "FORM") return;
    e.preventDefault();
    runUniversalFilter(form, false);
  }, true);

  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest("button, input[type=submit], input[type=reset]") : null;
    if (!btn || btn.closest("td, #persimRuntimeModalMask, dialog, .modal, .rc-modal")) return;
    var txt = (btn.textContent || btn.value || "").replace(/\s+/g, "").trim();
    if (txt === "查询" || txt === "搜索" || txt === "筛选") {
      if (btn.closest("form") && (btn.type === "submit" || !btn.getAttribute("type"))) e.preventDefault();
      setTimeout(function () { runUniversalFilter(btn, false); }, 20);
    } else if (txt === "重置") {
      if (btn.closest("form")) e.preventDefault();
      setTimeout(function () { runUniversalFilter(btn, true); }, 20);
    }
  }, true);

  // Safe shims for OP-030 / OP-031 / SP-007 legacy inline onclick="applyFilter()" / "applySpFilter()"
  if (typeof window.applyFilter !== "function") window.applyFilter = function () { runUniversalFilter(null, false); };
  if (typeof window.applySpFilter !== "function") window.applySpFilter = function () { runUniversalFilter(null, false); };
  if (typeof window.resetFilter !== "function") window.resetFilter = function () { runUniversalFilter(null, true); };
  if (typeof window.resetSpFilter !== "function") window.resetSpFilter = function () { runUniversalFilter(null, true); };
})();

/* Enforce consistent 4-color Scheme B semantics on ALL table operations column links/buttons */
(function normalizeTableActionSemantics() {
  function apply() {
    document.querySelectorAll("table tbody td:last-child a, table tbody td:last-child button").forEach(function (el) {
      if (el.classList.contains("sem-link-disabled") || el.disabled) return;
      var t = (el.textContent || "").replace(/\s+/g, "").trim();
      if (!t) return;
      el.classList.remove("sem-link-primary", "sem-link-success", "sem-link-neutral", "sem-link-danger");
      if (/^(删除|移出|驳回|申请退款|撤销|作废)$/.test(t)) {
        el.classList.add("sem-link-danger");
      } else if (/^(启用|上架|上线|开启|恢复|恢复在岗|通过|确认|代确认)$/.test(t)) {
        el.classList.add("sem-link-success");
      } else if (/^(停用|下架|下线|关闭|停止发放|暂停)$/.test(t)) {
        el.classList.add("sem-link-neutral");
      } else {
        el.classList.add("sem-link-primary");
      }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { apply(); setTimeout(apply, 180); });
  else { apply(); setTimeout(apply, 180); }
})();

/* === Unified List Header Compaction (Hide Top H1, Relocate CTA Buttons) === */
(function () {
  function compactTopListHeader() {
    // Only apply on list views (preserve detail / editor / dialogs views that have back buttons or standalone titles)
    var bodyView = (document.body && document.body.getAttribute('data-view')) || '';
    if (/(?:detail|edit|editor|preview|dialog|create|form)/i.test(bodyView)) return;
    if (!document.querySelector('table')) return;

    var h1 = document.querySelector('h1');
    if (!h1 || h1.closest('dialog, [data-overlay], .ui-modal, .persim-modal-shell')) return;
    // Skip if h1 is inside a KPI/dashboard overview card
    if (h1.closest('.dashboard-overview, .ops-detail, .detail-header')) return;

    // Identify the header container wrapping h1 (e.g. .page-head, .page-header, .ui-page-head, header, or immediate flex parent)
    var headerBox = h1.closest('.page-head, .page-header, .ui-page-head, .list-head, .head-row, .topbar, header');
    if (!headerBox) {
      var p = h1.parentElement;
      if (p && p.tagName !== 'BODY' && p.tagName !== 'MAIN' && !p.querySelector('table, form, .filter-card, .v2-filter-card')) {
        headerBox = p;
      }
    }

    var targetBox = headerBox || h1;
    // Collect any interactive buttons / role selectors co-located in the header row
    var controls = [];
    if (headerBox) {
      var directActions = headerBox.querySelectorAll('button, a.btn, a.ui-btn, select');
      directActions.forEach(function (el) {
        if (el.closest('nav, .breadcrumb, .ui-breadcrumb')) return;
        var txt = (el.textContent || '').trim();
        if (/^(返回|←)/.test(txt)) return;
        // If select is inside a small label/wrapper (like role switcher), move its wrapper
        if (el.tagName === 'SELECT' && el.parentElement && el.parentElement !== headerBox && el.parentElement.children.length <= 2) {
          if (controls.indexOf(el.parentElement) === -1) controls.push(el.parentElement);
        } else if (controls.indexOf(el) === -1) {
          controls.push(el);
        }
      });
    }

    if (controls.length > 0) {
      // Find existing table toolbar / count bar to host relocated buttons
      var toolbar =
        document.querySelector('.table-toolbar, .list-toolbar, .ui-toolbar, .toolbar, .table-head, .card-head, .result-bar, .table-meta, .meta-bar') ||
        document.querySelector('.table-card > div:first-child, .list-card > div:first-child, .panel > div:first-child, .card > div:first-child');
      if (!toolbar) {
        var tableEl = document.querySelector('table');
        var prevEl = tableEl && tableEl.parentElement && tableEl.parentElement.previousElementSibling;
        if (prevEl && !prevEl.querySelector('table') && prevEl.textContent.trim().length < 80) toolbar = prevEl;
      }
      var tableCard = document.querySelector('.table-card, .list-card, .ui-table-card, .table-wrap, .ui-table-wrap');
      var wrap = document.createElement('div');
      wrap.className = 'persim-relocated-actions';
      controls.forEach(function (c) { wrap.appendChild(c); });

      if (toolbar && !toolbar.querySelector('table')) {
        toolbar.style.display = 'flex';
        toolbar.style.alignItems = 'center';
        toolbar.style.justifyContent = 'space-between';
        toolbar.style.gap = '12px';
        toolbar.appendChild(wrap);
      } else if (tableCard && tableCard.parentElement) {
        var bar = document.createElement('div');
        bar.className = 'persim-relocated-bar';
        bar.appendChild(wrap);
        tableCard.parentElement.insertBefore(bar, tableCard);
      }
    }

    // Hide the top big-title header completely (reclaim top space)
    targetBox.style.display = 'none';
    // Also hide standalone breadcrumb right above it if present
    var prev = targetBox.previousElementSibling;
    if (prev && /breadcrumb|crumb/i.test(prev.className || '')) {
      prev.style.display = 'none';
    }

      }

  function separateAndPolishFilterCard() {
    var bodyView = (document.body && document.body.getAttribute('data-view')) || '';
    if (/(?:detail|edit|editor|preview|dialog|create|form)/i.test(bodyView)) return;
    // Tag universal filter card surface & separate fused filter bar from table card
    var qBtn = Array.prototype.slice.call(document.querySelectorAll('button')).find(function (b) {
      return /^(查询|搜索)$/.test((b.textContent || '').replace(/\s+/g, '').trim()) && !b.closest('dialog, [data-overlay], .persim-modal-shell');
    });
    if (qBtn) {
      var tbl = document.querySelector('table');
      var fBox = qBtn.closest('.persim-protable-filter, [data-ctrl="filter-bar"], .filter-card, .v2-filter-card, .ui-filter, .filter-bar, form.filter, form.filters, .filters, .filter-panel, .search-bar, .query-card');
      var tCard = tbl && tbl.closest('section.panel, .panel, .table-card, .list-card, .ui-table-card, .card');
      // If filter bar is fused inside the same single card as the table, lift the live DOM node out right before tCard
      if (
        fBox && tCard && fBox !== tCard && tCard.contains(fBox) &&
        !tCard.classList.contains('dispatch-main') &&
        !tCard.closest('.dashboard-dispatch') &&
        tCard.parentElement
      ) {
        tCard.parentElement.insertBefore(fBox, tCard);
        fBox.classList.add('persim-filter-surface');
      } else {
        var box = fBox || qBtn.closest('form, section, .card, .panel');
        if (box && !box.querySelector('table') && box.tagName !== 'MAIN' && box.tagName !== 'BODY') {
          box.classList.add('persim-filter-surface');
        }
      }
    }
  }

  function runListLayoutStandard() {
    compactTopListHeader();
    separateAndPolishFilterCard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runListLayoutStandard);
  } else {
    runListLayoutStandard();
  }
})();
