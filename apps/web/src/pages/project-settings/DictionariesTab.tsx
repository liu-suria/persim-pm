import { confirmMessage } from '../../components/ui/feedback';
import { isDevIssueStatusOpen } from '@persim/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ListChecks,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  DevIssueStatusDictItem,
  AnnotationCategoryDictItem,
  BadgeDictItem,
  DisplayStyleDictItem,
  MemberRoleDictItem,
  PageChangeRoleDictItem,
  PriorityDictItem,
  ProjectDictionaries,
  ProjectSummary,
  RiskFlagDictItem,
  SimpleDictItem,
  SpecSnippetDictItem,
} from '@persim/shared';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import {
  SECTIONS,
  renderBadgeListEditor,
  renderSimpleListEditor,
  type DictSectionKey,
} from './DictionaryListEditors';
import { errorText } from '../../lib/error-text';

export function DictionariesTab({
  project,
  onNotify,
}: {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [dicts, setDicts] = useState<ProjectDictionaries | null>(null);
  const [saved, setSaved] = useState<ProjectDictionaries | null>(null);
  const [defaults, setDefaults] = useState<ProjectDictionaries | null>(null);
  const [activeSection, setActiveSection] = useState<DictSectionKey>('priorities');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getProjectDictionaries(project.id);
      setDicts(res.dictionaries);
      setSaved(res.dictionaries);
      setDefaults(res.defaults);
    } catch (err) {
      onNotify(errorText(err, '加载项目字典配置失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async () => {
    if (!dicts) return;
    setSaving(true);
    try {
      const res = await api.saveProjectDictionaries(project.id, dicts);
      setDicts(res.dictionaries);
      setSaved(res.dictionaries);
      onNotify('已保存项目字典与枚举配置（工作台、评审站与 AI 提示词实时生效）', 'success');
    } catch (err) {
      onNotify(errorText(err, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const resetCurrentSection = async () => {
    if (!dicts || !defaults) return;
    if (!(await confirmMessage('确定将当前分类恢复为系统预置默认项吗？（保存后生效）'))) return;
    const next = { ...dicts };
    if (activeSection === 'fieldRegistry') {
      next.fieldTypes = JSON.parse(JSON.stringify(defaults.fieldTypes)) as SimpleDictItem[];
      next.displayStyles = JSON.parse(JSON.stringify(defaults.displayStyles)) as DisplayStyleDictItem[];
    } else if (activeSection === 'collabAndSpecs') {
      next.specialSpecCategories = JSON.parse(JSON.stringify(defaults.specialSpecCategories)) as SimpleDictItem[];
      next.devIssueStatuses = JSON.parse(JSON.stringify(defaults.devIssueStatuses)) as DevIssueStatusDictItem[];
      next.devIssueCategories = JSON.parse(JSON.stringify(defaults.devIssueCategories)) as SimpleDictItem[];
    } else {
      const key = activeSection as keyof ProjectDictionaries;
      (next as unknown as Record<string, unknown>)[key] = JSON.parse(
        JSON.stringify(defaults[key])
      );
    }
    setDicts(next);
  };

  const moveItem = <T,>(arr: T[], idx: number, dir: -1 | 1): T[] => {
    const target = idx + dir;
    if (target < 0 || target >= arr.length) return arr;
    const copy = [...arr];
    const [picked] = copy.splice(idx, 1);
    copy.splice(target, 0, picked);
    return copy;
  };

  if (loading || !dicts) {
    return (
      <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-stone-400">
        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
        正在加载项目字典中心…
      </div>
    );
  }

  const currentMeta = SECTIONS.find(s => s.id === activeSection)!;

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="rounded-2xl border border-line bg-white p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <ListChecks className="w-4 h-4 text-brand" />
            灵活字段与业务枚举配置中心（项目级配置）
          </div>
          <p className="text-xs text-stone-500 mt-0.5">
            按项目自由定义优先级、成员角色权限模板、页面交付标签、跳转类型、评论分类、旁注快捷片段与字段样式。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button icon={RotateCcw} onClick={resetCurrentSection}>
            恢复本分类默认
          </Button>
          <Button
            variant="primary"
            icon={Save}
            loading={saving}
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {JSON.stringify(dicts) !== JSON.stringify(saved) ? '保存字典修改（未保存）' : '保存全部字典配置'}
          </Button>
        </div>
      </div>

      {/* v2.7.6: horizontal category chips (the settings page already has a side nav) */}
      <div className="space-y-4">
        <div role="tablist" aria-label="字典分类" className="flex flex-wrap gap-1.5">
          {SECTIONS.map(sec => {
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={sec.desc}
                onClick={() => setActiveSection(sec.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-line bg-white text-stone-600 hover:bg-canvas hover:text-stone-900'
                }`}
              >
                {sec.label}
              </button>
            );
          })}
        </div>

        {/* Right Editor Canvas */}
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-5 space-y-4">
          <div className="border-b border-stone-100 pb-3">
            <h3 className="text-sm font-bold text-stone-900">{currentMeta.label}</h3>
            <p className="text-xs text-stone-500 mt-0.5">{currentMeta.desc}</p>
          </div>

          {activeSection === 'priorities' &&
            renderBadgeListEditor<PriorityDictItem>(
              dicts.priorities,
              next => setDicts({ ...dicts, priorities: next }),
              () => ({
                key: `p${dicts.priorities.length}`,
                label: `P${dicts.priorities.length} 新增优先级`,
                bgColor: '#f1f5f9',
                textColor: '#475569',
                borderColor: '#cbd5e1',
                enabled: true,
              }),
              (item, idx) => (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="default-priority"
                    checked={Boolean(item.isDefault)}
                    onChange={() =>
                      setDicts({
                        ...dicts,
                        priorities: dicts.priorities.map((p, i) => ({
                          ...p,
                          isDefault: i === idx,
                        })),
                      })
                    }
                    className="text-brand"
                  />
                  <span>设为新建需求/工单默认优先级</span>
                </label>
              )
            )}

          {activeSection === 'memberRoles' && (
            <div className="space-y-2.5">
              {dicts.memberRoles.map((role, idx) => {
                const patchRole = (p: Partial<MemberRoleDictItem>) =>
                  setDicts({
                    ...dicts,
                    memberRoles: dicts.memberRoles.map((r, i) => (i === idx ? { ...r, ...p } : r)),
                  });
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-line bg-canvas/50 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={role.key}
                        onChange={e =>
                          patchRole({ key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })
                        }
                        placeholder="角色编码"
                        className="w-32 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                      <input
                        type="text"
                        value={role.label}
                        onChange={e => patchRole({ label: e.target.value })}
                        placeholder="角色显示名称"
                        className="w-48 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                      />
                      <select
                        value={role.defaultTrack || 'fullstack'}
                        onChange={e =>
                          patchRole({
                            defaultTrack: e.target.value as MemberRoleDictItem['defaultTrack'],
                          })
                        }
                        className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="product">默认产品轨道</option>
                        <option value="frontend">默认前端轨道</option>
                        <option value="backend">默认后端轨道</option>
                        <option value="fullstack">默认全栈轨道</option>
                      </select>

                      {dicts.memberRoles.length > 2 && (
                        <Button
                          variant="danger"
                          icon={Trash2}
                          iconOnly
                          aria-label="删除"
                          className="ml-auto"
                          onClick={() =>
                            setDicts({
                              ...dicts,
                              memberRoles: dicts.memberRoles.filter((_, i) => i !== idx),
                            })
                          }
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-stone-700 pt-1">
                      {(
                        [
                          ['canViewPrd', '可看 PRD/变更单'],
                          ['canDownloadPrd', '可下载原件'],
                          ['canChangeStatus', '可改研发状态'],
                          ['canEditSpec', '可在线编辑页面说明'],
                          ['canUseDevPrompt', '可复制开发/测试提示词'],
                          ['canViewContracts', '可看接口契约'],
                          ['canViewStatusLogs', '可看状态日志'],
                        ] as const
                      ).map(([field, txt]) => (
                        <label key={field} className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(role[field])}
                            onChange={e => patchRole({ [field]: e.target.checked })}
                            className="rounded border-stone-300 text-brand"
                          />
                          <span>{txt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}

              <Button
                variant="soft"
                icon={Plus}
                className="border-dashed"
                onClick={() =>
                  setDicts({
                    ...dicts,
                    memberRoles: [
                      ...dicts.memberRoles,
                      {
                        key: `role_${dicts.memberRoles.length + 1}`,
                        label: '自定义业务角色',
                        canViewPrd: true,
                        canDownloadPrd: false,
                        canChangeStatus: false,
                        canEditSpec: false,
                        canUseDevPrompt: false,
                        canViewContracts: false,
                        canViewStatusLogs: true,
                        defaultTrack: 'product',
                        promptMode: null,
                        enabled: true,
                      },
                    ],
                  })
                }
              >
                新增自定义成员角色
              </Button>
            </div>
          )}

          {activeSection === 'pageChangeRoles' &&
            renderBadgeListEditor<PageChangeRoleDictItem>(
              dicts.pageChangeRoles,
              next => setDicts({ ...dicts, pageChangeRoles: next }),
              () => ({
                key: `role_${dicts.pageChangeRoles.length + 1}`,
                label: 'V2 视觉换肤（逻辑不变）',
                bgColor: '#f5f3ff',
                textColor: '#6d28d9',
                borderColor: '#ddd6fe',
                isDashed: false,
                includeInCurrentDev: true,
                enabled: true,
              }),
              (item, _idx, patch) => (
                <>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(item.includeInCurrentDev)}
                      onChange={e => patch({ includeInCurrentDev: e.target.checked })}
                      className="rounded border-stone-300 text-brand"
                    />
                    <span>勾选「只看本期开发」时保留展示</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(item.isDashed)}
                      onChange={e => patch({ isDashed: e.target.checked })}
                      className="rounded border-stone-300 text-brand"
                    />
                    <span>虚线边框样式（适用于复用/免开发）</span>
                  </label>
                </>
              )
            )}

          {activeSection === 'riskFlags' &&
            renderBadgeListEditor<RiskFlagDictItem>(
              dicts.riskFlags ?? [],
              next => setDicts({ ...dicts, riskFlags: next }),
              () => ({
                key: `risk_${(dicts.riskFlags ?? []).length + 1}`,
                label: '隐私合规',
                bgColor: '#f5f3ff',
                textColor: '#6d28d9',
                borderColor: '#ddd6fe',
                deepChecks: [],
                preferredPersona: null,
                enabled: true,
              }),
              (item, _idx, patch) => (
                <div className="w-full space-y-1.5">
                  <label className="flex items-center gap-1.5">
                    <span className="shrink-0">勾选后派给</span>
                    <select
                      value={item.preferredPersona ?? ''}
                      onChange={e =>
                        patch({
                          preferredPersona: (e.target.value || null) as RiskFlagDictItem['preferredPersona'],
                        })
                      }
                      className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[11px]"
                    >
                      <option value="">不指定（按任务自动推荐）</option>
                      <option value="codex">Codex 严谨审查</option>
                      <option value="claude">Claude 审美主控</option>
                      <option value="gemini">Gemini 军师文案</option>
                    </select>
                  </label>
                  <textarea
                    rows={2}
                    value={(item.deepChecks ?? []).join('\n')}
                    onChange={e =>
                      patch({ deepChecks: e.target.value.split('\n') })
                    }
                    placeholder="深审清单，每行一条（例如：金额以分为单位存储，展示保留两位小数）"
                    className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] leading-relaxed"
                  />
                </div>
              )
            )}

          {activeSection === 'pageLinkTypes' &&
            renderBadgeListEditor<BadgeDictItem>(
              dicts.pageLinkTypes,
              next => setDicts({ ...dicts, pageLinkTypes: next }),
              () => ({
                key: `link_${dicts.pageLinkTypes.length + 1}`,
                label: '扫码进入 / 外链 H5',
                bgColor: '#ecfdf5',
                textColor: '#047857',
                borderColor: '#a7f3d0',
                enabled: true,
              })
            )}

          {activeSection === 'annotationCategories' &&
            renderBadgeListEditor<AnnotationCategoryDictItem>(
              dicts.annotationCategories,
              next => setDicts({ ...dicts, annotationCategories: next }),
              () => ({
                key: `cat_${dicts.annotationCategories.length + 1}`,
                label: '待业务拍板',
                bgColor: '#ffedd5',
                textColor: '#9a3412',
                borderColor: '#fdba74',
                defaultTrack: 'product',
                enabled: true,
              }),
              (item, _idx, patch) => (
                <label className="inline-flex items-center gap-1.5">
                  <span>转工单默认处理轨道：</span>
                  <select
                    value={item.defaultTrack || 'product'}
                    onChange={e =>
                      patch({
                        defaultTrack: e.target.value as AnnotationCategoryDictItem['defaultTrack'],
                      })
                    }
                    className="rounded border border-stone-200 bg-white px-2 py-0.5 text-[11px]"
                  >
                    <option value="product">产品/原型轨道</option>
                    <option value="frontend">前端轨道</option>
                    <option value="backend">后端轨道</option>
                    <option value="fullstack">全栈轨道</option>
                  </select>
                </label>
              )
            )}

          {activeSection === 'specQuickSnippets' && (
            <div className="space-y-3">
              {dicts.specQuickSnippets.map((sn, idx) => {
                const patchSn = (p: Partial<SpecSnippetDictItem>) =>
                  setDicts({
                    ...dicts,
                    specQuickSnippets: dicts.specQuickSnippets.map((s, i) =>
                      i === idx ? { ...s, ...p } : s
                    ),
                  });
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-line bg-canvas/50 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={sn.label}
                        onChange={e => patchSn({ label: e.target.value })}
                        placeholder="按钮文字（如 + 埋点事件）"
                        className="w-48 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                      />
                      <input
                        type="text"
                        value={sn.key}
                        onChange={e =>
                          patchSn({ key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })
                        }
                        placeholder="key"
                        className="w-36 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono text-stone-500"
                      />
                      {dicts.specQuickSnippets.length > 1 && (
                        <Button
                          variant="danger"
                          icon={Trash2}
                          iconOnly
                          aria-label="删除"
                          className="ml-auto"
                          onClick={() =>
                            setDicts({
                              ...dicts,
                              specQuickSnippets: dicts.specQuickSnippets.filter((_, i) => i !== idx),
                            })
                          }
                        />
                      )}
                    </div>
                    <textarea
                      rows={2}
                      value={sn.snippet}
                      onChange={e => patchSn({ snippet: e.target.value })}
                      placeholder="点击按钮时插入页面交互说明的 Markdown 片段"
                      className="w-full rounded-lg border border-stone-200 bg-white p-2 text-xs font-mono"
                    />
                  </div>
                );
              })}
              <Button
                variant="soft"
                icon={Plus}
                className="border-dashed"
                onClick={() =>
                  setDicts({
                    ...dicts,
                    specQuickSnippets: [
                      ...dicts.specQuickSnippets,
                      {
                        key: `snippet_${dicts.specQuickSnippets.length + 1}`,
                        label: '+ 埋点与权限',
                        snippet: '\n- **权限与埋点**：需具备【对应操作】单独权限，点击上报埋点事件\n',
                        enabled: true,
                      },
                    ],
                  })
                }
              >
                新增旁注快捷片段按钮
              </Button>
            </div>
          )}

          {activeSection === 'fieldRegistry' && (
            <div className="space-y-6">
              {renderSimpleListEditor(
                '1. 字段数据类型（Field Types）',
                dicts.fieldTypes,
                next => setDicts({ ...dicts, fieldTypes: next }),
                'ftype'
              )}

              <div className="border-t border-stone-100 pt-4 space-y-2">
                <div className="text-xs font-bold text-stone-800">
                  2. 字段展示样式（Display Styles — 自动同步注入 AI 原型规范）
                </div>
                {dicts.displayStyles.map((ds, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={ds.key}
                      onChange={e =>
                        setDicts({
                          ...dicts,
                          displayStyles: dicts.displayStyles.map((it, i) =>
                            i === idx
                              ? { ...it, key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') }
                              : it
                          ),
                        })
                      }
                      placeholder="key"
                      className="sm:col-span-3 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={ds.label}
                      onChange={e =>
                        setDicts({
                          ...dicts,
                          displayStyles: dicts.displayStyles.map((it, i) =>
                            i === idx ? { ...it, label: e.target.value } : it
                          ),
                        })
                      }
                      placeholder="样式名称"
                      className="sm:col-span-4 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                    />
                    <input
                      type="text"
                      value={ds.promptHint || ''}
                      onChange={e =>
                        setDicts({
                          ...dicts,
                          displayStyles: dicts.displayStyles.map((it, i) =>
                            i === idx ? { ...it, promptHint: e.target.value } : it
                          ),
                        })
                      }
                      placeholder="AI 原型渲染说明（如：带一键复制图标的等宽单号）"
                      className="sm:col-span-4 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-600"
                    />
                    {dicts.displayStyles.length > 1 && (
                      <button aria-label="移除此项显示样式" title="移除此项显示样式"
                        type="button"
                        onClick={() =>
                          setDicts({
                            ...dicts,
                            displayStyles: dicts.displayStyles.filter((_, i) => i !== idx),
                          })
                        }
                        className="sm:col-span-1 p-1.5 text-stone-400 hover:text-rose-600 rounded hover:bg-rose-50 justify-self-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <Button
                  size="xs"
                  icon={Plus}
                  className="border-dashed"
                  onClick={() =>
                    setDicts({
                      ...dicts,
                      displayStyles: [
                        ...dicts.displayStyles,
                        {
                          key: `style_${dicts.displayStyles.length + 1}`,
                          label: '带复制按钮的等宽单号',
                          promptHint: '等宽字体并紧跟一键复制小图标 (.ui-num)',
                          enabled: true,
                        },
                      ],
                    })
                  }
                >
                  新增展示样式
                </Button>
              </div>
            </div>
          )}

          {activeSection === 'collabAndSpecs' && (
            <div className="space-y-6">
              <div>
                <div className="text-xs font-bold text-stone-800 mb-2">1. 联调问题流转状态</div>
                {renderBadgeListEditor<DevIssueStatusDictItem>(
                  dicts.devIssueStatuses,
                  next => setDicts({ ...dicts, devIssueStatuses: next }),
                  () => ({
                    key: `issue_${dicts.devIssueStatuses.length + 1}`,
                    label: '待排期验证',
                    bgColor: '#eef2ff',
                    textColor: '#4338ca',
                    borderColor: '#c7d2fe',
                    isOpen: true,
                    enabled: true,
                  }),
                  (item, _idx, patch) => (
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isDevIssueStatusOpen(item.key, item.isOpen)}
                        onChange={e => patch({ isOpen: e.target.checked })}
                        className="rounded border-stone-300 text-brand"
                      />
                      <span>计为未关闭（进入研发交接单、待办与项目未结问题数）</span>
                    </label>
                  )
                )}
              </div>

              <div className="border-t border-stone-100 pt-4">
                {renderSimpleListEditor(
                  '2. 联调问题分类',
                  dicts.devIssueCategories,
                  next => setDicts({ ...dicts, devIssueCategories: next }),
                  'icat'
                )}
              </div>

              <div className="border-t border-stone-100 pt-4">
                {renderSimpleListEditor(
                  '3. 全局专项规范分类标签',
                  dicts.specialSpecCategories,
                  next => setDicts({ ...dicts, specialSpecCategories: next }),
                  'scat'
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
