import { useState } from 'react';
import { MEETING_ITEM_LABELS } from '@persim/shared';
import type { MaterialFinding, MaterialFormat, MaterialKind, MaterialPolicy } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { errorText } from '../../lib/error-text';
export const kindNames: Record<MaterialKind, string> = {
  operations: '运营数据',
  strategy: '战略与会议纪要',
  feedback: '客户反馈',
  research: '研究材料'
};
export const stateNames: Record<MaterialFinding['status'], string> = {
  draft: '待核对',
  confirmed: '已确认',
  superseded: '已替代',
  rejected: '已退回'
};
export const fieldClass = 'block w-full mt-1 rounded-lg border border-line px-3 py-2 bg-white';
export const buttonClass =
  'rounded-lg border border-line bg-white px-3 py-2 text-xs font-semibold hover:bg-canvas disabled:opacity-50';
export interface Choice {
  id: string;
  title: string;
}
export function write<T>(url: string, payload: unknown, method = 'POST') {
  return requestJson<T>(url, { method, body: JSON.stringify(payload) });
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  return {
    busy,
    message,
    run: async (fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      setMessage('');
      try {
        await fn();
      } catch (e) {
        setMessage(errorText(e, String(e)));
      } finally {
        setBusy(false);
      }
    }
  };
}
export function PolicyFields({
  value,
  onChange,
  choices,
  scoped
}: {
  value: MaterialPolicy;
  onChange: (p: MaterialPolicy) => void;
  choices: Choice[];
  scoped: boolean;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">阅读与外发授权</legend>
      <label className="block">
        原件可见范围
        <select
          className={fieldClass}
          value={value.visibility}
          onChange={(e) => {
            const visibility = e.target.value as MaterialPolicy['visibility'];
            onChange({
              ...value,
              visibility,
              allowAgent: visibility !== 'private' && value.allowAgent,
              requirementId: visibility === 'project' ? null : value.requirementId
            });
          }}
        >
          <option value="private">仅提交者</option>
          {!scoped && <option value="project">整个项目</option>}
          <option value="requirement">指定需求</option>
        </select>
      </label>
      {(scoped || value.visibility === 'requirement') && (
        <label className="block">
          关联需求
          <select
            required
            className={fieldClass}
            value={value.requirementId ?? ''}
            onChange={(e) => onChange({ ...value, requirementId: e.target.value || null })}
          >
            <option value="">请选择需求</option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block">
        <input
          type="checkbox"
          checked={value.allowAi}
          onChange={(e) => onChange({ ...value, allowAi: e.target.checked })}
        />{' '}
        允许将此来源各版本的原文分段发送给项目配置的 AI
      </label>
      <label className="block">
        <input
          type="checkbox"
          disabled={value.visibility === 'private'}
          checked={value.allowAgent}
          onChange={(e) => onChange({ ...value, allowAgent: e.target.checked })}
        />{' '}
        允许 Agent 和外发简报读取已确认结论、出处与引文
      </label>
    </fieldset>
  );
}
export function FileInput({
  onRead,
  onError
}: {
  onRead: (raw: string, format: MaterialFormat, name: string) => void;
  onError: (error: string) => void;
}) {
  return (
    <label className="block">
      上传 UTF-8 文件（最多 512 KiB）
      <input
        className={fieldClass}
        type="file"
        accept=".md,.markdown,.txt,.csv"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            if (file.size > 512 * 1024) throw new Error('文件超过 512 KiB，请先分卷');
            const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
            onRead(
              raw,
              /\.csv$/i.test(file.name) ? 'csv' : /\.(md|markdown)$/i.test(file.name) ? 'markdown' : 'text',
              file.name
            );
          } catch (err) {
            onError(errorText(err, '文件读取失败'));
          }
        }}
      />
    </label>
  );
}
export function Citation({ item }: { item: MaterialFinding }) {
  return (
    <article className="space-y-1 rounded-lg border border-line bg-white p-3">
      <strong>{item.statement}</strong>
      {item.classification && (
        <p>
          {item.classification === 'decision'
            ? `已拍板 · ${item.decisionMaker} · ${item.effectiveOn} 生效`
            : MEETING_ITEM_LABELS[item.classification]}
        </p>
      )}
      <p className="text-xs text-stone-600">
        {item.title} v{item.version} · {item.locator} · {item.origin} {item.period}
      </p>
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-brand-border pl-2">
        {item.quote}
      </blockquote>
      <p className="text-xs">
        {item.scope} · {stateNames[item.status]}
        {item.reviewedBy && ' · ' + item.reviewedBy}
      </p>
    </article>
  );
}
