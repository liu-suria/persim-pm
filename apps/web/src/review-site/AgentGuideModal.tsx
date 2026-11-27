import { confirmMessage } from '../components/ui/feedback';
import { ReadError } from '../components/ui/ReadError';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';

interface RoleAgentGuide {
  role: string;
  roleLabel: string;
  supported: boolean;
  headline: string;
  summary: string;
  workflowSteps: Array<{ title: string; detail: string; tool?: string }>;
  recommendedTools: Array<{ name: string; whenToUse: string }>;
  statusTransitionTips: string;
  starterPrompt: string;
  mcpUrl: string;
  restUrl: string;
  mcpConfigJson: string;
}

interface TokenState {
  hasActiveToken: boolean;
  tokenPrefix: string | null;
  track: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
}

interface AgentGuideModalProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  brandColor: string;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

export function AgentGuideModal({
  open,
  onClose,
  projectId,
  brandColor,
  onNotify,
}: AgentGuideModalProps) {
  const [guide, setGuide] = useState<RoleAgentGuide | null>(null);
  const [tokenState, setTokenState] = useState<TokenState | null>(null);
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [modeTab, setModeTab] = useState<'url' | 'json' | 'prompt'>('url');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const guideGeneration = useRef(0);
  const loadGuide = useCallback(async () => {
    if (!projectId) return;
    const generation = ++guideGeneration.current;
    setLoadError('');
    setGuide(null);
    setLoading(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-agent-guide`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(`指南读取失败（HTTP ${res.status}）`);
      const data = (await res.json()) as { guide: RoleAgentGuide; tokenState: TokenState };
      if (generation !== guideGeneration.current) return;
      setGuide(data.guide);
      setTokenState(data.tokenState);
    } catch (err) {
      if (generation === guideGeneration.current) setLoadError(err instanceof Error ? err.message : '指南读取失败');
    } finally {
      if (generation === guideGeneration.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setRawToken(null);
    if (open) {
      void loadGuide();
    }
    return () => { guideGeneration.current++; };
  }, [open, loadGuide]);

  const handleRotateToken = async () => {
    if (rotating) return;
    if (tokenState?.hasActiveToken && !(await confirmMessage('更换个人令牌？旧令牌将立即失效，已接入的客户端需要重新配置。', { confirmLabel: '更换令牌', danger: true }))) return;
    setRotating(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-agent-token/rotate`,
        { method: 'POST', credentials: 'include' }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `生成令牌失败 (${res.status})`);
      }
      const data = (await res.json()) as {
        rawToken: string;
        tokenPrefix: string;
        track: string;
        createdAt: string;
        guide: RoleAgentGuide;
      };
      setRawToken(data.rawToken);
      setGuide(data.guide);
      setTokenState({
        hasActiveToken: true,
        tokenPrefix: data.tokenPrefix,
        track: data.track,
        createdAt: data.createdAt,
        lastUsedAt: null,
      });
      onNotify?.('已生成新的个人接入令牌，请保存到客户端的凭据设置');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '生成令牌失败', 'err');
    } finally {
      setRotating(false);
    }
  };

  const handleCopy = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.(`已复制${label}`);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify?.('复制失败，请手动选中复制', 'err');
    }
  };

  if (!open) return null;

  const isDevOrQa = Boolean(
    guide &&
      (['frontend', 'backend', 'fullstack', 'qa', 'dev'].includes(
        (guide.role || '').toLowerCase()
      ) ||
        guide.restUrl ||
        rawToken ||
        tokenState?.hasActiveToken)
  );

  const protoSyncDownloadUrl = `/api/projects/${encodeURIComponent(projectId)}/proto-sync.mjs`;
  const protoSyncCliSnippet = `node proto-sync.mjs --origin ${window.location.origin} --out .proto-spec`;


  return (
    <div className="ui-overlay ui-overlay-solo fixed inset-0 z-[1500] flex items-center justify-center bg-[#0f172a]/40 p-4"
      onClick={(e) => {
        // v2.13: clicking the backdrop (and Esc, via overlay-behavior) closes like every other dialog.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#e2e8f0] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#e2e8f0] px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            >
              <Bot className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#0f172a] truncate">
                  {guide?.headline || 'Agent 接入指南'}
                </h2>
                {guide?.roleLabel && (
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                    style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                  >
                    {guide.roleLabel}专属
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#64748b] truncate">
                {guide?.summary || '加载角色专属接入指引...'}
              </p>
            </div>
          </div>
          <button aria-label="关闭" title="关闭"
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loadError ? <ReadError message={loadError} retry={loadGuide} /> : loading && !guide ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#64748b]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载角色专属接入指南...
            </div>
          ) : guide && !guide.supported ? (
            <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-6 text-center space-y-2">
              <Bot className="mx-auto h-8 w-8 text-[#94a3b8]" />
              <div className="text-sm font-semibold text-[#334155]">{guide.headline}</div>
              <p className="text-xs text-[#64748b]">{guide.summary}</p>
            </div>
          ) : guide ? (
            <>
              {/* No browser-authorisation entry (the server has none since v2.11): the personal token goes in the
                  Authorization header, never in a URL or a prompt that may land in logs or chats. */}
              {/* Step 1: 1-Click Personal Token (Fallback for legacy clients) */}
              <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4" style={{ color: brandColor }} />
                    <span className="text-xs font-bold text-[#0f172a]">
                      第一步 · 获取或更换个人令牌
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => void handleRotateToken()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:brightness-90 disabled:opacity-50"
                    style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                  >
                    {rotating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    {tokenState?.hasActiveToken ? '一键更换新令牌' : '一键生成我的令牌'}
                  </button>
                </div>

                {rawToken ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2">
                    <code className="truncate font-mono text-xs font-semibold text-emerald-900">
                      {rawToken}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopy('token', rawToken, '个人令牌')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 border border-emerald-200 hover:bg-emerald-50"
                    >
                      {copiedKey === 'token' ? <Check className="ui-check h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      复制令牌
                    </button>
                  </div>
                ) : tokenState?.hasActiveToken ? (
                  <div className="text-[11px] text-[#64748b]">
                    当前已有生效令牌：<code className="font-mono text-[#0f172a]">{tokenState.tokenPrefix}••••</code>
                    （明文仅在生成时展示一次，若忘记请点击右上角「一键更换新令牌」，旧令牌将自动作废）。
                  </div>
                ) : (
                  <div className="text-[11px] text-[#64748b]">
                    生成后请将令牌填入客户端的 Authorization 请求头。
                  </div>
                )}
              </div>

              {/* Step 2: Zero-Friction Connection Modes */}
              <div className="rounded-xl border border-[#e2e8f0] bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-[#475569]" />
                    <span className="text-xs font-bold text-[#0f172a]">
                      第二步 · 配置客户端
                    </span>
                  </div>
                  <div className="inline-flex rounded-lg bg-[#f1f5f9] p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'url', label: 'MCP 地址' },
                        { id: 'json', label: 'MCP JSON' },
                        { id: 'prompt', label: '一句话教 Agent' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setModeTab(t.id)}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          modeTab === t.id
                            ? 'bg-white text-[#0f172a] shadow-2xs'
                            : 'text-[#64748b] hover:text-[#0f172a]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {modeTab === 'url' && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-[#64748b]">
                      在客户端填写 MCP 地址，并在凭据设置中配置 <code>Authorization: Bearer &lt;YOUR_TOKEN&gt;</code>。
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0f172a] px-3 py-2.5 text-xs text-emerald-300 font-mono">
                      <span className="truncate">{guide.mcpUrl}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('url', guide.mcpUrl, 'MCP 直连地址')}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/10 px-2.5 py-1 text-[11px] font-sans font-semibold text-white hover:bg-white/20"
                      >
                        {copiedKey === 'url' ? <Check className="ui-check h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        复制 URL
                      </button>
                    </div>
                  </div>
                )}

                {modeTab === 'json' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#64748b]">
                        粘贴到 IDE 的 <code className="font-mono">mcp.json</code> 配置中：
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('json', guide.mcpConfigJson, 'MCP JSON 配置')}
                        className="inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#f8fafc]"
                      >
                        {copiedKey === 'json' ? <Check className="ui-check h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        复制 JSON
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded-lg bg-[#0f172a] p-3 text-[11px] leading-relaxed text-sky-200 font-mono">
                      {guide.mcpConfigJson}
                    </pre>
                  </div>
                )}

                {modeTab === 'prompt' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#64748b]">
                        直接复制下面这段话发给任意 AI Agent，它会自动学会怎么用您的角色工具：
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('prompt', guide.starterPrompt, 'Agent 开场指令')}
                        className="inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#f8fafc]"
                      >
                        {copiedKey === 'prompt' ? <Check className="ui-check h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        复制开场指令
                      </button>
                    </div>
                    <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3 text-[11px] leading-relaxed text-[#1e293b]">
                      {guide.starterPrompt}
                    </pre>
                  </div>
                )}
              </div>

              {/* Optional: Local Spec Sync CLI (proto-sync.mjs) for Dev / QA */}
              {isDevOrQa && (
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Download className="h-4 w-4 text-[#475569]" />
                      <span className="text-xs font-bold text-[#0f172a]">
                        本地规格同步脚本（proto-sync.mjs）
                      </span>
                    </div>
                    <a
                      href={protoSyncDownloadUrl}
                      download="proto-sync.mjs"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#cbd5e1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0f172a] shadow-2xs transition hover:bg-[#f1f5f9]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载 proto-sync.mjs
                    </a>
                  </div>
                  <p className="text-[11px] text-[#64748b]">
                    在本地设置 SURIA_DEV_TOKEN 环境变量后运行命令，同步 PRD、接口契约与页面规格。
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0f172a] px-3 py-2 text-[11px] text-emerald-300 font-mono">
                    <code className="truncate">{protoSyncCliSnippet}</code>
                    <button
                      type="button"
                      onClick={() => void handleCopy('proto-sync-cli', protoSyncCliSnippet, 'CLI 同步命令')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/10 px-2.5 py-1 text-[11px] font-sans font-semibold text-white hover:bg-white/20"
                    >
                      {copiedKey === 'proto-sync-cli' ? <Check className="ui-check h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      复制命令
                    </button>
                  </div>
                </div>
              )}

              {/* Step 3: Role Workflow & Tools Reference */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#e2e8f0] bg-white p-4 space-y-2.5">
                  <div className="text-xs font-bold text-[#0f172a]">
                    第三步 · {guide.roleLabel}协作步骤与常用工具
                  </div>
                  <div className="space-y-2">
                    {guide.workflowSteps.map((st) => (
                      <div key={st.title} className="rounded-lg bg-[#f8fafc] p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#1e293b]">{st.title}</span>
                          {st.tool && (
                            <code className="rounded bg-white px-1.5 py-0.5 text-[10px] font-mono text-[#0284c7] border border-[#e2e8f0]">
                              {st.tool}
                            </code>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#64748b]">{st.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[#e2e8f0] bg-white p-4 space-y-2.5">
                  <div className="text-xs font-bold text-[#0f172a]">可用 MCP 工具速查</div>
                  <div className="space-y-2">
                    {guide.recommendedTools.map((tool) => (
                      <div key={tool.name} className="rounded-lg border border-[#f1f5f9] p-2">
                        <code className="font-mono text-[11px] font-semibold text-[#0f172a]">
                          {tool.name}
                        </code>
                        <div className="mt-0.5 text-[11px] text-[#64748b]">{tool.whenToUse}</div>
                      </div>
                    ))}
                  </div>
                  {guide.statusTransitionTips && (
                    <div className="rounded-lg bg-amber-50/80 border border-amber-200/70 px-3 py-2 text-[11px] text-amber-900">
                      {guide.statusTransitionTips}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
