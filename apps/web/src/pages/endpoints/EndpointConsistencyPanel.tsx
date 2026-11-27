import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Pin, Play, Save, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import type { EndpointItem, PageItem } from '@persim/shared';
import {
  v1FeaturesApi,
  type EndpointConsistencyLintResult,
  type GoldenPageSummary,
  type ShellContract,
  type ShellVariant,
} from '../../lib/api/v1-features';
import { Button } from '../../components/ui/Button';

interface EndpointConsistencyPanelProps {
  projectId: string;
  endpoints: EndpointItem[];
  pages: PageItem[];
  initialEndpointId?: string;
  onEndpointChange?: (endpointId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const VARIANT_OPTIONS: Array<{ value: ShellVariant; label: string; desc: string }> = [
  { value: 'sidebar_top', label: '左侧栏 + 顶栏（管理后台）', desc: '固定 aside + header，主内容放入 main' },
  { value: 'tabbar_top', label: '顶栏 + 底部 TabBar（移动端/小程序）', desc: '固定 header + nav，主内容放入 main' },
  { value: 'minimal_top', label: '精简顶栏（H5/落地页）', desc: '固定 header，主内容放入 main' },
  { value: 'none', label: '无固定端壳（自由画布）', desc: '跳过端壳结构检查' },
];

export function EndpointConsistencyPanel({
  projectId,
  endpoints,
  pages,
  initialEndpointId,
  onEndpointChange,
  onNotify,
}: EndpointConsistencyPanelProps) {
  const [epId, setEpId] = useState<string>(() => initialEndpointId || endpoints[0]?.id || '');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [linting, setLinting] = useState(false);

  const [contract, setContract] = useState<ShellContract | null>(null);
  const [loadedEpId, setLoadedEpId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [regionsText, setRegionsText] = useState('');
  const [goldenPages, setGoldenPages] = useState<GoldenPageSummary[]>([]);
  const [lintResult, setLintResult] = useState<EndpointConsistencyLintResult | null>(null);
  const [pinPageId, setPinPageId] = useState('');
  const loadSeqRef = useRef(0);
  const activeEpIdRef = useRef(epId);
  activeEpIdRef.current = epId;

  useEffect(() => {
    if (!epId && endpoints[0]) setEpId(endpoints[0].id);
  }, [epId, endpoints]);

  const loadConsistency = useCallback(async () => {
    if (!epId) return;
    const seq = ++loadSeqRef.current;
    const targetEpId = epId;
    setLoading(true);
    setLoadError('');
    setContract(null);
    setLoadedEpId(null);
    setRegionsText('');
    setGoldenPages([]);
    setLintResult(null);
    try {
      const res = await v1FeaturesApi.getEndpointConsistency(projectId, targetEpId);
      if (seq !== loadSeqRef.current) return;
      setContract(res.shellContract);
      setLoadedEpId(targetEpId);
      setRegionsText(res.shellContract.fixedRegions.join(', '));
      setGoldenPages(res.goldenPages);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载端壳契约失败';
        setLoadError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [projectId, epId, onNotify]);

  useEffect(() => {
    void loadConsistency();
  }, [loadConsistency]);

  const epPages = useMemo(() => pages.filter((p) => p.endpointId === epId), [pages, epId]);
  const isCurrentLoaded = Boolean(epId && loadedEpId === epId && contract);

  const handleSaveContract = async () => {
    if (!isCurrentLoaded || !contract || saving) return;
    const originEpId = epId;
    setSaving(true);
    const parsedRegions = regionsText
      .split(/[,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const res = await v1FeaturesApi.updateShellContract(projectId, originEpId, {
        variant: contract.variant,
        fixedRegions: parsedRegions,
        contentSlot: contract.contentSlot,
        notes: contract.notes,
      });
      if (activeEpIdRef.current === originEpId) {
        setContract(res.shellContract);
        setRegionsText(res.shellContract.fixedRegions.join(', '));
        setLintResult(null);
      }
      onNotify(`已保存端壳契约 v${res.shellContract.version}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存端壳契约失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePinPage = async () => {
    if (!isCurrentLoaded || !pinPageId) return;
    const originEpId = epId;
    try {
      const res = await v1FeaturesApi.pinGoldenPage(projectId, originEpId, { pageId: pinPageId });
      if (activeEpIdRef.current === originEpId) {
        setGoldenPages(res.goldenPages);
        setPinPageId('');
      }
      onNotify('已固定为视觉基准页', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '固定基准页失败', 'error');
    }
  };

  const handleUnpin = async (pageId: string) => {
    if (!isCurrentLoaded) return;
    const originEpId = epId;
    try {
      const res = await v1FeaturesApi.unpinGoldenPage(projectId, originEpId, pageId);
      if (activeEpIdRef.current === originEpId) {
        setGoldenPages(res.goldenPages);
      }
      onNotify('已取消基准页固定', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '取消失败', 'error');
    }
  };

  const handleRunLint = async () => {
    if (!isCurrentLoaded || linting) return;
    const originEpId = epId;
    setLinting(true);
    try {
      const res = await v1FeaturesApi.lintEndpointConsistency(projectId, originEpId);
      if (activeEpIdRef.current === originEpId) {
        setLintResult(res);
      }
      onNotify(`端壳一致性检查完成：${res.passedCount}/${res.totalPages} 页通过`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '运行检查失败', 'error');
    } finally {
      setLinting(false);
    }
  };

  if (endpoints.length === 0) {
    return (
      <div className="rounded-2xl border border-line bg-white p-8 text-center text-xs text-stone-400">
        请先在「产品端配置」中添加产品端，再配置端壳契约与基准页。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {endpoints.map((ep) => (
          <button
            key={ep.id}
            type="button"
            onClick={() => {
              setEpId(ep.id);
              onEndpointChange?.(ep.id);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
              epId === ep.id
                ? 'bg-brand-soft text-brand-ink border border-brand-border'
                : 'bg-white text-stone-600 border border-line hover:bg-canvas'
            }`}
          >
            {ep.name}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-40 rounded-2xl border border-line bg-white animate-pulse" />
      ) : loadError || !isCurrentLoaded || !contract ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50/70 p-5 text-xs text-rose-800 flex items-center justify-between gap-3">
          <span>{loadError || '端壳契约尚未加载完成，已禁用写入以防跨端覆盖'}</span>
          <Button variant="secondary" size="sm" onClick={() => void loadConsistency()}>
            重新加载
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* AppShell Contract Card */}
          <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-brand" />
                <span className="text-sm font-bold text-stone-900">端壳结构契约（v{contract.version}）</span>
              </div>
              <Button variant="primary" size="sm" disabled={saving} onClick={() => void handleSaveContract()}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>保存契约</span>
              </Button>
            </div>

            <div className="space-y-2">
              {VARIANT_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition ${
                    contract.variant === opt.value
                      ? 'border-brand bg-brand-soft/40'
                      : 'border-line hover:bg-canvas'
                  }`}
                >
                  <input
                    type="radio"
                    name="shell-variant"
                    checked={contract.variant === opt.value}
                    onChange={() => {
                      const defaultRegions =
                        opt.value === 'sidebar_top'
                          ? ['aside', 'header']
                          : opt.value === 'tabbar_top'
                            ? ['header', 'nav']
                            : opt.value === 'minimal_top'
                              ? ['header']
                              : [];
                      setContract((prev) =>
                        prev ? { ...prev, variant: opt.value, fixedRegions: defaultRegions } : prev
                      );
                      setRegionsText(defaultRegions.join(', '));
                      setLintResult(null);
                    }}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="text-xs font-semibold text-stone-900">{opt.label}</div>
                    <div className="text-[11px] text-stone-500">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">固定区域（逗号分隔）</label>
                <input
                  type="text"
                  value={regionsText}
                  onChange={(e) => {
                    setRegionsText(e.target.value);
                    setLintResult(null);
                  }}
                  className="w-full rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">主内容槽位</label>
                <input
                  type="text"
                  value={contract.contentSlot}
                  onChange={(e) =>
                    setContract((prev) => (prev ? { ...prev, contentSlot: e.target.value } : prev))
                  }
                  className="w-full rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
          </section>

          {/* Golden Pages + Lint Card */}
          <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pin className="w-4 h-4 text-brand" />
                <span className="text-sm font-bold text-stone-900">
                  视觉基准页（{goldenPages.length}/5）
                </span>
              </div>
              <Button variant="secondary" size="sm" disabled={linting} onClick={() => void handleRunLint()}>
                {linting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>运行端壳检查</span>
              </Button>
            </div>

            <div className="flex gap-2">
              <select
                value={pinPageId}
                onChange={(e) => setPinPageId(e.target.value)}
                className="flex-1 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-stone-900"
              >
                <option value="">选择该端下的原型页固定为基准页…</option>
                {epPages
                  .filter((p) => !goldenPages.some((g) => g.pageId === p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.title}
                    </option>
                  ))}
              </select>
              <Button variant="secondary" size="sm" disabled={!pinPageId} onClick={() => void handlePinPage()}>
                固定
              </Button>
            </div>

            {goldenPages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line py-6 text-center text-xs text-stone-400">
                尚未固定视觉基准页。固定后 AI 生成同端新页面时将通过 MCP 自动参照其布局与风格。
              </div>
            ) : (
              <div className="space-y-1.5">
                {goldenPages.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border border-line bg-canvas/50 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-stone-500 mr-2">{g.code}</span>
                      <span className="font-semibold text-stone-900">{g.title}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUnpin(g.pageId)}
                      className="p-1 text-stone-400 hover:text-red-600 transition"
                      title="取消固定"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {lintResult && (
              <div className="pt-2 border-t border-line/70 space-y-2">
                <div className="text-xs font-semibold text-stone-800">
                  检查结果（契约 v{lintResult.contractVersion}）：通过 {lintResult.passedCount} / {lintResult.totalPages} 页
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {lintResult.results.map((r) => (
                    <div key={r.pageId} className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-canvas">
                      <span className="truncate">
                        <span className="font-mono text-stone-500 mr-1.5">{r.code}</span>
                        {r.title}
                      </span>
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium shrink-0">
                          <CheckCircle2 className="w-3 h-3" /> 通过
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium shrink-0">
                          <XCircle className="w-3 h-3" /> 缺少 {[...r.missingRegions, r.missingContentSlot ? contract.contentSlot : ''].filter(Boolean).join(', ')}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
