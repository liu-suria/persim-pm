import { MEETING_ITEM_LABELS } from '@persim/shared';
import { workOrderStatusLabel } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import type {
  MaterialDetail,
  MaterialFinding,
  MaterialFormat,
  MaterialKnowledgePage,
  MaterialPolicy,
  MaterialReferenceTarget,
  MaterialSource,
  MaterialVersion
} from '@persim/shared';
import type { AgentContentScope } from '../auth/content-scope.js';
import { workOrderInScope } from '../auth/content-scope.js';
import { foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { field, materialFragments } from './fragments.js';
import { refuse } from '../../utils/command.js';

export interface Reader extends AgentContentScope {
  project: string;
  owner?: string;
  manager?: boolean;
  external?: boolean;
}
const sourceFields = `s.id,s.title,s.kind,s.origin,s.period,s.intake_id AS intakeId,s.visibility,
  s.requirement_id AS requirementId,s.allow_ai AS allowAi,s.allow_agent AS allowAgent,s.revision`;
// A healthy extraction refreshes this lease before each bounded provider call.
export const ANALYSIS_LEASE_MS = 120_000;
const staleAnalysis = "analysis='running' AND (started_at IS NULL OR started_at<=$expired)";
const versionFields = `id,number,format,file_name AS fileName,digest,created_at AS createdAt,parse_error AS parseError,
  CASE WHEN ${staleAnalysis} THEN 'failed' ELSE analysis END AS analysis,
  CASE WHEN ${staleAnalysis} THEN '上次分析已中断，可以重试' ELSE message END AS message`;
const findingFields = `f.id,s.id AS sourceId,s.title,s.kind,s.origin,s.period,v.id AS versionId,v.number AS version,
  f.statement,f.locator,f.quote,f.scope,f.method,f.status,f.reviewed_by AS reviewedBy,f.reviewed_at AS reviewedAt,CASE WHEN m.is_action=1 THEN 'action' ELSE d.classification END AS classification,
  CASE WHEN f.status='draft' THEN m.suggestion END AS suggestedClassification,d.decision_maker AS decisionMaker,d.effective_on AS effectiveOn`;
const fromFindings =
  ' FROM material_findings f JOIN material_versions v ON v.id=f.version_id JOIN material_sources s ON s.id=v.source_id LEFT JOIN material_strategy_reviews d ON d.finding_id=f.id LEFT JOIN material_meeting_items m ON m.finding_id=f.id ';

// The same predicate is used for discovery, exact-ID lookup and resolving a previously pinned brief.
function access(reader: Reader) {
  return {
    sql: `s.project_id=$project AND $documents AND EXISTS(SELECT 1 FROM projects p WHERE p.id=s.project_id AND p.deleted_at IS NULL)
      AND (s.requirement_id IS NULL OR EXISTS(SELECT 1 FROM requirements r WHERE r.project_id=s.project_id AND r.id=s.requirement_id AND r.deleted_at IS NULL))
      AND (s.intake_id IS NULL OR EXISTS(SELECT 1 FROM project_intake i WHERE i.id=s.intake_id AND i.project_id=s.project_id AND
        (s.visibility='private' OR (i.kind IS NULL AND NOT EXISTS(SELECT 1 FROM project_intake_recoveries h WHERE h.entry_id=i.id))
        OR (i.kind='requirement' AND i.target=s.requirement_id AND s.visibility='requirement'))))
      AND ($scope IS NULL OR s.requirement_id IN (SELECT value FROM json_each($scope)))
      AND (s.visibility!='private' OR s.owner=$owner)
      AND ($external=0 OR (s.allow_agent=1 AND s.visibility!='private'))`,
    args: {
      $project: reader.project,
      $documents: Number(reader.canViewPrd !== false),
      $scope: reader.allowedRequirementIds ? JSON.stringify([...reader.allowedRequirementIds]) : null,
      $owner: reader.owner ?? null,
      $external: Number(!!reader.external)
    }
  };
}
export function countSharedMaterialSources(db:DatabaseSync,project:string) {
  const a = access({project});
  return Number(db.prepare(`SELECT count(*) AS n FROM material_sources s WHERE ${a.sql} AND s.visibility!='private'`).get(a.args)!.n);
}
export function sources(db: DatabaseSync, reader: Reader, id?: string): MaterialSource[] {
  const a = access(reader);
  const rows = db
    .prepare(
      `SELECT ${sourceFields},s.owner=$owner AS canEdit,
    (SELECT count(*) FROM material_findings f JOIN material_versions v ON v.id=f.version_id
      WHERE v.source_id=s.id AND v.number=(SELECT MAX(v2.number) FROM material_versions v2 WHERE v2.source_id=s.id) AND f.status='draft' AND (s.owner=$owner OR $manager)) AS pending,
    (SELECT MAX(number) FROM material_versions WHERE source_id=s.id) AS latest
    FROM material_sources s WHERE ${a.sql} AND ($id IS NULL OR s.id=$id) ORDER BY s.rowid DESC`
    )
    .all({ ...a.args, $manager: Number(reader.manager === true), $id: id ?? null });
  return rows.map((row) => ({
    ...row,
    canEdit: Boolean(row.canEdit),
    allowAi: Boolean(row.allowAi),
    allowAgent: Boolean(row.allowAgent)
  })) as unknown as MaterialSource[];
}
export function requireSource(db: DatabaseSync, reader: Reader, id: string, edit = false) {
  const source = sources(db, reader, id)[0];
  if (!source) refuse('找不到可见资料', 404);
  if (edit && !source.canEdit) refuse('需要资料提交者操作', 403);
  return source;
}
const KNOWLEDGE_PAGE_SIZE = 50;
type KnowledgeCursor = { reviewedAt: string; id: string };

export function findings(
  db: DatabaseSync,
  reader: Reader,
  filters: { id?: string; query?: string; source?: string; versionId?: string; pins?: string[]; offset?: number; cursor?: KnowledgeCursor | null } = {}
): MaterialFinding[] {
  const a = access(reader);
  const paged = filters.cursor !== undefined;
  const order = paged ? "COALESCE(f.reviewed_at,'') DESC, f.id DESC" : 'f.rowid DESC';
  return db
    .prepare(
      `SELECT ${findingFields} ${fromFindings} WHERE ${a.sql}
    AND ($source IS NULL OR s.id=$source) AND ($id IS NULL OR f.id=$id) AND ($version IS NULL OR v.id=$version)
    AND ($pins IS NULL OR f.id IN (SELECT value FROM json_each($pins)))
    AND (f.status='confirmed' OR (f.status='superseded' AND ($pins IS NOT NULL OR $id IS NOT NULL)) OR ($version IS NOT NULL AND $external=0 AND (s.owner=$owner OR $manager)))
    AND ($query='' OR instr(lower(s.title||char(10)||f.statement||char(10)||f.scope||char(10)||f.quote||char(10)||s.origin||char(10)||s.period),lower($query))>0)
    AND ($cursorId IS NULL OR (COALESCE(f.reviewed_at,''), f.id) < ($cursorTime, $cursorId))
    ORDER BY ${order} LIMIT CASE WHEN $version IS NOT NULL OR $pins IS NOT NULL THEN -1 ELSE $limit END OFFSET $offset`
    )
    .all({
      ...a.args,
      $source: filters.source ?? null,
      $manager: Number(reader.manager === true),
      $id: filters.id ?? null,
      $version: filters.versionId ?? null,
      $pins: filters.pins ? JSON.stringify(filters.pins) : null,
      $query: filters.query ?? '',
      $cursorId: filters.cursor?.id ?? null,
      $cursorTime: filters.cursor?.reviewedAt ?? null,
      $limit: paged ? KNOWLEDGE_PAGE_SIZE + 1 : KNOWLEDGE_PAGE_SIZE,
      $offset: filters.offset ?? 0
    }) as unknown as MaterialFinding[];
}
export function knowledgePage(
  db: DatabaseSync, reader: Reader, filters: { query: string; source?: string }, token: string
): MaterialKnowledgePage {
  let cursor: KnowledgeCursor | null = null;
  if (token) {
    let value: unknown;
    try { value = JSON.parse(field(token, 250, '分页标记')); } catch { refuse('分页标记无效', 400); }
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' ||
        typeof value[1] !== 'string' || !value[1]) refuse('分页标记无效', 400);
    cursor = { reviewedAt: value[0], id: value[1] };
  }
  const rows = findings(db, reader, { ...filters, cursor });
  const items = rows.slice(0, KNOWLEDGE_PAGE_SIZE);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > items.length && last ? JSON.stringify([last.reviewedAt ?? '', last.id]) : null };
}

