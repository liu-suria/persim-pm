import { useEffect, useState } from 'react';
import type { MaterialFormat, MaterialKind, MaterialPolicy } from '@persim/shared';
import { buttonClass, fieldClass, FileInput, kindNames, PolicyFields, useAction, write, type Choice } from './controls';
import { requestJson } from '../../lib/api/client';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';

export function MaterialForm({
  base,
  choices,
  scoped,
  onCreated
}: {
  base: string;
  choices: Choice[];
  scoped: boolean;
  onCreated: (id: string) => void;
}) {
  const [title, setTitle] = useState(''),
    [origin, setOrigin] = useState(''),
    [period, setPeriod] = useState(''),
    [raw, setRaw] = useState('');
  const [kind, setKind] = useState<MaterialKind>('research'),
    [format, setFormat] = useState<MaterialFormat>('text'),
    [fileName, setFileName] = useState('');
  const [rights, setRights] = useState<MaterialPolicy>({
    visibility: 'private',
    requirementId: null,
    allowAi: false,
    allowAgent: false
  });
  const [intakeId, setIntakeId] = useState(''),
    [feedback, setFeedback] = useState<{ id: string; source: string; quote: string; canArchive: boolean }[]>([]);
  const [fileError, setFileError] = useState(''),
    action = useAction();
  useUnsavedChangesGuard('material-new', !!(raw || title), '收录项目资料');
  useEffect(() => {
    const c = new AbortController();
    requestJson<{ items: typeof feedback }>(base.replace(/\/materials$/, '/intake'), { signal: c.signal })
      .then((r) => setFeedback(r.items.filter((i) => i.canArchive)))
      .catch(() => {});
    return () => c.abort();
  }, [base]);
  return (
    <form
      aria-label="收录项目资料"
      className="space-y-3 rounded-xl border border-line bg-white p-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          const r = await write<{ id: string }>(base, {
            title,
            kind,
            origin,
            period,
            raw,
            format,
            fileName,
            intakeId,
            ...rights
          });
          onCreated(r.id);
        });
      }}
    >
      <h2 className="text-lg font-semibold">收录资料</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          资料标题
          <input
            required
            maxLength={200}
            className={fieldClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          资料类别
          <select
            className={fieldClass}
            value={kind}
            disabled={!!intakeId}
            onChange={(e) => setKind(e.target.value as MaterialKind)}
          >
            {Object.entries(kindNames).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          来源或提供人
          <input
            className={fieldClass}
            value={origin}
            disabled={!!intakeId}
            onChange={(e) => setOrigin(e.target.value)}
          />
        </label>
        <label>
          资料所属期间
          <input
            className={fieldClass}
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="如 11 月第 2 周"
          />
        </label>
      </div>
      {feedback.length > 0 && (
        <label className="block">
          引用已收集的客户原话
          <select
            className={fieldClass}
            value={intakeId}
            onChange={(e) => {
              setIntakeId(e.target.value);
              const f = feedback.find((i) => i.id === e.target.value);
              if (f) {
                setKind('feedback');
                setRaw(f.quote);
                setOrigin(f.source);
                setFormat('text');
                setFileName('');
              }
            }}
          >
            <option value="">自行提交资料</option>
            {feedback.map((i) => (
              <option key={i.id} value={i.id}>
                {i.source} · {i.quote.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!intakeId && (
        <>
          <FileInput
            onError={setFileError}
            onRead={(r, f, n) => {
              setRaw(r);
              setFormat(f);
              setFileName(n);
              setFileError('');
              if (!title) setTitle(n);
            }}
          />
          <label className="block">
            原文格式
            <select className={fieldClass} value={format} onChange={(e) => setFormat(e.target.value as MaterialFormat)}>
              <option value="text">文本</option>
              <option value="markdown">Markdown</option>
              <option value="csv">CSV</option>
            </select>
          </label>
        </>
      )}
      <label className="block">
        原始资料
        <textarea
          required
          className={fieldClass}
          rows={6}
          value={raw}
          readOnly={!!intakeId}
          onChange={(e) => setRaw(e.target.value)}
        />
      </label>
      <PolicyFields value={rights} onChange={setRights} choices={choices} scoped={scoped} />
      {(action.message || fileError) && <p role="alert">{action.message || fileError}</p>}
      <button className={buttonClass} disabled={action.busy}>
        保存原件
      </button>
    </form>
  );
}
