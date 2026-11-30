import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type {
  BadgeDictItem,
  PageChangeRoleDictItem,
  SimpleDictItem,
} from '@persim/shared';
import { Button } from '../../components/ui/Button';

export const QUICK_PALETTES = [
  { name: '珊瑚红', bg: '#fde8e8', text: '#a12626', border: '#f3b3b3' },
  { name: '琥珀黄', bg: '#fff3bf', text: '#854d0e', border: '#e5c858' },
  { name: '暖橙', bg: '#ffedd5', text: '#9a3412', border: '#fdba74' },
  { name: '翠绿', bg: '#ecfdf5', text: '#047857', border: '#a7f3d0' },
  { name: '青蓝', bg: '#e0f2fe', text: '#0369a1', border: '#bae6fd' },
  { name: '靛蓝', bg: '#eef2ff', text: '#4338ca', border: '#c7d2fe' },
  { name: '罗兰紫', bg: '#f5f3ff', text: '#6d28d9', border: '#ddd6fe' },
  { name: '中性灰', bg: '#f1f5f9', text: '#475569', border: '#cbd5e1' },
];

export type DictSectionKey =
  | 'priorities'
  | 'memberRoles'
  | 'pageChangeRoles'
  | 'pageLinkTypes'
  | 'annotationCategories'
  | 'specQuickSnippets'
  | 'fieldRegistry'
  | 'collabAndSpecs'
  | 'riskFlags';

export const SECTIONS: { id: DictSectionKey; label: string; desc: string }[] = [
  { id: 'priorities', label: '优先级字典', desc: '需求与协作工单的优先级档位、标签与徽章颜色' },
  { id: 'memberRoles', label: '评审角色与权限模板', desc: '自定义评审站成员角色及默认查看/编辑/下载权限矩阵' },
  { id: 'pageChangeRoles', label: '页面交付角色', desc: '标注新增、改动、换肤、下线或存量复用，并控制「只看本期开发」筛选' },
  { id: 'pageLinkTypes', label: '跳转关系类型', desc: '定义同端跳转、跨端联动、外链 H5、扫码进入等流转标签样式' },
  { id: 'annotationCategories', label: '评论问题分类', desc: '评审打点评论的分类胶囊配色与转工单默认处理轨道' },
  { id: 'specQuickSnippets', label: '旁注快捷片段', desc: '编辑页面说明时顶部一键插入的 Markdown 常用结构模板' },
  { id: 'fieldRegistry', label: '字段库类型与样式', desc: '字段规则库可选的数据类型与展示样式（同步注入 AI 提示词）' },
  { id: 'collabAndSpecs', label: '联调问题与规范分类', desc: '联调问题状态/分类及全局专项规范分组字典' },
  { id: 'riskFlags', label: '高风险标签', desc: '需求和协作工单可勾选的高风险内容：勾选后 AI 必须逐条核对深审清单，并可指定派给哪个模型' },
];

export function moveDictItem<T>(arr: T[], idx: number, dir: -1 | 1): T[] {
  const next = idx + dir;
  if (next < 0 || next >= arr.length) return arr;
  const copy = [...arr];
  const [removed] = copy.splice(idx, 1);
  copy.splice(next, 0, removed);
  return copy;
}

export function renderBadgeListEditor<T extends BadgeDictItem>(
  items: T[],
  onChange: (next: T[]) => void,
  newItemFactory: () => T,
  extraRender?: (item: T, idx: number, patchItem: (p: Partial<T>) => void) => ReactNode
) {
  return (
    <div className="space-y-2.5">
      {items.map((item, idx) => {
        const patch = (p: Partial<T>) =>
          onChange(items.map((it, i) => (i === idx ? { ...it, ...p } : it)));
        return (
          <div
            key={idx}
            className="rounded-xl border border-line bg-canvas/50 p-3 flex flex-col gap-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="xs"
                  icon={ArrowUp}
                  iconOnly
                  onClick={() => onChange(moveDictItem(items, idx, -1))}
                  title="上移"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  icon={ArrowDown}
                  iconOnly
                  onClick={() => onChange(moveDictItem(items, idx, 1))}
                  title="下移"
                />
              </div>

              <input
                type="text"
                value={item.key}
                onChange={e => patch({ key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') } as Partial<T>)}
                placeholder="编码 key"
                className="w-28 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono text-stone-700"
              />
              <input
                type="text"
                value={item.label}
                onChange={e => patch({ label: e.target.value } as Partial<T>)}
                placeholder="显示名称"
                className="w-40 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900"
              />

              {/* Live Badge Preview */}
              <span
                style={{
                  backgroundColor: item.bgColor,
                  color: item.textColor,
                  borderColor: item.borderColor,
                }}
                className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                  (item as unknown as PageChangeRoleDictItem).isDashed ? 'border-dashed' : ''
                }`}
              >
                {item.label || item.key}
              </span>

              {/* Quick Palette Dots */}
              <div className="flex items-center gap-1 ml-1">
                {QUICK_PALETTES.map(pal => (
                  <button
                    aria-label={`套用${pal.name}配色`}
                    key={pal.name}
                    type="button"
                    title={`套用${pal.name}配色`}
                    onClick={() =>
                      patch({
                        bgColor: pal.bg,
                        textColor: pal.text,
                        borderColor: pal.border,
                      } as Partial<T>)
                    }
                    style={{ backgroundColor: pal.bg, borderColor: pal.border }}
                    className="w-4 h-4 rounded-full border cursor-pointer hover:scale-110 transition"
                  />
                ))}
              </div>

              <label className="ml-auto inline-flex items-center gap-1 text-[11px] text-stone-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={item.enabled !== false}
                  onChange={e => patch({ enabled: e.target.checked } as Partial<T>)}
                  className="rounded border-stone-300 text-brand"
                />
                启用
              </label>

              {items.length > 1 && (
                <Button
                  variant="danger"
                  icon={Trash2}
                  iconOnly
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                  title="删除该项"
                />
              )}
            </div>

            {extraRender && (
              <div className="flex flex-wrap items-center gap-3 pl-7 text-[11px] text-stone-600">
                {extraRender(item, idx, patch)}
              </div>
            )}
          </div>
        );
      })}

      <Button
        variant="soft"
        icon={Plus}
        className="border-dashed"
        onClick={() => onChange([...items, newItemFactory()])}
      >
        新增字典项
      </Button>
    </div>
  );
}

export function renderSimpleListEditor(
  title: string,
  items: SimpleDictItem[],
  onChange: (next: SimpleDictItem[]) => void,
  prefix = 'item'
) {
  return (
    <div className="space-y-2">
      <div className="text-xs font-bold text-stone-800">{title}</div>
      {items.map((item, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <input
            type="text"
            value={item.key}
            onChange={e =>
              onChange(
                items.map((it, i) =>
                  i === idx ? { ...it, key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') } : it
                )
              )
            }
            placeholder="key"
            className="w-36 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono"
          />
          <input
            type="text"
            value={item.label}
            onChange={e =>
              onChange(items.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)))
            }
            placeholder="显示名称"
            className="flex-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium"
          />
          {items.length > 1 && (
            <Button
              variant="danger"
              icon={Trash2}
              iconOnly
              aria-label="删除"
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
            />
          )}
        </div>
      ))}
      <Button
        size="xs"
        icon={Plus}
        className="border-dashed"
        onClick={() =>
          onChange([
            ...items,
            { key: `${prefix}_${items.length + 1}`, label: '新分类项', enabled: true },
          ])
        }
      >
        新增项
      </Button>
    </div>
  );
}
