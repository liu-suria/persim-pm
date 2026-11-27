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
