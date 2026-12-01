import {
  IconDatabaseExport,
  IconDatabaseImport,
  IconEye,
  IconHistory,
  IconPlus,
  IconRestore,
  IconShieldCheck,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { useIntl } from 'react-intl';
import type { BackupId, OrganizationRole } from '@/shared/kernel';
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
  BACKUP_KIND_LIST,
  BACKUP_KINDS,
  BACKUP_REINFORCED_TARGETS,
  BACKUP_RETENTION_POLICY_SUMMARY,
  type BackupKind,
  type BackupListItemView,
  type BackupPanelFeedback,
  type BackupPreviewState,
  type BackupReinforcedConfirmationTarget,
} from '../application/contracts';
import {
  BACKUP_KIND_LABEL_IDS,
  BACKUP_ROLE_LABEL_IDS,
  BACKUP_SELECT_CLASS_NAME,
} from './backup-ui-helpers';

export interface BackupsManagementPanelProps {
  readonly organizationName: string;
  readonly actorRole: OrganizationRole;
  readonly canViewBackups: boolean;
  readonly canCreateBackup: boolean;
  readonly canExportData: boolean;
  readonly canRestoreBackup: boolean;
  readonly canImportData: boolean;
  readonly requiresReinforcedConfirmation: boolean;
  readonly backups: readonly BackupListItemView[];
  readonly selectedKindFilter?: BackupKind;
  readonly previewState: BackupPreviewState;
  readonly isLoading: boolean;
  readonly isCreatingKind: BackupKind | null;
  readonly isExporting: boolean;
  readonly isMutatingRestoreOrImport: boolean;
  readonly feedback: BackupPanelFeedback | null;
  readonly announcement: string;
  readonly focusHeadingTrigger?: string;
  readonly onChangeKindFilter: (kind?: BackupKind) => void;
  readonly onCreateBackup: (
    kind: Extract<BackupKind, 'MANUAL' | 'AUTO_DAILY'>,
    reason?: string,
  ) => Promise<boolean>;
  readonly onExportOrganization: () => Promise<void>;
  readonly onPreviewRestore: (backupId: BackupId) => Promise<void>;
  readonly onPreviewImport: (rawJson: string) => Promise<void>;
  readonly onClearPreview: () => void;
  readonly onConfirmRestore: (input: {
    readonly backupId: BackupId;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }) => Promise<boolean>;
  readonly onConfirmImport: (input: {
    readonly rawJson: string;
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }) => Promise<boolean>;
}

interface ConfirmModalDraft {
  readonly target: Extract<BackupReinforcedConfirmationTarget, 'RESTORE_BACKUP' | 'IMPORT_DATA'>;
  readonly backupId?: BackupId;
}

