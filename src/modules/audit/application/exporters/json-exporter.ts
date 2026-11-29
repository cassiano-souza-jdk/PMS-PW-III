import type {
  AuditEventId,
  CorrelationId,
  EventActorId,
  IsoDateTime,
  OrganizationId,
} from '@/shared/kernel';
import type { AuditCategory, AuditResult } from '../../domain/audit-event';

export const AUDIT_EXPORT_FORMATS = {
  JSON: 'JSON',
  CSV: 'CSV',
  PDF: 'PDF',
} as const;

export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[keyof typeof AUDIT_EXPORT_FORMATS];

export interface AuditExportRow {
  readonly id: AuditEventId;
  readonly occurredAt: IsoDateTime;
  readonly category: AuditCategory;
  readonly eventType: string;
  readonly result: AuditResult;
  readonly actorId: EventActorId;
  readonly actorDisplayName: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly justification: string;
  readonly correlationId: CorrelationId;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
}

export interface AuditExportPayload {
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly exportedAt: IsoDateTime;
  readonly scope: 'ORGANIZATION' | 'PROJECTS';
  readonly totalCount: number;
  readonly filtersSummary: string;
  readonly events: readonly AuditExportRow[];
}

const textEncoder = new TextEncoder();

/**
 * Serializes sanitized audit events to deterministic UTF-8 JSON bytes (ADR-0015 DN-05).
 */
export function exportAuditEventsToJson(payload: AuditExportPayload): Uint8Array {
  return textEncoder.encode(JSON.stringify(payload, null, 2));
}
