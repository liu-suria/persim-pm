import type { RequirementFlowView } from '@persim/shared';
import { endpointFormFactor } from '@persim/shared';
import type { MouseEvent, ReactNode } from 'react';
import { ChevronRight, FileCode2, Folder, FolderOpen, GitBranch, Monitor, Smartphone } from 'lucide-react';
import { Collapse } from '../components/ui/motion';
import { reviewRenderHref } from '../lib/review-links';
import { prefetchPageRender } from './app/pageRenderPrefetch';
import { ReviewStatusBadge } from './badges';
import type { PageMenuTreeNode } from './page-directory';
import { flowScreens } from './prototype-stage/flow-links';
import { splitFlowTitle } from './review-sidebar-model';
import type { MainSelection, ReviewPage, ReviewRequirementPageRef } from './types';

/** Warms the prototype render a row would open, using the page's confirmed revision as the cache key. */
function prefetchSidebarPage(projectId: string | undefined, pageId: string, page: ReviewPage | undefined, entryFile: string | undefined, mobileViewport: boolean) {
  if (!projectId) return;
  const rev = page ? `r2-${page.confirmedVersion ?? 0}-${page.updatedAt ?? ''}` : undefined;
  prefetchPageRender(reviewRenderHref(projectId, pageId, { entryFile, mobileViewport, rev: rev && rev !== 'r2-0-' ? rev : undefined }));
}

export function SidebarPageRow({
  page: pg, projectId, mobileViewport, active, versionCount, menuPathTag, subtitle, indentPx, showStatusBadge,
  onSelect, onContextMenu, statusAction,
}: {
  page: ReviewPage;
  projectId?: string;
  mobileViewport: boolean;
  active: boolean;
  versionCount: number;
  menuPathTag?: string;
  subtitle?: string;
  indentPx?: number;
  showStatusBadge: boolean;
  onSelect: () => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
  statusAction: ReactNode;
}) {
  return (
    <div className="flex items-center">
      <button
        type="button"
        data-review-active={active ? 'true' : undefined}
        onMouseEnter={() => prefetchSidebarPage(projectId, pg.id, pg, pg.entryFile, mobileViewport)}
        onClick={onSelect}
        onContextMenu={onContextMenu}
        style={indentPx ? { paddingLeft: `${indentPx}px` } : undefined}
        title={pg.title}
        className={`group relative flex w-full flex-col gap-0.5 px-2.5 py-1.5 text-left transition ${
          active
            ? 'bg-[#465969] text-white shadow-[inset_3px_0_0_#ffda45]'
            : 'text-[#cbd5e1] hover:bg-[#2d3b47] hover:text-white'
        }`}
      >
        <div className="flex w-full items-center justify-between gap-1.5">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-normal">
            <FileCode2 className="h-3 w-3 shrink-0 text-[#7f95a8] group-hover:text-[#cbd5e1]" />
            <span className="truncate">{pg.title}</span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {versionCount > 1 && (
              <span
                title={`共 ${versionCount} 个需求迭代版本，默认打开最新版`}
                className="rounded border border-[#f5aa5c]/30 bg-[#f5aa5c]/15 px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-[#f5aa5c]"
              >
                {versionCount}版
              </span>
            )}
            {showStatusBadge && <ReviewStatusBadge status={pg.status} kind="page" theme="dark" compact />}
          </div>
        </div>
        {menuPathTag && <div className="truncate pl-[18px] text-[10px] text-[#7f95a8]">{menuPathTag}</div>}
        {subtitle && <div className="truncate pl-[18px] text-[10px] text-[#8aa0b3]">{subtitle}</div>}
      </button>
      {statusAction}
    </div>
  );
}

