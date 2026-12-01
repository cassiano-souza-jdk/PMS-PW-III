import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { App } from '@/app/App';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { GRANT_STATUSES, PERMISSION_CODES, PERMISSION_SCOPE_TYPES } from '@/modules/authorization';
import { ptBRMessages } from '@/shared/i18n';
import { ORGANIZATION_ROLES, asGrantId, asIsoDateTime } from '@/shared/kernel';
import { createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import { appRoutes } from './routes';

const TEST_NOW = asIsoDateTime('2026-07-04T12:00:00.000Z');

describe('Phase 12 — Backups, Demo Maintenance, Trash, Unified Settings, Onboarding & Help Presentation + WCAG 2.2 AA (vitest-axe)', () => {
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
        databaseName: `${PMS_DATABASE_NAME}_f12_pres_${crypto.randomUUID()}`,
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

  it('exercises /backups (create manual/auto, export JSON Blob, preview invalid & valid import, reinforced restore modal) and /demo (Cenário 17 hidden vs authorized) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    // Login as plain ADMIN -> DemoMaintenancePanel must NOT be rendered without explicit grants
    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    expect(screen.queryByText(ptBRMessages['backups.demoMaintenance.title'])).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    // Navigate via AppShell to /backups
    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.backups'] }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['backups.title'] });
    expect(await axe(container)).toHaveNoViolations();

    // Create MANUAL and AUTO_DAILY backups
    await user.type(
      screen.getByLabelText(ptBRMessages['backups.create.reasonLabel']),
      'Checkpoint UI Fase 12',
    );
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.actions.createManual'] }),
    );
    expect(
      (await screen.findAllByText(/Backup Manual criado com sucesso/i)).length,
    ).toBeGreaterThanOrEqual(1);

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.actions.createAutoDaily'] }),
    );
    expect(
      (await screen.findAllByText(/Backup Automático diário criado com sucesso/i)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();

    // Export JSON Blob and read payload
    const capturedBlobs: Blob[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) {
        capturedBlobs.push(obj);
      }
      return 'blob:backup-export-test';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    let exportedJsonText = '';
    try {
      await user.click(
        screen.getByRole('button', { name: ptBRMessages['backups.actions.exportJson'] }),
      );
      await waitFor(() => expect(capturedBlobs).toHaveLength(1));
      exportedJsonText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read exported blob'));
        reader.readAsText(capturedBlobs[0]!);
      });
      const parsedExport = JSON.parse(exportedJsonText) as Record<string, unknown>;
      expect(parsedExport.schemaVersion).toBe(2);
      expect(
        (parsedExport.collections as Record<string, unknown>).localCredentials,
      ).toBeUndefined();
      expect((parsedExport.collections as Record<string, unknown>).userSessions).toBeUndefined();
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }

    // Preview invalid import (tampered hash) -> inline error
    const importTextarea = screen.getByRole('textbox', {
      name: ptBRMessages['backups.actions.previewImport'],
    });
    const parsedForTamper = JSON.parse(exportedJsonText) as {
      integrityHash: string;
    };
    const tamperedJson = JSON.stringify({
      ...parsedForTamper,
      integrityHash: '0'.repeat(64),
    });
    await user.click(importTextarea);
    await user.paste(tamperedJson);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.actions.previewImport'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['backups.errors.INTEGRITY_HASH_MISMATCH']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Preview valid import -> SHA-256 verified badge
    await user.clear(importTextarea);
    await user.click(importTextarea);
    await user.paste(exportedJsonText);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.actions.previewImport'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['backups.preview.integrityVerifiedBadge']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Close preview and restore stored backup via reinforced ModalDialog
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.preview.clearAction'] }),
    );
    const restoreButtons = screen.getAllByRole('button', {
      name: ptBRMessages['backups.actions.restore'],
    });
    await user.click(restoreButtons[0]!);

    const restoreModal = await screen.findByRole('dialog', {
      name: ptBRMessages['backups.confirmModal.restoreTitle'],
    });
    expect(await axe(container)).toHaveNoViolations();

    const confirmBtn = within(restoreModal).getByRole('button', {
      name: ptBRMessages['backups.confirmModal.confirmAction'],
    });
    expect(confirmBtn).toBeDisabled();

    await user.click(
      within(restoreModal).getByLabelText(ptBRMessages['backups.confirmModal.checkboxLabel']),
    );
    await user.type(
      within(restoreModal).getByPlaceholderText(
        ptBRMessages['backups.confirmModal.phrasePlaceholder'],
      ),
      ptBRMessages['backups.confirmModal.expectedPhrase'],
    );
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    expect(
      (await screen.findAllByText(/Backup restaurado com sucesso/i)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();

    // Grant DEMO_MAINTENANCE_* -> /demo renders DemoMaintenancePanel and executes reset via ModalDialog
    await appContainer.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: TEST_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'UI Demo maintenance view',
    });
    await appContainer.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: TEST_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'UI Demo maintenance restore',
    });

    // Sign out and re-enter demo so PermissionProvider reloads the newly granted DEMO_MAINTENANCE_* rules
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(await screen.findByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    expect(
      await screen.findByText(ptBRMessages['backups.demoMaintenance.title']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['backups.demoMaintenance.restoreAction'] }),
    );
    const demoModal = await screen.findByRole('dialog', {
      name: ptBRMessages['backups.confirmModal.demoRestoreTitle'],
    });
    await user.click(
      within(demoModal).getByLabelText(ptBRMessages['backups.confirmModal.checkboxLabel']),
    );
    await user.type(
      within(demoModal).getByPlaceholderText(
        ptBRMessages['backups.confirmModal.phrasePlaceholder'],
      ),
      ptBRMessages['backups.confirmModal.expectedPhrase'],
    );
    await user.click(
      within(demoModal).getByRole('button', {
        name: ptBRMessages['backups.confirmModal.confirmAction'],
      }),
    );

    expect(
      await screen.findByText(ptBRMessages['backups.demoMaintenance.restoreSuccess']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  }, 45000);

  it('exercises /trash across ADMIN (filters, orphan parent error, valid restore, reinforced purge modal), MANAGER (managed scope, no purge), and MEMBER (Default Deny vs reactive /settings unlock) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, appContainer, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // Seed: orphan task (inside deleted project), restorable task, and purgeable standalone team
    const orphanProject = await appContainer.services.projects.createProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Projeto Pai Lixeira' },
    );
    const orphanTask = await appContainer.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      orphanProject.id,
      { title: 'Tarefa Órfã Lixeira' },
    );
    await appContainer.services.tasks.deleteTask(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, orphanTask.id);
    await appContainer.services.projects.deleteProject(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      orphanProject.id,
    );

    const restorableTask = await appContainer.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Tarefa Restaurável Lixeira' },
    );
    await appContainer.services.tasks.deleteTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      restorableTask.id,
    );

    const purgeableTeam = await appContainer.services.teams.createTeam(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { name: 'Equipe Purgável Lixeira' },
    );
    await appContainer.services.teams.deleteTeam(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, purgeableTeam.id);

    // 1. ADMIN opens /trash
    const primaryNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.trash'] }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['trash.title'] });
    expect(await screen.findByText(ptBRMessages['trash.scope.ORGANIZATION'])).toBeInTheDocument();
    expect(await screen.findByText('Tarefa Órfã Lixeira')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Attempt to restore orphan task -> inline parent deleted error
    const orphanCard = screen.getByText('Tarefa Órfã Lixeira').closest('li')!;
    await user.click(
      within(orphanCard).getByRole('button', { name: ptBRMessages['trash.actions.restore'] }),
    );
    expect(
      await within(orphanCard).findByText(ptBRMessages['trash.restore.errors.PARENT_DELETED']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Restore valid task
    const restorableCard = screen.getByText('Tarefa Restaurável Lixeira').closest('li')!;
    await user.click(
      within(restorableCard).getByRole('button', { name: ptBRMessages['trash.actions.restore'] }),
    );
    expect(
      (await screen.findAllByText(/Item "Tarefa Restaurável Lixeira" restaurado/i)).length,
    ).toBeGreaterThanOrEqual(1);

    // Filter by TEAM and purge purgeableTeam via reinforced ModalDialog
    await user.selectOptions(
      screen.getByLabelText(ptBRMessages['trash.filters.entityTypeLabel']),
      'TEAM',
    );
    expect(await screen.findByText('Equipe Purgável Lixeira')).toBeInTheDocument();
    const teamCard = screen.getByText('Equipe Purgável Lixeira').closest('li')!;
    await user.click(
      within(teamCard).getByRole('button', { name: ptBRMessages['trash.actions.purge'] }),
    );

    const purgeModal = await screen.findByRole('dialog', {
      name: ptBRMessages['trash.purgeModal.title'],
    });
    expect(await axe(container)).toHaveNoViolations();
    const confirmPurgeBtn = within(purgeModal).getByRole('button', {
      name: ptBRMessages['trash.purgeModal.confirmAction'],
    });
    expect(confirmPurgeBtn).toBeDisabled();
    await user.click(
      within(purgeModal).getByLabelText(ptBRMessages['trash.purgeModal.checkboxLabel']),
    );
    expect(confirmPurgeBtn).toBeDisabled();
    await user.type(
      within(purgeModal).getByPlaceholderText(ptBRMessages['trash.purgeModal.phrasePlaceholder']),
      ptBRMessages['trash.purgeModal.phraseExpected'],
    );
    expect(confirmPurgeBtn).toBeEnabled();
    await user.click(confirmPurgeBtn);
    expect(
      (await screen.findAllByText(/Item "Equipe Purgável Lixeira" excluído definitivamente/i))
        .length,
    ).toBeGreaterThanOrEqual(1);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['trash.filters.clearAction'] }),
    );

    // 2. ADMIN enables allowMemberTrashAccess in /settings (UnifiedOrganizationSettingsPanel)
    await user.click(within(primaryNav).getByRole('link', { name: ptBRMessages['nav.settings'] }));
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: ptBRMessages['settings.unified.title'],
      }),
    ).toBeInTheDocument();

    const memberTrashCheckbox = await screen.findByLabelText(
      ptBRMessages['settings.defaults.allowMemberTrashAccessLabel'],
    );
    expect(await axe(container)).toHaveNoViolations();
    expect(memberTrashCheckbox).not.toBeChecked();
    await user.click(memberTrashCheckbox);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['settings.unified.saveAction'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['settings.unified.saveSuccess']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // 3. Switch to MANAGER -> /trash shows MANAGED_PROJECTS scope and NO purge button
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(await screen.findByRole('button', { name: 'Entrar como Gestor' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    const managerNav = screen.getByRole('navigation', { name: ptBRMessages['nav.primaryLabel'] });
    await user.click(
      await within(managerNav).findByRole('link', { name: ptBRMessages['nav.trash'] }),
    );
    expect(
      await screen.findByText(ptBRMessages['trash.scope.MANAGED_PROJECTS']),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ptBRMessages['trash.actions.purge'] })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    // 4. Switch to MEMBER -> with allowMemberTrashAccess: true, /trash link IS visible; disable it -> /trash shows restricted
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(await screen.findByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    const memberNavWithTrash = screen.getByRole('navigation', {
      name: ptBRMessages['nav.primaryLabel'],
    });
    const memberTrashLink = await within(memberNavWithTrash).findByRole('link', {
      name: ptBRMessages['nav.trash'],
    });
    expect(memberTrashLink).toBeInTheDocument();
    await user.click(memberTrashLink);
    expect(await screen.findByText(ptBRMessages['trash.scope.MEMBER_LIMITED'])).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Revert allowMemberTrashAccess back to false (Default Deny) -> MEMBER direct navigation shows restricted
    await appContainer.services.settings.updateOrganizationSettings(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { pendingPermissionDefaults: { allowMemberTrashAccess: false } },
    );
    await user.click(screen.getByRole('button', { name: 'Sair' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.login.title'] });
    await router.navigate('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });
    await user.click(await screen.findByRole('button', { name: 'Entrar como Membro' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    const memberNavDefaultDeny = screen.getByRole('navigation', {
      name: ptBRMessages['nav.primaryLabel'],
    });
    await waitFor(() =>
      expect(
        within(memberNavDefaultDeny).queryByRole('link', { name: ptBRMessages['nav.trash'] }),
      ).toBeNull(),
    );
    expect(
      within(memberNavDefaultDeny).queryByRole('link', { name: ptBRMessages['nav.backups'] }),
    ).toBeNull();

    await router.navigate('/trash');
    expect(await screen.findByText(ptBRMessages['trash.noPermission'])).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  }, 45000);

  it('exercises /onboarding (complete mandatory, mandatory has no skip button, skip optional, dismiss/reopen synced with AppShell banner) and /help (search, type tabs, category, accordion expand, contextual tips) with 0 axe violations', async () => {
    const user = userEvent.setup();
    const { container, router } = await renderIsolatedApp('/demo');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['auth.demo.title'] });

    await user.click(screen.getByRole('button', { name: 'Entrar como Administrador' }));
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['organizations.title'] });

    // AppShell displays Onboarding contextual banner initially
    const onboardingBanner = await screen.findByRole('region', {
      name: ptBRMessages['onboardingBanner.regionLabel'],
    });
    expect(onboardingBanner).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Navigate via banner to /onboarding
    await user.click(
      within(onboardingBanner).getByRole('link', {
        name: ptBRMessages['onboardingBanner.openAction'],
      }),
    );
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['onboarding.title'] });
    expect(await axe(container)).toHaveNoViolations();

    // Mandatory step ("Revisar configurações e políticas da organização") does NOT offer Skip button
    const mandatoryItem = (
      await screen.findByText(ptBRMessages['onboarding.steps.adminReviewSettings.title'])
    ).closest('li')!;
    expect(
      within(mandatoryItem).queryByRole('button', {
        name: ptBRMessages['onboarding.actions.skip'],
      }),
    ).toBeNull();
    await user.click(
      within(mandatoryItem).getByRole('button', {
        name: ptBRMessages['onboarding.actions.complete'],
      }),
    );
    expect(
      (await screen.findAllByText(ptBRMessages['onboarding.feedback.stepCompleted'])).length,
    ).toBeGreaterThanOrEqual(1);

    // Optional step ("Criar primeiro backup de segurança") allows Skip
    const optionalItem = screen
      .getByText(ptBRMessages['onboarding.steps.adminFirstBackup.title'])
      .closest('li')!;
    await user.click(
      within(optionalItem).getByRole('button', { name: ptBRMessages['onboarding.actions.skip'] }),
    );
    expect(
      (await screen.findAllByText(ptBRMessages['onboarding.feedback.stepSkipped'])).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await axe(container)).toHaveNoViolations();

    // Dismiss onboarding -> banner disappears from AppShell
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['onboarding.actions.dismiss'] }),
    );
    expect(
      (await screen.findAllByText(ptBRMessages['onboarding.feedback.dismissed'])).length,
    ).toBeGreaterThanOrEqual(1);
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: ptBRMessages['onboardingBanner.regionLabel'] }),
      ).toBeNull(),
    );

    // Reopen onboarding -> banner returns in AppShell
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['onboarding.actions.reopen'] }),
    );
    expect(
      (await screen.findAllByText(ptBRMessages['onboarding.feedback.reopened'])).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      await screen.findByRole('region', { name: ptBRMessages['onboardingBanner.regionLabel'] }),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Navigate to /help?from=/backups -> contextual tip + search + type buttons + accordion
    await router.navigate('/help?from=/backups');
    await screen.findByRole('heading', { level: 1, name: ptBRMessages['help.title'] });
    expect(
      await screen.findByText(ptBRMessages['help.tips.backupsSafety.title']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Filter by FAQ type
    await user.click(screen.getByRole('button', { name: ptBRMessages['help.types.FAQ'] }));
    const faqTrigger = await screen.findByRole('button', {
      name: new RegExp(ptBRMessages['help.entries.backupsExportImportFaq.title']),
      expanded: false,
    });
    expect(faqTrigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(faqTrigger);
    expect(faqTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText(ptBRMessages['help.entries.backupsExportImportFaq.content']),
    ).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Search query filtering + clear filters
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['help.filters.allTypesOption'] }),
    );
    await user.type(screen.getByLabelText(ptBRMessages['help.search.label']), 'kanban');
    expect(
      await screen.findByText(ptBRMessages['help.entries.projectsKanbanWip.title']),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['help.filters.clearAction'] }),
    );
    expect(await axe(container)).toHaveNoViolations();
  }, 45000);
});
