import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  evaluateAuthorization,
  type AuthorizationActor,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  asEntityId,
  asIsoDateTime,
  asNotificationId,
  asOrganizationId,
  asUserId,
  assertValidPaginationParams,
  type DomainEventEnvelope,
  type IsoDateTime,
  type NotificationId,
  type OrganizationId,
  type PaginatedResult,
  type PaginationParams,
  type Priority,
  type UserId,
} from '@/shared/kernel';
import { createLogger, type Logger } from '@/shared/logging';
import {
  NOTIFICATION_CATEGORIES,
  asNotificationPreferenceId,
  buildNotificationDeduplicationKey,
  type Notification,
  type NotificationCategory,
  type NotificationPreference,
  type NotificationPreferenceId,
} from '../../domain/notification';
import type {
  NotificationActorProfileSnapshot,
  NotificationContextPort,
} from '../ports/notification-context.port';
import type {
  NotificationListOptions,
  NotificationPreferenceRepositoryPort,
  NotificationRepositoryPort,
} from '../ports/notification-repository.port';

export interface NotificationCatalogDescriptor {
  readonly category: NotificationCategory;
  readonly priority: Priority;
  readonly titleKey: string;
}

/**
 * Curated catalog of notifiable domain events (ADR-0015 DN-02).
 * Unmapped event types do not generate notifications.
 */
export const NOTIFIABLE_DOMAIN_EVENT_CATALOG: Readonly<
  Record<string, NotificationCatalogDescriptor>
> = Object.freeze({
  'task.created': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.task_created',
  },
  'task.assigned': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.task_assigned',
  },
  'task.participant.added': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.task_participant_added',
  },
  'task.comment.created': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.task_comment_created',
  },
  'task.completed': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.task_completed',
  },
  'task.reopened': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.task_reopened',
  },
  'task.cancelled': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.task_cancelled',
  },
  'task.cancellation_requested': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.task_cancellation_requested',
  },
  'task.subtask.assigned': {
    category: NOTIFICATION_CATEGORIES.TASK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.subtask_assigned',
  },
  'kanban.card.moved': {
    category: NOTIFICATION_CATEGORIES.KANBAN,
    priority: PRIORITIES.LOW,
    titleKey: 'notifications.events.kanban_card_moved',
  },
  'task.impediment.created': {
    category: NOTIFICATION_CATEGORIES.IMPEDIMENT,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.impediment_created',
  },
  'task.impediment.transitioned': {
    category: NOTIFICATION_CATEGORIES.IMPEDIMENT,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.impediment_transitioned',
  },
  'bottleneck.project.evaluated': {
    category: NOTIFICATION_CATEGORIES.BOTTLENECK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.bottleneck_detected',
  },
  'feedback.created': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_created',
  },
  'feedback.assigned': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_assigned',
  },
  'feedback.status.transitioned': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_status_transitioned',
  },
  'feedback.resolution.confirmed': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_resolution_confirmed',
  },
  'feedback.message.created': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_message_created',
  },
  'feedback.internal_note.created': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_internal_note_created',
  },
  'feedback.contest.opened': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_contest_opened',
  },
  'feedback.contest.delegated': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_contest_delegated',
  },
  'feedback.contest.analysis_submitted': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.feedback_contest_analysis_submitted',
  },
  'feedback.contest.decided': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_contest_decided',
  },
  'feedback.reopen.requested': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_reopen_requested',
  },
  'feedback.reopen.decided': {
    category: NOTIFICATION_CATEGORIES.FEEDBACK,
    priority: PRIORITIES.HIGH,
    titleKey: 'notifications.events.feedback_reopen_decided',
  },
  'invitation.created': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.invitation_created',
  },
  'invitation.accepted': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.LOW,
    titleKey: 'notifications.events.invitation_accepted',
  },
  'project.member.added': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.project_member_added',
  },
  'project.member.role_updated': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.project_member_role_updated',
  },
  'team.member.added': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.team_member_added',
  },
  'team.managers.updated': {
    category: NOTIFICATION_CATEGORIES.ORGANIZATION,
    priority: PRIORITIES.MEDIUM,
    titleKey: 'notifications.events.team_managers_updated',
  },
});

const ALL_NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = Object.freeze(
  Object.values(NOTIFICATION_CATEGORIES),
);

