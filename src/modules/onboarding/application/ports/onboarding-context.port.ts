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
 * Anti-corruption context port for Onboarding progress (ADR-0016 DN-01 & DN-05).
 *
 * `onboarding` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Actor membership/role context and organization metadata arrive through this port,
 * implemented in `src/app/composition/onboarding-ports-adapter.ts` (F12-T02).
 */

export interface OnboardingActorProfileSnapshot {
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

export interface OnboardingOrganizationSnapshot {
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly slug: string;
  readonly isDemoOrganization: boolean;
}

export interface OnboardingContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<OnboardingActorProfileSnapshot | null>;
  getOrganizationMetadata(
    organizationId: OrganizationId,
  ): Promise<OnboardingOrganizationSnapshot | null>;
}
