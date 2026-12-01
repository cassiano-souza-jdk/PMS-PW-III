import { ValidationError } from '@/shared/errors';
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  MAX_CONTEXT_ATTACHMENTS_SIZE_BYTES,
  PRIORITIES,
  isIsoDate,
  type IsoDate,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationScoped,
  type Priority,
} from '@/shared/kernel';

export type OrganizationCalendarMode = 'CONTINUOUS' | 'BUSINESS_HOURS';

export interface CalendarBreakIntervalUtc {
  readonly startHour: number;
  readonly endHour: number;
}

export interface OrganizationCalendarConfig {
  readonly mode: OrganizationCalendarMode;
  readonly workDaysOfWeekUtc: readonly number[];
  readonly workStartHourUtc: number;
  readonly workEndHourUtc: number;
  readonly breakIntervalsUtc: readonly CalendarBreakIntervalUtc[];
  readonly holidayDates: readonly IsoDate[];
}

export interface SlaPriorityPolicy {
  readonly priority: Priority;
  readonly firstResponseTargetMs: number;
  readonly resolutionTargetMs: number;
}

/**
 * Default-Deny parameterization for the 8 open points in permission-matrix.md §12
 * plus the MEMBER trash divergence (PRD.md §20 vs permission-matrix.md §5.9).
 */
export interface PendingPermissionDefaults {
  readonly commentEditWindowMinutes: number;
  readonly maxAttachmentSizeBytes: number;
  readonly maxContextAttachmentsSizeBytes: number;
  readonly maxAttachmentsPerContext: number;
  readonly allowMemberCreateTaskWithoutGrant: boolean;
  readonly allowMemberChangePriorityOrDueDateWithoutGrant: boolean;
  readonly allowFieldLevelTemporaryGrants: boolean;
  readonly allowManagerViewIndividualProductivity: boolean;
  readonly allowMemberManageSubtasksInAccessibleTask?: boolean;
  readonly allowMemberResolveOthersImpediment?: boolean;
  readonly trashRetentionDays: number | null;
  readonly requireReinforcedConfirmationForIrreversibleActions: boolean;
  readonly allowMemberTrashAccess: boolean;
}

export interface CalibratableWeightsConfig {
  readonly workloadPriorityWeight: number;
  readonly workloadDelayWeight: number;
  readonly workloadImpedimentsWeight: number;
  readonly workloadOperationalStateWeight: number;
  readonly workloadPausedFactor: number;
  readonly focusPriorityWeight: number;
  readonly focusDeadlineWeight: number;
  readonly focusDependenciesWeight: number;
  readonly focusInactivityWeight: number;
  readonly focusWorkloadCompatibilityWeight: number;
  readonly defaultProjectInactivityThresholdDays: number;
}

export interface OrganizationSettings extends OrganizationScoped {
  readonly calendar: OrganizationCalendarConfig;
  readonly slaPoliciesByPriority: Readonly<Record<Priority, SlaPriorityPolicy>>;
  readonly feedbackManifestationWindowMs: number;
  readonly feedbackContestWindowMs: number;
  readonly invitationExpiryDays: number;
  readonly pendingPermissionDefaults: PendingPermissionDefaults;
  readonly calibratableWeights: CalibratableWeightsConfig;
  readonly updatedAt: IsoDateTime;
}

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * Produces normative default settings for a new organization with strict Default Deny
 * on all pending parameterizable capabilities (permission-matrix.md §12, ADR-0006 §5).
 */
