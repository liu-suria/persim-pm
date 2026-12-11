import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Loader2,
  Radar,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  errorText,
  type ArchitectureComplianceResult,
  type ArchitectureImpactKind,
  type ArchitectureImpactResponse,
  type ArchitectureSummaryResponse,
  type EndpointItem,
} from '@persim/shared';
import { architectureApi } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { ArchitectureFindingsAlert } from '../../../components/architecture/ArchitectureFindingsAlert';

interface ArchitectureImpactPanelProps {
  projectId: string;
  summary: ArchitectureSummaryResponse | null;
  endpoints: EndpointItem[];
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const IMPACT_KIND_OPTIONS: Array<{ value: ArchitectureImpactKind; label: string }> = [
  { value: 'entity', label: '领域实体 (entity)' },
  { value: 'adr', label: '架构决策 (adr)' },
  { value: 'capability', label: '角色能力 (capability)' },
  { value: 'endpoint', label: '产品端 (endpoint)' },
  { value: 'kpi', label: '北极星 KPI (kpi)' },
  { value: 'requirement', label: '需求 (requirement)' },
  { value: 'page', label: '原型页面 (page)' },
  { value: 'contract', label: 'API 契约 (contract)' },
  { value: 'rule', label: '业务规则 (rule)' },
  { value: 'workOrder', label: '协作工单 (workOrder)' },
];

const GROUP_KIND_LABELS: Record<string, string> = {
  requirements: '需求',
  requirement: '需求',
  pages: '原型页面',
  page: '原型页面',
  contracts: 'API 契约',
  contract: 'API 契约',
  rules: '业务规则',
  rule: '业务规则',
  workOrders: '协作工单',
  workOrder: '协作工单',
  adrs: '架构决策',
  entities: '领域实体',
  capabilities: '角色能力',
};

export function ArchitectureImpactPanel({
  projectId,
  summary,
  endpoints,
  onNotify,
}: ArchitectureImpactPanelProps) {
  const [kind, setKind] = useState<ArchitectureImpactKind>('entity');
  const [key, setKey] = useState('');
  const [endpointId, setEndpointId] = useState('');
  const [member, setMember] = useState('');
  const [checkingImpact, setCheckingImpact] = useState(false);
  const [impactResult, setImpactResult] = useState<ArchitectureImpactResponse | null>(null);

  const [checkingCompliance, setCheckingCompliance] = useState(false);
  const [complianceResult, setComplianceResult] = useState<ArchitectureComplianceResult | null>(null);

  const keySuggestions: Array<{ value: string; label: string }> = (() => {
    if (kind === 'entity') {
      return (summary?.entities ?? []).map((e) => ({ value: e.entityKey, label: `${e.entityKey} (${e.name})` }));
    }
    if (kind === 'adr') {
      return (summary?.adrs ?? []).map((a) => ({ value: a.id, label: `${a.id} (${a.title})` }));
    }
    if (kind === 'capability') {
      const seen = new Set<string>();
      const out: Array<{ value: string; label: string }> = [];
      for (const c of summary?.capabilities ?? []) {
        if (seen.has(c.actorKey)) continue;
        seen.add(c.actorKey);
        out.push({ value: c.actorKey, label: `${c.actorKey} (${c.actorName})` });
      }
      return out;
    }
    if (kind === 'endpoint') {
      return endpoints.map((ep) => ({ value: ep.id, label: `${ep.name} (${ep.code})` }));
    }
    return [];
  })();

  const handleRunImpact = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedKey = key.trim();
    if (!trimmedKey || checkingImpact) {
      if (!trimmedKey) onNotify('请输入要反查的目标标识 (key)', 'error');
      return;
    }
    setCheckingImpact(true);
    try {
      const res = await architectureApi.checkImpact(projectId, {
        kind,
        key: trimmedKey,
        ...(endpointId.trim() ? { endpointId: endpointId.trim() } : {}),
        ...(member.trim() ? { member: member.trim() } : {}),
      });
      setImpactResult(res);
    } catch (err) {
      onNotify(errorText(err, '运行影响面反查失败'), 'error');
    } finally {
      setCheckingImpact(false);
    }
  };

  const handleRunCompliance = async () => {
    if (checkingCompliance) return;
    setCheckingCompliance(true);
    try {
      const res = await architectureApi.checkCompliance(projectId);
      setComplianceResult(res);
      if (res.findings.length === 0) {
        onNotify('全项目架构合规预检通过，未发现问题', 'success');
      } else {
        onNotify(`预检完成：发现 ${res.errorCount} 个阻断项、${res.warningCount} 个提醒项`, 'info');
      }
    } catch (err) {
      onNotify(errorText(err, '运行合规预检失败'), 'error');
    } finally {
      setCheckingCompliance(false);
    }
  };

  const totalHits = impactResult
    ? impactResult.groups.reduce((sum, g) => sum + g.count, 0)
    : 0;

