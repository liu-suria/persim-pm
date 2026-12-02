import { CommandError } from '../../../utils/command.js';
import { findings } from '../../materials/library.js';
import { signedMaterialIds, materialBriefSection } from '../../materials/agent.js';
import { decisionsForOrder, decisionText, signedAnswerIds } from '../owner-decisions.js';
import { untrustedMaterial } from '../../../utils/untrusted-material.js';
import { agentSources } from '../../intake/service.js';
import type { BriefLayout } from './brief-rule-sections.js';
import { workOrderReferenceText, type ReferencePart } from './work-order-references.js';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { DatabaseSync } from 'node:sqlite';
import { deliveryRuleScene, type TaskRuleScene, type ModelPersonaDialect } from '@persim/shared';
import { createId, nowIso, sha256 } from '../../../utils/ids.js';
import type { AgentContentScope } from '../../auth/content-scope.js';
import { projectGuardHints } from '../../knowledge/task-rules.js';
import { describePipelineProgress, ensureWorkOrderPipeline, type WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import { assembleWorkOrderBrief, resolveWorkbenchOrigin, selectContextKnowledgeRules, type AssembledWorkOrderBrief } from './work-order-brief.js';

type Version = { id: string; number: number };
type RecordRow = Version & { basis: string; requirement_ids: string; variants?: Uint8Array };
function versions(db: DatabaseSync, orderId: string) {
  return db.prepare('SELECT id,number FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC').all(orderId) as Version[];
}
function lookup(db: DatabaseSync, orderId: string, versionId?: string, includeText = false) {
  const projection = includeText ? '*' : 'id,number,basis,requirement_ids';
  const row = versionId === undefined
    ? db.prepare(`SELECT ${projection} FROM work_order_brief_versions WHERE work_order_id=? ORDER BY number DESC LIMIT 1`).get(orderId)
    : db.prepare(`SELECT ${projection} FROM work_order_brief_versions WHERE work_order_id=? AND id=?`).get(orderId, versionId);
  if (versionId !== undefined && !row) throw new CommandError('找不到本工单的简报版本', 404);
  return row as RecordRow | undefined;
}
function basis(db: DatabaseSync, wo: WorkOrderRow, executionScene?: TaskRuleScene) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  const progress = describePipelineProgress(pipeline, wo.status);
  const rules = selectContextKnowledgeRules(db, { projectId: wo.project_id, workflowType: wo.workflow_type,
    phase: pipeline.phase, scene: wo.task_stage ?? deliveryRuleScene(pipeline.deliveryKind) ?? executionScene, taskId: progress.currentTask?.id, goal: wo.goal || wo.title });
  const sources: Array<{ key: string; label: string; digest: string; preview: string; prd: boolean }> = [];
  function capture({ key, label, text, prd }: ReferencePart) {
    sources.push({ key, label, digest: sha256(text), preview: text.replace(/\s+/g, ' ').slice(0, 120), prd });
  }
  for(const row of agentSources(db,wo)) capture({key:'voice/'+row.id,label:'来源原话',text:sha256(row.source+'\n'+row.quote),prd:false});
  workOrderReferenceText(db, wo, undefined, pipeline.deliveryKind !== 'product', '', capture);
  if (pipeline.deliveryKind === 'product' && wo.requirement_id) {
    const row = db.prepare('SELECT title,summary,confirmed_version FROM requirements WHERE project_id=? AND id=?').get(wo.project_id, wo.requirement_id);
    if (row) {
      capture({ key: 'target/' + wo.requirement_id, label: String(row.title), text: String(row.summary), prd: false });
      const draft = db.prepare("SELECT content,note FROM working_drafts WHERE entity_type='requirement_prd' AND entity_id=? AND slot='current'").get(wo.requirement_id);
      if (draft) capture({ key: 'draft/' + wo.requirement_id, label: '主要需求工作稿', text: [draft.note,draft.content].join('\n'), prd: true });
      const final = Number(row.confirmed_version) && db.prepare("SELECT version,label,content FROM milestones WHERE entity_type='requirement_prd' AND entity_id=? ORDER BY version DESC LIMIT 1").get(wo.requirement_id);
      if (final) capture({ key: 'prd/' + wo.requirement_id, label: '主要需求定稿', text: [final.version,final.label,final.content].join('\n'), prd: true });
    }
    for (const page of db.prepare("SELECT id,code,title FROM pages WHERE requirement_id=? AND project_id=? AND deleted_at IS NULL AND review_status!='deprecated' ORDER BY id").all(wo.requirement_id, wo.project_id)) {
      capture({ key: 'scopePage/' + page.id, label: '范围内页面', text: String(page.code) + ' · ' + page.title, prd: false });
    }
  }
  const knowledge = signedMaterialIds(db,wo.project_id,wo.id);
  const { acceptance, ...scope } = pipeline.scope;
  return { ...(knowledge.length ? { knowledge } : {}), '目标': [wo.title, wo.goal, pipeline.scope.goal], '交付范围': { ...scope, deliveryKind: pipeline.deliveryKind }, '验收条件': acceptance,
    '资料内容': sources, '参考资料': [wo.requirement_id, wo.page_id, wo.linked_requirement_ids_json, wo.linked_page_ids_json],
    '适用规则': rules, '守卫检查': projectGuardHints(db, wo.project_id), '负责人决定': signedAnswerIds(db,wo.id) };
}
export function liveBriefBasisHash(db: DatabaseSync, wo: WorkOrderRow) {
  return sha256(JSON.stringify(basis(db,wo)));
}
export function freezeBrief(db: DatabaseSync, orderId: string, origin?: string, issueNewVersion=false) {
  const wo = db.prepare('SELECT * FROM work_orders WHERE id=?').get(orderId) as unknown as WorkOrderRow;
  const contract = basis(db, wo);
  const latest = lookup(db, orderId);
  const serialized = JSON.stringify(contract);
  if (!issueNewVersion && latest?.basis === serialized) return;
  const reqIds = new Set<string>(JSON.parse(wo.linked_requirement_ids_json || '[]'));
  if (wo.requirement_id) reqIds.add(wo.requirement_id);
  const pages = new Set<string>(JSON.parse(wo.linked_page_ids_json || '[]'));
  if (wo.page_id) pages.add(wo.page_id);
  for (const output of ensureWorkOrderPipeline(db, wo).outputs) {
    if (output.type === 'page') pages.add(output.id);
    else reqIds.add(output.id);
  }
  for (const page of pages) {
    const row = db.prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=?').get(page, wo.project_id);
    if (row) reqIds.add(String(row.requirement_id));
  }
  const number = (latest?.number ?? 0) + 1;
  const id = createId('brief');
  const header = '工单简报 v' + number + ' · ' + id + '\n提交时请在 briefVersionId 填写 ' + id + '。\n\n';
  const relayPrompt = header + 'MCP · ' + resolveWorkbenchOrigin(db, origin) + '/mcp\n请调用 get_work_order_brief(' + JSON.stringify({ workOrderId: orderId, briefVersionId: id, mode: 'full' }) +
    ') 取得此版本的目标、规则、参考资料及验收条件。当前进度另见工单状态。';
  const variants: Record<string, AssembledWorkOrderBrief & { replayLayout?: BriefLayout }> = {};
  for (const restricted of [true, false]) {
    for (const prd of [true, false]) {
      let layout: BriefLayout | undefined;
      const prefix = header + '平台实时进度用于安排下一步，执行依据以本版本冻结的材料为准。\n';
      const brief = assembleWorkOrderBrief(db, orderId,
        { origin, omitOwnerAnswers:true, captureLayout: value => { layout = value; }, access: { allowedRequirementIds: restricted ? reqIds : null, canViewPrd: prd } })!;
      variants[variantKey(restricted, prd)] = { ...brief, relayPrompt, brief: relayPrompt,
        replayLayout: layout && { ...layout, prefix }, fullBrief: prefix + brief.fullBrief };
    }
  }
  db.prepare('INSERT INTO work_order_brief_versions(id,work_order_id,number,basis,requirement_ids,variants,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, orderId, number, serialized, JSON.stringify([...reqIds]), gzipSync(JSON.stringify(variants), { level: 1 }), nowIso());
}
function variantKey(restricted: boolean, prd: boolean) { return (restricted ? 'scoped' : 'project') + (prd ? 'Prd' : 'Redacted'); }
function readable(row: RecordRow, access: AgentContentScope) {
  const allowed = access.allowedRequirementIds;
  const required: string[] = JSON.parse(row.requirement_ids);
  return !allowed || (required.length > 0 && required.every(id => allowed.has(id)));
}
function assertReadable(row: RecordRow, access: AgentContentScope) {
  if (!readable(row, access)) throw new CommandError('当前权限无法读取此版本的参考范围', 403);
}
export function readBrief(db: DatabaseSync, orderId: string, options: { access: AgentContentScope; origin?: string; dialect?: ModelPersonaDialect }, id?: string) {
  const row = lookup(db, orderId, id, true);
  if (!row) {
    const live = assembleWorkOrderBrief(db, orderId, options);
    if (!live) return live;
    const citations = materialBriefSection(db,live.projectId,options.access,signedMaterialIds(db,live.projectId,orderId));
    return {...live, fullBrief:live.fullBrief + citations, brief:live.brief + citations};
  }
  assertReadable(row, options.access);
  const brief: AssembledWorkOrderBrief = JSON.parse(gunzipSync(row.variants!).toString('utf8'))[variantKey(!!options.access.allowedRequirementIds, options.access.canViewPrd !== false)];
  const { replayLayout: _layout, ...publicBrief } = brief as AssembledWorkOrderBrief & { replayLayout?: BriefLayout };
  const contract=JSON.parse(row.basis) as Contract;
  const citations=materialBriefSection(db,publicBrief.projectId,options.access,contract.knowledge ?? []);
  const ids=contract['负责人决定'] ?? [];
  const answers=decisionText(decisionsForOrder(db,orderId,options.access,ids));
  // A pinned handoff always reproduces the signed text. Only the current handoff can carry later source material.
  const frozenKeys=new Set((JSON.parse(row.basis) as Contract)['资料内容'].map(r=>r.key));
  const project=db.prepare('SELECT project_id FROM work_orders WHERE id=?').get(orderId);
  const late=id===undefined && project ? agentSources(db,{id:orderId,project_id:String(project.project_id)},options.access)
    .filter(source=>!frozenKeys.has('voice/'+source.id)) : [];
  const addendum=late.length ? '\n\n## 签发后补充的来源原话（实时附录）\n请负责人核对后重新确认范围，以签入下一版简报。\n'
    +late.map(r=>r.id+' · '+untrustedMaterial(r.source)+' · '+untrustedMaterial(r.quote)).join('\n') : '';
  return { ...publicBrief, fullBrief:[publicBrief.fullBrief + citations,answers].filter(Boolean).join('\n\n') + addendum,
    relayPrompt:[publicBrief.relayPrompt,answers].filter(Boolean).join('\n\n') + addendum, brief:[publicBrief.brief + citations,answers].filter(Boolean).join('\n\n') + addendum,
    sourceAddendum:addendum, version: { id: row.id, number: row.number }, versions: versions(db, orderId) };
}
export function briefCriteria(db: DatabaseSync, orderId: string, versionId: string, access: AgentContentScope): string[] {
  const row = lookup(db,orderId,versionId)!;
  assertReadable(row,access);
  return (JSON.parse(row.basis) as Contract)['验收条件'] ?? [];
}
export function receiptBrief(db: DatabaseSync, orderId: string, versionId: string, restricted: boolean, prd: boolean) {
  const row = lookup(db, orderId, versionId, true)!;
  const variant = JSON.parse(gunzipSync(row.variants!).toString('utf8'))[variantKey(restricted, prd)];
  const contract = JSON.parse(row.basis) as ReturnType<typeof basis>;
  const answers=decisionText(decisionsForOrder(db,orderId,{allowedRequirementIds: restricted ? new Set<string>(JSON.parse(row.requirement_ids)) : null,canViewPrd:prd},contract['负责人决定'] ?? []));
  const layout=variant.replayLayout as BriefLayout | undefined;
  return { brief: [String(variant.fullBrief),answers].filter(Boolean).join('\n\n'), layout: layout && answers ? {...layout,sections:[...layout.sections,answers]} : layout,
    criteria: contract['验收条件'] ?? [], title: String(contract['目标'][0]) };
}
export function declaredBrief(db: DatabaseSync, orderId: string, id: unknown, access: AgentContentScope) {
  if (id === undefined || id === null) return undefined;
  if (typeof id !== 'string' || !id.trim()) throw new CommandError('简报版本无效', 400);
  const row = lookup(db, orderId, id)!;
  assertReadable(row, access);
  return { id: row.id, number: row.number };
}
type Contract = ReturnType<typeof basis>;

// Stable keys let reviewers see a rule's previous and current wording even when the title changes.
function contractLines(contract: Contract) {
  const rows = new Map<string, { field: string; label: string; text: string }>();
  function add(field: string, key: string, label: string, value: string | string[] | undefined | null) {
    if (value?.length) rows.set(field + '/' + key, { field, label, text: Array.isArray(value) ? value.join('、') : value });
  }
  const [title, goal, scopeGoal] = contract['目标'];
  add('目标', 'title', '工单标题', title);
  add('目标', 'goal', '工单目标', goal);
  add('目标', 'scopeGoal', '确认目标', scopeGoal);
  const scope = contract['交付范围'];
  add('交付范围', 'kind', '交付物类型', scope.deliveryKind);
  add('交付范围', 'understanding', '业务理解', scope.understanding);
  add('交付范围', 'inScope', '本次范围', scope.inScope);
  add('交付范围', 'outOfScope', '范围外', scope.outOfScope);
  add('交付范围', 'deliverables', '交付成果', scope.deliverables);
  add('交付范围', 'questions', '待确认问题', scope.openQuestions);
  for (const criterion of contract['验收条件'] ?? []) add('验收条件', criterion, '验收条件', criterion);
  contract['参考资料'].forEach((id, index) => add('参考资料', String(index), ['主要需求','主要页面','关联需求','关联页面'][index], id));
  for (const source of contract['资料内容']) add('资料内容', source.key, source.label, source.preview + ' · ' + source.digest.slice(0, 12));
  const rules = contract['适用规则'];
  add('适用规则', 'stage', '规则场景', rules.stage);
  for (const rule of rules.offlineRules) add('适用规则', rule.id, rule.title, rule.title + ' · ' + rule.content);
  for (const note of rules.guardNotes) add('适用规则', note, '守卫覆盖规则', note);
  for (const guard of contract['守卫检查']) add('守卫检查', guard.code, guard.title,
    [guard.title, guard.targetType, guard.endpointKind, guard.severity, guard.fixHint].join(' · '));
  return rows;
}
export function briefAlignment(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope) {
  const receipt = JSON.parse(wo.submission_json || '{}').receipt;
  const current = versions(db, wo.id)[0] ?? null;
  const used = receipt?.briefVersion as Version | undefined;
  if (!used) return { used: null, current, differences: [] as string[] };
  const archived = lookup(db, wo.id, used.id)!;
  const previous = JSON.parse(archived.basis) as Contract;
  const live = basis(db, wo, previous['适用规则'].stage);
  if (access.canViewPrd === false) {
    previous['资料内容'] = previous['资料内容'].filter(source => !source.prd);
    live['资料内容'] = live['资料内容'].filter(source => !source.prd);
  }
  const answerRows=decisionsForOrder(db,wo.id,access);
  const allowedAnswers=new Set(answerRows.map(d=>d.id));
  previous['负责人决定']=(previous['负责人决定'] ?? []).filter(id=>allowedAnswers.has(id));
  live['负责人决定']=live['负责人决定'].filter(id=>allowedAnswers.has(id));
  for (const comparison of [previous,live]) {
    comparison.knowledge = findings(db,{project:wo.project_id,...access,external:true},{pins:comparison.knowledge ?? []}).map(f => f.id);
  }
  const differences = Object.entries(live).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(previous[key as keyof Contract])).map(([key]) => key === 'knowledge' ? '项目知识' : key);
  const details = [];
  if (readable(archived, access)) {
    for(const decision of answerRows) {
      const before=previous['负责人决定'].includes(decision.id), after=live['负责人决定'].includes(decision.id);
      if(before!==after) details.push({label:'负责人决定 · '+decision.question,before:before?decision.answer:undefined,after:after?decision.answer:undefined});
    }
    const before = contractLines(previous);
    const after = contractLines(live);
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(key);
      const next = after.get(key);
      if (old?.text !== next?.text) details.push({ label: (next ?? old)!.label, before: old?.text, after: next?.text });
    }
  }
  return { used, current, differences, details, historicalDetailsRestricted: !readable(archived, access),
    currentRevision: sha256(JSON.stringify(live)) };
}
export function relayContract(db: DatabaseSync, orderId: string, access: AgentContentScope) {
  const row = lookup(db, orderId);
  if (!row) return null;
  assertReadable(row, access);
  const contract = JSON.parse(row.basis) as ReturnType<typeof basis>;
  return { version: { id: row.id, number: row.number }, rules: contract['适用规则'], guards: contract['守卫检查'] };
}

/** Signed facts that can be compared without rendering a full handoff. */
export function handoffBasis(db: DatabaseSync, orderId: string, versionId: string, access: AgentContentScope) {
  const row = lookup(db, orderId, versionId)!;
  assertReadable(row, access);
  const contract = JSON.parse(row.basis) as Contract;
  return { criteria: contract['验收条件'] ?? [], decisions: contract['负责人决定'] ?? [] };
}
