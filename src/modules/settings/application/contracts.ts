import type { AppErrorCode } from '@/shared/errors';
import type { IsoDate } from '@/shared/kernel';
import type {
  CalibratableWeightsConfig,
  CalendarBreakIntervalUtc,
  OrganizationCalendarConfig,
  OrganizationCalendarMode,
  OrganizationSettings,
  OrganizationSettingsUpdateInput,
  PendingPermissionDefaults,
  SlaPriorityPolicy,
} from '../domain/organization-settings';
import type {
  EffectiveAttachmentLimits,
  UpdateOrganizationSettingsServiceInput,
} from './services/settings-service';

export type {
  CalibratableWeightsConfig,
  CalendarBreakIntervalUtc,
  EffectiveAttachmentLimits,
  OrganizationCalendarConfig,
  OrganizationCalendarMode,
  OrganizationSettings,
  OrganizationSettingsUpdateInput,
  PendingPermissionDefaults,
  SlaPriorityPolicy,
  UpdateOrganizationSettingsServiceInput,
};

export const ORGANIZATION_CALENDAR_MODES: readonly OrganizationCalendarMode[] = Object.freeze([
  'BUSINESS_HOURS',
  'CONTINUOUS',
]);

export const MS_PER_HOUR = 60 * 60 * 1000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

export interface OrganizationSettingsFormState {
  readonly calendarMode: OrganizationCalendarMode;
  readonly workDaysOfWeekUtc: readonly number[];
  readonly workStartHourUtc: number;
  readonly workEndHourUtc: number;
  readonly breakIntervalsUtc: readonly CalendarBreakIntervalUtc[];
  readonly holidayDates: readonly IsoDate[];
  readonly feedbackManifestationWindowDays: number;
  readonly feedbackContestWindowDays: number;
  readonly invitationExpiryDays: number;
  readonly commentEditWindowMinutes: number;
  readonly maxAttachmentSizeMb: number;
  readonly maxContextAttachmentsSizeMb: number;
  readonly maxAttachmentsPerContext: number;
  readonly allowMemberCreateTaskWithoutGrant: boolean;
  readonly allowMemberChangePriorityOrDueDateWithoutGrant: boolean;
  readonly allowFieldLevelTemporaryGrants: boolean;
  readonly allowManagerViewIndividualProductivity: boolean;
  readonly allowMemberManageSubtasksInAccessibleTask: boolean;
  readonly allowMemberResolveOthersImpediment: boolean;
  readonly trashRetentionDays: number | null;
  readonly requireReinforcedConfirmationForIrreversibleActions: boolean;
  readonly allowMemberTrashAccess: boolean;
  readonly justification: string;
}

const BYTES_PER_MIB = 1024 * 1024;

/**
 * Converts persisted `OrganizationSettings` into a flat, editable form DTO for `/settings`.
 */
