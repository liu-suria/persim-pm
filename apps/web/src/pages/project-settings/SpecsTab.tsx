import { formatShortTimestamp } from "../../lib/format";
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  Edit3,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { api, type ProjectSpecItem } from '../../lib/api';
import { SPEC_SUBTABS, ModalFrame, type SpecSubTab } from './shared';
import { Button } from '../../components/ui/Button';

const FIELD_TYPE_OPTIONS = [
  { value: 'code', label: '业务编号 (code)' },
  { value: 'currency', label: '金额 (currency)' },
  { value: 'phone', label: '手机号 (phone)' },
  { value: 'datetime', label: '日期时间 (datetime)' },
  { value: 'enum', label: '枚举状态 (enum)' },
  { value: 'string', label: '字符串 (string)' },
  { value: 'integer', label: '整数 (integer)' },
  { value: 'number', label: '小数 (number)' },
  { value: 'boolean', label: '布尔开关 (boolean)' },
];

const DISPLAY_STYLE_OPTIONS = [
  { value: 'link_primary', label: '主色等宽可点击跳转（适合单号/编号）' },
  { value: 'monospace', label: '普通等宽字体（适合编码/时间）' },
  { value: 'right_tabular', label: '右对齐等宽数字（适合金额/数量）' },
  { value: 'badge', label: '语义彩色胶囊（适合状态/标签）' },
  { value: 'masked', label: '脱敏文本展示（适合手机号/身份证）' },
  { value: 'plain', label: '标准普通文本' },
];

const BUILTIN_FIELD_PRESETS: Array<{
  key: string;
  label: string;
  value: Record<string, string>;
}> = [
  {
    key: 'order_no',
    label: '服务订单号',
    value: {
      fieldType: 'code',
      generationRule: 'ORD + YYYYMMDD + 6位自增流水（共17位）',
      example: 'ORD20261123000128',
      displayStyle: 'link_primary',
      maskingRule: '完整展示，点击可打开订单详情抽屉或跨页跳转',
      description: '全平台唯一业务主单号，所有列表与详情页保持一致格式',
    },
  },
  {
    key: 'work_order_no',
    label: '履约工单号',
    value: {
      fieldType: 'code',
      generationRule: 'WO + YYYYMMDD + 5位流水（共15位）',
      example: 'WO2026112300412',
      displayStyle: 'link_primary',
      maskingRule: '完整展示，支持一键复制与跳转工单详情',
      description: '派单与师傅履约环节关联工单编号',
    },
  },
  {
    key: 'coupon_code',
    label: '优惠券编码',
    value: {
      fieldType: 'code',
      generationRule: 'CPN + 8位大写字母数字混合',
      example: 'CPN8K92M4XQ',
      displayStyle: 'monospace',
      maskingRule: '大写等宽字体展示',
      description: '营销券批次或用户领券核销码',
    },
  },
  {
    key: 'pay_amount',
    label: '实付金额',
    value: {
      fieldType: 'currency',
      generationRule: '后端以分（integer）存储，前端按元保留 2 位小数展示',
      example: '¥ 189.00',
      displayStyle: 'right_tabular',
      maskingRule: '千分位 + 两位小数，列表列头右对齐',
      description: '订单实际支付金额，统一使用人民币符号与两位小数',
    },
  },
  {
    key: 'user_phone',
    label: '客户手机号',
    value: {
      fieldType: 'phone',
      generationRule: '11位中国大陆手机号（^1[3-9]\\d{9}$）',
      example: '138****5678',
      displayStyle: 'masked',
      maskingRule: '列表默认隐藏中间 4 位，详情页有权限角色可点击查看明文',
      description: '下单客户或联系人手机号',
    },
  },
  {
    key: 'created_at',
    label: '创建时间',
    value: {
      fieldType: 'datetime',
      generationRule: 'ISO 8601 存储，前端统一格式化为 YYYY-MM-DD HH:mm',
      example: '2026-11-23 14:30',
      displayStyle: 'monospace',
      maskingRule: '24小时制，不展示秒数（详情页可展示到秒）',
      description: '记录创建时间戳',
    },
  },
  {
    key: 'order_status',
    label: '订单状态',
    value: {
      fieldType: 'enum',
      generationRule: '标准业务状态机枚举值',
      example: '履约中',
      displayStyle: 'badge',
      enumValues: 'pending_pay:待支付(warning), paid:待派单(primary), serving:履约中(primary), done:已完成(success), canceled:已取消(neutral)',
      description: '全端统一的订单状态文案与语义颜色胶囊',
    },
  },
];

