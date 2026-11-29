import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  evaluateAuthorization,
  type AuthorizationActor,
} from '@/modules/authorization';
import { NotFoundError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  SYSTEM_ACTOR_ID,
  asAuditEventId,
  asCorrelationId,
  asEntityId,
  asIsoDateTime,
  asOrganizationId,
  asProjectId,
  asUserId,
  assertValidDateRange,
  assertValidPaginationParams,
  isUuid,
  type AuditEventId,
  type CorrelationId,
  type DateRange,
  type EventActorId,
  type IsoDateTime,
  type OrganizationId,
  type OrganizationRole,
  type PaginatedResult,
  type PaginationParams,
  type ProjectId,
  type UserId,
} from '@/shared/kernel';
import { REDACTED_VALUE, isSensitiveKey, redactSensitiveData } from '@/shared/logging';
import {
  AUDIT_CATEGORIES,
  AUDIT_RESULTS,
  type AuditCategory,
  type AuditEvent,
  type AuditResult,
} from '../../domain/audit-event';
import type { AuditActorProfileSnapshot, AuditContextPort } from '../ports/audit-context.port';
import type {
  AuditEventRepositoryPort,
  AuditExportScope,
  AuditQueryFilters,
} from '../ports/audit-repository.port';
import {
  AUDIT_EXPORT_FORMATS,
  exportAuditEventsToCsv,
  exportAuditEventsToJson,
  exportAuditEventsToPdf,
  type AuditExportFormat,
  type AuditExportPayload,
  type AuditExportRow,
} from '../exporters';

const EXTRA_AUDIT_SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  'passwordhash',
  'verifier',
  'internalnote',
  'internalnotes',
  'internalnoteid',
  'notebody',
  'privatenote',
  'privatecontent',
]);

const NON_ADMIN_EXTRA_SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  'body',
  'content',
  'feedbackinternalnote',
  'feedbackinternalnotes',
]);

const AUDIT_EXPORT_META: Readonly<
  Record<AuditExportFormat, { readonly mimeType: string; readonly extension: string }>
> = Object.freeze({
  [AUDIT_EXPORT_FORMATS.JSON]: { mimeType: 'application/json', extension: 'json' },
  [AUDIT_EXPORT_FORMATS.CSV]: { mimeType: 'text/csv; charset=utf-8', extension: 'csv' },
  [AUDIT_EXPORT_FORMATS.PDF]: { mimeType: 'application/pdf', extension: 'pdf' },
});

