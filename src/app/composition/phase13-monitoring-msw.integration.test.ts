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
import { HTTP_HEADERS } from '@/shared/http';
import {
  asIsoDateTime,
  asOrganizationId,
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

    // 4. Conflicting x-organization-id header vs body -> 422 ValidationError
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
});
