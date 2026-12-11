/* Persim Desktop Admin UI — Module 4/4: Content-Adaptive Unified 3-Part Modal Engine */
(function () {
  "use strict";
  var PersimAdmin = window.PersimAdmin || (window.PersimAdmin = {});

  /* Universal visibility detector: catches ANY native dialog or fixed overlay modal so double-modals NEVER happen */
  function isVisibleModalOpen() {
    var dialogs = document.querySelectorAll("dialog[open], #persimRuntimeModalMask, [aria-modal='true']");
    for (var i = 0; i < dialogs.length; i++) {
      var d = dialogs[i];
      var ds = getComputedStyle(d);
      var dr = d.getBoundingClientRect();
      if (ds.display !== "none" && ds.visibility !== "hidden" && parseFloat(ds.opacity || "1") > 0.05 && dr.width > 120 && dr.height > 80) {
        return true;
      }
    }
    // Universal geometric check: ANY visible full-viewport fixed overlay (catches .cms-layer, .ui-mask, .modal-mask, etc. regardless of class name!)
    var allOverlays = document.querySelectorAll("div, section, aside");
    for (var j = 0; j < allOverlays.length; j++) {
      var el = allOverlays[j];
      if (el.closest("template") || el.closest(".persim-dialog-spec-card")) continue;
      var s = getComputedStyle(el);
      if (s.position !== "fixed" || s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity || "1") <= 0.05) continue;
      var r = el.getBoundingClientRect();
      if (r.width >= window.innerWidth * 0.5 && r.height >= window.innerHeight * 0.5) {
        return true;
      }
    }
    return false;
  }

  function hasVisibleToast() {
    if (document.querySelector("#persimToast")) return true;
    var nodes = document.querySelectorAll(".toast, .ui-toast, .rc-toast, .fee-toast, .fc-toast, [class*='toast'], [role='status']");
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.closest("template")) continue;
      if (!(n.textContent || "").trim()) continue;
      var s = getComputedStyle(n);
      if (s.display !== "none" && s.visibility !== "hidden" && parseFloat(s.opacity || "1") > 0.05) {
        return true;
      }
    }
    return false;
  }

  var NON_MODAL_TEXT_RE = /^(×|✕|取消|关闭|返回|我知道了|好的|上一页|下一页|首页|尾页|查询|搜索|重置|刷新|更多条件|收起条件|复制|一键复制|已复制|展开|收起|全部展开|全部收起|清空|清除|全选|反选|\d+)$/;
  var CONFIRM_ACTION_RE = /^(启用|停用|禁用|上架|下架|删除|移除|作废|撤销|驳回|拒绝|通过|提交|提交审核|发布|撤回|解绑|冻结|解冻|关闭|恢复|归档|退款|打款|结算|核销|转派|改派|重置密码)/;
  var NON_MODAL_CONTAINER_SEL = ".rc-tree, .op11-tree, .tree, [class*='tree-panel'], [class*='tree-list'], [class*='tree-item'], nav, .tabs, .status-tabs, .ui-tabs, .ui-tab, [role='tab'], [role='tablist'], [role='tree'], [role='treeitem'], [role='menu'], [role='menuitem'], [role='option'], .persim-dialog-spec-card, .generated-dialog-page, .generated-dialog-card, .generated-specimen";

  function closeModal() {
    var mask = document.getElementById("persimRuntimeModalMask");
    if (mask) mask.remove();
  }

  /* SINGLE decoupled 3-part modal shell (content-adaptive width via CSS variables --modal-min-w / --modal-max-w) */
  function renderModalShell(opts) {
    closeModal();
    var size = opts.size || "md";
    var mask = document.createElement("div");
    mask.id = "persimRuntimeModalMask";
    mask.className = "modal-mask show persim-modal-mask";
    mask.setAttribute("role", "dialog");
    mask.setAttribute("aria-modal", "true");

    var shell = document.createElement("div");
    shell.className = "persim-modal-shell persim-modal-shell--" + size;
    if (opts.minWidth) shell.style.setProperty("--modal-min-w", opts.minWidth);
    if (opts.maxWidth) shell.style.setProperty("--modal-max-w", opts.maxWidth);

    var hd = document.createElement("div");
    hd.className = "persim-modal-hd";
    var h3 = document.createElement("h3");
    h3.textContent = opts.title || "操作";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "persim-modal-close";
    closeBtn.setAttribute("data-pclose", "1");
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.textContent = "×";
    hd.appendChild(h3);
    hd.appendChild(closeBtn);
    shell.appendChild(hd);

    var bd = document.createElement("div");
    bd.className = "persim-modal-bd";
    if (typeof opts.body === "string") bd.innerHTML = opts.body;
    else if (opts.body) bd.appendChild(opts.body);
    shell.appendChild(bd);

    if (opts.footer !== null) {
      var ft = document.createElement("div");
      ft.className = "persim-modal-ft";
      if (typeof opts.footer === "string") {
        ft.innerHTML = opts.footer;
      } else if (opts.footer instanceof Node) {
        ft.appendChild(opts.footer);
      } else {
        ft.innerHTML =
          '<button type="button" class="button sem-btn-neutral" data-pclose="1">取消</button>' +
          '<button type="button" class="button sem-btn-create" data-pconfirm="1">' + (opts.confirmLabel || "确认") + '</button>';
      }
      shell.appendChild(ft);
    }

    mask.appendChild(shell);
    document.body.appendChild(mask);

    mask.addEventListener("click", function (ev) {
      if (ev.target === mask || ev.target.closest("[data-pclose]")) {
        ev.preventDefault();
        closeModal();
        return;
      }
      var cf = ev.target.closest("[data-pconfirm]");
      if (cf) {
        ev.preventDefault();
        if (opts.onConfirm) opts.onConfirm(shell);
        else { closeModal(); PersimAdmin.showToast("操作已提交"); }
        return;
      }
      if (ev.defaultPrevented) return;
      var b = ev.target.closest("button, a");
      if (!b || b.closest(".persim-item-picker, .pk-side, .dp-prov, #plist, .ui-thumbs, .ui-dropdown-menu, #adjAddRow, #adjCollapseBody")) return;
      var bt = (b.textContent || "").replace(/\s+/g, "").trim();
      var inFooter = !!b.closest(".persim-modal-foot, .ui-modal-foot, .modal-foot, .modal-footer, footer");
      if (/^(×|✕|取消|关闭|返回|我知道了|再核对下|再想想)$/.test(bt)) {
        ev.preventDefault();
        closeModal();
      } else if (inFooter && /^(保存|提交|确认|确定|生成|开通|派单|通过|驳回|停用|启用|删除|上架|下架|添加|确认添加|创建)/.test(bt)) {
        ev.preventDefault();
        closeModal();
        PersimAdmin.showToast("已完成「" + bt + "」");
      }
    });

    if (PersimAdmin.initRepairPickers) PersimAdmin.initRepairPickers(shell);
    document.dispatchEvent(new CustomEvent("persim:modal-opened", { detail: { shell: shell, title: opts.title || "" } }));
    return shell;
  }

  function openModal(title, bodyHtml, confirmLabel, onConfirm, size) {
    return renderModalShell({
      title: title,
      body: bodyHtml,
      footer: confirmLabel === null ? null : undefined,
      confirmLabel: confirmLabel,
      onConfirm: onConfirm,
      size: size || "md"
    });
  }

  function collectSpecimens() {
    var out = [];
    // Priority 1: Live [data-overlay] native modals already in current view (e.g. OP-030 createModal w/ manual adjust & multi-image upload, OP-031, SP-007)
    document.querySelectorAll("[data-overlay]").forEach(function (ov) {
      if (ov.closest("template")) return;
      var modal = ov.querySelector(".ui-modal, .modal, .dialog-box") || ov;
      var hEl = modal.querySelector(".ui-modal-head span, .ui-modal-head h3, .ui-modal-head h2, .ui-modal-head, .ui-modal-title, h3, h2");
      var title = ((hEl && hEl.textContent) || ov.id || "").replace(/[×✕]/g, "").replace(/\s+/g, " ").trim();
      if (title) out.push({ title: title, fullTitle: title + " " + (ov.id || ""), modal: modal, inputCnt: modal.querySelectorAll("input, select, textarea").length + 5, isLiveOverlay: true });
    });
    document.querySelectorAll('template[data-view*="dialog" i]').forEach(function (tpl) {
      var frag = tpl.content;
      if (!frag) return;
      var seen = new Set();
      frag.querySelectorAll(".persim-dialog-spec-card").forEach(function (card) {
        var hd = (card.querySelector(".persim-dialog-spec-hd") || {}).textContent || "";
        var left = card.querySelector(".persim-dialog-spec-left");
        var modal = left ? (left.firstElementChild || left) : card;
        if (!modal || seen.has(modal)) return;
        seen.add(modal);
        var innerTitle = (modal.querySelector(".modal-head h2, .modal-head h3, header h2, header h3, h2, h3, .dialog-title, .modal-title") || {}).textContent || "";
        var title = (innerTitle || hd).replace(/[×✕]/g, "").replace(/\s+/g, " ").trim();
        var fullTitle = (hd + " " + innerTitle).replace(/[×✕]/g, "").replace(/\s+/g, " ").trim();
        out.push({ title: title, fullTitle: fullTitle, modal: modal, inputCnt: modal.querySelectorAll("input, select, textarea").length });
      });
      if (!out.length) {
        frag.querySelectorAll("article.generated-dialog-card, .dialog-card, .specimen, .modal-card, section.modal, section.rc-modal, div.modal, section[role='dialog']").forEach(function (node) {
          var modal = node.matches("section.modal, section.rc-modal, div.modal, section[role='dialog']") ? node : (node.querySelector("section.modal, section.rc-modal, div.modal, section[role='dialog'], .dialog-box, .modal-box") || node);
          if (seen.has(modal)) return;
          seen.add(modal);
          var cardTitle = (node.querySelector(":scope > h2, :scope > h3") || {}).textContent || "";
          var modalTitle = (modal.querySelector(".modal-head h2, .modal-head h3, header h2, header h3, h2, h3") || {}).textContent || "";
          var title = (modalTitle || cardTitle).replace(/[×✕]/g, "").replace(/\s+/g, " ").trim();
          var fullTitle = (cardTitle + " " + modalTitle).replace(/[×✕]/g, "").replace(/\s+/g, " ").trim();
          if (title) out.push({ title: title, fullTitle: fullTitle, modal: modal, inputCnt: modal.querySelectorAll("input, select, textarea").length });
        });
      }
    });
    return out;
  }

  function pickSpecimen(specimens, btnText) {
    var clean = btnText.replace(/^[+＋]\s*/, "").replace(/\s+/g, "").trim();
    var best = null, bestScore = 0;
    var kwMap = [
      [/^新增|^新建|^创建|^添加|^开通/, /新增|新建|创建|添加|开通/],
      [/^编辑|^修改|^调整|^设置/, /编辑|修改|调整|设置|分成|佣金/],
      [/^详情|^查看|^明细/, /详情|明细/],
      [/^停用|^停止|^关闭/, /停用|停止|关闭/],
      [/^启用|^开启|^恢复/, /启用|开启|恢复/],
      [/^下架|^下线/, /下架|下线/],
      [/^上架|^上线|^发布/, /上架|上线|发布/],
      [/^驳回原因/, /驳回原因/],
      [/^驳回|^退回/, /驳回|退回/],
      [/^审核|^审批|^核验/, /审核|审批|核验/],
      [/^删除|^移出/, /删除|移出/],
      [/^确认|^代确认/, /确认/],
      [/^撤销/, /撤销/],
      [/^派单|^改派/, /派单|改派/],
      [/^统计/, /统计/],
      [/^发券|^领券/, /发券|领券|二维码/]
    ];
    specimens.forEach(function (sp) {
      var ft = sp.fullTitle.replace(/\s+/g, "");
      var t = sp.title.replace(/\s+/g, "");
      var score = 0;
      if (t === clean || ft === clean) score += 120;
      else if (t.indexOf(clean) >= 0) score += 85;
      else if (ft.indexOf(clean) >= 0) score += 70;
      else if (clean.length >= 2 && clean.indexOf(t) >= 0 && t.length >= 2) score += 50;
      kwMap.forEach(function (pair) { if (pair[0].test(clean) && pair[1].test(ft)) score += 35; });
      if (/^(新增|新建|创建|添加|开通|编辑|修改|配置|调整|发券)/.test(clean) && sp.inputCnt > 0) score += 20;
      if (sp.isLiveOverlay && score >= 35) score += 140;
      if (score > bestScore) { bestScore = score; best = sp; }
    });
    return bestScore >= 40 ? best : null;
  }

  /* Deeply unwrap legacy specimen/card wrappers, deduplicate headings, and hoist ANY footer button row to .persim-modal-ft */
  function extractSpecimenParts(rawModal, fallbackTitle) {
    var root = rawModal.cloneNode(true);
    if (root.hasAttribute && root.hasAttribute("inert")) root.removeAttribute("inert");
    root.querySelectorAll("[inert]").forEach(function (n) { n.removeAttribute("inert"); });
    root.querySelectorAll("[hidden]").forEach(function (h) { if (h.matches("h2, h3, h4")) h.remove(); });

    // Unwrap nested specimen/dialog-card/dp-dialogs/modal wrappers cleanly
    var cur = root;
    for (var depth = 0; depth < 6; depth++) {
      var inner = cur.querySelector(
        ":scope > .specimen, :scope > .rc-modal, :scope > .modal, :scope > .modal-box, :scope > .dialog-box, :scope > .dialog-card, :scope > .modal-card, :scope > .modal-body.pk-wrap, :scope > .dp-dialogs, :scope > .ds-dialog"
      );
      if (inner) {
        cur = inner;
      } else {
        // Also unwrap if cur has only a leading title + 1 nested dialog box (like OP-026/027/030)
        var box = cur.querySelector(":scope > .modal, :scope > .dialog-box, :scope > .modal-box, :scope > .card, :scope > .ds-card, :scope > section.modal");
        if (box) cur = box;
        else break;
      }
    }

    // If cur is a multi-dialog container (.dp-dialogs), narrow to the first matching child dialog card
    if (cur.classList && cur.classList.contains("dp-dialogs") && cur.firstElementChild) {
      cur = cur.firstElementChild;
    }

    if (cur.classList) cur.classList.remove("specimen", "modal", "rc-modal", "ui-modal", "ui-hidden", "modal-box", "dialog-box", "dialog-card", "modal-card", "card", "ds-card");
    cur.style.width = "100%";
    cur.style.maxWidth = "none";
    cur.style.boxShadow = "none";
    cur.style.border = "0";
    cur.style.padding = "0";
    cur.style.margin = "0";

    // Extract title & remove redundant top-level headings inside body
    var title = fallbackTitle;
    var headingCandidates = cur.querySelectorAll(":scope > .modal-head, :scope > .ui-modal-head, :scope > .dialog-head, :scope > .rc-modal-head, :scope > header, :scope > h2, :scope > h3, :scope > h4, :scope > .modal-body > h2, :scope > .modal-body > h3");
    headingCandidates.forEach(function (el, idx) {
      var t = (el.textContent || "").replace(/[×✕]/g, "").replace(/\s*关闭\s*$/, "").replace(/\s+/g, " ").trim();
      if (idx === 0 && t && t.length <= 28) title = t;
      el.remove();
    });

    // Extract footer: check semantic selectors first, then fallback to last container holding 取消/保存/确认/生成 buttons
    var footerEl = cur.querySelector("footer, .modal-foot, .dialog-foot, .rc-modal-foot, .ui-modal-foot, .ui-btn-group, .pk-foot, .modal-actions, .dialog-actions, .acting, .actions, .btn-row, .dialog-ft, .ft");
    if (!footerEl) {
      var divs = Array.prototype.slice.call(cur.querySelectorAll("div"));
      for (var k = divs.length - 1; k >= 0; k--) {
        var d = divs[k];
        var btns = d.querySelectorAll(":scope > button, :scope > a.button");
        if (btns.length >= 2 && btns.length <= 3) {
          var bt = (d.textContent || "").replace(/\s+/g, "");
          if (/取消|关闭/.test(bt) && /保存|确认|确定|提交|生成|创建|添加|派单/.test(bt)) {
            footerEl = d;
            break;
          }
        }
      }
    }
    var footerNode = null;
    if (footerEl) {
      footerNode = footerEl;
      footerEl.remove();
    }

    var isLarge = Boolean(cur.querySelector(".pk, .persim-item-picker, table") || cur.classList.contains("pk-wrap"));
    var isForm = cur.querySelectorAll("input, select, textarea").length >= 1 || Boolean(cur.querySelector("svg, img, dl, .qr-box, .qr-layout, .kv-grid"));
    var size = isLarge ? "lg" : (isForm ? "md" : "sm");

    return { title: title, body: cur, footer: footerNode || undefined, size: size };
  }

  function openSpecimenModal(label, tr) {
    var clean = label.replace(/^[+＋]\s*/, "").replace(/\s+/g, "").trim();
    if (!clean || NON_MODAL_TEXT_RE.test(clean)) return false;

    if (/^(新增|新建|创建|添加|开通)/.test(clean) && document.querySelector('template[data-view="create"]')) { PersimAdmin.navigate("create"); return true; }

    var hit = pickSpecimen(collectSpecimens(), clean);
    if (hit) {
      var parts = extractSpecimenParts(hit.modal, hit.title || clean);
      renderModalShell({
        title: parts.title,
        body: parts.body,
        footer: parts.footer,
        size: parts.size
      });
      return true;
    }

    if (/统计/.test(clean) && clean.length <= 12) {
      var rows = Array.from(document.querySelectorAll("table tbody tr")).filter(function (r) { return r.style.display !== "none"; });
      var moneySum = 0;
      rows.forEach(function (r) {
        var m = (r.textContent || "").match(/¥\s*([\d,]+(?:\.\d{1,2})?)/);
        if (m) moneySum += parseFloat(m[1].replace(/,/g, "")) || 0;
      });
      var kpiHtml =
        '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:14px;">' +
          '<div style="background:#FAFAF9;border:1px solid #E7E5E4;border-radius:8px;padding:14px;"><div style="font-size:12px;color:#78716C;">当前命中记录</div><div style="font-size:24px;font-weight:700;color:#1C1917;margin-top:4px;">' + rows.length + ' 条</div></div>' +
          '<div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:14px;"><div style="font-size:12px;color:#92400E;">涉及金额合计</div><div style="font-size:24px;font-weight:700;color:#B45309;margin-top:4px;">' + PersimAdmin.formatCurrency(moneySum, false) + '</div></div>' +
          '<div style="background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px;padding:14px;"><div style="font-size:12px;color:#166534;">统计口径</div><div style="font-size:15px;font-weight:600;color:#15803D;margin-top:8px;">实时筛选汇总</div></div>' +
        '</div>' +
        '<p style="margin:0;font-size:12px;color:#78716C;">数据随顶部筛选条件实时聚合，支持导出当前明细。</p>';
      openModal("数据统计汇总", kpiHtml, null, null, "md");
      return true;
    }

    if (/^(编辑|修改)/.test(clean) && document.querySelector('template[data-view="edit"]')) { PersimAdmin.navigate("edit"); return true; }
    if (/^(详情|查看|明细)/.test(clean)) { var dtpl = document.querySelector('template[data-view*="detail" i]'); if (dtpl) { PersimAdmin.navigate(dtpl.getAttribute("data-view")); return true; } }

    if (clean.length <= 12 && /^(新增|新建|创建|添加|开通|编辑|修改|配置|调整|审核|派单|发券)/.test(clean)) {
      var headers = Array.from(document.querySelectorAll("table thead th")).map(function (th) { return (th.textContent || "").trim(); }).filter(function (h) { return h && !/操作|序号|更新时间|创建时间/.test(h); }).slice(0, 6);
      var cells = tr ? Array.from(tr.querySelectorAll("td")).map(function (td) { return (td.textContent || "").trim(); }) : [];
      var formHtml = '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;">' +
        (headers.length ? headers : ["名称", "编码", "状态", "备注"]).map(function (h, i) {
          var val = (tr && cells[i]) ? cells[i].split("\n")[0].replace(/"/g, "&quot;") : "";
          return '<label style="display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:#57534E;"><span>' + h + '</span><input type="text" value="' + val + '" placeholder="请输入' + h + '" style="height:36px;padding:0 10px;border:1px solid #D6D3D1;border-radius:6px;font-size:13px;"></label>';
        }).join("") + '</div>';
      openModal(clean, formHtml, "保存", function () { closeModal(); PersimAdmin.showToast("已保存「" + clean + "」"); }, "md");
      return true;
    }

    // Only synthesize a generic confirmation dialog for explicit short state-mutation / destructive actions.
    // Never pop up bogus "{cardText}确认" modals for arbitrary tree items, copy buttons, region links, or cards.
    if (clean.length <= 12 && CONFIRM_ACTION_RE.test(clean)) {
      openModal(clean + "确认", '<p style="margin:0;font-size:14px;color:#44403C;">确认要执行「<b>' + clean + '</b>」操作吗？执行后将更新记录状态并写入操作审计日志。</p>', "确认" + clean, function () { closeModal(); PersimAdmin.showToast("已完成「" + clean + "」"); }, "sm");
      return true;
    }

    return false;
  }

  document.addEventListener("click", function (e) {
    if (PersimAdmin.activeView && PersimAdmin.activeView() === "dialogs") return;
    var btn = e.target && e.target.closest && e.target.closest("button, a");
    // Never intercept clicks inside native modals, dialogs gallery specimens, trees, tabs, or navigation.
    if (!btn || btn.closest("#persimRuntimeModalMask, .cms-layer, .modal-mask, .rc-modal-mask, .modal-backdrop, [class*='modal-mask'], [class*='dialog-mask'], .business-dialog-mask, .modal, .rc-modal, dialog, [role='dialog'], .persim-item-picker, .persim-dialog-spec-aside")) return;
    if (btn.closest(NON_MODAL_CONTAINER_SEL)) return;
    if (btn.hasAttribute("data-copy") || btn.hasAttribute("data-clipboard") || btn.hasAttribute("data-no-modal")) return;
    var txt = (btn.textContent || "").replace(/\s+/g, "").trim();
    if (!txt || NON_MODAL_TEXT_RE.test(txt)) return;

    if (btn.classList.contains("sem-btn-more") || /^(更多条件|收起条件)/.test(txt)) {
      e.preventDefault();
      if (PersimAdmin.toggleMoreFilters) PersimAdmin.toggleMoreFilters(btn);
      return;
    }
    if (!btn.closest("td") && (txt === "查询" || txt === "搜索")) {
      var tb = document.querySelector("table tbody"), snap = tb ? tb.innerHTML : "";
      setTimeout(function () { var tb2 = document.querySelector("table tbody"); if (tb2 && tb2.innerHTML === snap && PersimAdmin.filterTable) PersimAdmin.filterTable(false); }, 100);
      return;
    }
    if (!btn.closest("td") && txt === "重置") {
      var tb3 = document.querySelector("table tbody"), snap3 = tb3 ? tb3.innerHTML : "";
      setTimeout(function () { var tb4 = document.querySelector("table tbody"); if (tb4 && tb4.innerHTML === snap3 && PersimAdmin.filterTable) PersimAdmin.filterTable(true); }, 100);
      return;
    }
    if (/导出/.test(txt)) {
      setTimeout(function () { if (!isVisibleModalOpen() && !hasVisibleToast()) PersimAdmin.showToast("已触发「" + txt + "」"); }, 120);
      return;
    }

    var href = btn.getAttribute("href") || "";
    if (href && href !== "#" && !href.startsWith("javascript:")) return;
    // v2 navigation switches views in place; it is never a dialog trigger.
    if (btn.closest("[data-nav]")) return;
    var hadModal = isVisibleModalOpen();
    var viewBefore = PersimAdmin.activeView ? PersimAdmin.activeView() : "";
    var btnClassBefore = btn.className;
    var tbBefore = document.querySelector("table tbody");
    var tbHtmlBefore = tbBefore ? tbBefore.innerHTML : "";
    var trRef = btn.closest("tr");
    setTimeout(function () {
      // If the page's own handler already changed view, detached/re-rendered the button, mutated the table,
      // toggled button active state, opened a modal, or showed a toast, do NOT fire a fallback modal.
      if ((PersimAdmin.activeView ? PersimAdmin.activeView() : "") !== viewBefore) return;
      if (!btn.isConnected || btn.className !== btnClassBefore) return;
      var tbNow = document.querySelector("table tbody");
      if (tbNow && tbNow.innerHTML !== tbHtmlBefore) return;
      if (hadModal || isVisibleModalOpen() || hasVisibleToast()) return;
      if (!btn.closest(NON_MODAL_CONTAINER_SEL)) {
        openSpecimenModal(txt, trRef && trRef.isConnected ? trRef : null);
      }
    }, 120);
  });

  PersimAdmin.renderModalShell = renderModalShell;
  PersimAdmin.openModal = openModal;
  PersimAdmin.openSpecimenModal = openSpecimenModal;
  PersimAdmin.closeModal = closeModal;
})();
