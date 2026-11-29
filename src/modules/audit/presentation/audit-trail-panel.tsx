import {
  IconArrowLeft,
  IconDownload,
  IconEye,
  IconFilter,
  IconFilterOff,
  IconShieldLock,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import {
  SYSTEM_ACTOR_ID,
  type AuditEventId,
  type EventActorId,
  type ProjectId,
} from '@/shared/kernel';
import {
  Alert,
  AlertDescription,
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
  AUDIT_CATEGORY_LIST,
  AUDIT_EXPORT_FORMAT_LIST,
  AUDIT_RESULTS,
  AUDIT_RESULT_LIST,
  AUDIT_VIEW_SCOPES,
  type AuditActorOption,
  type AuditCategory,
  type AuditEventDetailView,
  type AuditExportFormat,
  type AuditFilterFormState,
  type AuditPaginatedResult,
  type AuditPanelFeedback,
  type AuditProjectScopeOption,
  type AuditResult,
  type AuditViewScope,
} from '../application/contracts';
import {
  AUDIT_CATEGORY_LABEL_IDS,
  AUDIT_CONTROL_SELECT_CLASS_NAME,
  AUDIT_EXPORT_BUTTON_IDS,
  AUDIT_RESULT_LABEL_IDS,
  AUDIT_VIEW_SCOPE_LABEL_IDS,
  formatAuditJsonSnapshot,
  parseAuditDateFilterRange,
} from './audit-ui-helpers';

export interface AuditTrailPanelProps {
  readonly organizationName: string;
  readonly isDemoOrganization: boolean;
  readonly viewScope: AuditViewScope;
  readonly isProjectRoute: boolean;
  readonly lockedProjectOption?: AuditProjectScopeOption | null;
  readonly projectOptions: readonly AuditProjectScopeOption[];
  readonly actorOptions: readonly AuditActorOption[];
  readonly filters: AuditFilterFormState;
  readonly paginatedResult: AuditPaginatedResult | null;
  readonly page: number;
  readonly totalPages: number;
  readonly canExport: boolean;
  readonly isLoading: boolean;
  readonly isExporting: boolean;
  readonly activeExportFormat: AuditExportFormat | null;
  readonly selectedDetail: AuditEventDetailView | null;
  readonly isLoadingDetail: boolean;
  readonly isDetailOpen: boolean;
  readonly feedback?: AuditPanelFeedback | null;
  readonly announcement?: string;
  readonly focusHeadingTrigger?: string;
  readonly onApplyFilters: (next: AuditFilterFormState) => void;
  readonly onClearFilters: () => void;
  readonly onChangePage: (nextPage: number) => void;
  readonly onInspectEvent: (auditEventId: AuditEventId) => Promise<void>;
  readonly onCloseDetail: () => void;
  readonly onExport: (format: AuditExportFormat) => Promise<void>;
}

interface FilterDraftState {
  readonly category: string;
  readonly result: string;
  readonly projectId: string;
  readonly actorId: string;
  readonly resourceType: string;
  readonly eventType: string;
  readonly searchText: string;
  readonly startDate: string;
  readonly endDate: string;
}

function buildFilterDraft(filters: AuditFilterFormState): FilterDraftState {
  return {
    category: filters.category ?? '',
    result: filters.result ?? '',
    projectId: filters.projectId ?? '',
    actorId: filters.actorId ?? '',
    resourceType: filters.resourceType ?? '',
    eventType: filters.eventType ?? '',
    searchText: filters.searchText ?? '',
    startDate: filters.dateRange?.start.slice(0, 10) ?? '',
    endDate: filters.dateRange?.end.slice(0, 10) ?? '',
  };
}

export function AuditTrailPanel({
  organizationName,
  isDemoOrganization,
  viewScope,
  isProjectRoute,
  lockedProjectOption = null,
  projectOptions,
  actorOptions,
  filters,
  paginatedResult,
  page,
  totalPages,
  canExport,
  isLoading,
  isExporting,
  activeExportFormat,
  selectedDetail,
  isLoadingDetail,
  isDetailOpen,
  feedback = null,
  announcement = '',
  focusHeadingTrigger,
  onApplyFilters,
  onClearFilters,
  onChangePage,
  onInspectEvent,
  onCloseDetail,
  onExport,
}: AuditTrailPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const [draftState, setDraftState] = useState<{
    readonly source: AuditFilterFormState;
    readonly draft: FilterDraftState;
  }>(() => ({
    source: filters,
    draft: buildFilterDraft(filters),
  }));
  const [dateValidationError, setDateValidationError] = useState<string | null>(null);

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

    const parsedDates = parseAuditDateFilterRange(draft.startDate, draft.endDate);
    if (!parsedDates.valid) {
      setDateValidationError(intl.formatMessage({ id: 'audit.filters.invalidDateRange' }));
      return;
    }

    onApplyFilters({
      ...(draft.category !== '' ? { category: draft.category as AuditCategory } : {}),
      ...(draft.result !== '' ? { result: draft.result as AuditResult } : {}),
      ...(isProjectRoute && lockedProjectOption !== null
        ? { projectId: lockedProjectOption.id }
        : draft.projectId !== ''
          ? { projectId: draft.projectId as ProjectId }
          : {}),
      ...(draft.actorId !== '' ? { actorId: draft.actorId as EventActorId } : {}),
      ...(draft.resourceType.trim().length > 0 ? { resourceType: draft.resourceType.trim() } : {}),
      ...(draft.eventType.trim().length > 0 ? { eventType: draft.eventType.trim() } : {}),
      ...(draft.searchText.trim().length > 0 ? { searchText: draft.searchText.trim() } : {}),
      ...(parsedDates.dateRange !== undefined ? { dateRange: parsedDates.dateRange } : {}),
    });
  };

  const handleResetFilters = () => {
    setDateValidationError(null);
    onClearFilters();
  };

  const items = paginatedResult?.items ?? [];
  const total = paginatedResult?.total ?? 0;
  const safeTotalPages = Math.max(1, totalPages);

  const headingTitle =
    isProjectRoute && lockedProjectOption !== null
      ? intl.formatMessage({ id: 'audit.projectPage.title' }, { name: lockedProjectOption.name })
      : intl.formatMessage({ id: 'audit.title' });

  const headingSubtitle = isProjectRoute
    ? intl.formatMessage({ id: 'audit.projectPage.subtitle' })
    : intl.formatMessage({ id: 'audit.subtitle' });

  const detailBeforeJson = formatAuditJsonSnapshot(selectedDetail?.before);
  const detailAfterJson = formatAuditJsonSnapshot(selectedDetail?.after);

  return (
    <section aria-labelledby="audit-heading" className="mx-auto w-full max-w-6xl space-y-6">
      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'audit.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconShieldLock className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1
            ref={headingRef}
            id="audit-heading"
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {headingTitle}
          </h1>
          <Badge variant="secondary">{organizationName}</Badge>
          {isDemoOrganization ? (
            <Badge variant="demo">{intl.formatMessage({ id: 'demoBanner.badge' })}</Badge>
          ) : null}
          <Badge variant={viewScope === AUDIT_VIEW_SCOPES.RESTRICTED ? 'destructive' : 'outline'}>
            {intl.formatMessage({ id: AUDIT_VIEW_SCOPE_LABEL_IDS[viewScope] })}
          </Badge>
        </div>

        <p className="text-base text-muted-foreground">{headingSubtitle}</p>

        {isProjectRoute ? (
          <div>
            <Button asChild variant="outline" className="min-h-[44px] gap-2">
              <Link to="/projects">
                <IconArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{intl.formatMessage({ id: 'audit.filters.backToProjects' })}</span>
              </Link>
            </Button>
          </div>
        ) : null}
      </header>

      {isDemoOrganization ? (
        <Alert variant="warning">
          <AlertDescription>
            {intl.formatMessage({ id: 'audit.demoIsolationNotice' })}
          </AlertDescription>
        </Alert>
      ) : null}

      {viewScope === AUDIT_VIEW_SCOPES.RESTRICTED ? (
        <Card>
          <CardHeader>
            <CardTitle>{intl.formatMessage({ id: 'audit.scope.restrictedTitle' })}</CardTitle>
            <CardDescription>
              {intl.formatMessage({ id: 'audit.scope.restrictedDescription' })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Alert variant="warning" role="alert">
              <AlertDescription>
                {intl.formatMessage({ id: 'audit.scope.restrictedDescription' })}
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>
      ) : (
        <>
          {feedback !== null ? (
            <Alert
              variant={
                feedback.type === 'destructive'
                  ? 'destructive'
                  : feedback.type === 'warning'
                    ? 'warning'
                    : feedback.type === 'info'
                      ? 'info'
                      : 'success'
              }
              role={feedback.type === 'destructive' ? 'alert' : 'status'}
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{intl.formatMessage({ id: 'audit.filters.title' })}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmitFilters} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="audit-category-filter">
                      {intl.formatMessage({ id: 'audit.filters.categoryLabel' })}
                    </Label>
                    <select
                      id="audit-category-filter"
                      value={draft.category}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, category: event.target.value }))
                      }
                      className={AUDIT_CONTROL_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'audit.filters.allCategoriesOption' })}
                      </option>
                      {AUDIT_CATEGORY_LIST.map((category) => (
                        <option key={category} value={category}>
                          {intl.formatMessage({ id: AUDIT_CATEGORY_LABEL_IDS[category] })}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-result-filter">
                      {intl.formatMessage({ id: 'audit.filters.resultLabel' })}
                    </Label>
                    <select
                      id="audit-result-filter"
                      value={draft.result}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, result: event.target.value }))
                      }
                      className={AUDIT_CONTROL_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'audit.filters.allResultsOption' })}
                      </option>
                      {AUDIT_RESULT_LIST.map((result) => (
                        <option key={result} value={result}>
                          {intl.formatMessage({ id: AUDIT_RESULT_LABEL_IDS[result] })}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isProjectRoute ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="audit-project-filter">
                        {intl.formatMessage({ id: 'audit.filters.projectLabel' })}
                      </Label>
                      <select
                        id="audit-project-filter"
                        value={draft.projectId}
                        disabled={isLoading || isExporting}
                        onChange={(event) =>
                          updateDraft((prev) => ({ ...prev, projectId: event.target.value }))
                        }
                        className={AUDIT_CONTROL_SELECT_CLASS_NAME}
                      >
                        <option value="">
                          {intl.formatMessage({ id: 'audit.filters.allProjectsOption' })}
                        </option>
                        {projectOptions.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-actor-filter">
                      {intl.formatMessage({ id: 'audit.filters.actorLabel' })}
                    </Label>
                    <select
                      id="audit-actor-filter"
                      value={draft.actorId}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, actorId: event.target.value }))
                      }
                      className={AUDIT_CONTROL_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'audit.filters.allActorsOption' })}
                      </option>
                      <option value={SYSTEM_ACTOR_ID}>
                        {intl.formatMessage({ id: 'audit.filters.systemActorOption' })}
                      </option>
                      {actorOptions.map((actor) => (
                        <option key={actor.id} value={actor.id}>
                          {actor.displayName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-resource-type-filter">
                      {intl.formatMessage({ id: 'audit.filters.resourceTypeLabel' })}
                    </Label>
                    <Input
                      id="audit-resource-type-filter"
                      value={draft.resourceType}
                      placeholder={intl.formatMessage({
                        id: 'audit.filters.resourceTypePlaceholder',
                      })}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, resourceType: event.target.value }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-event-type-filter">
                      {intl.formatMessage({ id: 'audit.filters.eventTypeLabel' })}
                    </Label>
                    <Input
                      id="audit-event-type-filter"
                      value={draft.eventType}
                      placeholder={intl.formatMessage({
                        id: 'audit.filters.eventTypePlaceholder',
                      })}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, eventType: event.target.value }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-start-date-filter">
                      {intl.formatMessage({ id: 'audit.filters.startDateLabel' })}
                    </Label>
                    <Input
                      id="audit-start-date-filter"
                      type="date"
                      value={draft.startDate}
                      disabled={isLoading || isExporting}
                      onChange={(event) => {
                        setDateValidationError(null);
                        updateDraft((prev) => ({ ...prev, startDate: event.target.value }));
                      }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="audit-end-date-filter">
                      {intl.formatMessage({ id: 'audit.filters.endDateLabel' })}
                    </Label>
                    <Input
                      id="audit-end-date-filter"
                      type="date"
                      value={draft.endDate}
                      disabled={isLoading || isExporting}
                      onChange={(event) => {
                        setDateValidationError(null);
                        updateDraft((prev) => ({ ...prev, endDate: event.target.value }));
                      }}
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="audit-search-text-filter">
                      {intl.formatMessage({ id: 'audit.filters.searchTextLabel' })}
                    </Label>
                    <Input
                      id="audit-search-text-filter"
                      value={draft.searchText}
                      placeholder={intl.formatMessage({
                        id: 'audit.filters.searchTextPlaceholder',
                      })}
                      disabled={isLoading || isExporting}
                      onChange={(event) =>
                        updateDraft((prev) => ({ ...prev, searchText: event.target.value }))
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      disabled={isLoading || isExporting}
                      className="min-h-[44px] gap-2"
                    >
                      <IconFilter className="h-4 w-4" aria-hidden="true" />
                      <span>{intl.formatMessage({ id: 'audit.filters.applyAction' })}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      disabled={isLoading || isExporting}
                      onClick={handleResetFilters}
                      className="min-h-[44px] gap-2"
                    >
                      <IconFilterOff className="h-4 w-4" aria-hidden="true" />
                      <span>{intl.formatMessage({ id: 'audit.filters.clearAction' })}</span>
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
              <CardTitle>{intl.formatMessage({ id: 'audit.table.title' })}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {isLoading && items.length === 0 ? (
                <p role="status" className="py-4 text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : items.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-6 text-center space-y-1">
                  <h3 className="text-base font-semibold text-foreground">
                    {intl.formatMessage({ id: 'audit.table.emptyTitle' })}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {intl.formatMessage({ id: 'audit.table.emptyDescription' })}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <caption className="sr-only">
                      {intl.formatMessage({ id: 'audit.table.caption' })}
                    </caption>
                    <thead className="bg-muted/50">
                      <tr>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.occurredAt' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.actor' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.category' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.eventType' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.resource' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.project' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.result' })}
                        </th>
                        <th scope="col" className="px-3 py-2.5 font-semibold text-foreground">
                          {intl.formatMessage({ id: 'audit.table.columns.actions' })}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((event) => {
                        const resultVariant =
                          event.result === AUDIT_RESULTS.DENIED
                            ? 'destructive'
                            : event.result === AUDIT_RESULTS.FAILURE
                              ? 'outline'
                              : 'secondary';

                        return (
                          <tr key={event.id} className="border-t border-border">
                            <td className="whitespace-nowrap px-3 py-2.5 text-foreground">
                              {intl.formatDate(event.occurredAt, {
                                dateStyle: 'short',
                                timeStyle: 'medium',
                              })}
                            </td>
                            <td className="px-3 py-2.5 text-foreground">
                              {event.actorDisplayName ?? event.actorId}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant="outline">
                                {intl.formatMessage({
                                  id: AUDIT_CATEGORY_LABEL_IDS[event.category],
                                })}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-xs text-foreground">
                              {event.eventType}
                            </td>
                            <td className="px-3 py-2.5 text-foreground">
                              <span className="font-medium">{event.resourceType}</span>{' '}
                              <span className="font-mono text-xs text-muted-foreground">
                                ({event.resourceId})
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-foreground">
                              {event.projectName ?? '—'}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant={resultVariant}>
                                {intl.formatMessage({ id: AUDIT_RESULT_LABEL_IDS[event.result] })}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isLoadingDetail}
                                aria-label={`${intl.formatMessage({ id: 'audit.table.inspectAction' })}: ${event.eventType}`}
                                onClick={() => void onInspectEvent(event.id)}
                                className="min-h-[44px] gap-1.5"
                              >
                                <IconEye className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {intl.formatMessage({ id: 'audit.table.inspectAction' })}
                                </span>
                              </Button>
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
                    { id: 'audit.pagination.summary' },
                    { page, totalPages: safeTotalPages, total },
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page <= 1 || isLoading || isExporting}
                    onClick={() => onChangePage(page - 1)}
                    className="min-h-[44px]"
                  >
                    {intl.formatMessage({ id: 'audit.pagination.previous' })}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={page >= safeTotalPages || isLoading || isExporting}
                    onClick={() => onChangePage(page + 1)}
                    className="min-h-[44px]"
                  >
                    {intl.formatMessage({ id: 'audit.pagination.next' })}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{intl.formatMessage({ id: 'audit.export.title' })}</CardTitle>
              <CardDescription>
                {intl.formatMessage({ id: 'audit.export.description' })}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert variant="info">
                <AlertDescription>
                  {intl.formatMessage({ id: 'audit.export.sanitizationNotice' })}
                </AlertDescription>
              </Alert>

              {!canExport ? (
                <Alert variant="warning">
                  <AlertDescription>
                    {intl.formatMessage({ id: 'audit.export.noPermission' })}
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {AUDIT_EXPORT_FORMAT_LIST.map((format) => {
                    const isExportingThis = isExporting && activeExportFormat === format;
                    return (
                      <Button
                        key={format}
                        type="button"
                        variant="outline"
                        disabled={isLoading || isExporting}
                        onClick={() => void onExport(format)}
                        className="min-h-[44px] gap-2"
                      >
                        <IconDownload className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {isExportingThis
                            ? intl.formatMessage({ id: 'audit.export.exporting' }, { format })
                            : intl.formatMessage({ id: AUDIT_EXPORT_BUTTON_IDS[format] })}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ModalDialog
        isOpen={isDetailOpen}
        titleId="audit-detail-dialog-title"
        title={intl.formatMessage({ id: 'audit.detail.title' })}
        descriptionId="audit-detail-dialog-description"
        description={intl.formatMessage({ id: 'audit.detail.description' })}
        closeLabel={intl.formatMessage({ id: 'audit.detail.closeAction' })}
        isBusy={isLoadingDetail}
        className="max-w-3xl"
        onClose={onCloseDetail}
      >
        {isLoadingDetail || selectedDetail === null ? (
          <p role="status" className="py-4 text-sm text-muted-foreground">
            {intl.formatMessage({ id: 'app.loading' })}
          </p>
        ) : (
          <div className="space-y-4">
            <Alert variant="info">
              <AlertDescription>
                {intl.formatMessage({ id: 'audit.detail.redactedNotice' })}
              </AlertDescription>
            </Alert>

            <dl className="grid gap-3 rounded-md border bg-muted/20 p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.organizationLabel' })}
                </dt>
                <dd className="font-medium text-foreground">{selectedDetail.organizationName}</dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.occurredAtLabel' })}
                </dt>
                <dd className="font-medium text-foreground">
                  {intl.formatDate(selectedDetail.occurredAt, {
                    dateStyle: 'medium',
                    timeStyle: 'medium',
                  })}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.actorLabel' })}
                </dt>
                <dd className="font-medium text-foreground">
                  {selectedDetail.actorDisplayName ?? selectedDetail.actorId}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.projectLabel' })}
                </dt>
                <dd className="font-medium text-foreground">{selectedDetail.projectName ?? '—'}</dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.categoryLabel' })}
                </dt>
                <dd className="font-medium text-foreground">
                  {intl.formatMessage({
                    id: AUDIT_CATEGORY_LABEL_IDS[selectedDetail.category],
                  })}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.resultLabel' })}
                </dt>
                <dd className="font-medium text-foreground">
                  {intl.formatMessage({ id: AUDIT_RESULT_LABEL_IDS[selectedDetail.result] })}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.eventTypeLabel' })}
                </dt>
                <dd className="font-mono text-xs text-foreground">{selectedDetail.eventType}</dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.resourceLabel' })}
                </dt>
                <dd className="font-mono text-xs text-foreground">
                  {selectedDetail.resourceType} ({selectedDetail.resourceId})
                </dd>
              </div>

              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.correlationIdLabel' })}
                </dt>
                <dd className="break-all font-mono text-xs text-foreground">
                  {selectedDetail.correlationId}
                </dd>
              </div>

              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-muted-foreground">
                  {intl.formatMessage({ id: 'audit.detail.justificationLabel' })}
                </dt>
                <dd className="text-foreground">
                  {selectedDetail.justification ??
                    intl.formatMessage({ id: 'audit.detail.noJustification' })}
                </dd>
              </div>
            </dl>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: 'audit.detail.beforeLabel' })}
                </h3>
                {detailBeforeJson === null ? (
                  <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                    {intl.formatMessage({ id: 'audit.detail.emptySnapshot' })}
                  </p>
                ) : (
                  <pre className="max-h-56 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs text-foreground">
                    {detailBeforeJson}
                  </pre>
                )}
              </div>

              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: 'audit.detail.afterLabel' })}
                </h3>
                {detailAfterJson === null ? (
                  <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                    {intl.formatMessage({ id: 'audit.detail.emptySnapshot' })}
                  </p>
                ) : (
                  <pre className="max-h-56 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs text-foreground">
                    {detailAfterJson}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>
    </section>
  );
}
