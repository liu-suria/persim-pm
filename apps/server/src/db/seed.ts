import type { DatabaseSync } from 'node:sqlite';
import { createId } from '../utils/ids.js';
import { confirmMilestone } from '../modules/drafts/milestones.js';
import { saveWorkingDraft } from '../modules/drafts/service.js';
import { commitNewPageContent } from '../modules/prototype-v2/new-page-content.js';

const DEMO_PRD_1_V1 = `# 家电清洗预约下单（极速版）

## 1. 背景与目标（JTBD）
- **核心任务（JTBD）**：当 C 端家庭用户面临「夏季空调异味需要快速预约上门清洗，但传统表单太长、报价不透明」时，希望在 30 秒内完成选品类、看明码标价与锁定上门时段，从而将下单转化率提升 18%。
- **目标用户**：终端消费者（C 端小程序用户）
- **衡量指标**：下单转化率 ≥ 32%，平均下单耗时 ≤ 35 秒。

## 2. 核心业务流程
1. **选择服务品类与台数**：默认选中高频「挂机清洗」，支持一键加减台数并实时展示阶梯优惠价。
2. **确认服务地址与上门时段**：自动回填最近常用地址，按师傅运力实时展示可约时间窗。
3. **提交订单并微信支付**：生成服务单号，推送派单通知给附近认证师傅。

## 3. 角色与权限矩阵
| 角色 | 查看 | 创建/编辑 | 审核/确认 | 说明 |
| --- | :---: | :---: | :---: | --- |
| 终端消费者 | ✅ | ✅ | — | 下单、取消、改约 |
| 客服/调度员 | ✅ | ✅ | ✅ | 异常改派与退款审核 |

## 4. 关键状态与异常边界（9 态自检清单）
- **正常态**：价格实时汇总，支付成功后进入待接单追踪页。
- **空态**：无历史地址时展示「一键获取定位」引导卡。
- **加载态**：运力时间窗拉取中展示骨架屏；提交按钮进入 loading 禁用态防重复点击。
- **报错态**：支付或运力锁单失败时提示明确中文原因并提供「重新选择时段」重试按钮。
- **无权限态**：未授权手机号时拉起登录弹窗，拒绝后保留已选商品不清空。
- **并发与幂等**：下单接口携带 clientOrderNo 防重令牌；最后 1 个运力名额被抢占时提示刷新时段。
- **边界值**：单次清洗台数限制 1-20 台，超出提示联系大客户专线；金额以分存储避免浮点误差。

## 5. 共享字段与口径约定
- \`order_no\`：20 位定长字符串（\`GM\` + YYYYMMDD + 10 位序列号）。
- \`amount_cents\`：整数，单位「分」，展示层格式化为两位小数。
- \`status\` 枚举：\`pending_pay | waiting_accept | on_the_way | serving | completed | cancelled\`。

## 6. 不在范围（首期不做）
- 首期不做多品类混合拼单与企业月结账期；
- 首期不做跨城异地预约。

## 7. 验收标准
- 3 步主流程端到端可走通且下单耗时 ≤ 35 秒；
- 9 态边界（空态/加载/报错/防重/极值）全部通过 QA 验收；
- 经业务负责人确认后冻结为里程碑版本。
`;

const DEMO_PRD_1_V2 = `${DEMO_PRD_1_V1}
## 8. 补充优化（本稿新增）
- 增加「老客复购 9 折券」自动核销展示，减少手动领券流失。
`;

