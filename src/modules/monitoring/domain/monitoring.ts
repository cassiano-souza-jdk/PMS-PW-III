import { ValidationError } from '@/shared/errors';
import {
  asIsoDateTime,
  asOrganizationId,
  assertValidDateRange,
  isIsoDateTime,
  parseBrandedUuid,
  parseIsoDateTimeMs,
  type Brand,
  type CorrelationId,
  type IsoDateTime,
  type OrganizationId,
} from '@/shared/kernel';

export const MONITORING_DATABASE_NAME = 'pms_monitoring_db' as const;
export const TECHNICAL_LOG_RETENTION_DAYS = 30 as const;
export const MAX_TECHNICAL_LOG_RECORDS = 2000 as const;
export const GLOBAL_MONITORING_SCOPE_KEY = '__GLOBAL__' as const;
export const MONITORING_EXPORT_FORMAT_VERSION = '1.0.0' as const;

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const MAX_SEARCH_TEXT_LENGTH = 200;

export type TechnicalLogId = Brand<string, 'TechnicalLogId'>;

export function asTechnicalLogId(value: string, fieldName = 'technicalLogId'): TechnicalLogId {
  return parseBrandedUuid<'TechnicalLogId'>(value, fieldName);
}

export const TECHNICAL_LOG_LEVELS = Object.freeze({
  INFO: 'INFO',
  WARN: 'WARN',
  ERROR: 'ERROR',
  FATAL: 'FATAL',
} as const);

export type TechnicalLogLevel = (typeof TECHNICAL_LOG_LEVELS)[keyof typeof TECHNICAL_LOG_LEVELS];

export const TECHNICAL_LOG_LEVEL_LIST: readonly TechnicalLogLevel[] = Object.freeze([
  TECHNICAL_LOG_LEVELS.INFO,
  TECHNICAL_LOG_LEVELS.WARN,
  TECHNICAL_LOG_LEVELS.ERROR,
  TECHNICAL_LOG_LEVELS.FATAL,
]);

export function isTechnicalLogLevel(value: unknown): value is TechnicalLogLevel {
  return typeof value === 'string' && TECHNICAL_LOG_LEVEL_LIST.includes(value as TechnicalLogLevel);
}

export const TECHNICAL_LOG_SOURCES = Object.freeze({
  LOGGER: 'LOGGER',
  ERROR_BOUNDARY: 'ERROR_BOUNDARY',
  WINDOW_ERROR: 'WINDOW_ERROR',
  UNHANDLED_REJECTION: 'UNHANDLED_REJECTION',
  PERSISTENCE: 'PERSISTENCE',
  NETWORK: 'NETWORK',
  PWA: 'PWA',
} as const);

export type TechnicalLogSource = (typeof TECHNICAL_LOG_SOURCES)[keyof typeof TECHNICAL_LOG_SOURCES];

export const TECHNICAL_LOG_SOURCE_LIST: readonly TechnicalLogSource[] = Object.freeze([
  TECHNICAL_LOG_SOURCES.LOGGER,
  TECHNICAL_LOG_SOURCES.ERROR_BOUNDARY,
  TECHNICAL_LOG_SOURCES.WINDOW_ERROR,
  TECHNICAL_LOG_SOURCES.UNHANDLED_REJECTION,
  TECHNICAL_LOG_SOURCES.PERSISTENCE,
  TECHNICAL_LOG_SOURCES.NETWORK,
  TECHNICAL_LOG_SOURCES.PWA,
]);

export function isTechnicalLogSource(value: unknown): value is TechnicalLogSource {
  return (
    typeof value === 'string' && TECHNICAL_LOG_SOURCE_LIST.includes(value as TechnicalLogSource)
  );
}

export type MonitoringServiceWorkerStatus =
  'UNSUPPORTED' | 'IDLE' | 'REGISTERED' | 'UPDATE_READY' | 'BYPASSED_MSW';

