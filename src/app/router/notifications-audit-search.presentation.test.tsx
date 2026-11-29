import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { App } from '@/app/App';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_BOARD_ID,
  DEMO_COLUMN_IDS,
  DEMO_FEEDBACK_IDS,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { AUDIT_CATEGORIES, AUDIT_RESULTS } from '@/modules/audit';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { PERMISSION_CODES, PERMISSION_SCOPE_TYPES, asDenyRuleId } from '@/modules/authorization';
import { asFeedbackInternalNoteId } from '@/modules/feedback/domain/feedback';
import { NOTIFICATION_CATEGORIES } from '@/modules/notifications';
import { PROJECT_MEMBER_ROLES, PROJECT_STATUSES, asProjectMemberId } from '@/modules/projects';
import { ptBRMessages } from '@/shared/i18n';
import {
  PRIORITIES,
  TASK_STATUSES,
  asAuditEventId,
  asCorrelationId,
  asEntityId,
  asEventId,
  asFeedbackCycleId,
  asIsoDateTime,
  asNotificationId,
  asProjectId,
  asTaskId,
} from '@/shared/kernel';
import { REDACTED_VALUE, createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { appRoutes } from './routes';

const TEST_NOW = asIsoDateTime(new Date().toISOString());
const YESTERDAY_ISO = asIsoDateTime(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

describe('Phase 11 — Notifications, Audit & Search Presentation, Interactive Flows & WCAG 2.2 AA (vitest-axe)', () => {
  let activeContainer: AppCompositionContainer | null = null;

  async function cleanupActiveContainer(): Promise<void> {
    if (activeContainer !== null) {
      if (activeContainer.db.isOpen()) {
        activeContainer.db.close();
      }
      await activeContainer.db.delete();
      activeContainer = null;
    }
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupActiveContainer();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  async function renderIsolatedApp(initialPath: string) {
    const sink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'warn', sink });
    const container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_f11_pres_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
    });
    await ensureDatabaseOpen(container.db);
    activeContainer = container;

    const router = createMemoryRouter(appRoutes, {
      initialEntries: [initialPath],
    });

    const view = render(<App container={container} router={router} />);

    return {
      ...view,
      appContainer: container,
      router,
    };
  }

  it('exercises Notifications Bell Popover (aria-live, Scenario 16 inline alert), /notifications (temporal groups, filters, pagination) and /notifications/preferences with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    // Enter as MEMBER (seeds demo org first)
    await user.click(screen.getByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // Seed 22 notifications across TODAY and YESTERDAY for pagination & temporal grouping,
    // plus one pointing to a private task to exercise Scenario 16 revocation alert
    const privateTaskId = asTaskId('77777777-7777-4777-8777-777777777711');
    const privateProjectId = asProjectId('77777777-7777-4777-8777-777777777712');
    await appContainer.repositories.projects.projects.save({
      id: privateProjectId,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Privado Notif',
      status: PROJECT_STATUSES.ACTIVE,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });
    await appContainer.repositories.tasks.tasks.save({
      id: privateTaskId,
      organizationId: DEMO_ORG_ID,
      projectId: privateProjectId,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Privada Cenario 16',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_ADMIN_USER_ID,
      order: 1,
      tagIds: [],
      lastMovedAt: TEST_NOW,
      lastActivityAt: TEST_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });

    const baseNowMs = Date.now();
    const revokedCreatedAt = asIsoDateTime(new Date(baseNowMs).toISOString());
    const revokedNotifId = asNotificationId(crypto.randomUUID());
    await appContainer.repositories.notifications.notifications.save({
      id: revokedNotifId,
      organizationId: DEMO_ORG_ID,
      recipientUserId: DEMO_MEMBER_USER_ID,
      eventId: asEventId(crypto.randomUUID()),
      deduplicationKey: `revoked:${revokedNotifId}`,
      category: NOTIFICATION_CATEGORIES.TASK,
      priority: PRIORITIES.HIGH,
      titleKey: 'notifications.events.task_assigned',
      summaryMetadata: { taskId: privateTaskId },
      resourceType: 'Task',
      resourceId: privateTaskId,
      createdAt: revokedCreatedAt,
    });

    for (let i = 0; i < 21; i += 1) {
      const notifId = asNotificationId(crypto.randomUUID());
      const createdAt =
        i < 5 ? asIsoDateTime(new Date(baseNowMs - (i + 1) * 1000).toISOString()) : YESTERDAY_ISO;
      await appContainer.repositories.notifications.notifications.save({
        id: notifId,
        organizationId: DEMO_ORG_ID,
        recipientUserId: DEMO_MEMBER_USER_ID,
        eventId: asEventId(crypto.randomUUID()),
        deduplicationKey: `seed-${i}:${notifId}`,
        category: i === 2 ? NOTIFICATION_CATEGORIES.IMPEDIMENT : NOTIFICATION_CATEGORIES.TASK,
        priority: i === 2 ? PRIORITIES.CRITICAL : PRIORITIES.MEDIUM,
        titleKey:
          i === 2
            ? 'notifications.events.impediment_created'
            : 'notifications.events.task_comment_created',
        summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
        resourceType: 'Task',
        resourceId: DEMO_TASK_IDS.FOUNDATION_TASK,
        createdAt,
      });
    }

    // Focus triggers NotificationProvider refresh
    fireEvent(window, new Event('focus'));

    const bellButton = await screen.findByRole('button', { name: /Notificações/i });
    await waitFor(() => expect(within(bellButton).getByText('22')).toBeInTheDocument());

    // Open Bell Popover -> verify aria-live & Scenario 16 revoked inline alert
    await user.click(bellButton);
    const popover = await screen.findByRole('dialog', {
      name: ptBRMessages['notifications.popover.title'],
    });
    expect(popover).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    const openButtons = within(popover).getAllByRole('button', {
      name: ptBRMessages['notifications.popover.openAction'],
    });
    // First item is the newest (revokedNotifId pointing to privateTaskId)
    await user.click(openButtons[0]!);
    expect(
      await within(popover).findByText(ptBRMessages['notifications.popover.accessRevokedAlert']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Mark single notification as read inside popover
    const markSingleBtn = within(popover).getAllByRole('button', {
      name: ptBRMessages['notifications.popover.markAsReadAction'],
    })[0]!;
    await user.click(markSingleBtn);
    await waitFor(() => expect(within(bellButton).getByText('20')).toBeInTheDocument());

    // Navigate via popover link to /notifications
    await user.click(
      within(popover).getByRole('link', {
        name: ptBRMessages['notifications.popover.openAllLink'],
      }),
    );
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['notifications.title'] });

    // Temporal groups ("Hoje" & "Ontem") + pagination (Page 1 of 2 -> Page 2)
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: ptBRMessages['notifications.groups.TODAY'],
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: ptBRMessages['notifications.groups.YESTERDAY'],
      }),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['notifications.pagination.next'] }),
    );
    expect(await screen.findByText(/Página 2 de 2/)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['notifications.pagination.previous'] }),
    );
    expect(await screen.findByText(/Página 1 de 2/)).toBeInTheDocument();

    // Filter by Category (IMPEDIMENT) & Priority (CRITICAL) & UnreadOnly -> Clear filters
    await user.selectOptions(
      screen.getByLabelText(ptBRMessages['notifications.filters.categoryLabel']),
      NOTIFICATION_CATEGORIES.IMPEDIMENT,
    );
    await user.selectOptions(
      screen.getByLabelText(ptBRMessages['notifications.filters.priorityLabel']),
      PRIORITIES.CRITICAL,
    );
    await user.selectOptions(
      screen.getByLabelText(ptBRMessages['notifications.filters.statusLabel']),
      'UNREAD',
    );
    expect(
      await screen.findByText(ptBRMessages['notifications.events.impediment_created']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['notifications.filters.clearAction'] }),
    );
    await waitFor(() =>
      expect(
        screen.getByLabelText(ptBRMessages['notifications.filters.categoryLabel']),
      ).toHaveValue(''),
    );

    // Mark all as read from /notifications
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['notifications.actions.markAllAsRead'] }),
    );
    expect(
      (await screen.findAllByText(ptBRMessages['notifications.feedback.markedAllAsRead'])).length,
    ).toBeGreaterThanOrEqual(1);

    // Navigate to /notifications/preferences
    await router.navigate('/notifications/preferences');
    await screen.findByRole('heading', {
      level: 1,
      name: ptBRMessages['notifications.preferences.title'],
    });

    const inAppCheckbox = await screen.findByLabelText(
      ptBRMessages['notifications.preferences.inAppLabel'],
    );
    const emailCheckbox = screen.getByLabelText(
      ptBRMessages['notifications.preferences.simulatedEmailLabel'],
    );
    const kanbanCatCheckbox = screen.getByLabelText(
      ptBRMessages['notifications.categories.KANBAN'],
    );

    expect(inAppCheckbox).toBeChecked();
    expect(emailCheckbox).not.toBeChecked();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(emailCheckbox);
    await user.click(kanbanCatCheckbox);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['notifications.preferences.saveAction'] }),
    );

    expect(
      (await screen.findAllByText(ptBRMessages['notifications.preferences.saveSuccess'])).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();
  }, 30000);

  it('exercises /audit and /projects/:projectId/audit (ADMIN org, MANAGER per-project, MEMBER restricted Scenario 14, filters, detail modal redaction, Blob CSV/PDF/JSON exports) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    // 1. Login as ADMIN
    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // Seed audit event with sensitive data + Formula Injection
    await appContainer.repositories.audit.auditEvents.append({
      id: asAuditEventId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      actorId: DEMO_ADMIN_USER_ID,
      projectId: DEMO_PROJECT_ID,
      occurredAt: TEST_NOW,
      category: AUDIT_CATEGORIES.TASK,
      eventType: 'task.formula.audit_test',
      resourceType: 'Task',
      resourceId: DEMO_TASK_IDS.FOUNDATION_TASK,
      before: {
        title: '=CMD("calc")',
        passwordHash: 'secret-hash-presentation',
      },
      after: {
        token: 'secret-token-presentation',
      },
      justification: '+SUM(1,2)',
      result: AUDIT_RESULTS.SUCCESS,
      correlationId: asCorrelationId(crypto.randomUUID()),
    });

    // AppShell displays Auditoria link for ADMIN
    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.audit'] }));

    await screen.findByRole('heading', { level: 1, name: ptBRMessages['audit.title'] });
    expect(await screen.findByText(ptBRMessages['audit.scope.ORGANIZATION'])).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Filter by eventType & searchText
    await user.type(
      screen.getByLabelText(ptBRMessages['audit.filters.eventTypeLabel']),
      'task.formula.audit_test',
    );
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['audit.filters.applyAction'] }),
    );
    expect(await screen.findByText('task.formula.audit_test')).toBeInTheDocument();

    // Open Detail Modal & verify redacted before/after
    const inspectBtn = screen.getByRole('button', {
      name: `${ptBRMessages['audit.table.inspectAction']}: task.formula.audit_test`,
    });
    await user.click(inspectBtn);
    const detailDialog = await screen.findByRole('dialog', {
      name: ptBRMessages['audit.detail.title'],
    });
    expect(await within(detailDialog).findByText(/\+SUM\(1,2\)/)).toBeInTheDocument();
    expect(detailDialog.textContent).toContain(REDACTED_VALUE);
    expect(detailDialog.textContent).not.toContain('secret-hash-presentation');
    expect(detailDialog.textContent).not.toContain('secret-token-presentation');
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      within(detailDialog).getByRole('button', { name: ptBRMessages['audit.detail.closeAction'] }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: ptBRMessages['audit.detail.title'] })).toBeNull(),
    );

    // Export CSV, PDF, JSON Blobs
    const capturedBlobs: Blob[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const createUrlMock = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) {
        capturedBlobs.push(obj);
      }
      return `blob:audit-${capturedBlobs.length}`;
    });
    const revokeUrlMock = vi.fn();
    URL.createObjectURL = createUrlMock;
    URL.revokeObjectURL = revokeUrlMock;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      const exportCases = [
        { label: ptBRMessages['audit.export.format.CSV'], mime: 'text/csv; charset=utf-8' },
        { label: ptBRMessages['audit.export.format.PDF'], mime: 'application/pdf' },
        { label: ptBRMessages['audit.export.format.JSON'], mime: 'application/json' },
      ] as const;

      for (let i = 0; i < exportCases.length; i += 1) {
        const current = exportCases[i]!;
        await user.click(screen.getByRole('button', { name: current.label }));
        await waitFor(() => expect(createUrlMock).toHaveBeenCalledTimes(i + 1));
        expect(capturedBlobs[i]?.type).toBe(current.mime);
        expect(capturedBlobs[i]?.size).toBeGreaterThan(0);
      }

      expect(revokeUrlMock).toHaveBeenCalledTimes(3);
      expect(clickSpy).toHaveBeenCalledTimes(3);
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }

    // Clear filters
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['audit.filters.clearAction'] }),
    );
    expect(await axe(container)).toHaveNoViolations();

    // 2. Switch to MANAGER and check /projects/:projectId/audit
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Gestor' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    await router.navigate(`/projects/${DEMO_PROJECT_ID}/audit`);
    expect(await screen.findByText(ptBRMessages['audit.scope.PROJECTS'])).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: /Auditoria do projeto/i }),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // 3. Switch to MEMBER -> no /audit nav link & direct navigation shows Scenario 14 restricted state
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    const memberNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    expect(within(memberNav).queryByRole('link', { name: ptBRMessages['nav.audit'] })).toBeNull();

    await router.navigate('/audit');
    expect(
      await screen.findByText(ptBRMessages['audit.scope.restrictedTitle']),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(
      screen.queryByRole('button', { name: ptBRMessages['audit.export.format.CSV'] }),
    ).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  }, 30000);

  it('exercises GlobalSearchModal (Ctrl+K, keyboard navigation, highlight, destination revalidation) and /search (entity filters, includeArchived, authorized count, 0 internal notes) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    await user.click(screen.getByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // Seed: private project/task, archived project/task for MEMBER, and an internal note with secret token
    const privateProjectId = asProjectId('66666666-6666-4666-8666-666666666611');
    const privateTaskId = asTaskId('66666666-6666-4666-8666-666666666612');
    const archivedProjectId = asProjectId('66666666-6666-4666-8666-666666666613');
    const archivedTaskId = asTaskId('66666666-6666-4666-8666-666666666614');

    await appContainer.repositories.projects.projects.save({
      id: privateProjectId,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Nebula Secreto',
      status: PROJECT_STATUSES.ACTIVE,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });
    await appContainer.repositories.tasks.tasks.save({
      id: privateTaskId,
      organizationId: DEMO_ORG_ID,
      projectId: privateProjectId,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Nebula Privada',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.HIGH,
      assigneeId: DEMO_ADMIN_USER_ID,
      order: 1,
      tagIds: [],
      lastMovedAt: TEST_NOW,
      lastActivityAt: TEST_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });

    await appContainer.repositories.projects.projects.save({
      id: archivedProjectId,
      organizationId: DEMO_ORG_ID,
      name: 'Projeto Nebula Arquivado',
      status: PROJECT_STATUSES.ARCHIVED,
      archivedAt: TEST_NOW,
      ownerUserId: DEMO_ADMIN_USER_ID,
      inactivityThresholdDays: 7,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });
    await appContainer.repositories.projects.projectMembers.save({
      id: asProjectMemberId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      projectId: archivedProjectId,
      userId: DEMO_MEMBER_USER_ID,
      projectRole: PROJECT_MEMBER_ROLES.PARTICIPANT,
      joinedAt: TEST_NOW,
    });
    await appContainer.repositories.tasks.tasks.save({
      id: archivedTaskId,
      organizationId: DEMO_ORG_ID,
      projectId: archivedProjectId,
      boardId: DEMO_BOARD_ID,
      columnId: DEMO_COLUMN_IDS.TODO,
      title: 'Tarefa Nebula Arquivada',
      status: TASK_STATUSES.TODO,
      priority: PRIORITIES.LOW,
      assigneeId: DEMO_MEMBER_USER_ID,
      order: 1,
      tagIds: [],
      lastMovedAt: TEST_NOW,
      lastActivityAt: TEST_NOW,
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
    });

    await appContainer.repositories.feedback.feedbackInternalNotes.append({
      id: asFeedbackInternalNoteId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      feedbackId: DEMO_FEEDBACK_IDS.IN_PROGRESS_BUG,
      cycleId: asFeedbackCycleId(crypto.randomUUID()),
      authorUserId: DEMO_ADMIN_USER_ID,
      body: 'SEGREDOS_INTERNOS_SEARCH_UI_12345',
      mentionedUserIds: [],
      createdAt: TEST_NOW,
    });

    // 1. Open GlobalSearchModal via Ctrl+K shortcut in AppShell
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchDialog = await screen.findByRole('dialog', {
      name: ptBRMessages['search.modal.title'],
    });
    expect(await axe(container)).toHaveNoViolations();

    const modalInput = within(searchDialog).getByLabelText(ptBRMessages['search.input.label']);
    await user.type(modalInput, 'Kanban');
    await user.keyboard('{Enter}');

    expect(
      (await within(searchDialog).findAllByText(/resultado\(s\) autorizado\(s\) encontrado\(s\)/i))
        .length,
    ).toBeGreaterThanOrEqual(1);
    // Highlighted <mark> elements present
    expect(searchDialog.querySelectorAll('mark').length).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();

    // Navigate to /search via "Ver resultados completos"
    await user.click(
      within(searchDialog).getByRole('link', {
        name: ptBRMessages['search.modal.viewFullResultsLink'],
      }),
    );
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['search.title'] });
    expect(await axe(container)).toHaveNoViolations();

    // 2. Search internal note secret on /search -> 0 results
    const pageSearchInput = screen.getByLabelText(ptBRMessages['search.input.label']);
    await user.clear(pageSearchInput);
    await user.type(pageSearchInput, 'SEGREDOS_INTERNOS_SEARCH_UI_12345');
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.input.submitAction'] }),
    );
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: ptBRMessages['search.states.emptyTitle'],
      }),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // 3. Search "Nebula": without includeArchived -> 0 (private project/task hidden); with includeArchived -> 2 authorized items
    await user.clear(pageSearchInput);
    await user.type(pageSearchInput, 'Nebula');
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.input.submitAction'] }),
    );
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: ptBRMessages['search.states.emptyTitle'],
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText(ptBRMessages['search.filters.includeArchivedLabel']));
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.input.submitAction'] }),
    );
    expect(
      (await screen.findAllByText('2 resultado(s) autorizado(s) encontrado(s)')).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();

    // Filter strictly by TASK entity type checkbox
    await user.click(
      screen.getByRole('checkbox', { name: ptBRMessages['search.entityTypes.TASK'] }),
    );
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.input.submitAction'] }),
    );
    expect(
      (await screen.findAllByText('1 resultado(s) autorizado(s) encontrado(s)')).length,
    ).toBeGreaterThanOrEqual(1);

    // 4. Destination revalidation after revocation (Scenario 15)
    await appContainer.repositories.authorization.explicitDenyRules.save({
      id: asDenyRuleId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      targetUserId: DEMO_MEMBER_USER_ID,
      permission: PERMISSION_CODES.TASK_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.PROJECT,
      scopeId: asEntityId(archivedProjectId),
      createdByUserId: DEMO_ADMIN_USER_ID,
      createdAt: TEST_NOW,
      reason: 'Revogacao apos listagem',
    });

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.actions.openResult'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['search.feedback.destinationDenied']),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/search');
    expect(await axe(container)).toHaveNoViolations();
  }, 30000);
});
