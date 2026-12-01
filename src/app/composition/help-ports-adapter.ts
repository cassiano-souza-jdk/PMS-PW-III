import type { HelpActorProfileSnapshot, HelpContextPort } from '@/modules/help';
import { isSoftDeleted, type OrganizationId, type UserId } from '@/shared/kernel';
import type { AppRepositoriesRegistry } from './repositories-registry';

/**
 * Anti-cycle composition adapter implementing `HelpContextPort` (ADR-0016 DN-01 & DN-05).
 */
export function createHelpPortsAdapter(repositories: AppRepositoriesRegistry): HelpContextPort {
  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<HelpActorProfileSnapshot | null> {
      const member = await repositories.organizations.organizationMembers.findByOrganizationAndUser(
        organizationId,
        actorUserId,
      );
      if (!member) {
        return null;
      }

      return Object.freeze({
        organizationId: member.organizationId,
        userId: member.userId,
        role: member.role,
        membershipStatus: member.status,
      });
    },

    async organizationExists(organizationId: OrganizationId): Promise<boolean> {
      const org = await repositories.organizations.organizations.findById(organizationId);
      return org !== null && !isSoftDeleted(org);
    },
  };
}
