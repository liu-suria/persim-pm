import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function DesktopCanvas({ m }: { m: PrototypeStageModel }) {
  const {
    projectId,
    page,
    requirement,
    endpoint,
    allPages,
    flowRules,
    onFlowRulesChanged,
    pageNotifications,
    onPageNotificationsChanged,
    displayCode,
    onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    onChangeItemsSaved,
    onSelectPage,
    lineage,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    flowScopeMode,
    setFlowScopeMode,
    contextRefPageIds,
  } = m;
  return (
    <>
      <div className="relative h-full w-full">
        <FrameContent m={m} />
        {!m.readOnly && desktopSpecDrawerOpen && (
          <MobilePageSpecPanel
            asDrawer
            onCloseDrawer={() => setDesktopSpecDrawerOpen(false)}
            projectId={projectId}
            pageId={page.id}
            page={page}
            endpointId={endpoint?.id}
            currentRequirementId={requirement?.id}
            currentRequirementCode={requirement?.code}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            onFlowRulesChanged={onFlowRulesChanged}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
            flowScopeMode={flowScopeMode}
            onChangeFlowScopeMode={setFlowScopeMode}
            contextRefPageIds={contextRefPageIds}
            upstream={lineage.upstream}
            downstream={lineage.downstream}
            specMd={page.specMd}
            onOpenSpecialSpecs={onOpenSpecialSpecs}
            canEditSpec={canEditSpec}
            onSpecSaved={onSpecSaved}
            onChangeItemsSaved={onChangeItemsSaved}
            onSelectPage={targetId => {
              setDesktopSpecDrawerOpen(false);
              onSelectPage(targetId);
            }}
          />
        )}
      </div>
    </>
  );
}
