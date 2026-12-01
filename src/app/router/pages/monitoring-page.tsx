import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission, usePwa } from '@/app/providers';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  DEFAULT_MONITORING_PAGE_SIZE,
  createMonitoringExportBlobResult,
  toTechnicalLogFilters,
  triggerMonitoringExportDownload,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringFilterFormState,
  type MonitoringPaginatedLogsResult,
  type MonitoringPanelFeedback,
  type PurgeMonitoringLogsInput,
} from '@/modules/monitoring';
import {
  MonitoringDiagnosticsPanel,
  resolveMonitoringErrorMessageId,
} from '@/modules/monitoring/presentation';
import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { asEntityId } from '@/shared/kernel';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedMonitoringState {
  readonly contextKey: string | null;
  readonly canManage: boolean;
  readonly diagnostics: MonitoringDiagnosticsSnapshot | null;
  readonly paginatedLogs: MonitoringPaginatedLogsResult | null;
}

const INITIAL_FILTERS: MonitoringFilterFormState = {
  includeGlobalScope: false,
};

const INITIAL_STATE: LoadedMonitoringState = {
  contextKey: null,
  canManage: false,
  diagnostics: null,
  paginatedLogs: null,
};

function buildFiltersSignature(filters: MonitoringFilterFormState): string {
  return JSON.stringify({
    level: filters.level ?? '',
    source: filters.source ?? '',
    searchText: filters.searchText ?? '',
    includeGlobalScope: Boolean(filters.includeGlobalScope),
    start: filters.dateRange?.start ?? '',
    end: filters.dateRange?.end ?? '',
  });
}

