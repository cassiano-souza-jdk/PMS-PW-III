import { ConflictError, ValidationError } from '@/shared/errors';
import {
  assertSameOrganization,
  parseIsoDateTimeMs,
  type BackupId,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationScoped,
  type UserId,
} from '@/shared/kernel';

export const BACKUP_KINDS = {
  AUTO_DAILY: 'AUTO_DAILY',
  MANUAL: 'MANUAL',
  PRE_RESTORE: 'PRE_RESTORE',
} as const;

export type BackupKind = (typeof BACKUP_KINDS)[keyof typeof BACKUP_KINDS];

/** Retain the 7 latest automatic daily backups while preserving all manual backups (PRD.md §20, DATA-PERSISTENCE.md). */
export const MAX_AUTOMATIC_DAILY_BACKUPS = 7;

export const BACKUP_EXPORT_FORMAT_VERSION = '2.0.0' as const;

/**
 * Stores strictly excluded from organization backup snapshots and JSON exports (ADR-0016 DN-03).
 * `localCredentials` and `userSessions` contain simulated secrets/session tokens; `backups` and
 * `backupPayloads` are excluded to prevent recursive self-embedding.
 */
export const BACKUP_EXCLUDED_TABLES: readonly string[] = Object.freeze([
  'localCredentials',
  'userSessions',
  'backups',
  'backupPayloads',
]);

export interface Backup extends OrganizationScoped {
  readonly id: BackupId;
  readonly kind: BackupKind;
  readonly schemaVersion: number;
  readonly integrityHash: string;
  readonly entityCounts: Readonly<Record<string, number>>;
  readonly createdAt: IsoDateTime;
  readonly createdByUserId: UserId;
}

export interface BackupExportEnvelope {
  readonly formatVersion: string;
  readonly schemaVersion: number;
  readonly organizationId: OrganizationId;
  readonly exportedAt: IsoDateTime;
  readonly integrityHash: string;
  readonly entityCounts: Readonly<Record<string, number>>;
  readonly collections: Readonly<Record<string, readonly unknown[]>>;
}

/**
 * Computes normalized entity counts from a snapshot collections map.
 */
export function computeBackupEntityCounts(
  collections: Readonly<Record<string, readonly unknown[]>>,
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const key of Object.keys(collections).sort()) {
    if (BACKUP_EXCLUDED_TABLES.includes(key)) {
      continue;
    }
    const items = collections[key];
    counts[key] = Array.isArray(items) ? items.length : 0;
  }
  return Object.freeze(counts);
}

/**
 * Validates structural invariants of a BackupExportEnvelope before dry-run/import/restore (ADR-0016 DN-03).
 * Rejects excluded sensitive collections, schema mismatches, and cross-organization envelopes.
 */
export function assertValidBackupExportEnvelopeStructure(
  envelope: BackupExportEnvelope,
  targetOrganizationId: OrganizationId,
  expectedSchemaVersion: number,
): void {
  if (envelope.schemaVersion !== expectedSchemaVersion) {
    throw new ValidationError(
      `Unsupported backup schemaVersion "${envelope.schemaVersion}". Expected schemaVersion ${expectedSchemaVersion}.`,
      {
        details: {
          schemaVersion: envelope.schemaVersion,
          expectedSchemaVersion,
        },
      },
    );
  }

  assertSameOrganization(targetOrganizationId, envelope.organizationId, 'backupExportEnvelope');

  for (const excluded of BACKUP_EXCLUDED_TABLES) {
    if (Object.prototype.hasOwnProperty.call(envelope.collections, excluded)) {
      throw new ConflictError(
        `Backup envelope must not include restricted collection "${excluded}".`,
        {
          details: { excludedCollection: excluded },
        },
      );
    }
  }
}

/**
 * Selects only expired AUTO_DAILY backups beyond the retention limit (7).
 * Manual and pre-restore backups are NEVER selected for automatic pruning (PRD.md §20).
 */
export function selectExpiredAutoBackupsForRetention(
  backups: readonly Backup[],
  maxAutomaticToKeep = MAX_AUTOMATIC_DAILY_BACKUPS,
): readonly Backup[] {
  const autoBackups = backups
    .filter((backup) => backup.kind === BACKUP_KINDS.AUTO_DAILY)
    .sort((a, b) => parseIsoDateTimeMs(b.createdAt) - parseIsoDateTimeMs(a.createdAt));

  if (autoBackups.length <= maxAutomaticToKeep) {
    return Object.freeze([]);
  }

  return Object.freeze(autoBackups.slice(maxAutomaticToKeep));
}

/**
 * Guarantees that a backup can never be restored into a different organization (PRD.md §20).
 */
export function assertBackupMatchesTargetOrganization(
  backup: Backup,
  targetOrganizationId: OrganizationId,
): void {
  assertSameOrganization(targetOrganizationId, backup.organizationId, 'backup');
}
