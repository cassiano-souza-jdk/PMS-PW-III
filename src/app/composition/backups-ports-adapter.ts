import type { PasswordVerifierPort } from '@/modules/authentication';
import { WebCryptoSimulatedPasswordVerifier } from '@/modules/authentication/infrastructure/security/web-crypto-password-verifier';
import {
  DEFAULT_AUTHORIZATION_POLICY_CONFIG,
  DEMO_MAINTENANCE_PERMISSIONS,
  type AuthorizationPolicyConfig,
  type PermissionCode,
} from '@/modules/authorization';
import {
  BACKUP_EXCLUDED_TABLES,
  computeBackupEntityCounts,
  type BackupActorProfileSnapshot,
  type BackupAuditEntry,
  type BackupContextPort,
  type BackupDemoBaselineRestoreInput,
  type BackupMaintenanceEventSnapshot,
  type BackupOrganizationMetadataSnapshot,
  type BackupOrganizationSnapshot,
} from '@/modules/backups';
import {
  DEMO_SEED_VERSION,
  MAINTENANCE_ACTIONS,
  MAINTENANCE_STATUSES,
  asMaintenanceEventId,
} from '@/modules/demo';
import { toAuthorizationPolicyConfig } from '@/modules/settings';
import { ConflictError, ValidationError } from '@/shared/errors';
import {
  TRANSACTION_RESOURCES,
  asAuditEventId,
  asIsoDateTime,
  asOrganizationId,
  assertSameOrganization,
  isSoftDeleted,
  type AttachmentBlobStorePort,
  type AttachmentId,
  type DomainEventPublisherPort,
  type IsoDateTime,
  type OrganizationId,
  type TransactionPort,
  type TransactionResource,
  type UserId,
} from '@/shared/kernel';
import { PMS_SCHEMA_VERSION, type PmsDatabase } from '@/shared/persistence';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import {
  DEMO_DEFAULT_SEED_TIMESTAMP,
  DEMO_ORG_ID,
  buildDemoLocalCredentials,
  seedDemoOrganizationRecordsInsideTransaction,
} from './demo-seed';
import type { AppRepositoriesRegistry } from './repositories-registry';

