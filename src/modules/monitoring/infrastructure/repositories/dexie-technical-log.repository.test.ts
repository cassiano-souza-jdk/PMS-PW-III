import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asCorrelationId, asIsoDateTime, asOrganizationId, asUserId } from '@/shared/kernel';
import {
  PMS_DATABASE_NAME,
  createPmsDatabase,
  ensureDatabaseOpen,
  type PmsDatabase,
} from '@/shared/persistence';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MONITORING_DATABASE_NAME,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  asTechnicalLogId,
  computeLogExpiresAt,
  type TechnicalLogEntry,
} from '../../domain/monitoring';
import {
  createMonitoringDatabase,
  ensureMonitoringDatabaseOpen,
  type MonitoringDatabase,
} from '../persistence/monitoring-database';
import { DexieTechnicalLogRepository } from './dexie-technical-log.repository';

const ORG_A_ID = asOrganizationId('11111111-1111-4111-8111-111111111111');
const ORG_B_ID = asOrganizationId('22222222-2222-4222-8222-222222222222');

function buildLogEntry(overrides: Partial<TechnicalLogEntry> = {}): TechnicalLogEntry {
  const occurredAt = overrides.occurredAt ?? asIsoDateTime('2026-11-15T12:00:00.000Z');
  const organizationId = overrides.organizationId;
  const organizationScopeKey =
    overrides.organizationScopeKey ?? organizationId ?? GLOBAL_MONITORING_SCOPE_KEY;

  return Object.freeze({
    id: overrides.id ?? asTechnicalLogId(crypto.randomUUID()),
    organizationScopeKey,
    ...(organizationId !== undefined ? { organizationId } : {}),
    level: overrides.level ?? TECHNICAL_LOG_LEVELS.ERROR,
    source: overrides.source ?? TECHNICAL_LOG_SOURCES.LOGGER,
    message: overrides.message ?? 'Unexpected error occurred',
    occurredAt,
    expiresAt: overrides.expiresAt ?? computeLogExpiresAt(occurredAt),
    ...(overrides.correlationId !== undefined ? { correlationId: overrides.correlationId } : {}),
    ...(overrides.routePath !== undefined ? { routePath: overrides.routePath } : {}),
    ...(overrides.errorName !== undefined ? { errorName: overrides.errorName } : {}),
    ...(overrides.stackSummary !== undefined ? { stackSummary: overrides.stackSummary } : {}),
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
  });
}

