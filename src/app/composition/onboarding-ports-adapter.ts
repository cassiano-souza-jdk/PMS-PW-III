import type {
  OnboardingActorProfileSnapshot,
  OnboardingContextPort,
  OnboardingOrganizationSnapshot,
} from '@/modules/onboarding';
import {
  asIsoDateTime,
  isSoftDeleted,
  type IsoDateTime,
  type OrganizationId,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface OnboardingPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly now?: () => IsoDateTime;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

/**
 * Anti-cycle composition adapter implementing `OnboardingContextPort` (ADR-0016 DN-01 & DN-05).
 */
export function createOnboardingPortsAdapter(
  options: OnboardingPortsAdapterOptions,
): OnboardingContextPort {
  const { repositories } = options;
  const nowFn = options.now ?? defaultNowIso;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<OnboardingActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async getOrganizationMetadata(
      organizationId: OrganizationId,
    ): Promise<OnboardingOrganizationSnapshot | null> {
      const org = await repositories.organizations.organizations.findById(organizationId);
      if (!org || isSoftDeleted(org)) {
        return null;
      }

      return Object.freeze({
        organizationId: org.id,
        organizationName: org.name,
        slug: org.slug,
        isDemoOrganization: org.isDemo,
      });
    },
  };
}
