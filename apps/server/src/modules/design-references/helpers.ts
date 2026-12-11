import type { DatabaseSync } from 'node:sqlite';
import { refuse } from '../../utils/command.js';
import { parseJsonOr } from '../../utils/json.js';
import { readSystemProxyConfig } from '../../utils/outbound.js';

export const DEFAULT_SOURCE_ID = 'src_awesome_design';
export const SAFE_REPO_SEGMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;
export const SAFE_BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/;
export const MAX_INDEX_BYTES = 8 * 1024 * 1024;
export const MAX_DETAIL_BYTES = 256 * 1024;

export interface DesignReferenceSource {
  id: string;
  name: string;
  repoOwner: string;
  repoName: string;
  branch: string;
  indexPath: string;
  skillsPath: string;
  enabled: boolean;
  itemCount: number;
  skillCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DesignReferenceCategoryCount {
  slug: string;
  label: string;
  count: number;
}

export interface DesignReferenceListItem {
  id: string;
  sourceId: string | null;
  externalId: string;
  title: string;
  category: string;
  categoryZh: string;
  categorySlug: string;
  creator: string;
  sourceUrl: string;
  cardUrl: string;
  posterUrl: string;
  videoUrl: string;
  filePath: string;
  tags: string[];
  tagsZh: string[];
  summary: string;
  hasDetail: boolean;
  detailFetchedAt: string | null;
  isCustom: boolean;
  pinned: boolean;
  pinNote: string;
  updatedAt: string;
}

export interface DesignReferenceDetail extends DesignReferenceListItem {
  detailMarkdown: string;
}

export interface CuratedDesignSkill {
  id: string;
  sourceId: string;
  externalId: string;
  name: string;
  category: string;
  categoryZh: string;
  author: string;
  repo: string;
  url: string;
  summary: string;
  updatedAt: string;
}

export interface SourceRow {
  id: string;
  name: string;
  repo_owner: string;
  repo_name: string;
  branch: string;
  index_path: string;
  skills_path: string;
  enabled: number;
  item_count: number;
  skill_count: number;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReferenceRow {
  id: string;
  source_id: string | null;
  external_id: string;
  title: string;
  category: string;
  category_zh: string;
  category_slug: string;
  creator: string;
  source_url: string;
  card_url: string;
  poster_url: string;
  video_url: string;
  file_path: string;
  tags_json: string;
  tags_zh_json: string;
  summary: string;
  detail_markdown: string;
  detail_fetched_at: string | null;
  is_custom: number;
  updated_at: string;
  pinned?: number;
  pin_note?: string | null;
}

export interface SkillRow {
  id: string;
  source_id: string;
  external_id: string;
  name: string;
  category: string;
  category_zh: string;
  author: string;
  repo: string;
  url: string;
  summary: string;
  updated_at: string;
}

export function mapSourceRow(row: SourceRow): DesignReferenceSource {
  return {
    id: row.id,
    name: row.name,
    repoOwner: row.repo_owner,
    repoName: row.repo_name,
    branch: row.branch,
    indexPath: row.index_path,
    skillsPath: row.skills_path,
    enabled: Boolean(row.enabled),
    itemCount: Number(row.item_count ?? 0),
    skillCount: Number(row.skill_count ?? 0),
    lastSyncedAt: row.last_synced_at ?? null,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function mapReferenceListItem(row: ReferenceRow): DesignReferenceListItem {
  const tags = parseJsonOr<string[]>(row.tags_json, []);
  const tagsZh = parseJsonOr<string[]>(row.tags_zh_json, []);
  return {
    id: row.id,
    sourceId: row.source_id ?? null,
    externalId: row.external_id,
    title: row.title,
    category: row.category,
    categoryZh: row.category_zh,
    categorySlug: row.category_slug,
    creator: row.creator,
    sourceUrl: row.source_url,
    cardUrl: row.card_url,
    posterUrl: row.poster_url,
    videoUrl: row.video_url,
    filePath: row.file_path,
    tags: Array.isArray(tags) ? tags.map(String) : [],
    tagsZh: Array.isArray(tagsZh) ? tagsZh.map(String) : [],
    summary: row.summary,
    hasDetail: Boolean(row.detail_markdown && row.detail_markdown.trim()),
    detailFetchedAt: row.detail_fetched_at ?? null,
    isCustom: Boolean(row.is_custom),
    pinned: Boolean(row.pinned),
    pinNote: row.pin_note ?? '',
    updatedAt: row.updated_at
  };
}

export function mapSkillRow(row: SkillRow): CuratedDesignSkill {
  return {
    id: row.id,
    sourceId: row.source_id,
    externalId: row.external_id,
    name: row.name,
    category: row.category,
    categoryZh: row.category_zh,
    author: row.author,
    repo: row.repo,
    url: row.url,
    summary: row.summary,
    updatedAt: row.updated_at
  };
}

export function cleanText(value: unknown, maxLen = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function cleanStringArray(value: unknown, maxItems = 30, maxLen = 60): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = cleanText(item, maxLen);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function validateSafeRelativePath(raw: string, fieldLabel: string, allowEmpty = false): string {
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed) {
    if (allowEmpty) return '';
    refuse(`${fieldLabel}不能为空`, 400);
  }
  if (trimmed.length > 300 || trimmed.includes('..') || /[\r\n\0\\]/.test(trimmed)) {
    refuse(`${fieldLabel}路径格式无效`, 400);
  }
  return trimmed;
}

export function validateOptionalHttpUrl(raw: unknown, fieldLabel: string): string {
  const value = cleanText(raw, 1000);
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) {
    refuse(`${fieldLabel}必须以 http:// 或 https:// 开头`, 400);
  }
  return value;
}

export function buildGithubRawUrl(owner: string, repo: string, branch: string, filePath: string): string {
  const cleanPath = filePath.replace(/^\/+/, '');
  const encodedBranch = branch.split('/').map(encodeURIComponent).join('/');
  const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranch}/${encodedPath}`;
}

export function activeGithubProxyUrl(db: DatabaseSync): string | undefined {
  const cfg = readSystemProxyConfig(db);
  return cfg.proxyForGithub && cfg.proxyUrl ? cfg.proxyUrl : undefined;
}
