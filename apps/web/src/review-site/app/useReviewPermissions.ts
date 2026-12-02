import { useMemo } from 'react';
import type { ReviewDataResponse } from '../types';
import type { SiteContextReview } from '../../lib/api-types';

/** Review-site permissions: guests are strictly read-only (no PRD, no status changes). */
export function useReviewPermissions({
  isGuest,
  authType,
  member,
  guest,
  reviewData,
}: {
  isGuest: boolean;
  authType: SiteContextReview['authType'];
  member: SiteContextReview['member'];
  guest: SiteContextReview['guest'];
  reviewData: ReviewDataResponse | null;
}) {
  const canViewPrd = useMemo(() => {
    if (isGuest) return false;
    if (member && member.canViewPrd === false) return false;
    if (reviewData?.memberPermissions && reviewData.memberPermissions.canViewPrd === false) return false;
    return true;
  }, [isGuest, member, reviewData?.memberPermissions]);

  const canDownloadPrd = useMemo(() => {
    if (isGuest || !canViewPrd) return false;
    if (member && member.canDownloadPrd === false) return false;
    if (reviewData?.memberPermissions && reviewData.memberPermissions.canDownloadPrd === false) {
      return false;
    }
    return true;
  }, [canViewPrd, isGuest, member, reviewData?.memberPermissions]);

  const canViewStatus = useMemo(() => {
    if (isGuest) return false;
    if (typeof reviewData?.memberPermissions?.canViewStatus === 'boolean') {
      return reviewData.memberPermissions.canViewStatus;
    }
    if (typeof member?.canViewStatus === 'boolean') return member.canViewStatus;
    if (authType === 'member' && member) {
      const r = member.role.toLowerCase();
      return r !== 'viewer' && r !== 'customer';
    }
    return true;
  }, [authType, isGuest, member, reviewData?.memberPermissions?.canViewStatus]);

  const canViewStatusLogs = useMemo(() => {
    if (isGuest || !canViewStatus) return false;
    if (typeof reviewData?.memberPermissions?.canViewStatusLogs === 'boolean') {
      return reviewData.memberPermissions.canViewStatusLogs;
    }
    if (typeof member?.canViewStatusLogs === 'boolean') return member.canViewStatusLogs;
    return canViewStatus;
  }, [canViewStatus, isGuest, member?.canViewStatusLogs, reviewData?.memberPermissions?.canViewStatusLogs]);

  const hideStatus = !canViewStatus;

  const canChangeStatus = useMemo(() => {
    if (isGuest || !canViewStatus) return false;
    if (typeof reviewData?.canChangeStatus === 'boolean') return reviewData.canChangeStatus;
    if (typeof member?.canChangeStatus === 'boolean') return member.canChangeStatus;
    if (authType === 'member' && member) {
      const r = member.role.toLowerCase();
      return r !== 'viewer' && r !== 'customer';
    }
    return false;
  }, [authType, canViewStatus, isGuest, member, reviewData?.canChangeStatus]);

  const allowedReviewStatuses = useMemo(() => {
    return (
      reviewData?.memberPermissions?.allowedReviewStatuses ??
      member?.allowedReviewStatuses ??
      undefined
    );
  }, [member?.allowedReviewStatuses, reviewData?.memberPermissions?.allowedReviewStatuses]);

  const allowedVersionStatuses = useMemo(() => {
    return (
      reviewData?.memberPermissions?.allowedVersionStatuses ??
      member?.allowedVersionStatuses ??
      undefined
    );
  }, [member?.allowedVersionStatuses, reviewData?.memberPermissions?.allowedVersionStatuses]);

  const canUseDevPrompt = useMemo(() => {
    if (isGuest) return false;
    if (typeof reviewData?.memberPermissions?.canUseDevPrompt === 'boolean') {
      return reviewData.memberPermissions.canUseDevPrompt;
    }
    if (typeof member?.canUseDevPrompt === 'boolean') return member.canUseDevPrompt;
    return true;
  }, [isGuest, member?.canUseDevPrompt, reviewData?.memberPermissions?.canUseDevPrompt]);

  const promptMode = useMemo<'dev' | 'qa' | null>(() => {
    if (!canUseDevPrompt) return null;
    return (
      reviewData?.memberPermissions?.promptMode ??
      member?.promptMode ??
      (member?.role?.toLowerCase() === 'qa' ? 'qa' : 'dev')
    );
  }, [canUseDevPrompt, member?.promptMode, member?.role, reviewData?.memberPermissions?.promptMode]);

  const canViewContracts = useMemo(() => {
    if (isGuest) return false;
    if (typeof reviewData?.memberPermissions?.canViewContracts === 'boolean') {
      return reviewData.memberPermissions.canViewContracts;
    }
    if (typeof member?.canViewContracts === 'boolean') return member.canViewContracts;
    return true;
  }, [isGuest, member?.canViewContracts, reviewData?.memberPermissions?.canViewContracts]);

  const canViewDevIssues = useMemo(() => {
    if (isGuest) return false;
    if (typeof reviewData?.memberPermissions?.canViewDevIssues === 'boolean') {
      return reviewData.memberPermissions.canViewDevIssues;
    }
    if (typeof member?.canViewDevIssues === 'boolean') return member.canViewDevIssues;
    return true;
  }, [isGuest, member?.canViewDevIssues, reviewData?.memberPermissions?.canViewDevIssues]);

  const watermarkText = useMemo(() => {
    return (guest?.watermark ?? reviewData?.guestSession?.watermark ?? '').trim();
  }, [guest?.watermark, reviewData?.guestSession?.watermark]);

  const authorName = member?.displayName || member?.username || (authType === 'guest' ? '评审访客' : '项目成员');
  const authorRole = member?.role || (authType === 'guest' ? 'guest' : 'reviewer');

  return {
    canViewPrd,
    canDownloadPrd,
    canViewStatus,
    canViewStatusLogs,
    hideStatus,
    canChangeStatus,
    allowedReviewStatuses,
    allowedVersionStatuses,
    canUseDevPrompt,
    promptMode,
    canViewContracts,
    canViewDevIssues,
    watermarkText,
    authorName,
    authorRole,
  };
}
