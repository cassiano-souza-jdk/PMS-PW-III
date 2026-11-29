import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_COLUMN_IDS,
  DEMO_FEEDBACK_IDS,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { PERMISSION_CODES, PERMISSION_SCOPE_TYPES, asDenyRuleId } from '@/modules/authorization';
import { asOrganizationMemberId } from '@/modules/organizations';
import { AuthorizationError, ConflictError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  asCorrelationId,
  asEntityId,
  asEventId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  createDomainEvent,
  type IsoDateTime,
} from '@/shared/kernel';
import { createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { NOTIFICATION_CATEGORIES, buildNotificationDeduplicationKey } from '../../index';

const FIXED_NOW = asIsoDateTime('2026-05-10T10:00:00.000Z');
const EARLIER_NOW = asIsoDateTime('2026-05-09T10:00:00.000Z');
const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999999101');
const ORG_B_ADMIN_ID = asUserId('99999999-9999-4999-8999-999999999201');
const ORG_B_MEMBER_ID = asUserId('99999999-9999-4999-8999-999999999202');

describe('NotificationService — Integration with Dexie & PostCommitDomainEventBus (F11-T05)', () => {
  let container: AppCompositionContainer;
  let memorySink: ReturnType<typeof createMemoryLogSink>;
  let currentNow: IsoDateTime;

  beforeEach(async () => {
    currentNow = FIXED_NOW;
    memorySink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'debug', sink: memorySink });
    container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_notif_int_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: () => currentNow,
    });
    await ensureDatabaseOpen(container.db);
    await container.seedDemoOrganization(FIXED_NOW);
  });

  afterEach(async () => {
    if (container.db.isOpen()) {
      container.db.close();
    }
    await container.db.delete();
  });

  it('dispatches post-commit events, deduplicates idempotently (eventId:recipientUserId), and isolates subscriber errors without aborting committed mutations', async () => {
    // 1. Committed task assignment triggers PostCommitDomainEventBus -> NotificationService
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    const memberList = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberList.total).toBe(1);
    const createdNotif = memberList.items[0]!;
    expect(createdNotif.deduplicationKey).toBe(
      buildNotificationDeduplicationKey(createdNotif.eventId, DEMO_MEMBER_USER_ID),
    );
    expect(createdNotif.category).toBe(NOTIFICATION_CATEGORIES.TASK);
    expect(createdNotif.titleKey).toBe('notifications.events.task_assigned');

    // Actor (ADMIN) is not notified for their own operational action
    const adminUnread = await container.services.notifications.getUnreadCount(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    expect(adminUnread.unreadCount).toBe(0);

    // 2. Re-processing the exact same DomainEventEnvelope is idempotent
    const dispatched = container.eventBus.getDispatchedEvents();
    const assignEvent = dispatched.find((event) => event.eventType === 'task.assigned');
    expect(assignEvent).toBeDefined();

    const replayResult = await container.services.notifications.processDomainEvent(assignEvent!);
    expect(replayResult.processed).toBe(true);
    expect(replayResult.createdCount).toBe(0);
    expect(replayResult.skippedCount).toBe(1);

    const afterReplay = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(afterReplay.total).toBe(1);

    // Direct repository save() rejects conflicting deduplicationKey with ConflictError
    await expect(
      container.repositories.notifications.notifications.save({
        ...createdNotif,
        id:
          createdNotif.id === createdNotif.id
            ? (crypto.randomUUID() as typeof createdNotif.id)
            : createdNotif.id,
      }),
    ).rejects.toThrowError(ConflictError);

    // 3. Subscriber failure inside notification persistence NEVER aborts the committed mutation
    const originalSaveIfNotExists =
      container.repositories.notifications.notifications.saveIfNotExists.bind(
        container.repositories.notifications.notifications,
      );
    container.repositories.notifications.notifications.saveIfNotExists = () =>
      Promise.reject(new Error('Simulated Dexie notification write failure'));

    try {
      const createdTask = await container.services.tasks.createTask(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        DEMO_PROJECT_ID,
        {
          columnId: DEMO_COLUMN_IDS.TODO,
          title: 'Tarefa persistida mesmo com falha no subscriber de notificacao',
          priority: PRIORITIES.HIGH,
          assigneeId: DEMO_MEMBER_USER_ID,
        },
      );

      const persistedTask = await container.repositories.tasks.tasks.findById(
        DEMO_ORG_ID,
        createdTask.id,
      );
      expect(persistedTask).not.toBeNull();
      expect(persistedTask?.title).toBe(
        'Tarefa persistida mesmo com falha no subscriber de notificacao',
      );
      expect(
        memorySink.entries.some(
          (entry) =>
            entry.level === 'error' &&
            entry.message === 'notifications.post_commit_dispatch_failed',
        ),
      ).toBe(true);
    } finally {
      container.repositories.notifications.notifications.saveIfNotExists = originalSaveIfNotExists;
    }
  });

  it('persists preferences reusing existing.id, enforces channel/category toggles & simulatedEmailEnabled logging, and filters/paginates notifications', async () => {
    // 1. Default preferences before first update
    const defaultPref = await container.services.notifications.getPreferences(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(defaultPref.isDefault).toBe(true);
    expect(defaultPref.inAppEnabled).toBe(true);
    expect(defaultPref.simulatedEmailEnabled).toBe(false);
    expect(defaultPref.enabledCategories).toContain(NOTIFICATION_CATEGORIES.TASK);

    // 2. Save custom preferences (inAppEnabled=false, simulatedEmailEnabled=true, TASK only)
    const savedPref1 = await container.services.notifications.updatePreferences(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      {
        inAppEnabled: false,
        simulatedEmailEnabled: true,
        enabledCategories: [NOTIFICATION_CATEGORIES.TASK, NOTIFICATION_CATEGORIES.TASK],
      },
    );
    expect(savedPref1.inAppEnabled).toBe(false);
    expect(savedPref1.simulatedEmailEnabled).toBe(true);
    expect(savedPref1.enabledCategories).toEqual([NOTIFICATION_CATEGORIES.TASK]);

    // Dispatching task.assigned with inAppEnabled=false skips in-app creation but records simulated email
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    const unreadWithInAppDisabled = await container.services.notifications.getUnreadCount(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(unreadWithInAppDisabled.unreadCount).toBe(0);
    expect(
      memorySink.entries.some(
        (entry) =>
          entry.message === 'notifications.simulated_email.recorded' &&
          entry.context?.recipientUserId === DEMO_MEMBER_USER_ID,
      ),
    ).toBe(true);

    // 3. Re-enable inAppEnabled and verify existing.id reuse
    const savedPref2 = await container.services.notifications.updatePreferences(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      {
        inAppEnabled: true,
        simulatedEmailEnabled: false,
        enabledCategories: [NOTIFICATION_CATEGORIES.TASK],
      },
    );
    expect(savedPref2.id).toBe(savedPref1.id);

    const loadedPref = await container.services.notifications.getPreferences(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(loadedPref.isDefault).toBe(false);
    expect(loadedPref.id).toBe(savedPref1.id);

    // Disabled category (FEEDBACK) does not create notification or simulated email for MEMBER
    await container.services.notifications.processDomainEvent(
      createDomainEvent({
        eventId: asEventId(crypto.randomUUID()),
        eventType: 'feedback.status.transitioned',
        occurredAt: FIXED_NOW,
        organizationId: DEMO_ORG_ID,
        actorId: DEMO_ADMIN_USER_ID,
        correlationId: asCorrelationId(crypto.randomUUID()),
        aggregateType: 'Feedback',
        aggregateId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
        payload: {
          feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
          toStatus: 'IN_PROGRESS',
        },
      }),
    );
    const memberAfterDisabledFeedback = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberAfterDisabledFeedback.total).toBe(0);

    // 4. Create multiple TASK notifications at different timestamps to validate filters & pagination
    currentNow = EARLIER_NOW;
    const earlierEventId = asEventId(crypto.randomUUID());
    await container.services.notifications.processDomainEvent(
      createDomainEvent({
        eventId: earlierEventId,
        eventType: 'task.comment.created',
        occurredAt: EARLIER_NOW,
        organizationId: DEMO_ORG_ID,
        actorId: DEMO_ADMIN_USER_ID,
        correlationId: asCorrelationId(crypto.randomUUID()),
        aggregateType: 'Task',
        aggregateId: DEMO_TASK_IDS.FOUNDATION_TASK,
        payload: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
      }),
    );

    currentNow = FIXED_NOW;
    const newerEventId = asEventId(crypto.randomUUID());
    await container.services.notifications.processDomainEvent(
      createDomainEvent({
        eventId: newerEventId,
        eventType: 'task.assigned',
        occurredAt: FIXED_NOW,
        organizationId: DEMO_ORG_ID,
        actorId: DEMO_ADMIN_USER_ID,
        correlationId: asCorrelationId(crypto.randomUUID()),
        aggregateType: 'Task',
        aggregateId: DEMO_TASK_IDS.KANBAN_FLOW_TASK,
        payload: { taskId: DEMO_TASK_IDS.KANBAN_FLOW_TASK, assigneeId: DEMO_MEMBER_USER_ID },
      }),
    );

    const page1 = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      { page: 1, pageSize: 1, unreadOnly: true },
    );
    expect(page1.total).toBe(2);
    expect(page1.totalPages).toBe(2);
    expect(page1.items[0]?.priority).toBe(PRIORITIES.HIGH);

    const highPriorityOnly = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      { priority: PRIORITIES.HIGH, category: NOTIFICATION_CATEGORIES.TASK },
    );
    expect(highPriorityOnly.total).toBe(1);
    expect(highPriorityOnly.items[0]?.titleKey).toBe('notifications.events.task_assigned');

    await container.services.notifications.markAsRead(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      page1.items[0]!.id,
    );
    const afterSingleRead = await container.services.notifications.getUnreadCount(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(afterSingleRead.unreadCount).toBe(1);

    await container.services.notifications.markAllAsRead(DEMO_MEMBER_USER_ID, DEMO_ORG_ID);
    const afterAllRead = await container.services.notifications.getUnreadCount(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(afterAllRead.unreadCount).toBe(0);
  });

  it('enforces strict ownResourceRule ownership (even ADMIN cannot read/mark/open another user notification) and Scenario 16 destination revalidation (revocation & soft-delete)', async () => {
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    const memberNotifs = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberNotifs.total).toBe(1);
    const memberNotifId = memberNotifs.items[0]!.id;

    // Ownership isolation: ADMIN is denied on MEMBER's notification
    await expect(
      container.services.notifications.markAsRead(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, memberNotifId),
    ).rejects.toThrowError(AuthorizationError);

    await expect(
      container.services.notifications.openNotification(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        memberNotifId,
      ),
    ).rejects.toThrowError(AuthorizationError);

    // Scenario 16a: Allowed before revocation
    const allowedOpen = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      memberNotifId,
    );
    expect(allowedOpen.allowed).toBe(true);
    expect(allowedOpen.targetRoute).toBe(
      `/projects/${DEMO_PROJECT_ID}/tasks/${DEMO_TASK_IDS.KANBAN_FLOW_TASK}`,
    );
    expect(allowedOpen.readAt).toBe(FIXED_NOW);

    // Scenario 16b: Access revoked via ExplicitDenyRule -> allowed=false, no targetRoute
    const denyRuleId = asDenyRuleId(crypto.randomUUID());
    await container.repositories.authorization.explicitDenyRules.save({
      id: denyRuleId,
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
      scopeId: asEntityId(DEMO_PROJECT_ID),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Revogacao para Cenario 16',
    });

    const revokedOpen = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      memberNotifId,
    );
    expect(revokedOpen.allowed).toBe(false);
    expect(revokedOpen.reason).toBe('DENIED_EXPLICIT_DENY');
    expect(revokedOpen.targetRoute).toBeUndefined();

    // Revoke deny rule and instead soft-delete target task -> DENIED_RESOURCE_DELETED, no targetRoute
    await container.repositories.authorization.explicitDenyRules.revoke(
      DEMO_ORG_ID,
      denyRuleId,
      FIXED_NOW,
    );
    const task = await container.repositories.tasks.tasks.findById(
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
    );
    expect(task).not.toBeNull();
    await container.repositories.tasks.tasks.save({
      ...task!,
      deletedAt: FIXED_NOW,
    });

    const deletedOpen = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      memberNotifId,
    );
    expect(deletedOpen.allowed).toBe(false);
    expect(deletedOpen.reason).toBe('DENIED_RESOURCE_DELETED');
    expect(deletedOpen.targetRoute).toBeUndefined();
  });

  it('enforces cross-organization and isDemo isolation and prevents feedback.internal_note.created metadata/body leakage', async () => {
    // 1. Seed a non-demo second organization (ORG_B)
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Organizacao Externa B',
      slug: 'org-externa-b',
      isDemo: false,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.users.users.save({
      id: ORG_B_ADMIN_ID,
      email: 'admin-b@orgb.local',
      displayName: 'Admin Org B',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.users.users.save({
      id: ORG_B_MEMBER_ID,
      email: 'member-b@orgb.local',
      displayName: 'Membro Org B',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: ORG_B_ID,
      userId: ORG_B_ADMIN_ID,
      role: ORGANIZATION_ROLES.ADMIN,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: ORG_B_ID,
      userId: ORG_B_MEMBER_ID,
      role: ORGANIZATION_ROLES.MEMBER,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    // Generate notification inside Demo Org
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    const demoMemberNotifs = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(demoMemberNotifs.total).toBe(1);

    // Org B user cannot access Demo Org notifications or preferences
    await expect(
      container.services.notifications.listNotifications(ORG_B_ADMIN_ID, DEMO_ORG_ID),
    ).rejects.toThrowError(AuthorizationError);
    await expect(
      container.services.notifications.getPreferences(ORG_B_MEMBER_ID, DEMO_ORG_ID),
    ).rejects.toThrowError(AuthorizationError);

    // Demo member cannot access Org B
    await expect(
      container.services.notifications.listNotifications(DEMO_MEMBER_USER_ID, ORG_B_ID),
    ).rejects.toThrowError(AuthorizationError);

    // Org B has zero notifications from Demo Org (isDemo isolation)
    const orgBNotifs = await container.services.notifications.listNotifications(
      ORG_B_MEMBER_ID,
      ORG_B_ID,
    );
    expect(orgBNotifs.total).toBe(0);

    // 2. Internal note creation NEVER notifies feedback author (MEMBER) and NEVER exposes note body in summaryMetadata
    const secretNoteBody = 'CONTEUDO_CONFIDENCIAL_NOTA_INTERNA_XYZ_987';
    await container.services.feedback.addFeedbackInternalNote(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      { body: secretNoteBody },
    );

    const memberAfterNote = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(
      memberAfterNote.items.some(
        (item) => item.titleKey === 'notifications.events.feedback_internal_note_created',
      ),
    ).toBe(false);

    const managerAfterNote = await container.services.notifications.listNotifications(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    const managerInternalNoteNotif = managerAfterNote.items.find(
      (item) => item.titleKey === 'notifications.events.feedback_internal_note_created',
    );
    expect(managerInternalNoteNotif).toBeDefined();
    expect(JSON.stringify(managerInternalNoteNotif?.summaryMetadata)).not.toContain(secretNoteBody);
    expect(managerInternalNoteNotif?.summaryMetadata.body).toBeUndefined();
    expect(managerInternalNoteNotif?.summaryMetadata.feedbackId).toBe(
      DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
    );

    // Validation check on invalid preferences payload
    await expect(
      container.services.notifications.updatePreferences(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
        inAppEnabled: true,
        simulatedEmailEnabled: false,
        enabledCategories: ['INVALID_CAT' as typeof NOTIFICATION_CATEGORIES.TASK],
      }),
    ).rejects.toThrowError(ValidationError);
  });
});
