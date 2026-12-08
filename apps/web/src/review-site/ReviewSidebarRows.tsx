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
  const screenCount = Math.max(1, pg.entries?.length ?? 1);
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
        className={`group relative flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition cursor-pointer ${
          active
            ? 'bg-[#fef3c7] text-[#92400e] font-semibold shadow-[inset_2.5px_0_0_#b45309]'
            : 'text-[#44403c] hover:bg-[#f5f5f4] hover:text-[#1c1917]'
        }`}
      >
        <div className="flex w-full items-start justify-between gap-2">
          <span className="flex min-w-0 flex-1 items-start gap-1.5 text-[12px] leading-snug">
            <FileCode2 className={`mt-0.5 h-3 w-3 shrink-0 ${active ? 'text-[#b45309]' : 'text-[#a8a29e] group-hover:text-[#57534e]'}`} />
            <span className="whitespace-normal break-words">{pg.title}</span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1 pt-0.5">
            {versionCount > 1 && (
              <span
                title={`共 ${versionCount} 个需求迭代版本，默认打开最新版`}
                className="rounded border border-[#fed7aa] bg-[#fff7ed] px-1 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-[#c2410c]"
              >
                {versionCount}版
              </span>
            )}
            <span
              className={`shrink-0 rounded-full px-1.5 py-[1px] font-mono text-[10px] leading-tight ${
                active
                  ? 'bg-[#fde68a]/80 font-semibold text-[#92400e]'
                  : 'bg-[#f5f4f0] text-[#78716c] group-hover:bg-[#e7e5e4]'
              }`}
            >
              {screenCount} 屏
            </span>
            {showStatusBadge && <ReviewStatusBadge status={pg.status} kind="page" theme="light" compact />}
          </div>
        </div>
        {(pg.code || menuPathTag) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-[18px]">
            {pg.code && (
              <span
                className={`rounded px-1 font-mono text-[9.5px] font-semibold ${
                  active ? 'bg-white/70 text-[#92400e]' : 'bg-[#f5f4f0] text-[#92400e]/80'
                }`}
              >
                {pg.code}
              </span>
            )}
            {menuPathTag && (
              <span className="whitespace-normal break-words text-[10px] text-[#78716c]">{menuPathTag}</span>
            )}
          </div>
        )}
        {subtitle && <div className="whitespace-normal break-words pl-[18px] text-[10px] text-[#78716c]">{subtitle}</div>}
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
        <div className={`flex items-center gap-1.5 px-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[#a8a29e] ${previousTitle !== null ? 'mt-1.5 pt-1 border-t border-[#f3f1ec]' : 'mt-0.5'}`}>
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
        className={`group/row flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
          isSelectedFlow
            ? 'bg-[#fef3c7] text-[#92400e] shadow-[inset_2.5px_0_0_#b45309]'
            : 'text-[#44403c] hover:bg-[#f5f5f4] hover:text-[#1c1917]'
        }`}
      >
        <GitBranch
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${isSelectedFlow ? 'text-[#b45309]' : 'text-[#a8a29e] group-hover/row:text-[#57534e]'}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className={`min-w-0 flex-1 whitespace-normal break-words leading-snug text-[12px] ${isSelectedFlow ? 'font-semibold' : 'font-medium'}`}>
              {displayTitle}
            </span>
            <span
              className={`mt-0.5 shrink-0 rounded-full px-1.5 py-[1px] font-mono text-[10px] leading-tight ${
                isSelectedFlow
                  ? 'bg-[#fde68a]/80 font-semibold text-[#92400e]'
                  : 'bg-[#f5f4f0] text-[#78716c] group-hover/row:bg-[#e7e5e4]'
              }`}
            >
              {screens.count} 屏
            </span>
          </div>
          {fl.flowVersionCode && (
            <div className="mt-0.5 flex items-center gap-1.5">
              <span
                className={`rounded px-1 font-mono text-[9.5px] font-semibold ${
                  isSelectedFlow ? 'bg-white/70 text-[#92400e]' : 'bg-[#f5f4f0] text-[#92400e]/80'
                }`}
              >
                {fl.flowVersionCode}
              </span>
            </div>
          )}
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
      <div className="flex items-center justify-between px-1 py-0.5 text-[10px] font-medium text-[#78716c]">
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
              className={`flex w-full items-start gap-1.5 rounded border border-dashed px-2 py-1 text-left text-[11px] transition cursor-pointer ${
                isSelected
                  ? 'border-[#d97706] bg-[#fffbeb] text-[#92400e]'
                  : 'border-[#d6d3cd] bg-[#faf9f6] text-[#57534e] hover:border-[#a8a29e] hover:bg-white hover:text-[#1c1917]'
              }`}
            >
              <span className="shrink-0 font-mono text-[10px] text-[#78716c] pt-0.5">{refPage.code}</span>
              <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">{refPage.title}</span>
              <span className="shrink-0 rounded bg-[#efede8] px-1 py-0.5 text-[9px] text-[#78716c]">引用</span>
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
        className="flex w-full items-center justify-between gap-1.5 pr-2.5 py-1.5 text-left text-[11.5px] font-semibold text-[#57534e] transition hover:bg-[#f5f5f4] hover:text-[#1c1917] cursor-pointer"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <ChevronRight data-open={!isCollapsed} className="ui-chevron h-3 w-3 shrink-0 text-[#a8a29e]" />
          {isCollapsed ? <Folder className="h-3 w-3 shrink-0 text-[#b45309]/70" /> : <FolderOpen className="h-3 w-3 shrink-0 text-[#b45309]" />}
          <span className="whitespace-normal break-words leading-snug">{node.name}</span>
        </span>
        <span className="shrink-0 font-mono text-[9.5px] text-[#78716c]">{node.totalCount}</span>
      </button>
      <Collapse open={!isCollapsed} lazy>
        <div className="border-l border-[#e7e5e0] ml-3">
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
  const iconCls = endpointFormFactor(kind) === 'desktop' ? 'text-sky-600' : kind === 'miniprogram' ? 'text-emerald-600' : 'text-amber-600';
  return (
    <div className="flex items-center justify-between gap-2 px-2.5 pb-1 pt-1">
      <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-bold tracking-wide text-[#92400e]">
        <EpIcon className={`h-3.5 w-3.5 shrink-0 ${iconCls}`} />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-mono text-[10px] text-[#6d8398]">
        {flowCount > 0 ? `${flowCount} 流程 · ${pageCount} 页` : `${pageCount} 页`}
      </span>
    </div>
  );
}
