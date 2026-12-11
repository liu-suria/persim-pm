import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';

/** Prompt template rows and roles shared by the prompt routes and the work-order brief. */
export type PromptRole =
  | 'product'
  | 'prd'
  | 'prototype'
  | 'rework'
  | 'frontend'
  | 'backend'
  | 'qa'
  | 'research';

export const VALID_PROMPT_ROLES: PromptRole[] = [
  'product',
  'prd',
  'prototype',
  'rework',
  'frontend',
  'backend',
  'qa',
  'research'
];

export interface PromptTemplateRow {
  id: string;
  slug: string;
  role: PromptRole;
  title: string;
  description: string;
  content: string;
  version: number;
  enabled: number;
  updated_at: string;
}

export function mapPromptTemplateRow(row: PromptTemplateRow) {
  return {
    id: row.id,
    slug: row.slug,
    role: row.role,
    title: row.title,
    description: row.description,
    content: row.content,
    version: Number(row.version ?? 1),
    enabled: Boolean(row.enabled),
    updatedAt: row.updated_at
  };
}

// Match the shipped text exactly. Enabling, disabling or editing a built-in must survive upgrades.
const priorContentHashes: Record<string, string | string[]> = {
  prm_product_default: '5b31af7e4a5438f6d0c25e1413315910c448e1a70297cc7ab5176ef3d960561f',
  prm_prd_default: '6530c2a7c3dd7ceaf5026fade67a009b265cae23a6c819e852e393f924ac9327',
  prm_prototype_default: [
    '5f51f0cc93810d794f714e2b47a963fe2e7cb3e5706eb9aec745101cd27c4469',
    '75f63dedb3726df2b5b0e541a6d85657b6f14b1db7f22ea6bdf01bb3a64fe469',
    'f127fd50af5828ccf4d03d20de0199bfc40114d933ec0eaea6ebd6a97c5052c2',
    'f106ba03f023b7fab0b57dda7d136adeb4897e9845d60a92e41485646b50d30b',
    '3c6e7bc75f49f5d8e5162b9e5f5bf7c8a0cd8c1009008a5f3e30f7b052a9e319',
  ],
  prm_rework_default: '765874795994b67206261f1067652f47ec3c1f11e13c5c00847c9f7e7ef72993',
  prm_qa_boundary_verification: [
    'ae1a36e0c424f1604c7fbb9d57a08d4523342bdc0b8652d579a39ce6110afc46',
    '17fb24c0734bece4e0ca34fa587fbe0ae9630a9967d1f063a4150b2afabdd430',
  ],
  prm_ui_copy_humanizer: [
    '1c7c7715429e7fe83248a78f0eddab4a51ac62ab34021765784a9d1b78760354',
    'c71c0a914d50d0ff63b334e5b25659e69ce09aa36ea1d19a9b1ed3f817ab3f21',
  ],
};

export function upgradeBuiltinPrompt(db: DatabaseSync, id: string, content: string, now: string, description?: string) {
  const previous = db.prepare('SELECT content FROM prompt_templates WHERE id=?').get(id);
  const expected = priorContentHashes[id];
  const allowed = Array.isArray(expected) ? expected : expected ? [expected] : [];
  if (previous && previous.content !== content && allowed.includes(sha256(String(previous.content)))) {
    // Conditional on the text just verified, so an edit saved meanwhile is never overwritten.
    if (description !== undefined) {
      db.prepare('UPDATE prompt_templates SET content=?, description=?, version=version+1, updated_at=? WHERE id=? AND content=?')
        .run(content, description, now, id, String(previous.content));
    } else {
      db.prepare('UPDATE prompt_templates SET content=?, version=version+1, updated_at=? WHERE id=? AND content=?')
        .run(content, now, id, String(previous.content));
    }
  }
}
