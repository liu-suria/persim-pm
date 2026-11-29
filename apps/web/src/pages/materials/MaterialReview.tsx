import { useContext, useEffect, useRef, useState } from 'react';
import { materialNumbers, MEETING_ITEM_LABELS } from '@persim/shared';
import type {
  MaterialDetail,
  MaterialFinding,
  MaterialOrderLink,
  MaterialFormat,
  MaterialPolicy
} from '@persim/shared';
import { useLinkedItemFocus } from '../../lib/focus-linked-item';
import { ApiError } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { DetailDrafts, mayLeaveDetail, useDetailDraft } from './detail-drafts';
import { MeetingFollowUp } from './MeetingFollowUp';
import { buttonClass, Citation, fieldClass, FileInput, PolicyFields, useAction, write, type Choice } from './controls';

function ReviewFinding({
  item,
  base,
  canConfirm,
  refresh,
  previous,
  projectId,
  followUp, targeted
}: {
  item: MaterialFinding;
  base: string;
  canConfirm: boolean;
  refresh: () => void;
  previous: MaterialFinding[];
  projectId: string;
  followUp?: MaterialOrderLink; targeted?: boolean;
}) {
  const focus = useLinkedItemFocus();
  const action = useAction(),
    [supersedes, setSupersedes] = useState(''),
    [checkedNumbers, setChecked] = useState(false);
  const [classification, setClassification] = useState<string>(item.suggestedClassification ?? 'proposal'),
    [decisionMaker, setMaker] = useState(''),
    [effectiveOn, setEffective] = useState('');
  useDetailDraft('候选核对', item.status === 'draft' && Boolean(supersedes || checkedNumbers || decisionMaker ||
    effectiveOn || classification !== (item.suggestedClassification ?? 'proposal')), 'review-' + item.id);
  const numeric =
    item.kind === 'operations' &&
    item.method === 'ai' &&
    materialNumbers(item.statement + '\n' + item.scope).length > 0;
  const decide = (choice: string) =>
    action.run(async () => {
      await write(base + '/review/' + item.id, {
        action: choice,
        supersedes: choice === 'confirm' ? supersedes : '',
        checkedNumbers,
        classification,
        decisionMaker,
        effectiveOn
      });
      refresh();
    });
  return (
    <div ref={targeted ? focus : undefined} tabIndex={targeted ? -1 : undefined} className="space-y-2" role="group" aria-label={item.statement}>
      <Citation item={item} />
      {item.status === 'draft' && canConfirm && (
        <div className="space-y-2 rounded-lg bg-canvas p-2">
          {previous.length > 0 && (
            <label>
              本结论替代
              <select className={fieldClass} value={supersedes} onChange={(e) => setSupersedes(e.target.value)}>
                <option value="">保留既有结论</option>
                {previous.map((i) => (
                  <option key={i.id} value={i.id}>
                    v{i.version} · {i.statement}
                  </option>
                ))}
              </select>
            </label>
          )}
          {item.kind === 'strategy' && (
            <div className="space-y-2">
              <label>
                纪要事项性质
                <select
                  className={fieldClass}
                  value={classification}
                  onChange={(e) => setClassification(e.target.value)}
                >
                  {Object.entries(MEETING_ITEM_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {classification === 'decision' && (
                <>
                  <label>
                    决策人
                    <input className={fieldClass} value={decisionMaker} onChange={(e) => setMaker(e.target.value)} />
                  </label>
                  <label>
                    生效日期
                    <input
                      className={fieldClass}
                      type="date"
                      value={effectiveOn}
                      onChange={(e) => setEffective(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
          )}
          {numeric && (
            <label className="block">
              <input type="checkbox" checked={checkedNumbers} onChange={(e) => setChecked(e.target.checked)} />{' '}
              我已对照原始行列复核数值、分母和适用范围
            </label>
          )}
          <button
            className={buttonClass}
            disabled={action.busy || (numeric && !checkedNumbers)}
            onClick={() => void decide('confirm')}
          >
            {item.kind === 'strategy' ? '确认记录' : '确认采用'}
          </button>{' '}
          <button className={buttonClass} disabled={action.busy} onClick={() => void decide('reject')}>
            退回候选
          </button>
        </div>
      )}
      {item.classification === 'action' && item.status === 'confirmed' && canConfirm && !followUp && (
        <MeetingFollowUp projectId={projectId} findingId={item.id} statement={item.statement} refresh={refresh} />
      )}
      {followUp && (
        <p>
          跟进单 ·{' '}
          <a
            className="underline"
            href={'?' + new URLSearchParams({ project: projectId, tab: 'work-orders', wo: followUp.id })}
          >
            {followUp.title}
          </a>{' '}
          · {followUp.assignee}（{followUp.memberBound ? '已关联项目成员' : '仅登记联系人'}） · {followUp.statusLabel}
        </p>
      )}
      {action.message && <p role="alert">{action.message}</p>}
    </div>
  );
}
function CandidateForm({ m, endpoint, refresh }: { m: MaterialDetail; endpoint: string; refresh: () => void }) {
  const action = useAction(),
    [index, setIndex] = useState(0),
    [statement, setStatement] = useState(''),
    [scope, setScope] = useState(''),
    [quote, setQuote] = useState('');
  const [events, setEvents] = useState(''),
    [total, setTotal] = useState('');
  const fragment = m.fragments[index],
    csv = m.version.format === 'csv';
  const columns: string[] = csv && index > 0 ? Object.keys(JSON.parse(fragment.text)) : [];
  useDetailDraft('手工候选', Boolean(statement || scope || quote || index || events || total));
  const submit = (ratio: boolean) =>
    action.run(async () => {
      await write(
        endpoint + (ratio ? '/ratio' : '/candidates'),
        ratio ? { events, total, record: index + 1, scope } : { statement, scope, quote, locator: fragment.locator }
      );
      setStatement('');
      setQuote('');
      setScope('');
      setIndex(0); setEvents(''); setTotal('');
      refresh();
    });
  return (
    <details className="space-y-2">
      <summary className="cursor-pointer font-semibold">手工整理或计算候选</summary>
      <label className="block">
        引用位置
        <select
          className={fieldClass}
          value={index}
          onChange={(e) => {
            setIndex(Number(e.target.value));
            setQuote('');
          }}
        >
          {m.fragments.map((f, i) => (
            <option key={f.locator} value={i}>
              {f.locator} · {f.text.slice(0, 48)}
            </option>
          ))}
        </select>
      </label>
      <blockquote className="whitespace-pre-wrap break-words rounded-lg bg-canvas p-2">{fragment.text}</blockquote>
      <label className="block">
        适用范围或待核实问题
        <input className={fieldClass} maxLength={600} value={scope} onChange={(e) => setScope(e.target.value)} />
      </label>
      {columns.length > 1 && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {[
              ['分子列', events, setEvents],
              ['分母列', total, setTotal]
            ].map(([label, value, change]) => (
              <label key={String(label)}>
                {String(label)}
                <select
                  className={fieldClass}
                  value={String(value)}
                  onChange={(e) => (change as (v: string) => void)(e.target.value)}
                >
                  <option value="">请选择</option>
                  {columns.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button
            className={buttonClass}
            disabled={!events || !total || !scope || action.busy}
            onClick={() => void submit(true)}
          >
            计算本行比例
          </button>
        </div>
      )}
      <label className="block">
        逐字引文
        <textarea className={fieldClass} value={quote} maxLength={1500} onChange={(e) => setQuote(e.target.value)} />
      </label>
      <label className="block">
        候选结论
        <textarea
          className={fieldClass}
          value={statement}
          maxLength={1000}
          onChange={(e) => setStatement(e.target.value)}
        />
      </label>
      <button
        className={buttonClass}
        disabled={action.busy || !statement || !quote || !scope}
        onClick={() => void submit(false)}
      >
        保存候选
      </button>
      {action.message && <p role="alert">{action.message}</p>}
    </details>
  );
}
function PolicyEditor({
  m,
  choices,
  scoped,
  endpoint,
  refresh
}: {
  m: MaterialDetail;
  choices: Choice[];
  scoped: boolean;
  endpoint: string;
  refresh: () => void;
}) {
  const [rights, setRights] = useState<MaterialPolicy>(m.source),
    action = useAction();
  useDetailDraft('阅读与外发授权', rights.visibility !== m.source.visibility || rights.requirementId !== m.source.requirementId ||
    rights.allowAi !== m.source.allowAi || rights.allowAgent !== m.source.allowAgent);
  return (
    <details>
      <summary className="cursor-pointer">修改阅读与外发授权</summary>
      <div className="space-y-2 py-2">
        <PolicyFields value={rights} onChange={setRights} choices={choices} scoped={scoped} />
        <button
          className={buttonClass}
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              await write(endpoint + '/policy', { ...rights, revision: m.source.revision }, 'PATCH');
              refresh();
            })
          }
        >
          保存权限
        </button>
        {action.message && <p role="alert">{action.message}</p>}
      </div>
    </details>
  );
}
function VersionUpload({ base, m, refresh, selectVersion }: {
  base: string; m: MaterialDetail; refresh: () => void; selectVersion: (id: string) => void
}) {
  const [raw, setRaw] = useState(''),
    [format, setFormat] = useState<MaterialFormat>(m.version.format),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    action = useAction();
  const revision = useRef(0);
  const [savedVersion, setSavedVersion] = useState('');
  useDetailDraft('新资料版本', Boolean(raw || name));
  return (
    <details>
      <summary className="cursor-pointer">追加来源版本</summary>
      <div className="space-y-2 py-2">
        <FileInput
          onError={setError}
          onRead={(r, f, n) => {
            revision.current++;
            setRaw(r);
            setFormat(f);
            setName(n);
            setError('');
          }}
        />
        <label className="block">
          新版本原文
          <textarea className={fieldClass} value={raw} onChange={(e) => { revision.current++; setRaw(e.target.value); }} />
        </label>
        <button
          className={buttonClass}
          disabled={action.busy || !raw}
          onClick={() =>
            void action.run(async () => {
              const submitted = revision.current;
              const v = await write<{ id: string }>(base + '/versions', {
                base: m.source.latest,
                raw,
                format,
                fileName: name
              });
              if (revision.current === submitted) {
                setRaw('');
                setName('');
              }
              setSavedVersion(v.id);
              refresh();
            })
          }
        >
          {action.busy ? '正在保存新版本…' : '保存新版本'}
        </button>
        {savedVersion && <p role="status">提交的原文已保存。{' '}
          {savedVersion !== m.version.id && <button className={buttonClass} onClick={() => selectVersion(savedVersion)}>查看已保存版本</button>}
        </p>}
        {(error || action.message) && <p role="alert">{error || action.message}</p>}
      </div>
    </details>
  );
}
export function MaterialReview({
  projectId,
  base,
  id,
  choices,
  scoped,
  onUpdated,
  initialVersion, findingId
}: {
  base: string;
  id: string;
  choices: Choice[];
  scoped: boolean;
  projectId: string;
  onUpdated: () => void;
  initialVersion?: string; findingId?: string;
}) {
  const drafts = useContext(DetailDrafts);
  const endpoint = base + '/' + encodeURIComponent(id),
    [version, setVersion] = useState(initialVersion ?? ''),
    [tick, setTick] = useState(0);
  const [m, setData] = useState<MaterialDetail | null>(null),
    [error, setError] = useState<Error | null>(null),
    action = useAction();
  const displayedVersion = useRef('');
  const [previous, setPrevious] = useState<MaterialFinding[]>([]);
  const refresh = () => {
    setTick((n) => n + 1);
    onUpdated();
  };
  useEffect(() => {
    const c = new AbortController();
    const requestedVersion = version || displayedVersion.current;
    requestJson<MaterialDetail>(endpoint + (requestedVersion ? '?version=' + encodeURIComponent(requestedVersion) : ''), {
      signal: c.signal
    })
      .then((r) => {
        if (c.signal.aborted) return;
        displayedVersion.current = r.version.id;
        setData(r);
        setError(null);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![408,429].includes(e.status)) {
            setData(null);
            setPrevious([]);
          }
          setError(e);
        }
      });
    return () => c.abort();
  }, [endpoint, version, tick]);
  useEffect(() => {
    if (m?.version.analysis !== 'running') return;
    const id = window.setTimeout(() => setTick((n) => n + 1), error ? 5000 : 900);
    return () => clearTimeout(id);
  }, [m,error]);
  useEffect(() => {
    if (!m?.canConfirm) return;
    const c = new AbortController();
    requestJson<{ items: MaterialFinding[] }>(base + '/knowledge?source=' + encodeURIComponent(id), {
      signal: c.signal
    })
      .then((r) => {
        if (!c.signal.aborted) setPrevious(r.items);
      })
      .catch(() => {
        if (!c.signal.aborted) setPrevious([]);
      });
    return () => c.abort();
  }, [base, id, m]);
  const retry = error && <p role="alert">{error.message}{' '}<button className={buttonClass} onClick={() => setTick(n => n+1)}>重试读取资料</button></p>;
  if (!m) return retry || <p role="status">正在读取资料…</p>;
  const selectVersion = async (next: string) => {
    if (next === m.version.id || !(await mayLeaveDetail(drafts))) return;
    setData(null);
    setError(null);
    setVersion(next);
  };
  const path = endpoint + '/versions/' + m.version.id;
  const download = () => {
    const url = URL.createObjectURL(new Blob([m.raw], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download =
      m.version.fileName || m.source.title + { text: '.txt', markdown: '.md', csv: '.csv' }[m.version.format];
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const references = m.usedBy.filter((ref) => ref.type !== 'work_order' || !ref.actionFindingId);
  return (
    <section aria-label="资料详情" className="space-y-4 rounded-xl border border-line bg-white p-5 text-sm">
      {retry}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{m.source.title}</h2>
          <p className="text-xs text-stone-600">
            {m.source.origin} {m.source.period}
          </p>
        </div>
        <label>
          来源版本
          <select
            className={fieldClass}
            value={m.version.id}
            onChange={(e) => void selectVersion(e.target.value)}
          >
            {m.versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.number} · {v.createdAt.slice(0, 10)}
              </option>
            ))}
          </select>
        </label>
      </header>
      {references.length > 0 && (
        <section>
          <h3 className="font-semibold">引用此版资料的需求和协作单</h3>
          <ul>
            {references.map((ref) => (
              <li key={ref.type + ref.id}>
                <a
                  className="underline"
                  href={
                    '?' +
                    new URLSearchParams(
                      ref.type === 'requirement'
                        ? { project: projectId, tab: 'requirements', req: ref.id }
                        : { project: projectId, tab: 'work-orders', wo: ref.id }
                    )
                  }
                >
                  {ref.title}
                </a>
                {ref.type === 'work_order' && (
                  <span>
                    {' '}
                    · {ref.assignee} · {ref.statusLabel}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <h3 className="font-semibold">原始资料</h3>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-canvas p-3 text-xs">
            {m.raw}
          </pre>
          <button className={buttonClass} onClick={download}>
            下载此版原件
          </button>
          {m.version.parseError && <p role="alert">{m.version.parseError}。原件已保留。</p>}
          {m.source.canEdit && (
            <>
              <PolicyEditor
                key={m.source.revision}
                m={m}
                choices={choices}
                scoped={scoped}
                endpoint={endpoint}
                refresh={refresh}
              />
              {!m.source.intakeId && (
                <VersionUpload
                  base={endpoint}
                  m={m}
                  refresh={refresh}
                  selectVersion={selectVersion}
                />
              )}
            </>
          )}
        </div>
        <div className="space-y-3">
          <h3 className="font-semibold">知识核对</h3>
          {m.source.canEdit && !m.version.parseError && (
            <>
              <button
                className={buttonClass}
                disabled={action.busy || m.version.analysis === 'running' || !m.source.allowAi}
                onClick={() =>
                  void action.run(async () => {
                    await write(path + '/analyze', {});
                    refresh();
                  })
                }
              >
                AI 提取候选
              </button>
              {!m.source.allowAi && <p className="text-xs">提交者可在阅读与外发授权中允许 AI 提取。</p>}
              <CandidateForm key={m.version.id} m={m} endpoint={path} refresh={refresh} />
            </>
          )}
          {(action.message || m.version.message) && <p role="status">{action.message || m.version.message}</p>}
          {findingId && m.version.id === initialVersion && !m.findings.some(f=>f.id===findingId) && <p role="status">所选结论已失效或不在当前可见范围。</p>}
          {m.findings.map((f) => (
            <ReviewFinding
              key={f.id}
              item={f}
              targeted={f.id===findingId && m.version.id===initialVersion}
              projectId={projectId}
              followUp={m.usedBy.find(
                (ref): ref is MaterialOrderLink => ref.type === 'work_order' && ref.actionFindingId === f.id
              )}
              base={path}
              canConfirm={m.canConfirm && (m.version.number === m.source.latest || f.status !== 'draft')}
              refresh={refresh}
              previous={previous.filter((p) => p.id !== f.id)}
            />
          ))}
          {!m.findings.length && <p className="text-stone-500">此版本暂无可见知识条目。</p>}
        </div>
      </div>
    </section>
  );
}
