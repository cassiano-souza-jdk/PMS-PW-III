import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MONITORING_DATABASE_NAME,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  asTechnicalLogId,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringFilterFormState,
  type MonitoringPaginatedLogsResult,
} from '@/modules/monitoring';
import {
  TRASH_ENTITY_TYPES,
  TRASH_VIEW_SCOPES,
  type TrashItemSummary,
  type TrashScopeBannerState,
} from '@/modules/trash';
import { TrashManagementPanel } from '@/modules/trash/presentation';
import { DEFAULT_LOCALE, ptBRMessages } from '@/shared/i18n';
import {
  ORGANIZATION_ROLES,
  asCorrelationId,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
} from '@/shared/kernel';
import { MonitoringDiagnosticsPanel } from './monitoring-diagnostics-panel';

const TEST_ORG_ID = asOrganizationId('11111111-1111-4111-8111-111111111111');

function createSnapshot(
  overrides: Partial<MonitoringDiagnosticsSnapshot> = {},
): MonitoringDiagnosticsSnapshot {
  return {
    appVersion: '0.1.0',
    environment: 'test',
    databaseName: MONITORING_DATABASE_NAME,
    schemaVersion: 2,
    isOnline: true,
    pwaSupported: true,
    serviceWorkerStatus: 'REGISTERED',
    mswActive: false,
    persistenceMode: 'INDEXEDDB',
    storageEstimate: {
      usageBytes: 2048,
      quotaBytes: 10 * 1024 * 1024,
    },
    totalLogsInScope: 2,
    globalLogsCount: 1,
    retentionDays: 30,
    maxRecords: 2000,
    capturedAt: asIsoDateTime('2026-12-01T12:00:00.000Z'),
    ...overrides,
  };
}

function createPaginatedLogs(): MonitoringPaginatedLogsResult {
  return {
    items: [
      {
        id: asTechnicalLogId('22222222-2222-4222-8222-222222222221'),
        organizationScopeKey: TEST_ORG_ID,
        organizationId: TEST_ORG_ID,
        level: TECHNICAL_LOG_LEVELS.ERROR,
        source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
        message: 'Falha controlada de persistência',
        occurredAt: asIsoDateTime('2026-12-01T11:55:00.000Z'),
        expiresAt: asIsoDateTime('2026-12-31T11:55:00.000Z'),
        routePath: '/projects',
        correlationId: asCorrelationId('33333333-3333-4333-8333-333333333331'),
      },
      {
        id: asTechnicalLogId('22222222-2222-4222-8222-222222222222'),
        organizationScopeKey: GLOBAL_MONITORING_SCOPE_KEY,
        level: TECHNICAL_LOG_LEVELS.WARN,
        source: TECHNICAL_LOG_SOURCES.PWA,
        message: 'Aviso pré-login global',
        occurredAt: asIsoDateTime('2026-12-01T11:50:00.000Z'),
        expiresAt: asIsoDateTime('2026-12-31T11:50:00.000Z'),
      },
    ],
    page: 1,
    pageSize: 20,
    total: 2,
    totalPages: 1,
  };
}

