import {
  IconAlertTriangle,
  IconArrowUpRight,
  IconBell,
  IconBuilding,
  IconCheck,
  IconDeviceDesktop,
  IconLayoutKanban,
  IconLogout,
  IconMoon,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSun,
  IconUserCircle,
  IconWifi,
  IconWifiOff,
  IconX,
} from '@tabler/icons-react';
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useIntl } from 'react-intl';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useComposition } from '@/app/composition';
import {
  useAuth,
  useNotifications,
  useOrganization,
  usePermission,
  usePwa,
  useTheme,
  type ThemePreference,
} from '@/app/providers';
import { PERMISSION_CODES } from '@/modules/authorization';
import {
  toNotificationOpenOutcome,
  type NotificationCategory,
  type NotificationPriority,
} from '@/modules/notifications';
import { toOnboardingChecklistView, type OnboardingStateView } from '@/modules/onboarding';
import type { ResolveSearchResultAccessInput, SearchQuery } from '@/modules/search';
import type { MessageId } from '@/shared/i18n';
import {
  asEntityId,
  asProjectId,
  asTeamId,
  type NotificationId,
  type OrganizationRole,
} from '@/shared/kernel';
import { Alert, AlertDescription, Badge, Button, cn } from '@/shared/ui';

const LazyGlobalSearchModal = lazy(() =>
  import('@/modules/search/presentation/global-search-modal').then((mod) => ({
    default: mod.GlobalSearchModal,
  })),
);

interface ThemeOption {
  readonly value: ThemePreference;
  readonly labelId: MessageId;
  readonly icon: typeof IconSun;
}

const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: 'light', labelId: 'theme.light', icon: IconSun },
  { value: 'dark', labelId: 'theme.dark', icon: IconMoon },
  { value: 'system', labelId: 'theme.system', icon: IconDeviceDesktop },
];

const ROLE_LABEL_ID_BY_CODE: Record<OrganizationRole, MessageId> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

const NOTIFICATION_CATEGORY_LABEL_ID: Record<NotificationCategory, MessageId> = {
  TASK: 'notifications.categories.TASK',
  KANBAN: 'notifications.categories.KANBAN',
  IMPEDIMENT: 'notifications.categories.IMPEDIMENT',
  BOTTLENECK: 'notifications.categories.BOTTLENECK',
  FEEDBACK: 'notifications.categories.FEEDBACK',
  ORGANIZATION: 'notifications.categories.ORGANIZATION',
  SYSTEM: 'notifications.categories.SYSTEM',
};

const NOTIFICATION_PRIORITY_LABEL_ID: Record<NotificationPriority, MessageId> = {
  LOW: 'notifications.priorities.LOW',
  MEDIUM: 'notifications.priorities.MEDIUM',
  HIGH: 'notifications.priorities.HIGH',
  CRITICAL: 'notifications.priorities.CRITICAL',
};

interface LoadedOnboardingBannerState {
  readonly contextKey: string;
  readonly state: OnboardingStateView;
}

function navLinkClassName({ isActive }: { readonly isActive: boolean }): string {
  return cn(
    'inline-flex min-h-[44px] items-center rounded-md px-3 py-2 text-sm font-medium transition-colors',
    isActive
      ? 'bg-secondary font-semibold text-secondary-foreground underline decoration-2 underline-offset-4'
      : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
  );
}

