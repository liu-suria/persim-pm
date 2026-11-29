import { useContext, useEffect, useRef, useState } from 'react';
import { WorkbenchAccess } from '../../components/workbench-access';
import { AuditsTab } from './AuditsTab';

export function ObjectAudit({
  projectId,
  entityType,
  entityId,
}: {
  projectId: string;
  entityType: string;
  entityId: string;
}) {
  const role = useContext(WorkbenchAccess);
  const [open, setOpen] = useState(false);
  if (role !== 'admin' && role !== 'local') return null;
  return (
    <>
      <button
        type="button"
        className="rounded px-2 py-1 text-xs text-brand-ink underline"
        onClick={() => setOpen(true)}
      >
        查看对象审计
      </button>
      {open && (
        <AuditDialog
          key={projectId + entityType + entityId}
          object={{ projectId, entityType, entityId }}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
function AuditDialog({
  object,
  close,
}: {
  object: { projectId: string; entityType: string; entityId: string };
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label="对象审计"
      onCancel={close}
      className="m-auto max-h-[80dvh] w-[min(92vw,48rem)] overflow-y-auto rounded-xl bg-white p-5 backdrop:bg-black/35"
    >
      <button type="button" onClick={close} className="mb-3 rounded border px-3 py-1 text-sm">
        关闭审计
      </button>
      <AuditsTab object={object} />
    </dialog>
  );
}
