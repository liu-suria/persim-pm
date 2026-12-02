import { useCallback, useEffect, useMemo, useState } from 'react';
import { isDevIssueStatusOpen, type DevIssueStatusDictItem } from '@persim/shared';
import { api, type DevIssueItem, type DevIssueTrack } from '../../lib/api';

type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void;

/**
 * A project's dev issues: loading, the project's status/category dictionaries, the status and role
 * filters, and the reply / resolve / convert commands. The page shows the open count on its tab.
 */
export function useDevIssues({ projectId, onNotify, onProjectStatsChanged }: {
  projectId: string;
  onNotify: Notify;
  onProjectStatsChanged: () => void;
}) {
  const [issues, setIssues] = useState<DevIssueItem[]>([]);
  const [errorIssues, setErrorIssues] = useState('');
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [issueFilter, setIssueFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [issueTrackFilter, setIssueTrackFilter] = useState<'all' | DevIssueTrack>('all');
  // v2.7.5: issue status labels and "open vs. closed" follow the project dictionary.
  const [issueStatusDict, setIssueStatusDict] = useState<DevIssueStatusDictItem[]>([]);
  const [issueCategoryDict, setIssueCategoryDict] = useState<Array<{ key: string; label: string }>>([]);
  useEffect(() => {
    let cancelled = false;
    api
      .getProjectDictionaries(projectId)
      .then(res => {
        if (cancelled) return;
        setIssueStatusDict(res.dictionaries.devIssueStatuses ?? []);
        setIssueCategoryDict(res.dictionaries.devIssueCategories ?? []);
      })
      .catch(() => {
        if (!cancelled) setIssueStatusDict([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  const isIssueClosed = useCallback(
    (status: string) => {
      const item = issueStatusDict.find(it => it.key === status);
      if (item && item.isOpen !== undefined) return !item.isOpen;
      return !isDevIssueStatusOpen(status);
    },
    [issueStatusDict]
  );
  const issueStatusLabel = useCallback(
    (status: string) => issueStatusDict.find(it => it.key === status)?.label,
    [issueStatusDict]
  );
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);
  const [replyingIssueId, setReplyingIssueId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');

  const loadIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const list = await api.listDevIssues(projectId);
      setIssues(list);
      setErrorIssues('');
    } catch (err) {
      setErrorIssues(err instanceof Error ? err.message : '读取失败');
    } finally {
      setLoadingIssues(false);
    }
  }, [projectId]);

  const filteredIssues = useMemo(() => {
    return issues.filter((issue) => {
      const isResolved = isIssueClosed(issue.status);
      if (issueFilter === 'open' && isResolved) return false;
      if (issueFilter === 'resolved' && !isResolved) return false;
      if (issueTrackFilter !== 'all') {
        if (issue.fromTrack !== issueTrackFilter && issue.toTrack !== issueTrackFilter) return false;
      }
      return true;
    });
  }, [issues, issueFilter, issueTrackFilter, isIssueClosed]);

  const openIssueCount = useMemo(
    () => issues.filter((i) => !isIssueClosed(i.status)).length,
    [issues, isIssueClosed]
  );

  const handleMarkIssueResolved = async (issue: DevIssueItem) => {
    // v2.14.1: custom "closed" statuses count as closed too (the dictionary decides), so reopening them works.
    const nextStatus = isIssueClosed(issue.status) ? 'open' : 'resolved';
    setBusyIssueId(issue.id);
    try {
      const updated = await api.updateDevIssue(issue.id, { status: nextStatus });
      setIssues((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
      onProjectStatsChanged();
      onNotify(nextStatus === 'resolved' ? '联调问题已标记解决' : '联调问题已重新打开', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新状态失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleSubmitIssueReply = async (issue: DevIssueItem) => {
    const trimmed = replyDraft.trim();
    if (!trimmed) {
      onNotify('请输入回复内容', 'error');
      return;
    }
    setBusyIssueId(issue.id);
    try {
      const updated = await api.updateDevIssue(issue.id, { reply: trimmed });
      setIssues((prev) =>
        prev.map((item) =>
          item.id === issue.id ? { ...item, ...updated, reply: updated.reply ?? trimmed } : item
        )
      );
      setReplyingIssueId(null);
      setReplyDraft('');
      onNotify('已提交研发回复', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '提交回复失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleConvertToWorkOrder = async (issue: DevIssueItem) => {
    setBusyIssueId(issue.id);
    try {
      const { workOrder: wo, issue: updated, created } = await api.convertDevIssueToWorkOrder(issue.id);
      setIssues((prev) =>
        prev.map((item) =>
          item.id === issue.id
            ? { ...item, ...updated, linkedWorkOrderId: wo.id }
            : item
        )
      );
      onProjectStatsChanged();
      onNotify(`${created ? '已转为' : '已关联'}协作工单「${wo.title}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '转换协作工单失败', 'error');
    } finally {
      setBusyIssueId(null);
    }
  };

  useEffect(() => {
    void loadIssues();
  }, [loadIssues]);

  const addIssue = (created: DevIssueItem) => {
    setIssues((prev) => [created, ...prev]);
    onProjectStatsChanged();
    onNotify(`已登记联调问题「${created.title}」`, 'success');
  };

  return {
    issues, errorIssues, loadingIssues, loadIssues, filteredIssues, openIssueCount,
    issueFilter, setIssueFilter, issueTrackFilter, setIssueTrackFilter,
    issueCategoryDict, isIssueClosed, issueStatusLabel,
    issueModalOpen, setIssueModalOpen, busyIssueId, replyingIssueId, setReplyingIssueId, replyDraft, setReplyDraft,
    handleMarkIssueResolved, handleSubmitIssueReply, handleConvertToWorkOrder, addIssue,
  };
}

export type DevIssuesModel = ReturnType<typeof useDevIssues>;
