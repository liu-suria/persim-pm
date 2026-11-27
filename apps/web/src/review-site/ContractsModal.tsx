import { useEscapeKey } from '../hooks/useEscapeKey';
import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  Globe,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatReviewDate } from './statusConfig';
import type {
  ReviewApiDocLink,
  ReviewContract,
  ReviewContractOperation,
  ReviewRequirement,
} from './types';

interface ContractsModalProps {
  open: boolean;
  onClose: () => void;
  projectId?: string;
  contracts: ReviewContract[];
  apiDocs?: ReviewApiDocLink[];
  requirements?: ReviewRequirement[];
  onContractAcked?: (contractId: string, acks: ReviewContract['acks']) => void;
  onNotify?: (msg: string) => void;
}

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  POST: 'bg-sky-50 text-sky-700 border-sky-200',
  PUT: 'bg-amber-50 text-amber-700 border-amber-200',
  PATCH: 'bg-orange-50 text-orange-700 border-orange-200',
  DELETE: 'bg-red-50 text-red-700 border-red-200',
};

function parseOperations(contract: ReviewContract): ReviewContractOperation[] {
  if (Array.isArray(contract.pathsSummary) && contract.pathsSummary.length > 0) {
    return contract.pathsSummary.map(op => ({
      method: String(op.method ?? 'GET').toUpperCase(),
      path: String(op.path ?? '/'),
      summary: op.summary ? String(op.summary) : undefined,
    }));
  }

  if (contract.pathsSummaryJson) {
    try {
      const parsed = JSON.parse(contract.pathsSummaryJson) as Array<{
        method?: string;
        path?: string;
        summary?: string;
      }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(op => ({
          method: String(op.method ?? 'GET').toUpperCase(),
          path: String(op.path ?? '/'),
          summary: op.summary ? String(op.summary) : undefined,
        }));
      }
    } catch {
      // ignore invalid JSON
    }
  }

  return [];
}

function matchesSearch(query: string, values: Array<string | undefined | null>): boolean {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return true;
  const hay = values.filter(Boolean).join(' ').toLowerCase();
  return terms.every(t => hay.includes(t));
}

