import type {
  AuthorizationPolicyConfig,
  ExplicitDenyRule,
  PermissionGrant,
} from '@/modules/authorization';
import type {
  BackupId,
  CorrelationId,
  EventActorId,
  IsoDateTime,
  MembershipStatus,
  OrganizationId,
  OrganizationRole,
  ProjectId,
  TeamId,
  TransactionResource,
  UserId,
} from '@/shared/kernel';

/**
 * Anti-corruption context port for Backups, JSON Export/Import and Demo Maintenance
 * (ADR-0016 DN-01, DN-03 & DN-06).
 *
 * `backups` depends exclusively on `@/modules/authorization` and `@/shared/*`.
 * Organization snapshots, atomic scoped replacement, and demo maintenance baseline resets
 * arrive through this port, implemented in `src/app/composition/backups-ports-adapter.ts` (F12-T02).
 */

export interface BackupActorProfileSnapshot {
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

export interface BackupOrganizationMetadataSnapshot {
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly slug: string;
  readonly isDemoOrganization: boolean;
}

export interface BackupOrganizationSnapshot {
  readonly collections: Readonly<Record<string, readonly unknown[]>>;
  readonly entityCounts: Readonly<Record<string, number>>;
}

export type BackupMaintenanceAction = 'SEED' | 'RESET' | 'RESTORE' | 'ROLLBACK';
export type BackupMaintenanceStatus = 'SUCCESS' | 'ROLLED_BACK' | 'FAILED';

export interface BackupMaintenanceEventSnapshot {
  readonly id: string;
  readonly organizationId: OrganizationId;
  readonly action: BackupMaintenanceAction;
  readonly performedByUserId: UserId;
  readonly backupId?: BackupId;
  readonly status: BackupMaintenanceStatus;
  readonly details: string;
  readonly occurredAt: IsoDateTime;
}

export interface BackupDemoBaselineRestoreInput {
  readonly organizationId: OrganizationId;
  readonly actorUserId: UserId;
  readonly occurredAt: IsoDateTime;
  readonly backupId?: BackupId;
  readonly details?: string;
}

export type BackupAuditCategory = 'BACKUP' | 'EXPORT' | 'DEMO_MAINTENANCE';
export type BackupAuditResult = 'SUCCESS' | 'DENIED' | 'FAILURE';

export interface BackupAuditEntry {
  readonly organizationId: OrganizationId;
  readonly actorId: EventActorId;
  readonly occurredAt: IsoDateTime;
  readonly category: BackupAuditCategory;
  readonly eventType: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly result: BackupAuditResult;
  readonly justification?: string;
  readonly correlationId: CorrelationId;
}

export interface BackupContextPort {
  getActorProfile(
    organizationId: OrganizationId,
    actorUserId: UserId,
  ): Promise<BackupActorProfileSnapshot | null>;
  getOrganizationMetadata(
    organizationId: OrganizationId,
  ): Promise<BackupOrganizationMetadataSnapshot | null>;
  getPolicyConfig(organizationId: OrganizationId): Promise<AuthorizationPolicyConfig>;
  getSchemaVersion(): number;
  collectOrganizationSnapshot(organizationId: OrganizationId): Promise<BackupOrganizationSnapshot>;
  replaceOrganizationSnapshot(
    organizationId: OrganizationId,
    collections: Readonly<Record<string, readonly unknown[]>>,
  ): Promise<void>;
  getSnapshotTransactionResources(): readonly TransactionResource[];
  listMaintenanceEvents(
    organizationId: OrganizationId,
  ): Promise<readonly BackupMaintenanceEventSnapshot[]>;
  restoreDemoBaseline(
    input: BackupDemoBaselineRestoreInput,
  ): Promise<BackupMaintenanceEventSnapshot>;
  appendMaintenanceEvent(event: BackupMaintenanceEventSnapshot): Promise<void>;
  appendAuditEvent(entry: BackupAuditEntry): Promise<void>;
}
