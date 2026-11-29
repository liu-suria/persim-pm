import type { PublishedAcceptanceItem } from '../requirements/acceptance-items.js';
/** Print-ready spec pack HTML: one generator for the live workbench data and the active review snapshot. */
import type { DatabaseSync } from 'node:sqlite';
import { escapeHtml } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { snapshotRows } from './snapshot-rows.js';
import { snapshotConfirmedPrd, snapshotDocument, snapshotFile, type activeReviewSnapshot } from './snapshot-content.js';

type ReviewSnapshot = NonNullable<ReturnType<typeof activeReviewSnapshot>>;

function acceptanceHtml(db: DatabaseSync, snapshot: ReviewSnapshot | undefined, requirementId: string, hash?: string): string {
  if (!snapshot) return '创建正式快照后提供结构化验收清单。';
  if (!hash) return '此快照当时未记录结构化验收清单。';
  const bytes = snapshotFile(db, snapshot.id, 'documents/acceptance/' + requirementId);
  if (!bytes) return '此快照的验收清单文件缺失。';
  const items = JSON.parse(bytes.toString()) as PublishedAcceptanceItem[];
  const statuses: Record<string, string> = { pending: '待验证', passed: '已通过', failed: '未通过', waived: '已豁免' };
  return items.length ? '<ol>' + items.map(item => {
    const steps = [['前提', item.givenText], ['操作', item.whenText], ['预期', item.thenText]]
      .filter(([, value]) => value).map(([label, value]) => `<div>${label}：${escapeHtml(value)}</div>`).join('');
    return `<li><strong>${escapeHtml(item.title)}</strong> · ${escapeHtml(statuses[item.status] ?? item.status)}${steps}</li>`;
  }).join('') + '</ol>' : '此快照创建时有 0 条结构化验收条目。';
}

export interface SpecPackOptions {
  includeContracts?: boolean;
  /** Requirement id or code; limits the pack to that requirement, its pages and its contracts. */
  requirementId?: string;
  /** Active review snapshot: frozen requirements, pages, endpoints and PRDs are read from it. */
  snapshot?: ReviewSnapshot;
  /** Reviewer scope: only these requirements (and their pages / contracts) are included. */
  allowedReqIds?: Set<string> | null;
  /** Requirement rows the caller already loaded (same source as above), so they are not read twice. */
  requirements?: Array<Record<string, unknown>>;
}

