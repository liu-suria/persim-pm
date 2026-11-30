import { navigateChoices } from '../../../components/ui/choice-navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Code2, Save, Trash2 } from 'lucide-react';
import {
  UI_LIBRARY_STATE_KEYS,
  type UiLibraryIssue,
  type UiLibraryItemKind,
  type UiLibraryItemRecord,
  type UiLibraryStateKey
} from '@persim/shared';
import { fillEndpointSlots, type EndpointIdentity } from '@persim/shared';
import { Button } from '../../../components/ui/Button';
import { IsolatedPrototypeFrame } from '../../../components/IsolatedPrototypeFrame';

export const STATE_LABELS: Record<'default' | UiLibraryStateKey, string> = {
  default: '默认',
  disabled: '禁用',
  empty: '空',
  error: '错误',
  loading: '加载中'
};

export interface ItemDraft {
  kind: UiLibraryItemKind;
  /** Code of the saved item being edited; undefined for a new item. */
  previousCode?: string;
  /** Reported gap this new component answers. */
  fromGapId?: string;
  code: string;
  name: string;
  category: string;
  purpose: string;
  html: string;
  css: string;
  slotsText: string;
  states: Record<UiLibraryStateKey, string>;
  blocksText: string;
  allowed: string[];
  devNotes: string;
}

const emptyStates = (): Record<UiLibraryStateKey, string> => ({ disabled: '', empty: '', error: '', loading: '' });

export function draftFromItem(item: UiLibraryItemRecord): ItemDraft {
  return {
    kind: item.kind,
    previousCode: item.code,
    code: item.code,
    name: item.name,
    category: item.category,
    purpose: item.purpose,
    html: item.html,
    css: item.css,
    slotsText: item.slots.map(s => (s.description ? `${s.name}：${s.description}` : s.name)).join('\n'),
    states: { ...emptyStates(), ...item.states } as Record<UiLibraryStateKey, string>,
    blocksText: item.requiredBlocks.map(b => (b.name && b.name !== b.block ? `${b.block}：${b.name}` : b.block)).join('\n'),
    allowed: [...item.allowedComponents],
    devNotes: item.devNotes
  };
}

export function newDraft(kind: UiLibraryItemKind, prefix: string, seed: Partial<ItemDraft> = {}): ItemDraft {
  const code = (seed.code || `${prefix}.`).replace(/[^a-z0-9.-]/g, '');
  return {
    kind,
    code,
    name: '',
    category: '',
    purpose: '',
    html:
      kind === 'component'
        ? `<div data-ui="${code}">\n  \n</div>`
        : `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8" /></head>\n<body class="ui-page" data-ui-scene="${code}">\n  \n</body>\n</html>`,
    css: '',
    slotsText: '',
    states: emptyStates(),
    blocksText: '',
    allowed: [],
    devNotes: '',
    ...seed
  };
}

function splitLine(line: string): [string, string] {
  const m = /^\s*([^:：]+?)\s*[:：]\s*(.*)$/.exec(line);
  return m ? [m[1]!.trim(), m[2]!.trim()] : [line.trim(), ''];
}

export function draftToPayload(d: ItemDraft): Record<string, unknown> {
  const lines = (t: string) => t.split('\n').map(l => l.trim()).filter(Boolean);
  const base = { code: d.code.trim(), name: d.name.trim(), category: d.category.trim(), purpose: d.purpose.trim(), html: d.html, css: d.css, devNotes: d.devNotes };
  if (d.kind === 'component') {
    return {
      ...base,
      slots: lines(d.slotsText).map(l => {
        const [name, description] = splitLine(l);
        return { name, description };
      }),
      states: Object.fromEntries(Object.entries(d.states).filter(([, v]) => v.trim()))
    };
  }
  return {
    ...base,
    requiredBlocks: lines(d.blocksText).map(l => {
      const [block, name] = splitLine(l);
      return { block, name: name || block };
    }),
    allowedComponents: d.allowed
  };
}

