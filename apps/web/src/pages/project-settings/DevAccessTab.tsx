import { ReadError } from '../../components/ui/ReadError';

import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';

import { copyText as writeClipboard } from '../../lib/clipboard';

import { useProjectDevTokens } from './useProjectDevTokens';

import { confirmMessage } from '../../components/ui/feedback';

import { useCallback, useEffect, useState } from 'react';

import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  Edit3,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';

import { type ProjectSummary } from '@persim/shared';

import {
  api,
  type DevTokenItem,
  type DevTokenTrack,
  type ProjectSpecItem,
  type SystemSettings,
} from '../../lib/api';

import { TRACK_META, ModalFrame } from "./shared";

import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';


function normalizePublicOrigin(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function DevAccessTab({
  project,
  systemSettings,
  onNotify,
  onNavigateToProfile,
}: {
  project: ProjectSummary;
  systemSettings?: SystemSettings;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onNavigateToProfile: () => void;
}) {
  const [repos, setRepos] = useState<ProjectSpecItem[]>([]);
  const { config } = useConfigAccess();
  const archived = useProjectReadonly();
  const canConfigure = config && !archived;
  // Revoking a credential is allowed even after the project is archived.
  const tokenAccess = useProjectDevTokens(project.id, config, canConfigure, onNotify);
  const { tokens, revealed: revealedToken } = tokenAccess;
  const [repoLoading, setRepoLoading] = useState(true);
  const [repoError, setRepoError] = useState('');

  // Add / Edit Repo modal
  const [repoModalOpen, setRepoModalOpen] = useState(false);
  const [editingRepo, setEditingRepo] = useState<ProjectSpecItem | null>(null);
  const [repoName, setRepoName] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [repoBranch, setRepoBranch] = useState('main');
  const [repoTrack, setRepoTrack] = useState<DevTokenTrack>('frontend');

  // Create Token modal
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [tokenLabel, setTokenLabel] = useState('');
  const [tokenTrack, setTokenTrack] = useState<DevTokenTrack>('fullstack');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadRepos = useCallback(async () => {
    setRepoLoading(true);
    try {
      setRepos(await api.listProjectSpecs(project.id, 'repository'));
      setRepoError('');
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : '读取代码仓库失败');
    } finally {
      setRepoLoading(false);
    }
  }, [project.id]);

  useEffect(() => { void loadRepos(); }, [loadRepos]);
  useEffect(() => { setCopiedKey(null); }, [revealedToken?.id]);

  const copyText = async (text: string, key: string, receiptId?: string) => {
    if (receiptId && !(await tokenAccess.verifyForCopy(receiptId))) return;
    if (await writeClipboard(text)) {
      setCopiedKey(key);
      onNotify('已复制到剪贴板', 'success');
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } else {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  const openAddRepo = () => {
    setEditingRepo(null);
    setRepoName('');
    setRepoUrl('');
    setRepoBranch('main');
    setRepoTrack('frontend');
    setRepoModalOpen(true);
  };

  const openEditRepo = (repo: ProjectSpecItem) => {
    setEditingRepo(repo);
    setRepoName(repo.label || '');
    setRepoUrl(String(repo.value?.url ?? ''));
    setRepoBranch(String(repo.value?.branch ?? 'main'));
    setRepoTrack((String(repo.value?.track ?? 'fullstack') as DevTokenTrack));
    setRepoModalOpen(true);
  };

  const handleSaveRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoName.trim() || !repoUrl.trim()) return;
    setSubmitting(true);
    try {
      const nextValue = {
        url: repoUrl.trim(),
        branch: repoBranch.trim() || 'main',
        track: repoTrack,
      };
      if (editingRepo) {
        const updated = await api.updateProjectSpec(project.id, editingRepo.id, {
          label: repoName.trim(),
          value: nextValue,
        });
        setRepos((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        onNotify(`已更新代码仓库「${updated.label}」`, 'success');
      } else {
        const created = await api.createProjectSpec(project.id, {
          kind: 'repository',
          key: `repo_${Date.now().toString(36)}`,
          label: repoName.trim(),
          value: nextValue,
        });
        setRepos((prev) => [created, ...prev]);
        onNotify(`已关联代码仓库「${created.label}」`, 'success');
      }
      setRepoModalOpen(false);
      setEditingRepo(null);
      setRepoName('');
      setRepoUrl('');
      setRepoBranch('main');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : editingRepo ? '更新仓库失败' : '添加仓库失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRepo = async (repo: ProjectSpecItem) => {
    if (!(await confirmMessage(`确定移除代码仓库「${repo.label}」吗？`))) return;
    try {
      await api.deleteProjectSpec(project.id, repo.id);
      setRepos((prev) => prev.filter((r) => r.id !== repo.id));
      onNotify('已移除代码仓库', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除失败', 'error');
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenLabel.trim()) return;
    if (await tokenAccess.issue({ label: tokenLabel.trim(), track: tokenTrack })) {
      setTokenModalOpen(false);
      setTokenLabel('');
    }
  };

  const handleRevokeToken = async (token: DevTokenItem) => {
    const confirmed = await confirmMessage(`撤销令牌「${token.label}」？使用该令牌的 Agent 和 CLI 将立即失去访问权限。`, {
      confirmLabel: '撤销令牌', danger: true,
    });
    if (confirmed) await tokenAccess.revoke(token);
  };

  const workbenchOrigin = (
    systemSettings?.workbenchUrl?.trim() ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4200')
  ).replace(/\/+$/, '');
  const devOrigin = normalizePublicOrigin(project.publicDomain);
  const devHost = devOrigin ?? 'https://<请先绑定评审站域名>';
  const tokenPlaceholder = revealedToken?.rawToken ?? '<DEV_TOKEN>';

  const curlSnippet = revealedToken
    ? `curl -sS -H "Authorization: Bearer ${revealedToken.rawToken}" \\\n  "${devHost}/api/dev/handoff"`
    : '';

  const devCurlQuickstart = `# 1) 拉取本项目已确认需求交付包（PRD + 原型 + 规范）
curl -sS -H "Authorization: Bearer ${tokenPlaceholder}" \\
  "${devHost}/api/dev/handoff"

# 2) 读取 / 发布 OpenAPI 接口契约
curl -sS -H "Authorization: Bearer ${tokenPlaceholder}" \\
  "${devHost}/api/dev/contracts"

# 3) 读取 / 上报跨端研发联调问题
curl -sS -H "Authorization: Bearer ${tokenPlaceholder}" \\
  "${devHost}/api/dev/issues"`;

  const protoSyncSnippet = `# 下载 proto-sync.mjs 到本地仓库根目录后执行：
node proto-sync.mjs --origin "${devHost}" --token "${tokenPlaceholder}"`;

  const devMcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        [`suria-dev-${project.slug || 'project'}`]: {
          url: `${devHost}/dev-mcp`,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`,
          },
        },
      },
    },
    null,
    2
  );

  const pmWorkbenchMcpSnippet = `# 1) 下载工作台本地连接器（macOS / Node.js 20+）
curl -fsSL "${workbenchOrigin}/api/workbench/mcp-connector.mjs" -o shishi-mcp.mjs

# 2) 发起 5 分钟短码配对（在工作台「连接 Agent」弹窗输入短码批准）
node ./shishi-mcp.mjs pair --origin "${workbenchOrigin}" --name "我的开发机"

# 3) 注册本地 stdio MCP（Codex 示例；Cursor / Claude Code 可在 mcp.json 中配置 command/args）
codex mcp add shishi-workbench -- node "$PWD/shishi-mcp.mjs" serve --origin "${workbenchOrigin}"`;

  return (
    <div className="space-y-6">
      {/* Dual-Domain Isolation Notice Banner */}
      {devOrigin ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-emerald-900">
                双域隔离已生效 · 研发 AI 仅通过评审站域名接入
              </div>
              <p className="text-[11px] text-emerald-800/90 leading-relaxed">
                下方所有发给研发团队的 API（<code className="font-mono">/api/dev/handoff</code>、
                <code className="font-mono">/api/dev/contracts</code>、<code className="font-mono">/api/dev/issues</code>）与{' '}
                <code className="font-mono">/dev-mcp</code> 指令均自动使用{' '}
                <strong className="font-mono">{devOrigin}</strong>，绝不向研发暴露工作台域名。
              </p>
            </div>
          </div>
          <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-white border border-emerald-200 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-800">
            <Globe className="w-3.5 h-3.5 text-emerald-600" />
            {devOrigin}
          </span>
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-xs font-bold text-amber-900">
                尚未绑定评审站域名，研发 AI 接入指令暂未生成真实域名
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                为防止工作台地址暴露给研发团队，请先前往「项目配置 → 项目与域名」绑定本项目的评审站域名（如{' '}
                <code className="font-mono">https://review.example.com</code>）。绑定后，研发侧 API 与{' '}
                <code className="font-mono">/dev-mcp</code> 接入指令将自动切换至该隔离域名。
              </p>
            </div>
          </div>
          <Button variant="warning" className="shrink-0" onClick={onNavigateToProfile}>
            <span>前往绑定域名</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      {/* Revealed Token One-Time Banner */}
      {revealedToken && (
        <div className="rounded-2xl border-2 border-brand bg-brand-soft p-4 sm:p-5 space-y-3 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-brand shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-[#9A3412]">
                  请立即保存开发令牌「{revealedToken.label}」——此明文仅展示一次！
                </div>
                <p className="text-xs text-brand-ink mt-0.5">
                  关闭此提示后将无法再次查看完整令牌，若遗失请撤销并重新生成。
                </p>
              </div>
            </div>
            <Button variant="soft" icon={X} iconOnly aria-label="关闭" onClick={tokenAccess.dismiss} />
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-white border border-brand-border px-3 py-2">
            <code className="flex-1 font-mono text-xs text-stone-900 break-all select-all">
              {revealedToken.rawToken}
            </code>
            <Button
              variant="primary"
              className="shrink-0"
              onClick={() => void copyText(revealedToken.rawToken, 'raw-token', revealedToken?.id)}
            >
              {copiedKey === 'raw-token' ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'raw-token' ? '已复制' : '复制令牌'}</span>
            </Button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700 inline-flex items-center gap-1">
                <Terminal className="w-3.5 h-3.5 text-brand" />
                研发侧隔离域名快速验证（cURL → /api/dev/handoff）
              </span>
              <button
                type="button"
                onClick={() => void copyText(curlSnippet, 'curl-snippet', revealedToken?.id)}
                className="text-[11px] font-semibold text-brand-ink hover:underline"
              >
                {copiedKey === 'curl-snippet' ? '已复制命令' : '复制 cURL'}
              </button>
            </div>
            <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {curlSnippet}
            </pre>
          </div>
        </div>
      )}

      {/* Section 0A: Isolated Dev AI Access Snippets (for Developers — uses project.publicDomain ONLY) */}
      <div className="rounded-2xl border border-line bg-white p-5 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Terminal className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-stone-900">研发 AI 接入指令（隔离域名 · 发给研发团队）</h2>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                仅限评审站域名
              </span>
            </div>
            <p className="text-xs text-stone-500">
              研发工程师在 Cursor / Claude Code / Codex 中配置以下隔离端点与 Dev Token，即可拉取本项目交付包、同步接口契约并上报联调问题，完全不接触产品工作台。
            </p>
          </div>
        </div>

        {/* Endpoint Summary Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[
            { method: 'GET', path: '/api/dev/handoff', desc: '拉取已确认的需求交付包、PRD 与原型规范' },
            { method: 'GET / POST', path: '/api/dev/contracts', desc: '读取或发布本项目 OpenAPI 接口契约' },
            { method: 'GET / POST', path: '/api/dev/issues', desc: '前后端联调问题上报与状态同步' },
            { method: 'MCP', path: '/dev-mcp', desc: '研发侧受限 MCP 服务端点（按项目与赛道隔离）' },
          ].map((ep) => {
            const fullUrl = `${devHost}${ep.path}`;
            return (
              <div
                key={ep.path}
                className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-line text-brand-ink">
                      {ep.method}
                    </span>
                    <span className="text-[11px] font-medium text-stone-700 truncate">{ep.desc}</span>
                  </div>
                  <div className="font-mono text-[11px] text-stone-800 truncate" title={fullUrl}>
                    {fullUrl}
                  </div>
                </div>
                <Button aria-label="复制端点地址"
                  variant="ghost"
                  className="shrink-0"
                  onClick={() => void copyText(fullUrl, `ep-${ep.path}`)}
                  title="复制端点地址"
                >
                  {copiedKey === `ep-${ep.path}` ? (
                    <Check className="ui-check w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </Button>
              </div>
            );
          })}
        </div>

        {/* Copyable MCP & cURL Snippets */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">
                研发侧 MCP 配置（<code className="font-mono">/dev-mcp</code>）
              </span>
              <button
                type="button"
                onClick={() => void copyText(devMcpConfigSnippet, 'dev-mcp-json', revealedToken?.id)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
              >
                {copiedKey === 'dev-mcp-json' ? <Check className="ui-check w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'dev-mcp-json' ? '已复制' : '复制 MCP JSON'}</span>
              </button>
            </div>
            <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {devMcpConfigSnippet}
            </pre>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">
                研发侧 REST API 调用示例（cURL）
              </span>
              <button
                type="button"
                onClick={() => void copyText(devCurlQuickstart, 'dev-curl-all', revealedToken?.id)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
              >
                {copiedKey === 'dev-curl-all' ? <Check className="ui-check w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'dev-curl-all' ? '已复制' : '复制 cURL 示例'}</span>
              </button>
            </div>
            <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {devCurlQuickstart}
            </pre>
          </div>
        </div>

        {/* One-Click proto-sync.mjs Download + CLI Snippet */}
        <div className="pt-3 border-t border-line/80 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-stone-800">
                本地规格与原型同步脚本（<code className="font-mono text-brand-ink">proto-sync.mjs</code>）
              </div>
              <p className="text-[11px] text-stone-500">
                零依赖 Node.js CLI，一键拉取已确认的 PRD、原型 HTML、OpenAPI 契约与样式包到本地目录。
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={api.protoSyncScriptUrl(project.id)}
                download="proto-sync.mjs"
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-3.5 py-1.5 text-xs font-semibold shadow-2xs transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载 proto-sync.mjs</span>
              </a>
              <Button onClick={() => void copyText(protoSyncSnippet, 'proto-sync-cli', revealedToken?.id)}>
                {copiedKey === 'proto-sync-cli' ? (
                  <Check className="ui-check w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'proto-sync-cli' ? '已复制命令' : '复制 CLI 命令'}</span>
              </Button>
            </div>
          </div>
          <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
            {protoSyncSnippet}
          </pre>
        </div>
      </div>

      {/* Section 0B: PM's Own Product AI (Workbench MCP ONLY — Clearly Separated) */}
      <div className="rounded-2xl border border-brand-border bg-canvas p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-stone-900">我的产品 AI（仅工作台侧 MCP）</h2>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border">
                仅限产品经理自用 · 勿发给研发
              </span>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed">
              供产品经理本人的 AI 助手（Claude Desktop / Cursor / Antigravity）直连柿柿 AI 工作台，自动拉取协作工单接力指令、编写 PRD 草稿、生成高保真原型并处理 原型画布打点评论。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="primary"
              onClick={() => window.dispatchEvent(new CustomEvent('suria:open-connect-agent'))}
            >
              <span>打开连接 Agent</span>
            </Button>
            <Button
              variant="soft"
              onClick={() => void copyText(pmWorkbenchMcpSnippet, 'pm-workbench-mcp')}
            >
              {copiedKey === 'pm-workbench-mcp' ? <Check className="ui-check w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'pm-workbench-mcp' ? '已复制配对命令' : '复制配对命令'}</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-stone-500">工作台 MCP 端点：</span>
          <code className="font-mono text-xs font-semibold text-[#9A3412] bg-white border border-brand-border px-2.5 py-1 rounded-lg select-all">
            {workbenchOrigin}/mcp
          </code>
          <button
            type="button"
            onClick={() => void copyText(`${workbenchOrigin}/mcp`, 'pm-mcp-url')}
            className="text-[11px] font-semibold text-brand-ink hover:underline"
          >
            {copiedKey === 'pm-mcp-url' ? '已复制地址' : '仅复制地址'}
          </button>
        </div>

        <pre className="rounded-xl bg-stone-900 text-stone-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
          {pmWorkbenchMcpSnippet}
        </pre>
      </div>

      {/* Section 1: Multi-Repo Links */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-brand" />
              <span>关联代码仓库</span>
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              绑定项目对应的前端、后端、小程序或移动端 Git 仓库，供研发协同与 AI Agent 自动定位代码库。
            </p>
          </div>
          {canConfigure && <Button onClick={openAddRepo}>
            <Plus className="w-3.5 h-3.5 text-brand" />
            <span>添加代码仓库</span>
          </Button>}
        </div>

        {repoError ? <ReadError message={repoError} retry={() => void loadRepos()} /> : repoLoading ? (
          <div className="rounded-2xl border border-line bg-white p-8 text-center text-xs text-stone-400">
            正在加载代码仓库...
          </div>
        ) : repos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center text-xs text-stone-400">
            暂未关联代码仓库。{canConfigure && '点击「添加代码仓库」绑定 Git 地址。'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {repos.map((r) => {
              const url = String(r.value?.url ?? '');
              const branch = String(r.value?.branch ?? 'main');
              const track = (String(r.value?.track ?? 'fullstack') as DevTokenTrack);
              const tMeta = TRACK_META[track] ?? TRACK_META.fullstack;
              return (
                <div
                  key={r.id}
                  className="rounded-2xl border border-line bg-white p-4 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-stone-900">{r.label}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${tMeta.cls}`}>
                        {tMeta.label}
                      </span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-canvas border border-line text-stone-600">
                        {branch}
                      </span>
                    </div>
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="block font-mono text-[11px] text-brand hover:underline truncate"
                      >
                        {url}
                      </a>
                    )}
                  </div>
                  {canConfigure && <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={Edit3}
                      iconOnly
                      onClick={() => openEditRepo(r)}
                      title="编辑代码仓库"
                    />
                    <Button
                      variant="danger"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDeleteRepo(r)}
                      title="移除代码仓库"
                    />
                  </div>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Dev Tokens */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-brand" />
              <span>开发接入令牌（Dev Tokens）</span>
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              为 Cursor / Claude Code / MCP / CI 流水线颁发按研发赛道隔离的访问令牌，支持随时撤销。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" icon={RefreshCw} onClick={() => void tokenAccess.refresh()}>刷新令牌</Button>
            {canConfigure && tokenAccess.canSign && <Button variant="primary" icon={Plus} disabled={tokenAccess.loading || Boolean(tokenAccess.error || tokenAccess.busy)} onClick={() => setTokenModalOpen(true)}>
              <span>生成开发令牌</span>
            </Button>}
          </div>
        </div>

        {tokenAccess.error ? <ReadError message={tokenAccess.error} retry={() => void tokenAccess.refresh()} /> : tokenAccess.loading ? (
          <div className="rounded-2xl border border-line bg-white p-8 text-center text-xs text-stone-400">
            正在加载开发令牌...
          </div>
        ) : tokens.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center text-xs text-stone-400">
            暂无开发接入令牌。{canConfigure && tokenAccess.canSign && '点击「生成开发令牌」创建。'}
          </div>
        ) : (
          <div className="rounded-2xl border border-line bg-white overflow-hidden divide-y divide-line/70">
            {tokens.map((t) => {
              const tMeta = TRACK_META[t.track] ?? TRACK_META.fullstack;
              const isRevoked = Boolean(t.revokedAt);
              return (
                <div key={t.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-stone-900">{t.label}</span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${tMeta.cls}`}>
                        {tMeta.label}
                      </span>
                      {isRevoked ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">
                          已撤销
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                          生效中
                        </span>
                      )}
                      {!isRevoked && t.issuerUnknown && (
                        <span
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700"
                          title="这个令牌签发于 v2.18 之前，没有记录是谁签发的。它仍能读写需求和页面，但已不能修改界面库和端配色。确认不再使用就撤销；仍需使用请撤销后重新签发。"
                        >
                          签发人未知 · 建议重签
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                      <code className="font-mono text-stone-700 bg-canvas px-1.5 py-0.5 rounded border border-line">
                        {t.tokenPrefix}••••••••
                      </code>
                      <span>创建于 {formatTimestamp(t.createdAt, '—')}</span>
                      {t.lastUsedAt && <span>最近使用 {formatTimestamp(t.lastUsedAt, '—')}</span>}
                    </div>
                  </div>

                  {config && tokenAccess.canSign && !isRevoked && (
                    <Button
                      variant="danger"
                      size="xs"
                      className="shrink-0"
                      disabled={Boolean(tokenAccess.busy)}
                      loading={tokenAccess.busy === t.id}
                      onClick={() => void handleRevokeToken(t)}
                    >
                      撤销
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Repo Modal */}
      {canConfigure && repoModalOpen && (
        <ModalFrame
          title={editingRepo ? '编辑关联代码仓库' : '添加关联代码仓库'}
          onClose={() => {
            setRepoModalOpen(false);
            setEditingRepo(null);
          }}
        >
          <form onSubmit={handleSaveRepo} className="space-y-4">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">仓库名称 *</label>
              <input
                type="text"
                required
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="例如：my-app-web"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">Git 仓库地址 *</label>
              <input
                type="url"
                required
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/org/repo"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">默认分支</label>
                <input
                  type="text"
                  value={repoBranch}
                  onChange={(e) => setRepoBranch(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">所属赛道</label>
                <select
                  value={repoTrack}
                  onChange={(e) => setRepoTrack(e.target.value as DevTokenTrack)}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                >
                  <option value="frontend">前端</option>
                  <option value="backend">后端</option>
                  <option value="fullstack">全栈</option>
                  <option value="product">产品</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={() => setRepoModalOpen(false)}>
                取消
              </Button>
              <Button variant="primary" loading={submitting} type="submit" disabled={submitting}>
                <span>保存仓库</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Create Dev Token Modal */}
      {canConfigure && tokenAccess.canSign && tokenModalOpen && (
        <ModalFrame title="生成开发接入令牌" onClose={() => setTokenModalOpen(false)}>
          <form onSubmit={handleCreateToken} className="space-y-4">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">令牌名称 *</label>
              <input
                type="text"
                required
                value={tokenLabel}
                onChange={(e) => setTokenLabel(e.target.value)}
                placeholder="例如：Cursor 前端 Agent 令牌"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-stone-700">授权赛道（Track）</label>
              <select
                value={tokenTrack}
                onChange={(e) => setTokenTrack(e.target.value as DevTokenTrack)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
              >
                <option value="frontend">frontend（前端）</option>
                <option value="backend">backend（后端）</option>
                <option value="fullstack">fullstack（全栈）</option>
                <option value="product">product（产品）</option>
              </select>
            </div>

            <div className="rounded-xl bg-canvas border border-line p-3 flex items-start gap-2 text-[11px] text-stone-600">
              <Shield className="w-4 h-4 text-brand shrink-0 mt-0.5" />
              <span>生成后将仅展示一次完整明文令牌，服务端仅保存哈希值。</span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={() => setTokenModalOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                icon={RefreshCw}
                loading={tokenAccess.busy === 'issue'}
                type="submit"
                disabled={Boolean(tokenAccess.busy) || tokenAccess.loading || Boolean(tokenAccess.error)}
              >
                <span>立即生成</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}

// ============================================================================
// Shared Warm Modal Frame
// ============================================================================
