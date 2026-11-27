import { confirmMessage, toast } from '../../components/ui/feedback';
import { type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import type { FinalizationItem } from '@persim/shared';
import { type PageWithOrder, DEFAULT_PAGE_HTML } from './types';
import type { WorkspaceState } from './useWorkspaceState';

/** Write actions of the requirements workspace: create, save/restore/confirm drafts, batch publish, delete, reorder. */
export function useWorkspaceActions(ws: WorkspaceState) {
  const {
    project, onNotify, onProjectStatsChanged, requirements, setRequirements, endpointFilter,
    setSelectedReqId, setMobileDetailOpen, setCreatingReq, newReqTitle, setNewReqTitle, prdDraft,
    setPrdDraft, prdContent, setPrdContent, prdNote, setPrdNote, prdMilestones, setPrdMilestones,
    setSavingPrd, setConfirmingPrd, pages, setPages, selectedPageId, setSelectedPageId,
    pageDraft, setPageDraft, pageHtml, setPageHtml, pageMilestones, setPageMilestones,
    setReorderingPageId, setSavingPage, setConfirmingPage, setDeletingReq, setDeletingPage,
    setPrdLintFeedback, setPageLintFeedback, setConsistencyModalOpen, setConsistencyLoading,
    setConsistencyResult, setConsistencyError, setBatchConfirmModalOpen, batchConfirmNote,
    setBatchConfirmNote, setBatchConfirming, setBatchPublishBanner, isMobile, loadList, selectedReq,
    currentSelection, loadedEditor, loadRequirementWorkspace, loadPageWorkspace, prdGrade, selectedPage,
    acknowledgeSave, reportWriteError, setBatchChecklist, batchChecklist, setBatchChecklistError, setBatchChangedIds,
  } = ws;

  // Actions
  const handleQuickCreateRequirement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReqTitle.trim()) return;
    try {
      const created = await api.createRequirement(project.id, {
        title: newReqTitle.trim(),
        endpointId: endpointFilter !== 'all' && endpointFilter !== 'none' ? endpointFilter : null,
        priority: 'p1',
        status: 'draft',
      });
      setRequirements((prev) => [created, ...prev]);
      setSelectedReqId(created.id);
      setMobileDetailOpen(true);
      setNewReqTitle('');
      setCreatingReq(false);
      onProjectStatsChanged();
      onNotify(`已新建需求 ${created.code}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建需求失败', 'error');
    }
  };

  const handleSavePrdDraft = async () => {
    if (!selectedReq || loadedEditor.current.req !== selectedReq.id) return;
    setSavingPrd(true);
    try {
      const updated = await api.saveDraft('requirement_prd', selectedReq.id, {
        expectedRevision: prdDraft?.revision ?? null,
        content: prdContent,
        note: prdNote.trim() || '更新 PRD 正文'
      });
      acknowledgeSave('req', selectedReq.id, prdContent, updated);
      if (currentSelection.current.req !== selectedReq.id) return;
      setPrdDraft(updated);
      setPrdNote('');
      setPrdLintFeedback(updated.lint && updated.lint.issues.length > 0 ? updated.lint : null);
      setRequirements((prev) =>
        prev.map((r) =>
          r.id === selectedReq.id
            ? {
                ...r,
                hasCurrentDraft: Boolean(updated.current),
                hasPreviousDraft: Boolean(updated.previous),
                prdScore: prdGrade.score
              }
            : r
        )
      );
      onNotify('PRD 修改已保存', 'success');
    } catch (err) {
      await reportWriteError(err, 'req', selectedReq.id, '保存 PRD 失败');
    } finally {
      setSavingPrd(false);
    }
  };

  const handleRestorePrdPrevious = async () => {
    if (!selectedReq || loadedEditor.current.req !== selectedReq.id) return;
    // v2.13: rolling back replaces what is in the editor — never without asking.
    if (!(await confirmMessage('回退到上一版草稿？\n编辑器里的当前内容会被替换，未保存的修改会丢失。', { confirmLabel: '确认回退', danger: true }))) return;
    setSavingPrd(true);
    try {
      const updated = await api.restorePreviousDraft('requirement_prd', selectedReq.id, prdDraft?.revision ?? null);
      acknowledgeSave('req',selectedReq.id,prdContent,updated);
      if (currentSelection.current.req !== selectedReq.id) return;
      setPrdDraft(updated);
      setPrdContent(updated.current?.content ?? '');
      onNotify('已回退到改前上一版', 'info');
    } catch (err) {
      await reportWriteError(err,'req',selectedReq.id,'回退失败');
    } finally {
      setSavingPrd(false);
    }
  };

  const handleConfirmPrdMilestone = async () => {
    if (!selectedReq || loadedEditor.current.req !== selectedReq.id) return;
    setConfirmingPrd(true);
    try {
      // Save latest editor content first so milestone captures current text
      const saved=await api.saveDraft('requirement_prd', selectedReq.id, {
        expectedRevision: prdDraft?.revision ?? null,
        content: prdContent,
        note: '定稿前同步 PRD',
      });
      acknowledgeSave('req',selectedReq.id,prdContent,saved);
      if (currentSelection.current.req===selectedReq.id) setPrdDraft(saved);
      const ms = await api.confirmMilestone({
        expectedRevision: saved.revision,
        projectId: project.id,
        entityType: 'requirement_prd',
        entityId: selectedReq.id,
        note: prdNote.trim() || `完整度 ${prdGrade.score} 分确认定稿`,
      });
      if (currentSelection.current.req !== selectedReq.id) return;
      setPrdMilestones((prev) => [ms, ...prev]);
      setRequirements((prev) =>
        prev.map((r) =>
          r.id === selectedReq.id
            ? {
                ...r,
                status: 'confirmed',
                confirmedVersion: ms.version,
                confirmedAt: ms.confirmedAt,
                prdScore: prdGrade.score,
              }
            : r
        )
      );
      onNotify(`已确认定稿为不可变里程碑 v${ms.version}`, 'success');
    } catch (err) {
      await reportWriteError(err,'req',selectedReq.id,'定稿失败');
    } finally {
      setConfirmingPrd(false);
    }
  };

  const handleSavePageDraft = async () => {
    if (!selectedPage || loadedEditor.current.page !== selectedPage.id) return;
    setSavingPage(true);
    try {
      const updated = await api.saveDraft('page_html', selectedPage.id, {
        expectedRevision: pageDraft?.revision ?? null,
        content: pageHtml,
        note: '更新原型 HTML',
      });
      acknowledgeSave('page',selectedPage.id,pageHtml,updated);
      if (currentSelection.current.page !== selectedPage.id) return;
      setPageDraft(updated);
      setPageLintFeedback(
        updated.lint && updated.lint.issues.length > 0 ? updated.lint : null
      );
      setPages((prev) =>
        prev.map((p) =>
          p.id === selectedPage.id
            ? {
                ...p,
                hasCurrentDraft: Boolean(updated.current),
                hasPreviousDraft: Boolean(updated.previous),
              }
            : p
        )
      );
      onNotify('原型修改已保存', 'success');
    } catch (err) {
      await reportWriteError(err,'page',selectedPage.id,'保存原型失败');
    } finally {
      setSavingPage(false);
    }
  };

  const handleRestorePagePrevious = async () => {
    if (!selectedPage || loadedEditor.current.page !== selectedPage.id) return;
    if (!(await confirmMessage('回退到上一版草稿？\n编辑器里的当前页面会被替换，未保存的修改会丢失。', { confirmLabel: '确认回退', danger: true }))) return;
    setSavingPage(true);
    try {
      const updated = await api.restorePreviousDraft('page_html', selectedPage.id, pageDraft?.revision ?? null);
      acknowledgeSave('page',selectedPage.id,pageHtml,updated);
      if (currentSelection.current.page !== selectedPage.id) return;
      setPageDraft(updated);
      setPageHtml(updated.current?.content ?? '');
      onNotify('已回退到上一版原型', 'info');
    } catch (err) {
      await reportWriteError(err,'page',selectedPage.id,'回退原型失败');
    } finally {
      setSavingPage(false);
    }
  };

  const handleConfirmPageMilestone = async () => {
    if (!selectedPage || loadedEditor.current.page !== selectedPage.id) return;
    setConfirmingPage(true);
    try {
      // v2.14.1: only write the editor back when the person actually changed it. A page with no editor
      // draft (e.g. written to disk by MCP) shows the placeholder template here; saving that first would
      // replace the real page with the placeholder.
      const editorChanged = pageHtml !== (pageDraft?.current?.content ?? DEFAULT_PAGE_HTML);
      // A page that only exists on disk (revision "file:<hash>") carries its real HTML here; it is
      // stored as a draft first so it can be confirmed (this is the real page, not the placeholder).
      const diskOnly = Boolean(pageDraft?.current && pageDraft.revision?.startsWith('file:'));
      if (!editorChanged && !pageDraft?.current) {
        onNotify('这个页面还没有任何内容，先编辑或生成原型后再定稿', 'error');
        return;
      }
      let revision = pageDraft?.revision ?? null;
      if (editorChanged || diskOnly) {
        const saved=await api.saveDraft('page_html', selectedPage.id, {
          expectedRevision: pageDraft?.revision ?? null,
          content: pageHtml,
          note: '定稿前同步原型',
        });
        acknowledgeSave('page',selectedPage.id,pageHtml,saved);
        if (currentSelection.current.page===selectedPage.id) setPageDraft(saved);
        revision = saved.revision;
      }
      const ms = await api.confirmMilestone({
        expectedRevision: revision,
        projectId: project.id,
        entityType: 'page_html',
        entityId: selectedPage.id,
        note: `原型「${selectedPage.title}」确认定稿`,
      });
      if (currentSelection.current.page !== selectedPage.id) return;
      setPageMilestones((prev) => [ms, ...prev]);
      setPages((prev) =>
        prev.map((p) =>
          p.id === selectedPage.id
            ? { ...p, confirmedVersion: ms.version, confirmedAt: ms.confirmedAt }
            : p
        )
      );
      onNotify(`原型已定稿为里程碑 v${ms.version}`, 'success');
    } catch (err) {
      await reportWriteError(err,'page',selectedPage.id,'原型定稿失败');
    } finally {
      setConfirmingPage(false);
    }
  };

  const handleRunConsistencyCheck = async () => {
    if (!selectedReq) return;
    setConsistencyModalOpen(true);
    setConsistencyLoading(true);
    setConsistencyError(null);
    try {
      const res = await api.checkRequirementConsistency(selectedReq.id);
      setConsistencyResult(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '一致性体检失败';
      setConsistencyError(msg);
      onNotify(msg, 'error');
    } finally {
      setConsistencyLoading(false);
    }
  };

  // v2.14.x: the confirm dialog shows the server's checklist (new / reuse / skip per item) and the
  // confirm call echoes that list back, so nothing someone else changed meanwhile is confirmed unseen.
  const sameItem = (a: FinalizationItem, b: FinalizationItem) =>
    a.entityId === b.entityId && a.revision === b.revision && a.action === b.action;

  const loadBatchChecklist = async (reqId: string) => {
    setBatchChecklist(null);
    setBatchChecklistError(null);
    setBatchChangedIds([]);
    try {
      const { checklist } = await api.previewRequirementMilestones(reqId);
      if (currentSelection.current.req === reqId) setBatchChecklist(checklist);
    } catch (err) {
      if (currentSelection.current.req === reqId) {
        setBatchChecklistError(err instanceof Error ? err.message : '读取定稿清单失败');
      }
    }
  };

  const handleBatchConfirmAll = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedReq || loadedEditor.current.req !== selectedReq.id || !batchChecklist) return;
    const reqId = selectedReq.id;
    const shown = batchChecklist;
    setBatchConfirming(true);
    let writing: 'req' | 'page' = 'req';
    // entityId -> the draft revision our own save produced (and its draft type).
    const savedIds = new Map<string, { type: 'requirement_prd' | 'page_html'; revision: string | null }>();
    try {
      // Unsaved edits in the editor are saved first (the dialog says so), then confirmed as saved.
      if (isPrdDirty) {
        const saved = await api.saveDraft('requirement_prd', reqId, {
          expectedRevision: prdDraft?.revision ?? null,
          content: prdContent,
          note: '定稿全套前同步 PRD'
        });
        savedIds.set(reqId, { type: 'requirement_prd', revision: saved.revision });
        acknowledgeSave('req', reqId, prdContent, saved);
        if (currentSelection.current.req === reqId) setPrdDraft(saved);
      }
      if (selectedPage && loadedEditor.current.page === selectedPage.id && isPageDirty) {
        writing = 'page';
        const saved = await api.saveDraft('page_html', selectedPage.id, {
          expectedRevision: pageDraft?.revision ?? null,
          content: pageHtml,
          note: '定稿全套前同步原型'
        });
        savedIds.set(selectedPage.id, { type: 'page_html', revision: saved.revision });
        acknowledgeSave('page', selectedPage.id, pageHtml, saved);
        if (currentSelection.current.page === selectedPage.id) setPageDraft(saved);
      }
      let checklist = shown;
      if (savedIds.size > 0) {
        // Our own saves change those rows; anything else that moved needs another look.
        const fresh = (await api.previewRequirementMilestones(reqId)).checklist;
        // A row we saved is only "ours" if the draft is still exactly the revision our save produced —
        // checked after the fresh list, so a save by someone else in between is never confirmed unseen.
        const overwritten: string[] = [];
        for (const [id, mine] of savedIds) {
          const now = await api.getDraft(mine.type, id);
          if (now.revision !== mine.revision) overwritten.push(id);
        }
        const changed = [
          ...overwritten,
          ...fresh
            .filter((item) => !savedIds.has(item.entityId))
            .filter((item) => !shown.some((old) => sameItem(old, item)))
            .map((item) => item.entityId)
        ];
        const removed = shown.filter((old) => !fresh.some((item) => item.entityId === old.entityId)).map((o) => o.entityId);
        if (changed.length + removed.length > 0) {
          setBatchChecklist(fresh);
          setBatchChangedIds([...changed, ...removed]);
          setBatchChecklistError('核对后有内容被他人修改，已标出变动项，请再看一眼后确认。');
          return;
        }
        checklist = fresh;
      }

      const res = await api.confirmAllRequirementMilestones(reqId, batchConfirmNote.trim() || undefined, checklist);
      const resolvedDomain = res.publicDomain || project.publicDomain || null;

      await Promise.all([
        loadList(),
        loadRequirementWorkspace(reqId),
        selectedPageId ? loadPageWorkspace(selectedPageId) : Promise.resolve()
      ]);
      onProjectStatsChanged();
      if (currentSelection.current.req !== reqId) return;

      setBatchPublishBanner({
        confirmedCount: res.confirmedCount,
        skippedCount: res.skippedCount,
        publicDomain: resolvedDomain
      });
      setBatchConfirmModalOpen(false);
      setBatchConfirmNote('');
      setBatchChecklist(null);
      onNotify(`已定稿 ${res.confirmedCount} 个里程碑；发布新正式版后客户才会看到`, 'success');
    } catch (err) {
      // The list moved under us: show the fresh one with the changed rows marked, keep the dialog open.
      if (err instanceof ApiError && err.status === 409) {
        const changes = (err.data?.changes ?? []) as Array<{ entityId?: string }>;
        try {
          setBatchChecklist((await api.previewRequirementMilestones(reqId)).checklist);
        } catch {
          /* keep the old list; the message below still explains */
        }
        setBatchChangedIds(changes.map((c) => c.entityId).filter((id): id is string => Boolean(id)));
        setBatchChecklistError(err.message || '核对后有内容被他人修改，请再看一眼变动项后确认。');
        return;
      }
      setBatchConfirmModalOpen(false);
      await reportWriteError(
        err,
        writing,
        writing === 'page' && selectedPage ? selectedPage.id : reqId,
        '定稿全套失败'
      );
    } finally {
      setBatchConfirming(false);
    }
  };


  const handleDeleteRequirement = async () => {
    if (!selectedReq) return;
    setDeletingReq(true);
    try {
      // v2.7.14: delete moves to the trash; tell the user exactly what goes with it.
      const impact = await api.getRequirementDeleteImpact(selectedReq.id);
      const lines = [
        `确定将需求「${selectedReq.title}」移入回收站吗？`,
        `将一并移入：${impact.pages} 个原型页、${impact.milestones} 个已定稿里程碑。`,
        impact.openWorkOrders > 0
          ? `⚠ 仍有 ${impact.openWorkOrders} 个未完成的协作工单关联该需求，它们将无法读取需求内容。`
          : '',
        '移入后评审站与 MCP 不再返回这些内容，可在「回收站」中恢复。',
      ].filter(Boolean);
      // v2.13: moving to the trash is reversible, so only ask when collaborators would lose access;
      // otherwise act at once and offer 撤销 in the notice.
      if (impact.openWorkOrders > 0 && !(await confirmMessage(lines.join('\n')))) return;
      const deletedReq = selectedReq;
      await api.deleteRequirement(selectedReq.id);
      const remaining = requirements.filter((r) => r.id !== selectedReq.id);
      setRequirements(remaining);
      setSelectedReqId(remaining[0]?.id ?? null);
      if (isMobile) setMobileDetailOpen(false);
      onProjectStatsChanged();
      toast(`已将需求「${deletedReq.title}」移入回收站`, {
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await api.restoreTrashItem('requirement', deletedReq.id);
              await loadList();
              setSelectedReqId(deletedReq.id);
              onProjectStatsChanged();
              toast('已恢复', { tone: 'success' });
            } catch (err) {
              onNotify(err instanceof Error ? err.message : '恢复失败，可在「回收站」中恢复', 'error');
            }
          },
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除需求失败', 'error');
    } finally {
      setDeletingReq(false);
    }
  };

  const handleDeletePage = async () => {
    if (!selectedPage || !selectedReq) return;
    setDeletingPage(true);
    try {
      const impact = await api.getPageDeleteImpact(selectedPage.id);
      const lines = [
        `确定将原型页「${selectedPage.title}」移入回收站吗？`,
        `该页面有 ${impact.milestones} 个已定稿里程碑，将随页面一起移入回收站。`,
        impact.openWorkOrders > 0
          ? `⚠ 仍有 ${impact.openWorkOrders} 个未完成的协作工单指向该页面。`
          : '',
        '可在「回收站」中恢复。',
      ].filter(Boolean);
      if (impact.openWorkOrders > 0 && !(await confirmMessage(lines.join('\n')))) return;
      const deletedPage = selectedPage;
      await api.deletePage(selectedPage.id);
      const remaining = pages.filter((p) => p.id !== selectedPage.id);
      setPages(remaining);
      setSelectedPageId(remaining[0]?.id ?? null);
      setRequirements((prev) =>
        prev.map((r) =>
          r.id === selectedReq.id ? { ...r, pageCount: Math.max(0, (r.pageCount ?? 1) - 1) } : r
        )
      );
      onProjectStatsChanged();
      const parentReqId = selectedReq.id;
      toast(`已将原型页「${deletedPage.title}」移入回收站`, {
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              await api.restoreTrashItem('page', deletedPage.id);
              await loadList();
              await loadRequirementWorkspace(parentReqId);
              setSelectedPageId(deletedPage.id);
              onProjectStatsChanged();
              toast('已恢复', { tone: 'success' });
            } catch (err) {
              onNotify(err instanceof Error ? err.message : '恢复失败，可在「回收站」中恢复', 'error');
            }
          },
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除原型页失败', 'error');
    } finally {
      setDeletingPage(false);
    }
  };

  const canComparePrd = Boolean(prdDraft?.previous) || prdMilestones.length > 0;
  const canComparePage = Boolean(pageDraft?.previous) || pageMilestones.length > 0;
  const isPrdDirty = Boolean(selectedReq) && prdContent !== (prdDraft?.current?.content ?? '');
  const isPageDirty = Boolean(selectedPage) && pageHtml !== (pageDraft?.current?.content ?? DEFAULT_PAGE_HTML);

  const handleMovePage = async (page: PageWithOrder, direction: -1 | 1) => {
    const idx = pages.findIndex((p) => p.id === page.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= pages.length) return;
    const neighbor = pages[swapIdx];
    const currOrder = typeof page.sortOrder === 'number' ? page.sortOrder : idx;
    const neighborOrder = typeof neighbor.sortOrder === 'number' ? neighbor.sortOrder : swapIdx;
    const nextCurrOrder = neighborOrder === currOrder ? swapIdx : neighborOrder;
    const nextNeighborOrder = neighborOrder === currOrder ? idx : currOrder;

    setReorderingPageId(page.id);
    try {
      await Promise.all([
        api.updatePage(page.id, { sortOrder: nextCurrOrder }),
        api.updatePage(neighbor.id, { sortOrder: nextNeighborOrder }),
      ]);
      setPages((prev) => {
        const next = [...prev];
        const a = { ...next[idx], sortOrder: nextCurrOrder };
        const b = { ...next[swapIdx], sortOrder: nextNeighborOrder };
        next[idx] = b;
        next[swapIdx] = a;
        return next;
      });
      onNotify(`已调整「${page.title}」顺序`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '调整页面顺序失败', 'error');
    } finally {
      setReorderingPageId(null);
    }
  };

  return {
    handleQuickCreateRequirement, handleSavePrdDraft, handleRestorePrdPrevious,
    handleConfirmPrdMilestone, handleSavePageDraft, handleRestorePagePrevious,
    handleConfirmPageMilestone, handleRunConsistencyCheck, handleBatchConfirmAll, loadBatchChecklist,
    handleDeleteRequirement, handleDeletePage, canComparePrd, canComparePage, isPrdDirty, isPageDirty,
    handleMovePage,
  };
}
