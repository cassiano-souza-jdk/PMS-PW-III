import type { AppErrorCode } from '@/shared/errors';
import type {
  AuditEventId,
  CorrelationId,
  DateRange,
  EventActorId,
  IsoDateTime,
  OrganizationId,
  PaginatedResult,
  ProjectId,
} from '@/shared/kernel';
import {
  AUDIT_CATEGORIES,
  AUDIT_RESULTS,
  type AuditCategory,
  type AuditEvent,
  type AuditResult,
} from '../domain/audit-event';
import {
  AUDIT_EXPORT_FORMATS,
  type AuditExportFormat,
  type AuditExportPayload,
  type AuditExportRow,
} from './exporters';
import type { AuditExportScope, AuditQueryFilters } from './ports/audit-repository.port';
import type {
  AuditEventDetailView,
  AuditEventView,
  AuditExportResult,
  ExportAuditEventsInput,
  ListAuditEventsInput,
} from './services/audit-service';

export {
  AUDIT_CATEGORIES,
  AUDIT_EXPORT_FORMATS,
  AUDIT_RESULTS,
  type AuditCategory,
  type AuditEvent,
  type AuditEventDetailView,
  type AuditEventView,
  type AuditExportFormat,
  type AuditExportPayload,
  type AuditExportResult,
  type AuditExportRow,
  type AuditExportScope,
  type AuditQueryFilters,
  type AuditResult,
  type ExportAuditEventsInput,
  type ListAuditEventsInput,
};

export const AUDIT_CATEGORY_LIST: readonly AuditCategory[] = Object.freeze([
  AUDIT_CATEGORIES.AUTH,
  AUDIT_CATEGORIES.ORGANIZATION,
  AUDIT_CATEGORIES.PERMISSIONS,
  AUDIT_CATEGORIES.PROJECT,
  AUDIT_CATEGORIES.KANBAN,
  AUDIT_CATEGORIES.TASK,
  AUDIT_CATEGORIES.FEEDBACK,
  AUDIT_CATEGORIES.BACKUP,
  AUDIT_CATEGORIES.EXPORT,
  AUDIT_CATEGORIES.DEMO_MAINTENANCE,
  AUDIT_CATEGORIES.SYSTEM,
]);

export const AUDIT_RESULT_LIST: readonly AuditResult[] = Object.freeze([
  AUDIT_RESULTS.SUCCESS,
  AUDIT_RESULTS.DENIED,
  AUDIT_RESULTS.FAILURE,
]);

export const AUDIT_EXPORT_FORMAT_LIST: readonly AuditExportFormat[] = Object.freeze([
  AUDIT_EXPORT_FORMATS.CSV,
  AUDIT_EXPORT_FORMATS.PDF,
  AUDIT_EXPORT_FORMATS.JSON,
]);

export const AUDIT_VIEW_SCOPES = {
  ORGANIZATION: 'ORGANIZATION',
  PROJECTS: 'PROJECTS',
  RESTRICTED: 'RESTRICTED',
} as const;

export type AuditViewScope = (typeof AUDIT_VIEW_SCOPES)[keyof typeof AUDIT_VIEW_SCOPES];

export interface AuditFilterFormState {
  readonly category?: AuditCategory;
  readonly result?: AuditResult;
  readonly projectId?: ProjectId;
  readonly actorId?: EventActorId;
  readonly resourceType?: string;
  readonly eventType?: string;
  readonly searchText?: string;
  readonly dateRange?: DateRange;
}

export interface AuditPaginationState {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly totalPages: number;
}

export type AuditPaginatedResult = PaginatedResult<AuditEventView>;

export interface AuditSanitizedDetailView {
  readonly id: AuditEventId;
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly actorId: EventActorId;
  readonly actorDisplayName?: string;
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly occurredAt: IsoDateTime;
  readonly category: AuditCategory;
  readonly eventType: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly result: AuditResult;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly justification?: string;
  readonly correlationId: CorrelationId;
}

export interface AuditExportMetadata {
  readonly format: AuditExportFormat;
  readonly mimeType: string;
  readonly fileName: string;
  readonly rowCount: number;
  readonly exportedAt: IsoDateTime;
  readonly byteLength: number;
}

export interface AuditExportBlobResult {
  readonly metadata: AuditExportMetadata;
  readonly blob: Blob;
}

/**
 * Converts a service-level `AuditExportResult` (`Uint8Array` + metadata) into a `Blob` + metadata
 * structure ready for browser download triggers in the presentation layer.
 */
export function createAuditExportBlobResult(result: AuditExportResult): AuditExportBlobResult {
  const blobPart: BlobPart = new Uint8Array(result.bytes).buffer;
  const blob = new Blob([blobPart], { type: result.mimeType });
  return Object.freeze({
    metadata: Object.freeze({
      format: result.format,
      mimeType: result.mimeType,
      fileName: result.fileName,
      rowCount: result.rowCount,
      exportedAt: result.exportedAt,
      byteLength: result.bytes.byteLength,
    }),
    blob,
  });
}

export interface AuditProjectScopeOption {
  readonly id: ProjectId;
  readonly name: string;
}

export interface AuditActorOption {
  readonly id: EventActorId;
  readonly displayName: string;
}

export interface AuditPanelFeedback {
  readonly type: 'success' | 'destructive' | 'warning' | 'info';
  readonly message: string;
  readonly errorCode?: AppErrorCode;
}
