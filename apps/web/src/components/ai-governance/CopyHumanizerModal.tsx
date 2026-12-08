import { ReadError } from '../ui/ReadError';
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, MessageSquareQuote, Plus, Save, Sparkles, Trash2, X } from 'lucide-react';
import { governanceApi, type PageCopyBundle } from './governanceApi';
import { Button } from '../ui/Button';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { errorText } from '@persim/shared';
import { Overlay } from '../ui/Overlay';

export function CopyHumanizerModal({
  open,
  pageId,
  onClose,
  onApplied,
  onNotify,
}: {
  open: boolean;
  pageId: string;
  onClose: () => void;
  onApplied?: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [bundle, setBundle] = useState<PageCopyBundle | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [copied, flashCopied] = useFlash(false);
  const [draftSpecMd, setDraftSpecMd] = useState('');
  const [replacements, setReplacements] = useState<Array<{ from: string; to: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiTone, setAiTone] = useState<'concise' | 'friendly'>('concise');
  const sessionRef = useRef(0);
  const liveRef = useRef({ draftSpecMd, replacements });
  // What the AI filled in last time, so a re-run (another tone) can replace its own output.
  const aiFilledRef = useRef<{ spec: string | null; pairs: Set<string> }>({ spec: null, pairs: new Set() });
  liveRef.current = { draftSpecMd, replacements };

  useEffect(() => {
    sessionRef.current += 1;
    setAiLoading(false);
    if (!open || !pageId) return;
    let current = true;
    setLoadError('');
    setBundle(null);
    setLoading(true);
    governanceApi
      .getPageCopyBundle(pageId)
      .then(res => {
        if (!current) return;
        setBundle(res);
        aiFilledRef.current = { spec: null, pairs: new Set() };
        setDraftSpecMd(res.specMd || '');
        const smellCandidates = res.extractedTexts.longHelperSentences.slice(0, 2);
        setReplacements(
          smellCandidates.length > 0
            ? smellCandidates.map(s => ({ from: s, to: '' }))
            : [{ from: '', to: '' }]
        );
      })
      .catch(err => {
        if (current) setLoadError(errorText(err, '读取页面文案包失败'));
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, pageId, attempt]);

  if (!open) return null;

  const handleApply = async () => {
    if (!bundle || saving || loading || loadError) return;
    setSaving(true);
    try {
      const validPairs = replacements.filter(r => r.from.trim() && r.to.trim());
      const res = await governanceApi.applyPageCopy(pageId, {
        // The note goes back whole: the revision it was read at stops it replacing a note saved meanwhile.
        expectedRevision: bundle.revision,
        specMd: draftSpecMd,
        replacements: validPairs,
      });
      onNotify?.(
        `微文案已回写生效（替换 HTML 文案 ${res.replacedCount} 处，并更新右侧交互说明）`,
        'success'
      );
      onApplied?.();
      onClose();
    } catch (err) {
      onNotify?.(errorText(err, '回写微文案失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBuiltinAiHumanize = async () => {
    const session = ++sessionRef.current;
    const start = { ...liveRef.current };
    setAiLoading(true);
    try {
      const res = await governanceApi.humanizePageCopy(pageId, { tone: aiTone });
      if (session !== sessionRef.current) return;
      const live = liveRef.current;
      // The model rewrote the saved description. Edits the person made in this dialog (before or during
      // the request) are kept; what the AI filled in on an earlier run may be replaced.
      const ai = aiFilledRef.current;
      const pairKey = (r: { from: string; to: string }) => r.from + '\u0000' + r.to;
      const specEdited = live.draftSpecMd !== start.draftSpecMd ||
        (live.draftSpecMd !== (bundle?.specMd || '') && live.draftSpecMd !== ai.spec);
      const pairsEdited = live.replacements !== start.replacements;
      if (!pairsEdited && (res.replacements.length > 0 || ai.pairs.size > 0)) {
        // Keep the rows the person typed; this run's suggestions replace the previous run's.
        const manual = live.replacements.filter(r => !ai.pairs.has(pairKey(r)) && (r.from.trim() || r.to.trim()));
        // One row per phrase: a wording the person typed wins; a phrase listed without a wording yet
        // (an extracted candidate) takes the AI's wording in place.
        const next = manual.map(r => ({ ...r }));
        const suggested: Array<{ from: string; to: string }> = [];
        for (const sug of res.replacements) {
          const row = next.find(r => r.from.trim() === sug.from.trim());
          if (row?.to.trim()) continue;
          if (row) row.to = sug.to; else next.push(sug);
          suggested.push(sug);
        }
        setReplacements(next.length ? next : [{ from: '', to: '' }]);
        aiFilledRef.current = { ...aiFilledRef.current, pairs: new Set(suggested.map(pairKey)) };
      }
      if (!res.specMdSkipped && res.specMd && !specEdited) {
        setDraftSpecMd(res.specMd);
        aiFilledRef.current = { ...aiFilledRef.current, spec: res.specMd };
      }
      const keptNote = (specEdited && res.specMd && !res.specMdSkipped) || (pairsEdited && res.replacements.length > 0)
        ? '（你在弹窗里改过的内容已保留，未被 AI 结果覆盖）' : '';
      const skipNote = (res.specMdSkipped ? '（右侧交互说明超过 3000 字，已原样保留以防截断）' : '') + keptNote;
      onNotify?.(
        res.replacements.length > 0
          ? `内置 AI（${res.model}）已生成 ${res.replacements.length} 条文案替换建议并回填${skipNote}，请核对后点击「一键回写」`
          : `内置 AI（${res.model}）已完成处理${skipNote}`,
        'success'
      );
    } catch (err) {
      if (session !== sessionRef.current) return;
      onNotify?.(errorText(err, '内置 AI 微文案润色失败'), 'error');
    } finally {
      if (session === sessionRef.current) setAiLoading(false);
    }
  };

  return (
    <Overlay onDismiss={onClose}>
      <div className="relative w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquareQuote className="w-4 h-4 text-brand" />
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                UI 微文案与空状态“去说明书味”人话润色
              </h3>
              <p className="text-[11px] text-stone-500">
                提取当前页标题、按钮、空状态与报错说明，一键发给 Gemini 顾问去 AI 废话并写回画布
              </p>
            </div>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-canvas/30">
          {loadError ? <ReadError message={loadError} retry={() => setAttempt(n => n + 1)} /> : loading || !bundle ? (
            <div className="py-14 text-center text-xs text-stone-400 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在提取本页文案与说明快照...</span>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/75 via-white to-white p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                      <span>内置 AI 一键润色并自动回填（{bundle.pageCode} · {bundle.pageTitle}）</span>
                    </div>
                    <p className="text-[11px] text-stone-500 mt-0.5">
                      无需手动复制粘贴，直接分析本页文案与交互说明并填入下方替换表；也可点击右侧复制发给外部顾问
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5 text-[11px]">
                      {(
                        [
                          ['concise', 'B 端干练'],
                          ['friendly', 'C 端友好'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setAiTone(k)}
                          className={`rounded-md px-2 py-0.5 font-medium transition cursor-pointer ${
                            aiTone === k ? 'bg-indigo-600 text-white' : 'text-stone-600 hover:text-stone-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => void handleBuiltinAiHumanize()}
                      className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer"
                    >
                      {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>{aiLoading ? 'AI 润色中…' : '内置 AI 一键润色'}</span>
                    </button>
                    <Button
                      variant="soft"
                      size="xs"
                      onClick={async () => {
                        if (!(await copyText(bundle.advisorPrompt))) throw new Error('复制失败');
                        flashCopied(true);
                        onNotify?.('已复制微文案审校单，发给外部顾问润色即可', 'success');
                      }}
                    >
                      {copied ? <Check className="ui-check w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copied ? '已复制' : '复制审校单'}</span>
                    </Button>
                  </div>
                </div>
                <details className="text-[11px] text-stone-500">
                  <summary className="cursor-pointer select-none hover:text-stone-700">
                    查看提取的页面审校单原文
                  </summary>
                  <pre className="mt-2 max-h-36 overflow-y-auto rounded-lg bg-stone-50 border border-stone-200/80 p-2.5 font-mono text-[11px] text-stone-700 whitespace-pre-wrap">
                    {bundle.advisorPrompt}
                  </pre>
                </details>
              </div>

              <div className="rounded-xl border border-line bg-white p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-stone-800">
                    ② HTML 原型啰嗦文案精准替换（选填，保存时直接替换草稿）
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplacements(prev => [...prev, { from: '', to: '' }])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-ink hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加替换行</span>
                  </button>
                </div>
                {replacements.map((pair, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-center">
                    <input
                      type="text"
                      value={pair.from}
                      onChange={e =>
                        setReplacements(prev =>
                          prev.map((p, i) => (i === idx ? { ...p, from: e.target.value } : p))
                        )
                      }
                      placeholder="原啰嗦文案（如：通过本页面您可以...）"
                      className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pair.to}
                      onChange={e =>
                        setReplacements(prev =>
                          prev.map((p, i) => (i === idx ? { ...p, to: e.target.value } : p))
                        )
                      }
                      placeholder="替换后的地道简洁文案"
                      className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs"
                    />
                    <button aria-label="移除此项替换" title="移除此项替换"
                      type="button"
                      onClick={() => setReplacements(prev => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-stone-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-line bg-white p-3.5 space-y-1.5">
                <label className="block text-xs font-bold text-stone-800">
                  ③ 同步更新页面右侧「校验文案与交互规则」
                </label>
                <textarea
                  rows={6}
                  value={draftSpecMd}
                  onChange={e => setDraftSpecMd(e.target.value)}
                  placeholder="## 校验提示与文案&#10;- **未填手机号**：「请填写 11 位联系手机号」"
                  className="w-full rounded-lg border border-stone-200 p-2.5 font-mono text-xs text-stone-800 focus:border-brand focus:outline-none"
                />
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas flex items-center justify-end gap-2">
          <Button onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            icon={Save}
            loading={saving}
            disabled={!bundle || saving || loading || Boolean(loadError)}
            onClick={() => void handleApply()}
          >
            <span>一键回写页面与说明</span>
          </Button>
        </div>
      </div>
    </Overlay>
  );
}
