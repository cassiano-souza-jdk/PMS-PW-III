import { IconFilterOff, IconRestore, IconTrash, IconTrashX } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import type { ProjectId } from '@/shared/kernel';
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
  TRASH_ENTITY_TYPE_LIST,
  TRASH_VIEW_SCOPES,
  deriveTrashItemActionCapabilities,
  type TrashEntityType,
  type TrashFilterState,
  type TrashItemSummary,
  type TrashPanelFeedback,
  type TrashProjectOption,
  type TrashScopeBannerState,
} from '../application/contracts';
import {
  TRASH_ENTITY_TYPE_LABEL_IDS,
  TRASH_ROLE_LABEL_IDS,
  TRASH_SCOPE_BANNER_LABEL_IDS,
  TRASH_SELECT_CLASS_NAME,
  getTrashItemKey,
} from './trash-ui-helpers';

export interface TrashManagementPanelProps {
  readonly organizationName: string;
  readonly scopeBanner: TrashScopeBannerState;
  readonly items: readonly TrashItemSummary[];
  readonly projectOptions: readonly TrashProjectOption[];
  readonly filters: TrashFilterState;
  readonly canAttemptRestoreByKey: Readonly<Record<string, boolean>>;
  readonly canAttemptPurgeByKey: Readonly<Record<string, boolean>>;
  readonly itemErrorByKey: Readonly<Record<string, string>>;
  readonly requiresReinforcedConfirmation: boolean;
  readonly isLoading: boolean;
  readonly busyItemKey: string | null;
  readonly busyAction: 'restore' | 'purge' | null;
  readonly feedback: TrashPanelFeedback | null;
  readonly announcement: string;
  readonly focusHeadingTrigger?: string;
  readonly onChangeFilters: (next: TrashFilterState) => void;
  readonly onClearFilters: () => void;
  readonly onRestoreItem: (item: TrashItemSummary) => Promise<void>;
  readonly onPurgeItem: (input: {
    readonly item: TrashItemSummary;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }) => Promise<boolean>;
}

