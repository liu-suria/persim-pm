/** Reads a picked or pasted file as a `data:` URL; rejects with `errorMessage` when the read fails. */
export function readFileAsDataUrl(file: Blob, errorMessage = '读取文件失败'): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error(errorMessage));
    reader.readAsDataURL(file);
  });
}

/** The file's bytes as plain base64 (the `data:` URL without its prefix), for JSON uploads. */
export async function readFileAsBase64(file: Blob, errorMessage?: string): Promise<string> {
  const url = await readFileAsDataUrl(file, errorMessage);
  const comma = url.indexOf(',');
  return comma >= 0 ? url.slice(comma + 1) : url;
}
