import type {
  IsoDateTime,
  NotificationId,
  OrganizationId,
  PaginatedResult,
  PaginationParams,
  Priority,
  UserId,
} from '@/shared/kernel';
import type {
  Notification,
  NotificationCategory,
  NotificationPreference,
} from '../../domain/notification';

export type NotificationPriority = Priority;

export interface NotificationListOptions {
  readonly unreadOnly?: boolean;
  readonly category?: NotificationCategory;
  readonly priority?: NotificationPriority;
}

export interface NotificationRepositoryPort {
  findById(
    organizationId: OrganizationId,
    notificationId: NotificationId,
  ): Promise<Notification | null>;
  findByDeduplicationKey(
    organizationId: OrganizationId,
    deduplicationKey: string,
  ): Promise<Notification | null>;
  countUnread(organizationId: OrganizationId, recipientUserId: UserId): Promise<number>;
  listByRecipient(
    organizationId: OrganizationId,
    recipientUserId: UserId,
    pagination: PaginationParams,
    options?: NotificationListOptions,
  ): Promise<PaginatedResult<Notification>>;
  save(notification: Notification): Promise<void>;
  /**
   * Idempotently persists a notification only when no record with the same
   * `[organizationId+deduplicationKey]` already exists. Returns `true` when inserted.
   */
  saveIfNotExists(notification: Notification): Promise<boolean>;
  markAsRead(
    organizationId: OrganizationId,
    recipientUserId: UserId,
    notificationId: NotificationId,
    readAt: IsoDateTime,
  ): Promise<void>;
  markAllAsRead(
    organizationId: OrganizationId,
    recipientUserId: UserId,
    readAt: IsoDateTime,
  ): Promise<void>;
  delete(organizationId: OrganizationId, notificationId: NotificationId): Promise<void>;
  deleteByIds(
    organizationId: OrganizationId,
    notificationIds: readonly NotificationId[],
  ): Promise<number>;
}

export interface NotificationPreferenceRepositoryPort {
  findByUser(
    organizationId: OrganizationId,
    userId: UserId,
  ): Promise<NotificationPreference | null>;
  save(preference: NotificationPreference): Promise<void>;
}