export interface BackupsPortsAdapterOptions {
  readonly db: PmsDatabase;
  readonly repositories: AppRepositoriesRegistry;
  readonly transactionPort: TransactionPort;
  readonly eventBus?: DomainEventPublisherPort;
  readonly passwordVerifier?: PasswordVerifierPort;
  readonly attachmentBlobStore?: AttachmentBlobStorePort;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

const ORGANIZATION_SNAPSHOT_STORES: readonly TransactionResource[] = Object.freeze([
  TRANSACTION_RESOURCES.ORGANIZATIONS,
  TRANSACTION_RESOURCES.ORGANIZATION_MEMBERS,
  TRANSACTION_RESOURCES.ORGANIZATION_SETTINGS,
  TRANSACTION_RESOURCES.INVITATIONS,
  TRANSACTION_RESOURCES.TEAMS,
  TRANSACTION_RESOURCES.TEAM_MEMBERS,
  TRANSACTION_RESOURCES.PERMISSION_GRANTS,
  TRANSACTION_RESOURCES.EXPLICIT_DENY_RULES,
  TRANSACTION_RESOURCES.PROJECTS,
  TRANSACTION_RESOURCES.PROJECT_MEMBERS,
  TRANSACTION_RESOURCES.PROJECT_BOARDS,
  TRANSACTION_RESOURCES.BOARD_COLUMNS,
  TRANSACTION_RESOURCES.TASKS,
  TRANSACTION_RESOURCES.TASK_PARTICIPANTS,
  TRANSACTION_RESOURCES.SUBTASKS,
  TRANSACTION_RESOURCES.TASK_DEPENDENCIES,
  TRANSACTION_RESOURCES.IMPEDIMENTS,
  TRANSACTION_RESOURCES.TASK_PAUSES,
  TRANSACTION_RESOURCES.TASK_EXECUTION_CYCLES,
  TRANSACTION_RESOURCES.TASK_COMMENTS,
  TRANSACTION_RESOURCES.TASK_ATTACHMENTS,
  TRANSACTION_RESOURCES.TASK_DEADLINE_HISTORY,
  TRANSACTION_RESOURCES.TAGS,
  TRANSACTION_RESOURCES.FOCUS_PREFERENCES,
  TRANSACTION_RESOURCES.BOTTLENECK_ALERTS,
  TRANSACTION_RESOURCES.DASHBOARD_PREFERENCES,
  TRANSACTION_RESOURCES.FEEDBACKS,
  TRANSACTION_RESOURCES.FEEDBACK_CYCLES,
  TRANSACTION_RESOURCES.FEEDBACK_MESSAGES,
  TRANSACTION_RESOURCES.FEEDBACK_INTERNAL_NOTES,
  TRANSACTION_RESOURCES.FEEDBACK_ATTACHMENTS,
  TRANSACTION_RESOURCES.FEEDBACK_CATEGORIES,
  TRANSACTION_RESOURCES.FEEDBACK_CATEGORY_VERSIONS,
  TRANSACTION_RESOURCES.FEEDBACK_CONTESTS,
  TRANSACTION_RESOURCES.FEEDBACK_CONTEST_REASONS,
  TRANSACTION_RESOURCES.FEEDBACK_CONTEST_REASON_VERSIONS,
  TRANSACTION_RESOURCES.FEEDBACK_CONTEST_ANALYSES,
  TRANSACTION_RESOURCES.FEEDBACK_CONTEST_DECISIONS,
  TRANSACTION_RESOURCES.FEEDBACK_SLA_SNAPSHOTS,
  TRANSACTION_RESOURCES.FEEDBACK_REOPEN_REQUESTS,
  TRANSACTION_RESOURCES.NOTIFICATIONS,
  TRANSACTION_RESOURCES.NOTIFICATION_PREFERENCES,
  TRANSACTION_RESOURCES.AUDIT_EVENTS,
  TRANSACTION_RESOURCES.ONBOARDING_PROGRESS,
  TRANSACTION_RESOURCES.ATTACHMENT_BLOBS,
]);

const ORGANIZATION_SNAPSHOT_STORE_SET: ReadonlySet<string> = new Set<string>(
  ORGANIZATION_SNAPSHOT_STORES,
);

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

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return globalThis.btoa(binary);
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function resolvePrimaryKeyField(storeName: TransactionResource): string {
  if (storeName === TRANSACTION_RESOURCES.ORGANIZATION_SETTINGS) {
    return 'organizationId';
  }
  if (storeName === TRANSACTION_RESOURCES.ATTACHMENT_BLOBS) {
    return 'attachmentId';
  }
  return 'id';
}

function sortSnapshotRecords(
  records: readonly Record<string, unknown>[],
  pkField: string,
): readonly Record<string, unknown>[] {
  return [...records].sort((a, b) => {
    const aKey = String(a[pkField] ?? '');
    const bKey = String(b[pkField] ?? '');
    return aKey.localeCompare(bKey);
  });
}

function normalizeSnapshotRecordForStorage(
  storeName: TransactionResource,
  organizationId: OrganizationId,
  rawRow: unknown,
): Record<string, unknown> {
  if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
    throw new ValidationError(`Backup collection "${storeName}" contains a non-object record.`, {
      details: { collection: storeName },
    });
  }

  const record = { ...(rawRow as Record<string, unknown>) };

  if (storeName === TRANSACTION_RESOURCES.ORGANIZATIONS) {
    assertSameOrganization(
      organizationId,
      asOrganizationId(String(record.id ?? ''), 'organizations.id'),
      'organizations',
    );
    return record;
  }

