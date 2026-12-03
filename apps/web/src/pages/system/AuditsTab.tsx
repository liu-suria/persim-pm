import type { AuditLogRecord } from '@persim/shared';
import { useEffect, useRef, useState } from 'react';

import { Activity, Loader2, RefreshCw } from 'lucide-react';

import { api } from '../../lib/api';

import { Button } from '../../components/ui/Button';
import { formatPreciseTime } from '../../lib/format';
import { errorText } from '@persim/shared';


// ============================================================================
// Tab 3: 系统审计日志 (audits)
// ============================================================================
const auditObjects: Record<string, string> = {
  project: '项目', dev_token: '研发令牌', review_agent_token: '个人令牌', device_credential: '设备凭据',
  endpoint: '产品端', project_member: '项目成员', member: '成员', user: '账号', workbench_user: '工作台账号',
  api_contract: '接口契约', dev_issue: '联调问题', work_order: '协作工单', annotation: '评论',
  annotations: '评论', requirement: '需求', requirement_prd: '需求文档', page: '原型页面', page_link: '页面连线',
  integration: '集成配置', review_snapshot: '发布快照', guest_link: '分享链接', prompt_template: '提示词模板',
  knowledge_rule: '知识规则', project_spec: '项目规范', spec: '项目规范', dictionaries: '项目字典',
  status_config: '状态配置', system_settings: '系统配置', ui_library: '界面库', review_verdict: '评审表态',
  lesson: '复盘经验', work_order_lesson: '工单经验', workbench_standard: '工作台规范', auth: '账号',
};
const auditVerbs: Record<string, string> = {
  create: '创建', created: '创建', update: '更新', updated: '更新', upsert: '保存', delete: '删除',
  deleted: '删除', revoked: '撤销', revoke: '撤销', accepted: '验收', reopened: '重新打开',
  activated: '启用', acked: '确认', rotated: '更换', restored: '恢复', trashed: '移入回收站',
  purged: '永久删除', rollback: '回滚', reset: '重置', issued: '签发', published: '发布',
  login: '登录', login_failed: '登录失败', password_changed: '修改密码', '2fa_enabled': '启用两步验证',
  '2fa_disabled': '关闭两步验证', to_work_order: '转为协作工单', domain_provisioned: '启用评审站域名',
  domain_unbound: '解绑评审站域名', rename: '修改编码', migrate: '迁移', adopt: '采纳', dismiss: '忽略',
};

type AuditSearch = { projectId?: string; entityType?: string; entityId?: string; actor?:string; action?:string; from?:string; to?:string };
export function AuditsTab({object}: {
  object?: AuditSearch;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [input,setInput] = useState<AuditSearch>(object ?? {});
  const [search,setSearch] = useState<AuditSearch>(object ?? {});
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState('');
  const [next,setNext] = useState<string|null>(null);
  const generation = useRef(0);

  async function loadLogs(cursor?:string) {
    const token = ++generation.current;
    setLoading(true);
    setError('');
    if (!cursor) { setLogs([]); setNext(null); }
    try {
      const page = await api.searchAuditLogs({...search,...(cursor ? {cursor} : {})});
      if (token !== generation.current) return;
      setLogs(previous => cursor ? [...previous,...page.logs] : page.logs);
      setNext(page.nextCursor);
    } catch (err) {
      if (token === generation.current) setError(errorText(err, '加载审计日志失败'));
    } finally {
      if (token === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    void loadLogs();
    return () => { generation.current++; };
  }, [search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">系统审计日志（最近 50 条）</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            完整追踪登录认证、里程碑确认、成员权限变更、开发令牌颁发与系统配置修改。
          </p>
        </div>
        <Button onClick={() => void loadLogs()} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 text-brand ${loading ? 'animate-spin' : ''}`} />
          <span>刷新日志</span>
        </Button>
      </div>

      {!object && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {event.preventDefault();setSearch({...input});}}>
        <label className="text-xs">对象类型<select className="block rounded border p-2" value={input.entityType ?? ''} onChange={e=>setInput({...input,entityType:e.target.value})}>
          <option value="">全部类型</option>{Object.entries(auditObjects).map(([key,name])=><option key={key} value={key}>{name} · {key}</option>)}</select></label>
        <label className="text-xs">对象 ID<input className="block rounded border p-2" value={input.entityId ?? ''} onChange={e=>setInput({...input,entityId:e.target.value})}/></label>
        <label className="text-xs">项目 ID<input className="block rounded border p-2" value={input.projectId ?? ''} onChange={e=>setInput({...input,projectId:e.target.value})}/></label>
        {([['actor','操作人'],['action','操作编码'],['from','起始日期（UTC）'],['to','结束日期（UTC）']] as const).map(([key,label])=><label key={key} className="text-xs">{label}<input type={key==='from'||key==='to'?'date':'text'} className="block rounded border p-2" value={input[key]??''} onChange={e=>setInput({...input,[key]:e.target.value})}/></label>)}
        <Button type="submit">检索审计</Button>
      </form>}
      <a className="inline-flex rounded border px-3 py-1 text-sm text-brand-ink" download href={'/api/audit-logs?'+new URLSearchParams({...search,format:'csv'})}>导出当前检索的 CSV</a>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {loading && !logs.length ? (
        <div className="rounded-2xl border border-line bg-white p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载审计日志...
        </div>
      ) : error && !logs.length ? null : logs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-2">
          <Activity className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">暂无审计日志记录</div>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-white overflow-hidden">
          <div className="divide-y divide-line/70">
            {logs.map((log) => {
              const payloadSummary =
                log.payload && Object.keys(log.payload).length > 0
                  ? JSON.stringify(log.payload)
                  : '';
              const [resource, verb] = log.action.split('.');
              const object = auditObjects[log.entityType] || auditObjects[resource];
              return (
                <div
                  key={log.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-canvas/60 transition"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md bg-brand-soft text-brand-ink border border-brand-border">
                        {auditVerbs[verb] || '操作记录'}
                      </span>
                      <span className="text-xs font-semibold text-stone-800">{log.actor}</span>
                      <span className="text-[11px] text-stone-400">
                        {object || '记录对象'} · <span className="font-mono">{log.entityId}</span>
                      </span>
                    </div>
                    <details className="text-xs text-stone-500">
                      <summary className="cursor-pointer">审计详情</summary>
                      <p>操作编码：{log.action} · 对象类型：{log.entityType}</p>
                      {payloadSummary && <pre className="whitespace-pre-wrap break-all">{payloadSummary}</pre>}
                    </details>
                  </div>
                  <div className="text-[11px] font-mono text-stone-400 shrink-0">
                    {formatPreciseTime(log.createdAt, '—')}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {next && <Button disabled={loading} onClick={()=>void loadLogs(next)}>加载更早记录</Button>}
    </div>
  );
}