  return (
    <div className="space-y-4 text-xs">
      {/* Compliance Precheck Box */}
      <div className="rounded-xl border border-line bg-canvas/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 font-bold text-stone-900">
              <ShieldCheck className="w-4 h-4 text-brand" />
              <span>全项目架构合规预检</span>
            </div>
            <p className="text-[11px] text-stone-500 mt-0.5">
              一次性扫描全部需求、原型页、契约与工单，核查废弃前缀、非法状态、ADR 冲突、角色越权及战略缺口。
            </p>
          </div>
          <Button
            variant="primary"
            size="xs"
            icon={ShieldCheck}
            loading={checkingCompliance}
            onClick={() => void handleRunCompliance()}
          >
            <span>全项目架构合规预检</span>
          </Button>
        </div>

        {complianceResult && (
          <div className="space-y-2">
            {complianceResult.findings.length === 0 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 flex items-center justify-between gap-2 text-emerald-800">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>全项目架构合规预检通过，未发现阻断项或提醒项</span>
                </span>
                <span className="font-mono text-[10px] text-emerald-700/80">
                  digest: {complianceResult.policyDigest.slice(0, 12)}
                </span>
              </div>
            ) : (
              <ArchitectureFindingsAlert
                findings={complianceResult.findings}
                title={`全项目合规预检结果（阻断 ${complianceResult.errorCount} · 提醒 ${complianceResult.warningCount}）`}
              />
            )}
          </div>
        )}
      </div>

      {/* Impact Analysis Box */}
      <form onSubmit={handleRunImpact} className="rounded-xl border border-line bg-white p-4 space-y-3">
        <div className="flex items-center gap-1.5 font-bold text-stone-900">
          <Radar className="w-4 h-4 text-brand" />
          <span>影响面反查</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">对象类型 (kind)</label>
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as ArchitectureImpactKind);
                setKey('');
              }}
              className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs"
            >
              {IMPACT_KIND_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">目标标识 (key) *</label>
            {keySuggestions.length > 0 ? (
              <div className="flex gap-1.5">
                <select
                  value={keySuggestions.some((s) => s.value === key) ? key : ''}
                  onChange={(e) => setKey(e.target.value)}
                  className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs font-mono"
                >
                  <option value="">选择已有项…</option>
                  {keySuggestions.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <input
                type="text"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="输入对象 ID 或编码"
                className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs font-mono"
              />
            )}
          </div>

          <div className="sm:col-span-3">
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              {kind === 'capability' ? '限定产品端（可选）' : '成员/字段过滤（可选）'}
            </label>
            {kind === 'capability' ? (
              <select
                value={endpointId}
                onChange={(e) => setEndpointId(e.target.value)}
                className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs"
              >
                <option value="">全部产品端</option>
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={member}
                onChange={(e) => setMember(e.target.value)}
                placeholder="如状态名或字段名"
                className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs font-mono"
              />
            )}
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <Button variant="primary" size="xs" icon={Search} type="submit" loading={checkingImpact} className="w-full justify-center">
              <span>反查影响面</span>
            </Button>
          </div>
        </div>

        {checkingImpact && (
          <div className="py-4 flex items-center justify-center gap-2 text-stone-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>正在检索引用与影响范围…</span>
          </div>
        )}

        {impactResult && !checkingImpact && (
          <div className="pt-2 border-t border-line/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600">
              <span>
                反查对象：<strong className="font-mono text-stone-900">{impactResult.subject.kind}:{impactResult.subject.key}</strong>
                {impactResult.subject.title ? ` (${impactResult.subject.title})` : ''}
              </span>
              <span className="tabular-nums">共命中 {totalHits} 处引用</span>
            </div>

            <ArchitectureFindingsAlert
              findings={impactResult.findings}
              title="关联架构合规发现"
              compact
            />

            {impactResult.groups.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line bg-canvas/40 py-5 text-center text-stone-400">
                未在需求、页面、契约、规则或工单中发现相关引用。
              </div>
            ) : (
              <div className="space-y-2">
                {impactResult.groups.map((grp) => (
                  <div key={grp.kind} className="rounded-lg border border-line/80 bg-canvas/40 overflow-hidden">
                    <div className="px-3 py-1.5 bg-canvas border-b border-line/60 flex items-center justify-between text-[11px] font-semibold text-stone-700">
                      <span>{GROUP_KIND_LABELS[grp.kind] ?? grp.kind}</span>
                      <span className="tabular-nums text-stone-500">{grp.count} 项</span>
                    </div>
                    <ul className="divide-y divide-stone-100 bg-white">
                      {grp.hits.map((hit, idx) => (
                        <li key={`${hit.kind}:${hit.id}:${idx}`} className="px-3 py-2 space-y-0.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-stone-900">
                              {hit.code && <span className="font-mono text-brand-ink mr-1.5">{hit.code}</span>}
                              {hit.title || hit.id}
                            </span>
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-600">
                              {hit.locator || hit.field}
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-500">{hit.matchReason}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
