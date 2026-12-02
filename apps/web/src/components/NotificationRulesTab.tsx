import { builtinReviewStatusLabel } from '@persim/shared';
import { confirmMessage } from './ui/feedback';
import { useCallback, useEffect, useState } from 'react';
import { Bell, Loader2, RotateCcw, Save } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { api, type ProjectMemberRole } from '../lib/api';
import { Button } from './ui/Button';

interface NotificationRulesConfig {
  options: {
    excludeActor: boolean;
    enableStatusNotify: boolean;
    enableDocUpdateNotify: boolean;
    enableAnnotationNotify: boolean;
  };
  statusRules: Record<string, ProjectMemberRole[]>;
  eventRules: Record<string, ProjectMemberRole[]>;
}

const ROLE_COLUMNS: Array<{ id: ProjectMemberRole; label: string }> = [
  { id: 'admin', label: '管理员' },
  { id: 'pm', label: '产品' },
  { id: 'designer', label: '设计' },
  { id: 'fullstack', label: '全栈' },
  { id: 'frontend', label: '前端' },
  { id: 'backend', label: '后端' },
  { id: 'qa', label: '测试' },
  { id: 'customer', label: '客户' },
];

const STATUS_ROWS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'draft', label: builtinReviewStatusLabel('draft'), desc: '需求退回或待梳理' },
  { key: 'organizing', label: builtinReviewStatusLabel('organizing'), desc: '产品细化方案阶段' },
  { key: 'designing', label: builtinReviewStatusLabel('designing'), desc: '进入 UI/UX 设计阶段' },
  { key: 'ready', label: '可开发', desc: '定稿交付，研发与测试介入' },
  { key: 'queued', label: '排期中', desc: '已排期等待研发启动' },
  { key: 'in_progress', label: builtinReviewStatusLabel('in_progress'), desc: '研发编码实现阶段' },
  { key: 'testing', label: builtinReviewStatusLabel('testing'), desc: '研发提测，测试介入验证' },
  { key: 'defect', label: '缺陷修复', desc: '测试发现 Bug 打回研发' },
  { key: 'retest', label: '待复测', desc: '缺陷已修复，等待测试复测' },
  { key: 'regression', label: builtinReviewStatusLabel('regression'), desc: '发版前全量回归测试' },
  { key: 'accepting', label: builtinReviewStatusLabel('accepting'), desc: '测试通过，等待产品/业务验收' },
  { key: 'done', label: builtinReviewStatusLabel('done'), desc: '验收通过并正式完成' },
  { key: 'deprecated', label: builtinReviewStatusLabel('deprecated'), desc: '需求/页面取消或废弃' },
];

const EVENT_ROWS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'requirement_updated', label: '需求 PRD 定稿更新', desc: '定稿发布新版本 PRD 文档时' },
  { key: 'page_updated', label: '原型页面定稿更新', desc: '定稿发布新版本原型页面时' },
  { key: 'review_annotation', label: '新增评论', desc: '评审站提交新评论或画布打点时' },
  { key: 'review_annotation_comment', label: '评论新回复', desc: '评论下产生新评论回复时' },
  { key: 'dev_issue_created', label: '联调问题', desc: '研发/测试提出接口或需求疑问时' },
  { key: 'version_status_changed', label: '版本状态变更', desc: '产品版本规划/开发/发布状态变更时' },
];

