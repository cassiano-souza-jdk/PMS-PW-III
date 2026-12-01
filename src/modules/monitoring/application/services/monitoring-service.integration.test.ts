import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthorizationError, NotFoundError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  asCorrelationId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  type IsoDateTime,
  type MembershipStatus,
  type OrganizationId,
  type OrganizationRole,
  type UserId,
} from '@/shared/kernel';
import { REDACTED_VALUE } from '@/shared/logging';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
} from '../../domain/monitoring';
import {
  createMonitoringDatabase,
  ensureMonitoringDatabaseOpen,
  type MonitoringDatabase,
} from '../../infrastructure/persistence/monitoring-database';
import { DexieTechnicalLogRepository } from '../../infrastructure/repositories/dexie-technical-log.repository';
import type {
  MonitoringActorProfileSnapshot,
  MonitoringAuditEntry,
  MonitoringContextPort,
} from '../ports/monitoring-context.port';
import { MonitoringService } from './monitoring-service';

const ORG_A_ID = asOrganizationId('11111111-1111-4111-8111-111111111111');
const ORG_B_ID = asOrganizationId('22222222-2222-4222-8222-222222222222');
const ADMIN_USER_ID = asUserId('33333333-3333-4333-8333-333333333301');
const SUSPENDED_ADMIN_ID = asUserId('33333333-3333-4333-8333-333333333302');
const MANAGER_USER_ID = asUserId('33333333-3333-4333-8333-333333333303');
const MEMBER_USER_ID = asUserId('33333333-3333-4333-8333-333333333304');
const ORG_B_ADMIN_ID = asUserId('33333333-3333-4333-8333-333333333305');
const MISSING_ORG_ID = asOrganizationId('44444444-4444-4444-8444-444444444444');

function buildProfile(
  organizationId: OrganizationId,
  userId: UserId,
  role: OrganizationRole,
  membershipStatus: MembershipStatus = MEMBERSHIP_STATUSES.ACTIVE,
): MonitoringActorProfileSnapshot {
  return {
    organizationId,
    userId,
    role,
    membershipStatus,
    managedProjectIds: [],
    participatedProjectIds: [],
    managedTeamIds: [],
    memberTeamIds: [],
    grants: [],
    explicitDenies: [],
  };
}

