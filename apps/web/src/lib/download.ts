/** v2.17: saves text the page already fetched as a file, so a failed export shows a message instead of a downloaded error body. */
export function saveTextFile(text: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Let the browser start the download before the object URL goes away.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