export function AppShell() {
  const intl = useIntl();
  const navigate = useNavigate();
  const { env, eventBus, services } = useComposition();
  const { theme, setTheme } = useTheme();
  const {
    isOffline,
    reconnectedNoticeVisible,
    needRefresh,
    isApplyingUpdate,
    applyUpdate,
    dismissUpdate,
    dismissReconnectedNotice,
  } = usePwa();
  const { isAuthenticated, user, logout } = useAuth();
  const {
    organizations,
    activeOrganization,
    activeOrganizationId,
    isLoading: isLoadingOrganizations,
    isDemoOrganization,
    selectOrganization,
  } = useOrganization();
  const { activeDenyRules, activeGrants, can, policyConfig, scopeSummary } = usePermission();
  const {
    unreadCount,
    recentNotifications,
    isLoading: isLoadingNotifications,
    markAsRead,
    markAllAsRead,
    openNotification,
  } = useNotifications();

  const [notificationsOpenForKey, setNotificationsOpenForKey] = useState<string | null>(null);
  const [searchOpenForKey, setSearchOpenForKey] = useState<string | null>(null);
  const [popoverAccessDenied, setPopoverAccessDenied] = useState<boolean>(false);
  const [busyNotificationId, setBusyNotificationId] = useState<NotificationId | null>(null);
  const [onboardingBannerState, setOnboardingBannerState] =
    useState<LoadedOnboardingBannerState | null>(null);
  const [isDismissingOnboarding, setIsDismissingOnboarding] = useState<boolean>(false);

  const bellButtonRef = useRef<HTMLButtonElement | null>(null);
  const popoverWrapperRef = useRef<HTMLDivElement | null>(null);
  const popoverCloseButtonRef = useRef<HTMLButtonElement | null>(null);

  const sessionContextKey =
    isAuthenticated && user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}`
      : null;

  const canViewOrganizationSettings = isAuthenticated && can(PERMISSION_CODES.ORGANIZATION_VIEW);
  const canViewFocus =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.FOCUS_PREFERENCES_MANAGE, {
      kind: 'FOCUS',
      ownerUserId: user.id,
    });
  const canViewBottlenecks =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.BOTTLENECK_VIEW) ||
      can(PERMISSION_CODES.ANALYTICS_PERSONAL_VIEW, {
        kind: 'BOTTLENECK',
        ownerUserId: user.id,
      }));
  const canViewFeedback =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.FEEDBACK_CREATE) ||
      can(PERMISSION_CODES.FEEDBACK_VIEW, {
        kind: 'FEEDBACK',
        createdBy: user.id,
      }) ||
      can(PERMISSION_CODES.FEEDBACK_VIEW, {
        kind: 'FEEDBACK',
        assigneeId: user.id,
      }) ||
      can(PERMISSION_CODES.FEEDBACK_VIEW));
  const canViewAnalytics =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.ANALYTICS_PERSONAL_VIEW, {
      kind: 'ANALYTICS',
      ownerUserId: user.id,
    }) ||
      can(PERMISSION_CODES.ANALYTICS_ORGANIZATION_VIEW, {
        kind: 'ANALYTICS',
      }) ||
      scopeSummary.managedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.ANALYTICS_PROJECT_VIEW, {
          kind: 'ANALYTICS',
          projectId,
          includesThirdPartyIndividualMetrics: false,
        }),
      ) ||
      scopeSummary.participatedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.ANALYTICS_PROJECT_VIEW, {
          kind: 'ANALYTICS',
          projectId,
          includesThirdPartyIndividualMetrics: false,
        }),
      ) ||
      activeGrants.some(
        (grant) =>
          grant.permission === PERMISSION_CODES.ANALYTICS_PROJECT_VIEW &&
          grant.scopeType === 'PROJECT' &&
          grant.scopeId !== undefined &&
          can(PERMISSION_CODES.ANALYTICS_PROJECT_VIEW, {
            kind: 'ANALYTICS',
            projectId: asProjectId(grant.scopeId),
            includesThirdPartyIndividualMetrics: false,
          }),
      ) ||
      can(PERMISSION_CODES.ANALYTICS_PROJECT_VIEW, {
        kind: 'ANALYTICS',
        includesThirdPartyIndividualMetrics: false,
      }));
  const canViewReports =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.REPORT_VIEW, {
      kind: 'REPORT',
    }) ||
      scopeSummary.managedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.REPORT_VIEW, {
          kind: 'REPORT',
          projectId,
        }),
      ) ||
      scopeSummary.participatedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.REPORT_VIEW, {
          kind: 'REPORT',
          projectId,
        }),
      ) ||
      scopeSummary.managedTeamIds.some((teamId) =>
        can(PERMISSION_CODES.REPORT_VIEW, {
          kind: 'REPORT',
          teamId,
        }),
      ) ||
      activeGrants.some((grant) => {
        if (grant.permission !== PERMISSION_CODES.REPORT_VIEW) {
          return false;
        }
        if (grant.scopeType === 'PROJECT' && grant.scopeId !== undefined) {
          return can(PERMISSION_CODES.REPORT_VIEW, {
            kind: 'REPORT',
            projectId: asProjectId(grant.scopeId),
          });
        }
        if (grant.scopeType === 'TEAM' && grant.scopeId !== undefined) {
          return can(PERMISSION_CODES.REPORT_VIEW, {
            kind: 'REPORT',
            teamId: asTeamId(grant.scopeId),
          });
        }
        return can(PERMISSION_CODES.REPORT_VIEW, {
          kind: 'REPORT',
        });
      }));
  const canViewNotifications =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.NOTIFICATION_VIEW, {
      kind: 'NOTIFICATION',
      ownerUserId: user.id,
    });
  const canExecuteSearch =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.SEARCH_EXECUTE, {
      kind: 'SEARCH',
    });
  const canViewAudit =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.AUDIT_ORGANIZATION_VIEW, {
      kind: 'AUDIT',
    }) ||
      scopeSummary.managedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.AUDIT_PROJECT_VIEW, {
          kind: 'AUDIT',
          projectId,
        }),
      ) ||
      activeGrants.some((grant) => {
        if (grant.permission === PERMISSION_CODES.AUDIT_ORGANIZATION_VIEW) {
          return can(PERMISSION_CODES.AUDIT_ORGANIZATION_VIEW, {
            kind: 'AUDIT',
          });
        }
        if (grant.permission === PERMISSION_CODES.AUDIT_PROJECT_VIEW) {
          if (grant.scopeType === 'PROJECT' && grant.scopeId !== undefined) {
            return can(PERMISSION_CODES.AUDIT_PROJECT_VIEW, {
              kind: 'AUDIT',
              projectId: asProjectId(grant.scopeId),
            });
          }
          return can(PERMISSION_CODES.AUDIT_PROJECT_VIEW, {
            kind: 'AUDIT',
          });
        }
        return false;
      }));

  const canViewBackups =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.BACKUP_VIEW, {
      kind: 'BACKUP',
      id: asEntityId(activeOrganization.id),
      exists: true,
      organizationId: activeOrganization.id,
    });

  const hasTrashOrgLevelDeny = activeDenyRules.some(
    (deny) =>
      deny.scopeType === 'ORGANIZATION' &&
      (deny.permission === '*' || deny.permission === PERMISSION_CODES.TRASH_VIEW),
  );

  const canViewTrash =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    (can(PERMISSION_CODES.TRASH_VIEW, {
      kind: 'TRASH',
    }) ||
      scopeSummary.managedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.TRASH_VIEW, {
          kind: 'TRASH',
          projectId,
        }),
      ) ||
      (policyConfig.allowMemberTrashAccess &&
        !hasTrashOrgLevelDeny &&
        (scopeSummary.participatedProjectIds.length === 0 ||
          scopeSummary.participatedProjectIds.some((projectId) =>
            can(PERMISSION_CODES.TRASH_VIEW, {
              kind: 'TRASH',
              projectId,
              createdBy: user.id,
            }),
          ))) ||
      activeGrants.some((grant) => {
        if (grant.permission !== PERMISSION_CODES.TRASH_VIEW) {
          return false;
        }
        if (grant.scopeType === 'PROJECT' && grant.scopeId !== undefined) {
          return can(PERMISSION_CODES.TRASH_VIEW, {
            kind: 'TRASH',
            projectId: asProjectId(grant.scopeId),
          });
        }
        return can(PERMISSION_CODES.TRASH_VIEW, {
          kind: 'TRASH',
        });
      }));

  const canViewOnboardingAndHelp = isAuthenticated && user !== null && activeOrganization !== null;
  const canViewMonitoring =
    isAuthenticated &&
    user !== null &&
    activeOrganization !== null &&
    can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE, {
      kind: 'ORGANIZATION',
      id: asEntityId(activeOrganization.id),
      exists: true,
      organizationId: activeOrganization.id,
    });

  const isNotificationsOpen =
    canViewNotifications &&
    sessionContextKey !== null &&
    notificationsOpenForKey === sessionContextKey;
  const isSearchModalOpen =
    canExecuteSearch && sessionContextKey !== null && searchOpenForKey === sessionContextKey;

  useEffect(() => {
    if (sessionContextKey === null || user === null || activeOrganization === null) {
      return;
    }

    let isActive = true;
    const targetKey = sessionContextKey;
    const targetUserId = user.id;
    const targetOrgId = activeOrganization.id;

    async function loadOnboardingBanner() {
      try {
        const onboardingState = await services.onboarding.getOnboardingState(
          targetUserId,
          targetOrgId,
        );
        if (!isActive) {
          return;
        }
        setOnboardingBannerState({
          contextKey: targetKey,
          state: onboardingState,
        });
      } catch {
        if (!isActive) {
          return;
        }
        setOnboardingBannerState(null);
      }
    }

    void loadOnboardingBanner();

    const unsubscribe = eventBus.subscribe((event) => {
      if (
        !event.eventType.startsWith('onboarding.') ||
        event.organizationId !== targetOrgId ||
        event.actorId !== targetUserId
      ) {
        return;
      }
      void loadOnboardingBanner();
    });

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [activeOrganization, eventBus, services.onboarding, sessionContextKey, user]);

  const activeOnboardingView =
    sessionContextKey !== null &&
    onboardingBannerState !== null &&
    onboardingBannerState.contextKey === sessionContextKey
      ? toOnboardingChecklistView(onboardingBannerState.state)
      : null;
  const showOnboardingBanner =
    activeOnboardingView !== null && activeOnboardingView.shouldShowBanner;

  const handleDismissOnboarding = async () => {
    if (
      user === null ||
      activeOrganization === null ||
      sessionContextKey === null ||
      isDismissingOnboarding
    ) {
      return;
    }
    const targetKey = sessionContextKey;
    setIsDismissingOnboarding(true);
    try {
      const updatedState = await services.onboarding.dismissOnboarding(
        user.id,
        activeOrganization.id,
      );
      setOnboardingBannerState({
        contextKey: targetKey,
        state: updatedState,
      });
    } finally {
      setIsDismissingOnboarding(false);
    }
  };

  const closeNotificationsPopover = useCallback((restoreFocus: boolean) => {
    setNotificationsOpenForKey(null);
    setPopoverAccessDenied(false);
    if (restoreFocus && bellButtonRef.current !== null && bellButtonRef.current.isConnected) {
      bellButtonRef.current.focus();
    }
  }, []);

  useEffect(() => {
    if (!canExecuteSearch || sessionContextKey === null) {
      return;
    }

    const activeKey = sessionContextKey;
    const handleGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        (!event.ctrlKey && !event.metaKey) ||
        event.key.toLowerCase() !== 'k'
      ) {
        return;
      }

      event.preventDefault();
      setNotificationsOpenForKey(null);
      setPopoverAccessDenied(false);
      setSearchOpenForKey(activeKey);
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [canExecuteSearch, sessionContextKey]);

  useEffect(() => {
    if (!isNotificationsOpen) {
      return;
    }

    popoverCloseButtonRef.current?.focus();

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeNotificationsPopover(true);
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        popoverWrapperRef.current !== null &&
        target instanceof Node &&
        !popoverWrapperRef.current.contains(target)
      ) {
        closeNotificationsPopover(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [closeNotificationsPopover, isNotificationsOpen]);

  const handleToggleNotifications = () => {
    if (!canViewNotifications || sessionContextKey === null) {
      return;
    }
    if (isNotificationsOpen) {
      closeNotificationsPopover(true);
      return;
    }
    setSearchOpenForKey(null);
    setPopoverAccessDenied(false);
    setNotificationsOpenForKey(sessionContextKey);
  };

  const handleOpenSearchModal = () => {
    if (!canExecuteSearch || sessionContextKey === null) {
      return;
    }
    setNotificationsOpenForKey(null);
    setPopoverAccessDenied(false);
    setSearchOpenForKey(sessionContextKey);
  };

  const handleOpenPopoverNotification = async (notificationId: NotificationId) => {
    setBusyNotificationId(notificationId);
    setPopoverAccessDenied(false);
    try {
      const result = await openNotification(notificationId);
      if (result === null) {
        return;
      }
      const outcome = toNotificationOpenOutcome(result);
      if (outcome.allowed) {
        closeNotificationsPopover(false);
        void navigate(outcome.targetRoute);
      } else {
        setPopoverAccessDenied(true);
      }
    } finally {
      setBusyNotificationId(null);
    }
  };

  const handleMarkPopoverNotificationAsRead = async (notificationId: NotificationId) => {
    setBusyNotificationId(notificationId);
    try {
      await markAsRead(notificationId);
    } finally {
      setBusyNotificationId(null);
    }
  };

  const resolveNotificationTitle = (titleKey: string): string => {
    if (Object.prototype.hasOwnProperty.call(intl.messages, titleKey)) {
      return intl.formatMessage({ id: titleKey as MessageId });
    }
    return titleKey;
  };

  const handleOrganizationChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const selected = organizations.find((org) => org.id === event.target.value);
    if (selected !== undefined) {
      selectOrganization(selected.id);
    }
  };

  const handleLogout = () => {
    void logout(activeOrganizationId ?? undefined);
  };

  const handleSearchFromModal = useCallback(
    async (query: SearchQuery) => {
      if (user === null || activeOrganization === null) {
        return {
          normalizedTerm: '',
          totalCount: 0,
          groups: [],
        };
      }
      return services.search.search(user.id, activeOrganization.id, query);
    },
    [activeOrganization, services.search, user],
  );

  const handleResolveSearchDestinationFromModal = useCallback(
    async (input: ResolveSearchResultAccessInput) => {
      if (user === null || activeOrganization === null) {
        return {
          entityType: input.entityType,
          entityId: input.entityId,
          allowed: false,
          reason: 'DENIED_OUT_OF_SCOPE',
        };
      }
      return services.search.resolveSearchResultAccess(user.id, activeOrganization.id, input);
    },
    [activeOrganization, services.search, user],
  );

  const handleNavigateFromSearchModal = useCallback(
    (route: string) => {
      void navigate(route);
    },
    [navigate],
  );

  const activeRoleLabel =
    activeOrganization !== null
      ? intl.formatMessage({ id: ROLE_LABEL_ID_BY_CODE[activeOrganization.role] })
      : '';

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
      >
        {intl.formatMessage({ id: 'app.skipToMain' })}
      </a>

      {isDemoOrganization && activeOrganization !== null ? (
        <div
          role="region"
          aria-label={intl.formatMessage({ id: 'demoBanner.regionLabel' })}
          className="border-b-2 border-amber-700 bg-amber-100 text-slate-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-50"
        >
          <div className="container flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2.5">
              <IconAlertTriangle
                className="h-5 w-5 shrink-0 text-amber-900 dark:text-amber-300"
                aria-hidden="true"
              />
              <Badge variant="demo">{intl.formatMessage({ id: 'demoBanner.badge' })}</Badge>
              <span className="font-semibold">
                {intl.formatMessage(
                  { id: 'demoBanner.activeProfile' },
                  {
                    role: activeRoleLabel,
                    roleCode: activeOrganization.role,
                  },
                )}
              </span>
              <span className="hidden text-xs md:inline">
                {intl.formatMessage({ id: 'demoBanner.description' })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/demo"
                className="inline-flex min-h-[44px] items-center rounded-md border border-amber-900 bg-amber-200 px-3 py-1.5 text-xs font-semibold text-slate-950 underline-offset-4 hover:bg-amber-300 hover:underline dark:border-amber-300 dark:bg-amber-900 dark:text-amber-50 dark:hover:bg-amber-800"
              >
                {intl.formatMessage({ id: 'demoBanner.switchProfile' })}
              </Link>
              <Link
                to="/organizations"
                className="inline-flex min-h-[44px] items-center rounded-md border border-amber-900/60 bg-background/90 px-3 py-1.5 text-xs font-semibold text-foreground underline-offset-4 hover:bg-background hover:underline dark:border-amber-300/60 dark:bg-amber-900/50 dark:text-amber-50 dark:hover:bg-amber-900"
              >
                {intl.formatMessage({ id: 'demoBanner.manageOrganizations' })}
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="container flex min-h-16 flex-wrap items-center justify-between gap-4 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md px-2 text-base font-bold tracking-tight text-foreground hover:text-primary"
            >
              <IconLayoutKanban className="h-6 w-6 text-primary" aria-hidden="true" />
              <span>{intl.formatMessage({ id: 'app.shortName' })}</span>
            </Link>

            <nav aria-label={intl.formatMessage({ id: 'nav.primaryLabel' })}>
              <ul className="flex flex-wrap items-center gap-1.5">
                {isAuthenticated ? (
                  <>
                    <li>
                      <NavLink to="/" end className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.home' })}
                      </NavLink>
                    </li>
                    <li>
                      <NavLink to="/organizations" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.organizations' })}
                      </NavLink>
                    </li>
                    {activeOrganization !== null ? (
                      <li>
                        <NavLink to="/teams" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.teams' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {activeOrganization !== null ? (
                      <li>
                        <NavLink to="/projects" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.projects' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewFocus ? (
                      <li>
                        <NavLink to="/focus" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.focus' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewBottlenecks ? (
                      <li>
                        <NavLink to="/bottlenecks" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.bottlenecks' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewFeedback ? (
                      <li>
                        <NavLink to="/feedback" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.feedback' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewAnalytics ? (
                      <li>
                        <NavLink to="/analytics" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.analytics' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewReports ? (
                      <li>
                        <NavLink to="/reports" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.reports' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewAudit ? (
                      <li>
                        <NavLink to="/audit" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.audit' })}
                        </NavLink>
                      </li>
                    ) : null}
                    <li>
                      <NavLink to="/invitations" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.invitations' })}
                      </NavLink>
                    </li>
                    {activeOrganization !== null ? (
                      <li>
                        <NavLink to="/permissions" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.permissions' })}
                        </NavLink>
                      </li>
                    ) : null}
                    <li>
                      <NavLink to="/profile" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.profile' })}
                      </NavLink>
                    </li>
                    {canViewOrganizationSettings ? (
                      <li>
                        <NavLink to="/settings" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.settings' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewBackups ? (
                      <li>
                        <NavLink to="/backups" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.backups' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewTrash ? (
                      <li>
                        <NavLink to="/trash" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.trash' })}
                        </NavLink>
                      </li>
                    ) : null}
                    {canViewOnboardingAndHelp ? (
                      <>
                        <li>
                          <NavLink to="/onboarding" className={navLinkClassName}>
                            {intl.formatMessage({ id: 'nav.onboarding' })}
                          </NavLink>
                        </li>
                        <li>
                          <NavLink to="/help" className={navLinkClassName}>
                            {intl.formatMessage({ id: 'nav.help' })}
                          </NavLink>
                        </li>
                      </>
                    ) : null}
                    {canViewMonitoring ? (
                      <li>
                        <NavLink to="/monitoring" className={navLinkClassName}>
                          {intl.formatMessage({ id: 'nav.monitoring' })}
                        </NavLink>
                      </li>
                    ) : null}
                  </>
                ) : (
                  <>
                    <li>
                      <NavLink to="/" end className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.foundation' })}
                      </NavLink>
                    </li>
                    <li>
                      <NavLink to="/login" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.login' })}
                      </NavLink>
                    </li>
                    <li>
                      <NavLink to="/register" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.register' })}
                      </NavLink>
                    </li>
                    <li>
                      <NavLink to="/demo" className={navLinkClassName}>
                        {intl.formatMessage({ id: 'nav.demo' })}
                      </NavLink>
                    </li>
                  </>
                )}
              </ul>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isAuthenticated && user !== null ? (
              <div
                aria-label={intl.formatMessage({ id: 'nav.accountRegionLabel' })}
                className="flex flex-wrap items-center gap-2.5"
              >
                <div className="flex items-center gap-1.5">
                  <IconBuilding
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <label htmlFor="active-organization-select" className="sr-only">
                    {intl.formatMessage({ id: 'orgSwitcher.label' })}
                  </label>
                  <select
                    id="active-organization-select"
                    value={activeOrganizationId ?? ''}
                    onChange={handleOrganizationChange}
                    disabled={isLoadingOrganizations || organizations.length === 0}
                    className="min-h-[44px] max-w-[220px] rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {organizations.length === 0 ? (
                      <option value="">
                        {intl.formatMessage({
                          id: isLoadingOrganizations ? 'orgSwitcher.loading' : 'orgSwitcher.empty',
                        })}
                      </option>
                    ) : (
                      organizations.map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.isDemo
                            ? `${org.name} ${intl.formatMessage({ id: 'orgSwitcher.demoSuffix' })}`
                            : org.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border bg-muted/40 px-3 py-1.5 text-sm">
                  <IconUserCircle
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span
                    className="max-w-[160px] truncate font-medium text-foreground"
                    title={intl.formatMessage({ id: 'nav.signedInAs' }, { name: user.displayName })}
                  >
                    {user.displayName}
                  </span>
                </div>

                {canExecuteSearch ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={intl.formatMessage({ id: 'search.trigger.ariaLabel' })}
                    aria-keyshortcuts="Control+k Meta+k"
                    onClick={handleOpenSearchModal}
                    className="min-h-[44px] gap-2"
                  >
                    <IconSearch className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'search.trigger.label' })}</span>
                    <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline-block">
                      {intl.formatMessage({ id: 'search.trigger.shortcutHint' })}
                    </kbd>
                  </Button>
                ) : null}

                {canViewNotifications ? (
                  <div ref={popoverWrapperRef} className="relative">
                    <Button
                      ref={bellButtonRef}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-expanded={isNotificationsOpen}
                      aria-controls={isNotificationsOpen ? 'notifications-popover' : undefined}
                      aria-haspopup="dialog"
                      onClick={handleToggleNotifications}
                      className="min-h-[44px] min-w-[44px] gap-1.5"
                    >
                      <IconBell className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">
                        {intl.formatMessage({ id: 'notifications.bell.label' })}
                      </span>
                      <span
                        aria-live="polite"
                        className={
                          unreadCount > 0
                            ? 'inline-flex min-w-[20px] items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-xs font-semibold leading-none text-primary-foreground'
                            : 'sr-only'
                        }
                      >
                        {unreadCount > 0 ? (
                          <>
                            <span aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>
                            <span className="sr-only">
                              {intl.formatMessage(
                                { id: 'notifications.bell.unreadCountSr' },
                                { count: unreadCount },
                              )}
                            </span>
                          </>
                        ) : (
                          intl.formatMessage(
                            { id: 'notifications.bell.unreadCountSr' },
                            { count: 0 },
                          )
                        )}
                      </span>
                    </Button>

                    {isNotificationsOpen ? (
                      <div
                        id="notifications-popover"
                        role="dialog"
                        aria-modal="false"
                        aria-labelledby="notifications-popover-title"
                        className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border bg-card p-4 text-card-foreground shadow-xl sm:w-96"
                      >
                        <div className="flex items-center justify-between gap-2 border-b pb-2.5">
                          <h2
                            id="notifications-popover-title"
                            className="text-sm font-semibold text-foreground"
                          >
                            {intl.formatMessage({ id: 'notifications.popover.title' })}
                          </h2>
                          <Button
                            ref={popoverCloseButtonRef}
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label={intl.formatMessage({
                              id: 'notifications.popover.closeAction',
                            })}
                            onClick={() => closeNotificationsPopover(true)}
                            className="min-h-[44px] min-w-[44px]"
                          >
                            <IconX className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>

                        {popoverAccessDenied ? (
                          <Alert variant="warning" role="alert" className="mt-3">
                            <AlertDescription>
                              {intl.formatMessage({
                                id: 'notifications.popover.accessRevokedAlert',
                              })}
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        {unreadCount > 0 ? (
                          <div className="mt-2.5 flex justify-end">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => void markAllAsRead()}
                              className="min-h-[44px] gap-1.5 text-xs"
                            >
                              <IconCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {intl.formatMessage({
                                  id: 'notifications.popover.markAllAsReadAction',
                                })}
                              </span>
                            </Button>
                          </div>
                        ) : null}

                        <div className="mt-2 max-h-72 overflow-y-auto">
                          {isLoadingNotifications && recentNotifications.length === 0 ? (
                            <p role="status" className="py-4 text-xs text-muted-foreground">
                              {intl.formatMessage({ id: 'notifications.popover.loading' })}
                            </p>
                          ) : recentNotifications.length === 0 ? (
                            <p className="py-4 text-xs text-muted-foreground">
                              {intl.formatMessage({ id: 'notifications.popover.empty' })}
                            </p>
                          ) : (
                            <ul className="space-y-2">
                              {recentNotifications.map((item) => {
                                const isUnread = item.readAt === undefined;
                                const isBusy = busyNotificationId === item.id;
                                return (
                                  <li
                                    key={item.id}
                                    className={cn(
                                      'rounded-md border p-2.5 text-xs',
                                      isUnread ? 'border-primary/40 bg-primary/5' : 'bg-background',
                                    )}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <div className="flex flex-wrap items-center gap-1">
                                        <Badge variant={isUnread ? 'default' : 'outline'}>
                                          {intl.formatMessage({
                                            id: isUnread
                                              ? 'notifications.popover.unreadBadge'
                                              : 'notifications.popover.readBadge',
                                          })}
                                        </Badge>
                                        <Badge variant="secondary">
                                          {intl.formatMessage({
                                            id: NOTIFICATION_CATEGORY_LABEL_ID[item.category],
                                          })}
                                        </Badge>
                                        <Badge variant="outline">
                                          {intl.formatMessage({
                                            id: NOTIFICATION_PRIORITY_LABEL_ID[item.priority],
                                          })}
                                        </Badge>
                                      </div>
                                      <span className="text-[11px] text-muted-foreground">
                                        {intl.formatDate(item.createdAt, {
                                          dateStyle: 'short',
                                          timeStyle: 'short',
                                        })}
                                      </span>
                                    </div>

                                    <p className="mt-1.5 font-medium text-foreground">
                                      {resolveNotificationTitle(item.titleKey)}
                                    </p>

                                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => void handleOpenPopoverNotification(item.id)}
                                        className="min-h-[44px] gap-1 text-xs"
                                      >
                                        <IconArrowUpRight
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>
                                          {intl.formatMessage({
                                            id: 'notifications.popover.openAction',
                                          })}
                                        </span>
                                      </Button>

                                      {isUnread ? (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          disabled={isBusy}
                                          onClick={() =>
                                            void handleMarkPopoverNotificationAsRead(item.id)
                                          }
                                          className="min-h-[44px] text-xs"
                                        >
                                          {intl.formatMessage({
                                            id: 'notifications.popover.markAsReadAction',
                                          })}
                                        </Button>
                                      ) : null}
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                          <Link
                            to="/notifications"
                            onClick={() => closeNotificationsPopover(false)}
                            className="inline-flex min-h-[44px] items-center rounded-md px-2 text-xs font-medium text-primary underline-offset-4 hover:underline"
                          >
                            {intl.formatMessage({ id: 'notifications.popover.openAllLink' })}
                          </Link>
                          <Link
                            to="/notifications/preferences"
                            onClick={() => closeNotificationsPopover(false)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                          >
                            <IconSettings className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {intl.formatMessage({ id: 'notifications.popover.preferencesLink' })}
                            </span>
                          </Link>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleLogout}
                  className="min-h-[44px] gap-1.5"
                >
                  <IconLogout className="h-4 w-4" aria-hidden="true" />
                  <span>{intl.formatMessage({ id: 'nav.logout' })}</span>
                </Button>
              </div>
            ) : null}

            <div
              role="group"
              aria-label={intl.formatMessage({ id: 'theme.switcherLabel' })}
              className="inline-flex items-center gap-1 rounded-lg border bg-muted/50 p-1"
            >
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = theme === option.value;
                const label = intl.formatMessage({ id: option.labelId });

                return (
                  <Button
                    key={option.value}
                    size="sm"
                    variant={isSelected ? 'default' : 'ghost'}
                    aria-pressed={isSelected}
                    onClick={() => setTheme(option.value)}
                    className="min-h-[44px] gap-1.5"
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{label}</span>
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      {isOffline ? (
        <div
          role="region"
          aria-label={intl.formatMessage({ id: 'pwa.offline.regionLabel' })}
          className="border-b border-amber-700/50 bg-amber-50 text-amber-950 dark:border-amber-400/60 dark:bg-amber-950/80 dark:text-amber-50"
        >
          <div
            role="status"
            aria-live="polite"
            className="container flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <IconWifiOff
                className="h-4 w-4 shrink-0 text-amber-900 dark:text-amber-300"
                aria-hidden="true"
              />
              <Badge variant="outline">{intl.formatMessage({ id: 'pwa.offline.badge' })}</Badge>
              <span className="font-semibold">
                {intl.formatMessage({ id: 'pwa.offline.title' })}
              </span>
              <span className="text-xs">
                {intl.formatMessage({ id: 'pwa.offline.description' })}
              </span>
            </div>
          </div>
        </div>
      ) : reconnectedNoticeVisible ? (
        <div
          role="region"
          aria-label={intl.formatMessage({ id: 'pwa.offline.regionLabel' })}
          className="border-b border-emerald-700/40 bg-emerald-50 text-emerald-950 dark:border-emerald-400/50 dark:bg-emerald-950/70 dark:text-emerald-50"
        >
          <div
            role="status"
            aria-live="polite"
            className="container flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <IconWifi
                className="h-4 w-4 shrink-0 text-emerald-900 dark:text-emerald-300"
                aria-hidden="true"
              />
              <span className="font-semibold">
                {intl.formatMessage({ id: 'pwa.offline.reconnectedTitle' })}
              </span>
              <span className="text-xs">
                {intl.formatMessage({ id: 'pwa.offline.reconnectedDescription' })}
              </span>
            </div>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={dismissReconnectedNotice}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'pwa.offline.dismissReconnectedAction' })}
            </Button>
          </div>
        </div>
      ) : null}

      {needRefresh ? (
        <div
          role="region"
          aria-label={intl.formatMessage({ id: 'pwa.update.regionLabel' })}
          className="border-b border-sky-700/40 bg-sky-50 text-sky-950 dark:border-sky-400/50 dark:bg-sky-950/80 dark:text-sky-50"
        >
          <div
            role="status"
            aria-live="polite"
            className="container flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <IconRefresh
                className="h-4 w-4 shrink-0 text-sky-900 dark:text-sky-300"
                aria-hidden="true"
              />
              <Badge variant="secondary">{intl.formatMessage({ id: 'pwa.update.badge' })}</Badge>
              <span className="font-semibold">
                {intl.formatMessage({ id: 'pwa.update.title' })}
              </span>
              <span className="text-xs">
                {intl.formatMessage({ id: 'pwa.update.description' })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isApplyingUpdate}
                onClick={() => void applyUpdate()}
                className="min-h-[44px]"
              >
                {intl.formatMessage({
                  id: isApplyingUpdate ? 'pwa.update.applyingAction' : 'pwa.update.applyAction',
                })}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isApplyingUpdate}
                onClick={dismissUpdate}
                className="min-h-[44px]"
              >
                {intl.formatMessage({ id: 'pwa.update.laterAction' })}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {showOnboardingBanner && activeOnboardingView !== null ? (
        <div
          role="region"
          aria-label={intl.formatMessage({ id: 'onboardingBanner.regionLabel' })}
          className="border-b bg-muted/60 text-foreground"
        >
          <div className="container flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge variant="secondary">
                {intl.formatMessage({ id: 'onboardingBanner.badge' })}
              </Badge>
              <span className="font-semibold">
                {intl.formatMessage(
                  { id: 'onboardingBanner.progress' },
                  {
                    resolved: activeOnboardingView.summary.resolvedCount,
                    total: activeOnboardingView.summary.totalCount,
                    role: activeRoleLabel,
                  },
                )}
              </span>
              <span className="hidden text-xs text-muted-foreground md:inline">
                {intl.formatMessage({ id: 'onboardingBanner.description' })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/onboarding"
                className="inline-flex min-h-[44px] items-center rounded-md border border-input bg-background px-3 py-1.5 text-xs font-semibold text-foreground underline-offset-4 hover:bg-accent hover:text-accent-foreground hover:underline"
              >
                {intl.formatMessage({ id: 'onboardingBanner.openAction' })}
              </Link>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isDismissingOnboarding}
                onClick={() => void handleDismissOnboarding()}
                className="min-h-[44px]"
              >
                {intl.formatMessage({ id: 'onboardingBanner.dismissAction' })}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <main id="main-content" tabIndex={-1} className="container flex-1 py-8 focus:outline-none">
        <Outlet />
      </main>

      {isSearchModalOpen ? (
        <Suspense fallback={null}>
          <LazyGlobalSearchModal
            isOpen={isSearchModalOpen}
            canExecuteSearch={canExecuteSearch}
            onClose={() => setSearchOpenForKey(null)}
            onSearch={handleSearchFromModal}
            onResolveDestination={handleResolveSearchDestinationFromModal}
            onNavigateToRoute={handleNavigateFromSearchModal}
          />
        </Suspense>
      ) : null}

      <footer className="border-t bg-muted/40">
        <div className="container flex flex-col gap-2 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>{intl.formatMessage({ id: 'footer.prototypeNotice' })}</p>
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
            <span>
              {intl.formatMessage({ id: 'footer.version' }, { version: env.VITE_APP_VERSION })}
            </span>
            <span>
              {intl.formatMessage({ id: 'footer.environment' }, { env: env.VITE_APP_ENV })}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
