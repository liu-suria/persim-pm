/** Quote arbitrary text for a spreadsheet CSV, including leading formula operators. */
export function csvEscapeCell(value: unknown): string {
  const text = String(value ?? '');
  const escaped = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return '"' + escaped.replace(/"/g, '""') + '"';
}