/** A flow in a requirement's endpoint group: opens its first screen; a "分组 · 名称" title shows the group once. */
export function SidebarFlowRow({
  flow: fl, previousTitle, selection, projectId, pageById, mobileViewport, hideStatus, canChangeStatus, onSelect, onOpenStatus,
}: {
  flow: RequirementFlowView;
  previousTitle: string | null;
  selection: MainSelection;
  projectId?: string;
  pageById: Map<string, ReviewPage>;
  mobileViewport: boolean;
  hideStatus: boolean;
  canChangeStatus: boolean;
  onSelect: (firstPageId: string) => void;
  onOpenStatus: (event: MouseEvent<HTMLElement>) => void;
}) {
  const screens = flowScreens(fl.nodes);
  const firstPageNode = screens.first;
  const firstPageId = firstPageNode?.pageId ?? null;
  const isSelectedFlow =
    selection.type === 'page' && (selection.flowId ? selection.flowId === fl.id : screens.pageIds.has(selection.id));
  const { group: curGroup, label: displayTitle } = splitFlowTitle(fl.title);
  const prevGroup = previousTitle !== null ? splitFlowTitle(previousTitle).group : '';
  const showGroupHeader = Boolean(curGroup) && curGroup !== prevGroup;
  return (
    <div>
      {showGroupHeader && (
        <div className={`flex items-center gap-1.5 px-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[#6d879e] ${previousTitle !== null ? 'mt-2 pt-1.5 border-t border-white/[0.06]' : 'mt-0.5'}`}>
          <span>{curGroup}</span>
        </div>
      )}
      <button
        type="button"
        disabled={!firstPageId}
        data-review-active={isSelectedFlow ? 'true' : undefined}
        onClick={() => { if (firstPageId) onSelect(firstPageId); }}
        onMouseEnter={() => {
          if (!firstPageId) return;
          const pg = pageById.get(firstPageId);
          prefetchSidebarPage(projectId, firstPageId, pg, firstPageNode?.page?.entryFile || pg?.entryFile, mobileViewport);
        }}
        onContextMenu={onOpenStatus}
        title={canChangeStatus ? `${fl.description || fl.title}（右键修改流程状态）` : (fl.description || fl.title)}
        className={`group/row flex w-full items-start gap-1.5 rounded-r-md px-2 py-1.5 text-left text-[12px] transition-colors ${
          isSelectedFlow
            ? 'bg-[#2f3f4e] text-white shadow-[inset_2px_0_0_#f5aa5c]'
            : 'text-[#cfdbe6] hover:bg-white/[0.04] hover:text-white'
        }`}
      >
        <GitBranch
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${isSelectedFlow ? 'text-[#f5aa5c]' : 'text-[#7c92a6] group-hover/row:text-[#cfdbe6]'}`}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium leading-snug text-[12.5px]">{displayTitle}</div>
          <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] text-[#7f95a8]">
            <div className="flex min-w-0 items-center gap-1.5">
              {fl.flowVersionCode && (
                <span className="shrink-0 rounded bg-white/[0.06] px-1 font-mono text-[9.5px] font-semibold text-[#f5aa5c]">
                  {fl.flowVersionCode}
                </span>
              )}
              <span className="truncate">{screens.count} 屏</span>
            </div>
            {!hideStatus && (
              <span className="shrink-0">
                <ReviewStatusBadge status={fl.reviewStatus || 'ready'} kind="page" theme="dark" compact subtle
                  interactive={canChangeStatus} onClick={onOpenStatus} />
              </span>
            )}
          </div>
        </div>
      </button>
    </div>
  );
}

/** Existing pages a requirement only links to (no development needed). */
export function SidebarRefPages({ refs, selection, onSelect }: {
  refs: Array<{ ref: ReviewRequirementPageRef; page: ReviewPage }>;
  selection: MainSelection;
  onSelect: (pageId: string) => void;
}) {
  return (
    <div className="py-1 px-2">
      <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-medium text-slate-400">
        <span>仅串联 · 无需开发</span>
        <span className="font-mono text-[9.5px] opacity-75">{refs.length}</span>
      </div>
      <div className="mt-1 space-y-1">
        {refs.map(({ ref, page: refPage }) => {
          const isSelected = selection.type === 'page' && selection.id === refPage.id;
          return (
            <button
              key={ref.id}
              type="button"
              onClick={() => onSelect(refPage.id)}
              title={ref.note ? `仅串联入口：${ref.note}` : '存量引用页面（无需开发，仅串联路径）'}
              className={`flex w-full items-center gap-1.5 rounded border border-dashed px-2 py-1 text-left text-[11px] transition cursor-pointer ${
                isSelected
                  ? 'border-review-400 bg-review-500/20 text-white'
                  : 'border-white/15 bg-white/[0.03] text-slate-300/80 hover:border-white/30 hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              <span className="shrink-0 font-mono text-[10px] text-slate-400">{refPage.code}</span>
              <span className="min-w-0 flex-1 truncate">{refPage.title}</span>
              <span className="shrink-0 rounded bg-white/10 px-1 py-0.5 text-[9px] text-slate-400">引用</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

type PageRowRenderer = (
  pg: ReviewPage,
  options?: { subtitle?: string; versionCount?: number; activeOverride?: boolean; indentPx?: number },
) => ReactNode;

/** The pages view's menu folders, recursively; a row is active when any of its version instances is selected. */
export function SidebarMenuTree({ node, depth, collapsedFolders, onToggleFolder, selection, renderPageRow }: {
  node: PageMenuTreeNode;
  depth: number;
  collapsedFolders: Record<string, boolean>;
  onToggleFolder: (key: string) => void;
  selection: MainSelection;
  renderPageRow: PageRowRenderer;
}) {
  const isCollapsed = Boolean(collapsedFolders[node.key]);
  const folderIndent = 10 + depth * 12;
  const itemIndent = 24 + depth * 12;
  return (
    <div>
      <button
        type="button"
        onClick={() => onToggleFolder(node.key)}
        style={{ paddingLeft: `${folderIndent}px` }}
        className="flex w-full items-center justify-between gap-1.5 pr-2.5 py-1.5 text-left text-[11px] font-medium text-[#a9bccd] transition hover:bg-[#2a3642] hover:text-white"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <ChevronRight data-open={!isCollapsed} className="ui-chevron h-3 w-3 shrink-0 text-[#7f95a8]" />
          {isCollapsed ? <Folder className="h-3 w-3 shrink-0 text-[#d4a359]" /> : <FolderOpen className="h-3 w-3 shrink-0 text-[#f5aa5c]" />}
          <span className="truncate">{node.name}</span>
        </span>
        <span className="shrink-0 font-mono text-[9.5px] text-[#7f95a8]">{node.totalCount}</span>
      </button>
      <Collapse open={!isCollapsed} lazy>
        <div className="border-l border-white/[0.06] ml-3">
          {node.children.map(child => (
            <SidebarMenuTree key={child.key} node={child} depth={depth + 1} collapsedFolders={collapsedFolders}
              onToggleFolder={onToggleFolder} selection={selection} renderPageRow={renderPageRow} />
          ))}
          {node.items.map(item => {
            const isRowActive =
              selection.type === 'page' &&
              (selection.id === item.latest.id || item.allInstances.some(inst => inst.id === selection.id));
            const entryCount = item.latest.entries?.length ?? 0;
            return renderPageRow(item.latest, {
              subtitle: entryCount > 1 ? `共 ${entryCount} 个子视图` : undefined,
              versionCount: item.versionCount,
              activeOverride: isRowActive,
              indentPx: itemIndent,
            });
          })}
        </div>
      </Collapse>
    </div>
  );
}

/** A requirement's endpoint group heading: desktop, mini-program or other app icon, and its flow and page counts. */
export function SidebarEndpointHeader({ kind, label, flowCount, pageCount }: {
  kind?: string;
  label: string;
  flowCount: number;
  pageCount: number;
}) {
  const EpIcon = endpointFormFactor(kind) === 'desktop' ? Monitor : Smartphone;
  const iconCls = endpointFormFactor(kind) === 'desktop' ? 'text-sky-400' : kind === 'miniprogram' ? 'text-emerald-400' : 'text-amber-400';
  return (
    <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-0.5">
      <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold tracking-wide text-[#cbd8e6]">
        <EpIcon className={`h-3.5 w-3.5 shrink-0 ${iconCls}`} />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-mono text-[10px] text-[#6d8398]">
        {flowCount > 0 ? `${flowCount} 流程 · ${pageCount} 页` : `${pageCount} 页`}
      </span>
    </div>
  );
}
