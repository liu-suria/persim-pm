import { confirmMessage } from '../../components/ui/feedback';
import React, { useCallback, useEffect, useState } from 'react';
import { BookMarked, Check, Download, Plus, Save, Share2, Trash2 } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { api, type KnowledgeRuleItem, type ProjectSpecItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';

const SPECIAL_SPEC_TEMPLATES: Array<{
  key: string;
  label: string;
  desc: string;
  defaultMarkdown: string;
}> = [
  {
    key: 'field_length',
    label: '内容长度与字符校验规范',
    desc: '手机号、密码、身份证、银行卡、地址等全站输入项长度与字符集限制',
    defaultMarkdown: `| 输入项 | 规范长度 | 允许字符 |
| :--- | :--- | :--- |
| 手机号 | 11 位 | 仅数字 |
| 登录密码 | 6 ~ 14 位 | 数字、字母 |
| 身份证号 | 18 位 | 数字、末尾支持 X/x |
| 银行卡号 | 6 ~ 30 位 | 仅数字 |
| 详细地址 | 1 ~ 200 字 | 中文、字母、数字、标点 |`,
  },
  {
    key: 'masking_display',
    label: '敏感信息脱敏与明文显示规范',
    desc: '明确哪些页面明文展示手机号/身份证，哪些页面必须脱敏',
    defaultMarkdown: `### 手机号明文展示白名单
1. 地址新增/编辑页
2. 客服外呼 / 派单联系页

### 手机号脱敏展示（中间 4 位 ****）
1. 个人中心 / 账号安全页
2. 订单列表与订单详情页
3. 站内消息与推送通知中的所有手机号`,
  },
  {
    key: 'popup_priority',
    label: '弹窗与浮层优先级队列规范',
    desc: '多弹窗同时满足条件时的先后弹出顺序，避免弹窗打架',
    defaultMarkdown: `### 首页启动弹窗优先级（从高到低）
1. **强制/可选版本更新**
2. **定位/隐私授权引导**
3. **系统重要通知提醒**
4. **新手引导遮罩**
5. **营销活动弹窗**`,
  },
  {
    key: 'back_stack',
    label: '特殊页面返回栈与跳转规范',
    desc: '支付、下单、消息跳转等深链路的返回目标页约定，防止返回死循环',
    defaultMarkdown: `### 核心链路返回约定
- 首页 》 商品详情 》 提交订单 》 收银台 》 （返回） 》 订单详情 》 商品详情
- 订单列表（待支付） 》 收银台 》 （返回） 》 订单列表
- 消息中心 》 订单详情 》 （返回） 》 消息中心`,
  },
  {
    key: 'search_rules',
    label: '搜索框自动触发与匹配规则',
    desc: '全站搜索框占位提示、自动触发字数阈值与模糊匹配规则',
    defaultMarkdown: `| 模块 | 可搜索内容 | 占位提示 | 自动触发规则 |
| :--- | :--- | :--- | :--- |
| 订单搜索 | 订单号 / 手机号 / 地址 | 请输入订单号或手机号 | 纯数字超过 7 位或汉字超过 2 字自动触发 |
| 商品搜索 | 商品名称 / 关键词 | 搜索家庭服务 | 超过 2 个字符自动触发 |`,
  },
  {
    key: 'message_catalog',
    label: '站内信 / 短信 / 模板消息汇总',
    desc: '全站所有节点触发的通知渠道、触发时机与标准文案',
    defaultMarkdown: `| 触发节点 | 渠道 | 接收角色 | 文案模板 |
| :--- | :--- | :--- | :--- |
| 派单成功 | 推送 + 站内信 | 维修师傅 | 您有新的维修任务，请尽快确认接单 |
| 报价已提交 | 小程序订阅消息 | 家庭用户 | 师傅已提交维修报价，请前往确认 |`,
  },
  {
    key: 'ledger_catalog',
    label: '资金 / 积分 / 优惠券明细类型汇总',
    desc: '收支流水科目、入账/扣减规则与展示正负号规范',
    defaultMarkdown: `| 流水类型 | 方向 | 触发条件 | 展示文案 |
| :--- | :---: | :--- | :--- |
| 服务订单结算 | 收入 (+) | 订单验收完成 T+1 | 维修服务收入 |
| 提现打款 | 支出 (-) | 提现审核通过 | 余额提现 |`,
  },
  {
    key: 'copy_variables',
    label: '变量文案与政策话术汇总',
    desc: '不同业务线、商品类型或营销政策对应的动态展示文案',
    defaultMarkdown: `### 服务保障说明文案
- **普通维修**：免费检测与报价，未确认报价前不产生维修费用
- **服务包核销**：本单使用服务包权益抵扣，无需额外支付上门费`,
  },
];

export const SpecialSpecsTab: React.FC<{
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ project, onNotify }) => {
  const [specs, setSpecs] = useState<ProjectSpecItem[]>([]);
  const [globalTemplates, setGlobalTemplates] = useState<KnowledgeRuleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>(SPECIAL_SPEC_TEMPLATES[0].key);
  const [label, setLabel] = useState(SPECIAL_SPEC_TEMPLATES[0].label);
  const [markdown, setMarkdown] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [dirty, setDirty] = useState(false);
  const allowSwitch = async () => !dirty || await confirmMessage('放弃未保存的修改？切换后当前编辑内容将丢失。', { confirmLabel: '放弃修改', danger: true });
  const [saving, setSaving] = useState(false);

  const loadSpecs = useCallback(async () => {
    setLoading(true);
    try {
      const [list, gTpls] = await Promise.all([
        api.listProjectSpecs(project.id, 'special_spec'),
        api.listKnowledgeRules({ scope: 'global', category: 'template' }).catch(() => []),
      ]);
      setSpecs(list);
      setGlobalTemplates(gTpls);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '加载专项规范失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadSpecs();
  }, [loadSpecs]);

  const enabledSpecs = specs.filter(spec => spec.value?.enabled !== false);
  const activeSpec = specs.find(s => s.key === selectedKey) ?? null;
  const activeTemplate = SPECIAL_SPEC_TEMPLATES.find(t => t.key === selectedKey) ?? null;

  useEffect(() => {
    setDirty(false);
    if (activeSpec) {
      setLabel(activeSpec.label);
      try {
        const parsed = JSON.parse(activeSpec.valueJson) as { markdown?: string; enabled?: boolean };
        setMarkdown(String(parsed.markdown ?? ''));
        setEnabled(parsed.enabled !== false);
      } catch {
        setMarkdown(activeSpec.valueJson);
        setEnabled(true);
      }
    } else if (activeTemplate) {
      setLabel(activeTemplate.label);
      setMarkdown(activeTemplate.defaultMarkdown);
      setEnabled(true);
    }
  }, [activeSpec, activeTemplate]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const valueJson = JSON.stringify({ markdown: markdown.trim(), enabled, category: selectedKey });
      if (activeSpec) {
        await api.updateProjectSpec(project.id, activeSpec.id, {
          label: label.trim() || selectedKey,
          valueJson,
        });
      } else {
        await api.createProjectSpec(project.id, {
          kind: 'special_spec',
          key: selectedKey,
          label: label.trim() || selectedKey,
          valueJson,
        });
      }
      setDirty(false);
      await loadSpecs();
      onNotify(`已保存专项规范「${label}」（已自动同步评审站与 AI 约束）`, 'success');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '保存专项规范失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!activeSpec) return;
    if (!(await confirmMessage(`移除专项规范「${activeSpec.label}」？评审站和后续 AI 任务将不再使用这项项目规范。`))) return;
    try {
      await api.deleteProjectSpec(project.id, activeSpec.id);
      await loadSpecs();
      onNotify('已移除该专项规范', 'info');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '移除失败', 'error');
    }
  };

  const handleSaveAsGlobalTemplate = async () => {
    if (!markdown.trim()) {
      onNotify('请先填写规范正文后再存为跨项目模板', 'error');
      return;
    }
    try {
      await api.createKnowledgeRule({
        scope: 'global',
        category: 'template',
        title: `专项规范模板：${label.trim() || selectedKey}`,
        content: markdown.trim(),
        enabled: true,
      });
      await loadSpecs();
      onNotify(`已存为跨项目全局模板「${label.trim()}」，其他项目可一键导入复用`, 'success');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '保存跨项目模板失败', 'error');
    }
  };

  const customSavedSpecs = specs.filter(
    s => !SPECIAL_SPEC_TEMPLATES.some(t => t.key === s.key)
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-canvas/70 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <BookMarked className="w-4 h-4 text-brand" />
            项目全局专项规范库
          </div>
          <p className="mt-1 text-xs text-stone-500">
            一次定义全站长度校验、敏感脱敏、弹窗优先级队列、返回栈与消息总表——可在评审站查看「全局规范」，小屏可从「记录与规范」打开，产品与研发助手也会读取已启用的规范。
          </p>
        </div>
        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-700">
          已启用 {enabledSpecs.length} 项（含 {enabledSpecs.filter(s => !SPECIAL_SPEC_TEMPLATES.some(t => t.key === s.key)).length} 项自定义规范）
        </span>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-stone-400">加载专项规范中…</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 8-Template Selector */}
          <div className="lg:col-span-4 space-y-1.5">
            {SPECIAL_SPEC_TEMPLATES.map(tpl => {
              const saved = specs.find(s => s.key === tpl.key);
              const isSelected = selectedKey === tpl.key;
              return (
                <button
                  key={tpl.key}
                  type="button"
                  onClick={async () => { if (!isSelected && await allowSwitch()) setSelectedKey(tpl.key); }}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'border-brand bg-brand-soft shadow-2xs'
                      : 'border-line bg-white hover:bg-canvas'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-bold ${isSelected ? 'text-brand-ink' : 'text-stone-800'}`}>
                      {tpl.label}
                    </span>
                    {saved ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 shrink-0">
                        <Check className="w-2.5 h-2.5" />
                        已启用
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-400 shrink-0">
                        <Plus className="w-2.5 h-2.5" />
                        待启用
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-stone-500 line-clamp-1">{tpl.desc}</div>
                </button>
              );
            })}
            {customSavedSpecs.map(cs => {
              const isSelected = selectedKey === cs.key;
              return (
                <button
                  key={cs.id}
                  type="button"
                  onClick={async () => { if (!isSelected && await allowSwitch()) setSelectedKey(cs.key); }}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'border-brand bg-brand-soft shadow-2xs'
                      : 'border-line bg-white hover:bg-canvas'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-bold ${isSelected ? 'text-brand-ink' : 'text-stone-800'}`}>
                      {cs.label}
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 shrink-0">
                      自定义
                    </span>
                  </div>
                </button>
              );
            })}
            <Button
              variant="soft"
              icon={Plus}
              className="w-full border-dashed"
              onClick={async () => {
                if (!(await allowSwitch())) return;
                const nextKey = `custom_spec_${Date.now().toString(36).slice(-4)}`;
                setSelectedKey(nextKey);
                setLabel('新增自定义专项规范');
                setMarkdown('### 规范标题\n- **规则条目 1**：具体约束内容\n');
                setEnabled(true);
              }}
            >
              新增自定义全局规范
            </Button>
          </div>

          {/* Right Editor */}
          <div onChange={() => setDirty(true)} className="lg:col-span-8 rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-100">
              <input
                type="text"
                value={label}
                onChange={e => setLabel(e.target.value)}
                className="flex-1 min-w-[200px] rounded-lg border border-stone-200 px-3 py-1.5 text-sm font-bold text-stone-900 focus:border-brand focus:outline-none"
              />
              {globalTemplates.length > 0 && (
                <div className="inline-flex items-center gap-1">
                  <Download className="w-3.5 h-3.5 text-stone-400" />
                  <select
                    defaultValue=""
                    onChange={e => {
                      const picked = globalTemplates.find(gt => gt.id === e.target.value);
                      if (picked) {
                        setLabel(picked.title.replace(/^专项规范模板[:：]\s*/, ''));
                        setMarkdown(picked.content);
                        onNotify(`已从全局模板导入「${picked.title}」`, 'info');
                      }
                      e.target.value = '';
                    }}
                    className="rounded-lg border border-stone-200 bg-canvas px-2 py-1 text-xs text-stone-700"
                  >
                    <option value="" disabled>
                      从跨项目模板导入 ({globalTemplates.length})…
                    </option>
                    {globalTemplates.map(gt => (
                      <option key={gt.id} value={gt.id}>
                        {gt.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={e => setEnabled(e.target.checked)}
                  className="rounded border-stone-300 text-brand"
                />
                在评审站与 AI 约束中启用
              </label>
            </div>

            <textarea
              rows={15}
              value={markdown}
              onChange={e => setMarkdown(e.target.value)}
              placeholder="使用 Markdown 表格或列表编写该项全局规范…"
              className="w-full rounded-xl border border-stone-200 p-3 text-xs font-mono text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {activeSpec ? (
                <Button variant="danger" icon={Trash2} onClick={() => void handleDelete()}>
                  移除此项
                </Button>
              ) : (
                <span className="text-[11px] text-stone-400">保存后按所选启用状态生效</span>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void handleSaveAsGlobalTemplate()} title="将该规范保存到全局模板库，新建其他项目时可一键导入复用">
                  <Share2 className="w-3.5 h-3.5 text-brand" />
                  存为跨项目模板
                </Button>
                <Button
                  variant="primary"
                  icon={Save}
                  loading={saving}
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  {activeSpec ? '保存更新' : '启用并保存'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