/** A standalone document that renders a snippet (or a whole scene page) under the library CSS. */
export function previewDocument(
  css: string,
  kind: UiLibraryItemKind,
  rawHtml: string,
  isMobile: boolean,
  identity?: EndpointIdentity,
  runtimeJs = ''
): string {
  const html = identity ? fillEndpointSlots(rawHtml, identity) : rawHtml;
  const style = `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`;
  const runtime = runtimeJs ? `<script>${runtimeJs.replace(/<\/script/gi, '<\\/script')}</script>` : '';
  if (kind === 'scene') {
    const withStyle = /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, m => `${m}${style}`)
      : `<!doctype html><html><head><meta charset="utf-8" />${style}</head><body class="ui-page">${html}</body></html>`;
    const at = withStyle.toLowerCase().lastIndexOf('</body>');
    return at === -1 ? withStyle + runtime : withStyle.slice(0, at) + runtime + withStyle.slice(at);
  }
  const pad = isMobile ? '16px' : '24px';
  return `<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />${style}</head><body class="ui-page" style="margin:0;padding:${pad};min-height:100vh;box-sizing:border-box;">${html}${runtime}</body></html>`;
}

const inputCls = 'w-full h-8 rounded-lg border border-line bg-white px-2.5 text-xs text-stone-800 outline-none focus:border-brand-ink';
const areaCls = 'w-full rounded-lg border border-line bg-white px-2.5 py-2 text-[11px] leading-relaxed font-mono text-stone-800 outline-none focus:border-brand-ink';
const labelCls = 'block text-[11px] font-medium text-stone-500 mb-1';

