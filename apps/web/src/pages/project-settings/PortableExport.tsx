import { useState } from 'react';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';

interface Count {
  label: string;
  count: number | null;
}
export function PortableExport({ projectId, slug }: { projectId: string; slug: string }) {
  const [file, setFile] = useState<{ blob: Blob; template: boolean; included: Count[]; excluded: Count[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function prepare(template: boolean) {
    setFile(null);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(api.getPortableProjectExportUrl(projectId) + (template ? '?mode=template' : ''), {
        credentials: 'same-origin',
      });
      if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || '无法导出此项目');
      const blob = await response.blob();
      const { manifest } = JSON.parse(await blob.text());
      setFile({ blob, template, included: manifest.included, excluded: manifest.excluded });
    } catch (e) {
      setError(e instanceof Error ? e.message : '便携包读取失败');
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (!file) return;
    const url = URL.createObjectURL(file.blob),
      link = document.createElement('a');
    link.href = url;
    link.download = slug + (file.template ? '-template' : '') + '.persim.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section aria-label="项目便携包" className="space-y-3 rounded-xl border border-line bg-white p-5">
      <h3 className="font-semibold">项目便携包</h3>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void prepare(false)}>
          查看导出清单
        </Button>
        <Button disabled={busy} onClick={() => void prepare(true)}>
          预览模板骨架
        </Button>
      </div>
      {busy && <p role="status">正在生成清单…</p>}
      {error && <p role="alert">{error}</p>}
      {file && (
        <>
          {(['included', 'excluded'] as const).map((group) => (
            <div key={group}>
              <h4 className="text-sm font-semibold">{group === 'included' ? '已纳入' : '未纳入'}</h4>
              <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                {file[group].map((row) => (
                  <li key={row.label}>
                    {row.label} · {row.count === null ? '不统计' : row.count + ' 项'}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Button onClick={download}>{file.template ? '下载模板骨架' : '下载此便携包'}</Button>
        </>
      )}
    </section>
  );
}
