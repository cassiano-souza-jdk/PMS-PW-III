import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useComposition } from '@/app/composition';
import {
  useAuth,
  useOrganization,
  usePermission,
  type PermissionResourceOverrides,
} from '@/app/providers';
import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  PERMISSION_CODES,
  type AuthorizationPolicyConfig,
  type AuthorizationResourceKind,
} from '@/modules/authorization';
import {
  TRASH_ENTITY_TYPES,
  TRASH_VIEW_SCOPES,
  type TrashEntityType,
  type TrashFilterState,
  type TrashItemSummary,
  type TrashPanelFeedback,
  type TrashProjectOption,
  type TrashScopeBannerState,
} from '@/modules/trash';
import {
  TrashManagementPanel,
  getTrashItemKey,
  resolveTrashPurgeErrorMessageId,
  resolveTrashRestoreErrorMessageId,
} from '@/modules/trash/presentation';
import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { ORGANIZATION_ROLES, asEntityId, asProjectId } from '@/shared/kernel';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedTrashState {
  readonly contextKey: string | null;
  readonly scopeBanner: TrashScopeBannerState;
  readonly items: readonly TrashItemSummary[];
  readonly projectOptions: readonly TrashProjectOption[];
  readonly canAttemptRestoreByKey: Readonly<Record<string, boolean>>;
  readonly canAttemptPurgeByKey: Readonly<Record<string, boolean>>;
  readonly policyConfig: AuthorizationPolicyConfig;
}

const INITIAL_FILTERS: TrashFilterState = {
  searchText: '',
};

const DEFAULT_SCOPE_BANNER: TrashScopeBannerState = {
  scope: TRASH_VIEW_SCOPES.RESTRICTED,
  actorRole: ORGANIZATION_ROLES.MEMBER,
  allowMemberTrashAccess: false,
  managedProjectCount: 0,
  retentionDays: null,
};

const INITIAL_STATE: LoadedTrashState = {
  contextKey: null,
  scopeBanner: DEFAULT_SCOPE_BANNER,
  items: [],
  projectOptions: [],
  canAttemptRestoreByKey: {},
  canAttemptPurgeByKey: {},
  policyConfig: DEFAULT_AUTHORIZATION_POLICY_CONFIG,
};

function mapEntityTypeToResourceKind(entityType: TrashEntityType): AuthorizationResourceKind {
  switch (entityType) {
    case TRASH_ENTITY_TYPES.PROJECT:
      return 'PROJECT';
    case TRASH_ENTITY_TYPES.TEAM:
      return 'TEAM';
    case TRASH_ENTITY_TYPES.TASK:
      return 'TASK';
    default:
      return 'TRASH';
  }
}

function buildItemResourceOverrides(item: TrashItemSummary): PermissionResourceOverrides {
  return {
    kind: mapEntityTypeToResourceKind(item.entityType),
    id: asEntityId(item.entityId),
    exists: true,
    organizationId: item.organizationId,
    ...(item.projectId !== undefined ? { projectId: item.projectId } : {}),
    ...(item.teamId !== undefined ? { teamId: item.teamId } : {}),
    ...(item.taskId !== undefined ? { taskId: item.taskId } : {}),
    ...(item.ownerUserId !== undefined ? { ownerUserId: item.ownerUserId } : {}),
    ...(item.createdByUserId !== undefined ? { createdBy: item.createdByUserId } : {}),
    deletedAt: item.deletedAt,
  };
}

