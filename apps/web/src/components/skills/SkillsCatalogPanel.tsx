import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, FileUp, Loader2, Search, Sparkles } from 'lucide-react';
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
  const [installingSlugs, setInstallingSlugs] = useState<Set<string>>(new Set());
  const searchSeqRef = useRef(0);

  const [importOpen, setImportOpen] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [importing, setImporting] = useState(false);

  const loadCatalog = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    setLoading(true);
    try {
      const res = await v1FeaturesApi.listSkillCatalog({
        q: query.trim() || undefined,
        stage: stage === 'all' ? undefined : stage,
      });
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
  }, [query, stage, onNotify]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleInstallBuiltin = async (slug: string) => {
    setInstallingSlugs((prev) => new Set(prev).add(slug));
    try {
      const res = await v1FeaturesApi.installBuiltinSkill(slug);
      onNotify?.(`已安装技能「${res.title}」到规则库`, 'success');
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
            <span>Skills 统一技能目录与 SKILL.md 导入</span>
          </div>
          <div className="text-xs text-stone-500 mt-0.5 tabular-nums">
            已内置可执行 {bundledCount} 项（MIT 内置正文） · 可检索生态目录 {catalogCount} 项 · 全部统一落库至中枢规则库
          </div>
        </div>
        <Button variant="primary" size="sm" onClick={() => setImportOpen((v) => !v)}>
          <FileUp className="w-3.5 h-3.5" />
          <span>{importOpen ? '收起导入框' : '导入 SKILL.md'}</span>
        </Button>
      </div>

      {importOpen && (
        <div className="rounded-2xl border border-brand-border bg-brand-soft/30 p-4 space-y-3">
          <div className="text-xs font-semibold text-stone-800">
            粘贴标准 SKILL.md（支持 YAML Frontmatter：name / description / stage / license / tags）
          </div>
          <textarea
            rows={7}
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
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索技能名称、标签或用途..."
            className="w-full rounded-xl border border-line bg-white pl-8 pr-3 py-1.5 text-xs text-stone-900"
          />
        </div>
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
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-line bg-white py-10 text-center text-xs text-stone-400">
          未找到匹配的技能条目
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => (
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
                    {item.bundledBody ? '内置可执行' : '生态索引'}
                  </span>
                </div>
                <div className="text-[11px] text-stone-500 leading-relaxed">{item.summary}</div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-stone-400">
                  <span className="font-mono">{item.slug}</span>
                  <span>·</span>
                  <span>{STAGE_LABELS[item.stage] ?? item.stage}</span>
                  <span>·</span>
                  <span>{item.license}</span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-line/70">
                {item.installed ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    已接入规则库
                  </span>
                ) : item.bundledBody ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={installingSlugs.has(item.slug)}
                    onClick={() => void handleInstallBuiltin(item.slug)}
                  >
                    {installingSlugs.has(item.slug) ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>一键启用</span>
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
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
