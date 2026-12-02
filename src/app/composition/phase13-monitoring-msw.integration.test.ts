import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { setupServer, type SetupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MONITORING_DATABASE_NAME,
  MONITORING_EXPORT_FORMAT_VERSION,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  type MonitoringDiagnosticsSnapshot,
  type PurgeMonitoringLogsResult,
  type TechnicalLogEntry,
  type TechnicalLogExportEnvelope,
} from '@/modules/monitoring';
import { ensureMonitoringDatabaseOpen } from '@/modules/monitoring/infrastructure/persistence/monitoring-database';
import { AuthorizationError } from '@/shared/errors';
import { HTTP_HEADERS } from '@/shared/http';
import {
  MEMBERSHIP_STATUSES,
  asIsoDateTime,
  asOrganizationId,
  asUserId,
  type OrganizationId,
  type PaginatedResult,
} from '@/shared/kernel';
import { REDACTED_VALUE, createLogger, createMemoryLogSink } from '@/shared/logging';
import { PMS_DATABASE_NAME, ensureDatabaseOpen } from '@/shared/persistence';
import {
  DEMO_ADMIN_USER_ID,
  DEMO_MANAGER_USER_ID,
  DEMO_MEMBER_USER_ID,
  DEMO_ORG_ID,
  DEMO_PROJECT_ID,
  createAppContainer,
  createCompositeMonitoringLogSink,
  createMswHandlers,
  type AppCompositionContainer,
} from './index';

const FIXED_NOW = asIsoDateTime('2026-12-01T12:00:00.000Z');
const OTHER_ORG_ID = asOrganizationId('99999999-9999-4999-8999-999999999901');

function headersFor(actorUserId?: string): Record<string, string> {
  return {
    ...(actorUserId !== undefined ? { [HTTP_HEADERS.ACTOR_USER_ID]: actorUserId } : {}),
    [HTTP_HEADERS.CORRELATION_ID]: crypto.randomUUID(),
    'content-type': 'application/json',
  };
}

