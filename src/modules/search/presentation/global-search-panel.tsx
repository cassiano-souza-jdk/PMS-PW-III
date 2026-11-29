import {
  IconArrowUpRight,
  IconChevronDown,
  IconChevronRight,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIntl } from 'react-intl';
import type { ProjectId } from '@/shared/kernel';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@/shared/ui';
import {
  MIN_SEARCH_TERM_LENGTH,
  SEARCH_ENTITY_TYPE_LIST,
  SEARCH_EXECUTION_STATUSES,
  type GlobalSearchResult,
  type SearchEntityType,
  type SearchExecutionStatus,
  type SearchFilterState,
  type SearchPanelFeedback,
  type SearchProjectOption,
  type SearchResultItem,
} from '../application/contracts';
import { HighlightedText } from './highlighted-text';
import {
  SEARCH_CONTROL_SELECT_CLASS_NAME,
  SEARCH_ENTITY_TYPE_LABEL_IDS,
} from './search-ui-helpers';

export interface GlobalSearchPanelProps {
  readonly organizationName: string;
  readonly isDemoOrganization?: boolean;
  readonly canExecuteSearch: boolean;
  readonly filters: SearchFilterState;
  readonly projectOptions: readonly SearchProjectOption[];
  readonly status: SearchExecutionStatus;
  readonly result: GlobalSearchResult | null;
  readonly feedback?: SearchPanelFeedback | null;
  readonly announcement?: string;
  readonly resolvingKey?: string | null;
  readonly focusHeadingTrigger?: string;
  readonly onChangeFilters: (next: SearchFilterState) => void;
  readonly onSubmitSearch: (filters: SearchFilterState) => Promise<void>;
  readonly onClearSearch: () => void;
  readonly onSelectResult: (item: SearchResultItem) => Promise<void>;
}

