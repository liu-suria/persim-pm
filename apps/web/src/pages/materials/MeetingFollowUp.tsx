import { useState } from 'react';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { buttonClass, fieldClass, useAction, write } from './controls';

export function MeetingFollowUp({
  projectId,
  findingId,
  refresh
}: {
  projectId: string;
  findingId: string;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false),
    [goal, setGoal] = useState(''),
    [assignee, setAssignee] = useState('');
  const action = useAction();
  useUnsavedChangesGuard('meeting-followup-' + findingId, open && !!(goal || assignee), '待保存的纪要跟进单');
  if (!open)
    return (
      <button className={buttonClass} onClick={() => setOpen(true)}>
        转为协作单
      </button>
    );
  return (
    <form
      aria-label="委派纪要待办"
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          await write('/api/projects/' + encodeURIComponent(projectId) + '/work-orders', {
            materialActionId: findingId,
            goal,
            assignee
          });
          setGoal('');
          setAssignee('');
          setOpen(false);
          refresh();
        });
      }}
    >
      <p>协作单读者可以看到目标和跟进人。填写项目成员的用户名可关联账号，其他姓名可作为联系人登记。纪要引文沿用原资料授权。</p>
      <label className="block">
        协作单目标（有约定日期时一并填写）
        <textarea
          className={fieldClass}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          required
          maxLength={1000}
        />
      </label>
      <label className="block">
        跟进人
        <input
          className={fieldClass}
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
          required
          maxLength={120}
        />
      </label>
      <button className={buttonClass} disabled={action.busy || !goal.trim() || !assignee.trim()}>
        确认创建
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={action.busy}
        onClick={() => {
          setGoal('');
          setAssignee('');
          setOpen(false);
        }}
      >
        取消
      </button>
      {action.message && <p role="alert">{action.message}</p>}
    </form>
  );
}