export type MonitoringPersistenceMode = 'INDEXEDDB' | 'MEMORY_FALLBACK';

export interface MonitoringStorageEstimate {
  readonly usageBytes?: number;
  readonly quotaBytes?: number;
}

/**
 * Technical log record persisted in isolated `pms_monitoring_db` (`DN-02`).
 * `organizationScopeKey` is always a non-optional string (`organizationId` or `'__GLOBAL__'`),
 * avoiding optional properties inside IndexedDB indexes.
 */
export interface TechnicalLogEntry {
  readonly id: TechnicalLogId;
  readonly organizationScopeKey: string;
  readonly organizationId?: OrganizationId;
  readonly level: TechnicalLogLevel;
  readonly source: TechnicalLogSource;
  readonly message: string;
  readonly occurredAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  readonly correlationId?: CorrelationId;
  readonly routePath?: string;
  readonly errorName?: string;
  readonly stackSummary?: string;
  readonly context?: Readonly<Record<string, unknown>>;
}

export interface MonitoringDiagnosticsSnapshot {
  readonly appVersion: string;
  readonly environment: string;
  readonly databaseName: string;
  readonly schemaVersion: number;
  readonly isOnline: boolean;
  readonly pwaSupported: boolean;
  readonly serviceWorkerStatus: MonitoringServiceWorkerStatus;
  readonly mswActive: boolean;
  readonly persistenceMode: MonitoringPersistenceMode;
  readonly storageEstimate: MonitoringStorageEstimate;
  readonly totalLogsInScope: number;
  readonly globalLogsCount: number;
  readonly retentionDays: number;
  readonly maxRecords: number;
  readonly capturedAt: IsoDateTime;
}

export interface TechnicalLogFilters {
  readonly level?: TechnicalLogLevel;
  readonly source?: TechnicalLogSource;
  readonly searchText?: string;
  readonly includeGlobalScope?: boolean;
  readonly fromOccurredAt?: IsoDateTime;
  readonly toOccurredAt?: IsoDateTime;
}

export interface TechnicalLogExportEnvelope {
  readonly formatVersion: string;
  readonly exportedAt: IsoDateTime;
  readonly organizationId: OrganizationId;
  readonly includeGlobalScope: boolean;
  readonly retentionDays: number;
  readonly totalLogs: number;
  readonly diagnostics: MonitoringDiagnosticsSnapshot;
  readonly logs: readonly TechnicalLogEntry[];
}

export function computeLogExpiresAt(
  occurredAt: IsoDateTime,
  retentionDays: number = TECHNICAL_LOG_RETENTION_DAYS,
): IsoDateTime {
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new ValidationError('Retention days must be a positive integer.', {
      details: { field: 'retentionDays' },
    });
  }

  const occurredAtMs = parseIsoDateTimeMs(occurredAt);
  const expiresAtIso = new Date(occurredAtMs + retentionDays * DAY_IN_MS).toISOString();
  return asIsoDateTime(expiresAtIso, 'expiresAt');
}

export function isTechnicalLogExpired(
  entry: Pick<TechnicalLogEntry, 'expiresAt'>,
  referenceNow: IsoDateTime,
): boolean {
  const expiresAtMs = parseIsoDateTimeMs(entry.expiresAt);
  const nowMs = parseIsoDateTimeMs(referenceNow);
  return expiresAtMs <= nowMs;
}

export function selectExpiredTechnicalLogs<TEntry extends Pick<TechnicalLogEntry, 'expiresAt'>>(
  entries: readonly TEntry[],
  referenceNow: IsoDateTime,
): readonly TEntry[] {
  parseIsoDateTimeMs(referenceNow);
  return Object.freeze(entries.filter((entry) => isTechnicalLogExpired(entry, referenceNow)));
}

