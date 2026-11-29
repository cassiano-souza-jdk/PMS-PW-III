import type { AppErrorCode } from '@/shared/errors';
import {
  PRIORITIES,
  type IsoDateTime,
  type NotificationId,
  type PaginatedResult,
} from '@/shared/kernel';
import {
  NOTIFICATION_CATEGORIES,
  asNotificationPreferenceId,
  buildNotificationDeduplicationKey,
  type Notification,
  type NotificationCategory,
  type NotificationPreference,
  type NotificationPreferenceId,
} from '../domain/notification';
import type {
  NotificationListOptions,
  NotificationPriority,
} from './ports/notification-repository.port';
import {
  NOTIFIABLE_DOMAIN_EVENT_CATALOG,
  type ListNotificationsInput,
  type NotificationCatalogDescriptor,
  type NotificationPreferenceView,
  type OpenNotificationResult,
  type ProcessDomainEventResult,
  type UpdateNotificationPreferencesInput,
} from './services/notification-service';

export {
  NOTIFIABLE_DOMAIN_EVENT_CATALOG,
  NOTIFICATION_CATEGORIES,
  asNotificationPreferenceId,
  buildNotificationDeduplicationKey,
  type ListNotificationsInput,
  type Notification,
  type NotificationCatalogDescriptor,
  type NotificationCategory,
  type NotificationListOptions,
  type NotificationPreference,
  type NotificationPreferenceId,
  type NotificationPreferenceView,
  type NotificationPriority,
  type OpenNotificationResult,
  type ProcessDomainEventResult,
  type UpdateNotificationPreferencesInput,
};

export const NOTIFICATION_CATEGORY_LIST: readonly NotificationCategory[] = Object.freeze([
  NOTIFICATION_CATEGORIES.TASK,
  NOTIFICATION_CATEGORIES.KANBAN,
  NOTIFICATION_CATEGORIES.IMPEDIMENT,
  NOTIFICATION_CATEGORIES.BOTTLENECK,
  NOTIFICATION_CATEGORIES.FEEDBACK,
  NOTIFICATION_CATEGORIES.ORGANIZATION,
  NOTIFICATION_CATEGORIES.SYSTEM,
]);

export const NOTIFICATION_PRIORITY_LIST: readonly NotificationPriority[] = Object.freeze([
  PRIORITIES.LOW,
  PRIORITIES.MEDIUM,
  PRIORITIES.HIGH,
  PRIORITIES.CRITICAL,
]);

export const NOTIFICATION_TEMPORAL_GROUPS = {
  TODAY: 'TODAY',
  YESTERDAY: 'YESTERDAY',
  EARLIER: 'EARLIER',
} as const;

export type NotificationTemporalGroup =
  (typeof NOTIFICATION_TEMPORAL_GROUPS)[keyof typeof NOTIFICATION_TEMPORAL_GROUPS];

export const NOTIFICATION_OPEN_DENIED_REASONS = {
  RESOURCE_NOT_FOUND: 'DENIED_RESOURCE_NOT_FOUND',
  RESOURCE_DELETED: 'DENIED_RESOURCE_DELETED',
} as const;

export type NotificationPaginatedResult = PaginatedResult<Notification>;

export interface NotificationUnreadCountView {
  readonly unreadCount: number;
}

export interface NotificationFilterState {
  readonly unreadOnly: boolean;
  readonly category?: NotificationCategory;
  readonly priority?: NotificationPriority;
  readonly page: number;
  readonly pageSize: number;
}

export interface NotificationOpenAllowedOutcome {
  readonly notificationId: NotificationId;
  readonly allowed: true;
  readonly reason: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly targetRoute: string;
  readonly readAt?: IsoDateTime;
}

export interface NotificationOpenDeniedOutcome {
  readonly notificationId: NotificationId;
  readonly allowed: false;
  readonly reason: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly readAt?: IsoDateTime;
}

export type NotificationOpenOutcome =
  NotificationOpenAllowedOutcome | NotificationOpenDeniedOutcome;

/**
 * Converts `OpenNotificationResult` into a strict discriminated union so UI components
 * never attempt to navigate or leak a `targetRoute` when access is denied/revoked (ADR-0015 DN-04).
 */
export function toNotificationOpenOutcome(result: OpenNotificationResult): NotificationOpenOutcome {
  if (result.allowed && result.targetRoute !== undefined) {
    return Object.freeze({
      notificationId: result.notificationId,
      allowed: true,
      reason: result.reason,
      resourceType: result.resourceType,
      resourceId: result.resourceId,
      targetRoute: result.targetRoute,
      ...(result.readAt !== undefined ? { readAt: result.readAt } : {}),
    });
  }

  return Object.freeze({
    notificationId: result.notificationId,
    allowed: false,
    reason: result.reason,
    resourceType: result.resourceType,
    resourceId: result.resourceId,
    ...(result.readAt !== undefined ? { readAt: result.readAt } : {}),
  });
}

export interface NotificationPreferencesFormState {
  readonly inAppEnabled: boolean;
  readonly simulatedEmailEnabled: boolean;
  readonly enabledCategories: readonly NotificationCategory[];
}

export interface NotificationPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
