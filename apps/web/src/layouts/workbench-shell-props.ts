import type { ReactNode } from 'react';
import type { ProjectSummary } from '@persim/shared';
import type { AuthUser, NotificationItem } from '../lib/api';
import type { AppLocation, CentralRoute, ProjectRoute } from '../types/nav';
import type { NotificationReadStatus } from '../lib/inbox';

export interface WorkbenchShellProps {
  location: AppLocation;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  user: AuthUser | null;
  notifications: NotificationItem[];
  notificationStatus: NotificationReadStatus;
  markingAllRead: boolean;
  unreadCount?: number;
  onRefreshNotifications: () => void;
  onMarkAllNotificationsRead?: () => void;
  onSelectNotification?: (item: NotificationItem) => void;
  onLogout: () => Promise<void>;
  onNavigateCentral: (route: CentralRoute) => void;
  onNavigateProject: (projectId: string, route: ProjectRoute) => void;
  onOpenSearch: () => void;
  onOpenConnectAgent?: () => void;
  onOpenNewProject?: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  children: ReactNode;
}
