import { useEffect, useRef } from 'react';
import type { RequirementsWorkspacePageProps } from './types';
import { useWorkspaceActions } from './useWorkspaceActions';
import { useWorkspaceState } from './useWorkspaceState';

/** Requirements workspace controller: state + actions + Cmd/Ctrl+S / Esc shortcuts. */
export function useRequirementsWorkspace(props: RequirementsWorkspacePageProps) {
  const state = useWorkspaceState(props);
  const actions = useWorkspaceActions(state);
  const {
    selectedReqId, activeTab, savingPrd, savingPage,
    diffModalKind, setDiffModalKind, consistencyModalOpen, setConsistencyModalOpen, batchConfirmModalOpen,
    setBatchConfirmModalOpen, loadError, selectedReq, loadedEditor, selectedPage, handleSavePrdDraft,
    handleSavePageDraft,
  } = { ...state, ...actions };

  // Keep latest save handlers in ref for Cmd/Ctrl+S shortcut
  const shortcutSaveRef = useRef<() => void>(() => {});
  shortcutSaveRef.current = () => {
    if (activeTab === 'prd' && selectedReq && !savingPrd) {
      void handleSavePrdDraft();
    } else if (activeTab === 'pages' && selectedPage && !savingPage) {
      void handleSavePageDraft();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (activeTab === 'prd' || activeTab === 'pages') {
          e.preventDefault();
          shortcutSaveRef.current();
        }
      } else if (e.key === 'Escape') {
        if (diffModalKind) setDiffModalKind(null);
        else if (consistencyModalOpen) setConsistencyModalOpen(false);
        else if (batchConfirmModalOpen) setBatchConfirmModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, diffModalKind, consistencyModalOpen, batchConfirmModalOpen]);

  const reqReady = Boolean(selectedReqId && loadedEditor.current.req === selectedReqId && !loadError.req);
  const pageReady = Boolean(
    reqReady && selectedPage && loadedEditor.current.page === selectedPage.id && !loadError.page
  );

  return { ...state, ...actions, reqReady, pageReady };
}

export type RequirementsWorkspace = ReturnType<typeof useRequirementsWorkspace>;