  assertSameOrganization(
    organizationId,
    asOrganizationId(String(record.organizationId ?? ''), `${storeName}.organizationId`),
    storeName,
  );

  if (storeName === TRANSACTION_RESOURCES.ATTACHMENT_BLOBS) {
    const attachmentId = String(record.attachmentId ?? '');
    const mimeType = String(record.mimeType ?? '')
      .trim()
      .toLowerCase();
    if (!attachmentId || !mimeType) {
      throw new ValidationError('Invalid attachmentBlobs record in backup snapshot.', {
        details: { collection: storeName },
      });
    }

    let bytes: Uint8Array;
    if (typeof record.contentBase64 === 'string') {
      try {
        bytes = decodeBase64ToBytes(record.contentBase64);
      } catch {
        throw new ValidationError('Invalid Base64 attachment blob payload in backup snapshot.', {
          details: { collection: storeName, attachmentId },
        });
      }
    } else if (record.bytes instanceof Uint8Array) {
      bytes = new Uint8Array(record.bytes);
    } else {
      throw new ValidationError('Missing attachment blob bytes in backup snapshot.', {
        details: { collection: storeName, attachmentId },
      });
    }

    return {
      attachmentId: attachmentId as AttachmentId,
      organizationId,
      mimeType,
      bytes,
    };
  }

  return record;
}

/**
 * Anti-cycle composition adapter implementing `BackupContextPort` over Dexie v2 stores
 * (ADR-0016 DN-01, DN-03 & DN-06).
 */
