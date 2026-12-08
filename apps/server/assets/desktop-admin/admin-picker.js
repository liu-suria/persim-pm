/* Persim Desktop Admin UI — Module 2/4: Pure Dual-Pane 303-Item Repair Picker Component */
(function () {
  "use strict";
  var PersimAdmin = window.PersimAdmin || (window.PersimAdmin = {});

  var REPAIR_CATALOG = [
    { id: "RC1001", name: "水路维修", totalCount: 48, items: [
      { id: "RI100101", name: "马桶漏水维修" }, { id: "RI100102", name: "水龙头漏水维修" },
      { id: "RI100103", name: "下水道疏通" }, { id: "RI100104", name: "角阀更换维修" },
      { id: "RI100105", name: "水管暗管测漏" }, { id: "RI100106", name: "地漏防臭更换" }
    ]},
    { id: "RC1002", name: "电路维修", totalCount: 62, items: [
      { id: "RI100201", name: "插座跳闸维修" }, { id: "RI100202", name: "开关面板维修" },
      { id: "RI100203", name: "空开漏保更换" }, { id: "RI100204", name: "吸顶灯具安装维修" },
      { id: "RI100205", name: "线路短路排查" }, { id: "RI100206", name: "浴霸开关线路维修" }
    ]},
    { id: "RC1003", name: "门锁五金", totalCount: 35, items: [
      { id: "RI100301", name: "智能锁无法开启" }, { id: "RI100302", name: "防盗门锁芯更换" },
      { id: "RI100303", name: "卧室门锁维修" }, { id: "RI100304", name: "推拉门滑轮更换" }
    ]},
    { id: "RC1004", name: "卫浴洁具", totalCount: 44, items: [
      { id: "RI100401", name: "花洒混水阀维修" }, { id: "RI100402", name: "智能马桶盖检修" },
      { id: "RI100403", name: "洗手盆下水器更换" }, { id: "RI100404", name: "淋浴房胶条密封" }
    ]},
    { id: "RC1005", name: "家电维修", totalCount: 76, items: [
      { id: "RI100501", name: "空调不制冷检修" }, { id: "RI100502", name: "洗衣机不排水维修" },
      { id: "RI100503", name: "冰箱不制冷加氟" }, { id: "RI100504", name: "电热水器不加热" }
    ]},
    { id: "RC1006", name: "厨电油烟机", totalCount: 38, items: [
      { id: "RI100601", name: "油烟机异响检修" }, { id: "RI100602", name: "燃气灶打不着火" },
      { id: "RI100603", name: "净水器滤芯更换" }, { id: "RI100604", name: "洗碗机排水故障" }
    ]}
  ];

  function mountRepairPicker(container, opts) {
    if (!container) return null;
    opts = opts || {};
    var inputName = opts.inputName || "item";
    var selectedIds = new Set(Array.isArray(opts.selected) ? opts.selected : []);
    var activeCatId = REPAIR_CATALOG[0].id;
    var query = "";

    container.classList.add("persim-item-picker");
    container.dataset.persimPickerMounted = "1";

    function getItemById(id) {
      for (var i = 0; i < REPAIR_CATALOG.length; i++) {
        for (var j = 0; j < REPAIR_CATALOG[i].items.length; j++) {
          if (REPAIR_CATALOG[i].items[j].id === id) return REPAIR_CATALOG[i].items[j];
        }
      }
      return null;
    }

    function render() {
      var totalCatalog = REPAIR_CATALOG.reduce(function (s, c) { return s + c.totalCount; }, 0);
      var activeCat = REPAIR_CATALOG.find(function (c) { return c.id === activeCatId; }) || REPAIR_CATALOG[0];
      var list = query
        ? REPAIR_CATALOG.reduce(function (acc, c) {
            c.items.forEach(function (it) {
              if (it.name.indexOf(query) >= 0 || it.id.toLowerCase().indexOf(query.toLowerCase()) >= 0 || c.name.indexOf(query) >= 0) acc.push(it);
            });
            return acc;
          }, [])
        : activeCat.items;

      var catsHtml = REPAIR_CATALOG.map(function (c) {
        var selInCat = c.items.filter(function (it) { return selectedIds.has(it.id); }).length;
        return '<button type="button" class="persim-picker-cat' + (c.id === activeCatId && !query ? ' active' : '') + '" data-pcat="' + c.id + '"><span>' + c.name + '</span><span class="persim-picker-cnt">' + (selInCat ? selInCat + '/' : '') + c.totalCount + '</span></button>';
      }).join("");

      var itemsHtml = list.length
        ? list.map(function (it) {
            var ck = selectedIds.has(it.id);
            return '<label class="persim-picker-item' + (ck ? ' checked' : '') + '"><input type="checkbox" name="' + inputName + '" value="' + it.id + '" data-pitem="' + it.id + '"' + (ck ? ' checked' : '') + '><div><div class="persim-picker-item-name">' + it.name + '</div><div class="persim-picker-item-code">' + it.id + '</div></div></label>';
          }).join("")
        : '<div style="grid-column:1/-1;padding:24px;text-align:center;color:#A8A29E;font-size:12px;">未找到匹配的维修项</div>';

      // Keep hidden checked inputs for items selected in non-active categories so native FormData/querySelectorAll('[name=item]:checked') sees ALL selected items!
      var visibleIds = new Set(list.map(function (x) { return x.id; }));
      var hiddenHtml = Array.from(selectedIds).filter(function (id) { return !visibleIds.has(id); })
        .map(function (id) { return '<input type="checkbox" name="' + inputName + '" value="' + id + '" checked hidden>'; }).join("");

      var chipsHtml = selectedIds.size
        ? Array.from(selectedIds).map(function (id) {
            var it = getItemById(id);
            return it ? '<span class="persim-picker-chip">' + it.name + '<button type="button" data-premove="' + id + '" aria-label="移除">×</button></span>' : "";
          }).join("") + '<button type="button" class="persim-picker-clear" data-pclear="1">清空已选</button>'
        : '<span style="font-size:11px;color:#A8A29E;">暂未选择维修项（支持按类目浏览或顶部关键词检索，全库共 ' + totalCatalog + ' 项）</span>';

      var allCurrentChecked = list.length > 0 && list.every(function (it) { return selectedIds.has(it.id); });
      container.innerHTML =
        hiddenHtml +
        '<div class="persim-picker-top">' +
          '<input type="search" class="persim-picker-search" placeholder="搜索类目或维修项名称 / 编码（共 ' + REPAIR_CATALOG.length + ' 类目 · ' + totalCatalog + ' 项）" value="' + query.replace(/"/g, "&quot;") + '">' +
          '<span class="persim-picker-summary">已选 <b>' + selectedIds.size + '</b> 项</span>' +
        '</div>' +
        '<div class="persim-picker-body">' +
          '<div class="persim-picker-cats">' + catsHtml + '</div>' +
          '<div class="persim-picker-items-pane">' +
            '<div class="persim-picker-items-hd">' +
              '<span>' + (query ? '检索结果（' + list.length + ' 项）' : activeCat.name + '（展示常用 ' + list.length + ' / 共 ' + activeCat.totalCount + ' 项）') + '</span>' +
              '<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-pselectall="1"' + (allCurrentChecked ? ' checked' : '') + '>全选当前</label>' +
            '</div>' +
            '<div class="persim-picker-items">' + itemsHtml + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="persim-picker-selected">' + chipsHtml + '</div>';

      var searchInput = container.querySelector(".persim-picker-search");
      if (searchInput) searchInput.addEventListener("input", function () { query = searchInput.value.trim(); render(); });
      container.querySelectorAll("[data-pcat]").forEach(function (b) { b.addEventListener("click", function () { query = ""; activeCatId = b.dataset.pcat; render(); }); });
      container.querySelectorAll("[data-pitem]").forEach(function (cb) { cb.addEventListener("change", function () { if (cb.checked) selectedIds.add(cb.dataset.pitem); else selectedIds.delete(cb.dataset.pitem); render(); }); });
      var selAll = container.querySelector("[data-pselectall]");
      if (selAll) selAll.addEventListener("change", function () { list.forEach(function (it) { if (selAll.checked) selectedIds.add(it.id); else selectedIds.delete(it.id); }); render(); });
      container.querySelectorAll("[data-premove]").forEach(function (rb) { rb.addEventListener("click", function () { selectedIds.delete(rb.dataset.premove); render(); }); });
      var clr = container.querySelector("[data-pclear]");
      if (clr) clr.addEventListener("click", function () { selectedIds.clear(); render(); });
    }

    render();
    return { getSelected: function () { return Array.from(selectedIds); } };
  }

  function initRepairPickers(root) {
    var scope = root || document;
    scope.querySelectorAll("[data-persim-repair-picker]").forEach(function (el) {
      if (el.dataset.persimPickerMounted === "1") return;
      var pre = (el.dataset.selected || "").split(",").filter(Boolean);
      mountRepairPicker(el, { selected: pre });
    });
  }

  PersimAdmin.mountRepairPicker = mountRepairPicker;
  PersimAdmin.initRepairPickers = initRepairPickers;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { initRepairPickers(document); });
  else initRepairPickers(document);
})();
