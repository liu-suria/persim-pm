import type { FastifyInstance } from 'fastify';
import type { MaterialDetail, MaterialFragment } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { loadActiveLlmConfig } from '../builtin-ai/model-config.js';
import { untrustedPolicy } from '../../utils/untrusted-material.js';

import { ANALYSIS_LEASE_MS, requireSource, saveCandidate, type Reader } from './library.js';
import { errorText } from '@persim/shared';
import { refuse } from '../../utils/command.js';

const basePrompt =
  untrustedPolicy +
  ' 按所给资料类别，从原文片段提取最多六条可核对的候选知识。只返回 JSON {"items":[{"statement":"一条陈述","scope":"适用时间、人群、限制或待核实的问题","locator":"原片段编号","quote":"逐字引文"}]}。无依据时返回空数组。经营数据保留口径与分母。区分战略提议与已决定事项、客户原话与因果推断。';
function batches(fragments: MaterialFragment[]) {
  const result: MaterialFragment[][] = [];
  let size = 0;
  for (const fragment of fragments) {
    if (fragment.text.length > 12500) refuse('单段超出分析窗口，请在新版本中分段；原件已完整保存', 422);
    if (!result.length || size + fragment.text.length + 80 > 14000) {
      result.push([]);
      size = 0;
    }
    result[result.length - 1].push(fragment);
    size += fragment.text.length + 80;
  }
  return result;
}

const pendingAnalyses = new Set<Promise<void>>();

export async function drainMaterialAnalyses(): Promise<void> {
  while (pendingAnalyses.size > 0) {
    await Promise.allSettled([...pendingAnalyses]);
  }
}

export function startAnalysis(
  app: FastifyInstance,
  reader: Reader,
  material: MaterialDetail,
  track?: (work: Promise<void>) => void
) {
  const { source, version } = material;
  if (!source.allowAi) refuse('提交者尚未授权将资料发送给配置的模型', 403);
  if (version.parseError) refuse(version.parseError, 422);
  const prompt =
    source.kind === 'strategy'
      ? basePrompt +
        ' 对纪要按不同事项逐条提取。在每个候选中用 suggestion 标记 decision（明确拍板）、proposal（讨论或待拍板）、action（承诺的后续动作）。' +
        '在陈述或适用范围中保留原话里的责任人、交付物与约定时间。负责人、日期或结果缺失时写明待确认，禁止推定。'
      : basePrompt;
  const model = loadActiveLlmConfig(app, reader.project);
  if (!model) refuse('尚未配置可用模型，资料已保存，可以手工整理或稍后重试', 503);
  const key = sha256(
    JSON.stringify([version.digest, model.integrationId, model.model, model.baseUrl, prompt, source.kind])
  );
  const parts = batches(material.fragments);
  if (parts.length > 12) refuse('本版超过单次 12 组分析预算，请按主题分卷；原件仍可查阅', 422);
  const token = createId('extraction');
  const started = runTransaction(app.db, () => {
    const row = app.db
      .prepare('SELECT analysis,analysis_key,started_at FROM material_versions WHERE id=?')
      .get(version.id)!;
    if (row.analysis === 'done' && row.analysis_key === key) return false;
    if (row.analysis === 'running' && Date.now() - Date.parse(String(row.started_at)) < ANALYSIS_LEASE_MS) return false;
    const active = app.db
      .prepare(
        `SELECT count(*) AS n FROM material_versions v JOIN material_sources s ON s.id=v.source_id
      WHERE s.project_id=? AND v.analysis='running' AND v.started_at>?`
      )
      .get(reader.project, new Date(Date.now() - ANALYSIS_LEASE_MS).toISOString());
    if (Number(active?.n) >= 2) refuse('本项目正在处理两份资料，请稍后重试', 429);
    app.db
      .prepare(
        "UPDATE material_versions SET analysis='running',message=?,analysis_token=?,analysis_key=?,started_at=? WHERE id=?"
      )
      .run('等待提取', token, key, nowIso(), version.id);
    return true;
  });
  if (!started) return;
  async function work() {
    const candidates: Record<string, unknown>[] = [];
    try {
      for (const [index, part] of parts.entries()) {
        requireSource(app.db, reader, source.id, true);
        const authorized = app.db
          .prepare(
            `SELECT 1 FROM material_sources s JOIN material_versions v ON s.id=v.source_id
          WHERE v.id=? AND v.analysis_token=? AND s.allow_ai=1 AND s.revision=?`
          )
          .get(version.id, token, source.revision);
        if (!authorized) throw new Error('资料授权已改变，请重新核对后再分析');
        app.db
          .prepare('UPDATE material_versions SET message=?,started_at=? WHERE id=? AND analysis_token=?')
          .run('分析第 ' + (index + 1) + ' / ' + parts.length + ' 组', nowIso(), version.id, token);
        const result = await callBuiltinLlmJson(
          { ...model!, fallbackConfigs: [] },
          {
            systemPrompt: prompt,
            userPrompt: JSON.stringify({ kind: source.kind, period: source.period, fragments: part }),
            temperature: 0,
            maxTokens: 2400,
            timeoutMs: 45000,
            requireStop: true
          }
        );
        if (!result.ok || !Array.isArray(result.parsed.items) || result.parsed.items.length > 6)
          throw new Error('模型未返回完整候选，请重试');
        for (const item of result.parsed.items) {
          if (
            !item ||
            typeof item !== 'object' ||
            !part.some(
              (f) => f.locator === item.locator && typeof item.quote === 'string' && f.text.includes(item.quote)
            )
          )
            throw new Error('引用无法定位，未保存本批候选');
          candidates.push(item);
        }
      }
      runTransaction(app.db, () => {
        requireSource(app.db, reader, source.id, true);
        const updated = app.db
          .prepare(
            `UPDATE material_versions SET analysis='done',message=?,analysis_token=NULL
          WHERE id=? AND analysis_token=? AND source_id IN (SELECT id FROM material_sources WHERE allow_ai=1 AND revision=?)`
          )
          .run(
            '已分析全部 ' + parts.length + ' 组，提取 ' + candidates.length + ' 条候选',
            version.id,
            token,
            source.revision
          );
        if (!updated.changes) throw new Error('资料授权已改变，请重新分析');
        for (const item of candidates)
          saveCandidate(
            app.db,
            version.id,
            item,
            'ai',
            material.fragments,
            source.kind === 'strategy' ? item.suggestion : undefined
          );
      });
    } catch (error) {
      app.db
        .prepare(
          "UPDATE material_versions SET analysis='failed',message=?,analysis_token=NULL WHERE id=? AND analysis_token=?"
        )
        .run(errorText(error, '分析失败，可重试'), version.id, token);
    }
  }
  const promise = work();
  pendingAnalyses.add(promise);
  void promise.finally(() => pendingAnalyses.delete(promise));
  track?.(promise);
}
