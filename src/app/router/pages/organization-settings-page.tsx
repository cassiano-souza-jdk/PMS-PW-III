import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  PERMISSION_CODES,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import type { Organization, OrganizationMemberDetails } from '@/modules/organizations';
import {
  OrganizationSettingsPanel,
  type OrganizationSettingsFeedback,
  type UpdateOrganizationFormValues,
} from '@/modules/organizations/presentation/organization-settings-panel';
import {
  toAuthorizationPolicyConfig,
  type OrganizationSettings,
  type SettingsPanelFeedback,
  type UpdateOrganizationSettingsServiceInput,
} from '@/modules/settings';
import { UnifiedOrganizationSettingsPanel } from '@/modules/settings/presentation';
import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { getErrorMessageId, type MessageId } from '@/shared/i18n';
import {
  MEMBERSHIP_STATUSES,
  asEntityId,
  type OrganizationRole,
  type UserId,
} from '@/shared/kernel';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui';

const ROLE_LABEL_ID_BY_CODE: Readonly<Record<OrganizationRole, MessageId>> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

interface LoadedOrgData {
  readonly orgId: string | null;
  readonly details: Organization | null;
  readonly members: readonly OrganizationMemberDetails[];
  readonly settings: OrganizationSettings | null;
  readonly policyConfig: AuthorizationPolicyConfig | null;
  readonly allowManagerViewIndividualProductivity: boolean;
}

const INITIAL_LOADED_DATA: LoadedOrgData = {
  orgId: null,
  details: null,
  members: [],
  settings: null,
  policyConfig: null,
  allowManagerViewIndividualProductivity: false,
};