function renderFieldExamplePreview(val: Record<string, unknown>) {
  const example = String(val.example ?? '').trim();
  if (!example) return null;
  const style = String(val.displayStyle ?? 'plain');
  if (style === 'link_primary') {
    return (
      <span className="inline-flex items-center rounded-md bg-brand-soft px-2 py-0.5 font-mono text-xs font-semibold text-brand-ink underline decoration-brand-ink/40">
        {example}
      </span>
    );
  }
  if (style === 'monospace') {
    return (
      <span className="inline-flex items-center rounded-md bg-stone-100 px-2 py-0.5 font-mono text-xs font-medium text-stone-800">
        {example}
      </span>
    );
  }
  if (style === 'right_tabular') {
    return (
      <span className="inline-flex items-center rounded-md bg-stone-100 px-2 py-0.5 font-mono text-xs font-bold text-stone-900 tabular-nums">
        {example}
      </span>
    );
  }
  if (style === 'badge') {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
        {example}
      </span>
    );
  }
  if (style === 'masked') {
    return (
      <span className="inline-flex items-center rounded-md bg-amber-50/80 border border-amber-200/70 px-2 py-0.5 font-mono text-xs text-amber-900">
        {example}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-stone-100 px-2 py-0.5 text-xs text-stone-700">
      {example}
    </span>
  );
}

