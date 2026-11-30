import { PortableExport } from './PortableExport';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlink,
  X,
  XCircle,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { api, type ProvisionJob } from '../../lib/api';
import { PRESET_COLORS } from "./shared";
import { Button } from '../../components/ui/Button';
import { LogoUploadField } from '../../components/LogoUploadField';
import { useConfigAccess } from '../../components/workbench-access';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';

function buildHttpsUrl(domain: string): string {
  const trimmed = domain.trim();
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function ProfileAndBrandTab({
  project,
  onProjectUpdated,
  onProjectDeleted,
  onNotify,
}: {
  project: ProjectSummary;
  onProjectUpdated: (project: ProjectSummary) => void;
  onProjectDeleted?: (projectId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const { config: canConfigure } = useConfigAccess();
  const [timeZone, setTimeZone] = useState(project.timeZone || 'UTC');
  const [name, setName] = useState(project.name);
  const [company, setCompany] = useState(project.company || '');
  const [summary, setSummary] = useState(project.summary || '');
  const [brandColor, setBrandColor] = useState(project.brandColor || '#D95D39');
  const [logoUrl, setLogoUrl] = useState(project.logoUrl || '');
  const [requirementCodePrefix, setRequirementCodePrefix] = useState(
    project.requirementCodePrefix || ''
  );
  const [saving, setSaving] = useState(false);
  const [aiPolishingSummary, setAiPolishingSummary] = useState(false);
  const [aiSummaryUndo, setAiSummaryUndo] = useState<{ before: string; applied: string } | null>(null);
  const aiSessionRef = useRef(0);
  const liveSummaryRef = useRef(summary);
  liveSummaryRef.current = summary;
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // 4-Step Formal Review Domain Provisioning state
  const [domainInput, setDomainInput] = useState(project.publicDomain || '');
  const [provisioning, setProvisioning] = useState(false);
  const [provisionJob, setProvisionJob] = useState<ProvisionJob | null>(null);
  const [unbinding, setUnbinding] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    setTimeZone(project.timeZone || 'UTC');
    setName(project.name);
    setCompany(project.company || '');
    setSummary(project.summary || '');
    setBrandColor(project.brandColor || '#D95D39');
    setLogoUrl(project.logoUrl || '');
    setRequirementCodePrefix(project.requirementCodePrefix || '');
    setDomainInput(project.publicDomain || '');
  }, [project.id, project.timeZone, project.name, project.company, project.summary, project.brandColor, project.logoUrl, project.publicDomain, project.requirementCodePrefix]);

  const profileDirty =
    timeZone !== (project.timeZone || 'UTC') ||
    name !== project.name ||
    company !== (project.company || '') ||
    summary !== (project.summary || '') ||
    brandColor !== (project.brandColor || '#D95D39') ||
    logoUrl !== (project.logoUrl || '') ||
    requirementCodePrefix !== (project.requirementCodePrefix || '');
  useUnsavedChangesGuard(`project-profile:${project.id}`, profileDirty, '项目档案');

  useEffect(() => {
    stopPolling();
    setProvisioning(false);
    setProvisionJob(null);
    aiSessionRef.current += 1;
    setAiPolishingSummary(false);
    setAiSummaryUndo(null);
  }, [project.id, stopPolling]);

  const refreshProjectFromServer = useCallback(
    async (fallbackPublicDomain: string | null) => {
      try {
        const list = await api.listProjects();
        const fresh = list.find((p) => p.id === project.id);
        if (fresh) {
          onProjectUpdated(fresh);
          return;
        }
      } catch {
        // Fallback below
      }
      onProjectUpdated({ ...project, publicDomain: fallbackPublicDomain });
    },
    [project, onProjectUpdated]
  );

  const handleStartProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = domainInput.trim();
    if (!trimmed) {
      onNotify('请先输入评审站域名（如 review.example.com）', 'error');
      return;
    }
    stopPolling();
    setProvisioning(true);
    setProvisionJob(null);
    try {
      const initialJob = await api.provisionProjectDomain(project.id, trimmed);
      if (!mountedRef.current) return;
      setProvisionJob(initialJob);

      if (initialJob.status === 'succeeded') {
        setProvisioning(false);
        await refreshProjectFromServer(initialJob.domain);
        onNotify(`评审站域名 ${initialJob.domain} 已验证并启用`, 'success');
        return;
      }
      if (initialJob.status === 'failed') {
        setProvisioning(false);
        onNotify(initialJob.error || '域名配置未生效，已自动回滚', 'error');
        return;
      }

      const targetProjectId = project.id;
      const targetJobId = initialJob.jobId;
      pollTimerRef.current = window.setInterval(() => {
        void (async () => {
          try {
            const latest = await api.getDomainProvisionJob(targetProjectId, targetJobId);
            if (!mountedRef.current) return;
            setProvisionJob(latest);
            if (latest.status === 'succeeded') {
              stopPolling();
              setProvisioning(false);
              await refreshProjectFromServer(latest.domain);
              onNotify(`评审站域名 ${latest.domain} 已验证并启用`, 'success');
            } else if (latest.status === 'failed') {
              stopPolling();
              setProvisioning(false);
              onNotify(latest.error || '域名配置未生效，已自动回滚', 'error');
            }
          } catch (err) {
            if (!mountedRef.current) return;
            stopPolling();
            setProvisioning(false);
            onNotify(err instanceof Error ? err.message : '轮询域名配置进度失败', 'error');
          }
        })();
      }, 800);
    } catch (err) {
      if (!mountedRef.current) return;
      setProvisioning(false);
      onNotify(err instanceof Error ? err.message : '启动域名验证失败', 'error');
    }
  };

  const handleUnbindDomain = async () => {
    if (!project.publicDomain) return;
    if (
      !(await confirmMessage(
        `确定解除评审站域名「${project.publicDomain}」的绑定吗？解除后外部访客将无法通过该域名访问本项目。`
      ))
    ) {
      return;
    }
    stopPolling();
    setUnbinding(true);
    try {
      await api.unbindProjectDomain(project.id);
      setProvisionJob(null);
      setDomainInput('');
      await refreshProjectFromServer(null);
      onNotify('已解除评审站域名绑定', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '解除绑定失败', 'error');
    } finally {
      setUnbinding(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('项目名称不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.updateProject(project.id, {
        ...(canConfigure && timeZone !== (project.timeZone || 'UTC') && { timeZone: timeZone.trim() }),
        name: name.trim(),
        company: company.trim(),
        summary: summary.trim(),
        brandColor,
        logoUrl: logoUrl.trim() || null,
        requirementCodePrefix: requirementCodePrefix.trim().toUpperCase(),
      });
      onProjectUpdated(updated);
      onNotify('基础档案与品牌配置已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async () => {
    const nextStatus = project.status === 'archived' ? 'active' : 'archived';
    if (nextStatus === 'archived' && !(await confirmMessage(`归档项目「${project.name}」？项目将移出进行中列表，可在已归档项目中恢复。`, { confirmLabel: '归档项目', danger: true }))) return;
    setArchiving(true);
    try {
      await api.setProjectArchived(project.id, nextStatus === 'archived');
      const updated = { ...project, status:nextStatus } as ProjectSummary;
      onProjectUpdated(updated);
      onNotify(
        nextStatus === 'archived' ? `项目「${project.name}」已归档` : `项目「${project.name}」已恢复为进行中`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新项目状态失败', 'error');
    } finally {
      setArchiving(false);
    }
  };

  const handleDeleteProject = async () => {
    // v2.14.1: moving to the trash is reversible → a plain confirm; typing the name is kept for the
    // irreversible purge in the trash.
    const ok = await confirmMessage(`把「${project.name}」移入回收站？\n评审站随之停止对外访问，可在「全部项目 → 回收站」恢复。`, {
      confirmLabel: '移入回收站',
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.deleteProject(project.id);
      onProjectDeleted?.(project.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除项目失败', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PortableExport key={project.id} projectId={project.id} slug={project.slug}/>
      {/* Project Basic Profile & Brand Form */}
      <form
        onSubmit={handleSave}
        className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5 shadow-2xs"
      >
        <div>
          <h2 className="text-sm font-semibold text-stone-900">项目基本信息与视觉标识</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            配置项目名称、所属公司、简介、品牌主题色与评审站 Logo。
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">项目名称 *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">所属公司 / 业务线</label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="例如：某某科技 · 研发中心"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <label className="space-y-1.5 text-xs font-semibold text-stone-700">
            项目时区
            <input className="block w-full rounded-xl border border-line px-3 py-2" required list="project-time-zones"
              value={timeZone} disabled={!canConfigure} onChange={e => setTimeZone(e.target.value)} placeholder="Asia/Shanghai" />
            <datalist id="project-time-zones">{['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])].map(zone => <option key={zone} value={zone} />)}</datalist>
            <span className="block font-normal">新观察计划使用这个时区，已登记的计划沿用登记时的时区。</span>
          </label>

          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">
              需求编号前缀（可选，留空自动沿用项目已有前缀如 APP）
            </label>
            <input
              type="text"
              value={requirementCodePrefix}
              onChange={(e) =>
                setRequirementCodePrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))
              }
              placeholder="例如：REQ（新建需求将自动生成 REQ-01、REQ-02...）"
              className="w-full sm:w-80 rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 font-mono text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-stone-700">
                项目简介（同步展示在评审站登录页左侧品牌区与首页，并自动注入 Agent 与内置 AI 上下文）
              </label>
              <div className="flex items-center gap-2">
                {aiSummaryUndo && summary === aiSummaryUndo.applied && (
                  <button
                    type="button"
                    onClick={() => {
                      if (liveSummaryRef.current === aiSummaryUndo.applied) {
                        setSummary(aiSummaryUndo.before);
                      }
                      setAiSummaryUndo(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-stone-800 underline underline-offset-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>撤销 AI 生成</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={aiPolishingSummary}
                  onClick={async () => {
                    const session = ++aiSessionRef.current;
                    const startSummary = liveSummaryRef.current;
                    setAiPolishingSummary(true);
                    try {
                      const res = await api.polishProjectSummary(project.id, {
                        currentSummary: startSummary,
                      });
                      if (session !== aiSessionRef.current) return;
                      if (liveSummaryRef.current !== startSummary) {
                        onNotify('你在等待期间手动修改了简介，已保留你的修改', 'info');
                        return;
                      }
                      setAiSummaryUndo({ before: startSummary, applied: res.summary });
                      setSummary(res.summary);
                      onNotify(`已由内置 AI（${res.model}）汇总多端与需求生成项目简介，确认后请点击保存`, 'success');
                    } catch (err) {
                      if (session !== aiSessionRef.current) return;
                      onNotify(err instanceof Error ? err.message : '内置 AI 生成项目简介失败', 'error');
                    } finally {
                      if (session === aiSessionRef.current) setAiPolishingSummary(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
                  title="自动读取项目下全部业务端、核心需求与项目规范，归纳高密度项目简介"
                >
                  {aiPolishingSummary ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{aiPolishingSummary ? 'AI 归纳中…' : '内置 AI 生成/润色简介'}</span>
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="一句话或多行描述项目定位、业务范围与核心交付价值，将随项目品牌色一起展示在评审站登录页左侧..."
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none leading-relaxed"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-stone-700">项目品牌色</label>
            <div className="flex flex-wrap items-center gap-2">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setBrandColor(hex)}
                  className={`w-7 h-7 rounded-full transition ${
                    brandColor.toLowerCase() === hex.toLowerCase()
                      ? 'ring-2 ring-offset-2 ring-stone-900 scale-105'
                      : 'hover:scale-105'
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={hex}
                />
              ))}
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : '#D95D39'}
                onChange={(e) => setBrandColor(e.target.value)}
                className="w-8 h-8 rounded-lg border border-line cursor-pointer p-0.5 bg-white"
              />
              <span className="font-mono text-xs text-stone-500">{brandColor}</span>
            </div>
          </div>

          <LogoUploadField
            label="自定义评审站 Logo（可选，支持填写 URL 或手动上传，留空自动生成带勾选徽章的 SVG 品牌标）"
            value={logoUrl}
            onChange={setLogoUrl}
            onNotify={onNotify}
          />
        </div>

        <div className="flex justify-end pt-3 border-t border-line/70">
          <Button
            variant="primary"
            icon={Save}
            loading={saving}
            type="submit"
            disabled={saving || project.status === 'archived'}
            title={project.status === 'archived' ? '项目已只读归档，请先恢复项目后再保存修改' : undefined}
          >
            <span>保存基础档案</span>
          </Button>
        </div>
      </form>

      {/* Dedicated 4-Step Formal Review Domain Provisioning Card */}
      <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
              <Globe className="w-4 h-4 text-brand" />
              <span>评审站域名配置（自动验证生效）</span>
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              为本项目绑定独立 HTTPS 评审站域名，自动校验 DNS、热加载反向代理、签发证书并验证租户隔离。
            </p>
          </div>
          {project.publicDomain ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>HTTPS 已生效</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-500">
              未绑定独立域名
            </span>
          )}
        </div>

        {/* Current Bound Domain Banner */}
        {project.publicDomain && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-medium text-emerald-800/80">当前生效的评审站地址</div>
              <a
                href={buildHttpsUrl(project.publicDomain)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-900 hover:text-brand transition break-all"
              >
                <span>{buildHttpsUrl(project.publicDomain)}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={buildHttpsUrl(project.publicDomain)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold transition"
              >
                <span>打开评审站</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <Button
                variant="danger"
                icon={Unlink}
                loading={unbinding}
                disabled={unbinding || provisioning}
                onClick={() => void handleUnbindDomain()}
              >
                <span>解除绑定</span>
              </Button>
            </div>
          </div>
        )}

        {/* Domain Input & Trigger Form */}
        <form onSubmit={handleStartProvision} className="space-y-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Globe className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                disabled={provisioning}
                placeholder="review.example.com"
                className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white disabled:opacity-60 pl-9 pr-3 py-2 text-xs font-mono text-stone-900 focus:border-brand focus:outline-none"
              />
            </div>
            <Button
              variant="primary"
              icon={ShieldCheck}
              loading={provisioning}
              className="shrink-0"
              type="submit"
              disabled={provisioning || !domainInput.trim()}
            >
              <span>{provisioning ? '正在自动验证与签发...' : '验证并启用评审站域名'}</span>
            </Button>
          </div>
          <p className="text-[11px] text-stone-500 leading-relaxed">
            请先在 DNS 添加 A 记录指向服务器 IP，点击「验证并启用评审站域名」将自动完成 DNS 校验、反代热加载、HTTPS 证书签发与隔离验证，全部生效后才会保存。
          </p>
        </form>

        {/* 4-Step Live Progress Stepper */}
        {provisionJob && (
          <div className="rounded-xl border border-line bg-canvas/70 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line/80">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-stone-800">自动部署进度</span>
                <span className="font-mono text-[11px] text-stone-500">{provisionJob.domain}</span>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                  provisionJob.status === 'succeeded'
                    ? 'bg-emerald-100 text-emerald-800'
                    : provisionJob.status === 'failed'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-brand-soft text-brand-ink'
                }`}
              >
                {provisionJob.status === 'succeeded'
                  ? '全部通过 · 已生效'
                  : provisionJob.status === 'failed'
                    ? '验证失败 · 已回滚'
                    : '执行中...'}
              </span>
            </div>

            <ol className="space-y-3">
              {provisionJob.steps.map((step, idx) => (
                <li key={step.id} className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    {step.status === 'running' ? (
                      <span className="w-5 h-5 rounded-full bg-brand-soft border border-brand-border flex items-center justify-center">
                        <Loader2 className="w-3.5 h-3.5 text-brand animate-spin" />
                      </span>
                    ) : step.status === 'done' ? (
                      <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    ) : step.status === 'error' ? (
                      <span className="w-5 h-5 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
                        <X className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    ) : (
                      <span className="w-5 h-5 rounded-full bg-stone-200/80 flex items-center justify-center">
                        <span className="w-2 h-2 rounded-full bg-stone-400" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] text-stone-400">0{idx + 1}</span>
                      <span
                        className={`text-xs font-semibold ${
                          step.status === 'error'
                            ? 'text-rose-700'
                            : step.status === 'done'
                              ? 'text-emerald-800'
                              : step.status === 'running'
                                ? 'text-brand-ink'
                                : 'text-stone-500'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                    {step.detail && (
                      <p
                        className={`text-[11px] mt-0.5 leading-relaxed break-words ${
                          step.status === 'error' ? 'text-rose-600' : 'text-stone-500'
                        }`}
                      >
                        {step.detail}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>

            {/* Succeeded Banner */}
            {provisionJob.status === 'succeeded' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    评审站域名 <code className="font-mono">{provisionJob.domain}</code> 已完成 HTTPS 签发与隔离校验并保存！
                  </span>
                </div>
                <a
                  href={provisionJob.publicUrl || buildHttpsUrl(provisionJob.domain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 text-xs font-semibold transition shrink-0"
                >
                  <span>立即打开评审站</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {/* Failed Banner */}
            {provisionJob.status === 'failed' && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 space-y-1">
                <div className="flex items-start gap-2 text-xs font-semibold text-rose-800">
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="break-words">{provisionJob.error || '域名验证流程失败'}</span>
                </div>
                <p className="text-[11px] text-rose-700/90 pl-6">
                  配置未生效，已自动回滚，不会保存无效域名。请根据上方报错修正后重试。
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Project Lifecycle: Archive / Restore & Danger Zone Delete */}
      <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-stone-900">项目状态与归档</h3>
            <p className="text-xs text-stone-500 mt-0.5">
              {project.status === 'archived'
                ? '当前项目处于只读归档状态，可随时恢复为进行中。'
                : '归档后项目将只读并移入「已归档」分组，保留全部需求、原型与里程碑数据。'}
            </p>
          </div>
          <button
            type="button"
            disabled={archiving}
            onClick={() => void handleToggleArchive()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
              project.status === 'archived'
                ? 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                : 'border-line bg-canvas hover:bg-subtle text-stone-700'
            }`}
          >
            {archiving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : project.status === 'archived' ? (
              <ArchiveRestore className="w-3.5 h-3.5" />
            ) : (
              <Archive className="w-3.5 h-3.5" />
            )}
            <span>{project.status === 'archived' ? '恢复项目' : '归档项目'}</span>
          </button>
        </div>

        <div className="pt-4 border-t border-rose-200/70 space-y-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-bold text-rose-800">删除项目</h4>
              <p className="text-[11px] text-rose-700/90 mt-0.5 leading-relaxed">
                项目连同需求、原型页、草稿、协作工单、评论与成员账号一起移入「全部项目 → 回收站」；在回收站里可以恢复，也可以彻底删除。
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <Button
              variant="dangerSolid"
              icon={Trash2}
              loading={deleting}
              className="shrink-0"
              disabled={deleting}
              onClick={() => void handleDeleteProject()}
            >
              <span>移入回收站</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Tab 2: 评审站与成员账号 (members)
// ============================================================================