describe('MonitoringService — Validation, Redaction, RBAC/ABAC, Purge & Export (ADR-0017)', () => {
  let monitoringDb: MonitoringDatabase;
  let repository: DexieTechnicalLogRepository;
  let service: MonitoringService;
  let recordedAudits: MonitoringAuditEntry[];
  let fixedNow: IsoDateTime;

  beforeEach(async () => {
    fixedNow = asIsoDateTime('2026-12-01T12:00:00.000Z');
    recordedAudits = [];

    monitoringDb = await ensureMonitoringDatabaseOpen(
      createMonitoringDatabase({
        databaseName: `${MONITORING_DATABASE_NAME}_svc_${crypto.randomUUID()}`,
        indexedDB: new IDBFactory(),
        IDBKeyRange,
      }),
    );
    repository = new DexieTechnicalLogRepository(monitoringDb);

    const profiles = new Map<string, MonitoringActorProfileSnapshot>([
      [
        `${ORG_A_ID}:${ADMIN_USER_ID}`,
        buildProfile(ORG_A_ID, ADMIN_USER_ID, ORGANIZATION_ROLES.ADMIN),
      ],
      [
        `${ORG_A_ID}:${SUSPENDED_ADMIN_ID}`,
        buildProfile(
          ORG_A_ID,
          SUSPENDED_ADMIN_ID,
          ORGANIZATION_ROLES.ADMIN,
          MEMBERSHIP_STATUSES.SUSPENDED,
        ),
      ],
      [
        `${ORG_A_ID}:${MANAGER_USER_ID}`,
        buildProfile(ORG_A_ID, MANAGER_USER_ID, ORGANIZATION_ROLES.MANAGER),
      ],
      [
        `${ORG_A_ID}:${MEMBER_USER_ID}`,
        buildProfile(ORG_A_ID, MEMBER_USER_ID, ORGANIZATION_ROLES.MEMBER),
      ],
      [
        `${ORG_B_ID}:${ORG_B_ADMIN_ID}`,
        buildProfile(ORG_B_ID, ORG_B_ADMIN_ID, ORGANIZATION_ROLES.ADMIN),
      ],
    ]);

    const context: MonitoringContextPort = {
      async getActorProfile(orgId, userId) {
        return profiles.get(`${orgId}:${userId}`) ?? null;
      },
      async organizationExists(orgId) {
        return orgId === ORG_A_ID || orgId === ORG_B_ID;
      },
      async getRuntimeEnvironment() {
        return {
          appVersion: '0.1.0',
          environment: 'test',
          schemaVersion: 2,
          isOnline: true,
          pwaSupported: true,
          serviceWorkerStatus: 'BYPASSED_MSW',
          mswActive: true,
          storageEstimate: { usageBytes: 1024, quotaBytes: 1048576 },
        };
      },
      async appendAuditEvent(entry) {
        recordedAudits.push(entry);
      },
    };

    service = new MonitoringService({
      technicalLogs: repository,
      context,
      now: () => fixedNow,
    });
  });

  afterEach(async () => {
    if (monitoringDb.isOpen()) {
      monitoringDb.close();
    }
    await monitoringDb.delete();
  });

  it('validates recordTechnicalLog with Zod, redacts context, truncates text, computes +30d TTL, and sets scope key', async () => {
    await expect(
      service.recordTechnicalLog({
        level: TECHNICAL_LOG_LEVELS.ERROR,
        source: TECHNICAL_LOG_SOURCES.LOGGER,
        message: '   ',
      }),
    ).rejects.toThrow(ValidationError);

    const longMessage = 'M'.repeat(650);
    const longStack = 'S'.repeat(700);
    const entry = await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
      message: longMessage,
      stackSummary: longStack,
      routePath: '/projects/123',
      errorName: 'RenderError',
      correlationId: asCorrelationId('55555555-5555-4555-8555-555555555551'),
      context: {
        password: 'plain-password',
        nested: {
          accessToken: 'secret-token-value',
          safeField: 'visible',
        },
      },
    });

    expect(entry.organizationScopeKey).toBe(ORG_A_ID);
    expect(entry.expiresAt).toBe('2026-12-31T12:00:00.000Z');
    expect(entry.message.length).toBe(500);
    expect(entry.message.endsWith('...')).toBe(true);
    expect(entry.stackSummary?.length).toBe(500);
    expect(entry.context).toEqual({
      password: REDACTED_VALUE,
      nested: {
        accessToken: REDACTED_VALUE,
        safeField: 'visible',
      },
    });

    const preLoginEntry = await service.recordTechnicalLog({
      organizationId: null,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Offline before login',
    });
    expect(preLoginEntry.organizationScopeKey).toBe(GLOBAL_MONITORING_SCOPE_KEY);
    expect(preLoginEntry.organizationId).toBeUndefined();
  });

  it('enforces ORGANIZATION_SETTINGS_MANAGE (ADMIN active only), cross-org isolation, and NotFound for missing org', async () => {
    await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Org A error',
    });
    await service.recordTechnicalLog({
      organizationId: ORG_B_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Org B secret error',
    });
    await service.recordTechnicalLog({
      level: TECHNICAL_LOG_LEVELS.INFO,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Global pre-login event',
    });

    // MANAGER, MEMBER, SUSPENDED ADMIN, and cross-org ADMIN are all denied
    await expect(service.listTechnicalLogs(MANAGER_USER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.listTechnicalLogs(MEMBER_USER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.listTechnicalLogs(SUSPENDED_ADMIN_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.listTechnicalLogs(ORG_B_ADMIN_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );

    await expect(service.getDiagnosticsSnapshot(MANAGER_USER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.purgeExpiredLogs(MEMBER_USER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.exportDiagnosticsJson(MANAGER_USER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.getDiagnosticsSnapshot(ADMIN_USER_ID, MISSING_ORG_ID)).rejects.toThrow(
      NotFoundError,
    );

    // Active ADMIN of Org A sees strictly Org A by default
    const orgAPage = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(orgAPage.total).toBe(1);
    expect(orgAPage.items[0]?.message).toBe('Org A error');

    // includeGlobalScope includes __GLOBAL__ but never Org B
    const orgAWithGlobal = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID, {
      includeGlobalScope: true,
    });
    expect(orgAWithGlobal.total).toBe(2);
    expect(orgAWithGlobal.items.some((entry) => entry.organizationId === ORG_B_ID)).toBe(false);

    const snapshot = await service.getDiagnosticsSnapshot(ADMIN_USER_ID, ORG_A_ID);
    expect(snapshot).toMatchObject({
      appVersion: '0.1.0',
      environment: 'test',
      databaseName: MONITORING_DATABASE_NAME,
      schemaVersion: 2,
      mswActive: true,
      serviceWorkerStatus: 'BYPASSED_MSW',
      persistenceMode: 'INDEXEDDB',
      totalLogsInScope: 1,
      globalLogsCount: 1,
      retentionDays: 30,
      maxRecords: 2000,
      capturedAt: fixedNow,
    });
  });

  it('purges expired logs and exports deterministic JSON diagnostics with AuditEvents', async () => {
    await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Old expired log',
      occurredAt: asIsoDateTime('2026-10-15T10:00:00.000Z'),
    });
    await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      message: 'Recent active log',
      occurredAt: asIsoDateTime('2026-11-28T10:00:00.000Z'),
      context: { apiKey: 'should-stay-redacted' },
    });

    const purgeResult = await service.purgeExpiredLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(purgeResult).toEqual({
      expiredDeletedCount: 1,
      organizationDeletedCount: 0,
      globalDeletedCount: 0,
      totalDeletedCount: 1,
      purgedAt: fixedNow,
      persistenceMode: 'INDEXEDDB',
    });

    const exportEnvelope = await service.exportDiagnosticsJson(ADMIN_USER_ID, ORG_A_ID);
    expect(exportEnvelope.formatVersion).toBe(MONITORING_EXPORT_FORMAT_VERSION);
    expect(exportEnvelope.exportedAt).toBe(fixedNow);
    expect(exportEnvelope.organizationId).toBe(ORG_A_ID);
    expect(exportEnvelope.totalLogs).toBe(1);
    expect(exportEnvelope.logs[0]?.message).toBe('Recent active log');
    expect(exportEnvelope.logs[0]?.context).toEqual({ apiKey: REDACTED_VALUE });
    expect(exportEnvelope.diagnostics.capturedAt).toBe(fixedNow);

    expect(recordedAudits).toHaveLength(2);
    expect(recordedAudits[0]?.category).toBe('SYSTEM');
    expect(recordedAudits[0]?.eventType).toBe('monitoring.logs.purged');
    expect(recordedAudits[1]?.category).toBe('EXPORT');
    expect(recordedAudits[1]?.eventType).toBe('monitoring.diagnostics.exported');
  });
});
