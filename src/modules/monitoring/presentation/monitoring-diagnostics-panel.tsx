import {
  IconActivityHeartbeat,
  IconDownload,
  IconFilter,
  IconFilterOff,
  IconRefresh,
  IconTrashX,
} from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useIntl } from 'react-intl';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  ModalDialog,
} from '@/shared/ui';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_LEVEL_LIST,
  TECHNICAL_LOG_SOURCE_LIST,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringFilterFormState,
  type MonitoringPaginatedLogsResult,
  type MonitoringPanelFeedback,
  type MonitoringServiceWorkerStatus,
  type PurgeMonitoringLogsInput,
  type TechnicalLogLevel,
  type TechnicalLogSource,
} from '../application/contracts';
import {
  MONITORING_LEVEL_LABEL_IDS,
  MONITORING_PERSISTENCE_MODE_LABEL_IDS,
  MONITORING_SELECT_CLASS_NAME,
  MONITORING_SOURCE_LABEL_IDS,
  MONITORING_SW_STATUS_LABEL_IDS,
  formatMonitoringBytes,
  parseMonitoringDateFilterRange,
} from './monitoring-ui-helpers';

export interface MonitoringDiagnosticsPanelProps {
  readonly organizationName: string;
  readonly canManageMonitoring: boolean;
  readonly diagnostics: MonitoringDiagnosticsSnapshot | null;
  readonly liveIsOnline?: boolean;
  readonly liveServiceWorkerStatus?: MonitoringServiceWorkerStatus;
  readonly filters: MonitoringFilterFormState;
  readonly paginatedLogs: MonitoringPaginatedLogsResult | null;
  readonly page: number;
  readonly isLoading: boolean;
  readonly isRefreshingDiagnostics: boolean;
  readonly isExporting: boolean;
  readonly isPurging: boolean;
  readonly feedback: MonitoringPanelFeedback | null;
  readonly announcement: string;
  readonly focusHeadingTrigger?: string;
  readonly onRefreshDiagnostics: () => Promise<void>;
  readonly onApplyFilters: (next: MonitoringFilterFormState) => void;
  readonly onClearFilters: () => void;
  readonly onChangePage: (nextPage: number) => void;
  readonly onExportDiagnostics: () => Promise<void>;
  readonly onPurgeLogs: (input: PurgeMonitoringLogsInput) => Promise<boolean>;
}

interface FilterDraftState {
  readonly level: string;
  readonly source: string;
  readonly searchText: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly includeGlobalScope: boolean;
}

function buildFilterDraft(filters: MonitoringFilterFormState): FilterDraftState {
  return {
    level: filters.level ?? '',
    source: filters.source ?? '',
    searchText: filters.searchText ?? '',
    startDate: filters.dateRange?.start.slice(0, 10) ?? '',
    endDate: filters.dateRange?.end.slice(0, 10) ?? '',
    includeGlobalScope: Boolean(filters.includeGlobalScope),
  };
}

function resolveLevelBadgeVariant(level: TechnicalLogLevel): 'destructive' | 'demo' | 'secondary' {
  switch (level) {
    case TECHNICAL_LOG_LEVELS.FATAL:
    case TECHNICAL_LOG_LEVELS.ERROR:
      return 'destructive';
    case TECHNICAL_LOG_LEVELS.WARN:
      return 'demo';
    default:
      return 'secondary';
  }
}