describe('MonitoringDatabase & DexieTechnicalLogRepository (ADR-0017 DN-02)', () => {
  let monitoringDb: MonitoringDatabase;
  let repository: DexieTechnicalLogRepository;
  let pmsDb: PmsDatabase;

  beforeEach(async () => {
    const idbFactory = new IDBFactory();
    monitoringDb = await ensureMonitoringDatabaseOpen(
      createMonitoringDatabase({
        databaseName: `${MONITORING_DATABASE_NAME}_test_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      }),
    );
    repository = new DexieTechnicalLogRepository(monitoringDb);

    pmsDb = await ensureDatabaseOpen(
      createPmsDatabase({
        databaseName: `${PMS_DATABASE_NAME}_test_${crypto.randomUUID()}`,
        indexedDB: idbFactory,
        IDBKeyRange,
      }),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (monitoringDb.isOpen()) {
      monitoringDb.close();
    }
    await monitoringDb.delete();

    if (pmsDb.isOpen()) {
      pmsDb.close();
    }
    await pmsDb.delete();
  });

  it('isolates logs by organizationScopeKey, filters accurately, and sorts newest first', async () => {
    const orgALog1 = buildLogEntry({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      message: 'Network timeout calling /tasks',
      occurredAt: asIsoDateTime('2026-11-10T10:00:00.000Z'),
      correlationId: asCorrelationId('33333333-3333-4333-8333-333333333331'),
    });
    const orgALog2 = buildLogEntry({
      organizationId: ORG_A_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
      message: 'Render boundary caught TypeError',
      errorName: 'TypeError',
      occurredAt: asIsoDateTime('2026-11-12T10:00:00.000Z'),
    });
    const orgBLog = buildLogEntry({
      organizationId: ORG_B_ID,
      level: TECHNICAL_LOG_LEVELS.ERROR,
      source: TECHNICAL_LOG_SOURCES.LOGGER,
      message: 'Org B private log',
      occurredAt: asIsoDateTime('2026-11-13T10:00:00.000Z'),
    });
    const globalLog = buildLogEntry({
      level: TECHNICAL_LOG_LEVELS.INFO,
      source: TECHNICAL_LOG_SOURCES.PWA,
      message: 'Pre-login SW registration skipped',
      occurredAt: asIsoDateTime('2026-11-14T10:00:00.000Z'),
    });

    await repository.append(orgALog1);
    await repository.append(orgALog2);
    await repository.append(orgBLog);
    await repository.append(globalLog);

    expect(await repository.countByScope(ORG_A_ID)).toBe(2);
    expect(await repository.countByScope(ORG_B_ID)).toBe(1);
    expect(await repository.countByScope(GLOBAL_MONITORING_SCOPE_KEY)).toBe(1);

    const orgAPage = await repository.listByScope([ORG_A_ID], {}, { page: 1, pageSize: 10 });
    expect(orgAPage.total).toBe(2);
    expect(orgAPage.items.map((item) => item.id)).toEqual([orgALog2.id, orgALog1.id]);

    const orgAPlusGlobal = await repository.listByScope(
      [ORG_A_ID, GLOBAL_MONITORING_SCOPE_KEY],
      {},
      { page: 1, pageSize: 10 },
    );
    expect(orgAPlusGlobal.total).toBe(3);
    expect(orgAPlusGlobal.items.some((item) => item.id === orgBLog.id)).toBe(false);

    const filtered = await repository.listAllByScope([ORG_A_ID], {
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      searchText: 'timeout',
    });
    expect(filtered).toEqual([orgALog1]);
  });

  it('purges expired logs (> 30 days TTL), purges by scope, and trims overflow keeping newest', async () => {
    const expired1 = buildLogEntry({
      organizationId: ORG_A_ID,
      occurredAt: asIsoDateTime('2026-10-01T10:00:00.000Z'),
    });
    const expired2 = buildLogEntry({
      organizationId: ORG_B_ID,
      occurredAt: asIsoDateTime('2026-10-05T10:00:00.000Z'),
    });
    const active1 = buildLogEntry({
      organizationId: ORG_A_ID,
      occurredAt: asIsoDateTime('2026-11-20T10:00:00.000Z'),
    });
    const active2 = buildLogEntry({
      organizationId: ORG_A_ID,
      occurredAt: asIsoDateTime('2026-11-21T10:00:00.000Z'),
    });
    const active3 = buildLogEntry({
      organizationId: ORG_A_ID,
      occurredAt: asIsoDateTime('2026-11-22T10:00:00.000Z'),
    });

    await repository.append(expired1);
    await repository.append(expired2);
    await repository.append(active1);
    await repository.append(active2);
    await repository.append(active3);

    const purgedCount = await repository.purgeExpired(asIsoDateTime('2026-11-15T00:00:00.000Z'));
    expect(purgedCount).toBe(2);
    expect(await repository.countByScope(ORG_B_ID)).toBe(0);
    expect(await repository.countByScope(ORG_A_ID)).toBe(3);

    const trimmed = await repository.trimOverflow(2);
    expect(trimmed).toBe(1);
    const remaining = await repository.listAllByScope([ORG_A_ID]);
    expect(remaining.map((item) => item.id)).toEqual([active3.id, active2.id]);

    const scopePurged = await repository.purgeByScope(ORG_A_ID);
    expect(scopePurged).toBe(2);
    expect(await repository.countByScope(ORG_A_ID)).toBe(0);
  });

  it('degrades non-destructively to MEMORY_FALLBACK on QuotaExceededError without touching pms_local_db', async () => {
    const preservedUserId = asUserId('99999999-9999-4999-8999-999999999999');
    await pmsDb.users.put({
      id: preservedUserId,
      email: 'business-user@example.com',
      displayName: 'Business User',
      acceptedTermsAt: '2026-11-01T00:00:00.000Z',
      emailVerifiedSimulated: true,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });

    const boundedRepo = new DexieTechnicalLogRepository(monitoringDb, 2);
    const initialEntry = buildLogEntry({
      organizationId: ORG_A_ID,
      message: 'Saved in IndexedDB before quota',
      occurredAt: asIsoDateTime('2026-11-20T10:00:00.000Z'),
    });
    await boundedRepo.append(initialEntry);
    expect(boundedRepo.getPersistenceMode()).toBe('INDEXEDDB');

    const quotaError = new Error('Storage quota has been exceeded');
    quotaError.name = 'QuotaExceededError';
    vi.spyOn(monitoringDb.technicalLogs, 'add').mockRejectedValue(quotaError);

    const fallback1 = buildLogEntry({
      organizationId: ORG_A_ID,
      message: 'Fallback 1',
      occurredAt: asIsoDateTime('2026-11-21T10:00:00.000Z'),
    });
    const fallback2 = buildLogEntry({
      organizationId: ORG_A_ID,
      message: 'Fallback 2',
      occurredAt: asIsoDateTime('2026-11-22T10:00:00.000Z'),
    });
    const fallback3 = buildLogEntry({
      organizationId: ORG_A_ID,
      message: 'Fallback 3',
      occurredAt: asIsoDateTime('2026-11-23T10:00:00.000Z'),
    });

    await expect(boundedRepo.append(fallback1)).resolves.toBeUndefined();
    expect(boundedRepo.getPersistenceMode()).toBe('MEMORY_FALLBACK');

    await boundedRepo.append(fallback2);
    await boundedRepo.append(fallback3);

    const listed = await boundedRepo.listAllByScope([ORG_A_ID]);
    // Circular memory buffer capped at 2 keeps fallback3 & fallback2, plus preserved IndexedDB entry
    expect(listed.map((item) => item.id)).toEqual([fallback3.id, fallback2.id, initialEntry.id]);

    // Business data in pms_local_db must remain 100% untouched
    const businessUser = await pmsDb.users.get(preservedUserId);
    expect(businessUser).toBeDefined();
    expect(businessUser?.email).toBe('business-user@example.com');
  });
});
