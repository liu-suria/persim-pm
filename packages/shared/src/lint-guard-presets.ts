/**
 * v2.7.11 lint-guard preset library and "bad example → rule" helper.
 *
 * Non-technical PMs should never have to write a regex: they either pick a preset below or
 * paste an example of the bad text, which is escaped into a literal pattern. The server still
 * runs every pattern through `validateSafeLintRegex` (ReDoS guard) before saving.
 */

export interface LintGuardPreset {
  id: string;
  /** Group shown in the picker. */
  group: '移动端原型' | '界面文案' | '原型代码' | 'PRD 结构';
  title: string;
  targetType: 'page_html' | 'requirement_prd';
  endpointKind: string;
  matchMode: 'forbidden_regex' | 'required_regex';
  pattern: string;
  severity: 'error' | 'warning';
  fixHint: string;
  /** A sample that the preset catches (forbidden) or that satisfies it (required). */
  example: string;
}

export const LINT_GUARD_PRESETS: readonly LintGuardPreset[] = [
  ...['mobile', 'miniprogram', 'h5'].map((endpointKind): LintGuardPreset => ({
    id: endpointKind + '-no-phone-frame',
    group: '移动端原型',
    title: ({ mobile: 'App', miniprogram: '小程序', h5: 'H5' }[endpointKind] ?? endpointKind) + ' 原型不要自带手机外壳',
    targetType: 'page_html',
    endpointKind,
    matchMode: 'forbidden_regex',
    pattern: String.raw`(?:class\s*=\s*["']|class\s*=\s*["'][^"']*\s)(?:phone|screen-phone|recruit-phone|phone-frame|device-frame|iphone-mockup)(?=[\s"'])`,
    severity: 'error',
    fixHint: '使用端配置的预览外框，移除重复的设备壳。',
    example: '<main class="phone">'
  })),
  {
    id: 'no-lorem-placeholder',
    group: '界面文案',
    title: '不要留占位假文案',
    targetType: 'page_html',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: 'lorem ipsum|占位文字|示例文本|测试文案',
    severity: 'error',
    fixHint: '换成真实业务场景下用户会看到的文字（姓名、金额、状态用合理的示例值）。',
    example: 'Lorem ipsum dolor sit amet'
  },
  {
    id: 'no-manual-empty-state',
    group: '界面文案',
    title: '空状态不要写成操作说明书',
    targetType: 'page_html',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: '暂无[^<]{0,6}[，,]\\s*请(?:点击|前往)',
    severity: 'warning',
    fixHint: '空状态只说现状 + 一个主按钮，例如「还没有订单」+「去下单」。',
    example: '暂无数据，请点击右上角按钮进行创建'
  },
  {
    id: 'no-click-here',
    group: '界面文案',
    title: '按钮和链接不要写「点击这里」',
    targetType: 'page_html',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: '点击(?:这里|此处)|点此',
    severity: 'warning',
    fixHint: '直接写动作本身，例如「查看物流」「下载发票」。',
    example: '如需帮助请点击这里'
  },
  {
    id: 'no-native-alert',
    group: '原型代码',
    title: '不要用浏览器原生 alert 弹窗',
    targetType: 'page_html',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: '\\balert\\s*\\(',
    severity: 'error',
    fixHint: '改用页面内的 Toast 或确认弹窗组件，并把提示文案写进右侧说明（specMd）。',
    example: "onclick=\"alert('保存成功')\""
  },
  {
    id: 'no-http-assets',
    group: '原型代码',
    title: '图片和脚本不要用 http:// 外链',
    targetType: 'page_html',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: '(?:src|href)="http://',
    severity: 'warning',
    fixHint: '改成 https:// 或上传到项目素材库后引用，避免评审站出现混合内容告警。',
    example: '<img src="http://example.com/a.png">'
  },
  {
    id: 'no-todo-leftover',
    group: 'PRD 结构',
    title: 'PRD 里不要留 TODO / 待补充',
    targetType: 'requirement_prd',
    endpointKind: 'all',
    matchMode: 'forbidden_regex',
    pattern: '\\bTODO\\b|\\bTBD\\b|待补充|待定',
    severity: 'warning',
    fixHint: '把待定项写成明确的取舍题交给负责人拍板，或写清楚「本期不做」。',
    example: '退款规则：TODO'
  },
  {
    id: 'prd-requires-acceptance',
    group: 'PRD 结构',
    title: 'PRD 必须写验收标准',
    targetType: 'requirement_prd',
    endpointKind: 'all',
    matchMode: 'required_regex',
    pattern: '验收标准|验收口径',
    severity: 'error',
    fixHint: '在 PRD 末尾补一节「验收标准」，逐条写清楚怎样算做完。',
    example: '## 验收标准'
  },
  {
    id: 'prd-requires-edge-cases',
    group: 'PRD 结构',
    title: 'PRD 必须写异常与边界',
    targetType: 'requirement_prd',
    endpointKind: 'all',
    matchMode: 'required_regex',
    pattern: '异常|边界',
    severity: 'warning',
    fixHint: '补一节「异常与边界」：无权限、无数据、网络失败、重复提交分别怎么处理。',
    example: '## 异常与边界'
  }
];

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\/]/g;

/** Escapes every regex metacharacter so the text matches literally. */
export function escapeRegexLiteral(text: string): string {
  return text.replace(REGEX_SPECIALS, '\\$&');
}

export interface ExamplePatternOptions {
  /** Whitespace runs match any amount of whitespace (default true). */
  looseWhitespace?: boolean;
  /** Digit runs match any number, so "共 3 条" also catches "共 12 条" (default true). */
  looseDigits?: boolean;
  /** Treat full-width and half-width commas / colons as the same (default true). */
  loosePunctuation?: boolean;
}

/**
 * Turns a pasted example of the bad text into a safe literal pattern. Output only uses flat
 * `\s*`, `\d+` and character classes, so it never produces nested quantifiers.
 */
export function buildPatternFromExample(example: string, options: ExamplePatternOptions = {}): string {
  const { looseWhitespace = true, looseDigits = true, loosePunctuation = true } = options;
  const trimmed = String(example ?? '').trim().slice(0, 120);
  if (!trimmed) return '';
  let out = '';
  for (const token of trimmed.match(/\s+|\d+|[，,]|[：:]|[^\s\d，,：:]+/g) ?? []) {
    if (/^\s+$/.test(token)) out += looseWhitespace ? '\\s*' : escapeRegexLiteral(token);
    else if (/^\d+$/.test(token)) out += looseDigits ? '\\d+' : token;
    else if (/^[，,]$/.test(token)) out += loosePunctuation ? '[，,]' : escapeRegexLiteral(token);
    else if (/^[：:]$/.test(token)) out += loosePunctuation ? '[：:]' : escapeRegexLiteral(token);
    else out += escapeRegexLiteral(token);
  }
  return out;
}
