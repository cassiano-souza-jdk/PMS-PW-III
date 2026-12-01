import {
  MAX_TECHNICAL_LOG_RECORDS,
  TECHNICAL_LOG_LEVELS,
  TECHNICAL_LOG_SOURCES,
  asTechnicalLogId,
  computeLogExpiresAt,
  isTechnicalLogSource,
  resolveOrganizationScopeKey,
  truncateSafeText,
  type MonitoringActorProfileSnapshot,
  type MonitoringAuditEntry,
  type MonitoringContextPort,
  type MonitoringRuntimeEnvironmentSnapshot,
  type MonitoringServiceWorkerStatus,
  type TechnicalLogEntry,
  type TechnicalLogLevel,
  type TechnicalLogRepositoryPort,
  type TechnicalLogSource,
} from '@/modules/monitoring';
import { env as defaultEnv, type AppEnv } from '@/shared/config';
import {
  asAuditEventId,
  asCorrelationId,
  asIsoDateTime,
  asOrganizationId,
  isIsoDateTime,
  isSoftDeleted,
  isUuid,
  type IsoDateTime,
  type OrganizationId,
  type UserId,
} from '@/shared/kernel';
import {
  REDACTED_VALUE,
  createConsoleLogSink,
  redactSensitiveData,
  type LogContext,
  type LogEntry,
  type LogSink,
} from '@/shared/logging';
import { PMS_SCHEMA_VERSION, estimateStorageDiagnostic } from '@/shared/persistence';
import { resolveActorAuthorizationProfile } from './authorization-ports-adapter';
import type { AppRepositoriesRegistry } from './repositories-registry';

const MAX_SAFE_TEXT_LENGTH = 500;
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const INLINE_KEY_VALUE_SECRET_PATTERN =
  /\b(password|passwd|secret|token|accessToken|refreshToken|apiKey|privateKey|credential|authorization)\s*[:=]\s*(?!Bearer\b)([^\s,;]+)/gi;

export interface MonitoringPortsAdapterOptions {
  readonly repositories: AppRepositoriesRegistry;
  readonly env?: AppEnv;
  readonly isMswActive?: () => boolean;
  readonly getServiceWorkerStatus?: () =>
    Promise<MonitoringServiceWorkerStatus> | MonitoringServiceWorkerStatus;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

export interface CreateCompositeMonitoringLogSinkOptions {
  readonly baseSink?: LogSink;
  readonly repository: TechnicalLogRepositoryPort;
  readonly resolveActiveOrganizationId?: () => OrganizationId | null | undefined;
  readonly now?: () => IsoDateTime;
  readonly generateUuid?: () => string;
}

export interface CompositeMonitoringLogSink extends LogSink {
  flush(): Promise<void>;
}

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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function detectMswControllerActive(): boolean {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return false;
    }
    const scriptUrl = navigator.serviceWorker?.controller?.scriptURL;
    return typeof scriptUrl === 'string' && scriptUrl.includes('mockServiceWorker');
  } catch {
    return false;
  }
}

async function detectServiceWorkerStatus(
  pwaSupported: boolean,
  mswActive: boolean,
): Promise<MonitoringServiceWorkerStatus> {
  if (!pwaSupported) {
    return 'UNSUPPORTED';
  }
  if (mswActive) {
    return 'BYPASSED_MSW';
  }

  try {
    const sw = navigator.serviceWorker;
    if (sw && typeof sw.getRegistration === 'function') {
      const registration = await sw.getRegistration();
      if (registration) {
        if (registration.waiting) {
          return 'UPDATE_READY';
        }
        if (registration.active || registration.installing) {
          return 'REGISTERED';
        }
      }
    }
  } catch {
    return 'IDLE';
  }

  return 'IDLE';
}

function sanitizeInlineSecrets(text: string): string {
  return text
    .replace(BEARER_TOKEN_PATTERN, (_match, prefix: string) => `${prefix}${REDACTED_VALUE}`)
    .replace(
      INLINE_KEY_VALUE_SECRET_PATTERN,
      (_match, keyName: string) => `${keyName}=${REDACTED_VALUE}`,
    );
}