const auditCategorySchema = z.enum([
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

const auditResultSchema = z.enum([
  AUDIT_RESULTS.SUCCESS,
  AUDIT_RESULTS.DENIED,
  AUDIT_RESULTS.FAILURE,
]);

const auditFiltersSchema = z
  .object({
    category: auditCategorySchema.optional(),
    result: auditResultSchema.optional(),
    dateRange: z
      .object({
        start: z.string().min(1),
        end: z.string().min(1),
      })
      .strict()
      .optional(),
    projectId: z.string().uuid().optional(),
    actorId: z.string().min(1).optional(),
    resourceType: z.string().min(1).max(120).optional(),
    eventType: z.string().min(1).max(160).optional(),
    searchText: z.string().max(160).optional(),
  })
  .strict();

const listAuditEventsSchema = z
  .object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    filters: auditFiltersSchema.optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const exportAuditEventsSchema = z
  .object({
    format: z.enum([AUDIT_EXPORT_FORMATS.JSON, AUDIT_EXPORT_FORMATS.CSV, AUDIT_EXPORT_FORMATS.PDF]),
    filters: auditFiltersSchema.optional(),
    maxRows: z.number().int().min(1).max(5000).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

export interface ListAuditEventsInput {
  readonly page?: number;
  readonly pageSize?: number;
  readonly filters?: AuditQueryFilters;
  readonly correlationId?: CorrelationId;
}

export interface ExportAuditEventsInput {
  readonly format: AuditExportFormat;
  readonly filters?: AuditQueryFilters;
  readonly maxRows?: number;
  readonly correlationId?: CorrelationId;
}

export interface AuditEventView extends AuditEvent {
  readonly actorDisplayName?: string;
  readonly projectName?: string;
}

export interface AuditEventDetailView extends AuditEventView {
  readonly organizationName: string;
}

export interface AuditExportResult {
  readonly format: AuditExportFormat;
  readonly mimeType: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly rowCount: number;
  readonly exportedAt: IsoDateTime;
}

export interface AuditServiceDependencies {
  readonly auditEvents: AuditEventRepositoryPort;
  readonly context: AuditContextPort;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

interface AuthorizedAuditAccess {
  readonly actor: AuthorizationActor;
  readonly role: OrganizationRole;
  readonly scope: 'ORGANIZATION' | 'PROJECTS';
  readonly authorizedProjectIds?: ReadonlySet<ProjectId>;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultUuidGenerator(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  message: string,
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, {
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

function normalizeAuditKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

function isAuditSensitiveKey(
  key: string,
  actorRole: OrganizationRole,
  isInternalNoteEvent: boolean,
): boolean {
  if (isSensitiveKey(key)) {
    return true;
  }

  const normalized = normalizeAuditKey(key);
  if (EXTRA_AUDIT_SENSITIVE_KEYS.has(normalized)) {
    return true;
  }

  if (normalized.includes('internalnote') || normalized.includes('passwordhash')) {
    return true;
  }

  if (isInternalNoteEvent && (normalized === 'body' || normalized === 'content')) {
    return true;
  }

  if (actorRole !== ORGANIZATION_ROLES.ADMIN && NON_ADMIN_EXTRA_SENSITIVE_KEYS.has(normalized)) {
    return true;
  }

  return false;
}

function sanitizeAuditRecordNode(
  value: unknown,
  actorRole: OrganizationRole,
  isInternalNoteEvent: boolean,
): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditRecordNode(item, actorRole, isInternalNoteEvent));
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isAuditSensitiveKey(key, actorRole, isInternalNoteEvent)) {
      output[key] = REDACTED_VALUE;
    } else {
      output[key] = sanitizeAuditRecordNode(entry, actorRole, isInternalNoteEvent);
    }
  }
  return Object.freeze(output);
}

function sanitizeAuditSnapshot(
  snapshot: Readonly<Record<string, unknown>> | undefined,
  actorRole: OrganizationRole,
  isInternalNoteEvent: boolean,
): Readonly<Record<string, unknown>> | undefined {
  if (snapshot === undefined) {
    return undefined;
  }

  const baseRedacted = redactSensitiveData(snapshot);
  const deepRedacted = sanitizeAuditRecordNode(baseRedacted, actorRole, isInternalNoteEvent);
  if (deepRedacted !== null && typeof deepRedacted === 'object' && !Array.isArray(deepRedacted)) {
    return deepRedacted as Readonly<Record<string, unknown>>;
  }
  return Object.freeze({});
}

function sanitizeAuditEvent(event: AuditEvent, actorRole: OrganizationRole): AuditEvent {
  const isInternalNoteEvent =
    event.resourceType === 'FeedbackInternalNote' || event.eventType.includes('internal_note');

  const sanitizedBefore = sanitizeAuditSnapshot(event.before, actorRole, isInternalNoteEvent);
  const sanitizedAfter = sanitizeAuditSnapshot(event.after, actorRole, isInternalNoteEvent);

  return Object.freeze({
    ...event,
    ...(sanitizedBefore !== undefined ? { before: sanitizedBefore } : {}),
    ...(sanitizedAfter !== undefined ? { after: sanitizedAfter } : {}),
  });
}

function toAuthorizationActor(
  actorUserId: UserId,
  profile: AuditActorProfileSnapshot | null,
): AuthorizationActor {
  if (!profile) {
    return {
      isAuthenticated: true,
      userId: actorUserId,
    };
  }

  return {
    isAuthenticated: true,
    userId: actorUserId,
    organizationMembership: {
      organizationId: profile.organizationId,
      role: profile.role,
      status: profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE,
    },
    managedProjectIds: profile.managedProjectIds,
    participatedProjectIds: profile.participatedProjectIds,
    managedTeamIds: profile.managedTeamIds,
    memberTeamIds: profile.memberTeamIds,
    grants: profile.grants,
    explicitDenies: profile.explicitDenies,
  };
}

function normalizeQueryFilters(
  rawFilters: z.infer<typeof auditFiltersSchema> | undefined,
): AuditQueryFilters | undefined {
  if (!rawFilters) {
    return undefined;
  }

  let dateRange: DateRange | undefined;
  if (rawFilters.dateRange !== undefined) {
    dateRange = {
      start: asIsoDateTime(rawFilters.dateRange.start, 'filters.dateRange.start'),
      end: asIsoDateTime(rawFilters.dateRange.end, 'filters.dateRange.end'),
    };
    assertValidDateRange(dateRange, 'filters.dateRange');
  }

  let actorId: EventActorId | undefined;
  if (rawFilters.actorId !== undefined) {
    const trimmed = rawFilters.actorId.trim();
    if (trimmed === SYSTEM_ACTOR_ID) {
      actorId = SYSTEM_ACTOR_ID;
    } else {
      actorId = asUserId(trimmed, 'filters.actorId');
    }
  }

  const projectId =
    rawFilters.projectId !== undefined
      ? asProjectId(rawFilters.projectId, 'filters.projectId')
      : undefined;

  return {
    ...(rawFilters.category !== undefined
      ? { category: rawFilters.category as AuditCategory }
      : {}),
    ...(rawFilters.result !== undefined ? { result: rawFilters.result as AuditResult } : {}),
    ...(dateRange !== undefined ? { dateRange } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(actorId !== undefined ? { actorId } : {}),
    ...(rawFilters.resourceType !== undefined
      ? { resourceType: rawFilters.resourceType.trim() }
      : {}),
    ...(rawFilters.eventType !== undefined ? { eventType: rawFilters.eventType.trim() } : {}),
    ...(rawFilters.searchText !== undefined ? { searchText: rawFilters.searchText.trim() } : {}),
  };
}

function buildFiltersSummary(filters: AuditQueryFilters | undefined): string {
  if (!filters) {
    return 'Sem filtros adicionais';
  }
  const parts: string[] = [];
  if (filters.category !== undefined) {
    parts.push(`categoria=${filters.category}`);
  }
  if (filters.result !== undefined) {
    parts.push(`resultado=${filters.result}`);
  }
  if (filters.projectId !== undefined) {
    parts.push(`projeto=${filters.projectId}`);
  }
  if (filters.actorId !== undefined) {
    parts.push(`ator=${filters.actorId}`);
  }
  if (filters.resourceType !== undefined) {
    parts.push(`recurso=${filters.resourceType}`);
  }
  if (filters.eventType !== undefined) {
    parts.push(`evento=${filters.eventType}`);
  }
  if (filters.dateRange !== undefined) {
    parts.push(`periodo=${filters.dateRange.start}..${filters.dateRange.end}`);
  }
  if (filters.searchText !== undefined && filters.searchText.length > 0) {
    parts.push(`texto="${filters.searchText}"`);
  }
  return parts.length > 0 ? parts.join(' | ') : 'Sem filtros adicionais';
}

export class AuditService {
  private readonly deps: AuditServiceDependencies;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: AuditServiceDependencies) {
    this.deps = deps;
    this.now = deps.now ?? defaultNowIso;
    this.nextUuid = deps.generateUuid ?? defaultUuidGenerator;
  }

  private resolveCorrelationId(candidate?: string): CorrelationId {
    if (candidate && isUuid(candidate)) {
      return asCorrelationId(candidate);
    }
    return asCorrelationId(this.nextUuid());
  }

  private async authorizeAuditAccess(
    actorUserId: UserId,
    organizationId: OrganizationId,
    mode: 'VIEW' | 'EXPORT',
    requestedProjectId: ProjectId | undefined,
    now: IsoDateTime,
  ): Promise<{ readonly access: AuthorizedAuditAccess; readonly organizationName: string }> {
    const [orgMeta, profile] = await Promise.all([
      this.deps.context.getOrganizationMetadata(organizationId),
      this.deps.context.getActorProfile(organizationId, actorUserId),
    ]);

    if (!orgMeta) {
      throw new NotFoundError(`Organization "${organizationId}" was not found.`);
    }

    const actor = toAuthorizationActor(actorUserId, profile);
    const exportOrViewAction =
      mode === 'EXPORT' ? PERMISSION_CODES.AUDIT_EXPORT : PERMISSION_CODES.AUDIT_PROJECT_VIEW;

    if (
      !profile ||
      (profile.membershipStatus ?? MEMBERSHIP_STATUSES.ACTIVE) !== MEMBERSHIP_STATUSES.ACTIVE
    ) {
      assertAuthorized({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          ...(requestedProjectId !== undefined ? { projectId: requestedProjectId } : {}),
        },
        context: { now },
      });
    }

    const activeProfile = profile!;
    if (activeProfile.role === ORGANIZATION_ROLES.ADMIN) {
      assertAuthorized({
        actor,
        action:
          mode === 'EXPORT'
            ? PERMISSION_CODES.AUDIT_EXPORT
            : PERMISSION_CODES.AUDIT_ORGANIZATION_VIEW,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          ...(requestedProjectId !== undefined ? { projectId: requestedProjectId } : {}),
        },
        context: { now },
      });

      return {
        organizationName: orgMeta.organizationName,
        access: {
          actor,
          role: activeProfile.role,
          scope: 'ORGANIZATION',
        },
      };
    }

    // MEMBER is always denied by policy engine; MANAGER requires per-project managed scope.
    if (activeProfile.role === ORGANIZATION_ROLES.MEMBER) {
      assertAuthorized({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          ...(requestedProjectId !== undefined ? { projectId: requestedProjectId } : {}),
        },
        context: { now },
      });
    }

    if (requestedProjectId !== undefined) {
      assertAuthorized({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          projectId: requestedProjectId,
        },
        context: { now },
      });

      return {
        organizationName: orgMeta.organizationName,
        access: {
          actor,
          role: activeProfile.role,
          scope: 'PROJECTS',
          authorizedProjectIds: new Set<ProjectId>([requestedProjectId]),
        },
      };
    }

    if (activeProfile.managedProjectIds.length === 0) {
      assertAuthorized({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
        },
        context: { now },
      });
    }

    const authorizedProjectIds = new Set<ProjectId>();
    for (const projectId of activeProfile.managedProjectIds) {
      const decision = evaluateAuthorization({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          projectId,
        },
        context: { now },
      });
      if (decision.allowed) {
        authorizedProjectIds.add(projectId);
      }
    }

    if (authorizedProjectIds.size === 0) {
      assertAuthorized({
        actor,
        action: exportOrViewAction,
        resource: {
          kind: 'AUDIT',
          exists: true,
          organizationId,
          projectId: activeProfile.managedProjectIds[0]!,
        },
        context: { now },
      });
    }

    return {
      organizationName: orgMeta.organizationName,
      access: {
        actor,
        role: activeProfile.role,
        scope: 'PROJECTS',
        authorizedProjectIds,
      },
    };
  }

  private async resolveMetadataMaps(organizationId: OrganizationId): Promise<{
    readonly userDisplayNames: ReadonlyMap<string, string>;
    readonly projectNames: ReadonlyMap<string, string>;
  }> {
    const [users, projects] = await Promise.all([
      this.deps.context.listUsersMetadata(organizationId),
      this.deps.context.listProjectsMetadata(organizationId),
    ]);

    const userDisplayNames = new Map<string, string>();
    userDisplayNames.set(SYSTEM_ACTOR_ID, 'Sistema');
    for (const user of users) {
      userDisplayNames.set(user.userId, user.displayName);
    }

    const projectNames = new Map<string, string>();
    for (const project of projects) {
      projectNames.set(project.projectId, project.name);
    }

    return { userDisplayNames, projectNames };
  }

  private enrichEventView(
    event: AuditEvent,
    role: OrganizationRole,
    userDisplayNames: ReadonlyMap<string, string>,
    projectNames: ReadonlyMap<string, string>,
  ): AuditEventView {
    const sanitized = sanitizeAuditEvent(event, role);
    const actorDisplayName = userDisplayNames.get(sanitized.actorId) ?? sanitized.actorId;
    const projectName =
      sanitized.projectId !== undefined
        ? (projectNames.get(sanitized.projectId) ?? sanitized.projectId)
        : undefined;

    return Object.freeze({
      ...sanitized,
      actorDisplayName,
      ...(projectName !== undefined ? { projectName } : {}),
    });
  }

  async listAuditEvents(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ListAuditEventsInput = {},
  ): Promise<PaginatedResult<AuditEventView>> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(listAuditEventsSchema, input, 'Invalid audit query payload.');
    const filters = normalizeQueryFilters(parsed.filters);
    const pagination: PaginationParams = { page: parsed.page, pageSize: parsed.pageSize };
    assertValidPaginationParams(pagination);

    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);
    const { access } = await this.authorizeAuditAccess(
      validatedActorId,
      validatedOrgId,
      'VIEW',
      filters?.projectId,
      now,
    );

    const [rawPage, metadataMaps] = await Promise.all([
      access.scope === 'ORGANIZATION'
        ? this.deps.auditEvents.listByOrganization(validatedOrgId, pagination, filters)
        : this.deps.auditEvents.listByProjects(
            validatedOrgId,
            [...(access.authorizedProjectIds ?? [])],
            pagination,
            filters,
          ),
      this.resolveMetadataMaps(validatedOrgId),
    ]);

    const items = rawPage.items.map((event) =>
      this.enrichEventView(
        event,
        access.role,
        metadataMaps.userDisplayNames,
        metadataMaps.projectNames,
      ),
    );

    // DN-05: record audit.queried on initial/filtered queries (page 1), with anti-loop guard
    const isQueryingAuditTrailItself =
      filters?.eventType?.toLowerCase() === 'audit.queried' ||
      filters?.resourceType?.toLowerCase() === 'audittrail';
    if (pagination.page === 1 && !isQueryingAuditTrailItself) {
      await this.deps.auditEvents.append({
        id: asAuditEventId(this.nextUuid()),
        organizationId: validatedOrgId,
        actorId: validatedActorId,
        ...(filters?.projectId !== undefined ? { projectId: filters.projectId } : {}),
        occurredAt: now,
        category: AUDIT_CATEGORIES.SYSTEM,
        eventType: 'audit.queried',
        resourceType: 'AuditTrail',
        resourceId: filters?.projectId ?? validatedOrgId,
        after: {
          scope: access.scope,
          page: pagination.page,
          pageSize: pagination.pageSize,
          returnedCount: items.length,
          ...(filters?.category !== undefined ? { category: filters.category } : {}),
          ...(filters?.result !== undefined ? { result: filters.result } : {}),
          ...(filters?.projectId !== undefined ? { projectId: filters.projectId } : {}),
        },
        result: AUDIT_RESULTS.SUCCESS,
        correlationId,
      });
    }

    return Object.freeze({
      items: Object.freeze(items),
      total: rawPage.total,
      page: rawPage.page,
      pageSize: rawPage.pageSize,
      totalPages: rawPage.totalPages,
    });
  }

  async getAuditEventDetail(
    actorUserId: UserId,
    organizationId: OrganizationId,
    auditEventId: AuditEventId,
  ): Promise<AuditEventDetailView> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const validatedEventId = asAuditEventId(auditEventId, 'auditEventId');
    const now = this.now();

    const { access, organizationName } = await this.authorizeAuditAccess(
      validatedActorId,
      validatedOrgId,
      'VIEW',
      undefined,
      now,
    );

    const [event, metadataMaps] = await Promise.all([
      this.deps.auditEvents.findById(validatedOrgId, validatedEventId),
      this.resolveMetadataMaps(validatedOrgId),
    ]);

    if (!event) {
      throw new NotFoundError(`AuditEvent "${validatedEventId}" was not found.`, {
        details: { organizationId: validatedOrgId, auditEventId: validatedEventId },
      });
    }

    if (access.scope === 'PROJECTS') {
      if (
        event.projectId === undefined ||
        !(access.authorizedProjectIds?.has(event.projectId) ?? false)
      ) {
        assertAuthorized({
          actor: access.actor,
          action: PERMISSION_CODES.AUDIT_PROJECT_VIEW,
          resource: {
            kind: 'AUDIT',
            id: asEntityId(validatedEventId),
            exists: true,
            organizationId: validatedOrgId,
            ...(event.projectId !== undefined ? { projectId: event.projectId } : {}),
          },
          context: { now },
        });
      }
    }

    const view = this.enrichEventView(
      event,
      access.role,
      metadataMaps.userDisplayNames,
      metadataMaps.projectNames,
    );

    return Object.freeze({
      ...view,
      organizationName,
    });
  }

  async exportAuditEvents(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: ExportAuditEventsInput,
  ): Promise<AuditExportResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(exportAuditEventsSchema, input, 'Invalid audit export payload.');
    const filters = normalizeQueryFilters(parsed.filters);
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const { access, organizationName } = await this.authorizeAuditAccess(
      validatedActorId,
      validatedOrgId,
      'EXPORT',
      filters?.projectId,
      now,
    );

    const exportScope: AuditExportScope =
      access.scope === 'PROJECTS' ? { projectIds: [...(access.authorizedProjectIds ?? [])] } : {};

    const [events, metadataMaps] = await Promise.all([
      this.deps.auditEvents.listAllForExport(validatedOrgId, exportScope, filters, parsed.maxRows),
      this.resolveMetadataMaps(validatedOrgId),
    ]);

    const rows: AuditExportRow[] = events.map((event) => {
      const sanitized = sanitizeAuditEvent(event, access.role);
      const actorDisplayName =
        metadataMaps.userDisplayNames.get(sanitized.actorId) ?? sanitized.actorId;
      const projectName =
        sanitized.projectId !== undefined
          ? (metadataMaps.projectNames.get(sanitized.projectId) ?? sanitized.projectId)
          : '';

      return Object.freeze({
        id: sanitized.id,
        occurredAt: sanitized.occurredAt,
        category: sanitized.category,
        eventType: sanitized.eventType,
        result: sanitized.result,
        actorId: sanitized.actorId,
        actorDisplayName,
        projectId: sanitized.projectId ?? '',
        projectName,
        resourceType: sanitized.resourceType,
        resourceId: sanitized.resourceId,
        justification: sanitized.justification ?? '',
        correlationId: sanitized.correlationId,
        ...(sanitized.before !== undefined ? { before: sanitized.before } : {}),
        ...(sanitized.after !== undefined ? { after: sanitized.after } : {}),
      });
    });

    const payload: AuditExportPayload = Object.freeze({
      organizationId: validatedOrgId,
      organizationName,
      exportedAt: now,
      scope: access.scope,
      totalCount: rows.length,
      filtersSummary: buildFiltersSummary(filters),
      events: Object.freeze(rows),
    });

    let bytes: Uint8Array;
    switch (parsed.format) {
      case AUDIT_EXPORT_FORMATS.JSON:
        bytes = exportAuditEventsToJson(payload);
        break;
      case AUDIT_EXPORT_FORMATS.CSV:
        bytes = exportAuditEventsToCsv(payload);
        break;
      case AUDIT_EXPORT_FORMATS.PDF:
        bytes = exportAuditEventsToPdf(payload);
        break;
    }

    await this.deps.auditEvents.append({
      id: asAuditEventId(this.nextUuid()),
      organizationId: validatedOrgId,
      actorId: validatedActorId,
      ...(filters?.projectId !== undefined ? { projectId: filters.projectId } : {}),
      occurredAt: now,
      category: AUDIT_CATEGORIES.EXPORT,
      eventType: 'audit.exported',
      resourceType: 'AuditTrail',
      resourceId: filters?.projectId ?? validatedOrgId,
      after: {
        format: parsed.format,
        scope: access.scope,
        rowCount: rows.length,
        ...(filters?.projectId !== undefined ? { projectId: filters.projectId } : {}),
      },
      result: AUDIT_RESULTS.SUCCESS,
      correlationId,
    });

    const meta = AUDIT_EXPORT_META[parsed.format];
    const dateStamp = now.slice(0, 10);
    const fileName = `audit-trail-${dateStamp}.${meta.extension}`;

    return Object.freeze({
      format: parsed.format,
      mimeType: meta.mimeType,
      fileName,
      bytes,
      rowCount: rows.length,
      exportedAt: now,
    });
  }
}
