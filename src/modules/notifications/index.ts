export {
  NOTIFICATION_CATEGORIES,
  asNotificationPreferenceId,
  buildNotificationDeduplicationKey,
  type Notification,
  type NotificationCategory,
  type NotificationPreference,
  type NotificationPreferenceId,
} from './domain/notification';
export type {
  NotificationListOptions,
  NotificationPreferenceRepositoryPort,
  NotificationPriority,
  NotificationRepositoryPort,
} from './application/ports/notification-repository.port';
export type {
  NotificationActorProfileSnapshot,
  NotificationContextPort,
  NotificationEventResolutionSnapshot,
  NotificationOrganizationMemberSnapshot,
  NotificationTargetResourceSnapshot,
} from './application/ports/notification-context.port';
export {
  NOTIFIABLE_DOMAIN_EVENT_CATALOG,
  NotificationService,
  type ListNotificationsInput,
  type NotificationCatalogDescriptor,
  type NotificationPreferenceView,
  type NotificationServiceDependencies,
  type OpenNotificationResult,
  type ProcessDomainEventResult,
  type UpdateNotificationPreferencesInput,
} from './application/services/notification-service';
