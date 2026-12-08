import { useEffect, useRef } from 'react';
import type { RequirementsWorkspacePageProps } from './types';
import { useWorkspaceActions } from './useWorkspaceActions';
import { useWorkspaceState } from './useWorkspaceState';

/** Requirements workspace controller: state + actions + Cmd/Ctrl+S shortcut (its dialogs close on Esc through Overlay). */
export function useRequirementsWorkspace(props: RequirementsWorkspacePageProps) {
  const state = useWorkspaceState(props);
  const actions = useWorkspaceActions(state);
  const {
    selectedReqId, activeTab, savingPrd,
    loadError, selectedReq, loadedEditor, selectedPage, handleSavePrdDraft,
  } = { ...state, ...actions };

  // Keep latest save handlers in ref for Cmd/Ctrl+S shortcut
  const shortcutSaveRef = useRef<() => void>(() => {});
  shortcutSaveRef.current = () => {
    // Only the PRD is edited here; page content is atomic v2 and changes through save_page_draft.
    if (activeTab === 'prd' && selectedReq && !savingPrd) void handleSavePrdDraft();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (activeTab === 'prd' || activeTab === 'pages') {
          e.preventDefault();
          shortcutSaveRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const reqReady = Boolean(selectedReqId && loadedEditor.current.req === selectedReqId && !loadError.req);
  const pageReady = Boolean(
    reqReady && selectedPage && loadedEditor.current.page === selectedPage.id && !loadError.page
  );

  return { ...state, ...actions, reqReady, pageReady };
}

export type RequirementsWorkspace = ReturnType<typeof useRequirementsWorkspace>;
