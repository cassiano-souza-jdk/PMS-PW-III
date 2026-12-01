import type { AppErrorCode } from '@/shared/errors';
import type { BackupId, IsoDateTime, OrganizationId } from '@/shared/kernel';
import {
  BACKUP_EXCLUDED_TABLES,
  BACKUP_EXPORT_FORMAT_VERSION,
  BACKUP_KINDS,
  MAX_AUTOMATIC_DAILY_BACKUPS,
  type Backup,
  type BackupExportEnvelope,
  type BackupKind,
} from '../domain/backup';
import type {
  BackupMaintenanceAction,
  BackupMaintenanceEventSnapshot,
  BackupMaintenanceStatus,
} from './ports/backup-context.port';
import type {
  BackupDemoRestoreResult,
  BackupImportResult,
  BackupPreviewInput,
  BackupPreviewResult,
  BackupRestoreResult,
  CreateBackupInput,
  ImportOrganizationDataInput,
  RestoreBackupInput,
  RestoreDemoOrganizationInput,
} from './services/backup-service';

export {
  BACKUP_EXCLUDED_TABLES,
  BACKUP_EXPORT_FORMAT_VERSION,
  BACKUP_KINDS,
  MAX_AUTOMATIC_DAILY_BACKUPS,
  type Backup,
  type BackupDemoRestoreResult,
  type BackupExportEnvelope,
  type BackupImportResult,
  type BackupKind,
  type BackupMaintenanceAction,
  type BackupMaintenanceEventSnapshot,
  type BackupMaintenanceStatus,
  type BackupPreviewInput,
  type BackupPreviewResult,
  type BackupRestoreResult,
  type CreateBackupInput,
  type ImportOrganizationDataInput,
  type RestoreBackupInput,
  type RestoreDemoOrganizationInput,
};

export const BACKUP_KIND_LIST: readonly BackupKind[] = Object.freeze([
  BACKUP_KINDS.MANUAL,
  BACKUP_KINDS.AUTO_DAILY,
  BACKUP_KINDS.PRE_RESTORE,
]);

export interface BackupRetentionPolicySummary {
  readonly maxAutomaticDailyBackups: number;
  readonly preservesManualBackups: boolean;
  readonly preservesPreRestoreBackups: boolean;
}

export const BACKUP_RETENTION_POLICY_SUMMARY: BackupRetentionPolicySummary = Object.freeze({
  maxAutomaticDailyBackups: MAX_AUTOMATIC_DAILY_BACKUPS,
  preservesManualBackups: true,
  preservesPreRestoreBackups: true,
});

export interface BackupListFilterState {
  readonly kind?: BackupKind;
}

export interface BackupListItemView extends Backup {
  readonly totalEntityCount: number;
  readonly isRetentionProtected: boolean;
}

/**
 * Projects a persisted `Backup` snapshot into a deterministic presentation view item.
 */
export function toBackupListItemView(backup: Backup): BackupListItemView {
  const totalEntityCount = Object.values(backup.entityCounts).reduce(
    (sum, count) => sum + (Number.isFinite(count) ? count : 0),
    0,
  );
  return Object.freeze({
    ...backup,
    totalEntityCount,
    isRetentionProtected:
      backup.kind === BACKUP_KINDS.MANUAL || backup.kind === BACKUP_KINDS.PRE_RESTORE,
  });
}

export interface BackupExportMetadata {
  readonly formatVersion: string;
  readonly schemaVersion: number;
  readonly organizationId: OrganizationId;
  readonly exportedAt: IsoDateTime;
  readonly integrityHash: string;
  readonly entityCounts: Readonly<Record<string, number>>;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteLength: number;
}

export interface BackupExportBlobResult {
  readonly metadata: BackupExportMetadata;
  readonly blob: Blob;
}

/**
 * Serializes an authorized `BackupExportEnvelope` into a downloadable JSON `Blob`
 * plus metadata for the presentation layer (ADR-0016 DN-03).
 */
export function createBackupExportBlobResult(
  envelope: BackupExportEnvelope,
  organizationSlug?: string,
): BackupExportBlobResult {
  const jsonContent = JSON.stringify(envelope, null, 2);
  const bytes = new TextEncoder().encode(jsonContent);
  const blobPart: BlobPart = bytes.buffer;
  const mimeType = 'application/json;charset=utf-8';
  const blob = new Blob([blobPart], { type: mimeType });
  const safeSlug =
    organizationSlug !== undefined && organizationSlug.trim().length > 0
      ? organizationSlug.trim().replace(/[^a-z0-9-_]/gi, '-')
      : envelope.organizationId;
  const dateStamp = envelope.exportedAt.slice(0, 10);
  const fileName = `pms-backup-${safeSlug}-${dateStamp}.json`;

  return Object.freeze({
    metadata: Object.freeze({
      formatVersion: envelope.formatVersion,
      schemaVersion: envelope.schemaVersion,
      organizationId: envelope.organizationId,
      exportedAt: envelope.exportedAt,
      integrityHash: envelope.integrityHash,
      entityCounts: envelope.entityCounts,
      fileName,
      mimeType,
      byteLength: bytes.byteLength,
    }),
    blob,
  });
}

export const BACKUP_PREVIEW_ERROR_REASONS = {
  INVALID_JSON: 'INVALID_JSON',
  INVALID_STRUCTURE: 'INVALID_STRUCTURE',
  SCHEMA_MISMATCH: 'SCHEMA_MISMATCH',
  FORMAT_MISMATCH: 'FORMAT_MISMATCH',
  CROSS_ORGANIZATION: 'CROSS_ORGANIZATION',
  INTEGRITY_HASH_MISMATCH: 'INTEGRITY_HASH_MISMATCH',
  EXCLUDED_COLLECTION: 'EXCLUDED_COLLECTION',
  PAYLOAD_NOT_FOUND: 'PAYLOAD_NOT_FOUND',
  UNKNOWN: 'UNKNOWN',
} as const;

export type BackupPreviewErrorReason =
  (typeof BACKUP_PREVIEW_ERROR_REASONS)[keyof typeof BACKUP_PREVIEW_ERROR_REASONS];

export type BackupPreviewState =
  | { readonly status: 'IDLE' }
  | { readonly status: 'LOADING' }
  | { readonly status: 'READY'; readonly preview: BackupPreviewResult }
  | {
      readonly status: 'ERROR';
      readonly reason: BackupPreviewErrorReason;
      readonly errorCode?: AppErrorCode;
      readonly message: string;
    };

export const BACKUP_REINFORCED_TARGETS = {
  RESTORE_BACKUP: 'RESTORE_BACKUP',
  IMPORT_DATA: 'IMPORT_DATA',
  RESTORE_DEMO: 'RESTORE_DEMO',
} as const;

export type BackupReinforcedConfirmationTarget =
  (typeof BACKUP_REINFORCED_TARGETS)[keyof typeof BACKUP_REINFORCED_TARGETS];

export interface BackupReinforcedConfirmationState {
  readonly isOpen: boolean;
  readonly target: BackupReinforcedConfirmationTarget | null;
  readonly backupId?: BackupId;
  readonly expectedPhrase: string;
  readonly typedPhrase: string;
  readonly confirmedCheckbox: boolean;
  readonly reason: string;
  readonly requiresReinforcedConfirmation: boolean;
}

export interface DemoMaintenancePanelState {
  readonly isDemoOrganization: boolean;
  readonly canViewHistory: boolean;
  readonly canRestoreBaseline: boolean;
  readonly events: readonly BackupMaintenanceEventSnapshot[];
  readonly isLoading: boolean;
  readonly isRestoring: boolean;
}

export interface BackupPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
