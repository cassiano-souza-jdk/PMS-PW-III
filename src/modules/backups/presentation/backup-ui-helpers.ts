import { APP_ERROR_CODES, isAppError } from '@/shared/errors';
import { getErrorMessageId, type MessageId } from '@/shared/i18n';
import type { OrganizationRole } from '@/shared/kernel';
import {
  BACKUP_KINDS,
  BACKUP_PREVIEW_ERROR_REASONS,
  type BackupExportBlobResult,
  type BackupKind,
  type BackupMaintenanceAction,
  type BackupMaintenanceStatus,
  type BackupPreviewErrorReason,
} from '../application/contracts';

export const BACKUP_SELECT_CLASS_NAME =
  'flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const BACKUP_KIND_LABEL_IDS: Readonly<Record<BackupKind, MessageId>> = {
  [BACKUP_KINDS.MANUAL]: 'backups.kinds.MANUAL',
  [BACKUP_KINDS.AUTO_DAILY]: 'backups.kinds.AUTO_DAILY',
  [BACKUP_KINDS.PRE_RESTORE]: 'backups.kinds.PRE_RESTORE',
};

export const BACKUP_ROLE_LABEL_IDS: Readonly<Record<OrganizationRole, MessageId>> = {
  ADMIN: 'roles.ADMIN',
  MANAGER: 'roles.MANAGER',
  MEMBER: 'roles.MEMBER',
};

export const DEMO_MAINTENANCE_ACTION_LABEL_IDS: Readonly<
  Record<BackupMaintenanceAction, MessageId>
> = {
  SEED: 'backups.demoMaintenance.actions.SEED',
  RESET: 'backups.demoMaintenance.actions.RESET',
  RESTORE: 'backups.demoMaintenance.actions.RESTORE_BASELINE',
  ROLLBACK: 'backups.demoMaintenance.actions.RESET',
};

export const DEMO_MAINTENANCE_STATUS_LABEL_IDS: Readonly<
  Record<BackupMaintenanceStatus, MessageId>
> = {
  SUCCESS: 'backups.demoMaintenance.status.SUCCESS',
  ROLLED_BACK: 'backups.demoMaintenance.status.FAILED',
  FAILED: 'backups.demoMaintenance.status.FAILED',
};

export function triggerBackupBlobDownload(blobResult: BackupExportBlobResult): void {
  const objectUrl = URL.createObjectURL(blobResult.blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = blobResult.metadata.fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function isQuotaError(error: unknown): boolean {
  if (isAppError(error) && error.details?.reason === 'STORAGE_QUOTA_EXCEEDED') {
    return true;
  }
  if (error instanceof Error) {
    const normalized = `${error.name} ${error.message}`.toLowerCase();
    if (
      normalized.includes('quotaexceedederror') ||
      normalized.includes('ns_error_dom_quota_reached') ||
      normalized.includes('quota has been exceeded')
    ) {
      return true;
    }
  }
  return false;
}

export function resolveBackupErrorMessageId(error: unknown): {
  readonly messageId: MessageId;
  readonly errorCode?: (typeof APP_ERROR_CODES)[keyof typeof APP_ERROR_CODES];
} {
  if (isQuotaError(error)) {
    return {
      messageId: 'backups.errors.quotaExceeded',
      errorCode: isAppError(error) ? error.code : APP_ERROR_CODES.INFRASTRUCTURE_ERROR,
    };
  }
  if (isAppError(error)) {
    return {
      messageId: getErrorMessageId(error.code),
      errorCode: error.code,
    };
  }
  return { messageId: 'errors.UNEXPECTED_ERROR' };
}

export interface ResolvedBackupPreviewError {
  readonly reason: BackupPreviewErrorReason;
  readonly messageId: MessageId;
  readonly schemaVersion?: number;
  readonly errorCode?: (typeof APP_ERROR_CODES)[keyof typeof APP_ERROR_CODES];
}

export function resolveBackupPreviewError(error: unknown): ResolvedBackupPreviewError {
  if (!isAppError(error)) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.UNKNOWN,
      messageId: 'errors.UNEXPECTED_ERROR',
    };
  }

  const details = error.details;
  if (details?.reason === 'INVALID_JSON') {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.INVALID_JSON,
      messageId: 'backups.errors.INVALID_JSON',
      errorCode: error.code,
    };
  }
  if (details?.reason === 'INTEGRITY_HASH_MISMATCH') {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.INTEGRITY_HASH_MISMATCH,
      messageId: 'backups.errors.INTEGRITY_HASH_MISMATCH',
      errorCode: error.code,
    };
  }
  if (details?.excludedCollection !== undefined) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.EXCLUDED_COLLECTION,
      messageId: 'backups.errors.EXCLUDED_COLLECTION',
      errorCode: error.code,
    };
  }
  if (typeof details?.schemaVersion === 'number') {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.SCHEMA_MISMATCH,
      messageId: 'backups.errors.SCHEMA_MISMATCH',
      schemaVersion: details.schemaVersion,
      errorCode: error.code,
    };
  }
  if (details?.expectedFormatVersion !== undefined) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.FORMAT_MISMATCH,
      messageId: 'backups.errors.FORMAT_MISMATCH',
      errorCode: error.code,
    };
  }
  if (
    error.code === APP_ERROR_CODES.AUTHORIZATION_ERROR &&
    details?.resource === 'backupExportEnvelope'
  ) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.CROSS_ORGANIZATION,
      messageId: 'backups.errors.CROSS_ORGANIZATION',
      errorCode: error.code,
    };
  }
  if (error.code === APP_ERROR_CODES.NOT_FOUND) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.PAYLOAD_NOT_FOUND,
      messageId: 'backups.errors.PAYLOAD_NOT_FOUND',
      errorCode: error.code,
    };
  }
  if (error.code === APP_ERROR_CODES.VALIDATION_ERROR) {
    return {
      reason: BACKUP_PREVIEW_ERROR_REASONS.INVALID_STRUCTURE,
      messageId: 'backups.errors.INVALID_STRUCTURE',
      errorCode: error.code,
    };
  }

  return {
    reason: BACKUP_PREVIEW_ERROR_REASONS.UNKNOWN,
    messageId: getErrorMessageId(error.code),
    errorCode: error.code,
  };
}
