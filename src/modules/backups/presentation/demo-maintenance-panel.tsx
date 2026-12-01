import { IconHistory, IconRefreshAlert } from '@tabler/icons-react';
import { useId, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import {
  Alert,
  AlertDescription,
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
import type { BackupMaintenanceEventSnapshot, BackupPanelFeedback } from '../application/contracts';
import {
  DEMO_MAINTENANCE_ACTION_LABEL_IDS,
  DEMO_MAINTENANCE_STATUS_LABEL_IDS,
} from './backup-ui-helpers';

export interface DemoMaintenancePanelProps {
  readonly canViewHistory: boolean;
  readonly canRestoreBaseline: boolean;
  readonly requiresReinforcedConfirmation: boolean;
  readonly events: readonly BackupMaintenanceEventSnapshot[];
  readonly isLoading: boolean;
  readonly isRestoring: boolean;
  readonly feedback: BackupPanelFeedback | null;
  readonly onRestoreDemoBaseline: (input: {
    readonly confirmedExplicitly: boolean;
    readonly reason?: string;
  }) => Promise<boolean>;
}

export function DemoMaintenancePanel({
  canViewHistory,
  canRestoreBaseline,
  requiresReinforcedConfirmation,
  events,
  isLoading,
  isRestoring,
  feedback,
  onRestoreDemoBaseline,
}: DemoMaintenancePanelProps) {
  const intl = useIntl();
  const headingId = useId();
  const modalTitleId = useId();
  const modalDescriptionId = useId();
  const modalCheckboxId = useId();
  const modalPhraseId = useId();
  const modalReasonId = useId();
  const confirmCheckboxRef = useRef<HTMLInputElement | null>(null);

  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [checkboxChecked, setCheckboxChecked] = useState<boolean>(false);
  const [typedPhrase, setTypedPhrase] = useState<string>('');
  const [reason, setReason] = useState<string>('');

  const expectedPhrase = intl.formatMessage({ id: 'backups.confirmModal.expectedPhrase' });
  const isPhraseSatisfied =
    !requiresReinforcedConfirmation ||
    typedPhrase.trim().toUpperCase() === expectedPhrase.trim().toUpperCase();
  const canSubmit = checkboxChecked && isPhraseSatisfied && !isRestoring;

  const openModal = () => {
    setCheckboxChecked(false);
    setTypedPhrase('');
    setReason('');
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (!isRestoring) {
      setIsModalOpen(false);
    }
  };

  const handleConfirm = async () => {
    if (!canSubmit) {
      return;
    }
    const trimmedReason = reason.trim();
    const ok = await onRestoreDemoBaseline({
      confirmedExplicitly: true,
      ...(trimmedReason.length > 0 ? { reason: trimmedReason } : {}),
    });
    if (ok) {
      setIsModalOpen(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-5xl space-y-4 pt-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="flex items-start gap-3">
            <IconRefreshAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="space-y-1">
              <CardTitle id={headingId} className="text-xl">
                {intl.formatMessage({ id: 'backups.demoMaintenance.title' })}
              </CardTitle>
              <CardDescription>
                {intl.formatMessage({ id: 'backups.demoMaintenance.description' })}
              </CardDescription>
            </div>
          </div>

          {canRestoreBaseline ? (
            <Button
              type="button"
              variant="destructive"
              disabled={isRestoring}
              onClick={openModal}
              className="min-h-[44px]"
            >
              <IconRefreshAlert className="h-4 w-4" aria-hidden="true" />
              <span>
                {intl.formatMessage({
                  id: isRestoring
                    ? 'backups.demoMaintenance.restoring'
                    : 'backups.demoMaintenance.restoreAction',
                })}
              </span>
            </Button>
          ) : null}
        </CardHeader>

        <CardContent className="space-y-4">
          <Alert variant="info">
            <AlertDescription>
              {intl.formatMessage({ id: 'backups.demoMaintenance.noPermission' })}
            </AlertDescription>
          </Alert>

          {feedback !== null ? (
            <Alert
              variant={feedback.type}
              role={feedback.type === 'destructive' ? 'alert' : 'status'}
            >
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {canViewHistory ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <IconHistory className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 className="text-base font-semibold text-foreground">
                  {intl.formatMessage({ id: 'backups.demoMaintenance.historyTitle' })}
                </h3>
              </div>

              {isLoading ? (
                <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'app.loading' })}
                </p>
              ) : events.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {intl.formatMessage({ id: 'backups.demoMaintenance.historyEmpty' })}
                </p>
              ) : (
                <ul className="space-y-2">
                  {events.map((event) => (
                    <li key={event.id} className="rounded-md border p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">
                            {intl.formatMessage({
                              id: DEMO_MAINTENANCE_ACTION_LABEL_IDS[event.action],
                            })}
                          </Badge>
                          <Badge variant={event.status === 'SUCCESS' ? 'default' : 'destructive'}>
                            {intl.formatMessage({
                              id: DEMO_MAINTENANCE_STATUS_LABEL_IDS[event.status],
                            })}
                          </Badge>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {intl.formatDate(event.occurredAt, {
                            dateStyle: 'short',
                            timeStyle: 'medium',
                          })}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground">{event.details}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <ModalDialog
        isOpen={isModalOpen}
        titleId={modalTitleId}
        descriptionId={modalDescriptionId}
        title={intl.formatMessage({ id: 'backups.confirmModal.demoRestoreTitle' })}
        description={intl.formatMessage({ id: 'backups.confirmModal.description' })}
        closeLabel={intl.formatMessage({ id: 'backups.confirmModal.cancelAction' })}
        isBusy={isRestoring}
        initialFocusRef={confirmCheckboxRef}
        onClose={closeModal}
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
              checked={checkboxChecked}
              disabled={isRestoring}
              onChange={(event) => setCheckboxChecked(event.target.checked)}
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
                value={typedPhrase}
                disabled={isRestoring}
                onChange={(event) => setTypedPhrase(event.target.value)}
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
              value={reason}
              disabled={isRestoring}
              onChange={(event) => setReason(event.target.value)}
              placeholder={intl.formatMessage({
                id: 'backups.confirmModal.reasonPlaceholder',
              })}
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isRestoring}
              onClick={closeModal}
              className="min-h-[44px]"
            >
              {intl.formatMessage({ id: 'backups.confirmModal.cancelAction' })}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!canSubmit}
              onClick={() => void handleConfirm()}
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
