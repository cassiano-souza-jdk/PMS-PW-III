import type { ExplicitDenyRule, PermissionCode, PermissionGrant } from '@/modules/authorization';
import type {
  DomainEventEnvelope,
  FeedbackId,
  IsoDateTime,
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  ProjectId,
  SubtaskId,
  TaskId,
  TeamId,
  UserId,
} from '@/shared/kernel';

/**
 * Anti-corruption context port for Notifications (ADR-0015 §2 & §4, DN-02 & DN-04).
 *
 * `notifications` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Recipient resolution for domain events, actor authorization context and target resource
 * revalidation metadata arrive through this port, implemented in
 * `src/app/composition/notifications-ports-adapter.ts` (F11-T02).
 */

export interface NotificationActorProfileSnapshot {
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

export interface NotificationOrganizationMemberSnapshot {
  readonly userId: UserId;
  readonly displayName: string;
  readonly role: OrganizationRole;
  readonly membershipStatus: MembershipStatus;
}

export interface NotificationEventResolutionSnapshot {
  readonly organizationId: OrganizationId;
  readonly recipientUserIds: readonly UserId[];
  readonly targetResourceType?: string;
  readonly targetResourceId?: string;
  readonly projectId?: ProjectId;
  readonly summaryMetadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface NotificationTargetResourceSnapshot {
  readonly exists: boolean;
  readonly organizationId?: OrganizationId;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly requiredPermission: PermissionCode;
  readonly additionalRequiredPermissions?: readonly PermissionCode[];
  readonly projectId?: ProjectId;
  readonly teamId?: TeamId;
  readonly taskId?: TaskId;
  readonly subtaskId?: SubtaskId;
  readonly feedbackId?: FeedbackId;
  readonly createdBy?: UserId;
  readonly ownerUserId?: UserId;
  readonly assigneeId?: UserId;
  readonly participantIds?: readonly UserId[];
  readonly deletedAt?: IsoDateTime;
  readonly archivedAt?: IsoDateTime;
  readonly targetRoute: string;
}

export interface NotificationContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<NotificationActorProfileSnapshot | null>;
  listActiveMembers(
    organizationId: OrganizationId,
  ): Promise<readonly NotificationOrganizationMemberSnapshot[]>;
  resolveEventContext(
    event: DomainEventEnvelope,
  ): Promise<NotificationEventResolutionSnapshot | null>;
  resolveTargetResource(
    organizationId: OrganizationId,
    resourceType: string,
    resourceId: string,
  ): Promise<NotificationTargetResourceSnapshot | null>;
}
