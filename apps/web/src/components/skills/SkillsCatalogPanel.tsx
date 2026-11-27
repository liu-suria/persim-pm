import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  CloudDownload,
  Download,
  ExternalLink,
  FileArchive,
  FileUp,
  FolderGit2,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  v1FeaturesApi,
  type BatchInstallSkillsResponse,
  type ScanGithubRepoResponse,
  type SkillCatalogItem,
} from '../../lib/api/v1-features';
import { Button } from '../ui/Button';

interface SkillsCatalogPanelProps {
  onInstalled?: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type ImportTab = 'zip' | 'repo' | 'url' | 'markdown';

const STAGE_LABELS: Record<string, string> = {
  all: '全部阶段',
  discovery: '立项与发现',
  prd: 'PRD 撰写',
  prototype: '原型与视觉',
  review: '评审与验收',
  delivery: '发布与交付',
  engineering: '研发协同',
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取 ZIP 文件失败'));
    reader.readAsDataURL(file);
  });
}

export function SkillsCatalogPanel({ onInstalled, onNotify }: SkillsCatalogPanelProps) {
  const [items, setItems] = useState<SkillCatalogItem[]>([]);
  const [bundledCount, setBundledCount] = useState(0);
  const [remoteInstallableCount, setRemoteInstallableCount] = useState(0);
  const [catalogCount, setCatalogCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('all');
  const [onlyBundled, setOnlyBundled] = useState(false);
  const [installingSlugs, setInstallingSlugs] = useState<Set<string>>(new Set());
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set());
  const [batchInstalling, setBatchInstalling] = useState(false);
  const [batchReport, setBatchReport] = useState<(BatchInstallSkillsResponse & { source: 'catalog' | 'repo' | 'zip' }) | null>(null);
  const searchSeqRef = useRef(0);
  const repoScanSeqRef = useRef(0);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  // Import drawer state
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<ImportTab>('zip');

  // ZIP import state
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipOverwrite, setZipOverwrite] = useState(false);
  const [importingZip, setImportingZip] = useState(false);

  // GitHub repo scan & batch import state
  const [repoUrl, setRepoUrl] = useState('');
  const [scanningRepo, setScanningRepo] = useState(false);
  const [repoScan, setRepoScan] = useState<ScanGithubRepoResponse | null>(null);
  const [selectedRepoPaths, setSelectedRepoPaths] = useState<Set<string>>(new Set());
  const [repoOverwrite, setRepoOverwrite] = useState(false);
  const [importingRepo, setImportingRepo] = useState(false);

  // Single URL & Markdown import state
  const [githubUrl, setGithubUrl] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [importingMd, setImportingMd] = useState(false);

  const loadCatalog = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setLoading(true);
    try {
      const res = await v1FeaturesApi.listSkillCatalog();
      if (seq !== searchSeqRef.current) return;
      setItems(res.items);
      setBundledCount(res.bundledCount);
      setRemoteInstallableCount(res.remoteInstallableCount ?? res.items.filter((i) => i.canRemoteInstall).length);
      setCatalogCount(res.catalogCount);
    } catch (err) {
      if (seq === searchSeqRef.current) {
        onNotify?.(err instanceof Error ? err.message : '加载技能目录失败', 'error');
      }
    } finally {
      if (seq === searchSeqRef.current) setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (onlyBundled && !item.bundledBody) return false;
      if (stage !== 'all' && item.stage !== stage) return false;
      if (!q) return true;
      const hay = `${item.slug} ${item.title} ${item.summary} ${item.sourceRepo} ${item.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, onlyBundled, stage, query]);

  const selectableVisible = useMemo(
    () => visibleItems.filter((item) => !item.installed && (item.bundledBody || item.canRemoteInstall)),
    [visibleItems]
  );

  const pendingRemoteCount = useMemo(
    () => items.filter((item) => !item.installed && (item.bundledBody || item.canRemoteInstall)).length,
    [items]
  );

  const toggleSelectSlug = (slug: string) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      for (const item of selectableVisible) next.add(item.slug);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedSlugs(new Set());
  };

  const handleInstallAllBuiltin = async () => {
    if (batchInstalling) return;
    setBatchInstalling(true);
    try {
      const res = await v1FeaturesApi.installAllBuiltinSkills();
      onNotify?.(`已一键启用全部 ${res.count} 套内置核心技能`, 'success');
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '批量启用失败', 'error');
    } finally {
      setBatchInstalling(false);
    }
  };

  const runBatchRemoteInstall = async (payload: { slugs?: string[]; installAllRemote?: boolean }) => {
    if (batchInstalling) return;
    setBatchInstalling(true);
    setBatchReport(null);
    try {
      const res = await v1FeaturesApi.batchInstallRemoteSkills({ ...payload, preserveExisting: true });
      setBatchReport({ ...res, source: 'catalog' });
      setSelectedSlugs(new Set());
      onNotify?.(
        `批量安装完成：成功 ${res.installedCount} 套，跳过 ${res.skippedCount} 套${res.failedCount > 0 ? `，失败 ${res.failedCount} 套` : ''}`,
        res.failedCount > 0 && res.installedCount === 0 ? 'error' : 'success'
      );
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '批量安装失败', 'error');
    } finally {
      setBatchInstalling(false);
    }
  };

  const handleInstallBuiltin = async (slug: string) => {
    setInstallingSlugs((prev) => new Set(prev).add(slug));
    try {
      const res = await v1FeaturesApi.installBuiltinSkill(slug);
      onNotify?.(`已启用内置技能「${res.title}」`, 'success');
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '安装技能失败', 'error');
    } finally {
      setInstallingSlugs((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
    }
  };

  const handleInstallRemote = async (slug: string) => {
    setInstallingSlugs((prev) => new Set(prev).add(slug));
    try {
      const res = await v1FeaturesApi.installRemoteSkill(slug);
      onNotify?.(`已从 GitHub 拉取并启用「${res.title}」`, 'success');
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '在线拉取失败，可改用离线 ZIP 批量导入', 'error');
    } finally {
      setInstallingSlugs((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
    }
  };

  const handleImportZip = async () => {
    if (!zipFile || importingZip) return;
    const submittedFile = zipFile;
    if (submittedFile.size > 10 * 1024 * 1024) {
      onNotify?.('ZIP 文件不能超过 10 MB', 'error');
      return;
    }
    setImportingZip(true);
    try {
      const zipBase64 = await readFileAsBase64(submittedFile);
      const res = await v1FeaturesApi.importSkillsZip({
        filename: submittedFile.name,
        zipBase64,
        overwrite: zipOverwrite,
      });
      setBatchReport({ ...res, source: 'zip' });
      setZipFile((cur) => (cur === submittedFile ? null : cur));
      if (zipInputRef.current) zipInputRef.current.value = '';
      onNotify?.(
        `ZIP 批量导入完成：成功 ${res.installedCount} 套，跳过 ${res.skippedCount} 套${res.failedCount > 0 ? `，失败 ${res.failedCount} 套` : ''}`,
        'success'
      );
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'ZIP 批量导入失败', 'error');
    } finally {
      setImportingZip(false);
    }
  };

  const handleScanRepo = async () => {
    if (!repoUrl.trim() || scanningRepo) return;
    const seq = ++repoScanSeqRef.current;
    setScanningRepo(true);
    setRepoScan(null);
    setSelectedRepoPaths(new Set());
    try {
      const res = await v1FeaturesApi.scanGithubRepoSkills(repoUrl.trim());
      if (seq !== repoScanSeqRef.current) return;
      setRepoScan(res);
      const initialSelected = new Set(res.skills.filter((s) => !s.alreadyInstalled).map((s) => s.path));
      setSelectedRepoPaths(initialSelected);
      onNotify?.(
        `扫描完成：在 ${res.repoFullName} 发现 ${res.totalDiscovered ?? res.skills.length} 套技能${res.truncated ? `（已展示前 ${res.skills.length} 套）` : ''}`,
        'info'
      );
    } catch (err) {
      if (seq === repoScanSeqRef.current) {
        onNotify?.(err instanceof Error ? err.message : '扫描 GitHub 仓库失败', 'error');
      }
    } finally {
      if (seq === repoScanSeqRef.current) setScanningRepo(false);
    }
  };

  const handleImportRepoBatch = async () => {
    if (!repoScan || selectedRepoPaths.size === 0 || importingRepo) return;
    setImportingRepo(true);
    try {
      const chosen = repoScan.skills
        .filter((s) => selectedRepoPaths.has(s.path))
        .map((s) => ({ rawUrl: s.rawUrl, slug: s.slug }));
      const res = await v1FeaturesApi.importGithubRepoBatch({
        repoFullName: repoScan.repoFullName,
        license: repoScan.license,
        overwrite: repoOverwrite,
        items: chosen,
      });
      setBatchReport({ ...res, source: 'repo' });
      onNotify?.(
        `整库导入完成：成功 ${res.installedCount} 套，跳过 ${res.skippedCount} 套${res.failedCount > 0 ? `，失败 ${res.failedCount} 套` : ''}`,
        'success'
      );
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '整库批量导入失败', 'error');
    } finally {
      setImportingRepo(false);
    }
  };

  const handleImportUrl = async () => {
    if (!githubUrl.trim() || importingUrl) return;
    setImportingUrl(true);
    try {
      const res = await v1FeaturesApi.importSkillFromUrl({ url: githubUrl.trim() });
      onNotify?.(`已从 GitHub 导入技能「${res.title}」`, 'success');
      setGithubUrl('');
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '从 GitHub 导入失败', 'error');
    } finally {
      setImportingUrl(false);
    }
  };

  const handleImportMarkdown = async () => {
    if (!markdown.trim() || importingMd) return;
    setImportingMd(true);
    try {
      const res = await v1FeaturesApi.importSkillMarkdown({ markdown });
      onNotify?.(`已导入 SKILL.md「${res.title}」`, 'success');
      setMarkdown('');
      setImportOpen(false);
      await loadCatalog();
      onInstalled?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '导入 SKILL.md 失败', 'error');
    } finally {
      setImportingMd(false);
    }
  };

  const failedRetrySlugs = useMemo(
    () =>
      batchReport?.source === 'catalog'
        ? (batchReport.failed ?? []).map((f) => f.slug).filter((s): s is string => Boolean(s))
        : [],
    [batchReport]
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand" />
            <span>Skills 统一技能生态库（全量 {catalogCount} 套目录）</span>
          </div>
          <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
            内置 MIT 核心 {bundledCount} 项 · 精确可远程拉取 {remoteInstallableCount} 项 · 支持勾选批量安装、GitHub 整库扫描与离线 ZIP 秒导
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={batchInstalling || installingSlugs.size > 0 || bundledCount === 0}
            onClick={() => void handleInstallAllBuiltin()}
          >
            {batchInstalling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>启用 {bundledCount} 套内置核心</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={batchInstalling || installingSlugs.size > 0 || pendingRemoteCount === 0}
            onClick={() => void runBatchRemoteInstall({ installAllRemote: true })}
          >
            {batchInstalling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
            <span>一键拉取全部未装 ({pendingRemoteCount})</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => setImportOpen((v) => !v)}>
            <FileArchive className="w-3.5 h-3.5" />
            <span>{importOpen ? '收起导入面板' : '批量导入 (ZIP / 整库 / 链接)'}</span>
          </Button>
        </div>
      </div>

      {batchReport && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="font-semibold text-emerald-900">
              最近一次批量导入结果：成功 {batchReport.installedCount} 套 · 跳过 {batchReport.skippedCount} 套 · 失败 {batchReport.failedCount} 套
            </div>
            {batchReport.failedCount > 0 && (
              <div className="text-[11px] text-amber-800">
                失败条目：{batchReport.failed.slice(0, 5).map((f) => `${f.slug || f.path}(${f.error})`).join('、')}
                {batchReport.failed.length > 5 ? ` 等共 ${batchReport.failed.length} 项` : ''}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {failedRetrySlugs.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                disabled={batchInstalling}
                onClick={() => void runBatchRemoteInstall({ slugs: failedRetrySlugs })}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>重试失败 ({failedRetrySlugs.length})</span>
              </Button>
            )}
            <button
              type="button"
              onClick={() => setBatchReport(null)}
              className="p-1 text-stone-400 hover:text-stone-700"
              aria-label="关闭结果提示"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="rounded-2xl border border-brand-border bg-brand-soft/25 p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-brand-border/60 pb-3">
            {[
              { id: 'zip' as const, label: '离线 ZIP 批量导入（推荐）', icon: FileArchive },
              { id: 'repo' as const, label: 'GitHub 整库扫描导入', icon: FolderGit2 },
              { id: 'url' as const, label: '单个 GitHub 链接', icon: CloudDownload },
              { id: 'markdown' as const, label: '粘贴 SKILL.md', icon: FileUp },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setImportTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    importTab === tab.id
                      ? 'bg-brand text-white shadow-sm'
                      : 'bg-white text-stone-600 border border-line hover:bg-canvas'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {importTab === 'zip' && (
            <div className="space-y-3">
              <div className="text-xs text-stone-600">
                上传包含多个 <code className="font-mono">**/SKILL.md</code> 或 <code className="font-mono">*.md</code> 的 ZIP 压缩包（最大 10 MB，单次最多 300 套），自动解析 Frontmatter 并一键入库，不依赖服务器外网访问 GitHub。
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 rounded-xl border border-dashed border-brand-border bg-white px-4 py-2.5 text-xs font-medium text-stone-700 cursor-pointer hover:bg-canvas">
                  <FileArchive className="w-4 h-4 text-brand" />
                  <span>{zipFile ? `${zipFile.name} (${(zipFile.size / 1024).toFixed(1)} KB)` : '选择本地 .zip 压缩包'}</span>
                  <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    disabled={importingZip}
                    className="hidden"
                    onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={zipOverwrite}
                    onChange={(e) => setZipOverwrite(e.target.checked)}
                    className="rounded border-line"
                  />
                  <span>覆盖已安装的同名技能</span>
                </label>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!zipFile || importingZip}
                  onClick={() => void handleImportZip()}
                >
                  {importingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                  <span>开始 ZIP 批量导入</span>
                </Button>
              </div>
            </div>
          )}

          {importTab === 'repo' && (
            <div className="space-y-3">
              <div className="text-xs text-stone-600">
                输入任意 GitHub 开源技能仓库地址（如 <code className="font-mono">https://github.com/phuryn/pm-skills</code>），系统自动扫描其中的全部技能文件供勾选批量导入。
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={repoUrl}
                  onChange={(e) => {
                    repoScanSeqRef.current++;
                    setScanningRepo(false);
                    setRepoUrl(e.target.value);
                    setRepoScan(null);
                    setSelectedRepoPaths(new Set());
                  }}
                  placeholder="https://github.com/owner/repo"
                  className="flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-xs text-stone-900"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!repoUrl.trim() || scanningRepo}
                  onClick={() => void handleScanRepo()}
                >
                  {scanningRepo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderGit2 className="w-3.5 h-3.5" />}
                  <span>扫描仓库</span>
                </Button>
              </div>

              {repoScan && (
                <div className="rounded-xl border border-line bg-white p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-semibold text-stone-800">
                      {repoScan.repoFullName}（分支：{repoScan.branch} · 协议：{repoScan.license} · 发现 {repoScan.skills.length} 套）
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedRepoPaths(new Set(repoScan.skills.map((s) => s.path)))}
                        className="text-[11px] text-brand-ink hover:underline"
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedRepoPaths(new Set())}
                        className="text-[11px] text-stone-500 hover:underline"
                      >
                        清空
                      </button>
                      <label className="inline-flex items-center gap-1 text-[11px] text-stone-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={repoOverwrite}
                          onChange={(e) => setRepoOverwrite(e.target.checked)}
                        />
                        <span>覆盖已安装</span>
                      </label>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={selectedRepoPaths.size === 0 || importingRepo}
                        onClick={() => void handleImportRepoBatch()}
                      >
                        {importingRepo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                        <span>批量导入已选 ({selectedRepoPaths.size})</span>
                      </Button>
                    </div>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-line/60 border border-line/70 rounded-lg">
                    {repoScan.skills.map((s) => {
                      const checked = selectedRepoPaths.has(s.path);
                      return (
                        <label
                          key={s.path}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-canvas cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setSelectedRepoPaths((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(s.path)) next.delete(s.path);
                                  else next.add(s.path);
                                  return next;
                                });
                              }}
                            />
                            <span className="font-mono font-medium text-stone-800 shrink-0">{s.slug}</span>
                            <span className="text-[11px] text-stone-400 truncate">{s.path}</span>
                          </div>
                          {s.alreadyInstalled && (
                            <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0">
                              已安装
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {importTab === 'url' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-stone-800">粘贴单个 GitHub SKILL.md 链接一键拉取</div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo/blob/main/skills/xxx/SKILL.md"
                  className="flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-xs text-stone-900"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!githubUrl.trim() || importingUrl}
                  onClick={() => void handleImportUrl()}
                >
                  {importingUrl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                  <span>拉取并启用</span>
                </Button>
              </div>
            </div>
          )}

          {importTab === 'markdown' && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-stone-800">
                直接粘贴标准 SKILL.md 正文（支持 YAML Frontmatter）
              </div>
              <textarea
                rows={6}
                value={markdown}
                onChange={(e) => setMarkdown(e.target.value)}
                placeholder={`---\nname: my-custom-skill\ndescription: 自定义 PRD 检查技能\nstage: prd\nlicense: MIT\n---\n\n# 自定义技能正文`}
                className="w-full rounded-xl border border-line bg-white p-3 font-mono text-xs text-stone-800"
              />
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setImportOpen(false)}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!markdown.trim() || importingMd}
                  onClick={() => void handleImportMarkdown()}
                >
                  {importingMd ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                  <span>导入并启用</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`在 ${catalogCount} 套生态技能中搜索名称、仓库、标签或用途...`}
            className="w-full rounded-xl border border-line bg-white pl-8 pr-3 py-1.5 text-xs text-stone-900"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyBundled((v) => !v)}
          className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
            onlyBundled
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-white text-stone-600 border border-line hover:bg-canvas'
          }`}
        >
          {onlyBundled ? `仅看内置核心 (${bundledCount})` : `全部目录 (${visibleItems.length})`}
        </button>
        <div className="flex flex-wrap gap-1">
          {Object.entries(STAGE_LABELS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStage(key)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                stage === key
                  ? 'bg-brand-soft text-brand-ink border border-brand-border'
                  : 'bg-white text-stone-600 border border-line hover:bg-canvas'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-select batch action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas/70 px-3 py-2 text-xs">
        <div className="flex items-center gap-3 text-stone-600">
          <button
            type="button"
            onClick={handleSelectAllVisible}
            disabled={selectableVisible.length === 0 || batchInstalling}
            className="inline-flex items-center gap-1 font-medium text-brand-ink hover:underline disabled:opacity-40"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>全选当前可安装 ({selectableVisible.length})</span>
          </button>
          {selectedSlugs.size > 0 && (
            <button
              type="button"
              onClick={handleClearSelection}
              disabled={batchInstalling}
              className="text-stone-500 hover:text-stone-800"
            >
              清空已选
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-stone-500 tabular-nums">已勾选 {selectedSlugs.size} 套</span>
          <Button
            variant="primary"
            size="sm"
            disabled={selectedSlugs.size === 0 || batchInstalling}
            onClick={() => void runBatchRemoteInstall({ slugs: [...selectedSlugs] })}
          >
            {batchInstalling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
            <span>批量安装已选 ({selectedSlugs.size})</span>
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-2xl border border-line bg-white animate-pulse" />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-line bg-white py-10 text-center text-xs text-stone-400">
          未找到匹配的技能条目
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleItems.map((item) => {
            const busy = installingSlugs.has(item.slug);
            const selectable = !item.installed && (item.bundledBody || item.canRemoteInstall);
            const selected = selectedSlugs.has(item.slug);
            return (
              <div
                key={item.slug}
                className={`rounded-2xl border bg-white p-4 flex flex-col justify-between gap-3 transition ${
                  selected ? 'border-brand ring-1 ring-brand/30' : 'border-line'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      {selectable && (
                        <button
                          type="button"
                          onClick={() => toggleSelectSlug(item.slug)}
                          disabled={batchInstalling}
                          className="mt-0.5 text-stone-400 hover:text-brand shrink-0"
                          aria-label={`选择 ${item.title}`}
                        >
                          {selected ? <CheckSquare className="w-4 h-4 text-brand" /> : <Square className="w-4 h-4" />}
                        </button>
                      )}
                      <div className="text-xs font-bold text-stone-900">{item.title}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.bundledBody
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : item.canRemoteInstall
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {item.bundledBody ? '内置核心' : item.canRemoteInstall ? '可一键拉取' : '仓库索引'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 leading-relaxed">{item.summary}</div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-stone-400">
                    <span className="font-mono">{item.slug}</span>
                    <span>·</span>
                    <span>{STAGE_LABELS[item.stage] ?? item.stage}</span>
                    <span>·</span>
                    <span className="truncate max-w-[140px]">{item.sourceRepo}</span>
                    {item.license && item.license !== 'See source repo' && (
                      <>
                        <span>·</span>
                        <span className="text-stone-500">{item.license}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-line/70 gap-2">
                  {item.installed ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已接入规则库
                    </span>
                  ) : item.bundledBody ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || batchInstalling}
                      onClick={() => void handleInstallBuiltin(item.slug)}
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      <span>一键启用</span>
                    </Button>
                  ) : item.canRemoteInstall ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || batchInstalling}
                      onClick={() => void handleInstallRemote(item.slug)}
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                      <span>一键拉取安装</span>
                    </Button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setImportTab('repo');
                        setRepoUrl(item.sourceUrl);
                        setImportOpen(true);
                      }}
                      className="text-[11px] font-medium text-brand-ink hover:underline"
                    >
                      扫描源仓库导入 →
                    </button>
                  )}

                  {item.sourceUrl && item.sourceUrl.startsWith('https://github.com/') && (
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-700 transition"
                      title="查看 GitHub 源仓库"
                    >
                      <span>源码</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
