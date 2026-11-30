import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import {
  BookOpen,
  Camera,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { MANUAL_MAX_PAYLOAD_BYTES } from '@persim/shared';
import { reviewRenderHref } from '../../lib/review-links';
import { type ProjectVersionItem } from '../../lib/api';
import {
  v1FeaturesApi,
  type ManualAudience,
  type ManualChunkItem,
  type VersionManualItem,
} from '../../lib/api/v1-features';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { confirmMessage } from '../../components/ui/feedback';
import { useUnsavedChanges, useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { ReadError } from '../../components/ui/ReadError';
import { Button } from '../../components/ui/Button';
import type { NotifyFn } from './types';

interface ReleaseManualTabProps {
  projectId: string;
  projectName: string;
  versions: ProjectVersionItem[];
  onNotify: NotifyFn;
}

const AUDIENCE_OPTIONS: Array<{ value: ManualAudience; label: string }> = [
  { value: 'end_user', label: '客户 / 终端用户' },
  { value: 'ops', label: '运营 / 客服人员' },
  { value: 'internal', label: '内部研发与测试' },
];

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE_DATA_URL_CHARS = 1024 * 1024;

function isSafeImageDataUrl(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && raw.length <= MAX_IMAGE_DATA_URL_CHARS && SAFE_IMAGE_DATA_URL_RE.test(raw);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildManualMarkdown(title: string, chunks: ManualChunkItem[], includeImages = true): string {
  return [
    `# ${title}`,
    '',
    ...chunks.flatMap((c, idx) => [
      `## ${idx + 1}. ${c.heading}`,
      '',
      c.bodyMd,
      includeImages && isSafeImageDataUrl(c.screenshotDataUrl) ? `\n![${c.heading}](${c.screenshotDataUrl})\n` : '',
    ]),
  ].join('\n');
}

function buildInlineRichHtml(title: string, chunks: ManualChunkItem[]): string {
  const sections = chunks
    .map((c, idx) => {
      const paragraphs = c.bodyMd
        .split(/\n{2,}/)
        .map((p) => `<p style="margin:8px 0;line-height:1.65;color:#292524;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`)
        .join('');
      const safeSrc = isSafeImageDataUrl(c.screenshotDataUrl) ? escapeHtml(c.screenshotDataUrl) : '';
      const img = safeSrc
        ? `<figure style="margin:12px 0;"><img src="${safeSrc}" alt="${escapeHtml(c.heading)}" style="max-width:100%;border:1px solid #e7e5e4;border-radius:8px;" /></figure>`
        : '';
      return `<section style="margin-bottom:24px;page-break-inside:avoid;"><h2 style="font-size:17px;margin:0 0 8px;color:#1c1917;">${idx + 1}. ${escapeHtml(c.heading)}</h2>${paragraphs}${img}</section>`;
    })
    .join('');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:860px;margin:32px auto;padding:0 20px;color:#1c1917;}@media print{body{margin:0;max-width:none;}}</style></head><body><h1 style="font-size:22px;margin-bottom:16px;border-bottom:2px solid #d95d39;padding-bottom:8px;">${escapeHtml(title)}</h1>${sections}</body></html>`;
}

export function ReleaseManualTab({ projectId, projectName, versions, onNotify }: ReleaseManualTabProps) {
  const { config } = useConfigAccess();
  const readonly = useProjectReadonly();
  const canEdit = config && !readonly;
  const [manuals, setManuals] = useState<VersionManualItem[]>([]);
  const [readError, setReadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => versions[0]?.id ?? '');
  const [audience, setAudience] = useState<ManualAudience>('end_user');
  const [generating, setGenerating] = useState(false);

  const [activeManual, setActiveManual] = useState<VersionManualItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editChunks, setEditChunks] = useState<ManualChunkItem[]>([]);
  const [baseline, setBaseline] = useState('');
  const [saving, setSaving] = useState(false);
  const [capturingChunkId, setCapturingChunkId] = useState<string | null>(null);
  const frameRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const openSeqRef = useRef(0);

  useEffect(() => {
    if (!selectedVersionId && versions[0]) setSelectedVersionId(versions[0].id);
  }, [versions, selectedVersionId]);

  const loadManuals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await v1FeaturesApi.listVersionManuals(projectId);
      setReadError('');
      setManuals(res.manuals);
    } catch (err) {
      setReadError(err instanceof Error ? err.message : '加载发布手册失败');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    void loadManuals();
  }, [loadManuals]);

  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const activeManualIdRef = useRef<string | null>(null);
  activeManualIdRef.current = activeManual?.id ?? null;
  const editRevRef = useRef(0);
  const currentDraftJson = useMemo(() => JSON.stringify({ title: editTitle, chunks: editChunks }), [editTitle, editChunks]);
  const prevDraftJsonRef = useRef(currentDraftJson);
  if (prevDraftJsonRef.current !== currentDraftJson) {
    prevDraftJsonRef.current = currentDraftJson;
    editRevRef.current += 1;
  }

  const openManual = useCallback(
    async (manualId: string) => {
      if (activeManualIdRef.current === manualId) return;
      if (!(await confirmLeaveIfDirty('切换图文手册'))) return;
      const seq = ++openSeqRef.current;
      try {
        const detail = await v1FeaturesApi.getVersionManual(projectId, manualId);
        if (seq !== openSeqRef.current) return;
        setActiveManual(detail);
        setEditTitle(detail.title);
        const chunks = detail.chunks ?? [];
        setEditChunks(chunks);
        setBaseline(JSON.stringify({ title: detail.title, chunks }));
      } catch (err) {
        if (seq === openSeqRef.current) {
          onNotify(err instanceof Error ? err.message : '读取手册详情失败', 'error');
        }
      }
    },
    [projectId, onNotify, confirmLeaveIfDirty]
  );

  const isDirty = useMemo(() => {
    if (!activeManual) return false;
    return currentDraftJson !== baseline;
  }, [activeManual, currentDraftJson, baseline]);

  useUnsavedChangesGuard(`release-manual:${projectId}`, isDirty, '图文培训手册');

  const handleGenerate = async () => {
    if (!selectedVersionId) {
      onNotify('请先在「版本与规划」中创建一个版本', 'info');
      return;
    }
    if (isDirty && !(await confirmLeaveIfDirty('生成新图文手册'))) return;
    setGenerating(true);
    try {
      const created = await v1FeaturesApi.generateVersionManual(projectId, selectedVersionId, { audience });
      setManuals((prev) => [created, ...prev]);
      setActiveManual(created);
      setEditTitle(created.title);
      const chunks = created.chunks ?? [];
      setEditChunks(chunks);
      setBaseline(JSON.stringify({ title: created.title, chunks }));
      onNotify(`已生成图文手册「${created.title}」（共 ${chunks.length} 节）`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成手册失败', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!activeManual || saving) return;
    const manualIdAtSave = activeManual.id;
    const revAtSave = editRevRef.current;
    const expectedUpdatedAt = activeManual.updatedAt;
    const titleSnapshot = editTitle;
    const chunksSnapshot = editChunks;
    // Do not duplicate base64 screenshots inside markdownBody on save; screenshots live in chunks[].screenshotDataUrl.
    const md = buildManualMarkdown(titleSnapshot, chunksSnapshot, false);
    const payload = {
      title: titleSnapshot,
      markdownBody: md,
      chunks: chunksSnapshot,
      expectedUpdatedAt,
    };
    const payloadBytes = new TextEncoder().encode(JSON.stringify(payload)).length;
    if (payloadBytes > MANUAL_MAX_PAYLOAD_BYTES) {
      onNotify(
        `当前手册总大小（${(payloadBytes / (1024 * 1024)).toFixed(1)} MB）超过 ${MANUAL_MAX_PAYLOAD_BYTES / (1024 * 1024)} MB 上限，请压缩或删减部分截图后再保存`,
        'error'
      );
      return;
    }
    setSaving(true);
    try {
      const updated = await v1FeaturesApi.updateVersionManual(projectId, manualIdAtSave, payload);
      setManuals((prev) => prev.map((m) => (m.id === updated.id ? { ...m, title: updated.title, updatedAt: updated.updatedAt } : m)));
      if (activeManualIdRef.current === manualIdAtSave) {
        const chunks = updated.chunks ?? [];
        const savedBaseline = JSON.stringify({ title: updated.title, chunks });
        setActiveManual((prev) => (prev && prev.id === manualIdAtSave ? { ...prev, ...updated } : prev));
        setBaseline(savedBaseline);
        // Only overwrite local editor state if the user did not type while the save was in flight
        if (editRevRef.current === revAtSave) {
          setEditTitle(updated.title);
          setEditChunks(chunks);
        }
      }
      onNotify('图文手册已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存手册失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (manual: VersionManualItem) => {
    if (!(await confirmMessage(`确定要删除手册「${manual.title}」吗？`, { confirmLabel: '删除', danger: true }))) {
      return;
    }
    try {
      await v1FeaturesApi.deleteVersionManual(projectId, manual.id);
      setManuals((prev) => prev.filter((m) => m.id !== manual.id));
      if (activeManual?.id === manual.id) {
        setActiveManual(null);
        setEditChunks([]);
        setBaseline('');
      }
      onNotify('手册已删除', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除手册失败', 'error');
    }
  };

  const captureChunkFromFrame = async (chunk: ManualChunkItem) => {
    const iframe = frameRefs.current[chunk.id];
    if (!iframe?.contentWindow) {
      onNotify('原型预览尚未加载完成，请稍后再试', 'info');
      return;
    }
    setCapturingChunkId(chunk.id);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const channel = new MessageChannel();
        const cleanup = () => {
          channel.port1.onmessage = null;
          channel.port1.close();
        };
        const timer = window.setTimeout(() => {
          cleanup();
          reject(new Error('帧内截图超时'));
        }, 8000);
        channel.port1.onmessage = (ev) => {
          window.clearTimeout(timer);
          cleanup();
          if (ev.data?.ok && isSafeImageDataUrl(ev.data.dataUrl)) {
            resolve(ev.data.dataUrl);
          } else {
            reject(new Error(ev.data?.error || '帧内截图无效或超限（可使用 Cmd+V 粘贴截图替代）'));
          }
        };
        iframe.contentWindow!.postMessage(
          { type: 'persim:capture-frame', annotations: chunk.annotations },
          '*',
          [channel.port2]
        );
      });
      setEditChunks((prev) => prev.map((c) => (c.id === chunk.id ? { ...c, screenshotDataUrl: dataUrl } : c)));
      onNotify('已完成红框标注截图', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '自动截图失败，可直接按 Cmd+V 粘贴截图', 'error');
    } finally {
      setCapturingChunkId(null);
    }
  };

  const handlePasteImage = (chunkId: string, event: ClipboardEvent) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imgItem = items.find((i) => /^image\/(png|jpeg|webp)$/.test(i.type));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    if (file.size > 750 * 1024) {
      onNotify('单张配图请控制在 750 KB 以内（PNG/JPEG/WebP）', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (isSafeImageDataUrl(typeof reader.result === 'string' ? reader.result : null)) {
        setEditChunks((prev) =>
          prev.map((c) => (c.id === chunkId ? { ...c, screenshotDataUrl: reader.result as string } : c))
        );
        onNotify('已粘贴替换配图', 'success');
      } else {
        onNotify('图片格式不受支持或体积超出限制', 'error');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopyMarkdown = async () => {
    const md = buildManualMarkdown(editTitle || `${projectName} 操作手册`, editChunks, false);
    try {
      await navigator.clipboard.writeText(md);
      onNotify('已复制 Markdown 纯文本', 'success');
    } catch {
      onNotify('无法写入剪贴板，请使用「离线 HTML/PDF」导出', 'error');
    }
  };

  const handleCopyRichHtml = async () => {
    const title = editTitle || `${projectName} 操作手册`;
    const html = buildInlineRichHtml(title, editChunks);
    const plain = buildManualMarkdown(title, editChunks, false);
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([plain], { type: 'text/plain' }),
          }),
        ]);
        onNotify('已复制富文本（图片已 Base64 内联，可直接粘贴至飞书/Word）', 'success');
        return;
      }
      await navigator.clipboard.writeText(plain);
      onNotify('浏览器不支持富文本剪贴板，已降级复制 Markdown', 'info');
    } catch {
      onNotify('剪贴板写入被拒绝，请使用「离线 HTML/PDF」导出', 'error');
    }
  };

  const handleDownloadOfflineHtml = () => {
    const title = editTitle || `${projectName} 操作手册`;
    const html = buildInlineRichHtml(title, editChunks);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify('已导出离线图文 HTML（可直接浏览器打印为 PDF）', 'success');
  };

  return (
    <div className="space-y-5">
      {/* Generator Bar */}
      {canEdit && <section className="rounded-2xl border border-line bg-white p-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[180px] flex-1">
          <label className="block text-[11px] font-semibold text-stone-600 mb-1">目标版本</label>
          <select
            value={selectedVersionId}
            onChange={(e) => setSelectedVersionId(e.target.value)}
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-stone-900"
          >
            {versions.length === 0 ? (
              <option value="">暂无版本（请先在「版本与规划」创建）</option>
            ) : (
              versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.code} · {v.title}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="min-w-[160px]">
          <label className="block text-[11px] font-semibold text-stone-600 mb-1">目标受众</label>
          <select
            value={audience}
            onChange={(e) => setAudience(e.target.value as ManualAudience)}
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-stone-900"
          >
            {AUDIENCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <Button
          variant="primary"
          size="md"
          disabled={generating || !selectedVersionId}
          onClick={() => void handleGenerate()}
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          <span>一键生成图文手册</span>
        </Button>
      </section>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Manual List */}
        <aside className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold text-stone-600 px-1">
            已生成手册（{manuals.length} 份）
          </div>
          {readError ? <ReadError message={readError} retry={loadManuals} /> : loading ? (
            <div className="h-24 rounded-2xl border border-line bg-white animate-pulse" />
          ) : manuals.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-6 text-center text-xs text-stone-400">
              尚未生成图文培训手册。{canEdit && '选择版本后点击上方「一键生成图文手册」。'}
            </div>
          ) : (
            <div className="space-y-2">
              {manuals.map((m) => {
                const selected = activeManual?.id === m.id;
                return (
                  <div
                    key={m.id}
                    className={`rounded-xl border p-3 bg-white transition flex items-start justify-between gap-2 ${
                      selected ? 'border-brand ring-2 ring-brand/15' : 'border-line hover:border-brand-border'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void openManual(m.id)}
                      className="flex-1 text-left min-w-0 space-y-1"
                    >
                      <div className="text-xs font-semibold text-stone-900 truncate">{m.title}</div>
                      <div className="text-[11px] text-stone-400 flex items-center gap-2">
                        <span>{AUDIENCE_OPTIONS.find((o) => o.value === m.audience)?.label ?? m.audience}</span>
                        <span>·</span>
                        <span>{m.status === 'published' ? '已发布' : '草稿'}</span>
                      </div>
                    </button>
                    {canEdit && <button
                      type="button"
                      onClick={() => void handleDelete(m)}
                      className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 transition"
                      title="删除手册"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>}
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Manual Editor & Export */}
        <section className="lg:col-span-8">
          {!activeManual ? (
            <div className="rounded-2xl border border-line bg-white p-10 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-stone-300 mx-auto" />
              <div className="text-sm font-semibold text-stone-700">选择或生成一份图文手册</div>
              <div className="text-xs text-stone-400">
                支持零依赖浏览器帧内自动红框标注截图、Cmd+V 粘贴换图、一键复制富文本粘贴飞书/Word 及离线 HTML/PDF 导出。
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-line bg-white overflow-hidden">
              <div className="p-4 border-b border-line bg-canvas/60 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="release-manual-title-input" className="sr-only">
                  手册标题
                </label>
                <input
                  id="release-manual-title-input"
                  type="text"
                  readOnly={!canEdit}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="flex-1 min-w-[200px] rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-bold text-stone-900"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="secondary" size="sm" onClick={() => void handleCopyMarkdown()}>
                    <FileText className="w-3.5 h-3.5" />
                    <span>复制 Markdown</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void handleCopyRichHtml()}>
                    <Copy className="w-3.5 h-3.5" />
                    <span>复制富文本</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={handleDownloadOfflineHtml}>
                    <Download className="w-3.5 h-3.5" />
                    <span>离线 HTML/PDF</span>
                  </Button>
                  {canEdit && <Button variant="primary" size="sm" disabled={saving || !isDirty} onClick={() => void handleSave()}>
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>保存</span>
                  </Button>}
                </div>
              </div>

              <div className="divide-y divide-line/70">
                {editChunks.map((chunk, idx) => (
                  <div
                    key={chunk.id}
                    className="p-4 space-y-3"
                    onPaste={canEdit ? (e) => handlePasteImage(chunk.id, e) : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-brand-ink">第 {idx + 1} 节</span>
                      <input
                        type="text"
                        readOnly={!canEdit}
                        value={chunk.heading}
                        onChange={(e) =>
                          setEditChunks((prev) =>
                            prev.map((c) => (c.id === chunk.id ? { ...c, heading: e.target.value } : c))
                          )
                        }
                        className="flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs font-semibold text-stone-900"
                      />
                    </div>

                    <textarea
                      rows={4}
                      readOnly={!canEdit}
                      value={chunk.bodyMd}
                      onChange={(e) =>
                        setEditChunks((prev) =>
                          prev.map((c) => (c.id === chunk.id ? { ...c, bodyMd: e.target.value } : c))
                        )
                      }
                      className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-stone-800 leading-relaxed"
                    />

                    {/* Zero-Headless Capture & Paste Zone */}
                    <div className="rounded-xl border border-dashed border-line bg-canvas/50 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-stone-500">
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>{canEdit ? '支持自动红框截图，或聚焦此区块按 Cmd+V 直接粘贴截图' : '手册配图'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {canEdit && chunk.pageId && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={capturingChunkId === chunk.id}
                              onClick={() => void captureChunkFromFrame(chunk)}
                            >
                              {capturingChunkId === chunk.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Camera className="w-3.5 h-3.5" />
                              )}
                              <span>自动红框截图</span>
                            </Button>
                          )}
                          {canEdit && chunk.screenshotDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditChunks((prev) =>
                                  prev.map((c) => (c.id === chunk.id ? { ...c, screenshotDataUrl: null } : c))
                                )
                              }
                              className="text-[11px] text-stone-400 hover:text-red-600 transition"
                            >
                              移除配图
                            </button>
                          )}
                        </div>
                      </div>

                      {chunk.screenshotDataUrl && (
                        <img
                          src={chunk.screenshotDataUrl}
                          alt={chunk.heading}
                          className="max-h-72 rounded-lg border border-line bg-white object-contain"
                        />
                      )}

                      {chunk.pageId && (
                        <details className="text-[11px] text-stone-500">
                          <summary className="cursor-pointer hover:text-stone-800">
                            展开关联原型实时预览（用于帧内红框截图）
                          </summary>
                          <div className="mt-2 h-64 rounded-lg border border-line overflow-hidden bg-white">
                            <IsolatedPrototypeFrame
                              ref={(node) => {
                                frameRefs.current[chunk.id] = node;
                              }}
                              src={reviewRenderHref(projectId, chunk.pageId)}
                              title={chunk.heading}
                              className="w-full h-full border-0"
                            />
                          </div>
                        </details>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
