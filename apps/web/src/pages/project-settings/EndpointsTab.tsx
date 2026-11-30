import { brandBadgeStyle } from '../../lib/brand';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Edit3, Layers, Loader2, Plus, RotateCcw, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { type EndpointItem, type ProjectSummary } from '@persim/shared';
import { api, type EndpointKind, type PrototypeTemplateItem } from '../../lib/api';
import { ApiError } from '../../lib/api-types';
import { ENDPOINT_KIND_META, ModalFrame } from "./shared";
import { Button } from '../../components/ui/Button';

function splitRoleTokens(text: string): string[] {
  return text
    .split(/[\n,，、;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function EndpointsTab({
  project, onCountChange,
  onNotify,
}: {
  project: ProjectSummary;
  onCountChange: (count: number) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [templates, setTemplates] = useState<PrototypeTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (loaded) onCountChange(endpoints.length); }, [loaded, endpoints, onCountChange]);
  const [editing, setEditing] = useState<EndpointItem | 'new' | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codePrefix, setCodePrefix] = useState('');
  const [kind, setKind] = useState<EndpointKind>('miniprogram');
  const [viewportWidth, setViewportWidth] = useState<number>(0);
  const [viewportHeight, setViewportHeight] = useState<number>(0);
  const [deviceFrame, setDeviceFrame] = useState<'auto' | 'phone' | 'tablet' | 'none'>('auto');
  const [brandColor, setBrandColor] = useState(project.brandColor || '#D95D39');
  const [logoUrl, setLogoUrl] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [description, setDescription] = useState('');
  const [targetUsersText, setTargetUsersText] = useState('');
  const [supportedFeatures, setSupportedFeatures] = useState('');
  const [navigationNotes, setNavigationNotes] = useState('');
  const [presetMenuPathsText, setPresetMenuPathsText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [hasAiUndo, setHasAiUndo] = useState(false);
  const sessionRef = useRef(0);
  const aiSeqRef = useRef(0);
  const aiAppliedRef = useRef<
    Map<'description' | 'targetUsersText' | 'supportedFeatures' | 'navigationNotes', { before: string; applied: string }>
  >(new Map());
  const liveProfileRef = useRef({ description, targetUsersText, supportedFeatures, navigationNotes });
  liveProfileRef.current = { description, targetUsersText, supportedFeatures, navigationNotes };

  const loadEndpoints = useCallback(async () => {
    setLoading(true);
    try {
      const [list, tpls] = await Promise.all([
        api.listEndpoints(project.id),
        api.listPrototypeTemplates().catch(() => []),
      ]);
      setEndpoints(list);
      setLoaded(true);
      setTemplates(tpls);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载产品端列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadEndpoints();
  }, [loadEndpoints]);

  const closeEditor = () => {
    sessionRef.current += 1;
    aiAppliedRef.current = new Map();
    setHasAiUndo(false);
    setAiLoading(false);
    setEditing(null);
  };

  const openEditor = (target: EndpointItem | 'new') => {
    sessionRef.current += 1;
    aiAppliedRef.current = new Map();
    setHasAiUndo(false);
    setAiLoading(false);
    setEditing(target);
    if (target === 'new') {
      setName('');
      setCode('');
      setCodePrefix('');
      setKind('miniprogram');
      setViewportWidth(0);
      setViewportHeight(0);
      setDeviceFrame('auto');
      setBrandColor(project.brandColor || '#D95D39');
      setLogoUrl('');
      setTemplateId('');
      setDescription('');
      setTargetUsersText('');
      setSupportedFeatures('');
      setNavigationNotes('');
      setPresetMenuPathsText('');
    } else {
      setName(target.name);
      setCode(target.code);
      setCodePrefix(target.codePrefix || '');
      setKind(target.kind as EndpointKind);
      setViewportWidth(Number(target.viewportWidth ?? 0));
      setViewportHeight(Number(target.viewportHeight ?? 0));
      setDeviceFrame(target.deviceFrame ?? 'auto');
      setBrandColor(target.brandColor || project.brandColor || '#D95D39');
      setLogoUrl(target.logoUrl || '');
      setTemplateId(target.templateId || '');
      setDescription(target.description || '');
      setTargetUsersText((target.targetUsers ?? []).join('、'));
      setSupportedFeatures(target.supportedFeatures || '');
      setNavigationNotes(target.navigationNotes || '');
      setPresetMenuPathsText((target.presetMenuPaths ?? []).join('\n'));
    }
  };

  const handleAiPolishProfile = async (mode: 'fill_empty' | 'refresh_all') => {
    if (!name.trim()) {
      onNotify('请先填写端名称，再调用内置 AI 归纳端画像', 'error');
      return;
    }
    const startSnap = { ...liveProfileRef.current };
    const session = sessionRef.current;
    const seq = ++aiSeqRef.current;
    const stale = () => session !== sessionRef.current || seq !== aiSeqRef.current;
    setAiLoading(true);
    try {
      const res = await api.polishEndpointProfile(project.id, {
        endpointId: editing && editing !== 'new' ? editing.id : undefined,
        mode,
        name: name.trim(),
        kind,
        templateId: templateId || null,
        currentProfile: {
          description: startSnap.description,
          targetUsers: splitRoleTokens(startSnap.targetUsersText),
          supportedFeatures: startSnap.supportedFeatures,
          navigationNotes: startSnap.navigationNotes,
        },
      });
      if (stale()) return;

      const live = liveProfileRef.current;
      const proposed = {
        description: res.profile.description || '',
        targetUsersText: res.profile.targetUsers.length > 0 ? res.profile.targetUsers.join('、') : '',
        supportedFeatures: res.profile.supportedFeatures || '',
        navigationNotes: res.profile.navigationNotes || '',
      };
      const setters = {
        description: setDescription,
        targetUsersText: setTargetUsersText,
        supportedFeatures: setSupportedFeatures,
        navigationNotes: setNavigationNotes,
      };
      let updatedCount = 0;
      for (const k of ['description', 'targetUsersText', 'supportedFeatures', 'navigationNotes'] as const) {
        const nextVal = proposed[k].trim();
        if (!nextVal) continue;
        // User edited this field while AI was running: keep manual input.
        if (live[k] !== startSnap[k]) continue;
        if (mode === 'fill_empty' && live[k].trim()) continue;
        if (nextVal !== live[k].trim()) {
          const prev = aiAppliedRef.current.get(k);
          const before = prev && live[k] === prev.applied ? prev.before : live[k];
          aiAppliedRef.current.set(k, { before, applied: nextVal });
          setters[k](nextVal);
          updatedCount += 1;
        }
      }
      setHasAiUndo(aiAppliedRef.current.size > 0);
      const statHint =
        res.stats.reqCount > 0 || res.stats.pageCount > 0
          ? `（已参考 ${res.stats.reqCount} 条需求、${res.stats.pageCount} 个页面）`
          : '';
      onNotify(
        updatedCount > 0
          ? `已由内置 AI（${res.model}）更新 ${updatedCount} 项端业务画像${statHint}，确认后请点击保存`
          : '未覆盖已有或刚修改的内容',
        'success'
      );
    } catch (err) {
      if (stale()) return;
      onNotify(err instanceof Error ? err.message : '内置 AI 归纳端画像失败', 'error');
    } finally {
      if (!stale()) setAiLoading(false);
    }
  };

  const handleUploadEndpointLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      onNotify('端 Logo 图片请小于 512KB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('请填写产品端名称', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editing === 'new') {
        const created = await api.createEndpoint(project.id, {
          name: name.trim(),
          code: code.trim() || undefined,
          codePrefix: codePrefix.trim().toUpperCase() || undefined,
          kind,
          viewportWidth: Number(viewportWidth) || 0,
          viewportHeight: Number(viewportHeight) || 0,
          deviceFrame,
          brandColor,
          logoUrl: logoUrl.trim() || null,
          techStack: '',
          templateId: templateId || null,
          description: description.trim(),
          targetUsers: splitRoleTokens(targetUsersText),
          supportedFeatures: supportedFeatures.trim(),
          navigationNotes: navigationNotes.trim(),
          presetMenuPaths: presetMenuPathsText
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean),
        });
        setEndpoints((prev) => [...prev, created]);
        onNotify(`已新增产品端「${created.name}」`, 'success');
      } else if (editing) {
        const updated = await api.updateEndpoint(project.id, editing.id, {
          name: name.trim(),
          code: code.trim() || editing.code,
          codePrefix: codePrefix.trim().toUpperCase(),
          kind,
          viewportWidth: Number(viewportWidth) || 0,
          viewportHeight: Number(viewportHeight) || 0,
          deviceFrame,
          brandColor,
          logoUrl: logoUrl.trim() || null,
          templateId: templateId || null,
          description: description.trim(),
          targetUsers: splitRoleTokens(targetUsersText),
          supportedFeatures: supportedFeatures.trim(),
          navigationNotes: navigationNotes.trim(),
          presetMenuPaths: presetMenuPathsText
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean),
        });
        setEndpoints((prev) => prev.map((ep) => (ep.id === updated.id ? updated : ep)));
        onNotify(`已更新端「${updated.name}」`, 'success');
      }
      setEditing(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存产品端配置失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ep: EndpointItem) => {
    if (!(await confirmMessage(`确定删除产品端「${ep.name}」吗？关联的需求与页面不会删除，但将解除端绑定。`))) return;
    try {
      try {
        await api.deleteEndpoint(project.id, ep.id);
      } catch (err) {
        if (!(err instanceof ApiError) || err.data?.code !== 'HAS_UI_LIBRARY') throw err;
        const ok = await confirmMessage(`${err.message}，删除后无法恢复。确认后会先下载一份完整备份（草稿、全部版本和待补记录），下载成功才删除。`, {
          confirmLabel: '一并删除',
          cancelLabel: '取消',
          danger: true,
        });
        if (!ok) return;
        {
          // Safety net: a full, verified copy is saved before anything is deleted.
          const res = await fetch(api.uiLibraryExportUrl(project.id, ep.id, 'all'), { credentials: 'include' });
          const text = res.ok ? await res.text() : '';
          let backup: { format?: string } | null = null;
          try {
            backup = JSON.parse(text) as { format?: string };
          } catch {
            backup = null;
          }
          if (backup?.format !== 'suria-ui-library-backup') throw new Error('界面库备份没有拿到，已取消删除');
          const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = `ui-library-${ep.code}-backup.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        await api.deleteEndpoint(project.id, ep.id, { withUiLibrary: true });
      }
      setEndpoints((prev) => prev.filter((x) => x.id !== ep.id));
      onNotify(`已删除产品端「${ep.name}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">产品端配置</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            管理小程序、H5、移动应用和桌面后台。各产品端的技术栈备注在「研发协同」中维护。
            <a className="ml-1 text-brand-ink underline" href={`?project=${encodeURIComponent(project.slug)}&tab=engineering`}>前往研发协同</a>
          </p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => openEditor('new')}>
          <span>新增产品端</span>
        </Button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-white p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载产品端列表...
        </div>
      ) : endpoints.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-2">
          <Layers className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">尚未配置产品端</div>
          <p className="text-[11px] text-stone-400">例如：消费者小程序端、师傅端 App、门店管理后台等。</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {endpoints.map((ep) => {
            const epKind = ep.kind as EndpointKind;
            const kindMeta =
              epKind === 'h5'
                ? { label: 'H5 移动网页', cls: 'bg-teal-50 text-teal-700 border-teal-200' }
                : ENDPOINT_KIND_META[ep.kind] ?? ENDPOINT_KIND_META.mobile;
            return (
              <div
                key={ep.id}
                className="rounded-2xl border border-line bg-white p-4 flex flex-col justify-between gap-3 shadow-2xs hover:border-brand-border transition"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {ep.logoUrl ? (
                        <img
                          src={ep.logoUrl}
                          alt={ep.name}
                          className="w-9 h-9 rounded-xl border border-line object-cover shrink-0"
                        />
                      ) : (
                        <span
                          className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-xs font-bold"
                          style={brandBadgeStyle(ep.brandColor || '#D95D39')}
                        >
                          {[...ep.name][0] || '端'}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-stone-900 truncate">{ep.name}</span>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: ep.brandColor || '#D95D39' }}
                            title={ep.brandColor}
                          />
                        </div>
                        {ep.techStack && <p className="text-xs text-stone-600 break-words">技术栈备注：{ep.techStack}</p>}
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-[10px] text-stone-400">{ep.code}</span>
                          <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${kindMeta?.cls || 'bg-stone-100 text-stone-700 border-stone-200'}`}>
                            {kindMeta?.label || ep.kind}
                          </span>
                          {ep.viewportWidth && ep.viewportHeight ? (
                            <span className="font-mono text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {ep.viewportWidth}×{ep.viewportHeight}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button size="xs" icon={Edit3} onClick={() => openEditor(ep)}>
                        <span>编辑产品端</span>
                      </Button>
                      <Button
                        variant="danger"
                        icon={Trash2}
                        iconOnly
                        onClick={() => void handleDelete(ep)}
                        title="删除产品端"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-canvas border border-line/80 px-3 py-2 space-y-1.5">
                    {(() => {
                      const boundTpl = templates.find(
                        (t) => t.id === ep.templateId || t.slug === ep.templateId
                      );
                      return (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold text-stone-400 uppercase tracking-wider">
                            行业原型 SOP 模板
                          </span>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                              boundTpl
                                ? 'bg-brand-soft text-brand-ink border border-brand-border'
                                : 'bg-stone-100 text-stone-400'
                            }`}
                          >
                            {boundTpl ? boundTpl.name : '未绑定（自由生成）'}
                          </span>
                        </div>
                      );
                    })()}
                    {ep.description ? (
                      <p className="text-[11px] text-stone-600 leading-relaxed line-clamp-2 pt-1 border-t border-line/60">
                        {ep.description}
                      </p>
                    ) : (
                      <p className="text-[10.5px] text-stone-400 pt-1 border-t border-line/60">
                        尚未补充端定位与已支持功能，点击「编辑端」可用内置 AI 一键归纳
                      </p>
                    )}
                    {((ep.targetUsers && ep.targetUsers.length > 0) || ep.supportedFeatures) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {(ep.targetUsers ?? []).slice(0, 4).map((role) => (
                          <span
                            key={role}
                            className="rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-stone-600"
                          >
                            {role}
                          </span>
                        ))}
                        {ep.supportedFeatures && (
                          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            已记录 {ep.supportedFeatures.split(/\r?\n/).filter(Boolean).length} 项核心功能
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <ModalFrame
          title={editing === 'new' ? '新增产品端' : `编辑产品端 · ${editing.name}`}
          onClose={closeEditor}
        >
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">产品端名称 *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：消费者小程序端"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">产品端编码</label>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="例如：mp-consumer"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-semibold text-stone-700">
                  页面编号前缀（自动编号用，如 C / M / OP / SP）
                </label>
                <input
                  type="text"
                  value={codePrefix}
                  onChange={(e) => setCodePrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="留空按产品端形态自动推导；配置后新建页自动生成 C-001-v1"
                  maxLength={12}
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">产品端形态（支持预设或自定义）</label>
                <div className="flex gap-1.5">
                  <select
                    value={
                      ['miniprogram', 'h5', 'mobile', 'desktop', 'tablet', 'car_hmi', 'pos', 'dashboard', 'iot_screen'].includes(kind)
                        ? kind
                        : '__custom__'
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      // v2.13: picking 「其他自定义形态」 must switch to the free-text field (it used to snap back).
                      setKind(v === '__custom__' ? '' : v);
                    }}
                    className="flex-1 rounded-xl border border-line bg-white px-2.5 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    <option value="miniprogram">小程序 (miniprogram)</option>
                    <option value="h5">H5 移动网页 (h5)</option>
                    <option value="mobile">移动端 App (mobile)</option>
                    <option value="desktop">桌面管理后台 (desktop)</option>
                    <option value="tablet">平板端 (tablet)</option>
                    <option value="car_hmi">车机横屏 (car_hmi)</option>
                    <option value="pos">POS 收银屏 (pos)</option>
                    <option value="dashboard">大屏看板 (dashboard)</option>
                    <option value="iot_screen">智能硬件屏 (iot_screen)</option>
                    <option value="__custom__">其他自定义形态…</option>
                  </select>
                  {!['miniprogram', 'h5', 'mobile', 'desktop', 'tablet', 'car_hmi', 'pos', 'dashboard', 'iot_screen'].includes(kind) && (
                    <input
                      type="text"
                      value={kind}
                      onChange={(e) => setKind(e.target.value.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase())}
                      placeholder="英文标识，如 watch"
                      autoFocus
                      className="w-36 rounded-xl border border-line px-2.5 py-2 text-xs font-mono"
                    />
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">产品端品牌色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#D95D39'}
                    onChange={(e) => setBrandColor(e.target.value)}
                    className="w-9 h-9 rounded-lg border border-line cursor-pointer p-0.5 bg-white"
                  />
                  <input
                    type="text"
                    value={brandColor}
                    onChange={(e) => setBrandColor(e.target.value)}
                    className="flex-1 rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-line bg-canvas/60 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-stone-700">
                  预览视口分辨率与设备外框（留 0 则按产品端形态自动适配）
                </label>
                <div className="flex flex-wrap gap-1">
                  {[
                    { label: '自动默认', w: 0, h: 0, frame: 'auto' as const },
                    { label: '手机 390×844', w: 390, h: 844, frame: 'phone' as const },
                    { label: '平板/POS 1024×768', w: 1024, h: 768, frame: 'tablet' as const },
                    { label: '车机 1280×720', w: 1280, h: 720, frame: 'tablet' as const },
                    { label: '大屏 1920×1080', w: 1920, h: 1080, frame: 'none' as const },
                    { label: '硬件屏 320×480', w: 320, h: 480, frame: 'phone' as const },
                  ].map((preset) => (
                    <Button
                      key={preset.label}
                      onClick={() => {
                        setViewportWidth(preset.w);
                        setViewportHeight(preset.h);
                        setDeviceFrame(preset.frame);
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <span className="block text-[10.5px] text-stone-500 mb-0.5">宽度 (px)</span>
                  <input
                    type="number"
                    min={0}
                    max={7680}
                    value={viewportWidth}
                    onChange={(e) => setViewportWidth(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <span className="block text-[10.5px] text-stone-500 mb-0.5">高度 (px)</span>
                  <input
                    type="number"
                    min={0}
                    max={4320}
                    value={viewportHeight}
                    onChange={(e) => setViewportHeight(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <span className="block text-[10.5px] text-stone-500 mb-0.5">预览外框样式</span>
                  <select
                    value={deviceFrame}
                    onChange={(e) => setDeviceFrame(e.target.value as typeof deviceFrame)}
                    className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="auto">自动按产品端推导</option>
                    <option value="phone">手机圆角外壳</option>
                    <option value="tablet">平板/横屏窄框</option>
                    <option value="none">纯画布无外框</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-stone-700">产品端 Logo（上传图片或粘贴 URL）</label>
              <div className="flex items-center gap-2.5">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Logo 预览"
                    className="w-9 h-9 rounded-xl border border-line object-cover shrink-0 bg-white"
                  />
                ) : (
                  <span
                    className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-xs font-bold"
                    style={brandBadgeStyle(/^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#D95D39')}
                  >
                    {[...(name || '端')][0]}
                  </span>
                )}
                <input
                  type="text"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://... 或点击右侧上传本地图片"
                  className="flex-1 rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                />
                <label className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas hover:bg-stone-100 px-3 py-2 text-xs font-medium text-stone-700 cursor-pointer shrink-0">
                  <span>上传</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleUploadEndpointLogo}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-stone-700">
                绑定行业原型 SOP 模板（固化页面样式，AI 只需按需求字段填充）
              </label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                <option value="">不绑定模板（由 Agent 自由设计）</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    [{tpl.industry.toUpperCase()} · {tpl.endpointKind}] {tpl.name}
                  </option>
                ))}
              </select>
              {(() => {
                const selectedTpl = templates.find((t) => t.id === templateId);
                if (!selectedTpl) return null;
                return (
                  <div className="rounded-xl bg-canvas border border-line px-3 py-2 text-[11px] text-stone-600 space-y-1">
                    <div className="font-semibold text-stone-800">{selectedTpl.description}</div>
                    <div className="whitespace-pre-wrap text-stone-500 leading-relaxed line-clamp-4">
                      {selectedTpl.sopRules}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Endpoint Business Profile + Built-in AI Synthesizer */}
            <div className="rounded-xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/50 via-white to-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>端业务画像（自动透传给 Agent 设计原型与页面）</span>
                  </div>
                  <p className="text-[10.5px] text-stone-500 mt-0.5">
                    补充定位、角色、已有功能与导航骨架后，Agent 画页面不会重复造轮子或破坏导航一致性
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {hasAiUndo && (
                    <button
                      type="button"
                      onClick={() => {
                        const live = liveProfileRef.current;
                        const setters = {
                          description: setDescription,
                          targetUsersText: setTargetUsersText,
                          supportedFeatures: setSupportedFeatures,
                          navigationNotes: setNavigationNotes,
                        };
                        for (const [k, entry] of aiAppliedRef.current.entries()) {
                          if (live[k] === entry.applied) setters[k](entry.before);
                        }
                        aiAppliedRef.current = new Map();
                        setHasAiUndo(false);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-800 underline underline-offset-2 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>撤销 AI</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void handleAiPolishProfile('fill_empty')}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 text-[11px] font-semibold text-white transition disabled:opacity-50 cursor-pointer"
                    title="只补全空白画像字段，不覆盖人工已写内容"
                  >
                    {aiLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    <span>AI 补全空白</span>
                  </button>
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() => void handleAiPolishProfile('refresh_all')}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
                    title="扫描该端最新需求与原型页面，全面归纳更新端画像"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>从需求/页面全面更新</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-stone-700">端定位简介</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="例如：面向入驻服务商的 PC 经营后台，负责接单履约、月度对账与结算提现"
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-stone-700">面向角色（顿号或逗号分隔）</label>
                <input
                  type="text"
                  value={targetUsersText}
                  onChange={(e) => setTargetUsersText(e.target.value)}
                  placeholder="如：服务商管理员、服务商财务"
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                />
                {splitRoleTokens(targetUsersText).length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {splitRoleTokens(targetUsersText).map((role, idx, arr) => (
                      <span
                        key={`${role}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-indigo-800"
                      >
                        <span>{role}</span>
                        <button
                          type="button"
                          onClick={() => setTargetUsersText(arr.filter((_, i) => i !== idx).join('、'))}
                          className="text-indigo-400 hover:text-rose-600 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-stone-700">
                  已支持核心功能（1. 编号清单）
                </label>
                <textarea
                  rows={3}
                  value={supportedFeatures}
                  onChange={(e) => setSupportedFeatures(e.target.value)}
                  placeholder={'1. 订单接单与派单管理\n2. 月度对账单核对与异议申诉\n3. 结算单确认与打款记录'}
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-stone-700">
                  主导航 / 页面骨架说明（可选）
                </label>
                <textarea
                  rows={2}
                  value={navigationNotes}
                  onChange={(e) => setNavigationNotes(e.target.value)}
                  placeholder="例如：左侧固定导航（工作台 / 订单管理 / 财务对账 / 结算单 / 店铺设置），顶部含通知与账号菜单"
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-stone-700">
                  预设标准目录清单（每行一条，新建/编辑页面与 AI 生成时自动下拉联想）
                </label>
                <textarea
                  rows={4}
                  value={presetMenuPathsText}
                  onChange={(e) => setPresetMenuPathsText(e.target.value)}
                  placeholder={
                    kind === 'desktop'
                      ? '维修服务 / 维修服务类目\n维修服务 / 区域与上门费规则\n订单中心 / 维修订单管理\n财务结算 / 师傅结算单'
                      : '首页 / 家庭维修\n订单 / 维修履约\n我的 / 服务包\n我的 / 常用地址\n公共 / 通用组件页'
                  }
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
                />
                <p className="text-[10.5px] text-stone-400">
                  {kind === 'desktop'
                    ? 'PC 后台建议按「一级菜单 / 二级菜单」维护；'
                    : '小程序 / App 建议按「底部 Tab / 业务模块」两级维护（如 首页 / 家庭维修），避免按多层跳转路径嵌套。'}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={closeEditor}>
                取消
              </Button>
              <Button variant="primary" loading={saving} type="submit" disabled={saving}>
                <span>保存产品端配置</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}
    </div>
  );
}

// ============================================================================
// Tab 4: 术语、角色与约束 (specs)
// ============================================================================