export function BackupsManagementPanel({
  organizationName,
  actorRole,
  canViewBackups,
  canCreateBackup,
  canExportData,
  canRestoreBackup,
  canImportData,
  requiresReinforcedConfirmation,
  backups,
  selectedKindFilter,
  previewState,
  isLoading,
  isCreatingKind,
  isExporting,
  isMutatingRestoreOrImport,
  feedback,
  announcement,
  focusHeadingTrigger,
  onChangeKindFilter,
  onCreateBackup,
  onExportOrganization,
  onPreviewRestore,
  onPreviewImport,
  onClearPreview,
  onConfirmRestore,
  onConfirmImport,
}: BackupsManagementPanelProps) {
  const intl = useIntl();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const confirmCheckboxRef = useRef<HTMLInputElement | null>(null);

  const headingId = useId();
  const reasonInputId = useId();
  const kindFilterId = useId();
  const importFileInputId = useId();
  const importTextareaId = useId();
  const modalTitleId = useId();
  const modalDescriptionId = useId();
  const modalCheckboxId = useId();
  const modalPhraseId = useId();
  const modalReasonId = useId();

  const [createReason, setCreateReason] = useState<string>('');
  const [importJsonText, setImportJsonText] = useState<string>('');
  const [modalDraft, setModalDraft] = useState<ConfirmModalDraft | null>(null);
  const [modalCheckboxChecked, setModalCheckboxChecked] = useState<boolean>(false);
  const [modalTypedPhrase, setModalTypedPhrase] = useState<string>('');
  const [modalReason, setModalReason] = useState<string>('');

  useEffect(() => {
    if (focusHeadingTrigger !== undefined) {
      headingRef.current?.focus();
    }
  }, [focusHeadingTrigger]);

  const roleLabel = intl.formatMessage({ id: BACKUP_ROLE_LABEL_IDS[actorRole] });
  const expectedPhrase = intl.formatMessage({ id: 'backups.confirmModal.expectedPhrase' });

  const openConfirmModal = (draft: ConfirmModalDraft) => {
    setModalCheckboxChecked(false);
    setModalTypedPhrase('');
    setModalReason('');
    setModalDraft(draft);
  };

  const closeConfirmModal = () => {
    if (isMutatingRestoreOrImport) {
      return;
    }
    setModalDraft(null);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    const text = await file.text();
    setImportJsonText(text);
    await onPreviewImport(text);
  };

  const isPhraseSatisfied =
    !requiresReinforcedConfirmation ||
    modalTypedPhrase.trim().toUpperCase() === expectedPhrase.trim().toUpperCase();
  const canSubmitModal = modalCheckboxChecked && isPhraseSatisfied && !isMutatingRestoreOrImport;

  const handleConfirmModalSubmit = async () => {
    if (modalDraft === null || !canSubmitModal) {
      return;
    }
    const trimmedReason = modalReason.trim();
    const succeeded =
      modalDraft.target === BACKUP_REINFORCED_TARGETS.RESTORE_BACKUP &&
      modalDraft.backupId !== undefined
        ? await onConfirmRestore({
            backupId: modalDraft.backupId,
            confirmedExplicitly: true,
            ...(trimmedReason.length > 0 ? { reason: trimmedReason } : {}),
          })
        : await onConfirmImport({
            rawJson: importJsonText,
            confirmedExplicitly: true,
            ...(trimmedReason.length > 0 ? { reason: trimmedReason } : {}),
          });

    if (succeeded) {
      setModalDraft(null);
    }
  };

  const previewCollectionNames =
    previewState.status === 'READY'
      ? Object.keys({
          ...previewState.preview.entityCounts,
          ...previewState.preview.currentEntityCounts,
        }).sort()
      : [];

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
            {intl.formatMessage({ id: 'backups.title' })}
          </h1>
          <Badge variant="outline">{organizationName}</Badge>
          <Badge variant="secondary">{roleLabel}</Badge>
        </div>
        <p className="max-w-3xl text-base text-muted-foreground">
          {intl.formatMessage({ id: 'backups.subtitle' })}
        </p>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-label={intl.formatMessage({ id: 'backups.liveRegionLabel' })}
        className="sr-only"
      >
        {announcement}
      </div>

      {feedback !== null ? (
        <Alert variant={feedback.type} role={feedback.type === 'destructive' ? 'alert' : 'status'}>
          <AlertDescription>{feedback.message}</AlertDescription>
        </Alert>
      ) : null}

      {!canViewBackups ? (
        <Alert variant="warning" role="alert">
          <AlertDescription>
            {intl.formatMessage({ id: 'backups.noPermission' }, { role: roleLabel })}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader>
              <div className="flex items-start gap-3">
                <IconShieldCheck
                  className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <CardTitle className="text-xl">
                    {intl.formatMessage({ id: 'backups.retention.title' })}
                  </CardTitle>
                  <CardDescription>
                    {intl.formatMessage(
                      { id: 'backups.retention.description' },
                      { maxAuto: BACKUP_RETENTION_POLICY_SUMMARY.maxAutomaticDailyBackups },
                    )}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert variant="info">
                <AlertDescription>
                  {intl.formatMessage({ id: 'backups.retention.excludedTablesNotice' })}
                </AlertDescription>
              </Alert>

              {canCreateBackup || canExportData ? (
                <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
                  {canCreateBackup ? (
                    <div className="space-y-1.5">
                      <Label htmlFor={reasonInputId}>
                        {intl.formatMessage({ id: 'backups.create.reasonLabel' })}
                      </Label>
                      <Input
                        id={reasonInputId}
                        type="text"
                        maxLength={500}
                        value={createReason}
                        disabled={isCreatingKind !== null}
                        onChange={(event) => setCreateReason(event.target.value)}
                        placeholder={intl.formatMessage({
                          id: 'backups.create.reasonPlaceholder',
                        })}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3">
                    {canCreateBackup ? (
                      <>
                        <Button
                          type="button"
                          disabled={isCreatingKind !== null || isMutatingRestoreOrImport}
                          onClick={() => {
                            const trimmed = createReason.trim();
                            void onCreateBackup(
                              BACKUP_KINDS.MANUAL,
                              trimmed.length > 0 ? trimmed : undefined,
                            ).then((succeeded) => {
                              if (succeeded) {
                                setCreateReason('');
                              }
                            });
                          }}
                          className="min-h-[44px]"
                        >
                          <IconPlus className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {intl.formatMessage({
                              id:
                                isCreatingKind === BACKUP_KINDS.MANUAL
                                  ? 'backups.actions.creating'
                                  : 'backups.actions.createManual',
                            })}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={isCreatingKind !== null || isMutatingRestoreOrImport}
                          onClick={() => {
                            const trimmed = createReason.trim();
                            void onCreateBackup(
                              BACKUP_KINDS.AUTO_DAILY,
                              trimmed.length > 0 ? trimmed : undefined,
                            ).then((succeeded) => {
                              if (succeeded) {
                                setCreateReason('');
                              }
                            });
                          }}
                          className="min-h-[44px]"
                        >
                          <IconHistory className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {intl.formatMessage({
                              id:
                                isCreatingKind === BACKUP_KINDS.AUTO_DAILY
                                  ? 'backups.actions.creating'
                                  : 'backups.actions.createAutoDaily',
                            })}
                          </span>
                        </Button>
                      </>
                    ) : null}

                    {canExportData ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isExporting || isMutatingRestoreOrImport}
                        onClick={() => void onExportOrganization()}
                        className="min-h-[44px]"
                      >
                        <IconDatabaseExport className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {intl.formatMessage({
                            id: isExporting
                              ? 'backups.actions.exporting'
                              : 'backups.actions.exportJson',
                          })}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {canImportData ? (
            <Card>
              <CardHeader>
                <div className="flex items-start gap-3">
                  <IconDatabaseImport
                    className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <CardTitle className="text-xl">
                      {intl.formatMessage({ id: 'backups.actions.import' })}
                    </CardTitle>
                    <CardDescription>
                      {intl.formatMessage({ id: 'backups.preview.description' })}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor={importFileInputId}>
                    {intl.formatMessage({ id: 'backups.actions.selectImportFile' })}
                  </Label>
                  <Input
                    id={importFileInputId}
                    type="file"
                    accept=".json,application/json"
                    disabled={isMutatingRestoreOrImport}
                    onChange={(event) => void handleFileChange(event)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={importTextareaId}>
                    {intl.formatMessage({ id: 'backups.actions.previewImport' })}
                  </Label>
                  <textarea
                    id={importTextareaId}
                    rows={4}
                    value={importJsonText}
                    disabled={isMutatingRestoreOrImport}
                    onChange={(event) => setImportJsonText(event.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      importJsonText.trim().length === 0 ||
                      previewState.status === 'LOADING' ||
                      isMutatingRestoreOrImport
                    }
                    onClick={() => void onPreviewImport(importJsonText)}
                    className="min-h-[44px]"
                  >
                    <IconEye className="h-4 w-4" aria-hidden="true" />
                    <span>{intl.formatMessage({ id: 'backups.actions.previewImport' })}</span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {previewState.status !== 'IDLE' ? (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
                <div className="space-y-1">
                  <CardTitle className="text-xl">
                    {intl.formatMessage({ id: 'backups.preview.title' })}
                  </CardTitle>
                  <CardDescription>
                    {intl.formatMessage({ id: 'backups.preview.description' })}
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onClearPreview}
                  className="min-h-[44px]"
                >
                  <IconX className="h-4 w-4" aria-hidden="true" />
                  <span>{intl.formatMessage({ id: 'backups.preview.clearAction' })}</span>
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {previewState.status === 'LOADING' ? (
                  <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                    {intl.formatMessage({ id: 'app.loading' })}
                  </p>
                ) : previewState.status === 'ERROR' ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{previewState.message}</AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default">
                        {intl.formatMessage({ id: 'backups.preview.integrityVerifiedBadge' })}
                      </Badge>
                      <Badge variant="outline">
                        {intl.formatMessage(
                          { id: 'backups.preview.schemaVersionLabel' },
                          { version: previewState.preview.schemaVersion },
                        )}
                      </Badge>
                      <Badge variant="outline">
                        {intl.formatMessage(
                          { id: 'backups.preview.formatVersionLabel' },
                          { format: previewState.preview.formatVersion },
                        )}
                      </Badge>
                    </div>

                    <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs">
                      <p>
                        {intl.formatMessage(
                          { id: 'backups.preview.exportedAtLabel' },
                          {
                            date: intl.formatDate(previewState.preview.exportedAt, {
                              dateStyle: 'short',
                              timeStyle: 'medium',
                            }),
                          },
                        )}
                      </p>
                      <p className="break-all font-mono">
                        {intl.formatMessage(
                          { id: 'backups.preview.integrityHashLabel' },
                          { hash: previewState.preview.integrityHash },
                        )}
                      </p>
                    </div>

                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead className="border-b bg-muted/50">
                          <tr>
                            <th scope="col" className="px-3 py-2 font-semibold">
                              {intl.formatMessage({ id: 'backups.preview.tableColumn' })}
                            </th>
                            <th scope="col" className="px-3 py-2 font-semibold">
                              {intl.formatMessage({ id: 'backups.preview.packageCountColumn' })}
                            </th>
                            <th scope="col" className="px-3 py-2 font-semibold">
                              {intl.formatMessage({ id: 'backups.preview.currentCountColumn' })}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewCollectionNames.map((collectionName) => (
                            <tr key={collectionName} className="border-b last:border-b-0">
                              <td className="px-3 py-2 font-mono text-xs">{collectionName}</td>
                              <td className="px-3 py-2">
                                {previewState.preview.entityCounts[collectionName] ?? 0}
                              </td>
                              <td className="px-3 py-2">
                                {previewState.preview.currentEntityCounts[collectionName] ?? 0}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {previewState.preview.source === 'STORED_BACKUP' &&
                    previewState.preview.backupId !== undefined &&
                    canRestoreBackup ? (
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={isMutatingRestoreOrImport}
                        onClick={() =>
                          openConfirmModal({
                            target: BACKUP_REINFORCED_TARGETS.RESTORE_BACKUP,
                            backupId: previewState.preview.backupId,
                          })
                        }
                        className="min-h-[44px]"
                      >
                        <IconRestore className="h-4 w-4" aria-hidden="true" />
                        <span>{intl.formatMessage({ id: 'backups.actions.restore' })}</span>
                      </Button>
                    ) : null}

                    {previewState.preview.source === 'IMPORT_ENVELOPE' && canImportData ? (
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={isMutatingRestoreOrImport}
                        onClick={() =>
                          openConfirmModal({
                            target: BACKUP_REINFORCED_TARGETS.IMPORT_DATA,
                          })
                        }
                        className="min-h-[44px]"
                      >
                        <IconDatabaseImport className="h-4 w-4" aria-hidden="true" />
                        <span>{intl.formatMessage({ id: 'backups.actions.import' })}</span>
                      </Button>
                    ) : null}
                  </>
                )}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-4 space-y-0">
              <div className="space-y-1">
                <CardTitle className="text-xl">
                  {intl.formatMessage({ id: 'backups.list.title' })}
                </CardTitle>
              </div>
              <div className="w-full space-y-1.5 sm:w-64">
                <Label htmlFor={kindFilterId}>
                  {intl.formatMessage({ id: 'backups.filters.kindLabel' })}
                </Label>
                <select
                  id={kindFilterId}
                  value={selectedKindFilter ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    onChangeKindFilter(value === '' ? undefined : (value as BackupKind));
                  }}
                  className={BACKUP_SELECT_CLASS_NAME}
                >
                  <option value="">
                    {intl.formatMessage({ id: 'backups.filters.allKindsOption' })}
                  </option>
                  {BACKUP_KIND_LIST.map((kind) => (
                    <option key={kind} value={kind}>
                      {intl.formatMessage({ id: BACKUP_KIND_LABEL_IDS[kind] })}
                    </option>
                  ))}
                </select>
              </div>
            </CardHeader>

            <CardContent>
              {isLoading ? (
                <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : backups.length === 0 ? (
                <Alert variant="info">
                  <AlertTitle>{intl.formatMessage({ id: 'backups.list.emptyTitle' })}</AlertTitle>
                  <AlertDescription>
                    {intl.formatMessage({ id: 'backups.list.emptyDescription' })}
                  </AlertDescription>
                </Alert>
              ) : (
                <ul className="space-y-3">
                  {backups.map((backup) => (
                    <li
                      key={backup.id}
                      className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">
                            {intl.formatMessage({ id: BACKUP_KIND_LABEL_IDS[backup.kind] })}
                          </Badge>
                          {backup.isRetentionProtected ? (
                            <Badge variant="outline">
                              {intl.formatMessage({ id: 'backups.list.protectedBadge' })}
                            </Badge>
                          ) : null}
                          <span className="text-xs text-muted-foreground">
                            {intl.formatMessage(
                              { id: 'backups.list.schemaVersionLabel' },
                              { version: backup.schemaVersion },
                            )}
                          </span>
                        </div>

                        <p className="text-sm font-medium text-foreground">
                          {intl.formatMessage(
                            { id: 'backups.list.createdAtLabel' },
                            {
                              date: intl.formatDate(backup.createdAt, {
                                dateStyle: 'short',
                                timeStyle: 'medium',
                              }),
                            },
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {intl.formatMessage(
                            { id: 'backups.list.entityCountLabel' },
                            { count: backup.totalEntityCount },
                          )}
                        </p>
                        <p className="break-all font-mono text-xs text-muted-foreground">
                          {intl.formatMessage(
                            { id: 'backups.list.integrityHashLabel' },
                            { hash: backup.integrityHash },
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={previewState.status === 'LOADING' || isMutatingRestoreOrImport}
                          onClick={() => void onPreviewRestore(backup.id)}
                          className="min-h-[44px]"
                        >
                          <IconEye className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {intl.formatMessage({ id: 'backups.actions.previewRestore' })}
                          </span>
                        </Button>

                        {canRestoreBackup ? (
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={isMutatingRestoreOrImport}
                            onClick={() =>
                              openConfirmModal({
                                target: BACKUP_REINFORCED_TARGETS.RESTORE_BACKUP,
                                backupId: backup.id,
                              })
                            }
                            className="min-h-[44px]"
                          >
                            <IconRestore className="h-4 w-4" aria-hidden="true" />
                            <span>{intl.formatMessage({ id: 'backups.actions.restore' })}</span>
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ModalDialog
        isOpen={modalDraft !== null}
        titleId={modalTitleId}
        descriptionId={modalDescriptionId}
        title={intl.formatMessage({
          id:
            modalDraft?.target === BACKUP_REINFORCED_TARGETS.IMPORT_DATA
              ? 'backups.confirmModal.importTitle'
              : 'backups.confirmModal.restoreTitle',
        })}
        description={intl.formatMessage({ id: 'backups.confirmModal.description' })}
        closeLabel={intl.formatMessage({ id: 'backups.confirmModal.cancelAction' })}
        isBusy={isMutatingRestoreOrImport}
        initialFocusRef={confirmCheckboxRef}
        onClose={closeConfirmModal}
      >
        <div className="space-y-4">
          <label
            htmlFor={modalCheckboxId}
            className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-input p-3 text-sm"
          >
            <input
              ref={confirmCheckboxRef}
              id={modalCheckboxId}
              type="checkbox"
              checked={modalCheckboxChecked}
              disabled={isMutatingRestoreOrImport}
              onChange={(event) => setModalCheckboxChecked(event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span>{intl.formatMessage({ id: 'backups.confirmModal.checkboxLabel' })}</span>
          </label>

          {requiresReinforcedConfirmation ? (
            <div className="space-y-1.5">
              <Label htmlFor={modalPhraseId} required>
                {intl.formatMessage(
                  { id: 'backups.confirmModal.phraseLabel' },
                  { phrase: expectedPhrase },
                )}
              </Label>
              <Input
                id={modalPhraseId}
                type="text"
                value={modalTypedPhrase}
                disabled={isMutatingRestoreOrImport}
                onChange={(event) => setModalTypedPhrase(event.target.value)}
                placeholder={intl.formatMessage({
                  id: 'backups.confirmModal.phrasePlaceholder',
                })}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={modalReasonId}>
              {intl.formatMessage({ id: 'backups.confirmModal.reasonLabel' })}
            </Label>
            <Input
              id={modalReasonId}
              type="text"
              maxLength={500}
              value={modalReason}
              disabled={isMutatingRestoreOrImport}
              onChange={(event) => setModalReason(event.target.value)}
              placeholder={intl.formatMessage({
                id: 'backups.confirmModal.reasonPlaceholder',
              })}
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isMutatingRestoreOrImport}
              onClick={closeConfirmModal}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'backups.confirmModal.cancelAction' })}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!canSubmitModal}
              onClick={() => void handleConfirmModalSubmit()}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'backups.confirmModal.confirmAction' })}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </section>
  );
}
