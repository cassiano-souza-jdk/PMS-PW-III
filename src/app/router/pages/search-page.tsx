import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIntl } from 'react-intl';
import { useNavigate, useSearchParams } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  DEFAULT_SEARCH_LIMIT_PER_TYPE,
  MIN_SEARCH_TERM_LENGTH,
  SEARCH_ACCESS_DENIED_REASONS,
  SEARCH_EXECUTION_STATUSES,
  isSearchEntityType,
  normalizeSearchTerm,
  toSearchDestinationOutcome,
  type GlobalSearchResult,
  type SearchEntityType,
  type SearchExecutionStatus,
  type SearchFilterState,
  type SearchPanelFeedback,
  type SearchProjectOption,
  type SearchResultItem,
} from '@/modules/search';
import { GlobalSearchPanel } from '@/modules/search/presentation';
import { asEntityId, asProjectId, isUuid } from '@/shared/kernel';
import { resolveTaskPageErrorMessageId } from './task-page-helpers';
import { TaskPageStatusView } from './task-page-status-view';

function parseSearchFiltersFromParams(searchParams: URLSearchParams): SearchFilterState {
  const term = searchParams.get('q') ?? '';
  const typeParam = searchParams.get('type');
  const projectParam = searchParams.get('projectId');
  const archivedParam = searchParams.get('archived');

  const entityTypes: SearchEntityType[] =
    typeParam !== null && isSearchEntityType(typeParam) ? [typeParam] : [];

  const projectId =
    projectParam !== null && isUuid(projectParam) ? asProjectId(projectParam) : undefined;

  return {
    term,
    entityTypes,
    ...(projectId !== undefined ? { projectId } : {}),
    includeArchived: archivedParam === '1' || archivedParam === 'true',
    limitPerType: DEFAULT_SEARCH_LIMIT_PER_TYPE,
  };
}

interface SearchExecutionState {
  readonly queryKey: string | null;
  readonly status: SearchExecutionStatus;
  readonly result: GlobalSearchResult | null;
}

const INITIAL_EXECUTION_STATE: SearchExecutionState = {
  queryKey: null,
  status: SEARCH_EXECUTION_STATUSES.IDLE,
  result: null,
};

function buildSearchQueryKey(userId: string, orgId: string, filters: SearchFilterState): string {
  return JSON.stringify({
    userId,
    orgId,
    term: normalizeSearchTerm(filters.term),
    entityTypes: filters.entityTypes,
    projectId: filters.projectId ?? '',
    includeArchived: filters.includeArchived,
    limitPerType: filters.limitPerType,
  });
}

