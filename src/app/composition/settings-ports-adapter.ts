import { AUDIT_CATEGORIES } from '@/modules/audit';
import type {
  SettingsActorProfileSnapshot,
  SettingsAuditEntry,
  SettingsContextPort,
  SettingsOrganizationSnapshot,
} from '@/modules/settings';
import {
  asAuditEventId,
  asIsoDateTime,
  isSoftDeleted,
  type IsoDateTime,
  type OrganizationId,
  type UserId,
} from '@/shared/kernel';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface SettingsPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

function defaultNowIso(): IsoDateTime {
  return asIsoDateTime(new Date().toISOString());
}

function defaultUuidGenerator(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

/**
 * Anti-cycle composition adapter implementing `SettingsContextPort` (ADR-0016 DN-01 & DN-04).
 */
export function createSettingsPortsAdapter(
  options: SettingsPortsAdapterOptions,
): SettingsContextPort {
  const { repositories } = options;
  const nowFn = options.now ?? defaultNowIso;
  const nextUuid = options.generateUuid ?? defaultUuidGenerator;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<SettingsActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async getOrganizationMetadata(
      organizationId: OrganizationId,
    ): Promise<SettingsOrganizationSnapshot | null> {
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

    async appendAuditEvent(entry: SettingsAuditEntry): Promise<void> {
      await repositories.audit.auditEvents.append({
        id: asAuditEventId(nextUuid()),
        organizationId: entry.organizationId,
        actorId: entry.actorId,
        occurredAt: entry.occurredAt,
        category: AUDIT_CATEGORIES.ORGANIZATION,
        eventType: entry.eventType,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        ...(entry.before !== undefined ? { before: entry.before } : {}),
        ...(entry.after !== undefined ? { after: entry.after } : {}),
        result: entry.result,
        ...(entry.justification !== undefined ? { justification: entry.justification } : {}),
        correlationId: entry.correlationId,
      });
    },
  };
}
