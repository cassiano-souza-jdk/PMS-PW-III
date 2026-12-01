import { z } from 'zod';
import {
  PERMISSION_CODES,
  assertAuthorized,
  evaluateAuthorization,
  type AuthorizationActor,
  type AuthorizationResource,
  type AuthorizationResourceKind,
} from '@/modules/authorization';
import { ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  TRANSACTION_RESOURCES,
  asAuditEventId,
  asCorrelationId,
  asEntityId,
  asEventId,
  asIsoDateTime,
  asOrganizationId,
  asProjectId,
  asTaskId,
  asUserId,
  asUuid,
  createDomainEvent,
  isUuid,
  type CorrelationId,
  type DomainEventPublisherPort,
  type IsoDateTime,
  type OrganizationId,
  type ProjectId,
  type TransactionPort,
  type UserId,
} from '@/shared/kernel';
import { createLogger, type Logger } from '@/shared/logging';
import {
  TRASH_ENTITY_TYPES,
  TRASH_ENTITY_TYPE_LIST,
  assertCanPurgeTrashItem,
  assertCanRestoreTrashItem,
  filterAndSortTrashItems,
  isTrashEntityType,
  type TrashEntityType,
  type TrashItemSummary,
  type TrashListFilters,
} from '../../domain/trash';
import type {
  TrashActorProfileSnapshot,
  TrashAuditCategory,
  TrashContextPort,
  TrashItemCandidateSnapshot,
} from '../ports/trash-context.port';