function sanitizeTextForLog(raw: string): string {
  const scrubbed = sanitizeInlineSecrets(raw.trim());
  return truncateSafeText(scrubbed.length > 0 ? scrubbed : '[empty]', MAX_SAFE_TEXT_LENGTH);
}

function extractOptionalString(context: LogContext | undefined, key: string): string | undefined {
  if (context === undefined) {
    return undefined;
  }
  const value = context[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveErrorName(context: LogContext | undefined): string | undefined {
  const direct = extractOptionalString(context, 'errorName');
  if (direct !== undefined) {
    return direct.slice(0, 160);
  }
  const errorValue = context?.error;
  if (isPlainRecord(errorValue) && typeof errorValue.name === 'string') {
    const trimmed = errorValue.name.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 160) : undefined;
  }
  return undefined;
}

function resolveStackSummary(context: LogContext | undefined): string | undefined {
  const direct =
    extractOptionalString(context, 'stackSummary') ?? extractOptionalString(context, 'stack');
  if (direct !== undefined) {
    return sanitizeTextForLog(direct);
  }
  const errorValue = context?.error;
  if (isPlainRecord(errorValue) && typeof errorValue.stack === 'string') {
    const trimmed = errorValue.stack.trim();
    return trimmed.length > 0 ? sanitizeTextForLog(trimmed) : undefined;
  }
  return undefined;
}

function resolveTechnicalLogLevel(entry: LogEntry): TechnicalLogLevel | null {
  if (entry.level === 'warn') {
    return TECHNICAL_LOG_LEVELS.WARN;
  }
  if (entry.level === 'error') {
    if (entry.context?.fatal === true || entry.context?.level === TECHNICAL_LOG_LEVELS.FATAL) {
      return TECHNICAL_LOG_LEVELS.FATAL;
    }
    return TECHNICAL_LOG_LEVELS.ERROR;
  }
  if (
    entry.level === 'info' &&
    (isTechnicalLogSource(entry.context?.source) || entry.context?.technicalLog === true)
  ) {
    return TECHNICAL_LOG_LEVELS.INFO;
  }
  return null;
}

function resolveTechnicalLogSource(context: LogContext | undefined): TechnicalLogSource {
  if (context !== undefined && isTechnicalLogSource(context.source)) {
    return context.source;
  }
  return TECHNICAL_LOG_SOURCES.LOGGER;
}

function resolveEntryOrganizationId(
  context: LogContext | undefined,
  resolveActiveOrganizationId?: () => OrganizationId | null | undefined,
): OrganizationId | undefined {
  const contextOrgId = context?.organizationId;
  if (typeof contextOrgId === 'string' && isUuid(contextOrgId)) {
    return asOrganizationId(contextOrgId, 'organizationId');
  }

  const activeOrgId = resolveActiveOrganizationId?.();
  if (typeof activeOrgId === 'string' && isUuid(activeOrgId)) {
    return asOrganizationId(activeOrgId, 'organizationId');
  }

  return undefined;
}

/**
 * Anti-cycle composition adapter implementing `MonitoringContextPort` (ADR-0017 DN-03, DN-04 & DN-06).
 */
export function createMonitoringPortsAdapter(
  options: MonitoringPortsAdapterOptions,
): MonitoringContextPort {
  const { repositories } = options;
  const resolvedEnv = options.env ?? defaultEnv;
  const nowFn = options.now ?? defaultNowIso;
  const nextUuid = options.generateUuid ?? defaultUuidGenerator;

  return {
    async getActorProfile(
      organizationId: OrganizationId,
      actorUserId: UserId,
    ): Promise<MonitoringActorProfileSnapshot | null> {
      return resolveActorAuthorizationProfile(repositories, organizationId, actorUserId, nowFn());
    },

    async organizationExists(organizationId: OrganizationId): Promise<boolean> {
      const org = await repositories.organizations.organizations.findById(organizationId);
      return org !== null && !isSoftDeleted(org);
    },

    async getRuntimeEnvironment(): Promise<MonitoringRuntimeEnvironmentSnapshot> {
      const isOnline =
        typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : true;
      const pwaSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
      const mswActive = options.isMswActive ? options.isMswActive() : detectMswControllerActive();
      const [serviceWorkerStatus, storageEstimate] = await Promise.all([
        options.getServiceWorkerStatus
          ? Promise.resolve(options.getServiceWorkerStatus())
          : detectServiceWorkerStatus(pwaSupported, mswActive),
        estimateStorageDiagnostic(),
      ]);

      return Object.freeze({
        appVersion: resolvedEnv.VITE_APP_VERSION,
        environment: resolvedEnv.VITE_APP_ENV,
        schemaVersion: PMS_SCHEMA_VERSION,
        isOnline,
        pwaSupported,
        serviceWorkerStatus,
        mswActive,
        storageEstimate,
      });
    },

    async appendAuditEvent(entry: MonitoringAuditEntry): Promise<void> {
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

/**
 * Composite `LogSink` bridging pure `shared/logging` to isolated `pms_monitoring_db` persistence
 * without coupling `src/shared/logging/**` to Dexie (`ADR-0017` `DN-06`).
 *
 * - Forwards all entries to `baseSink`.
 * - Persists `warn`/`error` (and explicitly tagged technical `info` entries) asynchronously.
 * - Redacts sensitive data, resolves `organizationId` vs `'__GLOBAL__'`, and guards against
 *   re-entrancy or persistence errors (never throws).
 */
export function createCompositeMonitoringLogSink(
  options: CreateCompositeMonitoringLogSinkOptions,
): CompositeMonitoringLogSink {
  const baseSink = options.baseSink ?? createConsoleLogSink();
  const nowFn = options.now ?? defaultNowIso;
  const nextUuid = options.generateUuid ?? defaultUuidGenerator;
  const pendingWrites = new Set<Promise<void>>();
  let isCapturing = false;

  return {
    write(entry: LogEntry): void {
      baseSink.write(entry);

      if (isCapturing) {
        return;
      }

      const technicalLevel = resolveTechnicalLogLevel(entry);
      if (technicalLevel === null) {
        return;
      }

      isCapturing = true;
      try {
        const redactedRawContext =
          entry.context !== undefined ? redactSensitiveData(entry.context) : undefined;
        const safeContext = isPlainRecord(redactedRawContext)
          ? Object.freeze(redactedRawContext)
          : undefined;
        const organizationId = resolveEntryOrganizationId(
          entry.context,
          options.resolveActiveOrganizationId,
        );
        const organizationScopeKey = resolveOrganizationScopeKey(organizationId);
        const occurredAt = isIsoDateTime(entry.timestamp)
          ? asIsoDateTime(entry.timestamp)
          : nowFn();
        const expiresAt = computeLogExpiresAt(occurredAt);
        const routePath = extractOptionalString(entry.context, 'routePath')?.slice(0, 300);
        const errorName = resolveErrorName(entry.context);
        const stackSummary = resolveStackSummary(entry.context);
        const correlationId =
          entry.correlationId !== undefined && isUuid(entry.correlationId)
            ? asCorrelationId(entry.correlationId)
            : undefined;

        const technicalEntry: TechnicalLogEntry = Object.freeze({
          id: asTechnicalLogId(nextUuid()),
          organizationScopeKey,
          ...(organizationId !== undefined ? { organizationId } : {}),
          level: technicalLevel,
          source: resolveTechnicalLogSource(entry.context),
          message: sanitizeTextForLog(entry.message),
          occurredAt,
          expiresAt,
          ...(correlationId !== undefined ? { correlationId } : {}),
          ...(routePath !== undefined ? { routePath } : {}),
          ...(errorName !== undefined ? { errorName } : {}),
          ...(stackSummary !== undefined ? { stackSummary } : {}),
          ...(safeContext !== undefined ? { context: safeContext } : {}),
        });

        const writeTask = (async () => {
          try {
            await options.repository.append(technicalEntry);
            await options.repository.trimOverflow(MAX_TECHNICAL_LOG_RECORDS);
          } catch {
            // Never propagate persistence failures or re-enter logger from the monitoring sink.
          }
        })();

        pendingWrites.add(writeTask);
        void writeTask.finally(() => {
          pendingWrites.delete(writeTask);
        });
      } catch {
        // Guard against unexpected serialization errors inside synchronous sink dispatch.
      } finally {
        isCapturing = false;
      }
    },

    async flush(): Promise<void> {
      if (pendingWrites.size === 0) {
        return;
      }
      await Promise.all([...pendingWrites]);
    },
  };
}
