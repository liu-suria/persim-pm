import { Layers, Save } from 'lucide-react';
import { useState } from 'react';
import type { EndpointItem } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { endpointKindLabel } from '../../lib/labels';
import { errorText } from '../../lib/error-text';

/**
 * Optional per-endpoint tech-stack notes handed to dev handoffs and Dev MCP. Drafts are kept while
 * the dialog is closed and reopened; a saved note becomes the new baseline for that endpoint.
 */
export function TechStackNotesDialog({ open, projectId, endpoints, editable, onClose, onSaved, onNotify }: {
  open: boolean;
  projectId: string;
  endpoints: EndpointItem[];
  editable: boolean;
  onClose: () => void;
  onSaved: (endpoint: EndpointItem) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [techStackDrafts, setTechStackDrafts] = useState<Record<string, string>>({});
  const [savingEndpointId, setSavingEndpointId] = useState<string | null>(null);

  const handleSaveEndpointTechStack = async (ep: EndpointItem) => {
    const nextVal = (techStackDrafts[ep.id] ?? '').trim();
    setSavingEndpointId(ep.id);
    try {
      const updated = await api.updateEndpoint(projectId, ep.id, { techStack: nextVal });
      onSaved(updated);
      setTechStackDrafts((prev) => ({ ...prev, [ep.id]: updated.techStack || '' }));
      onNotify(`已保存「${ep.name}」研发技术栈备注`, 'success');
    } catch (err) {
      onNotify(errorText(err, '保存技术栈备注失败'), 'error');
    } finally {
      setSavingEndpointId(null);
    }
  };

  if (!open || endpoints.length === 0) return null;
  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
        <div className="relative w-full max-w-2xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-brand" />
              <h3 className="text-sm font-bold text-stone-900">产品端技术栈备注（选填）</h3>
            </div>
            <Button size="xs" onClick={onClose}>关闭</Button>
          </div>
          <div className="p-5 space-y-2.5 max-h-[70vh] overflow-y-auto">
            <p className="text-xs text-stone-500">默认留空，仅透出给研发交接与 Dev MCP。</p>
            {endpoints.map((ep) => {
              const draft = techStackDrafts[ep.id] ?? (ep.techStack || '');
              const dirty = draft.trim() !== (ep.techStack || '').trim();
              const saving = savingEndpointId === ep.id;
              return (
                <div
                  key={ep.id}
                  className="rounded-xl border border-line bg-canvas/40 p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
                >
                  <div className="sm:w-44 shrink-0 min-w-0">
                    <div className="text-xs font-semibold text-stone-900 truncate">{ep.name}</div>
                    <div className="text-[10px] font-mono text-stone-400 truncate">
                      {ep.code} · {endpointKindLabel(ep.kind)}
                    </div>
                  </div>
                  <input
                    type="text"
                    readOnly={!editable}
                    value={draft}
                    onChange={(e) =>
                      setTechStackDrafts((prev) => ({ ...prev, [ep.id]: e.target.value }))
                    }
                    placeholder="留空即可；研发可按需备注框架/组件库（如：Vue 3 + Element Plus / Taro 4）"
                    className="flex-1 rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  />
                  {editable && <Button
                    variant="primary"
                    icon={Save}
                    loading={saving}
                    className="shrink-0"
                    disabled={saving || !dirty}
                    onClick={() => void handleSaveEndpointTechStack(ep)}
                  >
                    <span>保存</span>
                  </Button>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
  );
}
