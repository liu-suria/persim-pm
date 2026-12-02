export type FlowSourceType = 'page' | 'external';

export type FlowExternalEntryType =
  | 'qrcode'
  | 'miniprogram_launch'
  | 'app_launch'
  | 'push_msg'
  | 'share_card'
  | 'h5_link'
  | 'other';

export type FlowActionType =
  | 'forward'
  | 'return_to_source'
  | 'toast_stay'
  | 'stay_end';

export interface PageFlowRule {
  id: string;
  projectId: string;
  requirementId: string | null;
  pageId: string;
  parentRuleId?: string | null;
  modalEntryFile?: string;
  entryCode: string;
  scenarioName: string;
  sourceType: FlowSourceType;
  sourcePageId: string | null;
  sourcePageCode?: string;
  sourcePageTitle?: string;
  externalEntryType: FlowExternalEntryType | '';
  externalEntryLabel: string;
  triggerLabel: string;
  conditionExpr: string;
  actionType: FlowActionType;
  targetPageId: string | null;
  targetPageCode?: string;
  targetPageTitle?: string;
  targetEntryCode: string;
  feedbackText: string;
  paramsNote: string;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export type PageNotificationChannel = 'in_app' | 'wechat_subscribe' | 'push' | 'sms';

export interface PageNotificationRule {
  id: string;
  projectId: string;
  pageId: string;
  triggerEvent: string;
  channel: PageNotificationChannel;
  title: string;
  bodyTemplate: string;
  targetPageId: string | null;
  targetPageCode?: string;
  targetPageTitle?: string;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export const NOTIFICATION_CHANNEL_LABELS: Record<PageNotificationChannel, string> = {
  in_app: '站内消息',
  wechat_subscribe: '微信订阅',
  push: '应用推送',
  sms: '短信',
};

export function getNotificationChannelLabel(channel?: string | null): string {
  if (!channel) return '站内消息';
  return NOTIFICATION_CHANNEL_LABELS[channel as PageNotificationChannel] ?? '站内消息';
}

export interface PageChangeItem {
  tag: string;
  text: string;
  anchor?: { xPct: number; yPct: number } | null;
}

export function normalizeChangeItemAnchor(value: unknown): NonNullable<PageChangeItem['anchor']> | null {
  if (!value || typeof value !== 'object' || !('xPct' in value) || !('yPct' in value)) return null;
  const { xPct, yPct } = value;
  return typeof xPct === 'number' && xPct >= 0 && xPct <= 100 && typeof yPct === 'number' && yPct >= 0 && yPct <= 100
    ? { xPct, yPct }
    : null;
}

/**
 * The one validation of a page's change items (spec edits, project bundles): at most 50 items,
 * each with non-empty text up to 500 characters and an optional tag up to 20 characters.
 * Returns the normalized items, or the reason they were refused.
 */
export function validatePageChangeItems(input: unknown): { items: PageChangeItem[] } | { error: string } {
  if (!Array.isArray(input) || input.length > 50) return { error: 'changeItems 必须是不超过 50 条的数组' };
  const items: PageChangeItem[] = [];
  for (const item of input as unknown[]) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !('text' in item) ||
        typeof item.text !== 'string' || !item.text.trim() || ('tag' in item && typeof item.tag !== 'string')) {
      return { error: '每条要点都需要非空的文字（text），标签（tag）须为文字' };
    }
    const tag = 'tag' in item && typeof item.tag === 'string' ? item.tag.trim() : '';
    const text = item.text.trim();
    if (tag.length > 20 || text.length > 500) return { error: '要点文字最多 500 字，标签最多 20 字' };
    const anchor = normalizeChangeItemAnchor('anchor' in item ? item.anchor : undefined);
    items.push(anchor ? { tag: tag || '变更', text, anchor } : { tag: tag || '变更', text });
  }
  return { items };
}

export const EXTERNAL_ENTRY_OPTIONS: Array<{
  value: FlowExternalEntryType;
  label: string;
  shortLabel: string;
}> = [
  { value: 'qrcode', label: '扫码进入（二维码/门店码/活动码）', shortLabel: '扫码进入' },
  { value: 'miniprogram_launch', label: '打开小程序（冷启动/搜索进入）', shortLabel: '打开小程序' },
  { value: 'app_launch', label: '打开 APP（桌面图标启动）', shortLabel: '打开 APP' },
  { value: 'push_msg', label: '消息推送 / 模板消息 / 短信', shortLabel: '消息推送' },
  { value: 'share_card', label: '微信好友 / 群聊分享卡片', shortLabel: '分享卡片' },
  { value: 'h5_link', label: '外部 H5 / 广告落地页拉起', shortLabel: '外部链接' },
  { value: 'other', label: '其他外部入口', shortLabel: '外部入口' },
];

export const FLOW_ACTION_OPTIONS: Array<{
  value: FlowActionType;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'forward',
    label: '正向跳转目标页',
    shortLabel: '跳转页面',
    description: '业务主流程继续推进到下一个页面',
  },
  {
    value: 'return_to_source',
    label: '选完/完成后返回来源页',
    shortLabel: '返回来源页',
    description: '子流程办完事后原路返回上一页并回传数据',
  },
  {
    value: 'toast_stay',
    label: '提示/弹窗留在本页',
    shortLabel: '提示留本页',
    description: '弹出 Toast 或确认弹窗提示，不发生跳页',
  },
  {
    value: 'stay_end',
    label: '本页闭环 / 无后续跳转',
    shortLabel: '本页闭环',
    description: '仅更新本页状态或切换子视图，无页面跳转',
  },
];

export function getExternalEntryLabel(type?: string | null, customLabel?: string | null): string {
  const custom = String(customLabel ?? '').trim();
  if (custom) return custom;
  const found = EXTERNAL_ENTRY_OPTIONS.find(o => o.value === type);
  return found?.shortLabel || '外部入口';
}

export function arePagesCrossEndpoint(
  firstCode: string, firstEndpoint: string | null | undefined,
  secondCode: string, secondEndpoint: string | null | undefined
): boolean {
  if (firstEndpoint && secondEndpoint && firstEndpoint !== secondEndpoint) return true;
  const prefix = (code: string) => /^([a-z][a-z0-9]*)-/i.exec(code.trim())?.[1].toUpperCase();
  const lhs = prefix(firstCode);
  const rhs = prefix(secondCode);
  return Boolean(lhs && rhs && lhs !== rhs);
}
