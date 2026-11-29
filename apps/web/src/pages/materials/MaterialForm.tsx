import { useEffect, useState } from 'react';
import type { MaterialFormat, MaterialKind, MaterialPolicy } from '@persim/shared';
import { buttonClass, fieldClass, FileInput, kindNames, PolicyFields, useAction, write, type Choice } from './controls';
import { requestJson } from '../../lib/api/client';
import { confirmMessage } from '../../components/ui/feedback';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';

export function MaterialForm({
  base,
  choices,
  scoped,
  onCreated, onCancel
}: {
  base: string;
  choices: Choice[];
  scoped: boolean;
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(''),
    [origin, setOrigin] = useState(''),
    [period, setPeriod] = useState(''),
    [raw, setRaw] = useState('');
  const [kind, setKind] = useState<MaterialKind>('research'),
    [format, setFormat] = useState<MaterialFormat>('text'),
    [fileName, setFileName] = useState('');
  const [policies, setPolicies] = useState<Record<string, MaterialPolicy>>({});
  const [intakeId, setIntakeId] = useState(''),
    [feedback, setFeedback] = useState<{ id: string; source: string; quote: string; canArchive: boolean }[]>([]);
  const [fileError, setFileError] = useState(''),
    action = useAction();
  const feedbackItem = feedback.find(item => item.id === intakeId);
  const rights = policies[intakeId] ?? { visibility: 'private', requirementId: null, allowAi: false, allowAgent: false };
  const setRights = (next: MaterialPolicy) => setPolicies(prev => ({ ...prev, [intakeId]: next }));
  const dirty = Boolean(title || origin || period || raw || fileName || intakeId || kind !== 'research' ||
    format !== 'text' || Object.values(policies).some(r => r.visibility !== 'private' || r.requirementId || r.allowAi || r.allowAgent));
  useUnsavedChangesGuard('material-new', dirty, '收录项目资料');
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
      aria-busy={action.busy}
      className="space-y-3 rounded-xl border border-line bg-white p-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          const r = await write<{ id: string }>(base, {
            title,
            kind: feedbackItem ? 'feedback' : kind,
            origin: feedbackItem?.source ?? origin,
            period,
            raw: feedbackItem?.quote ?? raw,
            format: feedbackItem ? 'text' : format,
            fileName: feedbackItem ? '' : fileName,
            intakeId,
            ...rights
          });
          onCreated(r.id);
        });
      }}
    >
      <h2 className="text-lg font-semibold">收录资料</h2>
      <fieldset disabled={action.busy} className="min-w-0 space-y-3">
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
              value={feedbackItem ? 'feedback' : kind}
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
              value={feedbackItem?.source ?? origin}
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
              onChange={(e) => setIntakeId(e.target.value)}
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
            value={feedbackItem?.quote ?? raw}
            readOnly={!!intakeId}
            onChange={(e) => setRaw(e.target.value)}
          />
        </label>
        <PolicyFields value={rights} onChange={setRights} choices={choices} scoped={scoped} />
      </fieldset>
      {(action.message || fileError) && <p role="alert">{action.message || fileError}</p>}
      <button className={buttonClass} disabled={action.busy}>
        {action.busy ? '正在保存原件…' : '保存原件'}
      </button>
      <button type="button" className={buttonClass + ' ml-2'} disabled={action.busy} onClick={async () => {
        if (!dirty || await confirmMessage('放弃这份资料草稿？', { confirmLabel: '放弃草稿', cancelLabel: '继续填写', danger: true })) onCancel();
      }}>取消收录</button>
    </form>
  );
}
