import type { WorkbenchSessionUser } from '@persim/shared';
import { createContext, useContext } from 'react';
import { isConfigAdmin, isProductEditor } from '@persim/shared';

export const WorkbenchAccess = createContext<WorkbenchSessionUser['role'] | 'local' | null>(null);
export const ProjectReadonly = createContext<boolean>(false);

export function useProjectReadonly() {
  return useContext(ProjectReadonly);
}

export function useConfigAccess() {
  const role = useContext(WorkbenchAccess);
  const config = role === 'local' || isConfigAdmin(role);
  return { config, library: role === 'local' || isProductEditor(role) };
}
