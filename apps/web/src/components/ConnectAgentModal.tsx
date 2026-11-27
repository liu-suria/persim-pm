import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Laptop,
  Loader2,
  ShieldCheck,
  Terminal,
  Unplug,
  X,
  XCircle,
} from 'lucide-react';
import { confirmMessage } from './ui/feedback';
import { Button } from './ui/Button';

interface PairingInspectResult {
  pairId: string;
  reviewToken: string;
  requestedAt: string;
  ipSummary: string | null;
  clientName: string;
  expiresAt: string;
  username: string;
  displayName: string;
  role: string;
  scopeMode: 'all' | 'selected';
  projects: Array<{ id: string; name: string; slug: string }>;
}

interface DeviceCredentialItem {
  keyId: string;
  name: string;
  displayPrefix: string;
  source: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const ROLE_LABELS: Record<string, string> = {
  admin: '管理员',
  pm: '产品经理',
  designer: '设计师',
  dev: '研发',
  reviewer: '评审员',
};

function translatePairingError(code?: string, status?: number): string {
  switch (code) {
    case 'invalid_or_expired_code':
      return '短码无效或已超过 5 分钟有效期，请在终端重新运行配对命令。';
    case 'already_decided':
      return '该配对申请已处理过，请勿重复提交；如需重新连接请发起新配对。';
    case 'lookup_again':
      return '核对信息已过期，请重新点击「查看申请」后再确认。';
    case 'pairing_role_required':
      return '仅工作台管理员或产品经理可以配对设备。';
    case 'slow_down':
      return '尝试次数过多，请稍后再试。';
    case 'invalid_action':
      return '无效的操作类型。';
    default:
      if (status === 401) return '请先登录工作台后再进行设备配对。';
      return code || `请求失败 (${status ?? 'unknown'})`;
  }
}

function formatTime(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function ConnectAgentModal({
  open,
  workbenchOrigin,
  currentUserId,
  onClose,
  onNotify,
}: {
  open: boolean;
  workbenchOrigin: string;
  currentUserId?: string | null;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [userCode, setUserCode] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [deciding, setDeciding] = useState<'approve' | 'deny' | null>(null);
  const [inspected, setInspected] = useState<PairingInspectResult | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [resultBanner, setResultBanner] = useState<{ kind: 'approved' | 'denied'; clientName: string } | null>(null);

  const [credentials, setCredentials] = useState<DeviceCredentialItem[]>([]);
  const [loadingCreds, setLoadingCreds] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = (
    workbenchOrigin ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://pm.example.com')
  ).replace(/\/+$/, '');

  const loadCredentials = useCallback(async () => {
    setLoadingCreds(true);
    try {
      const res = await fetch('/api/device/credentials', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as { credentials?: DeviceCredentialItem[] };
      setCredentials(Array.isArray(data.credentials) ? data.credentials : []);
    } finally {
      setLoadingCreds(false);
    }
  }, []);

  // Reset transient inspect state on open/close or user switch
  useEffect(() => {
    setInspected(null);
    setErrorText(null);
    setResultBanner(null);
    if (open) {
      void loadCredentials();
    } else {
      setUserCode('');
    }
  }, [open, currentUserId, loadCredentials]);

  const handleCopy = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.(`已复制${label}`, 'success');
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      onNotify?.('复制失败，请手动选中复制', 'error');
    }
  };

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = userCode.trim();
    if (!trimmed || inspecting) return;
    setInspecting(true);
    setErrorText(null);
    setResultBanner(null);
    setInspected(null);
    try {
      const res = await fetch('/api/device/authorize', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'inspect', user_code: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<PairingInspectResult> & { error?: string };
      if (!res.ok) {
        setErrorText(translatePairingError(data.error, res.status));
        return;
      }
      setInspected(data as PairingInspectResult);
    } catch {
      setErrorText('网络异常，无法核对短码，请稍后重试。');
    } finally {
      setInspecting(false);
    }
  };

  const handleDecide = async (action: 'approve' | 'deny') => {
    if (!inspected || deciding) return;
    setDeciding(action);
    setErrorText(null);
    try {
      const res = await fetch('/api/device/authorize', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          user_code: userCode.trim(),
          pairId: inspected.pairId,
          reviewToken: inspected.reviewToken,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
      if (!res.ok) {
        setErrorText(translatePairingError(data.error, res.status));
        if (data.error === 'lookup_again' || data.error === 'already_decided' || res.status === 401 || res.status === 403) {
          setInspected(null);
        }
        return;
      }
      const clientName = inspected.clientName;
      setInspected(null);
      setUserCode('');
      setResultBanner({ kind: action === 'approve' ? 'approved' : 'denied', clientName });
      onNotify?.(
        action === 'approve' ? `已允许设备「${clientName}」连接` : `已拒绝设备「${clientName}」的连接申请`,
        action === 'approve' ? 'success' : 'info'
      );
      // Connector exchanges shortly after approval; refresh list after a brief moment
      if (action === 'approve') {
        window.setTimeout(() => void loadCredentials(), 2500);
        window.setTimeout(() => void loadCredentials(), 6000);
      }
    } catch {
      setErrorText('提交决定失败，请检查网络后重试。');
    } finally {
      setDeciding(null);
    }
  };

  const handleRevoke = async (cred: DeviceCredentialItem) => {
    if (!(await confirmMessage(`确定断开设备「${cred.name}」吗？断开后该设备的 MCP 连接将立即失效。`))) {
      return;
    }
    setRevokingId(cred.keyId);
    try {
      const res = await fetch(`/api/device/credentials/${encodeURIComponent(cred.keyId)}/revoke`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        throw new Error('断开设备失败');
      }
      setCredentials((prev) =>
        prev.map((item) =>
          item.keyId === cred.keyId ? { ...item, revokedAt: new Date().toISOString() } : item
        )
      );
      onNotify?.(`已断开设备「${cred.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '断开设备失败', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  if (!open) return null;

  const downloadAndPairCmd = `# 1) 下载本地连接器（macOS / Node.js 20+）
curl -fsSL "${origin}/api/workbench/mcp-connector.mjs" -o shishi-mcp.mjs

# 2) 发起短码配对，并在上方输入终端显示的 8 位短码
node ./shishi-mcp.mjs pair --origin "${origin}" --name "我的开发机"`;

  const codexAddCmd = `codex mcp add shishi-workbench -- node "$PWD/shishi-mcp.mjs" serve --origin "${origin}"`;

  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        'shishi-workbench': {
          command: 'node',
          args: ['/绝对路径/shishi-mcp.mjs', 'serve', '--origin', origin],
        },
      },
    },
    null,
    2
  );

  const activeCount = credentials.filter((c) => !c.revokedAt).length;

  return (
    <div
      className="ui-overlay ui-overlay-solo fixed inset-0 z-50 flex items-center justify-center bg-stone-900/45 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-line/80 bg-canvas px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-brand-ink text-white flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-stone-900">连接 Agent（工作台 MCP 设备配对）</h2>
              <p className="text-[11px] text-stone-500 truncate">
                输入本地连接器生成的 8 位短码批准设备，凭据直接存入系统钥匙串，不暴露明文 Key
              </p>
            </div>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Section 1: Pair a device by short code */}
          <div className="rounded-2xl border border-brand-border bg-brand-soft/35 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-brand" />
              <span className="text-xs font-bold text-stone-900">输入 8 位配对短码</span>
              <span className="text-[10px] font-medium text-stone-500">5 分钟内有效</span>
            </div>

            <form onSubmit={handleInspect} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={userCode}
                onChange={(e) => {
                  setUserCode(e.target.value.toUpperCase());
                  setInspected(null);
                  setErrorText(null);
                  setResultBanner(null);
                }}
                placeholder="例如：K7FM-2QPX"
                maxLength={12}
                className="flex-1 rounded-xl border border-line bg-white px-3.5 py-2 font-mono text-sm tracking-widest text-stone-900 uppercase placeholder:tracking-normal placeholder:text-stone-400 focus:border-brand focus:outline-none"
              />
              <Button variant="primary" type="submit" disabled={!userCode.trim() || inspecting} loading={inspecting}>
                <span>查看申请</span>
              </Button>
            </form>

            {errorText && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-start gap-2">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorText}</span>
              </div>
            )}

            {resultBanner && (
              <div
                className={`rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2 ${
                  resultBanner.kind === 'approved'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-stone-200 bg-stone-50 text-stone-700'
                }`}
              >
                {resultBanner.kind === 'approved' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-stone-500" />
                )}
                <span>
                  {resultBanner.kind === 'approved'
                    ? `已允许「${resultBanner.clientName}」连接。本地连接器将在几秒内自动领取凭据并写入系统钥匙串。`
                    : `已拒绝「${resultBanner.clientName}」的连接请求。`}
                </span>
              </div>
            )}

            {inspected && (
              <div className="rounded-xl border border-brand-border bg-white p-4 space-y-3 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-stone-400">申请设备</div>
                    <div className="text-sm font-bold text-stone-900 mt-0.5">{inspected.clientName}</div>
                  </div>
                  <span className="text-[11px] text-stone-500">
                    截止 {formatTime(inspected.expiresAt)}
                  </span>
                </div>

                <p className="text-xs text-stone-600">
                  申请时间 {formatTime(inspected.requestedAt)} · 来源网段 {inspected.ipSummary ?? '未记录'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl bg-canvas p-3 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold text-stone-400">即将授权的工作台账号</div>
                    <div className="mt-0.5 font-semibold text-stone-900">
                      {inspected.displayName || inspected.username}{' '}
                      <span className="font-mono font-normal text-stone-500">(@{inspected.username})</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-stone-500">
                      角色：{ROLE_LABELS[inspected.role] ?? inspected.role}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] font-semibold text-stone-400">可操作项目范围</div>
                    {inspected.scopeMode === 'all' ? (
                      <div className="mt-0.5 font-semibold text-emerald-700">
                        全部项目（全局工作台权限）
                      </div>
                    ) : inspected.projects.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {inspected.projects.map((p) => (
                          <span
                            key={p.id}
                            className="inline-flex rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] font-medium text-stone-700"
                          >
                            {p.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-0.5 text-amber-700">当前账号暂未分配可访问项目</div>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    此授权包含上述项目的写入与工单验收权限。请仅批准您本人刚刚在终端发起的连接。
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    variant="secondary"
                    disabled={deciding !== null}
                    loading={deciding === 'deny'}
                    onClick={() => void handleDecide('deny')}
                  >
                    <span>拒绝</span>
                  </Button>
                  <Button
                    variant="primary"
                    disabled={deciding !== null}
                    loading={deciding === 'approve'}
                    onClick={() => void handleDecide('approve')}
                  >
                    <span>允许连接</span>
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Quick Connector Setup */}
          <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-brand" />
                <span className="text-xs font-bold text-stone-900">本地连接器快速配对（macOS / Node.js 20+）</span>
              </div>
              <a
                href="/api/workbench/mcp-connector.mjs"
                download="shishi-mcp.mjs"
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-canvas hover:bg-brand-soft hover:border-brand-border hover:text-brand-ink px-2.5 py-1 text-[11px] font-semibold text-stone-700 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载 shishi-mcp.mjs</span>
              </a>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-stone-500">第 1 步：下载并发起短码配对</span>
                <button
                  type="button"
                  onClick={() => void handleCopy('pair-cmd', downloadAndPairCmd, '配对命令')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
                >
                  {copiedKey === 'pair-cmd' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'pair-cmd' ? '已复制' : '复制命令'}</span>
                </button>
              </div>
              <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                {downloadAndPairCmd}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-stone-500">
                  第 2 步：注册到客户端（Codex CLI 或 Cursor / Claude Code / Antigravity `mcp.json`）
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void handleCopy('codex-cmd', codexAddCmd, 'Codex 注册命令')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
                  >
                    {copiedKey === 'codex-cmd' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'codex-cmd' ? '已复制 Codex' : '复制 Codex 命令'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy('mcp-json', mcpJsonSnippet, 'MCP JSON 配置')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
                  >
                    {copiedKey === 'mcp-json' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'mcp-json' ? '已复制 JSON' : '复制 MCP JSON'}</span>
                  </button>
                </div>
              </div>
              <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                {mcpJsonSnippet}
              </pre>
            </div>
          </div>

          {/* Section 3: Paired Devices List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Laptop className="w-4 h-4 text-stone-500" />
                <span className="text-xs font-bold text-stone-900">
                  已连接设备（{activeCount} 台生效中）
                </span>
              </div>
              <button
                type="button"
                onClick={() => void loadCredentials()}
                className="text-[11px] font-semibold text-stone-500 hover:text-brand-ink transition"
              >
                刷新列表
              </button>
            </div>

            {loadingCreds && credentials.length === 0 ? (
              <div className="rounded-xl border border-line bg-canvas/50 p-6 text-center text-xs text-stone-400">
                <Loader2 className="w-4 h-4 animate-spin mx-auto mb-1.5 text-brand" />
                正在加载设备列表...
              </div>
            ) : credentials.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-canvas/30 p-6 text-center text-xs text-stone-400">
                当前账号还没有已配对的 MCP 设备
              </div>
            ) : (
              <div className="rounded-xl border border-line bg-white divide-y divide-line/70 overflow-hidden">
                {credentials.map((cred) => {
                  const isRevoked = Boolean(cred.revokedAt);
                  return (
                    <div
                      key={cred.keyId}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-stone-900 truncate">
                            {cred.name}
                          </span>
                          {isRevoked ? (
                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
                              已断开
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              生效中
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-stone-500">
                          <code className="font-mono text-stone-600 bg-canvas px-1.5 py-0.5 rounded border border-line">
                            {cred.displayPrefix}••••
                          </code>
                          <span>配对于 {formatTime(cred.createdAt)}</span>
                          {cred.lastUsedAt && <span>最近调用 {formatTime(cred.lastUsedAt)}</span>}
                        </div>
                      </div>

                      {!isRevoked && (
                        <Button
                          variant="danger"
                          size="xs"
                          disabled={revokingId === cred.keyId}
                          loading={revokingId === cred.keyId}
                          onClick={() => void handleRevoke(cred)}
                        >
                          <Unplug className="w-3 h-3" />
                          <span>断开设备</span>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
