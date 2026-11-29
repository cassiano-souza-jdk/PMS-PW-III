import type { ExplicitDenyRule, PermissionGrant } from '@/modules/authorization';
import type {
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  ProjectId,
  TeamId,
  UserId,
} from '@/shared/kernel';

/**
 * Anti-corruption context port for Audit (ADR-0015 §2 & §4, DN-05).
 *
 * `audit` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Actor authorization profile (managed projects, grants, explicit denies) and human-readable
 * labels for organizations, projects and users arrive through this port, implemented in
 * `src/app/composition/audit-ports-adapter.ts` (F11-T02).
 */

export interface AuditActorProfileSnapshot {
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

export interface AuditOrganizationSnapshot {
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly isDemoOrganization: boolean;
}

export interface AuditProjectSnapshot {
  readonly projectId: ProjectId;
  readonly name: string;
  readonly status: string;
}

export interface AuditUserSnapshot {
  readonly userId: UserId;
  readonly displayName: string;
  readonly email: string;
}

export interface AuditContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<AuditActorProfileSnapshot | null>;
  getOrganizationMetadata(
    organizationId: OrganizationId,
  ): Promise<AuditOrganizationSnapshot | null>;
  listProjectsMetadata(organizationId: OrganizationId): Promise<readonly AuditProjectSnapshot[]>;
  listUsersMetadata(organizationId: OrganizationId): Promise<readonly AuditUserSnapshot[]>;
}