const DEMO_PRD_2 = `# 师傅端智能接单与履约打卡

## 1. 背景与目标（JTBD）
- **核心任务（JTBD）**：当一线认证师傅在高峰期同时收到多条清洗/维修派单时，希望一眼看清距离、预估收入与客户特殊备注，并一键完成到店定位打卡与完工拍照，从而降低爽约率与客诉率。
- **目标用户**：上门服务师傅（App / H5）
- **衡量指标**：3 分钟内接单率 ≥ 92%，完工验收一次通过率 ≥ 96%。

## 2. 核心业务流程
1. **查看派单卡片**：展示距当前定位公里数、服务品类、上门时间窗与预估分成。
2. **确认接单与出发**：接单后自动同步给用户端，出发前可一键拨打隐私虚拟号。
3. **上门打卡与完工验收**：校验 500 米围栏打卡，上传清洗前后对比图并由用户签字确认。

## 3. 角色与权限矩阵
| 角色 | 查看 | 创建/编辑 | 审核/确认 | 说明 |
| --- | :---: | :---: | :---: | --- |
| 认证师傅 | ✅ | ✅ | — | 仅可查看本人派单池与在途工单 |
| 区域主管 | ✅ | ✅ | ✅ | 可强制改派与处理超时预警 |

## 4. 关键状态与异常边界（9 态自检清单）
- **正常态**：接单后卡片平滑流转至「待出发」列表。
- **空态**：当前无新派单时展示「保持听单中」状态与今日已完成统计。
- **加载态**：图片上传展示分片进度条，按钮禁用防重复提交。
- **报错态**：弱网上传失败支持本地草稿队列与一键重试。
- **无权限态**：未开启定位权限时引导跳转系统设置，无法跳过围栏打卡。
- **并发与幂等**：抢单接口使用乐观锁版本号防多人同时抢中同一工单。
- **边界值**：完工照片限制 2-9 张，单张压缩至 2MB 以内。

## 5. 共享字段与口径约定
- \`work_order_id\`：全局唯一工单 ID；
- \`checkin_distance_m\`：整数米，超过 500m 触发异常打卡原因必填。

## 6. 不在范围（首期不做）
- 首期不做离线完全无网接单；
- 首期不做师傅间自由转单。

## 7. 验收标准
- 派单推送延迟 ≤ 3 秒；
- 围栏校验、隐私号外呼、完工拍照均通过真机验证。
`;

const DEMO_PRD_3 = `# 调度中心运力热力图与异常预警

## 1. 背景与目标（JTBD）
- **核心任务（JTBD）**：当城市运营调度员面对午高峰某商圈积压超时工单时，希望通过一屏热力图与超时预警列表在 10 秒内定位缺口并一键改派，从而将超时履约率压降至 2% 以下。
- **目标用户**：城市运营与调度管理员（桌面端管理后台）
- **衡量指标**：异常工单平均响应时间 ≤ 2 分钟，超时履约率 < 2%。

## 2. 核心业务流程
1. **监控区域运力负载**：按行政区/商圈展示在途师傅数与待派单量比值。
2. **定位超时预警工单**：高亮距离上门时间 < 30 分钟仍未接单的高优订单。
3. **一键改派与通知**：系统推荐 3 名最近空闲师傅，确认改派并记录审计日志。

## 3. 角色与权限矩阵
| 角色 | 查看 | 创建/编辑 | 审核/确认 | 说明 |
| --- | :---: | :---: | :---: | --- |
| 城市调度员 | ✅ | ✅ | — | 仅限所辖城市数据权限 |
| 全国运营负责人 | ✅ | ✅ | ✅ | 全量城市视角与规则阈值配置 |

## 4. 关键状态与异常边界（9 态自检清单）
- **正常态**：每 30 秒静默刷新预警数，改派后立即从待处理队列移除。
- **空态**：全城履约健康时展示绿色「零超时预警」看板。
- **加载态**：地图图层加载展示骨架占位，改派提交防重禁用。
- **报错态**：接口超时保留上次快照并顶部提示「数据已延迟，点击重试」。
- **无权限态**：跨城查看时自动拦截并提示申请区域授权。
- **并发与幂等**：两位调度员同时改派同一工单时，后者收到冲突提示并刷新最新归属。
- **边界值**：单次批量改派上限 20 单，防止误操作导致大面积抖动。

## 5. 共享字段与口径约定
- \`load_ratio\`：小数保留两位（待派单数 / 在线空闲师傅数）；
- \`sla_deadline_at\`：ISO-8601 UTC 时间戳，前端按本地时区展示倒计时。

## 6. 不在范围（首期不做）
- 首期不做 AI 全自动无人干预改派；
- 首期不做跨省运力调度。

## 7. 验收标准
- 千级工单量下看板首屏渲染 ≤ 1.5 秒；
- 并发改派幂等与权限隔离全部通过测试。
`;

