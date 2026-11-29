import {
  TRANSACTION_RESOURCES,
  assertValidDateRange,
  assertValidPaginationParams,
  createPaginatedResult,
  parseIsoDateTimeMs,
  type AuditEventId,
  type OrganizationId,
  type PaginatedResult,
  type PaginationParams,
  type ProjectId,
} from '@/shared/kernel';
import {
  appendImmutableEntity,
  findOrganizationScopedById,
  withPersistenceErrorHandling,
  type PmsDatabase,
} from '@/shared/persistence';
import type {
  AuditEventRepositoryPort,
  AuditExportScope,
  AuditQueryFilters,
} from '../../application/ports/audit-repository.port';
import type { AuditEvent } from '../../domain/audit-event';

function applyAuditFilters(
  events: readonly AuditEvent[],
  filters?: AuditQueryFilters,
): AuditEvent[] {
  if (!filters) {
    return [...events];
  }

  let startMs: number | undefined;
  let endMs: number | undefined;

  if (filters.dateRange !== undefined) {
    assertValidDateRange(filters.dateRange, 'dateRange');
    startMs = parseIsoDateTimeMs(filters.dateRange.start);
    endMs = parseIsoDateTimeMs(filters.dateRange.end);
  }

  const normalizedResourceType = filters.resourceType?.trim().toLowerCase();
  const normalizedEventType = filters.eventType?.trim().toLowerCase();
  const normalizedSearchText = filters.searchText?.trim().toLowerCase();

  return events.filter((event) => {
    if (filters.category !== undefined && event.category !== filters.category) {
      return false;
    }

    if (filters.result !== undefined && event.result !== filters.result) {
      return false;
    }

    if (filters.projectId !== undefined && event.projectId !== filters.projectId) {
      return false;
    }

    if (filters.actorId !== undefined && event.actorId !== filters.actorId) {
      return false;
    }

    if (
      normalizedResourceType !== undefined &&
      normalizedResourceType.length > 0 &&
      event.resourceType.toLowerCase() !== normalizedResourceType
    ) {
      return false;
    }

    if (
      normalizedEventType !== undefined &&
      normalizedEventType.length > 0 &&
      event.eventType.toLowerCase() !== normalizedEventType
    ) {
      return false;
    }

    if (startMs !== undefined && endMs !== undefined) {
      const occurredMs = parseIsoDateTimeMs(event.occurredAt);
      if (occurredMs < startMs || occurredMs > endMs) {
        return false;
      }
    }

    if (normalizedSearchText !== undefined && normalizedSearchText.length > 0) {
      const haystack = [
        event.eventType,
        event.resourceType,
        event.resourceId,
        event.actorId,
        event.justification ?? '',
        event.correlationId,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedSearchText)) {
        return false;
      }
    }

    return true;
  });
}

function sortAuditEventsDescending(events: AuditEvent[]): AuditEvent[] {
  return events.sort(
    (a, b) =>
      parseIsoDateTimeMs(b.occurredAt) - parseIsoDateTimeMs(a.occurredAt) ||
      a.id.localeCompare(b.id),
  );
}

export class DexieAuditEventRepository implements AuditEventRepositoryPort {
  private readonly db: PmsDatabase;

  constructor(db: PmsDatabase) {
    this.db = db;
  }

  private get table() {
    return this.db.getTable<AuditEvent, AuditEventId>(TRANSACTION_RESOURCES.AUDIT_EVENTS);
  }

  async append(event: AuditEvent): Promise<void> {
    await appendImmutableEntity(this.table, event, 'AuditEvent');
  }

  async findById(
    organizationId: OrganizationId,
    auditEventId: AuditEventId,
  ): Promise<AuditEvent | null> {
    return findOrganizationScopedById(this.table, organizationId, auditEventId, 'AuditEvent');
  }

  async listByOrganization(
    organizationId: OrganizationId,
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>> {
    assertValidPaginationParams(pagination);
    if (filters?.dateRange !== undefined) {
      assertValidDateRange(filters.dateRange, 'dateRange');
    }

    return withPersistenceErrorHandling('AuditEvent.listByOrganization', async () => {
      const records = await this.table.where('organizationId').equals(organizationId).toArray();

      const filtered = sortAuditEventsDescending(applyAuditFilters(records, filters));
      const offset = (pagination.page - 1) * pagination.pageSize;
      const pageItems = filtered.slice(offset, offset + pagination.pageSize);
      return createPaginatedResult(pageItems, filtered.length, pagination);
    });
  }

  async listByProject(
    organizationId: OrganizationId,
    projectId: ProjectId,
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>> {
    return this.listByProjects(organizationId, [projectId], pagination, filters);
  }

  async listByProjects(
    organizationId: OrganizationId,
    projectIds: readonly ProjectId[],
    pagination: PaginationParams,
    filters?: AuditQueryFilters,
  ): Promise<PaginatedResult<AuditEvent>> {
    assertValidPaginationParams(pagination);
    if (filters?.dateRange !== undefined) {
      assertValidDateRange(filters.dateRange, 'dateRange');
    }

    if (projectIds.length === 0) {
      return createPaginatedResult([], 0, pagination);
    }

    const projectIdSet = new Set<ProjectId>(projectIds);

    return withPersistenceErrorHandling('AuditEvent.listByProjects', async () => {
      const records = await this.table
        .where('organizationId')
        .equals(organizationId)
        .filter((event) => event.projectId !== undefined && projectIdSet.has(event.projectId))
        .toArray();

      const filtered = sortAuditEventsDescending(applyAuditFilters(records, filters));
      const offset = (pagination.page - 1) * pagination.pageSize;
      const pageItems = filtered.slice(offset, offset + pagination.pageSize);
      return createPaginatedResult(pageItems, filtered.length, pagination);
    });
  }

  async listAllForExport(
    organizationId: OrganizationId,
    scope: AuditExportScope,
    filters?: AuditQueryFilters,
    maxRows?: number,
  ): Promise<readonly AuditEvent[]> {
    if (filters?.dateRange !== undefined) {
      assertValidDateRange(filters.dateRange, 'dateRange');
    }

    if (scope.projectIds !== undefined && scope.projectIds.length === 0) {
      return [];
    }

    const projectIdSet =
      scope.projectIds !== undefined ? new Set<ProjectId>(scope.projectIds) : undefined;

    return withPersistenceErrorHandling('AuditEvent.listAllForExport', async () => {
      const records = await this.table
        .where('organizationId')
        .equals(organizationId)
        .filter((event) => {
          if (projectIdSet === undefined) {
            return true;
          }
          return event.projectId !== undefined && projectIdSet.has(event.projectId);
        })
        .toArray();

      const filtered = sortAuditEventsDescending(applyAuditFilters(records, filters));
      if (maxRows !== undefined && maxRows >= 0) {
        return filtered.slice(0, maxRows);
      }
      return filtered;
    });
  }
}
