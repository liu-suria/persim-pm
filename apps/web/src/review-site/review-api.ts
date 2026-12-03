/**
 * The review site's project-scoped HTTP calls. These routes authorize review members, guests
 * and workbench users per project (unlike the workbench `/api/annotations/:id` routes), so they
 * live here rather than in lib/api. JSON transport and error mapping come from requestJson:
 * callers branch on `ApiError.status` and show `error.message`, which carries the server's
 * message and, for 5xx, its request ID.
 */
import { requestFile, requestJson } from '../lib/api/client';
import { normalizeReviewAnnotation } from './annotation-utils';
import { readAsReviewViewer, writeAsReviewViewer } from './review-session';
import type { ReviewAnnotation } from './types';

const enc = encodeURIComponent;
const projectPath = (projectId: string, path: string) => `/api/projects/${enc(projectId)}/${path}`;
const json = (method: string, body: unknown, headers?: Record<string, string>): RequestInit => ({ method, body: JSON.stringify(body), headers });

type AnnotationEnvelope = { annotation?: Record<string, unknown> };

interface NewReviewAnnotation {
  targetType: 'page' | 'requirement' | 'project';
  targetId: string | null;
  pageId: string | null;
  content: string;
  authorName: string;
  authorRole: string;
  category: string;
  anchorText?: string;
  entryName?: string;
  xPct?: number;
  yPct?: number;
}

interface ReviewRequirementContent {
  previewMarkdown: string | null;
  previewSource?: 'milestone' | 'draft' | 'empty' | 'snapshot';
}

/** Raw annotation records, for readers that interpret their own categories (style picks). */
export async function listReviewAnnotationRecords(
  projectId: string,
  filter: { pageId?: string } = {}
): Promise<Array<Record<string, unknown>>> {
  const query = filter.pageId ? `?pageId=${enc(filter.pageId)}` : '';
  const data = await readAsReviewViewer<{ annotations?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> }>(
    await requestFile(projectPath(projectId, 'annotations' + query))
  );
  return data.annotations ?? data.items ?? [];
}

export interface ReviewAnnotationCluster {
  key: string;
  targetLabel: string;
  category: string;
  items: { id: string; content: string }[];
}

/** Open annotations grouped for conversion; read for the bound viewer like the list. */
export async function clusterReviewAnnotations(projectId: string, signal?: AbortSignal): Promise<ReviewAnnotationCluster[]> {
  const res = await requestFile(projectPath(projectId, 'annotations/summarize-and-cluster'), {
    method: 'POST', body: JSON.stringify({ status: 'open' }), headers: { 'Content-Type': 'application/json' }, signal,
  });
  return (await readAsReviewViewer<{ clusters: ReviewAnnotationCluster[] }>(res)).clusters;
}

/** Turns the selected annotations into one work order, as the bound viewer. */
export async function convertReviewAnnotationsToWorkOrder(projectId: string, annotationIds: string[]) {
  return writeAsReviewViewer(headers => requestJson<{ workOrderId: string; created: boolean }>(
    projectPath(projectId, 'annotations/batch-to-work-order'), json('POST', { annotationIds }, headers)));
}

export async function listReviewAnnotations(projectId: string): Promise<ReviewAnnotation[]> {
  return (await listReviewAnnotationRecords(projectId)).map(normalizeReviewAnnotation);
}

/** The created annotation, or null when the server did not echo it (callers then reload). */
export async function createReviewAnnotation(projectId: string, input: NewReviewAnnotation): Promise<ReviewAnnotation | null> {
  const data = await writeAsReviewViewer(headers =>
    requestJson<AnnotationEnvelope>(projectPath(projectId, 'annotations'), json('POST', input, headers)));
  return data?.annotation ? normalizeReviewAnnotation(data.annotation) : null;
}

/** The updated annotation, or null when the server did not echo it. */
export async function updateReviewAnnotation(
  projectId: string,
  annotationId: string,
  patch: { status?: 'open' | 'resolved'; content?: string }
): Promise<ReviewAnnotation | null> {
  const data = await writeAsReviewViewer(headers =>
    requestJson<AnnotationEnvelope>(projectPath(projectId, `annotations/${enc(annotationId)}`), json('PATCH', patch, headers)));
  return data?.annotation ? normalizeReviewAnnotation(data.annotation) : null;
}

export async function deleteReviewAnnotation(projectId: string, annotationId: string): Promise<void> {
  await writeAsReviewViewer(headers =>
    requestJson(projectPath(projectId, `annotations/${enc(annotationId)}`), { method: 'DELETE', headers }));
}

/** The annotation with its new reply; the server echoes it on success. */
export async function postReviewReply(projectId: string, annotationId: string, content: string, authorName: string, authorRole: string) {
  const result = await writeAsReviewViewer(headers => requestJson<AnnotationEnvelope>(
    projectPath(projectId, `annotations/${enc(annotationId)}/comments`),
    json('POST', { content, authorName, authorRole }, headers),
  ));
  if (!result?.annotation) throw new Error('回复已提交，但服务端未返回最新评论，请刷新查看');
  return normalizeReviewAnnotation(result.annotation);
}

/** A requirement's PRD; `previewMarkdown` is null when the reader may not see it. */
export async function fetchReviewRequirementContent(
  projectId: string,
  requirementId: string,
  options: { live?: boolean; signal?: AbortSignal } = {}
): Promise<ReviewRequirementContent> {
  const data = await requestJson<Partial<ReviewRequirementContent>>(
    projectPath(projectId, `review-requirements/${enc(requirementId)}/content${options.live ? '?source=live' : ''}`),
    { signal: options.signal }
  );
  return { previewMarkdown: data.previewMarkdown ?? null, previewSource: data.previewSource };
}

export interface ReviewNotificationItem {
  id: string;
  projectId: string | null;
  type: string;
  title: string;
  body: string;
  targetTab?: string;
  targetId?: string | null;
  entityType?: string;
  entityId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export async function listReviewNotifications(
  projectId: string,
  limit: number
): Promise<{ items?: ReviewNotificationItem[]; unreadCount?: number }> {
  return requestJson(projectPath(projectId, `review-notifications?limit=${limit}`));
}

export async function markReviewNotificationRead(projectId: string, notificationId: string): Promise<void> {
  await requestJson(projectPath(projectId, `review-notifications/${enc(notificationId)}/read`), { method: 'POST' });
}

export async function markAllReviewNotificationsRead(projectId: string): Promise<void> {
  await requestJson(projectPath(projectId, 'review-notifications/read-all'), { method: 'POST' });
}
