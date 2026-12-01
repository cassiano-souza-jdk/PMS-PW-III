import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors';
import { asIsoDate, asIsoDateTime, asOrganizationId } from '@/shared/kernel';
import {
  applyValidatedOrganizationSettingsUpdate,
  createDefaultOrganizationSettings,
} from './organization-settings';

const ORG_ID = asOrganizationId('11111111-1111-4111-8111-111111111101');
const NOW = asIsoDateTime('2026-05-01T10:00:00.000Z');
const UPDATED_AT = asIsoDateTime('2026-05-02T12:00:00.000Z');

describe('OrganizationSettings domain validation (ADR-0016 DN-04)', () => {
  it('applies valid calendar, window, and pendingPermissionDefaults updates immutably', () => {
    const initial = createDefaultOrganizationSettings(ORG_ID, NOW);
    const updated = applyValidatedOrganizationSettingsUpdate(
      initial,
      {
        calendar: {
          workDaysOfWeekUtc: [5, 1, 3, 1],
          holidayDates: [asIsoDate('2026-12-25')],
        },
        invitationExpiryDays: 30,
        pendingPermissionDefaults: {
          commentEditWindowMinutes: 15,
          allowMemberTrashAccess: true,
          trashRetentionDays: 90,
        },
      },
      UPDATED_AT,
    );

    expect(updated.updatedAt).toBe(UPDATED_AT);
    expect(updated.calendar.workDaysOfWeekUtc).toEqual([1, 3, 5]);
    expect(updated.calendar.holidayDates).toEqual(['2026-12-25']);
    expect(updated.invitationExpiryDays).toBe(30);
    expect(updated.pendingPermissionDefaults.commentEditWindowMinutes).toBe(15);
    expect(updated.pendingPermissionDefaults.allowMemberTrashAccess).toBe(true);
    expect(updated.pendingPermissionDefaults.trashRetentionDays).toBe(90);
    expect(updated.calibratableWeights).toBe(initial.calibratableWeights);
    expect(updated.slaPoliciesByPriority).toBe(initial.slaPoliciesByPriority);
  });

  it('rejects invalid calendar hours, out-of-range attachment quotas, and negative retention days', () => {
    const initial = createDefaultOrganizationSettings(ORG_ID, NOW);

    expect(() =>
      applyValidatedOrganizationSettingsUpdate(
        initial,
        { calendar: { workStartHourUtc: 18, workEndHourUtc: 9 } },
        UPDATED_AT,
      ),
    ).toThrow(ValidationError);

    expect(() =>
      applyValidatedOrganizationSettingsUpdate(
        initial,
        {
          pendingPermissionDefaults: {
            maxAttachmentSizeBytes: 5 * 1024 * 1024,
            maxContextAttachmentsSizeBytes: 2 * 1024 * 1024,
          },
        },
        UPDATED_AT,
      ),
    ).toThrow(ValidationError);

    expect(() =>
      applyValidatedOrganizationSettingsUpdate(
        initial,
        {
          pendingPermissionDefaults: {
            trashRetentionDays: 0,
          },
        },
        UPDATED_AT,
      ),
    ).toThrow(ValidationError);
  });
});