export function ItemEditor({
  readOnly,
  draft,
  onChange,
  componentCodes,
  previewCss,
  previewJs,
  identity,
  isMobile,
  saving,
  issues,
  dirty,
  onSave,
  onDelete
}: {
  readOnly: boolean;
  draft: ItemDraft;
  onChange: (next: ItemDraft) => void;
  componentCodes: Array<{ code: string; name: string }>;
  previewCss: string;
  previewJs: string;
  identity: EndpointIdentity;
  isMobile: boolean;
  saving: boolean;
  issues: UiLibraryIssue[];
  dirty: boolean;
  onSave: () => void;
  onDelete?: () => void;
}) {
  const [state, setState] = useState<'default' | UiLibraryStateKey>('default');
  const [section, setSection] = useState<'states' | 'notes' | 'html' | 'css'>('states');
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);
  useEffect(() => {
    setState('default');
    setShowCodeDrawer(false);
    setSection('states');
  }, [draft.previousCode, draft.kind]);

  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => onChange({ ...draft, [key]: value });
  const availableStates = UI_LIBRARY_STATE_KEYS.filter(k => draft.states[k].trim());
  const shownHtml = state === 'default' ? draft.html : draft.states[state] || draft.html;
  const srcDoc = useMemo(
    () => previewDocument(`${previewCss}\n${draft.css}`, draft.kind, shownHtml, isMobile, identity, previewJs),
    [previewCss, previewJs, draft.css, draft.kind, shownHtml, isMobile, identity]
  );
  const isScene = draft.kind === 'scene';

  return (
    <div className="space-y-4 min-w-0">
      {/* Primary: Visual Preview first for PMs */}
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-stone-800">实时可视化预览（套用本端主题）</span>
            <span className="text-[11px] text-stone-400">所见即所得 · 产品经理无需修改代码</span>
          </div>
          {!isScene && availableStates.length > 0 && (
            <div className="flex gap-1" role="group" aria-label="切换状态">
              {(['default', ...availableStates] as const).map(k => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={state === k}
                  onClick={() => setState(k)}
                  className={`h-6 px-2 rounded-md text-[11px] border ${state === k ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-600 border-line hover:bg-canvas'}`}
                >
                  {STATE_LABELS[k]}
                </button>
              ))}
            </div>
          )}
        </div>
        {isScene && !isMobile ? (
          <ScaledDesktopFrame srcDoc={srcDoc} />
        ) : (
          <div className={`rounded-xl border border-line bg-canvas overflow-hidden ${isMobile ? 'flex justify-center p-3' : ''}`}>
            <IsolatedPrototypeFrame
              title="控件预览"
              srcDoc={srcDoc}
              className={`block bg-white ${isMobile ? 'w-[390px] rounded-lg border border-line' : 'w-full'}`}
              style={{ height: isScene ? 560 : 280 }}
            />
          </div>
        )}
      </div>

      {/* Business Semantics & Slots */}
      <div className="space-y-3 min-w-0 rounded-xl border border-line/80 bg-canvas/30 p-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label>
            <span className={labelCls}>名称</span>
            <input readOnly={readOnly} className={inputCls} value={draft.name} onChange={e => set('name', e.target.value)} placeholder={isScene ? '列表页' : '筛选栏'} />
          </label>
          <label>
            <span className={labelCls}>分类</span>
            <input readOnly={readOnly} className={inputCls} value={draft.category} onChange={e => set('category', e.target.value)} placeholder="筛选 / 列表 / 表单 / 反馈…" />
          </label>
          <label className="sm:col-span-2">
            <span className={labelCls}>业务用途（告诉 AI 什么时候自动选用它）</span>
            <input readOnly={readOnly}
              className={inputCls}
              value={draft.purpose}
              onChange={e => set('purpose', e.target.value)}
              placeholder="告诉 AI 何时用它，如：列表页顶部的多条件查询"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line text-xs">
          <div className="flex gap-1" onKeyDown={navigateChoices} role="tablist">
            {(
              [
                ['states', isScene ? '区块与可用控件' : '业务槽位与状态'],
                ['notes', '交互与开发约定']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab" tabIndex={section === key ? 0 : -1}
                aria-selected={section === key}
                onClick={() => setSection(key)}
                className={`px-3 py-2 -mb-px border-b-2 ${section === key ? 'border-brand-ink text-stone-900 font-semibold' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-expanded={showCodeDrawer}
            onClick={() => setShowCodeDrawer(v => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] text-stone-500 hover:text-stone-800"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>开发者源码 HTML/CSS（产品经理无需修改）</span>
            {showCodeDrawer ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        </div>

        {section === 'states' && !isScene && (
          <div className="space-y-3">
            <label className="block">
              <span className={labelCls}>可替换业务槽位（每行一个，格式：位置名：说明）</span>
              <textarea readOnly={readOnly} className={areaCls} rows={4} spellCheck={false} value={draft.slotsText} onChange={e => set('slotsText', e.target.value)} placeholder={'fields：常用条件，最多 4 个\nmore：低频条件，默认收起'} />
            </label>
          </div>
        )}
        {section === 'states' && isScene && (
          <div className="space-y-3">
            <label className="block">
              <span className={labelCls}>必有区块（每行一个，格式：区块名：中文名）</span>
              <textarea readOnly={readOnly} className={areaCls} rows={4} spellCheck={false} value={draft.blocksText} onChange={e => set('blocksText', e.target.value)} placeholder={'header：页头\nfilter：筛选区\ntable：列表区'} />
            </label>
            <div>
              <span className={labelCls}>可用控件（都不选 = 库里的控件都能用）</span>
              <div className="flex flex-wrap gap-1.5">
                {componentCodes.map(c => {
                  const on = draft.allowed.includes(c.code);
                  return (
                    <button
                      key={c.code}
                      type="button"
                      disabled={readOnly} aria-pressed={on}
                      onClick={() => set('allowed', on ? draft.allowed.filter(x => x !== c.code) : [...draft.allowed, c.code])}
                      className={`h-7 px-2.5 rounded-lg border text-[11px] ${on ? 'bg-brand-soft border-brand-border text-brand-ink' : 'bg-white border-line text-stone-600 hover:bg-canvas'}`}
                    >
                      {c.name} <span className="font-mono text-stone-400">{c.code}</span>
                    </button>
                  );
                })}
                {componentCodes.length === 0 && <span className="text-[11px] text-stone-400">库里还没有控件</span>}
              </div>
            </div>
          </div>
        )}
        {section === 'notes' && (
          <label className="block">
            <span className={labelCls}>交互与开发对照（前端组件名、属性、交互规范）</span>
            <textarea readOnly={readOnly} className={`${areaCls} font-sans`} rows={6} value={draft.devNotes} onChange={e => set('devNotes', e.target.value)} />
          </label>
        )}

        {/* Collapsed Advanced Developer Code Drawer */}
        {showCodeDrawer && (
          <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label>
                <span className={labelCls}>控件/场景编号（唯一标识）</span>
                <input readOnly={readOnly} className={`${inputCls} font-mono`} value={draft.code} onChange={e => set('code', e.target.value)} placeholder={isScene ? 'admin.list' : 'admin.filter-bar'} />
              </label>
              <div className="text-[11px] text-stone-500 flex items-end pb-1">
                {isScene
                  ? <>需包含 <code>data-ui-scene="{draft.code || '编号'}"</code> 与 <code>data-ui-block</code>。</>
                  : <>最外层写 <code>data-ui="{draft.code || '编号'}"</code>，颜色只用 <code>var(--ui-*)</code>。</>}
              </div>
            </div>
            <label className="block">
              <span className={labelCls}>{isScene ? '标杆页 HTML' : 'HTML 片段'}</span>
              <textarea readOnly={readOnly} className={areaCls} rows={12} spellCheck={false} value={draft.html} onChange={e => set('html', e.target.value)} />
            </label>
            <label className="block">
              <span className={labelCls}>专属 CSS 样式</span>
              <textarea readOnly={readOnly} className={areaCls} rows={6} spellCheck={false} value={draft.css} onChange={e => set('css', e.target.value)} />
            </label>
            {!isScene && (
              <div className="space-y-2 pt-2 border-t border-line/60">
                <span className={labelCls}>多状态源码（禁用 / 空 / 错误 / 加载中，留空表示无此状态）</span>
                {UI_LIBRARY_STATE_KEYS.map(k => (
                  <label key={k} className="block">
                    <span className="text-[10px] text-stone-400">{STATE_LABELS[k]}状态 HTML</span>
                    <textarea readOnly={readOnly} className={areaCls} rows={2} spellCheck={false} value={draft.states[k]} onChange={e => set('states', { ...draft.states, [k]: e.target.value })} />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {issues.length > 0 && (
          <ul className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 space-y-0.5" role="alert">
            {issues.slice(0, 8).map((i, idx) => (
              <li key={idx}>{i.message}</li>
            ))}
          </ul>
        )}

        <div className="flex items-center gap-2 pt-1">
          <Button variant="primary" icon={Save} loading={saving} disabled={readOnly || !dirty || saving} onClick={onSave}>
            {draft.previousCode ? '保存草稿' : '加入草稿'}
          </Button>
          {onDelete && (
            <Button disabled={readOnly} variant="danger" icon={Trash2} onClick={onDelete}>
              删除
            </Button>
          )}
          {dirty && <span className="text-[11px] text-stone-400">有未保存的修改</span>}
        </div>
      </div>
    </div>
  );
}

const DESKTOP_WIDTH = 1280;
const DESKTOP_HEIGHT = 800;

/**
 * Desktop scene pages are laid out at 1280px and shrunk to the panel. CSS `zoom` inside the
 * document is used instead of a transform on the iframe (sandboxed frames don't repaint reliably
 * under a transform).
 */
function ScaledDesktopFrame({ srcDoc }: { srcDoc: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(Math.round(Math.min(1, el.clientWidth / DESKTOP_WIDTH) * 100) / 100);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const zoomed = useMemo(() => {
    const style = `<style>html{zoom:${scale}}</style>`;
    return /<head\b[^>]*>/i.test(srcDoc) ? srcDoc.replace(/<head\b[^>]*>/i, m => m + style) : style + srcDoc;
  }, [srcDoc, scale]);
  return (
    <div ref={box} className="rounded-xl border border-line bg-canvas overflow-hidden" style={{ height: Math.round(DESKTOP_HEIGHT * scale) }}>
      <IsolatedPrototypeFrame title="控件预览" srcDoc={zoomed} className="block w-full h-full bg-white" />
    </div>
  );
}
