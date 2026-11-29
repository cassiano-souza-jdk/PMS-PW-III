import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useNotifications, useOrganization, usePermission } from '@/app/providers';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  toNotificationOpenOutcome,
  type NotificationFilterState,
  type NotificationOpenDeniedOutcome,
  type NotificationPaginatedResult,
  type NotificationPanelFeedback,
} from '@/modules/notifications';
import { NotificationsCenterPanel } from '@/modules/notifications/presentation';
import type { NotificationId } from '@/shared/kernel';
import { resolveTaskPageErrorMessageId } from './task-page-helpers';
import { TaskPageStatusView } from './task-page-status-view';

const INITIAL_FILTERS: NotificationFilterState = {
  unreadOnly: false,
  page: 1,
  pageSize: 20,
};

interface LoadedNotificationsState {
  readonly contextKey: string | null;
  readonly result: NotificationPaginatedResult | null;
}

const INITIAL_STATE: LoadedNotificationsState = {
  contextKey: null,
  result: null,
};

export function NotificationsPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { can } = usePermission();
  const { unreadCount, refreshNotifications, markAsRead, markAllAsRead, openNotification } =
    useNotifications();

  const [filters, setFilters] = useState<NotificationFilterState>(INITIAL_FILTERS);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [busyNotificationId, setBusyNotificationId] = useState<NotificationId | null>(null);
  const [feedback, setFeedback] = useState<NotificationPanelFeedback | null>(null);
  const [accessDeniedOutcome, setAccessDeniedOutcome] =
    useState<NotificationOpenDeniedOutcome | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [state, setState] = useState<LoadedNotificationsState>(INITIAL_STATE);

  const canViewNotifications =
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.NOTIFICATION_VIEW, {
      kind: 'NOTIFICATION',
      ownerUserId: user.id,
    });

  const canManagePreferences =
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.NOTIFICATION_PREFERENCES_MANAGE, {
      kind: 'NOTIFICATION',
      ownerUserId: user.id,
    });

  const contextKey =
    user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${filters.page}:${filters.pageSize}:${filters.unreadOnly ? 'unread' : 'all'}:${filters.category ?? 'any'}:${filters.priority ?? 'any'}:${reloadNonce}`
      : null;

  const fetchNotificationsPage = useCallback(async () => {
    if (
      user === null ||
      activeOrganization === null ||
      contextKey === null ||
      !canViewNotifications
    ) {
      return;
    }

    const result = await services.notifications.listNotifications(user.id, activeOrganization.id, {
      page: filters.page,
      pageSize: filters.pageSize,
      ...(filters.unreadOnly ? { unreadOnly: true } : {}),
      ...(filters.category !== undefined ? { category: filters.category } : {}),
      ...(filters.priority !== undefined ? { priority: filters.priority } : {}),
    });

    setState({
      contextKey,
      result,
    });
  }, [activeOrganization, canViewNotifications, contextKey, filters, services.notifications, user]);

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    if (!canViewNotifications) {
      return;
    }

    let isActive = true;
    const targetUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;

    async function load() {
      try {
        const result = await services.notifications.listNotifications(targetUserId, targetOrgId, {
          page: filters.page,
          pageSize: filters.pageSize,
          ...(filters.unreadOnly ? { unreadOnly: true } : {}),
          ...(filters.category !== undefined ? { category: filters.category } : {}),
          ...(filters.priority !== undefined ? { priority: filters.priority } : {}),
        });
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          result,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          result: {
            items: [],
            total: 0,
            page: filters.page,
            pageSize: filters.pageSize,
            totalPages: 1,
          },
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [
    activeOrganization,
    canViewNotifications,
    contextKey,
    filters,
    intl,
    services.notifications,
    user,
  ]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'notifications.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView kind="no-org" headingId="notifications-no-org-heading" headingText="" />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = canViewNotifications && contextKey !== null && !isCurrentContext;
  const currentResult = isCurrentContext ? state.result : null;

  const handleRefresh = () => {
    setFeedback(null);
    setAccessDeniedOutcome(null);
    setReloadNonce((prev) => prev + 1);
    void refreshNotifications();
  };

  const handleMarkAsRead = async (notificationId: NotificationId) => {
    setFeedback(null);
    setBusyNotificationId(notificationId);
    setIsBusy(true);
    try {
      await markAsRead(notificationId);
      await fetchNotificationsPage();
      const message = intl.formatMessage({ id: 'notifications.feedback.markedAsRead' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setBusyNotificationId(null);
      setIsBusy(false);
    }
  };

  const handleMarkAllAsRead = async () => {
    setFeedback(null);
    setIsBusy(true);
    try {
      await markAllAsRead();
      await fetchNotificationsPage();
      const message = intl.formatMessage({ id: 'notifications.feedback.markedAllAsRead' });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleOpenNotification = async (notificationId: NotificationId) => {
    setFeedback(null);
    setAccessDeniedOutcome(null);
    setBusyNotificationId(notificationId);
    setIsBusy(true);
    try {
      const result = await openNotification(notificationId);
      if (result === null) {
        return;
      }
      const outcome = toNotificationOpenOutcome(result);
      if (outcome.allowed) {
        void navigate(outcome.targetRoute);
        return;
      }
      setAccessDeniedOutcome(outcome);
      setAnnouncement(intl.formatMessage({ id: 'notifications.feedback.accessRevokedTitle' }));
      await fetchNotificationsPage();
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setBusyNotificationId(null);
      setIsBusy(false);
    }
  };

  return (
    <NotificationsCenterPanel
      organizationName={activeOrganization.name}
      isDemoOrganization={activeOrganization.isDemo}
      canViewNotifications={canViewNotifications}
      canManagePreferences={canManagePreferences}
      notifications={currentResult?.items ?? []}
      unreadCount={unreadCount}
      total={currentResult?.total ?? 0}
      page={currentResult?.page ?? filters.page}
      totalPages={currentResult?.totalPages ?? 1}
      filters={filters}
      isLoading={isLoading}
      isBusy={isBusy}
      busyNotificationId={busyNotificationId}
      feedback={feedback}
      accessDeniedOutcome={accessDeniedOutcome}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onChangeFilters={(next) => {
        setFeedback(null);
        setAccessDeniedOutcome(null);
        setFilters(next);
      }}
      onClearFilters={() => {
        setFeedback(null);
        setAccessDeniedOutcome(null);
        setFilters(INITIAL_FILTERS);
      }}
      onChangePage={(nextPage) => {
        setFeedback(null);
        setFilters((prev) => ({ ...prev, page: Math.max(1, nextPage) }));
      }}
      onRefresh={handleRefresh}
      onMarkAsRead={handleMarkAsRead}
      onMarkAllAsRead={handleMarkAllAsRead}
      onOpenNotification={handleOpenNotification}
    />
  );
}

export default NotificationsPage;
