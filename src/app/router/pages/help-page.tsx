import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useSearchParams } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization } from '@/app/providers';
import type { ContextualHelpTip, HelpEntry, HelpSearchFilterState } from '@/modules/help';
import { HelpCenterPanel } from '@/modules/help/presentation';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedHelpState {
  readonly contextKey: string | null;
  readonly entries: readonly HelpEntry[];
  readonly contextualTips: readonly ContextualHelpTip[];
}

const INITIAL_FILTERS: HelpSearchFilterState = {
  query: '',
};

const INITIAL_STATE: LoadedHelpState = {
  contextKey: null,
  entries: [],
  contextualTips: [],
};

export function HelpPage() {
  const intl = useIntl();
  const [searchParams] = useSearchParams();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();

  const [filters, setFilters] = useState<HelpSearchFilterState>(INITIAL_FILTERS);
  const [state, setState] = useState<LoadedHelpState>(INITIAL_STATE);
  const [announcement, setAnnouncement] = useState<string>('');

  const routeParam = searchParams.get('from') ?? '/onboarding';
  const moduleParam = searchParams.get('module') ?? undefined;
  const filterSignature = `${filters.type ?? ''}:${filters.category ?? ''}:${filters.query}:${routeParam}:${moduleParam ?? ''}`;
  const contextKey =
    user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${filterSignature}`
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
      const [entries, tips] = await Promise.all([
        services.help
          .searchCatalog(actorUserId, targetOrgId, {
            ...(filters.type !== undefined ? { type: filters.type } : {}),
            ...(filters.category !== undefined ? { category: filters.category } : {}),
            ...(filters.query.trim().length > 0 ? { query: filters.query.trim() } : {}),
          })
          .catch(() => []),
        services.help
          .getContextualTips(actorUserId, targetOrgId, {
            routePath: routeParam,
            ...(moduleParam !== undefined ? { moduleKey: moduleParam } : {}),
          })
          .catch(() => []),
      ]);

      if (!isActive) {
        return;
      }

      setState({
        contextKey: targetKey,
        entries,
        contextualTips: tips,
      });
      setAnnouncement(String(entries.length));
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, contextKey, filters, moduleParam, routeParam, services.help, user]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'help.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="help-no-org-heading"
        headingText={intl.formatMessage({ id: 'help.emptyOrgTitle' })}
      />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = contextKey !== null && !isCurrentContext;

  return (
    <HelpCenterPanel
      organizationName={activeOrganization.name}
      actorRole={activeOrganization.role}
      entries={state.entries}
      contextualTips={state.contextualTips}
      filters={filters}
      isLoading={isLoading}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onChangeFilters={setFilters}
      onClearFilters={() => setFilters(INITIAL_FILTERS)}
    />
  );
}

export default HelpPage;