export function createBackupsPortsAdapter(options: BackupsPortsAdapterOptions): BackupContextPort {
  const { db, repositories, transactionPort } = options;
  const passwordVerifier = options.passwordVerifier ?? new WebCryptoSimulatedPasswordVerifier();
  const nowFn = options.now ?? defaultNowIso;
  const nextUuid = options.generateUuid ?? defaultUuidGenerator;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<BackupActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async getOrganizationMetadata(
      organizationId: OrganizationId,
    ): Promise<BackupOrganizationMetadataSnapshot | null> {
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

    async getPolicyConfig(organizationId: OrganizationId): Promise<AuthorizationPolicyConfig> {
      const settings =
        await repositories.settings.organizationSettings.findByOrganization(organizationId);
      if (!settings) {
        return DEFAULT_AUTHORIZATION_POLICY_CONFIG;
      }
      return toAuthorizationPolicyConfig(settings);
    },

    getSchemaVersion(): number {
      return PMS_SCHEMA_VERSION;
    },

    async collectOrganizationSnapshot(
      organizationId: OrganizationId,
    ): Promise<BackupOrganizationSnapshot> {
      const collections: Record<string, readonly unknown[]> = {};

      for (const storeName of ORGANIZATION_SNAPSHOT_STORES) {
        const pkField = resolvePrimaryKeyField(storeName);

        if (storeName === TRANSACTION_RESOURCES.ORGANIZATIONS) {
          const org = await db
            .getTable<Record<string, unknown>, string>(storeName)
            .get(organizationId);
          collections[storeName] = org ? Object.freeze([org]) : Object.freeze([]);
          continue;
        }

        const table = db.getTable<Record<string, unknown>, string>(storeName);
        const rows = await table.where('organizationId').equals(organizationId).toArray();

        if (storeName === TRANSACTION_RESOURCES.ATTACHMENT_BLOBS) {
          const serializedBlobs = sortSnapshotRecords(rows, pkField).map((row) => {
            const rawBytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array();
            return Object.freeze({
              attachmentId: row.attachmentId,
              organizationId: row.organizationId,
              mimeType: row.mimeType,
              contentBase64: encodeBytesToBase64(rawBytes),
            });
          });
          collections[storeName] = Object.freeze(serializedBlobs);
          continue;
        }

        collections[storeName] = Object.freeze(sortSnapshotRecords(rows, pkField));
      }

      const frozenCollections = Object.freeze(collections);
      return Object.freeze({
        collections: frozenCollections,
        entityCounts: computeBackupEntityCounts(frozenCollections),
      });
    },

    async replaceOrganizationSnapshot(
      organizationId: OrganizationId,
      collections: Readonly<Record<string, readonly unknown[]>>,
    ): Promise<void> {
      const normalizedByStore = new Map<TransactionResource, readonly Record<string, unknown>[]>();

      for (const key of Object.keys(collections)) {
        if (BACKUP_EXCLUDED_TABLES.includes(key)) {
          throw new ConflictError(`Backup snapshot cannot include excluded collection "${key}".`, {
            details: { collection: key },
          });
        }
        if (!ORGANIZATION_SNAPSHOT_STORE_SET.has(key)) {
          throw new ValidationError(`Unsupported backup collection "${key}".`, {
            details: { collection: key },
          });
        }

        const storeName = key as TransactionResource;
        const rawRows = collections[key];
        if (!Array.isArray(rawRows)) {
          throw new ValidationError(`Backup collection "${key}" must be an array.`, {
            details: { collection: key },
          });
        }

        const normalizedRows = rawRows.map((row) =>
          normalizeSnapshotRecordForStorage(storeName, organizationId, row),
        );
        normalizedByStore.set(storeName, normalizedRows);
      }

      await transactionPort.run(ORGANIZATION_SNAPSHOT_STORES, async () => {
        for (const storeName of ORGANIZATION_SNAPSHOT_STORES) {
          const table = db.getTable<Record<string, unknown>, string>(storeName);
          const pkField = resolvePrimaryKeyField(storeName);
          const incomingRows = normalizedByStore.get(storeName);

          if (storeName === TRANSACTION_RESOURCES.ORGANIZATIONS) {
            if (incomingRows !== undefined && incomingRows.length > 0) {
              await table.delete(organizationId);
              await table.bulkPut([...incomingRows]);
            }
            continue;
          }

          // Delete strictly records belonging to `organizationId` — never call table.clear().
          await table.where('organizationId').equals(organizationId).delete();

          if (incomingRows !== undefined && incomingRows.length > 0) {
            for (const row of incomingRows) {
              const pkValue = row[pkField];
              if (typeof pkValue === 'string') {
                const colliding = await table.get(pkValue);
                if (colliding !== undefined) {
                  assertSameOrganization(
                    organizationId,
                    asOrganizationId(
                      String(colliding.organizationId ?? ''),
                      `${storeName}.organizationId`,
                    ),
                    storeName,
                  );
                }
              }
            }
            await table.bulkPut([...incomingRows]);
          }
        }
      });
    },

    getSnapshotTransactionResources(): readonly TransactionResource[] {
      return ORGANIZATION_SNAPSHOT_STORES;
    },

    async listMaintenanceEvents(
      organizationId: OrganizationId,
    ): Promise<readonly BackupMaintenanceEventSnapshot[]> {
      const events = await repositories.demo.maintenanceEvents.listByOrganization(organizationId);
      return Object.freeze(
        events.map((event) =>
          Object.freeze({
            id: event.id,
            organizationId: event.organizationId,
            action: event.action,
            performedByUserId: event.performedByUserId,
            ...(event.backupId !== undefined ? { backupId: event.backupId } : {}),
            status: event.status,
            details: event.details,
            occurredAt: event.occurredAt,
          }),
        ),
      );
    },

    async restoreDemoBaseline(
      input: BackupDemoBaselineRestoreInput,
    ): Promise<BackupMaintenanceEventSnapshot> {
      if (input.organizationId !== DEMO_ORG_ID) {
        throw new ConflictError(
          'Demo baseline restore can only operate on the isolated demo organization.',
          {
            details: { organizationId: input.organizationId },
          },
        );
      }

      // Compute demo password verifiers BEFORE opening Dexie transaction (ADR-0008 §2.4).
      const demoCredentials = await buildDemoLocalCredentials(
        passwordVerifier,
        DEMO_DEFAULT_SEED_TIMESTAMP,
      );

      const maintenanceEventId = asMaintenanceEventId(nextUuid());
      const maintenanceEvent: BackupMaintenanceEventSnapshot = Object.freeze({
        id: maintenanceEventId,
        organizationId: DEMO_ORG_ID,
        action: MAINTENANCE_ACTIONS.RESET,
        performedByUserId: input.actorUserId,
        ...(input.backupId !== undefined ? { backupId: input.backupId } : {}),
        status: MAINTENANCE_STATUSES.SUCCESS,
        details:
          input.details ??
          `Demo organization baseline restored to deterministic seed v${DEMO_SEED_VERSION}.`,
        occurredAt: input.occurredAt,
      });

      const txResources: readonly TransactionResource[] = Object.freeze([
        ...ORGANIZATION_SNAPSHOT_STORES,
        TRANSACTION_RESOURCES.USERS,
        TRANSACTION_RESOURCES.LOCAL_CREDENTIALS,
        TRANSACTION_RESOURCES.MAINTENANCE_EVENTS,
      ]);

      await transactionPort.run(txResources, async () => {
        const grantsTable = db.getTable<Record<string, unknown>, string>(
          TRANSACTION_RESOURCES.PERMISSION_GRANTS,
        );
        const existingDemoGrants = await grantsTable
          .where('organizationId')
          .equals(DEMO_ORG_ID)
          .toArray();
        const preservedMaintenanceGrants = existingDemoGrants.filter((grant) =>
          DEMO_MAINTENANCE_PERMISSIONS.has(String(grant.permission ?? '') as PermissionCode),
        );

        for (const storeName of ORGANIZATION_SNAPSHOT_STORES) {
          const table = db.getTable<Record<string, unknown>, string>(storeName);
          if (storeName === TRANSACTION_RESOURCES.ORGANIZATIONS) {
            await table.delete(DEMO_ORG_ID);
            continue;
          }
          await table.where('organizationId').equals(DEMO_ORG_ID).delete();
        }

        await seedDemoOrganizationRecordsInsideTransaction(
          {
            repositories,
            transactionPort,
            ...(options.eventBus !== undefined ? { eventBus: options.eventBus } : {}),
            passwordVerifier,
          },
          demoCredentials,
          DEMO_DEFAULT_SEED_TIMESTAMP,
          { appendSeedMaintenanceEvent: false },
        );

        if (preservedMaintenanceGrants.length > 0) {
          await grantsTable.bulkPut(preservedMaintenanceGrants);
        }

        await repositories.demo.maintenanceEvents.append({
          id: maintenanceEventId,
          organizationId: DEMO_ORG_ID,
          action: MAINTENANCE_ACTIONS.RESET,
          performedByUserId: input.actorUserId,
          ...(input.backupId !== undefined ? { backupId: input.backupId } : {}),
          status: MAINTENANCE_STATUSES.SUCCESS,
          details: maintenanceEvent.details,
          occurredAt: input.occurredAt,
        });
      });

      return maintenanceEvent;
    },

    async appendMaintenanceEvent(event: BackupMaintenanceEventSnapshot): Promise<void> {
      await repositories.demo.maintenanceEvents.append({
        id: asMaintenanceEventId(event.id),
        organizationId: event.organizationId,
        action: event.action,
        performedByUserId: event.performedByUserId,
        ...(event.backupId !== undefined ? { backupId: event.backupId } : {}),
        status: event.status,
        details: event.details,
        occurredAt: event.occurredAt,
      });
    },

    async appendAuditEvent(entry: BackupAuditEntry): Promise<void> {
      await repositories.audit.auditEvents.append({
        id: asAuditEventId(nextUuid()),
        organizationId: entry.organizationId,
        actorId: entry.actorId,
        occurredAt: entry.occurredAt,
        category: entry.category,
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
