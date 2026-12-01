import type { ExplicitDenyRule, PermissionGrant } from '@/modules/authorization';
import type {
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  ProjectId,
  TeamId,
  UserId,
} from '@/shared/kernel';
import type {
  MonitoringServiceWorkerStatus,
  MonitoringStorageEstimate,
} from '../../domain/monitoring';

export interface MonitoringActorProfileSnapshot {
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: OrganizationRole;
  readonly membershipStatus: MembershipStatus;
  readonly managedProjectIds: readonly ProjectId[];
  readonly participatedProjectIds: readonly ProjectId[];
  readonly managedTeamIds: readonly TeamId[];
  readonly memberTeamIds: readonly TeamId[];
  readonly grants: readonly PermissionGrant[];
  readonly explicitDenies: readonly ExplicitDenyRule[];
}

export interface MonitoringRuntimeEnvironmentSnapshot {
  readonly appVersion: string;
  readonly environment: string;
  readonly schemaVersion: number;
  readonly isOnline: boolean;
  readonly pwaSupported: boolean;
  readonly serviceWorkerStatus: MonitoringServiceWorkerStatus;
  readonly mswActive: boolean;
  readonly storageEstimate: MonitoringStorageEstimate;
}

/**
 * Anti-cycle context port for Monitoring & Local Diagnostics (ADR-0017 DN-03, DN-04 & DN-06).
 *
 * `monitoring` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Implemented in `src/app/composition/monitoring-ports-adapter.ts` (F13-T02).
 */
export interface MonitoringContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<MonitoringActorProfileSnapshot | null>;
  organizationExists(organizationId: OrganizationId): Promise<boolean>;
  getRuntimeEnvironment(): Promise<MonitoringRuntimeEnvironmentSnapshot>;
}