export function TrashPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization } = useOrganization();
  const { activeDenyRules, activeGrants, can, scopeSummary } = usePermission();

  const [filters, setFilters] = useState<TrashFilterState>(INITIAL_FILTERS);
  const [state, setState] = useState<LoadedTrashState>(INITIAL_STATE);
  const [itemErrorByKey, setItemErrorByKey] = useState<Readonly<Record<string, string>>>({});
  const [busyItemKey, setBusyItemKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'restore' | 'purge' | null>(null);
  const [feedback, setFeedback] = useState<TrashPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');

  const filtersSignature = `${filters.entityType ?? ''}:${filters.projectId ?? ''}:${filters.searchText}`;
  const contextKey =
    user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${filtersSignature}`
      : null;

  const computeScopeBanner = useCallback(
    (
      role: (typeof ORGANIZATION_ROLES)[keyof typeof ORGANIZATION_ROLES],
      policyConfig: AuthorizationPolicyConfig,
      retentionDays: number | null,
      forceRestricted: boolean,
    ): TrashScopeBannerState => {
      if (forceRestricted) {
        return {
          scope: TRASH_VIEW_SCOPES.RESTRICTED,
          actorRole: role,
          allowMemberTrashAccess: policyConfig.allowMemberTrashAccess,
          managedProjectCount: scopeSummary.managedProjectIds.length,
          retentionDays,
        };
      }

      if (
        role === ORGANIZATION_ROLES.ADMIN &&
        can(PERMISSION_CODES.TRASH_VIEW, { kind: 'TRASH' }, policyConfig)
      ) {
        return {
          scope: TRASH_VIEW_SCOPES.ORGANIZATION,
          actorRole: role,
          allowMemberTrashAccess: policyConfig.allowMemberTrashAccess,
          managedProjectCount: scopeSummary.managedProjectIds.length,
          retentionDays,
        };
      }

      const hasOrgDeny = activeDenyRules.some(
        (deny) =>
          deny.scopeType === 'ORGANIZATION' &&
          (deny.permission === '*' || deny.permission === PERMISSION_CODES.TRASH_VIEW),
      );
      const hasManagedProjectTrash = scopeSummary.managedProjectIds.some((projectId) =>
        can(PERMISSION_CODES.TRASH_VIEW, { kind: 'TRASH', projectId }, policyConfig),
      );
      const hasTrashGrant = activeGrants.some((grant) => {
        if (grant.permission !== PERMISSION_CODES.TRASH_VIEW) {
          return false;
        }
        if (grant.scopeType === 'PROJECT' && grant.scopeId !== undefined) {
          return can(
            PERMISSION_CODES.TRASH_VIEW,
            { kind: 'TRASH', projectId: asProjectId(grant.scopeId) },
            policyConfig,
          );
        }
        return can(PERMISSION_CODES.TRASH_VIEW, { kind: 'TRASH' }, policyConfig);
      });

      if (role === ORGANIZATION_ROLES.MANAGER && (hasManagedProjectTrash || hasTrashGrant)) {
        return {
          scope: TRASH_VIEW_SCOPES.MANAGED_PROJECTS,
          actorRole: role,
          allowMemberTrashAccess: policyConfig.allowMemberTrashAccess,
          managedProjectCount: scopeSummary.managedProjectIds.length,
          retentionDays,
        };
      }

      const memberAllowed =
        !hasOrgDeny &&
        user !== null &&
        (hasTrashGrant ||
          (policyConfig.allowMemberTrashAccess &&
            (scopeSummary.participatedProjectIds.length === 0 ||
              scopeSummary.participatedProjectIds.some((projectId) =>
                can(
                  PERMISSION_CODES.TRASH_VIEW,
                  { kind: 'TRASH', projectId, createdBy: user.id },
                  policyConfig,
                ),
              ))));

      if (memberAllowed) {
        return {
          scope: TRASH_VIEW_SCOPES.MEMBER_LIMITED,
          actorRole: role,
          allowMemberTrashAccess: policyConfig.allowMemberTrashAccess,
          managedProjectCount: scopeSummary.managedProjectIds.length,
          retentionDays,
        };
      }

      return {
        scope: TRASH_VIEW_SCOPES.RESTRICTED,
        actorRole: role,
        allowMemberTrashAccess: policyConfig.allowMemberTrashAccess,
        managedProjectCount: scopeSummary.managedProjectIds.length,
        retentionDays,
      };
    },
    [
      activeDenyRules,
      activeGrants,
      can,
      scopeSummary.managedProjectIds,
      scopeSummary.participatedProjectIds,
      user,
    ],
  );

  const loadTrashBundle = useCallback(
    async (
      actorUserId: NonNullable<typeof user>['id'],
      targetOrgId: NonNullable<typeof activeOrganization>['id'],
      role: NonNullable<typeof activeOrganization>['role'],
      currentFilters: TrashFilterState,
      targetKey: string,
    ): Promise<LoadedTrashState> => {
      const canReadOrgSettings =
        can(PERMISSION_CODES.ORGANIZATION_VIEW) ||
        can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE);

      const [policyConfig, fullSettings, projectsList] = await Promise.all([
        services.settings
          .getEffectivePolicyConfig(actorUserId, targetOrgId)
          .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG),
        canReadOrgSettings
          ? services.settings.getOrganizationSettings(actorUserId, targetOrgId).catch(() => null)
          : Promise.resolve(null),
        services.projects
          .listProjects(actorUserId, targetOrgId, { includeArchived: true })
          .catch(() => []),
      ]);

      const retentionDays = fullSettings?.pendingPermissionDefaults.trashRetentionDays ?? null;
      const initialBanner = computeScopeBanner(role, policyConfig, retentionDays, false);

      const projectOptions: TrashProjectOption[] = projectsList
        .map((project) => ({ id: project.id, name: project.name }))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (initialBanner.scope === TRASH_VIEW_SCOPES.RESTRICTED) {
        return {
          contextKey: targetKey,
          scopeBanner: initialBanner,
          items: [],
          projectOptions,
          canAttemptRestoreByKey: {},
          canAttemptPurgeByKey: {},
          policyConfig,
        };
      }

      try {
        const items = await services.trash.listTrashItems(actorUserId, targetOrgId, {
          ...(currentFilters.entityType !== undefined
            ? { entityTypes: [currentFilters.entityType] }
            : {}),
          ...(currentFilters.projectId !== undefined
            ? { projectId: currentFilters.projectId }
            : {}),
          ...(currentFilters.searchText.trim().length > 0
            ? { searchText: currentFilters.searchText.trim() }
            : {}),
        });

        const canAttemptRestoreByKey: Record<string, boolean> = {};
        const canAttemptPurgeByKey: Record<string, boolean> = {};

        for (const item of items) {
          const key = getTrashItemKey(item);
          const overrides = buildItemResourceOverrides(item);
          canAttemptRestoreByKey[key] = can(
            PERMISSION_CODES.TRASH_RESTORE,
            overrides,
            policyConfig,
          );
          canAttemptPurgeByKey[key] = can(
            PERMISSION_CODES.TRASH_DELETE_PERMANENTLY,
            { ...overrides, confirmedExplicitly: true },
            policyConfig,
          );
        }

        return {
          contextKey: targetKey,
          scopeBanner: initialBanner,
          items,
          projectOptions,
          canAttemptRestoreByKey,
          canAttemptPurgeByKey,
          policyConfig,
        };
      } catch (error) {
        if (isAppError(error) && error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR) {
          return {
            contextKey: targetKey,
            scopeBanner: computeScopeBanner(role, policyConfig, retentionDays, true),
            items: [],
            projectOptions,
            canAttemptRestoreByKey: {},
            canAttemptPurgeByKey: {},
            policyConfig,
          };
        }
        throw error;
      }
    },
    [can, computeScopeBanner, services.projects, services.settings, services.trash],
  );

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetRole = activeOrganization.role;
    const targetKey = contextKey;

    async function load() {
      try {
        const loaded = await loadTrashBundle(
          actorUserId,
          targetOrgId,
          targetRole,
          filters,
          targetKey,
        );
        if (!isActive) {
          return;
        }
        setState(loaded);
      } catch {
        if (!isActive) {
          return;
        }
        setState({
          ...INITIAL_STATE,
          contextKey: targetKey,
          scopeBanner: {
            ...DEFAULT_SCOPE_BANNER,
            actorRole: targetRole,
          },
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [activeOrganization, contextKey, filters, loadTrashBundle, user]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'trash.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="trash-no-org-heading"
        headingText={intl.formatMessage({ id: 'trash.emptyOrgTitle' })}
      />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = contextKey !== null && !isCurrentContext;

  const handleRestoreItem = async (item: TrashItemSummary) => {
    const itemKey = getTrashItemKey(item);
    setFeedback(null);
    setItemErrorByKey((current) => {
      const next = { ...current };
      delete next[itemKey];
      return next;
    });
    setBusyItemKey(itemKey);
    setBusyAction('restore');

    try {
      await services.trash.restoreTrashItem(user.id, activeOrganization.id, {
        entityType: item.entityType,
        entityId: item.entityId,
      });

      if (contextKey !== null) {
        const refreshed = await loadTrashBundle(
          user.id,
          activeOrganization.id,
          activeOrganization.role,
          filters,
          contextKey,
        );
        setState(refreshed);
      }

      const message = intl.formatMessage({ id: 'trash.restore.success' }, { title: item.title });
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      const resolved = resolveTrashRestoreErrorMessageId(error);
      const message = intl.formatMessage({ id: resolved.messageId });
      setItemErrorByKey((current) => ({
        ...current,
        [itemKey]: message,
      }));
      setFeedback({
        type: 'destructive',
        message,
        restoreErrorReason: resolved.reason,
      });
    } finally {
      setBusyItemKey(null);
      setBusyAction(null);
    }
  };

  const handlePurgeItem = async (input: {
    readonly item: TrashItemSummary;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }): Promise<boolean> => {
    const itemKey = getTrashItemKey(input.item);
    setFeedback(null);
    setItemErrorByKey((current) => {
      const next = { ...current };
      delete next[itemKey];
      return next;
    });
    setBusyItemKey(itemKey);
    setBusyAction('purge');

    try {
      await services.trash.purgeTrashItem(user.id, activeOrganization.id, {
        entityType: input.item.entityType,
        entityId: input.item.entityId,
        confirmedExplicitly: input.confirmedExplicitly,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      });

      if (contextKey !== null) {
        const refreshed = await loadTrashBundle(
          user.id,
          activeOrganization.id,
          activeOrganization.role,
          filters,
          contextKey,
        );
        setState(refreshed);
      }

      const message = intl.formatMessage(
        { id: 'trash.purge.success' },
        { title: input.item.title },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
      return true;
    } catch (error) {
      const resolved = resolveTrashPurgeErrorMessageId(error);
      const message = intl.formatMessage({ id: resolved.messageId });
      setItemErrorByKey((current) => ({
        ...current,
        [itemKey]: message,
      }));
      setFeedback({
        type: 'destructive',
        message,
        purgeErrorReason: resolved.reason,
      });
      return false;
    } finally {
      setBusyItemKey(null);
      setBusyAction(null);
    }
  };

  return (
    <TrashManagementPanel
      organizationName={activeOrganization.name}
      scopeBanner={state.scopeBanner}
      items={state.items}
      projectOptions={state.projectOptions}
      filters={filters}
      canAttemptRestoreByKey={state.canAttemptRestoreByKey}
      canAttemptPurgeByKey={state.canAttemptPurgeByKey}
      itemErrorByKey={itemErrorByKey}
      requiresReinforcedConfirmation={!state.policyConfig.allowUnconfirmedIrreversibleActions}
      isLoading={isLoading}
      busyItemKey={busyItemKey}
      busyAction={busyAction}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onChangeFilters={(next) => {
        setFeedback(null);
        setFilters(next);
      }}
      onClearFilters={() => {
        setFeedback(null);
        setFilters(INITIAL_FILTERS);
      }}
      onRestoreItem={handleRestoreItem}
      onPurgeItem={handlePurgeItem}
    />
  );
}

export default TrashPage;
