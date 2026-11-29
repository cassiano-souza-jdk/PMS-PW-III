import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useComposition } from '@/app/composition';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  NOTIFIABLE_DOMAIN_EVENT_CATALOG,
  type Notification,
  type OpenNotificationResult,
} from '@/modules/notifications';
import type { NotificationId } from '@/shared/kernel';
import { useAuth } from './auth-context';
import {
  NOTIFICATION_POLL_INTERVAL_MS,
  NOTIFICATION_RECENT_PAGE_SIZE,
  NotificationContext,
  type NotificationContextValue,
} from './notification-context';
import { useOrganization } from './organization-context';
import { usePermission } from './permission-context';

export interface NotificationProviderProps {
  readonly children: ReactNode;
}

interface LoadedNotificationState {
  readonly contextKey: string | null;
  readonly unreadCount: number;
  readonly recentNotifications: readonly Notification[];
}

const EMPTY_NOTIFICATIONS: readonly Notification[] = Object.freeze([]);

const INITIAL_NOTIFICATION_STATE: LoadedNotificationState = {
  contextKey: null,
  unreadCount: 0,
  recentNotifications: EMPTY_NOTIFICATIONS,
};

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

/**
 * Provides organization-scoped notification unread count, recent notifications, and actions
 * using lightweight hybrid polling (30s interval when visible, paused while hidden, refreshed
 * on focus/visibility recovery and post-commit notifiable domain events — ADR-0015 DN-03).
 */
