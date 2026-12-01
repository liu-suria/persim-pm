import type { DatabaseSync } from 'node:sqlite';
import { MEETING_ITEM_LABELS, type MaterialFinding } from '@persim/shared';
import type { AgentContentScope } from '../auth/content-scope.js';
import { untrustedMaterial } from '../../utils/untrusted-material.js';
import { findings, pinIds } from './library.js';

export function signedMaterialIds(db: DatabaseSync, project: string, order: string) {
  return findings(db, { project, external: true }, { pins: pinIds(db, { type: 'work_order', id: order }) })
    .filter((f) => f.status === 'confirmed')
    .map((f) => f.id);
}
export function citedEvidence(items: MaterialFinding[]): string {
  if (!items.length) return '';
  return (
    '\n\n## 项目知识与原始依据\n' +
    items
      .map((item) => {
        const decision =
          item.classification === 'decision'
            ? `（已拍板 · ${item.decisionMaker} · ${item.effectiveOn} 生效）`
            : item.classification
              ? '（' + MEETING_ITEM_LABELS[item.classification] + '）'
              : '';
        return untrustedMaterial(
          [
            `[${item.id}] ${item.statement}${decision}`,
            '适用范围：' + item.scope,
            `来源：${item.title} v${item.version} · ${item.locator} · ${item.origin} ${item.period}`,
            '引文：' + item.quote,
            '状态：' + (item.status === 'superseded' ? '后续已有替代结论' : '已确认')
          ].join('\n')
        );
      })
      .join('\n')
  );
}
export function materialBriefSection(db: DatabaseSync, project: string, access: AgentContentScope, ids: string[]) {
  return ids.length ? citedEvidence(findings(db, { project, ...access, external: true }, { pins: ids })) : '';
}
