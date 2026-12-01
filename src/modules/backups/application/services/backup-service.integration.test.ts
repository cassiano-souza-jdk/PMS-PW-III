import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  DEMO_TASK_IDS,
  createAppContainer,
  type AppCompositionContainer,
} from '@/app/composition';
import { createBackupsPortsAdapter } from '@/app/composition/backups-ports-adapter';
import { InMemoryEphemeralSessionPointer } from '@/modules/authentication/infrastructure/session/ephemeral-session-pointer';
import { GRANT_STATUSES, PERMISSION_CODES, PERMISSION_SCOPE_TYPES } from '@/modules/authorization';
import { asOrganizationMemberId } from '@/modules/organizations';
import { AuthorizationError, ConflictError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  asGrantId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  computeSha256Hex,
  type IsoDateTime,
} from '@/shared/kernel';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import {
  BACKUP_EXCLUDED_TABLES,
  BACKUP_EXPORT_FORMAT_VERSION,
  BACKUP_KINDS,
  BackupService,
  MAX_AUTOMATIC_DAILY_BACKUPS,
  type BackupExportEnvelope,
} from '../../index';

const FIXED_NOW = asIsoDateTime('2026-07-01T10:00:00.000Z');
const ORG_B_ID = asOrganizationId('99999999-9999-4999-8999-999999999001');
const ORG_B_ADMIN_ID = asUserId('99999999-9999-4999-8999-999999999002');

