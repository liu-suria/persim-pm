import type { DraftEntityType, DraftPair, MilestoneItem } from '@persim/shared';
import { type ConfirmAllMilestonesResult, type DraftPairWithLint } from '../api-types';
import { requestJson } from './client';
import type {
  ConfirmAllResponse,
  DraftResponse,
  DraftRestoreResponse,
  DraftSaveResponse,
  MilestoneResponse,
  MilestonesListResponse,
} from '@persim/shared';

export const draftsMilestonesApi = {
  // Two-Slot Drafts
  async getDraft(entityType: DraftEntityType, entityId: string): Promise<DraftPair> {
    return requestJson<DraftResponse>(`/api/drafts/${entityType}/${encodeURIComponent(entityId)}`);
  },

  async saveDraft(
    entityType: DraftEntityType,
    entityId: string,
    input: {
      content: string;
      note?: string;
      updatedBy?: string;
      expectedRevision: string | null;
    }
  ): Promise<DraftPairWithLint> {
    const { grade: _grade, lint, ...draft } = await requestJson<DraftSaveResponse>(
      `/api/drafts/${entityType}/${encodeURIComponent(entityId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      }
    );
    return { ...draft, lint };
  },

  async restorePreviousDraft(
    entityType: DraftEntityType,
    entityId: string,
    expectedRevision: string | null
  ): Promise<DraftPair> {
    return requestJson<DraftRestoreResponse>(
      `/api/drafts/${entityType}/${encodeURIComponent(entityId)}/restore-previous`,
      { method: 'POST', body: JSON.stringify({ expectedRevision }) }
    );
  },

  // Confirmed Immutable Milestones
  async listMilestones(
    entityType: 'requirement_prd' | 'page_html' | 'review_snapshot',
    entityId: string
  ): Promise<MilestoneItem[]> {
    const params = new URLSearchParams({ entityType, entityId });
    const data = await requestJson<MilestonesListResponse>(`/api/milestones?${params.toString()}`);
    return data.milestones;
  },

  async confirmMilestone(input: {
    projectId: string;
    entityType: 'requirement_prd' | 'page_html' | 'review_snapshot';
    entityId: string;
    label?: string;
    note?: string;
    confirmedBy?: string;
    expectedRevision?: string | null;
  }): Promise<MilestoneItem> {
    return requestJson<MilestoneResponse>('/api/milestones', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  previewRequirementMilestones(requirementId: string) {
    return requestJson<{
      checklist: import('@persim/shared').FinalizationItem[];
      architectureFindings?: import('@persim/shared').ArchitectureFinding[];
    }>(
      `/api/requirements/${encodeURIComponent(requirementId)}/confirm-all/preview`
    );
  },

  async confirmAllRequirementMilestones(
    requirementId: string,
    summaryNote?: string,
    checklist?: import('@persim/shared').FinalizationItem[] | {
      requirement?: string | null;
      pages?: Record<string, string | null>;
    }
  ): Promise<ConfirmAllMilestonesResult> {
    const data = await requestJson<ConfirmAllResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/confirm-all`,
      {
        method: 'POST',
        body: JSON.stringify({ summaryNote, checklist }),
      }
    );
    return {
      ok: data.ok,
      confirmedCount: data.confirmedCount,
      skippedCount: data.skippedCount,
      publicDomain: data.publicDomain?.trim() || null,
    };
  },

};