interface NotificationRulesTabProps {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function NotificationRulesTab({ project, onNotify }: NotificationRulesTabProps) {
  const [rules, setRules] = useState<NotificationRulesConfig | null>(null);
  // v2.14.1: rows follow the project's own requirement statuses (custom ones included), not a fixed list.
  const [statusRows, setStatusRows] = useState(STATUS_ROWS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const [data, cfg] = await Promise.all([
        api.getProjectNotificationRules(project.id),
        api.getProjectStatusConfigs(project.id).catch(() => null),
      ]);
      setRules(data.rules);
      const items = cfg?.statusConfigs?.requirement?.filter((it) => it.enabled !== false) ?? [];
      if (items.length > 0) {
        setStatusRows(
          items.map((it) => ({
            key: it.key,
            label: it.label,
            desc: STATUS_ROWS.find((r) => r.key === it.key)?.desc ?? '项目自定义状态',
          }))
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载通知规则失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const toggleStatusRole = (statusKey: string, role: ProjectMemberRole) => {
    setRules((prev) => {
      if (!prev) return prev;
      const cur = prev.statusRules[statusKey] ?? [];
      const next = cur.includes(role) ? cur.filter((r) => r !== role) : [...cur, role];
      return { ...prev, statusRules: { ...prev.statusRules, [statusKey]: next } };
    });
  };

  const toggleEventRole = (eventKey: string, role: ProjectMemberRole) => {
    setRules((prev) => {
      if (!prev) return prev;
      const cur = prev.eventRules[eventKey] ?? [];
      const next = cur.includes(role) ? cur.filter((r) => r !== role) : [...cur, role];
      return { ...prev, eventRules: { ...prev.eventRules, [eventKey]: next } };
    });
  };

  const handleSave = async () => {
    if (!rules || saving) return;
    setSaving(true);
    try {
      const res = await api.saveProjectNotificationRules(project.id, { rules });
      setRules(res.rules);
      onNotify('消息通知与路由规则已保存并即时生效', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!(await confirmMessage('确认恢复为系统默认的角色通知路由配置吗？'))) return;
    setSaving(true);
    try {
      const res = await api.saveProjectNotificationRules(project.id, { reset: true });
      setRules(res.rules);
      onNotify('已恢复默认通知路由规则', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复默认失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !rules) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-stone-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载消息通知路由规则...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Global Switches */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-brand" />
              <h2 className="text-sm font-bold text-stone-900">消息通知与事件路由配置</h2>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              配置当需求/页面状态流转、文档定稿或新增评论时，自动向哪些角色的评审站账号推送未读消息。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button icon={RotateCcw} disabled={saving} onClick={() => void handleReset()}>
              恢复默认
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存配置
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {(
            [
              { key: 'excludeActor', label: '不通知操作人自己', desc: '本人修改状态/发评论时不给自己发未读提醒' },
              { key: 'enableStatusNotify', label: '开启状态变更通知', desc: '状态切换时按下方矩阵自动通知干系人' },
              { key: 'enableDocUpdateNotify', label: '开启需求/页面更新通知', desc: 'PRD 或原型定稿发布时自动推送通知' },
              { key: 'enableAnnotationNotify', label: '开启评论通知', desc: '发表评论或回复时自动推送通知' },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-start gap-2.5 rounded-xl border border-stone-200 bg-stone-50/60 p-3 cursor-pointer hover:bg-stone-50"
            >
              <input
                type="checkbox"
                checked={rules.options[item.key]}
                onChange={(e) =>
                  setRules((prev) =>
                    prev
                      ? { ...prev, options: { ...prev.options, [item.key]: e.target.checked } }
                      : prev
                  )
                }
                className="mt-0.5 rounded border-stone-300 text-brand focus:ring-brand"
              />
              <div>
                <div className="text-xs font-semibold text-stone-800">{item.label}</div>
                <div className="text-[11px] text-stone-500 mt-0.5">{item.desc}</div>
              </div>
            </label>
          ))}
        </div>
      </div>

      {/* Status Transition Matrix */}
      <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-100">
          <h3 className="text-sm font-bold text-stone-900">1. 状态流转通知矩阵（改为目标状态 → 通知对应角色）</h3>
          <p className="text-xs text-stone-500 mt-0.5">
            例如：改为「可开发」时通知研发与测试，改为「测试中」时通知测试，改为「缺陷修复」时通知研发。
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-100 bg-stone-50/70 text-[11px] font-semibold text-stone-600">
                <th className="py-2.5 px-4 min-w-[180px]">目标状态</th>
                {ROLE_COLUMNS.map((col) => (
                  <th key={col.id} className="py-2.5 px-2 text-center w-16">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {statusRows.map((row) => {
                const selected = rules.statusRules[row.key] ?? [];
                return (
                  <tr key={row.key} className="hover:bg-stone-50/50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-stone-800">{row.label}</div>
                      <div className="text-[11px] text-stone-400">{row.desc}</div>
                    </td>
                    {ROLE_COLUMNS.map((col) => {
                      const checked = selected.includes(col.id);
                      return (
                        <td key={col.id} className="py-2.5 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStatusRole(row.key, col.id)}
                            className="h-4 w-4 rounded border-stone-300 text-brand focus:ring-brand cursor-pointer"
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Business Events Matrix */}
      <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-100">
          <h3 className="text-sm font-bold text-stone-900">2. 业务事件通知矩阵（文档更新 / 评论 / 协作问题）</h3>
          <p className="text-xs text-stone-500 mt-0.5">
            注：手动发布「更新日志」时，还可在发版表单中临时指定本次要通知的具体成员账号。
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-100 bg-stone-50/70 text-[11px] font-semibold text-stone-600">
                <th className="py-2.5 px-4 min-w-[200px]">业务事件</th>
                {ROLE_COLUMNS.map((col) => (
                  <th key={col.id} className="py-2.5 px-2 text-center w-16">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {EVENT_ROWS.map((row) => {
                const selected = rules.eventRules[row.key] ?? [];
                return (
                  <tr key={row.key} className="hover:bg-stone-50/50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-stone-800">{row.label}</div>
                      <div className="text-[11px] text-stone-400">{row.desc}</div>
                    </td>
                    {ROLE_COLUMNS.map((col) => {
                      const checked = selected.includes(col.id);
                      return (
                        <td key={col.id} className="py-2.5 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEventRole(row.key, col.id)}
                            className="h-4 w-4 rounded border-stone-300 text-brand focus:ring-brand cursor-pointer"
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
