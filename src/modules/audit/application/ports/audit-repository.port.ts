import type {
  AuditEventId,
  DateRange,
  EventActorId,
  OrganizationId,
  PaginatedResult,
  PaginationParams,
  ProjectId,
} from '@/shared/kernel';
import type { AuditCategory, AuditEvent, AuditResult } from '../../domain/audit-event';

export interface AuditQueryFilters {
  readonly category?: AuditCategory;
  readonly result?: AuditResult;
  readonly dateRange?: DateRange;
  readonly projectId?: ProjectId;
  readonly actorId?: EventActorId;
  readonly resourceType?: string;
  readonly eventType?: string;
  readonly searchText?: string;
}

export interface AuditExportScope {
  readonly projectIds?: readonly ProjectId[];
}

/**
 * Append-only audit repository port (PRD.md §17 / DOMAIN.md):
 * intentionally exposes no update or delete methods.
 */
export interface AuditEventRepositoryPort {
  append(event: AuditEvent): Promise<void>;
  findById(organizationId: OrganizationId, auditEventId: AuditEventId): Promise<AuditEvent | null>;
  listByOrganization(
    organizationId: OrganizationId,
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>>;
  listByProject(
    organizationId: OrganizationId,
    projectId: ProjectId,
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>>;
  listByProjects(
    organizationId: OrganizationId,
    projectIds: readonly ProjectId[],
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>>;
  listAllForExport(
    organizationId: OrganizationId,
    scope: AuditExportScope,
    filters?: AuditQueryFilters,
    maxRows?: number,
  ): Promise<readonly AuditEvent[]>;
}
