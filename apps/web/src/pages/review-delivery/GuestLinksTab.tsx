import { confirmMessage } from '../../components/ui/feedback';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import { Check, Copy, ExternalLink, Globe, Info, Link2, Loader2, Lock, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import type { ProjectSummary, RequirementItem } from '@persim/shared';
import { api, type GuestLinkItem, type ProjectVersionItem } from '../../lib/api';
import { isGuestLinkExpired, formatExpiry, normalizePublicOrigin, type NotifyFn, type ShareDraft } from './types';
import { Button } from '../../components/ui/Button';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { errorText } from '@persim/shared';

interface GuestLinksTabProps {
  /** v2.14.1: jump to 「发布正式版」 when nothing has been published yet. */
  onGoToSnapshots?: () => void;
  project: ProjectSummary;
  guestLinks: GuestLinkItem[];
  setGuestLinks: Dispatch<SetStateAction<GuestLinkItem[]>>;
  versions: ProjectVersionItem[];
  requirements: RequirementItem[];
  hasActiveRelease: boolean | null;
  now: number;
  loadingLinks: boolean;
  shareDraft: ShareDraft | null;
  onConsumeShareDraft: () => void;
  onRefresh: () => Promise<void>;
  onGoToBrandSettings: () => void;
  onNotify: NotifyFn;
}

export function GuestLinksTab({
  onGoToSnapshots,
  project,
  guestLinks,
  setGuestLinks,
  versions,
  requirements,
  now, loadingLinks, hasActiveRelease,
  shareDraft,
  onConsumeShareDraft,
  onRefresh,
  onGoToBrandSettings,
  onNotify,
}: GuestLinksTabProps) {
  const [label, setLabel] = useState(() => shareDraft?.label ?? '');
  const [scopeType, setScopeType] = useState<'version' | 'requirement'>('version');
  const [selectedVersionIds, setSelectedVersionIds] = useState<string[]>(() =>
    shareDraft ? [shareDraft.versionId] : versions[0] ? [versions[0].id] : []
  );
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>(() =>
    requirements[0] ? [requirements[0].id] : []
  );
  const [expiresInDays, setExpiresInDays] = useState<1 | 7 | 30>(7);
  const [passcode, setPasscode] = useState('');
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [watermarkText, setWatermarkText] = useState('项目内部预览 · 请勿外传');
  const [creatingLink, setCreatingLink] = useState(false);
  const [newlyCreatedLink, setNewlyCreatedLink] = useState<{ id: string; label: string; url: string } | null>(null);
  const [copiedId, flashCopiedId] = useFlash<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const publicOrigin = useMemo(() => normalizePublicOrigin(project.publicDomain), [project.publicDomain]);

  useEffect(() => {
    setSelectedReqIds((prev) => {
      const valid = prev.filter((id) => requirements.some((r) => r.id === id));
      return valid.length > 0 ? valid : requirements[0] ? [requirements[0].id] : [];
    });
  }, [requirements]);

  useEffect(() => {
    setSelectedVersionIds((prev) => {
      const valid = prev.filter((id) => versions.some((v) => v.id === id));
      return valid.length > 0 ? valid : versions[0] ? [versions[0].id] : [];
    });
  }, [versions]);

  useEffect(() => {
    if (shareDraft) {
      setScopeType('version');
      setSelectedVersionIds([shareDraft.versionId]);
      setLabel(shareDraft.label);
      onConsumeShareDraft();
    }
  }, [shareDraft, onConsumeShareDraft]);

  const buildShareUrl = useCallback(
    (link: Pick<GuestLinkItem, 'token' | 'sharePath'>): string | null => {
      const rawPath = (link.sharePath || '').trim();
      const rawToken = (link.token || '').trim();
      const hasValidToken = Boolean(rawToken) && rawToken !== 'undefined' && rawToken !== 'null';
      const hasValidPath =
        Boolean(rawPath) && !rawPath.includes('undefined') && !rawPath.includes('null');

      if (!hasValidToken && !hasValidPath) {
        return null;
      }

      const pathPart = hasValidPath
        ? rawPath.replace(/^https?:\/\/[^/]+/i, '')
        : `/guest/${rawToken}`;
      const normalizedPath = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
      const baseOrigin = publicOrigin || window.location.origin;
      return `${baseOrigin}${normalizedPath}`;
    },
    [publicOrigin]
  );

  const handleCopyUrl = async (id: string, url: string) => {
    try {
      if (!(await copyText(url))) throw new Error('复制失败');
      flashCopiedId(id);
      onNotify('已复制客户分享链接', 'success');
    } catch {
      onNotify('复制失败，请手动选中链接复制', 'error');
    }
  };

  const handleCreateGuestLink = async (e: FormEvent) => {
    e.preventDefault();
    if (scopeType === 'version' && selectedVersionIds.length === 0) {
      onNotify('请至少勾选一个要分享的上线版本', 'error');
      return;
    }
    if (scopeType === 'requirement' && selectedReqIds.length === 0) {
      onNotify('请至少勾选一个要分享的需求', 'error');
      return;
    }
    setCreatingLink(true);
    try {
      const targetIds =
        scopeType === 'version'
          ? selectedVersionIds
          : selectedReqIds;
      const created = await api.createGuestLink(project.id, {
        label: label.trim() || `${project.name} 分享链接`,
        scopeType,
        scopeId: targetIds?.[0] ?? null,
        scopeIds: targetIds,
        expiresInDays,
        passcode: passcode.trim() || undefined,
        watermark: watermarkEnabled ? watermarkText.trim() || '项目内部预览 · 请勿外传' : '',
        watermarkText: watermarkEnabled ? watermarkText.trim() || '项目内部预览 · 请勿外传' : '',
        allowPrdDownload: false,
      });
      setGuestLinks((prev) => [created, ...prev]);
      const fullUrl = buildShareUrl(created);
      if (fullUrl) {
        setNewlyCreatedLink({
          id: created.id,
          label: created.label || `${project.name} 评审链接`,
          url: fullUrl,
        });
      }
      setLabel('');
      setPasscode('');
      onNotify('已生成客户分享链接', 'success');
    } catch (err) {
      onNotify(errorText(err, '生成访客链接失败'), 'error');
    } finally {
      setCreatingLink(false);
    }
  };

  const handleRevokeLink = async (linkId: string, linkLabel: string) => {
    // v2.13: links already sent to clients die immediately and cannot be revived — ask first.
    const ok = await confirmMessage(
      `让「${linkLabel}」立即失效？\n已发给客户的链接将无法再打开，且不可恢复。`,
      { confirmLabel: '失效此链接', danger: true }
    );
    if (!ok) return;
    setRevokingId(linkId);
    try {
      await api.revokeGuestLink(linkId);
      setGuestLinks((prev) =>
        prev.map((item) =>
          item.id === linkId ? { ...item, revokedAt: new Date().toISOString() } : item
        )
      );
      onNotify('链接已失效', 'info');
    } catch (err) {
      onNotify(errorText(err, '撤销失败'), 'error');
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Domain Isolation Notice / Status */}
      {!publicOrigin ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-600 shrink-0" />
            <span>客户分享链接只能在项目自己的评审站域名上打开。请先绑定评审站域名，再生成链接。</span>
          </div>
          <button
            type="button"
            onClick={onGoToBrandSettings}
            className="rounded-lg border border-amber-300 bg-white hover:bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 shrink-0"
          >
            去绑定评审站域名 →
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 flex items-center gap-2 text-xs text-emerald-900">
          <Globe className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            已启用评审站域名隔离：新签发链接将自动使用独立域名{' '}
            <code className="font-mono font-semibold text-emerald-800">{publicOrigin}</code>
          </span>
        </div>
      )}

      {hasActiveRelease === false && (
        <div className="ui-rise rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <span>还没有发布正式版：客户现在打开分享链接只会看到「暂未发布」。先发布正式版，再把链接发给客户。</span>
          {onGoToSnapshots && (
            <button
              type="button"
              onClick={onGoToSnapshots}
              className="ui-press rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 shrink-0"
            >
              去发布正式版 →
            </button>
          )}
        </div>
      )}

      {/* Newly Created Link Highlighted Banner */}
      {newlyCreatedLink && (
        <div className="rounded-2xl border-2 border-brand bg-brand-soft p-4 shadow-sm space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#9A3412]">
              <Sparkles className="w-4 h-4 text-brand" />
              <span>访客链接已生成，可随时在下方列表中复制或让它失效：{newlyCreatedLink.label}</span>
            </div>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              onClick={() => setNewlyCreatedLink(null)}
              aria-label="关闭提示"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={newlyCreatedLink.url}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 rounded-xl border border-brand-border bg-white px-3 py-2 text-xs font-mono text-stone-900"
            />
            <Button
              variant="primary"
              className="shrink-0"
              onClick={() => void handleCopyUrl(newlyCreatedLink.id, newlyCreatedLink.url)}
            >
              {copiedId === newlyCreatedLink.id ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>已复制链接</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>复制链接</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Create Form */}
        <form
          onSubmit={handleCreateGuestLink}
          className="lg:col-span-5 rounded-2xl border border-stone-200 bg-white p-5 space-y-4"
        >
          <div>
            <h2 className="text-sm font-bold text-stone-900">生成客户分享链接</h2>
            <p className="text-[11px] text-stone-500 mt-0.5">
              仅限按指定上线版本或指定需求分享只读原型视图，支持有效期控制、访问口令与自定义防泄密水印。
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">链接备注标签</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：Q4 业务方正式评审链接"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">分享范围</label>
              <select
                value={scopeType}
                onChange={(e) => setScopeType(e.target.value as 'version' | 'requirement')}
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                <option value="version">按指定上线版本（推荐）</option>
                <option value="requirement">按指定需求</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">有效期</label>
              <div className="grid grid-cols-3 gap-1">
                {([1, 7, 30] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setExpiresInDays(days)}
                    className={`rounded-lg py-2 text-xs font-semibold border transition ${
                      expiresInDays === days
                        ? 'bg-brand-ink text-white border-brand'
                        : 'bg-white text-stone-600 border-stone-200 hover:bg-canvas'
                    }`}
                  >
                    {days}天
                  </button>
                ))}
              </div>
            </div>
          </div>

          {scopeType === 'version' && (
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                勾选要分享的上线版本（已选 {selectedVersionIds.length}）
              </label>
              <div className="max-h-44 overflow-y-auto rounded-xl border border-stone-200 bg-canvas/60 p-2 space-y-1">
                {versions.length === 0 ? (
                  <div className="py-3 text-center text-xs text-stone-400">
                    暂无可选版本，请先在「上线版本规划」中新建
                  </div>
                ) : (
                  versions.map((v) => {
                    const checked = selectedVersionIds.includes(v.id);
                    return (
                      <label
                        key={v.id}
                        className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                          checked ? 'bg-brand-soft text-stone-900 font-medium' : 'hover:bg-white text-stone-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedVersionIds((prev) => [...prev, v.id]);
                            } else {
                              setSelectedVersionIds((prev) => prev.filter((id) => id !== v.id));
                            }
                          }}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-mono font-bold text-brand">{v.code}</span>
                        <span className="truncate">{v.title}</span>
                        <span className="ml-auto text-[10px] text-stone-400 shrink-0">
                          {v.requirementIds.length} 需求
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {scopeType === 'requirement' && (
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                勾选要分享的需求（已选 {selectedReqIds.length}）
              </label>
              <div className="max-h-44 overflow-y-auto rounded-xl border border-stone-200 bg-canvas/60 p-2 space-y-1">
                {requirements.length === 0 ? (
                  <div className="py-3 text-center text-xs text-stone-400">暂无可选需求</div>
                ) : (
                  requirements.map((req) => {
                    const checked = selectedReqIds.includes(req.id);
                    return (
                      <label
                        key={req.id}
                        className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                          checked ? 'bg-brand-soft text-stone-900 font-medium' : 'hover:bg-white text-stone-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedReqIds((prev) => [...prev, req.id]);
                            } else {
                              setSelectedReqIds((prev) => prev.filter((id) => id !== req.id));
                            }
                          }}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-mono font-semibold text-brand">{req.code}</span>
                        <span className="truncate">{req.title}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">访问口令（可选）</label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="留空则免口令直接访问"
                className="w-full rounded-xl border border-stone-200 pl-8 pr-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {/* Watermark toggle + custom text */}
          <div className="rounded-xl border border-stone-200 bg-canvas/70 p-3 space-y-2.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={watermarkEnabled}
                onChange={(e) => setWatermarkEnabled(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-brand focus:ring-brand"
              />
              <div>
                <div className="text-xs font-semibold text-stone-800">开启防泄密动态水印（推荐）</div>
                <div className="text-[11px] text-stone-500">
                  在访客评审页平铺自定义水印文字，保护未上线原型。
                </div>
              </div>
            </label>
            {watermarkEnabled && (
              <input
                type="text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="项目内部预览 · 请勿外传"
                className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
              />
            )}
          </div>

          <Button
            variant="primary"
            size="md"
            icon={Link2}
            loading={creatingLink}
            className="w-full"
            type="submit"
            disabled={creatingLink || !publicOrigin}
            title={publicOrigin ? undefined : '请先绑定评审站域名'}
          >
            <span>生成客户分享链接</span>
          </Button>
        </form>

        {/* Links List */}
        <div className="lg:col-span-7 rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-stone-900">
              已签发链接 <span className="text-xs font-semibold text-stone-400">({guestLinks.length})</span>
            </h2>
            <Button variant="ghost" icon={RefreshCw} onClick={() => void onRefresh()}>
              <span>刷新</span>
            </Button>
          </div>

          {loadingLinks ? (
            <div className="p-8 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>加载访客链接...</span>
            </div>
          ) : guestLinks.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-xs font-semibold text-stone-700">尚未生成任何客户分享链接</div>
              <p className="text-[11px] text-stone-400">在左侧配置有效期与水印后一键生成可分享链接。</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {guestLinks.map((link) => {
                const fullUrl = buildShareUrl(link);
                const isRevoked = Boolean(link.revokedAt);
                const isExpired = isGuestLinkExpired(link, now);
                const disabled = isRevoked || isExpired;

                return (
                  <div key={link.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-stone-900">
                            {link.label || '未命名评审链接'}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              isRevoked
                                ? 'bg-rose-50 text-rose-700'
                                : isExpired
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {isRevoked ? '已撤销' : isExpired ? '已过期' : '生效中'}
                          </span>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-stone-600">
                            {link.scopeType === 'requirement'
                              ? '按指定需求'
                              : link.scopeType === 'version'
                                ? '按指定版本'
                                : '按指定版本'}
                          </span>
                          {(link.watermarkText || link.watermark) && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink">
                              水印：{typeof link.watermark === 'string' && link.watermark ? link.watermark : link.watermarkText || '已开启'}
                            </span>
                          )}
                          {link.hasPasscode && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                              口令校验
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 flex items-center gap-3 flex-wrap">
                          <span>访问次数：{link.accessCount ?? 0} 次</span>
                          <span>过期时间：{formatExpiry(link.expiresAt)}</span>
                        </div>
                      </div>

                      {!isRevoked && (
                        <Button
                          variant="danger"
                          size="xs"
                          icon={Trash2}
                          loading={revokingId === link.id}
                          disabled={revokingId === link.id}
                          onClick={() => void handleRevokeLink(link.id, link.label || '该访客链接')}
                        >
                          <span>失效此链接</span>
                        </Button>
                      )}
                    </div>

                    {/* Always-visible copyable share URL */}
                    {fullUrl ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={fullUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className={`flex-1 rounded-xl border border-stone-200 bg-canvas px-3 py-1.5 text-[11px] font-mono ${
                            disabled ? 'text-stone-400 line-through' : 'text-stone-700'
                          }`}
                        />
                        <Button
                          className="shrink-0"
                          disabled={disabled}
                          onClick={() => void handleCopyUrl(link.id, fullUrl)}
                        >
                          {copiedId === link.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              <span className="text-emerald-700">已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>复制</span>
                            </>
                          )}
                        </Button>
                        {!disabled && (
                          <a
                            href={fullUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="在新标签页打开该客户分享链接"
                            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-canvas hover:text-stone-900 transition"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>打开</span>
                          </a>
                        )}
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-[11px] text-stone-500">
                        <Lock className="w-3 h-3 text-stone-400 shrink-0" />
                        <span>这是旧版链接，未保存原文；如需转发请新建一条链接</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