export function buildSpecPackHtml(
  db: DatabaseSync,
  project: Record<string, unknown>,
  options: SpecPackOptions = {}
): string {
  const projectId = String(project.id);
  const { snapshot, allowedReqIds } = options;
  const catalog = snapshot?.manifest.catalog;
  // v2.15: the two former copies titled section 4 differently; each keeps its wording.
  const contractsHeading = snapshot || allowedReqIds ? '四、已发布 OpenAPI 接口契约' : '四、已发布 OpenAPI 契约';
      const endpoints = (catalog?.endpoints ??
        (db
          .prepare('SELECT * FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
          .all(projectId) as Array<Record<string, unknown>>)) as Array<Record<string, unknown>>;
      const endpointMap = new Map(endpoints.map((ep) => [String(ep.id), String(ep.name)]));

      const rawReqs = options.requirements ?? (snapshot
        ? snapshotRows(snapshot, 'requirements')
        : (db
            .prepare('SELECT * FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY code ASC')
            .all(projectId) as Array<Record<string, unknown>>));

      const scopedReqs = allowedReqIds
        ? rawReqs.filter((r) => allowedReqIds.has(String(r.id)))
        : rawReqs;
      const reqFilter = options.requirementId?.trim() || '';
      const matchedReq = reqFilter
        ? scopedReqs.find(
            (r) =>
              String(r.id).toLowerCase() === reqFilter.toLowerCase() ||
              String(r.code).toLowerCase() === reqFilter.toLowerCase()
          )
        : undefined;
      const reqs = reqFilter ? (matchedReq ? [matchedReq] : []) : scopedReqs;
      const scopedReqId = matchedReq ? String(matchedReq.id) : null;
      const reqMap = new Map(scopedReqs.map((r) => [String(r.id), `${r.code} ${r.title}`]));

      // A single-requirement pack only reads that requirement's pages and contracts.
      const rawPages = reqFilter && !scopedReqId
        ? []
        : snapshot
        ? snapshotRows(snapshot, 'pages', scopedReqId ?? undefined)
        : scopedReqId
        ? (db
            .prepare('SELECT * FROM pages WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, code ASC')
            .all(projectId, scopedReqId) as Array<Record<string, unknown>>)
        : (db
            .prepare('SELECT * FROM pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, code ASC')
            .all(projectId) as Array<Record<string, unknown>>);
      const pages = rawPages.filter((pg) => {
        const rid = String(pg.requirement_id ?? '');
        if (allowedReqIds && !allowedReqIds.has(rid)) return false;
        if (reqFilter) return scopedReqId !== null && rid === scopedReqId;
        return true;
      });

      const allContracts = options.includeContracts === false || (reqFilter && !scopedReqId)
        ? []
        : scopedReqId
        ? (db
            .prepare(
              `SELECT * FROM api_contracts WHERE project_id = ? AND status = 'published'
                 AND (requirement_id = ? OR requirement_id IS NULL) ORDER BY updated_at DESC, id DESC`
            )
            .all(projectId, scopedReqId) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              `SELECT * FROM api_contracts WHERE project_id = ? AND status = 'published' ORDER BY updated_at DESC, id DESC`
            )
            .all(projectId) as Array<Record<string, unknown>>);
      const contracts = allContracts.filter((c) => {
        const rid = c.requirement_id ? String(c.requirement_id) : null;
        if (allowedReqIds && rid && !allowedReqIds.has(rid)) return false;
        if (reqFilter) return scopedReqId !== null && (rid === null || rid === scopedReqId);
        return true;
      });

      const acceptanceHashes = new Map(snapshot?.manifest.requirements?.map(item => [item.id, item.acceptanceHash]));
      const reqSectionsHtml = reqs
        .map((r) => {
          let prdText = '（暂无 PRD 正文）';
          let sourceTag = '空';
          if (snapshot?.manifest.confirmedOnly) {
            prdText = snapshotDocument(db, projectId, snapshot, 'requirements', String(r.id));
            sourceTag = `快照 ${snapshot.versionLabel} · 定稿 v${r.confirmed_version}`;
          } else if (snapshot) {
            // Preserve the historical delivery contract for snapshots that could include drafts.
            const confirmed = Number(r.confirmed_version ?? 0);
            if (confirmed > 0) {
              // The snapshot may have frozen a newer working draft on top of the confirmed version;
              // the delivery pack carries the confirmed text itself (milestones are immutable).
              // Frozen with the snapshot (v2.18.2+), else the immutable milestone. Never the frozen
              // working text: it may be a later draft. Older snapshots whose requirement has since
              // been purged say so instead of exporting different text than before.
              const frozenConfirmed = snapshotConfirmedPrd(db, snapshot, String(r.id));
              const ms = frozenConfirmed === null
                ? (db
                    .prepare(
                      `SELECT content FROM milestones WHERE entity_type = 'requirement_prd' AND entity_id = ? AND version = ?`
                    )
                    .get(String(r.id), confirmed) as { content: string } | undefined)
                : undefined;
              const text = frozenConfirmed ?? ms?.content;
              if (text !== undefined) {
                prdText = text || '（暂无 PRD 正文）';
                sourceTag = `快照 ${snapshot.versionLabel} · 定稿 v${confirmed}`;
              } else {
                prdText = `（定稿 v${confirmed} 的正文已不可用：该需求的定稿记录已被彻底删除。请重新发布版本后再导出）`;
                sourceTag = `快照 ${snapshot.versionLabel} · 定稿正文缺失`;
              }
            } else {
              prdText = '（该需求在本版本发布时尚未定稿，交付包不含 PRD 草稿正文）';
              sourceTag = `快照 ${snapshot.versionLabel} · 未定稿`;
            }
          } else {
            const ms = db
              .prepare(
                `SELECT content, version, label FROM milestones WHERE entity_type = 'requirement_prd' AND entity_id = ? ORDER BY version DESC LIMIT 1`
              )
              .get(String(r.id)) as { content: string; version: number; label: string } | undefined;
            // A delivery pack carries confirmed content only (the page promises "当前已定稿"); a
            // requirement that was never confirmed contributes its heading, not its working draft.
            prdText = ms?.content ?? '（该需求尚未定稿，交付包不含 PRD 草稿正文）';
            sourceTag = ms ? `定稿 v${ms.version} (${ms.label})` : '未定稿';
          }
          const epName = r.endpoint_id ? endpointMap.get(String(r.endpoint_id)) ?? '-' : '通用';
          return `<article class="block" data-requirement-id="${escapeHtml(String(r.id))}">
          <h3>${escapeHtml(String(r.code))} · ${escapeHtml(String(r.title))}</h3>
          <div class="meta">
            <span>端：${escapeHtml(epName)}</span>
            <span>状态：${escapeHtml(String(r.status ?? ''))}</span>
            <span>优先级：${escapeHtml(String(r.priority ?? '').toUpperCase())}</span>
            <span>版本来源：${escapeHtml(sourceTag)}</span>
            ${r.prd_score !== null && r.prd_score !== undefined ? `<span>CPO 评分：${escapeHtml(String(r.prd_score))}</span>` : ''}
          </div>
          ${r.summary ? `<p class="summary">${escapeHtml(String(r.summary))}</p>` : ''}
          <pre class="doc">${escapeHtml(prdText)}</pre>
          <h4>结构化验收清单</h4>
          ${acceptanceHtml(db, snapshot, String(r.id), acceptanceHashes.get(String(r.id)))}
        </article>`;
        })
        .join('\n');

      const pagesRowsHtml = pages
        .map((pg) => {
          const epName = pg.endpoint_id ? endpointMap.get(String(pg.endpoint_id)) ?? '-' : '-';
          const reqLabel = reqMap.get(String(pg.requirement_id)) ?? '-';
          return `<tr>
          <td>${escapeHtml(String(pg.code))}</td>
          <td>${escapeHtml(String(pg.title))}</td>
          <td>${escapeHtml(epName)}</td>
          <td>${escapeHtml(reqLabel)}</td>
          <td><code>${escapeHtml(String(pg.entry_file ?? 'index.html'))}</code></td>
          <td>v${escapeHtml(String(pg.confirmed_version ?? 0))}</td>
        </tr>`;
        })
        .join('\n');

      const contractsHtml = contracts.length
        ? contracts
            .map((c) => {
              let pathsList = '';
              try {
                const arr = JSON.parse(String(c.paths_summary_json ?? '[]')) as Array<{
                  method?: string;
                  path?: string;
                  summary?: string;
                }>;
                if (Array.isArray(arr) && arr.length > 0) {
                  pathsList = `<ul>${arr
                    .map(
                      (p) =>
                        `<li><strong>${escapeHtml(String(p.method ?? '').toUpperCase())}</strong> <code>${escapeHtml(String(p.path ?? ''))}</code>${p.summary ? ` — ${escapeHtml(String(p.summary))}` : ''}</li>`
                    )
                    .join('')}</ul>`;
                }
              } catch {
                pathsList = '';
              }
              return `<article class="block">
              <h3>${escapeHtml(String(c.title))} <span class="badge">v${escapeHtml(String(c.version))} · ${escapeHtml(String(c.format).toUpperCase())}</span></h3>
              <div class="meta"><span>接口数量：${escapeHtml(String(c.endpoint_count ?? 0))}</span><span>更新时间：${escapeHtml(String(c.updated_at))}</span></div>
              ${pathsList}
              <pre class="doc">${escapeHtml(String(c.spec_text ?? ''))}</pre>
            </article>`;
            })
            .join('\n')
        : '<p class="muted">暂无已发布的 OpenAPI 接口契约。</p>';

      const brandColor = /^#[0-9a-fA-F]{6}$/.test(String(project.brand_color ?? ''))
        ? String(project.brand_color)
        : '#4F46E5';
      const scopeLabel = matchedReq
        ? `${String(matchedReq.code)} · ${String(matchedReq.title)}`
        : reqFilter
          ? reqFilter
          : '';
      const pageTitleText = scopeLabel
        ? `${String(project.name)} (${scopeLabel}) - 产品规格包 (Spec Pack)`
        : `${String(project.name)} - 完整产品规格包 (Spec Pack)`;

      return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitleText)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.65; }
    .container { max-width: 960px; margin: 0 auto; padding: 32px 24px 64px; background: #fff; }
    header.hero { border-left: 6px solid ${brandColor}; padding: 8px 0 8px 20px; margin-bottom: 32px; }
    header.hero h1 { margin: 0 0 6px; font-size: 28px; }
    header.hero p { margin: 4px 0; color: #475569; }
    section { margin-top: 32px; }
    h2 { font-size: 20px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 16px; color: #1e293b; }
    h3 { font-size: 16px; margin: 0 0 8px; color: #0f172a; }
    .meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; color: #64748b; margin-bottom: 10px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #eef2ff; color: #4338ca; font-size: 12px; font-weight: 600; }
    .block { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; margin-bottom: 16px; page-break-inside: avoid; }
    .summary { margin: 6px 0 12px; color: #334155; font-size: 14px; }
    pre.doc { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; margin: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    .muted { color: #64748b; font-size: 14px; }
    @media print {
      body { background: #fff; }
      .container { max-width: none; padding: 0; }
      section { page-break-before: auto; }
      .block { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <h1>${escapeHtml(String(project.name))}</h1>
      ${project.company ? `<p><strong>所属组织：</strong>${escapeHtml(String(project.company))}</p>` : ''}
      ${project.summary ? `<p>${escapeHtml(String(project.summary))}</p>` : ''}
      <p class="muted">导出时间：${escapeHtml(nowIso())}${snapshot ? ` · 评审快照：${escapeHtml(snapshot.versionLabel)}` : ''}${scopeLabel ? ` · 导出范围：${escapeHtml(scopeLabel)}` : ''} · 需求数：${reqs.length} · 页面数：${pages.length} · 已发布契约：${contracts.length}</p>
      <p>需求正文取自定稿。验收条目及验证状态取自快照创建时，页面仅列清单。草稿正文和可运行的原型资源不随包交付。接口契约取自导出时已发布的版本。</p>
    </header>

    <section>
      <h2>一、业务端清单（Endpoints）</h2>
      ${
        endpoints.length
          ? `<table><thead><tr><th>编码</th><th>名称</th><th>形态</th><th>技术栈</th></tr></thead><tbody>${endpoints
              .map(
                (ep) =>
                  `<tr><td><code>${escapeHtml(String(ep.code))}</code></td><td>${escapeHtml(String(ep.name))}</td><td>${escapeHtml(String(ep.kind))}</td><td>${escapeHtml(String(ep.tech_stack ?? ''))}</td></tr>`
              )
              .join('')}</tbody></table>`
          : '<p class="muted">暂无端定义。</p>'
      }
    </section>

    <section>
      <h2>二、需求与 PRD 规格（Requirements &amp; PRDs）</h2>
      ${reqSectionsHtml || '<p class="muted">暂无需求条目。</p>'}
    </section>

    <section>
      <h2>三、原型页面清单（Pages Inventory）</h2>
      ${
        pages.length
          ? `<table><thead><tr><th>编码</th><th>页面标题</th><th>所属端</th><th>关联需求</th><th>入口文件</th><th>定稿版本</th></tr></thead><tbody>${pagesRowsHtml}</tbody></table>`
          : '<p class="muted">暂无原型页面。</p>'
      }
    </section>

    <section>
      <h2>${contractsHeading}（Published API Contracts）</h2>
      ${contractsHtml}
    </section>
  </div>
</body>
</html>`;
}
