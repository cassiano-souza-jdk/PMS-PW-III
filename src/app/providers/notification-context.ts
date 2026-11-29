import { createContext, useContext } from 'react';
import type { Notification, OpenNotificationResult } from '@/modules/notifications';
import type { NotificationId } from '@/shared/kernel';

export const NOTIFICATION_POLL_INTERVAL_MS = 30_000;
export const NOTIFICATION_RECENT_PAGE_SIZE = 5;

export interface NotificationContextValue {
  readonly unreadCount: number;
  readonly recentNotifications: readonly Notification[];
  readonly isLoading: boolean;
  readonly refreshNotifications: () => Promise<void>;
  readonly markAsRead: (notificationId: NotificationId) => Promise<Notification | null>;
  readonly markAllAsRead: () => Promise<void>;
  readonly openNotification: (
    notificationId: NotificationId,
  ) => Promise<OpenNotificationResult | null>;
}

export const NotificationContext = createContext<NotificationContextValue | null>(null);

export function useNotifications(): NotificationContextValue {
  const context = useContext(NotificationContext);
  if (context === null) {
    throw new Error('useNotifications deve ser utilizado dentro de um NotificationProvider.');
  }
  return context;
}