export function MonitoringPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { can } = usePermission();
  const { isOffline, swStatus } = usePwa();

  const [filters, setFilters] = useState<MonitoringFilterFormState>(INITIAL_FILTERS);
  const [page, setPage] = useState<number>(1);
  const [state, setState] = useState<LoadedMonitoringState>(INITIAL_STATE);
  const [isRefreshingDiagnostics, setIsRefreshingDiagnostics] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isPurging, setIsPurging] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<MonitoringPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');

  const filtersSignature = buildFiltersSignature(filters);
  const contextKey =
    user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${page}:${filtersSignature}`
      : null;

  const canManageFromPermission =
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE, {
      kind: 'ORGANIZATION',
      id: asEntityId(activeOrganization.id),
      exists: true,
      organizationId: activeOrganization.id,
    });

  const reloadMonitoringBundle = useCallback(
    async (
      targetFilters: MonitoringFilterFormState,
      targetPage: number,
      targetKey: string,
    ): Promise<void> => {
      if (user === null || activeOrganization === null) {
        return;
      }

      const allowed = can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE, {
        kind: 'ORGANIZATION',
        id: asEntityId(activeOrganization.id),
        exists: true,
        organizationId: activeOrganization.id,
      });

      if (!allowed) {
        setState({
          contextKey: targetKey,
          canManage: false,
          diagnostics: null,
          paginatedLogs: null,
        });
        return;
      }

      const [snapshot, logs] = await Promise.all([
        services.monitoring.getDiagnosticsSnapshot(user.id, activeOrganization.id),
        services.monitoring.listTechnicalLogs(
          user.id,
          activeOrganization.id,
          toTechnicalLogFilters(targetFilters),
          {
            page: targetPage,
            pageSize: DEFAULT_MONITORING_PAGE_SIZE,
          },
        ),
      ]);

      setState({
        contextKey: targetKey,
        canManage: true,
        diagnostics: snapshot,
        paginatedLogs: logs,
      });
    },
    [activeOrganization, can, services.monitoring, user],
  );

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    let isActive = true;
    const targetUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;

    async function load() {
      const allowed = can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE, {
        kind: 'ORGANIZATION',
        id: asEntityId(targetOrgId),
        exists: true,
        organizationId: targetOrgId,
      });

      if (!allowed) {
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          canManage: false,
          diagnostics: null,
          paginatedLogs: null,
        });
        return;
      }

      try {
        const [snapshot, logs] = await Promise.all([
          services.monitoring.getDiagnosticsSnapshot(targetUserId, targetOrgId),
          services.monitoring.listTechnicalLogs(
            targetUserId,
            targetOrgId,
            toTechnicalLogFilters(filters),
            {
              page,
              pageSize: DEFAULT_MONITORING_PAGE_SIZE,
            },
          ),
        ]);

        if (!isActive) {
          return;
        }

        setState({
          contextKey: targetKey,
          canManage: true,
          diagnostics: snapshot,
          paginatedLogs: logs,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
          setState({
            contextKey: targetKey,
            canManage: false,
            diagnostics: null,
            paginatedLogs: null,
          });
          return;
        }
        const resolved = resolveMonitoringErrorMessageId(error);
        setState({
          contextKey: targetKey,
          canManage: true,
          diagnostics: null,
          paginatedLogs: null,
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolved.messageId }),
          ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, can, contextKey, filters, intl, page, services.monitoring, user]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'monitoring.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="monitoring-no-org-heading"
        headingText={intl.formatMessage({ id: 'monitoring.emptyOrgTitle' })}
      />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = contextKey !== null && !isCurrentContext;
  const canManageMonitoring = isCurrentContext ? state.canManage : canManageFromPermission;

  const handleRefreshDiagnostics = async () => {
    if (!canManageMonitoring || contextKey === null) {
      return;
    }
    setFeedback(null);
    setIsRefreshingDiagnostics(true);
    try {
      await reloadMonitoringBundle(filters, page, contextKey);
      const message = intl.formatMessage({ id: 'monitoring.diagnostics.refreshSuccess' });
      setFeedback({ type: 'info', message });
      setAnnouncement(message);
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
        setState({
          contextKey,
          canManage: false,
          diagnostics: null,
          paginatedLogs: null,
        });
        return;
      }
      const resolved = resolveMonitoringErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
    } finally {
      setIsRefreshingDiagnostics(false);
    }
  };

  const handleExportDiagnostics = async () => {
    if (!canManageMonitoring) {
      return;
    }
    setFeedback(null);
    setIsExporting(true);
    try {
      const envelope = await services.monitoring.exportDiagnosticsJson(
        user.id,
        activeOrganization.id,
        toTechnicalLogFilters(filters),
      );
      const blobResult = createMonitoringExportBlobResult(envelope, activeOrganization.slug);
      triggerMonitoringExportDownload(blobResult);
      const message = intl.formatMessage(
        { id: 'monitoring.actions.exportSuccess' },
        {
          fileName: blobResult.metadata.fileName,
          count: blobResult.metadata.totalLogs,
        },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR && contextKey) {
        setState({
          contextKey,
          canManage: false,
          diagnostics: null,
          paginatedLogs: null,
        });
        return;
      }
      const resolved = resolveMonitoringErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePurgeLogs = async (input: PurgeMonitoringLogsInput): Promise<boolean> => {
    if (!canManageMonitoring || contextKey === null) {
      return false;
    }
    setFeedback(null);
    setIsPurging(true);
    try {
      const result = await services.monitoring.purgeExpiredLogs(
        user.id,
        activeOrganization.id,
        input,
      );
      await reloadMonitoringBundle(
        filters,
        1,
        `${user.id}:${activeOrganization.id}:1:${filtersSignature}`,
      );
      setPage(1);
      const message = intl.formatMessage(
        { id: 'monitoring.actions.purgeSuccess' },
        {
          total: result.totalDeletedCount,
          expired: result.expiredDeletedCount,
        },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
      return true;
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
        setState({
          contextKey,
          canManage: false,
          diagnostics: null,
          paginatedLogs: null,
        });
        return false;
      }
      const resolved = resolveMonitoringErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
      return false;
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <MonitoringDiagnosticsPanel
      organizationName={activeOrganization.name}
      canManageMonitoring={canManageMonitoring}
      diagnostics={canManageMonitoring ? state.diagnostics : null}
      liveIsOnline={!isOffline}
      liveServiceWorkerStatus={swStatus}
      filters={filters}
      paginatedLogs={canManageMonitoring ? state.paginatedLogs : null}
      page={page}
      isLoading={isLoading}
      isRefreshingDiagnostics={isRefreshingDiagnostics}
      isExporting={isExporting}
      isPurging={isPurging}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onRefreshDiagnostics={handleRefreshDiagnostics}
      onApplyFilters={(nextFilters) => {
        setFeedback(null);
        setPage(1);
        setFilters(nextFilters);
      }}
      onClearFilters={() => {
        setFeedback(null);
        setPage(1);
        setFilters({ ...INITIAL_FILTERS });
      }}
      onChangePage={(nextPage) => {
        setFeedback(null);
        setPage(Math.max(1, nextPage));
      }}
      onExportDiagnostics={handleExportDiagnostics}
      onPurgeLogs={handlePurgeLogs}
    />
  );
}

export default MonitoringPage;
