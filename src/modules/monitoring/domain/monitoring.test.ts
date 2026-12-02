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
  sanitizeInlineSecrets,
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

  it('scrubs inline Bearer tokens and key-value secrets without leaking regex state or altering normal text', () => {
    expect(
      sanitizeInlineSecrets(
        'Request failed with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc-123_~+/=',
      ),
    ).toBe('Request failed with Authorization: Bearer [REDACTED]');

    expect(sanitizeInlineSecrets('Login failed password=superSecret123')).toBe(
      'Login failed password=[REDACTED]',
    );
    expect(sanitizeInlineSecrets('Header token: raw-token-999')).toBe('Header token:[REDACTED]');
    expect(sanitizeInlineSecrets('Payload accessToken="quoted secret value"')).toBe(
      'Payload accessToken=[REDACTED]',
    );
    expect(sanitizeInlineSecrets("Header cookie='abc-cookie-123'")).toBe(
      'Header cookie=[REDACTED]',
    );
    expect(sanitizeInlineSecrets('Trace sessionId=sess_xyz_001, ok')).toBe(
      'Trace sessionId=[REDACTED], ok',
    );

    const multipleSecrets =
      'passwd=p1 secret:s2 refreshToken="r 3" apiKey=\'k4\' privateKey=pk5 credential=cr6 authorization=Basic123 Bearer jwt.part1.part2';
    expect(sanitizeInlineSecrets(multipleSecrets)).toBe(
      'passwd=[REDACTED] secret:[REDACTED] refreshToken=[REDACTED] apiKey=[REDACTED] privateKey=[REDACTED] credential=[REDACTED] authorization=[REDACTED] Bearer [REDACTED]',
    );

    // Stateless invocation across consecutive calls
    expect(sanitizeInlineSecrets('token=first-secret')).toBe('token=[REDACTED]');
    expect(sanitizeInlineSecrets('token=second-secret')).toBe('token=[REDACTED]');

    // Preserves non-sensitive text intact
    const normalMessage = 'Project task #42 saved in 18ms (route=/projects/abc, status=200)';
    expect(sanitizeInlineSecrets(normalMessage)).toBe(normalMessage);

    // Respects custom redactedValue parameter
    expect(sanitizeInlineSecrets('Bearer tok-123 password=abc cookie="x y"', '[MASKED]')).toBe(
      'Bearer [MASKED] password=[MASKED] cookie=[MASKED]',
    );
  });
});