describe('Phase 13 — MonitoringDatabase, Composite LogSink & MSW v2 §16 Integration', () => {
  let server: SetupServer;
  let container: AppCompositionContainer;
  let activeOrganizationScope: OrganizationId | null;
  let clockMs: number;

  beforeAll(() => {
    server = setupServer();
    server.listen({ onUnhandledRequest: 'error' });
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(async () => {
    activeOrganizationScope = null;
    clockMs = Date.parse(FIXED_NOW);
    const nowFn = () => {
      clockMs += 1000;
      return asIsoDateTime(new Date(clockMs).toISOString());
    };

    const idbFactory = new IDBFactory();
    const memorySink = createMemoryLogSink();

    container = createAppContainer({
      logSink: memorySink,
      resolveActiveOrganizationId: () => activeOrganizationScope,
      isMswActive: () => true,
      getServiceWorkerStatus: () => 'BYPASSED_MSW',
      dbOptions: {
        databaseName: `${PMS_DATABASE_NAME}_f13_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      },
      monitoringDbOptions: {
        databaseName: `${MONITORING_DATABASE_NAME}_f13_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      },
      now: nowFn,
    });

    await ensureDatabaseOpen(container.db);
    await ensureMonitoringDatabaseOpen(container.monitoringDb);
    await container.seedDemoOrganization(FIXED_NOW);

    server.use(
      ...createMswHandlers({
        db: container.db,
        monitoringDb: container.monitoringDb,
        technicalLogRepository: container.monitoringRepository,
        repositories: container.repositories,
        transactionPort: container.transactionPort,
        eventBus: container.eventBus,
        simulationController: container.simulationController,
        attachmentBlobStore: container.attachmentBlobStore,
        services: container.services,
        now: nowFn,
      }),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    server.resetHandlers();
    container.simulationController.clearRules();
    if (container.monitoringDb.isOpen()) {
      container.monitoringDb.close();
    }
    await container.monitoringDb.delete();

    if (container.db.isOpen()) {
      container.db.close();
    }
    await container.db.delete();
  });

  it('captures warn/error/tagged-technical logs via composite LogSink with redaction, active org scope, and non-reentrant quota fallback', async () => {
    const baseSink = createMemoryLogSink();
    const compositeSink = createCompositeMonitoringLogSink({
      baseSink,
      repository: container.monitoringRepository,
      resolveActiveOrganizationId: () => activeOrganizationScope,
      now: () => FIXED_NOW,
    });
    const wiredLogger = createLogger({ minLevel: 'info', sink: compositeSink });

    // Ordinary info log must forward to baseSink ONLY (not persisted as technical log)
    wiredLogger.info('ui.navigation', { route: '/projects' });

    // Pre-login warn -> persisted under __GLOBAL__ with redacted secret
    wiredLogger.warn('auth.session.warning Authorization: Bearer super-secret-jwt', {
      token: 'raw-token',
      routePath: '/login',
    });

    // Active org error -> persisted under DEMO_ORG_ID with redacted nested credentials
    activeOrganizationScope = DEMO_ORG_ID;
    wiredLogger.error('persistence.save.failed', {
      source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      password: 'plain-password',
      error: { name: 'WriteError', stack: 'WriteError token=abc123\n  at repo.ts:42' },
    });

    // Technical info explicitly tagged with PWA source -> persisted
    wiredLogger.info('pwa.sw.bypassed_msw', {
      source: TECHNICAL_LOG_SOURCES.PWA,
    });

    await compositeSink.flush();

    expect(baseSink.getEntries()).toHaveLength(4);

    const globalLogs = await container.monitoringRepository.listAllByScope([
      GLOBAL_MONITORING_SCOPE_KEY,
    ]);
    expect(globalLogs).toHaveLength(1);
    expect(globalLogs[0]?.level).toBe(TECHNICAL_LOG_LEVELS.WARN);
    expect(globalLogs[0]?.message).toContain(`Bearer ${REDACTED_VALUE}`);
    expect(globalLogs[0]?.context).toEqual({
      token: REDACTED_VALUE,
      routePath: '/login',
    });

    const orgLogs = await container.monitoringRepository.listAllByScope([DEMO_ORG_ID]);
    expect(orgLogs).toHaveLength(2);
    const errorLog = orgLogs.find((item) => item.level === TECHNICAL_LOG_LEVELS.ERROR);
    expect(errorLog?.source).toBe(TECHNICAL_LOG_SOURCES.PERSISTENCE);
    expect(errorLog?.errorName).toBe('WriteError');
    expect(errorLog?.stackSummary).toContain(`token=${REDACTED_VALUE}`);
    expect(errorLog?.context).toMatchObject({ password: REDACTED_VALUE });

    // Trigger QuotaExceededError during capture: must switch to MEMORY_FALLBACK without throwing
    const quotaError = new Error('QuotaExceededError');
    quotaError.name = 'QuotaExceededError';
    vi.spyOn(container.monitoringDb.technicalLogs, 'add').mockRejectedValue(quotaError);

    expect(() => {
      wiredLogger.error('storage.quota.hit', {
        source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      });
    }).not.toThrow();

    await compositeSink.flush();
    expect(container.monitoringRepository.getPersistenceMode()).toBe('MEMORY_FALLBACK');
    const orgLogsAfterQuota = await container.monitoringRepository.listAllByScope([DEMO_ORG_ID]);
    expect(orgLogsAfterQuota.some((item) => item.message === 'storage.quota.hit')).toBe(true);

    // Business data in pms_local_db must remain 100% untouched on QuotaExceededError
    const demoOrg = await container.repositories.organizations.organizations.findById(DEMO_ORG_ID);
    const demoProject = await container.repositories.projects.projects.findById(
      DEMO_ORG_ID,
      DEMO_PROJECT_ID,
    );
    expect(demoOrg?.id).toBe(DEMO_ORG_ID);
    expect(demoProject?.id).toBe(DEMO_PROJECT_ID);

    // Diagnostics endpoint reflects MEMORY_FALLBACK mode
    const diagFallbackRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/diagnostics`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(diagFallbackRes.status).toBe(200);
    const diagFallbackJson = (await diagFallbackRes.json()) as {
      data: MonitoringDiagnosticsSnapshot;
    };
    expect(diagFallbackJson.data.persistenceMode).toBe('MEMORY_FALLBACK');
  });

  it('exposes MSW v2 §16 endpoints with ADMIN-only RBAC, client-logs beacon, purge-expired, and export audit', async () => {
    // 1. Pre-login client log via POST /api/v1/monitoring/client-logs (no actor header required)
    const preLoginResponse = await fetch('http://localhost/api/v1/monitoring/client-logs', {
      method: 'POST',
      headers: headersFor(),
      body: JSON.stringify({
        level: TECHNICAL_LOG_LEVELS.WARN,
        source: TECHNICAL_LOG_SOURCES.PWA,
        message: 'Manifest icon slow load',
        routePath: '/login',
        context: { apiKey: 'secret-key-123' },
      }),
    });
    expect(preLoginResponse.status).toBe(201);
    const preLoginJson = (await preLoginResponse.json()) as { data: TechnicalLogEntry };
    expect(preLoginJson.data.organizationScopeKey).toBe(GLOBAL_MONITORING_SCOPE_KEY);
    expect(preLoginJson.data.context).toEqual({ apiKey: REDACTED_VALUE });

    // 2. Organization-scoped client log via header x-organization-id
    const orgClientLogResponse = await fetch('http://localhost/api/v1/monitoring/client-logs', {
      method: 'POST',
      headers: {
        ...headersFor(DEMO_ADMIN_USER_ID),
        [HTTP_HEADERS.ORGANIZATION_ID]: DEMO_ORG_ID,
      },
      body: JSON.stringify({
        level: TECHNICAL_LOG_LEVELS.ERROR,
        source: TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
        message: 'Board panel crashed',
        routePath: '/projects/demo/board',
        errorName: 'TypeError',
      }),
    });
    expect(orgClientLogResponse.status).toBe(201);
    const orgClientLogJson = (await orgClientLogResponse.json()) as { data: TechnicalLogEntry };
    expect(orgClientLogJson.data.organizationScopeKey).toBe(DEMO_ORG_ID);

    // 3. Seed an expired log (> 30 days) for DEMO_ORG_ID
    await container.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Expired network glitch',
      occurredAt: asIsoDateTime('2026-10-01T10:00:00.000Z'),
    });

    // 4. Conflicting x-organization-id header vs body -> 403 AuthorizationError
    const conflictHeaderResponse = await fetch('http://localhost/api/v1/monitoring/client-logs', {
      method: 'POST',
      headers: {
        ...headersFor(),
        [HTTP_HEADERS.ORGANIZATION_ID]: DEMO_ORG_ID,
      },
      body: JSON.stringify({
        organizationId: OTHER_ORG_ID,
        level: TECHNICAL_LOG_LEVELS.ERROR,
        source: TECHNICAL_LOG_SOURCES.LOGGER,
        message: 'Mismatch org',
      }),
    });
    expect(conflictHeaderResponse.status).toBe(403);

    // 5. RBAC enforcement: unauthenticated (401), MANAGER (403), MEMBER (403)
    const unauthRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/diagnostics`,
      { headers: headersFor() },
    );
    expect(unauthRes.status).toBe(401);

    const managerRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs`,
      { headers: headersFor(DEMO_MANAGER_USER_ID) },
    );
    expect(managerRes.status).toBe(403);

    const memberRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export`,
      { headers: headersFor(DEMO_MEMBER_USER_ID) },
    );
    expect(memberRes.status).toBe(403);

    // 6. ADMIN diagnostics snapshot
    const diagRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/diagnostics`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(diagRes.status).toBe(200);
    const diagJson = (await diagRes.json()) as { data: MonitoringDiagnosticsSnapshot };
    expect(diagJson.data.databaseName).toBe(MONITORING_DATABASE_NAME);
    expect(diagJson.data.schemaVersion).toBe(2);
    expect(diagJson.data.mswActive).toBe(true);
    expect(diagJson.data.serviceWorkerStatus).toBe('BYPASSED_MSW');
    expect(diagJson.data.totalLogsInScope).toBe(2);
    expect(diagJson.data.globalLogsCount).toBe(1);

    // 7. ADMIN list logs with filters & includeGlobalScope
    const logsRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs?includeGlobalScope=true&page=1&pageSize=10`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as { data: PaginatedResult<TechnicalLogEntry> };
    expect(logsJson.data.total).toBe(3);

    // 8. ADMIN purge expired logs
    const purgeRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs/purge-expired`,
      {
        method: 'POST',
        headers: headersFor(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({}),
      },
    );
    expect(purgeRes.status).toBe(200);
    const purgeJson = (await purgeRes.json()) as { data: PurgeMonitoringLogsResult };
    expect(purgeJson.data.expiredDeletedCount).toBe(1);
    expect(purgeJson.data.totalDeletedCount).toBe(1);

    // 9. ADMIN export diagnostics JSON
    const exportRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export?includeGlobalScope=false`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as { data: TechnicalLogExportEnvelope };
    expect(exportJson.data.formatVersion).toBe(MONITORING_EXPORT_FORMAT_VERSION);
    expect(exportJson.data.totalLogs).toBe(1);
    expect(exportJson.data.logs[0]?.message).toBe('Board panel crashed');

    // Verify AuditEvents recorded in pms_local_db
    const auditPage = await container.repositories.audit.auditEvents.listByOrganization(
      DEMO_ORG_ID,
      { page: 1, pageSize: 50 },
    );
    const eventTypes = auditPage.items.map((item) => item.eventType);
    expect(eventTypes).toContain('monitoring.logs.purged');
    expect(eventTypes).toContain('monitoring.diagnostics.exported');
  });

  it('enforces full HTTP 401, 403, and 422 error matrix across MSW v2 §16 monitoring endpoints', async () => {
    // 401 Unauthenticated on every administrative monitoring endpoint
    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/diagnostics`, {
          headers: headersFor(),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs`, {
          headers: headersFor(),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(
          `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs/purge-expired`,
          { method: 'POST', headers: headersFor(), body: JSON.stringify({}) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export`, {
          headers: headersFor(),
        })
      ).status,
    ).toBe(401);

    // 403 Forbidden for MANAGER and MEMBER across all 4 endpoints
    for (const nonAdminId of [DEMO_MANAGER_USER_ID, DEMO_MEMBER_USER_ID]) {
      expect(
        (
          await fetch(
            `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/diagnostics`,
            { headers: headersFor(nonAdminId) },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs`, {
            headers: headersFor(nonAdminId),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(
            `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs/purge-expired`,
            { method: 'POST', headers: headersFor(nonAdminId), body: JSON.stringify({}) },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export`, {
            headers: headersFor(nonAdminId),
          })
        ).status,
      ).toBe(403);
    }

    // 422 ValidationError on malformed payloads and invalid query parameters
    expect(
      (
        await fetch('http://localhost/api/v1/monitoring/client-logs', {
          method: 'POST',
          headers: headersFor(),
          body: JSON.stringify({
            level: TECHNICAL_LOG_LEVELS.ERROR,
            source: TECHNICAL_LOG_SOURCES.LOGGER,
            message: '   ',
          }),
        })
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch('http://localhost/api/v1/monitoring/client-logs', {
          method: 'POST',
          headers: headersFor(),
          body: JSON.stringify(['invalid-array']),
        })
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch(
          `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs?fromOccurredAt=not-an-iso-date`,
          { headers: headersFor(DEMO_ADMIN_USER_ID) },
        )
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs?page=0`, {
          headers: headersFor(DEMO_ADMIN_USER_ID),
        })
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch(
          `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs/purge-expired`,
          {
            method: 'POST',
            headers: headersFor(DEMO_ADMIN_USER_ID),
            body: JSON.stringify({ unexpectedStrictField: true }),
          },
        )
      ).status,
    ).toBe(422);

    expect(
      (
        await fetch(
          `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export?level=UNKNOWN`,
          { headers: headersFor(DEMO_ADMIN_USER_ID) },
        )
      ).status,
    ).toBe(422);
  });

  it('isolates demo organization vs real organization and preserves __GLOBAL__ scope boundary', async () => {
    const realAdminId = asUserId('88888888-8888-4888-8888-888888888801');
    await container.repositories.users.users.save({
      id: realAdminId,
      email: 'real-org-admin@example.com',
      displayName: 'Real Org Admin',
      acceptedTermsAt: FIXED_NOW,
      emailVerifiedSimulated: true,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const realOrgResult = await container.services.organizations.createOrganization(realAdminId, {
      name: 'Organização Real Isolada',
      slug: 'real-isolated-org',
    });
    const realOrgId = realOrgResult.organization.id;

    await container.services.monitoring.recordTechnicalLog({
      organizationId: DEMO_ORG_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Demo-only technical log',
      context: { cookie: 'demo-cookie-secret', authorization: 'Bearer demo-jwt' },
    });
    await container.services.monitoring.recordTechnicalLog({
      organizationId: realOrgId,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.PERSISTENCE,
      message: 'Real-org-only technical log',
      context: { password: 'real-org-password', token: 'real-org-token' },
    });
    await container.services.monitoring.recordTechnicalLog({
      organizationId: null,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Pre-login __GLOBAL__ log',
    });

    // Cross-org access is strictly denied (403) in both directions
    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${realOrgId}/monitoring/logs`, {
          headers: headersFor(DEMO_ADMIN_USER_ID),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs`, {
          headers: headersFor(realAdminId),
        })
      ).status,
    ).toBe(403);

    // Demo ADMIN with includeGlobalScope=true sees Demo + __GLOBAL__, never Real Org
    const demoLogsRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs?includeGlobalScope=true`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(demoLogsRes.status).toBe(200);
    const demoLogsJson = (await demoLogsRes.json()) as { data: PaginatedResult<TechnicalLogEntry> };
    expect(demoLogsJson.data.items.map((item) => item.message)).toEqual([
      'Pre-login __GLOBAL__ log',
      'Demo-only technical log',
    ]);
    expect(demoLogsJson.data.items.some((item) => item.organizationId === realOrgId)).toBe(false);

    // Real ADMIN with includeGlobalScope=false sees ONLY Real Org (not Demo, not __GLOBAL__)
    const realExportRes = await fetch(
      `http://localhost/api/v1/organizations/${realOrgId}/monitoring/export?includeGlobalScope=false`,
      { headers: headersFor(realAdminId) },
    );
    expect(realExportRes.status).toBe(200);
    const realExportJson = (await realExportRes.json()) as { data: TechnicalLogExportEnvelope };
    expect(realExportJson.data.totalLogs).toBe(1);
    expect(realExportJson.data.logs[0]?.message).toBe('Real-org-only technical log');
    expect(realExportJson.data.logs[0]?.context).toEqual({
      password: REDACTED_VALUE,
      token: REDACTED_VALUE,
    });

    // Purging Demo org scope with includeGlobalScope=false preserves __GLOBAL__ and Real Org logs
    const purgeDemoOnlyRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs/purge-expired`,
      {
        method: 'POST',
        headers: headersFor(DEMO_ADMIN_USER_ID),
        body: JSON.stringify({ purgeOrganizationScope: true, includeGlobalScope: false }),
      },
    );
    expect(purgeDemoOnlyRes.status).toBe(200);
    const purgeDemoOnlyJson = (await purgeDemoOnlyRes.json()) as {
      data: PurgeMonitoringLogsResult;
    };
    expect(purgeDemoOnlyJson.data.organizationDeletedCount).toBe(1);
    expect(purgeDemoOnlyJson.data.globalDeletedCount).toBe(0);

    expect(await container.monitoringRepository.countByScope(DEMO_ORG_ID)).toBe(0);
    expect(await container.monitoringRepository.countByScope(GLOBAL_MONITORING_SCOPE_KEY)).toBe(1);
    expect(await container.monitoringRepository.countByScope(realOrgId)).toBe(1);
  });

  it('DN-08 #2 regression: fails closed across monitoring, help, onboarding, settings, and trash when membershipStatus !== ACTIVE', async () => {
    const members =
      await container.repositories.organizations.organizationMembers.listByOrganization(
        DEMO_ORG_ID,
      );
    const adminMembership = members.find((member) => member.userId === DEMO_ADMIN_USER_ID);
    const memberMembership = members.find((member) => member.userId === DEMO_MEMBER_USER_ID);
    expect(adminMembership).toBeDefined();
    expect(memberMembership).toBeDefined();

    // Set ADMIN to SUSPENDED and MEMBER to REMOVED
    await container.repositories.organizations.organizationMembers.save({
      ...adminMembership!,
      status: MEMBERSHIP_STATUSES.SUSPENDED,
      updatedAt: FIXED_NOW,
    });
    await container.repositories.organizations.organizationMembers.save({
      ...memberMembership!,
      status: MEMBERSHIP_STATUSES.REMOVED,
      updatedAt: FIXED_NOW,
    });

    await expect(
      container.services.monitoring.getDiagnosticsSnapshot(DEMO_ADMIN_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.settings.getEffectivePolicyConfig(DEMO_MEMBER_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.onboarding.getOnboardingState(DEMO_ADMIN_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.help.searchCatalog(DEMO_MEMBER_USER_ID, DEMO_ORG_ID, {}),
    ).rejects.toThrow(AuthorizationError);
    await expect(
      container.services.trash.listTrashItems(DEMO_ADMIN_USER_ID, DEMO_ORG_ID),
    ).rejects.toThrow(AuthorizationError);
  });

  it('DN-04 regression: POST /api/v1/monitoring/client-logs scrubs inline Bearer, password=, token=, cookie= and sessionId= in message and stackSummary across 201 response, Dexie persistence, GET logs, and export', async () => {
    const postRes = await fetch('http://localhost/api/v1/monitoring/client-logs', {
      method: 'POST',
      headers: {
        ...headersFor(DEMO_ADMIN_USER_ID),
        [HTTP_HEADERS.ORGANIZATION_ID]: DEMO_ORG_ID,
      },
      body: JSON.stringify({
        level: TECHNICAL_LOG_LEVELS.ERROR,
        source: TECHNICAL_LOG_SOURCES.NETWORK,
        message:
          'HTTP 500 Authorization: Bearer msw-inline-jwt-secret password=msw-inline-pass token=msw-inline-tok',
        stackSummary:
          'FetchError: cookie=msw-inline-cookie sessionId=msw-inline-sess\n  at fetchClient.ts:33',
        routePath: '/projects',
      }),
    });
    expect(postRes.status).toBe(201);
    const postJson = (await postRes.json()) as { data: TechnicalLogEntry };
    expect(postJson.data.message).toContain(`Bearer ${REDACTED_VALUE}`);
    expect(postJson.data.message).toContain(`password=${REDACTED_VALUE}`);
    expect(postJson.data.message).toContain(`token=${REDACTED_VALUE}`);
    expect(postJson.data.stackSummary).toContain(`cookie=${REDACTED_VALUE}`);
    expect(postJson.data.stackSummary).toContain(`sessionId=${REDACTED_VALUE}`);

    const persistedRaw = await container.monitoringDb.technicalLogs.get(postJson.data.id);
    expect(persistedRaw).toBeDefined();
    expect(persistedRaw?.message).not.toContain('msw-inline-jwt-secret');
    expect(persistedRaw?.message).not.toContain('msw-inline-pass');
    expect(persistedRaw?.message).not.toContain('msw-inline-tok');
    expect(persistedRaw?.stackSummary).not.toContain('msw-inline-cookie');
    expect(persistedRaw?.stackSummary).not.toContain('msw-inline-sess');

    const logsRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/logs?page=1&pageSize=20`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(logsRes.status).toBe(200);
    const logsText = await logsRes.text();

    const exportRes = await fetch(
      `http://localhost/api/v1/organizations/${DEMO_ORG_ID}/monitoring/export?includeGlobalScope=false`,
      { headers: headersFor(DEMO_ADMIN_USER_ID) },
    );
    expect(exportRes.status).toBe(200);
    const exportText = await exportRes.text();

    for (const leakedValue of [
      'msw-inline-jwt-secret',
      'msw-inline-pass',
      'msw-inline-tok',
      'msw-inline-cookie',
      'msw-inline-sess',
    ]) {
      expect(JSON.stringify(postJson)).not.toContain(leakedValue);
      expect(logsText).not.toContain(leakedValue);
      expect(exportText).not.toContain(leakedValue);
    }
  });
});
