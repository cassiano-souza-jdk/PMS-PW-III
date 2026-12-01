import {
  IconBook,
  IconChevronDown,
  IconChevronUp,
  IconFilterOff,
  IconHelpCircle,
  IconInfoCircle,
  IconSearch,
} from '@tabler/icons-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import type { MessageId } from '@/shared/i18n';
import type { OrganizationRole } from '@/shared/kernel';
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
} from '@/shared/ui';
import {
  HELP_CATEGORIES,
  HELP_CATEGORY_LIST,
  HELP_ENTRY_TYPES,
  HELP_ENTRY_TYPE_LIST,
  groupHelpEntriesByType,
  resolveRelatedHelpEntriesForTips,
  type ContextualHelpTip,
  type HelpCategory,
  type HelpEntry,
  type HelpEntryType,
  type HelpSearchFilterState,
} from '../application/contracts';

export interface HelpCenterPanelProps {
  readonly organizationName: string;
  readonly actorRole: OrganizationRole;
  readonly entries: readonly HelpEntry[];
  readonly contextualTips: readonly ContextualHelpTip[];
  readonly filters: HelpSearchFilterState;
  readonly isLoading: boolean;
  readonly announcement: string;
  readonly focusHeadingTrigger?: string;
  readonly onChangeFilters: (next: HelpSearchFilterState) => void;
  readonly onClearFilters: () => void;
}

const HELP_TYPE_LABEL_IDS: Readonly<Record<HelpEntryType, MessageId>> = {
  [HELP_ENTRY_TYPES.ARTICLE]: 'help.types.ARTICLE',
  [HELP_ENTRY_TYPES.TUTORIAL]: 'help.types.TUTORIAL',
  [HELP_ENTRY_TYPES.FAQ]: 'help.types.FAQ',
};

const HELP_CATEGORY_LABEL_IDS: Readonly<Record<HelpCategory, MessageId>> = {
  [HELP_CATEGORIES.GETTING_STARTED]: 'help.categories.GETTING_STARTED',
  [HELP_CATEGORIES.PROJECTS_KANBAN]: 'help.categories.PROJECTS_KANBAN',
  [HELP_CATEGORIES.TASKS_EXECUTION]: 'help.categories.TASKS_EXECUTION',
  [HELP_CATEGORIES.FOCUS_ANALYTICS]: 'help.categories.FOCUS_ANALYTICS',
  [HELP_CATEGORIES.FEEDBACK_SLA]: 'help.categories.FEEDBACK_SLA',
  [HELP_CATEGORIES.GOVERNANCE_PERMISSIONS]: 'help.categories.GOVERNANCE_PERMISSIONS',
  [HELP_CATEGORIES.BACKUPS_TRASH_SETTINGS]: 'help.categories.BACKUPS_TRASH_SETTINGS',
};

const ROLE_LABEL_IDS: Readonly<Record<OrganizationRole, MessageId>> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

const SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export function HelpCenterPanel({
  organizationName,
  actorRole,
  entries,
  contextualTips,
  filters,
  isLoading,
  announcement,
  focusHeadingTrigger,
  onChangeFilters,
  onClearFilters,
}: HelpCenterPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const headingId = useId();
  const searchInputId = useId();
  const categorySelectId = useId();

  const [expandedEntryIds, setExpandedEntryIds] = useState<Readonly<Record<string, boolean>>>({});

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const toggleExpanded = (entryId: string) => {
    setExpandedEntryIds((current) => ({
      ...current,
      [entryId]: current[entryId] !== true,
    }));
  };

  const openRelatedEntry = (entryId: string) => {
    setExpandedEntryIds((current) => ({
      ...current,
      [entryId]: true,
    }));
  };

  const sections = groupHelpEntriesByType(entries);
  const relatedEntries = resolveRelatedHelpEntriesForTips(contextualTips, entries);
  const roleLabel = intl.formatMessage({ id: ROLE_LABEL_IDS[actorRole] });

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
            {intl.formatMessage({ id: 'help.title' })}
          </h1>
          <Badge variant="outline">{organizationName}</Badge>
          <Badge variant="secondary">{roleLabel}</Badge>
        </div>
        <p className="max-w-3xl text-base text-muted-foreground">
          {intl.formatMessage({ id: 'help.subtitle' })}
        </p>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'help.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      <Alert variant="info">
        <IconInfoCircle className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>{intl.formatMessage({ id: 'help.localOnlyNotice' })}</AlertDescription>
      </Alert>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor={searchInputId}>
                {intl.formatMessage({ id: 'help.search.label' })}
              </Label>
              <div className="relative flex items-center">
                <IconSearch
                  className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={searchInputId}
                  type="search"
                  value={filters.query}
                  onChange={(event) =>
                    onChangeFilters({
                      ...filters,
                      query: event.target.value,
                    })
                  }
                  placeholder={intl.formatMessage({ id: 'help.search.placeholder' })}
                  className="pl-9"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={categorySelectId}>
                {intl.formatMessage({ id: 'help.filters.categoryLabel' })}
              </Label>
              <select
                id={categorySelectId}
                value={filters.category ?? ''}
                onChange={(event) => {
                  const value = event.target.value;
                  onChangeFilters({
                    ...filters,
                    category: value === '' ? undefined : (value as HelpCategory),
                  });
                }}
                className={SELECT_CLASS_NAME}
              >
                <option value="">
                  {intl.formatMessage({ id: 'help.filters.allCategoriesOption' })}
                </option>
                {HELP_CATEGORY_LIST.map((category) => (
                  <option key={category} value={category}>
                    {intl.formatMessage({ id: HELP_CATEGORY_LABEL_IDS[category] })}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label={intl.formatMessage({ id: 'help.filters.typeLabel' })}
              className="flex flex-wrap items-center gap-2"
            >
              <Button
                type="button"
                size="sm"
                variant={filters.type === undefined ? 'default' : 'outline'}
                aria-pressed={filters.type === undefined}
                onClick={() =>
                  onChangeFilters({
                    ...filters,
                    type: undefined,
                  })
                }
                className="min-h-[44px]"
              >
                {intl.formatMessage({ id: 'help.filters.allTypesOption' })}
              </Button>
              {HELP_ENTRY_TYPE_LIST.map((entryType) => {
                const isSelected = filters.type === entryType;
                return (
                  <Button
                    key={entryType}
                    type="button"
                    size="sm"
                    variant={isSelected ? 'default' : 'outline'}
                    aria-pressed={isSelected}
                    onClick={() =>
                      onChangeFilters({
                        ...filters,
                        type: entryType,
                      })
                    }
                    className="min-h-[44px]"
                  >
                    {intl.formatMessage({ id: HELP_TYPE_LABEL_IDS[entryType] })}
                  </Button>
                );
              })}
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClearFilters}
              className="min-h-[44px]"
            >
              <IconFilterOff className="h-4 w-4" aria-hidden="true" />
              <span>{intl.formatMessage({ id: 'help.filters.clearAction' })}</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <IconHelpCircle className="h-5 w-5 text-primary" aria-hidden="true" />
            <CardTitle className="text-xl">
              {intl.formatMessage({ id: 'help.contextual.title' })}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {contextualTips.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {intl.formatMessage({ id: 'help.contextual.empty' })}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {contextualTips.map((tip) => (
                <li key={tip.id} className="space-y-2 rounded-lg border bg-muted/30 p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    {intl.formatMessage({ id: tip.titleKey as MessageId })}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {intl.formatMessage({ id: tip.bodyKey as MessageId })}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {relatedEntries.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {relatedEntries.map((entry) => (
                <Button
                  key={entry.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openRelatedEntry(entry.id)}
                  className="min-h-[44px]"
                >
                  <IconBook className="h-4 w-4" aria-hidden="true" />
                  <span>{intl.formatMessage({ id: entry.titleKey as MessageId })}</span>
                </Button>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {isLoading ? (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {intl.formatMessage({ id: 'app.loading' })}
        </p>
      ) : sections.length === 0 ? (
        <Alert variant="info">
          <AlertTitle>{intl.formatMessage({ id: 'help.emptyTitle' })}</AlertTitle>
          <AlertDescription>{intl.formatMessage({ id: 'help.emptyDescription' })}</AlertDescription>
        </Alert>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <Card key={section.type}>
              <CardHeader>
                <CardTitle className="text-xl">
                  {intl.formatMessage({ id: HELP_TYPE_LABEL_IDS[section.type] })}
                </CardTitle>
                <CardDescription>
                  {intl.formatMessage({ id: HELP_TYPE_LABEL_IDS[section.type] })}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-3">
                {section.entries.map((entry) => {
                  const isExpanded = expandedEntryIds[entry.id] === true;
                  const panelId = `help-entry-panel-${entry.id}`;
                  const buttonId = `help-entry-trigger-${entry.id}`;

                  return (
                    <div key={entry.id} className="rounded-lg border">
                      <h3 className="text-base font-semibold text-foreground">
                        <button
                          id={buttonId}
                          type="button"
                          aria-expanded={isExpanded}
                          aria-controls={panelId}
                          onClick={() => toggleExpanded(entry.id)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg p-4 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        >
                          <span className="block space-y-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span>{intl.formatMessage({ id: entry.titleKey as MessageId })}</span>
                              <Badge variant="outline">
                                {intl.formatMessage({
                                  id: HELP_CATEGORY_LABEL_IDS[entry.category],
                                })}
                              </Badge>
                              {entry.estimatedMinutes !== undefined ? (
                                <Badge variant="secondary">
                                  {intl.formatMessage(
                                    { id: 'help.estimatedMinutes' },
                                    { minutes: entry.estimatedMinutes },
                                  )}
                                </Badge>
                              ) : null}
                            </span>
                            <span className="block text-xs font-normal text-muted-foreground">
                              {intl.formatMessage({ id: entry.summaryKey as MessageId })}
                            </span>
                          </span>

                          {isExpanded ? (
                            <IconChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <IconChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      </h3>

                      {isExpanded ? (
                        <div
                          id={panelId}
                          role="region"
                          aria-labelledby={buttonId}
                          className="border-t px-4 py-3 text-sm leading-relaxed text-foreground"
                        >
                          {intl.formatMessage({ id: entry.contentKey as MessageId })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
