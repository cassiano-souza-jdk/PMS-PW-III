import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useParams } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import {
  AUDIT_VIEW_SCOPES,
  createAuditExportBlobResult,
  type AuditActorOption,
  type AuditEventDetailView,
  type AuditExportFormat,
  type AuditFilterFormState,
  type AuditPaginatedResult,
  type AuditPanelFeedback,
  type AuditProjectScopeOption,
  type AuditViewScope,
} from '@/modules/audit';
import { AuditTrailPanel, triggerAuditBlobDownload } from '@/modules/audit/presentation';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  createDefaultOrganizationSettings,
  toAuthorizationPolicyConfig,
  type OrganizationSettings,
} from '@/modules/settings';
import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import {
  SYSTEM_ACTOR_ID,
  asEntityId,
  asIsoDateTime,
  asProjectId,
  isUuid,
  type AuditEventId,
  type ProjectId,
} from '@/shared/kernel';
import { resolveTaskPageErrorMessageId } from './task-page-helpers';
import { TaskPageStatusView } from './task-page-status-view';

const AUDIT_PAGE_SIZE = 20;

interface LoadedAuditState {
  readonly contextKey: string | null;
  readonly viewScope: AuditViewScope;
  readonly canExport: boolean;
  readonly projectOptions: readonly AuditProjectScopeOption[];
  readonly actorOptions: readonly AuditActorOption[];
  readonly lockedProjectOption: AuditProjectScopeOption | null;
  readonly paginatedResult: AuditPaginatedResult | null;
  readonly settings: OrganizationSettings | null;
}

const INITIAL_AUDIT_STATE: LoadedAuditState = {
  contextKey: null,
  viewScope: AUDIT_VIEW_SCOPES.RESTRICTED,
  canExport: false,
  projectOptions: [],
  actorOptions: [],
  lockedProjectOption: null,
  paginatedResult: null,
  settings: null,
};

function buildFiltersSignature(filters: AuditFilterFormState): string {
  return JSON.stringify({
    category: filters.category ?? '',
    result: filters.result ?? '',
    projectId: filters.projectId ?? '',
    actorId: filters.actorId ?? '',
    resourceType: filters.resourceType ?? '',
    eventType: filters.eventType ?? '',
    searchText: filters.searchText ?? '',
    start: filters.dateRange?.start ?? '',
    end: filters.dateRange?.end ?? '',
  });
}

