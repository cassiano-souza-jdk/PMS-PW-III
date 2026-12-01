import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_TASK_IDS,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import {
  GRANT_STATUSES,
  PERMISSION_CODES,
  PERMISSION_SCOPE_TYPES,
  asDenyRuleId,
} from '@/modules/authorization';
import { asOrganizationMemberId } from '@/modules/organizations';
import { AuthorizationError, ConflictError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  asEntityId,
  asEventId,
  asFeedbackCycleId,
  asFeedbackId,
  asGrantId,
  asIsoDate,
  asIsoDateTime,
  asNotificationId,
  asOrganizationId,
  asUserId,
  type DomainEventEnvelope,
  type IsoDateTime,
} from '@/shared/kernel';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';

const FIXED_NOW = asIsoDateTime('2026-07-03T10:00:00.000Z');
const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999997001');

describe('SettingsService, OnboardingService, HelpService & Phase 11 Low #1 Regression (F12-T05)', () => {
  let container: AppCompositionContainer;
  let clockMs: number;

  const nextNow = (): IsoDateTime => {
    clockMs += 1000;
    return asIsoDateTime(new Date(clockMs).toISOString());
  };

  beforeEach(async () => {
    clockMs = Date.parse(FIXED_NOW);
    container = createAppContainer({
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_soh_int_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: nextNow,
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

  it('SettingsService: allows MEMBER ACTIVE to read effective policy, restricts full settings/updates to ADMIN, persists all §12 PendingPermissionDefaults, and emits AuditEvent + post-commit DomainEvent', async () => {
    const publishedEvents: DomainEventEnvelope[] = [];
    container.eventBus.subscribe((event) => {
      publishedEvents.push(event);
    });

    // Active MEMBER reads effective policy config & attachment limits
    const memberPolicy = await container.services.settings.getEffectivePolicyConfig(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(memberPolicy.allowMemberTrashAccess).toBe(false);
    expect(memberPolicy.allowUnconfirmedIrreversibleActions).toBe(false);

    const attachmentLimits = await container.services.settings.getEffectiveAttachmentLimits(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(attachmentLimits.maxAttachmentsPerContext).toBe(10);

    // Non-ADMIN denied reading full settings (MEMBER) and updating settings (MANAGER/MEMBER)
    await expect(
      container.services.settings.getOrganizationSettings(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.services.settings.updateOrganizationSettings(DEMO_MANAGER_USER_ID, DEMO_ORG_ID, {
        invitationExpiryDays: 20,
      }),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.services.settings.updateOrganizationSettings(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
        invitationExpiryDays: 20,
      }),
    ).rejects.toThrow(AuthorizationError);

    // Suspended member cannot read effective policy config
    const memberMembership = (
      await container.repositories.organizations.organizationMembers.listByOrganization(DEMO_ORG_ID)
    ).find((m) => m.userId === DEMO_MEMBER_USER_ID);
    await container.repositories.organizations.organizationMembers.save({
      ...memberMembership!,
      status: MEMBERSHIP_STATUSES.SUSPENDED,
      updatedAt: FIXED_NOW,
    });
    await expect(
      container.services.settings.getEffectivePolicyConfig(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);

    // Reactivate member
    await container.repositories.organizations.organizationMembers.save({
      ...memberMembership!,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      updatedAt: FIXED_NOW,
    });

    // ADMIN updates all PendingPermissionDefaults §12 + calendar + windows
    const before = await container.services.settings.getOrganizationSettings(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );

    const updated = await container.services.settings.updateOrganizationSettings(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        calendar: {
          mode: 'BUSINESS_HOURS',
          workDaysOfWeekUtc: [1, 2, 3, 4],
          workStartHourUtc: 8,
          workEndHourUtc: 17,
          holidayDates: [asIsoDate('2026-12-25')],
        },
        feedbackManifestationWindowMs: 4 * 24 * 60 * 60 * 1000,
        feedbackContestWindowMs: 10 * 24 * 60 * 60 * 1000,
        invitationExpiryDays: 30,
        pendingPermissionDefaults: {
          commentEditWindowMinutes: 15,
          maxAttachmentSizeBytes: 5 * 1024 * 1024,
          maxContextAttachmentsSizeBytes: 20 * 1024 * 1024,
          maxAttachmentsPerContext: 8,
          allowMemberCreateTaskWithoutGrant: true,
          allowMemberChangePriorityOrDueDateWithoutGrant: true,
          allowFieldLevelTemporaryGrants: true,
          allowManagerViewIndividualProductivity: true,
          allowMemberManageSubtasksInAccessibleTask: true,
          allowMemberResolveOthersImpediment: true,
          trashRetentionDays: 90,
          requireReinforcedConfirmationForIrreversibleActions: false,
          allowMemberTrashAccess: true,
        },
        justification: 'Full §12 governance configuration update',
      },
    );

    expect(updated.calendar.workDaysOfWeekUtc).toEqual([1, 2, 3, 4]);
    expect(updated.calendar.holidayDates).toEqual(['2026-12-25']);
    expect(updated.invitationExpiryDays).toBe(30);
    expect(updated.pendingPermissionDefaults).toEqual({
      commentEditWindowMinutes: 15,
      maxAttachmentSizeBytes: 5 * 1024 * 1024,
      maxContextAttachmentsSizeBytes: 20 * 1024 * 1024,
      maxAttachmentsPerContext: 8,
      allowMemberCreateTaskWithoutGrant: true,
      allowMemberChangePriorityOrDueDateWithoutGrant: true,
      allowFieldLevelTemporaryGrants: true,
      allowManagerViewIndividualProductivity: true,
      allowMemberManageSubtasksInAccessibleTask: true,
      allowMemberResolveOthersImpediment: true,
      trashRetentionDays: 90,
      requireReinforcedConfirmationForIrreversibleActions: false,
      allowMemberTrashAccess: true,
    });
    // Preserves specialized Analytics & Feedback SLA slices
    expect(updated.calibratableWeights).toEqual(before.calibratableWeights);
    expect(updated.slaPoliciesByPriority).toEqual(before.slaPoliciesByPriority);

    // Effective policy reflects updated defaults immediately for MEMBER
    const effectiveAfter = await container.services.settings.getEffectivePolicyConfig(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(effectiveAfter.allowMemberTrashAccess).toBe(true);
    expect(effectiveAfter.allowMemberCreateTaskInProject).toBe(true);
    expect(effectiveAfter.allowMemberManageSubtasksInAccessibleTask).toBe(true);
    expect(effectiveAfter.allowMemberResolveOthersImpediment).toBe(true);
    expect(effectiveAfter.allowUnconfirmedIrreversibleActions).toBe(true);

    // AuditEvent + post-commit DomainEvent recorded
    const auditEvents = await container.services.audit.listAuditEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { filters: { category: 'ORGANIZATION' } },
    );
    expect(auditEvents.items.some((e) => e.eventType === 'organization.settings.updated')).toBe(
      true,
    );
    expect(publishedEvents.some((e) => e.eventType === 'organization.settings.updated')).toBe(true);
  });

  it('OnboardingService: delivers role-specific checklists, blocks skipping mandatory steps, preserves existing.id across complete/skip/dismiss/reopen, and isolates (org, user)', async () => {
    // Seed a second organization where DEMO_MEMBER_USER_ID is ADMIN
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Org B Onboarding',
      slug: 'org-b-onboarding',
      isDemo: false,
      createdByUserId: DEMO_MEMBER_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const orgBMemberId = asUserId(DEMO_MEMBER_USER_ID);
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: ORG_B_ID,
      userId: orgBMemberId,
      role: ORGANIZATION_ROLES.ADMIN,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const adminState = await container.services.onboarding.getOnboardingState(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    const managerState = await container.services.onboarding.getOnboardingState(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    const memberState = await container.services.onboarding.getOnboardingState(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );

    expect(adminState.role).toBe(ORGANIZATION_ROLES.ADMIN);
    expect(adminState.steps.some((s) => s.stepId === 'admin-review-organization-settings')).toBe(
      true,
    );
    expect(managerState.role).toBe(ORGANIZATION_ROLES.MANAGER);
    expect(managerState.steps.some((s) => s.stepId === 'manager-inspect-kanban-wip')).toBe(true);
    expect(memberState.role).toBe(ORGANIZATION_ROLES.MEMBER);
    expect(memberState.steps.some((s) => s.stepId === 'admin-review-organization-settings')).toBe(
      false,
    );

    // Mandatory step cannot be skipped
    await expect(
      container.services.onboarding.skipStep(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        stepId: 'admin-review-organization-settings',
      }),
    ).rejects.toThrow(ConflictError);

    // Complete mandatory step -> persists record with stable ID
    await container.services.onboarding.completeStep(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      stepId: 'admin-review-organization-settings',
    });
    const persistedAfterComplete =
      await container.repositories.onboarding.onboardingProgress.findByUser(
        DEMO_ORG_ID,
        DEMO_ADMIN_USER_ID,
      );
    expect(persistedAfterComplete).not.toBeNull();
    const stableProgressId = persistedAfterComplete!.id;

    // Skip optional step -> preserves existing.id
    const skippedState = await container.services.onboarding.skipStep(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { stepId: 'admin-configure-first-backup' },
    );
    expect(skippedState.skippedStepIds).toContain('admin-configure-first-backup');
    expect(
      (
        await container.repositories.onboarding.onboardingProgress.findByUser(
          DEMO_ORG_ID,
          DEMO_ADMIN_USER_ID,
        )
      )?.id,
    ).toBe(stableProgressId);

    // Dismiss & Reopen preserve existing.id and step progress
    const dismissed = await container.services.onboarding.dismissOnboarding(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    expect(dismissed.dismissed).toBe(true);
    expect(dismissed.completedStepIds).toContain('admin-review-organization-settings');
    expect(
      (
        await container.repositories.onboarding.onboardingProgress.findByUser(
          DEMO_ORG_ID,
          DEMO_ADMIN_USER_ID,
        )
      )?.id,
    ).toBe(stableProgressId);

    const reopened = await container.services.onboarding.reopenOnboarding(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    expect(reopened.dismissed).toBe(false);
    expect(reopened.skippedStepIds).toContain('admin-configure-first-backup');
    expect(
      (
        await container.repositories.onboarding.onboardingProgress.findByUser(
          DEMO_ORG_ID,
          DEMO_ADMIN_USER_ID,
        )
      )?.id,
    ).toBe(stableProgressId);

    // Isolation by (organizationId, userId): completing step for DEMO_MEMBER_USER_ID in DEMO_ORG_ID does not affect ORG_B_ID
    await container.services.onboarding.completeStep(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {
      stepId: 'member-complete-profile',
    });
    const orgBMemberOnboarding = await container.services.onboarding.getOnboardingState(
      DEMO_MEMBER_USER_ID,
      ORG_B_ID,
    );
    expect(orgBMemberOnboarding.role).toBe(ORGANIZATION_ROLES.ADMIN);
    expect(orgBMemberOnboarding.completedStepIds).toHaveLength(0);
  });

  it('HelpService: provides local articles, tutorials, FAQs, search filtering by role, and contextual tips without backend', async () => {
    const adminArticles = await container.services.help.listArticles(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    const adminTutorials = await container.services.help.listTutorials(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    const adminFaqs = await container.services.help.listFaqs(DEMO_ADMIN_USER_ID, DEMO_ORG_ID);
    expect(adminArticles.length).toBeGreaterThan(0);
    expect(adminTutorials.length).toBeGreaterThan(0);
    expect(adminFaqs.some((e) => e.id === 'backups-export-import-faq')).toBe(true);

    // MEMBER does not see ADMIN-only Help entries
    const memberFaqs = await container.services.help.listFaqs(DEMO_MEMBER_USER_ID, DEMO_ORG_ID);
    expect(memberFaqs.some((e) => e.id === 'backups-export-import-faq')).toBe(false);
    expect(memberFaqs.some((e) => e.id === 'trash-restore-purge-faq')).toBe(true);

    // Search query matching keywords
    const kanbanResults = await container.services.help.searchCatalog(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      { query: 'kanban' },
    );
    expect(kanbanResults.some((e) => e.id === 'projects-kanban-wip')).toBe(true);

    // Contextual tips by routePath & moduleKey filtered by role
    const backupTipsAdmin = await container.services.help.getContextualTips(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { routePath: '/backups' },
    );
    expect(backupTipsAdmin.map((t) => t.id)).toEqual(['tip-backups-safety']);

    const backupTipsMember = await container.services.help.getContextualTips(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      { routePath: '/backups' },
    );
    expect(backupTipsMember).toHaveLength(0);

    const trashTipsMember = await container.services.help.getContextualTips(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      { routePath: '/unknown', moduleKey: 'trash' },
    );
    expect(trashTipsMember.map((t) => t.id)).toEqual(['tip-trash-restore']);
  });

  it('Phase 11 [BAIXO] #1 regression in openNotification: FeedbackInternalNote denies non-ADMIN author even with explicit grant, Impediment enforces TASK_VIEW, and deleted TaskComment propagates deletedAt', async () => {
    // 1. FeedbackInternalNote: non-ADMIN author (MANAGER) denied even WITH explicit FEEDBACK_INTERNAL_NOTE_VIEW grant
    const managerFeedbackId = asFeedbackId(crypto.randomUUID());
    const categories =
      await container.repositories.feedback.feedbackCategories.listByOrganization(DEMO_ORG_ID);
    await container.repositories.feedback.feedbacks.save({
      id: managerFeedbackId,
      organizationId: DEMO_ORG_ID,
      authorUserId: DEMO_MANAGER_USER_ID,
      moduleKey: 'tasks',
      categoryId: categories[0]!.id,
      categoryVersionId: categories[0]!.currentVersionId,
      title: 'Feedback authored by MANAGER',
      description: 'Testing internal note isolation with grant',
      priority: PRIORITIES.HIGH,
      status: 'ASSIGNED',
      assigneeId: DEMO_MANAGER_USER_ID,
      currentCycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorConfirmedResolution: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_MANAGER_USER_ID,
      permission: PERMISSION_CODES.FEEDBACK_INTERNAL_NOTE_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Grant should not let non-ADMIN author read internal notes on own feedback',
    });

    const managerNoteNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: managerNoteNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MANAGER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      deduplicationKey: `note-grant-${managerFeedbackId}`,
      category: 'FEEDBACK',
      priority: PRIORITIES.HIGH,
      titleKey: 'notifications.events.feedback_internal_note_created',
      summaryMetadata: { feedbackId: managerFeedbackId },
      resourceType: 'FeedbackInternalNote',
      resourceId: managerFeedbackId,
      createdAt: FIXED_NOW,
    });

    const managerOpenNote = await container.services.notifications.openNotification(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
      managerNoteNotifId,
    );
    expect(managerOpenNote.allowed).toBe(false);
    expect(managerOpenNote.reason).toBe('DENIED_OUT_OF_SCOPE');

    // ADMIN CAN open FeedbackInternalNote on the same feedback
    const adminNoteNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: adminNoteNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_ADMIN_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      deduplicationKey: `note-admin-${managerFeedbackId}`,
      category: 'FEEDBACK',
      priority: PRIORITIES.HIGH,
      titleKey: 'notifications.events.feedback_internal_note_created',
      summaryMetadata: { feedbackId: managerFeedbackId },
      resourceType: 'FeedbackInternalNote',
      resourceId: managerFeedbackId,
      createdAt: FIXED_NOW,
    });
    const adminOpenNote = await container.services.notifications.openNotification(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      adminNoteNotifId,
    );
    expect(adminOpenNote.allowed).toBe(true);

    // 2. Impediment requires TASK_VIEW in addition to IMPEDIMENT_VIEW
    const impediment = await container.services.impediments.createImpediment(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.FOUNDATION_TASK,
      {
        category: 'TECHNICAL_ISSUE',
        severity: 'HIGH',
        description: 'Blocked waiting for schema',
      },
    );
    const impNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: impNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MEMBER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      deduplicationKey: `imp-${impediment.id}`,
      category: 'IMPEDIMENT',
      priority: PRIORITIES.HIGH,
      titleKey: 'notifications.events.impediment_created',
      summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
      resourceType: 'Impediment',
      resourceId: impediment.id,
      createdAt: FIXED_NOW,
    });
    // Before deny: allowed
    const beforeDenyImp = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      impNotifId,
    );
    expect(beforeDenyImp.allowed).toBe(true);

    // Explicit deny on TASK_VIEW only (IMPEDIMENT_VIEW still allowed) -> openNotification denies
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.RESOURCE,
      scopeId: asEntityId(DEMO_TASK_IDS.FOUNDATION_TASK),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Deny TASK_VIEW only',
    });
    const afterDenyImp = await container.services.notifications.openNotification(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
      impNotifId,
    );
    expect(afterDenyImp.allowed).toBe(false);
    expect(afterDenyImp.reason).toBe('DENIED_EXPLICIT_DENY');

    // 3. Soft-deleted TaskComment propagates deletedAt -> DENIED_RESOURCE_DELETED
    const comment = await container.services.tasks.addTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { body: 'Comment to soft-delete' },
    );
    await container.services.tasks.deleteTaskComment(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      comment.id,
    );
    const commentNotifId = asNotificationId(crypto.randomUUID());
    await container.repositories.notifications.notifications.save({
      id: commentNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_ADMIN_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      deduplicationKey: `deleted-comment-${comment.id}`,
      category: 'TASK',
      priority: PRIORITIES.MEDIUM,
      titleKey: 'notifications.events.task_comment_created',
      summaryMetadata: { taskId: DEMO_TASK_IDS.KANBAN_FLOW_TASK },
      resourceType: 'TaskComment',
      resourceId: comment.id,
      createdAt: FIXED_NOW,
    });
    const openDeletedComment = await container.services.notifications.openNotification(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      commentNotifId,
    );
    expect(openDeletedComment.allowed).toBe(false);
    expect(openDeletedComment.reason).toBe('DENIED_RESOURCE_DELETED');
  });

  it('F12-T08 regression: ExplicitDenyRule on SEARCH_EXECUTE blocks SearchService without blocking Trash, Settings, Onboarding, or Help', async () => {
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MANAGER_USER_ID,
      permission: PERMISSION_CODES.SEARCH_EXECUTE,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Restrict global search only',
    });

    await expect(
      container.services.search.search(DEMO_MANAGER_USER_ID, DEMO_ORG_ID, { term: 'Demo' }),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.services.trash.listTrashItems(DEMO_MANAGER_USER_ID, DEMO_ORG_ID),
    ).resolves.toEqual([]);

    const policy = await container.services.settings.getEffectivePolicyConfig(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(policy.allowMemberTrashAccess).toBe(false);

    const onboarding = await container.services.onboarding.getOnboardingState(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(onboarding.role).toBe(ORGANIZATION_ROLES.MANAGER);

    const helpCatalog = await container.services.help.listArticles(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(helpCatalog.length).toBeGreaterThan(0);
  });
});
