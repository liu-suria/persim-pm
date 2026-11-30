import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DevTokenViewer } from '@persim/shared';
import { api, ApiError, type CreateDevTokenInput, type DevTokenItem } from '../../lib/api';

type Notify = (message: string, tone: 'success' | 'error') => void;
type Receipt = { id: string; rawToken: string; owner: string };

function viewerKey(viewer: DevTokenViewer) {
  return viewer === 'local' ? 'local' : viewer ? 'user:' + viewer.userId : null;
}

// Before list/issue responses identified the viewer, auth/me already reported the active account.
async function legacyViewer(): Promise<DevTokenViewer> {
  const { user, authRequired, needsSetup } = await api.getAuthMe();
  if (user) return user.role === 'admin' || user.role === 'pm' ? { userId: user.id } : null;
  return !authRequired && needsSetup ? 'local' : null;
}

function lostAccess(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function useProjectDevTokens(projectId: string, canManage: boolean, canIssue: boolean, notify: Notify) {
  const grant = useMemo(() => ({ canManage, canIssue }), [canManage, canIssue]);
  const currentGrant = useRef(grant);
  currentGrant.current = grant;
  const [tokens, setTokens] = useState<DevTokenItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewerVerified, setViewerVerified] = useState(false);
  const inForeground = useRef(true);
  const active = useRef(false);
  const reading = useRef<AbortController | null>(null);
  const disclosureRevision = useRef(0);
  const accessRevision = useRef(0);
  const currentViewer = useRef<string | null | undefined>(undefined);
  const channel = useRef<BroadcastChannel | null>(null);

  function dismiss() {
    disclosureRevision.current++;
    setReceipt(null);
  }

  const refresh = useCallback(async () => {
    if (!active.current) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const { tokens: items, viewer } = await api.listDevTokens(projectId, controller.signal);
      if (controller.signal.aborted) return;
      const owner = viewerKey(viewer === undefined ? await legacyViewer() : viewer);
      if (controller.signal.aborted) return;
      if (currentViewer.current !== undefined && currentViewer.current !== owner) accessRevision.current++;
      currentViewer.current = owner;
      setTokens(items);
      setViewerVerified(inForeground.current);
      setReceipt(prev => prev && prev.owner === owner && items.some(t => t.id === prev.id && !t.revokedAt) ? prev : null);
      setError('');
      return { items, owner };
    } catch (err) {
      if (controller.signal.aborted) return;
      if (lostAccess(err)) {
        accessRevision.current++;
        currentViewer.current = null;
        setTokens([]);
        setReceipt(null);
      }
      setError(err instanceof Error ? err.message : '读取开发令牌失败');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    active.current = true;
    void refresh();
    function onBlur() {
      inForeground.current = false;
      setViewerVerified(false);
    }
    function onFocus() {
      if (document.hidden) return;
      inForeground.current = true;
      setViewerVerified(false);
      void refresh();
    }
    function onVisibility() { if (document.hidden) onBlur(); else onFocus(); }
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('persim:project-dev-tokens:' + projectId);
      channel.current.onmessage = () => void refresh();
    }
    return () => {
      active.current = false;
      reading.current?.abort();
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      channel.current?.close();
      channel.current = null;
    };
  }, [projectId, refresh]);

  useEffect(() => {
    if (!canManage) dismiss();
  }, [canManage]);

  async function issue(input: CreateDevTokenInput) {
    const initialViewer = currentViewer.current;
    if (!active.current || currentGrant.current !== grant || !initialViewer || !canIssue || busy || loading || error) return false;
    setBusy('issue');
    const revision = accessRevision.current;
    try {
      const { item, token, viewer } = await api.createDevToken(projectId, input);
      const signer = viewer === undefined ? initialViewer : viewerKey(viewer);
      if (!active.current) return false;
      if (currentGrant.current !== grant || revision !== accessRevision.current || signer !== initialViewer) {
        void refresh();
        return false;
      }
      reading.current?.abort();
      disclosureRevision.current++;
      setTokens(prev => [item, ...prev.filter(t => t.id !== item.id)]);
      // Confirm that this exact credential is still active before displaying the one-time value.
      setLoading(true);
      setReceipt({ id: item.id, rawToken: token, owner: initialViewer });
      setError('');
      channel.current?.postMessage('changed');
      notify(`已生成开发接入令牌「${item.label}」`, 'success');
      void refresh();
      return true;
    } catch (err) {
      if (active.current) {
        if (lostAccess(err)) {
          accessRevision.current++;
          dismiss();
        }
        notify(err instanceof Error ? err.message : '生成令牌失败', 'error');
        void refresh();
      }
      return false;
    } finally {
      if (active.current) setBusy(null);
    }
  }

  async function revoke(token: DevTokenItem) {
    if (!active.current || currentGrant.current !== grant || !currentViewer.current || !canManage || busy || token.revokedAt) return;
    setBusy(token.id);
    disclosureRevision.current++;
    try {
      const item = await api.revokeDevToken(projectId, token.id);
      if (!active.current) return;
      reading.current?.abort();
      setTokens(prev => prev.map(t => t.id === item.id ? item : t));
      setReceipt(prev => prev?.id === item.id ? null : prev);
      setError('');
      channel.current?.postMessage('changed');
      notify(`已撤销令牌「${item.label}」`, 'success');
    } catch (err) {
      if (!active.current) return;
      if (lostAccess(err)) setReceipt(null);
      setLoading(true);
      notify(err instanceof Error ? err.message : '撤销失败', 'error');
      // The server may have committed before the response was lost.
      await refresh();
    } finally {
      if (active.current) setBusy(null);
    }
  }

  const item = receipt && viewerVerified && !error && !loading && canManage && busy !== receipt.id
    ? tokens.find(t => t.id === receipt.id && !t.revokedAt)
    : null;
  const revealed = receipt && item ? { ...receipt, label: item.label } : null;

  async function verifyForCopy(id: string) {
    if (revealed?.id !== id) return false;
    const revision = disclosureRevision.current;
    const latest = await refresh();
    const valid = inForeground.current && currentGrant.current === grant && revision === disclosureRevision.current &&
      latest?.owner === revealed.owner && latest.items.some(t => t.id === id && !t.revokedAt);
    if (active.current && !valid) notify('令牌状态已变化，请核对后再复制。', 'error');
    return active.current && valid;
  }

  return { tokens, error, loading, busy, revealed, canSign: Boolean(currentViewer.current), dismiss, refresh, issue, revoke, verifyForCopy };
}
