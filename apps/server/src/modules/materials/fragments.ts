import type { MaterialFormat, MaterialFragment } from '@persim/shared';

export function fail(message: string, statusCode = 400): never {
  throw Object.assign(new Error(message), { statusCode });
}

export function field(value: unknown, length: number, label: string, required = true): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.trim().length > length || (required && !value.trim())) fail(label + '无效');
  return value.trim();
}

// Row numbers are logical CSV records, including records with quoted embedded newlines.
export function csvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  function endCell() {
    if (row.length >= 128 || rows.length >= 10000) fail('CSV 超过 128 列或 10,000 条记录，原件可下载，请分卷分析', 422);
    row.push(cell);
    cell = '';
    closed = false;
  }
  const input = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') endCell();
    else if (char === '\n') {
      endCell();
      rows.push(row);
      row = [];
    } else if (char === '"' && !cell && !closed) quoted = true;
    else {
      if (closed || char === '"') fail('CSV 引号格式无效');
      cell += char;
    }
  }
  if (quoted) fail('CSV 引号未闭合');
  if (cell || closed || row.length || !input.endsWith('\n')) {
    endCell();
    rows.push(row);
  }
  if (!rows.length || rows[0].some((name) => !name.trim()) || new Set(rows[0]).size !== rows[0].length)
    fail('CSV 需要非空且唯一的列名');
  if (rows.some((r) => r.length !== rows[0].length)) fail('CSV 各记录列数不一致');
  return rows;
}

export function materialFragments(raw: string, format: MaterialFormat): MaterialFragment[] {
  if (format === 'csv') {
    const [headers, ...values] = csvRows(raw);
    if (headers.join('').length * values.length + raw.length > 2_000_000) fail('展开后的表格过大，请分卷分析', 422);
    return [
      { locator: '表头', text: headers.join(' | ') },
      ...values.map((row, i) => ({
        locator: '记录 ' + (i + 2),
        text: JSON.stringify(Object.fromEntries(headers.map((name, col) => [name, row[col]])))
      }))
    ];
  }
  const lines = raw.split(/\r\n|\r|\n/);
  if (lines.length > 10000) fail('原件超过 10,000 行，请分卷分析', 422);
  return lines.flatMap((text, i) => (text.trim() ? [{ locator: '第 ' + (i + 1) + ' 行', text }] : []));
}
