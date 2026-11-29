import type {
  AuditActorProfileSnapshot,
  AuditContextPort,
  AuditOrganizationSnapshot,
  AuditProjectSnapshot,
  AuditUserSnapshot,
} from '@/modules/audit';
import {
  asIsoDateTime,
  isSoftDeleted,
  type IsoDateTime,
  type OrganizationId,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface AuditPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly now?: () => IsoDateTime;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

/**
 * Anti-cycle composition adapter implementing `AuditContextPort` over Dexie v2 repositories
 * (ADR-0015 §2 & §4, DN-05).
 */
export function createAuditContextAdapter(options: AuditPortsAdapterOptions): AuditContextPort {
  const { repositories } = options;
  const nowFn = options.now ?? defaultNowIso;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<AuditActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async getOrganizationMetadata(
      organizationId: OrganizationId,
    ): Promise<AuditOrganizationSnapshot | null> {
      const org = await repositories.organizations.organizations.findById(organizationId);
      if (!org || isSoftDeleted(org)) {
        return null;
      }

      return Object.freeze({
        organizationId: org.id,
        organizationName: org.name,
        isDemoOrganization: org.isDemo,
      });
    },

    async listProjectsMetadata(
      organizationId: OrganizationId,
    ): Promise<readonly AuditProjectSnapshot[]> {
      const projects = await repositories.projects.projects.listByOrganization(organizationId, {
        includeArchived: true,
        includeDeleted: true,
      });

      return projects.map((project) =>
        Object.freeze({
          projectId: project.id,
          name: project.name,
          status: project.status,
        }),
      );
    },

    async listUsersMetadata(organizationId: OrganizationId): Promise<readonly AuditUserSnapshot[]> {
      const memberships =
        await repositories.organizations.organizationMembers.listByOrganization(organizationId);
      if (memberships.length === 0) {
        return [];
      }

      const users = await repositories.users.users.findByIds(memberships.map((m) => m.userId));
      return users.map((user) =>
        Object.freeze({
          userId: user.id,
          displayName: user.displayName,
          email: user.email,
        }),
      );
    },
  };
}
