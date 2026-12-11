import { createContext, useContext, type ReactNode } from 'react';

export interface QuickJumpAction {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  shortcut?: string;
  onRun: () => void;
}

export const QuickJumpActionsContext = createContext<QuickJumpAction[]>([]);

export function useQuickJumpActions(): QuickJumpAction[] {
  return useContext(QuickJumpActionsContext);
}

export function QuickJumpActionsProvider({
  actions,
  children,
}: {
  actions: QuickJumpAction[];
  children: ReactNode;
}) {
  return (
    <QuickJumpActionsContext.Provider value={actions}>
      {children}
    </QuickJumpActionsContext.Provider>
  );
}