export function resolveOrganizationScopeKey(organizationId?: OrganizationId | null): string {
  if (organizationId === undefined || organizationId === null) {
    return GLOBAL_MONITORING_SCOPE_KEY;
  }

  return asOrganizationId(organizationId, 'organizationId');
}

export function truncateSafeText(value: string, maxLength = 500): string {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new ValidationError('Maximum text length must be a positive integer.', {
      details: { field: 'maxLength' },
    });
  }

  if (value.length <= maxLength) {
    return value;
  }

  if (maxLength <= 3) {
    return value.slice(0, maxLength);
  }

  return `${value.slice(0, maxLength - 3)}...`;
}

export function sanitizeInlineSecrets(text: string, redactedValue = '[REDACTED]'): string {
  const bearerTokenPattern = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
  const inlineKeyValueSecretPattern =
    /\b(password|passwd|secret|token|accessToken|refreshToken|apiKey|privateKey|credential|authorization|cookie|sessionId)\s*([:=])\s*(?!Bearer\b)([^\s,;'"]+|"[^"]*"|'[^']*')/gi;

  return text
    .replace(bearerTokenPattern, (_match, prefix: string) => `${prefix}${redactedValue}`)
    .replace(
      inlineKeyValueSecretPattern,
      (_match, keyName: string, separator: string) => `${keyName}${separator}${redactedValue}`,
    );
}

export function assertValidMonitoringQueryFilters(
  filters: TechnicalLogFilters = {},
): TechnicalLogFilters {
  if (filters.level !== undefined && !isTechnicalLogLevel(filters.level)) {
    throw new ValidationError('Invalid technical log level filter.', {
      details: { field: 'level' },
    });
  }

  if (filters.source !== undefined && !isTechnicalLogSource(filters.source)) {
    throw new ValidationError('Invalid technical log source filter.', {
      details: { field: 'source' },
    });
  }

  let normalizedSearchText: string | undefined;
  if (filters.searchText !== undefined) {
    if (typeof filters.searchText !== 'string') {
      throw new ValidationError('Technical log searchText must be a string.', {
        details: { field: 'searchText' },
      });
    }
    const trimmed = filters.searchText.trim();
    if (trimmed.length > MAX_SEARCH_TEXT_LENGTH) {
      throw new ValidationError(
        `Technical log searchText must not exceed ${MAX_SEARCH_TEXT_LENGTH} characters.`,
        {
          details: { field: 'searchText', maxLength: MAX_SEARCH_TEXT_LENGTH },
        },
      );
    }
    if (trimmed.length > 0) {
      normalizedSearchText = trimmed;
    }
  }

  if (filters.fromOccurredAt !== undefined && !isIsoDateTime(filters.fromOccurredAt)) {
    throw new ValidationError('Invalid "fromOccurredAt" filter.', {
      details: { field: 'fromOccurredAt' },
    });
  }

  if (filters.toOccurredAt !== undefined && !isIsoDateTime(filters.toOccurredAt)) {
    throw new ValidationError('Invalid "toOccurredAt" filter.', {
      details: { field: 'toOccurredAt' },
    });
  }

  if (filters.fromOccurredAt !== undefined && filters.toOccurredAt !== undefined) {
    assertValidDateRange({
      start: filters.fromOccurredAt,
      end: filters.toOccurredAt,
    });
  }

  return Object.freeze({
    ...(filters.level !== undefined ? { level: filters.level } : {}),
    ...(filters.source !== undefined ? { source: filters.source } : {}),
    ...(normalizedSearchText !== undefined ? { searchText: normalizedSearchText } : {}),
    ...(filters.includeGlobalScope !== undefined
      ? { includeGlobalScope: Boolean(filters.includeGlobalScope) }
      : {}),
    ...(filters.fromOccurredAt !== undefined ? { fromOccurredAt: filters.fromOccurredAt } : {}),
    ...(filters.toOccurredAt !== undefined ? { toOccurredAt: filters.toOccurredAt } : {}),
  });
}
