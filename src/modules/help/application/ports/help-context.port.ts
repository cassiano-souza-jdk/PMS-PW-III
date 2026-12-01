import type { MembershipStatus, OrganizationId, OrganizationRole, UserId } from '@/shared/kernel';

export interface HelpActorProfileSnapshot {
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly membershipStatus?: MembershipStatus;
}

/**
 * Anti-corruption context port for local Help Center access verification (ADR-0016 DN-01 & DN-05).
 */
export interface HelpContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<HelpActorProfileSnapshot | null>;
  organizationExists(organizationId: OrganizationId): Promise<boolean>;
}
