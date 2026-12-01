import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { NOTIFICATION_POLL_INTERVAL_MS } from '@/app/providers';
import {
  createPwaController,
  type PwaRegisterSwFn,
  type PwaRegisterSwOptions,
} from '@/app/pwa/pwa-controller';
import { appRoutes } from '@/app/router/routes';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { GRANT_STATUSES, PERMISSION_CODES, PERMISSION_SCOPE_TYPES } from '@/modules/authorization';
import {
  NOTIFICATION_CATEGORIES,
  buildNotificationDeduplicationKey,
} from '@/modules/notifications';
import { ptBRMessages } from '@/shared/i18n';
import {
  ORGANIZATION_ROLES,
  PRIORITIES,
  asEventId,
  asGrantId,
  asIsoDateTime,
  asNotificationId,
} from '@/shared/kernel';
import { createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { App } from './App';

function renderAppAt(initialPath: string) {
  const sink = createMemoryLogSink();
  const logger = createLogger({ minLevel: 'debug', sink });
  const container = createAppContainer({ logger });
  const router = createMemoryRouter(appRoutes, {
    initialEntries: [initialPath],
  });

  const view = render(<App container={container} router={router} />);

  return {
    ...view,
    sink,
    router,
  };
}

describe('App foundation shell, routing, theme and accessibility', () => {
  let activeContainer: AppCompositionContainer | null = null;

  async function cleanupActiveContainer(): Promise<void> {
    if (activeContainer !== null) {
      if (activeContainer.db.isOpen()) {
        activeContainer.db.close();
      }
      if (activeContainer.monitoringDb.isOpen()) {
        activeContainer.monitoringDb.close();
      }
      await activeContainer.db.delete();
      await activeContainer.monitoringDb.delete();
      activeContainer = null;
    }
  }

  async function createIsolatedContainer(): Promise<AppCompositionContainer> {
    const sink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'warn', sink });
    const container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_app_shell_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
    });
    await ensureDatabaseOpen(container.db);
    activeContainer = container;
    return container;
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.theme;
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await cleanupActiveContainer();
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.theme;
  });

  it('renders foundation home route with landmarks, skip-link, pt-BR copy, theme switcher and zero axe violations', async () => {
    const user = userEvent.setup();
    const { container, sink } = renderAppAt('/');

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: ptBRMessages['foundation.title'],
    });
    expect(heading).toBeInTheDocument();

    const skipLink = screen.getByRole('link', { name: ptBRMessages['app.skipToMain'] });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    expect(screen.getByRole('banner')).toBeInTheDocument();
    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    expect(primaryNav).toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.feedback'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.analytics'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.reports'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.audit'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.backups'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.trash'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.onboarding'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.help'] }),
    ).not.toBeInTheDocument();
    expect(
      within(primaryNav).queryByRole('link', { name: ptBRMessages['nav.monitoring'] }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: ptBRMessages['onboardingBanner.regionLabel'] }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: ptBRMessages['search.trigger.ariaLabel'] }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: new RegExp(ptBRMessages['notifications.bell.label'], 'i'),
      }),
    ).not.toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByText(ptBRMessages['footer.prototypeNotice'])).toBeInTheDocument();

    const themeGroup = screen.getByRole('group', { name: ptBRMessages['theme.switcherLabel'] });
    const lightButton = within(themeGroup).getByRole('button', {
      name: ptBRMessages['theme.light'],
    });
    const darkButton = within(themeGroup).getByRole('button', {
      name: ptBRMessages['theme.dark'],
    });
    const systemButton = within(themeGroup).getByRole('button', {
      name: ptBRMessages['theme.system'],
    });

    expect(systemButton).toHaveAttribute('aria-pressed', 'true');
    expect(lightButton).toHaveAttribute('aria-pressed', 'false');
    expect(darkButton).toHaveAttribute('aria-pressed', 'false');
    expect(lightButton).toHaveClass('min-h-[44px]');
    expect(darkButton).toHaveClass('min-h-[44px]');
    expect(systemButton).toHaveClass('min-h-[44px]');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(darkButton);
    expect(darkButton).toHaveAttribute('aria-pressed', 'true');
    expect(lightButton).toHaveAttribute('aria-pressed', 'false');
    expect(systemButton).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('dark');

    await user.click(lightButton);
    expect(lightButton).toHaveAttribute('aria-pressed', 'true');
    expect(darkButton).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.theme).toBe('light');

    await user.click(systemButton);
    expect(systemButton).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.theme).toBe('light');

    expect(sink.entries).toHaveLength(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders accessible 404 page on unknown route and navigates back to home', async () => {
    const user = userEvent.setup();
    const { container } = renderAppAt('/rota-inexistente');

    const notFoundHeading = await screen.findByRole('heading', {
      level: 1,
      name: ptBRMessages['notFound.title'],
    });
    expect(notFoundHeading).toBeInTheDocument();
    expect(screen.getByText(ptBRMessages['notFound.code'])).toBeInTheDocument();
    expect(screen.getByText(ptBRMessages['notFound.description'])).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    const backHomeLink = screen.getByRole('link', { name: ptBRMessages['notFound.backHome'] });
    await user.click(backHomeLink);

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: ptBRMessages['foundation.title'],
      }),
    ).toBeInTheDocument();
  });

  it(
    'executa polling híbrido de 30s no NotificationProvider, pausa com document.hidden, reconsulta em focus/visibilitychange e limpa timers no unmount',
    { timeout: 20_000 },
    async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const originalHiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');

      try {
        const container = await createIsolatedContainer();
        await container.seedDemoOrganization();
        await container.services.auth.enterDemoProfile({ role: 'ADMIN' });

        const getUnreadCountSpy = vi.spyOn(container.services.notifications, 'getUnreadCount');
        const listNotificationsSpy = vi.spyOn(
          container.services.notifications,
          'listNotifications',
        );

        const router = createMemoryRouter(appRoutes, {
          initialEntries: ['/organizations'],
        });

        const view = render(<App container={container} router={router} />);

        await waitFor(() => {
          expect(getUnreadCountSpy).toHaveBeenCalledTimes(1);
          expect(listNotificationsSpy).toHaveBeenCalledTimes(1);
        });

        // Polling de 30s com aba visível
        await act(async () => {
          await vi.advanceTimersByTimeAsync(NOTIFICATION_POLL_INTERVAL_MS);
        });
        await waitFor(() => {
          expect(getUnreadCountSpy).toHaveBeenCalledTimes(2);
          expect(listNotificationsSpy).toHaveBeenCalledTimes(2);
        });

        // Pausa quando document.hidden === true
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(NOTIFICATION_POLL_INTERVAL_MS * 2);
        });
        expect(getUnreadCountSpy).toHaveBeenCalledTimes(2);

        // Reconsulta ao recuperar visibilidade
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await waitFor(() => {
          expect(getUnreadCountSpy).toHaveBeenCalledTimes(3);
          expect(listNotificationsSpy).toHaveBeenCalledTimes(3);
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });

        // Reconsulta ao recuperar foco da janela
        act(() => {
          window.dispatchEvent(new Event('focus'));
        });
        await waitFor(() => {
          expect(getUnreadCountSpy).toHaveBeenCalledTimes(4);
        });

        // Limpeza garantida no unmount
        view.unmount();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(NOTIFICATION_POLL_INTERVAL_MS * 2);
        });
        act(() => {
          window.dispatchEvent(new Event('focus'));
        });
        expect(getUnreadCountSpy).toHaveBeenCalledTimes(4);
      } finally {
        if (originalHiddenDescriptor !== undefined) {
          Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
        } else {
          delete (document as unknown as { hidden?: boolean }).hidden;
        }
        vi.useRealTimers();
      }
    },
  );

  it(
    'renderiza sininho com badge aria-live, popover acessível com Escape e alerta de acesso revogado, gatilho Ctrl+K e link nav.audit com 0 violações vitest-axe',
    { timeout: 25_000 },
    async () => {
      const user = userEvent.setup();
      const appContainer = await createIsolatedContainer();
      await appContainer.seedDemoOrganization();

      const validNotificationId = asNotificationId('11111111-1111-4111-8111-111111111101');
      const revokedNotificationId = asNotificationId('11111111-1111-4111-8111-111111111102');

      await appContainer.repositories.notifications.notifications.save({
        id: validNotificationId,
        organizationId: DEMO_ORG_ID,
        recipientUserId: DEMO_ADMIN_USER_ID,
        eventId: asEventId('22222222-2222-4222-8222-222222222201'),
        deduplicationKey: buildNotificationDeduplicationKey(
          asEventId('22222222-2222-4222-8222-222222222201'),
          DEMO_ADMIN_USER_ID,
        ),
        category: NOTIFICATION_CATEGORIES.TASK,
        priority: PRIORITIES.HIGH,
        titleKey: 'notifications.events.task_assigned',
        summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
        resourceType: 'Task',
        resourceId: DEMO_TASK_IDS.FOUNDATION_TASK,
        createdAt: asIsoDateTime('2026-11-29T18:00:00.000Z'),
      });
      await appContainer.repositories.notifications.notifications.save({
        id: revokedNotificationId,
        organizationId: DEMO_ORG_ID,
        recipientUserId: DEMO_ADMIN_USER_ID,
        eventId: asEventId('22222222-2222-4222-8222-222222222202'),
        deduplicationKey: buildNotificationDeduplicationKey(
          asEventId('22222222-2222-4222-8222-222222222202'),
          DEMO_ADMIN_USER_ID,
        ),
        category: NOTIFICATION_CATEGORIES.FEEDBACK,
        priority: PRIORITIES.MEDIUM,
        titleKey: 'notifications.events.feedback_assigned',
        summaryMetadata: {},
        resourceType: 'Task',
        resourceId: '99999999-9999-4999-8999-999999999999',
        createdAt: asIsoDateTime('2026-11-29T18:05:00.000Z'),
      });

      const router = createMemoryRouter(appRoutes, {
        initialEntries: ['/demo'],
      });
      const firstView = render(<App container={appContainer} router={router} />);
      const { container } = firstView;

      await screen.findByRole('heading', {
        level: 1,
        name: ptBRMessages['auth.demo.title'],
      });
      await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
      await screen.findByRole('heading', {
        level: 1,
        name: ptBRMessages['organizations.title'],
      });

      const primaryNav = screen.getByRole('navigation', {
        name: ptBRMessages['nav.primaryLabel'],
      });
      const auditLink = within(primaryNav).getByRole('link', { name: ptBRMessages['nav.audit'] });
      expect(auditLink).toHaveAttribute('href', '/audit');
      expect(auditLink).toHaveClass('min-h-[44px]');

      const searchTrigger = screen.getByRole('button', {
        name: ptBRMessages['search.trigger.ariaLabel'],
      });
      expect(searchTrigger).toHaveClass('min-h-[44px]');

      const bellButton = screen.getByRole('button', {
        name: new RegExp(ptBRMessages['notifications.bell.label'], 'i'),
      });
      expect(bellButton).toHaveClass('min-h-[44px]');
      const liveBadge = bellButton.querySelector('[aria-live="polite"]');
      expect(liveBadge).not.toBeNull();
      await waitFor(() => {
        expect(liveBadge).toHaveTextContent('2');
      });

      // Abre popover do sininho e testa foco + Escape
      await user.click(bellButton);
      const popover = await screen.findByRole('dialog', {
        name: ptBRMessages['notifications.popover.title'],
      });
      expect(
        within(popover).getByRole('link', {
          name: ptBRMessages['notifications.popover.openAllLink'],
        }),
      ).toHaveAttribute('href', '/notifications');
      expect(
        within(popover).getByRole('link', {
          name: ptBRMessages['notifications.popover.preferencesLink'],
        }),
      ).toHaveAttribute('href', '/notifications/preferences');
      expect(await axe(container)).toHaveNoViolations();

      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', { name: ptBRMessages['notifications.popover.title'] }),
        ).not.toBeInTheDocument();
      });
      expect(bellButton).toHaveFocus();

      // Reabre popover e tenta abrir notificação cujo recurso não está disponível
      await user.click(bellButton);
      const reopenedPopover = await screen.findByRole('dialog', {
        name: ptBRMessages['notifications.popover.title'],
      });
      const openButtons = within(reopenedPopover).getAllByRole('button', {
        name: ptBRMessages['notifications.popover.openAction'],
      });
      await user.click(openButtons[0]!);
      expect(await within(reopenedPopover).findByRole('alert')).toHaveTextContent(
        ptBRMessages['notifications.popover.accessRevokedAlert'],
      );
      await waitFor(() => {
        expect(liveBadge).toHaveTextContent('1');
      });

      // Marca todas como lidas
      await user.click(
        within(reopenedPopover).getByRole('button', {
          name: ptBRMessages['notifications.popover.markAllAsReadAction'],
        }),
      );
      await waitFor(() => {
        expect(liveBadge).toHaveTextContent('0 não lida(s)');
      });

      await user.keyboard('{Escape}');

      // Aciona busca global via atalho Ctrl+K
      await user.keyboard('{Control>}k{/Control}');
      const searchDialog = await screen.findByRole('dialog', {
        name: ptBRMessages['search.modal.title'],
      });
      expect(searchDialog).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', { name: ptBRMessages['search.modal.title'] }),
        ).not.toBeInTheDocument();
      });
    },
  );

  it(
    'monta as rotas lazy /notifications, /notifications/preferences, /audit, /projects/:projectId/audit e /search + GlobalSearchModal com 0 violações vitest-axe',
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      const appContainer = await createIsolatedContainer();
      await appContainer.seedDemoOrganization();
      await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });

      await appContainer.repositories.notifications.notifications.save({
        id: asNotificationId('11111111-1111-4111-8111-111111111201'),
        organizationId: DEMO_ORG_ID,
        recipientUserId: DEMO_ADMIN_USER_ID,
        eventId: asEventId('22222222-2222-4222-8222-222222222209'),
        deduplicationKey: buildNotificationDeduplicationKey(
          asEventId('22222222-2222-4222-8222-222222222209'),
          DEMO_ADMIN_USER_ID,
        ),
        category: NOTIFICATION_CATEGORIES.TASK,
        priority: PRIORITIES.HIGH,
        titleKey: 'notifications.events.task_assigned',
        summaryMetadata: { taskId: DEMO_TASK_IDS.FOUNDATION_TASK },
        resourceType: 'Task',
        resourceId: DEMO_TASK_IDS.FOUNDATION_TASK,
        createdAt: new Date().toISOString() as ReturnType<typeof asIsoDateTime>,
      });

      const router = createMemoryRouter(appRoutes, {
        initialEntries: ['/notifications'],
      });
      const firstView = render(<App container={appContainer} router={router} />);
      const { container } = firstView;

      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['notifications.title'],
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByText(ptBRMessages['notifications.events.task_assigned']),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await user.click(
        screen.getByRole('link', { name: ptBRMessages['notifications.actions.preferences'] }),
      );
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['notifications.preferences.title'],
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(ptBRMessages['notifications.preferences.simulatedEmailNotice']),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await act(async () => {
        await router.navigate('/audit');
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['audit.title'],
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole('button', { name: ptBRMessages['audit.export.format.CSV'] }),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await act(async () => {
        await router.navigate(`/projects/${DEMO_PROJECT_ID}/audit`);
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: /Auditoria do projeto/,
        }),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      // Testa Ctrl+K com consulta real e navegação para /search?q=...
      await user.keyboard('{Control>}k{/Control}');
      const searchDialog = await screen.findByRole('dialog', {
        name: ptBRMessages['search.modal.title'],
      });
      const searchInput = within(searchDialog).getByLabelText(ptBRMessages['search.input.label']);
      expect(searchInput).toHaveFocus();
      await user.type(searchInput, 'Produto');
      await waitFor(() => {
        expect(
          within(searchDialog).getAllByText(/1 resultado\(s\) autorizado\(s\)/i).length,
        ).toBeGreaterThan(0);
      });
      expect(await axe(container)).toHaveNoViolations();

      const fullLink = within(searchDialog).getByRole('link', {
        name: ptBRMessages['search.modal.viewFullResultsLink'],
      });
      await user.click(fullLink);

      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['search.title'],
        }),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getAllByText(/1 resultado\(s\) autorizado\(s\)/i).length).toBeGreaterThan(0);
      });
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it(
    'exibe estado explícito de acesso restrito em /audit para MEMBER com 0 violações vitest-axe',
    { timeout: 25_000 },
    async () => {
      const appContainer = await createIsolatedContainer();
      await appContainer.seedDemoOrganization();
      await appContainer.services.auth.enterDemoProfile({ role: 'MEMBER' });

      const router = createMemoryRouter(appRoutes, {
        initialEntries: ['/audit'],
      });
      const firstView = render(<App container={appContainer} router={router} />);
      const { container } = firstView;

      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['audit.title'],
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole('heading', {
          level: 2,
          name: ptBRMessages['audit.scope.restrictedTitle'],
        }),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it(
    'renderiza navegação condicional (/backups, /trash, /onboarding, /help) por perfil (ADMIN, MANAGER, MEMBER Default Deny vs habilitado via SettingsService) e banner dispensável de Onboarding com 0 violações vitest-axe',
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      const appContainer = await createIsolatedContainer();
      await appContainer.seedDemoOrganization();

      // 1. ADMIN: vê backups, lixeira, onboarding, ajuda e banner de onboarding dispensável
      await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });
      const adminRouter = createMemoryRouter(appRoutes, {
        initialEntries: ['/organizations'],
      });
      const adminView = render(<App container={appContainer} router={adminRouter} />);

      const adminNav = await screen.findByRole('navigation', {
        name: ptBRMessages['nav.primaryLabel'],
      });
      const backupsLink = await within(adminNav).findByRole('link', {
        name: ptBRMessages['nav.backups'],
      });
      expect(backupsLink).toHaveAttribute('href', '/backups');
      expect(backupsLink).toHaveClass('min-h-[44px]');

      const trashLink = within(adminNav).getByRole('link', { name: ptBRMessages['nav.trash'] });
      expect(trashLink).toHaveAttribute('href', '/trash');
      expect(trashLink).toHaveClass('min-h-[44px]');

      const onboardingLink = within(adminNav).getByRole('link', {
        name: ptBRMessages['nav.onboarding'],
      });
      expect(onboardingLink).toHaveAttribute('href', '/onboarding');
      expect(onboardingLink).toHaveClass('min-h-[44px]');

      const helpLink = within(adminNav).getByRole('link', { name: ptBRMessages['nav.help'] });
      expect(helpLink).toHaveAttribute('href', '/help');
      expect(helpLink).toHaveClass('min-h-[44px]');

      const monitoringLink = within(adminNav).getByRole('link', {
        name: ptBRMessages['nav.monitoring'],
      });
      expect(monitoringLink).toHaveAttribute('href', '/monitoring');
      expect(monitoringLink).toHaveClass('min-h-[44px]');

      const logoutButton = screen.getByRole('button', { name: ptBRMessages['nav.logout'] });
      expect(logoutButton).toHaveClass('min-h-[44px]');

      const demoBanner = screen.getByRole('region', {
        name: ptBRMessages['demoBanner.regionLabel'],
      });
      expect(
        within(demoBanner).getByRole('link', { name: ptBRMessages['demoBanner.switchProfile'] }),
      ).toHaveClass('min-h-[44px]');
      expect(
        within(demoBanner).getByRole('link', {
          name: ptBRMessages['demoBanner.manageOrganizations'],
        }),
      ).toHaveClass('min-h-[44px]');

      const onboardingBanner = await screen.findByRole('region', {
        name: ptBRMessages['onboardingBanner.regionLabel'],
      });
      const continueLink = within(onboardingBanner).getByRole('link', {
        name: ptBRMessages['onboardingBanner.openAction'],
      });
      expect(continueLink).toHaveAttribute('href', '/onboarding');
      expect(continueLink).toHaveClass('min-h-[44px]');

      const dismissButton = within(onboardingBanner).getByRole('button', {
        name: ptBRMessages['onboardingBanner.dismissAction'],
      });
      expect(dismissButton).toHaveClass('min-h-[44px]');
      expect(await axe(adminView.container)).toHaveNoViolations();

      const dismissSpy = vi.spyOn(appContainer.services.onboarding, 'dismissOnboarding');
      await user.click(dismissButton);
      await waitFor(() => {
        expect(dismissSpy).toHaveBeenCalledWith(DEMO_ADMIN_USER_ID, DEMO_ORG_ID);
        expect(
          screen.queryByRole('region', { name: ptBRMessages['onboardingBanner.regionLabel'] }),
        ).not.toBeInTheDocument();
      });

      adminView.unmount();

      // 2. MANAGER: oculta /backups, exibe /trash (projeto gerido), /onboarding, /help e banner
      await appContainer.services.auth.enterDemoProfile({ role: 'MANAGER' });
      const managerRouter = createMemoryRouter(appRoutes, {
        initialEntries: ['/organizations'],
      });
      const managerView = render(<App container={appContainer} router={managerRouter} />);

      const managerNav = await screen.findByRole('navigation', {
        name: ptBRMessages['nav.primaryLabel'],
      });
      await within(managerNav).findByRole('link', { name: ptBRMessages['nav.trash'] });
      expect(
        within(managerNav).queryByRole('link', { name: ptBRMessages['nav.backups'] }),
      ).not.toBeInTheDocument();
      expect(
        within(managerNav).getByRole('link', { name: ptBRMessages['nav.onboarding'] }),
      ).toBeInTheDocument();
      expect(
        within(managerNav).getByRole('link', { name: ptBRMessages['nav.help'] }),
      ).toBeInTheDocument();
      expect(
        within(managerNav).queryByRole('link', { name: ptBRMessages['nav.monitoring'] }),
      ).not.toBeInTheDocument();

      const managerBanner = await screen.findByRole('region', {
        name: ptBRMessages['onboardingBanner.regionLabel'],
      });
      expect(managerBanner).toHaveTextContent('Gestor');
      expect(await axe(managerView.container)).toHaveNoViolations();

      managerView.unmount();

      // 3. MEMBER (Default Deny): oculta /backups e /trash; exibe /onboarding, /help e banner
      await appContainer.services.auth.enterDemoProfile({ role: 'MEMBER' });
      const memberRouter = createMemoryRouter(appRoutes, {
        initialEntries: ['/organizations'],
      });
      const memberView = render(<App container={appContainer} router={memberRouter} />);

      const memberNav = await screen.findByRole('navigation', {
        name: ptBRMessages['nav.primaryLabel'],
      });
      await screen.findByRole('region', { name: ptBRMessages['onboardingBanner.regionLabel'] });
      expect(
        within(memberNav).queryByRole('link', { name: ptBRMessages['nav.backups'] }),
      ).not.toBeInTheDocument();
      expect(
        within(memberNav).queryByRole('link', { name: ptBRMessages['nav.trash'] }),
      ).not.toBeInTheDocument();
      expect(
        within(memberNav).getByRole('link', { name: ptBRMessages['nav.onboarding'] }),
      ).toBeInTheDocument();
      expect(
        within(memberNav).getByRole('link', { name: ptBRMessages['nav.help'] }),
      ).toBeInTheDocument();
      expect(
        within(memberNav).queryByRole('link', { name: ptBRMessages['nav.monitoring'] }),
      ).not.toBeInTheDocument();
      expect(await axe(memberView.container)).toHaveNoViolations();

      memberView.unmount();

      // 4. MEMBER com allowMemberTrashAccess = true via SettingsService: /trash passa a ficar visível
      await appContainer.services.settings.updateOrganizationSettings(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        {
          pendingPermissionDefaults: { allowMemberTrashAccess: true },
        },
      );
      await appContainer.services.auth.enterDemoProfile({ role: 'MEMBER' });
      const memberEnabledRouter = createMemoryRouter(appRoutes, {
        initialEntries: ['/organizations'],
      });
      const memberEnabledView = render(
        <App container={appContainer} router={memberEnabledRouter} />,
      );

      const memberEnabledNav = await screen.findByRole('navigation', {
        name: ptBRMessages['nav.primaryLabel'],
      });
      expect(
        await within(memberEnabledNav).findByRole('link', { name: ptBRMessages['nav.trash'] }),
      ).toBeInTheDocument();
      expect(
        within(memberEnabledNav).queryByRole('link', { name: ptBRMessages['nav.backups'] }),
      ).not.toBeInTheDocument();
      expect(await axe(memberEnabledView.container)).toHaveNoViolations();
    },
  );

  it(
    'monta as rotas lazy /backups, /trash, /settings (unificada), /onboarding, /help e /demo (DemoMaintenancePanel condicional) com 0 violações vitest-axe',
    { timeout: 45_000 },
    async () => {
      const user = userEvent.setup();
      const appContainer = await createIsolatedContainer();
      await appContainer.seedDemoOrganization();
      await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });

      const router = createMemoryRouter(appRoutes, {
        initialEntries: ['/backups'],
      });
      const firstView = render(<App container={appContainer} router={router} />);
      const { container } = firstView;

      // 1. /backups
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['backups.title'],
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole('button', { name: ptBRMessages['backups.actions.createManual'] }),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      // 2. /trash
      await act(async () => {
        await router.navigate('/trash');
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['trash.title'],
        }),
      ).toBeInTheDocument();
      expect(await screen.findByText(ptBRMessages['trash.scope.ORGANIZATION'])).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      // 3. /settings (inclui painel unificado + painéis existentes)
      await act(async () => {
        await router.navigate('/settings');
      });
      expect(
        await screen.findByRole('heading', {
          level: 2,
          name: ptBRMessages['settings.unified.title'],
        }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole('button', { name: ptBRMessages['settings.unified.saveAction'] }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('link', {
          name: ptBRMessages['settings.shortcuts.feedbackGovernanceLink'],
        }),
      ).toHaveAttribute('href', '/feedback/governance');
      expect(
        screen.getByRole('link', {
          name: ptBRMessages['settings.shortcuts.analyticsCalibrationLink'],
        }),
      ).toHaveAttribute('href', '/analytics');
      expect(await axe(container)).toHaveNoViolations();

      // 4. /onboarding (conclui etapa e sincroniza com banner do AppShell)
      await act(async () => {
        await router.navigate('/onboarding');
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['onboarding.title'],
        }),
      ).toBeInTheDocument();
      const progressBar = await screen.findByRole('progressbar');
      expect(progressBar).toHaveAttribute('aria-valuenow', '0');
      const completeButtons = screen.getAllByRole('button', {
        name: ptBRMessages['onboarding.actions.complete'],
      });
      expect(completeButtons.length).toBeGreaterThan(0);
      expect(await axe(container)).toHaveNoViolations();

      await user.click(completeButtons[0]!);
      await waitFor(() => {
        expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow', '0');
      });

      // 5. /help
      await act(async () => {
        await router.navigate('/help');
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['help.title'],
        }),
      ).toBeInTheDocument();
      expect(screen.getByText(ptBRMessages['help.localOnlyNotice'])).toBeInTheDocument();
      expect(
        await screen.findByRole('heading', {
          level: 2,
          name: ptBRMessages['help.contextual.title'],
        }),
      ).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      // 6. /demo sem grant DEMO_MAINTENANCE_* oculta DemoMaintenancePanel; com grant exibe
      await act(async () => {
        await router.navigate('/demo');
      });
      expect(
        await screen.findByRole('heading', {
          level: 1,
          name: ptBRMessages['auth.demo.title'],
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', {
          level: 2,
          name: ptBRMessages['backups.demoMaintenance.title'],
        }),
      ).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await appContainer.repositories.authorization.permissionGrants.save({
        id: asGrantId('11111111-1111-4111-8111-111111111901'),
        organizationId: DEMO_ORG_ID,
        granteeUserId: DEMO_ADMIN_USER_ID,
        permission: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
        scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
        grantedByUserId: DEMO_ADMIN_USER_ID,
        grantedByRole: ORGANIZATION_ROLES.ADMIN,
        grantedByHasSpecialAuthority: true,
        grantedAt: asIsoDateTime('2026-11-30T10:00:00.000Z'),
        status: GRANT_STATUSES.ACTIVE,
        reason: 'Smoke test demo maintenance view',
      });
      await appContainer.repositories.authorization.permissionGrants.save({
        id: asGrantId('11111111-1111-4111-8111-111111111902'),
        organizationId: DEMO_ORG_ID,
        granteeUserId: DEMO_ADMIN_USER_ID,
        permission: PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE,
        scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
        grantedByUserId: DEMO_ADMIN_USER_ID,
        grantedByRole: ORGANIZATION_ROLES.ADMIN,
        grantedByHasSpecialAuthority: true,
        grantedAt: asIsoDateTime('2026-11-30T10:00:00.000Z'),
        status: GRANT_STATUSES.ACTIVE,
        reason: 'Smoke test demo maintenance restore',
      });

      // Recarrega via re-entrada em /demo para atualizar PermissionProvider
      firstView.unmount();
      await appContainer.services.auth.enterDemoProfile({ role: 'ADMIN' });
      const demoMaintenanceRouter = createMemoryRouter(appRoutes, {
        initialEntries: ['/demo'],
      });
      const demoMaintenanceView = render(
        <App container={appContainer} router={demoMaintenanceRouter} />,
      );

      expect(
        await within(demoMaintenanceView.container).findByRole('heading', {
          level: 2,
          name: ptBRMessages['backups.demoMaintenance.title'],
        }),
      ).toBeInTheDocument();
      expect(
        within(demoMaintenanceView.container).getByRole('button', {
          name: ptBRMessages['backups.demoMaintenance.restoreAction'],
        }),
      ).toBeInTheDocument();
      expect(await axe(demoMaintenanceView.container)).toHaveNoViolations();
    },
  );

  it(
    'exibe banners acessíveis de PWA offline/online e atualização segura (Mais tarde vs Atualizar agora) com 0 violações vitest-axe',
    { timeout: 25_000 },
    async () => {
      const user = userEvent.setup();
      let capturedOptions: PwaRegisterSwOptions | undefined;
      const updateServiceWorker = vi.fn(async (_reloadPage?: boolean) => {});
      const registerSW = vi.fn<PwaRegisterSwFn>((options) => {
        capturedOptions = options;
        return updateServiceWorker;
      });

      let isOnline = true;
      const pwaController = createPwaController({
        isServiceWorkerSupported: () => true,
        isMswActive: () => false,
        isOnline: () => isOnline,
        registerSW,
      });

      const appContainer = await createIsolatedContainer();
      const router = createMemoryRouter(appRoutes, {
        initialEntries: ['/'],
      });
      const view = render(
        <App container={appContainer} router={router} pwaController={pwaController} />,
      );

      await screen.findByRole('heading', {
        level: 1,
        name: ptBRMessages['foundation.title'],
      });

      await waitFor(() => {
        expect(registerSW).toHaveBeenCalledTimes(1);
      });
      expect(capturedOptions?.immediate).toBe(false);

      // Simula perda de conectividade -> exibe banner offline role="status" aria-live="polite"
      isOnline = false;
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });

      const offlineRegion = await screen.findByRole('region', {
        name: ptBRMessages['pwa.offline.regionLabel'],
      });
      const offlineStatus = within(offlineRegion).getByRole('status');
      expect(offlineStatus).toHaveAttribute('aria-live', 'polite');
      expect(offlineStatus).toHaveTextContent(ptBRMessages['pwa.offline.description']);
      expect(await axe(view.container)).toHaveNoViolations();

      // Simula retorno online -> exibe banner de reconexão acessível
      isOnline = true;
      act(() => {
        window.dispatchEvent(new Event('online'));
      });
      const reconnectedStatus = await within(
        screen.getByRole('region', { name: ptBRMessages['pwa.offline.regionLabel'] }),
      ).findByRole('status');
      expect(reconnectedStatus).toHaveTextContent(ptBRMessages['pwa.offline.reconnectedTitle']);
      expect(await axe(view.container)).toHaveNoViolations();

      await user.click(
        screen.getByRole('button', {
          name: ptBRMessages['pwa.offline.dismissReconnectedAction'],
        }),
      );
      expect(
        screen.queryByRole('region', { name: ptBRMessages['pwa.offline.regionLabel'] }),
      ).not.toBeInTheDocument();

      // Simula nova versão disponível (needRefresh)
      act(() => {
        capturedOptions?.onNeedRefresh?.();
      });

      const updateRegion = await screen.findByRole('region', {
        name: ptBRMessages['pwa.update.regionLabel'],
      });
      const updateStatus = within(updateRegion).getByRole('status');
      expect(updateStatus).toHaveAttribute('aria-live', 'polite');
      expect(updateStatus).toHaveTextContent(ptBRMessages['pwa.update.description']);

      const applyButton = within(updateRegion).getByRole('button', {
        name: ptBRMessages['pwa.update.applyAction'],
      });
      const laterButton = within(updateRegion).getByRole('button', {
        name: ptBRMessages['pwa.update.laterAction'],
      });
      expect(applyButton).toHaveClass('min-h-[44px]');
      expect(laterButton).toHaveClass('min-h-[44px]');
      expect(await axe(view.container)).toHaveNoViolations();

      // "Mais tarde" oculta o banner sem chamar updateServiceWorker
      await user.click(laterButton);
      expect(
        screen.queryByRole('region', { name: ptBRMessages['pwa.update.regionLabel'] }),
      ).not.toBeInTheDocument();
      expect(updateServiceWorker).not.toHaveBeenCalled();

      // Novo aviso -> "Atualizar agora" aciona updateServiceWorker(true)
      act(() => {
        capturedOptions?.onNeedRefresh?.();
      });
      const reopenedUpdateRegion = await screen.findByRole('region', {
        name: ptBRMessages['pwa.update.regionLabel'],
      });
      await user.click(
        within(reopenedUpdateRegion).getByRole('button', {
          name: ptBRMessages['pwa.update.applyAction'],
        }),
      );

      await waitFor(() => {
        expect(updateServiceWorker).toHaveBeenCalledTimes(1);
        expect(updateServiceWorker).toHaveBeenCalledWith(true);
      });

      pwaController.dispose();
    },
  );
});
