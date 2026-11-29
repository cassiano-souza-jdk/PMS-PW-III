import {
  IconArrowUpRight,
  IconBell,
  IconCheck,
  IconFilterOff,
  IconRefresh,
  IconSettings,
} from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import type { NotificationId } from '@/shared/kernel';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Label,
  cn,
} from '@/shared/ui';
import {
  NOTIFICATION_CATEGORY_LIST,
  NOTIFICATION_OPEN_DENIED_REASONS,
  NOTIFICATION_PRIORITY_LIST,
  type Notification,
  type NotificationCategory,
  type NotificationFilterState,
  type NotificationOpenDeniedOutcome,
  type NotificationPanelFeedback,
  type NotificationPriority,
} from '../application/contracts';
import {
  NOTIFICATION_CATEGORY_LABEL_IDS,
  NOTIFICATION_CONTROL_SELECT_CLASS_NAME,
  NOTIFICATION_PRIORITY_LABEL_IDS,
  NOTIFICATION_TEMPORAL_GROUP_LABEL_IDS,
  groupNotificationsByTime,
  resolveNotificationTitle,
} from './notifications-ui-helpers';

export interface NotificationsCenterPanelProps {
  readonly organizationName: string;
  readonly isDemoOrganization?: boolean;
  readonly canViewNotifications: boolean;
  readonly canManagePreferences: boolean;
  readonly notifications: readonly Notification[];
  readonly unreadCount: number;
  readonly total: number;
  readonly page: number;
  readonly totalPages: number;
  readonly filters: NotificationFilterState;
  readonly isLoading: boolean;
  readonly isBusy: boolean;
  readonly busyNotificationId: NotificationId | null;
  readonly feedback?: NotificationPanelFeedback | null;
  readonly accessDeniedOutcome?: NotificationOpenDeniedOutcome | null;
  readonly announcement?: string;
  readonly focusHeadingTrigger?: string;
  readonly onChangeFilters: (next: NotificationFilterState) => void;
  readonly onClearFilters: () => void;
  readonly onChangePage: (nextPage: number) => void;
  readonly onRefresh: () => void;
  readonly onMarkAsRead: (notificationId: NotificationId) => Promise<void>;
  readonly onMarkAllAsRead: () => Promise<void>;
  readonly onOpenNotification: (notificationId: NotificationId) => Promise<void>;
}

