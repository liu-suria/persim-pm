import { requestJson } from '../../lib/api/client';
import { RESEARCH_DECISION_LABELS, WORK_ORDER_DELIVERY_LABELS, type CriterionEvidence, type WorkOrderDeliveryReport, type WorkOrderScopeRecord } from '@persim/shared';
import { confirmMessage, promptAction } from '../../components/ui/feedback';
import { ApiError } from '../../lib/api-types';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, type WorkOrderBriefResult, type WorkOrderStatus } from '../../lib/api';
import { STATUS_META } from './constants';
import { type StageActionType } from './WorkOrderPipelineBar';
import type { WorkOrdersState } from './useWorkOrdersState';

/** Write actions of the work-order page: batch accept, rescope, lessons, status, comments, rework, AI brief, stage actions. */
export function useWorkOrderActions(ws: WorkOrdersState) {
  // Title / goal as they were when the rescope dialog opened: only fields the user changed are sent,
  // and a change someone else made meanwhile is never silently written back.
  const [declaration, setDeclaration] = useState({ orderId: '', versionId: '', evidence:[] as CriterionEvidence[] });
  const rescopeBase = useRef<{ title: string; goal: string } | null>(null);
  const {
    project, onNotify, onProjectStatsChanged, workOrders, setWorkOrders, allPages, setActiveDetailId,
    autoConfirmOnAccept, selectedPageId, setConvertingAnnotations, setReworkModalOpen, reworkNote, setReworkNote,
    setReworkBusy, setAcceptBusy, setStatusBusy, setDeletingOrder, setComments, commentText,
    setCommentText, commentAuthor, setSubmittingComment, setBriefBusy, setBriefCopied, setBriefPreviewOpen,
    setBriefPreviewMode, setBriefData, setStageActionBusy, selectedBatchIds, setSelectedBatchIds,
    setBatchAccepting, setRescopeModalOpen, rescopeTitle, setRescopeTitle, rescopeGoal, setRescopeGoal,
    rescopeKeepPageIds, setRescopeKeepPageIds, rescopeReason, setRescopeReason, setRescopeBusy,
    setLessonModalOpen, lessonTitle, setLessonTitle, lessonCategory, setLessonCategory, lessonSummary,
    setLessonSummary, setLessonBusy, loadData, selectedOrder, loadComments,
    openAnnotations, awaitingReviewOrders, selectedOrderReqPages,
    setRescopeRevision, rescopeRevision, setRescopePages, rescopePages,
  } = ws;

  const declaredVersion = declaration.orderId === selectedOrder?.id ? declaration.versionId.trim() : '';
  const setDeclaredVersion = (versionId: string) => setDeclaration({ orderId: selectedOrder?.id ?? '', versionId, evidence:[] });
  const criterionEvidence = declaredVersion ? declaration.evidence : [];
  const setCriterionEvidence = (evidence:CriterionEvidence[]) => setDeclaration(prev=>({...prev,evidence}));

  /**
   * v2.7.14: the server refuses acceptance while annotations are open (code `open_annotations`).
   * Ask the PM once; on yes, retry with `acceptWithOpenAnnotations` — the annotations stay open.
   */
  async function withOpenAnnotationConsent<T>(run: (acceptWithOpenAnnotations: boolean) => Promise<T>): Promise<T | null> {
    try {
      return await run(false);
    } catch (err) {
      if (!(err instanceof ApiError) || err.data?.code !== 'open_annotations') throw err;
      const ok = (await confirmMessage(
        `${err.message}\n\n仍要「带遗留验收」吗？遗留评论会保持未处理状态，继续出现在「待处理评论」中。`
      ));
      return ok ? run(true) : null;
    }
  }

  async function previewAcceptance(ids: string[]) {
    const revisions: Record<string, string> = {};
    const lines = [];
    const lintExceptionReasons:Record<string,string> = {};
    for (const id of ids) {
      const scope = await api.workOrderAcceptanceScope(id,autoConfirmOnAccept);
      revisions[id] = scope.revision;
      lines.push(workOrders.find((w) => w.id === id)?.title ?? id);
      if (scope.briefAlignment) {
        const { used, current, differences } = scope.briefAlignment;
        lines.push(used ? `交付使用简报 v${used.number} · 最近确认 v${current?.number ?? used.number}` : '交付未声明简报版本');
        for (const detail of scope.briefAlignment.details ?? []) {
          lines.push(detail.label);
          if (detail.before) lines.push('  原简报 · ' + detail.before);
          if (detail.after) lines.push('  当前 · ' + detail.after);
        }
        if (scope.briefAlignment.historicalDetailsRestricted) lines.push('原简报的参考资料超出当前授权，仅显示变更类别');
        if (used) lines.push(differences.length ? '与当前范围的差异 · ' + differences.join('、') : '与当前范围及验收依据一致');
      }
      for (const item of scope.targets) {
        // v2.14.x: the server's own decision (新建 vN / 复用 vN / 无草稿 / 保持版本), the same one the
        // acceptance receipt will record — never a guess made here.
        const decision = autoConfirmOnAccept ? item : item.whenUnconfirmed ?? item;
        const action = decision.actionLabel ?? '保持当前版本';
        lines.push(
          `  ${item.type === 'page_html' ? '页面' : 'PRD'} · ${item.code} ${item.title} · ${action}`
        );
        if (item.resourceWarning) lines.push(`    ⚠ ${item.resourceWarning}`);
      }
      if (scope.lintErrors?.length) {
        const findings=scope.lintErrors.map(issue=>{
          const target=scope.targets.find(t=>t.id===issue.entityId);
          return [target?.title ?? issue.entityId,issue.code,issue.message,issue.suggestion].filter(Boolean).join(' · ');
        });
        const reason=await promptAction({title:'定稿体检例外 · '+(workOrders.find(w=>w.id===id)?.title ?? id),
          body:findings.join('\n'),placeholder:'填写负责人批准这些错误随本版定稿的理由，可取消后修正',
          confirmLabel:'记录本单例外理由',minLength:1});
        if (!reason?.trim()) return null;
        if (reason.trim().length>1500) throw new Error('例外理由请控制在 1500 字以内');
        lintExceptionReasons[id]=reason.trim();
        lines.push('本单定稿例外 · '+reason.trim(),...findings);
      }
      if (scope.deliveryReport) {
        if (scope.goal) lines.push('工单目标 · ' + scope.goal);
        if (scope.scope?.acceptance?.length) lines.push('验收条件', ...scope.scope.acceptance);
        if (scope.deliveryKind) lines.push(WORK_ORDER_DELIVERY_LABELS[scope.deliveryKind]);
        if (scope.deliveryReport.decision) lines.push('建议决定 · ' + RESEARCH_DECISION_LABELS[scope.deliveryReport.decision]);
        lines.push(scope.deliveryReport.content, '证据来源 · ' + scope.deliveryReport.evidence);
        if (scope.deliveryReport.counterEvidence) lines.push('反例或局限 · ' + scope.deliveryReport.counterEvidence);
        if (scope.deliveryReport.reopenCondition) lines.push('重开条件 · ' + scope.deliveryReport.reopenCondition);
      } else if (!scope.targets.length) lines.push('  本单没有关联交付物');
    }
    return (await confirmMessage(['确认验收以下工单及交付物？', ...lines].join('\n'))) ? {revisions,lintExceptionReasons} : null;
  }

  const handleBatchAccept = async () => {
    // v2.14.1: only what was explicitly ticked — never "everything pending" by default.
    const targetIds = selectedBatchIds.filter((id) => awaitingReviewOrders.some((w) => w.id === id));
    if (targetIds.length === 0) return;
    setBatchAccepting(true);
    try {
      const preview = await previewAcceptance(targetIds);
      if (!preview) return;
      const res = await withOpenAnnotationConsent((acceptWithOpenAnnotations) =>
        api.batchAcceptWorkOrders(project.id, {
          workOrderIds: targetIds,
          ...preview,
          confirmMilestones: autoConfirmOnAccept,
          acceptWithOpenAnnotations,
        })
      );
      if (!res) return;
      setSelectedBatchIds([]);
      await loadData();
      onProjectStatsChanged();
      onNotify(
        `批量验收完成：成功 ${res.acceptedCount} 条${res.failedCount > 0 ? `，失败 ${res.failedCount} 条` : ''}`,
        res.failedCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '批量验收失败', 'error');
    } finally {
      setBatchAccepting(false);
    }
  };

  const goalOf = (o: { goal?: string | null; brief?: string | null; description?: string | null }) =>
    o.goal || o.brief || o.description || '';

  const openRescopeModal = async () => {
    if (!selectedOrder) return;
    setRescopeReason('');
    try {
      // The current page set and its revision, read fresh so the save compares against what is shown.
      const fresh = await api.getWorkOrder(selectedOrder.id);
      rescopeBase.current = { title: fresh.title, goal: goalOf(fresh) };
      setRescopeTitle(fresh.title);
      setRescopeGoal(goalOf(fresh));
      const scopePages = fresh.pipeline?.deliveryKind && fresh.pipeline.deliveryKind !== 'product' ? [] : fresh.scopePages ?? [];
      setRescopePages(scopePages);
      setRescopeRevision(fresh.scopeRevision ?? null);
      setRescopeKeepPageIds(scopePages.map((p) => p.id));
      setRescopeModalOpen(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '读取工单范围失败', 'error');
    }
  };

  const handleSubmitRescope = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    const base = rescopeBase.current ?? { title: selectedOrder.title, goal: goalOf(selectedOrder) };
    const nextTitle = rescopeTitle.trim();
    const nextGoal = rescopeGoal.trim();
    const titleChanged = Boolean(nextTitle) && nextTitle !== base.title.trim();
    const goalChanged = nextGoal !== base.goal.trim();
    setRescopeBusy(true);
    try {
      if (titleChanged || goalChanged) {
        const now = await api.getWorkOrder(selectedOrder.id);
        const clash: string[] = [];
        if (titleChanged && now.title.trim() !== base.title.trim()) clash.push('标题');
        if (goalChanged && goalOf(now).trim() !== base.goal.trim()) clash.push('目标');
        if (clash.length > 0) {
          rescopeBase.current = { title: now.title, goal: goalOf(now) };
          onNotify(`打开后有人改了${clash.join('和')}（现为「${clash[0] === '标题' ? now.title : goalOf(now)}」），你的修改仍保留在框里，确认无误再保存一次`, 'info');
          return;
        }
      }
      const updated = await api.rescopeWorkOrder(selectedOrder.id, {
        ...(titleChanged ? { title: nextTitle } : {}),
        ...(goalChanged ? { goal: nextGoal } : {}),
        ...(rescopePages.length > 0
          ? {
              removePageIds: rescopePages.filter((p) => !rescopeKeepPageIds.includes(p.id)).map((p) => p.id),
              scopeRevision: rescopeRevision ?? undefined,
            }
          : {}),
        ...(rescopeReason.trim() ? { reason: rescopeReason.trim() } : {}),
      });
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? { ...w, ...updated } : w)));
      setRescopeModalOpen(false);
      void loadComments();
      onProjectStatsChanged();
      onNotify(`已完成协作工单「${updated.title}」的范围调整`, 'success');
    } catch (err) {
      // Someone changed the page set after the dialog opened: show the current set, keep the dialog open.
      if (err instanceof ApiError && err.status === 409 && Array.isArray(err.data?.pages)) {
        const pages = err.data.pages as Array<{ id: string; code: string; title: string }>;
        const added = pages.filter((p) => !rescopePages.some((o) => o.id === p.id)).map((p) => p.id);
        setRescopePages(pages);
        setRescopeRevision(typeof err.data.scopeRevision === 'string' ? err.data.scopeRevision : null);
        setRescopeKeepPageIds((prev) => [...prev.filter((id) => pages.some((p) => p.id === id)), ...added]);
        onNotify('打开后有人调整了页面，已刷新列表（新页面默认保留），请再确认一次', 'info');
        return;
      }
      onNotify(err instanceof Error ? err.message : '范围调整失败', 'error');
    } finally {
      setRescopeBusy(false);
    }
  };

  const openLessonModal = () => {
    if (!selectedOrder) return;
    setLessonTitle(`${selectedOrder.title} · 复盘经验`);
    setLessonCategory('workflow');
    setLessonSummary('');
    setLessonModalOpen(true);
  };

  const handleSubmitLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrder || !lessonTitle.trim() || !lessonSummary.trim()) return;
    setLessonBusy(true);
    try {
      await api.createLesson({
        projectId: project.id,
        workOrderId: selectedOrder.id,
        title: lessonTitle.trim(),
        summary: lessonSummary.trim(),
        category: lessonCategory,
      });
      setLessonModalOpen(false);
      setLessonTitle('');
      setLessonSummary('');
      onNotify('已沉淀复盘经验至「产品方法库 → 复盘与采纳」', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '沉淀复盘经验失败', 'error');
    } finally {
      setLessonBusy(false);
    }
  };

  const handleConvertAnnotationsToWorkOrder = async () => {
    if (!selectedPageId || openAnnotations.length === 0) return;
    const pageObj = allPages.find((p) => p.id === selectedPageId);
    setConvertingAnnotations(true);
    const convert = async (ids: string[]) => {
      const created = await api.convertAnnotationsToWorkOrder({
        projectId: project.id,
        pageId: selectedPageId,
        annotationIds: ids,
        title: pageObj ? `【画布评论修订】${pageObj.title}（${ids.length} 条）` : `画布评论修订（${ids.length} 条）`,
      });
      await loadData();
      setActiveDetailId(created.id);
      onProjectStatsChanged();
      onNotify(`已将 ${ids.length} 条评论转为协作工单「${created.title}」`, 'success');
    };
    try {
      await convert(openAnnotations.map((a) => a.id));
    } catch (err) {
      // v2.14.x: comments already owned by another order are never moved silently (that would change
      // what that order must fix). Offer to convert only the free ones; moving is a deliberate act elsewhere.
      const conflicts = err instanceof ApiError && err.status === 409
        ? ((err.data?.conflicts ?? []) as Array<{ annotationId: string; workOrderId: string }>)
        : [];
      if (conflicts.length > 0) {
        const taken = new Set(conflicts.map((c) => c.annotationId));
        const free = openAnnotations.filter((a) => !taken.has(a.id)).map((a) => a.id);
        const owners = [...new Set(conflicts.map((c) => c.workOrderId))]
          .map((id) => workOrders.find((w) => w.id === id)?.title ?? id)
          .join('、');
        if (free.length === 0) {
          onNotify(`这些评论都已归属其他协作工单（${owners}），无需再转`, 'info');
        } else if (
          await confirmMessage(`其中 ${conflicts.length} 条评论已归属「${owners}」，只把其余 ${free.length} 条转成新协作工单？`, {
            confirmLabel: `只转 ${free.length} 条`,
            cancelLabel: '取消',
          })
        ) {
          try {
            await convert(free);
          } catch (err2) {
            onNotify(err2 instanceof Error ? err2.message : '评论转协作工单失败', 'error');
          }
        }
        return;
      }
      onNotify(err instanceof Error ? err.message : '评论转协作工单失败', 'error');
    } finally {
      setConvertingAnnotations(false);
    }
  };

  const handleChangeStatus = async (nextStatus: WorkOrderStatus) => {
    if (!selectedOrder || selectedOrder.status === nextStatus) return;
    setStatusBusy(true);
    try {
      const updated = await api.updateWorkOrder(selectedOrder.id, { status: nextStatus });
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? { ...w, ...updated } : w)));
      onProjectStatsChanged();
      const label = STATUS_META[nextStatus]?.label ?? nextStatus;
      onNotify(`协作工单状态已更新为「${label}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '状态更新失败', 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  // v2.14.x: submit and reopen go through the server's single command (same rules as the stage bar and MCP).
  const handleSubmitForReview = async () => {
    if (!selectedOrder) return;
    setStatusBusy(true);
    try {
      const updated = await api.updateWorkOrder(selectedOrder.id, { status: 'awaiting_review', briefVersionId: declaredVersion || undefined, criterionEvidence:declaredVersion ? criterionEvidence : undefined });
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? { ...w, ...updated } : w)));
      onProjectStatsChanged();
      setDeclaredVersion('');
      onNotify('已提交验收，等待负责人验收', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '提交验收失败', 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const handleReopenWorkOrder = async () => {
    if (!selectedOrder) return;
    const reason = await promptAction({
      title: `重新打开「${selectedOrder.title}」`,
      body: '工单会回到「进行中」，原因会记入时间线并通知负责人。',
      placeholder: '例如：验收后发现退款页漏了一个状态',
      confirmLabel: '重新打开',
      minLength: 1,
    });
    if (!reason?.trim()) return;
    setStatusBusy(true);
    try {
      const updated = await api.reopenWorkOrder(selectedOrder.id, reason.trim().slice(0, 500));
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? { ...w, ...updated } : w)));
      onProjectStatsChanged();
      void loadComments();
      onNotify('工单已重新打开', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重新打开失败', 'error');
    } finally {
      setStatusBusy(false);
    }
  };

  const handleDeleteWorkOrder = async () => {
    if (!selectedOrder) return;
    if (!(await confirmMessage(`确定删除协作工单「${selectedOrder.title}」吗？此操作不可恢复。`))) {
      return;
    }
    setDeletingOrder(true);
    try {
      await api.deleteWorkOrder(selectedOrder.id);
      setWorkOrders((prev) => prev.filter((w) => w.id !== selectedOrder.id));
      setActiveDetailId(null);
      onProjectStatsChanged();
      onNotify(`已删除协作工单「${selectedOrder.title}」`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除协作工单失败', 'error');
    } finally {
      setDeletingOrder(false);
    }
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrder || !commentText.trim()) return;
    const orderId = selectedOrder.id;
    const sent = commentText.trim();
    setSubmittingComment(true);
    try {
      const created = await api.createWorkOrderComment(orderId, {
        content: sent,
        authorName: commentAuthor.trim() || '产品经理',
        authorRole: 'pm',
      });
      // Only touch the list / box if the same order is still open, and only clear what was sent.
      if (ws.activeOrderIdRef.current !== orderId) return;
      setComments((prev) => [...prev, created]);
      setCommentText((prev) => (prev.trim() === sent ? '' : prev));
      onNotify('已添加协作工单评论', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '发送评论失败', 'error');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleSubmitRework = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setReworkBusy(true);
    try {
      const updated = await api.reworkWorkOrderWithAnnotations(
        selectedOrder.id,
        reworkNote.trim() || undefined
      );
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      setReworkNote('');
      setReworkModalOpen(false);
      void loadComments();
      onProjectStatsChanged();
      onNotify(`已带着 ${openAnnotations.length} 条评论发起 AI 返工`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '发起返工失败', 'error');
    } finally {
      setReworkBusy(false);
    }
  };

  const handleAcceptWorkOrder = async () => {
    if (!selectedOrder) return;
    setAcceptBusy(true);
    try {
      const preview = await previewAcceptance([selectedOrder.id]);
      if (!preview) return;
      const updated = await withOpenAnnotationConsent((acceptWithOpenAnnotations) =>
        api.acceptWorkOrder(selectedOrder.id, {
          revision: preview.revisions[selectedOrder.id],
          ...(preview.lintExceptionReasons[selectedOrder.id] ? {confirmLintErrors:true,lintExceptionReason:preview.lintExceptionReasons[selectedOrder.id]} : {}),
          confirmMilestones: autoConfirmOnAccept,
          acceptWithOpenAnnotations,
        })
      );
      if (!updated) return;
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
      onProjectStatsChanged();
      const confirmedCount = updated.confirmedMilestones?.length ?? 0;
      onNotify(
        confirmedCount > 0
          ? `协作工单「${selectedOrder.title}」已验收通过，并定稿 ${confirmedCount} 项交付物`
          : `协作工单「${selectedOrder.title}」已验收通过`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '验收操作失败', 'error');
    } finally {
      setAcceptBusy(false);
    }
  };

  const briefGeneration = useRef(0);
  useLayoutEffect(() => {
    setBriefBusy(false);
    setBriefPreviewOpen(false);
    return () => { briefGeneration.current++; };
  }, [selectedOrder?.id, setBriefBusy, setBriefPreviewOpen]);
  const closeBrief = () => {
    briefGeneration.current++;
    setBriefPreviewOpen(false);
    setBriefData(null);
    setBriefBusy(false);
  };
  const fetchWorkOrderBrief = async (workOrderId: string, versionId?: string): Promise<WorkOrderBriefResult | null> => {
    const generation = ++briefGeneration.current;
    setBriefData(null);
    setBriefBusy(true);
    try {
      const result = await api.getWorkOrderBrief(workOrderId, versionId);
      if (!versionId) {
        const {review} = await requestJson<{review:import('@persim/shared').CriterionReview|null}>('/api/work-orders/'+encodeURIComponent(workOrderId)+'/criterion-review');
        if (review?.items.some(item=>item.verdict==='revise')) {
          const feedback = '\n\n## 上轮验收回执 '+review.receiptId+'（简报 '+review.versionId+'）\n' +
            review.items.map(item=>(item.verdict==='pass'?'已通过':'需补充')+' · '+item.criterion+' · '+item.reason).join('\n');
          result.fullBrief += feedback;
          result.relayPrompt += feedback;
        }
      }
      if (generation !== briefGeneration.current || result.workOrderId !== workOrderId) return null;
      setBriefData(result);
      return result;
    } catch (err) {
      if (generation === briefGeneration.current) onNotify(err instanceof Error ? err.message : '组装 AI 接力指令失败', 'error');
      return null;
    } finally {
      if (generation === briefGeneration.current) setBriefBusy(false);
    }
  };

  const markBriefCopied = () => {
    setBriefCopied(true);
    window.setTimeout(() => setBriefCopied(false), 2200);
  };

  const handleCopyAiBrief = async () => {
    if (!selectedOrder) return;
    const result = await fetchWorkOrderBrief(selectedOrder.id);
    if (!result) return;
    const relayText = result.fullBrief || result.relayPrompt || result.brief;
    try {
      await navigator.clipboard.writeText(relayText);
      markBriefCopied();
      onNotify(
        '已复制工单简报，可直接交给任意模型',
        'success'
      );
    } catch {
      setBriefPreviewMode('full');
      setBriefPreviewOpen(true);
      onNotify('剪贴板受限，已为你打开预览窗口请手动复制', 'info');
    }
  };

  const handleOpenBriefPreview = async () => {
    if (!selectedOrder) return;
    setBriefPreviewMode('full');
    setBriefPreviewOpen(true);
    await fetchWorkOrderBrief(selectedOrder.id);
  };

  const handleRunStageAction = async (action: StageActionType, taskId?: string,
    details: { scope?: Partial<WorkOrderScopeRecord>; deliveryReport?: WorkOrderDeliveryReport } = {}) => {
    if (!selectedOrder) return false;
    const busyKey = taskId ? `${action}:${taskId}` : action;
    setStageActionBusy(busyKey);
    try {
      const updated = await api.runWorkOrderStageAction(selectedOrder.id, {
        action,
        ...(taskId ? { taskId } : {}),
        ...(action === 'submit_review' && declaredVersion ? { briefVersionId: declaredVersion, criterionEvidence } : {}),
        ...details,
      });
      setWorkOrders((prev) => prev.map((w) => (w.id === updated.id ? { ...w, ...updated } : w)));
      setBriefData(null);
      void loadComments();
      onProjectStatsChanged();
      if (action === 'confirm_scope' || action === 'authorize_delivery') {
        onNotify('范围和交付物已确认，可以开始执行', 'success');
      } else if (action === 'submit_review') {
        setDeclaredVersion('');
        onNotify('交付物已提交，等待负责人验收', 'success');
      } else if (action === 'toggle_task') {
        const toggledTask = updated.pipeline?.tasks.find((t) => t.id === taskId);
        if (toggledTask) {
          const stLabel =
            toggledTask.status === 'completed'
              ? '已完成 ✓'
              : toggledTask.status === 'working'
                ? '进行中 ●'
                : '待开始 ○';
          onNotify(`基线任务「${toggledTask.name}」已切换为：${stLabel}`, 'info');
        }
      }
      return true;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新工作流阶段失败', 'error');
      return false;
    } finally {
      setStageActionBusy(null);
    }
  };

  return {
    handleBatchAccept, openRescopeModal, handleSubmitRescope, openLessonModal, handleSubmitLesson,
    handleConvertAnnotationsToWorkOrder, handleChangeStatus, handleSubmitForReview, handleReopenWorkOrder,
    handleDeleteWorkOrder, handleAddComment, handleSubmitRework, handleAcceptWorkOrder,
    declaredVersion, setDeclaredVersion, criterionEvidence, setCriterionEvidence, closeBrief, fetchWorkOrderBrief, markBriefCopied, handleCopyAiBrief, handleOpenBriefPreview,
    handleRunStageAction, previewAcceptance,
  };
}