describe('MonitoringDiagnosticsPanel & TrashManagementPanel (F13-T04)', () => {
  it('denies access fail-closed without leaking diagnostics or logs when canManageMonitoring is false', async () => {
    const { container } = render(
      <IntlProvider locale={DEFAULT_LOCALE} messages={ptBRMessages}>
        <MonitoringDiagnosticsPanel
          organizationName="Organização Demo"
          canManageMonitoring={false}
          diagnostics={createSnapshot()}
          filters={{ includeGlobalScope: false }}
          paginatedLogs={createPaginatedLogs()}
          page={1}
          isLoading={false}
          isRefreshingDiagnostics={false}
          isExporting={false}
          isPurging={false}
          feedback={null}
          announcement=""
          onRefreshDiagnostics={vi.fn(async () => undefined)}
          onApplyFilters={vi.fn()}
          onClearFilters={vi.fn()}
          onChangePage={vi.fn()}
          onExportDiagnostics={vi.fn(async () => undefined)}
          onPurgeLogs={vi.fn(async () => true)}
        />
      </IntlProvider>,
    );

    expect(screen.getByText(ptBRMessages['monitoring.noPermission'])).toBeInTheDocument();
    expect(screen.queryByText(MONITORING_DATABASE_NAME)).toBeNull();
    expect(screen.queryByText('Falha controlada de persistência')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders diagnostics summary, MEMORY_FALLBACK degradation, filters, logs table, export and purge modal with 0 axe violations', async () => {
    const user = userEvent.setup();
    const onRefreshDiagnostics = vi.fn(async () => undefined);
    const onApplyFilters = vi.fn();
    const onClearFilters = vi.fn();
    const onExportDiagnostics = vi.fn(async () => undefined);
    const onPurgeLogs = vi.fn(async () => true);

    const { container } = render(
      <IntlProvider locale={DEFAULT_LOCALE} messages={ptBRMessages}>
        <MonitoringDiagnosticsPanel
          organizationName="Organização Demo"
          canManageMonitoring
          diagnostics={createSnapshot({ persistenceMode: 'MEMORY_FALLBACK', isOnline: false })}
          filters={{ includeGlobalScope: true }}
          paginatedLogs={createPaginatedLogs()}
          page={1}
          isLoading={false}
          isRefreshingDiagnostics={false}
          isExporting={false}
          isPurging={false}
          feedback={null}
          announcement=""
          onRefreshDiagnostics={onRefreshDiagnostics}
          onApplyFilters={onApplyFilters}
          onClearFilters={onClearFilters}
          onChangePage={vi.fn()}
          onExportDiagnostics={onExportDiagnostics}
          onPurgeLogs={onPurgeLogs}
        />
      </IntlProvider>,
    );

    expect(
      screen.getAllByText(ptBRMessages['monitoring.diagnostics.persistenceModes.MEMORY_FALLBACK'])
        .length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(MONITORING_DATABASE_NAME)).toBeInTheDocument();
    expect(screen.getByText('2.0 KB de 10.00 MB')).toBeInTheDocument();
    expect(screen.getByText(ptBRMessages['monitoring.table.caption'])).toBeInTheDocument();
    expect(screen.getByText('Falha controlada de persistência')).toBeInTheDocument();
    expect(screen.getByText(ptBRMessages['monitoring.table.globalScopeBadge'])).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.diagnostics.refreshAction'] }),
    );
    expect(onRefreshDiagnostics).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.actions.exportJson'] }),
    );
    expect(onExportDiagnostics).toHaveBeenCalledTimes(1);

    // Invalid date range validation
    await user.type(
      screen.getByLabelText(ptBRMessages['monitoring.filters.startDateLabel']),
      '2026-12-10',
    );
    await user.type(
      screen.getByLabelText(ptBRMessages['monitoring.filters.endDateLabel']),
      '2026-12-01',
    );
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.applyAction'] }),
    );
    expect(
      screen.getByText(ptBRMessages['monitoring.filters.invalidDateRange']),
    ).toBeInTheDocument();
    expect(onApplyFilters).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.clearAction'] }),
    );
    expect(onClearFilters).toHaveBeenCalledTimes(1);

    // Purge modal flow (accessible ModalDialog, no native confirm)
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.actions.purgeExpired'] }),
    );
    const purgeDialog = await screen.findByRole('dialog', {
      name: ptBRMessages['monitoring.purgeModal.title'],
    });
    expect(await axe(container)).toHaveNoViolations();

    await user.click(
      within(purgeDialog).getByLabelText(
        ptBRMessages['monitoring.purgeModal.purgeOrganizationScopeLabel'],
      ),
    );
    await user.click(
      within(purgeDialog).getByLabelText(
        ptBRMessages['monitoring.purgeModal.includeGlobalScopeLabel'],
      ),
    );
    await user.click(
      within(purgeDialog).getByRole('button', {
        name: ptBRMessages['monitoring.purgeModal.confirmAction'],
      }),
    );

    expect(onPurgeLogs).toHaveBeenCalledWith({
      purgeOrganizationScope: true,
      includeGlobalScope: true,
    });
  });

  it('requires typed confirmation phrase EXCLUIR in TrashManagementPanel when requiresReinforcedConfirmation is true (DN-08)', async () => {
    const user = userEvent.setup();
    const onPurgeItem = vi.fn(async () => true);

    const item: TrashItemSummary = {
      entityType: TRASH_ENTITY_TYPES.TEAM,
      entityId: asEntityId('44444444-4444-4444-8444-444444444444'),
      organizationId: TEST_ORG_ID,
      title: 'Equipe Obsoleta',
      deletedAt: asIsoDateTime('2026-12-01T10:00:00.000Z'),
    };
    const scopeBanner: TrashScopeBannerState = {
      scope: TRASH_VIEW_SCOPES.ORGANIZATION,
      actorRole: ORGANIZATION_ROLES.ADMIN,
      allowMemberTrashAccess: false,
      managedProjectCount: 0,
      retentionDays: 30,
    };

    const { container } = render(
      <IntlProvider locale={DEFAULT_LOCALE} messages={ptBRMessages}>
        <TrashManagementPanel
          organizationName="Organização Demo"
          scopeBanner={scopeBanner}
          items={[item]}
          projectOptions={[]}
          filters={{ searchText: '' }}
          canAttemptRestoreByKey={{ [`${item.entityType}:${item.entityId}`]: true }}
          canAttemptPurgeByKey={{ [`${item.entityType}:${item.entityId}`]: true }}
          itemErrorByKey={{}}
          requiresReinforcedConfirmation
          isLoading={false}
          busyItemKey={null}
          busyAction={null}
          feedback={null}
          announcement=""
          onChangeFilters={vi.fn()}
          onClearFilters={vi.fn()}
          onRestoreItem={vi.fn(async () => undefined)}
          onPurgeItem={onPurgeItem}
        />
      </IntlProvider>,
    );

    await user.click(screen.getByRole('button', { name: ptBRMessages['trash.actions.purge'] }));
    const dialog = await screen.findByRole('dialog', {
      name: ptBRMessages['trash.purgeModal.title'],
    });
    const confirmButton = within(dialog).getByRole('button', {
      name: ptBRMessages['trash.purgeModal.confirmAction'],
    });
    expect(confirmButton).toBeDisabled();

    await user.click(within(dialog).getByLabelText(ptBRMessages['trash.purgeModal.checkboxLabel']));
    expect(confirmButton).toBeDisabled();

    const phraseInput = within(dialog).getByPlaceholderText(
      ptBRMessages['trash.purgeModal.phrasePlaceholder'],
    );
    await user.type(phraseInput, 'ERRADO');
    expect(
      within(dialog).getByText('A frase digitada não corresponde a "EXCLUIR".'),
    ).toBeInTheDocument();
    expect(confirmButton).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();

    await user.clear(phraseInput);
    await user.type(phraseInput, ptBRMessages['trash.purgeModal.phraseExpected']);
    expect(confirmButton).toBeEnabled();
    await user.click(confirmButton);

    expect(onPurgeItem).toHaveBeenCalledWith({
      item,
      confirmedExplicitly: true,
    });
  });

  it('resets filter draft reliably on clear even when parent resets filters to the initial reference', async () => {
    const user = userEvent.setup();
    const onApplyFiltersSpy = vi.fn();
    const SINGLETON_INITIAL_FILTERS: MonitoringFilterFormState = {
      includeGlobalScope: false,
    };

    function StatefulHarness() {
      const [filters, setFilters] = useState<MonitoringFilterFormState>(SINGLETON_INITIAL_FILTERS);

      return (
        <IntlProvider locale={DEFAULT_LOCALE} messages={ptBRMessages}>
          <MonitoringDiagnosticsPanel
            organizationName="Organização Demo"
            canManageMonitoring
            diagnostics={createSnapshot()}
            filters={filters}
            paginatedLogs={createPaginatedLogs()}
            page={1}
            isLoading={false}
            isRefreshingDiagnostics={false}
            isExporting={false}
            isPurging={false}
            feedback={null}
            announcement=""
            onRefreshDiagnostics={vi.fn(async () => undefined)}
            onApplyFilters={(next) => {
              onApplyFiltersSpy(next);
              setFilters(next);
            }}
            onClearFilters={() => setFilters(SINGLETON_INITIAL_FILTERS)}
            onChangePage={vi.fn()}
            onExportDiagnostics={vi.fn(async () => undefined)}
            onPurgeLogs={vi.fn(async () => true)}
          />
        </IntlProvider>
      );
    }

    render(<StatefulHarness />);

    const levelSelect = screen.getByLabelText(ptBRMessages['monitoring.filters.levelLabel']);
    const includeGlobalCheckbox = screen.getByLabelText(
      ptBRMessages['monitoring.filters.includeGlobalScopeLabel'],
    );

    await user.selectOptions(levelSelect, TECHNICAL_LOG_LEVELS.ERROR);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.applyAction'] }),
    );
    expect(onApplyFiltersSpy).toHaveBeenLastCalledWith({
      level: TECHNICAL_LOG_LEVELS.ERROR,
      includeGlobalScope: false,
    });

    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.clearAction'] }),
    );
    expect(levelSelect).toHaveValue('');

    await user.click(includeGlobalCheckbox);
    await user.click(
      screen.getByRole('button', { name: ptBRMessages['monitoring.filters.applyAction'] }),
    );

    expect(onApplyFiltersSpy).toHaveBeenLastCalledWith({
      includeGlobalScope: true,
    });
    expect(onApplyFiltersSpy.mock.calls[1]?.[0]).not.toHaveProperty('level');
  });
});
