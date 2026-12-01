import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import { DEMO_CREDENTIALS_BY_ROLE } from '@/modules/authentication';
import {
  DemoAccessPanel,
  type DemoProfileOption,
} from '@/modules/authentication/presentation/demo-access-panel';
import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  PERMISSION_CODES,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import type { BackupMaintenanceEventSnapshot, BackupPanelFeedback } from '@/modules/backups';
import { DemoMaintenancePanel, resolveBackupErrorMessageId } from '@/modules/backups/presentation';
import { isAppError } from '@/shared/errors';
import { getErrorMessageId } from '@/shared/i18n';
import { ORGANIZATION_ROLES, asEntityId, type OrganizationRole } from '@/shared/kernel';

const DEMO_PROFILES: readonly DemoProfileOption[] = [
  DEMO_CREDENTIALS_BY_ROLE[ORGANIZATION_ROLES.ADMIN],
  DEMO_CREDENTIALS_BY_ROLE[ORGANIZATION_ROLES.MANAGER],
  DEMO_CREDENTIALS_BY_ROLE[ORGANIZATION_ROLES.MEMBER],
];

interface LoadedMaintenanceState {
  readonly contextKey: string | null;
  readonly events: readonly BackupMaintenanceEventSnapshot[];
  readonly policyConfig: AuthorizationPolicyConfig;
}

const INITIAL_MAINTENANCE_STATE: LoadedMaintenanceState = {
  contextKey: null,
  events: [],
  policyConfig: DEFAULT_AUTHORIZATION_POLICY_CONFIG,
};

export function DemoPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const { services } = useComposition();
  const { isAuthenticated, user, enterDemoProfile } = useAuth();
  const { activeOrganization, isDemoOrganization, refreshOrganizations } = useOrganization();
  const { can, refreshPermissions } = usePermission();

  const [loadingRole, setLoadingRole] = useState<OrganizationRole | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [maintenanceState, setMaintenanceState] =
    useState<LoadedMaintenanceState>(INITIAL_MAINTENANCE_STATE);
  const [isRestoringDemo, setIsRestoringDemo] = useState<boolean>(false);
  const [maintenanceFeedback, setMaintenanceFeedback] = useState<BackupPanelFeedback | null>(null);

  const demoResource =
    isAuthenticated && user !== null && isDemoOrganization && activeOrganization !== null
      ? {
          kind: 'DEMO' as const,
          id: asEntityId(activeOrganization.id),
          exists: true,
          organizationId: activeOrganization.id,
        }
      : null;

  const canViewDemoMaintenance =
    demoResource !== null && can(PERMISSION_CODES.DEMO_MAINTENANCE_VIEW, demoResource);
  const canRestoreDemo =
    demoResource !== null &&
    can(PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE, {
      ...demoResource,
      confirmedExplicitly: true,
    });

  const showMaintenancePanel =
    isAuthenticated &&
    user !== null &&
    isDemoOrganization &&
    activeOrganization !== null &&
    (canViewDemoMaintenance || canRestoreDemo);

  const maintenanceContextKey =
    showMaintenancePanel && user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${canViewDemoMaintenance ? '1' : '0'}`
      : null;

  const reloadMaintenanceData = useCallback(async () => {
    if (
      !showMaintenancePanel ||
      user === null ||
      activeOrganization === null ||
      maintenanceContextKey === null
    ) {
      return;
    }

    const [events, policyConfig] = await Promise.all([
      canViewDemoMaintenance
        ? services.backups.listDemoMaintenanceEvents(user.id, activeOrganization.id).catch(() => [])
        : Promise.resolve([]),
      services.settings
        .getEffectivePolicyConfig(user.id, activeOrganization.id)
        .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG),
    ]);

    setMaintenanceState({
      contextKey: maintenanceContextKey,
      events,
      policyConfig,
    });
  }, [
    activeOrganization,
    canViewDemoMaintenance,
    maintenanceContextKey,
    services.backups,
    services.settings,
    showMaintenancePanel,
    user,
  ]);

  useEffect(() => {
    if (
      !showMaintenancePanel ||
      user === null ||
      activeOrganization === null ||
      maintenanceContextKey === null
    ) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = maintenanceContextKey;

    async function load() {
      const [events, policyConfig] = await Promise.all([
        canViewDemoMaintenance
          ? services.backups.listDemoMaintenanceEvents(actorUserId, targetOrgId).catch(() => [])
          : Promise.resolve([]),
        services.settings
          .getEffectivePolicyConfig(actorUserId, targetOrgId)
          .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG),
      ]);

      if (!isActive) {
        return;
      }

      setMaintenanceState({
        contextKey: targetKey,
        events,
        policyConfig,
      });
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [
    activeOrganization,
    canViewDemoMaintenance,
    maintenanceContextKey,
    services.backups,
    services.settings,
    showMaintenancePanel,
    user,
  ]);

  const handleEnterProfile = async (role: OrganizationRole) => {
    setErrorMessage(null);
    setLoadingRole(role);
    try {
      await enterDemoProfile({ role, persistent: true });
      await navigate('/organizations', { replace: true });
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setErrorMessage(intl.formatMessage({ id: messageId }));
    } finally {
      setLoadingRole(null);
    }
  };

  const handleRestoreDemoBaseline = async (input: {
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }): Promise<boolean> => {
    if (user === null || activeOrganization === null) {
      return false;
    }
    setMaintenanceFeedback(null);
    setIsRestoringDemo(true);
    try {
      await services.backups.restoreDemoOrganization(user.id, activeOrganization.id, {
        confirmedExplicitly: input.confirmedExplicitly,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      });
      await refreshOrganizations();
      await refreshPermissions();
      await reloadMaintenanceData();
      setMaintenanceFeedback({
        type: 'success',
        message: intl.formatMessage({ id: 'backups.demoMaintenance.restoreSuccess' }),
      });
      return true;
    } catch (error) {
      const resolved = resolveBackupErrorMessageId(error);
      setMaintenanceFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
      return false;
    } finally {
      setIsRestoringDemo(false);
    }
  };

  const isMaintenanceLoading =
    maintenanceContextKey !== null && maintenanceState.contextKey !== maintenanceContextKey;

  return (
    <div className="space-y-8">
      <DemoAccessPanel
        profiles={DEMO_PROFILES}
        activeDemoRole={
          isDemoOrganization && activeOrganization !== null ? activeOrganization.role : null
        }
        loadingRole={loadingRole}
        errorMessage={errorMessage}
        onEnterProfile={handleEnterProfile}
      />

      {showMaintenancePanel ? (
        <DemoMaintenancePanel
          canViewHistory={canViewDemoMaintenance}
          canRestoreBaseline={canRestoreDemo}
          requiresReinforcedConfirmation={
            !maintenanceState.policyConfig.allowUnconfirmedIrreversibleActions
          }
          events={
            maintenanceState.contextKey === maintenanceContextKey ? maintenanceState.events : []
          }
          isLoading={isMaintenanceLoading}
          isRestoring={isRestoringDemo}
          feedback={maintenanceFeedback}
          onRestoreDemoBaseline={handleRestoreDemoBaseline}
        />
      ) : null}
    </div>
  );
}

export default DemoPage;
