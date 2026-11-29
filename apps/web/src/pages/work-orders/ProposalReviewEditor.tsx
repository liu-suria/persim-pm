import { useEffect, useState } from 'react';
import type { ProposalReviewView } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { proposalField } from './ProposalRoundSetup';

export type SourceCard = {
  label: string;
  topic: string;
  condition: string;
  proposal: string;
  basis: string;
  acceptance: string;
  assumption: boolean;
};
type Item = ProposalReviewView['items'][number];
type Ref = Item['sources'][number];
export const sourceKey = (ref: Ref) => ref.submissionId + '#' + ref.pointIndex;
const categories = { common: '共同判断', complement: '相互补充', conflict: '明确争点', assumption: '待验证假设' };
const fields = {
  goal: '目标',
  understanding: '业务理解',
  inScope: '范围内',
  outOfScope: '范围外',
  deliverables: '交付物',
  acceptance: '验收条件',
  openQuestions: '待澄清问题',
};
type Command = 'save' | 'analyze' | 'sign';
export function ProposalReviewEditor({
  view,
  cards,
  busy,
  locked,
  send,
  onChallenge,
  returnToRequirement,
  onSigned,
}: {
  view: ProposalReviewView;
  cards: Map<string, SourceCard>;
  busy: boolean;
  locked: boolean;
  send: (action: Command, items: Item[], confirmation?: string) => Promise<boolean>;
  onChallenge: (text: string) => void;
  returnToRequirement: boolean;
  onSigned: () => void;
}) {
  const [items, setItems] = useState<Item[]>(view.items);
  const [confirm, setConfirm] = useState('');
  const [merge, setMerge] = useState<Record<number, string>>({});
  const [changed, setChanged] = useState(false);
  const [amending, setAmending] = useState<Record<number, boolean>>({});
  useEffect(() => {
    setItems(view.items);
    setMerge({});
    setChanged(false);
    setAmending({});
    setConfirm('');
  }, [view]);
  const readonly = locked || !!view.signedBrief;
  function update(index: number, patch: Partial<Item>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setChanged(true);
  }
  function mergeRows(index: number, other: number) {
    const current = items[index],
      second = items[other];
    if (!second || index === other) return;
    const refs = new Map([...current.sources, ...second.sources].map((s) => [sourceKey(s), s]));
    setItems((prev) =>
      prev.flatMap((item, i) => (i === other ? [] : i === index ? [{ ...item, sources: [...refs.values()] }] : [item])),
    );
    setMerge({});
    setChanged(true);
  }
  function originals(sources: Ref[]) {
    return (
      <div className="space-y-2">
        {sources.map((ref) => {
          const card = cards.get(sourceKey(ref));
          return (
            <details key={sourceKey(ref)} className="rounded border border-line bg-canvas p-2">
              <summary className="cursor-pointer text-xs font-medium">
                {card?.label ?? ref.submissionId} · 原稿第 {ref.pointIndex + 1} 点
              </summary>
              {card && (
                <dl className="mt-2 space-y-1 whitespace-pre-wrap text-xs">
                  {[
                    ['议题', card.topic],
                    ['条件', card.condition],
                    ['建议', card.proposal],
                    ['依据', card.basis],
                    ['验收', card.acceptance],
                  ].map(
                    ([name, v]) =>
                      v && (
                        <div key={name}>
                          <dt className="inline font-semibold">{name}　</dt>
                          <dd className="inline">{v}</dd>
                        </div>
                      ),
                  )}
                  {card.assumption && <p>作者标注为待验证假设</p>}
                </dl>
              )}
            </details>
          );
        })}
      </div>
    );
  }
  const ready =
    items.some((i) => i.disposition === 'adopt') &&
    items.every((i) => i.disposition !== 'pending' && i.text.trim() && i.reason.trim());
  return (
    <section aria-label="差异对照与签发" className="space-y-3">
      <h3 className="font-semibold">差异对照与签发</h3>
      {!items.length && <p className="text-sm">收到原稿后可逐项核对。</p>}
      {items.length > 0 && (
        <details className="rounded border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium">按议题并排核对原稿</summary>
          {[
            ...new Set(
              items
                .flatMap((item) => item.sources.map((ref) => cards.get(sourceKey(ref))?.topic))
                .filter((topic): topic is string => Boolean(topic)),
            ),
          ].map((topic) => (
            <div key={topic} className="mt-3">
              <h4 className="font-semibold">{topic}</h4>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {[
                  ...new Map(
                    items.flatMap((item) =>
                      item.sources
                        .filter((ref) => cards.get(sourceKey(ref))?.topic === topic)
                        .map((ref) => [sourceKey(ref), ref] as const),
                    ),
                  ).values(),
                ].map((ref) => {
                  const card = cards.get(sourceKey(ref))!;
                  return (
                    <div key={sourceKey(ref)} className="rounded bg-canvas p-2 text-xs">
                      <strong>
                        {card.label} · 第 {ref.pointIndex + 1} 点
                      </strong>
                      <p>条件　{card.condition}</p>
                      <p>建议　{card.proposal}</p>
                      <p>依据　{card.basis}</p>
                      <p>验收　{card.acceptance}</p>
                      {card.assumption && <p>待验证假设</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </details>
      )}
      {!readonly && items.length > 0 && (
        <Button disabled={busy || changed} onClick={() => void send('analyze', items)}>
          AI 辅助对照
        </Button>
      )}
      {view.analysis && (
        <details className="rounded-lg border border-line p-3">
          <summary>查看 AI 对照 · {view.analysis.model}</summary>
          {view.analysis.groups.map((group, i) => (
            <div key={i} className="mt-3 space-y-1 text-sm">
              <strong>{categories[group.classification]}</strong> · {group.summary}
              {originals(group.sources)}
            </div>
          ))}
        </details>
      )}
      {items.map((item, i) => (
        <fieldset key={i} className="space-y-2 rounded-lg border border-line p-3" disabled={busy || readonly}>
          <legend className="px-1 text-sm font-semibold">核对条目 {i + 1}</legend>
          {originals(item.sources)}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs">
              差异类型
              <select
                className={proposalField}
                value={item.classification}
                onChange={(e) => update(i, { classification: e.target.value as Item['classification'] })}
              >
                {Object.entries(categories).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              写入范围字段
              <select
                className={proposalField}
                value={item.field}
                onChange={(e) => update(i, { field: e.target.value as Item['field'] })}
              >
                {Object.entries(fields).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-xs">
            处理决定
            <select
              className={proposalField}
              value={
                item.disposition === 'adopt' &&
                (amending[i] || item.text !== cards.get(sourceKey(item.sources[0]))?.proposal)
                  ? 'edit'
                  : item.disposition
              }
              onChange={(e) => {
                const v = e.target.value;
                setAmending((prev) => ({ ...prev, [i]: v === 'edit' }));
                update(i, {
                  disposition: v === 'edit' ? 'adopt' : (v as Item['disposition']),
                  ...(v === 'adopt' ? { text: cards.get(sourceKey(item.sources[0]))?.proposal ?? item.text } : {}),
                });
              }}
            >
              <option value="pending">待处理</option>
              <option value="adopt">保留原建议</option>
              <option value="edit">修改后采用</option>
              <option value="defer">暂缓</option>
              <option value="reject">拒绝</option>
            </select>
          </label>
          <label className="block text-xs">
            核定文字
            <textarea className={proposalField} value={item.text} onChange={(e) => update(i, { text: e.target.value })} />
          </label>
          <label className="block text-xs">
            处理理由
            <textarea
              className={proposalField}
              value={item.reason}
              onChange={(e) => update(i, { reason: e.target.value })}
            />
          </label>
          {!readonly && (
            <div className="flex flex-wrap items-end gap-2">
              {items.length > 1 && (
                <>
                  <label className="text-xs">
                    合并来源
                    <select
                      className={proposalField}
                      value={merge[i] ?? ''}
                      onChange={(e) => setMerge((prev) => ({ ...prev, [i]: e.target.value }))}
                    >
                      <option value="">选择另一条</option>
                      {items.map(
                        (_, j) =>
                          i !== j && (
                            <option key={j} value={j}>
                              核对条目 {j + 1}
                            </option>
                          ),
                      )}
                    </select>
                  </label>
                  <Button size="xs" disabled={!merge[i]} onClick={() => mergeRows(i, Number(merge[i]))}>
                    合并到本条
                  </Button>
                </>
              )}
              <Button size="xs" disabled={changed} onClick={() => onChallenge(item.text)}>
                围绕此条补邀复核
              </Button>
            </div>
          )}
        </fieldset>
      ))}
      {items.length > 0 && (
        <details className="rounded border border-line p-3" open>
          <summary>已保存的签发范围预览</summary>
          {Object.entries(fields).map(([key, label]) => {
            const v = view.mergedScope[key as Item['field']];
            return v?.length ? (
              <p className="mt-1 whitespace-pre-wrap text-sm" key={key}>
                <strong>{label}</strong>　{Array.isArray(v) ? v.join('\n') : v}
              </p>
            ) : null;
          })}
          {changed && <p className="text-xs">保存逐项处理后刷新预览。</p>}
        </details>
      )}
      {view.signedBrief && (
        <p className="text-sm font-medium">
          已签发简报 v{view.signedBrief.number} · {view.signedBrief.actor} · {view.signedBrief.at}
        </p>
      )}
      {!readonly && items.length > 0 && (
        <div className="space-y-3">
          <Button disabled={busy || !changed} onClick={() => void send('save', items)}>
            保存逐项处理
          </Button>
          <label className="block text-xs">
            负责人签发确认
            <textarea
              className={proposalField}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="核对将写入同一需求的范围与验收条件后填写确认意见"
            />
          </label>
          <Button
            variant="primary"
            disabled={busy || changed || !ready || !confirm.trim()}
            onClick={async () => {
              if (await send('sign', items, confirm.trim())) onSigned();
            }}
          >
            {returnToRequirement ? '签发并返回需求' : '签发并返回协作单'}
          </Button>
        </div>
      )}
    </section>
  );
}
