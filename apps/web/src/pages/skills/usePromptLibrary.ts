import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../components/ui/feedback';
import { api, type PromptTemplateItem } from '../../lib/api';
import { resolvePromptRole } from '../skills-library/constants';
import { usePromptPurge } from './usePromptPurge';
import { copyText } from '../../lib/clipboard';

type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void;

/**
 * The prompt template library: the list with its search, role and enabled filters, the selected
 * template's editor (unsaved edits pin the selection and guard navigation), creation, cloning,
 * enabling and deletion. Kept by the page so edits survive switching sections.
 */
export function usePromptLibrary({ onNotify, isMobile, promptHint }: {
  onNotify?: Notify;
  isMobile: boolean;
  promptHint: string | null | undefined;
}) {

  // Prompt Templates Library state
  const [prompts, setPrompts] = useState<PromptTemplateItem[]>([]);
  const promptPurge = usePromptPurge(setPrompts);
  const [loadingPrompts, setLoadingPrompts] = useState(true);
  const [promptSearch, setPromptSearch] = useState('');
  const [selectedRole, setSelectedRole] = useState<string>('all');
  const [showArchivedPrompts, setShowArchivedPrompts] = useState(false);
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(promptHint || null);
  const [mobilePromptDetailOpen, setMobilePromptDetailOpen] = useState(false);

  // Prompt Editor state
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('prd');
  const [editCode, setEditCode] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [togglingPromptId, setTogglingPromptId] = useState<string | null>(null);
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);

  // Create Prompt Modal
  const [createPromptOpen, setCreatePromptOpen] = useState(false);
  const [newPromptName, setNewPromptName] = useState('');
  const [newPromptRole, setNewPromptRole] = useState('prd');
  const [newPromptCode, setNewPromptCode] = useState('');
  const [newPromptDesc, setNewPromptDesc] = useState('');
  const [newPromptContent, setNewPromptContent] = useState('');
  const [creatingPrompt, setCreatingPrompt] = useState(false);

  const loadPrompts = useCallback(async () => {
    setLoadingPrompts(true);
    try {
      const list = await api.listPrompts();
      setPrompts(list);
      const firstEnabled = list.find((p) => p.enabled) ?? list[0] ?? null;
      setSelectedPromptId((prev) => {
        if (prev && list.some((p) => p.id === prev && p.enabled)) return prev;
        return firstEnabled?.id ?? null;
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载提示词库失败', 'error');
    } finally {
      setLoadingPrompts(false);
    }
  }, [onNotify]);

  const enabledPromptsCount = useMemo(() => prompts.filter((p) => p.enabled).length, [prompts]);
  const archivedPromptsCount = prompts.filter(p => !p.enabled && !p.isBuiltin).length;

  const promptsPool = useMemo(
    () => (showArchivedPrompts ? prompts : prompts.filter((p) => p.enabled)),
    [prompts, showArchivedPrompts]
  );

  const filteredPrompts = useMemo(() => {
    const q = promptSearch.trim().toLowerCase();
    return promptsPool
      .filter((p) => {
        const roleMeta = resolvePromptRole(p.role);
        if (selectedRole !== 'all' && roleMeta.id !== selectedRole) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.content.toLowerCase().includes(q) ||
          roleMeta.label.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.enabled) - Number(a.enabled));
  }, [promptsPool, promptSearch, selectedRole]);

  // Unsaved edits pin the current prompt: filtering the list never swaps it out from under the editor.
  const promptDirtyRef = useRef(false);
  useEffect(() => {
    if (promptDirtyRef.current) return;
    if (filteredPrompts.length === 0) {
      if (selectedPromptId !== null) setSelectedPromptId(null);
      return;
    }
    if (!selectedPromptId || !filteredPrompts.some((p) => p.id === selectedPromptId)) {
      setSelectedPromptId(filteredPrompts[0].id);
    }
  }, [filteredPrompts, selectedPromptId]);

  const selectedPrompt = useMemo(
    () => prompts.find((p) => p.id === selectedPromptId) ?? null,
    [prompts, selectedPromptId]
  );

  // Sync editor fields ONLY when switching selectedPromptId so toggling `enabled` or background refreshes never wipe unsaved typing
  const hydratedPromptIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedPrompt) {
      hydratedPromptIdRef.current = null;
      setEditName('');
      setEditRole('prd');
      setEditCode('');
      setEditDesc('');
      setEditContent('');
      return;
    }
    if (hydratedPromptIdRef.current === selectedPrompt.id) return;
    hydratedPromptIdRef.current = selectedPrompt.id;
    setEditName(selectedPrompt.name);
    setEditRole(resolvePromptRole(selectedPrompt.role).id);
    setEditCode(selectedPrompt.code);
    setEditDesc(selectedPrompt.description);
    setEditContent(selectedPrompt.content);
  }, [selectedPrompt]);

  const isPromptDirty = useMemo(() => {
    if (!selectedPrompt) return false;
    return (
      editName !== selectedPrompt.name ||
      editRole !== resolvePromptRole(selectedPrompt.role).id ||
      editCode !== selectedPrompt.code ||
      editDesc !== selectedPrompt.description ||
      editContent !== selectedPrompt.content
    );
  }, [selectedPrompt, editName, editRole, editCode, editDesc, editContent]);
  promptDirtyRef.current = isPromptDirty;
  useUnsavedChangesGuard('skills-prompt-template', isPromptDirty, '提示词模板');

  // v2.14.1: switching to another prompt with unsaved edits asks first (the editor used to be overwritten).
  const openPrompt = async (id: string) => {
    if (id === selectedPromptId) {
      if (isMobile) setMobilePromptDetailOpen(true);
      return;
    }
    if (isPromptDirty) {
      const ok = await confirmMessage('当前提示词还没保存，切换会丢失修改？', {
        confirmLabel: '放弃修改并切换',
        cancelLabel: '留下继续编辑',
        danger: true,
      });
      if (!ok) return;
    }
    setSelectedPromptId(id);
    if (isMobile) setMobilePromptDetailOpen(true);
  };

  // Prompt handlers
  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrompt) return;
    if (!editName.trim() || !editContent.trim()) {
      onNotify?.('提示词名称与正文不能为空', 'error');
      return;
    }
    setSavingPrompt(true);
    try {
      const updated = await api.updatePrompt(selectedPrompt.id, {
        title: editName.trim(),
        role: editRole,
        slug: editCode.trim() || undefined,
        description: editDesc.trim(),
        content: editContent,
        expectedVersion: selectedPrompt.version,
      });
      setPrompts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onNotify?.(`已保存提示词「${updated.name}」（版本 v${updated.version}）`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '保存提示词失败', 'error');
    } finally {
      setSavingPrompt(false);
    }
  };

  const handleTogglePromptEnabled = async (prompt: PromptTemplateItem) => {
    setTogglingPromptId(prompt.id);
    try {
      const updated = await api.updatePrompt(prompt.id, {
        enabled: !prompt.enabled,
        expectedVersion: prompt.version,
      });
      setPrompts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onNotify?.(
        updated.enabled ? `已启用提示词「${updated.name}」` : `已停用提示词「${updated.name}」`,
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '切换提示词状态失败', 'error');
    } finally {
      setTogglingPromptId(null);
    }
  };

  const handleCreatePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPromptName.trim() || !newPromptContent.trim()) return;
    setCreatingPrompt(true);
    try {
      const created = await api.createPrompt({
        title: newPromptName.trim(),
        role: newPromptRole,
        slug: newPromptCode.trim() || undefined,
        description: newPromptDesc.trim(),
        content: newPromptContent.trim(),
        enabled: true,
        scope: 'global',
      });
      setPrompts((prev) => [created, ...prev]);
      setSelectedPromptId(created.id);
      if (isMobile) setMobilePromptDetailOpen(true);
      setCreatePromptOpen(false);
      setNewPromptName('');
      setNewPromptRole('prd');
      setNewPromptCode('');
      setNewPromptDesc('');
      setNewPromptContent('');
      onNotify?.(`已新建提示词模板「${created.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '新建提示词失败', 'error');
    } finally {
      setCreatingPrompt(false);
    }
  };

  const handleDeletePrompt = async (prompt: PromptTemplateItem) => {
    if (!(await confirmMessage(`确定删除提示词模板「${prompt.name}」吗？`))) return;
    try {
      await api.deletePrompt(prompt.id);
      setPrompts((prev) => {
        const next = prev.filter((p) => p.id !== prompt.id);
        if (selectedPromptId === prompt.id) {
          setSelectedPromptId(next[0]?.id ?? null);
          if (isMobile) setMobilePromptDetailOpen(false);
        }
        return next;
      });
      onNotify?.(`已删除提示词「${prompt.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除提示词失败', 'error');
    }
  };

  const handleOpenCreatePrompt = () => {
    setNewPromptName('');
    setNewPromptRole('prd');
    setNewPromptCode('');
    setNewPromptDesc('');
    setNewPromptContent('');
    setCreatePromptOpen(true);
  };

  const handleClonePrompt = (prompt: PromptTemplateItem) => {
    const baseSlug = (prompt.slug || prompt.code || 'prompt').replace(/[^a-zA-Z0-9_-]/g, '_');
    const uniqueSuffix = Date.now().toString(36).slice(-4);
    setNewPromptName(`${prompt.name} (副本)`);
    setNewPromptRole(resolvePromptRole(prompt.role).id);
    setNewPromptCode(`${baseSlug}_copy_${uniqueSuffix}`);
    setNewPromptDesc(prompt.description || '');
    setNewPromptContent(prompt.content || '');
    setCreatePromptOpen(true);
  };

  const handleCopyPromptContent = async (prompt: PromptTemplateItem) => {
    try {
      if (!(await copyText(editContent || prompt.content))) throw new Error('复制失败');
      setCopiedPromptId(prompt.id);
      onNotify?.(`已复制提示词「${prompt.name}」正文`, 'success');
      window.setTimeout(() => setCopiedPromptId((curr) => (curr === prompt.id ? null : curr)), 1800);
    } catch {
      onNotify?.('复制失败，请手动选中复制', 'error');
    }
  };

  useEffect(() => {
    void loadPrompts();
  }, [loadPrompts]);

  return {
    prompts, setPrompts, loadingPrompts, setLoadingPrompts, promptSearch, setPromptSearch, selectedRole, setSelectedRole, showArchivedPrompts, setShowArchivedPrompts, selectedPromptId, setSelectedPromptId, mobilePromptDetailOpen, setMobilePromptDetailOpen, editName, setEditName, editRole, setEditRole, editCode, setEditCode, editDesc, setEditDesc, editContent, setEditContent, savingPrompt, setSavingPrompt, togglingPromptId, setTogglingPromptId, copiedPromptId, setCopiedPromptId, createPromptOpen, setCreatePromptOpen, newPromptName, setNewPromptName, newPromptRole, setNewPromptRole, newPromptCode, setNewPromptCode, newPromptDesc, setNewPromptDesc, newPromptContent, setNewPromptContent, creatingPrompt, setCreatingPrompt, promptPurge, loadPrompts, enabledPromptsCount, archivedPromptsCount, promptsPool, filteredPrompts, selectedPrompt, isPromptDirty, openPrompt, handleSavePrompt, handleTogglePromptEnabled, handleCreatePrompt, handleDeletePrompt, handleOpenCreatePrompt, handleClonePrompt, handleCopyPromptContent,
  };
}

export type PromptLibraryModel = ReturnType<typeof usePromptLibrary>;
