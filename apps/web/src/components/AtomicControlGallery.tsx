import { useState, type CSSProperties } from 'react';
import { Check, Copy, Layers, ShieldCheck } from 'lucide-react';
import { ATOMIC_CONTROLS, type AtomicControlCategory, type AtomicControlSpec } from '@persim/shared';
import { copyText } from '../lib/clipboard';

export interface AtomicControlPalette {
  primary: string;
  primarySoft?: string;
  onPrimary?: string;
  bg?: string;
  cardBg?: string;
  headerBg?: string;
  border?: string;
  textPrimary?: string;
  textSecondary?: string;
  success?: string;
  successSoft?: string;
  warning?: string;
  warningSoft?: string;
  danger?: string;
  dangerSoft?: string;
  radius?: string;
}

interface AtomicControlGalleryProps {
  palette: AtomicControlPalette;
  endpointKind?: string;
  endpointName?: string;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const CATEGORY_LABELS: Record<'all' | AtomicControlCategory, string> = {
  all: '全部 (10)',
  navigation: '导航',
  action: '操作',
  form: '表单',
  display: '展示',
};

export function AtomicControlGallery({
  palette,
  endpointKind = 'miniprogram',
  endpointName,
  onNotify,
}: AtomicControlGalleryProps) {
  const [category, setCategory] = useState<'all' | AtomicControlCategory>('all');
  const [copiedId, setCopiedId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<number>(0);
  const [switchOn, setSwitchOn] = useState<boolean>(true);
  const [activeChip, setActiveChip] = useState<number>(0);
  const [activeBottomTab, setActiveBottomTab] = useState<number>(0);

  const isMiniProgram = endpointKind === 'miniprogram';
  const isDesktop = endpointKind === 'desktop' || endpointKind === 'dashboard' || endpointKind === 'tablet';
  const primary = palette.primary || '#c8161d';
  const primarySoft = palette.primarySoft || '#fff5f5';
  const onPrimary = palette.onPrimary || '#ffffff';
  const bg = palette.bg || '#f6f7f9';
  const cardBg = palette.cardBg || '#ffffff';
  const headerBg = palette.headerBg || cardBg;
  const border = palette.border || '#e5e7eb';
  const textPrimary = palette.textPrimary || '#1f2430';
  const textSecondary = palette.textSecondary || '#64748b';
  const success = palette.success || '#16a34a';
  const successSoft = palette.successSoft || '#ecfdf5';
  const warning = palette.warning || '#d97706';
  const warningSoft = palette.warningSoft || '#fff7ed';
  const danger = palette.danger || '#dc2626';
  const dangerSoft = palette.dangerSoft || '#fef2f2';
  const radius = palette.radius || '10px';

  const cssVars = {
    '--ui-primary': primary,
    '--ui-primary-soft': primarySoft,
    '--ui-on-primary': onPrimary,
    '--ui-bg': bg,
    '--ui-card-bg': cardBg,
    '--ui-border': border,
    '--ui-text': textPrimary,
    '--ui-text-secondary': textSecondary,
    '--ui-success': success,
    '--ui-warning': warning,
    '--ui-danger': danger,
    '--ui-radius': radius,
  } as CSSProperties;

  const scoped = ATOMIC_CONTROLS.filter((c) =>
    c.scope === 'all' || (isDesktop ? c.scope === 'desktop' : c.scope === 'mobile')
  );
  const visible =
    category === 'all'
      ? scoped
      : scoped.filter((c) => c.category === category);

  const handleCopy = async (ctrl: AtomicControlSpec) => {
    const ok = await copyText(ctrl.htmlSnippet);
    if (ok) {
      setCopiedId(ctrl.id);
      setTimeout(() => setCopiedId((cur) => (cur === ctrl.id ? '' : cur)), 1600);
      onNotify?.(`已复制「${ctrl.name}」标准 HTML 片段`, 'success');
    } else {
      onNotify?.('复制失败，请手动复制代码片段', 'error');
    }
  };

  const renderPreview = (ctrl: AtomicControlSpec) => {
    switch (ctrl.id) {
      case 'navbar':
        return (
          <div
            className="relative flex items-center justify-between h-11 px-3 rounded-lg border"
            style={{ backgroundColor: headerBg, borderColor: border, color: textPrimary }}
          >
            <span className="text-xl leading-none select-none">‹</span>
            <span className="absolute left-1/2 -translate-x-1/2 text-[15px] font-semibold">
              {endpointName ? `${endpointName.slice(0, 6)}` : '页面标题'}
            </span>
            {isMiniProgram ? (
              <span
                className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border text-[11px] font-bold"
                style={{ borderColor: border, backgroundColor: '#ffffff', color: '#111827' }}
                title="仅小程序端由平台 DeviceShell 自动注入"
              >
                <span>•••</span>
                <span className="w-px h-3 bg-stone-200" />
                <span>◎</span>
              </span>
            ) : (
              <span className="text-[11px]" style={{ color: textSecondary }}>
                无胶囊
              </span>
            )}
          </div>
        );

      case 'tabs':
        return (
          <div
            className="flex items-stretch h-11 px-2 rounded-lg border overflow-hidden"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            {['全部', '待处理', '已完成'].map((label, idx) => {
              const on = activeTab === idx;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setActiveTab(idx)}
                  className="relative flex-1 flex items-center justify-center text-[13px] transition-colors"
                  style={{
                    color: on ? primary : textSecondary,
                    fontWeight: on ? 600 : 500,
                    background: 'transparent',
                  }}
                >
                  {label}
                  {on && (
                    <span
                      className="absolute bottom-0 left-1/2 -translate-x-1/2 w-6 h-[2.5px] rounded-full"
                      style={{ backgroundColor: primary }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        );

      case 'search-bar':
        return (
          <div
            className="flex items-center gap-2 px-3 py-2 rounded-lg border"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            <input
              type="search"
              readOnly
              value=""
              placeholder="搜索服务、商品或订单"
              className="flex-1 h-9 px-3 rounded-full text-xs border outline-none"
              style={{ backgroundColor: bg, borderColor: border, color: textPrimary }}
            />
            <span className="text-xs font-semibold px-1.5" style={{ color: primary }}>
              搜索
            </span>
          </div>
        );

      case 'button':
        return (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="px-4 h-9 text-xs font-semibold"
              style={{ backgroundColor: primary, color: onPrimary, borderRadius: radius }}
            >
              主按钮
            </button>
            <button
              type="button"
              className="px-4 h-9 text-xs font-semibold"
              style={{ backgroundColor: primarySoft, color: primary, borderRadius: radius }}
            >
              次强调
            </button>
            <button
              type="button"
              className="px-4 h-9 text-xs font-semibold border"
              style={{ backgroundColor: cardBg, color: primary, borderColor: primary, borderRadius: radius }}
            >
              描边
            </button>
            <button
              type="button"
              className="px-3.5 h-9 text-xs font-semibold border"
              style={{ backgroundColor: '#fef2f2', color: danger, borderColor: '#fecaca', borderRadius: radius }}
            >
              危险
            </button>
          </div>
        );

      case 'switch':
        return (
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setSwitchOn((v) => !v)}
              className="inline-flex items-center gap-2 pl-3 pr-2.5 py-1.5 rounded-full text-xs font-semibold transition-colors"
              style={{
                backgroundColor: switchOn ? primarySoft : '#f1f5f9',
                color: switchOn ? primary : textSecondary,
              }}
            >
              <span>{switchOn ? '接单中' : '已休息'}</span>
              <span
                className="relative inline-block w-[34px] h-[20px] rounded-full transition-colors"
                style={{ backgroundColor: switchOn ? primary : '#cbd5e1' }}
              >
                <span
                  className="absolute top-[2px] left-[2px] w-4 h-4 rounded-full bg-white shadow-sm transition-transform"
                  style={{ transform: switchOn ? 'translateX(14px)' : 'translateX(0)' }}
                />
              </span>
            </button>
            <span className="text-[11px]" style={{ color: textSecondary }}>
              点击切换预览滑块
            </span>
          </div>
        );

      case 'badge':
        return (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
              style={{ backgroundColor: successSoft, color: success }}
            >
              可购买
            </span>
            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
              style={{ backgroundColor: warningSoft, color: warning }}
            >
              待服务
            </span>
            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
              style={{ backgroundColor: dangerSoft, color: danger }}
            >
              当前不支持
            </span>
            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
              style={{ backgroundColor: primarySoft, color: primary }}
            >
              品牌主标
            </span>
          </div>
        );

      case 'card':
        return (
          <div
            className="px-3.5 py-2.5 border text-xs"
            style={{ backgroundColor: cardBg, borderColor: border, borderRadius: radius }}
          >
            <div className="flex items-center justify-between py-1.5 border-b" style={{ borderColor: border }}>
              <span style={{ color: textSecondary }}>订单金额</span>
              <span className="font-semibold tabular-nums" style={{ color: textPrimary }}>
                ¥144.00
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span style={{ color: textSecondary }}>应付金额</span>
              <span className="font-bold tabular-nums" style={{ color: primary }}>
                ¥144.00
              </span>
            </div>
          </div>
        );

      case 'chips':
        return (
          <div className="flex flex-wrap gap-2">
            {['暂时不需要', '时间不合适', '已自行解决'].map((label, idx) => {
              const on = activeChip === idx;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setActiveChip(idx)}
                  className="px-3 h-8 rounded-lg border text-xs transition-colors"
                  style={{
                    borderColor: on ? primary : border,
                    backgroundColor: on ? primarySoft : bg,
                    color: on ? primary : textPrimary,
                    fontWeight: on ? 600 : 500,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        );

      case 'foot-bar':
        return (
          <div
            className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            <div className="text-xs" style={{ color: textPrimary }}>
              合计{' '}
              <strong className="text-sm font-bold tabular-nums" style={{ color: primary }}>
                ¥30.00
              </strong>
            </div>
            <button
              type="button"
              className="px-5 h-9 text-xs font-semibold"
              style={{ backgroundColor: primary, color: onPrimary, borderRadius: radius }}
            >
              提交订单
            </button>
          </div>
        );

      case 'tabbar':
        return (
          <div
            className="flex items-center justify-around py-2 rounded-lg border"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            {['工作台', '订单', '我的'].map((label, idx) => {
              const on = activeBottomTab === idx;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => setActiveBottomTab(idx)}
                  className="flex flex-col items-center gap-0.5 text-[11px]"
                  style={{ color: on ? primary : textSecondary, fontWeight: on ? 600 : 500 }}
                >
                  <span
                    className="w-4 h-4 rounded-sm border"
                    style={{
                      borderColor: on ? primary : textSecondary,
                      backgroundColor: on ? primarySoft : 'transparent',
                    }}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        );

      case 'filter-bar':
        return (
          <div
            className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border text-xs"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            <input
              readOnly
              value=""
              placeholder="订单号 / 手机号"
              className="h-8 px-2.5 rounded-md border text-xs w-32 outline-none"
              style={{ backgroundColor: bg, borderColor: border, color: textPrimary }}
            />
            <span
              className="h-8 px-2.5 rounded-md border inline-flex items-center text-xs"
              style={{ backgroundColor: cardBg, borderColor: border, color: textSecondary }}
            >
              状态：全部 ▾
            </span>
            <button
              type="button"
              className="h-8 px-3 rounded-md text-xs font-semibold"
              style={{ backgroundColor: primary, color: onPrimary }}
            >
              查询
            </button>
            <button
              type="button"
              className="h-8 px-2.5 rounded-md border text-xs"
              style={{ backgroundColor: cardBg, borderColor: border, color: textPrimary }}
            >
              重置
            </button>
          </div>
        );

      case 'data-table':
        return (
          <div
            className="rounded-lg border overflow-hidden text-[11px]"
            style={{ backgroundColor: cardBg, borderColor: border }}
          >
            <div
              className="grid grid-cols-4 gap-2 px-3 py-1.5 font-semibold border-b"
              style={{ backgroundColor: bg, borderColor: border, color: textSecondary }}
            >
              <span>单号</span>
              <span>服务项</span>
              <span>金额</span>
              <span>状态</span>
            </div>
            <div className="grid grid-cols-4 gap-2 px-3 py-2 items-center">
              <span className="font-mono" style={{ color: primary }}>ORD-1201</span>
              <span style={{ color: textPrimary }}>空调清洗</span>
              <span className="tabular-nums font-semibold" style={{ color: textPrimary }}>¥189.00</span>
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-semibold w-fit"
                style={{ backgroundColor: successSoft, color: success }}
              >
                已完成
              </span>
            </div>
          </div>
        );

      case 'kpi-grid':
        return (
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-lg border" style={{ backgroundColor: cardBg, borderColor: border }}>
              <div className="text-[11px]" style={{ color: textSecondary }}>今日订单</div>
              <div className="text-lg font-bold tabular-nums mt-0.5" style={{ color: textPrimary }}>128</div>
            </div>
            <div className="p-2.5 rounded-lg border" style={{ backgroundColor: cardBg, borderColor: border }}>
              <div className="text-[11px]" style={{ color: textSecondary }}>待派单</div>
              <div className="text-lg font-bold tabular-nums mt-0.5" style={{ color: primary }}>9</div>
            </div>
          </div>
        );

      case 'pagination':
        return (
          <div className="flex items-center justify-between text-[11px]" style={{ color: textSecondary }}>
            <span>共 128 条</span>
            <div className="flex items-center gap-1">
              <span className="px-2 py-1 rounded border" style={{ backgroundColor: cardBg, borderColor: border }}>‹</span>
              <span className="px-2 py-1 rounded font-semibold" style={{ backgroundColor: primary, color: onPrimary }}>1</span>
              <span className="px-2 py-1 rounded border" style={{ backgroundColor: cardBg, borderColor: border, color: textPrimary }}>2</span>
              <span className="px-2 py-1 rounded border" style={{ backgroundColor: cardBg, borderColor: border }}>›</span>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="space-y-3" style={cssVars}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-stone-600">
          <Layers className="w-3.5 h-3.5 text-stone-500" />
          <span className="font-semibold text-stone-800">端级原子控件库</span>
          <span className="text-stone-400">· 样式随端配色实时联动，由平台自动注入</span>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5">
          {(['all', 'navigation', 'action', 'form', 'display'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                category === cat
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              {cat === 'all' ? `全部 (${scoped.length})` : CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visible.map((ctrl) => (
          <div
            key={ctrl.id}
            className="rounded-xl border border-stone-200 bg-white overflow-hidden flex flex-col"
          >
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-stone-100 bg-stone-50/70">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-stone-900 truncate">{ctrl.name}</span>
                <code className="px-1.5 py-0.5 rounded bg-stone-200/70 text-[10px] font-mono text-stone-700">
                  data-ctrl=&quot;{ctrl.id}&quot;
                </code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(ctrl)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-stone-600 hover:bg-stone-200/60 transition-colors"
              >
                {copiedId === ctrl.id ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-700">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>复制片段</span>
                  </>
                )}
              </button>
            </div>

            <div className="p-3.5" style={{ backgroundColor: bg }}>
              {renderPreview(ctrl)}
            </div>

            <div className="px-3.5 py-2.5 border-t border-stone-100 bg-white space-y-1 flex-1">
              <div className="text-[11px] text-stone-500">{ctrl.summary}</div>
              <ul className="space-y-0.5 pt-1">
                {ctrl.rules.map((rule) => (
                  <li key={rule} className="flex items-start gap-1.5 text-[11px] text-stone-600">
                    <ShieldCheck className="w-3 h-3 text-emerald-600 mt-0.5 shrink-0" />
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
