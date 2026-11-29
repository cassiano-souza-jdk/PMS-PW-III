import type { ExplicitDenyRule, PermissionGrant } from '@/modules/authorization';
import type {
  FeedbackId,
  ImpedimentId,
  IsoDateTime,
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  Priority,
  ProjectId,
  SubtaskId,
  TaskId,
  TeamId,
  UserId,
} from '@/shared/kernel';

/**
 * Anti-corruption context port for Global Search (ADR-0015 §2 & §4, DN-01 & DN-06).
 *
 * `search` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * All searchable candidates and actor authorization context are delivered as read-only snapshots
 * through this port, implemented in `src/app/composition/search-ports-adapter.ts` (F11-T02).
 *
 * Strictly excludes `FeedbackInternalNote` and attachments linked via `internalNoteId`.
 */

export interface SearchActorProfileSnapshot {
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

export interface SearchProjectSnapshot {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly description?: string;
  readonly status: string;
  readonly teamId?: TeamId;
  readonly ownerUserId?: UserId;
  readonly archivedAt?: IsoDateTime;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchTeamSnapshot {
  readonly teamId: TeamId;
  readonly name: string;
  readonly description?: string;
  readonly status: string;
  readonly archivedAt?: IsoDateTime;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchTaskSnapshot {
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly description?: string;
  readonly status: string;
  readonly priority: Priority;
  readonly createdByUserId?: UserId;
  readonly assigneeId?: UserId;
  readonly participantIds: readonly UserId[];
  readonly projectArchivedAt?: IsoDateTime;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchSubtaskSnapshot {
  readonly subtaskId: SubtaskId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly taskTitle: string;
  readonly title: string;
  readonly status: string;
  readonly assigneeId?: UserId;
  readonly taskCreatedByUserId?: UserId;
  readonly taskAssigneeId?: UserId;
  readonly taskParticipantIds: readonly UserId[];
  readonly taskDeletedAt?: IsoDateTime;
  readonly projectArchivedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchImpedimentSnapshot {
  readonly impedimentId: ImpedimentId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly taskTitle: string;
  readonly title: string;
  readonly description?: string;
  readonly category: string;
  readonly severity: string;
  readonly status: string;
  readonly openedByUserId: UserId;
  readonly taskCreatedByUserId?: UserId;
  readonly taskAssigneeId?: UserId;
  readonly taskParticipantIds: readonly UserId[];
  readonly taskDeletedAt?: IsoDateTime;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchFeedbackSnapshot {
  readonly feedbackId: FeedbackId;
  readonly title: string;
  readonly description: string;
  readonly moduleKey?: string;
  readonly status: string;
  readonly priority: Priority;
  readonly authorUserId: UserId;
  readonly assigneeUserId?: UserId;
  readonly projectId?: ProjectId;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchTagSnapshot {
  readonly tagId: string;
  readonly name: string;
  readonly color?: string;
  readonly linkedProjectIds: readonly ProjectId[];
  readonly updatedAt: IsoDateTime;
}

export interface SearchUserSnapshot {
  readonly userId: UserId;
  readonly displayName: string;
  readonly email: string;
  readonly role: OrganizationRole;
  readonly membershipStatus: MembershipStatus;
  readonly teamIds: readonly TeamId[];
  readonly projectIds: readonly ProjectId[];
  readonly updatedAt: IsoDateTime;
}

export interface SearchTaskCommentSnapshot {
  readonly commentId: string;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  readonly taskTitle: string;
  readonly authorUserId: UserId;
  readonly content: string;
  readonly taskCreatedByUserId?: UserId;
  readonly taskAssigneeId?: UserId;
  readonly taskParticipantIds: readonly UserId[];
  readonly taskDeletedAt?: IsoDateTime;
  readonly deletedAt?: IsoDateTime;
  readonly updatedAt: IsoDateTime;
}

export interface SearchFeedbackMessageSnapshot {
  readonly messageId: string;
  readonly feedbackId: FeedbackId;
  readonly feedbackTitle: string;
  readonly authorUserId: UserId;
  readonly feedbackAuthorUserId: UserId;
  readonly feedbackAssigneeUserId?: UserId;
  readonly content: string;
  readonly feedbackDeletedAt?: IsoDateTime;
  readonly createdAt: IsoDateTime;
}

export interface SearchContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<SearchActorProfileSnapshot | null>;
  listProjects(organizationId: OrganizationId): Promise<readonly SearchProjectSnapshot[]>;
  listTeams(organizationId: OrganizationId): Promise<readonly SearchTeamSnapshot[]>;
  listTasks(organizationId: OrganizationId): Promise<readonly SearchTaskSnapshot[]>;
  listSubtasks(organizationId: OrganizationId): Promise<readonly SearchSubtaskSnapshot[]>;
  listImpediments(organizationId: OrganizationId): Promise<readonly SearchImpedimentSnapshot[]>;
  listFeedbacks(organizationId: OrganizationId): Promise<readonly SearchFeedbackSnapshot[]>;
  listTags(organizationId: OrganizationId): Promise<readonly SearchTagSnapshot[]>;
  listUsers(organizationId: OrganizationId): Promise<readonly SearchUserSnapshot[]>;
  listTaskComments(organizationId: OrganizationId): Promise<readonly SearchTaskCommentSnapshot[]>;
  listFeedbackMessages(
    organizationId: OrganizationId,
  ): Promise<readonly SearchFeedbackMessageSnapshot[]>;
}