function canonicalizeJsonForHash(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJsonForHash(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${sortedKeys.map((key) => `${JSON.stringify(key)}:${canonicalizeJsonForHash(record[key])}`).join(',')}}`;
}

describe('BackupService — Dexie Integration, Retention, SHA-256, Rollback & Cenário 17 (F12-T05)', () => {
  let container: AppCompositionContainer;
  let clockMs: number;

  const nextNow = (): IsoDateTime => {
    clockMs += 1000;
    return asIsoDateTime(new Date(clockMs).toISOString());
  };

  async function seedOrgB(): Promise<void> {
    await container.repositories.users.users.save({
      id: ORG_B_ADMIN_ID,
      email: 'orgb-backup-admin@example.com',
      displayName: 'Org B Admin',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizations.save({
      id: ORG_B_ID,
      name: 'Organização Isolada B',
      slug: 'org-isolada-b',
      isDemo: false,
      createdByUserId: ORG_B_ADMIN_ID,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      id: asOrganizationMemberId('99999999-9999-4999-8999-999999999003'),
      organizationId: ORG_B_ID,
      userId: ORG_B_ADMIN_ID,
      role: ORGANIZATION_ROLES.ADMIN,
      status: MEMBERSHIP_STATUSES.ACTIVE,
      joinedAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const projectB = await container.services.projects.createProject(ORG_B_ADMIN_ID, ORG_B_ID, {
      name: 'Projeto Org B Intacto',
    });
    await container.services.tasks.createTask(ORG_B_ADMIN_ID, ORG_B_ID, projectB.id, {
      title: 'Tarefa Org B Intacta',
    });
  }

  beforeEach(async () => {
    clockMs = Date.parse(FIXED_NOW);
    container = createAppContainer({
      ephemeralSessionPointer: new InMemoryEphemeralSessionPointer(),
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_backup_int_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      },
      now: nextNow,
    });
    await ensureDatabaseOpen(container.db);
    await container.seedDemoOrganization(FIXED_NOW);
  });

  afterEach(async () => {
    if (container.db.isOpen()) {
      container.db.close();
    }
    await container.db.delete();
  });

  it('creates MANUAL and AUTO_DAILY backups, prunes AUTO_DAILY to 7 while preserving all MANUAL and PRE_RESTORE snapshots, and records AuditEvents', async () => {
    // Non-ADMIN denied
    await expect(
      container.services.backups.createBackup(DEMO_MANAGER_USER_ID, DEMO_ORG_ID, {
        kind: BACKUP_KINDS.MANUAL,
      }),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.backups.listBackups(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);

    const manual1 = await container.services.backups.createBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      kind: BACKUP_KINDS.MANUAL,
      reason: 'Checkpoint manual 1',
    });
    const manual2 = await container.services.backups.createBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      kind: BACKUP_KINDS.MANUAL,
      reason: 'Checkpoint manual 2',
    });

    const autoIds: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const createdAuto = await container.services.backups.createBackup(
        DEMO_ADMIN_USER_ID,
        DEMO_ORG_ID,
        {
          kind: BACKUP_KINDS.AUTO_DAILY,
          reason: `Auto daily ${i + 1}`,
        },
      );
      autoIds.push(createdAuto.id);
    }

    const allBackups = await container.services.backups.listBackups(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    const autoBackups = allBackups.filter((b) => b.kind === BACKUP_KINDS.AUTO_DAILY);
    const manualBackups = allBackups.filter((b) => b.kind === BACKUP_KINDS.MANUAL);

    expect(autoBackups).toHaveLength(MAX_AUTOMATIC_DAILY_BACKUPS);
    // Oldest 2 auto backups pruned, latest 7 retained
    expect(autoBackups.some((b) => b.id === autoIds[0])).toBe(false);
    expect(autoBackups.some((b) => b.id === autoIds[1])).toBe(false);
    for (const retainedId of autoIds.slice(2)) {
      expect(autoBackups.some((b) => b.id === retainedId)).toBe(true);
    }
    expect(manualBackups.map((b) => b.id)).toEqual(
      expect.arrayContaining([manual1.id, manual2.id]),
    );

    // Restore manual1 -> creates PRE_RESTORE and preserves it even after another AUTO_DAILY prune
    await container.services.backups.restoreBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, manual1.id, {
      confirmedExplicitly: true,
      reason: 'Test PRE_RESTORE retention',
    });
    await container.services.backups.createBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      kind: BACKUP_KINDS.AUTO_DAILY,
    });

    const afterRestoreBackups = await container.services.backups.listBackups(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    expect(afterRestoreBackups.filter((b) => b.kind === BACKUP_KINDS.AUTO_DAILY)).toHaveLength(7);
    expect(afterRestoreBackups.filter((b) => b.kind === BACKUP_KINDS.MANUAL)).toHaveLength(2);
    expect(afterRestoreBackups.filter((b) => b.kind === BACKUP_KINDS.PRE_RESTORE)).toHaveLength(1);

    const auditResult = await container.services.audit.listAuditEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { filters: { category: 'BACKUP' } },
    );
    expect(auditResult.items.some((e) => e.eventType === 'backup.created')).toBe(true);
    expect(auditResult.items.some((e) => e.eventType === 'backup.restored')).toBe(true);
  });

  it('exports JSON envelope with schemaVersion 2 and SHA-256 integrityHash excluding localCredentials, userSessions, backups and secrets, and writes AuditEvent', async () => {
    const envelope = await container.services.backups.exportOrganizationBackup(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );

    expect(envelope.formatVersion).toBe(BACKUP_EXPORT_FORMAT_VERSION);
    expect(envelope.schemaVersion).toBe(2);
    expect(envelope.organizationId).toBe(DEMO_ORG_ID);
    expect(envelope.integrityHash).toMatch(/^[a-f0-9]{64}$/);

    for (const excluded of BACKUP_EXCLUDED_TABLES) {
      expect(envelope.collections[excluded]).toBeUndefined();
      expect(envelope.entityCounts[excluded]).toBeUndefined();
    }

    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('passwordHash');
    expect(serialized).not.toContain('sessionToken');

    const auditEvents = await container.services.audit.listAuditEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { filters: { category: 'EXPORT' } },
    );
    expect(auditEvents.items.some((e) => e.eventType === 'data.exported')).toBe(true);
  });

  it('deterministically rejects tampered hash, incompatible schemaVersion/formatVersion, cross-org import, prohibited collections, and missing explicit confirmation', async () => {
    await seedOrgB();

    const validEnvelope = await container.services.backups.exportOrganizationBackup(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );

    // 1. Tampered integrityHash
    const tamperedHashEnvelope: BackupExportEnvelope = {
      ...validEnvelope,
      integrityHash: 'f'.repeat(64),
    };
    await expect(
      container.services.backups.previewBackupImport(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: tamperedHashEnvelope,
      }),
    ).rejects.toThrow(ValidationError);

    // 2. Incompatible schemaVersion
    const wrongSchemaEnvelope: BackupExportEnvelope = {
      ...validEnvelope,
      schemaVersion: 99,
    };
    await expect(
      container.services.backups.previewBackupImport(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: wrongSchemaEnvelope,
      }),
    ).rejects.toThrow(ValidationError);

    // 3. Incompatible formatVersion
    const wrongFormatEnvelope: BackupExportEnvelope = {
      ...validEnvelope,
      formatVersion: '9.9.9',
    };
    await expect(
      container.services.backups.previewBackupImport(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: wrongFormatEnvelope,
      }),
    ).rejects.toThrow(ValidationError);

    // 4. Cross-org import/preview blocked
    await expect(
      container.services.backups.previewBackupImport(ORG_B_ADMIN_ID, ORG_B_ID, {
        envelope: validEnvelope,
      }),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      container.services.backups.importOrganizationData(ORG_B_ADMIN_ID, ORG_B_ID, {
        envelope: validEnvelope,
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow(AuthorizationError);

    // 5. Prohibited collection (even with valid recomputed hash) rejected
    const collectionsWithSecrets = {
      ...validEnvelope.collections,
      localCredentials: [{ userId: DEMO_ADMIN_USER_ID, passwordHash: 'leaked' }],
    };
    const forgedSecretHash = await computeSha256Hex(
      canonicalizeJsonForHash(collectionsWithSecrets),
    );
    const envelopeWithSecrets: BackupExportEnvelope = {
      ...validEnvelope,
      integrityHash: forgedSecretHash,
      collections: collectionsWithSecrets,
    };
    await expect(
      container.services.backups.previewBackupImport(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: envelopeWithSecrets,
      }),
    ).rejects.toThrow(ConflictError);

    // 6. DATA_IMPORT without confirmedExplicitly === true fails closed
    await expect(
      container.services.backups.importOrganizationData(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: validEnvelope,
      }),
    ).rejects.toThrow(ConflictError);

    await expect(
      container.services.backups.importOrganizationData(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        envelope: validEnvelope,
        confirmedExplicitly: false,
      }),
    ).rejects.toThrow(ConflictError);

    // 7. Stored backup with tampered payload is rejected on preview and restore
    const backup = await container.services.backups.createBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
      kind: BACKUP_KINDS.MANUAL,
    });
    await expect(
      container.services.backups.restoreBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, backup.id, {
        confirmedExplicitly: false,
      }),
    ).rejects.toThrow(ConflictError);

    const payloadTable = container.db.getTable<{ backupId: string; payloadJson: string }, string>(
      'backupPayloads',
    );
    const storedRow = await payloadTable.get(backup.id);
    expect(storedRow).toBeDefined();
    await payloadTable.put({
      ...storedRow!,
      payloadJson: storedRow!.payloadJson.replace(
        DEMO_TASK_IDS.FOUNDATION_TASK,
        '00000000-0000-4000-8000-000000000099',
      ),
    });

    await expect(
      container.services.backups.previewBackupRestore(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, backup.id),
    ).rejects.toThrow(ValidationError);
  });

  it('creates PRE_RESTORE, rolls back atomically on simulated transaction failure, and preserves other organizations on valid restore/import', async () => {
    await seedOrgB();

    const baselineBackup = await container.services.backups.createBackup(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { kind: BACKUP_KINDS.MANUAL, reason: 'Baseline before failure test' },
    );

    const extraTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Task present before simulated rollback' },
    );
    const snapshotWithExtra = await container.services.backups.exportOrganizationBackup(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );

    // Simulate failure mid-transaction (after replaceOrganizationSnapshot writes inside Dexie tx)
    const baseBackupsContext = createBackupsPortsAdapter({
      db: container.db,
      repositories: container.repositories,
      transactionPort: container.transactionPort,
      eventBus: container.eventBus,
      attachmentBlobStore: container.attachmentBlobStore,
      now: nextNow,
    });
    const failingContext = {
      ...baseBackupsContext,
      async appendAuditEvent(): Promise<void> {
        throw new DOMException(
          'Simulated storage quota exceeded during commit',
          'QuotaExceededError',
        );
      },
    };
    const failingBackupService = new BackupService({
      backups: container.repositories.backups.backups,
      context: failingContext,
      transactionPort: container.transactionPort,
      eventBus: container.eventBus,
      now: nextNow,
    });

    await expect(
      failingBackupService.restoreBackup(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, baselineBackup.id, {
        confirmedExplicitly: true,
      }),
    ).rejects.toThrow();

    // Rollback check: extraTask MUST still exist in DEMO_ORG_ID because Dexie aborted the transaction
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id),
    ).not.toBeNull();
    // ORG_B untouched
    const orgBTasksAfterRollback =
      await container.repositories.tasks.tasks.listByOrganization(ORG_B_ID);
    expect(orgBTasksAfterRollback).toHaveLength(1);
    expect(orgBTasksAfterRollback[0]?.title).toBe('Tarefa Org B Intacta');

    // Now perform valid restore -> removes extraTask, creates PRE_RESTORE, preserves ORG_B
    const restoreResult = await container.services.backups.restoreBackup(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      baselineBackup.id,
      { confirmedExplicitly: true, reason: 'Clean restore' },
    );
    expect(restoreResult.restored).toBe(true);
    expect(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id)).toBeNull();
    expect(await container.repositories.tasks.tasks.listByOrganization(ORG_B_ID)).toHaveLength(1);

    // Valid import restores extraTask, creates another PRE_RESTORE, and leaves ORG_B untouched
    const importResult = await container.services.backups.importOrganizationData(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      {
        envelope: snapshotWithExtra,
        confirmedExplicitly: true,
        reason: 'Restore via JSON import',
      },
    );
    expect(importResult.imported).toBe(true);
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, extraTask.id),
    ).not.toBeNull();
    expect(await container.repositories.tasks.tasks.listByOrganization(ORG_B_ID)).toHaveLength(1);

    const preRestores = await container.services.backups.listBackups(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      BACKUP_KINDS.PRE_RESTORE,
    );
    expect(preRestores.length).toBeGreaterThanOrEqual(2);
  });

  it('Cenário 17: denies DEMO_MAINTENANCE_VIEW and DEMO_MAINTENANCE_RESTORE to regular ADMIN/MANAGER without explicit grant, and resets demo baseline when granted', async () => {
    await seedOrgB();

    // Regular ADMIN, MANAGER, and MEMBER without special grants are all denied
    for (const actorId of [DEMO_ADMIN_USER_ID, DEMO_MANAGER_USER_ID, DEMO_MEMBER_USER_ID]) {
      await expect(
        container.services.backups.listDemoMaintenanceEvents(actorId, DEMO_ORG_ID),
      ).rejects.toThrow(AuthorizationError);

      await expect(
        container.services.backups.restoreDemoOrganization(actorId, DEMO_ORG_ID, {
          confirmedExplicitly: true,
        }),
      ).rejects.toThrow(AuthorizationError);
    }

    // Grant DEMO_MAINTENANCE_* on non-demo ORG_B -> rejected with ConflictError (not a demo org)
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: ORG_B_ID,
      granteeUserId: ORG_B_ADMIN_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: ORG_B_ADMIN_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Attempt on non-demo org',
    });
    await expect(
      container.services.backups.listDemoMaintenanceEvents(ORG_B_ADMIN_ID, ORG_B_ID),
    ).rejects.toThrow(ConflictError);

    // Grant special demo maintenance permissions to DEMO_ADMIN_USER_ID
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_VIEW,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Demo view operator',
    });
    await container.repositories.authorization.permissionGrants.save({
      id: asGrantId(crypto.randomUUID()),
      organizationId: DEMO_ORG_ID,
      granteeUserId: DEMO_ADMIN_USER_ID,
      permission: PERMISSION_CODES.DEMO_MAINTENANCE_RESTORE,
      scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
      grantedByUserId: DEMO_ADMIN_USER_ID,
      grantedByRole: ORGANIZATION_ROLES.ADMIN,
      grantedByHasSpecialAuthority: true,
      grantedAt: FIXED_NOW,
      status: GRANT_STATUSES.ACTIVE,
      reason: 'Demo reset operator',
    });

    const dirtyTask = await container.services.tasks.createTask(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
      { title: 'Dirty task to wipe on demo reset' },
    );

    // Missing confirmedExplicitly fails closed (ConflictError: DENIED_CONFIRMATION_REQUIRED)
    await expect(
      container.services.backups.restoreDemoOrganization(DEMO_ADMIN_USER_ID, DEMO_ORG_ID, {
        confirmedExplicitly: false,
      }),
    ).rejects.toThrow(ConflictError);

    const demoReset = await container.services.backups.restoreDemoOrganization(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      { confirmedExplicitly: true, reason: 'Scenario 17 deterministic reset' },
    );

    expect(demoReset.restored).toBe(true);
    expect(demoReset.maintenanceEvent.action).toBe('RESET');
    expect(demoReset.maintenanceEvent.status).toBe('SUCCESS');
    expect(demoReset.maintenanceEvent.backupId).toBe(demoReset.preRestoreBackupId);

    // Dirty task wiped, baseline tasks restored, PRE_RESTORE recorded, ORG_B preserved
    expect(await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, dirtyTask.id)).toBeNull();
    expect(
      await container.repositories.tasks.tasks.findById(DEMO_ORG_ID, DEMO_TASK_IDS.FOUNDATION_TASK),
    ).not.toBeNull();
    expect(await container.repositories.tasks.tasks.listByOrganization(ORG_B_ID)).toHaveLength(1);

    const preRestores = await container.services.backups.listBackups(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
      BACKUP_KINDS.PRE_RESTORE,
    );
    expect(preRestores.some((b) => b.id === demoReset.preRestoreBackupId)).toBe(true);

    // Maintenance grants preserved so operator can still inspect history after reset
    const maintenanceEvents = await container.services.backups.listDemoMaintenanceEvents(
      DEMO_ADMIN_USER_ID,
      DEMO_ORG_ID,
    );
    expect(maintenanceEvents.some((e) => e.id === demoReset.maintenanceEvent.id)).toBe(true);
  });
});
