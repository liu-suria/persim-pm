import { ArrowLeft, Check, Copy, Loader2, MessageSquareText, Plus, RotateCcw, Save, Search, Trash2, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';
import { PROMPT_ROLES, resolvePromptRole } from '../skills-library/constants';
import type { PromptLibraryModel } from './usePromptLibrary';

/** The prompt template section: filters, list and editor (master-detail, or drill-down on mobile). */
export function PromptLibraryView({ model, canEditRules, projectOnly, isMobile }: {
  model: PromptLibraryModel;
  canEditRules: boolean;
  projectOnly?: boolean;
  isMobile: boolean;
}) {
  const {
    prompts, setPrompts, loadingPrompts, setLoadingPrompts, promptSearch, setPromptSearch, selectedRole, setSelectedRole, showArchivedPrompts, setShowArchivedPrompts, selectedPromptId, setSelectedPromptId, mobilePromptDetailOpen, setMobilePromptDetailOpen, editName, setEditName, editRole, setEditRole, editCode, setEditCode, editDesc, setEditDesc, editContent, setEditContent, savingPrompt, setSavingPrompt, togglingPromptId, setTogglingPromptId, copiedPromptId, setCopiedPromptId, createPromptOpen, setCreatePromptOpen, newPromptName, setNewPromptName, newPromptRole, setNewPromptRole, newPromptCode, setNewPromptCode, newPromptDesc, setNewPromptDesc, newPromptContent, setNewPromptContent, creatingPrompt, setCreatingPrompt, promptPurge, loadPrompts, enabledPromptsCount, archivedPromptsCount, promptsPool, filteredPrompts, selectedPrompt, isPromptDirty, openPrompt, handleSavePrompt, handleTogglePromptEnabled, handleCreatePrompt, handleDeletePrompt, handleOpenCreatePrompt, handleClonePrompt, handleCopyPromptContent,
  } = model;

  const renderPromptMasterList = () => (
    <div className="flex flex-col rounded-2xl border border-line bg-white overflow-hidden">
      <div className="px-4 py-3 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-stone-800">
          提示词模板列表 ({filteredPrompts.length})
        </span>
        <Button variant="primary" size="xs" icon={Plus} onClick={handleOpenCreatePrompt}>
          <span>新建模板</span>
        </Button>
      </div>

      {loadingPrompts ? (
        <div className="p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载提示词库...
        </div>
      ) : filteredPrompts.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <MessageSquareText className="w-7 h-7 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">暂无匹配的提示词模板</div>
          <p className="text-[11px] text-stone-400">切换角色筛选或点击「新建模板」沉淀团队提示词。</p>
        </div>
      ) : (
        <div className="divide-y divide-line/70 max-h-[640px] overflow-y-auto">
          {filteredPrompts.map((p) => {
            const roleMeta = resolvePromptRole(p.role);
            const active = p.id === selectedPromptId;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => void openPrompt(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void openPrompt(p.id);
                  }
                }}
                className={`w-full text-left p-3.5 transition space-y-1.5 cursor-pointer ${
                  active
                    ? 'bg-brand-soft/75 border-l-2 border-l-brand'
                    : 'hover:bg-canvas/80'
                } ${!p.enabled ? 'opacity-65' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-stone-900 line-clamp-1">{p.name}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      icon={Copy}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClonePrompt(p);
                      }}
                      title="复制为新模板"
                    >
                      <span>复制模板</span>
                    </Button>
                    <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-canvas border border-line text-stone-600">
                      v{p.version}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleMeta.cls}`}>
                    {roleMeta.label}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      p.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                    }`}
                  >
                    {p.enabled ? '生效中' : '已停用'}
                  </span>
                  {p.code && (
                    <span className="font-mono text-[10px] text-stone-400 truncate max-w-[130px]">
                      {p.code}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-500 line-clamp-2 leading-relaxed">
                  {p.description || p.content.slice(0, 90)}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderPromptDetailEditor = () => {
    if (!selectedPrompt) {
      return (
        <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-3">
          <MessageSquareText className="w-9 h-9 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">请选择左侧一条提示词模板进行查看或编辑</div>
          <p className="text-[11px] text-stone-400 max-w-sm mx-auto">
            所有已启用的提示词将自动参与协作工单的动态指令组装，修改保存后自动递增版本号。
          </p>
          <Button variant="primary" icon={Plus} onClick={handleOpenCreatePrompt}>
            <span>新建提示词模板</span>
          </Button>
        </div>
      );
    }

    const roleMeta = resolvePromptRole(selectedPrompt.role);

    return (
      <form
        onSubmit={handleSavePrompt}
        className="rounded-2xl border border-line bg-white overflow-hidden shadow-2xs"
      >
        <fieldset className="contents" disabled={!selectedPrompt.enabled && (promptPurge.pending || promptPurge.needsRefresh)}>
        {/* Editor Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-line/80 bg-canvas flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {isMobile && (
              <Button
                icon={ArrowLeft}
                iconOnly
                className="shrink-0"
                onClick={() => setMobilePromptDetailOpen(false)}
                aria-label="返回列表"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-stone-900 truncate">{selectedPrompt.name}</span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleMeta.cls}`}>
                  {roleMeta.label}
                </span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-line text-brand-ink">
                  v{selectedPrompt.version}
                </span>
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">
                最近更新：{formatTimestamp(selectedPrompt.updatedAt, '—')}
                {isPromptDirty && <span className="ml-2 text-brand font-semibold">· 有未保存修改</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={togglingPromptId === selectedPrompt.id}
              onClick={() => void handleTogglePromptEnabled(selectedPrompt)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                selectedPrompt.enabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-stone-100 text-stone-500 border-stone-200 hover:bg-stone-200'
              }`}
            >
              {selectedPrompt.enabled ? '已启用' : '已停用'}
            </button>
            <Button
              size="xs"
              icon={Copy}
              onClick={() => handleClonePrompt(selectedPrompt)}
              title="基于当前模板复制新建"
            >
              <span>复制模板</span>
            </Button>
            <Button size="xs" onClick={() => void handleCopyPromptContent(selectedPrompt)}>
              {copiedPromptId === selectedPrompt.id ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedPromptId === selectedPrompt.id ? '已复制' : '复制正文'}</span>
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              iconOnly
              onClick={() => void handleDeletePrompt(selectedPrompt)}
              title="删除提示词模板"
            />
          </div>
        </div>

        {/* Editor Body */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">模板名称 *</label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">适用角色</label>
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              >
                {PROMPT_ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label} ({r.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">模板标识（Code）</label>
              <input
                type="text"
                value={editCode}
                onChange={(e) => setEditCode(e.target.value)}
                placeholder="e.g. prd_cpo_9state"
                className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">用途与触发说明</label>
            <input
              type="text"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="简述该提示词的适用场景、输入上下文与期望产出..."
              className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-stone-700">
                提示词正文（Markdown / System Prompt）*
              </label>
              <span className="text-[10px] text-stone-400 font-mono">
                {editContent.length} 字符 · 保存自动升至 v{selectedPrompt.version + 1}
              </span>
            </div>
            <textarea
              rows={15}
              required
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder="编写结构化提示词指令..."
              className="w-full rounded-xl border border-line bg-canvas/30 focus:bg-white p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>

          {/* Footer Save Bar */}
          <div className="pt-3 border-t border-line/80 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-stone-500">
              {selectedPrompt.enabled
                ? '此提示词已启用，协作工单复制接力指令与 MCP 拉取时会自动注入。'
                : '此提示词已停用，不会自动注入到协作工单指令中。'}
            </div>
            <div className="flex items-center gap-2">
              <Button
                icon={RotateCcw}
                disabled={!isPromptDirty || savingPrompt}
                onClick={() => {
                  setEditName(selectedPrompt.name);
                  setEditRole(resolvePromptRole(selectedPrompt.role).id);
                  setEditCode(selectedPrompt.code);
                  setEditDesc(selectedPrompt.description);
                  setEditContent(selectedPrompt.content);
                }}
              >
                <span>还原</span>
              </Button>
              <Button
                variant="primary"
                icon={Save}
                loading={savingPrompt}
                type="submit"
                disabled={!isPromptDirty || savingPrompt}
              >
                <span>保存并升至 v{selectedPrompt.version + 1}</span>
              </Button>
            </div>
          </div>
        </div>
        </fieldset>
      </form>
    );
  };

  return (
    <div className="space-y-4">
        {promptPurge.result && <p role="status" className="text-xs text-stone-700">
          {promptPurge.result.message}。{promptPurge.needsRefresh ? '列表尚未刷新，请重新读取。' : promptPurge.result.failed ? '请核对当前列表后重试。' : ''}
        </p>}
        {/* Search + Role Filter Chips */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={promptSearch}
                onChange={(e) => setPromptSearch(e.target.value)}
                placeholder="搜索提示词名称、角色、编码或正文..."
                className="w-full rounded-xl border border-line bg-white pl-9 pr-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="提示词启用状态筛选"
                className="inline-flex shrink-0 items-center rounded-full border border-line bg-canvas p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setShowArchivedPrompts(false)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                    !showArchivedPrompts
                      ? 'bg-stone-900 text-white shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  仅看启用中 (默认) ({enabledPromptsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setShowArchivedPrompts(true)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                    showArchivedPrompts
                      ? 'bg-stone-900 text-white shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  全部 ({prompts.length})
                </button>
              </div>
              {canEditRules && !projectOnly && (archivedPromptsCount > 0 || promptPurge.needsRefresh) && (
                <Button
                  variant="danger"
                  icon={Trash2}
                  loading={promptPurge.pending}
                  className="shrink-0"
                  disabled={promptPurge.pending || (!promptPurge.needsRefresh && isPromptDirty && !selectedPrompt?.enabled)}
                  onClick={() => void promptPurge.run(archivedPromptsCount)}
                  title="一键永久删除所有已停用的旧提示词模板"
                >
                  <span>{promptPurge.needsRefresh ? '重新读取提示词列表' : '清理已停用旧项'}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedRole('all')}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                selectedRole === 'all'
                  ? 'bg-brand-soft text-brand-ink border-brand-border'
                  : 'bg-white text-stone-600 border-line hover:bg-canvas'
              }`}
            >
              全部 ({promptsPool.length})
            </button>
            {PROMPT_ROLES.map((role) => {
              const count = promptsPool.filter((p) => resolvePromptRole(p.role).id === role.id).length;
              const active = selectedRole === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => setSelectedRole(role.id)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                    active
                      ? 'bg-brand-soft text-brand-ink border-brand-border'
                      : 'bg-white text-stone-600 border-line hover:bg-canvas'
                  }`}
                >
                  {role.label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Master-Detail / Drill-Down (Mobile) */}
        {isMobile ? (
          mobilePromptDetailOpen ? renderPromptDetailEditor() : renderPromptMasterList()
        ) : (
          <div className="grid grid-cols-12 gap-4 items-start">
            <div className="col-span-4">{renderPromptMasterList()}</div>
            <div className="col-span-8">{renderPromptDetailEditor()}</div>
          </div>
        )}
      </div>
  );
}

/** The dialog for a new prompt template; opened from several places on the page. */
export function CreatePromptDialog({ model }: { model: PromptLibraryModel }) {
  const {
    prompts, setPrompts, loadingPrompts, setLoadingPrompts, promptSearch, setPromptSearch, selectedRole, setSelectedRole, showArchivedPrompts, setShowArchivedPrompts, selectedPromptId, setSelectedPromptId, mobilePromptDetailOpen, setMobilePromptDetailOpen, editName, setEditName, editRole, setEditRole, editCode, setEditCode, editDesc, setEditDesc, editContent, setEditContent, savingPrompt, setSavingPrompt, togglingPromptId, setTogglingPromptId, copiedPromptId, setCopiedPromptId, createPromptOpen, setCreatePromptOpen, newPromptName, setNewPromptName, newPromptRole, setNewPromptRole, newPromptCode, setNewPromptCode, newPromptDesc, setNewPromptDesc, newPromptContent, setNewPromptContent, creatingPrompt, setCreatingPrompt, promptPurge, loadPrompts, enabledPromptsCount, archivedPromptsCount, promptsPool, filteredPrompts, selectedPrompt, isPromptDirty, openPrompt, handleSavePrompt, handleTogglePromptEnabled, handleCreatePrompt, handleDeletePrompt, handleOpenCreatePrompt, handleClonePrompt, handleCopyPromptContent,
  } = model;

  return (
    <>
      {/* Create Prompt Modal */}
      {createPromptOpen && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/40"
            onClick={() => setCreatePromptOpen(false)}
          />
          <div className="relative w-full max-w-xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                <MessageSquareText className="w-4 h-4 text-brand" />
                <span>新建提示词模板</span>
              </h3>
              <Button
                variant="ghost"
                size="xs"
                icon={X}
                iconOnly
                aria-label="关闭"
                onClick={() => setCreatePromptOpen(false)}
              />
            </div>
            <form onSubmit={handleCreatePrompt} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">模板名称 *</label>
                  <input
                    type="text"
                    required
                    value={newPromptName}
                    onChange={(e) => setNewPromptName(e.target.value)}
                    placeholder="例如：移动端高频页面原型生成标准提示词"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">适用角色</label>
                  <select
                    value={newPromptRole}
                    onChange={(e) => setNewPromptRole(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    {PROMPT_ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">模板标识 Code（可选）</label>
                  <input
                    type="text"
                    value={newPromptCode}
                    onChange={(e) => setNewPromptCode(e.target.value)}
                    placeholder="例如：mobile_proto_v1"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">用途说明（可选）</label>
                  <input
                    type="text"
                    value={newPromptDesc}
                    onChange={(e) => setNewPromptDesc(e.target.value)}
                    placeholder="简述该提示词的适用场景..."
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">提示词正文 *</label>
                <textarea
                  rows={10}
                  required
                  value={newPromptContent}
                  onChange={(e) => setNewPromptContent(e.target.value)}
                  placeholder="编写角色设定、输出规范、约束清单与验收标准..."
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setCreatePromptOpen(false)}>
                  取消
                </Button>
                <Button variant="primary" loading={creatingPrompt} type="submit" disabled={creatingPrompt}>
                  <span>创建模板</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
