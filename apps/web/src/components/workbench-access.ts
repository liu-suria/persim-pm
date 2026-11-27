import { createContext, useContext } from 'react';
import type { AuthUser } from '../lib/api';

export const WorkbenchAccess = createContext<AuthUser['role'] | 'local' | null>(null);
export function useConfigAccess() {
  const role = useContext(WorkbenchAccess);
  const config = role === 'local' || role === 'admin' || role === 'pm';
  return { config, library: config || role === 'designer' };
}