export interface RestoreTrashItemInput {
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface PurgeTrashItemInput {
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly confirmedExplicitly?: boolean;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface RestoreTrashItemResult {
  readonly restored: true;
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly organizationId: OrganizationId;
  readonly projectId?: ProjectId;
  readonly columnId?: string;
  readonly restoredAt: IsoDateTime;
}

export interface PurgeTrashItemResult {
  readonly purged: true;
  readonly entityType: TrashEntityType;
  readonly entityId: string;
  readonly organizationId: OrganizationId;
  readonly purgedAt: IsoDateTime;
}

export interface TrashServiceDependencies {
  readonly context: TrashContextPort;
  readonly transactionPort: TransactionPort;
  readonly eventBus: DomainEventPublisherPort;
  readonly logger?: Logger;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

const trashEntityTypeSchema = z.enum([
  TRASH_ENTITY_TYPES.PROJECT,
  TRASH_ENTITY_TYPES.TEAM,
  TRASH_ENTITY_TYPES.TASK,
  TRASH_ENTITY_TYPES.TASK_COMMENT,
  TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY,
  TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON,
]);

const listTrashFiltersSchema = z
  .object({
    entityTypes: z.array(trashEntityTypeSchema).optional(),
    projectId: z.string().uuid().optional(),
    searchText: z.string().max(160).optional(),
  })
  .strict();

const restoreTrashInputSchema = z
  .object({
    entityType: trashEntityTypeSchema,
    entityId: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

const purgeTrashInputSchema = z
  .object({
    entityType: trashEntityTypeSchema,
    entityId: z.string().uuid(),
    confirmedExplicitly: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
    correlationId: z.string().uuid().optional(),
  })
  .strict();

function defaultNow(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultGenerateUuid(): string {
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

function toAuthorizationActor(
  actorUserId: UserId,
  profile: TrashActorProfileSnapshot | null,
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

function mapEntityTypeToResourceKind(entityType: TrashEntityType): AuthorizationResourceKind {
  switch (entityType) {
    case TRASH_ENTITY_TYPES.PROJECT:
      return 'PROJECT';
    case TRASH_ENTITY_TYPES.TEAM:
      return 'TEAM';
    case TRASH_ENTITY_TYPES.TASK:
      return 'TASK';
    default:
      return 'TRASH';
  }
}

function mapEntityTypeToAuditCategory(entityType: TrashEntityType): TrashAuditCategory {
  switch (entityType) {
    case TRASH_ENTITY_TYPES.PROJECT:
      return 'PROJECT';
    case TRASH_ENTITY_TYPES.TASK:
    case TRASH_ENTITY_TYPES.TASK_COMMENT:
      return 'TASK';
    case TRASH_ENTITY_TYPES.FEEDBACK_CATEGORY:
    case TRASH_ENTITY_TYPES.FEEDBACK_CONTEST_REASON:
      return 'FEEDBACK';
    case TRASH_ENTITY_TYPES.TEAM:
      return 'ORGANIZATION';
  }
}

function buildTrashAuthorizationResource(
  organizationId: OrganizationId,
  entityType: TrashEntityType,
  entityId: string,
  candidate: TrashItemCandidateSnapshot | null,
  confirmedExplicitly?: boolean,
): AuthorizationResource {
  if (!candidate) {
    return {
      kind: mapEntityTypeToResourceKind(entityType),
      id: asEntityId(entityId),
      exists: false,
      organizationId,
      ...(confirmedExplicitly !== undefined ? { confirmedExplicitly } : {}),
    };
  }

  return {
    kind: mapEntityTypeToResourceKind(entityType),
    id: asEntityId(candidate.entityId),
    exists: true,
    organizationId: candidate.organizationId,
    ...(candidate.projectId !== undefined ? { projectId: candidate.projectId } : {}),
    ...(candidate.teamId !== undefined ? { teamId: candidate.teamId } : {}),
    ...(candidate.taskId !== undefined ? { taskId: candidate.taskId } : {}),
    ...(candidate.createdByUserId !== undefined ? { createdBy: candidate.createdByUserId } : {}),
    ...(candidate.ownerUserId !== undefined ? { ownerUserId: candidate.ownerUserId } : {}),
    ...(candidate.assigneeId !== undefined ? { assigneeId: candidate.assigneeId } : {}),
    ...(candidate.participantIds !== undefined ? { participantIds: candidate.participantIds } : {}),
    deletedAt: candidate.deletedAt,
    ...(confirmedExplicitly !== undefined ? { confirmedExplicitly } : {}),
  };
}

function toTrashItemSummary(candidate: TrashItemCandidateSnapshot): TrashItemSummary {
  return Object.freeze({
    entityType: candidate.entityType,
    entityId: candidate.entityId,
    organizationId: candidate.organizationId,
    title: candidate.title,
    ...(candidate.subtitle !== undefined ? { subtitle: candidate.subtitle } : {}),
    ...(candidate.projectId !== undefined ? { projectId: candidate.projectId } : {}),
    ...(candidate.teamId !== undefined ? { teamId: candidate.teamId } : {}),
    ...(candidate.taskId !== undefined ? { taskId: candidate.taskId } : {}),
    ...(candidate.ownerUserId !== undefined ? { ownerUserId: candidate.ownerUserId } : {}),
    ...(candidate.createdByUserId !== undefined
      ? { createdByUserId: candidate.createdByUserId }
      : {}),
    deletedAt: candidate.deletedAt,
    ...(candidate.deletedBy !== undefined ? { deletedBy: candidate.deletedBy } : {}),
    ...(candidate.deletionReason !== undefined ? { deletionReason: candidate.deletionReason } : {}),
    ...(candidate.parentExists !== undefined ? { parentExists: candidate.parentExists } : {}),
    ...(candidate.parentDeleted !== undefined ? { parentDeleted: candidate.parentDeleted } : {}),
    ...(candidate.parentArchived !== undefined ? { parentArchived: candidate.parentArchived } : {}),
    ...(candidate.activeDependentCount !== undefined
      ? { activeDependentCount: candidate.activeDependentCount }
      : {}),
    ...(candidate.historicalReferenceCount !== undefined
      ? { historicalReferenceCount: candidate.historicalReferenceCount }
      : {}),
  });
}

export class TrashService {
  private readonly deps: TrashServiceDependencies;
  private readonly logger: Logger;
  private readonly now: () => IsoDateTime;
  private readonly nextUuid: () => string;

  constructor(deps: TrashServiceDependencies) {
    this.deps = deps;
    this.logger = deps.logger ?? createLogger();
    this.now = deps.now ?? defaultNow;
    this.nextUuid = deps.generateUuid ?? defaultGenerateUuid;
  }

  private resolveCorrelationId(candidate?: string): CorrelationId {
    if (candidate !== undefined && isUuid(candidate)) {
      return asCorrelationId(candidate);
    }
    return asCorrelationId(this.nextUuid());
  }

  async listTrashItems(
    actorUserId: UserId,
    organizationId: OrganizationId,
    filters: TrashListFilters = {},
  ): Promise<readonly TrashItemSummary[]> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsedFilters = parseWithZod(
      listTrashFiltersSchema,
      filters,
      'Invalid trash list filter parameters.',
    );
    const now = this.now();

    const [profile, orgExists, policyConfig] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.organizationExists(validatedOrgId),
      this.deps.context.getPolicyConfig(validatedOrgId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);

    // Ensure actor is an active member of the target organization (Step 1-4 fail-closed check).
    assertAuthorized({
      actor,
      action: PERMISSION_CODES.SEARCH_EXECUTE,
      resource: {
        kind: 'TRASH',
        exists: orgExists,
        organizationId: validatedOrgId,
      },
      context: { now, policyConfig },
    });

    const candidates = await this.deps.context.listDeletedItems(validatedOrgId);

    const visibleItems: TrashItemSummary[] = [];
    for (const candidate of candidates) {
      const decision = evaluateAuthorization({
        actor,
        action: PERMISSION_CODES.TRASH_VIEW,
        resource: buildTrashAuthorizationResource(
          validatedOrgId,
          candidate.entityType,
          candidate.entityId,
          candidate,
        ),
        context: { now, policyConfig },
      });

      if (decision.allowed) {
        visibleItems.push(toTrashItemSummary(candidate));
      }
    }

    const normalizedFilters: TrashListFilters = {
      ...(parsedFilters.entityTypes !== undefined
        ? { entityTypes: parsedFilters.entityTypes }
        : {}),
      ...(parsedFilters.projectId !== undefined
        ? { projectId: asProjectId(parsedFilters.projectId, 'projectId') }
        : {}),
      ...(parsedFilters.searchText !== undefined ? { searchText: parsedFilters.searchText } : {}),
    };

    return filterAndSortTrashItems(visibleItems, normalizedFilters);
  }

  async restoreTrashItem(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: RestoreTrashItemInput,
  ): Promise<RestoreTrashItemResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(restoreTrashInputSchema, input, 'Invalid trash restore payload.');
    const entityId = asUuid(parsed.entityId, 'entityId');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const [profile, orgExists, policyConfig, candidate, preconditions] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.organizationExists(validatedOrgId),
      this.deps.context.getPolicyConfig(validatedOrgId),
      this.deps.context.findDeletedItem(validatedOrgId, parsed.entityType, entityId),
      this.deps.context.checkRestorePreconditions(validatedOrgId, parsed.entityType, entityId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.TRASH_RESTORE,
      resource: buildTrashAuthorizationResource(
        validatedOrgId,
        parsed.entityType,
        entityId,
        orgExists && preconditions.exists ? candidate : null,
      ),
      context: { now, policyConfig },
    });

    assertCanRestoreTrashItem(preconditions);

    if (parsed.entityType === TRASH_ENTITY_TYPES.TASK) {
      const taskRestore = await this.deps.context.restoreTask({
        actorUserId: validatedActorId,
        organizationId: validatedOrgId,
        taskId: asTaskId(entityId, 'entityId'),
        ...(parsed.reason !== undefined ? { reason: parsed.reason } : {}),
        correlationId,
      });

      return Object.freeze({
        restored: true,
        entityType: parsed.entityType,
        entityId: taskRestore.entityId,
        organizationId: validatedOrgId,
        projectId: taskRestore.projectId,
        columnId: taskRestore.columnId,
        restoredAt: now,
      });
    }

    const restoreResources = this.deps.context.getRestoreTransactionResources(parsed.entityType);
    const nonTaskEntityType = parsed.entityType as Exclude<TrashEntityType, 'TASK'>;

    await this.deps.transactionPort.run(
      [...restoreResources, TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.context.restoreNonTaskEntity(
          validatedOrgId,
          nonTaskEntityType,
          entityId,
          now,
        );

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          ...(candidate?.projectId !== undefined ? { projectId: candidate.projectId } : {}),
          occurredAt: now,
          category: mapEntityTypeToAuditCategory(parsed.entityType),
          eventType: 'trash.item.restored',
          resourceType: parsed.entityType,
          resourceId: entityId,
          before: { deletedAt: candidate?.deletedAt ?? null },
          after: { deletedAt: null },
          ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'trash.item.restored',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: parsed.entityType,
            aggregateId: entityId,
            payload: {
              entityType: parsed.entityType,
              entityId,
              ...(candidate?.projectId !== undefined ? { projectId: candidate.projectId } : {}),
            },
          }),
        );
      },
    );

    this.logger.info('trash.item.restored', {
      organizationId: validatedOrgId,
      entityType: parsed.entityType,
      entityId,
    });

    return Object.freeze({
      restored: true,
      entityType: parsed.entityType,
      entityId,
      organizationId: validatedOrgId,
      ...(candidate?.projectId !== undefined ? { projectId: candidate.projectId } : {}),
      restoredAt: now,
    });
  }

  async purgeTrashItem(
    actorUserId: UserId,
    organizationId: OrganizationId,
    input: PurgeTrashItemInput,
  ): Promise<PurgeTrashItemResult> {
    const validatedActorId = asUserId(actorUserId, 'actorUserId');
    const validatedOrgId = asOrganizationId(organizationId, 'organizationId');
    const parsed = parseWithZod(purgeTrashInputSchema, input, 'Invalid trash purge payload.');
    const entityId = asUuid(parsed.entityId, 'entityId');
    const now = this.now();
    const correlationId = this.resolveCorrelationId(parsed.correlationId);

    const [profile, orgExists, policyConfig, candidate, preconditions] = await Promise.all([
      this.deps.context.getActorProfile(validatedOrgId, validatedActorId),
      this.deps.context.organizationExists(validatedOrgId),
      this.deps.context.getPolicyConfig(validatedOrgId),
      this.deps.context.findDeletedItem(validatedOrgId, parsed.entityType, entityId),
      this.deps.context.checkPurgePreconditions(validatedOrgId, parsed.entityType, entityId),
    ]);

    const actor = toAuthorizationActor(validatedActorId, profile);

    assertAuthorized({
      actor,
      action: PERMISSION_CODES.TRASH_DELETE_PERMANENTLY,
      resource: buildTrashAuthorizationResource(
        validatedOrgId,
        parsed.entityType,
        entityId,
        orgExists && preconditions.exists ? candidate : null,
        parsed.confirmedExplicitly === true,
      ),
      context: { now, policyConfig },
    });

    assertCanPurgeTrashItem(preconditions);

    const purgeResources = this.deps.context.getPurgeTransactionResources(parsed.entityType);

    await this.deps.transactionPort.run(
      [...purgeResources, TRANSACTION_RESOURCES.AUDIT_EVENTS],
      async () => {
        await this.deps.context.purgeEntity(validatedOrgId, parsed.entityType, entityId);

        await this.deps.context.appendAuditEvent({
          organizationId: validatedOrgId,
          actorId: validatedActorId,
          ...(candidate?.projectId !== undefined ? { projectId: candidate.projectId } : {}),
          occurredAt: now,
          category: mapEntityTypeToAuditCategory(parsed.entityType),
          eventType: 'trash.item.purged',
          resourceType: parsed.entityType,
          resourceId: entityId,
          before: {
            deletedAt: candidate?.deletedAt ?? null,
            title: candidate?.title ?? '',
          },
          after: { purged: true },
          ...(parsed.reason !== undefined ? { justification: parsed.reason } : {}),
          result: 'SUCCESS',
          correlationId,
        });

        await this.deps.eventBus.publish(
          createDomainEvent({
            eventId: asEventId(this.nextUuid()),
            eventType: 'trash.item.purged',
            occurredAt: now,
            organizationId: validatedOrgId,
            actorId: validatedActorId,
            correlationId,
            aggregateType: parsed.entityType,
            aggregateId: entityId,
            payload: {
              entityType: parsed.entityType,
              entityId,
            },
          }),
        );
      },
    );

    this.logger.info('trash.item.purged', {
      organizationId: validatedOrgId,
      entityType: parsed.entityType,
      entityId,
    });

    return Object.freeze({
      purged: true,
      entityType: parsed.entityType,
      entityId,
      organizationId: validatedOrgId,
      purgedAt: now,
    });
  }
}

export { TRASH_ENTITY_TYPE_LIST, isTrashEntityType, asAuditEventId };
