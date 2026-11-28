import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { nowIso, sha256 } from '../../utils/ids.js';
import { ensureBaselineRuleVersion, snapshotRuleVersion, type KnowledgeRuleRow } from './knowledge-service.js';
import { BUILTIN_KNOWLEDGE_RULES } from './product-methods.js';

// Historical SHA-256 values of the shipped Markdown, indexed by stable rule ID.
const previousContent: Record<string, readonly string[]> = {
  knw_builtin_v271_endpoint_delivery: ['8247db1d6819a479ab1f0d70443b8a4c2357be4e37ba76cfcd9ad95f6e6f89d6'],
  task_discovery_problem: ['b984ddf7e2b60b591b6c2a639be146c540d6bc3953d294acd8eec2b219855b60'],
  task_discovery_choice: ['d407f8bc106c4df1b785937ceb5ff75eccb7ea452ac999d0d3d0569f96a59cbe'],
  task_discovery_metric: ['53d752fb76b50cf3bb8a685ede24ae762fd6057dd9482e1b58542b429bb5e8ea'],
  task_prd_state: [
    '971dbf740deeb7972d1b57a70ac8e1c22faad5813bd80cbe1363e522b86ae68d',
    '807663b09d41c40e640d2ba475e6ddd1d17fe23480e02e5af6ceda25b54b7d6c',
  ],
  task_prd_data: ['2d17360e2940c57d8a30ef459fd28ab23e518c3a9a9e44e345509d3f0f0674a9'],
  task_prototype_interaction: ['aa47e311666d3e404a75650fe13bf87050798f13e1366cecab291baf01d1a791'],
  task_prototype_states: ['47db398e7df9b967b68902cc86297d7b13c63e9fb99727810615d0c73c09df29'],
  task_engineering_contract: ['628f1bd8a0100ba4dbf102f47bdb2505e938b1875d69e35a44712651fe478dfd'],
  task_engineering_plan: ['0eb2e6ba2f8db1591bad3b836e491fa9d19c1373fd298724ee9a504e2cf73063'],
  task_review_trace: ['c1ee0f218ef55d7c0722ae0982481b6fcdc4afa874b03bf401eba62f83a3fc9c'],
  task_release_readiness: ['ff2c79a499cea2ff2901ca15de5385b43268a4c0272a31778da9e619cdb26515'],
  task_release_recovery: [
    '923c683e29cb460029b96e3f0ffb27ec2db929b40ea76d97390175827c3ee214',
    'c694521abd4cf88d227c8966485d430f677839f19150e5f78d9918ffe5e69830',
  ],
  task_learn_outcomes: ['ac9896ca49c591abeda46867b75d0d5372f241c242d83653ccc85f27ba7d605f'],
};

export function installBuiltinRules(db: DatabaseSync): void {
  runTransaction(db, () => {
    const ts = nowIso();
    const stageKey = 'product-method-stages-v1';
    // Advance this key when extending previousContent for a new revision.
    const contentKey = 'product-method-content-v2';
    const migrated = db.prepare('SELECT 1 FROM persim_meta WHERE key = ?');
    const assignStages = !migrated.get(stageKey);
    const reviseContent = !migrated.get(contentKey);
    const insert = db.prepare(`INSERT OR IGNORE INTO knowledge_rules
      (id, project_id, scope, category, title, content, enabled, updated_at, task_stage)
      VALUES (?, NULL, 'global', ?, ?, ?, 1, ?, ?)`);
    const read = db.prepare(`SELECT * FROM knowledge_rules WHERE id = ? AND title = ? AND category = ?
      AND scope = 'global' AND project_id IS NULL`);
    // A local actor can be named "system". Bulk resets leave a snapshot on each affected rule.
    const localEdit = db.prepare(`SELECT 1 FROM audit_logs WHERE entity_type = 'knowledge_rule' AND entity_id = ?
        AND action IN ('knowledge_rule.update', 'knowledge_rule.rollback', 'knowledge_rule.reset')
      UNION ALL SELECT 1 FROM rule_versions WHERE rule_id = ? AND (changed_by <> 'system' OR
        reason NOT IN ('内置 v2.7.1 基线初始化', '内置规则基线', '初始基线快照', '更新端视口和 MCP 引用说明', '更新内置产品规则正文'))
      LIMIT 1`);
    const setStage = db.prepare('UPDATE knowledge_rules SET task_stage = ? WHERE id = ?');
    const setContent = db.prepare('UPDATE knowledge_rules SET content = ?, updated_at = ? WHERE id = ?');

    for (const seed of BUILTIN_KNOWLEDGE_RULES) {
      if (insert.run(seed.id, seed.category, seed.title, seed.content, ts, seed.scene).changes) {
        snapshotRuleVersion(db, seed, '内置规则基线', 'system');
        continue;
      }
      if (!assignStages && !reviseContent) continue;
      const row = read.get(seed.id, seed.title, seed.category) as unknown as KnowledgeRuleRow | undefined;
      if (!row) continue;
      const legacyStage = assignStages && row.task_stage === null;
      if (!legacyStage && row.task_stage !== seed.scene) continue;
      const needsRevision = row.content !== seed.content;
      if (needsRevision && !previousContent[seed.id]?.includes(sha256(row.content))) continue;
      // Older releases had no stage. Re-enabling a legacy rule must retain its intended reach.
      if (legacyStage) setStage.run(seed.scene, seed.id);
      if (!needsRevision || !reviseContent || !row.enabled || row.enforced_by_guard_id || localEdit.get(seed.id, seed.id)) continue;
      ensureBaselineRuleVersion(db, row, 'system');
      setContent.run(seed.content, ts, seed.id);
      snapshotRuleVersion(db, seed, '更新内置产品规则正文', 'system');
    }

    const mark = db.prepare('INSERT INTO persim_meta(key, value, updated_at) VALUES (?, ?, ?)');
    if (assignStages) mark.run(stageKey, '1', ts);
    if (reviseContent) mark.run(contentKey, '1', ts);
  });
}
