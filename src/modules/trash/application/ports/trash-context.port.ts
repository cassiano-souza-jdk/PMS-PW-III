import type {
  AuthorizationPolicyConfig,
  ExplicitDenyRule,
  PermissionGrant,
} from '@/modules/authorization';
import type {
  CorrelationId,
  EventActorId,
  IsoDateTime,
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  ProjectId,
  TaskId,
  TeamId,
  TransactionResource,
  UserId,
} from '@/shared/kernel';
import type {
  TrashEntityType,
  TrashItemSummary,
  TrashPurgePreconditionInput,
  TrashRestorePreconditionInput,
} from '../../domain/trash';

/**
 * Anti-corruption context port for Trash management (ADR-0016 DN-01 & DN-02).
 *
 * `trash` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Soft-deleted item snapshots, parent/dependent integrity checks, non-task entity mutations,
 * TaskService.restoreTask delegation (preserving Kanban column/WIP rules), and scoped physical
 * deletions arrive through this port, implemented in `src/app/composition/trash-ports-adapter.ts` (F12-T02).
 */

export interface TrashActorProfileSnapshot {
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly membershipStatus?: MembershipStatus;
  readonly managedProjectIds: readonly ProjectId[];
  readonly participatedProjectIds: readonly ProjectId[];
  readonly managedTeamIds: readonly TeamId[];
  readonly memberTeamIds: readonly TeamId[];
  readonly grants: readonly PermissionGrant[];
  readonly explicitDenies: readonly ExplicitDenyRule[];
}

export interface TrashItemCandidateSnapshot extends TrashItemSummary {
  readonly assigneeId?: UserId;
  readonly participantIds?: readonly UserId[];
  readonly parentLabel?: string;
  readonly dependentSummary?: string;
}

export interface TrashRestorePreconditionSnapshot extends TrashRestorePreconditionInput {
  readonly exists: boolean;
}

export interface TrashPurgePreconditionSnapshot extends TrashPurgePreconditionInput {
  readonly exists: boolean;
}

export interface TrashTaskRestoreInput {
  readonly actorUserId: UserId;
  readonly organizationId: OrganizationId;
  readonly taskId: TaskId;
  readonly reason?: string;
  readonly correlationId?: CorrelationId;
}

export interface TrashTaskRestoreResult {
  readonly entityId: TaskId;
  readonly projectId: ProjectId;
  readonly columnId: string;
}

export type TrashAuditCategory = 'PROJECT' | 'TASK' | 'FEEDBACK' | 'ORGANIZATION';
export type TrashAuditResult = 'SUCCESS' | 'DENIED' | 'FAILURE';

export interface TrashAuditEntry {
  readonly organizationId: OrganizationId;
  readonly actorId: EventActorId;
  readonly projectId?: ProjectId;
  readonly occurredAt: IsoDateTime;
  readonly category: TrashAuditCategory;
  readonly eventType: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly result: TrashAuditResult;
  readonly justification?: string;
  readonly correlationId: CorrelationId;
}

export interface TrashContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<TrashActorProfileSnapshot | null>;
  organizationExists(organizationId: OrganizationId): Promise<boolean>;
  getPolicyConfig(organizationId: OrganizationId): Promise<AuthorizationPolicyConfig>;
  listDeletedItems(organizationId: OrganizationId): Promise<readonly TrashItemCandidateSnapshot[]>;
  findDeletedItem(
    organizationId: OrganizationId,
    entityType: TrashEntityType,
    entityId: string,
  ): Promise<TrashItemCandidateSnapshot | null>;
  checkRestorePreconditions(
    organizationId: OrganizationId,
    entityType: TrashEntityType,
    entityId: string,
  ): Promise<TrashRestorePreconditionSnapshot>;
  checkPurgePreconditions(
    organizationId: OrganizationId,
    entityType: TrashEntityType,
    entityId: string,
  ): Promise<TrashPurgePreconditionSnapshot>;
  getRestoreTransactionResources(entityType: TrashEntityType): readonly TransactionResource[];
  getPurgeTransactionResources(entityType: TrashEntityType): readonly TransactionResource[];
  restoreNonTaskEntity(
    organizationId: OrganizationId,
    entityType: Exclude<TrashEntityType, 'TASK'>,
    entityId: string,
    now: IsoDateTime,
  ): Promise<void>;
  /**
   * Delegates Task restoration to the canonical Task/Kanban restoration workflow
   * without duplicating column relocation or WIP limit rules (ADR-0016 DN-02).
   */
  restoreTask(input: TrashTaskRestoreInput): Promise<TrashTaskRestoreResult>;
  purgeEntity(
    organizationId: OrganizationId,
    entityType: TrashEntityType,
    entityId: string,
  ): Promise<void>;
  appendAuditEvent(entry: TrashAuditEntry): Promise<void>;
}