export function SpecsTab({
  project, target,
  onNotify,
}: {
  target?: import('../../types/nav').SearchTarget;
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [subTab, setSubTab] = useState<SpecSubTab>('field_constraint');
  const [specs, setSpecs] = useState<ProjectSpecItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [editingSpec, setEditingSpec] = useState<ProjectSpecItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [importingPresets, setImportingPresets] = useState(false);

  // Common form fields
  const [specKey, setSpecKey] = useState('');
  const [specLabel, setSpecLabel] = useState('');
  const [specDesc, setSpecDesc] = useState('');
  const [specExtra, setSpecExtra] = useState('');

  // Structured Field Registry form fields (for subTab === 'field_constraint')
  const [fieldType, setFieldType] = useState('code');
  const [generationRule, setGenerationRule] = useState('');
  const [example, setExample] = useState('');
  const [displayStyle, setDisplayStyle] = useState('link_primary');
  const [maskingRule, setMaskingRule] = useState('');
  const [enumValues, setEnumValues] = useState('');
  const [customFieldTypes, setCustomFieldTypes] = useState(FIELD_TYPE_OPTIONS);
  const [customDisplayStyles, setCustomDisplayStyles] = useState(DISPLAY_STYLE_OPTIONS);

  useEffect(() => {
    void api
      .getProjectDictionaries(project.id)
      .then(res => {
        if (res.dictionaries.fieldTypes?.length) {
          setCustomFieldTypes(
            res.dictionaries.fieldTypes
              .filter(f => f.enabled !== false)
              .map(f => ({ value: f.key, label: `${f.label} (${f.key})` }))
          );
        }
        if (res.dictionaries.displayStyles?.length) {
          setCustomDisplayStyles(
            res.dictionaries.displayStyles
              .filter(d => d.enabled !== false)
              .map(d => ({ value: d.key, label: d.label }))
          );
        }
      })
      .catch(() => {});
  }, [project.id]);

  const loadSpecs = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listProjectSpecs(project.id);
      setSpecs(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载规范条目失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  const [aiExtracting, setAiExtracting] = useState(false);
  const [aiImporting, setAiImporting] = useState(false);
  const [aiCandidates, setAiCandidates] = useState<Array<{ key: string; label: string; value: Record<string, string> }>>([]);
  const [aiSelectedKeys, setAiSelectedKeys] = useState<Set<string>>(new Set());
  const [aiCandidateKind, setAiCandidateKind] = useState<'glossary' | 'persona' | 'field_constraint' | null>(null);

  const handleExtractCandidates = async () => {
    if (subTab !== 'glossary' && subTab !== 'persona' && subTab !== 'field_constraint') return;
    setAiExtracting(true);
    try {
      const res = await api.extractProjectSpecCandidates(project.id, { kind: subTab });
      if (res.candidates.length === 0) {
        onNotify('内置 AI 未从当前需求与 PRD 中发现新的未收录规范条目', 'info');
        setAiCandidates([]);
        setAiCandidateKind(null);
        return;
      }
      setAiCandidates(res.candidates);
      setAiSelectedKeys(new Set(res.candidates.map(c => c.key)));
      setAiCandidateKind(res.kind);
      onNotify(`内置 AI（${res.model}）提炼出 ${res.candidates.length} 条候选规范，请勾选后导入`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '内置 AI 提炼候选规范失败', 'error');
    } finally {
      setAiExtracting(false);
    }
  };

  const handleImportAiCandidates = async () => {
    if (!aiCandidateKind || aiSelectedKeys.size === 0) return;
    const picked = aiCandidates.filter(c => aiSelectedKeys.has(c.key));
    if (picked.length === 0) return;
    setAiImporting(true);
    const succeededKeys = new Set<string>();
    try {
      for (const item of picked) {
        await api.createProjectSpec(project.id, {
          kind: aiCandidateKind,
          key: item.key,
          label: item.label,
          value: item.value,
        });
        succeededKeys.add(item.key);
      }
      await loadSpecs();
      setAiCandidates([]);
      setAiSelectedKeys(new Set());
      setAiCandidateKind(null);
      onNotify(`已成功入库 ${succeededKeys.size} 条规范条目，后续 Agent 将自动遵循`, 'success');
    } catch (err) {
      // Remove already-imported items so retrying won't hit 409 on them.
      if (succeededKeys.size > 0) {
        setAiCandidates(prev => prev.filter(c => !succeededKeys.has(c.key)));
        setAiSelectedKeys(prev => {
          const next = new Set(prev);
          for (const k of succeededKeys) next.delete(k);
          return next;
        });
        await loadSpecs();
      }
      onNotify(
        err instanceof Error
          ? `${err.message}${succeededKeys.size > 0 ? `（已成功入库 ${succeededKeys.size} 条，剩余项可直接重试）` : ''}`
          : `部分入库失败（已成功 ${succeededKeys.size} 条）`,
        'error'
      );
    } finally {
      setAiImporting(false);
    }
  };

  useEffect(() => {
    void loadSpecs();
  }, [loadSpecs]);

  useEffect(() => {
    const hit = target?.kind === 'field' && specs.find(s => s.id === target.id);
    if (!hit) return;
    setSubTab(hit.kind === 'glossary' ? 'glossary' : 'field_constraint');
    const frame = requestAnimationFrame(() => document.getElementById('field-' + hit.id)?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [target, specs]);
  const filteredSpecs = useMemo(() => {
    return specs.filter((s) =>
      subTab === 'field_constraint'
        ? s.kind === 'field_constraint' || s.kind === 'constraint'
        : s.kind === subTab
    );
  }, [specs, subTab]);

  const counts = useMemo(() => {
    const map: Record<SpecSubTab, number> = {
      glossary: 0,
      persona: 0,
      field_constraint: 0,
      reference_material: 0,
    };
    for (const s of specs) {
      if (s.kind === 'glossary' || s.kind === 'persona' || s.kind === 'reference_material') {
        map[s.kind] += 1;
      } else if (s.kind === 'field_constraint' || s.kind === 'constraint') {
        map.field_constraint += 1;
      }
    }
    return map;
  }, [specs]);

  const activeMeta = SPEC_SUBTABS.find((t) => t.id === subTab) ?? SPEC_SUBTABS[0];

  const openCreateSpec = () => {
    setEditingSpec(null);
    setSpecKey('');
    setSpecLabel('');
    setSpecDesc('');
    setSpecExtra('');
    setFieldType('code');
    setGenerationRule('');
    setExample('');
    setDisplayStyle('link_primary');
    setMaskingRule('');
    setEnumValues('');
    setAddOpen(true);
  };

  const openEditSpec = (item: ProjectSpecItem) => {
    setEditingSpec(item);
    setSpecKey(item.key || '');
    setSpecLabel(item.label || '');
    setSpecDesc(String(item.value?.description ?? item.value?.text ?? ''));
    if (subTab === 'field_constraint') {
      setFieldType(String(item.value?.fieldType ?? item.value?.type ?? 'string'));
      setGenerationRule(String(item.value?.generationRule ?? item.value?.rule ?? ''));
      setExample(String(item.value?.example ?? ''));
      setDisplayStyle(String(item.value?.displayStyle ?? 'plain'));
      setMaskingRule(String(item.value?.maskingRule ?? ''));
      setEnumValues(String(item.value?.enumValues ?? ''));
    } else {
      const extraVal =
        subTab === 'glossary'
          ? item.value?.alias
          : subTab === 'persona'
            ? item.value?.permissions
            : item.value?.rule;
      setSpecExtra(extraVal != null ? String(extraVal) : '');
    }
    setAddOpen(true);
  };

  const handleImportBuiltinFields = async () => {
    const existingKeys = new Set(
      specs
        .filter((s) => s.kind === 'field_constraint' || s.kind === 'constraint')
        .map((s) => s.key.toLowerCase())
    );
    const toAdd = BUILTIN_FIELD_PRESETS.filter((p) => !existingKeys.has(p.key.toLowerCase()));
    if (toAdd.length === 0) {
      onNotify('常用标准字段规则已全部导入，无需重复添加', 'info');
      return;
    }
    setImportingPresets(true);
    try {
      const createdList: ProjectSpecItem[] = [];
      for (const preset of toAdd) {
        const created = await api.createProjectSpec(project.id, {
          kind: 'field_constraint',
          key: preset.key,
          label: preset.label,
          value: preset.value,
        });
        createdList.push(created);
      }
      setSpecs((prev) => [...createdList, ...prev]);
      onNotify(`已一键导入 ${createdList.length} 条常用字段规则（订单号/金额/手机号/时间/状态等）`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入字段规则失败', 'error');
    } finally {
      setImportingPresets(false);
    }
  };

  const handleSaveSpec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!specLabel.trim()) {
      onNotify('请填写条目标题', 'error');
      return;
    }
    const generatedKey =
      specKey.trim() || editingSpec?.key || `${subTab}_${Date.now().toString(36)}`;

    let valueObj: Record<string, unknown>;
    if (subTab === 'field_constraint') {
      valueObj = {
        fieldType,
        type:
          fieldType === 'currency' || fieldType === 'number'
            ? 'number'
            : fieldType === 'integer'
              ? 'integer'
              : fieldType === 'boolean'
                ? 'boolean'
                : 'string',
        ...(generationRule.trim() ? { generationRule: generationRule.trim(), rule: generationRule.trim() } : {}),
        ...(example.trim() ? { example: example.trim() } : {}),
        displayStyle,
        ...(maskingRule.trim() ? { maskingRule: maskingRule.trim() } : {}),
        ...(fieldType === 'enum' && enumValues.trim() ? { enumValues: enumValues.trim() } : {}),
        ...(specDesc.trim() ? { description: specDesc.trim() } : {}),
      };
    } else {
      valueObj = {
        ...(editingSpec?.value ?? {}),
        description: specDesc.trim(),
      };
      const extraKey = subTab === 'glossary' ? 'alias' : subTab === 'persona' ? 'permissions' : 'rule';
      if (specExtra.trim()) {
        valueObj[extraKey] = specExtra.trim();
      } else {
        delete valueObj[extraKey];
      }
    }

    setSaving(true);
    try {
      if (editingSpec) {
        const updated = await api.updateProjectSpec(project.id, editingSpec.id, {
          key: generatedKey,
          label: specLabel.trim(),
          value: valueObj,
        });
        setSpecs((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        onNotify(`已更新「${updated.label}」`, 'success');
      } else {
        const created = await api.createProjectSpec(project.id, {
          kind: subTab,
          key: generatedKey,
          label: specLabel.trim(),
          value: valueObj,
        });
        setSpecs((prev) => [created, ...prev]);
        onNotify(`已新增「${created.label}」`, 'success');
      }
      setAddOpen(false);
      setEditingSpec(null);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : editingSpec ? '更新条目失败' : '新增条目失败',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: ProjectSpecItem) => {
    if (!(await confirmMessage(`确定删除条目「${item.label}」吗？`))) return;
    try {
      await api.deleteProjectSpec(project.id, item.id);
      setSpecs((prev) => prev.filter((x) => x.id !== item.id));
      onNotify(`已删除「${item.label}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {SPEC_SUBTABS.map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
                  active
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-white text-stone-600 border-line hover:bg-canvas'
                }`}
              >
                <span>{t.id === 'field_constraint' ? '字段规则库' : t.label}</span>
                <span className="text-[10px] opacity-75">({counts[t.id]})</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(subTab === 'glossary' || subTab === 'persona' || subTab === 'field_constraint') && (
            <button
              type="button"
              disabled={aiExtracting}
              onClick={() => void handleExtractCandidates()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
              title="调用内置 AI 扫描项目已有需求与 PRD，自动提炼未收录的候选规范"
            >
              {aiExtracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{aiExtracting ? 'AI 提炼中…' : '内置 AI 从需求提炼'}</span>
            </button>
          )}
          {subTab === 'field_constraint' && (
            <Button
              variant="soft"
              icon={Sparkles}
              loading={importingPresets}
              disabled={importingPresets}
              onClick={() => void handleImportBuiltinFields()}
            >
              <span>一键导入常用字段规则</span>
            </Button>
          )}
          <Button variant="primary" icon={Plus} onClick={openCreateSpec}>
            <span>{subTab === 'field_constraint' ? '新增字段规则' : '新增条目'}</span>
          </Button>
        </div>
      </div>

      {aiCandidates.length > 0 && aiCandidateKind === subTab && (
        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-white to-white p-4 space-y-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>内置 AI 提炼的候选条目（已自动去重，勾选后一键入库）</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAiCandidates([]);
                  setAiSelectedKeys(new Set());
                  setAiCandidateKind(null);
                }}
                className="text-xs text-stone-500 hover:text-stone-800 cursor-pointer"
              >
                收起
              </button>
              <Button
                variant="primary"
                size="xs"
                loading={aiImporting}
                disabled={aiImporting || aiSelectedKeys.size === 0}
                onClick={() => void handleImportAiCandidates()}
              >
                <span>导入已选 ({aiSelectedKeys.size})</span>
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {aiCandidates.map((cand) => {
              const checked = aiSelectedKeys.has(cand.key);
              return (
                <label
                  key={cand.key}
                  className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition ${
                    checked ? 'border-indigo-300 bg-indigo-50/40' : 'border-stone-200 bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setAiSelectedKeys((prev) => {
                        const next = new Set(prev);
                        if (checked) next.delete(cand.key);
                        else next.add(cand.key);
                        return next;
                      })
                    }
                    className="mt-0.5 accent-indigo-600"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-stone-900">{cand.label}</span>
                      <span className="font-mono text-[10px] text-stone-400">{cand.key}</span>
                    </div>
                    <div className="text-[11px] text-stone-600 space-y-0.5 leading-relaxed">
                      {Object.entries(cand.value).slice(0, 3).map(([k, v]) => (
                        <div key={k} className="truncate">
                          <span className="text-stone-400">{k}：</span>
                          <span>{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'field_constraint' && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
          <strong>跨页面 & 研发字段统一规则库：</strong>
          在此定义订单号、工单号、金额、手机号、时间、枚举状态等字段的编码规则、标准示例与展示样式。AI 生成多页原型、研发拉取 Dev MCP 规范以及 OpenAPI 契约比对时都会自动遵守本规则库。
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-line bg-white p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载项目规范...
        </div>
      ) : filteredSpecs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-2">
          <BookMarked className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">当前分类暂无条目</div>
          <p className="text-[11px] text-stone-400">
            {subTab === 'field_constraint'
              ? '点击右上角「一键导入常用字段规则」快速建立标准字段库，或手动新增项目专属编号/金额/状态规则。'
              : `沉淀清晰的${activeMeta.label}，让 AI 与跨端研发始终使用统一口径。`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredSpecs.map((item) => {
            const val = item.value || {};
            const isFieldCard = subTab === 'field_constraint';
            const entries = Object.entries(val).filter(
              ([k, v]) =>
                v !== undefined &&
                v !== null &&
                String(v).trim() !== '' &&
                (!isFieldCard || !['type', 'rule', 'example', 'fieldType', 'displayStyle'].includes(k))
            );
            return (
              <div
                key={item.id} id={'field-' + item.id}
                className={`rounded-2xl border border-line bg-white p-4 flex flex-col justify-between gap-2.5 hover:border-brand-border transition ${target?.id === item.id ? 'ring-2 ring-brand/40' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-stone-900">{item.label}</span>
                      <span className="font-mono text-[10px] rounded bg-stone-100 px-1.5 py-0.5 text-stone-500">
                        {item.key}
                      </span>
                      {isFieldCard && Boolean(val.fieldType) && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                          {customFieldTypes.find(t => t.value === val.fieldType)?.label || String(val.fieldType)}
                        </span>
                      )}
                    </div>
                    {isFieldCard && renderFieldExamplePreview(val)}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={Edit3}
                      iconOnly
                      onClick={() => openEditSpec(item)}
                      title="编辑条目"
                    />
                    <Button
                      variant="danger"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDelete(item)}
                      title="删除条目"
                    />
                  </div>
                </div>

                {entries.length > 0 && (
                  <div className="rounded-xl bg-canvas border border-line/70 p-3 space-y-1.5">
                    {entries.map(([k, v]) => {
                      const labelMap: Record<string, string> = {
                        generationRule: '生成规则',
                        maskingRule: '脱敏/格式',
                        enumValues: '枚举定义',
                        description: '说明',
                        alias: '别名',
                        permissions: '权限说明',
                      };
                      return (
                        <div key={k} className="text-xs leading-relaxed text-stone-700">
                          <span className="text-[10px] font-semibold text-stone-400 mr-1.5">
                            {labelMap[k] ?? k}:
                          </span>
                          <span>{typeof v === 'string' ? v : JSON.stringify(v)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="text-[10px] text-stone-400">更新于 {formatShortTimestamp(item.updatedAt)}</div>
              </div>
            );
          })}
        </div>
      )}

      {addOpen && (
        <ModalFrame
          title={
            editingSpec
              ? `编辑${subTab === 'field_constraint' ? '字段规则' : activeMeta.label}`
              : `新增${subTab === 'field_constraint' ? '字段规则' : activeMeta.label}`
          }
          onClose={() => {
            setAddOpen(false);
            setEditingSpec(null);
          }}
        >
          <form onSubmit={handleSaveSpec} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  {subTab === 'field_constraint' ? '字段中文名 *' : '名称 / 标题 *'}
                </label>
                <input
                  type="text"
                  value={specLabel}
                  onChange={(e) => setSpecLabel(e.target.value)}
                  placeholder={subTab === 'field_constraint' ? '如：服务订单号' : activeMeta.placeholderLabel}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  {subTab === 'field_constraint' ? '字段标识（留空自动生成）' : '标识（可选）'}
                </label>
                <input
                  type="text"
                  value={specKey}
                  onChange={(e) => setSpecKey(e.target.value)}
                  placeholder={subTab === 'field_constraint' ? '如：order_no' : activeMeta.placeholderKey}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs font-mono text-stone-800 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                />
              </div>
            </div>

            {subTab === 'field_constraint' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">字段类型</label>
                    <select
                      value={fieldType}
                      onChange={(e) => setFieldType(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800"
                    >
                      {customFieldTypes.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">标准示例值</label>
                    <input
                      type="text"
                      value={example}
                      onChange={(e) => setExample(e.target.value)}
                      placeholder="如：ORD20261123000128 / ¥ 189.00"
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs font-mono text-stone-800 focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    生成 / 编码规则（跨页生成与后端校验唯一口径）
                  </label>
                  <input
                    type="text"
                    value={generationRule}
                    onChange={(e) => setGenerationRule(e.target.value)}
                    placeholder="如：ORD + YYYYMMDD + 6位自增流水（正则 ^ORD\d{14}$）"
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    页面展示样式（列表 / 详情统一呈现）
                  </label>
                  <select
                    value={displayStyle}
                    onChange={(e) => setDisplayStyle(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800"
                  >
                    {customDisplayStyles.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    脱敏 / 格式化规则（可选）
                  </label>
                  <input
                    type="text"
                    value={maskingRule}
                    onChange={(e) => setMaskingRule(e.target.value)}
                    placeholder="如：列表隐藏中间4位；或 分转元保留2位小数且千分位"
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
                  />
                </div>

                {fieldType === 'enum' && (
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      枚举值与颜色定义
                    </label>
                    <input
                      type="text"
                      value={enumValues}
                      onChange={(e) => setEnumValues(e.target.value)}
                      placeholder="如：pending:待支付(warning), paid:已支付(success), canceled:已取消(neutral)"
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">业务说明</label>
                  <textarea
                    rows={2}
                    value={specDesc}
                    onChange={(e) => setSpecDesc(e.target.value)}
                    placeholder="补充字段来源、适用页面或边界注意事项..."
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:border-brand"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">说明 / 定义</label>
                  <textarea
                    rows={3}
                    value={specDesc}
                    onChange={(e) => setSpecDesc(e.target.value)}
                    placeholder="填写详细业务定义、使用场景或验收口径..."
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    {subTab === 'glossary'
                      ? '别名 / 英文简称'
                      : subTab === 'persona'
                        ? '核心权限边界'
                        : '补充规则'}（可选）
                  </label>
                  <input
                    type="text"
                    value={specExtra}
                    onChange={(e) => setSpecExtra(e.target.value)}
                    placeholder={
                      subTab === 'glossary'
                        ? '如：SKU / 服务单'
                        : subTab === 'persona'
                          ? '如：仅可查看本区域工单'
                          : '补充说明或引用来源...'
                    }
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                </div>
              </>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
              <Button
                onClick={() => {
                  setAddOpen(false);
                  setEditingSpec(null);
                }}
              >
                取消
              </Button>
              <Button variant="primary" loading={saving} type="submit" disabled={saving}>
                <span>{editingSpec ? '保存修改' : '确认添加'}</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}
