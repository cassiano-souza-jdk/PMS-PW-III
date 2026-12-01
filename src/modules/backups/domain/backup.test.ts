import { describe, expect, it } from 'vitest';
import { AuthorizationError, ConflictError, ValidationError } from '@/shared/errors';
import { asBackupId, asIsoDateTime, asOrganizationId, asUserId } from '@/shared/kernel';
import {
  BACKUP_EXCLUDED_TABLES,
  BACKUP_EXPORT_FORMAT_VERSION,
  BACKUP_KINDS,
  MAX_AUTOMATIC_DAILY_BACKUPS,
  assertValidBackupExportEnvelopeStructure,
  computeBackupEntityCounts,
  selectExpiredAutoBackupsForRetention,
  type Backup,
  type BackupExportEnvelope,
} from './backup';

const ORG_A = asOrganizationId('11111111-1111-4111-8111-111111111101');
const ORG_B = asOrganizationId('22222222-2222-4222-8222-222222222202');
const USER_ID = asUserId('11111111-1111-4111-8111-111111111201');

describe('Backup domain rules (ADR-0016 DN-03)', () => {
  it('retains only the 7 newest AUTO_DAILY backups and never selects MANUAL or PRE_RESTORE backups', () => {
    const backups: Backup[] = [];
    for (let i = 1; i <= 9; i++) {
      backups.push({
        id: asBackupId(`11111111-1111-4111-8111-11111111110${i}`),
        organizationId: ORG_A,
        kind: BACKUP_KINDS.AUTO_DAILY,
        schemaVersion: 2,
        integrityHash: 'a'.repeat(64),
        entityCounts: { projects: 1 },
        createdAt: asIsoDateTime(`2026-05-0${i}T10:00:00.000Z`),
        createdByUserId: USER_ID,
      });
    }
    backups.push({
      id: asBackupId('11111111-1111-4111-8111-111111111191'),
      organizationId: ORG_A,
      kind: BACKUP_KINDS.MANUAL,
      schemaVersion: 2,
      integrityHash: 'b'.repeat(64),
      entityCounts: { projects: 1 },
      createdAt: asIsoDateTime('2026-01-01T10:00:00.000Z'),
      createdByUserId: USER_ID,
    });
    backups.push({
      id: asBackupId('11111111-1111-4111-8111-111111111192'),
      organizationId: ORG_A,
      kind: BACKUP_KINDS.PRE_RESTORE,
      schemaVersion: 2,
      integrityHash: 'c'.repeat(64),
      entityCounts: { projects: 1 },
      createdAt: asIsoDateTime('2026-01-02T10:00:00.000Z'),
      createdByUserId: USER_ID,
    });

    const expired = selectExpiredAutoBackupsForRetention(backups, MAX_AUTOMATIC_DAILY_BACKUPS);
    expect(expired).toHaveLength(2);
    expect(expired.map((b) => b.createdAt)).toEqual([
      '2026-05-02T10:00:00.000Z',
      '2026-05-01T10:00:00.000Z',
    ]);
  });

  it('rejects cross-organization envelopes, wrong schemaVersion, and restricted credential collections', () => {
    const baseEnvelope: BackupExportEnvelope = {
      formatVersion: BACKUP_EXPORT_FORMAT_VERSION,
      schemaVersion: 2,
      organizationId: ORG_A,
      exportedAt: asIsoDateTime('2026-05-10T10:00:00.000Z'),
      integrityHash: 'd'.repeat(64),
      entityCounts: { projects: 1 },
      collections: { projects: [{ id: 'p1' }] },
    };

    expect(() => assertValidBackupExportEnvelopeStructure(baseEnvelope, ORG_A, 2)).not.toThrow();

    expect(() =>
      assertValidBackupExportEnvelopeStructure({ ...baseEnvelope, schemaVersion: 1 }, ORG_A, 2),
    ).toThrow(ValidationError);

    expect(() => assertValidBackupExportEnvelopeStructure(baseEnvelope, ORG_B, 2)).toThrow(
      AuthorizationError,
    );

    for (const restricted of BACKUP_EXCLUDED_TABLES) {
      expect(() =>
        assertValidBackupExportEnvelopeStructure(
          {
            ...baseEnvelope,
            collections: { [restricted]: [{ id: 'leak' }] },
          },
          ORG_A,
          2,
        ),
      ).toThrow(ConflictError);
    }

    expect(
      computeBackupEntityCounts({
        projects: [{ id: '1' }],
        tasks: [{ id: '1' }, { id: '2' }],
        localCredentials: [{ userId: 'u1' }],
      }),
    ).toEqual({ projects: 1, tasks: 2 });
  });
});
