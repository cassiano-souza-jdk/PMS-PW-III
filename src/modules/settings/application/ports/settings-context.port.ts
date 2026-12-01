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
 * Anti-corruption context port for unified Organization Settings (ADR-0016 DN-01 & DN-04).
 *
 * `settings` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Actor authorization profile and organization metadata arrive through this port,
 * implemented in `src/app/composition/settings-ports-adapter.ts` (F12-T02).
 */

export interface SettingsActorProfileSnapshot {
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

export interface SettingsOrganizationSnapshot {
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly slug: string;
  readonly isDemoOrganization: boolean;
}

export interface SettingsContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<SettingsActorProfileSnapshot | null>;
  getOrganizationMetadata(
    organizationId: OrganizationId,
  ): Promise<SettingsOrganizationSnapshot | null>;
}
