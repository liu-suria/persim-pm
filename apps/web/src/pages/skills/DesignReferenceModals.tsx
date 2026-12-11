import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderGit2,
  Loader2,
  Pin,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { errorText } from '@persim/shared';
import {
  api,
  type CuratedDesignSkill,
  type DesignReferenceDetail,
  type DesignReferenceItem,
  type DesignReferenceSource,
  type ScanGithubRepoResult,
} from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { formatTimestamp } from '../../lib/format';
import { useFlash } from '../../hooks/useFlash';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';
import { confirmMessage } from '../../components/ui/feedback';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';

function isSafeExternalUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

function buildAgentInstruction(detail: DesignReferenceDetail): string {
  const category = detail.categoryZh || detail.category || '设计参考';
  return [
    `请先调用 MCP 工具 \`get_design_reference("${detail.id}")\` 阅读设计参考《${detail.title}》（分类：${category}）的交互与版式拆解。`,
    `借鉴其中的信息层级、版面节奏与微交互思路，但必须严格遵循当前项目的既有视觉 Token（\`styleKit\`）、端级原子控件库（\`get_ui_library\`）及 PRD 文案口径，不可照搬外部配色或破坏现有设计系统。`,
  ].join('\n');
}

export function DesignReferenceDetailModal({
  itemId,
  projectId,
  projectName,
  onClose,
  onPinToggled,
  onDeleted,
  onNotify,
}: {
  itemId: string | null;
  projectId?: string;
  projectName?: string;
  onClose: () => void;
  onPinToggled?: (refId: string, pinned: boolean) => void;
  onDeleted?: (refId: string) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [detail, setDetail] = useState<DesignReferenceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, flashCopied, setCopied] = useFlash(false);
  const [pinning, setPinning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    setDetail(null);
    setCopied(false);
    setPosterFailed(false);
    if (!itemId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    api
      .getDesignReference(itemId)
      .then((res) => {
        if (seq !== seqRef.current) return;
        setDetail(res);
      })
      .catch((err) => {
        if (seq !== seqRef.current) return;
        onNotify?.(errorText(err, '加载设计案例详情失败'), 'error');
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });
  }, [itemId, onNotify]);

  if (!itemId) return null;

  const handleCopyAgentPrompt = async () => {
    if (!detail) return;
    const ok = await copyText(buildAgentInstruction(detail));
    if (ok) {
      flashCopied(true);
      onNotify?.('已复制给 Agent 的使用说明', 'success');
    } else {
      onNotify?.('复制到剪贴板失败，请手动复制', 'error');
    }
  };

  const handleTogglePin = async () => {
    if (!detail || !projectId || pinning) return;
    const nextPinned = !detail.pinned;
    setPinning(true);
    try {
      const res = await api.pinProjectDesignReference(projectId, detail.id, { pinned: nextPinned });
      setDetail((prev) => (prev ? { ...prev, pinned: res.pinned } : prev));
      onPinToggled?.(detail.id, res.pinned);
      onNotify?.(
        res.pinned
          ? `已推荐给项目「${projectName || projectId}」`
          : `已取消项目「${projectName || projectId}」的推荐`,
        'success'
      );
    } catch (err) {
      onNotify?.(errorText(err, '更新项目推荐状态失败'), 'error');
    } finally {
      setPinning(false);
    }
  };

  const handleDelete = async () => {
    if (!detail || !detail.isCustom || deleting) return;
    if (!(await confirmMessage(`确定删除自定义收藏「${detail.title}」吗？此操作不可撤销。`))) return;
    setDeleting(true);
    try {
      await api.deleteDesignReference(detail.id);
      onNotify?.(`已删除「${detail.title}」`, 'success');
      onDeleted?.(detail.id);
      onClose();
    } catch (err) {
      onNotify?.(errorText(err, '删除设计参考失败'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const tags = detail ? (detail.tagsZh.length > 0 ? detail.tagsZh : detail.tags) : [];

  return (
    <Overlay onDismiss={onClose}>
      <div className="relative w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line-soft bg-canvas flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles className="w-4 h-4 text-brand shrink-0" />
              <h3 className="text-sm font-bold text-ink truncate">
                {detail ? detail.title : '设计案例拆解'}
              </h3>
              {detail && (detail.categoryZh || detail.category) && (
                <span className="rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-semibold text-ink-secondary">
                  {detail.categoryZh || detail.category}
                </span>
              )}
              {detail?.isCustom && (
                <span className="rounded-full bg-brand-soft border border-brand-border px-2 py-0.5 text-[10.5px] font-semibold text-brand-ink">
                  手动收藏
                </span>
              )}
            </div>
            {detail && (
              <div className="mt-1 flex items-center gap-3 text-[11px] text-ink-muted flex-wrap">
                {detail.creator && <span>作者：{detail.creator}</span>}
                {detail.detailFetchedAt && <span>拆解同步：{formatTimestamp(detail.detailFetchedAt)}</span>}
              </div>
            )}
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading || !detail ? (
            <div className="py-16 text-center text-xs text-ink-muted">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在拉取设计拆解详情...
            </div>
          ) : (
            <>
              {detail.posterUrl && !posterFailed && (
                <div className="rounded-xl border border-line-soft bg-wash overflow-hidden">
                  <img
                    src={detail.posterUrl}
                    alt={detail.title}
                    loading="lazy"
                    onError={() => setPosterFailed(true)}
                    className="w-full max-h-72 object-cover"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-soft bg-wash px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {detail.sourceUrl && isSafeExternalUrl(detail.sourceUrl) && (
                    <a
                      href={detail.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-line-control bg-white px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:bg-canvas hover:text-ink transition"
                    >
                      <ExternalLink className="w-3 h-3" />
                      原站链接
                    </a>
                  )}
                  {detail.cardUrl && isSafeExternalUrl(detail.cardUrl) && (
                    <a
                      href={detail.cardUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-line-control bg-white px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:bg-canvas hover:text-ink transition"
                    >
                      <ExternalLink className="w-3 h-3" />
                      参考卡片
                    </a>
                  )}
                  {detail.videoUrl && isSafeExternalUrl(detail.videoUrl) && (
                    <a
                      href={detail.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-line-control bg-white px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:bg-canvas hover:text-ink transition"
                    >
                      <Video className="w-3 h-3" />
                      演示视频
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {projectId && (
                    <Button
                      size="xs"
                      variant={detail.pinned ? 'soft' : 'secondary'}
                      icon={Pin}
                      loading={pinning}
                      onClick={() => void handleTogglePin()}
                    >
                      {detail.pinned ? '已推荐给项目' : '推荐给项目'}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="primary"
                    icon={copied ? Check : Copy}
                    onClick={() => void handleCopyAgentPrompt()}
                  >
                    {copied ? '已复制说明' : '复制给 Agent 使用说明'}
                  </Button>
                </div>
              </div>

              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-subtle px-2 py-0.5 text-[11px] text-ink-secondary"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {detail.summary && (
                <div className="rounded-xl border border-line-soft bg-canvas px-4 py-3 text-xs text-ink-body leading-relaxed">
                  {detail.summary}
                </div>
              )}

              {detail.detailMarkdown?.trim() ? (
                <div className="rounded-xl border border-line-soft bg-white p-4">
                  <MarkdownRenderer content={detail.detailMarkdown} fontSize="sm" />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-line py-8 text-center text-xs text-ink-muted">
                  暂无详细拆解 Markdown 正文。
                </div>
              )}
            </>
          )}
        </div>

        {detail?.isCustom && (
          <div className="px-5 py-3 border-t border-line-soft bg-canvas flex items-center justify-between">
            <span className="text-[11px] text-ink-muted">此条目为工作台手动收藏的设计参考</span>
            <Button
              variant="danger"
              size="xs"
              icon={Trash2}
              loading={deleting}
              onClick={() => void handleDelete()}
            >
              删除收藏
            </Button>
          </div>
        )}
      </div>
    </Overlay>
  );
}

export function AddReferenceSourceModal({
  open,
  onClose,
  onCreated,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (source: DesignReferenceSource) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [name, setName] = useState('');
  const [repoOwner, setRepoOwner] = useState('');
  const [repoName, setRepoName] = useState('');
  const [branch, setBranch] = useState('main');
  const [indexPath, setIndexPath] = useState('');
  const [skillsPath, setSkillsPath] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !repoOwner.trim() || !repoName.trim()) {
      onNotify?.('请填写参考源名称、仓库 Owner 和仓库名', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const source = await api.createDesignReferenceSource({
        name: name.trim(),
        repoOwner: repoOwner.trim(),
        repoName: repoName.trim(),
        branch: branch.trim() || undefined,
        indexPath: indexPath.trim() || undefined,
        skillsPath: skillsPath.trim() || undefined,
      });
      onNotify?.(`已接入参考源「${source.name}」`, 'success');
      onCreated(source);
      setName('');
      setRepoOwner('');
      setRepoName('');
      setBranch('main');
      setIndexPath('');
      setSkillsPath('');
      onClose();
    } catch (err) {
      onNotify?.(errorText(err, '接入参考源失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Overlay onDismiss={onClose}>
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line-soft bg-canvas flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-bold text-ink">接入新设计参考源</h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-ink">参考源名称 *</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：Team Design Inspiration"
              className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold text-ink">GitHub Owner *</span>
              <input
                type="text"
                required
                value={repoOwner}
                onChange={(e) => setRepoOwner(e.target.value)}
                placeholder="例如：VoltAgent"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">仓库名 (Repo) *</span>
              <input
                type="text"
                required
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="例如：awesome-design-for-agents"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold text-ink">分支 (可选)</span>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">索引路径 (可选)</span>
              <input
                type="text"
                value={indexPath}
                onChange={(e) => setIndexPath(e.target.value)}
                placeholder="README.md"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">Skills 路径 (可选)</span>
              <input
                type="text"
                value={skillsPath}
                onChange={(e) => setSkillsPath(e.target.value)}
                placeholder="skills/README.md"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-line-soft bg-canvas flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" loading={submitting}>
            确认接入
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

export function CreateCustomReferenceModal({
  open,
  onClose,
  onCreated,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (item: DesignReferenceItem) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [title, setTitle] = useState('');
  const [categoryZh, setCategoryZh] = useState('交互与版式');
  const [creator, setCreator] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [summary, setSummary] = useState('');
  const [detailMarkdown, setDetailMarkdown] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim() || !detailMarkdown.trim()) {
      onNotify?.('请填写标题、摘要和拆解正文', 'error');
      return;
    }
    const tagsZh = tagsInput
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    setSubmitting(true);
    try {
      const item = await api.createDesignReference({
        title: title.trim(),
        categoryZh: categoryZh.trim() || undefined,
        creator: creator.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
        summary: summary.trim(),
        detailMarkdown: detailMarkdown.trim(),
        tagsZh: tagsZh.length > 0 ? tagsZh : undefined,
      });
      onNotify?.(`已收藏设计参考「${item.title}」`, 'success');
      onCreated(item);
      setTitle('');
      setCreator('');
      setSourceUrl('');
      setTagsInput('');
      setSummary('');
      setDetailMarkdown('');
      onClose();
    } catch (err) {
      onNotify?.(errorText(err, '保存设计参考失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Overlay onDismiss={onClose}>
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-line-soft bg-canvas flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookmarkPlus className="w-4 h-4 text-brand" />
            <h3 className="text-sm font-bold text-ink">手动收藏设计参考</h3>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold text-ink">标题 *</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：Linear 列表页键盘导航与筛选栏"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">分类名称</span>
              <input
                type="text"
                value={categoryZh}
                onChange={(e) => setCategoryZh(e.target.value)}
                placeholder="例如：数据列表 / 表单工作台"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold text-ink">来源作者 / 团队</span>
              <input
                type="text"
                value={creator}
                onChange={(e) => setCreator(e.target.value)}
                placeholder="例如：Linear / 内部沉淀"
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">参考链接 (可选)</span>
              <input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-ink">标签（逗号或空格分隔）</span>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="例如：筛选栏, 高密度列表, 快捷键"
              className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-ink">一句话摘要 *</span>
            <input
              type="text"
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="概括该案例最值得借鉴的布局或交互亮点..."
              className="w-full rounded-xl border border-line-control bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-ink">设计拆解笔记 (Markdown) *</span>
            <textarea
              required
              rows={8}
              value={detailMarkdown}
              onChange={(e) => setDetailMarkdown(e.target.value)}
              placeholder="记录布局结构、状态切换、留白节奏与可复用交互细节..."
              className="w-full rounded-xl border border-line-control bg-white p-3 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </label>
        </div>

        <div className="px-5 py-3 border-t border-line-soft bg-canvas flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" loading={submitting}>
            保存到参考库
          </Button>
        </div>
      </form>
    </Overlay>
  );
}

export function ScanImportSkillModal({
  skill,
  onClose,
  onImported,
  onNotify,
}: {
  skill: CuratedDesignSkill | null;
  onClose: () => void;
  onImported?: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [scanResult, setScanResult] = useState<ScanGithubRepoResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [selectedUrls, setSelectedUrls] = useState<Record<string, boolean>>({});
  const [overwrite, setOverwrite] = useState(false);
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    setScanResult(null);
    setScanError(null);
    setSelectedUrls({});
    setOverwrite(false);
    if (!skill) {
      setScanning(false);
      return;
    }
    setScanning(true);
    api
      .scanGithubSkills(skill.url)
      .then((res) => {
        if (seq !== seqRef.current) return;
        setScanResult(res);
        const initial: Record<string, boolean> = {};
        for (const item of res.skills) {
          if (!item.alreadyInstalled) initial[item.rawUrl] = true;
        }
        setSelectedUrls(initial);
      })
      .catch((err) => {
        if (seq !== seqRef.current) return;
        setScanError(errorText(err, '扫描 GitHub 仓库失败'));
      })
      .finally(() => {
        if (seq === seqRef.current) setScanning(false);
      });
  }, [skill]);

  if (!skill) return null;

  const selectedItems = (scanResult?.skills ?? []).filter((s) => selectedUrls[s.rawUrl]);

  const handleImport = async () => {
    if (!scanResult || selectedItems.length === 0 || importing) return;
    setImporting(true);
    try {
      const res = await api.importGithubSkillsBatch({
        license: scanResult.license,
        overwrite,
        items: selectedItems.map((item) => ({ rawUrl: item.rawUrl, slug: item.slug })),
      });
      const parts: string[] = [];
      if (res.installedCount > 0) parts.push(`已导入 ${res.installedCount} 项`);
      if (res.skippedCount > 0) parts.push(`跳过 ${res.skippedCount} 项`);
      if (res.failedCount > 0) parts.push(`失败 ${res.failedCount} 项`);
      onNotify?.(
        parts.length > 0 ? `技能导入完成：${parts.join('，')}` : '已完成导入',
        res.failedCount > 0 && res.installedCount === 0 ? 'error' : 'success'
      );
      if (res.installedCount > 0) onImported?.();
      onClose();
    } catch (err) {
      onNotify?.(errorText(err, '导入技能失败'), 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Overlay onDismiss={onClose}>
      <div className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line-soft bg-canvas flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Download className="w-4 h-4 text-brand shrink-0" />
              <h3 className="text-sm font-bold text-ink truncate">
                扫描并导入外部 Skill · {skill.name}
              </h3>
            </div>
            <p className="text-[11px] text-ink-muted truncate mt-0.5">{skill.url}</p>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {scanning ? (
            <div className="py-12 text-center text-xs text-ink-muted">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在扫描 GitHub 仓库中的 SKILL.md 文件...
            </div>
          ) : scanError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 space-y-2">
              <div className="font-semibold">扫描失败</div>
              <p>{scanError}</p>
            </div>
          ) : scanResult && scanResult.skills.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line py-10 text-center text-xs text-ink-muted">
              该仓库未发现可导入的 SKILL.md 文件。
            </div>
          ) : scanResult ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                <span>
                  发现 <strong className="text-ink">{scanResult.totalDiscovered}</strong> 个技能文件
                  （{scanResult.repoFullName}@{scanResult.branch} · {scanResult.license}）
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={overwrite}
                    onChange={(e) => setOverwrite(e.target.checked)}
                    className="rounded border-line-control"
                  />
                  覆盖已安装同名技能
                </label>
              </div>
              <div className="divide-y divide-line-soft rounded-xl border border-line-soft overflow-hidden">
                {scanResult.skills.map((item) => {
                  const checked = Boolean(selectedUrls[item.rawUrl]);
                  return (
                    <label
                      key={item.rawUrl}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white hover:bg-wash cursor-pointer text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedUrls((prev) => ({ ...prev, [item.rawUrl]: e.target.checked }))
                          }
                          className="rounded border-line-control shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-ink truncate">{item.slug}</div>
                          <div className="text-[11px] text-ink-muted truncate">{item.path}</div>
                        </div>
                      </div>
                      {item.alreadyInstalled && (
                        <span className="shrink-0 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          已安装
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        <div className="px-5 py-3 border-t border-line-soft bg-canvas flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-muted">
            已选择 {selectedItems.length} 项
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              icon={Download}
              loading={importing}
              disabled={scanning || selectedItems.length === 0}
              onClick={() => void handleImport()}
            >
              导入选中技能
            </Button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}
