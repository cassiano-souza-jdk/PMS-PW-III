import type { AppErrorCode } from '@/shared/errors';
import type { DateRange, IsoDateTime, OrganizationId, PaginatedResult } from '@/shared/kernel';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MAX_TECHNICAL_LOG_RECORDS,
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_LEVEL_LIST,
  TECHNICAL_LOG_RETENTION_DAYS,
  TECHNICAL_LOG_SOURCES,
  TECHNICAL_LOG_SOURCE_LIST,
  asTechnicalLogId,
  assertValidMonitoringQueryFilters,
  computeLogExpiresAt,
  isTechnicalLogLevel,
  isTechnicalLogSource,
  resolveOrganizationScopeKey,
  sanitizeInlineSecrets,
  truncateSafeText,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringPersistenceMode,
  type MonitoringServiceWorkerStatus,
  type MonitoringStorageEstimate,
  type TechnicalLogEntry,
  type TechnicalLogExportEnvelope,
  type TechnicalLogFilters,
  type TechnicalLogId,
  type TechnicalLogLevel,
  type TechnicalLogSource,
} from '../domain/monitoring';
import type {
  ExportDiagnosticsInput,
  PurgeMonitoringLogsInput,
  PurgeMonitoringLogsResult,
  RecordTechnicalLogInput,
} from './services/monitoring-service';

export {
  GLOBAL_MONITORING_SCOPE_KEY,
  MAX_TECHNICAL_LOG_RECORDS,
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_LEVEL_LIST,
  TECHNICAL_LOG_RETENTION_DAYS,
  TECHNICAL_LOG_SOURCES,
  TECHNICAL_LOG_SOURCE_LIST,
  asTechnicalLogId,
  assertValidMonitoringQueryFilters,
  computeLogExpiresAt,
  isTechnicalLogLevel,
  isTechnicalLogSource,
  resolveOrganizationScopeKey,
  sanitizeInlineSecrets,
  truncateSafeText,
  type ExportDiagnosticsInput,
  type MonitoringDiagnosticsSnapshot,
  type MonitoringPersistenceMode,
  type MonitoringServiceWorkerStatus,
  type MonitoringStorageEstimate,
  type PurgeMonitoringLogsInput,
  type PurgeMonitoringLogsResult,
  type RecordTechnicalLogInput,
  type TechnicalLogEntry,
  type TechnicalLogExportEnvelope,
  type TechnicalLogFilters,
  type TechnicalLogId,
  type TechnicalLogLevel,
  type TechnicalLogSource,
};

export const DEFAULT_MONITORING_PAGE_SIZE = 20 as const;

export interface MonitoringFilterFormState {
  readonly level?: TechnicalLogLevel;
  readonly source?: TechnicalLogSource;
  readonly searchText?: string;
  readonly includeGlobalScope?: boolean;
  readonly dateRange?: DateRange;
}

export interface MonitoringPaginationState {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly totalPages: number;
}

export type MonitoringPaginatedLogsResult = PaginatedResult<TechnicalLogEntry>;

export type MonitoringPurgeResult = PurgeMonitoringLogsResult;

export interface MonitoringExportMetadata {
  readonly formatVersion: string;
  readonly organizationId: OrganizationId;
  readonly exportedAt: IsoDateTime;
  readonly includeGlobalScope: boolean;
  readonly totalLogs: number;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteLength: number;
}

export interface MonitoringExportBlobResult {
  readonly metadata: MonitoringExportMetadata;
  readonly blob: Blob;
}

export interface MonitoringPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}

/**
 * Projects UI filter form state (`dateRange`, `searchText`, `level`, `source`, `includeGlobalScope`)
 * into normalized `TechnicalLogFilters` expected by `MonitoringService`.
 */
export function toTechnicalLogFilters(state: MonitoringFilterFormState): TechnicalLogFilters {
  const trimmedSearch = state.searchText?.trim();
  return Object.freeze({
    ...(state.level !== undefined ? { level: state.level } : {}),
    ...(state.source !== undefined ? { source: state.source } : {}),
    ...(trimmedSearch !== undefined && trimmedSearch.length > 0
      ? { searchText: trimmedSearch }
      : {}),
    ...(state.includeGlobalScope !== undefined
      ? { includeGlobalScope: state.includeGlobalScope }
      : {}),
    ...(state.dateRange !== undefined
      ? {
          fromOccurredAt: state.dateRange.start,
          toOccurredAt: state.dateRange.end,
        }
      : {}),
  });
}

/**
 * Serializes a redacted `TechnicalLogExportEnvelope` into a JSON `Blob` and metadata
 * for safe browser download (`ADR-0017`).
 */
export function createMonitoringExportBlobResult(
  envelope: TechnicalLogExportEnvelope,
  organizationSlug?: string,
): MonitoringExportBlobResult {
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
  const fileName = `pms-monitoring-diagnostics-${safeSlug}-${dateStamp}.json`;

  return Object.freeze({
    metadata: Object.freeze({
      formatVersion: envelope.formatVersion,
      organizationId: envelope.organizationId,
      exportedAt: envelope.exportedAt,
      includeGlobalScope: envelope.includeGlobalScope,
      totalLogs: envelope.totalLogs,
      fileName,
      mimeType,
      byteLength: bytes.byteLength,
    }),
    blob,
  });
}

/**
 * Triggers a browser file download from a `MonitoringExportBlobResult` and always
 * revokes the temporary object URL via `URL.revokeObjectURL`.
 */
export function triggerMonitoringExportDownload(blobResult: MonitoringExportBlobResult): void {
  if (
    typeof document === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof URL.revokeObjectURL !== 'function'
  ) {
    return;
  }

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
