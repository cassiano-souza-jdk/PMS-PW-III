import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors';
import { asIsoDateTime, asOrganizationId } from '@/shared/kernel';
import {
  GLOBAL_MONITORING_SCOPE_KEY,
  MAX_TECHNICAL_LOG_RECORDS,
  MONITORING_DATABASE_NAME,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_RETENTION_DAYS,
  TECHNICAL_LOG_SOURCES,
  asTechnicalLogId,
  assertValidMonitoringQueryFilters,
  computeLogExpiresAt,
  isTechnicalLogExpired,
  isTechnicalLogLevel,
  isTechnicalLogSource,
  resolveOrganizationScopeKey,
  selectExpiredTechnicalLogs,
  truncateSafeText,
} from './monitoring';

const ORG_ID = asOrganizationId('11111111-1111-4111-8111-111111111111');
const LOG_ID_1 = asTechnicalLogId('22222222-2222-4222-8222-222222222221');
const LOG_ID_2 = asTechnicalLogId('22222222-2222-4222-8222-222222222222');

describe('Monitoring Domain — Constants, Retention TTL & Pure Helpers (ADR-0017)', () => {
  it('fixes isolated database name, 30-day retention and record cap constants', () => {
    expect(MONITORING_DATABASE_NAME).toBe('pms_monitoring_db');
    expect(TECHNICAL_LOG_RETENTION_DAYS).toBe(30);
    expect(MAX_TECHNICAL_LOG_RECORDS).toBe(2000);
    expect(GLOBAL_MONITORING_SCOPE_KEY).toBe('__GLOBAL__');

    expect(isTechnicalLogLevel(TECHNICAL_LOG_LEVELS.ERROR)).toBe(true);
    expect(isTechnicalLogLevel('TRACE')).toBe(false);
    expect(isTechnicalLogSource(TECHNICAL_LOG_SOURCES.PWA)).toBe(true);
    expect(isTechnicalLogSource('EXTERNAL')).toBe(false);
  });

  it('computes 30-day TTL expiration and selects expired technical logs accurately', () => {
    const occurredAt = asIsoDateTime('2026-11-01T10:00:00.000Z');
    const expiresAt = computeLogExpiresAt(occurredAt);
    expect(expiresAt).toBe('2026-12-01T10:00:00.000Z');

    const beforeExpiry = asIsoDateTime('2026-12-01T09:59:59.000Z');
    const exactExpiry = asIsoDateTime('2026-12-01T10:00:00.000Z');
    const laterDate = asIsoDateTime('2026-12-10T10:00:00.000Z');

    expect(isTechnicalLogExpired({ expiresAt }, beforeExpiry)).toBe(false);
    expect(isTechnicalLogExpired({ expiresAt }, exactExpiry)).toBe(true);
    expect(isTechnicalLogExpired({ expiresAt }, laterDate)).toBe(true);

    const freshLog = {
      id: LOG_ID_2,
      expiresAt: computeLogExpiresAt(asIsoDateTime('2026-11-20T10:00:00.000Z')),
    };
    const expiredLog = {
      id: LOG_ID_1,
      expiresAt,
    };

    const expiredSelection = selectExpiredTechnicalLogs([expiredLog, freshLog], exactExpiry);
    expect(expiredSelection).toEqual([expiredLog]);
    expect(Object.isFrozen(expiredSelection)).toBe(true);

    expect(() => computeLogExpiresAt(occurredAt, 0)).toThrow(ValidationError);
    expect(() => computeLogExpiresAt(occurredAt, -1)).toThrow(ValidationError);
  });

  it('resolves organizationScopeKey without optional undefined fields and truncates text safely', () => {
    expect(resolveOrganizationScopeKey()).toBe('__GLOBAL__');
    expect(resolveOrganizationScopeKey(null)).toBe('__GLOBAL__');
    expect(resolveOrganizationScopeKey(ORG_ID)).toBe(ORG_ID);
    expect(() =>
      resolveOrganizationScopeKey('invalid-org-id' as ReturnType<typeof asOrganizationId>),
    ).toThrow(ValidationError);

    expect(truncateSafeText('short', 10)).toBe('short');
    expect(truncateSafeText('exact-ten!', 10)).toBe('exact-ten!');
    expect(truncateSafeText('12345678901', 10)).toBe('1234567...');
    expect(truncateSafeText('abcdef', 3)).toBe('abc');
    expect(() => truncateSafeText('abc', 0)).toThrow(ValidationError);
  });

  it('validates and normalizes TechnicalLogFilters and rejects inverted date ranges or invalid enums', () => {
    const valid = assertValidMonitoringQueryFilters({
      level: TECHNICAL_LOG_LEVELS.WARN,
      source: TECHNICAL_LOG_SOURCES.NETWORK,
      searchText: '  timeout  ',
      includeGlobalScope: true,
      fromOccurredAt: asIsoDateTime('2026-11-01T00:00:00.000Z'),
      toOccurredAt: asIsoDateTime('2026-11-30T23:59:59.000Z'),
    });

    expect(valid).toEqual({
      level: 'WARN',
      source: 'NETWORK',
      searchText: 'timeout',
      includeGlobalScope: true,
      fromOccurredAt: '2026-11-01T00:00:00.000Z',
      toOccurredAt: '2026-11-30T23:59:59.000Z',
    });
    expect(Object.isFrozen(valid)).toBe(true);

    expect(() =>
      assertValidMonitoringQueryFilters({
        level: 'DEBUG' as typeof TECHNICAL_LOG_LEVELS.INFO,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      assertValidMonitoringQueryFilters({
        source: 'UNKNOWN' as typeof TECHNICAL_LOG_SOURCES.LOGGER,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      assertValidMonitoringQueryFilters({
        searchText: 'x'.repeat(201),
      }),
    ).toThrow(ValidationError);

    expect(() =>
      assertValidMonitoringQueryFilters({
        fromOccurredAt: asIsoDateTime('2026-12-02T00:00:00.000Z'),
        toOccurredAt: asIsoDateTime('2026-12-01T00:00:00.000Z'),
      }),
    ).toThrow(ValidationError);
  });
});
