/**
 * Saves data the page already holds as a file. The object URL is released later, not right after
 * the click: some browsers start the download asynchronously and fail on an already revoked URL.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** v2.17: saves text the page already fetched as a file, so a failed export shows a message instead of a downloaded error body. */
export function saveTextFile(text: string, filename: string, type: string): void {
  saveBlob(new Blob([text], { type }), filename);
}