export function ContractsModal({
  open,
  onClose,
  projectId,
  contracts,
  apiDocs = [],
  requirements = [],
  onContractAcked,
  onNotify,
}: ContractsModalProps) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'ops' | 'raw'>('ops');
  const [copiedId, setCopiedId] = useState<string>('');
  const [ackingId, setAckingId] = useState<string>('');

  const reqById = useMemo(() => {
    const map = new Map<string, ReviewRequirement>();
    for (const r of requirements) map.set(r.id, r);
    return map;
  }, [requirements]);

  const filteredApiDocs = useMemo(
    () => apiDocs.filter(doc => matchesSearch(search, [doc.type, doc.url, doc.note])),
    [apiDocs, search]
  );

  const filteredContracts = useMemo(
    () =>
      contracts.filter(c => {
        const req = c.requirementId ? reqById.get(c.requirementId) : undefined;
        const ops = parseOperations(c);
        return matchesSearch(search, [
          c.title,
          c.version,
          c.format,
          req?.code,
          req?.title,
          ...ops.flatMap(op => [op.method, op.path, op.summary]),
        ]);
      }),
    [contracts, reqById, search]
  );

  useEffect(() => {
    if (!open) return;
    if (
      filteredContracts.length > 0 &&
      !filteredContracts.some(c => c.id === selectedId)
    ) {
      setSelectedId(filteredContracts[0].id);
    }
  }, [open, filteredContracts, selectedId]);

  useEscapeKey(onClose, open);

  const activeContract = useMemo(
    () =>
      filteredContracts.find(c => c.id === selectedId) ??
      filteredContracts[0] ??
      null,
    [filteredContracts, selectedId]
  );

  const operations = useMemo(
    () => (activeContract ? parseOperations(activeContract) : []),
    [activeContract]
  );

  const handleDownload = (contract: ReviewContract) => {
    const ext = (contract.format || 'yaml').toLowerCase() === 'json' ? 'json' : 'yaml';
    const mime = ext === 'json' ? 'application/json;charset=utf-8' : 'text/yaml;charset=utf-8';
    const content = contract.specText || '';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${contract.title.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')}-v${contract.version}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    onNotify?.(`已开始下载 ${contract.title}`);
  };

  const handleCopyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      onNotify?.(`已复制${label}`);
      window.setTimeout(() => setCopiedId(''), 1600);
    } catch {
      onNotify?.('复制失败，请手动选择复制');
    }
  };

  const handleAckContract = async (contract: ReviewContract) => {
    if (!projectId) return;
    setAckingId(contract.id);
    try {
      const updated = await api.ackReviewContract(projectId, contract.id, { expectedVersion: String(contract.version), specHash: contract.specHash });
      onContractAcked?.(contract.id, updated.acks);
      onNotify?.(`已确认消费契约「${contract.title}」v${contract.version}`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '确认消费失败');
    } finally {
      setAckingId('');
    }
  };

  if (!open) return null;

  const totalCount = contracts.length + apiDocs.length;
  const footerSummary =
    filteredContracts.length && filteredApiDocs.length
      ? `${filteredContracts.length} 份托管 OpenAPI 契约 · ${filteredApiDocs.length} 条外部接口文档`
      : filteredContracts.length
        ? `${filteredContracts.length} 份托管 OpenAPI 契约`
        : `${filteredApiDocs.length} 份外部接口文档`;

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-[#2b1d10]/35"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="接口文档"
        className="relative z-10 flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#e3dace] bg-[#fffdfa] text-[#26333d] shadow-[0_18px_48px_rgba(73,50,26,0.18)]"
      >
        {/* Header */}
        <header className="flex items-center justify-between border-b border-[#eee4da] bg-[#fffdfa] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-4 w-4 text-[var(--review-brand)]" />
            <h2 className="text-[16px] font-bold text-[#26333d]">接口文档与 OpenAPI 契约</h2>
            <span className="rounded-full bg-[#f5efe8] px-2 py-0.5 font-mono text-xs font-semibold text-[#8b6d4e]">
              {totalCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭接口文档"
            className="rounded-lg p-1 text-[#596671] transition hover:bg-[#f3ece4] hover:text-[#26333d]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Search Input */}
        <div className="border-b border-[#f2ece5] bg-white px-4 py-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#94a3b8]" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="搜索服务名、产品端名称（如运营后台、小程序）、接口路径或文档地址…"
              className="h-9 w-full rounded-md border border-[#dcd4ca] bg-white pl-9 pr-3 text-[13px] text-[#26333d] focus:border-[var(--review-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--review-brand)]/20"
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {filteredApiDocs.length === 0 && filteredContracts.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <FileCode className="h-10 w-10 text-[#cbd5e1]" />
              <p className="mt-3 text-sm font-semibold text-[#334155]">
                {search.trim() ? '没有匹配的接口文档或契约' : '尚无外部接口文档链接或托管 OpenAPI 契约'}
              </p>
              <p className="mt-1 text-xs text-[#64748b]">
                {search.trim() ? <><button className="underline" onClick={() => setSearch('')}>清空筛选</button></> : '暂无接口契约，请联系产品或后端团队维护 OpenAPI 契约文档。'}
              </p>
            </div>
          ) : (
            <div>
              {/* Section 1: External API Documentation Links (Knife4j / Swagger / Apifox / YApi) */}
              {filteredApiDocs.length > 0 && (
                <section>
                  <div className="flex items-center justify-between border-b border-[#f0e8df] bg-[#fbf7f2] px-4 py-2 text-[11.5px] font-bold tracking-wide text-[#8b6d4e]">
                    <span>外部接口文档链接（各产品端 Swagger / Knife4j / Apifox）</span>
                    <span className="font-mono">{filteredApiDocs.length} 条</span>
                  </div>
                  <div className="divide-y divide-[#eee7df] bg-white">
                    {filteredApiDocs.map((doc, index) => {
                      const copyKey = `doc-${doc.id || index}`;
                      const isLan = /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|127\.)/i.test(
                        doc.url
                      );
                      return (
                        <article
                          key={`${doc.type}:${doc.url}:${index}`}
                          className="flex flex-col gap-2 px-5 py-3.5 transition hover:bg-[#fffaf4] sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Globe className="h-4 w-4 shrink-0 text-[var(--review-brand)]" />
                              <h3 className="text-[14px] font-bold text-[#26333d]">{doc.type}</h3>
                              {isLan && (
                                <span className="rounded bg-[#fff4e8] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#b95400] ring-1 ring-inset ring-[#f3cfa8]">
                                  内网 / VPN 环境访问
                                </span>
                              )}
                              {doc.note && (
                                <span className="text-xs text-[#69757e]">· {doc.note}</span>
                              )}
                            </div>
                            <a
                              href={doc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1.5 break-all font-mono text-[12.5px] font-medium text-[#a55713] hover:underline"
                            >
                              <span>{doc.url}</span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            </a>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopyText(copyKey, doc.url, `${doc.type} 地址`)}
                              className="inline-flex items-center gap-1 rounded border border-[#e1cbb7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#69757e] transition hover:border-[var(--review-brand)] hover:text-[#a55713]"
                            >
                              {copiedId === copyKey ? (
                                <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>复制地址</span>
                            </button>
                            <a
                              href={doc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-review-300 bg-review-50 px-3 py-1.5 text-xs font-bold text-review-700 transition hover:bg-review-100"
                            >
                              <span>打开接口文档</span>
                              <span aria-hidden="true">↗</span>
                            </a>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Section 2: Hosted OpenAPI Contracts */}
              {filteredContracts.length > 0 && (
                <section>
                  <div className="flex items-center justify-between border-y border-[#f0e8df] bg-[#fbf7f2] px-4 py-2 text-[11.5px] font-bold tracking-wide text-[#8b6d4e]">
                    <span>托管接口契约（OpenAPI 3.0 / 3.1）</span>
                    <span className="font-mono">{filteredContracts.length} 份</span>
                  </div>

                  <div className="flex min-h-[360px] flex-col md:flex-row">
                    {/* Left Contract Selector */}
                    <div className="w-full shrink-0 border-b border-[#eee7df] bg-canvas p-3 md:w-64 md:border-b-0 md:border-r">
                      <div className="space-y-1.5">
                        {filteredContracts.map(c => {
                          const active = activeContract?.id === c.id;
                          const req = c.requirementId ? reqById.get(c.requirementId) : undefined;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setSelectedId(c.id)}
                              className={[
                                'w-full rounded-lg border px-3 py-2.5 text-left transition',
                                active
                                  ? 'border-[var(--review-brand)] bg-white shadow-xs'
                                  : 'border-transparent bg-transparent hover:bg-white/70',
                              ].join(' ')}
                            >
                              <div className="truncate text-[13px] font-bold text-[#26333d]">
                                {c.title}
                              </div>
                              {req && (
                                <div className="mt-0.5 truncate text-[11px] text-[#8b6d4e]">
                                  {req.code} · {req.title}
                                </div>
                              )}
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#64748b]">
                                <span className="rounded bg-[#26313b] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#ffda45]">
                                  v{c.version}
                                </span>
                                <span className="rounded bg-[#e2e8f0] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#334155]">
                                  {c.format || 'yaml'}
                                </span>
                                {typeof c.endpointCount === 'number' && (
                                  <span>{c.endpointCount} 接口</span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Right Active Contract Details */}
                    {activeContract && (
                      <div className="flex min-w-0 flex-1 flex-col bg-white">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eee7df] px-5 py-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-bold text-[#26333d]">
                                {activeContract.title}
                              </h3>
                              <span className="rounded bg-[#eef6ff] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1d4ed8]">
                                v{activeContract.version} · {(activeContract.format || 'YAML').toUpperCase()}
                              </span>
                              {activeContract.alignment && activeContract.alignment.checkedCount > 0 && (
                                <span
                                  className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                    activeContract.alignment.status === 'aligned'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : activeContract.alignment.status === 'mismatch'
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-amber-50 text-amber-700'
                                  }`}
                                >
                                  {activeContract.alignment.status === 'aligned'
                                    ? '字段约束已对齐'
                                    : activeContract.alignment.status === 'mismatch'
                                      ? `字段冲突 (${activeContract.alignment.conflicts.length})`
                                      : '字段有差异'}
                                </span>
                              )}
                              {activeContract.diff && activeContract.diff.breaking.length > 0 && (
                                <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                                  不兼容变更 ({activeContract.diff.breaking.length})
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[#69757e] flex flex-wrap items-center gap-2">
                              {activeContract.updatedAt && (
                                <span>更新时间：{formatReviewDate(activeContract.updatedAt)}</span>
                              )}
                              {activeContract.acks && activeContract.acks.length > 0 && (
                                <span className="text-emerald-700 font-medium">
                                  · 已确认消费 ({activeContract.acks.length})：最近 {activeContract.acks[0].actor}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {projectId && (
                              <button
                                type="button"
                                disabled={ackingId === activeContract.id}
                                onClick={() => void handleAckContract(activeContract)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{ackingId === activeContract.id ? '提交中...' : '确认已消费'}</span>
                              </button>
                            )}
                            <div className="inline-flex rounded-md border border-[#dcd4ca] bg-canvas p-0.5 text-xs">
                              <button
                                type="button"
                                onClick={() => setActiveTab('ops')}
                                className={[
                                  'rounded px-2.5 py-1 font-medium transition',
                                  activeTab === 'ops'
                                    ? 'bg-white text-[#26333d] shadow-xs'
                                    : 'text-[#69757e] hover:text-[#26333d]',
                                ].join(' ')}
                              >
                                接口清单 ({operations.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveTab('raw')}
                                className={[
                                  'rounded px-2.5 py-1 font-medium transition',
                                  activeTab === 'raw'
                                    ? 'bg-white text-[#26333d] shadow-xs'
                                    : 'text-[#69757e] hover:text-[#26333d]',
                                ].join(' ')}
                              >
                                OpenAPI 原文
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  `spec-${activeContract.id}`,
                                  activeContract.specText || '',
                                  ' OpenAPI 契约原文'
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#e1cbb7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#a55713] transition hover:bg-review-50"
                            >
                              {copiedId === `spec-${activeContract.id}` ? (
                                <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>复制</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDownload(activeContract)}
                              className="inline-flex items-center gap-1 rounded bg-review-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-review-700"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>下载 OpenAPI</span>
                            </button>
                          </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4">
                          {activeTab === 'ops' ? (
                            operations.length === 0 ? (
                              <div className="rounded-lg border border-dashed border-[#dcd4ca] bg-canvas p-8 text-center text-xs text-[#69757e]">
                                未解析到结构化路径摘要，请切换至「OpenAPI 原文」查看完整定义。
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                {operations.map((op, i) => {
                                  const badgeCls =
                                    METHOD_BADGE[op.method] ??
                                    'bg-slate-100 text-slate-700 border-slate-200';
                                  return (
                                    <div
                                      key={`${op.method}-${op.path}-${i}`}
                                      className="flex flex-wrap items-center gap-3 rounded-md border border-[#f0e8df] bg-[#fffdfa] px-3 py-2"
                                    >
                                      <span
                                        className={`inline-flex w-14 justify-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${badgeCls}`}
                                      >
                                        {op.method}
                                      </span>
                                      <code className="font-mono text-xs font-semibold text-[#26333d]">
                                        {op.path}
                                      </code>
                                      {op.summary && (
                                        <span className="ml-auto text-xs text-[#69757e]">
                                          {op.summary}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )
                          ) : (
                            <pre className="max-h-[380px] overflow-auto rounded-lg border border-[#e2e8f0] bg-[#0f172a] p-4 font-mono text-xs leading-relaxed text-[#e2e8f0]">
                              {activeContract.specText || '（契约原文为空）'}
                            </pre>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="flex items-center justify-between border-t border-[#eee4da] bg-white px-5 py-2.5 text-[11.5px] text-[#8a949d]">
          <span>{footerSummary}</span>
          <span>支持各产品端 Swagger / Knife4j 外链直达与 OpenAPI 3.x 契约托管</span>
        </footer>
      </div>
    </div>
  );
}
