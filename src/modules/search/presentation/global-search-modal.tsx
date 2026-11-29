import { IconArrowUpRight, IconSearch, IconX } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import { Alert, AlertDescription, Badge, Button, Input, Label, ModalDialog, cn } from '@/shared/ui';
import {
  MIN_SEARCH_TERM_LENGTH,
  SEARCH_ACCESS_DENIED_REASONS,
  SEARCH_ENTITY_TYPE_LIST,
  SEARCH_EXECUTION_STATUSES,
  normalizeSearchTerm,
  toSearchDestinationOutcome,
  type GlobalSearchResult,
  type ResolveSearchResultAccessInput,
  type SearchEntityType,
  type SearchExecutionStatus,
  type SearchPanelFeedback,
  type SearchQuery,
  type SearchResultAccessResolution,
  type SearchResultItem,
} from '../application/contracts';
import { HighlightedText } from './highlighted-text';
import {
  SEARCH_CONTROL_SELECT_CLASS_NAME,
  SEARCH_ENTITY_TYPE_LABEL_IDS,
  buildSearchPageHref,
} from './search-ui-helpers';

export interface GlobalSearchModalProps {
  readonly isOpen: boolean;
  readonly canExecuteSearch: boolean;
  readonly onClose: () => void;
  readonly onSearch: (query: SearchQuery) => Promise<GlobalSearchResult>;
  readonly onResolveDestination: (
    input: ResolveSearchResultAccessInput,
  ) => Promise<SearchResultAccessResolution>;
  readonly onNavigateToRoute: (route: string) => void;
}

const MODAL_DEBOUNCE_MS = 200;