export function createDefaultOrganizationSettings(
  organizationId: OrganizationId,
  now: IsoDateTime,
): OrganizationSettings {
  return Object.freeze({
    organizationId,
    calendar: Object.freeze({
      mode: 'BUSINESS_HOURS' as const,
      workDaysOfWeekUtc: Object.freeze([1, 2, 3, 4, 5]),
      workStartHourUtc: 9,
      workEndHourUtc: 18,
      breakIntervalsUtc: Object.freeze([{ startHour: 12, endHour: 13 }]),
      holidayDates: Object.freeze([]),
    }),
    slaPoliciesByPriority: Object.freeze({
      [PRIORITIES.CRITICAL]: Object.freeze({
        priority: PRIORITIES.CRITICAL,
        firstResponseTargetMs: 2 * MS_PER_HOUR,
        resolutionTargetMs: 8 * MS_PER_HOUR,
      }),
      [PRIORITIES.HIGH]: Object.freeze({
        priority: PRIORITIES.HIGH,
        firstResponseTargetMs: 4 * MS_PER_HOUR,
        resolutionTargetMs: 24 * MS_PER_HOUR,
      }),
      [PRIORITIES.MEDIUM]: Object.freeze({
        priority: PRIORITIES.MEDIUM,
        firstResponseTargetMs: 8 * MS_PER_HOUR,
        resolutionTargetMs: 48 * MS_PER_HOUR,
      }),
      [PRIORITIES.LOW]: Object.freeze({
        priority: PRIORITIES.LOW,
        firstResponseTargetMs: 16 * MS_PER_HOUR,
        resolutionTargetMs: 72 * MS_PER_HOUR,
      }),
    }),
    feedbackManifestationWindowMs: 5 * MS_PER_DAY,
    feedbackContestWindowMs: 7 * MS_PER_DAY,
    invitationExpiryDays: 15,
    pendingPermissionDefaults: Object.freeze({
      commentEditWindowMinutes: 0,
      maxAttachmentSizeBytes: MAX_ATTACHMENT_SIZE_BYTES,
      maxContextAttachmentsSizeBytes: MAX_CONTEXT_ATTACHMENTS_SIZE_BYTES,
      maxAttachmentsPerContext: 10,
      allowMemberCreateTaskWithoutGrant: false,
      allowMemberChangePriorityOrDueDateWithoutGrant: false,
      allowFieldLevelTemporaryGrants: false,
      allowManagerViewIndividualProductivity: false,
      allowMemberManageSubtasksInAccessibleTask: false,
      allowMemberResolveOthersImpediment: false,
      trashRetentionDays: null,
      requireReinforcedConfirmationForIrreversibleActions: true,
      allowMemberTrashAccess: false,
    }),
    calibratableWeights: Object.freeze({
      workloadPriorityWeight: 0.3,
      workloadDelayWeight: 0.3,
      workloadImpedimentsWeight: 0.25,
      workloadOperationalStateWeight: 0.15,
      workloadPausedFactor: 0.5,
      focusPriorityWeight: 0.3,
      focusDeadlineWeight: 0.3,
      focusDependenciesWeight: 0.2,
      focusInactivityWeight: 0.1,
      focusWorkloadCompatibilityWeight: 0.1,
      defaultProjectInactivityThresholdDays: 7,
    }),
    updatedAt: now,
  });
}

export interface OrganizationSettingsUpdateInput {
  readonly calendar?: Partial<OrganizationCalendarConfig>;
  readonly feedbackManifestationWindowMs?: number;
  readonly feedbackContestWindowMs?: number;
  readonly invitationExpiryDays?: number;
  readonly pendingPermissionDefaults?: Partial<PendingPermissionDefaults>;
}

function assertPositiveInteger(value: number, fieldName: string, max?: number): void {
  if (!Number.isInteger(value) || value < 1 || (max !== undefined && value > max)) {
    throw new ValidationError(
      `Field "${fieldName}" must be an integer >= 1${max !== undefined ? ` and <= ${max}` : ''}.`,
      { details: { field: fieldName, value } },
    );
  }
}

function assertNonNegativeInteger(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError(`Field "${fieldName}" must be a non-negative integer.`, {
      details: { field: fieldName, value },
    });
  }
}

/**
 * Validates and applies an administrative update to `OrganizationSettings` (ADR-0016 DN-04).
 * Preserves specialized calibration weights and SLA policies unless updated by their dedicated modules.
 */
