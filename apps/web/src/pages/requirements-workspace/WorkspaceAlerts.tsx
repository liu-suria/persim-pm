import type { ReactNode } from 'react';
import type { RequirementsWorkspace } from './useRequirementsWorkspace';

/** Inline "read failed — retry" notice used by the list, requirement and page loaders. */
export function ReadFailure({ message, retry }: { message: ReactNode; retry: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      {message}{' '}
      <button className="underline" type="button" onClick={retry}>
        重新读取
      </button>
    </div>
  );
}

/** Shown when a save hit a 409: keeps the local input and lets the user rebase onto the latest draft. */
export function ConflictPanel({ ws }: { ws: RequirementsWorkspace }) {
  const { conflict, currentSelection, prdContent, pageHtml, prdNote, localEdits, setPrdDraft, setPageDraft, setConflict } = ws;
  return conflict && currentSelection.current[conflict.kind] === conflict.id ? (
      <section
        role="alert"
        className="my-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
      >
        <strong>草稿已被其他编辑者更新</strong>
        <p>你的输入已保留。对照最新稿合并内容后，再保存。</p>
        <details className="my-2">
          <summary>查看服务器最新稿</summary>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {conflict.latest.current?.content ?? '空稿'}
          </pre>
        </details>
        <button
          type="button"
          className="font-semibold underline"
          onClick={() => {
            const { kind, id, latest } = conflict;
            const text = kind === 'req' ? prdContent : pageHtml;
            localEdits.current.set(kind + ':' + id, {
              base: latest,
              text,
              note: kind === 'req' ? prdNote : ''
            });
            if (kind === 'req') setPrdDraft(latest);
            else setPageDraft(latest);
            setConflict(null);
          }}
        >
          保留我的输入，以所示最新稿为基线继续编辑
        </button>
      </section>
  ) : null;
}
