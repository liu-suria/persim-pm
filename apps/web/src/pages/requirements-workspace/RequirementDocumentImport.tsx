import { useEffect, useRef, useState } from 'react';
import type {
  EndpointItem,
  RequirementDocumentInput,
  RequirementDocumentPreview,
  RequirementDocumentResult,
  RequirementDocumentSection,
} from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { requestJson } from '../../lib/api/client';

export function RequirementDocumentImport({
  projectId,
  endpoints,
  initialEndpoint,
  onClose,
  onImported,
}: {
  projectId: string;
  endpoints: EndpointItem[];
  initialEndpoint?: string;
  onClose: () => void;
  onImported: (count: number, firstId: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [filename, setFilename] = useState('');
  const [content, setContent] = useState('');
  const [endpointId, setEndpoint] = useState(initialEndpoint ?? '');
  const [sections, setSections] = useState<RequirementDocumentSection[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string | null>(null);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/requirements/import-document';
  useUnsavedChangesGuard('requirement-import-' + projectId, !!content, '待导入文档');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function edit() {
    setSections([]);
    setSelected([]);
    setError('');
    requestId.current = null;
  }
  async function dismiss() {
    if (busy) return;
    if (content) setDiscard(true);
    else onClose();
  }
  async function readFile(file?: File) {
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name) || file.size > 1024 * 1024) {
      setError('请选择 1 MiB 以内的 Markdown 或 TXT 文件。');
      return;
    }
    setBusy(true);
    try {
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      edit();
      setFilename(file.name);
      setContent(value);
    } catch {
      setError('文件读取失败，请选择 UTF-8 编码的文本，或直接粘贴正文。');
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    const body = { filename, content, endpointId: endpointId || null } satisfies RequirementDocumentInput;
    try {
      if (!sections.length) {
        const result = await requestJson<RequirementDocumentPreview>(url, {
          method: 'POST',
          body: JSON.stringify({ ...body, preview: true }),
        });
        setSections(result.sections);
        setSelected(result.sections.map((section) => section.index));
      } else {
        requestId.current ??= Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
          n.toString(16).padStart(8, '0'),
        ).join('');
        const result = await requestJson<RequirementDocumentResult>(url, {
          method: 'POST',
          body: JSON.stringify({ ...body, selectedSections: selected, requestId: requestId.current }),
        });
        onImported(result.importedCount, result.requirements[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败，已保留本次内容，可再次尝试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="doc-import-title"
      onCancel={(event) => {
        event.preventDefault();
        void dismiss();
      }}
      className="m-auto w-[min(34rem,94vw)] max-h-[85dvh] overflow-auto rounded-2xl bg-white p-5 text-stone-800 shadow-xl backdrop:bg-black/30"
    >
      <h2 id="doc-import-title" className="mb-3 text-lg font-bold">
        从文档导入需求
      </h2>
      {discard ? (
        <div className="space-y-3" role="alert">
          <p>放弃这次文档导入？已选段落将被清空。</p>
          <div className="flex justify-end gap-2">
            <Button variant="danger" onClick={onClose}>
              放弃导入
            </Button>
            <Button onClick={() => setDiscard(false)}>继续编辑</Button>
          </div>
        </div>
      ) : (
        <>
          <fieldset disabled={busy} className="space-y-3 text-sm">
            {sections.length ? (
              <div>
                <p className="mb-2">共拆分为 {sections.length} 条，选择要导入的需求。</p>
                {sections.map((section) => (
                  <label key={section.index} className="flex items-start gap-2 border-b border-stone-100 py-2">
                    <input
                      type="checkbox"
                      checked={selected.includes(section.index)}
                      onChange={(event) => {
                        requestId.current = null;
                        setSelected(
                          event.target.checked
                            ? [...selected, section.index]
                            : selected.filter((index) => index !== section.index),
                        );
                      }}
                    />
                    <span className="min-w-0 break-words">
                      <strong>{section.title}</strong>
                      {section.summary && <small className="block text-stone-500">{section.summary}</small>}
                    </span>
                  </label>
                ))}
                <Button size="xs" variant="ghost" onClick={edit}>
                  返回编辑正文
                </Button>
              </div>
            ) : (
              <>
                <label className="block">
                  选择 Markdown 或 TXT 文件（最多 1 MiB）
                  <input
                    type="file"
                    accept=".md,.markdown,.txt"
                    onChange={(event) => void readFile(event.target.files?.[0])}
                    className="block w-full py-2"
                  />
                </label>
                <label className="block">
                  文档正文
                  <textarea
                    rows={8}
                    value={content}
                    onChange={(event) => {
                      edit();
                      setContent(event.target.value);
                    }}
                    className="mt-1 w-full rounded-lg border border-line bg-canvas p-2"
                    placeholder="粘贴正文，使用一至三级 Markdown 标题拆分需求"
                  />
                </label>
                {endpoints.length > 0 && (
                  <label className="block">
                    所属产品端
                    <select
                      value={endpointId}
                      onChange={(event) => setEndpoint(event.target.value)}
                      className="ml-2 rounded-md border border-line bg-white p-1"
                    >
                      <option value="">暂不指定</option>
                      {endpoints.map((endpoint) => (
                        <option key={endpoint.id} value={endpoint.id}>
                          {endpoint.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="mt-2 text-sm text-rose-700">
              {error}
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button disabled={busy} onClick={() => void dismiss()}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={busy || !content.trim() || (!!sections.length && !selected.length)}
              onClick={() => void submit()}
            >
              {sections.length ? '导入 ' + selected.length + ' 条需求' : '预览拆分结果'}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