const SENSITIVE_SUMMARY_KEYS: ReadonlySet<string> = new Set([
  'body',
  'text',
  'content',
  'description',
  'notebody',
  'internalnote',
  'internalnotes',
  'privatenote',
  'token',
  'code',
  'secret',
  'password',
  'passwordhash',
  'salt',
  'verifier',
  'authorization',
  'cookie',
]);

const notificationCategorySchema = z.enum([
  NOTIFICATION_CATEGORIES.TASK,
  NOTIFICATION_CATEGORIES.KANBAN,
  NOTIFICATION_CATEGORIES.IMPEDIMENT,
  NOTIFICATION_CATEGORIES.BOTTLENECK,
  NOTIFICATION_CATEGORIES.FEEDBACK,
  NOTIFICATION_CATEGORIES.ORGANIZATION,
  NOTIFICATION_CATEGORIES.SYSTEM,
]);

const notificationPrioritySchema = z.enum([
  PRIORITIES.LOW,
  PRIORITIES.MEDIUM,
  PRIORITIES.HIGH,
  PRIORITIES.CRITICAL,
]);

const listNotificationsSchema = z
  .object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    unreadOnly: z.boolean().optional(),
    category: notificationCategorySchema.optional(),
    priority: notificationPrioritySchema.optional(),
  })
  .strict();

const updatePreferencesSchema = z
  .object({
    inAppEnabled: z.boolean(),
    simulatedEmailEnabled: z.boolean(),
    enabledCategories: z.array(notificationCategorySchema),
  })
  .strict();

export interface ListNotificationsInput {
  readonly page?: number;
  readonly pageSize?: number;
  readonly unreadOnly?: boolean;
  readonly category?: NotificationCategory;
  readonly priority?: Priority;
}

export interface UpdateNotificationPreferencesInput {
  readonly inAppEnabled: boolean;
  readonly simulatedEmailEnabled: boolean;
  readonly enabledCategories: readonly NotificationCategory[];
}

export interface NotificationPreferenceView {
  readonly id?: NotificationPreferenceId;
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly enabledCategories: readonly NotificationCategory[];
  readonly inAppEnabled: boolean;
  readonly simulatedEmailEnabled: boolean;
  readonly updatedAt: IsoDateTime;
  readonly isDefault: boolean;
}

export interface OpenNotificationResult {
  readonly notificationId: NotificationId;
  readonly allowed: boolean;
  readonly reason: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly targetRoute?: string;
  readonly readAt?: IsoDateTime;
}

export interface ProcessDomainEventResult {
  readonly processed: boolean;
  readonly createdCount: number;
  readonly skippedCount: number;
  readonly simulatedEmailCount: number;
}

export interface NotificationServiceDependencies {
  readonly notifications: NotificationRepositoryPort;
  readonly preferences: NotificationPreferenceRepositoryPort;
  readonly context: NotificationContextPort;
  readonly logger?: Logger;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultUuidGenerator(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

function sanitizeSummaryMetadata(
  raw: Readonly<Record<string, string | number | boolean>> | undefined,
): Readonly<Record<string, string | number | boolean>> {
  if (!raw) {
    return Object.freeze({});
  }

  const sanitized: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    const normalizedKey = key.trim().toLowerCase().replace(/[_-]/gu, '');
    if (SENSITIVE_SUMMARY_KEYS.has(normalizedKey)) {
      continue;
    }
    if (
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean'
    ) {
      sanitized[key] = value;
    }
  }
  return Object.freeze(sanitized);
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: NotificationActorProfileSnapshot | null,
): AuthorizationActor {
  if (!profile) {
    return {
      isAuthenticated: true,
      userId: actorUserId,
    };
  }

  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE,
    },
    managedProjectIds: profile.managedProjectIds,
    participatedProjectIds: profile.participatedProjectIds,
    managedTeamIds: profile.managedTeamIds,
    memberTeamIds: profile.memberTeamIds,
    grants: profile.grants,
    explicitDenies: profile.explicitDenies,
  };
}

