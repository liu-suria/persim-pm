import { useRef, useState } from 'react';
import { FileUp, FolderUp } from 'lucide-react';
import type { UiLibraryDetailResponse, UiLibraryImportMode, UiLibraryImportReport, UiLibraryIssue } from '@persim/shared';
import { api } from '../../../lib/api';
import { uiLibraryIssues } from '../../../lib/api/ui-library';
import { Button } from '../../../components/ui/Button';
import { ModalFrame } from '../shared';
import { errorText } from '../../../lib/error-text';

const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 7 * 1024 * 1024;
const PACKAGE_FILE = /\.(?:html?|css|js|json)$/i;

type PackageEndpoint = { key: string; name: string; family: 'desktop' | 'mobile' };
type Source =
  | { type: 'json'; document: unknown }
  | { type: 'package'; manifest: unknown; files: Record<string, string>; endpoints: PackageEndpoint[]; packageEndpoint: string };

const isMobileKind = (kind: string) => kind === 'mobile' || kind === 'miniprogram' || kind === 'h5';

function packageEndpoints(manifest: unknown): PackageEndpoint[] {
  const eps = (manifest as { endpoints?: Record<string, { name?: string; css?: string }> } | null)?.endpoints;
  if (!eps || typeof eps !== 'object') return [];
  return Object.entries(eps).map(([key, v]) => ({
    key,
    name: typeof v?.name === 'string' && v.name ? v.name : key,
    family: /mobile/i.test(String(v?.css ?? '')) ? 'mobile' : 'desktop'
  }));
}

