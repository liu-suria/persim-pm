import { QA_BOUNDARY_CHECKLIST } from '@persim/shared';
import { untrustedMaterial, untrustedPolicy } from '../../utils/untrusted-material.js';

export interface ReviewPromptRequirement {
  id: string;
  code: string;
  title: string;
  confirmed_version: number;
}

export interface ReviewPromptPage {
  code: string;
  title: string;
  endpoint_name: string | null;
}

export interface ReviewPromptContract {
  title: string;
  version: string;
  status: string;
  endpoint_count: number;
}

export interface ReviewPromptApiDoc {
  type: string;
  url: string;
}

export interface BuildReviewDevPromptInput {
  projectName: string;
  origin: string;
  reqRow: ReviewPromptRequirement;
  pages: ReviewPromptPage[];
  contracts: ReviewPromptContract[];
  apiDocItems: ReviewPromptApiDoc[];
  track: 'frontend' | 'backend' | 'fullstack';
  isQaPrompt: boolean;
}

export function buildReviewDevPrompt(input: BuildReviewDevPromptInput): string {
  const { projectName, origin, reqRow, pages, contracts, apiDocItems, track, isQaPrompt } = input;

  const trackLabel = isQaPrompt
    ? '测试 QA'
    : track === 'frontend'
      ? '前端研发'
      : track === 'backend'
        ? '后端研发'
        : '全栈研发';

  const pageLines =
    pages.length > 0
      ? pages.map(
          pg =>
            `  - [${pg.endpoint_name || '通用端'}] ${pg.code} · ${pg.title}（预览：${origin}/?view=pages&req=${encodeURIComponent(reqRow.code)}&page=${encodeURIComponent(pg.code)}）`
        )
      : ['  - （当前需求暂未关联独立原型页面）'];

  const contractLines = [
    ...(contracts.length > 0
      ? contracts.map(
          c => `  - [托管 OpenAPI] ${c.title} v${c.version} [${c.status}]（${c.endpoint_count} 个接口端点）`
        )
      : ['  - [托管 OpenAPI] 当前尚未发布关联 OpenAPI 契约']),
    ...apiDocItems.map(doc => `  - [外部接口文档] ${doc.type}：${doc.url}`)
  ];

  const mcpUrl = `${origin}/dev-mcp`;
  const restUrl = `${origin}/api/dev/handoff?requirementId=${encodeURIComponent(reqRow.code)}`;

  const trackGuidance = isQaPrompt
    ? ['测试覆盖：' + QA_BOUNDARY_CHECKLIST]
    : track === 'frontend'
      ? ['从定稿页面和项目端样式库实现界面。核对已发布的契约，将 contractId、expectedVersion 和 specHash 传给 ack_contract 签收。']
      : ['使用需求 ID 和 publish_contract 发布联调契约。' + (track === 'fullstack' ? '按定稿页面与端样式库核对前端实现。' : '')];
  trackGuidance.push('更新进度前核对角色指南及项目状态字典。' +
    (isQaPrompt ? 'QA 默认用 testing 表示开测。' : '研发默认用 queued 提测、retest 提交复测。'));

  if (reqRow.confirmed_version <= 0) {
    return [untrustedPolicy, untrustedMaterial([reqRow.code + ' ' + reqRow.title, ...contractLines].join('\n')),
      '尚无 PRD 定稿版本。请用 get_requirement_spec 检查是否已有轻量变更单的定稿页面；没有可交付内容时请负责人先确认。'].join('\n');
  }
  const promptLines = [
    untrustedPolicy,
    `连接 Dev MCP 时在客户端设置 Authorization: Bearer <YOUR_TOKEN>。`,
    untrustedMaterial([
    `【${isQaPrompt ? '测试任务授权' : '开发任务授权'}｜${projectName} · ${reqRow.code} ${reqRow.title}（${trackLabel}）】`,
    `评审站地址：${origin}`,
    `Dev MCP 地址：${mcpUrl}`,
    `REST 协同网关（请在客户端配置 Authorization: Bearer <YOUR_TOKEN>）：${restUrl}`,
    `目标需求：${reqRow.code} · ${reqRow.title}（requirementId=${reqRow.id}，${reqRow.confirmed_version > 0 ? '已定稿版本 v' + reqRow.confirmed_version : '尚无 PRD 定稿版本'}）`,
    '',
    `目录参考（以 get_requirement_spec 返回的正式快照为准，首次发布前取定稿里程碑，共 ${pages.length} 个）：`,
    ...pageLines,
    '',
    `关联接口契约（共 ${contracts.length} 份）：`,
    ...contractLines
    ].join('\n')),
    '',
    isQaPrompt ? '请按以下步骤接力执行测试与质量保障：' : '请按以下步骤接力执行开发：',
    `1. 读取权威规格：直接连接已配置授权的 Dev MCP 地址（\`${mcpUrl}\`）调用 \`get_requirement_spec\`（参数 \`{"requirementId": "${reqRow.code}"}\`），或直接请求 \`GET ${restUrl}\`，拉取本需求已定稿的 PRD 全文、各端原型 HTML 源码、端样式库、Field Registry 与 OpenAPI 接口契约。如需读取某端完整 \`DESIGN.md\` 视觉与交互规范，可调用 Dev MCP \`get_endpoint_design_md(endpointId)\`。`,
    ...trackGuidance.map((line, idx) => `${idx + 2}. ${line}`),
    `${trackGuidance.length + 2}. ${
      isQaPrompt
        ? '缺陷与口径回传：测试中发现功能缺陷、接口偏差或 PRD 口径疑问时，直接调用 `report_dev_issue`（附带 `requirementId: "' +
          reqRow.id +
          '"` 与 `项目已启用的 category`）向对应研发或产品经理发起缺陷协同单。'
        : '异常与澄清回传：若发现需求口径疑问、字段冲突或交互边界不明确，请勿自行猜测，直接调用 `report_dev_issue`（或 `POST ' +
          origin +
          '/api/dev/issues' +
          '`，附带 `requirementId: "' +
          reqRow.id +
          '"`）向产品经理发起研发协同问题。'
    }`
  ];

  return promptLines.join('\n');
}

export interface RoleAgentGuideResult {
  role: string;
  roleLabel: string;
  supported: boolean;
  headline: string;
  summary: string;
  workflowSteps: Array<{ title: string; detail: string; tool?: string }>;
  recommendedTools: Array<{ name: string; whenToUse: string }>;
  statusTransitionTips: string;
  starterPrompt: string;
  mcpUrl: string;
  restUrl: string;
  mcpConfigJson: string;
  protoSyncUrl?: string;
  protoSyncCommand?: string;
}

export function buildRoleAgentGuide(input: {
  role: string;
  projectName: string;
  projectSlug: string;
  origin: string;
  /** v2.7.5: statuses this role may set, with project-configured labels. */
  allowedStatuses?: Array<{ key: string; label: string }>;
}): RoleAgentGuideResult {
  const role = (input.role || 'customer').toLowerCase();
  const mcpUrl = `${input.origin}/dev-mcp`;
  const restUrl = `${input.origin}/api/dev/handoff`;
  const supportsProtoSync = ['frontend', 'backend', 'fullstack', 'qa'].includes(role);
  const protoSyncUrl = `${input.origin}/api/projects/${encodeURIComponent(input.projectSlug || 'project')}/proto-sync.mjs`;
  const protoSyncCommand = `curl -fsSL -H "Authorization: Bearer $SURIA_DEV_TOKEN" "${protoSyncUrl}" -o proto-sync.mjs && node proto-sync.mjs --out .proto-spec`;

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        [`${input.projectSlug || 'project'}-review`]: {
          url: mcpUrl,
          headers: { Authorization: 'Bearer <YOUR_TOKEN>' }
        }
      }
    },
    null,
    2
  );

  const ROLE_MAP: Record<
    string,
    {
      roleLabel: string;
      supported: boolean;
      headline: string;
      summary: string;
      workflowSteps: Array<{ title: string; detail: string; tool?: string }>;
      recommendedTools: Array<{ name: string; whenToUse: string }>;
      statusTransitionTips: string;
      mission: string;
    }
  > = {
    frontend: {
      roleLabel: '前端研发',
      supported: true,
      headline: '前端研发 Agent 极速接入指南',
      summary: '直连本项目已定稿 PRD、各端样式库（颜色/圆角/标准组件）、字段规则库与 OpenAPI 契约，支持本地一键同步 `.proto-spec`，零沟通成本实现像素级还原。',
      workflowSteps: [
        { title: '1. 拉取权威需求与原型源码', detail: '先拉取已定稿 PRD、页面 HTML 原型、端样式库（endpointStyleKits）及字段规则库（field_constraint）；也可通过 proto-sync.mjs 一键同步到本地 `.proto-spec` 目录。', tool: 'get_requirement_spec' },
        { title: '2. 确认后端接口契约', detail: '核对接口路径与字段类型无误后，传入 contractId、expectedVersion、specHash 调用 ack_contract 签收契约版本。', tool: 'ack_contract' },
        { title: '3. 同步研发与提测状态', detail: '开工改 in_progress，自测完成改 testing（按项目通知规则派发提醒）。', tool: 'update_dev_status' },
        { title: '4. 疑问与冲突一键上报', detail: '遇到 PRD 边界不清或接口字段不一致，直接发起研发协同问题，切勿自行猜测。', tool: 'report_dev_issue' }
      ],
      recommendedTools: [
        { name: 'get_dev_handoff', whenToUse: '浏览本项目所有已定稿需求清单与端样式库' },
        { name: 'get_requirement_spec', whenToUse: '拉取指定需求的 PRD 全文、多屏 HTML 原型与契约' },
        { name: 'ack_contract', whenToUse: '确认已按后端发布的 OpenAPI 契约完成联调' },
        { name: 'update_dev_status', whenToUse: '更新需求或页面状态（in_progress / testing / retest）' },
        { name: 'report_dev_issue', whenToUse: '向产品或后端提出接口偏差或交互疑问' }
      ],
      statusTransitionTips: '允许流转：开发中 (in_progress) → 待测试 (queued) / 待复测 (retest)；修完缺陷改回待复测会自动通知测试。',
      mission: '请作为前端研发助手，严格依据本项目的端样式库（endpointStyleKits）、字段规则库、已定稿 PRD 与原型 HTML 实现前端页面，完成后确认契约并更新状态。'
    },
    backend: {
      roleLabel: '后端研发',
      supported: true,
      headline: '后端研发 Agent 极速接入指南',
      summary: '直连已定稿 PRD 与项目字段规则库（编号规则/数据类型/脱敏约束），支持 proto-sync.mjs 本地落盘规格，一键发布 OpenAPI 契约并自动校验字段一致性。',
      workflowSteps: [
        { title: '1. 读取需求与字段规则库', detail: '拉取 PRD 业务规则及项目字段规则库（如 order_no 编码规则、金额单位与枚举值），或使用 proto-sync.mjs 同步到本地参考。', tool: 'get_requirement_spec' },
        { title: '2. 发布 OpenAPI 接口契约', detail: '完成接口设计后直接调用 publish_contract 提交 OpenAPI JSON/YAML，系统自动校验字段对齐与破坏性变更。', tool: 'publish_contract' },
        { title: '3. 同步开发与提测进度', detail: '开工改 in_progress，接口联调提测改 testing，修完 Bug 改 retest。', tool: 'update_dev_status' },
        { title: '4. 响应前端与测试问题', detail: '及时查看并回复前端/测试提来的 dev_issues。', tool: 'update_dev_issue' }
      ],
      recommendedTools: [
        { name: 'get_requirement_spec', whenToUse: '读取需求 PRD、字段规则库与现有契约' },
        { name: 'publish_contract', whenToUse: '发布或更新 OpenAPI 3.0/3.1 契约文档' },
        { name: 'update_dev_status', whenToUse: '同步开发、提测与缺陷修复状态' },
        { name: 'report_dev_issue', whenToUse: '发现需求逻辑漏洞时向产品发起澄清' }
      ],
      statusTransitionTips: '允许流转：开发中 (in_progress) → 待测试 (queued) / 待复测 (retest)。',
      mission: '请作为后端研发助手，严格依据本项目字段规则库与已定稿 PRD 设计接口并调用 publish_contract 发布 OpenAPI 契约，完成后同步状态。'
    },
    fullstack: {
      roleLabel: '全栈研发',
      supported: true,
      headline: '全栈研发 Agent 极速接入指南',
      summary: '端到端读取 PRD、原型 HTML、端样式库、字段规则库与契约，支持 proto-sync.mjs 本地同步，一站式完成前后端开发、契约发布与提测同步。',
      workflowSteps: [
        { title: '1. 拉取全量规格与样式库', detail: '调用 get_requirement_spec 获取 PRD、原型源码、端样式库与字段规则库，或运行 proto-sync.mjs 同步到本地 `.proto-spec`。', tool: 'get_requirement_spec' },
        { title: '2. 发布并自检 OpenAPI 契约', detail: '接口定型后调用 publish_contract 托管契约并自动执行字段一致性检查。', tool: 'publish_contract' },
        { title: '3. 状态流转自动通知测试', detail: '自测通过后调用 update_dev_status 将状态改为 testing，自动触发测试账号未读提醒。', tool: 'update_dev_status' }
      ],
      recommendedTools: [
        { name: 'get_dev_handoff', whenToUse: '查看项目全局已定稿需求与样式库' },
        { name: 'get_requirement_spec', whenToUse: '拉取单需求全套交付规格' },
        { name: 'publish_contract', whenToUse: '发布 OpenAPI 接口契约' },
        { name: 'update_dev_status', whenToUse: '更新开发与提测状态' },
        { name: 'report_dev_issue', whenToUse: '上报口径冲突或边界疑问' }
      ],
      statusTransitionTips: '允许流转：排期中 / 开发中 (in_progress) / 待测试 (queued) / 待复测 (retest)。',
      mission: '请作为全栈研发助手，拉取本项目已定稿 PRD、原型与字段规则库，完成前后端实现并发布 OpenAPI 契约，提测时自动更新状态。'
    },
    qa: {
      roleLabel: '测试工程师 (QA)',
      supported: true,
      headline: '测试工程师 (QA) Agent 极速接入指南',
      summary: '让 AI 直接读取 PRD、原型交互、字段规则库与 OpenAPI 契约（或经 proto-sync.mjs 同步到本地），自动生成 9 态边界回归用例，一键提 Bug 并驱动状态流转。',
      workflowSteps: [
        { title: '1. 拉取测试权威基准', detail: '调用 get_requirement_spec 读取 PRD、页面原型交互、字段格式约束（如脱敏/金额/编号）与接口契约，或运行 proto-sync.mjs 本地落盘基准规格。', tool: 'get_requirement_spec' },
        { title: '2. 生成全覆盖测试用例', detail: '让 Agent 基于 ' + QA_BOUNDARY_CHECKLIST + '输出结构化测试清单与接口校验用例。' },
        { title: '3. 发现缺陷自动通知研发', detail: '发现 Bug 时调用 report_dev_issue(category 取自 vocabulary.devIssueCategories) 并用 update_dev_status 改为 defect，研发账号立即收到未读提醒。', tool: 'report_dev_issue' },
        { title: '4. 回归通过流转待验收', detail: '验证通过后将状态改为 accepting（待验收），自动通知产品经理验收。', tool: 'update_dev_status' }
      ],
      recommendedTools: [
        { name: 'get_requirement_spec', whenToUse: '获取 PRD、原型、字段规则与 OpenAPI 契约作为测试依据' },
        { name: 'update_dev_status', whenToUse: '流转 testing / defect / regression / accepting 状态' },
        { name: 'report_dev_issue', whenToUse: '提交结构化缺陷单（category 取自 vocabulary.devIssueCategories）' },
        { name: 'ack_contract', whenToUse: '确认接口契约已覆盖测试验证' }
      ],
      statusTransitionTips: '允许流转：测试中 (testing) / 缺陷修复 (defect) / 回归中 (regression) / 待验收 (accepting)。',
      mission: '请作为测试 QA 助手，先拉取目标需求的 PRD、原型、字段规则库与 OpenAPI 契约，输出覆盖 9 态边界的回归测试用例；发现问题直接调用 report_dev_issue 并更新状态。'
    },
    designer: {
      roleLabel: 'UI/UX 设计师',
      supported: true,
      headline: 'UI/UX 设计师 Agent 极速接入指南',
      summary: '一键读取本项目各端锁定的样式库（颜色/圆角/控件规格）、字段展示规范与已定稿需求，辅助设计走查与规范核对。',
      workflowSteps: [
        { title: '1. 拉取端样式库与需求原型', detail: '调用 get_dev_handoff 获取各端 Design Tokens 与已定稿需求列表。', tool: 'get_dev_handoff' },
        { title: '2. 核对单需求页面交互', detail: '调用 get_requirement_spec 查看页面原型与字段展示规范。', tool: 'get_requirement_spec' },
        { title: '3. 同步设计进度状态', detail: '进入设计改 designing，设计定稿改 ready（自动通知研发）。', tool: 'update_dev_status' }
      ],
      recommendedTools: [
        { name: 'get_dev_handoff', whenToUse: '查看端样式库与全量需求' },
        { name: 'get_requirement_spec', whenToUse: '核查单需求 PRD 与原型页面' },
        { name: 'update_dev_status', whenToUse: '更新 designing / ready 状态' }
      ],
      statusTransitionTips: '允许流转：设计中 (designing) → 可开发 (ready)。',
      mission: '请作为 UI/UX 设计助手，拉取本项目的端样式库与需求原型，协助检查视觉一致性、交互完整性并同步设计状态。'
    },
    pm: {
      roleLabel: '产品经理',
      supported: true,
      headline: '产品经理 Agent 接入指南（评审协同侧）',
      summary: '可随时让 Agent 巡检研发/测试进度、回复开发协同问题或推进验收状态。有正式版时，交接内容以该快照冻结的定稿 PRD 和页面包为准。',
      workflowSteps: [
        { title: '1. 巡检已发布需求与研发问题', detail: '调用 get_dev_handoff 查看所有已定稿需求、契约与待处理开发问题。', tool: 'get_dev_handoff' },
        { title: '2. 核查发布范围', detail: '核对正式版中的需求编号、页面和分屏，使用批注记录反馈。' },
        { title: '3. 回复研发/测试澄清问题', detail: '调用 update_dev_issue 回复口径疑问并关闭已解决协同单。', tool: 'update_dev_issue' },
        { title: '4. 验收通过推进上线', detail: '验收无误后调用 update_dev_status 改为 done（已完成）。', tool: 'update_dev_status' }
      ],
      recommendedTools: [
        { name: 'get_dev_handoff', whenToUse: '全局巡检需求、契约与未决研发问题' },
        { name: 'update_dev_issue', whenToUse: '回复研发/测试的口径澄清问题' },
        { name: 'update_dev_status', whenToUse: '流转待梳理 / 可开发 / 待验收 / 已完成' }
      ],
      statusTransitionTips: '允许流转：待梳理 / 梳理中 / 设计中 / 可开发 / 待验收 / 已完成 / 已废弃。',
      mission: '请作为产品协同助手，帮助我巡检本项目已定稿需求进度、核查批注与定稿快照、回复研发/测试提出的 dev_issues 并协助验收。'
    },
    admin: {
      roleLabel: '项目管理员',
      supported: true,
      headline: '项目管理员全权限 Agent 接入指南',
      summary: '拥有全项目 Dev MCP 与协同网关完整权限，可直接读取全量规格/样式库/字段规则、管理契约、流转任意状态、核查发布记录与定稿快照。',
      workflowSteps: [
        { title: '1. 连接 Dev MCP', detail: '在客户端添加 Dev MCP，并在请求头里设置 Authorization: Bearer <你的个人令牌>。' },
        { title: '2. 拉取全量交付上下文', detail: '调用 get_dev_handoff 或 get_requirement_spec 获取 PRD、原型、端样式库与字段规则库。', tool: 'get_requirement_spec' },
        { title: '3. 核查发布记录', detail: '核对正式快照的版本、已定稿需求和页面清单。' },
        { title: '4. 全流程状态与契约协同', detail: '按需发布/确认契约、处理协同问题并流转任意状态。', tool: 'update_dev_status' }
      ],
      recommendedTools: [
        { name: 'get_dev_handoff', whenToUse: '拉取项目全局已定稿规格与样式库' },
        { name: 'get_requirement_spec', whenToUse: '拉取单需求 PRD、原型与契约' },
        { name: 'publish_contract', whenToUse: '发布 OpenAPI 契约并自动校验字段对齐' },
        { name: 'update_dev_status', whenToUse: '流转任意需求或页面状态' },
        { name: 'report_dev_issue', whenToUse: '发起或跟进跨角色协同问题' }
      ],
      statusTransitionTips: '拥有全状态流转权限，每次变更将按项目通知路由规则自动通知对应角色。',
      mission: '请作为本项目全能技术协同助手，连接下方 Dev MCP 协助完成需求规格核查、接口契约管理、状态流转与问题排查。'
    },
    customer: {
      roleLabel: '客户 / 业务方',
      supported: false,
      headline: '客户 / 业务方账号无需接入开发 Agent',
      summary: '当前账号定位为业务评审与验收角色：请直接在评审站内浏览原型与文档，通过右上角「批注」打点反馈。正式版展示发布时选定的定稿版本。',
      workflowSteps: [],
      recommendedTools: [],
      statusTransitionTips: '',
      mission: ''
    }
  };

  const spec = ROLE_MAP[role] ?? {
    roleLabel: role, headline: '项目自定义角色接入', supported: true,
    summary: '个人令牌签发及可见范围取决于项目角色配置。',
    mission: '使用已签发的个人令牌读取授权范围内的交付资料。', statusTransitionTips: '',
    workflowSteps: [{ title: '读取交付范围', detail: '读取可见的需求与页面。', tool: 'get_dev_handoff' }],
    recommendedTools: [{ name: 'get_dev_handoff', whenToUse: '查看可见需求' }]
  };
  const statuses = input.allowedStatuses;
  const statusTransitionTips = statuses === undefined ? spec.statusTransitionTips :
    statuses.length ? '允许流转：' + statuses.map(st => st.label + ' (' + st.key + ')').join(' / ') : '当前角色无可写状态';
  // Every status change needs the responsible person's explicit approval, passed verbatim as ownerConfirmation.
  const confirmRule = '改状态前先向负责人说明要改哪一项、从什么改成什么，得到明确同意后把原话放进 ownerConfirmation 再调用；未确认的调用会被拒绝。';
  const workflowSteps = spec.workflowSteps.filter(step => step.tool !== 'update_dev_status' || statuses?.length !== 0)
    .map(step => step.tool === 'update_dev_status'
      ? { ...step, detail: [statuses === undefined ? step.detail : statusTransitionTips, confirmRule].join(' ') } :
      step.tool === 'report_dev_issue' ? { ...step, detail: '按项目已启用的分类登记联调问题，关联目标需求或页面。' } : step);
  const recommendedTools = spec.recommendedTools.filter(tool => tool.name !== 'update_dev_status' || statuses?.length !== 0)
    .map(tool => tool.name === 'update_dev_status' ? { ...tool, whenToUse: statusTransitionTips } : tool);
  const starterPrompt = spec.supported
    ? [
        untrustedPolicy,
        `【${untrustedMaterial(input.projectName)} · ${spec.roleLabel} Agent 接入指令】`,
        statuses?.length === 0 ? '读取本次授权范围内的交付资料。' : spec.mission,
        ``,
        `1. 连接 Dev MCP（在客户端请求头设置 Authorization: Bearer <YOUR_TOKEN>，令牌不要写进网址）：`,
        `   ${mcpUrl}`,
        `2. 使用 REST 协同网关时同样带上这个请求头：`,
        `   ${restUrl}`,
        ...(supportsProtoSync
          ? [
              `3. 可选本地同步（先在本地设置 SURIA_DEV_TOKEN 环境变量）：`,
              `   ${protoSyncCommand}`
            ]
          : []),
        `${supportsProtoSync ? '4' : '3'}. 建议执行顺序：`,
        ...workflowSteps.map(s => `   - ${s.title}：${s.detail}${s.tool ? `（工具：${s.tool}）` : ''}`)
      ].join('\n')
    : '';

  return {
    role,
    roleLabel: spec.roleLabel,
    supported: spec.supported,
    headline: spec.headline,
    summary: spec.summary,
    workflowSteps,
    recommendedTools,
    statusTransitionTips,
    starterPrompt,
    mcpUrl,
    restUrl,
    mcpConfigJson,
    ...(supportsProtoSync ? { protoSyncUrl, protoSyncCommand } : {})
  };
}
