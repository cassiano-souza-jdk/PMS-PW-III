import { IconCalendarCog, IconCheck, IconExternalLink, IconShieldCog } from '@tabler/icons-react';
import { useId, useState, type FormEvent } from 'react';
import { useIntl } from 'react-intl';
import { Link } from 'react-router';
import type { MessageId } from '@/shared/i18n';
import { asIsoDate, isIsoDate, type IsoDate } from '@/shared/kernel';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Input,
  Label,
} from '@/shared/ui';
import {
  ORGANIZATION_CALENDAR_MODES,
  SETTINGS_GOVERNANCE_LINKS,
  toOrganizationSettingsFormState,
  toUpdateOrganizationSettingsInput,
  type OrganizationCalendarMode,
  type OrganizationSettings,
  type OrganizationSettingsFormState,
  type SettingsPanelFeedback,
  type UpdateOrganizationSettingsServiceInput,
} from '../application/contracts';

export interface UnifiedOrganizationSettingsPanelProps {
  readonly settings: OrganizationSettings | null;
  readonly canManageSettings: boolean;
  readonly isLoading: boolean;
  readonly isSaving: boolean;
  readonly feedback: SettingsPanelFeedback | null;
  readonly onSave: (input: UpdateOrganizationSettingsServiceInput) => Promise<void>;
}

const CALENDAR_MODE_LABEL_IDS: Readonly<Record<OrganizationCalendarMode, MessageId>> = {
  BUSINESS_HOURS: 'settings.calendar.mode.BUSINESS_HOURS',
  CONTINUOUS: 'settings.calendar.mode.CONTINUOUS',
};

const WORK_DAY_OPTIONS: readonly { readonly day: number; readonly labelId: MessageId }[] = [
  { day: 0, labelId: 'feedbacks.governance.sla.workDay0' },
  { day: 1, labelId: 'feedbacks.governance.sla.workDay1' },
  { day: 2, labelId: 'feedbacks.governance.sla.workDay2' },
  { day: 3, labelId: 'feedbacks.governance.sla.workDay3' },
  { day: 4, labelId: 'feedbacks.governance.sla.workDay4' },
  { day: 5, labelId: 'feedbacks.governance.sla.workDay5' },
  { day: 6, labelId: 'feedbacks.governance.sla.workDay6' },
];

type BooleanDefaultKey =
  | 'allowMemberCreateTaskWithoutGrant'
  | 'allowMemberChangePriorityOrDueDateWithoutGrant'
  | 'allowFieldLevelTemporaryGrants'
  | 'allowManagerViewIndividualProductivity'
  | 'allowMemberManageSubtasksInAccessibleTask'
  | 'allowMemberResolveOthersImpediment'
  | 'allowMemberTrashAccess'
  | 'requireReinforcedConfirmationForIrreversibleActions';

const BOOLEAN_DEFAULT_OPTIONS: readonly {
  readonly key: BooleanDefaultKey;
  readonly labelId: MessageId;
}[] = [
  {
    key: 'allowMemberCreateTaskWithoutGrant',
    labelId: 'settings.defaults.allowMemberCreateTaskWithoutGrantLabel',
  },
  {
    key: 'allowMemberChangePriorityOrDueDateWithoutGrant',
    labelId: 'settings.defaults.allowMemberChangePriorityOrDueDateWithoutGrantLabel',
  },
  {
    key: 'allowFieldLevelTemporaryGrants',
    labelId: 'settings.defaults.allowFieldLevelTemporaryGrantsLabel',
  },
  {
    key: 'allowManagerViewIndividualProductivity',
    labelId: 'settings.defaults.allowManagerViewIndividualProductivityLabel',
  },
  {
    key: 'allowMemberManageSubtasksInAccessibleTask',
    labelId: 'settings.defaults.allowMemberManageSubtasksInAccessibleTaskLabel',
  },
  {
    key: 'allowMemberResolveOthersImpediment',
    labelId: 'settings.defaults.allowMemberResolveOthersImpedimentLabel',
  },
  {
    key: 'allowMemberTrashAccess',
    labelId: 'settings.defaults.allowMemberTrashAccessLabel',
  },
  {
    key: 'requireReinforcedConfirmationForIrreversibleActions',
    labelId: 'settings.defaults.requireReinforcedConfirmationLabel',
  },
];

const SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

interface SettingsFormDraft {
  readonly settingsKey: string;
  readonly form: OrganizationSettingsFormState;
  readonly holidaysText: string;
}

export function UnifiedOrganizationSettingsPanel({
  settings,
  canManageSettings,
  isLoading,
  isSaving,
  feedback,
  onSave,
}: UnifiedOrganizationSettingsPanelProps) {
  const intl = useIntl();
  const baseId = useId();

  const settingsKey = settings !== null ? `${settings.organizationId}:${settings.updatedAt}` : null;
  const baseForm = settings !== null ? toOrganizationSettingsFormState(settings) : null;
  const baseHolidaysText = settings !== null ? settings.calendar.holidayDates.join(', ') : '';

  const [draft, setDraft] = useState<SettingsFormDraft | null>(null);
  const [holidaysError, setHolidaysError] = useState<string | null>(null);

  const form =
    settingsKey !== null && draft !== null && draft.settingsKey === settingsKey
      ? draft.form
      : baseForm;
  const holidaysText =
    settingsKey !== null && draft !== null && draft.settingsKey === settingsKey
      ? draft.holidaysText
      : baseHolidaysText;

  const updateForm = (
    updater: (current: OrganizationSettingsFormState) => OrganizationSettingsFormState,
  ) => {
    if (settingsKey === null || form === null) {
      return;
    }
    setDraft({
      settingsKey,
      form: updater(form),
      holidaysText,
    });
  };

  const toggleWorkDay = (day: number) => {
    updateForm((current) => {
      const exists = current.workDaysOfWeekUtc.includes(day);
      const nextDays = exists
        ? current.workDaysOfWeekUtc.filter((item) => item !== day)
        : [...current.workDaysOfWeekUtc, day].sort((a, b) => a - b);
      return {
        ...current,
        workDaysOfWeekUtc: nextDays,
      };
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (form === null || !canManageSettings || isSaving) {
      return;
    }

    const rawHolidayTokens = holidaysText
      .split(',')
      .map((token) => token.trim())
      .filter((token) => token.length > 0);

    const parsedHolidays: IsoDate[] = [];
    for (const token of rawHolidayTokens) {
      if (!isIsoDate(token)) {
        setHolidaysError(intl.formatMessage({ id: 'validation.dateInvalid' }));
        return;
      }
      parsedHolidays.push(asIsoDate(token));
    }

    setHolidaysError(null);
    const payload = toUpdateOrganizationSettingsInput({
      ...form,
      holidayDates: parsedHolidays,
    });
    await onSave(payload);
    setDraft(null);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3 space-y-0">
        <IconShieldCog className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="text-xl font-semibold leading-none tracking-tight">
            {intl.formatMessage({ id: 'settings.unified.title' })}
          </h2>
          <CardDescription>
            {intl.formatMessage({ id: 'settings.unified.subtitle' })}
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {feedback !== null ? (
          <Alert
            variant={feedback.type}
            role={feedback.type === 'destructive' ? 'alert' : 'status'}
          >
            <AlertDescription>{feedback.message}</AlertDescription>
          </Alert>
        ) : null}

        {!canManageSettings ? (
          <Alert variant="info">
            <AlertDescription>
              {intl.formatMessage({ id: 'settings.unified.adminOnlyNotice' })}
            </AlertDescription>
          </Alert>
        ) : isLoading || form === null ? (
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {intl.formatMessage({ id: 'app.loading' })}
          </p>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-8">
            <div className="space-y-4 rounded-lg border p-4">
              <div className="flex items-center gap-2">
                <IconCalendarCog className="h-4 w-4 text-primary" aria-hidden="true" />
                <h3 className="text-base font-semibold text-foreground">
                  {intl.formatMessage({ id: 'settings.calendar.title' })}
                </h3>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-calendar-mode`}>
                    {intl.formatMessage({ id: 'settings.calendar.modeLabel' })}
                  </Label>
                  <select
                    id={`${baseId}-calendar-mode`}
                    value={form.calendarMode}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        calendarMode: event.target.value as OrganizationCalendarMode,
                      }))
                    }
                    className={SELECT_CLASS_NAME}
                  >
                    {ORGANIZATION_CALENDAR_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {intl.formatMessage({ id: CALENDAR_MODE_LABEL_IDS[mode] })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-work-start-hour`}>
                    {intl.formatMessage({ id: 'settings.calendar.workStartHourLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-work-start-hour`}
                    type="number"
                    min={0}
                    max={23}
                    value={form.workStartHourUtc}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        workStartHourUtc: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-work-end-hour`}>
                    {intl.formatMessage({ id: 'settings.calendar.workEndHourLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-work-end-hour`}
                    type="number"
                    min={1}
                    max={24}
                    value={form.workEndHourUtc}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        workEndHourUtc: Number(event.target.value),
                      }))
                    }
                  />
                </div>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-foreground">
                  {intl.formatMessage({ id: 'settings.calendar.workDaysLabel' })}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {WORK_DAY_OPTIONS.map(({ day, labelId }) => {
                    const checked = form.workDaysOfWeekUtc.includes(day);
                    const checkboxId = `${baseId}-workday-${day}`;
                    return (
                      <label
                        key={day}
                        htmlFor={checkboxId}
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        <input
                          id={checkboxId}
                          type="checkbox"
                          checked={checked}
                          disabled={isSaving}
                          onChange={() => toggleWorkDay(day)}
                          className="h-4 w-4 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <span>{intl.formatMessage({ id: labelId })}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-holidays`}>
                  {intl.formatMessage({ id: 'settings.calendar.holidaysLabel' })}
                </Label>
                <Input
                  id={`${baseId}-holidays`}
                  type="text"
                  value={holidaysText}
                  disabled={isSaving}
                  aria-invalid={holidaysError !== null}
                  aria-describedby={holidaysError !== null ? `${baseId}-holidays-error` : undefined}
                  onChange={(event) => {
                    if (settingsKey !== null) {
                      setDraft({
                        settingsKey,
                        form,
                        holidaysText: event.target.value,
                      });
                    }
                    setHolidaysError(null);
                  }}
                />
                {holidaysError !== null ? (
                  <p
                    id={`${baseId}-holidays-error`}
                    role="alert"
                    className="text-xs font-medium text-destructive"
                  >
                    {holidaysError}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="space-y-4 rounded-lg border p-4">
              <h3 className="text-base font-semibold text-foreground">
                {intl.formatMessage({ id: 'settings.windows.title' })}
              </h3>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-invitation-expiry`}>
                    {intl.formatMessage({ id: 'settings.windows.invitationExpiryDaysLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-invitation-expiry`}
                    type="number"
                    min={1}
                    max={365}
                    value={form.invitationExpiryDays}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        invitationExpiryDays: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-manifestation-days`}>
                    {intl.formatMessage({ id: 'settings.windows.feedbackManifestationDaysLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-manifestation-days`}
                    type="number"
                    min={1}
                    max={365}
                    value={form.feedbackManifestationWindowDays}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        feedbackManifestationWindowDays: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-contest-days`}>
                    {intl.formatMessage({ id: 'settings.windows.feedbackContestDaysLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-contest-days`}
                    type="number"
                    min={1}
                    max={365}
                    value={form.feedbackContestWindowDays}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        feedbackContestWindowDays: Number(event.target.value),
                      }))
                    }
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4 rounded-lg border p-4">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-foreground">
                  {intl.formatMessage({ id: 'settings.defaults.title' })}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {intl.formatMessage({ id: 'settings.defaults.description' })}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-comment-edit-window`}>
                    {intl.formatMessage({ id: 'settings.defaults.commentEditWindowMinutesLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-comment-edit-window`}
                    type="number"
                    min={0}
                    value={form.commentEditWindowMinutes}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        commentEditWindowMinutes: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-max-attachment-mb`}>
                    {intl.formatMessage({ id: 'settings.defaults.maxAttachmentSizeMbLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-max-attachment-mb`}
                    type="number"
                    min={1}
                    value={form.maxAttachmentSizeMb}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        maxAttachmentSizeMb: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-max-context-mb`}>
                    {intl.formatMessage({
                      id: 'settings.defaults.maxContextAttachmentsSizeMbLabel',
                    })}
                  </Label>
                  <Input
                    id={`${baseId}-max-context-mb`}
                    type="number"
                    min={1}
                    value={form.maxContextAttachmentsSizeMb}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        maxContextAttachmentsSizeMb: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-max-attachments-count`}>
                    {intl.formatMessage({ id: 'settings.defaults.maxAttachmentsPerContextLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-max-attachments-count`}
                    type="number"
                    min={1}
                    max={50}
                    value={form.maxAttachmentsPerContext}
                    disabled={isSaving}
                    onChange={(event) =>
                      updateForm((current) => ({
                        ...current,
                        maxAttachmentsPerContext: Number(event.target.value),
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-trash-retention-days`}>
                    {intl.formatMessage({ id: 'settings.defaults.trashRetentionDaysLabel' })}
                  </Label>
                  <Input
                    id={`${baseId}-trash-retention-days`}
                    type="number"
                    min={1}
                    max={3650}
                    value={form.trashRetentionDays ?? ''}
                    disabled={isSaving}
                    onChange={(event) => {
                      const raw = event.target.value.trim();
                      updateForm((current) => ({
                        ...current,
                        trashRetentionDays: raw === '' ? null : Number(raw),
                      }));
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {BOOLEAN_DEFAULT_OPTIONS.map(({ key, labelId }) => {
                  const checkboxId = `${baseId}-default-${key}`;
                  return (
                    <label
                      key={key}
                      htmlFor={checkboxId}
                      className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={form[key]}
                        disabled={isSaving}
                        onChange={(event) =>
                          updateForm((current) => ({
                            ...current,
                            [key]: event.target.checked,
                          }))
                        }
                        className="mt-1 h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span>{intl.formatMessage({ id: labelId })}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-justification`}>
                {intl.formatMessage({ id: 'settings.unified.justificationLabel' })}
              </Label>
              <Input
                id={`${baseId}-justification`}
                type="text"
                maxLength={500}
                value={form.justification}
                disabled={isSaving}
                onChange={(event) =>
                  updateForm((current) => ({
                    ...current,
                    justification: event.target.value,
                  }))
                }
                placeholder={intl.formatMessage({
                  id: 'settings.unified.justificationPlaceholder',
                })}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={isSaving} className="min-h-[44px]">
                <IconCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {intl.formatMessage({
                    id: isSaving ? 'settings.unified.saving' : 'settings.unified.saveAction',
                  })}
                </span>
              </Button>
            </div>
          </form>
        )}

        <div className="space-y-3 border-t pt-4">
          <h3 className="text-base font-semibold text-foreground">
            {intl.formatMessage({ id: 'settings.shortcuts.title' })}
          </h3>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="outline" className="min-h-[44px]">
              <Link to={SETTINGS_GOVERNANCE_LINKS.FEEDBACK_GOVERNANCE}>
                <span>
                  {intl.formatMessage({ id: 'settings.shortcuts.feedbackGovernanceLink' })}
                </span>
                <IconExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-[44px]">
              <Link to={SETTINGS_GOVERNANCE_LINKS.ANALYTICS_CALIBRATION}>
                <span>
                  {intl.formatMessage({ id: 'settings.shortcuts.analyticsCalibrationLink' })}
                </span>
                <IconExternalLink className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
