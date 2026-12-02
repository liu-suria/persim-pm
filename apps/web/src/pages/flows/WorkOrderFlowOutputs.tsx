import { useEffect, useRef, useState } from 'react';
import type { WorkOrderOutputRecord } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

export function WorkOrderFlowOutputs({
  projectId,
  outputs: boards,
  onOpen,
}: {
  projectId: string;
  outputs: WorkOrderOutputRecord[];
  onOpen?: (requirementId: string, pageId?: string, flowId?: string) => void;
}) {
  const read = useRef<AbortController | null>(null);
  useEffect(() => () => read.current?.abort(), []);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState('');
  async function open(output: WorkOrderOutputRecord) {
    if (!onOpen || loading) return;
    read.current?.abort();
    const active = new AbortController();
    read.current = active;
    setLoading(output.id);
    setError('');
    try {
      let requirementId = output.requirementId;
      if (!requirementId) {
        const { flows } = await requestJson<{ flows: { id: string; requirementId: string }[] }>(
          '/api/projects/' + encodeURIComponent(projectId) + '/flows',
          { signal: active.signal },
        );
        requirementId = flows.find((flow) => flow.id === output.id)?.requirementId;
      }
      if (!requirementId) throw new Error('该画板已删除或不在当前可见范围。');
      if (!active.signal.aborted) onOpen(requirementId, undefined, output.id);
    } catch (err) {
      setError(errorText(err, '打开画板失败，可重试'));
    } finally {
      setLoading('');
    }
  }
  if (!boards.length) return null;
  return (
    <section aria-label="需求流程画板产物" className="mb-3 space-y-2">
      <h3 className="text-xs font-bold">需求流程画板</h3>
      {boards.map((board) => (
        <Button
          key={board.id}
          size="xs"
          loading={loading === board.id}
          disabled={!onOpen || !!loading}
          onClick={() => void open(board)}
        >
          {board.title || board.code || '查看画板'}
        </Button>
      ))}
      {error && (
        <p role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