export function SearchPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { can } = usePermission();

  const urlKey = searchParams.toString();
  const urlFilters = useMemo(
    () => parseSearchFiltersFromParams(new URLSearchParams(urlKey)),
    [urlKey],
  );

  const [draftState, setDraftState] = useState<{
    readonly sourceUrlKey: string;
    readonly filters: SearchFilterState;
  }>(() => ({
    sourceUrlKey: urlKey,
    filters: urlFilters,
  }));

  const [projectOptions, setProjectOptions] = useState<readonly SearchProjectOption[]>([]);
  const [executionState, setExecutionState] =
    useState<SearchExecutionState>(INITIAL_EXECUTION_STATE);
  const [manualRefreshNonce, setManualRefreshNonce] = useState<number>(0);
  const [feedback, setFeedback] = useState<SearchPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const filters = draftState.sourceUrlKey === urlKey ? draftState.filters : urlFilters;

  const canExecuteSearch =
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.SEARCH_EXECUTE, {
      kind: 'SEARCH',
      id: asEntityId(activeOrganization.id),
      exists: true,
      organizationId: activeOrganization.id,
    });

  const activeQueryKey =
    user !== null && activeOrganization !== null && canExecuteSearch
      ? `${buildSearchQueryKey(user.id, activeOrganization.id, urlFilters)}:${manualRefreshNonce}`
      : null;

  const normalizedUrlTerm = normalizeSearchTerm(urlFilters.term);

  const runSearchForFilters = useCallback(
    async (
      targetFilters: SearchFilterState,
      targetQueryKey: string,
      options: { readonly clearFeedback?: boolean } = {},
    ) => {
      if (user === null || activeOrganization === null || !canExecuteSearch) {
        return;
      }

      if (options.clearFeedback !== false) {
        setFeedback(null);
      }
      try {
        const searchResult = await services.search.search(user.id, activeOrganization.id, {
          term: targetFilters.term,
          ...(targetFilters.entityTypes.length > 0
            ? { entityTypes: targetFilters.entityTypes }
            : {}),
          ...(targetFilters.projectId !== undefined ? { projectId: targetFilters.projectId } : {}),
          includeArchived: targetFilters.includeArchived,
          limitPerType: targetFilters.limitPerType,
        });

        setExecutionState({
          queryKey: targetQueryKey,
          status:
            searchResult.totalCount > 0
              ? SEARCH_EXECUTION_STATUSES.READY
              : SEARCH_EXECUTION_STATUSES.EMPTY,
          result: searchResult,
        });
        setAnnouncement(
          searchResult.totalCount > 0
            ? intl.formatMessage(
                { id: 'search.states.resultsCount' },
                { count: searchResult.totalCount },
              )
            : intl.formatMessage({ id: 'search.states.emptyTitle' }),
        );
      } catch (error) {
        setExecutionState({
          queryKey: targetQueryKey,
          status: SEARCH_EXECUTION_STATUSES.ERROR,
          result: null,
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
        });
      }
    },
    [activeOrganization, canExecuteSearch, intl, services.search, user],
  );

  useEffect(() => {
    if (user === null || activeOrganization === null || !canExecuteSearch) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;

    async function loadProjects() {
      const projects = await services.projects
        .listProjects(actorUserId, targetOrgId, { includeArchived: true })
        .catch(() => []);
      if (!isActive) {
        return;
      }
      setProjectOptions(
        projects.map((project) => ({
          id: project.id,
          name: project.name,
          isArchived: project.status === 'ARCHIVED' || project.archivedAt !== undefined,
        })),
      );
    }

    void loadProjects();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, canExecuteSearch, services.projects, user]);

  useEffect(() => {
    if (
      user === null ||
      activeOrganization === null ||
      !canExecuteSearch ||
      activeQueryKey === null ||
      normalizedUrlTerm.length < MIN_SEARCH_TERM_LENGTH
    ) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = activeQueryKey;

    async function loadSearchResults() {
      try {
        const searchResult = await services.search.search(actorUserId, targetOrgId, {
          term: urlFilters.term,
          ...(urlFilters.entityTypes.length > 0 ? { entityTypes: urlFilters.entityTypes } : {}),
          ...(urlFilters.projectId !== undefined ? { projectId: urlFilters.projectId } : {}),
          includeArchived: urlFilters.includeArchived,
          limitPerType: urlFilters.limitPerType,
        });
        if (!isActive) {
          return;
        }
        setExecutionState({
          queryKey: targetKey,
          status:
            searchResult.totalCount > 0
              ? SEARCH_EXECUTION_STATUSES.READY
              : SEARCH_EXECUTION_STATUSES.EMPTY,
          result: searchResult,
        });
        setAnnouncement(
          searchResult.totalCount > 0
            ? intl.formatMessage(
                { id: 'search.states.resultsCount' },
                { count: searchResult.totalCount },
              )
            : intl.formatMessage({ id: 'search.states.emptyTitle' }),
        );
      } catch (error) {
        if (!isActive) {
          return;
        }
        setExecutionState({
          queryKey: targetKey,
          status: SEARCH_EXECUTION_STATUSES.ERROR,
          result: null,
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
        });
      }
    }

    void loadSearchResults();

    return () => {
      isActive = false;
    };
  }, [
    activeOrganization,
    activeQueryKey,
    canExecuteSearch,
    intl,
    normalizedUrlTerm,
    services.search,
    urlFilters,
    user,
  ]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'search.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return <TaskPageStatusView kind="no-org" headingId="search-no-org-heading" headingText="" />;
  }

  let effectiveStatus: SearchExecutionStatus = SEARCH_EXECUTION_STATUSES.IDLE;
  let effectiveResult: GlobalSearchResult | null = null;

  if (normalizedUrlTerm.length === 0) {
    effectiveStatus = SEARCH_EXECUTION_STATUSES.IDLE;
  } else if (normalizedUrlTerm.length < MIN_SEARCH_TERM_LENGTH) {
    effectiveStatus = SEARCH_EXECUTION_STATUSES.TOO_SHORT;
  } else if (activeQueryKey !== null && executionState.queryKey === activeQueryKey) {
    effectiveStatus = executionState.status;
    effectiveResult = executionState.result;
  } else if (canExecuteSearch) {
    effectiveStatus = SEARCH_EXECUTION_STATUSES.LOADING;
  }

  const syncParamsFromFilters = (nextFilters: SearchFilterState) => {
    const nextParams = new URLSearchParams();
    if (nextFilters.term.trim().length > 0) {
      nextParams.set('q', nextFilters.term.trim());
    }
    if (nextFilters.entityTypes.length === 1 && nextFilters.entityTypes[0] !== undefined) {
      nextParams.set('type', nextFilters.entityTypes[0]);
    }
    if (nextFilters.projectId !== undefined) {
      nextParams.set('projectId', nextFilters.projectId);
    }
    if (nextFilters.includeArchived) {
      nextParams.set('archived', '1');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const handleSubmitSearch = async (submittedFilters: SearchFilterState) => {
    setFeedback(null);
    const nextNonce = manualRefreshNonce + 1;
    setManualRefreshNonce(nextNonce);
    syncParamsFromFilters(submittedFilters);

    const normalized = normalizeSearchTerm(submittedFilters.term);
    if (normalized.length < MIN_SEARCH_TERM_LENGTH) {
      setAnnouncement(
        normalized.length > 0
          ? intl.formatMessage(
              { id: 'search.states.tooShortNotice' },
              { min: MIN_SEARCH_TERM_LENGTH },
            )
          : '',
      );
      return;
    }

    const nextKey = `${buildSearchQueryKey(user.id, activeOrganization.id, submittedFilters)}:${nextNonce}`;
    await runSearchForFilters(submittedFilters, nextKey);
  };

  const handleClearSearch = () => {
    const emptyFilters: SearchFilterState = {
      term: '',
      entityTypes: [],
      includeArchived: false,
      limitPerType: DEFAULT_SEARCH_LIMIT_PER_TYPE,
    };
    setDraftState({ sourceUrlKey: '', filters: emptyFilters });
    setFeedback(null);
    setExecutionState(INITIAL_EXECUTION_STATE);
    setAnnouncement('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const handleSelectResult = async (item: SearchResultItem) => {
    const itemKey = `${item.entityType}:${item.entityId}`;
    setFeedback(null);
    setResolvingKey(itemKey);
    try {
      const resolution = await services.search.resolveSearchResultAccess(
        user.id,
        activeOrganization.id,
        {
          entityType: item.entityType,
          entityId: item.entityId,
        },
      );
      const outcome = toSearchDestinationOutcome(resolution);
      if (outcome.allowed) {
        void navigate(outcome.targetRoute);
        return;
      }

      const message = intl.formatMessage({
        id:
          outcome.reason === SEARCH_ACCESS_DENIED_REASONS.RESOURCE_NOT_FOUND
            ? 'search.feedback.destinationNotFound'
            : 'search.feedback.destinationDenied',
      });
      setFeedback({ type: 'warning', message });
      setAnnouncement(message);
      const nextNonce = manualRefreshNonce + 1;
      setManualRefreshNonce(nextNonce);
      await runSearchForFilters(
        urlFilters,
        `${buildSearchQueryKey(user.id, activeOrganization.id, urlFilters)}:${nextNonce}`,
        { clearFeedback: false },
      );
    } catch (error) {
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolveTaskPageErrorMessageId(error) }),
      });
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <GlobalSearchPanel
      organizationName={activeOrganization.name}
      isDemoOrganization={activeOrganization.isDemo}
      canExecuteSearch={canExecuteSearch}
      filters={filters}
      projectOptions={projectOptions}
      status={effectiveStatus}
      result={effectiveResult}
      feedback={feedback}
      announcement={announcement}
      resolvingKey={resolvingKey}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onChangeFilters={(next) =>
        setDraftState({
          sourceUrlKey: urlKey,
          filters: next,
        })
      }
      onSubmitSearch={handleSubmitSearch}
      onClearSearch={handleClearSearch}
      onSelectResult={handleSelectResult}
    />
  );
}

export default SearchPage;
