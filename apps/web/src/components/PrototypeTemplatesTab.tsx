import type { PrototypeTemplateRecord } from '@persim/shared';
import { confirmMessage } from './ui/feedback';
import { IsolatedPrototypeFrame } from './IsolatedPrototypeFrame';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Code2, Eye, LayoutTemplate, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { Button } from './ui/Button';
import { errorText } from '@persim/shared';
import { Overlay } from './ui/Overlay';
import { AtomicControlGallery } from './AtomicControlGallery';

const INDUSTRY_LABELS: Record<string, string> = {
  o2o: '到家服务 / O2O',
  ecommerce: '电商零售',
  saas: '企业 SaaS / B2B',
  finance: '金融财务 / 结算',
  general: '通用行业',
};

const KIND_LABELS: Record<string, string> = {
  desktop: '桌面后台',
  miniprogram: '小程序 (390×844)',
  mobile: '移动端 App / H5',
  tablet: '平板端',
};

export function PrototypeTemplatesTab({
  onNotify,
}: {
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [templates, setTemplates] = useState<PrototypeTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [industryFilter, setIndustryFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [showSourceCode, setShowSourceCode] = useState(false);
  const [libraryMode, setLibraryMode] = useState<'controls' | 'legacy_templates'>('controls');
  const [demoPrimary, setDemoPrimary] = useState<string>('#c8161d');
  const [demoEndpointKind, setDemoEndpointKind] = useState<'miniprogram' | 'mobile' | 'h5'>('miniprogram');

  // Editor state
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('o2o');
  const [endpointKind, setEndpointKind] = useState<PrototypeTemplateRecord['endpointKind']>('desktop');
  const [description, setDescription] = useState('');
  const [sopRules, setSopRules] = useState('');
  const [skeletonHtml, setSkeletonHtml] = useState('');
  const [dirty, setDirty] = useState(false);
  const allowSwitch = async () => !dirty || await confirmMessage('放弃未保存的修改？切换后当前编辑内容将丢失。', { confirmLabel: '放弃修改', danger: true });
  const [saving, setSaving] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listPrototypeTemplates();
      setTemplates(list);
      // v2.14.1: don't depend on the selection (selecting a template used to reload the list).
      if (list.length > 0) setSelectedId((current) => current || list[0].id);
    } catch (err) {
      onNotify?.(errorText(err, '加载行业原型模板失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const filteredTemplates = useMemo(() => {
    if (industryFilter === 'all') return templates;
    return templates.filter((t) => t.industry === industryFilter);
  }, [templates, industryFilter]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? null,
    [templates, selectedId]
  );

  useEffect(() => {
    if (isCreating || !selectedTemplate) return;
    setDirty(false);
    setName(selectedTemplate.name);
    setIndustry(selectedTemplate.industry);
    setEndpointKind(selectedTemplate.endpointKind);
    setDescription(selectedTemplate.description);
    setSopRules(selectedTemplate.sopRules);
    setSkeletonHtml(selectedTemplate.skeletonHtml);
  }, [selectedTemplate, isCreating]);

  const startCreate = async () => {
    if (!(await allowSwitch())) return;
    setDirty(false);
    setIsCreating(true);
    setName('');
    setIndustry('general');
    setEndpointKind('desktop');
    setDescription('');
    setSopRules(
      '1. 视口与布局规范：\n2. 筛选与表格/卡片 SOP：\n3. 字段映射规范（按需求字段自动填充）：'
    );
    setSkeletonHtml(
      `<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="utf-8" />\n  <title>{{PAGE_TITLE}} · {{ENDPOINT_NAME}}</title>\n  <style>:root{--primary:{{BRAND_COLOR}};}body{font-family:sans-serif;margin:0;padding:24px;background:#f7f8fa;}</style>\n</head>\n<body>\n  <h2>{{ENDPOINT_NAME}} · {{PAGE_TITLE}}</h2>\n</body>\n</html>`
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify?.('请填写模板名称', 'error');
      return;
    }
    setSaving(true);
    try {
      if (isCreating) {
        const created = await api.createPrototypeTemplate({
          name: name.trim(),
          industry,
          endpointKind,
          description: description.trim(),
          sopRules,
          skeletonHtml,
        });
        setTemplates((prev) => [created, ...prev]);
        setSelectedId(created.id);
        setIsCreating(false);
        onNotify?.(`已新建行业模板「${created.name}」`, 'success');
      } else if (selectedTemplate) {
        const updated = await api.updatePrototypeTemplate(selectedTemplate.id, {
          name: name.trim(),
          industry,
          endpointKind,
          description: description.trim(),
          sopRules,
          skeletonHtml,
        });
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        onNotify?.(`已保存模板「${updated.name}」`, 'success');
      }
    } catch (err) {
      onNotify?.(errorText(err, '保存模板失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (tpl: PrototypeTemplateRecord) => {
    if (!(await confirmMessage(`删除模板「${tpl.name}」？\n删除后不可恢复。`, { confirmLabel: '删除', danger: true }))) return;
    try {
      await api.deletePrototypeTemplate(tpl.id);
      const next = templates.filter((t) => t.id !== tpl.id);
      setTemplates(next);
      if (selectedId === tpl.id) {
        setSelectedId(next[0]?.id ?? '');
      }
      onNotify?.(`已删除模板「${tpl.name}」`, 'info');
    } catch (err) {
      onNotify?.(errorText(err, '删除模板失败'), 'error');
    }
  };

  const previewHtmlRendered = useMemo(() => {
    return (skeletonHtml || '')
      .replace(/\{\{BRAND_COLOR\}\}/g, '#D95D39')
      .replace(/\{\{ENDPOINT_NAME\}\}/g, '示例端')
      .replace(/\{\{PAGE_TITLE\}\}/g, name || '示例页面');
  }, [skeletonHtml, name]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-brand-border bg-brand-soft/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#9A3412] leading-relaxed">
          <strong>端级原子控件库（推荐）与历史模板：</strong>
          控件样式与规则已在端级固化（<code>data-ctrl</code>），配色由各端主题锁定注入；历史整页模板保留兼容。
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 rounded-lg bg-white/80 border border-brand-border/60 p-0.5">
            <button
              type="button"
              onClick={() => setLibraryMode('controls')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                libraryMode === 'controls'
                  ? 'bg-brand-ink text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              原子控件库 (10 类)
            </button>
            <button
              type="button"
              onClick={() => setLibraryMode('legacy_templates')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                libraryMode === 'legacy_templates'
                  ? 'bg-brand-ink text-white'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              历史整页模板 ({templates.length})
            </button>
          </div>
          {libraryMode === 'legacy_templates' && (
            <Button icon={Plus} className="shrink-0" onClick={startCreate}>
              <span>新建行业模板</span>
            </Button>
          )}
        </div>
      </div>

      {libraryMode === 'controls' ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-line bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-stone-700">预览端型：</span>
              {(
                [
                  ['miniprogram', '小程序（含胶囊避让）'],
                  ['mobile', '移动端 APP'],
                  ['h5', 'H5 活动页'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDemoEndpointKind(k)}
                  className={`px-2.5 py-1 rounded-full border text-xs font-medium transition ${
                    demoEndpointKind === k
                      ? 'bg-stone-900 text-white border-stone-900'
                      : 'bg-white text-stone-600 border-line hover:bg-canvas'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-stone-700">端配色试色：</span>
              {[
                { name: '国美红', hex: '#c8161d' },
                { name: '暖橙', hex: '#f58212' },
                { name: '科技蓝', hex: '#2563eb' },
                { name: '履约绿', hex: '#059669' },
              ].map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => setDemoPrimary(c.hex)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition ${
                    demoPrimary === c.hex
                      ? 'border-stone-900 bg-stone-100 text-stone-900'
                      : 'border-line bg-white text-stone-600 hover:bg-canvas'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.hex }} />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
          </div>
          <AtomicControlGallery
            palette={{
              primary: demoPrimary,
              primarySoft: demoPrimary === '#c8161d' ? '#fff5f5' : demoPrimary === '#f58212' ? '#fff7ed' : demoPrimary === '#2563eb' ? '#eff6ff' : '#ecfdf5',
            }}
            endpointKind={demoEndpointKind}
            onNotify={onNotify}
          />
        </div>
      ) : (
      <>

      {/* Industry filter chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {['all', 'o2o', 'ecommerce', 'saas', 'finance', 'general'].map((ind) => {
          const active = industryFilter === ind;
          return (
            <button
              key={ind}
              type="button"
              onClick={() => setIndustryFilter(ind)}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition ${
                active
                  ? 'bg-brand-ink text-white border-brand'
                  : 'bg-white text-stone-600 border-line hover:bg-canvas'
              }`}
            >
              {ind === 'all' ? `全部行业 (${templates.length})` : INDUSTRY_LABELS[ind] || ind}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left List */}
        <div className="lg:col-span-4 rounded-2xl border border-line bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-line/80 bg-canvas text-xs font-bold text-stone-800">
            行业原型 SOP 模板 ({filteredTemplates.length})
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-stone-400">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              加载模板中...
            </div>
          ) : (
            <div className="divide-y divide-line/70 max-h-[640px] overflow-y-auto">
              {filteredTemplates.map((tpl) => {
                const active = !isCreating && tpl.id === selectedId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={async () => {
                      if (active || !(await allowSwitch())) return;
                      setDirty(false);
                      setIsCreating(false);
                      setSelectedId(tpl.id);
                    }}
                    className={`w-full text-left p-3.5 transition space-y-1 ${
                      active ? 'bg-brand-soft/70 border-l-2 border-l-brand' : 'hover:bg-canvas'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-stone-900 truncate">{tpl.name}</span>
                      {tpl.isBuiltin && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 shrink-0">
                          内置
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        {INDUSTRY_LABELS[tpl.industry] || tpl.industry}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                        {KIND_LABELS[tpl.endpointKind] || tpl.endpointKind}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500 line-clamp-2">{tpl.description}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Editor */}
        <form
          onChange={() => setDirty(true)}
          onSubmit={handleSave}
          className="lg:col-span-8 rounded-2xl border border-line bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-line/80">
            <div className="flex items-center gap-2">
              <LayoutTemplate className="w-4 h-4 text-brand" />
              <h3 className="text-sm font-bold text-stone-900">
                {isCreating ? '新建行业原型 SOP 模板' : selectedTemplate?.name || '编辑模板'}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <Button onClick={() => setPreviewOpen(true)}>
                <Eye className="w-3.5 h-3.5 text-brand" />
                <span>预览骨架</span>
              </Button>
              {!isCreating && selectedTemplate && !selectedTemplate.isBuiltin && (
                <Button variant="danger" icon={Trash2} onClick={() => void handleDelete(selectedTemplate)}>
                  <span>删除</span>
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">模板名称 *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：医疗问诊小程序标准模板"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">适用行业</label>
              <select
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
              >
                {Object.entries(INDUSTRY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">适用端形态</label>
              <select
                value={endpointKind}
                onChange={(e) => setEndpointKind(e.target.value as PrototypeTemplateRecord['endpointKind'])}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
              >
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">适用场景与视觉风格描述</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              标准 SOP 规则（自动注入协作工单与 MCP，约束字段映射与交互）
            </label>
            <textarea
              rows={5}
              value={sopRules}
              onChange={(e) => setSopRules(e.target.value)}
              className="w-full rounded-xl border border-line bg-canvas/40 p-3 text-xs leading-relaxed focus:bg-white focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-700">实时视觉骨架预览（所见即所得）</span>
              <button
                type="button"
                aria-expanded={showSourceCode}
                onClick={() => setShowSourceCode(v => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-800"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>{showSourceCode ? '收起' : '展开'}骨架源码 HTML/CSS</span>
                {showSourceCode ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className={`rounded-xl border border-line bg-canvas overflow-hidden ${endpointKind === 'miniprogram' || endpointKind === 'mobile' ? 'flex justify-center p-3' : ''}`}>
              <IsolatedPrototypeFrame
                title="行业模板预览"
                srcDoc={previewHtmlRendered}
                className={`block bg-white ${endpointKind === 'miniprogram' || endpointKind === 'mobile' ? 'w-[390px] rounded-lg border border-line' : 'w-full'}`}
                style={{ height: 300 }}
              />
            </div>
          </div>

          {showSourceCode && (
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">
                固化 HTML + CSS 骨架模板（支持 {'{{BRAND_COLOR}}'} / {'{{ENDPOINT_NAME}}'} / {'{{PAGE_TITLE}}'} 变量）
              </label>
              <textarea
                aria-label="骨架源码 HTML/CSS"
                rows={10}
                value={skeletonHtml}
                onChange={(e) => setSkeletonHtml(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas/40 p-3 font-mono text-[11px] leading-relaxed focus:bg-white focus:border-brand focus:outline-none"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-line/80">
            {isCreating && (
              <Button onClick={async () => { if (await allowSwitch()) { setDirty(false); setIsCreating(false); } }}>
                取消
              </Button>
            )}
            <Button variant="primary" icon={Save} loading={saving} type="submit" disabled={saving}>
              <span>{isCreating ? '创建行业模板' : '保存模板修改'}</span>
            </Button>
          </div>
        </form>
      </div>

      {previewOpen && (
        <Overlay onDismiss={() => setPreviewOpen(false)}>
          <div className="relative z-10 w-full max-w-5xl h-[82vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between">
              <span className="text-xs font-bold text-stone-800">骨架实时预览 · {name}</span>
              <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={() => setPreviewOpen(false)} />
            </div>
            <IsolatedPrototypeFrame
              title="Template Preview"
              srcDoc={previewHtmlRendered}
              className="w-full flex-1 border-0 bg-white"
            />
          </div>
        </Overlay>
      )}
      </>
      )}
    </div>
  );
}