function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  message: string,
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, {
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

export class NotificationService {
  private readonly deps: NotificationServiceDependencies;
  private readonly logger: Logger;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: NotificationServiceDependencies) {
    this.deps = deps;
    this.logger = deps.logger ?? createLogger();
    this.now = deps.now ?? defaultNowIso;
    this.nextUuid = deps.generateUuid ?? defaultUuidGenerator;
  }

  /**
   * Processes a committed `DomainEventEnvelope` against the DN-02 catalog, recipient preferences,
   * local email simulation logging and idempotent `[organizationId+deduplicationKey]` persistence.
   */
  async processDomainEvent(event: DomainEventEnvelope): Promise<ProcessDomainEventResult> {
    const descriptor = NOTIFIABLE_DOMAIN_EVENT_CATALOG[event.eventType];
    if (!descriptor) {
      return Object.freeze({
        processed: false,
        createdCount: 0,
        skippedCount: 0,
        simulatedEmailCount: 0,
      });
    }

    const resolution = await this.deps.context.resolveEventContext(event);
    if (!resolution || resolution.recipientUserIds.length === 0) {
      return Object.freeze({
        processed: true,
        createdCount: 0,
        skippedCount: 0,
        simulatedEmailCount: 0,
      });
    }

    const safeSummaryMetadata = sanitizeSummaryMetadata({
      eventType: event.eventType,
      ...(resolution.projectId !== undefined ? { projectId: resolution.projectId } : {}),
      ...(resolution.summaryMetadata ?? {}),
    });

    const resourceType = resolution.targetResourceType ?? event.aggregateType;
    const resourceId = resolution.targetResourceId ?? event.aggregateId;
    const uniqueRecipients = [...new Set(resolution.recipientUserIds)];
    const createdAt = this.now();

    let createdCount = 0;
    let skippedCount = 0;
    let simulatedEmailCount = 0;

    for (const recipientUserId of uniqueRecipients) {
      const preference = await this.deps.preferences.findByUser(
        resolution.organizationId,
        recipientUserId,
      );

      const inAppEnabled = preference?.inAppEnabled ?? true;
      const simulatedEmailEnabled = preference?.simulatedEmailEnabled ?? false;
      const enabledCategories = preference?.enabledCategories ?? ALL_NOTIFICATION_CATEGORIES;
      const categoryEnabled = enabledCategories.includes(descriptor.category);

      if (!categoryEnabled) {
        skippedCount += 1;
        continue;
      }

      if (inAppEnabled) {
        const deduplicationKey = buildNotificationDeduplicationKey(event.eventId, recipientUserId);
        const notification: Notification = Object.freeze({
          id: asNotificationId(this.nextUuid()),
          organizationId: resolution.organizationId,
          recipientUserId,
          eventId: event.eventId,
          deduplicationKey,
          category: descriptor.category,
          priority: descriptor.priority,
          titleKey: descriptor.titleKey,
          summaryMetadata: safeSummaryMetadata,
          resourceType,
          resourceId,
          createdAt,
        });

        const inserted = await this.deps.notifications.saveIfNotExists(notification);
        if (inserted) {
          createdCount += 1;
        } else {
          skippedCount += 1;
        }
      } else {
        skippedCount += 1;
      }

      if (simulatedEmailEnabled) {
        simulatedEmailCount += 1;
        this.logger.info('notifications.simulated_email.recorded', {
          organizationId: resolution.organizationId,
          recipientUserId,
          eventId: event.eventId,
          eventType: event.eventType,
          category: descriptor.category,
          titleKey: descriptor.titleKey,
          resourceType,
          resourceId,
        });
      }
    }

    return Object.freeze({
      processed: true,
      createdCount,
      skippedCount,
      simulatedEmailCount,
    });
  }

  async listNotifications(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ListNotificationsInput = {},
  ): Promise<PaginatedResult<Notification>> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(listNotificationsSchema, input, 'Invalid notification list query.');

    const pagination: PaginationParams = { page: parsed.page, pageSize: parsed.pageSize };
    assertValidPaginationParams(pagination);

    const now = this.now();
    const profile = await this.deps.context.getActorProfile(validatedOrgId, validatedActorId);
    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_VIEW,
      resource: {
        kind: 'NOTIFICATION',
        exists: true,
        organizationId: validatedOrgId,
        ownerUserId: validatedActorId,
      },
      context: { now },
    });

    const listOptions: NotificationListOptions = {
      ...(parsed.unreadOnly !== undefined ? { unreadOnly: parsed.unreadOnly } : {}),
      ...(parsed.category !== undefined ? { category: parsed.category } : {}),
      ...(parsed.priority !== undefined ? { priority: parsed.priority } : {}),
    };

    return this.deps.notifications.listByRecipient(
      validatedOrgId,
      validatedActorId,
      pagination,
      listOptions,
    );
  }

  async getUnreadCount(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<{ readonly unreadCount: number }> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const profile = await this.deps.context.getActorProfile(validatedOrgId, validatedActorId);
    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_VIEW,
      resource: {
        kind: 'NOTIFICATION',
        exists: true,
        organizationId: validatedOrgId,
        ownerUserId: validatedActorId,
      },
      context: { now },
    });

    const unreadCount = await this.deps.notifications.countUnread(validatedOrgId, validatedActorId);
    return Object.freeze({ unreadCount });
  }

  async markAsRead(
    actorUserId: UserId,
    organizationId: OrganizationId,
    notificationId: NotificationId,
  ): Promise<Notification> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedNotificationId = asNotificationId(notificationId, 'notificationId');
    const now = this.now();

    const [profile, existing] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.notifications.findById(validatedOrgId, validatedNotificationId),
    ]);

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_VIEW,
      resource: {
        kind: 'NOTIFICATION',
        id: asEntityId(validatedNotificationId),
        exists: existing !== null,
        organizationId: validatedOrgId,
        ...(existing !== null ? { ownerUserId: existing.recipientUserId } : {}),
      },
      context: { now },
    });

    const readAt = existing!.readAt ?? now;
    if (existing!.readAt === undefined) {
      await this.deps.notifications.markAsRead(
        validatedOrgId,
        validatedActorId,
        validatedNotificationId,
        readAt,
      );
    }

    return Object.freeze({
      ...existing!,
      readAt,
    });
  }

  async markAllAsRead(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<{ readonly markedAt: IsoDateTime }> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const profile = await this.deps.context.getActorProfile(validatedOrgId, validatedActorId);
    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_VIEW,
      resource: {
        kind: 'NOTIFICATION',
        exists: true,
        organizationId: validatedOrgId,
        ownerUserId: validatedActorId,
      },
      context: { now },
    });

    await this.deps.notifications.markAllAsRead(validatedOrgId, validatedActorId, now);
    return Object.freeze({ markedAt: now });
  }

  /**
   * Opens a notification with real-time authorization revalidation on the target resource
   * (permission-matrix.md §11 scenario 16, ADR-0015 DN-04).
   * Never leaks `targetRoute` or private content when access has been revoked or resource deleted.
   */
  async openNotification(
    actorUserId: UserId,
    organizationId: OrganizationId,
    notificationId: NotificationId,
  ): Promise<OpenNotificationResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedNotificationId = asNotificationId(notificationId, 'notificationId');
    const now = this.now();

    const [profile, existing] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.notifications.findById(validatedOrgId, validatedNotificationId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);
    assertAuthorized({
      actor,
      action: PERMISSION_CODES.NOTIFICATION_VIEW,
      resource: {
        kind: 'NOTIFICATION',
        id: asEntityId(validatedNotificationId),
        exists: existing !== null,
        organizationId: validatedOrgId,
        ...(existing !== null ? { ownerUserId: existing.recipientUserId } : {}),
      },
      context: { now },
    });

    const notification = existing!;
    const readAt = notification.readAt ?? now;
    if (notification.readAt === undefined) {
      await this.deps.notifications.markAsRead(
        validatedOrgId,
        validatedActorId,
        validatedNotificationId,
        readAt,
      );
    }

    const target = await this.deps.context.resolveTargetResource(
      validatedOrgId,
      notification.resourceType,
      notification.resourceId,
    );

    if (!target || !target.exists) {
      return Object.freeze({
        notificationId: notification.id,
        allowed: false,
        reason: 'DENIED_RESOURCE_NOT_FOUND',
        resourceType: notification.resourceType,
        resourceId: notification.resourceId,
        readAt,
      });
    }

    if (target.deletedAt !== undefined) {
      return Object.freeze({
        notificationId: notification.id,
        allowed: false,
        reason: 'DENIED_RESOURCE_DELETED',
        resourceType: notification.resourceType,
        resourceId: notification.resourceId,
        readAt,
      });
    }

    if (
      target.resourceType === 'FeedbackInternalNote' &&
      target.createdBy === validatedActorId &&
      actor.organizationMembership?.role !== ORGANIZATION_ROLES.ADMIN
    ) {
      return Object.freeze({
        notificationId: notification.id,
        allowed: false,
        reason: 'DENIED_OUT_OF_SCOPE',
        resourceType: notification.resourceType,
        resourceId: notification.resourceId,
        readAt,
      });
    }

    const resourcePayload = {
      exists: true,
      organizationId: target.organizationId ?? validatedOrgId,
      ...(target.projectId !== undefined ? { projectId: target.projectId } : {}),
      ...(target.teamId !== undefined ? { teamId: target.teamId } : {}),
      ...(target.taskId !== undefined ? { taskId: target.taskId } : {}),
      ...(target.subtaskId !== undefined ? { subtaskId: target.subtaskId } : {}),
      ...(target.feedbackId !== undefined ? { feedbackId: target.feedbackId } : {}),
      ...(target.createdBy !== undefined ? { createdBy: target.createdBy } : {}),
      ...(target.ownerUserId !== undefined ? { ownerUserId: target.ownerUserId } : {}),
      ...(target.assigneeId !== undefined ? { assigneeId: target.assigneeId } : {}),
      ...(target.participantIds !== undefined ? { participantIds: target.participantIds } : {}),
      ...(target.archivedAt !== undefined ? { archivedAt: target.archivedAt } : {}),
    };

    const decision = evaluateAuthorization({
      actor,
      action: target.requiredPermission,
      resource: resourcePayload,
      context: { now },
    });

    if (!decision.allowed) {
      return Object.freeze({
        notificationId: notification.id,
        allowed: false,
        reason: decision.reasonCode,
        resourceType: notification.resourceType,
        resourceId: notification.resourceId,
        readAt,
      });
    }

    if (target.additionalRequiredPermissions !== undefined) {
      for (const extraPermission of target.additionalRequiredPermissions) {
        const extraDecision = evaluateAuthorization({
          actor,
          action: extraPermission,
          resource: resourcePayload,
          context: { now },
        });
        if (!extraDecision.allowed) {
          return Object.freeze({
            notificationId: notification.id,
            allowed: false,
            reason: extraDecision.reasonCode,
            resourceType: notification.resourceType,
            resourceId: notification.resourceId,
            readAt,
          });
        }
      }
    }

    return Object.freeze({
      notificationId: notification.id,
      allowed: true,
      reason: decision.reasonCode,
      resourceType: notification.resourceType,
      resourceId: notification.resourceId,
      targetRoute: target.targetRoute,
      readAt,
    });
  }

  async getPreferences(
    actorUserId: UserId,
    organizationId: OrganizationId,
  ): Promise<NotificationPreferenceView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const now = this.now();

    const [profile, existing] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.preferences.findByUser(validatedOrgId, validatedActorId),
    ]);

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_PREFERENCES_MANAGE,
      resource: {
        kind: 'NOTIFICATION',
        exists: true,
        organizationId: validatedOrgId,
        ownerUserId: validatedActorId,
      },
      context: { now },
    });

    if (existing) {
      return Object.freeze({
        id: existing.id,
        organizationId: existing.organizationId,
        userId: existing.userId,
        enabledCategories: Object.freeze([...existing.enabledCategories]),
        inAppEnabled: existing.inAppEnabled,
        simulatedEmailEnabled: existing.simulatedEmailEnabled,
        updatedAt: existing.updatedAt,
        isDefault: false,
      });
    }

    return Object.freeze({
      organizationId: validatedOrgId,
      userId: validatedActorId,
      enabledCategories: ALL_NOTIFICATION_CATEGORIES,
      inAppEnabled: true,
      simulatedEmailEnabled: false,
      updatedAt: now,
      isDefault: true,
    });
  }

  async updatePreferences(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: UpdateNotificationPreferencesInput,
  ): Promise<NotificationPreference> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(
      updatePreferencesSchema,
      input,
      'Invalid notification preferences payload.',
    );
    const now = this.now();

    const [profile, existing] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.preferences.findByUser(validatedOrgId, validatedActorId),
    ]);

    assertAuthorized({
      actor: toAuthorizationActor(validatedActorId, profile),
      action: PERMISSION_CODES.NOTIFICATION_PREFERENCES_MANAGE,
      resource: {
        kind: 'NOTIFICATION',
        exists: true,
        organizationId: validatedOrgId,
        ownerUserId: validatedActorId,
      },
      context: { now },
    });

    const dedupedCategories = Object.freeze([...new Set(parsed.enabledCategories)]);
    const preference: NotificationPreference = Object.freeze({
      id: existing?.id ?? asNotificationPreferenceId(this.nextUuid()),
      organizationId: validatedOrgId,
      userId: validatedActorId,
      enabledCategories: dedupedCategories,
      inAppEnabled: parsed.inAppEnabled,
      simulatedEmailEnabled: parsed.simulatedEmailEnabled,
      updatedAt: now,
    });

    await this.deps.preferences.save(preference);
    return preference;
  }
}
