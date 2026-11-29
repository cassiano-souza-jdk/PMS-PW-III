import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { setupServer, type SetupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ANALYTICS_PERIOD_PRESETS,
  DASHBOARD_SCOPES,
  type AnalyticsOverview,
} from '@/modules/analytics';
import {
  AUDIT_CATEGORIES,
  AUDIT_EXPORT_FORMATS,
  AUDIT_RESULTS,
  type AuditEventDetailView,
  type AuditEventView,
} from '@/modules/audit';
import { PERMISSION_CODES, PERMISSION_SCOPE_TYPES, asDenyRuleId } from '@/modules/authorization';
import {
  BOTTLENECK_ALERT_STATUSES,
  BOTTLENECK_INDICATORS,
  asBottleneckAlertId,
} from '@/modules/bottlenecks';
import {
  FEEDBACK_STATUSES,
  type FeedbackInternalNote,
  type FeedbackMessage,
} from '@/modules/feedback';
import { asFeedbackInternalNoteId, asFeedbackMessageId } from '@/modules/feedback/domain/feedback';
import {
  NOTIFICATION_CATEGORIES,
  type Notification,
  type NotificationPreference,
  type NotificationPreferenceView,
  type OpenNotificationResult,
} from '@/modules/notifications';
import { asOrganizationMemberId } from '@/modules/organizations';
import { PROJECT_MEMBER_ROLES, asProjectMemberId } from '@/modules/projects';
import {
  SEARCH_ENTITY_TYPES,
  type GlobalSearchResult,
  type SearchResultAccessResolution,
} from '@/modules/search';
import { AuthorizationError } from '@/shared/errors';
import { HTTP_HEADERS, type ApiSuccessEnvelope } from '@/shared/http';
import {
  BOTTLENECK_SEVERITIES,
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PRIORITIES,
  TASK_STATUSES,
  asAuditEventId,
  asCorrelationId,
  asEntityId,
  asFeedbackCycleId,
  asFeedbackId,
  asIsoDateTime,
  asOrganizationId,
  asProjectId,
  asTaskId,
  asUserId,
  type PaginatedResult,
} from '@/shared/kernel';
import { createLogger, createMemoryLogSink, REDACTED_VALUE } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_BOARD_ID,
  DEMO_COLUMN_IDS,
  DEMO_FEEDBACK_IDS,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  createAnalyticsPortsAdapter,
  createAppContainer,
  createMswHandlers,
  type AppCompositionContainer,
} from './index';

const FIXED_NOW = asIsoDateTime('2026-04-20T12:00:00.000Z');
const PRIVATE_PROJECT_ID = asProjectId('88888888-8888-4888-8888-888888888802');
const PRIVATE_TASK_ID = asTaskId('77777777-7777-4777-8777-777777777703');
const DELETED_TASK_ID = asTaskId('77777777-7777-4777-8777-777777777704');
const OTHER_FEEDBACK_ID = asFeedbackId('66666666-6666-4666-8666-666666666605');
const SECOND_MANAGER_USER_ID = asUserId('11111111-1111-4111-8111-111111111199');

function authHeaders(actorUserId: string): Record<string, string> {
  return {
    [HTTP_HEADERS.ACTOR_USER_ID]: actorUserId,
    [HTTP_HEADERS.CORRELATION_ID]: crypto.randomUUID(),
    'content-type': 'application/json',
  };
}