export function MonitoringDiagnosticsPanel({
  organizationName,
  canManageMonitoring,
  diagnostics,
  liveIsOnline,
  liveServiceWorkerStatus,
  filters,
  paginatedLogs,
  page,
  isLoading,
  isRefreshingDiagnostics,
  isExporting,
  isPurging,
  feedback,
  announcement,
  focusHeadingTrigger,
  onRefreshDiagnostics,
  onApplyFilters,
  onClearFilters,
  onChangePage,
  onExportDiagnostics,
  onPurgeLogs,
}: MonitoringDiagnosticsPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const purgeOrgScopeCheckboxRef = useRef<HTMLInputElement | null>(null);

  const headingId = useId();
  const levelSelectId = useId();
  const sourceSelectId = useId();
  const searchInputId = useId();
  const startDateInputId = useId();
  const endDateInputId = useId();
  const includeGlobalCheckboxId = useId();
  const purgeModalTitleId = useId();
  const purgeModalDescriptionId = useId();
  const purgeOrgCheckboxId = useId();
  const purgeGlobalCheckboxId = useId();

  const [draftState, setDraftState] = useState<{
    readonly source: MonitoringFilterFormState;
    readonly draft: FilterDraftState;
  }>(() => ({
    source: filters,
    draft: buildFilterDraft(filters),
  }));
  const [dateValidationError, setDateValidationError] = useState<string | null>(null);
  const [isPurgeModalOpen, setIsPurgeModalOpen] = useState<boolean>(false);
  const [purgeOrganizationScope, setPurgeOrganizationScope] = useState<boolean>(false);
  const [purgeGlobalScope, setPurgeGlobalScope] = useState<boolean>(false);

  const draft = draftState.source === filters ? draftState.draft : buildFilterDraft(filters);

  const updateDraft = (updater: (prev: FilterDraftState) => FilterDraftState) => {
    setDraftState((prevState) => {
      const currentDraft =
        prevState.source === filters ? prevState.draft : buildFilterDraft(filters);
      return {
        source: filters,
        draft: updater(currentDraft),
      };
    });
  };

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const handleSubmitFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDateValidationError(null);

    const parsedDates = parseMonitoringDateFilterRange(draft.startDate, draft.endDate);
    if (!parsedDates.valid) {
      setDateValidationError(intl.formatMessage({ id: 'monitoring.filters.invalidDateRange' }));
      return;
    }

    onApplyFilters({
      ...(draft.level !== '' ? { level: draft.level as TechnicalLogLevel } : {}),
      ...(draft.source !== '' ? { source: draft.source as TechnicalLogSource } : {}),
      ...(draft.searchText.trim().length > 0 ? { searchText: draft.searchText.trim() } : {}),
      includeGlobalScope: draft.includeGlobalScope,
      ...(parsedDates.dateRange !== undefined ? { dateRange: parsedDates.dateRange } : {}),
    });
  };

  const handleResetFilters = () => {
    setDateValidationError(null);
    onClearFilters();
  };

  const openPurgeModal = () => {
    setPurgeOrganizationScope(false);
    setPurgeGlobalScope(false);
    setIsPurgeModalOpen(true);
  };

  const closePurgeModal = () => {
    if (isPurging) {
      return;
    }
    setIsPurgeModalOpen(false);
  };

  const handleConfirmPurge = async () => {
    if (isPurging) {
      return;
    }
    const succeeded = await onPurgeLogs({
      purgeOrganizationScope,
      includeGlobalScope: purgeGlobalScope,
    });
    if (succeeded) {
      setIsPurgeModalOpen(false);
    }
  };

  const items = paginatedLogs?.items ?? [];
  const total = paginatedLogs?.total ?? 0;
  const totalPages = Math.max(1, paginatedLogs?.totalPages ?? 1);
  const isBusyAction = isLoading || isRefreshingDiagnostics || isExporting || isPurging;

  const effectiveIsOnline = liveIsOnline ?? diagnostics?.isOnline ?? true;
  const effectiveSwStatus = liveServiceWorkerStatus ?? diagnostics?.serviceWorkerStatus ?? 'IDLE';

  const storageUsageText =
    diagnostics !== null &&
    diagnostics.storageEstimate.usageBytes !== undefined &&
    diagnostics.storageEstimate.quotaBytes !== undefined
      ? intl.formatMessage(
          { id: 'monitoring.diagnostics.storageUsageValue' },
          {
            usage: formatMonitoringBytes(diagnostics.storageEstimate.usageBytes),
            quota: formatMonitoringBytes(diagnostics.storageEstimate.quotaBytes),
          },
        )
      : intl.formatMessage({ id: 'monitoring.diagnostics.storageUnavailable' });

  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-6xl space-y-6">
      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'monitoring.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconActivityHeartbeat className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'monitoring.title' })}
          </h1>
          <Badge variant="outline">{organizationName}</Badge>
        </div>
        <p className="max-w-3xl text-base text-muted-foreground">
          {intl.formatMessage({ id: 'monitoring.subtitle' })}
        </p>
      </header>

      {feedback !== null ? (
        <Alert variant={feedback.type} role={feedback.type === 'destructive' ? 'alert' : 'status'}>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}

      {!canManageMonitoring ? (
        <Card>
          <CardContent className="pt-6">
            <Alert variant="warning" role="alert">
              <AlertDescription>
                {intl.formatMessage({ id: 'monitoring.noPermission' })}
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="space-y-3">
            <Alert variant="info">
              <AlertDescription>
                {intl.formatMessage({ id: 'monitoring.scope.adminOnlyNotice' })}
              </AlertDescription>
            </Alert>
            <Alert variant="info">
              <AlertDescription>
                {intl.formatMessage({ id: 'monitoring.redactionNotice' })}
              </AlertDescription>
            </Alert>
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="text-xl">
                  {intl.formatMessage({ id: 'monitoring.diagnostics.title' })}
                </CardTitle>
                {diagnostics !== null ? (
                  <CardDescription>
                    {intl.formatMessage(
                      { id: 'monitoring.diagnostics.capturedAtLabel' },
                      {
                        date: intl.formatDate(diagnostics.capturedAt, {
                          dateStyle: 'short',
                          timeStyle: 'medium',
                        }),
                      },
                    )}
                  </CardDescription>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusyAction}
                  onClick={() => void onRefreshDiagnostics()}
                  className="min-h-[44px]"
                >
                  <IconRefresh className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {intl.formatMessage({
                      id: isRefreshingDiagnostics
                        ? 'monitoring.diagnostics.refreshing'
                        : 'monitoring.diagnostics.refreshAction',
                    })}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusyAction}
                  onClick={() => void onExportDiagnostics()}
                  className="min-h-[44px]"
                >
                  <IconDownload className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {intl.formatMessage({
                      id: isExporting
                        ? 'monitoring.actions.exporting'
                        : 'monitoring.actions.exportJson',
                    })}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="destructive"
                  disabled={isBusyAction}
                  onClick={openPurgeModal}
                  className="min-h-[44px]"
                >
                  <IconTrashX className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {intl.formatMessage({
                      id: isPurging
                        ? 'monitoring.actions.purging'
                        : 'monitoring.actions.purgeExpired',
                    })}
                  </span>
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {diagnostics === null ? (
                <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : (
                <>
                  {diagnostics.persistenceMode === 'MEMORY_FALLBACK' ? (
                    <Alert variant="warning" role="status">
                      <AlertDescription>
                        {intl.formatMessage({
                          id: MONITORING_PERSISTENCE_MODE_LABEL_IDS.MEMORY_FALLBACK,
                        })}
                      </AlertDescription>
                    </Alert>
                  ) : null}

                  <dl className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/20 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.appVersionLabel' })}
                      </dt>
                      <dd className="font-mono font-semibold text-foreground">
                        {diagnostics.appVersion}
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.environmentLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">{diagnostics.environment}</dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.databaseLabel' })}
                      </dt>
                      <dd className="font-mono font-semibold text-foreground">
                        {diagnostics.databaseName}
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.schemaVersionLabel' })}
                      </dt>
                      <dd className="font-mono font-semibold text-foreground">
                        {`v${diagnostics.schemaVersion}`}
                      </dd>
                    </div>

                    <div className="space-y-1">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.connectivityLabel' })}
                      </dt>
                      <dd>
                        <Badge variant={effectiveIsOnline ? 'secondary' : 'demo'}>
                          {intl.formatMessage({
                            id: effectiveIsOnline
                              ? 'monitoring.diagnostics.onlineValue'
                              : 'monitoring.diagnostics.offlineValue',
                          })}
                        </Badge>
                      </dd>
                    </div>

                    <div className="space-y-1">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.persistenceModeLabel' })}
                      </dt>
                      <dd>
                        <Badge
                          variant={
                            diagnostics.persistenceMode === 'MEMORY_FALLBACK'
                              ? 'destructive'
                              : 'outline'
                          }
                        >
                          {intl.formatMessage({
                            id: MONITORING_PERSISTENCE_MODE_LABEL_IDS[diagnostics.persistenceMode],
                          })}
                        </Badge>
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.pwaSupportLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">
                        {intl.formatMessage({
                          id: diagnostics.pwaSupported
                            ? 'monitoring.diagnostics.pwaSupported'
                            : 'monitoring.diagnostics.pwaUnsupported',
                        })}
                      </dd>
                    </div>

                    <div className="space-y-1">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.swStatusLabel' })}
                      </dt>
                      <dd>
                        <Badge variant="outline">
                          {intl.formatMessage({
                            id: MONITORING_SW_STATUS_LABEL_IDS[effectiveSwStatus],
                          })}
                        </Badge>
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.mswActiveLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">
                        {intl.formatMessage({
                          id: diagnostics.mswActive
                            ? 'monitoring.diagnostics.mswActive'
                            : 'monitoring.diagnostics.mswInactive',
                        })}
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.storageUsageLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">{storageUsageText}</dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.retentionLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">
                        {intl.formatMessage(
                          { id: 'monitoring.diagnostics.retentionValue' },
                          {
                            days: diagnostics.retentionDays,
                            maxRecords: diagnostics.maxRecords,
                          },
                        )}
                      </dd>
                    </div>

                    <div className="space-y-0.5">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {intl.formatMessage({ id: 'monitoring.diagnostics.scopeCountLabel' })}
                      </dt>
                      <dd className="font-semibold text-foreground">
                        {intl.formatMessage(
                          { id: 'monitoring.diagnostics.scopeCountValue' },
                          {
                            orgCount: diagnostics.totalLogsInScope,
                            globalCount: diagnostics.globalLogsCount,
                          },
                        )}
                      </dd>
                    </div>
                  </dl>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">
                {intl.formatMessage({ id: 'monitoring.filters.title' })}
              </CardTitle>
            </CardHeader>

            <CardContent>
              <form onSubmit={handleSubmitFilters} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor={levelSelectId}>
                      {intl.formatMessage({ id: 'monitoring.filters.levelLabel' })}
                    </Label>
                    <select
                      id={levelSelectId}
                      value={draft.level}
                      disabled={isBusyAction}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, level: event.target.value }))
                      }
                      className={MONITORING_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'monitoring.filters.allLevelsOption' })}
                      </option>
                      {TECHNICAL_LOG_LEVEL_LIST.map((level) => (
                        <option key={level} value={level}>
                          {intl.formatMessage({ id: MONITORING_LEVEL_LABEL_IDS[level] })}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={sourceSelectId}>
                      {intl.formatMessage({ id: 'monitoring.filters.sourceLabel' })}
                    </Label>
                    <select
                      id={sourceSelectId}
                      value={draft.source}
                      disabled={isBusyAction}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, source: event.target.value }))
                      }
                      className={MONITORING_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'monitoring.filters.allSourcesOption' })}
                      </option>
                      {TECHNICAL_LOG_SOURCE_LIST.map((source) => (
                        <option key={source} value={source}>
                          {intl.formatMessage({ id: MONITORING_SOURCE_LABEL_IDS[source] })}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={startDateInputId}>
                      {intl.formatMessage({ id: 'monitoring.filters.startDateLabel' })}
                    </Label>
                    <Input
                      id={startDateInputId}
                      type="date"
                      value={draft.startDate}
                      disabled={isBusyAction}
                      onChange={(event) => {
                        setDateValidationError(null);
                        updateDraft((prev) => ({ ...prev, startDate: event.target.value }));
                      }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={endDateInputId}>
                      {intl.formatMessage({ id: 'monitoring.filters.endDateLabel' })}
                    </Label>
                    <Input
                      id={endDateInputId}
                      type="date"
                      value={draft.endDate}
                      disabled={isBusyAction}
                      onChange={(event) => {
                        setDateValidationError(null);
                        updateDraft((prev) => ({ ...prev, endDate: event.target.value }));
                      }}
                    />
                  </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor={searchInputId}>
                        {intl.formatMessage({ id: 'monitoring.filters.searchTextLabel' })}
                      </Label>
                      <Input
                        id={searchInputId}
                        type="search"
                        value={draft.searchText}
                        disabled={isBusyAction}
                        placeholder={intl.formatMessage({
                          id: 'monitoring.filters.searchTextPlaceholder',
                        })}
                        onChange={(event) =>
                          updateDraft((prev) => ({ ...prev, searchText: event.target.value }))
                        }
                      />
                    </div>

                    <label
                      htmlFor={includeGlobalCheckboxId}
                      className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-input px-3 py-2 text-sm"
                    >
                      <input
                        id={includeGlobalCheckboxId}
                        type="checkbox"
                        checked={draft.includeGlobalScope}
                        disabled={isBusyAction}
                        onChange={(event) =>
                          updateDraft((prev) => ({
                            ...prev,
                            includeGlobalScope: event.target.checked,
                          }))
                        }
                        className="h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span>
                        {intl.formatMessage({ id: 'monitoring.filters.includeGlobalScopeLabel' })}
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="submit" disabled={isBusyAction} className="min-h-[44px]">
                      <IconFilter className="h-4 w-4" aria-hidden="true" />
                      <span>{intl.formatMessage({ id: 'monitoring.filters.applyAction' })}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      disabled={isBusyAction}
                      onClick={handleResetFilters}
                      className="min-h-[44px]"
                    >
                      <IconFilterOff className="h-4 w-4" aria-hidden="true" />
                      <span>{intl.formatMessage({ id: 'monitoring.filters.clearAction' })}</span>
                    </Button>
                  </div>
                </div>

                {dateValidationError !== null ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{dateValidationError}</AlertDescription>
                  </Alert>
                ) : null}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">
                {intl.formatMessage({ id: 'monitoring.table.title' })}
              </CardTitle>
            </CardHeader>

            <CardContent className="space-y-4">
              {isLoading && items.length === 0 ? (
                <p role="status" aria-live="polite" className="py-4 text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : items.length === 0 ? (
                <Alert variant="info">
                  <AlertTitle>
                    {intl.formatMessage({ id: 'monitoring.table.emptyTitle' })}
                  </AlertTitle>
                  <AlertDescription>
                    {intl.formatMessage({ id: 'monitoring.table.emptyDescription' })}
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <caption className="sr-only">
                      {intl.formatMessage({ id: 'monitoring.table.caption' })}
                    </caption>
                    <thead className="bg-muted/50">
                      <tr>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.occurredAt' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.level' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.source' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.message' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.routePath' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'monitoring.table.columns.correlationId' })}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((entry) => {
                        const isGlobalScope =
                          entry.organizationScopeKey === GLOBAL_MONITORING_SCOPE_KEY;
                        return (
                          <tr key={entry.id} className="border-t border-border align-top">
                            <td className="whitespace-nowrap px-3 py-2.5 text-foreground">
                              {intl.formatDate(entry.occurredAt, {
                                dateStyle: 'short',
                                timeStyle: 'medium',
                              })}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant={resolveLevelBadgeVariant(entry.level)}>
                                {intl.formatMessage({
                                  id: MONITORING_LEVEL_LABEL_IDS[entry.level],
                                })}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="outline">
                                  {intl.formatMessage({
                                    id: MONITORING_SOURCE_LABEL_IDS[entry.source],
                                  })}
                                </Badge>
                                {isGlobalScope ? (
                                  <Badge variant="secondary">
                                    {intl.formatMessage({
                                      id: 'monitoring.table.globalScopeBadge',
                                    })}
                                  </Badge>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-foreground">
                              <p className="break-words">{entry.message}</p>
                              {entry.errorName !== undefined ? (
                                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                                  {entry.errorName}
                                </p>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-foreground">
                              {entry.routePath ??
                                intl.formatMessage({ id: 'monitoring.table.noRoute' })}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-foreground">
                              {entry.correlationId ??
                                intl.formatMessage({ id: 'monitoring.table.noCorrelation' })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="text-sm text-muted-foreground">
                  {intl.formatMessage(
                    { id: 'monitoring.pagination.summary' },
                    { page, totalPages, total },
                  )}
                </p>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page <= 1 || isBusyAction}
                    onClick={() => onChangePage(page - 1)}
                    className="min-h-[44px]"
                  >
                    {intl.formatMessage({ id: 'monitoring.pagination.previous' })}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page >= totalPages || isBusyAction}
                    onClick={() => onChangePage(page + 1)}
                    className="min-h-[44px]"
                  >
                    {intl.formatMessage({ id: 'monitoring.pagination.next' })}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      <ModalDialog
        isOpen={isPurgeModalOpen}
        titleId={purgeModalTitleId}
        descriptionId={purgeModalDescriptionId}
        title={intl.formatMessage({ id: 'monitoring.purgeModal.title' })}
        description={intl.formatMessage({ id: 'monitoring.purgeModal.description' })}
        closeLabel={intl.formatMessage({ id: 'monitoring.purgeModal.cancelAction' })}
        isBusy={isPurging}
        initialFocusRef={purgeOrgScopeCheckboxRef}
        onClose={closePurgeModal}
      >
        <div className="space-y-4">
          <Alert variant="info">
            <AlertDescription>
              {intl.formatMessage({ id: 'monitoring.purgeModal.expiredOnlyNotice' })}
            </AlertDescription>
          </Alert>

          <label
            htmlFor={purgeOrgCheckboxId}
            className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-input p-3 text-sm"
          >
            <input
              ref={purgeOrgScopeCheckboxRef}
              id={purgeOrgCheckboxId}
              type="checkbox"
              checked={purgeOrganizationScope}
              disabled={isPurging}
              onChange={(event) => setPurgeOrganizationScope(event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span>
              {intl.formatMessage({ id: 'monitoring.purgeModal.purgeOrganizationScopeLabel' })}
            </span>
          </label>

          <label
            htmlFor={purgeGlobalCheckboxId}
            className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-input p-3 text-sm"
          >
            <input
              id={purgeGlobalCheckboxId}
              type="checkbox"
              checked={purgeGlobalScope}
              disabled={isPurging}
              onChange={(event) => setPurgeGlobalScope(event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span>
              {intl.formatMessage({ id: 'monitoring.purgeModal.includeGlobalScopeLabel' })}
            </span>
          </label>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isPurging}
              onClick={closePurgeModal}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'monitoring.purgeModal.cancelAction' })}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isPurging}
              onClick={() => void handleConfirmPurge()}
              className="min-h-[44px]"
            >
              {intl.formatMessage({
                id: isPurging
                  ? 'monitoring.actions.purging'
                  : 'monitoring.purgeModal.confirmAction',
              })}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </section>
  );
}
