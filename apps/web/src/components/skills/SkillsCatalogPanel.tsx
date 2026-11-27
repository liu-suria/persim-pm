import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CloudDownload, Download, ExternalLink, FileUp, Loader2, Search, Sparkles } from 'lucide-react';
import { v1FeaturesApi, type SkillCatalogItem } from '../../lib/api/v1-features';
import { Button } from '../ui/Button';

interface SkillsCatalogPanelProps {
  onInstalled?: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const STAGE_LABELS: Record<string, string> = {
  all: '全部阶段',
  discovery: '立项与发现',
  prd: 'PRD 撰写',
  prototype: '原型与视觉',
  review: '评审与验收',
  delivery: '发布与交付',
  engineering: '研发协同',
};

export function SkillsCatalogPanel({ onInstalled, onNotify }: SkillsCatalogPanelProps) {
  const [items, setItems] = useState<SkillCatalogItem[]>([]);
  const [bundledCount, setBundledCount] = useState(0);
  const [catalogCount, setCatalogCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('all');
  const [onlyBundled, setOnlyBundled] = useState(false);
  const [installingSlugs, setInstallingSlugs] = useState<Set<string>>(new Set());
  const [batchInstalling, setBatchInstalling] = useState(false);
  const searchSeqRef = useRef(0);

  const [importOpen, setImportOpen] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [importing, setImporting] = useState(false);

  const loadCatalog = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setLoading(true);
    try {
      const res = await v1FeaturesApi.listSkillCatalog();
      if (seq !== searchSeqRef.current) return;
      setItems(res.items);
      setBundledCount(res.bundledCount);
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
      onNotify?.(err instanceof Error ? err.message : '在线拉取失败，可手动导入 SKILL.md', 'error');
    } finally {
      setInstallingSlugs((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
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
    if (!markdown.trim() || importing) return;
    setImporting(true);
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
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand" />
            <span>Skills 统一技能生态库（全量 220 套目录）</span>
          </div>
          <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
            已内置 MIT 核心正文 {bundledCount} 项（免手动导入） · 可检索生态目录 {catalogCount} 项（支持 GitHub 一键拉取或 SKILL.md 导入）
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
            <span>一键启用全部 {bundledCount} 套内置核心</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => setImportOpen((v) => !v)}>
            <FileUp className="w-3.5 h-3.5" />
            <span>{importOpen ? '收起导入框' : '导入 SKILL.md / 链接'}</span>
          </Button>
        </div>
      </div>

      {importOpen && (
        <div className="rounded-2xl border border-brand-border bg-brand-soft/30 p-4 space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-stone-800">方式一：粘贴 GitHub SKILL.md 链接一键拉取</div>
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

          <div className="border-t border-brand-border/60 pt-3 space-y-2">
            <div className="text-xs font-semibold text-stone-800">
              方式二：直接粘贴标准 SKILL.md 正文（支持 YAML Frontmatter）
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
                disabled={!markdown.trim() || importing}
                onClick={() => void handleImportMarkdown()}
              >
                {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                <span>导入并启用</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="在 220 套生态技能中搜索名称、标签或用途..."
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
            return (
              <div key={item.slug} className="rounded-2xl border border-line bg-white p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-bold text-stone-900">{item.title}</div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.bundledBody
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {item.bundledBody ? '内置核心' : 'GitHub 生态'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 leading-relaxed">{item.summary}</div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-stone-400">
                    <span className="font-mono">{item.slug}</span>
                    <span>·</span>
                    <span>{STAGE_LABELS[item.stage] ?? item.stage}</span>
                    <span>·</span>
                    <span className="truncate max-w-[160px]">{item.sourceRepo}</span>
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
                      disabled={busy}
                      onClick={() => void handleInstallRemote(item.slug)}
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                      <span>一键拉取安装</span>
                    </Button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setImportOpen(true)}
                      className="text-[11px] font-medium text-brand-ink hover:underline"
                    >
                      导入 SKILL.md 安装 →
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