export function detail(db: DatabaseSync, reader: Reader, sourceId: string, versionId?: string): MaterialDetail {
  const source = requireSource(db, reader, sourceId);
  const versions = db
    .prepare(`SELECT ${versionFields} FROM material_versions WHERE source_id=$source ORDER BY number DESC`)
    .all({
      $source: sourceId,
      $expired: new Date(Date.now() - ANALYSIS_LEASE_MS).toISOString()
    }) as unknown as MaterialVersion[];
  const version = versionId ? versions.find((v) => v.id === versionId) : versions[0];
  if (!version) refuse('资料版本不存在', 404);
  const raw = String(db.prepare('SELECT raw FROM material_versions WHERE id=?').get(version.id)!.raw);
  const items = findings(db, reader, { versionId: version.id });
  const pins = JSON.stringify(items.map((f) => f.id));
  const usedBy: MaterialDetail['usedBy'] = [];
  for (const req of db
    .prepare(
      `SELECT DISTINCT r.id,r.title FROM material_pins p JOIN requirements r ON p.requirement_id=r.id
    WHERE r.project_id=? AND r.deleted_at IS NULL AND p.finding_id IN (SELECT value FROM json_each(?)) ORDER BY r.title,r.id`
    )
    .all(reader.project, pins)) {
    if (!reader.allowedRequirementIds || reader.allowedRequirementIds.has(String(req.id)))
      usedBy.push({ type: 'requirement', id: String(req.id), title: String(req.title) });
  }
  const orders = db
    .prepare(
      `WITH selected AS (SELECT value AS id FROM json_each($pins)),
        related AS (SELECT order_id FROM material_pins WHERE finding_id IN selected
          UNION SELECT order_id FROM material_meeting_items WHERE finding_id IN selected)
       SELECT w.*, m.finding_id AS action_finding, EXISTS(SELECT 1 FROM project_members pm
         WHERE pm.project_id=w.project_id AND pm.id=w.assignee_member_id AND pm.enabled=1) AS active_member FROM work_orders w
       LEFT JOIN material_meeting_items m ON m.order_id=w.id AND m.finding_id IN selected
       WHERE w.project_id=$project AND w.id IN related ORDER BY w.title,w.id`
    )
    .all({ $project: reader.project, $pins: pins }) as unknown as Array<
    WorkOrderRow & { action_finding: string | null; active_member: number }
  >;
  const foreign = foreignWorkOrderReferences(db, reader.project, orders);
  for (const order of orders) {
    if (!foreign.has(order.id) && workOrderInScope(db, reader, order))
      usedBy.push({
        type: 'work_order',
        id: order.id,
        title: order.title,
        assignee: order.assignee,
        memberBound: Boolean(order.active_member),
        statusLabel: workOrderStatusLabel(order.status),
        actionFindingId: order.action_finding
      });
  }
  return {
    source,
    versions,
    version,
    raw,
    fragments: version.parseError ? [] : materialFragments(raw, version.format),
    findings: items,
    usedBy,
    canConfirm: !!reader.manager
  };
}
export function policy(db: DatabaseSync, reader: Reader, input: Record<string, unknown>): MaterialPolicy {
  const visibility = input.visibility ?? 'private';
  if (!['private', 'project', 'requirement'].includes(String(visibility))) refuse('资料可见范围无效', 400);
  if (reader.canViewPrd === false) refuse('无权读取项目资料', 403);
  const requirementId = input.requirementId ? field(input.requirementId, 120, '需求') : null;
  if (
    requirementId &&
    (!db
      .prepare('SELECT 1 FROM requirements WHERE project_id=? AND id=? AND deleted_at IS NULL')
      .get(reader.project, requirementId) ||
      (reader.allowedRequirementIds && !reader.allowedRequirementIds.has(requirementId)))
  )
    refuse('需求不在授权范围', 403);
  if (visibility === 'requirement' && !requirementId) refuse('请选择关联需求', 400);
  if (
    (reader.allowedRequirementIds && !requirementId) ||
    (visibility === 'project' && (reader.allowedRequirementIds || requirementId))
  )
    refuse('当前授权范围不支持该可见范围', 403);
  for (const v of [input.allowAi, input.allowAgent])
    if (v !== undefined && typeof v !== 'boolean') refuse('外发权限必须为布尔值', 400);
  if (input.allowAgent && visibility === 'private') refuse('先指定允许 Agent 读取的项目或需求范围', 400);
  return {
    visibility: visibility as MaterialPolicy['visibility'],
    requirementId,
    allowAi: input.allowAi === true,
    allowAgent: input.allowAgent === true
  };
}
export function addVersion(db: DatabaseSync, sourceId: string, input: Record<string, unknown>, base: unknown) {
  const raw = input.raw;
  if (typeof raw !== 'string' || !raw.trim() || Buffer.byteLength(raw) > 512 * 1024 || raw.includes('\0'))
    refuse('请输入最多 512 KiB 的 UTF-8 文本', 400);
  const format = input.format ?? 'text';
  if (format !== 'text' && format !== 'markdown' && format !== 'csv') refuse('支持纯文本、Markdown 或 CSV', 400);
  let parseError = '';
  try {
    materialFragments(raw, format);
  } catch (error) {
    parseError = (error as Error).message;
  }
  const digest = sha256(raw);
  const previous = db
    .prepare('SELECT id,number,digest,format FROM material_versions WHERE source_id=? ORDER BY number DESC LIMIT 1')
    .get(sourceId);
  if (previous?.digest === digest && previous.format === format) return String(previous.id);
  if ((previous?.number ?? 0) !== base) refuse('资料已更新，请核对最新版本', 409);
  const id = createId('mv');
  db.prepare(
    'INSERT INTO material_versions(id,source_id,number,format,file_name,digest,raw,parse_error,created_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(
    id,
    sourceId,
    Number(base) + 1,
    format,
    field(input.fileName, 220, '文件名', false),
    digest,
    raw,
    parseError,
    nowIso()
  );
  return id;
}
export function createSource(db: DatabaseSync, reader: Reader, input: Record<string, unknown>) {
  const rights = policy(db, reader, input);
  const title = field(input.title, 200, '标题'),
    origin = field(input.origin, 300, '来源', false),
    period = field(input.period, 120, '资料时间', false);
  const kind = input.kind;
  if (!['operations', 'strategy', 'feedback', 'research'].includes(String(kind))) refuse('资料类别无效', 400);
  const intakeId = input.intakeId ? field(input.intakeId, 120, '反馈编号') : null;
  const existing = db
    .prepare(
      `SELECT s.id FROM material_sources s JOIN material_versions v ON s.id=v.source_id AND v.number=1
    WHERE s.owner=? AND s.project_id=? AND s.title=? AND s.kind=? AND s.origin=? AND s.period=? AND s.intake_id IS ?
    AND s.requirement_id IS ? AND s.visibility=? AND s.allow_ai=? AND s.allow_agent=? AND v.format=? AND v.digest=?`
    )
    .get(
      reader.owner!,
      reader.project,
      title,
      String(kind),
      origin,
      period,
      intakeId,
      rights.requirementId,
      rights.visibility,
      Number(rights.allowAi),
      Number(rights.allowAgent),
      String(input.format ?? 'text'),
      sha256(typeof input.raw === 'string' ? input.raw : '')
    );
  if (existing) return String(existing.id);
  const id = createId('material');
  db.prepare(
    `INSERT INTO material_sources(id,project_id,owner,title,kind,origin,period,intake_id,visibility,requirement_id,allow_ai,allow_agent)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    reader.project,
    reader.owner!,
    title,
    String(kind),
    origin,
    period,
    intakeId,
    rights.visibility,
    rights.requirementId,
    Number(rights.allowAi),
    Number(rights.allowAgent)
  );
  addVersion(db, id, input, 0);
  return id;
}
export function saveCandidate(
  db: DatabaseSync,
  versionId: string,
  input: Record<string, unknown>,
  method: MaterialFinding['method'],
  fragments: MaterialDetail['fragments'],
  suggestion?: unknown
) {
  const statement = field(input.statement, 1000, '结论'),
    scope = field(input.scope, 600, '适用范围'),
    locator = field(input.locator, 120, '引用位置');
  const quote = field(input.quote, 1500, '引文'),
    match = fragments.find((f) => f.locator === locator);
  if (!match || !match.text.includes(quote)) refuse('引文必须逐字出自所选位置', 422);
  if (suggestion != null && (typeof suggestion !== 'string' || !Object.hasOwn(MEETING_ITEM_LABELS, suggestion)))
    refuse('模型返回未知的纪要分类，请重试', 422);
  const id = createId('finding');
  const saved = db
    .prepare(
      `INSERT INTO material_findings(id,version_id,statement,locator,quote,scope,method)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT(version_id,statement,locator,quote,scope) DO NOTHING`
    )
    .run(id, versionId, statement, locator, quote, scope, method);
  if (saved.changes && typeof suggestion === 'string')
    db.prepare('INSERT INTO material_meeting_items(finding_id,suggestion) VALUES (?,?)').run(id, suggestion);
}
export function targetAccess(db: DatabaseSync, reader: Reader, type: unknown, id: unknown): MaterialReferenceTarget {
  if (typeof id !== 'string' || (type !== 'requirement' && type !== 'work_order')) refuse('引用对象无效', 400);
  if (reader.canViewPrd === false) refuse('无权读取引用对象', 403);
  if (type === 'requirement') {
    if (
      (reader.allowedRequirementIds && !reader.allowedRequirementIds.has(id)) ||
      !db
        .prepare('SELECT 1 FROM requirements WHERE project_id=? AND id=? AND deleted_at IS NULL')
        .get(reader.project, id)
    )
      refuse('找不到可见需求', 404);
  } else {
    const order = db
      .prepare('SELECT * FROM work_orders WHERE project_id=? AND id=?')
      .get(reader.project, id) as unknown as WorkOrderRow | undefined;
    if (!order || foreignWorkOrderReferences(db, reader.project, [order]).size || !workOrderInScope(db, reader, order))
      refuse('找不到可见协作单', 404);
  }
  return { type, id };
}
export function pinIds(db: DatabaseSync, target: MaterialReferenceTarget) {
  const column = target.type === 'requirement' ? 'requirement_id' : 'order_id';
  return db
    .prepare('SELECT finding_id FROM material_pins WHERE ' + column + '=? ORDER BY id')
    .all(target.id)
    .map((row) => String(row.finding_id));
}

// Follow-ups use the normal work-order transaction. Only the reviewed finding is pinned.
export function meetingActionForOrder(db: DatabaseSync, reader: Reader, id: unknown) {
  if (!reader.manager) refuse('需要项目负责人委派待办', 403);
  const [item] = findings(db, reader, { id: field(id, 120, '纪要待办编号') });
  if (!item) refuse('找不到可见的纪要待办', 404);
  if (item.status !== 'confirmed' || item.classification !== 'action') refuse('仅可委派已确认的待办', 409);
  const source = requireSource(db, reader, item.sourceId);
  const row = db.prepare('SELECT order_id FROM material_meeting_items WHERE finding_id=?').get(item.id)!;
  return { id: item.id, requirementId: source.requirementId, orderId: row.order_id as string | null };
}

export function linkMeetingAction(db: DatabaseSync, findingId: string, orderId: string) {
  db.prepare('UPDATE material_meeting_items SET order_id=? WHERE finding_id=? AND order_id IS NULL').run(
    orderId,
    findingId
  );
  db.prepare('INSERT INTO material_pins(finding_id,order_id) VALUES (?,?)').run(findingId, orderId);
}
