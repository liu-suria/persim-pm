import { useState } from 'react';
import type { EndpointDesignTokens } from '../../../lib/api';

interface ComponentSandboxPreviewProps {
  tokens: EndpointDesignTokens;
}

export function ComponentSandboxPreview({ tokens: t }: ComponentSandboxPreviewProps) {
  const [previewMoreFilters, setPreviewMoreFilters] = useState(false);
  const [previewTab, setPreviewTab] = useState<'all' | 'pending' | 'done'>('all');
  const [previewRadio, setPreviewRadio] = useState<'a' | 'b'>('a');
  const [previewSwitch, setPreviewSwitch] = useState(true);

  const cellPad =
    t.tableDensity === 'compact'
      ? '6px 10px'
      : t.tableDensity === 'comfortable'
        ? '12px 14px'
        : '9px 12px';

  return (
    <div
      className="design-token-preview p-5 space-y-4 transition-colors"
      style={{
        backgroundColor: t.bg,
        color: t.textPrimary,
        fontSize: '13px',
      }}
    >
      {/* 1. Buttons & Badges Preview */}
      <div
        className="p-4 space-y-3"
        style={{
          backgroundColor: t.cardBg,
          border: `1px solid ${t.border}`,
          borderRadius: t.radius,
          boxShadow:
            t.shadowStyle === 'none'
              ? 'none'
              : t.shadowStyle === 'elevated'
                ? '0 4px 14px rgba(28,25,23,0.08)'
                : '0 1px 3px rgba(28,25,23,0.05)',
        }}
      >
        <div className="text-xs font-semibold" style={{ color: t.textSecondary }}>
          标准按钮 & 状态徽章（.ui-btn / .ui-badge）
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: t.primary,
              color: String(t.onPrimary ?? '#ffffff'),
              padding: '0 14px',
              fontWeight: 600,
              fontSize: '12px',
            }}
          >
            主操作按钮
          </button>
          <button
            type="button"
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: t.primarySoft,
              color: t.primary,
              padding: '0 14px',
              fontWeight: 600,
              fontSize: '12px',
            }}
          >
            次级强调按钮
          </button>
          <button
            type="button"
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: t.cardBg,
              color: t.textPrimary,
              border: `1px solid ${t.border}`,
              padding: '0 14px',
              fontSize: '12px',
            }}
          >
            默认线框按钮
          </button>
          <button
            type="button"
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: '#FEF2F2',
              color: t.danger,
              border: '1px solid #FECACA',
              padding: '0 14px',
              fontSize: '12px',
            }}
          >
            危险删除
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
            style={{ backgroundColor: t.primarySoft, color: t.primary }}
          >
            品牌高亮
          </span>
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
            style={{ backgroundColor: '#ECFDF5', color: t.success }}
          >
            已完成
          </span>
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
            style={{ backgroundColor: '#FFFBEB', color: t.warning }}
          >
            待审核
          </span>
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
            style={{ backgroundColor: '#FEF2F2', color: t.danger }}
          >
            异常预警
          </span>
        </div>
      </div>

      {/* 2. Filter Bar (Inline Expandable SOP) + Radio/Checkbox/Switch */}
      <div
        className="p-4 space-y-3"
        style={{
          backgroundColor: t.cardBg,
          border: `1px solid ${t.border}`,
          borderRadius: t.radius,
        }}
      >
        <div className="text-xs font-semibold" style={{ color: t.textSecondary }}>
          标准筛选栏（原地展开更多条件 SOP）& 单选 / 多选 / 开关
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            placeholder="搜索单号 / 关键词..."
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              border: `1px solid ${t.border}`,
              backgroundColor: t.cardBg,
              padding: '0 10px',
              fontSize: '12px',
              width: '170px',
            }}
          />
          <select
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              border: `1px solid ${t.border}`,
              backgroundColor: t.cardBg,
              padding: '0 10px',
              fontSize: '12px',
            }}
          >
            <option>全部业务状态</option>
            <option>待派单</option>
            <option>履约中</option>
          </select>
          <button
            type="button"
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: t.primary,
              color: String(t.onPrimary ?? '#ffffff'),
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            查询
          </button>
          <button
            type="button"
            onClick={() => setPreviewMoreFilters((v) => !v)}
            style={{
              height: t.controlHeight,
              borderRadius: t.radius,
              backgroundColor: previewMoreFilters ? t.primarySoft : t.cardBg,
              color: previewMoreFilters ? t.primary : t.textSecondary,
              border: `1px solid ${previewMoreFilters ? t.primary : t.border}`,
              padding: '0 10px',
              fontSize: '12px',
            }}
          >
            {previewMoreFilters ? '收起条件 ▴' : '更多条件 ▾'}
          </button>
        </div>

        {previewMoreFilters && (
          <div
            className="flex flex-wrap items-center gap-2 pt-2.5"
            style={{ borderTop: `1px dashed ${t.border}` }}
          >
            <select
              style={{
                height: t.controlHeight,
                borderRadius: t.radius,
                border: `1px solid ${t.border}`,
                padding: '0 10px',
                fontSize: '12px',
              }}
            >
              <option>全部来源渠道</option>
              <option>小程序</option>
              <option>人工录单</option>
            </select>
            <input
              type="text"
              placeholder="金额区间（元）"
              style={{
                height: t.controlHeight,
                borderRadius: t.radius,
                border: `1px solid ${t.border}`,
                padding: '0 10px',
                fontSize: '12px',
                width: '130px',
              }}
            />
          </div>
        )}

        <div
          className="flex flex-wrap items-center gap-5 pt-2 text-xs"
          style={{ borderTop: `1px solid ${t.border}` }}
        >
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              checked={previewRadio === 'a'}
              onChange={() => setPreviewRadio('a')}
              style={{ accentColor: t.primary }}
            />
            <span>单选：即时生效</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              checked={previewRadio === 'b'}
              onChange={() => setPreviewRadio('b')}
              style={{ accentColor: t.primary }}
            />
            <span>定时生效</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" defaultChecked style={{ accentColor: t.primary }} />
            <span>多选：同步通知客户</span>
          </label>
          <button
            type="button"
            onClick={() => setPreviewSwitch((v) => !v)}
            className="inline-flex items-center gap-2"
          >
            <span
              className="relative inline-block h-4 w-8 rounded-full transition-colors"
              style={{ backgroundColor: previewSwitch ? t.primary : '#CBD5E1' }}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white transition-transform duration-[var(--dur-fast)] ease-[var(--ease-spring)] ${
                  previewSwitch ? 'translate-x-3.5' : 'translate-x-0'
                }`}
              />
            </span>
            <span>开关：{previewSwitch ? '开启' : '关闭'}</span>
          </button>
        </div>
      </div>

      {/* 3. Standard Tabs + Data Table */}
      <div
        className="overflow-hidden"
        style={{
          backgroundColor: t.cardBg,
          border: `1px solid ${t.border}`,
          borderRadius: t.radius,
        }}
      >
        <div
          className="flex items-center gap-1 px-3"
          style={{ borderBottom: `1px solid ${t.border}` }}
        >
          {(
            [
              { id: 'all', label: '全部工单 (128)' },
              { id: 'pending', label: '待处理 (16)' },
              { id: 'done', label: '已完成 (112)' },
            ] as const
          ).map((tab) => {
            const active = previewTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPreviewTab(tab.id)}
                className="px-3 py-2.5 text-xs font-medium transition"
                style={{
                  color: active ? t.primary : t.textSecondary,
                  borderBottom: `2px solid ${active ? t.primary : 'transparent'}`,
                  fontWeight: active ? 600 : 500,
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr style={{ backgroundColor: t.bg, color: t.textSecondary }}>
                <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                  单号
                </th>
                <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                  服务项目
                </th>
                <th style={{ padding: cellPad, textAlign: 'right', borderBottom: `1px solid ${t.border}` }}>
                  实付金额
                </th>
                <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                  状态
                </th>
                <th style={{ padding: cellPad, textAlign: 'right', borderBottom: `1px solid ${t.border}` }}>
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                { no: 'ORD-2026112301', name: '空调深度清洗（立式）', amt: '¥ 189.00', st: '履约中', color: t.primary, bg: t.primarySoft },
                { no: 'ORD-2026112302', name: '油烟机拆洗保养', amt: '¥ 248.50', st: '已完成', color: t.success, bg: '#ECFDF5' },
                { no: 'ORD-2026112303', name: '洗衣机排水异常检修', amt: '¥ 120.00', st: '待核销', color: t.warning, bg: '#FFFBEB' },
              ].map((row, idx) => (
                <tr key={row.no} style={{ borderBottom: idx < 2 ? `1px solid ${t.border}` : 'none' }}>
                  <td style={{ padding: cellPad, fontFamily: 'monospace', color: t.primary, fontWeight: 600 }}>
                    {row.no}
                  </td>
                  <td style={{ padding: cellPad }}>{row.name}</td>
                  <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                    {row.amt}
                  </td>
                  <td style={{ padding: cellPad }}>
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                      style={{ backgroundColor: row.bg, color: row.color }}
                    >
                      {row.st}
                    </span>
                  </td>
                  <td style={{ padding: cellPad, textAlign: 'right' }}>
                    <span style={{ color: t.primary, fontWeight: 600, cursor: 'pointer' }}>
                      详情
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
