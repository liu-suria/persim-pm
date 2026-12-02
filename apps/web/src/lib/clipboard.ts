/**
 * v2.15 one clipboard helper: the async Clipboard API first, then the hidden-textarea
 * `execCommand('copy')` fallback for browsers / contexts that refuse it.
 * Resolves to whether the text reached the clipboard.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.top = '0';
    area.style.left = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

/**
 * Copies formatted HTML with a plain-text twin. Resolves to 'rich' when the browser took both,
 * 'plain' when only the text could be copied, and rejects when nothing reached the clipboard.
 */
export async function copyRichText(html: string, plain: string): Promise<'rich' | 'plain'> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ]);
      return 'rich';
    } catch {
      // Fall through to plain text.
    }
  }
  if (await copyText(plain)) return 'plain';
  throw new Error('剪贴板写入被拒绝');
}