export function toOrganizationSettingsFormState(
  settings: OrganizationSettings,
): OrganizationSettingsFormState {
  const defaults = settings.pendingPermissionDefaults;
  return Object.freeze({
    calendarMode: settings.calendar.mode,
    workDaysOfWeekUtc: settings.calendar.workDaysOfWeekUtc,
    workStartHourUtc: settings.calendar.workStartHourUtc,
    workEndHourUtc: settings.calendar.workEndHourUtc,
    breakIntervalsUtc: settings.calendar.breakIntervalsUtc,
    holidayDates: settings.calendar.holidayDates,
    feedbackManifestationWindowDays: Math.max(
      1,
      Math.round(settings.feedbackManifestationWindowMs / MS_PER_DAY),
    ),
    feedbackContestWindowDays: Math.max(
      1,
      Math.round(settings.feedbackContestWindowMs / MS_PER_DAY),
    ),
    invitationExpiryDays: settings.invitationExpiryDays,
    commentEditWindowMinutes: defaults.commentEditWindowMinutes,
    maxAttachmentSizeMb: Math.max(1, Math.round(defaults.maxAttachmentSizeBytes / BYTES_PER_MIB)),
    maxContextAttachmentsSizeMb: Math.max(
      1,
      Math.round(defaults.maxContextAttachmentsSizeBytes / BYTES_PER_MIB),
    ),
    maxAttachmentsPerContext: defaults.maxAttachmentsPerContext,
    allowMemberCreateTaskWithoutGrant: defaults.allowMemberCreateTaskWithoutGrant,
    allowMemberChangePriorityOrDueDateWithoutGrant:
      defaults.allowMemberChangePriorityOrDueDateWithoutGrant,
    allowFieldLevelTemporaryGrants: defaults.allowFieldLevelTemporaryGrants,
    allowManagerViewIndividualProductivity: defaults.allowManagerViewIndividualProductivity,
    allowMemberManageSubtasksInAccessibleTask:
      defaults.allowMemberManageSubtasksInAccessibleTask ?? false,
    allowMemberResolveOthersImpediment: defaults.allowMemberResolveOthersImpediment ?? false,
    trashRetentionDays: defaults.trashRetentionDays,
    requireReinforcedConfirmationForIrreversibleActions:
      defaults.requireReinforcedConfirmationForIrreversibleActions,
    allowMemberTrashAccess: defaults.allowMemberTrashAccess,
    justification: '',
  });
}

/**
 * Converts edited `OrganizationSettingsFormState` back into the service update payload.
 */
export function toUpdateOrganizationSettingsInput(
  form: OrganizationSettingsFormState,
): UpdateOrganizationSettingsServiceInput {
  const trimmedJustification = form.justification.trim();
  return Object.freeze({
    calendar: {
      mode: form.calendarMode,
      workDaysOfWeekUtc: form.workDaysOfWeekUtc,
      workStartHourUtc: form.workStartHourUtc,
      workEndHourUtc: form.workEndHourUtc,
      breakIntervalsUtc: form.breakIntervalsUtc,
      holidayDates: form.holidayDates,
    },
    feedbackManifestationWindowMs:
      Math.max(1, Math.round(form.feedbackManifestationWindowDays)) * MS_PER_DAY,
    feedbackContestWindowMs: Math.max(1, Math.round(form.feedbackContestWindowDays)) * MS_PER_DAY,
    invitationExpiryDays: form.invitationExpiryDays,
    pendingPermissionDefaults: {
      commentEditWindowMinutes: form.commentEditWindowMinutes,
      maxAttachmentSizeBytes: Math.max(1, Math.round(form.maxAttachmentSizeMb * BYTES_PER_MIB)),
      maxContextAttachmentsSizeBytes: Math.max(
        1,
        Math.round(form.maxContextAttachmentsSizeMb * BYTES_PER_MIB),
      ),
      maxAttachmentsPerContext: form.maxAttachmentsPerContext,
      allowMemberCreateTaskWithoutGrant: form.allowMemberCreateTaskWithoutGrant,
      allowMemberChangePriorityOrDueDateWithoutGrant:
        form.allowMemberChangePriorityOrDueDateWithoutGrant,
      allowFieldLevelTemporaryGrants: form.allowFieldLevelTemporaryGrants,
      allowManagerViewIndividualProductivity: form.allowManagerViewIndividualProductivity,
      allowMemberManageSubtasksInAccessibleTask: form.allowMemberManageSubtasksInAccessibleTask,
      allowMemberResolveOthersImpediment: form.allowMemberResolveOthersImpediment,
      trashRetentionDays: form.trashRetentionDays,
      requireReinforcedConfirmationForIrreversibleActions:
        form.requireReinforcedConfirmationForIrreversibleActions,
      allowMemberTrashAccess: form.allowMemberTrashAccess,
    },
    ...(trimmedJustification.length > 0 ? { justification: trimmedJustification } : {}),
  });
}

export const SETTINGS_GOVERNANCE_LINKS = {
  FEEDBACK_GOVERNANCE: '/feedback/governance',
  ANALYTICS_CALIBRATION: '/analytics',
} as const;

export interface SettingsPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