/** Best guess of which package endpoint feeds this workbench endpoint (same family, closest name). */
function guessEndpoint(list: PackageEndpoint[], endpoint: { name: string; kind: string }): string {
  const family = isMobileKind(endpoint.kind) ? 'mobile' : 'desktop';
  const same = list.filter(e => e.family === family);
  const byName = same.find(e => e.name.includes(endpoint.name) || endpoint.name.includes(e.name.split(/[（(]/)[0]!.trim()));
  return (byName ?? same[0] ?? list[0])?.key ?? '';
}

export function ImportDialog({
  projectId,
  endpoint,
  hasLibrary,
  onClose,
  onImported
}: {
  projectId: string;
  endpoint: { id: string; name: string; kind: string };
  hasLibrary: boolean;
  onClose: () => void;
  onImported: (detail: UiLibraryDetailResponse, report: UiLibraryImportReport) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('');
  const [source, setSource] = useState<Source | null>(null);
  const [mode, setMode] = useState<UiLibraryImportMode>('merge');
  const [applyTokens, setApplyTokens] = useState(false);
  const [report, setReport] = useState<UiLibraryImportReport | null>(null);
  const [errors, setErrors] = useState<UiLibraryIssue[]>([]);
  const [busy, setBusy] = useState(false);
  // Only the latest dry run may fill the report: an older response must not stand in for the current input.
  const seq = useRef(0);

  const send = (src: Source, nextMode: UiLibraryImportMode, nextTokens: boolean, dryRun: boolean, draftToken?: string) =>
    src.type === 'json'
      ? api.importUiLibrary(projectId, endpoint.id, { document: src.document, mode: nextMode, dryRun, applyTokens: nextTokens, draftToken })
      : api.importUiLibraryPackage(projectId, endpoint.id, {
          manifest: src.manifest,
          files: src.files,
          packageEndpoint: src.packageEndpoint,
          mode: nextMode,
          dryRun,
          applyTokens: nextTokens,
          draftToken
        });

  const check = async (src: Source | null, nextMode: UiLibraryImportMode, nextTokens: boolean) => {
    const mine = ++seq.current;
    setReport(null);
    setErrors([]);
    if (!src) return;
    setBusy(true);
    try {
      const res = await send(src, nextMode, nextTokens, true);
      if (mine === seq.current) setReport(res.report);
    } catch (err) {
      if (mine !== seq.current) return;
      const issues = uiLibraryIssues(err);
      setErrors(issues.length ? issues : [{ path: '', message: errorText(err, '预检失败') }]);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  };

  /** A new pick invalidates the previous dry run at once, before anything has been read. */
  const reset = (name: string) => {
    seq.current += 1;
    setReport(null);
    setErrors([]);
    setSource(null);
    setLabel(name);
  };

  const pickJson = async (file: File | undefined) => {
    if (!file) return;
    reset(file.name);
    const mine = seq.current;
    if (file.size > MAX_JSON_BYTES) return setErrors([{ path: '', message: '文件超过 5MB' }]);
    try {
      const document = JSON.parse(await file.text()) as unknown;
      if (mine !== seq.current) return;
      const src: Source = { type: 'json', document };
      setSource(src);
      await check(src, mode, applyTokens);
    } catch {
      if (mine === seq.current) setErrors([{ path: '', message: '不是有效的 JSON 文件' }]);
    }
  };

  const pickFolder = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const all = Array.from(list);
    const root = (all[0]!.webkitRelativePath || all[0]!.name).split('/')[0] ?? '';
    reset(root);
    const mine = seq.current;
    const rel = (f: File) => (f.webkitRelativePath || f.name).split('/').slice(1).join('/');
    const manifestFile = all.find(f => rel(f) === 'library.json');
    if (!manifestFile) return setErrors([{ path: '', message: '文件夹里没有 library.json' }]);
    const picked = all.filter(f => PACKAGE_FILE.test(f.name) && !rel(f).split('/').some(seg => seg.startsWith('.')));
    const total = picked.reduce((n, f) => n + f.size, 0);
    if (total > MAX_PACKAGE_BYTES) return setErrors([{ path: '', message: '库文件夹里的页面和样式超过 7MB' }]);
    try {
      const files: Record<string, string> = {};
      for (const f of picked) files[rel(f)] = await f.text();
      const manifest = JSON.parse(files['library.json']!) as unknown;
      if (mine !== seq.current) return;
      const endpoints = packageEndpoints(manifest);
      if (!endpoints.length) return setErrors([{ path: 'library.json', message: 'library.json 里没有 endpoints' }]);
      const src: Source = { type: 'package', manifest, files, endpoints, packageEndpoint: guessEndpoint(endpoints, endpoint) };
      setSource(src);
      await check(src, mode, applyTokens);
    } catch {
      if (mine === seq.current) setErrors([{ path: 'library.json', message: 'library.json 不是有效的 JSON' }]);
    }
  };

  const commit = async () => {
    if (!source || !report?.ok) return;
    setBusy(true);
    try {
      const res = await send(source, mode, applyTokens, false, report.draftToken);
      if (res.detail) onImported(res.detail, res.report);
    } catch (err) {
      const issues = uiLibraryIssues(err);
      setReport(null);
      setErrors(issues.length ? issues : [{ path: '', message: errorText(err, '导入失败') }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame title="导入界面库" onClose={onClose}>
      <div className="space-y-4 text-xs text-stone-700">
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={e => void pickJson(e.target.files?.[0])} />
          <input
            ref={folderRef}
            type="file"
            className="hidden"
            // Non-standard but supported by every current browser: pick a whole folder.
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={e => void pickFolder(e.target.files)}
          />
          <Button icon={FolderUp} onClick={() => folderRef.current?.click()}>
            选择库文件夹
          </Button>
          <Button icon={FileUp} variant="ghost" onClick={() => fileRef.current?.click()}>
            选择 JSON
          </Button>
          {label && <span className="text-stone-500 truncate max-w-[14rem]">{label}</span>}
        </div>

        {source?.type === 'package' && (
          <label className="block">
            <span className="block text-[11px] font-medium text-stone-500 mb-1">导入库里的哪一端</span>
            <select
              className="h-8 w-full rounded-lg border border-line bg-white px-2 text-xs"
              value={source.packageEndpoint}
              onChange={e => {
                const next: Source = { ...source, packageEndpoint: e.target.value };
                setSource(next);
                void check(next, mode, applyTokens);
              }}
            >
              {source.endpoints.map(ep => (
                <option key={ep.key} value={ep.key}>
                  {ep.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {hasLibrary && (
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-medium text-stone-500 mb-1">导入方式</legend>
            {(
              [
                ['merge', '按编号合并', '同编号覆盖，其余保留'],
                ['replace', '整库替换', '草稿完全以文件为准，文件里没有的会删掉']
              ] as const
            ).map(([value, text, hint]) => (
              <label key={value} className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="ui-import-mode"
                  className="mt-0.5"
                  checked={mode === value}
                  onChange={() => {
                    setMode(value);
                    void check(source, value, applyTokens);
                  }}
                />
                <span>
                  <span className="font-medium text-stone-800">{text}</span>
                  <span className="block text-stone-500">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={applyTokens}
            onChange={e => {
              setApplyTokens(e.target.checked);
              void check(source, mode, e.target.checked);
            }}
          />
          <span>
            同步更新本端基础色
            {applyTokens && <span className="block text-amber-700">会立即作用到本产品端所有原型，不经过发布</span>}
          </span>
        </label>

        {busy && <p className="text-stone-400">正在检查…</p>}

        {report && (
          <div className="rounded-lg border border-line bg-canvas px-3 py-2.5 space-y-1">
            <p className="font-medium text-stone-800">
              新增 {report.added.length} · 修改 {report.updated.length} · 删除 {report.removed.length} · 不变 {report.unchanged}
              {report.tokensChanged && ' · 基础色有变化'}
              {report.settingsChanged && ' · 公共样式、运行脚本或库规则有变化'}
            </p>
            {report.removed.length > 0 && <p className="text-rose-700">将删除：{report.removed.join('、')}</p>}
            {report.warnings.length > 0 && (
              <details className="text-amber-700">
                <summary className="cursor-pointer">{report.warnings.length} 条提醒（不影响导入）</summary>
                <ul className="mt-1 space-y-0.5 max-h-40 overflow-auto">
                  {report.warnings.map((w, i) => (
                    <li key={i}>
                      {w.path && <span className="font-mono">{w.path}：</span>}
                      {w.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {errors.length > 0 && (
          <ul className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 space-y-0.5 max-h-48 overflow-auto" role="alert">
            {errors.map((e, i) => (
              <li key={i}>
                {e.path && <span className="font-mono">{e.path}：</span>}
                {e.message}
              </li>
            ))}
          </ul>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={!report?.ok || busy} loading={busy && Boolean(report)} onClick={() => void commit()}>
            导入草稿
          </Button>
        </div>
      </div>
    </ModalFrame>
  );
}