export function AuditPage() {
  const intl = useIntl();
  const { projectId: routeProjectIdParam } = useParams<{ readonly projectId?: string }>();
  const { services, repositories } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { activeGrants, can, scopeSummary } = usePermission();

  const isProjectRoute = routeProjectIdParam !== undefined;
  const validRouteProjectId: ProjectId | null =
    routeProjectIdParam !== undefined && isUuid(routeProjectIdParam)
      ? asProjectId(routeProjectIdParam, 'projectId')
      : null;

  const [filters, setFilters] = useState<AuditFilterFormState>({});
  const [page, setPage] = useState<number>(1);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [activeExportFormat, setActiveExportFormat] = useState<AuditExportFormat | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState<boolean>(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);
  const [selectedDetail, setSelectedDetail] = useState<AuditEventDetailView | null>(null);
  const [feedback, setFeedback] = useState<AuditPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [state, setState] = useState<LoadedAuditState>(INITIAL_AUDIT_STATE);

  const filtersSignature = buildFiltersSignature(filters);
  const contextKey =
    user !== null &&
    activeOrganization !== null &&
    (!isProjectRoute || validRouteProjectId !== null)
      ? `${user.id}:${activeOrganization.id}:${validRouteProjectId ?? 'org'}:${page}:${filtersSignature}`
      : null;

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;

    async function load() {
      const [projectsList, orgMembers, persistedSettings] = await Promise.all([
        services.projects
          .listProjects(actorUserId, targetOrgId, { includeArchived: true })
          .catch(() => []),
        services.organizations.listOrganizationMembers(actorUserId, targetOrgId).catch(() => []),
        repositories.settings.organizationSettings
          .findByOrganization(targetOrgId)
          .catch(() => null),
      ]);

      const effectiveSettings =
        persistedSettings ??
        createDefaultOrganizationSettings(targetOrgId, asIsoDateTime(new Date().toISOString()));
      const policyConfig = toAuthorizationPolicyConfig(effectiveSettings);

      const canOrgView = can(
        PERMISSION_CODES.AUDIT_ORGANIZATION_VIEW,
        {
          kind: 'AUDIT',
          id: asEntityId(targetOrgId),
          exists: true,
          organizationId: targetOrgId,
        },
        policyConfig,
      );

      const authorizedProjects = projectsList.filter((project) => {
        if (canOrgView) {
          return true;
        }
        return can(
          PERMISSION_CODES.AUDIT_PROJECT_VIEW,
          {
            kind: 'AUDIT',
            id: asEntityId(project.id),
            exists: true,
            organizationId: targetOrgId,
            projectId: project.id,
            teamId: project.teamId,
            ownerUserId: project.ownerUserId,
            deletedAt: project.deletedAt,
            archivedAt: project.archivedAt,
          },
          policyConfig,
        );
      });

      const projectOptions: AuditProjectScopeOption[] = authorizedProjects.map((project) => ({
        id: project.id,
        name: project.name,
      }));

      let viewScope: AuditViewScope = AUDIT_VIEW_SCOPES.RESTRICTED;
      let lockedProjectOption: AuditProjectScopeOption | null = null;

      if (isProjectRoute && validRouteProjectId !== null) {
        const matchedProject =
          projectsList.find((project) => project.id === validRouteProjectId) ?? null;
        const canRouteProjectView = can(
          PERMISSION_CODES.AUDIT_PROJECT_VIEW,
          {
            kind: 'AUDIT',
            id: asEntityId(validRouteProjectId),
            exists: true,
            organizationId: targetOrgId,
            projectId: validRouteProjectId,
            ...(matchedProject !== null
              ? {
                  teamId: matchedProject.teamId,
                  ownerUserId: matchedProject.ownerUserId,
                  deletedAt: matchedProject.deletedAt,
                  archivedAt: matchedProject.archivedAt,
                }
              : {}),
          },
          policyConfig,
        );

        if (canOrgView) {
          viewScope = AUDIT_VIEW_SCOPES.ORGANIZATION;
        } else if (canRouteProjectView) {
          viewScope = AUDIT_VIEW_SCOPES.PROJECTS;
        }

        lockedProjectOption =
          matchedProject !== null
            ? { id: matchedProject.id, name: matchedProject.name }
            : { id: validRouteProjectId, name: validRouteProjectId };
      } else if (canOrgView) {
        viewScope = AUDIT_VIEW_SCOPES.ORGANIZATION;
      } else {
        const hasManagedProjectAudit =
          scopeSummary.managedProjectIds.some((projectId) =>
            can(
              PERMISSION_CODES.AUDIT_PROJECT_VIEW,
              {
                kind: 'AUDIT',
                id: asEntityId(projectId),
                exists: true,
                organizationId: targetOrgId,
                projectId,
              },
              policyConfig,
            ),
          ) ||
          activeGrants.some((grant) => {
            if (grant.permission !== PERMISSION_CODES.AUDIT_PROJECT_VIEW) {
              return false;
            }
            if (grant.scopeType === 'PROJECT' && grant.scopeId !== undefined) {
              return can(
                PERMISSION_CODES.AUDIT_PROJECT_VIEW,
                {
                  kind: 'AUDIT',
                  id: asEntityId(grant.scopeId),
                  exists: true,
                  organizationId: targetOrgId,
                  projectId: asProjectId(grant.scopeId),
                },
                policyConfig,
              );
            }
            return authorizedProjects.length > 0;
          });

        if (hasManagedProjectAudit) {
          viewScope = AUDIT_VIEW_SCOPES.PROJECTS;
        }
      }

      const effectiveFilters: AuditFilterFormState =
        isProjectRoute && validRouteProjectId !== null
          ? { ...filters, projectId: validRouteProjectId }
          : filters;

      const canExport =
        viewScope === AUDIT_VIEW_SCOPES.ORGANIZATION
          ? can(
              PERMISSION_CODES.AUDIT_EXPORT,
              {
                kind: 'AUDIT',
                id: asEntityId(targetOrgId),
                exists: true,
                organizationId: targetOrgId,
                ...(effectiveFilters.projectId !== undefined
                  ? { projectId: effectiveFilters.projectId }
                  : {}),
              },
              policyConfig,
            )
          : viewScope === AUDIT_VIEW_SCOPES.PROJECTS
            ? effectiveFilters.projectId !== undefined
              ? can(
                  PERMISSION_CODES.AUDIT_EXPORT,
                  {
                    kind: 'AUDIT',
                    id: asEntityId(effectiveFilters.projectId),
                    exists: true,
                    organizationId: targetOrgId,
                    projectId: effectiveFilters.projectId,
                  },
                  policyConfig,
                )
              : authorizedProjects.some((project) =>
                  can(
                    PERMISSION_CODES.AUDIT_EXPORT,
                    {
                      kind: 'AUDIT',
                      id: asEntityId(project.id),
                      exists: true,
                      organizationId: targetOrgId,
                      projectId: project.id,
                    },
                    policyConfig,
                  ),
                )
            : false;

      if (viewScope === AUDIT_VIEW_SCOPES.RESTRICTED) {
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          viewScope,
          canExport: false,
          projectOptions,
          actorOptions: [],
          lockedProjectOption,
          paginatedResult: null,
          settings: effectiveSettings,
        });
        return;
      }

      try {
        const paginatedResult = await services.audit.listAuditEvents(actorUserId, targetOrgId, {
          page,
          pageSize: AUDIT_PAGE_SIZE,
          ...(Object.keys(effectiveFilters).length > 0 ? { filters: effectiveFilters } : {}),
        });

        if (!isActive) {
          return;
        }

        const actorMap = new Map<string, AuditActorOption>();
        for (const member of orgMembers) {
          actorMap.set(member.userId, {
            id: member.userId,
            displayName: member.displayName,
          });
        }
        for (const event of paginatedResult.items) {
          if (event.actorId !== SYSTEM_ACTOR_ID && !actorMap.has(event.actorId)) {
            actorMap.set(event.actorId, {
              id: event.actorId,
              displayName: event.actorDisplayName ?? event.actorId,
            });
          }
        }

        setState({
          contextKey: targetKey,
          viewScope,
          canExport,
          projectOptions,
          actorOptions: Array.from(actorMap.values()).sort((a, b) =>
            a.displayName.localeCompare(b.displayName),
          ),
          lockedProjectOption,
          paginatedResult,
          settings: effectiveSettings,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
          setState({
            contextKey: targetKey,
            viewScope: AUDIT_VIEW_SCOPES.RESTRICTED,
            canExport: false,
            projectOptions: [],
            actorOptions: [],
            lockedProjectOption,
            paginatedResult: null,
            settings: effectiveSettings,
          });
          return;
        }

        setState({
          contextKey: targetKey,
          viewScope,
          canExport,
          projectOptions,
          actorOptions: [],
          lockedProjectOption,
          paginatedResult: {
            items: [],
            total: 0,
            page,
            pageSize: AUDIT_PAGE_SIZE,
            totalPages: 1,
          },
          settings: effectiveSettings,
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [
    activeGrants,
    activeOrganization,
    can,
    contextKey,
    filters,
    intl,
    isProjectRoute,
    page,
    repositories.settings.organizationSettings,
    scopeSummary.managedProjectIds,
    services.audit,
    services.organizations,
    services.projects,
    user,
    validRouteProjectId,
  ]);

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isInitialLoading = contextKey !== null && !isCurrentContext;

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    if (isProjectRoute && validRouteProjectId === null) {
      document.title = `${intl.formatMessage({ id: 'errors.NOT_FOUND' })} | ${shortName}`;
      return;
    }
    if (isProjectRoute && isCurrentContext && state.lockedProjectOption !== null) {
      document.title = intl.formatMessage(
        { id: 'audit.projectPage.pageTitle' },
        { name: state.lockedProjectOption.name },
      );
      return;
    }
    document.title = intl.formatMessage({ id: 'audit.pageTitle' });
  }, [
    activeOrganization,
    intl,
    isCurrentContext,
    isProjectRoute,
    state.lockedProjectOption,
    validRouteProjectId,
  ]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return <TaskPageStatusView kind="no-org" headingId="audit-no-org-heading" headingText="" />;
  }

  if (isProjectRoute && validRouteProjectId === null) {
    return (
      <TaskPageStatusView
        kind="error"
        headingId="audit-invalid-id-heading"
        headingText={intl.formatMessage({ id: 'errors.NOT_FOUND' })}
        descriptionText={intl.formatMessage({ id: 'validation.uuidInvalid' })}
        backToPath="/projects"
        backLabelId="audit.filters.backToProjects"
      />
    );
  }

  if (isInitialLoading && state.settings === null) {
    return (
      <TaskPageStatusView
        kind="loading"
        headingId="audit-loading-heading"
        headingText={intl.formatMessage({ id: 'audit.title' })}
      />
    );
  }

  const effectiveFilters: AuditFilterFormState =
    isProjectRoute && validRouteProjectId !== null
      ? { ...filters, projectId: validRouteProjectId }
      : filters;

  const handleInspectEvent = async (auditEventId: AuditEventId) => {
    setFeedback(null);
    setIsDetailOpen(true);
    setIsLoadingDetail(true);
    setSelectedDetail(null);

    try {
      const detail = await services.audit.getAuditEventDetail(
        user.id,
        activeOrganization.id,
        auditEventId,
      );
      setSelectedDetail(detail);
    } catch (error) {
      setIsDetailOpen(false);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleExport = async (format: AuditExportFormat) => {
    setFeedback(null);
    setIsExporting(true);
    setActiveExportFormat(format);

    try {
      const result = await services.audit.exportAuditEvents(user.id, activeOrganization.id, {
        format,
        ...(Object.keys(effectiveFilters).length > 0 ? { filters: effectiveFilters } : {}),
      });
      const blobResult = createAuditExportBlobResult(result);
      triggerAuditBlobDownload(blobResult);

      const message = intl.formatMessage(
        { id: 'audit.export.success' },
        {
          fileName: blobResult.metadata.fileName,
          format: blobResult.metadata.format,
          count: blobResult.metadata.rowCount,
        },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setIsExporting(false);
      setActiveExportFormat(null);
    }
  };

  return (
    <AuditTrailPanel
      organizationName={activeOrganization.name}
      isDemoOrganization={activeOrganization.isDemo}
      viewScope={isCurrentContext ? state.viewScope : state.viewScope}
      isProjectRoute={isProjectRoute}
      lockedProjectOption={state.lockedProjectOption}
      projectOptions={state.projectOptions}
      actorOptions={state.actorOptions}
      filters={effectiveFilters}
      paginatedResult={isCurrentContext ? state.paginatedResult : state.paginatedResult}
      page={isCurrentContext ? (state.paginatedResult?.page ?? page) : page}
      totalPages={state.paginatedResult?.totalPages ?? 1}
      canExport={state.canExport}
      isLoading={isInitialLoading}
      isExporting={isExporting}
      activeExportFormat={activeExportFormat}
      selectedDetail={selectedDetail}
      isLoadingDetail={isLoadingDetail}
      isDetailOpen={isDetailOpen}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}:${validRouteProjectId ?? 'org'}`}
      onApplyFilters={(nextFilters) => {
        setFeedback(null);
        setPage(1);
        setFilters(nextFilters);
      }}
      onClearFilters={() => {
        setFeedback(null);
        setPage(1);
        setFilters(
          isProjectRoute && validRouteProjectId !== null ? { projectId: validRouteProjectId } : {},
        );
      }}
      onChangePage={(nextPage) => {
        setFeedback(null);
        setPage(Math.max(1, nextPage));
      }}
      onInspectEvent={handleInspectEvent}
      onCloseDetail={() => {
        setIsDetailOpen(false);
        setSelectedDetail(null);
      }}
      onExport={handleExport}
    />
  );
}

export default AuditPage;