export function TrashManagementPanel({
  organizationName,
  scopeBanner,
  items,
  projectOptions,
  filters,
  canAttemptRestoreByKey,
  canAttemptPurgeByKey,
  itemErrorByKey,
  requiresReinforcedConfirmation,
  isLoading,
  busyItemKey,
  busyAction,
  feedback,
  announcement,
  focusHeadingTrigger,
  onChangeFilters,
  onClearFilters,
  onRestoreItem,
  onPurgeItem,
}: TrashManagementPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const purgeCheckboxRef = useRef<HTMLInputElement | null>(null);

  const headingId = useId();
  const entityTypeSelectId = useId();
  const projectSelectId = useId();
  const searchInputId = useId();
  const purgeModalTitleId = useId();
  const purgeModalDescriptionId = useId();
  const purgeCheckboxId = useId();
  const purgePhraseId = useId();
  const purgePhraseHintId = useId();
  const purgePhraseErrorId = useId();
  const purgeReasonId = useId();

  const [purgeTarget, setPurgeTarget] = useState<TrashItemSummary | null>(null);
  const [purgeConfirmed, setPurgeConfirmed] = useState<boolean>(false);
  const [purgeTypedPhrase, setPurgeTypedPhrase] = useState<string>('');
  const [purgeReason, setPurgeReason] = useState<string>('');

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const roleLabel = intl.formatMessage({ id: TRASH_ROLE_LABEL_IDS[scopeBanner.actorRole] });
  const isRestricted = scopeBanner.scope === TRASH_VIEW_SCOPES.RESTRICTED;
  const expectedPhrase = intl.formatMessage({ id: 'trash.purgeModal.phraseExpected' });
  const isPurgePhraseValid =
    !requiresReinforcedConfirmation ||
    purgeTypedPhrase.trim().toUpperCase() === expectedPhrase.trim().toUpperCase();
  const showPurgePhraseError =
    requiresReinforcedConfirmation && purgeTypedPhrase.trim().length > 0 && !isPurgePhraseValid;

  const openPurgeModal = (item: TrashItemSummary) => {
    setPurgeConfirmed(false);
    setPurgeTypedPhrase('');
    setPurgeReason('');
    setPurgeTarget(item);
  };

  const closePurgeModal = () => {
    if (busyAction === 'purge') {
      return;
    }
    setPurgeTarget(null);
  };

  const handleConfirmPurge = async () => {
    if (purgeTarget === null || !purgeConfirmed || !isPurgePhraseValid || busyAction === 'purge') {
      return;
    }
    const trimmed = purgeReason.trim();
    const ok = await onPurgeItem({
      item: purgeTarget,
      confirmedExplicitly: true,
      ...(trimmed.length > 0 ? { reason: trimmed } : {}),
    });
    if (ok) {
      setPurgeTarget(null);
    }
  };

  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-5xl space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight text-foreground focus:outline-none sm:text-4xl"
          >
            {intl.formatMessage({ id: 'trash.title' })}
          </h1>
          <Badge variant="outline">{organizationName}</Badge>
          <Badge variant="secondary">{roleLabel}</Badge>
        </div>
        <p className="max-w-3xl text-base text-muted-foreground">
          {intl.formatMessage({ id: 'trash.subtitle' })}
        </p>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'trash.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <Alert variant={isRestricted ? 'warning' : 'info'}>
        <AlertDescription className="space-y-1">
          <p>{intl.formatMessage({ id: TRASH_SCOPE_BANNER_LABEL_IDS[scopeBanner.scope] })}</p>
          <p className="text-xs">
            {scopeBanner.retentionDays !== null
              ? intl.formatMessage(
                  { id: 'trash.retentionNotice.daysConfigured' },
                  { days: scopeBanner.retentionDays },
                )
              : intl.formatMessage({ id: 'trash.retentionNotice.manualOnly' })}
          </p>
        </AlertDescription>
      </Alert>

      {feedback !== null ? (
        <Alert variant={feedback.type} role={feedback.type === 'destructive' ? 'alert' : 'status'}>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}

      {isRestricted ? (
        <Alert variant="warning" role="alert">
          <AlertDescription>{intl.formatMessage({ id: 'trash.noPermission' })}</AlertDescription>
        </Alert>
      ) : (
        <>
          <Card>
            <CardContent className="grid grid-cols-1 gap-4 pt-6 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor={entityTypeSelectId}>
                  {intl.formatMessage({ id: 'trash.filters.entityTypeLabel' })}
                </Label>
                <select
                  id={entityTypeSelectId}
                  value={filters.entityType ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    onChangeFilters({
                      ...filters,
                      entityType: value === '' ? undefined : (value as TrashEntityType),
                    });
                  }}
                  className={TRASH_SELECT_CLASS_NAME}
                >
                  <option value="">
                    {intl.formatMessage({ id: 'trash.filters.allTypesOption' })}
                  </option>
                  {TRASH_ENTITY_TYPE_LIST.map((entityType) => (
                    <option key={entityType} value={entityType}>
                      {intl.formatMessage({ id: TRASH_ENTITY_TYPE_LABEL_IDS[entityType] })}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={projectSelectId}>
                  {intl.formatMessage({ id: 'trash.filters.projectLabel' })}
                </Label>
                <select
                  id={projectSelectId}
                  value={filters.projectId ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    onChangeFilters({
                      ...filters,
                      projectId: value === '' ? undefined : (value as ProjectId),
                    });
                  }}
                  className={TRASH_SELECT_CLASS_NAME}
                >
                  <option value="">
                    {intl.formatMessage({ id: 'trash.filters.allProjectsOption' })}
                  </option>
                  {projectOptions.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={searchInputId}>
                  {intl.formatMessage({ id: 'trash.filters.searchLabel' })}
                </Label>
                <Input
                  id={searchInputId}
                  type="search"
                  value={filters.searchText}
                  onChange={(event) =>
                    onChangeFilters({
                      ...filters,
                      searchText: event.target.value,
                    })
                  }
                  placeholder={intl.formatMessage({ id: 'trash.filters.searchPlaceholder' })}
                />
              </div>

              <div className="flex items-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClearFilters}
                  className="min-h-[44px] w-full"
                >
                  <IconFilterOff className="h-4 w-4" aria-hidden="true" />
                  <span>{intl.formatMessage({ id: 'trash.filters.clearAction' })}</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <IconTrash className="h-5 w-5 text-primary" aria-hidden="true" />
                <CardTitle className="text-xl">
                  {intl.formatMessage({ id: 'trash.title' })}
                </CardTitle>
              </div>
              <CardDescription>{intl.formatMessage({ id: 'trash.subtitle' })}</CardDescription>
            </CardHeader>

            <CardContent>
              {isLoading ? (
                <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : items.length === 0 ? (
                <Alert variant="info">
                  <AlertTitle>{intl.formatMessage({ id: 'trash.list.emptyTitle' })}</AlertTitle>
                  <AlertDescription>
                    {intl.formatMessage({ id: 'trash.list.emptyDescription' })}
                  </AlertDescription>
                </Alert>
              ) : (
                <ul className="space-y-3">
                  {items.map((item) => {
                    const itemKey = getTrashItemKey(item);
                    const canAttemptRestore = canAttemptRestoreByKey[itemKey] === true;
                    const canAttemptPurge = canAttemptPurgeByKey[itemKey] === true;
                    const capabilities = deriveTrashItemActionCapabilities(item, {
                      canAttemptRestore,
                      canAttemptPurge,
                    });
                    const isItemBusy = busyItemKey === itemKey;
                    const itemError = itemErrorByKey[itemKey];
                    const hasParentBlockedPrecondition =
                      item.parentExists === false ||
                      item.parentDeleted === true ||
                      item.parentArchived === true;

                    return (
                      <li key={itemKey} className="space-y-3 rounded-lg border p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="secondary">
                                {intl.formatMessage({
                                  id: TRASH_ENTITY_TYPE_LABEL_IDS[item.entityType],
                                })}
                              </Badge>
                              <h3 className="text-base font-semibold text-foreground">
                                {item.title}
                              </h3>
                            </div>

                            {item.subtitle !== undefined ? (
                              <p className="text-xs text-muted-foreground">{item.subtitle}</p>
                            ) : null}

                            <p className="text-xs text-muted-foreground">
                              {intl.formatMessage(
                                { id: 'trash.list.deletedAtLabel' },
                                {
                                  date: intl.formatDate(item.deletedAt, {
                                    dateStyle: 'short',
                                    timeStyle: 'medium',
                                  }),
                                },
                              )}
                            </p>

                            {item.deletionReason !== undefined ? (
                              <p className="text-xs text-muted-foreground">
                                {intl.formatMessage(
                                  { id: 'trash.list.deletionReasonLabel' },
                                  { reason: item.deletionReason },
                                )}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {canAttemptRestore ? (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={isItemBusy || busyAction !== null}
                                onClick={() => void onRestoreItem(item)}
                                className="min-h-[44px]"
                              >
                                <IconRestore className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {intl.formatMessage({
                                    id:
                                      isItemBusy && busyAction === 'restore'
                                        ? 'trash.actions.restoring'
                                        : 'trash.actions.restore',
                                  })}
                                </span>
                              </Button>
                            ) : null}

                            {canAttemptPurge ? (
                              <Button
                                type="button"
                                variant="destructive"
                                disabled={isItemBusy || busyAction !== null}
                                onClick={() => openPurgeModal(item)}
                                className="min-h-[44px]"
                              >
                                <IconTrashX className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {intl.formatMessage({
                                    id:
                                      isItemBusy && busyAction === 'purge'
                                        ? 'trash.actions.purging'
                                        : 'trash.actions.purge',
                                  })}
                                </span>
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {hasParentBlockedPrecondition ? (
                          <Alert variant="warning">
                            <AlertDescription>
                              {intl.formatMessage({ id: 'trash.list.parentBlockedWarning' })}
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        {!capabilities.canPurge && (item.activeDependentCount ?? 0) > 0 ? (
                          <Alert variant="warning">
                            <AlertDescription>
                              {intl.formatMessage(
                                { id: 'trash.list.dependentsWarning' },
                                { count: item.activeDependentCount ?? 0 },
                              )}
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        {!capabilities.canPurge && (item.historicalReferenceCount ?? 0) > 0 ? (
                          <Alert variant="warning">
                            <AlertDescription>
                              {intl.formatMessage(
                                { id: 'trash.list.historicalRefsWarning' },
                                { count: item.historicalReferenceCount ?? 0 },
                              )}
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        {itemError !== undefined ? (
                          <Alert variant="destructive" role="alert">
                            <AlertDescription>{itemError}</AlertDescription>
                          </Alert>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ModalDialog
        isOpen={purgeTarget !== null}
        titleId={purgeModalTitleId}
        descriptionId={purgeModalDescriptionId}
        title={intl.formatMessage({ id: 'trash.purgeModal.title' })}
        description={
          purgeTarget !== null
            ? intl.formatMessage(
                { id: 'trash.purgeModal.description' },
                { title: purgeTarget.title },
              )
            : undefined
        }
        closeLabel={intl.formatMessage({ id: 'trash.purgeModal.cancelAction' })}
        isBusy={busyAction === 'purge'}
        initialFocusRef={purgeCheckboxRef}
        onClose={closePurgeModal}
      >
        <div className="space-y-4">
          <label
            htmlFor={purgeCheckboxId}
            className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-input p-3 text-sm"
          >
            <input
              ref={purgeCheckboxRef}
              id={purgeCheckboxId}
              type="checkbox"
              checked={purgeConfirmed}
              disabled={busyAction === 'purge'}
              onChange={(event) => setPurgeConfirmed(event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span>{intl.formatMessage({ id: 'trash.purgeModal.checkboxLabel' })}</span>
          </label>

          {requiresReinforcedConfirmation ? (
            <div className="space-y-1.5">
              <Label htmlFor={purgePhraseId} required>
                {intl.formatMessage(
                  { id: 'trash.purgeModal.phraseLabel' },
                  { phrase: expectedPhrase },
                )}
              </Label>
              <Input
                id={purgePhraseId}
                type="text"
                value={purgeTypedPhrase}
                disabled={busyAction === 'purge'}
                aria-invalid={showPurgePhraseError}
                aria-describedby={
                  showPurgePhraseError
                    ? `${purgePhraseHintId} ${purgePhraseErrorId}`
                    : purgePhraseHintId
                }
                onChange={(event) => setPurgeTypedPhrase(event.target.value)}
                placeholder={intl.formatMessage({
                  id: 'trash.purgeModal.phrasePlaceholder',
                })}
              />
              <p id={purgePhraseHintId} className="text-xs text-muted-foreground">
                {intl.formatMessage(
                  { id: 'trash.purgeModal.phraseHint' },
                  { phrase: expectedPhrase },
                )}
              </p>
              {showPurgePhraseError ? (
                <p
                  id={purgePhraseErrorId}
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {intl.formatMessage(
                    { id: 'trash.purgeModal.phraseMismatchError' },
                    { phrase: expectedPhrase },
                  )}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={purgeReasonId}>
              {intl.formatMessage({ id: 'trash.purgeModal.reasonLabel' })}
            </Label>
            <Input
              id={purgeReasonId}
              type="text"
              maxLength={500}
              value={purgeReason}
              disabled={busyAction === 'purge'}
              onChange={(event) => setPurgeReason(event.target.value)}
              placeholder={intl.formatMessage({ id: 'trash.purgeModal.reasonPlaceholder' })}
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={busyAction === 'purge'}
              onClick={closePurgeModal}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'trash.purgeModal.cancelAction' })}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!purgeConfirmed || !isPurgePhraseValid || busyAction === 'purge'}
              onClick={() => void handleConfirmPurge()}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'trash.purgeModal.confirmAction' })}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </section>
  );
}