export function GlobalSearchModal({
  isOpen,
  canExecuteSearch,
  onClose,
  onSearch,
  onResolveDestination,
  onNavigateToRoute,
}: GlobalSearchModalProps) {
  const intl = useIntl();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestCounterRef = useRef<number>(0);

  const [term, setTerm] = useState<string>('');
  const [selectedEntityType, setSelectedEntityType] = useState<SearchEntityType | ''>('');
  const [status, setStatus] = useState<SearchExecutionStatus>(SEARCH_EXECUTION_STATUSES.IDLE);
  const [result, setResult] = useState<GlobalSearchResult | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [isResolvingDestination, setIsResolvingDestination] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<SearchPanelFeedback | null>(null);

  const flatItems = useMemo<readonly SearchResultItem[]>(() => {
    if (result === null) {
      return [];
    }
    return result.groups.flatMap((group) => group.items);
  }, [result]);

  const executeQuery = useCallback(
    async (rawTerm: string, entityTypeFilter: SearchEntityType | '') => {
      if (!canExecuteSearch) {
        return;
      }

      const normalized = normalizeSearchTerm(rawTerm);
      if (normalized.length === 0) {
        requestCounterRef.current += 1;
        setStatus(SEARCH_EXECUTION_STATUSES.IDLE);
        setResult(null);
        setActiveIndex(-1);
        return;
      }

      if (normalized.length < MIN_SEARCH_TERM_LENGTH) {
        requestCounterRef.current += 1;
        setStatus(SEARCH_EXECUTION_STATUSES.TOO_SHORT);
        setResult(null);
        setActiveIndex(-1);
        return;
      }

      const currentRequestId = ++requestCounterRef.current;
      setStatus(SEARCH_EXECUTION_STATUSES.LOADING);
      setFeedback(null);

      try {
        const searchResult = await onSearch({
          term: rawTerm,
          ...(entityTypeFilter !== '' ? { entityTypes: [entityTypeFilter] } : {}),
          includeArchived: false,
          limitPerType: 5,
        });

        if (requestCounterRef.current !== currentRequestId) {
          return;
        }

        setResult(searchResult);
        setActiveIndex(searchResult.totalCount > 0 ? 0 : -1);
        setStatus(
          searchResult.totalCount > 0
            ? SEARCH_EXECUTION_STATUSES.READY
            : SEARCH_EXECUTION_STATUSES.EMPTY,
        );
      } catch {
        if (requestCounterRef.current !== currentRequestId) {
          return;
        }
        setResult(null);
        setActiveIndex(-1);
        setStatus(SEARCH_EXECUTION_STATUSES.ERROR);
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: 'errors.UNEXPECTED_ERROR' }),
        });
      }
    },
    [canExecuteSearch, intl, onSearch],
  );

  useEffect(() => {
    if (!isOpen || !canExecuteSearch) {
      return;
    }

    const normalized = normalizeSearchTerm(term);
    if (normalized.length === 0) {
      return;
    }
    if (normalized.length < MIN_SEARCH_TERM_LENGTH) {
      return;
    }

    const timerId = window.setTimeout(() => {
      void executeQuery(term, selectedEntityType);
    }, MODAL_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [canExecuteSearch, executeQuery, isOpen, selectedEntityType, term]);

  const handleClose = useCallback(() => {
    setFeedback(null);
    onClose();
  }, [onClose]);

  const handleSelectItem = useCallback(
    async (item: SearchResultItem) => {
      setFeedback(null);
      setIsResolvingDestination(true);
      try {
        const resolution = await onResolveDestination({
          entityType: item.entityType,
          entityId: item.entityId,
        });
        const outcome = toSearchDestinationOutcome(resolution);
        if (outcome.allowed) {
          handleClose();
          onNavigateToRoute(outcome.targetRoute);
          return;
        }

        setFeedback({
          type: 'warning',
          message: intl.formatMessage({
            id:
              outcome.reason === SEARCH_ACCESS_DENIED_REASONS.RESOURCE_NOT_FOUND
                ? 'search.feedback.destinationNotFound'
                : 'search.feedback.destinationDenied',
          }),
        });
        void executeQuery(term, selectedEntityType);
      } catch {
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: 'errors.UNEXPECTED_ERROR' }),
        });
      } finally {
        setIsResolvingDestination(false);
      }
    },
    [
      executeQuery,
      handleClose,
      intl,
      onNavigateToRoute,
      onResolveDestination,
      selectedEntityType,
      term,
    ],
  );

  const handleTermChange = (nextTerm: string) => {
    setTerm(nextTerm);
    setFeedback(null);

    const normalized = normalizeSearchTerm(nextTerm);
    if (normalized.length === 0) {
      requestCounterRef.current += 1;
      setStatus(SEARCH_EXECUTION_STATUSES.IDLE);
      setResult(null);
      setActiveIndex(-1);
    } else if (normalized.length < MIN_SEARCH_TERM_LENGTH) {
      requestCounterRef.current += 1;
      setStatus(SEARCH_EXECUTION_STATUSES.TOO_SHORT);
      setResult(null);
      setActiveIndex(-1);
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (flatItems.length === 0) {
        return;
      }
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1 < flatItems.length ? prev + 1 : 0));
      return;
    }

    if (event.key === 'ArrowUp') {
      if (flatItems.length === 0) {
        return;
      }
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 >= 0 ? prev - 1 : flatItems.length - 1));
      return;
    }

    if (event.key === 'Enter') {
      const activeItem = activeIndex >= 0 ? flatItems[activeIndex] : undefined;
      if (activeItem !== undefined && !isResolvingDestination) {
        event.preventDefault();
        void handleSelectItem(activeItem);
        return;
      }
      event.preventDefault();
      void executeQuery(term, selectedEntityType);
    }
  };

  const fullResultsHref = buildSearchPageHref(
    term,
    selectedEntityType !== '' ? selectedEntityType : undefined,
  );

  const liveAnnouncement =
    status === SEARCH_EXECUTION_STATUSES.READY && result !== null
      ? intl.formatMessage({ id: 'search.states.resultsCount' }, { count: result.totalCount })
      : status === SEARCH_EXECUTION_STATUSES.EMPTY
        ? intl.formatMessage({ id: 'search.states.emptyTitle' })
        : '';

  return (
    <ModalDialog
      isOpen={isOpen}
      titleId="global-search-dialog-title"
      title={intl.formatMessage({ id: 'search.modal.title' })}
      descriptionId="global-search-dialog-description"
      description={intl.formatMessage({ id: 'search.modal.description' })}
      closeLabel={intl.formatMessage({ id: 'search.modal.closeAction' })}
      initialFocusRef={inputRef}
      isBusy={isResolvingDestination}
      className="max-w-2xl"
      onClose={handleClose}
    >
      <div className="space-y-4">
        <div
          role="status"
          aria-live="polite"
          aria-label={intl.formatMessage({ id: 'search.liveRegionLabel' })}
          className="sr-only"
        >
          {liveAnnouncement}
        </div>

        {!canExecuteSearch ? (
          <Alert variant="warning" role="alert">
            <AlertDescription>{intl.formatMessage({ id: 'search.noPermission' })}</AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
              <div className="space-y-1.5">
                <Label htmlFor="global-search-modal-input">
                  {intl.formatMessage({ id: 'search.input.label' })}
                </Label>
                <div className="flex gap-2">
                  <Input
                    ref={inputRef}
                    id="global-search-modal-input"
                    type="search"
                    value={term}
                    placeholder={intl.formatMessage({ id: 'search.input.placeholder' })}
                    onChange={(event) => handleTermChange(event.target.value)}
                    onKeyDown={handleInputKeyDown}
                  />
                  {term.length > 0 ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={intl.formatMessage({ id: 'search.input.clearAction' })}
                      onClick={() => handleTermChange('')}
                      className="min-h-[44px] min-w-[44px] shrink-0"
                    >
                      <IconX className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="global-search-modal-type">
                  {intl.formatMessage({ id: 'search.filters.entityTypesLabel' })}
                </Label>
                <select
                  id="global-search-modal-type"
                  value={selectedEntityType}
                  onChange={(event) => {
                    const nextType = event.target.value as SearchEntityType | '';
                    setSelectedEntityType(nextType);
                  }}
                  className={SEARCH_CONTROL_SELECT_CLASS_NAME}
                >
                  <option value="">
                    {intl.formatMessage({ id: 'search.filters.allTypesOption' })}
                  </option>
                  {SEARCH_ENTITY_TYPE_LIST.map((entityType) => (
                    <option key={entityType} value={entityType}>
                      {intl.formatMessage({ id: SEARCH_ENTITY_TYPE_LABEL_IDS[entityType] })}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              {intl.formatMessage({ id: 'search.modal.keyboardHint' })}
            </p>

            {feedback !== null ? (
              <Alert
                variant={feedback.type === 'destructive' ? 'destructive' : 'warning'}
                role="alert"
              >
                <AlertDescription>{feedback.message}</AlertDescription>
              </Alert>
            ) : null}

            <div className="max-h-80 space-y-4 overflow-y-auto pr-1">
              {status === SEARCH_EXECUTION_STATUSES.IDLE ? (
                <Alert variant="info">
                  <AlertDescription>
                    {intl.formatMessage({ id: 'search.states.idleDescription' })}
                  </AlertDescription>
                </Alert>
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
                <div className="rounded-md border border-dashed p-4 text-center space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {intl.formatMessage({ id: 'search.states.emptyTitle' })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {intl.formatMessage({ id: 'search.states.emptyDescription' })}
                  </p>
                </div>
              ) : null}

              {status === SEARCH_EXECUTION_STATUSES.READY && result !== null ? (
                <div className="space-y-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {intl.formatMessage(
                      { id: 'search.states.resultsCount' },
                      { count: result.totalCount },
                    )}
                  </p>

                  {result.groups.map((group) => (
                    <section key={group.entityType} className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {intl.formatMessage({
                            id: SEARCH_ENTITY_TYPE_LABEL_IDS[group.entityType],
                          })}
                        </h3>
                        <Badge variant="outline">
                          {intl.formatMessage(
                            { id: 'search.states.groupCount' },
                            { count: group.totalCount },
                          )}
                        </Badge>
                      </div>

                      <ul className="space-y-1.5">
                        {group.items.map((item) => {
                          const flatIndex = flatItems.findIndex(
                            (candidate) =>
                              candidate.entityType === item.entityType &&
                              candidate.entityId === item.entityId,
                          );
                          const isSelected = flatIndex === activeIndex;

                          return (
                            <li key={`${item.entityType}:${item.entityId}`}>
                              <button
                                type="button"
                                disabled={isResolvingDestination}
                                aria-current={isSelected ? 'true' : undefined}
                                onClick={() => void handleSelectItem(item)}
                                onMouseEnter={() => setActiveIndex(flatIndex)}
                                className={cn(
                                  'flex min-h-[44px] w-full items-start justify-between gap-3 rounded-md border p-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                                  isSelected ? 'border-primary bg-accent/70' : 'bg-background',
                                )}
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm font-medium text-foreground">
                                      <HighlightedText
                                        text={item.title}
                                        normalizedTerm={result.normalizedTerm}
                                      />
                                    </span>
                                    {item.isArchived ? (
                                      <Badge variant="outline">
                                        {intl.formatMessage({ id: 'search.states.archivedBadge' })}
                                      </Badge>
                                    ) : null}
                                  </div>
                                  {item.snippet !== undefined ? (
                                    <p className="line-clamp-2 text-xs text-muted-foreground">
                                      <HighlightedText
                                        text={item.snippet}
                                        normalizedTerm={result.normalizedTerm}
                                      />
                                    </p>
                                  ) : null}
                                </div>

                                <IconArrowUpRight
                                  className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">
                {intl.formatMessage({ id: 'search.feedback.internalNotesExcludedNotice' })}
              </p>
              <Button asChild variant="outline" className="min-h-[44px] gap-2">
                <Link to={fullResultsHref} onClick={handleClose}>
                  <IconSearch className="h-4 w-4" aria-hidden="true" />
                  <span>{intl.formatMessage({ id: 'search.modal.viewFullResultsLink' })}</span>
                </Link>
              </Button>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
}