describe('Phase 11 — Notifications, Audit, Search, PostCommit EventBus, MSW §14 & Phase 10 Backlog', () => {
  let server: SetupServer;
  let container: AppCompositionContainer;
  let memorySink: ReturnType<typeof createMemoryLogSink>;

  beforeAll(() => {
    server = setupServer();
    server.listen({ onUnhandledRequest: 'error' });
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(async () => {
    memorySink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'debug', sink: memorySink });
    container = createAppContainer({
      logger,
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_f11_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: () => FIXED_NOW,
    });
    await ensureDatabaseOpen(container.db);
    await container.seedDemoOrganization(FIXED_NOW);

    server.use(
      ...createMswHandlers({
        repositories: container.repositories,
        transactionPort: container.transactionPort,
        eventBus: container.eventBus,
        simulationController: container.simulationController,
        services: container.services,
        now: () => FIXED_NOW,
      }),
    );
  });

  afterEach(() => {
    server.resetHandlers();
  });

  it('wires PostCommitDomainEventBus to NotificationService (DN-02/DN-04), deduplicates idempotently, respects preferences + email simulation, and enforces ownership & Scenario 16 revalidation', async () => {
    // 1. Update member preferences to enable simulated email and keep TASK enabled
    const prefUpdateRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/preferences`,
      {
        method: 'PUT',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({
          inAppEnabled: true,
          simulatedEmailEnabled: true,
          enabledCategories: [
            NOTIFICATION_CATEGORIES.TASK,
            NOTIFICATION_CATEGORIES.FEEDBACK,
            NOTIFICATION_CATEGORIES.ORGANIZATION,
          ],
        }),
      },
    );
    expect(prefUpdateRes.status).toBe(200);
    const prefUpdateBody =
      (await prefUpdateRes.json()) as ApiSuccessEnvelope<NotificationPreference>;
    expect(prefUpdateBody.data.simulatedEmailEnabled).toBe(true);

    // Upsert again reusing existing.id
    const prefUpdateRes2 = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/preferences`,
      {
        method: 'PUT',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({
          inAppEnabled: true,
          simulatedEmailEnabled: true,
          enabledCategories: [NOTIFICATION_CATEGORIES.TASK, NOTIFICATION_CATEGORIES.FEEDBACK],
        }),
      },
    );
    const prefUpdateBody2 =
      (await prefUpdateRes2.json()) as ApiSuccessEnvelope<NotificationPreference>;
    expect(prefUpdateBody2.data.id).toBe(prefUpdateBody.data.id);

    const prefGetRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/preferences`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(prefGetRes.status).toBe(200);
    const prefGetBody = (await prefGetRes.json()) as ApiSuccessEnvelope<NotificationPreferenceView>;
    expect(prefGetBody.data.isDefault).toBe(false);
    expect(prefGetBody.data.id).toBe(prefUpdateBody.data.id);

    // 2. Assign a task to DEMO_MEMBER_USER_ID as DEMO_ADMIN_USER_ID -> triggers PostCommitDomainEventBus -> NotificationService
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    // Wait microtask tick just in case, though publish awaits subscribers
    const memberNotifRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications?unreadOnly=true`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(memberNotifRes.status).toBe(200);
    const memberNotifs = (await memberNotifRes.json()) as ApiSuccessEnvelope<
      PaginatedResult<Notification>
    >;
    expect(memberNotifs.data.total).toBe(1);
    const assignedNotif = memberNotifs.data.items[0]!;
    expect(assignedNotif.category).toBe(NOTIFICATION_CATEGORIES.TASK);
    expect(assignedNotif.titleKey).toBe('notifications.events.task_assigned');
    expect(assignedNotif.recipientUserId).toBe(DEMO_MEMBER_USER_ID);
    expect(assignedNotif.summaryMetadata.taskId).toBe(DEMO_TASK_IDS.KANBAN_FLOW_TASK);

    // Simulated email was logged locally without external delivery
    expect(
      memorySink.entries.some(
        (entry) => entry.message === 'notifications.simulated_email.recorded',
      ),
    ).toBe(true);

    // Unread count endpoint
    const unreadRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/unread-count`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(unreadRes.status).toBe(200);
    const unreadBody = (await unreadRes.json()) as ApiSuccessEnvelope<{ unreadCount: number }>;
    expect(unreadBody.data.unreadCount).toBe(1);

    // Actor (ADMIN) does NOT receive notification for their own task.assigned action
    const adminUnreadRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/unread-count`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    const adminUnreadBody = (await adminUnreadRes.json()) as ApiSuccessEnvelope<{
      unreadCount: number;
    }>;
    expect(adminUnreadBody.data.unreadCount).toBe(0);

    // Idempotency: re-processing the exact same eventId does not duplicate notifications
    const dispatched = container.eventBus.getDispatchedEvents();
    const lastEvent = dispatched[dispatched.length - 1]!;
    const dupResult = await container.services.notifications.processDomainEvent(lastEvent);
    expect(dupResult.createdCount).toBe(0);
    expect(dupResult.skippedCount).toBe(1);

    // Ownership isolation: even ADMIN cannot read/mark/open MEMBER's notification (HTTP 403)
    const adminStealRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/${assignedNotif.id}/read`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
      },
    );
    expect(adminStealRes.status).toBe(403);

    // Feedback internal note notification: restricted to ADMIN/assigned MANAGER, NEVER author (MEMBER), NEVER leaks note body
    await container.services.feedback.addFeedbackInternalNote(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      { body: 'SEGREDOS_INTERNOS_CONFIDENCIAIS_DO_GESTOR' },
    );

    const memberNotifsAfterNote = await container.services.notifications.listNotifications(
      DEMO_MEMBER_USER_ID,
      DEMO_ORG_ID,
    );
    expect(
      memberNotifsAfterNote.items.some(
        (n) => n.titleKey === 'notifications.events.feedback_internal_note_created',
      ),
    ).toBe(false);

    const managerNotifsAfterNote = await container.services.notifications.listNotifications(
      DEMO_MANAGER_USER_ID,
      DEMO_ORG_ID,
    );
    const internalNoteNotif = managerNotifsAfterNote.items.find(
      (n) => n.titleKey === 'notifications.events.feedback_internal_note_created',
    );
    if (internalNoteNotif) {
      expect(JSON.stringify(internalNoteNotif.summaryMetadata)).not.toContain(
        'SEGREDOS_INTERNOS_CONFIDENCIAIS_DO_GESTOR',
      );
    }

    // Scenario 16: openNotification succeeds while MEMBER has access
    const openAllowedRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/${assignedNotif.id}/open`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
      },
    );
    expect(openAllowedRes.status).toBe(200);
    const openAllowedBody =
      (await openAllowedRes.json()) as ApiSuccessEnvelope<OpenNotificationResult>;
    expect(openAllowedBody.data.allowed).toBe(true);
    expect(openAllowedBody.data.targetRoute).toBe(
      `/projects/${DEMO_PROJECT_ID}/tasks/${DEMO_TASK_IDS.KANBAN_FLOW_TASK}`,
    );

    // Scenario 16: revoke MEMBER's access via reassignment + ExplicitDenyRule -> old notification denies safely without targetRoute
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
      scopeId: asEntityId(DEMO_PROJECT_ID),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Revogacao para teste Cenario 16',
    });

    const openRevokedRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/${assignedNotif.id}/open`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
      },
    );
    expect(openRevokedRes.status).toBe(200);
    const openRevokedBody =
      (await openRevokedRes.json()) as ApiSuccessEnvelope<OpenNotificationResult>;
    expect(openRevokedBody.data.allowed).toBe(false);
    expect(openRevokedBody.data.reason).toBe('DENIED_EXPLICIT_DENY');
    expect(openRevokedBody.data.targetRoute).toBeUndefined();

    // Mark-all-as-read endpoint
    const readAllRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/read-all`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
      },
    );
    expect(readAllRes.status).toBe(200);
  });

  it('isolates PostCommitDomainEventBus subscriber failures without aborting committed mutations', async () => {
    // Force an error inside notification repository saveIfNotExists
    const originalSaveIfNotExists =
      container.repositories.notifications.notifications.saveIfNotExists.bind(
        container.repositories.notifications.notifications,
      );
    container.repositories.notifications.notifications.saveIfNotExists = () =>
      Promise.reject(new Error('Simulated notification store failure'));

    try {
      const assignedTask = await container.services.tasks.assignTask(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        DEMO_TASK_IDS.KANBAN_FLOW_TASK,
        { assigneeId: DEMO_MEMBER_USER_ID },
      );
      expect(assignedTask.assigneeId).toBe(DEMO_MEMBER_USER_ID);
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

  it('enforces AuditService RBAC+ABAC (Scenario 14), manager per-project scope, sanitization, anti-loop audit.queried, and CSV/PDF/JSON exports', async () => {
    // Create a private ADMIN-only project and an org-level event without projectId
    await container.repositories.projects.projects.save({
      id: PRIVATE_PROJECT_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Exclusivo Admin',
      status: 'ACTIVE',
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const sensitiveEventId = asAuditEventId(crypto.randomUUID());
    const privateProjectEventId = asAuditEventId(crypto.randomUUID());
    const orgWideEventId = asAuditEventId(crypto.randomUUID());

    await container.repositories.audit.auditEvents.append({
      id: sensitiveEventId,
      organizationId: DEMO_ORG_ID,
      actorId: DEMO_MANAGER_USER_ID,
      projectId: DEMO_PROJECT_ID,
      occurredAt: FIXED_NOW,
      category: AUDIT_CATEGORIES.TASK,
      eventType: 'task.updated',
      resourceType: 'Task',
      resourceId: DEMO_TASK_IDS.FOUNDATION_TASK,
      before: {
        title: '=CMD("calc")',
        passwordHash: 'sha256-super-secret',
        salt: 'random-salt-value',
        internalNoteId: 'note-123',
      },
      after: {
        title: '+SUM(1,2)',
        token: 'secret-jwt-token',
      },
      justification: '@HYPERLINK("http://evil.test","click")',
      result: AUDIT_RESULTS.SUCCESS,
      correlationId: asCorrelationId(crypto.randomUUID()),
    });

    await container.repositories.audit.auditEvents.append({
      id: privateProjectEventId,
      organizationId: DEMO_ORG_ID,
      actorId: DEMO_ADMIN_USER_ID,
      projectId: PRIVATE_PROJECT_ID,
      occurredAt: FIXED_NOW,
      category: AUDIT_CATEGORIES.PROJECT,
      eventType: 'project.updated',
      resourceType: 'Project',
      resourceId: PRIVATE_PROJECT_ID,
      result: AUDIT_RESULTS.SUCCESS,
      correlationId: asCorrelationId(crypto.randomUUID()),
    });

    await container.repositories.audit.auditEvents.append({
      id: orgWideEventId,
      organizationId: DEMO_ORG_ID,
      actorId: DEMO_ADMIN_USER_ID,
      occurredAt: FIXED_NOW,
      category: AUDIT_CATEGORIES.ORGANIZATION,
      eventType: 'organization.updated',
      resourceType: 'Organization',
      resourceId: DEMO_ORG_ID,
      result: AUDIT_RESULTS.SUCCESS,
      correlationId: asCorrelationId(crypto.randomUUID()),
    });

    // 1. MEMBER is always denied (Scenario 14) on list, detail and export
    const memberListRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(memberListRes.status).toBe(403);

    const memberDetailRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/${sensitiveEventId}`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(memberDetailRes.status).toBe(403);

    const memberExportRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({ format: AUDIT_EXPORT_FORMATS.JSON }),
      },
    );
    expect(memberExportRes.status).toBe(403);

    // 2. MANAGER sees ONLY managed project events (DEMO_PROJECT_ID), never PRIVATE_PROJECT_ID or org-wide events without projectId
    const managerListRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events?page=1&pageSize=20`,
      { headers: authHeaders(DEMO_MANAGER_USER_ID) },
    );
    expect(managerListRes.status).toBe(200);
    const managerListBody = (await managerListRes.json()) as ApiSuccessEnvelope<
      PaginatedResult<AuditEventView>
    >;
    const managerEventIds = new Set(managerListBody.data.items.map((item) => item.id));
    expect(managerEventIds.has(sensitiveEventId)).toBe(true);
    expect(managerEventIds.has(privateProjectEventId)).toBe(false);
    expect(managerEventIds.has(orgWideEventId)).toBe(false);

    // MANAGER querying unmanaged projectId -> 403
    const managerPrivateProjectRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events?projectId=${PRIVATE_PROJECT_ID}`,
      { headers: authHeaders(DEMO_MANAGER_USER_ID) },
    );
    expect(managerPrivateProjectRes.status).toBe(403);

    // MANAGER fetching detail of private project event or org-wide event -> 403
    const managerPrivateDetailRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/${privateProjectEventId}`,
      { headers: authHeaders(DEMO_MANAGER_USER_ID) },
    );
    expect(managerPrivateDetailRes.status).toBe(403);

    const managerOrgDetailRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/${orgWideEventId}`,
      { headers: authHeaders(DEMO_MANAGER_USER_ID) },
    );
    expect(managerOrgDetailRes.status).toBe(403);

    // 3. Defensive redaction on detail view
    const managerDetailRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/${sensitiveEventId}`,
      { headers: authHeaders(DEMO_MANAGER_USER_ID) },
    );
    expect(managerDetailRes.status).toBe(200);
    const detailBody = (await managerDetailRes.json()) as ApiSuccessEnvelope<AuditEventDetailView>;
    expect(detailBody.data.before?.passwordHash).toBe(REDACTED_VALUE);
    expect(detailBody.data.before?.salt).toBe(REDACTED_VALUE);
    expect(detailBody.data.before?.internalNoteId).toBe(REDACTED_VALUE);
    expect(detailBody.data.after?.token).toBe(REDACTED_VALUE);

    // 4. ADMIN export CSV (Formula Injection sanitized), PDF (%PDF-1.4), and JSON
    const csvRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({
          format: AUDIT_EXPORT_FORMATS.CSV,
          filters: { projectId: DEMO_PROJECT_ID },
        }),
      },
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = new TextDecoder().decode(await csvRes.arrayBuffer());
    expect(csvText).toContain("'@HYPERLINK");
    expect(csvText).not.toContain('sha256-super-secret');
    expect(csvText).not.toContain('secret-jwt-token');

    const pdfRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ format: AUDIT_EXPORT_FORMATS.PDF }),
      },
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
    const pdfText = new TextDecoder('latin1').decode(await pdfRes.arrayBuffer());
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('%%EOF');

    const jsonRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ format: AUDIT_EXPORT_FORMATS.JSON }),
      },
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toBe('application/json');
    const jsonExported = JSON.parse(new TextDecoder().decode(await jsonRes.arrayBuffer())) as {
      events: AuditEventView[];
    };
    expect(jsonExported.events.some((e) => e.id === orgWideEventId)).toBe(true);

    // 5. Anti-loop audit.queried verification: page=1 creates audit.queried, page=2 and filtering eventType=audit.queried do not multiply it
    const page2Res = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events?page=2&pageSize=5`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    expect(page2Res.status).toBe(200);

    const queriedEventsPage1 = await container.services.audit.listAuditEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { page: 1, pageSize: 50, filters: { eventType: 'audit.queried' } },
    );
    const countAfterFirst = queriedEventsPage1.total;
    const queriedEventsPage2Check = await container.services.audit.listAuditEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { page: 1, pageSize: 50, filters: { eventType: 'audit.queried' } },
    );
    expect(queriedEventsPage2Check.total).toBe(countAfterFirst);
    expect(countAfterFirst).toBeGreaterThanOrEqual(1);
  });

  it('enforces SearchService item-by-item filtering (Scenario 15), deletedAt exclusion, zero internal note leakage, and resolve endpoint', async () => {
    // Private project and task inaccessible to MEMBER
    await container.repositories.projects.projects.save({
      id: PRIVATE_PROJECT_ID,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Fenix Confidencial',
      status: 'ACTIVE',
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.tasks.tasks.save({
      id: PRIVATE_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: PRIVATE_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Fenix Secreta',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_ADMIN_USER_ID,
      order: 1,
      tagIds: [],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    // Soft-deleted task in DEMO_PROJECT_ID
    await container.repositories.tasks.tasks.save({
      id: DELETED_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Fenix Excluida',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.LOW,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 2,
      tagIds: [],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
      deletedAt: FIXED_NOW,
    });
    // Visible task for MEMBER in DEMO_PROJECT_ID
    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );
    await container.services.tasks.updateTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { title: 'Tarefa Fenix Visivel' },
    );

    // Feedback from another user + internal note with unique secret token
    await container.repositories.feedback.feedbacks.save({
      id: OTHER_FEEDBACK_ID,
      organizationId: DEMO_ORG_ID,
      authorUserId: DEMO_MANAGER_USER_ID,
      moduleKey: 'tasks',
      categoryId: (
        await container.repositories.feedback.feedbackCategories.listByOrganization(DEMO_ORG_ID)
      )[0]!.id,
      categoryVersionId: (
        await container.repositories.feedback.feedbackCategories.listAllVersionsByOrganization(
          DEMO_ORG_ID,
        )
      )[0]!.id,
      title: 'Feedback Fenix Outro Autor',
      description: 'Descricao do gestor',
      priority: PRIORITIES.MEDIUM,
      status: FEEDBACK_STATUSES.RECEIVED,
      currentCycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorConfirmedResolution: false,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const publicMsg: FeedbackMessage = {
      id: asFeedbackMessageId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_MEMBER_USER_ID,
      body: 'Mensagem publica Fenix no feedback proprio',
      createdAt: FIXED_NOW,
    };
    await container.repositories.feedback.feedbackMessages.append(publicMsg);

    const internalNote: FeedbackInternalNote = {
      id: asFeedbackInternalNoteId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_ADMIN_USER_ID,
      body: 'SEGREDO_UNICO_NOTA_INTERNA_998877',
      mentionedUserIds: [],
      createdAt: FIXED_NOW,
    };
    await container.repositories.feedback.feedbackInternalNotes.append(internalNote);

    // 1. Search "Fenix" as MEMBER -> sees ONLY visible task & own public feedback message, never PRIVATE_PROJECT_ID, PRIVATE_TASK_ID, DELETED_TASK_ID, or OTHER_FEEDBACK_ID
    const memberSearchRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?term=Fenix`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(memberSearchRes.status).toBe(200);
    const memberSearchBody =
      (await memberSearchRes.json()) as ApiSuccessEnvelope<GlobalSearchResult>;
    const memberReturnedIds = memberSearchBody.data.groups.flatMap((g) =>
      g.items.map((item) => item.entityId),
    );
    expect(memberReturnedIds).toContain(DEMO_TASK_IDS.KANBAN_FLOW_TASK);
    expect(memberReturnedIds).toContain(publicMsg.id);
    expect(memberReturnedIds).not.toContain(PRIVATE_PROJECT_ID);
    expect(memberReturnedIds).not.toContain(PRIVATE_TASK_ID);
    expect(memberReturnedIds).not.toContain(DELETED_TASK_ID);
    expect(memberReturnedIds).not.toContain(OTHER_FEEDBACK_ID);

    // 2. Search "Fenix" as ADMIN -> sees PRIVATE_PROJECT_ID, PRIVATE_TASK_ID, OTHER_FEEDBACK_ID, still NEVER DELETED_TASK_ID
    const adminSearchRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?term=Fenix`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    expect(adminSearchRes.status).toBe(200);
    const adminSearchBody = (await adminSearchRes.json()) as ApiSuccessEnvelope<GlobalSearchResult>;
    const adminReturnedIds = adminSearchBody.data.groups.flatMap((g) =>
      g.items.map((item) => item.entityId),
    );
    expect(adminReturnedIds).toContain(PRIVATE_PROJECT_ID);
    expect(adminReturnedIds).toContain(PRIVATE_TASK_ID);
    expect(adminReturnedIds).toContain(OTHER_FEEDBACK_ID);
    expect(adminReturnedIds).not.toContain(DELETED_TASK_ID);

    // 3. Searching internal note secret even as ADMIN returns 0 results (DN-06)
    const internalNoteSearchRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?term=SEGREDO_UNICO_NOTA_INTERNA_998877`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    expect(internalNoteSearchRes.status).toBe(200);
    const internalNoteBody =
      (await internalNoteSearchRes.json()) as ApiSuccessEnvelope<GlobalSearchResult>;
    expect(internalNoteBody.data.totalCount).toBe(0);

    // 4. Resolve search access: MEMBER denied for PRIVATE_TASK_ID, allowed for DEMO_TASK_IDS.KANBAN_FLOW_TASK
    const resolveDeniedRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search/resolve`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({
          entityType: SEARCH_ENTITY_TYPES.TASK,
          entityId: PRIVATE_TASK_ID,
        }),
      },
    );
    expect(resolveDeniedRes.status).toBe(200);
    const resolveDeniedBody =
      (await resolveDeniedRes.json()) as ApiSuccessEnvelope<SearchResultAccessResolution>;
    expect(resolveDeniedBody.data.allowed).toBe(false);
    expect(resolveDeniedBody.data.targetRoute).toBeUndefined();

    const resolveAllowedRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search/resolve`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({
          entityType: SEARCH_ENTITY_TYPES.TASK,
          entityId: DEMO_TASK_IDS.KANBAN_FLOW_TASK,
        }),
      },
    );
    expect(resolveAllowedRes.status).toBe(200);
    const resolveAllowedBody =
      (await resolveAllowedRes.json()) as ApiSuccessEnvelope<SearchResultAccessResolution>;
    expect(resolveAllowedBody.data.allowed).toBe(true);
    expect(resolveAllowedBody.data.targetRoute).toBe(
      `/projects/${DEMO_PROJECT_ID}/tasks/${DEMO_TASK_IDS.KANBAN_FLOW_TASK}`,
    );
  });

  it('verifies Phase 10 [BAIXO] #1 and #2 backlog fixes (isDemoOrganization, ExplicitDenyRule in listReportCatalog, visibleTaskIds guard on TASK bottleneck alerts)', async () => {
    // 1. saveCalibratableWeights reads real org.isDemo flag
    const weightsPayload = {
      workloadPriorityWeight: 0.35,
      workloadDelayWeight: 0.25,
      workloadImpedimentsWeight: 0.2,
      workloadOperationalStateWeight: 0.2,
      workloadPausedFactor: 0.35,
      focusPriorityWeight: 0.25,
      focusDeadlineWeight: 0.25,
      focusDependenciesWeight: 0.2,
      focusInactivityWeight: 0.15,
      focusWorkloadCompatibilityWeight: 0.15,
      defaultProjectInactivityThresholdDays: 7,
    };
    const adapter = createAnalyticsPortsAdapter({ repositories: container.repositories });
    const demoSnapshot = await adapter.saveCalibratableWeights(
      DEMO_ORG_ID,
      weightsPayload,
      FIXED_NOW,
    );
    expect(demoSnapshot.isDemoOrganization).toBe(true);

    const nonDemoOrgId = asOrganizationId('99999999-9999-4999-8999-999999999911');
    await container.repositories.organizations.organizations.save({
      id: nonDemoOrgId,
      name: 'Org Real Nao Demo',
      slug: 'org-real-nao-demo',
      isDemo: false,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const nonDemoSnapshot = await adapter.saveCalibratableWeights(
      nonDemoOrgId,
      weightsPayload,
      FIXED_NOW,
    );
    expect(nonDemoSnapshot.isDemoOrganization).toBe(false);

    // 2. listReportCatalog enforces organization-wide ExplicitDenyRule for REPORT_VIEW
    await container.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.REPORT_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      reason: 'Bloqueio organizacional de catalogo para membro',
    });

    await expect(
      container.services.reports.listReportCatalog(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrowError(AuthorizationError);

    // 3. AnalyticsService buildBottlenecksSummary filters out TASK-level alerts for tasks not in visibleTaskIds
    // Create a second manager participating in DEMO_PROJECT_ID (not project manager) who cannot view PRIVATE_PROJECT_ID tasks
    await container.repositories.users.users.save({
      id: SECOND_MANAGER_USER_ID,
      email: 'gestor2@demo.local',
      displayName: 'Gestor Dois',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      userId: SECOND_MANAGER_USER_ID,
      role: ORGANIZATION_ROLES.MEMBER,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.projects.projectMembers.save({
      id: asProjectMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      userId: SECOND_MANAGER_USER_ID,
      projectRole: PROJECT_MEMBER_ROLES.PARTICIPANT,
      joinedAt: FIXED_NOW,
    });

    await container.repositories.tasks.tasks.save({
      id: PRIVATE_TASK_ID,
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa de Terceiro no Projeto',
      status: TASK_STATUSES.IN_PROGRESS,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_ADMIN_USER_ID,
      order: 10,
      tagIds: [],
      lastMovedAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    await container.repositories.bottlenecks.bottleneckAlerts.save({
      id: asBottleneckAlertId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      projectId: DEMO_PROJECT_ID,
      deduplicationKey: `INACTIVITY:TASK:${PRIVATE_TASK_ID}`,
      indicator: BOTTLENECK_INDICATORS.INACTIVITY,
      severity: BOTTLENECK_SEVERITIES.HIGH,
      status: BOTTLENECK_ALERT_STATUSES.OPEN,
      targetEntityType: 'TASK',
      targetEntityId: PRIVATE_TASK_ID,
      summary: 'Alerta de tarefa fora do escopo do membro',
      occurrenceCount: 1,
      detectedAt: FIXED_NOW,
      lastSeenAt: FIXED_NOW,
    });

    const overview: AnalyticsOverview = await container.services.analytics.getAnalyticsOverview(
      SECOND_MANAGER_USER_ID,
      DEMO_ORG_ID,
      {
        scope: DASHBOARD_SCOPES.PROJECT,
        projectId: DEMO_PROJECT_ID,
        preset: ANALYTICS_PERIOD_PRESETS.LAST_30_DAYS,
      },
    );
    expect(
      overview.bottlenecks.alerts.some((alert) => alert.targetEntityId === PRIVATE_TASK_ID),
    ).toBe(false);
  });

  it('enforces §14 HTTP 401/403/404/422 contracts, PATCH preferences, query filters, and PDF xref/content-disposition headers across Notifications, Audit & Search', async () => {
    // 1. 401 Unauthorized when X-Actor-User-Id header is omitted
    const unauthEndpoints: Array<{ url: string; method: string; body?: string }> = [
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications`,
        method: 'GET',
      },
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/preferences`,
        method: 'GET',
      },
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events`,
        method: 'GET',
      },
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
        method: 'POST',
        body: JSON.stringify({ format: AUDIT_EXPORT_FORMATS.JSON }),
      },
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?term=Kanban`,
        method: 'GET',
      },
      {
        url: `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search/resolve`,
        method: 'POST',
        body: JSON.stringify({
          entityType: SEARCH_ENTITY_TYPES.TASK,
          entityId: DEMO_TASK_IDS.KANBAN_FLOW_TASK,
        }),
      },
    ];

    for (const endpoint of unauthEndpoints) {
      const res = await fetch(endpoint.url, {
        method: endpoint.method,
        headers: { 'content-type': 'application/json' },
        ...(endpoint.body !== undefined ? { body: endpoint.body } : {}),
      });
      expect(res.status).toBe(401);
    }

    // 2. PATCH notifications/preferences + category/priority filter query params
    const patchPrefRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications/preferences`,
      {
        method: 'PATCH',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({
          inAppEnabled: true,
          simulatedEmailEnabled: false,
          enabledCategories: [NOTIFICATION_CATEGORIES.TASK, NOTIFICATION_CATEGORIES.IMPEDIMENT],
        }),
      },
    );
    expect(patchPrefRes.status).toBe(200);
    const patchPrefBody = (await patchPrefRes.json()) as ApiSuccessEnvelope<NotificationPreference>;
    expect(patchPrefBody.data.enabledCategories).toEqual([
      NOTIFICATION_CATEGORIES.TASK,
      NOTIFICATION_CATEGORIES.IMPEDIMENT,
    ]);

    await container.services.tasks.assignTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_TASK_IDS.KANBAN_FLOW_TASK,
      { assigneeId: DEMO_MEMBER_USER_ID },
    );

    const filteredNotifRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications?category=TASK&priority=HIGH&unreadOnly=true`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(filteredNotifRes.status).toBe(200);
    const filteredNotifs = (await filteredNotifRes.json()) as ApiSuccessEnvelope<
      PaginatedResult<Notification>
    >;
    expect(filteredNotifs.data.total).toBe(1);

    // 3. 422 Validation errors across Notifications, Audit, and Search
    const invalidNotifQuery = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications?unreadOnly=maybe`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(invalidNotifQuery.status).toBe(422);

    const invalidNotifPage = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/notifications?page=0`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(invalidNotifPage.status).toBe(422);

    const invalidAuditDateRange = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events?start=2026-04-20T00:00:00.000Z`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    expect(invalidAuditDateRange.status).toBe(422);

    const invalidAuditExportFormat = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ format: 'XML' }),
      },
    );
    expect(invalidAuditExportFormat.status).toBe(422);

    const invalidSearchShort = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?term=a`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(invalidSearchShort.status).toBe(422);

    const invalidSearchResolve = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search/resolve`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_MEMBER_USER_ID),
        body: JSON.stringify({ entityType: 'INTERNAL_NOTE', entityId: 'abc' }),
      },
    );
    expect(invalidSearchResolve.status).toBe(422);

    // 4. 404 Not Found on nonexistent auditEventId & 403 on MEMBER scoped audit query
    const missingAuditId = asAuditEventId(crypto.randomUUID());
    const missingAuditRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/${missingAuditId}`,
      { headers: authHeaders(DEMO_ADMIN_USER_ID) },
    );
    expect(missingAuditRes.status).toBe(404);

    const memberProjectAuditRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events?projectId=${DEMO_PROJECT_ID}`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(memberProjectAuditRes.status).toBe(403);

    // 5. Binary PDF export headers & xref trailer + search ?q= alias and entityTypes filter
    const pdfExportRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/audit-events/export`,
      {
        method: 'POST',
        headers: authHeaders(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ format: AUDIT_EXPORT_FORMATS.PDF }),
      },
    );
    expect(pdfExportRes.status).toBe(200);
    expect(pdfExportRes.headers.get('content-type')).toBe('application/pdf');
    expect(pdfExportRes.headers.get('content-disposition')).toMatch(
      /^attachment; filename="audit-trail-\d{4}-\d{2}-\d{2}\.pdf"$/,
    );
    const pdfPayloadText = new TextDecoder('latin1').decode(await pdfExportRes.arrayBuffer());
    expect(pdfPayloadText.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdfPayloadText).toContain('xref\n');
    expect(pdfPayloadText.trimEnd().endsWith('%%EOF')).toBe(true);

    const searchAliasRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/search?q=Kanban&entityTypes=TASK,PROJECT&includeArchived=false&limitPerType=5`,
      { headers: authHeaders(DEMO_MEMBER_USER_ID) },
    );
    expect(searchAliasRes.status).toBe(200);
    const searchAliasBody = (await searchAliasRes.json()) as ApiSuccessEnvelope<GlobalSearchResult>;
    expect(searchAliasBody.data.totalCount).toBeGreaterThanOrEqual(1);
    expect(
      searchAliasBody.data.groups.every(
        (g) =>
          g.entityType === SEARCH_ENTITY_TYPES.TASK || g.entityType === SEARCH_ENTITY_TYPES.PROJECT,
      ),
    ).toBe(true);
  });
});
