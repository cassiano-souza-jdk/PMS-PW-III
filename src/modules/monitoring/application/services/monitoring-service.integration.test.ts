import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GRANT_STATUSES,
  PERMISSION_CODES,
  PERMISSION_SCOPE_TYPES,
  asDenyRuleId,
  type ExplicitDenyRule,
  type PermissionGrant,
} from '@/modules/authorization';
import { AuthorizationError, NotFoundError, ValidationError } from '@/shared/errors';
import {
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  asCorrelationId,
  asGrantId,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  assertActiveOrganizationMembership,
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
  asTechnicalLogId,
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
const REMOVED_ADMIN_ID = asUserId('33333333-3333-4333-8333-333333333307');
const EXPLICIT_DENY_ADMIN_ID = asUserId('33333333-3333-4333-8333-333333333308');
const GRANTED_MEMBER_ID = asUserId('33333333-3333-4333-8333-333333333309');
const MISSING_ORG_ID = asOrganizationId('44444444-4444-4444-8444-444444444444');

function buildProfile(
  organizationId: OrganizationId,
  userId: UserId,
  role: OrganizationRole,
  membershipStatus: MembershipStatus = MEMBERSHIP_STATUSES.ACTIVE,
  overrides: {
    readonly grants?: readonly PermissionGrant[];
    readonly explicitDenies?: readonly ExplicitDenyRule[];
  } = {},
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
    grants: overrides.grants ?? [],
    explicitDenies: overrides.explicitDenies ?? [],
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
      [
        `${ORG_A_ID}:${REMOVED_ADMIN_ID}`,
        buildProfile(
          ORG_A_ID,
          REMOVED_ADMIN_ID,
          ORGANIZATION_ROLES.ADMIN,
          MEMBERSHIP_STATUSES.REMOVED,
        ),
      ],
      [
        `${ORG_A_ID}:${EXPLICIT_DENY_ADMIN_ID}`,
        buildProfile(
          ORG_A_ID,
          EXPLICIT_DENY_ADMIN_ID,
          ORGANIZATION_ROLES.ADMIN,
          MEMBERSHIP_STATUSES.ACTIVE,
          {
            explicitDenies: [
              {
                id: asDenyRuleId('66666666-6666-4666-8666-666666666601'),
                organizationId: ORG_A_ID,
                targetUserId: EXPLICIT_DENY_ADMIN_ID,
                permission: PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
                scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
                createdByUserId: ADMIN_USER_ID,
                createdAt: fixedNow,
                reason: 'Security freeze on monitoring settings',
              },
            ],
          },
        ),
      ],
      [
        `${ORG_A_ID}:${GRANTED_MEMBER_ID}`,
        buildProfile(
          ORG_A_ID,
          GRANTED_MEMBER_ID,
          ORGANIZATION_ROLES.MEMBER,
          MEMBERSHIP_STATUSES.ACTIVE,
          {
            grants: [
              {
                id: asGrantId('66666666-6666-4666-8666-666666666602'),
                organizationId: ORG_A_ID,
                granteeUserId: GRANTED_MEMBER_ID,
                permission: PERMISSION_CODES.ORGANIZATION_SETTINGS_MANAGE,
                scopeType: PERMISSION_SCOPE_TYPES.ORGANIZATION,
                grantedByUserId: ADMIN_USER_ID,
                grantedByRole: ORGANIZATION_ROLES.ADMIN,
                grantedByHasSpecialAuthority: true,
                grantedAt: fixedNow,
                status: GRANT_STATUSES.ACTIVE,
                reason: 'Attempted escalation to admin-only permission',
              },
            ],
          },
        ),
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
    vi.restoreAllMocks();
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

  it('enforces exact 30-day TTL boundary on purgeExpiredLogs without deleting valid org or __GLOBAL__ logs', async () => {
    // Exactly 30 days before fixedNow (2026-12-01T12:00:00.000Z) -> expiresAt === fixedNow -> expired
    const exactBoundaryExpired = await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Boundary expired at 30d',
      occurredAt: asIsoDateTime('2026-11-01T12:00:00.000Z'),
    });
    expect(exactBoundaryExpired.expiresAt).toBe('2026-12-01T12:00:00.000Z');

    // 1 second inside 30-day retention window -> still valid
    const boundaryStillValid = await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.INFO,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Boundary valid at 29d23h59m59s',
      occurredAt: asIsoDateTime('2026-11-01T12:00:01.000Z'),
    });
    expect(boundaryStillValid.expiresAt).toBe('2026-12-01T12:00:01.000Z');

    const validGlobalLog = await service.recordTechnicalLog({
      organizationId: null,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Valid __GLOBAL__ log',
      occurredAt: asIsoDateTime('2026-11-20T12:00:00.000Z'),
    });

    const validOrgBLog = await service.recordTechnicalLog({
      organizationId: ORG_B_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Valid Org B log',
      occurredAt: asIsoDateTime('2026-11-25T12:00:00.000Z'),
    });

    const purgeResult = await service.purgeExpiredLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(purgeResult.expiredDeletedCount).toBe(1);
    expect(purgeResult.totalDeletedCount).toBe(1);

    const orgALogs = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID, {
      includeGlobalScope: true,
    });
    expect(orgALogs.items.map((entry) => entry.id)).toEqual([
      validGlobalLog.id,
      boundaryStillValid.id,
    ]);
    expect(orgALogs.items.some((entry) => entry.id === exactBoundaryExpired.id)).toBe(false);

    const orgBLogs = await service.listTechnicalLogs(ORG_B_ADMIN_ID, ORG_B_ID);
    expect(orgBLogs.items.map((entry) => entry.id)).toEqual([validOrgBLog.id]);
  });

  it('redacts password, token, cookie, authorization, secret, credential and sessionId on persistence, listing, and JSON export', async () => {
    await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Auth request failed',
      context: {
        password: 'raw-password-123',
        token: 'raw-token-456',
        cookie: 'pms_sid=super-secret-cookie',
        authorization: 'Bearer raw-jwt-789',
        secret: 'webhook-signing-secret',
        credential: 'basic-cred-abc',
        sessionId: 'sess-xyz-999',
        refreshToken: 'refresh-tok-000',
        safeHint: 'non-sensitive-diagnostic',
      },
    });

    // Simulate a legacy/unredacted record already stored in IndexedDB to confirm defense-in-depth on read & export
    const rawEntryId = asTechnicalLogId('77777777-7777-4777-8777-777777777701');
    await monitoringDb.technicalLogs.add({
      id: rawEntryId,
      organizationScopeKey: ORG_A_ID,
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Legacy raw entry',
      occurredAt: asIsoDateTime('2026-11-30T10:00:00.000Z'),
      expiresAt: asIsoDateTime('2026-12-30T10:00:00.000Z'),
      context: {
        password: 'legacy-password',
        cookie: 'legacy-cookie',
        authorization: 'Bearer legacy-bearer',
        token: 'legacy-token',
      },
    });

    const listed = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(listed.total).toBe(2);
    for (const item of listed.items) {
      expect(item.context?.password).toBe(REDACTED_VALUE);
      expect(item.context?.token).toBe(REDACTED_VALUE);
      expect(item.context?.cookie).toBe(REDACTED_VALUE);
      expect(item.context?.authorization).toBe(REDACTED_VALUE);
    }

    const exported = await service.exportDiagnosticsJson(ADMIN_USER_ID, ORG_A_ID);
    const serialized = JSON.stringify(exported);
    expect(serialized).not.toContain('raw-password-123');
    expect(serialized).not.toContain('raw-token-456');
    expect(serialized).not.toContain('super-secret-cookie');
    expect(serialized).not.toContain('raw-jwt-789');
    expect(serialized).not.toContain('webhook-signing-secret');
    expect(serialized).not.toContain('basic-cred-abc');
    expect(serialized).not.toContain('sess-xyz-999');
    expect(serialized).not.toContain('refresh-tok-000');
    expect(serialized).not.toContain('legacy-password');
    expect(serialized).not.toContain('legacy-cookie');
    expect(serialized).not.toContain('legacy-bearer');
    expect(serialized).not.toContain('legacy-token');
    expect(serialized).toContain('non-sensitive-diagnostic');
  });

  it('DN-04: redacts inline secrets (Bearer, password=, token=, cookie=, sessionId=) in message and stackSummary before IndexedDB persistence and on legacy reads/exports', async () => {
    const recorded = await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message:
        'Request failed with Authorization: Bearer inline-jwt-secret-001 password=inline-pass-002 token=inline-tok-003',
      stackSummary:
        'NetworkError: cookie=inline-cookie-004 sessionId=inline-sess-005\n  at client.ts:88',
    });

    expect(recorded.message).toContain(`Bearer ${REDACTED_VALUE}`);
    expect(recorded.message).toContain(`password=${REDACTED_VALUE}`);
    expect(recorded.message).toContain(`token=${REDACTED_VALUE}`);
    expect(recorded.message).not.toContain('inline-jwt-secret-001');
    expect(recorded.message).not.toContain('inline-pass-002');
    expect(recorded.message).not.toContain('inline-tok-003');
    expect(recorded.stackSummary).toContain(`cookie=${REDACTED_VALUE}`);
    expect(recorded.stackSummary).toContain(`sessionId=${REDACTED_VALUE}`);
    expect(recorded.stackSummary).not.toContain('inline-cookie-004');
    expect(recorded.stackSummary).not.toContain('inline-sess-005');

    // Confirm raw IndexedDB record in pms_monitoring_db is already scrubbed before storage
    const persistedRaw = await monitoringDb.technicalLogs.get(recorded.id);
    expect(persistedRaw).toBeDefined();
    expect(persistedRaw?.message).not.toContain('inline-jwt-secret-001');
    expect(persistedRaw?.message).not.toContain('inline-pass-002');
    expect(persistedRaw?.message).not.toContain('inline-tok-003');
    expect(persistedRaw?.stackSummary).not.toContain('inline-cookie-004');
    expect(persistedRaw?.stackSummary).not.toContain('inline-sess-005');

    // Insert legacy unredacted record directly into IndexedDB technicalLogs store
    const legacyInlineId = asTechnicalLogId('77777777-7777-4777-8777-777777777702');
    await monitoringDb.technicalLogs.add({
      id: legacyInlineId,
      organizationScopeKey: ORG_A_ID,
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message:
        'Legacy inline leak Bearer legacy-inline-jwt password=legacy-inline-pass token=legacy-inline-tok',
      stackSummary:
        'Error: cookie=legacy-inline-cookie sessionId=legacy-inline-sess\n  at legacy.ts:12',
      occurredAt: asIsoDateTime('2026-11-30T11:00:00.000Z'),
      expiresAt: asIsoDateTime('2026-12-30T11:00:00.000Z'),
    });

    const listed = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(listed.total).toBe(2);
    const legacyListed = listed.items.find((item) => item.id === legacyInlineId);
    expect(legacyListed?.message).toContain(`Bearer ${REDACTED_VALUE}`);
    expect(legacyListed?.message).toContain(`password=${REDACTED_VALUE}`);
    expect(legacyListed?.message).toContain(`token=${REDACTED_VALUE}`);
    expect(legacyListed?.stackSummary).toContain(`cookie=${REDACTED_VALUE}`);
    expect(legacyListed?.stackSummary).toContain(`sessionId=${REDACTED_VALUE}`);

    const exported = await service.exportDiagnosticsJson(ADMIN_USER_ID, ORG_A_ID);
    const serialized = JSON.stringify(exported);
    for (const leakedValue of [
      'inline-jwt-secret-001',
      'inline-pass-002',
      'inline-tok-003',
      'inline-cookie-004',
      'inline-sess-005',
      'legacy-inline-jwt',
      'legacy-inline-pass',
      'legacy-inline-tok',
      'legacy-inline-cookie',
      'legacy-inline-sess',
    ]) {
      expect(serialized).not.toContain(leakedValue);
    }
  });

  it('enforces explicit deny override, denies admin-exclusive grants to MEMBER, degrades safely on QuotaExceededError, and enforces DN-08 #2 fail-closed membershipStatus', async () => {
    // Explicit deny blocks ADMIN; PermissionGrant cannot override adminExclusiveRule for MEMBER
    await expect(service.listTechnicalLogs(EXPLICIT_DENY_ADMIN_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.getDiagnosticsSnapshot(GRANTED_MEMBER_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );

    // DN-08 #2: SUSPENDED, REMOVED, and runtime-omitted membershipStatus fail closed
    await expect(service.listTechnicalLogs(SUSPENDED_ADMIN_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    await expect(service.listTechnicalLogs(REMOVED_ADMIN_ID, ORG_A_ID)).rejects.toThrow(
      AuthorizationError,
    );
    expect(() =>
      assertActiveOrganizationMembership({
        organizationExists: true,
        organizationId: ORG_A_ID,
        profile: {
          organizationId: ORG_A_ID,
          membershipStatus: undefined as unknown as MembershipStatus,
        },
      }),
    ).toThrow(AuthorizationError);

    // Non-destructive QuotaExceededError degradation via MonitoringService
    const quotaError = new Error('QuotaExceededError');
    quotaError.name = 'QuotaExceededError';
    vi.spyOn(monitoringDb.technicalLogs, 'add').mockRejectedValue(quotaError);

    const fallbackEntry = await service.recordTechnicalLog({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      message: 'Buffered in memory during quota error',
    });
    expect(fallbackEntry.message).toBe('Buffered in memory during quota error');

    const diagnostics = await service.getDiagnosticsSnapshot(ADMIN_USER_ID, ORG_A_ID);
    expect(diagnostics.persistenceMode).toBe('MEMORY_FALLBACK');
    expect(diagnostics.totalLogsInScope).toBe(1);

    const listedAfterQuota = await service.listTechnicalLogs(ADMIN_USER_ID, ORG_A_ID);
    expect(listedAfterQuota.items[0]?.id).toBe(fallbackEntry.id);
  });
});
