import type { RequirementOutcomeResponse } from '@persim/shared';

export function RequirementReleaseFacts({ data }: { data: RequirementOutcomeResponse }) {
  const review = data.reviewPublication;
  return <section aria-label="需求的计划、评审与投放" className="rounded-2xl border border-line bg-white p-5 text-sm">
    <h3 className="mb-3 font-bold">计划、评审与实际投放</h3>
    <div className="grid gap-4 md:grid-cols-3">
      <div className="space-y-2"><h4 className="font-semibold">计划版本</h4>
        {data.versions.length ? data.versions.map(v => <details key={v.id}><summary>关联版本 {v.code} · {v.title}</summary>
          <p className="whitespace-pre-wrap">{v.retrospective || '该版本尚未填写复盘摘要。'}</p></details>) : <p>暂无可见的计划版本。</p>}
      </div>
      <div className="space-y-2"><h4 className="font-semibold">当前对外评审</h4>
        {review ? <><p>{review.versionLabel} · {review.pageCount} 个原型页面</p>
          <p>{review.includesPrd ? review.confirmedOnly ? '定稿 PRD v' + review.confirmedVersion : '收录 PRD（历史快照）' : '仅收录原型页面'}</p>
          {review.audience && <details><summary>查看当前授权范围</summary>
            <p>评审成员：{review.audience.members.map(m => m.name + (m.prd ? '（可读 PRD）' : '（原型）')).join('、') || '无'}</p>
            <p>可查看原型的有效访客链接：{review.audience.guestLinks.join('、') || '无'}</p>
          </details>}</> : <p>当前可见的正式快照未收录本需求。</p>}
      </div>
      <div className="space-y-2"><h4 className="font-semibold">实际投放批次</h4>
        {data.rolloutChoices.length ? <ul className="space-y-2">{data.rolloutChoices.map(r => <li key={r.id}>
          <p>{r.coverage}</p>{r.observationRound !== undefined && <p>{r.observationRound === null ? '本次无需回看' : '第 ' + r.observationRound + ' 轮回看'}</p>}<p className="text-xs">{r.releasedAt}</p>
          {/^https?:\/\//i.test(r.evidence) ? <a className="underline" href={r.evidence} rel="noreferrer" target="_blank">查看投放凭据</a>
            : <p className="break-words text-xs">凭据：{r.evidence || '尚未登记'}</p>}
        </li>)}</ul> : <p>暂无可见的实际投放记录。</p>}
      </div>
    </div>
  </section>;
}
