export const FIELD_TYPE_OPTIONS = [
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

export const DISPLAY_STYLE_OPTIONS = [
  { value: 'link_primary', label: '主色等宽可点击跳转（适合单号/编号）' },
  { value: 'monospace', label: '普通等宽字体（适合编码/时间）' },
  { value: 'right_tabular', label: '右对齐等宽数字（适合金额/数量）' },
  { value: 'badge', label: '语义彩色胶囊（适合状态/标签）' },
  { value: 'masked', label: '脱敏文本展示（适合手机号/身份证）' },
  { value: 'plain', label: '标准普通文本' },
];

export const BUILTIN_FIELD_PRESETS: Array<{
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

export function renderFieldExamplePreview(val: Record<string, unknown>) {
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
