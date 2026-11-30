import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function DesktopCanvas({ m }: { m: PrototypeStageModel }) {
  const {
    projectId,
    page,
    allPages,
    flowRules,
    pageNotifications,
    onPageNotificationsChanged,
    displayCode,
    onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    onChangeItemsSaved,
    onSelectPage,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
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
            isInternalPreview={m.isInternalPreview}
            pageId={page.id}
            page={page}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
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
