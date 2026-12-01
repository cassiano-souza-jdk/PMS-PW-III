import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { App } from '@/app/App';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_ORG_ID,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import {
  createPwaController,
  type PwaController,
  type PwaRegisterSwFn,
  type PwaRegisterSwOptions,
} from '@/app/pwa/pwa-controller';
import { appRoutes } from '@/app/router/routes';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import {
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  type MonitoringServiceWorkerStatus,
} from '@/modules/monitoring';
import { ensureMonitoringDatabaseOpen } from '@/modules/monitoring/infrastructure/persistence/monitoring-database';
import { ptBRMessages } from '@/shared/i18n';
import { asIsoDateTime } from '@/shared/kernel';
import { REDACTED_VALUE, createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';

describe('Phase 13 — PWA Safe Update, Offline/Reconnection, MSW Bypass, /monitoring, DN-08 #1 & WCAG 2.2 AA', () => {
  let activeContainer: AppCompositionContainer | null = null;
  let activePwaController: PwaController | null = null;

  async function cleanupActiveResources(): Promise<void> {
    if (activePwaController !== null) {
      activePwaController.dispose();
      activePwaController = null;
    }

    if (activeContainer !== null) {
      if (activeContainer.monitoringDb.isOpen()) {
        activeContainer.monitoringDb.close();
      }
      await activeContainer.monitoringDb.delete();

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
    await cleanupActiveResources();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  async function renderIsolatedPhase13App(
    initialPath: string,
    options: {
      readonly pwaController?: PwaController;
      readonly isMswActive?: () => boolean;
      readonly getServiceWorkerStatus?: () => MonitoringServiceWorkerStatus;
    } = {},
  ) {
    const idbFactory = new IDBFactory();
    const sink = createMemoryLogSink();
    const logger = createLogger({ minLevel: 'warn', sink });
    const container = createAppContainer({
      logger,
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      ...(options.isMswActive !== undefined ? { isMswActive: options.isMswActive } : {}),
      ...(options.getServiceWorkerStatus !== undefined
        ? { getServiceWorkerStatus: options.getServiceWorkerStatus }
        : {}),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_f13_pres_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      },
      monitoringDbOptions: {
        databaseName: `${MONITORING_DATABASE_NAME}_f13_pres_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      },
    });
    await ensureDatabaseOpen(container.db);
    await ensureMonitoringDatabaseOpen(container.monitoringDb);
    activeContainer = container;

    const pwaController =
      options.pwaController ??
      createPwaController({
        isServiceWorkerSupported: () => true,
        isMswActive: () => false,
        isTestEnvironment: true,
      });
    activePwaController = pwaController;

    const router = createMemoryRouter(appRoutes, {
      initialEntries: [initialPath],
    });

    const view = render(
      <App container={container} router={router} pwaController={pwaController} />,
    );

    return {
      ...view,
      appContainer: container,
      pwaController,
      router,
    };
  }

  it('supports PWA safe update (Mais tarde preserves draft, Atualizar agora calls applyUpdate), offline/reconnected aria-live banners, 44px AppShell targets, and lazy GlobalSearchModal with 0 axe violations', async () => {
    const user = userEvent.setup();
    let isOnline = true;
    let capturedRegisterOptions: PwaRegisterSwOptions | undefined;
    const updateServiceWorkerMock = vi.fn(async (_reloadPage?: boolean) => undefined);
    const registerSwMock = vi.fn<PwaRegisterSwFn>((swOptions) => {
      capturedRegisterOptions = swOptions;
      return updateServiceWorkerMock;
    });

    const pwaController = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: () => false,
      isOnline: () => isOnline,
      registerSW: registerSwMock,
    });

    const { container } = await renderIsolatedPhase13App('/demo', { pwaController });
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // WCAG 2.2 AA: AppShell interactive controls must expose min-h-[44px] touch target
    expect(screen.getByRole('button', { name: ptBRMessages['nav.logout'] })).toHaveClass(
      'min-h-[44px]',
    );
    for (const themeLabel of [
      ptBRMessages['theme.light'],
      ptBRMessages['theme.dark'],
      ptBRMessages['theme.system'],
    ]) {
      expect(screen.getByRole('button', { name: themeLabel })).toHaveClass('min-h-[44px]');
    }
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

    // Open /projects and type a draft into create project form
    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.projects'] }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['projects.title'] });

    const projectNameInput = await screen.findByRole('textbox', {
      name: new RegExp(ptBRMessages['projects.create.nameLabel'], 'i'),
    });
    await user.type(projectNameInput, 'Projeto Rascunho PWA');
    expect(projectNameInput).toHaveValue('Projeto Rascunho PWA');

    // Activate needRefresh while user is editing draft
    expect(registerSwMock).toHaveBeenCalledTimes(1);
    expect(capturedRegisterOptions?.immediate).toBe(false);
    act(() => {
      capturedRegisterOptions?.onNeedRefresh?.();
    });

    const updateRegion = await screen.findByRole('region', {
      name: ptBRMessages['pwa.update.regionLabel'],
    });
    const updateStatus = within(updateRegion).getByRole('status');
    expect(updateStatus).toHaveAttribute('aria-live', 'polite');
    expect(within(updateRegion).getByText(ptBRMessages['pwa.update.title'])).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Clicking "Mais tarde" dismisses update banner WITHOUT calling updateServiceWorker or discarding draft
    await user.click(
      within(updateRegion).getByRole('button', { name: ptBRMessages['pwa.update.laterAction'] }),
    );
    expect(
      screen.queryByRole('region', { name: ptBRMessages['pwa.update.regionLabel'] }),
    ).toBeNull();
    expect(updateServiceWorkerMock).not.toHaveBeenCalled();
    expect(projectNameInput).toHaveValue('Projeto Rascunho PWA');

    // Simulate offline -> online transitions and assert role="status" aria-live="polite" banners
    act(() => {
      isOnline = false;
      window.dispatchEvent(new Event('offline'));
    });
    const offlineRegion = await screen.findByRole('region', {
      name: ptBRMessages['pwa.offline.regionLabel'],
    });
    const offlineStatus = within(offlineRegion).getByRole('status');
    expect(offlineStatus).toHaveAttribute('aria-live', 'polite');
    expect(within(offlineRegion).getByText(ptBRMessages['pwa.offline.title'])).toBeInTheDocument();
    expect(projectNameInput).toHaveValue('Projeto Rascunho PWA');
    expect(await axe(container)).toHaveNoViolations();

    act(() => {
      isOnline = true;
      window.dispatchEvent(new Event('online'));
    });
    const reconnectedRegion = await screen.findByRole('region', {
      name: ptBRMessages['pwa.offline.regionLabel'],
    });
    const reconnectedStatus = within(reconnectedRegion).getByRole('status');
    expect(reconnectedStatus).toHaveAttribute('aria-live', 'polite');
    expect(
      within(reconnectedRegion).getByText(ptBRMessages['pwa.offline.reconnectedTitle']),
    ).toBeInTheDocument();
    await user.click(
      within(reconnectedRegion).getByRole('button', {
        name: ptBRMessages['pwa.offline.dismissReconnectedAction'],
      }),
    );
    expect(
      screen.queryByRole('region', { name: ptBRMessages['pwa.offline.regionLabel'] }),
    ).toBeNull();

    // Re-trigger needRefresh and explicitly confirm "Atualizar agora" -> invokes applyUpdate()
    act(() => {
      capturedRegisterOptions?.onNeedRefresh?.();
    });
    const updateRegionRetry = await screen.findByRole('region', {
      name: ptBRMessages['pwa.update.regionLabel'],
    });
    await user.click(
      within(updateRegionRetry).getByRole('button', {
        name: ptBRMessages['pwa.update.applyAction'],
      }),
    );
    await waitFor(() => expect(updateServiceWorkerMock).toHaveBeenCalledWith(true));

    // Lazy GlobalSearchModal: absent until requested via Ctrl+K or button
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('{Control>}k{/Control}');
    const searchDialogByShortcut = await screen.findByRole('dialog', {
      name: ptBRMessages['search.modal.title'],
    });
    expect(searchDialogByShortcut).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Also verify opening via AppShell trigger button
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['search.trigger.ariaLabel'] }),
    );
    expect(
      await screen.findByRole('dialog', { name: ptBRMessages['search.modal.title'] }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }, 45000);

  it('enforces MSW bypass (BYPASSED_MSW) and exercises /monitoring as ADMIN (diagnostics, filters, accessible purge modal, redacted JSON export) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const registerSwMock = vi.fn<PwaRegisterSwFn>();
    const pwaController = createPwaController({
      isServiceWorkerSupported: () => true,
      isMswActive: async () => true,
      registerSW: registerSwMock,
    });

    const { container, appContainer } = await renderIsolatedPhase13App('/demo', {
      pwaController,
      isMswActive: () => true,
      getServiceWorkerStatus: () => 'BYPASSED_MSW',
    });
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    await waitFor(() => expect(pwaController.getState().swStatus).toBe('BYPASSED_MSW'));
    expect(registerSwMock).not.toHaveBeenCalled();

    // Seed technical logs with sensitive keys + global scope + expired entry
    await appContainer.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      message: 'Falha crítica ao gravar snapshot local',
      routePath: '/backups',
      context: {
        password: 'ui-plain-password',
        token: 'ui-plain-token',
        cookie: 'ui-plain-cookie',
        authorization: 'Bearer ui-plain-jwt',
      },
    });
    await appContainer.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Latência elevada na rede simulada',
      routePath: '/projects',
    });
    await appContainer.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Log expirado antigo',
      occurredAt: asIsoDateTime('2025-01-01T10:00:00.000Z'),
    });
    await appContainer.services.monitoring.recordTechnicalLog({
      organizationId: null,
      level: TECHNICAL_LOG_LEVELS.INFO,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Registro pré-login BYPASSED_MSW',
    });

    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(
      within(primaryNav).getByRole('link', { name: ptBRMessages['nav.monitoring'] }),
    );
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['monitoring.title'] });

    // Diagnostics summary verification
    expect(await screen.findByText(MONITORING_DATABASE_NAME)).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();
    expect(
      screen.getByText(ptBRMessages['monitoring.diagnostics.onlineValue']),
    ).toBeInTheDocument();
    expect(
      screen.getByText(ptBRMessages['monitoring.diagnostics.swStatuses.BYPASSED_MSW']),
    ).toBeInTheDocument();
    expect(
      screen.getByText(ptBRMessages['monitoring.diagnostics.storageUsageLabel']),
    ).toBeInTheDocument();
    expect(await screen.findByText('Falha crítica ao gravar snapshot local')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Filter by ERROR level and verify WARN entry is filtered out
    await user.selectOptions(
      screen.getByLabelText(ptBRMessages['monitoring.filters.levelLabel']),
      TECHNICAL_LOG_LEVELS.ERROR,
    );
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.applyAction'] }),
    );
    await waitFor(() => expect(screen.queryByText('Latência elevada na rede simulada')).toBeNull());
    expect(screen.getByText('Falha crítica ao gravar snapshot local')).toBeInTheDocument();

    // Clear filters, wait for reload to complete, then enable includeGlobalScope -> __GLOBAL__ badge appears
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.clearAction'] }),
    );
    expect(await screen.findByText('Latência elevada na rede simulada')).toBeInTheDocument();
    const includeGlobalCheckbox = screen.getByLabelText(
      ptBRMessages['monitoring.filters.includeGlobalScopeLabel'],
    );
    await waitFor(() => expect(includeGlobalCheckbox).toBeEnabled());
    await user.click(includeGlobalCheckbox);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.applyAction'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['monitoring.table.globalScopeBadge']),
    ).toBeInTheDocument();

    // Accessible purge modal flow
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.actions.purgeExpired'] }),
    );
    const purgeModal = await screen.findByRole('dialog', {
      name: ptBRMessages['monitoring.purgeModal.title'],
    });
    expect(await axe(container)).toHaveNoViolations();
    await user.click(
      within(purgeModal).getByRole('button', {
        name: ptBRMessages['monitoring.purgeModal.confirmAction'],
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: ptBRMessages['monitoring.purgeModal.title'] }),
      ).toBeNull(),
    );
    await waitFor(() => expect(screen.queryByText('Log expirado antigo')).toBeNull());

    // Export JSON Blob and verify redaction
    const capturedBlobs: Blob[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) {
        capturedBlobs.push(obj);
      }
      return 'blob:monitoring-export-test';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    try {
      await user.click(
        screen.getByRole('button', { name: ptBRMessages['monitoring.actions.exportJson'] }),
      );
      await waitFor(() => expect(capturedBlobs).toHaveLength(1));

      const exportedText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read export blob'));
        reader.readAsText(capturedBlobs[0]!);
      });

      expect(exportedText).not.toContain('ui-plain-password');
      expect(exportedText).not.toContain('ui-plain-token');
      expect(exportedText).not.toContain('ui-plain-cookie');
      expect(exportedText).not.toContain('ui-plain-jwt');

      const parsedExport = JSON.parse(exportedText) as {
        readonly formatVersion: string;
        readonly logs: ReadonlyArray<{ readonly context?: Readonly<Record<string, unknown>> }>;
      };
      expect(parsedExport.formatVersion).toBe(MONITORING_EXPORT_FORMAT_VERSION);
      const errorExported = parsedExport.logs.find((item) => item.context?.password !== undefined);
      expect(errorExported?.context).toEqual({
        password: REDACTED_VALUE,
        token: REDACTED_VALUE,
        cookie: REDACTED_VALUE,
        authorization: REDACTED_VALUE,
      });
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  }, 45000);

  it('blocks /monitoring UI for MANAGER and MEMBER without leaking diagnostics or logs, and passes vitest-axe', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedPhase13App('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    await appContainer.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Segredo administrativo interno',
    });

    // 1. MANAGER
    await user.click(screen.getByRole('button', { name: 'Entrar como Gestor' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });
    const managerNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    expect(
      within(managerNav).queryByRole('link', { name: ptBRMessages['nav.monitoring'] }),
    ).toBeNull();

    await router.navigate('/monitoring');
    expect(await screen.findByText(ptBRMessages['monitoring.noPermission'])).toBeInTheDocument();
    expect(screen.queryByText(MONITORING_DATABASE_NAME)).toBeNull();
    expect(screen.queryByText('Segredo administrativo interno')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    // 2. MEMBER
    await user.click(screen.getByRole('button', { name: ptBRMessages['nav.logout'] }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    const memberNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    expect(
      within(memberNav).queryByRole('link', { name: ptBRMessages['nav.monitoring'] }),
    ).toBeNull();

    await router.navigate('/monitoring');
    expect(await screen.findByText(ptBRMessages['monitoring.noPermission'])).toBeInTheDocument();
    expect(screen.queryByText(MONITORING_DATABASE_NAME)).toBeNull();
    expect(screen.queryByText('Segredo administrativo interno')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  }, 45000);

  it('DN-08 #1 parity: TrashManagementPanel on /trash requires typed confirmation phrase EXCLUIR and blocks submission on mismatch', async () => {
    const user = userEvent.setup();
    const { container, appContainer } = await renderIsolatedPhase13App('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // Seed a soft-deleted team via service
    const activeTeam = await appContainer.services.teams.createTeam(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Equipe DN08 Lixeira' },
    );
    await appContainer.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, activeTeam.id);

    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.trash'] }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['trash.title'] });

    const teamCard = (await screen.findByText('Equipe DN08 Lixeira')).closest('li')!;
    await user.click(
      within(teamCard).getByRole('button', { name: ptBRMessages['trash.actions.purge'] }),
    );

    const purgeDialog = await screen.findByRole('dialog', {
      name: ptBRMessages['trash.purgeModal.title'],
    });
    const confirmBtn = within(purgeDialog).getByRole('button', {
      name: ptBRMessages['trash.purgeModal.confirmAction'],
    });
    expect(confirmBtn).toBeDisabled();

    await user.click(
      within(purgeDialog).getByLabelText(ptBRMessages['trash.purgeModal.checkboxLabel']),
    );
    expect(confirmBtn).toBeDisabled();

    const phraseInput = within(purgeDialog).getByPlaceholderText(
      ptBRMessages['trash.purgeModal.phrasePlaceholder'],
    );
    await user.type(phraseInput, 'ERRADO');
    expect(
      within(purgeDialog).getByText('A frase digitada não corresponde a "EXCLUIR".'),
    ).toBeInTheDocument();
    expect(confirmBtn).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();

    await user.clear(phraseInput);
    await user.type(phraseInput, ptBRMessages['trash.purgeModal.phraseExpected']);
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    expect(
      (await screen.findAllByText(/Item "Equipe DN08 Lixeira" excluído definitivamente/i)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();
  }, 45000);
});
