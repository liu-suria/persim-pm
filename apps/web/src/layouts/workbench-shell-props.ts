import type { ReactNode } from 'react';
import type { NotificationRecord, ProjectSummary, WorkbenchSessionUser } from '@persim/shared';
import type { AppLocation, CentralRoute, ProjectRoute } from '../types/nav';
import type { NotificationReadStatus } from '../lib/inbox';

export interface WorkbenchShellProps {
  location: AppLocation;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  user: WorkbenchSessionUser | null;
  notifications: NotificationRecord[];
  notificationStatus: NotificationReadStatus;
  markingAllRead: boolean;
  unreadCount?: number;
  onRefreshNotifications: () => void;
  onMarkAllNotificationsRead?: () => void;
  onSelectNotification?: (item: NotificationRecord) => void;
  onLogout: () => Promise<void>;
  onNavigateCentral: (route: CentralRoute) => void;
  onNavigateProject: (projectId: string, route: ProjectRoute) => void;
  onOpenSearch: () => void;
  onOpenConnectAgent?: () => void;
  onOpenNewProject?: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  children: ReactNode;
}