export function OrganizationSettingsPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization, refreshOrganizations } = useOrganization();
  const { can, refreshPermissions } = usePermission();

  const [loadedData, setLoadedData] = useState<LoadedOrgData>(INITIAL_LOADED_DATA);
  const [detailsFeedback, setDetailsFeedback] = useState<OrganizationSettingsFeedback | null>(null);
  const [membersFeedback, setMembersFeedback] = useState<OrganizationSettingsFeedback | null>(null);
  const [visibilityFeedback, setVisibilityFeedback] = useState<OrganizationSettingsFeedback | null>(
    null,
  );
  const [unifiedSettingsFeedback, setUnifiedSettingsFeedback] =
    useState<SettingsPanelFeedback | null>(null);
  const [isSavingUnifiedSettings, setIsSavingUnifiedSettings] = useState<boolean>(false);

  const canViewDetails = can(PERMISSION_CODES.ORGANIZATION_VIEW);
  const canUpdateDetails = can(PERMISSION_CODES.ORGANIZATION_UPDATE);
  const canViewMembers = can(PERMISSION_CODES.ORGANIZATION_MEMBERS_VIEW);
  const canManageRoles = can(PERMISSION_CODES.ORGANIZATION_ROLES_MANAGE);
  const canManageMembers = can(PERMISSION_CODES.ORGANIZATION_MEMBERS_MANAGE);
  const canCheckVisibilitySettings = can(PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE);

  useEffect(() => {
    if (user === null || activeOrganization === null) {
      return;
    }

    let isActive = true;
    const actorUserId = user.id;
    const targetOrgId = activeOrganization.id;

    async function loadOrganizationData() {
      const canReadFullSettings = canViewDetails || canCheckVisibilitySettings;
      const [detailsResult, membersResult, fullSettings, effectivePolicy, visibilityResult] =
        await Promise.all([
          canViewDetails
            ? services.organizations
                .getOrganizationDetails(actorUserId, targetOrgId)
                .catch(() => null)
            : Promise.resolve(null),
          canViewMembers
            ? services.organizations
                .listOrganizationMembers(actorUserId, targetOrgId)
                .catch(() => [])
            : Promise.resolve([]),
          canReadFullSettings
            ? services.settings.getOrganizationSettings(actorUserId, targetOrgId).catch(() => null)
            : Promise.resolve(null),
          !canReadFullSettings
            ? services.settings
                .getEffectivePolicyConfig(actorUserId, targetOrgId)
                .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG)
            : Promise.resolve(null),
          canCheckVisibilitySettings
            ? services.bottlenecks
                .getIndividualProductivityVisibility(actorUserId, targetOrgId)
                .catch(() => null)
            : Promise.resolve(null),
        ]);

      if (!isActive) {
        return;
      }

      const policyConfig =
        fullSettings !== null
          ? toAuthorizationPolicyConfig(fullSettings)
          : (effectivePolicy ?? DEFAULT_AUTHORIZATION_POLICY_CONFIG);

      setLoadedData({
        orgId: targetOrgId,
        details: detailsResult,
        members: membersResult,
        settings: fullSettings,
        policyConfig,
        allowManagerViewIndividualProductivity:
          visibilityResult?.allowManagerViewIndividualProductivity ??
          policyConfig.allowManagerViewIndividualProductivity,
      });
    }

    void loadOrganizationData();

    return () => {
      isActive = false;
    };
  }, [
    activeOrganization,
    canCheckVisibilitySettings,
    canViewDetails,
    canViewMembers,
    services.bottlenecks,
    services.organizations,
    services.settings,
    user,
  ]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <Card className="mx-auto max-w-2xl">
        <CardHeader>
          <CardTitle>{intl.formatMessage({ id: 'organizations.emptyTitle' })}</CardTitle>
          <CardDescription>
            {intl.formatMessage({ id: 'organizations.emptyDescription' })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link to="/organizations">{intl.formatMessage({ id: 'nav.organizations' })}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const isCurrentOrgLoaded = loadedData.orgId === activeOrganization.id;
  const currentDetails = isCurrentOrgLoaded ? loadedData.details : null;
  const currentMembers = isCurrentOrgLoaded ? loadedData.members : [];
  const currentPolicyConfig =
    isCurrentOrgLoaded && loadedData.policyConfig !== null ? loadedData.policyConfig : undefined;
  const canManageProductivityVisibility = can(
    PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
    {
      kind: 'ORGANIZATION',
      id: asEntityId(activeOrganization.id),
      exists: true,
      organizationId: activeOrganization.id,
      ...(currentDetails?.deletedAt !== undefined ? { deletedAt: currentDetails.deletedAt } : {}),
    },
    currentPolicyConfig,
  );

  const handleUpdateOrganization = async (values: UpdateOrganizationFormValues) => {
    setDetailsFeedback(null);
    try {
      const updated = await services.organizations.updateOrganization(
        user.id,
        activeOrganization.id,
        {
          name: values.name,
          description: values.description.trim() === '' ? null : values.description.trim(),
        },
      );
      setLoadedData((current) => ({
        ...current,
        orgId: activeOrganization.id,
        details: updated,
      }));
      await refreshOrganizations();
      setDetailsFeedback({
        type: 'success',
        message: intl.formatMessage({ id: 'organizations.details.saveSuccess' }),
      });
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setDetailsFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    }
  };

  const handleChangeMemberRole = async (targetUserId: UserId, role: OrganizationRole) => {
    setMembersFeedback(null);
    const targetMember = currentMembers.find((member) => member.userId === targetUserId);
    try {
      await services.organizations.changeMemberRole(
        user.id,
        activeOrganization.id,
        targetUserId,
        role,
      );
      const updatedMembers = await services.organizations.listOrganizationMembers(
        user.id,
        activeOrganization.id,
      );
      setLoadedData((current) => ({
        ...current,
        orgId: activeOrganization.id,
        members: updatedMembers,
      }));
      await refreshOrganizations();
      setMembersFeedback({
        type: 'success',
        message: intl.formatMessage(
          { id: 'organizations.members.changeRoleSuccess' },
          {
            name: targetMember?.displayName ?? '',
            role: intl.formatMessage({ id: ROLE_LABEL_ID_BY_CODE[role] }),
          },
        ),
      });
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.CONFLICT) {
        setMembersFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: 'organizations.leave.lastAdminError' }),
        });
        return;
      }
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setMembersFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    }
  };

  const handleToggleMemberStatus = async (
    targetUserId: UserId,
    nextStatus: 'ACTIVE' | 'SUSPENDED',
  ) => {
    setMembersFeedback(null);
    const targetMember = currentMembers.find((member) => member.userId === targetUserId);
    try {
      await services.organizations.suspendOrReactivateMember(
        user.id,
        activeOrganization.id,
        targetUserId,
        nextStatus,
      );
      const updatedMembers = await services.organizations.listOrganizationMembers(
        user.id,
        activeOrganization.id,
      );
      setLoadedData((current) => ({
        ...current,
        orgId: activeOrganization.id,
        members: updatedMembers,
      }));
      setMembersFeedback({
        type: 'success',
        message: intl.formatMessage(
          {
            id:
              nextStatus === MEMBERSHIP_STATUSES.SUSPENDED
                ? 'organizations.members.suspendSuccess'
                : 'organizations.members.reactivateSuccess',
          },
          { name: targetMember?.displayName ?? '' },
        ),
      });
    } catch (error) {
      if (isAppError(error) && error.code === APP_ERROR_CODES.CONFLICT) {
        setMembersFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: 'organizations.leave.lastAdminError' }),
        });
        return;
      }
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setMembersFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    }
  };

  const handleUpdateProductivityVisibility = async (input: {
    readonly allowManagerViewIndividualProductivity: boolean;
    readonly justification?: string;
  }) => {
    setVisibilityFeedback(null);
    try {
      const updated = await services.bottlenecks.updateIndividualProductivityVisibility(
        user.id,
        activeOrganization.id,
        input,
      );
      const updatedSettings = await services.settings
        .getOrganizationSettings(user.id, activeOrganization.id)
        .catch(() => loadedData.settings);
      const nextPolicyConfig =
        updatedSettings !== null
          ? toAuthorizationPolicyConfig(updatedSettings)
          : await services.settings
              .getEffectivePolicyConfig(user.id, activeOrganization.id)
              .catch(() => loadedData.policyConfig);
      setLoadedData((current) => ({
        ...current,
        orgId: activeOrganization.id,
        settings: updatedSettings,
        policyConfig: nextPolicyConfig,
        allowManagerViewIndividualProductivity: updated.allowManagerViewIndividualProductivity,
      }));
      await refreshPermissions();
      setVisibilityFeedback({
        type: 'success',
        message: intl.formatMessage({ id: 'settings.productivityVisibility.saveSuccess' }),
      });
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setVisibilityFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
      });
    }
  };

  const handleUpdateUnifiedSettings = async (input: UpdateOrganizationSettingsServiceInput) => {
    setUnifiedSettingsFeedback(null);
    setIsSavingUnifiedSettings(true);
    try {
      const updated = await services.settings.updateOrganizationSettings(
        user.id,
        activeOrganization.id,
        input,
      );
      const nextPolicyConfig = toAuthorizationPolicyConfig(updated);
      setLoadedData((current) => ({
        ...current,
        orgId: activeOrganization.id,
        settings: updated,
        policyConfig: nextPolicyConfig,
        allowManagerViewIndividualProductivity:
          updated.pendingPermissionDefaults.allowManagerViewIndividualProductivity,
      }));
      await refreshPermissions();
      setUnifiedSettingsFeedback({
        type: 'success',
        message: intl.formatMessage({ id: 'settings.unified.saveSuccess' }),
      });
    } catch (error) {
      const messageId = isAppError(error)
        ? getErrorMessageId(error.code)
        : 'errors.UNEXPECTED_ERROR';
      setUnifiedSettingsFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: messageId }),
        ...(isAppError(error) ? { errorCode: error.code } : {}),
      });
    } finally {
      setIsSavingUnifiedSettings(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <OrganizationSettingsPanel
        organizationName={currentDetails?.name ?? activeOrganization.name}
        organizationSlug={currentDetails?.slug ?? activeOrganization.slug}
        {...(currentDetails?.description !== undefined
          ? { organizationDescription: currentDetails.description }
          : {})}
        isDemo={activeOrganization.isDemo}
        actorRole={activeOrganization.role}
        currentUserId={user.id}
        canViewDetails={canViewDetails}
        canUpdateDetails={canUpdateDetails}
        canViewMembers={canViewMembers}
        canManageRoles={canManageRoles}
        canManageMembers={canManageMembers}
        canManageProductivityVisibility={canManageProductivityVisibility}
        allowManagerViewIndividualProductivity={
          isCurrentOrgLoaded ? loadedData.allowManagerViewIndividualProductivity : false
        }
        members={currentMembers}
        isLoadingDetails={canViewDetails && !isCurrentOrgLoaded}
        isLoadingMembers={canViewMembers && !isCurrentOrgLoaded}
        isLoadingProductivityVisibility={canManageProductivityVisibility && !isCurrentOrgLoaded}
        detailsFeedback={detailsFeedback}
        membersFeedback={membersFeedback}
        productivityVisibilityFeedback={visibilityFeedback}
        onUpdateOrganization={handleUpdateOrganization}
        onChangeMemberRole={handleChangeMemberRole}
        onToggleMemberStatus={handleToggleMemberStatus}
        onUpdateProductivityVisibility={handleUpdateProductivityVisibility}
      />

      <UnifiedOrganizationSettingsPanel
        settings={isCurrentOrgLoaded ? loadedData.settings : null}
        canManageSettings={canManageProductivityVisibility}
        isLoading={canCheckVisibilitySettings && !isCurrentOrgLoaded}
        isSaving={isSavingUnifiedSettings}
        feedback={unifiedSettingsFeedback}
        onSave={handleUpdateUnifiedSettings}
      />
    </div>
  );
}

export default OrganizationSettingsPage;
