// TODO(audit P1): the keyword/coordinate table below is specific to one project's screens and belongs in project data.
/** Resolve entry spotlight caption, DOM-lookup keywords, and fallback coordinates (`nodeLabel` starts with `入口：`). */
export function resolveEntryHighlight(nodeLabel?: string | null): {
  caption: string;
  keywords: string[];
  style: { top: string; left: string; width: string; height: string };
} | null {
  const raw = (nodeLabel ?? '').trim();
  if (!raw.startsWith('入口：') && !raw.startsWith('入口:')) return null;
  const caption = raw.replace(/^入口[:：]\s*/, '') || '流程入口';
  const parts = caption.split(/[·・\-\s/]+/).map(s => s.trim()).filter(Boolean);
  const tail = parts[parts.length - 1] || caption;
  if (/家庭维修/.test(caption)) {
    return { caption, keywords: ['家庭维修', tail], style: { top: '50.5%', left: '3%', width: '19.5%', height: '10.5%' } };
  }
  if (/服务包/.test(caption) && /首页/.test(caption)) {
    return { caption, keywords: ['服务包', tail], style: { top: '31%', left: '4%', width: '92%', height: '17%' } };
  }
  if (/服务包/.test(caption)) {
    return { caption, keywords: ['我的服务包', '服务包', '优惠券与服务包', tail], style: { top: '46%', left: '3%', width: '94%', height: '15.5%' } };
  }
  if (/订单/.test(caption)) {
    return { caption, keywords: ['全部订单', '我的订单', tail], style: { top: '27.5%', left: '3%', width: '94%', height: '16.5%' } };
  }
  if (/创建维修报价|报价/.test(caption)) {
    return { caption, keywords: ['创建维修报价', tail], style: { top: '87.5%', left: '42%', width: '54%', height: '9.5%' } };
  }
  return { caption, keywords: [tail, caption], style: { top: '16%', left: '6%', width: '88%', height: '14%' } };
}