export function NotificationsCenterPanel({
  organizationName,
  isDemoOrganization = false,
  canViewNotifications,
  canManagePreferences,
  notifications,
  unreadCount,
  total,
  page,
  totalPages,
  filters,
  isLoading,
  isBusy,
  busyNotificationId,
  feedback = null,
  accessDeniedOutcome = null,
  announcement = '',
  focusHeadingTrigger,
  onChangeFilters,
  onClearFilters,
  onChangePage,
  onRefresh,
  onMarkAsRead,
  onMarkAllAsRead,
  onOpenNotification,
}: NotificationsCenterPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const sections = groupNotificationsByTime(notifications);
  const safeTotalPages = Math.max(1, totalPages);

  return (
    <section
      aria-labelledby="notifications-center-heading"
      className="mx-auto w-full max-w-5xl space-y-6"
    >
      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'notifications.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconBell className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1
            ref={headingRef}
            id="notifications-center-heading"
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'notifications.title' })}
          </h1>
          <Badge variant="secondary">{organizationName}</Badge>
          {isDemoOrganization ? (
            <Badge variant="demo">{intl.formatMessage({ id: 'demoBanner.badge' })}</Badge>
          ) : null}
          <Badge variant={unreadCount > 0 ? 'default' : 'outline'}>
            {intl.formatMessage({ id: 'notifications.bell.unreadCountSr' }, { count: unreadCount })}
          </Badge>
        </div>
        <p className="text-base text-muted-foreground">
          {intl.formatMessage({ id: 'notifications.subtitle' })}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {canManagePreferences ? (
            <Button asChild variant="outline" className="min-h-[44px] gap-2">
              <Link to="/notifications/preferences">
                <IconSettings className="h-4 w-4" aria-hidden="true" />
                <span>{intl.formatMessage({ id: 'notifications.actions.preferences' })}</span>
              </Link>
            </Button>
          ) : null}

          {canViewNotifications ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isLoading || isBusy}
                onClick={onRefresh}
                className="min-h-[44px] gap-2"
              >
                <IconRefresh className="h-4 w-4" aria-hidden="true" />
                <span>{intl.formatMessage({ id: 'notifications.actions.refresh' })}</span>
              </Button>

              <Button
                type="button"
                disabled={unreadCount === 0 || isBusy || isLoading}
                onClick={() => void onMarkAllAsRead()}
                className="min-h-[44px] gap-2"
              >
                <IconCheck className="h-4 w-4" aria-hidden="true" />
                <span>{intl.formatMessage({ id: 'notifications.actions.markAllAsRead' })}</span>
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {!canViewNotifications ? (
        <Alert variant="warning" role="alert">
          <AlertDescription>
            {intl.formatMessage({ id: 'notifications.noPermission' })}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {accessDeniedOutcome !== null ? (
            <Alert variant="warning" role="alert">
              <AlertTitle>
                {intl.formatMessage({ id: 'notifications.feedback.accessRevokedTitle' })}
              </AlertTitle>
              <AlertDescription>
                {intl.formatMessage({
                  id:
                    accessDeniedOutcome.reason ===
                      NOTIFICATION_OPEN_DENIED_REASONS.RESOURCE_NOT_FOUND ||
                    accessDeniedOutcome.reason === NOTIFICATION_OPEN_DENIED_REASONS.RESOURCE_DELETED
                      ? 'notifications.feedback.resourceUnavailableDescription'
                      : 'notifications.feedback.accessRevokedDescription',
                })}
              </AlertDescription>
            </Alert>
          ) : null}

          {feedback !== null ? (
            <Alert
              variant={
                feedback.type === 'destructive'
                  ? 'destructive'
                  : feedback.type === 'warning'
                    ? 'warning'
                    : feedback.type === 'info'
                      ? 'info'
                      : 'success'
              }
              role={feedback.type === 'destructive' ? 'alert' : 'status'}
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{intl.formatMessage({ id: 'notifications.filters.title' })}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="notifications-status-filter">
                    {intl.formatMessage({ id: 'notifications.filters.statusLabel' })}
                  </Label>
                  <select
                    id="notifications-status-filter"
                    value={filters.unreadOnly ? 'UNREAD' : 'ALL'}
                    disabled={isLoading || isBusy}
                    onChange={(event) =>
                      onChangeFilters({
                        ...filters,
                        unreadOnly: event.target.value === 'UNREAD',
                        page: 1,
                      })
                    }
                    className={NOTIFICATION_CONTROL_SELECT_CLASS_NAME}
                  >
                    <option value="ALL">
                      {intl.formatMessage({ id: 'notifications.filters.allStatusOption' })}
                    </option>
                    <option value="UNREAD">
                      {intl.formatMessage({ id: 'notifications.filters.unreadOnlyOption' })}
                    </option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="notifications-category-filter">
                    {intl.formatMessage({ id: 'notifications.filters.categoryLabel' })}
                  </Label>
                  <select
                    id="notifications-category-filter"
                    value={filters.category ?? ''}
                    disabled={isLoading || isBusy}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      onChangeFilters({
                        ...filters,
                        category:
                          nextValue !== '' ? (nextValue as NotificationCategory) : undefined,
                        page: 1,
                      });
                    }}
                    className={NOTIFICATION_CONTROL_SELECT_CLASS_NAME}
                  >
                    <option value="">
                      {intl.formatMessage({ id: 'notifications.filters.allCategoriesOption' })}
                    </option>
                    {NOTIFICATION_CATEGORY_LIST.map((category) => (
                      <option key={category} value={category}>
                        {intl.formatMessage({ id: NOTIFICATION_CATEGORY_LABEL_IDS[category] })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="notifications-priority-filter">
                    {intl.formatMessage({ id: 'notifications.filters.priorityLabel' })}
                  </Label>
                  <select
                    id="notifications-priority-filter"
                    value={filters.priority ?? ''}
                    disabled={isLoading || isBusy}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      onChangeFilters({
                        ...filters,
                        priority:
                          nextValue !== '' ? (nextValue as NotificationPriority) : undefined,
                        page: 1,
                      });
                    }}
                    className={NOTIFICATION_CONTROL_SELECT_CLASS_NAME}
                  >
                    <option value="">
                      {intl.formatMessage({ id: 'notifications.filters.allPrioritiesOption' })}
                    </option>
                    {NOTIFICATION_PRIORITY_LIST.map((priority) => (
                      <option key={priority} value={priority}>
                        {intl.formatMessage({ id: NOTIFICATION_PRIORITY_LABEL_IDS[priority] })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isLoading || isBusy}
                    onClick={onClearFilters}
                    className="min-h-[44px] w-full gap-2"
                  >
                    <IconFilterOff className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'notifications.filters.clearAction' })}</span>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {isLoading && notifications.length === 0 ? (
            <p role="status" className="py-4 text-sm text-muted-foreground">
              {intl.formatMessage({ id: 'notifications.popover.loading' })}
            </p>
          ) : sections.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center space-y-2">
                <h2 className="text-lg font-semibold text-foreground">
                  {intl.formatMessage({ id: 'notifications.feedback.emptyTitle' })}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'notifications.feedback.emptyDescription' })}
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-6">
              {sections.map((section) => {
                const sectionHeadingId = `notifications-group-${section.group}`;
                return (
                  <section
                    key={section.group}
                    aria-labelledby={sectionHeadingId}
                    className="space-y-3"
                  >
                    <h2 id={sectionHeadingId} className="text-lg font-semibold text-foreground">
                      {intl.formatMessage({
                        id: NOTIFICATION_TEMPORAL_GROUP_LABEL_IDS[section.group],
                      })}
                    </h2>

                    <ul className="space-y-3">
                      {section.items.map((item) => {
                        const isUnread = item.readAt === undefined;
                        const isItemBusy = busyNotificationId === item.id;
                        const titleText = resolveNotificationTitle(item.titleKey, intl);

                        return (
                          <li key={item.id}>
                            <Card
                              className={cn(
                                'transition-colors',
                                isUnread ? 'border-primary/40 bg-primary/5' : 'bg-card',
                              )}
                            >
                              <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant={isUnread ? 'default' : 'outline'}>
                                      {intl.formatMessage({
                                        id: isUnread
                                          ? 'notifications.status.unread'
                                          : 'notifications.status.read',
                                      })}
                                    </Badge>
                                    <Badge variant="secondary">
                                      {intl.formatMessage({
                                        id: NOTIFICATION_CATEGORY_LABEL_IDS[item.category],
                                      })}
                                    </Badge>
                                    <Badge variant="outline">
                                      {intl.formatMessage({
                                        id: NOTIFICATION_PRIORITY_LABEL_IDS[item.priority],
                                      })}
                                    </Badge>
                                    <span className="text-xs text-muted-foreground">
                                      {intl.formatDate(item.createdAt, {
                                        dateStyle: 'short',
                                        timeStyle: 'short',
                                      })}
                                    </span>
                                  </div>

                                  <h3 className="text-base font-semibold text-foreground">
                                    {titleText}
                                  </h3>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    disabled={isBusy || isItemBusy}
                                    onClick={() => void onOpenNotification(item.id)}
                                    className="min-h-[44px] gap-1.5"
                                  >
                                    <IconArrowUpRight className="h-4 w-4" aria-hidden="true" />
                                    <span>
                                      {intl.formatMessage({
                                        id: 'notifications.actions.openResource',
                                      })}
                                    </span>
                                  </Button>

                                  {isUnread ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      disabled={isBusy || isItemBusy}
                                      onClick={() => void onMarkAsRead(item.id)}
                                      className="min-h-[44px]"
                                    >
                                      {intl.formatMessage({
                                        id: 'notifications.actions.markAsRead',
                                      })}
                                    </Button>
                                  ) : null}
                                </div>
                              </CardContent>
                            </Card>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-sm text-muted-foreground">
              {intl.formatMessage(
                { id: 'notifications.pagination.summary' },
                { page, totalPages: safeTotalPages, total },
              )}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1 || isLoading || isBusy}
                onClick={() => onChangePage(page - 1)}
                className="min-h-[44px]"
              >
                {intl.formatMessage({ id: 'notifications.pagination.previous' })}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={page >= safeTotalPages || isLoading || isBusy}
                onClick={() => onChangePage(page + 1)}
                className="min-h-[44px]"
              >
                {intl.formatMessage({ id: 'notifications.pagination.next' })}
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