export function applyValidatedOrganizationSettingsUpdate(
  current: OrganizationSettings,
  patch: OrganizationSettingsUpdateInput,
  now: IsoDateTime,
): OrganizationSettings {
  const nextCalendar: OrganizationCalendarConfig = {
    mode: patch.calendar?.mode ?? current.calendar.mode,
    workDaysOfWeekUtc: patch.calendar?.workDaysOfWeekUtc ?? current.calendar.workDaysOfWeekUtc,
    workStartHourUtc: patch.calendar?.workStartHourUtc ?? current.calendar.workStartHourUtc,
    workEndHourUtc: patch.calendar?.workEndHourUtc ?? current.calendar.workEndHourUtc,
    breakIntervalsUtc: patch.calendar?.breakIntervalsUtc ?? current.calendar.breakIntervalsUtc,
    holidayDates: patch.calendar?.holidayDates ?? current.calendar.holidayDates,
  };

  if (nextCalendar.mode !== 'CONTINUOUS' && nextCalendar.mode !== 'BUSINESS_HOURS') {
    throw new ValidationError('Invalid calendar mode.', {
      details: { field: 'calendar.mode', value: nextCalendar.mode },
    });
  }

  if (
    !Number.isInteger(nextCalendar.workStartHourUtc) ||
    nextCalendar.workStartHourUtc < 0 ||
    nextCalendar.workStartHourUtc > 23 ||
    !Number.isInteger(nextCalendar.workEndHourUtc) ||
    nextCalendar.workEndHourUtc < 1 ||
    nextCalendar.workEndHourUtc > 24 ||
    nextCalendar.workStartHourUtc >= nextCalendar.workEndHourUtc
  ) {
    throw new ValidationError(
      'Calendar work hours must satisfy 0 <= workStartHourUtc < workEndHourUtc <= 24.',
      {
        details: {
          workStartHourUtc: nextCalendar.workStartHourUtc,
          workEndHourUtc: nextCalendar.workEndHourUtc,
        },
      },
    );
  }

  if (nextCalendar.mode === 'BUSINESS_HOURS' && nextCalendar.workDaysOfWeekUtc.length === 0) {
    throw new ValidationError('BUSINESS_HOURS calendar requires at least one work day.', {
      details: { field: 'calendar.workDaysOfWeekUtc' },
    });
  }

  for (const day of nextCalendar.workDaysOfWeekUtc) {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new ValidationError(
        'Calendar workDaysOfWeekUtc values must be integers between 0 and 6.',
        {
          details: { field: 'calendar.workDaysOfWeekUtc', day },
        },
      );
    }
  }

  for (const breakInterval of nextCalendar.breakIntervalsUtc) {
    if (
      !Number.isInteger(breakInterval.startHour) ||
      !Number.isInteger(breakInterval.endHour) ||
      breakInterval.startHour < nextCalendar.workStartHourUtc ||
      breakInterval.endHour > nextCalendar.workEndHourUtc ||
      breakInterval.startHour >= breakInterval.endHour
    ) {
      throw new ValidationError('Calendar break interval must stay within work hours.', {
        details: { field: 'calendar.breakIntervalsUtc', breakInterval },
      });
    }
  }

  for (const holiday of nextCalendar.holidayDates) {
    if (!isIsoDate(holiday)) {
      throw new ValidationError(`Invalid holiday date "${holiday}". Expected YYYY-MM-DD.`, {
        details: { field: 'calendar.holidayDates', holiday },
      });
    }
  }

  const nextManifestationWindowMs =
    patch.feedbackManifestationWindowMs ?? current.feedbackManifestationWindowMs;
  const nextContestWindowMs = patch.feedbackContestWindowMs ?? current.feedbackContestWindowMs;
  const nextInvitationExpiryDays = patch.invitationExpiryDays ?? current.invitationExpiryDays;

  assertPositiveInteger(nextManifestationWindowMs, 'feedbackManifestationWindowMs');
  assertPositiveInteger(nextContestWindowMs, 'feedbackContestWindowMs');
  assertPositiveInteger(nextInvitationExpiryDays, 'invitationExpiryDays', 365);

  const curDefaults = current.pendingPermissionDefaults;
  const patchDefaults = patch.pendingPermissionDefaults;

  const nextDefaults: PendingPermissionDefaults = Object.freeze({
    commentEditWindowMinutes:
      patchDefaults?.commentEditWindowMinutes ?? curDefaults.commentEditWindowMinutes,
    maxAttachmentSizeBytes:
      patchDefaults?.maxAttachmentSizeBytes ?? curDefaults.maxAttachmentSizeBytes,
    maxContextAttachmentsSizeBytes:
      patchDefaults?.maxContextAttachmentsSizeBytes ?? curDefaults.maxContextAttachmentsSizeBytes,
    maxAttachmentsPerContext:
      patchDefaults?.maxAttachmentsPerContext ?? curDefaults.maxAttachmentsPerContext,
    allowMemberCreateTaskWithoutGrant:
      patchDefaults?.allowMemberCreateTaskWithoutGrant ??
      curDefaults.allowMemberCreateTaskWithoutGrant,
    allowMemberChangePriorityOrDueDateWithoutGrant:
      patchDefaults?.allowMemberChangePriorityOrDueDateWithoutGrant ??
      curDefaults.allowMemberChangePriorityOrDueDateWithoutGrant,
    allowFieldLevelTemporaryGrants:
      patchDefaults?.allowFieldLevelTemporaryGrants ?? curDefaults.allowFieldLevelTemporaryGrants,
    allowManagerViewIndividualProductivity:
      patchDefaults?.allowManagerViewIndividualProductivity ??
      curDefaults.allowManagerViewIndividualProductivity,
    allowMemberManageSubtasksInAccessibleTask:
      patchDefaults?.allowMemberManageSubtasksInAccessibleTask ??
      curDefaults.allowMemberManageSubtasksInAccessibleTask ??
      false,
    allowMemberResolveOthersImpediment:
      patchDefaults?.allowMemberResolveOthersImpediment ??
      curDefaults.allowMemberResolveOthersImpediment ??
      false,
    trashRetentionDays:
      patchDefaults?.trashRetentionDays !== undefined
        ? patchDefaults.trashRetentionDays
        : curDefaults.trashRetentionDays,
    requireReinforcedConfirmationForIrreversibleActions:
      patchDefaults?.requireReinforcedConfirmationForIrreversibleActions ??
      curDefaults.requireReinforcedConfirmationForIrreversibleActions,
    allowMemberTrashAccess:
      patchDefaults?.allowMemberTrashAccess ?? curDefaults.allowMemberTrashAccess,
  });

  assertNonNegativeInteger(
    nextDefaults.commentEditWindowMinutes,
    'pendingPermissionDefaults.commentEditWindowMinutes',
  );
  assertPositiveInteger(
    nextDefaults.maxAttachmentSizeBytes,
    'pendingPermissionDefaults.maxAttachmentSizeBytes',
    MAX_ATTACHMENT_SIZE_BYTES,
  );
  assertPositiveInteger(
    nextDefaults.maxContextAttachmentsSizeBytes,
    'pendingPermissionDefaults.maxContextAttachmentsSizeBytes',
    MAX_CONTEXT_ATTACHMENTS_SIZE_BYTES,
  );
  if (nextDefaults.maxContextAttachmentsSizeBytes < nextDefaults.maxAttachmentSizeBytes) {
    throw new ValidationError('maxContextAttachmentsSizeBytes must be >= maxAttachmentSizeBytes.', {
      details: {
        maxAttachmentSizeBytes: nextDefaults.maxAttachmentSizeBytes,
        maxContextAttachmentsSizeBytes: nextDefaults.maxContextAttachmentsSizeBytes,
      },
    });
  }
  assertPositiveInteger(
    nextDefaults.maxAttachmentsPerContext,
    'pendingPermissionDefaults.maxAttachmentsPerContext',
    50,
  );
  if (nextDefaults.trashRetentionDays !== null) {
    assertPositiveInteger(
      nextDefaults.trashRetentionDays,
      'pendingPermissionDefaults.trashRetentionDays',
      3650,
    );
  }

  return Object.freeze({
    ...current,
    calendar: Object.freeze({
      ...nextCalendar,
      workDaysOfWeekUtc: Object.freeze([...new Set(nextCalendar.workDaysOfWeekUtc)].sort()),
      breakIntervalsUtc: Object.freeze(nextCalendar.breakIntervalsUtc.map((b) => Object.freeze(b))),
      holidayDates: Object.freeze([...new Set(nextCalendar.holidayDates)].sort()),
    }),
    feedbackManifestationWindowMs: nextManifestationWindowMs,
    feedbackContestWindowMs: nextContestWindowMs,
    invitationExpiryDays: nextInvitationExpiryDays,
    pendingPermissionDefaults: nextDefaults,
    updatedAt: now,
  });
}