export function NotificationProvider({ children }: NotificationProviderProps) {
  const { services, eventBus } = useComposition();
  const { isAuthenticated, user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { can } = usePermission();

  const [state, setState] = useState<LoadedNotificationState>(INITIAL_NOTIFICATION_STATE);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const inFlightKeyRef = useRef<string | null>(null);

  const authenticatedUserId = isAuthenticated && user !== null ? user.id : null;
  const activeOrgId = activeOrganization?.id ?? null;
  const canViewNotifications =
    authenticatedUserId !== null &&
    activeOrgId !== null &&
    can(PERMISSION_CODES.NOTIFICATION_VIEW, {
      kind: 'NOTIFICATION',
      ownerUserId: authenticatedUserId,
    });

  const contextKey =
    authenticatedUserId !== null && activeOrgId !== null && canViewNotifications
      ? `${authenticatedUserId}:${activeOrgId}`
      : null;

  useEffect(() => {
    if (
      authenticatedUserId === null ||
      activeOrgId === null ||
      contextKey === null ||
      !canViewNotifications
    ) {
      inFlightKeyRef.current = null;
      return;
    }

    let isActive = true;
    let pollTimerId: number | null = null;
    const targetUserId = authenticatedUserId;
    const targetOrgId = activeOrgId;
    const targetKey = contextKey;

    async function fetchSnapshot() {
      if (!isActive || inFlightKeyRef.current === targetKey) {
        return;
      }

      inFlightKeyRef.current = targetKey;
      try {
        const [unreadResult, listResult] = await Promise.all([
          services.notifications.getUnreadCount(targetUserId, targetOrgId),
          services.notifications.listNotifications(targetUserId, targetOrgId, {
            page: 1,
            pageSize: NOTIFICATION_RECENT_PAGE_SIZE,
          }),
        ]);
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          unreadCount: unreadResult.unreadCount,
          recentNotifications: Object.freeze([...listResult.items]),
        });
      } catch {
        // Graceful fallback in environments without IndexedDB or when denied concurrently
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          unreadCount: 0,
          recentNotifications: EMPTY_NOTIFICATIONS,
        });
      } finally {
        if (inFlightKeyRef.current === targetKey) {
          inFlightKeyRef.current = null;
        }
      }
    }

    function stopPolling() {
      if (pollTimerId !== null) {
        window.clearInterval(pollTimerId);
        pollTimerId = null;
      }
    }

    function startPolling() {
      stopPolling();
      if (typeof window === 'undefined' || isDocumentHidden()) {
        return;
      }
      pollTimerId = window.setInterval(() => {
        if (!isDocumentHidden()) {
          void fetchSnapshot();
        }
      }, NOTIFICATION_POLL_INTERVAL_MS);
    }

    function handleVisibilityChange() {
      if (isDocumentHidden()) {
        stopPolling();
        return;
      }
      void fetchSnapshot();
      startPolling();
    }

    function handleWindowFocus() {
      if (!isDocumentHidden()) {
        void fetchSnapshot();
      }
    }

    if (!isDocumentHidden()) {
      void fetchSnapshot();
      startPolling();
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleWindowFocus);
    }

    const unsubscribeEventBus = eventBus.subscribe((event) => {
      if (
        !isActive ||
        isDocumentHidden() ||
        event.organizationId !== targetOrgId ||
        !(event.eventType in NOTIFIABLE_DOMAIN_EVENT_CATALOG)
      ) {
        return;
      }
      void fetchSnapshot();
    });

    return () => {
      isActive = false;
      stopPolling();
      if (inFlightKeyRef.current === targetKey) {
        inFlightKeyRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleWindowFocus);
      }
      unsubscribeEventBus();
    };
  }, [
    activeOrgId,
    authenticatedUserId,
    canViewNotifications,
    contextKey,
    eventBus,
    services.notifications,
  ]);

  const refreshNotifications = useCallback(async (): Promise<void> => {
    if (
      authenticatedUserId === null ||
      activeOrgId === null ||
      contextKey === null ||
      !canViewNotifications
    ) {
      setState(INITIAL_NOTIFICATION_STATE);
      return;
    }

    const targetKey = contextKey;
    setIsRefreshing(true);
    try {
      const [unreadResult, listResult] = await Promise.all([
        services.notifications.getUnreadCount(authenticatedUserId, activeOrgId),
        services.notifications.listNotifications(authenticatedUserId, activeOrgId, {
          page: 1,
          pageSize: NOTIFICATION_RECENT_PAGE_SIZE,
        }),
      ]);
      setState({
        contextKey: targetKey,
        unreadCount: unreadResult.unreadCount,
        recentNotifications: Object.freeze([...listResult.items]),
      });
    } catch {
      setState({
        contextKey: targetKey,
        unreadCount: 0,
        recentNotifications: EMPTY_NOTIFICATIONS,
      });
    } finally {
      setIsRefreshing(false);
    }
  }, [activeOrgId, authenticatedUserId, canViewNotifications, contextKey, services.notifications]);

  const markAsRead = useCallback(
    async (notificationId: NotificationId): Promise<Notification | null> => {
      if (
        authenticatedUserId === null ||
        activeOrgId === null ||
        contextKey === null ||
        !canViewNotifications
      ) {
        return null;
      }

      const updated = await services.notifications.markAsRead(
        authenticatedUserId,
        activeOrgId,
        notificationId,
      );
      const unreadResult = await services.notifications.getUnreadCount(
        authenticatedUserId,
        activeOrgId,
      );

      setState((current) => {
        if (current.contextKey !== contextKey) {
          return {
            contextKey,
            unreadCount: unreadResult.unreadCount,
            recentNotifications: EMPTY_NOTIFICATIONS,
          };
        }
        return {
          contextKey,
          unreadCount: unreadResult.unreadCount,
          recentNotifications: Object.freeze(
            current.recentNotifications.map((item) =>
              item.id === notificationId ? updated : item,
            ),
          ),
        };
      });

      return updated;
    },
    [activeOrgId, authenticatedUserId, canViewNotifications, contextKey, services.notifications],
  );

  const markAllAsRead = useCallback(async (): Promise<void> => {
    if (
      authenticatedUserId === null ||
      activeOrgId === null ||
      contextKey === null ||
      !canViewNotifications
    ) {
      return;
    }

    const { markedAt } = await services.notifications.markAllAsRead(
      authenticatedUserId,
      activeOrgId,
    );

    setState((current) => {
      if (current.contextKey !== contextKey) {
        return {
          contextKey,
          unreadCount: 0,
          recentNotifications: EMPTY_NOTIFICATIONS,
        };
      }
      return {
        contextKey,
        unreadCount: 0,
        recentNotifications: Object.freeze(
          current.recentNotifications.map((item) =>
            item.readAt === undefined ? Object.freeze({ ...item, readAt: markedAt }) : item,
          ),
        ),
      };
    });
  }, [activeOrgId, authenticatedUserId, canViewNotifications, contextKey, services.notifications]);

  const openNotification = useCallback(
    async (notificationId: NotificationId): Promise<OpenNotificationResult | null> => {
      if (
        authenticatedUserId === null ||
        activeOrgId === null ||
        contextKey === null ||
        !canViewNotifications
      ) {
        return null;
      }

      const result = await services.notifications.openNotification(
        authenticatedUserId,
        activeOrgId,
        notificationId,
      );
      const unreadResult = await services.notifications.getUnreadCount(
        authenticatedUserId,
        activeOrgId,
      );

      setState((current) => {
        if (current.contextKey !== contextKey) {
          return {
            contextKey,
            unreadCount: unreadResult.unreadCount,
            recentNotifications: EMPTY_NOTIFICATIONS,
          };
        }
        return {
          contextKey,
          unreadCount: unreadResult.unreadCount,
          recentNotifications: Object.freeze(
            current.recentNotifications.map((item) =>
              item.id === notificationId && result.readAt !== undefined
                ? Object.freeze({ ...item, readAt: result.readAt })
                : item,
            ),
          ),
        };
      });

      return result;
    },
    [activeOrgId, authenticatedUserId, canViewNotifications, contextKey, services.notifications],
  );

  const unreadCount =
    contextKey !== null && state.contextKey === contextKey ? state.unreadCount : 0;

  const recentNotifications = useMemo<readonly Notification[]>(() => {
    if (contextKey === null || state.contextKey !== contextKey) {
      return EMPTY_NOTIFICATIONS;
    }
    return state.recentNotifications;
  }, [contextKey, state.contextKey, state.recentNotifications]);

  const isLoading =
    contextKey !== null &&
    (isRefreshing || (state.contextKey !== contextKey && !isDocumentHidden()));

  const value = useMemo<NotificationContextValue>(
    () => ({
      unreadCount,
      recentNotifications,
      isLoading,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      openNotification,
    }),
    [
      isLoading,
      markAllAsRead,
      markAsRead,
      openNotification,
      recentNotifications,
      refreshNotifications,
      unreadCount,
    ],
  );

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}
