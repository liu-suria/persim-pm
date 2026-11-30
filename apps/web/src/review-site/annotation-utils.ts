import { requestJson } from '../lib/api/client';
import type {
  ReviewAnnotation,
  ReviewAnnotationComment,
  SelectionTarget,
} from './types';

export type AnnotationCategory = 'feedback' | 'question' | 'blocker' | 'copy' | (string & {});

export const ANNOTATION_CATEGORIES: Array<{
  id: AnnotationCategory;
  label: string;
  activeClass: string;
}> = [
  { id: 'feedback', label: '建议', activeClass: 'border-[#0f172a] bg-[#0f172a] text-white' },
  { id: 'question', label: '问题', activeClass: 'border-sky-600 bg-sky-600 text-white' },
  { id: 'blocker', label: '阻塞 Bug', activeClass: 'border-rose-600 bg-rose-600 text-white' },
  { id: 'copy', label: '文案', activeClass: 'border-violet-600 bg-violet-600 text-white' },
];

export function prototypePinScope(anchor: string | null | undefined): string {
  const index = anchor?.indexOf('· pin:') ?? -1;
  return index > 0 ? anchor!.slice(0, index).trim() : '';
}

export function parsePinFromAnchor(anchorText: string): { xPct: number; yPct: number } | null {
  const m = anchorText.match(/pin:(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const xPct = Number(m[1]);
  const yPct = Number(m[2]);
  if (Number.isNaN(xPct) || Number.isNaN(yPct)) return null;
  return { xPct, yPct };
}

function normalizeComment(raw: Record<string, unknown>): ReviewAnnotationComment {
  return {
    id: String(raw.id ?? ''),
    annotationId: String(raw.annotationId ?? raw.annotation_id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    authorName: String(raw.authorName ?? raw.author_name ?? '成员'),
    authorRole: (raw.authorRole ?? raw.author_role ?? null) as string | null,
    content: String(raw.content ?? ''),
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizeReviewAnnotation(raw: Record<string, unknown>): ReviewAnnotation {
  const targetType = String(raw.targetType ?? raw.target_type ?? 'page');
  const pageId = (raw.pageId ?? raw.page_id ?? null) as string | null;
  const workOrderId = (raw.workOrderId ?? raw.work_order_id ?? null) as string | null;
  const targetId = (raw.targetId ?? raw.target_id ?? null) as string | null;
  const anchorText = String(raw.anchorText ?? raw.anchor_text ?? '');
  const rawX = raw.xPct ?? raw.x_pct;
  const rawY = raw.yPct ?? raw.y_pct;
  const parsedPin = parsePinFromAnchor(anchorText);
  const xPct =
    rawX !== null && rawX !== undefined && !Number.isNaN(Number(rawX))
      ? Number(rawX)
      : parsedPin?.xPct ?? null;
  const yPct =
    rawY !== null && rawY !== undefined && !Number.isNaN(Number(rawY))
      ? Number(rawY)
      : parsedPin?.yPct ?? null;
  const rawComments = Array.isArray(raw.comments)
    ? (raw.comments as Array<Record<string, unknown>>).map(normalizeComment)
    : [];

  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    pageId,
    workOrderId,
    targetType,
    targetId: targetId ?? pageId ?? (anchorText || null),
    category: String(raw.category ?? 'feedback'),
    anchorText,
    xPct,
    yPct,
    content: String(raw.content ?? ''),
    status: String(raw.status ?? 'open'),
    authorName: String(raw.authorName ?? raw.author_name ?? '评审人'),
    authorRole: (raw.authorRole ?? raw.author_role ?? null) as string | null,
    comments: rawComments,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: (raw.updatedAt ?? raw.updated_at ?? null) as string | null,
  };
}

export async function postReviewReply(projectId: string, annotationId: string, content: string, authorName: string, authorRole: string) {
  const result = await requestJson<{ annotation: Record<string, unknown> }>(
    `/api/projects/${encodeURIComponent(projectId)}/annotations/${encodeURIComponent(annotationId)}/comments`,
    { method: 'POST', body: JSON.stringify({ content, authorName, authorRole }) },
  );
  return normalizeReviewAnnotation(result.annotation);
}

export function matchesSelection(ann: ReviewAnnotation, selection: SelectionTarget | null): boolean {
  if (!selection) return true;
  if (selection.type === 'page') {
    return (
      ann.pageId === selection.id ||
      (ann.targetType === 'page' && ann.targetId === selection.id)
    );
  }
  const cleanAnchor = (ann.anchorText ?? '').replace(/^requirement:/, '');
  return (
    (ann.targetType === 'requirement' &&
      (ann.targetId === selection.id || cleanAnchor === selection.id)) ||
    cleanAnchor === selection.id
  );
}

export function visibleReviewAnnotations(annotations: ReviewAnnotation[], status: 'all' | 'open' | 'resolved') {
  const visible = status === 'all' ? [...annotations] : annotations.filter(a => a.status === status);
  return visible.sort((a,b) => {
    if (a.status === 'open' && b.status !== 'open') return -1;
    if (a.status !== 'open' && b.status === 'open') return 1;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}