const DEMO_PAGE_HTML_1 = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>家电清洗极速预约 - 原型预览</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #f8fafc; color: #0f172a; }
    .phone { max-width: 390px; margin: 16px auto; background: #fff; border-radius: 24px; box-shadow: 0 12px 32px rgba(15,23,42,.08); overflow: hidden; border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #e11d48, #fb7185); color: #fff; padding: 20px 18px; }
    .header h1 { margin: 0; font-size: 18px; }
    .header p { margin: 6px 0 0; font-size: 12px; opacity: .9; }
    .section { padding: 16px 18px; border-bottom: 1px solid #f1f5f9; }
    .card { display: flex; justify-content: space-between; align-items: center; padding: 12px; border: 1.5px solid #e11d48; border-radius: 12px; background: #fff1f2; }
    .qty { display: flex; align-items: center; gap: 10px; }
    .qty button { width: 28px; height: 28px; border-radius: 8px; border: 1px solid #fda4af; background: #fff; color: #e11d48; font-weight: 700; cursor: pointer; }
    .slots { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 10px; }
    .slot { padding: 10px; border: 1px solid #e2e8f0; border-radius: 10px; text-align: center; font-size: 13px; cursor: pointer; background: #fff; }
    .slot.active { border-color: #e11d48; background: #fff1f2; color: #be123c; font-weight: 600; }
    .footer { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; background: #fff; }
    .price { font-size: 22px; font-weight: 800; color: #e11d48; }
    .cta { background: #e11d48; color: #fff; border: 0; border-radius: 12px; padding: 12px 22px; font-size: 14px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="phone">
    <div class="header">
      <h1>星河服务管家 · 空调深度清洗</h1>
      <p>明码标价 · 认证师傅上门 · 30秒极速锁单</p>
    </div>
    <div class="section">
      <div class="card">
        <div>
          <div style="font-weight:700;font-size:15px;">挂机空调高温蒸汽洗</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;">¥99/台 · 2台起享9折</div>
        </div>
        <div class="qty">
          <button onclick="updateQty(-1)">-</button>
          <span id="qty">1</span>
          <button onclick="updateQty(1)">+</button>
        </div>
      </div>
    </div>
    <div class="section">
      <div style="font-weight:600;font-size:14px;">选择上门时段</div>
      <div class="slots">
        <button class="slot active" onclick="pickSlot(this)">今天 14:00-16:00</button>
        <button class="slot" onclick="pickSlot(this)">今天 16:00-18:00</button>
        <button class="slot" onclick="pickSlot(this)">明天 09:00-11:00</button>
        <button class="slot" onclick="pickSlot(this)">明天 14:00-16:00</button>
      </div>
    </div>
    <div class="footer">
      <div>
        <div style="font-size:11px;color:#64748b;">实付预估</div>
        <div class="price" id="price">¥99.00</div>
      </div>
      <button class="cta" onclick="alert('已锁定上门时段，正在拉起微信支付（原型演示）')">立即预约</button>
    </div>
  </div>
  <script>
    let qty = 1;
    function updateQty(delta) {
      qty = Math.max(1, Math.min(20, qty + delta));
      document.getElementById('qty').textContent = String(qty);
      const total = qty >= 2 ? qty * 99 * 0.9 : qty * 99;
      document.getElementById('price').textContent = '¥' + total.toFixed(2);
    }
    function pickSlot(el) {
      document.querySelectorAll('.slot').forEach(b => b.classList.remove('active'));
      el.classList.add('active');
    }
  </script>
</body>
</html>`;

const DEMO_PAGE_HTML_2 = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>师傅端智能接单大厅 - 原型预览</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #0f172a; color: #f8fafc; }
    .wrap { max-width: 390px; margin: 16px auto; background: #1e293b; border-radius: 24px; padding: 18px; }
    .badge { display: inline-block; background: #0284c7; color: #fff; font-size: 11px; padding: 3px 8px; border-radius: 999px; }
    .order { background: #fff; color: #0f172a; border-radius: 16px; padding: 16px; margin-top: 14px; }
    .btn { width: 100%; margin-top: 12px; background: #0284c7; color: #fff; border: 0; border-radius: 12px; padding: 12px; font-size: 15px; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">听单中 · 距您 1.8km</span>
    <h2 style="margin:10px 0 4px;font-size:18px;">师傅端 · 实时派单</h2>
    <div class="order">
      <div style="display:flex;justify-content:space-between;font-weight:700;">
        <span>挂机空调清洗 × 2台</span>
        <span style="color:#0284c7;">预计分成 ¥128</span>
      </div>
      <div style="font-size:13px;color:#475569;margin-top:8px;">地址：朝阳区望京 SOHO T2 附近（1.8km）</div>
      <div style="font-size:13px;color:#475569;margin-top:4px;">时段：今天 14:00-16:00</div>
      <button class="btn" onclick="this.textContent='✅ 已接单，等待出发打卡'">一键接单</button>
    </div>
  </div>
</body>
</html>`;

export function seedDemoIfEmpty(db: DatabaseSync): boolean {
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM projects').get() as { c: number };
  if (Number(countRow.c) > 0) {
    return false;
  }

  // v2.7.10: strictly increasing timestamps (1 s apart, all in the past) so demo lists have a
  // deterministic order instead of ties broken by random ids.
  const seedBase = Date.now() - 10 * 60 * 1000;
  let seedSeq = 0;
  const tick = () => new Date(seedBase + seedSeq++ * 1000).toISOString();
  const projectId = createId('prj');

  db.prepare(
    // Like every new project, the demo is pure atomic v2.
    `INSERT INTO projects (id, slug, name, company, summary, brand_color, logo_url, public_domain, status, prototype_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'active', 'atomic', ?, ?)`
  ).run(
    projectId,
    'persim-demo',
    '星河服务管家 · 2.0 预览',
    '星河服务管家',
    '围绕家电清洗、上门维修与城市运力调度的多端一体化产品工作空间（v2.0.0 示例项目）。',
    '#E11D48',
    'review.persim-demo.example',
    tick(),
    tick()
  );

  // 3 Endpoints
  const epCustomerId = createId('ep');
  const epTechId = createId('ep');
  const epAdminId = createId('ep');

  const insertEp = db.prepare(
    `INSERT INTO endpoints (id, project_id, code, name, kind, logo_url, brand_color, tech_stack, status, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'active', ?)`
  );
  insertEp.run(epCustomerId, projectId, 'customer', '用户端', 'miniprogram', '#E11D48', '微信小程序 / Taro', tick());
  insertEp.run(epTechId, projectId, 'technician', '师傅端', 'mobile', '#0284C7', 'React Native / H5', tick());
  insertEp.run(epAdminId, projectId, 'admin', '管理后台', 'desktop', '#4F46E5', 'React 19 / Ant Design', tick());

  // 3 Requirements
  const req1Id = createId('req');
  const req2Id = createId('req');
  const req3Id = createId('req');

  const insertReq = db.prepare(
    `INSERT INTO requirements (
       id, project_id, endpoint_id, code, title, status, priority,
       jtbd_json, summary, confirmed_version, confirmed_at, prd_score, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`
  );

  insertReq.run(
    req1Id,
    projectId,
    epCustomerId,
    'REQ-001',
    '家电清洗预约下单（极速版）',
    'confirmed',
    'p0',
    JSON.stringify({ jtbd: '30秒极速完成家电清洗选品、时段锁定与支付' }),
    '面向 C 端消费者的 3 步极速清洗预约与阶梯定价流程。',
    tick(),
    tick()
  );
  insertReq.run(
    req2Id,
    projectId,
    epTechId,
    'REQ-002',
    '师傅端智能接单与履约打卡',
    'in_review',
    'p0',
    JSON.stringify({ jtbd: '高峰期高效查看派单距离与分成并完成围栏打卡验收' }),
    '支持师傅端实时派单卡片、500 米围栏打卡与完工对比图上传。',
    tick(),
    tick()
  );
  insertReq.run(
    req3Id,
    projectId,
    epAdminId,
    'REQ-003',
    '调度中心运力热力图与异常预警',
    'draft',
    'p1',
    JSON.stringify({ jtbd: '10 秒定位商圈运力缺口并一键改派超时工单' }),
    '面向城市调度员的实时热力图监控与并发防冲突一键改派面板。',
    tick(),
    tick()
  );

  // 2-slot drafts + confirmed milestone for REQ-001 (save v1 -> confirm v1 -> save v2 so both current & previous exist!)
  saveWorkingDraft(db, {
    projectId,
    entityType: 'requirement_prd',
    entityId: req1Id,
    content: DEMO_PRD_1_V1,
    note: '初版完整 PRD',
    updatedBy: 'demo-pm'
  });
  confirmMilestone(db, {
    projectId,
    entityType: 'requirement_prd',
    entityId: req1Id,
    label: 'v1.0 评审定稿',
    note: '业务与研发三方评审通过',
    confirmedBy: 'demo-pm'
  });
  saveWorkingDraft(db, {
    projectId,
    entityType: 'requirement_prd',
    entityId: req1Id,
    content: DEMO_PRD_1_V2,
    note: '补充老客复购 9 折券自动核销说明',
    updatedBy: 'demo-pm'
  });

  // Drafts for REQ-002 and REQ-003
  saveWorkingDraft(db, {
    projectId,
    entityType: 'requirement_prd',
    entityId: req2Id,
    content: DEMO_PRD_2,
    note: '师傅端履约 PRD 初稿',
    updatedBy: 'demo-pm'
  });
  saveWorkingDraft(db, {
    projectId,
    entityType: 'requirement_prd',
    entityId: req3Id,
    content: DEMO_PRD_3,
    note: '调度中心 PRD 初稿',
    updatedBy: 'demo-pm'
  });

  // Sample interactive HTML prototype pages
  const page1Id = createId('pg');
  const page2Id = createId('pg');

  const insertPage = db.prepare(
    `INSERT INTO pages (
       id, project_id, requirement_id, endpoint_id, code, title, entry_file,
       confirmed_version, confirmed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
  );
  insertPage.run(page1Id, projectId, req1Id, epCustomerId, 'PG-001', '清洗极速预约页', 'booking-fast.html', tick(), tick());
  insertPage.run(page2Id, projectId, req2Id, epTechId, 'PG-002', '师傅端接单大厅', 'tech-dispatch.html', tick(), tick());

  // Demo pages are atomic v2 heads like every other page (never legacy drafts).
  commitNewPageContent(db, {
    projectId, pageId: page1Id, html: DEMO_PAGE_HTML_1, actor: 'demo-pm', origin: 'template',
    rejectedPrefix: '示例页面未通过原子原型 v2 门禁：'
  });
  confirmMilestone(db, {
    projectId,
    entityType: 'page_html',
    entityId: page1Id,
    label: 'v1.0 原型定稿',
    note: '确认移动端价格联动与时段选择交互',
    confirmedBy: 'demo-pm'
  });

  commitNewPageContent(db, {
    projectId, pageId: page2Id, html: DEMO_PAGE_HTML_2, actor: 'demo-pm', origin: 'template',
    rejectedPrefix: '示例页面未通过原子原型 v2 门禁：'
  });

  // v2.7.11: the draft saves above stamp every requirement / page with the same wall-clock
  // millisecond, so "latest first" lists fell back to random ids and flipped between runs
  // (flaky visual regression). Re-stamp them in a fixed order: REQ-003 / PG-002 newest.
  const restampReq = db.prepare('UPDATE requirements SET updated_at = ? WHERE id = ?');
  for (const id of [req1Id, req2Id, req3Id]) restampReq.run(tick(), id);
  const restampPage = db.prepare('UPDATE pages SET updated_at = ? WHERE id = ?');
  for (const id of [page1Id, page2Id]) restampPage.run(tick(), id);

  return true;
}
