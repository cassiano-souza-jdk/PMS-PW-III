import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { useComposition } from '@/app/composition';
import { useAuth, useOrganization, usePermission } from '@/app/providers';
import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  PERMISSION_CODES,
  type AuthorizationPolicyConfig,
} from '@/modules/authorization';
import {
  createBackupExportBlobResult,
  toBackupListItemView,
  type BackupKind,
  type BackupListItemView,
  type BackupPanelFeedback,
  type BackupPreviewState,
} from '@/modules/backups';
import {
  BACKUP_KIND_LABEL_IDS,
  BackupsManagementPanel,
  resolveBackupErrorMessageId,
  resolveBackupPreviewError,
  triggerBackupBlobDownload,
} from '@/modules/backups/presentation';
import { asEntityId, type BackupId } from '@/shared/kernel';
import { TaskPageStatusView } from './task-page-status-view';

interface LoadedBackupsState {
  readonly contextKey: string | null;
  readonly backups: readonly BackupListItemView[];
  readonly policyConfig: AuthorizationPolicyConfig;
  readonly canView: boolean;
}

const INITIAL_STATE: LoadedBackupsState = {
  contextKey: null,
  backups: [],
  policyConfig: DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  canView: false,
};

export function BackupsPage() {
  const intl = useIntl();
  const { services } = useComposition();
  const { user } = useAuth();
  const { activeOrganization, refreshOrganizations } = useOrganization();
  const { can, refreshPermissions } = usePermission();

  const [selectedKindFilter, setSelectedKindFilter] = useState<BackupKind | undefined>(undefined);
  const [state, setState] = useState<LoadedBackupsState>(INITIAL_STATE);
  const [previewState, setPreviewState] = useState<BackupPreviewState>({ status: 'IDLE' });
  const [isCreatingKind, setIsCreatingKind] = useState<BackupKind | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isMutatingRestoreOrImport, setIsMutatingRestoreOrImport] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<BackupPanelFeedback | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');

  const contextKey =
    user !== null && activeOrganization !== null
      ? `${user.id}:${activeOrganization.id}:${selectedKindFilter ?? 'ALL'}`
      : null;

  const reloadBackups = useCallback(
    async (kindFilter: BackupKind | undefined) => {
      if (user === null || activeOrganization === null) {
        return;
      }
      const policyConfig = await services.settings
        .getEffectivePolicyConfig(user.id, activeOrganization.id)
        .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG);

      const backupResource = {
        kind: 'BACKUP' as const,
        id: asEntityId(activeOrganization.id),
        exists: true,
        organizationId: activeOrganization.id,
      };
      const allowedView = can(PERMISSION_CODES.BACKUP_VIEW, backupResource, policyConfig);
      if (!allowedView) {
        setState({
          contextKey: `${user.id}:${activeOrganization.id}:${kindFilter ?? 'ALL'}`,
          backups: [],
          policyConfig,
          canView: false,
        });
        return;
      }

      const list = await services.backups.listBackups(user.id, activeOrganization.id, kindFilter);
      setState({
        contextKey: `${user.id}:${activeOrganization.id}:${kindFilter ?? 'ALL'}`,
        backups: list.map(toBackupListItemView),
        policyConfig,
        canView: true,
      });
    },
    [activeOrganization, can, services.backups, services.settings, user],
  );

  useEffect(() => {
    if (user === null || activeOrganization === null || contextKey === null) {
      return;
    }

    let isActive = true;
    const targetUserId = user.id;
    const targetOrgId = activeOrganization.id;
    const targetKey = contextKey;
    const kindFilter = selectedKindFilter;

    async function load() {
      const policyConfig = await services.settings
        .getEffectivePolicyConfig(targetUserId, targetOrgId)
        .catch(() => DEFAULT_AUTHORIZATION_POLICY_CONFIG);

      const allowedView = can(
        PERMISSION_CODES.BACKUP_VIEW,
        {
          kind: 'BACKUP',
          id: asEntityId(targetOrgId),
          exists: true,
          organizationId: targetOrgId,
        },
        policyConfig,
      );

      if (!allowedView) {
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          backups: [],
          policyConfig,
          canView: false,
        });
        return;
      }

      try {
        const list = await services.backups.listBackups(targetUserId, targetOrgId, kindFilter);
        if (!isActive) {
          return;
        }
        setState({
          contextKey: targetKey,
          backups: list.map(toBackupListItemView),
          policyConfig,
          canView: true,
        });
      } catch (error) {
        if (!isActive) {
          return;
        }
        const resolved = resolveBackupErrorMessageId(error);
        setState({
          contextKey: targetKey,
          backups: [],
          policyConfig,
          canView: resolved.errorCode !== 'AUTHORIZATION_ERROR',
        });
        setFeedback({
          type: 'destructive',
          message: intl.formatMessage({ id: resolved.messageId }),
          ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
        });
      }
    }

    void load();

    return () => {
      isActive = false;
    };
  }, [
    activeOrganization,
    can,
    contextKey,
    intl,
    selectedKindFilter,
    services.backups,
    services.settings,
    user,
  ]);

  useEffect(() => {
    const shortName = intl.formatMessage({ id: 'app.shortName' });
    if (activeOrganization === null) {
      document.title = `${intl.formatMessage({ id: 'organizations.title' })} | ${shortName}`;
      return;
    }
    document.title = intl.formatMessage({ id: 'backups.pageTitle' });
  }, [activeOrganization, intl]);

  if (user === null) {
    return null;
  }

  if (activeOrganization === null) {
    return (
      <TaskPageStatusView
        kind="no-org"
        headingId="backups-no-org-heading"
        headingText={intl.formatMessage({ id: 'backups.emptyOrgTitle' })}
      />
    );
  }

  const isCurrentContext = contextKey !== null && state.contextKey === contextKey;
  const isLoading = contextKey !== null && !isCurrentContext;

  const orgBackupResource = {
    kind: 'BACKUP' as const,
    id: asEntityId(activeOrganization.id),
    exists: true,
    organizationId: activeOrganization.id,
  };
  const orgDataResource = {
    kind: 'DATA' as const,
    id: asEntityId(activeOrganization.id),
    exists: true,
    organizationId: activeOrganization.id,
  };

  const canViewBackups = isCurrentContext
    ? state.canView
    : can(PERMISSION_CODES.BACKUP_VIEW, orgBackupResource, state.policyConfig);
  const canCreateBackup = can(
    PERMISSION_CODES.BACKUP_CREATE,
    orgBackupResource,
    state.policyConfig,
  );
  const canExportData = can(PERMISSION_CODES.DATA_EXPORT, orgDataResource, state.policyConfig);
  const canRestoreBackup = can(
    PERMISSION_CODES.BACKUP_RESTORE,
    { ...orgBackupResource, confirmedExplicitly: true },
    state.policyConfig,
  );
  const canImportData = can(
    PERMISSION_CODES.DATA_IMPORT,
    { ...orgDataResource, confirmedExplicitly: true },
    state.policyConfig,
  );
  const requiresReinforcedConfirmation = !state.policyConfig.allowUnconfirmedIrreversibleActions;

  const handleCreateBackup = async (
    kind: Extract<BackupKind, 'MANUAL' | 'AUTO_DAILY'>,
    reason?: string,
  ): Promise<boolean> => {
    setFeedback(null);
    setIsCreatingKind(kind);
    try {
      const created = await services.backups.createBackup(user.id, activeOrganization.id, {
        kind,
        ...(reason !== undefined ? { reason } : {}),
      });
      await reloadBackups(selectedKindFilter);
      const view = toBackupListItemView(created);
      const message = intl.formatMessage(
        { id: 'backups.create.success' },
        {
          kind: intl.formatMessage({ id: BACKUP_KIND_LABEL_IDS[created.kind] }),
          count: view.totalEntityCount,
        },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
      return true;
    } catch (error) {
      const resolved = resolveBackupErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
      return false;
    } finally {
      setIsCreatingKind(null);
    }
  };

  const handleExportOrganization = async () => {
    setFeedback(null);
    setIsExporting(true);
    try {
      const envelope = await services.backups.exportOrganizationBackup(
        user.id,
        activeOrganization.id,
      );
      const blobResult = createBackupExportBlobResult(envelope, activeOrganization.slug);
      triggerBackupBlobDownload(blobResult);
      const message = intl.formatMessage(
        { id: 'backups.export.success' },
        {
          fileName: blobResult.metadata.fileName,
          hash: blobResult.metadata.integrityHash,
        },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
    } catch (error) {
      const resolved = resolveBackupErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePreviewRestore = async (backupId: BackupId) => {
    setFeedback(null);
    setPreviewState({ status: 'LOADING' });
    try {
      const preview = await services.backups.previewBackupRestore(
        user.id,
        activeOrganization.id,
        backupId,
      );
      setPreviewState({ status: 'READY', preview });
    } catch (error) {
      const resolved = resolveBackupPreviewError(error);
      const message =
        resolved.schemaVersion !== undefined
          ? intl.formatMessage(
              { id: resolved.messageId },
              { schemaVersion: resolved.schemaVersion },
            )
          : intl.formatMessage({ id: resolved.messageId });
      setPreviewState({
        status: 'ERROR',
        reason: resolved.reason,
        message,
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
    }
  };

  const handlePreviewImport = async (rawJson: string) => {
    setFeedback(null);
    setPreviewState({ status: 'LOADING' });
    try {
      const preview = await services.backups.previewBackupImport(user.id, activeOrganization.id, {
        envelope: rawJson,
      });
      setPreviewState({ status: 'READY', preview });
    } catch (error) {
      const resolved = resolveBackupPreviewError(error);
      const message =
        resolved.schemaVersion !== undefined
          ? intl.formatMessage(
              { id: resolved.messageId },
              { schemaVersion: resolved.schemaVersion },
            )
          : intl.formatMessage({ id: resolved.messageId });
      setPreviewState({
        status: 'ERROR',
        reason: resolved.reason,
        message,
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
    }
  };

  const handleConfirmRestore = async (input: {
    readonly backupId: BackupId;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }): Promise<boolean> => {
    setFeedback(null);
    setIsMutatingRestoreOrImport(true);
    try {
      const result = await services.backups.restoreBackup(
        user.id,
        activeOrganization.id,
        input.backupId,
        {
          confirmedExplicitly: input.confirmedExplicitly,
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
        },
      );
      setPreviewState({ status: 'IDLE' });
      await refreshOrganizations();
      await refreshPermissions();
      await reloadBackups(selectedKindFilter);
      const message = intl.formatMessage(
        { id: 'backups.restore.success' },
        { preRestoreBackupId: result.preRestoreBackupId },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
      return true;
    } catch (error) {
      const resolved = resolveBackupErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
      return false;
    } finally {
      setIsMutatingRestoreOrImport(false);
    }
  };

  const handleConfirmImport = async (input: {
    readonly rawJson: string;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }): Promise<boolean> => {
    setFeedback(null);
    setIsMutatingRestoreOrImport(true);
    try {
      const result = await services.backups.importOrganizationData(user.id, activeOrganization.id, {
        envelope: input.rawJson,
        confirmedExplicitly: input.confirmedExplicitly,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      });
      setPreviewState({ status: 'IDLE' });
      await refreshOrganizations();
      await refreshPermissions();
      await reloadBackups(selectedKindFilter);
      const message = intl.formatMessage(
        { id: 'backups.import.success' },
        { preRestoreBackupId: result.preRestoreBackupId },
      );
      setFeedback({ type: 'success', message });
      setAnnouncement(message);
      return true;
    } catch (error) {
      const resolved = resolveBackupErrorMessageId(error);
      setFeedback({
        type: 'destructive',
        message: intl.formatMessage({ id: resolved.messageId }),
        ...(resolved.errorCode !== undefined ? { errorCode: resolved.errorCode } : {}),
      });
      return false;
    } finally {
      setIsMutatingRestoreOrImport(false);
    }
  };

  return (
    <BackupsManagementPanel
      organizationName={activeOrganization.name}
      actorRole={activeOrganization.role}
      canViewBackups={canViewBackups}
      canCreateBackup={canCreateBackup}
      canExportData={canExportData}
      canRestoreBackup={canRestoreBackup}
      canImportData={canImportData}
      requiresReinforcedConfirmation={requiresReinforcedConfirmation}
      backups={state.backups}
      selectedKindFilter={selectedKindFilter}
      previewState={previewState}
      isLoading={isLoading}
      isCreatingKind={isCreatingKind}
      isExporting={isExporting}
      isMutatingRestoreOrImport={isMutatingRestoreOrImport}
      feedback={feedback}
      announcement={announcement}
      focusHeadingTrigger={`${user.id}:${activeOrganization.id}`}
      onChangeKindFilter={(kind) => {
        setFeedback(null);
        setSelectedKindFilter(kind);
      }}
      onCreateBackup={handleCreateBackup}
      onExportOrganization={handleExportOrganization}
      onPreviewRestore={handlePreviewRestore}
      onPreviewImport={handlePreviewImport}
      onClearPreview={() => setPreviewState({ status: 'IDLE' })}
      onConfirmRestore={handleConfirmRestore}
      onConfirmImport={handleConfirmImport}
    />
  );
}

export default BackupsPage;
