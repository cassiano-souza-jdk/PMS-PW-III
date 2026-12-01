import type { ExplicitDenyRule, PermissionGrant } from '@/modules/authorization';
import type {
  CorrelationId,
  EventActorId,
  IsoDateTime,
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

export interface SettingsAuditEntry {
  readonly organizationId: OrganizationId;
  readonly actorId: EventActorId;
  readonly occurredAt: IsoDateTime;
  readonly eventType: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly result: 'SUCCESS' | 'DENIED' | 'FAILURE';
  readonly justification?: string;
  readonly correlationId: CorrelationId;
}

export interface SettingsContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<SettingsActorProfileSnapshot | null>;
  getOrganizationMetadata(
    organizationId: OrganizationId,
  ): Promise<SettingsOrganizationSnapshot | null>;
  appendAuditEvent(entry: SettingsAuditEntry): Promise<void>;
}
