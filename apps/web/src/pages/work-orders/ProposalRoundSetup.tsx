import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';

export const proposalField = 'mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm';
export type ProposalInviteInput = { name: string; angle: string };
export type NewProposalRound = { question: string; invites: ProposalInviteInput[]; deadline?: string };

export function ProposalRoundSetup({
  initialQuestion,
  initialInvites,
  busy,
  onOpen,
  onCancel,
}: {
  initialQuestion: string;
  initialInvites?: ProposalInviteInput[];
  busy: boolean;
  onOpen: (round: NewProposalRound) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [question, setQuestion] = useState(initialQuestion);
  const [invites, setInvites] = useState<ProposalInviteInput[]>(
    initialInvites ?? [
      { name: '', angle: '' },
      { name: '', angle: '' },
    ],
  );
  const [deadline, setDeadline] = useState('');
  function edit(i: number, field: keyof ProposalInviteInput, value: string) {
    setInvites((prev) => prev.map((item, n) => (n === i ? { ...item, [field]: value } : item)));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    await onOpen({
      question: question.trim(),
      invites: invites.map((i) => ({ name: i.name.trim(), angle: i.angle.trim() })),
      ...(deadline ? { deadline: new Date(deadline).toISOString() } : {}),
    });
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block text-sm font-medium">
        共同问题
        <textarea
          className={proposalField}
          rows={3}
          value={question}
          required
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      <div className="space-y-3">
        {invites.map((invite, i) => (
          <fieldset className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-2" key={i}>
            <legend className="px-1 text-xs font-semibold">独立受邀人 {i + 1}</legend>
            <label className="text-xs">
              受邀人名称
              <input
                className={proposalField}
                required
                value={invite.name}
                onChange={(e) => edit(i, 'name', e.target.value)}
              />
            </label>
            <label className="text-xs">
              分析角度（选填）
              <input
                className={proposalField}
                value={invite.angle}
                onChange={(e) => edit(i, 'angle', e.target.value)}
                placeholder={i === 0 ? '例如，门店现场操作' : '例如，异常处理与核验'}
              />
            </label>
            {invites.length > 1 && (
              <button
                type="button"
                className="justify-self-start text-xs underline"
                onClick={() => setInvites((prev) => prev.filter((_, n) => n !== i))}
              >
                移除此邀请
              </button>
            )}
          </fieldset>
        ))}
      </div>
      <Button disabled={invites.length >= 40} onClick={() => setInvites((prev) => [...prev, { name: '', angle: '' }])}>
        添加受邀人
      </Button>
      <label className="block text-xs">
        交稿截止时间（选填，本地时间）
        <input
          className={proposalField}
          type="datetime-local"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        {onCancel && <Button onClick={onCancel}>取消改题</Button>}
        <Button
          type="submit"
          variant="primary"
          disabled={busy || !question.trim() || invites.some((i) => !i.name.trim())}
        >
          发起独立竞稿
        </Button>
      </div>
    </form>
  );
}
