import { UI_PROTECTED_COLOR_VARS, type UiLibraryIssue } from '@persim/shared';
import { CommandError } from '../../utils/command.js';

/** A refused UI library or style kit change; REST answers carry `issues`, MCP gets them through `details`. */
export class UiLibraryError extends CommandError {
  constructor(
    message: string,
    statusCode = 400,
    readonly issues: UiLibraryIssue[] = []
  ) {
    super(message, statusCode, undefined, issues.length ? { issues } : undefined);
  }
}

export const TEMPLATE_CSS_BYTES = 100 * 1024;

/** CSS is inlined into `<style>`; it must not be able to close the tag or pull remote resources. */
export function checkCssSafety(css: string, path: string, errors: UiLibraryIssue[]): void {
  if (/<\/?\s*style\b|<\s*script\b/i.test(css)) errors.push({ path, message: '样式里不允许出现 <style> / <script> 标签' });
  if (/@import\b/i.test(css)) errors.push({ path, message: '样式里不允许 @import' });
  if (/url\(\s*["']?\s*(?:https?:)?\/\//i.test(css)) errors.push({ path, message: '样式里不允许引用外部地址' });
  if (/expression\s*\(|javascript:/i.test(css)) errors.push({ path, message: '样式里含不安全写法' });
}

/** Validate the CSS appended after the resolved theme, before saving any style-kit changes. */
export function validateEndpointCustomCss(css: string): UiLibraryIssue[] {
  const errors: UiLibraryIssue[] = [];
  if (Buffer.byteLength(css, 'utf8') > TEMPLATE_CSS_BYTES) return [{ path: 'customCss', message: 'customCss 超过 100KB 上限' }];
  checkCssSafety(css, 'customCss', errors);
  // Skip strings/comments before decoding identifier escapes so examples in content do not count as declarations.
  const declarations = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, ' ')
    .replace(/\\(?:([a-f\d]{1,6})[ \t\r\n\f]?|([^\r\n\f]))/gi, (_all, hex, char) => {
      const point = hex ? parseInt(hex, 16) : 0;
      return hex ? String.fromCodePoint(point > 0 && point <= 0x10ffff ? point : 0xfffd) : char;
    });
  for (const m of declarations.matchAll(/(?:^|[;{}])\s*(--[\w-]+)\s*:|@property\s+(--[\w-]+)/gi)) {
    const name = m[1] ?? m[2]!;
    if (UI_PROTECTED_COLOR_VARS.has(name)) errors.push({ path: 'customCss', message: `customCss 不允许重定义受保护的配色变量 ${name}` });
  }
  return errors;
}
