import { PageContainer, PageHeader, PageTabs } from '../components/ui/PageLayout';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Camera, History, Link2, Package, Tag } from 'lucide-react';
import type { ProjectSummary, RequirementItem } from '@persim/shared';
import { api, type GuestLinkItem, type ProjectVersionItem } from '../lib/api';
import { ReadError } from '../components/ui/ReadError';
import { useUnsavedChanges } from '../components/UnsavedChangesProvider';
import { requestJson } from '../lib/api/client';
import { isGuestLinkExpired } from './review-delivery/types';
import { GuestLinksTab } from './review-delivery/GuestLinksTab';
import { ReleaseLogsTab } from './review-delivery/ReleaseLogsTab';
import { ReleaseManualTab } from './review-delivery/ReleaseManualTab';
import { SnapshotsTab } from './review-delivery/SnapshotsTab';
import { SpecPackTab } from './review-delivery/SpecPackTab';
import { VersionRetrospectiveTab } from './review-delivery/VersionRetrospectiveTab';
import { VersionsTab } from './review-delivery/VersionsTab';
import type { ReviewTab, ShareDraft } from './review-delivery/types';
import { errorText } from '@persim/shared';
import { reviewDataUrl } from '../lib/review-links';

type ReviewDeliverySection = 'versions' | 'delivery';