export function GlobalSearchPanel({
  organizationName,
  isDemoOrganization = false,
  canExecuteSearch,
  filters,
  projectOptions,
  status,
  result,
  feedback = null,
  announcement = '',
  resolvingKey = null,
  focusHeadingTrigger,
  onChangeFilters,
  onSubmitSearch,
  onClearSearch,
  onSelectResult,
}: GlobalSearchPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<SearchEntityType>>(
    () => new Set(),
  );

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const handleToggleEntityType = (entityType: SearchEntityType, checked: boolean) => {
    const nextTypes = checked
      ? [...new Set([...filters.entityTypes, entityType])]
      : filters.entityTypes.filter((item) => item !== entityType);

    onChangeFilters({
      ...filters,
      entityTypes: nextTypes,
    });
  };

  const handleToggleGroupCollapsed = (entityType: SearchEntityType) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(entityType)) {
        next.delete(entityType);
      } else {
        next.add(entityType);
      }
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await onSubmitSearch(filters);
  };

  return (
    <section aria-labelledby="search-page-heading" className="mx-auto w-full max-w-5xl space-y-6">
      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'search.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <IconSearch className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1
            ref={headingRef}
            id="search-page-heading"
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'search.title' })}
          </h1>
          <Badge variant="secondary">{organizationName}</Badge>
          {isDemoOrganization ? (
            <Badge variant="demo">{intl.formatMessage({ id: 'demoBanner.badge' })}</Badge>
          ) : null}
        </div>
        <p className="text-base text-muted-foreground">
          {intl.formatMessage({ id: 'search.subtitle' })}
        </p>
      </header>

      {!canExecuteSearch ? (
        <Alert variant="warning" role="alert">
          <AlertDescription>{intl.formatMessage({ id: 'search.noPermission' })}</AlertDescription>
        </Alert>
      ) : (
        <>
          <Alert variant="info">
            <AlertDescription>
              {intl.formatMessage({ id: 'search.feedback.internalNotesExcludedNotice' })}
            </AlertDescription>
          </Alert>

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
              role={
                feedback.type === 'destructive' || feedback.type === 'warning' ? 'alert' : 'status'
              }
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{intl.formatMessage({ id: 'search.input.label' })}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="search-page-term-input">
                      {intl.formatMessage({ id: 'search.input.label' })}
                    </Label>
                    <Input
                      id="search-page-term-input"
                      type="search"
                      value={filters.term}
                      aria-describedby="search-page-shortcut-help"
                      placeholder={intl.formatMessage({ id: 'search.input.placeholder' })}
                      onChange={(event) =>
                        onChangeFilters({
                          ...filters,
                          term: event.target.value,
                        })
                      }
                    />
                  </div>

                  <Button
                    type="submit"
                    disabled={status === SEARCH_EXECUTION_STATUSES.LOADING}
                    className="min-h-[44px] gap-2"
                  >
                    <IconSearch className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'search.input.submitAction' })}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={status === SEARCH_EXECUTION_STATUSES.LOADING}
                    onClick={onClearSearch}
                    className="min-h-[44px] gap-2"
                  >
                    <IconX className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'search.input.clearAction' })}</span>
                  </Button>
                </div>

                <p id="search-page-shortcut-help" className="text-xs text-muted-foreground">
                  {intl.formatMessage({ id: 'search.input.shortcutHelp' })}
                </p>

                <fieldset className="space-y-3 rounded-md border p-4">
                  <legend className="px-1 text-sm font-semibold text-foreground">
                    {intl.formatMessage({ id: 'search.filters.entityTypesLabel' })}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
                    {SEARCH_ENTITY_TYPE_LIST.map((entityType) => {
                      const isChecked = filters.entityTypes.includes(entityType);
                      const checkboxId = `search-filter-type-${entityType}`;
                      return (
                        <label
                          key={entityType}
                          htmlFor={checkboxId}
                          className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted/40"
                        >
                          <input
                            id={checkboxId}
                            type="checkbox"
                            checked={isChecked}
                            onChange={(event) =>
                              handleToggleEntityType(entityType, event.target.checked)
                            }
                            className="h-4 w-4 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          />
                          <span>
                            {intl.formatMessage({ id: SEARCH_ENTITY_TYPE_LABEL_IDS[entityType] })}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="search-page-project-filter">
                      {intl.formatMessage({ id: 'search.filters.projectLabel' })}
                    </Label>
                    <select
                      id="search-page-project-filter"
                      value={filters.projectId ?? ''}
                      onChange={(event) => {
                        const nextId = event.target.value;
                        onChangeFilters({
                          ...filters,
                          projectId: nextId !== '' ? (nextId as ProjectId) : undefined,
                        });
                      }}
                      className={SEARCH_CONTROL_SELECT_CLASS_NAME}
                    >
                      <option value="">
                        {intl.formatMessage({ id: 'search.filters.allProjectsOption' })}
                      </option>
                      {projectOptions.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label
                    htmlFor="search-page-include-archived"
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted/40"
                  >
                    <input
                      id="search-page-include-archived"
                      type="checkbox"
                      checked={filters.includeArchived}
                      onChange={(event) =>
                        onChangeFilters({
                          ...filters,
                          includeArchived: event.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    />
                    <span>{intl.formatMessage({ id: 'search.filters.includeArchivedLabel' })}</span>
                  </label>
                </div>
              </form>
            </CardContent>
          </Card>

          {status === SEARCH_EXECUTION_STATUSES.IDLE ? (
            <Card>
              <CardContent className="py-8 text-center space-y-2">
                <h2 className="text-lg font-semibold text-foreground">
                  {intl.formatMessage({ id: 'search.states.idleTitle' })}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'search.states.idleDescription' })}
                </p>
              </CardContent>
            </Card>
          ) : null}

          {status === SEARCH_EXECUTION_STATUSES.TOO_SHORT ? (
            <Alert variant="info" role="status">
              <AlertDescription>
                {intl.formatMessage(
                  { id: 'search.states.tooShortNotice' },
                  { min: MIN_SEARCH_TERM_LENGTH },
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          {status === SEARCH_EXECUTION_STATUSES.LOADING ? (
            <p role="status" className="py-4 text-sm text-muted-foreground">
              {intl.formatMessage({ id: 'search.states.loading' })}
            </p>
          ) : null}

          {status === SEARCH_EXECUTION_STATUSES.EMPTY ? (
            <Card>
              <CardContent className="py-8 text-center space-y-2">
                <h2 className="text-lg font-semibold text-foreground">
                  {intl.formatMessage({ id: 'search.states.emptyTitle' })}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'search.states.emptyDescription' })}
                </p>
              </CardContent>
            </Card>
          ) : null}

          {status === SEARCH_EXECUTION_STATUSES.READY && result !== null ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="secondary">
                  {intl.formatMessage(
                    { id: 'search.states.resultsCount' },
                    { count: result.totalCount },
                  )}
                </Badge>
              </div>

              {result.groups.map((group) => {
                const groupHeadingId = `search-group-heading-${group.entityType}`;
                const groupLabel = intl.formatMessage({
                  id: SEARCH_ENTITY_TYPE_LABEL_IDS[group.entityType],
                });
                const isCollapsed = collapsedGroups.has(group.entityType);

                return (
                  <section
                    key={group.entityType}
                    aria-labelledby={groupHeadingId}
                    className="space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                      <div className="flex items-center gap-2">
                        <h2 id={groupHeadingId} className="text-lg font-semibold text-foreground">
                          {groupLabel}
                        </h2>
                        <Badge variant="outline">
                          {intl.formatMessage(
                            { id: 'search.states.groupCount' },
                            { count: group.totalCount },
                          )}
                        </Badge>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-expanded={!isCollapsed}
                        aria-label={intl.formatMessage(
                          { id: 'search.states.toggleGroupAction' },
                          { group: groupLabel },
                        )}
                        onClick={() => handleToggleGroupCollapsed(group.entityType)}
                        className="min-h-[44px]"
                      >
                        {isCollapsed ? (
                          <IconChevronRight className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <IconChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    </div>

                    {!isCollapsed ? (
                      <ul className="space-y-3">
                        {group.items.map((item) => {
                          const itemKey = `${item.entityType}:${item.entityId}`;
                          const isResolving = resolvingKey === itemKey;

                          return (
                            <li key={itemKey}>
                              <Card>
                                <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
                                  <div className="min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <h3 className="text-base font-semibold text-foreground">
                                        <HighlightedText
                                          text={item.title}
                                          normalizedTerm={result.normalizedTerm}
                                        />
                                      </h3>
                                      {item.isArchived ? (
                                        <Badge variant="outline">
                                          {intl.formatMessage({
                                            id: 'search.states.archivedBadge',
                                          })}
                                        </Badge>
                                      ) : null}
                                    </div>
                                    {item.snippet !== undefined ? (
                                      <p className="text-sm text-muted-foreground">
                                        <HighlightedText
                                          text={item.snippet}
                                          normalizedTerm={result.normalizedTerm}
                                        />
                                      </p>
                                    ) : null}
                                  </div>

                                  <Button
                                    type="button"
                                    variant="outline"
                                    disabled={isResolving}
                                    onClick={() => void onSelectResult(item)}
                                    className="min-h-[44px] shrink-0 gap-1.5"
                                  >
                                    <IconArrowUpRight className="h-4 w-4" aria-hidden="true" />
                                    <span>
                                      {intl.formatMessage({ id: 'search.actions.openResult' })}
                                    </span>
                                  </Button>
                                </CardContent>
                              </Card>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