interface ReviewDeliveryPageProps {
  currentUserId: string;
  project: ProjectSummary;
  section: ReviewDeliverySection;
  initialSubTab?: string;
  onSubTabChange?: (tab: ReviewTab) => void;
  onGoToBrandSettings: () => void;
  /** v2.15: page links and dead-link checks live on the page graph. */
  onGoToPageGraph?: () => void;
  onNavigateRequirement?: (requirementId: string, pageId?: string) => void;
  initialShareDraft?: ShareDraft | null;
  onConsumeInitialShareDraft?: () => void;
  onShareVersionToGuestLinks?: (draft: ShareDraft) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const SECTION_META: Record<
  ReviewDeliverySection,
  {
    title: string;
    description: string;
    icon: typeof Tag;
    defaultTab: ReviewTab;
    tabs: Array<{ id: ReviewTab; label: string; icon: typeof Tag }>;
  }
> = {
  versions: {
    title: '版本与规划',
    description: '上线版本规划、需求版本归属、迭代进度与版本上线复盘',
    icon: Tag,
    defaultTab: 'versions',
    tabs: [
      { id: 'versions', label: '上线版本规划', icon: Tag },
      { id: 'retro', label: '路线图与版本复盘', icon: History },
    ],
  },
  delivery: {
    title: '发布与交付',
    description: '正式发布快照冻结激活、更新日志、客户水印分享链接与离线交付包一站闭环',
    icon: Camera,
    defaultTab: 'snapshots',
    tabs: [
      { id: 'snapshots', label: '正式发布记录', icon: Camera },
      { id: 'release-logs', label: '更新日志管理', icon: History },
      { id: 'manual', label: '图文培训手册', icon: BookOpen },
      { id: 'guest-links', label: '客户分享链接', icon: Link2 },
      { id: 'spec-pack', label: '离线交付包与同步脚本', icon: Package },
    ],
  },
};

// Keep independent panels usable when a different read fails. A late read cannot overwrite a write.
function useDeliveryRead<T>(projectId: string | null, read: (id: string) => Promise<T>, initial: T) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const reload = useCallback(async () => {
    if (!projectId) return;
    const request = ++generation.current;
    setLoading(true);
    try {
      const result = await read(projectId);
      if (request === generation.current) { setData(result); setError(''); }
    } catch (err) {
      if (request === generation.current) setError(errorText(err, '读取失败'));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [projectId, read]);
  useEffect(() => {
    void reload();
    return () => { generation.current++; };
  }, [reload]);
  const update = (change: React.SetStateAction<T>) => {
    generation.current++;
    setData(change);
    setLoading(false);
  };
  return { data, loading, error, reload, update };
}

type ExportCatalog = {
  requirements: Pick<RequirementItem, 'id' | 'code' | 'title' | 'confirmedVersion'>[];
  activeSnapshot?: { id: string; versionLabel: string } | null;
};
const readExportCatalog = (projectId: string) =>
  requestJson<ExportCatalog>(reviewDataUrl(projectId, false));

export function ReviewDeliveryPage({
  currentUserId,
  project,
  section,
  initialSubTab,
  onSubTabChange,
  onGoToBrandSettings,
  onGoToPageGraph,
  onNavigateRequirement,
  initialShareDraft,
  onConsumeInitialShareDraft,
  onShareVersionToGuestLinks,
  onNotify,
}: ReviewDeliveryPageProps) {
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const sectionConfig = SECTION_META[section];
  const resolveTab = useCallback(
    (sub?: string): ReviewTab => {
      if (section === 'delivery' && initialShareDraft) return 'guest-links';
      if (sub && sectionConfig.tabs.some((t) => t.id === sub)) return sub as ReviewTab;
      return sectionConfig.defaultTab;
    },
    [section, sectionConfig, initialShareDraft]
  );
  const [activeTab, setActiveTabState] = useState<ReviewTab>(() => resolveTab(initialSubTab));
  const handleTabChange = useCallback(
    (next: ReviewTab) => {
      if (next === activeTab) return;
      void confirmLeaveIfDirty('切换交付标签页').then((ok) => {
        if (!ok) return;
        setActiveTabState(next);
        onSubTabChange?.(next);
      });
    },
    [activeTab, confirmLeaveIfDirty, onSubTabChange]
  );
  const deliveryId = section === 'versions' ? null : project.id;
  const links = useDeliveryRead(deliveryId, api.listGuestLinks, [] as GuestLinkItem[]);
  const reqs = useDeliveryRead(project.id, api.listRequirements, [] as RequirementItem[]);
  const vers = useDeliveryRead(project.id, api.listProjectVersions, [] as ProjectVersionItem[]);
  const catalog = useDeliveryRead<ExportCatalog | null>(deliveryId, readExportCatalog, null);
  const guestLinks = links.data;
  const exportRequirements = catalog.data?.requirements ?? [];
  const activeSnapshotLabel = catalog.data?.activeSnapshot?.versionLabel;
  const [now, setNow] = useState(Date.now);
  const [shareDraft, setShareDraft] = useState<ShareDraft | null>(initialShareDraft ?? null);

  useEffect(() => {
    setActiveTabState(resolveTab(initialSubTab));
  }, [resolveTab, initialSubTab]);
  useEffect(() => {
    if (initialShareDraft) { setShareDraft(initialShareDraft); setActiveTabState('guest-links'); }
  }, [initialShareDraft]);

  useEffect(() => {
    let timer: number;
    const update = () => {
      const current = Date.now();
      setNow(current);
      const next = guestLinks.reduce((earliest, link) => {
        const expiry = Date.parse(link.expiresAt || '');
        return !link.revokedAt && expiry > current ? Math.min(earliest, expiry) : earliest;
      }, Infinity);
      if (Number.isFinite(next)) timer = window.setTimeout(update, Math.min(next - current, 2147483647));
    };
    update();
    return () => window.clearTimeout(timer);
  }, [guestLinks]);

  const handleShareVersion = useCallback(
    (v: ProjectVersionItem) => {
      const draft: ShareDraft = {
        versionId: v.id,
        label: `${v.code} ${v.title} 分享链接`,
      };
      if (onShareVersionToGuestLinks) {
        onShareVersionToGuestLinks(draft);
        return;
      }
      setShareDraft(draft);
      handleTabChange('guest-links');
    },
    [onShareVersionToGuestLinks, handleTabChange]
  );

  const handleConsumeShareDraft = useCallback(() => {
    setShareDraft(null);
    onConsumeInitialShareDraft?.();
  }, [onConsumeInitialShareDraft]);

  return (
    <PageContainer>
      <PageHeader
        icon={sectionConfig.icon}
        title={sectionConfig.title}
        description={
          <>
            {`${project.name} · ${sectionConfig.description}`}
            {section === 'delivery' && activeTab === 'spec-pack' && onGoToPageGraph && (
              <>
                {'。页面跳转与断链检查请到 '}
                <button type="button" onClick={onGoToPageGraph} className="font-semibold text-brand-ink hover:underline">
                  页面关系网
                </button>
              </>
            )}
          </>
        }
      >
        {sectionConfig.tabs.length > 1 && (
          <PageTabs tabs={sectionConfig.tabs} active={activeTab} onChange={handleTabChange} />
        )}
      </PageHeader>

      {links.error && deliveryId && <ReadError message={links.error} retry={links.reload} />}
      {catalog.error && deliveryId && <ReadError message={catalog.error} retry={catalog.reload} />}
      {reqs.error && <ReadError message={reqs.error} retry={reqs.reload} />}
      {vers.error && <ReadError message={vers.error} retry={vers.reload} />}
      {/* 3-Step Release & Delivery Pipeline Ribbon */}
      {section === 'delivery' && (
        <div className="rounded-2xl border border-line bg-white px-5 py-3 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
          <button
            type="button"
            onClick={() => handleTabChange('snapshots')}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">① 当前对外正式版</div>
            <div className="text-sm font-bold mt-0.5 flex items-center gap-2">
              <span className={activeSnapshotLabel ? 'text-emerald-700' : 'text-stone-500'}>
                {activeSnapshotLabel || (catalog.loading || catalog.error ? '—' : '尚未发布正式版')}
              </span>
              {activeSnapshotLabel && (
                <span className="text-[11px] font-normal text-stone-400 group-hover:text-brand-ink transition">
                  管理快照 →
                </span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('guest-links')}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">② 生效中客户分享链接</div>
            <div className="text-sm font-bold text-stone-900 group-hover:text-brand-ink transition mt-0.5 tabular-nums">
              {links.loading || links.error ? '—' : guestLinks.filter(l => !l.revokedAt && !isGuestLinkExpired(l, now)).length}
              <span className="text-[11px] font-normal text-stone-400 ml-1">条免登录水印链接</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleTabChange('spec-pack')}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">③ 离线交付包</div>
            <div className="text-sm font-bold text-brand-ink group-hover:text-brand-deep transition mt-0.5 tabular-nums">
              {catalog.loading || catalog.error ? '—' : exportRequirements.filter(r => r.confirmedVersion > 0).length} / {catalog.loading || catalog.error ? '—' : exportRequirements.length}
              <span className="text-[11px] font-normal text-stone-500 ml-1">条已定稿可导出</span>
            </div>
          </button>
        </div>
      )}

      {/* v2.13: tab panels fade in on switch (each panel already re-mounts, so the key adds no cost). */}
      <div key={activeTab} className="ui-fade">
      {/* TAB 0: Project Launch Versions & Requirement Bindings */}
      {activeTab === 'versions' && (vers.data.length > 0 || (!vers.loading && !vers.error)) && (
        <VersionsTab
          projectId={project.id}
          versions={vers.data}
          requirements={reqs.data}
          onRefresh={vers.reload}
          onShareVersion={handleShareVersion}
          onNotify={onNotify}
        />
      )}

      {/* TAB 0.1: Version Retrospectives & Follow-up to Backlog */}
      {activeTab === 'retro' && (
        <VersionRetrospectiveTab
          projectId={project.id}
          versions={vers.data}
          onNotify={onNotify}
        />
      )}

      {/* TAB 0.25: Review Snapshots (releases of confirmed content) */}
      {activeTab === 'snapshots' && (
        <SnapshotsTab
          key={JSON.stringify([project.id,currentUserId])}
          currentUserId={currentUserId}
          onChanged={catalog.reload}
          projectId={project.id}
          requirements={reqs.data}
          versions={vers.data}
          onNavigateRequirement={onNavigateRequirement}
          onNotify={onNotify}
        />
      )}

      {/* TAB 0.5: Release Logs Management */}
      {activeTab === 'release-logs' && (
        <ReleaseLogsTab
          key={project.id}
          projectId={project.id}
          requirements={reqs.data}
          onNotify={onNotify}
        />
      )}

      {/* TAB 0.75: Zero-Headless Illustrated Release Manual */}
      {activeTab === 'manual' && (
        <ReleaseManualTab
          key={project.id}
          projectId={project.id}
          projectName={project.name}
          versions={vers.data}
          onNotify={onNotify}
        />
      )}

      {/* TAB 1: Guest Review Links */}
      {activeTab === 'guest-links' && !(links.error && !guestLinks.length) && (
        <GuestLinksTab
          project={project}
          now={now}
          guestLinks={guestLinks}
          setGuestLinks={links.update}
          versions={vers.data}
          requirements={reqs.data}
          loadingLinks={links.loading}
          hasActiveRelease={catalog.data ? Boolean(activeSnapshotLabel) : null}
          shareDraft={shareDraft}
          onConsumeShareDraft={handleConsumeShareDraft}
          onGoToSnapshots={() => handleTabChange('snapshots')}
          onRefresh={links.reload}
          onGoToBrandSettings={onGoToBrandSettings}
          onNotify={onNotify}
        />
      )}

      {/* TAB 2: Spec Pack & Review Site */}
      {activeTab === 'spec-pack' && catalog.data && !catalog.loading && !catalog.error && (
        <SpecPackTab projectId={project.id} requirements={exportRequirements} snapshotId={catalog.data?.activeSnapshot?.id ?? 'live'} versionLabel={activeSnapshotLabel ?? null} onRefresh={catalog.reload} />
      )}

      </div>
    </PageContainer>
  );
}
